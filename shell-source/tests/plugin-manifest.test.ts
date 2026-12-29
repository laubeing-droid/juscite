import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { PluginManifestOwner } from '../src/main/plugin-manifest.js';

const current = ['workspace', 'skills', 'docs', 'flow', 'legal', 'schedule-links', 'cases', 'knowledge', 'butler'];
const previous = [...current, 'data-provider', 'calc', 'viz', 'patent', 'memory'];
let root: string;
let bundledPath: string;
let owner: PluginManifestOwner;
function bundle(names: string[]) {
  writeFileSync(bundledPath, JSON.stringify({ version: 1, plugins: names.map(source => ({ source })) }));
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'juscite-profile-'));
  bundledPath = join(root, 'bundled.json');
  owner = new PluginManifestOwner({ dataDir: root, bundledPath });
  bundle(previous);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('upgrade transfers managed settings once, preserves newer preferences and the original bytes', () => {
  const old = owner.get();
  const entry = (name: string) => old.plugins.find(row => row.bundledSource === name)!;
  entry('memory').disabled = true;
  entry('calc').config = { dbPath: 'calculator', causeCatalogUrl: 'old' };
  entry('legal').config = { calc: { causeCatalogUrl: 'updated' }, other: 3 };
  entry('patent').config = { dbPath: 'patents' };
  entry('data-provider').config = { baseUrl: 'local' };
  entry('viz').disabled = true;
  owner.set(old);
  const original = readFileSync(owner.path);
  bundle(current);
  const migrated = owner.get();
  expect(migrated.plugins.map(row => row.bundledSource)).toEqual(current);
  const settings = (name: string) => migrated.plugins.find(row => row.bundledSource === name)!.config;
  expect(settings('knowledge')).toEqual({ memory: { disabled: true } });
  expect(settings('workspace')).toEqual({ dataProvider: { baseUrl: 'local' } });
  expect(settings('cases')).toEqual({ viz: { disabled: true } });
  expect(settings('legal')).toEqual({ calc: { dbPath: 'calculator', causeCatalogUrl: 'updated' }, patent: { dbPath: 'patents' }, other: 3 });
  expect(owner.get()).toEqual(migrated);
  const dir = dirname(owner.path);
  const backups = readdirSync(dir).filter(name => name.startsWith('plugins.json.before-domain-merge-'));
  expect(backups).toHaveLength(1);
  expect(readFileSync(join(dir, backups[0]!))).toEqual(original);
});

test('preserves custom, redirected and unrelated plugins and leaves explicit manifests alone', () => {
  const old = owner.get();
  const redirected = join(root, 'custom', 'memory');
  old.plugins.find(row => row.bundledSource === 'memory')!.source = redirected;
  old.plugins.find(row => row.bundledSource === 'legal')!.source = join(root, 'custom', 'legal');
  old.plugins.find(row => row.bundledSource === 'calc')!.config = { dbPath: 'local-only' };
  old.plugins.push({ source: join(root, 'custom', 'viz') }, { source: 'other', bundledSource: 'other', installedSource: 'other' });
  owner.set(old);
  const explicit = new PluginManifestOwner({ dataDir: root, bundledPath, overridePath: owner.path });
  bundle(current);
  expect(explicit.get()).toEqual(old);
  const rows = owner.get().plugins;
  expect(rows.map(row => row.source)).toContain(redirected);
  expect(rows.map(row => row.source)).toContain(join(root, 'custom', 'viz'));
  expect(rows.map(row => row.source)).toContain('other');
  expect(rows.find(row => row.bundledSource === 'legal')!.config).toBeUndefined();
  expect(rows.find(row => row.bundledSource === 'memory')!.installedSource).toBeUndefined();
});

test('intermediate manifests only migrate retired domains with an existing successor', () => {
  const old = owner.get();
  bundle(current.filter(name => name !== 'knowledge'));
  expect(owner.get().plugins).toContainEqual(old.plugins.find(row => row.bundledSource === 'memory'));
  bundle(current);
  expect(owner.get().plugins).toHaveLength(9);
});
