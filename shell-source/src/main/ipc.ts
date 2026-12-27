/**
 * IPC registry: the single place where every renderer channel is bound.
 *
 * B0-R1a policy (this batch): a channel is either
 *   (a) RESTORED - it has a real implementation here, or
 *   (b) STUBBED LOUD - it is registered and throws `not_implemented: <channel>`
 *       with a stable code, so an incomplete reconstruction fails visibly
 *       instead of silently returning `undefined` (which the renderer would
 *       render as an empty panel).
 *
 * There is deliberately NO third state. A channel that is neither restored nor
 * registered would surface as Electron's own "no handler registered" rejection,
 * which is acceptable but harder to triage; we register all 112 so the failure
 * names the channel and the batch.
 */
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, nativeImage, shell, type IpcMainInvokeEvent, type Session } from 'electron';
import { startMcpOauthLoopback,cancelMcpOauthLoopback,type McpLoopback } from './mcp-oauth-loopback';
import { listLocalCalendars, readLocalCalendarWindow } from './local-calendar.js';
import { installFlint, matchesFlint, type FlintResources } from './flint-chart.js';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { INVOKE_CHANNELS, isFallbackOnlyChannel, type EventChannel, type InvokeChannel } from '../shared/channels.js';
// P11-W51（A0924/A0574/A0575）：本地路径嗅探与授权范围闸纯函数（fs 探测注入式；
// 技术储备留存 shell-source/src/main/upstream/path-hint/）。
import { decideWorkspaceRootAdmission, detectLocalPath, resolveHint, type LocalPathProbeOps } from '../shared/local-path-hint.js';
// #123 空错误横幅修复：信封整形纯函数（shared 类型+纯函数叶文件，零 app-settings
// 连通——type-only import 图仅 editor/diagnostics-contract/write-export 三叶）。
import { DESKTOP_COMMANDS as GUI_DESKTOP_COMMANDS, describeDataComplianceUnreachable, shapeDataComplianceStatus, type BalanceSnapshot } from '../shared/ds-gui-api.js';
import type { SettingsStore } from './settings.js';
import { SECRET_MASK, type CloseBehavior } from './settings.js';
import { BUILTIN_MODEL_PROVIDER_PRESETS as MODEL_PROVIDER_PRESETS } from '../shared/model-providers.js';
import { assertRuntimeOutbound } from './outbound-policy.js';
import { createImaAuth } from './ima-auth-manager.js';
import type { SecretStore } from './secure-store.js';
import type { LogSink } from './logs.js';
import { RuntimeError, type RuntimeSupervisor } from './runtime-client.js';
// P11-W52（A0933）：下载完成登记的具名回查面（download:reveal 消费）。
import { completedDownloadPath } from './download.js';
import { saveDocumentZip } from './document-zip.js';
import type { BackupBridge } from './backup-bridge.js';
import type { McpConfigurationOwner } from './mcp-configuration.js';
import type { AnonymizerConfigurationOwner } from './anonymizer-configuration.js';
import { assertSafeSegment, candidateEditorPaths, mimeTypeFromPath, resolveInside, userFacingWorkspaceError, type WorkspaceFiles } from './files.js';
// 【批6-04（issue #18）H3 退役注记：git:* 3 通道（原经 ./git.js 承接）随业主
// 圈定砍（issue #7 评论 7046232837）于 2026-11-21 退役；改稿留痕需求走文档
// 历史形态（G6 族），不走 git。】
import type { JsonCollection } from './local-store.js';
import type { Updater } from './updater.js';
import { buildDiagnosticExport, formatDiagnosticSummaryText, textBundleFileName, type DiagnosticsHub } from './diagnostics.js';
import type { DiagnosticHealthCheck, DiagnosticProfileResult, DiagnosticSummary } from '../shared/diagnostics-contract.js';
import { deleteDocsTemplate, listDocsLibrary, saveDocsTemplate } from './template-library.js';
import { syncTrayState } from './tray-status.js';
import { createRemoteWindowCommand } from './remote-window.js';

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
  /** Shell-owned authoring collections (see local-store.ts for placement note). */
  templates: JsonCollection;
  history: JsonCollection;
  debugTraces: JsonCollection;
  /** 批6-02（issue #16）：白名单诊断包采集器（ring 闭集，见 diagnostics.ts）。 */
  diagnostics: DiagnosticsHub;
  getMainWindow(): BrowserWindow | null;
  mainWindowId?: number;
  /** P13-W37 (A1065): bound local fallback child window and its exact file URL. */
  getFallbackWindow?(): { window: BrowserWindow; url: string } | null;
  closeFallbackWindow?(): void;
  quitApplication?(): void;
  /** P13-W33 A0611：多窗口壳接线（index.ts 注入；旧单窗测试上下文不提供时对应通道具名不可用）。 */
  isShellWindow?(window: BrowserWindow): boolean;
  createWindow?(options: { from: BrowserWindow | null; caseId?: string; threadId?: string }): BrowserWindow;
  setWindowCloseAction?(window: BrowserWindow, action: CloseBehavior): void;
  /** P11-W51 A0682：renderer 未保存编辑状态上报落点（index.ts 按窗记录，关闭确认协调消费）。 */
  setWindowDirty?(window: BrowserWindow, dirty: boolean): void;
  /** P11-W52 A1077：区域截图原件（index.ts 装配 manager.cjs；缺件时通道具名拒绝）。 */
  screenCapture?: { captureRegionAndPin(): Promise<{ status: string }> };
  /** P11-W52 A1036：内嵌终端处理器集（index.ts 装配 terminal.ts；owner 校验在其内）。 */
  terminal?: TerminalIpcController;
  quickEntry?: { acknowledge(id: string): boolean; refresh(): { ok: boolean; reason?: string } };
  broadcast(channel: EventChannel, payload: unknown): void;
}

/** P11-W52：terminal.ts 处理器集窄类型面（真=registerTerminalIpc 返回值；探针可注入同形）。 */
export interface TerminalIpcController {
  sessions: Map<string, unknown>;
  disposeAll(): void;
  start(event: { sender: { id: number; isDestroyed(): boolean; once(eventName: string, listener: () => void): unknown } }, payload?: { cwd?: unknown; cols?: unknown; rows?: unknown }): Promise<{ id: string; cwd: string | null; shell: string; error?: string }>;
  write(event: { sender: { id: number } }, id: unknown, data: unknown): boolean;
  resize(event: { sender: { id: number } }, id: unknown, size?: { cols?: unknown; rows?: unknown }): boolean;
  kill(event: { sender: { id: number } }, id: unknown): boolean;
}

type Handler = (payload: unknown, event?: IpcMainInvokeEvent) => Promise<unknown> | unknown;

// ---- P11-W52（A1076 系统打印 / A0933 下载 reveal / A1036 终端 / A1077 截图）----
// 系统打印原语：本地打印模块适配版（openPrintDialog/inspectPrinters/
// classifyPrintFailure/canonicalizeLocalPath；原件留存与改动说明见该目录 SOURCE.md）。
// cjs 原件不进 tsc 编译面，按 resolvePrintingPrimitive 同款 createRequire 两级候选加载。
interface PrintDialogPrimitive {
  openPrintDialog(options: { html: string; documentTitle?: string; landscape?: boolean }, ctx: {
    window?: BrowserWindow | null;
    deviceName?: string;
    copies?: number;
    allowedFiles?: string[];
  }): Promise<{ printed: boolean; printers: number | null }>;
  classifyPrintFailure(reason: string, hasDefaultPrinter: boolean): { code: string; message: string };
  printerDiagnosticDetail(printerInfo: { count: number | null; hasDefault: boolean; defaultStatus: number | null }): string;
  canonicalizeLocalPath(candidate: string): string;
}

function resolvePrintDialogPrimitive(): PrintDialogPrimitive {
  const { createRequire } = require('node:module') as typeof import('node:module');
  const localRequire = createRequire(__filename);
  const candidates = [
    join(__dirname, 'upstream', 'window-lifecycle', 'electron', 'bridge', 'printing.cjs'),
    resolve(__dirname, '..', '..', 'src', 'main', 'upstream', 'window-lifecycle', 'electron', 'bridge', 'printing.cjs')
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return localRequire(candidate);
  }
  throw new Error(`系统打印原语缺失（printing.cjs 不在已知路径：${candidates.join(' ; ')}）`);
}

/** print:system 支持的原件类型（DOCX 等经导 PDF 主路径后再打，此处具名拒绝）。 */
const PRINTABLE_EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.html', '.htm', '.svg', '.txt']);

