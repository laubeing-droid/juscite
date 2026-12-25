#!/usr/bin/env node
/**
 * probe-b3-tools-doc - B3-3 文书三工具承接面守卫（文书域搬迁 2026-11-25 重写）。
 *
 * 搬迁口径：document_skill_execute / request_document_preferences /
 * resolve_legal_document_template 三件自 runtime 执行器（tools/mcp-server.ts）
 * 迁 docs DSH 插件（EXACT-NAME 出线）——本探针改经**真 runtime 全链**守卫：
 * spawnOutlet（真 serve-entry + 真池 plugins.json + 假内核保持 running turn，
 * probe-122-model-outlet 同款手法）→ POST /v1/runtime/mcp/call juscite-dsh
 * 分支（shimExecPipeline 全管线：waterfall→I-3 审批[auto 直行]→guard→execute）
 * =模型线材执行臂同一路由同一分支；request_office_fallback（不属本票搬迁面）
 * 留执行器，经 stdio 子进程（JUSCITE_RUNTIME_URL 指真 runtime）守卫其动态显隐。
 *
 * 守卫面（原探针语义逐段对表；回归守卫语义不变：三工具若回退为缺失/501/stub/
 * 跳过用户输入门/不产真实 docx/xlsx/pdf，本探针即 FAIL）：
 *   A. 目录面：catalog 三记录在册（inputSchema required/enum 对齐技术储备原型）+
 *      policy=auto（原具名放行面静态表出册→池挂载 EXACT-NAME 动态面，
 *      probe-b3-mcp A1 负向 + probe-122-model-outlet B1 正向分账守卫）。
 *   B. document_skill_execute 逐字段（真 bundled Office Python runtime）：
 *      docx/from-markdown 真 .docx 落盘（output/blocks/summary/audit）→
 *      inspect → replace；xlsx from-json+inspect；pdf from-docx（%PDF 魔数，
 *      bundled-reportlab）；pptx 新建拒/非法对具名/legacy 仅 convert；
 *      content 完整终稿约束五连拒；template-fill 跨 run 占位符 →
 *      JUSCITE_DOCUMENT_UNSUPPORTED + fallback_available:true（office
 *      fallback 资格标记经 mcp/call 体 turnId 透传→插件回环 runtime
 *      /v1/runtime/office-fallback/mark 真链）。
 *   C. request_office_fallback 动态显隐：结构性受限前不广告 → 标记后广告 →
 *      调用 {granted:true,scope:'turn',reason,operation,note} → 一次性消费
 *      后再隐藏 → 无资格 isError not eligible。
 *   D. request_document_preferences：真链路 requested 表单（SSE
 *      user_input_requested）→ /v1/user-inputs/:id 回填 → 工具输出
 *      {documentType,label,resolution}；cancelled → isError；7 类中文问卷
 *      目录逐类断言（直接 import 插件 tools.js 纯函数）。
 *   E. resolve_legal_document_template：complaint|answer×案由命中（模板
 *      id/name/cause/documentType/content/priority/instruction）、别名匹配、
 *      未命中 supportedCauses（11 案由）、非法 documentType isError。
 *
 * 运行：node probes/probe-b3-tools-doc.mjs
 * （原运行时形状差异具名：旧执行器路径 output 包在 MCP content text JSON，
 * 本探针断言 mcp/call 响应 result 字段=插件 execute 原样输出——DSH 插件面
 * canonical JSON 契约，isError 经响应 isError 字段同源。）
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具（JUSCITE_DELEGATE=opencode +
// 假内核 prompt_async 挂起维持 running turn 的手法随旧核退役——S2 后红点为 turn_not_running
// 归属门正常工作=D0 断言本身实证归属门语义，非产品缺陷；probe-b7-catalog 同 fixture 族 180s
// 长跑 ALL PASS 19 checks 不在退役列）。等价回归面 = probe-s2-pi-delegate /
// probe-s3-serialized-tools / probe-b2-dsh-plugin-host / probe-122-bundled-mount（现役挂载
// 与审批归属链）。档位改一次性 = 手动取证档，不入现役门禁集（方案 §6.1 行6）。
// @cat:一次性

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, sleep, spawnRt, waitReady, req, cleanupRt, collectSse, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const SERVE_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'cli', 'serve-entry.js');
const MCP_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');
const DOCS_PLUGIN_TOOLS = join(REPO_ROOT, 'plugins', 'dsh-engine', 'docs', 'tools.js');
const BUNDLED_PY =
  process.platform === 'win32'
    ? join(REPO_ROOT, 'packaging', 'out', 'app-dir', 'resources', 'office-runtime', 'python', 'python.exe')
    : join(REPO_ROOT, 'packaging', 'out', 'app-dir', 'resources', 'office-runtime', 'python', 'bin', 'python3');

if (!existsSync(SERVE_ENTRY)) {
  check('PRE-0', 'serve-entry.js built（npm run build / tsc）', false, SERVE_ENTRY);
  process.exit(finish('probe-b3-tools-doc'));
}
if (!existsSync(BUNDLED_PY)) {
  check('PRE-0', '真实 bundled Office Python runtime 就位（document_skill_execute 的执行载体）', false, BUNDLED_PY);
  process.exit(finish('probe-b3-tools-doc'));
}
check('PRE-0', '真实 bundled Office Python runtime 就位（document_skill_execute 的执行载体）', true, BUNDLED_PY);

const TMP = mkdtempSync(join(tmpdir(), 'juscite-b3-doc-'));
const WORKSPACE = join(TMP, 'workspace');
mkdirSync(WORKSPACE, { recursive: true });
process.on('exit', () => { try { rmSync(TMP, { recursive: true, force: true }); } catch { /* disposable */ } });

