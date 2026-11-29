#!/usr/bin/env node
/**
 * probe-b2-guardrails11 — SPEC §11 七项护栏逐项触发实测（B2 施工固化探针，
 * 每项一档触发断言；盘点结论逐项记账见 docs/internal/improvement-log.md B2 §11 条）。
 *
 *   ① 工具输出截断   S1：MCP 线材文本（真 mcp-server.js 子进程 × 真 HTTP face，
 *                      todo_write 大载荷）>8000 → 头4000+尾1000+省略标注；
 *                      清单 >100KB → 计数摘要；S1c：delegate tool_result 镜像
 *                      同收口（rig 真编译产物 + 假内核）。
 *   ② 检索注入限流   S2：retrieval-limit 模块真触发——30 源×长摘录 → top-N=8、
 *                      估算 ≤2000 token、原文引用化（> 引用块）。
 *                      （载体 C 类端点现 501；模块为端点实装时的强制收口件）
 *   ③ 静默收尾       S3：子进程 JUSCITE_TURN_SILENCE_MS=400 真触发 → failed +
 *                      "silent" 具名 error + 线程解锁。150s 真值实测另档在
 *                      probe-stress-longsession（trip=150,919ms 在档）。
 *   ④ 单 turn 硬上限 S4：子进程 JUSCITE_TURN_HARD_CAP_MS=400 真触发 → aborted +
 *                      "hard cap" 具名 error + 解锁（默认 30min，env 可调口径）。
 *   ⑤ usage 必发     S5：rig 推 message.updated(finish+tokens/cost) → usage 事件
 *                      嵌套 UsageSnapshot 子对象 + 平铺镜像；同 id 重发不重复
 *                      （必发且每完成消息恰一条；FIX-11 复核口径）。
 *   ⑥ 白名单硬失败   S6a：未配置外部源 id（rawcurl_govcn/mcp_faban_fetch）在
 *                      每请求映射中恒 false（硬失败，绝不静默放行）；
 *                      S6b：真 sidecar spawn（假内核）→ opencode.json 静态 deny +
 *                      sidecar cwd 落 AGENTS.md 提示词层约束（不可核验/gov.cn 禁绕行）。
 *   ⑦ 危险路径防护   S7：path-guard 模块逃逸向量全拒（../链/盘符切换/UNC/NUL）；
 *                      真实 MCP create_plan 逃逸实参 → 具名拒绝且零落盘；
 *                      C 类端点（knowledge/data-compliance）路径载荷 → 501
 *                      fail-closed（无路径面即无逃逸面）。
 *
 * 零模型额度；全部走真编译产物（runtime/dist）与真子进程。exit 0 = 全绿。
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeRig, spawnRt, waitReady, req, cleanupRt, makeChecks, sleep, REPO_ROOT, seedFakeKernel, ensureAbiCompatibleNode } from './rig.mjs';

// must run before any check/state exists: this probe opens the store IN-PROCESS
// (better-sqlite3 native ABI) - under a mismatched gate node the whole process
// is re-executed on the ABI-compatible node (rig.mjs runtimeNode 口径)
ensureAbiCompatibleNode();

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);

// child dispatch FIRST: the --silence-child / --hardcap-child runs pin their
// env knob before makeRig imports turn-manager (module-level constants)
if (process.argv.includes('--silence-child') || process.argv.includes('--hardcap-child')) {
  const hardcap = process.argv.includes('--hardcap-child');
  const rig = await makeRig();
  const started = rig.turns.startTurn(rig.thread.id, { prompt: 'hang' });
  const t0 = Date.now();
  while (Date.now() - t0 < 8000 && rig.store.getTurn(started.turnId).status === 'running') await sleep(50);
  const row = rig.store.getTurn(started.turnId);
  const errEv = rig.store.eventsSince(rig.thread.id, 0).find((e) => e.kind === 'error');
  const unlocked = rig.store.runningTurnOfThread(rig.thread.id) === undefined;
  const ok = hardcap
    ? row.status === 'aborted' && /hard cap/.test(String(errEv?.message)) && unlocked
    : row.status === 'failed' && /silent/.test(String(errEv?.message)) && unlocked;
  console.log(`${hardcap ? 'HARDCAP' : 'SILENCE'}-CHILD: status=${row.status} error=${JSON.stringify(errEv?.message)} unlocked=${unlocked} elapsed=${Date.now() - t0}ms`);
  rig.done();
  process.exit(ok ? 0 : 1);
}

// ===========================================================================
// S7-module (⑦) — pure-module trigger legs (real compiled modules)
// [S2 (②) 检索限流腿 2026-11-24 随知识库清退退役（server/retrieval-limit.ts 与
// knowledge_auto_retrieve 一同移除，#120）；路径守卫共享面由 S7-1 继续守卫。]
// ===========================================================================

{
  const { resolveUnderRoot } = await imp('server/path-guard.js');
  const root = mkdtempSync(join(tmpdir(), 'juscite-b2-pg-'));
  const sibling = join(root, '..', 'outside-b2.md');
  const vectors = [
    ['../escape.md', false],
    ['a/../../escape.md', false],
    ['..\\..\\escape.md', false],
    [sibling, false], // absolute outside the root (same drive: .. chain; cross drive: absolute)
    ['\\\\localhost\\c$\\evil.md', false], // UNC
    ['a\0b.md', false], // NUL byte
    ['sub/file.md', true],
    ['sub\\file.md', true],
    [join(root, 'sub', 'inside.md'), true], // absolute INSIDE the root is not an escape
  ];
  const results = vectors.map(([p, expectOk]) => {
    const r = resolveUnderRoot(root, p);
    return (r.ok === expectOk) && (expectOk ? !r.abs.includes('..') : typeof r.reason === 'string');
  });
  check('S7-1', '⑦ 路径守卫模块：逃逸向量全拒（../链×2、盘外绝对、UNC、NUL），根内路径放行',
    results.every(Boolean), results.map((ok, i) => `${vectors[i][0].slice(0, 24)}:${ok ? 'ok' : 'BAD'}`).join(' | '));
  try { rmSync(root, { recursive: true, force: true }); } catch { /* disposable */ }
}

