#!/usr/bin/env node
/**
 * probe-b4-d3-inject - D3 技能注入承接门（2026-11-25，主-5 小木作搬迁）。
 *
 * 原 D3 固化守卫（tools/skill-injection.ts SkillInjector in-process）随过渡件
 * 退役——承接 = skills DSH 插件 /api/juscite-skills-catalog/resolve-turn
 * （POST {prompt} → SkillResolution JSON 逐字段同形）；runtime 委托侧经
 * server/skills-bridge.ts in-process 投影消费（opts.skills 面不变，resolveTurn
 * 异步化=memory resolver 同款）。
 *
 * 断言（ROADMAP D3 钉死口径逐一保持：activeLimit=3 / instructionBudgetBytes=
 * 24000 / 超预算按优先级截断并标注 / 外语门 / supplemental 仅显式）：
 *   1. mount      真实 runtime spawn（stub delegate + fixture 树）→ 12/0/0；
 *   2. triggers   触发类矩阵：explicit($id/@name) > command 前缀 > promptPattern
 *                 > fileType；分数=1000/900/500/300+priority；
 *   3. gates      外语门（foreignLawOnly 技能：无外语词休眠、外语词/显式点名
 *                 唤醒）；supplemental 仅显式（泛关键词不自动激活——原
 *                 autoActivateUserSkills=false 忠实缺省）；inline_document_
 *                 response 守卫（legal-document-formatting 非显式排除）；
 *   4. truncation active-limit 3（4 显式命中 → 第 4 落 skipped active-limit，
 *                 注入块尾标注 `active limit 3: ...`）；budget 24KB（大体积
 *                 指令超预算截断，标注 `instruction budget 24000 bytes: ...`）；
 *   5. shape      SkillResolution 逐字段（activeSkillIds/activations/instructions/
 *                 injectionText/allowedToolNames?/blockedToolNames/injectedBytes/
 *                 budgetBytes/skipped——原 resolveTurn 形状逐一）+ blockedToolNames
 *                 诊断面语义（目录级 allowedTools 未注入名单）；
 *   6. diag       /diagnostics lastActivations + lastInjection {activeSkillIds,
 *                 injectedBytes,budgetBytes,blockedToolNames}（审计点名 D3 ③-7）；
 *   7. delegate   端到端：opencode delegate + 假内核 running turn → SSE
 *                 pipeline_stage input_remembered details 携 activeSkillIds/
 *                 activations/injectedBytes/instructions（D3 ③ 事件线材=断言面；
 *                 失败 fail-open=回合不破）；
 *   8. off        关面（JUSCITE_SKILLS=off）：resolve-turn → 空解（EMPTY_
 *                 RESOLUTION 同形：零指令/零激活/budgetBytes 24000）。
 *
 * 口径：真实 runtime spawn ×2（默认态+关面态）+ 假内核（零模型额度）；断言绑定
 * 退出码。运行：node probes/probe-b4-d3-inject.mjs
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeChecks, sleep, spawnRt, waitReady, cleanupRt, openSse, parseFrames } from './rig.mjs';

const { check, finish } = makeChecks();
const API = '/v1/dsh/plugin-api/api/juscite-skills-catalog';
const TMP = mkdtempSync(join(tmpdir(), 'juscite-b4-d3-probe-'));
const FIXTURE = join(TMP, 'fixture');
const USER_ROOT = join(TMP, 'user-skills');
const started = [];

process.on('exit', () => {
  for (const child of started) {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* disposable */ }
});

