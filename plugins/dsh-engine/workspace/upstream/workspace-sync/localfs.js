'use strict';
/**
 * 本机文件访问 —— 工作文件夹内相对路径的解析、越权防护与整理（move / copy / mkdir / trash）。
 * 读写文件内容不在这里：一律经工作空间同步进沙箱处理（sync.js）。
 *
 * ## 授权模型：一个根，就是当前的工作文件夹
 *
 * AI 能碰到的本机文件 = 用户此刻选中的那个**本地工作空间**文件夹之内的文件
 * （`config.localRoots()` → `rootsplan.planRoots`，恒为 0 或 1 条）。别处一律不存在 ——
 * 不是"报错"，是根本解析不到。方向仍是白名单：新出现的路径默认
 * **不可访问**，而不是"不在黑名单里就放行"。
 *
 * ⚠️ 这里曾经是一份可以攒好几条的清单（`grantedRoots`）。为什么收成一条、以及为什么
 * 不要再加回来，写在 `rootsplan.js` 的模块头里（唯一真源）。
 *
 * 模型写的就是工作文件夹里的相对路径（`报告/a.docx`），`localconfirm.relOf` 归一后交到这里，
 * 回给模型的也是相对路径。工作文件夹之外的文件一律够不着。`roots` 仍是数组只为沿用调用签名，只取第一条。
 *
 * ## 三道防线，顺序不能换
 *
 * 1. **相对路径归一**（`splitLocal`）：拒绝 `..`、绝对路径、盘符、NUL。
 * 2. **拼接后再验一次**（`resolveInRoot`）：`path.resolve` 之后必须仍在 root 内 ——
 *    第 1 步是字符串层面的，这一步挡的是 `路径/中/带/../..` 被平台 API 重新解释的情况。
 * 3. **realpath 复核**（`realpathGuard`）：符号链接 / Windows junction 可以指到 root
 *    外面，而前两步只看路径文本、看不见链接。**这一步是唯一挡得住软链逃逸的**，
 *    所以写之前必须做，别因为"前面已经查过了"把它省掉。
 *
 * ## 删除：只进回收站，不做真删
 *
 * `opTrash` 走系统回收站（`shell.trashItem`）；回收站不可用时**回落到
 * `<root>/.workspace_sync-backup/.trash/`**，并在回话里说清"没进系统回收站、放在这里了"。
 * 任何一条路径上都不存在 `unlink` —— 包括跨卷移动：那种情况一律拒绝，绝不回落成
 * "复制 + 删原件"（那是一次不受任何审批开关约束的永久删除）。
 *
 * ## 整理类操作（move / copy / mkdir / trash）的两段式
 *
 * `opPlan` 只读预演 → 拿到 `state_digest`（执行前目录状态的指纹）→ 用户在确认卡上点批准
 * → 执行时**重算指纹并比对**，对不上就拒绝。理由：确认卡上写的是"预演那一刻"的事实，
 * 而用户看卡片、点批准之间磁盘是会变的；照着一份旧清单动手就是在替用户执行一个他没看过的操作。
 *
 * ⚠️ **调用方契约：执行时必须把 `opPlan` 回的 `entries` 原样传回来。** 指纹是
 * "这份 entries 列表 + 这个动作 当前状态"的函数，换一份列表、或换一个动作算出来的
 * 必然不同 —— 这是刻意的，不是缺陷。
 *
 * ⚠️ **条目的形状是 `{path, to}`**（`mkdir` / `trash` 只有 `path`），**不收 `from`**。
 * 与 `core/local_confirm.normalize()` 逐字一致，两侧唯一的合同在
 * `tests/fixtures/pathnorm_vectors.json` 的 `entry_shape`。这里不留兼容回落：
 * 两种形状同时被接受，就等于两侧可以各说各话而永远不撞车。
 *
 * ⚠️ **执行时 `state_digest` 必填**。缺失是拒绝、不是放行 —— 否则这道复核开不开
 * 就由"模型那侧传不传一个字段"决定。真要跳过请显式传 `state_digest: "skip"`。
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const pathnorm = require('./pathnorm');

//: 备份目录名。放在 root 内而不是系统临时目录：用户找得到，且跟着他自己的备份策略走。
const BACKUP_DIR = '.workspace_sync-backup';
//: 回收站不可用时的兜底去处（在 BACKUP_DIR 之下，跟着备份走同一套清理习惯）。
const TRASH_DIR = '.trash';
//: 以前本机原子写的临时文件前缀，残骸可能还躺在用户文件夹里，仍不作为操作对象。
const TMP_PREFIX = '.workspace_sync-tmp-';
//: `state_digest` 的哨兵值：显式声明"这次不做执行前复核"。写成一个**值**而不是
//  "字段缺省"，是为了让"跳过复核"在 payload 里看得见、服务端拦得住、日志里查得到。
const DIGEST_SKIP = 'skip';
//: 一次整理批次的条目上限。不是性能考虑 —— 是确认卡：一张卡上列 500 条，用户等于没看。
const MAX_BATCH_ENTRIES = 200;
//: 预演时统计目录体积的遍历预算。超了就把 truncated 摆到台面上，别让"大小"悄悄变小。
const MAX_WALK_NODES = 5000;
//: 还没选工作文件夹时回给模型的话
const NO_ROOT = '用户还没有选本地工作空间，这台电脑上暂时没有你能访问的目录。'
  + '请让他点输入框下方的「选择本地工作空间」挑一个。';

/**
 * 把 `合同/甲方.docx` 归一成 `{ rest }`，**归一与逐段校验全部委托给
 * `pathnorm.normRelpath`**；不合法一律抛（`splitLocal` 是它的 null 版包装）。
 *
 * ⚠️ 这里以前自己写了第三套归一，而它与 `pathnorm` 的口径**不一样**，后果有两层：
 *
 *   ① **漏检**：尾随点（`报告.ps1.` → Win32 落盘变成可执行的 `.ps1`）、Windows 保留
 *      设备名（`CON.txt`）、`<>:"|?*`、段长上限，一条都没查 —— 而整理类操作走的是
 *      `normRelpath`，于是同一个文件在"读写"和"移动"两条路上判两套结论。
 *   ② **静默改写**：老实现对每一段做 `seg.trim()`，`a/ 子目录 /x.txt` 会被悄悄改成
 *      `a/子目录/x.txt` —— 我们写进去的是一个**与请求不同的路径**，而且不报错。
 *      这正是 `core/pathnorm.py` 模块头点名禁止的"默默按归一后的名字放行"：
 *      trim 掉的段应当被**拒绝**，不是被改写。
 *
 * 现在整理类操作与命令的工作目录共用同一套口径，改规则只需要动 pathnorm
 * 一处（以及那张跨语言的向量表）。
 *
 * ⚠️ **但"同一套口径"不等于"同一个严格度"。** 统一到 `normRelpath` 之后又冒出反方向
 * 的一条回归：那套规则是为"模型**新造**一个名字"设计的（保留设备名 / 段内尾随空格 /
 * `<>:"|?*` / 段长 120），拿它校验**磁盘上已经存在**的文件名就成了误拒 —— 而文件清单
 * 照样把这些文件列出来（它读的是真实目录项），于是模型看得见、对它做什么都被拒，
 * 且理由（"`aux` 是 Windows 保留设备名"）在 macOS 上讲不通，它只会原样重试。
 * 所以 `mode` 按调用点分：源 / 删除的目标 / 命令的工作目录走 `MODE_EXISTING`，
 * `to` / `mkdir` 走 `MODE_NEW`（默认）。分类依据见 `core/pathnorm.py`
 * 模块头 ③，两侧的分工逐条钉在向量表的 `new` / `existing` 两列 + `entry_shape.modes` 上。
 *
 * ⚠️ 空串（工作文件夹根）是一条**正常路径**，不是错误：`{rest:''}`。
 * 整串两端的空白由 `normRelpath` 先 strip 掉（见向量表 `报告.docx ` 那条）——
 * 段**内部**的尾随空白才是拒绝对象，两者的区别在向量表里逐条钉着。
 */
