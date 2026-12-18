import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, '.or-local', 'package');
fs.mkdirSync(output, { recursive: true });
const staging = fs.mkdtempSync(path.join(root, '.or-local', 'package-build-'));
try {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  for (const item of [...manifest.files, 'package.json']) fs.cpSync(path.join(root, item), path.join(staging, item), { recursive: true });
  const lockfile = fs.existsSync(path.join(root, 'package-lock.json')) ? 'package-lock.json' : 'npm-shrinkwrap.json';
  fs.copyFileSync(path.join(root, lockfile), path.join(staging, 'npm-shrinkwrap.json'));
  fs.writeFileSync(path.join(staging, 'package.json'), JSON.stringify({ ...manifest, files: [...new Set([...manifest.files, 'npm-shrinkwrap.json'])] }, null, 2) + '\n');
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error('Run using npm run package');
  const packed = spawnSync(process.execPath, [npm, 'pack', '--ignore-scripts', '--json', '--pack-destination', output, '--cache', path.join(root, '.or-local', 'npm-cache')], { cwd: staging, encoding: 'utf8' });
  if (packed.status !== 0) throw new Error(`Package build failed: ${packed.stderr || packed.error?.message || packed.status}`);
  const [artifact] = JSON.parse(packed.stdout);
  const names = artifact.files.map(file => file.path);
  if (names.includes('OR_DEVELOPMENT_BRIEF.md') || !names.includes('npm-shrinkwrap.json') || !names.includes('licenses/DesktopCommanderMCP-MIT.txt')) throw new Error('Package contents failed review');
  process.stdout.write(`Built ${artifact.filename} (${artifact.entryCount} files, SHA-1 ${artifact.shasum})\n`);
} finally { fs.rmSync(staging, { recursive: true, force: true }); }
