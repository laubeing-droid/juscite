/**
 * C5 数据隔离：0.3.0 唯一数据根 + owner.json 属主标记 + 旧数据闸 + 兼容迁移。
 *
 * 设计依据：docs/port-plan-modular-20261117.md §5.4（M2 三层，逐层可机检）
 *   第一层  路径命名空间  <appData>\<userDataBaseName>\v0.3\{shell,runtime,owner.json}
 *   第二层  属主标记      owner.json 缺失=全新初始化；schemaOwner 不符=拒绝启动
 *                         （具名错误码 data_owner_mismatch，绝不静默覆盖）；
 *         旧数据闸        启动时只读探测（仅 existsSync，绝不 open）旧 0.1.0/0.2.0
 *                         标记文件，命中记具名日志 legacy_data_detected: <path>
 *   第三层  模块数据边界  由 runtime ModuleHost 管（不在本文件）。
 *
 * 本模块是纯 Node（零 electron import），以便探针用 node 直接驱动全链机检
 * （probes/probe-c5-isolation.mjs 的 A 层）；Electron 侧只在 index.ts 取值接线。
 *
 * 探针缝（全部缺省=生产语义，变量未设时零影响）：
 *   JUSCITE_DATA_ROOT            0.3.0 根的合成替身（探针 temp 根）；
 *   JUSCITE_LEGACY_USER_DATA_DIR 旧壳 userData 根的合成替身（0.1.0/0.2.0 混居根）；
 *   JUSCITE_LEGACY_RUNTIME_DIR   旧 runtime 数据根（~/.juscite/juscite）的替身；
 *   JUSCITE_MIGRATION_BACKUP_DIR 迁移备份目录的替身（缺省 %TEMP%\juscite-migration-backup-<ts>）。
 * 旧缝 JUSCITE_USER_DATA_DIR（R3 批，直接钉 userData）保持原语义不变：只有它而
 * 无 JUSCITE_DATA_ROOT 时，根治理整体跳过（legacySeamOnly）——B0-R3 类探针零回归，
 * 且绝不触碰真实生产根。
 *
 * 迁移语义（业主现役数据在旧根，兼容接管，具名每步）：
 *   触发 = owner.json 缺失（0.3.0 首启）且旧壳 settings 存在。
 *   1) 整目录备份旧 userData 根 → 备份目录（复制，绝不移动/删除旧根——旧根原样
 *      保留即回滚缝）；
 *   2) 搬迁：读旧 settings → 升级写新根 shell\juscite-settings.json
 *      （version:3、dataDir=<root>\runtime 绝对路径，其余字段原样——含 apiKey，
 *      密文化仍由 settings.prepareSecrets 的既有链处理）；
 *   3) 壳属伴生 JSON（templates / template-sources / document-history /
 *      inline-completion-debug）逐个存在才复制，逐个具名；
 *   4) 失败自动回滚：清掉新根半成品（shell\ 半成品），旧根从未被写，具名
 *      migration_rolled_back；随后仍全新初始化并写 owner.json（具名
 *      migration_skipped_owner_initialized）——宁可业主重填一次 key，也绝不把
 *      业主数据搬丢、搬坏，也绝不因病理态把整个应用搞到不可启动。
 *   runtime 旧数据（~/.juscite/juscite）不迁移（设计 M2-5 裁定：检测到旧数据
 *   但不迁移、日志具名），旧会话原样保留在旧根。
 *   迁移一次性：owner.json 在位后不再触发。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, cpSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

/** 壳设置文件名（与 settings.ts 的 SETTINGS_FILE_NAME 同名；此处不 import 该
 *  electron 模块——data-root 是零 electron 依赖的纯 Node 模块，探针直驱）。 */
const SETTINGS_FILE = 'juscite-settings.json';

/** owner.json 的 schemaOwner 值 = 工程里程碑版本号（port-plan §1.1）。 */
export const SCHEMA_OWNER = '0.3.0';
/** owner.json 的 moduleNamespace 值（§5.4.2 第二层示例逐字段）。 */
export const MODULE_NAMESPACE = 'v0.3';
export const OWNER_FILE_NAME = 'owner.json';