function splitLocalStrict(relpath, mode) {
  if (relpath == null) throw pathnormReject('路径不能为空');
  return { rest: pathnorm.normRelpath(relpath, mode) };   // 非法一律抛，带 reason
}

/**
 * `splitLocalStrict` 的 null 版（老签名，测试与调用方都还在用）。
 *
 * ⚠️ **只吞 `PathRejected`，别的原样往上抛。** 以前是 `catch (_) { return null; }`：
 * 严格度参数拼错（`'exsiting'`）会被 `checkMode` 抛成普通 Error，而这里把它一并吞成
 * "这条路径不合法" —— 一次拼写错就伪装成"模型给的路径有问题"，两边都不报错，而真正
 * 的后果是**那个调用点从此永远按严格判**（或者更糟，反过来）。
 */
function splitLocal(relpath, mode) {
  try { return splitLocalStrict(relpath, mode); }
  catch (e) {
    if (e && e.name === 'PathRejected') return null;
    throw e;
  }
}

/** 造一个与 pathnorm 同形的拒绝（带 `reason`，可以直接回给模型）。 */
function pathnormReject(reason) {
  var e = new Error(reason);
  e.name = 'PathRejected';
  e.reason = reason;
  return e;
}

/** 纯函数：根的显示名（设置页展示用，不参与路径解析）。重名从第二个起加 `-2` / `-3`。 */
function displayNames(roots) {
  var used = Object.create(null);
  var out = [];
  for (var i = 0; i < (roots || []).length; i++) {
    var r = roots[i];
    if (!r || !r.path) continue;
    var base = path.basename(String(r.path).replace(/[\\/]+$/, '')) || 'root';
    var name = base, n = 1;
    while (used[name.toLowerCase()]) { n += 1; name = base + '-' + n; }
    used[name.toLowerCase()] = true;
    out.push({ name: name, path: r.path });
  }
  return out;
}

/**
 * 纯函数（注入 resolve/sep 便于在任一平台上测另一平台的语义）：
 * 把 root + 相对路径拼成绝对路径，拼完再验一次仍在 root 内。越权 → null。
 */
function resolveInRoot(root, rest, deps) {
  var d = deps || {};
  var _resolve = d.resolve || path.resolve;
  var _sep = d.sep || path.sep;
  if (!root) return null;
  var rootAbs = _resolve(String(root));
  if (!rest) return rootAbs;
  var full = _resolve(rootAbs, rest);
  if (full !== rootAbs && full.indexOf(rootAbs + _sep) !== 0) return null;
  return full;
}

/**
 * realpath 复核：解析软链后仍必须在 root 内。目标不存在时逐级上溯到**存在的**
 * 祖先再验（写新文件时目标本来就不存在，不能因此判越权）。
 *
 * deps 注入 realpathSync / dirname / sep，便于单测。
 */
function realpathGuard(rootAbs, fullAbs, deps) {
  var d = deps || {};
  var _real = d.realpathSync || fs.realpathSync;
  var _dirname = d.dirname || path.dirname;
  var _sep = d.sep || path.sep;
  var rootReal;
  try { rootReal = _real(rootAbs); } catch (_) { return false; }
  var probe = fullAbs;
  for (var i = 0; i < 64; i++) {
    try {
      var real = _real(probe);
      if (real === rootReal || real.indexOf(rootReal + _sep) === 0) {
        // 存在的那一级在 root 内。若 probe 已被上溯过，剩下的都是还不存在的
        // 新目录名（不可能是软链），安全。
        return true;
      }
      return false;
    } catch (_) {
      var parent = _dirname(probe);
      if (!parent || parent === probe) return false;
      probe = parent;
    }
  }
  return false;
}

/**
 * 把一次解析的结果收敛成 `{ok, abs, root, rest}` 或 `{ok:false, error}`。
 *
 * ⚠️ `mode` 缺省是 `MODE_NEW`（严格）。**每个"这条路径指向已存在的东西"的调用点都要
 * 自己显式写上 `MODE_EXISTING`** —— 反过来（默认宽松、严格靠显式）意味着谁忘了传就
 * 静默少一道防线，而那不报错。分工与理由见 `core/pathnorm.py` 模块头 ③。
 */
function locate(relpath, roots, deps, mode) {
  var sp;
  // 拒绝的**理由**要原样带出去。老实现一律回一句"不能包含 .. 或绝对路径"，
  // 于是模型拿一个尾随点的文件名试了三次都得到同一句与它无关的话。
  try { sp = splitLocalStrict(relpath, mode); }
  catch (err) {
    if (err && err.name !== 'PathRejected') throw err;   // 模式名拼错 = 代码写错了，别伪装成路径问题
    return { ok: false, error: '路径非法：' + (err.reason || String((err && err.message) || err)) };
  }
  // 备份区不是操作对象：撤销底稿被搬走 / 删掉比没有底稿更糟。
  if (_reservedSeg(sp.rest)) {
    return { ok: false, reserved: true,
      error: '`' + BACKUP_DIR + '` 是平台的备份区（连同 `' + TMP_PREFIX
        + '*` 临时文件），不作为操作对象 —— 它是本机改动唯一的撤销底稿，'
        + '写坏了用户就没有退路了。要取回旧版本请让用户自己在文件管理器里打开这个目录。' };
  }
  var root = roots && roots[0] && roots[0].path;
  if (!root) return { ok: false, noRoot: true, error: NO_ROOT };
  var _resolve = (deps && deps.resolve) || path.resolve;
  var rootAbs = _resolve(root);
  var abs = resolveInRoot(root, sp.rest, deps);
  if (!abs) return { ok: false, error: '路径越出了本地工作空间的范围' };
  if (!realpathGuard(rootAbs, abs, deps)) {
    return { ok: false, error: '路径经符号链接指向了本地工作空间之外，已拒绝' };
  }
  return { ok: true, abs: abs, root: rootAbs, rest: sp.rest };
}
// ── 下面是有 IO 的部分 ────────────────────────────────────────────────