// ---------------------------------------------------------------------------
// 假内核 + 真 runtime（probe-122-model-outlet 同款手法）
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
const clients = new Set();
const json = (res, body) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
http.createServer((req, res) => {
  if (req.url === '/global/health') return json(res, { healthy: true, version: 'b3-doc-fake-kernel' });
  if (req.url === '/experimental/tool/ids') return json(res, ['bash', 'edit', 'read', 'juscite-gui_create_goal']);
  if (req.method === 'POST') {
    let body = ''; req.on('data', (c) => body += c);
    req.on('end', () => json(res, { id: 'ses_fake_1' }));
    return;
  }
  if (req.url && req.url.includes('/event')) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write(': keepalive\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  res.writeHead(404); res.end('{}');
}).listen(port, '127.0.0.1');
setInterval(() => {}, 30000);
`;
  writeFileSync(join(cfgDir, 'serve'), script, 'utf8');
}

const spawned = [];
function spawnOutlet() {
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b3-doc-rt-'));
  spawned.push({ dataDir });
  // 单包清单（docs）：本探针承接面=docs 包三工具（全池挂载验收归
  // probe-c3-evidence/c3-documents/probe-116/probe-122-model-outlet）——
  // 12 包全池首启 staging（knowledge vendor 7,575 文件）在慢速盘/AV 节流下
  // 挂载时长不可控（round3 实测 >180s、round4 卡流），单包清单=探针范围收敛，
  // 断言面零弱化（PRE-2 名单断言不变）。
  const miniManifest = join(dataDir, 'plugins-docs-only.json');
  writeFileSync(miniManifest, JSON.stringify({ version: 1, plugins: [{ source: join(REPO_ROOT, 'plugins', 'dsh-engine', 'docs') }] }), 'utf8');
  writeFakeKernel(dataDir);
  const dshHome = join(dataDir, 'dsh-home');
  mkdirSync(join(dshHome, 'data'), { recursive: true });
  const rt = spawnRt({
    port: 0,
    dataDir,
    extraEnv: {
      JUSCITE_PLUGINS_MANIFEST: miniManifest,
      JUSCITE_DELEGATE: 'opencode',
      JUSCITE_API_KEY: 'synthetic-b3-doc-key',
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
    },
  });
  spawned.push(rt);
  return rt;
}

async function waitMount(rt, ms = 300_000) {
  const t0 = Date.now();
  // 就绪窗 300s（#121 批3 knowledge vendor 7,575 文件 staging 在慢速盘/负载窗
  // 实测可 >90s；JUSCITE_READY 先于 mountFromManifest 完成=PRE-1 绿后仍需等池）。
  while (Date.now() - t0 < ms) {
    try {
      const catalog = await req(rt, '/v1/runtime/mcp/catalog');
      const names = (catalog.json?.tools ?? []).filter((t) => t.serverId === 'juscite-dsh').map((t) => t.normalizedName);
      if (names.includes('document_skill_execute') && names.includes('resolve_legal_document_template') && names.includes('request_document_preferences')) {
        return names;
      }
    } catch {
      // listen 回环 base 注入竞态/瞬时网络错（EADDRNOTAVAIL Windows 先例）→ 重试
    }
    await sleep(400);
  }
  return null;
}

/** 开一条保持 running 的合成回合（单条——request_office_fallback 的
 * gui-tool-context 解析走「恰一 running」兜底）。 */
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

/** 插件工具执行臂：POST /v1/runtime/mcp/call juscite-dsh 分支（模型线材
 * 执行臂同一路由同一分支；threadId/turnId 随体透传）。 */
async function callPluginTool(rt, toolId, threadId, turnId, args) {
  const res = await req(rt, '/v1/runtime/mcp/call', {
    method: 'POST',
    body: { toolId, threadId, ...(turnId ? { turnId } : {}), arguments: args },
  });
  return { status: res.status, isError: res.json?.isError === true, result: res.json?.result, body: res.json };
}

/** stdio 执行器子进程（request_office_fallback 守卫臂；真 runtime HTTP 面）。 */
function spawnMcpChild(rt) {
  const child = spawn(process.execPath, [MCP_ENTRY], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      JUSCITE_RUNTIME_URL: rt.base,
      JUSCITE_RUNTIME_TOKEN: rt.token ?? '',
      JUSCITE_APPROVAL_TIMEOUT_MS: '10000',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += String(d)));
  const pending = new Map();
  let nextId = 1;
  let buf = '';
  child.stdout.on('data', (d) => {
    buf += String(d);
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg = null;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.id !== undefined && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });
  const rpc = (method, params) =>
    new Promise((resolve) => {
      const id = nextId++;
      pending.set(id, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  return {
    child,
    stderr: () => stderr,
    async init() {
      return rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe-b3-doc', version: '0' } });
    },
    async listTools() {
      const res = await rpc('tools/list', {});
      return res.result?.tools ?? [];
    },
    async callTool(name, args) {
      const res = await rpc('tools/call', { name, arguments: args });
      const text = res.result?.content?.[0]?.text;
      let parsed = null;
      try { parsed = JSON.parse(text); } catch { /* non-JSON */ }
      return { isError: res.result?.isError === true, parsed, raw: text, rpcError: res.error };
    },
    close() {
      try { child.kill(); } catch { /* disposable */ }
    },
  };
}

const isPdf = (path) => {
  try {
    return readFileSync(path).subarray(0, 5).toString('latin1') === '%PDF-';
  } catch {
    return false;
  }
};
const hasCjk = (value) => /[\u4e00-\u9fff]/.test(String(value ?? ''));

/** Fixtures: split-run placeholder docx + single-run docx + pptx + xlsx spec. */
function makeFixtures() {
  const script = join(TMP, 'make_fixtures.py');
  writeFileSync(
    script,
    [
      'import sys',
      'from docx import Document',
      "doc = Document(); p = doc.add_paragraph(); p.add_run('{{na'); p.add_run('me}}'); doc.save(sys.argv[1])",
      "doc2 = Document(); doc2.add_paragraph('ORIGINAL'); doc2.save(sys.argv[2])",
      'from pptx import Presentation',
      'from pptx.util import Inches',
      'prs = Presentation(); slide = prs.slides.add_slide(prs.slide_layouts[5])',
      "box = slide.shapes.add_textbox(Inches(1), Inches(1), Inches(4), Inches(1)); box.text_frame.text = 'DECKTEXT'",
      'prs.save(sys.argv[3])',
    ].join('\n'),
    'utf8',
  );
  const split = join(WORKSPACE, 'split.docx');
  const single = join(WORKSPACE, 'single.docx');
  const deck = join(WORKSPACE, 'deck.pptx');
  const run = spawnSync(BUNDLED_PY, [script, split, single, deck], { encoding: 'utf8', timeout: 60_000 });
  if (run.status !== 0) throw new Error(`fixture Python failed: ${run.stderr || run.stdout}`);
  writeFileSync(join(WORKSPACE, 'values.json'), JSON.stringify({ name: '张三' }), 'utf8');
  writeFileSync(
    join(WORKSPACE, 'sheet.json'),
    JSON.stringify({ sheets: [{ name: '证据目录', rows: [['序号', '证据名称'], [1, '合同'], [2, '付款凭证']] }] }),
    'utf8',
  );
}

// ===========================================================================
// 起 runtime（真池挂载）+ 一条保持 running 的回合
// ===========================================================================
console.log('== 0) real runtime + pool mount + running turn ==');
const rt = spawnOutlet();
// rig waitReady 不回填 rt.base（port 0 spawn）——本探针自解析 readyLine 端口
// （probe-122-model-outlet 同款；缺此步 = req 全打 :0 → EADDRNOTAVAIL）。
const ready = await waitReady(rt, 90_000);
if (rt.readyLine) {
  try {
    const bound = JSON.parse(rt.readyLine);
    if (Number.isFinite(bound?.port) && bound.port > 0) rt.base = `http://127.0.0.1:${bound.port}`;
  } catch { /* 非 JSON readyLine 保持缺省 base */ }
}
if (!check('PRE-1', '真 runtime 起服就绪（JUSCITE_READY）', Boolean(ready), rt.stderr?.slice(-200))) {
  cleanupRt(rt);
  process.exit(finish('probe-b3-tools-doc'));
}
const poolNames = await waitMount(rt);
if (!check('PRE-2', 'docs 包挂载（单包清单）：三文书工具入 catalog（juscite-dsh 段；全池挂载验收=c3-evidence/c3-documents/116/model-outlet）', Array.isArray(poolNames), `names=${String(poolNames?.length)} stderrTail=${rt.stderr?.slice(-260)}`)) {
  cleanupRt(rt);
  process.exit(finish('probe-b3-tools-doc'));
}
const { threadId, turnId } = await openRunningTurn(rt, 'b3-doc-probe');
if (!check('PRE-3', '合成回合保持 running（假内核手法）', typeof threadId === 'string' && typeof turnId === 'string', `thread=${threadId} turn=${turnId}`)) {
  cleanupRt(rt);
  process.exit(finish('probe-b3-tools-doc'));
}

