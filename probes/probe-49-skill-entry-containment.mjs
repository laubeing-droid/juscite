#!/usr/bin/env node
/**
 * probe-49-skill-entry-containment — PIT #49（RV-02）票面验收：技能
 * manifest.entry/assets 必须留在技能根内（词法 + 真实路径两面），审批摘要
 * 与实际加载正文同源（摘要=同一 manifest 解析出的同一 entry，不再恒读
 * SKILL.md 装饰面）。
 *
 * 票面判定（复现锚）：
 *   ①原码 loadSkillPackage resolve(root, manifest.entry) 无边界校验——
 *     entry=../../canary.txt 被读出根外（validationErrors=[]，审批摘要仍
 *     展示无害 SKILL.md）；
 *   ②处置要求：安装前与每次加载时校验 entry/assets 的规范路径及真实路径
 *     必须在技能根内；审批摘要复用实际 manifest 解析并读取同一 entry；
 *     已有不安全包具名拒载（不自动删除用户包）；回滚时保持越界拒绝。
 *
 * 修法（skill-catalog.ts + server/approval-gate.ts）：assertInsideSkillRoot
 * （词法：相对结果为绝对=Windows 跨卷拒/完整 `..` 段拒/`..keep` 合法名不误伤；
 * realpath：已存在目标或最近存在祖先的 realpath 留在根 realpath 内，
 * junction/symlink 跟出根=拒）接入 loadSkillPackage（entry+assets，违规=
 * 具名 validation error 拒载）、installFromPath（拷贝前置校验=用户根永不
 * 落出不安全包）、installSkillInstructionsPreview（manifestEntryPathForPreview
 * ——同一 parseManifest+同一 containment，读取前字节上限原样）。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 SkillCatalog 直驱（合成根，
 * 零 electron、零真实用户目录、零网络）；审批摘要面 installSkillInstructionsPreview
 * 直驱（MCP ask 装配线未动=W 静态钉）。合成材料（FAKE_CANARY 只在探针
 * 自建 temp 目录），不触任何真实技能包与秘密。
 *
 * 运行：node probes/probe-49-skill-entry-containment.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
const RUNTIME = join(REPO_ROOT, 'runtime');
const RT_TSC = join(RUNTIME, 'node_modules', 'typescript', 'bin', 'tsc');
const RT_BUILD = join(RUNTIME, `.probe-dist-49-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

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
  process.exit(finish('probe-49-skill-entry-containment'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

// 技能域搬迁（2026-11-25）：目录/安装语义面随 runtime 过渡件退役——SkillsCatalog
// 改 skills DSH 插件承接模块（junction shim 直 import；语义逐函数移植=同一判定
// 口径）；manifestEntryPathForPreview 随 approval-gate 预览缝件
// server/install-preview.js（runtime 大木作侧 PIT #49 口径真编译产物）。
const CATMOD = mkdtempSync(join(tmpdir(), 'juscite-49-catmod-'));
{
  mkdirSync(join(CATMOD, 'node_modules', '@deepseek-ai'), { recursive: true });
  symlinkSync(join(RUNTIME, 'dsh-shims', '@deepseek-ai', 'dsh-tools'), join(CATMOD, 'node_modules', '@deepseek-ai', 'dsh-tools'), 'junction');
  const { copyFileSync } = await import('node:fs');
  copyFileSync(join(REPO_ROOT, 'plugins', 'dsh-engine', 'skills', 'catalog.js'), join(CATMOD, 'catalog.js'));
}
process.on('exit', () => { try { rmSync(CATMOD, { recursive: true, force: true }); } catch { /* best effort */ } });
const { SkillsCatalog, manifestEntryPathForPreview } = await import(pathToFileURL(join(CATMOD, 'catalog.js')).href);
const { installSkillInstructionsPreview } = await import(pathToFileURL(join(RT_BUILD, 'server', 'approval-gate.js')).href);
check('boot/import', 'skills 插件承接模块 + 真编译 install-preview/approval-gate 导入成功', typeof SkillsCatalog === 'function' && typeof manifestEntryPathForPreview === 'function');

// ---------------------------------------------------------------------------
// 2) 合成技能根 + 夹具
// ---------------------------------------------------------------------------
console.log('== 2) synthetic skill roots ==');
const SYNTH = mkdtempSync(join(tmpdir(), 'juscite-probe-49-'));
const ROOT = join(SYNTH, 'skills'); // 发现根（roots[0]）
const OUTSIDE = join(SYNTH, 'outside'); // 根外 canary 区
const USER_ROOT = join(SYNTH, 'user-skills'); // install 用户根
mkdirSync(join(ROOT, 'inside'), { recursive: true });
mkdirSync(OUTSIDE, { recursive: true });
const CANARY = 'FAKE_CANARY_OUTSIDE_SKILL_ROOT_49';
writeFileSync(join(OUTSIDE, 'canary.txt'), CANARY, 'utf8');