/** 探针缝 env 名（见文件头注释）。 */
export const DATA_ROOT_ENV = 'JUSCITE_DATA_ROOT';
export const LEGACY_USER_DATA_ENV = 'JUSCITE_LEGACY_USER_DATA_DIR';
export const LEGACY_RUNTIME_DIR_ENV = 'JUSCITE_LEGACY_RUNTIME_DIR';
export const MIGRATION_BACKUP_ENV = 'JUSCITE_MIGRATION_BACKUP_DIR';

/** 已退役的 runtime 数据根默认值（settings.ts 契约默认与 0.2 前史）。 */
export const RETIRED_RUNTIME_DATA_DIRS = ['~/.juscite/juscite', '~/.deepseekgui/coreagent'] as const;

/** 壳属伴生 JSON（index.ts 的 JsonCollection 落点），随 settings 一并搬迁。 */
export const SHELL_STATE_FILES = [
  'templates.json',
  'template-sources.json',
  'document-history.json',
  'inline-completion-debug.json'
] as const;

/**
 * 渲染层状态目录（Chromium leveldb 等）——2026-11-19 首启实战补项：vendor
 * 前端把「首配完成」等 UI 状态记在 Local Storage，数据根切换后不随迁会让
 * 渲染层把老用户误判为全新安装、重弹首配向导。目录整体随迁（recursive）。
 */
export const SHELL_STATE_DIRS = ['Local Storage', 'Session Storage', 'IndexedDB'] as const;

/** 旧数据闸的探测名单（§5.4.1 存储路径事实，逐条具名）。 */
export type LegacyKind = '0.1.0-app-db' | '0.1.0-legal-db' | '0.2.0-shell-settings' | '0.2.0-runtime-store';

export interface LegacyHit {
  path: string;
  kind: LegacyKind;
}

export interface DataRoot {
  /** 0.3.0 唯一根。 */
  root: string;
  /** Electron userData（Chromium 缓存/lockfile/壳 JSON）。 */
  shellDir: string;
  /** runtime --data-dir。 */
  runtimeDir: string;
  ownerFile: string;
  /** JUSCITE_DATA_ROOT 缝激活（探针合成根）。 */
  probeSeam: boolean;
  /** 仅旧缝（JUSCITE_USER_DATA_DIR）激活：根治理整体跳过，零行为变化。 */
  legacySeamOnly: boolean;
  /** 旧壳 userData 根（生产=v0.3 父目录；缝=env 替身；缺=null 不探测）。 */
  legacyUserDataDir: string | null;
  /** 旧 runtime 数据根（生产=~/.juscite/juscite；缝=env 替身；缺=null）。 */
  legacyRuntimeDir: string | null;
}

export interface ResolveDataRootOpts {
  appDataPath: string;
  /** Electron 默认 userData 的 basename（packaged=Juscite，dev=juscite-shell）——v0.3 根挂在壳自己的名字下，dev 永不触碰业主生产根。 */
  userDataBaseName: string;
  homePath: string;
  env: NodeJS.ProcessEnv;
}

export function resolveDataRoot(opts: ResolveDataRootOpts): DataRoot {
  const seamRoot = opts.env[DATA_ROOT_ENV]?.trim();
  const legacySeam = opts.env['JUSCITE_USER_DATA_DIR']?.trim();
  if (seamRoot) {
    return {
      root: seamRoot,
      shellDir: join(seamRoot, 'shell'),
      runtimeDir: join(seamRoot, 'runtime'),
      ownerFile: join(seamRoot, OWNER_FILE_NAME),
      probeSeam: true,
      legacySeamOnly: false,
      legacyUserDataDir: opts.env[LEGACY_USER_DATA_ENV]?.trim() || null,
      legacyRuntimeDir: opts.env[LEGACY_RUNTIME_DIR_ENV]?.trim() || null
    };
  }
  if (legacySeam) {
    // R3 旧缝单独激活：语义只到「钉 userData」，根治理不参与（b0r3 类探针零回归）。
    return {
      root: '',
      shellDir: legacySeam,
      runtimeDir: '',
      ownerFile: '',
      probeSeam: false,
      legacySeamOnly: true,
      legacyUserDataDir: null,
      legacyRuntimeDir: null
    };
  }
  const root = join(opts.appDataPath, opts.userDataBaseName, 'v0.3');
  return {
    root,
    shellDir: join(root, 'shell'),
    runtimeDir: join(root, 'runtime'),
    ownerFile: join(root, OWNER_FILE_NAME),
    probeSeam: false,
    legacySeamOnly: false,
    // 旧壳 userData 根 = v0.3 的父目录本身（0.1.0/0.2.0 与 0.3.0 同父并排，§5.4.1）。
    legacyUserDataDir: join(opts.appDataPath, opts.userDataBaseName),
    legacyRuntimeDir: join(opts.homePath, '.juscite', 'juscite')
  };
}

