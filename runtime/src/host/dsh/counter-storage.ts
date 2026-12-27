/**
 * DSH hub 柜台持久存储件：G5 storageDomain（原子落盘 KvTable）与 G8 workingDirectory。
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { errorMessage } from '../../shared/runtime-utils.js';
import { DshBridgeError } from './errors.js';

export type DshStorageErrorCode = 'already-open' | 'facet-unsupported' | 'invalid-record' | 'missing-key' | 'closed';

export class DshStorageError extends Error {
  constructor(readonly code: DshStorageErrorCode, message: string) {
    super(`[${code}] ${message}`);
    this.name = 'DshStorageError';
  }
}

export interface DshDomainDef { name: string; version: number; tables: Record<string, unknown> }
export interface DshDomainChangedEvent { domain: string; table: string; op: 'put' | 'delete' | 'deleteMany' | 'update'; keys: string[] }
export interface DshDomainTable {
  get(key: string): unknown; entries(): IterableIterator<[string, unknown]>; keys(): IterableIterator<string>;
  readonly size: number; put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<boolean>; deleteMany(keys: readonly string[]): Promise<number>;
  update(key: string, fn: (current: unknown) => unknown): Promise<unknown>;
}
export interface DshDomainHandle {
  readonly name: string; table(name: string): DshDomainTable;
  onChanged(cb: (ev: DshDomainChangedEvent) => void): () => void; close(): Promise<void>;
}

const DOMAIN_NAME_PATTERN = /^[a-z][a-z0-9_]*$/;
const FILE_FORMAT_VERSION = 1;
interface DshStoredFile { fileFormat: number; domain: string; domainVersion: number; tables: Record<string, Record<string, unknown>> }

let atomicWriteSeq = 0;
function atomicWriteJson(file: string, data: unknown): void {
  const tmp = `${file}.tmp-${process.pid}-${++atomicWriteSeq}`;
  const fd = openSync(tmp, 'w');
  try { writeFileSync(fd, JSON.stringify(data, null, 2), 'utf8'); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, file);
}

function extractValidator(desc: unknown): ((v: unknown) => unknown) | undefined {
  if (typeof desc !== 'object' || desc === null) return undefined;
  const d = desc as { parse?: unknown; schema?: { parse?: unknown } };
  if (typeof d.parse === 'function') return d.parse as (v: unknown) => unknown;
  if (d.schema && typeof d.schema === 'object' && typeof d.schema.parse === 'function') return d.schema.parse as (v: unknown) => unknown;
  return undefined;
}

function loadStoredDomainTables(file: string, domainName: string): Record<string, Record<string, unknown>> {
  if (!existsSync(file)) return {};
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(file, 'utf8')); }
  catch (err) { throw new Error(`storage: domain file ${file} is not valid JSON: ${errorMessage(err)}`); }
  const f = parsed as DshStoredFile;
  if (typeof f !== 'object' || f === null || f.fileFormat !== FILE_FORMAT_VERSION || f.domain !== domainName || typeof f.tables !== 'object' || f.tables === null) {
    throw new Error(`storage: domain file ${file} does not match the expected {fileFormat:${FILE_FORMAT_VERSION}, domain, domainVersion, tables} shape (named refusal, not silent reset)`);
  }
  return f.tables;
}

class OpenDomain implements DshDomainHandle {
  readonly name: string;
  private readonly tables = new Map<string, { validator: (v: unknown) => unknown; rows: Map<string, unknown>; handle: DshDomainTable }>();
  private readonly listeners: Array<(ev: DshDomainChangedEvent) => void> = [];
  private chain: Promise<void> = Promise.resolve();
  private closed = false;
  private readonly file: string;
  private readonly domainVersion: number;

  constructor(def: DshDomainDef, readonly pluginId: string, private readonly registry: DshStorageDomains) {
    this.name = def.name; this.domainVersion = def.version; this.file = join(registry.root, `${def.name}.json`);
    const rowsByTable = loadStoredDomainTables(this.file, def.name);
    for (const [t, desc] of Object.entries(def.tables)) {
      const validator = extractValidator(desc);
      if (!validator) throw new DshBridgeError('bridge_bad_decl', `domain ${def.name} table ${t}: schema without a parse() function is not supported (upstream validates records via zod parse; declare tables as {schema: zodObject} or {parse})`);
      const rows = new Map<string, unknown>(Object.entries(rowsByTable[t] ?? {}));
      this.tables.set(t, { validator, rows, handle: this.makeTableHandle(t, validator, rows) });
    }
  }

  private makeTableHandle(t: string, validator: (v: unknown) => unknown, rows: Map<string, unknown>): DshDomainTable {
    const self = this;
    return {
      get: (k) => { self.assertOpen(); return rows.get(k); },
      entries: () => { self.assertOpen(); return rows.entries(); },
      keys: () => { self.assertOpen(); return rows.keys(); },
      get size() { self.assertOpen(); return rows.size; },
      put: (k, v) => self.write(t, 'put', [k], (d) => { d[k] = self.validate(t, validator, v); return true; }).then(() => undefined),
      delete: (k) => self.write(t, 'delete', [k], (d) => (!(k in d) ? null : (delete d[k], true))).then((a) => a !== null),
      deleteMany: (ks) => self.write(t, 'deleteMany', [...ks], (d) => {
        const present = ks.filter((k) => k in d);
        if (!present.length) return null;
        for (const k of present) delete d[k];
        return present.length;
      }).then((n) => (n === null ? 0 : n)),
      update: (k, fn) => self.write(t, 'update', [k], (d) => {
        if (!(k in d)) throw new DshStorageError('missing-key', `domain ${self.name} table ${t}: update of missing key ${JSON.stringify(k)}`);
        const next = self.validate(t, validator, fn(d[k]));
        d[k] = next; return next;
      }),
    };
  }

  table(name: string): DshDomainTable {
    this.assertOpen();
    const t = this.tables.get(name);
    if (!t) throw new DshStorageError('facet-unsupported', `table ${JSON.stringify(name)} is not declared in domain ${this.name}`);
    return t.handle;
  }

  onChanged(cb: (ev: DshDomainChangedEvent) => void): () => void {
    if (typeof cb !== 'function') throw new DshBridgeError('bridge_bad_decl', `domain ${this.name}: onChanged needs a callback`);
    this.listeners.push(cb);
    return () => { const i = this.listeners.indexOf(cb); if (i >= 0) this.listeners.splice(i, 1); };
  }

  async close(): Promise<void> { this.markClosed(); await this.chain; this.registry.forget(this.name); }
  markClosed(): void { this.closed = true; this.listeners.length = 0; }
  private assertOpen(): void { if (this.closed) throw new DshStorageError('closed', `domain ${this.name} is closed`); }

  private validate(t: string, validator: (v: unknown) => unknown, value: unknown): unknown {
    let parsed: unknown;
    try { parsed = validator(value); }
    catch (err) { throw new DshStorageError('invalid-record', `domain ${this.name} table ${t}: record rejected by schema: ${errorMessage(err)}`); }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new DshStorageError('invalid-record', `domain ${this.name} table ${t}: records are plain objects, schema parse produced ${typeof parsed}`);
    return parsed;
  }

  private write<R>(t: string, op: DshDomainChangedEvent['op'], keys: string[], mutate: (draft: Record<string, unknown>) => R | null): Promise<R> {
    this.assertOpen();
    const run = this.chain.then(async (): Promise<R> => {
      const table = this.tables.get(t)!, draft: Record<string, unknown> = Object.fromEntries(table.rows);
      const result = mutate(draft);
      if (result === null) return null as R;
      const stored: DshStoredFile = { fileFormat: FILE_FORMAT_VERSION, domain: this.name, domainVersion: this.domainVersion, tables: {} };
      for (const [name, entry] of this.tables) stored.tables[name] = Object.fromEntries(entry.rows);
      stored.tables[t] = draft;
      atomicWriteJson(this.file, stored);
      table.rows.clear();
      for (const [k, v] of Object.entries(draft)) table.rows.set(k, v);
      for (const cb of [...this.listeners]) { try { cb({ domain: this.name, table: t, op, keys }); } catch (err) { console.warn(`[dsh-counter] domain ${this.name} changed listener threw: ${errorMessage(err)}`); } }
      return result;
    });
    this.chain = run.then(() => undefined, () => undefined);
    return run;
  }
}

export class DshStorageDomains {
  readonly root: string;
  private readonly openMap = new Map<string, OpenDomain>();
  constructor(dataDir: string) { this.root = join(dataDir, 'dsh-plugins', 'storages'); mkdirSync(this.root, { recursive: true }); }

  async open(pluginId: string, def: unknown): Promise<DshDomainHandle> {
    const d = def as Partial<DshDomainDef> | null;
    if (typeof d !== 'object' || d === null) throw new DshBridgeError('bridge_bad_decl', 'storageDomain.open needs a domain definition {name, version, tables}');
    if (typeof d.name !== 'string' || !DOMAIN_NAME_PATTERN.test(d.name)) throw new DshBridgeError('bridge_bad_decl', `domain name ${JSON.stringify(d?.name)} must match ^[a-z][a-z0-9_]*$ (upstream unit-name rule)`);
    if (typeof d.version !== 'number' || !Number.isFinite(d.version)) throw new DshBridgeError('bridge_bad_decl', `domain ${d.name}: version must be a number`);
    if (typeof d.tables !== 'object' || d.tables === null || Array.isArray(d.tables)) throw new DshBridgeError('bridge_bad_decl', `domain ${d.name}: tables must be a map of table descriptors`);
    const existing = this.openMap.get(d.name);
    if (existing) throw new DshStorageError('already-open', `domain ${d.name} is already open (opened by ${existing.pluginId})`);
    const domain = new OpenDomain(d as DshDomainDef, pluginId, this);
    this.openMap.set(d.name, domain);
    return domain;
  }
  forget(name: string): void { this.openMap.delete(name); }
  closePlugin(pluginId: string): void {
    for (const [name, domain] of [...this.openMap]) if (domain.pluginId === pluginId) { domain.markClosed(); this.openMap.delete(name); }
  }
  closeAll(): void { for (const d of this.openMap.values()) d.markClosed(); this.openMap.clear(); }
  openNames(): string[] { return [...this.openMap.keys()]; }
}

export class DshWorkingDirectoryStore {
  private readonly threads = new Map<string, string>();
  private readonly file: string;
  readonly defaultDirectory: string;

  constructor(dataDir: string, defaultDirectory?: string) {
    this.defaultDirectory = defaultDirectory ?? process.cwd();
    if (!isAbsolute(this.defaultDirectory)) throw new Error(`working-directory: defaultDirectory must be absolute, got ${this.defaultDirectory}`);
    this.file = join(dataDir, 'dsh-plugins', 'working-directory.json');
    mkdirSync(join(dataDir, 'dsh-plugins'), { recursive: true });
    if (existsSync(this.file)) {
      try {
        const f = JSON.parse(readFileSync(this.file, 'utf8')) as { fileFormat?: number; threads?: Record<string, string> };
        if (f?.fileFormat === 1 && f.threads && typeof f.threads === 'object') for (const [id, cwd] of Object.entries(f.threads)) this.threads.set(id, cwd);
      } catch {}
    }
  }
  get(threadId: string): string { return this.threads.get(threadId) ?? this.defaultDirectory; }
  ensure(threadId: string): string {
    const cur = this.get(threadId);
    if (this.isDir(cur)) return cur;
    if (!this.isDir(this.defaultDirectory)) throw new Error(`working-directory: committed directory ${cur} disappeared and the default directory ${this.defaultDirectory} is not available`);
    this.commit(threadId, this.defaultDirectory);
    return this.defaultDirectory;
  }
  set(threadId: string, p: string): string {
    if (typeof p !== 'string' || !p.trim()) throw new DshBridgeError('bridge_bad_decl', 'workingDirectory.set needs a non-empty path string');
    const resolved = isAbsolute(p) ? p : resolve(this.get(threadId), p);
    if (!this.isDir(resolved)) throw new Error(`working-directory: ${resolved} is not a directory (cwd unchanged)`);
    this.commit(threadId, resolved);
    return resolved;
  }
  private isDir(p: string): boolean { try { return statSync(p).isDirectory(); } catch { return false; } }
  private commit(tid: string, cwd: string): void { this.threads.set(tid, cwd); atomicWriteJson(this.file, { fileFormat: 1, threads: Object.fromEntries(this.threads) }); }
  clear(): void { this.threads.clear(); }
}
