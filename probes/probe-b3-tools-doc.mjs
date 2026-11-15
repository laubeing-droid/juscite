#!/usr/bin/env node
/**
 * probe-b3-tools-doc - B3-3 文书四工具固化守卫（2026-11-15）。
 *
 * 守卫面（工单「文书四工具」①-⑥；验收底册
 * .tmp-bughunt/audit/named-caliber-1.md §B1 逐工具形状表 + 『全量目标深度』）：
 *   A. 静态语义：四名具名放行（裸名/自家 juscite-gui_ 前缀）+ delegate
 *      restrictedTools 同步；policy 面（四工具均 auto：on-request 不挂审批门，
 *      untrusted 仍挂）。
 *   B. 真实 runtime HTTP 面 + 真实 tools/mcp-server.js stdio 子进程 + 真实
 *      bundled Office Python runtime，逐字段断言 document_skill_execute：
 *        - kind×operation 合法对矩阵与非法对具名报错（docx inspect/normalize/
 *          replace/from-markdown/template-fill、pdf from-docx、xlsx from-json/
 *          inspect、pptx 新建不支持、legacy 仅 convert）；
 *        - content 完整终稿约束（空/预览占位/夹 args/缺 outputPath/非 .docx 全拒）；
 *        - 本地 Skill 产 Word（from-markdown→inspect）、Excel（from-json→
 *          inspect）、PDF（from-docx，bundled-reportlab 字体证据）；
 *        - 结构性受限（模板占位符跨 run）→ JUSCITE_DOCUMENT_UNSUPPORTED +
 *          detail.keys + fallback_available true（非 isError）。
 *   C. request_office_fallback：资格未立时 tools/list 不广告 + 调用 isError
 *      ineligible；结构性受限后 tools/list 动态广告 → 调用返回
 *      {granted:true,scope:'turn',reason,operation,note} → 资格消费后再次隐藏
 *      （shouldAdvertise 动态显隐）。
 *   D. request_document_preferences：7 类中文问卷目录逐类断言（header/id/
 *      question/options 中文，3-4 问）+ 真 MCP → user-input-gate
 *      user_input_requested 表单 → POST 回填 → 工具输出
 *      {documentType,label,resolution{status,answers}}；cancelled → isError。
 *   E. resolve_legal_document_template：complaint|answer×案由命中（模板
 *      id/name/cause/documentType/content/priority/instruction）、别名匹配、
 *      未命中 supportedCauses（11 案由全量）、非法 documentType isError。
 *   F. policy 字段接 B2 审批门：untrusted 策略下 resolve 工具挂起
 *      approval_requested → allow 执行 / deny 不执行 isError。
 *
 * 回归守卫语义（缺陷已不在）：四工具若回退为缺失/501/stub/静态广告/跳过
 * 用户输入门/不产真实 docx/xlsx/pdf，本探针即 FAIL。
 *
 * 运行：node probes/probe-b3-tools-doc.mjs（端口冲突等 3 秒重试一次）
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, sleep, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const MCP_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');
const BUNDLED_PY =
  process.platform === 'win32'
    ? join(REPO_ROOT, 'packaging', 'out', 'app-dir', 'resources', 'office-runtime', 'python', 'python.exe')
    : join(REPO_ROOT, 'packaging', 'out', 'app-dir', 'resources', 'office-runtime', 'python', 'bin', 'python3');
const DOC_TOOLS = [
  'document_skill_execute',
  'request_document_preferences',
  'resolve_legal_document_template',
  'request_office_fallback',
];
const TMP = mkdtempSync(join(tmpdir(), 'juscite-b3-doc-probe-'));
const WORKSPACE = join(TMP, 'workspace');
mkdirSync(WORKSPACE, { recursive: true });
const started = [];

process.on('exit', () => {
  for (const child of started) {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* disposable */ }
});

if (!existsSync(MCP_ENTRY)) {
  check('PRE-0', 'mcp-server.js built（npm run build / tsc）', false, MCP_ENTRY);
  process.exit(finish('probe-b3-tools-doc'));
}
if (!existsSync(BUNDLED_PY)) {
  check('PRE-0', '真实 bundled Office Python runtime 就位（document_skill_execute 的执行载体）', false, BUNDLED_PY);
  process.exit(finish('probe-b3-tools-doc'));
}
check('PRE-0', '真实 bundled Office Python runtime 就位（document_skill_execute 的执行载体）', true, BUNDLED_PY);

