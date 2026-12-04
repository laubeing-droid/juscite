/** Native owner of the existing DSH manifest; bundled defaults remain immutable. */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

export interface PluginManifest {
  version: 1;
  plugins: Array<{ source: string; config?: Record<string, unknown>; disabled?: boolean; bundledSource?: string; installedSource?: string }>;
}
const failure = (code: string): Error => Object.assign(new Error(code), { code });
function checked(value: unknown): PluginManifest {
  const document = value as PluginManifest;
  if (!document || document.version !== 1 || !Array.isArray(document.plugins)
    || document.plugins.some(row => !row || typeof row.source !== 'string' || !row.source.trim()
      || row.disabled !== undefined && typeof row.disabled !== 'boolean'
      || row.config !== undefined && (!row.config || typeof row.config !== 'object' || Array.isArray(row.config)))) throw failure('plugins_manifest_invalid');
  return structuredClone(document);
}
function read(path: string): PluginManifest {
  let text: string;
  try { text = readFileSync(path, 'utf8'); } catch { throw failure('plugins_manifest_unavailable'); }
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw failure('plugins_manifest_invalid'); }
  return checked(value);
}
export class PluginManifestOwner {
  readonly path: string;
  private readonly explicit: boolean;
  constructor(private readonly options: { dataDir: string; bundledPath: string; overridePath?: string }) {
    const override = options.overridePath?.trim();
    this.explicit = !!override && resolve(override).toLowerCase() !== resolve(options.bundledPath).toLowerCase();
    this.path = this.explicit ? resolve(override!) : join(resolve(options.dataDir), 'dsh-plugins', 'plugins.json');
  }
  ensure(): string {
    if (!existsSync(this.path)) {
      const value: PluginManifest = this.explicit ? { version: 1, plugins: [] } : read(this.options.bundledPath);
      if (!this.explicit) value.plugins = value.plugins.map(row => {
        const source = resolve(dirname(this.options.bundledPath), row.source);
        return { ...row, source, bundledSource: row.source, installedSource: source };
      });
      mkdirSync(dirname(this.path), { recursive: true });
      writeFileSync(this.path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    }
    const value = read(this.path);
    if (!this.explicit && existsSync(this.options.bundledPath)) {
      const bundled = read(this.options.bundledPath).plugins;
      const known = new Set(bundled.map(row => row.source));
      let changed = false;
      for (const row of value.plugins) {
        if (!row.bundledSource || !row.installedSource) continue;
        if (row.source !== row.installedSource) { delete row.installedSource; changed = true; continue; }
        if (!known.has(row.bundledSource)) continue;
        const current = resolve(dirname(this.options.bundledPath), row.bundledSource);
        if (row.source !== current) { row.source = current; row.installedSource = current; changed = true; }
      }
      for (const row of bundled) {
        const source = resolve(dirname(this.options.bundledPath), row.source);
        if (value.plugins.some(existing => existing.bundledSource === row.source || resolve(existing.source).toLowerCase() === source.toLowerCase())) continue;
        value.plugins.push({ ...row, source, bundledSource: row.source, installedSource: source });
        changed = true;
      }
      if (changed) this.write(value);
    }
    return this.path;
  }
  get(): PluginManifest { return read(this.ensure()); }
  set(value: unknown): void {
    const next = checked(value); this.ensure(); this.write(next);
  }
  private write(next: PluginManifest): void {
    const temporary = this.path + '.' + randomUUID() + '.tmp';
    try { writeFileSync(temporary, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 }); renameSync(temporary, this.path); }
    finally { rmSync(temporary, { force: true }); }
  }
}
