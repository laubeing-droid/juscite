#!/usr/bin/env node
/**
 * probe-b11-knowledge-plugin — #121 批3（KS 生命周期 + 工具面）票面具名验收探针。
 *
 * 票面批3 验收五条逐项落断言（研究底稿 docs/internal/KNOWLEDGE-PLUGIN-STUDY-20261124.md
 * §5 批3；全部进程内 rig=真实 dist Store/EventBus/ApprovalGate/UserInputGate/
 * DshPluginHost + 池内真包 plugins/dsh-engine/knowledge 挂载，零配额零真实案件数据）：
 *   ① ingest→search→read_page 全链 exit 0（B 段）：knowledge_ingest 合成文档
 *      （park→allow 后上传+触发 KS 蒸馏）→ knowledge_status 轮询 ready →
 *      knowledge_search 命中 → knowledge_read_page 全文回带。
 *   ② kill 子进程屏蔽断言（C 段）：process.kill KS pid 后 knowledge_search 具名
 *      `knowledge_unreachable` 不可达、knowledge_status 照常回报 ks.ok=false、
 *      其余插件工具（合成 mini 包 probe_mini_echo）照常、rig 存活（建线程照常）。
 *   ③ 审批链对表（B1/B3/D 段）：asking 策略（on-request）下 knowledge_ingest 走
 *      I-3 parking（SSE/bus approval_requested 恰 1 + 同一 gate pending + allow
 *      放行执行）；knowledge_search auto 直行（0 park）；auto 策略 rig 下读面直行。
 *      政策出线面：registerToolPolicies spy（ingest/migrate=on-request、读四面=auto）。
 *   ④ 审计簿每键落痕（B5 段）：counterAudit 每键 op 记录——tools.register 6 笔
 *      具名六工具（ctx 每键审计点 context.ts auditSync 既有链）。
 *   ⑤ 退役 disposer（E 段）：disposeAll 后 KS 子进程消亡（disposer kill 实证）。
 *
 * LLM 供给（U5 决议链路验证）：探针自起**本地合成 OpenAI 兼容 stub**（127.0.0.1
 * 临时端口，按 KS 两阶段协议应答：分析阶段→抽取计划文本、生成阶段→FILE 块合成
 * wiki 页），经插件行 config llm.{baseUrl,apiKey,model} 注入 KS env（LLM_MODE=
 * custom）——即 U5「行 config→LLM env 注入」的全链实证（凭据=合成串，零真实
 * key 零额度；壳设置真实凭据→行 config 的生产接线属批6/生产化范围，本探针
 * 以合成 stub 验证注入链本身）。
 *
 * 端口：KS 行 config port=0（临时端口，ks-host.mjs 具名偏差）+ 垫片 KS_READY_FILE
 * 握手——探针不感知端口。数据目录：rig 临时目录（行 config dataDir），零写穿。
 *
 * 运行：node probes/probe-b11-knowledge-plugin.mjs（hermes node26.13.1；前置：
 * runtime/dist 发射编译；耗时主体=knowledge 包 staging 拷贝×2）。
 */
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureAbiCompatibleNode, makeChecks, sleep } from './rig.mjs';

// dist → store/db.js 传递加载 better-sqlite3；KS 子进程同 ABI（hermes node26）。
ensureAbiCompatibleNode();

const REPO = fileURLToPath(new URL('..', import.meta.url));
const KNOWLEDGE_PKG = join(REPO, 'plugins', 'dsh-engine', 'knowledge');
const DIST = join(REPO, 'runtime', 'dist');

if (!existsSync(join(DIST, 'host', 'dsh', 'host.js'))) {
  console.error('FAIL: runtime/dist/host/dsh/host.js not found; build first (npm run build in runtime/)');
  process.exit(1);
}

const { check, finish } = makeChecks();
const imp = (p) => import(pathToFileURL(join(DIST, p)).href);

const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { UserInputGate } = await imp('server/user-input-gate.js');
const { DshPluginHost } = await imp('host/dsh/host.js');

// ---------------------------------------------------------------------------
// 合成 LLM stub（OpenAI 兼容 /chat/completions；KS 两阶段蒸馏协议应答）
// ---------------------------------------------------------------------------

