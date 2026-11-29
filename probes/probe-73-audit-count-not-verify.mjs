#!/usr/bin/env node
/**
 * probe-73-audit-count-not-verify — PIT #73（RV-26）票面验收：诊断包只要审计
 * 行数，不再同步读取并重算整条审计链。
 *
 * 票面锚（L2A-P01）：GET diagnostics→buildPackage→tableCounts→audit.store.
 * verify().count——verify 以 SELECT * 物化全部 payload 再逐行 SHA256，诊断
 * 输出丢弃 ok/brokenAt 只取 count（合成 5 万行 verify 中位 256.774ms vs
 * COUNT(*) 0.264ms，≈973×；非生产端到端，倍数不承诺，只钉「不必要的同步全量
 * 读取+哈希」消失）。
 *
 * 修法（runtime/src/modules/audit-ledger.ts + runtime/src/server/http-server.ts）：
 * ①AuditLedgerStore 增独立 count()（SELECT COUNT(*)，与 tasks/clients/cases
 * 各 store count() 同形）；②诊断 tableCounts 计数回调改走 count()；verify()
 * 全链重算语义原样——显式核验面（GET /verify、exportMirror 先行核验）不削弱。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物直驱：A 段=真 AuditLedgerStore
 * 合成 DB（表结构经真 store 构造器，30000 行 v2 有效链经 better-sqlite3 批量
 * 单事务直插——probe-c3-audit 绕过面直改 DB 同款姿态；哈希公式=chainHashV2
 * 逐字复刻=JSON.stringify([tag,prev,kind,subject,ts,payload]) sha256）——
 * count()==verify().count==N 且 verify ok（count() 增补不动核验语义）+ 中位
 * 计时（verify×5/count×9，票面同款采样口径）countMed×10<verifyMed（保守守界，
 * 远低于票面 973×，只钉量级差非倍数承诺）；B 段=真 createHttpServer 全装配
 * （probe-b3-tools-doc makeFace 同款 ctx），GET diagnostics 计数=N 且耗时
 * <verifyMed（接线行为锚：旧接线≈verifyMed 必红）+ GET /verify 仍全链
 * {ok:true,count:N}（显式核验面原样）；W 钉=src+dist 双面（诊断回调无
 * verify().count、count() COUNT(*) 在位）。合成材料零凭据零网络零真审计库。
 *
 * 运行：node probes/probe-73-audit-count-not-verify.mjs（全绿 exit 0；破线 exit 1）
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const { check, finish } = (() => {
  const results = [];
  const check = (id, desc, ok, detail) => {
    results.push({ id, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
    return ok;
  };
  const finish = (label) => {
    const failed = results.filter((r) => !r.ok);
    console.log(failed.length === 0 ? `\n${label}: ALL PASS (${results.length} checks)` : `\n${label}: ${failed.length} FAILED of ${results.length}`);
    return failed.length === 0 ? 0 : 1;
  };
  return { check, finish };
})();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RUNTIME = join(REPO_ROOT, 'runtime');
const RT_TSC = join(RUNTIME, 'node_modules', 'typescript', 'bin', 'tsc');
const RT_BUILD = join(RUNTIME, `.probe-dist-73-${process.pid}`);
const RT_SRC = join(RUNTIME, 'src');
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时 tsc 构建
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD runtime source ==');
if (!existsSync(RT_TSC)) { console.error('FAIL: runtime typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [RT_TSC, '-p', join(RUNTIME, 'tsconfig.json'), '--outDir', RT_BUILD], {
  cwd: RUNTIME, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-73-audit-count-not-verify'));
}
const TMP = mkdtempSync(join(tmpdir(), 'probe-73-'));
process.on('exit', () => {
  if (process.env.PROBE73_KEEP) { console.log(`PROBE73_KEEP: RT_BUILD=${RT_BUILD} TMP=${TMP}`); return; }
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* best effort */ }
});

const BUILD_URL = (rel) => pathToFileURL(join(RT_BUILD, rel)).href;
const { AuditLedgerStore } = await import(BUILD_URL('modules/audit-ledger.js'));
const requireFromRuntime = createRequire(join(RUNTIME, 'package.json'));
const Database = requireFromRuntime('better-sqlite3');

// ---------------------------------------------------------------------------
// 2) A 段：真 AuditLedgerStore 合成 DB——30000 行 v2 有效链（批量单事务直插）
// ---------------------------------------------------------------------------
console.log('== 2) synthetic audit DB (30000 valid v2 rows, bulk insert) ==');
const dataRoot = join(TMP, 'rt');
mkdirSync(join(dataRoot, 'modules'), { recursive: true });
// c3ModuleDb 同款推导：<dataDir>/modules/juscite.audit.ledger.db
const dbPath = join(dataRoot, 'modules', 'juscite.audit.ledger.db');
const store1 = new AuditLedgerStore(dbPath); // 真构造器：建表+hash_version 迁移+WAL
store1.close();

