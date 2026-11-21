#!/usr/bin/env node
/**
 * probe-b3-tools-skills - B3 技能四工具固化守卫（2026-11-15）。
 *
 * 守卫面（工单「技能四工具」①②③④；验收底册
 * .tmp-bughunt/audit/named-caliber-1.md §B1 逐工具形状表 + 『全量目标深度』）：
 *   A. 静态语义：四名具名放行（裸名/自家 juscite-gui_ 前缀）+ delegate
 *      restrictedTools 同步；policy 面（search/load/refresh=auto 在 asking
 *      策略下不挂审批门，install=on-request 挂；untrusted 仍全挂）。
 *   B. 真实数据源 resources/skills（原版 93 顶层技能树，只读）：经真实
 *      tools/mcp-server.js stdio 进程 + 真实 runtime HTTP 面 + 真实
 *      OpenCodeDelegate（假内核 client）走模型调用链，逐字段断言
 *      search_skills / load_skill / refresh_skills 输出形状。
 *   C. 合成技能树（105 bulk + beta/alpha/broken）：limit 默认 20/上限 100/
 *      下限 1 的精确断言、refresh_skills 全字段（roots/discoveredSkills/
 *      skillNames/validationErrors）、load_skill 命中 allowedTools+
 *      instructions、install_skill 原版语义（复制到用户根、重复拒装、
 *      overwrite 覆盖、非法源 isError）与 §11 >8000 截断；批7-12 #30 起源须
 *      自带 catalog.json 渠道声明（public|controlled，无声明拒装 fail-closed，
 *      C6b 负向断言；同构跑路版 F94 CATALOG_MARKER）。
 *   D. policy 字段接 B2 审批门（真实 mcp-server + on-request 运行时）：
 *      auto 工具不挂起；install_skill 挂起→allow 执行 / deny 拒执行；
 *      S4/A12 注入链缓解：审批卡 summary 携 SKILL.md instructions 摘要
 *      （D4 正常预览 / D5 缺失 fail-soft 具名降级；issue #13 件5）。
 *
 * 运行：node probes/probe-b3-tools-skills.mjs（端口冲突等 3 秒重试一次）
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, sleep, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const MCP_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');
const REAL_SKILL_ROOT = join(REPO_ROOT, 'packaging', 'out', 'app-dir', 'resources', 'skills');
const SKILLS = ['search_skills', 'load_skill', 'refresh_skills', 'install_skill'];
const TMP = mkdtempSync(join(tmpdir(), 'juscite-b3-skills-probe-'));
const started = [];

process.on('exit', () => {
  for (const child of started) {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* disposable */ }
});

if (!existsSync(MCP_ENTRY)) {
  check('PRE-0', 'mcp-server.js built（npm run build / tsc）', false, MCP_ENTRY);
  process.exit(finish('probe-b3-tools-skills'));
}

// ===========================================================================
// A. static semantics: allow-list names + policy face + restriction map
// ===========================================================================
{
  const allow = await imp('server/tool-allowlist.js');
  check('A1', '四名同步进具名放行表（裸名 + juscite-gui_ 前缀名均放行）',
    SKILLS.every((n) => allow.isAllowedToolId(n) === true && allow.isAllowedToolId(`juscite-gui_${n}`) === true),
    SKILLS.filter((n) => !(allow.isAllowedToolId(n) && allow.isAllowedToolId(`juscite-gui_${n}`))).join(',') || '4/4');
  check('A2', 'policy 面：auto 三工具 on-request 不挂门 / install on-request 挂门 / untrusted 全挂门',
    allow.toolPolicyFace('search_skills', 'on-request') === 'whitelist-fallback'
      && allow.toolPolicyFace('load_skill', 'on-request') === 'whitelist-fallback'
      && allow.toolPolicyFace('refresh_skills', 'suggest') === 'whitelist-fallback'
      && allow.toolPolicyFace('install_skill', 'on-request') === 'approval-gate'
      && SKILLS.every((n) => allow.toolPolicyFace(n, 'untrusted') === 'approval-gate'),
    JSON.stringify(Object.fromEntries(SKILLS.map((n) => [n, allow.toolPolicyFace(n, 'on-request')]))));
  check('A3', 'GUI 面不回退：create_goal on-request 仍 approval-gate，user_input 仍 gui-gate',
    allow.toolPolicyFace('juscite-gui_create_goal', 'on-request') === 'approval-gate'
      && allow.toolPolicyFace('juscite-gui_user_input', 'on-request') === 'gui-gate',
    '');

  const { makeRig } = await import('./rig.mjs');
  const rig = await makeRig();
  try {
    rig.client.toolIds = async () => [...SKILLS.map((n) => `juscite-gui_${n}`), 'bash'];
    rig.turns.startTurn(rig.thread.id, { prompt: 'b3 skills whitelist' });
    await sleep(250);
    const tools = rig.calls.promptAsync[0]?.tools ?? {};
    check('A4', 'delegate 每请求 restrictedTools：四技能工具放行、内置照拒（逐 id 无漏网）',
      SKILLS.every((n) => tools[`juscite-gui_${n}`] === true) && tools.bash === false,
      JSON.stringify(tools));
  } finally {
    rig.done();
  }
}