/** 合成 wiki 页（探针专属关键词：青云巷12号——检索/读回断言锚）。 */
const SYNTH_PAGE = `<<<FILE path="wiki/sources/legacy-contract-note.md">>>
---
type: source
title: 青云巷12号遗产分割协议要点
description: 合成材料：青云巷12号遗产分割协议的要点笔记（探针专用）。
sources: ["legacy-contract-note.md"]
---

# 青云巷12号遗产分割协议要点

被继承人张某名下青云巷12号房产由三名继承人按份共有：长子六份、次女三份、幼子一份。
协议约定 2026 年 3 月 1 日前完成公证，逾期违约金为房价的百分之五。

相关概念：[[按份共有]]、[[公证期限]]。
<<<END>>>`;
const SYNTH_KEYWORD = '青云巷12号';

function startLlmStub() {
  const calls = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (!(req.url ?? '').includes('/chat/completions')) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'stub: only /chat/completions' } }));
        return;
      }
      let parsed = null;
      try { parsed = body ? JSON.parse(body) : null; } catch { /* non-json */ }
      const text = JSON.stringify(parsed ?? {});
      // KS 两阶段：分析提示（"Output only the analysis itself — no FILE blocks"）
      // 与生成提示（"output FILE blocks" 两种措辞）；分析提示含否定短语不误配
      const isGenerate = /output FILE blocks/i.test(text);
      const content = isGenerate ? SYNTH_PAGE : '合成抽取计划：识别青云巷12号遗产分割协议要点（探针 stub 应答）。';
      calls.push({ phase: isGenerate ? 'generate' : 'analysis', chars: body.length });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'chatcmpl-probe-b11-synthetic',
        object: 'chat.completion',
        created: 0,
        model: 'probe-b11-synthetic-model',
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
      }));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, port, calls });
    });
  });
}

// ---------------------------------------------------------------------------
// rig 与夹具
// ---------------------------------------------------------------------------

const cleanups = [];
const mkDataDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'juscite-b11-knowledge-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const mkRig = ({ approvalPolicy = 'on-request' } = {}) => {
  const dataDir = mkDataDir();
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const gate = new ApprovalGate(store, bus, { timeoutMs: 120_000 });
  const userInputGate = new UserInputGate();
  const emittedToolNames = [];
  const emittedToolPolicies = [];
  const host = new DshPluginHost({
    dataDir,
    store,
    bus,
    gate,
    userInputGate,
    approvalPolicy,
    registerToolNames: (names) => emittedToolNames.push(...names),
    registerToolPolicies: (policies) => { for (const [k, v] of policies) emittedToolPolicies.push([k, v]); },
  });
  return { dataDir, store, bus, gate, userInputGate, host, emittedToolNames, emittedToolPolicies };
};

const mkThreadWithRunningTurn = (store, id) => {
  store.createThread({ id, title: id, status: 'idle', mode: 'agent' });
  store.createTurn({ id: `turn_${id}`, thread_id: id, status: 'running' });
};

/** 合成 mini 插件包（验收②「其余插件工具照常」载荷；探针自写合成材料）。 */
const mkMiniPlugin = (root) => {
  const dir = join(root, 'probe-mini');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: '@juscite/dsh-probe-mini', version: '0.1.0', private: true, type: 'module', main: 'index.js',
    dsh: { channel: 'public', bundle: { patch: './cordis.patch.yml' } },
  }, null, 2));
  writeFileSync(join(dir, 'cordis.patch.yml'), `- insert:\n    - id: probe-mini-knowledge\n      name: '@juscite/dsh-probe-mini'\n`);
  writeFileSync(join(dir, 'index.js'), [
    "import { defineTool } from '@deepseek-ai/dsh-tools'",
    "export const name = 'probe-mini-knowledge'",
    "export const inject = ['tools']",
    'export function apply(ctx) {',
    '  ctx.tools.register(defineTool({',
    "    name: 'probe_mini_echo',",
    "    policy: 'auto',",
    "    description: '合成 mini 工具（屏蔽断言载荷）：原样回带入参。',",
    '    parameters: { say: { type: \'string\', required: true, description: \'回带文本\' } },',
    '    async execute(args) { return { echo: String(args.say) }; },',
    '  }));',
    '}',
  ].join('\n'));
  return dir;
};

