#!/usr/bin/env node
/** Official unmodified fonts are embedded in the app; never published as standalone font downloads. */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const repo = fileURLToPath(new URL('../..', import.meta.url));
const lock = JSON.parse(readFileSync(join(repo, 'tools/stack-lock.json'), 'utf8')).uiFonts;
const cache = join(repo, 'packaging/out/font-source'), target = join(repo, 'shell-source/src/renderer/src/assets/fonts');
const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const run = (command, args) => {
  const result = spawnSync(command, args, { windowsHide: true, encoding: 'utf8', timeout: 180000 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('font_stage_failed: ' + command + ' exit ' + result.status);
};
const download = (url, file) => run('curl.exe', ['--retry', '3', '--retry-all-errors', '--fail', '--silent', '--show-error', '--max-time', '120', '--output', file, url]);
mkdirSync(cache, { recursive: true }); mkdirSync(target, { recursive: true });
for (const asset of lock.assets) {
  const file = join(target, asset.file);
  if (!existsSync(file)) {
    const archive = join(cache, asset.archive);
    if (!existsSync(archive)) download(asset.source, archive);
    if (sha(archive) !== asset.archiveSha256) throw new Error('font_archive_changed: ' + asset.archive);
    const sevenZip = process.env.JUSCITE_7Z || (existsSync('C:/Program Files/7-Zip/7z.exe') ? 'C:/Program Files/7-Zip/7z.exe' : '7z');
    run(sevenZip, ['e', archive, '-r', asset.file, '-o' + target, '-y']);
  }
  if (sha(file) !== asset.sha256) throw new Error('font_bytes_changed: ' + asset.file);
}
const license = join(target, 'MiSans-LICENSE.pdf');
if (!existsSync(license)) download(lock.licenseUrl, license);
if (sha(license) !== lock.licenseSha256) throw new Error('font_license_changed');
const licenses = join(repo, 'packaging/out/app-dir/resources/font-licenses'); mkdirSync(licenses, { recursive: true });
copyFileSync(license, join(licenses, 'MiSans-LICENSE.pdf'));
console.log('PASS MiSans VF + MiSans L3 original bytes and full official license staged for app embedding');