// ===========================================================================
// helpers: real runtime HTTP face + real MCP stdio client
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
    process.stderr.write(`[probe-b3-tools-skills] port ${port} busy (${label}), retry in 3s\n`);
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
  const { createHttpServer } = await imp('server/http-server.js');

  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b3-skills-rt-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const gate = new ApprovalGate(store, bus, { timeoutMs: 10000 });
  const guiTools = new GuiToolContext();
  let handler = null;
  const fakeClient = {
    ensurePump: async () => {},
    onEvent: (h) => {
      handler = h;
      return () => {
        handler = null;
      };
    },
    sessionCreate: async () => 'ses_b3_skills',
    sessionPromptAsync: async () => {},
    sessionAbort: async () => {},
    sessionPermissionReply: async () => {},
    toolIds: async () => SKILLS.map((n) => `juscite-gui_${n}`),
    health: async () => ({ healthy: true }),
    providers: async () => ({}),
  };
  const sidecar = {
    ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
    getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
  };
  const delegate = new OpenCodeDelegate(sidecar, fakeClient, { guiTools, approvalGate: gate }, store);
  const turns = new TurnManager(store, bus, delegate, approvalPolicy);
  const server = createHttpServer({
    config: { host: '127.0.0.1', port, dataDir, insecure: true, token: '', approvalPolicy, startedAt: new Date() },
    store,
    bus,
    turns,
    servedModel: 'glm-5.3-flash',
    guiTools,
    gate,
  });
  await listenWithRetry(server, port, label);

  let partSeq = 0;
  let threadSeq = 0;
  return {
    base: `http://127.0.0.1:${port}`,
    store,
    bus,
    turns,
    gate,
    guiTools,
    /** Start a real running turn (context records need one - fail-closed). */
    async startTurn() {
      const threadId = `thread_b3_skills_${label}_${++threadSeq}`;
      store.createThread({ id: threadId, title: `b3 skills ${label}`, status: 'idle', mode: 'agent' });
      const turn = turns.startTurn(threadId, { prompt: 'b3 skills probe' });
      await sleep(250);
      return { threadId, turn };
    },
    /** Live kernel order: tool part sighting, THEN the MCP call. */
    pushToolPart(tool) {
      handler?.({
        type: 'message.part.updated',
        properties: {
          sessionID: 'ses_b3_skills',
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
      const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe-b3-skills', version: '0' } });
      notify('notifications/initialized', {});
      return init;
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

async function waitApproval(face, threadId, notId, ms = 6000) {
  const t0 = Date.now();
  for (;;) {
    const ev = face.store
      .eventsSince(threadId, 0)
      .filter((e) => e.kind === 'approval_requested')
      .at(-1);
    if (ev && ev.approvalId !== notId) return ev;
    if (Date.now() - t0 > ms) return undefined;
    await sleep(100);
  }
}

async function decide(face, approvalId, decision) {
  const res = await fetch(`${face.base}/v1/approvals/${approvalId}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ decision }),
    signal: AbortSignal.timeout(5000),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const isTriple = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string');
const isTriggers = (value) =>
  Boolean(value) && typeof value === 'object' && isTriple(value.commands) && isTriple(value.promptPatterns) && isTriple(value.fileTypes);

// ===========================================================================
// B. real data source (read-only resources/skills) through the real MCP server
// ===========================================================================
const faceAuto = await makeFace(18980, 'auto', 'real');
const mcpReal = spawnMcp(faceAuto);
const autoTurn = await faceAuto.startTurn();
try {
  const init = await mcpReal.init();
  check('B0', 'MCP initialize（juscite-gui）+ 真实技能树就位（只读引用）',
    init.result?.serverInfo?.name === 'juscite-gui' && existsSync(REAL_SKILL_ROOT),
    `${init.result?.serverInfo?.name ?? init.error} root=${REAL_SKILL_ROOT}`);
  const list = await mcpReal.rpc('tools/list', {});
  const tools = list.result?.tools ?? [];
  const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
  check('B1', 'tools/list 四技能工具在册（与原版输入 schema：search query/limit、load skill_id 必填、install source_path 必填、refresh 无参）',
    SKILLS.every((n) => Boolean(byName[n]))
      && byName.search_skills?.inputSchema?.properties?.query?.type === 'string'
      && byName.search_skills?.inputSchema?.properties?.limit?.type === 'number'
      && byName.search_skills?.inputSchema?.required === undefined
      && JSON.stringify(byName.load_skill?.inputSchema?.required) === JSON.stringify(['skill_id'])
      && JSON.stringify(byName.install_skill?.inputSchema?.required) === JSON.stringify(['source_path'])
      && byName.refresh_skills?.inputSchema?.properties && Object.keys(byName.refresh_skills.inputSchema.properties).length === 0,
    `tools=${tools.length} names=${Object.keys(byName).join(',')}`);

  const { threadId } = autoTurn;
  faceAuto.pushToolPart('search_skills');
  const search = await mcpReal.callTool('search_skills', { query: '行政裁量' });
  const match = search.parsed?.matches?.[0];
  check('B2', 'search_skills 真实调用：envelope{enabled,discoveredSkills,matches,validationErrors} 逐字段 + match{id,name,source,legacy,score,reason,triggers}',
    !search.isError && search.parsed?.enabled === true
      && typeof search.parsed?.discoveredSkills === 'number' && search.parsed.discoveredSkills >= 93
      && Array.isArray(search.parsed?.matches) && search.parsed.matches.length === 1
      && Array.isArray(search.parsed?.validationErrors)
      && match?.id === 'administrative-value-judgment'
      && typeof match?.name === 'string'
      && match?.source === 'native' && match?.legacy === false
      && typeof match?.score === 'number' && match.score >= 500
      && String(match?.reason).startsWith('pattern:')
      && isTriggers(match?.triggers) && match.triggers.commands.includes('/adminvalue'),
    JSON.stringify({ discovered: search.parsed?.discoveredSkills, match, err: search.rpcError }));

  faceAuto.pushToolPart('search_skills');
  const searchCapped = await mcpReal.callTool('search_skills', { query: '', limit: 1000 });
  check('B3', 'search_skills 100 候选 >100KB 清单降级计数摘要（§11 guardrail ②：不把 1.7MB 型目录灌进上下文）',
    !searchCapped.isError
      && searchCapped.parsed?.matches?.count === 100 && searchCapped.parsed.matches.truncated === true
      && String(searchCapped.parsed.matches.note).includes('§11 护栏')
      && searchCapped.parsed?.discoveredSkills >= 93,
    JSON.stringify(searchCapped.parsed?.matches));

  faceAuto.pushToolPart('load_skill');
  const loaded = await mcpReal.callTool('load_skill', { skill_id: 'ocr-extraction' });
  check('B4', 'load_skill 命中：{id,name,source,legacy,allowedTools,instructions} 逐字段（真实 ocr-extraction，allowedTools 非空）',
    !loaded.isError && loaded.parsed?.id === 'ocr-extraction'
      && typeof loaded.parsed?.name === 'string'
      && loaded.parsed?.source === 'native' && loaded.parsed?.legacy === false
      && Array.isArray(loaded.parsed?.allowedTools) && loaded.parsed.allowedTools.includes('read')
      && typeof loaded.parsed?.instructions === 'string' && loaded.parsed.instructions.includes('Active Skill:')
      && loaded.parsed.instructions.includes('Juscite Skill Execution Contract:')
      && loaded.parsed?.found === undefined,
    JSON.stringify({ id: loaded.parsed?.id, allowedTools: loaded.parsed?.allowedTools, instrLen: loaded.parsed?.instructions?.length }));

  faceAuto.pushToolPart('load_skill');
  const missed = await mcpReal.callTool('load_skill', { skill_id: '行政裁量' });
  check('B5', 'load_skill 未命中：{found:false,requestedSkillId,message,suggestions≤5}（suggestions 含真实候选）',
    !missed.isError && missed.parsed?.found === false
      && missed.parsed?.requestedSkillId === '行政裁量'
      && typeof missed.parsed?.message === 'string'
      && Array.isArray(missed.parsed?.suggestions) && missed.parsed.suggestions.length > 0 && missed.parsed.suggestions.length <= 5
      && missed.parsed.suggestions.every((s) => typeof s.id === 'string' && typeof s.name === 'string')
      && missed.parsed.suggestions.some((s) => s.id === 'administrative-value-judgment'),
    JSON.stringify(missed.parsed?.suggestions));

  faceAuto.pushToolPart('refresh_skills');
  const refresh = await mcpReal.callTool('refresh_skills', {});
  const discovered = Number(/"discoveredSkills":(\d+)/.exec(refresh.raw ?? '')?.[1]);
  check('B6', 'refresh_skills 真实树：refreshed/enabled/roots/discoveredSkills/validationErrors 字段在位（§11 截断后仍可读头尾）',
    !refresh.isError
      && refresh.raw.includes('"refreshed":true') && refresh.raw.includes('"enabled":true')
      && refresh.raw.includes('"roots":[') && refresh.raw.includes('resources')
      && Number.isFinite(discovered) && discovered >= 93
      && refresh.raw.includes('"validationErrors":['),
    `discovered=${discovered} rawLen=${refresh.raw?.length}`);
} finally {
  mcpReal.child.kill('SIGKILL');
}

// ===========================================================================
// C. fixture tree: exact limit / refresh fields / load / install semantics
// ===========================================================================
const FIXTURE_ROOT = join(TMP, 'fixture-skills');
const USER_ROOT = join(TMP, 'user-skills');
mkdirSync(FIXTURE_ROOT, { recursive: true });

function writeSkill(root, folder, manifest, body) {
  const dir = join(root, folder);
  mkdirSync(dir, { recursive: true });
  if (manifest !== undefined) writeFileSync(join(dir, 'skill.json'), JSON.stringify(manifest, null, 2), 'utf8');
  writeFileSync(join(dir, 'SKILL.md'), body, 'utf8');
  return dir;
}

// 105 bulk packages drive the default-20 / max-100 / min-1 limit contract
for (let i = 0; i < 105; i++) {
  const id = `bulk-${String(i).padStart(3, '0')}`;
  writeSkill(FIXTURE_ROOT, `bulk_${String(i).padStart(3, '0')}`, { name: id, description: `bulk fixture ${i}`, entry: 'SKILL.md', priority: 0 }, `# ${id}\n\nbulk fixture body ${i}\n`);
}
writeSkill(
  FIXTURE_ROOT,
  'beta_skill',
  {
    name: 'beta-skill',
    description: 'Beta 合成技能',
    version: '1.0.0',
    entry: 'SKILL.md',
    triggers: { commands: ['/beta'], promptPatterns: ['beta 用例'], fileTypes: ['.docx'] },
    allowedTools: ['read', 'write'],
    assets: [],
    priority: 3,
  },
  '# Beta\n\nBeta 合成技能正文（load_skill 命中用例）。\n',
);
writeSkill(FIXTURE_ROOT, 'alpha_legacy', undefined, '---\nid: alpha-legacy\nname: 遗产技能\ndescription: 测试用 legacy 技能\n---\n\n# Alpha\n\nLegacy 正文。\n');
// invalid manifest + no SKILL.md -> one validation error (original discovery contract)
mkdirSync(join(FIXTURE_ROOT, 'broken_skill'), { recursive: true });
writeFileSync(join(FIXTURE_ROOT, 'broken_skill', 'skill.json'), '{ this is not json', 'utf8');

const installSource = join(TMP, 'delta_skill');
writeSkill(TMP, 'delta_skill', { name: 'delta-skill', description: '安装用例技能', entry: 'SKILL.md', allowedTools: ['read'], assets: [], priority: 1 }, '# Delta\n\n安装后立即可加载。\n');
// 批7-12 #30 渠道声明契约：install 源必须自带 catalog.json 渠道声明（public|controlled），
// 无声明 = 拒装 fail-closed（同构跑路版 F94 CATALOG_MARKER）
writeFileSync(join(installSource, 'catalog.json'), JSON.stringify({ catalog_id: 'probe-delta', channel: 'public' }, null, 2), 'utf8');
const undeclaredSource = join(TMP, 'undeclared_skill');
writeSkill(TMP, 'undeclared_skill', { name: 'undeclared-skill', description: '无渠道声明用例', entry: 'SKILL.md', allowedTools: [], assets: [], priority: 1 }, '# Undeclared\n\n无 catalog.json 渠道声明。\n');

const fixtureEnv = {
  JUSCITE_SKILL_ROOTS: FIXTURE_ROOT,
  JUSCITE_NATIVE_SKILL_ROOTS: FIXTURE_ROOT,
  JUSCITE_USER_SKILL_ROOT: USER_ROOT,
};
// catalog-layer clamp proof: 100-match output itself is §11-truncated on the
// wire, so the max bound is asserted on the same compiled search() the tool uses
const { SkillCatalog } = await imp('tools/skill-catalog.js');
const fixtureCatalog = new SkillCatalog({ roots: [FIXTURE_ROOT], nativeRoots: [FIXTURE_ROOT], userSkillRoot: USER_ROOT, legacySkillMd: true });
await fixtureCatalog.refresh();
const maxClamped = fixtureCatalog.search({ limit: 1000 }).length;
const mcpFixture = spawnMcp(faceAuto, fixtureEnv);
try {
  await mcpFixture.init();
  const { threadId } = autoTurn;

  faceAuto.pushToolPart('search_skills');
  const def = await mcpFixture.callTool('search_skills', { query: '' });
  faceAuto.pushToolPart('search_skills');
  const floor = await mcpFixture.callTool('search_skills', { query: '', limit: 0 });
  check('C1', 'search_skills limit 契约：默认 20 / 上限 100 / 下限 1（clampLimit 原版语义）',
    !def.isError && def.parsed?.matches?.length === 20
      && maxClamped === 100
      && floor.parsed?.matches?.length === 1
      && def.parsed.matches.every((m) => typeof m.score === 'number' && m.reason === 'list' && isTriggers(m.triggers)),
    `default=${def.parsed?.matches?.length} max=${maxClamped} min=${floor.parsed?.matches?.length}`);

  faceAuto.pushToolPart('refresh_skills');
  const refreshed = await mcpFixture.callTool('refresh_skills', {});
  check('C2', 'refresh_skills 字段：{refreshed,enabled,roots,discoveredSkills,skillNames,validationErrors}（107 有效 + 1 坏包）',
    !refreshed.isError && refreshed.parsed?.refreshed === true && refreshed.parsed?.enabled === true
      && Array.isArray(refreshed.parsed?.roots) && refreshed.parsed.roots.includes(FIXTURE_ROOT)
      && refreshed.parsed?.discoveredSkills === 107
      && Array.isArray(refreshed.parsed?.skillNames) && refreshed.parsed.skillNames.length === 107
      && Array.isArray(refreshed.parsed?.validationErrors) && refreshed.parsed.validationErrors.length === 1
      && String(refreshed.parsed.validationErrors[0]?.message).length > 0,
    JSON.stringify({ count: refreshed.parsed?.discoveredSkills, errors: refreshed.parsed?.validationErrors }));

  faceAuto.pushToolPart('load_skill');
  const beta = await mcpFixture.callTool('load_skill', { skill_id: 'beta-skill' });
  faceAuto.pushToolPart('load_skill');
  const alpha = await mcpFixture.callTool('load_skill', { skill_id: 'alpha-legacy' });
  check('C3', 'load_skill 命中形状：manifest 技能 allowedTools 原样、legacy 技能 triggers 空/allowedTools 空 + instructions',
    !beta.isError && beta.parsed?.id === 'beta-skill' && beta.parsed?.legacy === false
      && JSON.stringify(beta.parsed?.allowedTools) === JSON.stringify(['read', 'write'])
      && typeof beta.parsed?.instructions === 'string' && beta.parsed.instructions.includes('Beta 合成技能正文')
      && !alpha.isError && alpha.parsed?.id === 'alpha-legacy' && alpha.parsed?.legacy === true
      && Array.isArray(alpha.parsed?.allowedTools) && alpha.parsed.allowedTools.length === 0
      && typeof alpha.parsed?.instructions === 'string' && alpha.parsed.instructions.includes('Legacy 正文'),
    JSON.stringify({ beta: beta.parsed?.allowedTools, alphaLegacy: alpha.parsed?.legacy }));

  faceAuto.pushToolPart('install_skill');
  const installed = await mcpFixture.callTool('install_skill', { source_path: installSource });
  check('C4', 'install_skill 原版语义：复制到用户根并立即可见（installed/skillName/sourcePath/targetPath/userSkillRoot/discoveredSkills/roots）',
    !installed.isError && installed.parsed?.installed === true
      && installed.parsed?.skillName === 'delta_skill'
      && installed.parsed?.sourcePath === installSource
      && installed.parsed?.targetPath === join(USER_ROOT, 'delta_skill')
      && installed.parsed?.userSkillRoot === USER_ROOT
      && installed.parsed?.discoveredSkills === 108
      && Array.isArray(installed.parsed?.roots) && installed.parsed.roots.includes(USER_ROOT),
    JSON.stringify(installed.parsed));

  faceAuto.pushToolPart('load_skill');
  const installedLoad = await mcpFixture.callTool('load_skill', { skill_id: 'delta-skill' });
  check('C5', 'install 后 load_skill 立即命中（新技能 id 索引在位）',
    !installedLoad.isError && installedLoad.parsed?.id === 'delta-skill' && installedLoad.parsed?.source === 'supplemental',
    JSON.stringify({ id: installedLoad.parsed?.id, source: installedLoad.parsed?.source }));

  faceAuto.pushToolPart('install_skill');
  const duplicate = await mcpFixture.callTool('install_skill', { source_path: installSource });
  faceAuto.pushToolPart('install_skill');
  const overwritten = await mcpFixture.callTool('install_skill', { source_path: installSource, overwrite: true });
  faceAuto.pushToolPart('install_skill');
  const invalidSource = await mcpFixture.callTool('install_skill', { source_path: join(TMP, 'no-such-skill-dir') });
  check('C6', 'install_skill 反例：重复拒装 isError / overwrite:true 覆盖成功 / 非法源 isError 且具名',
    duplicate.isError === true && String(duplicate.parsed?.error).includes('already installed')
      && !overwritten.isError && overwritten.parsed?.installed === true
      && invalidSource.isError === true && String(invalidSource.parsed?.error).includes('not a valid skill directory'),
    JSON.stringify({ dup: duplicate.parsed, invalid: invalidSource.parsed }));

  // 批7-12 #30 渠道声明契约（同构跑路版 F94）：无 catalog.json 渠道声明 = 拒装 fail-closed
  faceAuto.pushToolPart('install_skill');
  const undeclared = await mcpFixture.callTool('install_skill', { source_path: undeclaredSource });
  check('C6b', 'install_skill 渠道声明契约：无 catalog.json 声明的源具名拒装（fail-closed），不落用户根',
    undeclared.isError === true && String(undeclared.parsed?.error).includes('channel declaration')
      && !existsSync(join(USER_ROOT, 'undeclared_skill')),
    JSON.stringify(undeclared.parsed));

  // §11 guardrail: a 20KB instruction must be truncated with the named marker
  writeSkill(FIXTURE_ROOT, 'huge_skill', { name: 'huge-skill', entry: 'SKILL.md' }, `# huge\n\n${'X'.repeat(20_000)}\n`);
  faceAuto.pushToolPart('refresh_skills');
  await mcpFixture.callTool('refresh_skills', {});
  faceAuto.pushToolPart('load_skill');
  const huge = await mcpFixture.callTool('load_skill', { skill_id: 'huge-skill' });
  check('C7', '§11 护栏：超大 instructions >8000 字符 → 头4000+尾1000+省略标注（模型线材不超限）',
    !huge.isError && typeof huge.raw === 'string' && huge.raw.length <= 8000 && huge.raw.includes('§11 护栏') && huge.raw.includes('"instructions"'),
    `rawLen=${huge.raw?.length}`);
} finally {
  mcpFixture.child.kill('SIGKILL');
}

// ===========================================================================
// D. policy -> B2 approval gate (on-request runtime, real MCP executor)
// ===========================================================================
const faceAsk = await makeFace(18981, 'on-request', 'ask');
const ASK_USER_ROOT = join(TMP, 'ask-user-skills');
const mcpAsk = spawnMcp(faceAsk, {
  JUSCITE_SKILL_ROOTS: FIXTURE_ROOT,
  JUSCITE_NATIVE_SKILL_ROOTS: FIXTURE_ROOT,
  JUSCITE_USER_SKILL_ROOT: ASK_USER_ROOT,
});
try {
  await mcpAsk.init();
  const { threadId } = await faceAsk.startTurn();

  faceAsk.pushToolPart('search_skills');
  const autoCall = await mcpAsk.callTool('search_skills', { query: 'beta' });
  const autoAsked = faceAsk.store.eventsSince(threadId, 0).some((e) => e.kind === 'approval_requested' && e.toolName === 'search_skills');
  check('D1', 'policy=auto（search_skills）在 on-request 下不挂审批门（原版 defineTool 语义），直接返回',
    !autoCall.isError && Array.isArray(autoCall.parsed?.matches) && autoAsked === false,
    `asked=${autoAsked} err=${autoCall.rpcError ?? ''}`);

  faceAsk.pushToolPart('install_skill');
  const allowPending = mcpAsk.callTool('install_skill', { source_path: installSource });
  const asked = await waitApproval(faceAsk, threadId, undefined);
  let settledEarly = false;
  allowPending.then(() => {
    settledEarly = true;
  });
  await sleep(250);
  const heldAtGate = settledEarly === false; // snapshot BEFORE adjudication
  const allowed = asked ? await decide(faceAsk, asked.approvalId, 'allow') : { status: 0 };
  const allowResult = await allowPending;
  check('D2', 'policy=on-request（install_skill）挂 B2 审批门：approval_requested 携实参 → 裁决前挂起 → allow 后执行',
    Boolean(asked) && asked?.toolName === 'install_skill' && String(asked?.summary).includes('delta_skill')
      && heldAtGate && allowed.status === 200
      && !allowResult.isError && allowResult.parsed?.installed === true,
    JSON.stringify({ asked: asked ?? null, heldAtGate, allowed: allowed.status, result: allowResult.parsed }));

  faceAsk.pushToolPart('install_skill');
  const denyPending = mcpAsk.callTool('install_skill', { source_path: installSource, overwrite: true });
  const asked2 = await waitApproval(faceAsk, threadId, asked?.approvalId);
  const denied = asked2 ? await decide(faceAsk, asked2.approvalId, 'deny') : { status: 0 };
  const denyResult = await denyPending;
  check('D3', 'deny 裁决 → 工具不执行，isError 具名拒绝（approval-gate fail-closed）',
    Boolean(asked2) && denied.status === 200
      && denyResult.isError === true && String(denyResult.parsed?.error).includes('not approved'),
    JSON.stringify({ asked: asked2 ?? null, denied: denied.status, result: denyResult.parsed }));

  // S4/A12（issue #13 件5）：install_skill 审批卡携 SKILL.md instructions 摘要——
  // 注入链人工闸信息面从「只显路径」升级为「路径+有界正文预览」。
  check('D4', 'S4 注入链缓解：install_skill 审批卡 summary 携 [instructions 摘要]（SKILL.md 正文有界预览，不只路径）',
    Boolean(asked) && String(asked?.summary).includes('[instructions 摘要]')
      && String(asked?.summary).includes('安装后立即可加载'),
    String(asked?.summary).slice(0, 200));

  const noMdSource = join(TMP, 'no-skill-md-dir');
  mkdirSync(noMdSource, { recursive: true });
  faceAsk.pushToolPart('install_skill');
  const mdPending = mcpAsk.callTool('install_skill', { source_path: noMdSource });
  const asked3 = await waitApproval(faceAsk, threadId, asked2?.approvalId);
  const denied3 = asked3 ? await decide(faceAsk, asked3.approvalId, 'deny') : { status: 0 };
  const mdResult = await mdPending;
  check('D5', 'S4 fail-soft：SKILL.md 缺失 → 摘要降级具名不可读注记（ask 不崩，deny 照常拒执行）',
    Boolean(asked3) && String(asked3?.summary).includes('[instructions 摘要不可读')
      && denied3.status === 200 && mdResult.isError === true,
    String(asked3?.summary).slice(0, 200));
} finally {
  mcpAsk.child.kill('SIGKILL');
}

await faceAuto.close();
await faceAsk.close();
process.exit(finish('probe-b3-tools-skills'));
