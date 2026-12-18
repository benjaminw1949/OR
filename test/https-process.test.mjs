import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const openssl = spawnSync('openssl', ['version'], { stdio: 'ignore' }).status === 0;
const secret = () => randomBytes(32).toString('base64url');
const environment = process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {};
function child(t, args, env) {
  const processHandle = spawn(process.execPath, args, { env: { ...environment, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  processHandle.stdout.on('data', chunk => { stdout += chunk; });
  processHandle.stderr.on('data', chunk => { stderr += chunk; });
  const exit = new Promise((resolve, reject) => { processHandle.once('error', reject); processHandle.once('exit', code => resolve(code)); });
  t.after(async () => { if (processHandle.exitCode === null && processHandle.signalCode === null) processHandle.kill(); await exit; });
  return { processHandle, exit, output: () => ({ stdout, stderr }) };
}
async function ready(handle, pattern) {
  for (let i = 0; i < 300; i++) {
    const match = handle.output().stderr.match(pattern);
    if (match) return match;
    if (handle.processHandle.exitCode !== null) throw new Error('CLI exited before readiness');
    await delay(20);
  }
  throw new Error('CLI readiness timeout');
}

test('separate CLI relay, outbound agent and SDK client over verified TLS', { skip: !openssl && 'OpenSSL executable unavailable', timeout: 25000 }, async t => {
  fs.mkdirSync('.or-local', { recursive: true });
  const dir = fs.mkdtempSync(path.resolve('.or-local/tls-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'workspace'); fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'fixture.txt'), 'TLS fixture');
  const cert = path.join(dir, 'certificate.pem'), key = path.join(dir, 'key.pem'), conf = path.join(dir, 'openssl.conf');
  fs.writeFileSync(conf, '[req]\ndistinguished_name=dn\nx509_extensions=extensions\nprompt=no\n[dn]\nCN=127.0.0.1\n[extensions]\nsubjectAltName=IP:127.0.0.1\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,digitalSignature,keyEncipherment\n');
  const generated = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-keyout', key, '-out', cert, '-config', conf], { stdio: 'ignore' });
  assert.equal(generated.status, 0, 'Generate fixture TLS certificate');
  const owner = secret();
  const relay = child(t, ['src/cli.mjs', 'relay'], { OR_OWNER_TOKEN: owner, OR_PORT: '0', OR_TLS_KEY: key, OR_TLS_CERT: cert });
  const port = Number((await ready(relay, /listening on port (\d+)/))[1]);
  const base = `https://127.0.0.1:${port}`;
  const ca = fs.readFileSync(cert);
  const manage = route => new Promise((resolve, reject) => {
    const req = https.request(`${base}/manage/${route}`, { method: 'POST', ca, headers: { Authorization: `Bearer ${owner}`, 'Content-Type': 'application/json' } }, res => {
      const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()) }));
    });
    req.on('error', reject); req.end('{}');
  });
  await assert.rejects(fetch(base), /fetch failed/); // Untrusted self-signed certificate rejected.
  const { code } = (await manage('pair')).body;
  const agent = child(t, ['src/cli.mjs', 'agent'], { OR_RELAY: base, OR_WORKSPACE: root, OR_PAIR_CODE: code, OR_DEVICE_NAME: 'TLS device', NODE_EXTRA_CA_CERTS: cert });
  await ready(agent, /OR agent: connected/);
  const devices = await new Promise((resolve, reject) => {
    https.get(`${base}/manage/devices`, { ca, headers: { Authorization: `Bearer ${owner}` } }, res => { const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString()))); }).on('error', reject);
  });
  const clientToken = (await manage(`devices/${devices[0].id}/token`)).body.clientToken;
  const script = `import { Client } from '@modelcontextprotocol/sdk/client/index.js'; import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'; const c = new Client({name:'TLS contract',version:'1.0.0'}); await c.connect(new StreamableHTTPClientTransport(new URL(process.env.OR_ENDPOINT),{requestInit:{headers:{Authorization:'Bearer '+process.env.OR_CLIENT_TOKEN}}})); const result = await c.callTool({name:'read_file',arguments:{path:'fixture.txt'}}); process.stdout.write(result.content[0].text); await c.close();`;
  const client = child(t, ['--input-type=module', '-e', script], { NODE_EXTRA_CA_CERTS: cert, OR_ENDPOINT: `${base}/mcp/${devices[0].id}`, OR_CLIENT_TOKEN: clientToken });
  assert.equal(await client.exit, 0, 'SDK client exited successfully');
  assert.equal(JSON.parse(client.output().stdout).text, 'TLS fixture');
  assert.equal((await manage(`devices/${devices[0].id}/revoke`)).status, 200);
  await ready(agent, /OR agent: revoked/);
  assert.equal(await agent.exit, 0);
});
