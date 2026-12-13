import { BrowserWindow, globalShortcut, ipcMain, type IpcMainInvokeEvent } from 'electron';
import type { QuickEntryDraft, QuickEntryResult } from '../shared/ds-gui-api.js';

export function createQuickEntry(options: {
  renderer: string;
  preload: string;
  getMainWindow: () => BrowserWindow | null;
}) {
  let quick: BrowserWindow | undefined;
  let loading = false;
  const shortcuts: string[] = [];
  let pending: { id: string; main: BrowserWindow; finish: (result: QuickEntryResult) => void } | undefined;
  const rejected = (reason: string): QuickEntryResult => ({ accepted: false, reason });
  const owns = (event: IpcMainInvokeEvent) => Boolean(quick && !quick.isDestroyed()
    && event.sender === quick.webContents && event.senderFrame === quick.webContents.mainFrame
    && event.senderFrame?.url.endsWith('#quick-entry'));

  async function toggle() {
    if (loading) return;
    if (quick && !quick.isDestroyed()) {
      if (quick.isVisible()) quick.hide();
      else { quick.show(); quick.focus(); }
      return;
    }
    const main = options.getMainWindow();
    const bounds = main?.isDestroyed() === false ? main.getBounds() : undefined;
    const win = new BrowserWindow({
      width: 480, height: 320, show: false, alwaysOnTop: true, autoHideMenuBar: true,
      ...(bounds ? { x: bounds.x + Math.round((bounds.width - 480) / 2), y: bounds.y + Math.round((bounds.height - 320) / 2) } : { center: true }),
      webPreferences: { preload: options.preload, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true },
    });
    quick = win;
    win.removeMenu();
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.on('blur', () => { if (!pending && !win.isDestroyed()) win.hide(); });
    win.on('closed', () => {
      if (quick === win) quick = undefined;
      pending?.finish(rejected('quick_entry_closed'));
    });
    loading = true;
    try {
      await win.loadFile(options.renderer, { hash: 'quick-entry' });
      if (!win.isDestroyed()) { win.show(); win.focus(); }
    } catch {
      if (!win.isDestroyed()) win.destroy();
    } finally { loading = false; }
  }

  ipcMain.handle('quick-entry:submit', (event, raw: unknown): Promise<QuickEntryResult> | QuickEntryResult => {
    if (!owns(event)) return rejected('quick_entry_sender_denied');
    const draft = raw as Partial<QuickEntryDraft> | null;
    if (!draft || typeof draft.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(draft.id) ||
        typeof draft.text !== 'string' || !draft.text.trim() || draft.text.length > 8000) return rejected('quick_entry_invalid_text');
    if (pending) return rejected('quick_entry_pending');
    const main = options.getMainWindow();
    if (!main || main.isDestroyed()) return rejected('quick_entry_main_unavailable');
    const id = draft.id, text = draft.text;
    return new Promise(resolve => {
      const finish = (result: QuickEntryResult) => {
        clearTimeout(timer);
        pending = undefined;
        if (result.accepted && quick && !quick.isDestroyed()) quick.hide();
        resolve(result);
      };
      const timer = setTimeout(() => finish(rejected('quick_entry_main_unavailable')), 3500);
      pending = { id, main, finish };
      try { main.webContents.send('quick-entry:deliver', { id, text }); }
      catch { finish(rejected('quick_entry_main_unavailable')); }
    });
  });
  ipcMain.handle('quick-entry:dismiss', event => {
    if (!owns(event)) throw new Error('quick_entry_sender_denied');
    if (!pending) quick?.hide();
  });

  return {
    configure(bindings: readonly string[]) {
      for (const shortcut of shortcuts.splice(0)) globalShortcut.unregister(shortcut);
      for (const shortcut of bindings) {
        let registered = false;
        try { registered = globalShortcut.register(shortcut, () => { void toggle(); }); }
        catch { /* unsupported accelerators are treated as a disabled binding */ }
        if (!registered) {
          for (const registered of shortcuts.splice(0)) globalShortcut.unregister(registered);
          return { ok: false as const, reason: 'shortcut_conflict' as const };
        }
        shortcuts.push(shortcut);
      }
      if (!bindings.length) quick?.hide();
      return { ok: true as const };
    },
    acknowledge(id: string) {
      if (pending?.id !== id || pending.main !== options.getMainWindow()) return false;
      pending.finish({ accepted: true });
      return true;
    },
    dispose() {
      for (const shortcut of shortcuts.splice(0)) globalShortcut.unregister(shortcut);
      ipcMain.removeHandler('quick-entry:submit');
      ipcMain.removeHandler('quick-entry:dismiss');
      pending?.finish(rejected('quick_entry_closed'));
      quick?.destroy();
    },
  };
}
