/**
 * Shell settings: one JSON document in userData.
 *
 * SHAPE IS A CONTRACT WITH THE RENDERER (defect CD-4/CD-5). The vendored
 * renderer reads `settings.agents.juscite.{port,autoStart,dataDir,runtimeToken,
 * insecure,...}` to decide whether the runtime is reachable; a flat settings
 * object leaves `agents.juscite` undefined and the composer latches to
 * "请先连接运行时" forever. Every default below is reversed from the artifact's
 * `defaultJusciteRuntimeSettings` and its sub-defaults.
 *
 * B0-R3 KEYCHAIN DEBT REPAID (ISSUES 0.2.0 plaintext key at rest): `apiKey`
 * fields ARE part of the renderer-facing shape and are decrypted into memory on
 * boot (`prepareSecrets()`), but `persist()` writes them as
 * `enc:<base64(safeStorage.encryptString(...))>` — the FILE never carries a
 * plaintext key. A first boot over a legacy plaintext file migrates it once,
 * in place, without asking the user to re-enter the key.
 *
 * A1167/C092 PLAINTEXT FALLBACK REMOVED: when the OS keyring is unavailable
 * (`safeStorage` unusable, or `JUSCITE_KEYCHAIN_OFF=1` for probes) there is NO
 * plaintext-at-rest branch anymore. `persist()` refuses the write with a named
 * error instead of writing plaintext; `prepareSecrets()` works on a local
 * candidate and only commits after every necessary credential is prepared and
 * the encrypted file atomically replaced - a corrupt `enc:` field is kept
 * opaque and retried, never cleared and overwritten. Legacy plaintext keys
 * stay byte-for-byte on disk (named "pending disposal") and never reach the
 * model child env: the provider face reports the named unprepared error until
 * preparation succeeds.
 */
import { app, safeStorage } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const SETTINGS_FILE_NAME = 'juscite-settings.json';
export const LEGACY_SETTINGS_FILE_NAME = 'deepseek-gui-settings.json';

/** At-rest format for credential fields: `enc:` + base64(safeStorage blob). */
export const ENC_PREFIX = 'enc:';
/** Named refusal (A1167): a credential write would need plaintext at rest. */
export const PLAINTEXT_AT_REST_REFUSED = 'settings_plaintext_at_rest_refused';
/** Reserved renderer placeholder, never a credential or a persisted setting. */
export const SECRET_MASK = '__JUSCITE_SECRET_REDACTED__';
const SECRET_MASK_PREFIX = '__JUSCITE_SECRET_';
export interface RendererSettingsSnapshot extends ShellSettings {
  credentialsRedacted: boolean;
  credentialStatus: Record<string, { configured: boolean; redacted: boolean }>;
}
/** Probe seam: force the plaintext-at-rest fallback branch (named, never silent). */
export const KEYCHAIN_OFF_ENV = 'JUSCITE_KEYCHAIN_OFF';

/** P13-W33 A0611：关闭窗口行为三态（ask=每次询问 / quit=退出 / minimize_to_tray=最小化到托盘）。 */
export type CloseBehavior = 'ask' | 'quit' | 'minimize_to_tray';
export const CLOSE_BEHAVIOR_VALUES: readonly CloseBehavior[] = ['ask', 'quit', 'minimize_to_tray'];
export const DEFAULT_CLOSE_BEHAVIOR: CloseBehavior = 'ask';

/**
 * P13-W33 A0611：三态归一化＋历史值迁移。
 * 合法三态原样；否则按旧 runInBackground 迁移（true→minimize_to_tray、false→quit）；
 * 其余未知/缺失值回落默认 'ask'。
 */
export function normalizeCloseBehavior(closeBehavior: unknown, legacyRunInBackground?: unknown): CloseBehavior {
  if (closeBehavior === 'ask' || closeBehavior === 'quit' || closeBehavior === 'minimize_to_tray') return closeBehavior;
  if (legacyRunInBackground === true) return 'minimize_to_tray';
  if (legacyRunInBackground === false) return 'quit';
  return DEFAULT_CLOSE_BEHAVIOR;
}

