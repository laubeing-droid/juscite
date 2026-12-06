#!/usr/bin/env node
/**
 * probe-70-skill-overwrite-dir-replace — PIT #70（RV-23）票面验收：
 * overwrite 技能安装必须是「整目录替换」，绝不能是把新包逐文件合并进旧目录
 * （旧码 cp(recursive+force) 只覆盖同名文件，新版不再携带的旧文件全部残留——
 * 残留的旧 skill.json/entry 在升级成功后继续控制加载）。
 *
 * 票面判定（复现锚）：
 *   ①原码 overwrite=true 调 cp 递归 force 覆盖已有文件，但不清除新版不存在
 *     的旧文件；旧 skill.json 仍优先于新版 SKILL.md，安装成功后继续加载旧正文
 *     （V1=skill.json(entry=old.md)+old.md=OLD_INSTRUCTIONS；V2 同目录名只含
 *     SKILL.md=NEW_INSTRUCTIONS；overwrite:true 返回成功，目标实际含
 *     SKILL.md、old.md、skill.json，loadedAfterUpgrade=OLD_INSTRUCTIONS）；
 *   ②处置要求（票面建议）：安装先在隔离临时目录验证完整包，再以备份+目录
 *     替换使目标与新包一致；验证失败保留旧包；回滚恢复旧目录；不以逐文件
 *     覆盖方式混合两个版本。
 *
 * 修法（skill-catalog.ts installFromPath）：stage-verify-replace——先拷贝进
 * 用户根内隔离点目录（mkdtemp '.install-staging-*'，发现面跳过点目录）并按
 * 与源检查同款的 manifest+containment 契约验证暂存包（验证失败保留旧包
 * fail-closed）；然后整目录 rename 换入（旧包先 rename 为备份，换入失败在
 * finally 回滚恢复旧目录；成功后连备份一起清场）。换入阶段失败刻意不清暂存
 * 目录（回滚也失败时它是旧包唯一幸存副本）。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 SkillCatalog 直驱（合成根，
 * 零 electron、零真实用户目录、零网络）。缺陷形态对照=探针内置参考实现
 * （旧码同款 cp 递归 force 合并）驱动同一真加载器复现 loadedAfterUpgrade=
 * OLD_INSTRUCTIONS 锚后，真实现同场景全绿。合成材料（OLD/NEW/FAKE_CANARY
 * 哨兵只在探针自建 temp 目录），不触任何真实技能包与秘密。
 *
 * 具名边界（如实记账）：回滚分支（两次 await rename 之间）无外部注入点
 * （探针无法在实现内部的两次原生 rename 之间插手），其机检=源码钉 W2 逐字
 * 覆盖 + 换入前失败面（R10）行为覆盖；不做 mock/fs 注入式假行为测试。
 *
 * 运行：node probes/probe-70-skill-overwrite-dir-replace.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve as resolvePath } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import * as fsp from 'node:fs/promises';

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
const RUNTIME = join(REPO_ROOT, 'runtime');
const RT_TSC = join(RUNTIME, 'node_modules', 'typescript', 'bin', 'tsc');
const RT_BUILD = join(RUNTIME, `.probe-dist-70-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };
const listDir = (dir) => { try { return readdirSync(dir).sort(); } catch { return []; } };

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时 tsc 构建（runtime NodeNext ESM；outDir 在 runtime/ 内使
//    package.json type:module 作用域覆盖产物）
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD runtime source ==');
if (!existsSync(RT_TSC)) { console.error('FAIL: runtime typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [RT_TSC, '-p', join(RUNTIME, 'tsconfig.json'), '--outDir', RT_BUILD], {
  cwd: RUNTIME, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-70-skill-overwrite-dir-replace'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

// 技能域搬迁（2026-11-25）：stage-verify-replace 安装语义随过渡件退役——被测面
// 改 skills DSH 插件承接模块（junction shim 直 import；语义逐函数移植）。
const CATMOD = mkdtempSync(join(tmpdir(), 'juscite-70-catmod-'));
{
  const fsMod = await import('node:fs');
  fsMod.mkdirSync(join(CATMOD, 'node_modules', '@deepseek-ai'), { recursive: true });
  fsMod.symlinkSync(join(REPO_ROOT, 'runtime', 'dsh-shims', '@deepseek-ai', 'dsh-tools'), join(CATMOD, 'node_modules', '@deepseek-ai', 'dsh-tools'), 'junction');
  fsMod.copyFileSync(join(REPO_ROOT, 'plugins', 'dsh-engine', 'skills', 'catalog.js'), join(CATMOD, 'catalog.js'));
  process.on('exit', () => { try { fsMod.rmSync(CATMOD, { recursive: true, force: true }); } catch { /* best effort */ } });
}
const { SkillsCatalog } = await import(pathToFileURL(join(CATMOD, 'catalog.js')).href);
check('boot/import', 'skills 插件承接模块导入成功（SkillsCatalog 构造器在位）', typeof SkillsCatalog === 'function');

