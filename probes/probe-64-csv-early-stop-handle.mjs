#!/usr/bin/env node
/**
 * probe-64-csv-early-stop-handle — PIT #64（RV-17）票面验收：法规 CSV 提前结束
 * 不再只关 readline——输入 ReadStream 在早停/错误路径显式 destroy，句柄归零。
 *
 * 票面锚（L2A-03）：readCsvHead/findDocumentById 早停后 rl.close 只暂停不销毁，
 * createReadStream fd 滞留——12 次 readCsvHead+12 次 find 后 /proc/self/fd 句柄
 * 0→12→24。修法（runtime/src/modules/law-library.ts）：四处早停函数
 * （readCsvHead/findDocumentById/findDocumentByKey/scanCsvRows）保留 input 引用，
 * 早停路径 rl.close()+emit('close') 后 input.destroy()，error 路径 destroy+reject；
 * 正常 EOF 仍由流自行关闭。
 *
 * 探测面（Windows 无 /proc/self/fd；POSIX-delete 语义下 unlink 探测失效——本机
 * 实验实锤）：子进程 module.registerHooks 把 law-library 模块的 'node:fs' import
 * 重定向到追踪 wrapper（createReadStream 记录实例），早停调用后逐实例检
 * destroyed/fd——缺陷形态=destroyed=false 且 fd 恒为数字（修复前老 dist 实验
 * 锚：3 次早停 → destroyed=[false,false,false]、fd=[3,4,5]，2026-11-25 本机），
 * 修复形态=全部 destroyed=true 且 fd=null（句柄数归零）。DoD 第二支：多行 CSV
 * （跨物理行引号逻辑行）、命中行字段、错误传播、全量 EOF 读不变。
 *
 * 运行：node probes/probe-64-csv-early-stop-handle.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
const RT_BUILD = join(RUNTIME, `.probe-dist-64-${process.pid}`);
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
  process.exit(finish('probe-64-csv-early-stop-handle'));
}
const TMP = mkdtempSync(join(tmpdir(), 'probe-64-'));
process.on('exit', () => {
  if (process.env.PROBE64_KEEP) { console.log(`PROBE64_KEEP: RT_BUILD=${RT_BUILD} TMP=${TMP}`); return; }
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* best effort */ }
});

// ---------------------------------------------------------------------------
// 2) 追踪夹具：wrapper + resolve hook + 子脚本（law-library 的 node:fs → wrapper）
// ---------------------------------------------------------------------------
console.log('== 2) tracking fixtures ==');
const BUILD_URL = pathToFileURL(join(RT_BUILD, 'modules', 'law-library.js')).href;
writeFileSync(join(TMP, 'wrap-fs.mjs'), [
  "import * as realFs from 'node:fs';",
  'export const tracked = [];',
  'export function createReadStream(path, opts) {',
  '  const s = realFs.createReadStream(path, opts);',
  '  tracked.push(s);',
  '  return s;',
  '}',
  "export * from 'node:fs';",
].join('\n'));
writeFileSync(join(TMP, 'reg.mjs'), [
  "import { registerHooks } from 'node:module';",
  'registerHooks({',
  '  resolve(specifier, context, nextResolve) {',
  "    if (specifier === 'node:fs' && String(context.parentURL ?? '').includes('law-library')) {",
  "      return { url: new URL('./wrap-fs.mjs', import.meta.url).href, shortCircuit: true };",
  '    }',
  '    return nextResolve(specifier, context);',
  '  },',
  '});',
].join('\n'));
const CHILD = [
  "import { tracked } from './wrap-fs.mjs';",
  `const ll = await import(${JSON.stringify(BUILD_URL)});`,
  'const { readCsvHead, findDocumentById, findDocumentByKey } = ll;',
  "const { mkdtempSync, writeFileSync } = await import('node:fs');",
  "const { tmpdir } = await import('node:os');",
  "const { join } = await import('node:path');",
  'const sleep = (ms) => new Promise((r) => setTimeout(r, ms));',
  '',
  "const dir = mkdtempSync(join(tmpdir(), 'probe64-mirror-'));",
  '// 合成 CSV：首数据行=跨物理行引号逻辑行（早停发生在逻辑行收口）；中部=命中行',
  'const rows = ["WJBS,BT,NOTE"];',
  `rows.push('"SYN64HEAD","跨行\\n引号标题（逻辑行）","first"');`,
  'for (let i = 0; i < 3000; i++) rows.push(`SYN64ROW${i},填充行${i},x`);',
  "rows.push('SYN64TGT,标题命中六四,tgt-row');",
  "writeFileSync(join(dir, 'legal_documents.csv'), rows.join('\\n') + '\\n');",
  '',
  'const out = { calls: 0 };',
  'try {',
  '  // 12 × readCsvHead 早停（票面 12 次）',
  "  for (let i = 0; i < 12; i++) { await readCsvHead(dir, 'legal_documents.csv', 1); out.calls++; }",
  '  // 6 × findDocumentById + 6 × findDocumentByKey 早停（票面 12 次 find）',
  "  for (let i = 0; i < 6; i++) { const r = await findDocumentById(dir, 'legal_documents.csv', 'SYN64TGT'); if (i === 0) out.findByIdOk = r && r.WJBS === 'SYN64TGT' && r.BT === '标题命中六四' && r.NOTE === 'tgt-row'; out.calls++; }",
  "  for (let i = 0; i < 6; i++) { const r = await findDocumentByKey(dir, 'SYN64TGT'); if (i === 0) out.findByKeyOk = r && r.WJBS === 'SYN64TGT'; out.calls++; }",
  "  out.trackedAfterCalls = tracked.length; // 24 次早停段（票面 0→12→24 锚）后即刻计数",
  "  const t = await findDocumentByKey(dir, '标题命中六四');",
  "  out.findByKeyTitleOk = t && t.WJBS === 'SYN64TGT' && t.BT === '标题命中六四';",
  '  // 多行 CSV 首行（跨物理行逻辑行）与字段 zip 正确性',
  '  const head = await readCsvHead(dir, "legal_documents.csv", 2);',
  "  out.headerOk = JSON.stringify(head.header) === JSON.stringify(['WJBS', 'BT', 'NOTE']);",
  "  out.multilineOk = head.rows.length === 2 && head.rows[0].WJBS === 'SYN64HEAD' && head.rows[0].BT.includes('引号标题（逻辑行）') && head.rows[1].WJBS === 'SYN64ROW0';",
  '  // 全量 EOF 读（maxRows 超总数）不变',
  '  const all = await readCsvHead(dir, "legal_documents.csv", 100000);',
  '  out.fullEofOk = all.rows.length === 3002;',
  '  // 错误传播：缺文件 → reject（不静默收敛）',
  "  out.missingRejects = await readCsvHead(dir, 'absent.csv', 1).then(() => false, (e) => String(e).includes('ENOENT'));",
  '  // settle 窗口：destroy 的 close 落地',
  '  await sleep(150);',
  '  out.tracked = tracked.length;',
  '  out.leaked = tracked.filter((s) => !s.destroyed || typeof s.fd === "number").length;',
  '  out.destroyedAll = tracked.every((s) => s.destroyed === true);',
  '  out.fdAllNull = tracked.every((s) => s.fd === null);',
  '  out.ok = true;',
  '} catch (e) {',
  '  out.ok = false;',
  '  out.err = String(e && e.stack ? e.stack : e).slice(0, 800);',
  '}',
  "console.log('__RESULT__' + JSON.stringify(out));",
  'process.exit(0);',
].join('\n');
writeFileSync(join(TMP, 'child.mjs'), CHILD);

