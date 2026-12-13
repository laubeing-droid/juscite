import { randomUUID } from 'node:crypto';
import { BrowserWindow, type Session } from 'electron';
import type { NativeWindowCommand } from '../shared/ds-gui-api.js';

const pointsUrl = 'https://mcp.pkulaw.com/console/points';
const profiles = {
  pkulaw: { title: '北大法宝', url: pointsUrl, paths: ['/', '/login', '/register', '/console', '/console/points', '/console/apps'] },
  yuandian: { title: '元典', url: 'https://open.chineselaw.com/mcp-config/', paths: ['/', '/mcp-config', '/mcp-config/', '/login', '/login/', '/register'] },
  wk: { title: '威科先行', url: 'https://mcp.wkinfo.com.cn/', paths: ['/', '/login', '/purchase', '/console'] },
  qcc: { title: '企查查', url: 'https://agent.qcc.com/', paths: ['/', '/login', '/register', '/profile', '/console'] },
  tyc: { title: '天眼查', url: 'https://www.tianyancha.com/ai/profile', paths: ['/', '/login', '/ai', '/ai/profile'] },
} as const;
type Source = keyof typeof profiles;
type Action = 'status' | 'claim' | 'verify';
interface SourceSettings {
  enabled: boolean;
  lastAttemptDate: string | null;
  lastClaimDate: string | null;
  reserved?: boolean;
}
interface WindowEntry {
  win: BrowserWindow;
  source: Source;
  claim: boolean;
  loaded: Promise<void>;
  expires?: ReturnType<typeof setTimeout>;
  evaluating: boolean;
}
const timeLimit = 30_000;
const securedSessions = new WeakSet<Session>();

function allowedNavigation(source: Source, url: string): boolean {
  try {
    const target = new URL(url);
    const profile = profiles[source];
    return target.origin === new URL(profile.url).origin && target.protocol === 'https:' &&
      !target.username && !target.password && profile.paths.some(path => path === target.pathname);
  } catch {
    return false;
  }
}

async function within<T>(work: Promise<T>, code: string): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new Error(code)), timeLimit);
    })]);
  } finally {
    clearTimeout(timeout);
  }
}

// Runs in a dedicated isolated world. The action is supplied only by this file's
// dispatch table. Neither page text, input fields, nor balance leave this world.
function pointsAction(action: Action): string {
  if (location.href !== 'https://mcp.pkulaw.com/console/points') return 'page_changed';
  const body = document.body?.innerText || '';
  if (document.querySelector('input[autocomplete="one-time-code"], input[name*="captcha" i], iframe[src*="captcha" i]') ||
      /安全验证|完成验证|验证码|访问被拒绝|操作过于频繁|人机验证/.test(body)) return 'blocked';
  if (document.querySelector('input[type="password"]') || (!/我的积分|当前可用积分|每日赠送/.test(body) && /请登录|登录后/.test(body))) return 'needs_login';
  if (/今日已领取/.test(body)) return 'already';
  if (!/每日赠送/.test(body) || !/我的积分|当前可用积分/.test(body)) return 'page_changed';
  if (action === 'verify') return 'unknown';
  const candidates = Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
    .filter(button => button.offsetParent !== null && !button.disabled && button.getAttribute('aria-disabled') !== 'true'
      && /^(领取|立即领取|领取积分|领取每日积分)$/.test(button.innerText.trim()));
  if (candidates.length !== 1) return 'page_changed';
  if (action === 'claim') {
    candidates[0]!.click();
    return 'clicked';
  }
  return 'ready';
}

const scripts = {
  status: `(${pointsAction.toString()})('status')`,
  claim: `(${pointsAction.toString()})('claim')`,
  verify: `(${pointsAction.toString()})('verify')`,
};
const pageStates = new Set(['ready', 'already', 'needs_login', 'blocked', 'page_changed', 'clicked', 'unknown']);

