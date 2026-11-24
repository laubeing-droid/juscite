#!/usr/bin/env node
/**
 * probe-b12-knowledge-model-wire — #121 批4（政策面＋EXACT-NAME 对表收口）票面
 * 具名验收探针。
 *
 * 票面批4（docs/internal/KNOWLEDGE-PLUGIN-STUDY-20261124.md §5）：
 *   做：工具政策表注册核验（registerToolPolicies 出线）；模型嘴面激活链验证
 *       （EXACT-NAME 注册面）。
 *   验收：①动态工具名单含 6 个 knowledge_*；②模型回合真实调用 knowledge_search
 *       成功一例（端到端）；③门禁五件套全绿（由编排层跑，不在本探针）。
 *
 * 与批3/批4 前序探针的分工（诚实边界）：
 *   - probe-b11-knowledge-plugin（批3）：进程内 rig=spy 断言政策出线（register-
 *     ToolPolicies spy）+ 工具面全链；不经过真实 serve-entry 装配与 stdio 模型线材。
 *   - probe-122-model-outlet（#122 步4）：真实 serve-entry + catalog 并段 + stdio
 *     tools/list 广告 + /v1/runtime/mcp/call 直连执行臂；文件头具名注记「经
 *     gui-tool-context 的 stdio tools/call 不在本探针范围」。
 *   - 本探针（批4）：补上缺口面——**stdio tools/call 全模型线材**（gui-tool-
 *     context 上下文阶梯→proxyExternalCall→mcp/call juscite-dsh 分支→
 *     shimExecPipeline→execute）。HEAD 复现在案：插件工具名未登记进上下文阶梯
 *     （gui-tools.ts EXTERNAL_CONTEXT_TOOL_NAMES 只有外部 MCP provider 出线）→
 *     GET /v1/runtime/gui-tool-context?tool=knowledge_search 409 no thread
 *     context（2026-11-24 预检实证）→ 模型回合调插件工具必败。批4 收口=
 *     serve-entry 插件 EXACT-NAME 同步 registerExternalContextToolNames（外部
 *     MCP provider.publishCatalogNames 同款纪律：名单零猜测，挂载期 EXACT 名）。
 *
 * 断言画像（单 runtime=真实 bundled 池九包；临时清单=源绝对路径+knowledge 行
 * config 注入合成 LLM stub=U5 决议链，零真实凭据零案件数据零模型额度）：
 *   A 前置+政策出线核验（票面「工具政策表注册核验」）：
 *     A2 /v1/runtime/tools 逐工具分类（describeKernelTool→toolPolicyFace，读
 *        EXTERNAL_TOOL_POLICIES=registerToolPolicies 出线真值表）：4 读面
 *        knowledge_*=whitelist-fallback（auto 出线实证；若政策未出线则误分类
 *        approval-gate=判别面）、ingest/migrate=approval-gate（on-request）。
 *     A3 allowList.external ⊇ 6 knowledge_*（验收①名单侧=registerToolNames 出线）。
 *     A4 catalog 并段记录 policy 逐字段对表（auto×4+on-request×2）。
 *   B 模型嘴面广告（EXACT-NAME 注册面）：stdio juscite-gui server tools/list
 *     广告 6 件 knowledge_*（dynamicTools 经 catalog 自然流出）+ search 定义面。
 *   C 模型回合真实调用（验收②端到端）：running turn（假内核 prompt 挂起）+
 *     内核 tool part sighting（thread 亲和记录）→
 *     C1 gui-tool-context 对 knowledge_search 解析 200（批4 收口点；HEAD=409）；
 *     C2 knowledge_ingest 经 stdio 线材→I-3 真 park（SSE 恰 1）→allow→execute
 *        （政策面执行级证据：on-request 真停）；
 *     C3 knowledge_status 经线材轮询 ready（合成 stub 两阶段蒸馏完成=行 config
 *        →LLM env 注入链经清单行 config 复证）；
 *     C4 **knowledge_search 经 stdio tools/call 真实命中**（合成锚「青云巷12号」
 *        在 results，/sources 页 score>0；全程 knowledge_search 零 approval 帧=
 *        auto 直行端到端）；runtime 存活断言收尾。
 *
 * 运行：node probes/probe-b12-knowledge-model-wire.mjs（hermes node26.13.1；前置：
 * runtime/dist 发射编译。耗时主体=knowledge 包 staging 拷贝×1+KS 蒸馏）。
 */
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupRt, makeChecks, openSse, parseFrames, req, sleep, spawnRt } from './rig.mjs';
import { spawn } from 'node:child_process';

