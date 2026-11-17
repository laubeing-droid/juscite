/**
 * Small JSON-file collections for the shell-owned CRUD surfaces
 * (`templates:*`, `history:*`, `write:inline-completion-debug:*`).
 *
 * WHY A SHELL-SIDE STORE EXISTS AT ALL: in the 0.2.0 artifact these three
 * families are shell-owned (they are user-document authoring state, not
 * runtime business). Reconstruction must reproduce that placement. They are
 * booked as 落点违规-需迁移 in port-plan v2 §5.6, so this module is expected to
 * move into the runtime later — keep it dependency-free and boring.
 *
 * Format: `{ version, items: T[] }`, atomic write (tmp + rename), mode 0600.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const FORMAT_VERSION = 1;

export interface StoredRecord {
  id: string;
  updatedAt: string;
  [key: string]: unknown;
}

export class JsonCollection<T extends StoredRecord = StoredRecord> {
  private items: T[];

  constructor(readonly path: string) {
    this.items = this.load();
  }

  private load(): T[] {
    if (!existsSync(this.path)) return [];
    try {
      const parsed = JSON.parse(readFileSync(this.path, 'utf8')) as { version?: number; items?: unknown };
      return Array.isArray(parsed.items) ? (parsed.items as T[]) : [];
    } catch {
      // A corrupt collection must not brick the shell; it starts empty and the
      // next write replaces the file. Callers surface the loss on the next save.
      return [];
    }
  }

  list(): T[] {
    return this.items.map((item) => ({ ...item }));
  }

  get(id: string): T | undefined {
    const found = this.items.find((item) => item.id === id);
    return found ? { ...found } : undefined;
  }

  /** Upsert by id; generates an id when absent. Returns the stored record. */
  save(record: Record<string, unknown>): T {
    const id =
      typeof record['id'] === 'string' && record['id'] ? (record['id'] as string) : createId();
    const next = {
      ...record,
      id,
      updatedAt: new Date().toISOString()
    } as unknown as T;
    const index = this.items.findIndex((item) => item.id === id);
    if (index >= 0) this.items[index] = next;
    else this.items.push(next);
    this.persist();
    return { ...next };
  }

  delete(id: string): boolean {
    const before = this.items.length;
    this.items = this.items.filter((item) => item.id !== id);
    if (this.items.length === before) return false;
    this.persist();
    return true;
  }

  clear(): number {
    const removed = this.items.length;
    this.items = [];
    this.persist();
    return removed;
  }

  private persist(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify({ version: FORMAT_VERSION, items: this.items }, null, 2), {
      encoding: 'utf8',
      mode: 0o600
    });
    renameSync(tmp, this.path);
  }
}

function createId(): string {
  return `rec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
