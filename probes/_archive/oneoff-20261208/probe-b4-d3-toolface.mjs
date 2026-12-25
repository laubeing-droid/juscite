#!/usr/bin/env node
/**
 * probe-b4-d3-toolface — B4-2/D3 白名单联动（复核坐实缺陷已修，回归守卫）。
 *
 * 缺陷（复核 2026-11-16）：技能激活的 allowedToolNames 只进 diagnostics
 * （skill-injection.ts 注释自承 "diagnostics only, never a kernel deny
 * decision"），delegate 只消费 injectionText——激活技能声明的窄面不生效，
 * 而 skill-catalog.ts instructionsOf 直报 "Allowed tools: ..." 一个不存在的
 * 约束（实测：声明 [document_skill_execute, resolve_legal_document_template]
 * 后 data_compliance/load_skill 照旧放行）。
 *
 * 技术储备原型语义（对齐基准）：agent-loop.js:1959 allowedToolNamesWithGuiStateTools
 * （合并 GUI 常备件）→ toolContext.allowedToolNames → capability-registry.js
 * :105-107 `return !allowed || allowed.includes(toolName)` 硬过滤模型可见面。
 *
 * 修复：OpenCodeDelegate.restrictedTools(skillResolution?.allowedToolNames)
 * —— 声明窄面与静态具名白名单取交集（静态面=安全上限，声明面=能力收窄；
 * 技能声明 bash 也放不出 bash）；技术储备原型恒加常备件照抄（todo_list/todo_write +
 * resolve_legal_document_template）；技术储备原型条件件（activeGoal/planTurn/web_search
 * 等）不搬——本侧无激活信号源，不发明新语义。内核 id 带前缀或裸名均可命中
 * （own-server 前缀 strip）。无声明/空数组 = 零窄化（仓内 346 份 skill.json
 * allowedTools 全空 → 既有 turn 形状逐字节不变）。
 *
 * 本探针（进程内：真编译 OpenCodeDelegate + stub SkillResolver + 假内核
 * client，零目录依赖）：
 *   T1 无声明轮：静态白名单原样（缺陷前的 turn 形状不变）
 *   T2 声明窄面轮：名单内 true、名单外全 false、常备件 todo* 恒 true
 *   T3 越权声明轮：声明 bash → bash 仍 false（安全上限不被技能放行）
 *   T4 空数组声明轮：等同无声明
 *   T5 steer 沿用：同 turn 的 steer 交换重发同一窄面
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { makeChecks, sleep, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { TurnManager } = await imp('delegate/turn-manager.js');
const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
    // 技能域搬迁（2026-11-25）：EMPTY_RESOLUTION/SkillResolution 类型随过渡件退役——
    // 结构常量随迁 server/skills-bridge.js（委托 seam 面字段逐一保持）。
const { EMPTY_RESOLUTION } = await imp('server/skills-bridge.js');

const TOOL_IDS = [
  'bash', 'edit', 'webfetch',
  'data_compliance', 'fact_verification_finalize', 'compress_context',
  'juscite-gui_todo_write', 'juscite-gui_todo_list', 'juscite-gui_create_goal', 'juscite-gui_create_plan',
];

function makeRigWithSkills(resolveTurn) {
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-d3-tf-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  let handler = null;
  const promptAsyncCalls = [];
  const fakeClient = {
    ensurePump: async () => {},
    onEvent: (h) => { handler = h; return () => { handler = null; }; },
    sessionCreate: async () => 'ses_d3tf',
    sessionPromptAsync: async (sessionId, text, tools) => { promptAsyncCalls.push({ sessionId, text, tools }); },
    sessionAbort: async () => {},
    toolIds: async () => TOOL_IDS,
    health: async () => ({ healthy: true }),
    providers: async () => ({}),
  };
  const sidecar = { ensureReady: async () => ({}), getEndpoint: () => ({}) };
  const skills = { ready: async () => {}, resolveTurn };
  const delegate = new OpenCodeDelegate(sidecar, fakeClient, { skills }, store);
  const turns = new TurnManager(store, bus, delegate);
  const thread = store.createThread({ id: 'thread_d3tf', title: 'd3 toolface', status: 'idle', mode: 'agent' });
  const close = () => { try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* sqlite handle */ } };
  return { store, turns, promptAsyncCalls, thread, close, push: (type, properties) => handler?.({ type, properties }) };
}

const narrowResolver = (allowedToolNames) => ({ prompt }) =>
  String(prompt).startsWith('SKILLFACE:')
    ? { ...EMPTY_RESOLUTION, activeSkillIds: ['doc-skill'], instructions: ['Active Skill: x'], injectionText: 'Active Skill: x', ...(allowedToolNames && allowedToolNames.length ? { allowedToolNames: [...allowedToolNames] } : {}) }
    : { ...EMPTY_RESOLUTION };

