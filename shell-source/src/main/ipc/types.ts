/** Shared IPC types, error classes, and argument/dialog helpers. */
import { dialog, type BrowserWindow, type IpcMainInvokeEvent, type MessageBoxOptions, type SaveDialogOptions, type Session } from 'electron';
import { basename } from 'node:path';
import type { EventChannel, InvokeChannel } from '../../shared/channels.js';
import type { AnonymizerConfigurationOwner } from '../anonymizer-configuration.js';
import type { BackupBridge } from '../backup-bridge.js';
import type { DiagnosticsHub } from '../diagnostics.js';
import { assertSafeSegment, type WorkspaceFiles } from '../files.js';
import type { FlintResources } from '../flint-chart.js';
import type { JsonCollection } from '../local-store.js';
import type { LogSink } from '../logs.js';
import { isPlainRecord } from '../main-utils.js';
import type { McpConfigurationOwner } from '../mcp-configuration.js';
import type { RuntimeSupervisor } from '../runtime-client.js';
import type { SecretStore } from '../secure-store.js';
import type { CloseBehavior, SettingsStore } from '../settings.js';
import type { Updater } from '../updater.js';

export const NOT_IMPLEMENTED_CODE = 'not_implemented';

export class NotImplementedError extends Error {
  readonly code = NOT_IMPLEMENTED_CODE;
  constructor(readonly channel: string, readonly batch = 'B0-R1a') {
    super(`not_implemented: ${channel} (pending ${batch})`);
    this.name = 'NotImplementedError';
  }
}

export interface ShellContext {
  settings: SettingsStore;
  secrets: SecretStore;
  logs: LogSink;
  runtime: RuntimeSupervisor;
  maintenance?: BackupBridge;
  mcpConfiguration?: McpConfigurationOwner;
  flint?: FlintResources;
  anonymizerConfiguration?: AnonymizerConfigurationOwner;
  httpCache?: Pick<Session, 'getCacheSize' | 'clearCache'>;
  noticesPath?: string;
  files: WorkspaceFiles;
  updater: Updater;
  templates: JsonCollection;
  history: JsonCollection;
  debugTraces: JsonCollection;
  diagnostics: DiagnosticsHub;
  getMainWindow(): BrowserWindow | null;
  mainWindowId?: number;
  getFallbackWindow?(): { window: BrowserWindow; url: string } | null;
  closeFallbackWindow?(): void;
  quitApplication?(): void;
  isShellWindow?(window: BrowserWindow): boolean;
  createWindow?(options: { from: BrowserWindow | null; caseId?: string; threadId?: string }): BrowserWindow;
  setWindowCloseAction?(window: BrowserWindow, action: CloseBehavior): void;
  setWindowDirty?(window: BrowserWindow, dirty: boolean): void;
  screenCapture?: { captureRegionAndPin(): Promise<{ status: string }> };
  terminal?: TerminalIpcController;
  quickEntry?: { acknowledge(id: string): boolean; refresh(): { ok: boolean; reason?: string } };
  broadcast(channel: EventChannel, payload: unknown): void;
}

export interface TerminalIpcController {
  sessions: Map<string, unknown>;
  disposeAll(): void;
  start(event: { sender: { id: number; isDestroyed(): boolean; once(eventName: string, listener: () => void): unknown } }, payload?: { cwd?: unknown; cols?: unknown; rows?: unknown }): Promise<{ id: string; cwd: string | null; shell: string; error?: string }>;
  write(event: { sender: { id: number } }, id: unknown, data: unknown): boolean;
  resize(event: { sender: { id: number } }, id: unknown, size?: { cols?: unknown; rows?: unknown }): boolean;
  kill(event: { sender: { id: number } }, id: unknown): boolean;
}

export type Handler = (payload: unknown, event?: IpcMainInvokeEvent) => Promise<unknown> | unknown;
export type PutFn = (channel: InvokeChannel, handler: Handler) => void;
export type ProxyFn = (method: string, path: string | ((payload: unknown) => string)) => Handler;

export interface IpcRegistrarDeps {
  ctx: ShellContext;
  put: PutFn;
  proxy: ProxyFn;
  recordNative: (kind: string, subject: string) => Promise<{ recorded: boolean; code?: string }>;
}

export function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`missing or empty ${field}`);
  return value;
}

export function requirePath(value: unknown): string {
  const path = requireString(value, 'path');
  assertSafeSegment(basename(path));
  return path;
}

export function requireRecord(value: unknown): Record<string, unknown> {
  if (!isPlainRecord(value)) throw new Error('expected a plain object payload');
  return value;
}

export function showMessageBoxFor(win: BrowserWindow | null, options: MessageBoxOptions) {
  return win && !win.isDestroyed() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options);
}

export function showSaveDialogFor(win: BrowserWindow | null, options: SaveDialogOptions) {
  return win && !win.isDestroyed() ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options);
}
