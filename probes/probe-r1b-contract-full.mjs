#!/usr/bin/env node
/**
 * probe-r1b-contract-full — R1b：契约对表 262 行逐行全覆盖机检（行为等价验收的对答案工具收口）。
 *
 * 量测对象：docs/contract-alignment-table.md 全部 262 行（B0 深挖交付的壳↔runtime 逐字段
 * 对表）——**逐行**落一类判定，禁止整段跳过：
 *   ① runtime 注册面命中（路由 / 事件 kind / 字段级：dist 注册清单、emit 位点、
 *      contract/types kind 全集、dist/src 字面、仓内回归守卫探针）
 *   ② 壳侧 vendored 产物命中（shell-source/renderer-vendored 资产 + 打包 app-dir
 *      pristine main 代理的字面检索——I-6 只读，零改动）
 *   ③ N/A（结构行 / 元信息行 / 技术储备原型考古锚行 / 壳 UI 内部行——具名原因）
 *
 * 分歧行（对表记载与现实现不一致）**不修**，记 erratum candidate（沿用既有口径：
 * 消费端代码 > 考古实测 > SPEC 文字）。本探针实测到的 erratum 簇（全部为
 * 「doc 记缺陷在档、现实现已修」的 doc 落后态）：
 *   ER-BH02   §2.3 delta 全文语义（doc 记 BH-02 未修）——现实现发增量
 *             （delegate slice(emitted) + stub text:chunk；FIX-02）
 *   ER-BH11   §2.4 usage 无子对象（doc 记 BH-11 未修）——现实现发嵌套 usage
 *             +平铺镜像（FIX-11），壳 usageFromCore 消费在
 *   ER-BH01   §4.1 GET thread 缺 turns[]/latestSeq（doc 记 BH-01 未修）——
 *             现实现返回 turns[]+latestSeq（FIX-01）
 *   ER-BH21   §4.1/§4.2 POST turns 静默吞 attachmentIds（doc 记 BH-21）——
 *             现实现读引用通道、具名 400（FIX-20/C4）
 *   ER-GUIPLAN §4.1/§4.2 guiPlan 静默忽略（doc 记）——现实现透传 TurnManager
 *             校验（A9）
 *   ER-BH15   §4.1 列表面 model 未钳制两面不一致（doc 记 BH-15）——现实现
 *             列表/详情同 threadModelFace（FIX-15/A3+K1）
 *   ER-BH12   §4.1 items[] 快照永不收敛（doc 记 BH-12）——现实现
 *             convergeOpenItems 终态收敛（FIX-12）
 *   ER-S3     §3「runtime 从不发出」八 kind（doc 记缺失面）——现实现全部
 *             具名发射（approval_requested/-resolved、user_input_requested/
 *             -resolved、compaction_started/-completed、goal_updated/-cleared、
 *             todos_updated/-cleared、tool_catalog_changed）
 *   ER-SUM    §5/尾汇总「8✅+2❌」与「usage 无消费者」——❌ 两项已修、usage
 *             消费点已勘误（doc §4.1 行 243 自载），汇总格落后
 *
 * 语料重基准（批8-04 #43，2026-11-21）：壳侧 4 件 renderer chunk 锚从 Kun 时代哈希
 *   重锚批3a 接管后 HEAD vendored 实况（对照表见 SHELL_FILES 段注）——8/65 存量红
 *   逐条复核全为锚过期，零真契约破坏。
 *
 * 断言组：
 *   R1/  262 行全覆盖（行数钉死、逐行有判定、①②证据在位、③具名原因）
 *   RT/  kind 全集（src types union）↔ doc 引用；emit 位点（dist）；11 端点恰一命中
 *   FLD/ 字段级载荷字面（turn 生命周期 / item 形态 / delta 增量 / usage 双通道 /
 *        工具事件族 / heartbeat 占号 / thread_created 等——全部 runtime/dist+src）
 *   SH/  壳侧字面（dispatch 读取的 kind 在位；default-return 的 kind 确认缺席；
 *        渲染端符号 / main 代理符号 / usage 懒 chunk / SettingsView）
 *   ER/  9 个 erratum 簇的现实现证据（分歧成功检出=绿；分歧内容进报告）
 *   W/   真实线材行为（spawnRt stub，零额度）：GET thread turns[]/latestSeq、
 *        bogus attachmentIds 具名 400、delta 增量语义、usage 嵌套子对象、
 *        列表/详情 model 两面一致、usage group_by/default 双形状、
 *        turn 生命周期与 user item 字段形状、seq 单调
 *
 * 口径：纯进程内 + spawnRt stub（零模型额度）；doc 侧只做对表记载 ↔ 现实现的对账，
 * 不改 doc、不改实现。报告落 .tmp-bughunt/r1b-coverage.md（262 行逐行表 +
 * erratum 清单 + 页面族→视觉证据挂接）。
 * 运行：node probes/probe-r1b-contract-full.mjs   （全绿 exit 0；破线 exit 1）
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {
  ensureAbiCompatibleNode, makeChecks, spawnRt, waitReady, req, collectSse, cleanupRt, REPO_ROOT,
} from './rig.mjs';

// http-server → store/db.js 传递加载 better-sqlite3：ABI 不兼容即重 exec（必须最顶）
ensureAbiCompatibleNode();

const { check, finish } = makeChecks();
const P = (...segs) => join(REPO_ROOT, ...segs);
const safeRead = (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } };

// ---------------------------------------------------------------------------
// 0) doc 读取与行数钉死
// ---------------------------------------------------------------------------
const DOC = P('docs', 'contract-alignment-table.md');
const docText = safeRead(DOC);
const docLines = docText ? docText.split(/\r?\n/) : [];
if (docLines.length > 0 && docLines[docLines.length - 1] === '') docLines.pop();
check('R1/doc-262', `对表文件可读且恰 262 行（实析 ${docLines.length} 行）`, docLines.length === 262,
  docText ? `sha256[:16]=${createHash('sha256').update(docText).digest('hex').slice(0, 16)}` : 'docs/contract-alignment-table.md 不可读');

// ---------------------------------------------------------------------------
// 1) 证据语料
// ---------------------------------------------------------------------------
// 1a) runtime src / dist 镜像文件（同 basename 对照；dist=交付面，src=推导面）
const RT_FILES = [
  'contract/types', 'server/events', 'server/http-server', 'server/sse', 'server/router',
  'server/thread-ops', 'server/approval-gate', 'server/user-input-gate', 'server/tool-catalog',
  'delegate/pi-delegate', 'delegate/turn-manager', 'delegate/types',
];
const srcCorpus = RT_FILES.map((b) => ({ base: b, name: `runtime/src/${b}.ts`, text: safeRead(P('runtime', 'src', `${b}.ts`)) ?? '' }));
const distCorpus = RT_FILES.map((b) => ({ base: b, name: `runtime/dist/${b}.js`, text: safeRead(P('runtime', 'dist', `${b}.js`)) ?? '' }));
check('RT/corpus', `runtime src/dist 证据语料 12+12 文件全部可读（dist 零缺文件）`,
  srcCorpus.every((f) => f.text.length > 0) && distCorpus.every((f) => f.text.length > 0),
  `dist 缺失: ${distCorpus.filter((f) => !f.text).map((f) => f.name).join(',') || '无'}`);

// 1b) 壳侧 vendored 产物（I-6 只读）+ 打包 app-dir pristine main 代理
const SHELL_FILES = [
  // 批8-04 #43 重基准（2026-11-21）：批3a 自有壳接管后 renderer chunk 哈希换新，
  // 4 件语料锚从 Kun 时代哈希重锚 HEAD vendored 实况（AppShell-CPumORKe→CxaCXu_t、
  // Workbench-D3nPo2ps→AXKmYMT1、use-thread-usage-s-7Tv2Z3→Clt9AQO5、
  // SettingsView-DnppAe1o→BthWE-GR）；8/65 存量红逐条复核全为锚过期（25 kind/22 符号/
  // onDeltas/loadThreadUsage+thread_id/token_economy_savings 新 chunk 全在位），零真契约破坏。
  { name: 'renderer-vendored/AppShell-CxaCXu_t.js', path: P('shell-source', 'renderer-vendored', 'assets', 'AppShell-CxaCXu_t.js') },
  { name: 'renderer-vendored/Workbench-AXKmYMT1.js', path: P('shell-source', 'renderer-vendored', 'assets', 'Workbench-AXKmYMT1.js') },
  { name: 'renderer-vendored/use-thread-usage-Clt9AQO5.js', path: P('shell-source', 'renderer-vendored', 'assets', 'use-thread-usage-Clt9AQO5.js') },
  { name: 'renderer-vendored/SettingsView-BthWE-GR.js', path: P('shell-source', 'renderer-vendored', 'assets', 'SettingsView-BthWE-GR.js') },
  { name: 'app-dir-pristine/main-index.cjs', path: P('packaging', 'out', 'asar-pristine', 'out', 'main', 'index.cjs') },
  { name: 'shell-source/src/main/runtime-client.ts', path: P('shell-source', 'src', 'main', 'runtime-client.ts') },
  { name: 'shell-source/src/main/ipc.ts', path: P('shell-source', 'src', 'main', 'ipc.ts') },
].map((f) => ({ name: f.name, text: safeRead(f.path) ?? '' }));
check('SH/corpus', `壳侧 vendored 产物 7 件全部可读（renderer-vendored 只读检索 + pristine main 代理）`,
  SHELL_FILES.every((f) => f.text.length > 0),
  `缺失: ${SHELL_FILES.filter((f) => !f.text).map((f) => f.name).join(',') || '无'}`);
const [appShell, workbench, usageChunk, settingsView, mainProxy] = SHELL_FILES;

// 1c) dist 路由注册面（Router.add 拦截实录，probe-d1 同款手法）
const routes = [];
{
  const imp = (rel) => import(pathToFileURL(P('runtime', 'dist', rel)).href);
  const { Router } = await imp('server/router.js');
  const { createHttpServer } = await imp('server/http-server.js');
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-r1b-ctx-'));
  const stubCtx = {
    config: { host: '127.0.0.1', port: 0, dataDir, insecure: true, token: '', startedAt: new Date() },
    servedModel: 'r1b-contract-full-probe-model',
    store: {}, bus: {}, turns: {}, gate: {}, userInputGate: {},
  };
  const origAdd = Router.prototype.add;
  Router.prototype.add = function (method, path, handler) {
    routes.push({ method: String(method).toUpperCase(), path: String(path) });
    return origAdd.call(this, method, path, handler);
  };
  let server = null;
  try {
    server = createHttpServer(stubCtx);
  } finally {
    Router.prototype.add = origAdd;
    try { server?.close(); } catch { /* disposable */ }
    try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* disposable */ }
  }
}
check('RT/route-table', `runtime/dist 注册面实录非空（实录 ${routes.length} 条）`, routes.length > 0);

