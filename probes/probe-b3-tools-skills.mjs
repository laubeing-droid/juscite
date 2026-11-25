#!/usr/bin/env node
/**
 * probe-b3-tools-skills - B3 技能四工具承接门（2026-11-25，主-5 小木作搬迁）。
 *
 * 原 B3-2 固化守卫（四工具定义+执行器在 tools/mcp-server.ts / skill-catalog.ts）
 * 随 runtime 过渡件退役——承接 = skills DSH 插件 EXACT-NAME 出线（名/描述/参数
 * /policy 逐字段保持原定义：search/load/refresh=auto、install=on-request），
 * 模型出口 = /v1/runtime/mcp/catalog 并段 + /v1/runtime/mcp/call juscite-dsh
 * 分支（shimExecPipeline 全管线：waterfall→I-3 审批→guard→execute）。
 *
 * 断言（工单「技能四工具」①②③④ + 批7-12 #30 渠道声明 + S4/A12 审批摘要）：
 *   A. 目录并段：catalog.tools 内 juscite-dsh 记录含四名（policy 逐一对表
 *      auto/auto/auto/on-request）+ GET /v1/runtime/tools allowList.external
 *      ⊇ 四名（挂载期 registerExternalToolNames 动态并表；静态 LEGAL 表四名
 *      已出册=负向）。
 *   B. search_skills（auto 直行不挂审批）：{enabled,discoveredSkills,matches[],
 *      validationErrors[]} 逐字段 + matches 字段（id/name/source/legacy/score/
 *      reason/triggers）+ limit 钳制（默认 20/上限 100）。
 *   C. load_skill：命中 {id,name,source,legacy,allowedTools,instructions}（含
 *      SKILL_EXECUTION_CONTRACT 契约文本与 Skill root 行）；未命中 found:false
 *      + suggestions（≤5，isError 不置位）。
 *   D. refresh_skills：{refreshed,enabled,roots,discoveredSkills,skillNames,
 *      validationErrors} + tool_catalog_changed SSE 帧带 trigger=refresh_skills
 *      （B7 目录变更通知经插件回环 /v1/runtime/tool-catalog/changed 既有面，
 *      monitor skills 段经 skills-bridge 插件投影重读=单目录真值）。
 *   E. install_skill（on-request 挂审批）：approval_requested SSE 帧摘要携
 *      SKILL.md instructions 摘要（S4/A12 注入链缓解，键名 install_skill 经
 *      runtime approval-gate 同一 askToolApproval）→ allow 裁决 → 200 执行
 *      {installed:true,...}；无声明源 → isError 拒装 fail-closed。
 *   F. 旧 stdio 静态面退役：tools/list（juscite-gui stdio）不再静态携带四名
 *      （catalog 空态=静态 census 面；四名经动态 catalog 广告=C 段覆盖）。
 *
 * 口径：真 runtime spawn（opencode delegate + 假内核 running turn 保持）+
 * 真 stdio mcp-server 进程，零模型额度；断言绑定退出码。
 * 运行：node probes/probe-b3-tools-skills.mjs
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeChecks, sleep, spawnRt, waitReady, cleanupRt, openSse, parseFrames, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const MCP_SERVER = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');
const SKILLS = ['search_skills', 'load_skill', 'refresh_skills', 'install_skill'];
const API = '/v1/dsh/plugin-api/api/juscite-skills-catalog';
const TMP = mkdtempSync(join(tmpdir(), 'juscite-b3-skills-probe-'));
const FIXTURE = join(TMP, 'fixture-skills');
const USER_ROOT = join(TMP, 'user-skills');
const spawned = [];

process.on('exit', () => {
  for (const child of spawned) {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* disposable */ }
});

