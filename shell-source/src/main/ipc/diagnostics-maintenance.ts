/** Diagnostics, fallback child window bridge, maintenance summary/restart, and org data-root activation IPC. */
import { app, BrowserWindow, clipboard, dialog, shell, type IpcMainInvokeEvent } from 'electron';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import type { DiagnosticHealthCheck, DiagnosticProfileResult, DiagnosticSummary } from '../../shared/diagnostics-contract.js';
import { buildDiagnosticExport, formatDiagnosticSummaryText, textBundleFileName } from '../diagnostics.js';
import { errorMessage, WORKSPACE_API_PREFIX } from '../main-utils.js';
import { showSaveDialogFor, type PutFn, type ShellContext } from './types.js';

/** Shared plain-text diagnostic summary save helper (used by diagnostics:save-text & fallback:save-summary). */
export async function saveDiagnosticText(
  win: BrowserWindow | null,
  summary: DiagnosticSummary,
  at: Date = new Date()
): Promise<{ ok: true; saved: true; path: string; summary: DiagnosticSummary } | { ok: false; saved: false; canceled: true } | { ok: false; saved: false; message: string }> {
  const result = await showSaveDialogFor(win, {
    title: '另存诊断摘要 (TXT)',
    defaultPath: textBundleFileName(at),
    filters: [{ name: '文本文件', extensions: ['txt'] }]
  });
  if (result.canceled || !result.filePath) return { ok: false, saved: false, canceled: true };
  try {
    mkdirSync(dirname(result.filePath), { recursive: true });
    writeFileSync(result.filePath, formatDiagnosticSummaryText(summary), { encoding: 'utf8', mode: 0o600 });
    return { ok: true, saved: true, path: result.filePath, summary };
  } catch (error) {
    return { ok: false, saved: false, message: errorMessage(error) };
  }
}

/** Strict sender check for the 4 fallback-only IPC channels. */
export function verifyFallbackSender(ctx: ShellContext, event?: IpcMainInvokeEvent): boolean {
  if (!event?.sender || !event.senderFrame) return false;
  let senderUrl = '';
  try { senderUrl = event.sender.getURL(); } catch { return false; }
  if (!senderUrl.startsWith('file:') || !event.senderFrame.url.startsWith('file:')) return false;
  const bound = ctx.getFallbackWindow?.();
  if (!bound || bound.window.isDestroyed()) return false;
  const senderWindow = BrowserWindow.fromWebContents(event.sender);
  if (!senderWindow || senderWindow !== bound.window) return false;
  if (event.sender !== bound.window.webContents || event.senderFrame !== bound.window.webContents.mainFrame) return false;
  try {
    const actualPath = resolve(fileURLToPath(new URL(event.senderFrame.url)));
    const expectedPath = resolve(fileURLToPath(new URL(bound.url)));
    return process.platform === 'win32' ? actualPath.toLowerCase() === expectedPath.toLowerCase() : actualPath === expectedPath;
  } catch { return false; }
}

async function probeHealthEndpoint(ctx: ShellContext, path: string, workspaceDb: boolean): Promise<DiagnosticHealthCheck> {
  const started = performance.now();
  const elapsedMs = () => Math.round(performance.now() - started);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2_000);
  try {
    const response = await ctx.runtime.request(path, 'GET', undefined, controller.signal);
    if (response.ok) {
      const body = JSON.parse(response.body);
      if (workspaceDb) {
        if (body?.status === 'ok') return { status: 'ok', elapsedMs: elapsedMs() };
        if (body?.status === 'down' && body.errorCode === 'workspace_db_unavailable') {
          return { status: 'down', elapsedMs: elapsedMs(), errorCode: 'workspace_db_unavailable' };
        }
      } else if (body?.status === 'ok' && body.service === 'juscite' && body.mode === 'serve') {
        return { status: 'ok', elapsedMs: elapsedMs() };
      }
    }
  } catch { /* Offline, timed out or unparseable. */ } finally { clearTimeout(timeout); }
  return workspaceDb ? { status: 'not_checked', elapsedMs: elapsedMs() } : { status: 'down', elapsedMs: elapsedMs(), errorCode: 'runtime_unavailable' };
}

async function collectHealthSnapshot(ctx: ShellContext) {
  const [api, workspaceDb] = await Promise.all([
    probeHealthEndpoint(ctx, '/health', false),
    probeHealthEndpoint(ctx, `${WORKSPACE_API_PREFIX}/diagnostics/health`, true)
  ]);
  return { api, workspaceDb };
}

