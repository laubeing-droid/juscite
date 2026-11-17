#!/usr/bin/env node
/**
 * probe-d1-contract-table — 线D D1-3：接口自动对表机检（gate.ps1 `contract` 步的本体）。
 *
 * 量测对象：docs/contract-alignment-table.md §4.1「线程 REST 对表」的壳侧端点条目
 * （渲染端消费的真规格清单）↔ runtime 路由注册面（runtime/dist 的 Router.add 实录，
 * 手法=probe-host-route-table 同款拦截，量测交付面；dist↔src 新鲜度由
 * probe-b9-consistency I6b 专职守卫，本探针不重复）。
 *
 * 断言：
 *   CT-1 doc-parse    §4.1 表可机读解析出端点行（METHOD + /v1 路径，≥1 行）
 *   CT-2 doc-count    解析行数 == 11 == §5 汇总行自述「§4.1 REST 共 11 端点」（doc 自洽，
 *                     且 8✅+2❌+1➖ 算术 == 11；doc 漂移（增删行/改汇总）即红）
 *   CT-3 rt-table     runtime/dist 注册面实录 ≥ doc 端点数（Router.add 拦截实录）
 *   CT-4 match-each   每个 doc 端点在注册面**恰一命中**（method + 分段形状：{x}↔:param
 *                     同为参数、字面量须逐字相等）；doc 省略号行（`POST …/turns` 族，
 *                     doc 简写不钦定中间段）按「线程作用域 + 同 method + 尾段形状」
 *                     在注册面消解，仍须恰一命中——注册面中间段变化即现形；
 *                     零命中=doc 列了 runtime 没注册（具名报告）；多命中=形状歧义
 *                     （具名报告）
 *   CT-5 named-diff   差集具名报告落 stdout（doc-only 清单），供人读；无差集时打印
 *                     11/11 全对齐清单
 *
 * 口径：纯进程内 + stub ctx（零模型额度、零端口监听）；断言绑定退出码（rig.mjs
 * makeChecks）。doc 侧只做**端点存在性**对齐（路由注册面）；字段级失配（BH-01/BH-21）
 * 仍以 doc 各格三态与功能探针为准，不在本机检射程。
 * 运行：node probes/probe-d1-contract-table.mjs   （全绿 exit 0；破线 exit 1）
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureAbiCompatibleNode, makeChecks } from './rig.mjs';

// http-server → store/db.js 传递加载 better-sqlite3：ABI 不兼容即重 exec（必须最顶）
ensureAbiCompatibleNode();

const REPO = fileURLToPath(new URL('..', import.meta.url));
const DOC = join(REPO, 'docs', 'contract-alignment-table.md');
const DIST = join(REPO, 'runtime', 'dist');

const { check, finish } = makeChecks();

// ---------------------------------------------------------------------------
// 1) 解析 doc §4.1 端点条目（壳侧消费清单）
// ---------------------------------------------------------------------------
const doc = readFileSync(DOC, 'utf8');
const m41 = doc.match(/### 4\.1[\s\S]*?(?=### 4\.2)/);
if (!m41) {
  check('CT-1/doc-parse', '§4.1 段落可定位', false, 'docs/contract-alignment-table.md 缺 §4.1 标题');
  process.exit(finish('probe-d1-contract-table'));
}
const docEndpoints = [];
let threadBase = null; // doc 省略号约定：`POST …/turns` 沿用最近的全量线程路径前缀
for (const line of m41[0].split(/\r?\n/)) {
  if (!line.startsWith('| `')) continue;
  const m = line.match(/^\|\s*`([A-Z]+)\s+([^`\s][^`]*)`/);
  if (!m) continue;
  let path = m[2];
  let ellipsisTail = null;
  if (path.startsWith('…')) {
    if (!threadBase) continue;
    ellipsisTail = path.slice(2).split('/').filter(Boolean); // 尾段（字面量/参数），消解规则见 CT-4
    path = threadBase + path.slice(1);
  } else if (path === '/v1/threads/{id}') {
    threadBase = path;
  } else if (!path.startsWith('/')) {
    continue;
  }
  docEndpoints.push({ method: m[1], path, raw: `${m[1]} ${m[2]}`, ellipsisTail });
}
check('CT-1/doc-parse', `§4.1 端点表机读解析 ≥1 行（实析 ${docEndpoints.length} 行；…/tail 族按线程前缀展开+尾段消解）`,
  docEndpoints.length >= 1 && docEndpoints.every((e) => e.path.startsWith('/v1')),
  docEndpoints.length === 0 ? '未解析出任何端点行（表格格式漂移？）' : docEndpoints.map((e) => e.raw).join(', '));

// ---------------------------------------------------------------------------
// 2) doc 自洽：§5 汇总行「共 11 端点 = 8 ✅ + 2 ❌ + 1 ➖」与解析行数对账
// ---------------------------------------------------------------------------
const sumLine = (doc.match(/[^\n]*§4\.1 REST 共[^\n]*/) ?? [''])[0];
const sm = sumLine.match(/共\s*\*{0,2}(\d+)\s*端点\s*=\s*(\d+)\s*✅\s*\+\s*(\d+)\s*❌[^+]*\+\s*(\d+)\s*➖/);
check('CT-2/doc-count', `§5 汇总行自述端点数 == §4.1 实析行数（${docEndpoints.length}）且 ✅+❌+➖ 算术自洽`,
  Boolean(sm) && Number(sm[1]) === docEndpoints.length && Number(sm[2]) + Number(sm[3]) + Number(sm[4]) === Number(sm[1]),
  sm ? `汇总=共${sm[1]}端点 = ${sm[2]}✅+${sm[3]}❌+${sm[4]}➖` : `未匹配汇总行: ${sumLine.slice(0, 120)}`);