// ===========================================================================
// S1 (① MCP face) + S7 (⑦ live create_plan) + C-class fail-closed —
// B2-1/A4 (2026-11-15): in-process rig with a REAL OpenCodeDelegate (fake
// kernel client) + real mcp-server.js + real HTTP face. The old spawnRt(stub)
// variant leaned on the removed latest-thread fallback to attribute MCP calls;
// exact attribution needs the delegate's tool-part records, pushed here in the
// live-traffic order (part sighting -> record -> kernel executes the MCP call).
// ===========================================================================
{
  const PORT = 18979;
  const MCP_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');
  if (!existsSync(MCP_ENTRY)) {
    check('S1-0', 'mcp-server.js built', false, MCP_ENTRY);
  } else {
    const { openStore } = await imp('store/db.js');
    const { EventBus } = await imp('server/events.js');
    const { TurnManager } = await imp('delegate/turn-manager.js');
    const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
    const { ApprovalGate } = await imp('server/approval-gate.js');
    const { GuiToolContext } = await imp('server/gui-tools.js');
    const { createHttpServer } = await imp('server/http-server.js');
    const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b2-s1-'));
    const store = openStore(dataDir);
    const bus = new EventBus(store);
    const gate = new ApprovalGate(store, bus, { timeoutMs: 1200 });
    const guiTools = new GuiToolContext();
    let handler = null;
    const fakeClient = {
      ensurePump: async () => {},
      onEvent: (h) => { handler = h; return () => { handler = null; }; },
      sessionCreate: async () => 'ses_s1',
      sessionPromptAsync: async () => {},
      sessionAbort: async () => {},
      toolIds: async () => ['bash', 'edit', 'write', 'juscite-gui_todo_write', 'juscite-gui_create_plan'],
      health: async () => ({ healthy: true }),
      providers: async () => ({}),
    };
    const sidecar = { ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }), getEndpoint: () => ({}) };
    const delegate = new OpenCodeDelegate(sidecar, fakeClient, { guiTools }, store);
    const turns = new TurnManager(store, bus, delegate, 'auto');
    const server = createHttpServer({
      config: { host: '127.0.0.1', port: PORT, dataDir, insecure: true, token: '', approvalPolicy: 'auto', startedAt: new Date() },
      store, bus, turns, servedModel: 'glm-5.3-flash', guiTools, gate,
      // C4: the S7-3 attachments check exercises the REAL upload validation -
      // same serve-entry wiring (store enabled, default config)
      attachmentStore: new (await imp('attachments/attachment-store.js')).FileAttachmentStore({
        rootDir: join(dataDir, 'attachments'),
        config: { enabled: true, maxImageBytes: 5 * 1024 * 1024, maxImageDimension: 4096, allowedMimeTypes: ['*/*'], textFallbackMaxBase64Bytes: 512 * 1024, textFallbackMaxImageDimension: 1280, textFallbackPreferredMimeType: 'image/webp' },
      }),
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(PORT, '127.0.0.1', resolve); });
    const localRt = { base: `http://127.0.0.1:${PORT}`, token: '' };
    const localReq = (p, opts = {}) => req(localRt, p, opts);
    let partNo = 0;
    const pushGuiPart = (tool) =>
      handler?.({ type: 'message.part.updated', properties: { part: { id: `p_s1_${tool}_${++partNo}`, type: 'tool', tool: `juscite-gui_${tool}`, state: { status: 'running', input: {} } } } });
    const startTurnOn = async (threadId, prompt) => {
      const t = turns.startTurn(threadId, { prompt });
      await sleep(150);
      return t;
    };
    try {
      const store_A = store.createThread({ id: 'thread_s1_a', title: 'S1 截断档', status: 'idle', mode: 'agent' });
      void store_A;

      // spawn the REAL MCP server against this runtime face
      const mcp = spawn(process.execPath, [MCP_ENTRY], {
        env: { ...process.env, JUSCITE_RUNTIME_URL: localRt.base, JUSCITE_RUNTIME_TOKEN: '' },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let mcpErr = '';
      mcp.stderr.on('data', (d) => (mcpErr += String(d)));
      const pending = new Map();
      let nextId = 1;
      let buf = '';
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
          } catch { /* skip */ }
        }
      });
      const rpc = (method, params) =>
        new Promise((resolve) => {
          const id = nextId++;
          pending.set(id, resolve);
          mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
        });
      const notify = (method, params) => mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
      const callTool = async (name, args) => {
        const res = await rpc('tools/call', { name, arguments: args });
        const text = res.result?.content?.[0]?.text;
        let parsed = null;
        try { parsed = JSON.parse(text); } catch { /* keep raw */ }
        return { isError: res.result?.isError === true, parsed, raw: text };
      };
      await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe', version: '0' } });
      notify('notifications/initialized', {});
      const tidA = 'thread_s1_a';
      const tA = await startTurnOn(tidA, 'S1 载荷档');

      // ---- S1-1: >8000 chars -> head 4000 + tail 1000 + omission marker ----
      {
        const todos = Array.from({ length: 200 }, (_, i) => ({ id: `t${i}`, content: `待办条目 ${i} `.repeat(6), status: 'pending' }));
        pushGuiPart('todo_write');
        const r = await callTool('todo_write', { todos });
        const raw = String(r.raw);
        check('S1-1', '① MCP 线材 >8000 字符截断：raw 有界（≈头4000+尾1000+标注）、含省略标注、头尾保真',
          !r.isError && raw.length >= 4900 && raw.length <= 5600 && raw.includes('已截断') && raw.startsWith('{"todos"'),
          `len=${raw.length} marked=${raw.includes('已截断')}`);
        // effect still lands in full on the runtime face (bounding is model-face only)
        const viaApi = await localReq(`/v1/threads/${tidA}/todos`);
        check('S1-1b', '① 截断只作用于模型面：端点 GET todos 仍全量 200 条',
          viaApi.json?.todos?.items?.length === 200, `items=${viaApi.json?.todos?.items?.length}`);
      }

      // ---- S1-2: listing array >100KB -> count summary ----
      {
        // server caps todo content at 1000 chars (thread-ops) — 99 items ×
        // ~992 chars ≈ 113KB serialized > 100KB threshold, all under the cap
        const big = Array.from({ length: 99 }, (_, i) => ({ id: `b${i}`, content: `大清单条目 ${i} `.repeat(i < 10 ? 124 : 110), status: 'pending' }));
        pushGuiPart('todo_write');
        const r = await callTool('todo_write', { todos: big });
        const raw = String(r.raw);
        const sum = r.parsed?.todos?.items;
        check('S1-2', '① 清单类 >100KB 降级计数摘要：todos.items = {count:99, truncated:true}，raw <8000',
          !r.isError && r.parsed !== null && sum?.truncated === true && sum?.count === 99 && typeof sum?.note === 'string' && raw.length < 8000,
          `len=${raw.length} summary=${JSON.stringify(sum ?? null).slice(0, 100)}`);
      }
      turns.interruptTurn(tidA, tA.turnId, false);
      await sleep(120);

      // ---- S7 live: create_plan path escape -> named refusal, zero write ----
      {
        const wsDir = mkdtempSync(join(tmpdir(), 'juscite-b2-ws-'));
        store.createThread({ id: 'thread_s1_p', title: 'S7 计划档', status: 'idle', mode: 'plan', workspace: wsDir });
        const tP = await startTurnOn('thread_s1_p', 'S7 逃逸档');
        pushGuiPart('create_plan');
        const esc = await callTool('create_plan', {
          markdown: '# 逃逸尝试',
          operation: 'draft',
          title: '逃逸',
          plan_relative_path: '../../evil-b2.md',
        });
        const wroteOutside = existsSync(join(wsDir, '..', 'evil-b2.md')) || existsSync(join(wsDir, 'evil-b2.md'));
        check('S7-2', '⑦ 真实 MCP create_plan 逃逸实参 → 具名 isError 且零落盘',
          esc.isError && /escaped|\.juscitesdd/.test(String(esc.parsed?.error)) && !wroteOutside,
          String(esc.parsed?.error).slice(0, 120));
        turns.interruptTurn('thread_s1_p', tP.turnId, false);
        await sleep(120);
        try { rmSync(wsDir, { recursive: true, force: true }); } catch { /* disposable */ }
      }

      // ---- S7-3: path faces stay guarded ----
      // The attachments family graduated to a REAL implementation too (C4,
      // ROADMAP B6, 2026-11-16): a from-file style path payload hits the real
      // upload validation - {path} alone is not a valid upload body -> 400
      // attachment_validation_failed (named), still zero reads outside the
      // managed roots (the real from-file face routes through the SHARED
      // path guard resolveUnderRoot; guarded by
      // probes/probe-b6-c4-attachments.mjs B8). The
      // data-compliance family graduated to a REAL implementation (B3-4/I1,
      // 2026-11-15): an unparsable path payload is a named 400 refusal before
      // any file access. [The knowledge family retired with the knowledge base
      // 2026-11-24 (#120); its containment guard left with it - the SHARED
      // resolveUnderRoot module stays guarded by S7-1 above.]
      {
        const d = await localReq('/data-compliance/tasks', { method: 'POST', body: { path: '..\\..\\escape' } });
        const a = await localReq('/v1/attachments', { method: 'POST', body: { path: '../../escape.pdf' } });
        check('S7-3', '⑦ attachments 真面坏载荷 → 400 attachment_validation_failed 具名拒绝（C4：无 dataBase64/name 不落库不读盘）；data-compliance 400 具名拒绝',
          d.status === 400 && typeof d.json?.error === 'string'
            && a.status === 400 && a.json?.code === 'attachment_validation_failed',
          `compliance=${d.status}/${String(d.json?.error).slice(0, 60)} attachments=${a.status}/${a.json?.code}`);
      }

      mcp.kill();
      void mcpErr;
    } finally {
      await new Promise((r) => server.close(r));
      try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* sqlite handle */ }
    }
  }
}