function registerDiagnosticsHandlers(ctx: ShellContext, put: PutFn): void {
  put('diagnostics:collect', async () => ctx.diagnostics.collect(await collectHealthSnapshot(ctx)));
  let activeProfile: AbortController | undefined;
  put('diagnostics:profile', async (command): Promise<DiagnosticProfileResult> => {
    if (command === 'cancel') { activeProfile?.abort(); return { ok: false, code: 'profile_canceled' }; }
    if (command !== 'start') throw new Error('invalid_diagnostics_profile_command');
    if (activeProfile) return { ok: false, code: 'profile_busy' };
    const controller = new AbortController();
    activeProfile = controller;
    try {
      const response = await ctx.runtime.request('/v1/juscite.support.diagnostics/profile', 'POST', '{}', AbortSignal.any([controller.signal, AbortSignal.timeout(7_000)]));
      const result = JSON.parse(response.body);
      if (response.ok) return { ok: true, durationMs: result.durationMs, hotspots: result.hotspots };
      return { ok: false, code: result.code === 'profile_busy' ? 'profile_busy' : 'profile_unavailable' };
    } catch {
      return { ok: false, code: controller.signal.aborted ? 'profile_canceled' : 'profile_unavailable' };
    } finally { activeProfile = undefined; }
  });
  put('diagnostics:export', async () => {
    const { zip, summary, fileName } = buildDiagnosticExport(ctx.diagnostics, new Date(), await collectHealthSnapshot(ctx));
    const probeDir = process.env.JUSCITE_DIAGNOSTICS_EXPORT_DIR;
    let targetPath: string;
    if (typeof probeDir === 'string' && probeDir.trim()) {
      targetPath = join(probeDir, fileName);
    } else {
      const result = await dialog.showSaveDialog(ctx.getMainWindow()!, {
        title: '保存诊断包', defaultPath: fileName, filters: [{ name: 'ZIP 诊断包', extensions: ['zip'] }]
      });
      if (result.canceled || !result.filePath) return { ok: false, canceled: true };
      targetPath = result.filePath;
    }
    mkdirSync(join(targetPath, '..'), { recursive: true });
    writeFileSync(targetPath, zip, { mode: 0o600 });
    ctx.logs.append({ category: 'diagnostics', message: `bundle exported: ${fileName} (${zip.length}B)` });
    return { ok: true, path: targetPath, summary };
  });
  put('diagnostics:save-text', async () => {
    const { summary } = buildDiagnosticExport(ctx.diagnostics, new Date(), await collectHealthSnapshot(ctx));
    return saveDiagnosticText(ctx.getMainWindow(), summary);
  });
}

function registerFallbackHandlers(ctx: ShellContext, put: PutFn): void {
  put('fallback:retry', async (payload, event) => {
    if (!verifyFallbackSender(ctx, event)) throw new Error('fallback_bridge_forbidden');
    const actionRaw = typeof payload === 'string' ? payload : (payload && typeof payload === 'object' && 'action' in payload ? (payload as { action?: unknown }).action : 'retry');
    const action = actionRaw === 'cancel' || actionRaw === 'return' ? actionRaw : 'retry';
    if (action === 'cancel') {
      return { ok: true, action: 'cancel', canceled: typeof ctx.runtime.cancelCurrentGeneration === 'function' ? ctx.runtime.cancelCurrentGeneration() : false };
    }
    if (action === 'return') {
      ctx.closeFallbackWindow?.();
      const main = ctx.getMainWindow();
      if (main && !main.isDestroyed()) main.focus();
      return { ok: true, action: 'return' };
    }
    const result = await ctx.runtime.reconnect({ forceRestart: false });
    if (result.ready) {
      ctx.closeFallbackWindow?.();
      const main = ctx.getMainWindow();
      if (main && !main.isDestroyed()) main.focus();
    }
    return { ok: result.ready, action: 'retry', ...result };
  });
  put('fallback:copy-summary', async (_payload, event) => {
    if (!verifyFallbackSender(ctx, event)) throw new Error('fallback_bridge_forbidden');
    const { summary } = buildDiagnosticExport(ctx.diagnostics, new Date(), await collectHealthSnapshot(ctx));
    const text = formatDiagnosticSummaryText(summary);
    clipboard.writeText(text);
    return { ok: true, summary, text };
  });
  put('fallback:save-summary', async (payload, event) => {
    if (!verifyFallbackSender(ctx, event)) throw new Error('fallback_bridge_forbidden');
    const format = payload && typeof payload === 'object' && (payload as { format?: unknown }).format === 'zip' ? 'zip' : 'txt';
    const bundle = buildDiagnosticExport(ctx.diagnostics, new Date(), await collectHealthSnapshot(ctx));
    const fallbackWin = ctx.getFallbackWindow?.()?.window ?? ctx.getMainWindow();
    if (format !== 'zip') return saveDiagnosticText(fallbackWin, bundle.summary);
    const result = await showSaveDialogFor(fallbackWin, {
      title: '保存脱敏诊断包 (ZIP)', defaultPath: bundle.fileName, filters: [{ name: 'ZIP 诊断包', extensions: ['zip'] }]
    });
    if (result.canceled || !result.filePath) return { ok: false, saved: false, canceled: true };
    try {
      mkdirSync(dirname(result.filePath), { recursive: true });
      writeFileSync(result.filePath, bundle.zip, { mode: 0o600 });
      return { ok: true, saved: true, path: result.filePath, summary: bundle.summary, format: 'zip' };
    } catch (error) {
      return { ok: false, saved: false, message: errorMessage(error) };
    }
  });
  put('fallback:quit', (_payload, event) => {
    if (!verifyFallbackSender(ctx, event)) throw new Error('fallback_bridge_forbidden');
    if (ctx.quitApplication) ctx.quitApplication();
    else app.quit();
    return { ok: true };
  });
}

