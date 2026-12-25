#!/usr/bin/env node
/**
 * probe-b3-mcp - B3「MCP 地基三件」固化守卫（2026-11-15）。
 *
 * 守卫面（工单 B3 ①②③⑤；审计 .tmp-bughunt/audit/named-caliber-1.md §B1 ②-3/③）：
 *   A. 具名放行清单（server/tool-allowlist.ts）：11 法律工具名 + juscite-gui
 *      工具名（裸名/自家 juscite-* 服务器前缀剥离后）放行；pkulaw-/yuandian/
 *      qcc-legal- 前缀猜测通道撤（恒拒）；evil_/pkulaw 类走私前缀恒拒；内核
 *      内置工具（bash/edit/...）在任何审批策略下都不入清单（B2-2/A6 护栏
 *      反转裁定：审批策略允许的内核工具面=空集）；policy 面=approval-gate /
 *      whitelist-fallback / gui-gate（user_input 对）/ denied。
 *   B. tool.ids() 可见性→放行表映射（真实 OpenCodeDelegate + 假内核 client）：
 *      每请求 restrictedTools 对枚举 id 逐个判定，无漏网 undefined。
 *   C. 诊断端点 GET /v1/runtime/tools（原 501 stub，本批实装）+ capabilities.mcp：
 *      stub delegate 诚实面（无内核=空清单+unavailable+disabled）。
 *   D. opencode delegate + 假内核（种子 serve）：真工具枚举透出 —— mcp face
 *      available / configuredServers=1 / connectedServers=1 / toolCount 按
 *      mcp 形 id 计数 / lastError；逐工具 name/source/policy；warm-up 前
 *      诚实 unavailable（懒启动不烧内核）。
 *   E. ④ compress_context 翻译方案钉档守卫：docs/internal/improvement-log.md 载有
 *      「B3 方案先行」条目（kernel 自管上下文下 压缩=session.summarize+
 *      compactThread 账本链，输出 snake_case 保形；rewriteItems 显式弃置）。
 *
 * ④ compress_context 语义翻译方案（要点随探针固化；全量七条见
 * docs/internal/improvement-log.md「B3 方案先行」条，B3-4 按此落地）：
 *   1) 载体=juscite MCP local server 工具（名已入具名放行清单），执行器走
 *      runtime HTTP 面调内部压缩链；
 *   2) keep_recent(默认4,clamp1..20)+mode(normal/aggressive/force) 保形，
 *      mode→keep_recent 映射 4/2/1；
 *   3) kernel 侧唯一真折叠原语=session.summarize（best-effort，
 *      失败标 kernel_folded:false）；
 *   4) 账本侧复用 A4 compactThread（head/tail 切分+compaction item+
 *      digest marker），B3-4 给 compactThread 加显式 keepRecent 参数；
 *   5) 事件对 compaction_started/completed 由 compact 链既有发射；
 *   6) 输出逐字段保技术储备原型 snake_case 形状（Kun 线参照目录已归档 _archive-legacy/）；节省额=head tokens×模型输入单价，
 *      无价目表诚实 0；
 *   7) policy=auto，不豁免审批门（asking 策略同其它 juscite 工具过门）。
 *   显式弃置：技术储备原型（Kun 线）sessionStore.rewriteItems 手术式改写不复活（kernel
 *   自管上下文，两头改写必失同步）。
 *
 * Usage: node probes/probe-b3-mcp.mjs
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, sleep, spawnRt, waitReady, req, cleanupRt, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);

// 文书域搬迁（2026-11-25）：三文书工具迁 docs DSH 插件 EXACT-NAME——放行面
// 随池挂载 registerExternalToolNames 出线（挂载期动态面），不在 allowlist
// 静态 FIRST_PARTY 表（probe 内静态模块 import 无池挂载=负向同源）。
// 技能域搬迁（2026-11-25）：四技能工具迁 skills DSH 插件 EXACT-NAME——静态
// LEGAL 表再出四名（legal 11→8→4；动态并表同上）。
const LEGAL_11 = [
  'data_compliance', 'request_office_fallback', 'fact_verification_finalize', 'compress_context',
];
const LEGAL_OUT = ['document_skill_execute', 'request_document_preferences', 'resolve_legal_document_template', 'search_skills', 'load_skill', 'refresh_skills', 'install_skill'];
const GUI_8 = ['get_goal', 'create_goal', 'update_goal', 'todo_list', 'todo_write', 'create_plan', 'user_input', 'request_user_input'];
const POLICIES = ['auto', 'never', 'on-request', 'suggest', 'untrusted'];
const KERNEL_BUILTINS = ['bash', 'edit', 'write', 'apply_patch', 'read', 'grep', 'glob', 'list', 'ls', 'task', 'webfetch', 'websearch'];

// ===========================================================================
// A. named allow-list semantics (compiled server/tool-allowlist.js)
// ===========================================================================
{
  const allow = await imp('server/tool-allowlist.js');
  check('A1', '4 法律工具名全部具名放行（裸名）+ 迁出七件静态表出册（文书域搬迁三件+技能域搬迁四件 2026-11-25 迁 docs/skills 插件，放行随池 EXACT-NAME 动态面）', LEGAL_11.every((n) => allow.isAllowedToolId(n) === true) && LEGAL_OUT.every((n) => allow.isAllowedToolId(n) !== true), LEGAL_11.filter((n) => allow.isAllowedToolId(n) !== true).join(',') || '4/4');
  check('A2', 'juscite-* 自家服务器前缀剥离后放行（juscite-gui_/未来法律服务器）',
    allow.isAllowedToolId('juscite-gui_create_goal') === true && allow.isAllowedToolId('juscite-gui_user_input') === true
    && allow.isAllowedToolId('juscite-legal_data_compliance') === true && allow.isAllowedToolId('juscite-gui_compress_context') === true, '');
  check('A3', 'B2 GUI 工具名全部放行（裸名）', GUI_8.every((n) => allow.isAllowedToolId(n) === true), '');
  check('A4', '前缀猜测通道撤：pkulaw-*/yuandian*/qcc-legal-* 恒拒',
    ['pkulaw-search', 'yuandian_search', 'qcc-legal-lookup', 'yuandian-lookup'].every((n) => allow.isAllowedToolId(n) === false), '');
  check('A5', '走私前缀恒拒：非 juscite 命名空间带清单内名也不放行',
    ['evil_load_skill', 'pkulaw-load_skill', 'evil-juscite-gui_create_goal', 'juscite-gui-evilbash'].every((n) => allow.isAllowedToolId(n) === false), '');
  check('A6', '内核内置工具任何策略下都不入清单（审批策略允许的内核工具面=空集）',
    KERNEL_BUILTINS.every((n) => POLICIES.every(() => allow.isAllowedToolId(n) === false)), '');
  check('A7', 'policy 面：whitelist-fallback/approval-gate/gui-gate/denied',
    allow.toolPolicyFace('juscite-gui_create_goal', 'auto') === 'whitelist-fallback'
    && allow.toolPolicyFace('juscite-gui_create_goal', 'on-request') === 'approval-gate'
    && allow.toolPolicyFace('juscite-gui_user_input', 'on-request') === 'gui-gate'
    && allow.toolPolicyFace('data_compliance', 'untrusted') === 'approval-gate'
    && allow.toolPolicyFace('load_skill', 'untrusted') === 'denied'
    && allow.toolPolicyFace('bash', 'on-request') === 'denied', '');
  const dGui = allow.describeKernelTool('juscite-gui_create_goal', 'auto');
  const dBash = allow.describeKernelTool('bash', 'auto');
  const dBare = allow.describeKernelTool('compress_context', 'auto');
  const dPfx = allow.describeKernelTool('pkulaw-search', 'auto');
  check('A8', '诊断分类：mcp:juscite-gui / kernel-builtin / mcp:unprefixed / unknown',
    dGui.source === 'mcp:juscite-gui' && dGui.name === 'create_goal' && dGui.allowed === true
    && dBash.source === 'kernel-builtin' && dBash.policy === 'denied'
    && dBare.source === 'mcp:unprefixed' && dBare.allowed === true
    && dPfx.allowed === false && dPfx.policy === 'denied', JSON.stringify({ dGui, dBash, dBare, dPfx }));
}

