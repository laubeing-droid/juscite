#!/usr/bin/env node
/**
 * probe-b5-c1-memory - C1 记忆 FileMemoryStore 全量固化守卫（2026-11-16，ROADMAP B5）。
 *
 * 验收底册：.tmp-bughunt/audit/named-caliber-1.md §C1（第 202-242 行）
 * 『全量目标深度』：
 *   - 端点/状态码：GET 列表（过滤+分页 {memories,total}）；POST 201；
 *     PATCH 200；DELETE 软删 / ?permanent=true purge；未删先 purge→409
 *     conflict；secret 内容→400 validation；automatic+低置信/敏感标识→409
 *     confirmation_required；diagnostics→全零形状兜底；
 *   - 数据形状：MemoryRecord 全字段 strict；scope 上下文校验；
 *   - 存储形状：dataDir 下 memory 根目录，每 id 一 JSON，id 白名单正则，
 *     损坏文件静默跳过；
 *   - 召回断言（ROADMAP.md:54 DoD）：会话 A 写入记忆 → 新线程相关提问 →
 *     注入可观测（prompt 含 `[{mem_id}] ({scope})` 行，等价翻译通道 =
 *     delegate 层 kernel prompt + pipeline_stage input_remembered）→
 *     diagnostics.lastInjectedIds 更新（跨会话召回端到端，零配额：stub 内核
 *     捕获 prompt_async 实参）；
 *   - 策略断言：含 API key/密码的 content 创建被拒；automatic+confidence<0.8
 *     →409；同内容重复创建合并不新增；
 *   - memory_* 四模型工具（真实 mcp-server 子进程）：tools/list 具名 +
 *     search/create/update/delete 往返 + policy 拒绝面（secret_rejected /
 *     confirmation_required isError）；
 *   - 关面（JUSCITE_MEMORY=off）：五路由 503（diagnostics 全零 200）+
 *     capabilities.memory disabled。
 *
 * 运行：node probes/probe-b5-c1-memory.mjs（端口冲突等 3 秒重试一次）
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, sleep, spawnRt, waitReady, cleanupRt, req, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const MCP_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');
const TMP = mkdtempSync(join(tmpdir(), 'juscite-b5-c1-probe-'));
const WORKSPACE = join(TMP, 'ws-case-a');
const MEM_CONTENT = '上海分所的开票信息为全额六点七十二增值税专用发票';
const MEM_ALWAYS = '本所文书一律使用宋体小四号字排版';

const started = [];
process.on('exit', () => {
  for (const child of started) {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* disposable */ }
});

if (!existsSync(MCP_ENTRY)) {
  check('PRE-0', 'mcp-server.js 已构建', false, MCP_ENTRY);
  process.exit(finish('probe-b5-c1-memory'));
}

// ===========================================================================
// A. static semantics: named allow-list + policy face (B2 approval gate)
// ===========================================================================
{
  const allow = await imp('server/tool-allowlist.js');
  const guiTools = await imp('server/gui-tools.js');
  const MEMORY_4 = [...guiTools.MEMORY_TOOL_NAMES];
  check('A1', 'C1 工具名单口径：MEMORY_TOOL_NAMES 恰 4 名且与技术储备原型 memory-tool-provider 逐字一致',
    MEMORY_4.length === 4
      && JSON.stringify(MEMORY_4) === JSON.stringify(['memory_search', 'memory_create', 'memory_update', 'memory_delete']),
    JSON.stringify(MEMORY_4));

  check('A2', '具名放行：4 名裸名 + juscite-gui 前缀名全部放行（LEGAL_11 口径不膨胀不回退；knowledge_search 已随知识库清退不再放行、幸存者 knowledge_legal_external_sources 仍放行，#120）',
    MEMORY_4.every((n) => allow.isAllowedToolId(n) === true && allow.isAllowedToolId(`juscite-gui_${n}`) === true)
      && allow.isAllowedToolId('pkulaw-search') === false
      && allow.isAllowedToolId('knowledge_search') === false
      && allow.isAllowedToolId('knowledge_legal_external_sources') === true
      && allow.LEGAL_TOOL_NAMES.length === 11,
    `legal=${allow.LEGAL_TOOL_NAMES.length}`);

  // policy 字段接 B2 审批门（技术储备原型 defineTool 表：search/create=auto，
  // update/delete=on-request）
  check('A3', 'policy 面接 B2 审批门：search/create=auto（on-request/suggest 不挂门=whitelist-fallback，untrusted 挂门）；update/delete=on-request（全 asking 挂门=approval-gate）；auto 档全放行',
    allow.toolPolicyFace('memory_search', 'on-request') === 'whitelist-fallback'
      && allow.toolPolicyFace('memory_create', 'suggest') === 'whitelist-fallback'
      && allow.toolPolicyFace('memory_search', 'untrusted') === 'approval-gate'
      && allow.toolPolicyFace('memory_create', 'untrusted') === 'approval-gate'
      && allow.toolPolicyFace('memory_update', 'on-request') === 'approval-gate'
      && allow.toolPolicyFace('memory_update', 'suggest') === 'approval-gate'
      && allow.toolPolicyFace('memory_update', 'untrusted') === 'approval-gate'
      && allow.toolPolicyFace('memory_delete', 'untrusted') === 'approval-gate'
      && MEMORY_4.every((n) => allow.toolPolicyFace(n, 'auto') === 'whitelist-fallback'),
    JSON.stringify(Object.fromEntries(MEMORY_4.map((n) => [n, allow.toolPolicyFace(n, 'untrusted')]))));

  check('A4', '上下文阶梯：4 名全部入 MCP_CONTEXT_TOOL_NAMES（审批归因 + workspace scope 上下文必需）',
    MEMORY_4.every((n) => guiTools.mcpContextToolNameOf(`juscite-gui_${n}`) === n && guiTools.mcpContextToolNameOf(n) === n),
    '');
}