/** One credential field, addressed in place on a settings document. */
export interface SecretFieldRef {
  /** Dotted path, for named logs only (never the value). */
  readonly name: string;
  read(): string;
  write(value: string): void;
}

/** Every `apiKey` field the shell persists, on the given document. */
export function secretFieldsOf(doc: ShellSettings): SecretFieldRef[] {
  const fields: SecretFieldRef[] = [];
  const at = (obj: unknown, key: string): { get(): unknown; set(v: unknown): void } | null => {
    if (!obj || typeof obj !== 'object') return null;
    const rec = obj as Record<string, unknown>;
    return { get: () => rec[key], set: (v: unknown) => { rec[key] = v; } };
  };
  const push = (name: string, obj: unknown, key: string): void => {
    const slot = at(obj, key);
    if (!slot) return;
    fields.push({
      name,
      read: () => (typeof slot.get() === 'string' ? (slot.get() as string) : ''),
      write: (v: string) => slot.set(v)
    });
  };
  push('agents.juscite.apiKey', doc.agents?.juscite, 'apiKey');
  push('provider.apiKey', doc.provider, 'apiKey');
  const providers = (doc.provider as { providers?: unknown } | undefined)?.providers;
  if (Array.isArray(providers)) {
    providers.forEach((row, index) => push(`provider.providers[${index}].apiKey`, row, 'apiKey'));
  }
  const inline = (doc.write as { inlineCompletion?: unknown } | undefined)?.inlineCompletion;
  push('write.inlineCompletion.apiKey', inline, 'apiKey');
  return fields;
}