// ---------------------------------------------------------------------------
// fixture 树（触发矩阵 + 截断矩阵 + 门卫矩阵）
// ---------------------------------------------------------------------------
const mkSkill = (dirName, manifest, body) => {
  const dir = join(FIXTURE, dirName);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'skill.json'), JSON.stringify(manifest));
  writeFileSync(join(dir, 'SKILL.md'), body ?? `# ${manifest.name}\nBody of ${manifest.name}.\n`);
};
mkSkill('cmd-skill', { name: 'cmd-skill', description: 'command trigger skill', triggers: { commands: ['/cmdx'], promptPatterns: [], fileTypes: [] }, priority: 1 });
mkSkill('pat-skill', { name: 'pat-skill', description: 'pattern trigger skill', triggers: { commands: [], promptPatterns: ['draft .*nda'], fileTypes: [] }, priority: 2 });
mkSkill('file-skill', { name: 'file-skill', description: 'filetype trigger skill', triggers: { commands: [], promptPatterns: [], fileTypes: ['.docx'] }, priority: 3 });
mkSkill('exp-skill', { name: 'exp-skill', description: 'explicit mention target', triggers: { commands: [], promptPatterns: [], fileTypes: [] }, priority: 4 });
mkSkill('foreign-skill', {
  name: 'foreign-skill', description: 'A comprehensive guide for cross-border US law and English law matters with extensive english prose content to exceed the two hundred letter threshold required for the foreign law only classification gate in discovery.',
  triggers: { commands: [], promptPatterns: ['treaty analysis'], fileTypes: [] }, priority: 5,
}, `# foreign-skill\n${'Cross-border matters involve common law systems, US Code references, Federal Rules and treaty analysis. '.repeat(12)}\n`);
mkSkill('docfmt', { name: 'legal-document-formatting', description: 'document formatting skill', triggers: { commands: [], promptPatterns: [], fileTypes: [] }, priority: 6 });
mkSkill('tool-gate', { name: 'tool-gate', description: 'allowedTools diagnostics fixture', triggers: { commands: [], promptPatterns: [], fileTypes: [] }, allowedTools: ['tool_open_a', 'tool_open_b'], priority: 7 });
// 大体积截断矩阵：big-1..4（各 ~14KB 正文；priority 升序）——显式四连命中时
// active-limit 3 裁掉 big-4；双大体命中时 budget 24KB 裁掉第二个。
const BIG_BODY = `# big\n${'Big body filler for the instruction budget matrix. '.repeat(320)}`; // ~14.4KB
for (let i = 1; i <= 4; i++) {
  mkSkill(`big-${i}`, { name: `big-${i}`, description: `big filler ${i}`, triggers: { commands: [], promptPatterns: [], fileTypes: [] }, priority: i }, BIG_BODY);
}
// supplemental（用户根；泛关键词绝不自动激活）
const SUPP_DIR = join(USER_ROOT, 'supp-skill');
mkdirSync(SUPP_DIR, { recursive: true });
writeFileSync(join(SUPP_DIR, 'SKILL.md'), '---\nname: supp-skill\ndescription: supplemental explicit only skill\n---\nSupplemental body.\n');

async function waitMount(rt, ms = 300_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (/dsh plugins: 12 started, 0 failed, 0 skipped/.test(rt.stderr)) return true;
    if (rt.dead) return false;
    if (/dsh plugins: \d+ started, [1-9]\d* failed/.test(rt.stderr)) return false;
    await sleep(150);
  }
  return false;
}

const authFetch = (rt, path, init = {}) => fetch(`${rt.base}${path}`, { ...init, headers: { authorization: `Bearer ${rt.token}`, ...(init.headers ?? {}) } });
const resolveTurn = async (rt, prompt) => {
  const res = await authFetch(rt, `${API}/resolve-turn`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt }) });
  return { status: res.status, body: await res.json() };
};

console.log('== default spawn (fixture tree) ==');
const rt = spawnRt({
  port: 0,
  dataDir: TMP,
  extraEnv: { JUSCITE_SKILL_ROOTS: FIXTURE, JUSCITE_NATIVE_SKILL_ROOTS: FIXTURE, JUSCITE_USER_SKILL_ROOT: USER_ROOT, JUSCITE_DATA_DIR: TMP },
});
started.push(rt);
const ready = await waitReady(rt, 300_000);
if (!check('PRE-1/ready', 'stub runtime 起服就绪', Boolean(ready), ready ? rt.base : `dead=${rt.dead}`)) {
  process.exit(finish('probe-b4-d3-inject'));
}
try {
  const bound = JSON.parse(ready);
  if (Number.isFinite(bound?.port) && bound.port > 0) rt.base = `http://127.0.0.1:${bound.port}`;
} catch { /* keep */ }
if (!check('PRE-2/mount', 'DSH 插件池 12/0/0', await waitMount(rt), rt.stderr.slice(-160))) {
  process.exit(finish('probe-b4-d3-inject'));
}

