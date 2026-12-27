/**
 * DSH Loader patch 方言解析（wire 边界具名件之二，协议升级只改 wire/ 一处）。
 */
import { DshBridgeError } from '../errors.js';

export interface PatchRow { id?: string; name?: string; disabled?: boolean | null; config?: Record<string, unknown> }
interface Line { indent: number; text: string; no: number }
interface Cursor { lines: Line[]; pos: number; sourceName: string }

const patchErr = (msg: string): never => { throw new DshBridgeError('bridge_unsupported_patch', msg); };
const sourceLineRef = (line: number): string => `patch line ${line}`;

function contentLines(raw: string): Line[] {
  const out: Line[] = [];
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const noComment = stripComment(lines[i]!);
    if (noComment.trim() === '') continue;
    out.push({ indent: noComment.length - noComment.trimStart().length, text: noComment.trim(), no: i + 1 });
  }
  return out;
}

function parseListAt(c: Cursor, listIndent: number): unknown[] {
  const out: unknown[] = [];
  for (;;) {
    const cur = c.lines[c.pos];
    if (!cur || cur.indent !== listIndent || !(cur.text === '-' || cur.text.startsWith('- '))) break;
    c.pos++;
    const rest = cur.text === '-' ? '' : cur.text.slice(2);
    if (rest.trim() === '') {
      const deeper = c.lines[c.pos];
      out.push(deeper && deeper.indent > listIndent ? parseValueAt(c, deeper.indent, deeper) : null);
    } else if (rest.trimStart().startsWith('{') || rest.trimStart().startsWith('[')) {
      out.push(parseFlow(rest.trim(), cur.no));
    } else {
      out.push(parseMapWithFirstKey(c, listIndent + 2, rest, cur.no));
    }
  }
  return out;
}

function parseValueAt(c: Cursor, indent: number, first: Line): unknown {
  if (first.text.startsWith('- ') || first.text === '-') return parseListAt(c, indent);
  c.pos++;
  if (first.text.startsWith('{') || first.text.startsWith('[')) return parseFlow(first.text, first.no);
  return splitKey(first.text) === undefined ? parseScalar(first.text, first.no) : parseMapWithFirstKey(c, indent, first.text, first.no);
}

function parseMapWithFirstKey(c: Cursor, keyIndent: number, firstText: string, firstLine: number): Record<string, unknown> {
  const map: Record<string, unknown> = {};
  let keyText = firstText, line = firstLine;
  for (;;) {
    const kv = splitKey(keyText);
    if (!kv) patchErr(`${c.sourceName}: expected key: value at line ${line}, got ${JSON.stringify(keyText)}`);
    const [key, rest] = kv!;
    if (rest.trim() === '') {
      const deeper = c.lines[c.pos];
      map[key] = !deeper || deeper.indent <= keyIndent ? null : parseValueAt(c, deeper.indent, deeper);
    } else {
      const t = rest.trim();
      map[key] = t.startsWith('{') || t.startsWith('[') ? parseFlow(t, line) : parseScalar(t, line);
    }
    const cur = c.lines[c.pos];
    if (!cur || cur.indent !== keyIndent || cur.text.startsWith('- ') || cur.text === '-') break;
    keyText = cur.text;
    line = cur.no;
    c.pos++;
  }
  return map;
}

export function parsePatchRows(text: string, sourceName: string): PatchRow[] {
  const c: Cursor = { lines: contentLines(text), pos: 0, sourceName };
  const first = c.lines[c.pos];
  if (!first) patchErr(`${sourceName}: patch file is empty`);
  if (first!.text === '---' || first!.text === '...') {
    patchErr(`${sourceName}: multi-document markers are outside the patch-dialect subset (line ${first!.no})`);
  }
  if (!first!.text.startsWith('-')) {
    patchErr(`${sourceName}: top level must be a list of rows (- id/name/...), got ${JSON.stringify(first!.text)}`);
  }
  const rootList = parseListAt(c, first!.indent);
  if (c.lines[c.pos] !== undefined) {
    patchErr(`${sourceName}: unexpected content after top-level list at line ${c.lines[c.pos]!.no}`);
  }
  return flattenRows(rootList, sourceName);
}

function flattenRows(rootList: unknown[], sourceName: string): PatchRow[] {
  const rows: PatchRow[] = [];
  for (const entry of rootList) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      patchErr(`${sourceName}: top-level patch entries must be maps, got ${JSON.stringify(entry)}`);
    }
    const map = entry as Record<string, unknown>;
    if ('insert' in map) {
      if (!Array.isArray(map.insert)) patchErr(`${sourceName}: insert must be a list of rows`);
      for (const row of map.insert as unknown[]) rows.push(rowOf(row, sourceName));
    } else {
      rows.push(rowOf(map, sourceName));
    }
  }
  return rows;
}