// ===========================================================================
// helpers
// ===========================================================================
async function spawnRtWithRetry({ port, extraEnv, label, dataDir }) {
  let rt = spawnRt({ port, extraEnv, dataDir });
  let ready = await waitReady(rt, 12000);
  if (!ready) {
    cleanupRt(rt);
    process.stderr.write(`[probe-b5-c1] runtime ${label} not ready on ${port}, retry in 3s\n`);
    await sleep(3000);
    rt = spawnRt({ port, extraEnv, dataDir });
    ready = await waitReady(rt, 12000);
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
    process.stderr.write(`[probe-b5-c1] port ${port} busy (${label}), retry in 3s\n`);
    await sleep(3000);
    await attempt();
  }
  return port;
}

const RE_PROJECT = join(TMP, 'ws-project');

// ===========================================================================
// B. five endpoints over a spawned runtime (serve-entry wiring + real store)
// ===========================================================================
const rtDataDir = join(TMP, 'rt-data');
const rt = await spawnRtWithRetry({
  port: 18990,
  extraEnv: { JUSCITE_DELEGATE: 'stub' },
  dataDir: rtDataDir,
  label: 'c1-endpoints',
});
let createdId = '';
try {
  const h = { authorization: `Bearer ${rt.token}` };
  const get = (p) => req(rt, p, { headers: h });
  const post = (p, body) => req(rt, p, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body });
  const patch = (p, body) => req(rt, p, { method: 'PATCH', headers: { ...h, 'content-type': 'application/json' }, body });
  const del = (p) => req(rt, p, { method: 'DELETE', headers: h });

  // capabilities.memory 真面（decision-#9 unavailable 档退役）
  const info = await get('/v1/runtime/info');
  const cap = info.json?.capabilities?.memory;
  check('B1', 'capabilities.memory={status:available,enabled:true,available:true,scopes:[user,workspace,project],maxInjectedRecords:8}（技术储备原型 capabilities.js:300-303 形状）',
    info.status === 200 && cap?.status === 'available' && cap?.enabled === true && cap?.available === true
      && JSON.stringify(cap?.scopes) === JSON.stringify(['user', 'workspace', 'project'])
      && cap?.maxInjectedRecords === 8,
    JSON.stringify(cap));

  // POST 201 {memory} + MemoryRecord strict 全字段
  const created = await post('/v1/memory', {
    content: MEM_CONTENT,
    scope: 'workspace',
    workspace: WORKSPACE,
    tags: ['开票', '上海分所'],
    captureSource: 'manual',
    origin: 'manual',
    recallPolicy: 'relevant',
    evidence: [{ sourceKey: 'thread_case_a' }],
  });
  const mem = created.json?.memory ?? {};
  createdId = String(mem.id ?? '');
  check('B2', 'POST /v1/memory → 201 {memory}；MemoryRecord strict 全字段（id/content/scope/category/recallPolicy/captureSource/origin/evidence/tags/confidence/createdAt/updatedAt）',
    created.status === 201 && typeof createdId === 'string' && /^[A-Za-z0-9._-]{1,200}$/.test(createdId)
      && mem.content === MEM_CONTENT && mem.scope === 'workspace' && mem.workspace === WORKSPACE
      && mem.project === WORKSPACE && mem.category === 'other' && mem.recallPolicy === 'relevant'
      && mem.captureSource === 'manual' && mem.origin === 'manual'
      && Array.isArray(mem.evidence) && mem.evidence[0]?.sourceKey === 'thread_case_a'
      && Array.isArray(mem.tags) && mem.tags.includes('开票')
      && mem.confidence === 1 && typeof mem.createdAt === 'string' && mem.updatedAt === mem.createdAt
      && mem.disabledAt === undefined && mem.deletedAt === undefined,
    `status=${created.status} id=${createdId} keys=${Object.keys(mem).length}`);

  // always 策略第二条（跨会话召回 DoD 用）
  const always = await post('/v1/memory', { content: MEM_ALWAYS, scope: 'workspace', workspace: WORKSPACE, recallPolicy: 'always', tags: ['排版'] });
  check('B2b', 'POST 第二条（recallPolicy=always）201',
    always.status === 201 && always.json?.memory?.recallPolicy === 'always',
    `id=${always.json?.memory?.id}`);

  // GET 列表：过滤 + 分页 {memories,total}
  const list1 = await get(`/v1/memory?workspace=${encodeURIComponent(WORKSPACE)}`);
  const listQuery = await get(`/v1/memory?workspace=${encodeURIComponent(WORKSPACE)}&query=${encodeURIComponent('开票信息')}`);
  const listPaged = await get(`/v1/memory?workspace=${encodeURIComponent(WORKSPACE)}&limit=1&offset=1`);
  const listScopeFiltered = await get(`/v1/memory?workspace=${encodeURIComponent(WORKSPACE)}&scope=project`);
  check('B3', 'GET /v1/memory：{memories,total}；query 命中过滤；limit/offset 分页；scope=project 过滤掉 workspace 条目（inScope 语义）',
    list1.status === 200 && list1.json?.total >= 2 && Array.isArray(list1.json?.memories)
      && listQuery.json?.memories?.some((m) => m.id === createdId) && listQuery.json.total >= 1
      && listPaged.json?.memories?.length === 1 && listPaged.json.total >= 2
      && listScopeFiltered.json?.memories?.every((m) => m.scope === 'project') === true,
    `total=${list1.json?.total} query=${listQuery.json?.total} paged=${listPaged.json?.memories?.length}`);

  // PATCH：disabled 语义
  const patchDisabled = await patch(`/v1/memory/${createdId}`, { disabled: true });
  const patchEnabled = await patch(`/v1/memory/${createdId}`, { disabled: false });
  check('B4', 'PATCH /v1/memory/:id → 200 {memory}；disabled=true 置 disabledAt、=false 清除',
    patchDisabled.status === 200 && typeof patchDisabled.json?.memory?.disabledAt === 'string'
      && patchEnabled.status === 200 && patchEnabled.json?.memory?.disabledAt === undefined
      && patchEnabled.json?.memory?.updatedAt !== patchEnabled.json?.memory?.createdAt,
    `disabledAt=${patchDisabled.json?.memory?.disabledAt ?? 'NONE'}`);

  // 策略断言：secret → 400 validation
  const secret = await post('/v1/memory', { content: '数据库连接密码：sup3rS3cret-99', scope: 'workspace', workspace: WORKSPACE });
  const secretUpdate = await patch(`/v1/memory/${createdId}`, { content: 'api_key = AKIAIOSFODNN7EXAMPLE-STYLE-KEY-01' });
  check('B7', '策略断言：secret 内容创建与更新均 400 validation_error（secret_rejected）',
    secret.status === 400 && secret.json?.code === 'validation_error' && /Secrets such as/.test(String(secret.json?.message ?? ''))
      && secretUpdate.status === 400 && /Secrets such as/.test(String(secretUpdate.json?.message ?? '')),
    `create=${secret.status} update=${secretUpdate.status}`);

  // 策略断言：automatic + confidence<0.8 → 409 confirmation_required
  const lowConf = await post('/v1/memory', { content: '自动捕获低置信标记词七', scope: 'workspace', workspace: WORKSPACE, captureSource: 'automatic', confidence: 0.5, category: 'profile' });
  // automatic + 敏感标识（手机号）→ 409；automatic + 越界 category（matter）→ 409
  const sensitive = await post('/v1/memory', { content: '当事人联系电话13812345678请留存', scope: 'workspace', workspace: WORKSPACE, captureSource: 'automatic', confidence: 0.95, category: 'profile' });
  const matterAuto = await post('/v1/memory', { content: '自动捕获越界类别标记词八', scope: 'workspace', workspace: WORKSPACE, captureSource: 'automatic', confidence: 0.95, category: 'matter' });
  check('B8', '策略断言：automatic+confidence<0.8 → 409 confirmation_required；automatic+敏感标识（手机号）→ 409；automatic+越界 category → 409',
    lowConf.status === 409 && lowConf.json?.code === 'conflict' && /confidence must be at least 0.8/i.test(String(lowConf.json?.message ?? ''))
      && sensitive.status === 409 && /client, matter, or account-identifying/i.test(String(sensitive.json?.message ?? ''))
      && matterAuto.status === 409 && /Automatic capture is not allowed/.test(String(matterAuto.json?.message ?? '')),
    `low=${lowConf.status} sens=${sensitive.status} matter=${matterAuto.status}`);

  // 去重/合并：同 scope+workspace+normalize(content) 重复创建不新增
  const diag0 = (await get('/v1/memory/diagnostics')).json;
  const dup = await post('/v1/memory', {
    content: `  ${MEM_CONTENT.toUpperCase()}  `,
    scope: 'workspace',
    workspace: WORKSPACE,
    tags: ['合并标签'],
    evidence: [{ sourceKey: 'thread_case_a2', note: 'second sight' }],
    confidence: 0.9,
  });
  const diag1 = (await get('/v1/memory/diagnostics')).json;
  const dupMerged = dup.json?.memory;
  check('B9', '策略断言：同内容重复创建合并不新增（activeCount 不变）+ evidence 合并（≤20）+ tags 并集 + confidence=max',
    dup.status === 201 && dupMerged?.id === createdId
      && diag1.activeCount === diag0.activeCount
      && dupMerged?.evidence?.length === 2
      && dupMerged?.tags?.includes('合并标签') && dupMerged?.tags?.includes('开票')
      && dupMerged?.confidence === 1,
    `active=${diag1.activeCount}/${diag0.activeCount} evidence=${dupMerged?.evidence?.length}`);

  // scope 上下文校验
  const noWorkspace = await post('/v1/memory', { content: '缺 workspace 的 workspace 域记忆', scope: 'workspace' });
  const noProject = await post('/v1/memory', { content: '缺 project 的 project 域记忆', scope: 'project' });
  check('B10', 'scope 上下文校验：workspace 域必带 workspace、project 域必带 project（400）',
    noWorkspace.status === 400 && /workspace is required/.test(String(noWorkspace.json?.message ?? ''))
      && noProject.status === 400 && /project is required/.test(String(noProject.json?.message ?? '')),
    `ws=${noWorkspace.status} pj=${noProject.status}`);

  // 404 语义
  const patchUnknown = await patch('/v1/memory/definitely_missing', { disabled: true });
  const delUnknown = await del('/v1/memory/definitely_missing');
  check('B6', '404 语义：PATCH/DELETE 未知 id → 404 not_found',
    patchUnknown.status === 404 && patchUnknown.json?.code === 'not_found'
      && delUnknown.status === 404,
    `patch=${patchUnknown.status} del=${delUnknown.status}`);

  // 软删 → purge 前置条件 → purge
  const softDel = await del(`/v1/memory/${createdId}`);
  const purgeEarly = await del(`/v1/memory/${always.json?.memory?.id}?permanent=true`);
  const purgeOk = await del(`/v1/memory/${createdId}?permanent=true`);
  const afterPurge = await get(`/v1/memory?workspace=${encodeURIComponent(WORKSPACE)}&include_deleted=true`);
  check('B5', 'DELETE：软删→{memory} tombstone（deletedAt 置位）；未软删先 purge→409 conflict；软删后 purge→{id,purged:true} 且记录消失',
    softDel.status === 200 && typeof softDel.json?.memory?.deletedAt === 'string'
      && purgeEarly.status === 409 && purgeEarly.json?.code === 'conflict' && /must be deleted before/.test(String(purgeEarly.json?.message ?? ''))
      && purgeOk.status === 200 && purgeOk.json?.id === createdId && purgeOk.json?.purged === true
      && afterPurge.json?.memories?.every((m) => m.id !== createdId),
    `soft=${softDel.status} early=${purgeEarly.status} purge=${purgeOk.status} left=${afterPurge.json?.total}`);

  // state 过滤（tombstone 可查）+ diagnostics
  const deletedList = await get(`/v1/memory?workspace=${encodeURIComponent(WORKSPACE)}&state=deleted&include_deleted=true`);
  const diag2 = (await get('/v1/memory/diagnostics')).json;
  check('B11', 'diagnostics={enabled,rootDir,activeCount,tombstoneCount,lastInjectedIds}；state=deleted 查 tombstone；storage 形状=每记录一 JSON（dataDir/memory/）',
    diag2?.enabled === true && typeof diag2?.rootDir === 'string' && typeof diag2?.activeCount === 'number'
      && diag2?.tombstoneCount >= 0 && Array.isArray(diag2?.lastInjectedIds)
      && deletedList.status === 200
      && existsSync(join(rtDataDir, 'memory')) && readdirSync(join(rtDataDir, 'memory')).every((f) => f.endsWith('.json')),
    `diag=${JSON.stringify(diag2)}`);

  // 未知枚举/坏分页 → 400
  const badScope = await get('/v1/memory?scope=galaxy');
  const badLimit = await get('/v1/memory?limit=-5');
  const badOffset = await get('/v1/memory?offset=abc');
  check('B12', '错误语义（技术储备原型口径）：坏枚举→400 invalid memory list filter；坏分页→400 invalid memory list pagination',
    badScope.status === 400 && /invalid memory list filter/.test(String(badScope.json?.message ?? ''))
      && badLimit.status === 400 && badOffset.status === 400,
    `scope=${badScope.status} limit=${badLimit.status} offset=${badOffset.status}`);
} finally {
  cleanupRt(rt);
}