// ===========================================================================
// B. tool.ids() visibility -> per-request restrictedTools map (in-process rig)
// ===========================================================================
{
  const { makeRig } = await import('./rig.mjs');
  const rig = await makeRig();
  try {
    const ids = ['bash', 'edit', 'write', 'read', 'apply_patch', 'webfetch', 'websearch', 'task',
      'fact_verification_finalize', 'data_compliance', 'compress_context', 'juscite-gui_create_goal', 'juscite-gui_todo_write', 'pkulaw-search', 'yuandian_search'];
    rig.client.toolIds = async () => ids;
    rig.turns.startTurn(rig.thread.id, { prompt: 'b3 放行表' });
    await sleep(250);
    const t = rig.calls.promptAsync[0]?.tools ?? {};
    check('B1', '放行表：具名（法律裸名+GUI 前缀名）放行，内置/前缀猜测/走私恒拒',
      t.fact_verification_finalize === true && t.data_compliance === true && t.compress_context === true
      && t['juscite-gui_create_goal'] === true && t['juscite-gui_todo_write'] === true
      && t.bash === false && t.read === false && t['apply_patch'] === false && t.webfetch === false
      && t['pkulaw-search'] === false && t.yuandian_search === false, JSON.stringify(t));
    check('B2', '映射覆盖枚举全部 id（无漏网 undefined）', Object.keys(t).length === ids.length, `keys=${Object.keys(t).length}/${ids.length}`);
  } finally {
    rig.done();
  }
}