function _fmtSize(n) {
  if (n < 1024) return n + 'B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + 'KB';
  return (n / 1024 / 1024).toFixed(1) + 'MB';
}

/** 备份文件名里的时间戳，本机时区：`2026-11-13_15-30-12-345` */
function backupStamp(t) {
  var p = function (n, w) { return String(n).padStart(w || 2, '0'); };
  return t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate()) + '_' +
    p(t.getHours()) + '-' + p(t.getMinutes()) + '-' + p(t.getSeconds()) + '-' + p(t.getMilliseconds(), 3);
}

/**
 * 父目录的目录项里有没有 `want`；有则返回**磁盘上那个串**，没有返回 null。
 * 读不到父目录（不存在 / 没权限 / 不是目录）一律当成"没有"。
 */
async function _readdirHit(_fsp, dirAbs, want, caseless) {
  var names;
  try { names = await _fsp.readdir(dirAbs); } catch (_) { return null; }
  if (!Array.isArray(names)) return null;
  for (var i = 0; i < names.length; i++) {
    if (names[i] === want) return names[i];              // 先比原串
  }
  var w = pathnorm.nfc(want);
  for (var j = 0; j < names.length; j++) {
    if (typeof names[j] === 'string' && pathnorm.nfc(names[j]) === w) return names[j];   // 不中再比 NFC
  }
  if (!caseless) return null;
  var lw = w.toLowerCase();
  for (var k = 0; k < names.length; k++) {
    if (typeof names[k] === 'string' && pathnorm.nfc(names[k]).toLowerCase() === lw) return names[k];
  }
  return null;
}

/**
 * 已存在的文件在磁盘上的真实相对路径：逐段从目录项里认（原串 → NFC → 不分大小写）。
 * 模型写的大小写 / Unicode 形式与磁盘上不同时，同一个文件不该在同步记录和云端变成两份。
 * 有一段认不出（文件不存在）就原样返回，由调用方报错。不分大小写只在文件系统本身不分的平台。
 */
async function realRelpath(root, rel, deps) {
  var d = deps || {};
  var _fsp = d.fsp || fsp;
  var caseless = ['win32', 'darwin'].indexOf(d.platform || process.platform) >= 0;
  var cur = root;
  var out = [];
  var segs = rel.split('/');
  for (var i = 0; i < segs.length; i++) {
    var hit = await _readdirHit(_fsp, cur, segs[i], caseless);
    if (hit == null) return rel;
    out.push(hit);
    cur = path.join(cur, hit);
  }
  return out.join('/');
}


// ── 整理类操作：move / copy / mkdir / trash ──────────────────────────
//
// 三道防线照走，另有两件事：
//
//   ① **两条路径**。move/copy 有源和目标，而 `locate()` 一次只解析一条 —— 只验源不验目标，
//      等于把"往哪写"这个问题交给了模型。`locate2()` 让两条各自完整走一遍三道防线。
//   ② **批次**。一次十几条，中途必然会有失败。这里选择**串行 + 每条独立成败 + 最后
//      给一份反向清单**，而不是"全成功或全回滚"：回滚本身也会失败，失败到一半的回滚
//      比失败到一半的操作更难收拾，而且用户手上就剩一份谁也说不清的现场。

/**
 * 归一 deps，允许单测把 fs 换掉。
 * ⚠️ **trashItem 必须是注入的、或惰性 require 的**：Electron 的 `shell` 在 CI 里根本
 * 不存在，模块顶层 `require('electron')` 会让整个测试文件加载失败 —— 于是这个文件里
 * 所有越权防护的用例一起变成"没跑"，而 CI 是绿的。
 */
function _d(deps) {
  var d = deps || {};
  var _fs = d.fs || fs;
  return {
    fs: _fs,
    fsp: d.fsp || (_fs.promises || fsp),
    statSync: d.statSync || _fs.statSync,
    lstatSync: d.lstatSync || _fs.lstatSync,
    trashItem: d.trashItem || null,
    resolve: d.resolve || path.resolve,
    sep: d.sep || path.sep,
    dirname: d.dirname || path.dirname,
    basename: d.basename || path.basename,
    join: d.join || path.join,
    realpathSync: d.realpathSync,          // undefined 时由 realpathGuard 兜底到真实现
    now: d.now || function () { return new Date(); },
    signal: d.signal || null,
    deadline: d.deadline || 0,
    itemTimeoutMs: d.itemTimeoutMs || 0,
  };
}

/** P11-W05 适配：剥掉未采用的 Electron trash 自动探测分支——trash 统一走 `.workspace_sync-backup/.trash` 回收副本（未进系统回收站）。 */
function _systemTrash() {
  return null;
}

function _checkStop(d) {
  if (d.signal && d.signal.aborted) {
    throw Object.assign(new Error('已取消：剩余条目未执行'), { code: 'cancelled' });
  }
  if (d.deadline && Date.now() > d.deadline) {
    throw Object.assign(new Error('单件操作超时，已中止本批'), { code: 'item_timeout' });
  }
}

/** 平台自己的目录不能被当成操作对象（`.workspace_sync-backup` 是撤销的最后一份底稿）。 */
function _reservedSeg(rel) {
  var segs = String(rel == null ? '' : rel).split('/');
  for (var i = 0; i < segs.length; i++) {
    var s = pathnorm.nfc(segs[i]).toLowerCase();
    if (s === BACKUP_DIR) return true;
    if (s.indexOf(TMP_PREFIX) === 0) return true;
  }
  return false;
}

/** 两条路径各自完整过一遍三道防线。 */
function locate2(fromRel, toRel, roots, deps) {
  // 严格度在这里是**由语义定死的**，不开参数：`locate2` 只服务 move / copy，
  // 源永远指向已存在的东西、目标永远是模型现造的名字。开成参数只会多一个能填错的地方。
  var a = locate(fromRel, roots, deps, pathnorm.MODE_EXISTING);
  if (!a.ok) return { ok: false, which: 'from', error: '源路径不可用：' + a.error };
  if (!a.rest) {
    return { ok: false, which: 'from', error: '源路径要具体到本地工作空间里的某个文件或子文件夹（不能是本地工作空间本身）' };
  }
  var b = locate(toRel, roots, deps);   // 目标 = 新造的名字 → 严格（默认）
  if (!b.ok) return { ok: false, which: 'to', error: '目标路径不可用：' + b.error };
  if (!b.rest) {
    return { ok: false, which: 'to', error: '目标路径要具体到本地工作空间里的某个文件或子文件夹（不能是本地工作空间本身）' };
  }
  return { ok: true, from: a, to: b };
}

var _ACTION_CN = { move: '移动', copy: '复制', mkdir: '新建文件夹', trash: '删到回收站' };

function _action(payload) {
  var a = String((payload && (payload.action || payload.op)) || '').replace(/^fs\./, '').toLowerCase();
  if (a === 'rename') a = 'move';                 // 模型爱写 rename，语义与 move 完全一致
  if (a === 'move' || a === 'copy' || a === 'mkdir' || a === 'trash') return a;
  return '';
}

