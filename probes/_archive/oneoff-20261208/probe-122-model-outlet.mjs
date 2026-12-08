#!/usr/bin/env node
/**
 * probe-122-model-outlet — #122 步4（验收③=U-02 收口）模型工具调用出口接通
 * 验收探针。
 *
 * 票面验收③原文（主仓 issue #122）：「插件工具出现在 /v1/runtime/mcp/catalog
 * 快照 juscite-dsh 段 + tools/list 广告 + 一例经 /v1/runtime/mcp/call 真实执行
 * 命中插件 execute（探针断言），EXACT-NAME 对表、审批门按策略走」。机制设计 =
 * docs/internal/PLUGIN-CHANNEL-STUDY-20261124.md §3.5：catalog 响应体并段
 * （serverId='juscite-dsh'、toolId=`juscite-dsh/<工具名>`、normalizedName=
 * 工具名=EXACT-NAME 已登记名精确一致；provider 有/无两分支都并，零新路由行
 * I-1 零漂移）；mcp/call 体头部判 juscite-dsh/ 前缀 → 跳过
 * provider.ensureToolRecord 与路由级前置审批（防双停 U-d：ToolDecl.run=
 * shimExecPipeline 全管线 waterfall→I-3 审批 park→guard→execute）→ dshHost
 * toolsOf(...).run(args, {threadId, mode:'mcp-proxy'})=U-02 生产消费证据；
 * tools/list 广告零改动（dynamicTools 经 catalog 自然流出）。
 *
 * 口径注记（诚实边界）：执行命中走 POST /v1/runtime/mcp/call 原生 HTTP——
 * 这正是 stdio juscite-gui server proxyExternalCall 所 POST 的同一端点
 * （tools/mcp-server.ts:1963 runtimeFetch('/v1/runtime/mcp/call')），故「模型
 * 线材」的执行臂与本探针 D 段同一路由同一分支。stdio 臂只断言 tools/list
 * 广告（无需活跃回合上下文）；经 gui-tool-context 的 stdio tools/call 需
 * 活跃 turn（delegate beginTurn/内核 part 事件），stub 直跑环境无内核=具名
 * 不在本探针范围（同 probe-b3-pkulaw 全链手法归带内核探针面）。全合成材料，
 * 零真实案件数据，零模型额度。
 *
 * 断言画像：
 *   A 目录并段（dev 冷启 7/0/0 前置，provider 缺省分支）：GET
 *      /v1/runtime/mcp/catalog → enabled true + tools 内 50 条
 *      serverId='juscite-dsh' 记录，记录形状逐字段，53 名与池内九包（+docs 三文书工具 2026-11-25）
 *      defineTool 名单精确一致（9+7+18+2+1+6+1+6[knowledge=#121 批3、docs 18=#116 联动]）。
 *   B EXACT-NAME 对表：GET /v1/runtime/tools → allowList.external ⊇ 53 名
 *      （挂载期 registerExternalToolNames 出线=模型侧允许判定同源）。
 *   C 模型线材广告臂：stdio juscite-gui server（JUSCITE_RUNTIME_URL/TOKEN
 *      指向本 stub runtime）tools/list → 50 插件名全部在广告面 +
 *      template_list 定义面=插件 ToolDecl 投影。
 *   D mcp/call 执行命中（票面「一例真实执行」臂）：auto 策略下零
 *      approval_requested（auto 直行）→ POST /v1/runtime/mcp/call
 *      juscite-dsh/template_list → 200 命中插件 execute（内置模板在 result）
 *      → juscite-dsh/reminder_list 第二包 200；未知插件工具 404、非插件前缀
 *      既有 400、不存在线程 404。
 *   E 单 pending（U-d 双停首验）：asking 策略（JUSCITE_APPROVAL_POLICY=
 *      on-request）冷启 → POST mcp/call（不 await）→ SSE approval_requested
 *      恰 1 帧（路由级前置审批被跳过，只留管线内 park）→ allow → 200 带结果；
 *      第二例 deny → 403 forbidden。
 *
 * 运行：node probes/probe-122-model-outlet.mjs（hermes node26.13.1；前置：
 * runtime/dist 发射编译）。
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具（JUSCITE_DELEGATE=opencode +
// 假内核 prompt_async 挂起维持 running turn 的手法随旧核退役——S2 后红点为 turn_not_running
// 归属门正常工作=D0 断言本身实证归属门语义，非产品缺陷；probe-b7-catalog 同 fixture 族 180s
// 长跑 ALL PASS 19 checks 不在退役列）。等价回归面 = probe-s2-pi-delegate /
// probe-s3-serialized-tools / probe-b2-dsh-plugin-host / probe-122-bundled-mount（现役挂载
// 与审批归属链）。档位改一次性 = 手动取证档，不入现役门禁集（方案 §6.1 行6）。
// @cat:一次性

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupRt, makeChecks, openSse, parseFrames, req, sleep, spawnRt } from './rig.mjs';

const REPO = join(import.meta.dirname, '..');
const MCP_SERVER = join(REPO, 'runtime', 'dist', 'tools', 'mcp-server.js');

/** 池内十一包 55 工具名（与 plugins/dsh-engine 十一包各包 index.js 的 defineTool
 * 名单精确一致；probe-b7-01 M5 同一面。按包分组注释=盘点口径
 * docs/internal/PLUGIN-CHANNEL-STUDY-20261124.md §一；knowledge 6=#121 批3 联动；
 * docs 15→18=#116 联动：learn_template/contract_review/evidence_list；
 * calc 3=#113 联动：formula_lookup/calc_crosscheck/calc_convert；
 * butler 2=#114 联动：butler_patrol_now(on-request)/butler_notifications(auto)；
 * viz 3=#115 联动：render_timeline/render_relation_graph/render_flowchart（全 on-request）。 */
