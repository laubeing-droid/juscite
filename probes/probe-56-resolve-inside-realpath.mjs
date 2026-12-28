#!/usr/bin/env node
/**
 * probe-56-resolve-inside-realpath — PIT #56（RV-09）票面验收：工作区路径守卫
 * 双面化（词法 + 真实路径），跨 Windows 卷与根内符号链接/junction 不再读写到
 * 根外。
 *
 * 票面判定（复现锚）：
 *  ①词法跨卷：win32 relative('C:\\workspace','D:\\external\\note.txt') 返回
 *    绝对路径，原码无 isAbsolute 检查 → 跨卷读写放行；
 *  ②真实路径：fs 读写跟随符号链接/junction，根内 link → 根外文件被真 handler
 *    读出并改写（workspace/shortcut/external.txt 锚）；
 *  ③处置要求：词法校验拒绝绝对 relative 结果且仅拒绝完整 .. 段；结合 realpath
 *    校验已存在目标/最近存在祖先；合法工作区跨平台回归。
 *
 * 修法（shell-source/src/main/files.ts）：resolveInside 双面——escapesBoundary
 * （isAbsolute(rel) 拒=跨卷、完整 .. 段拒、..keep 合法名不误伤）+realLocation
 * （已存在目标 realpath；不存在目标上溯最近存在祖先 realpath+词法余段=首跑
 * 未建根不误伤）；守卫即用即查（node 同步 fs 无 openat/O_NOFOLLOW，TOCTOU
 * 残窗具名边界）。
 *
 * 被测面：HEAD 源码临时 tsc 构建（shell tsconfig.node，CommonJS）→ 真编译产物
 * WorkspaceFiles/resolveInside 直驱（合成根；electron 依赖在 node 下退化为
 * 字符串零 API 调用，probe-54 同姿态）。Windows junction 创建免管理员。
 * 合成材料，零真实资料，零网络。
 *
 * 运行：node probes/probe-56-resolve-inside-realpath.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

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
const SHELL_BUILD = join(SHELL, `.probe-build-56-shell-${process.pid}`);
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
  try { rmSync(SHELL_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-56-resolve-inside-realpath'));
}
process.on('exit', () => { try { rmSync(SHELL_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const { createRequire } = await import('node:module');
const _mod = createRequire(import.meta.url)('node:module');
const _origLoad = _mod._load;
_mod._load = function (req, parent, isMain) {
  if (req === 'electron') return { shell: { trashItem: async (p) => rmSync(p, { recursive: true, force: true }) } };
  return _origLoad.call(this, req, parent, isMain);
};
const { resolveInside, WorkspaceFiles, PathGuardError } = await import(pathToFileURL(join(SHELL_BUILD, 'main', 'files.js')).href);
check('boot/import', '真编译产物 files.js 导入成功（resolveInside/WorkspaceFiles/PathGuardError）',
  typeof resolveInside === 'function' && typeof WorkspaceFiles === 'function' && typeof PathGuardError === 'function');

// ---------------------------------------------------------------------------
// 2) 合成根 + 根外 canary + junction
// ---------------------------------------------------------------------------
console.log('== 2) synthetic roots ==');
const SYNTH = mkdtempSync(join(tmpdir(), 'juscite-probe-56-'));
const ROOT = join(SYNTH, 'workspace');
const OUTSIDE = join(SYNTH, 'outside');
mkdirSync(ROOT, { recursive: true });
mkdirSync(OUTSIDE, { recursive: true });
const CANARY = 'FAKE_OUTSIDE_CANARY_56';
writeFileSync(join(OUTSIDE, 'external.txt'), CANARY, 'utf8');
writeFileSync(join(ROOT, 'inside.md'), '# inside doc INSIDE_OK_56\n', 'utf8');
// 根内 junction → 根外目录（Windows junction 免管理员；非 Windows 退目录符号链接）
let linkReady = false;
try {
  symlinkSync(OUTSIDE, join(ROOT, 'shortcut'), 'junction');
  linkReady = true;
} catch {
  try { symlinkSync(OUTSIDE, join(ROOT, 'shortcut'), 'dir'); linkReady = true; } catch { /* 具名降级 */ }
}
check('F/link-fixture', '根内 junction/symlink 夹具就位（免管理员 junction 优先）', linkReady, join(ROOT, 'shortcut'));

const files = new WorkspaceFiles(() => ROOT, () => {});
const throwsGuard = (fn) => {
  try {
    fn();
    return null;
  } catch (error) {
    return error instanceof PathGuardError ? error : { notGuard: String(error?.message ?? error) };
  }
};

