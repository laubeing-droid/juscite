'use strict';
/**
 * 本机路径名的归一与合法性校验 —— `core/pathnorm.py` 的**逐条对译**。
 *
 * 为什么同一套规则要写两遍、以及每条规则挡的是什么，全在 `core/pathnorm.py` 的模块头里
 * （那是唯一真源，别在这里重复一遍让两份注释慢慢漂开）。这里只记两侧共同的纪律：
 *
 *   **两份实现之间唯一的合同是 `test/fixtures/pathnorm_vectors.json`。**
 *   改任一侧的规则都要往那张表里加一条 —— 否则那次改动只在一个进程里生效，
 *   表现是「服务端拦了、客户端放行了」（或反过来），且不报错。
 *
 * 护栏：`desktop/test/pathnorm.test.mjs` 与 `tests/unit/test_pathnorm.py` 各跑一遍同一张表。
 *
 * ⚠️ **两种严格度**（`MODE_NEW` / `MODE_EXISTING`）：为什么要分、哪条判据归哪一类、
 * 以及"尾随点/空格"里为什么有一条必须留在安全类里，全在 `core/pathnorm.py` 模块头 ③。
 * 这里只重复那条最容易被绕过去的纪律：**默认值是严格的那个**，忘了传参数会变严、
 * 不会变松；宽松必须是每个调用点显式写出来的一次选择。
 */

/** Windows 上不允许出现在文件名里的字符（`/` 由分段负责）。 */
const WIN_BAD_CHARS = '<>:"\\|?*';

/** Windows 保留设备名（剥掉扩展名后比）。 */
const WIN_RESERVED = new Set(
  ['con', 'prn', 'aux', 'nul']
    .concat([1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => 'com' + i))
    .concat([1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => 'lpt' + i))
);

const MAX_SEGMENT_CHARS = 120;
const MAX_SEGMENTS = 32;

/** 严格度（见 core/pathnorm.py 模块头 ③）。**一个参数，不是两个函数。** */
const MODE_NEW = 'new';            // 模型新造的名字：安全类 + 卫生类全查
const MODE_EXISTING = 'existing';  // 指向磁盘上已存在的东西：只查安全类
const MODES = [MODE_NEW, MODE_EXISTING];

/**
 * 模式名拼错是**代码写错了**，不是"路径不合法" —— 所以抛的错**不带** `PathRejected`
 * 这个 name。调用方（splitLocal / locate）只吞 PathRejected，于是拼错会一路冒到测试
 * 里；长得一样的话它会被吞成一句"路径有问题"回给模型，真正的原因没人看得见。
 */
function checkMode(mode) {
  if (MODES.indexOf(mode) < 0) {
    throw new Error('未知的路径严格度 ' + JSON.stringify(mode) + '，只能是 ' + MODES.join(' / '));
  }
  return mode;
}

/** 抛出的错误带 `reason`（一句可以直接回给模型的中文），与 Python 侧 PathRejected 同形。 */
function rejected(reason) {
  const e = new Error(reason);
  e.name = 'PathRejected';
  e.reason = reason;
  return e;
}

/** Unicode NFC 归一。**只用于比较**，不用于落盘（APFS 上拿 NFC 串去 rename NFD 的文件会 ENOENT）。 */
function nfc(s) {
  if (typeof s !== 'string') return '';
  return s.normalize('NFC');
}

/** Win32 落盘时会做的那次静默剥离：去掉尾部的点与空格。 */
function winTrim(seg) {
  return String(seg == null ? '' : seg).replace(/[ .]+$/, '');
}

