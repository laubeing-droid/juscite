#!/usr/bin/env node
/**
 * probe-d1-stack-lock — 线D D1-1：版本唯一真源机检（2026-11-17）。
 *
 * #165 S4R（2026-11-30）口径重锚（§6.1 行5 门禁退役）：旧内核 opencode.exe 与
 * @opencode-ai/sdk 随全仓清退出生产栈，SL-1/SL-2 由「旧件一致」翻转为「旧件退役」断言——
 *   SL-1 旧 EXE 退役：stack-lock 无 opencode 锁块；交付树（app-dir）在位时不允许
 *       opencode.exe 新入（在位仅允许=历史批交付树遗留且哈希==历史基线
 *       packaging/hashes/opencode.exe.sha256，历史分发记录就地保全）；缺位=清退达成
 *   SL-2 SDK 退役：runtime/package.json 零 @opencode-ai/*（全树禁装，
 *       check-import-boundary 同口径）；Pi 单核钉版 @earendil-works/* 1.7.0 精确在位
 *   SL-3 交付包版本（packaging/out/asar-src/package.json）== lock.product.deliveredPackage
 *   SL-4 打包树 Electron-ABI better_sqlite3.node 实算 == lock.betterSqlite3.delivered.sha256
 *   SL-5 仓库工具链口径注记在位（node22/ABI 127 红线不被静默改写）
 * 终版栈钉（执行器终锁/Pi 行入锁）归第 6 步批尾链；本探针只守「旧生产件不再被要求」。
 * 运行：node probes/probe-d1-stack-lock.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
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

// SL-1 旧 EXE 退役断言（清退；历史批交付树遗留只对历史基线核账）
const lockHasOpencode = Object.prototype.hasOwnProperty.call(lock, 'opencode');
check('SL-1a', 'stack-lock 无 opencode 锁块（旧生产件锁退役）', !lockHasOpencode,
  lockHasOpencode ? 'lock.opencode 仍在' : 'retired (#165 S4R)');
const exeAbs = join(REPO, 'packaging', 'out', 'app-dir', 'resources', 'app', 'bin', 'opencode.exe');
const baselineHex = (readFileSync(join(REPO, 'packaging', 'hashes', 'opencode.exe.sha256'), 'utf8').match(/[0-9a-f]{64}/) ?? [''])[0];
if (!existsSync(exeAbs)) {
  check('SL-1b', '交付树无 opencode.exe（旧内核二进制清退达成）', true, 'absent');
} else if (baselineHex.length === 64 && sha(exeAbs) === baselineHex) {
  check('SL-1b', 'opencode.exe 为历史批交付树遗留且 SHA-256 == 历史基线（历史分发记录一致；第 6 步重打包清出）', true,
    `legacy ${baselineHex.slice(0, 12)}…`);
} else {
  check('SL-1b', 'opencode.exe 在位且与历史基线不一致（不允许的旧件状态）', false, exeAbs);
}

// SL-2 SDK 退役 + Pi 单核钉版
const rtPkg = JSON.parse(readFileSync(join(REPO, 'runtime', 'package.json'), 'utf8'));
const sdkDeps = Object.keys(rtPkg.dependencies ?? {}).filter((d) => d.startsWith('@opencode-ai/'));
check('SL-2a', 'runtime/package.json 零 @opencode-ai/* 依赖（SDK 出锁出树）', sdkDeps.length === 0, sdkDeps.join(',') || 'none');
const piPin = rtPkg.dependencies?.['@earendil-works/pi-agent-core'] === '1.7.0'
  && rtPkg.dependencies?.['@earendil-works/pi-ai'] === '1.7.0';
check('SL-2b', 'Pi 单核精确依赖 1.7.0 在位（pi-agent-core+pi-ai）', piPin,
  `${rtPkg.dependencies?.['@earendil-works/pi-agent-core']} / ${rtPkg.dependencies?.['@earendil-works/pi-ai']}`);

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
