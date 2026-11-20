/**
 * DSH bundle manifest 读取 + Loader patch 方言解析（批2-01 架-1）。
 *
 * 对照词典（只读参照）：
 *   - DSH 参照笔记（2026-11-19）§2.1：`package.json` 的 `dsh.bundle.patch` 是 bundle
 *     识别的必要条件（无 bundle 声明 → `not-bundle`）；patch 可为单文件或有序
 *     数组（相对包根）；`dsh.bundle.platforms` 缺省=全平台。
 *   - DSH 参照笔记 §2.3：组合行有 id/name（包说明符）/config，可选
 *     disabled/inject/intercept/isolate；`insert: [rows]` 追加行；带 id 无
 *     insert 的 patch 替换目标行（config 整体替换不深合并）；`!!js` 表达式在
 *     挂载决策时对 Loader 上下文求值。
 *   - P1-HOST-API.md §1.3：行 name=包名由 Loader 解析；`@juscite/dsh-cases`
 *     实例 patch 即 `- insert: [{id, name}]`。
 *
 * 方言子集（诚实边界）：本解析器只收「生态真实 bundle 的常见形态」——
 * 块式列表/块式 map（`- id: x` + 同列兄弟键 + config 嵌套块）、行内流
 * `[{id: x, name: y}]` 一层、标量。锚点/别名、多文档、块标量（|/>）、
 * `!!js`/`!!` 标签、行内 inject/intercept/isolate 键一律 `bridge_unsupported_patch`
 * 具名失败——宿主不猜语义（`!!js` 是 Loader 上下文运行时求值面，宿主没有
 * 该上下文；静默近似会让插件在错误组合下静默跑错）。
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DshBridgeError } from './errors.js';
import { DSH_RUNTIME_PIN, evaluatePluginDshCompatibility } from './compat.js';

// ---------------------------------------------------------------------------
// manifest（package.json 的 dsh 字段，notes §2.1 schema 子集）
// ---------------------------------------------------------------------------

export interface DshBundleManifest {
  platforms?: string[];
  patch: string | string[];
}

/** `dsh.client` 浏览器半端声明（notes-plugin-ui.md §4；本宿主只收 platform，
 * inject 模块图不构建——client bundle 按包 exports 原样出线，物化在壳渲染端）。 */
export interface DshClientManifest {
  platform?: string;
}

export interface DshPackageManifestLite {
  name: string;
  version?: string;
  main?: string;
  exports?: Record<string, unknown>;
  dsh?: { bundle?: DshBundleManifest; client?: DshClientManifest };
}

/** 读包 manifest 并校验 bundle 声明（not-bundle 语义照 DSH plugin-manager）。
 * 批5-01 起含 engines.dsh/peer 兼容校验（钉定运行时 DSH_RUNTIME_PIN，判定
 * 骨架=生态 plugin-compatibility 件转写，见 dsh/compat.ts；unmet=bridge_bad_
 * manifest 具名拒，豁免面具名不搬——主仓宿主无 profile 体系）。opts.runtime
 * Version 供探针注入测试钉定值。 */
