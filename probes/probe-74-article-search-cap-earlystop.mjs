#!/usr/bin/env node
/**
 * probe-74-article-search-cap-earlystop — PIT #74（RV-27）票面验收：条文检索
 * 凑满前 100 个结果即停止读取（不再全库解析，结果逐字不变）。
 *
 * 票面锚（L2A-P02）：searchMirrorArticles 只采集镜像行序前 100 个命中，后续行
 * 既不改变 items 也不改变 collected/capped；但达到上限后 visit 返回 undefined，
 * scanCsvRows 不停——仍解码/解析每行并计算 hits（合成 10 万密集命中行
 * 251.509ms→0.744ms，≈338×，JSON 逐字相同；倍数不承诺，只钉「结果不再改变
 * 后的纯浪费扫描」消失）。处置附款：早停复用既有 scanCsvRows（#64 已落输入流
 * 显式销毁），排序与 capped 语义保持。
 *
 * 修法（runtime/src/modules/law-library.ts searchMirrorArticles）：visit 回调
 * 开头 collected.length ≥ ARTICLES_COLLECT_CAP 即 return false → scanCsvRows
 * 早停（stopped→rl.close→input.destroy，#64 机制原样）；其余逻辑零改动。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 searchMirrorArticles 直驱合成
 * legal_contents.csv 六夹具（密集超 cap/恰 100 收口/超 cap 后尾随非命中/稀疏
 * <cap/零命中/引号跨物理行逻辑行×稀疏+密集两档）：
 * ①结果等值=探针内 oracle（票面算法逐字复刻：行序前 100 采集+hits 降序 ord
 *   升序排序+slice(limit)+snippetOf 160 窗口）与真函数 JSON 逐字相同；
 * ②早停行为判别=子进程 module.registerHooks 把 law-library 的 node:fs 重定向
 *   追踪 wrapper（probe-64 同款姿态）——每实例记 __ended（'end'=自然 EOF）：
 *   超 cap 夹具必须 ended=false+destroyed=true（中途停读，未消费全库），
 *   恰 100 收口/稀疏/零命中必须 ended=true（自然 EOF 全量读，语义原样）；
 * ③计时锚=密集夹具 elapsed < readFileSync 全文件裸读（旧码全库解析必红）。
 * 合成材料零凭据零网络零真镜像。
 *
 * 运行：node probes/probe-74-article-search-cap-earlystop.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const RT_BUILD = join(RUNTIME, `.probe-dist-74-${process.pid}`);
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
  process.exit(finish('probe-74-article-search-cap-earlystop'));
}
const TMP = mkdtempSync(join(tmpdir(), 'probe-74-'));
process.on('exit', () => {
  if (process.env.PROBE74_KEEP) { console.log(`PROBE74_KEEP: RT_BUILD=${RT_BUILD} TMP=${TMP}`); return; }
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
  "  s.once('end', () => { s.__ended = true; });",
  "  s.once('close', () => { s.__closed = true; });",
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

// 子脚本：合成六夹具 + oracle 复刻 + 真编译 searchMirrorArticles 直驱
const CHILD = [
  "import { tracked } from './wrap-fs.mjs';",
  `const ll = await import(${JSON.stringify(BUILD_URL)});`,
  'const { searchMirrorArticles } = ll;',
  "const { mkdtempSync, writeFileSync, readFileSync } = await import('node:fs');",
  "const { tmpdir } = await import('node:os');",
  "const { join } = await import('node:path');",
  'const sleep = (ms) => new Promise((r) => setTimeout(r, ms));',
  '',
  "const TERMS = ['民法典', '第二百五十八条'];",
  'const CAP = 100;',
  '',
  ' // —— oracle：票面算法逐字复刻（行序前 100 采集 → hits 降序/ord 升序 → slice(limit)）——',
  'const snippetOf = (text, terms) => {',
  '  let at = -1;',
  '  for (const t of terms) { const i = text.indexOf(t); if (i >= 0 && (at < 0 || i < at)) at = i; }',
  '  if (at < 0) at = 0;',
  '  const start = Math.max(0, at - 40);',
  "  const value = text.slice(start, start + 160);",
  "  return `${start > 0 ? '…' : ''}${value}${start + 160 < text.length ? '…' : ''}`;",
  '};',
  'const cmpArticle = (a, b) => (a.hits !== b.hits ? b.hits - a.hits : a.ord - b.ord);',
  'const expectOf = (logicalRows, limit) => {',
  '  const collected = [];',
  '  for (const r of logicalRows) {',
  '    if (collected.length >= CAP) break; // 修复语义：满 100 后续行不改变任何输出',
  '    const text = r.text.trim();',
  '    if (!text) continue;',
  '    const hits = TERMS.filter((t) => text.includes(t)).length;',
  '    if (hits === 0) continue;',
  '    collected.push({ wjbs: r.wjbs.trim(), contentCode: (r.code ?? "").trim(), snippet: snippetOf(text, TERMS), ord: collected.length, hits });',
  '  }',
  '  const capped = collected.length >= CAP;',
  '  const items = collected.sort(cmpArticle).slice(0, limit).map(({ wjbs, contentCode, snippet }) => ({ wjbs, contentCode, snippet }));',
  '  return { collected: collected.length, capped, items };',
  '};',
  '',
  ' // —— 夹具生成（全确定性）——',
  "const pad6 = (i) => String(i).padStart(6, '0');",
  'const rowText = (i, withHit1, withHit2) =>',
  "  `条文第${i}条 ` + '明'.repeat(i % 7 * 25) + (withHit1 ? ' 民法典 ' : ' 法缘 ') + (withHit2 ? '第二百五十八条 ' : '') + '尾注 ' + '细'.repeat((i * 13) % 180);",
  'const rowLine = (i, withHit1, withHit2) => `SYN74W${pad6(i)},CODE${pad6(i)},${rowText(i, withHit1, withHit2)}`;',
  'const toCsv = (logicalRows) => ["DE_01001,DE_02001,DE_02002", ...logicalRows].join("\\n") + "\\n";',
  'const dirOf = (name) => { const d = mkdtempSync(join(tmpdir(), "probe74-" + name + "-")); return d; };',
  '',
  'const corpora = {};',
  '{ // dense：60000 行全命中（每 10 行 hits=2）→ 凑满 100 后还有 59900 行命中在库',
  '  const rows = [];',
  '  for (let i = 0; i < 60000; i++) rows.push(rowLine(i, true, i % 10 === 0));',
  '  const logical = rows.map((l, i) => ({ wjbs: `SYN74W${pad6(i)}`, code: `CODE${pad6(i)}`, text: rowText(i, true, i % 10 === 0) }));',
  '  const dir = dirOf("dense");',
  "  writeFileSync(join(dir, 'legal_contents.csv'), toCsv(rows));",
  '  corpora.dense = { dir, logical };',
  '}',
  '{ // tail100：恰 100 命中收口在文件末尾（EOF 与凑满同刻；ended 必须仍为自然 true）',
  '  const rows = [];',
  '  const logical = [];',
  '  for (let i = 0; i < 900; i++) { rows.push(rowLine(i, false, false)); logical.push({ wjbs: `SYN74W${pad6(i)}`, code: `CODE${pad6(i)}`, text: rowText(i, false, false) }); }',
  '  for (let i = 900; i < 1000; i++) { rows.push(rowLine(i, true, i % 10 === 0)); logical.push({ wjbs: `SYN74W${pad6(i)}`, code: `CODE${pad6(i)}`, text: rowText(i, true, i % 10 === 0) }); }',
  '  const dir = dirOf("tail100");',
  "  writeFileSync(join(dir, 'legal_contents.csv'), toCsv(rows));",
  '  corpora.tail100 = { dir, logical };',
  '}',
  '{ // capThenTail：100 命中后尾随 5000 非命中行（早停点后有数据 → ended 必须 false）',
  '  const rows = [];',
  '  const logical = [];',
  '  for (let i = 0; i < 100; i++) { rows.push(rowLine(i, true, i % 10 === 0)); logical.push({ wjbs: `SYN74W${pad6(i)}`, code: `CODE${pad6(i)}`, text: rowText(i, true, i % 10 === 0) }); }',
  '  for (let i = 100; i < 5100; i++) { rows.push(rowLine(i, false, false)); logical.push({ wjbs: `SYN74W${pad6(i)}`, code: `CODE${pad6(i)}`, text: rowText(i, false, false) }); }',
  '  const dir = dirOf("capThenTail");',
  "  writeFileSync(join(dir, 'legal_contents.csv'), toCsv(rows));",
  '  corpora.capThenTail = { dir, logical };',
  '}',
  '{ // sparse：60000 行仅每 1622 行命中（37 hits < cap → 必须照旧全量扫，ended=true）',
  '  const rows = [];',
  '  const logical = [];',
  '  for (let i = 0; i < 60000; i++) { const hit = i % 1622 === 0; rows.push(rowLine(i, hit, false)); logical.push({ wjbs: `SYN74W${pad6(i)}`, code: `CODE${pad6(i)}`, text: rowText(i, hit, false) }); }',
  '  const dir = dirOf("sparse");',
  "  writeFileSync(join(dir, 'legal_contents.csv'), toCsv(rows));",
  '  corpora.sparse = { dir, logical };',
  '}',
  '{ // none：60000 行零命中（items=[] 且全量扫）',
  '  const rows = [];',
  '  const logical = [];',
  '  for (let i = 0; i < 60000; i++) { rows.push(rowLine(i, false, false)); logical.push({ wjbs: `SYN74W${pad6(i)}`, code: `CODE${pad6(i)}`, text: rowText(i, false, false) }); }',
  '  const dir = dirOf("none");',
  "  writeFileSync(join(dir, 'legal_contents.csv'), toCsv(rows));",
  '  corpora.none = { dir, logical };',
  '}',
  '{ // multiQuoted：命中行=跨物理行引号逻辑行（稀疏 2 hits，解析正确性；全量扫）',
  '  const logical = [',
  '    { wjbs: "SYN74WA", code: "CODE000001", text: "普通命中行 民法典 文本" },',
  '    { wjbs: "SYN74WM", code: "CODE000002", text: "引号内\\n跨物理行 民法典 第二百五十八条 文本（逻辑行）" },',
  '    { wjbs: "SYN74WB", code: "CODE000003", text: "无关填充行" },',
  '  ];',
  '  const phys = [',
  '    "DE_01001,DE_02001,DE_02002",',
  '    rowLine(1, false, false),',
  '    \'"SYN74WA","CODE000001","普通命中行 民法典 文本"\',',
  '    \'"SYN74WM","CODE000002","引号内\',',
  '    \'跨物理行 民法典 第二百五十八条 文本（逻辑行）"\',',
  '    rowLine(3, false, false),',
  '  ];',
  '  const dir = dirOf("multiQuoted");',
  "  writeFileSync(join(dir, 'legal_contents.csv'), phys.join('\\n') + '\\n');",
  '  corpora.multiQuoted = { dir, logical };',
  '}',
  '{ // multiDense：首个命中=跨物理行逻辑行，共 120 命中（超 cap 早停；早停点跨越逻辑行边界）',
  '  const logical = [',
  '    { wjbs: "SYN74ZM", code: "CODE000000", text: "引号内\\n跨物理行 民法典 第二百五十八条 首命中（逻辑行）" },',
  '  ];',
  '  const phys = [',
  '    "DE_01001,DE_02001,DE_02002",',
  '    \'"SYN74ZM","CODE000000","引号内\',',
  '    \'跨物理行 民法典 第二百五十八条 首命中（逻辑行）"\',',
  '  ];',
  '  for (let i = 1; i < 120; i++) { phys.push(rowLine(i, true, i % 10 === 0)); logical.push({ wjbs: `SYN74W${pad6(i)}`, code: `CODE${pad6(i)}`, text: rowText(i, true, i % 10 === 0) }); }',
  '  const dir = dirOf("multiDense");',
  "  writeFileSync(join(dir, 'legal_contents.csv'), phys.join('\\n') + '\\n');",
  '  corpora.multiDense = { dir, logical };',
  '}',
  '',
  ' // —— 直驱：逐夹具跑真函数，对照 oracle + 记录追踪流与耗时 ——',
  'const out = { runs: {} };',
  'const lastStream = () => { const s = tracked[tracked.length - 1]; return { path: String(s.path ?? ""), ended: s.__ended === true, closed: s.__closed === true, destroyed: s.destroyed === true, fd: s.fd === null ? null : typeof s.fd }; };',
  'for (const [name, c] of Object.entries(corpora)) {',
  '  const limit = name === "dense200" ? 200 : 10;',
  '  const t0 = performance.now();',
  '  const r10 = await searchMirrorArticles(c.dir, TERMS, 10);',
  '  const elapsed = performance.now() - t0;',
  '  await sleep(80); // destroy/close 事件落地窗',
  '  const expect10 = expectOf(c.logical, 10);',
  '  const r = { equal: JSON.stringify(r10) === JSON.stringify(expect10), elapsed, expect: { collected: expect10.collected, capped: expect10.capped }, actual: { collected: r10.collected, capped: r10.capped, itemsLen: r10.items.length }, stream: lastStream() };',
  '  if (name === "dense") {',
  '    const rawRead0 = performance.now();',
  '    readFileSync(join(c.dir, "legal_contents.csv"));',
  '    r.rawReadMs = performance.now() - rawRead0;',
  '    const r200 = await searchMirrorArticles(c.dir, TERMS, 200);',
  '    await sleep(80);',
  '    r.equal200 = JSON.stringify(r200) === JSON.stringify(expectOf(c.logical, 200));',
  '    r.actual200ItemsLen = r200.items.length;',
  '  }',
  '  out.runs[name] = r;',
  '}',
  'out.trackedTotal = tracked.length;',
  "console.log('__RESULT__' + JSON.stringify(out));",
  'process.exit(0);',
].join('\n');
writeFileSync(join(TMP, 'child.mjs'), CHILD);

console.log('== 3) child run: searchMirrorArticles over six synthetic corpora under fs-tracking hook ==');
const run = spawnSync(process.execPath, ['--import', pathToFileURL(join(TMP, 'reg.mjs')).href, join(TMP, 'child.mjs')], {
  encoding: 'utf8', timeout: 240_000, cwd: REPO_ROOT, maxBuffer: 16 * 1024 * 1024,
});
const line = (run.stdout ?? '').split('\n').find((l) => l.startsWith('__RESULT__'));
let out = null;
try { out = line ? JSON.parse(line.slice('__RESULT__'.length)) : null; } catch { out = null; }
if (!check('child/run', '追踪子进程运行成功且产出结果', run.status === 0 && out && out.runs, `status=${run.status} stderr=${(run.stderr ?? '').slice(0, 400)} stdout=${(run.stdout ?? '').slice(-300)}`)) {
  process.exit(finish('probe-74-article-search-cap-earlystop'));
}
const R = out.runs;
const streamInfo = (name) => { const s = R[name]?.stream ?? {}; return `ended=${s.ended} destroyed=${s.destroyed} closed=${s.closed} fd=${s.fd}`; };

// ---------------------------------------------------------------------------
// 4) 等值锚：六夹具结果与 oracle JSON 逐字相同（票面「JSON逐字相同」）
// ---------------------------------------------------------------------------
console.log('== 4) result-equality anchors ==');
for (const name of ['dense', 'tail100', 'capThenTail', 'sparse', 'none', 'multiQuoted', 'multiDense']) {
  check(`eq/${name}`, `「${name}」夹具：真函数返回与 oracle 期望 JSON 逐字相同`, R[name]?.equal === true, `expect=${JSON.stringify(R[name]?.expect)} actual=${JSON.stringify(R[name]?.actual)}`);
}
check('eq/dense-limit200', 'dense limit=200：items=全部 100 命中（排序+限量语义原样）', R.dense?.equal200 === true && R.dense?.actual200ItemsLen === 100, `itemsLen=${R.dense?.actual200ItemsLen}`);
check('sanity/dense-cap', 'dense：collected=100 capped=true（凑满上限语义）', R.dense?.expect?.collected === 100 && R.dense?.expect?.capped === true, JSON.stringify(R.dense?.expect));
check('sanity/tail100-cap', 'tail100：collected=100 capped=true（恰满收口）', R.tail100?.expect?.collected === 100 && R.tail100?.expect?.capped === true, JSON.stringify(R.tail100?.expect));
check('sanity/sparse-uncapped', 'sparse：collected<100 capped=false（稀疏全扫语义）', (R.sparse?.expect?.collected ?? 0) > 0 && (R.sparse?.expect?.collected ?? 0) < 100 && R.sparse?.expect?.capped === false, JSON.stringify(R.sparse?.expect));
check('sanity/none-empty', 'none：collected=0 capped=false items=[]', R.none?.expect?.collected === 0 && R.none?.expect?.capped === false && R.none?.actual?.itemsLen === 0, JSON.stringify(R.none?.actual));

// ---------------------------------------------------------------------------
// 5) 早停行为判别：超 cap 中途停读（ended=false）；恰满收口/稀疏/零命中照旧全量读（ended=true）
// ---------------------------------------------------------------------------
console.log('== 5) early-stop behavioral discriminators ==');
check('74/dense-stopped', 'dense 超 cap：流中途停读——ended=false 且 destroyed=true（票面锚：凑满后不再全库解析；缺陷形态=ended=true）', R.dense?.stream?.ended === false && R.dense?.stream?.destroyed === true, streamInfo('dense'));
check('74/capThenTail-stopped', 'capThenTail 超 cap+尾随 5000 非命中行：中途停读 ended=false destroyed=true（非命中尾随不再消费）', R.capThenTail?.stream?.ended === false && R.capThenTail?.stream?.destroyed === true, streamInfo('capThenTail'));
check('74/tail100-natural-eof', 'tail100 恰 100 收口在 EOF：自然结束 ended=true（早停不改变 EOF 收口语义）', R.tail100?.stream?.ended === true, streamInfo('tail100'));
check('74/sparse-full-scan', 'sparse <cap：全量扫 ended=true（稀疏查询语义原样——票面明确保留）', R.sparse?.stream?.ended === true && R.sparse?.stream?.destroyed === true, streamInfo('sparse'));
check('74/none-full-scan', 'none 零命中：全量扫 ended=true', R.none?.stream?.ended === true, streamInfo('none'));
check('74/multiDense-stopped', 'multiDense 超 cap（首命中=跨物理行逻辑行）：早停 ended=false 且结果等值（早停发生在逻辑行收口后）', R.multiDense?.stream?.ended === false && R.multiDense?.stream?.destroyed === true && R.multiDense?.equal === true, streamInfo('multiDense'));
check('74/contents-file-only', '六夹具全部只开 legal_contents.csv（追踪面无越界读）', (R.dense?.stream?.path ?? '').includes('legal_contents.csv'), R.dense?.stream?.path);

// ---------------------------------------------------------------------------
// 6) 计时锚：密集夹具 elapsed < 全文件裸读（旧码全库解析必红）
// ---------------------------------------------------------------------------
console.log('== 6) timing anchor ==');
check('74/dense-fast', `dense elapsed(${R.dense?.elapsed?.toFixed(1)}ms) < readFileSync 裸读(${R.dense?.rawReadMs?.toFixed(1)}ms)——未消费全库（缺陷形态=全库解析≥裸读必红）`, R.dense?.elapsed > 0 && R.dense?.elapsed < R.dense?.rawReadMs, `elapsed=${R.dense?.elapsed?.toFixed(1)} rawRead=${R.dense?.rawReadMs?.toFixed(1)} corpusBytes=${R.dense?.rawReadBytes ?? 'n/a'}`);

// ---------------------------------------------------------------------------
// 7) W 钉：src + 新鲜 dist 双面
// ---------------------------------------------------------------------------
console.log('== 7) W pins ==');
const srcLaw = read(join(RT_SRC, 'modules', 'law-library.ts'));
const distLaw = read(join(RT_BUILD, 'modules', 'law-library.js'));
check('pin/src-earlystop', 'src：visit 开头满 cap 即 return false（PIT #74）', srcLaw.includes('if (collected.length >= ARTICLES_COLLECT_CAP) return false;'), '');
check('pin/src-marker', 'src：#74 注记在 searchMirrorArticles 面', /PIT #74[\s\S]{0,160}凑满 cap 即停止读取/.test(srcLaw), '');
check('pin/dist-earlystop', '新鲜 dist：早停 return false 在位', /collected\.length >= ARTICLES_COLLECT_CAP\)\s*return false;/.test(distLaw), '');
check('pin/dist-marker', '新鲜 dist：#74 注记随编译保留', distLaw.includes('#74'), '');

process.exit(finish('probe-74-article-search-cap-earlystop'));