/** 校验单个路径段，返回**原串**；不合法则抛。`mode` 默认 `MODE_NEW`（严格）。 */
function checkSegment(seg, mode) {
  const m = checkMode(mode === undefined ? MODE_NEW : mode);
  if (typeof seg !== 'string' || !seg) throw rejected('路径里有空的一段');

  // ── 安全类：两种模式都查。这些是真正的越权面，与"名字好不好看"无关 ──
  if (seg === '.' || seg === '..') throw rejected('路径不能包含 `.` 或 `..`');
  if (seg.indexOf('\0') >= 0) throw rejected('路径里含 NUL 字符');
  for (let i = 0; i < seg.length; i++) {
    if (seg.charCodeAt(i) < 32) throw rejected('路径里含控制字符');
  }
  const trimmed = winTrim(seg);
  // ⚠️ 这一条**不能**跟着下面的"尾随点/空格"一起划进卫生类：`.. ` 剥完是空串，
  //    而 Win32 会把它当成真正的 `..` —— 那是目录穿越，不是名字不好看。
  if (!trimmed) {
    throw rejected('路径里有只由点和空格组成的一段（`' + seg + '`）—— Windows 会把它剥成 '
      + '`.` 或 `..`，那是一次目录穿越');
  }

  // 这条路径指向的是**磁盘上已经存在**的东西：下面全是卫生类，对它毫无意义
  // （文件已经在那儿了，拒不拒绝都不改变这个事实，只是让用户用不了它）。
  if (m === MODE_EXISTING) return seg;

  // ── 卫生类：只在"模型新造这个名字"时查 ──
  const bad = [];
  for (const c of WIN_BAD_CHARS) if (seg.indexOf(c) >= 0) bad.push('`' + c + '`');
  if (bad.length) {
    throw rejected('文件名里不能有 ' + bad.sort().join('、') + ' 这类字符（Windows 上不允许）');
  }
  // ⚠️ 用 [...seg].length 而不是 seg.length：JS 的 length 是 UTF-16 码元数，
  //    emoji 与部分汉字占两个码元，按它算会把合法名字判长。Python 侧 len() 数的是码点。
  if ([...seg].length > MAX_SEGMENT_CHARS) {
    throw rejected('文件名过长（超过 ' + MAX_SEGMENT_CHARS + ' 个字符）');
  }

  if (trimmed !== seg) {
    throw rejected('文件名不能以点或空格结尾（`' + seg + '`）—— Windows 会把它们悄悄去掉，'
      + '落到磁盘上的会是另一个名字');
  }

  const stem = trimmed.split('.')[0].toLowerCase();
  if (WIN_RESERVED.has(stem)) {
    throw rejected('`' + seg + '` 是 Windows 的保留设备名，不能用作文件名');
  }
  return seg;
}

/**
 * 把工作文件夹里的相对路径归一成 `a/b/c`，逐段校验。空串 = 工作文件夹根。
 *
 * `mode` 默认 `MODE_NEW`（严格）。调用点分工与 Python 侧逐条一致，钉在向量表的
 * `norm_relpath[].new` / `.existing` 两列上；分工本身写在 `core/pathnorm.py` 的
 * `norm_relpath` docstring 里（那是唯一真源）。
 */
function normRelpath(rel, mode) {
  const m = checkMode(mode === undefined ? MODE_NEW : mode);
  if (rel == null) return '';
  if (typeof rel !== 'string') throw rejected('路径必须是字符串');
  const s = rel.replace(/\\/g, '/').trim();
  if (!s) return '';
  if (s.indexOf('\0') >= 0) throw rejected('路径里含 NUL 字符');
  if (s.startsWith('/')) throw rejected('这里要的是本地工作空间里的相对路径（如 `合同/甲方.docx`），不是绝对路径');
  if (s.length >= 2 && s[1] === ':' && /[a-zA-Z]/.test(s[0])) {
    throw rejected('这里要的是本地工作空间里的相对路径（如 `合同/甲方.docx`），不能带盘符');
  }
  const segs = s.split('/').filter((x) => x !== '' && x !== '.');
  if (!segs.length) return '';
  if (segs.length > MAX_SEGMENTS) {
    throw rejected('路径层级过深（超过 ' + MAX_SEGMENTS + ' 层）');
  }
  for (const seg of segs) checkSegment(seg, m);
  return segs.join('/');
}

/** 取归一后的扩展名（含点、小写）；无扩展名返回空串。 */
function extOf(rel) {
  if (typeof rel !== 'string' || !rel) return '';
  const parts = rel.replace(/\\/g, '/').split('/');
  const name = winTrim(parts[parts.length - 1]);
  const i = name.lastIndexOf('.');
  if (i <= 0) return '';
  return name.slice(i).toLowerCase();
}

/** 两条相对路径字面上是不是同一个（NFC 归一后比较，**不折叠大小写**）。 */
function sameRelpath(a, b) {
  return nfc(a || '') === nfc(b || '');
}

module.exports = {
  nfc, winTrim, checkSegment, normRelpath, extOf, sameRelpath,
  MAX_SEGMENT_CHARS, MAX_SEGMENTS, WIN_RESERVED,
  MODE_NEW, MODE_EXISTING, MODES,
};
