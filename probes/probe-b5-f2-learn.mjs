#!/usr/bin/env node
/**
 * probe-b5-f2-learn - F2 学习迭代六命令固化守卫（2026-11-16，ROADMAP B5）。
 *
 * 验收底册：.tmp-bughunt/audit/named-caliber-1.md §C1（MemoryRecord
 * origin:'learning-iteration' + sourceIterationId 记录形状行）+ §B1 逐工具形状
 * 表的 policy 纪律（defineTool policy → 审批门 policy 面）+ ROADMAP.md:55 F2
 * DoD「六命令全通（status/list/get/queue/cancel/rollback），无启动 ERROR」。
 * 实现正本 = 原版壳 LearningIterationRuntime（out/main/index.cjs
 * :10542 起，只读取证；考古 docs/archaeology/01-kun-shell-runtime.md，参照目录已归档 _archive-legacy/juscite-Kun版/），本仓改写为 runtime 进程内服务
 *（runtime/src/learning/learning-iteration.ts）。
 *
 * 守卫面：
 *   A. 静态语义：六工具具名放行（裸名 + juscite-gui 前缀名；LEGAL_11/
 *      KNOWLEDGE_14 不膨胀）+ policy 面接 B2 审批门（读三 auto、变三
 *      on-request）+ 上下文阶梯 + 服务模块六命令方法面。
 *   B. spawned runtime（stub delegate）：无启动 ERROR（F2 启动 ERROR
 *      "no route /v1/knowledge/tree" 收敛判据：日志零 ERROR + knowledge tree
 *      200）+ 六命令 HTTP 面：status 形状 → 种子线程 → queue 全程跑到 failed
 *      记录（stub 输出非 JSON → 原版重试两次语义）→ list/get/rollback 不可
 *      回滚档/cancel 空闲档/坏 id 400/未知 id 404。
 *   C. 金路径（in-process face + 真 C2 知识库 + 真记忆库 + 真 TurnManager 分
 *      析轮，fake kernel 只回文本）：queue → 采集（thread/process 源）→ 分析
 *      轮返回合规 JSON → 验证门槛（证据≥2 独立线程源/置信度/敏感标识）→ 发布
 *      （记忆 origin=learning-iteration+sourceIterationId+tags、知识笔记
 *      学习沉淀/ + frontmatter + artifact 标记 + 真受管根落盘 + sync）→
 *      status/list/get 全形状 → rollback 全链（记忆软删、知识文件删除、
 *      manifest rolled_back、REPORT ## 回滚）→ 二次 rollback 拒绝 + MCP 面
 *      （真 mcp-server 子进程：tools/list 六工具 + list/get/status 往返）。
 *   D. 关停面（JUSCITE_LEARNING_ITERATION=off）：status disabled 形状 + queue
 *      具名拒绝 + 启动日志零 ERROR 且无 ready 行。
 *
 * 运行：node probes/probe-b5-f2-learn.mjs（端口冲突等 3 秒重试一次）
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, sleep, spawnRt, waitReady, cleanupRt, req, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const MCP_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');
const TMP = mkdtempSync(join(tmpdir(), 'juscite-b5-f2-probe-'));
const FIXTURE_ROOT = join(TMP, 'knowledge-src');
const NOTE_BODY = [
  '# 合同交付前核对清单',
  '',
  '## 主体与权限',
  '',
  '- 核对签约主体全称与盖章一致性，确认经办人授权范围。',
  '- 核对合同附件清单是否齐全，缺项先列补件计划。',
  '',
  '## 条款顺序',
  '',
  '- 先核对违约责任条款，再核对付款与交付条款。',
  '- 争议解决条款放在最后复核，确认管辖约定与文本一致。',
  '',
  '## 证据引用',
  '',
  '- 每一项事实陈述都要能落到证据清单编号，缺证据的改为待确认表述。',
].join('\n');

const started = [];
process.on('exit', () => {
  for (const child of started) {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* disposable */ }
});

if (!existsSync(MCP_ENTRY)) {
  check('PRE-0', 'mcp-server.js 已构建', false, MCP_ENTRY);
  process.exit(finish('probe-b5-f2-learn'));
}

