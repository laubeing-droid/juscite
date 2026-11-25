#!/usr/bin/env node
/**
 * probe-b7-06-conflict-kernel — 批7-06（issue #24）M02 利益冲突判定核升级落地门。
 * 判定核 = runtime/src/modules/cases-conflict-model.ts（zcode 冻结仓
 * conflictModel.ts 486 行语义移植，juscite-zcode@f532448c；salvage-zcode.md
 * 漏项组3 #13）；落点 = 既有 check_party_conflict 链（firstparty-tools →
 * cases-registry POST /conflicts → store.checkConflict），零新增路由。
 *
 * 断言两组：
 *   E 组（纯判定核场景移植，源=zcode tools/bridge/conflict_synthetic.mts E1-E20b，
 *         逐针 1:1 对应）：归一化保守变换四例+分公司不剥/33 地域前缀无台湾/去地域
 *         探针/2 字名无探针/四级双向匹配/严重度矩阵 7 格+兜底/证件升 1 封顶/归一降
 *         1 地板/互含恒 LOW+归一先于互含/去重留最高+双命中保留+降序/条件构造补委
 *         托方+同名消并/预检规范化/正式缺 role 拒/指纹键序稳定/H5 写路径闸四段/
 *         审批角色标签三套分面/审批命中方式四分/F10 覆盖比对三支/G2 送审五查次序/
 *         严格重跑三元签名/F7 冻结/G4 转案八条次序；
 *   F 组（升级后 check 面真挂载——进程内 mountCasesRegistryModule，stub 名册
 *         hook）：挂载路由 30 条（零新增；conflicts 恰 3 条）/精确命中兼容值逐位
 *         （hit:true+case_party+hitCaseId，hitDetail EXACT/矩阵 MEDIUM/roleRaw 审计）/
 *         归一化命中（NORMALIZED_EQUAL+矩阵降 1+人工核对 reason）/名册精确命中
 *         BLOCKING（对手×委托客户 D2 同款）/名册归一化命中 HIGH/互含命中 LOW 带
 *         相似度/未命中落账无误伤/多命中严重度降序+兼容列 case_party 优先/台账
 *         list+resolve 单向推进+404/同名当事人自动冲突记录带判定明细。
 *   口径：纯进程内零模型额度；断言绑定退出码（rig.mjs makeChecks）。
 *   注：zcode P 组桥面段（WS 协议/intake 腿/conclude 流/审计族）对应的主仓消费
 *   面为 cases-registry HTTP 面（本探针 F 组）+ 既有 probe-c3-cases/probe-b3-
 *   tools-firstparty 回归；收案/审批实体接线位（闸核消费）主仓未到时序——核先
 *   行、接线即挂不重写（判定核头注同口径）。
 *
 * 用法：node probes/probe-b7-06-conflict-kernel.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时构建（probe-c3-cases 同款）
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-b706-${process.pid}`);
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
  process.exit(finish('probe-b7-06-conflict-kernel'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

// 【#124 批1b 起：判定核与 check 面随模块搬迁至 cases DSH 插件 registry 面——
// E 组改 import 插件 registry.js（staged 拷贝+junction；导出名逐一对应）；F 组改
// 真宿主 mountPackage 单包挂载 + G2 柜台路由驱动（名册=clients 库种子直读）。】
const { mkdtempSync: mkdTmp06, cpSync: cpSync06, mkdirSync: mkDir06, symlinkSync: symLn06 } = await import('node:fs');
const { tmpdir: osTmp06 } = await import('node:os');
const PLUGIN_DIR_06 = join(REPO_ROOT, 'plugins', 'dsh-engine', 'cases');
const PLUGIN_STAGE_06 = mkdTmp06(join(osTmp06(), 'juscite-b706-plugin-'));
cpSync06(PLUGIN_DIR_06, join(PLUGIN_STAGE_06, 'pkg'), { recursive: true });
mkDir06(join(PLUGIN_STAGE_06, 'pkg', 'node_modules', '@deepseek-ai'), { recursive: true });
for (const shim of ['dsh-tools', 'schemastery', 'dsh-user-questions']) {
  symLn06(join(REPO_ROOT, 'runtime', 'dsh-shims', '@deepseek-ai', shim), join(PLUGIN_STAGE_06, 'pkg', 'node_modules', '@deepseek-ai', shim), 'junction');
}
const model = await import(pathToFileURL(join(PLUGIN_STAGE_06, 'pkg', 'registry.js')).href);
const { DshPluginHost } = await imp('host/dsh/host.js');
const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { UserInputGate } = await imp('server/user-input-gate.js');
const CASES_PLUGIN_06 = 'juscite.bridge.juscite-cases';

// ---------------------------------------------------------------------------
// 2) E 组：纯判定核场景移植（zcode conflict_synthetic.mts E1-E20b 逐针 1:1）
// ---------------------------------------------------------------------------
console.log('== 2) E-group: ported kernel scenarios (zcode E1-E20b) ==');
{
  const {
    normalizeOrgName, buildNameProbes, REGION_PREFIXES, nameMatchLevel, pickSeverity,
    bumpForIdMatch, downgradeForNormalized, severityOfNameHit, dedupeHits, sortHitsDesc,
    buildConflictQueries, normalizePrecheckQueries, normalizeFormalQueries, fingerprintPayload, reviewGateOutcome,
    ROLES, ROLE_LABEL, HIT_ROLE_LABEL, APPROVAL_ROLE_LABEL, matchKindOfApproval, APPROVAL_MATCH_KIND_LABEL,
    conflictQueryCoverage, intakeSubmitGateOutcome, rerunChangedCount, intakeFrozenForConclusion, intakeConvertGateOutcome,
  } = model;

  // E1 归一化保守变换四例（C6：全角/括号段/迭代剥后缀/去地域不自动）+ E1b 分支机构不剥
  check('E1', '归一化四例（嘉吉贸易有限责任公司→嘉吉贸易/嘉吉（广州）→嘉吉/ＡＢＣ（上海）股份→abc/广东嘉吉贸易→广东嘉吉贸易）',
    normalizeOrgName('嘉吉贸易有限责任公司') === '嘉吉贸易'
    && normalizeOrgName('嘉吉（广州）有限公司') === '嘉吉'
    && normalizeOrgName('ＡＢＣ（上海）股份有限公司') === 'abc'
    && normalizeOrgName('广东嘉吉贸易有限公司') === '广东嘉吉贸易',
    [normalizeOrgName('嘉吉贸易有限责任公司'), normalizeOrgName('嘉吉（广州）有限公司'),
      normalizeOrgName('ＡＢＣ（上海）股份有限公司'), normalizeOrgName('广东嘉吉贸易有限公司')].join('/'));
  check('E1b', '分公司/分店不剥（独立主体）', normalizeOrgName('合成贸易上海分公司') === '合成贸易上海分公司',
    normalizeOrgName('合成贸易上海分公司'));
  // E2 地域前缀 33 项无台湾；去地域核探针（≥3 字）
  check('E2', 'REGION_PREFIXES=33 且无台湾', REGION_PREFIXES.length === 33 && !REGION_PREFIXES.includes('台湾'),
    `n=${REGION_PREFIXES.length}`);
  check('E2b', '去地域探针', JSON.stringify(buildNameProbes('广东嘉吉贸易有限公司')) === JSON.stringify(['广东嘉吉贸易有限公司', '广东嘉吉贸易', '嘉吉贸易']),
    JSON.stringify(buildNameProbes('广东嘉吉贸易有限公司')));
  // E3 探针门槛：2 字名无模糊探针
  check('E3', '2 字名无探针（张三）', buildNameProbes('张三').length === 0,
    JSON.stringify(buildNameProbes('张三')));
  // E4 四级双向匹配
  const m1 = nameMatchLevel('嘉吉贸易有限责任公司', '嘉吉贸易有限公司');
  const m2 = nameMatchLevel('合成甲律所', '合成甲律所');
  const m3 = nameMatchLevel('广东嘉吉贸易有限公司', '嘉吉贸易有限公司');
  const m4 = nameMatchLevel('嘉吉集团', '嘉吉贸易集团');
  const m5 = nameMatchLevel('完全无关名', '另一个名字');
  check('E4', '四级匹配（NORM_EQUAL/EXACT/CONTAINS 比率/NORM_CONTAINS/null）',
    m1?.level === 'NORMALIZED_EQUAL' && m2?.level === 'EXACT'
    && m3?.level === 'CONTAINS' && Math.abs(m3.ratio - 0.8) < 1e-9
    && m4?.level === 'NORMALIZED_CONTAINS'
    && m5 === null,
    JSON.stringify([m1, m2, m3, m4, m5]));
  // E5 严重度矩阵 7 格+兜底（D1-D4）
  check('E5', '矩阵 7 格（C×O=HIGH/O×C=BLOCKING/O×O=LOW/C×C=LOW/T×any=MEDIUM×3/兜底 MEDIUM）',
    pickSeverity('CLIENT', 'OPPOSING_PARTY') === 'HIGH'
    && pickSeverity('OPPOSING_PARTY', 'CLIENT') === 'BLOCKING'
    && pickSeverity('OPPOSING_PARTY', 'OPPOSING_PARTY') === 'LOW'
    && pickSeverity('CLIENT', 'CLIENT') === 'LOW'
    && pickSeverity('THIRD_PARTY', 'CLIENT') === 'MEDIUM'
    && pickSeverity('CLIENT', 'THIRD_PARTY') === 'MEDIUM'
    && pickSeverity('AGENT', 'WITNESS') === 'MEDIUM');
  // E6 证件一致升 1 封顶（D5）
  check('E6', '证件 bump（LOW→MEDIUM/BLOCKING 封顶）',
    bumpForIdMatch('LOW') === 'MEDIUM' && bumpForIdMatch('HIGH') === 'BLOCKING' && bumpForIdMatch('BLOCKING') === 'BLOCKING');
  // E7 归一降 1 地板 LOW（D6）
  check('E7', '归一 downgrade（BLOCKING→HIGH/LOW 地板）',
    downgradeForNormalized('BLOCKING') === 'HIGH' && downgradeForNormalized('LOW') === 'LOW');
  // E8 原文互含恒 LOW；归一判定先于互含（D7）
  check('E8', '互含恒 LOW+归一先于互含',
    severityOfNameHit('CONTAINS', 'OPPOSING_PARTY', 'CLIENT') === 'LOW'
    && severityOfNameHit('NORMALIZED_CONTAINS', 'OPPOSING_PARTY', 'CLIENT') === 'LOW'
    && severityOfNameHit('NORMALIZED_EQUAL', 'OPPOSING_PARTY', 'CLIENT') === 'HIGH'
    && severityOfNameHit('EXACT', 'OPPOSING_PARTY', 'CLIENT') === 'BLOCKING');
  // E9 去重留最高+同主体名/证件双命中保留+降序（D8）
  const mk = (field, sev, val) => ({
    hitType: 'HISTORICAL_PARTY', targetType: 'matter', targetId: 'T1', matchedName: '合成甲',
    matchedField: field, matchedValue: val, matchedRatio: 1, matchLevel: field === 'name' ? 'EXACT' : null,
    severity: sev, reason: '', storedRole: 'OPPOSING_PARTY', storedStanding: null,
  });
  const dedup = sortHitsDesc(dedupeHits([mk('name', 'HIGH', '合成甲'), mk('name', 'LOW', '合成甲'), mk('idNumber', 'BLOCKING', 'X1')]));
  check('E9', '去重留最高+双命中保留+降序',
    dedup.length === 2 && dedup[0].severity === 'BLOCKING' && dedup[1].severity === 'HIGH',
    JSON.stringify(dedup.map((h) => [h.matchedField, h.severity])));
  // E10 条件构造：委托方缺 Party 行则补+同名同角色带证件消并
  const q1 = buildConflictQueries({ name: '合成委托公司', idNumber: 'X1' }, [
    { role: 'OPPOSING_PARTY', name: '合成对手' }, { role: 'OPPOSING_PARTY', name: '合成对手', idNumber: 'X2' },
  ]);
  check('E10', '条件构造（补委托方+同名同角色消并）',
    q1.length === 2 && q1[0].role === 'CLIENT' && q1[0].name === '合成委托公司'
    && q1[1].role === 'OPPOSING_PARTY' && q1[1].idNumber === 'X2',
    JSON.stringify(q1));
  // E11 预检规范化：空行过滤/全空拦/缺省对方/证件大写
  const nq1 = normalizePrecheckQueries([{ name: '合成甲', idNumber: ' x9 ' }, {}]);
  const nq2 = normalizePrecheckQueries([{ name: '  ' }]);
  check('E11', '预检规范化（空行滤/全空拦/缺省对方/证件归一）',
    nq1.queries.length === 1 && nq1.queries[0].role === 'OPPOSING_PARTY' && nq1.queries[0].idNumber === 'X9'
    && nq2.error !== null && nq1.error === null,
    JSON.stringify([nq1, nq2]));
  // E12 正式检索缺 role 拒（B3）
  check('E12', '正式缺 role 拒', normalizeFormalQueries([{ name: '合成甲' }]).error !== null
    && normalizeFormalQueries([{ role: 'CLIENT', name: '合成甲' }]).error === null);
  // E13 指纹载荷键序稳定（跨对象键序漂移）
  check('E13', '指纹载荷键序稳定', fingerprintPayload({ b: 1, a: 2 }) === fingerprintPayload({ a: 2, b: 1 }));
  // E14 H5 写路径门禁判定核：三段次序=无记录∨漂移＞未过＞新增命中
  check('E14', 'H5 判定核（无记录/漂移→STALE＞未过→NOT_PASSED＞新增命中→NEW_HITS＞ok）',
    reviewGateOutcome({ hasRecord: false, fingerprintCurrent: false, conclusion: null, newHitCount: 0 }) === 'STALE'
    && reviewGateOutcome({ hasRecord: true, fingerprintCurrent: false, conclusion: 'DIFFERENT', newHitCount: 2 }) === 'STALE'
    && reviewGateOutcome({ hasRecord: true, fingerprintCurrent: true, conclusion: 'PENDING', newHitCount: 1 }) === 'NOT_PASSED'
    && reviewGateOutcome({ hasRecord: true, fingerprintCurrent: true, conclusion: 'DIFFERENT', newHitCount: 1 }) === 'NEW_HITS'
    && reviewGateOutcome({ hasRecord: true, fingerprintCurrent: true, conclusion: 'DIFFERENT', newHitCount: 0 }) === 'ok');
  // E15 B1 审批侧第三套角色标签：七值闭集；OPPOSING_PARTY=对方（预检页=对方当事人）；OTHER=其他
  check('E15', '审批角色标签（OPPOSING_PARTY=对方≠预检面对方当事人；OTHER=其他≠reason 面当事人；七值全覆盖）',
    APPROVAL_ROLE_LABEL.OPPOSING_PARTY === '对方' && APPROVAL_ROLE_LABEL.OTHER === '其他'
    && HIT_ROLE_LABEL.OPPOSING_PARTY === '对方当事人' && ROLE_LABEL.OTHER === '当事人'
    && ROLES.every((r) => typeof APPROVAL_ROLE_LABEL[r] === 'string' && APPROVAL_ROLE_LABEL[r].length > 0));
  // E16 E5 审批侧命中方式四分：证件→证件一致；EXACT→名称相同；归一/互含→名称相似；异常→其他历史匹配
  check('E16', '命中方式四分（证件/EXACT/归一互含/异常档「其他历史匹配」）',
    matchKindOfApproval({ matchedField: 'idNumber', matchLevel: null, matchedName: '甲', matchedValue: 'X1', matchedRatio: 1 }) === 'id_number'
    && matchKindOfApproval({ matchedField: 'name', matchLevel: 'EXACT', matchedName: '甲有限公司', matchedValue: '甲有限公司', matchedRatio: 1 }) === 'name_exact'
    && matchKindOfApproval({ matchedField: 'name', matchLevel: 'NORMALIZED_EQUAL', matchedName: '甲有限公司', matchedValue: '甲（新）有限公司', matchedRatio: 1 }) === 'name_similar'
    && matchKindOfApproval({ matchedField: 'name', matchLevel: 'CONTAINS', matchedName: '甲有限公司', matchedValue: '甲有限', matchedRatio: 0.75 }) === 'name_similar'
    && matchKindOfApproval({ matchedField: 'name', matchLevel: null, matchedName: '甲', matchedValue: '乙', matchedRatio: null }) === 'name_similar'
    && matchKindOfApproval({ matchedField: 'standing', matchLevel: null, matchedName: '', matchedValue: '', matchedRatio: null }) === 'other'
    && APPROVAL_MATCH_KIND_LABEL.other === '其他历史匹配' && APPROVAL_MATCH_KIND_LABEL.name_exact === '名称相同');
  // E17 F10 覆盖比对核：齐=ok；存档档无可比对=incomplete；当事人已变更=missing 列举
  const cov1 = conflictQueryCoverage(
    [{ role: 'CLIENT', name: '甲公司', idNumber: 'X1' }, { role: 'OPPOSING_PARTY', name: '乙公司', idNumber: '' }],
    [{ role: 'CLIENT', name: '甲公司 ', idNumber: 'X1' }, { role: 'OPPOSING_PARTY', name: '乙公司', idNumber: '' }]);
  const cov2 = conflictQueryCoverage([{ role: 'CLIENT', name: '甲公司', idNumber: 'X1' }], []);
  const cov3 = conflictQueryCoverage(
    [{ role: 'CLIENT', name: '甲新公司', idNumber: '' }],
    [{ role: 'CLIENT', name: '甲公司', idNumber: 'X1' }]);
  const cov4 = conflictQueryCoverage([], [{ role: 'CLIENT', name: '甲公司', idNumber: '' }]);
  check('E17', 'F10 覆盖比对（齐=ok/存档空=incomplete/变更=missing 列举/当前空=双否）',
    cov1.ok && !cov1.incomplete && cov1.missing.length === 0
    && !cov2.ok && cov2.incomplete && cov2.missing.length === 1
    && !cov3.ok && !cov3.incomplete && cov3.missing.length === 1 && cov3.missing[0].includes('甲新公司') && cov3.missing[0].includes('委托方')
    && !cov4.ok && !cov4.incomplete && cov4.missing.length === 0);
  // E18 G2 送审五查判定核次序；requireConclusion=false（送审闸形态）不查结论/备注
  check('E18', 'G2 五查次序（NO_CHECK→STALE→NOT_DIFFERENT→NOTE_REQUIRED→NEW_HITS→ok；送审形态跳过结论备注查）',
    intakeSubmitGateOutcome({ hasCheck: false, fingerprintCurrent: false, requireConclusion: true, conclusion: null, hasHits: false, noteNonEmpty: false, changedHitCount: 0 }) === 'NO_CHECK'
    && intakeSubmitGateOutcome({ hasCheck: true, fingerprintCurrent: false, requireConclusion: true, conclusion: 'DIFFERENT', hasHits: false, noteNonEmpty: false, changedHitCount: 0 }) === 'STALE'
    && intakeSubmitGateOutcome({ hasCheck: true, fingerprintCurrent: true, requireConclusion: true, conclusion: 'PENDING', hasHits: true, noteNonEmpty: false, changedHitCount: 0 }) === 'NOT_DIFFERENT'
    && intakeSubmitGateOutcome({ hasCheck: true, fingerprintCurrent: true, requireConclusion: true, conclusion: 'DIFFERENT', hasHits: true, noteNonEmpty: false, changedHitCount: 0 }) === 'NOTE_REQUIRED'
    && intakeSubmitGateOutcome({ hasCheck: true, fingerprintCurrent: true, requireConclusion: true, conclusion: 'DIFFERENT', hasHits: true, noteNonEmpty: true, changedHitCount: 2 }) === 'NEW_HITS'
    && intakeSubmitGateOutcome({ hasCheck: true, fingerprintCurrent: true, requireConclusion: true, conclusion: 'DIFFERENT', hasHits: true, noteNonEmpty: true, changedHitCount: 0 }) === 'ok'
    && intakeSubmitGateOutcome({ hasCheck: true, fingerprintCurrent: false, requireConclusion: false, conclusion: 'PENDING', hasHits: true, noteNonEmpty: false, changedHitCount: 0 }) === 'STALE');
  // E19 G2 当场重跑严格比对（键+严重度+reason 三元签名）
  const rp = (sev, reason) => ({ targetId: 'T1', matchedField: 'name', matchedValue: '甲', matchedName: '甲', severity: sev, reason });
  check('E19', '严格重跑比对（变严重度=1/变 reason=1/集合全同=0）',
    rerunChangedCount([rp('LOW', 'r')], [rp('HIGH', 'r')]) === 1
    && rerunChangedCount([rp('LOW', 'r')], [rp('LOW', 'r2')]) === 1
    && rerunChangedCount([rp('LOW', 'r'), rp('HIGH', 'r2')], [rp('HIGH', 'r2'), rp('LOW', 'r')]) === 0);
  // E20 F7 送审冻结判定
  check('E20', 'F7 冻结（PENDING_CONFIRMATION=true/INTAKE·NEEDS_REVISION·null=false）',
    intakeFrozenForConclusion('PENDING_CONFIRMATION') && !intakeFrozenForConclusion('INTAKE')
    && !intakeFrozenForConclusion('NEEDS_REVISION') && !intakeFrozenForConclusion(null));
  // E20b G4 转案内容闸判定核八条次序
  const g4 = (over = {}) => intakeConvertGateOutcome({
    queryCount: 2, hasCheck: true, coverage: { ok: true, incomplete: false, missing: [] },
    conclusion: 'DIFFERENT', hasHighOrBlocking: true, noteNonEmpty: true, ...over });
  check('E20b', 'G4 八条次序（无当事人→无检索→条件不齐→PENDING→NEED_INFO→SAME_SUBJECT→异常兜底→高风险无备注→ok）',
    g4({ queryCount: 0 }) === 'NO_PARTIES'
    && g4({ hasCheck: false }) === 'NO_CHECK'
    && g4({ coverage: { ok: false, incomplete: true, missing: [] } }) === 'COVERAGE_MISSING'
    && g4({ conclusion: 'PENDING' }) === 'PENDING'
    && g4({ conclusion: 'NEED_INFO' }) === 'NEED_INFO'
    && g4({ conclusion: 'SAME_SUBJECT' }) === 'SAME_SUBJECT'
    && g4({ conclusion: 'SOMETHING_ELSE' }) === 'ABNORMAL'
    && g4({ noteNonEmpty: false }) === 'NOTE_REQUIRED'
    && g4() === 'ok');
}

// ---------------------------------------------------------------------------
// 3) F 组：升级后 check 面真挂载（既有模块域，零新增路由）
// ---------------------------------------------------------------------------
console.log('== 3) F-group: upgraded check face on plugin registry mount ==');
{
  const dataDir = mkdTmp06(join(osTmp06(), 'juscite-b706-conflict-'));
  process.env.JUSCITE_DATA_DIR = dataDir;
  // 名册种子（clients 库直建=宿主 stub 名册装配位的插件形态：同四名）
  {
    const { DatabaseSync } = await import('node:sqlite');
    const { mkdirSync: mkSync06 } = await import('node:fs');
    mkSync06(join(dataDir, 'modules'), { recursive: true });
    const cdb = new DatabaseSync(join(dataDir, 'modules', 'juscite.clients.book.db'));
    cdb.exec('CREATE TABLE IF NOT EXISTS client (id TEXT PRIMARY KEY, name TEXT NOT NULL, contact TEXT, note TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)');
    const ins = cdb.prepare('INSERT INTO client (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)');
    ['名册客户丙', '名册客户丁', '名册嘉吉有限公司', '合成对手甲有限公司'].forEach((name, i) => ins.run(`client_seed_${i}`, name, Date.now(), Date.now()));
    cdb.close();
  }
  const store06 = openStore(dataDir);
  const bus06 = new EventBus(store06);
  const gate06 = new ApprovalGate(store06, bus06, { timeoutMs: 120_000 });
  const host06 = new DshPluginHost({
    dataDir, store: store06, bus: bus06, gate: gate06,
    userInputGate: new UserInputGate(),
    approvalPolicy: 'auto',
    registerToolNames: () => {}, registerToolPolicies: () => {},
  });
  await host06.mountPackage(PLUGIN_DIR_06);

  const routeOf06 = (path) => host06.connectionFetchRoutesList().find((r) => r.path === path);
  const call = async (method, pathWithQuery, body) => {
    const path = pathWithQuery.split('?')[0];
    const route = routeOf06(path);
    if (!route) return { __status: 'no-route' };
    const res = await route.fetch(new Request(`http://127.0.0.1${pathWithQuery}`, {
      method,
      ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}),
    }));
    const json = await res.json().catch(() => null);
    return { ...json, __status: res.status };
  };
  const CP6 = '/api/juscite-cases';

  // 挂载面：cases 包恰 39 条路由（批1a 证据面 7+批1b 承接面 31+cases/risk 1），
  // conflicts 面恰 2 条 exact（POST|GET 合并注册 + resolve）
  const lines = host06.connectionFetchRoutesList().filter((r) => r.pluginId === CASES_PLUGIN_06).map((r) => r.path);
  check('F0/mount-count', 'cases 包挂载恰 39 条 exact 路由（判定核随包；原模块 30 条路由已退役=承接面形状）', lines.length === 39, `len=${lines.length}`);
  const conflictRoutes = lines.filter((l) => l.includes('/conflicts'));
  check('F0/conflict-routes', 'conflicts 面恰 2 条 exact（POST|GET /conflicts 合并注册 + POST /conflicts/resolve）',
    JSON.stringify(conflictRoutes) === JSON.stringify([
      `${CP6}/conflicts`,
      `${CP6}/conflicts/resolve`,
    ]), JSON.stringify(conflictRoutes));

  // 案件 + 当事人（含闭集外自由 role 'defendant'——主仓现实形态）
  const created = await call('POST', `${CP6}/cases`, { title: '合成判定核案', caseNo: '(2026)民初77号' });
  const caseId = created?.id ?? null;
  const party1 = await call('POST', `${CP6}/parties/add`, { caseId, name: '合成对手甲有限公司', role: 'defendant' });
  await call('POST', `${CP6}/parties/add`, { caseId, name: '嘉吉（广州）有限公司', role: 'party' });
  await call('POST', `${CP6}/parties/add`, { caseId, name: '广东嘉吉贸易有限公司', role: 'party' });
  await call('POST', `${CP6}/parties/add`, { caseId, name: '合成闭集内委托方', role: 'CLIENT' });
  check('F0/seed', '案件+4 当事人登记成功', Boolean(caseId) && typeof party1?.party?.id === 'string', JSON.stringify({ caseId }));

  // F1 精确命中：兼容列与旧简版逐位同 + 判定明细落位（跨腿双命中：案件当事人+名册同名）
  const f1 = await call('POST', `${CP6}/conflicts`, { queryName: '合成对手甲有限公司' });
  const f1h = f1?.check?.hitDetail?.hits ?? [];
  const f1p = f1h.find((h) => h.source === 'case_party');
  const f1r = f1h.find((h) => h.source === 'client_roster');
  check('F1/exact-compat', '精确命中兼容列逐位（hit:true/hitSource case_party/hitCaseId/hitParty；probe-c3 冲突断言零改动过验）',
    f1?.hit === true && f1?.check?.hitSource === 'case_party' && f1?.check?.hitCaseId === caseId && f1?.check?.hitParty === '合成对手甲有限公司',
    JSON.stringify({ hit: f1?.hit, source: f1?.check?.hitSource, caseId: f1?.check?.hitCaseId }));
  check('F1/exact-detail', '判定核明细（双命中并存；case_party 腿 EXACT/矩阵 OPPOSING×OTHER 兜底 MEDIUM/roleRaw 审计留 defendant；名册腿 EXACT/OPPOSING×CLIENT BLOCKING；queryRole 缺省对方）',
    f1h.length === 2 && f1p?.matchLevel === 'EXACT' && f1p?.severity === 'MEDIUM' && f1p?.storedRole === 'OTHER'
    && f1p?.roleRaw === 'defendant' && f1p?.caseId === caseId
    && String(f1p?.reason).includes('名称完全一致') && String(f1p?.reason).includes('当事人')
    && f1r?.matchLevel === 'EXACT' && f1r?.severity === 'BLOCKING' && f1r?.storedRole === 'CLIENT'
    && f1?.check?.hitDetail?.queryRole === 'OPPOSING_PARTY',
    JSON.stringify(f1h.map((h) => [h.source, h.severity, h.storedRole, h.roleRaw])));

  // F2 归一化命中：NORMALIZED_EQUAL + 矩阵降 1（MEDIUM→LOW）+ 人工核对 reason
  const f2 = await call('POST', `${CP6}/conflicts`, { queryName: '嘉吉有限责任公司' });
  const f2h = (f2?.check?.hitDetail?.hits ?? []).find((h) => h.source === 'case_party' && h.name === '嘉吉（广州）有限公司');
  check('F2/normalized', '归一化命中（嘉吉有限责任公司≈嘉吉（广州）有限公司：NORMALIZED_EQUAL/OPPOSING×OTHER MEDIUM→降 1 LOW/reason 人工核对）',
    f2?.hit === true && f2h?.matchLevel === 'NORMALIZED_EQUAL' && f2h?.severity === 'LOW'
    && String(f2h?.reason).includes('规范化') && String(f2h?.reason).includes('人工核对'),
    JSON.stringify(f2?.check?.hitDetail?.hits?.map((h) => [h.name, h.matchLevel, h.severity])));

  // F3 名册精确命中：BLOCKING（对手×委托客户，D2 同款）+ 名册腿兼容列
  const f3 = await call('POST', `${CP6}/conflicts`, { queryName: '名册客户丁' });
  check('F3/roster-exact', '名册精确命中（hit:true/client_roster/hitCaseId null/EXACT BLOCKING/storedRole CLIENT）',
    f3?.hit === true && f3?.check?.hitSource === 'client_roster' && f3?.check?.hitCaseId === null && f3?.check?.hitParty === null
    && f3?.check?.hitDetail?.hits?.length === 1 && f3?.check?.hitDetail?.hits?.[0]?.matchLevel === 'EXACT'
    && f3?.check?.hitDetail?.hits?.[0]?.severity === 'BLOCKING' && f3?.check?.hitDetail?.hits?.[0]?.storedRole === 'CLIENT',
    JSON.stringify(f3?.check?.hitDetail?.hits));

  // F2b 闭集内 role 直通：case_party 行 role=CLIENT → 矩阵原格 BLOCKING + roleRaw null
  const f2b = await call('POST', `${CP6}/conflicts`, { queryName: '合成闭集内委托方' });
  const f2bh = f2b?.check?.hitDetail?.hits ?? [];
  check('F2b/enum-role', '闭集内 role 直通（role=CLIENT 原值入矩阵：EXACT OPPOSING×CLIENT BLOCKING/roleRaw null）',
    f2b?.hit === true && f2bh.length === 1 && f2bh[0].matchLevel === 'EXACT' && f2bh[0].severity === 'BLOCKING'
    && f2bh[0].storedRole === 'CLIENT' && f2bh[0].roleRaw === null,
    JSON.stringify(f2bh.map((h) => [h.storedRole, h.roleRaw, h.severity])));

  // F4 名册归一化命中：BLOCKING→HIGH（归一降 1 地板 LOW 之上；另带嘉吉（广州）腿 NORM_CONTAINS LOW 次要命中）
  const f4 = await call('POST', `${CP6}/conflicts`, { queryName: '名册嘉吉有限责任公司' });
  const f4h = f4?.check?.hitDetail?.hits ?? [];
  const f4r = f4h.find((h) => h.source === 'client_roster');
  check('F4/roster-normalized', '名册归一化命中（名册嘉吉有限责任公司≈名册嘉吉有限公司：NORMALIZED_EQUAL/OPPOSING×CLIENT BLOCKING→HIGH/reason 人工核对）',
    f4?.hit === true && f4r?.matchLevel === 'NORMALIZED_EQUAL' && f4r?.severity === 'HIGH' && String(f4r?.reason).includes('人工核对')
    && f4h.some((h) => h.source === 'case_party' && h.name === '嘉吉（广州）有限公司' && h.matchLevel === 'NORMALIZED_CONTAINS' && h.severity === 'LOW'),
    JSON.stringify(f4h.map((h) => [h.source, h.name, h.matchLevel, h.severity])));

  // F5 互含命中：CONTAINS 恒 LOW + 相似度入 reason + 未命中零误伤
  const f5 = await call('POST', `${CP6}/conflicts`, { queryName: '嘉吉贸易有限公司' });
  const f5h = f5?.check?.hitDetail?.hits ?? [];
  check('F5/contains', '互含命中（广东嘉吉贸易有限公司⊇嘉吉贸易有限公司：CONTAINS ratio 0.8/恒 LOW/reason 带相似度 80%）',
    f5?.hit === true && f5h.some((h) => h.name === '广东嘉吉贸易有限公司' && h.matchLevel === 'CONTAINS'
      && Math.abs(h.matchedRatio - 0.8) < 1e-9 && h.severity === 'LOW' && String(h.reason).includes('80%')),
    JSON.stringify(f5h.map((h) => [h.name, h.matchLevel, h.matchedRatio, h.severity])));
  const f5miss = await call('POST', `${CP6}/conflicts`, { queryName: '无关人员戊' });
  check('F5/miss', '未命中落账（hit:false/open 态/明细空——旧简版语义保留）',
    f5miss?.hit === false && f5miss?.check?.status === 'open' && f5miss?.check?.hitSource === null
    && f5miss?.check?.hitDetail?.hits?.length === 0, JSON.stringify(f5miss?.check?.hitDetail));

  // F6 多命中降序 + 兼容列 case_party 优先（两腿同查并存）
  const f6 = await call('POST', `${CP6}/conflicts`, { queryName: '合成对手甲有限公司' });
  const f6h = f6?.check?.hitDetail?.hits ?? [];
  check('F6/ranked', '多命中严重度降序（名册 BLOCKING 在前/case_party MEDIUM 在后）+兼容列 case_party 优先（hitSource/hitCaseId/hitParty 与旧语义逐位同）',
    f6h.length === 2 && f6h[0].severity === 'BLOCKING' && f6h[0].source === 'client_roster'
    && f6h[1].severity === 'MEDIUM' && f6h[1].source === 'case_party'
    && f6?.check?.hitSource === 'case_party' && f6?.check?.hitCaseId === caseId && f6?.check?.hitParty === '合成对手甲有限公司',
    JSON.stringify({ ranked: f6h.map((h) => [h.source, h.severity]), compat: [f6?.check?.hitSource, f6?.check?.hitCaseId, f6?.check?.hitParty] }));

  // F7 台账列表 + 裁决单向推进 + 404（旧面零变化；404={code,message}+HTTP 404）
  const list = await call('GET', `${CP6}/conflicts?status=open`, undefined);
  check('F7/list', 'GET conflicts?status=open 台账可列（8 次检索全在账且带明细）',
    list?.count === 8 && (list?.checks ?? []).every((c) => c.hitDetail && Array.isArray(c.hitDetail.hits)),
    `count=${list?.count}`);
  const resolved = await call('POST', `${CP6}/conflicts/resolve`, { id: f1?.check?.id, outcome: 'dismissed' });
  check('F7/resolve', 'resolve 单向推进（resolved+resolvedAt）', resolved?.status === 'resolved' && typeof resolved?.resolvedAt === 'number', JSON.stringify(resolved));
  const nf = await call('POST', `${CP6}/conflicts/resolve`, { id: 'conflict_missing' });
  check('F7/resolve-404', 'resolve 不存在 id → not_found 404（{code,message}+HTTP 404）', nf?.code === 'not_found' && nf?.__status === 404, JSON.stringify({ code: nf?.code, status: nf?.__status }));

  // F8 同名当事人自动冲突记录带判定明细（M02 验收草案联动位）
  const dup = await call('POST', `${CP6}/parties/add`, { caseId, name: '合成对手甲有限公司', role: 'defendant' });
  const dupList = await call('GET', `${CP6}/conflicts?status=open`, undefined);
  const dupRow = (dupList?.checks ?? []).find((c) => c.queryName === '合成对手甲有限公司' && c.createdAt >= (dup?.party?.createdAt ?? 0));
  check('F8/dup-record', '同名当事人第二次 → duplicateConflictRecorded:true + 自动记录带判定核明细',
    dup?.duplicateConflictRecorded === true && Boolean(dupRow) && dupRow?.hitDetail?.hits?.some((h) => h.matchLevel === 'EXACT'),
    JSON.stringify({ dup: dup?.duplicateConflictRecorded, rowHits: dupRow?.hitDetail?.hits?.length }));

  host06.disposeAll();
}

process.exit(finish('probe-b7-06-conflict-kernel'));
