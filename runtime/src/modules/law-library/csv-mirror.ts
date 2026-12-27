/**
 * lccc 唯一镜像读取、流式 CSV 扫描与镜像锚点快照存储。
 */
import { createHash } from 'node:crypto';
import { closeSync, createReadStream, existsSync, openSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type Database from 'better-sqlite3';
import { openModuleSqlite } from '../../shared/runtime-utils.js';
import type { MirrorFacets } from './search-facets.js';

export const MIRROR_CSVS = ['legal_documents.csv', 'legal_contents.csv', 'legal_relations.csv', 'legal_sources.csv'] as const;
export const MIRROR_SHA = 'SHA256SUMS';
export const DOCS_CSV = 'legal_documents.csv';
export const CONTENTS_CSV = 'legal_contents.csv';
export const WJBS_PREFIX = '1.2.156.3005.6-';

export interface MirrorSnapshot {
  root: string; complete: boolean;
  files: { name: string; bytes: number | null; present: boolean }[];
  shaEntries: number | null; shaSelf256: string | null;
  docsHeaderFields: string[]; capturedAt: number;
}

const ANCHOR_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS mirror_snapshot (
    id INTEGER PRIMARY KEY, root TEXT NOT NULL, complete INTEGER NOT NULL,
    files_json TEXT NOT NULL, sha_entries INTEGER, sha_self256 TEXT,
    docs_header_json TEXT NOT NULL, captured_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS facets_cache (
    fingerprint TEXT PRIMARY KEY, facets_json TEXT NOT NULL, captured_at INTEGER NOT NULL);
`;

export class MirrorAnchorStore {
  private readonly db: Database.Database;
  constructor(dbPath: string) { this.db = openModuleSqlite(dbPath, ANCHOR_SCHEMA_SQL); }

  put(s: MirrorSnapshot): void {
    this.db.prepare('INSERT INTO mirror_snapshot (root, complete, files_json, sha_entries, sha_self256, docs_header_json, captured_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(s.root, s.complete ? 1 : 0, JSON.stringify(s.files), s.shaEntries, s.shaSelf256, JSON.stringify(s.docsHeaderFields), s.capturedAt);
  }

  latest(): (MirrorSnapshot & { id: number }) | undefined {
    const r = this.db.prepare('SELECT * FROM mirror_snapshot ORDER BY id DESC LIMIT 1').get() as
      | { id: number; root: string; complete: number; files_json: string; sha_entries: number | null; sha_self256: string | null; docs_header_json: string; captured_at: number } | undefined;
    if (!r) return undefined;
    return {
      id: r.id, root: r.root, complete: r.complete === 1, files: JSON.parse(r.files_json) as MirrorSnapshot['files'],
      shaEntries: r.sha_entries, shaSelf256: r.sha_self256, docsHeaderFields: JSON.parse(r.docs_header_json) as string[], capturedAt: r.captured_at,
    };
  }

  getFacets(fingerprint: string): { facets: MirrorFacets; capturedAt: number } | undefined {
    const r = this.db.prepare('SELECT * FROM facets_cache WHERE fingerprint = ?').get(fingerprint) as { facets_json: string; captured_at: number } | undefined;
    return r ? { facets: JSON.parse(r.facets_json) as MirrorFacets, capturedAt: r.captured_at } : undefined;
  }

  putFacets(f: MirrorFacets): void {
    this.db.prepare('INSERT OR REPLACE INTO facets_cache (fingerprint, facets_json, captured_at) VALUES (?, ?, ?)').run(f.fingerprint, JSON.stringify(f), f.scannedAt);
  }

  close(): void { this.db.close(); }
}

export function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '', inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (inQuotes) {
      if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else inQuotes = false; }
      else cur += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

class CsvLineAssembler {
  private buf = '';
  push(line: string): string | null {
    this.buf = this.buf === '' ? line : `${this.buf}\n${line}`;
    if ((this.buf.replace(/""/g, '').split('"').length - 1) % 2 === 0) {
      const logical = this.buf;
      this.buf = '';
      return logical;
    }
    return null;
  }
}

export function zipRow(header: string[], cells: string[]): Record<string, string> {
  const row: Record<string, string> = {};
  for (let i = 0; i < header.length; i++) row[header[i]!] = cells[i] ?? '';
  return row;
}

/** 统一流式 CSV 逻辑行扫描（#64：早停显式 destroy 输入流，避免 fd 泄漏）。 */
export function scanCsvLines(
  root: string, file: string,
  visit: (header: string[], logical: string) => boolean | void,
  onHeader?: (header: string[]) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const input = createReadStream(join(root, file), { encoding: 'utf8' });
    const rl = createInterface({ input, crlfDelay: Infinity });
    const asm = new CsvLineAssembler();
    let header: string[] | null = null, first = true, stopped = false;
    rl.on('line', (line) => {
      if (stopped) return;
      const logical = asm.push(first ? line.replace(/^\uFEFF/, '') : line);
      if (logical === null) return;
      if (first) { first = false; header = parseCsvLine(logical); onHeader?.(header); return; }
      if (visit(header!, logical) === false) { stopped = true; rl.close(); rl.emit('close'); input.destroy(); }
    });
    rl.on('close', () => { stopped = true; resolve(); });
    rl.on('error', (err) => { input.destroy(); reject(err); });
  });
}

export function scanCsvRows(
  root: string, file: string, visit: (header: string[], cells: string[]) => boolean | void,
): Promise<void> {
  return scanCsvLines(root, file, (header, logical) => visit(header, parseCsvLine(logical)));
}

export async function readCsvHead(root: string, file: string, maxRows: number): Promise<{ header: string[]; rows: Record<string, string>[] }> {
  let header: string[] = [];
  const rows: Record<string, string>[] = [];
  await scanCsvLines(root, file, (h, logical) => {
    rows.push(zipRow(h, parseCsvLine(logical)));
    if (rows.length >= maxRows) return false;
  }, (h) => { header = h; });
  return { header, rows };
}

export async function findDocumentById(root: string, file: string, id: string): Promise<Record<string, string> | undefined> {
  let found: Record<string, string> | undefined;
  await scanCsvLines(root, file, (header, logical) => {
    const comma = logical.indexOf(',');
    const headCell = logical.startsWith('"') ? parseCsvLine(logical)[0] ?? '' : logical.slice(0, comma > 0 ? comma : logical.length);
    if (headCell !== id) return;
    found = zipRow(header, parseCsvLine(logical));
    return false;
  });
  return found;
}

export async function findDocumentByKey(root: string, key: string): Promise<Record<string, string> | undefined> {
  let found: Record<string, string> | undefined;
  const keyBody = key.startsWith(WJBS_PREFIX) ? key.slice(WJBS_PREFIX.length) : key;
  const keyPrefixed = key.startsWith(WJBS_PREFIX) ? key : WJBS_PREFIX + key;
  await scanCsvLines(root, DOCS_CSV, (header, logical) => {
    if (!logical.includes(key) && !logical.includes(keyBody)) return;
    const cells = parseCsvLine(logical);
    const wjbs = (cells[0] ?? '').trim();
    const btCol = header.indexOf('BT');
    const bt = btCol >= 0 ? (cells[btCol] ?? '').trim() : '';
    if (wjbs === key || wjbs === keyBody || wjbs === keyPrefixed || (bt !== '' && bt === key)) {
      found = zipRow(header, cells);
      return false;
    }
  });
  return found;
}

export function shaSumsStats(root: string): Promise<{ entries: number; self256: string }> {
  return new Promise((resolve, reject) => {
    let entries = 0;
    const rl = createInterface({ input: createReadStream(join(root, MIRROR_SHA), { encoding: 'utf8' }), crlfDelay: Infinity });
    rl.on('line', () => { entries++; });
    rl.on('close', () => {
      const h = createHash('sha256');
      const fd = openSync(join(root, MIRROR_SHA), 'r');
      const buf = Buffer.alloc(1 << 20);
      try {
        for (;;) {
          const n = readSync(fd, buf, 0, buf.length, null);
          if (n === 0) break;
          h.update(n === buf.length ? buf : buf.subarray(0, n));
        }
      } finally { closeSync(fd); }
      resolve({ entries, self256: h.digest('hex') });
    });
    rl.on('error', reject);
  });
}

export function csvHeaderFields(root: string, file: string): string[] {
  const fd = openSync(join(root, file), 'r');
  try {
    const buf = Buffer.alloc(65536);
    const n = readSync(fd, buf, 0, buf.length, null);
    const head = buf.toString('utf8', 0, n).replace(/^\uFEFF/, '');
    const nl = head.indexOf('\n');
    return parseCsvLine(nl >= 0 ? head.slice(0, nl).replace(/\r$/, '') : head);
  } finally { closeSync(fd); }
}

export async function mirrorFingerprint(root: string): Promise<string> {
  const { entries } = await shaSumsStats(root);
  return `${statSync(join(root, DOCS_CSV)).size}:${entries}`;
}

export async function captureMirrorSnapshot(root: string): Promise<MirrorSnapshot> {
  const files: MirrorSnapshot['files'] = [...MIRROR_CSVS, MIRROR_SHA].map((name) => {
    const p = join(root, name), present = existsSync(p);
    return { name, present, bytes: present ? statSync(p).size : null };
  });
  const shaPresent = existsSync(join(root, MIRROR_SHA));
  const sha = shaPresent ? await shaSumsStats(root) : { entries: 0, self256: '' };
  return {
    root, complete: files.every((f) => f.present), files,
    shaEntries: shaPresent ? sha.entries : null, shaSelf256: shaPresent ? sha.self256 : null,
    docsHeaderFields: existsSync(join(root, DOCS_CSV)) ? csvHeaderFields(root, DOCS_CSV) : [],
    capturedAt: Date.now(),
  };
}
