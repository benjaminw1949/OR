import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

if (process.platform !== 'darwin') throw new Error('Build the macOS bundle on macOS');
const root = path.resolve(import.meta.dirname, '..');
const local = path.join(root, '.or-local');
fs.mkdirSync(local, { recursive: true });
const output = fs.mkdtempSync(path.join(local, 'macos-build-'));
const app = path.join(output, 'OR.app');
const contents = path.join(app, 'Contents');
const resources = path.join(contents, 'Resources', 'or');
const executable = path.join(contents, 'MacOS', 'OR');
fs.mkdirSync(resources, { recursive: true });
fs.mkdirSync(path.dirname(executable), { recursive: true });
fs.cpSync(path.join(root, 'src'), path.join(resources, 'src'), { recursive: true });
fs.cpSync(path.join(root, 'licenses'), path.join(resources, 'licenses'), { recursive: true });
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(resources, 'LICENSE'));
fs.mkdirSync(path.join(resources, 'docs'));
for (const file of ['PROVENANCE.md', 'SBOM.cyclonedx.json', 'SECURITY_MODEL.md']) fs.copyFileSync(path.join(root, 'docs', file), path.join(resources, 'docs', file));
fs.copyFileSync(path.join(root, 'package.json'), path.join(resources, 'package.json'));
const lockfile = fs.existsSync(path.join(root, 'package-lock.json')) ? 'package-lock.json' : 'npm-shrinkwrap.json';
fs.copyFileSync(path.join(root, lockfile), path.join(resources, 'npm-shrinkwrap.json'));
fs.copyFileSync(path.join(root, 'native/macos/Info.plist'), path.join(contents, 'Info.plist'));
const npm = process.env.npm_execpath;
if (!npm) throw new Error('Run using npm run package:mac');
function run(command, args, cwd = root, env = process.env) {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`${path.basename(command)} failed`);
}
run(process.execPath, [npm, 'ci', '--ignore-scripts', '--no-audit', '--no-fund', '--cache', path.join(local, 'npm-cache'), ...(process.argv.includes('--offline') ? ['--offline'] : [])], resources);
run('/usr/bin/swiftc', ['-parse-as-library', '-module-cache-path', path.join(local, 'swift-cache'), '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macosx13.0`, '-o', executable, path.join(root, 'native/macos/ORDesktop.swift'), '-framework', 'AppKit', '-framework', 'WebKit', '-framework', 'Security']);
run('/usr/bin/codesign', ['--sign', '-', '--force', app]);
run('/usr/bin/codesign', ['--verify', '--strict', app]);
process.stdout.write(`Built ad-hoc signed macOS bundle: ${path.relative(root, app)}\n`);
if (process.argv.includes('--smoke') || process.argv.includes('--ui-smoke')) {
  const workspace = path.join(output, 'fixture'); fs.mkdirSync(workspace);
  const env = { ...process.env, OR_NODE_PATH: process.execPath };
  if (process.argv.includes('--smoke')) run(executable, ['--smoke', workspace], root, env);
  if (process.argv.includes('--ui-smoke')) run(executable, ['--ui-smoke', workspace], root, env);
}
