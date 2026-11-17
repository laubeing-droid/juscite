#!/usr/bin/env node
/**
 * probe-d1-stack-lock — 线D D1-1：版本唯一真源机检（2026-11-17）。
 *
 * 断言：tools/stack-lock.json 的每一项与盘上实物一致——
 *   SL-1 opencode.exe 实算 sha256 == lock.opencode.sha256 == packaging/hashes 记载
 *   SL-2 runtime/package.json 的 @opencode-ai/sdk == lock.sdk
 *   SL-3 交付包版本（packaging/out/asar-src/package.json）== lock.product.deliveredPackage
 *   SL-4 打包树 Electron-ABI better_sqlite3.node 实算 == lock.betterSqlite3.delivered.sha256
 *   SL-5 仓库工具链口径注记在位（node22/ABI 127 红线不被静默改写）
 * 运行：node probes/probe-d1-stack-lock.mjs
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const { check, finish } = (() => {
  const results = [];
  const check = (id, desc, ok, detail) => {
    results.push({ ok });
    console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
  };
  const finish = (label) => {
    const failed = results.filter((r) => !r.ok);
    console.log(failed.length === 0 ? `\n${label}: ALL PASS (${results.length} checks)` : `\n${label}: ${failed.length} FAILED of ${results.length}`);
    return failed.length === 0 ? 0 : 1;
  };
  return { check, finish };
})();

const lock = JSON.parse(readFileSync(join(REPO, 'tools', 'stack-lock.json'), 'utf8'));
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

// SL-1 opencode.exe 实算 == lock == packaging/hashes 记载
const exeAbs = join(REPO, 'packaging', 'out', 'app-dir', lock.opencode.bin.replace('resources/app/bin/', 'resources/app/bin/'));
const exeActual = sha(exeAbs);
const lockHex = (readFileSync(join(REPO, 'packaging', 'hashes', 'opencode.exe.sha256'), 'utf8').match(/[0-9a-f]{64}/) ?? [''])[0];
check('SL-1', 'opencode.exe 实算 == lock == hashes 记载',
  exeActual === lock.opencode.sha256 && exeActual === lockHex,
  `${exeActual.slice(0, 12)} / ${lock.opencode.sha256.slice(0, 12)} / ${lockHex.slice(0, 12)}`);

// SL-2 SDK 版本一致
const rtPkg = JSON.parse(readFileSync(join(REPO, 'runtime', 'package.json'), 'utf8'));
check('SL-2', 'runtime @opencode-ai/sdk == lock.sdk', rtPkg.dependencies['@opencode-ai/sdk'] === lock.sdk['@opencode-ai/sdk'],
  `${rtPkg.dependencies['@opencode-ai/sdk']} vs ${lock.sdk['@opencode-ai/sdk']}`);

// SL-3 交付包版本一致
const asarPkg = JSON.parse(readFileSync(join(REPO, 'packaging', 'out', 'asar-src', 'package.json'), 'utf8'));
check('SL-3', '交付包版本 == lock.product.deliveredPackage', asarPkg.version === lock.product.deliveredPackage,
  `${asarPkg.version} vs ${lock.product.deliveredPackage}`);

// SL-4 Electron-ABI better_sqlite3.node 实算一致
const sqliteAbs = join(REPO, 'packaging', 'out', 'app-dir', 'resources', 'app.asar.unpacked', 'node_modules', 'better-sqlite3', 'build', 'Release', 'better_sqlite3.node');
const sqliteActual = sha(sqliteAbs);
check('SL-4', '打包树 better_sqlite3.node 实算 == lock.delivered.sha256',
  sqliteActual === lock.betterSqlite3.delivered.sha256, `${sqliteActual.slice(0, 12)}`);

// SL-5 工具链红线注记不被静默改写
const note = JSON.stringify(lock.betterSqlite3.repoToolchain ?? {});
check('SL-5', '仓库工具链口径注记在位（node22/ABI 127 + 勿 rebuild 红线）',
  note.includes('22.23.5') && note.includes('127') && note.includes('勿 rebuild'), note.slice(0, 120));

process.exit(finish('probe-d1-stack-lock'));
