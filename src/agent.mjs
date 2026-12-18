import { setTimeout as delay } from 'node:timers/promises';
import { requiresApproval, failure } from './tools.mjs';

export function relayUrl(raw) {
  const url = new URL(raw);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Provide a relay origin');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))) throw new Error('HTTPS required off loopback');
  return url.origin;
}

async function post(base, path, token, body, signal) {
  const response = await fetch(`${base}${path}`, {
    method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000)
  });
  if (!response.ok) { const error = new Error(`Relay returned ${response.status}`); error.status = response.status; throw error; }
  return response.json();
}

export async function pairAgent({ baseUrl, code, name, core }) {
  return post(relayUrl(baseUrl), '/agent/pair', null, { code, name, tools: core.names });
}

export async function revokeAgent({ baseUrl, id, deviceToken }) {
  return post(relayUrl(baseUrl), `/agent/${id}/revoke`, deviceToken, {});
}

export async function runAgent({ baseUrl, id, deviceToken, core, signal, pollMs = 250, status = () => {} }) {
  const base = relayUrl(baseUrl);
  if (!/^[a-f0-9-]{36}$/.test(id) || !/^[A-Za-z0-9_-]{32,128}$/.test(deviceToken)) throw new Error('Invalid device identity');
  let connected = false;
  try {
    while (!signal.aborted) {
      try {
        const { job } = await post(base, `/agent/${id}/poll`, deviceToken, { tools: core.names }, signal);
        if (!connected) { connected = true; status('connected'); }
        if (job) {
          const deadline = AbortSignal.any([signal, AbortSignal.timeout(Math.max(0, Math.min(job.remainingMs, 300000)))]);
          const authorize = async () => {
            if (deadline.aborted) return false;
            try { await post(base, `/agent/${id}/authorize`, deviceToken, { jobId: job.id }, deadline); return true; }
            catch { return false; }
          };
          const result = core.reviewAndCall
            ? await core.reviewAndCall(job.tool, job.args, { signal: deadline, authorize })
            : !requiresApproval(job.tool) && await authorize()
              ? await core.call(job.tool, job.args)
              : failure('Job unavailable or local approval required');
          if (signal.aborted) break;
          await post(base, `/agent/${id}/result`, deviceToken, { jobId: job.id, result }, signal);
        }
      } catch (error) {
        if (error.status === 401) { status('revoked'); return; }
        if (connected) { connected = false; status('disconnected'); }
      }
      try { await delay(pollMs, undefined, { signal }); } catch { break; }
    }
  } finally { core.close(); status('stopped'); }
}
