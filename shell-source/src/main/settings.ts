/**
 * Shell settings: one JSON document in userData with OS keychain-backed apiKey
 * encryption at rest (fail-closed, never writing plaintext credentials).
 */
import { app, safeStorage } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { errorMessage, expandHome, isPlainRecord, SETTINGS_FILE_NAME, writeFileAtomic } from './main-utils.js';
import {
  DEFAULT_CLOSE_BEHAVIOR,
  defaultClawSettings,
  defaultScheduleSettings,
  defaultSettings,
  defaultWriteSettings,
  upgradeLegacyDataDir,
  upgradeLegacyPort,
  type JusciteRuntimeSettings,
  type ShellSettings
} from './settings-defaults.js';
import {
  decryptCandidateSecrets,
  ENC_PREFIX,
  isKeychainUsable,
  KEYCHAIN_OFF_ENV,
  PLAINTEXT_AT_REST_REFUSED,
  reconcileSecretMasks,
  SECRET_MASK,
  secretFieldsOf
} from './settings-secrets.js';

export {
  DEFAULT_CLOSE_BEHAVIOR,
  DEFAULT_RUNTIME_DATA_DIR,
  DEFAULT_RUNTIME_PORT,
  DEFAULT_WRITE_WORKSPACE_ROOT,
  defaultJusciteRuntimeSettings,
  defaultSettings,
  upgradeLegacyDataDir,
  upgradeLegacyPort,
  type JusciteRuntimeSettings,
  type ShellSettings
} from './settings-defaults.js';
export {
  ENC_PREFIX,
  KEYCHAIN_OFF_ENV,
  PLAINTEXT_AT_REST_REFUSED,
  SECRET_MASK,
  secretFieldsOf,
  type SecretFieldRef
} from './settings-secrets.js';
export { SETTINGS_FILE_NAME };

export const LEGACY_SETTINGS_FILE_NAME = 'deepseek-gui-settings.json';

export interface RendererSettingsSnapshot extends ShellSettings {
  credentialsRedacted: boolean;
  credentialStatus: Record<string, { configured: boolean; redacted: boolean }>;
}

/** P13-W33 A0611：关闭窗口行为三态（ask=每次询问 / quit=退出 / minimize_to_tray=最小化到托盘）。 */
export type CloseBehavior = 'ask' | 'quit' | 'minimize_to_tray';
export const CLOSE_BEHAVIOR_VALUES: readonly CloseBehavior[] = ['ask', 'quit', 'minimize_to_tray'];

/** P13-W33 A0611：三态归一化＋历史值迁移。 */
export function normalizeCloseBehavior(closeBehavior: unknown, legacyRunInBackground?: unknown): CloseBehavior {
  if (closeBehavior === 'ask' || closeBehavior === 'quit' || closeBehavior === 'minimize_to_tray') return closeBehavior;
  if (legacyRunInBackground === true) return 'minimize_to_tray';
  if (legacyRunInBackground === false) return 'quit';
  return DEFAULT_CLOSE_BEHAVIOR;
}

const PATCH_MERGE_GROUPS: ReadonlySet<string> = new Set([
  'provider', 'log', 'notifications', 'appBehavior', 'keyboardShortcuts', 'claw', 'schedule', 'guiUpdate'
]);

function applyPatchGroups(current: ShellSettings, next: ShellSettings, incomingPatch: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(incomingPatch)) {
    if (key === 'agents' && value && typeof value === 'object') {
      const incoming = (value as { juscite?: Partial<JusciteRuntimeSettings> }).juscite ?? {};
      next.agents = { juscite: { ...next.agents.juscite, ...incoming } };
    } else if (key === 'write' && isPlainRecord(value)) {
      const currentWrite = (current.write ?? {}) as Record<string, unknown>;
      const nextWrite: Record<string, unknown> = { ...currentWrite, ...value };
      if (isPlainRecord(value.inlineCompletion)) {
        nextWrite.inlineCompletion = { ...((currentWrite.inlineCompletion ?? {}) as Record<string, unknown>), ...value.inlineCompletion };
      }
      next.write = nextWrite as ShellSettings['write'];
    } else if (PATCH_MERGE_GROUPS.has(key) && isPlainRecord(value)) {
      const existing = current[key];
      const merged: Record<string, unknown> = { ...(isPlainRecord(existing) ? existing : {}), ...value };
      if (key === 'provider' && !Array.isArray(merged['providers'])) {
        merged['providers'] = isPlainRecord(existing) && Array.isArray(existing['providers']) ? existing['providers'] : [];
      }
      next[key] = merged;
    } else {
      (next as Record<string, unknown>)[key] = value;
    }
  }
}

function normalizeProviderRecord(raw: unknown, defaults: Record<string, unknown>): Record<string, unknown> {
  const rec = isPlainRecord(raw) ? raw : {};
  return {
    ...defaults,
    ...rec,
    providers: Array.isArray(rec['providers']) ? rec['providers'] : []
  };
}