// ===========================================================================
// C. diagnostics endpoint + capabilities.mcp: honest stub-delegate face
// ===========================================================================
async function spawnWithRetry(port, extraEnv = {}) {
  // 就绪窗口 12s→90s（2026-11-25 文书域搬迁批注：家族口径同 #103——DSH 池 12 包
  // 首启 staging 在慢速盘/负载窗实测 >12s，断言面零弱化）。
  let rt = spawnRt({ port, extraEnv });
  if (!(await waitReady(rt, 90000))) {
    cleanupRt(rt);
    await sleep(3000); // port-conflict discipline: wait 3s, retry once
    rt = spawnRt({ port, extraEnv });
    if (!(await waitReady(rt, 90000))) throw new Error(`runtime not ready on port ${port} (stderr tail: ${rt.stderr.slice(-300)})`);
  }
  return rt;
}

{
  const rt = await spawnWithRetry(18917);
  try {
    const tools = await req(rt, '/v1/runtime/tools');
    check('C1', 'GET /v1/runtime/tools 实装（200 非 501）：stub 诚实面（空清单+named-exact 放行表+unavailable）',
      tools.status === 200 && tools.json?.delegate === 'stub' && Array.isArray(tools.json?.tools) && tools.json.tools.length === 0
      && tools.json?.allowList?.kind === 'named-exact'
      // 文书域+技能域搬迁（2026-11-25）：legal 家族 11→8→4（三文书+四技能工具迁插件 EXACT-NAME 出册）。
      && Array.isArray(tools.json?.allowList?.legal) && tools.json.allowList.legal.length === 4 && tools.json.allowList.legal.includes('compress_context')
      && Array.isArray(tools.json?.allowList?.gui) && tools.json.allowList.gui.length === 8
      && tools.json?.mcp?.status === 'unavailable' && tools.json.mcp.enabled === false,
      `status=${tools.status}`);
    const info = await req(rt, '/v1/runtime/info');
    const cap = info.json?.capabilities?.mcp;
    check('C2', 'capabilities.mcp（stub delegate）诚实 unavailable+disabled',
      info.status === 200 && cap?.status === 'unavailable' && cap?.enabled === false && cap?.configuredServers === 0 && cap?.connectedServers === 0,
      JSON.stringify(cap));
  } finally {
    cleanupRt(rt);
  }
}

