#!/usr/bin/env node
/**
 * probe-b7-catalog - B7「B4 工具目录变更」固化守卫（2026-11-16，ROADMAP B7 行）。
 *
 * 依据：ROADMAP B7「B4 工具目录变更（tool_catalog_changed + toolCatalogFingerprint）」
 *       + DoD ROADMAP.md:59「工具目录变更事件+指纹」；
 *       审计底册 .tmp-bughunt/audit/named-caliber-1.md §B1『全量目标深度』②-6
 *       「B4（tool_catalog_changed+指纹）随动」+ 逐工具形状表（目录面 = 注册进
 *       juscite-gui MCP server 的具名放行表 + 外部 MCP catalog 记录 + 技能目录）；
 *       技术储备原型只读审读：dist/contracts/events.js:138-145（考古 docs/archaeology/01-kun-shell-runtime.md，参照目录已归档 _archive-legacy/juscite-Kun版/）
 *       ToolCatalogEvent（fingerprint/toolCount/changeKind: additive|breaking/
 *       toolNames≤50/message）+ dist/cache/tool-catalog-fingerprint.js（canonical
 *       JSON 键序 + 按名排序 + sha256 前 16 hex）+ dist/loop/agent-loop.js
 *       recordToolCatalogFingerprint/isAdditiveToolCatalogChange（:4902-4930）；
 *       壳消费端实读（probes/repromats/vis-shell/AppShell.js:4437-4448/4489-4494/
 *       7497-7500：runtimeStatusFromEvent 读 fingerprint/changeKind/message，
 *       kind 归 info 档）。
 *
 * 发射语义（工单口径）：工具集变化 → 指纹变化 → tool_catalog_changed 事件；
 * refresh_skills / install_skill / MCP server 连接变化均触发；指纹不变 → 不发射。
 *
 * 守卫面：
 *   A. 指纹单元语义（dist/server/tool-catalog.js）：确定性 + 序不敏感（乱序同
 *      指纹）+ 16 hex；工具集变化（增/删/描述改/policy 改）→ 指纹变化；
 *      additive/breaking 判定（技术储备原型 isAdditiveToolCatalogChange 同构）。
 *   B. HTTP 触发面（spawnRt stub delegate + 合成技能树，零配额）：
 *      B1 GET /v1/runtime/tool-catalog 指纹诊断面（fingerprint/toolCount/
 *      toolNames/entries/lastTrigger）；B2 无线程时变更只推进基线（不假发）；
 *      B3 refresh_skills 触发 → SSE live + 重放双可见，载荷对齐技术储备原型
 *      ToolCatalogEvent（fingerprint==面值、additive、toolNames≤50 含新技能、
 *      message 含指纹）；B4 install_skill 触发同构；B5 无变化 refresh 不发射
 *      （指纹不变→不发射）；B6 内部面线程归属（显式 threadId 胜 latest）；
 *      B7 校验档（坏 trigger 400 / 未知线程 404）；B8 技能集缩减 → breaking。
 *   C. MCP server 连接变化触发（in-process 真 McpToolProvider + 假 MCP client，
 *      零配额）：C1 逐 server settle（reason=connected）→ 事件含外部工具名；
 *      C2 refreshCatalog 漂移（reason=refresh）→ additive 事件；C3 未漂移重列
 *      不钩不发；C4 callTool 失败 → reconnect 重列漂移（reason=reconnect）→
 *      breaking 事件。
 *   D. 跨进程执行器触发（真 dist/tools/mcp-server.js 子进程 + in-process
 *      runtime face）：refresh_skills / install_skill 工具调用 → 内部面回传 →
 *      runtime 重扫共享目录 → 事件落归属线程（threadId+turnId 归属）。
 *   E. 无 monitor 装配（pre-B7 rig 兜底面）：GET 面一次性计算 200；POST
 *      changed-face 具名 503 capability_unavailable（非裸错）。
 *
 * 全程零外网零配额。端口占用等 3 秒重试一次。
 *
 * Usage: node probes/probe-b7-catalog.mjs
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, sleep, spawnRt, waitReady, req, openSse, parseFrames, collectSse, cleanupRt, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const MCP_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');
const TMP = mkdtempSync(join(tmpdir(), 'juscite-b7-catalog-'));
const FIXTURE_ROOT = join(TMP, 'fixture-skills');
const USER_ROOT = join(TMP, 'user-skills');
const HEX16 = /^[0-9a-f]{16}$/;

// 合成技能树全 probe 共用（spawnRt / in-process face / mcp-server 子进程同
// 一配置解析——D2 same-source 纪律；packaged resources 树不入本轮守卫面）。
process.env.JUSCITE_SKILL_ROOTS = FIXTURE_ROOT;
process.env.JUSCITE_NATIVE_SKILL_ROOTS = FIXTURE_ROOT;
process.env.JUSCITE_USER_SKILL_ROOT = USER_ROOT;
delete process.env.JUSCITE_SKILLS;
const FIXTURE_ENV = { JUSCITE_SKILL_ROOTS: FIXTURE_ROOT, JUSCITE_NATIVE_SKILL_ROOTS: FIXTURE_ROOT, JUSCITE_USER_SKILL_ROOT: USER_ROOT };

process.on('exit', () => {
  for (const child of started) {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* disposable */ }
});