/** 终端/截图/打印/下载 reveal 的统一注册（施工单 ipc.ts 三处登记）。 */
function registerDesktopOutputIpc(ctx: ShellContext, put: (channel: InvokeChannel, handler: Handler) => void): void {
  // (1) 终端五动作：terminal:start/write/resize/kill（invoke）+ data/exit（事件通道
  // 由 terminal.ts sendToSender 直发）。owner 校验（第二窗口拿到 id 也不能操作）在
  // terminal.ts 内逐动作执行；参数尺寸/字节量一次校验（TERMINAL_WRITE_LIMIT_BYTES）。
  const terminal = ctx.terminal;
  put('terminal:start', async (payload, event) => {
    if (!terminal) throw new Error('terminal_unavailable');
    const input = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : {};
    if (input.cwd !== undefined && typeof input.cwd !== 'string') throw new Error('cwd must be a string');
    // cwd 限用户可见目录内：只接受绝对路径且不越出用户主目录/授权工作区根（缺省回 home）。
    if (typeof input.cwd === 'string' && input.cwd.trim() !== '') {
      const home = homedir();
      const candidate = resolve(input.cwd.trim());
      const workspaceRoot = (ctx.settings.get() as { workspaceRoot?: unknown }).workspaceRoot;
      const withinHome = candidate === home || candidate.startsWith(home + sep);
      const withinWorkspace = typeof workspaceRoot === 'string' && workspaceRoot.trim() !== ''
        && (candidate === resolve(workspaceRoot) || candidate.startsWith(resolve(workspaceRoot) + sep));
      if (!withinHome && !withinWorkspace) {
        throw new Error('terminal cwd 必须位于用户主目录或授权工作区内');
      }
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

  // (2) print:system：body {path, deviceName?, copies?}——sender 核验在 registerIpc
  // 统一面；path 经 canonicalizeLocalPath+resolveInside 限本机受控目录（授权工作区根
  // 内）；打印机探测失败返回 {ok:false,error:'printer_probe_failed',diagnostic:{code}}
  // 不伪装零打印机；诊断只整数/布尔。
  put('print:system', async (payload, event) => {
    const input = requireRecord(payload);
    const rawPath = requireString(input.path, 'path');
    const primitive = resolvePrintDialogPrimitive();
    const canonical = primitive.canonicalizeLocalPath(rawPath);
    const workspaceRoot = (ctx.settings.get() as { workspaceRoot?: unknown }).workspaceRoot;
    if (typeof workspaceRoot !== 'string' || workspaceRoot.trim() === '') throw new Error('workspace_root_unset');
    resolveInside(workspaceRoot, canonical); // 越界抛 PathGuardError（不进打印窗）
    if (!existsSync(canonical)) throw new Error('print_source_missing');
    const ext = extname(canonical).toLowerCase();
    if (!PRINTABLE_EXTENSIONS.has(ext)) {
      throw new Error(`unsupported_print_format: ${ext || '(无后缀)'} — 请先经导出 PDF 主路径生成 PDF 再打印`);
    }
    const fileHref = require('node:url').pathToFileURL(canonical).href;
    const html = ext === '.pdf'
      ? `<!doctype html><html><body style="margin:0"><embed src="${fileHref}" type="application/pdf" style="width:100%;height:100vh"></body></html>`
      : ext === '.txt'
        ? `<!doctype html><html><head><meta charset="utf-8"><pre style="white-space:pre-wrap">${readFileSync(canonical, 'utf8').replace(/[<>&]/g, (ch: string) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[ch] ?? ch)}</pre></html>`
        : `<!doctype html><html><body style="margin:0;display:flex;align-items:center;justify-content:center"><img src="${fileHref}" style="max-width:100%;max-height:100vh"></body></html>`;
    const senderWindow = event ? BrowserWindow.fromWebContents(event.sender) : null;
    try {
      const outcome = await primitive.openPrintDialog(
        { html, documentTitle: basename(canonical) },
        {
          window: senderWindow && !senderWindow.isDestroyed() ? senderWindow : null,
          ...(typeof input.deviceName === 'string' && input.deviceName.trim() !== '' ? { deviceName: input.deviceName.trim().slice(0, 200) } : {}),
          ...(Number.isInteger(input.copies) && (input.copies as number) > 0 ? { copies: Math.min(input.copies as number, 999) } : {}),
          ...(ext === '.pdf' ? { allowedFiles: [canonical] } : {})
        }
      );
      return { ok: true, printed: outcome.printed, printers: outcome.printers };
    } catch (error) {
      const err = error as Error & { code?: string };
      ctx.logs.append({ category: 'print', message: `print:system failed code=${String(err.code ?? 'unknown')}` });
      if (err.code === 'NO_PRINTER_AVAILABLE') {
        return { ok: false, error: 'NO_PRINTER_AVAILABLE', message: err.message, diagnostic: { code: 0, hasDefault: false } };
      }
      return { ok: false, error: 'printer_probe_failed', message: err.message, diagnostic: { code: 1 } };
    }
  });

  // (3) download:reveal：主进程登记唯一 ID 回查真实文件后 shell.openPath /
  // showItemInFolder 现原语；登记表没有/文件已不在=具名 not_found（不猜）。
  put('download:reveal', async (payload) => {
    const input = requireRecord(payload);
    const id = requireString(input.id, 'id');
    const path = completedDownloadPath(id);
    if (!path || !existsSync(path)) return { ok: false, error: 'download_not_found' };
    if (input.showItem === true) shell.showItemInFolder(path);
    else {
      const failure = await shell.openPath(path);
      if (failure) return { ok: false, error: 'open_failed', message: failure };
    }
    return { ok: true, path };
  });

  // (4) screenshot:request：区域截图（A1077）。sender 核验在统一面；token+sender/
  // 预算/取消/隐藏置顶窗语义在 manager.cjs 原件内；结果只回调用方（invoke 返回值），
  // 不自动入案/不发送。
  put('screenshot:request', async () => {
    if (!ctx.screenCapture) throw new Error('screen_capture_unavailable');
    return ctx.screenCapture.captureRegionAndPin();
  });
}


function changesConnectionSecrets(current: unknown, incoming: unknown, key = ''): boolean {
  if (incoming === SECRET_MASK) return false;
  if (Array.isArray(incoming)) return incoming.some(row => changesConnectionSecrets(
    Array.isArray(current) ? current.find(item => item?.id === row?.id) : undefined, row));
  if (incoming && typeof incoming === 'object') return Object.entries(incoming).some(([name, value]) => changesConnectionSecrets(
    current && typeof current === 'object' ? (current as Record<string, unknown>)[name] : undefined, value, name));
  return ['apiKey', 'runtimeToken', 'baseUrl', 'endpointFormat', 'dataDir'].includes(key) && incoming !== current;
}

/** Desktop command whitelist. Anything else is rejected loudly. */
const DESKTOP_COMMANDS = new Set<string>([...GUI_DESKTOP_COMMANDS, 'toggle-maximize', 'toggle-devtools']);

/**
 * Restored handlers. Keyed by channel so the reverse log can assert that the
 * restored set and this map never diverge.
 */
function windowZoom(window: BrowserWindow) {
  const level = window.webContents.getZoomLevel();
  return { level, percent: Math.round(100 * 1.2 ** level) };
}

/**
 * P02-W04 D011：写作区行内补全壳通道——只 proxy 当前 docs P 动作（invoke 通道转发），
 * 不在壳复制文书/补全算法。开关关闭零请求；旧 debug 通道只读既有条目，不在这里记录
 * 任何正文或补全文本。
 */
function registerWriteIpc(ctx: ShellContext, put: (channel: InvokeChannel, handler: Handler) => void): void {
  put('write:inline-completion', async (payload) => {
    const settings = ctx.settings.get() as unknown as { write?: { inlineCompletion?: { enabled?: boolean; model?: string } } };
    const inline = settings?.write?.inlineCompletion;
    if (inline?.enabled === false) {
      return { ok: true, disabled: true, completion: '', action: null, requests_made: 0 };
    }
    const input = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : {};
    const model = typeof input.model === 'string' && input.model.trim() !== ''
      ? input.model
      : (typeof inline?.model === 'string' ? inline.model : '');
    if (!model) {
      return { ok: false, code: 'model_required', message: 'No explicit model selected for inline completion.', completion: '', action: null, requests_made: 0 };
    }
    const response = await ctx.runtime.request(
      '/v1/dsh/plugin-api/api/juscite-docs/inline-completion',
      'POST',
      JSON.stringify({ ...input, model, enabled: true }),
    );
    let parsed: Record<string, unknown> = {};
    try { parsed = JSON.parse(response.body) as Record<string, unknown>; } catch { /* 默认错误体 */ }
    if (!response.ok) {
      return {
        ok: false,
        code: typeof parsed.code === 'string' ? parsed.code : 'inline_completion_failed',
        message: typeof parsed.error === 'string' ? parsed.error : typeof parsed.message === 'string' ? parsed.message : `write:inline-completion failed (HTTP ${response.status})`,
        completion: '', action: null,
      };
    }
    return parsed;
  });
}

// ---- P13-W38 A0441: DeepSeek 余额快照（仅官方端点显式刷新）----------------
// 模型余额与计费查询适配层：
// 原件留存 shell-source/src/main/upstream/billing-ref；来源登记见
// plugins/dsh-engine/PROVENANCE.md 的 P13-W38 节）。原 SQLite 快照表薄转本机
// userData JSON：按 sha256(baseUrl + apiKey).slice(0,16) 分键（Key 原文不落文件、
// 不回 renderer、不写日志）；当天首查为 baseline，同日只更新 current。
const OFFICIAL_DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
const OFFICIAL_DEEPSEEK_BALANCE_URL = `${OFFICIAL_DEEPSEEK_BASE_URL}/user/balance`;
const BALANCE_TIMEOUT_MS = 15_000;
const BALANCE_SNAPSHOT_FILE = 'balance-snapshot.json';
type StoredBalanceSnapshot = {
  currency: string;
  current: number;
  granted: number;
  topup: number;
  fetchedAt: number;
  baseline: { value: number; date: string } | null;
};

function localBalanceDate(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isBalanceRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 十进制串 → number（拒绝符号/指数/空白/空串/非有限值；缺值或畸形返回 null，不补 0）。 */
function parseBalanceDecimal(value: unknown): number | null {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseDeepSeekBalanceResponse(raw: unknown): { currency: string; current: number; granted: number; topup: number } | null {
  if (!isBalanceRecord(raw)) return null;
  if (Object.keys(raw).some((key) => key !== 'is_available' && key !== 'balances')) return null;
  if (raw.is_available !== true || !Array.isArray(raw.balances)) return null;
  const cny: Record<string, unknown>[] = [];
  for (const entry of raw.balances) {
    if (!isBalanceRecord(entry)) return null;
    if (Object.keys(entry).some((key) => !['currency', 'total_balance', 'granted', 'topup'].includes(key))) return null;
    if (typeof entry.currency !== 'string' || !entry.currency.trim()) return null;
    if (entry.currency === 'CNY') cny.push(entry);
  }
  if (cny.length !== 1) return null;
  const row = cny[0]!;
  const current = parseBalanceDecimal(row.total_balance);
  const granted = parseBalanceDecimal(row.granted);
  const topup = parseBalanceDecimal(row.topup);
  if (current === null || granted === null || topup === null) return null;
  return { currency: 'CNY', current, granted, topup };
}

function readBalanceSnapshotMap(path: string): Record<string, StoredBalanceSnapshot> {
  if (!existsSync(path)) return {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!isBalanceRecord(parsed)) return {};
    const out: Record<string, StoredBalanceSnapshot> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!isBalanceRecord(value)) continue;
      const baseline = value.baseline;
      const baselineValid = baseline === null || (isBalanceRecord(baseline)
        && typeof baseline.value === 'number' && Number.isFinite(baseline.value) && typeof baseline.date === 'string');
      if (typeof value.currency !== 'string' || typeof value.current !== 'number'
        || typeof value.granted !== 'number' || typeof value.topup !== 'number'
        || typeof value.fetchedAt !== 'number' || !baselineValid) continue;
      out[key] = {
        currency: value.currency,
        current: value.current,
        granted: value.granted,
        topup: value.topup,
        fetchedAt: value.fetchedAt,
        baseline: baselineValid && baseline !== null
          ? { value: (baseline as { value: number }).value, date: (baseline as { date: string }).date }
          : null
      };
    }
    return out;
  } catch {
    return {};
  }
}

function roundBalanceDelta(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function shapeBalanceSnapshot(snapshot: StoredBalanceSnapshot, today: string): BalanceSnapshot {
  const baseline = snapshot.baseline;
  const deltaToday = baseline && baseline.date === today
    ? roundBalanceDelta(snapshot.current - baseline.value)
    : null;
  return {
    ok: true,
    currency: snapshot.currency,
    current: snapshot.current,
    granted: snapshot.granted,
    topup: snapshot.topup,
    fetchedAt: snapshot.fetchedAt,
    baseline,
    deltaToday
  };
}

export function buildHandlers(ctx: ShellContext): Map<InvokeChannel, Handler> {
  const handlers = new Map<InvokeChannel, Handler>();
  const put = (channel: InvokeChannel, handler: Handler): void => {
    handlers.set(channel, handler);
  };

  // P11-W52：终端五动作/print:system/download:reveal/screenshot:request（见函数注）。
  registerDesktopOutputIpc(ctx, put);

  // ---- P11-W51（A0574/A0575/A0576/A0924）：授权入口统一 ---------------------
  // 工作区目录准入校验（tooBroadDir / warnTooBroad）：
  // setWorkspaceFromHint(240-274) 等价小函数；纯决策面在 shared/local-path-hint.ts
  // （decideWorkspaceRootAdmission/isTooBroadDir，原件留存在 upstream/path-hint/）。
  // 判定在主进程做不在渲染层做：渲染层是模型正文能到达的地方，渲染层传来的
  // confirmed=true 字段一律不跳过 OS 确认框。
  const admissionOps = {
    realpath: (p: string): string => realpathSync(p),
    resolve: (p: string): string => resolve(p),
    dirname: (p: string): string => dirname(p),
    home: (): string => homedir(),
  } satisfies Parameters<typeof decideWorkspaceRootAdmission>[1];

  /** OS 级警告框（范围闸/解析失败拒绝时说明实际访问范围；保旧设置）。 */
  const warnWorkspaceRoot = async (win: BrowserWindow | null, title: string, message: string, detail: string): Promise<void> => {
    try {
      const options = { type: 'warning' as const, buttons: ['知道了'], title, message, detail, noLink: true };
      if (win && !win.isDestroyed()) await dialog.showMessageBox(win, options);
      else await dialog.showMessageBox(options);
    } catch (error) {
      // 框失败不吞拒绝决定：拒绝已定，只记具名诊断。
      ctx.logs.append({ category: 'workspace', message: `workspace root warning dialog failed: ${error instanceof Error ? error.message : String(error)}` });
    }
  };

  /** 线程忙碌事实（A0576）：权威在 runtime server 内存；经既有 proxy 面读
   * GET /v1/threads/:id 的 {busy,running,queued}（http-server 同包追加字段）。
   * 页面值不作数；读不到=unknown（fail-closed：改授权是危险动作，宁可不改）。 */
  const threadBusyFact = async (threadId: string): Promise<{ state: 'busy' | 'idle' | 'unknown'; running: number; queued: number }> => {
    try {
      const response = await ctx.runtime.request(`/v1/threads/${encodeURIComponent(threadId)}`, 'GET');
      if (!response.ok) return { state: 'unknown', running: 0, queued: 0 };
      const parsed = JSON.parse(response.body) as { busy?: unknown; running?: unknown; queued?: unknown };
      if (typeof parsed.busy !== 'boolean') return { state: 'unknown', running: 0, queued: 0 };
      return {
        state: parsed.busy ? 'busy' : 'idle',
        running: typeof parsed.running === 'number' ? parsed.running : 0,
        queued: typeof parsed.queued === 'number' ? parsed.queued : 0,
      };
    } catch {
      return { state: 'unknown', running: 0, queued: 0 };
    }
  };

  type AdmitVia = 'picker' | 'settings' | 'hint';
  /**
   * 授权入口统一（三步）：realpath 解析 → isTooBroadDir 范围闸 → OS 确认框
   * （仅非 picker 来源；picker 本身已显式选目录，只过闸不二次弹框）。
   * 拒绝/取消一律保旧设置；忙（threadId 运行中/忙碌事实未知）拒改并提示先停止。
   */
  const admitWorkspaceRoot = async (
    rawPath: unknown,
    win: BrowserWindow | null,
    opts: { via: AdmitVia; threadId?: string }
  ): Promise<{ admitted: boolean; path?: string; reason?: string }> => {
    const decision = decideWorkspaceRootAdmission(rawPath, admissionOps);
    if (!decision.ok) {
      const detail = decision.reason === 'path_required'
        ? '未提供可解析的目录路径，已保留原设置。'
        : decision.reason === 'path_unresolvable'
          ? `主进程 realpath 无法解析该路径（不存在或不可达），已保留原设置。\n${String(rawPath).slice(0, 400)}`
          : '整个磁盘、文件系统根或整个用户主目录不能设为授权根。\n'
            + 'AI 能读写的就是这个根 —— 选到这一级等于把这台电脑上的所有文件都交出去。\n'
            + '请选一个具体的文件夹，比如「文档/合同」。';
      if (decision.reason !== 'path_required') {
        await warnWorkspaceRoot(win, decision.reason === 'too_broad' ? '这个文件夹范围太大' : '无法解析的路径',
          decision.reason === 'too_broad' ? '磁盘根或用户主目录不能设为本地授权根。' : '该路径无法解析，已保留原设置。', detail);
      }
      ctx.logs.append({ category: 'workspace', message: `admitWorkspaceRoot refused: reason=${decision.reason} via=${opts.via}` });
      return { admitted: false, reason: decision.reason };
    }
    if (opts.threadId) {
      const busy = await threadBusyFact(opts.threadId);
      if (busy.state !== 'idle') {
        // 忙（或忙碌事实未知）拒改：运行中改授权会让一轮里的本机调用落在换过的根上。
        ctx.logs.append({ category: 'workspace', message: `admitWorkspaceRoot refused: reason=turn_in_progress thread=${opts.threadId} state=${busy.state}` });
        await warnWorkspaceRoot(win, '本轮对话进行中', '该会话正在运行中，授权范围变更已拒绝。',
          `先停止当前回复再改授权范围（busy 事实来自运行核：running=${busy.running} queued=${busy.queued}）。`);
        return { admitted: false, reason: busy.state === 'busy' ? 'turn_in_progress' : 'thread_busy_unknown' };
      }
    }
    if (opts.via !== 'picker') {
      // 非 picker 来源：OS 级确认框显示解析后的最终目录与受影响范围，确认才生效。
      const previous = (ctx.settings.get() as { workspaceRoot?: unknown }).workspaceRoot;
      const confirmOptions = {
        type: 'question' as const,
        buttons: ['设为授权根', '取消'],
        defaultId: 1,
        cancelId: 1,
        title: '把这个文件夹设为授权根？',
        message: '把这个文件夹设为授权根？',
        // 摆的是 realpath 解析之后的最终目录，不是用户/页面打的那串字。
        detail: decision.path
          + '\n\n· AI 可以直接读写这个根里的文件\n'
          + '· 它能碰到的就是这一个根\n'
          + (previous && typeof previous === 'string' && previous ? `· 原来的「${previous}」当场失效\n` : ''),
        noLink: true,
      };
      const confirm = win && !win.isDestroyed()
        ? await dialog.showMessageBox(win, confirmOptions)
        : await dialog.showMessageBox(confirmOptions);
      if (confirm.response !== 0) {
        ctx.logs.append({ category: 'workspace', message: `admitWorkspaceRoot declined: via=${opts.via}` });
        return { admitted: false, reason: 'declined' };
      }
    }
    return { admitted: true, path: decision.path };
  };

  let ima: ReturnType<typeof createImaAuth> | undefined
  for(const channel of ['ima:auth-status','ima:auth-login','ima:auth-relogin','ima:auth-logout',
    'ima:get-config','ima:get-mcp-config','ima:auth-refresh'] as const) {
    put(channel, () => (ima ??= createImaAuth(ctx))(channel))
  }
  // M19 is the sole audit owner. An unavailable ledger must remain visible in
  // the result, without preventing an offline user from repairing configuration.
  const recordNative = async (kind: string, subject: string) => {
    try {
      const result = await ctx.runtime.request('/v1/juscite.audit.ledger/entries', 'POST', JSON.stringify({ kind, subject }));
      return result.ok ? { recorded: true } : { recorded: false, code: 'native_audit_unavailable' };
    } catch { return { recorded: false, code: 'native_audit_unavailable' }; }
  };
  let lastClearedAt: string | undefined;
  put('app:cache:state', async () => {
    if (!ctx.httpCache) throw new Error('http_cache_unavailable');
    return { bytes: await ctx.httpCache.getCacheSize(), scope: 'electron-http-cache', lastClearedAt };
  });
  put('app:cache:clear', async () => {
    if (!ctx.httpCache) throw new Error('http_cache_unavailable');
    const bytesBefore = await ctx.httpCache.getCacheSize();
    await ctx.httpCache.clearCache();
    lastClearedAt = new Date().toISOString();
    return { bytesBefore, bytesAfter: await ctx.httpCache.getCacheSize(), clearedAt: lastClearedAt,
      audit: await recordNative('shell.http-cache.cleared', 'electron-http-cache') };
  });
  put('app:bundled-notices', () => {
    if (!ctx.noticesPath) throw new Error('bundled_notices_unavailable');
    return { text: readFileSync(ctx.noticesPath, 'utf8'), source: 'bundled-third-party-notices' };
  });
  put('app:audit-action', async payload => {
    if (payload !== 'credential-reveal') throw new Error('sensitive_action_invalid');
    const permission = await ctx.runtime.checkAccess(true);
    if (!permission.ok) throw new Error(permission.error || 'access_step_up_required');
    return recordNative('shell.credential-reveal.requested', 'settings');
  });

  // ---- settings ----------------------------------------------------------
  const settingsSnapshot = async () => {
    const configured = ctx.runtime.protectionConfigured();
    const permission = configured ? await ctx.runtime.checkAccess(true) : { ok: true };
    const value = ctx.settings.rendererSnapshot(permission.ok);
    if (!permission.ok) {
      const configuredToken = Boolean(value.agents.juscite.runtimeToken);
      value.agents.juscite.runtimeToken = SECRET_MASK;
      value.credentialStatus['agents.juscite.runtimeToken'] = { configured: configuredToken, redacted: true };
    }
    return { ...value, accessProtectionConfigured: configured };
  };
  put('settings:get', async () => {
    const value = await settingsSnapshot();
    const hasAgents = Boolean(value && typeof value === 'object' && (value as { agents?: unknown }).agents);
    const runtimeRow = hasAgents ? (value as unknown as { agents: { juscite?: Record<string, unknown> } }).agents.juscite : undefined;
    ctx.logs.append({
      category: 'settings',
      message:
        `get -> hasAgents=${hasAgents} hasRuntimeRow=${Boolean(runtimeRow)} ` +
        `port=${String(runtimeRow?.['port'])} dataDir=${String(runtimeRow?.['dataDir']).slice(0, 40)} insecure=${String(runtimeRow?.['insecure'])}`
    });
    return value;
  });
  put('settings:set', async (payload) => {
    const partial = structuredClone((payload ?? {}) as Record<string, unknown>);
    delete partial.accessProtectionConfigured;
    delete partial.nativeAudit;
    const permission = await ctx.runtime.checkAccess(changesConnectionSecrets(ctx.settings.get(), partial));
    if (!permission.ok) throw new Error(permission.error || 'access_login_required');
    const runtime = (partial.agents as { juscite?: Record<string, unknown> } | undefined)?.juscite;
    if (runtime?.runtimeToken === SECRET_MASK) delete runtime.runtimeToken;
    // P11-W51（A0574）：通用 settings 写 workspaceRoot 不能绕过确认——非空且
    // 变化的 root 走 admitWorkspaceRoot（OS 级确认框，渲染层 confirmed 字段不
    // 跳过）；拒绝/取消保旧设置（丢弃本次的 workspaceRoot 键，其余键原行为），
    // 非 root 设置不受影响。清空 root（''）是收窄方向，不走确认闸。
    if (typeof partial.workspaceRoot === 'string' && partial.workspaceRoot.trim()) {
      const current = (ctx.settings.get() as { workspaceRoot?: unknown }).workspaceRoot;
      const differs = typeof current !== 'string' || resolve(partial.workspaceRoot) !== resolve(current);
      if (differs) {
        const admission = await admitWorkspaceRoot(partial.workspaceRoot, ctx.getMainWindow(), { via: 'settings' });
        if (admission.admitted) partial.workspaceRoot = admission.path;
        else delete partial.workspaceRoot;
      }
    }
    ctx.settings.patch(partial);
    const quickEntry = Object.hasOwn(partial, 'keyboardShortcuts') ? ctx.quickEntry?.refresh() : undefined;
    return { ...await settingsSnapshot(), ...(quickEntry ? { quickEntry } : {}), nativeAudit: await recordNative('shell.settings.changed', 'settings') };
  });
  // P13-W38 A0441：余额读/刷新（settings 组就近实现）。仅当前配置为官方
  // https://api.deepseek.com 且显式 refresh 时发 GET /user/balance；自定义代理
  // 端点直接 non_official_endpoint，绝不把其 Key 发官方。失败不写快照不补 0。
  const readBalanceSnapshot = async (force: boolean): Promise<BalanceSnapshot> => {
    const settings = ctx.settings.get() as unknown as {
      agents?: { juscite?: { baseUrl?: unknown; apiKey?: unknown } };
    };
    const rawBaseUrl = typeof settings?.agents?.juscite?.baseUrl === 'string' ? settings.agents.juscite.baseUrl.trim() : '';
    const apiKey = typeof settings?.agents?.juscite?.apiKey === 'string' ? settings.agents.juscite.apiKey.trim() : '';
    const baseUrl = rawBaseUrl.replace(/\/+$/, '');
    if (baseUrl !== OFFICIAL_DEEPSEEK_BASE_URL) return { ok: false, code: 'non_official_endpoint' };
    if (!apiKey) return { ok: false, code: 'missing_api_key' };
    const today = localBalanceDate();
    const snapshotPath = join(app.getPath('userData'), BALANCE_SNAPSHOT_FILE);
    const identity = createHash('sha256').update(baseUrl + apiKey).digest('hex').slice(0, 16);
    const stored = readBalanceSnapshotMap(snapshotPath);
    const existing = stored[identity];
    if (!force) {
      if (!existing) return { ok: false, code: 'no_snapshot' };
      return shapeBalanceSnapshot(existing, today);
    }
    if (typeof ctx.runtime.protectionConfigured === 'function' && ctx.runtime.protectionConfigured()) {
      try {
        const permission = await ctx.runtime.checkAccess(true);
        if (!permission.ok) return { ok: false, code: permission.error || 'access_denied' };
      } catch {
        return { ok: false, code: 'access_denied' };
      }
    }
    try {
      await assertRuntimeOutbound(ctx.runtime, OFFICIAL_DEEPSEEK_BALANCE_URL);
    } catch {
      return { ok: false, code: 'outbound_blocked' };
    }
    let response: Response;
    try {
      response = await fetch(OFFICIAL_DEEPSEEK_BALANCE_URL, {
        method: 'GET',
        headers: { Accept: 'application/json', Authorization: `Bearer ${apiKey}`, 'Cache-Control': 'no-cache' },
        redirect: 'manual',
        signal: AbortSignal.timeout(BALANCE_TIMEOUT_MS)
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      return { ok: false, code: name === 'TimeoutError' || name === 'AbortError' ? 'balance_timeout' : 'balance_fetch_failed' };
    }
    if (response.status >= 300 && response.status < 400) return { ok: false, code: 'balance_redirect_refused' };
    if (!response.ok) return { ok: false, code: 'balance_http_error' };
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return { ok: false, code: 'balance_parse_failed' };
    }
    const parsed = parseDeepSeekBalanceResponse(payload);
    if (!parsed) return { ok: false, code: 'balance_parse_failed' };
    const baseline = existing && existing.baseline && existing.baseline.date === today
      ? existing.baseline
      : { value: parsed.current, date: today };
    const snapshot: StoredBalanceSnapshot = {
      currency: parsed.currency,
      current: parsed.current,
      granted: parsed.granted,
      topup: parsed.topup,
      fetchedAt: Date.now(),
      baseline
    };
    try {
      stored[identity] = snapshot;
      writeFileSync(snapshotPath, JSON.stringify(stored, null, 2));
    } catch {
      return { ok: false, code: 'balance_snapshot_write_failed' };
    }
    return shapeBalanceSnapshot(snapshot, today);
  };
  put('balance:get', () => readBalanceSnapshot(false));
  put('balance:refresh', () => readBalanceSnapshot(true));
  put('deepseek:config:read', async () => {
    if (!ctx.mcpConfiguration) throw new Error('mcp_configuration_owner_unavailable');
    return ctx.mcpConfiguration.get((await ctx.runtime.checkAccess(true)).ok);
  });
  put('anonymizer:configuration:get', () => {
    if (!ctx.anonymizerConfiguration) throw new Error('anonymizer_configuration_owner_unavailable');
    return ctx.anonymizerConfiguration.get();
  });
  put('anonymizer:configuration:set', async payload => {
    if (!ctx.anonymizerConfiguration) throw new Error('anonymizer_configuration_owner_unavailable');
    const permission = await ctx.runtime.checkAccess(true);
    if (!permission.ok) throw new Error(permission.error || 'access_step_up_required');
    return { ...ctx.anonymizerConfiguration.set(payload), nativeAudit: await recordNative('shell.anonymizer-configuration.changed', 'anonymizer') };
  });
  put('anonymizer:configuration:pick-directory', async payload => {
    const result = await dialog.showOpenDialog(ctx.getMainWindow()!, {
      title: '选择已有的本机脱敏包',
      ...(typeof payload === 'string' && payload ? { defaultPath: payload } : {}),
      properties: ['openDirectory']
    });
    return result.canceled || !result.filePaths.length ? { canceled: true, path: null } : { canceled: false, path: result.filePaths[0]! };
  });
  // P13-W45（U0026）：技能/工作流包本机导入的原生选件——仅回传本机路径（目录
  // 或 zip），不做安装业务；安装仍走现 P 安装路由。
  put('skills:pick-install-source', async () => {
    const result = await dialog.showOpenDialog(ctx.getMainWindow()!, {
      title: '选择技能目录或 ZIP',
      properties: ['openFile', 'openDirectory'],
      filters: [{ name: '技能包', extensions: ['zip'] }]
    });
    return result.canceled || !result.filePaths.length ? { canceled: true, path: null } : { canceled: false, path: result.filePaths[0]! };
  });
  put('mcp:install-optional-package', async payload => {
    const result = await installFlint(ctx, payload);
    if (result.ok) await recordNative('shell.mcp-configuration.changed', 'flint-chart');
    return result;
  });
  put('deepseek:config:write', async payload => {
    if (!ctx.mcpConfiguration) throw new Error('mcp_configuration_owner_unavailable');
    const permission = await ctx.runtime.checkAccess(true);
    if (!permission.ok) throw new Error(permission.error || 'access_step_up_required');
    if (payload && typeof payload === 'object' && 'preset' in payload && payload.preset === 'cua-driver' &&
        'enabled' in payload && typeof payload.enabled === 'boolean') {
      ctx.mcpConfiguration.setComputerUse(payload.enabled);
      if (!payload.enabled) {
        const stopped = await ctx.runtime.request('/v1/runtime/mcp/refresh', 'POST', JSON.stringify({ action: 'stop-disabled', serverId: 'cua-driver' }));
        if (!stopped.ok || JSON.parse(stopped.body).stopped !== 'cua-driver') throw new Error('已保存停用配置，但未能确认当前连接停止。请立即取消当前任务并退出应用。');
      }
    } else {
      const content = requireString(payload, 'content');
      let parsed: unknown;
      try { parsed = JSON.parse(content); } catch { parsed = undefined; }
      const servers = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as { servers?: unknown }).servers : undefined;
      if (servers && typeof servers === 'object' && !Array.isArray(servers)) {
        const flintServer = (servers as Record<string, unknown>)['flint-chart'];
        if (flintServer !== undefined && !matchesFlint(flintServer, ctx.flint)) throw new Error('mcp_install_refused');
      }
      ctx.mcpConfiguration.set(content);
    }
    return { ok: true, path: ctx.mcpConfiguration.path, nativeAudit: await recordNative('shell.mcp-configuration.changed', 'mcp') };
  });
  put('deepseek:config:open-dir', async () => {
    if (!ctx.mcpConfiguration) throw new Error('mcp_configuration_owner_unavailable');
    const path = dirname(ctx.mcpConfiguration.path); mkdirSync(path, { recursive: true });
    const message = await shell.openPath(path);
    return message ? { ok: false, message } : { ok: true };
  });

  put('native-window:command', createRemoteWindowCommand(() => ctx.getMainWindow(), async operation => {
    if (operation) return ctx.runtime.requestSourceClaimSettings(operation);
    const result = await ctx.runtime.request('/v1/dsh/plugin-api/api/juscite-legal/source-settings', 'GET');
    if (!result.ok) throw new Error('remote_window_claim_settings_failed');
    return JSON.parse(result.body);
  }));

  // ---- runtime plumbing --------------------------------------------------
  put('runtime:request', async (payload) => {
    const p = (payload ?? {}) as { path?: unknown; method?: unknown; body?: unknown };
    if (typeof p.path !== 'string' || !p.path.startsWith('/')) {
      throw new Error('runtime:request requires an absolute runtime path');
    }
    const method = typeof p.method === 'string' && p.method ? p.method.toUpperCase() : 'GET';
    const body = typeof p.body === 'string' ? p.body : undefined;
    const startedAt = Date.now();
    try {
      const offline = await ctx.maintenance?.offlineRequest(p.path, method, body);
      if (offline) return offline;
      const result = await ctx.runtime.request(p.path, method, body);
      ctx.logs.append({
        category: 'req',
        message: `${method} ${p.path} -> ${result.status} ok=${result.ok} ${Date.now() - startedAt}ms len=${result.body.length}`
      });
      return result;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      ctx.logs.append({
        category: 'req',
        message: `${method} ${p.path} -> THREW after ${Date.now() - startedAt}ms: ${reason}`
      });
      // 批6-02（issue #16）：主进程侧故障进诊断 ring（白名单字段；批9-02
      // issue #92 起 record 不收原始报错文本——summary 由固定模板生成）。
      const threadTurn = method === 'POST' && /^\/v1\/threads\/[^/?#]+\/turns(?:[?#]|$)/.test(p.path);
      const code = error instanceof RuntimeError && error.code === 'runtime_offline' ? 'runtime_offline' : 'runtime_request_failed';
      ctx.diagnostics.record({ feature: 'runtime', step: threadTurn ? 'post-thread-turn' : 'runtime-request', code });
      throw error;
    }
  });
  // #165 S1：默认健康优先（健康进程点击重连不杀进程、只重新订阅）；
  // {forceRestart:true}=显式「设置已变更需重启拿新 env」路径（模型切换，S2
  // 换 Pi 设置权威快照后退役）。回执 {ready, port, generation}。
  put('runtime:reconnect', (payload) => {
    const p = (payload ?? {}) as { forceRestart?: unknown };
    return ctx.runtime.reconnect({ forceRestart: p.forceRestart === true });
  });
  put('maintenance:state', () => ctx.maintenance?.state() ?? { busy: false, blocked: false, phase: 'unavailable', code: '' });
  put('backup:action', async payload => {
    if (!ctx.maintenance) throw new Error('backup_owner_unavailable');
    try { return { ok: true, result: await ctx.maintenance.action(requireRecord(payload)) }; }
    catch (error) {
      const value = error as { code?: string; details?: unknown };
      return { ok: false, code: value.code || 'backup_operation_failed', details: value.details };
    }
  });

  // ---- M21 全局离线开关（#97，2026-11-24）--------------------------------
  // 跑路版 A26 交互正本（airplane:get/set IPC；FULL-PORT-LEGACY.md A26 行）：
  // 两通道都是薄代理，指向 runtime M21 出站闸既有 state 路由（零新路由）。
  // 持久真源 = runtime 模块库 <dataDir>/modules/juscite.airplane.gate.db
  // （airplane-gate.ts 头注 R3 零双写边界）——壳侧禁第二份持久化（DSH 半成品
  // 的 localStorage 路线不重蹈，票面对照列①）。返回 RuntimeRequestResult 裸面
  // （body 原文不解析，runtime:request 同一纪律），开关 on→runtime 全出站
  // 具名拒绝（policy_blocked），off→恢复。
  put('airplane:get', () => ctx.runtime.request('/v1/juscite.airplane.gate/state', 'GET'));
  put('airplane:set', async (payload) => {
    const p = (payload ?? {}) as { enabled?: unknown; reason?: unknown };
    if (typeof p.enabled !== 'boolean') throw new Error('airplane:set requires boolean enabled');
    const body =
      typeof p.reason === 'string' && p.reason.trim()
        ? { enabled: p.enabled, reason: p.reason }
        : { enabled: p.enabled };
    return ctx.runtime.request('/v1/juscite.airplane.gate/state', 'POST', JSON.stringify(body));
  });
  put('runtime:sse:start', async (payload) => {
    const p = (payload ?? {}) as { threadId?: unknown; sinceSeq?: unknown; streamId?: unknown };
    if (typeof p.threadId !== 'string' || !p.threadId) throw new Error('runtime:sse:start requires threadId');
    const streamId = typeof p.streamId === 'string' && p.streamId ? p.streamId : p.threadId;
    const sinceSeq = typeof p.sinceSeq === 'number' ? p.sinceSeq : undefined;
    await ctx.runtime.startSse(streamId, p.threadId, sinceSeq, {
      onEvent: (frame) => {
        let parsed: unknown = frame.data;
        try {
          parsed = JSON.parse(frame.data);
        } catch {
          parsed = frame.data;
        }
        ctx.broadcast('runtime:sse-event', { streamId, id: frame.id, event: frame.event, data: parsed });
      },
      onEnd: () => ctx.broadcast('runtime:sse-end', { streamId }),
      onError: (error) => ctx.broadcast('runtime:sse-error', { streamId, code: error.code, message: error.message })
    });
    return { streamId, started: true };
  });
  put('runtime:sse:stop', (payload) => ({ stopped: typeof payload === 'string' ? ctx.runtime.stopSse(payload) : false }));

  // ---- app / logs --------------------------------------------------------
  put('app:version', () => app.getVersion());
  put('log:error', (payload) => {
    const p = (payload ?? {}) as { category?: unknown; message?: unknown; detail?: unknown };
    const category = typeof p.category === 'string' ? p.category : 'renderer';
    const message = typeof p.message === 'string' ? p.message : '(no message)';
    ctx.logs.append({
      category,
      message,
      detail: p.detail
    });
    // 批6-02（issue #16）：renderer 报错进诊断 ring（detail 永不进包——白名单
    // 闭集；批9-02 issue #92 起 message 不入 ring，summary 由固定模板生成）。
    ctx.diagnostics.record({ feature: p.category ?? 'renderer', step: 'renderer-error', code: 'unknown' });
    return { ok: true };
  });
  put('log:get-path', () => ctx.logs.getPath());
  put('log:open-dir', async () => {
    await ctx.logs.openDir();
    return { ok: true };
  });

  // ---- workspace + files -------------------------------------------------
  // PIT #54 (RV-07): the whole family speaks the shared workspace-file.ts
  // contract (shape source of truth; its receipt/envelope types are NOT
  // imported here — handlers return structural literals and probe-54
  // machine-checks field parity against the shared type file).
  // Before this fix every handler returned bare values (DirEntry[] with
  // name/kind/size, `{content}`, `{path,bytes}`, `{from,to}`, `{watchId,path}`)
  // while the renderer reads the ok-envelopes ({ok,root,entries[path/type/ext]},
  // {ok,path,content,size,truncated}, ...), ignored `payload.workspaceRoot`
  // (the write face targets its own root), and the watch receipt carried no
  // watchId envelope — file tree / read / save / rename / watch all stalled
  // with files already on disk. Error discipline: family handlers catch and
  // return `{ok:false, message}` (the contract's failure branch) instead of
  // throwing; the path guard still rejects escapes inside.
  put('local-calendar:list', async () => listLocalCalendars());
  put('local-calendar:read-window', async (payload) => {
    const input = (payload && typeof payload === 'object' ? payload : {}) as { calendarId?: unknown; from?: unknown; to?: unknown };
    if (typeof input.from !== 'string' || typeof input.to !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input.from) || !/^\d{4}-\d{2}-\d{2}$/.test(input.to)) {
      throw new Error('local_calendar_invalid_window');
    }
    return readLocalCalendarWindow({
      ...(typeof input.calendarId === 'string' && input.calendarId ? { calendarId: input.calendarId } : {}),
      from: input.from,
      to: input.to,
    });
  });

  put('workspace:pick-directory', async (payload) => {
    const win = ctx.getMainWindow();
    // renderer 只能从存活窗口发 IPC，getMainWindow 的 null 分支在此不可达（基线类型收窄）。
    // payload 兼容两形：string=defaultPath；{defaultPath?, threadId?}=带线程上下文
    //（threadId 携带时 admit 先做忙碌联动，运行中拒改并提示先停止）。
    const opts = (typeof payload === 'object' && payload !== null ? payload : {}) as { defaultPath?: unknown; threadId?: unknown };
    const defaultPath = typeof payload === 'string' ? payload : (typeof opts.defaultPath === 'string' ? opts.defaultPath : '');
    const threadId = typeof opts.threadId === 'string' && opts.threadId ? opts.threadId : undefined;
    const result = await dialog.showOpenDialog(win!, {
      title: '选择工作区目录',
      ...(defaultPath ? { defaultPath } : {}),
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || result.filePaths.length === 0) return { canceled: true, path: null };
    const chosen = result.filePaths[0]!;
    // P11-W51（A0574/A0575）：原生 picker 本身已显式选目录——选中结果只过
    // realpath+范围闸（盘根/UNC share 根/home 拒绝并 OS 警告说明实际范围），
    // 不再二次弹确认框；拒绝保旧设置。
    const admission = await admitWorkspaceRoot(chosen, win, { via: 'picker', ...(threadId ? { threadId } : {}) });
    if (!admission.admitted) {
      return { canceled: false, path: null, reason: admission.reason ?? 'workspace_root_rejected' };
    }
    ctx.settings.patch({ workspaceRoot: admission.path! });
    return { canceled: false, path: admission.path };
  });

  // P11-W51（A0574/A0924）：页面/模型建议路径的主进程授权入口——只做
  // realpath+范围闸+OS 级确认，确认才写 workspaceRoot（渲染层 confirmed 字段
  // 一律不跳过该框）；拒绝/取消保旧设置。threadId 携带时先做忙碌联动
  // （A0576：运行中拒改并提示先停止，忙碌事实来自运行核，页面值不作数）。
  put('workspace:hint-root', async (payload) => {
    // #202：payload 兼容两形——preload hintRoot 发裸字符串（4096 截断后），
    // 对象形 {path?, threadId?} 为另一调用面；此前对裸字符串取 p.path 恒
    // undefined → decideWorkspaceRootAdmission(undefined) 恒 path_required，
    // 「手动选择根」的 OS 确认流成死路（对照上 931-933 pick-directory 同款兼容）。
    const opts = (typeof payload === 'object' && payload !== null ? payload : {}) as { path?: unknown; threadId?: unknown };
    const rawPath = typeof payload === 'string' ? payload : opts.path;
    const win = ctx.getMainWindow();
    const admission = await admitWorkspaceRoot(rawPath, win, {
      via: 'hint',
      ...(typeof opts.threadId === 'string' && opts.threadId ? { threadId: opts.threadId } : {})
    });
    if (!admission.admitted) return { admitted: false, reason: admission.reason ?? 'workspace_root_rejected' };
    ctx.settings.patch({ workspaceRoot: admission.path! });
    return { admitted: true, path: admission.path };
  });

  // P11-W51（A0924）路径嗅探服务端半边：只对整段文本跑 detectLocalPath（不解析
  // 模型正文；调用方保证只传用户本轮输入），命中后用现 FilesService.resolvePath
  // 同款 resolveInside 做真实 containment：根内命中返回受控候选（path/kind/inside），
  // 外根/未命中返回 suggestionOnly——只提示，不读取/不上传/不切根。
  put('local-path:hint', (payload) => {
    const p = (payload ?? {}) as { text?: unknown; threadRoot?: unknown };
    const text = typeof p.text === 'string' ? p.text.slice(0, 8192) : '';
    const detected = detectLocalPath(text);
    if (!detected) return { candidates: [], suggestionOnly: false, detected: false };
    const overrideRoot = typeof p.threadRoot === 'string' && p.threadRoot.trim() ? p.threadRoot.trim() : undefined;
    let root = overrideRoot;
    if (!root) {
      const configured = (ctx.settings.get() as { workspaceRoot?: unknown }).workspaceRoot;
      root = typeof configured === 'string' && configured.trim() ? configured.trim() : undefined;
    }
    const hintOps: LocalPathProbeOps = {
      exists: (candidate) => { try { return existsSync(candidate); } catch { return false; } },
      isFile: (candidate) => { try { return statSync(candidate).isFile(); } catch { return false; } },
      isDir: (candidate) => { try { return statSync(candidate).isDirectory(); } catch { return false; } },
      dirname: (candidate) => dirname(candidate),
    };
    const resolved = resolveHint(detected.raw, hintOps);
    if (!resolved || !root) return { candidates: [], suggestionOnly: true, detected: true, rawPath: detected.raw };
    // 真实 containment：resolveInside 词法+realpath 双面（越根/跨卷逃逸具名拒绝）。
    const insideOf = (target: string): string | null => {
      try {
        const absolute = resolveInside(resolve(root!), resolve(target));
        return absolute;
      } catch {
        return null;
      }
    };
    const candidates: Array<{ path: string; kind: 'file' | 'dir'; inside: boolean }> = [];
    if (resolved.file) {
      const file = insideOf(resolved.file);
      if (file) candidates.push({ path: file, kind: 'file', inside: true });
    }
    const dir = insideOf(resolved.dir);
    if (dir) candidates.push({ path: dir, kind: 'dir', inside: true });
    if (candidates.length === 0) return { candidates: [], suggestionOnly: true, detected: true, rawPath: detected.raw };
    return { candidates, suggestionOnly: false, detected: true };
  });

  // P11-W51（A0682）：未保存编辑状态上报——按发送窗口记录（index.ts 注入），
  // 关闭确认协调只在确有未保存编辑时走 requestPending 弹一次确认。
  put('window:close-dirty', (payload, event) => {
    const dirty = payload === true;
    const host = event ? BrowserWindow.fromWebContents(event.sender) : null;
    if (!host) return { ok: false, message: 'ipc_sender_window_unavailable' };
    ctx.setWindowDirty?.(host, dirty);
    return { ok: true, dirty };
  });

  const wsOverrideRoot = (payload: unknown): string | undefined => {
    const p = (payload ?? {}) as { workspaceRoot?: unknown };
    return typeof p.workspaceRoot === 'string' && p.workspaceRoot ? p.workspaceRoot : undefined;
  };
  // #205: 失败支附带用户语言文案（files.ts userFacingWorkspaceError 映射；
  // message 开发者串原样保留进 workspace 日志与既有探针锚），UI 只取 userMessage。
  const wsFail = (error: unknown): { ok: false; message: string; userMessage?: string } => {
    const userMessage = userFacingWorkspaceError(error) ?? undefined;
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
      ...(userMessage ? { userMessage } : {})
    };
  };
  const workspaceErrorEnvelope = async (channel: InvokeChannel, run: () => unknown): Promise<unknown> => {
    try {
      return await run();
    } catch (error) {
      ctx.logs.append({ category: 'workspace', message: `${channel} failed: ${error instanceof Error ? error.message : String(error)}` });
      return wsFail(error);
    }
  };

  put('file:list-workspace-directory', (payload) => workspaceErrorEnvelope('file:list-workspace-directory', () => {
    const p = (payload ?? {}) as { path?: unknown };
    const override = wsOverrideRoot(payload);
    const relative = typeof p.path === 'string' ? p.path : '.';
    const root = ctx.files.resolvePath(relative, override);
    const entries = ctx.files.listDirectory(relative, override).map((entry) => ({
      name: entry.name,
      path: join(root, entry.name),
      type: entry.kind,
      ext: extname(entry.name).toLowerCase()
    }));
    return { ok: true, root, entries };
  }));
  put('file:resolve-workspace', (payload) => workspaceErrorEnvelope('file:resolve-workspace', () => {
    const p = (payload ?? {}) as { path?: unknown };
    return { ok: true, path: ctx.files.resolvePath(typeof p.path === 'string' ? p.path : '.', wsOverrideRoot(payload)) };
  }));
  put('file:read-workspace', (payload) => workspaceErrorEnvelope('file:read-workspace', () => {
    const p = (payload ?? {}) as { path?: unknown; line?: unknown; column?: unknown };
    const read = ctx.files.readText(requirePath(p.path), wsOverrideRoot(payload));
    return {
      ok: true,
      path: ctx.files.resolvePath(requirePath(p.path), wsOverrideRoot(payload)),
      content: read.content,
      size: read.size,
      truncated: read.truncated,
      ...(typeof p.line === 'number' ? { line: p.line } : {}),
      ...(typeof p.column === 'number' ? { column: p.column } : {})
    };
  }));
  put('file:read-workspace-binary', (payload) => workspaceErrorEnvelope('file:read-workspace-binary', () => {
    const p = (payload ?? {}) as { path?: unknown };
    const path = ctx.files.resolvePath(requirePath(p.path), wsOverrideRoot(payload));
    const binary = ctx.files.readBinary(requirePath(p.path), wsOverrideRoot(payload));
    return { ok: true, path, dataBase64: binary.base64, mimeType: mimeTypeFromPath(path), size: binary.bytes };
  }));
  put('file:read-workspace-image', (payload) => workspaceErrorEnvelope('file:read-workspace-image', () => {
    const p = (payload ?? {}) as { path?: unknown };
    const path = ctx.files.resolvePath(requirePath(p.path), wsOverrideRoot(payload));
    const image = nativeImage.createFromPath(path);
    if (image.isEmpty()) throw new Error(`not a readable image: ${path}`);
    const png = image.toPNG();
    return {
      ok: true,
      path,
      dataUrl: image.toDataURL(),
      mimeType: mimeTypeFromPath(path) || 'image/png',
      // Shared WorkspaceImageReadResult.size is byte length (renderer treats it
      // as fileSize); the previous receipt shipped the {width,height} object here.
      size: png.length
    };
  }));
  put('file:write-workspace', (payload) => workspaceErrorEnvelope('file:write-workspace', () => {
    const p = (payload ?? {}) as { path?: unknown; content?: unknown };
    if (typeof p.content !== 'string') throw new Error('file:write-workspace requires string content');
    const written = ctx.files.writeText(requirePath(p.path), p.content, wsOverrideRoot(payload));
    return { ok: true, path: written.path, savedAt: new Date().toISOString() };
  }));
  // #152 U3 产物下载：工作区内文件另存（保存对话框；内容不跨出工作区校验边界
  // ——源路径经 ctx.files.resolvePath 的根内解析，目标是用户显式选择的落盘位）。
  put('file:save-workspace-file-as', (payload) => workspaceErrorEnvelope('file:save-workspace-file-as', async () => {
    const p = (payload ?? {}) as { path?: unknown; suggestedName?: unknown };
    const sourceRelative = requirePath(p.path);
    const sourceAbs = ctx.files.resolvePath(sourceRelative, wsOverrideRoot(payload));
    if (!existsSync(sourceAbs)) throw new Error(`source file not found: ${sourceRelative}`);
    const suggested = typeof p.suggestedName === 'string' && p.suggestedName.trim()
      ? p.suggestedName.trim()
      : basename(sourceAbs);
    const win = ctx.getMainWindow();
    const result = await dialog.showSaveDialog(win!, {
      title: '另存为',
      defaultPath: suggested
    });
    if (result.canceled || !result.filePath) return { ok: false, message: 'canceled', canceled: true };
    copyFileSync(sourceAbs, result.filePath);
    return { ok: true, path: result.filePath, savedAt: new Date().toISOString() };
  }));
  put('file:create-workspace', (payload) => workspaceErrorEnvelope('file:create-workspace', () => {
    const p = (payload ?? {}) as { path?: unknown; content?: unknown };
    const written = ctx.files.writeText(
      requirePath(p.path),
      typeof p.content === 'string' ? p.content : '',
      wsOverrideRoot(payload)
    );
    return { ok: true, path: written.path, createdAt: new Date().toISOString() };
  }));
  put('file:create-workspace-directory', (payload) => workspaceErrorEnvelope('file:create-workspace-directory', () => {
    const p = (payload ?? {}) as { path?: unknown };
    const created = ctx.files.createDirectory(requirePath(p.path), wsOverrideRoot(payload));
    return { ok: true, path: created.path, createdAt: new Date().toISOString() };
  }));
  put('file:rename-workspace-entry', (payload) => workspaceErrorEnvelope('file:rename-workspace-entry', () => {
    // Caller sends {path, newName} (shared WorkspaceEntryRenamePayload): the
    // entry keeps its directory, only the basename changes. The old handler
    // required {from,to} — a shape the renderer never sends. The target is
    // computed against the RESOLVED (absolute) parent so the relative path
    // never re-bases against the process cwd.
    const p = (payload ?? {}) as { path?: unknown; newName?: unknown };
    const override = wsOverrideRoot(payload);
    const from = ctx.files.resolvePath(requirePath(p.path), override);
    const newName = assertSafeSegment(requireString(p.newName, 'newName'));
    const to = resolveInside(dirname(from), newName);
    const renamed = ctx.files.rename(from, to, override);
    return { ok: true, path: renamed.to, previousPath: renamed.from, renamedAt: new Date().toISOString() };
  }));
  put('file:delete-workspace-entry', (payload) => workspaceErrorEnvelope('file:delete-workspace-entry', async () => {
    const p = (payload ?? {}) as { path?: unknown };
    // P13-W33 K0007：WorkspaceFiles.delete 改异步进系统回收站，失败保留原件并返回带路径错误。
    const deleted = await ctx.files.delete(requirePath(p.path), wsOverrideRoot(payload));
    return { ok: true, path: deleted.path, deletedAt: new Date().toISOString() };
  }));
  // electron>=45 clipboard: image payloads surface as `image/png` ClipboardItems
  // via the async W3C-style API (sync readImage/NativeImage retired in 45);
  // dimensions come from the PNG IHDR header (bytes 16..23, big-endian).
  // P13-W54（K0322）：读取界限——发起窗口读取前后都须在前台，否则中止；
  // PNG 头/字节上限/宽×高像素上限（classifyClipboardPng 纯检查），超限具名
  // 拒绝不落盘；只在用户主动粘贴时读，不后台轮询、不收集剪贴板（K0214）。
  const CLIPBOARD_PNG_MAX_BYTES = 20 * 1024 * 1024;
  const CLIPBOARD_PNG_MAX_PIXELS = 4096 * 4096;
  const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const classifyClipboardPng = (png: Buffer): string | null => {
    if (png.length < 24) return 'clipboard_png_too_short';
    if (!png.subarray(0, 8).equals(PNG_SIGNATURE)) return 'clipboard_png_bad_header';
    if (png.length > CLIPBOARD_PNG_MAX_BYTES) return 'clipboard_png_too_large';
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    if (width === 0 || height === 0) return 'clipboard_png_bad_dimensions';
    if (width * height > CLIPBOARD_PNG_MAX_PIXELS) return 'clipboard_png_dimensions_exceeded';
    return null;
  };
  const clipboardPng = async (event?: IpcMainInvokeEvent): Promise<Buffer | null> => {
    const win = event ? BrowserWindow.fromWebContents(event.sender) : null;
    const foreground = (): boolean => !!win && !win.isDestroyed() && win.isFocused() === true;
    if (event && !foreground()) throw new Error('clipboard_window_not_foreground');
    const items = await clipboard.read();
    const item = items.find((i) => i.types.includes('image/png'));
    if (!item) return null;
    const blob = await item.getType('image/png');
    const png = Buffer.from(await blob.arrayBuffer());
    if (event && !foreground()) throw new Error('clipboard_window_not_foreground');
    const violation = classifyClipboardPng(png);
    if (violation) throw new Error(violation);
    return png;
  };
  const pngSize = (png: Buffer): { width: number; height: number } => ({
    width: png.readUInt32BE(16),
    height: png.readUInt32BE(20)
  });
  put('file:save-workspace-clipboard-image', (payload, event) => workspaceErrorEnvelope('file:save-workspace-clipboard-image', async () => {
    // Caller sends {workspaceRoot, currentFilePath, imageDirectory?} (shared
    // WorkspaceClipboardImageSavePayload); the PNG comes from the live
    // clipboard. markdownPath is the saved image relative to the current
    // file's directory for the `![](...)` insertion (the renderer resolves
    // markdown resources against the file's dir).
    const p = (payload ?? {}) as { currentFilePath?: unknown; imageDirectory?: unknown };
    const override = wsOverrideRoot(payload);
    const currentFile = ctx.files.resolvePath(requirePath(p.currentFilePath), override);
    const imageDirectory = typeof p.imageDirectory === 'string' && p.imageDirectory ? p.imageDirectory : undefined;
    const baseDir = imageDirectory !== undefined
      ? ctx.files.resolvePath(imageDirectory, override)
      : dirname(currentFile);
    const png = await clipboardPng(event);
    if (!png) throw new Error('no image on the clipboard');
    const fileName = `clipboard-${Date.now()}.png`;
    assertSafeSegment(fileName);
    mkdirSync(baseDir, { recursive: true });
    const saved = join(baseDir, fileName);
    writeFileSync(saved, png);
    const markdownPath = relative(dirname(currentFile), saved).replace(/\\/g, '/');
    return { ok: true, path: saved, markdownPath, createdAt: new Date().toISOString() };
  }));
  put('clipboard:read-image', async (_payload, event) => {
    let png: Buffer | null;
    try {
      png = await clipboardPng(event);
    } catch (error) {
      // K0322 界限违规与前台中止都走具名 ok:false 回执（不伪装成无图）。
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
    if (!png) return { ok: false, message: 'no image on the clipboard' };
    const size = pngSize(png);
    return {
      ok: true,
      name: 'clipboard-image.png',
      mimeType: 'image/png',
      dataBase64: png.toString('base64'),
      byteSize: png.length,
      width: size.width,
      height: size.height
    };
  });
  put('file:watch-workspace', (payload) => workspaceErrorEnvelope('file:watch-workspace', () => {
    const p = (payload ?? {}) as { watchId?: unknown; path?: unknown };
    const absolute = ctx.files.resolvePath(requirePath(p.path), wsOverrideRoot(payload));
    // The absolute path doubles as the watch id (re-watching replaces the old
    // watcher); the renderer remembers `watchId` from this receipt and filters
    // change events with it.
    const watchId = typeof p.watchId === 'string' && p.watchId ? p.watchId : absolute;
    const receipt = ctx.files.watch(watchId, requirePath(p.path), wsOverrideRoot(payload));
    return { ok: true, ...receipt, startedAt: new Date().toISOString() };
  }));
  put('file:unwatch-workspace', (payload) => {
    try {
      return typeof payload === 'string' ? ctx.files.unwatch(payload) : false;
    } catch (error) {
      ctx.logs.append({ category: 'workspace', message: `file:unwatch-workspace failed: ${error instanceof Error ? error.message : String(error)}` });
      return false;
    }
  });

  // ---- editors ------------------------------------------------------------
  // 【批6-04（issue #18）H3 退役：git:branches / git:switch-branch /
  // git:create-and-switch-branch 三通道已撤（通道白名单同步减行，invoke 抛
  // NotImplementedError 之外的未知通道拒绝态）——业主圈定砍，见 issue #7
  // 评论 7046232837。】
  put('editor:list', () => listEditorsResult());
  put('editor:open-path', async (payload) => {
    const p = (payload ?? {}) as { path?: unknown; line?: unknown; column?: unknown; workspaceRoot?: unknown; editorId?: unknown };
    const target = requireString(p.path, 'path');
    return openEditorInApp({
      target,
      line: typeof p.line === 'number' ? p.line : undefined,
      column: typeof p.column === 'number' ? p.column : undefined,
      workspaceRoot: typeof p.workspaceRoot === 'string' && p.workspaceRoot ? p.workspaceRoot : undefined,
      editorId: typeof p.editorId === 'string' ? p.editorId : undefined
    });
  });

  // ---- desktop primitives ------------------------------------------------
  put('shell:open-external', async (payload) => {
    const url = requireString(payload, 'url');
    // P13-W54（G046）：与主窗守卫/window-open 同一判定（仅 https+声明服务域），
    // 收紧原 K0165 的 web/mail 宽口径；不满足具名返回 EXTERNAL_URL_NOT_ALLOWED，
    // 不调用 shell.openExternal；诊断只记事件与原因，不记完整 URL。
    if (!isAllowedExternalUrl(url)) {
      ctx.logs.append({ category: 'shell', message: 'open-external rejected: EXTERNAL_URL_NOT_ALLOWED' });
      return { ok: false, message: 'EXTERNAL_URL_NOT_ALLOWED' };
    }
    await shell.openExternal(url);
    return { ok: true };
  });
  put('shell:open-path', async (payload) => {
    const target = requireString(payload, 'path');
    const failure = await shell.openPath(target);
    return failure ? { ok: false, message: failure } : { ok: true };
  });
  // P08-W02（A0423）：提醒类系统通知 click→P 资源事件——payload 带 eventId 时经
  // 现有 proxy helper 向插件 /reminders/viewed 回执该期限全部未查看投递；查看账
  // 全部在插件侧（壳不写业务账）。无 eventId 的 turn-complete 通知行为不变；测试
  // 通知路径不携带 eventId，天然不增账。
  put('notification:turn-complete', (payload) => {
    const p = (payload ?? {}) as { eventId?: unknown };
    const eventId = typeof p.eventId === 'string' && p.eventId !== '' ? p.eventId : '';
    const viewReminder = eventId === ''
      ? undefined
      : async (): Promise<void> => {
          const res = (await proxy('POST', '/v1/dsh/plugin-api/api/juscite-schedule-links/reminders/viewed')({ eventId })) as { ok?: boolean } | undefined;
          if (!res?.ok) {
            ctx.logs.append({ category: 'notifications', message: `reminders/viewed -> HTTP 请求未成功；点击回执未落账，投递保持未查看（eventId=${eventId}）` });
          }
        };
    return { shown: showTurnComplete(payload, viewReminder) };
  });
  // P08-W01 D004/D005：schedule:status / schedule:task:run 薄转发——此前
  // INVOKE_CHANNELS 已声明而主进程无 handler；只做 HTTP 转发与返回形状透传，
  // 不加业务逻辑（固定合同 9 条路由见 schedule-links 插件 scheduled-jobs.js）。
  put('schedule:status', (payload) => {
    const taskId = typeof payload === 'string' ? payload
      : typeof (payload as { id?: unknown } | null)?.id === 'string' ? (payload as { id: string }).id
        : typeof (payload as { taskId?: unknown } | null)?.taskId === 'string' ? (payload as { taskId: string }).taskId : '';
    const target = `/v1/dsh/plugin-api/api/juscite-schedule-links/scheduled-jobs/get?id=${encodeURIComponent(taskId)}`;
    return proxy('GET', target)(undefined);
  });
  put('schedule:task:run', (payload) => {
    const input = (typeof payload === 'object' && payload !== null ? payload : {}) as { taskId?: unknown; id?: unknown; expectedRevision?: unknown };
    const taskId = typeof input.taskId === 'string' ? input.taskId : typeof input.id === 'string' ? input.id : '';
    return proxy('POST', '/v1/dsh/plugin-api/api/juscite-schedule-links/scheduled-jobs/run')({
      id: taskId, expectedRevision: input.expectedRevision, clientRunId: `shell-${Date.now()}`,
    });
  });
  // P14-W64 D015：claw:task:create-from-text 活跃死调用接通——此前通道已声明
  // （channels.ts）且 preload createClawTaskFromText 已包装而主进程无 handler；
  // 补同款薄转发（data-compliance:submit 形状）：渲染端 {text,...} 只转发到
  // schedule-links 插件只读候选路由（零建单），确认建单由期限页走既有
  // /scheduled-jobs/create，壳侧不写任何调度/消息算法。
  put('claw:task:create-from-text', (payload) => proxy('POST', '/v1/dsh/plugin-api/api/juscite-schedule-links/jobs/prepare-from-text')(payload));
  // P01-W01 D012：旧占位通道接通——薄转发到 workspace 插件的 intake/document-text
  // 异步作业（POST 开作业 → 轮询 jobs → completed 后整形为旧 UI 兼容回包），解析
  // 逻辑全在插件内，壳只做转发与取消传递。渲染端传 timeoutMs 时超时 abort 并调
  // intake/cancel 真取消（AbortController 控制轮询，插件侧 fetch 随作业取消中断），
  // 不留后台任务。
  // #201：入参按 shared 合同 DocumentMaterialExtractionPayload 读 fileName（渲染端
  // /preload 均发 fileName；mimeType 为可选透传，插件 document 管线不消费），转发
  // intake/document-text 时映射回插件合同字段 name。双重形参缺陷修复：①字段名错位
  // （原读 name，渲染端发 fileName）；②requireString 参数错位（原把整个 input 容器
  // 当 value 传，requireString 收「值本身」，两行恒抛 missing or empty，docx/pdf
  // 材料导入 100% 不可用——本仓其余调用点均为 requireString(input.x, 'x') 形状）。
  put('document:material:extract', async (payload) => {
    const input = (typeof payload === 'object' && payload !== null ? payload : {}) as { fileName?: unknown; dataBase64?: unknown; timeoutMs?: unknown };
    const fileName = requireString(input.fileName, 'fileName');
    const dataBase64 = requireString(input.dataBase64, 'dataBase64');
    const timeoutMs = typeof input.timeoutMs === 'number' && input.timeoutMs > 0 && input.timeoutMs <= 180_000 ? input.timeoutMs : 100_000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('document_extract_timeout')), timeoutMs);
    const intakeRoot = '/v1/dsh/plugin-api/api/juscite-workspace/intake';
    const parseBody = (response: { ok: boolean; body: string }): Record<string, unknown> => {
      try { return JSON.parse(response.body) as Record<string, unknown>; } catch { return {}; }
    };
    let jobId = '';
    try {
      const started = await ctx.runtime.request(`${intakeRoot}/document-text`, 'POST', JSON.stringify({ name: fileName, dataBase64 }));
      const startBody = parseBody(started);
      const startJob = startBody.job as { id?: unknown } | undefined;
      if (!started.ok || startBody.ok === false || typeof startJob?.id !== 'string') {
        return { ok: false, code: 'document_extract_start_failed', message: '文档解析作业未能启动，请确认本机服务已运行' };
      }
      jobId = startJob.id;
      while (!controller.signal.aborted) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        const poll = await ctx.runtime.request(`${intakeRoot}/jobs?id=${encodeURIComponent(jobId)}`, 'GET');
        const pollBody = parseBody(poll);
        const job = pollBody.job as { status?: unknown; result?: unknown; error?: { code?: unknown; message?: unknown } } | undefined;
        if (!poll.ok || !job) {
          return { ok: false, code: 'document_extract_job_lost', message: '解析作业状态不可读取，请重试' };
        }
        if (job.status === 'completed') {
          const result = (job.result ?? {}) as { sourceText?: unknown; document?: unknown };
          const document = (result.document ?? {}) as { name?: unknown; kind?: unknown; method?: unknown; pages?: unknown; coverage?: unknown };
          return {
            ok: true,
            content: typeof result.sourceText === 'string' ? result.sourceText : '',
            source: {
              name: typeof document.name === 'string' ? document.name : fileName,
              kind: document.kind, method: document.method, pages: document.pages, coverage: document.coverage,
            },
          };
        }
        if (job.status === 'failed') {
          return { ok: false, code: typeof job.error?.code === 'string' ? job.error.code : 'document_extract_failed',
            message: typeof job.error?.message === 'string' ? job.error.message : '文档解析未完成，原文未替换' };
        }
        if (job.status === 'cancelled') {
          return { ok: false, code: 'document_extract_cancelled', message: '文档解析已取消' };
        }
      }
      // 超时/取消：真取消插件侧作业，不留后台任务
      await ctx.runtime.request(`${intakeRoot}/cancel`, 'POST', JSON.stringify({ id: jobId }));
      return { ok: false, code: 'document_extract_timeout', message: '文档解析超时已取消，未产生结果' };
    } finally {
      clearTimeout(timer);
    }
  });
  put('zoom:get', () => {
    const window = ctx.getMainWindow();
    if (!window || window.isDestroyed()) throw new Error('zoom_window_unavailable');
    return windowZoom(window);
  });
  put('quick-entry:ack', payload => {
    const id = (payload as { id?: unknown } | null)?.id;
    return typeof id === 'string' && ctx.quickEntry?.acknowledge(id) === true;
  });
  put('desktop:command', (payload, event) => {
    const command = typeof payload === 'string' ? payload : requireString(payload, 'command');
    if (!DESKTOP_COMMANDS.has(command)) {
      throw new Error(`unsupported desktop command: ${command}`);
    }
    if (command === 'quit') { app.quit(); return { ok: true }; }
    // P13-W33 A0611：命令按发送方所属 BrowserWindow 执行（B 的最小化/最大化/关闭只影响 B）。
    const senderWindow = event ? BrowserWindow.fromWebContents(event.sender) : null;
    const win = senderWindow && !senderWindow.isDestroyed() ? senderWindow : ctx.getMainWindow();
    if (!win) return { ok: false, reason: 'no window' };
    switch (command) {
      case 'minimize':
        win.minimize();
        break;
      case 'toggle-maximize':
      case 'toggleMaximize':
        win.isMaximized() ? win.unmaximize() : win.maximize();
        break;
      case 'close':
        win.close();
        break;
      case 'reload':
        win.webContents.reload();
        break;
      case 'toggle-devtools':
      case 'toggleDevTools':
        win.webContents.toggleDevTools();
        break;
      case 'zoomIn':
      case 'zoomOut':
      case 'resetZoom':
        win.webContents.setZoomLevel(command === 'resetZoom' ? 0 :
          win.webContents.getZoomLevel() + (command === 'zoomIn' ? 0.5 : -0.5));
        win.webContents.send('zoom:changed', windowZoom(win));
        break;
      case 'undo':
      case 'redo':
      case 'cut':
      case 'copy':
      case 'paste':
      case 'selectAll':
        win.webContents[command]();
        break;
      default:
        break;
    }
    return { ok: true };
  });

  // ---- P13-W33 A0611：多窗口新建与按发送窗口关闭策略 ------------------------
  put('window:new', (payload, event) => {
    const source = event ? BrowserWindow.fromWebContents(event.sender) : null;
    if (!source || source.isDestroyed()) throw new Error('window:new requires a live sender window');
    if (!ctx.createWindow) throw new Error('window:new unavailable: shell window factory not wired');
    const input = (payload ?? {}) as { caseId?: unknown; threadId?: unknown };
    const caseId = typeof input.caseId === 'string' && input.caseId ? input.caseId : undefined;
    const threadId = typeof input.threadId === 'string' && input.threadId ? input.threadId : undefined;
    const created = ctx.createWindow({
      from: source,
      ...(caseId ? { caseId } : {}),
      ...(threadId ? { threadId } : {})
    });
    return { ok: true, windowId: created.id };
  });
  put('window:setCloseAction', (payload, event) => {
    const source = event ? BrowserWindow.fromWebContents(event.sender) : null;
    if (!source || source.isDestroyed()) throw new Error('window:setCloseAction requires a live sender window');
    const input = (payload ?? {}) as { windowId?: unknown; action?: unknown };
    if (input.windowId !== undefined && input.windowId !== source.id) {
      throw new Error('window:setCloseAction windowId mismatch');
    }
    if (input.action !== 'ask' && input.action !== 'quit' && input.action !== 'minimize_to_tray') {
      throw new Error(`window:setCloseAction invalid action: ${String(input.action)}`);
    }
    if (!ctx.setWindowCloseAction) throw new Error('window:setCloseAction unavailable: shell window policy not wired');
    // 只写发送方所属窗口的策略；不写全局 settings。
    ctx.setWindowCloseAction(source, input.action);
    return { ok: true, windowId: source.id, action: input.action };
  });

  // ---- updater -----------------------------------------------------------
  put('gui:update-state', () => ctx.updater.getState());
  put('gui:update-check', () => ctx.updater.check());
  put('gui:update-download', () => ctx.updater.download());
  put('gui:update-install', () => ctx.updater.install());

  // =========================================================================
  // R1a-2: business families as verified runtime proxies (R-proxy)
  //
  // Every mapping below cites the runtime route it forwards to. A proxy is the
  // CORRECT reconstruction for a business channel: the shell must not own the
  // operation, only move the request (总纲 1). Equivalence of a proxy is bounded
  // by its runtime route - see the reverse log's verification section.
  // =========================================================================

  /** Build a handler that forwards to a fixed runtime route. */
  const proxy = (method: string, path: string | ((payload: unknown) => string)): Handler => {
    return async (payload: unknown) => {
      const target = typeof path === 'function' ? path(payload) : path;
      const body = payload === undefined ? undefined : JSON.stringify(payload);
      return ctx.runtime.request(target, method, body);
    };
  };

  put('claw:im-install:qrcode',proxy('POST','/v1/dsh/plugin-api/api/juscite-workspace/channels/install/qr'));
  put('claw:im-install:poll',proxy('POST','/v1/dsh/plugin-api/api/juscite-workspace/channels/install/poll'));
  put('claw:channel:mirror',proxy('POST','/v1/dsh/plugin-api/api/juscite-workspace/channels/mirror'));

  const oauthWaits=new Map<string,Promise<McpLoopback>>();
  const connectorPost=async(action:string,body:unknown)=>{
    const response=await proxy('POST','/v1/dsh/plugin-api/api/juscite-workspace/connectors/'+action)(body) as {ok:boolean;body:string};
    if (!response.ok) throw Error('oauth_request_failed');
    return JSON.parse(response.body).data;
  };
  const runtimeOauthPost=async(action:string,body:unknown)=>{
    const response=await proxy('POST','/v1/runtime/mcp/oauth/'+action)(body) as {ok:boolean;body:string};
    if (!response.ok) throw Error('oauth_request_failed');
    const parsed=JSON.parse(response.body);
    return parsed && typeof parsed==='object' && 'data' in parsed ? parsed.data : parsed;
  };
  const parseOauthTarget=(payload:unknown):{kind:'connector';id:string;key:string}|{kind:'server';id:string;key:string}=>{
    if (payload && typeof payload==='object' && !Array.isArray(payload) && 'serverId' in payload) {
      const serverId=requireString((payload as Record<string,unknown>).serverId,'serverId');
      if (!serverId || !serverId.trim()) throw Error('oauth_invalid');
      return {kind:'server',id:serverId.trim(),key:'server:'+serverId.trim()};
    }
    const connectorId=requireString(payload,'connectorId');
    return {kind:'connector',id:connectorId,key:connectorId};
  };
  put('mcp-oauth:start',async payload=>{
    const target=parseOauthTarget(payload);
    if (oauthWaits.has(target.key)) throw Error('oauth_busy');
    const wait=startMcpOauthLoopback();
    oauthWaits.set(target.key,wait);
    let started=false;
    try {
      const handle=await wait;
      const auth=target.kind==='server'
        ? await runtimeOauthPost('start',{serverId:target.id,redirectUri:handle.redirectUri})
        : await connectorPost('authorize',{connectorId:target.id,redirectUri:handle.redirectUri});
      started=true;
      handle.bind(auth.state);
      const url=new URL(auth.authorizationUrl);
      const isLoopback=url.protocol==='http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname);
      if ((url.protocol!=='https:' && !(target.kind==='server' && isLoopback)) || url.searchParams.get('state')!==auth.state) throw Error('oauth_invalid');
      await shell.openExternal(url.href);
      const {state,code}=await handle.result;
      if (target.kind==='server') await runtimeOauthPost('callback',{serverId:target.id,state,code});
      else await connectorPost('callback',{connectorId:target.id,state,code});
      return {ok:true};
    } catch(error) {
      if (started) {
        if (target.kind==='server') await runtimeOauthPost('cancel',{serverId:target.id});
        else await connectorPost('cancel',{connectorId:target.id});
      }
      throw Error(error instanceof Error && ['oauth_timeout','oauth_cancelled'].includes(error.message)?error.message:'oauth_failed');
    } finally {
      oauthWaits.delete(target.key);
      (await wait).cancel();
    }
  });
  put('mcp-oauth:cancel',async payload=>{
    const target=parseOauthTarget(payload);
    const wait=oauthWaits.get(target.key);
    if (wait) cancelMcpOauthLoopback(await wait);
    if (target.kind==='server') await runtimeOauthPost('cancel',{serverId:target.id});
    else await connectorPost('cancel',{connectorId:target.id});
    return {ok:true};
  });

  // K3 codex account 三通道退役注记（2026-11-24 #100，业主终裁砍除 A04 登录
  // 面）：codex:auth-status/-login/-logout 随 runtime /v1/runtime/auth/* 面
  // 整体退役（通道白名单同步退项，零残留=通道计数断言承接）。

  // K1 upstream model catalog. The renderer's composer expects
  // `{ ok, modelIds, modelGroups }` (AppShell `loadComposerModels`).
  //
  // R1a① V8 parity fix (2026-11-18): the packaged main builds the groups from
  // the SETTINGS provider directory (builtin preset slots + user slots that
  // carry both apiKey and baseUrl, legacy deepseek slot inheriting
  // provider.apiKey/baseUrl), live-querying each slot's upstream /v1/models.
  // The previous dev rebuild proxied the runtime's `/v1/runtime/models` kernel
  // face instead - its provider registry (MiniMax presets, glm-coding-plan)
  // is NOT the user's provider directory, so the picker showed kernel rows and
  // never a DeepSeek row (V8 providerClicked=false). Settings directory first;
  // the runtime face stays as the fallback so an unconfigured profile still
  // gets a pick list (defect CD-5 discipline: an empty list disables the
  // composer).
  put('upstream:models', async () => {
    const fromSettings = await fetchUpstreamModelIds(ctx.settings.get() as Record<string, unknown>, url => assertRuntimeOutbound(ctx.runtime, url));
    if (fromSettings.ok) {
      ctx.logs.append({
        category: 'models',
        message: `settings model directory -> ok=true ids=${fromSettings.modelIds.length} groups=${fromSettings.modelGroups.length}`
      });
      return fromSettings;
    }
    const res = await ctx.runtime.request('/v1/runtime/models', 'GET');
    if (!res.ok) {
      ctx.logs.append({ category: 'models', message: `runtime models -> HTTP ${res.status}` });
      return { ok: false, modelIds: [], modelGroups: [] };
    }
    let raw: unknown;
    try {
      raw = JSON.parse(res.body);
    } catch {
      ctx.logs.append({ category: 'models', message: 'runtime models -> unparsable body' });
      return { ok: false, modelIds: [], modelGroups: [] };
    }
    const shaped = shapeModelCatalog(raw);
    ctx.logs.append({
      category: 'models',
      message: `runtime models -> ok=${shaped.ok} ids=${shaped.modelIds.length} groups=${shaped.modelGroups.length} rawKeys=${Object.keys(raw as object).join(',')}`
    });
    return shaped;
  });

  // I1 data compliance -> /data-compliance/* (http-server.ts:1415-1499)
  // #123 空错误横幅修复（业主 2026-11-25 实测：横幅只剩感叹号图标）：本通道
  // 此前裸转发 RuntimeRequestResult {ok,status,body}，renderer 按 shared
  // DataComplianceStatus 读 message —— 引擎 503/404 时 message=undefined，
  // 横幅渲染成空文案。此处把 /data-compliance/environment 原始信封整形为
  // DataComplianceStatus（整形函数=shared/ds-gui-api.ts shapeDataComplianceStatus，
  // 错误必具名分级文案，禁空横幅；environment 语义照 runtime checkEnvironment 原样）。
  put('data-compliance:status', async () => {
    try {
      const res = await ctx.runtime.request('/v1/dsh/plugin-api/api/juscite-workspace/compliance/environment', 'GET');
      return shapeDataComplianceStatus(res);
    } catch (error) {
      const raw = error instanceof Error ? error.message : '';
      return { ok: false, running: false, installing: false, baseUrl: '', message: describeDataComplianceUnreachable(raw) };
    }
  });
  put('data-compliance:request', async (payload) => {
    const p = (payload ?? {}) as { path?: unknown; method?: unknown; body?: unknown };
    const path = requireString(p.path, 'path');
    const suffix = path.replace(/^\/?(?:data-compliance\/)?/, '');
    if (!['environment', 'tasks', 'task', 'task-delete', 'progress', 'file', 'input', 'task-state', 'collect'].includes(suffix.split('?')[0]!)) throw new Error('compliance_route_retired_use_workspace');
    // Reuse the runtime:request discipline without letting the renderer reach
    // outside the compliance subtree.
    return ctx.runtime.request(
      '/v1/dsh/plugin-api/api/juscite-workspace/compliance/' + suffix,
      typeof p.method === 'string' && p.method ? p.method.toUpperCase() : 'GET',
      typeof p.body === 'string' ? p.body : p.body === undefined ? undefined : JSON.stringify(p.body)
    );
  });
  put('data-compliance:submit', proxy('POST', '/v1/dsh/plugin-api/api/juscite-workspace/compliance/tasks'));
  put('data-compliance:download-file', async p => {
    const payload = (p ?? {}) as { taskId?: unknown; fileKey?: unknown };
    const id = requireString(payload.taskId, 'taskId'), key = requireString(payload.fileKey, 'fileKey');
    if (!['report', 'report_md', 'remediation', 'evidence', 'sdk_pack', 'cross_border_pack', 'privacy_pack', 'code_suggestions'].includes(key)) throw new Error('compliance_file_unavailable');
    const response = await ctx.runtime.requestBinary('/v1/dsh/plugin-api/api/juscite-workspace/compliance/file?id=' + encodeURIComponent(id) + '&key=' + encodeURIComponent(key));
    if (!response.ok) return { ok: false, message: `报告读取失败（HTTP ${response.status}），请确认登录及作业状态。` };
    return { ok: true, dataBase64: response.body, contentType: response.contentType || 'application/octet-stream', filename: basename(response.filename || id + '-' + key) };
  });

  // D2 skills list (PIT #48 / RV-01): the marketplace skill face is SHELL-LOCAL.
  // The renderer picks its own roots (literal `~` forms + workspace roots) and
  // saves into them via `skill:save-file`; the runtime /v1/skills catalog
  // neither scans those roots nor exposes entryPath/scope, and the previous
  // proxy wiring to that route returned the raw RuntimeRequestResult
  // `{ok,status,body}` envelope, which the renderer reads as the shared
  // SkillListResult (`result.skills` / `result.validationErrors.length`) — the
  // list failed wholesale and `validationErrors.length` threw on the raw
  // envelope. Shape source of truth = shared/ds-gui-api.ts SkillListResult
  // (NOT imported from main on purpose: the node tsconfig program must not
  // reach the shared app-settings graph, see #97/#80).
  const SKILL_ENTRY_FILE = 'SKILL.md';
  // Field-parity twin of shared/ds-gui-api.ts SkillListItem (kept in sync by
  // probe-48, which diffs this declaration against the shared type source).
  type SkillListItem = {
    id: string;
    name: string;
    description?: string;
    root: string;
    entryPath: string;
    scope: 'project' | 'global' | 'builtin';
    legacy: boolean;
    userInstalled?: boolean;
  };
  /** Expand a leading `~` — the renderer sends literal `~/.juscite/skills`-style roots. */
  const expandHomeRoot = (p: string): string => {
    if (p === '~') return homedir();
    if (p.startsWith('~/') || p.startsWith('~\\')) return join(homedir(), p.slice(2));
    return p;
  };
  type SkillScanRoot = { root: string; scope: 'project' | 'global'; userInstalled: boolean };
  const skillScanRoots = (workspaceRoot: string): SkillScanRoot[] => {
    const roots: SkillScanRoot[] = [];
    if (workspaceRoot) {
      roots.push({ root: join(workspaceRoot, 'skills'), scope: 'project', userInstalled: false });
      roots.push({ root: join(workspaceRoot, '.agents', 'skills'), scope: 'project', userInstalled: false });
    }
    // Home roots are the user's own install locations across projects ->
    // labeled/sorted `userInstalled` (shared SkillListItem.userInstalled).
    roots.push({ root: join(homedir(), '.juscite', 'skills'), scope: 'global', userInstalled: true });
    roots.push({ root: join(homedir(), '.agents', 'skills'), scope: 'global', userInstalled: true });
    return roots;
  };
  /** Minimal frontmatter `name:`/`description:` read (no YAML engine — flat single-line values). */
  const skillFrontmatterField = (text: string, field: string): string => {
    const match = text.match(new RegExp(`^${field}:[ \\t]*(.+)$`, 'm'));
    if (!match) return '';
    return match[1]!.trim().replace(/^["']|["']$/g, '');
  };
  const skillRequest = async (route: string, body?: Record<string, unknown>) => {
    const response = await ctx.runtime.request('/v1/dsh/plugin-api/api/juscite-skills/' + route,
      body ? 'POST' : 'GET', body ? JSON.stringify(body) : undefined)
    const result = JSON.parse(response.body)
    if (!response.ok || !result.ok) throw new Error(result.error?.message || result.error || result.message || '技能服务不可用')
    return result
  }
  const installedSkillRoot = async (): Promise<string> => {
    const { skillsDir } = await skillRequest('state')
    if (!skillsDir || !isAbsolute(skillsDir)) throw new Error('技能安装目录不可用')
    return skillsDir
  }
  put('skill:list', async (payload) => {
    const p = (payload ?? {}) as { workspaceRoot?: unknown };
    const workspaceRoot = typeof p.workspaceRoot === 'string' && p.workspaceRoot ? expandHomeRoot(p.workspaceRoot) : '';
    const skills: SkillListItem[] = [];
    const validationErrors: Array<{ root: string; message: string }> = [];
    const scans = skillScanRoots(workspaceRoot)
    try {
      const root = await installedSkillRoot()
      if (!scans.some(scan => resolve(scan.root) === resolve(root))) {
        scans.push({ root, scope: 'global', userInstalled: true })
      }
    } catch (error) {
      validationErrors.push({ root: 'skills', message: error instanceof Error ? error.message : String(error) })
    }
    for (const scan of scans) {
      let entries: Array<{ isDirectory(): boolean; name: string }>;
      try {
        entries = readdirSync(scan.root, { withFileTypes: true });
      } catch (error) {
        // A missing root is the normal "nothing installed here" case (no error);
        // anything unreadable surfaces as a partial-scan validation error.
        const code = (error as NodeJS.ErrnoException | null)?.code;
        if (code !== 'ENOENT') {
          validationErrors.push({ root: scan.root, message: error instanceof Error ? error.message : String(error) });
        }
        continue;
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const entryFilePath = join(scan.root, entry.name, SKILL_ENTRY_FILE);
        let content: string;
        try {
          content = readFileSync(entryFilePath, 'utf8');
        } catch {
          continue; // no SKILL.md in this dir -> not a skill package on this face
        }
        const name = skillFrontmatterField(content, 'name');
        const description = skillFrontmatterField(content, 'description');
        skills.push({
          id: entry.name,
          name: name || entry.name,
          ...(description ? { description } : {}),
          root: scan.root,
          entryPath: `${entry.name}/${SKILL_ENTRY_FILE}`,
          scope: scan.scope,
          legacy: false,
          ...(scan.userInstalled ? { userInstalled: true } : {})
        });
      }
    }
    return { ok: true, skills, validationErrors };
  });

  // =========================================================================
  // R1a-2: shell-owned families restored locally (R-local)
  //
  // These are shell-owned in the 0.2.0 artifact (user-document authoring state +
  // skill file editing). They are dependency-free JSON/filesystem operations.
  // =========================================================================

  const skillRoot = (): string => join(app.getPath('userData'), 'skills');

  // D2 skill file editing (filesystem, guarded). PIT #48: the renderer reads
  // these through the shared SkillReadResult/SkillSaveResult envelope
  // (`result.ok` / `result.path` / `result.content`) — the previous bare
  // `{path, content}` / `{path, bytes}` receipts made every successful read/
  // save look failed to the renderer (files landed on disk, UI said error).
  // Errors keep the throw discipline (invoke rejection -> renderer catch).
  put('skill:read-file', (payload) => {
    const p = (payload ?? {}) as { rootPath?: unknown; entryPath?: unknown };
    const root = typeof p.rootPath === 'string' && p.rootPath ? expandHomeRoot(p.rootPath) : skillRoot();
    const target = resolveInside(root, requireString(p.entryPath, 'entryPath'));
    return { ok: true, path: target, content: readFileSync(target, 'utf8') };
  });
  put('skill:save-file', (payload) => {
    const p = (payload ?? {}) as { rootPath?: unknown; skillName?: unknown; content?: unknown };
    const root = typeof p.rootPath === 'string' && p.rootPath ? expandHomeRoot(p.rootPath) : skillRoot();
    const name = assertSafeSegment(requireString(p.skillName, 'skillName'));
    if (typeof p.content !== 'string') throw new Error('skill:save-file requires string content');
    const dir = resolveInside(root, name);
    mkdirSync(dir, { recursive: true });
    const target = join(dir, SKILL_ENTRY_FILE);
    writeFileSync(target, p.content, 'utf8');
    return { ok: true, path: target, bytes: Buffer.byteLength(p.content, 'utf8') };
  });
  put('skill:open-root', async (payload) => {
    const root = typeof payload === 'string' && payload ? payload : skillRoot();
    const failure = await shell.openPath(root);
    return failure ? { ok: false, message: failure } : { ok: true, path: root };
  });

  // Windows requires separate file and folder pickers. Only native choices reach the plugin.
  put('skill:import', async () => {
    const win = ctx.getMainWindow()
    if (!win) throw new Error('技能导入需要主窗口')
    const choice = await dialog.showMessageBox(win, {
      type: 'question', message: '选择导入内容', buttons: ['技能目录', 'ZIP 技能包', '取消'], cancelId: 2
    })
    if (choice.response === 2) return cancel()
    const zip = choice.response === 1
    const result = await dialog.showOpenDialog(win, {
      title: zip ? '选取 ZIP 技能包' : '选取技能目录',
      filters: zip ? [{ name: '技能包', extensions: ['zip'] }] : [],
      properties: [zip ? 'openFile' : 'openDirectory', 'multiSelections']
    })
    if (result.canceled || !result.filePaths.length) return cancel()
    const installed: Array<{ name: string; path: string; replaced: boolean }> = []
    const issues: string[] = []
    let userSkillRoot: string
    try {
      userSkillRoot = await installedSkillRoot()
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
    for (const path of result.filePaths) {
      try {
        const { inspect } = await skillRequest('inspect', { path })
        const { name, shadowsInstalled, contentHash, scripts, riskHints } = inspect
        if (shadowsInstalled) {
          const confirm = await dialog.showMessageBox(win, {
            type: 'question', buttons: ['覆盖安装', '取消'], defaultId: 1, cancelId: 1,
            message: '同名技能已安装，覆盖将先移入回收站，是否继续？', detail: name
          })
          if (confirm.response !== 0) {
            if (result.filePaths.length === 1) return cancel()
            issues.push(name + ' 已取消覆盖')
            continue
          }
        }
        const needsConsent = scripts.count > 0 || riskHints.hooks > 0 || riskHints.executables > 0
        if (needsConsent) {
          const consent = await dialog.showMessageBox(win, {
            type: 'warning', buttons: ['授权并安装', '取消'], defaultId: 1, cancelId: 1,
            message: name + ' 包含可执行内容，请仅在核实来源后授权',
            detail: ['脚本 ' + scripts.count + ' 个，钩子 ' + riskHints.hooks + ' 个，可执行文件 ' + riskHints.executables + ' 个', ...scripts.relative].join('\n')
          })
          if (consent.response !== 0) {
            if (result.filePaths.length === 1) return cancel()
            issues.push(name + ' 未授权，已跳过')
            continue
          }
        }
        const { skill } = await skillRequest(zip ? 'import' : 'install', {
          path, overwrite: shadowsInstalled, inspectedHash: contentHash, scriptsAuthorized: needsConsent
        })
        installed.push({ name: skill.name, path: join(userSkillRoot, skill.name), replaced: shadowsInstalled })
      } catch (error) {
        issues.push(basename(path) + ' · ' + (error instanceof Error ? error.message : String(error)))
      }
    }
    function cancel() {
      return { ok: false, canceled: true, cancelled: true, message: '已取消导入' }
    }
    return installed.length ? { ok: true, userSkillRoot, installed, issues }
      : { ok: false, message: issues.join('；') }
  });

  // G5 templates — #122 步7（验收⑥）模板库归一：list/save/delete 改道 docs 插件
  // 同源 API（/v1/dsh/plugin-api/api/juscite-docs/* = 步3 分派行上的真实 HTTP；
  // 模板库只留 docs 一份）。
  // 【B0-R1b 渲染端重编（#165 S5 批尾）】壳本地 JSON 库退路清退：docs 不可达
  // （runtime 离线/插件 failed）= 具名错误返回（fail-closed），不再静默退回
  // 壳本地库。旧用户数据文件（templates.json/template-sources.json）按既定
  // 裁定留存不动（存量迁移由 importTemplatesOnce 启动链承接）。
  // save 返回 {ok:true, ...docs 正本}（携带 docs 新 id）。
  put('templates:list', async () => {
    return await listDocsLibrary(ctx.runtime);
  });
  put('templates:save', async (payload) => {
    const record = requireRecord(payload);
    return { ok: true, ...(await saveDocsTemplate(ctx.runtime, record)) };
  });
  put('templates:delete', async (payload) => {
    const id = requireString(payload, 'id');
    await deleteDocsTemplate(ctx.runtime, id);
    return { deleted: true };
  });
  // 【B0-R1b R3】templates:save-source（原始 DOCX 壳本地侧车）退役：原件上传链
  // 保留（正文进 docs 模板库 + learn_template 学习域），壳不再保留本地副本；
  // 旧 template-sources.json 用户数据文件按既定裁定留存不删。

  // G6 document history
  put('history:list', () => ctx.history.list());
  put('history:get', (payload) => ctx.history.get(requireString(payload, 'id')) ?? null);
  put('history:save', (payload) => ctx.history.save(requireRecord(payload)));
  put('history:delete', (payload) => ({ deleted: ctx.history.delete(requireString(payload, 'id')) }));
  put('history:clear', () => ({ removed: ctx.history.clear() }));

  // P02-W04 D011：行内补全只转发 docs 现 P 动作（旧 debug 通道不再记录正文）。
  registerWriteIpc(ctx, put);
  // G6 inline-completion debug traces
  put('write:inline-completion-debug:list', () => ctx.debugTraces.list());
  put('write:inline-completion-debug:clear', () => ({ removed: ctx.debugTraces.clear() }));

  // G6 rich-text clipboard primitive: the renderer renders the document to semantic
  // HTML (headings/paragraphs/lists/bold/tables, no inline fonts so the target Word
  // template styles apply); this side only writes the system clipboard.
  put('write:copy-rich-text', async (payload) => {
    const p = (payload ?? {}) as { html?: unknown; text?: unknown };
    if (typeof p.html !== 'string' || !p.html.trim()) throw new Error('write:copy-rich-text requires html');
    if (typeof p.text !== 'string') throw new Error('write:copy-rich-text requires text');
    // electron>=45: write() takes ClipboardItem[] (async, atomic commit).
    await clipboard.write([new ClipboardItem({ 'text/html': p.html, 'text/plain': p.text })]);
    return { ok: true, copiedAt: new Date().toISOString() };
  });

  // P02-W07 D010：write:export 薄桥——把当前完整 Markdown 交 docs 插件导出链
  //（文书算法零复制进壳），拿到真实产物字节后仅做原生保存对话框+写盘；取消
  // 对话框不改盘、不发成功通知（WriteExportResult canceled 态）。源 MD 文件
  // 不被导出覆盖（插件侧只透传 sourcePath，不回写）。
  put('docs:download-zip', async (payload) => {
    const input = (payload ?? {}) as { caseId?: unknown; downloadId?: unknown };
    const caseId = requireString(input.caseId, 'caseId');
    const downloadId = requireString(input.downloadId, 'downloadId');
    if (!/^[a-f0-9-]{36}$/i.test(downloadId) || caseId.length > 128) throw new Error('document_zip_download_invalid');
    return saveDocumentZip(async () => {
      const result = await dialog.showSaveDialog(ctx.getMainWindow()!, {
        title: '保存本案文书 ZIP', defaultPath: '本案文书.zip', filters: [{ name: 'ZIP', extensions: ['zip'] }],
      });
      return result.canceled ? undefined : result.filePath;
    }, signal => ctx.runtime.requestDocumentZip(caseId, downloadId, signal), AbortSignal.timeout(180_000));
  });

  put('write:export', async (payload) => {
    const p = (payload ?? {}) as { path?: unknown; format?: unknown; content?: unknown };
    const content = requireString(p.content, 'content');
    const format = requireString(p.format, 'format');
    if (!(format === 'docx' || format === 'pdf')) {
      throw new Error(`write:export format ${format} is not supported by the document export chain (docx|pdf)`);
    }
    const sourcePath = typeof p.path === 'string' ? p.path : undefined;
    const response = await ctx.runtime.request(
      '/v1/dsh/plugin-api/api/juscite-docs/write/export',
      'POST',
      JSON.stringify({ content, format, sourcePath }),
    );
    if (!response.ok) {
      let message = `write:export failed (HTTP ${response.status})`;
      try {
        const parsed = JSON.parse(response.body) as { error?: unknown };
        if (typeof parsed.error === 'string' && parsed.error.trim() !== '') message = parsed.error;
      } catch { /* 保持默认消息 */ }
      throw new Error(message);
    }
    const parsed = JSON.parse(response.body) as { ok?: unknown; error?: unknown; contentBase64?: unknown; bytes?: unknown };
    if (parsed.ok !== true || typeof parsed.contentBase64 !== 'string') {
      throw new Error(typeof parsed.error === 'string' && parsed.error.trim() !== '' ? parsed.error : '写作区导出未返回产物');
    }
    const win = ctx.getMainWindow();
    const result = await dialog.showSaveDialog(win!, {
      title: '导出文书',
      defaultPath: `${typeof p.path === 'string' && p.path.trim() !== '' ? basename(p.path).replace(/\.(md|markdown)$/i, '') : '写作区导出'}.${format}`,
      filters: [{ name: format === 'pdf' ? 'PDF' : 'Word 文档', extensions: [format] }],
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    writeFileSync(result.filePath, Buffer.from(parsed.contentBase64, 'base64'));
    return { ok: true, path: result.filePath, format, exportedAt: new Date().toISOString() };
  });

  // K1 endpoint model probe: a direct HTTP call to a user-supplied base URL.
  // The API key never leaves this call and is never logged.
  put('upstream:models-for-endpoint', async (payload) => {
    const p = (payload ?? {}) as { baseUrl?: unknown; apiKey?: unknown; headers?: unknown; providerId?: unknown; endpointFormat?: unknown };
    const baseUrl = requireString(p.baseUrl, 'baseUrl').replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(baseUrl)) throw new Error('baseUrl must be http(s)');
    let apiKey = typeof p.apiKey === 'string' ? p.apiKey : '';
    if (apiKey === SECRET_MASK) {
      const bound = getModelProviderSettings(ctx.settings.get() as Record<string, unknown>).providers.find(row => row.id === p.providerId);
      if (!bound || bound.baseUrl.replace(/\/+$/, '') !== baseUrl || (p.endpointFormat && bound.endpointFormat !== p.endpointFormat)) {
        throw new Error('被遮罩的凭据只能用于其已保存的服务地址与协议。');
      }
      apiKey = bound.apiKey;
    }
    const headers: Record<string, string> = {};
    const provided = (p.headers ?? {}) as Record<string, unknown>;
    for (const [key, value] of Object.entries(provided)) {
      if (value === SECRET_MASK) throw new Error('请求头不能使用凭据占位符。');
      if (typeof value === 'string') headers[key] = value;
    }
    return fetchModelsForEndpoint(baseUrl, apiKey, { headers,
      providerId: typeof p.providerId === 'string' ? p.providerId : undefined,
      endpointFormat: typeof p.endpointFormat === 'string' ? p.endpointFormat : undefined,
    }, url => assertRuntimeOutbound(ctx.runtime, url));
  });

  // ---- diagnostics（批6-02 issue #16 白名单诊断包）------------------------
  // 清单页预览：白名单闭集文档（应用版本/系统类型/错误 ring 固定说明），零案件内容。
  const collectHealthSnapshot = async () => {
    const probe = async (path: string, workspaceDb: boolean): Promise<DiagnosticHealthCheck> => {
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
      } catch {
        // Offline, timed out or unparseable: only the fixed result below crosses the boundary.
      } finally {
        clearTimeout(timeout);
      }
      return workspaceDb ? { status: 'not_checked', elapsedMs: elapsedMs() }
        : { status: 'down', elapsedMs: elapsedMs(), errorCode: 'runtime_unavailable' };
    };
    const [api, workspaceDb] = await Promise.all([
      probe('/health', false),
      probe('/v1/dsh/plugin-api/api/juscite-workspace/diagnostics/health', true)
    ]);
    return { api, workspaceDb };
  };
  put('diagnostics:collect', async () => ctx.diagnostics.collect(await collectHealthSnapshot()));

  let activeProfile: AbortController | undefined;
  put('diagnostics:profile', async (command): Promise<DiagnosticProfileResult> => {
    if (command === 'cancel') {
      activeProfile?.abort();
      return { ok: false, code: 'profile_canceled' };
    }
    if (command !== 'start') throw new Error('invalid_diagnostics_profile_command');
    if (activeProfile) return { ok: false, code: 'profile_busy' };
    const controller = new AbortController();
    activeProfile = controller;
    try {
      const response = await ctx.runtime.request(
        '/v1/juscite.support.diagnostics/profile', 'POST', '{}',
        AbortSignal.any([controller.signal, AbortSignal.timeout(7_000)])
      );
      const result = JSON.parse(response.body);
      if (response.ok) return { ok: true, durationMs: result.durationMs, hotspots: result.hotspots };
      return { ok: false, code: result.code === 'profile_busy' ? 'profile_busy' : 'profile_unavailable' };
    } catch {
      return { ok: false, code: controller.signal.aborted ? 'profile_canceled' : 'profile_unavailable' };
    } finally {
      activeProfile = undefined;
    }
  });
  // 断网可导出：主进程现场采集→STORE ZIP 写用户所选位置，无任何外部上报。
  // 批9-02（issue #92）预览=保存同源：buildDiagnosticExport 一次 collect 同时
  // 喂 ZIP 与返回值，保存成功后清单页渲染的就是 ZIP 内那份 summary。
  put('diagnostics:export', async () => {
    const { zip, summary, fileName } = buildDiagnosticExport(ctx.diagnostics, new Date(), await collectHealthSnapshot());
    const probeDir = process.env.JUSCITE_DIAGNOSTICS_EXPORT_DIR;
    let targetPath: string;
    if (typeof probeDir === 'string' && probeDir.trim()) {
      // 具名探针缝（见 diagnostics.ts 头注）：跳过对话框直写该目录，字节同款。
      targetPath = join(probeDir, fileName);
    } else {
      const win = ctx.getMainWindow();
      // renderer 只能从存活窗口发 IPC，getMainWindow 的 null 分支在此不可达（基线类型收窄）。
      const result = await dialog.showSaveDialog(win!, {
        title: '保存诊断包',
        defaultPath: fileName,
        filters: [{ name: 'ZIP 诊断包', extensions: ['zip'] }]
      });
      if (result.canceled || !result.filePath) return { ok: false, canceled: true };
      targetPath = result.filePath;
    }
    mkdirSync(join(targetPath, '..'), { recursive: true });
    writeFileSync(targetPath, zip, { mode: 0o600 });
    ctx.logs.append({ category: 'diagnostics', message: `bundle exported: ${fileName} (${zip.length}B)` });
    return { ok: true, path: targetPath, summary };
  });

  // P13-W37 (U0148): shared plain-text diagnostic export (same collect as ZIP).
  const collectSingleSummary = async () => buildDiagnosticExport(ctx.diagnostics, new Date(), await collectHealthSnapshot()).summary;
  put('diagnostics:save-text', async () => {
    const summary = await collectSingleSummary();
    return saveDiagnosticText(ctx.getMainWindow(), summary);
  });

  // P13-W37 (A1065/U0148): fallback-only closed-set handlers (sender checked in registerIpc).
  put('fallback:retry', async (payload, event) => {
    if (!verifyFallbackSender(ctx, event)) throw new Error('fallback_bridge_forbidden');
    const actionRaw = typeof payload === 'string'
      ? payload
      : (payload && typeof payload === 'object' && 'action' in payload ? (payload as { action?: unknown }).action : 'retry');
    const action = actionRaw === 'cancel' || actionRaw === 'return' ? actionRaw : 'retry';
    if (action === 'cancel') {
      const canceled = typeof ctx.runtime.cancelCurrentGeneration === 'function' ? ctx.runtime.cancelCurrentGeneration() : false;
      return { ok: true, action: 'cancel', canceled };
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
    const summary = await collectSingleSummary();
    const text = formatDiagnosticSummaryText(summary);
    clipboard.writeText(text);
    return { ok: true, summary, text };
  });
  put('fallback:save-summary', async (payload, event) => {
    if (!verifyFallbackSender(ctx, event)) throw new Error('fallback_bridge_forbidden');
    const format = payload && typeof payload === 'object' && (payload as { format?: unknown }).format === 'zip' ? 'zip' : 'txt';
    const bundle = buildDiagnosticExport(ctx.diagnostics, new Date(), await collectHealthSnapshot());
    const fallbackWin = ctx.getFallbackWindow?.()?.window ?? ctx.getMainWindow();
    if (format === 'zip') {
      const options = {
        title: '保存脱敏诊断包 (ZIP)',
        defaultPath: bundle.fileName,
        filters: [{ name: 'ZIP 诊断包', extensions: ['zip'] }]
      };
      const result = fallbackWin && !fallbackWin.isDestroyed()
        ? await dialog.showSaveDialog(fallbackWin, options)
        : await dialog.showSaveDialog(options);
      if (result.canceled || !result.filePath) return { ok: false, saved: false, canceled: true };
      try {
        mkdirSync(dirname(result.filePath), { recursive: true });
        writeFileSync(result.filePath, bundle.zip, { mode: 0o600 });
        return { ok: true, saved: true, path: result.filePath, summary: bundle.summary, format: 'zip' };
      } catch (error) {
        return { ok: false, saved: false, message: error instanceof Error ? error.message : String(error) };
      }
    }
    return saveDiagnosticText(fallbackWin, bundle.summary);
  });
  put('fallback:quit', (_payload, event) => {
    if (!verifyFallbackSender(ctx, event)) throw new Error('fallback_bridge_forbidden');
    if (ctx.quitApplication) ctx.quitApplication();
    else app.quit();
    return { ok: true };
  });

  // P13-W37 (A1038/K0241): maintenance summary, Windows uninstall entry (zero deletion),
  // and two-step runtime restart (health-first reconnect, idle-checked force restart).
  put('maintenance:summary', () => {
    const userDataDir = app.getPath('userData');
    const rtStatus = ctx.runtime.status();
    const settingsSnapshot = ctx.settings.get() as { agents?: { juscite?: { dataDir?: unknown; baseUrl?: unknown; model?: unknown; apiKey?: unknown } }; workspaceRoot?: unknown };
    const runtimeDataDir = typeof settingsSnapshot?.agents?.juscite?.dataDir === 'string' ? settingsSnapshot.agents.juscite.dataDir : '';
    const workspaceRoot = typeof settingsSnapshot?.workspaceRoot === 'string' ? settingsSnapshot.workspaceRoot : '';
    const baseUrl = typeof settingsSnapshot?.agents?.juscite?.baseUrl === 'string' ? settingsSnapshot.agents.juscite.baseUrl.trim() : '';
    const model = typeof settingsSnapshot?.agents?.juscite?.model === 'string' ? settingsSnapshot.agents.juscite.model.trim() : '';
    const apiKey = typeof settingsSnapshot?.agents?.juscite?.apiKey === 'string' ? settingsSnapshot.agents.juscite.apiKey.trim() : '';
    const modelConfigured = Boolean(baseUrl && model && apiKey);
    const probe = typeof ctx.runtime.lastHealthProbe === 'function' ? ctx.runtime.lastHealthProbe() : null;
    const state = probe && !probe.ok
      ? 'probe_failed'
      : !modelConfigured
        ? 'not_configured'
        : !rtStatus.ready
          ? 'not_started'
          : !probe
            ? 'configured_unprobed'
            : 'ready';
    return {
      appVersion: app.getVersion(),
      userDataDir,
      runtimeVersion: typeof ctx.runtime.runtimeVersion === 'function' ? ctx.runtime.runtimeVersion() : '未报告',
      backupState: ctx.maintenance?.state() ?? { busy: false, blocked: false, phase: 'unavailable', code: '' },
      dataScope: [
        { id: 'cases', label: '案件、证据与运行数据库', path: runtimeDataDir || '(随应用数据根)', retainedOnUninstall: true },
        { id: 'workspace', label: '工作区文件与材料', path: workspaceRoot || '(未设置默认工作区)', retainedOnUninstall: true },
        { id: 'shell', label: '设置、凭据与本地历史', path: userDataDir, retainedOnUninstall: true }
      ],
      runtimeStatus: {
        state,
        modelConfigured,
        generation: rtStatus.generation,
        lastProbedAt: probe?.at ?? null,
        lastError: rtStatus.lastError,
        availabilityHistory: null
      }
    };
  });
  put('maintenance:uninstall', async () => {
    const target = 'ms-settings:appsfeatures';
    if (process.platform !== 'win32') {
      return { ok: false, target, reason: 'unsupported_platform' };
    }
    await shell.openExternal(target);
    return { ok: true, target };
  });
  put('maintenance:restart-runtime', async (payload) => {
    const confirmed = Boolean(payload && typeof payload === 'object' && (payload as { confirmed?: unknown }).confirmed === true);
    if (!confirmed) {
      const result = await ctx.runtime.reconnect({ forceRestart: false });
      return { ok: result.ready, ready: result.ready, port: result.port, generation: result.generation, restarted: false };
    }
    const result = await ctx.runtime.forceRestart(true);
    if (result.activeTurn) {
      return {
        ok: false,
        ready: result.ready,
        port: result.port,
        generation: result.generation,
        activeTurn: true,
        restarted: false,
        reason: 'active_turn'
      };
    }
    return { ok: result.ready, ready: result.ready, port: result.port, generation: result.generation, restarted: result.restarted };
  });

  // P14-W54（A0570）：组织切换数据根激活与重启状态桥（无组织业务入壳，仅校验目录/落盘/停服/重启）。
  put('org-activation-status', () => {
    const s = ctx.settings.get() as { agents?: { juscite?: { dataDir?: string; pendingOrgDataRoot?: string } } };
    return {
      dataRoot: s?.agents?.juscite?.dataDir || '',
      pendingRoot: s?.agents?.juscite?.pendingOrgDataRoot || null
    };
  });
  put('org-activate-root', async (payload) => {
    const rawRoot = payload && typeof payload === 'object' ? String((payload as { dataRoot?: unknown }).dataRoot ?? '').trim() : '';
    if (!rawRoot || !isAbsolute(rawRoot) || rawRoot.includes('\0') || rawRoot.split(/[\\/]+/).includes('..')) {
      throw new Error('org_data_root_invalid: 必须为不包含上级引用的绝对目录路径');
    }
    const target = resolve(rawRoot);
    if (!existsSync(target) || !statSync(target).isDirectory()) {
      throw new Error('org_data_root_missing: 目标组织数据目录不存在');
    }
    const s = ctx.settings.get() as unknown as { agents?: { juscite?: Record<string, unknown> } };
    ctx.settings.patch({
      agents: {
        ...(s?.agents || {}),
        juscite: {
          ...(s?.agents?.juscite || {}),
          dataDir: target,
          pendingOrgDataRoot: target
        }
      }
    } as Record<string, unknown>);
    try { await ctx.runtime.stop(); } catch { /* ignore stop error before relaunch */ }
    app.relaunch();
    app.exit(0);
    return { relaunching: true };
  });

  return handlers;
}

// ===========================================================================
// P10-W06（A0659）：统一 IPC 入口的发送方核验——本机 IPC 面只认真实主窗主
// frame 的调用（参照窗口生命周期管理的 exactMainWindow /
// allowedOrigin 原则在本仓现设置上落写，不整搬其代码）。
// ===========================================================================

/** Renderer 入口候选路径（与 index.ts resolveRendererIndex 同序同值；A0584/
 * P01-W05 未落地，按现构建输出路径直接比较，不阻塞）。 */
function rendererEntryPaths(): string[] {
  const appRoot = app.isPackaged ? join(process.resourcesPath, 'app.asar.unpacked') : join(__dirname, '..', '..');
  return [
    join(__dirname, '..', 'renderer', 'index.html'),
    join(__dirname, '..', '..', 'renderer-vendored', 'index.html'),
    join(appRoot, 'renderer', 'index.html')
  ];
}

/** 开发模式 devServer 允许列表现值：现实现为构建产物 loadFile（无 http dev
 * server）→ 空列表；A0584（P01-W05）落地后接同一常量。 */
const DEV_RENDERER_URLS: readonly string[] = [];

/** senderFrame.url 与实际 renderer 入口同源判定：file: 加载时 Chromium origin
 * 为 "null"，改比完整规范化路径（fileURLToPath + resolve；win32 大小写不敏感，
 * 与 index.ts isAllowedNavigation 同一归一化）。 */
function isRendererEntryUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  for (const dev of DEV_RENDERER_URLS) {
    try {
      if (parsed.origin === new URL(dev).origin) return true;
    } catch {
      // 允许列表条目非法 = 跳过该条（fail-closed）
    }
  }
  if (parsed.protocol !== 'file:') return false;
  try {
    const targetPath = resolve(fileURLToPath(parsed));
    const samePath = (entry: string): boolean => {
      const entryPath = resolve(entry);
      return process.platform === 'win32'
        ? entryPath.toLowerCase() === targetPath.toLowerCase()
        : entryPath === targetPath;
    };
    return rendererEntryPaths().some(samePath);
  } catch {
    return false;
  }
}

/** 发送方核验（P10-W06 A0659）：返回具名拒绝原因，null = 通过。
 * (1) 主窗未开即拒；(2) sender 必须是主窗 webContents；(3) 缺 senderFrame 拒
 * （不从主 URL 代填）；(4) senderFrame 必须是主窗主 frame（同窗子 iframe 在此
 * 拒）；(5) 主 frame URL 与 renderer 入口同源（file: 比完整规范化路径）。 */
export function verifyIpcSender(ctx: ShellContext, event: IpcMainInvokeEvent): string | null {
  const main = ctx.getMainWindow();
  if (!main) return 'main_window_unavailable';
  // P13-W33 A0611：主窗之外，windows 登记表内的多窗口（window:new 新建）同属可信壳页。
  const senderWindow = BrowserWindow.fromWebContents(event.sender);
  const extraWindow = senderWindow !== null && senderWindow !== main && ctx.isShellWindow?.(senderWindow) === true
    ? senderWindow
    : null;
  if (event.sender !== main.webContents && event.sender !== extraWindow?.webContents) return 'sender_not_main_window';
  if (!event.senderFrame) return 'sender_frame_missing';
  if (event.senderFrame !== main.webContents.mainFrame && event.senderFrame !== extraWindow?.webContents.mainFrame) {
    return 'sender_frame_not_main_frame';
  }
  if (!isRendererEntryUrl(event.senderFrame.url)) return 'sender_url_not_renderer_entry';
  return null;
}

// ===========================================================================
// P13-W54（G046/K0313/C043）：外链白名单——主窗守卫、window-open 与显式
// shell:open-external 共用同一 URL 判定：仅 https 且 host 为产品声明服务域
// （精确域或点边界子域）。产品当前未声明服务域（更新 feed 未定，settings.
// updateBaseUrl 缺省空），固定常量缺省空表=无可信域：窗口事件不自动外开，
// IPC 具名返回 EXTERNAL_URL_NOT_ALLOWED（fail-closed，不静默直开）；
// 工具/律师复制链接后自行到系统浏览器打开不受影响。
// ===========================================================================

/** 产品声明服务域固定常量（小写、不带端口/路径；有声明时在此列域）。 */
export const EXTERNAL_URL_POLICY = { serviceDomains: [] as string[] };

/** 共用外链判定：仅 https 且 host 为清单内精确域或其点边界子域。 */
export function isAllowedExternalUrl(url: string, serviceDomains: readonly string[] = EXTERNAL_URL_POLICY.serviceDomains): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol.toLowerCase() !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  return serviceDomains.some((domain) => {
    const normalized = domain.trim().toLowerCase().replace(/\.$/, '');
    return !!normalized && (host === normalized || host.endsWith(`.${normalized}`));
  });
}

/**
 * P13-W37 (U0148): shared plain-text diagnostic summary save helper.
 * Used identically by `'diagnostics:save-text'` and `'fallback:save-summary'`.
 * Writes zero bytes when the user cancels.
 */
export async function saveDiagnosticText(
  win: BrowserWindow | null,
  summary: DiagnosticSummary,
  at: Date = new Date()
): Promise<{ ok: true; saved: true; path: string; summary: DiagnosticSummary } | { ok: false; saved: false; canceled: true } | { ok: false; saved: false; message: string }> {
  const defaultPath = textBundleFileName(at);
  const options = {
    title: '另存诊断摘要 (TXT)',
    defaultPath,
    filters: [{ name: '文本文件', extensions: ['txt'] }]
  };
  const result = win && !win.isDestroyed()
    ? await dialog.showSaveDialog(win, options)
    : await dialog.showSaveDialog(options);
  if (result.canceled || !result.filePath) return { ok: false, saved: false, canceled: true };
  try {
    mkdirSync(dirname(result.filePath), { recursive: true });
    writeFileSync(result.filePath, formatDiagnosticSummaryText(summary), { encoding: 'utf8', mode: 0o600 });
    return { ok: true, saved: true, path: result.filePath, summary };
  } catch (error) {
    return { ok: false, saved: false, message: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * P13-W37 (A1065): strict sender check for the 4 fallback-only IPC channels.
 * Allows ONLY the bound fallback child window's main frame loaded from its exact
 * local `file:` URL. Any remote page, iframe, or non-fallback window is rejected.
 */
export function verifyFallbackSender(ctx: ShellContext, event?: IpcMainInvokeEvent): boolean {
  if (!event?.sender || !event.senderFrame) return false;
  const senderUrl = (() => {
    try { return event.sender.getURL(); } catch { return ''; }
  })();
  if (!senderUrl.startsWith('file:') || !event.senderFrame.url.startsWith('file:')) return false;
  const bound = ctx.getFallbackWindow?.();
  if (!bound || bound.window.isDestroyed()) return false;
  const senderWindow = BrowserWindow.fromWebContents(event.sender);
  if (!senderWindow || senderWindow !== bound.window) return false;
  if (event.sender !== bound.window.webContents) return false;
  if (event.senderFrame !== bound.window.webContents.mainFrame) return false;
  try {
    const actualPath = resolve(fileURLToPath(new URL(event.senderFrame.url)));
    const expectedPath = resolve(fileURLToPath(new URL(bound.url)));
    return process.platform === 'win32'
      ? actualPath.toLowerCase() === expectedPath.toLowerCase()
      : actualPath === expectedPath;
  } catch {
    return false;
  }
}

/** Helper: register every channel, routing the unhandled ones to a loud stub. */
export function registerIpc(ctx: ShellContext): {
  restored: InvokeChannel[];
  stubbed: InvokeChannel[];
} {
  const handlers = buildHandlers(ctx);
  const restored: InvokeChannel[] = [];
  const stubbed: InvokeChannel[] = [];

  for (const channel of INVOKE_CHANNELS) {
    const handler = handlers.get(channel);
    if (handler) restored.push(channel);
    else stubbed.push(channel);

    ipcMain.handle(channel, async (event: IpcMainInvokeEvent, payload: unknown) => {
      if (isFallbackOnlyChannel(channel)) {
        if (!verifyFallbackSender(ctx, event)) throw new Error('fallback_bridge_forbidden');
        if (!handler) throw new NotImplementedError(channel);
        return handler(payload, event);
      }
      // P10-W06（A0659）：发送方核验最前——主窗未开/伪造 sender/副窗/子 iframe/
      // file: 另页/缺 senderFrame 一律具名拒绝并经错误通道返回；下方既有
      // 白名单闸与各分支不变，合法设置/文件/打印调用不受影响。
      const senderRejection = verifyIpcSender(ctx, event);
      if (senderRejection) throw new Error(`ipc_sender_rejected: ${channel} (${senderRejection})`);
      const host = BrowserWindow.fromWebContents(event.sender);
      const registeredHost = host !== null && (host.id === ctx.mainWindowId || ctx.isShellWindow?.(host) === true);
      if (!host || !registeredHost || event.senderFrame !== event.sender.mainFrame) {
        throw new Error('ipc_sender_rejected: ' + channel);
      }
      if (!handler) throw new NotImplementedError(channel);
      if (!['settings:get', 'settings:set', 'balance:get', 'balance:refresh', 'runtime:request', 'runtime:reconnect', 'maintenance:state', 'maintenance:summary', 'maintenance:uninstall', 'maintenance:restart-runtime', 'diagnostics:save-text', 'backup:action', 'desktop:command', 'zoom:get', 'quick-entry:ack', 'window:new', 'window:setCloseAction', 'app:version', 'app:bundled-notices', 'log:error'].includes(channel)) {
        const permission = await ctx.runtime.checkAccess(false);
        if (!permission.ok) throw new Error(permission.error || 'access_login_required');
      }
      return handler(payload, event);
    });
  }

  // Narrow one-way channel for schedule reminder tray status (count + enabled only).
  ipcMain.removeAllListeners('schedule:tray-status');
  ipcMain.on('schedule:tray-status', (_event, payload: unknown) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      ctx.logs.append({ category: 'tray', message: 'debug: ignored invalid schedule:tray-status payload (not object)' });
      return;
    }
    const raw = payload as Record<string, unknown>;
    const count = raw.count;
    const enabled = raw.enabled;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || typeof enabled !== 'boolean') {
      ctx.logs.append({ category: 'tray', message: 'debug: ignored invalid schedule:tray-status fields' });
      return;
    }
    syncTrayState({ count, enabled });
  });

  return { restored, stubbed };
}

// ---- small argument helpers (fail loud, same discipline as the handlers) --

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`missing or empty ${field}`);
  }
  return value;
}