/** 挂载 knowledge 包（行 config 注入：port 0 + rig 数据目录 + 合成 LLM stub）。 */
async function mountKnowledge(rig, stubRef = stub, extra = {}) {
  const rows = await rig.host.mountPackage(KNOWLEDGE_PKG, {
    config: {
      port: 0,
      dataDir: join(rig.dataDir, 'ks-data'),
      llm: { baseUrl: `http://127.0.0.1:${stub.port}/v1`, apiKey: 'synthetic-b11-key', model: 'probe-b11-synthetic-model' },
      ...extra,
    },
  });
  return rows;
}

/** runPluginTool → 解包 {module, result} 取工具 canonical JSON（管线全走 decl.run）。 */
const runTool = async (rig, toolName, args, threadId) =>
  (await rig.host.runPluginTool(toolName, args, { threadId, mode: 'probe-b11' })).result;

// ===========================================================================
console.log('== Phase A: mount（挂载/生命周期/工具面/政策出线） ==');
const stub = await startLlmStub();
cleanups.push(() => stub.server.close());
const rig1 = mkRig({ approvalPolicy: 'on-request' });
{
  const rows = await mountKnowledge(rig1);
  const row = rows.find((r) => r.module === 'juscite.bridge.juscite-knowledge');
  check('A1/挂载started', 'knowledge 包挂载 → juscite.bridge.juscite-knowledge started（KS sidecar 就绪后 apply 返回——spawn/探活生命周期实证）',
    row?.status === 'started', JSON.stringify(rows.map((r) => ({ module: r.module, status: r.status, reason: r.reason }))));

  const TOOLS6 = ['knowledge_ingest', 'knowledge_search', 'knowledge_read_page', 'knowledge_list_pages', 'knowledge_status', 'knowledge_migrate'];
  const gotTools = (row?.tools ?? []).map((t) => t.name).sort();
  check('A2/六工具EXACT-NAME', '挂载报告 tools=6 件 knowledge_* EXACT-NAME（无多无少）',
    TOOLS6.length === 6 && gotTools.length === 6 && TOOLS6.every((n) => gotTools.includes(n)),
    `got=${JSON.stringify(gotTools)}`);

  const policies = new Map(rig1.emittedToolPolicies);
  const pol = Object.fromEntries(TOOLS6.map((n) => [n, policies.get(n)]));
  check('A3/政策出线', 'registerToolPolicies 出线：ingest/migrate=on-request（I-3 parking 写面）、search/read_page/list_pages/status=auto（读面直行）',
    pol.knowledge_ingest === 'on-request' && pol.knowledge_migrate === 'on-request'
    && pol.knowledge_search === 'auto' && pol.knowledge_read_page === 'auto'
    && pol.knowledge_list_pages === 'auto' && pol.knowledge_status === 'auto',
    JSON.stringify(pol));

  const miniRow = (await rig1.host.mountPackage(mkMiniPlugin(rig1.dataDir))).find((r) => r.module === 'juscite.bridge.probe-mini-knowledge');
  check('A4/mini挂载', '合成 mini 包挂载 started（屏蔽断言对照组）',
    miniRow?.status === 'started', JSON.stringify(miniRow?.reason ?? miniRow?.status));
}