// ---- 2) 触发类矩阵 ----
{
  const cmd = await resolveTurn(rt, '/cmdx do the thing');
  check('trigger/command', 'command 前缀触发（reason=command:/cmdx，score=900+priority）',
    cmd.status === 200 && cmd.body.activations.length === 1 && cmd.body.activations[0].skillId === 'cmd-skill'
    && cmd.body.activations[0].reason === 'command:/cmdx' && cmd.body.activations[0].score === 901,
    JSON.stringify(cmd.body.activations));
  const pat = await resolveTurn(rt, 'please draft an NDA for the client');
  check('trigger/pattern', 'promptPattern 触发（reason=pattern:draft .*nda，score=500+priority）',
    pat.body.activations.length === 1 && pat.body.activations[0].skillId === 'pat-skill'
    && pat.body.activations[0].reason === 'pattern:draft .*nda' && pat.body.activations[0].score === 502,
    JSON.stringify(pat.body.activations));
  const file = await resolveTurn(rt, 'review the attached .docx file');
  check('trigger/fileType', 'fileType 触发（prompt 提及扩展名；reason=fileType:.docx，score=300+priority）',
    file.body.activations.length === 1 && file.body.activations[0].skillId === 'file-skill'
    && file.body.activations[0].reason === 'fileType:.docx' && file.body.activations[0].score === 303,
    JSON.stringify(file.body.activations));
  const exp = await resolveTurn(rt, 'use $exp-skill now');
  check('trigger/explicit-id', 'explicit:id 触发（$id 形态，score=1000+priority）',
    exp.body.activations.length === 1 && exp.body.activations[0].skillId === 'exp-skill'
    && exp.body.activations[0].reason === 'explicit:id' && exp.body.activations[0].score === 1004,
    JSON.stringify(exp.body.activations));
  const expName = await resolveTurn(rt, 'run @exp-skill flow');
  check('trigger/explicit-name', '@id 形态命中 explicit:id（id 分支先于 name——原 explicitSkillMention 分支序）',
    expName.body.activations.length === 1 && expName.body.activations[0].reason === 'explicit:id',
    JSON.stringify(expName.body.activations));
}

// ---- 3) 门卫矩阵 ----
{
  const dormant = await resolveTurn(rt, 'ordinary domestic matter wording only');
  check('gate/foreign-dormant', '外语门：foreignLawOnly 技能无外语词休眠（零激活）',
    dormant.body.activeSkillIds.length === 0, JSON.stringify(dormant.body.activeSkillIds));
  const awake = await resolveTurn(rt, 'this matter involves US law and treaty analysis');
  check('gate/foreign-awake', '外语门：prompt 含外语词唤醒（foreign-skill 注入）',
    awake.body.activeSkillIds.includes('foreign-skill'), JSON.stringify(awake.body.activeSkillIds));
  const suppPlain = await resolveTurn(rt, 'supp-skill related question wording');
  check('gate/supp-explicit-only', 'supplemental 仅显式：泛提及不自动激活（autoActivateUserSkills=false 忠实缺省）',
    !suppPlain.body.activeSkillIds.includes('supp-skill'), JSON.stringify(suppPlain.body.activeSkillIds));
  const suppExp = await resolveTurn(rt, 'use @supp-skill please');
  check('gate/supp-explicit', 'supplemental 显式点名激活（显式是唯一门；@id 分支=explicit:id）',
    suppExp.body.activeSkillIds.includes('supp-skill') && String(suppExp.body.activations[0]?.reason ?? '').startsWith('explicit:'),
    JSON.stringify(suppExp.body.activations));
  const inline = await resolveTurn(rt, '<inline_document_response> format the output');
  check('gate/inline-guard', 'inline_document_response 守卫：legal-document-formatting 非显式排除',
    !inline.body.activeSkillIds.includes('docfmt'), JSON.stringify(inline.body.activeSkillIds));
  const inlineExp = await resolveTurn(rt, '<inline_document_response> use $legal-document-formatting now');
  check('gate/inline-explicit-bypass', 'inline 守卫不拦显式点名（explicit 分支先行——原循环序）',
    inlineExp.body.activeSkillIds.includes('legal-document-formatting'), JSON.stringify(inlineExp.body.activeSkillIds));
}