const REPO = join(import.meta.dirname, '..');
const MCP_SERVER = join(REPO, 'runtime', 'dist', 'tools', 'mcp-server.js');
const PLUGIN_DIR = (name) => join(REPO, 'plugins', 'dsh-engine', name);

if (!existsSync(join(REPO, 'runtime', 'dist', 'host', 'dsh', 'host.js'))) {
  console.error('FAIL: runtime/dist/host/dsh/host.js not found; build first (npm run build in runtime/)');
  process.exit(1);
}

const { check, finish } = makeChecks();
const spawned = [];
const cleanups = [];

/** 6 工具 EXACT-NAME 名单与政策对表。左=工具名（tools.mjs 口径）；右=asking
 * 策略（on-request）下 toolPolicyFace 的分类期望值：auto 读四面→whitelist-fallback
 * （EXTERNAL_TOOL_POLICIES 出线实证；未出线=approval-gate 误分类=判别点）；
 * on-request 写两件→approval-gate（真停面；ToolPolicyFace 闭集里 on-request
 * 策略的分类名=approval-gate，tool-allowlist.ts:195）。 */
const KNOWLEDGE6 = [
  ['knowledge_ingest', 'approval-gate'],
  ['knowledge_search', 'whitelist-fallback'],
  ['knowledge_read_page', 'whitelist-fallback'],
  ['knowledge_list_pages', 'whitelist-fallback'],
  ['knowledge_status', 'whitelist-fallback'],
  ['knowledge_migrate', 'approval-gate'],
];
const KNOWLEDGE_NAMES = KNOWLEDGE6.map(([n]) => n);

// ---------------------------------------------------------------------------
// 合成 LLM stub（probe-b11 同款两阶段协议应答；锚关键词探针专属=合成材料）
// ---------------------------------------------------------------------------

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
      const isGenerate = /output FILE blocks/i.test(text);
      const content = isGenerate ? SYNTH_PAGE : '合成抽取计划：识别青云巷12号遗产分割协议要点（探针 stub 应答）。';
      calls.push({ phase: isGenerate ? 'generate' : 'analysis', chars: body.length });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'chatcmpl-probe-b12-synthetic',
        object: 'chat.completion',
        created: 0,
        model: 'probe-b12-synthetic-model',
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
// 假内核（probe-122-model-outlet 同款收窄：prompt 挂起=running turn 前提；
// toolIds 增 6 件 knowledge_* 内核面 id——政策分类判据面）+ 临时清单
// ---------------------------------------------------------------------------

function writeFakeKernel(dataDir) {
  const cfgDir = join(dataDir, 'opencode-runtime', 'config');
  mkdirSync(cfgDir, { recursive: true });
  const script = String.raw`
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const port = Number(process.argv[process.argv.indexOf('--port') + 1] ?? 0);
try { fs.writeFileSync(path.join(process.cwd(), 'port.txt'), String(port)); } catch {}
const state = { prompts: [], emitted: 0, toolIds: ['bash', 'edit', 'read', 'juscite-gui_create_goal',
  'juscite-gui_knowledge_ingest', 'juscite-gui_knowledge_search', 'juscite-gui_knowledge_read_page',
  'juscite-gui_knowledge_list_pages', 'juscite-gui_knowledge_status', 'juscite-gui_knowledge_migrate'] };
const clients = new Set();
const json = (res, body) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
http.createServer((req, res) => {
  if (req.url === '/global/health') return json(res, { healthy: true, version: 'b12-model-wire-fake-kernel' });
  if (req.url === '/experimental/tool/ids') return json(res, state.toolIds);
  if (req.url === '/admin/emit' && req.method === 'POST') {
    let body = ''; req.on('data', (c) => body += c);
    req.on('end', () => {
      for (const client of clients) client.write('data: ' + body + '\n\n');
      state.emitted += 1;
      json(res, { ok: true });
    });
    return;
  }
  if (req.url && req.url.includes('/event')) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write(': keepalive\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (req.method === 'POST') {
    let body = ''; req.on('data', (c) => body += c);
    req.on('end', () => {
      if (req.url && req.url.includes('/prompt_async')) {
        let parsed = null; try { parsed = body ? JSON.parse(body) : null; } catch {}
        state.prompts.push({ url: req.url, body: parsed, at: Date.now() });
      }
      json(res, { id: 'ses_fake_1' });
    });
    return;
  }
  res.writeHead(404); res.end('{}');
}).listen(port, '127.0.0.1');
setInterval(() => {}, 30000);
`;
  writeFileSync(join(cfgDir, 'serve'), script, 'utf8');
  return cfgDir;
}