// ===========================================================================
console.log('== Phase B: ①全链 ingest→status→search→read_page + ③parking + ④审计 ==');
{
  const threadId = 'thread_b11_full';
  mkThreadWithRunningTurn(rig1.store, threadId);
  const parks = [];
  const off = rig1.bus.subscribeAll((_tid, ev) => { if (ev?.kind === 'approval_requested') parks.push(ev); });

  // ---- B1: ingest 走 I-3 parking（on-request）→ allow → 执行 ----
  const ingestPromise = runTool(rig1, 'knowledge_ingest', {
    filename: 'legacy-contract-note.md',
    content: `# 青云巷12号遗产分割协议（合成材料）\n\n被继承人张某名下青云巷12号房产，继承人为长子、次女、幼子三人，按份共有。协议约定 2026 年 3 月 1 日前完成公证。\n`,
    encoding: 'utf8',
  }, threadId);
  let approvalId = null;
  {
    const t0 = Date.now();
    while (Date.now() - t0 < 25_000) {
      const hit = parks.find((ev) => ev.toolName === 'knowledge_ingest');
      if (hit) { approvalId = hit.approvalId; break; }
      await sleep(120);
    }
  }
  check('B1a/park恰1', 'asking 策略下 knowledge_ingest → approval_requested 恰 1 帧且 approvalId 在册（I-3 parking）',
    parks.filter((ev) => ev.toolName === 'knowledge_ingest').length === 1 && typeof approvalId === 'string'
    && rig1.gate.get(approvalId) !== undefined,
    `parks=${JSON.stringify(parks.map((e) => e.toolName))} id=${approvalId}`);
  const allowOk = rig1.gate.decide(approvalId, 'allow');
  const ingest = await ingestPromise;
  check('B1b/allow放行执行', 'gate.decide(allow) → ingest 200 带任务态（ok=true+wiki_id+queued；park→allow→execute 全既有链）',
    allowOk === true && ingest?.ok === true && typeof ingest?.wiki_id === 'string',
    JSON.stringify(ingest).slice(0, 200));

  // ---- B2: KS 蒸馏（合成 stub 两阶段）→ status 轮询 ready ----
  const t1 = Date.now();
  let wikiStatus = null;
  let lastStatus = null;
  while (Date.now() - t1 < 180_000) {
    const st = await runTool(rig1, 'knowledge_status', {}, threadId);
    lastStatus = st;
    wikiStatus = st?.wiki?.status ?? null;
    if (wikiStatus === 'ready' || wikiStatus === 'failed') break;
    await sleep(1_000);
  }
  check('B2/蒸馏ready', 'knowledge_status 轮询 → wiki.status=ready（KS 两阶段蒸馏对合成 stub 完成；分析+生成 ≥2 次 LLM 调用=行 config→env→KS 注入链实证 U5）',
    wikiStatus === 'ready' && stub.calls.filter((c) => c.phase === 'generate').length >= 1,
    `status=${wikiStatus} last=${JSON.stringify(lastStatus).slice(0, 200)} calls=${JSON.stringify(stub.calls)}`);

  // ---- B3: search auto 直行（0 park）→ 命中 ----
  const parksBefore = parks.length;
  const search = await runTool(rig1, 'knowledge_search', { query: '青云巷12号 遗产分割' }, threadId);
  const parksAfter = parks.filter((ev) => ev.toolName === 'knowledge_search').length;
  check('B3a/search-auto直行', 'knowledge_search（policy=auto）asking 策略下直行：调用期 approval_requested=0（不 park）且返回 200',
    parks.length === parksBefore && parksAfter === 0 && typeof search?.count === 'number',
    `parkDelta=${parks.length - parksBefore} count=${search?.count}`);
  // 命中面断言取合成源页（KS 会自产 wiki/index.md 索引页且 BM25 可先命中它——
  // 挑 path 含 /sources 的合成页作 read_page 输入，防索引页误中）
  const hit = (search?.results ?? []).find((r) => String(r?.path ?? '').includes('/sources'));
  check('B3b/search命中', 'search 命中合成文档（/sources 页 title 含青云巷12号 + score>0）',
    search?.count >= 1 && typeof hit?.path === 'string' && String(hit.title).includes('青云巷12号') && hit.score > 0,
    JSON.stringify(search?.results?.slice(0, 2)).slice(0, 240));

  // ---- B4: read_page 全文回带 ----
  const page = await runTool(rig1, 'knowledge_read_page', { refs: [hit.path] }, threadId);
  const pageText = JSON.stringify(page ?? {});
  check('B4/read_page回带', 'knowledge_read_page(path) → 全文回带：正文含合成锚「青云巷12号」+「按份共有」正文标记（非索引页误中）',
    page?.count >= 1 && pageText.includes(SYNTH_KEYWORD) && pageText.includes('按份共有') && !String(page?.items?.[0]?.ref ?? '').endsWith('index.md'),
    pageText.slice(0, 240));

  // ---- B5: 审计簿每键落痕 ----
  const audit = rig1.host.auditLogList();
  const reg = audit.filter((e) => e.pluginId === 'juscite.bridge.juscite-knowledge' && e.key === 'tools' && e.op === 'register' && e.outcome === 'ok');
  const regNames = reg.map((e) => e.detail).sort();
  check('B5/审计落痕', 'counterAudit 落痕：tools.register ×6（每件具名 outcome=ok；ctx 每键审计点既有链）',
    reg.length === 6 && ['knowledge_ingest', 'knowledge_list_pages', 'knowledge_migrate', 'knowledge_read_page', 'knowledge_search', 'knowledge_status'].every((n) => regNames.includes(n)),
    `reg=${reg.length} names=${JSON.stringify(regNames)}`);

  off();
}