console.log('== 3) child run: 24 early-stop calls under fs-tracking hook ==');
const run = spawnSync(process.execPath, ['--import', pathToFileURL(join(TMP, 'reg.mjs')).href, join(TMP, 'child.mjs')], {
  encoding: 'utf8', timeout: 120_000, cwd: REPO_ROOT
});
const line = (run.stdout ?? '').split('\n').find((l) => l.startsWith('__RESULT__'));
let out = null;
try { out = line ? JSON.parse(line.slice('__RESULT__'.length)) : null; } catch { out = null; }
if (!check('child/run', '追踪子进程运行成功（exit 0 且产出结果）', run.status === 0 && out && out.ok === true, `status=${run.status} err=${out?.err ?? ''} stdout=${(run.stdout ?? '').slice(-400)} stderr=${(run.stderr ?? '').slice(0, 400)}`)) {
  process.exit(finish('probe-64-csv-early-stop-handle'));
}
check('child/functional', '功能回归：多行 CSV/命中行/标题双形/EOF 全量/错误传播全部不变', [out.findByIdOk, out.findByKeyOk, out.findByKeyTitleOk, out.headerOk, out.multilineOk, out.fullEofOk, out.missingRejects].every(Boolean), JSON.stringify(out).slice(0, 300));

console.log('== 4) 票面锚：24 次早停后句柄数归零 ==');
check('64/tracked-24', '12 次 readCsvHead+12 次 find 全部经追踪 wrapper（早停段后即刻 24 实例；28=24+4 功能读）', out.trackedAfterCalls === 24, `trackedAfterCalls=${out.trackedAfterCalls} tracked=${out.tracked}`);
check('64/leak-zero', '句柄滞留归零：destroyed=true 且 fd=null ×24（缺陷形态=destroyed=false+fd 数字，老 dist 实验锚）', out.leaked === 0, `leaked=${out.leaked}`);
check('64/destroyed-all', '全部实例 destroyed=true', out.destroyedAll === true);
check('64/fd-null-all', '全部实例 fd=null（fd 已释放）', out.fdAllNull === true);

console.log('== 5) W 钉：实现面具名 ==');
{
  const src = [read(join(RT_SRC, 'modules', 'law-library.ts')), read(join(RT_SRC, 'modules', 'law-library', 'csv-mirror.ts'))].join('\n');
  const destroys = (src.match(/input\.destroy\(\);/g) ?? []).length;
  check('pin/destroy-sites', '共享早停 CSV 流式读取器 input.destroy() 在位（早停 + error 路径全覆盖）', destroys >= 2, `destroy calls=${destroys}`);
  check('pin/input-ref', '共享 CSV 读取器保留输入流引用（const input = createReadStream）', /const input = createReadStream/.test(src));
}

process.exit(finish('probe-64-csv-early-stop-handle'));
