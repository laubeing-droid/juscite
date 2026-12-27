/** P11-W52: terminal, system print, download reveal, and screenshot IPC handlers. */
import { BrowserWindow, shell, type IpcMainInvokeEvent } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { completedDownloadPath } from '../download.js';
import { resolveInside } from '../files.js';
import { isPlainRecord, resolveUpstreamCjs } from '../main-utils.js';
import { requireRecord, requireString, type PutFn, type ShellContext } from './types.js';

interface PrintDialogPrimitive {
  openPrintDialog(options: { html: string; documentTitle?: string; landscape?: boolean }, ctx: {
    window?: BrowserWindow | null; deviceName?: string; copies?: number; allowedFiles?: string[];
  }): Promise<{ printed: boolean; printers: number | null }>;
  classifyPrintFailure(reason: string, hasDefaultPrinter: boolean): { code: string; message: string };
  printerDiagnosticDetail(printerInfo: { count: number | null; hasDefault: boolean; defaultStatus: number | null }): string;
  canonicalizeLocalPath(candidate: string): string;
}

const PRINTABLE_EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.html', '.htm', '.svg', '.txt']);

function buildPrintHtml(canonical: string, ext: string): string {
  const fileHref = pathToFileURL(canonical).href;
  if (ext === '.pdf') {
    return `<!doctype html><html><body style="margin:0"><embed src="${fileHref}" type="application/pdf" style="width:100%;height:100vh"></body></html>`;
  }
  if (ext === '.txt') {
    const escaped = readFileSync(canonical, 'utf8').replace(/[<>&]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[ch] ?? ch);
    return `<!doctype html><html><head><meta charset="utf-8"><pre style="white-space:pre-wrap">${escaped}</pre></html>`;
  }
  return `<!doctype html><html><body style="margin:0;display:flex;align-items:center;justify-content:center"><img src="${fileHref}" style="max-width:100%;max-height:100vh"></body></html>`;
}

async function handlePrintSystem(ctx: ShellContext, payload: unknown, event?: IpcMainInvokeEvent) {
  const input = requireRecord(payload);
  const primitive = resolveUpstreamCjs<PrintDialogPrimitive>(__dirname, ['window-lifecycle', 'electron', 'bridge', 'printing.cjs'], '系统打印原语');
  const canonical = primitive.canonicalizeLocalPath(requireString(input.path, 'path'));
  const workspaceRoot = (ctx.settings.get() as { workspaceRoot?: unknown }).workspaceRoot;
  if (typeof workspaceRoot !== 'string' || workspaceRoot.trim() === '') throw new Error('workspace_root_unset');
  resolveInside(workspaceRoot, canonical);
  if (!existsSync(canonical)) throw new Error('print_source_missing');
  const ext = extname(canonical).toLowerCase();
  if (!PRINTABLE_EXTENSIONS.has(ext)) {
    throw new Error(`unsupported_print_format: ${ext || '(无后缀)'} — 请先经导出 PDF 主路径生成 PDF 再打印`);
  }
  const senderWindow = event ? BrowserWindow.fromWebContents(event.sender) : null;
  try {
    const outcome = await primitive.openPrintDialog({ html: buildPrintHtml(canonical, ext), documentTitle: basename(canonical) }, {
      window: senderWindow && !senderWindow.isDestroyed() ? senderWindow : null,
      ...(typeof input.deviceName === 'string' && input.deviceName.trim() !== '' ? { deviceName: input.deviceName.trim().slice(0, 200) } : {}),
      ...(Number.isInteger(input.copies) && (input.copies as number) > 0 ? { copies: Math.min(input.copies as number, 999) } : {}),
      ...(ext === '.pdf' ? { allowedFiles: [canonical] } : {})
    });
    return { ok: true, printed: outcome.printed, printers: outcome.printers };
  } catch (error) {
    const err = error as Error & { code?: string };
    ctx.logs.append({ category: 'print', message: `print:system failed code=${String(err.code ?? 'unknown')}` });
    if (err.code === 'NO_PRINTER_AVAILABLE') {
      return { ok: false, error: 'NO_PRINTER_AVAILABLE', message: err.message, diagnostic: { code: 0, hasDefault: false } };
    }
    return { ok: false, error: 'printer_probe_failed', message: err.message, diagnostic: { code: 1 } };
  }
}

function registerTerminalHandlers(ctx: ShellContext, put: PutFn): void {
  const terminal = ctx.terminal;
  put('terminal:start', async (payload, event) => {
    if (!terminal) throw new Error('terminal_unavailable');
    const input = isPlainRecord(payload) ? payload : {};
    if (input.cwd !== undefined && typeof input.cwd !== 'string') throw new Error('cwd must be a string');
    if (typeof input.cwd === 'string' && input.cwd.trim() !== '') {
      const home = homedir();
      const candidate = resolve(input.cwd.trim());
      const workspaceRoot = (ctx.settings.get() as { workspaceRoot?: unknown }).workspaceRoot;
      const withinHome = candidate === home || candidate.startsWith(home + sep);
      const withinWorkspace = typeof workspaceRoot === 'string' && workspaceRoot.trim() !== ''
        && (candidate === resolve(workspaceRoot) || candidate.startsWith(resolve(workspaceRoot) + sep));
      if (!withinHome && !withinWorkspace) throw new Error('terminal cwd 必须位于用户主目录或授权工作区内');
    }
    return terminal.start({ sender: event!.sender }, input);
  });
  put('terminal:write', (payload, event) => {
    if (!terminal) throw new Error('terminal_unavailable');
    const input = requireRecord(payload);
    return terminal.write({ sender: event!.sender }, input.id, input.data);
  });
  put('terminal:resize', (payload, event) => {
    if (!terminal) throw new Error('terminal_unavailable');
    const input = requireRecord(payload);
    return terminal.resize({ sender: event!.sender }, input.id, { cols: input.cols, rows: input.rows });
  });
  put('terminal:kill', (payload, event) => {
    if (!terminal) throw new Error('terminal_unavailable');
    const input = requireRecord(payload);
    return terminal.kill({ sender: event!.sender }, input.id);
  });
}

export function registerDesktopOutputIpc(ctx: ShellContext, put: PutFn): void {
  registerTerminalHandlers(ctx, put);
  put('print:system', (payload, event) => handlePrintSystem(ctx, payload, event));
  put('download:reveal', async (payload) => {
    const input = requireRecord(payload);
    const path = completedDownloadPath(requireString(input.id, 'id'));
    if (!path || !existsSync(path)) return { ok: false, error: 'download_not_found' };
    if (input.showItem === true) shell.showItemInFolder(path);
    else {
      const failure = await shell.openPath(path);
      if (failure) return { ok: false, error: 'open_failed', message: failure };
    }
    return { ok: true, path };
  });
  put('screenshot:request', async () => {
    if (!ctx.screenCapture) throw new Error('screen_capture_unavailable');
    return ctx.screenCapture.captureRegionAndPin();
  });
}