// ===========================================================================
console.log('== Phase C: ②kill 子进程屏蔽断言 ==');
{
  const threadId = 'thread_b11_kill';
  mkThreadWithRunningTurn(rig1.store, threadId);
  const st = await runTool(rig1, 'knowledge_status', {}, threadId);
  const pid = st?.ks?.pid;
  check('C0/pid在册', 'knowledge_status → ks.ok=true + pid/port 在册（探活面）',
    st?.ks?.ok === true && Number.isInteger(pid) && st.ks.port > 0,
    JSON.stringify(st?.ks));

  process.kill(pid);
  await sleep(1_500);

  const st2 = await runTool(rig1, 'knowledge_status', {}, threadId);
  check('C1/状态面照常', 'kill 后 knowledge_status 照常返回（工具面活；ks.ok=false 具名死因）',
    st2?.ks?.ok === false && typeof st2?.ks?.dead === 'string' && st2?.wiki === null,
    JSON.stringify(st2?.ks));

  let unreachableMsg = null;
  try {
    await runTool(rig1, 'knowledge_search', { query: '青云巷' }, threadId);
  } catch (err) {
    unreachableMsg = String(err?.message ?? err);
  }
  check('C2/具名不可达', 'kill 后 knowledge_search → 具名 knowledge_unreachable（fail-closed，不静默空结果）',
    unreachableMsg !== null && unreachableMsg.includes('knowledge_unreachable'),
    `msg=${unreachableMsg}`);

  const echo = await runTool(rig1, 'probe_mini_echo', { say: 'still-alive' }, threadId);
  check('C3/其余插件工具照常', '同 host 其余插件工具照常（mini echo 回带；单插件失败隔离宿主既有语义）',
    echo?.echo === 'still-alive', JSON.stringify(echo));

  const threadAfter = rig1.store.createThread({ id: 'thread_b11_after_kill', title: 'after-kill', status: 'idle', mode: 'agent' });
  check('C4/runtime存活', 'rig 存活：kill 后 store 建线程照常（runtime 不倒）',
    threadAfter?.id === 'thread_b11_after_kill', `id=${threadAfter?.id}`);
}

// ===========================================================================
console.log('== Phase D: ⑤退役 disposer + auto 策略直行 ==');
{
  const rig2 = mkRig({ approvalPolicy: 'auto' });
  const rows = await mountKnowledge(rig2);
  const row = rows.find((r) => r.module === 'juscite.bridge.juscite-knowledge');
  const threadId = 'thread_b11_dispose';
  mkThreadWithRunningTurn(rig2.store, threadId);
  const st = row?.status === 'started' ? await runTool(rig2, 'knowledge_status', {}, threadId) : null;
  const pid = st?.ks?.pid;
  check('D0/auto策略挂载+直行', 'auto 策略 rig：挂载 started + knowledge_status 直行（auto 政策下读面零 park；pid 在册）',
    row?.status === 'started' && st?.ks?.ok === true && Number.isInteger(pid),
    `row=${row?.status} ks=${JSON.stringify(st?.ks)}`);

  rig2.host.disposeAll();
  let reaped = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 10_000) {
    let alive = true;
    try { process.kill(pid, 0); } catch { alive = false; }
    if (!alive) { reaped = true; break; }
    await sleep(200);
  }
  check('D1/退役kill', 'disposeAll → ctx.effect disposer 消费 → KS 子进程消亡（pid 探测 ESRCH；退役链实证）',
    reaped === true, `reaped=${reaped} pid=${pid}`);
}

for (const fn of cleanups) { try { fn(); } catch { /* disposable */ } }
process.exit(finish('probe-b11-knowledge-plugin'));