// ===========================================================================
// C. FileMemoryStore direct face (storage shapes the HTTP face cannot reach)
// ===========================================================================
{
  const { FileMemoryStore } = await imp('memory/memory-store.js');
  const storeDir = join(TMP, 'store-direct');
  const store = new FileMemoryStore({ rootDir: storeDir, config: { enabled: true, maxInjectedRecords: 8 } });

  // id 白名单正则
  let idRejected = false;
  try {
    store.recordPath('../escape');
  } catch {
    idRejected = true;
  }
  // 损坏文件静默跳过（先建 root 目录：ensureRoot 由 store 方法触发）
  mkdirSync(storeDir, { recursive: true });
  writeFileSync(join(storeDir, 'corrupt.json'), '{not json', 'utf8');
  const listed = await store.list();
  // retrieve 排序语义：always 60% 配额（limit=4 → ceil(4*0.6)=3 条 always，
  // 4 条 always 里取 3）+ relevant 评分命中补位
  const fixedNow = '2026-11-16T00:00:00.000Z';
  const mk = (i) => ({ content: `无关填充内容第${i}号`, scope: 'user', recallPolicy: 'relevant', tags: [], evidence: [], confidence: 1 });
  for (let i = 1; i <= 5; i++) {
    const s = new FileMemoryStore({ rootDir: storeDir, config: { enabled: true, maxInjectedRecords: 8 }, nowIso: () => fixedNow, idGenerator: () => `mem_a${i}` });
    await s.create(mk(i));
  }
  for (let i = 1; i <= 4; i++) {
    const s = new FileMemoryStore({ rootDir: storeDir, config: { enabled: true, maxInjectedRecords: 8 }, nowIso: () => fixedNow, idGenerator: () => `mem_always_${i}` });
    await s.create({ content: `总是注入的常驻记忆${i}`, scope: 'user', recallPolicy: 'always', tags: [], evidence: [], confidence: 1 });
  }
  const retrieved = await store.retrieve({ query: '无关填充内容第3号', limit: 4 });
  check('C1', '存储形状（直测）：id 白名单正则拒绝 ../escape；损坏 JSON 静默跳过（list 不炸）；retrieve always 60% 配额（limit=4→3 条 always 在前）+ relevant 最高评分补位',
    idRejected === true && Array.isArray(listed)
      && retrieved.filter((m) => m.recallPolicy === 'always').length === 3
      && retrieved.slice(0, 3).every((m) => m.recallPolicy === 'always')
      && retrieved[3]?.recallPolicy === 'relevant' && retrieved[3]?.content?.includes('第3号')
      && retrieved.length === 4,
    `always=${retrieved.filter((m) => m.recallPolicy === 'always').length} last=${retrieved[3]?.content}`);
}