/** settings.agents.juscite.dataDir → 实际 --data-dir（0.3.0 唯一根的最终决定点）。 */
export function resolveRuntimeDataDir(settingValue: string, runtimeDir: string): string {
  const trimmed = settingValue.trim();
  if (!trimmed) return runtimeDir;
  const normalized = trimmed.replace(/\\/g, '/').toLowerCase();
  if ((RETIRED_RUNTIME_DATA_DIRS as readonly string[]).some((r) => normalized === r || normalized.endsWith('/.juscite/juscite') || normalized.endsWith('/.deepseekgui/coreagent'))) {
    return runtimeDir;
  }
  return expandHome(trimmed);
}

function expandHome(p: string): string {
  const t = p.trim();
  if (t === '~') return homedir();
  if (t.startsWith('~/') || t.startsWith('~\\')) return join(homedir(), t.slice(2));
  return t;
}

/** 具名错误：owner.json 存在但 schemaOwner 不符（或文件损坏）。绝不静默覆盖。 */
export class DataOwnerMismatchError extends Error {
  readonly code = 'data_owner_mismatch';
  constructor(detail: string) {
    super(`data_owner_mismatch: ${detail}`);
    this.name = 'DataOwnerMismatchError';
  }
}

/** owner.json 生命周期（§5.4.2 第二层）。缺失→全新初始化；不符→具名拒绝。 */
export function ensureOwner(root: string, ownerFile: string): 'initialized' | 'ok' {
  if (existsSync(ownerFile)) {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(readFileSync(ownerFile, 'utf8')) as Record<string, unknown>;
    } catch (error) {
      throw new DataOwnerMismatchError(`owner.json unreadable (${error instanceof Error ? error.message : String(error)})`);
    }
    if (parsed['schemaOwner'] !== SCHEMA_OWNER) {
      throw new DataOwnerMismatchError(`schemaOwner=${JSON.stringify(parsed['schemaOwner'])} expected ${JSON.stringify(SCHEMA_OWNER)} at ${ownerFile}`);
    }
    return 'ok';
  }
  mkdirSync(root, { recursive: true });
  writeFileSync(
    ownerFile,
    JSON.stringify({ product: 'juscite', schemaOwner: SCHEMA_OWNER, moduleNamespace: MODULE_NAMESPACE, createdAt: new Date().toISOString() }, null, 2),
    'utf8'
  );
  return 'initialized';
}

/** 旧数据闸：只 existsSync，绝不 open（这是「不读取」的可机检边界）。 */
export function detectLegacyData(legacyUserDataDir: string | null, legacyRuntimeDir: string | null): LegacyHit[] {
  const hits: LegacyHit[] = [];
  const probe = (path: string, kind: LegacyKind): void => {
    if (existsSync(path)) hits.push({ path, kind });
  };
  if (legacyUserDataDir) {
    probe(join(legacyUserDataDir, 'app.db'), '0.1.0-app-db');
    probe(join(legacyUserDataDir, 'legal-data', 'legal.db'), '0.1.0-legal-db');
    probe(join(legacyUserDataDir, SETTINGS_FILE), '0.2.0-shell-settings');
  }
  if (legacyRuntimeDir) {
    probe(join(legacyRuntimeDir, 'store.db'), '0.2.0-runtime-store');
    // 业主现役实测：0.2.0 runtime 主库实际文件名是 juscite.db（runtime/src/store/db.ts:238，
    // WAL 伴生 -shm/-wal 不单列）。设计名单原文只写 store.db，在业主机器上会探测落空——
    // 具名补齐，仍只 existsSync、仍绝不 open、仍绝不迁移。
    probe(join(legacyRuntimeDir, 'juscite.db'), '0.2.0-runtime-store');
  }
  return hits;
}