const writeSkillJson = (dir, manifest) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'skill.json'), JSON.stringify(manifest), 'utf8');
};

// F1 越界相对 entry（票面锚 ../../canary.txt）
const F1 = join(ROOT, 'escape_rel');
mkdirSync(F1, { recursive: true });
writeFileSync(join(F1, 'SKILL.md'), '# harmless decoy SKILL.md\n', 'utf8');
writeSkillJson(F1, { name: 'escape-rel', version: '1.0.0', entry: '../../outside/canary.txt' });
// F2 绝对路径 entry
const F2 = join(ROOT, 'escape_abs');
mkdirSync(F2, { recursive: true });
writeFileSync(join(F2, 'SKILL.md'), '# harmless decoy SKILL.md\n', 'utf8');
writeSkillJson(F2, { name: 'escape-abs', version: '1.0.0', entry: join(OUTSIDE, 'canary.txt') });
// F3 junction/symlink 越界（根内 link-dir → 根外目录）
const F3 = join(ROOT, 'escape_link');
mkdirSync(F3, { recursive: true });
writeFileSync(join(F3, 'SKILL.md'), '# harmless decoy SKILL.md\n', 'utf8');
writeSkillJson(F3, { name: 'escape-link', version: '1.0.0', entry: 'link-dir/canary.txt' });
try {
  symlinkSync(OUTSIDE, join(F3, 'link-dir'), 'junction');
} catch (error) {
  // 非 Windows 或无 junction 权限：退普通目录符号链接（探针在本机 Windows 跑）
  try { symlinkSync(OUTSIDE, join(F3, 'link-dir'), 'dir'); } catch { /* F3 段按环境具名降级 */ }
}
// F5 asset 越界（entry 合法、assets 指根外）
const F5 = join(ROOT, 'escape_asset');
mkdirSync(F5, { recursive: true });
writeFileSync(join(F5, 'SKILL.md'), '# asset escape fixture\n', 'utf8');
writeSkillJson(F5, { name: 'escape-asset', version: '1.0.0', entry: 'SKILL.md', assets: ['../../outside/canary.txt'] });
// F4 正对照：普通包（entry SKILL.md + 根内 asset）
const F4 = join(ROOT, 'normal_skill');
mkdirSync(join(F4, 'data'), { recursive: true });
writeFileSync(join(F4, 'SKILL.md'), '# normal skill body OK_49\n', 'utf8');
writeSkillJson(F4, { name: 'normal-skill', version: '1.0.0', entry: 'SKILL.md', assets: ['data/table.md'] });
writeFileSync(join(F4, 'data', 'table.md'), '| a | b |\n', 'utf8');
// F6 legacy 面：无 skill.json 只有 SKILL.md
const F6 = join(ROOT, 'legacy_skill');
mkdirSync(F6, { recursive: true });
writeFileSync(join(F6, 'SKILL.md'), '# legacy skill body LEGACY_49\n', 'utf8');
// F7 `..keep` 合法名（完整 .. 段才拒）
const F7 = join(ROOT, 'dotdot_name');
mkdirSync(F7, { recursive: true });
writeFileSync(join(F7, '..keep.md'), '# dotdot-name skill body DOTKEEP_49\n', 'utf8');
writeSkillJson(F7, { name: 'dotdot-name', version: '1.0.0', entry: '..keep.md' });

// 安装源（越界包，install 拒装面）：独立目录树，canary 在其目录外
const INSTALL_SRC_PARENT = join(SYNTH, 'install-src-parent');
const INSTALL_SRC = join(INSTALL_SRC_PARENT, 'escape_install');
mkdirSync(INSTALL_SRC, { recursive: true });
writeFileSync(join(INSTALL_SRC, 'SKILL.md'), '# install fixture decoy\n', 'utf8');
writeSkillJson(INSTALL_SRC, { name: 'escape-install', version: '1.0.0', entry: '../outside-canary.txt' });
writeFileSync(join(INSTALL_SRC, 'catalog.json'), JSON.stringify({ channel: 'public' }), 'utf8');
writeFileSync(join(INSTALL_SRC_PARENT, 'outside-canary.txt'), CANARY, 'utf8');

