#!/usr/bin/env node
/**
 * probe-71-law-batch-limit — PIT #71（RV-24）票面验收：批量取法条工具
 * get_law_articles_batch 显式传 limit，11..50 条请求不再只回前 10 条。
 *
 * 票面判定（复现锚 L2A-13）：
 * ①原 batch=true 不设置 limit，服务端缺省 limit=10——请求 12 条：total=12、
 *   missing=[]、articles.length=10、capped=true；recordId 自动保存也只存这
 *   10 条；该工具无 limit/offset 输入且描述称一次最多 50 条；
 * ②处置要求：批量请求显式设置 limit=经校验的请求条号数（≤50 已有上限闸），
 *   明确重复条号/同号多行规则；回归 11、12、50 条及真实 missing。
 *
 * 修法（runtime/src/tools/firstparty-tools.ts）：batch 分支显式
 * params.set('limit', String(codes.length))（结果预算=请求条号数）；工具
 * 描述补重复条号/同号多行/capped 语义一句。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真 FIRST_PARTY_TOOL_DEFS 的
 * get_law_articles_batch 经 runtimeFetch（JUSCITE_RUNTIME_URL 指向进程内真
 * HTTP server）直达真 law-library articles 路由与 CSV 读取（真编译产物
 * mountLawLibraryModule 挂 Router，probe-c3-law-library 姿态）——工具参数
 * 组装与服务端限量代码零改动，仅喂合成镜像。合成材料（SYN71* 假值），
 * 零凭据零外网。
 *
 * 运行：node probes/probe-71-law-batch-limit.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createServer } from 'node:http';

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
const RT_BUILD = join(RUNTIME, `.probe-dist-71-${process.pid}`);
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
  process.exit(finish('probe-71-law-batch-limit'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

// ---------------------------------------------------------------------------
// 2) 合成镜像（requireMirror 只锚 legal_documents.csv 在位；articles 面读
//    legal_contents.csv 表头 DE_01001/DE_02001/DE_02002）
// ---------------------------------------------------------------------------
console.log('== 2) synthetic lccc mirror ==');
const MIRROR = mkdtempSync(join(tmpdir(), 'juscite-probe-71-'));
process.on('exit', () => { try { rmSync(MIRROR, { recursive: true, force: true }); } catch { /* best effort */ } });
mkdirSync(join(MIRROR, 'modules'), { recursive: true });

const LAW_WJBS = 'SYN71LAW0001';
const LAW_BT = '合成批条法规七一';
const dupText = '同码多行锚第二行文本（第D条）';
const lines = [];
// 50 个独立条号（第1条..第50条）——50 条批量上限回归用
for (let i = 1; i <= 50; i++) lines.push(`${LAW_WJBS},第${i}条,合成条文第${i}条全文。`);
// 同码多行锚：第D条两行（独立码，不混入 11/12/50 干净批；预算=请求条号数时 capped=true 如实出面）
lines.push(`${LAW_WJBS},第D条,同码多行锚第一行文本。`);
lines.push(`${LAW_WJBS},第D条,${dupText}`);
// 他法规行（WJBS 过滤不串池）
lines.push(`OTHERLAW71,第1条,他法规条文不得入池。`);
writeFileSync(join(MIRROR, 'legal_contents.csv'), `DE_01001,DE_02001,DE_02002\n${lines.join('\n')}\n`, 'utf8');
writeFileSync(join(MIRROR, 'legal_documents.csv'), `WJBS,BT\n${LAW_WJBS},${LAW_BT}\nOTHERLAW71,他法规七一\n`, 'utf8');
check('mirror/written', `合成镜像落位（documents 2 行 + contents ${lines.length + 1} 行：50 独立条号+同码多行 1+他法规 1）`,
  existsSync(join(MIRROR, 'legal_documents.csv')) && existsSync(join(MIRROR, 'legal_contents.csv')));

