/**
 * 外链下载另存为（P11-W52 / A0933）。
 *
 * 来源登记（许可义务，见 plugins/dsh-engine/PROVENANCE.md）：
 * - 来源仓库：juscite-workspace-syncAI-261206-v1.2.3（UNLICENSED；照搬依据业主 2026-12-08
 *   照搬决定，条款照记，不得标 MIT 或其他宽许可）
 * - 原文件：source/src/download.js（93 行原件逐字节留存于
 *   shell-source/src/main/upstream/workspace-sync-download/download.js）
 * - 原算法逐函数保留：isDownloadResponse（判型闭集正则不变）/fetchIfDownload
 *   （探测超时 5s、失败归 null）/utf8FromLatin1（latin1 承载 UTF-8 还原）/filenameOf
 *   （filename* 中文优先、plain、URL 回退、非法字符替换）/saveBody（.part→rename、
 *   失败删半成品、进度只真实字节——有 Content-Length 才回调）。
 * - netFetcher 的网络桥换注入 {authorize, session}（施工单 A0933）：authorize=
 *   assertRuntimeOutbound（现出站闸，本机回环天然放行），Electron.net 不复用裸
 *   redirect:'follow'（逃闸）——redirect:'manual' 手动逐跳，每一跳先 authorize
 *   再发下一跳（跳数上限 10，location 缺失即停）；下载动作携带 AbortSignal，
 *   abort 即 req.abort()（取消即停，同一请求）。
 */
import { createWriteStream, renameSync, unlinkSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Session } from 'electron';
// 注：本文件保持零相对导入（出站闸 authorize 由挂接处注入 assertRuntimeOutbound），
// 使探针可在纯 Node 下按 TS 直入加载纯函数面（同 shared/local-path-hint.ts 惯例）。

const INLINE_TYPE = /^(text\/|image\/|video\/|audio\/|application\/(pdf|json|xml|xhtml\+xml|javascript)\b)/;

/** 探测/重定向每跳的最大次数（防环；超出按非下载处理交回系统浏览器）。 */
const MAX_REDIRECT_HOPS = 10;

export function isDownloadResponse(headers: Headers): boolean {
  const disposition = String(headers.get('content-disposition') || '').trim().toLowerCase();
  if (disposition.startsWith('attachment')) return true;
  const type = String(headers.get('content-type') || '').trim().toLowerCase();
  return !!type && !INLINE_TYPE.test(type);
}

export type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<Response>;

/** 是要下载的文件 → 返回尚未读正文的 Response；否则（含失败 / 等响应头超时）→ null */
export async function fetchIfDownload(
  fetchFn: FetchLike,
  url: string,
  { referrer = '', timeoutMs = 5000 } = {},
): Promise<Response | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { signal: ctrl.signal, headers: referrer ? { Referer: referrer } : {} });
    if (res.ok && isDownloadResponse(res.headers)) return res;
    ctrl.abort();
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * net.request 版 fetch（原算法保留：头值按字节转 latin1 串放进 Headers——响应头里有
 * 非 Latin-1 字符（OSS 的 filename="AI 类案报告.docx"）时 session.fetch 会在主进程抛
 * 未捕获异常）。出站闸注入（A0933 适配）：redirect:'manual' 手动逐跳，每跳目标先过
 * authorize（现 assertRuntimeOutbound），再发下一跳；AbortSignal 取消同一请求。
 */
export function netFetcher(
  net: Pick<typeof import('electron').net, 'request'>,
  ses: Session,
  authorize: (target: string) => Promise<void>,
): FetchLike {
  return async (url, { signal, headers = {} } = {}) => {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
      await authorize(current);
      const res = await rawNetRequest(net, ses, current, { signal, headers });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        // 手动逐跳：消费完这跳的空响应体再走下一跳；无 location/超跳数当失败处理。
        void res.body?.cancel();
        if (!location || hop === MAX_REDIRECT_HOPS) throw new Error('download_redirect_exhausted');
        current = new URL(location, current).toString();
        continue;
      }
      return res;
    }
    throw new Error('download_redirect_exhausted');
  };
}

function rawNetRequest(
  net: Pick<typeof import('electron').net, 'request'>,
  ses: Session,
  url: string,
  { signal, headers = {} }: { signal?: AbortSignal; headers?: Record<string, string> },
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const req = net.request({ url, session: ses, redirect: 'manual' });
    for (const [k, v] of Object.entries(headers)) req.setHeader(k, v);
    if (signal) signal.addEventListener('abort', () => { req.abort(); reject(new Error('aborted')); }, { once: true });
    req.on('response', (res) => {
      const h = new Headers();
      for (const [k, v] of Object.entries(res.headers)) {
        for (const one of Array.isArray(v) ? v : [v]) h.append(k, Buffer.from(String(one), 'utf8').toString('latin1'));
      }
      const empty = [204, 205, 304].includes(res.statusCode);
      resolve(new Response(empty ? null : Readable.toWeb(res as unknown as import('node:stream').Readable) as ReadableStream, { status: res.statusCode, headers: h }));
    });
    req.on('error', reject);
    req.end();
  });
}