// ===========================================================================
// D. 跨会话召回 DoD (in-process rig: real delegate + memory resolver + fake
//    kernel capturing prompt_async - zero quota)
// ===========================================================================
{
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
  const { FileMemoryStore } = await imp('memory/memory-store.js');
  const { createFileMemoryTurnResolver } = await imp('memory/memory-injector.js');

  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b5-c1-rig-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const memoryStore = new FileMemoryStore({ rootDir: join(dataDir, 'memory'), config: { enabled: true, maxInjectedRecords: 8 } });
  let kernelHandler = null;
  const fakeClient = {
    ensurePump: async () => {},
    onEvent: (h) => {
      kernelHandler = h;
      return () => {
        kernelHandler = null;
      };
    },
    sessionCreate: async () => 'ses_b5_c1',
    sessionPromptAsync: async (sessionId, text) => ({ sessionId, text }),
    sessionAbort: async () => {},
    sessionPermissionReply: async () => {},
    toolIds: async () => [],
    health: async () => ({ healthy: true }),
    providers: async () => ({}),
  };
  const sidecar = {
    ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
    getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
  };
  const promptCalls = [];
  const capturingClient = {
    ...fakeClient,
    sessionPromptAsync: async (sessionId, text, tools) => {
      promptCalls.push({ sessionId, text, tools });
      return { sessionId, text };
    },
  };
  const delegate = new OpenCodeDelegate(
    sidecar,
    capturingClient,
    { memory: createFileMemoryTurnResolver(memoryStore) },
    store,
  );
  const turns = new TurnManager(store, bus, delegate, 'auto');

  // 会话 A：写入记忆（技术储备原型 DoD 第一步）
  store.createThread({ id: 'thread_A', title: 'case A', status: 'idle', mode: 'agent', workspace: WORKSPACE });
  const turnA = turns.startTurn('thread_A', { prompt: '无关问候开场白' });
  await sleep(300);
  const memA = await memoryStore.create({
    content: MEM_CONTENT,
    scope: 'workspace',
    workspace: WORKSPACE,
    captureSource: 'manual',
    origin: 'manual',
    tags: ['开票'],
    evidence: [{ sourceKey: turnA.turnId }],
  });

  // 新线程 B：相关提问 → 注入可观测（ROADMAP DoD 第三步）
  store.createThread({ id: 'thread_B', title: 'case B', status: 'idle', mode: 'agent', workspace: WORKSPACE });
  const promptB = '上海分所 开票信息 是什么来着？';
  const turnB = turns.startTurn('thread_B', { prompt: promptB });
  await sleep(300);

  // 会话 A 的 kernel prompt（写入前无记忆）不含注入块；会话 B 的 kernel prompt
  // 携带完整注入块（跨会话召回端到端 - kernel prompt 实参捕获面）
  const promptOf = (prompt) => promptCalls.find((c) => c.text.startsWith(prompt))?.text ?? '';
  const kernelA = promptCalls.find((c) => c.text.includes('无关问候开场白'))?.text ?? '';
  const kernelB = promptOf(promptB);
  const diag = await memoryStore.diagnostics();
  const eventsB = store.eventsSince('thread_B', 0);
  const rememberedB = eventsB.find((e) => e.kind === 'pipeline_stage' && e.stage === 'input_remembered');
  const userItemB = store.listItemsOfTurn(turnB.turnId).find((i) => i.kind === 'user_message');

  check('D1', '跨会话召回 DoD：会话 A 写入 → 新线程相关提问 → kernel prompt 实参含注入块（Relevant long-term memories for this turn: + - [id] (workspace) 内容）；写入前的会话 A prompt 无注入块',
    kernelB.includes('Relevant long-term memories for this turn:')
      && kernelB.includes(`- [${memA.id}] (workspace) ${MEM_CONTENT}`)
      && kernelB.startsWith(promptB)
      && !kernelA.includes('Relevant long-term memories'),
    `kernelB=${JSON.stringify(kernelB.slice(0, 160))}… cleanA=${!kernelA.includes('Relevant long-term memories')}`);

  check('D2', '注入可观测（等价翻译通道）：thread_B pipeline_stage input_remembered 事件携带 memoryIds+instructions；user_message item 保持原始 prompt（注入只进内核）',
    Boolean(rememberedB) && Array.isArray(rememberedB?.details?.memoryIds)
      && rememberedB?.details?.memoryIds?.includes(memA.id)
      && String(rememberedB?.details?.instructions?.[0] ?? '').includes('Relevant long-term memories for this turn:')
      && userItemB?.text === promptB,
    `remembered=${JSON.stringify(rememberedB?.details)?.slice(0, 120)} userItemKeep=${userItemB?.text === promptB}`);

  check('D3', 'diagnostics.lastInjectedIds 更新（含记忆 id）',
    diag.lastInjectedIds.includes(memA.id),
    JSON.stringify(diag.lastInjectedIds));

  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch { /* disposable */ }
}