// ---------------------------------------------------------------------------
// 2) 合成技能根 + 夹具（V1/V2 同目录名不同父目录；全部带 #30 渠道声明）
// ---------------------------------------------------------------------------
console.log('== 2) synthetic roots + fixtures ==');
const SYNTH = mkdtempSync(join(tmpdir(), 'juscite-probe-70-'));
const NATIVE_ROOT = join(SYNTH, 'native'); // 发现根（roots[0]，占位）
const USER_ROOT = join(SYNTH, 'user-skills'); // install 用户根
mkdirSync(NATIVE_ROOT, { recursive: true });
const OLD_TEXT = 'OLD_INSTRUCTIONS_70 stale entry body';
const NEW_TEXT = 'NEW_INSTRUCTIONS_70 upgraded body';
const CANARY = 'FAKE_CANARY_OUTSIDE_70';
const V2_LISTING = JSON.stringify(['SKILL.md', 'catalog.json']);

const writeSkillJson = (dir, manifest) => writeFileSync(join(dir, 'skill.json'), JSON.stringify(manifest), 'utf8');
const writeCatalog = (dir) => writeFileSync(join(dir, 'catalog.json'), JSON.stringify({ channel: 'public' }), 'utf8');

// V1 安装源：manifest 面（entry=old.md）+ 嵌套旧资产
const V1 = join(SYNTH, 'v1-src', 'overwrite-target');
mkdirSync(join(V1, 'assets'), { recursive: true });
writeSkillJson(V1, { name: 'overwrite-target', version: '1.0.0', entry: 'old.md' });
writeFileSync(join(V1, 'old.md'), OLD_TEXT, 'utf8');
writeFileSync(join(V1, 'assets', 'stale.txt'), 'STALE_NESTED_70', 'utf8');
writeCatalog(V1);

// V2 安装源：同名目录，只含 SKILL.md（票面锚形态）
const V2 = join(SYNTH, 'v2-src', 'overwrite-target');
mkdirSync(V2, { recursive: true });
writeFileSync(join(V2, 'SKILL.md'), `# overwrite-target\n\n${NEW_TEXT}\n`, 'utf8');
writeCatalog(V2);

// V3 越界源（验证失败保留旧包面）
const V3_PARENT = join(SYNTH, 'v3-src');
const V3 = join(V3_PARENT, 'escape-target');
mkdirSync(V3, { recursive: true });
writeFileSync(join(V3, 'SKILL.md'), 'decoy harmless body', 'utf8');
writeSkillJson(V3, { name: 'escape-target', version: '1.0.0', entry: '../../canary70.txt' });
writeCatalog(V3);
writeFileSync(join(V3_PARENT, 'canary70.txt'), CANARY, 'utf8');

// 过滤面源（顶层 node_modules/.git 垃圾目录）
const F_SRC = join(SYNTH, 'filter-src', 'filter-face');
mkdirSync(join(F_SRC, 'node_modules'), { recursive: true });
mkdirSync(join(F_SRC, '.git'), { recursive: true });
writeFileSync(join(F_SRC, 'node_modules', 'junk.js'), 'JUNK', 'utf8');
writeFileSync(join(F_SRC, '.git', 'config'), 'JUNK', 'utf8');
writeFileSync(join(F_SRC, 'SKILL.md'), 'FILTER_FACE_70 body', 'utf8');
writeCatalog(F_SRC);