function isKeychainUsable(): boolean {
  if (process.env[KEYCHAIN_OFF_ENV] === '1') return false;
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

export const DEFAULT_RUNTIME_DATA_DIR = '~/.juscite/juscite';
const LEGACY_COREAGENT_DATA_DIR = '~/.deepseekgui/coreagent';
export const DEFAULT_RUNTIME_PORT = 8899;
const LEGACY_LOCAL_HTTP_DEFAULT_PORT = 7878;
const DEFAULT_MODEL = 'deepseek-flash';
const DEFAULT_APPROVAL_POLICY = 'auto';
const DEFAULT_SANDBOX_MODE = 'danger-full-access';

/**
 * `AppSettingsPatch` object groups whose patch payload carries Partial<> merge
 * semantics (PIT #80): a patch that names the group but not every field must
 * keep the unnamed fields. `agents` and `write` have dedicated merge paths in
 * `patch()`; everything not in this set replaces wholesale (scalar keys and
 * unknown legacy keys).
 */
const PATCH_MERGE_GROUPS: ReadonlySet<string> = new Set([
  'provider',
  'log',
  'notifications',
  'appBehavior',
  'keyboardShortcuts',
  'claw',
  'schedule',
  'guiUpdate'
]);

/** Reversed field-for-field from the artifact. */
export interface JusciteRuntimeSettings {
  binaryPath: string;
  port: number;
  autoStart: boolean;
  codexBinaryPath: string;
  apiKey: string;
  baseUrl: string;
  providerId: string;
  runtimeToken: string;
  dataDir: string;
  model: string;
  approvalPolicy: string;
  sandboxMode: string;
  restrictFileAccessToWorkspace: boolean;
  tokenEconomyMode: boolean;
  tokenEconomy: {
    enabled: boolean;
    compressToolDescriptions: boolean;
    compressToolResults: boolean;
    conciseResponses: boolean;
    historyHygiene: {
      maxToolResultLines: number;
      maxToolResultBytes: number;
      maxToolResultTokens: number;
      maxToolArgumentStringBytes: number;
      maxArrayItems: number;
    };
  };
  insecure: boolean;
  endpointFormat: string;
  mcpSearch: {
    enabled: boolean;
    mode: string;
    autoThresholdToolCount: number;
    topKDefault: number;
    topKMax: number;
    minScore: number;
  };
  storage: { backend: string; sqlitePath: string };
  contextCompaction: {
    defaultSoftThreshold: number;
    defaultHardThreshold: number;
    summaryMode: string;
    summaryTimeoutMs: number;
    summaryMaxTokens: number;
    summaryInputMaxBytes: number;
  };
  runtimeTuning: {
    toolStorm: { enabled: boolean; windowSize: number; threshold: number };
    toolArgumentRepair: { maxStringBytes: number };
  };
}

export interface ShellSettings {
  version: number;
  locale: string;
  theme: string;
  uiFontScale: string;
  provider: Record<string, unknown>;
  agents: { juscite: JusciteRuntimeSettings };
  workspaceRoot: string;
  log: { enabled: boolean; retentionDays: number };
  notifications: { turnComplete: boolean };
  appBehavior: { openAtLogin: boolean; startMinimized: boolean; closeToTray: boolean };
  keyboardShortcuts: { bindings: Record<string, unknown> };
  guiUpdate: { channel: string };
  write: Record<string, unknown>;
  claw: Record<string, unknown>;
  schedule: Record<string, unknown>;
  updateBaseUrl: string;
  closeBehavior: CloseBehavior;
  [key: string]: unknown;
}

export const DEFAULT_WRITE_WORKSPACE_ROOT = '~/.juscite/write_workspace';
const DEFAULT_SCHEDULE_INTERNAL_PORT = 8788;
const DEFAULT_WEIXIN_BRIDGE_RPC_URL = 'http://127.0.0.1:18790/api/v1/admin/rpc';
const DEFAULT_GUI_UPDATE_CHANNEL = 'stable';
const DEFAULT_UI_FONT_SCALE = '100';

/**
 * Reversed from the artifact's `defaultClawSettings`. `channels` MUST be an
 * array: the renderer dereferences `settings.claw.channels` WITHOUT a guard in
 * the connect path, and its absence aborted the whole connection with
 * "Cannot read properties of undefined (reading 'channels')" (defect CD-5).
 */
function defaultClawSettings(): Record<string, unknown> {
  return {
    enabled: false,
    skills: { defaultNames: [], extraDirs: [], promptPrefix: '' },
    im: {
      enabled: false,
      provider: 'feishu',
      port: 8787,
      path: '/claw/im',
      secret: '',
      weixinBridgeUrl: DEFAULT_WEIXIN_BRIDGE_RPC_URL,
      workspaceRoot: '',
      model: DEFAULT_MODEL,
      mode: 'agent',
      responseTimeoutMs: 120_000
    },
    channels: [],
    tasks: []
  };
}

function defaultScheduleSettings(): Record<string, unknown> {
  return {
    enabled: false,
    defaultWorkspaceRoot: '',
    model: DEFAULT_MODEL,
    mode: 'agent',
    promptPrefix: '',
    skills: { defaultNames: [], extraDirs: [] },
    keepAwake: false,
    internal: { port: DEFAULT_SCHEDULE_INTERNAL_PORT, secret: '' },
    tasks: []
  };
}

function defaultWriteSettings(): Record<string, unknown> {
  return {
    defaultWorkspaceRoot: DEFAULT_WRITE_WORKSPACE_ROOT,
    activeWorkspaceRoot: DEFAULT_WRITE_WORKSPACE_ROOT,
    workspaces: [DEFAULT_WRITE_WORKSPACE_ROOT],
    inlineCompletion: {
      enabled: true,
      retrievalEnabled: true,
      longCompletionEnabled: true,
      apiKey: '',
      baseUrl: '',
      inheritModel: true,
      model: DEFAULT_MODEL,
      debounceMs: 650,
      longDebounceMs: 1_200
    }
  };
}

export function defaultJusciteRuntimeSettings(): JusciteRuntimeSettings {
  return {
    binaryPath: '',
    port: DEFAULT_RUNTIME_PORT,
    autoStart: true,
    codexBinaryPath: '',
    apiKey: '',
    baseUrl: '',
    providerId: '',
    runtimeToken: '',
    dataDir: DEFAULT_RUNTIME_DATA_DIR,
    model: DEFAULT_MODEL,
    approvalPolicy: DEFAULT_APPROVAL_POLICY,
    sandboxMode: DEFAULT_SANDBOX_MODE,
    restrictFileAccessToWorkspace: false,
    tokenEconomyMode: false,
    tokenEconomy: {
      enabled: false,
      compressToolDescriptions: true,
      compressToolResults: true,
      conciseResponses: true,
      historyHygiene: {
        maxToolResultLines: 320,
        maxToolResultBytes: 32 * 1024,
        maxToolResultTokens: 8_000,
        maxToolArgumentStringBytes: 32 * 1024,
        maxArrayItems: 80
      }
    },
    // Dev/source builds run the runtime with --insecure (parity with the
    // packaged 0.2.0 shell). The renderer must see this or it waits for a token.
    insecure: true,
    endpointFormat: '',
    mcpSearch: {
      enabled: true,
      mode: 'auto',
      autoThresholdToolCount: 24,
      topKDefault: 5,
      topKMax: 10,
      minScore: 0.15
    },
    storage: { backend: 'hybrid', sqlitePath: '' },
    contextCompaction: {
      defaultSoftThreshold: 16_000,
      defaultHardThreshold: 24_000,
      summaryMode: 'heuristic',
      summaryTimeoutMs: 15_000,
      summaryMaxTokens: 8_000,
      summaryInputMaxBytes: 512 * 1024
    },
    runtimeTuning: {
      toolStorm: { enabled: true, windowSize: 8, threshold: 3 },
      toolArgumentRepair: { maxStringBytes: 512 * 1024 }
    }
  };
}

export function defaultSettings(): ShellSettings {
  return {
    version: 1,
    locale: 'zh',
    theme: 'system',
    uiFontScale: DEFAULT_UI_FONT_SCALE,
    documentLayoutEngine: 'modern',
    legalConsent: null,
    provider: {},
    agents: { juscite: defaultJusciteRuntimeSettings() },
    workspaceRoot: join(homedir(), 'Desktop'),
    log: { enabled: true, retentionDays: 2 },
    notifications: { turnComplete: true },
    appBehavior: { openAtLogin: false, startMinimized: false, closeToTray: false },
    keyboardShortcuts: { bindings: {} },
    guiUpdate: { channel: DEFAULT_GUI_UPDATE_CHANNEL },
    write: defaultWriteSettings(),
    claw: defaultClawSettings(),
    schedule: defaultScheduleSettings(),
    updateBaseUrl: '',
    closeBehavior: DEFAULT_CLOSE_BEHAVIOR
  };
}

function expandHome(p: string): string {
  const t = p.trim();
  if (t === '~') return homedir();
  if (t.startsWith('~/') || t.startsWith('~\\')) return join(homedir(), t.slice(2));
  return t;
}

/** Upgrade the retired data-dir default instead of reading it (M2 red line).
 *  C5：这里只负责把更早的退役默认升到 ~/.juscite/juscite；该值是否再落到
 *  0.3.0 唯一根的 runtime\ 由 data-root.resolveRuntimeDataDir 在启动装配时决定。 */
export function upgradeLegacyDataDir(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_RUNTIME_DATA_DIR;
  const trimmed = value.trim();
  if (!trimmed) return DEFAULT_RUNTIME_DATA_DIR;
  const normalized = trimmed.replace(/\\/g, '/').toLowerCase();
  if (normalized === LEGACY_COREAGENT_DATA_DIR || normalized.endsWith('/.deepseekgui/coreagent')) {
    return DEFAULT_RUNTIME_DATA_DIR;
  }
  return trimmed;
}

export function upgradeLegacyPort(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(n) || n <= 0 || n > 65535) return DEFAULT_RUNTIME_PORT;
  if (n === LEGACY_LOCAL_HTTP_DEFAULT_PORT) return DEFAULT_RUNTIME_PORT;
  return n;
}

