#!/usr/bin/env node
/**
 * probe-b4-d2-skills - D2 技能管理固化守卫（2026-11-16，ROADMAP B4）。
 *
 * 验收底册：.tmp-bughunt/audit/named-caliber-2.md §4 D2『全量目标深度』
 * + named-caliber-1.md §B1 逐工具形状表（skills 组）。
 *
 * 守卫面：
 *   A. 静态语义：HTTP /v1/skills 面与 juscite-gui MCP 技能四工具同源
 *      （同一 sharedSkillCatalog 访问器；进程内同实例，跨进程同配置解析）；
 *      四名具名放行 + policy 面不回退（D2 不许与工具面脱钩）。
 *   B/C/D. 真实 resources/skills 树（spawnRt 姿态）：列表 envelope
 *      {enabled,roots,skills[],validationErrors[]} 逐字段、skills≥91（D1 口径）、
 *      每条 manifest 元数据（id/name/description?/version/root/legacy/source/
 *      triggers/allowedTools/priority）、详情面 GET /v1/skills/:id
 *      （entryPath/assets/priority；未知 id 404 not_found）、capabilities.skills
 *      原版 skillsCapabilityState 形状（available+configuredRoots+discoveredSkills）。
 *   E. 合成树运行时（in-process face）：refresh 动态生效（加目录→重扫→计数变化）、
 *      install 全语义（复制到用户根 + 列表即时出现 + .git 垃圾不入包 +
 *      重复拒装 400 + overwrite 覆盖 + 缺 source_path 400 + 非法源 400 +
 *      坏 JSON 400 {error:'Invalid JSON body'}）、validationErrors 真报坏包。
 *   F. 跨进程同源：HTTP install 后，真实 mcp-server 子进程 load_skill 立即命中
 *      新技能（source=supplemental），refresh_skills roots 含用户根。
 *   G. 关面（JUSCITE_SKILLS=off，原版 capabilities.skills.enabled=false 态）：
 *      列表降级形状逐字段（enabled:false/roots:[]/skills:[]/validationErrors:[]/
 *      lastActivations:[]）、refresh 503 {error:'Skill refresh is not available'}、
 *      install 503 {error:'Skill installation is not available'}、
 *      capabilities.skills status=disabled。
 *
 * 运行：node probes/probe-b4-d2-skills.mjs（端口冲突等 3 秒重试一次）
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, sleep, spawnRt, waitReady, cleanupRt, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const MCP_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');
const REAL_SKILL_ROOT = join(REPO_ROOT, 'packaging', 'out', 'app-dir', 'resources', 'skills');
const TMP = mkdtempSync(join(tmpdir(), 'juscite-b4-d2-probe-'));
const FIXTURE_ROOT = join(TMP, 'fixture-skills');
const USER_ROOT = join(TMP, 'user-skills');

// The probe process pins the FIXTURE roots so the in-process face (E) and the
// spawned MCP child (F) share one config resolution; the spawned runtimes that
// must see the REAL tree override these back to empty (defaultSkillConfig
// falls through to the packaged resources/skills tree on empty env).
process.env.JUSCITE_SKILL_ROOTS = FIXTURE_ROOT;
process.env.JUSCITE_NATIVE_SKILL_ROOTS = FIXTURE_ROOT;
process.env.JUSCITE_USER_SKILL_ROOT = USER_ROOT;
delete process.env.JUSCITE_SKILLS;

const started = [];
process.on('exit', () => {
  for (const child of started) {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* disposable */ }
});

if (!existsSync(MCP_ENTRY) || !existsSync(REAL_SKILL_ROOT)) {
  check('PRE-0', 'mcp-server.js 已构建 + 真实 resources/skills 树在位', false, `${MCP_ENTRY} | ${REAL_SKILL_ROOT}`);
  process.exit(finish('probe-b4-d2-skills'));
}

// ===========================================================================
// fixture tree (107 valid + 1 broken + install sources; probe-b3 conventions)
// ===========================================================================
mkdirSync(FIXTURE_ROOT, { recursive: true });

