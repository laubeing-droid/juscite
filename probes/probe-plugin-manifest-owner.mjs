#!/usr/bin/env node
/** Actual native manifest owner on synthetic files; bundled defaults are never modified. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { mergeRestoredConfiguration } from '../plugins/dsh-engine/workspace/backup.js';
const repo = fileURLToPath(new URL('..', import.meta.url)), root = mkdtempSync(join(tmpdir(), 'juscite-manifest-owner-'));
const require = createRequire(join(repo, 'shell-source/package.json'));
require('esbuild').buildSync({ entryPoints: [join(repo, 'shell-source/src/main/plugin-manifest.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: join(root, 'owner.cjs'), logLevel: 'error' });
const { PluginManifestOwner } = require(join(root, 'owner.cjs'));
let passed = 0;
const check = (name, ok) => { assert.ok(ok, name); passed++; console.log('PASS ' + name); };
try {
  const bundle = join(root, 'app-a/plugins/plugins.json'), relocated = join(root, 'app-b/plugins/plugins.json');
  const original = JSON.stringify({ version: 1, plugins: [{ source: './workspace', config: { theme: 'synthetic' } }] });
  for (const file of [bundle, relocated]) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, original); }
  const options = { dataDir: join(root, 'profile'), bundledPath: bundle }, owner = new PluginManifestOwner(options);
  const initial = owner.get();
  check('private-canonical-file', owner.path === join(options.dataDir, 'dsh-plugins/plugins.json') && initial.plugins[0].source === join(dirname(bundle), 'workspace'));
  initial.plugins[0].config.theme = 'changed'; initial.plugins[0].disabled = true; owner.set(initial);
  const savedBeforeMove = structuredClone(initial);
  check('normal-owner-write', new PluginManifestOwner(options).get().plugins[0].config.theme === 'changed');
  check('bundle-immutable', readFileSync(bundle, 'utf8') === original);
  const moved = new PluginManifestOwner({ ...options, bundledPath: relocated });
  check('portable-rebase', moved.get().plugins[0].source === join(dirname(relocated), 'workspace') && moved.get().plugins[0].disabled === true && moved.get().plugins[0].config.theme === 'changed');
  const currentInstall = moved.get(); currentInstall.plugins[0].disabled = false; currentInstall.plugins[0].config.theme = 'local';
  const restored = mergeRestoredConfiguration(currentInstall, savedBeforeMove, { restoreKey: 'plugins', mode: 'replace' }).value;
  check('restore-across-portable-location', restored.plugins[0].source === currentInstall.plugins[0].source && restored.plugins[0].config.theme === 'changed');
  check('restore-keeps-activation-authority', restored.plugins[0].disabled === false && restored.plugins[0].installedSource === currentInstall.plugins[0].installedSource);
  const custom = moved.get(); custom.plugins[0].source = join(root, 'custom-workspace'); moved.set(custom);
  check('explicit-custom-source-preserved', moved.get().plugins[0].source === custom.plugins[0].source && !moved.get().plugins[0].installedSource);
  const expanded = { version: 1, plugins: [{ source: './workspace' }, { source: './patent', config: { current: true } }] };
  writeFileSync(relocated, JSON.stringify(expanded));
  const withNewDefault = moved.get();
  check('new-default-appended', withNewDefault.plugins.length === 2 && withNewDefault.plugins[1].bundledSource === './patent' && withNewDefault.plugins[1].config.current === true);
  check('new-default-keeps-custom-source', moved.get().plugins[0].source === custom.plugins[0].source && moved.get().plugins.filter(row => row.bundledSource === './workspace').length === 1);
  withNewDefault.plugins[1].disabled = true; moved.set(withNewDefault);
  const reopened = new PluginManifestOwner({ ...options, bundledPath: relocated }).get();
  check('disabled-default-stays-disabled', reopened.plugins.length === 2 && reopened.plugins[1].disabled === true && reopened.plugins[0].source === custom.plugins[0].source);
  assert.throws(() => moved.set({ version: 2, plugins: [] }), /plugins_manifest_invalid/);
  assert.throws(() => moved.set({ version: 1, plugins: [{ source: 'synthetic', disabled: 'yes' }] }), /plugins_manifest_invalid/);
  check('invalid-config-refused', moved.get().plugins[0].source === custom.plugins[0].source);
  const explicit = join(root, 'operator/plugins.json');
  const operator = new PluginManifestOwner({ ...options, overridePath: explicit });
  check('missing-explicit-means-empty', operator.get().plugins.length === 0 && operator.path === explicit);
  const copiedBundle = new PluginManifestOwner({ ...options, dataDir: join(root, 'bundle-override'), overridePath: bundle });
  copiedBundle.set({ version: 1, plugins: [] });
  check('explicit-bundle-still-immutable', copiedBundle.path !== bundle && readFileSync(bundle, 'utf8') === original);
  check('no-temporary-file-left', !require('node:fs').readdirSync(dirname(owner.path)).some(name => name.endsWith('.tmp')));
  console.log('PLUGIN-MANIFEST-OWNER: ALL PASS (' + passed + ' checks)');
} finally { assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.ok(root.includes('juscite-manifest-owner-')); rmSync(root, { recursive: true, force: true, maxRetries: 10 }); }
