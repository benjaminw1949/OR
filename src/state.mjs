import fs from 'node:fs';
import path from 'node:path';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';

const MAX_STATE = 2 * 1024 * 1024;
function validateStat(stat) {
  if (!stat.isFile() || stat.nlink !== 1 || (process.platform !== 'win32' && (stat.mode & 0o077))) throw new Error('State file must be private and regular');
  if (stat.size > MAX_STATE) throw new Error('State file too large');
}

export function readPrivateJson(filename) {
  let fd;
  try {
    const before = fs.lstatSync(filename);
    validateStat(before);
    fd = fs.openSync(filename, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
    const stat = fs.fstatSync(fd);
    validateStat(stat);
    if (before.dev !== stat.dev || before.ino !== stat.ino) throw new Error('State file changed during open');
    const data = fs.readFileSync(fd);
    if (data.length > MAX_STATE) throw new Error('State file too large');
    return JSON.parse(data.toString('utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}

function privateTarget(filename) {
  const target = path.resolve(filename);
  const parent = fs.lstatSync(path.dirname(target));
  if (!parent.isDirectory() || (process.platform !== 'win32' && parent.mode & 0o022)) throw new Error('State directory must be private and writable');
  return target;
}

export function lockPrivateState(filename) {
  const lock = `${privateTarget(filename)}.lock`;
  let fd;
  try { fd = fs.openSync(lock, 'wx', 0o600); }
  catch (error) { if (error.code === 'EEXIST') throw new Error('Relay state already in use'); throw error; }
  try {
    const identity = fs.fstatSync(fd);
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid }));
    let released = false;
    return () => {
      if (released) return;
      released = true;
      fs.closeSync(fd);
      try {
        const current = fs.lstatSync(lock);
        if (current.dev === identity.dev && current.ino === identity.ino) fs.unlinkSync(lock);
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    };
  } catch (error) { fs.closeSync(fd); fs.unlinkSync(lock); throw error; }
}

export function writePrivateJson(filename, data) {
  const target = privateTarget(filename);
  try { validateStat(fs.lstatSync(target)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const bytes = Buffer.from(JSON.stringify(data));
  if (bytes.length > MAX_STATE) throw new Error('State exceeds limit');
  const temporary = path.join(path.dirname(target), `.or-state-${randomUUID()}`);
  let created = false;
  try {
    const fd = fs.openSync(temporary, 'wx', 0o600);
    created = true;
    try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(temporary, target);
  } finally { if (created && fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}

function encryptionKey(value) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(value ?? '')) throw new Error('OR_DEVICE_KEY must be a 32-byte base64url key');
  const key = Buffer.from(value, 'base64url');
  if (key.length !== 32) throw new Error('Invalid encryption key');
  return key;
}

export function saveIdentity(filename, key, origin, identity) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(key), iv);
  cipher.setAAD(Buffer.from(origin));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(identity), 'utf8'), cipher.final()]);
  writePrivateJson(filename, { version: 1, origin, iv: iv.toString('base64url'), data: ciphertext.toString('base64url'), tag: cipher.getAuthTag().toString('base64url') });
}

export function loadIdentity(filename, key, origin) {
  const state = readPrivateJson(filename);
  if (!state) return null;
  if (state.version !== 1 || state.origin !== origin) throw new Error('Saved identity belongs to a different relay');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(key), Buffer.from(state.iv, 'base64url'));
  decipher.setAAD(Buffer.from(origin));
  decipher.setAuthTag(Buffer.from(state.tag, 'base64url'));
  const identity = JSON.parse(Buffer.concat([decipher.update(Buffer.from(state.data, 'base64url')), decipher.final()]).toString('utf8'));
  if (!/^[a-f0-9-]{36}$/.test(identity.id) || !/^[A-Za-z0-9_-]{32,128}$/.test(identity.deviceToken)) throw new Error('Invalid saved identity');
  return identity;
}