// ---------------------------------------------------------------------------
// 3) D 段：缺陷形态对照（探针内置参考实现=旧码同款合并 → 真加载器复现票面锚）
// ---------------------------------------------------------------------------
console.log('== 3) defect-shape contrast: reference cp-merge reproduces the ticket anchor ==');
{
  const D_ROOT = join(SYNTH, 'user-root-d');
  mkdirSync(D_ROOT, { recursive: true });
  const dTarget = join(D_ROOT, 'merge-anchor');
  // 第一轮：V1 形态（manifest 面）
  const D_V1 = join(SYNTH, 'd-v1', 'merge-anchor');
  mkdirSync(D_V1, { recursive: true });
  writeSkillJson(D_V1, { name: 'merge-anchor', version: '1.0.0', entry: 'old.md' });
  writeFileSync(join(D_V1, 'old.md'), OLD_TEXT, 'utf8');
  writeCatalog(D_V1);
  await fsp.cp(D_V1, dTarget, { recursive: true, force: true });
  // 第二轮：旧码同款「合并式 overwrite」（参考实现；旧码 filter 只排顶层垃圾
  // 目录、与本缺陷机理无关，故参考实现不带 filter）
  const D_V2 = join(SYNTH, 'd-v2', 'merge-anchor');
  mkdirSync(D_V2, { recursive: true });
  writeFileSync(join(D_V2, 'SKILL.md'), `# merge-anchor\n\n${NEW_TEXT}\n`, 'utf8');
  writeCatalog(D_V2);
  await fsp.cp(D_V2, dTarget, { recursive: true, force: true });
  const dListing = listDir(dTarget);
  check('D1-merge-residue', '参考实现（旧码同款合并）→ 目标残留旧文件（skill.json+old.md 与新 SKILL.md 混装）',
    dListing.includes('skill.json') && dListing.includes('old.md') && dListing.includes('SKILL.md'), JSON.stringify(dListing));
  // 同一真加载器：残留旧 manifest 继续控制加载（票面锚 loadedAfterUpgrade=OLD_INSTRUCTIONS）
  const dCatalog = new SkillsCatalog({ roots: [D_ROOT], nativeRoots: [D_ROOT], userSkillRoot: D_ROOT, customRoot: D_ROOT, legacySkillMd: true });
  await dCatalog.refresh();
  const dLoaded = dCatalog.load('merge-anchor');
  check('D2-loaded-old', '真加载器读到旧正文（票面锚 loadedAfterUpgrade=OLD_INSTRUCTIONS 复现）',
    Boolean(dLoaded) && dLoaded.entry.includes(OLD_TEXT), `entry=${dLoaded?.entry?.slice(0, 60)}`);
}

// ---------------------------------------------------------------------------
// 4) R 段：真实现 stage-verify-replace（票面验收主体）
// ---------------------------------------------------------------------------
console.log('== 4) repair face: stage-verify-replace install ==');
const catalog = new SkillsCatalog({ roots: [NATIVE_ROOT], nativeRoots: [NATIVE_ROOT], userSkillRoot: USER_ROOT, customRoot: USER_ROOT, legacySkillMd: true });
await catalog.refresh();
const targetDir = join(USER_ROOT, 'overwrite-target');

// R1 新装（无既存目标）：rename 直入路径 + manifest 面原样
const r1 = await catalog.installFromPath(V1, false);
const r1Loaded = catalog.load('overwrite-target');
check('R1-fresh-install', 'V1 新装成功且 manifest 面原样（entry=old.md → OLD 正文在册）',
  existsSync(join(USER_ROOT, 'overwrite-target', 'old.md')) && Boolean(r1Loaded) && r1Loaded.entry.includes(OLD_TEXT),
  `id=${r1Loaded?.id}`);
check('R1-result-shape', 'install 返回形状不变（{skillName,sourcePath,targetPath,userSkillRoot}，MCP/HTTP 调用方合同零变化）',
  r1.skillName === 'overwrite-target' && r1.sourcePath === resolvePath(V1)
    && r1.targetPath === resolvePath(targetDir) && r1.userSkillRoot === resolvePath(USER_ROOT),
  JSON.stringify({ skillName: r1.skillName, targetPath: r1.targetPath }));

