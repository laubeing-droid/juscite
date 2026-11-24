#!/usr/bin/env node
/**
 * probe-80-settings-group-merge — PIT #80（RV-33）票面验收：局部设置补丁的
 * AppSettingsPatch 分组合并语义。
 *
 * 票面判定：main `settings.patch()` 只对 `agents` 深合并，其余顶层键整块替换
 * ——renderer 选择写作工作区发 `{write: {activeWorkspaceRoot, workspaces}}`
 * 局部补丁后，持久文档里 `write.inlineCompletion`（补全参数）与
 * `write.defaultWorkspaceRoot` 被整块写丢（审计 synthetic-main 复现实锤）。
 * 同根因：`{claw: {channels}}` 会把 `claw.tasks` 写丢。
 *
 * 票面建议处置（本探针逐条机检）：
 *   ①write 组按分组合并（语义对齐 shared mergeWriteSettings；实现因 node
 *     tsconfig 图不可达 shared app-settings 图——keyboard-shortcuts 存量红点，
 *     #97 具名先例——而内联在 main/settings.ts）——仅改 activeWorkspaceRoot
 *     时 inlineCompletion 逐字节保留（票面回归要求，P6）；
 *   ②其余对象组（claw/schedule/provider/log/...）浅合并，组内未点名键保留，
 *     组内数组键仍整体替换（P3/P4）；
 *   ③agents 深合并行为不变（P7）；裸标量键整块替换不变（P8）；
 *   ④落盘持久文档同样保留（P2：读回 juscite-settings.json 文件本体断言）；
 *   ⑤全量 write 补丁仍整体生效（P5 归一化面）。
 *
 * 被测面：HEAD 源码临时 tsc 构建（shell node 面）→ 真编译产物
 * `main/settings.js` SettingsStore（temp userData，JUSCITE_KEYCHAIN_OFF=1
 * 明文回退分支；零 electron、零模型额度、合成键 sk-synth-80 / 合成路径 D:/synth-*）。
 * 运行：node probes/probe-80-settings-group-merge.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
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
const SHELL_BUILD = join(SHELL, `.probe-build-80-shell-${process.pid}`);

const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时 tsc 构建（shell node 面）
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD shell node-side source ==');
if (!existsSync(SHELL_TSC)) {
  console.error('FAIL: shell-source typescript missing');
  process.exit(1);
}
const build = spawnSync(process.execPath, [SHELL_TSC, '-p', join(SHELL, 'tsconfig.node.json'), '--outDir', SHELL_BUILD], {
  cwd: SHELL, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD shell node 面临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 800))) {
  try { rmSync(SHELL_BUILD, { recursive: true, force: true }); } catch {}
  process.exit(finish('probe-80-settings-group-merge'));
}
process.on('exit', () => { try { rmSync(SHELL_BUILD, { recursive: true, force: true }); } catch {} });

// ---------------------------------------------------------------------------
// 2) 真编译产物 SettingsStore 实例化（temp userData；明文回退分支）
// ---------------------------------------------------------------------------
process.env.JUSCITE_KEYCHAIN_OFF = '1'; // probe seam：强制明文落盘分支（settings.ts 具名）
const { SettingsStore } = await import(pathToFileURL(join(SHELL_BUILD, 'main', 'settings.js')).href);
const userData = mkdtempSync(join(tmpdir(), 'juscite-probe-80-'));
const logs = [];
const store = new SettingsStore(userData, (m) => logs.push(m));
check('boot/instantiate', 'SettingsStore 以 temp userData 真实例化（零 electron API）', typeof store.patch === 'function', userData);
const settingsPath = store.path;

// --- P1/P6 write 组：局部补丁不丢兄弟字段；仅改 activeWorkspaceRoot 时
//     inlineCompletion 逐字节保留（票面回归要求） ----------------------------
console.log('== P1/P6 write partial-patch semantics ==');
const WS_DEFAULT = 'D:/synth/ws-default-80';
const WS_ACTIVE = 'D:/synth/ws-active-80';
store.patch({
  write: {
    defaultWorkspaceRoot: WS_DEFAULT,
    inlineCompletion: { apiKey: 'sk-synth-80', debounceMs: 800, model: 'synth-model-80', enabled: true }
  }
});
const seeded = store.get().write;
check('P1a-seed', 'write 组种子补丁落位（defaultWorkspaceRoot+inlineCompletion）',
  seeded.defaultWorkspaceRoot === WS_DEFAULT && seeded.inlineCompletion?.apiKey === 'sk-synth-80',
  JSON.stringify(seeded).slice(0, 200));

const inlineBefore = JSON.stringify(store.get().write.inlineCompletion);
store.patch({ write: { activeWorkspaceRoot: WS_ACTIVE, workspaces: [WS_ACTIVE] } });
const after = store.get().write;
const inlineAfter = JSON.stringify(after.inlineCompletion);
check('P1b-default-kept', '局部补丁（仅 activeWorkspaceRoot/workspaces）后 defaultWorkspaceRoot 保留',
  after.defaultWorkspaceRoot === WS_DEFAULT, `got=${after.defaultWorkspaceRoot}`);
check('P6-inline-bytes', '票面回归：仅改 activeWorkspaceRoot 时 inlineCompletion 逐字节保留',
  inlineBefore === inlineAfter, inlineBefore === inlineAfter ? inlineAfter.slice(0, 120) : `before=${inlineBefore.slice(0, 120)} after=${inlineAfter.slice(0, 120)}`);
check('P1c-active-set', '局部补丁点名的 activeWorkspaceRoot/workspaces 确已生效',
  after.activeWorkspaceRoot === WS_ACTIVE && Array.isArray(after.workspaces) && after.workspaces.includes(WS_ACTIVE),
  `active=${after.activeWorkspaceRoot} workspaces=${JSON.stringify(after.workspaces)}`);

// --- P2 落盘持久文档同保留（读回文件本体） ----------------------------------
console.log('== P2 persisted document ==');
const persisted = JSON.parse(read(settingsPath) || '{}');
check('P2a-file-write-kept', '持久文件里 write.defaultWorkspaceRoot 与 inlineCompletion.apiKey 未被写丢',
  persisted.write?.defaultWorkspaceRoot === WS_DEFAULT && persisted.write?.inlineCompletion?.apiKey === 'sk-synth-80',
  `file keys=${Object.keys(persisted.write ?? {})}`);
check('P2b-file-not-wholesale', '持久文件里不存在「write 只剩补丁键」的整块覆盖态（#80 原缺陷形状负向钉）',
  !(persisted.write && Object.keys(persisted.write).length === 2 && 'activeWorkspaceRoot' in persisted.write && 'workspaces' in persisted.write),
  `file write keys=${Object.keys(persisted.write ?? {})}`);

// --- P3/P4 claw / schedule 组：浅合并，数组键整体替换 ------------------------
console.log('== P3/P4 claw/schedule group semantics ==');
store.patch({ claw: { channels: [{ id: 'synth-ch-80', provider: 'feishu' }] } });
const clawAfter = store.get().claw;
check('P3a-claw-tasks-kept', 'claw 局部补丁（channels）后 claw.tasks 保留（#80 同根因面）',
  Array.isArray(clawAfter.tasks), `claw keys=${Object.keys(clawAfter)}`);
check('P3b-claw-channels-replaced', 'claw 组内数组键 channels 整体替换为新数组',
  Array.isArray(clawAfter.channels) && clawAfter.channels.length === 1 && clawAfter.channels[0]?.id === 'synth-ch-80',
  JSON.stringify(clawAfter.channels));
check('P3c-claw-scalar-kept', 'claw 组内未点名标量（enabled=false 默认）保留',
  clawAfter.enabled === false, `enabled=${clawAfter.enabled}`);

store.patch({ schedule: { enabled: true, tasks: [{ id: 'synth-task-80' }] } });
const scheduleAfter = store.get().schedule;
check('P4a-schedule-merge', 'schedule 局部补丁后未点名键（internal.port 默认 8788）保留',
  scheduleAfter.internal?.port === 8788, `internal=${JSON.stringify(scheduleAfter.internal)}`);
check('P4b-schedule-array-replace', 'schedule 组内数组键 tasks 整体替换',
  Array.isArray(scheduleAfter.tasks) && scheduleAfter.tasks.length === 1 && scheduleAfter.tasks[0]?.id === 'synth-task-80',
  JSON.stringify(scheduleAfter.tasks));

// --- P5 全量 write 补丁仍生效（归一化面） ------------------------------------
console.log('== P5 full write patch ==');
store.patch({
  write: {
    defaultWorkspaceRoot: 'D:/synth/ws-full-80',
    activeWorkspaceRoot: 'D:/synth/ws-full-80',
    workspaces: ['D:/synth/ws-full-80'],
    inlineCompletion: { enabled: false, apiKey: 'sk-synth-80-full', debounceMs: 9999 }
  }
});
const full = store.get().write;
check('P5a-full-patch-applied', '全量 write 补丁字段生效',
  full.defaultWorkspaceRoot === 'D:/synth/ws-full-80' && full.inlineCompletion?.enabled === false && full.inlineCompletion?.apiKey === 'sk-synth-80-full',
  JSON.stringify(full).slice(0, 200));
check('P5b-no-main-normalize', 'main 侧不做归一化夹值（debounceMs 9999 原样透传；归一化是 renderer 面 shared normalizeWriteSettings 的职责，main 从未做）',
  full.inlineCompletion?.debounceMs === 9999, `debounceMs=${full.inlineCompletion?.debounceMs}`);

// --- P7 agents 深合并行为不变 ------------------------------------------------
console.log('== P7 agents unchanged ==');
const portBefore = store.get().agents.juscite.port;
const dataDirBefore = store.get().agents.juscite.dataDir;
store.patch({ agents: { juscite: { model: 'synth-m2-80' } } });
check('P7-agents-deep-merge', 'agents 深合并行为不变（model 换新、port/dataDir 保留）',
  store.get().agents.juscite.model === 'synth-m2-80'
    && store.get().agents.juscite.port === portBefore
    && store.get().agents.juscite.dataDir === dataDirBefore,
  `model=${store.get().agents.juscite.model}`);

// --- P8 裸标量键整块替换不变 --------------------------------------------------
console.log('== P8 scalar keys unchanged ==');
store.patch({ workspaceRoot: 'D:/synth/root-80' });
store.patch({ locale: 'zh' });
check('P8-scalar-replace', '裸标量键（workspaceRoot/locale）整块替换行为不变',
  store.get().workspaceRoot === 'D:/synth/root-80' && store.get().locale === 'zh',
  `workspaceRoot=${store.get().workspaceRoot} locale=${store.get().locale}`);

process.exit(finish('probe-80-settings-group-merge'));
