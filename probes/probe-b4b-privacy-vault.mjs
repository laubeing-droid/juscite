#!/usr/bin/env node
/**
 * probe-b4b-privacy-vault — B5 批4b M07 规则/密文投递 12 通道落地门
 * （juscite.privacy.vault 第二段：#79-84 preflight/pending + #87-92 rule CRUD/导出导入）。
 * 设计依据 = docs/internal/port-plan-modular-20261117.md §5.3 M07 + §9.3 B5 行 +
 * privacy-vault 头注（密文域红线：host.keychain 既有 capability 注册面，不新开协议）。
 *
 * 断言：
 *   1. build        HEAD 临时 tsc 构建；
 *   2. mount        core 99 + C2 2 + audit 3 + redaction 17 + privacy 16 = 137；
 *                   privacy C3 4 条 [121..124] + B5 批4b 12 条 [125..136]
 *                   逐位追加（I-1）；前 99 sha == 基线；模块能力 = 3；
 *   3. failclosed   keychain 缺省不可达：rule create / export / pending create
 *                   → 503 具名 capability_unavailable（不留明文退路）；
 *                   pending list → keychain:'unavailable' 具名；store 零行；
 *   4. rules        #87/#88/#89/#90：create（值掩面 valuePreview/审计只带
 *                   valueHash）→ 重复 409 → 反类冲突 flag → 高风险白名单 400 →
 *                   context 规则 + 未知 context 400 → toggle version+1 →
 *                   delete 落账 → 全量负向（scope/kind/type/值长）；
 *   5. delivery     #79/#80/#81/#82/#83/#84：preflight 源状态投影 → pending
 *                   密文投递（grant 一次性）→ unlock 逐项复核（密码域 501 具名）
 *                   → needs_review 状态机 → finalize/confirm 后 resume 解密
 *                   （prompt 只在响应内存）→ discard 幂等 → ready 直接发 409；
 *   6. package      #91/#92：export .lvrules（字节含 LVRULE1 magic、不含明文）
 *                   → 错密码/坏 magic/相对路径/无规则具名 400 → import 跨实例
 *                   往返（独立数据密钥再加密）→ 高风险 skip + OR IGNORE 去重；
 *   7. db-scan      密文库字节级负向断言：db/-wal/-shm 全文件拼接扫明文
 *                   （规则值 + prompt 零残留；value_cipher/prompt_cipher 密文
 *                   前缀 TFZSRDE 在库 = 落的是密文不是明文）；审计 payload
 *                   同扫（只带 valueHash）；
 *   8. spawn        stub runtime HTTP 全链：keychain 缺省 → rule create 503
 *                   fail-closed、preflight 200、pending list 具名空表。
 *
 * 引擎桩：fast stub 立即产出含 token 词表的合成脱敏产物（M06 同款）——合成
 * 材料，零真实个人信息，零 Python 依赖。杀进程纪律：本探针只 spawn node 子进程
 * 并 cleanupRt 优雅关停，不涉 Win32 进程击杀。
 *
 * 用法：node probes/probe-b4b-privacy-vault.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const BASELINE_SHA256 = 'e02f1384323ab1a82d041a69c257f6044afa364aaa2fbc246e52314897c4788a';
const BASELINE_LINES = [
  'GET /v1/runtime/info', 'GET /v1/threads', 'POST /v1/threads', 'GET /v1/threads/:id', 'PATCH /v1/threads/:id',
  'DELETE /v1/threads/:id', 'POST /v1/threads/:id/turns', 'GET /v1/threads/:id/turns/:turnId',
  'POST /v1/threads/:id/turns/:turnId/interrupt', 'POST /v1/threads/:id/turns/:turnId/steer', 'GET /v1/usage',
  'GET /v1/workspace/status', 'POST /v1/threads/:id/fork', 'GET /v1/threads/:id/goal', 'POST /v1/threads/:id/goal',
  'DELETE /v1/threads/:id/goal', 'GET /v1/threads/:id/todos', 'POST /v1/threads/:id/todos',
  'DELETE /v1/threads/:id/todos', 'POST /v1/threads/:id/compact', 'POST /v1/sessions/:id/resume-thread',
  'GET /v1/runtime/gui-tool-context', 'POST /v1/runtime/office-fallback/mark', 'POST /v1/runtime/office-fallback/consume',
  'GET /v1/runtime/office-fallback/status', 'POST /v1/runtime/approvals/ask', 'POST /v1/runtime/tool-updates',
  'POST /v1/approvals/:id', 'POST /v1/user-inputs/:id', 'POST /v1/user-input/:id', 'POST /v1/runtime/user-inputs/ask',
  'GET /v1/attachments', 'POST /v1/attachments', 'POST /v1/attachments/from-file', 'GET /v1/attachments/diagnostics',
  'GET /v1/attachments/:id', 'GET /v1/attachments/:id/content', 'GET /v1/memory', 'POST /v1/memory',
  'GET /v1/memory/diagnostics', 'PATCH /v1/memory/:id', 'DELETE /v1/memory/:id', 'POST /v1/knowledge/sync',
  'GET /v1/knowledge/search', 'GET /v1/knowledge/agent-sources', 'GET /v1/knowledge/retrieve',
  'GET /v1/knowledge/diagnostics', 'GET /v1/knowledge/tree', 'POST /v1/knowledge/folder',
  'GET /v1/knowledge/file/extract-text', 'GET /v1/knowledge/file/absolute-path', 'POST /v1/knowledge/file',
  'GET /v1/knowledge/file', 'DELETE /v1/knowledge/file', 'POST /v1/knowledge/move', 'POST /v1/knowledge/classify',
  'GET /v1/knowledge/:action', 'POST /v1/knowledge/:action', 'DELETE /v1/knowledge/:action',
  'GET /v1/knowledge/:action/:sub', 'POST /v1/knowledge/:action/:sub', 'DELETE /v1/knowledge/:action/:sub',
  'GET /v1/skills', 'POST /v1/skills/refresh', 'POST /v1/skills/install', 'GET /v1/skills/:id',
  'GET /v1/learning-iteration/status', 'GET /v1/learning-iteration/list', 'POST /v1/learning-iteration/queue',
  'POST /v1/learning-iteration/cancel', 'GET /v1/learning-iteration/:id', 'POST /v1/learning-iteration/:id/rollback',
  'GET /v1/runtime/tools', 'GET /v1/runtime/models', 'GET /v1/runtime/mcp/catalog', 'POST /v1/runtime/mcp/call',
  'POST /v1/runtime/mcp/refresh', 'GET /v1/runtime/tool-catalog', 'POST /v1/runtime/tool-catalog/changed',
  'POST /v1/runtime/delegation/child-run', 'GET /v1/runtime/delegation/diagnostics', 'GET /v1/runtime/auth/status',
  'POST /v1/runtime/auth/login', 'POST /v1/runtime/auth/cancel', 'POST /v1/runtime/auth/logout',
  'POST /v1/model/generate', 'GET /v1/threads/:id/review', 'POST /v1/threads/:id/review',
  'DELETE /v1/threads/:id/review', 'GET /data-compliance/environment', 'POST /data-compliance/tasks',
  'GET /data-compliance/tasks', 'GET /data-compliance/tasks/:id', 'DELETE /data-compliance/tasks/:id',
  'GET /data-compliance/tasks/:id/progress', 'GET /data-compliance/tasks/:id/files/:fileKey',
  'GET /data-compliance/tasks/:id/input', 'GET /v1/runtime/data-compliance/tasks/:id', 'POST /v1/runtime/compress-context',
];
if (BASELINE_LINES.length !== 99) { console.error('FATAL: baseline must be 99'); process.exit(1); }
const shaOf = (ls) => createHash('sha256').update(ls.join('\n'), 'utf8').digest('hex');

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');

const RP = '/v1/juscite.redaction.anonymizer';
const PP = '/v1/juscite.privacy.vault';
/** B5 批4b 12 条（模块段尾依链序；[125..136] 逐位钉住） */
const PRIVACY_B4B_ROUTES = [
  `POST ${PP}/preflight`,
  `POST ${PP}/preflight/unlock`,
  `POST ${PP}/pending`,
  `GET ${PP}/pending`,
  `POST ${PP}/pending/:id/resume`,
  `DELETE ${PP}/pending/:id`,
  `GET ${PP}/rules`,
  `POST ${PP}/rules`,
  `POST ${PP}/rules/:id/toggle`,
  `DELETE ${PP}/rules/:id`,
  `POST ${PP}/rules/export`,
  `POST ${PP}/rules/import`,
];
/** C3 四条（位次不变；[121..124]） */
const PRIVACY_C3_ROUTES = [
  `POST ${PP}/restore-text`,
  `GET ${PP}/maps`,
  `GET ${PP}/maps/:id`,
  `GET ${PP}/profiles`,
];