const started = [];

function writeSkill(root, folder, manifest, body) {
  const dir = join(root, folder);
  mkdirSync(dir, { recursive: true });
  if (manifest !== undefined) writeFileSync(join(dir, 'skill.json'), JSON.stringify(manifest, null, 2), 'utf8');
  writeFileSync(join(dir, 'SKILL.md'), body, 'utf8');
  return dir;
}

mkdirSync(FIXTURE_ROOT, { recursive: true });
writeSkill(FIXTURE_ROOT, 'alpha_skill', { name: 'alpha-skill', description: '目录守卫技能 A', entry: 'SKILL.md', priority: 1 }, '# Alpha\n\nB7 catalog fixture A。\n');
writeSkill(FIXTURE_ROOT, 'beta_skill', { name: 'beta-skill', description: '目录守卫技能 B', entry: 'SKILL.md', priority: 2 }, '# Beta\n\nB7 catalog fixture B。\n');
const deltaDir = writeSkill(TMP, 'delta_skill', { name: 'delta-skill', description: '安装用例技能', entry: 'SKILL.md', allowedTools: ['read'], assets: [], priority: 1 }, '# Delta\n\nB7 install 用例。\n');
const delta2Dir = writeSkill(TMP, 'echo_skill', { name: 'echo-skill', description: '执行器安装用例技能', entry: 'SKILL.md', priority: 1 }, '# Echo\n\nB7 executor install 用例。\n');

const eventsReplay = async (rt, threadId) => {
  // /v1/threads/:id/events 是 LIVE SSE（since_seq=0 先重放后驻留不结束）——
  // 重读=开流收重放爆发后主动断开（触发点先落账再应答，重放爆发必含事件）
  const state = await openSse(rt, threadId, { sinceSeq: 0 });
  const t0 = Date.now();
  while (Date.now() - t0 < 700) await sleep(100);
  state.abort();
  return parseFrames(state);
};
const catalogEvents = (frames) => frames.filter((f) => f.kind === 'tool_catalog_changed');
/** wait until the runtime monitor has a baseline (startup sync is async). */
async function waitForBaseline(rt, ms = 8000) {
  const t0 = Date.now();
  for (;;) {
    const face = await req(rt, '/v1/runtime/tool-catalog');
    if (face.status === 200 && face.json?.baselineFingerprint) return face.json;
    if (Date.now() - t0 > ms) return face.json;
    await sleep(120);
  }
}
async function spawnRtWithRetry({ port, extraEnv, label }) {
  let rt = spawnRt({ port, extraEnv });
  let ready = await waitReady(rt, 12000);
  if (!ready) {
    cleanupRt(rt);
    process.stderr.write(`[probe-b7-catalog] runtime ${label} not ready on ${port}, retry in 3s\n`);
    await sleep(3000);
    rt = spawnRt({ port, extraEnv });
    ready = await waitReady(rt, 12000);
  }
  if (!ready) throw new Error(`runtime ${label} never became ready on port ${port}`);
  return rt;
}
async function listenWithRetry(server, port, label) {
  const attempt = () =>
    new Promise((resolveAttempt, reject) => {
      const onError = (err) => { server.removeListener('listening', onListening); reject(err); };
      const onListening = () => { server.removeListener('error', onError); resolveAttempt(); };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    });
  try {
    await attempt();
  } catch (err) {
    if (err?.code !== 'EADDRINUSE') throw err;
    process.stderr.write(`[probe-b7-catalog] port ${port} busy (${label}), retry in 3s\n`);
    await sleep(3000);
    await attempt();
  }
  return port;
}