// ===========================================================================
// E. memory_* four tools over a REAL mcp-server child (HTTP-face backed)
// ===========================================================================
{
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
  const { ApprovalGate } = await imp('server/approval-gate.js');
  const { GuiToolContext } = await imp('server/gui-tools.js');
  const { createHttpServer } = await imp('server/http-server.js');

  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b5-c1-face-'));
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
    sessionCreate: async () => 'ses_b5_c1_face',
    sessionPromptAsync: async () => {},
    sessionAbort: async () => {},
    sessionPermissionReply: async () => {},
    toolIds: async () => ['juscite-gui_memory_search', 'juscite-gui_memory_create'],
    health: async () => ({ healthy: true }),
    providers: async () => ({}),
  };
  const sidecar = {
    ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
    getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
  };
  const delegate = new OpenCodeDelegate(sidecar, fakeClient, { guiTools, approvalGate: gate }, store);
  const turns = new TurnManager(store, bus, delegate, 'auto');
  const faceMemoryStore = new (await imp('memory/memory-store.js')).FileMemoryStore({
    rootDir: join(dataDir, 'memory'),
    config: { enabled: true, maxInjectedRecords: 8 },
  });
  const faceServer = createHttpServer({
    config: { host: '127.0.0.1', port: 18993, dataDir, insecure: true, token: '', approvalPolicy: 'auto', startedAt: new Date() },
    store,
    bus,
    turns,
    servedModel: 'glm-5.3-flash',
    guiTools,
    gate,
    memoryStore: faceMemoryStore,
  });
  await listenWithRetry(faceServer, 18993, 'c1-face');
  const face = { base: 'http://127.0.0.1:18993' };

  const threadWs = join(TMP, 'ws-tools');
  store.createThread({ id: 'thread_b5_c1', title: 'c1', status: 'idle', mode: 'agent', workspace: threadWs });
  turns.startTurn('thread_b5_c1', { prompt: 'b5 c1 probe' });
  await sleep(250);
  let partSeq = 0;
  const pushToolPart = (tool) => {
    kernelHandler?.({
      type: 'message.part.updated',
      properties: {
        sessionID: 'ses_b5_c1_face',
        part: { id: `part_c1_${++partSeq}`, type: 'tool', tool: `juscite-gui_${tool}`, state: { status: 'running', input: {} } },
      },
    });
  };

  const mcp = spawn(process.execPath, [MCP_ENTRY], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_URL: face.base, JUSCITE_RUNTIME_TOKEN: '', JUSCITE_APPROVAL_TIMEOUT_MS: '10000' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  started.push(mcp);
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
  const rpc = (method, params) =>
    new Promise((resolveRpc) => {
      const id = nextId++;
      pending.set(id, resolveRpc);
      mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  const parseTool = (msg) => {
    let parsed = null;
    try {
      parsed = JSON.parse(msg.result?.content?.[0]?.text);
    } catch {
      /* keep null */
    }
    return { isError: msg.result?.isError === true, parsed };
  };
  try {
    await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe-b5-c1', version: '0' } });
    mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })}\n`);

    const listed = await rpc('tools/list', {});
    const names = (listed.result?.tools ?? []).map((t) => t.name);
    check('E1', 'tools/list：4 个 memory_* 工具全部注册（真实 mcp-server 子进程面）',
      names.includes('memory_search') && names.includes('memory_create') && names.includes('memory_update') && names.includes('memory_delete'),
      `memory=${names.filter((n) => n.startsWith('memory_')).length}`);

    // create（工具面 ctx.workspace 落到 thread.workspace；sourceThreadId 归因）
    pushToolPart('memory_create');
    const tCreate = await rpc('tools/call', { name: 'memory_create', arguments: { content: '工具面写入标记词戊常驻排版规则', scope: 'workspace', capture_source: 'manual', recall_policy: 'relevant', tags: ['工具往返'] } });
    const created = parseTool(tCreate);
    const toolMemId = created.parsed?.memory?.id ?? '';
    check('E2', 'memory_create 工具往返：201 落库（workspace=thread.workspace、sourceThreadId 归因）',
      !created.isError && /^[A-Za-z0-9._-]{1,200}$/.test(toolMemId)
        && created.parsed?.memory?.workspace === threadWs
        && created.parsed?.memory?.sourceThreadId === 'thread_b5_c1',
      JSON.stringify(created.parsed)?.slice(0, 160));

    // search
    pushToolPart('memory_search');
    const tSearch = await rpc('tools/call', { name: 'memory_search', arguments: { query: '标记词戊', limit: 5 } });
    const searched = parseTool(tSearch);
    check('E3', 'memory_search 工具往返：query 命中 {total, memories[]}',
      !searched.isError && searched.parsed?.total >= 1
        && (searched.parsed?.memories ?? []).some((m) => m.id === toolMemId),
      `total=${searched.parsed?.total}`);

    // update（policy on-request 在 auto 档直通）：disabled=true/false
    pushToolPart('memory_update');
    const tUpdate = await rpc('tools/call', { name: 'memory_update', arguments: { id: toolMemId, disabled: true } });
    const updated = parseTool(tUpdate);
    pushToolPart('memory_update');
    const tRestore = await rpc('tools/call', { name: 'memory_update', arguments: { id: toolMemId, disabled: false } });
    const restored = parseTool(tRestore);
    check('E4', 'memory_update 工具往返：disabled=true 置 disabledAt、=false 清除',
      !updated.isError && typeof updated.parsed?.memory?.disabledAt === 'string'
        && !restored.isError && restored.parsed?.memory?.disabledAt === undefined,
      `disabledAt=${updated.parsed?.memory?.disabledAt ?? 'NONE'}`);

    // policy 拒绝面：secret → isError secret_rejected；automatic 低置信 → confirmation_required
    pushToolPart('memory_create');
    const tSecret = await rpc('tools/call', { name: 'memory_create', arguments: { content: '验证码：8848 分所口令不要记', scope: 'workspace', capture_source: 'automatic', confidence: 0.95, category: 'profile' } });
    const secretP = parseTool(tSecret);
    pushToolPart('memory_create');
    const tLow = await rpc('tools/call', { name: 'memory_create', arguments: { content: '工具面低置信自动捕获标记词己', scope: 'workspace', capture_source: 'automatic', confidence: 0.4, category: 'profile' } });
    const lowP = parseTool(tLow);
    check('E5', 'memory_create policy 拒绝面（技术储备原型 execute catch 语义）：secret → isError {code:secret_rejected}；automatic 低置信 → isError {code:confirmation_required,confirmationRequired:true}（模型可据此改走 confirmed）',
      secretP.isError === true && secretP.parsed?.code === 'secret_rejected' && secretP.parsed?.confirmationRequired === false
        && lowP.isError === true && lowP.parsed?.code === 'confirmation_required' && lowP.parsed?.confirmationRequired === true,
      `secret=${JSON.stringify(secretP.parsed)} low=${JSON.stringify(lowP.parsed)}`);

    // delete（软删 tombstone）
    pushToolPart('memory_delete');
    const tDelete = await rpc('tools/call', { name: 'memory_delete', arguments: { id: toolMemId } });
    const deleted = parseTool(tDelete);
    check('E6', 'memory_delete 工具往返：软删 tombstone（deletedAt 置位）',
      !deleted.isError && typeof deleted.parsed?.memory?.deletedAt === 'string',
      `deletedAt=${deleted.parsed?.memory?.deletedAt ?? 'NONE'}`);
  } finally {
    mcp.kill('SIGKILL');
    await new Promise((r) => faceServer.close(r));
    try {
      rmSync(dataDir, { recursive: true, force: true });
    } catch { /* disposable */ }
  }
}

// ===========================================================================
// F. disabled face (JUSCITE_MEMORY=off): routes 503 + diagnostics zero + cap off
// ===========================================================================
const rtOff = await spawnRtWithRetry({
  port: 18991,
  extraEnv: { JUSCITE_MEMORY: 'off' },
  label: 'memory-off',
});
try {
  const h = { authorization: `Bearer ${rtOff.token}` };
  const get = (p) => req(rtOff, p, { headers: h });
  const post = (p, body) => req(rtOff, p, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body });
  const list = await get('/v1/memory');
  const create = await post('/v1/memory', { content: 'x', scope: 'user' });
  const patch = await req(rtOff, '/v1/memory/m1', { method: 'PATCH', headers: { ...h, 'content-type': 'application/json' }, body: '{}' });
  const del = await req(rtOff, '/v1/memory/m1', { method: 'DELETE', headers: h });
  const diag = await get('/v1/memory/diagnostics');
  const info = await get('/v1/runtime/info');
  const cap = info.json?.capabilities?.memory;
  check('F1', '关面（JUSCITE_MEMORY=off）：list/create/patch/delete → 503 capability_unavailable "memory store is unavailable"（技术储备原型 store-undefined 分支）',
    list.status === 503 && list.json?.code === 'capability_unavailable'
      && create.status === 503 && patch.status === 503 && del.status === 503
      && /memory store is unavailable/.test(String(list.json?.message ?? '')),
    `list=${list.status} create=${create.status} patch=${patch.status} del=${del.status}`);
  check('F2', '关面：diagnostics 全零形状 200（技术储备原型口径 enabled:false/rootDir:""）+ capabilities.memory={status:disabled,enabled:false,available:false}',
    diag.status === 200 && diag.json?.enabled === false && diag.json?.rootDir === ''
      && diag.json?.activeCount === 0 && diag.json?.tombstoneCount === 0 && Array.isArray(diag.json?.lastInjectedIds)
      && cap?.status === 'disabled' && cap?.enabled === false && cap?.available === false,
    `diag=${JSON.stringify(diag.json)} cap=${JSON.stringify(cap)}`);
} finally {
  cleanupRt(rtOff);
}

process.exit(finish('probe-b5-c1-memory'));
