#!/usr/bin/env node
/**
 * probe-b502-harness-absorb — 批5-02（issue #9）harness 吸收终局专项探针。
 *
 * 被测面（HEAD 临时 tsc 构建，量测对象永远是 HEAD；全部合成材料）：
 *   A 审计同事务 fail-fast + export 镜像（audit-ledger W1 + tasks 审计 W1）：
 *     append 显式事务（落链原子）/auditAppend 落链失败 fail-fast 上抛（绝不
 *     静默）/【日程待办域搬迁 2026-11-25 改锚：tasks 半改驱动 butler 插件
 *     tasks.js 承接面模块核——缺位注入 503 面在承接面为结构保证不可复现（sink
 *     =同库 audit_events 挂载即在场；改锚记账不冒充等价），fail-fast 上抛与
 *     业务行原序保持两面照钉】/GET /export 全链 verify+head+markdown 逐环
 *     /库行篡改 → verify brokenAt 具名到行 + export 503 fail-closed 拒导出；
 *   B CAS 内容寻址（runtime/store/cas.ts，harness cas_store.py 86 行逻辑转写）：
 *     put→readOnce 往返等值/重复 put 幂等验哈返回/落盘字节篡改 → readOnce+
 *     verify 具名 corrupt/missing 具名/非法地址具名/全库 audit 汇总；
 *   C 案件准入 manifest（cases-registry W5 子资源 + 准入门）：闭字段校验负向
 *     矩阵/manifest_hash 自密封（GET 读回重算）/hash 篡改具名败露/complete 带
 *     materialsManifestRef 准入门（在案+绑定+自密封三态；缺省放行零破坏）；
 *   D 文书交付深检七项（documents-shelf W7 + runtime/scripts/docx_deep_check.py
 *     经 python-subprocess 通道）：合成 docx 变体逐项触发（占位符/禁值/批注/
 *     修订/隐藏残留/DTD）/干净件放行/rename 前后各检一次（staging 检→改名→
 *     delivered 再检，双检 sha256 一致）/交付字节落 CAS 存证/重名 409/非 docx
 *     400/路径逃逸 400/单检模式。
 *
 * 运行：node probes/probe-b502-harness-absorb.mjs   （全绿 exit 0；破线 exit 1）
 * 合成材料纪律：全部 docx/文本为探针临时目录合成件，不触网、不读 runtime/.env。
 * python 通道 = py -3（纯标准库 zipfile/ElementTree，无第三方依赖）。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');
const DEEP_CHECK_SCRIPT = join(RT, 'scripts', 'docx_deep_check.py');
// better-sqlite3 解析锚在 runtime 的依赖树（probes/ 无 node_modules）。
const Database = createRequire(join(RT, 'package.json'))('better-sqlite3');

console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-b502-${process.pid}`);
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
  process.exit(finish('probe-b502-harness-absorb'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountAuditLedgerModule } = await imp('modules/audit-ledger.js');
// 【日程待办域搬迁（2026-11-25）：tasks-board 过渡件退役——A 段 tasks 半改驱动
// butler DSH 插件 tasks.js 承接面模块核（plugins/dsh-engine/butler/tasks.js；
// 零外部包依赖=免 staging 直取，docs shelf 先例同款）。审计 sink 预条件语义
// 改锚记账：runtime 形态「auditAppend 缺位=写前 503」在承接面为结构保证（sink
// =同一库句柄 audit_events，挂载即在场，缺位态不可复现；挂载 fail-closed 兑现
// PIT #63 前置）——落链异常 fail-fast 上抛与业务行原序保持两面照钉。】
const { createTasksBoardService, openTasksBoardDatabase } = await import(pathToFileURL(join(REPO_ROOT, 'plugins', 'dsh-engine', 'butler', 'tasks.js')).href);
// 【#124 批1b 起：cases 过渡件已退役——C 段改驱动 cases DSH 插件 registry 面
// （staged 拷贝+junction 后 import；NamedApiError 与原 RuntimeApiError 同语义：
// code/status/message 逐位同文案）。】
const { mkdtempSync: mkdTmp, cpSync: cpSyncFn, mkdirSync: mkDirFn, symlinkSync: symLnFn } = await import('node:fs');
const { tmpdir: osTmp } = await import('node:os');
const PLUGIN_DIR = join(REPO_ROOT, 'plugins', 'dsh-engine', 'cases');
const PLUGIN_STAGE = mkdTmp(join(osTmp(), 'juscite-b502-plugin-'));
cpSyncFn(PLUGIN_DIR, join(PLUGIN_STAGE, 'pkg'), { recursive: true });
mkDirFn(join(PLUGIN_STAGE, 'pkg', 'node_modules', '@deepseek-ai'), { recursive: true });
for (const shim of ['dsh-tools', 'schemastery', 'dsh-user-questions']) {
  symLnFn(join(REPO_ROOT, 'runtime', 'dsh-shims', '@deepseek-ai', shim), join(PLUGIN_STAGE, 'pkg', 'node_modules', '@deepseek-ai', shim), 'junction');
}
const { CasesRegistryStore, NamedApiError } = await import(pathToFileURL(join(PLUGIN_STAGE, 'pkg', 'registry.js')).href);
// 文书域搬迁（2026-11-25）：documents 模块退役，交付深检承接面 = docs DSH 插件
// shelf 服务（plugins/dsh-engine/docs/shelf.js；零外部包依赖=免 staging 直取）。
// NamedApiError（shelf 面）与原 RuntimeApiError 同语义（code/status/message）。
const { createShelfService, NamedApiError: ShelfNamedApiError } = await import(pathToFileURL(join(REPO_ROOT, 'plugins', 'dsh-engine', 'docs', 'shelf.js')).href);
const { CasStore, CasError } = await imp('store/cas.js');
const { RuntimeApiError } = await imp('contract/types.js');

const TMP = mkdtempSync(join(tmpdir(), 'b502-probe-'));
const call = (router, method, path, body) => {
  const resolved = router.resolve(method, path);
  if (!resolved || resolved === 'method_mismatch') return { __unresolved: true };
  const params = resolved.params ?? {};
  return resolved.handler({}, { params, query: new URLSearchParams() }, body, {});
};

// ---------------------------------------------------------------------------
// A 段：审计同事务 fail-fast + export 镜像（W1）
// ---------------------------------------------------------------------------
console.log('== A) audit same-transaction fail-fast + export mirror ==');
{
  // A 段 tasks 半（日程待办域搬迁 2026-11-25 起）= butler 插件 tasks.js 承接面
  // 模块核直驱（零外部包依赖免 staging）；M19 export 镜像半 = audit-ledger
  // 既有模块（入口改 store.append 直落，语义面不变）。
  const dbT = join(TMP, 'tasks-a.db');
  const boom = new Error('audit sink exploded');
  let boomCalls = 0;
  const dbBoom = openTasksBoardDatabase(dbT);
  const svcBoom = createTasksBoardService(dbBoom, {
    auditAppend: (input) => { boomCalls += 1; throw boom; },
  });

  // A1 缺位态 = 结构保证（改锚记账）：runtime 形态「auditAppend 缺位=写前 503」
  // 在承接面不可复现——审计 sink=同一库句柄 audit_events（挂载即在场，模块核
  // svc.audit 直落本库；路由层写序=业务写→svc.audit）；缺省装配（无合成注入）
  // 审计行即落本库（sink 恒在=缺位态结构性排除）。
  {
    const dbDef = openTasksBoardDatabase(join(TMP, 'tasks-def.db'));
    const svcDef = createTasksBoardService(dbDef);
    const createdDef = svcDef.create({ title: '缺位态对照（缺位态已结构性排除）' });
    svcDef.audit('task.add', createdDef.id, { title: createdDef.title, caseId: null });
    const audRows = dbDef.prepare('SELECT kind FROM audit_events').all();
    check('A1/audit-sink-structural',
      '缺位态结构性排除：缺省装配（sink=同库 audit_events 挂载即在场）业务写+svc.audit 即落 task.add 审计行（PIT #63 前置由挂载 fail-closed 兑现；改锚记账不冒充 503 面等价）',
      !!createdDef?.id && audRows.some((r) => r.kind === 'task.add'),
      JSON.stringify({ id: createdDef?.id, auditKinds: audRows.map((r) => r.kind) }));
    dbDef.close();
  }

  // A2 落链失败 fail-fast：审计 append 抛错 → 写请求异常上抛（不静默吞）；
  // 业务行原序保持先落（runtime 跨账非原子边界声明随迁——批5-02 W1 边界注释
  // 原文；同文件后语义更强但契约不额外主张；路由层写序=业务写→svc.audit，
  // 审计抛错时业务行已提交=500 具名暴露）
  let fastFailErr = null;
  let rowCountAfter = -1;
  try {
    const t = svcBoom.create({ title: '审计爆炸线' });
    svcBoom.audit('task.add', t.id, { title: t.title, caseId: null });
  } catch (err) {
    fastFailErr = err;
  }
  rowCountAfter = dbBoom.prepare('SELECT COUNT(*) AS n FROM tasks').get().n;
  dbBoom.close();
  check('A2/audit-fail-fast-throws',
    '审计落链抛错 → 写请求同抛（fail-fast 生效，audit sink 异常原样暴露非静默）',
    fastFailErr === boom && boomCalls === 1,
    `err=${fastFailErr?.message} boomCalls=${boomCalls}`);
  check('A2b/business-row-order',
    '业务行原序保持先落（runtime 跨账非原子边界声明随迁；同文件后语义更强但契约不额外主张）',
    rowCountAfter === 1, String(rowCountAfter));

  // A3 append 显式事务 + 正常落链（M19 链语义面：audit-ledger 既有模块直落）
  const routerOk = new Router();
  const auditOk = mountAuditLedgerModule(routerOk, { dbPath: join(TMP, 'audit-ok.db') });
  const appended = auditOk.store.append({ kind: 'task.add', subject: 'probe-b502', payload: { title: '正常线' } });
  const entries = auditOk.store.list();
  check('A3/append-tx-records',
    '正常注入：审计 append 显式事务落链（task.add kind 在链上，append 返回带 prevHash/hash）',
    appended?.id && entries.length === 1 && entries[0].kind === 'task.add' && /^[0-9a-f]{64}$/.test(entries[0].hash) && /^[0-9a-f]{64}$/.test(entries[0].prevHash),
    JSON.stringify(entries[0] ?? null));

  // A4 GET /export：verify 全链 + head + markdown 逐环
  const exported = call(routerOk, 'GET', '/v1/juscite.audit.ledger/export');
  const tail = auditOk.store.list()[0];
  const md = String(exported?.markdown ?? '');
  check('A4/export-head-markdown',
    'export 返回 {ok,count,head,markdown}：head == 末环 hash，markdown 逐环含 previous/sha256/payload',
    exported?.ok === true && exported.count === 1 && exported.head === tail.hash
      && md.includes(`## ${tail.id}`) && md.includes(tail.prevHash) && md.includes(tail.hash) && md.includes('task.add'),
    `head=${exported?.head} tail=${tail.hash} mdLen=${md.length}`);

  // A5 库行篡改 → verify brokenAt 具名到行 + export 503 fail-closed 拒导出
  const tamperDb = new Database(join(TMP, 'audit-ok.db'));
  tamperDb.prepare("UPDATE audit_events SET payload = '{\"kind\":\"task.add\",\"forged\":true}' WHERE id = 1").run();
  tamperDb.close();
  const verdict = auditOk.store.verify();
  let exportErr = null;
  try {
    call(routerOk, 'GET', '/v1/juscite.audit.ledger/export');
  } catch (err) {
    exportErr = err;
  }
  check('A5/tamper-verify-export-closed',
    '库行篡改 → verify {ok:false,brokenAt:1} 具名到行；export 503 internal_error 具名拒导出（保留现场不静默覆盖）',
    verdict.ok === false && verdict.brokenAt === 1
      && exportErr instanceof RuntimeApiError && exportErr.status === 503 && exportErr.message.includes('audit_chain_broken'),
    `verify=${JSON.stringify(verdict)} exportErr=${exportErr?.message ?? 'none'}`);
}

// ---------------------------------------------------------------------------
// B 段：CAS 内容寻址（W2）
// ---------------------------------------------------------------------------
console.log('== B) CAS store ==');
{
  const cas = new CasStore(join(TMP, 'cas-root'));
  const payload = Buffer.from('批5-02 合成材料：CAS 往返字节', 'utf8');
  const put1 = cas.putBytes(payload);
  check('B1/put-ref-shape',
    'putBytes 返回 {sha256,bytes,path,ref=cas://} 且分桶落盘 root/sha256/<2hex>/<64hex>',
    /^[0-9a-f]{64}$/.test(put1.sha256) && put1.ref === `cas://${put1.sha256}` && put1.path.includes(join('sha256', put1.sha256.slice(0, 2))) && existsSync(put1.path),
    JSON.stringify({ sha256: put1.sha256, ref: put1.ref }));

  const back = cas.readOnce(put1.sha256);
  check('B2/read-once-roundtrip',
    'readOnce 读回即验哈且字节等值（read-once 语义）',
    back.equals(payload), `len=${back.length}`);

  const put2 = cas.putBytes(payload);
  check('B3/put-idempotent',
    '同内容重复 put 幂等（同地址验哈返回，不重写）',
    put2.sha256 === put1.sha256 && put2.path === put1.path,
    JSON.stringify({ same: put2.sha256 === put1.sha256 }));

  // 篡改落盘字节 → readOnce/verify 具名 corrupt
  writeFileSync(put1.path, Buffer.from('被调包的字节', 'utf8'));
  let corruptErr = null;
  let verifyErr = null;
  try { cas.readOnce(put1.sha256); } catch (err) { corruptErr = err; }
  try { cas.verify(put1.sha256); } catch (err) { verifyErr = err; }
  check('B4/corrupt-named',
    '落盘字节篡改 → readOnce/verify 均抛 CasError cas_artifact_corrupt 具名',
    corruptErr instanceof CasError && corruptErr.code === 'cas_artifact_corrupt'
      && verifyErr instanceof CasError && verifyErr.code === 'cas_artifact_corrupt',
    `${corruptErr?.code} / ${verifyErr?.code}`);

  let missingErr = null;
  try { cas.readOnce('f'.repeat(64)); } catch (err) { missingErr = err; }
  check('B5/missing-named',
    '读不存在地址 → CasError cas_artifact_missing 具名',
    missingErr instanceof CasError && missingErr.code === 'cas_artifact_missing', String(missingErr?.code));

  let badAddrErr = null;
  try { cas.pathFor('ZZNOTHEX'); } catch (err) { badAddrErr = err; }
  check('B6/bad-address-named',
    '非法地址（非 64 hex）→ CasError cas_sha256_invalid 具名',
    badAddrErr instanceof CasError && badAddrErr.code === 'cas_sha256_invalid', String(badAddrErr?.code));

  const auditReport = cas.audit();
  check('B7/audit-summary',
    '全库 audit：坏件进 errors 具名（checked=1，ok=false），不抛',
    auditReport.checked === 1 && auditReport.ok === false && auditReport.errors.some((e) => e.includes('cas_artifact_corrupt')),
    JSON.stringify(auditReport));
}

// ---------------------------------------------------------------------------
// C 段：案件准入 manifest（W5）
// ---------------------------------------------------------------------------
console.log('== C) case material manifest + admission gate ==');
{
  const cases = new CasesRegistryStore(join(TMP, 'cases-c.db'));
  const sha = (s) => createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex');
  const created = cases.create({ title: '批5-02 合成案' });
  const caseId = created.id;
  const otherCase = cases.create({ title: '另案' });
  const stage = cases.addStage({ caseId, name: '立案' });
  const stageId = stage.id;

  const sources = [
    { name: '起诉状.pdf', sha256: sha('起诉状字节'), pages: 3, mediaType: 'application/pdf' },
    { name: '证据清单.docx', sha256: sha('证据清单字节'), pages: 2, mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  ];
  const badMatrix = [
    ['extra-field', [{ ...sources[0], note: '越界键' }], 'fields not closed'],
    ['bad-sha256', [{ ...sources[0], sha256: 'ZZ' }], '64 lowercase hex'],
    ['zero-pages', [{ ...sources[0], pages: 0 }], 'positive integer'],
    ['empty-sources', [], 'non-empty sources array'],
    ['non-object-source', ['pdf'], 'must be an object'],
  ];
  let badAllOk = true;
  const badDetails = [];
  for (const [tag, body, wantMsg] of badMatrix) {
    let err = null;
    try { cases.setManifest(caseId, body); } catch (e) { err = e; }
    const ok = err instanceof NamedApiError && err.code === 'validation_error' && err.status === 400 && err.message.includes(wantMsg);
    if (!ok) badDetails.push(`${tag}: ${err?.message ?? 'no-throw'}`);
    badAllOk = badAllOk && ok;
  }
  check('C1/manifest-closed-fields-negative',
    'manifest 闭字段校验负向矩阵 5 档（越界键/坏 sha256/零页/空数组/非对象项）全部 400 具名拒',
    badAllOk, badDetails.join(' | '));

  const put = cases.setManifest(caseId, sources);
  const manifestId = put?.manifestId;
  check('C2/manifest-id-hash-sealed',
    '建立在案 manifest：manifestId=materials-<24hex>，manifestHash 自密封在响应',
    typeof manifestId === 'string' && manifestId.startsWith('materials-') && manifestId.length === 'materials-'.length + 24
      && /^[0-9a-f]{64}$/.test(put?.manifestHash ?? ''),
    `id=${manifestId}`);

  const got = cases.getManifest(caseId);
  check('C3/manifest-get-reseal',
    'GET 读回：manifest_hash 重算比对通过（自密封成立），sources 闭集四键保序入账',
    got?.manifestId === manifestId && got.sources.length === 2 && got.manifestHash === put.manifestHash,
    JSON.stringify({ id: got?.manifestId, sources: got?.sources?.length }));

  let missingErr = null;
  try { cases.getManifest(otherCase.id); } catch (e) { missingErr = e; }
  check('C4/manifest-not-on-file-404',
    '无在案 manifest 的案件 GET → 404 具名 manifest not on file',
    missingErr instanceof NamedApiError && missingErr.code === 'not_found' && missingErr.status === 404,
    String(missingErr?.message));

  // 准入门：complete 带 materialsManifestRef —— 三态（放行/不在案/绑错案）
  cases.addStage({ caseId: otherCase.id, name: '另案阶段' });
  cases.verifyManifestRef(caseId, manifestId);
  const okComplete = cases.completeStage(stageId);
  let notOnFileErr = null;
  try {
    cases.verifyManifestRef(otherCase.id, 'materials-000000000000000000000000');
  } catch (e) { notOnFileErr = e; }
  let mismatchErr = null;
  cases.addStage({ caseId: otherCase.id, name: '待完阶段' });
  const stagesOther = cases.listStages(otherCase.id);
  const otherStageId = stagesOther.find((st) => st.status === 'open')?.id;
  try {
    cases.verifyManifestRef(otherCase.id, manifestId);
  } catch (e) { mismatchErr = e; }
  check('C5/admission-gate-three-states',
    '准入门三态：带在案 ref → complete 放行（status=done）；ref 不在案 → 400 具名 not on file；他案 ref → 400 具名 belongs to case',
    okComplete?.stage?.status === 'done'
      && notOnFileErr instanceof NamedApiError && notOnFileErr.status === 400 && notOnFileErr.message.includes('not on file')
      && mismatchErr instanceof NamedApiError && mismatchErr.status === 400 && mismatchErr.message.includes('belongs to case'),
    `ok=${okComplete?.stage?.status} notOnFile=${notOnFileErr?.message ?? 'none'} mismatch=${mismatchErr?.message ?? 'none'}`);

  // 缺省放行（harness reference is None → return；存量调用零破坏）
  const stage2 = cases.addStage({ caseId, name: '开庭' });
  const bareComplete = cases.completeStage(stage2.id);
  check('C6/admission-gate-default-pass',
    'complete 不带 materialsManifestRef（缺省）→ 放行（存量语义零破坏，harness 同款口径）',
    bareComplete?.stage?.status === 'done', `status=${bareComplete?.stage?.status}`);

  // hash 自密封篡改败露：手改行内 JSON → GET 具名 500
  cases.setManifest(caseId, sources);
  const tamperDb = new Database(join(TMP, 'cases-c.db'));
  tamperDb.prepare("UPDATE case_material_manifests SET manifest_json = replace(manifest_json, '起诉状.pdf', '被调包.pdf')").run();
  tamperDb.close();
  let resealErr = null;
  try { cases.getManifest(caseId); } catch (e) { resealErr = e; }
  check('C7/manifest-tamper-seal-broken',
    '手改行内 JSON → manifest_hash 重算不符 → 500 具名 manifest_hash_mismatch（fail-closed 保留现场）',
    resealErr instanceof NamedApiError && resealErr.status === 500 && resealErr.message.includes('manifest_hash_mismatch'),
    String(resealErr?.message));
  cases.close();
}

// ---------------------------------------------------------------------------
// D 段：文书交付深检七项（W7；python-subprocess 通道真跑）——文书域搬迁后经
// docs DSH 插件 shelf 服务面（HTTP 包wrapper=NamedApiError→{code,message,details}，
// 本探针直调服务层同语义：code/status/message 逐字段同形）
// ---------------------------------------------------------------------------
console.log('== D) docx delivery deep check (docs plugin shelf service) ==');
{
  const deliverRoot = join(TMP, 'deliveries');
  const casRoot = join(TMP, 'cas-d');
  const shelf = createShelfService({
    shelfDbPath: join(TMP, 'documents-d.db'),
    shelfMirrorRoot: join(TMP, 'mirror-d'),
    pythonLauncher: 'py -3',
    shelfDeepCheckScript: DEEP_CHECK_SCRIPT,
    shelfCasRoot: casRoot,
    shelfDeliveryRoot: deliverRoot,
  });
  const shelfCall = async (body) => {
    try {
      return { ok: await shelf.deliveryCheck(body) };
    } catch (err) {
      return { __err: err };
    }
  };
  mkdirSync(deliverRoot, { recursive: true });

  // 合成 docx 工厂（纯标准库；七变体 + 干净件）
  const fixturePy = join(TMP, 'make_fixtures.py');
  writeFileSync(fixturePy, `
import zipfile, json, sys
CT = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>'
RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
def doc(body):
    return f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="{W}"><w:body>{body}</w:body></w:document>'
PLAIN = '<w:p><w:r><w:t>起诉状正文</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>表格单元格</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
def mk(name, doc_xml=doc(PLAIN), extra=None):
    with zipfile.ZipFile(sys.argv[1] + '/' + name, 'w') as z:
        z.writestr('[Content_Types].xml', CT)
        z.writestr('_rels/.rels', RELS)
        z.writestr('word/document.xml', doc_xml)
        for k, v in (extra or {}).items():
            z.writestr(k, v)
mk('src_clean.docx')
mk('src_placeholder.docx', doc(PLAIN.replace('起诉状正文', '{{当事人姓名}} 应到庭')))
mk('src_forbidden.docx', doc(PLAIN.replace('起诉状正文', '张三丰 系被告')))
mk('src_comments.docx', extra={'word/comments.xml': '<?xml version="1.0" standalone="yes"?><w:comments xmlns:w="' + W + '"/>'})
mk('src_hidden.docx', doc('<w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>隐藏段</w:t></w:r></w:p>'))
mk('src_revision.docx', doc('<w:p><w:ins w:id="1" w:author="a"><w:r><w:t>插入正文</w:t></w:r></w:ins></w:p>'))
mk('src_dtd.docx', extra={'word/bad.xml': '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY x "y">]><foo/>'})
with open(sys.argv[1] + '/readme.txt', 'w', encoding='utf-8') as f:
    f.write('非 docx 对照件')
print('fixtures ok')
`, 'utf8');
  const mkR = spawnSync('py', ['-3', fixturePy, deliverRoot], { encoding: 'utf8', timeout: 60000 });
  if (!check('D0/fixtures-built', '合成 docx 七变体+对照件工厂落盘', mkR.status === 0 && mkR.stdout.includes('fixtures ok'), (mkR.stderr || mkR.stdout).slice(0, 200))) {
    process.exit(finish('probe-b502-harness-absorb'));
  }

  const errText = (err) => (err instanceof ShelfNamedApiError ? `${err.code}|${err.status}|${err.message}` : `raw:${err?.message ?? err}`);

  // D1 干净件交付链：改名前后各检一次 + 双检一致 + CAS 存证
  const d1r = await shelfCall({ path: 'src_clean.docx', targetName: '交付-起诉状.docx' });
  const d1 = d1r.ok ?? { __err: errText(d1r.__err) };
  const deliveredExists = existsSync(join(deliverRoot, '交付-起诉状.docx'));
  const d1sha = String(d1?.outputSha256 ?? '');
  const d1First = d1?.firstCheck ?? {};
  const d1Delivered = d1?.deliveredCheck ?? {};
  check('D1/deliver-rename-twice-cas',
    '干净件交付：staging 检→改名→delivered 再检（双检 sha256 一致=改名前后各一次），回执带 cas:// 存证，交付文件在位',
    d1?.status === 'PASS' && d1.mode === 'deliver' && d1sha.startsWith('cas_') === false && /^[0-9a-f]{64}$/.test(d1sha)
      && d1.casRef === `cas://${d1sha}` && d1First.output_sha256 === d1sha && d1Delivered.output_sha256 === d1sha
      && deliveredExists,
    JSON.stringify({ mode: d1?.mode, casRef: d1?.casRef, first: d1First.output_sha256, delivered: d1Delivered.output_sha256, exists: deliveredExists, err: d1?.__err }));

  // D2 七项具名矩阵：占位符/禁值/批注/隐藏残留/DTD（直接拒档）+ 修订（findings 档）
  const rejects = [
    ['placeholder', 'src_placeholder.docx', 'work_placeholder_residue', {}],
    ['forbidden', 'src_forbidden.docx', 'forbidden_value_residue', { forbiddenValues: ['张三丰'] }],
    ['comments', 'src_comments.docx', 'comments_present', {}],
    ['hidden', 'src_hidden.docx', 'hidden_text_residue', {}],
    ['dtd', 'src_dtd.docx', 'dtd_forbidden', {}],
    ['revision', 'src_revision.docx', 'tracked_revision', {}],
  ];
  let rejectAllOk = true;
  const rejectDetails = [];
  for (const [tag, src, marker, extra] of rejects) {
    const r = await shelfCall({ path: src, targetName: `x-${tag}.docx`, ...extra });
    const err = r.ok === undefined ? r.__err : null;
    const ok = err instanceof ShelfNamedApiError && err.code === 'validation_error' && err.status === 400 && err.message.includes(marker);
    if (!ok) rejectDetails.push(`${tag}: ${errText(err)}`);
    rejectAllOk = rejectAllOk && ok;
  }
  check('D2/seven-item-reject-matrix',
    '深检七项具名矩阵：占位符/禁值/批注/隐藏残留/DTD/修订 六档各具名触发拒交付（400 validation_error 带 delivery_check/<code>）',
    rejectAllOk, rejectDetails.join(' | '));

  // D3 修订允许面（allow_revisions=true 放行 redline 交付）
  const d3r = await shelfCall({ path: 'src_revision.docx', targetName: 'x-rev-allowed.docx', allowRevisions: true });
  const d3 = d3r.ok ?? { __err: errText(d3r.__err) };
  check('D3/revision-allowed-redline',
    'allowRevisions=true → 修订件放行（redline 交付面，harness allow_revisions 同款）',
    d3?.status === 'PASS', `out=${d3?.status ?? d3?.__err}`);

  // D4 重名 409
  const d4r = await shelfCall({ path: 'src_clean.docx', targetName: '交付-起诉状.docx' });
  const d4 = d4r.ok === undefined ? d4r.__err : null;
  check('D4/target-exists-409',
    '交付目标已存在 → 409 conflict 具名拒（不覆盖已交付件，harness output_exists_refused 同款）',
    d4 instanceof ShelfNamedApiError && d4.code === 'conflict' && d4.status === 409,
    String(d4?.message));

  // D5 非 docx 与路径逃逸
  const d5txtR = await shelfCall({ path: 'readme.txt' });
  const d5txt = d5txtR.ok === undefined ? d5txtR.__err : null;
  const d5escR = await shelfCall({ path: '../outside.docx' });
  const d5esc = d5escR.ok === undefined ? d5escR.__err : null;
  check('D5/docx-only-and-containment',
    '非 docx → 400 具名 docx-only；越受管根路径（../）→ 400 具名 path rejected（containment fail-closed）',
    d5txt instanceof ShelfNamedApiError && d5txt.status === 400 && d5txt.message.includes('docx only')
      && d5esc instanceof ShelfNamedApiError && d5esc.status === 400 && d5esc.message.includes('path rejected'),
    `txt=${errText(d5txt)} esc=${errText(d5esc)}`);

  // D6 单检模式（不交付只深检）+ CAS 往返
  const d6r = await shelfCall({ path: 'src_clean.docx' });
  const d6 = d6r.ok ?? { __err: errText(d6r.__err) };
  const casStore = new CasStore(casRoot);
  let roundOk = false;
  try {
    roundOk = d6?.mode === 'check-only' && casStore.readOnce(String(d6.outputSha256).replace('cas://', '')).length > 0;
  } catch { roundOk = false; }
  check('D6/check-only-cas-roundtrip',
    '单检模式（无 targetName）：PASS + mode=check-only + 交付字节可从 CAS readOnce 取回',
    roundOk, JSON.stringify({ mode: d6?.mode, out: d6?.outputSha256, err: d6?.__err }));
}

// 清理
try { rmSync(TMP, { recursive: true, force: true }); } catch {}
console.log(`[cleanup] tmp removed: ${!existsSync(TMP)}`);
process.exit(finish('probe-b502-harness-absorb'));
