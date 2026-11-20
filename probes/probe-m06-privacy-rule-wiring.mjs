#!/usr/bin/env node
/**
 * probe-m06-privacy-rule-wiring — 批1-04（#12）M06 review:decision 规则沉淀
 * 回接 + M06 token 词表 ↔ M07 15 类 entity_type 双向映射落地门。
 * （模块 = runtime/src/modules/redaction-anonymizer.ts #75 decision +
 * runtime/src/modules/privacy-vault.ts appendReviewRule +
 * runtime/src/contract/redaction-vocabulary.ts 词表映射。）
 *
 * 断言：
 *   R. mount        core 99 + C2 2 + audit 3 + redaction 17 + privacy 16 = 137
 *                   （表形逐位归 probe-b4b 权威；此处 count + first99 sha I-1）；
 *   V. vocab        词表双向映射：contract 与 privacy-vault 的 15 类逐位对账；
 *                   TOKEN_PREFIXES 键集对账引擎 TOKEN_PATTERN（产物文本逐前缀
 *                   包含）；双向映射全表逐位断言（null = 具名不映射不硬凑）；
 *   W. wiring       三作用域回接：global（EMAIL_1→email 行 + #87 面可见 +
 *                   valuePreview 掩面）/ context（PHONE_1→mobile 行 +
 *                   privacy-standalone 上下文幂等建立）/ source（P-n1→
 *                   person_name 行落 privacy_rule.source_id；#87 面按原版口径
 *                   不投影 source 行——具名不冒充）；幂等（同 scope 值再沉淀
 *                   → deduped:true + version 不 bump）；高风险七类禁白名单
 *                   （ID_1→id_card → 400 具名，#88 同口径）；词表无对应
 *                   （DATE_1 → 400 具名不硬凑）；DB 直查三行（scope/
 *                   source_id/context_id/entity_type/kind）；审计
 *                   privacy.rule.review_sink 在案且 payload 无 token 明文；
 *   N. nosink       sink 未接线（宿主装配缺失）→ decision scope=global 具名
 *                   503 capability_unavailable（fail-closed，不静默丢弃）；
 *   O. occurrence   scope=occurrence 全功能零回归：ok、响应无 privacyRuleId、
 *                   privacy_rule 行数不变（不落规则）。
 *
 * 用法：node probes/probe-m06-privacy-rule-wiring.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const BASELINE_SHA256 = '72c5aea035661b0c51c9b0c90c73197318747851025f52aa360222be282f4182';
const BASELINE_LINES = [
  'GET /v1/runtime/info', 'GET /v1/threads', 'POST /v1/threads', 'GET /v1/threads/:id', 'PATCH /v1/threads/:id',
  'DELETE /v1/threads/:id', 'POST /v1/threads/:id/turns', 'GET /v1/threads/:id/turns/:turnId',
  'POST /v1/threads/:id/turns/:turnId/interrupt', 'POST /v1/threads/:id/turns/:turnId/steer', 'GET /v1/usage',
  'POST /v1/threads/:id/fork', 'GET /v1/threads/:id/goal', 'POST /v1/threads/:id/goal',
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
if (BASELINE_LINES.length !== 98) { console.error('FATAL: baseline must be 98'); process.exit(1); }
const shaOf = (ls) => createHash('sha256').update(ls.join('\n'), 'utf8').digest('hex');

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');
const P = '/v1/juscite.redaction.anonymizer';
const PP = '/v1/juscite.privacy.vault';

console.log('== 0) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-m06w-${process.pid}`);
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
  process.exit(finish('probe-m06-privacy-rule-wiring'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { AUDIT_MODULE_NAME, mountAuditLedgerModule } = await imp('modules/audit-ledger.js');
const { REDACTION_MODULE_NAME, mountRedactionAnonymizerModule } = await imp('modules/redaction-anonymizer.js');
const { PRIVACY_MODULE_NAME, mountPrivacyVaultModule, PRIVACY_RULE_TYPES: VAULT_RULE_TYPES } = await imp('modules/privacy-vault.js');
const {
  PRIVACY_RULE_TYPES, TOKEN_PREFIXES, RULE_TYPE_TO_TOKEN_PREFIX, TOKEN_PREFIX_TO_RULE_TYPE,
} = await imp('contract/redaction-vocabulary.js');

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-m06w-'));
const stubDir = mkdtempSync(join(tmpdir(), 'juscite-m06w-stub-'));
process.on('exit', () => { try { rmSync(dataDir, { recursive: true, force: true }); } catch {} try { rmSync(stubDir, { recursive: true, force: true }); } catch {} });

// 引擎桩：立即产出含 7 假名 token 的合成脱敏产物（P-n1/ORG_1/EMAIL_1/PHONE_1/
// DATE_1/LOC_1/ID_1——覆盖映射正向用例与两类具名拒绝样本）。合成材料零真实 PII。
const SANITIZED_LINES = [
  '委托代理合同（合成探针材料，全部为假名 token）',
  '委托人：P-n1',
  '受托机构：ORG_1',
  '联系邮箱：EMAIL_1',
  '联系电话：PHONE_1',
  '签署日期：DATE_1',
  '签署地点：LOC_1',
  '证件号：ID_1',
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
  ...Array.from({ length: 60 }, (_, i) => `证据清单第 ${i + 1} 项：合成内容填充行。`),
].join('\n'), 'utf8');

/** host.keychain 内存 stub（probe-b4b 同型）。 */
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
const auditAppend = (input) => auditMounted.store.append(input);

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
// R) mount：137 表形 + 前 98 sha（I-1；表形逐位归 probe-b4b 权威）
// ---------------------------------------------------------------------------
console.log('== R) mount + wiring (two-way injection, http-server 同款) ==');
const redactionMounted = mountRedactionAnonymizerModule(router, {
  dbPath: join(dataDir, 'modules', `${REDACTION_MODULE_NAME}.db`),
  vaultDir: join(dataDir, 'modules', 'juscite.vault'),
  packageRoot: FAKE_ROOT,
  pythonLauncher: `${process.execPath} ${STUB_FAST}`,
  controlledRoot: join(dataDir, 'modules', REDACTION_MODULE_NAME),
  auditAppend,
});
const priv = mountPrivacyVaultModule(router, {
  dbPath: join(dataDir, 'modules', `${PRIVACY_MODULE_NAME}.db`),
  vaultDir: join(dataDir, 'modules', 'juscite.vault'),
  packageRoot: FAKE_ROOT,
  pythonLauncher: `${process.execPath} ${STUB_FAST}`,
  auditAppend,
});
priv.setKeychain(makeKeychain());
// 两段式回接两件（http-server 同款）：源状态只读投影 + 规则沉淀写入器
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
redactionMounted.setReviewRuleSink((input) => priv.appendReviewRule(input));
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  // 批6-04（issue #18）：core 99→98 重锚；136→137 修正=批5-02 audit export 1 条
  // 模块段内追加（本探针未随批5-02 同步的存量漂移，同批对齐）
  check('mount/count', '路由表 == 137（core 98 + C2 2 + audit 4【含批5-02 export】+ redaction 17 + privacy 16；零新增路由）', lines.length === 137, `len=${lines.length}`);
  check('mount/first99-sha', '前 98 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 98)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 98))}`);
}

