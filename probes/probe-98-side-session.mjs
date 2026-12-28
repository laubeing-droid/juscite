#!/usr/bin/env node
/**
 * probe-98-side-session — #98 票面验收：侧边会话（zcode 式并排第二会话，
 * 内核复用，壳原生）。
 *
 * 票面 DoD：
 *   ①主会话进行中拉出侧会话→独立发问→主线上下文零污染；
 *   ②「带上主会话上下文」开关 on→侧会话承接主会话内容（fork 面，kernel session
 *     fork+历史克隆）；off（默认）→空白独立（结构隔离：无血缘无克隆无主会话锚）；
 *   ③转正后侧会话升入 A05 会话列表（relation='primary'+剥「· side」尾标）可继续；
 *   ④I-1 不动（权威面=probe-host-route-table；本探针钉 PATCH /v1/threads/:id
 *     路由条数零增长——relation 只扩既有 PATCH body，零新路由）。
 *
 * 被测面：
 *   W 静态接线（HEAD 源码读；壳 renderer 行为面=vitest chat-store-side-actions
 *     13 用例+thread-sidebar-visibility 10 用例，门禁五件套两端 tsc 兜编译）：
 *     - 壳 store 双路 spawn（默认空白=createThread+PATCH relation:'side'；开关=
 *       forkThread relation:'side'）+setSideCarryContext 动作+spawn/开草稿后归位 false；
 *     - 面板 data-98-side-panel/data-98-carry-context-toggle 锚+aria-pressed+
 *       inherited 条件渲染（快照行只属于 fork 路；空白路显式「独立会话」文案）；
 *     - i18n zh「带上主会话上下文」逐字+独立会话文案两键+en 对应键；
 *     - A05 侧栏过滤 relation==='side' 不进主列表（thread-sidebar-visibility）；
 *     - 转正体=单次 PATCH {relation:'primary', title:stripSideTitleSuffix(·side 剥尾)}；
 *     - /btw 显式 carryContext:true（既有 fork 语义保持，不碰面板开关）；
 *     - runtime PATCH /v1/threads/:id relation 闭集校验+store UPDATE 带 relation 列+
 *       PATCH 路由条数仍恰 1（I-1 零增长）。
 *   P 全链行为（HEAD runtime 临时 tsc 构建 spawn，stub delegate，零模型额度）：
 *     - 主会话建单+发问（主会话内容锚）→完成态（DoD①「主会话进行中」语境）；
 *     - 默认空白独立侧会话：POST threads+PATCH side → relation=side+turns=0+
 *       无血缘字段 → 独立发问完成 → 主线程 turns/items 逐位不变（DoD① 零污染）+
 *       侧会话历史零主会话内容锚（DoD② off 面隔离断言）；
 *     - 开关路：POST fork {relation:'side'} → 血缘字段+主会话内容锚进克隆历史
 *       （DoD② on 面承接断言）+与空白路互斥（两路分离）；
 *     - 负向：PATCH {relation:'bogus'} → 400 validation_error（闭集 fail-closed）；
 *     - 转正：PATCH {relation:'primary', title 剥尾} → 200+回读（DoD③）+
 *       GET /v1/threads 列表面含转正件（relation=primary）与开关路件（relation=side）；
 *     - 转正件可继续：再发回合完成（DoD③「可继续」）。
 *   R 重启持久：P 段落库的 side 态与转正态同 dataDir 重 spawn 后保持（SQLite
 *     真源，不漂移不静默降级）。
 *
 * 口径：HEAD 临时 tsc 构建（零 dist 依赖）、stub delegate 零模型额度；断言绑定
 * 退出码（rig.mjs makeChecks）。
 * 运行：node probes/probe-98-side-session.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecks, runtimeNode, waitReady, cleanupRt, sleep } from './rig.mjs';

const { check, finish } = makeChecks();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const SHELL = join(REPO_ROOT, 'shell-source');
const RT_TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');
const PORT = 18998;
const TOKEN = 'probe-token-98';

const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

// ---------------------------------------------------------------------------
// 1) HEAD runtime 临时 tsc 构建（PATCH relation 面=本票 runtime 改动，必须真构建）
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD runtime ==');
const RT_BUILD = join(RT, `.probe-build-98-rt-${process.pid}`);
{
  const r = existsSync(RT_TSC)
    ? spawnSync(process.execPath, [RT_TSC, '-p', join(RT, 'tsconfig.json'), '--outDir', RT_BUILD], { cwd: RT, encoding: 'utf8', timeout: 300000 })
    : { status: 1, stderr: 'runtime tsc missing' };
  if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', r.status === 0, String(r.stderr || '').slice(0, 400))) {
    try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch {}
    process.exit(finish('probe-98-side-session'));
  }
}
process.on('exit', () => {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch {}
});

// ---------------------------------------------------------------------------
// 2) W 静态接线（源码读；编译兜底=门禁五件套两端 tsc）
// ---------------------------------------------------------------------------
console.log('== 2) W static wiring ==');
{
  const sideActionsSrc = read(join(SHELL, 'src', 'renderer', 'src', 'store', 'chat-store-side-actions.ts'));
  const typesSrc = read(join(SHELL, 'src', 'renderer', 'src', 'store', 'chat-store-types.ts'));

  check('W1-store-blank-path', '默认空白独立路：createThread+PATCH relation:\'side\'（零主会话内容，inherited:carryContext）',
    /provider\.createThread\(\{ title(?:, sideParentId: parentId)? \}\)/.test(sideActionsSrc) &&
    sideActionsSrc.includes("JSON.stringify({ relation: 'side' })") &&
    sideActionsSrc.includes('inherited: carryContext'),
    `createThread=${/provider\.createThread\(\{ title/.test(sideActionsSrc)} patch=${sideActionsSrc.includes("JSON.stringify({ relation: 'side' })")}`);

  check('W2-store-fork-path', '开关路：forkThread(parentId, { relation: \'side\', title })（kernel session fork+历史克隆=带上下文）+开关读面板态',
    sideActionsSrc.includes("provider.forkThread!(parentId, { relation: 'side', title })") &&
    sideActionsSrc.includes('options?.carryContext ?? state.sidePanel.carryContext === true'),
    `fork=${sideActionsSrc.includes("provider.forkThread!(parentId, { relation: 'side', title })")}`);

  check('W3-store-toggle-reset', '开关动作+归位默认空白：setSideCarryContext+spawn 后 carryContext:false+开草稿归位（业主边界①「默认」）',
    sideActionsSrc.includes('setSideCarryContext: (on)') &&
    /activeSideId: forked\.id,\s*carryContext: false\s*\}\)/.test(sideActionsSrc) &&
    sideActionsSrc.includes('{ open: true, activeSideId: null, carryContext: false }'),
    `set=${sideActionsSrc.includes('setSideCarryContext: (on)')} reset=${/activeSideId: forked\.id,\s*carryContext: false\s*\}\)/.test(sideActionsSrc)} draft=${sideActionsSrc.includes('{ open: true, activeSideId: null, carryContext: false }')}`);

  check('W4-store-promote', '转正体：单次 PATCH {relation:\'primary\', title:stripSideTitleSuffix}（剥「· side」尾标）',
    sideActionsSrc.includes("JSON.stringify({ relation: 'primary', title: stripSideTitleSuffix(side.title) })") &&
    /export function stripSideTitleSuffix/.test(sideActionsSrc) &&
    sideActionsSrc.includes("replace(/\\s*·\\s*side$/i, '')"),
    `promote=${sideActionsSrc.includes("JSON.stringify({ relation: 'primary', title: stripSideTitleSuffix(side.title) })")}`);

  check('W5-types-schema', '消息/会话 schema 零扩展边界：SideConversation 仅加 inherited 布尔标记+SidePanelState 加 carryContext（无新消息类型）',
    typesSrc.includes('inherited: boolean') && typesSrc.includes('carryContext: boolean'),
    'types 落点=面板状态面，消息结构零变化');

  const panelSrc = read(join(SHELL, 'src', 'renderer', 'src', 'components', 'chat', 'SideConversationPanel.tsx'));
  check('W6-panel-anchors', '面板探针锚：data-98-side-panel+data-98-carry-context-toggle+aria-pressed+开关写 setSideCarryContext',
    panelSrc.includes('data-98-side-panel') && panelSrc.includes('data-98-carry-context-toggle') &&
    panelSrc.includes('aria-pressed={sideData.panel.carryContext}') &&
    panelSrc.includes('setSideCarryContext(!sideData.panel.carryContext)'),
    `panel=${panelSrc.includes('data-98-side-panel')} toggle=${panelSrc.includes('data-98-carry-context-toggle')}`);

  check('W7-panel-inherited-conditional', 'inherited 条件渲染：上下文快照行只属于 fork 路（activeSide.inherited），空白路显式 sidePanelIndependent',
    panelSrc.includes('activeSide.inherited ?') && panelSrc.includes("t('sidePanelIndependent')"),
    `cond=${panelSrc.includes('activeSide.inherited ?')} indep=${panelSrc.includes("t('sidePanelIndependent')")}`);

  const zhLoc = read(join(SHELL, 'src', 'renderer', 'src', 'locales', 'zh', 'common.json'));
  const enLoc = read(join(SHELL, 'src', 'renderer', 'src', 'locales', 'en', 'common.json'));
  check('W8-i18n-copy', 'i18n zh/en：zh「带上主会话上下文」逐字+独立会话文案+en 两键',
    zhLoc.includes('sidePanelCarryContext') && zhLoc.includes('带上主会话上下文') &&
    zhLoc.includes('sidePanelIndependent') && zhLoc.includes('独立会话，未带主会话上下文') &&
    enLoc.includes('sidePanelCarryContext') && enLoc.includes('Carry main session context') &&
    enLoc.includes('sidePanelIndependent'),
    `zh=${zhLoc.includes('带上主会话上下文')} en=${enLoc.includes('Carry main session context')}`);

  const visibilitySrc = read(join(SHELL, 'src', 'renderer', 'src', 'lib', 'thread-sidebar-visibility.ts'));
  check('W9-a05-filter', 'A05 隔离：侧栏过滤 relation===\'side\' 不进主列表（与标题类隐藏分账，转正 primary 后放行）',
    visibilitySrc.includes("thread.relation === 'side'") && visibilitySrc.includes('!sideIds.has(thread.id)'),
    `filter=${visibilitySrc.includes("thread.relation === 'side'")}`);

  const workbenchSrc = read(join(SHELL, 'src', 'renderer', 'src', 'components', 'Workbench.tsx'));
  const stageViewsSrc = read(join(SHELL, 'src', 'renderer', 'src', 'components', 'workbench-stage-views.tsx'));
  check('W10-btw-kept', '/btw 既有语义保持：显式 {carryContext:true}（不碰面板开关，零回归面）',
    /spawnSideConversation\(\w+, \{ carryContext: true \}\)/.test(workbenchSrc + '\n' + stageViewsSrc),
    `btw=${/spawnSideConversation\(\w+, \{ carryContext: true \}\)/.test(workbenchSrc + '\n' + stageViewsSrc)}`);

  const httpSrc = read(join(RT, 'src', 'server', 'http-server.ts'));
  const patchCount = (httpSrc.match(/router\.patch\('\/v1\/threads\/:id'/g) ?? []).length;
  check('W11-i1-patch-single', 'I-1 零增长：PATCH /v1/threads/:id 路由注册仍恰 1 条（relation 只扩既有 body；权威面=probe-host-route-table）',
    patchCount === 1 && httpSrc.includes("THREAD_RELATIONS_PATCH = ['primary', 'fork', 'side']") &&
    httpSrc.includes('invalid thread relation'),
    `patchRoutes=${patchCount}`);

  const dbSrc = read(join(RT, 'src', 'store', 'db.ts'));
  check('W12-db-relation-column', '持久面：store.updateThread UPDATE 带 relation=@relation 列（真源=threads.relation，SQLite）',
    dbSrc.includes('relation=@relation') && dbSrc.includes("'case_id' | 'relation'"),
    `update=${dbSrc.includes('relation=@relation')}`);
}

// ---------------------------------------------------------------------------
// 3) P 全链行为（HEAD 构建 spawn，stub delegate）
// ---------------------------------------------------------------------------
console.log('== 3) P full chain (stub delegate) ==');
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-98-rt-'));
const spawnRt98 = () => {
  const child = spawn(runtimeNode(), [join(RT_BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', String(PORT), '--data-dir', dataDir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: TOKEN, JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const handle = { child, dataDir, base: `http://127.0.0.1:${PORT}`, token: TOKEN, stdout: '', stderr: '', readyLine: null, dead: false };
  child.stdout.on('data', (d) => {
    handle.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) handle.readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (handle.stderr += String(d)));
  child.on('exit', () => (handle.dead = true));
  return handle;
};

const req = async (path, { method = 'GET', body } = {}) => {
  const headers = { accept: 'application/json', authorization: `Bearer ${TOKEN}` };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, {
    method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep text */ }
  return { status: res.status, text, json };
};