console.log('== 0) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-b4b-${process.pid}`);
const builtOk = (() => {
  if (!existsSync(TSC)) return false;
  const r = spawnSync(process.execPath, [TSC, '-p', join(RT, 'tsconfig.json'), '--outDir', BUILD], {
    cwd: RT, encoding: 'utf8', timeout: 300000,
  });
  if (r.status !== 0) { console.error(r.stderr?.slice(0, 1500)); return false; }
  return true;
})();
if (!check('build/fresh', 'HEAD 源码临时 tsc 构建成功（exit 0）', builtOk, TSC)) {
  try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
  process.exit(finish('probe-b4b-privacy-vault'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { AUDIT_MODULE_NAME, mountAuditLedgerModule } = await imp('modules/audit-ledger.js');
const { REDACTION_MODULE_NAME, mountRedactionAnonymizerModule } = await imp('modules/redaction-anonymizer.js');
const { PRIVACY_MODULE_NAME, mountPrivacyVaultModule, encryptRulePackage } = await imp('modules/privacy-vault.js');

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b4b-'));
const stubDir = mkdtempSync(join(tmpdir(), 'juscite-b4b-stub-'));
process.on('exit', () => { try { rmSync(dataDir, { recursive: true, force: true }); } catch {} try { rmSync(stubDir, { recursive: true, force: true }); } catch {} });

// ---------------------------------------------------------------------------
// 引擎桩 + 合成材料（M06 同款；断开态桩+具名，零真实个人信息）
// ---------------------------------------------------------------------------
const SANITIZED_LINES = [
  '委托代理合同（合成探针材料，全部为假名 token）',
  '委托人：P-n1',
  '受托机构：ORG_1',
  '联系邮箱：EMAIL_1',
  '联系电话：PHONE_1',
  '签署日期：DATE_1',
];
while (SANITIZED_LINES.length < 85) SANITIZED_LINES.push(`补充条款第 ${SANITIZED_LINES.length} 行（合成填充，无实体）。`);
const STUB_FAST = join(stubDir, 'stub-fast.mjs');
writeFileSync(STUB_FAST, `process.stdout.end(${JSON.stringify(SANITIZED_LINES.join('\n'))});\n`, 'utf8');
const FAKE_ROOT = join(stubDir, 'anonymizer-root');
{ const { mkdirSync } = await import('node:fs'); mkdirSync(join(FAKE_ROOT, 'src', 'legal_anonymizer'), { recursive: true }); writeFileSync(join(FAKE_ROOT, 'src', 'legal_anonymizer', '__init__.py'), '# probe stub anchor (engine entry presence check)\n', 'utf8'); }

const SOURCE_FILE = join(dataDir, 'probe-material.txt');
writeFileSync(SOURCE_FILE, [
  '诉讼材料摘录（合成探针材料）',
  '当事人：张三（合成名），联系电话 13800001234（合成号）',
  '联系邮箱 bingqi-probe@example.invalid',
  ...Array.from({ length: 60 }, (_, i) => `证据清单第 ${i + 1} 项：合成内容填充行。`),
].join('\n'), 'utf8');

/** host.keychain 内存 stub（宿主装配 setKeychain 同型；生产实现 = park 一次
 * host.keychain 宿主调用经既有 park/裁决面往返）。 */
const makeKeychain = () => {
  const m = new Map();
  return {
    get: async (name) => (m.has(name) ? m.get(name) : null),
    set: async (name, value) => { m.set(name, value); },
  };
};

/** 值掩面投影（原版 rulePreview 同构，探针自算期望值）。 */
const preview = (v) => (v.length <= 2 ? '••' : `${v.slice(0, 1)}${'•'.repeat(Math.min(6, v.length - 2))}${v.slice(-1)}`);

const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});
const auditMounted = mountAuditLedgerModule(router, { dbPath: join(dataDir, 'modules', `${AUDIT_MODULE_NAME}.db`) });

const call = async (method, path, body) => {
  const resolved = router.resolve(method, path.split('?')[0]);
  if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
  try {
    return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
  } catch (err) {
    return { thrown: true, code: err?.code, status: err?.status, message: err?.message };
  }
};
const waitFor = async (fn, timeoutMs, intervalMs = 120) => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) return null;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
};

