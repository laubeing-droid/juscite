import { BrowserWindow } from 'electron';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { LogSink } from './logs.js';
import { RuntimeError } from './runtime-client.js';

export type FallbackReason = 'runtime_unreachable' | 'runtime_start_failed' | 'frontend_load_failed';
export type FallbackInfo = { reason: FallbackReason; errorId: string };

export function createErrorId(): string {
  return randomBytes(6).toString('hex');
}

export function classifyRuntimeFailureReason(error: unknown): FallbackReason {
  if (error instanceof RuntimeError) {
    if (error.code === 'runtime_offline' || error.code === 'runtime_unhealthy' || error.code === 'runtime_startup_timeout') {
      return 'runtime_unreachable';
    }
    return 'runtime_start_failed';
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (/unreachable|offline|ECONNREFUSED|timeout/i.test(message)) return 'runtime_unreachable';
  return 'runtime_start_failed';
}

export function resolvePreload(): string {
  return join(__dirname, '..', 'preload', 'index.js');
}

export function resolveFallbackPreload(): string {
  return join(__dirname, '..', 'preload', 'fallback.js');
}

export function resolveFallbackHtml(appRoot: string): string {
  const candidates = [
    join(__dirname, '..', 'renderer', 'frontend-unavailable.html'),
    join(__dirname, '..', '..', 'public', 'frontend-unavailable.html'),
    join(appRoot, 'renderer', 'frontend-unavailable.html')
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0]!;
}

export function resolveRendererIndex(appRoot: string): string {
  const candidates = [
    join(__dirname, '..', 'renderer', 'index.html'),
    join(__dirname, '..', '..', 'renderer-vendored', 'index.html'),
    join(appRoot, 'renderer', 'index.html')
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[1]!;
}

/**
 * Renderer navigation allowlist guard: normalizes `file://` URLs via `fileURLToPath` + `resolve`
 * and requires containment inside `rendererRoot` on a `sep` boundary.
 */
export function isAllowedNavigation(url: string, rendererRoot: string, devServerUrl?: string): boolean {
  if (devServerUrl) {
    try {
      const target = new URL(url);
      const dev = new URL(devServerUrl);
      if ((dev.protocol === 'http:' || dev.protocol === 'https:') && target.origin === dev.origin) return true;
    } catch {
      return false;
    }
  }
  if (!url.startsWith('file://') || !rendererRoot) return false;
  let targetPath: string;
  let rootPath: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') return false;
    targetPath = resolve(fileURLToPath(parsed));
    rootPath = resolve(rendererRoot);
  } catch {
    return false;
  }
  if (process.platform === 'win32') {
    const normalizedTarget = targetPath.toLowerCase();
    const normalizedRoot = rootPath.toLowerCase();
    const prefix = normalizedRoot.endsWith(sep) ? normalizedRoot : normalizedRoot + sep;
    return normalizedTarget === normalizedRoot || normalizedTarget.startsWith(prefix);
  }
  const prefix = rootPath.endsWith(sep) ? rootPath : rootPath + sep;
  return targetPath === rootPath || targetPath.startsWith(prefix);
}

export function isAllowedEntryUrl(target: string, appRoot: string): boolean {
  if (!target.startsWith('file://')) return false;
  let entryPath: string;
  let targetPath: string;
  try {
    const parsed = new URL(target);
    if (parsed.protocol !== 'file:') return false;
    entryPath = resolve(resolveRendererIndex(appRoot));
    targetPath = resolve(fileURLToPath(parsed));
  } catch {
    return false;
  }
  return process.platform === 'win32'
    ? entryPath.toLowerCase() === targetPath.toLowerCase()
    : entryPath === targetPath;
}

export function safeSchemeOf(url: string): string {
  try {
    return new URL(url).protocol.replace(/:$/, '') || 'unparseable';
  } catch {
    return 'unparseable';
  }
}

export function buildLoadFailureDataUrl(appRoot: string, errorId: string, errorCode: number, errorDescription: string): string {
  const entry = pathToFileURL(resolveRendererIndex(appRoot)).href.replace(/'/g, '%27');
  const page = `<!doctype html><html><head><meta charset="utf-8"><title>Juscite</title></head>`
    + `<body style="font-family:system-ui,sans-serif;background:#eef0f2;margin:0">`
    + `<div style="max-width:520px;margin:18vh auto;text-align:center">`
    + `<h2>本地页面加载失败</h2><p style="color:#5a6068">原因 frontend_load_failed · 错误编号 ${errorId} · 错误码 ${errorCode}${errorDescription ? `：${errorDescription}` : ''}</p>`
    + `<button style="padding:8px 28px;font-size:14px;cursor:pointer" onclick="location.replace('${entry}')">重试</button>`
    + `</div></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(page)}`;
}

export class FallbackWindowController {
  private current: { window: BrowserWindow; url: string } | null = null;

  constructor(private readonly appRoot: string, private readonly logs: LogSink) {}

  get(): { window: BrowserWindow; url: string } | null {
    return this.current;
  }

  show(win: BrowserWindow | null, info: FallbackInfo, isQuitting: boolean): BrowserWindow | null {
    if (isQuitting) return null;
    const htmlPath = resolveFallbackHtml(this.appRoot);
    const exactUrl = pathToFileURL(htmlPath).href;
    if (this.current && !this.current.window.isDestroyed()) {
      this.current.url = exactUrl;
      this.current.window.show();
      this.current.window.focus();
      this.current.window.webContents.send('frontend-unavailable:info', info);
      return this.current.window;
    }
    const child = new BrowserWindow({
      width: 560, height: 440,
      parent: win && !win.isDestroyed() ? win : undefined,
      modal: false, show: true, autoHideMenuBar: true, backgroundColor: '#f5f6f8',
      title: 'Juscite 本地服务暂不可用',
      webPreferences: {
        preload: resolveFallbackPreload(),
        contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true
      }
    });
    this.current = { window: child, url: exactUrl };
    child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    child.webContents.on('will-navigate', (event) => event.preventDefault());
    child.webContents.on('did-finish-load', () => {
      if (!child.isDestroyed()) child.webContents.send('frontend-unavailable:info', info);
    });
    child.on('closed', () => { if (this.current?.window === child) this.current = null; });
    void child.loadFile(htmlPath, { query: { reason: info.reason, errorId: info.errorId } }).catch(() => {
      this.logs.append({ category: 'window', message: `fallback window load failed (${info.reason}, errorId=${info.errorId})` });
    });
    return child;
  }

  close(): void {
    const target = this.current?.window;
    this.current = null;
    if (target && !target.isDestroyed()) target.close();
  }
}

const BRIDGE_PROBE_SCRIPT = `(() => {
  const nodes = Array.from(document.querySelectorAll('textarea, [contenteditable="true"], [contenteditable=""], [role="textbox"]'));
  const primary = nodes[0] || null;
  const attr = (el) => el ? { tag: el.tagName.toLowerCase(), disabled: Boolean(el.disabled), ariaDisabled: el.getAttribute('aria-disabled'), editable: el.getAttribute('contenteditable') } : null;
  const text = (document.body && document.body.innerText) || '';
  return { ready: document.readyState, composerCount: nodes.length, composer: attr(primary), disconnectedHint: text.includes('请先连接运行时') };
})()`;

/** Bridge self-check: polls main-world DOM until the composer becomes editable or 12s elapses. */
export async function verifyBridge(window: BrowserWindow, logs: LogSink): Promise<void> {
  for (let attempt = 0; attempt < 24; attempt += 1) {
    if (window.isDestroyed() || window.webContents.isDestroyed()) return;
    const snapshot = (await window.webContents.executeJavaScript(BRIDGE_PROBE_SCRIPT).catch((error) => {
      if (window.isDestroyed() || window.webContents.isDestroyed()) return null;
      throw error;
    })) as {
      ready: string;
      composerCount: number;
      composer: { tag: string; disabled: boolean; ariaDisabled: string | null; editable: string | null } | null;
      disconnectedHint: boolean;
    } | null;
    if (!snapshot) return;
    const editable = snapshot.composer !== null && snapshot.composerCount > 0
      && !snapshot.composer.disabled && snapshot.composer.ariaDisabled !== 'true';
    if (editable || attempt === 23) {
      const label = editable ? `COMPOSER ENABLED after ${attempt * 500}ms` : 'COMPOSER STILL DISABLED after 12s';
      logs.append({
        category: 'bridge',
        message: `${label}; nodes=${snapshot.composerCount}; composer=${JSON.stringify(snapshot.composer)}; disconnectedHint=${snapshot.disconnectedHint}`
      });
      return;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}

export function resolveTrayIconPath(appRoot: string): string | undefined {
  return [
    join(__dirname, '..', 'renderer', 'app-icon.png'),
    join(appRoot, 'resources', 'icon.png'),
    join(appRoot, 'build', 'icon.ico')
  ].find((candidate) => existsSync(candidate));
}

