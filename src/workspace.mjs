import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { detectLineEnding, normalizeLineEndings } from './vendor/lineEndingHandler.ts';
import { fuzzySuggestion } from './fuzzy.mjs';

export const MAX_FILE = 1024 * 1024;
const MAX_ENTRIES = 5000;

export class Workspace {
  #fuzzyActive = false;
  constructor(root) {
    if (!root) throw new Error('OR_WORKSPACE must designate an existing directory');
    this.root = fs.realpathSync(root);
    if (!fs.statSync(this.root).isDirectory() || this.root === path.parse(this.root).root) {
      throw new Error('Select a dedicated workspace directory');
    }
  }

  resolve(name, allowMissing = false) {
    if (typeof name !== 'string' || !name || path.isAbsolute(name) || name.includes('\\') || name.includes('\0') || name.includes(':')) {
      throw new Error('Use relative workspace paths');
    }
    const parts = name.split('/');
    if (parts.includes('..')) throw new Error('Path traversal denied');
    let current = this.root;
    for (const part of parts.filter(part => part && part !== '.')) {
      current = path.join(current, part);
      let stat;
      try { stat = fs.lstatSync(current); } catch (error) {
        if (error.code === 'ENOENT' && allowMissing) continue;
        throw new Error('Workspace path does not exist');
      }
      if (stat.isSymbolicLink() || (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1))) {
        throw new Error('Links and special files are denied');
      }
    }
    return current;
  }

  readBuffer(name, limit = MAX_FILE) {
    const target = this.resolve(name);
    const fd = fs.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
    try {
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) throw new Error('Regular file size limit exceeded');
      const bytes = Buffer.alloc(Math.min(limit + 1, stat.size + 1));
      let length = 0;
      while (length < bytes.length) {
        const read = fs.readSync(fd, bytes, length, bytes.length - length, length);
        if (!read) break;
        length += read;
      }
      if (length > stat.size) throw new Error('File changed during read');
      return bytes.subarray(0, length);
    } finally { fs.closeSync(fd); }
  }

  read(name) {
    const bytes = this.readBuffer(name);
    if (bytes.includes(0)) throw new Error('Text file required');
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }

  write(name, content, replace = false, limit = MAX_FILE) {
    if (Buffer.byteLength(content) > limit) throw new Error('File exceeds 1 MiB');
    const target = this.resolve(name, true);
    if (target === this.root) throw new Error('Choose a file');
    this.resolve(path.posix.dirname(name));
    let mode = 0o600;
    if (replace) {
      const stat = fs.statSync(this.resolve(name));
      if (!stat.isFile()) throw new Error('Choose a regular file');
      mode = stat.mode & 0o777;
    }
    const temporary = path.join(path.dirname(target), `.or-${randomUUID()}`);
    let created = false;
    try {
      const fd = fs.openSync(temporary, 'wx', mode);
      created = true;
      try { fs.writeFileSync(fd, content); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      if (replace) fs.renameSync(temporary, target);
      else fs.linkSync(temporary, target);
    } finally {
      if (created && fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
  }

  async edit(name, oldText, newText, expected = 1) {
    const content = this.read(name);
    const style = detectLineEnding(content);
    const before = normalizeLineEndings(oldText, style);
    const after = normalizeLineEndings(newText, style);
    if (!before) throw new Error('Empty match denied');
    const parts = content.split(before);
    if (parts.length === 1 && !this.#fuzzyActive) {
      this.#fuzzyActive = true;
      try {
        const suggestion = await fuzzySuggestion(content, before);
        if (suggestion?.similarity >= 0.7) throw new Error(`Exact match not found. Closest text (${Math.round(suggestion.similarity * 100)}% similarity): ${JSON.stringify(suggestion.closest)}`);
      } finally { this.#fuzzyActive = false; }
    }
    if (parts.length - 1 !== expected) throw new Error('Exact match count differs from expected occurrences');
    this.write(name, parts.join(after), true);
    return { occurrences: expected };
  }

  list(name = '.', depth = 1) {
    const entries = [];
    let examined = 0;
    function visit(workspace, directory, remaining) {
      const handle = fs.opendirSync(workspace.resolve(directory));
      try {
        for (let item = handle.readSync(); item; item = handle.readSync()) {
          if (++examined > MAX_ENTRIES) throw new Error('Directory scan exceeds entry limit');
          const relative = path.posix.join(directory, item.name);
          try { workspace.resolve(relative); } catch { continue; }
          entries.push({ path: relative, type: item.isDirectory() ? 'directory' : 'file' });
          if (item.isDirectory() && remaining > 1) visit(workspace, relative, remaining - 1);
        }
      } finally { handle.closeSync(); }
    }
    visit(this, name, depth);
    return entries;
  }

  metadata(name) {
    const stat = fs.statSync(this.resolve(name));
    return { path: name, type: stat.isDirectory() ? 'directory' : 'file', size: stat.size, modified: stat.mtime.toISOString() };
  }

  mkdir(name) {
    const target = this.resolve(name, true);
    fs.mkdirSync(target, { recursive: true, mode: 0o700 });
  }

  move(from, to) {
    const source = this.resolve(from);
    const target = this.resolve(to, true);
    if (source === this.root || target === this.root || fs.existsSync(target)) throw new Error('Move requires a new destination');
    this.resolve(path.posix.dirname(to));
    fs.renameSync(source, target);
  }
}