// ---------------------------------------------------------------------------
// R) mount：137 表形 + privacy 16 条逐位 + 前 99 sha + 模块能力 3（I-1）
// ---------------------------------------------------------------------------
console.log('== R) mount: append-only + I-1 snapshot ==');
const redactionMounted = mountRedactionAnonymizerModule(router, {
  dbPath: join(dataDir, 'modules', `${REDACTION_MODULE_NAME}.db`),
  vaultDir: join(dataDir, 'modules', 'juscite.vault'),
  packageRoot: FAKE_ROOT,
  pythonLauncher: `${process.execPath} ${STUB_FAST}`,
  controlledRoot: join(dataDir, 'modules', REDACTION_MODULE_NAME),
  auditAppend: (input) => auditMounted.store.append(input),
});
const priv = mountPrivacyVaultModule(router, {
  dbPath: join(dataDir, 'modules', `${PRIVACY_MODULE_NAME}.db`),
  vaultDir: join(dataDir, 'modules', 'juscite.vault'),
  packageRoot: FAKE_ROOT,
  pythonLauncher: `${process.execPath} ${STUB_FAST}`,
  auditAppend: (input) => auditMounted.store.append(input),
});
// 两段式回接（http-server 同款）：preflight/pending 的源状态只读投影
priv.setRedactionLookup((sourceId) => {
  const src = redactionMounted.store.getSource(sourceId);
  if (!src) return null;
  const derivative = src.latestDerivativeId ? redactionMounted.store.getDerivative(src.latestDerivativeId) : undefined;
  return {
    id: src.id, displayName: src.displayName, status: src.status,
    caseId: src.caseId, documentId: src.documentId, sourceSha256: src.sha256,
    latestDerivativeId: src.latestDerivativeId,
    derivative: derivative ? { status: derivative.status, sourceSha256: derivative.sourceSha256, sha256: derivative.sha256, path: derivative.path } : null,
  };
});
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('mount/count', '路由表 == 138（core 99 + C2 2 + audit 4【批5-02 export】+ redaction 17 + privacy 16）', lines.length === 138, `len=${lines.length}`);
  check('mount/first99-sha', '前 99 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 99)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 99))}`);
  check('mount/c3-pos', 'privacy C3 4 条逐位在 [122..125]（redaction 段之后；批5-02 audit export +1 后移）',
    PRIVACY_C3_ROUTES.every((want, i) => lines[122 + i] === want), JSON.stringify(lines.slice(122, 126)));
  check('mount/b4b-pos', 'B5 批4b 12 条逐位追加在 privacy 模块段尾 [126..137]（I-1；批5-02 audit export +1 后移）',
    PRIVACY_B4B_ROUTES.every((want, i) => lines[126 + i] === want), JSON.stringify(lines.slice(126, 138)));
  const caps = priv.host.capabilitiesOf?.(PRIVACY_MODULE_NAME) ?? [];
  check('caps/registered', '模块能力簿记 = 3（restore/rules/delivery，host.keychain 依赖具名在 title）',
    caps.length === 3 && caps.some((c) => /host\.keychain/.test(String(c.title))), JSON.stringify(caps).slice(0, 260));
}

// ---------------------------------------------------------------------------
// K) keychain fail-closed（缺省不可达 → 密文写面 503 具名，不留明文退路）
// ---------------------------------------------------------------------------
console.log('== K) keychain unreachable fail-closed ==');
const RULE_VALUE_1 = '王小明律师';
const PROMPT = '请基于脱敏附件起草回函要点（合成探针材料）';
let grantId = null;
let srcId = null;
{
  const createOff = await call('POST', `${PP}/rules`, { value: RULE_VALUE_1, scope: 'global', kind: 'blacklist', entityType: 'person_name' });
  check('kc/create-503', 'keychain 不可达：rule create → 503 具名 capability_unavailable（不留明文退路）',
    createOff?.code === 'capability_unavailable' && createOff?.status === 503 && /host\.keychain is not reachable/.test(String(createOff?.message)),
    JSON.stringify({ code: createOff?.code, status: createOff?.status }));
  const exportOff = await call('POST', `${PP}/rules/export`, { password: 'synth-pass-123', outputPath: join(dataDir, 'out.lvrules') });
  check('kc/export-503', 'keychain 不可达：export → 503 具名（密文读面同样 fail-closed）',
    exportOff?.code === 'capability_unavailable' && exportOff?.status === 503, JSON.stringify({ code: exportOff?.code }));
  // 先取 redaction 源 + preflight grant（preflight 不依赖 keychain）
  const pick = await call('POST', `${RP}/sources`, { paths: [SOURCE_FILE] });
  srcId = pick?.sources?.[0]?.id ?? null;
  check('kc/preflight-ok', 'preflight 不依赖 keychain：源状态投影 200（none→面可用）',
    pick?.count === 1 && !!srcId, JSON.stringify(pick).slice(0, 160));
  const pf = await call('POST', `${PP}/preflight`, { sourceIds: [srcId] });
  grantId = pf?.preflightId ?? null;
  check('kc/preflight-grant', '#79 preflight → preflightId + items[0] 状态投影（none/selected=false/canRedact=true）',
    !!grantId && pf?.items?.[0]?.key === srcId && pf.items[0].status === 'none' && pf.items[0].selected === false && pf.items[0].canRedact === true,
    JSON.stringify(pf).slice(0, 220));
  const pendingOff = await call('POST', `${PP}/pending`, { prompt: PROMPT, scope: 'chat', preflightId: grantId });
  check('kc/pending-503', 'keychain 不可达：pending 密文投递 → 503 具名（grant 未消费，可重试）',
    pendingOff?.code === 'capability_unavailable' && pendingOff?.status === 503, JSON.stringify({ code: pendingOff?.code }));
  const listOff = await call('GET', `${PP}/pending`, undefined);
  check('kc/pending-list-named', 'pending list 不抛 → {items:[], keychain:unavailable} 具名空表',
    Array.isArray(listOff?.items) && listOff.items.length === 0 && listOff?.keychain === 'unavailable', JSON.stringify(listOff));
  check('kc/store-zero', 'fail-closed 后 DB 零规则零投递行（无明文退路的台账面）',
    priv.store.ruleCount() === 0 && priv.store.pendingCount() === 0,
    `rules=${priv.store.ruleCount()} pending=${priv.store.pendingCount()}`);
  // 注入 keychain（宿主装配两段式；探针内存 stub 同型）→ 同一 grant 翻绿
  priv.setKeychain(makeKeychain());
}

