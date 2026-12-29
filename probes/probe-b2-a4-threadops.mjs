#!/usr/bin/env node
/**
 * probe-b2-a4-threadops — A4 会话管理五端点 + goal/todo/create_plan 三工具联动
 * （ROADMAP B2 行 A4，验收 = ROADMAP A4 DoD：fork 产新线程历史可读 / goal+todos
 * 状态机 / compact 真实压缩并出 compaction 事件 / resume-thread 重挂历史）。
 *
 * 回归守卫语义（缺陷已不在）：改动前五端点全部 501 具名 stub、GUI 工具模型
 * 不可调用；本探针断言它们已真实在位。任一回退（501/stub/静默无效果）→ FAIL
 * + exit 1。
 *
 * Phase 1（spawnRt，stub delegate，HTTP 面）：
 *   1. fork：POST fork → 新线程 relation/forkedFrom 系列字段/todos 复制；GET
 *      新线程 turns[].items 历史可读；父线程不受影响；404 语义
 *   2. goal 状态机：null→create(objective)→active→paused/complete/budget；
 *      无 goal 更新 400；DELETE cleared 幂等；goal_updated/goal_cleared 事件
 *   3. todos 状态机：null→set→get；单 in_progress 约束 400；内容/数量校验；
 *      id 复用；plan-source 路径校验；DELETE 幂等；todos_updated/cleared 事件
 *   4. compact：真实压缩（replacedTokens>0、summary 含 reason+digest marker、
 *      compaction item 落库、compaction_started/completed 事件）；空线程 noop；
 *      404 语义
 *   5. resume-thread：重挂历史（新线程 turns[].items 可读、message_count>0、
 *      session_id 回显、summary 标题）；mode 覆盖；404 语义
 *   6. GUI 三工具经 MCP local server（tools/mcp-server.js）真实可调用且效果
 *      经端点可见（B2-1/A4 后为 in-process 真 delegate rig：工具 part 先行
 *      记录、exact-tool 归因）：initialize/tools/list A4 六工具在册（B3 技能/
 *      文书/合规批次扩展目录，MCP-2 现断言 A4+A7+B3 技能四+B3-3 文书三+
 *      B3-4 三工具）；无记录/跨工具
 *      → 具名拒绝（ATTR-NO-REC/ATTR-CROSS）；B 线程更新更晚仍精确归因 A
 *      （ATTR-LATEST）；create_goal→GET goal 可见；重复 create_goal isError；
 *      todo_write 降级多余 in_progress→GET todos 可见；update_goal complete；
 *      create_plan 落盘 .juscitesdd/plan/；agent 线程 create_plan isError
 *
 * Phase 2（makeRig 式进程内，真实 PiDelegate + faux 合成响应——#165 S2 重锚）：
 *   7. kernel 联动：fork 调 client.sessionFork 并挂新 session；compact 调
 *      session.summarize（provider/model 实参）
 *   8. 白名单：restrictedTools 放行 juscite-gui_* / 裸名 GUI 工具 + 具名法律
 *      工具名（B3 翻转 2026-11-15：前缀猜测通道撤——pkulaw-* 恒 false），
 *      其余全 false
 *   9. GUI 工具 part 事件 → GuiToolContext 记录 → resolve 命中该线程
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer as netCreateServer } from 'node:net';
import { spawnRt, waitReady, req, collectSse, cleanupRt, makeChecks, sleep, REPO_ROOT, ensureAbiCompatibleNode } from './rig.mjs';

// Phase 2 是进程内真实 store/delegate rig（rig.mjs:76-89 口径，probe-b2-guardrails11
// 同款）：ABI 不兼容的 gate node 上先重 exec 再跑，否则 openStore 即 ERR_DLOPEN_FAILED。
// 必须先于任何 checks/state。
ensureAbiCompatibleNode();

// 门禁修复轮（2026-11-21，批7-15 #33 标准门禁第 1/5 轮 b2-a4 红）：固定端口被占
// （残留监听/TIME_WAIT）或机器负载致 runtime 12s 内未就绪时，waitReady 返回 null
// 后首个 req() 以未捕获 TypeError 裸崩，A4-BOOT 的 rt.stderr 诊断被吞、finish 不达。
// 根修三件（零断言变更）：①端口首选 18948、被占顺延取空闲口（含 MCP 段 PORT+2 偏移不变）；
// ②就绪预算 12s→30s（就绪等待非断言，真死仍红）；③boot 未就绪→具名 FAIL 携
// rt.stderr 走 finish+cleanupRt 干净退出，不再裸崩。
// 门禁修复轮 2（2026-11-21，批7-02 后标准门禁第 1/5 轮再红一次）：编排层 30s 内未就绪、
// stderr 空、进程未死——健康 boot 在 JUSCITE_READY 前本就 stderr 静音（token 已设/无
// keychain 行/插件清单缺省缺失三路都无输出），旧诊断无法区分「慢」与「卡」。根修两件
// （零断言变更）：④就绪预算 30s→90s（门禁套件连跑时机器负载尖峰下 boot 仍有余量；
// rt.dead 仍短路=真死不多等）；⑤A4-BOOT 诊断携 dead/exitCode/stdout 尾（READY 行在
// stdout，stderr 空时 stdout 尾是判形状唯一证据），下次红可自名形状。
// 门禁修复轮 3（2026-11-25 #109 门禁轮，两连红同形状归因）：第一红=Temp 泄漏
// 17,911 目录压垮小文件 I/O 15-30x（boot 的 stage() 拷 knowledge 包永不 READY；
// 已清+rig.mjs spawnRt 退出兜底钩根治泄漏面 7af47784，清理后 idle 拷贝 10.3s
// 复位）；第二红=干净环境下门禁轮仍与并行施工/其他票门禁共机互扰（两处 90s
// 预算整段耗尽，stderr 证 boot 健康只是慢，实测劣化因子 5~75x 带内）。根修一件
// （零断言变更）：⑥就绪预算 90s→300s=覆盖 150s 级实劣再留 2x；绿路径零成本
// （就绪即返/rt.dead 即返），坏 boot 最多 5 分钟红，门禁步级 timeout 900s 带内。
async function pickPort(preferred) {
  for (let p = preferred; p < preferred + 50; p++) {
    const free = await new Promise((resolve) => {
      const s = netCreateServer();
      s.once('error', () => resolve(false));
      s.listen(p, '127.0.0.1', () => s.close(() => resolve(true)));
    });
    if (free) return p;
  }
  return preferred; // 区段全被占则维持旧行为：spawn 绑定失败走下方 boot 守卫干净红
}

const PORT = await pickPort(18948);
const MCP_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');
const { check, finish } = makeChecks();

async function waitForFixture(label, ready) {
  const deadline = Date.now() + 8000;
  while (!ready()) {
    if (Date.now() >= deadline) throw new Error(`fixture not ready: ${label}`);
    await sleep(10);
  }
}

if (!existsSync(MCP_ENTRY)) {
  console.error(`FAIL: ${MCP_ENTRY} not found; build first`);
  process.exit(1);
}

// ===========================================================================
// Phase 1 — spawned runtime, HTTP face (stub delegate: kernel hooks absent,
// endpoints must still fully work - API-only tier)
// ===========================================================================
// 2026-12-29 收口修复（Run 52513155993 2/66 偶发超时）：Phase 1 测纯核心线程 API
// （fork/goal/todos/compact/resume-thread），无需后台挂载 9 域 DSH 插件池；
// 未隔离时 serve-entry 在 JUSCITE_READY 后立即后台加载 MemOS 等重插件同步阻塞
// 事件循环 5–15s，挤爆 waitTurnDone(8s)/collectSse(5s)。改传空 plugins.json 隔离
// 插件池，66 条断言零改动。
const emptyManifestDir = mkdtempSync(join(tmpdir(), 'juscite-a4-noplugins-'));
const emptyManifest = join(emptyManifestDir, 'plugins.json');
writeFileSync(emptyManifest, JSON.stringify({ version: 1, plugins: [] }), 'utf8');
const rt = spawnRt({ port: PORT, extraEnv: { JUSCITE_PLUGINS_MANIFEST: emptyManifest } });
try {
  // 门禁修复轮 2：预算 30s→90s；修复轮 3（#109）：90s→300s（就绪等待非断言，
  // rt.dead 短路=真死不多等）
  const ready = await waitReady(rt, 300000);
  check('A4-BOOT', 'runtime ready', Boolean(ready),
    `dead=${rt.dead} exitCode=${rt.child.exitCode} stderr=${rt.stderr.slice(-160) || '(empty)'} stdout=${rt.stdout.slice(-160) || '(empty)'}`);
  if (!ready) {
    // 门禁修复轮：boot 未就绪时保留 A4-BOOT 的 FAIL 记录与诊断，走 finish 干净
    // 退出（exit 1），不得以未捕获异常裸崩吞诊断。修复轮 2：诊断增 stdout 尾
    // （READY 行在 stdout，健康 boot READY 前 stderr 静音——stdout 尾是判形状唯一证据）。
    console.error(`FAIL: runtime not ready on port ${PORT} within 300s; dead=${rt.dead} exitCode=${rt.child.exitCode}\nstderr tail:\n${rt.stderr.slice(-600) || '(empty)'}\nstdout tail:\n${rt.stdout.slice(-600) || '(empty)'}`);
    const code = finish('probe-b2-a4-threadops');
    cleanupRt(rt);
    process.exit(code || 1);
  }

  const waitTurnDone = async (tid, turnId, ms = 15000) => {
    const t0 = Date.now();
    for (;;) {
      const r = await req(rt, `/v1/threads/${tid}/turns/${turnId}`);
      if (r.json?.status && r.json.status !== 'running' && r.json.status !== 'queued') return r.json.status;
      if (Date.now() - t0 > ms) return `timeout:${r.json?.status}`;
      await sleep(150);
    }
  };
  const runTurn = async (tid, prompt) => {
    const r = await req(rt, `/v1/threads/${tid}/turns`, { method: 'POST', body: { prompt } });
    if (r.status !== 200) throw new Error(`turn start ${r.status}: ${r.text.slice(0, 200)}`);
    const st = await waitTurnDone(tid, r.json.turnId);
    if (String(st).startsWith('timeout:')) throw new Error(`fixture turn ${st}`);
    return r.json;
  };

  // ---- 1. fork ----
  {
    const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'fork 源' } });
    const tid = th.json.id;
    await runTurn(tid, '第一条消息');
    await req(rt, `/v1/threads/${tid}/todos`, { method: 'POST', body: { todos: [{ content: '待办甲', status: 'pending' }] } });
    // goal must NOT ride along on fork (original copies todos only)
    await req(rt, `/v1/threads/${tid}/goal`, { method: 'POST', body: { objective: '不该被 fork 带走' } });

    const fk = await req(rt, `/v1/threads/${tid}/fork`, { method: 'POST', body: {} });
    check('FORK-1', 'POST fork → 200 新线程', fk.status === 200 && typeof fk.json?.id === 'string' && fk.json.id !== tid, `${fk.status} ${fk.text.slice(0, 120)}`);
    check('FORK-2', 'fork 血缘字段（relation/forkedFrom 系列/forkedAt/计数）', fk.json.relation === 'fork' && fk.json.forkedFromThreadId === tid && fk.json.forkedFromTitle === 'fork 源' && typeof fk.json.forkedAt === 'string' && fk.json.forkedFromTurnCount === 1 && fk.json.forkedFromMessageCount === 1, JSON.stringify({ relation: fk.json.relation, from: fk.json.forkedFromThreadId, turns: fk.json.forkedFromTurnCount, msgs: fk.json.forkedFromMessageCount }));
    check('FORK-3', 'fork 标题默认 "<parent> fork"', fk.json.title === 'fork 源 fork', fk.json.title);
    check('FORK-4', 'fork 响应携带 turns[] 历史（含 user_message+assistant_text）', Array.isArray(fk.json.turns) && fk.json.turns.length === 1 && fk.json.turns[0].items.some((i) => i.kind === 'user_message') && fk.json.turns[0].items.some((i) => i.kind === 'assistant_text'), JSON.stringify((fk.json.turns ?? []).map((t) => t.items.map((i) => i.kind))));
    check('FORK-5', 'todos 随 fork 复制（goal 不复制——源线程有 goal）', fk.json.todos?.items?.length === 1 && fk.json.todos.items[0].content === '待办甲' && fk.json.goal === undefined, JSON.stringify({ todos: fk.json.todos?.items?.length, goal: fk.json.goal }));
    const detail = await req(rt, `/v1/threads/${fk.json.id}`);
    check('FORK-6', 'GET 新线程历史可读（turns[].items 完整）', detail.status === 200 && detail.json.turns?.length === 1 && detail.json.turns[0].items.length >= 2 && detail.json.relation === 'fork', `${detail.status} turns=${detail.json.turns?.length}`);
    const parent = await req(rt, `/v1/threads/${tid}`);
    check('FORK-7', '父线程不受影响（无 relation、turns 原样）', parent.status === 200 && parent.json.relation === undefined && parent.json.turns.length === 1, JSON.stringify({ relation: parent.json.relation, turns: parent.json.turns.length }));
    const ghost = await req(rt, '/v1/threads/thread_none/fork', { method: 'POST', body: {} });
    check('FORK-8', 'fork 未知线程 → 404 not_found', ghost.status === 404 && ghost.json?.code === 'not_found', `${ghost.status} ${ghost.json?.code}`);
  }

  // ---- 2. goal 状态机 ----
  {
    const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'goal 线程' } });
    const tid = th.json.id;
    const g0 = await req(rt, `/v1/threads/${tid}/goal`);
    check('GOAL-1', 'GET goal 初始 {goal:null}', g0.status === 200 && g0.json.goal === null, g0.text.slice(0, 120));
    const noGoal = await req(rt, `/v1/threads/${tid}/goal`, { method: 'POST', body: { status: 'active' } });
    check('GOAL-2', '无 goal 时仅改状态 → 400 validation_error（no goal exists）', noGoal.status === 400 && noGoal.json?.code === 'validation_error' && /no goal exists/i.test(String(noGoal.json?.message)), `${noGoal.status} ${noGoal.json?.message}`);
    const mk = await req(rt, `/v1/threads/${tid}/goal`, { method: 'POST', body: { objective: '  完成合同审查  ', tokenBudget: 5000 } });
    check('GOAL-3', 'create（objective+budget）→ active + trim + budget', mk.status === 200 && mk.json.goal.status === 'active' && mk.json.goal.objective === '完成合同审查' && mk.json.goal.tokenBudget === 5000 && mk.json.goal.tokensUsed === 0, mk.text.slice(0, 200));
    const g1 = await req(rt, `/v1/threads/${tid}/goal`);
    check('GOAL-4', 'GET goal 回读一致', g1.json.goal?.objective === '完成合同审查' && g1.json.goal?.status === 'active', g1.text.slice(0, 120));
    const threadDetail = await req(rt, `/v1/threads/${tid}`);
    check('GOAL-5', '线程详情携带 goal（渲染端 threadFromCore 读点）', threadDetail.json.goal?.objective === '完成合同审查', JSON.stringify(threadDetail.json.goal ?? null));
    const badStatus = await req(rt, `/v1/threads/${tid}/goal`, { method: 'POST', body: { status: 'bogus' } });
    const badBudget = await req(rt, `/v1/threads/${tid}/goal`, { method: 'POST', body: { tokenBudget: -5 } });
    check('GOAL-6', '非法 status/budget → 400', badStatus.status === 400 && badBudget.status === 400, `${badStatus.status}/${badBudget.status}`);
    const pause = await req(rt, `/v1/threads/${tid}/goal`, { method: 'POST', body: { status: 'paused' } });
    const complete = await req(rt, `/v1/threads/${tid}/goal`, { method: 'POST', body: { status: 'complete' } });
    check('GOAL-7', '状态机迁移 active→paused→complete', pause.json.goal?.status === 'paused' && complete.json.goal?.status === 'complete', `${pause.json.goal?.status}->${complete.json.goal?.status}`);
    const budgetNull = await req(rt, `/v1/threads/${tid}/goal`, { method: 'POST', body: { tokenBudget: null } });
    check('GOAL-8', 'tokenBudget:null 清除预算（objective 保留）', budgetNull.json.goal?.tokenBudget === undefined && budgetNull.json.goal?.objective === '完成合同审查', JSON.stringify(budgetNull.json.goal ?? null));
    const del1 = await req(rt, `/v1/threads/${tid}/goal`, { method: 'DELETE' });
    const del2 = await req(rt, `/v1/threads/${tid}/goal`, { method: 'DELETE' });
    const g2 = await req(rt, `/v1/threads/${tid}/goal`);
    check('GOAL-9', 'DELETE cleared:true → 幂等 false → goal:null', del1.json.cleared === true && del2.json.cleared === false && g2.json.goal === null, `${del1.json.cleared}/${del2.json.cleared}`);
    const frames = await collectSse(rt, tid, { sinceSeq: 0 }, (f) => f.some((x) => x.kind === 'goal_cleared'), 15000);
    const kinds = frames.map((f) => f.kind);
    check('GOAL-10', '事件流 goal_updated×N + goal_cleared（事件携带 goal/cleared 字段）', kinds.filter((k) => k === 'goal_updated').length >= 4 && kinds.includes('goal_cleared') && frames.find((f) => f.kind === 'goal_updated')?.data?.goal?.objective === '完成合同审查', kinds.join(','));
    const ghost = await req(rt, '/v1/threads/thread_none/goal');
    check('GOAL-11', 'goal 未知线程 → 404', ghost.status === 404, String(ghost.status));
  }

  // ---- 3. todos 状态机 ----
  {
    const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'todos 线程' } });
    const tid = th.json.id;
    const t0 = await req(rt, `/v1/threads/${tid}/todos`);
    check('TODO-1', 'GET todos 初始 {todos:null}', t0.status === 200 && t0.json.todos === null, t0.text.slice(0, 120));
    const set1 = await req(rt, `/v1/threads/${tid}/todos`, { method: 'POST', body: { todos: [{ content: '步骤一', status: 'completed' }, { content: '步骤二', status: 'in_progress' }] } });
    check('TODO-2', 'set 两项 → id 生成 + threadId + updatedAt', set1.status === 200 && set1.json.todos.items.length === 2 && set1.json.todos.items.every((i) => typeof i.id === 'string' && i.id) && set1.json.todos.threadId === tid, set1.text.slice(0, 200));
    const firstId = set1.json.todos.items[0].id;
    const back = await req(rt, `/v1/threads/${tid}/todos`);
    check('TODO-3', 'GET 回读一致；线程详情携带 todos', back.json.todos?.items?.length === 2 && (await req(rt, `/v1/threads/${tid}`)).json.todos?.items?.length === 2, back.text.slice(0, 120));
    const twoActive = await req(rt, `/v1/threads/${tid}/todos`, { method: 'POST', body: { todos: [{ content: 'a', status: 'in_progress' }, { content: 'b', status: 'in_progress' }] } });
    check('TODO-4', '两个 in_progress → 400 validation_error', twoActive.status === 400 && twoActive.json?.code === 'validation_error' && /in_progress/i.test(String(twoActive.json?.message)), `${twoActive.status} ${twoActive.json?.message}`);
    const empty = await req(rt, `/v1/threads/${tid}/todos`, { method: 'POST', body: { todos: [{ content: '   ', status: 'pending' }] } });
    check('TODO-5', '空白 content → 400', empty.status === 400, String(empty.status));
    const over = await req(rt, `/v1/threads/${tid}/todos`, { method: 'POST', body: { todos: Array.from({ length: 201 }, (_, i) => ({ content: `t${i}`, status: 'pending' })) } });
    check('TODO-6', '>200 项 → 400', over.status === 400, String(over.status));
    const reuse = await req(rt, `/v1/threads/${tid}/todos`, { method: 'POST', body: { todos: [{ id: firstId, content: '步骤一（改）', status: 'pending' }, { content: '步骤二', status: 'pending' }] } });
    check('TODO-7', '带 id 复用：同 id 更新（content/status 变更）', reuse.json.todos?.items?.some((i) => i.id === firstId && i.content === '步骤一（改）' && i.status === 'pending'), reuse.text.slice(0, 200));
    const badSource = await req(rt, `/v1/threads/${tid}/todos`, { method: 'POST', body: { todos: [{ content: 'p', status: 'pending', source: { kind: 'plan', planId: 'p1', relativePath: 'evil/out.md', ordinal: 0, contentHash: 'h' } }] } });
    const goodSource = await req(rt, `/v1/threads/${tid}/todos`, { method: 'POST', body: { todos: [{ content: 'p', status: 'pending', source: { kind: 'plan', planId: 'p1', relativePath: '.juscitesdd/plan/feat.md', ordinal: 0, contentHash: 'h' } }] } });
    check('TODO-8', 'plan-source 路径校验：越界 400 / .juscitesdd/plan 直下 .md 放行', badSource.status === 400 && goodSource.status === 200 && goodSource.json.todos.items[0].source?.planId === 'p1', `${badSource.status}/${goodSource.status}`);
    const del1 = await req(rt, `/v1/threads/${tid}/todos`, { method: 'DELETE' });
    const del2 = await req(rt, `/v1/threads/${tid}/todos`, { method: 'DELETE' });
    check('TODO-9', 'DELETE cleared:true → 幂等 false → todos:null', del1.json.cleared === true && del2.json.cleared === false && (await req(rt, `/v1/threads/${tid}/todos`)).json.todos === null, `${del1.json.cleared}/${del2.json.cleared}`);
    const frames = await collectSse(rt, tid, { sinceSeq: 0 }, (f) => f.some((x) => x.kind === 'todos_cleared'), 15000);
    const kinds = frames.map((f) => f.kind);
    check('TODO-10', '事件流 todos_updated×N + todos_cleared（事件携带 todos/cleared）', kinds.filter((k) => k === 'todos_updated').length >= 3 && kinds.includes('todos_cleared') && frames.find((f) => f.kind === 'todos_updated')?.data?.todos?.threadId === tid, kinds.join(','));
  }

  // ---- 4. compact ----
  {
    const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'compact 线程' } });
    const tid = th.json.id;
    await runTurn(tid, '第一轮：合同主体条款审查');
    await runTurn(tid, '第二轮：违约责任条款审查');
    // #165 S4.2 ⑪：折叠边界=完整已提交回合（尾段 keepRecent 外扩到回合边界，
    // 工具对不拆）——第三回合让前两回合构成可折叠的完整回合前缀
    await runTurn(tid, '第三轮：证据清单核对');
    const cp = await req(rt, `/v1/threads/${tid}/compact`, { method: 'POST', body: { reason: '探针压缩' } });
    check('CMP-1', 'POST compact → 200 CompactResponse 形状', cp.status === 200 && cp.json.threadId === tid && typeof cp.json.replacedTokens === 'number' && Array.isArray(cp.json.pinnedConstraints) && typeof cp.json.summary === 'string', cp.text.slice(0, 200));
    check('CMP-2', '真实压缩：replacedTokens>0、summary 含 reason 与真实内容', cp.json.replacedTokens > 0 && cp.json.summary.includes('Reason: 探针压缩') && cp.json.summary.includes('User: 第一轮') && cp.json.summary.includes('digest marker: <juscite:tool_digest'), `tokens=${cp.json.replacedTokens} len=${cp.json.summary.length}`);
    check('CMP-3', 'digest 链：sourceDigest(16 hex)+digestMarker+sourceItemIds', /^[0-9a-f]{16}$/.test(String(cp.json.sourceDigest)) && String(cp.json.digestMarker).includes('sha256=') && Array.isArray(cp.json.sourceItemIds) && cp.json.sourceItemIds.length >= 1, JSON.stringify({ d: cp.json.sourceDigest, n: cp.json.sourceItemIds?.length }));
    const detail = await req(rt, `/v1/threads/${tid}`);
    const compItems = (detail.json.turns ?? []).flatMap((t) => t.items).filter((i) => i.kind === 'compaction');
    check('CMP-4', 'compaction item 落库（turns[].items 可见，summary/replacedTokens 完整）', compItems.length === 1 && compItems[0].replacedTokens === cp.json.replacedTokens && compItems[0].summary === cp.json.summary, `items=${compItems.length}`);
    const frames = await collectSse(rt, tid, { sinceSeq: 0 }, (f) => f.some((x) => x.kind === 'compaction_completed'), 15000);
    const kinds = frames.map((f) => f.kind);
    const completed = frames.find((f) => f.kind === 'compaction_completed');
    check('CMP-5', 'compaction 事件：started + completed（completed 带 replacedTokens/summary）', kinds.includes('compaction_started') && kinds.includes('compaction_completed') && completed?.data?.replacedTokens === cp.json.replacedTokens && typeof completed?.data?.summary === 'string', kinds.join(','));
    const emptyTh = await req(rt, '/v1/threads', { method: 'POST', body: { title: '空 compact' } });
    const cp0 = await req(rt, `/v1/threads/${emptyTh.json.id}/compact`, { method: 'POST', body: {} });
    check('CMP-6', '空线程 compact → noop（replacedTokens=0、no compaction needed）', cp0.status === 200 && cp0.json.replacedTokens === 0 && /no compaction needed/.test(cp0.json.summary), cp0.text.slice(0, 120));
    const ghost = await req(rt, '/v1/threads/thread_none/compact', { method: 'POST', body: {} });
    check('CMP-7', 'compact 未知线程 → 404', ghost.status === 404, String(ghost.status));
  }

  // ---- 5. resume-thread ----
  {
    const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'resume 源' } });
    const tid = th.json.id;
    await runTurn(tid, '历史消息甲');
    const rs = await req(rt, `/v1/sessions/${tid}/resume-thread`, { method: 'POST', body: { mode: 'plan' } });
    check('RSM-1', 'POST resume-thread → 200 {thread_id,session_id,message_count,summary}', rs.status === 200 && typeof rs.json.thread_id === 'string' && rs.json.thread_id !== tid && rs.json.session_id === tid && rs.json.message_count >= 2 && rs.json.summary === 'resume 源 resumed', rs.text.slice(0, 200));
    const detail = await req(rt, `/v1/threads/${rs.json.thread_id}`);
    const items = (detail.json.turns ?? []).flatMap((t) => t.items);
    check('RSM-2', '重挂历史：新线程 turns[].items 可读（user_message+assistant_text）+ mode 覆盖生效', detail.status === 200 && items.some((i) => i.kind === 'user_message' && i.text === '历史消息甲') && items.some((i) => i.kind === 'assistant_text') && detail.json.mode === 'plan', `${detail.status} mode=${detail.json.mode} items=${items.length}`);
    check('RSM-3', 'resume 血缘：forkedFromThreadId 指向源线程，relation 默认 primary（技术储备原型 createThreadRecord 语义）', detail.json.forkedFromThreadId === tid && detail.json.relation === 'primary', JSON.stringify({ from: detail.json.forkedFromThreadId, relation: detail.json.relation }));
    const ghost = await req(rt, '/v1/sessions/ses_none/resume-thread', { method: 'POST', body: {} });
    check('RSM-4', '未知 session → 404 not_found', ghost.status === 404 && ghost.json?.code === 'not_found', `${ghost.status} ${ghost.json?.code}`);
  }

  // ---- 6. GUI 三工具经 MCP local server 真实可调用（in-process rig）----
  // B2-1/A4 (2026-11-15): the old §6 ran against the spawned STUB runtime and
  // leaned on the removed fallback ladder (any GUI record → latest thread) to
  // attribute MCP calls. Thread affinity is exact now: only the delegate's
  // exact-tool part record resolves, so the MCP tier runs on a real delegate
  // rig (real mcp-server.js + real HTTP face) where tool parts are recorded
  // exactly like live model traffic (part sighting → record → tool executes).
  // #165 S2 换核重锚（2026-11-29）：rig 委托 OpenCodeDelegate→PiDelegate（旧 rig 假内核 client
  // 手推 part 事件）→ PiDelegate（faux provider 脚本化响应——工具调用经真实
  // Agent 事件流 toolcall_start → trackToolCall → guiTools.record，同一合同
  // 面：part sighting → record → 工具执行）。停流工厂保持回合 RUNNING 语义
  // （V6 轮级归因/歧义 fail-closed 的前提），abort 竞速收敛。
  {
    const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
    const { openStore } = await imp('store/db.js');
    const { EventBus } = await imp('server/events.js');
    const { TurnManager } = await imp('delegate/turn-manager.js');
    const { PiDelegate } = await imp('delegate/pi-delegate.js');
    const { ApprovalGate } = await imp('server/approval-gate.js');
    const { GuiToolContext } = await imp('server/gui-tools.js');
    const { createHttpServer } = await imp('server/http-server.js');
    const piAi = await import(pathToFileURL(join(REPO_ROOT, 'runtime', 'node_modules', '@earendil-works', 'pi-ai', 'dist', 'index.js')).href);

    const wsDir = mkdtempSync(join(tmpdir(), 'juscite-a4-planws-'));
    const dataDir = mkdtempSync(join(tmpdir(), 'juscite-a4-mcp-'));
    const store = openStore(dataDir);
    const bus = new EventBus(store);
    const gate = new ApprovalGate(store, bus, { timeoutMs: 1200 });
    const guiTools = new GuiToolContext();
    // faux provider 合成基座（零真 key 零出网；probe-s2-pi-delegate 同款）：
    // 响应脚本按回合注入——首个响应=GUI 工具 toolCall（toolcall_start → 委托
    // guiTools.record，旧 rig 手推 part 事件的合同等价面），随后停流工厂保持
    // 回合 RUNNING（V6 轮级归因/歧义 fail-closed 前提），abort 竞速收敛。
    const MODEL_ID = 'probe-a4-model';
    const faux = piAi.fauxProvider({ models: [{ id: MODEL_ID, name: 'ProbeA4' }] });
    const fauxModels = piAi.createModels();
    fauxModels.setProvider(faux.provider);
    const pendingScript = { steps: [], held: new Set() };
    // 自续 factory（每次请求 re-append 自身=队列永不枯竭）：有脚本步则出该步
    // （toolCall 消息），否则停流（回合保持 RUNNING；abort 竞速收敛——
    // interruptTurn → 委托 agent.abort → streamFn signal abort）。
    const scriptedOrStall = async (context, options) => {
      faux.appendResponses([scriptedOrStall]);
      if (pendingScript.steps.length > 0) return pendingScript.steps.shift();
      pendingScript.held.add(options.sessionId);
      const gateP = new Promise((resolve) => { pendingScript.release = resolve; });
      const abortedP = new Promise((resolve) => {
        const abortedMsg = () => piAi.fauxAssistantMessage('cut', { stopReason: 'aborted', errorMessage: 'aborted' });
        if (options?.signal?.aborted) resolve(abortedMsg());
        else options?.signal?.addEventListener('abort', () => resolve(abortedMsg()), { once: true });
      });
      try { return await Promise.race([gateP, abortedP]); }
      finally { pendingScript.held.delete(options.sessionId); }
    };
    faux.setResponses([scriptedOrStall]);
    const bundle = {
      catalogModels: fauxModels.getModels(),
      ensureModels: async () => fauxModels,
      streamFn: (model, context, options) => fauxModels.streamSimple(model, context, options),
      providerId: 'faux',
      setOutboundGate: () => {},
    };
    const delegate = new PiDelegate(bundle, { guiTools, settings: { baseUrl: 'http://127.0.0.1:1', apiKey: 'synthetic-probe-key', model: MODEL_ID, endpointFormat: 'chat_completions' }, modelCatalog: { primary: MODEL_ID, pro: MODEL_ID, flash: MODEL_ID, entries: [MODEL_ID] } }, store);
    const turns = new TurnManager(store, bus, delegate, 'auto');
    // 脚本注入器：下一回合响应链=逐工具 toolCall（前缀名=旧内核线形，
    // mcpContextToolNameOf 认前缀名；委托未声明该工具 → 循环落 error 结果后
    // 进下一步——record 在 sighting 时已落，不受执行面影响）。
    const scriptToolCalls = (tools) => {
      pendingScript.steps = tools.map((tool) =>
        piAi.fauxAssistantMessage([piAi.fauxToolCall(`juscite-gui_${tool}`, {})], { stopReason: 'toolUse' }));
    };
    const PORT6 = PORT + 2;
    const server = createHttpServer({
      config: { host: '127.0.0.1', port: PORT6, dataDir, insecure: true, token: '', approvalPolicy: 'auto', startedAt: new Date() },
      store, bus, turns, servedModel: 'glm-5.3-flash', guiTools, gate,
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(PORT6, '127.0.0.1', resolve); });
    const localRt = { base: `http://127.0.0.1:${PORT6}`, token: '' };
    const localReq = (p, opts = {}) => req(localRt, p, opts);

    const mcp = spawn(process.execPath, [MCP_ENTRY], {
      env: { ...process.env, JUSCITE_RUNTIME_URL: localRt.base, JUSCITE_RUNTIME_TOKEN: '' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const mcpClosed = new Promise((resolve) => mcp.once('close', resolve));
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
    // live-traffic order: the model surfaces the tool part, THEN the MCP call
    // runs - the delegate records the owning thread on the part sighting.
    // #165 S2 重锚：part sighting 改经 PiDelegate 真实事件流——scriptToolCalls
    // 预置该回合响应链为逐个工具的 toolCall（每步 toolcall_start → record），
    // 链尾停流保持回合 RUNNING（V6 轮级归因/歧义 fail-closed 前提）。
    // 同线程单活跃回合约束下，旧 rig 的 ad-hoc 手推记录改为同回合响应链上游
    // 落位——记录按工具名存档，落地先后不影响 resolve 的可观测语义。
    const startTurnOn = async (threadId, prompt, tools) => {
      if (tools && tools.length > 0) scriptToolCalls(tools);
      const t = turns.startTurn(threadId, { prompt });
      await waitForFixture(`held turn ${t.turnId}`, () => {
        const status = store.getTurn(t.turnId)?.status;
        if (status !== 'running' && status !== 'queued') throw new Error(`fixture turn ended before hold: ${status}`);
        return status === 'running' && pendingScript.held.has(threadId) && (tools ?? []).every((tool) => {
          const recorded = guiTools.resolve(tool, store);
          return recorded?.turnId === t.turnId && typeof recorded.callId === 'string';
        });
      }); // 真实 Pi 已消费工具链并停流，不能用 sleep 推定归因前提。
      return t;
    };

    try {
      const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe', version: '0' } });
      notify('notifications/initialized', {});
      check('MCP-1', 'MCP initialize → serverInfo juscite-gui + tools 能力', init.result?.serverInfo?.name === 'juscite-gui' && init.result?.capabilities?.tools !== undefined, JSON.stringify(init.result?.serverInfo ?? init.error));
      const list = await rpc('tools/list', {});
      const names = (list.result?.tools ?? []).map((t) => t.name).sort();
      const A4_SIX = ['create_goal', 'create_plan', 'get_goal', 'todo_list', 'todo_write', 'update_goal'];
      const A7_PAIR = ['request_user_input', 'user_input'];
      // B3-2 技能域搬迁退役注记（2026-11-25，主-5 小木作搬迁）：技能四工具迁
      // skills DSH 插件 EXACT-NAME 承接（动态广告面=probe-122-model-outlet 守卫）——
      // 本探针执行器子进程对 stub 面 catalog 空=静态 census 面不再携带（同
      // B3_DOCS 文书域出册口径）。
      const B3_SKILLS = [];
      // B3-3 文书三工具 2026-11-25 文书域搬迁出册（→ docs DSH 插件 EXACT-NAME
      // 承接，动态广告面=probe-122-model-outlet 守卫；本探针执行器子进程对
      // stub 面 catalog 空=静态 census 面）；request_office_fallback 按资格
      // 动态显隐（初始无结构性受限资格 → 不广告），广告面由
      // probe-b3-tools-doc C1 守卫。
      const B3_DOCS = [];
      // B3-4 合规与上下文 trio 注册进同一 juscite-gui server（数据合规 /
      // 事实核验终稿 / 上下文压缩）。C2 知识库工具同 server 注册（ROADMAP
      // B5, 2026-11-16；原 14 工具，2026-11-24 #120 知识库清退后仅存 2 个不
      // 读库的幸存者，外部法源检索 + 写作风格；citation_verify 随库退役）；
      // C1 记
      // 忆四工具（B5-2，probe-b5-c1-memory.mjs 守卫）随后同 server 入册；F2 学习
      // 迭代六命令（B5-3）已于 2026-11-24 整体清退出册（探针退役）；C4 附件三工具
      // （B6/C4，2026-11-16，probe-b6-c4-attachments.mjs 守卫）再入册；A8 子代
      // 理委派 delegate_task（B7-2，cefb918，probe-b7-delegation.mjs 守卫）同
      // server 入册。census 随批同步改版（同 fix-queue 探针翻
      // 转纪律；2026-11-16 B7 门禁轮补 B7-2 漏更档）。
      // #175 data_compliance 由 workspace P 广告；此 R-only fixture 不挂 P。
      const B3_LEGAL = ['fact_verification_finalize', 'compress_context'];
      const C2_KNOWLEDGE = ['knowledge_legal_external_sources', 'knowledge_writing_style'];
      const C1_MEMORY = ['memory_search', 'memory_create', 'memory_update', 'memory_delete'];
      // F2 学习迭代六工具 2026-11-24 随学习迭代整体清退出册（业主「直接砍了」）；
      // C2 存库 12 工具 + citation_verify 同日随知识库清退出册（#120）；
      // K3 codex_auth 三件同日随 A04 登录面砍除出册（#100，业主终裁；守卫
      // probe-b7-k3-auth.mjs 一并退役）；
      // 负向断言：旧名不得再出现在 tools/list（零残留）。
      const F2_RETIRED = ['learning_iteration_status', 'learning_iteration_list', 'learning_iteration_get', 'learning_iteration_queue', 'learning_iteration_cancel', 'learning_iteration_rollback', 'knowledge_search', 'knowledge_list_tree', 'knowledge_read_file', 'knowledge_write_file', 'knowledge_create_folder', 'knowledge_move', 'knowledge_classify', 'knowledge_delete', 'knowledge_sync', 'knowledge_diagnostics', 'knowledge_auto_retrieve', 'knowledge_citation_verify', 'codex_auth_status', 'codex_auth_login', 'codex_auth_logout'];
      const C4_ATTACHMENTS = ['attachment_get', 'attachment_read_content', 'attachment_diagnostics'];
      const A8_DELEGATION = ['delegate_task'];
      // A0626（P02-W57，2026-12-09）：create_text_card 只读复制卡随
      // JUSCITE_GUI_TOOL_DEFS 就近加入（runtime/src/tools/juscite-gui-tools.ts；
      // 结果按现 tool_result 持久化，call_id=稳定 card ID）——census +1。
      const A0626_CARD = ['create_text_card'];
      // 批3-01（issue #3①，2026-11-20）：一方 24 工具（技术储备原型 firstPartyServer.js
      // 六 server/24 工具 EXACT 名，定义 tools/firstparty-tools.ts，守卫
      // probe-b3-tools-firstparty.mjs）同 server 入册——census 49→73（同
      // fix-queue 探针翻转纪律；request_office_fallback 资格显隐口径不变）。
      const B3_FIRST_PARTY = [
        'search_laws', 'search_laws_batch', 'get_law_articles_batch', 'get_law', 'get_law_article', 'get_law_history',
        'refine_research_candidates', 'read_research_record', 'update_research_record',
        'list_cases', 'get_case',
        'list_case_files', 'search_workspace', 'read_case_material',
        'list_skill_resources', 'read_skill_resource', 'search_skill_resources',
        'list_documents', 'get_document', 'search_documents', 'read_document_attachment',
        'list_schedule', 'list_tasks', 'check_party_conflict',
      ];
      check('MCP-2', 'tools/list → A4 六 + A7 对 + B3-4 留 R 两项 + C2 知识幸存 2 + C1 记忆四 + C4 附件三 + A8 委派一 + A0626 卡一 + P11-W53 本机命令一 + 批3-01 一方 24 在册（data_compliance 按175迁 P 不在 R-only 面；其余既有退役工具不回流）',
        A4_SIX.every((n) => names.includes(n)) && A7_PAIR.every((n) => names.includes(n)) && B3_SKILLS.every((n) => names.includes(n))
          && B3_DOCS.every((n) => names.includes(n)) && B3_LEGAL.every((n) => names.includes(n))
          && C2_KNOWLEDGE.every((n) => names.includes(n)) && C1_MEMORY.every((n) => names.includes(n))
          && C4_ATTACHMENTS.every((n) => names.includes(n))
          && A8_DELEGATION.every((n) => names.includes(n))
          && A0626_CARD.every((n) => names.includes(n))
          && B3_FIRST_PARTY.every((n) => names.includes(n))
          && !names.includes('data_compliance')
          && !names.includes('request_office_fallback')
          && !F2_RETIRED.some((n) => names.includes(n))
          && names.filter(n => n === 'local_run').length === 1
          && names.length === 1 + A4_SIX.length + A7_PAIR.length + B3_SKILLS.length + B3_DOCS.length + B3_LEGAL.length + C2_KNOWLEDGE.length + C1_MEMORY.length + C4_ATTACHMENTS.length + A8_DELEGATION.length + A0626_CARD.length + B3_FIRST_PARTY.length,
        names.join(','));

      // threads: A = agent GUI-ops thread, B = misattribution foil, P = plan
      store.createThread({ id: 'thread_gui_a', title: 'MCP agent 线程', status: 'idle', mode: 'agent' });
      store.createThread({ id: 'thread_gui_b', title: 'MCP 干扰线程', status: 'idle', mode: 'agent' });
      store.createThread({ id: 'thread_gui_p', title: 'MCP plan 线程', status: 'idle', mode: 'plan', workspace: wsDir });
      const tidA = 'thread_gui_a';
      const tidB = 'thread_gui_b';
      const tidP = 'thread_gui_p';
      // B carries its OWN todos so a misattributed todo_list would be observable
      await localReq(`/v1/threads/${tidB}/todos`, { method: 'POST', body: { todos: [{ content: 'B 线程专属', status: 'pending' }] } });

      // ---- ATTR-NO-REC: no GUI part recorded at all → named refusal ----
      // (old fallback would have "resolved" to the most recently updated
      // thread and RUN - the confirmed B2-1/A4 misattribution hole)
      const noRec = await callTool('get_goal', {});
      check('ATTR-NO-REC-1', '无 exact-tool 记录 → 具名拒绝（no active thread context；不再兜底到最新线程）',
        noRec.isError && /no active thread context/i.test(String(noRec.parsed?.error ?? noRec.raw)), String(noRec.parsed?.error ?? noRec.raw).slice(0, 120));

      // ---- positive chain on A: parts recorded on the running turn's response
      // chain (S2 重锚：同回合链上游落位，见 startTurnOn 注记) ----
      const tA = await startTurnOn(tidA, '整理目标与待办', ['get_goal', 'create_goal', 'todo_write', 'update_goal']);
      const g0 = await callTool('get_goal', {});
      check('MCP-3', 'get_goal 空目标 → {goal:null,remainingTokens:null}（exact 归因到 tidA）', g0.parsed?.goal === null && g0.parsed?.remainingTokens === null && !g0.isError, g0.raw?.slice(0, 120));
      const mk = await callTool('create_goal', { objective: '经 MCP 设立的目标', token_budget: 8000 });
      check('MCP-4', 'create_goal → active + remainingTokens 预算', mk.parsed?.goal?.status === 'active' && mk.parsed?.remainingTokens === 8000, mk.raw?.slice(0, 160));
      const viaApi = await localReq(`/v1/threads/${tidA}/goal`);
      check('MCP-5', '效果经端点可见：GET goal 读到 MCP 写入的目标', viaApi.json.goal?.objective === '经 MCP 设立的目标' && viaApi.json.goal.tokenBudget === 8000, viaApi.text.slice(0, 160));
      guiTools.record(tidA, 'synthetic-session-a', 'create_goal', tA.turnId, 'tool:fixture:second-create-goal');
      const dup = await callTool('create_goal', { objective: '再来一个' });
      check('MCP-6', '重复 create_goal → isError（已存在目标）', dup.isError && /already has a goal/.test(String(dup.parsed?.error)), String(dup.parsed?.error).slice(0, 120));

      // ---- ATTR-CROSS (FLIPPED 2026-11-16 V6): with exactly ONE running turn,
      // a tool with no own part record resolves to that TURN - the original
      // per-turn context.threadId semantics, and the fix for the real-kernel
      // race where the MCP call beats its own part SSE frame (V6: knowledge
      // tools all died with "no active thread context" on the installed app).
      // The earlier "cross-tool must refuse" expectation pinned the bug.
      const cross = await callTool('todo_list', {});
      check('ATTR-CROSS-1', 'V6 轮级归因：仅 create_goal 有记录时 todo_list 仍归因唯一在跑的 turn（tidA）并成功返回',
        !cross.isError && cross.parsed !== null,
        String(cross.parsed?.error ?? cross.raw).slice(0, 140));

      // ---- ATTR-AMBIG (V6): two concurrent running turns + no own record →
      // attribution is ambiguous → fail closed (never guess a thread) ----
      const tB2 = await startTurnOn(tidB, '并发 turn 归因歧义档');
      const ambig = await callTool('todo_list', {});
      check('ATTR-AMBIG-1', '两个 run 中 turn 并存且无 exact 记录 → 归因歧义 fail-closed（具名拒绝，不猜线程）',
        store.getTurn(tA.turnId)?.status === 'running' && store.getTurn(tB2.turnId)?.status === 'running'
          && ambig.isError && /no active thread context/i.test(String(ambig.parsed?.error ?? ambig.raw)),
        `A=${store.getTurn(tA.turnId)?.status} B=${store.getTurn(tB2.turnId)?.status} ${String(ambig.parsed?.error ?? ambig.raw).slice(0, 140)}`);
      turns.interruptTurn(tidB, tB2.turnId, false);
      await waitForFixture('B aborted', () => !pendingScript.held.has(tidB));

      // ---- ATTR-LATEST: B bumped to most-recent, todo_write record on A → A ----
      await localReq(`/v1/threads/${tidB}`, { method: 'PATCH', body: { title: 'MCP 干扰线程（最新）' } });
      await sleep(10);
      // （S2 重锚：todo_write/update_goal 记录已随 A 回合响应链上游落位）
      const tw = await callTool('todo_write', { todos: [
        { content: 'MCP 甲', status: 'in_progress' },
        { content: 'MCP 乙', status: 'in_progress' },
        { content: 'MCP 丙', status: 'pending' },
      ] });
      const todosA = await localReq(`/v1/threads/${tidA}/todos`);
      const todosB = await localReq(`/v1/threads/${tidB}/todos`);
      const inProg = todosA.json.todos.items.filter((i) => i.status === 'in_progress');
      check('MCP-7', 'todo_write → 端点可见 + 多余 in_progress 降级为 pending', tw.parsed?.todos?.items?.length === 3 && todosA.json.todos.items.length === 3 && inProg.length === 1 && inProg[0].content === 'MCP 甲', JSON.stringify(todosA.json.todos.items.map((i) => `${i.content}:${i.status}`)));
      check('ATTR-LATEST-1', '线程亲和：B 更新更晚，todo_write 仍精确落在 A（B 的 todos 不被污染）',
        todosB.json.todos.items.length === 1 && todosB.json.todos.items[0].content === 'B 线程专属',
        JSON.stringify(todosB.json.todos.items.map((i) => i.content)));
      // （S2 重锚：todo_list 无自身记录 → V6 轮级归因到唯一 RUNNING 回合 A，
      // 旧手推记录路径删除后本断言恰好回归其原始被测语义）
      const tl = await callTool('todo_list', {});
      check('MCP-8', 'todo_list 回读三条（A 的）', tl.parsed?.todos?.items?.length === 3, String(tl.parsed?.todos?.items?.length));
      const up = await callTool('update_goal', { status: 'complete' });
      check('MCP-9', 'update_goal → complete + completionBudgetReport', up.parsed?.goal?.status === 'complete' && typeof up.parsed?.completionBudgetReport === 'string', up.raw?.slice(0, 160));
      const goalAfter = await localReq(`/v1/threads/${tidA}/goal`);
      check('MCP-10', 'update_goal 效果经端点可见', goalAfter.json.goal?.status === 'complete', goalAfter.text.slice(0, 120));
      turns.interruptTurn(tidA, tA.turnId, false);
      await waitForFixture('A aborted', () => !pendingScript.held.has(tidA));

      // ---- create_plan on the plan thread (exact attribution, no bump tricks) ----
      const tP = await startTurnOn(tidP, '出一个计划', ['create_plan']);
      const plan = await callTool('create_plan', { markdown: '# 探针计划\n\n- [ ] 第一条\n- [ ] 第二条', operation: 'draft', title: '探针计划 Feature', source_request: '做一个探针计划' });
      check('MCP-11', 'create_plan（plan 线程）→ 结构化输出（relative_path/hash/bytes）', !plan.isError && plan.parsed?.relative_path?.startsWith('.juscitesdd/plan/') && /^[0-9a-f]{16}$/.test(String(plan.parsed?.content_hash)) && plan.parsed?.byte_size > 0, plan.raw?.slice(0, 200));
      const planFile = join(wsDir, String(plan.parsed?.relative_path ?? '_'));
      const planOk = existsSync(planFile) && readFileSync(planFile, 'utf8') === '# 探针计划\n\n- [ ] 第一条\n- [ ] 第二条';
      check('MCP-12', '计划落盘 <workspace>/.juscitesdd/plan/*.md 且内容逐字一致', planOk, planFile);
      guiTools.record(tidP, 'synthetic-session-plan', 'create_plan', tP.turnId, 'tool:fixture:second-create-plan');
      const planAgain = await callTool('create_plan', { markdown: '# 第二版', operation: 'refine', title: '探针计划 Feature' });
      check('MCP-13', '二次 create_plan 不撞名（-2 后缀新文件）', planAgain.parsed?.relative_path !== plan.parsed?.relative_path && existsSync(join(wsDir, String(planAgain.parsed?.relative_path))), `${plan.parsed?.relative_path} vs ${planAgain.parsed?.relative_path}`);
      turns.interruptTurn(tidP, tP.turnId, false);
      await waitForFixture('P aborted', () => !pendingScript.held.has(tidP));

      // ---- agent thread create_plan → Plan mode gate refusal ----
      const tA2 = await startTurnOn(tidA, 'agent 不许出计划', ['create_plan']);
      const planDeny = await callTool('create_plan', { markdown: '# 不该写', operation: 'draft' });
      check('MCP-14', 'agent 线程 create_plan → isError（Plan mode 门）', planDeny.isError && /Plan mode/.test(String(planDeny.parsed?.error)), String(planDeny.parsed?.error).slice(0, 120));
      turns.interruptTurn(tidA, tA2.turnId, false);
      await waitForFixture('A2 aborted', () => !pendingScript.held.has(tidA));
    } finally {
      mcp.kill('SIGKILL');
      await mcpClosed;
      console.log(`[fixture] MCP child closed pid=${mcp.pid} code=${mcp.exitCode} signal=${mcp.signalCode}`);
      await new Promise((r) => server.close(r));
      try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* sqlite handle */ }
      try { rmSync(wsDir, { recursive: true, force: true }); } catch { /* Windows handle lag */ }
      void mcpErr;
    }
  }
} finally {
  cleanupRt(rt);
  try { rmSync(emptyManifestDir, { recursive: true, force: true }); } catch { /* disposable */ }
}