// ---------------------------------------------------------------------------
// 3) runtime/dist 路由注册面实录（Router.add 拦截，probe-host-route-table 同款）
// ---------------------------------------------------------------------------
let recorded = [];
if (docEndpoints.length > 0) {
  const imp = (rel) => import(pathToFileURL(join(DIST, rel)).href);
  const { Router } = await imp('server/router.js');
  const { createHttpServer } = await imp('server/http-server.js');
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-ct-ctx-'));
  const stubCtx = {
    config: { host: '127.0.0.1', port: 0, dataDir, insecure: true, token: '', startedAt: new Date() },
    servedModel: 'contract-table-probe-model',
    store: {}, bus: {}, turns: {}, gate: {}, userInputGate: {},
  };
  const origAdd = Router.prototype.add;
  Router.prototype.add = function (method, path, handler) {
    recorded.push({ method: String(method).toUpperCase(), path: String(path) });
    return origAdd.call(this, method, path, handler);
  };
  let server = null;
  try {
    server = createHttpServer(stubCtx);
  } finally {
    Router.prototype.add = origAdd;
    try { server?.close(); } catch {}
    try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
  }
}
check('CT-3/rt-table', `runtime/dist 注册面实录 ≥ doc 端点数（实录 ${recorded.length} 条 vs doc ${docEndpoints.length} 条）`,
  recorded.length >= docEndpoints.length);

// ---------------------------------------------------------------------------
// 4-5) 形状匹配（{x}↔:param 同参数；字面量逐字）+ 差集具名报告
// ---------------------------------------------------------------------------
const shape = (path) => path.split('/').filter(Boolean)
  .map((s) => (s.startsWith(':') || /^\{.+\}$/.test(s) ? ':' : s))
  .join('/');
const rtByKey = new Map();
for (const r of recorded) {
  const key = `${r.method} ${shape(r.path)}`;
  if (!rtByKey.has(key)) rtByKey.set(key, []);
  rtByKey.get(key).push(`${r.method} ${r.path}`);
}
const segsOf = (path) => path.split('/').filter(Boolean);
const isParamSeg = (s) => s.startsWith(':') || /^\{.+\}$/.test(s);
const tailMatch = (rtPath, tail) => {
  const s = segsOf(rtPath);
  if (s.length < tail.length) return false;
  return tail.every((t, i) => isParamSeg(t) === isParamSeg(s[s.length - tail.length + i]) && (isParamSeg(t) || t === s[s.length - tail.length + i]));
};
const docOnly = [];
const ambiguous = [];
const aligned = [];
for (const e of docEndpoints) {
  let hits;
  if (e.ellipsisTail) {
    // doc 省略号行（…/turns、…/interrupt、…/steer）：doc 只给了尾段，按「线程作用域
    // （v1/threads/:id）+ 同 method + 尾段形状」在注册面消解——恰一命中才算对齐，
    // 多命中=歧义具名红，零命中=doc-only 具名红。doc 简写本身不钦定中间段形状
    // （runtime 实际为 turns/:turnId 两段），注册面变化即在此现形。
    hits = recorded
      .filter((r) => r.method === e.method
        && (() => { const s = segsOf(r.path); return s.length >= 3 && s[0] === 'v1' && s[1] === 'threads' && isParamSeg(s[2]); })()
        && tailMatch(r.path, e.ellipsisTail))
      .map((r) => `${r.method} ${r.path}`);
  } else {
    hits = rtByKey.get(`${e.method} ${shape(e.path)}`) ?? [];
  }
  if (hits.length === 0) docOnly.push(e.raw);
  else if (hits.length > 1) ambiguous.push(`${e.raw} -> ${hits.join(' | ')}`);
  else aligned.push(`${e.raw} == ${hits[0]}`);
}
check('CT-4/match-each', `doc 端点逐条恰一命中（对齐 ${aligned.length}/${docEndpoints.length}；doc-only ${docOnly.length}；歧义 ${ambiguous.length}）`,
  docOnly.length === 0 && ambiguous.length === 0,
  [...ambiguous, ...docOnly.map((x) => `doc 端点在注册面无命中: ${x}`)].join(' | ').slice(0, 600));
console.log('== named diff report（doc §4.1 ↔ runtime/dist 注册面）==');
if (docOnly.length === 0 && ambiguous.length === 0) {
  for (const line of aligned) console.log(`  OK  ${line}`);
  console.log(`  DIFF doc-only=0 runtime-only-shape=（doc 只覆盖壳消费面 ${docEndpoints.length} 条，注册面共 ${recorded.length} 条——超额面非失配）`);
} else {
  for (const line of ambiguous) console.log(`  AMBIGUOUS  ${line}`);
  for (const line of docOnly) console.log(`  DOC-ONLY（runtime 注册面无此形状）  ${line}`);
}

process.exit(finish('probe-d1-contract-table'));