/**
 * 物理同一性判定。返回 `{same, reliable}`。
 *
 * 为什么不能只比字符串：大小写不敏感的盘上（APFS 默认、NTFS）`a.txt` 与 `A.txt` 是
 * **同一个文件**，"目标已存在就拒绝"会把一次合法的改名拒掉，而"先删后写"的朴素实现
 * 直接让文件消失。dev+ino 是唯一说得准的判据。
 *
 * ⚠️ 但 ino 不是到处都有：FAT32 / exFAT / 部分 SMB 挂载上它恒为 0（Windows 上 Node
 * 拿不到真 index）。这时回落到「NFC 归一 + 折叠大小写」的字符串比较，而且**这份回落
 * 只用来拦、不用来放行**（见 `_inspect` 里的 reliable 分支）：判据不可靠时多拒一次
 * 只是麻烦，多放行一次就是拿 a.txt 覆盖掉一个不相干的 A.txt。
 */
function _identity(a, b, deps) {
  var d = _d(deps);
  var sa = null, sb = null;
  try { sa = d.statSync(a); } catch (_) { return { same: false, reliable: true }; }
  try { sb = d.statSync(b); } catch (_) { return { same: false, reliable: true }; }
  if (!sa || !sb) return { same: false, reliable: true };
  var inoOk = sa.ino != null && sb.ino != null && Number(sa.ino) !== 0 && Number(sb.ino) !== 0;
  if (inoOk && sa.dev != null && sb.dev != null) {
    return { same: String(sa.dev) === String(sb.dev) && String(sa.ino) === String(sb.ino), reliable: true };
  }
  var na = pathnorm.nfc(String(a)).toLowerCase();
  var nb = pathnorm.nfc(String(b)).toLowerCase();
  return { same: na === nb, reliable: false };
}

/** 布尔版（对外）：两条绝对路径是不是同一个物理文件。 */
function sameFile(a, b, deps) { return _identity(a, b, deps).same; }

/**
 * 尽力解析出一条绝对路径的"真实"形态：能 realpath 的部分 realpath 掉，还不存在的
 * 尾巴原样接回去。目标目录在移动/复制之前通常**还不存在**，直接 realpath 会 ENOENT。
 *
 * 为什么非得 realpath 不可：`_insideTree` 要判"目标是不是在源的子树里"，而
 * `<root>/项目` 与 `<root>/软链 → 项目` 的路径串完全不像，光比 rel 串会漏掉一整类。
 */
function _realDeep(abs, d) {
  var _real = d.realpathSync || fs.realpathSync;
  var rest = [];
  var probe = abs;
  for (var i = 0; i < 64; i++) {
    try {
      var real = _real(probe);
      return rest.length ? real + d.sep + rest.join(d.sep) : real;
    } catch (_) {
      var parent = d.dirname(probe);
      if (!parent || parent === probe) return abs;
      rest.unshift(d.basename(probe));
      probe = parent;
    }
  }
  return abs;
}

/** 目标是不是落在源自己的子树里（含"就是源本身"）。两边都要先过 `_realDeep`。 */
function _insideTree(srcAbs, dstAbs, d) {
  var a = _realDeep(srcAbs, d), b = _realDeep(dstAbs, d);
  return b === a || b.indexOf(a + d.sep) === 0;
}

/** 上溯到**存在**的祖先取所在卷。目标还不存在时（新建）只能这么判。 */
function _volumeOf(abs, d) {
  var p = abs;
  for (var i = 0; i < 64; i++) {
    try {
      var st = d.statSync(p);
      if (st && st.dev != null) return String(st.dev);
    } catch (_) { /* 往上找 */ }
    var parent = d.dirname(p);
    if (!parent || parent === p) return null;
    p = parent;
  }
  return null;
}

/** 判不出来一律当"没跨卷"：执行期 rename 的 EXDEV 是第二道，不必在预演阶段瞎拦。 */
function _crossVolume(fromAbs, toAbs, d) {
  var a = _volumeOf(fromAbs, d), b = _volumeOf(toAbs, d);
  if (a == null || b == null) return false;
  return a !== b;
}

function _lstat(abs, d) { try { return d.lstatSync(abs); } catch (_) { return null; } }

/** 一条路径的状态行：不存在也是一种状态，必须进指纹（否则"批准之后目标才被建出来"看不出来）。 */
function _stateLine(label, abs, d) {
  try {
    var st = d.statSync(abs);
    // mtimeMs 取整到毫秒：不同 stat 调用之间的亚毫秒精度在某些平台上会飘，
    // 那种飘会让指纹无缘无故对不上，把一个安全机制变成"它总是拦我"。
    return pathnorm.nfc(label) + ' ' + st.size + ' ' + Math.round(st.mtimeMs || 0);
  } catch (_) {
    return pathnorm.nfc(label) + ' -';
  }
}

function _sha16(lines) {
  return crypto.createHash('sha256').update(lines.slice().sort().join('\n'), 'utf8').digest('hex').slice(0, 16);
}

/**
 * 一条**未经解析**的 entry 在提示文本里长什么样。解析失败、或压根没轮到解析
 * （超出批次上限被丢掉）时都要能指名道姓，否则用户只看到一句"有几条没做"。
 */
function _rawLabel(action, e) {
  var two = (action === 'move' || action === 'copy');
  var ent = e || {};
  return String(ent.path == null ? '(空)' : ent.path)
    + (two ? ' → ' + String(ent.to == null ? '(空)' : ent.to) : '');
}

/**
 * 一条 entry 的**路径严格度**按动作分（见 `core/pathnorm.py` 模块头 ③）。
 *
 * ⚠️ 判据是"这个名字是不是模型现造的"，**不是"字段叫什么"**：`mkdir` 与 `trash` 都
 * 只有一个 `path`，但 mkdir 是在造一个新目录名、trash 指的是已经躺在磁盘上的东西 ——
 * 按字段名分工会把这两条判成一样，而"新建 CON 目录"被放行不报错。
 * 这张表与向量表 `entry_shape.modes` 逐字对齐，Python 侧 `core/local_confirm._rel`
 * 的调用点照同一张表实现。
 */
function _srcMode(action) {
  return action === 'mkdir' ? pathnorm.MODE_NEW : pathnorm.MODE_EXISTING;
}

/**
 * 解析一条 entry：归一 → 保留名 → 三道防线。**不做任何 IO 判断**（存不存在、跨不跨卷
 * 由 `_inspect` 负责），这样同一份 entries 在预演侧和执行侧解析出来的必然一致 ——
 * 指纹这个机制成立的前提就是它。
 */
