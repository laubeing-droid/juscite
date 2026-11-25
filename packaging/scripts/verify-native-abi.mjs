#!/usr/bin/env node
/**
 * verify-native-abi - packaging gate for better-sqlite3 vs the shell Electron ABI
 * (SPEC §10: "prebuilt 对齐 35.7.5 的 Electron ABI，实装时验证").
 *
 * The dev tree's .node is a node-ABI build (system node prebuilt); the packaged
 * app must carry an electron-ABI build or the shell crashes on load. robocopy
 * full-tree copies or npm reinstalls silently regress this - run this gate
 * AFTER every packaging pass that touches node_modules, BEFORE shipping.
 *
 * Usage: node packaging/scripts/verify-native-abi.mjs --exe <Juscite.exe path> --tree <app-dir>
 *   --exe  shell Electron binary, e.g. packaging/out/app-dir/Juscite.exe
 *   --tree packaged app dir containing node_modules/better-sqlite3
 * Exit 0 = the packaged .node loads under the shell's Electron; 1 = FAIL.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
};
const exe = arg('exe');
const tree = arg('tree');
if (!exe || !tree || !existsSync(exe) || !existsSync(tree)) {
  console.error('usage: node verify-native-abi.mjs --exe <Juscite.exe> --tree <app-dir>');
  process.exit(1);
}
const nativeModule = join(tree, 'node_modules', 'better-sqlite3');
if (!existsSync(join(nativeModule, 'package.json'))) {
  console.error(`FAIL: ${nativeModule} missing from the packaged tree`);
  process.exit(1);
}

// ELECTRON_RUN_AS_NODE turns the shell binary into a plain node runtime with
// the shell's module ABI - exactly the environment the app runs under
const probe = `try{const D=require(${JSON.stringify(nativeModule).replace(/\\/g, '\\\\')});const db=new D(':memory:');db.exec('create table t(a)');console.log('ABI_OK');}catch(e){console.log('ABI_FAIL:'+e.message);}`;
const res = spawnSync(exe, ['-e', probe], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  encoding: 'utf8',
  timeout: 30000,
});
const out = String(res.stdout ?? '');
if (res.error || out.includes('ABI_FAIL') || !out.includes('ABI_OK')) {
  console.error(`FAIL: better-sqlite3 does not load under the shell Electron (${exe.trim()})`);
  console.error(`stdout: ${out.trim().slice(0, 500)}`);
  console.error(`stderr: ${String(res.stderr ?? '').trim().slice(0, 500)}`);
  console.error('fix: fetch the electron-ABI prebuilt into the packaged tree, e.g.');
  console.error('  cd <tree>/node_modules/better-sqlite3 && npx prebuild-install --runtime electron --target 35.7.5 --arch x64 --verbose');
  process.exit(1);
}
console.log(`PASS: better-sqlite3 loads under the shell Electron (${exe.trim()})`);
