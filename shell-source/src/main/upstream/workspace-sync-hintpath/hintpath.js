'use strict';
/**
 * “本地路径智能拦截”的**纯逻辑**（无 Electron、fs 由外部注入，可独立单测）。
 *
 * 背景：桌面客户端用户常常不知道"云端 AI 读不到本机文件"，直接把
 *   C:\Users\小明\报告.docx  这样的本地路径打进对话框让 AI 看 —— AI 永远读不到。
 * 正确做法是把文件所在文件夹设为“工作空间”。本模块负责两件纯逻辑：
 *   1) detectLocalPath(text)：从用户消息里嗅出一个本地路径（Win / UNC / macOS / Linux），
 *      带 URL 防误判（http:// 里的 `p://` 不算盘符）。
 *   2) resolveHint(raw, ops)：把用户粘进来的（可能后面还跟着中文指令的）路径串，
 *      借注入的 fs 探测，解析成一个"确实存在的目录"当工作空间根 —— 命中文件用其父目录，
 *      命中目录直接用，带尾随指令时逐词回退，都找不到再逐级上溯到最近的存在目录。
 *
 * main.js 用真实 fs/path 包一层 IPC；desktop/test/hintpath.test.mjs 用假 fs 覆盖各分支。
 * 注意：本壳里路径嗅探在主进程做（main.js resolveHintInMessage，由 chat-intercept 在代理层调用），SPA 无副本。
 *       改这里的正则时请同步改那边（那边只做嗅探，不落盘）。
 */

// 路径起点前必须是"边界"（行首 / 空白 / 常见引号括号），否则 URL 里的 `://`（例如
// http:// 的 `p://`）会被误当成盘符路径。捕获组一路吃到行尾最后一个非空白字符 ——
// 尾部可能夹带用户的中文指令，交给 resolveHint 逐词回退清理，嗅探阶段不必精确切断。
const _BOUND = "(?:^|[\\s\"'`([{<>，。、：:])";
const RE_WIN = new RegExp(_BOUND + '([A-Za-z]:[\\\\/][^\\r\\n]*\\S)');
const RE_UNC = new RegExp(_BOUND + '(\\\\\\\\[^\\r\\n]*\\S)');
const RE_NIX_HOME = new RegExp(_BOUND + '(~\\/[^\\r\\n]*\\S)');
// macOS / Linux 绝对路径：限定常见顶层目录，避免把 "2024/07/22" "24/7" 这类误判成路径。
const RE_NIX_ABS = new RegExp(
  _BOUND +
  '(\\/(?:Users|home|Volumes|private|mnt|media|srv|opt|Applications|Desktop|Documents|Downloads|Library)\\/[^\\r\\n]*\\S)'
);

/**
 * 从文本里嗅出第一个本地路径。返回 { raw }（原样、含可能的尾随指令）或 null。
 * 纯字符串判断，不碰文件系统。
 */
function detectLocalPath(text) {
  if (!text || typeof text !== 'string') return null;
  for (const re of [RE_WIN, RE_UNC, RE_NIX_HOME, RE_NIX_ABS]) {
    const m = text.match(re);
    if (m && m[1]) return { raw: m[1].trim() };
  }
  return null;
}

/**
 * 把一个（可能带尾随指令 / 首尾引号的）路径串解析为"真实存在的目录"。
 *   ops = { exists(p), isFile(p), isDir(p), dirname(p) } —— 由调用方用真实 fs/path 注入。
 * 返回 { dir, file } —— dir = 要设为工作空间的目录，file = 命中的具体文件（无则 null）；
 * 全都探测不到返回 null（调用方据此回退到手动选文件夹）。
 */
function resolveHint(raw, ops) {
  let s = String(raw || '').trim().replace(/^["'`]+|["'`]+$/g, '').trim();
  if (!s) return null;

  // ① 逐词从尾部回退：先整串探测，不存在就砍掉最后一个空白分隔的词再探测。
  //    这样 "C:\a\报告.docx 帮我翻译" 会在砍掉尾随指令后命中真正的文件，
  //    同时路径中间的空格（如 "My Documents"）因只从尾部砍而得以保留。
  let cur = s;
  for (let i = 0; i < 12 && cur; i++) {
    if (ops.exists(cur)) {
      if (ops.isFile(cur)) return { dir: ops.dirname(cur), file: cur };
      if (ops.isDir(cur)) return { dir: cur, file: null };
    }
    const idx = cur.search(/\s+\S+$/);
    if (idx <= 0) break;
    cur = cur.slice(0, idx).replace(/\s+$/, '');
  }

  // ② 都不命中：从（去掉尾随词后的）路径的父目录起逐级上溯，取最近的存在目录。
  const base = s.replace(/\s+\S+$/, '').replace(/\s+$/, '') || s;
  let d = ops.dirname(base);
  for (let i = 0; i < 24 && d; i++) {
    const parent = ops.dirname(d);
    if (ops.exists(d) && ops.isDir(d)) return { dir: d, file: null };
    if (parent === d) break; // 到达根
    d = parent;
  }
  return null;
}

/** 是否文件系统根（C:\ / D:\ / /）—— 不允许把整个盘设成工作空间。 */
function isFsRoot(d, dirname) {
  if (!d) return true;
  try {
    if (dirname(d) === d) return true;
  } catch (_) { /* ignore */ }
  return /^[A-Za-z]:[\\/]?$/.test(d) || d === '/';
}

module.exports = { detectLocalPath, resolveHint, isFsRoot };