function rowOf(value: unknown, sourceName: string): PatchRow {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    patchErr(`${sourceName}: patch row must be a map, got ${JSON.stringify(value)}`);
  }
  const row: PatchRow = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (key === 'id' || key === 'name') {
      if (raw !== undefined && raw !== null && typeof raw !== 'string') patchErr(`${sourceName}: row.${key} must be a string, got ${JSON.stringify(raw)}`);
      row[key] = raw === null ? undefined : (raw as string);
    } else if (key === 'disabled') {
      if (raw !== null && typeof raw !== 'boolean') patchErr(`${sourceName}: row.disabled must be boolean|null (js expressions unsupported), got ${JSON.stringify(raw)}`);
      row.disabled = raw as boolean | null;
    } else if (key === 'config') {
      if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) patchErr(`${sourceName}: row.config must be a map, got ${JSON.stringify(raw)}`);
      row.config = (raw ?? undefined) as Record<string, unknown> | undefined;
    } else if (key === 'inject' || key === 'intercept' || key === 'isolate' || key === 'group') {
      patchErr(`${sourceName}: row.${key} is outside the Juscite patch-dialect subset (named refusal, not approximation)`);
    } else {
      patchErr(`${sourceName}: unknown row key ${JSON.stringify(key)}`);
    }
  }
  if (!row.name) patchErr(`${sourceName}: patch row without name (the Loader row name is the plugin package specifier)`);
  return row;
}

function stripComment(line: string): string {
  let inSingle = false, inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]!))) return line.slice(0, i);
  }
  return line;
}

function splitKey(text: string): [string, string] | undefined {
  const m = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/.exec(text);
  return m ? [m[1]!, m[2]!] : undefined;
}

function parseScalar(text: string, line: number): unknown {
  if (text.includes('!!') || text.startsWith('&') || text.startsWith('*')) patchErr(`${sourceLineRef(line)}: tags/anchors/aliases (e.g. !!js expressions) are outside the patch-dialect subset`);
  if (text.startsWith('|') || text.startsWith('>')) patchErr(`${sourceLineRef(line)}: block scalars (|/>) are outside the patch-dialect subset`);
  if (text === '---' || text === '...') patchErr(`${sourceLineRef(line)}: multi-document markers are outside the patch-dialect subset`);
  if (text === 'null' || text === '~' || text === '') return null;
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  if ((text.startsWith('"') && text.endsWith('"') && text.length >= 2) || (text.startsWith("'") && text.endsWith("'") && text.length >= 2)) return text.slice(1, -1);
  return text;
}

interface FlowState { text: string; i: number; line: number }
const skipWs = (s: FlowState): void => { while (s.i < s.text.length && /\s/.test(s.text[s.i]!)) s.i++; };

function parseFlowArray(s: FlowState): unknown[] {
  s.i++;
  const arr: unknown[] = [];
  skipWs(s);
  if (s.text[s.i] === ']') { s.i++; return arr; }
  for (;;) {
    arr.push(parseFlowValue(s));
    skipWs(s);
    if (s.text[s.i] === ',') { s.i++; continue; }
    if (s.text[s.i] === ']') { s.i++; return arr; }
    patchErr(`${sourceLineRef(s.line)}: malformed inline list near ${JSON.stringify(s.text.slice(s.i, s.i + 10))}`);
  }
}

function parseFlowMap(s: FlowState): Record<string, unknown> {
  s.i++;
  const map: Record<string, unknown> = {};
  skipWs(s);
  if (s.text[s.i] === '}') { s.i++; return map; }
  for (;;) {
    skipWs(s);
    const m = /^([A-Za-z][A-Za-z0-9_-]*)\s*:/.exec(s.text.slice(s.i));
    if (!m) patchErr(`${sourceLineRef(s.line)}: malformed inline map key near ${JSON.stringify(s.text.slice(s.i, s.i + 10))}`);
    s.i += m![0].length;
    map[m![1]!] = parseFlowValue(s);
    skipWs(s);
    if (s.text[s.i] === ',') { s.i++; continue; }
    if (s.text[s.i] === '}') { s.i++; return map; }
    patchErr(`${sourceLineRef(s.line)}: malformed inline map near ${JSON.stringify(s.text.slice(s.i, s.i + 10))}`);
  }
}

function parseFlowValue(s: FlowState): unknown {
  skipWs(s);
  if (s.text[s.i] === '[') return parseFlowArray(s);
  if (s.text[s.i] === '{') return parseFlowMap(s);
  let depth = 0, end = s.i;
  while (end < s.text.length) {
    const c = s.text[end]!;
    if (depth === 0 && (c === ',' || c === ']' || c === '}')) break;
    if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') depth--;
    end++;
  }
  const raw = s.text.slice(s.i, end).trim();
  s.i = end;
  return parseScalar(raw, s.line);
}

function parseFlow(text: string, line: number): unknown {
  const s: FlowState = { text, i: 0, line };
  const value = parseFlowValue(s);
  skipWs(s);
  if (s.i !== s.text.length) patchErr(`${sourceLineRef(line)}: trailing content in inline flow near ${JSON.stringify(s.text.slice(s.i, s.i + 10))}`);
  return value;
}