function registerMaintenanceAndOrgHandlers(ctx: ShellContext, put: PutFn): void {
  put('maintenance:summary', () => {
    const userDataDir = app.getPath('userData');
    const rtStatus = ctx.runtime.status();
    const snap = ctx.settings.get() as { agents?: { juscite?: { dataDir?: unknown; baseUrl?: unknown; model?: unknown; apiKey?: unknown } }; workspaceRoot?: unknown };
    const j = snap?.agents?.juscite;
    const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    const modelConfigured = Boolean(str(j?.baseUrl) && str(j?.model) && str(j?.apiKey));
    const probe = typeof ctx.runtime.lastHealthProbe === 'function' ? ctx.runtime.lastHealthProbe() : null;
    const state = probe && !probe.ok ? 'probe_failed' : !modelConfigured ? 'not_configured' : !rtStatus.ready ? 'not_started' : !probe ? 'configured_unprobed' : 'ready';
    return {
      appVersion: app.getVersion(),
      userDataDir,
      runtimeVersion: typeof ctx.runtime.runtimeVersion === 'function' ? ctx.runtime.runtimeVersion() : '未报告',
      backupState: ctx.maintenance?.state() ?? { busy: false, blocked: false, phase: 'unavailable', code: '' },
      dataScope: [
        { id: 'cases', label: '案件、证据与运行数据库', path: (typeof j?.dataDir === 'string' && j.dataDir) || '(随应用数据根)', retainedOnUninstall: true },
        { id: 'workspace', label: '工作区文件与材料', path: (typeof snap?.workspaceRoot === 'string' && snap.workspaceRoot) || '(未设置默认工作区)', retainedOnUninstall: true },
        { id: 'shell', label: '设置、凭据与本地历史', path: userDataDir, retainedOnUninstall: true }
      ],
      runtimeStatus: { state, modelConfigured, generation: rtStatus.generation, lastProbedAt: probe?.at ?? null, lastError: rtStatus.lastError, availabilityHistory: null }
    };
  });
  put('maintenance:uninstall', async () => {
    const target = 'ms-settings:appsfeatures';
    if (process.platform !== 'win32') return { ok: false, target, reason: 'unsupported_platform' };
    await shell.openExternal(target);
    return { ok: true, target };
  });
  put('maintenance:restart-runtime', async (payload) => {
    const confirmed = Boolean(payload && typeof payload === 'object' && (payload as { confirmed?: unknown }).confirmed === true);
    if (!confirmed) {
      const r = await ctx.runtime.reconnect({ forceRestart: false });
      return { ok: r.ready, ready: r.ready, port: r.port, generation: r.generation, restarted: false };
    }
    const r = await ctx.runtime.forceRestart(true);
    if (r.activeTurn) return { ok: false, ready: r.ready, port: r.port, generation: r.generation, activeTurn: true, restarted: false, reason: 'active_turn' };
    return { ok: r.ready, ready: r.ready, port: r.port, generation: r.generation, restarted: r.restarted };
  });
  put('org-activation-status', () => {
    const j = (ctx.settings.get() as { agents?: { juscite?: { dataDir?: string; pendingOrgDataRoot?: string } } })?.agents?.juscite;
    return { dataRoot: j?.dataDir || '', pendingRoot: j?.pendingOrgDataRoot || null };
  });
  put('org-activate-root', async (payload) => {
    const rawRoot = payload && typeof payload === 'object' ? String((payload as { dataRoot?: unknown }).dataRoot ?? '').trim() : '';
    if (!rawRoot || !isAbsolute(rawRoot) || rawRoot.includes('\0') || rawRoot.split(/[\\/]+/).includes('..')) {
      throw new Error('org_data_root_invalid: 必须为不包含上级引用的绝对目录路径');
    }
    const target = resolve(rawRoot);
    if (!existsSync(target) || !statSync(target).isDirectory()) throw new Error('org_data_root_missing: 目标组织数据目录不存在');
    const s = ctx.settings.get() as unknown as { agents?: { juscite?: Record<string, unknown> } };
    ctx.settings.patch({ agents: { ...(s?.agents || {}), juscite: { ...(s?.agents?.juscite || {}), dataDir: target, pendingOrgDataRoot: target } } } as Record<string, unknown>);
    try { await ctx.runtime.stop(); } catch { /* ignore stop error before relaunch */ }
    app.relaunch();
    app.exit(0);
    return { relaunching: true };
  });
}

export function registerDiagnosticsAndMaintenanceHandlers(ctx: ShellContext, put: PutFn): void {
  registerDiagnosticsHandlers(ctx, put);
  registerFallbackHandlers(ctx, put);
  registerMaintenanceAndOrgHandlers(ctx, put);
}