function _prep(action, e, roots, deps) {
  var two = (action === 'move' || action === 'copy');
  var srcMode = _srcMode(action);
  var ent = e || {};
  // ⚠️ **只认 `path`，不收 `from`。** 两侧曾经一个产 `{from,to}`（这里）、一个只读
  //    `{path,to}`（`core/local_confirm.normalize`），于是 opPlan 回的清单在调用方
  //    被当成"源为空"——而这件事不报错，只是清单从此不是同一份。
  //    修法里刻意**不留兼容回落**：两种形状同时被接受，就等于两侧可以各说各话而
  //    永远不撞车，而那正是这条 bug 的成因。
  var fromRaw = ent.path;
  var toRaw = two ? ent.to : null;
  var label = _rawLabel(action, ent);
  var fromRel, toRel;
  try { fromRel = pathnorm.normRelpath(fromRaw, srcMode); }
  catch (err) { return { ok: false, name: label, why: err.reason || String((err && err.message) || err) }; }
  if (!fromRel) return { ok: false, name: label, why: '路径不能为空' };
  if (_reservedSeg(fromRel)) {
    return { ok: false, name: label, why: '`' + BACKUP_DIR + '` 与临时文件是平台自己的东西，不作为操作对象' };
  }
  if (two) {
    try { toRel = pathnorm.normRelpath(toRaw, pathnorm.MODE_NEW); }   // 目标永远是新造的名字
    catch (err2) { return { ok: false, name: label, why: err2.reason || String((err2 && err2.message) || err2) }; }
    if (!toRel) return { ok: false, name: label, why: '目标路径不能为空' };
    if (_reservedSeg(toRel)) {
      return { ok: false, name: label, why: '`' + BACKUP_DIR + '` 与临时文件是平台自己的东西，不作为操作对象' };
    }
    var pair = locate2(fromRel, toRel, roots, deps);
    if (!pair.ok) return { ok: false, name: label, why: pair.error };
    return { ok: true, action: action, label: label, fromRel: fromRel, toRel: toRel, from: pair.from, to: pair.to };
  }
  // ⚠️ `locate` 会把 fromRel **再归一一遍**（它自己也要防守，两端互不信任）——
  //    这里必须把同一个严格度传下去。传错的表现不是报错，而是"上面刚放行的路径在下
  //    一行被拒"，且拒绝理由指向一条模型压根没写过的规则。
  var one = locate(fromRel, roots, deps, srcMode);
  if (!one.ok) return { ok: false, name: label, why: one.error };
  if (!one.rest) {
    return { ok: false, name: label, why: '要具体到本地工作空间里的某个文件或子文件夹（不能是本地工作空间本身）' };
  }
  return { ok: true, action: action, label: label, fromRel: fromRel, toRel: null, from: one, to: null };
}

/** 目录体积的有界遍历。软链一律不跟（跟了就把 root 外的东西算进来了，还可能成环）。 */
async function _dirBytes(abs, d) {
  var out = { bytes: 0, truncated: false };
  var stack = [abs];
  var n = 0;
  while (stack.length) {
    var cur = stack.pop();
    var ents;
    try { ents = await d.fsp.readdir(cur, { withFileTypes: true }); } catch (_) { continue; }
    for (var i = 0; i < ents.length; i++) {
      if (++n > MAX_WALK_NODES) { out.truncated = true; return out; }
      var ent = ents[i];
      if (ent.isSymbolicLink()) continue;
      var full = d.join(cur, ent.name);
      if (ent.isDirectory()) { stack.push(full); continue; }
      if (!ent.isFile()) continue;
      try { out.bytes += (await d.fsp.stat(full)).size; } catch (_) { /* 读不到大小不影响 */ }
    }
  }
  return out;
}

/**
 * 对一条已解析的 entry 做 IO 层判断。返回三种形状：
 *   `{ok:true, ...}` 可以做 / `{skip:true, why}` 不用做 / `{ok:false, why}` 不能做。
 */
async function _inspect(p, deps) {
  var d = _d(deps);
  var action = p.action;

  if (action === 'mkdir') {
    var ex = _lstat(p.from.abs, d);
    if (ex && ex.isDirectory()) return { skip: true, why: '文件夹已经存在' };
    if (ex) return { ok: false, why: '这里已经有一个同名的文件，不能再建同名文件夹' };
    return { ok: true, isDir: true, bytes: 0, crossVolume: false, truncated: false };
  }

  var src = _lstat(p.from.abs, d);
  if (!src) return { ok: false, why: '源路径不存在' };

  if (action === 'trash') {
    var tb = src.isDirectory() ? await _dirBytes(p.from.abs, d) : { bytes: src.size, truncated: false };
    return { ok: true, isDir: src.isDirectory(), bytes: tb.bytes, truncated: tb.truncated, crossVolume: false };
  }

  // ── move / copy ──
  if (action === 'copy' && src.isSymbolicLink()) {
    return { skip: true, why: '这是个快捷方式（符号链接），复制它等于把它指向的正本搬进来' };
  }
  var id = _identity(p.from.abs, p.to.abs, d);
  if (action === 'copy' && id.same) {
    return { ok: false, why: '源和目标是同一个文件，复制过去会把它清空' };
  }
  // 目标落在源的**子树里**（`项目/` → `项目/备份`）：`_identity` 只判得出"是不是
  // 同一个文件"，对这一种一路放行。而 `_copyTree` 是先 mkdir 再 readdir，新建出来
  // 的目标目录会被它自己的父目录列进来，于是逐层自我复制到 depth>32 才封顶 ——
  // 3 个 1KB 文件能长成 135 个条目 / 33 层；换成 1GB 的真实文件夹，就是一条用户
  // 批准过的指令在磁盘上写下 ~33GB，而确认卡上写的是"共 1.0GB"（`bytes` 取的是
  // 复制**前**的源大小，与实际写盘量差两个数量级）。move 同样拒：把一个目录搬进
  // 它自己里面本来就没有意义，rename 在各平台上的报错还各不相同。
  if (src.isDirectory() && _insideTree(p.from.abs, p.to.abs, d)) {
    return { ok: false, why: '目标就在源文件夹自己里面（' + p.to.rest + ' 在 ' + p.from.rest
      + ' 之下）—— 这会让它一层层复制自己。请把目标放到源文件夹外面。' };
  }
  var dst = _lstat(p.to.abs, d);
  var caseRename = false;
  if (dst) {
    if (action === 'move' && id.same && id.reliable) {
      if (pathnorm.sameRelpath(p.fromRel, p.toRel)) return { skip: true, why: '源和目标是同一条路径，没有要做的事' };
      // 只差大小写 / Unicode 形态的改名：在不区分大小写的盘上这两条路径是同一个文件，
      // 直接 rename 才是对的（"目标已存在就拒绝"会拒掉一次合法改名，
      // "先删后写"则直接让文件消失）。
      caseRename = true;
    } else {
      return { ok: false, why: id.same
        ? '目标已存在，而这块盘报不出 inode（FAT32 / exFAT / 网络盘常见），无法确认它是不是同一个文件 —— 不冒这个险，请换个目标名'
        : '目标已经存在了。这一版一律不覆盖，请换个名字，或者先让用户自己处理掉它' };
    }
  }
  var cross = _crossVolume(p.from.abs, p.to.abs, d);
  if (action === 'move' && cross && !caseRename) {
    // 绝不回落成"复制 + 删原件"：那是一次不受任何审批档位约束的永久删除。
    // ⚠️ 拒绝的这一条也要把 crossVolume 带出去 —— opPlan 靠它点亮 `cross_volume`，
    //    漏掉的话确认卡上会显示"没跨卷"，而这正是这次拒绝的理由。
    return { ok: false, crossVolume: true, why: '源和目标在不同的磁盘/卷上。跨卷移动这里不做 —— '
      + '请先复制过去，你自己核对无误之后再删原件' };
  }
  var b = src.isDirectory() ? await _dirBytes(p.from.abs, d) : { bytes: src.size, truncated: false };
  return { ok: true, isDir: src.isDirectory(), bytes: b.bytes, truncated: b.truncated,
    crossVolume: cross, caseRename: caseRename };
}

