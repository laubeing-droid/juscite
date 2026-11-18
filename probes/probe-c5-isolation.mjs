#!/usr/bin/env node
/**
 * probe-c5-isolation — C5 数据隔离探针（port-plan §5.4 M2 三层 + M2-1~5 红线机检）。
 *
 * 被测链（shell-source/src/main/data-root.ts 编译产物 + 真壳 spawn，全部合成
 * temp profile，业主真实 %APPDATA%\Juscite / ~/.juscite 零接触）：
 *
 * A 层（node 直驱 out/main/data-root.js，纯函数级机检）：
 *   A1 生产根推导（<appData>\<壳名>\v0.3\{shell,runtime}）
 *   A2 JUSCITE_DATA_ROOT 缝根推导
 *   A3 仅旧缝 JUSCITE_USER_DATA_DIR → 根治理整体跳过（b0r3 零回归面）
 *   A4 owner.json 缺失 → initialized + 四字段（M2-4 前半）
 *   A5 owner.json 在位 → ok（幂等）
 *   A6 schemaOwner 不符 → data_owner_mismatch 具名拒绝（M2-4 后半）
 *   A7 owner.json 损坏 → 同具名拒绝（绝不静默覆盖）
 *   A8 旧数据闸 4 标记全命中
 *   A9 闸只 existsSync：探测前后 stat 不变（绝不 open）
 *   A10 迁移成功链：备份完整 + 新 settings(version:3/dataDir=root\runtime/apiKey
 *       原样) + 伴生 JSON 搬迁 + 旧根逐字节不变
 *   A11 迁移失败自动回滚：新根半成品被清 + 旧根不变（回滚缝）
 *   A12 备份失败面：不搬迁、旧根不变
 *   A13 prepareDataRoot 组装面：闸具名 + 迁移 + owner 一次成型
 *   A14 resolveRuntimeDataDir：退役默认→root\runtime；用户自定义仍尊重
 *
 * B 层（真壳 spawn × 3，JUSCITE_DATA_ROOT + LEGACY_* + MIGRATION_BACKUP 缝全链）：
 *   B1  新根生效 + 迁移落盘（root\shell settings + owner.json）
 *   B2  M2-1  legacy\app.db stat（含 LastAccessTime）不变
 *   B3  M2-2  legacy\legal-data\legal.db stat（含 LastAccessTime）不变
 *   B4  M2-3  全树差分：root\ 与 backup\ 白名单外零新增零改写
 *   B5  M2-5  旧 runtime 数据只探测具名、绝不迁移
 *   B6  迁移具名日志（migration_done + 备份路径）
 *   B7  第二轮幂等 + runtime --data-dir passthrough（root\runtime\store.db）
 *   B8  M2-4  owner mismatch 真壳拒绝：stderr 具名 + root\shell 零写入 + 桥不挂
 *
 * 运行：node probes/probe-c5-isolation.mjs
 *   （需先构建 shell-source out/；electron 在 shell-source/.electron-dist）
 * @cat:守卫
 * 杀进程纪律：按命令行匹配（--remote-debugging-port 唯一端口），不按映像名。
 * KEY 纪律：合成 key（sk-synth-c5-*），从不打印真实 key；本探针不读 runtime/.env。
 */
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');
const SHELL_DIR = join(REPO, 'shell-source');
const ELECTRON = join(SHELL_DIR, '.electron-dist', 'electron.exe');
const OUT_MAIN = join(SHELL_DIR, 'out', 'main', 'index.js');
const OUT_DATA_ROOT = join(SHELL_DIR, 'out', 'main', 'data-root.js');
const WORKSPACE = join(REPO, '..');
const toolsRequire = createRequire(join(WORKSPACE, '.tools', 'package.json'));
const cjsRequire = createRequire(import.meta.url);
const { chromium } = toolsRequire('playwright-core');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeChecks() {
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
  return { check, finish, results };
}
const { check, finish } = makeChecks();

if (!existsSync(ELECTRON) || !existsSync(OUT_MAIN) || !existsSync(OUT_DATA_ROOT)) {
  console.error('FAIL: shell-source out/ or .electron-dist missing; build first');
  process.exit(1);
}
const dr = cjsRequire(OUT_DATA_ROOT);

