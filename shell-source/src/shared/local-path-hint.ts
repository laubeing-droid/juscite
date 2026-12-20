/**
 * 「本地路径智能拦截」的纯逻辑（P11-W51 A0924/A0575）。
 *
 * 来源：juscite-workspace-syncAI-261206-v1.2.3 `source/src/hintpath.js`（package.json 标
 * UNLICENSED，来源目录无 LICENSE/NOTICE/AUTHOR 文件）90 行三纯函数逐段转 TS；
 * 算法不改（路径带空格/UNC/~/URL 边界正则原样），只把 `require` 面换成纯 TS
 * 导出、fs 探测（existsSync/statSync）经构造参数注入（main 进程用真实 fs/path
 * 包一层，探针用假 fs 覆盖分支）。来源登记见
 * `plugins/dsh-engine/PROVENANCE.md` P11-W51 节与
 * `shell-source/src/main/upstream/workspace-sync-hintpath/SOURCE.md`（原件留存）。
 */

/** fs/path 探测面（由调用方用真实 fs/path 注入；探针可注入假实现）。 */
export interface LocalPathProbeOps {
  exists(path: string): boolean;
  isFile(path: string): boolean;
  isDir(path: string): boolean;
  dirname(path: string): string;
}

/** 从文本里嗅出的原始路径串（原样、含可能的尾随指令）。 */
export interface LocalPathDetection {
  raw: string;
}

/** resolveHint 的解析结果：dir = 建议的目录，file = 命中的具体文件（无则 null）。 */
export interface ResolvedLocalHint {
  dir: string;
  file: string | null;
}

// 路径起点前必须是"边界"（行首 / 空白 / 常见引号括号），否则 URL 里的 `://`（例如
// http:// 的 `p://`）会被误当成盘符路径。捕获组一路吃到行尾最后一个非空白字符 ——
// 尾部可能夹带用户的中文指令，交给 resolveHint 逐词回退清理，嗅探阶段不必精确切断。
const BOUNDARY = "(?:^|[\\s\"'`([{<>，。、：:])";
const RE_WIN = new RegExp(BOUNDARY + '([A-Za-z]:[\\\\/][^\\r\\n]*\\S)');
const RE_UNC = new RegExp(BOUNDARY + '(\\\\\\\\[^\\r\\n]*\\S)');
const RE_NIX_HOME = new RegExp(BOUNDARY + '(~\\/[^\\r\\n]*\\S)');
// macOS / Linux 绝对路径：限定常见顶层目录，避免把 "2024/07/22" "24/7" 这类误判成路径。
const RE_NIX_ABS = new RegExp(
  BOUNDARY +
  '(\\/(?:Users|home|Volumes|private|mnt|media|srv|opt|Applications|Desktop|Documents|Downloads|Library)\\/[^\\r\\n]*\\S)'
);

/**
 * 从文本里嗅出第一个本地路径。返回 { raw }（原样、含可能的尾随指令）或 null。
 * 纯字符串判断，不碰文件系统。
 */
export function detectLocalPath(text: string): LocalPathDetection | null {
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
export function resolveHint(raw: string, ops: LocalPathProbeOps): ResolvedLocalHint | null {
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
export function isFsRoot(d: string, dirname: (path: string) => string): boolean {
  if (!d) return true;
  try {
    if (dirname(d) === d) return true;
  } catch { /* ignore */ }
  return /^[A-Za-z]:[\\/]?$/.test(d) || d === '/';
}

// ---------------------------------------------------------------------------
// A0574/A0575 授权范围闸（纯决策面；fs/path 由调用方注入，main 进程接 OS 确认框）。
// 来源：workspace-syncAI src/main.js tooBroadDir(147-150) 等价小函数；判定在主进程做
// 不在渲染层做（渲染层是模型正文能到达的地方，这是一条安全边界）。
// ---------------------------------------------------------------------------

/** fs/path 注入面（main 用真实 node:fs/node:path；探针用临时目录+junction）。 */
export interface AdmissionProbeOps {
  realpath(path: string): string;
  resolve(path: string): string;
  dirname(path: string): string;
  home(): string;
}

/** 范围闸决策结果：通过时 path=realpath 解析后的最终目录；拒绝时具名原因。 */
export type AdmissionDecision =
  | { ok: true; path: string }
  | { ok: false; reason: 'path_required' | 'path_unresolvable' | 'too_broad' };

/**
 * 真实 canonical 目录是否「范围太大」：磁盘根/文件系统根/UNC share 根/用户主目录。
 * 输入须已是 realpath 解析后的目录；home 侧同样经 realpath 解析后比较
 * （alias/junction 落到同一真实目录即命中，不做字符串比较）。
 */
export function isTooBroadDir(dir: string, ops: Pick<AdmissionProbeOps, 'resolve' | 'dirname' | 'realpath' | 'home'>): boolean {
  if (!dir) return true;
  let homeResolved: string;
  try { homeResolved = ops.resolve(ops.realpath(ops.home())); } catch { homeResolved = ops.resolve(ops.home()); }
  return isFsRoot(dir, ops.dirname) || ops.resolve(dir) === homeResolved;
}

/**
 * 程序化改工作区根的纯决策（admitWorkspaceRoot 的可测核心）：
 * ① 非空字符串校验 → ② realpath 解析（失败具名 path_unresolvable）→
 * ③ isTooBroadDir 范围闸（盘根/UNC share 根/home 具名 too_broad）。
 * 通过≠生效：main 进程还要弹 OS 级确认框，确认才写设置。
 */
export function decideWorkspaceRootAdmission(rawPath: unknown, ops: AdmissionProbeOps): AdmissionDecision {
  const raw = typeof rawPath === 'string' ? rawPath.trim() : '';
  if (!raw) return { ok: false, reason: 'path_required' };
  let resolved: string;
  try { resolved = ops.resolve(ops.realpath(raw)); } catch { return { ok: false, reason: 'path_unresolvable' }; }
  if (isTooBroadDir(resolved, ops)) return { ok: false, reason: 'too_broad' };
  return { ok: true, path: resolved };
}