// ---------------------------------------------------------------------------
// C) #87/#88/#89/#90 rule CRUD（值掩面 + 审计只带 valueHash）
// ---------------------------------------------------------------------------
console.log('== C) rule CRUD (#87-#90) ==');
const RULE_VALUE_WL = '合规披露词';
const RULE_VALUE_CTX = '测试委托人甲';
let ruleId1 = null;
let ruleIdWl = null;
let ruleIdCtx = null;
{
  const created = await call('POST', `${PP}/rules`, { value: RULE_VALUE_1, scope: 'global', kind: 'blacklist', entityType: 'person_name', note: '合成规则一' });
  ruleId1 = created?.id ?? null;
  check('rule/create', '#88 create → ok + id（密文落库）', created?.ok === true && typeof ruleId1 === 'string', JSON.stringify(created));
  const dup = await call('POST', `${PP}/rules`, { value: RULE_VALUE_1, scope: 'global', kind: 'blacklist', entityType: 'person_name' });
  check('rule/dup-409', '同 scope/kind/type/value 重复 → 409 conflict 具名（原版 UNIQUE 同构）',
    dup?.code === 'conflict' && dup?.status === 409 && /相同作用域/.test(String(dup?.message)), JSON.stringify(dup));
  const wl = await call('POST', `${PP}/rules`, { value: RULE_VALUE_1, scope: 'global', kind: 'whitelist', entityType: 'person_name' });
  ruleIdWl = wl?.id ?? null;
  check('rule/opposite-kind', '反类（whitelist）同值可建（person_name 非高风险）', wl?.ok === true && !!ruleIdWl, JSON.stringify(wl));
  const highRisk = await call('POST', `${PP}/rules`, { value: '高风险白名单值', scope: 'global', kind: 'whitelist', entityType: 'id_card' });
  check('rule/highrisk-400', '高风险七类禁入白名单 → 400 具名（原版同构）',
    highRisk?.code === 'validation_error' && /高风险/.test(String(highRisk?.message)), JSON.stringify(highRisk));
  const badScope = await call('POST', `${PP}/rules`, { value: '任意值', scope: 'case', kind: 'blacklist', entityType: 'person_name' });
  const badKind = await call('POST', `${PP}/rules`, { value: '任意值', scope: 'global', kind: 'deny', entityType: 'person_name' });
  const badType = await call('POST', `${PP}/rules`, { value: '任意值', scope: 'global', kind: 'blacklist', entityType: 'nope' });
  const shortVal = await call('POST', `${PP}/rules`, { value: '甲', scope: 'global', kind: 'blacklist', entityType: 'person_name' });
  const longVal = await call('POST', `${PP}/rules`, { value: '甲'.repeat(201), scope: 'global', kind: 'blacklist', entityType: 'person_name' });
  check('rule/bad-inputs', '负向：非法 scope/kind/type/值长（<2 或 >200）→ 全部 400 具名',
    [badScope, badKind, badType, shortVal, longVal].every((e) => e?.code === 'validation_error' && e?.status === 400),
    JSON.stringify([badScope?.code, badKind?.code, badType?.code, shortVal?.code, longVal?.code]));
  // context 规则（context 来自 preflight 联动：privacy-standalone-<srcId>）
  const ctxRule = await call('POST', `${PP}/rules`, { value: RULE_VALUE_CTX, scope: 'context', contextId: `privacy-standalone-${srcId}`, kind: 'blacklist', entityType: 'person_name' });
  ruleIdCtx = ctxRule?.id ?? null;
  check('rule/context-create', 'scope=context + preflight 联动 context → ok（privacy-standalone-<srcId>）',
    ctxRule?.ok === true && !!ruleIdCtx, JSON.stringify(ctxRule));
  const badCtx = await call('POST', `${PP}/rules`, { value: '任意值乙', scope: 'context', contextId: 'privacy-standalone-nope', kind: 'blacklist', entityType: 'person_name' });
  check('rule/bad-context', '未知 context → 400 具名（请选择有效项目）',
    badCtx?.code === 'validation_error' && /有效项目/.test(String(badCtx?.message)), JSON.stringify(badCtx));

  const list = await call('GET', `${PP}/rules`, undefined);
  const r1 = list?.rules?.find((r) => r.id === ruleId1);
  const rWl = list?.rules?.find((r) => r.id === ruleIdWl);
  check('rule/list-preview', '#87 list：值只出 valuePreview 掩面（首字符+•*min(6,len-2)+尾字符），无明文 value 字段',
    r1?.valuePreview === preview(RULE_VALUE_1) && !('value' in r1) && !('valueCipher' in r1) && list.count === 3,
    JSON.stringify(list?.rules?.map((r) => r.valuePreview)));
  check('rule/list-conflict', '同哈希反类双 enabled → conflict flag 双真（原版 EXISTS 子查询同构）',
    r1?.conflict === true && rWl?.conflict === true, JSON.stringify({ r1: r1?.conflict, wl: rWl?.conflict }));

  const toggled = await call('POST', `${PP}/rules/${ruleId1}/toggle`, { enabled: false });
  const list2 = await call('GET', `${PP}/rules`, undefined);
  const r1b = list2?.rules?.find((r) => r.id === ruleId1);
  check('rule/toggle', '#89 toggle enabled=false → ok；list enabled=false 且 version=2（原版 version+1 同构）',
    toggled?.ok === true && r1b?.enabled === false && r1b?.version === 2, JSON.stringify({ toggled, v: r1b?.version }));
  const toggleUnknown = await call('POST', `${PP}/rules/nope/toggle`, { enabled: true });
  const toggleBad = await call('POST', `${PP}/rules/${ruleId1}/toggle`, { enabled: 'yes' });
  check('rule/toggle-negative', 'toggle 未知 id → 404；非布尔 enabled → 400',
    toggleUnknown?.code === 'not_found' && toggleBad?.code === 'validation_error',
    JSON.stringify({ unknown: toggleUnknown?.code, bad: toggleBad?.code }));

  const throwaway = await call('POST', `${PP}/rules`, { value: '弃置规则值', scope: 'global', kind: 'blacklist', entityType: 'mobile' });
  const del = await call('DELETE', `${PP}/rules/${throwaway?.id}`, undefined);
  const delAgain = await call('DELETE', `${PP}/rules/${throwaway?.id}`, undefined);
  const list3 = await call('GET', `${PP}/rules`, undefined);
  check('rule/delete', '#90 delete → ok + 台账落账；重复删 → 404 具名',
    del?.ok === true && delAgain?.code === 'not_found' && list3?.count === 3,
    JSON.stringify({ del: del?.ok, again: delAgain?.code, count: list3?.count }));
}