// 合成知识库语料（只写探针自建临时目录）
mkdirSync(FIXTURE_ROOT, { recursive: true });
writeFileSync(join(FIXTURE_ROOT, '合同审查手册.md'), '# 合同审查手册\n\n交付前按清单核对违约责任与付款条款，逐项落到证据编号。\n', 'utf8');

/** The scripted learning model result (validated by the original gates). */
function buildLearningResult(threadA, threadB) {
  return {
    title: '合同审查偏好沉淀',
    summary: '这次记录了你在合同审查里先核对违约责任再核对付款条款的顺序，并沉淀了一份交付前核对清单。',
    reportMarkdown: '## 这次学到了什么\\n\\n记录了你的合同审查核对顺序。\\n\\n## 会带来哪些提升\\n\\n以后处理合同会按你确认的顺序逐项核对。\\n\\n## 以后会怎样帮你\\n\\n遇到同类合同会直接采用这份交付前核对清单。',
    memories: [
      {
        action: 'create',
        content: '审查合同时优先核对违约责任条款，再核对付款与交付条款。',
        scope: 'user',
        category: 'preference',
        recallPolicy: 'relevant',
        tags: ['合同审查'],
        confidence: 0.9,
        explicitCorrection: false,
        evidence: [{ sourceKey: `thread:${threadA}`, note: '用户明确表达了核对顺序偏好' }, { sourceKey: `thread:${threadB}`, note: '再次确认同样的顺序' }],
      },
      {
        action: 'create',
        content: '出具法律意见前先列证据清单，再写分析与结论。',
        scope: 'user',
        category: 'workflow',
        recallPolicy: 'relevant',
        tags: ['工作流'],
        confidence: 0.88,
        explicitCorrection: false,
        evidence: [{ sourceKey: `thread:${threadA}` }, { sourceKey: `thread:${threadB}` }],
      },
    ],
    skills: [],
    knowledgeNotes: [
      {
        action: 'create',
        path: '学习沉淀/资料摘要/合同交付前核对清单.md',
        title: '合同交付前核对清单',
        summary: '交付合同文书前逐项核对主体、条款顺序与证据引用的清单',
        content: NOTE_BODY,
        evidence: [{ sourceKey: `thread:${threadA}` }],
      },
    ],
    rejected: [{ title: '当事人身份信息', reason: '属于案件事实，需要用户确认后才能保存' }],
  };
}

const LEARNING_RESULT_TEXT = (result) =>
  `BEGIN_LEARNING_RESULT\n${JSON.stringify(result, null, 2)}\nEND_LEARNING_RESULT`;

// ===========================================================================
// A. static semantics: named allow-list + policy face + service surface
// ===========================================================================
{
  const allow = await imp('server/tool-allowlist.js');
  const guiTools = await imp('server/gui-tools.js');
  const LEARNING_6 = [...guiTools.LEARNING_TOOL_NAMES];
  check('A1', 'F2 工具名单口径：LEARNING_TOOL_NAMES 恰 6 名（status/list/get/queue/cancel/rollback）',
    LEARNING_6.length === 6
      && JSON.stringify([...LEARNING_6].sort()) === JSON.stringify([
        'learning_iteration_cancel', 'learning_iteration_get', 'learning_iteration_list',
        'learning_iteration_queue', 'learning_iteration_rollback', 'learning_iteration_status',
      ]),
    JSON.stringify(LEARNING_6));

  check('A2', '具名放行：6 名裸名 + juscite-gui 前缀名全部放行（LEGAL_11/KNOWLEDGE_14 不膨胀——B3/B5 口径不回退）',
    LEARNING_6.every((n) => allow.isAllowedToolId(n) === true && allow.isAllowedToolId(`juscite-gui_${n}`) === true)
      && allow.LEGAL_TOOL_NAMES.length === 11
      && allow.KNOWLEDGE_FAMILY_TOOL_NAMES.length === 14
      && allow.isAllowedToolId('data_compliance') === true,
    `legal=${allow.LEGAL_TOOL_NAMES.length} knowledge=${allow.KNOWLEDGE_FAMILY_TOOL_NAMES.length}`);

  check('A3', 'policy 面接 B2 审批门：读三（status/list/get）auto=whitelist-fallback；变三（queue/cancel/rollback）on-request=每 asking 策略全挂门',
    ['learning_iteration_status', 'learning_iteration_list', 'learning_iteration_get'].every((n) => allow.toolPolicyFace(n, 'on-request') === 'whitelist-fallback' && allow.toolPolicyFace(n, 'suggest') === 'whitelist-fallback')
      && ['learning_iteration_queue', 'learning_iteration_cancel', 'learning_iteration_rollback'].every((n) => allow.toolPolicyFace(n, 'on-request') === 'approval-gate' && allow.toolPolicyFace(n, 'suggest') === 'approval-gate' && allow.toolPolicyFace(n, 'untrusted') === 'approval-gate')
      && LEARNING_6.every((n) => allow.toolPolicyFace(n, 'auto') === 'whitelist-fallback'),
    `queue@on-request=${allow.toolPolicyFace('learning_iteration_queue', 'on-request')} status@suggest=${allow.toolPolicyFace('learning_iteration_status', 'suggest')}`);

  check('A4', '上下文阶梯：6 名全部入 MCP_CONTEXT_TOOL_NAMES（审批归因必需）',
    LEARNING_6.every((n) => guiTools.mcpContextToolNameOf(`juscite-gui_${n}`) === n && guiTools.mcpContextToolNameOf(n) === n),
    '');

  const svc = await imp('learning/learning-iteration.js');
  check('A5', '服务模块六命令方法面 + 关停/自动档开关在位',
    typeof svc.LearningIterationRuntime === 'function'
      && ['status', 'list', 'get', 'queue', 'cancel', 'rollback'].every((m) => typeof svc.LearningIterationRuntime.prototype[m] === 'function')
      && svc.learningDisabledByConfig({ JUSCITE_LEARNING_ITERATION: 'off' }) === true
      && svc.learningDisabledByConfig({}) === false,
    'methods ok');
}