const callDoc = (args) => callPluginTool(rt, 'juscite-dsh/document_skill_execute', threadId, turnId, args);
const callResolve = (args) => callPluginTool(rt, 'juscite-dsh/resolve_legal_document_template', threadId, turnId, args);
const callPrefs = (args) => callPluginTool(rt, 'juscite-dsh/request_document_preferences', threadId, turnId, args);

// ===========================================================================
// A. 目录面（inputSchema/policy 对齐技术储备原型）
// ===========================================================================
console.log('== A) catalog records ==');
{
  const catalog = await req(rt, '/v1/runtime/mcp/catalog');
  const records = Object.fromEntries(
    (catalog.json?.tools ?? []).filter((t) => t.serverId === 'juscite-dsh').map((t) => [t.normalizedName, t]),
  );
  const dsx = records.document_skill_execute;
  const prefs = records.request_document_preferences;
  const resolve = records.resolve_legal_document_template;
  check(
    'A1',
    'catalog 三记录在册：inputSchema required/enum 对齐技术储备原型 + policy=auto（原具名放行静态表出册→池 EXACT-NAME 动态面）',
    Boolean(dsx) && Boolean(prefs) && Boolean(resolve)
      && JSON.stringify(dsx?.inputSchema?.required) === JSON.stringify(['kind', 'operation'])
      && JSON.stringify(dsx?.inputSchema?.properties?.kind?.enum) === JSON.stringify(['docx', 'pdf', 'xlsx', 'pptx', 'reference', 'profile', 'legacy'])
      && JSON.stringify(prefs?.inputSchema?.required) === JSON.stringify(['documentType'])
      && JSON.stringify(resolve?.inputSchema?.required) === JSON.stringify(['documentType', 'query'])
      && dsx?.policy === 'auto' && prefs?.policy === 'auto' && resolve?.policy === 'auto',
    JSON.stringify({ names: Object.keys(records).filter((n) => n.includes('document') || n.includes('legal_document') || n.includes('preferences')).sort() }),
  );
}

