import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createDesktop } from '../src/desktop.mjs';
import { createRelay } from '../src/relay.mjs';

const browserPath = process.env.OR_CHROME ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
if (!browserPath || !fs.existsSync(browserPath)) throw new Error('Set OR_CHROME to an installed Chromium browser');
fs.mkdirSync('.or-local', { recursive: true });
const dir = fs.mkdtempSync(path.resolve('.or-local/browser-'));
const root = path.join(dir, 'workspace'); fs.mkdirSync(root);
const owner = randomBytes(32).toString('base64url'), local = randomBytes(32).toString('base64url');
let relay, desktop, chrome, client;
const sockets = [];
async function until(fn, label) {
  for (let i = 0; i < 300; i++) { const result = await fn(); if (result) return result; await delay(50); }
  throw new Error(`Timed out: ${label}`);
}
async function tab(debugOrigin, url) {
  const page = await (await fetch(`${debugOrigin}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })).json();
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  sockets.push(socket);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  let nextId = 0;
  const pending = new Map();
  socket.addEventListener('message', event => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
    }
    if (msg.method === 'Page.javascriptDialogOpening') void send('Page.handleJavaScriptDialog', { accept: true });
  });
  function send(method, params = {}) {
    const id = ++nextId;
    return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  }
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error('Browser expression failed');
    return result.result.value;
  }
  await send('Page.enable');
  const navigation = await send('Page.navigate', { url });
  if (navigation.errorText) throw new Error(`Browser navigation failed: ${navigation.errorText}`);
  await until(() => evaluate(`location.origin === ${JSON.stringify(new URL(url).origin)} && document.readyState === 'complete' && !!document.querySelector('main')`), 'page load');
  const fill = (selector, value) => evaluate(`document.querySelector(${JSON.stringify(selector)}).value = ${JSON.stringify(value)}`);
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  return { evaluate, fill, click, send };
}
try {
  relay = createRelay({ ownerToken: owner, jobTimeout: 20000 });
  const relayAddress = await relay.listen();
  const relayUrl = `http://127.0.0.1:${relayAddress.port}`;
  desktop = createDesktop({ accessToken: local, root, allowWrite: true, pollMs: 50 });
  const desktopAddress = await desktop.listen();
  const desktopUrl = `http://127.0.0.1:${desktopAddress.port}`;
  const profile = path.join(dir, 'chrome');
  chrome = spawn(browserPath, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-default-apps', '--disable-extensions', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1', '--no-proxy-server', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', `--user-data-dir=${profile}`, '--window-size=1100,900', 'about:blank'], { stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  await until(() => fs.existsSync(portFile), 'isolated browser start');
  const debugOrigin = `http://127.0.0.1:${fs.readFileSync(portFile, 'utf8').split('\n')[0]}`;
  const ownerTab = await tab(debugOrigin, relayUrl);
  await ownerTab.fill('#owner', owner); await ownerTab.click('#connect');
  await until(() => ownerTab.evaluate("!document.querySelector('#pair').disabled"), 'owner unlock');
  await ownerTab.click('#pair');
  const code = await until(() => ownerTab.evaluate("document.querySelector('#code').value"), 'pairing code');
  const deviceTab = await tab(debugOrigin, desktopUrl);
  await deviceTab.fill('#token', local); await deviceTab.click('#unlock');
  await until(() => deviceTab.evaluate("!document.querySelector('#connection').hidden"), 'desktop unlock');
  await deviceTab.fill('#relay', relayUrl); await deviceTab.fill('#device', 'Browser fixture'); await deviceTab.fill('#pairCode', code); await deviceTab.click('#connectDevice');
  await until(() => deviceTab.evaluate("document.querySelector('#status').textContent === 'connected'"), 'device paired');
  await ownerTab.fill('#owner', owner); await ownerTab.click('#connect');
  await until(() => ownerTab.evaluate("document.querySelector('.device')?.textContent.includes('Browser fixture')"), 'inventory display');
  await ownerTab.evaluate("[...document.querySelectorAll('.device button')].find(b => b.textContent === 'Issue client token').click()");
  const credential = await until(() => ownerTab.evaluate("document.querySelector('.device input')?.value"), 'client credential');
  const endpoint = await ownerTab.evaluate("[...document.querySelectorAll('.device small')].find(x=>x.textContent.startsWith('MCP endpoint:')).textContent.replace('MCP endpoint: ', '')");
  client = new Client({ name: 'OR browser smoke', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(endpoint), { requestInit: { headers: { Authorization: `Bearer ${credential}` } } }));
  const write = () => client.callTool({ name: 'write_file', arguments: { path: 'browser.txt', content: 'browser approval fixture' } });
  const denied = write();
  await until(() => deviceTab.evaluate("!document.querySelector('#approval').hidden"), 'pending review');
  assert.match(await deviceTab.evaluate("document.querySelector('#parameters').textContent"), /browser.txt/);
  await deviceTab.click('#deny');
  assert.equal((await denied).isError, true);
  assert(!fs.existsSync(path.join(root, 'browser.txt')));
  const approved = write();
  await until(() => deviceTab.evaluate("!document.querySelector('#approval').hidden"), 'second pending review');
  await deviceTab.click('#allow');
  assert.equal(JSON.parse((await approved).content[0].text).written, true);
  assert.equal(fs.readFileSync(path.join(root, 'browser.txt'), 'utf8'), 'browser approval fixture');
  await until(() => deviceTab.evaluate("document.querySelector('#approval').hidden"), 'approval cleared');
  const screenshot = await deviceTab.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync('.or-local/browser-smoke.png', Buffer.from(screenshot.data, 'base64'));
  await deviceTab.click('#revokeDevice');
  await until(() => deviceTab.evaluate("document.querySelector('#status').textContent === 'revoked'"), 'revoke device');
  console.log('Browser smoke passed: onboarding, inventory, scoped client token, local approval/denial, file write and device revocation.');
} finally {
  await client?.close();
  for (const socket of sockets) socket.close();
  if (chrome && chrome.exitCode === null) { chrome.kill(); await new Promise(resolve => { chrome.once('exit', resolve); setTimeout(resolve, 3000); }); }
  await desktop?.close(); await relay?.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