export function readBundleManifest(pkgDir: string, opts?: { runtimeVersion?: string }): { manifest: DshPackageManifestLite; pkgDir: string } {
  const manifestPath = join(pkgDir, 'package.json');
  let raw: string;
  try {
    raw = readFileSync(manifestPath, 'utf8');
  } catch (err) {
    throw new DshBridgeError('bridge_bad_manifest', `cannot read package.json at ${pkgDir}: ${String((err as Error)?.message ?? err)}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (err) {
    throw new DshBridgeError('bridge_bad_manifest', `package.json at ${pkgDir} is not valid JSON: ${String((err as Error)?.message ?? err)}`);
  }
  const manifest = json as DshPackageManifestLite;
  if (typeof manifest?.name !== 'string' || !manifest.name.trim()) {
    throw new DshBridgeError('bridge_bad_manifest', `package ${manifest.name} has no name`);
  }
  const patch = manifest.dsh?.bundle?.patch;
  if (typeof patch !== 'string' && !Array.isArray(patch)) {
    // DSH 口径：declaring no bundle → fails with `not-bundle`
    throw new DshBridgeError('bridge_bad_manifest', `package ${manifest.name} declares no dsh.bundle.patch - not-bundle (a package declaring no bundle is not a bundle)`);
  }
  // 批5-01：engines.dsh/peer 兼容校验（A-12 消账；清单格式错误同归 bridge_bad_manifest）
  const compat = evaluatePluginDshCompatibility(manifest as unknown as Record<string, unknown>, opts?.runtimeVersion ?? DSH_RUNTIME_PIN);
  if (compat) {
    throw new DshBridgeError('bridge_bad_manifest', `package ${manifest.name} is incompatible with pinned dsh runtime ${compat.runtimeVersion}: requirements ${JSON.stringify(compat.requirements)} (engines.dsh/peer 校验=批5-01 接入；豁免面未搬，unmet 恒拒 fail-closed)`);
  }
  return { manifest, pkgDir: resolve(pkgDir) };
}

/** 平台声明检查（notes §2.1/§7.1：缺省=全平台；额外接受 wsl）。 */
export function platformSupported(manifest: DshPackageManifestLite, platform: string): boolean {
  const declared = manifest.dsh?.bundle?.platforms;
  if (!Array.isArray(declared) || declared.length === 0) return true;
  return declared.includes(platform) || declared.includes('wsl');
}

/**
 * 批4-01（issue #4 项 1，L2 壳 slots）：client 半端入口解析（批4-01 生态解剖
 * 口径：dsh-context@0.86.0 与 DSH-better-sidebar@0.32.1 两真实包均以
 * `exports["./client"]` 指向打包产物 lib/client.js——打包形态为
 * `window.__ModuleLoader__.load({id, factory})` 懒 CJS 注册）。字符串或
 * `{ default }` 形态均可；无声明 = 无 client 半端（返回 null，纯 Node 插件）。
 */
export function clientEntryOf(manifest: DshPackageManifestLite): string | null {
  const raw = manifest.exports?.['./client'];
  let rel: unknown;
  if (typeof raw === 'string') {
    rel = raw;
  } else if (raw && typeof raw === 'object' && typeof (raw as { default?: unknown }).default === 'string') {
    rel = (raw as { default: string }).default;
  } else {
    return null;
  }
  const cleaned = String(rel).replace(/^\.\//, '').trim();
  return cleaned || null;
}

/** patch 相对路径列表（有序；相对包根）。 */
export function patchPathsOf(manifest: DshPackageManifestLite): string[] {
  const patch = manifest.dsh?.bundle?.patch;
  return typeof patch === 'string' ? [patch] : (patch as string[]);
}

// ---------------------------------------------------------------------------
// Loader patch 方言子集解析（YAML 子集；不引第三方 YAML 依赖——runtime 依赖面
// 是资产，见 module-contract §0.3/§7.1）
// ---------------------------------------------------------------------------

export interface PatchRow {
  id?: string;
  /** 包说明符（Loader 按其 import 插件；本宿主按包名 staging 解析）。 */
  name?: string;
  disabled?: boolean | null;
  /** 行 config（普通 JSON 值；`!!js` 不支持）。 */
  config?: Record<string, unknown>;
}

/** 结构化位置错误（带行号，方便插件作者定位）；统一归 bridge_unsupported_patch。 */
class PatchParseError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(`message=${message} (patch line ${line})`);
    this.name = 'PatchParseError';
  }
}

/** 去注释后的有效行（indent=缩进列，text=去缩进去注释的行内容）。 */
interface Line {
  indent: number;
  text: string;
  no: number;
}

function contentLines(raw: string): Line[] {
  const out: Line[] = [];
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const noComment = stripComment(lines[i]!);
    if (noComment.trim() === '') continue;
    const indent = noComment.length - noComment.trimStart().length;
    out.push({ indent, text: noComment.trim(), no: i + 1 });
  }
  return out;
}

export function parsePatchRows(text: string, sourceName: string): PatchRow[] {
  const lines = contentLines(text);
  let pos = 0;
  const peek = (): Line | undefined => lines[pos];
  const advance = () => {
    pos++;
  };

  if (peek() === undefined) {
    throw new DshBridgeError('bridge_unsupported_patch', `${sourceName}: patch file is empty`);
  }
  const first = peek()!;
  if (first.text === '---' || first.text === '...') {
    throw new DshBridgeError('bridge_unsupported_patch', `${sourceName}: multi-document markers are outside the patch-dialect subset (line ${first.no})`);
  }
  if (!first.text.startsWith('-')) {
    throw new DshBridgeError('bridge_unsupported_patch', `${sourceName}: top level must be a list of rows (- id/name/...), got ${JSON.stringify(first.text)}`);
  }
  const rootList = parseListAt(first.indent);
  if (peek() !== undefined) {
    throw new DshBridgeError('bridge_unsupported_patch', `${sourceName}: unexpected content after top-level list at line ${peek()!.no}`);
  }
  return flattenRows(rootList, sourceName);

  // ---- 块式列表（'- ' 项，同一缩进列） ----
  function parseListAt(listIndent: number): unknown[] {
    const out: unknown[] = [];
    for (;;) {
      const cur = peek();
      if (cur === undefined || cur.indent !== listIndent || !(cur.text === '-' || cur.text.startsWith('- '))) break;
      advance();
      const rest = cur.text === '-' ? '' : cur.text.slice(2);
      if (rest.trim() === '') {
        // 块式 item：结构在更深缩进（未消耗；parseValueAt 自行消耗首行）
        const deeper = peek();
        out.push(deeper !== undefined && deeper.indent > listIndent ? parseValueAt(deeper.indent, deeper) : null);
      } else if (rest.trimStart().startsWith('{') || rest.trimStart().startsWith('[')) {
        // 行内流 item：`- {id: x, name: y}`
        out.push(parseFlow(rest.trim(), cur.no));
      } else {
        // `- key: value`：map 的键列 = '-' 列 + 2（'- ' 两字符）
        const keyIndent = listIndent + 2;
        out.push(parseMapWithFirstKey(keyIndent, rest, cur.no));
      }
    }
    return out;
  }

  /** 从已确认的值位置解析（消耗首行）。列表首行交给 parseListAt 的循环消耗。 */
  function parseValueAt(indent: number, first: Line): unknown {
    if (first.text.startsWith('- ') || first.text === '-') return parseListAt(indent);
    advance();
    if (first.text.startsWith('{') || first.text.startsWith('[')) return parseFlow(first.text, first.no);
    const kv = splitKey(first.text);
    if (kv === undefined) return parseScalar(first.text, first.no);
    return parseMapWithFirstKey(indent, first.text, first.no);
  }

  /** 块式 map：第一个键行（text 已 advance 或由调用方处理），键都在 keyIndent 列。 */
  function parseMapWithFirstKey(keyIndent: number, firstText: string, firstLine: number): Record<string, unknown> {
    const map: Record<string, unknown> = {};
    let keyText = firstText;
    let line = firstLine;
    for (;;) {
      const kv = splitKey(keyText);
      if (kv === undefined) {
        throw new DshBridgeError('bridge_unsupported_patch', `${sourceName}: expected key: value at line ${line}, got ${JSON.stringify(keyText)}`);
      }
      const [key, rest] = kv;
      if (rest.trim() === '') {
        const deeper = peek();
        if (deeper === undefined || deeper.indent <= keyIndent) {
          map[key] = null;
        } else {
          map[key] = parseValueAt(deeper.indent, deeper);
        }
      } else {
        map[key] = parseScalarOrFlow(rest.trim(), line);
      }
      const cur = peek();
      if (cur === undefined || cur.indent !== keyIndent || cur.text.startsWith('- ') || cur.text === '-') break;
      keyText = cur.text;
      line = cur.no;
      advance();
    }
    return map;
  }

  function parseScalarOrFlow(text: string, line: number): unknown {
    if (text.startsWith('{') || text.startsWith('[')) return parseFlow(text, line);
    return parseScalar(text, line);
  }
}

/** 顶层入口返回原始结构（list），insert 展开成行。 */
function flattenRows(rootList: unknown[], sourceName: string): PatchRow[] {
  const rows: PatchRow[] = [];
  for (const entry of rootList) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new DshBridgeError('bridge_unsupported_patch', `${sourceName}: top-level patch entries must be maps, got ${JSON.stringify(entry)}`);
    }
    const map = entry as Record<string, unknown>;
    if ('insert' in map) {
      const insertList = map.insert;
      if (!Array.isArray(insertList)) {
        throw new DshBridgeError('bridge_unsupported_patch', `${sourceName}: insert must be a list of rows`);
      }
      for (const row of insertList) rows.push(rowOf(row, sourceName));
    } else {
      rows.push(rowOf(map, sourceName));
    }
  }
  return rows;
}

function rowOf(value: unknown, sourceName: string): PatchRow {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new DshBridgeError('bridge_unsupported_patch', `${sourceName}: patch row must be a map, got ${JSON.stringify(value)}`);
  }
  const map = value as Record<string, unknown>;
  const row: PatchRow = {};
  for (const [key, raw] of Object.entries(map)) {
    switch (key) {
      case 'id':
      case 'name':
        if (raw !== undefined && raw !== null && typeof raw !== 'string') {
          throw new DshBridgeError('bridge_unsupported_patch', `${sourceName}: row.${key} must be a string, got ${JSON.stringify(raw)}`);
        }
        row[key] = raw === null ? undefined : (raw as string);
        break;
      case 'disabled':
        if (raw !== null && typeof raw !== 'boolean') {
          throw new DshBridgeError('bridge_unsupported_patch', `${sourceName}: row.disabled must be boolean|null (js expressions unsupported), got ${JSON.stringify(raw)}`);
        }
        row.disabled = raw as boolean | null;
        break;
      case 'config':
        if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
          throw new DshBridgeError('bridge_unsupported_patch', `${sourceName}: row.config must be a map, got ${JSON.stringify(raw)}`);
        }
        row.config = (raw ?? undefined) as Record<string, unknown> | undefined;
        break;
      case 'inject':
      case 'intercept':
      case 'isolate':
      case 'group':
        throw new DshBridgeError('bridge_unsupported_patch', `${sourceName}: row.${key} is outside the Juscite patch-dialect subset (named refusal, not approximation)`);
      default:
        throw new DshBridgeError('bridge_unsupported_patch', `${sourceName}: unknown row key ${JSON.stringify(key)}`);
    }
  }
  if (!row.name) {
    throw new DshBridgeError('bridge_unsupported_patch', `${sourceName}: patch row without name (the Loader row name is the plugin package specifier)`);
  }
  return row;
}

// ---- 词法助手 ----

function stripComment(line: string): string {
  // 只剥「前面是空白/行首的 #」；引号内的 # 不剥
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]!))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function splitKey(text: string): [string, string] | undefined {
  // key: value；子集裸键
  const match = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/.exec(text);
  if (!match) return undefined;
  return [match[1]!, match[2]!];
}

function parseScalar(text: string, line: number): unknown {
  if (text.includes('!!') || text.startsWith('&') || text.startsWith('*')) {
    throw new DshBridgeError('bridge_unsupported_patch', `${sourceLineRef(line)}: tags/anchors/aliases (e.g. !!js expressions) are outside the patch-dialect subset`);
  }
  if (text === '|' || text === '>' || text.startsWith('|') || text.startsWith('>')) {
    throw new DshBridgeError('bridge_unsupported_patch', `${sourceLineRef(line)}: block scalars (|/>) are outside the patch-dialect subset`);
  }
  if (text === '---' || text === '...') {
    throw new DshBridgeError('bridge_unsupported_patch', `${sourceLineRef(line)}: multi-document markers are outside the patch-dialect subset`);
  }
  if (text === 'null' || text === '~' || text === '') return null;
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  if ((text.startsWith('"') && text.endsWith('"') && text.length >= 2) || (text.startsWith("'") && text.endsWith("'") && text.length >= 2)) {
    return text.slice(1, -1);
  }
  return text;
}

function sourceLineRef(line: number): string {
  return `patch line ${line}`;
}

/** 行内流（[..] / {..}；元素递归标量/流）。 */
function parseFlow(text: string, line: number): unknown {
  let i = 0;
  const skipWs = () => {
    while (i < text.length && /\s/.test(text[i]!)) i++;
  };
  const parseValue = (): unknown => {
    skipWs();
    const ch = text[i];
    if (ch === '[') {
      i++;
      const arr: unknown[] = [];
      skipWs();
      if (text[i] === ']') {
        i++;
        return arr;
      }
      for (;;) {
        arr.push(parseValue());
        skipWs();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === ']') {
          i++;
          return arr;
        }
        throw new DshBridgeError('bridge_unsupported_patch', `${sourceLineRef(line)}: malformed inline list near ${JSON.stringify(text.slice(i, i + 10))}`);
      }
    }
    if (ch === '{') {
      i++;
      const map: Record<string, unknown> = {};
      skipWs();
      if (text[i] === '}') {
        i++;
        return map;
      }
      for (;;) {
        skipWs();
        const m = /^([A-Za-z][A-Za-z0-9_-]*)\s*:/.exec(text.slice(i));
        if (!m) {
          throw new DshBridgeError('bridge_unsupported_patch', `${sourceLineRef(line)}: malformed inline map key near ${JSON.stringify(text.slice(i, i + 10))}`);
        }
        const key = m[1]!;
        i += m[0].length;
        map[key] = parseValue();
        skipWs();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === '}') {
          i++;
          return map;
        }
        throw new DshBridgeError('bridge_unsupported_patch', `${sourceLineRef(line)}: malformed inline map near ${JSON.stringify(text.slice(i, i + 10))}`);
      }
    }
    // 标量：读到 , ] } 或结尾（括号深度归零处）
    let depth = 0;
    let end = i;
    while (end < text.length) {
      const c = text[end]!;
      if (depth === 0 && (c === ',' || c === ']' || c === '}')) break;
      if (c === '[' || c === '{') depth++;
      else if (c === ']' || c === '}') depth--;
      end++;
    }
    const raw = text.slice(i, end).trim();
    i = end;
    return parseScalar(raw, line);
  };
  const value = parseValue();
  skipWs();
  if (i !== text.length) {
    throw new DshBridgeError('bridge_unsupported_patch', `${sourceLineRef(line)}: trailing content in inline flow near ${JSON.stringify(text.slice(i, i + 10))}`);
  }
  return value;
}

/** 读一个 patch 文件并解析（patchPath 相对包根）。 */
export function readPatchRows(pkgDir: string, patchPath: string): PatchRow[] {
  const full = resolve(pkgDir, patchPath);
  let text: string;
  try {
    text = readFileSync(full, 'utf8');
  } catch (err) {
    throw new DshBridgeError('bridge_bad_manifest', `cannot read patch file ${patchPath} of package at ${pkgDir}: ${String((err as Error)?.message ?? err)}`);
  }
  return parsePatchRows(text, patchPath);
}