// ===========================================================================
// A. 指纹单元语义（dist/server/tool-catalog.js，逻辑即运行时真值）
// ===========================================================================
{
  const { buildToolCatalogFingerprint, isAdditiveToolCatalogChange } = await imp('server/tool-catalog.js');
  const entry = (name, extra = {}) => ({ name, kind: 'tool', source: 'runtime', ...extra });
  const base = [
    entry('load_skill', { description: 'load one skill', policy: 'auto' }),
    entry('search_skills', { description: 'search skills', policy: 'auto' }),
    entry('mcp_lawsrc_alpha_search', { description: 'law alpha', policy: 'auto', inputSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] } }),
    entry('alpha-skill', { kind: 'skill', source: 'skill:native', version: '1.0.0' }),
  ];
  const fp1 = buildToolCatalogFingerprint(base);
  const fp2 = buildToolCatalogFingerprint([...base].reverse());
  check('A1', '指纹确定性 + 序不敏感（乱序同指纹）+ 16 hex（技术储备原型 cache/tool-catalog-fingerprint.js 口径）',
    HEX16.test(fp1.fingerprint) && fp1.fingerprint === fp2.fingerprint
      && fp1.toolCount === 4 && JSON.stringify(fp1.toolNames) === JSON.stringify(['alpha-skill', 'load_skill', 'mcp_lawsrc_alpha_search', 'search_skills'])
      && fp1.toolHashes['tool:load_skill'] && fp1.toolHashes['skill:alpha-skill'],
    `fp=${fp1.fingerprint} names=${JSON.stringify(fp1.toolNames)}`);

  const withAdded = buildToolCatalogFingerprint([...base, entry('install_skill', { description: 'install', policy: 'on-request' })]);
  const withDescChanged = buildToolCatalogFingerprint(base.map((e) => (e.name === 'load_skill' ? { ...e, description: 'changed' } : e)));
  const withPolicyChanged = buildToolCatalogFingerprint(base.map((e) => (e.name === 'load_skill' ? { ...e, policy: 'on-request' } : e)));
  const withRemoved = buildToolCatalogFingerprint(base.filter((e) => e.name !== 'search_skills'));
  check('A2', '工具集变化 → 指纹变化：增条目/改描述/改 policy（B2 审批门同一真值入指纹）/删条目各得不同指纹',
    withAdded.fingerprint !== fp1.fingerprint && withDescChanged.fingerprint !== fp1.fingerprint
      && withPolicyChanged.fingerprint !== fp1.fingerprint && withPolicyChanged.fingerprint !== withDescChanged.fingerprint
      && withRemoved.fingerprint !== fp1.fingerprint,
    `added=${withAdded.fingerprint !== fp1.fingerprint} desc=${withDescChanged.fingerprint !== fp1.fingerprint} policy=${withPolicyChanged.fingerprint !== fp1.fingerprint} removed=${withRemoved.fingerprint !== fp1.fingerprint}`);

  const prev = fp1.toolHashes;
  check('A3', 'additive/breaking 判定（技术储备原型 isAdditiveToolCatalogChange 同构）：纯新增=additive；删改任一既有条目=breaking',
    isAdditiveToolCatalogChange(prev, withAdded.toolHashes) === true
      && isAdditiveToolCatalogChange(prev, withRemoved.toolHashes) === false
      && isAdditiveToolCatalogChange(prev, withDescChanged.toolHashes) === false
      && isAdditiveToolCatalogChange(prev, prev) === false,
    `add=${isAdditiveToolCatalogChange(prev, withAdded.toolHashes)} rem=${isAdditiveToolCatalogChange(prev, withRemoved.toolHashes)} mod=${isAdditiveToolCatalogChange(prev, withDescChanged.toolHashes)} same=${isAdditiveToolCatalogChange(prev, prev)}`);
}