export class SettingsStore {
  readonly path: string;
  private value: ShellSettings;
  private readonly onLog: (message: string) => void;

  constructor(userDataPath: string = app.getPath('userData'), onLog: (message: string) => void = () => {}) {
    this.path = join(userDataPath, SETTINGS_FILE_NAME);
    this.onLog = onLog;
    this.value = this.load();
  }

  /**
   * B0-R3 boot step (called from bootstrap BEFORE any IPC is bound and again
   * before every real model spawn - idempotent, and RETRYABLE in the same
   * process while unprepared):
   *  - decrypt every `enc:` field into memory (renderer face unchanged), and
   *  - when the file still holds a legacy plaintext key AND the OS keyring is
   *    usable, rewrite the file encrypted in place (migration, one pass, no
   *    user interaction).
   * A1167/C092: all decryption/encryption happens on a LOCAL candidate;
   * `this.value` and the file only move after every necessary credential is
   * prepared AND the encrypted rewrite atomically replaced the file. Any
   * failure keeps the original file and the original opaque `enc:` fields
   * (a corrupt `enc:` value is never cleared and overwritten) and leaves
   * `secretsPrepared = false` - the model face stays named-unavailable and a
   * later call may retry (e.g. after the OS keyring returns). Legacy plaintext
   * keys stay byte-for-byte on disk with a named "pending disposal" line.
   */
  private secretsPrepared = false;

