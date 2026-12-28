#!/usr/bin/env node
/** Stage the official, pinned private Node channel into the existing candidate tree. */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const lock = JSON.parse(readFileSync(join(repo, 'tools/stack-lock.json'), 'utf8')).nodeRuntime;
const cache = join(repo, 'packaging/out/node26-source'), donor = join(repo, 'vendor/node-runtime');
const destination = join(repo, 'packaging/out/app-dir/resources/node-runtime');
const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const run = (command, args) => {
  const result = spawnSync(command, args, { windowsHide: true, encoding: 'utf8', timeout: 180000 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('node_runtime_stage_failed: ' + command + ' exit ' + result.status);
};
if (!existsSync(join(donor, 'node.exe')) || !existsSync(join(donor, 'LICENSE'))) {
  mkdirSync(cache, { recursive: true });
  const name = `node-v${lock.version}-${lock.platform}`, archive = join(cache, name + '.zip');
  if (!existsSync(archive)) run('curl.exe', ['--retry', '3', '--retry-all-errors', '--fail', '--silent', '--show-error', '--max-time', '120', '--output', archive, lock.source]);
  if (sha(archive) !== lock.archiveSha256) throw new Error('node_runtime_archive_mismatch');
  const extracted = join(cache, 'extracted');
  const sevenZip = process.env.JUSCITE_7Z || (existsSync('C:/Program Files/7-Zip/7z.exe') ? 'C:/Program Files/7-Zip/7z.exe' : '7z');
  run(sevenZip, ['x', archive, name + '/node.exe', name + '/LICENSE', '-o' + extracted, '-y']);
  mkdirSync(donor, { recursive: true });
  for (const file of ['node.exe', 'LICENSE']) copyFileSync(join(extracted, name, file), join(donor, file));
}
if (sha(join(donor, 'node.exe')) !== lock.executableSha256) throw new Error('node_runtime_executable_mismatch');
if (!readFileSync(join(donor, 'LICENSE'), 'utf8').includes('Copyright Node.js contributors')) throw new Error('node_runtime_license_missing');
mkdirSync(destination, { recursive: true });
for (const file of ['node.exe', 'LICENSE']) copyFileSync(join(donor, file), join(destination, file));
console.log('PASS official Node ' + lock.version + ' + complete third-party LICENSE staged; no application or user data was opened');
