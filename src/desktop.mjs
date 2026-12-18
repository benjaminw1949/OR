import http from 'node:http';
import fs from 'node:fs';
import { randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { createCore, requiresApproval, failure } from './tools.mjs';
import { pairAgent, runAgent, revokeAgent, relayUrl } from './agent.mjs';
import { loadIdentity, saveIdentity } from './state.mjs';
import { Audit } from './audit.mjs';

const digest = value => createHash('sha256').update(value).digest();
const connectSchema = z.object({ relay: z.string().max(1024), code: z.string().max(128).optional(), name: z.string().min(1).max(80) }).strict();
const decisionSchema = z.object({ requestId: z.string().uuid(), approve: z.boolean() }).strict();
async function body(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new Error('Expected JSON');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) throw new Error('Request too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(data));
}

export function createDesktop({ accessToken, root, allowWrite = false, allowTerminal = false, stateFile, stateKey, port = 0, pollMs = 250 }) {
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(accessToken ?? '')) throw new Error('Provide a high-entropy OR_DESKTOP_TOKEN');
  const hash = digest(accessToken);
  const workspace = fs.realpathSync(root);
  const activity = new Audit();
  let identity;
  let baseUrl;
  let controller;
  let agent;
  let status = 'disconnected';
  let pending;
  let busy = false;
  let closing = false;
  let permissions = [];
  const readStatus = () => ({ status, relay: baseUrl, workspace, permissions, deviceId: identity?.id, pending: pending ? { requestId: pending.id, name: pending.name, args: pending.args } : null, activity: activity.list() });
  const disconnect = async () => {
    controller?.abort();
    pending?.resolve(false);
    await agent;
    agent = undefined;
    controller = undefined;
    status = 'disconnected';
  };
  async function review(name, args, context) {
    if (context.signal.aborted || pending) return false;
    return new Promise(resolve => {
      const id = randomUUID();
      const stop = () => finish(false);
      function finish(approved) {
        context.signal.removeEventListener('abort', stop);
        if (pending?.id === id) pending = undefined;
        resolve(approved);
      }
      pending = { id, name, args, resolve: finish };
      context.signal.addEventListener('abort', stop, { once: true });
      if (context.signal.aborted) finish(false);
    });
  }
  async function connect(input) {
    if (closing || agent || busy) throw new Error('Disconnect existing device first');
    busy = true;
    const core = createCore({ root: workspace, allowWrite, allowTerminal });
    try {
      const relay = relayUrl(input.relay);
      const nextIdentity = input.code ? await pairAgent({ baseUrl: relay, code: input.code, name: input.name, core }) : stateFile ? loadIdentity(stateFile, stateKey, relay) : (relay === baseUrl ? identity : null);
      if (closing) throw new Error('Desktop closing');
      if (!nextIdentity) throw new Error('Pairing code required');
      if (stateFile && input.code) saveIdentity(stateFile, stateKey, relay, nextIdentity);
      identity = nextIdentity;
      baseUrl = relay;
      permissions = core.names;
      controller = new AbortController();
      status = 'connecting';
      const wrapped = {
        names: core.names, close: () => core.close(),
        async reviewAndCall(name, args, context) {
          if (requiresApproval(name) && !await review(name, args, context)) {
            activity.record(name, 'denied'); return failure('Local user denied or approval expired');
          }
          if (!await context.authorize()) { activity.record(name, 'expired'); return failure('Job authorization expired'); }
          const result = await core.call(name, args);
          activity.record(name, result.isError ? 'error' : 'success');
          return result;
        }
      };
      agent = runAgent({ baseUrl, ...identity, core: wrapped, signal: controller.signal, pollMs, status: next => {
        if (next === 'stopped' && status === 'revoked') return;
        status = next;
        activity.record('connection', next);
      } }).finally(() => { agent = undefined; });
    } catch (error) { core.close(); throw error; }
    finally { busy = false; }
  }
  const server = http.createServer(async (req, res) => {
    try {
      const authority = req.headers.host;
      if (authority !== `127.0.0.1:${server.address().port}` && authority !== `localhost:${server.address().port}`) return json(res, 403, { error: 'Invalid Host' });
      if (req.headers.origin && req.headers.origin !== `http://${authority}`) return json(res, 403, { error: 'Invalid Origin' });
      const pathname = new URL(req.url, 'http://localhost').pathname;
      const assets = { '/': ['desktop.html', 'text/html; charset=utf-8'], '/ui.css': ['ui.css', 'text/css'], '/desktop.js': ['desktop.js', 'text/javascript'] };
      if (req.method === 'GET' && Object.hasOwn(assets, pathname)) {
        const [file, type] = assets[pathname];
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'" });
        return res.end(fs.readFileSync(new URL(`./ui/${file}`, import.meta.url)));
      }
      const token = req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{32,128})$/)?.[1];
      if (!token || !timingSafeEqual(digest(token), hash)) return json(res, 401, { error: 'Unauthorized' });
      if (req.method === 'GET' && pathname === '/desktop/status') return json(res, 200, readStatus());
      if (req.method === 'POST' && pathname === '/desktop/connect') { await connect(connectSchema.parse(await body(req))); return json(res, 200, readStatus()); }
      if (req.method === 'POST' && pathname === '/desktop/decision') {
        const input = decisionSchema.parse(await body(req));
        if (!pending || pending.id !== input.requestId) return json(res, 409, { error: 'Approval unavailable' });
        pending.resolve(input.approve);
        return json(res, 200, { accepted: true });
      }
      if (req.method === 'POST' && pathname === '/desktop/disconnect') { if (busy) return json(res, 409, { error: 'Connection in progress' }); await disconnect(); return json(res, 200, readStatus()); }
      if (req.method === 'POST' && pathname === '/desktop/revoke') {
        if (busy || !identity || !baseUrl) return json(res, 409, { error: 'Device unavailable' });
        await revokeAgent({ baseUrl, ...identity });
        await disconnect(); identity = undefined; status = 'revoked'; activity.record('revoke', 'success');
        return json(res, 200, readStatus());
      }
      return json(res, 404, { error: 'Unknown endpoint' });
    } catch { if (!res.headersSent) json(res, 400, { error: 'Invalid request or relay unavailable' }); else res.end(); }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 5000;
  return {
    async listen() { await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); }); return server.address(); },
    async close() { closing = true; await disconnect(); await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }); }
  };
}