// ---------------------------------------------------------------------------
// 3) 进程内真 HTTP server：真 law-library 模块挂 Router（probe-c3 姿态）
// ---------------------------------------------------------------------------
console.log('== 3) in-process HTTP face of real law-library module ==');
const { Router } = await import(pathToFileURL(join(RT_BUILD, 'server', 'router.js')).href);
const { mountHostCapabilitiesModule } = await import(pathToFileURL(join(RT_BUILD, 'modules', 'host-capabilities.js')).href);
const { LAW_MODULE_NAME, mountLawLibraryModule } = await import(pathToFileURL(join(RT_BUILD, 'modules', 'law-library.js')).href);
const router = new Router();
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});
mountLawLibraryModule(router, { dbPath: join(MIRROR, 'modules', `${LAW_MODULE_NAME}.db`), mirrorRoot: MIRROR });

const server = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const resolved = router.resolve(req.method, u.pathname);
  if (!resolved || resolved === 'method_mismatch') {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ code: 'not_found', message: `no route ${req.method} ${u.pathname}` }));
    return;
  }
  try {
    const body = await resolved.handler({}, { params: resolved.params ?? {}, query: u.searchParams }, undefined, undefined);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body ?? {}));
  } catch (err) {
    res.writeHead(err?.status ?? 500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ code: err?.code ?? 'internal', message: err?.message }));
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
process.on('exit', () => { try { server.close(); } catch { /* best effort */ } });

// runtimeFetch 在模块顶层取 URL——import 前 env 必须就位（真 fetch 直达真路由）
process.env.JUSCITE_RUNTIME_URL = `http://127.0.0.1:${port}`;
process.env.JUSCITE_RUNTIME_TOKEN = 'probe-token-71';

const { FIRST_PARTY_TOOL_DEFS } = await import(pathToFileURL(join(RT_BUILD, 'tools', 'firstparty-tools.js')).href);
const batchTool = FIRST_PARTY_TOOL_DEFS.find((t) => t.name === 'get_law_articles_batch');
const singleTool = FIRST_PARTY_TOOL_DEFS.find((t) => t.name === 'get_law_article');
check('boot/tools', '真 FIRST_PARTY_TOOL_DEFS 导入并含 get_law_articles_batch / get_law_article',
  typeof batchTool?.run === 'function' && typeof singleTool?.run === 'function');
check('boot/face-alive', '进程内 HTTP 面可达：单条直读真路由命中（真 CSV 流式读取链）',
  (async () => {
    const one = await singleTool.run({ lawId: LAW_WJBS, articleNo: '第2条' });
    return one?.articles?.[0]?.contentCode === '第2条';
  })(), '');

// ---------------------------------------------------------------------------
// 4) T 段：票面锚与票面回归矩阵（11 / 12 / 50 / 真实 missing）
// ---------------------------------------------------------------------------
console.log('== 4) T: batch limit matrix ==');
{
  const out = await batchTool.run({ lawId: LAW_BT, articleNos: Array.from({ length: 12 }, (_, i) => `第${i + 1}条`) });
  check('T1/anchor-12', '票面锚：请求 12 条 → articles=12、missing=[]、capped=false（原缺陷=articles=10、capped=true）',
    out?.articles?.length === 12 && Array.isArray(out?.missing) && out.missing.length === 0 && out?.capped === false && out?.total === 12,
    `articles=${out?.articles?.length} total=${out?.total} missing=${JSON.stringify(out?.missing)} capped=${out?.capped}`);
}
{
  const out = await batchTool.run({ lawId: LAW_WJBS, articleNos: Array.from({ length: 11 }, (_, i) => `第${i + 1}条`) });
  check('T2/eleven', '请求 11 条 → articles=11（原缺陷=10）', out?.articles?.length === 11, `articles=${out?.articles?.length}`);
}
{
  const out = await batchTool.run({ lawId: LAW_WJBS, articleNos: Array.from({ length: 50 }, (_, i) => `第${i + 1}条`) });
  check('T3/fifty', '请求 50 条（上限）→ articles=50、capped=false（预算=50 与服务端 clamp 上限一致）',
    out?.articles?.length === 50 && out?.capped === false, `articles=${out?.articles?.length} capped=${out?.capped}`);
}
{
  const out = await batchTool.run({ lawId: LAW_WJBS, articleNos: ['第1条', '第2条', '不存在甲条', '不存在乙条'] });
  check('T4/real-missing', '票面回归：真实 missing——4 请求（2 命中 2 未命中）→ articles=2、missing=两条具名、capped=false',
    out?.articles?.length === 2 && JSON.stringify(out?.missing) === JSON.stringify(['不存在甲条', '不存在乙条']) && out?.capped === false,
    `articles=${out?.articles?.length} missing=${JSON.stringify(out?.missing)} capped=${out?.capped}`);
}
{
  const out = await batchTool.run({ lawId: LAW_WJBS, articleNos: ['第2条', '第2条'] });
  check('T5/dup-request', '重复请求条号只算一次命中：articles=1、missing=[]（total=镜像命中行数）',
    out?.articles?.length === 1 && out?.missing?.length === 0 && out?.total === 1,
    `articles=${out?.articles?.length} total=${out?.total} missing=${JSON.stringify(out?.missing)}`);
}
{
  const out = await batchTool.run({ lawId: LAW_WJBS, articleNos: ['第D条'] });
  const dupRow = (out?.articles ?? []).find((a) => a.text === dupText);
  check('T6/multi-row-capped', '同码多行规则：预算=1 → 首行出面、第二行不入、capped=true 如实标注（描述已明示该语义）',
    out?.total === 2 && out?.articles?.length === 1 && dupRow === undefined && out?.capped === true,
    `total=${out?.total} articles=${out?.articles?.length} capped=${out?.capped}`);
}
{
  let err = null;
  try { await batchTool.run({ lawId: LAW_WJBS, articleNos: Array.from({ length: 51 }, (_, i) => `第${i + 1}条`) }); } catch (e) { err = e; }
  check('T7/limit-gate', '51 条上限闸原样：具名 at most 50 article codes per call（零漂移）',
    err instanceof Error && err.message.includes('at most 50 article codes per call'), String(err?.message ?? err));
}