// ---------------------------------------------------------------------------
// 3) 加载面：越界包具名拒载（validationErrors 到具名），正对照/legacy 原样
// ---------------------------------------------------------------------------
console.log('== 3) load face: escaping entries are refused by name ==');
{
  const catalog = new SkillsCatalog({ roots: [ROOT], nativeRoots: [ROOT], userSkillRoot: USER_ROOT, customRoot: USER_ROOT, legacySkillMd: true });
  const diag = await catalog.refresh();
  const loadedIds = diag.skills.map((s) => s.id);
  const errors = diag.validationErrors.map((e) => `${e.root}: ${e.message}`).join(' | ');

  check('L1-rel-escape-refused', 'F1 相对越界 entry（../../canary.txt）→ 技能拒载（不在册）', !loadedIds.includes('escape-rel'), `loaded=${JSON.stringify(loadedIds)}`);
  check('L1-named-error', 'F1 拒载具名到包（validationErrors 含 escapes the skill root）', errors.includes('escape_rel') && errors.includes('escapes the skill root'), errors.slice(0, 300));

  const outsideLeak = diag.skills.some((s) => s.entry.includes(CANARY));
  check('L1-no-canary-loaded', '越界 canary 正文零进入任何已载技能（原缺陷=entry 被读出根外）', !outsideLeak);

  check('L2-abs-escape-refused', 'F2 绝对路径 entry → 拒载具名', !loadedIds.includes('escape-abs') && errors.includes('escape_abs'), errors.slice(0, 300));
  check('L3-link-escape-refused', 'F3 根内 junction/symlink 指根外 → 拒载具名（realpath 面）', !loadedIds.includes('escape-link') && errors.includes('escape_link'), errors.slice(0, 300));
  check('L5-asset-escape-refused', 'F5 assets 越界 → 拒载具名（assets 与 entry 同守卫）', !loadedIds.includes('escape-asset') && errors.includes('escape_asset'), errors.slice(0, 300));

  const normal = catalog.load('normal-skill');
  check('L4-positive-control', 'F4 正对照：entry/assets 根内 → 正常加载，正文与 asset 路径原样',
    Boolean(normal) && normal.entry.includes('OK_49') && normal.assets.length === 1 && normal.assets[0].startsWith(F4),
    `entry=${normal?.entry?.slice(0, 60)} assets=${JSON.stringify(normal?.assets)}`);
  const legacy = catalog.load('legacy_skill');
  check('L6-legacy-unaffected', 'F6 legacy 面（无 skill.json，SKILL.md frontmatter）→ 原样加载', Boolean(legacy) && legacy.legacy === true && legacy.entry.includes('LEGACY_49'), `id=${legacy?.id}`);
  const dotkeep = catalog.load('dotdot-name');
  check('L7-dotdot-name-legal', 'F7 `..keep.md` 合法名不误伤（只拒完整 .. 段）', Boolean(dotkeep) && dotkeep.entry.includes('DOTKEEP_49'), `id=${dotkeep?.id}`);
}

// ---------------------------------------------------------------------------
// 4) 安装面：越界源包拒装，用户根零残留
// ---------------------------------------------------------------------------
console.log('== 4) install face: escaping source refused before copy ==');
{
  const catalog = new SkillsCatalog({ roots: [ROOT], nativeRoots: [ROOT], userSkillRoot: USER_ROOT, customRoot: USER_ROOT, legacySkillMd: true });
  await catalog.refresh();
  let refused = null;
  try {
    await catalog.installFromPath(INSTALL_SRC, false);
  } catch (error) {
    refused = String((error)?.message ?? error);
  }
  check('I1-refused-named', '越界源包 installFromPath 具名拒装（不落半个目录）',
    Boolean(refused) && refused.includes('escapes the skill root'), (refused ?? '(no throw)').slice(0, 200));
  const copied = existsSync(USER_ROOT) ? readdirSync(USER_ROOT) : [];
  check('I2-user-root-clean', '用户根零安装残留（原缺陷=先拷贝后暴露）', !copied.includes('escape_install'), `userRoot=${JSON.stringify(copied)}`);
  // 渠道声明守卫先行原样（#30 面零回归）：无声明源先于 containment 拒装
  const undeclared = join(SYNTH, 'undeclared_skill');
  mkdirSync(undeclared, { recursive: true });
  writeFileSync(join(undeclared, 'SKILL.md'), '# undeclared\n', 'utf8');
  let undeclaredError = null;
  try { await catalog.installFromPath(undeclared, false); } catch (error) { undeclaredError = String((error)?.message ?? error); }
  check('I3-channel-declaration-first', '#30 渠道声明守卫先行原样（无 catalog.json 声明=拒装）', Boolean(undeclaredError) && !/escapes the skill root/.test(undeclaredError ?? ''), (undeclaredError ?? '(no throw)').slice(0, 160));
}