function writeSkill(root, folder, manifest, body) {
  const dir = join(root, folder);
  mkdirSync(dir, { recursive: true });
  if (manifest !== undefined) writeFileSync(join(dir, 'skill.json'), JSON.stringify(manifest, null, 2), 'utf8');
  writeFileSync(join(dir, 'SKILL.md'), body, 'utf8');
  return dir;
}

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
  '# Beta\n\nBeta 合成技能正文（D2 列表/详情用例）。\n',
);
writeSkill(FIXTURE_ROOT, 'alpha_legacy', undefined, '---\nid: alpha-legacy\nname: 遗产技能\ndescription: 测试用 legacy 技能\n---\n\n# Alpha\n\nLegacy 正文。\n');
mkdirSync(join(FIXTURE_ROOT, 'broken_skill'), { recursive: true });
writeFileSync(join(FIXTURE_ROOT, 'broken_skill', 'skill.json'), '{ this is not json', 'utf8');

const installSource = join(TMP, 'delta_skill');
const deltaDir = writeSkill(TMP, 'delta_skill', { name: 'delta-skill', description: '安装用例技能', entry: 'SKILL.md', allowedTools: ['read'], assets: [], priority: 1 }, '# Delta\n\nHTTP install 后立即可加载。\n');
mkdirSync(join(deltaDir, '.git'), { recursive: true });
writeFileSync(join(deltaDir, '.git', 'junk.txt'), 'must not be copied', 'utf8');
// 批7-12 #30 渠道声明契约：install 源必须自带 catalog.json 渠道声明（public|controlled，
// 无声明拒装 fail-closed；同构跑路版 F94 CATALOG_MARKER）。负向断言在 probe-b3-tools-skills C6b。
writeFileSync(join(deltaDir, 'catalog.json'), JSON.stringify({ catalog_id: 'probe-d2-delta', channel: 'public' }, null, 2), 'utf8');

const isTriple = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string');

