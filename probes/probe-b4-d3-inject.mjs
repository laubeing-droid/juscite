#!/usr/bin/env node
/**
 * probe-b4-d3-inject - D3 技能注入固化守卫（2026-11-16，ROADMAP B4）。
 *
 * 验收底册：.tmp-bughunt/audit/named-caliber-2.md §4 D2『全量目标深度』③-7
 * （diagnostics.lastInjection 回显）+ named-caliber-1.md §B1 逐工具形状表
 * （skill 组）+ ROADMAP.md:22/51 B4 行（SkillManifest
 * triggers/allowedTools/priority、活动上限 3、注入预算 24KB、93 技能全链路）。
 *
 * 守卫面：
 *   A. 触发匹配语义（进程内 face，合成树）：explicit > command（前缀）>
 *      pattern > fileType，priority 计入每档分值并决定排序；native 技能只靠
 *      manifest 触发器激活；supplemental（用户根安装）只认显式点名（原版
 *      autoActivateUserSkills=false 默认闭位）；foreignLawOnly 技能静默除非
 *      prompt 提及外国法/显式点名；legacy（无 manifest）无触发器即零自动激活。
 *   B. 激活上限 3 + 注入预算 24KB（超预算按优先级截断并标注）：第 4/5 名
 *      记 skipped(reason='active-limit')、超预算技能记 skipped(reason='budget')，
 *      标注块随注入文本走（点名被截技能并指引 load_skill 找回）；
 *      allowedToolNames=注入并集、blockedToolNames=目录级差集（诊断面）。
 *   C. 注入生效可观测（事件通道）：delegate 注入轮 kernelPrompt 追加
 *      "Active Skill:" 指令块（与 load_skill 同源文本），pipeline_stage
 *      'input_remembered' 事件携带完整 resolution（activeSkillIds/
 *      activations/injectedBytes/budgetBytes/skippedSkills/instructions）；
 *      无命中轮零注入零事件（前 D3 轮 byte 级不变）；echo seed 守卫在注入轮
 *      仍成立（内核回显注入后 prompt 不漏成助手气泡）；注入不改内核工具面。
 *   D. 93 技能全链路（spawned opencode runtime + 假内核 + 真实
 *      resources/skills 树）：'/adminvalue' 命中 administrative-value-judgment
 *      （command:/adminvalue, score≥900），/v1/runtime/tools 的 skills 诊断块
 *      （原版 toolDiagnostics().skills）回显 lastActivations + lastInjection
 *      {activeSkillIds, injectedBytes, budgetBytes=24000, blockedToolNames}，
 *      SSE 重放可断言注入内容。
 *   E. 与 load_skill 工具链协同（跨进程 MCP 子进程）：被预算截断的技能按
 *      标注点名经 load_skill 找回（found + 同一 "Active Skill:" 身份行）；
 *      注入指令与 load_skill 输出除 Activation 行外逐字节同源。
 *   F. 关面（JUSCITE_SKILLS=off）：resolveTurn 诚实空解（原版 emptyResolution
 *      语义），恢复后重新生效。
 *
 * 运行：node probes/probe-b4-d3-inject.mjs（端口冲突等 3 秒重试一次）
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, sleep, spawnRt, waitReady, cleanupRt, seedFakeKernel, collectSse, REPO_ROOT } from './rig.mjs';

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
const MCP_ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'tools', 'mcp-server.js');
const REAL_SKILL_ROOT = join(REPO_ROOT, 'packaging', 'out', 'app-dir', 'resources', 'skills');
const TMP = mkdtempSync(join(tmpdir(), 'juscite-b4-d3-probe-'));
const FIXTURE_ROOT = join(TMP, 'fixture-skills');
const USER_ROOT = join(TMP, 'user-skills');

// The probe process pins the FIXTURE roots so the in-process faces (A/B/E)
// and the spawned MCP child (E) share one config resolution; the spawned
// runtime that must see the REAL tree overrides these back to empty
// (defaultSkillConfig falls through to the packaged resources/skills tree).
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
  process.exit(finish('probe-b4-d3-inject'));
}

// ===========================================================================
// fixture tree: trigger classes / priority ladder / budget pair / foreign /
// supplemental (user root) / legacy (no manifest)
// ===========================================================================
mkdirSync(FIXTURE_ROOT, { recursive: true });
mkdirSync(USER_ROOT, { recursive: true });

function writeSkill(root, folder, manifest, body) {
  const dir = join(root, folder);
  mkdirSync(dir, { recursive: true });
  if (manifest !== undefined) writeFileSync(join(dir, 'skill.json'), JSON.stringify(manifest, null, 2), 'utf8');
  writeFileSync(join(dir, 'SKILL.md'), body, 'utf8');
  return dir;
}

// command ladder: ONE command prefix, FIVE priorities -> top-3 inject, 2 cut
for (const [folder, name, priority] of [
  ['cmd_a', 'cmd-a', 5],
  ['cmd_b', 'cmd-b', 4],
  ['cmd_c', 'cmd-c', 3],
  ['cmd_d', 'cmd-d', 2],
  ['cmd_e', 'cmd-e', 1],
]) {
  writeSkill(
    FIXTURE_ROOT,
    folder,
    { name, description: `${name} 命令触发用例`, entry: 'SKILL.md', triggers: { commands: ['/cmdd3'] }, allowedTools: name === 'cmd-a' ? ['read', 'write'] : [], priority },
    `# ${name}\n\n命令触发技能正文。\n`,
  );
}
// explicit-mention skill (no triggers at all)
writeSkill(FIXTURE_ROOT, 'explicit_one', { name: 'alpha-explicit', description: '显式点名用例', entry: 'SKILL.md', priority: 9 }, '# Alpha\n\n显式点名技能正文。\n');
// pattern skill
writeSkill(FIXTURE_ROOT, 'pattern_beta', { name: 'beta-pattern', description: 'pattern 触发用例', entry: 'SKILL.md', triggers: { promptPatterns: ['beta 用例'] }, priority: 3 }, '# Beta\n\npattern 触发技能正文。\n');
// fileType skill
writeSkill(FIXTURE_ROOT, 'file_docx', { name: 'docx-handler', description: '文件类型触发用例', entry: 'SKILL.md', triggers: { fileTypes: ['.docx'] }, allowedTools: ['read'], priority: 2 }, '# Docx\n\nfileType 触发技能正文。\n');
// foreign-law-only skill: >200 English letters + foreign-law terms + a pattern
// that only matches when the prompt names foreign law
writeSkill(
  FIXTURE_ROOT,
  'foreign_d3',
  {
    name: 'foreign-d3',
    description: 'foreign law research helper (English-only skill, dormant unless foreign law is requested)',
    entry: 'SKILL.md',
    triggers: { promptPatterns: ['foreign law|international law'] },
    priority: 1,
  },
  `# Foreign Law\n\n${'This skill covers foreign law research workflows for cross-border matters under international law and treaties. '.repeat(6)}`,
);
// budget pair: one command, two heavy descriptions (~15KB CJK each)
const FILLER_15K = '长'.repeat(5000); // 15000 utf8 bytes
writeSkill(FIXTURE_ROOT, 'big_first', { name: 'big-first', description: FILLER_15K, entry: 'SKILL.md', triggers: { commands: ['/bigd3'] }, allowedTools: ['bash', 'read'], priority: 4 }, '# Big first\n\n大描述技能一。\n');
writeSkill(FIXTURE_ROOT, 'big_second', { name: 'big-second', description: FILLER_15K, entry: 'SKILL.md', triggers: { commands: ['/bigd3'] }, priority: 3 }, '# Big second\n\n大描述技能二。\n');
// legacy skill: SKILL.md + frontmatter only (no triggers -> zero auto-activation)
writeSkill(FIXTURE_ROOT, 'legacy_note', undefined, '---\nid: legacy-note\nname: 遗产技能\ndescription: 无 manifest 触发器用例\n---\n\n# Legacy\n\n遗产技能正文。\n');
// supplemental skill in the USER root (explicit-name only door)
writeSkill(USER_ROOT, 'sup_d3', { name: 'sup-d3', description: '合同审查专用补充技能', entry: 'SKILL.md', priority: 1 }, '# Sup\n\n用户根补充技能正文。\n');

const isTriple = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string');

// ===========================================================================
// A. in-process resolver semantics (fixture tree)
// ===========================================================================
const inj = await imp('tools/skill-injection.js');
const cat = await imp('tools/skill-catalog.js');
const allow = await imp('server/tool-allowlist.js');
const injector = inj.sharedSkillInjector();
await injector.ready();

{
  const SKILLS = ['search_skills', 'load_skill', 'refresh_skills', 'install_skill'];
  check('A1', '白名单/policy 面不回退（D3 不许与工具面脱钩）：四工具具名放行（裸名/前缀名）、search/load/refresh=whitelist-fallback、install 挂 approval-gate、LEGAL_TOOL_NAMES 在位',
    SKILLS.every((n) => allow.isAllowedToolId(n) === true && allow.isAllowedToolId(`juscite-gui_${n}`) === true)
      && allow.toolPolicyFace('search_skills', 'on-request') === 'whitelist-fallback'
      && allow.toolPolicyFace('load_skill', 'on-request') === 'whitelist-fallback'
      && allow.toolPolicyFace('refresh_skills', 'on-request') === 'whitelist-fallback'
      && allow.toolPolicyFace('install_skill', 'on-request') === 'approval-gate'
      && allow.LEGAL_TOOL_NAMES.includes('load_skill'),
    JSON.stringify(Object.fromEntries(SKILLS.map((n) => [n, allow.toolPolicyFace(n, 'on-request')]))));

  const loaded = cat.sharedSkillCatalog().diagnostics();
  check('A0', '合成树已加载（13 技能 = 12 fixture + 1 用户根，roots=fixture+user），触发元数据三齐（triggers/allowedTools/priority）',
    loaded.enabled && loaded.skills.length === 13
      && loaded.roots.some((r) => resolve(r) === resolve(FIXTURE_ROOT)) && loaded.roots.some((r) => resolve(r) === resolve(USER_ROOT))
      && loaded.skills.every((s) => isTriple(s.triggers.commands) && isTriple(s.triggers.promptPatterns) && isTriple(s.triggers.fileTypes) && Array.isArray(s.allowedTools) && typeof s.priority === 'number'),
    `skills=${loaded.skills.length} roots=${loaded.roots.length}`);

  // explicit mention: $id/@id//skill:id, beats everything, priority rides score
  const resExplicit = injector.resolveTurn({ prompt: '请按 @alpha-explicit 的流程处理本案' });
  check('A2', '显式点名命中：explicit:id、score=1000+priority、注入文本带 Active Skill 身份行',
    resExplicit.activeSkillIds.length === 1 && resExplicit.activeSkillIds[0] === 'alpha-explicit'
      && resExplicit.activations[0]?.reason === 'explicit:id' && resExplicit.activations[0]?.score === 1009
      && typeof resExplicit.injectionText === 'string' && resExplicit.injectionText.includes('Active Skill: alpha-explicit (alpha-explicit)')
      && resExplicit.budgetBytes === 24000,
    JSON.stringify(resExplicit.activations));

  // command prefix + priority order + active limit 3 + annotated truncation
  const resCmd = injector.resolveTurn({ prompt: '/cmdd3 开始本案' });
  check('B1', '命令前缀触发 + priority 排序 + 活动上限 3：注入恰为 priority 前 3（905/904/903），第 4/5 名记 skipped(active-limit) 且标注块点名',
    resCmd.activeSkillIds.join(',') === 'cmd-a,cmd-b,cmd-c'
      && resCmd.activations.map((a) => a.score).join(',') === '905,904,903'
      && resCmd.activations.every((a) => a.reason === 'command:/cmdd3')
      && JSON.stringify(resCmd.skipped.map((s) => [s.skillId, s.reason])) === JSON.stringify([['cmd-d', 'active-limit'], ['cmd-e', 'active-limit']])
      && typeof resCmd.injectionText === 'string' && resCmd.injectionText.includes('active limit 3: cmd-d, cmd-e')
      && resCmd.instructions.length === 3,
    `active=${resCmd.activeSkillIds.join(',')} skipped=${JSON.stringify(resCmd.skipped)}`);

  const resPattern = injector.resolveTurn({ prompt: '这是一个 beta 用例的场景' });
  check('A3', 'promptPattern 触发：pattern:beta 用例、score=500+priority',
    resPattern.activeSkillIds.length === 1 && resPattern.activeSkillIds[0] === 'beta-pattern'
      && resPattern.activations[0]?.reason === 'pattern:beta 用例' && resPattern.activations[0]?.score === 503,
    JSON.stringify(resPattern.activations));

  const resFileType = injector.resolveTurn({ prompt: '把 report.docx 整理成案件备忘' });
  check('A4', 'fileType 触发：prompt 提及 .docx、fileType:.docx、score=300+priority',
    resFileType.activeSkillIds.length === 1 && resFileType.activeSkillIds[0] === 'docx-handler'
      && resFileType.activations[0]?.reason === 'fileType:.docx' && resFileType.activations[0]?.score === 302,
    JSON.stringify(resFileType.activations));

  const resForeignOff = injector.resolveTurn({ prompt: '总结这份材料的核心争议' });
  const resForeignOn = injector.resolveTurn({ prompt: 'Please analyze this under international law' });
  check('A5', 'foreignLawOnly 守卫：普通中文 prompt 不注入英文外国法技能；prompt 提及 international law 时经 pattern 激活',
    !resForeignOff.activeSkillIds.includes('foreign-d3')
      && resForeignOn.activeSkillIds.includes('foreign-d3')
      && resForeignOn.activations.find((a) => a.skillId === 'foreign-d3')?.reason === 'pattern:foreign law|international law',
    `off=${JSON.stringify(resForeignOff.activeSkillIds)} on=${JSON.stringify(resForeignOn.activeSkillIds)}`);

  const resSupAuto = injector.resolveTurn({ prompt: '请做合同审查工作' });
  const resSupExplicit = injector.resolveTurn({ prompt: '用 @sup-d3 处理这份合同' });
  check('A6', 'supplemental 只认显式点名（原版 autoActivateUserSkills=false 闭位）：关键词 prompt 零注入，@sup-d3 explicit 命中（用户根安装技能可见）',
    resSupAuto.activeSkillIds.length === 0
      && resSupExplicit.activeSkillIds.length === 1 && resSupExplicit.activeSkillIds[0] === 'sup-d3'
      && resSupExplicit.activations[0]?.reason === 'explicit:id',
    `auto=${JSON.stringify(resSupAuto.activeSkillIds)} explicit=${JSON.stringify(resSupExplicit.activeSkillIds)}`);

  const resLegacyAuto = injector.resolveTurn({ prompt: '处理遗产技能相关的内容整理' });
  const resLegacyExplicit = injector.resolveTurn({ prompt: '按 @legacy-note 整理' });
  check('A7', 'legacy（无 manifest）零自动激活：名称词 prompt 不注入；显式点名命中',
    resLegacyAuto.activeSkillIds.length === 0
      && resLegacyExplicit.activeSkillIds.length === 1 && resLegacyExplicit.activeSkillIds[0] === 'legacy-note',
    `auto=${JSON.stringify(resLegacyAuto.activeSkillIds)} explicit=${JSON.stringify(resLegacyExplicit.activeSkillIds)}`);

  // budget: big-first (~16KB) injects, big-second would exceed 24KB -> cut + annotated
  const resBudget = injector.resolveTurn({ prompt: '/bigd3 长文档任务' });
  check('B2', '注入预算 24KB 超预算截断并标注：big-first 注入（injectedBytes≤24000 且 >15000），big-second skipped(budget)，标注点名并指引 load_skill',
    resBudget.activeSkillIds.join(',') === 'big-first'
      && resBudget.injectedBytes > 15000 && resBudget.injectedBytes <= 24000
      && JSON.stringify(resBudget.skipped) === JSON.stringify([{ skillId: 'big-second', reason: 'budget', score: 903 }])
      && typeof resBudget.injectionText === 'string'
      && resBudget.injectionText.includes('instruction budget 24000 bytes: big-second')
      && resBudget.injectionText.includes('load_skill'),
    `bytes=${resBudget.injectedBytes} skipped=${JSON.stringify(resBudget.skipped)}`);

  check('B3', 'allowedToolNames=注入并集（排序）、blockedToolNames=目录级差集（诊断面，不动内核工具面）',
    JSON.stringify(resBudget.allowedToolNames) === JSON.stringify(['bash', 'read'])
      && JSON.stringify(resBudget.blockedToolNames) === JSON.stringify(['write'])
      && JSON.stringify(resCmd.allowedToolNames) === JSON.stringify(['read', 'write'])
      && JSON.stringify(resCmd.blockedToolNames) === JSON.stringify(['bash']),
    `cmd: allowed=${JSON.stringify(resCmd.allowedToolNames)} blocked=${JSON.stringify(resCmd.blockedToolNames)}; budget: allowed=${JSON.stringify(resBudget.allowedToolNames)} blocked=${JSON.stringify(resBudget.blockedToolNames)}`);

  const resNone = injector.resolveTurn({ prompt: '普通问题没有任何技能触发词' });
  const diag = injector.diagnostics();
  check('B4', '无命中：空解（原版 emptyResolution 语义）+ diagnostics.lastInjection 回显空档（activeSkillIds:[]/injectedBytes:0/budgetBytes:24000）',
    resNone.activeSkillIds.length === 0 && resNone.instructions.length === 0 && resNone.injectionText === undefined
      && resNone.injectedBytes === 0 && resNone.skipped.length === 0
      && diag.lastInjection && JSON.stringify(diag.lastInjection.activeSkillIds) === '[]'
      && diag.lastInjection.injectedBytes === 0 && diag.lastInjection.budgetBytes === 24000
      && Array.isArray(diag.lastActivations),
    `lastInjection=${JSON.stringify(diag.lastInjection)}`);

  process.env.JUSCITE_SKILLS = 'off';
  const resOff = injector.resolveTurn({ prompt: '/cmdd3 关面期间' });
  delete process.env.JUSCITE_SKILLS;
  const resBack = injector.resolveTurn({ prompt: '/cmdd3 恢复后' });
  check('F1', '关面（JUSCITE_SKILLS=off）诚实空解，恢复后同一注入器重新生效（一份配置真相贯通 list/注入两面）',
    resOff.activeSkillIds.length === 0 && resOff.instructions.length === 0 && resOff.injectionText === undefined
      && resBack.activeSkillIds.join(',') === 'cmd-a,cmd-b,cmd-c',
    `off=${resOff.activeSkillIds.length} back=${resBack.activeSkillIds.join(',')}`);
}

// ===========================================================================
// B/C. delegate-layer injection + event observability (in-process rig)
// ===========================================================================
const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { TurnManager } = await imp('delegate/turn-manager.js');
const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { GuiToolContext } = await imp('server/gui-tools.js');

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b4-d3-rig-'));
const store = openStore(dataDir);
const bus = new EventBus(store);
const gate = new ApprovalGate(store, bus, { timeoutMs: 10000 });
const guiTools = new GuiToolContext();
let kernelHandler = null;
let autoFinish = true;
const prompts = [];
const fakeClient = {
  ensurePump: async () => {},
  onEvent: (h) => {
    kernelHandler = h;
    return () => {
      kernelHandler = null;
    };
  },
  sessionCreate: async () => 'ses_rig_d3',
  sessionPromptAsync: async (sessionId, text, tools) => {
    prompts.push({ text, tools });
    if (!autoFinish) return;
    const n = prompts.length;
    kernelHandler?.({ type: 'message.updated', properties: { sessionID: sessionId, info: { role: 'assistant', id: `msg_d3_${n}`, finish: 'stop', providerID: 'fake', modelID: 'fake', tokens: { input: 1, output: 1 }, cost: 0 } } });
    kernelHandler?.({ type: 'session.idle', properties: { sessionID: sessionId } });
  },
  sessionAbort: async () => {},
  sessionPermissionReply: async () => {},
  toolIds: async () => ['bash', 'edit', 'read', 'webfetch', 'load_skill', 'compress_context'],
  health: async () => ({ healthy: true }),
  providers: async () => ({}),
};
const sidecar = {
  ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
  getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
};
const delegate = new OpenCodeDelegate(sidecar, fakeClient, { guiTools, approvalGate: gate, skills: injector }, store);
const turns = new TurnManager(store, bus, delegate, 'auto');

let threadSeq = 0;
async function runTurn(prompt, { timeoutMs = 10000 } = {}) {
  const threadId = `thread_d3_rig_${++threadSeq}`;
  store.createThread({ id: threadId, title: 'd3 rig', status: 'idle', mode: 'agent' });
  const turn = turns.startTurn(threadId, { prompt });
  const t0 = Date.now();
  while (store.getTurn(turn.turnId)?.status === 'running' && Date.now() - t0 < timeoutMs) await sleep(100);
  return { threadId, turnId: turn.turnId };
}
// event frames are FLAT on the store row (EventBus spreads fields at the top
// level, no payload wrapper): {kind:'pipeline_stage', stage, label, details}
const stageEventsOf = (threadId) =>
  store.eventsSince(threadId, 0).filter((e) => e.kind === 'pipeline_stage' && e.stage === 'input_remembered');

try {
  const t1 = await runTurn('/cmdd3 本案启动');
  const injectedPrompt = prompts[0]?.text ?? '';
  check('C1', '注入轮 kernelPrompt：原始 prompt 前缀保持 + 追加 Active Skill 指令块（执行契约同源）+ 截断标注随注入文本走',
    injectedPrompt.startsWith('/cmdd3 本案启动')
      && injectedPrompt.includes('Active Skill: cmd-a (cmd-a)')
      && injectedPrompt.includes('Juscite Skill Execution Contract:')
      && injectedPrompt.includes('active limit 3: cmd-d, cmd-e')
      && injectedPrompt.indexOf('/cmdd3 本案启动') < injectedPrompt.indexOf('Active Skill:'),
    `head=${JSON.stringify(injectedPrompt.slice(0, 60))}... tail=${JSON.stringify(injectedPrompt.slice(-90))}`);

  const stages1 = stageEventsOf(t1.threadId);
  const details = stages1[0]?.details;
  check('C2', '事件通道可观测：pipeline_stage input_remembered 携带完整 resolution（activeSkillIds/activations/injectedBytes≤24000/budgetBytes=24000/skippedSkills/instructions×3），SSE 线材同构载荷',
    stages1.length === 1 && typeof stages1[0].turnId === 'string'
      && JSON.stringify(details?.activeSkillIds) === JSON.stringify(['cmd-a', 'cmd-b', 'cmd-c'])
      && Array.isArray(details?.activations) && details.activations.length === 3
      && typeof details?.injectedBytes === 'number' && details.injectedBytes > 0 && details.injectedBytes <= 24000
      && details?.budgetBytes === 24000
      && Array.isArray(details?.skippedSkills) && details.skippedSkills[0]?.skillId === 'cmd-d' && details.skippedSkills[0]?.reason === 'active-limit'
      && Array.isArray(details?.instructions) && details.instructions.length === 3
      && typeof details?.instructions?.[0] === 'string' && details.instructions[0].includes('Active Skill: cmd-a (cmd-a)'),
    `stages=${stages1.length} details=${JSON.stringify({ ids: details?.activeSkillIds, bytes: details?.injectedBytes, budget: details?.budgetBytes })}`);

  check('C3', '注入轮正常收敛 completed（护栏不误伤）',
    store.getTurn(t1.turnId)?.status === 'completed',
    `status=${store.getTurn(t1.turnId)?.status}`);

  const t2 = await runTurn('另一条普通消息没有任何触发词');
  // FLIPPED 2026-11-16 (B4-2/D3 白名单联动): the injected turn's declared
  // allowedTools now NARROW the kernel tool face (cmd-a declares read/write ->
  // load_skill/compress_context fall off; the no-match turn keeps the static
  // allow-list). The old assertion pinned the confirmed defect face
  // ("injection never touches restrictedTools") that left the catalog's
  // "Allowed tools:" text describing a constraint that did not exist.
  check('C4', '无命中轮 byte 级不变：kernelPrompt === 原始 prompt（无追加）、无 input_remembered 事件、静态白名单原样；注入轮工具面按声明窄面收窄（cmd-a 声明 read/write → load_skill/compress_context 落出）',
    prompts[1]?.text === '另一条普通消息没有任何触发词'
      && stageEventsOf(t2.threadId).length === 0
      && prompts[1]?.tools?.load_skill === true && prompts[1]?.tools?.compress_context === true && prompts[1]?.tools?.bash === false
      && prompts[0]?.tools?.load_skill === false && prompts[0]?.tools?.compress_context === false && prompts[0]?.tools?.bash === false,
    `noMatch=${JSON.stringify(prompts[1]?.tools)} injected=${JSON.stringify(prompts[0]?.tools)}`);

  // echo guard on an injected turn: the kernel seeds the assistant text part
  // with the FULL injected prompt it received - the creation-frame guard must
  // null it (no injection leak into the assistant bubble). The guard covers
  // the seed/creation frame (same semantics as the B5⑥ advisory seed guard);
  // a later part frame carrying new text is regular streaming, not an echo.
  autoFinish = false;
  const echoPrompt = '/cmdd3 echo 守卫用例';
  const t3 = await runTurn(echoPrompt, { timeoutMs: 3000 });
  const seed = prompts[2]?.text ?? '';
  kernelHandler?.({ type: 'message.part.updated', properties: { sessionID: 'ses_rig_d3', part: { id: 'part_echo', type: 'text', text: seed } } });
  kernelHandler?.({ type: 'message.updated', properties: { sessionID: 'ses_rig_d3', info: { role: 'assistant', id: 'msg_echo', finish: 'stop' } } });
  kernelHandler?.({ type: 'session.idle', properties: { sessionID: 'ses_rig_d3' } });
  await sleep(300);
  // the guard nulls the seed at item CREATION; the item only persists to the
  // store on the finished frame, so the observable is the event channel
  const t3Events = store.eventsSince(t3.threadId, 0);
  const createdAssistant = t3Events.find((e) => e.kind === 'item_created' && e.item?.kind === 'assistant_text');
  const deltas = t3Events.filter((e) => e.kind === 'assistant_text_delta');
  check('C5', 'echo seed 守卫在注入轮成立：内核回显完整注入后 prompt（创建帧）→ assistant item 零泄漏（创建帧 text === ""，全部 delta 增量不含 Active Skill 内容）',
    seed.includes('Active Skill: cmd-a')
      && Boolean(createdAssistant) && createdAssistant?.item?.text === ''
      && deltas.length >= 1 && deltas.every((e) => !String(e.item?.text ?? '').includes('Active Skill:')),
    `created=${JSON.stringify(createdAssistant?.item?.text ?? null)} deltas=${deltas.length} turnStatus=${store.getTurn(t3.turnId)?.status}`);
} finally {
  void 0;
}

// ===========================================================================
// D. 93-tree full chain (spawned opencode runtime + fake kernel + REAL tree)
// ===========================================================================
const jfetch = async (base, path, opts = {}) => {
  const { body, token } = opts;
  const res = await fetch(base + path, {
    ...opts,
    ...(body !== undefined && typeof body !== 'string' ? { body: JSON.stringify(body) } : {}),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(opts.headers ?? {}) },
    signal: AbortSignal.timeout(30000),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep text */ }
  return { status: res.status, text, json };
};
const REAL_TREE_ENV = { JUSCITE_SKILL_ROOTS: '', JUSCITE_NATIVE_SKILL_ROOTS: '', JUSCITE_USER_SKILL_ROOT: '' };