function requirePath(value: unknown): string {
  const path = requireString(value, 'path');
  assertSafeSegment(basename(path));
  return path;
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('expected a plain object payload');
  }
  return value as Record<string, unknown>;
}

// ===========================================================================
// B0-R4 ISSUES-08: editors + file-open chain.
//
// Owner ruling: opening a file goes through the SYSTEM default, and a third
// party IDE must never be the DEFAULT opener. The picker MENU itself is vendored
// renderer UI (I-6, read-only), but its data comes from this main process:
//   - `editor:list` returns `{ editors: [...rows, systemRow], defaultEditorId }`
//     (vendor reads `result.editors[].available` + `result.defaultEditorId`);
//   - `defaultEditorId` is pinned to 'system' — the vendor persists that as the
//     preferred opener, so file opens resolve to `shell.openPath` (system
//     default) unless the user explicitly picks an IDE;
//   - `editor:open-path` opens EXACTLY ONE handler (the rebuilt version used to
//     launch the editor AND always run `shell.openPath` too — every open fired
//     twice). On an editor-launch failure it falls back to the system default
//     (owner intent: the file opens, via the system, not a chooser).
// ===========================================================================

interface EditorRow {
  id: string;
  label: string;
  kind: 'editor' | 'viewer';
  supportsLine: boolean;
  available: boolean;
}

