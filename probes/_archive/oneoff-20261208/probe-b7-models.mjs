#!/usr/bin/env node
/**
 * probe-b7-models - B7「A3+K1 模型面」固化守卫（2026-11-16）。
 *
 * 依据：feature-checklist A3（模型选择：/model 命令切 [auto|pro|flash]；模型
 *       信息回显 /v1/runtime/info）+ K1（上游模型列表）；
 *       ROADMAP B7 行 + DoD「模型列表端到端 → /model 切换生效（sidecar 实收
 *       模型变更）→ runtime/info 回显一致」；
 *       FIX-15 复核口径（servedModel 列表/单查两面一致，升级为目录面）。
 *       审计底册说明：named-caliber-1/2.md 未设 A3/K1 专章（两册覆盖
 *       A6/A7/B1/B5/C1 + C2/C3/C4/D2/I1），本探针全量深度锚点 = ROADMAP B7
 *       行 + 清单 A3/K1 行 + 壳消费端逐行取证（打包壳 out/main/index.cjs
 *       parseClawCommand :7410-7433、runPrompt turnBody.model :9941-9960、
 *       AppShell sendUserMessage body.model :4762；runtime 只读侧技术储备原型（Kun 线，参照目录已归档 _archive-legacy/，考古 docs/archaeology/01-kun-shell-runtime.md）
 *       loop/agent-loop.js resolveTurnModel :4473-4506 + auto-model-router.js
 *       autoModelHeuristic :60-84）。
 *
 * 上游事实（2026-11-16 实测智谱 Coding Plan GET /models）：glm-5.3 与
 * glm-5.3-flash 均在服 → 目录默认 pro=glm-5.3、flash=glm-5.3-flash
 * （JUSCITE_MODEL_PRO/FLASH 可覆写）。
 *
 * 守卫面：
 *   A. HTTP 面（stub delegate，零配额）：
 *      A1 /model pro 建线程 → 落库 glm-5.3，列表+单查两面一致；
 *      A2 /model flash → glm-5.3-flash 两面一致；
 *      A3 /model auto → 落库选择值 "auto"，两读面回显 primary（显示面钳制）；
 *      A4 壳别名 deepseek-v4-pro / deepseek-flash → 目录 pro/flash 目标；
 *      A5 未知预设 id（glm-4.5）→ 钳 primary + DB 遗留行（glm-4-air）两读面
 *         钳 primary（BH-15/FIX-15 口径内嵌）；
 *      A6 runtime/info models 块回显（primary/pro/flash/entries）+ config.model
 *         镜像 truthy=primary（A2 2026-11-18 mirror-wire 一致面，2dc103a；
 *         批8-03 对齐——原「镜像不动=undefined」判据固化于 A2 之前的直通形状，
 *         已过期）；
 *      A7 fork pro 线程 → 响应 model=glm-5.3（threadDetail 目录面）；
 *      A8 JUSCITE_MODEL_PRO 覆写 → pro 目标随 env 变（目录可配置）。
 *   B. delegate 通道（in-process 真装配 + 假内核 client，零配额）：
 *      B1 model=pro → prompt_async body.model = {glm-coding-plan, glm-5.3}
 *         （sidecar 实收模型变更的线材通道）；
 *      B2 auto 短 prompt → flash；auto 强复杂长 prompt（关键词+>800 字）→
 *         pro（技术储备原型 heuristic 判据移植，确定性路由）；
 *      B3 无 params.model → thread 行模型（glm-5.3）ride；行值 "auto" → 按
 *         prompt 路由（短 → flash）；
 *      B4 steer 交换重发同一 live.model（同 turn 同模型）；
 *      B5 未接目录的 pre-B7 delegate → prompt_async 无 model 参数（线材逐字节
 *         等价，既有探针面不回退）。
 *   C. 真内核上游列表（真 runtime delegate=opencode + runtime/.env 凭据；
 *      零配额：/v1/runtime/models 的 kernelWarm 仅热身本地 sidecar，本地启动
 *      无模型调用，prompt 永不发出）：
 *      C1 GET /v1/runtime/models source=kernel，providers 含 glm-coding-plan
 *         且 models ⊇ {glm-5.3-flash, glm-5.3}（opencode.json providers 多条目
 *         被 1.19.5 内核如实接受）；
 *      C1b 目录面回显（servedModel/catalog 与内核同进程真值）；
 *      C2 落盘 opencode.json provider.models = 目录全条目 + config.model=主模型。
 *
 * 全程零外网模型调用零配额。端口占用等 3 秒重试一次。
 *
 * Usage: node probes/probe-b7-models.mjs
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

import { readFileSync, rmSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnRt, waitReady, req, cleanupRt, Database, makeChecks, sleep, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);

const DEFAULT_PRO = 'glm-5.3';
const DEFAULT_FLASH = 'glm-5.3-flash';
const PROVIDER_ID = 'glm-coding-plan';
const PORT_A = 18961;
const PORT_A8 = 18962;
const PORT_C = 18965;

// ===========================================================================
// A. HTTP 面（stub delegate）
// ===========================================================================
const rt = spawnRt({ port: PORT_A, extraEnv: { JUSCITE_MODEL: '' } });
try {
  const ready = await waitReady(rt);
  if (!ready) throw new Error('runtime not ready');

  const createWith = async (model) => {
    const r = await req(rt, '/v1/threads', { method: 'POST', body: { title: `b7-${model}`, ...(model !== undefined ? { model } : {}) } });
    if (r.status !== 200) throw new Error(`create ${model} failed: ${r.status} ${r.text.slice(0, 200)}`);
    return r.json;
  };
  const facesOf = async (id) => {
    const list = await req(rt, '/v1/threads?limit=100');
    const detail = await req(rt, `/v1/threads/${id}`);
    return {
      created: null,
      list: (list.json.threads ?? []).find((t) => t.id === id)?.model,
      detail: detail.json.model,
    };
  };

  const proTh = await createWith('pro');
  const proFaces = await facesOf(proTh.id);
  check('A1', '/model pro 建线程 → 目录 pro 目标 glm-5.3，列表/单查两面一致',
    proTh.model === DEFAULT_PRO && proFaces.list === DEFAULT_PRO && proFaces.detail === DEFAULT_PRO,
    `created=${proTh.model} list=${proFaces.list} detail=${proFaces.detail}`);

  const flashTh = await createWith('flash');
  const flashFaces = await facesOf(flashTh.id);
  check('A2', '/model flash 建线程 → glm-5.3-flash，两面一致',
    flashTh.model === DEFAULT_FLASH && flashFaces.list === DEFAULT_FLASH && flashFaces.detail === DEFAULT_FLASH,
    `created=${flashTh.model} list=${flashFaces.list} detail=${flashFaces.detail}`);

  const autoTh = await createWith('auto');
  const autoFaces = await facesOf(autoTh.id);
  const autoDb = new Database(join(rt.dataDir, 'juscite.db'));
  const autoRow = autoDb.prepare('SELECT model FROM threads WHERE id=?').get(autoTh.id);
  autoDb.close();
  check('A3', '/model auto 建线程 → 落库选择值 auto（逐 turn 独立路由，B3 行值路由实证），两读面回显 primary（显示面钳制，两面一致）',
    autoRow?.model === 'auto' && autoFaces.list === DEFAULT_FLASH && autoFaces.detail === DEFAULT_FLASH,
    `dbRow=${JSON.stringify(autoRow)} list=${autoFaces.list} detail=${autoFaces.detail}`);

  const aliasPro = await createWith('deepseek-v4-pro');
  const aliasFlash = await createWith('deepseek-flash');
  const aliasFaces = [await facesOf(aliasPro.id), await facesOf(aliasFlash.id)];
  check('A4', '壳别名 deepseek-v4-pro/deepseek-flash → 目录 pro/flash 目标（壳 parseClawCommand 面兼容）',
    aliasPro.model === DEFAULT_PRO && aliasFlash.model === DEFAULT_FLASH &&
    aliasFaces[0].detail === DEFAULT_PRO && aliasFaces[1].detail === DEFAULT_FLASH,
    `pro=${aliasPro.model}/${aliasFaces[0].detail} flash=${aliasFlash.model}/${aliasFaces[1].detail}`);

  const unknownTh = await createWith('glm-4.5');
  const unknownFaces = await facesOf(unknownTh.id);
  // 模拟存量遗留行（pre-pin 预设 id 直写库）
  const db = new Database(join(rt.dataDir, 'juscite.db'));
  db.prepare("UPDATE threads SET model='glm-4-air' WHERE id=?").run(unknownTh.id);
  db.close();
  const legacyFaces = await facesOf(unknownTh.id);
  check('A5', '未知预设 id glm-4.5 钳 primary + DB 遗留行 glm-4-air 两读面钳 primary（BH-15/FIX-15 口径内嵌）',
    unknownTh.model === DEFAULT_FLASH && unknownFaces.detail === DEFAULT_FLASH &&
    legacyFaces.list === DEFAULT_FLASH && legacyFaces.detail === DEFAULT_FLASH,
    `created=${unknownTh.model} detail=${unknownFaces.detail} legacyList=${legacyFaces.list} legacyDetail=${legacyFaces.detail}`);

  const noModelTh = await createWith(undefined);
  check('A5b', '无 model 的创建（壳缺省路径）→ primary 落库', noModelTh.model === DEFAULT_FLASH, `created=${noModelTh.model}`);

  const info = await req(rt, '/v1/runtime/info');
  const models = info.json.models ?? {};
  // 批8-03（2026-11-21）：config.model 判据对齐 A2（serve-entry，2dc103a
  // 2026-11-18）——mirror 必须永远 truthy（shell runtime-ensure warmup 对空
  // mirror 抛 config_mismatch 'did not report a model id'），未设 JUSCITE_MODEL
  // 时回落 providerModel=目录 primary。原「镜像不动（undefined）」判据固化于
  // A2 之前的 env 直通形状，探针过期改写；守卫语义升级为 mirror-wire 一致面。
  check('A6', 'runtime/info models 块回显目录（primary/pro/flash/entries 全条目）+ config.model 镜像 truthy=primary（A2 mirror-wire 一致面，批8-03 对齐）',
    models.primary === DEFAULT_FLASH && models.pro === DEFAULT_PRO && models.flash === DEFAULT_FLASH &&
    Array.isArray(models.entries) && models.entries.length === 2 &&
    models.entries.includes(DEFAULT_FLASH) && models.entries.includes(DEFAULT_PRO) &&
    info.json.model === models.primary,
    `models=${JSON.stringify(models)} configModel=${JSON.stringify(info.json.model)}`);

  const forked = await req(rt, `/v1/threads/${proTh.id}/fork`, { method: 'POST', body: {} });
  check('A7', 'fork pro 线程 → 响应 model=目录 pro 目标（threadDetail 目录面）',
    forked.status === 200 && forked.json.model === DEFAULT_PRO, `status=${forked.status} model=${forked.json.model}`);

  const resumed = await req(rt, `/v1/sessions/${proTh.id}/resume-thread`, { method: 'POST', body: {} });
  const resumedDetail = resumed.status === 200
    ? await req(rt, `/v1/threads/${resumed.json.thread_id}`)
    : null;
  check('A7b', 'resume pro 线程 → 新线程详情 model=目录 pro 目标（threadDetail 目录面）',
    resumed.status === 200 && resumedDetail?.json?.model === DEFAULT_PRO,
    `status=${resumed.status} model=${resumedDetail?.json?.model}`);
} catch (err) {
  check('A0', 'HTTP 面执行完整', false, String(err).slice(0, 300));
} finally {
  cleanupRt(rt);
}

// A8: 目录可配置（JUSCITE_MODEL_PRO 覆写为上游真实在服 id glm-5.2）
const rt8 = spawnRt({ port: PORT_A8, extraEnv: { JUSCITE_MODEL: '', JUSCITE_MODEL_PRO: 'glm-5.2' } });
try {
  const ready = await waitReady(rt8);
  if (!ready) throw new Error('runtime(pro override) not ready');
  const th = await req(rt8, '/v1/threads', { method: 'POST', body: { title: 'b7-override', model: 'pro' } });
  const info = await req(rt8, '/v1/runtime/info');
  const models = info.json.models ?? {};
  check('A8', 'JUSCITE_MODEL_PRO 覆写 → /model pro 目标随 env 变（glm-5.2，上游 2026-11-16 实测在服）',
    th.json.model === 'glm-5.2' && models.pro === 'glm-5.2' && models.entries.includes('glm-5.2'),
    `created=${th.json.model} info.pro=${models.pro} entries=${JSON.stringify(models.entries)}`);
} catch (err) {
  check('A8', 'JUSCITE_MODEL_PRO 覆写面执行完整', false, String(err).slice(0, 300));
} finally {
  cleanupRt(rt8);
}

// ===========================================================================
// B. delegate 通道（in-process 真装配 + 假内核 client）
// ===========================================================================
{
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
  const { mkdtempSync: mkd, rmSync: rm } = await import('node:fs');
  const dir = mkd(join(tmpdir(), 'juscite-b7-models-'));
  const store = openStore(dir);
  const bus = new EventBus(store);

  let handler = null;
  const prompts = []; // {sessionId, text, tools, files, model}
  const fakeClient = {
    ensurePump: async () => {},
    onEvent: (h) => { handler = h; return () => { handler = null; }; },
    sessionCreate: async () => 'ses_b7',
    sessionPromptAsync: async (sessionId, text, tools, files, model) => {
      prompts.push({ sessionId, text, tools, files, model });
    },
    sessionAbort: async () => {},
    toolIds: async () => ['bash', 'edit'],
    health: async () => ({ healthy: true }),
    providers: async () => ({}),
  };
  const pushEvent = (type, properties) => handler?.({ type, properties });
  /** settle one exchange: finish-bearing message.updated + session.idle */
  const settleExchange = async () => {
    pushEvent('message.updated', { properties: { info: { role: 'assistant', id: `m_${prompts.length}`, finish: 'stop', providerID: PROVIDER_ID, modelID: 'kernel-echo' } } });
    pushEvent('session.idle', { properties: { sessionID: 'ses_b7' } });
  };
  const sidecar = {
    ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
    getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
  };
  const waitCalls = async (n, ms = 4000) => {
    const t0 = Date.now();
    while (prompts.length < n && Date.now() - t0 < ms) await sleep(20);
    return prompts.length >= n;
  };

  const delegate = new OpenCodeDelegate(
    sidecar,
    fakeClient,
    { provider: { id: PROVIDER_ID, model: DEFAULT_FLASH }, modelCatalog: { primary: DEFAULT_FLASH, pro: DEFAULT_PRO, flash: DEFAULT_FLASH, entries: [DEFAULT_FLASH, DEFAULT_PRO] } },
    store,
  );
  const turns = new TurnManager(store, bus, delegate);

  // B1: model=pro → prompt_async body.model = {glm-coding-plan, glm-5.3}
  const th1 = store.createThread({ id: 'th_b7_pro', title: 't', status: 'idle', mode: 'agent' });
  const t1 = turns.startTurn(th1.id, { prompt: '你好', model: 'pro' });
  if (!(await waitCalls(1))) { check('B1', 'prompt 发出', false, `calls=${prompts.length}`); }
  else {
    await settleExchange();
    await sleep(120);
    check('B1', 'model=pro → prompt_async body.model={glm-coding-plan, glm-5.3}（sidecar 实收模型变更线材）',
      prompts[0]?.model?.providerID === PROVIDER_ID && prompts[0]?.model?.modelID === DEFAULT_PRO,
      `model=${JSON.stringify(prompts[0]?.model)}`);
  }

  // B2: auto 路由确定性（短 → flash；强复杂关键词+>800 字 → pro）
  const th2 = store.createThread({ id: 'th_b7_auto', title: 't', status: 'idle', mode: 'agent' });
  const t2 = turns.startTurn(th2.id, { prompt: '帮我看下这份合同风险', model: 'auto' });
  await waitCalls(2);
  await settleExchange();
  await sleep(120);
  const longPrompt = `本任务需要对整个项目的合同审查模块进行架构重构与重新实现。${'本案涉及多份跨省买卖合同及对应担保条款的效力认定与举证责任分配，需逐份核对签章、交货与付款链条。'.repeat(18)}`;
  const t3 = turns.startTurn(th2.id, { prompt: longPrompt, model: 'auto' });
  await waitCalls(3);
  await settleExchange();
  await sleep(120);
  check('B2', 'auto 路由：短 prompt → flash；强复杂长 prompt（重构+架构+>800字）→ pro（技术储备原型 heuristic 判据移植）',
    prompts[1]?.model?.modelID === DEFAULT_FLASH && prompts[2]?.model?.modelID === DEFAULT_PRO &&
    prompts[1]?.model?.providerID === PROVIDER_ID,
    `short=${JSON.stringify(prompts[1]?.model)} long=${JSON.stringify(prompts[2]?.model)} longLen=${[...longPrompt].length}`);

  // B3: 无 params.model → thread 行模型 ride；行值 auto → 按 prompt 路由
  const th3 = store.createThread({ id: 'th_b7_row', title: 't', status: 'idle', mode: 'agent', model: DEFAULT_PRO });
  turns.startTurn(th3.id, { prompt: '继续' });
  await waitCalls(4);
  await settleExchange();
  await sleep(120);
  const th4 = store.createThread({ id: 'th_b7_rowauto', title: 't', status: 'idle', mode: 'agent', model: 'auto' });
  turns.startTurn(th4.id, { prompt: '继续' });
  await waitCalls(5);
  await settleExchange();
  await sleep(120);
  check('B3', '无 params.model → thread 行模型 ride（glm-5.3）；行值 auto → 按 prompt 路由（短 → flash）',
    prompts[3]?.model?.modelID === DEFAULT_PRO && prompts[4]?.model?.modelID === DEFAULT_FLASH,
    `row=${JSON.stringify(prompts[3]?.model)} rowAuto=${JSON.stringify(prompts[4]?.model)}`);

  // B4: steer 交换重发同一 live.model
  const th5 = store.createThread({ id: 'th_b7_steer', title: 't', status: 'idle', mode: 'agent' });
  const t5 = turns.startTurn(th5.id, { prompt: '起草一份律师函', model: 'pro' });
  await waitCalls(6);
  turns.steerTurn(th5.id, t5.turnId, { text: '补充：按 defensive 强度加强' });
  pushEvent('session.idle', { properties: { sessionID: 'ses_b7' } });
  await waitCalls(7);
  await settleExchange();
  await sleep(120);
  check('B4', 'steer 交换重发同一 live.model（首发与补发均 {glm-coding-plan, glm-5.3}）',
    prompts[5]?.model?.modelID === DEFAULT_PRO && prompts[6]?.model?.modelID === DEFAULT_PRO,
    `initial=${JSON.stringify(prompts[5]?.model)} steer=${JSON.stringify(prompts[6]?.model)}`);

  // B5: pre-B7 wire——未接目录的 delegate prompt_async 无 model 参数
  const legacyStoreDir = mkd(join(tmpdir(), 'juscite-b7-legacy-'));
  const legacyStore = openStore(legacyStoreDir);
  const delegateLegacy = new OpenCodeDelegate(sidecar, fakeClient, {}, legacyStore);
  const turnsLegacy = new TurnManager(legacyStore, new EventBus(legacyStore), delegateLegacy);
  const th6 = legacyStore.createThread({ id: 'th_b7_legacy', title: 't', status: 'idle', mode: 'agent' });
  turnsLegacy.startTurn(th6.id, { prompt: 'x', model: 'pro' });
  await waitCalls(8);
  await settleExchange();
  await sleep(120);
  check('B5', 'pre-B7 delegate（无目录/无 provider）→ prompt_async 不带 model 参数（线材逐字节等价，内核默认模型）',
    prompts[7]?.model === undefined, `model=${JSON.stringify(prompts[7]?.model)}`);

  // B2b (B7-1/A3+K1 2026-11-16): the auto-route baseline is the USER's prompt,
  // not the augmented kernelPrompt. A short plain legal Q&A whose kernel prompt
  // gets inflated past 800 chars by an injection block carrying strong
  // engineering keywords must STAY flash (original baseline: agent-loop.js
  // :1888-1893 latestRequest = turn?.prompt; lifting it to pro is the exact
  // over-routing autoModelHeuristic's comment guards against, ~3x cost).
  {
    const storeDir2 = mkd(join(tmpdir(), 'juscite-b7-b2b-'));
    const store2 = openStore(storeDir2);
    const bus2 = new EventBus(store2);
    const prompts2 = [];
    let handler2 = null;
    const fakeClient2 = {
      ensurePump: async () => {},
      onEvent: (h) => { handler2 = h; return () => { handler2 = null; }; },
      sessionCreate: async () => 'ses_b7b2b',
      sessionPromptAsync: async (sessionId, text, tools, files, model) => { prompts2.push({ sessionId, text, tools, files, model }); },
      sessionAbort: async () => {},
      toolIds: async () => ['bash', 'edit'],
      health: async () => ({ healthy: true }),
      providers: async () => ({}),
    };
    const { EMPTY_RESOLUTION } = await imp('tools/skill-injection.js');
    // injection block: >800 chars AND strong keywords (implement/重构/架构设计)
    // - the exact shape the confirmed defect used to lift plain Q&A to pro
    const heavy = `Active Skill: code-helper (code-helper)\nPlease implement the refactoring of the whole architecture design. ${'本轮指令附带长上下文说明，用于撑过长度阈值。'.repeat(40)}`;
    const skills2 = {
      ready: async () => {},
      // trigger hit simulated on the plain prompt itself (real pattern face)
      resolveTurn: ({ prompt }) => String(prompt).includes('劳务合同')
        ? { ...EMPTY_RESOLUTION, activeSkillIds: ['code-helper'], instructions: [heavy], injectionText: heavy }
        : { ...EMPTY_RESOLUTION },
    };
    const delegate2 = new OpenCodeDelegate(
      sidecar,
      fakeClient2,
      { provider: { id: PROVIDER_ID, model: DEFAULT_FLASH }, modelCatalog: { primary: DEFAULT_FLASH, pro: DEFAULT_PRO, flash: DEFAULT_FLASH, entries: [DEFAULT_FLASH, DEFAULT_PRO] }, skills: skills2 },
      store2,
    );
    const turns2 = new TurnManager(store2, bus2, delegate2);
    const thB = store2.createThread({ id: 'th_b7_b2b', title: 't', status: 'idle', mode: 'agent' });
    turns2.startTurn(thB.id, { prompt: '这份劳务合同有没有风险', model: 'auto' });
    const t0b = Date.now();
    while (prompts2.length < 1 && Date.now() - t0b < 4000) await sleep(20);
    handler2?.({ type: 'message.updated', properties: { info: { role: 'assistant', id: 'm_b2b', finish: 'stop', providerID: PROVIDER_ID, modelID: 'kernel-echo' } } });
    handler2?.({ type: 'session.idle', properties: { sessionID: 'ses_b7b2b' } });
    await sleep(150);
    const sent = prompts2[0]?.text ?? '';
    check('B2b', 'auto 基准=用户原文（B7-1 修复）：短普通咨询的内核 prompt 被注入块抬到 >800 字且含强关键词，路由仍 flash（不抬 pro）',
      prompts2[0]?.model?.modelID === DEFAULT_FLASH
        && [...sent].length > 800
        && sent.includes('implement') && sent.includes('Active Skill:')
        && sent.startsWith('这份劳务合同有没有风险'),
      `model=${JSON.stringify(prompts2[0]?.model)} sentLen=${[...sent].length} hasHeavy=${sent.includes('implement')}`);
    try { rm(storeDir2, { recursive: true, force: true }); } catch { /* disposable */ }
  }

  // 收敛断言：全部业务 turn 终态 completed（假内核事件链健康）
  const statuses = [
    ...['th_b7_pro', 'th_b7_auto', 'th_b7_row', 'th_b7_rowauto', 'th_b7_steer'].map((id) => store.listTurnsOfThread(id)),
    legacyStore.listTurnsOfThread('th_b7_legacy'),
  ].flat().map((t) => t.status);
  check('B6', '全部 turn 经假内核事件链收敛 completed（B 组无悬挂）',
    statuses.length >= 7 && statuses.every((v) => v === 'completed'),
    `statuses=${statuses.join(',')}`);

  for (const d of [dir, legacyStoreDir]) {
    try { rm(d, { recursive: true, force: true }); } catch { /* disposable */ }
  }
}

