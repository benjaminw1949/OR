import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const CAPACITY = 64 * 1024;
const MAX_SESSIONS = 16;

export class Terminal {
  constructor(workspace, enabled = false) {
    this.workspace = workspace;
    this.enabled = enabled && process.platform === 'darwin';
    this.sessions = new Map();
  }

  start(command, cwd, timeout) {
    if (!this.enabled) throw new Error('Terminal requires explicit opt-in and macOS containment');
    if (this.sessions.size >= MAX_SESSIONS) {
      for (const [id, session] of this.sessions) if (session.done) this.sessions.delete(id);
      if (this.sessions.size >= MAX_SESSIONS) throw new Error('Session limit reached');
    }
    const directory = this.workspace.resolve(cwd);
    const root = JSON.stringify(this.workspace.root);
    const profile = `(version 1) (deny default) (allow process-exec) (allow process-fork) (allow signal (target self)) (allow mach-lookup (global-name "com.apple.system.logger")) (allow sysctl-read) (allow file-read-metadata) (allow file-read* (subpath ${root}) (literal "/") (subpath "/System") (subpath "/usr/lib") (subpath "/usr/bin") (subpath "/bin") (literal "/dev/null") (literal "/dev/urandom") (literal "/dev/random") (literal "/dev/dtracehelper") (literal "/private/var/db/dyld")) (allow file-write* (subpath ${root}) (literal "/dev/null"))`;
    const child = spawn('/usr/bin/sandbox-exec', ['-p', profile, '/bin/sh', '-c', command], {
      cwd: directory, detached: true, env: { PATH: '/usr/bin:/bin', HOME: this.workspace.root, TMPDIR: this.workspace.root, LANG: 'C' }, stdio: ['pipe', 'pipe', 'pipe']
    });
    const id = randomUUID();
    const session = { child, output: Buffer.alloc(0), history: Buffer.alloc(0), dropped: 0, done: false, terminating: false, exitCode: null, signal: null };
    this.sessions.set(id, session);
    const append = chunk => {
      const data = Buffer.concat([session.output, chunk]);
      session.dropped += Math.max(0, data.length - CAPACITY);
      session.output = data.subarray(Math.max(0, data.length - CAPACITY));
      const history = Buffer.concat([session.history, chunk]);
      session.history = history.subarray(Math.max(0, history.length - CAPACITY));
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.stdin.on('error', () => {});
    child.on('error', () => append(Buffer.from('Unable to launch contained process')));
    const timer = setTimeout(() => {
      try { this.terminate(id); } catch { append(Buffer.from('Unable to terminate process group')); }
    }, timeout);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      session.done = true;
      session.exitCode = code;
      session.signal = signal;
    });
    return { sessionId: id };
  }

  get(id) {
    const session = this.sessions.get(id);
    if (!session) throw new Error('Unknown session');
    return session;
  }

  read(id, offset = 0, length) {
    const session = this.get(id);
    const dropped = session.dropped;
    let output;
    if (offset !== 0) {
      const lines = session.history.toString('utf8').split('\n');
      output = (offset < 0 ? lines.slice(offset) : lines.slice(offset, offset + (length ?? 200))).join('\n');
    } else {
      let end = session.output.length;
      if (length !== undefined) {
        let cursor = -1;
        for (let line = 0; line < length; line++) {
          cursor = session.output.indexOf(10, cursor + 1);
          if (cursor < 0) break;
        }
        if (cursor >= 0) end = cursor + 1;
      }
      output = session.output.subarray(0, end).toString('utf8');
      session.output = session.output.subarray(end);
      session.dropped = 0;
    }
    return { output, dropped, retainedWindow: offset !== 0, done: session.done, exitCode: session.exitCode, signal: session.signal };
  }

  interact(id, input) {
    const session = this.get(id);
    if (session.done || !session.child.stdin.writable) throw new Error('Session closed');
    if (session.child.stdin.writableLength > CAPACITY) throw new Error('Input buffer full');
    session.child.stdin.write(input);
  }

  terminate(id) {
    const session = this.get(id);
    if (session.done || session.terminating || !session.child.pid) return;
    try { process.kill(-session.child.pid, 'SIGKILL'); }
    catch (error) {
      if (error.code !== 'ESRCH' && session.child.exitCode === null && session.child.signalCode === null) throw error;
    }
    session.terminating = true;
  }

  list() {
    return [...this.sessions].map(([sessionId, session]) => ({ sessionId, done: session.done, exitCode: session.exitCode }));
  }

  close() { for (const id of this.sessions.keys()) this.terminate(id); }
}
