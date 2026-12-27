import { BrowserWindow, globalShortcut, ipcMain, type IpcMainInvokeEvent } from 'electron';
import type { QuickEntryDraft, QuickEntryResult } from '../shared/ds-gui-api.js';

interface QuickEntryOptions {
  renderer: string;
  preload: string;
  getMainWindow: () => BrowserWindow | null;
}

interface PendingDelivery {
  id: string;
  main: BrowserWindow;
  finish: (result: QuickEntryResult) => void;
}

const rejected = (reason: string): QuickEntryResult => ({ accepted: false, reason });

function createQuickWindow(options: QuickEntryOptions): BrowserWindow {
  const main = options.getMainWindow();
  const bounds = main?.isDestroyed() === false ? main.getBounds() : undefined;
  const win = new BrowserWindow({
    width: 480, height: 320, show: false, alwaysOnTop: true, autoHideMenuBar: true,
    ...(bounds ? { x: bounds.x + Math.round((bounds.width - 480) / 2), y: bounds.y + Math.round((bounds.height - 320) / 2) } : { center: true }),
    webPreferences: { preload: options.preload, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true }
  });
  win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  return win;
}

function submitQuickDraft(
  raw: unknown,
  options: QuickEntryOptions,
  getPending: () => PendingDelivery | undefined,
  setPending: (next: PendingDelivery | undefined) => void,
  hideQuick: () => void
): Promise<QuickEntryResult> | QuickEntryResult {
  const draft = raw as Partial<QuickEntryDraft> | null;
  if (!draft || typeof draft.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(draft.id)
    || typeof draft.text !== 'string' || !draft.text.trim() || draft.text.length > 8000) {
    return rejected('quick_entry_invalid_text');
  }
  if (getPending()) return rejected('quick_entry_pending');
  const main = options.getMainWindow();
  if (!main || main.isDestroyed()) return rejected('quick_entry_main_unavailable');
  const { id, text } = draft;
  return new Promise((resolve) => {
    const finish = (result: QuickEntryResult) => {
      clearTimeout(timer);
      setPending(undefined);
      if (result.accepted) hideQuick();
      resolve(result);
    };
    const timer = setTimeout(() => finish(rejected('quick_entry_main_unavailable')), 3500);
    setPending({ id, main, finish });
    try { main.webContents.send('quick-entry:deliver', { id, text }); }
    catch { finish(rejected('quick_entry_main_unavailable')); }
  });
}

interface QuickEntryState {
  quick?: BrowserWindow;
  loading: boolean;
  shortcuts: string[];
  pending?: PendingDelivery;
}

async function toggleQuickWindow(st: QuickEntryState, options: QuickEntryOptions): Promise<void> {
  if (st.loading) return;
  if (st.quick && !st.quick.isDestroyed()) {
    if (st.quick.isVisible()) st.quick.hide();
    else { st.quick.show(); st.quick.focus(); }
    return;
  }
  const win = createQuickWindow(options);
  st.quick = win;
  win.on('blur', () => { if (!st.pending && !win.isDestroyed()) win.hide(); });
  win.on('closed', () => { if (st.quick === win) st.quick = undefined; st.pending?.finish(rejected('quick_entry_closed')); });
  st.loading = true;
  try {
    await win.loadFile(options.renderer, { hash: 'quick-entry' });
    if (!win.isDestroyed()) { win.show(); win.focus(); }
  } catch { if (!win.isDestroyed()) win.destroy(); }
  finally { st.loading = false; }
}

function configureQuickShortcuts(st: QuickEntryState, bindings: readonly string[], onTrigger: () => void) {
  for (const shortcut of st.shortcuts.splice(0)) globalShortcut.unregister(shortcut);
  for (const shortcut of bindings) {
    let registered = false;
    try { registered = globalShortcut.register(shortcut, onTrigger); }
    catch { /* unsupported accelerators are treated as a disabled binding */ }
    if (!registered) {
      for (const prev of st.shortcuts.splice(0)) globalShortcut.unregister(prev);
      return { ok: false as const, reason: 'shortcut_conflict' as const };
    }
    st.shortcuts.push(shortcut);
  }
  if (!bindings.length) st.quick?.hide();
  return { ok: true as const };
}

export function createQuickEntry(options: QuickEntryOptions) {
  const st: QuickEntryState = { loading: false, shortcuts: [] };
  const owns = (event: IpcMainInvokeEvent) => Boolean(st.quick && !st.quick.isDestroyed()
    && event.sender === st.quick.webContents && event.senderFrame === st.quick.webContents.mainFrame
    && event.senderFrame?.url.endsWith('#quick-entry'));

  ipcMain.handle('quick-entry:submit', (event, raw: unknown) => (
    owns(event)
      ? submitQuickDraft(raw, options, () => st.pending, (next) => { st.pending = next; }, () => { if (st.quick && !st.quick.isDestroyed()) st.quick.hide(); })
      : rejected('quick_entry_sender_denied')
  ));
  ipcMain.handle('quick-entry:dismiss', (event) => {
    if (!owns(event)) throw new Error('quick_entry_sender_denied');
    if (!st.pending) st.quick?.hide();
  });

  return {
    configure: (bindings: readonly string[]) => configureQuickShortcuts(st, bindings, () => { void toggleQuickWindow(st, options); }),
    acknowledge(id: string) {
      if (st.pending?.id !== id || st.pending.main !== options.getMainWindow()) return false;
      st.pending.finish({ accepted: true });
      return true;
    },
    dispose() {
      for (const shortcut of st.shortcuts.splice(0)) globalShortcut.unregister(shortcut);
      ipcMain.removeHandler('quick-entry:submit');
      ipcMain.removeHandler('quick-entry:dismiss');
      st.pending?.finish(rejected('quick_entry_closed'));
      st.quick?.destroy();
    }
  };
}