  prepareSecrets(): boolean {
    if (this.secretsPrepared) return true; // idempotent: early boot + every model spawn call this
    const usable = isKeychainUsable();
    if (!usable) {
      this.logNamed(
        `keychain: safeStorage unavailable${process.env[KEYCHAIN_OFF_ENV] === '1' ? ` (${KEYCHAIN_OFF_ENV}=1)` : ''}; ` +
        'credential writes are REFUSED (never plaintext at rest) and unprepared credentials stay unavailable to the model face'
      );
    }
    const candidate = structuredClone(this.value);
    let decrypted = 0;
    let legacyPlaintext = 0;
    let failed = false;
    for (const field of secretFieldsOf(candidate)) {
      const value = field.read();
      if (!value) continue;
      if (value.startsWith(ENC_PREFIX)) {
        if (!usable) {
          failed = true;
          this.logNamed(`keychain: ${field.name} is encrypted but the OS keyring is unavailable; opaque enc field kept (fail-closed, retryable once the keyring returns)`);
          continue;
        }
        try {
          field.write(safeStorage.decryptString(Buffer.from(value.slice(ENC_PREFIX.length), 'base64')));
          decrypted += 1;
        } catch (error) {
          failed = true;
          this.logNamed(
            `keychain: decrypt FAILED for ${field.name}; opaque enc field kept ` +
            `(${error instanceof Error ? error.message : String(error)})`
          );
        }
      } else {
        legacyPlaintext += 1;
      }
    }
    if (failed) return false;
    if (usable && legacyPlaintext > 0) {
      // Migrate the file in place once: encrypt + atomic rename, then commit.
      let wrote = false;
      try {
        wrote = this.persist(candidate);
      } catch (error) {
        this.logNamed(`keychain: encrypted rewrite failed (${error instanceof Error ? error.message : String(error)})`);
      }
      if (!wrote) return false; // original file + original enc: fields intact; retry later
    }
    if (!usable && legacyPlaintext > 0) {
      this.logNamed(`keychain: ${legacyPlaintext} plaintext apiKey field(s) pending disposal (OS keyring unavailable; original file kept, values not sent to the model face)`);
      return false;
    }
    this.value = candidate;
    this.secretsPrepared = true;
    if (decrypted > 0) {
      this.logNamed(`keychain: decrypted ${decrypted} apiKey field(s) into memory for the renderer face`);
    }
    if (legacyPlaintext > 0) {
      this.logNamed(`keychain: migrated ${legacyPlaintext} plaintext apiKey field(s) to safeStorage at rest (${SETTINGS_FILE_NAME})`);
    }
    return true;
  }

  private logNamed(message: string): void {
    this.onLog(message);
  }