const POOL_TOOLS = [
  // workspace (9)
  'case_autofill', 'case_file_extract', 'case_file_read', 'case_file_redact', 'case_files_list',
  'case_research_get', 'case_research_save', 'case_workspace_init', 'workspace_search',
  // skills (7)
  'skill_catalog', 'skill_get', 'skill_import_zip', 'skill_install', 'skill_restore', 'skill_save_custom', 'skill_uninstall',
  // docs (21) — #116 联动 15→18（2026-11-24）+ 文书域搬迁 18→21（2026-11-25，三文书工具 EXACT-NAME）
  'template_list', 'template_render', 'doc_export', 'learn_template', 'contract_review', 'evidence_list',
  'document_list', 'document_get', 'document_create', 'document_update',
  'document_delete', 'document_versions', 'document_restore_version', 'document_save_render', 'document_trash_list',
  'document_restore_trash', 'document_purge', 'document_attachment',
  // flow (2)
  'quote_back_verify', 'quote_back_severity_rank',
  // legal (1)
  'csv_export_guard',
  // schedule-links (6)
  'case_schedule_list', 'reminder_create', 'reminder_done', 'reminder_list', 'schedule_link', 'schedule_unlink',
  // cases (1)
  'case_risk',
  // knowledge (6) — #121 批3（ingest/migrate=on-request 写面，读四面=auto）
  'knowledge_ingest', 'knowledge_search', 'knowledge_read_page', 'knowledge_list_pages', 'knowledge_status', 'knowledge_migrate',
  // calc (3) — #113 联动 50→53（速查/对拍 runner/换算，全 on-request）
  'formula_lookup', 'calc_crosscheck', 'calc_convert',
  // butler (2) — #114 联动 53→55（立即巡检 on-request/通知面读出 auto）
  'butler_patrol_now', 'butler_notifications',
  // viz (3) — #115 联动 55→58（时间线/关系图/流程图渲染导出，全 on-request）
  'render_timeline', 'render_relation_graph', 'render_flowchart',
  // 文书域搬迁三件（2026-11-25：docs 包 18→21；全池 58→61；A7 门回环经
  // JUSCITE_RUNTIME_URL 打 runtime 既有面）
  'document_skill_execute', 'request_document_preferences', 'resolve_legal_document_template',
  // 技能域搬迁四件（2026-11-25：skills 包 7→11；全池 61→65；B3-2 技能四工具
  // EXACT-NAME——search/load/refresh=auto、install=on-request，目录/注入/自定义
  // 箱语义随过渡件出册；工具目录变更通知经 JUSCITE_RUNTIME_URL 回环）
  'search_skills', 'load_skill', 'refresh_skills', 'install_skill',
];