// ---------------------------------------------------------------------------
// P) #79/#80/#81/#82/#83 pending 密文投递（grant 一次性 + 状态机 + 解密在内存）
// ---------------------------------------------------------------------------
console.log('== P) preflight/pending delivery (#79-#84) ==');
const started = await call('POST', `${RP}/sources/${srcId}/jobs`, {});
check('delivery/start', '前置：M06 startSource → 任务入队（source processing）',
  started?.source?.status === 'processing' && ['queued', 'processing'].includes(started?.job?.status), JSON.stringify(started).slice(0, 200));
let pendingId = null;
{
  const created = await call('POST', `${PP}/pending`, { prompt: PROMPT, scope: 'chat', sessionId: 'sess-synth-1', modelId: 'stub-model', preflightId: grantId });
  pendingId = created?.id ?? null;
  check('pending/create', '#81 密文投递：prompt+cipher 落库、grant 一次性消费、view 状态投影（fileCount=1）',
    !!pendingId && created?.fileCount === 1 && created?.scope === 'chat' && created?.sessionId === 'sess-synth-1',
    JSON.stringify(created).slice(0, 220));
  const again = await call('POST', `${PP}/pending`, { prompt: PROMPT, scope: 'chat', preflightId: grantId });
  check('pending/grant-once', '同一 grant 二次投递 → 400 具名（发送前检查已失效，一次性消费）',
    again?.code === 'validation_error' && /失效/.test(String(again?.message)), JSON.stringify(again));
  const resumeEarly = await call('POST', `${PP}/pending/${pendingId}/resume`, undefined);
  check('pending/resume-early-409', '未就绪 resume → 409 具名（附件尚未全部完成脱敏与复核）',
    resumeEarly?.code === 'conflict' && /尚未全部完成/.test(String(resumeEarly?.message)), JSON.stringify(resumeEarly));
  const badScope = await call('GET', `${PP}/pending?scope=nope`, undefined);
  check('pending/list-bad-scope', '#82 list 非法 scope → 400 具名', badScope?.code === 'validation_error', JSON.stringify(badScope));
}
// 等 needs_review → unlock 逐项复核（密码域 501 具名）→ preflight 状态机投影
const reviewed = await waitFor(async () => {
  const j = await call('GET', `${RP}/jobs/${started?.job?.id}`, undefined);
  return j?.status === 'needs_review' ? j : null;
}, 30000);
check('delivery/needs-review', '前置：任务收敛 needs_review（引擎桩全链）', !!reviewed, String(reviewed?.status));
{
  const pf = await call('POST', `${PP}/preflight`, { sourceIds: [srcId] });
  check('preflight/needs-review-projection', '#79 状态机投影：needs_review 项 selected=false/canRedact=true',
    pf?.items?.[0]?.status === 'needs_review' && pf.items[0].selected === false && pf.items[0].canRedact === true,
    JSON.stringify(pf?.items?.[0]));
  const unlockPw = await call('POST', `${PP}/preflight/unlock`, { preflightId: pf.preflightId, key: srcId, password: 'pdf-synth' });
  check('unlock/password-501', '#80 PDF 密码域（redaction-ocr.exe 裁定不接）→ 具名 501 not_implemented',
    unlockPw?.code === 'not_implemented' && unlockPw?.status === 501 && /redaction-ocr\.exe/.test(String(unlockPw?.message)),
    JSON.stringify(unlockPw));
  const unlock = await call('POST', `${PP}/preflight/unlock`, { preflightId: pf.preflightId, key: srcId });
  check('unlock/refresh', '#80 文本引擎形态 = granted 项逐项复核（重新校验状态与派生完整性）→ needs_review 项回投影',
    unlock?.key === srcId && unlock?.status === 'needs_review', JSON.stringify(unlock));
  const unlockBadKey = await call('POST', `${PP}/preflight/unlock`, { preflightId: pf.preflightId, key: 'nope' });
  const unlockBadGrant = await call('POST', `${PP}/preflight/unlock`, { preflightId: 'no-such-grant', key: srcId });
  check('unlock/negative', 'unlock 未知 key → 404；失效 grant → 400 具名',
    unlockBadKey?.code === 'not_found' && unlockBadGrant?.code === 'validation_error',
    JSON.stringify({ key: unlockBadKey?.code, grant: unlockBadGrant?.code }));
  const pfOver = await call('POST', `${PP}/preflight`, { sourceIds: Array.from({ length: 31 }, (_, i) => `src-${i}`) });
  const pfEmpty = await call('POST', `${PP}/preflight`, { sourceIds: [] });
  const pfUnknown = await call('POST', `${PP}/preflight`, { sourceIds: ['src-does-not-exist'] });
  check('preflight/negative', 'preflight >30 → 400；空表 → 400；未知源 → items[0] failed + blockedReason 具名（不静默）',
    pfOver?.code === 'validation_error' && pfEmpty?.code === 'validation_error'
    && pfUnknown?.items?.[0]?.status === 'failed' && /不存在/.test(String(pfUnknown.items[0].blockedReason)),
    JSON.stringify({ over: pfOver?.code, empty: pfEmpty?.code, unknown: pfUnknown?.items?.[0]?.status }));
}