function hydrateParsedSettings(
  parsed: Record<string, unknown>,
  defaults: ShellSettings,
  log: (message: string) => void
): ShellSettings {
  const {
    learningIteration: _droppedLearningIteration,
    nativeAudit: _droppedNativeAudit,
    runInBackground: legacyRunInBackground,
    closeBehavior: rawCloseBehavior,
    ...parsedRest
  } = parsed;
  const closeBehavior = normalizeCloseBehavior(rawCloseBehavior, legacyRunInBackground);
  if (rawCloseBehavior !== undefined && rawCloseBehavior !== closeBehavior) {
    log(`settings: unknown closeBehavior ${JSON.stringify(rawCloseBehavior)} fell back to '${closeBehavior}' (${SETTINGS_FILE_NAME})`);
  } else if (rawCloseBehavior === undefined && typeof legacyRunInBackground === 'boolean') {
    log(`settings: migrated legacy runInBackground=${legacyRunInBackground} -> closeBehavior='${closeBehavior}' (${SETTINGS_FILE_NAME})`);
  }
  const runtimeRawRaw = ((parsed['agents'] as Record<string, unknown> | undefined)?.['juscite'] ?? {}) as Record<string, unknown>;
  const { authMode: _droppedAuthMode, ...runtimeRawRest } = runtimeRawRaw;
  const runtimeRaw = runtimeRawRest as Partial<JusciteRuntimeSettings>;
  const claw = { ...defaultClawSettings(), ...((parsed['claw'] as Record<string, unknown> | undefined) ?? {}) };
  if (!Array.isArray(claw['channels'])) claw['channels'] = [];
  if (!Array.isArray(claw['tasks'])) claw['tasks'] = [];
  return {
    ...defaults,
    ...parsedRest,
    provider: normalizeProviderRecord(parsed['provider'], defaults.provider),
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
}

export class SettingsStore {
  readonly path: string;
  private value: ShellSettings;
  private readonly onLog: (message: string) => void;
  private secretsPrepared = false;

  constructor(userDataPath: string = app.getPath('userData'), onLog: (message: string) => void = () => {}) {
    this.path = join(userDataPath, SETTINGS_FILE_NAME);
    this.onLog = onLog;
    this.value = this.load();
  }

  /** Decrypt `enc:` fields into memory and migrate legacy plaintext keys once (fail-closed, retryable). */
  prepareSecrets(): boolean {
    if (this.secretsPrepared) return true;
    const usable = isKeychainUsable();
    if (!usable) {
      this.onLog(
        `keychain: safeStorage unavailable${process.env[KEYCHAIN_OFF_ENV] === '1' ? ` (${KEYCHAIN_OFF_ENV}=1)` : ''}; ` +
        'credential writes are REFUSED (never plaintext at rest) and unprepared credentials stay unavailable to the model face'
      );
    }
    const candidate = structuredClone(this.value);
    const { decrypted, legacyPlaintext, failed } = decryptCandidateSecrets(candidate, usable, this.onLog);
    if (failed) return false;
    if (usable && legacyPlaintext > 0) {
      try {
        if (!this.persist(candidate)) return false;
      } catch (error) {
        this.onLog(`keychain: encrypted rewrite failed (${errorMessage(error)})`);
        return false;
      }
    }
    if (!usable && legacyPlaintext > 0) {
      this.onLog(`keychain: ${legacyPlaintext} plaintext apiKey field(s) pending disposal (OS keyring unavailable; original file kept, values not sent to the model face)`);
      return false;
    }
    this.value = candidate;
    this.secretsPrepared = true;
    if (decrypted > 0) this.onLog(`keychain: decrypted ${decrypted} apiKey field(s) into memory for the renderer face`);
    if (legacyPlaintext > 0) this.onLog(`keychain: migrated ${legacyPlaintext} plaintext apiKey field(s) to safeStorage at rest (${SETTINGS_FILE_NAME})`);
    return true;
  }

  private load(): ShellSettings {
    const defaults = defaultSettings();
    for (const candidate of [this.path, join(dirname(this.path), LEGACY_SETTINGS_FILE_NAME)]) {
      if (!existsSync(candidate)) continue;
      try {
        const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as Record<string, unknown>;
        return hydrateParsedSettings(parsed, defaults, this.onLog);
      } catch {
        continue;
      }
    }
    return defaults;
  }

  get(): Readonly<ShellSettings> {
    return this.value;
  }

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

  runtime(): Readonly<JusciteRuntimeSettings> {
    return this.value.agents.juscite;
  }

  patch(partial: Record<string, unknown>): ShellSettings {
    const next = structuredClone(this.value);
    const incomingPatch = structuredClone(partial);
    for (const doc of [next, incomingPatch]) {
      delete doc.nativeAudit;
      delete doc.credentialsRedacted;
      delete doc.credentialStatus;
    }
    applyPatchGroups(this.value, next, incomingPatch);
    next.provider = normalizeProviderRecord(next.provider, defaultSettings().provider);
    reconcileSecretMasks(this.value, next, partial);
    next.agents.juscite.dataDir = upgradeLegacyDataDir(next.agents.juscite.dataDir);
    next.agents.juscite.port = upgradeLegacyPort(next.agents.juscite.port);
    if (!this.persist(next)) throw new Error(PLAINTEXT_AT_REST_REFUSED);
    this.value = next;
    return this.value;
  }

  patchRuntime(partial: Partial<JusciteRuntimeSettings>): ShellSettings {
    return this.patch({ agents: { juscite: partial } });
  }

  resolvedDataDir(): string {
    return expandHome(this.value.agents.juscite.dataDir);
  }

  private persist(doc: ShellSettings = this.value): boolean {
    const clone = JSON.parse(JSON.stringify(doc)) as ShellSettings;
    const usable = isKeychainUsable();
    for (const field of secretFieldsOf(clone)) {
      const value = field.read();
      if (!value || value.startsWith(ENC_PREFIX)) continue;
      if (!usable) return false;
      field.write(ENC_PREFIX + safeStorage.encryptString(value).toString('base64'));
    }
    writeFileAtomic(this.path, JSON.stringify(clone, null, 2));
    return true;
  }
}