const { check, finish } = makeChecks();
const spawned = [];

/** 假内核（probe-b3-pkulaw writeFakeKernel 同款手法收窄）：opencode delegate
 * 的 prompt_async 落库即回、/event SSE 永不下发回合完成事件 → turn 保持
 * running（B2-1/A4 跑动回合归属门要 runningTurnOfThread 在位——模型真实调用
 * 恒在回合内，本探针用同款手法复现该前提）。 */
function writeFakeKernel(dataDir) {
  const cfgDir = join(dataDir, 'opencode-runtime', 'config');
  mkdirSync(cfgDir, { recursive: true });
  const script = String.raw`
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const port = Number(process.argv[process.argv.indexOf('--port') + 1] ?? 0);
try { fs.writeFileSync(path.join(process.cwd(), 'port.txt'), String(port)); } catch {}
const state = { prompts: [], emitted: 0, toolIds: ['bash', 'edit', 'read', 'juscite-gui_create_goal'] };
const clients = new Set();
const json = (res, body) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
http.createServer((req, res) => {
  if (req.url === '/global/health') return json(res, { healthy: true, version: '122-outlet-fake-kernel' });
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

function spawnOutlet({ extraEnv = {} } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-122-outlet-'));
  writeFakeKernel(dataDir);
  // 插件数据 home 全量重定向临时目录（probe-b7-02/b7-05 同款八键；docs/cases
  // 上游契约落 $DSH_HOME/data/*——不重定向则写穿到用户机 ~/.dsh）
  const dshHome = join(dataDir, 'dsh-home');
  mkdirSync(join(dshHome, 'data'), { recursive: true });
  const rt = spawnRt({
    port: 0,
    dataDir,
    extraEnv: {
      JUSCITE_DELEGATE: 'opencode',
      JUSCITE_API_KEY: 'synthetic-122-outlet-key',
      JUSCITE_OPENCODE_BIN: process.execPath,
      JUSCITE_TURN_HARD_CAP_MS: '180000',
      JUSCITE_SKILLS: 'off',
      DSH_HOME: dshHome,
      JUSCITE_DOCS_DB: join(dshHome, 'data', 'juscite-docs', 'docs.db'),
      JUSCITE_CASES_DB: join(dshHome, 'data', 'juscite-cases', 'cases.db'),
      JUSCITE_SCHEDULE_LINKS_DB: join(dshHome, 'data', 'juscite-schedule-links', 'schedule.db'),
      JUSCITE_REDACTION_DB: join(dshHome, 'data', 'juscite-redaction', 'redaction.db'),
      JUSCITE_RESEARCH_DIR: join(dshHome, 'data', 'juscite-research'),
      JUSCITE_SKILLS_DIR: join(dshHome, 'skills'),
      JUSCITE_SKILL_MARKET: join(dshHome, 'skill-market'),
      JUSCITE_SKILL_TRASH: join(dshHome, 'skill-trash'),
      ...extraEnv,
    },
  });
  spawned.push(rt);
  return rt;
}

/** 开一条保持 running 的合成回合（B2-1/A4 跑动回合归属门的前提面）。 */
async function openRunningTurn(rt, title) {
  const thread = await req(rt, '/v1/threads', { method: 'POST', body: { title } });
  const threadId = thread.json?.id;
  if (!threadId) return { threadId: null, turnId: null };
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

async function waitMount(rt, ms = 90_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    // #122 步6 池增 data-provider：基线 7→8；#121 批2 池增 knowledge：基线 8→9；#121 批3 knowledge 增六模型工具：名单 41→47；#116 docs 增三工具：名单 47→50；#113 池增 calc：基线 9→10、名单 50→53；#114 池增 butler：基线 10→11、名单 53→55；#115 池增 viz：基线 11→12、名单 55→58；文书域搬迁：docs 包 18→21、名单 58→61；技能域搬迁：skills 包 7→11、名单 61→65（2026-11-25）
    if (/dsh plugins: 12 started, 0 failed, 0 skipped/.test(rt.stderr)) return true;
    if (rt.dead) return false;
    await sleep(150);
  }
  return false;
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

/** 等待线程 SSE 上出现 approval_requested（park 事件），返回全量帧。 */
async function waitApprovalFrames(rt, threadId, ms = 20_000) {
  const sse = await openSse(rt, threadId, { sinceSeq: 0 });
  const t0 = Date.now();
  let frames = [];
  while (Date.now() - t0 < ms) {
    frames = parseFrames(sse);
    if (frames.some((f) => f.kind === 'approval_requested') || sse.closed) break;
    await sleep(120);
  }
  sse.abort();
  return parseFrames(sse);
}

/** stdio juscite-gui server JSON-RPC 驱动（probe-b3-tools-firstparty C 段同款
 * 手法：JUSCITE_RUNTIME_URL/TOKEN 指向 stub runtime；模型真实线材）。 */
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
  const rpc = (method, params) => new Promise((resolveRpc) => {
    const id = nextId++;
    pending.set(id, resolveRpc);
    mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) })}\n`);
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        resolveRpc({ error: { code: -1, message: 'rpc timeout' } });
      }
    }, 30_000);
  });
  return { mcp, rpc };
}