const waitTurnDone = async (tid, turnId, ms = 20000) => {
  const t0 = Date.now();
  for (;;) {
    const r = await req(`/v1/threads/${tid}/turns/${turnId}`);
    if (r.json?.status && r.json.status !== 'running' && r.json.status !== 'queued') return r.json.status;
    if (Date.now() - t0 > ms) return `timeout:${r.json?.status}`;
    await sleep(150);
  }
};

const itemsOfThread = (detail) => (detail.json?.turns ?? []).flatMap((t) => t.items ?? []);

const MAIN_ANCHOR = '案号（2026）沪01民初98号 · 旁支探针主会话内容锚';
const SIDE_Q = '独立发问：这个侧会话和主会话互不污染吗？';

// P 段产物（R 段重启后回读用）
let mainId = null;
let blankId = null;
let forkId = null;

let rt = spawnRt98();
try {
  const ready = await waitReady(rt, 90000);
  if (!check('P1-runtime-ready', 'HEAD runtime 起服就绪（JUSCITE_READY，stub delegate）', Boolean(ready), rt.stderr.slice(-200))) {
    cleanupRt(rt);
    process.exit(finish('probe-98-side-session'));
  }

  // 主会话：建单+发问（主会话内容锚）
  const main = await req('/v1/threads', { method: 'POST', body: { title: '主会话锚' } });
  mainId = main.json?.id ?? null;
  check('P2-main-created', '主会话建单 200', main.status === 200 && typeof mainId === 'string', `${main.status} ${main.text.slice(0, 120)}`);
  const mainTurn = await req(`/v1/threads/${mainId}/turns`, { method: 'POST', body: { prompt: MAIN_ANCHOR } });
  const mainDone = await waitTurnDone(mainId, mainTurn.json?.turnId);
  check('P3-main-turn-done', '主会话发问完成（stub 回合；主会话内容=MAIN_ANCHOR）', mainDone === 'completed', String(mainDone));

  const mainDetail = await req(`/v1/threads/${mainId}`);
  const mainTurnIds = JSON.stringify((mainDetail.json?.turns ?? []).map((t) => t.id));
  const mainItemIds = JSON.stringify(itemsOfThread(mainDetail).map((i) => i.id));

  // DoD①/②off 面：默认空白独立侧会话（POST 建单+PATCH relation:'side'=壳 spawn 空白路逐位同款）
  const blank = await req('/v1/threads', { method: 'POST', body: { title: '主会话锚 · side' } });
  blankId = blank.json?.id ?? null;
  const blankPatch = await req(`/v1/threads/${blankId}`, { method: 'PATCH', body: { relation: 'side' } });
  check('P4-blank-side-marker', '空白侧会话 PATCH relation:\'side\' → 200（转正前不进 A05 列表的标记面）',
    blank.status === 200 && blankPatch.status === 200 && blankPatch.json?.relation === 'side',
    `${blank.status}/${blankPatch.status} relation=${blankPatch.json?.relation}`);
  const blankDetail0 = await req(`/v1/threads/${blankId}`);
  check('P5-blank-isolation', '空白独立（DoD② off 面）：turns=0+无血缘字段（parentThreadId/forkedFromThreadId 均缺）+历史零主会话内容锚',
    blankDetail0.json?.turns?.length === 0 &&
    blankDetail0.json?.parentThreadId === undefined && blankDetail0.json?.forkedFromThreadId === undefined &&
    !JSON.stringify(blankDetail0.json ?? {}).includes('旁支探针主会话内容锚'),
    `turns=${blankDetail0.json?.turns?.length} parent=${blankDetail0.json?.parentThreadId}`);

  // 独立发问（DoD①）：侧会话自己跑一回合
  const sideTurn = await req(`/v1/threads/${blankId}/turns`, { method: 'POST', body: { prompt: SIDE_Q } });
  const sideDone = await waitTurnDone(blankId, sideTurn.json?.turnId);
  const blankDetail = await req(`/v1/threads/${blankId}`);
  const blankText = JSON.stringify(blankDetail.json ?? {});
  check('P6-side-turn-done', '侧会话独立发问完成（turns=1，含独立发问锚）',
    sideDone === 'completed' && blankDetail.json?.turns?.length === 1 && blankText.includes('独立发问'),
    `turn=${sideDone} turns=${blankDetail.json?.turns?.length}`);

  const mainAfter = await req(`/v1/threads/${mainId}`);
  check('P7-main-zero-pollution', 'DoD① 主线上下文零污染：主线程 turns/items 逐位不变（id 序列全等，无侧会话内容）',
    JSON.stringify((mainAfter.json?.turns ?? []).map((t) => t.id)) === mainTurnIds &&
    JSON.stringify(itemsOfThread(mainAfter).map((i) => i.id)) === mainItemIds &&
    !JSON.stringify(mainAfter.json ?? {}).includes('独立发问'),
    `turns=${mainAfter.json?.turns?.length} items=${itemsOfThread(mainAfter).length}`);

  // DoD② on 面：开关路=fork（壳 forkThread relation:'side' 同款）
  const fork = await req(`/v1/threads/${mainId}/fork`, { method: 'POST', body: { relation: 'side', title: '主会话锚 · side' } });
  forkId = fork.json?.id ?? null;
  const forkText = JSON.stringify(fork.json ?? {});
  check('P8-carry-lineage', 'DoD② on 面血缘：relation=side+forkedFromThreadId/parentThreadId=主会话',
    fork.status === 200 && fork.json?.relation === 'side' && fork.json?.forkedFromThreadId === mainId && fork.json?.parentThreadId === mainId,
    `relation=${fork.json?.relation} from=${fork.json?.forkedFromThreadId}`);
  check('P9-carry-context', 'DoD② on 面承接：主会话内容锚进侧会话克隆历史（fork 响应 turns[] 同源；stub 档=API 克隆层承接面）',
    forkText.includes('旁支探针主会话内容锚') && Array.isArray(fork.json?.turns) && fork.json.turns.length >= 1,
    `turns=${fork.json?.turns?.length}`);
  check('P10-carry-blank-disjoint', 'DoD② 两路分离：开关路有主会话锚，空白路无主会话锚（on/off 互斥成立）',
    forkText.includes('旁支探针主会话内容锚') && !blankText.includes('旁支探针主会话内容锚'),
    'fork 克隆含锚 / blank 零锚');

  // 负向：relation 闭集 fail-closed
  const badRel = await req(`/v1/threads/${blankId}`, { method: 'PATCH', body: { relation: 'bogus' } });
  check('P11-relation-closed-set', '负向：PATCH {relation:\'bogus\'} → 400 validation_error（闭集校验，不静默吞）',
    badRel.status === 400 && badRel.json?.code === 'validation_error',
    `${badRel.status} ${JSON.stringify(badRel.json).slice(0, 120)}`);

  // DoD③ 转正：relation='primary'+剥「· side」尾标（壳 promote 单次 PATCH 同款）
  const promote = await req(`/v1/threads/${blankId}`, { method: 'PATCH', body: { relation: 'primary', title: '主会话锚' } });
  check('P12-promote', 'DoD③ 转正：PATCH {relation:\'primary\', title 剥尾} → 200+回读 relation=primary',
    promote.status === 200 && promote.json?.relation === 'primary' && promote.json?.title === '主会话锚',
    `${promote.status} relation=${promote.json?.relation} title=${promote.json?.title}`);
  const list = await req('/v1/threads');
  const listBlank = (list.json?.threads ?? []).find((t) => t.id === blankId);
  const listFork = (list.json?.threads ?? []).find((t) => t.id === forkId);
  check('P13-a05-list-face', 'DoD③ 列表面：转正件在 GET /v1/threads 列表（relation=primary，A05 可收）；开关路件 relation=side（壳侧过滤=W9+vitest）',
    list.status === 200 && listBlank?.relation === 'primary' && listFork?.relation === 'side',
    `blank=${listBlank?.relation} fork=${listFork?.relation}`);

  // 转正件可继续（DoD③）：再发一回合成功
  const contTurn = await req(`/v1/threads/${blankId}/turns`, { method: 'POST', body: { prompt: '转正后继续发问' } });
  const contDone = await waitTurnDone(blankId, contTurn.json?.turnId);
  check('P14-promoted-continues', 'DoD③ 转正件可继续：转正后再发回合完成（A05 既有链不断）',
    contDone === 'completed', String(contDone));

  // ---------------------------------------------------------------------------
  // 4) R 重启持久（P 段落库的 side 态与转正态同 dataDir 保持）
  // ---------------------------------------------------------------------------
  console.log('== 4) R restart persistence ==');
  // 只 kill 不清 dataDir（持久面断言要用同一 dataDir）；最终清理在 finally
  rt.child.kill('SIGKILL');
  await sleep(600);
  rt = spawnRt98();
  const ready2 = await waitReady(rt, 90000);
  if (check('R1-restart-ready', '同 dataDir 重 spawn 就绪', Boolean(ready2), rt.stderr.slice(-160))) {
    const gBlank = await req(`/v1/threads/${blankId}`);
    const gFork = await req(`/v1/threads/${forkId}`);
    check('R2-promoted-persisted', '重启持久：转正态保持 relation=primary+剥尾标题（不回漂成 side）',
      gBlank.status === 200 && gBlank.json?.relation === 'primary' && gBlank.json?.title === '主会话锚',
      `relation=${gBlank.json?.relation} title=${gBlank.json?.title}`);
    check('R3-side-persisted', '重启持久：开关路侧会话保持 relation=side（不漂成 primary 泄漏进 A05 列表）',
      gFork.status === 200 && gFork.json?.relation === 'side', `relation=${gFork.json?.relation}`);
  }
} finally {
  cleanupRt(rt);
}

process.exit(finish('probe-98-side-session'));