export interface MigrationOutcome {
  migrated: boolean;
  /** 具名结果：no-legacy / backup-failed / legacy-settings-unreadable / rolled-back / done。 */
  reason: 'no-legacy' | 'backup-failed' | 'legacy-settings-unreadable' | 'rolled-back' | 'done';
  backupDir?: string;
}

export interface MigrateOpts {
  root: string;
  shellDir: string;
  runtimeDir: string;
  legacyUserDataDir: string;
  backupDir: string;
  log: (message: string) => void;
}

/**
 * 兼容迁移（语义见文件头）。全程只复制、绝不写旧根——旧根原样保留即回滚缝；
 * 半途失败清掉新根半成品并具名回滚。
 */
export function migrateLegacyShellState(opts: MigrateOpts): MigrationOutcome {
  const legacySettings = join(opts.legacyUserDataDir, SETTINGS_FILE);
  if (!existsSync(legacySettings)) {
    return { migrated: false, reason: 'no-legacy' };
  }
  // 1) 整目录备份（复制）。失败 → 不搬迁（fail-closed），旧根从未被写。
  try {
    cpSync(opts.legacyUserDataDir, opts.backupDir, { recursive: true, force: false });
    opts.log(`migration_backup_done: ${opts.backupDir}`);
  } catch (error) {
    opts.log(`migration_backup_failed: ${error instanceof Error ? error.message : String(error)}`);
    return { migrated: false, reason: 'backup-failed' };
  }
  // 2) 读旧 settings（0.2.0 壳自己的 JSON 明文设置；坏文件绝不带入新根）。
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(readFileSync(legacySettings, 'utf8')) as Record<string, unknown>;
  } catch (error) {
    opts.log(`migration_legacy_settings_unreadable: ${error instanceof Error ? error.message : String(error)}`);
    return { migrated: false, reason: 'legacy-settings-unreadable' };
  }
  const upgraded: Record<string, unknown> = {
    ...doc,
    version: 3,
    agents: {
      ...(typeof doc['agents'] === 'object' && doc['agents'] !== null ? (doc['agents'] as Record<string, unknown>) : {}),
      juscite: {
        ...((doc['agents'] as Record<string, unknown> | undefined)?.['juscite'] as Record<string, unknown> | undefined),
        dataDir: opts.runtimeDir
      }
    }
  };
  try {
    mkdirSync(opts.shellDir, { recursive: true });
    // 3) 搬迁 settings + 伴生壳属 JSON（逐个具名）。
    const targetSettings = join(opts.shellDir, SETTINGS_FILE);
    writeFileSync(targetSettings, JSON.stringify(upgraded, null, 2), 'utf8');
    opts.log(`migration_settings_moved: ${legacySettings} -> ${targetSettings}`);
    for (const name of SHELL_STATE_FILES) {
      const from = join(opts.legacyUserDataDir, name);
      if (!existsSync(from)) continue;
      const to = join(opts.shellDir, name);
      cpSync(from, to, { force: false });
      opts.log(`migration_state_moved: ${name}`);
    }
    for (const dir of SHELL_STATE_DIRS) {
      const from = join(opts.legacyUserDataDir, dir);
      if (!existsSync(from)) continue;
      const to = join(opts.shellDir, dir);
      cpSync(from, to, { recursive: true, force: false });
      opts.log(`migration_state_dir_moved: ${dir}`);
    }
    opts.log(`migration_done: legacy=${opts.legacyUserDataDir} newRoot=${opts.root} backup=${opts.backupDir}`);
    return { migrated: true, reason: 'done', backupDir: opts.backupDir };
  } catch (error) {
    // 4) 失败自动回滚：只清迁移自己写的具名产物（绝不 rm 整个 shellDir——
    //    里面若有第三方内容不得误伤）；旧根从未被写。
    opts.log(`migration_failed: ${error instanceof Error ? error.message : String(error)}`);
    // 逐项独立清理（force 单删文件；目录态为本迁移写入的渲染层存储，recursive 删）。
    for (const name of [SETTINGS_FILE, ...SHELL_STATE_FILES]) {
      try {
        const p = join(opts.shellDir, name);
        if (existsSync(p) && statSync(p).isFile()) rmSync(p, { force: true });
      } catch {
        /* 单项清理失败不阻断其余 */
      }
    }
    for (const dir of SHELL_STATE_DIRS) {
      try {
        const p = join(opts.shellDir, dir);
        if (existsSync(p) && statSync(p).isDirectory()) rmSync(p, { recursive: true, force: true });
      } catch {
        /* 单项清理失败不阻断其余 */
      }
    }
    try {
      if (existsSync(opts.shellDir) && readdirSync(opts.shellDir).length === 0) rmSync(opts.shellDir, { recursive: true, force: true });
    } catch {
      /* 空目录回收失败不影响回滚语义 */
    }
    opts.log('migration_rolled_back: new-root half-state removed; legacy root untouched');
    return { migrated: false, reason: 'rolled-back' };
  }
}