// ---------------------------------------------------------------------------
console.log('== Phase A/B/C: catalog merge + EXACT-NAME + model wire advertisement ==');
{
  const rt = spawnOutlet({});
  check('A0/前置', 'readyLine + dev 冷启装配 12/0/0（65 工具在 ModuleHost）',
    (await waitReadyLine(rt)) && (await waitMount(rt)), rt.stderr.slice(-200));

  // ---- A 目录并段（provider 缺省分支） ----
  const catalog = await req(rt, '/v1/runtime/mcp/catalog');
  const dshRecords = (catalog.json?.tools ?? []).filter((t) => t?.serverId === 'juscite-dsh');
  check('A2/65条', 'catalog.tools 内 serverId=juscite-dsh 记录=65（盘点口径：9+11+21+2+1+6+1+6+3+2+3[knowledge=#121 批3、skills 11=7+技能域搬迁四件、docs 21=#116 18+文书域搬迁三件、calc 3=#113、butler 2=#114、viz 3=#115]）',
    dshRecords.length === 65, `dsh=${dshRecords.length} total=${catalog.json?.tools?.length}`);
  const names = new Set(dshRecords.map((t) => t.normalizedName));
  const missing = POOL_TOOLS.filter((n) => !names.has(n));
  check('A3/65名逐一对表', '65 名与池内十二包 defineTool 名单精确一致（无多无少）', missing.length === 0 && names.size === 65,
    missing.length > 0 ? `missing=${JSON.stringify(missing)}` : `extra=${JSON.stringify(dshRecords.map((t) => t.normalizedName).filter((n) => !POOL_TOOLS.includes(n)))}`);
  const shapeBad = dshRecords.filter((t) => !(t.toolId === `juscite-dsh/${t.normalizedName}` && t.toolName === t.normalizedName
    && typeof t.description === 'string' && t.description.length > 0
    && typeof t.inputSchema === 'object' && t.inputSchema !== null
    && ['auto', 'on-request', 'never'].includes(t.policy)
    && t.transport === 'plugin' && t.trustScope === 'juscite-plugin'));
  check('A4/记录形状', '记录形状逐字段：toolId=juscite-dsh/<名>、normalizedName=toolName、schema/policy/transport/trustScope 在位',
    shapeBad.length === 0, shapeBad.slice(0, 3).map((t) => JSON.stringify(t)).join(' | ').slice(0, 300));
  check('A5/零新路由行', '目录并段=响应体并段（/v1/runtime/mcp/catalog 路由行既有语义零漂移：enabled/initialized/search/servers/tools 五键形状在位）',
    catalog.status === 200 && ['enabled', 'initialized', 'search', 'servers', 'tools'].every((k) => k in catalog.json),
    `keys=${Object.keys(catalog.json ?? {}).join(',')}`);

  // ---- B EXACT-NAME 对表 ----
  const toolsFace = await req(rt, '/v1/runtime/tools');
  const external = toolsFace.json?.allowList?.external ?? [];
  const notRegistered = POOL_TOOLS.filter((n) => !external.includes(n));
  check('B1/EXACT-NAME', 'GET /v1/runtime/tools → allowList.external ⊇ 65 名（挂载期 registerExternalToolNames 出线=EXACT-NAME 允许判定同源）',
    toolsFace.status === 200 && notRegistered.length === 0,
    notRegistered.length > 0 ? `not-registered=${JSON.stringify(notRegistered)}` : `external=${external.length}`);

  // ---- C 模型线材广告臂（stdio tools/list） ----
  const { mcp, rpc } = openMcpRpc(rt);
  try {
    await rpc('initialize', { protocolVersion: '2024-11-05' });
    const listed = await rpc('tools/list', {});
    const listedNames = (listed.result?.tools ?? []).map((t) => t.name);
    const notAdvertised = POOL_TOOLS.filter((n) => !listedNames.includes(n));
    check('C1/tools-list', 'stdio tools/list → 65 插件名全部在广告面（dynamicTools 经 catalog 并段自然流出，mcp-server 零改动）',
      notAdvertised.length === 0, notAdvertised.length > 0 ? `not-advertised=${JSON.stringify(notAdvertised)}` : `listed=${listedNames.length}`);
    const templateList = (listed.result?.tools ?? []).find((t) => t.name === 'template_list');
    check('C2/广告定义面', '广告面 template_list 定义=插件 ToolDecl 投影（description 含「文书模板」+ inputSchema type=object）',
      /文书模板/.test(String(templateList?.description ?? '')) && templateList?.inputSchema?.type === 'object',
      JSON.stringify(templateList ?? {}).slice(0, 160));
  } finally {
    mcp.kill();
  }

  // ---- D mcp/call 执行命中（票面「一例经 /v1/runtime/mcp/call 真实执行」臂；
  // 同一端点=stdio proxyExternalCall 所 POST，mcp-server.ts:1963）。
  // B2-1/A4 跑动回合归属门（askToolApproval 前置检查，外部 MCP 路由同一面）：
  // 调用恒在 running turn 内（假内核手法保持 running，见文件头）。
  const { threadId, turnId } = await openRunningTurn(rt, 'probe-122-model-outlet');
  check('C0/跑动回合', '合成线程+running turn 在位（opencode delegate + 假内核 prompt 挂起=回合不完成）',
    typeof threadId === 'string' && typeof turnId === 'string', `thread=${threadId} turn=${turnId}`);
  // 回合归属门（B2-1/A4 既有，外部 MCP 路由同面）：无 running turn 的线程 → 409
  const noTurnThread = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'probe-122-no-turn' } });
  const orphanCall = await req(rt, '/v1/runtime/mcp/call', { method: 'POST', body: { toolId: 'juscite-dsh/template_list', threadId: noTurnThread.json?.id, arguments: {} } });
  check('D0/回合归属门', '无 running turn 的线程调用 → 409 turn_not_running（B2-1/A4 归属门既有，与外部 MCP 路由同面；模型真实调用恒在回合内不受影响）',
    orphanCall.status === 409 && orphanCall.json?.code === 'turn_not_running',
    `status=${orphanCall.status} msg=${orphanCall.json?.message}`);
  const framesBefore = await waitApprovalFrames(rt, threadId, 2_000);
  const direct = await req(rt, '/v1/runtime/mcp/call', { method: 'POST', body: { toolId: 'juscite-dsh/template_list', threadId, arguments: {} } });
  const resultText = JSON.stringify(direct.json?.result ?? {});
  check('D1/template_list-execute', 'POST mcp/call juscite-dsh/template_list（running turn 内）→ 200 命中插件 execute（result 含内置模板「民事起诉状」；U-02 生产消费证据=toolsOf().run）',
    direct.status === 200 && direct.json?.serverId === 'juscite-dsh' && direct.json?.toolId === 'juscite-dsh/template_list'
    && /juscite\.bridge\./.test(String(direct.json?.module ?? '')) && resultText.includes('民事起诉状'),
    `status=${direct.status} module=${direct.json?.module} result=${resultText.slice(0, 140)}`);
  check('D2/响应形状', '响应形状 {serverId, toolName, toolId, module, result, isError}（isError=false）',
    direct.json?.toolName === 'template_list' && direct.json?.isError === false && typeof direct.json?.module === 'string',
    JSON.stringify(direct.json ?? {}).slice(0, 160));
  const framesAfter = await waitApprovalFrames(rt, threadId, 2_000);
  const parkBefore = framesBefore.filter((f) => f.kind === 'approval_requested').length;
  const parkAfter = framesAfter.filter((f) => f.kind === 'approval_requested').length;
  check('D3/auto-零park', 'auto 策略下 D1 调用前后线程 SSE approval_requested=0（auto 直行；审批只在 asking 策略 park——E 段专验）',
    parkBefore === 0 && parkAfter === 0, `parkBefore=${parkBefore} parkAfter=${parkAfter}`);
  const second = await req(rt, '/v1/runtime/mcp/call', { method: 'POST', body: { toolId: 'juscite-dsh/reminder_list', threadId, arguments: {} } });
  check('D4/第二包-reminder_list', 'POST mcp/call juscite-dsh/reminder_list → 200（分派分支第二包命中；schedule-links 包）',
    second.status === 200 && second.json?.serverId === 'juscite-dsh' && typeof second.json?.result === 'object',
    `status=${second.status} module=${second.json?.module}`);
  const unknownTool = await req(rt, '/v1/runtime/mcp/call', { method: 'POST', body: { toolId: 'juscite-dsh/definitely_not_a_tool', threadId, arguments: {} } });
  check('D5/未知工具404', 'POST mcp/call 未知插件工具名 → 404 unknown DSH plugin tool（fail-closed）',
    unknownTool.status === 404 && /unknown DSH plugin tool/.test(String(unknownTool.json?.message ?? '')),
    `status=${unknownTool.status} msg=${unknownTool.json?.message}`);
  const nonPlugin = await req(rt, '/v1/runtime/mcp/call', { method: 'POST', body: { toolId: 'external-source/some_tool', threadId, arguments: {} } });
  check('D6/非插件前缀零漂移', '非 juscite-dsh 前缀仍走既有 provider 分支（不在册 → 404 unknown MCP tool 既有具名脸；本探针 rig 的 serve-entry 恒有 mcpProvider 零配置实例，400 MCP is not configured 仅 pre-B7 进程内 rig 无 provider 时出现）',
    nonPlugin.status === 404 && /unknown MCP tool/.test(String(nonPlugin.json?.message ?? '')),
    `status=${nonPlugin.status} msg=${nonPlugin.json?.message}`);
  const badThread = await req(rt, '/v1/runtime/mcp/call', { method: 'POST', body: { toolId: 'juscite-dsh/reminder_list', threadId: 'thread_missing_122', arguments: {} } });
  check('D7/线程404', 'POST mcp/call 不存在线程 → 404 thread not found（既有守门保持）',
    badThread.status === 404, `status=${badThread.status}`);
}