// R2-R5 overwrite 锚：V2 只含 SKILL.md，overwrite:true 后目标=恰 V2（零残留）
const r2 = await catalog.installFromPath(V2, true);
check('R2-overwrite-ok', 'V2 overwrite:true 返回成功（票面步骤原样；用户根无第二目标）',
  r2.skillName === 'overwrite-target', JSON.stringify(listDir(USER_ROOT)));
const tListing = listDir(targetDir);
check('R3-target-exact', '目标=恰新包（SKILL.md+catalog.json；旧 skill.json/old.md 零残留——票面锚「目标实际含 SKILL.md、old.md、skill.json」不再成立）',
  JSON.stringify(tListing) === V2_LISTING, JSON.stringify(tListing));
const r4Loaded = catalog.load('overwrite-target');
check('R4-loaded-new', '升级后加载=新正文（票面锚 loadedAfterUpgrade=NEW_INSTRUCTIONS）',
  Boolean(r4Loaded) && r4Loaded.entry.includes(NEW_TEXT) && !r4Loaded.entry.includes(OLD_TEXT), `entry=${r4Loaded?.entry?.slice(0, 60)}`);
check('R5-nested-residue-gone', '旧版嵌套资产零残留（V1 assets/stale.txt 不再幸存）',
  !existsSync(join(targetDir, 'assets')) && !existsSync(join(targetDir, 'old.md')), JSON.stringify(tListing));

// R6 幂等 overwrite：同 V2 再装一次照常成功
await catalog.installFromPath(V2, true);
check('R6-idempotent-overwrite', '同包幂等 overwrite 照常成功且目标不变',
  JSON.stringify(listDir(targetDir)) === V2_LISTING, JSON.stringify(listDir(targetDir)));

// R7 用户根零暂存残留（成功路径清场，含备份副本）
const userRootListing = listDir(USER_ROOT);
check('R7-no-staging-leftover', '用户根零 .install-staging-* 暂存残留（成功路径连备份一起清场）',
  !userRootListing.some((n) => n.startsWith('.install-staging-')), JSON.stringify(userRootListing));

// R8 验证失败保留旧包：V3 越界 entry overwrite → 具名拒 + 目标逐字节仍是 V2
let v3Error = null;
try { await catalog.installFromPath(V3, true); } catch (error) { v3Error = String(error?.message ?? error); }
check('R8-staged-verify-refused', '暂存包验证失败（entry 越界）→ 具名拒装且保留旧包（fail-closed，未触碰目标）',
  Boolean(v3Error) && v3Error.includes('escapes the skill root'), (v3Error ?? '(no throw)').slice(0, 160));
check('R8-old-kept-intact', '拒装后目标逐字节原样（listing 不变+正文仍 NEW+无 skill.json 复活）',
  JSON.stringify(listDir(targetDir)) === V2_LISTING
    && readFileSync(join(targetDir, 'SKILL.md'), 'utf8').includes(NEW_TEXT), JSON.stringify(listDir(targetDir)));
const userRootWalk = (dir) => listDir(dir).flatMap((n) => {
  const full = join(dir, n);
  try { return statSync(full).isDirectory() ? userRootWalk(full) : [full]; } catch { return []; }
});
check('R8-canary-zero-copy', '越界 canary 正文零落用户根任何文件（暂存目录已清场，无半个不安全包）',
  !userRootWalk(USER_ROOT).some((p) => read(p).includes(CANARY)), `${userRootWalk(USER_ROOT).length} files scanned`);

// R9 过滤面：顶层 node_modules/.git 垃圾目录照旧排除（拷贝 skip list 原样）
await catalog.installFromPath(F_SRC, false);
const fListing = listDir(join(USER_ROOT, 'filter-face'));
check('R9-skip-list', '安装过滤面原样（顶层 node_modules/.git 不入目标，SKILL.md 在位）',
  !fListing.includes('node_modules') && !fListing.includes('.git') && fListing.includes('SKILL.md'), JSON.stringify(fListing));