// ---- 4/5) 截断矩阵 + SkillResolution 形状 ----
{
  const lim = await resolveTurn(rt, '$big-1 $big-2 $big-3 $big-4 trigger all four');
  check('trunc/active-limit-and-budget', '四显式命中（14.4KB 个体）：score 降序 top-3 中 1 注入 2 超预算截断、第 4 落 active-limit——两类截断同块标注（24KB 预算+上限 3 原口径）',
    lim.body.activeSkillIds.join(',') === 'big-4'
    && lim.body.skipped.some((s) => s.skillId === 'big-1' && s.reason === 'active-limit')
    && lim.body.skipped.filter((s) => s.reason === 'budget').map((s) => s.skillId).sort().join(',') === 'big-2,big-3',
    JSON.stringify({ active: lim.body.activeSkillIds, skipped: lim.body.skipped }));
  check('trunc/annotation', '注入块尾标注两类截断（active limit 3: big-1；instruction budget 24000 bytes: big-3, big-2——原标注文案逐字）',
    String(lim.body.injectionText ?? '').includes('Skill injection truncated')
    && String(lim.body.injectionText ?? '').includes('active limit 3: big-1')
    && String(lim.body.injectionText ?? '').includes('instruction budget 24000 bytes: big-3, big-2'),
    String(lim.body.injectionText ?? '').slice(-200));
  const bud = await resolveTurn(rt, '$big-1 $big-2 double large');
  check('trunc/budget', '预算 24KB：双大体命中按 score 降序注入 big-2，big-1 超预算截断（reason=budget，injectedBytes≤24000）',
    bud.body.activeSkillIds.join(',') === 'big-2' && bud.body.skipped.some((s) => s.skillId === 'big-1' && s.reason === 'budget')
    && bud.body.injectedBytes <= 24_000 && bud.body.budgetBytes === 24_000,
    JSON.stringify({ injected: bud.body.injectedBytes, skipped: bud.body.skipped }));
  check('trunc/annotation-budget', '标注携 instruction budget 24000 bytes + 被裁 id（big-1）',
    String(bud.body.injectionText ?? '').includes('instruction budget 24000 bytes: big-1'),
    String(bud.body.injectionText ?? '').slice(-160));
  const shape = await resolveTurn(rt, '/cmdx full shape check');
  check('shape/resolution', 'SkillResolution 逐字段（activeSkillIds/activations/instructions/injectionText/blockedToolNames/injectedBytes/budgetBytes/skipped；无 allowedTools 注入时 allowedToolNames 键缺席）',
    ['activeSkillIds', 'activations', 'instructions', 'injectionText', 'blockedToolNames', 'injectedBytes', 'budgetBytes', 'skipped'].every((k) => k in shape.body)
    && shape.body.allowedToolNames === undefined && shape.body.injectedBytes > 0 && shape.body.instructions[0].includes('Active Skill:'),
    JSON.stringify(Object.keys(shape.body)));
  const gate = await resolveTurn(rt, 'use $tool-gate now');
  check('shape/blocked-tools', 'blockedToolNames 诊断面语义：注入开的 allowedToolNames 在列，目录级未开者入 blocked（diagnostics only 非 deny）',
    gate.body.allowedToolNames?.join(',') === 'tool_open_a,tool_open_b' && Array.isArray(gate.body.blockedToolNames)
    && gate.body.blockedToolNames.length === 0,
    JSON.stringify({ allowed: gate.body.allowedToolNames, blocked: gate.body.blockedToolNames }));
  const none = await resolveTurn(rt, 'zzz unmatched quiet prompt');
  check('shape/no-match', '零命中：零事件零注入（injectionText 缺席——pre-D3 turn 形状逐字节不变）',
    none.body.instructions.length === 0 && none.body.injectionText === undefined && none.body.injectedBytes === 0,
    JSON.stringify(none.body));
}

