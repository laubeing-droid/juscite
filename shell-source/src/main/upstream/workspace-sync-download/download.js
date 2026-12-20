'use strict';
/**
 * 外站链接打开前先发一次 GET 看响应头，和浏览器新开标签时的判定一致：
 * 会被下载的（Content-Disposition: attachment / docx、zip 这类显示不了的类型）→ 客户端「另存为」，
 * 直接把这次响应的正文写盘（不再发第二次请求）；能直接显示的（网页、PDF、图片、文本）→ 中止，照旧交给系统浏览器。
 * 带上 Referer：部分 OSS 桶（share-file.zhiexa.com）开了防盗链，不带就 403。
 */
const fs = require('fs');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const INLINE_TYPE = /^(text\/|image\/|video\/|audio\/|application\/(pdf|json|xml|xhtml\+xml|javascript)\b)/;

function isDownloadResponse(headers) {
  const disposition = String(headers.get('content-disposition') || '').trim().toLowerCase();
  if (disposition.startsWith('attachment')) return true;
  const type = String(headers.get('content-type') || '').trim().toLowerCase();
  return !!type && !INLINE_TYPE.test(type);
}

/** 是要下载的文件 → 返回尚未读正文的 Response；否则（含失败 / 等响应头超时）→ null */
async function fetchIfDownload(fetchFn, url, { referrer = '', timeoutMs = 5000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { signal: ctrl.signal, headers: referrer ? { Referer: referrer } : {} });
    if (res.ok && isDownloadResponse(res.headers)) return res;
    ctrl.abort();
    return null;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * net.request 版 fetch。不用 session.fetch：响应头里有非 Latin-1 字符（OSS 的 filename="AI 类案报告.docx"）时，
 * 它在主进程抛未捕获异常。这里把头值按字节转成 latin1 串放进 Headers，filenameOf 再按 UTF-8 还原。
 */
function netFetcher(net, ses) {
  return (url, { signal, headers = {} } = {}) => new Promise((resolve, reject) => {
    const req = net.request({ url, session: ses, redirect: 'follow' });
    for (const [k, v] of Object.entries(headers)) req.setHeader(k, v);
    if (signal) signal.addEventListener('abort', () => { req.abort(); reject(new Error('aborted')); }, { once: true });
    req.on('response', (res) => {
      const h = new Headers();
      for (const [k, v] of Object.entries(res.headers)) {
        for (const one of [].concat(v)) h.append(k, Buffer.from(String(one), 'utf8').toString('latin1'));
      }
      const empty = [204, 205, 304].includes(res.statusCode);
      resolve(new Response(empty ? null : Readable.toWeb(res), { status: res.statusCode, headers: h }));
    });
    req.on('error', reject);
    req.end();
  });
}

/** latin1 承载的 UTF-8 字节 → 原文；本来就是 Latin-1 的（不是合法 UTF-8）原样返回 */
function utf8FromLatin1(s) {
  const out = Buffer.from(s, 'latin1').toString('utf8');
  return out.includes('�') ? s : out;
}

function filenameOf(res, url) {
  const cd = utf8FromLatin1(String(res.headers.get('content-disposition') || ''));
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(cd);
  const plain = /filename\s*=\s*"?([^";]+)"?/.exec(cd);
  let name = '';
  try { name = decodeURIComponent((star || plain || [])[1] || ''); } catch (_) { name = (plain || [])[1] || ''; }
  if (!name) {
    try { name = decodeURIComponent(new URL(url).pathname.split('/').pop() || ''); } catch (_) { /* ignore */ }
  }
  return name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'download';
}

/** 正文写到 filePath（先写 .part，完成后改名）；onProgress(0..1) 仅在有 Content-Length 时回调 */
async function saveBody(res, filePath, onProgress) {
  const total = Number(res.headers.get('content-length')) || 0;
  let received = 0;
  const body = Readable.fromWeb(res.body);
  if (total && onProgress) body.on('data', (chunk) => { received += chunk.length; onProgress(received / total); });
  const part = filePath + '.part';
  try {
    await pipeline(body, fs.createWriteStream(part));
    fs.renameSync(part, filePath);
  } catch (e) {
    try { fs.unlinkSync(part); } catch (_) { /* ignore */ }
    throw e;
  }
}

module.exports = { isDownloadResponse, fetchIfDownload, filenameOf, saveBody, netFetcher };