// ---------------------------------------------------------------------------
// 3) R 段：读面——junction 透根读取拒绝（票面锚）
// ---------------------------------------------------------------------------
console.log('== 3) R: read face ==');
{
  const err = throwsGuard(() => files.readText('shortcut/external.txt'));
  check('R1-junction-read-refused', '票面锚：经根内 junction 读根外文件 → 守卫拒绝（原缺陷=读出 canary）',
    Boolean(err) && !err.notGuard && /real location/.test(err.message), String(err?.message ?? '(no throw)').slice(0, 160));
  const stillThere = read(join(OUTSIDE, 'external.txt')) === CANARY;
  check('R2-outside-intact', '根外 canary 原样（零读取副作用）', stillThere);

  const ok = files.readText('inside.md');
  check('R3-positive-control', '正对照：根内普通文件读取原样', ok.content.includes('INSIDE_OK_56') && !ok.truncated);
}

// ---------------------------------------------------------------------------
// 4) W 段：写面——junction 透根写入拒绝 + 跨卷词法拒绝
// ---------------------------------------------------------------------------
console.log('== 4) W: write face + cross-volume ==');
{
  const err = throwsGuard(() => files.writeText('shortcut/external.txt', 'OVERWRITTEN_56'));
  check('W1-junction-write-refused', '经根内 junction 写根外文件 → 守卫拒绝（原缺陷=改写外部文件）',
    Boolean(err) && !err.notGuard && /real location/.test(err.message), String(err?.message ?? '(no throw)').slice(0, 160));
  check('W2-outside-unmodified', '根外文件内容原样（原缺陷=被改写）', read(join(OUTSIDE, 'external.txt')) === CANARY);

  // 跨卷：选一个与合成根不同盘符的卷（win32 relative 返回绝对路径=词法面拒）
  const rootDrive = parse(ROOT).root.toUpperCase();
  const otherDrive = rootDrive === 'C:\\' ? 'D:\\' : 'C:\\';
  const crossTarget = join(otherDrive, 'juscite-probe-56-external', 'note.txt');
  const err2 = throwsGuard(() => resolveInside(ROOT, crossTarget));
  check('W3-cross-volume-lexical', `跨卷绝对 target（${otherDrive}）→ 词法拒绝（原缺陷=win32 relative 返回绝对路径放行，票面 win32 纯逻辑锚）`,
    Boolean(err2) && !err2.notGuard && /escapes the workspace root/.test(err2.message) && !/real location/.test(err2.message), String(err2?.message ?? '(no throw)').slice(0, 160));

  // 词法回归：.. 逃逸仍拒（两代守卫一致面）
  const err3 = throwsGuard(() => resolveInside(ROOT, '..\\..\\escape.txt'));
  check('W4-dotdot-still-refused', '词法 .. 段逃逸仍拒（原语义回归）', Boolean(err3) && !err3.notGuard);

  // 修正面：..keep 合法名不误伤（原 startsWith('..') 过拒）
  const dotkeep = resolveInside(ROOT, '..keep.md');
  check('W5-dotdot-name-legal', '`..keep.md` 合法名不误伤（仅完整 .. 段拒，票面处置原文）', dotkeep === join(ROOT, '..keep.md'), dotkeep);

  // 根外普通文件直接写（走 resolvePath→resolveInside）同拒
  const err4 = throwsGuard(() => files.writeText(join(OUTSIDE, 'attack.txt'), 'X'));
  check('W6-outside-direct-write', '根外绝对路径直写 → 拒（同卷绝对 .. 段）', Boolean(err4) && !err4.notGuard);
  check('W7-no-attack-file', '根外零新建文件（写入未发生）', !existsSync(join(OUTSIDE, 'attack.txt')));
}

