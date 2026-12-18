import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { inflateRawSync } from 'node:zlib';

const MAX_DOCUMENT = 4 * 1024 * 1024;
const MAX_ZIP_EXPANDED = 16 * 1024 * 1024;
const types = new Set(['.docx', '.xlsx', '.pdf']);
export const isDocument = name => types.has(path.extname(name).toLowerCase());

// Validate ZIP sizes and the central-directory layout before loading Office files.
// The parser runs in a separate bounded worker as a second resource boundary.
export function checkZip(bytes) {
  let end = -1;
  for (let index = bytes.length - 22; index >= Math.max(0, bytes.length - 65557); index--) {
    if (bytes.readUInt32LE(index) === 0x06054b50 && index + 22 + bytes.readUInt16LE(index + 20) === bytes.length) { end = index; break; }
  }
  if (end < 0 || bytes.readUInt16LE(end + 4) || bytes.readUInt16LE(end + 6)) throw new Error('Invalid ZIP archive');
  const entries = bytes.readUInt16LE(end + 10);
  const size = bytes.readUInt32LE(end + 12);
  let cursor = bytes.readUInt32LE(end + 16);
  const directoryStart = cursor;
  if (entries > 2000 || cursor + size !== end) throw new Error('ZIP directory exceeds limit');
  let total = 0;
  for (let i = 0; i < entries; i++) {
    if (cursor + 46 > end || bytes.readUInt32LE(cursor) !== 0x02014b50) throw new Error('Invalid ZIP central directory');
    const compressed = bytes.readUInt32LE(cursor + 20);
    const expanded = bytes.readUInt32LE(cursor + 24);
    total += expanded;
    if (total > MAX_ZIP_EXPANDED || compressed > MAX_DOCUMENT || bytes.readUInt16LE(cursor + 8) & 1) throw new Error('ZIP expansion or encryption denied');
    const local = bytes.readUInt32LE(cursor + 42);
    const method = bytes.readUInt16LE(cursor + 10);
    if (local + 30 > directoryStart || bytes.readUInt32LE(local) !== 0x04034b50 || bytes.readUInt16LE(local + 8) !== method) throw new Error('Invalid ZIP local header');
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    if (start + compressed > directoryStart) throw new Error('Invalid ZIP entry offset');
    if (method === 0) {
      if (compressed !== expanded) throw new Error('Invalid stored ZIP entry');
    } else if (method === 8) {
      const decoded = inflateRawSync(bytes.subarray(start, start + compressed), { maxOutputLength: Math.max(1, expanded) });
      if (decoded.length !== expanded) throw new Error('ZIP entry size mismatch');
    } else throw new Error('Unsupported ZIP compression');
    cursor += 46 + bytes.readUInt16LE(cursor + 28) + bytes.readUInt16LE(cursor + 30) + bytes.readUInt16LE(cursor + 32);
  }
  if (cursor !== end) throw new Error('Invalid ZIP central directory');
}

export class Documents {
  #active = false;
  constructor(workspace, scratch = os.tmpdir()) { this.workspace = workspace; this.scratch = scratch; }

  async perform(name, operation, args = {}) {
    if (this.#active) throw new Error('A document operation is already running');
    const extension = path.extname(name).toLowerCase();
    if (!types.has(extension)) throw new Error('Unsupported document format');
    this.#active = true;
    let directory;
    try {
      const target = this.workspace.resolve(name, operation === 'write');
      const exists = fs.existsSync(target);
      if (operation === 'write' && exists && !args.overwrite && args.mode !== 'append') throw new Error('File already exists');
      const initial = exists ? this.workspace.readBuffer(name, MAX_DOCUMENT) : null;
      if (!initial && operation !== 'write') throw new Error('Document missing');
      if (initial && extension !== '.pdf') checkZip(initial);
      directory = fs.mkdtempSync(path.join(this.scratch, 'or-document-'));
      const stagingPath = path.join(directory, `document${extension}`);
      if (operation === 'edit_pdf') {
        let sourceBytes = 0;
        const operations = args.operations.map(item => {
          if (item.type !== 'insert') return item;
          if (Boolean(item.markdown !== undefined) === Boolean(item.sourcePdfPath)) throw new Error('Provide exactly one insertion source');
          if (!item.sourcePdfPath) return item;
          if (path.extname(item.sourcePdfPath).toLowerCase() !== '.pdf') throw new Error('PDF source required');
          const source = this.workspace.readBuffer(item.sourcePdfPath, MAX_DOCUMENT);
          sourceBytes += source.length;
          if (sourceBytes > MAX_DOCUMENT) throw new Error('PDF sources exceed limit');
          return { type: item.type, pageIndex: item.pageIndex, source };
        });
        args = { operations };
      }
      if (initial) fs.writeFileSync(stagingPath, initial, { flag: 'wx', mode: 0o600 });
      const result = await new Promise((resolve, reject) => {
        const worker = new Worker(new URL('./document-worker.mjs', import.meta.url), {
          workerData: { stagingPath, extension, operation, args }, resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 }, env: {}
        });
        let finished = false;
        const finish = (error, value) => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          void worker.terminate().then(() => error ? reject(error) : resolve(value));
        };
        const timer = setTimeout(() => finish(new Error('Document operation timed out')), 8000);
        worker.once('message', message => finish(message.error ? new Error(message.error) : null, message.result));
        worker.once('error', () => finish(new Error('Document worker failed')));
        worker.once('exit', code => { if (code !== 0) finish(new Error('Document worker exited')); });
      });
      if (operation === 'read') return result;
      // Verify the original has not changed while the worker was operating.
      if (initial && !this.workspace.readBuffer(name, MAX_DOCUMENT).equals(initial)) throw new Error('Document changed during operation');
      const output = fs.readFileSync(stagingPath);
      if (output.length > MAX_DOCUMENT) throw new Error('Document too large');
      if (extension !== '.pdf') checkZip(output);
      this.workspace.write(name, output, exists, MAX_DOCUMENT);
      return result;
    } finally {
      if (directory) fs.rmSync(directory, { recursive: true, force: true });
      this.#active = false;
    }
  }
}