// ---------------------------------------------------------------------------
// V) 词表双向映射断言（contract 单一定义源 + 引擎词表覆盖对账）
// ---------------------------------------------------------------------------
console.log('== V) vocabulary: contract <-> vault <-> engine TOKEN_PATTERN ==');
{
  const RULE_EXPECT = {
    person_name: 'P', organization: 'ORG', case_number: 'ID', id_card: 'ID',
    mobile: 'PHONE', landline: 'PHONE', bank_card: 'ID', email: 'EMAIL',
    address: 'LOC', passport: 'ID', credit_code: 'ID', vehicle_plate: 'ID',
    secret: null, face: null, seal: null,
  };
  const PREFIX_EXPECT = {
    P: 'person_name', ORG: 'organization', LOC: 'address', ROLE: null, PROJ: null,
    DATE: null, ID: 'id_card', X: null, EMAIL: 'email', URL: null, HANDLE: null,
    PHONE: 'mobile', CONTACT: null, R: null,
  };
  check('vocab/types-align', 'contract PRIVACY_RULE_TYPES（15 类单一定义源）与 privacy-vault re-export 逐位对账',
    JSON.stringify(PRIVACY_RULE_TYPES) === JSON.stringify(VAULT_RULE_TYPES) && PRIVACY_RULE_TYPES.length === 15,
    `contract=${JSON.stringify(PRIVACY_RULE_TYPES)} vault=${JSON.stringify(VAULT_RULE_TYPES)}`);
  const fwdOk = PRIVACY_RULE_TYPES.every((t) => RULE_TYPE_TO_TOKEN_PREFIX[t] === RULE_EXPECT[t]);
  check('vocab/forward-table', 'M07 15 类 → M06 token 前缀全表逐位（secret/face/seal = null 具名不映射）',
    fwdOk, JSON.stringify(RULE_TYPE_TO_TOKEN_PREFIX));
  const revOk = TOKEN_PREFIXES.every((p) => TOKEN_PREFIX_TO_RULE_TYPE[p] === PREFIX_EXPECT[p]);
  check('vocab/reverse-table', 'M06 token 前缀 → M07 15 类全表逐位（ROLE/PROJ/DATE/X/URL/HANDLE/CONTACT/R = null 不硬凑）',
    revOk, JSON.stringify(TOKEN_PREFIX_TO_RULE_TYPE));
  // 引擎词表覆盖：fresh 产物 redaction-anonymizer.js 的 TOKEN_PATTERN 逐前缀包含
  const builtMod = readFileSync(join(BUILD, 'modules', 'redaction-anonymizer.js'), 'utf8');
  const m = builtMod.match(/const TOKEN_PATTERN = \/(.+?)\/g;/);
  const patternSrc = m?.[1] ?? '';
  const covered = TOKEN_PREFIXES.filter((p) => p === 'P'
    ? patternSrc.includes('P-n?\\d+')
    : patternSrc.includes(`${p}_\\d+`));
  check('vocab/engine-cover', 'TOKEN_PREFIXES 键集对账引擎 TOKEN_PATTERN（14 前缀逐个在引擎词表有分支）',
    !!patternSrc && covered.length === TOKEN_PREFIXES.length,
    `missing=${JSON.stringify(TOKEN_PREFIXES.filter((p) => !covered.includes(p)))} pattern=${patternSrc.slice(0, 120)}`);
}

