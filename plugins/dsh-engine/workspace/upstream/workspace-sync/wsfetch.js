'use strict';
/**
 * 把本地文件取进沙箱（fetch_workspace_files）的判定与上传。
 *
 * 要不要传看两样：本地内容哈希、云端对象的 ETag，都与上次同步时的记录比。
 * ETag 只用来比「变没变」，不当内容哈希用（分片写入的对象 ETag 不是 MD5）。
 */
const fs = require('fs');
const http = require('http');
const https = require('https');
const crypto = require('crypto');

const PUT_RETRIES = 2;
const PUT_IDLE_MS = 60000;   // 连接这么久没有任何收发就算断了

/** 沙箱里这个工作文件夹的目录（与后端 core.workspace.ws_dir 一致）；root 由服务端随调用下发（local.ws_root） */
const sandboxDir = (key, root) => `${String(root || '/mnt/workspace/__ws__').replace(/\/+$/, '')}/${key}/`;

const normEtag = (e) => String(e || '').replace(/"/g, '').toUpperCase();

/**
 * 没有同步记录时以用户电脑上的为准：AI 的产出在取文件之前已由下行落到本地并记下，
 * 剩下的云端同名对象不是从这台电脑取过去的，直接覆盖（调用方告诉模型）。
 * @param rec   同步记录 { hash, etag } | undefined
 * @param hash  本地文件此刻的哈希
 * @param cloud 云端现状 { etag } | null（云端没有）| undefined（服务端没查到，不能当成没有）
 * @returns 'upload' | 'current' | 'conflict' | 'unknown'
 */
function decide(rec, hash, cloud) {
  if (cloud === undefined) return 'unknown';
  if (!cloud || !rec || !rec.etag || !rec.hash) return 'upload';
  const cloudSame = normEtag(cloud.etag) === normEtag(rec.etag);
  const localSame = hash === rec.hash;
  if (cloudSame) return localSame ? 'current' : 'upload';
  return localSame ? 'current' : 'conflict';
}

function hashFile(abs) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(abs).on('error', reject).on('data', (d) => h.update(d))
      .on('end', () => resolve(h.digest('hex')));
  });
}

const hashBuffer = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** mtime 与大小都没变就沿用记录里的哈希，不重读文件 */
async function localHash(abs, st, rec) {
  if (rec && rec.hash && rec.mtimeMs === st.mtimeMs && rec.size === st.size) return rec.hash;
  return hashFile(abs);
}

function putOnce(url, abs, size, contentType, onProgress, signal, opts = {}) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) { reject(new Error('已停止')); return; }
    const u = new URL(url);
    const run = () => {
      const headers = { 'Content-Type': contentType, 'Content-Length': size };
      if (opts.ifMatch) headers['If-Match'] = opts.ifMatch;
      const req = (u.protocol === 'https:' ? https : http).request(u, { method: 'PUT', headers }, (res) => {
      res.resume();
      res.on('error', reject);
      res.on('aborted', () => reject(new Error('PUT OSS 连接中断')));
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(normEtag(res.headers.etag));
        else reject(new Error('PUT OSS HTTP ' + res.statusCode));
      });
    });
    req.on('error', reject);
    req.setTimeout(PUT_IDLE_MS, () => req.destroy(new Error('PUT OSS 超时')));
    const onAbort = () => req.destroy(new Error('已停止'));
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
      req.on('close', () => signal.removeEventListener('abort', onAbort));
    }
    let sent = 0;
    const rs = fs.createReadStream(abs);
    rs.on('error', (e) => req.destroy(e));
    req.on('close', () => rs.destroy());
    // 读到的字节数与 Content-Length 对不上（上传途中文件变了）：立刻断开，不等 OSS 空等超时
    const changed = () => req.destroy(new Error('文件在上传过程中变了'));
    rs.on('data', (d) => {
      sent += d.length;
      if (sent > size) changed();
      else if (onProgress) onProgress(sent, size);
    });
    rs.on('end', () => { if (sent < size) changed(); });
    rs.pipe(req);
    };
    if (typeof opts.authorize === 'function') {
      Promise.resolve().then(() => opts.authorize(u.hostname)).then(() => {
        if (signal && signal.aborted) { reject(new Error('已停止')); return; }
        try { run(); } catch (e) { reject(e); }
      }, reject);
    } else {
      try { run(); } catch (e) { reject(e); }
    }
  });
}

/**
 * 边读边传，返回 { etag: 云端新 ETag, size: 实际传上去的大小 }；停止了不重试。
 * 失败或传完后文件大小变了：重新 stat，按新大小整文件重传。
 * 最后一次传成功但大小又变了：收下这个 ETag，记录里的 mtime 已对不上，下一轮回推会再传。
 */
async function putFile(url, abs, size, contentType, onProgress, signal, opts = {}) {
  for (let i = 0; ; i++) {
    let etag = null;
    try { etag = await putOnce(url, abs, size, contentType, onProgress, signal, opts); }
    catch (e) { if (i >= PUT_RETRIES || (signal && signal.aborted)) throw e; }
    const cur = (await fs.promises.stat(abs)).size;
    if (etag !== null && (cur === size || i >= PUT_RETRIES)) return { etag, size };
    size = cur;
  }
}

module.exports = { decide, hashFile, hashBuffer, localHash, putFile, normEtag, sandboxDir };