// ===========================================================================
// B. HTTP 触发面（spawnRt stub delegate + 合成技能树）
// 技能域搬迁（2026-11-25）重锚注记：B 段 refresh/install 两路改 skills DSH 插件
// 承接面（/v1/dsh/plugin-api/api/juscite-skills-catalog/*——原 /v1/skills/*
// 已退役 404；插件路由自身回环 changed-face → skills-bridge 缝重扫 → 指纹事件
// 链路与原 /v1/skills 面同语义）。
// ===========================================================================
const rt = await spawnRtWithRetry({ port: 18985, extraEnv: FIXTURE_ENV, label: 'catalog' });
try {
  const baselineFace = await waitForBaseline(rt);
  check('B1', 'GET /v1/runtime/tool-catalog 指纹诊断面：200 {fingerprint 16hex, toolCount>0, toolNames[], entries[](kind/source), lastTrigger=startup, baselineFingerprint}',
    baselineFace && HEX16.test(baselineFace.fingerprint ?? '') && (baselineFace.toolCount ?? 0) > 0
      && Array.isArray(baselineFace.toolNames) && Array.isArray(baselineFace.entries) && baselineFace.entries.length === baselineFace.toolCount
      && baselineFace.lastTrigger === 'startup' && baselineFace.updatedAt
      && baselineFace.entries.some((e) => e.kind === 'skill' && e.source === 'skill:native' && e.name === 'alpha-skill')
      && baselineFace.entries.some((e) => e.kind === 'tool' && e.source === 'runtime'),
    `fp=${baselineFace?.fingerprint} count=${baselineFace?.toolCount} last=${baselineFace?.lastTrigger}`);

  // B2: 无线程时的变更——只推进基线，绝不假发（事件表线程作用域）
  writeSkill(FIXTURE_ROOT, 'gamma_skill', { name: 'gamma-skill', description: '无线程阶段新增', entry: 'SKILL.md', priority: 0 }, '# Gamma\n\nB2 用例。\n');
  const refresh0 = await req(rt, '/v1/dsh/plugin-api/api/juscite-skills-catalog/refresh', { method: 'POST', body: {} });
  const face0 = await req(rt, '/v1/runtime/tool-catalog');
  check('B2', '无线程 + 技能树新增 → refresh 后指纹面真值推进（baseline≠新指纹，基线随 trigger 推进，无线程不发射不崩）',
    refresh0.status === 200 && face0.status === 200 && face0.json?.fingerprint !== baselineFace.fingerprint
      && face0.json?.toolCount === baselineFace.toolCount + 1 && face0.json?.lastTrigger === 'refresh_skills',
    `before=${baselineFace.fingerprint} after=${face0.json?.fingerprint} count=${baselineFace.toolCount}->${face0.json?.toolCount}`);

  const th1 = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'b7-catalog-t1' } });
  const T1 = th1.json.id;

  // B3: refresh_skills 触发 → SSE live + 重放双可见，载荷对齐技术储备原型 ToolCatalogEvent
  const sseB3 = await openSse(rt, T1, { sinceSeq: 0 });
  writeSkill(FIXTURE_ROOT, 'eta_skill', { name: 'eta-skill', description: 'refresh 触发用例', entry: 'SKILL.md', priority: 0 }, '# Eta\n\nB3 用例。\n');
  const refresh1 = await req(rt, '/v1/dsh/plugin-api/api/juscite-skills-catalog/refresh', { method: 'POST', body: {} });
  await collectSse(rt, T1, { sinceSeq: 0 }, (fs) => fs.some((f) => f.kind === 'tool_catalog_changed'), 8000);
  sseB3.abort();
  const face1 = await req(rt, '/v1/runtime/tool-catalog');
  const liveB3 = catalogEvents(parseFrames(sseB3));
  const ev1 = catalogEvents(await eventsReplay(rt, T1));
  const e1 = ev1.at(-1);
  check('B3', 'refresh_skills 触发 → tool_catalog_changed SSE live 推送 + 重放可见；载荷对齐技术储备原型 ToolCatalogEvent：fingerprint==面值、changeKind=additive、toolCount int、toolNames≤50 含 eta-skill、message 含指纹（壳 runtimeStatusFromEvent 实读字段齐）',
    refresh1.status === 200 && ev1.length === 1 && liveB3.length === 1
      && e1?.data?.fingerprint === face1.json?.fingerprint && e1?.data?.changeKind === 'additive'
      && Number.isInteger(e1?.data?.toolCount) && e1.data.toolCount === face1.json.toolCount
      && Array.isArray(e1?.data?.toolNames) && e1.data.toolNames.length <= 50 && e1.data.toolNames.includes('eta-skill')
      && typeof e1?.data?.message === 'string' && e1.data.message.includes(face1.json.fingerprint) && e1.data.message.includes('Tool catalog changed')
      && e1?.data?.trigger === 'refresh_skills'
      && typeof e1?.data?.threadId === 'string' && e1.data.threadId === T1,
    `live=${liveB3.length} replay=${ev1.length} fp=${e1?.data?.fingerprint} names=${JSON.stringify((e1?.data?.toolNames ?? []).slice(-4))} stderr=${rt.stderr.split(String.fromCharCode(10)).filter((l) => l.includes('notification') || l.includes('skills')).slice(-4).join(' | ').slice(0, 300)}`);

  // B4: install_skill 触发（技能域搬迁重锚：插件承接面路由）。渠道声明 fixture
  // 具名归位（批7-12 #30 契约；原 /v1/skills/install 面同拒——HEAD 探针面陈旧）。
  writeFileSync(join(deltaDir, 'catalog.json'), JSON.stringify({ channel: 'public' }), 'utf8');
  const install1 = await req(rt, '/v1/dsh/plugin-api/api/juscite-skills-catalog/install', { method: 'POST', body: { source_path: deltaDir } });
  const ev2 = catalogEvents(await eventsReplay(rt, T1));
  const e2 = ev2.at(-1);
  check('B4', 'install_skill 触发 → 第二个 tool_catalog_changed：trigger=install_skill、changeKind=additive、toolNames 含 delta-skill（技能集入指纹）',
    install1.status === 200 && ev2.length === 2 && e2?.data?.trigger === 'install_skill'
      && e2?.data?.changeKind === 'additive' && Array.isArray(e2?.data?.toolNames) && e2.data.toolNames.includes('delta-skill')
      && e2?.data?.fingerprint !== e1?.data?.fingerprint,
    `n=${ev2.length} trigger=${e2?.data?.trigger} fp=${e2?.data?.fingerprint}`);

  // B5: 无变化 refresh → 指纹不变 → 不发射
  const before5 = catalogEvents(await eventsReplay(rt, T1)).length;
  const refresh5 = await req(rt, '/v1/dsh/plugin-api/api/juscite-skills-catalog/refresh', { method: 'POST', body: {} });
  const after5 = catalogEvents(await eventsReplay(rt, T1)).length;
  const face5 = await req(rt, '/v1/runtime/tool-catalog');
  check('B5', '无变化 refresh → 指纹不变 → 不发射（事件数不变 + 面指纹稳定）——指纹不变→不发射红线',
    refresh5.status === 200 && before5 === 2 && after5 === 2 && face5.json?.fingerprint === e2?.data?.fingerprint,
    `events ${before5}->${after5} fp=${face5.json?.fingerprint}`);

  // B6: 内部面线程归属——显式 threadId 胜 latest（T2 更新、归属仍落 T1）
  const th2 = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'b7-catalog-t2' } });
  const T2 = th2.json.id;
  await sleep(50); // ensure T2 updated_at >= T1 (latest-thread pick would go T2)
  writeSkill(FIXTURE_ROOT, 'zeta_skill', { name: 'zeta-skill', description: '归属用例', entry: 'SKILL.md', priority: 0 }, '# Zeta\n\nB6 用例。\n');
  const changed6 = await req(rt, '/v1/runtime/tool-catalog/changed', { method: 'POST', body: { trigger: 'refresh_skills', threadId: T1 } });
  const evT1 = catalogEvents(await eventsReplay(rt, T1));
  const evT2 = catalogEvents(await eventsReplay(rt, T2));
  const e6 = evT1.at(-1);
  check('B6', '内部 changed-face 显式 threadId=T1 → 事件落 T1（归属胜 latest）；响应 {changed,fingerprint,emittedThreadId}；T2 零事件',
    changed6.status === 200 && changed6.json?.changed === true && changed6.json?.emittedThreadId === T1
      && changed6.json?.fingerprint === e6?.data?.fingerprint && evT1.length === 3 && evT2.length === 0,
    `resp=${JSON.stringify(changed6.json ?? changed6.text).slice(0, 160)} T1=${evT1.length} T2=${evT2.length}`);

  // B7: 校验档——坏 trigger 400 validation_error；未知线程 404 not_found
  const badTrigger = await req(rt, '/v1/runtime/tool-catalog/changed', { method: 'POST', body: { trigger: 'refresh_all_skills' } });
  const unknownThread = await req(rt, '/v1/runtime/tool-catalog/changed', { method: 'POST', body: { trigger: 'refresh_skills', threadId: 'thread_missing_xyz' } });
  check('B7', '校验档：trigger 出枚举 → 400 {code:validation_error}；未知 threadId → 404 {code:not_found}（fail-closed 具名档）',
    badTrigger.status === 400 && badTrigger.json?.code === 'validation_error'
      && unknownThread.status === 404 && unknownThread.json?.code === 'not_found',
    `bad=${badTrigger.status}/${badTrigger.json?.code} unknown=${unknownThread.status}/${unknownThread.json?.code}`);

  // B8: 技能集缩减 → breaking（技术储备原型 isAdditive：无新增且既有条目缺失）。
  // 无归属触发落 latest 线程 = T2（B6 建的，比 T1 新）
  rmSync(join(USER_ROOT, 'delta_skill'), { recursive: true, force: true });
  const refresh8 = await req(rt, '/v1/dsh/plugin-api/api/juscite-skills-catalog/refresh', { method: 'POST', body: {} });
  const ev8T1 = catalogEvents(await eventsReplay(rt, T1));
  const ev8T2 = catalogEvents(await eventsReplay(rt, T2));
  const e8 = ev8T2.at(-1);
  check('B8', '技能集缩减（installed delta-skill 从用户根移除后 refresh）→ changeKind=breaking、message 含 Non-additive 政策句、toolNames 不再含 delta-skill；无归属触发落 latest 线程 T2（T1 不再增长）',
    refresh8.status === 200 && ev8T2.length === 1 && ev8T1.length === 3 && e8?.data?.changeKind === 'breaking'
      && typeof e8?.data?.message === 'string' && e8.data.message.includes('Non-additive')
      && Array.isArray(e8?.data?.toolNames) && !e8.data.toolNames.includes('delta-skill'),
    `T2=${ev8T2.length} T1=${ev8T1.length} kind=${e8?.data?.changeKind} msg=${String(e8?.data?.message ?? '').slice(0, 140)}`);
} finally {
  cleanupRt(rt);
}