// ===========================================================================
// D. opencode delegate over a seeded fake kernel: live enumeration face
// ===========================================================================
{
  const KERNEL_TOOL_IDS = ['bash', 'edit', 'read', 'apply_patch', 'webfetch',
    'juscite-gui_create_goal', 'juscite-gui_user_input', 'load_skill', 'compress_context', 'pkulaw-search'];
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b3-mcp-'));
  // seeded fake kernel: node resolves the extensionless `serve` entry from cwd
  // (pattern proven by rig.seedFakeKernel / probe-b2-guardrails11 S6b)
  const cfgDir = join(dataDir, 'opencode-runtime', 'config');
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(join(cfgDir, 'serve'), String.raw`
const http = require('node:http');
const port = Number(process.argv[process.argv.indexOf('--port') + 1] ?? 0);
const TOOL_IDS = ${JSON.stringify(KERNEL_TOOL_IDS)};
http.createServer((req, res) => {
  const json = (body) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (req.url === '/global/health') return json({ healthy: true, version: 'b3-fake' });
  if (req.url === '/experimental/tool/ids') return json(TOOL_IDS);
  if (req.method === 'POST') return json({ data: { id: 'ses_fake_1' } });
  if (req.url.includes('/event')) { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(': keepalive\n\n'); return; }
  res.writeHead(404); res.end('{}');
}).listen(port, '127.0.0.1');
setInterval(() => {}, 30000);
`, 'utf8');

  const rt = spawnRt({
    port: 18918,
    dataDir,
    extraEnv: {
      JUSCITE_DELEGATE: 'opencode',
      JUSCITE_API_KEY: 'synthetic-b3-probe-key',
      JUSCITE_OPENCODE_BIN: process.execPath,
    },
  });
  try {
    if (!(await waitReady(rt, 90000))) throw new Error(`opencode runtime not ready: ${rt.stderr.slice(-300)}`);
    // 2026-11-24 #103 批注：就绪窗口 15s→90s（家族口径同 probe-host-route-table/b2-a4）——DSH 池 12 包首启 staging（knowledge vendor 树 7,575 文件 cpSync）在慢速盘/AV 节流下实测 >90s，冷启动就绪超窗假红，断言面零弱化。
    // D1: pre-warm honest face - the sidecar is lazy (first turn boots it), a
    // diagnostics read must never burn a kernel boot nor fake a connected state
    const cold = await req(rt, '/v1/runtime/tools');
    check('D1', 'warm-up 前诚实面：enumerated=false + unavailable + lastError（懒启动不烧内核）',
      cold.status === 200 && cold.json?.delegate === 'opencode' && cold.json?.enumerated === false
      && cold.json?.mcp?.status === 'unavailable' && cold.json.mcp.enabled === true
      && typeof cold.json.mcp.lastError === 'string' && cold.json.mcp.lastError.length > 0,
      JSON.stringify(cold.json?.mcp ?? null));

    // warm the sidecar: one turn is enough (session+prompt answered by the fake
    // kernel; the turn itself may hang until hardcap - convergence is not this
    // probe's face, the kernel being UP is)
    const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'b3' } });
    await req(rt, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'b3 warm' } });
    let warm = null;
    const t0 = Date.now();
    while (Date.now() - t0 < 25000) {
      const r = await req(rt, '/v1/runtime/tools');
      if (r.json?.mcp?.status === 'available') { warm = r; break; }
      await sleep(400);
    }
    check('D2', 'warm-up 后 mcp face=available（假内核枚举透出）', Boolean(warm), warm ? '' : 'never became available within 25s');
    if (warm) {
      const mcp = warm.json.mcp;
      const gui = warm.json.tools.find((t) => t.id === 'juscite-gui_create_goal');
      const ui = warm.json.tools.find((t) => t.id === 'juscite-gui_user_input');
      const bash = warm.json.tools.find((t) => t.id === 'bash');
      const legal = warm.json.tools.find((t) => t.id === 'load_skill');
      const pfx = warm.json.tools.find((t) => t.id === 'pkulaw-search');
      check('D3', 'configuredServers=1 / connectedServers=1 / toolCount=4（mcp 形 id 计数）/ servers 明细',
        mcp.configuredServers === 1 && mcp.connectedServers === 1 && mcp.toolCount === 4
        && warm.json.servers?.[0]?.id === 'juscite-gui' && warm.json.servers[0].connected === true && warm.json.servers[0].toolCount === 2,
        JSON.stringify({ mcp: { ...mcp }, servers: warm.json.servers }));
      check('D4', '逐工具 name/source/policy（gui=whitelist-fallback / user_input=gui-gate / builtin=denied / 法律裸名=mcp:unprefixed / 前缀=denied）',
        gui?.name === 'create_goal' && gui.source === 'mcp:juscite-gui' && gui.allowed === true && gui.policy === 'whitelist-fallback'
        && ui?.policy === 'gui-gate' && ui.allowed === true
        && bash?.source === 'kernel-builtin' && bash.allowed === false && bash.policy === 'denied'
        && legal?.source === 'mcp:unprefixed' && legal.allowed === true
        && pfx?.allowed === false && pfx.policy === 'denied',
        JSON.stringify({ gui, ui, bash, legal, pfx }));
    }
    if (warm) {
      // /info shares the monitor's fresh cache (the forced tools read above)
      const info = await req(rt, '/v1/runtime/info');
      const cap = info.json?.capabilities?.mcp;
      check('D5', 'capabilities.mcp 实装面（available/enabled/计数/search 镜像 toolCount）',
        cap?.status === 'available' && cap?.enabled === true && cap?.available === true
        && cap?.configuredServers === 1 && cap?.connectedServers === 1 && cap?.toolCount === 4
        && cap?.search?.enabled === false && cap?.search?.indexedToolCount === 4,
        JSON.stringify(cap));
    }
  } finally {
    cleanupRt(rt);
  }
}

// ===========================================================================
// E. ④ compress_context translation plan pinned in the ledger
// ===========================================================================
{
  const log = readFileSync(join(REPO_ROOT, 'docs', 'internal', 'improvement-log.md'), 'utf8');
  check('E1', 'improvement-log 载有 B3 方案先行条目（session.summarize 主折叠 + compactThread 账本链 + rewriteItems 显式弃置）',
    log.includes('B3 方案先行') && log.includes('compress_context') && log.includes('session.summarize')
    && log.includes('compactThread') && log.includes('rewriteItems') && log.includes('mode_used'),
    '');
}

process.exit(finish('probe-b3-mcp'));