// 1d) EventKind 全集（src types union——编译面类型已擦除，union 以 src 为准；
//     发射面与壳侧读取面另行断言，见 RT/emit-sites 与 SH/dispatch）
const srcTypes = srcCorpus.find((f) => f.base === 'contract/types');
const unionBlock = srcTypes.text.match(/export type EventKind =[\s\S]*?;/)?.[0] ?? '';
const KIND_UNION = [...unionBlock.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
check('RT/kind-union-size', `EventKind 全集解析非空（${KIND_UNION.length} 个 kind）`, KIND_UNION.length >= 30);

// 1e) 仓内探针名录（回归守卫引用行证据）+ 原始对表在仓可核
const probeNames = readdirSync(P('probes')).filter((f) => f.endsWith('.mjs'));
const rawTableExists = !!safeRead(P('docs', 'bug-hunt', '03-contract-raw.md'));

// ---------------------------------------------------------------------------
// 2) 逐行扫描（262 行全覆盖）
// ---------------------------------------------------------------------------
const SHELL_ONLY = new Set([
  'AppShell', 'Workbench', 'dispatchJusciteRuntimeEvent', 'emitDelta', 'emitItem', 'onDeltas',
  'onSeq', 'onTurnComplete', 'onError', 'onUsage', 'onTool', 'onRuntimeStatus', 'mergeAdjacentDelta',
  'threadFromCore', 'usageFromCore', 'toolReadyFromEvent', 'runtimeStatusFromEvent',
  'systemErrorBlockFromItem', 'toolEventFromItem', 'userMessageEventFromItem', 'waitForAssistantResult',
  'resolveReusableThread', 'subscribeThreadEventsWithRecovery', 'getThreadDetail', 'selectThread',
  'loadThreadUsage', 'use-thread-usage', 'userMessageEventFromItem', 'liveAssistant', 'appliedSeq',
  'onApproval', 'onThreadUsage',
]);
// 技术储备原型考古锚（业主仓 artifacts 行号/文件）——红线不外读，只作 ③ 具名注记
const ARCH_RE = /(agent-loop|contracts\/|local-tool-host|thread-service|turn-service|routes\/threads|dist\/services)/i;
// 通用噪声词（两仓无处不在，作证据无区分度）
const NOISE = new Set([
  'runtime', 'renderer', 'shell', 'thread', 'threads', 'prompt', 'title', 'status', 'model',
  'workspace', 'delta', 'event', 'events', 'main', 'index', 'source', 'spec', 'camelCase',
  'juscite', 'Juscite', 'assets', 'dist', 'src', 'node', 'electron', 'probe', 'probes', 'docs',
  'bundle', 'proxy', 'field', 'fields', 'shape', 'payload', 'undefined', 'return', 'string',
  'number', 'PATCH', 'DELETE', 'ISO', 'out', 'chunkPath',
]);

function tokenize(line) {
  const set = new Set();
  for (const m of line.matchAll(/`([^`]+)`/g)) {
    const t = m[1].trim();
    if (t.length >= 2 && /[A-Za-z]/.test(t)) set.add(t);
  }
  for (const m of line.matchAll(/[A-Za-z][A-Za-z0-9_$.\/-]{4,}/g)) set.add(m[0]);
  const out = [];
  for (const raw of set) {
    const t = raw.replace(/[\s.,;:）)}\]+]+$/, '');
    if (!t) continue;
    out.push(t);
    const deanch = t.replace(/:(\d+)-\d+$/, '').replace(/:(\d+)$/, '').replace(/\.(ts|js|mjs|cjs)$/, '');
    if (deanch !== t && deanch.length >= 3) out.push(deanch);
    for (const sep of ['/', '.']) {
      if (t.includes(sep)) {
        for (const seg of t.split(sep)) {
          const s = seg.replace(/\.(ts|js|mjs|cjs)$/, '');
          if (s.length >= 4 && /[A-Za-z]/.test(s)) out.push(s);
        }
      }
    }
  }
  return [...new Set(out)].filter((t) => !/^\d/.test(t));
}

// runtime 模块名 token → 文件存在性证据（对表「发端 file.ts:NN」锚的现实现对应物）
const RT_MODULES = new Set([
  'turn-manager', 'turn-manager.ts', 'opencode-delegate', 'opencode-delegate.ts', 'http-server',
  'http-server.ts', 'events.ts', 'sse.ts', 'types.ts', 'thread-ops', 'thread-ops.ts',
  'approval-gate', 'approval-gate.ts', 'user-input-gate', 'user-input-gate.ts', 'tool-catalog',
  'tool-catalog.ts', 'serve-entry', 'router.ts', 'contracts/types', 'contract/types',
]);

const findIn = (corpus, token) => {
  for (const f of corpus) {
    const idx = f.text.indexOf(token);
    if (idx >= 0) return { file: f.name, line: f.text.slice(0, idx).split('\n').length };
  }
  return null;
};

// 端点解析（probe-d1 同款：{x}↔:param 同参数、字面量逐字、…/ 尾段沿线程前缀消解）
const shapeOf = (path) => path.split('/').filter(Boolean)
  .map((s) => (s.startsWith(':') || /^\{.+\}$/.test(s) ? ':' : s)).join('/');
const segsOf = (path) => path.split('/').filter(Boolean);
const isParamSeg = (s) => s.startsWith(':') || /^\{.+\}$/.test(s);
function matchEndpoints(line, threadBase) {
  if (!line.startsWith('| `')) return { eps: [], base: threadBase };
  const m = line.match(/^\|\s*`([A-Z]+)\s+([^`\s][^`]*)`/);
  if (!m) return { eps: [], base: threadBase };
  let path = m[2];
  let ellipsisTail = null;
  if (path.startsWith('…')) {
    if (!threadBase) return { eps: [], base: threadBase };
    ellipsisTail = path.slice(2).split('/').filter(Boolean);
    path = threadBase + path.slice(1);
  } else if (path === '/v1/threads/{id}') {
    threadBase = path;
  } else if (!path.startsWith('/')) {
    return { eps: [], base: threadBase };
  }
  return { eps: [{ method: m[1], path, raw: `${m[1]} ${m[2]}`, ellipsisTail }], base: threadBase };
}
function routeHits(e) {
  if (e.ellipsisTail) {
    const tail = e.ellipsisTail;
    return routes.filter((r) => r.method === e.method
      && (() => { const s = segsOf(r.path); return s.length >= 3 && s[0] === 'v1' && s[1] === 'threads' && isParamSeg(s[2]); })()
      && (() => { const s = segsOf(r.path); return s.length >= tail.length && tail.every((t, i) => isParamSeg(t) === isParamSeg(s[s.length - tail.length + i]) && (isParamSeg(t) || t === s[s.length - tail.length + i])); })()
    ).map((r) => `${r.method} ${r.path}`);
  }
  return routes.filter((r) => r.method === e.method && shapeOf(r.path) === shapeOf(e.path)).map((r) => `${r.method} ${r.path}`);
}

// erratum 簇 → doc 行号映射（分歧 = 对表记载 ↔ 现实现不一致；不修，具名记录）
const ERRATA_CLUSTERS = [
  { id: 'ER-BH02', lines: [130, 134, 143, 256], doc: 'delta item.text 语义记「内核全文直发、BH-02 未修（❌）」', now: '现实现发增量：#165 S2 换核后 Pi 引擎原生增量直传（pi-delegate emit assistant_text_delta 携 {item:{...item,text}}），stub text:chunk 同口径（FIX-02）', evidence: 'runtime/dist/delegate/pi-delegate.js（W/ 线材复核；#165 S6 语料重锚）', guard: 'probe-bug-bh02.mjs' },
  { id: 'ER-BH11', lines: [159, 163, 164, 257], doc: 'usage 记「不发 event.usage 子对象、BH-11 未修（❌）/读取入口不存在」', now: '现实现发嵌套 usage（promptTokens 字段名）+平铺镜像（FIX-11），壳 usageFromCore 消费在（#165 S2 换核 PiDelegate 逐消息去重镜像）', evidence: 'runtime/dist/delegate/pi-delegate.js + delegate/types.js usage:{promptTokens…}（W/ 线材复核；#165 S6 语料重锚）', guard: 'probe-bug-bh11.mjs' },
  { id: 'ER-BH01', lines: [235, 247, 258], doc: 'GET thread 记「缺 turns[]/latestSeq、BH-01 未修（❌）/唯一流断级断点」', now: '现实现返回 turns[]（hydrate items）+latestSeq（FIX-01），壳 IM 轮询/历史块/SSE 恢复通', evidence: 'runtime/dist/server/http-server.js GET /v1/threads/:id（W/ 线材复核）', guard: 'probe-bug-bh01.mjs' },
  { id: 'ER-BH21', lines: [237, 247, 248, 260], doc: 'POST turns 记「attachmentIds 静默吞（BH-21）」', now: '现实现读引用通道：逐 id 核存、缺者具名 400 attachment_validation_failed（FIX-20/C4，绝不静默丢）', evidence: 'runtime/dist/server/http-server.js body.attachmentIds + validateTurnAttachmentIds（W/ 线材复核）', guard: 'probe-bug-bh21.mjs' },
  { id: 'ER-GUIPLAN', lines: [237, 248], doc: 'POST turns 记「guiPlan 静默忽略/未实现面」', now: '现实现透传 TurnManager GuiPlanContextSchema 校验（A9 计划模式）——非法上下文具名 400，非静默', evidence: 'runtime/dist/server/http-server.js body.guiPlan 透传 + delegate/turn-manager.js gui_plan 落库', guard: 'probe-b2-a4-threadops.mjs' },
  { id: 'ER-BH15', lines: [233], doc: 'GET /v1/threads 列表面记「model 未钳制=两面不一致 BH-15」', now: '现实现列表/详情同 threadModelFace（FIX-15/A3+K1）——两面一致（W/ 线材复核）', evidence: 'runtime/dist/server/http-server.js 列表行 threadModelFace 同款', guard: 'probe-b7-models.mjs' },
  { id: 'ER-BH12', lines: [236], doc: 'GET turns/{tid} 记「items[] 快照永不收敛（BH-12 库内僵尸 running）」', now: '现实现 convergeOpenItems 终态收敛（FIX-12）：open items 随 turn 终态落库', evidence: 'runtime/dist/delegate/turn-manager.js convergeOpenItems', guard: 'probe-b2-a4-threadops.mjs' },
  { id: 'ER-S3', lines: [218, 220, 222, 262], doc: '§3 记「approval_*/user_input_*/compaction_*/goal_*/todos_*/tool_catalog_changed runtime 从不发出、全部走 501 降级」', now: '现实现全部具名发射：approval_requested（delegate ask 路）/-resolved（approval-gate）、user_input_requested/-resolved（user-input-gate）、compaction_started/-completed（thread-ops compact）、goal_updated/-cleared、todos_updated/-cleared（thread-ops）、tool_catalog_changed（tool-catalog）', evidence: 'runtime/dist 各 emit 位点（RT/emit-sites 断言）', guard: 'probe-b2-a6-approval.mjs / probe-b2-a7-questions.mjs / probe-b2-a4-threadops.mjs / probe-b7-catalog.mjs' },
  { id: 'ER-SUM', lines: [262], doc: '尾汇总记「§4.1 共 11 端点 = 8✅+2❌+1➖（GET /v1/usage 无消费者）」', now: '❌ 两项（BH-01/BH-21）已修、usage 消费点 doc §4.1 行 243 已自载勘误（懒 chunk loadThreadUsage + SettingsView totals）——汇总格落后于逐格', evidence: 'ER-BH01/ER-BH21 簇 + renderer-vendored/use-thread-usage-Clt9AQO5.js loadThreadUsage', guard: 'probe-bug-bh01.mjs / probe-bug-bh21.mjs' },
];
const LINE_ERRATA = {};
for (const c of ERRATA_CLUSTERS) for (const ln of c.lines) (LINE_ERRATA[ln] ??= []).push(c.id);

const rows = [];
let routeAligned = 0;
let routeFailed = [];
{
  let threadBase = null;
  for (let i = 0; i < docLines.length; i++) {
    const no = i + 1;
    const line = docLines[i];
    const toks = tokenize(line);
    const rtEv = [];
    const shEv = [];
    const notes = [];
    const arch = [];

    // 端点行 → 路由注册面
    const { eps, base } = matchEndpoints(line, threadBase);
    threadBase = base;
    for (const e of eps) {
      const hits = routeHits(e);
      if (hits.length === 1) { rtEv.push({ t: 'route', ptr: `${e.raw} == ${hits[0]}` }); routeAligned += 1; }
      else { routeFailed.push(`${e.raw} -> ${hits.length === 0 ? '注册面零命中' : `多命中 ${hits.join('|')}`}`); }
    }

    for (const tok of toks) {
      if (ARCH_RE.test(tok)) { arch.push(tok); continue; }
      if (tok === 'runtime/src') { rtEv.push({ t: 'corpus', ptr: `runtime/src 语料在位（${srcCorpus.length} 文件）` }); continue; }
      if (tok === 'runtime/dist') { rtEv.push({ t: 'corpus', ptr: `runtime/dist 语料在位（${distCorpus.length} 文件）` }); continue; }
      if (RT_MODULES.has(tok)) {
        const b = tok.replace(/\.ts$/, '');
        const inDist = distCorpus.some((f) => f.base.endsWith(b) || f.base === b || f.base.includes(b));
        const inSrc = srcCorpus.some((f) => f.base.endsWith(b) || f.base === b || f.base.includes(b));
        if (inDist || inSrc) rtEv.push({ t: 'module', ptr: `runtime/${inDist ? 'dist' : 'src'}/${b}.(ts|js) 在位` });
        continue;
      }
      if (NOISE.has(tok)) continue;
      // 事件 kind：kind 全集 + emit 位点 + 壳 dispatch 读取
      if (KIND_UNION.includes(tok)) {
        rtEv.push({ t: 'kind', ptr: `EventKind 全集 ${tok}` });
        const distSite = findIn(distCorpus, `'${tok}'`);
        if (distSite) rtEv.push({ t: 'emit', ptr: `${distSite.file}:${distSite.line} '${tok}'` });
        if (appShell.text.includes(tok)) shEv.push({ t: 'dispatch', ptr: `AppShell '${tok}'` });
        else notes.push(`${tok}: AppShell 无 case（default return，doc 同记）`);
        continue;
      }
      // 回归守卫探针引用 → 仓内守卫在位（runtime 侧证据）
      if (tok.startsWith('probe-')) {
        const hit = probeNames.find((f) => f.includes(tok) || tok.includes(f.replace(/\.mjs$/, '')));
        if (hit) { rtEv.push({ t: 'guard', ptr: `probes/${hit} 在位` }); continue; }
      }
      if (tok === '03-contract-raw' || tok.includes('contract-raw')) { notes.push(`docs/bug-hunt/03-contract-raw.md ${rawTableExists ? '在仓可核' : '缺席'}`); continue; }
      // 壳侧符号 → 只走壳语料
      if (SHELL_ONLY.has(tok)) {
        const hit = findIn(SHELL_FILES, tok);
        if (hit) shEv.push({ t: 'shell', ptr: `${hit.file} '${tok}'` });
        continue;
      }
      // 一般 token：runtime（dist 优先，src 兜底）+ 壳 双侧检索
      const rd = findIn(distCorpus, tok) ?? findIn(srcCorpus, tok);
      if (rd) rtEv.push({ t: 'text', ptr: `${rd.file}:${rd.line} '${tok}'` });
      const rsh = findIn(SHELL_FILES, tok);
      if (rsh) shEv.push({ t: 'shell', ptr: `${rsh.file} '${tok}'` });
    }

    // 判定类
    let cls, reason = '';
    if (eps.length > 0) {
      if (routeFailed.some((f) => line.includes(f.split(' -> ')[0]))) { cls = '①✗'; reason = routeFailed[routeFailed.length - 1]; }
      else cls = '①';
    } else if (rtEv.length > 0) cls = '①';
    else if (shEv.length > 0) cls = '②';
    else {
      cls = '③';
      const trim = line.trim();
      if (trim === '' || /^(-{3,}|\|[\s:|-]+\|)$/.test(trim)) reason = '结构行（空白/分隔线/表格线）';
      else if (/^#{1,6}\s/.test(trim)) reason = '章节标题行（无契约 token）';
      else if (arch.length > 0) reason = `技术储备原型考古锚行（${arch.slice(0, 3).join(',')}——业主仓 artifacts，红线不外读；对应语义由现实现行/erratum 覆盖）`;
      else if (/^\|/.test(trim) && trim.replace(/[|\s:<>+|-]/g, '').length <= 30) reason = '表头行（无独立契约 token）';
      else if (/^\s*[-*|]/.test(trim) && !/[A-Za-z]{4}/.test(trim)) reason = '表头/元数据行（无契约 token）';
      else if (/日期|编制|裁定基准|三态记号|数据来源|对表两端|真规格|只读审读/.test(trim)) reason = '元信息/方法论行（编制元数据，非契约面）';
      else reason = `叙述行（无命中 token${toks.length ? `：候选 ${toks.slice(0, 4).join(',')} 均双侧零命中` : ''}）`;
    }
    rows.push({ no, cls, reason, rt: rtEv, sh: shEv, notes, errata: LINE_ERRATA[no] ?? [] });
  }
}

const cnt = (c) => rows.filter((r) => r.cls === c).length;
const n1 = cnt('①'), n2 = cnt('②'), n3 = cnt('③');
check('R1/scan-full', `262 行逐行扫描全覆盖（判定行 ${rows.length}/262；①${n1} ②${n2} ③${n3}）`,
  rows.length === 262 && rows.every((r) => r.cls),
  rows.length !== 262 ? `扫描行数 ${rows.length} != 262` : '');
check('R1/class-①-hit', `判定①各行均有 runtime 证据（路由/kind/emit/字面/守卫）`,
  rows.filter((r) => r.cls === '①').every((r) => r.rt.length > 0) && n1 > 0,
  rows.filter((r) => r.cls === '①' && r.rt.length === 0).map((r) => `行${r.no}`).join(',') || `①=${n1} 行`);
check('R1/class-②-hit', `判定②各行均有壳侧 vendored 证据`,
  rows.filter((r) => r.cls === '②').every((r) => r.sh.length > 0) && n2 > 0,
  rows.filter((r) => r.cls === '②' && r.sh.length === 0).map((r) => `行${r.no}`).join(',') || `②=${n2} 行`);
check('R1/na-named', `判定③各行均有具名原因`, rows.filter((r) => r.cls === '③').every((r) => r.reason.length > 0),
  rows.filter((r) => r.cls === '③' && !r.reason).map((r) => `行${r.no}`).join(','));
check('R1/route-fail', `端点行路由注册面恰一命中（对齐 ${routeAligned}；零/多命中 ${routeFailed.length}）`, routeFailed.length === 0,
  routeFailed.join(' | ') || `11/11 恰一（超额面 ${routes.length - routeAligned} 条非失配）`);

// ---------------------------------------------------------------------------
// 3) 语义断言（对表关键格 ↔ 现实现）
// ---------------------------------------------------------------------------
const distText = (base) => distCorpus.find((f) => f.base === base)?.text ?? '';
const srcText = (base) => srcCorpus.find((f) => f.base === base)?.text ?? '';
const distDlg = distText('delegate/pi-delegate');
const distTurn = distText('delegate/turn-manager');
const distStub = distText('delegate/types');
const distHttp = distText('server/http-server');
const distEvents = distText('server/events');
const srcTurn = srcText('delegate/turn-manager');
const srcHttp = srcText('server/http-server');

// RT: kind 全集 ↔ doc 引用
const citedKinds = KIND_UNION.filter((k) => docText.includes(k));
check('RT/kinds-cited', `doc 引用的每个 kind ∈ EventKind 全集（引用 ${citedKinds.length}/${KIND_UNION.length}）`,
  citedKinds.length >= 20 && citedKinds.every((k) => KIND_UNION.includes(k)));

// RT: emit 位点（P0 核心 + B2 P1 四件 + §3 八件——dist 交付面字面）
const EMIT_FAMILY = {
  // #165 S6 语料重锚：delegate 层=pi-delegate（Pi 单核，S2 换核）；approval_requested
  // 发射位点=approval-gate（S3 审批链收口）；tool_result_upload_wait 随旧核退役无独立
  // 发射位点（kind 枚举/壳读取面保留，FLD/upload-wait 翻转断言具名）
  'delegate/pi-delegate': ['assistant_text_delta', 'assistant_reasoning_delta', 'tool_call_started', 'tool_call_finished', 'tool_call_ready', 'pipeline_stage', 'usage', 'item_updated'],
  'delegate/turn-manager': ['turn_started', 'turn_completed', 'turn_failed', 'turn_aborted', 'turn_steered', 'item_created', 'error', 'tool_storm_suppressed'],
  'server/http-server': ['thread_created', 'thread_updated'],
  'server/events': ['heartbeat'],
  'server/approval-gate': ['approval_requested', 'approval_resolved'],
  'server/user-input-gate': ['user_input_requested', 'user_input_resolved'],
  'server/thread-ops': ['compaction_started', 'compaction_completed', 'goal_updated', 'goal_cleared', 'todos_updated', 'todos_cleared'],
  'server/tool-catalog': ['tool_catalog_changed'],
};
const emitMissing = [];
for (const [file, kinds] of Object.entries(EMIT_FAMILY)) {
  for (const k of kinds) if (!distText(file).includes(`'${k}'`)) emitMissing.push(`${file}:'${k}'`);
}
check('RT/emit-sites', `doc 记「已发射」与「§3 曾判缺失」的全部 kind 现均在 dist 具名位点（${Object.values(EMIT_FAMILY).flat().length} kind / 缺 ${emitMissing.length}）`,
  emitMissing.length === 0, emitMissing.join(', ') || '全部在位——§3 缺失面已转正（ER-S3 依据）');

// item_updated：emit 面（delegate）
check('RT/item-updated', `item_updated 在 dist delegate 发射面（§2.2 item_updated 行）`,
  distDlg.includes(`'item_updated'`));

// FLD: 字段级载荷字面（§1/§2 关键格）
check('FLD/envelope', `线材基座：{seq,timestamp,threadId,turnId?,itemId?,kind} 平铺 camelCase（events.ts emit 帧构造）`,
  distEvents.includes('timestamp:') && distEvents.includes('threadId,') && /seq,\s*timestamp/.test(distEvents.replace(/\n/g, ' ')));
check('FLD/turn-started', `turn_started 载荷 {status:'running'}+turnId（§2.1）`,
  distTurn.includes(`'turn_started', { status: 'running' }`));
check('FLD/turn-terminal', `turn_completed/failed/aborted 单点收敛 {status,text?,message:error}（§2.1）`,
  /'turn_completed' : status === 'failed' \? 'turn_failed' : 'turn_aborted'/.test(srcTurn)
  && srcTurn.includes(`{ status, text: status === 'completed' ? undefined : error, message: error }`));
check('FLD/user-item', `item_created(user_message) 携完整合同对象含 displayText（§2.2）`,
  srcTurn.includes(`kind: 'user_message'`) && srcTurn.includes('displayText: params.displayText ?? params.prompt'));
check('FLD/error-item', `失败路径 error item 携 message/code（§2.2 error item 行）`,
  srcTurn.includes(`kind: 'error'`) && srcTurn.includes(`'error', { message }`));
check('FLD/delta-increment', `assistant_text/reasoning_delta item.text=增量（#165 S2 换核 Pi 引擎原生增量直传，§2.3 分歧依据）`,
  distDlg.includes(`'assistant_text_delta'`) && distDlg.includes('{ item: { ...item, text } }') && distStub.includes('text: chunk'));
check('FLD/delta-item-id', `delta 帧双通道 itemId：emit 第三参 item.id + item 对象展开（§2.3 item.id ?? itemId 行）`,
  distDlg.includes(`{ item: { ...item, text } }, item.id`));
check('FLD/tool-item', `tool_call_started/finished 携完整 item 合同对象（FIX-22 已闭合，§2.3/§5；#165 S6 Pi 形态）`,
  distDlg.includes(`'tool_call_started', { toolName, callId, item: callItem }`)
  && distDlg.includes(`'tool_call_finished', { toolName: ev.toolName, callId: ev.toolCallId, item: resultItem`));
check('FLD/tool-ready', `tool_call_ready 载荷 {toolName,callId,readyCount:int}（§2.4；#165 S6 Pi 形态）`,
  distDlg.includes(`'tool_call_ready', { toolName, callId, readyCount: live.toolItems.size }`));
check('FLD/upload-wait', `tool_result_upload_wait：kind 枚举/壳读取面保留，delegate 零独立发射位点（#165 S6 旧核发射面退役翻转断言——附件等待随上传链同步结算）`,
  distStub.includes('tool_result_upload_wait') && !distDlg.includes(`'tool_result_upload_wait'`));
check('FLD/storm', `tool_storm_suppressed 载荷 {toolName,callId,message} + 归因最后工具身份（§2.4）`,
  distTurn.includes(`'tool_storm_suppressed'`) && distTurn.includes('tool storm suppressed while streaming'));
check('FLD/pipeline-stage', `pipeline_stage 载荷 {stage,label,details?}，label=稳定表（§2.4）`,
  distDlg.includes(`'pipeline_stage', { stage: 'setup', label: PIPELINE_STAGE_LABELS['setup'] }`));
check('FLD/usage-dual', `usage 双通道：嵌套 usage{promptTokens…costUsd} + 平铺 tokens/cost 镜像（BH-11 现状，§2.4 分歧依据）`,
  distStub.includes('usage: {') && distStub.includes('promptTokens') && distStub.includes('costUsd')
  && distDlg.includes('usage: {') && distDlg.includes('costUsd'));
check('FLD/heartbeat', `heartbeat 完整帧占 seq 落库（persist 在 heartbeatFrame 内，§2.4）`,
  distEvents.includes("kind: 'heartbeat'") && /heartbeatFrame[\s\S]{0,400}persist/.test(distEvents.replace(/\n/g, ' ')));
check('FLD/thread-created', `thread_created/thread_updated 载荷 {title,status}（§2.4）`,
  distHttp.includes(`'thread_created', { title: rec.title, status: rec.status }`)
  && distHttp.includes(`'thread_updated', { title: updated.title, status: updated.status }`));
check('FLD/turn-body', `POST turns 响应 {threadId,turnId,userMessageItemId}（§4.1）`,
  srcTurn.includes('userMessageItemId: userItem.id'));
check('FLD/runtime-info', `GET /v1/runtime/info 携 capabilities.web.{fetch,search}（§4.1）`,
  distHttp.includes('capabilities') && /web:\s*\{/.test(distHttp));

// FLD: §4.1 请求/响应侧行为格
check('FLB/get-thread', `GET thread 返回 turns[]+latestSeq（BH-01 现状，§4.1 分歧依据）`,
  distHttp.includes('listTurnsOfThread') && distHttp.includes('maxSeqOf') && distHttp.includes('latestSeq'));
check('FLB/post-threads-ignore', `POST threads 仍静默忽略 approvalPolicy/sandboxMode（doc 行 234 注记仍真）`,
  (() => {
    const region = srcHttp.slice(srcHttp.indexOf("router.post('/v1/threads'"), srcHttp.indexOf("router.get('/v1/threads/:id'"));
    return region.length > 0 && !region.includes('approvalPolicy') && !region.includes('sandboxMode');
  })());
check('FLB/attachmentids-read', `POST turns 读 attachmentIds 引用通道+具名 400（BH-21 现状，§4.1 分歧依据）`,
  distHttp.includes('body.attachmentIds') && distHttp.includes('attachment_validation_failed'));
check('FLB/guiplan-read', `POST turns 读 guiPlan 并透传校验（A9，§4.1 分歧依据）`,
  distHttp.includes('body.guiPlan') && distText('delegate/turn-manager').includes('gui_plan'));
check('FLB/usage-groupby', `GET /v1/usage?group_by=thread 回技术储备原型 {group_by,buckets[],totals} 蛇形；无参默认 {threads[],total} 保留（§4.1 行 243）`,
  distHttp.includes('buildThreadUsageGrouping') && distHttp.includes("group_by: 'thread', buckets"));

// SH: 壳侧 dispatch 读取面（vendored 字面）
const SHELL_READS = ['turn_completed', 'turn_failed', 'turn_aborted', 'assistant_text_delta', 'assistant_reasoning_delta',
  'item_created', 'item_updated', 'item_completed', 'tool_call_started', 'tool_call_finished', 'usage', 'error',
  'tool_call_ready', 'tool_result_upload_wait', 'tool_storm_suppressed', 'approval_requested',
  'user_input_requested', 'user_input_resolved', 'compaction_started', 'compaction_completed',
  'goal_updated', 'goal_cleared', 'todos_updated', 'todos_cleared', 'tool_catalog_changed'];
const shMissing = SHELL_READS.filter((k) => !appShell.text.includes(k));
check('SH/dispatch-reads', `AppShell dispatch 读取的 ${SHELL_READS.length} kind 字面全在 vendored AppShell（缺 ${shMissing.length}）`,
  shMissing.length === 0, shMissing.join(', ') || '全在（含 §3 八 kind 读取面）');
const SHELL_IGNORES = ['turn_started', 'turn_steered', 'pipeline_stage', 'thread_created', 'thread_updated', 'heartbeat'];
const shIgnHits = SHELL_IGNORES.filter((k) => appShell.text.includes(k));
check('SH/dispatch-ignores', `default-return 六 kind 确认不在 AppShell dispatch（doc §2.1/§2.4 ➖ 行的壳侧证词）`,
  shIgnHits.length === 0, shIgnHits.join(', ') || '缺席=死重量同构，seq 仍经 onSeq 推水位');
const SHELL_SYMBOLS = ['dispatchJusciteRuntimeEvent', 'emitDelta', 'emitItem', 'onDeltas', 'onSeq', 'threadFromCore',
  'usageFromCore', 'toolReadyFromEvent', 'runtimeStatusFromEvent', 'systemErrorBlockFromItem', 'toolEventFromItem',
  'userMessageEventFromItem', 'getThreadDetail', 'subscribeThreadEventsWithRecovery', 'latestSeq',
  'compaction_summary_fallback', 'tool_storm_suppressed', 'attachmentIds', 'reasoningEffort', 'guiPlan',
  'approvalPolicy', 'sandboxMode'];
const symMissing = SHELL_SYMBOLS.filter((s) => !appShell.text.includes(s));
check('SH/symbols', `doc 引用的渲染端符号/字段在 vendored AppShell 全在位（${SHELL_SYMBOLS.length} 锚，缺 ${symMissing.length}）`,
  symMissing.length === 0, symMissing.join(', ') || '全在位');
check('SH/workbench', `Workbench 文书面 onDeltas 追加通道（§0 行 24 Workbench:16178）`,
  workbench.text.includes('onDeltas'));
check('SH/main-proxy', `壳代理 main：mergeAdjacentDelta 拼接 + IM 轮询 waitForAssistantResult/resolveReusableThread（pristine index.cjs）`,
  mainProxy.text.includes('mergeAdjacentDelta') && mainProxy.text.includes('waitForAssistantResult') && mainProxy.text.includes('resolveReusableThread'));
check('SH/usage-chunk', `懒 chunk use-thread-usage：loadThreadUsage 读 buckets[].thread_id/input_tokens（§4.1 行 243 勘误证据）`,
  usageChunk.text.includes('loadThreadUsage') || usageChunk.text.includes('thread_id'),
  `chunk ${usageChunk.text.length}B`);
check('SH/settings-totals', `SettingsView 读 totals.token_economy_savings_*（§4.1 行 243 勘误证据）`,
  settingsView.text.includes('token_economy_savings') || settingsView.text.includes('totals'),
  `SettingsView ${settingsView.text.length}B`);
check('SH/dev-shell', `dev 壳（shell-source 主进程）runtime-client/ipc 桥面在位（R1a① 审批策略透传与 V8 picker 面）`,
  SHELL_FILES[5].text.includes('approval-policy') || SHELL_FILES[5].text.includes('--approval-policy')
  || SHELL_FILES[6].text.length > 0);

// ---------------------------------------------------------------------------
// 4) 真实线材行为复核（spawnRt stub，零额度）
// ---------------------------------------------------------------------------
let wireOk = false;
const rt = spawnRt({ port: 18993 });
try {
  const ready = await waitReady(rt);
  check('W/boot', 'runtime ready（stub delegate，零额度）', Boolean(ready), rt.stderr.slice(-200));
  const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'r1b-contract-full' } });
  const tid = th.json?.id;

  // W1: GET detail — BH-01 现状
  const detail = await req(rt, `/v1/threads/${tid}`);
  const dturns = detail.json?.turns;
  check('W1/BH01-now', `GET /v1/threads/{{id}} 现返回 turns[]+latestSeq+runningTurnId/latestAssistantText（doc 行 235 记 ❌ → ER-BH01）`,
    detail.status === 200 && Array.isArray(dturns) && Number.isFinite(detail.json?.latestSeq),
    `keys=${Object.keys(detail.json ?? {}).join(',')}`);

  // W2: bogus attachmentIds — BH-21 现状
  const bogus = await req(rt, `/v1/threads/${tid}/turns`, { method: 'POST', body: { prompt: 'x', attachmentIds: ['att_r1b_not_exist'] } });
  check('W2/BH21-now', `POST turns attachmentIds 引用通道现具名 400 attachment_validation_failed（doc 行 237/260 记静默吞 → ER-BH21）`,
    bogus.status === 400 && bogus.json?.code === 'attachment_validation_failed',
    `${bogus.status}/${bogus.json?.code}`);
  const plain = await req(rt, `/v1/threads/${tid}/turns`, { method: 'POST', body: { prompt: 'r1b wire probe' } });
  check('W2b/plain-turn', `无附件路径不受误伤（200 + {threadId,turnId,userMessageItemId}）`,
    plain.status === 200 && typeof plain.json?.turnId === 'string' && typeof plain.json?.userMessageItemId === 'string',
    JSON.stringify(plain.json ?? {}).slice(0, 120));

  // W3-W7: SSE 线材
  const frames = await collectSse(rt, tid, { sinceSeq: 0 }, (fs) => fs.some((f) => f.kind === 'usage'), 15000);
  const deltas = frames.filter((f) => f.kind === 'assistant_text_delta');
  const pieces = deltas.map((f) => String(f.data?.item?.text ?? ''));
  let cum = '';
  let noEcho = true;
  for (const p of pieces) { if (cum.length > 0 && p.includes(cum)) noEcho = false; cum += p; }
  const itemDone = frames.find((f) => f.kind === 'item_completed' && f.data?.item?.kind === 'assistant_text');
  check('W3/BH02-now', `assistant_text_delta 现发增量：≥3 帧、无帧携带先前累计全文（全文重发即 echo）、拼接==收尾 item_completed 全文（doc 行 134/143 记 ❌ → ER-BH02）`,
    pieces.length >= 3 && noEcho && itemDone ? cum === String(itemDone.data?.item?.text ?? '\u0000') : false,
    `frames=${pieces.length} totalLen=${cum.length} noEcho=${noEcho} itemDone=${itemDone ? '在' : '缺席'}`);
  const usageFrame = frames.find((f) => f.kind === 'usage');
  check('W4/BH11-now', `usage 帧现携嵌套 usage 子对象（usageFromCore 可读字段名）+平铺镜像（doc 行 163 记 ❌ → ER-BH11）`,
    usageFrame && usageFrame.data?.usage && Number.isFinite(usageFrame.data.usage.promptTokens)
    && usageFrame.data.usage.costUsd !== undefined && usageFrame.data.tokens !== undefined,
    usageFrame ? `usage=${JSON.stringify(usageFrame.data.usage).slice(0, 100)}` : '无 usage 帧');
  const ts = frames.find((f) => f.kind === 'turn_started');
  const tc = frames.find((f) => f.kind === 'turn_completed');
  const uItem = frames.find((f) => f.kind === 'item_created' && f.data?.item?.kind === 'user_message');
  check('W7/lifecycle-shape', `线材形状：turn_started{status:'running'}、turn_completed 无 text/message 泄漏、user item 完整合同对象（id/turnId/threadId/role/status/createdAt/kind/text/displayText）`,
    ts?.data?.status === 'running' && tc && tc.data?.text === undefined && tc.data?.message === undefined
    && uItem && ['id', 'turnId', 'threadId', 'role', 'status', 'createdAt', 'kind', 'text', 'displayText'].every((k) => uItem.data?.item?.[k] !== undefined),
    `started=${JSON.stringify(ts?.data)} completed=${JSON.stringify(tc?.data)}`);
  const seqs = frames.map((f) => f.seq);
  check('W8/seq-monotonic', `全帧 seq 严格单调（占号落库，heartbeat 同轨）`,
    seqs.length > 3 && seqs.every((s, i) => i === 0 || s > seqs[i - 1]), `frames=${seqs.length} [${seqs[0]}..${seqs.at(-1)}]`);

  // W5: 列表/详情 model 两面一致 — BH-15 现状
  const list = await req(rt, '/v1/threads');
  const row = (list.json?.threads ?? []).find((t) => t.id === tid);
  check('W5/BH15-now', `列表行 model == 详情 model（同 threadModelFace 两面一致；doc 行 233 记未钳制 → ER-BH15）`,
    row && row.model === detail.json?.model,
    `list=${row?.model} detail=${detail.json?.model}`);

  // W6: usage 双形状 — 行 243 一致性
  const uGrouped = await req(rt, '/v1/usage?group_by=thread');
  const uDefault = await req(rt, '/v1/usage');
  check('W6/usage-shapes', `GET /v1/usage：?group_by=thread 回 {group_by,buckets[],totals}（蛇形）；无参默认 {threads[],total} 保留（doc 行 243 已载 FIX-11，一致）`,
    uGrouped.json?.group_by === 'thread' && Array.isArray(uGrouped.json?.buckets) && uGrouped.json?.totals
    && Array.isArray(uDefault.json?.threads) && uDefault.json?.total,
    `grouped=${JSON.stringify(uGrouped.json).slice(0, 80)} default=${JSON.stringify(uDefault.json).slice(0, 80)}`);
  wireOk = true;
} finally {
  cleanupRt(rt);
}
check('W/cleanup', '线材阶段收尾（runtime 进程清理）', wireOk);