// ===========================================================================
// C. MCP server 连接变化触发（in-process 真 McpToolProvider + 假 client）
// ===========================================================================
{
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { McpToolProvider } = await imp('mcp/provider.js');
  const { ToolCatalogMonitor } = await imp('server/tool-catalog.js');

  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b7-catalog-c-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  store.createThread({ id: 'thread_c', title: 'C mcp', status: 'idle', mode: 'agent' });
  let provider; // declared first - the monitor's lazy getter fires during startup sync
  const monitor = new ToolCatalogMonitor({ bus, store, getProvider: () => provider });
  await monitor.sync('startup'); // baseline BEFORE any connection (首测立基线不发)

  const ALPHA = { name: 'alpha_search', description: 'law alpha', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } };
  const BETA = { name: 'beta_tool', description: 'law beta', inputSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] } };
  let gen = 0;
  let gen1List = [ALPHA];
  const factory = async () => {
    gen += 1;
    const g = gen;
    return {
      listTools: async () => ({ tools: g === 1 ? gen1List : [ALPHA] }),
      callTool: async () => {
        if (g === 1) throw new Error('boom reconnect drill');
        return { ok: true };
      },
      close: async () => {},
    };
  };
  const hookCalls = [];
  provider = new McpToolProvider({
    config: {
      enabled: true,
      servers: { lawsrc: { enabled: true, transport: 'stdio', command: 'lawsrc-fake', args: [], headers: {}, env: {}, trustScope: 'workspace', trustedWorkspaceRoots: [], timeoutMs: 5000 } },
      search: { enabled: true, mode: 'auto', autoThresholdToolCount: 24, topKDefault: 5, topKMax: 10, minScore: 0.15, bm25: { k1: 1.2, b: 0.75 } },
    },
    clientFactory: factory,
    resolvePkulawFallbackToken: () => undefined,
    onCatalogChanged: (info) => {
      hookCalls.push(info);
      void monitor.sync('mcp_server', info);
    },
  });

  const catalogEventsOf = () => store.eventsSince('thread_c', 0).filter((e) => e.kind === 'tool_catalog_changed');
  const waitEventCount = async (n, ms = 3000) => {
    const t0 = Date.now();
    while (catalogEventsOf().length < n && Date.now() - t0 < ms) await sleep(60);
    return catalogEventsOf();
  };

  // C1: 逐 server settle → reason=connected → additive 事件。2026-11-20 批3-01
  // 注记：一方 24 静态名入放行表后全目录名 >50，事件载荷 toolNames（技术储备原型 ≤50
  // 上限的排序样本）不再触及外部名——外部名成员资格改经 provider 目录记录
  // 断言（同一真值：fingerprint 即由这些记录算出），载荷断言改钉 ≤50 上限与
  // additive/trigger 机械面。
  await provider.startInitialization();
  const evC1 = await waitEventCount(1);
  const e1 = evC1.at(-1);
  check('C1', 'MCP server 连接 settle → onCatalogChanged(reason=connected) → additive 事件（toolNames ≤50 载荷上限；外部名成员资格经 provider 记录）+ trigger=mcp_server',
    evC1.length === 1 && hookCalls[0]?.reason === 'connected' && hookCalls[0]?.serverId === 'lawsrc'
      && Array.isArray(e1?.toolNames) && e1.toolNames.length <= 50
      && provider.recordsSnapshot().some((r) => r.normalizedName === 'mcp_lawsrc_alpha_search')
      && e1?.changeKind === 'additive' && e1?.trigger === 'mcp_server' && e1?.threadId === 'thread_c',
    `hooks=${JSON.stringify(hookCalls)} n=${evC1.length} namesN=${(e1?.toolNames ?? []).length} alphaInRecords=${provider.recordsSnapshot().some((r) => r.normalizedName === 'mcp_lawsrc_alpha_search')}`);

  // C2: refreshCatalog 漂移 → reason=refresh → additive
  gen1List = [ALPHA, BETA];
  const refreshed = await provider.refreshCatalog();
  const evC2 = await waitEventCount(2);
  const e2 = evC2.at(-1);
  check('C2', 'refreshCatalog 重列漂移 → onCatalogChanged(reason=refresh) → additive 事件（beta_tool 经 provider 记录断言）；refresh 返回体 catalogDrift=true',
    evC2.length === 2 && hookCalls[1]?.reason === 'refresh' && refreshed?.catalogDrift === true
      && e2?.changeKind === 'additive' && provider.recordsSnapshot().some((r) => r.normalizedName === 'mcp_lawsrc_beta_tool'),
    `drift=${refreshed?.catalogDrift} hooks=${hookCalls.map((h) => h.reason).join(',')} kind=${e2?.changeKind} betaInRecords=${provider.recordsSnapshot().some((r) => r.normalizedName === 'mcp_lawsrc_beta_tool')}`);

  // C3: 未漂移重列 → 不钩不发（指纹不变→不发射）
  const hookCount3 = hookCalls.length;
  const refreshed3 = await provider.refreshCatalog();
  const evC3 = await waitEventCount(2);
  check('C3', '未漂移重列 → 不钩不发（hook 数不变、事件数不变、catalogDrift=false）',
    refreshed3?.catalogDrift === false && hookCalls.length === hookCount3 && evC3.length === 2,
    `drift=${refreshed3?.catalogDrift} hooks=${hookCalls.length}/${hookCount3} events=${evC3.length}`);

  // C4: callTool 失败 → reconnect 重列漂移 → reason=reconnect → breaking
  const called = await provider.callTool('lawsrc/alpha_search', {});
  const evC4 = await waitEventCount(3);
  const e4 = evC4.at(-1);
  check('C4', 'callTool 失败 → reconnect 重列（beta_tool 消失）→ onCatalogChanged(reason=reconnect) → breaking 事件；工具调用本身成功（自愈链路）',
    called?.ok === true && hookCalls.at(-1)?.reason === 'reconnect' && evC4.length === 3
      && e4?.changeKind === 'breaking' && Array.isArray(e4?.toolNames) && !e4.toolNames.includes('mcp_lawsrc_beta_tool'),
    `hooks=${hookCalls.map((h) => h.reason).join(',')} kind=${e4?.changeKind} called=${JSON.stringify(called)}`);

  await provider.close().catch(() => {});
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* sqlite handle; disposable */ }
}

