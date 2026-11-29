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
 *   SL-4 打包树 better-sqlite3 候选闭包口径（#165 S6 终锁改锚）：face 树
 *       app.asar.unpacked/juscite/node_modules/better-sqlite3（运行时真实解析位）
 *       package.json==13.2.0 精确 + prebuilds/win32-x64.node 实算 == delivered.sha256；
 *       SL-4b 根树历史 build/Release 形态（12.x electron-v133）=历史批遗留，仅在位时
 *       对 historyDelivered 核账，缺位=清退达成（不再要求在位）
 *   SL-5 仓库工具链口径注记在位（node22/ABI 127 红线不被静默改写）
 *   SL-6 执行器唯一真源（#165 S6 终锁）：lock.electron.packagedVersion ==
 *       electron-builder.yml electronVersion == shell-source/package.json
 *       dependencies.electron（三处同值，无第二版本声明面）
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

// SL-4 face 树候选闭包口径（运行时真实解析位；#165 S6 终锁）
// 时序注记：编排层 gate 链 deps 步（cve-deps --apply ②）刷 face 前，盘上 app-dir face
// 仍持历史 12.x 形态——本断言按终锁预期口径（face==13.2.0 prebuilds）判，红=链未跑，
 // 红 + detail 具名盘上形态，不静默放行历史形态。
const faceBs3 = join(REPO, 'packaging', 'out', 'app-dir', 'resources', 'app.asar.unpacked', 'juscite', 'node_modules', 'better-sqlite3');
const faceBs3Pkg = join(faceBs3, 'package.json');
const faceBs3Pre = join(faceBs3, 'prebuilds', 'win32-x64.node');
if (existsSync(faceBs3Pkg) && existsSync(faceBs3Pre)) {
  const faceVer = JSON.parse(readFileSync(faceBs3Pkg, 'utf8')).version;
  const faceSha = sha(faceBs3Pre);
  check('SL-4', 'face 树 better-sqlite3 == 13.2.0 精确且 prebuilds/win32-x64.node 实算 == delivered.sha256',
    faceVer === '13.2.0' && faceSha === lock.betterSqlite3.delivered.sha256,
    `v${faceVer} ${faceSha.slice(0, 12)}`);
} else {
  check('SL-4', 'face 树 better-sqlite3 候选闭包形态在位（13.2.0+prebuilds）', false,
    `face 旧态或缺文件（gate deps 步未跑？）pkg=${existsSync(faceBs3Pkg)} prebuilds=${existsSync(faceBs3Pre)}`);
}
// SL-4b 根树历史 build/Release 形态=历史批遗留，仅在位时对 historyDelivered 核账
const rootBs3 = join(REPO, 'packaging', 'out', 'app-dir', 'resources', 'app.asar.unpacked', 'node_modules', 'better-sqlite3', 'build', 'Release', 'better_sqlite3.node');
if (!existsSync(rootBs3)) {
  check('SL-4b', '根树无历史 build/Release/better_sqlite3.node（旧 ABI 形态清出达成）', true, 'absent');
} else {
  const rootSha = sha(rootBs3);
  check('SL-4b', '根树历史 build/Release 原生件 == historyDelivered（历史分发记录一致；新包不再要求）',
    rootSha === lock.betterSqlite3.historyDelivered.sha256, `${rootSha.slice(0, 12)}`);
}

// SL-5 工具链红线注记不被静默改写
const note = JSON.stringify(lock.betterSqlite3.repoToolchain ?? {});
check('SL-5', '仓库工具链口径注记在位（node22/ABI 127 + 勿 rebuild 红线）',
  note.includes('22.23.5') && note.includes('127') && note.includes('勿 rebuild'), note.slice(0, 120));

// SL-6 执行器唯一真源（#165 S6 终锁）
const builderYml = readFileSync(join(REPO, 'packaging', 'repack', 'electron-builder.yml'), 'utf8');
const shellPkg = JSON.parse(readFileSync(join(REPO, 'shell-source', 'package.json'), 'utf8'));
const ebVer = builderYml.match(/^electronVersion:\s*(\S+)\s*$/m)?.[1] ?? '';
const shellVer = shellPkg.dependencies?.electron ?? '';
const lockVer = lock.electron.packagedVersion;
check('SL-6', '执行器唯一真源：stack-lock.packagedVersion == electron-builder.yml electronVersion == shell-source dependencies.electron',
  lockVer === ebVer && ebVer === shellVer, `${lockVer} / ${ebVer} / ${shellVer}`);

process.exit(finish('probe-d1-stack-lock'));
