import http from 'node:http';
import https from 'node:https';
import { readFileSync } from 'node:fs';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { Audit } from './audit.mjs';
import { createMcp, definitions, failure } from './tools.mjs';
import { readPrivateJson, writePrivateJson, lockPrivateState } from './state.mjs';
import { createOAuth } from './oauth.mjs';

const secret = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest();
const matches = (candidate, hash) => typeof candidate === 'string' && timingSafeEqual(digest(candidate), hash);
const tokenOf = request => request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{32,128})$/)?.[1];
const json = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(data));
};
const object = shape => z.object(shape).strict();
const identifier = z.string().uuid();
const name = z.string().min(1).max(80).regex(/^[\p{L}\p{N} ._-]+$/u);
const names = z.array(z.string()).max(Object.keys(definitions).length).refine(items => items.every(item => Object.hasOwn(definitions, item)));
const pairSchema = object({ code: z.string().min(32).max(128), name, tools: names });
const resultSchema = object({ jobId: identifier, result: z.unknown() });

async function readBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new Error('Expected JSON');
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) throw new Error('Body too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export function createRelay({ ownerToken, pairingTtl = 120000, jobTimeout = 15000, onlineTtl = 4000, requestsPerMinute = 1200, tls, host = '127.0.0.1', port = 0, now = Date.now, stateFile, allowedHosts = [], allowedOrigins = [], publicOrigin } = {}) {
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(ownerToken ?? '')) throw new Error('Provide a high-entropy OR_OWNER_TOKEN');
  if (!['127.0.0.1', '::1', 'localhost'].includes(host) && !tls) throw new Error('TLS is required off loopback');
  const ownerHash = digest(ownerToken);
  let canonicalOrigin;
  let oauth;
  if (publicOrigin) {
    canonicalOrigin = new URL(publicOrigin);
    if (canonicalOrigin.protocol !== (tls ? 'https:' : 'http:') || canonicalOrigin.pathname !== '/' || canonicalOrigin.search || canonicalOrigin.hash || canonicalOrigin.username || canonicalOrigin.password) throw new Error('Invalid public origin');
    if (canonicalOrigin.protocol === 'http:' && canonicalOrigin.hostname === '[::1]') throw new Error('Use the localhost issuer for IPv6 loopback HTTP');
    if (canonicalOrigin.protocol === 'http:' && !['127.0.0.1', 'localhost'].includes(canonicalOrigin.hostname)) throw new Error('OAuth requires HTTPS off loopback');
  } else if (!['127.0.0.1', '::1', 'localhost'].includes(host)) throw new Error('Set OR_PUBLIC_ORIGIN for non-loopback binding');
  const pairs = new Map();
  const devices = new Map();
  const unlockState = stateFile ? lockPrivateState(stateFile) : () => {};
  let audit;
  try {
    const persisted = stateFile ? readPrivateJson(stateFile) : null;
    const hashString = z.string().regex(/^[a-f0-9]{64}$/);
    if (persisted) {
      const state = object({ version: z.literal(1), devices: z.array(object({ id: identifier, name, revoked: z.boolean(), tools: names, agentHash: hashString, clientHash: hashString.nullable() })).max(64), events: z.array(z.unknown()).max(1000) }).parse(persisted);
      for (const device of state.devices) {
        if (devices.has(device.id)) throw new Error('Duplicate device identity');
        devices.set(device.id, { ...device, agentHash: Buffer.from(device.agentHash, 'hex'), clientHash: device.clientHash ? Buffer.from(device.clientHash, 'hex') : null, seen: 0 });
      }
    }
    audit = new Audit(persisted?.events);
  } catch (error) { unlockState(); throw error; }
  let unhealthy = false;
  function record(action, outcome, device) {
    audit.record(action, outcome, device);
    if (!stateFile) return;
    try {
      writePrivateJson(stateFile, { version: 1, devices: [...devices.values()].map(({ seen, agentHash, clientHash, ...item }) => ({ ...item, agentHash: agentHash.toString('hex'), clientHash: clientHash?.toString('hex') ?? null })), events: audit.list() });
    } catch {
      unhealthy = true;
      throw new Error('State persistence failed');
    }
  }
  const jobs = new Map();
  const rates = new Map();
  const clock = () => now();
  const online = device => !device.revoked && clock() - device.seen < onlineTtl;
  const inventory = () => [...devices.values()].map(({ id, name, revoked, seen, tools }) => ({ id, name, revoked, online: !revoked && clock() - seen < onlineTtl, tools, lastSeen: new Date(seen).toISOString() }));
  const settle = (job, result) => {
    clearTimeout(job.timer);
    jobs.delete(job.id);
    job.resolve(result);
  };
  const revoke = device => {
    device.revoked = true;
    device.clientHash = null;
    for (const job of jobs.values()) if (job.device === device.id) settle(job, failure('Device revoked'));
    record('device_revoked', 'success', device.id);
  };
  function route(device, tool, args) {
    if (!online(device)) return failure('Device offline');
    if (!device.tools.includes(tool)) return failure('Tool denied by device');
    if ([...jobs.values()].filter(job => job.device === device.id).length >= 8) return failure('Device queue full');
    return new Promise(resolve => {
      const id = randomUUID();
      const job = { id, device: device.id, tool, args, resolve, assigned: false, deadline: clock() + jobTimeout };
      job.timer = setTimeout(() => { settle(job, failure('Device request expired; outcome may be unknown')); try { record(tool, 'expired', device.id); } catch { /* Relay fails closed on persistence errors. */ } }, jobTimeout);
      jobs.set(id, job);
      record(tool, 'queued', device.id);
    });
  }
  async function handler(req, res) {
    if (unhealthy) return json(res, 503, { error: 'Relay state unavailable' });
    const clientIp = req.socket.remoteAddress ?? 'unknown';
    const minute = Math.floor(clock() / 60000);
    const rate = rates.get(clientIp);
    if (!rate || rate.minute !== minute) rates.set(clientIp, { minute, count: 1 });
    else if (++rate.count > requestsPerMinute) return json(res, 429, { error: 'Rate limit exceeded' });
    if (rates.size > 1024) for (const [key, entry] of rates) if (entry.minute !== minute) rates.delete(key);
    if (rates.size > 2048) return json(res, 503, { error: 'Rate table full' });
    const authority = req.headers.host;
    const validHosts = [host, `localhost`, '127.0.0.1', '[::1]', canonicalOrigin?.hostname ?? host, ...allowedHosts].map(value => value.includes(':') && !value.startsWith('[') ? `[${value}]` : value);
    const hostName = authority?.replace(/:\d+$/, '');
    if (!authority || !validHosts.includes(hostName)) return json(res, 403, { error: 'Invalid Host' });
    const origin = req.headers.origin;
    const ownOrigin = `${tls ? 'https' : 'http'}://${authority}`;
    if (origin && origin !== ownOrigin && !allowedOrigins.includes(origin)) return json(res, 403, { error: 'Invalid Origin' });
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;
    const token = tokenOf(req);
    const protectedResource = pathname.match(/^\/\.well-known\/oauth-protected-resource\/mcp\/([a-f0-9-]+)$/);
    if (req.method === 'GET' && protectedResource) {
      const device = devices.get(protectedResource[1]);
      if (!device || device.revoked) return json(res, 404, { error: 'Device unavailable' });
      if (origin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
      return json(res, 200, oauth.metadata(device.id));
    }
    if (['/authorize', '/token', '/register', '/revoke', '/oauth/consent', '/.well-known/oauth-authorization-server'].includes(pathname)) {
      if (ownOrigin !== canonicalOrigin.origin || (pathname === '/oauth/consent' && origin && origin !== ownOrigin)) return json(res, 403, { error: 'Invalid OAuth origin' });
      return oauth.app(req, res);
    }
    if (req.method === 'GET' && pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'", 'X-Content-Type-Options': 'nosniff' });
      return res.end(readFileSync(new URL('./ui/index.html', import.meta.url)));
    }
    if (req.method === 'GET' && ['/ui.js', '/ui.css'].includes(pathname)) {
      res.writeHead(200, { 'Content-Type': pathname.endsWith('.js') ? 'text/javascript' : 'text/css', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(readFileSync(new URL(`./ui${pathname}`, import.meta.url)));
    }
    if (req.method === 'POST' && pathname === '/agent/pair') {
      const body = pairSchema.parse(await readBody(req));
      const key = digest(body.code).toString('hex');
      const expires = pairs.get(key);
      if (!expires || clock() >= expires) { pairs.delete(key); record('pair', 'denied'); return json(res, 401, { error: 'Invalid or expired pairing code' }); }
      if (devices.size >= 64) return json(res, 409, { error: 'Device capacity reached' });
      pairs.delete(key);
      const id = randomUUID();
      const deviceToken = secret();
      devices.set(id, { id, name: body.name, agentHash: digest(deviceToken), clientHash: null, tools: [...new Set(body.tools)], seen: clock(), revoked: false });
      record('pair', 'success', id);
      return json(res, 201, { id, deviceToken });
    }
    if (pathname.startsWith('/manage/')) {
      if (!matches(token, ownerHash)) return json(res, 401, { error: 'Unauthorized' });
      if (req.method === 'GET' && pathname === '/manage/devices') return json(res, 200, inventory());
      if (req.method === 'GET' && pathname === '/manage/activity') return json(res, 200, audit.list());
      if (req.method === 'POST' && pathname === '/manage/pair') {
        for (const [key, expiry] of pairs) if (clock() >= expiry) pairs.delete(key);
        if (pairs.size >= 32) return json(res, 429, { error: 'Pairing capacity reached' });
        const code = secret();
        pairs.set(digest(code).toString('hex'), clock() + pairingTtl);
        record('pair_created', 'success');
        return json(res, 201, { code, expiresInMs: pairingTtl });
      }
      const action = pathname.match(/^\/manage\/devices\/([a-f0-9-]+)\/(token|revoke)$/);
      if (req.method === 'POST' && action) {
        const device = devices.get(action[1]);
        if (!device || device.revoked) return json(res, 404, { error: 'Device unavailable' });
        if (action[2] === 'revoke') { revoke(device); return json(res, 200, { revoked: true }); }
        const clientToken = secret();
        device.clientHash = digest(clientToken);
        record('client_token_rotated', 'success', device.id);
        return json(res, 201, { clientToken });
      }
      return json(res, 404, { error: 'Unknown management endpoint' });
    }
    const agent = pathname.match(/^\/agent\/([a-f0-9-]+)\/(poll|result|authorize|revoke)$/);
    if (agent && req.method === 'POST') {
      const device = devices.get(agent[1]);
      if (!device || device.revoked || !matches(token, device.agentHash)) return json(res, 401, { error: 'Unauthorized device' });
      device.seen = clock();
      if (agent[2] === 'revoke') { revoke(device); return json(res, 200, { revoked: true }); }
      if (agent[2] === 'poll') {
        const { tools } = object({ tools: names }).parse(await readBody(req));
        if (device.revoked) return json(res, 401, { error: 'Unauthorized device' });
        const nextTools = [...new Set(tools)];
        if (JSON.stringify(device.tools) !== JSON.stringify(nextTools)) {
          device.tools = nextTools;
          record('permission_update', 'success', device.id);
        }
        const job = [...jobs.values()].find(job => job.device === device.id && !job.assigned);
        if (!job) return json(res, 200, { job: null });
        job.assigned = true;
        return json(res, 200, { job: { id: job.id, tool: job.tool, args: job.args, remainingMs: Math.max(0, job.deadline - clock()) } });
      }
      if (agent[2] === 'authorize') {
        const { jobId } = object({ jobId: identifier }).parse(await readBody(req));
        const job = jobs.get(jobId);
        if (device.revoked || !job || job.device !== device.id || !job.assigned || job.started || clock() >= job.deadline) return json(res, 409, { error: 'Job unavailable' });
        record(job.tool, 'authorized', device.id);
        job.started = true;
        return json(res, 200, { authorized: true });
      }
      const body = resultSchema.parse(await readBody(req));
      const result = CallToolResultSchema.parse(body.result);
      const job = jobs.get(body.jobId);
      if (device.revoked || !job || job.device !== device.id || !job.assigned) return json(res, 409, { error: 'Unknown or expired job' });
      record(job.tool, result.isError ? 'error' : 'success', device.id);
      settle(job, result);
      return json(res, 200, { accepted: true });
    }
    const mcp = pathname.match(/^\/mcp\/([a-f0-9-]+)$/);
    if (mcp) {
      const device = devices.get(mcp[1]);
      if (origin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, MCP-Protocol-Version, MCP-Session-Id, MCP-Method, MCP-Name', 'Access-Control-Max-Age': '600' });
        return res.end();
      }
      if (!device || device.revoked || !((device.clientHash && matches(token, device.clientHash)) || await oauth.accepts(token, device.id))) {
        res.setHeader('WWW-Authenticate', `Bearer resource_metadata="${canonicalOrigin.origin}/.well-known/oauth-protected-resource/mcp/${mcp[1]}"`);
        res.setHeader('Access-Control-Expose-Headers', 'WWW-Authenticate');
        return json(res, 401, { error: 'Unauthorized MCP client' });
      }
      if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); return res.end(); }
      const body = await readBody(req);
      const server = createMcp({ names: device.tools, call: (tool, args) => route(device, tool, args) });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      try {
        await server.connect(transport);
        await transport.handleRequest(req, res, body);
      } finally { await server.close(); }
      return;
    }
    return json(res, 404, { error: 'Unknown endpoint' });
  }
  const onRequest = (req, res) => {
    handler(req, res).catch(() => {
      if (!res.headersSent) json(res, unhealthy ? 503 : 400, { error: unhealthy ? 'Relay state unavailable' : 'Invalid request' });
      else if (!res.writableEnded) res.end();
    });
  };
  let server;
  try { server = tls ? https.createServer(tls, onRequest) : http.createServer(onRequest); }
  catch (error) { unlockState(); throw error; }
  server.requestTimeout = 30000;
  server.headersTimeout = 10000;
  return {
    server,
    async listen() {
      try {
        await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
        const address = server.address();
        const issuerHost = host === '::1' ? 'localhost' : host;
        canonicalOrigin ??= new URL(`${tls ? 'https' : 'http'}://${issuerHost}:${address.port}`);
        oauth = createOAuth({ origin: canonicalOrigin.origin, getDevice: id => devices.get(id), authorizeOwner: candidate => matches(candidate, ownerHash), record, clock });
        return address;
      } catch (error) {
        if (server.listening) await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
        unlockState();
        throw error;
      }
    },
    async close() {
      for (const job of jobs.values()) settle(job, failure('Relay stopped'));
      try { await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }); }
      finally { unlockState(); }
    }
  };
}