// ===========================================================================
// D. 执行器触发（技能域搬迁 2026-11-25 重锚）：四工具=skills DSH 插件 EXACT-NAME
// （原 stdio mcp-server 子进程执行器随过渡件退役）——真 runtime spawn（opencode
// delegate+假内核 running turn）+ /v1/runtime/mcp/call juscite-dsh 分支：插件
// 工具执行 → JUSCITE_RUNTIME_URL 回环 /v1/runtime/tool-catalog/changed 既有面
// → 插件重扫（skills-bridge 缝）→ 指纹事件落归属线程（trigger/turnId 归属）。
// ===========================================================================
{
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b7-catalog-d-'));
  const cfgDir = join(dataDir, 'opencode-runtime', 'config');
  mkdirSync(cfgDir, { recursive: true });
  const kernelLines = [
    "const http = require('node:http');",
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    "const port = Number(process.argv[process.argv.indexOf('--port') + 1] ?? 0);",
    "try { fs.writeFileSync(path.join(process.cwd(), 'port.txt'), String(port)); } catch {}",
    "const clients = new Set();",
    "const json = (res, body) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };",
    "http.createServer((req, res) => {",
    "  if (req.url === '/global/health') return json(res, { healthy: true, version: 'b7-d-fake-kernel' });",
    "  if (req.url === '/experimental/tool/ids') return json(res, ['bash']);",
    "  if (req.url && req.url.includes('/event')) {",
    "    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });",
    "    res.write(': keepalive' + String.fromCharCode(10) + String.fromCharCode(10));",
    "    clients.add(res);",
    "    req.on('close', () => clients.delete(res));",
    "    return;",
    "  }",
    "  if (req.method === 'POST') { let b=''; req.on('data',(c)=>b+=c); req.on('end',()=>json(res,{id:'ses_1'})); return; }",
    "  res.writeHead(404); res.end('{}');",
    "}).listen(port, '127.0.0.1');",
    "setInterval(() => {}, 30000);",
  ];
  writeFileSync(join(cfgDir, 'serve'), kernelLines.join('\n'), 'utf8');
  const dshHome = join(dataDir, 'dsh-home');
  mkdirSync(join(dshHome, 'data'), { recursive: true });
  const rtD = spawnRt({
    port: 18986,
    dataDir,
    extraEnv: {
      JUSCITE_DELEGATE: 'opencode',
      JUSCITE_API_KEY: 'synthetic-b7-d-key',
      JUSCITE_OPENCODE_BIN: process.execPath,
      JUSCITE_TURN_HARD_CAP_MS: '180000',
      ...FIXTURE_ENV,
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
    },
  });
  started.push(rtD);
  const readyD = await waitReady(rtD, 300_000);
  if (readyD) {
    try {
      const bound = JSON.parse(readyD);
      if (Number.isFinite(bound?.port) && bound.port > 0) rtD.base = `http://127.0.0.1:${bound.port}`;
    } catch { /* keep */ }
  }
  const waitPool = async () => {
    const t0 = Date.now();
    while (Date.now() - t0 < 300_000) {
      if (/dsh plugins: 12 started, 0 failed, 0 skipped/.test(rtD.stderr)) return true;
      if (rtD.dead) return false;
      await sleep(150);
    }
    return false;
  };
  if (!check('D0/PRE', '真 runtime spawn 就绪 + 池 12/0/0（插件四工具在池）', Boolean(readyD) && (await waitPool()), rtD.stderr.slice(-160))) {
    cleanupRt(rtD);
    process.exit(finish('probe-b7-catalog'));
  }

  const openTurn = async (title) => {
    const thread = await req(rtD, '/v1/threads', { method: 'POST', body: { title } });
    const threadId = thread.json?.id;
    const turn = await req(rtD, `/v1/threads/${threadId}/turns`, { method: 'POST', body: { prompt: `b7 D ${title}` } });
    const turnId = turn.json?.turnId ?? null;
    const t0 = Date.now();
    while (Date.now() - t0 < 15_000) {
      const info = await req(rtD, `/v1/threads/${threadId}/turns/${turnId}`);
      const st = info.json?.status;
      if (st === 'running') break;
      if (st && st !== 'pending') break;
      await sleep(150);
    }
    return { threadId, turnId };
  };
  const callDsh = async (threadId, toolName, args, turnId) => {
    const res = await req(rtD, '/v1/runtime/mcp/call', { method: 'POST', body: { toolId: `juscite-dsh/${toolName}`, threadId, arguments: args, ...(turnId ? { turnId } : {}) } });
    return { status: res.status, json: res.json };
  };
  const waitCatalogEvent = async (threadId, ms = 10_000) => {
    const sse = await openSse(rtD, threadId, { sinceSeq: 0 });
    const t0 = Date.now();
    let frames = [];
    while (Date.now() - t0 < ms) {
      frames = parseFrames(sse);
      if (frames.some((f) => f.kind === 'tool_catalog_changed') || sse.closed) break;
      await sleep(120);
    }
    sse.abort();
    frames = parseFrames(sse);
    return frames.filter((f) => f.kind === 'tool_catalog_changed').map((f) => f.data);
  };

  try {
    // D1: 插件 refresh_skills（线程归属回传，aether-skill 靠前——事件 toolNames
    // 沿技术储备原型 ≤50 截断，靠后名字会被切片裁掉，不进断言）。
    writeSkill(FIXTURE_ROOT, 'aether_skill', { name: 'aether-skill', description: '执行器 refresh 用例', entry: 'SKILL.md', priority: 0 }, '# Aether\n\nD1 用例。\n');
    const t1 = await openTurn('b7-d1');
    const refresh = await callDsh(t1.threadId, 'refresh_skills', {}, t1.turnId);
    const refreshRes = refresh.json?.result ?? {};
    const evD1 = await waitCatalogEvent(t1.threadId);
    const d1 = evD1.at(-1);
    check('D1', '执行器 refresh_skills（插件 EXACT-NAME 经 mcp/call dsh 分支）：refreshed:true + aether-skill 可见；回环 changed-face → 插件重扫 → 事件落归属线程（trigger/turnId= sighting turn、toolNames 含 aether-skill）',
      refresh.status === 200 && refreshRes.refreshed === true
        && Array.isArray(refreshRes.skillNames) && refreshRes.skillNames.includes('aether-skill')
        && evD1.length >= 1 && d1?.trigger === 'refresh_skills' && d1?.changeKind === 'additive'
        && d1?.turnId === t1.turnId && Array.isArray(d1?.toolNames) && d1.toolNames.includes('aether-skill'),
      `refreshed=${refreshRes.refreshed} n=${evD1.length} trigger=${d1?.trigger} kind=${d1?.changeKind} turnId=${d1?.turnId === t1.turnId} names=${JSON.stringify((d1?.toolNames ?? []).filter((n) => n.endsWith('-skill')))}`);

    // D2: 插件 install_skill（approval policy auto → on-request 工具 whitelist-fallback
    // 直通）。既存漂移归位具名（2026-11-25）：delta2Dir 原无 catalog.json 渠道声明
    // ——批7-12 #30 契约落地后无声明源本就拒装（HEAD 探针面陈旧），随本批补声明
    // fixture（契约面=probe-b7-12 I 段守卫）。
    writeFileSync(join(delta2Dir, 'catalog.json'), JSON.stringify({ channel: 'public' }), 'utf8');
    const t2 = await openTurn('b7-d2');
    const install = await callDsh(t2.threadId, 'install_skill', { source_path: delta2Dir }, t2.turnId);
    const installRes = install.json?.result ?? {};
    const evD2 = await waitCatalogEvent(t2.threadId);
    const d2 = evD2.at(-1);
    check('D2', '执行器 install_skill：installed:true（echo-skill 入用户根）；事件 trigger=install_skill 落 t2 线程、turnId 归属、toolNames 含 echo-skill',
      install.status === 200 && installRes.installed === true && installRes.skillName === 'echo_skill'
        && existsSync(join(USER_ROOT, 'echo_skill'))
        && evD2.length >= 1 && d2?.trigger === 'install_skill' && d2?.turnId === t2.turnId
        && Array.isArray(d2?.toolNames) && d2.toolNames.includes('echo-skill'),
      `installed=${installRes.installed} n=${evD2.length} turnId=${d2?.turnId}/${t2.turnId} userRoot=${existsSync(join(USER_ROOT, 'echo_skill'))}`);

    cleanupRt(rtD);
  } finally {
    try { cleanupRt(rtD); } catch { /* disposable */ }
    try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* sqlite handle; disposable */ }
  }
}