// ---------------------------------------------------------------------------
// 5) R 段：单条回归（非批量 limit 参数通路不回退）
// ---------------------------------------------------------------------------
console.log('== 5) R: single-article regression ==');
{
  const one = await singleTool.run({ lawId: LAW_WJBS, articleNo: '第3条' });
  check('R1/single', 'get_law_article 指定条号：articles=1 且 face 通路零漂移', one?.articles?.length === 1, JSON.stringify(one?.articles?.map((a) => a.contentCode)));
  const two = await singleTool.run({ lawId: LAW_WJBS, limit: 2 });
  check('R2/single-limit', 'get_law_article 显式 limit=2：articles=2（非批量分支 params.set(limit) 原样）',
    two?.articles?.length === 2 && two?.capped === true, `articles=${two?.articles?.length} capped=${two?.capped}`);
}

// ---------------------------------------------------------------------------
// 6) W 段：源码钉 + 描述规则句
// ---------------------------------------------------------------------------
console.log('== 6) W: source pins ==');
{
  const src = [
    read(join(REPO_ROOT, 'runtime', 'src', 'tools', 'firstparty-tools.ts')),
    read(join(REPO_ROOT, 'runtime', 'src', 'tools', 'firstparty-handlers.ts')),
  ].join('\n');
  check('W1/limit-pass-pin', 'batch 分支显式按 codes.length 传 limit（firstparty-tools.ts / firstparty-handlers.ts 修法在位）',
    /params\.set\('limit', String\(batch \? codes\.length : clampInt\(args, 'limit', 1, 50, 10\)\)\)/.test(src)
    || /params\.set\('limit', String\(clampInt\(args, 'limit', 1, 50, 10\)\)\);[\s\S]*?else params\.set\('limit', String\(codes\.length\)\)/.test(src),
    'runtime/src/tools/firstparty-{tools,handlers}.ts getLawArticles');
  check('W2/batch-limit-gate-pin', 'getLawArticles 批量上限 50 闸与非空校验在位（firstparty-handlers.ts）',
    src.includes('at most 50 article codes per call') && src.includes('articleNos must be a non-empty string array'),
    'firstparty-handlers.ts getLawArticles');
  check('W3/description-rule', '工具描述明示重复条号/同码多行/capped 语义（票面「明确重复条号/同号多行规则」）',
    batchTool.description.includes('重复请求条号只算一次命中') && batchTool.description.includes('capped=true'),
    batchTool.description.slice(-120));
}

server.close();
process.exit(finish('probe-71-law-batch-limit'));
