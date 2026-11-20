#!/usr/bin/env node
/**
 * probe-b5a-legal-integration — 批5-01（issue #8）集成战略票三件吸收专项探针。
 *
 * 被测面（全部 HEAD 临时 tsc 构建，量测对象永远是 HEAD）：
 *   A 期限规则引擎（juscite.deadline.law，zcode deadline_service 497 行+holiday
 *     _calendar 175 行逻辑转写）：预设闭集/冻结态具名拒算（UNKNOWN 具名断言）/
 *     主体分叉/节假日顺延/工作日口径/HOLIDAY_YEAR_UNKNOWN/起算事件字段化
 *     schema（event 枚举闭集）；
 *   B 费用利息计算器族（juscite.legal.calc，zcode legal_calc_service 617 行
 *     逻辑转写）：闭集 registry/分段累进手算值/上限封顶/禁止风险代理拒算/
 *     大写/具名拒矩阵；
 *   C 法条效力判定（juscite.law.library 批5-01 效力 face 2 条）：as_of 施行
 *     窗口推导 + F69 引证闸 decision 三值（缺 as_of→UNKNOWN fail-closed），
 *     真镜像动态挑行（SXX 5 值闭集各态）；
 *   D zcode 原件对拍（检出在位才跑，缺席具名 SKIP）：同输入同回执全等；
 *   E stub runtime spawn：真装配链 HTTP 全链（serve-entry + 真镜像 env）。
 *
 * 运行：node probes/probe-b5a-legal-integration.mjs   （全绿 exit 0；破线 exit 1）
 * 合成材料纪律：B 段金额全部合成值；C 段 as_of 为固定历史日期（2020/1990/2099）
 * 只做窗口推导断言，不触网、不读 runtime/.env。
 */
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

// lccc 唯一镜像入口（本机实测 2026-11-18 同款；效力 face 真数据真入口）
const LCCC_ROOT = 'D:/Codex/1.法律工作区/legal-cn-core-codices工作区/legal-cn-core-codices';
// zcode 旧仓检出（对拍 D 段；缺席=SKIP 具名）
const ZCODE_ROOT = join(fileURLToPath(new URL('../..', import.meta.url)), '.tmp-dsh-study', 'juscite-zcode');

const BASELINE_SHA256 = 'e02f1384323ab1a82d041a69c257f6044afa364aaa2fbc246e52314897c4788a';
const BASELINE_LINES = [
  'GET /v1/runtime/info', 'GET /v1/threads', 'POST /v1/threads', 'GET /v1/threads/:id', 'PATCH /v1/threads/:id',
  'DELETE /v1/threads/:id', 'POST /v1/threads/:id/turns', 'GET /v1/threads/:id/turns/:turnId',
  'DELETE /v1/threads/:id', 'POST /v1/threads/:id/turns', 'GET /v1/usage',
];
// 基线只取前 11 条用于装配序（完整 99 与 route-table 探针同源；此处只断言追加段）
if (BASELINE_LINES.length !== 11) { console.error('FATAL: baseline seed must be 11'); process.exit(1); }
const shaOf = (ls) => createHash('sha256').update(ls.join('\n'), 'utf8').digest('hex');

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');