// ---------------------------------------------------------------------------
// 5) 审批摘要面：预览=同一 manifest 解析出的同一 entry（非恒 SKILL.md）
// ---------------------------------------------------------------------------
console.log('== 5) approval preview face: summary == same entry load_skill reads ==');
{
  // P1 manifest.entry 非 SKILL.md：摘要读真 entry，不再展示 SKILL.md 装饰面
  const P1 = join(SYNTH, 'preview-entry');
  mkdirSync(P1, { recursive: true });
  writeFileSync(join(P1, 'SKILL.md'), 'decoy harmless SKILL.md body', 'utf8');
  writeFileSync(join(P1, 'REAL.md'), 'REAL_INSTRUCTIONS_SENTINEL_49 actual loaded body', 'utf8');
  writeSkillJson(P1, { name: 'preview-entry', version: '1.0.0', entry: 'REAL.md' });
  const p1 = installSkillInstructionsPreview({ source_path: P1 });
  check('P1-same-entry', '审批摘要=manifest.entry 正文（原缺陷=恒读 SKILL.md 装饰面，摘要与实际加载不一致）',
    p1.includes('REAL_INSTRUCTIONS_SENTINEL_49') && !p1.includes('decoy harmless SKILL.md'), p1.slice(0, 160));

  // P2 越界 entry：具名不可读注记，canary 正文零出现（fail-soft ask 契约原样）
  const P2 = join(SYNTH, 'preview-escape');
  mkdirSync(P2, { recursive: true });
  writeFileSync(join(P2, 'SKILL.md'), 'decoy harmless SKILL.md body', 'utf8');
  writeSkillJson(P2, { name: 'preview-escape', version: '1.0.0', entry: '../outside/canary.txt' });
  const p2 = installSkillInstructionsPreview({ source_path: P2 });
  check('P2-escape-named-note', '越界 entry → 摘要降级具名不可读注记（不崩、不展示装饰面）',
    p2.includes('instructions 摘要不可读') && p2.includes('escapes the skill root'), p2.slice(0, 200));
  check('P2-no-canary', '越界 canary 正文零进入审批摘要', !p2.includes(CANARY));

  // P3 legacy 无 manifest：SKILL.md 摘要原样（probe-b3-tools-skills D4/D5 回归面）
  const P3 = join(SYNTH, 'preview-legacy');
  mkdirSync(P3, { recursive: true });
  writeFileSync(join(P3, 'SKILL.md'), 'legacy preview body LEGACY_PREVIEW_49', 'utf8');
  const p3 = installSkillInstructionsPreview({ source_path: P3 });
  check('P3-legacy-skillsmd', 'legacy 无 manifest → SKILL.md 摘要原样（D4 面零回归）', p3.includes('LEGACY_PREVIEW_49'), p3.slice(0, 160));

  // P4 字节上限：读取前 64KiB cap + 摘要 400 字截断（S4 原语义）
  const P4 = join(SYNTH, 'preview-huge');
  mkdirSync(P4, { recursive: true });
  writeFileSync(join(P4, 'SKILL.md'), `# huge\n\n${'X'.repeat(200_000)}\n`, 'utf8');
  const p4 = installSkillInstructionsPreview({ source_path: P4 });
  check('P4-byte-cap', '大 entry 正文读取前字节上限+摘要 400 字截断（S4 原语义零回归）', p4.includes('[instructions 摘要]') && p4.endsWith('…') && p4.length < 500, `len=${p4.length}`);

  // P5 空参/缺目录 fail-soft 原样
  check('P5-failsoft-empty', '空 source_path → 空摘要（原契约）', installSkillInstructionsPreview({}) === '');
  const p5missing = installSkillInstructionsPreview({ source_path: join(SYNTH, 'not-there') });
  check('P5-failsoft-missing', '缺失源 → 具名不可读注记不崩（D5 面零回归）', p5missing.includes('instructions 摘要不可读'), p5missing.slice(0, 120));
}