const SYSTEM_EDITOR_ROW: EditorRow = {
  id: 'system',
  label: 'System default',
  kind: 'viewer',
  supportsLine: false,
  available: true
};

/** Vendor-facing editor directory; 'system' is always last and always default. */
function listEditorsResult(): { editors: EditorRow[]; defaultEditorId: string } {
  const editors = candidateEditorPaths().map((editor) => ({
    id: editor.id,
    label: editor.label,
    kind: 'editor' as const,
    supportsLine: true,
    available: existsSync(editor.path)
  }));
  return { editors: [...editors, SYSTEM_EDITOR_ROW], defaultEditorId: SYSTEM_EDITOR_ROW.id };
}

function editorLineArgs(editorId: string, target: string, line?: number, column?: number): string[] {
  const safeLine = typeof line === 'number' && Number.isFinite(line) && line > 0 ? Math.floor(line) : undefined;
  const safeColumn = typeof column === 'number' && Number.isFinite(column) && column > 0 ? Math.floor(column) : undefined;
  if (!safeLine) return [target];
  const locator = `${target}:${safeLine}${safeColumn ? `:${safeColumn}` : ''}`;
  if (editorId === 'notepadpp') return ['-n', String(safeLine), target];
  // vscode/cursor: -g file:line:column
  return ['-g', locator];
}

