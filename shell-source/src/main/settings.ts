/**
 * Shell settings: one JSON document in userData.
 *
 * Reversed behavior: the 0.2.0 artifact keeps settings in
 * `<userData>/juscite-settings.json` and reads a legacy
 * `deepseek-gui-settings.json` for migration. Data-dir handling mirrors the
 * artifact: the runtime's default data dir is `~/.juscite/juscite`, and the
 * retired `~/.deepseekgui/coreagent` value is upgraded rather than honored.
 *
 * NOTE: this module never stores credentials. Secrets live in secure-store.ts.
 */
import { app } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const SETTINGS_FILE_NAME = 'juscite-settings.json';
export const LEGACY_SETTINGS_FILE_NAME = 'deepseek-gui-settings.json';

/** Runtime data-dir default, verified from the artifact's constant. */
export const DEFAULT_RUNTIME_DATA_DIR = '~/.juscite/juscite';
/** Retired default; upgraded, never used to read old data (M2). */
const LEGACY_COREAGENT_DATA_DIR = '~/.deepseekgui/coreagent';
/** Runtime HTTP port default, verified from the artifact (DEFAULT_JUSCITE_PORT). */
export const DEFAULT_RUNTIME_PORT = 8899;
/** Retired port; upgraded to DEFAULT_RUNTIME_PORT. */
const LEGACY_LOCAL_HTTP_DEFAULT_PORT = 7878;
const DEFAULT_MODEL = 'deepseek-flash';

export interface ShellSettings {
  dataDir: string;
  port: number;
  model: string;
  workspaceRoot: string;
  /** Update feed base URL (self-hosted JSON manifest, not electron-updater). */
  updateBaseUrl: string;
  runInBackground: boolean;
  autoStartRuntime: boolean;
  [key: string]: unknown;
}

function expandHome(p: string): string {
  const t = p.trim();
  if (t === '~') return homedir();
  if (t.startsWith('~/') || t.startsWith('~\\')) return join(homedir(), t.slice(2));
  return t;
}

/** Upgrade the retired data-dir default instead of reading it (M2 red line). */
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

export function defaultSettings(): ShellSettings {
  return {
    dataDir: DEFAULT_RUNTIME_DATA_DIR,
    port: DEFAULT_RUNTIME_PORT,
    model: DEFAULT_MODEL,
    workspaceRoot: '',
    updateBaseUrl: '',
    runInBackground: true,
    autoStartRuntime: true
  };
}

export class SettingsStore {
  readonly path: string;
  private value: ShellSettings;

  constructor(userDataPath: string = app.getPath('userData')) {
    this.path = join(userDataPath, SETTINGS_FILE_NAME);
    this.value = this.load();
  }

  private load(): ShellSettings {
    const defaults = defaultSettings();
    const candidates = [this.path, join(dirname(this.path), LEGACY_SETTINGS_FILE_NAME)];
    for (const candidate of candidates) {
      if (!existsSync(candidate)) continue;
      try {
        const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as Record<string, unknown>;
        return {
          ...defaults,
          ...parsed,
          dataDir: upgradeLegacyDataDir(parsed['dataDir']),
          port: upgradeLegacyPort(parsed['port']),
          model: typeof parsed['model'] === 'string' && parsed['model'].trim() ? parsed['model'] : defaults.model
        };
      } catch {
        // A malformed settings file must not brick the shell: fall through to
        // defaults and let the next save rewrite it.
        continue;
      }
    }
    return defaults;
  }

  get(): Readonly<ShellSettings> {
    return this.value;
  }

  /** Shallow merge; unknown keys are preserved (the artifact did the same). */
  patch(partial: Record<string, unknown>): ShellSettings {
    const next: ShellSettings = { ...this.value, ...partial };
    next.dataDir = upgradeLegacyDataDir(next.dataDir);
    next.port = upgradeLegacyPort(next.port);
    this.value = next;
    this.persist();
    return this.value;
  }

  /** Resolved absolute runtime data dir. */
  resolvedDataDir(): string {
    return expandHome(this.value.dataDir);
  }

  private persist(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.value, null, 2), 'utf8');
    renameSync(tmp, this.path);
  }
}