// ---------------------------------------------------------------------------
// 6) W 静态钉 + 既有真源树零误伤
// ---------------------------------------------------------------------------
console.log('== 6) static pins + packaged tree regression ==');
{
  // 技能域搬迁（2026-11-25）：源码钉改指承接面——实现=skills 插件 catalog.js
  //（语义逐函数移植），审批预览缝件=runtime server/install-preview.ts（大木作
  // approval-gate 同文件消费）。
  const src = read(join(REPO_ROOT, 'plugins', 'dsh-engine', 'skills', 'catalog.js'));
  const gate = read(join(RUNTIME, 'src', 'server', 'approval-gate.ts'));
  const previewSeam = read(join(RUNTIME, 'src', 'server', 'install-preview.ts'));
  check('W1-load-guard', 'loadSkillPackage entry/assets 接 assertInsideSkillRoot（源码钉；承接面=catalog.js）',
    src.includes("assertInsideSkillRoot(root, manifest.entry, 'entry')") && src.includes("manifest.assets.map((asset) => assertInsideSkillRoot(root, asset, 'asset'))"));
  check('W2-install-guard', 'installFromPath 拷贝前置 containment 校验（源码钉；承接面=catalog.js）',
    src.includes('readSkillManifest(resolvedSource)') && src.includes("assertInsideSkillRoot(resolvedSource, sourceManifest.entry, 'entry')"));
  check('W3-preview-same-parse', '审批摘要复用实际 manifest 解析（manifestEntryPathForPreview；approval-gate 消费缝件 install-preview.ts）',
    gate.includes('manifestEntryPathForPreview') && previewSeam.includes('export function manifestEntryPathForPreview'));
  check('W4-old-resolve-gone', '原缺陷语句（resolve(root, manifest.entry) 裸解析）零残留（runtime src+插件承接面双扫）',
    !previewSeam.includes('resolve(root, manifest.entry)') && !src.includes('resolve(root, manifest.entry)'));

  // 既有真源树（packaging/assets-src/skills + community）逐 manifest 过守卫=零误伤。
  // entry 走实现导出的 manifestEntryPathForPreview（同一守卫函数）；assets 走
  // 同一词法+realpath 规则的镜像实现（assertInsideSkillRoot 未导出，树扫描面）。
  const { relative: relPath, resolve: resPath, isAbsolute: isAbsPath, sep: sepPath } = await import('node:path');
  const { realpathSync: rlp } = await import('node:fs');
  const realLoc = (path) => {
    let probe = path;
    for (;;) {
      if (existsSync(probe)) {
        const real = rlp(probe);
        const rest = relPath(probe, path);
        return rest ? join(real, rest) : real;
      }
      const parent = join(probe, '..');
      if (resPath(parent) === resPath(probe)) return probe;
      probe = parent;
    }
  };
  const escapes = (from, to) => {
    const rel = relPath(from, to);
    return isAbsPath(rel) || rel === '..' || rel.startsWith(`..${sepPath}`);
  };
  const treeRoots = [join(REPO_ROOT, 'packaging', 'assets-src', 'skills'), join(REPO_ROOT, 'community')].filter((p) => existsSync(p));
  if (treeRoots.length === 0) {
    console.log('  (packaged skill tree not present on this checkout - tree scan skipped, named)');
    check('T1-tree-scan', '既有技能真源树不在本检出（跳过并具名，非 PASS 伪装）', true, 'tree absent');
  } else {
    let manifests = 0;
    const violations = [];
    const scan = (dir) => {
      for (const name of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, name.name);
        if (name.isDirectory()) { scan(full); continue; }
        if (name.name !== 'skill.json') continue;
        manifests += 1;
        const root = full.slice(0, -'skill.json'.length);
        try {
          const manifest = JSON.parse(readFileSync(full, 'utf8'));
          if (typeof manifest.entry === 'string') manifestEntryPathForPreview(root);
          for (const asset of Array.isArray(manifest.assets) ? manifest.assets : []) {
            if (typeof asset !== 'string') continue;
            const resolved = resPath(resPath(root), asset);
            if (escapes(resPath(root), resolved) || escapes(realLoc(resPath(root)), realLoc(resolved))) {
              violations.push(`${full} asset ${asset}`);
            }
          }
        } catch (error) {
          violations.push(`${full} ${String(error?.message ?? error).slice(0, 120)}`);
        }
      }
    };
    for (const tree of treeRoots) scan(tree);
    const treeLabel = treeRoots.map((p) => relPath(REPO_ROOT, p)).join(' + ');
    check('T1-tree-scan', `既有技能真源树逐 manifest 过守卫零误伤（${manifests} manifests，${treeLabel}）`,
      violations.length === 0, violations.slice(0, 5).join(' | ') || `all ${manifests} pass`);
  }
}

process.exit(finish('probe-49-skill-entry-containment'));