// ===========================================================================
// helpers
// ===========================================================================
async function spawnRtWithRetry({ port, extraEnv, label, dataDir }) {
  let rt = spawnRt({ port, extraEnv, dataDir });
  let ready = await waitReady(rt, 12000);
  if (!ready) {
    cleanupRt(rt);
    process.stderr.write(`[probe-b5-f2] runtime ${label} not ready on ${port}, retry in 3s\n`);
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
    process.stderr.write(`[probe-b5-f2] port ${port} busy (${label}), retry in 3s\n`);
    await sleep(3000);
    await attempt();
  }
  return port;
}

/** Wait until the pipeline settles: running=false AND a message that is no
 * longer a running-phase message (poll every 300ms; deadline 45s). */
async function waitSettled(learning, timeoutMs = 45_000) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeoutMs) {
    last = await learning.status();
    if (last.running === false && last.queued === false && last.status !== 'running' && last.status !== 'waiting') return last;
    await sleep(300);
  }
  return last;
}

// ===========================================================================
// B. spawned runtime (stub delegate): startup log + six-command HTTP face
// ===========================================================================
const rtDataDir = join(TMP, 'rt-data');
const rt = await spawnRtWithRetry({
  port: 18955,
  extraEnv: { JUSCITE_DELEGATE: 'stub' },
  dataDir: rtDataDir,
  label: 'f2-endpoints',
});
try {
  const h = { authorization: `Bearer ${rt.token}` };
  const get = (p) => req(rt, p, { headers: h });
  const post = (p, body) => req(rt, p, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body });

  // 行为断言：无启动 ERROR（F2 收敛判据）
  const combined = `${rt.stdout}\n${rt.stderr}`;
  const knowledgeTree = await get('/v1/knowledge/tree');
  check('B1', '无启动 ERROR：日志零 [ERROR] 且零 "no route /v1/knowledge/tree"，learning ready 行在位，knowledge tree 200（原壳启动 ERROR 根因收敛）',
    !/\[ERROR\]/.test(combined) && !combined.includes('no route /v1/knowledge/tree')
      && combined.includes('learning-iteration ready')
      && knowledgeTree.status === 200 && Array.isArray(knowledgeTree.json?.nodes),
    `errHits=${(combined.match(/\[ERROR\][^\n]*/g) ?? []).length} tree=${knowledgeTree.status}`);

  const status0 = await get('/v1/learning-iteration/status');
  const s0 = status0.json ?? {};
  check('B2', 'GET status 初始形状：enabled=true、idle、eligibleToday/queued/running/baselineProgress/pendingSourceCount 全字段、message 文案在位',
    status0.status === 200 && s0.enabled === true && s0.status === 'idle' && s0.queued === false && s0.running === false
      && s0.eligibleToday === true && typeof s0.baselineProgress === 'number' && Number.isFinite(s0.pendingSourceCount)
      && typeof s0.message === 'string' && s0.message.length > 0,
    JSON.stringify(s0)?.slice(0, 160));

  // 种子线程（stub delegate 回固定文本 → 分析轮必产出 failed 记录：原版重试两次语义）
  const seed = await post('/v1/threads', { title: '学习种子', mode: 'agent' });
  const seedId = seed.json?.id;
  await post(`/v1/threads/${seedId}/turns`, { prompt: '请按先违约责任后付款条款的顺序帮我审查这份合同草稿。' });
  await sleep(1200);

  const queued = await post('/v1/learning-iteration/queue', {});
  check('B3a', 'POST queue：{ok:true, message:"正在准备学习"}（命令接受语义）',
    queued.status === 200 && queued.json?.ok === true && queued.json?.message === '正在准备学习',
    JSON.stringify(queued.json));

  const sRun = await waitSettled(learningProbeStub(rt));
  const failed = await get('/v1/learning-iteration/list');
  const records = failed.json?.records ?? [];
  const failedRecord = records.find((r) => r.status === 'failed');
  check('B3b', 'queue 全程：stub 输出非 JSON → 原版两次重试语义 → failed 记录在案（status 消息含 学习迭代失败）',
    Boolean(failedRecord) && typeof sRun.message === 'string' && sRun.message.includes('学习迭代失败')
      && failedRecord.counts?.sources >= 1 && failedRecord.canRollback === false
      && failedRecord.id && failedRecord.startedAt && failedRecord.finishedAt && typeof failedRecord.reportPath === 'string',
    `records=${records.length} msg=${String(sRun.message).slice(0, 60)}`);

  const got = await get(`/v1/learning-iteration/${failedRecord.id}`);
  check('B4', 'GET get：{ok:true, detail{summary(含 counts 全字段), reportMarkdown 含 学习迭代失败, userReport 三段}}',
    got.status === 200 && got.json?.ok === true && got.json?.detail?.summary?.status === 'failed'
      && ['sources', 'threads', 'knowledgeFiles', 'uploadedFiles', 'generatedFiles', 'memoriesCreated', 'memoriesUpdated', 'memoriesDisabled', 'skillsCreated', 'skillsUpdated', 'knowledgeNotesCreated', 'knowledgeNotesUpdated', 'rejected'].every((k) => k in (got.json?.detail?.summary?.counts ?? {}))
      && String(got.json?.detail?.reportMarkdown ?? '').includes('学习迭代失败')
      && typeof got.json?.detail?.userReport?.overview === 'string',
    `md=${String(got.json?.detail?.reportMarkdown ?? '').slice(0, 50)}`);

  const badId = await get(`/v1/learning-iteration/${encodeURIComponent('bad id')}`);
  const unknownId = await get('/v1/learning-iteration/2100-01-01-000000-deadbeef');
  check('B5', '错误语义（原版 validateRunId + 记录面）：非法 id→400 validation_error；未知 id→404 not_found',
    badId.status === 400 && badId.json?.code === 'validation_error'
      && unknownId.status === 404 && unknownId.json?.code === 'not_found',
    `bad=${badId.status} unknown=${unknownId.status}`);

  const rb = await post(`/v1/learning-iteration/${failedRecord.id}/rollback`, {});
  const rbUnknown = await post('/v1/learning-iteration/2100-01-01-000000-deadbeef/rollback', {});
  const cancelIdle = await post('/v1/learning-iteration/cancel', {});
  check('B6', 'rollback 不可回滚档（canRollback=false→{ok:false,不可回滚}）+ 未知 id→404 + cancel 空闲档 {ok:true,当前没有等待或运行中}',
    rb.status === 200 && rb.json?.ok === false && String(rb.json?.message ?? '').includes('不可回滚')
      && rbUnknown.status === 404
      && cancelIdle.status === 200 && cancelIdle.json?.ok === true && String(cancelIdle.json?.message ?? '').includes('当前没有等待或运行中'),
    `rb=${JSON.stringify(rb.json)} cancel=${JSON.stringify(cancelIdle.json)}`);
} finally {
  cleanupRt(rt);
}

