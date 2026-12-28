#!/usr/bin/env node
/**
 * probe-48-skill-ipc-envelope — PIT #48（RV-01）票面验收：已标恢复的技能 IPC
 * 与当前 renderer 返回形状一致性。
 *
 * 票面判定：skill:list 走 proxy('GET','/v1/skills') 返回裸 RuntimeRequestResult
 * {ok,status,body}，renderer（PluginMarketplaceView.refreshSkillList /
 * Workbench）按 shared SkillListResult 读 result.skills / result.validationErrors
 * ——列表失败且 validationErrors.length 直接 throw；skill:save-file /
 * skill:read-file 回执无 ok 字段，文件已落盘/已读到而 UI 判失败（预览不采用
 * 读取内容）。同 face 根因：renderer 以字面 `~/.juscite/skills` 形式传 rootPath
 * ——resolve 语义下会落进字面 `~` 目录（列表扫描与保存必须同一真实根）。
 *
 * 修法（票面建议处置「专用 skill IPC 适配旧 UI 业务 envelope；通用
 * runtime:request raw 契约不动」）：skill:list 改壳本地扫描（四 root：工作区
 * skills/.agents-skills=project，家目录 .juscite/.agents=global+userInstalled，
 * 键字段与 shared SkillListItem 逐字段对齐，缺目录=正常无错，不可读=root 级
 * validationError）；read/save 成功回执补 ok 并做 ~ 展开；runtime:request
 * proxy 零改动。entryPath 相对 root；边界=仅 SKILL.md 包形态（marketplace
 * 管理面；runtime 目录内建技能面由 composer picker 经 provider.listSkills
 * 直读 runtime，不在本 face）。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 buildHandlers(ctx)（electron
 * require 实测可载入返回路径串；零桩化；os.homedir 经 USERPROFILE/HOME 环境面
 * 指向合成 home——真实用户家目录零接触）。合成树 + 合成键（无凭据无额度）。
 *
 * 运行：node probes/probe-48-skill-ipc-envelope.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const { check, finish } = (() => {
  const results = [];
  const check = (id, desc, ok, detail) => {
    results.push({ id, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
    return ok;
  };
  const finish = (label) => {
    const failed = results.filter((r) => !r.ok);
    console.log(failed.length === 0 ? `\n${label}: ALL PASS (${results.length} checks)` : `\n${label}: ${failed.length} FAILED of ${results.length}`);
    return failed.length === 0 ? 0 : 1;
  };
  return { check, finish };
})();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const SHELL = join(REPO_ROOT, 'shell-source');
const SHELL_TSC = join(SHELL, 'node_modules', 'typescript', 'bin', 'tsc');
const SHELL_BUILD = join(SHELL, `.probe-build-48-shell-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时 tsc 构建（shell node 面）
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD shell node-side source ==');
if (!existsSync(SHELL_TSC)) { console.error('FAIL: shell-source typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [SHELL_TSC, '-p', join(SHELL, 'tsconfig.node.json'), '--outDir', SHELL_BUILD], {
  cwd: SHELL, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD shell node 面临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 800))) {
  try { rmSync(SHELL_BUILD, { recursive: true, force: true }); } catch {}
  process.exit(finish('probe-48-skill-ipc-envelope'));
}
process.on('exit', () => { try { rmSync(SHELL_BUILD, { recursive: true, force: true }); } catch {} });

// W 静态面：源码不再有 proxy('/v1/skills') 裸代理；通道白名单三通道原位（计数对齐现行 125）。
{
  const readIpcDir = (mainDir, ext) => [read(join(mainDir, 'ipc' + ext)), ...(existsSync(join(mainDir, 'ipc')) ? readdirSync(join(mainDir, 'ipc')).filter((f) => f.endsWith(ext)).sort().map((f) => read(join(mainDir, 'ipc', f))) : [])].join('\n');
  const srcIpc = readIpcDir(join(SHELL, 'src', 'main'), '.ts');
  const outIpc = readIpcDir(join(SHELL_BUILD, 'main'), '.js');
  const channelMod = await import(pathToFileURL(join(SHELL_BUILD, 'shared', 'channels.js')).href);
  const invokeChannels = channelMod.INVOKE_CHANNELS ?? channelMod.default?.INVOKE_CHANNELS ?? [];
  check('W1-no-raw-proxy', 'skill:list 不再是 runtime proxy 裸代理（源+产物双读：put(\'skill:list\', proxy(…) 接线形状零命中）',
    !srcIpc.includes("put('skill:list', proxy(") && !outIpc.includes("'skill:list', runtimeProxy") && !outIpc.includes("put('skill:list', proxy("),
    `src=${!srcIpc.includes("put('skill:list', proxy(")}`);
  check('W2-channels-unchanged', 'skill:list/read-file/save-file 三通道原位；现行白名单全表 125 项',
    invokeChannels.includes('skill:list') && invokeChannels.includes('skill:read-file') && invokeChannels.includes('skill:save-file') && invokeChannels.length === 125,
    `len=${invokeChannels.length}`);
  // 字段对齐 W3：main 内联 SkillListItem 声明（ipc/skills-authoring.ts）与 shared/ds-gui-api*.ts SkillListItem 键集一致。
  const sharedSrc = [read(join(SHELL, 'src', 'shared', 'ds-gui-api.ts')), read(join(SHELL, 'src', 'shared', 'ds-gui-api-types.ts'))].join('\n');
  const sharedMatch = sharedSrc.match(/export type SkillListItem = \{([\s\S]*?)\};?/);
  const sharedKeys = sharedMatch
    ? [...sharedMatch[1].matchAll(/(?:^|[;\n])\s*(\w+)\??\s*:/gm)].map((m) => m[1])
    : [];
  const mainMatch = srcIpc.match(/type SkillListItem = \{([\s\S]*?)\};/);
  const mainKeys = mainMatch
    ? [...mainMatch[1].matchAll(/(?:^|[;\n])\s*(\w+)\??\s*:/gm)].map((m) => m[1])
    : [];
  check('W3-field-parity', 'main 内联 SkillListItem 与 shared/ds-gui-api*.ts 正本键集逐字段一致（防止漂移）',
    sharedKeys.length > 0 && JSON.stringify(sharedKeys) === JSON.stringify(mainKeys),
    `shared=[${sharedKeys}] main=[${mainKeys}]`);
}

// ---------------------------------------------------------------------------
// 2) 合成 home + 合成技能树（USERPROFILE/HOME 指向 temp；真实家目录零接触）
// ---------------------------------------------------------------------------
console.log('== 2) synthetic home + skill tree ==');
const SYNTH = mkdtempSync(join(tmpdir(), 'juscite-probe-48-'));
const SYNTH_HOME = join(SYNTH, 'home');
const SYNTH_WS = join(SYNTH, 'ws');
const mk = (p) => mkdirSync(p, { recursive: true });
mk(join(SYNTH_HOME, '.juscite', 'skills', 'legal-notes'));
mk(join(SYNTH_HOME, '.juscite', 'skills', 'bare-skill'));
mk(join(SYNTH_HOME, '.agents', 'skills', 'agents-tpl'));
mk(join(SYNTH_WS, 'skills', 'project-writer'));
mk(join(SYNTH_WS, '.agents', 'skills', 'project-agent'));
mk(join(SYNTH_HOME, '.juscite', 'skills', 'not-a-skill-dir')); // 目录无 SKILL.md -> 不入列
writeFileSync(join(SYNTH_HOME, '.juscite', 'skills', 'loose-file.txt'), 'plain file, must be skipped', 'utf8');
writeFileSync(join(SYNTH_HOME, '.juscite', 'skills', 'legal-notes', 'SKILL.md'),
  '---\nname: 法律笔记\n描述占位行\ndescription: 合成技能-法律笔记描述\n---\n# 正文\n', 'utf8');
writeFileSync(join(SYNTH_HOME, '.juscite', 'skills', 'bare-skill', 'SKILL.md'), '# 裸技能（无 frontmatter）\n', 'utf8');
writeFileSync(join(SYNTH_HOME, '.agents', 'skills', 'agents-tpl', 'SKILL.md'), '# agents 家目录技能\n', 'utf8');
writeFileSync(join(SYNTH_WS, 'skills', 'project-writer', 'SKILL.md'), '# 工作区 skills 技能\n', 'utf8');
writeFileSync(join(SYNTH_WS, '.agents', 'skills', 'project-agent', 'SKILL.md'), '# 工作区 .agents 技能\n', 'utf8');

process.env.USERPROFILE = SYNTH_HOME;
process.env.HOME = SYNTH_HOME;

// ---------------------------------------------------------------------------
// 3) 真编译产物 buildHandlers —— 三通道行为
// ---------------------------------------------------------------------------
console.log('== 3) buildHandlers(HEAD build) skill channels ==');
const { buildHandlers } = await import(pathToFileURL(join(SHELL_BUILD, 'main', 'ipc.js')).href);
// ctx 仅在 handler 调用期触达；P7 的 runtime:request 需要 logs+runtime 两个最小桩
//（stub 返回值原样透传=proxy 裸契约检查不受影响；技能三通道不触达 runtime）。
const handlers = buildHandlers({
  logs: { append: () => {} },
  runtime: { request: async () => ({ ok: false, status: 503, body: '{"probe":"stub"}' }) }
});
const invoke = (channel, payload) => handlers.get(channel)(payload);
const HOME_SKILLS = join(SYNTH_HOME, '.juscite', 'skills');

// --- P1 list envelope：shared SkillListResult 形状（原缺陷负向钉） ----------
console.log('== P1 list envelope ==');
const listed = await invoke('skill:list', { workspaceRoot: SYNTH_WS });
check('P1a-envelope', 'skill:list 返回 {ok:true, skills[], validationErrors[]}（非裸 {ok,status,body}）',
  listed && listed.ok === true && Array.isArray(listed.skills) && Array.isArray(listed.validationErrors)
    && !('status' in listed) && !('body' in listed),
  `keys=${listed ? Object.keys(listed) : 'null'}`);
check('P1b-no-throw-on-ve', 'renderer 消费面等价断言：result.validationErrors.length 可安全读取（原缺陷=直接 throw）',
  typeof listed.validationErrors.length === 'number', `len=${listed.validationErrors.length}`);

// --- P2 扫描结果逐字段 -------------------------------------------------------
console.log('== P2 scan contents ==');
const byId = new Map(listed.skills.map((s) => [s.id, s]));
check('P2a-four-roots', '四 root 技能全部入列（家×3+工作区×2，跳过无 SKILL.md 目录与散文件）',
  ['legal-notes', 'bare-skill', 'agents-tpl', 'project-writer', 'project-agent'].every((id) => byId.has(id))
    && !byId.has('not-a-skill-dir'),
  `ids=${[...byId.keys()].join(',')}`);
check('P2b-frontmatter', 'frontmatter name/description 解析（legal-notes=法律笔记/合成技能-法律笔记描述）',
  byId.get('legal-notes')?.name === '法律笔记' && byId.get('legal-notes')?.description === '合成技能-法律笔记描述',
  JSON.stringify(byId.get('legal-notes')));
check('P2c-fallback-name', '无 frontmatter 技能以目录名兜底（bare-skill）',
  byId.get('bare-skill')?.name === 'bare-skill', JSON.stringify(byId.get('bare-skill')));
check('P2d-scope', 'scope 归组：家目录=global、工作区=project',
  byId.get('legal-notes')?.scope === 'global' && byId.get('agents-tpl')?.scope === 'global'
    && byId.get('project-writer')?.scope === 'project' && byId.get('project-agent')?.scope === 'project',
  `legal=${byId.get('legal-notes')?.scope} project-writer=${byId.get('project-writer')?.scope}`);
check('P2e-user-installed', 'userInstalled 仅家目录 root（.juscite/.agents），工作区 root 无',
  byId.get('legal-notes')?.userInstalled === true && byId.get('agents-tpl')?.userInstalled === true
    && byId.get('project-writer')?.userInstalled === undefined && byId.get('project-agent')?.userInstalled === undefined,
  `legal=${byId.get('legal-notes')?.userInstalled} pw=${byId.get('project-writer')?.userInstalled}`);
check('P2f-entry-path', 'entryPath 相对 root 形如 <dir>/SKILL.md；root 为展开后绝对路径',
  byId.get('legal-notes')?.entryPath === 'legal-notes/SKILL.md' && byId.get('legal-notes')?.root === HOME_SKILLS,
  `entry=${byId.get('legal-notes')?.entryPath} root=${byId.get('legal-notes')?.root}`);
check('P2g-no-missing-root-errors', '缺省 root（工作区无 .agents/skills 之外的不存在目录）不产生 validationError',
  listed.validationErrors.length === 0, JSON.stringify(listed.validationErrors));

// --- P4 read-file envelope + 守卫 -------------------------------------------
console.log('== P4 read envelope ==');
const item = byId.get('legal-notes');
const readResult = await invoke('skill:read-file', { rootPath: item.root, entryPath: item.entryPath });
check('P4a-read-ok', 'skill:read-file 成功回执 {ok:true, path, content}（原缺陷=无 ok）',
  readResult?.ok === true && readResult.path === join(HOME_SKILLS, 'legal-notes', 'SKILL.md')
    && typeof readResult.content === 'string' && readResult.content.includes('法律笔记'),
  `keys=${Object.keys(readResult)} contentHead=${String(readResult?.content).slice(0, 20)}`);
let guardThrew = '';
try { await invoke('skill:read-file', { rootPath: item.root, entryPath: '../escape.md' }); } catch (e) { guardThrew = e instanceof Error ? e.message : String(e); }
check('P4b-guard-intact', '路径守卫原样（.. 逃逸 root 拒绝）', guardThrew.includes('escapes'), guardThrew.slice(0, 80));

// --- P5 save-file envelope + ~ 展开 ------------------------------------------
console.log('== P5 save envelope + tilde expansion ==');
const saveResult = await invoke('skill:save-file', { rootPath: '~/.juscite/skills', skillName: 'synth-skill-48', content: '# 合成保存\n' });
check('P5a-save-ok', 'skill:save-file 成功回执 {ok:true, path}（原缺陷=无 ok；UI 曾把已落盘判为失败）',
  saveResult?.ok === true && typeof saveResult.path === 'string',
  `keys=${Object.keys(saveResult ?? {})}`);
check('P5b-tilde-expanded', '字面 ~ root 展开到合成真实家目录（落盘位置=HOME_SKILLS/synth-skill-48/SKILL.md；原缺陷=字面 ~ 目录）',
  saveResult.path === join(HOME_SKILLS, 'synth-skill-48', 'SKILL.md')
    && readFileSync(join(HOME_SKILLS, 'synth-skill-48', 'SKILL.md'), 'utf8').includes('合成保存'),
  saveResult.path);

// --- P6 全链回环：list → save → refresh list → read（renderer 消费链等价） ----
console.log('== P6 round trip ==');
const relisted = await invoke('skill:list', { workspaceRoot: SYNTH_WS });
const savedItem = relisted.skills.find((s) => s.id === 'synth-skill-48');
const reread = savedItem ? await invoke('skill:read-file', { rootPath: savedItem.root, entryPath: savedItem.entryPath }) : null;
check('P6-round-trip', '保存后经 list 可见且按 item.root+entryPath 读回原文（列表失败/保存误判两缺陷同链复核）',
  Boolean(savedItem) && reread?.ok === true && reread.content.includes('合成保存'),
  `found=${Boolean(savedItem)} rereadOk=${reread?.ok}`);

// --- P7 runtime:request 契约零改动 -------------------------------------------
console.log('== P7 runtime:request untouched ==');
const raw = await invoke('runtime:request', { path: '/definitely-not-a-real-route-48', method: 'GET' });
check('P7-raw-contract', 'runtime:request 裸 RuntimeRequestResult 契约原样（{ok,status,body}；票面「通用 raw 契约不应随意改」）',
  raw && typeof raw.ok === 'boolean' && typeof raw.status === 'number' && typeof raw.body === 'string',
  `keys=${Object.keys(raw ?? {})}`);

process.exit(finish('probe-48-skill-ipc-envelope'));