/** 临时清单：九包源=仓内绝对路径（resolve(dirname(manifest), source) 既有语义），
 * knowledge 行 config 注入合成 stub（port 0 + 临时 dataDir + llm 三键）——
 * 池形状与 bundled 生产清单同构（9 行），仅 knowledge 行多 config。 */
function writeTempManifest(dataDir, stubPort) {
  const dshHome = join(dataDir, 'dsh-home');
  const manifest = {
    version: 1,
    plugins: [
      ...['workspace', 'skills', 'docs', 'flow', 'legal', 'schedule-links', 'cases', 'data-provider']
        .map((name) => ({ source: PLUGIN_DIR(name) })),
      {
        source: PLUGIN_DIR('knowledge'),
        config: {
          port: 0,
          dataDir: join(dshHome, 'data', 'dsh-plugins', 'knowledge', 'data'),
          llm: { baseUrl: `http://127.0.0.1:${stubPort}/v1`, apiKey: 'synthetic-b12-key', model: 'probe-b12-synthetic-model' },
        },
      },
    ],
  };
  const manifestPath = join(dataDir, 'plugins-b12.json');
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  return { manifestPath, dshHome };
}

function spawnB12({ stubPort }) {
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b12-model-wire-'));
  writeFakeKernel(dataDir);
  const { manifestPath, dshHome } = writeTempManifest(dataDir, stubPort);
  mkdirSync(join(dshHome, 'data'), { recursive: true });
  const rt = spawnRt({
    port: 0,
    dataDir,
    extraEnv: {
      JUSCITE_PLUGINS_MANIFEST: manifestPath,
      JUSCITE_DELEGATE: 'opencode',
      JUSCITE_API_KEY: 'synthetic-b12-model-wire',
      JUSCITE_OPENCODE_BIN: process.execPath,
      JUSCITE_APPROVAL_POLICY: 'on-request',
      JUSCITE_TURN_HARD_CAP_MS: '180000',
      JUSCITE_SKILLS: 'off',
      DSH_HOME: dshHome,
      JUSCITE_DOCS_DB: join(dshHome, 'data', 'juscite-docs', 'docs.db'),
      JUSCITE_CASES_DB: join(dshHome, 'data', 'juscite-cases', 'cases.db'),
      JUSCITE_SCHEDULE_LINKS_DB: join(dshHome, 'data', 'juscite-schedule-links', 'schedule.db'),
      JUSCITE_REDACTION_DB: join(dshHome, 'data', 'juscite-redaction', 'redaction.db'),
      JUSCITE_RESEARCH_DIR: join(dshHome, 'data', 'juscite-research'),
    },
  });
  spawned.push(rt);
  cleanups.push(() => { try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* disposable */ } });
  return rt;
}

async function waitReadyLine(rt, ms = 30_000) {
  const t0 = Date.now();
  while (!rt.readyLine && !rt.dead && Date.now() - t0 < ms) await sleep(150);
  if (rt.readyLine) {
    try {
      const bound = JSON.parse(rt.readyLine);
      if (Number.isFinite(bound?.port) && bound.port > 0) rt.base = `http://127.0.0.1:${bound.port}`;
    } catch { /* 非 JSON readyLine 保持缺省 base */ }
  }
  return Boolean(rt.readyLine);
}

async function waitMount(rt, ms = 120_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (/dsh plugins: 9 started, 0 failed, 0 skipped/.test(rt.stderr)) return true;
    if (rt.dead) return false;
    await sleep(150);
  }
  return false;
}