try {
  // 技能域搬迁（2026-11-25）样本重锚注记：load_skill（技能域迁 skills 插件）与
// document_skill_execute/resolve_legal_document_template（文书域迁 docs 插件）
// 已出静态具名表（放行随池 EXACT-NAME 动态面）——窄面矩阵样本换仍静态的
// data_compliance/fact_verification_finalize/compress_context（语义不变：
// 声明∩静态上限、常备件恒加、bash 上限不可放大）。
// ---- T1: no declared face -> static allow-list unchanged (pre-B4 shape) ----
  {
    const rig = makeRigWithSkills(narrowResolver(undefined));
    try {
      rig.turns.startTurn(rig.thread.id, { prompt: '普通问题' });
      await sleep(150);
      const t = rig.promptAsyncCalls[0]?.tools ?? {};
      check('TF1-1', '无声明轮：静态白名单原样（bash/webfetch 恒拒、legal/gui 工具放行——D3 前 turn 形状不变）',
        t.bash === false && t.edit === false && t.webfetch === false
          && t.data_compliance === true && t.fact_verification_finalize === true && t.compress_context === true
          && t['juscite-gui_todo_write'] === true && t['juscite-gui_create_goal'] === true && t['juscite-gui_create_plan'] === true,
        JSON.stringify(t));
    } finally { rig.close(); }
  }

  // ---- T2: declared narrow face -> hard filter + always-available rungs ----
  {
    const rig = makeRigWithSkills(narrowResolver(['data_compliance', 'fact_verification_finalize']));
    try {
      rig.turns.startTurn(rig.thread.id, { prompt: 'SKILLFACE: 起草文书' });
      await sleep(150);
      const t = rig.promptAsyncCalls[0]?.tools ?? {};
      check('TF2-1', '声明窄面生效：名单内两工具放行（复核实测此二者之外全被误放行）',
        t.data_compliance === true && t.fact_verification_finalize === true, JSON.stringify(t));
      check('TF2-2', '声明窄面硬过滤：名单外 legal/gui 工具全拒（compress_context/create_goal/create_plan）',
        t.compress_context === false
          && t['juscite-gui_create_goal'] === false && t['juscite-gui_create_plan'] === false, JSON.stringify(t));
      check('TF2-3', '常备件恒加（技术储备原型 allowedToolNamesWithGuiStateTools 无条件 rung）：todo_list/todo_write 在窄面轮仍放行',
        t['juscite-gui_todo_write'] === true && t['juscite-gui_todo_list'] === true, JSON.stringify(t));
      check('TF2-4', '危险内置不受声明影响：bash/edit/webfetch 恒拒',
        t.bash === false && t.edit === false && t.webfetch === false, JSON.stringify(t));
    } finally { rig.close(); }
  }

  // ---- T3: a skill declaring bash cannot widen the security ceiling ----
  {
    const rig = makeRigWithSkills(narrowResolver(['bash']));
    try {
      rig.turns.startTurn(rig.thread.id, { prompt: 'SKILLFACE: 越权声明' });
      await sleep(150);
      const t = rig.promptAsyncCalls[0]?.tools ?? {};
      check('TF3-1', '越权声明不放大：技能声明 bash → bash 仍 false（静态具名白名单=安全上限）',
        t.bash === false, JSON.stringify(t));
      check('TF3-2', '越权声明同时收窄其余：名单外工具仍 false，todo 常备件在',
        t.data_compliance === false && t.compress_context === false && t['juscite-gui_todo_write'] === true, JSON.stringify(t));
    } finally { rig.close(); }
  }

  // ---- T4: empty declared array = no narrowing ----
  {
    const rig = makeRigWithSkills(narrowResolver([]));
    try {
      rig.turns.startTurn(rig.thread.id, { prompt: 'SKILLFACE: 空声明' });
      await sleep(150);
      const t = rig.promptAsyncCalls[0]?.tools ?? {};
      check('TF4-1', '空数组声明 = 零窄化（仓内 skill.json allowedTools 全空的现状面不变）',
        t.data_compliance === true && t.fact_verification_finalize === true && t.compress_context === true && t.bash === false,
        JSON.stringify(t));
    } finally { rig.close(); }
  }

  // ---- T5: steer exchange re-sends the same narrow face ----
  {
    const rig = makeRigWithSkills(narrowResolver(['compress_context']));
    try {
      const started = rig.turns.startTurn(rig.thread.id, { prompt: 'SKILLFACE: 首轮' });
      await sleep(150);
      rig.turns.steerTurn(rig.thread.id, started.turnId, { text: 'SKILLFACE: 追问' });
      rig.push('session.idle', {}); // first idle fires the queued steer exchange
      await sleep(150);
      rig.push('session.idle', {}); // second idle settles the steer exchange
      await sleep(250);
      check('TF5-1', 'steer 交换重发同一窄面（live.restrictedTools 随 turn 全程）',
        rig.promptAsyncCalls.length === 2
          && rig.promptAsyncCalls[1]?.tools?.compress_context === true
          && rig.promptAsyncCalls[1]?.tools?.data_compliance === false
          && rig.promptAsyncCalls[1]?.tools?.['juscite-gui_todo_write'] === true,
        JSON.stringify({ n: rig.promptAsyncCalls.length, tools: rig.promptAsyncCalls[1]?.tools }));
      const row = rig.store.getTurn(started.turnId);
      check('TF5-2', '窄面轮 steer 后正常收敛 completed', row?.status === 'completed', `status=${row?.status}`);
    } finally { rig.close(); }
  }
} catch (err) {
  check('case', '探针执行完整', false, String(err).slice(0, 300));
}
process.exit(finish('probe-b4-d3-toolface'));
