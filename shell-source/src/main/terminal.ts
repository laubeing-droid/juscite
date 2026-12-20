/**
 * 内嵌 PTY 终端（P11-W52 / A1036）。
 *
 * 来源登记（许可义务，见 plugins/dsh-engine/PROVENANCE.md）：
 * - 来源仓库：hermes-agent（Nous Research，MIT License，Copyright (c) 2025）
 * - 原文件：apps/desktop/electron/terminal-ipc.ts（registerTerminalIpc 63 行起、
 *   nodePty.spawn 396 行）——按施工单只取本机分支：shell 解析（pwsh→Windows
 *   PowerShell→comspec）、env 清洗、会话登记、PTY 生命周期、POSIX/Windows shell
 *   spec、node-pty#904 前的 kill 顺序（onExit 里先 outputGate.exit 后 pty.kill()
 *   释放 master fd）。SSH 连接池/HermesBackend/gateway/第二 Agent 核不搬。
 * - 本宿主适配：
 *   1) electron 全走参数注入（ipcMain/app/getVersion 由挂接处传），纯 Node 可测；
 *   2) env 白名单化（施工单 A1036：只传 PATH/HOME/TEMP/LANG 等系统面，不含
 *      JUSCITE_* 任何 runtime token/配置——用闭集键拷贝替代原件 {...process.env}）；
 *   3) 每个 PTY 记录 owner webContents.id，write/resize/kill 全都先核 owner
 *      （原件只 attach 核；第二窗口拿到 id 也不能写/关/改尺寸）；
 *   4) 数据/退出经固定事件通道 'terminal:data'/'terminal:exit' 回发（payload 带 id，
 *      本宿主事件面是闭集白名单，不开动态通道）；
 *   5) cwd 如实可空：Windows 无廉价 per-process cwd 查询（原件同语义返回 null），
 *      不捏造查询。
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { accessSync, constants, statSync } from 'node:fs';
import { basename, isAbsolute, join, resolve } from 'node:path';
import type { WebContents } from 'electron';

export interface PtyProcess {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
  pid?: number;
  onData(listener: (data: string) => void): void;
  onExit(listener: (event: { exitCode: number; signal?: number }) => void): void;
}

export type PtySpawn = (command: string, args: string[], options: {
  cols: number; rows: number; cwd: string; env: Record<string, string>; name: string;
}) => PtyProcess;

/** 最小事件面（真=IpcMainInvokeEvent；探针={sender:假WebContents}）。 */
export interface TerminalEvent {
  sender: WebContents;
}

export interface TerminalIpcDeps {
  isWindows: boolean;
  findOnPath: (command: string) => null | string;
  rememberLog: (line: string) => void;
  /** PTY 工厂（真实=nodePty.spawn；探针=假流）。 */
  createPty: PtySpawn;
  /** 事件回发面（真实=webContents.send('terminal:data'/'terminal:exit')）。 */
  sendToSender: (sender: WebContents, channel: 'terminal:data' | 'terminal:exit', payload: unknown) => void;
  homePath: string;
  /** 传入 env 源（process.env）；白名单拷贝后绝不携带 JUSCITE_* / runtime token。 */
  processEnv?: Record<string, string | undefined>;
  appVersion?: string;
  /** 是否上报进程 cwd（POSIX 用 /proc、darwin 用 lsof；Windows 无廉价查询=不查）。 */
  readProcessCwd?: (pid: number) => Promise<string | null>;
}

export interface TerminalSessionInfo {
  id: string;
  ownerWebContentsId: number;
  cwd: string;
  shellName: string;
  pty: PtyProcess;
}

export interface TerminalStartResult {
  id: string;
  cwd: string | null;
  shell: string;
  error?: string;
}

/** 写入/事件载荷的一次性尺寸闸（超限即具名拒绝，不进 PTY）。 */
export const TERMINAL_WRITE_LIMIT_BYTES = 1024 * 1024;
export const TERMINAL_ID_LIMIT_CHARS = 128;

