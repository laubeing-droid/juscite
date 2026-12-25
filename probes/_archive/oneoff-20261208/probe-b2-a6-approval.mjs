#!/usr/bin/env node
/**
 * probe-b2-a6-approval — A6 审批交互完整版（ROADMAP B2 行 A6；验收 = ROADMAP
 * A6 DoD + 审计底册 .tmp-bughunt/audit/named-caliber-1.md §A6 ③）。
 *
 * 【#165 S4R 具名判定 2026-11-30（§6.1 行6）】**合成旧协议夹具**：Phase 2 经 rig
 * import 旧内核委托（delegate/opencode-delegate.js + opencode-runtime.js，假内核
 * client 手推 permission 帧）——旧委托源文件已随 #165 S2 清退出树，rig import 断链
 * =本探针现不可运行（HEAD 既存红，非本步引入）。审批等价回归面已由现役探针承接
 * （probe-b2-a4-threadops KRN/审批段、probe-s3-serialized-tools、probe-approvals）。
 * S6 换真 Pi+合成供应商刷新（方案 §6.1 行6 本轮归属），刷新前保留本夹具不删不改断言。
 *
 * 回归守卫语义（缺陷已不在）：改动前交互式审批 = 0%（approval_requested/
 * approval_resolved 零发射点、裁决端点 501、无 gate、thread.approvalPolicy
 * 不参与任何判定）；本探针断言全链在位。任一回退（501/stub/无事件/无裁决）
 * → FAIL + exit 1。
 *
 * 链路（delegate 层拦截，考古结论：opencode 1.19.5 SDK 有 permission 面——
 * EventPermissionUpdated + POST /session/{id}/permissions/{pid}，SDK
 * types.gen.d.ts:369-397/2510-2540；SPEC §6 "1.19.5 无稳定交互式 permission"
 * 与消费端 SDK 事实冲突 → erratum candidate）：
 *   kernel permission.updated → delegate 拦截 → approval_requested 事件（完整
 *   裁决上下文 approvalId/toolName/summary）→ gate 挂起 → 壳卡片 → POST
 *   /v1/approvals/{id} 裁决 → allow: sessionPermissionReply('once') 放行继续
 *   执行 / deny: 'reject' 拒绝收敛 + kind:'approval' item 落库。
 *
 * Phase 1（spawnRt，stub delegate，HTTP 面）：裁决端点真身（404/400 语义，
 * 不再 501）；未配置审批 → approvalPolicy=auto（白名单兜底口径）。
 *
 * Phase 2（进程内全链：真实 OpenCodeDelegate/TurnManager/EventBus/Store/
 * ApprovalGate/HTTP server + 假内核 client，零配额）：
 *   A 放行：permission.updated → approval_requested（含 SSE live 帧）→ POST
 *     allow → 200 {status:'allowed'} → 内核收 'once' → approval_resolved
 *     allowed → 工具继续（tool part 完成）→ turn completed；allow 路径无
 *     approval item（技术储备原型语义：allow 放行执行，工具事件自证）
 *   B 拒绝：POST deny → 200 {status:'denied'} → 内核收 'reject'（工具不执
 *     行）→ approval item（kind:'approval', status:'denied'）落库可查 → 重复
 *     裁决 409 conflict
 *   C 超时过期：不裁决 → TTL（JUSCITE_APPROVAL_TIMEOUT_MS 口径，本探针
 *     1200ms）过期 → 内核收 'reject' 收敛 → approval_resolved expired +
 *     expired item → 迟到裁决 409
 *   D turn 终止过期：interrupt → delegate 收尾 expireTurn → approval_resolved
 *     expired + expired item → 迟到裁决 409
 *   E 白名单兜底（SPEC §6）：auto 策略下 stray permission ask → fail-closed
 *     直接 'reject' 回内核、零事件零卡片。B2-2/A6 护栏反转修复（2026-11-15）：
 *     复核坐实 1.19.5 serve 对自家 bash/edit 直执行不问、对 MCP 调用亦无门，
 *     旧版 asking 策略把三件套放行 = 真机裸跑（比 auto 更宽）。修复后任何
 *     策略工具面 = 纯白名单（bash/edit/webfetch/write/apply_patch 恒拒）+
 *     writeConfig 静态 deny 恒全量（WL-CFG 档）；交互审批只活在 MCP 执行器门
 *     （Phase 3）与 stray permission.asked 处理（A/E 档）。
 *
 * Phase 3（MCP 执行器门 = 1.19.5 真内核上实际生效的拦截位；考古 2026-11-15：
 * serve 二进制对自家 bash 直执行不问（live 实测 permission:{bash:'ask'} 无
 * permission.asked），内核对 MCP 调用亦无门 → 自家工具执行器门是全量目标
 * 的落位，审计 §A6 ②-1 之自建 MCP 工具层方案）：
 *   真实 tools/mcp-server.js 子进程 + 真实 runtime HTTP face：
 *   F 放行：MCP todo_write 挂起 → approval_requested → POST allow → MCP 返
 *     回结果、todos 端点可见（工具真实执行 + tool_result 语义）
 *   G 拒绝：MCP create_goal → POST deny → isError 具名拒绝（工具不执行）、
 *     denied item 落库
 *   H 超时：MCP get_goal 不裁决 → TTL 过期 → isError、expired item
 *   I auto 兜底：MCP 工具零门直执行（required:false 路径）
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnRt, waitReady, req, openSse, parseFrames, cleanupRt, makeChecks, sleep, REPO_ROOT } from './rig.mjs';

const PORT = 18966;
const { check, finish } = makeChecks();

// ===========================================================================
// Phase 1 — spawned runtime (stub delegate): endpoint face + policy echo
// ===========================================================================
const rt = spawnRt({ port: 18967 });
try {
  // 就绪窗 12s→45s（PIT #52 批联动归位，同 #49 probe-b4-d2 先例：DSH 池增长
  // 后真树冷启动本机实测 ~16s，旧 dist 码同值=环境漂移非回归）
  const ready = await waitReady(rt, 45_000);
  check('A6-BOOT', 'runtime ready', Boolean(ready), rt.stderr.slice(-200));
  const unknown = await req(rt, '/v1/approvals/appr_none_1', { method: 'POST', body: { decision: 'allow' } });
  check('EP-1', 'POST /v1/approvals/{未知id} → 404 not_found（技术储备原型语义，非 501）', unknown.status === 404 && unknown.json?.code === 'not_found' && /approval not found/.test(String(unknown.json?.message)), `${unknown.status} ${unknown.json?.code}`);
  const bad = await req(rt, '/v1/approvals/appr_none_1', { method: 'POST', body: { decision: 'approve' } });
  check('EP-2', '非法 decision → 400 validation_error', bad.status === 400 && bad.json?.code === 'validation_error', `${bad.status} ${bad.json?.code}`);
  const info = await req(rt, '/v1/runtime/info');
  check('EP-3', '未配置审批：info.approvalPolicy=auto（白名单兜底口径）', info.json?.approvalPolicy === 'auto', JSON.stringify(info.json?.approvalPolicy));
} finally {
  cleanupRt(rt);
}

// ===========================================================================
// Phase 2 — in-process full chain: real delegate/manager/gate/server + fake kernel
// ===========================================================================
{
  const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
  const { OpencodeSidecar } = await imp('delegate/opencode-runtime.js');
  const { ApprovalGate } = await imp('server/approval-gate.js');
  const { createHttpServer } = await imp('server/http-server.js');

  // ---- WL-CFG: kernel config static deny is FULL for every policy ----
  // B2-2/A6: the asking branch used to drop bash/edit from tools:{} and set
  // permission 'ask' knobs - betting on a gate the 1.19.5 serve binary does
  // not honor. The config must now deny all four built-ins and carry no ask
  // knobs regardless of approvalPark.
  {
    const dir = mkdtempSync(join(tmpdir(), 'juscite-a6-cfg-'));
    const sc = new OpencodeSidecar({
      dataDir: dir, binPath: 'X:/nonexistent/opencode.exe',
      providerBaseUrl: 'http://127.0.0.1:1', providerApiKey: 'k', providerName: 'zhipu', model: 'm',
      approvalPark: true,
    });
    const cfgPath = join(dir, 'opencode.json');
    (sc).writeConfig(cfgPath); // private-at-TS, runtime-reachable on the compiled class
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    check('WL-CFG-1', 'writeConfig 静态 deny 恒全量（bash/edit/write/apply_patch 全 false，不随策略收窄）',
      JSON.stringify(cfg.tools) === JSON.stringify({ bash: false, edit: false, write: false, apply_patch: false }),
      JSON.stringify(cfg.tools));
    check('WL-CFG-2', '无 permission ask 旋钮、无 agent 级 ask 拷贝（内核不问，旋钮=裸跑伪装）',
      cfg.permission?.bash === undefined && cfg.permission?.edit === undefined && cfg.permission?.webfetch === undefined
        && cfg.agent?.build?.permission === undefined,
      JSON.stringify({ permission: cfg.permission, agentPerm: cfg.agent?.build?.permission ?? null }));
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows handle lag */ }
  }

  // B3 (2026-11-15): the allow face is the NAMED list (legal tool names +
  // juscite-gui names); pkulaw-*/yuandian* prefix ids stay DENIED (prefix
  // guessing withdrawn, audit B1 §③)
  const TOOL_IDS = ['bash', 'edit', 'write', 'apply_patch', 'webfetch', 'websearch', 'read', 'grep', 'task',
    // 技能域搬迁（2026-11-25）：load_skill 出静态表（迁 skills 插件）——白名单样本换 data_compliance
    'pkulaw-search', 'yuandian_search', 'data_compliance', 'compress_context', 'juscite-gui_create_goal', 'create_goal'];

  const makeRig = async ({ policy, approvalTimeoutMs = 1200, port }) => {
    const dataDir = mkdtempSync(join(tmpdir(), `juscite-a6-${policy}-`));
    const store = openStore(dataDir);
    const bus = new EventBus(store);
    const gate = new ApprovalGate(store, bus, { timeoutMs: approvalTimeoutMs });
    const replies = [];
    const promptCalls = [];
    let handler = null;
    let sessionNo = 0;
    const fakeClient = {
      ensurePump: async () => {},
      onEvent: (h) => { handler = h; return () => { handler = null; }; },
      sessionCreate: async () => `ses_${++sessionNo}`,
      sessionPromptAsync: async (sessionId, text, tools) => { promptCalls.push({ sessionId, text, tools }); },
      sessionAbort: async () => {},
      sessionPermissionReply: async (sessionId, permissionId, response) => { replies.push({ sessionId, permissionId, response }); },
      toolIds: async () => TOOL_IDS,
      health: async () => ({ healthy: true }),
      providers: async () => ({}),
    };
    const sidecar = { ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }), getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }) };
    const delegate = new OpenCodeDelegate(sidecar, fakeClient, { approvalGate: gate }, store);
    const turns = new TurnManager(store, bus, delegate, policy);
    const server = createHttpServer({
      config: { host: '127.0.0.1', port, dataDir, insecure: true, token: '', startedAt: new Date() },
      store, bus, turns, servedModel: 'glm-5.3-flash', gate,
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
    const localRt = { base: `http://127.0.0.1:${port}`, token: '' };
    const push = (type, properties) => handler?.({ type, properties });
    const ledger = (threadId) => store.eventsSince(threadId, 0);
    const items = (turnId) => store.listItemsOfTurn(turnId);
    const waitTurn = async (threadId, turnId, status, ms = 5000) => {
      const t0 = Date.now();
      for (;;) {
        const t = store.getTurn(turnId);
        if (t?.status === status) return true;
        if (t?.status !== 'running' && t?.status !== 'queued' && t?.status !== status) return false;
        if (Date.now() - t0 > ms) return false;
        await sleep(100);
      }
    };
    const close = async () => { await new Promise((r) => server.close(r)); try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* sqlite handle; disposable */ } };
    return { store, bus, gate, turns, replies, promptCalls, push, ledger, items, waitTurn, localRt, close };
  };

  // ---- A. 放行路径 ----
  {
    const rig = await makeRig({ policy: 'on-request', port: PORT });
    try {
      const th = rig.store.createThread({ id: 'thread_a', title: 'A 放行', status: 'idle', mode: 'agent' });
      const started = rig.turns.startTurn('thread_a', { prompt: '删除临时目录' });
      await sleep(200); // delegate wires session + fires prompt_async
      // FLIPPED 2026-11-15 (B2-2/A6 guardrail inversion fix): the asking policy
      // must NOT widen the tool face - bash/edit/webfetch stay denied for EVERY
      // policy (the 1.19.5 serve kernel runs its own built-ins without asking)
      check('WL-ON-1', 'on-request 工具面 = 纯具名白名单（护栏反转修复：bash/edit/webfetch 恒拒；B3：前缀猜测撤，具名法律工具放行）',
        rig.promptCalls[0]?.tools?.bash === false && rig.promptCalls[0]?.tools?.edit === false && rig.promptCalls[0]?.tools?.webfetch === false
          && rig.promptCalls[0]?.tools?.write === false && rig.promptCalls[0]?.tools?.apply_patch === false
          && rig.promptCalls[0]?.tools?.['pkulaw-search'] === false && rig.promptCalls[0]?.tools?.['yuandian_search'] === false
          && rig.promptCalls[0]?.tools?.data_compliance === true && rig.promptCalls[0]?.tools?.compress_context === true
          && rig.promptCalls[0]?.tools?.['juscite-gui_create_goal'] === true && rig.promptCalls[0]?.tools?.read === false,
        JSON.stringify(rig.promptCalls[0]?.tools));

      // live SSE open BEFORE the ask - proves the card frame streams live
      const sse = await openSse(rig.localRt, 'thread_a', { sinceSeq: 0 });
      rig.push('permission.updated', { id: 'perm_a1', type: 'bash', sessionID: 'ses_1', messageID: 'msg_a1', callID: 'call_a1', title: 'Bash command', metadata: { toolName: 'bash', command: 'rm -rf /tmp/probe' } });
      const t0 = Date.now();
      let frames = parseFrames(sse);
      while (!frames.some((f) => f.kind === 'approval_requested') && Date.now() - t0 < 3000) {
        await sleep(100);
        frames = parseFrames(sse);
      }
      sse.abort();
      const reqFrame = frames.find((f) => f.kind === 'approval_requested');
      check('ALW-1', 'permission.updated → SSE live approval_requested（approvalId/toolName/status/summary 完整裁决上下文）',
        Boolean(reqFrame) && reqFrame.data?.approvalId === 'appr_call_a1' && reqFrame.data?.toolName === 'bash'
          && reqFrame.data?.status === 'pending' && String(reqFrame.data?.summary).includes('rm -rf /tmp/probe')
          && reqFrame.data?.threadId === 'thread_a' && reqFrame.data?.turnId === started.turnId,
        JSON.stringify(reqFrame?.data ?? null));

      const allow = await req(rig.localRt, '/v1/approvals/appr_call_a1', { method: 'POST', body: { decision: 'allow' } });
      check('ALW-2', 'POST allow → 200 {approvalId,decision,status:"allowed"}（技术储备原型 ApprovalDecisionResponse）',
        allow.status === 200 && allow.json?.approvalId === 'appr_call_a1' && allow.json?.decision === 'allow' && allow.json?.status === 'allowed',
        `${allow.status} ${allow.text.slice(0, 120)}`);
      check('ALW-3', '内核收到放行应答 sessionPermissionReply(once)（仅本次，不持久扩权）',
        rig.replies.length === 1 && rig.replies[0]?.sessionId === 'ses_1' && rig.replies[0]?.permissionId === 'perm_a1' && rig.replies[0]?.response === 'once',
        JSON.stringify(rig.replies));
      const resolved = rig.ledger('thread_a').find((e) => e.kind === 'approval_resolved');
      check('ALW-4', '账本 approval_resolved {status:"allowed"}（SSE 重放可复原卡片终态）',
        resolved?.approvalId === 'appr_call_a1' && resolved?.status === 'allowed' && resolved?.toolName === 'bash',
        JSON.stringify(resolved ?? null));

      // allow -> the kernel executes; its tool part + idle converge the turn
      rig.push('message.part.updated', { part: { id: 'part_a1', type: 'tool', tool: 'bash', state: { status: 'completed', output: 'done', input: {} } } });
      rig.push('message.updated', { info: { role: 'assistant', id: 'msg_a1', finish: 'stop' } });
      rig.push('session.idle', {});
      const done = await rig.waitTurn('thread_a', started.turnId, 'completed');
      check('ALW-5', '放行后继续执行：工具完成 + turn completed', done, JSON.stringify(rig.store.getTurn(started.turnId)));
      check('ALW-6', 'allow 路径不产 approval item（技术储备原型语义：放行执行，工具事件自证）',
        !rig.items(started.turnId).some((i) => i.kind === 'approval'),
        JSON.stringify(rig.items(started.turnId).map((i) => i.kind)));
    } finally {
      await rig.close();
    }
  }

  // ---- B. 拒绝路径 ----
  {
    const rig = await makeRig({ policy: 'on-request', port: PORT });
    try {
      const th = rig.store.createThread({ id: 'thread_b', title: 'B 拒绝', status: 'idle', mode: 'agent' });
      const started = rig.turns.startTurn('thread_b', { prompt: '改一下文件' });
      await sleep(200);
      rig.push('permission.updated', { id: 'perm_b1', type: 'edit', sessionID: 'ses_1', messageID: 'msg_b1', callID: 'call_b1', title: 'Edit file', metadata: { toolName: 'edit', args: { file_path: 'contract.txt' } } });
      await sleep(120);
      const deny = await req(rig.localRt, '/v1/approvals/appr_call_b1', { method: 'POST', body: { decision: 'deny', reason: '不许动合同' } });
      check('DNY-1', 'POST deny → 200 {status:"denied"}', deny.status === 200 && deny.json?.status === 'denied' && deny.json?.decision === 'deny', `${deny.status} ${deny.text.slice(0, 120)}`);
      check('DNY-2', '内核收到拒绝应答 reject（工具不执行）',
        rig.replies.length === 1 && rig.replies[0]?.permissionId === 'perm_b1' && rig.replies[0]?.response === 'reject',
        JSON.stringify(rig.replies));
      const approvalItems = rig.items(started.turnId).filter((i) => i.kind === 'approval');
      check('DNY-3', 'denied item 落库可查：{kind:approval, approvalId, toolName, summary, status:denied}',
        approvalItems.length === 1 && approvalItems[0]?.approvalId === 'appr_call_b1' && approvalItems[0]?.toolName === 'edit'
          && String(approvalItems[0]?.summary).includes('contract.txt') && approvalItems[0]?.status === 'denied',
        JSON.stringify(approvalItems));
      const resolved = rig.ledger('thread_b').find((e) => e.kind === 'approval_resolved');
      check('DNY-4', '账本 approval_resolved {status:"denied"}', resolved?.status === 'denied' && resolved?.approvalId === 'appr_call_b1', JSON.stringify(resolved ?? null));
      const again = await req(rig.localRt, '/v1/approvals/appr_call_b1', { method: 'POST', body: { decision: 'allow' } });
      check('DNY-5', '重复裁决 → 409 conflict（approval already decided）', again.status === 409 && again.json?.code === 'conflict' && /already decided/.test(String(again.json?.message)), `${again.status} ${again.json?.code}`);
      // denied call converges: kernel marks the part error, idle settles
      rig.push('message.part.updated', { part: { id: 'part_b1', type: 'tool', tool: 'edit', state: { status: 'error', error: 'permission rejected', input: {} } } });
      rig.push('session.idle', {});
      const done = await rig.waitTurn('thread_b', started.turnId, 'completed');
      check('DNY-6', '拒绝后收敛：turn completed（会话不被挂起的审批卡死）', done, JSON.stringify(rig.store.getTurn(started.turnId)));
    } finally {
      await rig.close();
    }
  }

  // ---- C. 超时过期路径 ----
  {
    const rig = await makeRig({ policy: 'on-request', port: PORT });
    try {
      const th = rig.store.createThread({ id: 'thread_c', title: 'C 超时', status: 'idle', mode: 'agent' });
      const started = rig.turns.startTurn('thread_c', { prompt: '跑个命令' });
      await sleep(200);
      rig.push('permission.updated', { id: 'perm_c1', type: 'bash', sessionID: 'ses_1', messageID: 'msg_c1', callID: 'call_c1', title: 'Bash', metadata: { toolName: 'bash', command: 'curl example.com' } });
      await sleep(120);
      check('TMO-1', '挂起中：approval_requested 在账、无裁决、无内核应答',
        rig.ledger('thread_c').some((e) => e.kind === 'approval_requested' && e.approvalId === 'appr_call_c1') && rig.replies.length === 0,
        `replies=${JSON.stringify(rig.replies)}`);
      // do NOT adjudicate; TTL = 1200ms
      await sleep(2600);
      check('TMO-2', 'TTL 过期：内核收 reject（挂起调用收敛，不留死 turn）',
        rig.replies.length === 1 && rig.replies[0]?.permissionId === 'perm_c1' && rig.replies[0]?.response === 'reject',
        JSON.stringify(rig.replies));
      const resolved = rig.ledger('thread_c').find((e) => e.kind === 'approval_resolved');
      check('TMO-3', '账本 approval_resolved {status:"expired"}', resolved?.status === 'expired' && resolved?.approvalId === 'appr_call_c1', JSON.stringify(resolved ?? null));
      const expiredItems = rig.items(started.turnId).filter((i) => i.kind === 'approval');
      check('TMO-4', 'expired item 落库：{kind:approval, status:expired}', expiredItems.length === 1 && expiredItems[0]?.status === 'expired' && expiredItems[0]?.approvalId === 'appr_call_c1', JSON.stringify(expiredItems));
      const late = await req(rig.localRt, '/v1/approvals/appr_call_c1', { method: 'POST', body: { decision: 'allow' } });
      check('TMO-5', '迟到裁决 → 409 conflict', late.status === 409 && late.json?.code === 'conflict', `${late.status} ${late.json?.code}`);
      rig.push('session.idle', {});
      const done = await rig.waitTurn('thread_c', started.turnId, 'completed');
      check('TMO-6', '过期拒绝后 turn 收敛 completed', done, JSON.stringify(rig.store.getTurn(started.turnId)));
    } finally {
      await rig.close();
    }
  }

  // ---- D. turn 终止过期路径（interrupt）----
  {
    const rig = await makeRig({ policy: 'on-request', port: PORT });
    try {
      const th = rig.store.createThread({ id: 'thread_d', title: 'D 中断', status: 'idle', mode: 'agent' });
      const started = rig.turns.startTurn('thread_d', { prompt: '再来一个' });
      await sleep(200);
      rig.push('permission.updated', { id: 'perm_d1', type: 'webfetch', sessionID: 'ses_1', messageID: 'msg_d1', callID: 'call_d1', title: 'Fetch', metadata: { toolName: 'webfetch', command: 'https://example.com' } });
      await sleep(120);
      rig.turns.interruptTurn('thread_d', started.turnId, false);
      await sleep(300); // abort settles execute -> finally expireTurn
      const resolved = rig.ledger('thread_d').find((e) => e.kind === 'approval_resolved');
      check('INT-1', 'interrupt → 审批随 turn 终止过期：approval_resolved {status:"expired"}',
        resolved?.status === 'expired' && resolved?.approvalId === 'appr_call_d1', JSON.stringify(resolved ?? null));
      const expiredItems = rig.items(started.turnId).filter((i) => i.kind === 'approval');
      check('INT-2', 'expired item 落库 + 内核收 reject（parked 调用不悬挂）',
        expiredItems.length === 1 && expiredItems[0]?.status === 'expired' && rig.replies.some((r) => r.permissionId === 'perm_d1' && r.response === 'reject'),
        JSON.stringify({ items: expiredItems.length, replies: rig.replies }));
      const late = await req(rig.localRt, '/v1/approvals/appr_call_d1', { method: 'POST', body: { decision: 'deny' } });
      check('INT-3', 'turn 终止后裁决 → 409 conflict；turn 终态 aborted', late.status === 409 && rig.store.getTurn(started.turnId)?.status === 'aborted', `${late.status} ${rig.store.getTurn(started.turnId)?.status}`);
    } finally {
      await rig.close();
    }
  }

  // ---- E. 白名单兜底（SPEC §6：未配置审批 = auto）----
  {
    const rig = await makeRig({ policy: 'auto', port: PORT });
    try {
      const th = rig.store.createThread({ id: 'thread_e', title: 'E 兜底', status: 'idle', mode: 'agent' });
      const started = rig.turns.startTurn('thread_e', { prompt: 'auto 模式' });
      await sleep(200);
      check('WL-OFF-1', 'auto 工具面 = 纯具名白名单兜底：可问三件套全关、前缀猜测撤、具名清单放行',
        rig.promptCalls[0]?.tools?.bash === false && rig.promptCalls[0]?.tools?.edit === false && rig.promptCalls[0]?.tools?.webfetch === false
          && rig.promptCalls[0]?.tools?.['pkulaw-search'] === false && rig.promptCalls[0]?.tools?.data_compliance === true
          && rig.promptCalls[0]?.tools?.['juscite-gui_create_goal'] === true,
        JSON.stringify(rig.promptCalls[0]?.tools));
      rig.push('permission.updated', { id: 'perm_e1', type: 'bash', sessionID: 'ses_1', messageID: 'msg_e1', callID: 'call_e1', title: 'Bash', metadata: { toolName: 'bash', command: 'ls' } });
      await sleep(200);
      check('WL-OFF-2', 'auto 下 stray ask fail-closed：零 approval_requested 事件 + 内核直接收 reject',
        !rig.ledger('thread_e').some((e) => e.kind === 'approval_requested') && rig.replies.length === 1 && rig.replies[0]?.response === 'reject',
        `replies=${JSON.stringify(rig.replies)}`);
      check('WL-OFF-3', 'auto 下 gate 未挂起（不产卡片/idle 收敛不受影响）', rig.gate.get('appr_call_e1') === undefined, JSON.stringify(rig.gate.get('appr_call_e1') ?? null));
      rig.push('session.idle', {});
      const done = await rig.waitTurn('thread_e', started.turnId, 'completed');
      check('WL-OFF-4', 'auto 兜底路径 turn 正常收敛 completed', done, JSON.stringify(rig.store.getTurn(started.turnId)));
    } finally {
      await rig.close();
    }
  }
}

