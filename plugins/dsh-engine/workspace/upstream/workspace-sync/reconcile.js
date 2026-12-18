'use strict';
/**
 * 工作空间同步的**纯逻辑**（无 Electron / 无 IO 依赖，可独立单测）。
 * sync.js 负责实际的 fs / HTTP，把清单喂给这里的函数决策。
 *
 * 云端 `__ws__/` 按工作文件夹分子目录（wsKey），切换文件夹各用各的，互不串文件。
 * 这里只管下行：把 AI 产出拉回本地，保留子目录。
 */
const path = require('path');
const crypto = require('crypto');

const MIME = {
  '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv',
  '.json': 'application/json', '.pdf': 'application/pdf',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.zip': 'application/zip',
};

function guessType(name) {
  return MIME[path.extname(name || '').toLowerCase()] || 'application/octet-stream';
}

/**
 * 把相对路径归一为安全的 posix 相对路径；非法（.. 穿越 / 空）→ null。
 * 与后端 core.workspace.sanitize_ws_relpath 同口径，客户端也校验一次防越权读盘。
 */
function sanitizeRelpath(rel) {
  if (!rel || typeof rel !== 'string') return null;
  const parts = [];
  for (const seg of rel.replace(/\\/g, '/').split('/')) {
    const s = seg.trim();
    if (s === '' || s === '.') continue;
    if (s === '..' || s.includes('\0')) return null;
    parts.push(s);
  }
  return parts.join('/') || null;
}

/**
 * 工作文件夹的完整路径 → 云端子目录名：归一后路径的 8 位哈希。只用哈希，用户电脑上的目录名不进提示词 / 会话记录。
 * 只在客户端算，后端只校验形状（core.workspace.ws_key_from_header）。只有 Windows 不分大小写。
 */
function wsKey(absPath, platform = process.platform) {
  let p = String(absPath || '').normalize('NFC');
  if (platform === 'win32') p = p.toLowerCase();
  return crypto.createHash('sha1').update(p).digest('hex').slice(0, 8);
}

/** 形如 wsKey 的产出：区分产物卡片 ws_path 的 key 段与老卡片的子目录名 */
function isWsKey(seg) {
  return /^[0-9a-f]{8}$/.test(String(seg || ''));
}

/**
 * 下行决策（纯函数）：云端变了的文件（/api/workspace/changes 的结果）哪些要落到本地。
 * 版本只看 ETag —— 同步记录里的 etag 与远端此刻的不同 = 云端变了；拿不到 ETag 的不动。
 * 有记录而本地没有 = 用户删的：云端没变就不拉回来，云端又变了（AI 重新保存）照常下载。
 * 不是产出的（取过的文件、AI 的临时文件）只在有记录时比。
 */
function planDownloads(remote, synced) {
  const rec = synced || {};
  const out = [];
  for (const r of remote || []) {
    if (!r || !r.relpath || !r.etag) continue;
    const s = rec[r.relpath];
    if (s && s.etag ? s.etag !== r.etag : r.output) out.push(r);
  }
  return out;
}

/**
 * 路径 → 最后一段目录/文件名，**两种分隔符都认**（不依赖 process.platform）。
 *
 * 不用 `path.basename`：它按**当前进程**的平台切分，于是在 Linux 的 CI 上
 * `basename('C:\\Users\\x\\合同')` 原样返回整条路径 —— 测不出 Windows 的真实
 * 行为，而这个值是要进 system prompt 的。非字符串 / 空 → 空串（调用方据此
 * 不发 root_name，后端回落旧措辞）。
 *
 * ⚠️ 代价：POSIX 上 `\` 是合法文件名字符，所以一个真的叫 `a\b` 的 mac 文件夹
 * 会被报成 `b`。两害相权取轻 —— 这个值只用来在提示词里称呼文件夹（"你把「X」设成了
 * 工作空间"），叫错一个极罕见的名字，好过在 Windows 上把整条 `C:\Users\…` 打进
 * 对话（那是 localfs.js 模块头明令要避免的）。
 */
function baseNameOf(p) {
  if (!p || typeof p !== 'string') return '';
  var t = p.replace(/[\\/]+$/, '');
  var i = Math.max(t.lastIndexOf('/'), t.lastIndexOf('\\'));
  return i >= 0 ? t.slice(i + 1) : t;
}

module.exports = {
  baseNameOf, MIME, guessType, sanitizeRelpath, planDownloads, wsKey, isWsKey };
