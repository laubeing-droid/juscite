#!/usr/bin/env node
/**
 * probe-67-deadline-ongoing-subject-first — PIT #67（RV-20）票面验收：主体分叉
 * 前置于日期计算——在职欠薪分支先出「无普通截止日」具名返回，不再先算虚构
 * 届满日被未核准年份假期包（HOLIDAY_YEAR_UNKNOWN）误拦。
 *
 * 票面锚（L2A-06）：evaluatePreset D12 + anchor=2023-01-01 +
 * subject=wage_arrears_employment_ongoing + now=2026-11-21 → 原抛
 * HOLIDAY_YEAR_UNKNOWN（2024 无假期包，届满年 2024 的顺延先跑）；同入参加
 * no_postpone=true 却能返回 NO_ORDINARY_DEADLINE=错误发生在不应先执行的
 * 顺延路径。本应无普通截止日（调解仲裁法 27 条 4 款）。
 *
 * 修法（runtime/src/modules/deadline-law.ts）：evaluatePreset 主体分叉块
 * （labor_sue_subject/wage_arrears_exception）整体前移到通用期间计算之前；
 * 不扩展未核准年份日历、不把未知日历当工作日（general 分支 2023 锚仍具名拒）。
 *
 * 运行：node probes/probe-67-deadline-ongoing-subject-first.mjs（全绿 exit 0）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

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
const RT_BUILD = join(RUNTIME, `.probe-dist-67-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

console.log('== 1) fresh tsc build of HEAD runtime source ==');
if (!existsSync(RT_TSC)) { console.error('FAIL: runtime typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [RT_TSC, '-p', join(RUNTIME, 'tsconfig.json'), '--outDir', RT_BUILD], {
  cwd: RUNTIME, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-67-deadline-ongoing-subject-first'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const { evaluatePreset, DeadlineLawError, HOLIDAY_UNKNOWN_CODE } = await import(pathToFileURL(join(RT_BUILD, 'modules', 'deadline-law.js')).href);
const errOf = (fn) => { try { return { out: fn() }; } catch (e) { return { err: e }; } };

console.log('== 2) 票面锚：在职欠薪 2023 锚 → NO_ORDINARY_DEADLINE ==');
{
  const r = errOf(() => evaluatePreset({ preset_id: 'D12', anchor_date: '2023-01-01', subject: 'wage_arrears_employment_ongoing', now: '2026-11-21' }));
  check('67/anchor-ongoing', '在职欠薪不再被 HOLIDAY_YEAR_UNKNOWN 误拦', !r.err, String(r.err));
  check('67/anchor-code', 'no_ordinary_deadline.code=NO_ORDINARY_DEADLINE（票面锚）', r.out?.no_ordinary_deadline?.code === 'NO_ORDINARY_DEADLINE', JSON.stringify(r.out?.no_ordinary_deadline)?.slice(0, 120));
  check('67/anchor-zero-date', 'due_date=null（具名输出零日期，非拒算）', r.out?.due_date === null, String(r.out?.due_date));
  check('67/anchor-frozen', 'frozen_status=RULE_MAPPED（在案规则，非冻结拒算）', r.out?.frozen_status === 'RULE_MAPPED', r.out?.frozen_status);
}
console.log('== 3) no_postpone 对照（原已通的路径保持一致）==');
{
  const r = errOf(() => evaluatePreset({ preset_id: 'D12', anchor_date: '2023-01-01', subject: 'wage_arrears_employment_ongoing', now: '2026-11-21', no_postpone: true }));
  check('67/no-postpone-same', 'no_postpone=true 路径结果一致（NO_ORDINARY_DEADLINE/null）', !r.err && r.out?.no_ordinary_deadline?.code === 'NO_ORDINARY_DEADLINE' && r.out?.due_date === null, String(r.err ?? r.out?.no_ordinary_deadline?.code));
}
console.log('== 4) fail-closed 面：不借修复扩展日历 ==');
{
  const r = errOf(() => evaluatePreset({ preset_id: 'D12', anchor_date: '2023-01-01', now: '2026-11-21' }));
  check('67/general-still-unknown', 'subject 缺省（general）2023 锚仍 HOLIDAY_YEAR_UNKNOWN 具名拒（未核准年份日历不扩展）', r.err instanceof DeadlineLawError && r.err.code === HOLIDAY_UNKNOWN_CODE, String(r.err));
  const bad = errOf(() => evaluatePreset({ preset_id: 'D12', anchor_date: '2023-01-01', subject: 'bogus', now: '2026-11-21' }));
  check('67/bad-subject-first', '非法 subject → SUBJECT_INVALID 先于日历运行（原序=先抛 HOLIDAY_YEAR_UNKNOWN）', bad.err instanceof DeadlineLawError && bad.err.code === 'SUBJECT_INVALID', String(bad.err));
  const emp = errOf(() => evaluatePreset({ preset_id: 'S-LAB-SUE', anchor_date: '2023-01-01', subject: 'employer_final', now: '2026-11-21' }));
  check('67/employer-redirect', 'employer_final → SUBJECT_REDIRECTED 拒出日期（先于日历，2023 锚不再碰假期包）', !emp.err && emp.out?.refusal?.code === 'SUBJECT_REDIRECTED' && emp.out?.due_date === null, String(emp.err ?? emp.out?.refusal?.code));
}
console.log('== 5) 回归：有效年份日期面不回退 ==');
{
  const ok = errOf(() => evaluatePreset({ preset_id: 'D12', anchor_date: '2026-01-01', now: '2026-11-21' }));
  check('67/valid-year', '2026 锚 general 正常出届满日（2027 假期包在册，顺延面原样）', !ok.err && /^\d{4}-\d{2}-\d{2}$/.test(ok.out?.due_date ?? '') && typeof ok.out?.evaluationRef?.remaining_days_to_now === 'number', `${ok.err ?? ''}/${ok.out?.due_date}`);
  const after = errOf(() => evaluatePreset({ preset_id: 'D12', anchor_date: '2026-01-01', subject: 'wage_arrears_after_termination', now: '2026-11-21' }));
  check('67/after-term-note', 'after_termination 注记在 notes 首位（unshift 语义保持）', !after.err && String(after.out?.notes?.[0]).includes('wage_arrears_after_termination'), JSON.stringify(after.out?.notes)?.slice(0, 100));
  const sue = errOf(() => evaluatePreset({ preset_id: 'S-LAB-SUE', anchor_date: '2026-01-01', subject: 'labor', now: '2026-11-21' }));
  check('67/s-lab-sue', 'S-LAB-SUE labor 正常出 15 日起诉届满日（主体注记首位）', !sue.err && typeof sue.out?.due_date === 'string' && String(sue.out?.notes?.[0]).includes('subject=labor'), `${sue.err ?? ''}/${sue.out?.due_date}`);
  const incl = errOf(() => evaluatePreset({ preset_id: 'D12', anchor_date: '2026-11-01', now: '2026-11-21', no_postpone: true }));
  check('67/no-postpone-note', 'no_postpone 注记语义原样（「节假日不顺延」）', !incl.err && incl.out?.notes?.some((n) => n.includes('节假日不顺延')), JSON.stringify(incl.out?.notes)?.slice(0, 120));
}
console.log('== 6) W 钉：实现面具名 ==');
{
  const src = read(join(RUNTIME, 'src', 'modules', 'deadline-law.ts'));
  const subjectIdx = src.indexOf('主体分叉（#67 前置');
  const periodIdx = src.indexOf('通用期间计算（起算日+期间类型→届满日+顺延）');
  check('pin/order', '主体分叉块先于通用期间计算（源码序钉）', subjectIdx >= 0 && periodIdx > subjectIdx, `subject@${subjectIdx} period@${periodIdx}`);
  check('pin/marker', '#67 注记在源码面', src.includes('#67 前置'));
  check('pin/no-calendar-touch', '在职欠薪返回块内不触碰日历（无 legalCalendar 调用）', (() => { const i = src.indexOf("subject === 'wage_arrears_employment_ongoing'"); const blk = src.slice(i, src.indexOf('wage_arrears_after_termination', i)); return !blk.includes('legalCalendar.'); })(), 'block-scanned');
}
process.exit(finish('probe-67-deadline-ongoing-subject-first'));