// ---------------------------------------------------------------------------
// W) 三作用域回接全链（global / context / source + 幂等 + 两类具名拒绝）
// ---------------------------------------------------------------------------
console.log('== W) decision sink: global / context / source ==');
let SRC = null;
let JOB = null;
{
  const pick = await call('POST', `${P}/sources`, { paths: [SOURCE_FILE] });
  SRC = pick?.sources?.[0];
  check('w/pick', '源登记（合成材料）', pick?.count === 1 && !!SRC?.id, JSON.stringify(pick).slice(0, 160));
  const started = await call('POST', `${P}/sources/${SRC.id}/jobs`, { treatment: 'blockmask' });
  JOB = started?.job?.id;
  const jobRow = await waitFor(async () => {
    const j = await call('GET', `${P}/jobs/${JOB}`);
    return j?.status === 'needs_review' ? j : null;
  }, 8000);
  check('w/needs-review', '任务收敛 needs_review（桩产物 7 token 候选）', !!jobRow, JSON.stringify(jobRow).slice(0, 160));

  // global：EMAIL_1 → email（15 类白名单内）→ privacy_rule 落行 + #87 面可见
  const dGlobal = await call('POST', `${P}/jobs/${JOB}/review/decision`, {
    candidateId: 'EMAIL_1', action: 'delete_false_positive', reason: 'not_sensitive', ruleScope: 'global',
  });
  check('w/global-ok', 'scope=global（EMAIL_1）→ ok + privacyRuleId + deduped:false',
    dGlobal?.ok === true && typeof dGlobal?.privacyRuleId === 'string' && dGlobal?.deduped === false, JSON.stringify(dGlobal));
  const rules = await call('GET', `${PP}/rules`);
  const gRow = (rules?.rules ?? []).find((r) => r.id === dGlobal?.privacyRuleId);
  check('w/global-row', 'global 行在案（scope=global / kind=whitelist / entityType=email / valuePreview 掩面 EMAIL_1）',
    !!gRow && gRow.scope === 'global' && gRow.kind === 'whitelist' && gRow.entityType === 'email'
      && gRow.valuePreview === preview('EMAIL_1') && gRow.contextId === null,
    JSON.stringify(gRow));

  // context：PHONE_1 → mobile；源无 case/document → privacy-standalone-{SRC.id} 幂等建立
  const dCtx = await call('POST', `${P}/jobs/${JOB}/review/decision`, {
    candidateId: 'PHONE_1', action: 'delete_false_positive', reason: 'duplicate', ruleScope: 'context',
  });
  check('w/context-ok', 'scope=context（PHONE_1）→ ok + privacyRuleId', dCtx?.ok === true && typeof dCtx?.privacyRuleId === 'string', JSON.stringify(dCtx));
  const rules2 = await call('GET', `${PP}/rules`);
  const cRow = (rules2?.rules ?? []).find((r) => r.id === dCtx?.privacyRuleId);
  check('w/context-row', 'context 行在案（scope=context / entityType=mobile / contextId=privacy-standalone-{源}）',
    !!cRow && cRow.scope === 'context' && cRow.entityType === 'mobile' && cRow.contextId === `privacy-standalone-${SRC.id}`,
    JSON.stringify(cRow));

  // source：P-n1 → person_name；落 privacy_rule.source_id；#87 面按原版口径不投影 source 行
  const dSrc = await call('POST', `${P}/jobs/${JOB}/review/decision`, {
    candidateId: 'P-n1', action: 'delete_false_positive', reason: 'wrong_type', ruleScope: 'source',
  });
  check('w/source-ok', 'scope=source（P-n1）→ ok + privacyRuleId', dSrc?.ok === true && typeof dSrc?.privacyRuleId === 'string', JSON.stringify(dSrc));
  const rules3 = await call('GET', `${PP}/rules`);
  const srcRow87 = (rules3?.rules ?? []).find((r) => r.id === dSrc?.privacyRuleId);
  check('w/source-not-in-list', 'source 行 #87 面不投影（原版 list 口径 WHERE scope IN (global,context)；具名不冒充，DB 直查见下行）',
    srcRow87 === undefined, JSON.stringify({ foundInList: srcRow87 ?? null }));

  // 幂等：同 scope+同值再沉淀 → deduped:true（OR IGNORE；不 409 不重复落行）
  const dAgain = await call('POST', `${P}/jobs/${JOB}/review/decision`, {
    candidateId: 'PHONE_1', action: 'delete_false_positive', reason: 'duplicate', ruleScope: 'context',
  });
  check('w/dedup', '同 (context, mobile, PHONE_1) 再沉淀 → ok + deduped:true（幂等，非 409）',
    dAgain?.ok === true && dAgain?.deduped === true && dAgain?.privacyRuleId === dCtx?.privacyRuleId, JSON.stringify(dAgain));
  const rules4 = await call('GET', `${PP}/rules`);
  const cRow2 = (rules4?.rules ?? []).find((r) => r.id === dCtx?.privacyRuleId);
  check('w/dedup-no-bump', '幂等命中不 bump version（version 保持首插值）',
    !!cRow2 && cRow2.version === cRow?.version, JSON.stringify({ v1: cRow?.version, v2: cRow2?.version }));

  // 高风险七类禁白名单（ID_1 → id_card；#88 同口径 fail-closed）
  const dHighRisk = await call('POST', `${P}/jobs/${JOB}/review/decision`, {
    candidateId: 'ID_1', action: 'delete_false_positive', reason: 'not_sensitive', ruleScope: 'global',
  });
  check('w/highrisk-named', '高风险类（ID_1→id_card）禁入白名单 → 400 具名（该候选请用 occurrence）',
    dHighRisk?.code === 'validation_error' && dHighRisk?.status === 400 && /高风险类型不能加入白名单/.test(String(dHighRisk?.message)),
    JSON.stringify(dHighRisk));

  // 词表无对应（DATE_1 → DATE 前缀无 15 类映射）→ 400 具名不硬凑
  const dNoMap = await call('POST', `${P}/jobs/${JOB}/review/decision`, {
    candidateId: 'DATE_1', action: 'delete_false_positive', reason: 'not_sensitive', ruleScope: 'global',
  });
  check('w/nomap-named', '词表无对应（DATE_1）→ 400 具名（该候选仅可用 occurrence；不硬凑）',
    dNoMap?.code === 'validation_error' && dNoMap?.status === 400 && /无对应/.test(String(dNoMap?.message)),
    JSON.stringify(dNoMap));

  // DB 直查：privacy_rule 三行（global/context/source 各一；source 行落 source_id 列）
  const require = createRequire(join(RT, 'package.json'));
  const Database = require('better-sqlite3');
  const db = new Database(join(dataDir, 'modules', `${PRIVACY_MODULE_NAME}.db`), { readonly: true, fileMustExist: true });
  try {
    const rows = db.prepare('SELECT id, context_id, source_id, scope, kind, entity_type, treatment, enabled FROM privacy_rule ORDER BY scope').all();
    check('w/db-three-rows', 'DB 直查 privacy_rule == 3 行（global/context/source 各一）', rows.length === 3, JSON.stringify(rows));
    const g = rows.find((r) => r.scope === 'global');
    const c = rows.find((r) => r.scope === 'context');
    const s = rows.find((r) => r.scope === 'source');
    check('w/db-row-shapes', '三行形状：global(context_id=null)/context(privacy-standalone-{源})/source(source_id={源}, context_id=null)；kind 均 whitelist；treatment 均 pseudonym',
      !!g && g.context_id === null && g.source_id === null && g.entity_type === 'email'
        && !!c && c.context_id === `privacy-standalone-${SRC.id}` && c.source_id === null && c.entity_type === 'mobile'
        && !!s && s.source_id === SRC.id && s.context_id === null && s.entity_type === 'person_name'
        && [g, c, s].every((r) => r.kind === 'whitelist' && r.treatment === 'pseudonym' && r.enabled === 1),
      JSON.stringify(rows));
    // 审计：privacy.rule.review_sink 在案 + payload 无 token 明文（对齐 #88 审计口径只带 valueHash）
    const auditEntries = auditMounted.store.list({ limit: 500 });
    const sinkEntries = auditEntries.filter((e) => e.kind === 'privacy.rule.review_sink');
    const sinkPayloads = sinkEntries.map((e) => JSON.stringify(e.payload ?? {}));
    const leaked = sinkPayloads.filter((p) => p.includes('EMAIL_1') || p.includes('PHONE_1') || p.includes('P-n1'));
    check('w/audit-sink', '回接审计 privacy.rule.review_sink 在案且 payload 无 token 明文（只带 scope/sourceId/entityType/valueHash）',
      sinkEntries.length >= 4 && leaked.length === 0, `entries=${sinkEntries.length} leaked=${JSON.stringify(leaked)}`);
  } finally {
    db.close();
  }
}