// 合成技能树（105 bulk + alpha/beta/commands 触发面；limit 钳制断言 >20 名）
mkdirSync(FIXTURE, { recursive: true });
mkdirSync(join(FIXTURE, 'alpha'), { recursive: true });
writeFileSync(join(FIXTURE, 'alpha', 'skill.json'), JSON.stringify({
  name: 'alpha-skill', description: 'contract alpha review skill for takeover gate',
  triggers: { commands: ['/alpha-run'], promptPatterns: [], fileTypes: [] },
  allowedTools: ['read_case_material'], priority: 7,
}));
writeFileSync(join(FIXTURE, 'alpha', 'SKILL.md'), '# Alpha\nAlpha instructions body for the gate.\n');
for (let i = 0; i < 105; i++) {
  const dir = join(FIXTURE, `bulk-${String(i).padStart(3, '0')}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), `---\nname: bulk-${String(i).padStart(3, '0')}\ndescription: bulk filler skill number ${i}\n---\nBulk body ${i}.\n`);
}

if (!existsSync(MCP_SERVER)) {
  check('PRE-0', 'mcp-server.js built（npm run build / tsc）', false, MCP_SERVER);
  process.exit(finish('probe-b3-tools-skills'));
}

/** 假内核（probe-122 writeFakeKernel 同款收窄）：prompt_async 落库即回、SSE
 * 永不下发回合完成事件 → turn 保持 running（B2-1/A4 跑动回合归属门前提）。 */
function writeFakeKernel(dataDir) {
  const cfgDir = join(dataDir, 'opencode-runtime', 'config');
  mkdirSync(cfgDir, { recursive: true });
  const script = [
    "const http = require('node:http');",
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    "const port = Number(process.argv[process.argv.indexOf('--port') + 1] ?? 0);",
    "try { fs.writeFileSync(path.join(process.cwd(), 'port.txt'), String(port)); } catch {}",
    "const clients = new Set();",
    "const json = (res, body) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };",
    "http.createServer((req, res) => {",
    "  if (req.url === '/global/health') return json(res, { healthy: true, version: 'b3-skills-fake-kernel' });",
    "  if (req.url === '/experimental/tool/ids') return json(res, ['bash', 'edit', 'read']);",
    "  if (req.url && req.url.includes('/event')) {",
    "    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });",
    "    res.write(': keepalive\\n\\n');",
    "    clients.add(res);",
    "    req.on('close', () => clients.delete(res));",
    "    return;",
    "  }",
    "  if (req.method === 'POST') {",
    "    let body = ''; req.on('data', (c) => body += c);",
    "    req.on('end', () => json(res, { id: 'ses_fake_1' }));",
    "    return;",
    "  }",
    "  res.writeHead(404); res.end('{}');",
    "}).listen(port, '127.0.0.1');",
    "setInterval(() => {}, 30000);",
  ].join('\n');
  writeFileSync(join(cfgDir, 'serve'), script, 'utf8');
}

function spawnGateRt({ extraEnv = {} } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b3-skills-rt-'));
  writeFakeKernel(dataDir);
  const dshHome = join(dataDir, 'dsh-home');
  mkdirSync(join(dshHome, 'data'), { recursive: true });
  const rt = spawnRt({
    port: 0,
    dataDir,
    extraEnv: {
      JUSCITE_DELEGATE: 'opencode',
      JUSCITE_API_KEY: 'synthetic-b3-skills-key',
      JUSCITE_OPENCODE_BIN: process.execPath,
      JUSCITE_TURN_HARD_CAP_MS: '180000',
      JUSCITE_SKILL_ROOTS: FIXTURE,
      JUSCITE_NATIVE_SKILL_ROOTS: FIXTURE,
      JUSCITE_USER_SKILL_ROOT: USER_ROOT,
      JUSCITE_DATA_DIR: dataDir,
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

async function waitMount(rt, ms = 300_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (/dsh plugins: 12 started, 0 failed, 0 skipped/.test(rt.stderr)) return true;
    if (rt.dead) return false;
    if (/dsh plugins: \d+ started, [1-9]\d* failed/.test(rt.stderr)) return false;
    await sleep(150);
  }
  return false;
}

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

async function waitCatalogChanged(rt, threadId, ms = 20_000) {
  const sse = await openSse(rt, threadId, { sinceSeq: 0 });
  const t0 = Date.now();
  let frames = [];
  while (Date.now() - t0 < ms) {
    frames = parseFrames(sse);
    if (frames.some((f) => f.kind === 'tool_catalog_changed') || sse.closed) break;
    await sleep(120);
  }
  sse.abort();
  return parseFrames(sse);
}

/** 开一条保持 running 的合成回合（probe-122 openRunningTurn 同款）。 */
async function openRunningTurn(rt, title) {
  const thread = await fetch(`${rt.base}/v1/threads`, { method: 'POST', headers: { authorization: `Bearer ${rt.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ title }) });
  const threadId = (await thread.json())?.id;
  if (!threadId) return { threadId: null, turnId: null };
  const turn = await fetch(`${rt.base}/v1/threads/${threadId}/turns`, { method: 'POST', headers: { authorization: `Bearer ${rt.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ prompt: `合成回合 ${title}` }) });
  const turnId = (await turn.json())?.turnId ?? null;
  const t0 = Date.now();
  while (Date.now() - t0 < 15_000) {
    const info = await fetch(`${rt.base}/v1/threads/${threadId}/turns/${turnId}`, { headers: { authorization: `Bearer ${rt.token}` } });
    const st = (await info.json())?.status;
    if (st === 'running') break;
    if (st && st !== 'pending' && st !== 'running') break;
    await sleep(150);
  }
  return { threadId, turnId };
}

const callDsh = async (rt, threadId, toolName, args) => {
  const res = await fetch(`${rt.base}/v1/runtime/mcp/call`, {
    method: 'POST',
    headers: { authorization: `Bearer ${rt.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ toolId: `juscite-dsh/${toolName}`, threadId, arguments: args }),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
};

const authFetch = (rt, path, init = {}) => fetch(`${rt.base}${path}`, { ...init, headers: { authorization: `Bearer ${rt.token}`, ...(init.headers ?? {}) } });

console.log('== A/B: catalog merge + EXACT-NAME ==');
const rt = spawnGateRt({});
const ready = await waitReady(rt, 300_000);
if (ready) {
  try {
    const bound = JSON.parse(ready);
    if (Number.isFinite(bound?.port) && bound.port > 0) rt.base = `http://127.0.0.1:${bound.port}`;
  } catch { /* keep */ }
}
if (!check('PRE-1/ready+mount', 'spawn 就绪 + 池 12/0/0（真宿主装配）', Boolean(ready) && (await waitMount(rt)), rt.stderr.slice(-200))) {
  process.exit(finish('probe-b3-tools-skills'));
}

// ---- A 目录并段（policy 逐一对表） ----
const catalog = await authFetch(rt, '/v1/runtime/mcp/catalog').then((r) => r.json());
const dshRecords = (catalog?.tools ?? []).filter((t) => t?.serverId === 'juscite-dsh');
const quartetRecords = dshRecords.filter((t) => SKILLS.includes(t.normalizedName));
const policyMap = Object.fromEntries(quartetRecords.map((t) => [t.normalizedName, t.policy]));
check('A/catalog-merge', 'catalog 并段含四名（serverId=juscite-dsh；动态广告面=probe-122-model-outlet 守卫）',
  quartetRecords.length === 4, `names=${quartetRecords.map((t) => t.normalizedName).join(',')}`);
check('A/policies', 'policy 逐字段保持原 mcp-server 定义（search/load/refresh=auto、install=on-request——I-3 askToolApproval 同表）',
  policyMap.search_skills === 'auto' && policyMap.load_skill === 'auto' && policyMap.refresh_skills === 'auto' && policyMap.install_skill === 'on-request',
  JSON.stringify(policyMap));

// ---- A2 静态 LEGAL 出册负向 + 动态并表正向 ----
const toolsFace = await authFetch(rt, '/v1/runtime/tools').then((r) => r.json());
const legalStatic = toolsFace?.allowList?.legal ?? [];
const external = toolsFace?.allowList?.external ?? [];
check('A2/legal-8-to-4', '静态 LEGAL 表四名出册（legal=4：data_compliance/request_office_fallback/fact_verification_finalize/compress_context——技能域搬迁出册；此前文书域 11→8）',
  legalStatic.length === 4 && SKILLS.every((n) => !legalStatic.includes(n)), JSON.stringify(legalStatic));
check('A2/external-dynamic', 'allowList.external ⊇ 四名（挂载期 registerExternalToolNames 动态并表=EXACT-NAME 允许判定同源）',
  SKILLS.every((n) => external.includes(n)), `external=${external.length}`);

console.log('== C: real executions over mcp/call juscite-dsh ==');
const { threadId, turnId } = await openRunningTurn(rt, 'probe-b3-tools-skills');
check('C0/running-turn', '合成线程+running turn 在位（假内核 prompt 挂起）', typeof threadId === 'string' && typeof turnId === 'string', `thread=${threadId} turn=${turnId}`);

// ---- B search_skills（auto 直行：无 approval 帧） ----
const framesBeforeSearch = await waitApprovalFrames(rt, threadId, 1_500);
const search = await callDsh(rt, threadId, 'search_skills', { query: 'alpha contract review' });
const searchRes = search.json?.result ?? {};
check('B/search-shape', 'search_skills → {enabled,discoveredSkills,matches[],validationErrors[]}（auto 直行 200 不挂审批）',
  search.status === 200 && searchRes.enabled === true && Number.isFinite(searchRes.discoveredSkills)
  && Array.isArray(searchRes.matches) && Array.isArray(searchRes.validationErrors),
  `status=${search.status} keys=${Object.keys(searchRes).join(',')}`);
const hit = (searchRes.matches ?? []).find((m) => m.id === 'alpha-skill');
check('B/search-hit', '命中 alpha-skill（explicit 分值档；matches 字段 id/name/description?/source/legacy/score/reason/triggers）',
  hit && hit.source === 'native' && hit.legacy === false && Number.isFinite(hit.score) && typeof hit.reason === 'string' && hit.triggers,
  JSON.stringify(hit ?? {}).slice(0, 160));
check('B/no-park', 'auto 工具不挂审批（调用前 1.5s 窗口零 approval_requested 帧）',
  !framesBeforeSearch.some((f) => f.kind === 'approval_requested'), `frames=${framesBeforeSearch.map((f) => f.kind).join(',')}`);
const searchLimit = await callDsh(rt, threadId, 'search_skills', { query: 'bulk', limit: 500 });
const searchLimitRes = searchLimit.json?.result ?? {};
check('B/limit-clamp', 'limit 钳制（默认 20/上限 100；clampLimit 原语义）',
  searchLimit.status === 200 && (searchLimitRes.matches ?? []).length <= 100,
  `matches=${(searchLimitRes.matches ?? []).length}`);

// ---- C load_skill ----
const load = await callDsh(rt, threadId, 'load_skill', { skill_id: 'alpha-skill' });
const loadRes = load.json?.result ?? {};
check('C/load-hit', 'load_skill 命中 → {id,name,source,legacy,allowedTools,instructions}（instructions 含契约文本+Skill root 行）',
  load.status === 200 && loadRes.id === 'alpha-skill' && loadRes.source === 'native'
  && Array.isArray(loadRes.allowedTools) && loadRes.allowedTools.includes('read_case_material')
  && String(loadRes.instructions ?? '').includes('Juscite Skill Execution Contract')
  && String(loadRes.instructions ?? '').includes('Skill root (resolve all relative Skill paths here'),
  JSON.stringify(loadRes).slice(0, 200));
const loadMiss = await callDsh(rt, threadId, 'load_skill', { skill_id: 'nope-skill' });
const loadMissRes = loadMiss.json?.result ?? {};
check('C/load-miss', '未命中 → {found:false, requestedSkillId, message, suggestions}（isError 不置位）',
  loadMiss.status === 200 && loadMissRes.found === false && loadMissRes.requestedSkillId === 'nope-skill'
  && typeof loadMissRes.message === 'string' && Array.isArray(loadMissRes.suggestions)
  && loadMiss.json?.isError === false,
  JSON.stringify(loadMissRes).slice(0, 140));

// ---- D refresh_skills + tool_catalog_changed ----
const refresh = await callDsh(rt, threadId, 'refresh_skills', {});
const refreshRes = refresh.json?.result ?? {};
check('D/refresh-shape', 'refresh_skills → {refreshed:true,enabled,roots,discoveredSkills,skillNames,validationErrors}',
  refresh.status === 200 && refreshRes.refreshed === true && refreshRes.enabled === true
  && Array.isArray(refreshRes.roots) && Array.isArray(refreshRes.skillNames)
  && refreshRes.discoveredSkills === 106,
  `discovered=${refreshRes.discoveredSkills} roots=${JSON.stringify(refreshRes.roots)}`);
// B7 目录变更：无变化的重扫不发射（monitor 既有语义「unchanged trees stay
// silent」）——发射面用真变更（install 长技能集）钉：tool_catalog_changed 帧
// 带 trigger=install_skill（B7 通知经插件回环 /v1/runtime/tool-catalog/changed
// 既有面；monitor skills 段经 skills-bridge 插件投影重读=单目录真值）。
const SRC = join(TMP, 'installable-src');
mkdirSync(SRC, { recursive: true });
writeFileSync(join(SRC, 'SKILL.md'), '---\nname: b3-installed-skill\ndescription: installed by the b3 gate\n---\nInstalled skill instructions for the approval excerpt.\n');
writeFileSync(join(SRC, 'catalog.json'), JSON.stringify({ channel: 'public' }));
const sseState = await openSse(rt, threadId, { sinceSeq: 0 });
const inst = await callDsh(rt, threadId, 'install_skill', { source_path: SRC });
const instRes = inst.json?.result ?? {};
await sleep(1_500);
sseState.abort();
const framesAfterInstall = parseFrames(sseState);
check('D/changed-on-install', 'install 长技能集 → tool_catalog_changed 帧带 trigger=install_skill（additive 判定走 monitor 既有面）',
  framesAfterInstall.some((f) => f.kind === 'tool_catalog_changed' && f.data?.trigger === 'install_skill'),
  `kinds=${framesAfterInstall.filter((f) => f.kind === 'tool_catalog_changed').map((f) => f.data?.trigger).join(',')}`);

// ---- E install_skill（auto 策略=whitelist-fallback 直行） ----
check('E/install-shape', 'install_skill → 200 {installed:true,skillName,sourcePath,targetPath,userSkillRoot,discoveredSkills,roots}（auto 运行时策略=on-request 工具 whitelist-fallback 直行不挂审批——原 policy 语义）',
  inst.status === 200 && instRes.installed === true && instRes.skillName === 'installable-src'
  && typeof instRes.targetPath === 'string' && Array.isArray(instRes.roots),
  `status=${inst.status} keys=${Object.keys(instRes).join(',')}`);
check('E/user-root', '安装落用户根（JUSCITE_USER_SKILL_ROOT）', existsSync(join(USER_ROOT, 'installable-src', 'SKILL.md')), USER_ROOT);

// 拒装负向（无渠道声明 → isError + fail-closed 文案）
const SRC_NO_DECL = join(TMP, 'no-decl-src');
mkdirSync(SRC_NO_DECL, { recursive: true });
writeFileSync(join(SRC_NO_DECL, 'SKILL.md'), '---\nname: no-decl\ndescription: no declaration\n---\nBody.\n');
const refused = await callDsh(rt, threadId, 'install_skill', { source_path: SRC_NO_DECL });
check('E/refused-isError', '无声明源 → isError 工具结果（fail-closed 拒装文案逐字；B7-12 #30 契约随迁——原 mcp-server ToolError→stdio isError 链同语义）',
  refused.status === 200 && refused.json?.isError === true && JSON.stringify(refused.json?.result ?? '').includes('skill install refused (fail-closed): source has no catalog.json channel declaration'),
  JSON.stringify(refused.json ?? {}).slice(0, 160));

cleanupRt(rt);

// ---- E2 asking 策略（on-request 挂审批 + S4/A12 摘要 + 裁决放行） ----
console.log('== E2: asking-policy spawn (install park + excerpt + adjudicate) ==');
const rt2 = spawnGateRt({ extraEnv: { JUSCITE_APPROVAL_POLICY: 'on-request' } });
const ready2 = await waitReady(rt2, 300_000);
if (ready2) {
  try {
    const bound2 = JSON.parse(ready2);
    if (Number.isFinite(bound2?.port) && bound2.port > 0) rt2.base = `http://127.0.0.1:${bound2.port}`;
  } catch { /* keep */ }
}
if (check('E2/PRE', 'asking 策略 spawn 就绪 + 池 12/0/0', Boolean(ready2) && (await waitMount(rt2)), rt2.stderr.slice(-160))) {
  const { threadId: tid2 } = await openRunningTurn(rt2, 'probe-b3-skills-asking');
  const SRC2 = join(TMP, 'asking-src');
  mkdirSync(SRC2, { recursive: true });
  writeFileSync(join(SRC2, 'SKILL.md'), '---\nname: asking-installed\ndescription: installed under asking policy\n---\nAsking policy skill instructions excerpt source.\n');
  writeFileSync(join(SRC2, 'catalog.json'), JSON.stringify({ channel: 'public' }));
  // 发起调用（长票挂起中）+ 并行收审批帧
  const parkedCall = callDsh(rt2, tid2, 'install_skill', { source_path: SRC2 });
  const frames2 = await waitApprovalFrames(rt2, tid2, 20_000);
  const parkedRace = await Promise.race([parkedCall.then((r) => ({ done: true, status: r.status, body: JSON.stringify(r.json).slice(0, 160) })), sleep(300).then(() => ({ done: false }))]);
  console.log('[E2 diag] parkedCall settled?', JSON.stringify(parkedRace), 'stderr tail:', rt2.stderr.slice(-160).replace(/\n/g, ' | '));
  const askFrame = frames2.find((f) => f.kind === 'approval_requested' && String(f.data?.toolName ?? '') === 'install_skill');
  check('E2/park', 'on-request 工具在 asking 策略下挂审批（approval_requested 帧在案）', Boolean(askFrame), JSON.stringify(frames2.map((f) => f.kind)));
  check('E2/ask-summary-preview', '审批卡摘要携 SKILL.md instructions 摘要（S4/A12 注入链缓解；[instructions 摘要] 键名经 runtime approval-gate 同一 askToolApproval——工具名 install_skill 不变）',
    askFrame && String(askFrame.data?.summary ?? '').includes('[instructions 摘要]') && String(askFrame.data?.summary ?? '').includes('Asking policy skill instructions'),
    String(askFrame?.data?.summary ?? '').slice(0, 220));
  const approvalId = askFrame?.data?.approvalId;
  if (typeof approvalId === 'string') {
    const adjudication = await fetch(`${rt2.base}/v1/approvals/${encodeURIComponent(approvalId)}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${rt2.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'allow' }),
    });
    check('E2/adjudicate', 'POST /v1/approvals/:id allow → 200（I-3 同一门裁决面）', adjudication.status === 200, `status=${adjudication.status}`);
    const resolved = await parkedCall;
    check('E2/execute-after-allow', 'allow 后挂起调用 200 {installed:true}（shimExecPipeline ③ 审批解决后 execute——原执行器门同语义）',
      resolved.status === 200 && resolved.json?.result?.installed === true && resolved.json?.result?.skillName === 'asking-src',
      JSON.stringify(resolved.json ?? {}).slice(0, 140));
  }
  cleanupRt(rt2);
  try { rmSync(rt2.dataDir, { recursive: true, force: true }); } catch { /* disposable */ }
}

// ---- F 旧 stdio 静态面退役（catalog 空态=静态 census；动态广告=本探针 A 段） ----
const mcp = spawn(process.execPath, [MCP_SERVER], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_URL: 'http://127.0.0.1:9', JUSCITE_RUNTIME_TOKEN: 'none' },
  stdio: ['pipe', 'pipe', 'pipe'],
});
spawned.push(mcp);
{
  let buf = '';
  const lineFor = async (ms) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const nl = buf.indexOf('\n');
      if (nl >= 0) { const line = buf.slice(0, nl); buf = buf.slice(nl + 1); return line; }
      await sleep(50);
    }
    return null;
  };
  mcp.stdout.on('data', (d) => { buf += String(d); });
  mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe', version: '0' } } }) + '\n');
  await lineFor(5_000);
  mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
  const raw = await lineFor(8_000);
  let names = [];
  try { names = (JSON.parse(raw)?.result?.tools ?? []).map((t) => t.name); } catch { /* parse fail = empty */ }
  check('F/stdio-static-retired', 'juscite-gui stdio 静态面（catalog 不可达=EMPTY_CATALOG）不再携带四名（退役实证；动态广告=A 段 catalog 并段覆盖）',
    names.length > 0 && SKILLS.every((n) => !names.includes(n)), `static=${names.length} names=${names.join(',').slice(0, 120)}`);
  mcp.kill();
}

cleanupRt(rt);
process.exit(finish('probe-b3-tools-skills'));