function execFileOnce(command: string, args: string[], timeoutMs = 10_000): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    execFile(command, args, { timeout: timeoutMs, windowsHide: true }, (error) => {
      if (error) reject(error);
      else resolvePromise();
    });
  });
}

async function openEditorInApp(payload: {
  target: string;
  line?: number;
  column?: number;
  workspaceRoot?: string;
  editorId?: string;
}): Promise<{ ok: boolean; path?: string; editorId?: string; message?: string }> {
  const candidates = candidateEditorPaths();
  const requested = payload.editorId?.trim();
  // Workspace-relative chat references resolve against the caller's workspace
  // root; absolute paths pass through (same semantics as the artifact).
  const target =
    payload.workspaceRoot && !isAbsolute(payload.target)
      ? resolve(payload.workspaceRoot, payload.target)
      : payload.target;
  const chosen = requested && requested !== SYSTEM_EDITOR_ROW.id
    ? candidates.find((editor) => editor.id === requested)
    : undefined;
  if (!chosen) {
    // 'system' (the default), an unknown id, or an explicitly absent IDE:
    // straight to the system default opener.
    const failure = await shell.openPath(target);
    if (failure) return { ok: false, message: failure };
    return { ok: true, path: target, editorId: SYSTEM_EDITOR_ROW.id };
  }
  if (!existsSync(chosen.path)) {
    ctxLog(`editor:open-path: requested editor ${chosen.id} is not installed; falling back to system default`);
    const failure = await shell.openPath(target);
    if (failure) return { ok: false, message: failure };
    return { ok: true, path: target, editorId: SYSTEM_EDITOR_ROW.id };
  }
  try {
    await execFileOnce(chosen.path, editorLineArgs(chosen.id, target, payload.line, payload.column));
    return { ok: true, path: target, editorId: chosen.id };
  } catch (error) {
    ctxLog(
      `editor:open-path: launching ${chosen.id} failed ` +
      `(${error instanceof Error ? error.message : String(error)}); falling back to system default`
    );
    const failure = await shell.openPath(target);
    if (failure) return { ok: false, message: failure };
    return { ok: true, path: target, editorId: SYSTEM_EDITOR_ROW.id };
  }
}