// ===========================================================================
// C. 真内核上游列表（零配额：/v1/runtime/models 的 kernelWarm 仅热身本地
//    sidecar——本地启动无模型调用，prompt 永不发出）
// ===========================================================================
const rtC = spawnRt({ port: PORT_C, dataDir: mkdtempSync(join(tmpdir(), 'juscite-b7-real-')), extraEnv: { JUSCITE_DELEGATE: '', JUSCITE_MODEL: '' } });
try {
  const ready = await waitReady(rtC, 15000);
  if (!ready) throw new Error(`real runtime not ready; stderr=${rtC.stderr.slice(-300)}`);

  // kernelWarm 确保本地 sidecar 就绪（首次 GET 可能等真内核启动数秒，req 自带
  // 20s 超时；热身失败 → 具名 lastError + 空 providers，绝不伪造列表）
  const r = await req(rtC, '/v1/runtime/models');
  if (r.status !== 200) throw new Error(`/v1/runtime/models ${r.status}: ${r.text.slice(0, 200)}`);
  const models = r.json;
  if (models?.source !== 'kernel' || (models.providers ?? []).length === 0) {
    throw new Error(`live provider face unavailable: ${JSON.stringify(models).slice(0, 300)}`);
  }
  const provider = (models.providers ?? []).find((p) => p.id === PROVIDER_ID);
  check('C1', '真内核上游列表（/config/providers 实时读）：glm-coding-plan 条目 models ⊇ {glm-5.3-flash, glm-5.3}（providers 多条目被内核如实接受）',
    Boolean(provider) && provider.models.includes(DEFAULT_FLASH) && provider.models.includes(DEFAULT_PRO),
    `provider=${JSON.stringify(provider)} source=${models.source}`);
  check('C1b', '/v1/runtime/models 目录面回显（servedModel/primary/pro/flash/entries 与内核同进程真值）',
    models.servedModel === DEFAULT_FLASH && models.catalog?.primary === DEFAULT_FLASH &&
    models.catalog?.pro === DEFAULT_PRO && Array.isArray(models.catalog?.entries) && models.catalog.entries.length === 2,
    `catalog=${JSON.stringify(models.catalog)} served=${models.servedModel}`);

  const cfgPath = join(rtC.dataDir, 'opencode', 'opencode.json');
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
  const cfgModels = Object.keys(cfg.provider?.[PROVIDER_ID]?.models ?? {});
  check('C2', '落盘 opencode.json provider.models 多条目 = 目录全条目 + config.model = 主模型（内核默认）',
    cfgModels.length === 2 && cfgModels.includes(DEFAULT_FLASH) && cfgModels.includes(DEFAULT_PRO) &&
    cfg.model === `${PROVIDER_ID}/${DEFAULT_FLASH}`,
    `models=${JSON.stringify(cfgModels)} model=${cfg.model}`);
} catch (err) {
  check('C0', '真内核上游面执行完整（runtime/.env 凭据必需）', false, String(err).slice(0, 400));
} finally {
  cleanupRt(rtC);
  try { rmSync(rtC.dataDir, { recursive: true, force: true }); } catch { /* disposable */ }
}

process.exit(finish('probe-b7-models'));