// ===========================================================================
// A. static semantics: allow-list names + policy face + delegate restriction
// ===========================================================================
{
  const allow = await imp('server/tool-allowlist.js');
  check(
    'A1',
    '四名同步进具名放行表（裸名 + juscite-gui_ 前缀名均放行）',
    DOC_TOOLS.every((n) => allow.isAllowedToolId(n) === true && allow.isAllowedToolId(`juscite-gui_${n}`) === true),
    DOC_TOOLS.filter((n) => !(allow.isAllowedToolId(n) && allow.isAllowedToolId(`juscite-gui_${n}`))).join(',') || '4/4',
  );
  check(
    'A2',
    'policy 面：四工具 auto——on-request/suggest 不挂门，untrusted 全挂门',
    DOC_TOOLS.every((n) => allow.toolPolicyFace(n, 'on-request') === 'whitelist-fallback' && allow.toolPolicyFace(n, 'suggest') === 'whitelist-fallback')
      && DOC_TOOLS.every((n) => allow.toolPolicyFace(n, 'untrusted') === 'approval-gate'),
    JSON.stringify(Object.fromEntries(DOC_TOOLS.map((n) => [n, [allow.toolPolicyFace(n, 'on-request'), allow.toolPolicyFace(n, 'untrusted')]]))),
  );
  check(
    'A3',
    '既有面不回退：install_skill on-request 仍 approval-gate，user_input 仍 gui-gate',
    allow.toolPolicyFace('install_skill', 'on-request') === 'approval-gate'
      && allow.toolPolicyFace('juscite-gui_user_input', 'on-request') === 'gui-gate',
    '',
  );

  const { makeRig } = await import('./rig.mjs');
  const rig = await makeRig();
  try {
    rig.client.toolIds = async () => [...DOC_TOOLS.map((n) => `juscite-gui_${n}`), 'bash', 'webfetch'];
    rig.turns.startTurn(rig.thread.id, { prompt: 'b3 doc whitelist' });
    await sleep(250);
    const tools = rig.calls.promptAsync[0]?.tools ?? {};
    check(
      'A4',
      'delegate 每请求 restrictedTools：四文书工具放行、内置照拒（逐 id 无漏网）',
      DOC_TOOLS.every((n) => tools[`juscite-gui_${n}`] === true) && tools.bash === false && tools.webfetch === false,
      JSON.stringify(tools),
    );
  } finally {
    rig.done();
  }
}

// ===========================================================================
// helpers: real runtime HTTP face + real MCP stdio client + fixtures
// ===========================================================================
async function listenWithRetry(server, port, label) {
  const attempt = () =>
    new Promise((resolve, reject) => {
      const onError = (err) => {
        server.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    });
  try {
    await attempt();
  } catch (err) {
    if (err?.code !== 'EADDRINUSE') throw err;
    process.stderr.write(`[probe-b3-tools-doc] port ${port} busy (${label}), retry in 3s\n`);
    await sleep(3000);
    await attempt();
  }
  return port;
}

async function makeFace(port, approvalPolicy, label) {
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
  const { ApprovalGate } = await imp('server/approval-gate.js');
  const { GuiToolContext } = await imp('server/gui-tools.js');
  const { UserInputGate } = await imp('server/user-input-gate.js');
  const { OfficeFallbackRegistry } = await imp('server/office-fallback.js');
  const { createHttpServer } = await imp('server/http-server.js');

  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b3-doc-rt-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const gate = new ApprovalGate(store, bus, { timeoutMs: 10000 });
  const uigate = new UserInputGate();
  const guiTools = new GuiToolContext();
  let handler = null;
  let promptNo = 0;
  let partSeq = 0;
  const fakeClient = {
    ensurePump: async () => {},
    onEvent: (h) => {
      handler = h;
      return () => {
        handler = null;
      };
    },
    sessionCreate: async () => 'ses_b3_doc',
    sessionPromptAsync: async () => {},
    sessionAbort: async () => {},
    sessionPermissionReply: async () => {},
    toolIds: async () => [...DOC_TOOLS.map((n) => `juscite-gui_${n}`), 'bash'],
    health: async () => ({ healthy: true }),
    providers: async () => ({}),
  };
  const sidecar = {
    ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
    getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
  };
  const delegate = new OpenCodeDelegate(sidecar, fakeClient, { guiTools, approvalGate: gate, userInputGate: uigate }, store);
  const turns = new TurnManager(store, bus, delegate, approvalPolicy, uigate);
  const server = createHttpServer({
    config: { host: '127.0.0.1', port, dataDir, insecure: true, token: '', approvalPolicy, startedAt: new Date() },
    store,
    bus,
    turns,
    servedModel: 'glm-5.3-flash',
    guiTools,
    gate,
    userInputGate: uigate,
    officeFallback: new OfficeFallbackRegistry(),
  });
  await listenWithRetry(server, port, label);

  return {
    base: `http://127.0.0.1:${port}`,
    store,
    bus,
    turns,
    gate,
    uigate,
    guiTools,
    async startTurn() {
      const threadId = `thread_b3_doc_${label}_${++promptNo}`;
      store.createThread({ id: threadId, title: `b3 doc ${label}`, status: 'idle', mode: 'agent', workspace: WORKSPACE });
      const turn = turns.startTurn(threadId, { prompt: 'b3 doc probe' });
      await sleep(250);
      return { threadId, turn };
    },
    /** Live kernel order: tool part sighting, THEN the MCP call. */
    pushToolPart(tool) {
      handler?.({
        type: 'message.part.updated',
        properties: {
          sessionID: 'ses_b3_doc',
          part: { id: `part_${label}_${++partSeq}`, type: 'tool', tool: `juscite-gui_${tool}`, state: { status: 'running', input: {} } },
        },
      });
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
      try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* wal lock; disposable */ }
    },
  };
}