/** Module-level log sink injected from index.ts via registerShellLog(). */
let shellLog: ((message: string) => void) | null = null;

/** Wire the main log sink so editor fallbacks are named, not silent. */
export function registerShellLog(log: (message: string) => void): void {
  shellLog = log;
}

function ctxLog(message: string): void {
  try {
    shellLog?.(message);
  } catch {
    /* logging must never break an open */
  }
}

interface ModelGroup {
  providerId: string;
  label: string;
  modelIds: string[];
}

// ===========================================================================
// R1a① V8: settings-side provider directory (packaged-main parity).
// The packaged 0.2.0 main derives composer model groups from the user's
// provider slots in settings (`provider.providers` over the builtin preset
// table, legacy deepseek slot inheriting `provider.apiKey`/`provider.baseUrl`)
// and live-queries each slot's upstream `/v1/models`. Restored here so the dev
// shell renders the same picker data as the packaged artifact. Vendor renderer
// untouched - this is shell-main (rebuildable) logic only.
// ===========================================================================

const DEFAULT_MODEL_PROVIDER_ID = 'deepseek';
const DEFAULT_MODEL_PROVIDER_NAME = 'DeepSeek';
const DEFAULT_DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
const UPSTREAM_MODELS_TIMEOUT_MS = 8_000;