console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-b5a-${process.pid}`);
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
  process.exit(finish('probe-b5a-legal-integration'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { mountDeadlineLawModule } = await imp('modules/deadline-law.js');
const { mountLegalCalcModule } = await imp('modules/legal-calc.js');
const { LAW_MODULE_NAME, mountLawLibraryModule } = await imp('modules/law-library.js');

if (!check('mirror/present', 'lccc 镜像在本机可达（公开入口存在）', existsSync(join(LCCC_ROOT, 'legal_documents.csv')) && existsSync(join(LCCC_ROOT, 'SHA256SUMS')), LCCC_ROOT)) {
  process.exit(finish('probe-b5a-legal-integration'));
}

/** 进程内装配：core 种子 + C2 + deadline.law + legal.calc + law-library(真镜像)。 */
function assemble() {
  const router = new Router();
  for (const line of BASELINE_LINES) {
    const sp = line.indexOf(' ');
    router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
  }
  mountHostCapabilitiesModule(router, {
    store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
    bus: { emit: () => ({ seq: 0 }) },
  });
  mountDeadlineLawModule(router);
  mountLegalCalcModule(router);
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b5a-'));
  const mounted = mountLawLibraryModule(router, { dbPath: join(dataDir, 'modules', `${LAW_MODULE_NAME}.db`), mirrorRoot: LCCC_ROOT });
  const call = async (method, path, body) => {
    const resolved = router.resolve(method, path.split('?')[0]);
    if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
    try {
      return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
    } catch (err) {
      return { thrown: true, code: err?.code, status: err?.status, message: err?.message, details: err?.details };
    }
  };
  return { router, mounted, call };
}

const { call } = assemble();

// ---------------------------------------------------------------------------
// 2) A 段：期限规则引擎（冻结态具名拒算 = UNKNOWN 具名断言）
// ---------------------------------------------------------------------------
console.log('== 2) deadline-law (A) ==');
{
  const presets = await call('GET', '/v1/juscite.deadline.law/presets');
  check('a/presets-total', `预设闭集 total=27（14 JC 槽位承载 5+9 拆分 + 13 S 前缀补位）`, presets?.total === 27 && Array.isArray(presets?.presets) && presets.presets.length === 27, `got=${presets?.total}`);
  const byId = Object.fromEntries((presets?.presets ?? []).map((p) => [p.preset_id, p]));
  check('a/binding', 'binding_version=jc-deadline-preset-binding/1 + owner=product（JC 换后端同形插拔位）', presets?.binding_version === 'jc-deadline-preset-binding/1' && presets?.owner === 'product', JSON.stringify({ binding: presets?.binding_version, owner: presets?.owner }));
  const unknownIds = (presets?.unknown_list ?? []).map((u) => `${u.preset_id}:${u.status}`);
  check('a/unknown-closure', 'unknown_list 5 条具名（D01/D03/D04=PARTIAL、D07=UNKNOWN、D14=CONTRACT_UNKNOWN）',
    unknownIds.join(',') === 'D01:PARTIAL,D03:PARTIAL,D04:PARTIAL,D07:UNKNOWN,D14:CONTRACT_UNKNOWN', unknownIds.join(','));
  check('a/schema-note', '起算事件字段化 schema 注记在册（枚举以 zcode 槽位体系为准 + JC 换后端不换数据）',
    typeof presets?.start_event_schema?.note === 'string' && presets.start_event_schema.note.includes('zcode 引擎槽位体系') && presets.start_event_schema.note.includes('换后端不换数据'),
    String(presets?.start_event_schema?.note).slice(0, 80));

  // 正向：民事一审判决上诉期 15 日，锚 2025-09-28（周日，国庆前）→ 次日起算第 15 日=2025-10-13（周一，无顺延）
  const e1 = await call('POST', '/v1/juscite.deadline.law/evaluate', { event: 'S-APPEAL-CIVIL-J', anchor_date: '2025-09-28', now: '2025-10-05' });
  check('a/evaluate-positive', 'S-APPEAL-CIVIL-J@2025-09-28 → due=2025-10-13（次日15日）+ frozen_status=RULE_MAPPED + jc_slot=D01',
    e1?.due_date === '2025-10-13' && e1?.frozen_status === 'RULE_MAPPED' && e1?.evaluationRef?.jc_slot === 'D01',
    `due=${e1?.due_date} frozen=${e1?.frozen_status}`);
  check('a/evaluate-ref', '回执带 binding_version + source 逐字引文（jc-deadline-preset-binding/1 同形）',
    e1?.evaluationRef?.binding_version === 'jc-deadline-preset-binding/1' && String(e1?.evaluationRef?.source?.quote ?? '').includes('十五日内'),
    String(e1?.evaluationRef?.source?.quote ?? '').slice(0, 40));

  // 节假日顺延：答辩期 15 日锚 2025-09-20 → +15=2025-10-05（国庆）→ 顺延 2025-10-09
  const e2 = await call('POST', '/v1/juscite.deadline.law/evaluate', { event: 'D05', anchor_date: '2025-09-20', now: '2025-09-30' });
  check('a/postpone', 'D05@2025-09-20 → 基准 2025-10-05（国庆）顺延至 2025-10-09（notes 具名顺延轨迹）',
    e2?.due_date === '2025-10-09' && (e2?.notes ?? []).some((n) => n.includes('顺延至 2025-10-09')),
    `due=${e2?.due_date}`);

  // 工作日口径 + 跨国庆：仲裁受理 5 工作日锚 2026-09-25（周五）→ 2026-10-09（国庆后第 2 工作日）
  const e3 = await call('POST', '/v1/juscite.deadline.law/evaluate', { event: 'S-LAB-ACCEPT', anchor_date: '2026-09-25', now: '2026-09-25' });
  check('a/workdays', 'S-LAB-ACCEPT@2026-09-25 → 5 工作日=2026-10-09（休日不计入+2026 国庆包）', e3?.due_date === '2026-10-09', `due=${e3?.due_date}`);

  // UNKNOWN 具名拒算（DoD 断言面）：D07 → due_date=null + refusal.code=DEADLINE_PRESET_UNKNOWN
  const e4 = await call('POST', '/v1/juscite.deadline.law/evaluate', { event: 'D07', anchor_date: '2025-09-28', now: '2025-10-05' });
  check('a/unknown-refusal', 'UNKNOWN 具名拒算：D07 → due_date=null + frozen_status=UNKNOWN + refusal.code=DEADLINE_PRESET_UNKNOWN（零日期不硬造）',
    e4?.due_date === null && e4?.frozen_status === 'UNKNOWN' && e4?.refusal?.code === 'DEADLINE_PRESET_UNKNOWN',
    JSON.stringify({ due: e4?.due_date, frozen: e4?.frozen_status, refusal: e4?.refusal?.code }));
  const e5 = await call('POST', '/v1/juscite.deadline.law/evaluate', { event: 'D01', anchor_date: '2025-09-28', now: '2025-10-05' });
  check('a/partial-refusal', 'PARTIAL 具名拒算：D01 → DEADLINE_PRESET_PARTIAL + candidates 指向 S-APPEAL-CIVIL-J',
    e5?.due_date === null && e5?.frozen_status === 'PARTIAL' && e5?.refusal?.code === 'DEADLINE_PRESET_PARTIAL' && JSON.stringify(e5?.refusal?.candidates ?? []).includes('S-APPEAL-CIVIL-J'),
    JSON.stringify({ frozen: e5?.frozen_status, refusal: e5?.refusal?.code }));
  const e6 = await call('POST', '/v1/juscite.deadline.law/evaluate', { event: 'D14', anchor_date: '2025-09-28', now: '2025-10-05' });
  check('a/contract-unknown-refusal', 'CONTRACT_UNKNOWN 具名拒算：D14 → DEADLINE_PRESET_CONTRACT_UNKNOWN + 候选=通用期间面',
    e6?.due_date === null && e6?.frozen_status === 'CONTRACT_UNKNOWN' && e6?.refusal?.code === 'DEADLINE_PRESET_CONTRACT_UNKNOWN',
    JSON.stringify({ frozen: e6?.frozen_status, refusal: e6?.refusal?.code }));

  // 主体分叉拒算：S-LAB-SUE subject=employer_final → SUBJECT_REDIRECTED 零日期改指 S-LAB-REVOKE
  const e7 = await call('POST', '/v1/juscite.deadline.law/evaluate', { event: 'S-LAB-SUE', anchor_date: '2025-09-28', now: '2025-10-05', subject: 'employer_final' });
  check('a/subject-redirect', '主体分叉拒算：S-LAB-SUE employer_final → due_date=null + SUBJECT_REDIRECTED 改指 S-LAB-REVOKE',
    e7?.due_date === null && e7?.refusal?.code === 'SUBJECT_REDIRECTED' && (e7?.refusal?.reason ?? '').includes('S-LAB-REVOKE'),
    JSON.stringify({ refusal: e7?.refusal?.code }));
  // 欠薪在职例外：D12 subject=wage_arrears_employment_ongoing → 无普通截止候选（零日期非拒算）
  const e8 = await call('POST', '/v1/juscite.deadline.law/evaluate', { event: 'D12', anchor_date: '2025-09-28', now: '2025-10-05', subject: 'wage_arrears_employment_ongoing' });
  check('a/no-ordinary-deadline', '欠薪在职例外：D12 → due_date=null + NO_ORDINARY_DEADLINE（27 条 4 款具名）',
    e8?.due_date === null && e8?.no_ordinary_deadline?.code === 'NO_ORDINARY_DEADLINE',
    JSON.stringify({ due: e8?.due_date, code: e8?.no_ordinary_deadline?.code }));

  // 起算事件字段化 schema 拒算面：event 不在册 → 404 not_found（枚举闭集具名拒）
  const e9 = await call('POST', '/v1/juscite.deadline.law/evaluate', { event: 'SOME-BUSINESS-EVENT', anchor_date: '2025-09-28', now: '2025-10-05' });
  check('a/event-closure', '起算事件枚举闭集：event=任意业务事件 → not_found(404)（不在预设=具名拒）',
    e9?.code === 'not_found' && e9?.status === 404 && e9?.details?.engine_code === 'DEADLINE_PRESET_NOT_FOUND',
    JSON.stringify({ code: e9?.code, engine: e9?.details?.engine_code }));
  const e10 = await call('POST', '/v1/juscite.deadline.law/evaluate', { event: 'D05', now: '2025-10-05' });
  check('a/anchor-required', '锚点缺失 → validation_error(400) engine_code=ANCHOR_REQUIRED（锚点认定属法律判断须人工给定）',
    e10?.code === 'validation_error' && e10?.details?.engine_code === 'ANCHOR_REQUIRED', JSON.stringify({ engine: e10?.details?.engine_code }));
  const e11 = await call('POST', '/v1/juscite.deadline.law/evaluate', { event: 'D05', anchor_date: '2025-09-28' });
  check('a/now-required', 'now 缺失 → engine_code=NOW_REQUIRED（无时钟纪律：同输入同回执）',
    e11?.code === 'validation_error' && e11?.details?.engine_code === 'NOW_REQUIRED', JSON.stringify({ engine: e11?.details?.engine_code }));

  // HOLIDAY_YEAR_UNKNOWN（缺年度拒算，不外推不猜调休）
  const e12 = await call('POST', '/v1/juscite.deadline.law/evaluate', { event: 'S-LAB-ACCEPT', anchor_date: '2030-01-02', now: '2030-01-02' });
  check('a/holiday-year-unknown', '缺年度包 → engine_code=HOLIDAY_YEAR_UNKNOWN（2030 无国办通知包=拒算不外推）',
    e12?.code === 'validation_error' && e12?.details?.engine_code === 'HOLIDAY_YEAR_UNKNOWN', JSON.stringify({ engine: e12?.details?.engine_code }));
  const cal = await call('GET', '/v1/juscite.deadline.law/calendar');
  const calYears = (cal?.years ?? []).map((y) => y.year).join('/');
  check('a/calendar-versioned', `日历版本化随引擎带：calendar_version + 年度包 ${calYears}（逐年来源注记）`,
    typeof cal?.calendar_version === 'string' && calYears === '2025/2026/2027' && (cal?.years ?? []).every((y) => y.available === true && !!y.source?.notice),
    `calendar=${cal?.calendar_version} years=${calYears}`);

  // 通用期间（generic，非法律期限认定具名标注）
  const p1 = await call('POST', '/v1/juscite.deadline.law/period', { anchor_date: '2025-09-28', amount: 15, unit: 'day', now: '2025-10-05' });
  check('a/generic-period', '通用期间：PRODUCT_GENERIC + 回执具名「非法律期限认定」+ D14 CONTRACT_UNKNOWN 原样注记',
    p1?.frozen_status === 'PRODUCT_GENERIC' && String(p1?.evaluationRef?.note ?? '').includes('非法律期限认定'),
    String(p1?.evaluationRef?.note ?? '').slice(0, 60));
}

// ---------------------------------------------------------------------------
// 3) B 段：费用利息计算器族
// ---------------------------------------------------------------------------
console.log('== 3) legal-calc (B) ==');
{
  const reg = await call('GET', '/v1/juscite.legal.calc/registry');
  const ids = (reg?.calculators ?? []).map((c) => c.id);
  check('b/registry-closure', '计算器闭集 10 件（481 号令两件/迟延履行/经济补偿/加班/欠薪/违约金/分段利息/风险代理/大写）',
    ids.length === 10 && ids[0] === 'court_fee.court_fee' && ids[9] === 'amount.words', ids.join(','));
  check('b/u-slots-named', 'U 槽具名 UNKNOWN（不凑数）：u_slots_note 含 CALC_SCOPE_U0x_NAME_UNKNOWN',
    String(reg?.u_slots_note ?? '').includes('CALC_SCOPE_U0x_NAME_UNKNOWN'), String(reg?.u_slots_note ?? '').slice(0, 50));
  check('b/binding', 'binding_version=legalcalc-transition/1 + owner=product（JC 解挂 calc.* 同形回填）',
    reg?.binding_version === 'legalcalc-transition/1' && reg?.owner === 'product', JSON.stringify({ binding: reg?.binding_version }));

  // 分段累进手算值：12 万 = 50 + 9万×2.5% + 2万×2% = 50 + 2250 + 400 = 2700
  const c1 = await call('POST', '/v1/juscite.legal.calc/rpc', { method: 'court_fee.court_fee', params: { amount_yuan: '120000' } });
  check('b/court-fee-tiers', '诉讼费分段累进：120000 元 → 2700.00（50+2250+400，明细 3 段全展开）',
    c1?.total_yuan === '2700.00' && (c1?.breakdown ?? []).length === 3, `total=${c1?.total_yuan} rows=${(c1?.breakdown ?? []).length}`);
  // 简易程序减半：100 万 = 50 + 9万×2.5% + 10万×2% + 30万×1.5% + 50万×1% = 13800 → 减半 6900
  const c2 = await call('POST', '/v1/juscite.legal.calc/rpc', { method: 'court_fee.court_fee', params: { amount_yuan: '1000000', simplified: true } });
  check('b/court-fee-simplified', '简易程序减半：1000000 元 → total 13800.00 + simplified_half 6900.00（四舍五入到分）',
    c2?.total_yuan === '13800.00' && c2?.simplified_half_yuan === '6900.00', `total=${c2?.total_yuan} half=${c2?.simplified_half_yuan}`);
  // 保全上限：800 万 → 30+990+790万×0.5%=40520 超 5000 按 5000（14 条(二)但书）
  const c3 = await call('POST', '/v1/juscite.legal.calc/rpc', { method: 'court_fee.preservation', params: { amount_yuan: '8000000' } });
  check('b/preservation-cap', '保全费 5000 元上限：8000000 元（40520 超 5000）→ total=5000.00 + 但书说明行', c3?.total_yuan === '5000.00', `total=${c3?.total_yuan}`);
  // 迟延履行日万分之1.75：10 万×1.75/10000×365=6387.5
  const c4 = await call('POST', '/v1/juscite.legal.calc/rpc', { method: 'interest.delay', params: { principal_yuan: '100000', days: 365 } });
  check('b/delay-interest', '迟延履行加倍利息：100000×1.75/10000×365 → 6387.50（单次舍入到分）', c4?.total_yuan === '6387.50', `total=${c4?.total_yuan}`);
  // 经济补偿封顶：月薪 3 万/社平 8 千（封顶 2.4 万）→ 25 年工龄按 12 年封顶 N=2.4万×12=288000，2N=576000
  const c5 = await call('POST', '/v1/juscite.legal.calc/rpc', { method: 'labor.severance', params: { monthly_wage_yuan: '30000', avg_wage_yuan: '8000', hire_date: '2000-01-01', end_date: '2025-06-30', multiple: '2n' } });
  check('b/severance-cap-2n', '经济补偿三倍封顶+12 年：2N → 576000.00（47 条 2 款 notes 具名）',
    c5?.total_yuan === '576000.00' && (c5?.notes ?? []).some((n) => n.includes('12 年')), `total=${c5?.total_yuan}`);
  // 禁止风险代理（fail-closed 零上限数）
  const c6 = await call('POST', '/v1/juscite.legal.calc/rpc', { method: 'lawyer.contingency_fee', params: { amount_yuan: '3000000', case_type: '离婚纠纷' } });
  check('b/contingency-prohibited', '禁止风险代理拒算：离婚纠纷 → prohibited 含婚姻继承族 + refusal.code=CONTINGENCY_PROHIBITED + 零 cap_total（fail-closed）',
    (c6?.prohibited ?? []).some((l) => String(l).startsWith('婚姻继承案件')) && c6?.refusal?.code === 'CONTINGENCY_PROHIBITED' && c6?.cap_total_yuan === undefined,
    JSON.stringify({ prohibited: c6?.prohibited, refusal: c6?.refusal?.code }));
  // 冲突并列：非禁止案型 → cap_total + conflict_disclosure 双口径具名
  const c7 = await call('POST', '/v1/juscite.legal.calc/rpc', { method: 'lawyer.contingency_fee', params: { amount_yuan: '3000000', case_type: '合同纠纷' } });
  check('b/contingency-tiers', '风险代理五档（更严者）：300 万 → 100 万×18% + 200 万×15%=480000 上限 + 30% 口径冲突具名提示',
    c7?.cap_total_yuan === '480000.00' && String(c7?.conflict_disclosure ?? '').includes('30%'), `cap=${c7?.cap_total_yuan}`);
  // 金额大写：10230405.67 → 壹仟零贰拾叁万零肆佰零伍元陆角柒分
  const c8 = await call('POST', '/v1/juscite.legal.calc/rpc', { method: 'amount.words', params: { amount_yuan: '10230405.67' } });
  check('b/amount-words', '金额大写：10230405.67 → 壹仟零贰拾叁万零肆佰零伍元陆角柒分（F108 机制）',
    c8?.words === '壹仟零贰拾叁万零肆佰零伍元陆角柒分', `words=${c8?.words}`);
  // 大写上限具名拒（F108：9999 万亿）；1 亿亿=10000 万亿 超界
  const c9 = await call('POST', '/v1/juscite.legal.calc/rpc', { method: 'amount.words', params: { amount_yuan: '10000000000000000' } });
  check('b/words-overflow', '大写上限具名拒：1e16 元（10000 万亿>9999 万亿）→ engine_code=AMOUNT_WORDS_OVERFLOW（F108 边界）',
    c9?.code === 'validation_error' && c9?.details?.engine_code === 'AMOUNT_WORDS_OVERFLOW', JSON.stringify({ engine: c9?.details?.engine_code }));
  // 利率缺来源具名拒（RATE_REQUIRED；本件不内置 LPR）
  const c10 = await call('POST', '/v1/juscite.legal.calc/rpc', { method: 'interest.segmented', params: { principal_yuan: '100000', segments: [{ from: '2024-01-01', to: '2024-12-31' }] } });
  check('b/rate-required', '利率未提供具名拒：segmented 缺 annual_rate_percent → engine_code=RATE_REQUIRED（不内置 LPR）',
    c10?.code === 'validation_error' && c10?.details?.engine_code === 'RATE_REQUIRED', JSON.stringify({ engine: c10?.details?.engine_code }));
  // 闭集外方法具名拒
  const c11 = await call('POST', '/v1/juscite.legal.calc/rpc', { method: 'arbitrary.calc', params: {} });
  check('b/calc-not-found', '闭集外方法具名拒：arbitrary.calc → engine_code=CALC_NOT_FOUND（任意方法不在册=具名拒）',
    c11?.code === 'validation_error' && c11?.details?.engine_code === 'CALC_NOT_FOUND', JSON.stringify({ engine: c11?.details?.engine_code }));
  // 分段利息手算：10 万×3.85%×366/365=3850（2024 闰年 366 天）→ half-up 3850.00
  const c12 = await call('POST', '/v1/juscite.legal.calc/rpc', { method: 'interest.segmented', params: { principal_yuan: '100000', segments: [{ from: '2024-01-01', to: '2024-12-31', annual_rate_percent: '3.85', rate_source: '合成测试值' }] } });
  check('b/segmented-interest', '分段单利（365 日年化）：100000×3.85%×366/365 → 3850.0?（half-up 到分）+ 明细带利率来源列',
    /^3850\.0\d$/.test(String(c12?.total_yuan)) && (c12?.breakdown ?? [])[0]?.利率来源 === '合成测试值', `total=${c12?.total_yuan}`);
}

// ---------------------------------------------------------------------------
// 4) C 段：法条效力判定（真镜像动态挑行；as_of 窗口 + 引证闸三值）
// ---------------------------------------------------------------------------
console.log('== 4) law-library effectivity (C) ==');
{
  // 流式扫真镜像前 60000 行，按 SXX 态挑代表行（合成无涉；GB/T 原码原行）
  const picks = await new Promise((resolve) => {
    const rl = createInterface({ input: createReadStream(join(LCCC_ROOT, 'legal_documents.csv'), { encoding: 'utf8' }), crlfDelay: Infinity });
    let header = null; let first = true; let scanned = 0;
    const out = {};
    rl.on('line', (line) => {
      if (first) { first = false; header = line.replace(/^\uFEFF/, '').split(','); return; }
      if (++scanned > 60000) { rl.close(); return; }
      const cells = line.split(',');
      const row = {}; header.forEach((h, i) => { row[h] = cells[i] ?? ''; });
      const sxx = row.SXX ?? ''; const de18 = row.DE_01018 ?? ''; const sxrq = row.SXRQ ?? '';
      if (!/^1\.2\.156\.3005\.6-\d{31}$/.test(row.WJBS ?? '')) return;
      if (!out.valid && sxx === '01' && sxx === de18 && /^\d{8}$/.test(sxrq)) out.valid = row;
      if (!out.notyet && sxx === '02' && sxx === de18) out.notyet = row;
      if (!out.modified && sxx === '03' && sxx === de18) out.modified = row;
      if (!out.abolished && sxx === '04' && sxx === de18) out.abolished = row;
      if (!out.expired && sxx === '05' && sxx === de18) out.expired = row;
      if (!out.conflict && sxx && de18 && sxx !== de18) out.conflict = row;
    });
    rl.on('close', () => resolve(out));
  });
  const pickCount = Object.keys(picks).length;
  check('c/picks-found', `真镜像挑行：${pickCount}/6 态在位（valid 必须在位；其余视镜像构成，不足=该分支具名 SKIP 不伪造）`,
    !!picks.valid && pickCount >= 2, Object.keys(picks).join(','));

  if (picks.valid) {
    const w = picks.valid;
    const asOf = '20200601';
    const eff = await call('GET', `/v1/juscite.law.library/effectivity?wjbs=${encodeURIComponent(w.WJBS)}&as_of=${asOf}`);
    const wantWin = (w.SXRQ <= asOf && !(w.SHXRQ && asOf >= w.SHXRQ)) ? 'yes' : 'no';
    check('c/effectivity-window', `有效件 ${w.WJBS.slice(-16)}…：as_of=20200601 → window=${wantWin} + signs_current=${wantWin === 'yes'}（SXRQ<=as_of<SHXRQ 推导）`,
      eff?.status_label === '有效' && eff?.in_force_window === wantWin && eff?.signs_current === (wantWin === 'yes'),
      JSON.stringify({ label: eff?.status_label, win: eff?.in_force_window, cur: eff?.signs_current }));
    const gate = await call('GET', `/v1/juscite.law.library/citation-gate?wjbs=${encodeURIComponent(w.WJBS)}&as_of=${asOf}`);
    check('c/gate-allowed', wantWin === 'yes' ? '引证闸 ALLOWED：有效+窗口内 → CURRENT_IN_FORCE_CITABLE + signs_current=true' : '引证闸 BLOCKED：有效但窗口未到 → NOT_YET_IN_FORCE_AT_AS_OF',
      wantWin === 'yes' ? (gate?.decision === 'ALLOWED' && gate?.code === 'CURRENT_IN_FORCE_CITABLE' && gate?.signs_current === true)
                        : (gate?.decision === 'BLOCKED' && gate?.code === 'NOT_YET_IN_FORCE_AT_AS_OF'),
      JSON.stringify({ decision: gate?.decision, code: gate?.code, cur: gate?.signs_current }));
    // 窗口未到分支：as_of=19900101（施行日前）
    const gate2 = await call('GET', `/v1/juscite.law.library/citation-gate?wjbs=${encodeURIComponent(w.WJBS)}&as_of=19900101`);
    check('c/gate-before-effective', '引证闸 BLOCKED（施行日前）：as_of=19900101 → NOT_YET_IN_FORCE_AT_AS_OF + signs_current=false',
      gate2?.decision === 'BLOCKED' && gate2?.code === 'NOT_YET_IN_FORCE_AT_AS_OF' && gate2?.signs_current === false,
      JSON.stringify({ decision: gate2?.decision, code: gate2?.code }));
  }
  for (const [key, label] of [['abolished', '已废止'], ['modified', '已修改'], ['expired', '已失效']]) {
    const row = picks[key];
    if (!row) { console.log(`SKIP [c/gate-${key}] 镜像前 60000 行无 ${label}（SXX ${key === 'abolished' ? '04' : key === 'modified' ? '03' : '05'}）代表行——具名跳过不伪造`); continue; }
    const gate = await call('GET', `/v1/juscite.law.library/citation-gate?wjbs=${encodeURIComponent(row.WJBS)}&as_of=20200601`);
    check(`c/gate-${key}`, `引证闸 BLOCKED（${label} 恒不许引）：decision=BLOCKED（${key === 'abolished' ? 'ABOLISHED' : 'SUPERSEDED'}_NOT_CITABLE）`,
      gate?.decision === 'BLOCKED' && (gate?.code === 'ABOLISHED_NOT_CITABLE' || gate?.code === 'SUPERSEDED_NOT_CITABLE') && gate?.signs_current === false,
      JSON.stringify({ decision: gate?.decision, code: gate?.code }));
  }
  if (picks.notyet) {
    const row = picks.notyet;
    const gate = await call('GET', `/v1/juscite.law.library/citation-gate?wjbs=${encodeURIComponent(row.WJBS)}&as_of=20200601`);
    check('c/gate-notyet', '引证闸：尚未施行件（SXX=02）→ decision=BLOCKED|UNKNOWN（按窗口可定性，NOT_YET 或 STATUS_WINDOW_CONFLICT）',
      gate?.decision === 'BLOCKED' || gate?.decision === 'UNKNOWN', JSON.stringify({ decision: gate?.decision, code: gate?.code, label: gate?.status_label }));
  } else {
    console.log('SKIP [c/gate-notyet] 镜像前 60000 行无 SXX=02 代表行——具名跳过不伪造');
  }
  if (picks.conflict) {
    const row = picks.conflict;
    const gate = await call('GET', `/v1/juscite.law.library/citation-gate?wjbs=${encodeURIComponent(row.WJBS)}&as_of=20200601`);
    check('c/gate-conflict', '引证闸 UNKNOWN（SXX≠DE_01018 冲突不签现行）：decision=UNKNOWN + FACE_STRUCTURAL_GAP_FAIL_CLOSED',
      gate?.decision === 'UNKNOWN' && String(gate?.code ?? '').startsWith('FACE_STRUCTURAL_GAP_FAIL_CLOSED'),
      JSON.stringify({ decision: gate?.decision, code: gate?.code }));
  } else {
    console.log('SKIP [c/gate-conflict] 镜像前 60000 行无 SXX≠DE_01018 冲突行——具名跳过不伪造');
  }
  // 缺 as_of → UNKNOWN fail-closed（不签现行）
  if (picks.valid) {
    const gate = await call('GET', `/v1/juscite.law.library/citation-gate?wjbs=${encodeURIComponent(picks.valid.WJBS)}`);
    check('c/gate-no-as-of', '缺 as_of → UNKNOWN：AS_OF_REQUIRED_FAIL_CLOSED（时点定位不可做不签现行）+ signs_current=false',
      gate?.decision === 'UNKNOWN' && gate?.code === 'AS_OF_REQUIRED_FAIL_CLOSED' && gate?.signs_current === false,
      JSON.stringify({ decision: gate?.decision, code: gate?.code }));
  }
  // 假 WJBS → UNKNOWN NOT_FOUND（具名缺口不编造）
  const gateMiss = await call('GET', '/v1/juscite.law.library/citation-gate?wjbs=1.2.156.3005.6-0000000000100019821204999999999&as_of=20200601');
  check('c/gate-not-found', '未命中 → decision=UNKNOWN + NOT_FOUND_UNKNOWN（不编造）',
    gateMiss?.decision === 'UNKNOWN' && String(gateMiss?.code ?? '').startsWith('NOT_FOUND_UNKNOWN'),
    JSON.stringify({ decision: gateMiss?.decision, code: gateMiss?.code }));
  // replacement 恒 unknown（legal_relations 空表不编造）
  if (picks.valid) {
    const eff = await call('GET', `/v1/juscite.law.library/effectivity?wjbs=${encodeURIComponent(picks.valid.WJBS)}&as_of=20200601`);
    check('c/replacement-unknown', '替代链恒 unknown：replacement=unknown + reason=legal_relations 空表（不编造替代链）',
      eff?.replacement === 'unknown' && String(eff?.replacement_reason ?? '').includes('legal_relations'),
      JSON.stringify({ replacement: eff?.replacement }));
  }
}

// ---------------------------------------------------------------------------
// 5) D 段：zcode 原件同输入对拍（检出在位才跑；缺席具名 SKIP）
// ---------------------------------------------------------------------------
console.log('== 5) zcode equivalence (D) ==');
{
  const oldDeadline = join(ZCODE_ROOT, 'tools', 'bridge', 'deadline_service.mjs');
  const oldCalc = join(ZCODE_ROOT, 'tools', 'bridge', 'legal_calc_service.mjs');
  if (existsSync(oldDeadline) && existsSync(oldCalc)) {
    const oldDl = (await import(pathToFileURL(oldDeadline).href)).createDeadlineService({});
    const mine = await imp('modules/deadline-law.js');
    const oldCalcSvc = (await import(pathToFileURL(oldCalc).href)).createLegalCalcService();
    const myCalc = await imp('modules/legal-calc.js');
    const anchors = ['2025-09-28', '2025-09-26', '2025-04-30', '2025-01-27', '2025-12-20', '2026-02-10', '2025-06-01', '2025-08-31', '2026-09-25'];
    const presetIds = oldDl.presets().presets.map((p) => p.preset_id);
    let dMismatch = 0; let dCases = 0;
    for (const pid of presetIds) {
      for (const a of anchors.slice(0, 4)) {
        const o = oldDl.evaluatePreset({ preset_id: pid, anchor_date: a, now: '2025-10-05' });
        const n = mine.evaluatePreset({ preset_id: pid, anchor_date: a, now: '2025-10-05' });
        dCases += 1;
        if (JSON.stringify(o.due_date) !== JSON.stringify(n.due_date) || o.frozen_status !== n.frozen_status) {
          dMismatch += 1; console.log(`DL-DIFF ${pid}@${a} old=${o.due_date}/${o.frozen_status} new=${n.due_date}/${n.frozen_status}`);
        }
      }
    }
    check('d/deadline-equiv', `期限引擎同输入同回执：${dCases} 用例（27 预设×4 锚点）due_date+frozen_status 全等`, dMismatch === 0, `mismatch=${dMismatch}`);
    const calcCases = [
      ['court_fee.court_fee', { amount_yuan: '120000' }],
      ['court_fee.preservation', { amount_yuan: '800000' }],
      ['interest.delay', { principal_yuan: '100000', days: 365 }],
      ['labor.severance', { monthly_wage_yuan: '30000', avg_wage_yuan: '8000', hire_date: '2000-01-01', end_date: '2025-06-30', multiple: '2n' }],
      ['labor.overtime', { monthly_wage_yuan: '9000', weekday_hours: 10, rest_hours: 8, holiday_hours: 4 }],
      ['labor.wage_arrears', { owed_yuan: '20000', paid_yuan: '15000' }],
      ['civil.penalty', { base_yuan: '500000', per: 'day', day_rate_percent: '0.05', days: 90 }],
      ['interest.segmented', { principal_yuan: '100000', segments: [{ from: '2024-01-01', to: '2024-12-31', annual_rate_percent: '3.85', rate_source: '合成测试值' }] }],
      ['lawyer.contingency_fee', { amount_yuan: '3000000', case_type: '合同纠纷' }],
      ['amount.words', { amount_yuan: '10230405.67' }],
    ];
    let cMismatch = 0;
    for (const [method, params] of calcCases) {
      const o = oldCalcSvc.rpc(method, params);
      const n = myCalc.calcRpc(method, params);
      if (JSON.stringify(o) !== JSON.stringify(n)) { cMismatch += 1; console.log(`CALC-DIFF ${method}`); }
    }
    check('d/calc-equiv', `费用计算器同输入同回执：${calcCases.length} 用例全回执 JSON 逐字节等值（含规则源注记）`, cMismatch === 0, `mismatch=${cMismatch}`);
    check('d/registry-equiv', `registry 全等（闭集+规则源+U 槽注记）`, JSON.stringify(oldCalcSvc.registry()) === JSON.stringify(myCalc.calcRegistry()), '');
  } else {
    check('d/zcode-skip', 'zcode 检出缺席 → 对拍段具名 SKIP（不算失败；检出='.concat(String(existsSync(ZCODE_ROOT)), '）'), true, ZCODE_ROOT);
  }
}

// ---------------------------------------------------------------------------
// 6) E 段：stub runtime spawn（真装配链 HTTP 全链）
// ---------------------------------------------------------------------------
console.log('== 6) stub runtime spawn (E) ==');
{
  const { spawnRt } = await import('./rig.mjs');
  const rt = spawnRt({ port: 0, extraEnv: { JUSCITE_LAW_MIRROR_ROOT: LCCC_ROOT } });
  try {
    const ready = await waitReady(rt, 30000);
    if (ready) {
      try {
        const bound = JSON.parse(ready);
        if (Number.isFinite(bound?.port) && bound.port > 0) rt.base = `http://127.0.0.1:${bound.port}`;
      } catch { /* readyLine 非 JSON 保持原 base */ }
    }
    if (check('e/ready', 'stub runtime 起服就绪（JUSCITE_READY）', Boolean(ready), ready ? rt.base : `stderr=${rt.stderr.slice(-160)}`)) {
      const p = await req(rt, '/v1/juscite.deadline.law/presets');
      check('e/http-presets', 'HTTP 全链：GET /presets → 200 + total=27（serve-entry 真装配序含新模块段）', p.status === 200 && p.json?.total === 27, `status=${p.status} total=${p.json?.total}`);
      const ev = await req(rt, '/v1/juscite.deadline.law/evaluate', { method: 'POST', body: { event: 'D07', anchor_date: '2025-09-28', now: '2025-10-05' } });
      check('e/http-refusal', 'HTTP 全链：POST /evaluate D07 → 200 拒算回执（due_date=null + DEADLINE_PRESET_UNKNOWN）',
        ev.status === 200 && ev.json?.due_date === null && ev.json?.refusal?.code === 'DEADLINE_PRESET_UNKNOWN', JSON.stringify({ status: ev.status, refusal: ev.json?.refusal?.code }));
      const reg = await req(rt, '/v1/juscite.legal.calc/registry');
      check('e/http-registry', 'HTTP 全链：GET /legal.calc/registry → 200 + 10 计算器', reg.status === 200 && (reg.json?.calculators ?? []).length === 10, `status=${reg.status}`);
      const rpc = await req(rt, '/v1/juscite.legal.calc/rpc', { method: 'POST', body: { method: 'court_fee.court_fee', params: { amount_yuan: '120000' } } });
      check('e/http-rpc', 'HTTP 全链：POST /legal.calc/rpc → 200 + total=2700.00（BigInt 整数分全链）', rpc.status === 200 && rpc.json?.total_yuan === '2700.00', `status=${rpc.status} total=${rpc.json?.total_yuan}`);
      // 效力 face HTTP：取镜像首行 WJBS
      const docs = await req(rt, '/v1/juscite.law.library/documents?limit=1');
      const wjbs = docs.json?.documents?.[0]?.WJBS;
      if (check('e/http-docs', 'HTTP 全链：GET /documents?limit=1 → 200（镜像可达）', docs.status === 200 && !!wjbs, `status=${docs.status}`)) {
        const eff = await req(rt, `/v1/juscite.law.library/effectivity?wjbs=${encodeURIComponent(wjbs)}&as_of=20200601`);
        check('e/http-effectivity', 'HTTP 全链：GET /effectivity → 200 + status_label ∈ 5 值闭集（真镜像真行）',
          eff.status === 200 && ['有效', '尚未施行', '已修改', '已废止', '已失效', 'unknown'].includes(eff.json?.status_label),
          `status=${eff.status} label=${eff.json?.status_label}`);
      }
    }
  } finally {
    cleanupRt(rt);
  }
}

process.exit(finish('probe-b5a-legal-integration'));