// finalize + confirm → source ready → resume 解密（prompt 只在响应内存）
{
  await call('POST', `${RP}/jobs/${started?.job?.id}/finalize`, {});
  await call('POST', `${RP}/jobs/${started?.job?.id}/confirm`, {});
  const ready = await waitFor(async () => (await call('GET', `${RP}/sources`, undefined))?.sources?.[0]?.status === 'ready', 15000);
  check('delivery/source-ready', '前置：finalize+confirm → 源 ready（派生 final + sha 复核在 M06 面）', ready === true, '');
  const resume = await call('POST', `${PP}/pending/${pendingId}/resume`, undefined);
  check('pending/resume', '#83 就绪取回：prompt 明文只在响应内存（attachments[0].sourceId == 源 id + sessionId/modelId 透传）',
    resume?.id === pendingId && resume?.prompt === PROMPT && resume?.attachments?.[0]?.sourceId === srcId
    && resume?.sessionId === 'sess-synth-1' && resume?.modelId === 'stub-model',
    JSON.stringify(resume).slice(0, 240));
  const resumeBad = await call('POST', `${PP}/pending/not-a-uuid/resume`, undefined);
  const resumeUnknown = await call('POST', `${PP}/pending/11111111-1111-1111-1111-111111111111/resume`, undefined);
  check('pending/resume-negative', 'resume 非法 uuid → 400；未知 uuid → 404 具名',
    resumeBad?.code === 'validation_error' && resumeUnknown?.code === 'not_found',
    JSON.stringify({ bad: resumeBad?.code, unknown: resumeUnknown?.code }));
  const pfReady = await call('POST', `${PP}/preflight`, { sourceIds: [srcId] });
  check('preflight/ready-derivative-verified', '#79 ready 项派生完整性复核通过（final + sha256 逐字节）→ selected=true',
    pfReady?.items?.[0]?.status === 'ready' && pfReady.items[0].selected === true, JSON.stringify(pfReady?.items?.[0]));
  const createReady = await call('POST', `${PP}/pending`, { prompt: PROMPT, scope: 'document', preflightId: pfReady.preflightId });
  check('pending/ready-reject', '全部就绪再投递 → 409 具名（附件已全部就绪，可直接确认发送；原版同构）',
    createReady?.code === 'conflict' && /已全部就绪/.test(String(createReady?.message)), JSON.stringify(createReady));
}

// discard（#84；幂等语义 + 已投递清行）
{
  const discardUnknown = await call('DELETE', `${PP}/pending/22222222-2222-2222-2222-222222222222`, undefined);
  const discardBad = await call('DELETE', `${PP}/pending/nope`, undefined);
  check('pending/discard-idempotent', '#84 discard 未知 uuid → ok（幂等，不改账）；非法格式 → 400 具名',
    discardUnknown?.ok === true && discardBad?.code === 'validation_error',
    JSON.stringify({ unknown: discardUnknown?.ok, bad: discardBad?.code }));
  const discarded = await call('DELETE', `${PP}/pending/${pendingId}`, undefined);
  const listAfter = await call('GET', `${PP}/pending`, undefined);
  check('pending/discard', '#84 discard 已投递 → ok + 台账清行（count=0）',
    discarded?.ok === true && listAfter?.count === 0, JSON.stringify({ ok: discarded?.ok, count: listAfter?.count }));
}