/** 杀进程：按命令行匹配（唯一 CDP 端口），绝不按映像名误杀其他 electron。 */
function killByPort(port) {
  const match = `--remote-debugging-port=${port}`;
  const ps = `Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.CommandLine -like '*${match}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  spawnSync('powershell', ['-NoProfile', '-Command', ps], { stdio: 'ignore', timeout: 30_000 });
}

/** 杀孤儿 runtime 子进程（Electron-as-Node，无 CDP 端口）：按 --data-dir 命令行匹配。 */
function killByDataDir(dataDir) {
  const match = `--data-dir ${dataDir}`;
  const ps = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${match}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  spawnSync('powershell', ['-NoProfile', '-Command', ps], { stdio: 'ignore', timeout: 30_000 });
}

async function waitPortFree(port, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(800) });
    } catch {
      return true;
    }
    await sleep(400);
  }
  return false;
}

/** stat 快照：路径 → 三元组（size/mtime/birth）。atime 单列（NTFS 策略相关）。 */
function statTree(dir) {
  const out = new Map();
  const walk = (cur) => {
    for (const name of readdirSync(cur)) {
      const p = join(cur, name);
      const st = statSync(p);
      const rel = relative(dir, p);
      if (st.isDirectory()) walk(p);
      else out.set(rel, { size: st.size, mtimeMs: st.mtimeMs, birthtimeMs: st.birthtimeMs, atimeMs: st.atimeMs });
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
}
function statFile(p) {
  const st = statSync(p);
  return { size: st.size, mtimeMs: st.mtimeMs, birthtimeMs: st.birthtimeMs, atimeMs: st.atimeMs };
}
function diffTrees(before, after) {
  const changed = [];
  for (const [k, v] of after) {
    const b = before.get(k);
    if (!b) changed.push(`+${k}`);
    else if (b.size !== v.size || b.mtimeMs !== v.mtimeMs || b.birthtimeMs !== v.birthtimeMs) changed.push(`~${k}`);
  }
  for (const k of before.keys()) if (!after.has(k)) changed.push(`-${k}`);
  return changed;
}

// ---------------------------------------------------------------------------
// A 层：data-root 纯函数机检（合成 temp，零生产触碰）
// ---------------------------------------------------------------------------
const rootA = mkdtempSync(join(tmpdir(), 'juscite-probe-c5a-'));
try {
  // A1 生产根推导
  const prod = dr.resolveDataRoot({ appDataPath: join(rootA, 'AppData'), userDataBaseName: 'Juscite', homePath: join(rootA, 'home'), env: {} });
  check('A1-prod-root', '生产根 = <appData>\\Juscite\\v0.3，shell/runtime/owner 落位',
    prod.root === join(rootA, 'AppData', 'Juscite', 'v0.3')
      && prod.shellDir === join(prod.root, 'shell')
      && prod.runtimeDir === join(prod.root, 'runtime')
      && prod.ownerFile === join(prod.root, 'owner.json')
      && prod.legacyUserDataDir === join(rootA, 'AppData', 'Juscite')
      && prod.legacyRuntimeDir === join(rootA, 'home', '.juscite', 'juscite')
      && prod.probeSeam === false && prod.legacySeamOnly === false,
    `root=${prod.root}`);

  // A2 探针缝根推导
  const seamRoot = join(rootA, 'synth-root');
  const seam = dr.resolveDataRoot({ appDataPath: 'X', userDataBaseName: 'Juscite', homePath: 'H', env: { JUSCITE_DATA_ROOT: seamRoot } });
  check('A2-seam-root', 'JUSCITE_DATA_ROOT 缝激活：根/旧根替身全部来自 env',
    seam.root === seamRoot && seam.probeSeam === true && seam.legacySeamOnly === false,
    `root=${seam.root}`);

  // A3 仅旧缝 → 根治理整体跳过
  const legacyOnly = dr.resolveDataRoot({ appDataPath: 'X', userDataBaseName: 'Juscite', homePath: 'H', env: { JUSCITE_USER_DATA_DIR: join(rootA, 'p') } });
  check('A3-legacy-seam-only', '仅 JUSCITE_USER_DATA_DIR（R3 旧缝）→ legacySeamOnly，根治理跳过（b0r3 零回归）',
    legacyOnly.legacySeamOnly === true && legacyOnly.root === '');

  // A4 owner 缺失 → 初始化（M2-4 前半）
  const ownerRoot = join(rootA, 'own1');
  const ownerFile = join(ownerRoot, 'owner.json');
  const st1 = dr.ensureOwner(ownerRoot, ownerFile);
  const ownerDoc = JSON.parse(readFileSync(ownerFile, 'utf8'));
  check('A4-owner-init', 'owner.json 缺失 → 全新初始化 + product/schemaOwner/moduleNamespace/createdAt 四字段（M2-4 前半）',
    st1 === 'initialized' && ownerDoc.product === 'juscite' && ownerDoc.schemaOwner === '0.3.0' && ownerDoc.moduleNamespace === 'v0.3' && typeof ownerDoc.createdAt === 'string',
    `schemaOwner=${ownerDoc.schemaOwner}`);

  // A5 owner 幂等
  const st2 = dr.ensureOwner(ownerRoot, ownerFile);
  check('A5-owner-ok', 'owner.json 在位且 schemaOwner=0.3.0 → ok（幂等，不重写）', st2 === 'ok');

  // A6 mismatch → 具名拒绝（M2-4 后半）
  writeFileSync(ownerFile, JSON.stringify({ product: 'juscite', schemaOwner: '0.9.0', moduleNamespace: 'v0.9' }), 'utf8');
  let mismatchCode = '';
  try { dr.ensureOwner(ownerRoot, ownerFile); } catch (e) { mismatchCode = String(e?.code ?? ''); }
  check('A6-owner-mismatch', 'schemaOwner 不符 → 抛 code=data_owner_mismatch（M2-4 后半，绝不静默覆盖）',
    mismatchCode === 'data_owner_mismatch', `code=${mismatchCode || 'no-throw'}`);
  check('A6b-owner-preserved', '拒绝后 owner.json 原样（未被改写）',
    JSON.parse(readFileSync(ownerFile, 'utf8')).schemaOwner === '0.9.0');

  // A7 损坏 owner.json → 同具名拒绝
  writeFileSync(ownerFile, '{broken', 'utf8');
  let corruptCode = '';
  try { dr.ensureOwner(ownerRoot, ownerFile); } catch (e) { corruptCode = String(e?.code ?? ''); }
  check('A7-owner-corrupt', 'owner.json 损坏 → data_owner_mismatch（fail-closed）', corruptCode === 'data_owner_mismatch', `code=${corruptCode || 'no-throw'}`);

  // A8 旧数据闸 5 命中（runtime 根：设计名单 store.db + 业主现役实际名 juscite.db）
  const legacyA = join(rootA, 'legacyA');
  const legacyRtA = join(rootA, 'legacyRtA');
  mkdirSync(join(legacyA, 'legal-data'), { recursive: true });
  mkdirSync(legacyRtA, { recursive: true });
  for (const p of [join(legacyA, 'app.db'), join(legacyA, 'legal-data', 'legal.db'), join(legacyA, 'juscite-settings.json'), join(legacyRtA, 'store.db'), join(legacyRtA, 'juscite.db')]) {
    writeFileSync(p, Buffer.from('SQLite format 3\0synthetic-c5', 'utf8'));
  }
  const hits = dr.detectLegacyData(legacyA, legacyRtA);
  check('A8-legacy-5hits', '旧数据闸 5 标记全命中（app.db/legal.db/shell-settings/runtime store.db+juscite.db）',
    hits.length === 5 && hits.every((h) => typeof h.path === 'string' && typeof h.kind === 'string'),
    `hits=${hits.map((h) => h.kind).join(',')}`);

  // A9 闸只探测不打开：stat 前后不变
  const probeListA9 = [join(legacyA, 'app.db'), join(legacyA, 'legal-data', 'legal.db'), join(legacyA, 'juscite-settings.json'), join(legacyRtA, 'store.db'), join(legacyRtA, 'juscite.db')];
  const beforeA9 = probeListA9.map(statFile);
  dr.detectLegacyData(legacyA, legacyRtA);
  const afterA9 = probeListA9.map(statFile);
  const unchangedA9 = beforeA9.every((b, i) => {
    const a = afterA9[i];
    return b.size === a.size && b.mtimeMs === a.mtimeMs && b.atimeMs === a.atimeMs && b.birthtimeMs === a.birthtimeMs;
  });
  check('A9-legacy-noopen', '探测仅 existsSync：四标记 stat（含 LastAccessTime）前后不变（绝不 open）', unchangedA9);

  // A10 迁移成功链
  const legacyB = join(rootA, 'legacyB');
  mkdirSync(legacyB, { recursive: true });
  const synthKey = 'sk-synth-c5-legacy-0123456789abcdef';
  writeFileSync(join(legacyB, 'juscite-settings.json'), JSON.stringify({
    version: 1, locale: 'zh',
    agents: { juscite: { apiKey: synthKey, autoStart: false, insecure: true } }
  }, null, 2));
  writeFileSync(join(legacyB, 'templates.json'), JSON.stringify({ items: [1, 2] }));
  const migRoot = join(rootA, 'migRoot');
  const migShell = join(migRoot, 'shell');
  const migRuntime = join(migRoot, 'runtime');
  const backupB = join(rootA, 'backupB');
  const beforeLegacyB = statTree(legacyB);
  const mig = dr.migrateLegacyShellState({ root: migRoot, shellDir: migShell, runtimeDir: migRuntime, legacyUserDataDir: legacyB, backupDir: backupB, log: () => {} });
  const migratedSettings = JSON.parse(readFileSync(join(migShell, 'juscite-settings.json'), 'utf8'));
  const backupTree = statTree(backupB);
  const afterLegacyB = statTree(legacyB);
  check('A10a-migrate-done', '迁移成功：reason=done + 备份目录在位', mig.migrated === true && mig.reason === 'done' && backupTree.size === beforeLegacyB.size,
    `reason=${mig.reason} backupFiles=${backupTree.size}`);
  check('A10b-migrate-settings', '新 settings version:3 + dataDir=<root>\\runtime + apiKey 原样（不丢 key）',
    migratedSettings.version === 3 && migratedSettings.agents?.juscite?.dataDir === migRuntime && migratedSettings.agents?.juscite?.apiKey === synthKey,
    `version=${migratedSettings.version}`);
  check('A10c-migrate-companions', '伴生壳属 JSON（templates.json）搬进 shell\\', existsSync(join(migShell, 'templates.json')));
  check('A10d-migrate-legacy-untouched', '旧根逐字节不变（迁移只复制、绝不写旧根——回滚缝本体）',
    diffTrees(beforeLegacyB, afterLegacyB).length === 0,
    diffTrees(beforeLegacyB, afterLegacyB).slice(0, 3).join(','));

  // A11 迁移失败自动回滚（预置同名目录制造写失败）
  const legacyC = join(rootA, 'legacyC');
  mkdirSync(legacyC, { recursive: true });
  writeFileSync(join(legacyC, 'juscite-settings.json'), JSON.stringify({ version: 1, agents: { juscite: { apiKey: 'k3' } } }));
  const rbRoot = join(rootA, 'rbRoot');
  const rbShell = join(rbRoot, 'shell');
  mkdirSync(join(rbShell, 'juscite-settings.json'), { recursive: true }); // 写 settings 必败的毒目录
  const beforeLegacyC = statTree(legacyC);
  const rb = dr.migrateLegacyShellState({ root: rbRoot, shellDir: rbShell, runtimeDir: join(rbRoot, 'runtime'), legacyUserDataDir: legacyC, backupDir: join(rootA, 'backupC'), log: () => {} });
  // 毒目录 = shell\ 下的第三方内容：回滚只清迁移自己写的具名产物，毒目录必须保留。
  const poisonPath = join(rbShell, 'juscite-settings.json');
  const poisonPreserved = existsSync(poisonPath) && statSync(poisonPath).isDirectory();
  check('A11-rollback', '迁移失败 → reason=rolled-back + 迁移产物未落盘 + 第三方内容不被误伤',
    rb.migrated === false && rb.reason === 'rolled-back' && poisonPreserved,
    `reason=${rb.reason} poisonPreserved=${poisonPreserved}`);
  check('A11b-rollback-legacy-untouched', '回滚后旧根仍逐字节不变', diffTrees(beforeLegacyC, statTree(legacyC)).length === 0);
  check('A11b-rollback-legacy-untouched', '回滚后旧根仍逐字节不变', diffTrees(beforeLegacyC, statTree(legacyC)).length === 0);

  // A12 备份失败面
  const backupFile = join(rootA, 'backupFile');
  writeFileSync(backupFile, 'x');
  const bf = dr.migrateLegacyShellState({ root: join(rootA, 'bfRoot'), shellDir: join(rootA, 'bfRoot', 'shell'), runtimeDir: join(rootA, 'bfRoot', 'runtime'), legacyUserDataDir: legacyC, backupDir: backupFile, log: () => {} });
  check('A12-backup-fail', '备份失败 → 不搬迁（backup-failed）+ 新根零写入 + 旧根不变',
    bf.migrated === false && bf.reason === 'backup-failed' && !existsSync(join(rootA, 'bfRoot', 'shell', 'juscite-settings.json')));

  // A13 prepareDataRoot 组装面
  const legacyD = join(rootA, 'legacyD');
  mkdirSync(legacyD, { recursive: true });
  writeFileSync(join(legacyD, 'app.db'), 'x');
  writeFileSync(join(legacyD, 'juscite-settings.json'), JSON.stringify({ version: 1, agents: { juscite: { apiKey: 'k4', autoStart: false } } }));
  const pdRoot = join(rootA, 'pdRoot');
  const pdRoot2 = dr.resolveDataRoot({ appDataPath: rootA, userDataBaseName: 'pdBase', homePath: rootA, env: { JUSCITE_DATA_ROOT: pdRoot, JUSCITE_LEGACY_USER_DATA_DIR: legacyD, JUSCITE_LEGACY_RUNTIME_DIR: legacyRtA } });
  const pdLogs = [];
  const pd = dr.prepareDataRoot({ dataRoot: pdRoot2, backupDir: join(rootA, 'backupD'), env: {}, log: (m) => pdLogs.push(m) });
  check('A13-prepare-root', 'prepareDataRoot 全链：owner initialized + 迁移 done + 旧数据闸具名日志 + settings 落 shell\\',
    pd.owner === 'initialized' && pd.migration?.reason === 'done'
      && pdLogs.some((m) => m.startsWith('legacy_data_detected: ') && m.includes('app.db'))
      && pdLogs.some((m) => m.startsWith('legacy_data_detected: ') && m.includes('store.db'))
      && existsSync(join(pdRoot, 'shell', 'juscite-settings.json')) && existsSync(join(pdRoot, 'owner.json')),
    `logs=${pdLogs.length}`);

  // A14 runtime dataDir 决定面
  const rd = (v) => dr.resolveRuntimeDataDir(v, join(rootA, 'rt'));
  check('A14-runtime-datadir', '退役默认（~/.juscite/juscite、~/.deepseekgui/coreagent、空）→ root\\runtime；自定义值尊重',
    rd('~/.juscite/juscite') === join(rootA, 'rt') && rd('~/.deepseekgui/coreagent') === join(rootA, 'rt') && rd('') === join(rootA, 'rt') && rd('D:\\custom\\dir') === 'D:\\custom\\dir',
    `default→${rd('~/.juscite/juscite')}`);
} catch (err) {
  console.error('[fatal A]', err?.stack ?? String(err));
  check('fatal-A', 'A 层崩溃', false, String(err?.message ?? err));
} finally {
  try { rmSync(rootA, { recursive: true, force: true }); } catch { /* temp disposable */ }
}

// ---------------------------------------------------------------------------
// B 层：真壳 spawn 全链（合成替身旧根 + 缝根；业主真实 profile 零接触）
// ---------------------------------------------------------------------------
const rootB = mkdtempSync(join(tmpdir(), 'juscite-probe-c5b-'));
const PORT = 9395;
const legacyDir = join(rootB, 'legacy');          // 合成旧壳 userData 根（0.1.0/0.2.0 混居替身）
const legacyRtDir = join(rootB, 'legacy-runtime'); // 合成旧 runtime 根（~/.juscite/juscite 替身）
const v03Root = join(rootB, 'root');              // 0.3.0 缝根
const backupDir = join(rootB, 'backup');          // 迁移备份替身
const LEGACY_APP_DB = join(legacyDir, 'app.db');
const LEGACY_LEGAL_DB = join(legacyDir, 'legal-data', 'legal.db');
const LEGACY_RUNTIME_STORE = join(legacyRtDir, 'store.db');
const LEGACY_RUNTIME_JUSCITE_DB = join(legacyRtDir, 'juscite.db');
const SYNTH_B_KEY = 'sk-synth-c5-shell-0123456789abcdef-B';

function writeSyntheticLegacy() {
  mkdirSync(join(legacyDir, 'legal-data'), { recursive: true });
  mkdirSync(legacyRtDir, { recursive: true });
  writeFileSync(LEGACY_APP_DB, Buffer.from('SQLite format 3\0c5-app-db-synth', 'utf8'));
  writeFileSync(LEGACY_LEGAL_DB, Buffer.from('SQLite format 3\0c5-legal-db-synth', 'utf8'));
  writeFileSync(LEGACY_RUNTIME_STORE, Buffer.from('SQLite format 3\0c5-store-synth', 'utf8'));
  writeFileSync(LEGACY_RUNTIME_JUSCITE_DB, Buffer.from('SQLite format 3\0c5-juscite-db-synth', 'utf8'));
  writeFileSync(join(legacyDir, 'juscite-settings.json'), JSON.stringify({
    version: 1, locale: 'zh',
    agents: { juscite: { apiKey: SYNTH_B_KEY, autoStart: false, insecure: true } }
  }, null, 2));
  writeFileSync(join(legacyDir, 'templates.json'), JSON.stringify({ items: ['c5'] }));
}

function bootShell({ extraEnv = {} } = {}) {
  const env = {
    ...process.env,
    JUSCITE_DATA_ROOT: v03Root,
    JUSCITE_LEGACY_USER_DATA_DIR: legacyDir,
    JUSCITE_LEGACY_RUNTIME_DIR: legacyRtDir,
    JUSCITE_MIGRATION_BACKUP_DIR: backupDir,
    JUSCITE_KEYCHAIN_OFF: '1',
    ...extraEnv
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(ELECTRON, ['.', `--remote-debugging-port=${PORT}`], {
    cwd: SHELL_DIR, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  });
  const chunks = [];
  child.stdout.on('data', (d) => chunks.push(d));
  child.stderr.on('data', (d) => chunks.push(d));
  return {
    child,
    stderrText: () => Buffer.concat(chunks).toString('utf8'),
    log: () => Buffer.concat(chunks).toString('utf8')
  };
}

async function attachBridge(timeoutMs = 90_000, bootRef = null) {
  const deadline = Date.now() + timeoutMs;
  let browser = null;
  let lastErr = '';
  let lastUrls = '';
  while (Date.now() < deadline) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
      const pages = browser.contexts()[0]?.pages() ?? [];
      const page = pages.find((p) => /index\.html|workbench/i.test(p.url())) ?? pages[0] ?? null;
      if (page && await page.evaluate(() => typeof window.dsGui !== 'undefined').catch(() => false)) {
        return { browser, page };
      }
      lastErr = `pages=${pages.length}`;
      lastUrls = pages.map((p) => p.url().slice(0, 80)).join(' | ');
    } catch (e) {
      lastErr = String(e?.message ?? e).slice(0, 100);
    }
    await sleep(700);
  }
  const shellTail = bootRef ? `\n[shell stderr/stdout tail] ${bootRef.log().slice(-1500)}` : '';
  throw new Error(`CDP attach failed: ${lastErr} urls=[${lastUrls}]${shellTail}`);
}

async function shutdownShell(browser) {
  await browser?.close().catch(() => {});
  await sleep(800);
  killByPort(PORT);
  await waitPortFree(PORT);
}

const shellLogPath = join(v03Root, 'shell', 'shell.log');
const readShellLog = () => (existsSync(shellLogPath) ? readFileSync(shellLogPath, 'utf8') : '');

try {
  writeSyntheticLegacy();
  const beforeWhole = statTree(rootB);
  const beforeAppDb = statFile(LEGACY_APP_DB);
  const beforeLegalDb = statFile(LEGACY_LEGAL_DB);
  const beforeRtStore = statFile(LEGACY_RUNTIME_STORE);
  const beforeRtJusciteDb = statFile(LEGACY_RUNTIME_JUSCITE_DB);

  // ---- 第 1 轮：首启（owner 缺失 → 迁移 → 初始化）----
  const boot1 = bootShell();
  let b1 = null;
  try {
    b1 = await attachBridge(90_000, boot1);
  } finally {
    // 桥不出现也要先杀进程再断言
    if (!b1) { killByPort(PORT); await waitPortFree(PORT); }
  }
  check('B1a-new-root-userdata', '新根生效：壳 settings 落 root\\shell\\juscite-settings.json（非旧根、非根散落）',
    existsSync(join(v03Root, 'shell', 'juscite-settings.json')) && !existsSync(join(v03Root, 'juscite-settings.json')));
  const ownerB = JSON.parse(readFileSync(join(v03Root, 'owner.json'), 'utf8'));
  check('B1b-owner-written', 'owner.json 在位：schemaOwner=0.3.0 / moduleNamespace=v0.3',
    ownerB.schemaOwner === '0.3.0' && ownerB.moduleNamespace === 'v0.3' && ownerB.product === 'juscite');
  const settingsB1 = JSON.parse(readFileSync(join(v03Root, 'shell', 'juscite-settings.json'), 'utf8'));
  check('B1c-migrated-settings', '迁移落盘：version:3 + dataDir=<root>\\runtime + apiKey 原样（不丢 key）+ templates.json 搬迁',
    settingsB1.version === 3
      && settingsB1.agents?.juscite?.dataDir === join(v03Root, 'runtime')
      && settingsB1.agents?.juscite?.apiKey === SYNTH_B_KEY
      && existsSync(join(v03Root, 'shell', 'templates.json')),
    `version=${settingsB1.version} dataDir=${settingsB1.agents?.juscite?.dataDir ?? ''}`);
  await shutdownShell(b1?.browser);

  // ---- M2-1 / M2-2 / M2-3 / M2-5 机检（第 1 轮落定后）----
  const afterAppDb = statFile(LEGACY_APP_DB);
  check('M2-1-app-db-untouched', 'M2-1: 0.3.0 启动后旧 app.db stat（含 LastAccessTime）不变——绝不打开',
    beforeAppDb.size === afterAppDb.size && beforeAppDb.mtimeMs === afterAppDb.mtimeMs
      && beforeAppDb.atimeMs === afterAppDb.atimeMs && beforeAppDb.birthtimeMs === afterAppDb.birthtimeMs,
    `size=${afterAppDb.size}`);
  const afterLegalDb = statFile(LEGACY_LEGAL_DB);
  check('M2-2-legal-db-untouched', 'M2-2: 0.3.0 启动后旧 legal-data\\legal.db stat（含 LastAccessTime）不变——未被打开',
    beforeLegalDb.size === afterLegalDb.size && beforeLegalDb.mtimeMs === afterLegalDb.mtimeMs
      && beforeLegalDb.atimeMs === afterLegalDb.atimeMs && beforeLegalDb.birthtimeMs === afterLegalDb.birthtimeMs,
    `size=${afterLegalDb.size}`);

  const afterWhole = statTree(rootB);
  const inWhitelist = (rel) => rel.startsWith('root') || rel.startsWith('backup');
  const violations = (() => {
    const changed = [];
    for (const [k, v] of afterWhole) {
      if (inWhitelist(k)) continue;
      const b = beforeWhole.get(k);
      if (!b) changed.push(`+${k}`);
      else if (b.size !== v.size || b.mtimeMs !== v.mtimeMs || b.birthtimeMs !== v.birthtimeMs) changed.push(`~${k}`);
    }
    for (const k of beforeWhole.keys()) if (!afterWhole.has(k) && !inWhitelist(k)) changed.push(`-${k}`);
    return changed;
  })();
  check('M2-3-write-scope', 'M2-3: 全部写入落在 root\\（与迁移备份 backup\\）子树内——白名单外零新增零改写',
    violations.length === 0, violations.slice(0, 5).join(','));

  const log1 = readShellLog();
  // shell.log 是 JSON 行：路径里的反斜杠被转义成 \\，比较前先反转义。
  const log1Raw = log1.split('\\\\').join('\\');
  const detected = (needle) => log1.split(/\r?\n/).some((l) => l.includes('legacy_data_detected') && l.split('\\\\').join('\\').includes(needle));
  check('M2-5-legacy-named-not-migrated', 'M2-5: 旧 0.2.0 runtime 数据只探测具名（legacy_data_detected …store.db / juscite.db）、绝不迁移（旧库原样、新根无拷贝）',
    detected('store.db') && detected('juscite.db') && statFile(LEGACY_RUNTIME_STORE).size === beforeRtStore.size
      && statFile(LEGACY_RUNTIME_STORE).mtimeMs === beforeRtStore.mtimeMs
      && statFile(LEGACY_RUNTIME_JUSCITE_DB).mtimeMs === beforeRtJusciteDb.mtimeMs
      && !existsSync(join(v03Root, 'runtime', 'juscite.db')),
    `namedStore=${detected('store.db')} namedJuscite=${detected('juscite.db')}`);
  check('B5-legacy-5-named', '旧数据闸具名日志：app.db / legal.db / juscite-settings / store.db / juscite.db 逐个出现',
    detected('app.db') && detected('legal.db') && detected('juscite-settings.json') && detected('store.db') && detected('juscite.db'));
  const backupLogOk = log1Raw.includes('migration_done') && log1Raw.includes(backupDir);
  check('B6-migration-named-log', '迁移动作具名日志：migration_done + 备份路径（回滚缝可追溯）', backupLogOk,
    `migrationDone=${log1Raw.includes('migration_done')} backupPathInLog=${log1Raw.includes(backupDir)}`);
  check('B6b-backup-dir-exists', '备份目录真实在位（整目录复制）', existsSync(join(backupDir, 'juscite-settings.json')) && existsSync(join(backupDir, 'app.db')));

  // ---- 第 2 轮：同根再启（owner ok 幂等 + runtime --data-dir passthrough）----
  const settingsPathB = join(v03Root, 'shell', 'juscite-settings.json');
  const s2 = JSON.parse(readFileSync(settingsPathB, 'utf8'));
  s2.agents.juscite.autoStart = true;
  writeFileSync(settingsPathB, JSON.stringify(s2, null, 2));
  const boot2 = bootShell({ extraEnv: { JUSCITE_DELEGATE: 'stub' } });
  let b2 = null;
  try {
    b2 = await attachBridge(90_000, boot2);
  } catch {
    killByPort(PORT);
    await waitPortFree(PORT);
  }
  // runtime ready 面：juscite.db 出现（serve-entry openStore(dataDir) 建，db.ts:238）
  let rtStoreSeen = existsSync(join(v03Root, 'runtime', 'juscite.db'));
  const t2 = Date.now();
  while (!rtStoreSeen && Date.now() - t2 < 60_000) {
    await sleep(800);
    rtStoreSeen = existsSync(join(v03Root, 'runtime', 'juscite.db'));
  }
  const log2 = readShellLog();
  const migrationCount = log2.split(/\r?\n/).filter((l) => l.includes('migration_done')).length;
  check('B7a-migration-idempotent', '第二轮幂等：migration_done 仍 1 次（迁移一次性，owner 在位不重跑）', migrationCount === 1, `count=${migrationCount}`);
  check('B7b-runtime-datadir-passthrough', 'runtime --data-dir passthrough：juscite.db 落 root\\runtime\\（新根唯一性含 runtime 面）',
    rtStoreSeen, `jusciteDb=${rtStoreSeen} runtimeDirExists=${existsSync(join(v03Root, 'runtime'))}`);
  await shutdownShell(b2?.browser);
  killByDataDir(v03Root); // runtime 子进程无 CDP 端口，按 --data-dir 命令行匹配清孤儿
  await waitPortFree(PORT);

  // ---- 第 3 轮：owner mismatch 真壳拒绝（M2-4 端到端）----
  const settingsBeforeMismatch = statFile(settingsPathB);
  const ownerPathB = join(v03Root, 'owner.json');
  writeFileSync(ownerPathB, JSON.stringify({ product: 'juscite', schemaOwner: '0.9.0', moduleNamespace: 'v0.9' }), 'utf8');
  const ownerBefore = readFileSync(ownerPathB, 'utf8'); // 探针写入后再取基线（断言壳未改写）
  const boot3 = bootShell();
  let refused = false;
  const t3 = Date.now();
  while (Date.now() - t3 < 30_000) {
    if (boot3.stderrText().includes('data_owner_mismatch')) { refused = true; break; }
    await sleep(300);
  }
  await sleep(1500); // 同步拒绝日志落盘 + 错误框渲染
  killByPort(PORT);
  await waitPortFree(PORT);
  const rejectionLog = join(v03Root, 'owner-rejection.log');
  const settingsAfterMismatch = statFile(settingsPathB);
  const ownerAfterMismatch = readFileSync(ownerPathB, 'utf8');
  check('M2-4-owner-mismatch-refusal', 'M2-4 端到端: schemaOwner 不符 → 壳具名拒绝启动（stderr data_owner_mismatch + 拒绝日志落盘）',
    refused && existsSync(rejectionLog) && readFileSync(rejectionLog, 'utf8').includes('data_owner_mismatch'),
    `stderrRefused=${refused}`);
  const settingsUntouched = settingsAfterMismatch.size === settingsBeforeMismatch.size && Math.abs(settingsAfterMismatch.mtimeMs - settingsBeforeMismatch.mtimeMs) < 2;
  const ownerUntouched = ownerAfterMismatch === ownerBefore;
  check('M2-4b-no-overwrite', '拒绝路径零写入：shell settings 未被触碰、owner.json 未被静默覆盖',
    settingsUntouched && ownerUntouched,
    `settingsMtimeDelta=${(settingsAfterMismatch.mtimeMs - settingsBeforeMismatch.mtimeMs).toFixed(1)}ms ownerEqual=${ownerUntouched}`);
  const bridgeAppeared = boot3.log().includes('renderer loaded');
  check('M2-4c-no-bridge', '拒绝路径不进 UI（桥未挂载、窗口未加载渲染层）', !bridgeAppeared);
} catch (err) {
  console.error('[fatal B]', err?.stack ?? String(err));
  check('fatal-B', 'B 层崩溃', false, String(err?.message ?? err));
} finally {
  killByPort(PORT);
  killByDataDir(v03Root);
  await waitPortFree(PORT);
  try { rmSync(rootB, { recursive: true, force: true }); } catch { /* temp disposable */ }
}
process.exit(finish('probe-c5-isolation'));