// ===========================================================================
// B. document_skill_execute（真 bundled runtime；路径全绝对——mcp/call 臂无
//    workspace 透传断言面，相对路径基准属 stdio gui-tool-context 臂=执行器
//    既有路径原样保留）
// ===========================================================================
console.log('== B) document_skill_execute via mcp/call ==');
makeFixtures();
const mcpChild = spawnMcpChild(rt);
try {
  await mcpChild.init();

  // C0 前置：结构性受限前 request_office_fallback 不广告
  const toolsBefore = await mcpChild.listTools();
  check(
    'C0',
    '初始 tools/list：三文书工具在册（插件动态面）+ request_office_fallback 不广告（资格未立）',
    toolsBefore.some((t) => t.name === 'document_skill_execute')
      && toolsBefore.some((t) => t.name === 'request_document_preferences')
      && toolsBefore.some((t) => t.name === 'resolve_legal_document_template')
      && toolsBefore.every((t) => t.name !== 'request_office_fallback'),
    toolsBefore.map((t) => t.name).join(','),
  );

  // ---- B1 docx/from-markdown: complete Markdown -> real .docx ----
  const docxOut = join(WORKSPACE, 'report.docx');
  const createDocx = await callDoc({
    kind: 'docx',
    operation: 'from-markdown',
    content: '# 民事起诉状\n\n原告：张三。\n\n被告：李四。\n\n诉讼请求：判令被告归还借款本金 10000 元。\n',
    outputPath: docxOut,
    profile: 'legal-default',
  });
  check(
    'B1',
    'docx/from-markdown：content 完整终稿 → status ok + 真实 .docx 落盘（output/blocks/summary/profile/office_fallback_allowed 逐字段）',
    !createDocx.isError && createDocx.result?.status === 'ok' && createDocx.result?.kind === 'docx'
      && createDocx.result?.operation === 'from-markdown'
      && createDocx.result?.output === docxOut
      && existsSync(docxOut)
      && createDocx.result?.blocks >= 3
      && typeof createDocx.result?.summary?.paragraphs === 'number' && createDocx.result.summary.paragraphs > 0
      && createDocx.result?.profile === 'legal-default'
      && createDocx.result?.office_fallback_allowed === false,
    JSON.stringify({ status: createDocx.result?.status, output: createDocx.result?.output, blocks: createDocx.result?.blocks, isError: createDocx.isError }),
  );

  // ---- B2 inspect ----
  const inspectDocx = await callDoc({ kind: 'docx', operation: 'inspect', args: ['--input', docxOut] });
  check(
    'B2',
    'docx/inspect：状态 ok + summary.paragraphs >= 3（B1 产物回读）',
    !inspectDocx.isError && inspectDocx.result?.status === 'ok'
      && typeof inspectDocx.result?.summary?.paragraphs === 'number' && inspectDocx.result.summary.paragraphs >= 3,
    JSON.stringify(inspectDocx.result?.summary ?? inspectDocx.result ?? inspectDocx.body),
  );

  // ---- B3 replace ----
  const replacedPath = join(WORKSPACE, 'report-replaced.docx');
  const replaceDocx = await callDoc({
    kind: 'docx', operation: 'replace',
    args: ['--input', docxOut, '--output', replacedPath, '--old', '李四', '--new', '王五'],
  });
  check(
    'B3',
    'docx/replace：replacements=1 + 产物落盘（真 docx 改字）',
    !replaceDocx.isError && replaceDocx.result?.status === 'ok' && replaceDocx.result?.replacements === 1 && existsSync(replacedPath),
    JSON.stringify(replaceDocx.result ?? replaceDocx.body),
  );

  // ---- B4 xlsx ----
  const xlsxOut = join(WORKSPACE, 'sheet.xlsx');
  const createXlsx = await callDoc({ kind: 'xlsx', operation: 'from-json', args: ['--spec', join(WORKSPACE, 'sheet.json'), '--output', xlsxOut] });
  const inspectXlsx = await callDoc({ kind: 'xlsx', operation: 'inspect', args: ['--input', xlsxOut] });
  check(
    'B4',
    'xlsx from-json → inspect：真 .xlsx 落盘 + sheets/rows 回读',
    !createXlsx.isError && createXlsx.result?.status === 'ok' && existsSync(xlsxOut)
      && !inspectXlsx.isError && inspectXlsx.result?.status === 'ok'
      && JSON.stringify(inspectXlsx.result?.summary?.sheets ?? inspectXlsx.result?.sheets ?? []) !== '[]',
    JSON.stringify({ create: createXlsx.result?.status, inspect: inspectXlsx.result?.summary ?? inspectXlsx.result ?? null }),
  );

  // ---- B5 pdf from-docx（bundled reportlab） ----
  const pdfOut = join(WORKSPACE, 'report.pdf');
  const createPdf = await callDoc({ kind: 'pdf', operation: 'from-docx', args: ['--input', docxOut, '--output', pdfOut] });
  check(
    'B5',
    'pdf/from-docx：%PDF 魔数 + bundled-reportlab 字体证据（converter/verification 逐字段）',
    !createPdf.isError && createPdf.result?.status === 'ok' && isPdf(pdfOut)
      && createPdf.result?.converter === 'juscite-reportlab-bundled'
      && createPdf.result?.verification?.songti_embedded === true
      && createPdf.result?.verification?.font_program_embedded === true
      && createPdf.result?.verification?.external_office_used === false,
    JSON.stringify({ status: createPdf.result?.status, converter: createPdf.result?.converter, verification: createPdf.result?.verification }),
  );

  // ---- B6 非法对/新建拒/legacy 面 ----
  const pptNew = await callDoc({ kind: 'pptx', operation: 'from-markdown', content: '# x', outputPath: join(WORKSPACE, 'x.pptx') });
  const wrongPair = await callDoc({ kind: 'docx', operation: 'from-docx', args: ['--input', 'a.docx'] });
  const legacyOnlyConvert = await callDoc({ kind: 'legacy', operation: 'inspect', args: ['--input', 'a.doc'] });
  const profiles = await callDoc({ kind: 'profile', operation: 'profiles' });
  const reference = await callDoc({ kind: 'reference', operation: 'inspect', args: ['--input', docxOut] });
  check(
    'B6',
    'kind×operation 矩阵：pptx 新建拒 + docx/from-docx 非法对具名 + legacy 仅 convert + profile/profiles 与 reference/inspect 合法对通过',
    pptNew.isError && wrongPair.isError && String(wrongPair.result?.error ?? '').includes('unsupported docx operation')
      && legacyOnlyConvert.isError
      && !profiles.isError && !reference.isError,
    JSON.stringify({ pptNew: pptNew.result?.error, wrongPair: wrongPair.result?.error, legacy: legacyOnlyConvert.result?.error, profiles: profiles.result?.status, reference: reference.result?.status }),
  );

  // ---- B7 content 完整终稿约束五连拒 ----
  const emptyContent = await callDoc({ kind: 'docx', operation: 'from-markdown', content: '   ', outputPath: docxOut });
  const previewContent = await callDoc({ kind: 'docx', operation: 'from-markdown', content: '# 起诉状\n\n[cache hygiene: preview omitted]\n', outputPath: docxOut });
  const contentPlusArgs = await callDoc({ kind: 'docx', operation: 'from-markdown', content: '# x', outputPath: docxOut, args: ['--input', 'a'] });
  const missingOutput = await callDoc({ kind: 'docx', operation: 'from-markdown', content: '# x' });
  const wrongExtension = await callDoc({ kind: 'docx', operation: 'from-markdown', content: '# x', outputPath: join(WORKSPACE, 'x.pdf') });
  check(
    'B7',
    'content 完整终稿约束：空/占位标记/夹 args/缺 outputPath/非 .docx 五连具名拒（isError）',
    emptyContent.isError && previewContent.isError && String(previewContent.result?.error).includes('history/cache-hygiene placeholder') && contentPlusArgs.isError && String(contentPlusArgs.result?.error).includes('args cannot be combined with inline content') && missingOutput.isError && wrongExtension.isError,
    JSON.stringify([emptyContent.result?.error, previewContent.result?.error, contentPlusArgs.result?.error, missingOutput.result?.error, wrongExtension.result?.error].map((e) => String(e ?? '').slice(0, 60))),
  );

  // ---- B8 结构性受限 → JUSCITE_DOCUMENT_UNSUPPORTED + fallback 资格标记 ----
  const filledPath = join(WORKSPACE, 'split-filled.docx');
  const structural = await callDoc({
    kind: 'docx', operation: 'template-fill',
    args: ['--input', join(WORKSPACE, 'split.docx'), '--output', filledPath, '--values', join(WORKSPACE, 'values.json')],
  });
  const officeStatus = await req(rt, '/v1/runtime/office-fallback/status');
  check(
    'B8',
    'template-fill 跨 run 占位符 → status unsupported + marker + detail.keys + fallback_available:true（非 isError；office fallback 资格标记经 turnId 透传回环 runtime mark 真链）',
    !structural.isError && structural.result?.status === 'unsupported'
      && structural.result?.marker === 'JUSCITE_DOCUMENT_UNSUPPORTED'
      && Array.isArray(structural.result?.detail?.keys) && structural.result.detail.keys.length > 0
      && structural.result?.fallback_available === true
      && structural.result?.office_fallback_allowed === undefined
      && officeStatus.json?.eligible === true,
    JSON.stringify({ status: structural.result?.status, marker: structural.result?.marker, keys: structural.result?.detail?.keys, fb: structural.result?.fallback_available, officeEligible: officeStatus.json?.eligible, err: structural.result?.error }),
  );

  // =========================================================================
  // C. request_office_fallback 动态显隐（stdio 执行器臂；资格=B8 真链标记）
  // =========================================================================
  console.log('== C) request_office_fallback (stdio executor arm) ==');
  const toolsAfterStructural = await mcpChild.listTools();
  check(
    'C1',
    '资格动态显隐：结构性受限后 tools/list 广告 request_office_fallback（shouldAdvertise 等价物）',
    toolsAfterStructural.some((tool) => tool.name === 'request_office_fallback'),
    toolsAfterStructural.map((tool) => tool.name).join(','),
  );
  const granted = await mcpChild.callTool('request_office_fallback', {});
  check(
    'C2',
    'request_office_fallback：{granted:true,scope:"turn",reason,operation,note} 逐字段（一次性消费资格并授予本 turn）',
    !granted.isError && granted.parsed?.granted === true && granted.parsed?.scope === 'turn'
      && String(granted.parsed?.reason).includes('run boundaries')
      && granted.parsed?.operation === 'template-fill'
      && typeof granted.parsed?.note === 'string' && granted.parsed.note.includes('this turn'),
    JSON.stringify(granted.parsed),
  );
  const toolsAfterConsume = await mcpChild.listTools();
  const ineligible = await mcpChild.callTool('request_office_fallback', {});
  check(
    'C3',
    '资格消费后再次隐藏（一次性消费）+ 无资格再调 → isError not eligible + note（fail-closed）',
    toolsAfterConsume.every((tool) => tool.name !== 'request_office_fallback')
      && ineligible.isError === true && String(ineligible.parsed?.error).includes('not eligible for this turn')
      && String(ineligible.parsed?.note).includes('never unlock Office MCP'),
    JSON.stringify({ visible: toolsAfterConsume.some((t) => t.name === 'request_office_fallback'), ineligible: ineligible.parsed }),
  );

  // =========================================================================
  // D. request_document_preferences（真 A7 门链路）
  // =========================================================================
  console.log('== D) request_document_preferences (real A7 gate chain) ==');
  let prefPending = null;
  let requested = null;
  let answer = { status: 0 };
  let prefResult = null;
  try {
    prefPending = callPrefs({ documentType: 'complaint', caseSummary: '模拟借贷案情' });
    const frames = await collectSse(rt, threadId, { sinceSeq: 0 }, (fs) => fs.some((f) => f.kind === 'user_input_requested'), 15000);
    requested = (frames ?? []).map((f) => f.data).filter(Boolean).at(-1);
    if (requested) {
      answer = await req(rt, `/v1/user-inputs/${requested.inputId}`, { method: 'POST', body: { answers: [{ id: 'verbosity', label: '详细程度', value: '标准版' }] } });
    }
    prefResult = await prefPending;
  } catch (err) {
    prefResult = { isError: true, result: { error: String(err?.message ?? err) } };
  }
  const questions = requested?.questions ?? [];
  check(
    'D1',
    '7 类问卷真链路：requested 表单（中文 header/question/options）→ user-input-gate 回填 → 工具输出 documentType/label/resolution.answers',
    Boolean(requested) && requested.status === 'pending' && String(requested.prompt).includes('模拟借贷案情')
      && questions.length === 3 && questions.every((q) => hasCjk(q.header) && hasCjk(q.question) && q.id && q.options.length >= 2)
      && questions[0]?.id === 'verbosity' && questions[0]?.header === '详细程度'
      && answer.status === 200
      && !prefResult.isError && prefResult.result?.documentType === 'complaint'
      && prefResult.result?.label === '起诉状/仲裁申请书'
      && prefResult.result?.resolution?.status === 'submitted'
      && prefResult.result?.resolution?.answers?.[0]?.value === '标准版',
    JSON.stringify({ requested: requested ?? null, answer: answer.status, result: prefResult.result }),
  );

  let cancelResult = null;
  let requested2 = null;
  let cancelled = { status: 0 };
  try {
    const cancelPending = callPrefs({ documentType: 'judgment' });
    const frames2 = await collectSse(rt, threadId, { sinceSeq: 0 }, (fs) => fs.some((f) => f.kind === 'user_input_requested' && f.data?.inputId !== requested?.inputId), 15000);
    requested2 = (frames2 ?? []).map((f) => f.data).filter((e) => e.inputId !== requested?.inputId).at(-1);
    if (requested2) {
      cancelled = await req(rt, `/v1/user-inputs/${requested2.inputId}`, { method: 'POST', body: { cancelled: true } });
    }
    cancelResult = await cancelPending;
  } catch (err) {
    cancelResult = { isError: true, result: { error: String(err?.message ?? err) } };
  }
  check(
    'D2',
    '取消路径：cancelled → 200 → 工具输出 isError（resolution.status=cancelled，对话不挂起）',
    Boolean(requested2) && cancelled.status === 200
      && cancelResult.isError === true && cancelResult.result?.documentType === 'judgment'
      && cancelResult.result?.label === '判决书/裁定书'
      && cancelResult.result?.resolution?.status === 'cancelled',
    JSON.stringify({ requested: requested2 ?? null, result: cancelResult.result }),
  );

  // ---- D3 目录纯函数（import 插件 tools.js 副本：探针侧 node_modules junction
  //      到 runtime/dsh-shims 解析 @deepseek-ai/dsh-tools——池挂载期 staging
  //      同款 shim 语义；副本内容=源件字节，导入定位差异具名） ----
  const { dshShimsRoot } = await imp('host/dsh/host.js');
  const nm = join(TMP, 'nm', 'node_modules', '@deepseek-ai');
  mkdirSync(nm, { recursive: true });
  const shimRoot = (() => { try { return dshShimsRoot(); } catch (e) { console.error('[b3-doc] dshShimsRoot fail:', String(e?.message ?? e).slice(0, 120)); return join(REPO_ROOT, 'runtime', 'dsh-shims'); } })();
  const linkShim = (shim) => {
    const target = join(nm, shim);
    try { symlinkSync(join(shimRoot, '@deepseek-ai', shim), target, 'junction'); } catch (e) { console.error('[b3-doc] junction fail:', shim, String(e?.message ?? e).slice(0, 120)); }
  };
  linkShim('dsh-tools');
  const toolsCopy = join(TMP, 'nm', 'tools-copy.js');
  writeFileSync(toolsCopy, readFileSync(DOCS_PLUGIN_TOOLS, 'utf8'), 'utf8');
  const prefsMod = await import(pathToFileURL(toolsCopy).href);
  const allTypes = ['complaint', 'answer', 'agency_opinion', 'legal_opinion', 'lawyer_letter', 'contract', 'judgment', 'unknown'];
  const catalogOk = allTypes.every((type) => {
    const list = prefsMod.documentPreferenceQuestions(type);
    return list.length >= 3 && list.length <= 4
      && list.every((q) => hasCjk(q.header) && hasCjk(q.question) && q.id && q.options.length >= 2 && q.options.every((o) => hasCjk(o.label)));
  });
  check(
    'D3',
    '7 类中文问卷目录逐类在位（每类 3-4 问，header/question/options 全中文）+ 中文别名归一（答辩状→answer、律师函→lawyer_letter、未知→unknown）',
    catalogOk
      && prefsMod.normalizeDocumentPreferenceType('答辩状') === 'answer'
      && prefsMod.normalizeDocumentPreferenceType('律师函') === 'lawyer_letter'
      && prefsMod.normalizeDocumentPreferenceType('不认识的文书') === 'unknown'
      && prefsMod.normalizeDocumentPreferenceType('起诉') === 'complaint',
    JSON.stringify(allTypes.map((type) => [type, prefsMod.documentPreferenceQuestions(type).length])),
  );

  // =========================================================================
  // E. resolve_legal_document_template（插件面）
  // =========================================================================
  console.log('== E) resolve_legal_document_template ==');
  const resolveHit = await callResolve({ documentType: 'complaint', query: '民间借贷 纠纷' });
  const resolveAnswer = await callResolve({ documentType: 'answer', query: '物业服务合同纠纷' });
  const resolveAlias = await callResolve({ documentType: 'complaint', query: '交通事故' });
  const resolveMiss = await callResolve({ documentType: 'complaint', query: '外星人纠纷' });
  const resolveBadType = await callResolve({ documentType: '裁定', query: '民间借贷纠纷' });
  check(
    'E1',
    'complaint×民间借贷纠纷命中：priority=embedded-after-user-template + template{id,name,cause,documentType,content} + instruction（content 含模板项目）',
    !resolveHit.isError && resolveHit.result?.matched === true
      && resolveHit.result?.priority === 'embedded-after-user-template'
      && resolveHit.result?.template?.cause === '民间借贷纠纷'
      && resolveHit.result?.template?.id === 'embedded-complaint-民间借贷纠纷'
      && resolveHit.result?.template?.name === '民事起诉状（民间借贷纠纷）'
      && resolveHit.result?.template?.documentType === 'complaint'
      && String(resolveHit.result?.template?.content).includes('诉讼请求和依据')
      && String(resolveHit.result?.template?.content).includes('本金')
      && typeof resolveHit.result?.instruction === 'string' && resolveHit.result.instruction.length > 0,
    JSON.stringify({ matched: resolveHit.result?.matched, cause: resolveHit.result?.template?.cause }),
  );
  check(
    'E2',
    'answer×物业服务合同纠纷命中（答辩体：答辩事项和依据 + 对物业费有无异议）',
    !resolveAnswer.isError && resolveAnswer.result?.template?.cause === '物业服务合同纠纷'
      && resolveAnswer.result?.template?.documentType === 'answer'
      && String(resolveAnswer.result?.template?.content).includes('答辩事项和依据')
      && String(resolveAnswer.result?.template?.content).includes('对物业费有无异议'),
    JSON.stringify({ cause: resolveAnswer.result?.template?.cause, type: resolveAnswer.result?.template?.documentType }),
  );
  check(
    'E3',
    '别名匹配：query「交通事故」（非全名）命中机动车交通事故责任纠纷',
    !resolveAlias.isError && resolveAlias.result?.template?.cause === '机动车交通事故责任纠纷',
    JSON.stringify({ cause: resolveAlias.result?.template?.cause }),
  );
  check(
    'E4',
    '未命中 → matched:false + reason + supportedCauses（11 案由全量）',
    !resolveMiss.isError && resolveMiss.result?.matched === false
      && String(resolveMiss.result?.reason).length > 0
      && Array.isArray(resolveMiss.result?.supportedCauses) && resolveMiss.result.supportedCauses.length === 11,
    JSON.stringify(resolveMiss.result?.supportedCauses),
  );
  check(
    'E5',
    '非法 documentType → isError + {matched:false, reason}',
    resolveBadType.isError === true && resolveBadType.result?.matched === false && String(resolveBadType.result?.reason).includes('documentType'),
    JSON.stringify(resolveBadType.result),
  );
} finally {
  mcpChild.close();
  cleanupRt(rt);
  for (const entry of spawned) {
    if (entry && !entry.child && entry.dataDir) {
      try { rmSync(entry.dataDir, { recursive: true, force: true }); } catch { /* wal lock; disposable */ }
    }
  }
}

process.exit(finish('probe-b3-tools-doc'));