// ---- shell 解析（hermes 原算法逐段） ----------------------------------------

function isExecutableFile(filePath: string | null | undefined): filePath is string {
  if (!filePath || !isAbsolute(filePath)) return false;
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function posixShellSpec(shellPath: string): { args: string[]; command: string; name: string } {
  const shellName = basename(shellPath);
  const interactiveArgs = shellName.includes('zsh') || shellName.includes('bash') ? ['-il'] : ['-i'];
  return { args: interactiveArgs, command: shellPath, name: shellName };
}

// Windows PowerShell 5.1 ships at a fixed System32 path on every Windows box;
// prefer it only after PowerShell 7+ (`pwsh`).
export function windowsPowerShellPath(deps: Pick<TerminalIpcDeps, 'isWindows' | 'findOnPath' | 'processEnv'>): string | null {
  const env = deps.processEnv ?? process.env;
  const systemRoot = env.SystemRoot || env.windir || 'C:\\Windows';
  const builtin = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return isExecutableFile(builtin) ? builtin : deps.findOnPath('powershell.exe');
}

// Map a resolved shell path to its spawn spec, picking interactive flags by
// family: PowerShell drops its logo banner, cmd needs nothing, and everything
// else (zsh/bash/fish/sh…) gets POSIX interactive-login flags.
export function shellSpecFor(shellPath: string): { args: string[]; command: string; name: string } {
  const name = basename(shellPath).toLowerCase();
  if (name.startsWith('pwsh') || name.startsWith('powershell')) {
    return { args: ['-NoLogo'], command: shellPath, name };
  }
  if (name.startsWith('cmd')) {
    return { args: [], command: shellPath, name };
  }
  return posixShellSpec(shellPath);
}

// Best installed Windows shell: PowerShell 7+ (`pwsh`), then Windows PowerShell
// 5.1, then comspec/cmd.exe as the universal fallback.
export function windowsShellSpec(deps: Pick<TerminalIpcDeps, 'isWindows' | 'findOnPath' | 'processEnv'>): { args: string[]; command: string; name: string } {
  const env = deps.processEnv ?? process.env;
  const command =
    deps.findOnPath('pwsh.exe') || deps.findOnPath('pwsh') || windowsPowerShellPath(deps) || env.COMSPEC || 'cmd.exe';
  return shellSpecFor(String(command));
}

// Resolve the interactive shell: an explicit override (TERMINAL_SHELL env) wins,
// otherwise auto-detect the best one installed for the platform.
export function terminalShellCommand(deps: Pick<TerminalIpcDeps, 'isWindows' | 'findOnPath' | 'processEnv'>): { args: string[]; command: string; name: string } {
  const env = deps.processEnv ?? process.env;
  const override = String(env.TERMINAL_SHELL || (deps.isWindows ? '' : env.SHELL) || '').trim();
  if (override) {
    const resolvedPath = isExecutableFile(override) ? override : deps.findOnPath(override);
    if (resolvedPath) return shellSpecFor(resolvedPath);
  }
  if (deps.isWindows) return windowsShellSpec(deps);
  const shellPath = ['/bin/zsh', '/bin/bash', '/bin/sh'].find((candidate) => isExecutableFile(candidate));
  return posixShellSpec(shellPath || '/bin/sh');
}

// macOS accepts the bare charset name "UTF-8" as a locale; glibc does not.
// Pure: the platform arrives as data so tests need not fake the host.
export function terminalLcCtype(
  env: { LANG?: string; LC_CTYPE?: string },
  platform: NodeJS.Platform = process.platform,
): string {
  if (env.LC_CTYPE) return env.LC_CTYPE;
  return platform === 'darwin' ? 'UTF-8' : env.LANG || 'C.UTF-8';
}

/**
 * env 白名单（A1036 适配核心）：闭集系统键拷贝 + 终端必需注入。JUSCITE_* 与
 * 其它任何键（含 runtime token/代理凭据/包管理器注入）一律不进 PTY。
 */
const TERMINAL_ENV_ALLOW = [
  'PATH', 'HOME', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'TZ',
  'SystemRoot', 'windir', 'COMSPEC', 'PATHEXT', 'USERPROFILE',
  'APPDATA', 'LOCALAPPDATA', 'PROGRAMFILES', 'HOMEDRIVE', 'HOMEPATH',
  'USERNAME', 'COMPUTERNAME', 'OS', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE',
  'WSLENV', 'PSModulePath',
] as const;

export function terminalShellEnv(deps: Pick<TerminalIpcDeps, 'processEnv' | 'isWindows' | 'appVersion'>): Record<string, string> {
  const source = deps.processEnv ?? process.env;
  const env: Record<string, string> = {};
  for (const key of TERMINAL_ENV_ALLOW) {
    const value = source[key];
    if (typeof value === 'string' && value !== '') env[key] = value;
  }
  // The PTY is a real xterm-compat terminal — force truecolor (原件语义保留).
  env.COLORTERM = 'truecolor';
  env.LC_CTYPE = terminalLcCtype(env, deps.isWindows ? 'win32' : process.platform);
  env.TERM = 'xterm-256color';
  env.TERM_PROGRAM = 'juscite';
  if (deps.appVersion) env.TERM_PROGRAM_VERSION = deps.appVersion;
  return env;
}

/** cwd 安全化：不存在/是文件回退到其父目录/主目录（hermes 原语义）。 */
export function safeTerminalCwd(cwd: unknown, homePath: string): string {
  const candidate = resolve(String(cwd || homePath));
  try {
    const stat = statSync(candidate);
    return stat.isDirectory() ? candidate : resolve(candidate, '..');
  } catch {
    return homePath;
  }
}

function clampSize(value: unknown, fallback: number): number {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) && parsed >= 2 ? Math.min(parsed, 500) : fallback;
}

