#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { createCore, createMcp, requiresApproval, failure } from './tools.mjs';
import { createRelay } from './relay.mjs';
import { pairAgent, runAgent, relayUrl } from './agent.mjs';
import { loadIdentity, saveIdentity } from './state.mjs';
import { createDesktop } from './desktop.mjs';

const mode = process.argv[2] ?? 'stdio';
const stop = new AbortController();
process.once('SIGTERM', () => stop.abort());
process.once('SIGINT', () => stop.abort());

if (mode === 'relay') {
  const key = process.env.OR_TLS_KEY;
  const cert = process.env.OR_TLS_CERT;
  if (Boolean(key) !== Boolean(cert)) throw new Error('Provide both TLS key and certificate');
  const relay = createRelay({ ownerToken: process.env.OR_OWNER_TOKEN, host: process.env.OR_HOST ?? '127.0.0.1', port: Number(process.env.OR_PORT ?? 8765), stateFile: process.env.OR_STATE_FILE, allowedHosts: process.env.OR_ALLOWED_HOSTS?.split(',').map(value => value.trim()).filter(Boolean), allowedOrigins: process.env.OR_ALLOWED_ORIGINS?.split(',').map(value => value.trim()).filter(Boolean), publicOrigin: process.env.OR_PUBLIC_ORIGIN, tls: key ? { key: readFileSync(key), cert: readFileSync(cert), minVersion: 'TLSv1.2' } : undefined });
  const address = await relay.listen();
  process.stderr.write(`OR relay listening on port ${address.port}\n`);
  stop.signal.addEventListener('abort', () => { void relay.close(); }, { once: true });
} else if (mode === 'desktop') {
  const desktop = createDesktop({ accessToken: process.env.OR_DESKTOP_TOKEN, root: process.env.OR_WORKSPACE, allowWrite: process.env.OR_ALLOW_WRITE === '1', allowTerminal: process.env.OR_ALLOW_TERMINAL === '1', stateFile: process.env.OR_DEVICE_STATE, stateKey: process.env.OR_DEVICE_KEY, port: Number(process.env.OR_DESKTOP_PORT ?? 8766) });
  const address = await desktop.listen();
  process.stderr.write(`OR local device at http://127.0.0.1:${address.port}\n`);
  stop.signal.addEventListener('abort', () => { void desktop.close(); }, { once: true });
} else if (mode === 'stdio' || mode === 'agent') {
  const core = createCore({ root: process.env.OR_WORKSPACE, allowWrite: process.env.OR_ALLOW_WRITE === '1', allowTerminal: process.env.OR_ALLOW_TERMINAL === '1' });
  if (mode === 'stdio') {
    const server = createMcp(core);
    const close = async () => { core.close(); await server.close(); };
    stop.signal.addEventListener('abort', () => { void close(); }, { once: true });
    process.stdin.once('end', () => { void close(); });
    await server.connect(new StdioServerTransport());
  } else {
    const baseUrl = relayUrl(process.env.OR_RELAY);
    const stateFile = process.env.OR_DEVICE_STATE;
    const stateKey = process.env.OR_DEVICE_KEY;
    const identity = process.env.OR_PAIR_CODE
      ? await pairAgent({ baseUrl, code: process.env.OR_PAIR_CODE, name: process.env.OR_DEVICE_NAME ?? 'OR device', core })
      : (stateFile ? loadIdentity(stateFile, stateKey, baseUrl) : null) ?? { id: process.env.OR_DEVICE_ID, deviceToken: process.env.OR_DEVICE_TOKEN };
    if (stateFile && process.env.OR_PAIR_CODE) saveIdentity(stateFile, stateKey, baseUrl, identity);
    const interactive = process.stdin.isTTY && process.stderr.isTTY;
    const review = interactive ? createInterface({ input: process.stdin, output: process.stderr }) : null;
    const wrapped = {
      names: core.names,
      close: () => core.close(),
      async reviewAndCall(name, args, context) {
        if (requiresApproval(name)) {
          if (!review) return failure('Sensitive remote action requires local interactive approval');
          const serialized = JSON.stringify(args);
          const preview = serialized.length > 12000 ? `${serialized.slice(0, 12000)}… (${serialized.length} characters)` : serialized;
          const answer = await review.question(`Approve ${name} ${preview}? [y/N] `, { signal: context.signal }).catch(() => '');
          if (answer.toLowerCase() !== 'y') return failure('Local user denied action');
        }
        if (!await context.authorize()) return failure('Job authorization expired');
        return core.call(name, args);
      }
    };
    try { await runAgent({ baseUrl, ...identity, core: wrapped, signal: stop.signal, status: state => process.stderr.write(`OR agent: ${state}\n`) }); }
    finally { review?.close(); }
  }
} else {
  process.stderr.write('Usage: or [stdio|relay|agent|desktop]\n');
  process.exitCode = 2;
}
