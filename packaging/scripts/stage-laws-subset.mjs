#!/usr/bin/env node
/** Stage the already accepted immutable law subset; never use the mutable dev CSV expansion. */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readZipEntries } from '../../plugins/dsh-engine/skills/zip.mjs';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const source = join(repo, 'packaging', 'laws-subset');
const manifest = JSON.parse(readFileSync(join(source, 'law-data-subset-manifest.json'), 'utf8'));
const archive = readFileSync(join(source, 'law-data-subset.zip'));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
if (archive.length !== manifest.subset_zip.bytes || sha256(archive) !== manifest.subset_zip.sha256) throw new Error('law_subset_archive_drift');
const names = [...Object.keys(manifest.files), 'SHA256SUMS'];
const license = manifest.source_release.license;
if (license?.file !== 'LCCC-LICENSE') throw new Error('law_subset_license_missing');
const licenseBytes = readFileSync(join(source, license.file));
if (sha256(licenseBytes) !== license.sha256) throw new Error('law_subset_license_drift');
const stagedNames = [...names, license.file];
const entries = readZipEntries(archive);
if (entries.length !== names.length || entries.some(entry => !names.includes(entry.name.replace(/^law-data-subset\//, '')))) throw new Error('law_subset_entries_drift');
const cache = join(repo, 'vendor', 'law-data-subset');
if (existsSync(cache) && readdirSync(cache).some(name => !stagedNames.includes(name))) throw new Error('law_subset_cache_has_unowned_files');
mkdirSync(cache, { recursive: true });
for (const name of names) {
  const entry = entries.find(row => row.name === 'law-data-subset/' + name);
  if (!entry) throw new Error('law_subset_entry_missing: ' + name);
  const expected = manifest.files[name];
  if (expected && (entry.data.length !== expected.bytes || sha256(entry.data) !== expected.sha256)) throw new Error('law_subset_file_drift: ' + name);
  writeFileSync(join(cache, name), entry.data);
}
writeFileSync(join(cache, license.file), licenseBytes);
if (!process.argv.includes('--cache-only')) {
  const destination = join(repo, 'packaging', 'out', 'app-dir', 'resources', 'law-data-subset');
  mkdirSync(destination, { recursive: true });
  for (const name of stagedNames) copyFileSync(join(cache, name), join(destination, name));
}
console.log(`PASS immutable law subset: ${names.length} data files + original license, documents=${manifest.rows.legal_documents}, contents=${manifest.rows.legal_contents}; original source hashes and bytes retained`);