/** 一条 entry 贡献的状态行（源与目标都算）。解析不了的用 `!` 占位，同样进指纹。 */
function _linesFor(action, e, roots, deps) {
  var d = _d(deps);
  var p = _prep(action, e, roots, deps);
  if (!p.ok) return [pathnorm.nfc(p.name) + ' !'];
  var lines = [_stateLine(p.from.rest, p.from.abs, d)];
  if (p.to) lines.push(_stateLine(p.to.rest, p.to.abs, d));
  return lines;
}

/**
 * 「执行前目录状态」的指纹：涉及条目的（NFC 名 + size + mtimeMs）排序后 sha256 取前 16 位。
 *
 * ⚠️ 它是**这份 entries 列表**的函数：执行时必须把 `opPlan` 回的 entries 原样传回来，
 * 换一份列表算出来的必然不同。这是刻意的 —— 指纹要证明的是"用户在卡片上看到的那份
 * 清单，此刻仍然成立"。
 */
function stateDigest(action, entries, roots, deps) {
  // ⚠️ **动作本身必须进指纹。** 以前 move 与 copy 走 `_prep` 的同一条分支，产出的
  //    状态行逐字相同 —— 于是模型可以先用 `copy` 预演出一张"复制 12 个文件"的卡
  //    （非破坏性，用户很容易点头），续跑时把同一份 entries + 同一个 state_digest
  //    投给 `fs.move`：这里按硬编码的 'move' 重算，两值相等，放行，源文件全部消失。
  //    卡片上最要紧的那个词（复制还是移动）不在指纹里，指纹就证明不了"用户看到的
  //    那份清单此刻仍然成立"。
  var all = ['#op:' + String(action)];
  for (var i = 0; i < (entries || []).length; i++) {
    all = all.concat(_linesFor(action, entries[i], roots, deps));
  }
  return _sha16(all);
}

/** 每条各自的指纹。只为了在比对失败时能指名道姓说"是哪一条变了"。 */
function _entryDigests(action, entries, roots, deps) {
  var out = [];
  for (var i = 0; i < (entries || []).length; i++) {
    out.push(_sha16(_linesFor(action, entries[i], roots, deps)));
  }
  return out;
}

function _fmtEntry(p) { return p.to ? p.from.rest + ' → ' + p.to.rest : p.from.rest; }

/** 预演：只读，不落盘。确认卡上的每一个字都来自这里。 */
async function opPlan(payload, roots, deps) {
  var pl = payload || {};
  var action = _action(pl);
  if (!action) return { ok: false, error: '未知的整理动作，只支持 move / copy / mkdir / trash' };
  var raw = Array.isArray(pl.entries) ? pl.entries : [];
  if (!raw.length) return { ok: false, error: '没有给出任何条目' };
  // 超过批次上限的条目**逐条进 skipped**，不能默默 slice 掉。
  // 老实现把"清单被砍了"和"目录体积统计到上限了"共用一个 `truncated` 标志，最后
  // 收敛成一句含糊的"（清单过长或目录过大，统计已截断）"——模型读完不知道是它写的
  // 第 201 条没进来，还是某个目录太大只统计了一部分，于是它照着一份缺了尾巴的清单
  // 回报"整理完成"。两件事分成两个字段、两句话。
  // （执行侧对 >200 是**硬拒绝**：预演可以给你看前 200 条长什么样，真动手时"做一半"
  //  是最难收拾的形态。两侧策略不同是刻意的，不是漏改。）
  var dropped = [];
  if (raw.length > MAX_BATCH_ENTRIES) {
    dropped = raw.slice(MAX_BATCH_ENTRIES);
    raw = raw.slice(0, MAX_BATCH_ENTRIES);
  }
  var truncated = false;                     // 只表示"目录体积统计到了遍历上限"

  var entries = [], skipped = [], planned = [];
  var hasDir = false, bytes = 0, cross = false;
  for (var i = 0; i < raw.length; i++) {
    var p = _prep(action, raw[i], roots, deps);
    if (!p.ok) { skipped.push({ name: p.name, why: p.why }); continue; }
    var ins = await _inspect(p, deps);
    // 跨卷这件事在**预演阶段**就要判出来，确认卡上那个"可撤销"徽标才不是假的。
    if (ins.crossVolume) cross = true;
    if (ins.skip || !ins.ok) { skipped.push({ name: _fmtEntry(p), why: ins.why }); continue; }
    if (ins.isDir) hasDir = true;
    bytes += ins.bytes || 0;
    if (ins.truncated) truncated = true;
    // 回的是**归一后**的相对路径：调用方原样传回来执行，指纹才对得上。
    // 形状统一为 `{path, to}`（不是 `{from, to}`）—— 与 `core/local_confirm.normalize`
    // 和既有工具的 `path` 词汇对齐，见 `_prep` 上面那段。
    entries.push(p.to ? { path: p.fromRel, to: p.toRel } : { path: p.fromRel });
    planned.push(p);
  }

  for (var k = 0; k < dropped.length; k++) {
    skipped.push({ name: _rawLabel(action, dropped[k]),
      why: '本批超过 ' + MAX_BATCH_ENTRIES + ' 条上限，这条没有进入本次预演' });
  }

  var reversible = 'none';
  if (planned.length) reversible = (action === 'move') ? 'rename' : 'trash';

  var text = '预演：' + _ACTION_CN[action] + ' ' + planned.length + ' 项'
    + (skipped.length ? '，' + skipped.length + ' 项做不了' : '')
    + (bytes ? '，共 ' + _fmtSize(bytes) : '') + '。';
  if (planned.length) text += '\n' + planned.map(function (x) { return '  · ' + _fmtEntry(x); }).join('\n');
  if (skipped.length) {
    text += '\n做不了的：\n' + skipped.map(function (s) { return '  · ' + s.name + '：' + s.why; }).join('\n');
  }
  if (dropped.length) {
    text += '\n（这一批一共 ' + (raw.length + dropped.length) + ' 条，超过 ' + MAX_BATCH_ENTRIES
      + ' 条上限，后 ' + dropped.length + ' 条没有进入本次预演，请分批做。）';
  }
  if (truncated) text += '\n（目录太大，体积统计到遍历上限就停了 —— 上面这个大小是下限，不是全部。）';

  return {
    ok: true, action: action, planned: planned.length, entries: entries, skipped: skipped,
    has_dir: hasDir, bytes: bytes, cross_volume: cross, reversible: reversible,
    state_digest: stateDigest(action, entries, roots, deps),
    entry_digests: _entryDigests(action, entries, roots, deps),
    // 两个字段各说各的事：`dropped` = 清单被砍掉了几条；`truncated` = 体积统计不完整。
    dropped: dropped.length, truncated: truncated, text: text,
  };
}