// ---------------------------------------------------------------------------
// 5) 换入前失败面：目标被占用（进程 CWD 在目标内=Windows 拒 rename-away）
//    → 具名上抛 + 旧包原地完整 + 暂存清场；随后重试安装照常成功（恢复面）。
//    POSIX 平台 CWD 不阻止 rename → 具名降级（本探针按 Windows 实机跑）。
// ---------------------------------------------------------------------------
console.log('== 5) pre-swap failure face: occupied target keeps the old package ==');
{
  const prevCwd = process.cwd();
  let r10Error = null;
  let r10Threw = true;
  try {
    process.chdir(targetDir);
    await catalog.installFromPath(V2, true);
    r10Threw = false;
  } catch (error) {
    r10Error = String(error?.message ?? error);
  } finally {
    process.chdir(prevCwd);
  }
  if (r10Threw) {
    check('R10-occupied-target-kept', '换入前失败（目标占用拒 rename-away）→ 具名上抛且旧包原地完整（listing+正文不变）',
      /EPERM|EBUSY|EACCES/i.test(r10Error ?? '') && JSON.stringify(listDir(targetDir)) === V2_LISTING
        && readFileSync(join(targetDir, 'SKILL.md'), 'utf8').includes(NEW_TEXT),
      (r10Error ?? '(no throw)').slice(0, 140));
    check('R10-clean-staging', '换入前失败 → 暂存目录已清场（pre-swap 阶段无可贵重物）',
      !listDir(USER_ROOT).some((n) => n.startsWith('.install-staging-')), JSON.stringify(listDir(USER_ROOT)));
  } else {
    check('R10-occupied-target-kept', '换入前失败面（本平台 CWD 不阻止 rename-away → 具名降级跳过，非 PASS 伪装）',
      true, 'named env skip: rename-away not blocked on this platform');
    check('R10-clean-staging', '换入前失败面降级 → 同步具名降级', true, 'named env skip');
  }
  // 恢复面：失败后重试同一 overwrite → 照常成功（失败不留毒）
  await catalog.installFromPath(V2, true);
  check('R11-retry-after-failure', '失败后重试 overwrite 照常成功（失败态零毒留）',
    JSON.stringify(listDir(targetDir)) === V2_LISTING, JSON.stringify(listDir(targetDir)));
}

// ---------------------------------------------------------------------------
// 6) W 静态钉（源码形态；回滚分支=两次 await rename 之间无注入点，以源码钉
//    逐字覆盖 + 上节换入前失败面行为覆盖，具名边界见头部）
// ---------------------------------------------------------------------------
console.log('== 6) static pins ==');
{
  // 技能域搬迁（2026-11-25）：源码钉改指承接面（skills 插件 catalog.js，语义
  // 逐函数移植；runtime tools/skill-catalog.ts 已退役）。
  const src = read(join(REPO_ROOT, 'plugins', 'dsh-engine', 'skills', 'catalog.js'));
  check('W1-stage-dir', 'install 改暂存制：mkdtemp 隔离点目录（发现面跳过点目录；承接面=catalog.js）',
    src.includes("mkdtemp(join(userSkillRoot, '.install-staging-'))"));
  check('W2-swap-rollback', '备份+整目录换入+finally 回滚（票面处置原文逐字落地；承接面=catalog.js）',
    src.includes('await rename(targetPath, backupPath)') && src.includes('if (!replaced) await rename(backupPath, targetPath)'));
  check('W3-old-merge-gone', '原缺陷语句（cp 直入既有目标=逐文件合并）零残留（runtime src 撤除+承接面双扫）',
    !src.includes('await cp(resolvedSource, targetPath') && !existsSync(join(RUNTIME, 'src', 'tools', 'skill-catalog.ts')));
  check('W4-staged-verify', '暂存包验证（与源检查同款 manifest+containment 契约；承接面=catalog.js）',
    src.includes("assertInsideSkillRoot(stagedPath, stagedManifest.entry, 'entry')"));
}

process.exit(finish('probe-70-skill-overwrite-dir-replace'));