// ---------------------------------------------------------------------------
// N) nosink：宿主装配缺失 → decision scope=global 具名 503（独立 Router）
// ---------------------------------------------------------------------------
console.log('== N) unwired sink fail-closed (503) ==');
{
  const router2 = new Router();
  for (const line of BASELINE_LINES) {
    const sp = line.indexOf(' ');
    router2.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
  }
  const dataDir2 = mkdtempSync(join(tmpdir(), 'juscite-m06w-nosink-'));
  process.on('exit', () => { try { rmSync(dataDir2, { recursive: true, force: true }); } catch {} });
  mountHostCapabilitiesModule(router2, {
    store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
    bus: { emit: () => ({ seq: 0 }) },
  });
  mountAuditLedgerModule(router2, { dbPath: join(dataDir2, 'modules', `${AUDIT_MODULE_NAME}.db`) });
  mountRedactionAnonymizerModule(router2, {
    dbPath: join(dataDir2, 'modules', `${REDACTION_MODULE_NAME}.db`),
    vaultDir: join(dataDir2, 'modules', 'juscite.vault'),
    packageRoot: FAKE_ROOT,
    pythonLauncher: `${process.execPath} ${STUB_FAST}`,
    controlledRoot: join(dataDir2, 'modules', REDACTION_MODULE_NAME),
    auditAppend,
  });
  const call2 = async (method, path, body) => {
    const resolved = router2.resolve(method, path.split('?')[0]);
    if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
    try {
      return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
    } catch (err) {
      return { thrown: true, code: err?.code, status: err?.status, message: err?.message };
    }
  };
  const pick2 = await call2('POST', `${P}/sources`, { paths: [SOURCE_FILE] });
  const started2 = await call2('POST', `${P}/sources/${pick2?.sources?.[0]?.id}/jobs`, {});
  const jobRow2 = await waitFor(async () => {
    const j = await call2('GET', `${P}/jobs/${started2?.job?.id}`);
    return j?.status === 'needs_review' ? j : null;
  }, 8000);
  const dOff = await call2('POST', `${P}/jobs/${started2?.job?.id}/review/decision`, {
    candidateId: 'EMAIL_1', action: 'delete_false_positive', reason: 'not_sensitive', ruleScope: 'global',
  });
  check('nosink/503-named', 'sink 未接线 → decision scope=global 具名 503 capability_unavailable（fail-closed，不静默丢弃）',
    !!jobRow2 && dOff?.code === 'capability_unavailable' && dOff?.status === 503 && /sink not wired/.test(String(dOff?.message)),
    JSON.stringify(dOff));
  const dOcc = await call2('POST', `${P}/jobs/${started2?.job?.id}/review/decision`, {
    candidateId: 'EMAIL_1', action: 'delete_false_positive', reason: 'not_sensitive', ruleScope: 'occurrence',
  });
  check('nosink/occurrence-intact', '未接线机器上 occurrence 全功能零回归（ok + 无 privacyRuleId）',
    dOcc?.ok === true && !('privacyRuleId' in dOcc), JSON.stringify(dOcc));
}

// ---------------------------------------------------------------------------
// O) occurrence 零回归（主接线机器：不落 privacy_rule）
// ---------------------------------------------------------------------------
console.log('== O) occurrence regression (wired host) ==');
{
  const before = await call('GET', `${PP}/rules`);
  const dOcc = await call('POST', `${P}/jobs/${JOB}/review/decision`, {
    candidateId: 'LOC_1', action: 'delete_false_positive', reason: 'bad_geometry', ruleScope: 'occurrence',
  });
  check('occurrence/ok-no-rule', 'scope=occurrence → ok + 响应无 privacyRuleId（不回接）',
    dOcc?.ok === true && !('privacyRuleId' in dOcc), JSON.stringify(dOcc));
  const after = await call('GET', `${PP}/rules`);
  check('occurrence/no-new-rule', 'occurrence 决定不落 privacy_rule（#87 面行数不变）',
    after?.count === before?.count, `before=${before?.count} after=${after?.count}`);
}

process.exit(finish('probe-m06-privacy-rule-wiring'));