/** Builtin preset table (vendor main `BUILTIN_MODEL_PROVIDER_PRESETS`). */
const BUILTIN_MODEL_PROVIDER_PRESETS = MODEL_PROVIDER_PRESETS.map(preset => ({ ...preset, endpointFormat: preset.endpointFormat ?? 'chat_completions' }));

function normalizeModelProviderId(value: unknown): string {
  return typeof value === 'string'
    ? value.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64)
    : '';
}

function normalizeDeepseekBaseUrl(baseUrl: unknown): string {
  const trimmed = typeof baseUrl === 'string' ? baseUrl.trim() : '';
  return trimmed || DEFAULT_DEEPSEEK_BASE_URL;
}

function getBuiltinModelProviderPreset(id: string) {
  return BUILTIN_MODEL_PROVIDER_PRESETS.find((preset) => preset.id === id) ?? null;
}

function normalizeProviderModels(models: unknown, fallback: string[] = [], providerId = ''): string[] {
  if (!Array.isArray(models)) return [...fallback];
  const ids = new Set<string>();
  for (const model of models) {
    if (typeof model !== 'string') continue;
    let trimmed = model.trim();
    if (providerId === 'deepseek') {
      const normalized = trimmed.toLowerCase();
      if (normalized === 'deepseek-v4-flash' || normalized === 'deepseek-chat' || normalized === 'deepseek-reasoner') {
        trimmed = 'deepseek-flash';
      }
    }
    if (trimmed) ids.add(trimmed);
  }
  return [...ids].sort((a, b) => a.localeCompare(b));
}