// ===========================================================================
// E. 无 monitor 装配（pre-B7 rig 兜底面：一次性计算 + 具名 503）
// ===========================================================================
{
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { createHttpServer } = await imp('server/http-server.js');

  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b7-catalog-e-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const server = createHttpServer({
    config: { host: '127.0.0.1', port: 18987, dataDir, insecure: true, token: '', approvalPolicy: 'auto', startedAt: new Date() },
    store, bus, turns: undefined, servedModel: 'glm-5.3-flash',
  });
  await listenWithRetry(server, 18987, 'catalog-nomon');
  const base = 'http://127.0.0.1:18987';
  const jfetch = async (path, opts = {}) => {
    const res = await fetch(base + path, { ...opts, ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}), headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20000) });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* keep text */ }
    return { status: res.status, json };
  };
  try {
    const face = await jfetch('/v1/runtime/tool-catalog');
    const changed = await jfetch('/v1/runtime/tool-catalog/changed', { method: 'POST', body: { trigger: 'refresh_skills' } });
    check('E1', '无 monitor 装配兜底面：GET /v1/runtime/tool-catalog 一次性计算 200（fingerprint/toolCount/entries 真值；skills-bridge 插件投影缺席=skills 段诚实空——直构 http-server 无插件宿主）；POST changed-face 具名 503 {code:capability_unavailable}（非裸错非假发）',
      face.status === 200 && HEX16.test(face.json?.fingerprint ?? '') && (face.json?.toolCount ?? 0) > 0
        && Array.isArray(face.json?.entries) && !face.json.entries.some((e) => e.kind === 'skill')
        && changed.status === 503 && changed.json?.code === 'capability_unavailable',
      `face=${face.status}/${face.json?.fingerprint} changed=${changed.status}/${changed.json?.code}`);
  } finally {
    await new Promise((r) => server.close(r));
    try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* disposable */ }
  }
}

process.exit(finish('probe-b7-catalog'));