/**
 * 指纹比对。对不上时尽量指名道姓 —— "有东西变了"这种话让用户无从下手。
 *
 * ⚠️ **缺 `state_digest` 是拒绝，不是放行。** 老实现是"没传就跳过复核"，于是这道闸
 * 开不开由**调用方传不传一个字段**决定，而 payload 是模型那一侧构造的 —— 桌面端与
 * 控制平面按设计是互不信任的两个信任域，把闸的开关交给对面等于没有闸。真实链路上
 * 长这样：用户看着卡片上"移动 note.txt（12KB 草稿）"点了头，模型在续跑那次省掉
 * `state_digest`，此刻磁盘上那个文件已经是别的东西了，照样搬走。
 *
 * full_auto 那类"确实不预演"的口子仍然留着，但必须**显式**写 `state_digest: "skip"`：
 * 跳过复核由此成为一个看得见、服务端可以拒绝、日志里查得到的选择，而不是一个缺省。
 */
function _digestGate(action, entries, roots, deps, pl) {
  var want = pl.state_digest == null ? '' : String(pl.state_digest).trim();
  if (!want) {
    return { ok: false, error: '拒绝执行：这次调用没带 `state_digest`。请先用只读预演'
      + '（fs.plan）拿到清单与指纹，把 `entries` 与 `state_digest` 原样传回来 —— '
      + '照着一份没复核过的清单在用户磁盘上动手，等于替他执行一个他没看过的操作。'
      + '确实要跳过复核（full_auto 直接执行）请显式传 `state_digest: "' + DIGEST_SKIP + '"`。' };
  }
  if (want === DIGEST_SKIP) return { ok: true, unchecked: true };
  var now = stateDigest(action, entries, roots, deps);
  if (now === want) return { ok: true };
  var detail = '';
  var olds = Array.isArray(pl.entry_digests) ? pl.entry_digests : null;
  if (olds && olds.length === entries.length) {
    var nows = _entryDigests(action, entries, roots, deps);
    var bad = [];
    for (var i = 0; i < entries.length; i++) {
      if (String(olds[i]) !== nows[i]) {
        var e = entries[i] || {};
        bad.push(e.to != null ? (e.path + ' → ' + e.to) : String(e.path));
      }
    }
    if (bad.length) detail = '变了的是：' + bad.map(function (x) { return '`' + x + '`'; }).join('、') + '。';
    else detail = '每一条单独看都没变 —— 很可能预演的是**另一个动作**'
      + '（比如按 copy 预演、却拿去执行 move），那不是同一件事，不能沿用同一次批准。';
  }
  return { ok: false, error: '拒绝执行：预演之后这些文件已经变了（指纹 ' + want + ' → ' + now + '）。'
    + detail + '请重新预演一次，让用户看着现在的真实情况再决定 —— 不能照着一份过期的清单动手。' };
}

/**
 * 回收站；失败回落到 `<root>/.workspace_sync-backup/.trash/`。
 * 任何一条路径上都不做真删 —— 回收站不可用是常事（Linux 无桌面环境、网络盘、
 * 沙盒权限），而"删不进回收站就直接删掉"是把一次可撤销操作静默换成不可撤销的。
 */
async function _trashOne(p, d) {
  var fn = d.trashItem || _systemTrash();
  if (fn) {
    try {
      var r = await fn(p.from.abs);
      if (r !== false) return { ok: true, system: true };   // 老版本回 boolean，新版本抛异常
    } catch (_) { /* 落到兜底 */ }
  }
  var rel = path.join(BACKUP_DIR, TRASH_DIR, p.from.rest + '.' + backupStamp(d.now()));
  var dest = path.join(p.from.root, rel);
  await d.fsp.mkdir(path.dirname(dest), { recursive: true });
  await d.fsp.rename(p.from.abs, dest);
  return { ok: true, system: false, where: rel };
}

/**
 * 递归复制，**逐层跳过符号链接**。
 *
 * 三道防线只作用在传进来的那一条路径上；递归进去之后每个条目都不再过防线，
 * 于是目录里一个指向 root 外的软链，会把外面的文件正本复制进来 —— 这既是数据外泄
 * （把 `~/.ssh` 搬进一个随后会被上传的文件夹），也是一次用户没批准过的复制。
 */
async function _copyTree(srcAbs, dstAbs, d, skipped, label, depth) {
  if (depth > 32) { skipped.push({ name: label, why: '目录层级过深，没有继续往下复制' }); return; }
  // 兜底（正经的拦截在 `_inspect` 里）：目标在源的子树里就是无限自我复制。
  // 两处都留是刻意的 —— `_inspect` 那道是给确认卡用的（要在预演阶段就说"做不了"），
  // 这道是给"绕过了预演直接执行"的调用路径用的，任一被绕开另一处还在。
  if (depth === 0 && _insideTree(srcAbs, dstAbs, d)) {
    throw new Error('目标就在源文件夹自己里面，这会让它一层层复制自己 —— 请把目标放到源文件夹外面');
  }
  await d.fsp.mkdir(dstAbs, { recursive: false });
  var ents = await d.fsp.readdir(srcAbs, { withFileTypes: true });
  for (var i = 0; i < ents.length; i++) {
    _checkStop(d);
    var ent = ents[i];
    var sub = label + '/' + ent.name;
    if (ent.isSymbolicLink()) { skipped.push({ name: sub, why: '快捷方式（符号链接）不跟着复制' }); continue; }
    if (_reservedSeg(ent.name)) { skipped.push({ name: sub, why: '平台自己的备份/临时文件，不复制' }); continue; }
    var s = d.join(srcAbs, ent.name), t = d.join(dstAbs, ent.name);
    if (ent.isDirectory()) { await _copyTree(s, t, d, skipped, sub, depth + 1); continue; }
    if (!ent.isFile()) { skipped.push({ name: sub, why: '不是普通文件（设备 / 管道 / 套接字）' }); continue; }
    await d.fsp.copyFile(s, t, (d.fs.constants || fs.constants).COPYFILE_EXCL);
  }
}