const N = 30000;
const GENESIS = '0'.repeat(64);
const V2_PREIMAGE_TAG = 'juscite.audit-ledger.v2';
const raw = new Database(dbPath);
raw.pragma('journal_mode = WAL');
const insert = raw.prepare(
  'INSERT INTO audit_events (thread_id, kind, subject, payload, prev_hash, hash, created_at, hash_version) VALUES (?, ?, ?, ?, ?, ?, ?, 2)',
);
const tBuild0 = performance.now();
raw.transaction(() => {
  let prev = GENESIS;
  const pad = 'p'.repeat(64); // 小 payload：verify 由逐行物化+SHA256 固定成本主导，
  // count 由页扫描主导——量级差（mechanism 锚）对机器缓存状态稳健；绝对倍数不承诺
  for (let i = 0; i < N; i++) {
    const kind = 'synthetic.tick';
    const subject = 'syn-73';
    const createdAt = 1_700_000_000_000 + i;
    const payloadJson = JSON.stringify({ i, pad });
    const hash = createHash('sha256')
      .update(JSON.stringify([V2_PREIMAGE_TAG, prev, kind, subject, createdAt, payloadJson]), 'utf8')
      .digest('hex');
    insert.run('thread-syn-73', kind, subject, payloadJson, prev, hash, createdAt);
    prev = hash;
  }
})();
const buildMs = Math.round(performance.now() - tBuild0);
raw.close();
console.log(`   bulk-insert ${N} rows in ${buildMs}ms`);

const store2 = new AuditLedgerStore(dbPath); // 第二连接（WAL 多读者；真编译类直驱）
const v = store2.verify();
check('73/verify-ok', '合成链经真 verify() 全链重算 ok=true 且 count=N（批量直插链有效；count() 增补不动核验语义）', v.ok === true && v.count === N && v.brokenAt === undefined, JSON.stringify(v));
check('73/equality', 'count() === verify().count === N（诊断取值面数值不变）', store2.count() === N && v.count === N, `count=${store2.count()} verifyCount=${v.count} N=${N}`);

const med = (arr) => { const s = [...arr].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const verifySamples = [];
for (let i = 0; i < 5; i++) { const t0 = performance.now(); store2.verify(); verifySamples.push(performance.now() - t0); }
const countSamples = [];
for (let i = 0; i < 9; i++) { const t0 = performance.now(); store2.count(); countSamples.push(performance.now() - t0); }
const verifyMed = med(verifySamples);
const countMed = med(countSamples);
console.log(`   median verify=${verifyMed.toFixed(3)}ms (5 runs) vs count=${countMed.toFixed(3)}ms (9 runs) ratio≈${(verifyMed / Math.max(countMed, 1e-9)).toFixed(0)}×`);
check('73/fast-count', 'count() 中位 ×10 < verify() 中位（保守守界，远低于票面 973×；只钉量级差非倍数承诺）', countMed * 10 < verifyMed, `countMed=${countMed.toFixed(3)} verifyMed=${verifyMed.toFixed(3)}`);

// ---------------------------------------------------------------------------
// 3) B 段：真 createHttpServer 全装配——诊断路由走 count()、verify 路由原样
// ---------------------------------------------------------------------------
console.log('== 3) real server boot + diagnostics/verify routes ==');
const { openStore } = await import(BUILD_URL('store/db.js'));
const { EventBus } = await import(BUILD_URL('server/events.js'));
const { TurnManager } = await import(BUILD_URL('delegate/turn-manager.js'));
const { OpenCodeDelegate } = await import(BUILD_URL('delegate/opencode-delegate.js'));
const { ApprovalGate } = await import(BUILD_URL('server/approval-gate.js'));
const { GuiToolContext } = await import(BUILD_URL('server/gui-tools.js'));
const { UserInputGate } = await import(BUILD_URL('server/user-input-gate.js'));
const { OfficeFallbackRegistry } = await import(BUILD_URL('server/office-fallback.js'));
const { createHttpServer } = await import(BUILD_URL('server/http-server.js'));

const coreStore = openStore(dataRoot);
const bus = new EventBus(coreStore);
const gate = new ApprovalGate(coreStore, bus, { timeoutMs: 10000 });
const uigate = new UserInputGate();
const guiTools = new GuiToolContext();
const fakeClient = {
  ensurePump: async () => {},
  onEvent: () => () => {},
  sessionCreate: async () => 'ses_73',
  sessionPromptAsync: async () => {},
  sessionAbort: async () => {},
  sessionPermissionReply: async () => {},
  toolIds: async () => [],
  health: async () => ({ healthy: true }),
  providers: async () => ({}),
};
const sidecar = {
  ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
  getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
};
const delegate = new OpenCodeDelegate(sidecar, fakeClient, { guiTools, approvalGate: gate, userInputGate: uigate }, coreStore);
const turns = new TurnManager(coreStore, bus, delegate, 'auto', uigate);
const server = createHttpServer({
  config: { host: '127.0.0.1', port: 0, dataDir: dataRoot, insecure: true, token: '', approvalPolicy: 'auto', startedAt: new Date() },
  store: coreStore,
  bus,
  turns,
  servedModel: 'synthetic-73',
  guiTools,
  gate,
  userInputGate: uigate,
  officeFallback: new OfficeFallbackRegistry(),
});
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.once('listening', resolve);
  server.listen(0, '127.0.0.1');
});
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