export interface PrepareDataRootOpts {
  dataRoot: DataRoot;
  /** 迁移备份目录（index.ts 用 resolveBackupDir 组装；探针传替身路径）。 */
  backupDir: string;
  env: NodeJS.ProcessEnv;
  log: (message: string) => void;
}

export interface PrepareDataRootResult {
  owner: 'initialized' | 'ok';
  migration: MigrationOutcome | null;
}

/**
 * 启动期根治理总入口（index.ts 在 setPath userData 之后、SettingsStore 之前调）：
 *   旧数据闸（每次启动，具名）→ owner 校验 → 缺失时迁移 → 初始化。
 * mismatch 抛 DataOwnerMismatchError 由壳层显具名对话框并退出（绝不静默覆盖）。
 */
export function prepareDataRoot(opts: PrepareDataRootOpts): PrepareDataRootResult {
  const { dataRoot } = opts;
  if (dataRoot.legacySeamOnly) return { owner: 'ok', migration: null };
  for (const hit of detectLegacyData(dataRoot.legacyUserDataDir, dataRoot.legacyRuntimeDir)) {
    opts.log(`legacy_data_detected: ${hit.path} (${hit.kind})`);
  }
  if (existsSync(dataRoot.ownerFile)) {
    return { owner: ensureOwner(dataRoot.root, dataRoot.ownerFile), migration: null };
  }
  const legacySettings = dataRoot.legacyUserDataDir ? join(dataRoot.legacyUserDataDir, SETTINGS_FILE) : null;
  const migration = legacySettings && existsSync(legacySettings)
    ? migrateLegacyShellState({
        root: dataRoot.root,
        shellDir: dataRoot.shellDir,
        runtimeDir: dataRoot.runtimeDir,
        legacyUserDataDir: dataRoot.legacyUserDataDir!,
        backupDir: opts.backupDir,
        log: opts.log
      })
    : null;
  if (migration && !migration.migrated) {
    // 迁移未成（备份失败/坏文件/回滚）：仍全新初始化（旧根原样=数据零丢失），
    // 具名记录迁移窗口就此关闭，绝不静默。
    opts.log(`migration_skipped_owner_initialized: reason=${migration.reason}; legacy root preserved at ${dataRoot.legacyUserDataDir}`);
  }
  const owner = ensureOwner(dataRoot.root, dataRoot.ownerFile);
  return { owner, migration };
}

/** 生产备份目录：%TEMP%\juscite-migration-backup-<ts>（探针可用 MIGRATION_BACKUP_ENV 替身）。 */
export function resolveBackupDir(env: NodeJS.ProcessEnv): string {
  const fromEnv = env[MIGRATION_BACKUP_ENV]?.trim();
  if (fromEnv) return fromEnv;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return join(tmpdir(), `juscite-migration-backup-${stamp}`);
}