/** the spawned runtime exposes only HTTP - poll its status endpoint. */
function learningProbeStub(rt) {
  return {
    status: async () => {
      const r = await req(rt, '/v1/learning-iteration/status', { headers: { authorization: `Bearer ${rt.token}` } });
      return r.json ?? {};
    },
  };
}

// ===========================================================================
// C. golden path: real stores + real TurnManager analysis turn + MCP face
// ===========================================================================
{
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
  const { ApprovalGate } = await imp('server/approval-gate.js');
  const { GuiToolContext } = await imp('server/gui-tools.js');
  const { createHttpServer } = await imp('server/http-server.js');
  const { FileKnowledgeStore } = await imp('knowledge/knowledge-store.js');
  const { FileMemoryStore } = await imp('memory/memory-store.js');
  const { LearningIterationRuntime } = await imp('learning/learning-iteration.js');

  const dataDir = join(TMP, 'golden-data');
  mkdirSync(dataDir, { recursive: true });
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const gate = new ApprovalGate(store, bus, { timeoutMs: 10000 });
  const guiTools = new GuiToolContext();
  const knowledgeStore = new FileKnowledgeStore({ rootDir: join(dataDir, 'knowledge'), sourceRoots: [FIXTURE_ROOT] });
  const memoryStore = new FileMemoryStore({ rootDir: join(dataDir, 'memory'), config: { enabled: true, maxInjectedRecords: 8 } });

  let kernelHandler = null;
  const learningResult = buildLearningResult('thread_learn_a', 'thread_learn_b');
  let promptBehavior = null;
  /** Set during the MCP section: the probe turn's promptAsync parks here so a
   * running turn exists while the child makes its tool calls (the approval
   * ask refuses orphaned calls for EVERY policy - B2-1). */
  let holdGate = null;
  const fakeClient = {
    ensurePump: async () => {},
    onEvent: (h) => {
      kernelHandler = h;
      return () => {
        kernelHandler = null;
      };
    },
    sessionCreate: async () => 'ses_b5_f2',
    sessionPromptAsync: async (sessionId, text) => {
      if (promptBehavior) await promptBehavior(sessionId, text);
    },
    sessionAbort: async () => {},
    sessionPermissionReply: async () => {},
    toolIds: async () => ['juscite-gui_learning_iteration_list', 'juscite-gui_learning_iteration_get'],
    health: async () => ({ healthy: true }),
    providers: async () => ({}),
  };
  const sidecar = {
    ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
    getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
  };
  const delegate = new OpenCodeDelegate(sidecar, fakeClient, { guiTools, approvalGate: gate }, store);
  const turns = new TurnManager(store, bus, delegate, 'auto');

  const learning = new LearningIterationRuntime({
    store,
    turns,
    knowledgeStore,
    memoryStore,
    dataDir,
    servedModel: 'glm-5.3-flash',
    logError: () => {},
  });

  let partSeq = 0;
  /** Emit kernel text-part frames (accumulated text + finish frame), then the
   * authoritative session.idle end marker (the delegate settles the exchange
   * on it - prompt_async flows converge there, opencode-delegate.ts:819). */
  const emitAssistantText = (text) => {
    const id = `part_f2_${++partSeq}`;
    kernelHandler?.({ type: 'message.part.updated', properties: { sessionID: 'ses_b5_f2', part: { id, type: 'text', text } } });
    kernelHandler?.({ type: 'message.part.updated', properties: { sessionID: 'ses_b5_f2', part: { id, type: 'text', text, time: { end: 1 } } } });
    kernelHandler?.({ type: 'message.updated', properties: { sessionID: 'ses_b5_f2', info: { id: `msg_${partSeq}`, role: 'assistant', finish: 'stop', providerID: 'fake', modelID: 'fake', tokens: {} } } });
    kernelHandler?.({ type: 'session.idle', properties: { sessionID: 'ses_b5_f2' } });
  };
  promptBehavior = async (_sessionId, text) => {
    if (text.includes('BEGIN_LEARNING_RESULT')) {
      emitAssistantText(LEARNING_RESULT_TEXT(learningResult));
      return;
    }
    if (holdGate) {
      await holdGate();
    }
    emitAssistantText('好的，已按你说明的顺序处理。');
  };

  const faceServer = createHttpServer({
    config: { host: '127.0.0.1', port: 18956, dataDir, insecure: true, token: '', approvalPolicy: 'auto', startedAt: new Date() },
    store,
    bus,
    turns,
    servedModel: 'glm-5.3-flash',
    guiTools,
    gate,
    knowledgeStore,
    memoryStore,
    learning,
  });
  await listenWithRetry(faceServer, 18956, 'f2-face');
  const face = { base: 'http://127.0.0.1:18956' };
  const faceReq = (p, init = {}) => fetch(face.base + p, { ...init, headers: { 'content-type': 'application/json', ...(init.headers ?? {}) }, signal: AbortSignal.timeout(20000) }).then(async (res) => ({ status: res.status, json: await res.json().catch(() => null) }));

  try {
    // ---- seed two real user threads (thread sources for evidence) ----
    const threadA = store.createThread({ id: 'thread_learn_a', title: '合同审查偏好', status: 'idle', mode: 'agent' });
    const threadB = store.createThread({ id: 'thread_learn_b', title: '法律意见工作流', status: 'idle', mode: 'agent' });
    turns.startTurn(threadA.id, { prompt: '我审查合同的习惯是先核对违约责任条款，再核对付款与交付条款。' });
    turns.startTurn(threadB.id, { prompt: '我出具法律意见前都会先列好证据清单，然后再写分析部分。' });
    await sleep(600);

    // ---- queue → run to completion ----
    const queueC = await faceReq('/v1/learning-iteration/queue', { method: 'POST', body: '{}' });
    check('C1', '金路径 queue：{ok:true, 正在准备学习}（HTTP face 与 in-process 服务一致）',
      queueC.status === 200 && queueC.json?.ok === true && queueC.json?.message === '正在准备学习',
      JSON.stringify(queueC.json));

    const settled = await waitSettled(learning, 60_000);
    const listC = await faceReq('/v1/learning-iteration/list');
    const recordsC = listC.json?.records ?? [];
    const completed = recordsC.find((r) => r.status === 'completed');
    check('C2', '金路径完成：status completed + 记录 counts（memoriesCreated=2、knowledgeNotesCreated=1、rejected≥1、canRollback=true、baselineComplete）',
      settled.status === 'completed' && Boolean(completed)
        && completed?.counts?.memoriesCreated === 2
        && completed?.counts?.knowledgeNotesCreated === 1
        && completed?.counts?.skillsCreated === 0
        && (completed?.counts?.rejected ?? 0) >= 1
        && completed?.canRollback === true,
      `status=${settled.status} counts=${JSON.stringify(completed?.counts)}`);

    const runId = completed?.id ?? '';
    const getC = await faceReq(`/v1/learning-iteration/${runId}`);
    check('C3', 'GET get：detail.reportMarkdown 三段结构 + userReport.overview 用户化文案（不暴露 sourceKey/JSON 字段名）',
      getC.status === 200 && getC.json?.ok === true
        && String(getC.json?.detail?.reportMarkdown ?? '').includes('这次学到了什么')
        && String(getC.json?.detail?.reportMarkdown ?? '').includes('会带来哪些提升')
        && String(getC.json?.detail?.reportMarkdown ?? '').includes('以后会怎样帮你')
        && String(getC.json?.detail?.userReport?.overview ?? '').length > 0
        && !String(getC.json?.detail?.userReport?.overview ?? '').includes('thread:'),
      `overview=${String(getC.json?.detail?.userReport?.overview ?? '').slice(0, 60)}`);

    // ---- publication verification: real memory store + real C2 knowledge ----
    const memories = await memoryStore.list({});
    const learned = memories.filter((m) => m.origin === 'learning-iteration' && m.sourceIterationId === runId);
    check('C4', '发布面（真记忆库）：2 条 origin=learning-iteration + sourceIterationId=runId + tags 含 learning-iteration + captureSource=automatic（audit §C1 记录形状）',
      memories.length === 2 && learned.length === 2
        && learned.every((m) => m.captureSource === 'automatic' && Array.isArray(m.tags) && m.tags.includes('learning-iteration') && m.confidence >= 0.85),
      `memories=${memories.length} learned=${learned.length}`);

    const notePath = '学习沉淀/资料摘要/合同交付前核对清单.md';
    let noteContent = '';
    try {
      noteContent = (await knowledgeStore.readFile(notePath, 'utf8')).content;
    } catch {
      noteContent = '';
    }
    const treeC = await knowledgeStore.tree();
    const flatten = (nodes, out = []) => {
      for (const n of nodes) {
        if (n.kind === 'file') out.push(n);
        if (Array.isArray(n.children)) flatten(n.children, out);
      }
      return out;
    };
    const noteNode = flatten(treeC).find((n) => n.path.replaceAll('\\', '/') === notePath);
    check('C5', '发布面（真 C2 知识库）：学习沉淀/ 笔记落盘受管根 + frontmatter source_iteration + artifact 标记 + 树节点可见',
      Boolean(noteNode) && noteNode?.kind === 'file' && noteContent.includes('<!-- juscite-learning-artifact -->')
        && noteContent.includes(`source_iteration: ${JSON.stringify(runId)}`)
        && noteContent.includes('合同交付前核对清单')
        && existsSync(join(dataDir, 'knowledge', 'files', ...notePath.split('/'))),
      `node=${JSON.stringify(noteNode)?.slice(0, 120)} contentHead=${noteContent.slice(0, 80)}`);

    // ---- rollback: full chain reversal ----
    const rbC = await faceReq(`/v1/learning-iteration/${runId}/rollback`, { method: 'POST', body: '{}' });
    check('C6', 'rollback 全链：{ok:true, 学习迭代已回滚。, record.status=rolled_back}',
      rbC.status === 200 && rbC.json?.ok === true && rbC.json?.message === '学习迭代已回滚。' && rbC.json?.record?.status === 'rolled_back',
      JSON.stringify(rbC.json)?.slice(0, 160));

    const memoriesAfter = await memoryStore.list({});
    const tombstones = await memoryStore.list({ includeDeleted: true });
    let noteGone = false;
    try {
      await knowledgeStore.readFile(notePath, 'utf8');
    } catch (err) {
      noteGone = err?.code === 'ENOENT';
    }
    const gotAfter = await faceReq(`/v1/learning-iteration/${runId}`);
    check('C7', '回滚核验：活跃记忆归零（墓碑 2 带 deletedAt）+ 知识笔记 ENOENT + manifest rolled_back + REPORT 含 ## 回滚',
      memoriesAfter.length === 0 && tombstones.length === 2 && tombstones.every((m) => Boolean(m.deletedAt))
        && noteGone === true
        && gotAfter.json?.detail?.summary?.status === 'rolled_back'
        && String(gotAfter.json?.detail?.reportMarkdown ?? '').includes('## 回滚'),
      `active=${memoriesAfter.length} tombstones=${tombstones.length} noteGone=${noteGone}`);

    const rbAgain = await faceReq(`/v1/learning-iteration/${runId}/rollback`, { method: 'POST', body: '{}' });
    check('C8', '二次 rollback：{ok:false, 不可回滚或已经回滚}（幂等拒绝语义）',
      rbAgain.status === 200 && rbAgain.json?.ok === false && String(rbAgain.json?.message ?? '').includes('不可回滚'),
      JSON.stringify(rbAgain.json));

    // ---- MCP face: REAL mcp-server child, six tools listed + round-trips ----
    // A HELD running turn on threadA: the exact-tool context ladder resolves
    // from the pushed tool parts AND the approval ask needs a running turn
    // (orphaned calls refuse for every policy - B2-1). Released in `finally`.
    let releaseHeld = null;
    holdGate = () => new Promise((r) => { releaseHeld = r; });
    turns.startTurn(threadA.id, { prompt: '学习迭代管理工具面探针轮。' });
    await sleep(400);
    const pushToolPart = (tool) => {
      kernelHandler?.({
        type: 'message.part.updated',
        properties: {
          sessionID: 'ses_b5_f2',
          part: { id: `part_f2_tool_${++partSeq}`, type: 'tool', tool: `juscite-gui_${tool}`, state: { status: 'running', input: {} } },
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
      await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe-b5-f2', version: '0' } });
      mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })}\n`);

      const listed = await rpc('tools/list', {});
      const names = (listed.result?.tools ?? []).map((t) => t.name).filter((n) => n.startsWith('learning_iteration_'));
      check('C9', 'tools/list：6 个 learning_iteration_* 工具全部注册（B2-1 在位的 juscite-gui server 面）',
        listed.result?.tools?.length >= 6 && names.length === 6,
        `learning=${names.length}`);

      pushToolPart('learning_iteration_status');
      const tStatus = parseTool(await rpc('tools/call', { name: 'learning_iteration_status', arguments: {} }));
      pushToolPart('learning_iteration_list');
      const tList = parseTool(await rpc('tools/call', { name: 'learning_iteration_list', arguments: {} }));
      pushToolPart('learning_iteration_get');
      const tGet = parseTool(await rpc('tools/call', { name: 'learning_iteration_get', arguments: { id: runId } }));
      check('C10', '工具面往返：status（enabled/status 字段）+ list（records 含 rolled_back 记录）+ get（detail.summary.rolled_back）全通',
        !tStatus.isError && tStatus.parsed?.enabled === true && typeof tStatus.parsed?.status === 'string'
          && !tList.isError && (tList.parsed?.records ?? []).some((r) => r.id === runId && r.status === 'rolled_back')
          && !tGet.isError && tGet.parsed?.detail?.summary?.status === 'rolled_back',
        `status=${tStatus.parsed?.status} list=${(tList.parsed?.records ?? []).length} get=${tGet.parsed?.detail?.summary?.status}`);

      pushToolPart('learning_iteration_rollback');
      const tRollback = parseTool(await rpc('tools/call', { name: 'learning_iteration_rollback', arguments: { id: runId } }));
      check('C11', '工具面 rollback 语义回传：已回滚记录 {ok:false, 不可回滚} 经 MCP face 原样可达模型',
        !tRollback.isError && tRollback.parsed?.ok === false && String(tRollback.parsed?.message ?? '').includes('不可回滚'),
        JSON.stringify(tRollback.parsed));
    } finally {
      if (releaseHeld) releaseHeld();
      holdGate = null;
      await sleep(400);
      mcp.kill('SIGKILL');
    }
  } finally {
    await new Promise((r) => faceServer.close(r));
    try {
      learning.stop();
    } catch { /* disposable */ }
  }
}

// ===========================================================================
// D. disabled face (JUSCITE_LEARNING_ITERATION=off)
// ===========================================================================
const rtOff = await spawnRtWithRetry({
  port: 18957,
  extraEnv: { JUSCITE_LEARNING_ITERATION: 'off' },
  label: 'learning-off',
});
try {
  const h = { authorization: `Bearer ${rtOff.token}` };
  const statusD = await req(rtOff, '/v1/learning-iteration/status', { headers: h });
  const queueD = await req(rtOff, '/v1/learning-iteration/queue', { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: '{}' });
  const listD = await req(rtOff, '/v1/learning-iteration/list', { headers: h });
  const cancelD = await req(rtOff, '/v1/learning-iteration/cancel', { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: '{}' });
  const getD = await req(rtOff, '/v1/learning-iteration/2100-01-01-000000-deadbeef', { headers: h });
  const rbD = await req(rtOff, '/v1/learning-iteration/2100-01-01-000000-deadbeef/rollback', { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: '{}' });
  const combined = `${rtOff.stdout}\n${rtOff.stderr}`;
  check('D1', '关停面：status {enabled:false,status:disabled} + queue 具名拒绝（请先在设置中开启）+ list {ok:false} + cancel ok + get 404 + rollback 409',
    statusD.status === 200 && statusD.json?.enabled === false && statusD.json?.status === 'disabled'
      && queueD.status === 200 && queueD.json?.ok === false && String(queueD.json?.message ?? '').includes('请先在设置中开启')
      && listD.json?.ok === false
      && cancelD.json?.ok === true
      && getD.status === 404
      && rbD.status === 409,
    `status=${JSON.stringify(statusD.json)?.slice(0, 80)} queue=${JSON.stringify(queueD.json)} rb=${rbD.status}`);
  check('D2', '关停面启动日志：零 [ERROR] 且无 learning-iteration ready 行（服务未构造的诚实档）',
    !/\[ERROR\]/.test(combined) && !combined.includes('learning-iteration ready'),
    `errHits=${(combined.match(/\[ERROR\][^\n]*/g) ?? []).length}`);
} finally {
  cleanupRt(rtOff);
}

process.exit(finish('probe-b5-f2-learn'));