const tDiag0 = performance.now();
const diagRes = await fetch(`${base}/v1/juscite.support.diagnostics/diagnostics`);
const diagJson = await diagRes.json();
const diagMs = performance.now() - tDiag0;
console.log(`   GET diagnostics status=${diagRes.status} elapsed=${diagMs.toFixed(1)}ms tableCounts=${JSON.stringify(diagJson.tableCounts)}`);
check('73/diag-200', 'GET diagnostics 200（真 HTTP 面）', diagRes.status === 200);
check('73/diag-audit-count', '诊断 tableCounts.audit === N（取值面与 verify().count 逐字同值）', diagJson.tableCounts?.audit === N, `audit=${diagJson.tableCounts?.audit} N=${N}`);
check('73/diag-shape', '其余计数键形状不变（tasks/clients/cases=0）', diagJson.tableCounts?.tasks === 0 && diagJson.tableCounts?.clients === 0 && diagJson.tableCounts?.cases === 0, JSON.stringify(diagJson.tableCounts));
check('73/diag-fast', '诊断耗时 < verifyMed（接线行为锚：旧接线 audit 走 verify 全链≈verifyMed，必红）', diagMs < verifyMed, `diagMs=${diagMs.toFixed(1)} verifyMed=${verifyMed.toFixed(1)}`);

const verifyRes = await fetch(`${base}/v1/juscite.audit.ledger/verify`);
const verifyJson = await verifyRes.json();
const tVerifyHttp0 = performance.now();
await fetch(`${base}/v1/juscite.audit.ledger/verify`);
const verifyHttpMs = performance.now() - tVerifyHttp0;
console.log(`   GET audit/verify status=${verifyRes.status} ok=${verifyJson.ok} count=${verifyJson.count} (2nd run ${verifyHttpMs.toFixed(1)}ms)`);
check('73/verify-route-intact', 'GET /verify 显式核验面原样：仍全链重算（ok=true,count=N；耗时与 store2 verify 同量级）', verifyRes.status === 200 && verifyJson.ok === true && verifyJson.count === N, JSON.stringify(verifyJson));

server.close();
coreStore.close?.();
store2.close();

// ---------------------------------------------------------------------------
// 4) W 钉：src + 新鲜 dist 双面
// ---------------------------------------------------------------------------
console.log('== 4) W pins ==');
const srcHttp = read(join(RT_SRC, 'server', 'http-server.ts'));
const srcAudit = read(join(RT_SRC, 'modules', 'audit-ledger.ts'));
const distHttp = read(join(RT_BUILD, 'server', 'http-server.js'));
const distAudit = read(join(RT_BUILD, 'modules', 'audit-ledger.js'));
check('pin/src-count-callback', 'src：诊断计数回调走 store.count()（PIT #73）', srcHttp.includes('audit: auditMounted.store.count()'), '');
check('pin/src-no-verify-count', 'src：诊断计数回调不再出现 store.verify().count', !srcHttp.includes('store.verify().count'), '');
check('pin/src-count-query', 'src：AuditLedgerStore.count() COUNT(*) 查询在位', srcAudit.includes("SELECT COUNT(*) AS n FROM audit_events"), '');
check('pin/src-marker', 'src：#73 注记在位', srcAudit.includes('#73') && srcHttp.includes('#73'), '');
check('pin/dist-callback', '新鲜 dist：诊断回调 auditMounted.store.count() 在位', distHttp.includes('auditMounted.store.count()'), '');
check('pin/dist-no-verify-count', '新鲜 dist：诊断回调无 verify().count', !distHttp.includes('store.verify().count'), '');
check('pin/dist-count-query', '新鲜 dist：COUNT(*) 查询在位', distAudit.includes('SELECT COUNT(*) AS n FROM audit_events'), '');

process.exit(finish('probe-73-audit-count-not-verify'));