export function createRemoteWindowCommand(
  getOwner: () => BrowserWindow | null,
  settings: (operation?: 'reserve' | 'confirm') => Promise<SourceSettings>,
) {
  const owners = new WeakMap<BrowserWindow, Map<string, WindowEntry>>();
  const closing = new WeakSet<BrowserWindow>();
  const close = (entry: WindowEntry) => {
    if (!entry.win.isDestroyed()) entry.win.destroy();
  };
  const evaluate = async (entry: WindowEntry, action: Action) => {
    if (entry.win.isDestroyed()) throw new Error('remote_window_closed');
    const { webContents } = entry.win;
    const url = webContents.getURL();
    if (url !== pointsUrl) {
      return allowedNavigation('pkulaw', url) && new URL(url).pathname === '/login' ? 'needs_login' : 'page_changed';
    }
    try {
      const result = await within(
        webContents.executeJavaScriptInIsolatedWorld(1001, [{ code: scripts[action] }]),
        'remote_window_evaluate_timeout',
      );
      return typeof result === 'string' && pageStates.has(result) ? result : 'unknown';
    } catch (error) {
      close(entry);
      if (error instanceof Error && error.message === 'remote_window_evaluate_timeout') throw error;
      throw new Error('remote_window_evaluate_failed');
    }
  };

  return async (payload: unknown) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('remote_window_invalid_command');
    const command = payload as NativeWindowCommand;
    const keys = command.op === 'open' ? ['op', 'source', 'mode'] :
      command.op === 'evaluate' ? ['op', 'id', 'action'] : ['op', 'id'];
    if (Object.keys(command).some(key => !keys.includes(key))) throw new Error('remote_window_invalid_command');
    const owner = getOwner();
    if (!owner || owner.isDestroyed()) throw new Error('remote_window_owner_unavailable');
    let entries = owners.get(owner);
    if (!entries) {
      const windows = new Map<string, WindowEntry>();
      owners.set(owner, windows);
      owner.on('closed', () => {
        closing.add(owner);
        for (const entry of windows.values()) close(entry);
      });
      entries = windows;
    }
    if (command.op === 'open') {
      const source = command.source;
      if (typeof source !== 'string' || !Object.hasOwn(profiles, source) ||
          !(command.mode === undefined || command.mode === 'claim' && source === 'pkulaw')) throw new Error('remote_window_source_denied');
      const claim = command.mode === 'claim';
      if (claim && !(await settings()).enabled) throw new Error('remote_window_claim_disabled');
      if (closing.has(owner) || owner.isDestroyed()) throw new Error('remote_window_owner_unavailable');
      const existing = [...entries].find(([, entry]) => entry.source === source && entry.claim === claim && !entry.win.isDestroyed());
      if (existing) {
        if (claim) throw new Error('remote_window_claim_busy');
        return { id: existing[0], reused: true };
      }
      const profile = profiles[source];
      const id = randomUUID();
      let win: BrowserWindow;
      try {
        win = new BrowserWindow({
          width: 1120, height: 820, show: false, title: profile.title + '控制台', autoHideMenuBar: true,
          webPreferences: {
            partition: 'persist:juscite-law-source-' + source, contextIsolation: true,
            nodeIntegration: false, sandbox: true, webSecurity: true, devTools: false, webviewTag: false,
          },
        });
      } catch {
        throw new Error('remote_window_open_failed');
      }
      const { webContents } = win;
      const partition = webContents.session;
      if (!securedSessions.has(partition)) {
        partition.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
        partition.setPermissionCheckHandler(() => false);
        partition.setDevicePermissionHandler(() => false);
        partition.setDisplayMediaRequestHandler((_request, callback) => callback({}));
        partition.on('will-download', event => event.preventDefault());
        securedSessions.add(partition);
      }
      webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      const guard = (event: { preventDefault(): void; url: string }) => {
        if (!allowedNavigation(source, event.url)) event.preventDefault();
      };
      webContents.on('will-frame-navigate', guard);
      webContents.on('will-redirect', guard);
      const entry: WindowEntry = { win, source, claim, loaded: Promise.resolve(), evaluating: false };
      entries.set(id, entry);
      win.on('closed', () => {
        clearTimeout(entry.expires);
        entries.delete(id);
      });
      entry.loaded = within(Promise.resolve().then(() => win.loadURL(profile.url))
        .catch(() => { throw new Error('remote_window_load_failed'); }), 'remote_window_load_timeout');
      entry.expires = setTimeout(() => close(entry), timeLimit);
      // If the caller cancels before wait-load, the lease closes on its own.
      void entry.loaded.catch(() => undefined);
      return { id, reused: false };
    }

    if (typeof command.id !== 'string') throw new Error('remote_window_invalid_command');
    const entry = entries.get(command.id);
    if (!entry || entry.win.isDestroyed()) throw new Error('remote_window_closed');
    switch (command.op) {
      case 'show':
        if (entry.claim) throw new Error('remote_window_action_denied');
        try { await entry.loaded; }
        catch (error) { close(entry); throw error; }
        if (entry.win.isDestroyed()) throw new Error('remote_window_closed');
        clearTimeout(entry.expires);
        if (entry.win.isMinimized()) entry.win.restore();
        entry.win.show();
        entry.win.focus();
        return {};
      case 'wait-load':
        try {
          await entry.loaded;
          return {};
        } catch (error) {
          close(entry);
          throw error;
        }
      case 'close':
        close(entry);
        return {};
      case 'evaluate': {
        const action = command.action;
        if (!entry.claim || typeof action !== 'string' || !Object.hasOwn(scripts, action)) throw new Error('remote_window_action_denied');
        if (entry.evaluating) throw new Error('remote_window_claim_busy');
        entry.evaluating = true;
        try {
          await entry.loaded;
          const state = await settings();
          if (!state.enabled) throw new Error('remote_window_claim_disabled');
          if (action === 'claim') {
            const page = await evaluate(entry, 'status');
            if (page !== 'ready') return { status: page };
            const reservation = await settings('reserve');
            if (!reservation.reserved) return { status: await evaluate(entry, 'verify') };
          }
          const status = await evaluate(entry, action);
          if (status === 'already') await settings('confirm');
          return { status };
        } finally {
          entry.evaluating = false;
        }
      }
      default:
        throw new Error('remote_window_invalid_command');
    }
  };
}