// ---- 6) /diagnostics（lastActivations + lastInjection） ----
{
  await resolveTurn(rt, '/cmdx prime the diagnostics face');
  const diag = await authFetch(rt, `${API}/diagnostics`).then((r) => r.json());
  check('diag/lastActivations', 'lastActivations 形状 [{skillId,reason,score}]（skill 注入器诊断分立面）',
    Array.isArray(diag.lastActivations) && diag.lastActivations.length > 0 && ['skillId', 'reason', 'score'].every((k) => k in diag.lastActivations[0]),
    JSON.stringify(diag.lastActivations));
  check('diag/lastInjection', 'lastInjection {activeSkillIds,injectedBytes,budgetBytes,blockedToolNames}（audit D3 ③-7 回显面）',
    diag.lastInjection && Array.isArray(diag.lastInjection.activeSkillIds) && diag.lastInjection.budgetBytes === 24_000
    && Number.isFinite(diag.lastInjection.injectedBytes) && Array.isArray(diag.lastInjection.blockedToolNames),
    JSON.stringify(diag.lastInjection));
}

// ---- 7) 端到端委托注入（假内核 running turn + SSE input_remembered） ----
console.log('== delegate end-to-end (fake kernel) ==');
{
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b4-d3-e2e-'));
  const cfgDir = join(dataDir, 'opencode-runtime', 'config');
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(join(cfgDir, 'serve'), [
    "const http = require('node:http');",
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    "const port = Number(process.argv[process.argv.indexOf('--port') + 1] ?? 0);",
    "try { fs.writeFileSync(path.join(process.cwd(), 'port.txt'), String(port)); } catch {}",
    "const clients = new Set();",
    "const json = (res, body) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };",
    "http.createServer((req, res) => {",
    "  if (req.url === '/global/health') return json(res, { healthy: true, version: 'd3-e2e-fake-kernel' });",
    "  if (req.url === '/experimental/tool/ids') return json(res, ['bash']);",
    "  if (req.url && req.url.includes('/event')) {",
    "    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });",
    "    res.write(': keepalive\\n\\n');",
    "    clients.add(res);",
    "    req.on('close', () => clients.delete(res));",
    "    return;",
    "  }",
    "  if (req.method === 'POST') { let b=''; req.on('data',(c)=>b+=c); req.on('end',()=>json(res,{id:'ses_1'})); return; }",
    "  res.writeHead(404); res.end('{}');",
    "}).listen(port, '127.0.0.1');",
    "setInterval(() => {}, 30000);",
  ].join('\n'));
  const dshHome = join(dataDir, 'dsh-home');
  mkdirSync(join(dshHome, 'data'), { recursive: true });
  const rt2 = spawnRt({
    port: 0,
    dataDir,
    extraEnv: {
      JUSCITE_DELEGATE: 'opencode',
      JUSCITE_API_KEY: 'synthetic-d3-e2e-key',
      JUSCITE_OPENCODE_BIN: process.execPath,
      JUSCITE_TURN_HARD_CAP_MS: '180000',
      JUSCITE_SKILL_ROOTS: FIXTURE,
      JUSCITE_NATIVE_SKILL_ROOTS: FIXTURE,
      JUSCITE_USER_SKILL_ROOT: USER_ROOT,
      JUSCITE_DATA_DIR: dataDir,
      DSH_HOME: dshHome,
      JUSCITE_DOCS_DB: join(dshHome, 'data', 'juscite-docs', 'docs.db'),
      JUSCITE_CASES_DB: join(dshHome, 'data', 'juscite-cases', 'cases.db'),
      JUSCITE_SCHEDULE_LINKS_DB: join(dshHome, 'data', 'juscite-schedule-links', 'schedule.db'),
      JUSCITE_REDACTION_DB: join(dshHome, 'data', 'juscite-redaction', 'redaction.db'),
      JUSCITE_RESEARCH_DIR: join(dshHome, 'data', 'juscite-research'),
      JUSCITE_SKILLS_DIR: join(dshHome, 'skills'),
      JUSCITE_SKILL_MARKET: join(dshHome, 'skill-market'),
      JUSCITE_SKILL_TRASH: join(dshHome, 'skill-trash'),
    },
  });
  started.push(rt2);
  const ready2 = await waitReady(rt2, 300_000);
  if (ready2) {
    try {
      const bound2 = JSON.parse(ready2);
      if (Number.isFinite(bound2?.port) && bound2.port > 0) rt2.base = `http://127.0.0.1:${bound2.port}`;
    } catch { /* keep */ }
  }
  if (check('e2e/PRE', 'delegate spawn 就绪 + 池 12/0/0', Boolean(ready2) && (await waitMount(rt2)), rt2.stderr.slice(-160))) {
    const thread = await authFetch(rt2, '/v1/threads', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'd3-e2e' }) });
    const threadId = (await thread.json())?.id;
    const sse = await openSse(rt2, threadId, { sinceSeq: 0 });
    const turn = await authFetch(rt2, `/v1/threads/${threadId}/turns`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: '/cmdx end to end' }) });
    await turn.json();
    const t0 = Date.now();
    let frames = [];
    while (Date.now() - t0 < 20_000) {
      frames = parseFrames(sse);
      if (frames.some((f) => f.kind === 'pipeline_stage' && f.data?.stage === 'input_remembered' && f.data?.details?.activeSkillIds?.length > 0) || sse.closed) break;
      await sleep(150);
    }
    sse.abort();
    frames = parseFrames(sse);
    const inj = frames.find((f) => f.kind === 'pipeline_stage' && f.data?.stage === 'input_remembered' && Array.isArray(f.data?.details?.activeSkillIds) && f.data.details.activeSkillIds.length > 0);
    check('e2e/input_remembered', '委托注入端到端：pipeline_stage input_remembered details 携 activeSkillIds/activations/injectedBytes/instructions（D3 ③ 事件线材=断言面；skills-bridge→插件 /resolve-turn 全链）',
      Boolean(inj) && inj.data.details.activeSkillIds.includes('cmd-skill')
      && Number.isFinite(inj.data.details.injectedBytes) && Array.isArray(inj.data.details.instructions)
      && String(inj.data.details.instructions[0] ?? '').includes('Active Skill:'),
      JSON.stringify(inj?.data?.details ?? {}).slice(0, 220));
  }
  cleanupRt(rt2);
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* disposable */ }
}