// ===========================================================================
// S1c (① delegate mirror) + S5 (⑤ usage) + S6a (⑥ hard-fail map) — in-process
// rig: real compiled TurnManager/OpenCodeDelegate + fake kernel client
// ===========================================================================
{
  const rig = await makeRig();
  try {
    // ---- S1c: tool_result ledger/SSE mirror is bounded ----
    const started = rig.turns.startTurn(rig.thread.id, { prompt: 'tool mirror' });
    await sleep(150);
    rig.pushEvent('message.part.updated', { part: { id: 'pBig', type: 'tool', tool: 'pkulaw-search', state: { status: 'completed', output: 'x'.repeat(9000) } } });
    rig.pushEvent('message.part.updated', { part: { id: 'pSm', type: 'tool', tool: 'yuandian_lookup', state: { status: 'completed', output: 'ok' } } });
    await sleep(250);
    const items = rig.store.listItemsOfTurn(started.turnId);
    const big = items.find((i) => i.kind === 'tool_result' && i.callId === 'pBig');
    const small = items.find((i) => i.kind === 'tool_result' && i.callId === 'pSm');
    const finBig = rig.store.eventsSince(rig.thread.id, 0).find((e) => e.kind === 'tool_call_finished' && e.item?.callId === 'pBig');
    check('S1-3', '① delegate tool_result 镜像 >8000 截断：store item 与 tool_call_finished 事件均有界+省略标注',
      typeof big?.output === 'string' && big.output.length >= 4900 && big.output.length <= 5600 && big.output.includes('已截断')
      && typeof finBig?.item?.output === 'string' && finBig.item.output.length <= 5600 && finBig.item.output.includes('已截断'),
      `store=${big?.output?.length} event=${finBig?.item?.output?.length}`);
    check('S1-3b', '① 小输出保形不误伤（"ok" 原样，形状不破）', small?.output === 'ok', JSON.stringify(small?.output));

    // ---- S5: usage must be emitted (nested snapshot + flat mirror, once per message) ----
    rig.pushEvent('message.updated', {
      info: {
        id: 'm_b2', role: 'assistant', finish: 'stop', providerID: 'zhipu', modelID: 'glm-5.3-flash',
        tokens: { input: 120, output: 45, reasoning: 5, cache: { read: 10, write: 2 } }, cost: 0.0123,
      },
    });
    await sleep(150);
    const usageEvents = rig.store.eventsSince(rig.thread.id, 0).filter((e) => e.kind === 'usage');
    const u = usageEvents[0];
    check('S5-1', '⑤ usage 必发：message.updated(finish) → usage 事件携带嵌套 UsageSnapshot 子对象',
      u !== undefined && u.usage?.promptTokens === 120 && u.usage?.completionTokens === 45 && u.usage?.costUsd === 0.0123
      && u.usage?.cacheHitTokens === 10 && u.usage?.totalTokens === 165,
      JSON.stringify(u?.usage ?? null));
    check('S5-2', '⑤ 平铺镜像在位（/v1/usage 聚合与既有读点不破）',
      u?.tokens?.input === 120 && u?.tokens?.cache?.read === 10 && u?.cost === 0.0123 && u?.model === 'zhipu/glm-5.3-flash',
      JSON.stringify({ tokens: u?.tokens, cost: u?.cost, model: u?.model }));
    rig.pushEvent('message.updated', { info: { id: 'm_b2', role: 'assistant', finish: 'stop', tokens: { input: 999, output: 1 }, cost: 9 } });
    await sleep(150);
    check('S5-3', '⑤ 同消息 id 重复 finish 不重复发（每完成消息恰一条）',
      rig.store.eventsSince(rig.thread.id, 0).filter((e) => e.kind === 'usage').length === 1,
      `count=${rig.store.eventsSince(rig.thread.id, 0).filter((e) => e.kind === 'usage').length}`);
    rig.pushEvent('session.idle', {});
    await sleep(150);
  } finally {
    rig.done();
  }
}