const rtDataDir = mkdtempSync(join(tmpdir(), 'juscite-b4-d3-rt-'));
seedFakeKernel(rtDataDir);
const D_RT_ENV = {
  JUSCITE_DELEGATE: 'opencode',
  JUSCITE_API_KEY: 'synthetic-b4-d3-probe-key',
  JUSCITE_OPENCODE_BIN: process.execPath,
  // first turn runs the REAL-tree scan (93 dirs depth-5) inside execute();
  // the silence budget must comfortably cover it
  JUSCITE_TURN_SILENCE_MS: '8000',
  ...REAL_TREE_ENV,
};
let rt = spawnRt({ port: 18994, dataDir: rtDataDir, extraEnv: D_RT_ENV });
try {
  let ready = await waitReady(rt, 90000);
    // 2026-11-24 #103 批注：就绪窗口 15s→90s（家族口径同 probe-host-route-table/b2-a4）——DSH 池 12 包首启 staging（knowledge vendor 树 7,575 文件 cpSync）在慢速盘/AV 节流下实测 >90s，冷启动就绪超窗假红，断言面零弱化。
  if (!ready) {
    cleanupRt(rt);
    process.stderr.write('[probe-b4-d3-inject] runtime not ready on 18994, retry in 3s\n');
    await sleep(3000);
    rt = spawnRt({ port: 18994, dataDir: rtDataDir, extraEnv: D_RT_ENV });
    ready = await waitReady(rt, 90000);
  }
  if (!ready) throw new Error(`runtime never became ready: ${rt.stderr.slice(-300)}`);

  // pre-warm the runtime-side catalog (GET /v1/skills runs ensureLoaded) so the
  // turn's injector.ready() resolves instantly
  const warm = await jfetch(rt.base, '/v1/skills', { token: rt.token });
  check('D0', '真实 resources/skills 树经 HTTP 预热可见（enabled、skills≥91、roots 指向 resources/skills）',
    warm.status === 200 && warm.json?.enabled === true && warm.json?.skills?.length >= 91
      && Array.isArray(warm.json?.roots) && warm.json.roots.some((r) => r.includes('resources') && r.includes('skills')),
    `status=${warm.status} skills=${warm.json?.skills?.length}`);

  const th = await jfetch(rt.base, '/v1/threads', { method: 'POST', token: rt.token, body: { title: 'b4-d3 real tree' } });
  const posted = await jfetch(rt.base, `/v1/threads/${th.json.id}/turns`, { method: 'POST', token: rt.token, body: { prompt: '/adminvalue 评估本案行政行为的价值判断' } });
  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const det = await jfetch(rt.base, `/v1/threads/${th.json.id}`, { token: rt.token });
    const running = det.json?.turns?.some((x) => x.status === 'running');
    if (!running && det.json?.turns?.length > 0) break;
    await sleep(400);
  }

  const tools = await jfetch(rt.base, '/v1/runtime/tools', { token: rt.token });
  const skillsDiag = tools.json?.skills;
  const adminAct = (skillsDiag?.lastActivations ?? []).find((a) => a.skillId === 'administrative-value-judgment');
  check('D1', '93 树全链路·诊断面：/v1/runtime/tools skills 块回显（enabled、skills≥91、lastActivations[command:/adminvalue score≥900]、lastInjection{activeSkillIds 含 administrative-value-judgment, injectedBytes>0, budgetBytes=24000, blockedToolNames[]}',
    tools.status === 200 && skillsDiag?.enabled === true
      && Array.isArray(skillsDiag?.skills) && skillsDiag.skills.length >= 91
      && adminAct?.reason === 'command:/adminvalue' && adminAct.score >= 900
      && Array.isArray(skillsDiag?.lastInjection?.activeSkillIds) && skillsDiag.lastInjection.activeSkillIds.includes('administrative-value-judgment')
      && skillsDiag.lastInjection.injectedBytes > 0 && skillsDiag.lastInjection.budgetBytes === 24000
      && Array.isArray(skillsDiag.lastInjection.blockedToolNames),
    `n=${skillsDiag?.skills?.length} last=${JSON.stringify({ act: adminAct, inj: { ids: skillsDiag?.lastInjection?.activeSkillIds, bytes: skillsDiag?.lastInjection?.injectedBytes } }).slice(0, 300)}`);

  const frames = await collectSse(rt, th.json.id, { sinceSeq: 0 }, (fs) => fs.some((f) => f.kind === 'turn_failed' || f.kind === 'turn_completed'), 45000);
  const injectedFrame = frames.find((f) => f.kind === 'pipeline_stage' && f.data?.stage === 'input_remembered');
  check('D2', '93 树全链路·SSE 重放可断言注入内容：input_remembered 帧携带 activeSkillIds 含 administrative-value-judgment + instructions 首条带 Active Skill 身份行 + injectedBytes≤24000',
    Boolean(injectedFrame)
      && Array.isArray(injectedFrame?.data?.details?.activeSkillIds) && injectedFrame.data.details.activeSkillIds.includes('administrative-value-judgment')
      && typeof injectedFrame?.data?.details?.instructions?.[0] === 'string'
      && injectedFrame.data.details.instructions[0].includes('Active Skill: administrative-value-judgment')
      && injectedFrame.data.details.injectedBytes > 0 && injectedFrame.data.details.injectedBytes <= 24000
      && injectedFrame.data.details.budgetBytes === 24000,
    `frame=${JSON.stringify({ ids: injectedFrame?.data?.details?.activeSkillIds, bytes: injectedFrame?.data?.details?.injectedBytes }).slice(0, 260)}`);
} finally {
  cleanupRt(rt);
}