cleanupRt(rt);

// ---- 8) 关面（JUSCITE_SKILLS=off） ----
console.log('== disabled spawn (JUSCITE_SKILLS=off) ==');
{
  const dataDir3 = mkdtempSync(join(tmpdir(), 'juscite-b4-d3-off-'));
  const rt3 = spawnRt({ port: 0, dataDir: dataDir3, extraEnv: { JUSCITE_SKILLS: 'off', JUSCITE_DATA_DIR: dataDir3 } });
  started.push(rt3);
  const ready3 = await waitReady(rt3, 300_000);
  if (ready3) {
    try {
      const bound3 = JSON.parse(ready3);
      if (Number.isFinite(bound3?.port) && bound3.port > 0) rt3.base = `http://127.0.0.1:${bound3.port}`;
    } catch { /* keep */ }
  }
  if (check('off/PRE', '关面 spawn 就绪', Boolean(ready3) && (await waitMount(rt3)), rt3.stderr.slice(-160))) {
    const off = await resolveTurn(rt3, '/cmdx should be dormant');
    check('off/empty-resolution', '关面 resolve-turn → 空解（EMPTY_RESOLUTION 同形：零指令/零激活/零截断/budgetBytes 24000）',
      off.status === 200 && off.body.activeSkillIds.length === 0 && off.body.instructions.length === 0
      && off.body.activations.length === 0 && off.body.skipped.length === 0 && off.body.budgetBytes === 24_000
      && off.body.injectionText === undefined,
      JSON.stringify(off.body));
    const offDiag = await authFetch(rt3, `${API}/diagnostics`).then((r) => r.json());
    check('off/diagnostics', '关面 diagnostics → enabled:false + lastActivations:[]（原 skillsToolDiagnosticsFace 关面形状）',
      offDiag.enabled === false && Array.isArray(offDiag.lastActivations) && offDiag.lastActivations.length === 0,
      JSON.stringify(offDiag));
  }
  cleanupRt(rt3);
  try { rmSync(dataDir3, { recursive: true, force: true }); } catch { /* disposable */ }
}

process.exit(finish('probe-b4-d3-inject'));
