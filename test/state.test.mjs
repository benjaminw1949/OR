import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { createRelay } from '../src/relay.mjs';
import { pairAgent } from '../src/agent.mjs';
import { createCore } from '../src/tools.mjs';
import { saveIdentity, loadIdentity } from '../src/state.mjs';

const secret = () => randomBytes(32).toString('base64url');
test('relay identity and redacted audit survive restart, device encryption binds origin', async t => {
  fs.mkdirSync('.or-local', { recursive: true });
  const dir = fs.mkdtempSync(path.resolve('.or-local/state-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'workspace'); fs.mkdirSync(root);
  const stateFile = path.join(dir, 'relay.json');
  const deviceFile = path.join(dir, 'device.json');
  const ownerToken = secret();
  const key = secret();
  const core = createCore({ root });
  t.after(() => core.close());
  let relay = createRelay({ ownerToken, stateFile });
  const { port } = await relay.listen();
  assert.throws(() => createRelay({ ownerToken, stateFile }), /already in use/);
  t.after(() => relay.close());
  const baseUrl = `http://127.0.0.1:${port}`;
  const request = (route, method = 'GET', bearer = ownerToken, body = {}) => new Promise((resolve, reject) => {
    const payload = method === 'POST' ? JSON.stringify(body) : '';
    const req = http.request(`${baseUrl}${route}`, { method, agent: false, headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
    });
    req.on('error', reject);
    req.end(payload);
  });
  const { code } = (await request('/manage/pair', 'POST')).body;
  const identity = await pairAgent({ baseUrl, code, name: 'Persistent fixture', core });
  const { clientToken } = (await request(`/manage/devices/${identity.id}/token`, 'POST')).body;
  saveIdentity(deviceFile, key, baseUrl, identity);
  assert.deepEqual(loadIdentity(deviceFile, key, baseUrl), identity);
  assert.throws(() => loadIdentity(deviceFile, secret(), baseUrl));
  assert.throws(() => loadIdentity(deviceFile, key, 'https://other.example'), /different relay/);
  for (const file of [stateFile, deviceFile]) {
    const raw = fs.readFileSync(file, 'utf8');
    for (const credential of [ownerToken, identity.deviceToken, clientToken, key, code]) assert(!raw.includes(credential));
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0);
  }
  await relay.close();
  relay = createRelay({ ownerToken, stateFile, port });
  await relay.listen();
  assert.equal((await request('/manage/devices')).body[0].online, false);
  assert.equal((await request(`/agent/${identity.id}/poll`, 'POST', identity.deviceToken, { tools: core.names })).status, 200);
  assert.equal((await request('/manage/devices')).body[0].online, true);
  assert.equal((await request(`/manage/devices/${identity.id}/revoke`, 'POST')).status, 200);
  await relay.close();
  relay = createRelay({ ownerToken, stateFile, port }); await relay.listen();
  assert.equal((await request(`/agent/${identity.id}/poll`, 'POST', identity.deviceToken, { tools: core.names })).status, 401);
  const content = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  content.events[0].outcome = 'tampered';
  fs.writeFileSync(stateFile, JSON.stringify(content));
  assert.throws(() => createRelay({ ownerToken, stateFile }), /already in use/);
  await relay.close();
  assert.throws(() => createRelay({ ownerToken, stateFile }), /Audit chain verification failed/);
  assert(!fs.existsSync(`${stateFile}.lock`));
});