// ===========================================================================
// Phase 3 — the MCP-executor gate (the interception point that actually
// suspends tool calls on the 1.19.5 serve kernel): real spawned mcp-server.js
// talking to a real in-process runtime HTTP face
// ===========================================================================
{
  const MCP_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');
  if (!existsSync(MCP_ENTRY)) {
    check('MCP-GATE-0', 'mcp-server.js built', false, MCP_ENTRY);
  } else {
    const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
    const { openStore } = await imp('store/db.js');
    const { EventBus } = await imp('server/events.js');
    const { TurnManager } = await imp('delegate/turn-manager.js');
    const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
    const { ApprovalGate } = await imp('server/approval-gate.js');
    const { GuiToolContext } = await imp('server/gui-tools.js');
    const { createHttpServer } = await imp('server/http-server.js');

    const dataDir = mkdtempSync(join(tmpdir(), 'juscite-a6-mcp-'));
    const store = openStore(dataDir);
    const bus = new EventBus(store);
    const gate = new ApprovalGate(store, bus, { timeoutMs: 1200 });
    const guiTools = new GuiToolContext();
    let handler = null;
    const fakeClient = {
      ensurePump: async () => {},
      onEvent: (h) => { handler = h; return () => { handler = null; }; },
      sessionCreate: async () => 'ses_mcp',
      sessionPromptAsync: async () => {},
      sessionAbort: async () => {},
      sessionPermissionReply: async () => {},
      toolIds: async () => ['bash', 'juscite-gui_todo_write', 'juscite-gui_create_goal', 'juscite-gui_get_goal'],
      health: async () => ({ healthy: true }),
      providers: async () => ({}),
    };
    // B2-1/A4: GUI tool context now resolves ONLY from the delegate's exact-tool
    // part record - push the kernel tool part (what the real kernel surfaces
    // right BEFORE executing the MCP call) so the registry carries the owning
    // thread, exactly as live traffic does.
    let partNo = 0;
    const pushGuiPart = (tool) =>
      handler?.({ type: 'message.part.updated', properties: { part: { id: `part_gui_${tool}_${++partNo}`, type: 'tool', tool: `juscite-gui_${tool}`, state: { status: 'running', input: {} } } } });
    const sidecar = { ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }), getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }) };
    // B2-1/A4: the delegate must record GUI parts into the registry the MCP
    // face resolves from (exact attribution replaced the old latest-thread
    // fallback, which needed no wiring)
    const delegate = new OpenCodeDelegate(sidecar, fakeClient, { approvalGate: gate, guiTools }, store);
    const turns = new TurnManager(store, bus, delegate, 'on-request');
    const server = createHttpServer({
      config: { host: '127.0.0.1', port: PORT, dataDir, insecure: true, token: '', approvalPolicy: 'on-request', startedAt: new Date() },
      store, bus, turns, servedModel: 'glm-5.3-flash', guiTools, gate,
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(PORT, '127.0.0.1', resolve);
    });
    const localRt = { base: `http://127.0.0.1:${PORT}`, token: '' };

    // spawn the REAL MCP server against this runtime face
    const mcp = spawn(process.execPath, [MCP_ENTRY], {
      env: { ...process.env, JUSCITE_RUNTIME_URL: localRt.base, JUSCITE_RUNTIME_TOKEN: '', JUSCITE_APPROVAL_TIMEOUT_MS: '1200' },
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

    const ledger = (threadId) => store.eventsSince(threadId, 0);
    const waitApprovalRequested = async (threadId, notId, ms = 4000) => {
      const t0 = Date.now();
      for (;;) {
        // the LATEST ask, optionally waiting for one NEWER than `notId`
        const all = ledger(threadId).filter((e) => e.kind === 'approval_requested');
        const ev = all.at(-1);
        if (ev && ev.approvalId !== notId) return ev;
        if (Date.now() - t0 > ms) return undefined;
        await sleep(100);
      }
    };

    try {
      await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe', version: '0' } });
      notify('notifications/initialized', {});

      const th = store.createThread({ id: 'thread_m', title: 'MCP 门', status: 'idle', mode: 'agent' });
      // a running turn owns MCP approvals (kernel executes MCP tools mid-turn)
      const started = turns.startTurn('thread_m', { prompt: '整理待办' });
      await sleep(150);

      // ---- F. MCP allow: the call truly suspends, then executes ----
      pushGuiPart('todo_write'); // kernel surfaces the tool part, THEN executes the MCP call
      const todoPromise = callTool('todo_write', { todos: [{ content: '审批后写入', status: 'pending' }] });
      const asked = await waitApprovalRequested('thread_m');
      check('MCP-ALW-1', 'MCP todo_write 挂起 → approval_requested（appr_mcp_{turn}_{tool}，summary 含实参）',
        Boolean(asked) && String(asked?.approvalId).startsWith(`appr_mcp_${started.turnId}_todo_write`) && asked?.toolName === 'todo_write' && String(asked?.summary).includes('审批后写入'),
        JSON.stringify(asked ?? null));
      // the MCP call must still be pending (suspended, not refused)
      let mcpSettled = false;
      todoPromise.then(() => { mcpSettled = true; });
      await sleep(200);
      check('MCP-ALW-2', '裁决前 MCP 调用保持挂起（真拦截，不是先斩后奏）', !mcpSettled, `settled=${mcpSettled}`);
      const allow = await req(localRt, `/v1/approvals/${asked.approvalId}`, { method: 'POST', body: { decision: 'allow' } });
      check('MCP-ALW-3', 'POST allow → 200 allowed', allow.status === 200 && allow.json?.status === 'allowed', `${allow.status} ${allow.text.slice(0, 120)}`);
      const todoResult = await todoPromise;
      check('MCP-ALW-4', '放行后工具真实执行：MCP 返回 todos 结果', !todoResult.isError && todoResult.parsed?.todos?.items?.length === 1, String(todoResult.raw).slice(0, 160));
      const todosApi = await req(localRt, '/v1/threads/thread_m/todos');
      check('MCP-ALW-5', '效果经端点可见（GET todos 读到 MCP 写入）', todosApi.json?.todos?.items?.[0]?.content === '审批后写入', todosApi.text.slice(0, 160));
      const resolved = ledger('thread_m').find((e) => e.kind === 'approval_resolved');
      check('MCP-ALW-6', 'approval_resolved allowed 在账（SSE 重放可复原）', resolved?.status === 'allowed' && resolved?.approvalId === asked.approvalId, JSON.stringify(resolved ?? null));

      // ---- G. MCP deny: named refusal, tool never runs ----
      pushGuiPart('create_goal');
      const goalPromise = callTool('create_goal', { objective: '不该成立的目标' });
      const asked2 = await waitApprovalRequested('thread_m', asked.approvalId);
      const deny = await req(localRt, `/v1/approvals/${asked2.approvalId}`, { method: 'POST', body: { decision: 'deny', reason: '探针拒绝' } });
      check('MCP-DNY-1', 'POST deny → 200 denied', deny.status === 200 && deny.json?.status === 'denied', `${deny.status} ${deny.text.slice(0, 120)}`);
      const goalResult = await goalPromise;
      check('MCP-DNY-2', '拒绝后 MCP 具名 isError（工具不执行）', goalResult.isError && /not approved \(deny\)/.test(String(goalResult.parsed?.error)), String(goalResult.parsed?.error).slice(0, 160));
      const goalApi = await req(localRt, '/v1/threads/thread_m/goal');
      check('MCP-DNY-3', '目标未被创建（GET goal = null）', goalApi.json?.goal === null, goalApi.text.slice(0, 120));
      const deniedItem = store.listItemsOfTurn(started.turnId).find((i) => i.kind === 'approval' && i.status === 'denied');
      check('MCP-DNY-4', 'denied item 落库', Boolean(deniedItem) && deniedItem?.approvalId === asked2.approvalId && deniedItem?.toolName === 'create_goal', JSON.stringify(deniedItem ?? null));

      // ---- H. MCP timeout: TTL expiry converges the parked call ----
      pushGuiPart('get_goal');
      const listPromise = callTool('get_goal', {});
      const asked3 = await waitApprovalRequested('thread_m', asked2.approvalId);
      void asked3;
      const listResult = await listPromise; // TTL 1200ms fires, no adjudication
      check('MCP-TMO-1', '不裁决 → TTL 过期 → MCP isError（expired 具名）', listResult.isError && /not approved \(expired\)/.test(String(listResult.parsed?.error)), String(listResult.parsed?.error).slice(0, 160));
      const expiredItem = store.listItemsOfTurn(started.turnId).find((i) => i.kind === 'approval' && i.status === 'expired');
      check('MCP-TMO-2', 'expired item 落库 + approval_resolved expired 在账', Boolean(expiredItem) && ledger('thread_m').some((e) => e.kind === 'approval_resolved' && e.status === 'expired'),
        JSON.stringify({ item: expiredItem?.approvalId ?? null }));

      // ---- I. auto fallback: MCP tools run ungated ----
      {
        // a second runtime face with policy auto on a fresh store
        const dataDir2 = mkdtempSync(join(tmpdir(), 'juscite-a6-mcp-auto-'));
        const store2 = openStore(dataDir2);
        const bus2 = new EventBus(store2);
        const turns2 = new TurnManager(store2, bus2, new OpenCodeDelegate(sidecar, fakeClient, { guiTools }, store2), 'auto');
        const gate2 = new ApprovalGate(store2, bus2, { timeoutMs: 1200 });
        const server2 = createHttpServer({
          config: { host: '127.0.0.1', port: PORT + 1, dataDir: dataDir2, insecure: true, token: '', approvalPolicy: 'auto', startedAt: new Date() },
          store: store2, bus: bus2, turns: turns2, servedModel: 'glm-5.3-flash', guiTools, gate: gate2,
        });
        await new Promise((resolve, reject) => { server2.once('error', reject); server2.listen(PORT + 1, '127.0.0.1', resolve); });
        const rt2 = { base: `http://127.0.0.1:${PORT + 1}`, token: '' };
        const mcp2 = spawn(process.execPath, [MCP_ENTRY], {
          env: { ...process.env, JUSCITE_RUNTIME_URL: rt2.base, JUSCITE_RUNTIME_TOKEN: '', JUSCITE_APPROVAL_TIMEOUT_MS: '1200' },
          stdio: ['pipe', 'pipe', 'ignore'],
        });
        const pending2 = new Map();
        let id2 = 100;
        let buf2 = '';
        mcp2.stdout.on('data', (d) => {
          buf2 += String(d);
          let nl;
          while ((nl = buf2.indexOf('\n')) >= 0) {
            const line = buf2.slice(0, nl).trim();
            buf2 = buf2.slice(nl + 1);
            if (!line) continue;
            try {
              const msg = JSON.parse(line);
              if (msg.id !== undefined && pending2.has(msg.id)) { pending2.get(msg.id)(msg); pending2.delete(msg.id); }
            } catch { /* skip */ }
          }
        });
        const rpc2 = (method, params) => new Promise((resolve) => {
          const id = id2++;
          pending2.set(id, resolve);
          mcp2.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
        });
        try {
          await rpc2('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe', version: '0' } });
          mcp2.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })}\n`);
          store2.createThread({ id: 'thread_auto', title: 'auto 门', status: 'idle', mode: 'agent' });
          const t2 = turns2.startTurn('thread_auto', { prompt: '直接查目标' });
          await sleep(150);
          // B2-1/A4: record the GUI part exactly like live traffic (the delegate
          // of THIS running turn owns the handler now)
          handler?.({ type: 'message.part.updated', properties: { part: { id: 'part_auto_goal', type: 'tool', tool: 'juscite-gui_get_goal', state: { status: 'running', input: {} } } } });
          const t0 = Date.now();
          const res2 = await (async () => {
            const id = id2++;
            return new Promise((resolve) => {
              pending2.set(id, resolve);
              mcp2.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'get_goal', arguments: {} } })}\n`);
            });
          })();
          const text2 = res2.result?.content?.[0]?.text;
          check('MCP-AUTO-1', 'auto 兜底：MCP 工具零门直执行（required:false 路径，无 approval_requested）',
            res2.result?.isError !== true && /goal/.test(String(text2)) && !store2.eventsSince('thread_auto', 0).some((e) => e.kind === 'approval_requested'),
            `${String(text2).slice(0, 80)} | t=${Date.now() - t0}ms`);

          // ---- J. orphaned attribution (B2-1/A4): auto + fresh GUI record but
          // NO running turn -> refuse, never execute on an unowned thread ----
          turns2.interruptTurn('thread_auto', t2.turnId, false); // turn no longer running
          await sleep(120);
          const res3 = await (async () => {
            const id = id2++;
            return new Promise((resolve) => {
              pending2.set(id, resolve);
              mcp2.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'get_goal', arguments: {} } })}\n`);
            });
          })();
          const text3 = res3.result?.content?.[0]?.text;
          let orphanErr = '';
          try { orphanErr = String(JSON.parse(String(text3)).error ?? ''); } catch { orphanErr = String(text3); }
          check('MCP-ORPHAN-1', '孤儿归因（auto 且无 running turn）→ 具名拒绝（turn_not_running 409 面，不再静默直跑）',
            res3.result?.isError === true && /approval gate refused|turn_not_running|no running turn/i.test(orphanErr),
            orphanErr.slice(0, 140));
        } finally {
          mcp2.kill('SIGKILL');
          await new Promise((r) => server2.close(r));
          try { rmSync(dataDir2, { recursive: true, force: true }); } catch { /* sqlite handle */ }
        }
      }

      // converge the parked fake turn (delegate never saw kernel events)
      turns.interruptTurn('thread_m', started.turnId, false);
      await sleep(200);
    } finally {
      mcp.kill('SIGKILL');
      await new Promise((r) => server.close(r));
      try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* sqlite handle */ }
    }
  }
}

const code = finish('probe-b2-a6-approval');
process.exit(code);