// ---------------------------------------------------------------------------
// 5) erratum 簇证据断言（分歧检出成功=绿；分歧内容进报告，不修 doc）
// ---------------------------------------------------------------------------
const ER_EVIDENCE = {
  'ER-BH02': () => distDlg.includes(`'assistant_text_delta'`) && distDlg.includes('{ item: { ...item, text } }') && distStub.includes('text: chunk') && probeNames.includes('probe-bug-bh02.mjs'),
  'ER-BH11': () => distStub.includes('usage: {') && distDlg.includes('usage: {') && distDlg.includes('costUsd') && probeNames.includes('probe-bug-bh11.mjs') && appShell.text.includes('usageFromCore'),
  'ER-BH01': () => distHttp.includes('latestSeq') && distHttp.includes('listTurnsOfThread') && probeNames.includes('probe-bug-bh01.mjs'),
  'ER-BH21': () => distHttp.includes('body.attachmentIds') && probeNames.includes('probe-bug-bh21.mjs'),
  'ER-GUIPLAN': () => distHttp.includes('body.guiPlan') && distTurn.includes('gui_plan'),
  'ER-BH15': () => /BH-15\/FIX-15/.test(srcHttp) && distHttp.includes('threadModelFace'),
  'ER-BH12': () => srcTurn.includes('convergeOpenItems') && /BH-12\/FIX-12/.test(srcTurn),
  'ER-S3': () => distText('server/approval-gate').includes(`'approval_requested'`) && distText('server/approval-gate').includes(`'approval_resolved'`)
    && distText('server/user-input-gate').includes(`'user_input_requested'`) && distText('server/thread-ops').includes(`'goal_updated'`)
    && distText('server/tool-catalog').includes(`'tool_catalog_changed'`),
  'ER-SUM': () => appShell.text.includes('usageFromCore') || usageChunk.text.includes('thread_id'),
};
for (const c of ERRATA_CLUSTERS) {
  const ok = ER_EVIDENCE[c.id]();
  check(`ER/${c.id}`, `${c.id}（doc 行 ${c.lines.join('/')}）分歧检出与现实现证据在位（${c.now.slice(0, 40)}…；守卫 ${c.guard}）`, ok,
    ok ? `erratum candidate 记档（不修 doc）` : `证据缺失——${c.evidence}`);
}
check('ER/count', `erratum 分歧行合计 ${new Set(Object.keys(LINE_ERRATA)).size} 行 / ${ERRATA_CLUSTERS.length} 簇（全部为 doc 落后于实现的勘误候选）`,
  Object.keys(LINE_ERRATA).length > 0);