function shouldUseOpenAiResponses(id: string, baseUrl: string, endpointFormat: string): boolean {
  if (id !== 'openai' || endpointFormat !== 'chat_completions') return false;
  try {
    return new URL(baseUrl).hostname.toLowerCase() === 'api.openai.com';
  } catch {
    return false;
  }
}

interface ProviderProfile {
  id: string;
  name: string;
  apiKey: string;
  baseUrl: string;
  endpointFormat: string;
  models: string[];
}

function defaultModelProviderProfile(
  apiKey: string,
  baseUrl: unknown,
  id = DEFAULT_MODEL_PROVIDER_ID,
  name = getBuiltinModelProviderPreset(DEFAULT_MODEL_PROVIDER_ID)?.name ?? DEFAULT_MODEL_PROVIDER_NAME,
  models = getBuiltinModelProviderPreset(DEFAULT_MODEL_PROVIDER_ID)?.models ?? [],
  endpointFormat = getBuiltinModelProviderPreset(id)?.endpointFormat ?? 'chat_completions'
): ProviderProfile {
  return {
    id,
    name,
    apiKey: apiKey.trim(),
    baseUrl: id === 'custom' ? String(baseUrl || '').trim() : normalizeDeepseekBaseUrl(baseUrl),
    endpointFormat,
    models: [...models]
  };
}

function normalizeModelProviderProfile(input: unknown): ProviderProfile | null {
  const rec = (input ?? {}) as Record<string, unknown>;
  const id = normalizeModelProviderId(rec['id']);
  if (!id) return null;
  const preset = getBuiltinModelProviderPreset(id);
  const name = typeof rec['name'] === 'string' && rec['name'].trim() ? rec['name'].trim() : preset?.name ?? id;
  const baseUrl = typeof rec['baseUrl'] === 'string' && rec['baseUrl'].trim()
    ? normalizeDeepseekBaseUrl(rec['baseUrl'])
    : preset?.baseUrl ?? DEFAULT_DEEPSEEK_BASE_URL;
  const models = normalizeProviderModels(rec['models'], preset?.models, id);
  const configured = typeof rec['endpointFormat'] === 'string' && rec['endpointFormat'].trim()
    ? rec['endpointFormat'].trim()
    : preset?.endpointFormat ?? 'chat_completions';
  const endpointFormat = shouldUseOpenAiResponses(id, baseUrl, configured) ? 'responses' : configured;
  return {
    id,
    name,
    apiKey: typeof rec['apiKey'] === 'string' ? rec['apiKey'].trim() : '',
    baseUrl,
    endpointFormat,
    models
  };
}

/** Packaged-main `normalizeModelProviderSettings` (directory assembly only). */
function getModelProviderSettings(settings: Record<string, unknown>): { apiKey: string; baseUrl: string; providers: ProviderProfile[] } {
  const input = (settings['provider'] ?? {}) as Record<string, unknown>;
  const apiKey = typeof input['apiKey'] === 'string' ? input['apiKey'].trim() : '';
  const baseUrl = typeof input['baseUrl'] === 'string' && input['baseUrl'].trim()
    ? normalizeDeepseekBaseUrl(input['baseUrl'])
    : DEFAULT_DEEPSEEK_BASE_URL;
  const rawProviders = Array.isArray(input['providers']) ? input['providers'] : [];
  const providersById = new Map<string, ProviderProfile>();
  const defaultProvider = defaultModelProviderProfile(apiKey, baseUrl);
  for (const preset of BUILTIN_MODEL_PROVIDER_PRESETS) {
    providersById.set(
      preset.id,
      preset.id === DEFAULT_MODEL_PROVIDER_ID
        ? defaultProvider
        : defaultModelProviderProfile('', preset.baseUrl, preset.id, preset.name, preset.models, preset.endpointFormat)
    );
  }
  for (const rawProvider of rawProviders) {
    const provider = normalizeModelProviderProfile(rawProvider);
    if (!provider) continue;
    providersById.set(
      provider.id,
      provider.id === DEFAULT_MODEL_PROVIDER_ID ? { ...defaultProvider, ...provider, apiKey, baseUrl } : provider
    );
  }
  return { apiKey, baseUrl, providers: [...providersById.values()] };
}

function isVersionSegment(segment: string): boolean {
  const s = segment.toLowerCase();
  if (s === 'beta') return true;
  return /^v\d+$/i.test(segment);
}

function unversionedBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  const slash = trimmed.lastIndexOf('/');
  if (slash < 0) return trimmed;
  const seg = trimmed.slice(slash + 1);
  if (isVersionSegment(seg)) return trimmed.slice(0, slash);
  return trimmed;
}

function upstreamOpenAiModelsUrl(baseUrl: string): string {
  let versioned = baseUrl.trim().replace(/\/+$/, '');
  const seg = versioned.split('/').pop() ?? '';
  if (!isVersionSegment(seg)) versioned = `${versioned}/v1`;
  if (versioned.toLowerCase().endsWith('/beta')) {
    versioned = `${unversionedBaseUrl(baseUrl.trim())}/v1`;
  }
  return `${versioned.replace(/\/+$/, '')}/models`;
}

function isSelectableConversationModel(modelId: string): boolean {
  const id = modelId.trim().toLowerCase();
  if (!id) return false;
  return !/(^|[-_/.])(embedding|rerank|moderation|whisper|tts|speech|transcrib|realtime|audio|image|dall-e|sora|video|ocr)([-_/.]|$)/.test(id)
    && !/^(babbage|davinci)-/.test(id)
    && !id.includes('computer-use');
}

async function fetchModelsForEndpoint(
  baseUrl: string,
  apiKey: string,
  options: { providerId?: string; endpointFormat?: string; headers?: Record<string, string> },
  assertOutbound: (url: string) => Promise<void>
): Promise<{ ok: boolean; modelIds?: string[]; message?: string }> {
  const key = apiKey.trim();
  if (!key) return { ok: false, message: 'Missing API key; cannot query upstream /v1/models.' };
  const base = baseUrl.trim();
  if (!base) return { ok: false, message: 'Missing base URL; cannot query upstream /v1/models.' };
  const google = options.endpointFormat?.trim() === 'google';
  const headers: Record<string, string> = { accept: 'application/json', ...options.headers };
  if (google) headers['x-goog-api-key'] = key;
  else headers.authorization = `Bearer ${key}`;
  if (!google && (options.endpointFormat?.trim() === 'messages' || options.providerId?.trim() === 'claude')) {
    headers['x-api-key'] = key;
    headers['anthropic-version'] = '2023-06-01';
  }
  try {
    const url = google ? `${base.replace(/\/+$/, '')}/models` : upstreamOpenAiModelsUrl(base);
    await assertOutbound(url);
    const res = await fetch(url, { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(UPSTREAM_MODELS_TIMEOUT_MS) });
    const text = await res.text();
    if (!res.ok) return { ok: false, message: `Models request failed (${res.status})` };
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, message: 'Upstream /v1/models returned non-JSON body.' };
    }
    const data = (parsed as Record<string, unknown> | null)?.[google ? 'models' : 'data'];
    if (!Array.isArray(data)) return { ok: false, message: 'Upstream model list is missing.' };
    const ids = new Set<string>();
    for (const row of data) {
      if (!row || typeof row !== 'object') continue;
      if (google && (!Array.isArray(row.supportedGenerationMethods) || !row.supportedGenerationMethods.includes('generateContent'))) continue;
      const value = google ? row.name : row.id;
      if (typeof value !== 'string') continue;
      const id = (google ? value.replace(/^models\//, '') : value).trim();
      if (id) ids.add(id);
    }
    const sorted = [...ids].filter((id) => isSelectableConversationModel(id)).sort((a, b) => a.localeCompare(b));
    if (sorted.length === 0) return { ok: false, message: 'Upstream returned an empty model list.' };
    return { ok: true, modelIds: sorted };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

/** Packaged-main `fetchUpstreamModelIds` (settings slots -> live groups). */
async function fetchUpstreamModelIds(
  settings: Record<string, unknown>,
  assertOutbound: (url: string) => Promise<void>
): Promise<{ ok: boolean; modelIds: string[]; modelGroups: ModelGroup[] }> {
  const configured = getModelProviderSettings(settings).providers.filter(
    (provider) => provider.apiKey.trim() && provider.baseUrl.trim()
  );
  if (configured.length === 0) return { ok: false, modelIds: [], modelGroups: [] };
  const results = await Promise.all(
    configured.map(async (provider) => ({
      provider,
      result: await fetchModelsForEndpoint(provider.baseUrl, provider.apiKey, {
        providerId: provider.id,
        endpointFormat: provider.endpointFormat
      }, assertOutbound)
    }))
  );
  const modelGroups: ModelGroup[] = [];
  for (const { provider, result } of results) {
    if (result.ok && result.modelIds?.length) {
      modelGroups.push({ providerId: provider.id, label: provider.name, modelIds: result.modelIds });
    }
  }
  if (modelGroups.length === 0) return { ok: false, modelIds: [], modelGroups: [] };
  const ordered = new Set<string>(['auto']);
  for (const group of modelGroups) for (const id of group.modelIds) ordered.add(id);
  const tail = [...ordered].filter((id) => id !== 'auto').sort((a, b) => a.localeCompare(b));
  return { ok: true, modelIds: ['auto', ...tail], modelGroups };
}

/**
 * Project the runtime's model catalog into the composer's expected shape.
 * Tolerant on purpose: the runtime envelope carries several candidate fields
 * (`models`, `entries`, `providers`), and an empty pick list disables the
 * composer, so we accept any of them rather than guessing one.
 */
export function shapeModelCatalog(raw: unknown): { ok: boolean; modelIds: string[]; modelGroups: ModelGroup[] } {
  const ids = new Set<string>();
  const groups: ModelGroup[] = [];
  const body = (raw ?? {}) as Record<string, unknown>;

  const pushIds = (value: unknown): string[] => {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    for (const item of value) {
      if (typeof item === 'string' && item.trim()) out.push(item.trim());
      else if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const id = rec['id'] ?? rec['model'] ?? rec['name'];
        if (typeof id === 'string' && id.trim()) out.push(id.trim());
      }
    }
    return out;
  };

  const fromEntries = pushIds(body['entries'] ?? body['modelIds'] ?? body['models']);
  for (const id of fromEntries) ids.add(id);

  const providers = Array.isArray(body['providers']) ? body['providers'] : [];
  for (const provider of providers) {
    if (!provider || typeof provider !== 'object') continue;
    const rec = provider as Record<string, unknown>;
    const providerId = typeof rec['id'] === 'string' ? rec['id'] : typeof rec['providerId'] === 'string' ? rec['providerId'] : '';
    const modelIds = pushIds(rec['models'] ?? rec['modelIds']);
    if (modelIds.length === 0) continue;
    for (const id of modelIds) ids.add(id);
    groups.push({
      providerId,
      label: typeof rec['name'] === 'string' ? rec['name'] : providerId || 'models',
      modelIds
    });
  }

  // A single curated catalog (info.models) is the last resort.
  const models = body['models'];
  if (typeof models === 'object' && models !== null && !Array.isArray(models)) {
    const info = models as Record<string, unknown>;
    const curated = pushIds(info['entries'] ?? [info['primary'], info['pro'], info['flash']]);
    for (const id of curated) ids.add(id);
    if (groups.length === 0 && curated.length > 0) {
      groups.push({ providerId: '', label: 'models', modelIds: curated });
    }
  }

  const modelIds = [...ids];
  return { ok: modelIds.length > 0, modelIds, modelGroups: groups };
}

function showTurnComplete(payload: unknown, viewReminder?: () => Promise<void>): boolean {
  const p = (payload ?? {}) as { title?: unknown; body?: unknown; eventId?: unknown };
  // Imported lazily to keep this module import-light and testable.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Notification } = require('electron') as typeof import('electron');
  if (!Notification.isSupported()) return false;
  const notification = new Notification({
    title: typeof p.title === 'string' ? p.title : 'Juscite',
    body: typeof p.body === 'string' ? p.body : '本轮回复已完成'
  });
  // P08-W02（A0423）：仅 payload 带 eventId 且调用方给了回执闭包时挂 click 监听
  //（单条点击=该期限全部未查看投递收敛 + 跳转定位在插件/渲染侧承接）；回执失败
  // 记日志不落账（投递保持未查看，不把失败伪报已读）。无 eventId 的通知行为不变。
  if (typeof p.eventId === 'string' && p.eventId !== '' && typeof viewReminder === 'function') {
    notification.once('click', () => {
      viewReminder().catch((error: unknown) => {
        console.error('[notification] 提醒已读回执失败（投递保持未查看）：', error);
      });
    });
  }
  notification.show();
  return true;
}