// ---------------------------------------------------------------------------
// X) #91/#92 export/import（.lvrules 加密包跨实例往返）
// ---------------------------------------------------------------------------
console.log('== X) rule package export/import (#91/#92) ==');
const PKG_PATH = join(dataDir, 'synth-rules.lvrules');
const RULE_VALUE_IMPORTED = '导入新人员甲';
let importedCount = 0;
{
  const exported = await call('POST', `${PP}/rules/export`, { password: 'synth-pass-123', outputPath: PKG_PATH });
  check('export/ok', '#91 export → ok（.lvrules 自动补扩展名 + 计数在案）',
    exported?.ok === true && exported?.count === 3 && exported?.outputPath === PKG_PATH, JSON.stringify(exported));
  const pkgBytes = readFileSync(PKG_PATH);
  const exportedOk = pkgBytes.indexOf(Buffer.from('LVRULE1', 'ascii')) === 0
    && ['王小明律师', '测试委托人甲', '合规披露词'].every((v) => !pkgBytes.includes(v));
  check('export/frame', '#91 包 framing：LVRULE1 头 + 三条规则明文零残留（scrypt+AES-256-GCM 域）',
    exportedOk, `bytes=${pkgBytes.length}`);
  const shortPw = await call('POST', `${PP}/rules/export`, { password: '短密码', outputPath: PKG_PATH });
  const relPath = await call('POST', `${PP}/rules/export`, { password: 'synth-pass-123', outputPath: 'relative/path.lvrules' });
  const noDir = await call('POST', `${PP}/rules/export`, { password: 'synth-pass-123', outputPath: join(dataDir, 'no-such-dir', 'x.lvrules') });
  check('export/negative', 'export 负向：密码 <8 → 400；相对路径 → 400 具名（dialog 属壳侧）；目录不存在 → 400',
    shortPw?.code === 'validation_error' && relPath?.code === 'validation_error' && /host\.file-dialog/.test(String(relPath?.message))
    && noDir?.code === 'validation_error',
    JSON.stringify({ shortPw: shortPw?.code, rel: relPath?.code, noDir: noDir?.code }));
  const idsOnly = await call('POST', `${PP}/rules/export`, { password: 'synth-pass-123', outputPath: join(dataDir, 'one.lvrules'), ids: [ruleIdCtx] });
  check('export/ids-subset', 'ids 子集导出 → count=1（updated_at 升序口径）', idsOnly?.ok === true && idsOnly?.count === 1, JSON.stringify(idsOnly));

  const wrongPw = await call('POST', `${PP}/rules/import`, { password: 'wrong-pass-456', filePath: PKG_PATH });
  check('import/wrong-password', '#92 错密码 → 400 具名（规则包密码不正确或文件已损坏）',
    wrongPw?.code === 'validation_error' && /密码不正确或文件已损坏/.test(String(wrongPw?.message)), JSON.stringify(wrongPw));
  const garbage = join(dataDir, 'garbage.lvrules');
  writeFileSync(garbage, Buffer.from('NOT-A-PACKAGE（合成垃圾字节）', 'utf8'));
  const badMagic = await call('POST', `${PP}/rules/import`, { password: 'synth-pass-123', filePath: garbage });
  check('import/bad-magic', '非规则包字节 → 400 具名（不是有效的 Juscite 加密规则包）',
    badMagic?.code === 'validation_error' && /不是有效的/.test(String(badMagic?.message)), JSON.stringify(badMagic));
  const relImport = await call('POST', `${PP}/rules/import`, { password: 'synth-pass-123', filePath: 'no-such.lvrules' });
  check('import/relative-path', '导入相对路径 → 400 具名（dialog 属壳侧 host.file-dialog）',
    relImport?.code === 'validation_error' && /host\.file-dialog/.test(String(relImport?.message)), JSON.stringify(relImport));

  // 跨实例导入：独立 DB + 独立数据密钥（规则值以实例2自己的 key 再加密）；
  // 审计接同一 M19 台账（privacy.rule.import 的 kind 断言落在实例2的导入上）
  const router2 = new Router();
  const priv2 = mountPrivacyVaultModule(router2, {
    dbPath: join(dataDir, 'modules', 'privacy-instance2.db'),
    vaultDir: join(dataDir, 'modules', 'juscite.vault'),
    auditAppend: (input) => auditMounted.store.append(input),
  });
  priv2.setKeychain(makeKeychain());
  const call2 = async (method, path, body) => {
    const resolved = router2.resolve(method, path.split('?')[0]);
    if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
    try {
      return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
    } catch (err) {
      return { thrown: true, code: err?.code, status: err?.status, message: err?.message };
    }
  };
  const imported = await call2('POST', `${PP}/rules/import`, { password: 'synth-pass-123', filePath: PKG_PATH });
  importedCount = imported?.imported ?? 0;
  check('import/cross-instance', '#92 跨实例导入：context 规则的 context 缺失 skip、global 2 条 imported',
    imported?.ok === true && importedCount === 2 && imported?.skipped === 1, JSON.stringify(imported));
  const list1 = await call('GET', `${PP}/rules`, undefined);
  const list2 = await call2('GET', `${PP}/rules`, undefined);
  const previews1 = list1?.rules?.filter((r) => r.scope === 'global').map((r) => r.valuePreview).sort();
  const previews2 = list2?.rules?.map((r) => r.valuePreview).sort();
  check('import/preview-equal', '跨实例掩面投影一致（明文不同密文、同值同掩面）',
    JSON.stringify(previews1) === JSON.stringify(previews2) && previews2?.length === 2,
    JSON.stringify({ p1: previews1, p2: previews2 }));

  // 高风险 skip + OR IGNORE 去重（构造包：高风险白名单 1 + 新值 1 + 既有值 1；
  // 既有值 = 跨实例导入已插的 RULE_VALUE_1 → OR IGNORE 计入 skipped，原版 else
  // skipped++ 同构）
  const crafted = join(dataDir, 'crafted.lvrules');
  writeFileSync(crafted, encryptRulePackage({
    version: 1, createdAt: new Date().toISOString(),
    rules: [
      { scope: 'global', kind: 'whitelist', entityType: 'id_card', value: '高风险白名单值乙', note: '', treatment: 'pseudonym', enabled: true },
      { scope: 'global', kind: 'blacklist', entityType: 'person_name', value: RULE_VALUE_IMPORTED, note: '', treatment: 'pseudonym', enabled: true },
      { scope: 'global', kind: 'blacklist', entityType: 'person_name', value: RULE_VALUE_1, note: '', treatment: 'pseudonym', enabled: true },
    ],
  }, 'synth-pass-123'));
  const imp2 = await call2('POST', `${PP}/rules/import`, { password: 'synth-pass-123', filePath: crafted });
  check('import/skip-highrisk', '构造包导入：高风险白名单 skip + 既有值 OR IGNORE skip = 2、新值 imported=1',
    imp2?.ok === true && imp2?.imported === 1 && imp2?.skipped === 2, JSON.stringify(imp2));
  const imp3 = await call2('POST', `${PP}/rules/import`, { password: 'synth-pass-123', filePath: crafted });
  check('import/or-ignore', '重复导入（INSERT OR IGNORE）：imported=0 skipped=3（同哈希去重全 skip）',
    imp3?.ok === true && imp3?.imported === 0 && imp3?.skipped === 3, JSON.stringify(imp3));
  const badPkg = join(dataDir, 'badversion.lvrules');
  writeFileSync(badPkg, encryptRulePackage({ version: 2, rules: [] }, 'synth-pass-123'));
  const badVersion = await call2('POST', `${PP}/rules/import`, { password: 'synth-pass-123', filePath: badPkg });
  check('import/bad-version', '包 version≠1 → 400 具名（规则包版本或内容无效）',
    badVersion?.code === 'validation_error' && /版本或内容无效/.test(String(badVersion?.message)), JSON.stringify(badVersion));
}