function spawnMcp(face, extraEnv = {}) {
  const child = spawn(process.execPath, [MCP_ENTRY], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      JUSCITE_RUNTIME_URL: face.base,
      JUSCITE_RUNTIME_TOKEN: '',
      JUSCITE_APPROVAL_TIMEOUT_MS: '10000',
      ...extraEnv,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  started.push(child);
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
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined && pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      } catch {
        /* skip non-protocol noise */
      }
    }
  });
  const rpc = (method, params) =>
    new Promise((resolve) => {
      const id = nextId++;
      pending.set(id, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  const notify = (method, params) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  return {
    child,
    stderr: () => stderr,
    rpc,
    notify,
    async init() {
      const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe-b3-doc', version: '0' } });
      notify('notifications/initialized', {});
      return init;
    },
    async listTools() {
      const res = await rpc('tools/list', {});
      return res.result?.tools ?? [];
    },
    async callTool(name, args) {
      const res = await rpc('tools/call', { name, arguments: args });
      const text = res.result?.content?.[0]?.text;
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        /* truncated or non-JSON output - keep raw */
      }
      return { isError: res.result?.isError === true, parsed, raw: text, rpcError: res.error };
    },
  };
}

async function waitEvent(face, threadId, kind, predicate = () => true, ms = 8000) {
  const t0 = Date.now();
  for (;;) {
    const ev = face.store.eventsSince(threadId, 0).filter((e) => e.kind === kind).filter(predicate).at(-1);
    if (ev) return ev;
    if (Date.now() - t0 > ms) return undefined;
    await sleep(100);
  }
}

async function postJson(face, path, body) {
  const res = await fetch(`${face.base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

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

const isPdf = (path) => {
  try {
    return readFileSync(path).subarray(0, 5).toString('latin1') === '%PDF-';
  } catch {
    return false;
  }
};
const hasCjk = (value) => /[\u4e00-\u9fff]/.test(String(value ?? ''));

// ===========================================================================
// B. document_skill_execute through the real MCP server + bundled runtime
// ===========================================================================
makeFixtures();
const faceAuto = await makeFace(18990, 'auto', 'auto');
const mcpReal = spawnMcp(faceAuto);
const autoTurn = await faceAuto.startTurn();
let officeVisibleAfterStructural = false;
try {
  await mcpReal.init();
  const tools = await mcpReal.listTools();
  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
  check(
    'B0',
    'tools/list 三文书工具在册 + request_office_fallback 初始不广告（动态显隐）；输入 schema 对齐原版',
    Boolean(byName.document_skill_execute) && Boolean(byName.request_document_preferences) && Boolean(byName.resolve_legal_document_template)
      && byName.request_office_fallback === undefined
      && JSON.stringify(byName.document_skill_execute?.inputSchema?.required) === JSON.stringify(['kind', 'operation'])
      && JSON.stringify(byName.document_skill_execute?.inputSchema?.properties?.kind?.enum) === JSON.stringify(['docx', 'pdf', 'xlsx', 'pptx', 'reference', 'profile', 'legacy'])
      && JSON.stringify(byName.request_document_preferences?.inputSchema?.required) === JSON.stringify(['documentType'])
      && JSON.stringify(byName.resolve_legal_document_template?.inputSchema?.required) === JSON.stringify(['documentType', 'query']),
    `tools=${tools.map((tool) => tool.name).join(',')}`,
  );

  const { threadId } = autoTurn;
  // ---- B1 docx/from-markdown: complete Markdown -> real .docx ----
  faceAuto.pushToolPart('document_skill_execute');
  const createDocx = await mcpReal.callTool('document_skill_execute', {
    kind: 'docx',
    operation: 'from-markdown',
    content: '# 民事起诉状\n\n原告：张三。\n\n被告：李四。\n\n诉讼请求：判令被告归还借款本金 10000 元。\n',
    outputPath: 'report.docx',
    profile: 'legal-default',
  });
  check(
    'B1',
    'docx/from-markdown：content 完整终稿 → status ok + 真实 .docx 落盘（output/blocks/summary/audit 逐字段）',
    !createDocx.isError && createDocx.parsed?.status === 'ok' && createDocx.parsed?.kind === 'docx'
      && createDocx.parsed?.operation === 'from-markdown'
      && createDocx.parsed?.output === join(WORKSPACE, 'report.docx')
      && existsSync(join(WORKSPACE, 'report.docx'))
      && createDocx.parsed?.blocks >= 3
      && typeof createDocx.parsed?.summary?.paragraphs === 'number' && createDocx.parsed.summary.paragraphs > 0
      && createDocx.parsed?.profile === 'legal-default'
      && createDocx.parsed?.office_fallback_allowed === false,
    JSON.stringify({ status: createDocx.parsed?.status, output: createDocx.parsed?.output, blocks: createDocx.parsed?.blocks, err: createDocx.rpcError }),
  );

  // ---- B2 docx/inspect via relative workspace path ----
  faceAuto.pushToolPart('document_skill_execute');
  const inspectDocx = await mcpReal.callTool('document_skill_execute', {
    kind: 'docx',
    operation: 'inspect',
    args: ['--input', 'report.docx'],
  });
  check(
    'B2',
    'docx/inspect：args 相对线程 workspace 解析 → summary.file/nonempty_paragraphs/features 逐字段',
    !inspectDocx.isError && inspectDocx.parsed?.status === 'ok'
      && inspectDocx.parsed?.summary?.file === join(WORKSPACE, 'report.docx')
      && inspectDocx.parsed?.summary?.nonempty_paragraphs >= 3
      && inspectDocx.parsed?.summary?.features?.tracked_changes === false,
    JSON.stringify({ summary: inspectDocx.parsed?.summary ?? null, err: inspectDocx.parsed?.error }),
  );

  // ---- B3 docx/replace on a single-run document ----
  faceAuto.pushToolPart('document_skill_execute');
  const replaceDocx = await mcpReal.callTool('document_skill_execute', {
    kind: 'docx',
    operation: 'replace',
    args: ['--input', 'single.docx', '--output', 'replaced.docx', '--old', 'ORIGINAL', '--new', 'REPLACED'],
  });
  check(
    'B3',
    'docx/replace：--input/--output/--old/--new 四参 → replacements 计数 + 产物落盘',
    !replaceDocx.isError && replaceDocx.parsed?.status === 'ok'
      && replaceDocx.parsed?.operation === 'replace' && replaceDocx.parsed?.replacements === 1
      && existsSync(join(WORKSPACE, 'replaced.docx')),
    JSON.stringify(replaceDocx.parsed),
  );

  // ---- B4 xlsx/from-json + inspect ----
  faceAuto.pushToolPart('document_skill_execute');
  const createXlsx = await mcpReal.callTool('document_skill_execute', {
    kind: 'xlsx',
    operation: 'from-json',
    args: ['--spec', 'sheet.json', '--output', 'evidence.xlsx'],
  });
  faceAuto.pushToolPart('document_skill_execute');
  const inspectXlsx = await mcpReal.callTool('document_skill_execute', {
    kind: 'xlsx',
    operation: 'inspect',
    args: ['--input', 'evidence.xlsx', '--preview'],
  });
  check(
    'B4',
    'xlsx/from-json → 真实 .xlsx（sheet_count/written_cells）+ xlsx/inspect 读回 sheet 预览',
    !createXlsx.isError && createXlsx.parsed?.status === 'ok' && createXlsx.parsed?.sheet_count === 1
      && createXlsx.parsed?.written_cells === 6 && existsSync(join(WORKSPACE, 'evidence.xlsx'))
      && !inspectXlsx.isError && inspectXlsx.parsed?.status === 'ok'
      && inspectXlsx.parsed?.sheets?.[0]?.name === '证据目录'
      && inspectXlsx.parsed?.sheets?.[0]?.rows === 3,
    JSON.stringify({ create: createXlsx.parsed, inspect: inspectXlsx.parsed?.sheets?.[0] ?? null }),
  );

  // ---- B5 pdf/from-docx: bundled reportlab + font verification evidence ----
  faceAuto.pushToolPart('document_skill_execute');
  const createPdf = await mcpReal.callTool('document_skill_execute', {
    kind: 'pdf',
    operation: 'from-docx',
    args: ['--input', 'report.docx', '--output', 'report.pdf'],
  });
  check(
    'B5',
    'pdf/from-docx：bundled-reportlab 转换 + 字体程序内嵌证据（songti_embedded/font_program_embedded/external_office_used=false）',
    !createPdf.isError && createPdf.parsed?.status === 'ok'
      && createPdf.parsed?.converter === 'juscite-reportlab-bundled'
      && createPdf.parsed?.verification?.songti_embedded === true
      && createPdf.parsed?.verification?.font_program_embedded === true
      && createPdf.parsed?.verification?.external_office_used === false
      && isPdf(join(WORKSPACE, 'report.pdf')),
    JSON.stringify({ converter: createPdf.parsed?.converter, verification: createPdf.parsed?.verification, err: createPdf.parsed?.error }),
  );

  // ---- B6 profile/profiles + reference/inspect (remaining supported kinds) ----
  faceAuto.pushToolPart('document_skill_execute');
  const profiles = await mcpReal.callTool('document_skill_execute', { kind: 'profile', operation: 'profiles' });
  faceAuto.pushToolPart('document_skill_execute');
  const reference = await mcpReal.callTool('document_skill_execute', {
    kind: 'reference',
    operation: 'inspect',
    args: ['--input', 'report.docx'],
  });
  check(
    'B6',
    'profile/profiles 输出格式档案表（原版档案含 case-notes 等）+ reference/inspect 读回参考文档 profile',
    !profiles.isError && profiles.parsed?.status === 'ok' && profiles.parsed?.operation === 'profiles'
      && profiles.parsed?.profiles && Object.keys(profiles.parsed.profiles).length >= 3
      && Boolean(profiles.parsed.profiles['case-notes'])
      && !reference.isError && reference.parsed?.status === 'ok'
      && reference.parsed?.profile?.source === join(WORKSPACE, 'report.docx')
      && reference.parsed?.profile?.body?.font?.east_asia === '宋体'
      && typeof reference.parsed?.profile?.page?.width_cm === 'number',
    JSON.stringify({ profiles: Object.keys(profiles.parsed?.profiles ?? {}), ref: reference.parsed?.profile?.source ?? null }),
  );

  // ---- B7 matrix refusals: PPT creation, kind/op mismatch, legacy ----
  const pptNew = await mcpReal.callTool('document_skill_execute', {
    kind: 'pptx',
    operation: 'from-markdown',
    content: '# 新建 PPT\n',
    outputPath: 'deck.pptx',
  });
  const pptInline = await mcpReal.callTool('document_skill_execute', {
    kind: 'pptx',
    operation: 'replace',
    content: '# 新建 PPT\n',
    outputPath: 'deck.pptx',
  });
  const wrongPair = await mcpReal.callTool('document_skill_execute', { kind: 'docx', operation: 'from-docx', args: ['--input', 'a.docx'] });
  const legacyOnlyConvert = await mcpReal.callTool('document_skill_execute', { kind: 'legacy', operation: 'inspect' });
  check(
    'B7',
    'kind×operation 矩阵：pptx 新建如实报错（仅 inspect/replace，明确 open-kimi-ppt 出口）/ docx 无 from-docx / legacy 仅 convert',
    pptNew.isError === true && String(pptNew.parsed?.error).includes('unsupported pptx operation: from-markdown')
      && String(pptNew.parsed?.error).includes('supported operations: inspect, replace')
      && pptInline.isError === true && String(pptInline.parsed?.error).includes('inline content is supported only for docx/from-markdown')
      && String(pptInline.parsed?.error).includes('open-kimi-ppt')
      && wrongPair.isError === true && String(wrongPair.parsed?.error).includes('supported operations: inspect, normalize, page, replace, from-markdown, template-fill')
      && legacyOnlyConvert.isError === true && String(legacyOnlyConvert.parsed?.error).includes('supported operations: convert'),
    JSON.stringify({ ppt: pptNew.parsed, pptInline: pptInline.parsed, pair: wrongPair.parsed, legacy: legacyOnlyConvert.parsed }),
  );

  // ---- B7 content completeness guard ----
  const emptyContent = await mcpReal.callTool('document_skill_execute', {
    kind: 'docx',
    operation: 'from-markdown',
    content: '   ',
    outputPath: 'empty.docx',
  });
  const previewContent = await mcpReal.callTool('document_skill_execute', {
    kind: 'docx',
    operation: 'from-markdown',
    content: '# 起诉状\n\n[cache hygiene: preview omitted]\n',
    outputPath: 'preview.docx',
  });
  const contentPlusArgs = await mcpReal.callTool('document_skill_execute', {
    kind: 'docx',
    operation: 'from-markdown',
    content: '# 起诉状\n',
    outputPath: 'both.docx',
    args: ['--input', 'x.md'],
  });
  const missingOutput = await mcpReal.callTool('document_skill_execute', {
    kind: 'docx',
    operation: 'from-markdown',
    content: '# 起诉状\n',
  });
  const wrongExtension = await mcpReal.callTool('document_skill_execute', {
    kind: 'docx',
    operation: 'from-markdown',
    content: '# 起诉状\n',
    outputPath: 'report.pdf',
  });
  check(
    'B8',
    'content 完整终稿约束：空内容/预览占位/夹 args/缺 outputPath/非 .docx 全部 isError 具名拒绝',
    emptyContent.isError === true && String(emptyContent.parsed?.error).includes('content must not be empty')
      && previewContent.isError === true && String(previewContent.parsed?.error).includes('history/cache-hygiene placeholder')
      && contentPlusArgs.isError === true && String(contentPlusArgs.parsed?.error).includes('args cannot be combined with inline content')
      && missingOutput.isError === true && String(missingOutput.parsed?.error).includes('outputPath is required')
      && wrongExtension.isError === true && String(wrongExtension.parsed?.error).includes('outputPath must be a bounded .docx path'),
    JSON.stringify({ empty: emptyContent.parsed, preview: previewContent.parsed, both: contentPlusArgs.parsed, missing: missingOutput.parsed, ext: wrongExtension.parsed }),
  );

  // ---- B8 structural limitation -> unsupported marker + fallback eligibility ----
  faceAuto.pushToolPart('document_skill_execute');
  const structural = await mcpReal.callTool('document_skill_execute', {
    kind: 'docx',
    operation: 'template-fill',
    args: ['--input', 'split.docx', '--output', 'filled.docx', '--values', 'values.json'],
  });
  check(
    'B9',
    '结构性受限如实上报：template-fill 占位符跨 run → status unsupported + JUSCITE_DOCUMENT_UNSUPPORTED + detail.keys + fallback_available（非 isError，非降级吞错）',
    !structural.isError && structural.parsed?.status === 'unsupported'
      && structural.parsed?.marker === 'JUSCITE_DOCUMENT_UNSUPPORTED'
      && structural.parsed?.operation === 'template-fill'
      && Array.isArray(structural.parsed?.detail?.keys) && structural.parsed.detail.keys.includes('name')
      && structural.parsed?.fallback_available === true
      && structural.parsed?.fallback === undefined && structural.parsed?.fallback_ticket === undefined,
    JSON.stringify({ status: structural.parsed?.status, marker: structural.parsed?.marker, detail: structural.parsed?.detail, err: structural.parsed?.error }),
  );

  // ---- B10 docx normalize/page (matrix coverage) ----
  faceAuto.pushToolPart('document_skill_execute');
  const normalized = await mcpReal.callTool('document_skill_execute', {
    kind: 'docx',
    operation: 'normalize',
    args: ['--input', 'report.docx', '--output', 'normalized.docx', '--profile', 'legal-default'],
  });
  faceAuto.pushToolPart('document_skill_execute');
  const paged = await mcpReal.callTool('document_skill_execute', {
    kind: 'docx',
    operation: 'page',
    args: ['--input', 'normalized.docx', '--output', 'paged.docx', '--profile', 'legal-default'],
  });
  check(
    'B10',
    'docx/normalize → 格式审计（profile/scopes/changes/audit）+ docx/page → 物理页面参数（page/sections）',
    !normalized.isError && normalized.parsed?.status === 'ok'
      && normalized.parsed?.operation === 'normalize' && normalized.parsed?.profile === 'legal-default'
      && Array.isArray(normalized.parsed?.scopes) && normalized.parsed.scopes.length > 0
      && typeof normalized.parsed?.audit?.checked_body_paragraphs === 'number'
      && existsSync(join(WORKSPACE, 'normalized.docx'))
      && !paged.isError && paged.parsed?.status === 'ok'
      && paged.parsed?.operation === 'page' && paged.parsed?.sections === 1
      && typeof paged.parsed?.page?.top_cm === 'number'
      && existsSync(join(WORKSPACE, 'paged.docx')),
    JSON.stringify({ normalize: normalized.parsed, page: paged.parsed }),
  );

  // ---- B11 xlsx/replace + pptx inspect/replace (matrix coverage) ----
  faceAuto.pushToolPart('document_skill_execute');
  const xlsxReplace = await mcpReal.callTool('document_skill_execute', {
    kind: 'xlsx',
    operation: 'replace',
    args: ['--input', 'evidence.xlsx', '--output', 'evidence-replaced.xlsx', '--find', '合同', '--replace', '劳动合同'],
  });
  faceAuto.pushToolPart('document_skill_execute');
  const pptxInspect = await mcpReal.callTool('document_skill_execute', {
    kind: 'pptx',
    operation: 'inspect',
    args: ['--input', 'deck.pptx'],
  });
  faceAuto.pushToolPart('document_skill_execute');
  const pptxReplace = await mcpReal.callTool('document_skill_execute', {
    kind: 'pptx',
    operation: 'replace',
    args: ['--input', 'deck.pptx', '--output', 'deck-replaced.pptx', '--old', 'DECKTEXT', '--new', 'NEWTEXT'],
  });
  check(
    'B11',
    'xlsx/replace → replaced_cells + pptx/inspect → slides/slide_sample + pptx/replace → replacements（既有 PPT 可改，新建仍拒）',
    !xlsxReplace.isError && xlsxReplace.parsed?.status === 'ok' && xlsxReplace.parsed?.replaced_cells === 1
      && !pptxInspect.isError && pptxInspect.parsed?.status === 'ok'
      && pptxInspect.parsed?.summary?.slides === 1
      && String(pptxInspect.parsed?.summary?.slide_sample?.[0]?.text).includes('DECKTEXT')
      && !pptxReplace.isError && pptxReplace.parsed?.status === 'ok'
      && pptxReplace.parsed?.replacements === 1
      && existsSync(join(WORKSPACE, 'deck-replaced.pptx')),
    JSON.stringify({ xlsx: xlsxReplace.parsed, pptxInspect: pptxInspect.parsed?.summary ?? null, pptxReplace: pptxReplace.parsed }),
  );

  // =========================================================================
  // C. request_office_fallback dynamic visibility + scope:'turn'
  // =========================================================================
  const toolsAfterStructural = await mcpReal.listTools();
  officeVisibleAfterStructural = toolsAfterStructural.some((tool) => tool.name === 'request_office_fallback');
  check(
    'C1',
    '资格动态显隐：结构性受限后 tools/list 广告 request_office_fallback（shouldAdvertise 等价物）',
    officeVisibleAfterStructural,
    toolsAfterStructural.map((tool) => tool.name).join(','),
  );

  faceAuto.pushToolPart('request_office_fallback');
  const granted = await mcpReal.callTool('request_office_fallback', {});
  check(
    'C2',
    'request_office_fallback：{granted:true,scope:"turn",reason,operation,note} 逐字段（消费资格并授予本 turn）',
    !granted.isError && granted.parsed?.granted === true && granted.parsed?.scope === 'turn'
      && String(granted.parsed?.reason).includes('run boundaries')
      && granted.parsed?.operation === 'template-fill'
      && typeof granted.parsed?.note === 'string' && granted.parsed.note.includes('this turn'),
    JSON.stringify(granted.parsed),
  );
  const toolsAfterConsume = await mcpReal.listTools();
  check(
    'C3',
    '资格消费后再次隐藏（一次性消费；模型自造文件不能解锁）',
    toolsAfterConsume.every((tool) => tool.name !== 'request_office_fallback'),
    toolsAfterConsume.map((tool) => tool.name).join(','),
  );
  faceAuto.pushToolPart('request_office_fallback');
  const ineligible = await mcpReal.callTool('request_office_fallback', {});
  check(
    'C4',
    '无资格调用 → isError "not eligible" + note（fail-closed，不授予）',
    ineligible.isError === true && String(ineligible.parsed?.error).includes('not eligible for this turn')
      && String(ineligible.parsed?.note).includes('never unlock Office MCP'),
    JSON.stringify(ineligible.parsed),
  );

  // =========================================================================
  // D. request_document_preferences: 7-type catalogue + real user-input gate
  // =========================================================================
  faceAuto.pushToolPart('request_document_preferences');
  const prefPending = mcpReal.callTool('request_document_preferences', { documentType: 'complaint', caseSummary: '模拟借贷案情' });
  const requested = await waitEvent(faceAuto, threadId, 'user_input_requested');
  const questions = requested?.questions ?? [];
  const answer = requested
    ? await postJson(faceAuto, `/v1/user-inputs/${requested.inputId}`, {
        answers: [{ id: 'verbosity', label: '详细程度', value: '标准版' }],
      })
    : { status: 0 };
  const prefResult = await prefPending;
  check(
    'D1',
    '7 类问卷真链路：requested 表单（中文 header/question/options）→ user-input-gate 回填 → 工具输出 documentType/label/resolution.answers',
    Boolean(requested) && requested.status === 'pending' && String(requested.prompt).includes('模拟借贷案情')
      && questions.length === 3 && questions.every((q) => hasCjk(q.header) && hasCjk(q.question) && q.id && q.options.length >= 2)
      && questions[0].id === 'verbosity' && questions[0].header === '详细程度'
      && answer.status === 200
      && !prefResult.isError && prefResult.parsed?.documentType === 'complaint'
      && prefResult.parsed?.label === '起诉状/仲裁申请书'
      && prefResult.parsed?.resolution?.status === 'submitted'
      && prefResult.parsed?.resolution?.answers?.[0]?.value === '标准版',
    JSON.stringify({ requested: requested ?? null, answer: answer.status, result: prefResult.parsed }),
  );

  faceAuto.pushToolPart('request_document_preferences');
  const cancelPending = mcpReal.callTool('request_document_preferences', { documentType: 'judgment' });
  const requested2 = await waitEvent(faceAuto, threadId, 'user_input_requested', (ev) => ev.inputId !== requested?.inputId);
  const cancelled = requested2 ? await postJson(faceAuto, `/v1/user-inputs/${requested2.inputId}`, { cancelled: true }) : { status: 0 };
  const cancelResult = await cancelPending;
  check(
    'D2',
    '取消路径：cancelled → 200 → 工具输出 isError（resolution.status=cancelled，对话不挂起）',
    Boolean(requested2) && cancelled.status === 200
      && cancelResult.isError === true && cancelResult.parsed?.documentType === 'judgment'
      && cancelResult.parsed?.label === '判决书/裁定书'
      && cancelResult.parsed?.resolution?.status === 'cancelled',
    JSON.stringify({ requested: requested2 ?? null, result: cancelResult.parsed }),
  );

  const prefs = await imp('tools/document-preferences.js');
  const allTypes = ['complaint', 'answer', 'agency_opinion', 'legal_opinion', 'lawyer_letter', 'contract', 'judgment', 'unknown'];
  const catalogOk = allTypes.every((type) => {
    const list = prefs.documentPreferenceQuestions(type);
    return list.length >= 3 && list.length <= 4
      && list.every((q) => hasCjk(q.header) && hasCjk(q.question) && q.id && q.options.length >= 2 && q.options.every((o) => hasCjk(o.label)));
  });
  check(
    'D3',
    '7 类中文问卷目录逐类在位（每类 3-4 问，header/question/options 全中文）+ 中文别名归一（答辩状→answer、律师函→lawyer_letter、未知→unknown）',
    catalogOk
      && prefs.normalizeDocumentPreferenceType('答辩状') === 'answer'
      && prefs.normalizeDocumentPreferenceType('律师函') === 'lawyer_letter'
      && prefs.normalizeDocumentPreferenceType('不认识的文书') === 'unknown'
      && prefs.normalizeDocumentPreferenceType('起诉') === 'complaint',
    JSON.stringify(allTypes.map((type) => [type, prefs.documentPreferenceQuestions(type).length])),
  );

  // =========================================================================
  // E. resolve_legal_document_template
  // =========================================================================
  faceAuto.pushToolPart('resolve_legal_document_template');
  const resolveHit = await mcpReal.callTool('resolve_legal_document_template', { documentType: 'complaint', query: '民间借贷 纠纷' });
  const resolveAnswer = await mcpReal.callTool('resolve_legal_document_template', { documentType: 'answer', query: '物业服务合同纠纷' });
  const resolveAlias = await mcpReal.callTool('resolve_legal_document_template', { documentType: 'complaint', query: '交通事故' });
  const resolveMiss = await mcpReal.callTool('resolve_legal_document_template', { documentType: 'complaint', query: '外星人纠纷' });
  const resolveBadType = await mcpReal.callTool('resolve_legal_document_template', { documentType: '裁定', query: '民间借贷纠纷' });
  check(
    'E1',
    'complaint×民间借贷纠纷命中：priority=embedded-after-user-template + template{id,name,cause,documentType,content} + instruction（content 含模板项目）',
    !resolveHit.isError && resolveHit.parsed?.matched === true
      && resolveHit.parsed?.priority === 'embedded-after-user-template'
      && resolveHit.parsed?.template?.id === 'embedded-complaint-民间借贷纠纷'
      && resolveHit.parsed?.template?.name === '民事起诉状（民间借贷纠纷）'
      && resolveHit.parsed?.template?.cause === '民间借贷纠纷'
      && resolveHit.parsed?.template?.documentType === 'complaint'
      && String(resolveHit.parsed?.template?.content).includes('民事起诉状')
      && String(resolveHit.parsed?.template?.content).includes('1. 本金：{{本金}}')
      && String(resolveHit.parsed?.instruction).includes('【待核实：…】'),
    JSON.stringify({ id: resolveHit.parsed?.template?.id, name: resolveHit.parsed?.template?.name }),
  );
  check(
    'E2',
    'answer×物业服务合同纠纷命中：民事答辩状 + 答辩事项和依据（按 documentType 分支）',
    !resolveAnswer.isError && resolveAnswer.parsed?.matched === true
      && resolveAnswer.parsed?.template?.documentType === 'answer'
      && resolveAnswer.parsed?.template?.name === '民事答辩状（物业服务合同纠纷）'
      && String(resolveAnswer.parsed?.template?.content).includes('民事答辩状')
      && String(resolveAnswer.parsed?.template?.content).includes('答辩事项和依据'),
    JSON.stringify({ name: resolveAnswer.parsed?.template?.name }),
  );
  check(
    'E3',
    '别名匹配：query "交通事故" → 机动车交通事故责任纠纷（最长别名打分）',
    !resolveAlias.isError && resolveAlias.parsed?.matched === true
      && resolveAlias.parsed?.template?.cause === '机动车交通事故责任纠纷',
    JSON.stringify({ cause: resolveAlias.parsed?.template?.cause }),
  );
  check(
    'E4',
    '未命中：matched:false + reason + supportedCauses（11 案由全量）',
    !resolveMiss.isError && resolveMiss.parsed?.matched === false
      && String(resolveMiss.parsed?.reason).includes('未匹配到内置模板')
      && Array.isArray(resolveMiss.parsed?.supportedCauses) && resolveMiss.parsed.supportedCauses.length === 11
      && resolveMiss.parsed.supportedCauses.includes('民间借贷纠纷')
      && resolveMiss.parsed.supportedCauses.includes('证券虚假陈述责任纠纷'),
    JSON.stringify(resolveMiss.parsed?.supportedCauses),
  );
  check(
    'E5',
    '非法 documentType → isError matched:false reason（complaint|answer 之外拒绝）',
    resolveBadType.isError === true && resolveBadType.parsed?.matched === false
      && String(resolveBadType.parsed?.reason).includes('documentType 必须为 complaint 或 answer'),
    JSON.stringify(resolveBadType.parsed),
  );
} finally {
  mcpReal.child.kill('SIGKILL');
}

// ===========================================================================
// F. policy -> B2 approval gate under untrusted (auto tools still park)
// ===========================================================================
const faceUntrusted = await makeFace(18991, 'untrusted', 'untrusted');
const mcpUntrusted = spawnMcp(faceUntrusted);
try {
  await mcpUntrusted.init();
  const { threadId } = await faceUntrusted.startTurn();

  faceUntrusted.pushToolPart('resolve_legal_document_template');
  const allowPending = mcpUntrusted.callTool('resolve_legal_document_template', { documentType: 'complaint', query: '民间借贷纠纷' });
  const asked = await waitEvent(faceUntrusted, threadId, 'approval_requested');
  let settledEarly = false;
  allowPending.then(() => {
    settledEarly = true;
  });
  await sleep(250);
  const heldAtGate = settledEarly === false;
  const allowed = asked ? await postJson(faceUntrusted, `/v1/approvals/${asked.approvalId}`, { decision: 'allow' }) : { status: 0 };
  const allowResult = await allowPending;
  check(
    'F1',
    'untrusted 策略：auto 文书工具仍挂 B2 审批门（approval_requested 携案由实参）→ 裁决前挂起 → allow 后执行',
    Boolean(asked) && asked?.toolName === 'resolve_legal_document_template' && String(asked?.summary).includes('民间借贷纠纷')
      && heldAtGate && allowed.status === 200
      && !allowResult.isError && allowResult.parsed?.matched === true,
    JSON.stringify({ asked: asked ?? null, heldAtGate, allowed: allowed.status, result: allowResult.parsed }),
  );

  faceUntrusted.pushToolPart('resolve_legal_document_template');
  const denyPending = mcpUntrusted.callTool('resolve_legal_document_template', { documentType: 'answer', query: '买卖合同纠纷' });
  const asked2 = await waitEvent(faceUntrusted, threadId, 'approval_requested', (ev) => ev.approvalId !== asked?.approvalId);
  const denied = asked2 ? await postJson(faceUntrusted, `/v1/approvals/${asked2.approvalId}`, { decision: 'deny' }) : { status: 0 };
  const denyResult = await denyPending;
  check(
    'F2',
    'deny 裁决 → 工具不执行，isError 具名拒绝（approval-gate fail-closed）',
    Boolean(asked2) && denied.status === 200
      && denyResult.isError === true && String(denyResult.parsed?.error).includes('not approved'),
    JSON.stringify({ asked: asked2 ?? null, denied: denied.status, result: denyResult.parsed }),
  );
} finally {
  mcpUntrusted.child.kill('SIGKILL');
}
await faceAuto.close();
await faceUntrusted.close();
process.exit(finish('probe-b3-tools-doc'));