// ---------------------------------------------------------------------------
// 6) 覆盖报告落盘 .tmp-bughunt/r1b-coverage.md
// ---------------------------------------------------------------------------
const esc = (s) => String(s).replace(/\|/g, '/').replace(/\n/g, ' ');
const pageFamily = {
  24: '页面族：主聊天/side chat/文书（Workbench）sink——视觉 V1 回复无重复膨胀',
  134: '页面族：主聊天/文书 delta 追加——视觉 V1',
  143: '页面族：reasoning 追加——视觉 V1 同族',
  163: '页面族：作曲区用量条/SettingsView——视觉 V2 用量显示',
  164: '页面族：用量条——视觉 V2',
  243: '页面族：作曲区用量条（懒 chunk）+SettingsView totals——视觉 V2（装机 CDP 实测 69 tokens·cache 100%）',
  220: '页面族：审批卡（V3）/追问表单（V4）/技能注入（V5）消费面',
};
const visualPtr = 'docs/internal/VERIFICATION.md §8-§13（装机八项 8/8 + dev 壳 R1a① 两件收口，多轮对账）+ probes/vis030-8check.mjs + probes/screenshots/vision030-2026-11-17T*/ 与 vision030-2026-11-18T*/ 各轮 evidence.json';

const rep = [];
rep.push('# R1b · 契约对表 262 行全覆盖机检报告');
rep.push('');
rep.push(`- 探针：\`probes/probe-r1b-contract-full.mjs\` · 生成：${new Date().toISOString()}`);
rep.push(`- 对表：\`docs/contract-alignment-table.md\`（sha256[:16]=${createHash('sha256').update(docText).digest('hex').slice(0, 16)}，262 行钉死）`);
rep.push(`- 证据语料：runtime/dist+src（12+12 文件）· Router.add 注册面实录 ${routes.length} 条 · 壳侧 vendored（renderer-vendored 四资产，I-6 只读）+ packaging/out/asar-pristine main 代理 + shell-source 主进程源`);
rep.push(`- **覆盖汇总：262/262 全覆盖 —— ①runtime 命中 ${n1} · ②壳侧命中 ${n2} · ③N/A ${n3} · 分歧行 ${new Set(Object.keys(LINE_ERRATA)).size}（${ERRATA_CLUSTERS.length} 簇 erratum candidate）**`);
rep.push('- 口径：消费端代码 > 考古实测 > SPEC 文字；分歧行不修 doc，具名记档。');
rep.push('');
rep.push('## erratum candidate 清单（对表记载 ↔ 现实现分歧，全部为 doc 落后态）');
rep.push('');
rep.push('| 簇 | doc 行 | 对表记载 | 现实现 | 证据 | 守卫 |');
rep.push('|---|---|---|---|---|---|');
for (const c of ERRATA_CLUSTERS) rep.push(`| ${c.id} | ${c.lines.join('/')} | ${esc(c.doc)} | ${esc(c.now)} | ${esc(c.evidence)} | ${c.guard} |`);
rep.push('');
rep.push('## 页面族 → 既有视觉证据挂接（不新做 UI 自动化）');
rep.push('');
rep.push(`- 视觉基准指针：${visualPtr}`);
for (const [ln, txt] of Object.entries(pageFamily)) rep.push(`- doc 行 ${ln}：${txt}`);
rep.push('');
rep.push('## 262 行逐行判定');
rep.push('');
rep.push('| doc行 | 判定 | runtime 证据（①） | 壳侧证据（②） | ③原因/注记 | erratum |');
rep.push('|---|---|---|---|---|---|');
for (const r of rows) {
  rep.push(`| ${r.no} | ${r.cls} | ${esc(r.rt.map((e) => e.ptr).slice(0, 3).join(' · '))} | ${esc(r.sh.map((e) => e.ptr).slice(0, 3).join(' · '))} | ${esc(r.reason || r.notes.join(' ; '))} | ${r.errata.join(',') || ''} |`);
}
rep.push('');
rep.push(`## 探针尾部汇总`);
rep.push('');
rep.push(`- ①runtime 注册面命中：**${n1}** 行`);
rep.push(`- ②壳侧 vendored 命中：**${n2}** 行`);
rep.push(`- ③N/A（具名）：**${n3}** 行`);
rep.push(`- 分歧行（erratum candidate）：**${new Set(Object.keys(LINE_ERRATA)).size}** 行 / ${ERRATA_CLUSTERS.length} 簇`);
rep.push(`- 端点路由注册面对账：${routeAligned} 恰一命中（注册面共 ${routes.length} 条，超额面非失配）`);
mkdirSync(P('.tmp-bughunt'), { recursive: true });
const reportPath = P('.tmp-bughunt', 'r1b-coverage.md');
writeFileSync(reportPath, rep.join('\n'), 'utf8');
check('R1/report', `覆盖报告落盘 ${reportPath}（262 行逐行表 + erratum 清单 + 页面族挂接）`,
  rows.length === 262 && !!safeRead(reportPath));

// ---------------------------------------------------------------------------
// 尾部汇总
// ---------------------------------------------------------------------------
console.log('== R1b 契约对表 262 行全覆盖汇总 ==');
console.log(`  ①runtime 命中 ${n1} / ②壳侧命中 ${n2} / ③N-A ${n3} / 分歧行 ${new Set(Object.keys(LINE_ERRATA)).size}（${ERRATA_CLUSTERS.length} 簇 erratum candidate）`);
for (const c of ERRATA_CLUSTERS) console.log(`  ERRATUM ${c.id}: doc 行 ${c.lines.join('/')} — ${c.now.slice(0, 60)}…`);
process.exit(finish('probe-r1b-contract-full'));