// ---------------------------------------------------------------------------
// B) 密文库字节级负向断言（红线：「读 DB 无明文」）+ 审计 payload 同扫
// ---------------------------------------------------------------------------
console.log('== B) DB byte scan (no plaintext) + audit ==');
{
  const dbPath = join(dataDir, 'modules', `${PRIVACY_MODULE_NAME}.db`);
  const files = [dbPath, `${dbPath}-wal`, `${dbPath}-shm`].filter((f) => existsSync(f));
  const bytes = Buffer.concat(files.map((f) => readFileSync(f)));
  const plaintexts = [RULE_VALUE_1, RULE_VALUE_WL, RULE_VALUE_CTX, RULE_VALUE_IMPORTED, PROMPT];
  const leaked = plaintexts.filter((v) => bytes.includes(v));
  check('db/no-plaintext', '密文库（db/-wal/-shm 拼接）字节级扫描：规则值与 prompt 明文零残留',
    files.length >= 1 && leaked.length === 0, `files=${files.length} bytes=${bytes.length} leaked=${JSON.stringify(leaked)}`);
  // LVRD1 包络 base64 的稳定前缀 = 'TFZSRD'（LVRD1 五字节 + 首个 iv 字节的前 6 位；
  // 第 7 字符起随 iv 变化）
  check('db/cipher-present', '库内密文在证：LVRD1 密文包络 base64 稳定前缀 TFZSRD 落库 = 存的是密文不是明文',
    bytes.includes('TFZSRD'), `hits=${bytes.includes('TFZSRD')}`);
  // 投递密文在证：重建一份投递（needs_review 二源）→ prompt_cipher 密文在库、
  // prompt 明文零残留（密文投递红线落点；规则密文 TFZSRDE 已在证，此处双证据）
  const src2File = join(dataDir, 'probe-material-2.txt');
  writeFileSync(src2File, '第二份合成材料（探针）。当事人：李四（合成名）。\n', 'utf8');
  const pick2 = await call('POST', `${RP}/sources`, { paths: [src2File] });
  const srcId2 = pick2?.sources?.[0]?.id;
  const started2 = await call('POST', `${RP}/sources/${srcId2}/jobs`, {});
  await waitFor(async () => (await call('GET', `${RP}/jobs/${started2?.job?.id}`, undefined))?.status === 'needs_review', 30000);
  const pf2 = await call('POST', `${PP}/preflight`, { sourceIds: [srcId2] });
  const p2 = await call('POST', `${PP}/pending`, { prompt: PROMPT, scope: 'document', preflightId: pf2?.preflightId });
  const bytes2 = Buffer.concat([dbPath, `${dbPath}-wal`, `${dbPath}-shm`].filter((f) => existsSync(f)).map((f) => readFileSync(f)));
  check('db/pending-cipher-in-db', 'pending prompt_cipher 密文在库（行在账 + LVRD1 前缀）+ prompt 明文零残留',
    !!p2?.id && priv.store.pendingCount() === 1 && bytes2.includes('TFZSRD') && !bytes2.includes(PROMPT),
    `pending=${p2?.id ?? 'none'}`);
  await call('DELETE', `${PP}/pending/${p2?.id}`, undefined);

  // 审计 payload 同扫（只带 valueHash，不带明文）
  const entries = auditMounted.store.list({ limit: 500 });
  const kinds = new Set(entries.map((e) => e.kind));
  const wantKinds = ['privacy.rule.create', 'privacy.rule.toggle', 'privacy.rule.delete', 'privacy.rule.export', 'privacy.rule.import', 'redaction.ai.defer', 'redaction.ai.resume', 'redaction.ai.discard'];
  check('audit/kinds', '审计链：privacy/redaction.ai 八类具名 kind 全在案（M19 哈希链）',
    wantKinds.every((k) => kinds.has(k)), `missing=${wantKinds.filter((k) => !kinds.has(k)).join(',')}`);
  const payloads = entries.map((e) => JSON.stringify(e.payload ?? {})).join('\n');
  const auditLeak = plaintexts.filter((v) => payloads.includes(v));
  check('audit/no-plaintext', '审计 payload 字节级扫描：明文零残留（create 带 valueHash、delete 带 valueHash）',
    auditLeak.length === 0 && kinds.has('privacy.rule.create'), `leaked=${JSON.stringify(auditLeak)}`);
}

// ---------------------------------------------------------------------------
// S) spawn：stub runtime HTTP 全链（keychain 缺省 → 503 fail-closed over wire）
// ---------------------------------------------------------------------------
console.log('== S) spawn: HTTP full chain (HEAD build serve-entry) ==');
const spawnHeadRt = ({ port, extraEnv = {} }) => {
  const dir = mkdtempSync(join(tmpdir(), 'juscite-b4b-rt-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', String(port), '--data-dir', dir], {
    env: {
      ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub',
      JUSCITE_ANONYMIZER_ROOT: FAKE_ROOT, JUSCITE_PYTHON_LAUNCHER: `${process.execPath} ${STUB_FAST}`, ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: `http://127.0.0.1:${port}`, token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
  child.stdout.on('data', (d) => {
    rt.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (rt.stderr += String(d)));
  child.on('exit', () => (rt.dead = true));
  return rt;
};
{
  const rt = spawnHeadRt({ port: 18994 });
  try {
    const ready = await waitReady(rt, 15000);
    if (check('spawn/ready', 'stub runtime 起服就绪（JUSCITE_READY）', Boolean(ready), rt.stderr.slice(-200))) {
      const pick = await req(rt, `${RP}/sources`, { method: 'POST', body: { paths: [SOURCE_FILE] } });
      const srcId = pick.json?.sources?.[0]?.id;
      const pf = await req(rt, `${PP}/preflight`, { method: 'POST', body: { sourceIds: [srcId] } });
      check('spawn/preflight-200', 'HTTP preflight（宿主装配 lookup 回接）→ 200 + items 投影',
        pf.status === 200 && pf.json?.items?.[0]?.key === srcId, `${pf.status} ${JSON.stringify(pf.json).slice(0, 160)}`);
      const create503 = await req(rt, `${PP}/rules`, { method: 'POST', body: { value: RULE_VALUE_1, scope: 'global', kind: 'blacklist', entityType: 'person_name' } });
      check('spawn/rule-create-503', 'HTTP rule create（keychain 缺省不可达）→ 503 具名 fail-closed',
        create503.status === 503 && create503.json?.code === 'capability_unavailable', `${create503.status} ${JSON.stringify(create503.json).slice(0, 160)}`);
      const listRules = await req(rt, `${PP}/rules`);
      check('spawn/rules-list-200', 'HTTP rules list → 200（keychain 缺省不拦 list；空表）',
        listRules.status === 200 && listRules.json?.count === 0, `${listRules.status} count=${listRules.json?.count}`);
      const listPending = await req(rt, `${PP}/pending`);
      check('spawn/pending-list', 'HTTP pending list → 200 + keychain:unavailable 具名',
        listPending.status === 200 && listPending.json?.keychain === 'unavailable', `${listPending.status} ${JSON.stringify(listPending.json)}`);
      const pending503 = await req(rt, `${PP}/pending`, { method: 'POST', body: { prompt: PROMPT, scope: 'chat', preflightId: pf.json?.preflightId } });
      check('spawn/pending-503', 'HTTP pending 密文投递（keychain 缺省）→ 503 具名',
        pending503.status === 503 && /host\.keychain/.test(String(pending503.json?.message)), `${pending503.status} ${JSON.stringify(pending503.json).slice(0, 160)}`);
    }
  } finally {
    cleanupRt(rt);
  }
}

process.exit(finish('probe-b4b-privacy-vault'));