  private load(): ShellSettings {
    const defaults = defaultSettings();
    const candidates = [this.path, join(dirname(this.path), LEGACY_SETTINGS_FILE_NAME)];
    for (const candidate of candidates) {
      if (!existsSync(candidate)) continue;
      try {
        const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as Record<string, unknown>;
        // 学习迭代已砍（2026-11-24）：旧设置文件里残留的 learningIteration 键读入即丢弃，不再回写
        const {
          learningIteration: _droppedLearningIteration,
          nativeAudit: _droppedNativeAudit,
          runInBackground: legacyRunInBackground,
          closeBehavior: rawCloseBehavior,
          ...parsedRest
        } = parsed;
        // P13-W33 A0611：closeBehavior 三态归一化＋runInBackground 历史值迁移（只读归一，不丢语义）。
        const closeBehavior = normalizeCloseBehavior(rawCloseBehavior, legacyRunInBackground);
        if (rawCloseBehavior !== undefined && rawCloseBehavior !== closeBehavior) {
          this.logNamed(`settings: unknown closeBehavior ${JSON.stringify(rawCloseBehavior)} fell back to '${closeBehavior}' (${SETTINGS_FILE_NAME})`);
        } else if (rawCloseBehavior === undefined && typeof legacyRunInBackground === 'boolean') {
          this.logNamed(`settings: migrated legacy runInBackground=${legacyRunInBackground} -> closeBehavior='${closeBehavior}' (${SETTINGS_FILE_NAME})`);
        }
        const runtimeRawRaw = ((parsed['agents'] as Record<string, unknown> | undefined)?.['juscite'] ?? {}) as Record<string, unknown>;
        // A04 登录面已砍（2026-11-24 #100）：旧设置里残留的 authMode 键（含
        // 'chatgpt'）读入即丢弃，不再回写（壳 UI/IPC/工具三通道同步退役）。
        const { authMode: _droppedAuthMode, ...runtimeRawRest } = runtimeRawRaw;
        const runtimeRaw = runtimeRawRest as Partial<JusciteRuntimeSettings>;
        const claw = { ...defaultClawSettings(), ...((parsed['claw'] as Record<string, unknown> | undefined) ?? {}) };
        if (!Array.isArray(claw['channels'])) claw['channels'] = [];
        if (!Array.isArray(claw['tasks'])) claw['tasks'] = [];
        return {
          ...defaults,
          ...parsedRest,
          provider: (parsed['provider'] as Record<string, unknown> | undefined) ?? {},
          log: { ...defaults.log, ...((parsed['log'] as object | undefined) ?? {}) },
          notifications: { ...defaults.notifications, ...((parsed['notifications'] as object | undefined) ?? {}) },
          guiUpdate: { ...defaults.guiUpdate, ...((parsed['guiUpdate'] as object | undefined) ?? {}) },
          claw,
          schedule: { ...defaultScheduleSettings(), ...((parsed['schedule'] as Record<string, unknown> | undefined) ?? {}) },
          write: { ...defaultWriteSettings(), ...((parsed['write'] as Record<string, unknown> | undefined) ?? {}) },
          closeBehavior,
          agents: {
            juscite: {
              ...defaults.agents.juscite,
              ...runtimeRaw,
              port: upgradeLegacyPort(runtimeRaw.port),
              dataDir: upgradeLegacyDataDir(runtimeRaw.dataDir)
            }
          }
        } as ShellSettings;
      } catch {
        // A malformed settings file must not brick the shell.
        continue;
      }
    }
    return defaults;
  }

  /** Full settings document, exactly as the renderer expects it. */
  get(): Readonly<ShellSettings> {
    return this.value;
  }

  /** Public renderer copy. Only the existing secretFieldsOf closed set is masked. */
  rendererSnapshot(revealSecrets = false): RendererSettingsSnapshot {
    const snapshot = structuredClone(this.value) as RendererSettingsSnapshot;
    snapshot.credentialsRedacted = !revealSecrets;
    snapshot.credentialStatus = {};
    for (const field of secretFieldsOf(snapshot)) {
      snapshot.credentialStatus[field.name] = { configured: !!field.read(), redacted: !revealSecrets };
      if (!revealSecrets) field.write(SECRET_MASK);
    }
    return snapshot;
  }