// ---------------------------------------------------------------------------
console.log('== Phase E: single pending under asking policy (U-d 双停首验) ==');
{
  const rt = spawnOutlet({ extraEnv: { JUSCITE_APPROVAL_POLICY: 'on-request' } });
  check('E0/前置', 'asking 策略冷启 readyLine + 装配 12/0/0（装配计数随池 #115 viz 11→12；7/0/0 为本探针首提时基线留痕）',
    (await waitReadyLine(rt)) && (await waitMount(rt)), rt.stderr.slice(-200));
  const { threadId, turnId } = await openRunningTurn(rt, 'probe-122-single-pending');
  check('E0b/跑动回合', '合成线程+running turn 在位（asking 策略）',
    typeof threadId === 'string' && typeof turnId === 'string', `thread=${threadId} turn=${turnId}`);
  // 发起调用（不 await）→ 等 park（管线内 I-3 审批）
  const stream = await openSse(rt, threadId, { sinceSeq: 0 });
  const callPromise = req(rt, '/v1/runtime/mcp/call', { method: 'POST', body: { toolId: 'juscite-dsh/template_list', threadId, arguments: {} } });
  let approvalId = null;
  {
    const t1 = Date.now();
    while (Date.now() - t1 < 25_000) {
      const frames = parseFrames(stream);
      const hits = frames.filter((f) => f.kind === 'approval_requested');
      if (hits.length > 0) {
        // 等 1.5s 让可能的第二个 park（双停病象）也浮出（TTL 120s 内不会消失）
        await sleep(1_500);
        const all = parseFrames(stream).filter((f) => f.kind === 'approval_requested');
        approvalId = all[0]?.data?.approvalId ?? null;
        stream.abort();
        check('E1/单pending', 'asking 策略下 mcp/call → SSE approval_requested 恰 1 帧（路由级前置审批被跳过=防双停 U-d 设计口径；等待 1.5s 无第二 park 浮出）',
          all.length === 1 && approvalId !== null, `park-frames=${all.length} approvalId=${approvalId}`);
        break;
      }
      if (stream.closed) break;
      await sleep(120);
    }
    if (approvalId === null) stream.abort();
  }
  const adjudication = await req(rt, `/v1/approvals/${approvalId}`, { method: 'POST', body: { decision: 'allow' } });
  check('E2/adjudicate', 'POST /v1/approvals/:id allow → 200（I-3 同一门裁决面）', adjudication.status === 200, `status=${adjudication.status}`);
  const resolved = await callPromise;
  check('E3/放行后执行', 'allow 后调用 200 带插件结果（审批门按 ToolDecl.policy=on-request 走；execute 真实命中：内置模板在 result）',
    resolved.status === 200 && resolved.json?.serverId === 'juscite-dsh' && JSON.stringify(resolved.json?.result ?? {}).includes('民事起诉状'),
    `status=${resolved.status} body=${JSON.stringify(resolved.json)?.slice(0, 200)}`);
  // E4: deny 面——第二例 deny → 403 forbidden（DSH 闭集 rejected 语义）
  const stream2 = await openSse(rt, threadId, { sinceSeq: 0 });
  const callPromise2 = req(rt, '/v1/runtime/mcp/call', { method: 'POST', body: { toolId: 'juscite-dsh/reminder_list', threadId, arguments: {} } });
  let approvalId2 = null;
  {
    const t2 = Date.now();
    while (Date.now() - t2 < 25_000) {
      const frames2 = parseFrames(stream2);
      const hits = frames2.filter((f) => f.kind === 'approval_requested');
      if (hits.length > 0) { approvalId2 = hits[hits.length - 1].data?.approvalId ?? null; break; }
      if (stream2.closed) break;
      await sleep(120);
    }
    stream2.abort();
  }
  await req(rt, `/v1/approvals/${approvalId2}`, { method: 'POST', body: { decision: 'deny' } });
  const denied = await callPromise2;
  check('E4/deny-403', 'deny 后调用 403 forbidden（ToolDecl.run 管线内审批拒绝语义；DSH 闭集 rejected）',
    denied.status === 403, `status=${denied.status} msg=${denied.json?.message}`);
}

for (const rt of spawned) cleanupRt(rt);
process.exit(finish('probe-122-model-outlet'));