/** 开一条保持 running 的合成回合（假内核 prompt_async 挂起）。 */
async function openRunningTurn(rt, title) {
  const thread = await req(rt, '/v1/threads', { method: 'POST', body: { title } });
  const threadId = thread.json?.id;
  const turn = await req(rt, `/v1/threads/${threadId}/turns`, { method: 'POST', body: { prompt: `合成回合 ${title}` } });
  const turnId = turn.json?.turnId ?? null;
  const t0 = Date.now();
  while (Date.now() - t0 < 15_000) {
    const info = await req(rt, `/v1/threads/${threadId}/turns/${turnId}`);
    if (info.json?.status === 'running') break;
    if (info.json?.status && info.json.status !== 'pending' && info.json.status !== 'running') break;
    await sleep(150);
  }
  return { threadId, turnId };
}

/** 假内核基址（port.txt 落 sidecar cwd=opencode-runtime/config，probe-b3-pkulaw 同款发现）。 */
async function fakeKernelBase(rt) {
  const t0 = Date.now();
  const portFile = join(rt.dataDir, 'opencode-runtime', 'config', 'port.txt');
  while (Date.now() - t0 < 10_000) {
    try {
      const port = Number(readFileSync(portFile, 'utf8').trim());
      if (port > 0) return `http://127.0.0.1:${port}`;
    } catch { /* not yet */ }
    await sleep(150);
  }
  return null;
}

/** 内核 tool part sighting（probe-b3-pkulaw 同款：delegate 经 SSE 记录 thread 亲和）。 */
async function emitToolPart(kernelBase, tool, partId) {
  const res = await fetch(`${kernelBase}/admin/emit`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      type: 'message.part.updated',
      properties: {
        sessionID: 'ses_fake_1',
        part: { id: partId, type: 'tool', tool, state: { status: 'running', input: {} } },
      },
    }),
  });
  await sleep(400);
  return res.status;
}