  /** The runtime row (`settings.agents.juscite`). */
  runtime(): Readonly<JusciteRuntimeSettings> {
    return this.value.agents.juscite;
  }

  /**
   * Patch with `AppSettingsPatch` group semantics (PIT #80, RV-33):
   *  - `agents` keeps its deep merge into `agents.juscite`;
   *  - `write` merges group-internally, aligned with the shared
   *    `mergeWriteSettings` merge semantics (a partial patch such as only
   *    `activeWorkspaceRoot` from the write workspace picker must never wipe
   *    sibling fields the sender did not include — previously the whole
   *    top-level key was replaced and `inlineCompletion`/`defaultWorkspaceRoot`
   *    were permanently lost; the inline sub-merge of `inlineCompletion`
   *    mirrors `mergeWriteSettings`'s `{...current, ...patch}` at that level).
   *    NOT imported from shared/app-settings-write on purpose: any import of
   *    the shared app-settings graph pulls `keyboard-shortcuts.ts` into the
   *    node tsconfig program and trips its noUncheckedIndexedAccess 存量红点
   *    (#97 具名先例) — main keeps a self-contained merge;
   *  - the other object groups of `AppSettingsPatch` merge shallowly
   *    (`{claw: {channels}}` keeps `claw.tasks`; arrays inside the patch
   *    still replace wholesale);
   *  - bare scalar keys (locale/theme/workspaceRoot/...) replace as before.
   */
  patch(partial: Record<string, unknown>): ShellSettings {
    const next = structuredClone(this.value);
    // Projection metadata is read-only, including on a whole-snapshot round trip.
    delete next.nativeAudit;
    delete next.credentialsRedacted;
    delete next.credentialStatus;
    const incomingPatch = structuredClone(partial);
    delete incomingPatch.nativeAudit;
    delete incomingPatch.credentialsRedacted;
    delete incomingPatch.credentialStatus;
    for (const [key, value] of Object.entries(incomingPatch)) {
      if (key === 'agents' && value && typeof value === 'object') {
        const incoming = (value as { juscite?: Partial<JusciteRuntimeSettings> }).juscite ?? {};
        next.agents = { juscite: { ...next.agents.juscite, ...incoming } };
      } else if (key === 'write' && value && typeof value === 'object' && !Array.isArray(value)) {
        const currentWrite = (this.value.write ?? {}) as Record<string, unknown>;
        const incomingWrite = value as Record<string, unknown>;
        const nextWrite: Record<string, unknown> = { ...currentWrite, ...incomingWrite };
        if (incomingWrite.inlineCompletion && typeof incomingWrite.inlineCompletion === 'object' && !Array.isArray(incomingWrite.inlineCompletion)) {
          nextWrite.inlineCompletion = {
            ...((currentWrite.inlineCompletion ?? {}) as Record<string, unknown>),
            ...(incomingWrite.inlineCompletion as Record<string, unknown>)
          };
        }
        next.write = nextWrite as ShellSettings['write'];
      } else if (PATCH_MERGE_GROUPS.has(key) && value && typeof value === 'object' && !Array.isArray(value)) {
        const current = this.value[key];
        next[key] = {
          ...(current && typeof current === 'object' && !Array.isArray(current)
            ? (current as Record<string, unknown>)
            : {}),
          ...(value as Record<string, unknown>)
        };
      } else {
        (next as Record<string, unknown>)[key] = value;
      }
    }
    const previous = new Map(secretFieldsOf(this.value).map(field => [field.name, field.read()]));
    const oldRows = this.value.provider.providers;
    const nextRows = next.provider.providers;
    for (const field of secretFieldsOf(next)) {
      if (field.read() !== SECRET_MASK) continue;
      const providerIndex = /^provider\.providers\[(\d+)\]\.apiKey$/.exec(field.name);
      if (providerIndex) {
        const row = Array.isArray(nextRows) ? nextRows[Number(providerIndex[1])] as Record<string, unknown> | undefined : undefined;
        const id = row?.id;
        const matches = typeof id === 'string' && id.length > 0 && Array.isArray(oldRows)
          ? oldRows.filter(candidate => candidate && typeof candidate === 'object' && (candidate as Record<string, unknown>).id === id)
          : [];
        if (matches.length !== 1 || !Array.isArray(nextRows)
          || nextRows.filter(candidate => candidate && typeof candidate === 'object' && (candidate as Record<string, unknown>).id === id).length !== 1) {
          throw new Error('settings_secret_mask_source_missing');
        }
        const value = (matches[0] as Record<string, unknown>).apiKey;
        field.write(typeof value === 'string' ? value : '');
      } else {
        if (!previous.has(field.name)) throw new Error('settings_secret_mask_source_missing');
        field.write(previous.get(field.name)!);
      }
    }
    // A renderer mask refers to its own field. On a provider switch the runtime
    // credential must instead bind to that provider, never to the old runtime key.
    if (next.agents.juscite.providerId !== this.value.agents.juscite.providerId) {
      const incomingKey = (partial.agents as { juscite?: { apiKey?: unknown } } | undefined)?.juscite?.apiKey;
      if (incomingKey === undefined || incomingKey === SECRET_MASK || incomingKey === this.value.agents.juscite.apiKey) {
        const profiles = Array.isArray(nextRows) ? nextRows.filter(row => row && typeof row === 'object'
          && (row as Record<string, unknown>).id === next.agents.juscite.providerId) : [];
        const profile = profiles.length === 1 ? profiles[0] as Record<string, unknown> : undefined;
        next.agents.juscite.apiKey = typeof profile?.apiKey === 'string' ? profile.apiKey : '';
        next.agents.juscite.baseUrl = typeof profile?.baseUrl === 'string' ? profile.baseUrl : '';
        next.agents.juscite.endpointFormat = typeof profile?.endpointFormat === 'string' ? profile.endpointFormat : 'chat_completions';
      }
    }
    // Reject unknown/unconsumed placeholders, including outside the secret set.
    // This reserves one explicit sentinel namespace; it does not guess new secrets.
    if (JSON.stringify(next).includes(SECRET_MASK_PREFIX)) throw new Error('settings_secret_mask_invalid');
    next.agents.juscite.dataDir = upgradeLegacyDataDir(next.agents.juscite.dataDir);
    next.agents.juscite.port = upgradeLegacyPort(next.agents.juscite.port);
    // A1167: persist FIRST; only a successful atomic replace commits the new
    // document to memory. A plaintext refusal (keychain unavailable) or a write
    // failure leaves `this.value` untouched (rollback = no-op) and raises named.
    if (!this.persist(next)) throw new Error(PLAINTEXT_AT_REST_REFUSED);
    this.value = next;
    return this.value;
  }