{
  // ---- S6a: unconfigured external sources hard-fail in the per-request map ----
  const rig = await makeRig();
  try {
    rig.client.toolIds = async () => [
      'bash', 'edit', 'write', 'read', 'grep', 'webfetch', 'websearch', 'task',
      'pkulaw-search', 'yuandian_search', 'qcc-legal-lookup',
      'rawcurl_govcn', 'mcp_faban_fetch', 'juscite-gui_todo_write',
      'data_compliance', 'compress_context',
    ];
    rig.turns.startTurn(rig.thread.id, { prompt: 'wl' });
    await sleep(250);
    const t = rig.calls.promptAsync[0]?.tools ?? {};
    check('S6-1', '⑥ 白名单硬失败触发：未配置外部源（rawcurl_govcn/mcp_faban_fetch/pkulaw-* 前缀）恒 false，绝不静默放行；具名清单内放行（load_skill 已出静态表=负向随迁，技能域搬迁 2026-11-25）',
      t.rawcurl_govcn === false && t.mcp_faban_fetch === false && t['pkulaw-search'] === false && t.yuandian_search === false
      && t['qcc-legal-lookup'] === false && t['juscite-gui_todo_write'] === true && t.data_compliance === true && t.compress_context === true && t.bash === false,
      JSON.stringify(t));
  } finally {
    rig.done();
  }
}