/** 真正动手的那一条。返回 `{ok, note, undo}`；抛异常由 `_run` 统一收成"这条失败了"。 */
async function _doOne(p, ins, d, skipped) {
  _checkStop(d);
  if (p.action === 'mkdir') {
    await d.fsp.mkdir(p.from.abs, { recursive: true });
    return { ok: true, note: p.from.rest, undo: '删掉新建的 `' + p.from.rest + '`（空文件夹，直接删即可）' };
  }
  if (p.action === 'trash') {
    var t = await _trashOne(p, d);
    return {
      ok: true,
      note: p.from.rest + (t.system
        ? '（已进系统回收站）'
        : '（⚠️ 没进系统回收站 —— 回收站不可用，已改放到 `' + t.where + '`）'),
      undo: t.system
        ? '在系统回收站里找到 `' + p.from.rest + '` 还原'
        : '把 `' + t.where + '` 挪回 `' + p.from.rest + '`（它就在本地工作空间里，用文件管理器拖回去即可）',
    };
  }
  await d.fsp.mkdir(d.dirname(p.to.abs), { recursive: true });
  if (p.action === 'move') {
    try {
      await d.fsp.rename(p.from.abs, p.to.abs);
    } catch (e) {
      if (e && e.code === 'EXDEV') {
        // 预演阶段的跨卷判断可能落空（挂载点夹在中间、或 dev 判不出来）。这里是第二道，
        // 同样**不回落成 copy + unlink**。
        throw new Error('源和目标在不同的磁盘/卷上，这里不做跨卷移动 —— 请先复制过去，核对无误后自己删原件');
      }
      throw e;
    }
    return { ok: true, note: _fmtEntry(p), undo: '把 `' + p.to.rest + '` 挪回 `' + p.from.rest + '`' };
  }
  // copy
  try {
    if (ins.isDir) {
      await _copyTree(p.from.abs, p.to.abs, d, skipped, p.to.rest, 0);
    } else {
      await d.fsp.copyFile(p.from.abs, p.to.abs, (d.fs.constants || fs.constants).COPYFILE_EXCL);
    }
  } catch (e) {
    // 取消 / 超时 / 写失败：清掉这一条还没写完的目标副本，不留半写（已成功的其他条不动）。
    try { await d.fsp.rm(p.to.abs, { recursive: true, force: true }); } catch (_) { /* 尽力清 */ }
    throw e;
  }
  return { ok: true, note: _fmtEntry(p), undo: '把复制出来的 `' + p.to.rest + '` 删掉' };
}

/** 四个整理操作共用的执行体：串行、每条独立成败、最后给汇总 + 反向清单。 */
async function _run(action, payload, roots, deps) {
  var d = _d(deps);
  var pl = payload || {};
  var raw = Array.isArray(pl.entries) ? pl.entries : [];
  if (!raw.length) return { ok: false, error: '没有给出任何条目' };
  if (raw.length > MAX_BATCH_ENTRIES) {
    return { ok: false, error: '一次最多 ' + MAX_BATCH_ENTRIES + ' 条，请分批做（这不是性能限制，是一张确认卡上列不下）' };
  }
  var gate = _digestGate(action, raw, roots, deps, pl);
  if (!gate.ok) return { ok: false, error: gate.error };

  var done = [], failed = [], skipped = [], undo = [], cancelled = [];
  var stopped = '';
  for (var i = 0; i < raw.length; i++) {
    if (d.signal && d.signal.aborted) { stopped = 'cancelled'; cancelled.push({ name: _rawLabel(action, raw[i]), why: '已取消，本条未执行' }); continue; }
    if (stopped) { cancelled.push({ name: _rawLabel(action, raw[i]), why: stopped === 'item_timeout' ? '前一条超时，本批已中止' : '已取消，本条未执行' }); continue; }
    var p = _prep(action, raw[i], roots, deps);
    if (!p.ok) { failed.push({ name: p.name, why: p.why }); continue; }
    var ins;
    try { ins = await _inspect(p, deps); }
    catch (e0) { failed.push({ name: _fmtEntry(p), why: '检查失败：' + ((e0 && (e0.code || e0.message)) || e0) }); continue; }
    if (ins.skip) { skipped.push({ name: _fmtEntry(p), why: ins.why }); continue; }
    if (!ins.ok) { failed.push({ name: _fmtEntry(p), why: ins.why }); continue; }
    var itemDeps = Object.assign({}, d, { deadline: d.itemTimeoutMs ? Date.now() + d.itemTimeoutMs : 0 });
    try {
      var r = await _doOne(p, ins, itemDeps, skipped);
      done.push(r.note);
      // 已经做成的**不回滚**：回滚自己也会失败，而失败到一半的回滚比失败到一半的操作
      // 更难收拾。给用户一份能照着做的反向清单，比一次自作主张的补救有用。
      if (r.undo) undo.push(r.undo);
    } catch (e) {
      if (e && (e.code === 'item_timeout' || e.code === 'cancelled')) {
        stopped = e.code;
        failed.push({ name: _fmtEntry(p), why: e.message, code: e.code });
      } else {
        failed.push({ name: _fmtEntry(p), why: (e && (e.code || e.message)) || String(e) });
      }
    }
  }

  var head = '本机' + _ACTION_CN[action] + '：成功 ' + done.length + ' 项'
    + (failed.length ? '，失败 ' + failed.length + ' 项' : '')
    + (skipped.length ? '，跳过 ' + skipped.length + ' 项' : '')
    + (cancelled.length ? '，未执行 ' + cancelled.length + ' 项' : '') + '。';
  var text = (done.length ? '✅ ' : '⚠️ ') + head;
  if (done.length) text += '\n已完成：\n' + done.map(function (x) { return '  · ' + x; }).join('\n');
  if (failed.length) text += '\n没做成：\n' + failed.map(function (x) { return '  · ' + x.name + '：' + x.why; }).join('\n');
  if (skipped.length) text += '\n跳过：\n' + skipped.map(function (x) { return '  · ' + x.name + '：' + x.why; }).join('\n');
  if (cancelled.length) text += '\n未执行：\n' + cancelled.map(function (x) { return '  · ' + x.name + '：' + x.why; }).join('\n');
  if (undo.length) text += '\n撤销办法（照着反过来做）：\n' + undo.map(function (x) { return '  · ' + x; }).join('\n');

  var ok = !stopped && (done.length > 0 || failed.length === 0);
  var extra = { done: done, failed: failed, skipped: skipped, cancelled: cancelled, undo: undo };
  if (stopped) return Object.assign({ ok: false, error: text, code: stopped, stopped: true }, extra);
  if (!ok) return Object.assign({ ok: false, error: text }, extra);
  return Object.assign({ ok: true, text: text }, extra);
}

async function opMove(payload, roots, deps) { return _run('move', payload, roots, deps); }
async function opCopy(payload, roots, deps) { return _run('copy', payload, roots, deps); }
async function opMkdir(payload, roots, deps) { return _run('mkdir', payload, roots, deps); }
async function opTrash(payload, roots, deps) { return _run('trash', payload, roots, deps); }

module.exports = {
  splitLocal, displayNames, resolveInRoot, realpathGuard, locate, locate2, sameFile,
  realRelpath,
  opPlan, opMove, opCopy, opMkdir, opTrash, stateDigest,
  entryDigests: _entryDigests,
  MAX_BATCH_ENTRIES,
  BACKUP_DIR, TRASH_DIR, TMP_PREFIX, DIGEST_SKIP, NO_ROOT, backupStamp,
};