// ---------------------------------------------------------------------------
// 5) D/F 段：删除面 + 根内链接（realpath 在根内=允许）+ 首跑面
// ---------------------------------------------------------------------------
console.log('== 5) D/F: delete face, inside-inside link, first-run root ==');
{
  // 删除面：junction 本体可被删（resolveInside 对目录本体 rel='' 词法过；
  // realpath 面：shortcut 自身 realpath=OUTSIDE=根外 → 拒——外部真目录绝不被清）
  let err = null;
  try { await files.delete('shortcut'); } catch (e) { err = e instanceof PathGuardError ? e : { message: String(e?.message ?? e), notGuard: true }; }
  check('D1-junction-delete-refused', '删除根内 junction → realpath 面拒绝（防 rm 透链接清根外树）',
    Boolean(err) && !err.notGuard && /real location/.test(err.message), String(err?.message ?? '(no throw)').slice(0, 160));
  check('D2-outside-survives', '根外目录与 canary 幸存', read(join(OUTSIDE, 'external.txt')) === CANARY);
  // 普通根内删除原样
  writeFileSync(join(ROOT, 'tmp-del.md'), 'x', 'utf8');
  const del = await files.delete('tmp-del.md');
  check('D3-normal-delete-ok', '根内普通文件删除原样（existed:true）', del.existed === true && !existsSync(join(ROOT, 'tmp-del.md')));

  // 根内链接 → 根内目录（realpath 留在根内=允许；link 政策=只拒出根，不一根切）
  const inDir = join(ROOT, 'nested');
  mkdirSync(inDir, { recursive: true });
  writeFileSync(join(inDir, 'n.md'), 'NESTED_OK_56', 'utf8');
  try { symlinkSync(inDir, join(ROOT, 'inside-link'), 'junction'); } catch { try { symlinkSync(inDir, join(ROOT, 'inside-link'), 'dir'); } catch { /* skip */ } }
  if (existsSync(join(ROOT, 'inside-link'))) {
    const viaLink = files.readText('inside-link/n.md');
    check('F1-inside-link-allowed', '根内→根内链接放行（realpath 留根内；政策=拒出根非拒一切链接）', viaLink.content === 'NESTED_OK_56', viaLink.content.slice(0, 40));
  } else {
    check('F1-inside-link-allowed', '根内链接夹具本机不可建（跳过并具名）', true, 'link fixture unavailable');
  }

  // 首跑面：root 不存在（用户目录尚未建工作区）→ writeText 正常（realLocation
  // 上溯最近存在祖先，不误伤首跑）
  const FRESH = join(SYNTH, 'fresh-root', 'deep');
  const freshFiles = new WorkspaceFiles(() => FRESH, () => {});
  const written = freshFiles.writeText('a.md', 'FIRST_RUN_OK_56');
  check('F2-first-run-write', '首跑面：root 未建时 writeText 正常落盘（上溯祖先 canonical 化不误伤）',
    written.path === join(FRESH, 'a.md') && read(join(FRESH, 'a.md')) === 'FIRST_RUN_OK_56', written.path);

  // 首跑根下链接逃逸仍拒（祖先 canonical 化不放过出根链接）
  const FRESH2 = join(SYNTH, 'fresh-root2');
  mkdirSync(join(FRESH2, 'ws'), { recursive: true });
  try { symlinkSync(OUTSIDE, join(FRESH2, 'ws', 'lk'), 'junction'); } catch { try { symlinkSync(OUTSIDE, join(FRESH2, 'ws', 'lk'), 'dir'); } catch { /* skip */ } }
  if (existsSync(join(FRESH2, 'ws', 'lk'))) {
    const err2 = throwsGuard(() => new WorkspaceFiles(() => join(FRESH2, 'ws'), () => {}).readText('lk/external.txt'));
    check('F3-first-run-link-refused', '首跑根下出根链接仍拒（最近存在祖先 canonical 化正确）', Boolean(err2) && !err2.notGuard, String(err2?.message ?? '(no throw)').slice(0, 120));
  } else {
    check('F3-first-run-link-refused', '首跑链接夹具本机不可建（跳过并具名）', true, 'link fixture unavailable');
  }
}

// ---------------------------------------------------------------------------
// 6) W 静态钉
// ---------------------------------------------------------------------------
console.log('== 6) static pins ==');
{
  const src = read(join(SHELL, 'src', 'main', 'files.ts'));
  check('S1-isabsolute-pin', '词法面拒绝对 relative 结果（isAbsolute(rel)，票面处置原文）', src.includes('isAbsolute(rel) || rel === \'..\' || rel.startsWith(`..${sep}`)'));
  check('S2-realpath-pin', 'realpath 面在位（realpathSync 最近存在祖先）', src.includes('function realLocation') && src.includes('realpathSync(probe)'));
  check('S3-old-check-gone', '原缺陷检查（startsWith(\'..\') 前缀过拒+无 isAbsolute）零残留', !src.includes("rel.startsWith('..') ||"));
  check('S4-real-face-in-guard', 'resolveInside 双面守卫（词法+realLocation 各一拒；3 处=定义 1+调用 2）', (src.match(/escapesBoundary\(/g) ?? []).length === 3, `occurrences=${(src.match(/escapesBoundary\(/g) ?? []).length}`);
}

process.exit(finish('probe-56-resolve-inside-realpath'));