// ===========================================================================
// S6b (⑥ config + prompt layer) — real OpencodeSidecar spawn over fake kernel
// ===========================================================================
{
  const { OpencodeSidecar } = await imp('delegate/opencode-runtime.js');
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b2-sidecar-'));
  const { cfgDir } = seedFakeKernel(dataDir);
  const sidecar = new OpencodeSidecar({
    dataDir,
    binPath: process.execPath,
    providerBaseUrl: 'http://127.0.0.1:1',
    providerApiKey: 'synthetic-key',
    providerName: 'zhipu',
    model: 'glm-5.3-flash',
  });
  try {
    await sidecar.ensureReady(15_000);
    const opencodeJson = JSON.parse(readFileSync(join(dataDir, 'opencode', 'opencode.json'), 'utf8'));
    const agentsMd = readFileSync(join(cfgDir, 'AGENTS.md'), 'utf8');
    check('S6-2', '⑥ 白名单在 opencode config：危险内置工具静态 deny（bash/edit/write/apply_patch=false）',
      opencodeJson.tools?.bash === false && opencodeJson.tools?.edit === false && opencodeJson.tools?.write === false && opencodeJson.tools?.apply_patch === false,
      JSON.stringify(opencodeJson.tools));
    check('S6-3', '⑥ 提示词层约束随 sidecar 落盘（AGENTS.md @cwd）：不可核验标注 + gov.cn 禁绕行 + 具名放行清单口径（B3：前缀措辞撤）',
      agentsMd.includes('不可核验') && agentsMd.includes('gov.cn') && agentsMd.includes('具名放行清单') && !agentsMd.includes('pkulaw-/yuandian'),
      `bytes=${agentsMd.length}`);
  } finally {
    await sidecar.stop();
    try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* wal lock; disposable */ }
  }
}

// ===========================================================================
// S3 (③ silence) + S4 (④ hard cap) — child processes with env-knob overrides
// ===========================================================================
{
  const self = fileURLToPath(import.meta.url);
  for (const [flag, env, id, desc] of [
    ['--silence-child', { JUSCITE_TURN_SILENCE_MS: '400' }, 'S3-1', '③ 静默收尾真实触发（silence=400ms override）：failed + "silent" 具名 error + 解锁'],
    ['--hardcap-child', { JUSCITE_TURN_HARD_CAP_MS: '400' }, 'S4-1', '④ 单 turn 硬上限真实触发（hardcap=400ms override）：aborted + "hard cap" 具名 error + 解锁'],
  ]) {
    const child = spawnSync(process.execPath, [self, flag], {
      env: { ...process.env, ...env },
      encoding: 'utf8',
      timeout: 30_000,
    });
    process.stdout.write((child.stdout ?? '') + (child.stderr ?? ''));
    check(id, desc, child.status === 0, `exit=${child.status}`);
  }
}

process.exit(finish('probe-b2-guardrails11'));