  /** Patch only the runtime row. */
  patchRuntime(partial: Partial<JusciteRuntimeSettings>): ShellSettings {
    return this.patch({ agents: { juscite: partial } });
  }

  resolvedDataDir(): string {
    return expandHome(this.value.agents.juscite.dataDir);
  }

  /**
   * A1167/C092: serialize the GIVEN document as a CLONE with credential fields
   * encrypted and atomically replace the file. Returns false WITHOUT writing
   * anything when a non-empty unencrypted credential would have to hit disk as
   * plaintext (OS keyring unavailable): no temp file, no rename, caller state
   * untouched. Never mutates `this.value` (it keeps plaintext so the
   * renderer/IPC face is byte-for-byte unchanged).
   */
  private persist(doc: ShellSettings = this.value): boolean {
    const clone = JSON.parse(JSON.stringify(doc)) as ShellSettings;
    const usable = isKeychainUsable();
    for (const field of secretFieldsOf(clone)) {
      const value = field.read();
      if (!value || value.startsWith(ENC_PREFIX)) continue;
      if (!usable) return false; // named refusal at the caller; nothing written
      field.write(ENC_PREFIX + safeStorage.encryptString(value).toString('base64'));
    }
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(clone, null, 2), 'utf8');
    renameSync(tmp, this.path);
    return true;
  }
}