/**
 * 终端 IPC 处理器集（owner 校验在写/关/改尺寸三动作最前）。返回的四个 handler 由
 * 挂接处（src/main/ipc.ts buildHandlers）以 put() 注册进统一白名单（本宿主 ipcMain
 * 单点 handle，terminal:* 不单独 ipcMain.handle——防双注册冲突）；探针传假
 * event={sender} 直接调用，不依赖 electron。
 */
export function registerTerminalIpc(deps: TerminalIpcDeps): {
  sessions: Map<string, TerminalSessionInfo>;
  disposeAll(): void;
  start(event: TerminalEvent, payload?: { cwd?: unknown; cols?: unknown; rows?: unknown }): Promise<TerminalStartResult>;
  write(event: TerminalEvent, id: unknown, data: unknown): boolean;
  resize(event: TerminalEvent, id: unknown, size?: { cols?: unknown; rows?: unknown }): boolean;
  kill(event: TerminalEvent, id: unknown): boolean;
} {
  const sessions = new Map<string, TerminalSessionInfo>();

  function disposeTerminalSession(id: string): boolean {
    const sessionInfo = sessions.get(String(id || ''));
    if (!sessionInfo) return false;
    sessions.delete(String(id || ''));
    try {
      sessionInfo.pty.kill();
    } catch {
      // Process may already be gone.
    }
    return true;
  }

  // App shutdown: kill every open PTY before environment teardown.
  function disposeAll(): void {
    for (const [id] of [...sessions.entries()]) disposeTerminalSession(id);
  }

  const start = async (event: TerminalEvent, payload: { cwd?: unknown; cols?: unknown; rows?: unknown } = {}): Promise<TerminalStartResult> => {
    const sender = event.sender;
    const spec = terminalShellCommand(deps);
    const cwd = safeTerminalCwd(payload?.cwd, deps.homePath);
    const cols = clampSize(payload?.cols, 80);
    const rows = clampSize(payload?.rows, 24);
    const id = randomUUID();
    let pty: PtyProcess;
    try {
      pty = deps.createPty(spec.command, spec.args, { cols, rows, cwd, env: terminalShellEnv(deps), name: 'xterm-256color' });
    } catch (error) {
      deps.rememberLog(`[terminal] spawn failed: ${error instanceof Error ? error.message : String(error)}`);
      return { id: '', cwd: null, shell: spec.name, error: 'terminal_spawn_failed' };
    }

    const send = (suffix: 'terminal:data' | 'terminal:exit', payloadBody: unknown): void => {
      if (sender.isDestroyed()) return;
      deps.sendToSender(sender, suffix, payloadBody);
    };

    const info: TerminalSessionInfo = {
      id, ownerWebContentsId: sender.id, cwd, shellName: spec.name, pty,
    };
    sessions.set(id, info);

    pty.onData((data) => send('terminal:data', { id, data }));
    pty.onExit(({ exitCode, signal }) => {
      // node-pty keeps the master fd open until kill() runs; release it here
      // instead of waiting for the panel to close (hermes #128942 order kept).
      send('terminal:exit', { id, code: exitCode, signal: signal == null ? null : String(signal) });
      try { pty.kill(); } catch { /* Already reaped. */ }
      sessions.delete(id);
    });
    // 归属窗口销毁即回收 PTY（关闭面板/关窗不留进程）。
    sender.once('destroyed' as never, (() => disposeTerminalSession(id)) as never);

    return { id, cwd, shell: spec.name };
  };

  const write = (event: TerminalEvent, id: unknown, data: unknown): boolean => {
    const sessionInfo = sessions.get(String(id || ''));
    if (!sessionInfo) return false;
    // owner 校验（A1036 适配核心）：第二窗口拿到 id 也不能写。
    if (!event.sender || event.sender.id !== sessionInfo.ownerWebContentsId) return false;
    const text = String(data ?? '');
    if (Buffer.byteLength(text, 'utf8') > TERMINAL_WRITE_LIMIT_BYTES) return false;
    sessionInfo.pty.write(text);
    return true;
  };

  const resize = (event: TerminalEvent, id: unknown, size: { cols?: unknown; rows?: unknown } = {}): boolean => {
    const sessionInfo = sessions.get(String(id || ''));
    if (!sessionInfo) return false;
    if (!event.sender || event.sender.id !== sessionInfo.ownerWebContentsId) return false;
    const cols = clampSize(size?.cols, 80);
    const rows = clampSize(size?.rows, 24);
    try {
      sessionInfo.pty.resize(cols, rows);
      return true;
    } catch (error) {
      deps.rememberLog(`[terminal] resize failed: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  };

  const kill = (event: TerminalEvent, id: unknown): boolean => {
    const sessionInfo = sessions.get(String(id || ''));
    if (!sessionInfo) return false;
    if (!event.sender || event.sender.id !== sessionInfo.ownerWebContentsId) return false;
    disposeTerminalSession(String(id || ''));
    return true;
  };

  return { sessions, disposeAll, start, write, resize, kill };
}

/** Windows 无廉价 per-process cwd 查询（原件同语义）：返回 null，面板显示「未知」。 */
export function defaultReadProcessCwd(): Promise<string | null> {
  return Promise.resolve(null);
}

/** POSIX 真实 cwd 读取（本包仅在非 Windows 且显式传入时启用；探针可注入假实现）。 */
export function posixReadProcessCwd(pid: number): Promise<string | null> {
  return new Promise((resolvePromise) => {
    if (!Number.isInteger(pid) || pid <= 0) { resolvePromise(null); return; }
    if (process.platform === 'linux') {
      import('node:fs/promises').then((fs) => fs.readlink(`/proc/${pid}/cwd`))
        .then((target) => resolvePromise(target || null))
        .catch(() => resolvePromise(null));
      return;
    }
    if (process.platform === 'darwin') {
      execFile('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { timeout: 2000 }, (err, stdout) => {
        if (err) { resolvePromise(null); return; }
        const line = String(stdout || '').split('\n').find((entry) => entry.startsWith('n'));
        resolvePromise(line ? line.slice(1) : null);
      });
      return;
    }
    resolvePromise(null);
  });
}
