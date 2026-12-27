/** Default settings schemas, constants, and legacy value upgrades for shell settings. */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_HTTP_TIMEOUT_MS, LOOPBACK_HOST } from './main-utils.js';
import type { CloseBehavior } from './settings.js';

export const DEFAULT_RUNTIME_DATA_DIR = '~/.juscite/juscite';
const LEGACY_COREAGENT_DATA_DIR = '~/.deepseekgui/coreagent';
export const DEFAULT_RUNTIME_PORT = 8899;
const LEGACY_LOCAL_HTTP_DEFAULT_PORT = 7878;
const DEFAULT_MODEL = 'deepseek-flash';
const DEFAULT_APPROVAL_POLICY = 'auto';
const DEFAULT_SANDBOX_MODE = 'danger-full-access';

export const DEFAULT_WRITE_WORKSPACE_ROOT = '~/.juscite/write_workspace';
const DEFAULT_SCHEDULE_INTERNAL_PORT = 8788;
const DEFAULT_WEIXIN_BRIDGE_RPC_URL = `http://${LOOPBACK_HOST}:18790/api/v1/admin/rpc`;
const DEFAULT_GUI_UPDATE_CHANNEL = 'stable';
const DEFAULT_UI_FONT_SCALE = '100';
export const DEFAULT_CLOSE_BEHAVIOR: CloseBehavior = 'ask';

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

export function defaultClawSettings(): Record<string, unknown> {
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

export function defaultScheduleSettings(): Record<string, unknown> {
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

export function defaultWriteSettings(): Record<string, unknown> {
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
      summaryTimeoutMs: DEFAULT_HTTP_TIMEOUT_MS,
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
    provider: { providers: [] },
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
  return n === LEGACY_LOCAL_HTTP_DEFAULT_PORT ? DEFAULT_RUNTIME_PORT : n;
}