// ===========================================================================
// Phase 2 — in-process: real PiDelegate + faux scripted responses (#165 S2 re-anchor)
// ===========================================================================
{
  const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
  // #165 S2 换核重锚（2026-11-29）：rig 委托 OpenCodeDelegate→PiDelegate（旧 rig 假内核 client）
  // → PiDelegate（faux provider 合成响应，零真 key 零出网）。
  //  - KRN-1/KRN-2（旧内核 fork/summarize 联动）随旧核退役翻转为 S2 诚实口径：
  //    fork/compact API-only 降级（KernelSessionOps 缺位=S4.2 将切 Juscite 已
  //    提交锚，方案 §4.2）——断言改为「零旧 session 写入 + API 面产物在」。
  //  - KRN-3（白名单 deny-by-default 映射）随映射通道退役改为声明面等价断言：
  //    PiDelegate 按声明缝产出 AgentTool，白名单过滤后声明集=放行集（bash/
  //    pkulaw 等未放行名不出现在声明集）——declaredToolNames() 诊断缝。
  //  - KRN-4（GUI 工具 sighting → record → resolve）改经 Pi 真实事件流
  //    （faux toolCall → toolcall_start → trackToolCall → guiTools.record）。
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { PiDelegate } = await imp('delegate/pi-delegate.js');
  const { forkThread, compactThread } = await imp('server/thread-ops.js');
  const { GuiToolContext, guiToolNameOf } = await imp('server/gui-tools.js');
  const { registerExternalToolNames } = await imp('server/tool-allowlist.js');
  const piAi2 = await import(pathToFileURL(join(REPO_ROOT, 'runtime', 'node_modules', '@earendil-works', 'pi-ai', 'dist', 'index.js')).href);

  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-a4-rig-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const MODEL2 = 'probe-krn-model';
  const faux2 = piAi2.fauxProvider({ models: [{ id: MODEL2, name: 'ProbeKrn' }] });
  const fauxModels2 = piAi2.createModels();
  fauxModels2.setProvider(faux2.provider);
  const krnScript = { steps: [], held: new Set() };
  const krnFactory = async (context, options) => {
    faux2.appendResponses([krnFactory]);
    if (krnScript.steps.length > 0) return krnScript.steps.shift();
    krnScript.held.add(options.sessionId);
    const gateP = new Promise((resolve) => { krnScript.release = resolve; });
    const abortedP = new Promise((resolve) => {
      const abortedMsg = () => piAi2.fauxAssistantMessage('cut', { stopReason: 'aborted', errorMessage: 'aborted' });
      if (options?.signal?.aborted) resolve(abortedMsg());
      else options?.signal?.addEventListener('abort', () => resolve(abortedMsg()), { once: true });
    });
    try { return await Promise.race([gateP, abortedP]); }
    finally { krnScript.held.delete(options.sessionId); }
  };
  faux2.setResponses([krnFactory]);
  const bundle2 = {
    catalogModels: fauxModels2.getModels(),
    ensureModels: async () => fauxModels2,
    streamFn: (model, context, options) => fauxModels2.streamSimple(model, context, options),
    providerId: 'faux',
    setOutboundGate: () => {},
  };
  const gui = new GuiToolContext();
  // #175 P 工具经宿主同款 EXACT-NAME 登记；不恢复 R 静态白名单。
  registerExternalToolNames(['data_compliance']);
  // 声明缝：混入放行名（GUI 前缀/裸名/具名法律工具）与未放行名（bash/pkulaw）
  // ——KRN-3 断言声明集收窄语义。
  const delegate = new PiDelegate(bundle2, {
    guiTools: gui,
    settings: { baseUrl: 'http://127.0.0.1:1', apiKey: 'synthetic-probe-key', model: MODEL2, endpointFormat: 'chat_completions' },
    modelCatalog: { primary: MODEL2, pro: MODEL2, flash: MODEL2, entries: [MODEL2] },
    tools: [
      { name: 'juscite-gui_create_goal', description: 'd', parameters: { type: 'object', properties: {} }, execute: async () => ({ content: 'x' }) },
      { name: 'create_goal', description: 'd', parameters: { type: 'object', properties: {} }, execute: async () => ({ content: 'x' }) },
      { name: 'todo_write', description: 'd', parameters: { type: 'object', properties: {} }, execute: async () => ({ content: 'x' }) },
      { name: 'juscite-gui_create_plan', description: 'd', parameters: { type: 'object', properties: {} }, execute: async () => ({ content: 'x' }) },
      { name: 'data_compliance', description: 'd', parameters: { type: 'object', properties: {} }, execute: async () => ({ content: 'x' }) },
      { name: 'bash', description: 'd', parameters: { type: 'object', properties: {} }, execute: async () => ({ content: 'x' }) },
      { name: 'pkulaw-search', description: 'd', parameters: { type: 'object', properties: {} }, execute: async () => ({ content: 'x' }) },
      { name: 'webfetch', description: 'd', parameters: { type: 'object', properties: {} }, execute: async () => ({ content: 'x' }) },
    ],
  }, store);
  const turns = new TurnManager(store, bus, delegate);

  // S4 口径（#165 S4.2/§6.1 行3）：KernelSessionOps 随旧核清退——fork/compact
  // 签名去 kernel 位；断言升级为「零旧 session 写入 + API 面产物在 + 摘要来源
  // 具名」（无 summarizer = local-digest 回退；S4 真实压缩面=probe-s4-queue-legacy §3）
  store.createThread({ id: 'thread_k', title: 'k', status: 'idle', mode: 'agent' });
  const turnK = store.createTurn({ id: 'turn_k1', thread_id: 'thread_k', status: 'completed' });
  store.createItem({ id: 'item_k1', turnId: 'turn_k1', threadId: 'thread_k', role: 'user', status: 'completed', createdAt: new Date().toISOString(), kind: 'user_message', text: '内核联动消息' });
  store.createItem({ id: 'item_k2', turnId: 'turn_k1', threadId: 'thread_k', role: 'assistant', status: 'completed', createdAt: new Date().toISOString(), kind: 'assistant_text', text: '内核联动的较长回复内容，用于让 compact 有真实的可折叠历史。' });
  // S4 回合边界口径：折叠锚点=完整已提交回合——补第二个已提交回合（单回合
  // 历史在回合边界规则下是诚实零）
  store.createTurn({ id: 'turn_k2', thread_id: 'thread_k', status: 'completed' });
  store.createItem({ id: 'item_k3', turnId: 'turn_k2', threadId: 'thread_k', role: 'user', status: 'completed', createdAt: new Date().toISOString(), kind: 'user_message', text: '第二回合追问' });
  store.createItem({ id: 'item_k4', turnId: 'turn_k2', threadId: 'thread_k', role: 'assistant', status: 'completed', createdAt: new Date().toISOString(), kind: 'assistant_text', text: '第二回合答复，保持尾段完整可见。' });
  const forked = await forkThread(store, bus, 'thread_k', {}, 'glm-5.3-flash');
  check('KRN-1', 'S4 口径：fork 切 Juscite 已提交锚（零旧 session 写入——新线程不挂 opencode_session，源线程无旧键）', !store.getThread(forked.id)?.opencode_session && !store.getThread('thread_k')?.opencode_session, JSON.stringify({ forkSess: store.getThread(forked.id)?.opencode_session ?? null }));
  const cp = await compactThread(store, bus, 'thread_k', { reason: 'krn', keepRecent: 2 });
  check('KRN-2', 'S4 口径：compact 原语产物在（replacedTokens>0；摘要来源具名 local-digest=无 summarizer 回退；零 kernel_folded 字段）', cp.replacedTokens > 0 && cp.summarySource === 'local-digest' && !('kernelFolded' in cp), JSON.stringify({ replacedTokens: cp.replacedTokens, summarySource: cp.summarySource }));

  // whitelist declaration face + gui record through a real TurnManager round
  krnScript.steps = [piAi2.fauxAssistantMessage([piAi2.fauxToolCall('juscite-gui_create_goal', { objective: 'x' })], { stopReason: 'toolUse' })];
  const t2 = turns.startTurn('thread_k', { prompt: '白名单轮' });
  await waitForFixture('kernel tool sighting and hold', () => {
    const status = store.getTurn(t2.turnId)?.status;
    if (status !== 'running' && status !== 'queued') throw new Error(`fixture turn ended before hold: ${status}`);
    const recorded = gui.resolve('create_goal', store);
    return status === 'running' && krnScript.held.has('thread_k')
      && recorded?.turnId === t2.turnId && typeof recorded.callId === 'string';
  });
  turns.interruptTurn('thread_k', t2.turnId, false);
  await waitForFixture('kernel turn aborted', () => !krnScript.held.has('thread_k'));
  const declared = delegate.declaredToolNames();
  check('KRN-3', '白名单声明面：GUI 工具（前缀名+裸名）与具名法律工具在声明集，未放行名（bash/pkulaw-search/webfetch）恒不在（deny-by-default 收窄；S2 声明缝=旧 per-request 映射通道的等价面）',
    declared.includes('juscite-gui_create_goal') && declared.includes('create_goal') && declared.includes('todo_write') && declared.includes('juscite-gui_create_plan') && declared.includes('data_compliance')
      && !declared.includes('bash') && !declared.includes('pkulaw-search') && !declared.includes('webfetch'),
    JSON.stringify(declared));
  const resolved = gui.resolve('create_goal', store);
  check('KRN-4', 'GUI tool part 事件 → 上下文记录 → resolve 命中该线程', resolved?.threadId === 'thread_k', JSON.stringify(resolved));
  // B2-1/A4 negatives: no cross-tool rung, no latest-thread fallback
  check('KRN-4b', '跨工具不兜底：仅 create_goal 有记录 → resolve(todo_write) undefined', gui.resolve('todo_write', store) === undefined, JSON.stringify(gui.resolve('todo_write', store) ?? null));
  check('KRN-4c', '无记录不兜底：全新注册表 resolve(create_goal) undefined（不取最新线程）', new GuiToolContext().resolve('create_goal', store) === undefined, 'undefined expected');
  check('KRN-5', 'guiToolNameOf：前缀剥离 + 非法名拒绝', guiToolNameOf('juscite-gui_todo_write') === 'todo_write' && guiToolNameOf('create_plan') === 'create_plan' && guiToolNameOf('bash') === undefined, JSON.stringify([guiToolNameOf('juscite-gui_todo_write'), guiToolNameOf('create_plan'), guiToolNameOf('bash')]));

  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* sqlite handle; disposable */ }
}

const code = finish('probe-b2-a4-threadops');
process.exit(code);
