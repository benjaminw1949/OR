import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createDesktop } from '../src/desktop.mjs';
import { createRelay } from '../src/relay.mjs';

const token = () => randomBytes(32).toString('base64url');
async function until(fn) {
  for (let i = 0; i < 200; i++) { const value = await fn(); if (value) return value; await delay(20); }
  throw new Error('Timed out waiting for fixture');
}

test('local desktop onboarding, approval denial and approval, disconnect and self revocation', async t => {
  fs.mkdirSync('.or-local', { recursive: true });
  const root = fs.mkdtempSync(path.resolve('.or-local/desktop-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const owner = token(), local = token();
  const relay = createRelay({ ownerToken: owner, jobTimeout: 5000 });
  const relayAddress = await relay.listen();
  const base = `http://127.0.0.1:${relayAddress.port}`;
  t.after(() => relay.close());
  const desktop = createDesktop({ accessToken: local, root, allowWrite: true, pollMs: 20 });
  const localAddress = await desktop.listen();
  const localBase = `http://127.0.0.1:${localAddress.port}`;
  t.after(() => desktop.close());
  const request = async (origin, route, bearer, data) => {
    const response = await fetch(`${origin}${route}`, { method: data === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' }, ...(data !== undefined && { body: JSON.stringify(data) }) });
    return { status: response.status, body: await response.json() };
  };
  const manage = (route, data) => request(base, `/manage/${route}`, owner, data);
  const device = (route, data) => request(localBase, `/desktop/${route}`, local, data);
  assert.equal((await request(localBase, '/desktop/status', token())).status, 401);
  assert.match(await (await fetch(localBase)).text(), /Action approval/);
  const code = (await manage('pair', {})).body.code;
  assert.equal((await device('connect', { relay: base, code, name: 'Desktop fixture' })).status, 200);
  const state = await until(async () => { const value = (await device('status')).body; return value.status === 'connected' && value; });
  const clientToken = (await manage(`devices/${state.deviceId}/token`, {})).body.clientToken;
  const client = new Client({ name: 'OR desktop contract', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp/${state.deviceId}`), { requestInit: { headers: { Authorization: `Bearer ${clientToken}` } } }));
  t.after(() => client.close());
  const write = () => client.callTool({ name: 'write_file', arguments: { path: 'approval.txt', content: 'approved fixture' } });
  const denied = write();
  const first = await until(async () => (await device('status')).body.pending);
  assert.equal(first.name, 'write_file');
  assert.equal((await device('decision', { requestId: first.requestId, approve: false })).status, 200);
  assert.equal((await denied).isError, true);
  assert(!fs.existsSync(path.join(root, 'approval.txt')));
  assert.equal((await device('decision', { requestId: first.requestId, approve: true })).status, 409);
  const approved = write();
  const second = await until(async () => (await device('status')).body.pending);
  assert.equal((await device('decision', { requestId: second.requestId, approve: true })).status, 200);
  assert.equal(JSON.parse((await approved).content[0].text).written, true);
  assert.equal(fs.readFileSync(path.join(root, 'approval.txt'), 'utf8'), 'approved fixture');
  assert((await device('status')).body.activity.some(event => event.outcome === 'denied'));
  assert.equal((await device('disconnect', {})).body.status, 'disconnected');
  assert.equal((await device('connect', { relay: base, name: 'Desktop fixture' })).status, 200);
  await until(async () => (await device('status')).body.status === 'connected');
  assert.equal((await device('revoke', {})).body.status, 'revoked');
  assert.equal((await manage('devices')).body[0].revoked, true);
});