/** stdio juscite-gui server JSON-RPC 驱动（probe-122-model-outlet 同款：模型真实线材）。 */
function openMcpRpc(rt) {
  const mcp = spawn(process.execPath, [MCP_SERVER], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_URL: rt.base, JUSCITE_RUNTIME_TOKEN: rt.token },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buf = '';
  const pending = new Map();
  let nextId = 1;
  mcp.stdout.on('data', (d) => {
    buf += String(d);
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined && pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      } catch { /* protocol noise */ }
    }
  });
  const rpc = (method, params, timeoutMs = 30_000) => new Promise((resolveRpc) => {
    const id = nextId++;
    pending.set(id, resolveRpc);
    mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) })}\n`);
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        resolveRpc({ error: { code: -1, message: 'rpc timeout' } });
      }
    }, timeoutMs);
  });
  return { mcp, rpc };
}

/** tools/call 结果 content[0].text → 解析 JSON（canonical JSON 对象往返）。
 * 线材返回=mcp/call 响应信封 {serverId, toolName, toolId, module, result, isError}
 * （proxyExternalCall 整包回带），业务负载在 .result。 */
function callPayload(callResult) {
  const text = callResult?.result?.content?.[0]?.text ?? '';
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* non-json */ }
  return { parsed, envelope: parsed, payload: parsed?.result ?? parsed, text };
}

// ===========================================================================
console.log('== Phase A/B: 政策出线核验 + EXACT-NAME 动态名单 + 模型嘴面广告 ==');
const stub = await startLlmStub();
cleanups.push(() => stub.server.close());
{
  const rt = spawnB12({ stubPort: stub.port });
  check('A0/前置', 'readyLine + dev 冷启装配 9/0/0（九包池=生产形状；knowledge 行 config 注入合成 stub）',
    (await waitReadyLine(rt)) && (await waitMount(rt)), rt.stderr.slice(-200));

  // 跑动回合：内核枚举预热 + C 段模型回合前提（同一回合贯通到 C4）
  const { threadId, turnId } = await openRunningTurn(rt, 'probe-b12-model-wire');
  check('A1/跑动回合', '合成线程+running turn 在位（opencode delegate + 假内核 prompt 挂起）',
    typeof threadId === 'string' && typeof turnId === 'string', `thread=${threadId} turn=${turnId}`);

  // ---- A2 政策表出线核验（判别面：EXTERNAL_TOOL_POLICIES 真值表） ----
  // 内核枚举冷启有预算窗口（mcp-face FACE_ENUMERATE_BUDGET_MS=400ms→诚实降级
  // 空 faces）：有界重试等六件 knowledge id 上枚举面（enumerate(true) 每次强制）。
  let toolsFace = null;
  {
    const tEnum = Date.now();
    while (Date.now() - tEnum < 15_000) {
      toolsFace = await req(rt, '/v1/runtime/tools');
      const names = new Set((toolsFace.json?.tools ?? []).map((t) => t.name));
      if (KNOWLEDGE_NAMES.every((n) => names.has(n))) break;
      await sleep(400);
    }
  }
  const tools = toolsFace?.json?.tools ?? [];
  const misPolicy = KNOWLEDGE6
    .map(([name, policy]) => {
      const row = tools.find((t) => t.id === `juscite-gui_${name}` || t.name === name);
      return { name, want: policy, got: row?.policy ?? 'NOT-ENUMERATED', allowed: row?.allowed, source: row?.source };
    })
    .filter((r) => r.want !== r.got || r.allowed !== true);
  check('A2/registerToolPolicies出线', '内核枚举面逐工具政策分类对表（describeKernelTool 读 EXTERNAL_TOOL_POLICIES=挂载期 registerToolPolicies 出线真值表）：读四面=whitelist-fallback（auto 出线实证，未出线则误分类 approval-gate=判别点）、ingest/migrate=approval-gate（on-request），全部 allowed=true',
    toolsFace.status === 200 && misPolicy.length === 0,
    misPolicy.length > 0 ? JSON.stringify(misPolicy) : `tools=${tools.length}`);

  // ---- A3 验收①名单侧：EXACT-NAME 动态工具名单 ----
  const external = toolsFace.json?.allowList?.external ?? [];
  const notRegistered = KNOWLEDGE_NAMES.filter((n) => !external.includes(n));
  check('A3/EXACT-NAME动态名单', 'GET /v1/runtime/tools → allowList.external ⊇ 6 knowledge_*（验收①：动态工具名单含全部 knowledge_*；registerToolNames 出线=模型侧允许判定同源）',
    notRegistered.length === 0, notRegistered.length > 0 ? `not-registered=${JSON.stringify(notRegistered)}` : `external=${external.length}`);

  // ---- A4 catalog 并段 policy 对表（catalog 记录携带 wire 闭集原值 auto/on-request） ----
  const RAW_POLICY6 = Object.fromEntries([
    ['knowledge_ingest', 'on-request'], ['knowledge_migrate', 'on-request'],
    ['knowledge_search', 'auto'], ['knowledge_read_page', 'auto'],
    ['knowledge_list_pages', 'auto'], ['knowledge_status', 'auto'],
  ]);
  const catalog = await req(rt, '/v1/runtime/mcp/catalog');
  const ksRecords = (catalog.json?.tools ?? []).filter((t) => t?.serverId === 'juscite-dsh' && KNOWLEDGE_NAMES.includes(t?.normalizedName));
  const polBad = KNOWLEDGE_NAMES.filter((name) => {
    const rec = ksRecords.find((t) => t.normalizedName === name);
    return !rec || rec.policy !== RAW_POLICY6[name] || rec.toolId !== `juscite-dsh/${name}` || rec.transport !== 'plugin';
  });
  check('A4/catalog政策对表', 'catalog 并段 6 条 juscite-dsh knowledge 记录：toolId/transport/policy 逐字段对表（auto×4+on-request×2=wire/translate 闭集出线）',
    catalog.status === 200 && ksRecords.length === 6 && polBad.length === 0,
    polBad.length > 0 ? JSON.stringify(polBad) : `records=${ksRecords.length}`);

  // ---- B 模型嘴面广告臂（stdio tools/list） ----
  const { mcp, rpc } = openMcpRpc(rt);
  try {
    await rpc('initialize', { protocolVersion: '2024-11-05' });
    const listed = await rpc('tools/list', {});
    const listedNames = (listed.result?.tools ?? []).map((t) => t.name);
    const notAdvertised = KNOWLEDGE_NAMES.filter((n) => !listedNames.includes(n));
    check('B1/stdio-tools-list', 'stdio tools/list → 6 件 knowledge_* 全部在模型广告面（EXACT-NAME 注册面：dynamicTools 经 catalog 自然流出）',
      notAdvertised.length === 0, notAdvertised.length > 0 ? `not-advertised=${JSON.stringify(notAdvertised)}` : `listed=${listedNames.length}`);
    const searchDef = (listed.result?.tools ?? []).find((t) => t.name === 'knowledge_search');
    check('B2/广告定义面', 'knowledge_search 广告定义=插件 ToolDecl 投影（inputSchema.required 含 query[author DSL required 内联→父级 required 数组，translate.ts:11-12] + description 检索语义）',
      Array.isArray(searchDef?.inputSchema?.required) && searchDef.inputSchema.required.includes('query')
      && /检索/.test(String(searchDef?.description ?? '')),
      JSON.stringify(searchDef ?? {}).slice(0, 200));
  } finally {
    mcp.kill();
  }

  // =========================================================================
  console.log('== Phase C: 模型回合真实调用 knowledge_search（验收②端到端） ==');
  const kernelBase = await fakeKernelBase(rt);
  check('C0/假内核发现', '假内核 port.txt 发现（sidecar cwd=opencode-runtime/config）',
    kernelBase !== null, `base=${kernelBase}`);

  // ---- C1 批4 收口点：上下文阶梯对插件名放行（HEAD=409 no thread context） ----
  const emitSt = await emitToolPart(kernelBase, 'juscite-gui_knowledge_search', 'part_b12_search');
  const ctxFace = await req(rt, '/v1/runtime/gui-tool-context?tool=knowledge_search');
  check('C1/上下文阶梯收口', '内核 part sighting 后 gui-tool-context?tool=knowledge_search → 200 带 threadId（批4 收口点：插件 EXACT-NAME 入上下文阶梯；HEAD 复现=409 no thread context，模型线材必败点）',
    emitSt === 200 && ctxFace.status === 200 && ctxFace.json?.threadId === threadId,
    `emit=${emitSt} status=${ctxFace.status} body=${ctxFace.text.slice(0, 140)}`);

  // ---- C2 ingest 经 stdio 线材：真 park → allow → execute（政策面执行级证据） ----
  await emitToolPart(kernelBase, 'juscite-gui_knowledge_ingest', 'part_b12_ingest');
  const sseIngest = await openSse(rt, threadId, { sinceSeq: 0 });
  const { mcp: mcp2, rpc: rpc2 } = openMcpRpc(rt);
  try {
    await rpc2('initialize', { protocolVersion: '2024-11-05' });
    const ingestCall = rpc2('tools/call', {
      name: 'knowledge_ingest',
      arguments: {
        filename: 'legacy-contract-note.md',
        content: `# 青云巷12号遗产分割协议（合成材料）\n\n被继承人张某名下青云巷12号房产，继承人为长子、次女、幼子三人，按份共有。协议约定 2026 年 3 月 1 日前完成公证。\n`,
        encoding: 'utf8',
      },
    }, 60_000);
    let approvalId = null;
    {
      const t1 = Date.now();
      while (Date.now() - t1 < 30_000) {
        const frames = parseFrames(sseIngest).filter((f) => f.kind === 'approval_requested' && f.data?.toolName === 'knowledge_ingest');
        if (frames.length > 0) {
          await sleep(1_500); // 双停观察窗（防 U-d 回潮）
          const all = parseFrames(sseIngest).filter((f) => f.kind === 'approval_requested' && f.data?.toolName === 'knowledge_ingest');
          approvalId = all[0]?.data?.approvalId ?? null;
          check('C2a/park恰1', 'asking 策略下 knowledge_ingest 经模型线材 → SSE approval_requested 恰 1 帧（on-request 真停；路由级前置审批被跳过=防双停既有语义）',
            all.length === 1 && typeof approvalId === 'string', `park-frames=${all.length} id=${approvalId}`);
          break;
        }
        if (sseIngest.closed) break;
        await sleep(120);
      }
      if (approvalId === null) sseIngest.abort();
    }
    const adjudication = await req(rt, `/v1/approvals/${approvalId}`, { method: 'POST', body: { decision: 'allow' } });
    const ingest = await ingestCall;
    const { payload: ingestPayload, envelope: ingestEnvelope } = callPayload(ingest);
    const turnAfterIngest = await req(rt, `/v1/threads/${threadId}/turns/${turnId}`);
    check('C2b/allow放行执行', 'allow 后线材调用完成：信封 isError=false + payload.ok=true（模型线材→mcp/call juscite-dsh 分支→shimExecPipeline→KS 上传+蒸馏入队全链；ok/wiki_id 为工具返回承诺，蒸馏异步由 C3 轮询收口）',
      adjudication.status === 200 && ingest?.error === undefined
      && ingestEnvelope?.isError === false && ingestPayload?.ok === true && typeof ingestPayload?.wiki_id === 'string',
      `adjudication=${adjudication.status} turn=${turnAfterIngest.json?.status} envelope=${JSON.stringify(ingestEnvelope).slice(0, 200)}`);

    // ---- C3 status 经线材轮询 ready（合成 stub 蒸馏；manifest 行 config→LLM env 注入链复证） ----
    let wikiStatus = null;
    let lastPayload = null;
    {
      const t2 = Date.now();
      while (Date.now() - t2 < 180_000) {
        const st = await rpc2('tools/call', { name: 'knowledge_status', arguments: {} }, 30_000);
        const { payload } = callPayload(st);
        lastPayload = payload;
        wikiStatus = payload?.wiki?.status ?? null;
        if (wikiStatus === 'ready' || wikiStatus === 'failed') break;
        // 上下文丢失诊断面（诚实暴露：回合态/上下文解析现值，不静默空轮）
        if (payload?.error && String(payload.error).includes('no active thread context')) {
          const turnDiag = await req(rt, `/v1/threads/${threadId}/turns/${turnId}`);
          const ctxDiag = await req(rt, `/v1/runtime/gui-tool-context?tool=knowledge_status`);
          console.log(`[c3-diag] turn=${turnDiag.json?.status} ctx=${ctxDiag.status} ${ctxDiag.text.slice(0, 160)}`);
        }
        await sleep(1_000);
      }
    }
    check('C3/蒸馏ready', 'knowledge_status 经模型线材轮询 → wiki.status=ready（KS 两阶段蒸馏对合成 stub 完成；generate 阶段 ≥1 次=清单行 config→llm env 注入链实证）',
      wikiStatus === 'ready' && stub.calls.filter((c) => c.phase === 'generate').length >= 1,
      `status=${wikiStatus} last=${JSON.stringify(lastPayload).slice(0, 200)} calls=${JSON.stringify(stub.calls)}`);

    // ---- C4 验收②：模型回合内 knowledge_search 真实命中（auto 直行零 park） ----
    const sseSearch = await openSse(rt, threadId, { sinceSeq: 0 });
    const turnNow = await req(rt, `/v1/threads/${threadId}/turns/${turnId}`);
    await emitToolPart(kernelBase, 'juscite-gui_knowledge_search', 'part_b12_search_2');
    const searchCall = await rpc2('tools/call', { name: 'knowledge_search', arguments: { query: '青云巷12号 遗产分割' } }, 30_000);
    await sleep(1_500); // park 观察窗（auto 直行=不应有任何 approval 帧）
    const searchParks = parseFrames(sseSearch).filter((f) => f.kind === 'approval_requested' && f.data?.toolName === 'knowledge_search');
    sseSearch.abort();
    const { payload: searchPayload } = callPayload(searchCall);
    const hit = (searchPayload?.results ?? []).find((r) => String(r?.path ?? '').includes('/sources'));
    check('C4/search端到端命中', '验收②：模型回合（running）内 stdio tools/call knowledge_search → 200 命中（count≥1+/sources 页 title 含合成锚/score>0）且全程零 approval 帧（auto 直行端到端）',
      turnNow.json?.status === 'running' && searchCall?.error === undefined
      && (searchPayload?.count ?? 0) >= 1 && typeof hit?.path === 'string'
      && String(hit.title).includes(SYNTH_KEYWORD) && hit.score > 0 && searchParks.length === 0,
      `turn=${turnNow.json?.status} parks=${searchParks.length} count=${searchPayload?.count} hit=${JSON.stringify(hit ?? null).slice(0, 160)} err=${JSON.stringify(searchPayload ?? null).slice(0, 120)}`);

    // ---- C5 runtime 存活（线材全链走完后宿主健在） ----
    const after = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'probe-b12-after-wire' } });
    check('C5/runtime存活', '线材全链后 runtime 健在（建线程照常）',
      after.status === 200 && typeof after.json?.id === 'string', `status=${after.status}`);
  } finally {
    mcp2.kill();
  }
}

for (const fn of cleanups) { try { fn(); } catch { /* disposable */ } }
for (const rt of spawned) cleanupRt(rt);
process.exit(finish('probe-b12-knowledge-model-wire'));
