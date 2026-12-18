import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { setImmediate as yieldLoop } from 'node:timers/promises';
import { isDocument } from './documents.mjs';

export class Searches {
  constructor(workspace, documents) { this.workspace = workspace; this.documents = documents; this.sessions = new Map(); }
  start(options) {
    this.workspace.resolve(options.path);
    if (this.sessions.size >= 16) {
      for (const [id, session] of this.sessions) if (session.status !== 'running') this.sessions.delete(id);
      if (this.sessions.size >= 16) throw new Error('Search session limit reached');
    }
    const sessionId = randomUUID();
    const session = { results: [], status: 'running', truncated: false, cancelled: false };
    this.sessions.set(sessionId, session);
    void this.scan(session, options);
    return { sessionId, status: 'running' };
  }
  async scan(session, { path: directory, pattern, searchType, ignoreCase, maxResults, includeHidden, filePattern, timeout_ms }) {
    const deadline = performance.now() + timeout_ms;
    let bytes = 0;
    let examined = 0;
    const normalize = value => ignoreCase ? value.toLowerCase() : value;
    const needle = normalize(pattern);
    const matchPath = value => needle.includes('*') || needle.includes('?') ? path.matchesGlob(normalize(path.basename(value)), needle) || path.matchesGlob(normalize(value), needle) : normalize(value).includes(needle);
    try {
      await yieldLoop();
      if (session.cancelled) return;
      const entries = this.workspace.list(directory, 8);
      for (const entry of entries) {
        if (session.cancelled) break;
        if (performance.now() >= deadline || session.results.length >= maxResults || bytes >= 8 * 1024 * 1024) { session.truncated = true; break; }
        if (++examined % 16 === 0) await yieldLoop();
        if (entry.type !== 'file' || (!includeHidden && entry.path.split('/').some(part => part.startsWith('.') && part !== '.'))) continue;
        if (filePattern && !path.matchesGlob(normalize(path.basename(entry.path)), normalize(filePattern))) continue;
        if (searchType === 'files') {
          if (matchPath(entry.path)) session.results.push({ path: entry.path });
          continue;
        }
        let content;
        try {
          if (isDocument(entry.path)) {
            const result = await this.documents.perform(entry.path, 'read', { offset: 0, length: 200 });
            content = typeof result.content === 'string' ? result.content : result.pages.join('\n');
          } else content = this.workspace.read(entry.path);
        } catch { continue; }
        if (session.cancelled) break;
        if (performance.now() >= deadline) { session.truncated = true; break; }
        bytes += Buffer.byteLength(content);
        for (const [index, line] of content.split(/\r\n|\n|\r/).entries()) {
          if (normalize(line).includes(needle)) session.results.push({ path: entry.path, line: index + 1, text: line.slice(0, 512) });
          if (session.results.length >= maxResults) { session.truncated = true; break; }
        }
      }
      session.status = session.cancelled ? 'stopped' : 'complete';
    } catch { session.status = 'error'; }
  }
  page(id, offset, length) {
    const session = this.sessions.get(id);
    if (!session) throw new Error('Unknown search session');
    const start = offset < 0 ? Math.max(0, session.results.length + offset) : offset;
    return { results: session.results.slice(start, start + length), total: session.results.length, status: session.status, truncated: session.truncated };
  }
  stop(id) {
    const session = this.sessions.get(id);
    if (!session) return false;
    session.cancelled = true;
    session.status = 'stopped';
    return true;
  }
  list() { return [...this.sessions].map(([sessionId, session]) => ({ sessionId, count: session.results.length, status: session.status, truncated: session.truncated })); }
  close() { for (const id of this.sessions.keys()) this.stop(id); }
}