// ===========================================================================
// A. static semantics: same-source catalog + allow-list / policy face intact
// ===========================================================================
{
  const catalogMod = await imp('tools/skill-catalog.js');
  const skillsMod = await imp('server/skills.js');
  const shared = catalogMod.sharedSkillCatalog();
  const faceUsesShared =
    (await import('node:fs')).readFileSync(join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js'), 'utf8').includes('sharedSkillCatalog()')
    && (await import('node:fs')).readFileSync(join(REPO_ROOT, 'runtime', 'dist', 'server', 'skills.js'), 'utf8').includes('sharedSkillCatalog()');
  check('A1', 'D2 同源：HTTP 面与 MCP 四工具经同一 sharedSkillCatalog 访问器（进程内单例 + 两侧源码同访问器 + 同配置解析）',
    shared instanceof catalogMod.SkillCatalog
      && shared === catalogMod.sharedSkillCatalog()
      && shared !== new catalogMod.SkillCatalog()
      && faceUsesShared
      && Array.isArray(shared.diagnostics().roots) && shared.diagnostics().roots.includes(resolve(FIXTURE_ROOT))
      && typeof skillsMod.skillsListFace === 'function' && typeof skillsMod.skillDetailFace === 'function'
      && typeof skillsMod.skillsRefreshFace === 'function' && typeof skillsMod.skillsInstallFace === 'function'
      && typeof skillsMod.skillsCapabilityFace === 'function',
    `roots=${JSON.stringify(shared.diagnostics().roots)}`);

  const allow = await imp('server/tool-allowlist.js');
  const SKILLS = ['search_skills', 'load_skill', 'refresh_skills', 'install_skill'];
  check('A2', '技能四工具具名放行 + policy 面不回退（裸名/前缀名均放行；auto 三工具 asking 不挂门、install 挂门、untrusted 全挂）',
    SKILLS.every((n) => allow.isAllowedToolId(n) === true && allow.isAllowedToolId(`juscite-gui_${n}`) === true)
      && allow.toolPolicyFace('search_skills', 'on-request') === 'whitelist-fallback'
      && allow.toolPolicyFace('load_skill', 'on-request') === 'whitelist-fallback'
      && allow.toolPolicyFace('install_skill', 'on-request') === 'approval-gate'
      && SKILLS.every((n) => allow.toolPolicyFace(n, 'untrusted') === 'approval-gate'),
    JSON.stringify(Object.fromEntries(SKILLS.map((n) => [n, allow.toolPolicyFace(n, 'on-request')]))));
}

// ===========================================================================
// helpers
// ===========================================================================
async function spawnRtWithRetry({ port, extraEnv, label }) {
  // PIT #49 批联动（2026-11-25）：就绪窗 12s→45s——真树冷启动（DSH 池 7 包挂载
  // + 真树发现）本机实测 ~16s（旧 dist 码同值，环境漂移非回归；探针窗两段各
  // 12s 时每次独立冷启动都超窗=必红）。窗口语义不变：超时即杀→重试→再超即败。
  let rt = spawnRt({ port, extraEnv });
  let ready = await waitReady(rt, 45000);
  if (!ready) {
    cleanupRt(rt);
    process.stderr.write(`[probe-b4-d2-skills] runtime ${label} not ready on ${port}, retry in 3s\n`);
    await sleep(3000);
    rt = spawnRt({ port, extraEnv });
    ready = await waitReady(rt, 45000);
  }
  if (!ready) throw new Error(`runtime ${label} never became ready on port ${port}`);
  return rt;
}

async function listenWithRetry(server, port, label) {
  const attempt = () =>
    new Promise((resolveAttempt, reject) => {
      const onError = (err) => {
        server.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        resolveAttempt();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    });
  try {
    await attempt();
  } catch (err) {
    if (err?.code !== 'EADDRINUSE') throw err;
    process.stderr.write(`[probe-b4-d2-skills] port ${port} busy (${label}), retry in 3s\n`);
    await sleep(3000);
    await attempt();
  }
  return port;
}

const jfetch = async (base, path, opts = {}) => {
  const { body } = opts;
  const res = await fetch(base + path, {
    ...opts,
    ...(body !== undefined && typeof body !== 'string' ? { body: JSON.stringify(body) } : {}),
    headers: { 'content-type': 'application/json', ...(opts.headers ?? {}) },
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep text */ }
  return { status: res.status, text, json };
};

const REAL_TREE_ENV = { JUSCITE_SKILL_ROOTS: '', JUSCITE_NATIVE_SKILL_ROOTS: '', JUSCITE_USER_SKILL_ROOT: '' };

// ===========================================================================
// B/C/D. real resources/skills tree through a spawned runtime
// ===========================================================================
const rtReal = await spawnRtWithRetry({ port: 18990, extraEnv: REAL_TREE_ENV, label: 'real-tree' });
try {
  const list = await jfetch(rtReal.base, '/v1/skills', { headers: { authorization: `Bearer ${rtReal.token}` } });
  const skills = list.json?.skills ?? [];
  const roots = list.json?.roots ?? [];
  check('B1', 'GET /v1/skills 真实树 envelope：{enabled:true,roots[],skills[],validationErrors[]}，skills≥91（D1 口径），roots 指向 resources/skills',
    list.status === 200 && list.json?.enabled === true
      && Array.isArray(roots) && roots.length >= 1 && roots.some((r) => r.includes('resources') && r.includes('skills'))
      && Array.isArray(skills) && skills.length >= 91
      && Array.isArray(list.json?.validationErrors),
    `status=${list.status} skills=${skills.length} roots=${roots.length}`);

  const shapeOk = skills.length > 0 && skills.every((s) =>
    typeof s.id === 'string' && s.id.length > 0
    && typeof s.name === 'string' && s.name.length > 0
    && (s.description === undefined || typeof s.description === 'string')
    && typeof s.version === 'string'
    && typeof s.root === 'string' && s.root.length > 0
    && typeof s.legacy === 'boolean'
    && (s.source === 'native' || s.source === 'supplemental')
    && s.triggers && isTriple(s.triggers.commands) && isTriple(s.triggers.promptPatterns) && isTriple(s.triggers.fileTypes)
    && Array.isArray(s.allowedTools)
    && typeof s.priority === 'number');
  check('B2', '每条 manifest 元数据逐字段：id/name/description?/version/root/legacy/source/triggers(三维)/allowedTools/priority',
    shapeOk, `n=${skills.length}`);

  const admin = skills.find((s) => s.id === 'administrative-value-judgment');
  check('B3', '具名技能元数据抽查：administrative-value-judgment native/非 legacy、triggers.commands 含 /adminvalue',
    Boolean(admin) && admin?.source === 'native' && admin?.legacy === false
      && Array.isArray(admin?.triggers?.commands) && admin.triggers.commands.includes('/adminvalue'),
    JSON.stringify(admin ?? null).slice(0, 220));

  const detail = await jfetch(rtReal.base, '/v1/skills/ocr-extraction', { headers: { authorization: `Bearer ${rtReal.token}` } });
  check('C1', 'D2 详情面 GET /v1/skills/:id：200 {…summary,entryPath,assets}，entryPath 在 root 下、allowedTools 非空',
    detail.status === 200 && detail.json?.id === 'ocr-extraction'
      && typeof detail.json?.name === 'string'
      && typeof detail.json?.entryPath === 'string' && detail.json.entryPath.endsWith('SKILL.md') && detail.json.entryPath.startsWith(detail.json?.root ?? '§')
      && Array.isArray(detail.json?.assets) && Array.isArray(detail.json?.allowedTools) && detail.json.allowedTools.includes('read')
      && typeof detail.json?.priority === 'number' && typeof detail.json?.source === 'string',
    JSON.stringify({ id: detail.json?.id, entryPath: detail.json?.entryPath, allowedTools: detail.json?.allowedTools }));

  const missing = await jfetch(rtReal.base, '/v1/skills/definitely-missing-xyz', { headers: { authorization: `Bearer ${rtReal.token}` } });
  check('C2', '详情面未知 id → 404 {code:not_found}（非 501/裸 404 降级）',
    missing.status === 404 && missing.json?.code === 'not_found',
    JSON.stringify(missing.json));

  const info = await jfetch(rtReal.base, '/v1/runtime/info', { headers: { authorization: `Bearer ${rtReal.token}` } });
  const cap = info.json?.capabilities?.skills;
  check('D1', 'capabilities.skills 原版 skillsCapabilityState：{status:available,enabled:true,available:true,configuredRoots≥1,discoveredSkills≥91}',
    info.status === 200 && cap?.status === 'available' && cap?.enabled === true && cap?.available === true
      && cap?.configuredRoots >= 1 && cap?.discoveredSkills >= 91,
    JSON.stringify(cap));
} finally {
  cleanupRt(rtReal);
}

// ===========================================================================
// E. fixture runtime (in-process face): refresh dynamics + install semantics
// ===========================================================================
const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { TurnManager } = await imp('delegate/turn-manager.js');
const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { GuiToolContext } = await imp('server/gui-tools.js');
const { createHttpServer } = await imp('server/http-server.js');

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b4-d2-face-'));
const store = openStore(dataDir);
const bus = new EventBus(store);
const gate = new ApprovalGate(store, bus, { timeoutMs: 10000 });
const guiTools = new GuiToolContext();
let kernelHandler = null;
const fakeClient = {
  ensurePump: async () => {},
  onEvent: (h) => {
    kernelHandler = h;
    return () => {
      kernelHandler = null;
    };
  },
  sessionCreate: async () => 'ses_b4_d2',
  sessionPromptAsync: async () => {},
  sessionAbort: async () => {},
  sessionPermissionReply: async () => {},
  toolIds: async () => ['juscite-gui_load_skill', 'juscite-gui_refresh_skills'],
  health: async () => ({ healthy: true }),
  providers: async () => ({}),
};
const sidecar = {
  ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
  getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
};
const delegate = new OpenCodeDelegate(sidecar, fakeClient, { guiTools, approvalGate: gate }, store);
const turns = new TurnManager(store, bus, delegate, 'auto');
const faceServer = createHttpServer({
  config: { host: '127.0.0.1', port: 18991, dataDir, insecure: true, token: '', approvalPolicy: 'auto', startedAt: new Date() },
  store,
  bus,
  turns,
  servedModel: 'glm-5.3-flash',
  guiTools,
  gate,
});
await listenWithRetry(faceServer, 18991, 'd2-face');
const face = { base: 'http://127.0.0.1:18991', store, bus };

let partSeq = 0;
let threadSeq = 0;
async function startTurn() {
  const threadId = `thread_b4_d2_${++threadSeq}`;
  store.createThread({ id: threadId, title: 'b4 d2', status: 'idle', mode: 'agent' });
  turns.startTurn(threadId, { prompt: 'b4 d2 probe' });
  await sleep(250);
  return threadId;
}
const pushToolPart = (tool) => {
  kernelHandler?.({
    type: 'message.part.updated',
    properties: {
      sessionID: 'ses_b4_d2',
      part: { id: `part_d2_${++partSeq}`, type: 'tool', tool: `juscite-gui_${tool}`, state: { status: 'running', input: {} } },
    },
  });
};

try {
  const list1 = await jfetch(face.base, '/v1/skills');
  check('E1', '合成树列表：enabled、roots=[fixture]、107 有效、坏包真报 validationErrors×1（不静默丢弃）',
    list1.status === 200 && list1.json?.enabled === true
      && Array.isArray(list1.json?.roots) && list1.json.roots.length === 1 && resolve(list1.json.roots[0]) === resolve(FIXTURE_ROOT)
      && list1.json?.skills?.length === 107
      && Array.isArray(list1.json?.validationErrors) && list1.json.validationErrors.length === 1
      && String(list1.json.validationErrors[0]?.message).length > 0,
    `skills=${list1.json?.skills?.length} errors=${JSON.stringify(list1.json?.validationErrors)?.slice(0, 160)}`);

  const beta = (list1.json?.skills ?? []).find((s) => s.id === 'beta-skill');
  const alpha = (list1.json?.skills ?? []).find((s) => s.id === 'alpha-legacy');
  check('E2', 'manifest/legacy 两形态元数据：beta triggers/allowedTools/priority=3 原样；alpha legacy=true、triggers 空、priority=0',
    beta && beta.triggers.commands.includes('/beta')
      && JSON.stringify(beta.allowedTools) === JSON.stringify(['read', 'write']) && beta.priority === 3 && beta.source === 'native' && beta.legacy === false
      && alpha && alpha.legacy === true && alpha.triggers.commands.length === 0 && alpha.allowedTools.length === 0 && alpha.priority === 0,
    JSON.stringify({ beta: beta ?? null, alpha: alpha ?? null }).slice(0, 320));

  const refreshed1 = await jfetch(face.base, '/v1/skills/refresh', { method: 'POST', body: '{}' });
  writeSkill(FIXTURE_ROOT, 'echo_skill', { name: 'echo-skill', description: 'refresh 动态用例', entry: 'SKILL.md', priority: 0 }, '# Echo\n\nrefresh 后出现。\n');
  const refreshed2 = await jfetch(face.base, '/v1/skills/refresh', { method: 'POST', body: '{}' });
  const listAfter = await jfetch(face.base, '/v1/skills');
  check('E3', 'refresh 动态生效：新增技能目录 → POST /v1/skills/refresh 重扫（107→108），GET 列表同步 108，envelope 同构',
    refreshed1.status === 200 && refreshed1.json?.skills?.length === 107
      && refreshed2.status === 200 && refreshed2.json?.skills?.length === 108
      && Array.isArray(refreshed2.json?.roots) && Array.isArray(refreshed2.json?.validationErrors) && refreshed2.json?.enabled === true
      && listAfter.json?.skills?.length === 108,
    `r1=${refreshed1.json?.skills?.length} r2=${refreshed2.json?.skills?.length} get=${listAfter.json?.skills?.length}`);

  const installed = await jfetch(face.base, '/v1/skills/install', { method: 'POST', body: { source_path: installSource } });
  const targetDir = join(USER_ROOT, 'delta_skill');
  const installedEntry = (installed.json?.skills ?? []).find((s) => s.id === 'delta-skill');
  check('E4', 'install 全语义：200 列表即时含 delta-skill（supplemental）、落盘用户根、.git 垃圾不入包、roots 增用户根',
    installed.status === 200 && installed.json?.enabled === true
      && installedEntry?.source === 'supplemental' && installedEntry?.priority === 1
      && existsSync(join(targetDir, 'SKILL.md')) && !existsSync(join(targetDir, '.git'))
      && Array.isArray(installed.json?.roots) && installed.json.roots.some((r) => resolve(r) === resolve(USER_ROOT))
      && installed.json?.skills?.length === 109,
    `status=${installed.status} n=${installed.json?.skills?.length} entry=${JSON.stringify(installedEntry ?? null).slice(0, 200)}`);

  const duplicate = await jfetch(face.base, '/v1/skills/install', { method: 'POST', body: { source_path: installSource } });
  const overwritten = await jfetch(face.base, '/v1/skills/install', { method: 'POST', body: { source_path: installSource, overwrite: true } });
  const noPath = await jfetch(face.base, '/v1/skills/install', { method: 'POST', body: {} });
  const badSource = await jfetch(face.base, '/v1/skills/install', { method: 'POST', body: { source_path: join(TMP, 'no-such-skill-dir') } });
  const badJson = await jfetch(face.base, '/v1/skills/install', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops not json' });
  check('E5', 'install 反例语义：重复拒装 400 already installed / overwrite:true 200 / 缺 source_path 400 / 非法源 400 not a valid skill directory / 坏 JSON 400 Invalid JSON body',
    duplicate.status === 400 && String(duplicate.json?.error).includes('already installed')
      && overwritten.status === 200 && (overwritten.json?.skills?.length === 109)
      && noPath.status === 400 && noPath.json?.error === 'source_path is required'
      && badSource.status === 400 && String(badSource.json?.error).includes('not a valid skill directory')
      && badJson.status === 400 && badJson.json?.error === 'Invalid JSON body',
    JSON.stringify({ dup: duplicate.status, over: overwritten.status, noPath: noPath.json, badSource: badSource.json, badJson: badJson.json }));

  // ---- F. cross-process same-source: HTTP install -> MCP tool sees it ----
  const threadId = await startTurn();
  const mcpChild = spawn(process.execPath, [MCP_ENTRY], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      JUSCITE_RUNTIME_URL: face.base,
      JUSCITE_RUNTIME_TOKEN: '',
      JUSCITE_APPROVAL_TIMEOUT_MS: '10000',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  started.push(mcpChild);
  let buf = '';
  const pending = new Map();
  let nextId = 1;
  mcpChild.stdout.on('data', (d) => {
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
  const rpc = (method, params) =>
    new Promise((resolveRpc) => {
      const id = nextId++;
      pending.set(id, resolveRpc);
      mcpChild.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe-b4-d2', version: '0' } });
  mcpChild.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })}\n`);

  pushToolPart('load_skill');
  const loaded = await rpc('tools/call', { name: 'load_skill', arguments: { skill_id: 'delta-skill' } });
  let loadedParsed = null;
  try { loadedParsed = JSON.parse(loaded.result?.content?.[0]?.text); } catch { /* keep null */ }
  check('F1', '跨进程同源：HTTP install 的新技能，mcp-server 子进程 load_skill 立即命中（found, source=supplemental, allowedTools=[read]）',
    loaded.result?.isError !== true && loadedParsed?.found === undefined && loadedParsed?.id === 'delta-skill'
      && loadedParsed?.source === 'supplemental'
      && JSON.stringify(loadedParsed?.allowedTools) === JSON.stringify(['read'])
      && typeof loadedParsed?.instructions === 'string' && loadedParsed.instructions.includes('Active Skill:'),
    JSON.stringify(loadedParsed ?? loaded.result ?? loaded.error ?? null).slice(0, 300));

  pushToolPart('refresh_skills');
  const mcpRefresh = await rpc('tools/call', { name: 'refresh_skills', arguments: {} });
  let mcpRefreshParsed = null;
  try { mcpRefreshParsed = JSON.parse(mcpRefresh.result?.content?.[0]?.text); } catch { /* keep null */ }
  check('F2', '跨进程同源：mcp refresh_skills roots 含 HTTP install 落盘的用户根、discoveredSkills=109（与 HTTP 面同一数据源）',
    mcpRefresh.result?.isError !== true && mcpRefreshParsed?.refreshed === true
      && Array.isArray(mcpRefreshParsed?.roots) && mcpRefreshParsed.roots.some((r) => resolve(r) === resolve(USER_ROOT))
      && mcpRefreshParsed?.discoveredSkills === 109,
    `n=${mcpRefreshParsed?.discoveredSkills} roots=${JSON.stringify(mcpRefreshParsed?.roots ?? mcpRefreshParsed ?? null).slice(0, 200)}`);
  void threadId;
  mcpChild.kill('SIGKILL');
} finally {
  await new Promise((r) => faceServer.close(r));
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* disposable */ }
}

// ===========================================================================
// G. disabled face (JUSCITE_SKILLS=off): degraded list + 503s + capability
// ===========================================================================
const rtOff = await spawnRtWithRetry({ port: 18992, extraEnv: { ...REAL_TREE_ENV, JUSCITE_SKILLS: 'off' }, label: 'skills-off' });
try {
  const list = await jfetch(rtOff.base, '/v1/skills', { headers: { authorization: `Bearer ${rtOff.token}` } });
  const keys = Object.keys(list.json ?? {}).sort();
  check('G1', '关面列表降级形状逐字段：{enabled:false,roots:[],skills:[],validationErrors:[],lastActivations:[]}（原版 listSkills fallback）',
    list.status === 200
      && JSON.stringify(keys) === JSON.stringify(['enabled', 'lastActivations', 'roots', 'skills', 'validationErrors'])
      && list.json?.enabled === false
      && Array.isArray(list.json?.roots) && list.json.roots.length === 0
      && Array.isArray(list.json?.skills) && list.json.skills.length === 0
      && Array.isArray(list.json?.validationErrors) && list.json.validationErrors.length === 0
      && Array.isArray(list.json?.lastActivations) && list.json.lastActivations.length === 0,
    `keys=${JSON.stringify(keys)} body=${JSON.stringify(list.json)}`);

  const refreshOff = await jfetch(rtOff.base, '/v1/skills/refresh', { method: 'POST', body: '{}', headers: { authorization: `Bearer ${rtOff.token}` } });
  const installOff = await jfetch(rtOff.base, '/v1/skills/install', { method: 'POST', body: { source_path: installSource }, headers: { authorization: `Bearer ${rtOff.token}` } });
  check('G2', '关面 503 语义：refresh → {error:"Skill refresh is not available"}、install → {error:"Skill installation is not available"}',
    refreshOff.status === 503 && refreshOff.json?.error === 'Skill refresh is not available'
      && installOff.status === 503 && installOff.json?.error === 'Skill installation is not available',
    `refresh=${refreshOff.status} install=${installOff.status}`);

  const info = await jfetch(rtOff.base, '/v1/runtime/info', { headers: { authorization: `Bearer ${rtOff.token}` } });
  const cap = info.json?.capabilities?.skills;
  check('G3', '关面 capabilities.skills：{status:disabled,enabled:false,available:false,configuredRoots:0,discoveredSkills:0}',
    cap?.status === 'disabled' && cap?.enabled === false && cap?.available === false
      && cap?.configuredRoots === 0 && cap?.discoveredSkills === 0,
    JSON.stringify(cap));
} finally {
  cleanupRt(rtOff);
}

process.exit(finish('probe-b4-d2-skills'));