// ===========================================================================
// E. load_skill coordination (cross-process MCP child over an in-process face)
// ===========================================================================
const { createHttpServer } = await imp('server/http-server.js');
const faceDataDir = mkdtempSync(join(tmpdir(), 'juscite-b4-d3-face-'));
const faceStore = openStore(faceDataDir);
const faceBus = new EventBus(faceStore);
const faceGate = new ApprovalGate(faceStore, faceBus, { timeoutMs: 10000 });
const faceGuiTools = new GuiToolContext();
let faceHandler = null;
const faceClient = {
  ensurePump: async () => {},
  onEvent: (h) => {
    faceHandler = h;
    return () => {
      faceHandler = null;
    };
  },
  sessionCreate: async () => 'ses_d3_face',
  // does NOT settle the turn: the handler must stay attached so the probe can
  // push tool-part sightings for the MCP child's context ladder (D2-F posture)
  sessionPromptAsync: async () => {},
  sessionAbort: async () => {},
  sessionPermissionReply: async () => {},
  toolIds: async () => ['juscite-gui_load_skill'],
  health: async () => ({ healthy: true }),
  providers: async () => ({}),
};
const faceSidecar = {
  ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
  getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
};
const faceDelegate = new OpenCodeDelegate(faceSidecar, faceClient, { guiTools: faceGuiTools, approvalGate: faceGate, skills: injector }, faceStore);
const faceTurns = new TurnManager(faceStore, faceBus, faceDelegate, 'auto');
const faceServer = createHttpServer({
  config: { host: '127.0.0.1', port: 18993, dataDir: faceDataDir, insecure: true, token: '', approvalPolicy: 'auto', startedAt: new Date() },
  store: faceStore,
  bus: faceBus,
  turns: faceTurns,
  servedModel: 'glm-5.3-flash',
  guiTools: faceGuiTools,
  gate: faceGate,
});
let facePort = 18993;
try {
  await new Promise((resolveListen, rejectListen) => {
    const onError = (err) => {
      faceServer.removeListener('listening', onListening);
      rejectListen(err);
    };
    const onListening = () => {
      faceServer.removeListener('error', onError);
      resolveListen();
    };
    faceServer.once('error', onError);
    faceServer.once('listening', onListening);
    faceServer.listen(facePort, '127.0.0.1');
  }).catch(async (err) => {
    if (err?.code !== 'EADDRINUSE') throw err;
    process.stderr.write('[probe-b4-d3-inject] port 18993 busy (face), retry in 3s\n');
    await sleep(3000);
    await new Promise((resolveListen, rejectListen) => {
      faceServer.once('error', rejectListen);
      faceServer.once('listening', resolveListen);
      faceServer.listen(facePort, '127.0.0.1');
    });
  });
  const face = { base: `http://127.0.0.1:${facePort}` };

  faceStore.createThread({ id: 'thread_d3_face', title: 'd3 face', status: 'idle', mode: 'agent' });
  faceTurns.startTurn('thread_d3_face', { prompt: '/cmdd3 协同任务' });
  await sleep(400);
  const faceStages = faceStore.eventsSince('thread_d3_face', 0).filter((e) => e.kind === 'pipeline_stage' && e.stage === 'input_remembered');
  const faceDetails = faceStages[0]?.details;
  const injectedFirst = faceDetails?.instructions?.[0] ?? '';
  check('E1', 'face 注入轮事件在案：input_remembered 携带 cmd-a/b/c 注入 + cmd-d/cmd-e active-limit 截断（标注通道与事件通道一致）',
    JSON.stringify(faceDetails?.activeSkillIds) === JSON.stringify(['cmd-a', 'cmd-b', 'cmd-c'])
      && JSON.stringify(faceDetails?.skippedSkills?.map((s) => [s.skillId, s.reason])) === JSON.stringify([['cmd-d', 'active-limit'], ['cmd-e', 'active-limit']]),
    `details=${JSON.stringify({ ids: faceDetails?.activeSkillIds, skipped: faceDetails?.skippedSkills?.map((s) => [s.skillId, s.reason]) })}`);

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
  await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe-b4-d3', version: '0' } });
  mcpChild.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })}\n`);
  const callTool = async (name, args) => {
    faceHandler?.({ type: 'message.part.updated', properties: { sessionID: 'ses_d3_face', part: { id: `part_d3_${++nextId}`, type: 'tool', tool: `juscite-gui_${name}`, state: { status: 'running', input: {} } } } });
    const res = await rpc('tools/call', { name, arguments: args });
    try { return JSON.parse(res.result?.content?.[0]?.text); } catch {
      process.stderr.write(`[probe-b4-d3-inject] tools/call ${name} raw: ${JSON.stringify(res).slice(0, 300)}\n`);
      return null;
    }
  };

  const recovered = await callTool('load_skill', { skill_id: 'cmd-d' });
  check('E2', '协同①：标注点名的被截技能经 load_skill 找回（跨进程 MCP 子进程 found + 同一 Active Skill 身份行）',
    recovered && recovered.found === undefined && recovered.id === 'cmd-d'
      && typeof recovered.instructions === 'string' && recovered.instructions.includes('Active Skill: cmd-d (cmd-d)'),
    JSON.stringify(recovered ?? null).slice(0, 200));

  const loadedActive = await callTool('load_skill', { skill_id: 'cmd-a' });
  const stripActivation = (s) => String(s).replace(/^Activation: .*$/m, '');
  check('E3', '协同②：注入指令与 load_skill 输出同源——除 Activation 行外逐字节全等（一份真相：injector 与工具链共用 instructionsOf）',
    loadedActive && loadedActive.id === 'cmd-a'
      && typeof loadedActive.instructions === 'string'
      && stripActivation(loadedActive.instructions) === stripActivation(injectedFirst),
    `equal=${loadedActive ? stripActivation(loadedActive.instructions) === stripActivation(injectedFirst) : false}`);
} finally {
  await new Promise((r) => faceServer.close(r));
  try { rmSync(faceDataDir, { recursive: true, force: true }); } catch { /* disposable */ }
}

process.exit(finish('probe-b4-d3-inject'));
