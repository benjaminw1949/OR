import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createCore } from '../src/tools.mjs';
import { createHash } from 'node:crypto';
import http from 'node:http';

function fixture(t) {
  fs.mkdirSync('.or-local', { recursive: true });
  const parent = fs.mkdtempSync(path.resolve('.or-local/fixture-'));
  const root = path.join(parent, 'workspace');
  fs.mkdirSync(root);
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  return { parent, root };
}
const json = result => JSON.parse(result.content[0].text);

test('real stdio MCP SDK client discovers and invokes local tools', async t => {
  const { root, parent } = fixture(t);
  fs.writeFileSync(path.join(parent, 'outside'), 'secret fixture');
  fs.symlinkSync(path.join(parent, 'outside'), path.join(root, 'escape'));
  fs.linkSync(path.join(parent, 'outside'), path.join(root, 'hardlink'));
  const client = new Client({ name: 'OR contract test', version: '1.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: ['src/cli.mjs'], env: { OR_WORKSPACE: root, OR_ALLOW_WRITE: '1' } });
  await client.connect(transport);
  t.after(() => client.close());
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  const names = (await client.listTools()).tools.map(tool => tool.name);
  assert(names.includes('write_file'));
  assert(!names.includes('start_process'));
  assert.equal(json(await call('create_directory', { path: 'docs' })).created, true);
  assert.equal(json(await call('write_file', { path: 'docs/a.txt', content: 'one\r\ntwo\r\n' })).written, true);
  assert.equal(json(await call('edit_block', { path: 'docs/a.txt', oldText: 'one\ntwo', newText: 'first\nsecond' })).occurrences, 1);
  assert.equal(fs.readFileSync(path.join(root, 'docs/a.txt'), 'utf8'), 'first\r\nsecond\r\n');
  assert.equal(json(await call('read_file', { path: 'docs/a.txt' })).text, 'first\r\nsecond\r\n');
  assert.equal((await call('edit_block', { path: 'docs/a.txt', oldText: 'missing', newText: 'bad' })).isError, true);
  const fuzzy = await call('edit_block', { path: 'docs/a.txt', oldText: 'firzt\nsecond', newText: 'bad' });
  assert.equal(fuzzy.isError, true);
  assert.match(fuzzy.content[0].text, /Closest text/);
  assert.equal(fs.readFileSync(path.join(root, 'docs/a.txt'), 'utf8'), 'first\r\nsecond\r\n');
  const { sessionId } = json(await call('start_search', { pattern: 'second', searchType: 'content' }));
  let search;
  for (let i = 0; i < 100; i++) {
    search = json(await call('get_more_search_results', { sessionId }));
    if (search.status !== 'running') break;
    await delay(10);
  }
  assert.equal(search.results[0].line, 2);
  assert.equal(json(await call('stop_search', { sessionId })).stopped, true);
  assert.equal(json(await call('move_file', { source: 'docs/a.txt', destination: 'moved.txt' })).moved, true);
  assert.equal(json(await call('get_file_info', { path: 'moved.txt' })).type, 'file');
  assert(json(await call('list_directory', { path: '.', depth: 2 })).some(item => item.path === 'moved.txt'));
  assert.equal(json(await call('read_multiple_files', { paths: ['moved.txt'] }))[0].text, 'first\r\nsecond\r\n');
  assert(json(await call('get_usage_stats')).counts.read_file > 0);
  assert.equal(json(await call('write_file', { path: 'moved.txt', content: 'tail', mode: 'append' })).written, true);
  assert.equal(json(await call('read_file', { path: 'moved.txt', offset: -1 })).text, 'tail');
  assert.equal(json(await call('edit_block', { file_path: 'moved.txt', old_string: 'tail', new_string: 'last' })).occurrences, 1);
  assert.equal(json(await call('set_config_value', { key: 'fileReadLineLimit', value: 1 })).updated, true);
  assert.equal(json(await call('read_file', { path: 'moved.txt' })).text, 'first\r');
  assert.equal((await call('set_config_value', { key: 'allowedDirectories', value: ['.'] })).isError, true);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aTnEAAAAASUVORK5CYII=', 'base64');
  fs.writeFileSync(path.join(root, 'pixel.png'), png);
  const image = await call('read_file', { path: 'pixel.png' });
  assert.equal(image.content[0].type, 'image');
  assert.equal(image.content[0].data, png.toString('base64'));
  for (const path of ['../outside', 'escape', 'hardlink', parent]) assert.equal((await call('read_file', { path })).isError, true);
  assert.equal((await call('write_file', { path: '../outside', content: 'bad', overwrite: true })).isError, true);
  assert.equal((await call('read_file', { path: 123 })).isError, true);
  assert.equal(fs.readFileSync(path.join(parent, 'outside'), 'utf8'), 'secret fixture');
  const events = json(await call('get_recent_tool_calls'));
  assert(events.length > 10);
  for (const [i, { hash, ...event }] of events.entries()) {
    assert.equal(createHash('sha256').update(JSON.stringify(event)).digest('hex'), hash);
    if (i) assert.equal(event.previous, events[i - 1].hash);
  }
  assert(!JSON.stringify(events).includes('secret fixture'));
});

test('read-only by default, no mutation or terminal calls', async t => {
  const { root } = fixture(t);
  const core = createCore({ root });
  t.after(() => core.close());
  assert.equal((await core.call('write_file', { path: 'no', content: 'no' })).isError, true);
  assert.equal((await core.call('start_process', { command: 'echo nope' })).isError, true);
  assert.equal((await core.call('__proto__', {})).isError, true);
  assert.deepEqual(fs.readdirSync(root), []);
  fs.writeFileSync(path.join(root, 'fixture.txt'), 'needle');
  const { sessionId } = json(await core.call('start_search', { pattern: 'needle', searchType: 'content' }));
  assert.equal(json(await core.call('list_searches', {}))[0].status, 'running');
  assert.equal(json(await core.call('stop_search', { sessionId })).stopped, true);
  assert.equal(json(await core.call('get_more_search_results', { sessionId })).status, 'stopped');
});

test('macOS contained terminal supports interaction, output and cancellation', { skip: process.platform !== 'darwin' }, async t => {
  const { root, parent } = fixture(t);
  fs.writeFileSync(path.join(parent, 'outside'), 'protected');
  const core = createCore({ root, allowTerminal: true });
  t.after(() => core.close());
  const call = (name, args = {}) => core.call(name, args);
  const { sessionId } = json(await call('start_process', { command: 'read line; printf "received:%s\\n" "$line"; cat ../outside; printf bad > ../outside; printf ok > inside' }));
  await call('interact_with_process', { sessionId, input: 'hello\n' });
  let output = '';
  let state;
  for (let i = 0; i < 100; i++) {
    state = json(await call('read_process_output', { sessionId }));
    output += state.output;
    if (state.done) break;
    await delay(30);
  }
  assert(state.done, output);
  assert.match(output, /received:hello/);
  assert(!output.includes('protected'));
  assert.equal(fs.readFileSync(path.join(parent, 'outside'), 'utf8'), 'protected');
  assert.equal(fs.readFileSync(path.join(root, 'inside'), 'utf8'), 'ok');
  const running = json(await call('start_process', { command: 'sleep 30' })).sessionId;
  await call('force_terminate', { sessionId: running });
  for (let i = 0; i < 100; i++) {
    state = json(await call('read_process_output', { sessionId: running }));
    if (state.done) break;
    await delay(30);
  }
  assert(state.done);
  assert.equal(state.signal, 'SIGKILL');
  let connections = 0;
  const listener = http.createServer((req, res) => { connections++; res.end('fixture'); });
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { listener.close(resolve); listener.closeAllConnections(); }));
  const network = json(await call('start_process', { command: `curl --max-time 1 http://127.0.0.1:${listener.address().port}` })).sessionId;
  for (let i = 0; i < 100; i++) { state = json(await call('read_process_output', { sessionId: network })); if (state.done) break; await delay(30); }
  assert(state.done); assert.notEqual(state.exitCode, 0); assert.equal(connections, 0);
  const outputSession = json(await call('start_process', { command: 'yes x | head -c 100000' })).sessionId;
  for (let i = 0; i < 100; i++) { if (json(await call('list_sessions')).find(item => item.sessionId === outputSession).done) break; await delay(30); }
  const bounded = json(await call('read_process_output', { sessionId: outputSession }));
  assert(bounded.done); assert(Buffer.byteLength(bounded.output) <= 65536); assert(bounded.dropped > 0);
  assert(json(await call('list_processes')).some(item => item.sessionId === outputSession));
  const expires = json(await call('start_process', { command: 'sleep 30', timeout_ms: 100 })).sessionId;
  for (let i = 0; i < 100; i++) { state = json(await call('read_process_output', { sessionId: expires })); if (state.done) break; await delay(30); }
  assert(state.done); assert.equal(state.signal, 'SIGKILL');
  const kill = json(await call('start_process', { command: 'sleep 30' })).sessionId;
  assert.equal(json(await call('kill_process', { sessionId: kill })).terminated, true);
  assert.equal(json(await call('kill_process', { sessionId: kill })).terminated, true);
  for (let i = 0; i < 100; i++) { state = json(await call('read_process_output', { sessionId: kill })); if (state.done) break; await delay(30); }
  assert(state.done);
});