/** latin1 承载的 UTF-8 字节 → 原文；本来就是 Latin-1 的（不是合法 UTF-8）原样返回 */
export function utf8FromLatin1(s: string): string {
  const out = Buffer.from(s, 'latin1').toString('utf8');
  return out.includes('\uFFFD') ? s : out;
}

export function filenameOf(res: { headers: Headers }, url: string): string {
  const cd = utf8FromLatin1(String(res.headers.get('content-disposition') || ''));
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(cd);
  const plain = /filename\s*=\s*"?([^";]+)"?/.exec(cd);
  let name = '';
  try { name = decodeURIComponent((star || plain || [])[1] || ''); } catch { name = (plain || [])[1] || ''; }
  if (!name) {
    try { name = decodeURIComponent(new URL(url).pathname.split('/').pop() || ''); } catch { /* ignore */ }
  }
  return name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'download';
}

/** 正文写到 filePath（先写 .part，完成后改名）；onProgress(0..1) 仅在有 Content-Length 时回调，进度只真实字节 */
export async function saveBody(
  res: Response,
  filePath: string,
  onProgress?: (ratio: number) => void,
): Promise<void> {
  const total = Number(res.headers.get('content-length')) || 0;
  let received = 0;
  const body = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream);
  if (total && onProgress) body.on('data', (chunk: Buffer) => { received += chunk.length; onProgress(received / total); });
  const part = filePath + '.part';
  try {
    await pipeline(body, createWriteStream(part));
    // 只在正文完整落盘后把 .part 改名为成品——断流/取消半成品永不冒成功。
    renameSync(part, filePath);
  } catch (error) {
    try { unlinkSync(part); } catch { /* ignore */ }
    throw error;
  }
}

/** 下载任务登记面（download:reveal 的主进程侧真源）：完成才登记，ID 只增不改。 */
const completedDownloads = new Map<string, string>();
let downloadSeq = 0;

export function registerCompletedDownload(filePath: string): string {
  const id = 'dl_' + (++downloadSeq).toString(36) + '_' + Date.now().toString(36);
  completedDownloads.set(id, filePath);
  return id;
}

/** 回查真实文件存在才返回路径；登记表没有/文件已不在 = null（不猜）。 */
export function completedDownloadPath(id: string): string | null {
  const path = completedDownloads.get(String(id || ''));
  if (!path) return null;
  return path;
}

/** 按路径反查最近一条完成登记的 ID（完成通知点击「打开」用）。 */
export function findCompletedDownloadIdByPath(path: string): string | null {
  let found: string | null = null;
  for (const [id, registered] of completedDownloads) {
    if (registered === path) found = id;
  }
  return found;
}

/**
 * 外链探测→另存为全流程（主进程挂接用）：探测判型（带防盗链 Referer 回退）→
 * 是下载则经 onPickPath 让用户选保存路径（用户取消=不下载）→saveBody 落盘→
 * 登记完成 ID。非下载/探测失败返回 null（调用方照旧走系统浏览器）。
 * authorize=assertRuntimeOutbound；net=electron.net；ses=目标会话。
 */
export async function probeAndSaveExternalDownload(
  deps: {
    net: Pick<typeof import('electron').net, 'request'>;
    session: Session;
    /** 每跳出站闸（挂接处注入 assertRuntimeOutbound；回环本机天然放行）。 */
    authorize: (target: string) => Promise<void>;
    onPickPath: (suggestedName: string) => Promise<string | null>;
    onProgress?: (ratio: number) => void;
    signal?: AbortSignal;
  },
  url: string,
  referrer = '',
): Promise<{ id: string; path: string; fileName: string } | null> {
  const fetch = netFetcher(deps.net, deps.session, deps.authorize);
  const res = await fetchIfDownload(fetch, url, { referrer });
  if (!res) return null;
  const fileName = filenameOf(res, url);
  const target = await deps.onPickPath(fileName);
  if (!target) { void res.body?.cancel(); return null; }
  try {
    await saveBody(res, target, deps.onProgress);
  } catch (error) {
    void res.body?.cancel();
    throw error;
  }
  return { id: registerCompletedDownload(target), path: target, fileName };
}
