/**
 * DSH 插件清单读取、安全 staging 拷贝、入口解析、形状判定与审批/追问映射辅助。
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync } from 'node:fs';
import { copyFile as copyFileAsync, readdir as readdirAsync } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { askToolApproval } from '../../server/approval-gate.js';
import { errorMessage } from '../../shared/runtime-utils.js';
import type { DshApprovalOutcome, DshPreExecuteDecision, DshQuestionsAnswer } from './context.js';
import { DshBridgeError } from './errors.js';
import type { DshPackageManifestLite } from './wire/manifest.js';

export interface DshPluginManifestEntry { source: string; config?: Record<string, unknown>; disabled?: boolean }
export interface DshPluginsManifest { version: 1; plugins: DshPluginManifestEntry[] }
export interface DetectedShape {
  name?: string; inject?: string[]; config?: unknown;
  apply: (ctxModule: unknown, config: Record<string, unknown>, dshFace: unknown) => unknown;
  disposer?: () => void;
}

export const defaultPluginsManifestPath = (dataDir: string): string => join(dataDir, 'dsh-plugins', 'plugins.json');
export const sanitizeSegment = (raw: string): string => raw.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'plugin';
export const moduleNameFor = (pkgName: string, rowId: string | undefined): string => `juscite.bridge.${sanitizeSegment(rowId ?? pkgName)}`;

export function loadPluginsManifest(manifestPath: string): DshPluginsManifest {
  if (!existsSync(manifestPath)) return { version: 1, plugins: [] };
  let raw: string;
  try { raw = readFileSync(manifestPath, 'utf8'); } catch (err) { throw new DshBridgeError('bridge_bad_manifest', `cannot read plugins manifest ${manifestPath}: ${errorMessage(err)}`); }
  let json: unknown;
  try { json = JSON.parse(raw); } catch (err) { throw new DshBridgeError('bridge_bad_manifest', `plugins manifest ${manifestPath} is not valid JSON: ${errorMessage(err)}`); }
  const m = json as DshPluginsManifest;
  if (m?.version !== 1 || !Array.isArray(m?.plugins)) throw new DshBridgeError('bridge_bad_manifest', `plugins manifest ${manifestPath} must be {version:1, plugins:[...]}`);
  for (const entry of m.plugins) if (typeof entry?.source !== 'string' || !entry.source.trim()) throw new DshBridgeError('bridge_bad_manifest', `plugins manifest ${manifestPath}: every entry needs a source`);
  return m;
}

export function dshShimsRoot(): string {
  const here = fileURLToPath(import.meta.url);
  for (const up of [4, 3]) {
    const root = resolve(here, ...Array.from({ length: up }, () => '..'), 'dsh-shims');
    if (existsSync(root)) return root;
  }
  throw new DshBridgeError('bridge_bad_manifest', `cannot locate runtime/dsh-shims from ${here} (expected vendor shim packages for DSH plugin mounting)`);
}

async function copyFileRetry(s: string, d: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try { await copyFileAsync(s, d); return; }
    catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (attempt < 2 && (code === 'UNKNOWN' || code === 'EBUSY' || code === 'EAGAIN' || code === 'EMFILE')) { await new Promise((r) => setTimeout(r, 30 * (attempt + 1))); continue; }
      throw err;
    }
  }
}

export async function copyDirRecursive(src: string, dest: string, isPkgRoot = true, signal?: AbortSignal): Promise<void> {
  const filePairs: Array<[string, string]> = [];
  let queue: Array<{ s: string; d: string; root: boolean }> = [{ s: src, d: dest, root: isPkgRoot }];
  while (queue.length > 0) {
    const nextQueue: Array<{ s: string; d: string; root: boolean }> = [];
    for (let i = 0; i < queue.length; i += 16) {
      signal?.throwIfAborted();
      const listed = await Promise.allSettled(queue.slice(i, i + 16).map(async (item) => ({ item, entries: await readdirAsync(item.s, { withFileTypes: true }) })));
      signal?.throwIfAborted();
      for (const res of listed) {
        if (res.status === 'rejected') throw res.reason;
        const { item, entries } = res.value;
        for (const entry of entries) {
          const s = join(item.s, entry.name), d = join(item.d, entry.name);
          if (item.root && entry.isDirectory() && entry.name === 'node_modules') continue;
          if (entry.isDirectory()) { mkdirSync(d, { recursive: true }); nextQueue.push({ s, d, root: false }); }
          else if (entry.isFile()) filePairs.push([s, d]);
          else throw new DshBridgeError('bridge_bad_manifest', `package entry ${JSON.stringify(entry.name)} under ${item.s} is a ${entry.isSymbolicLink() ? 'symlink' : 'special file'} - staging copies regular files only (named refusal, not silent absence)`);
        }
      }
    }
    queue = nextQueue;
  }
  let cursor = 0, firstError: unknown;
  const workers = Array.from({ length: Math.min(8, filePairs.length) }, async () => {
    // Drain outstanding copies before the host removes its staging directory.
    while (firstError === undefined && !signal?.aborted) {
      const idx = cursor++;
      if (idx >= filePairs.length) break;
      try { await copyFileRetry(filePairs[idx]![0], filePairs[idx]![1]); } catch (err) { if (firstError === undefined) firstError = err; }
    }
  });
  await Promise.allSettled(workers);
  if (firstError !== undefined) throw firstError;
  signal?.throwIfAborted();
}

export async function stagePluginPackage(
  dataDir: string, pkgDir: string, pkgName: string, stageId: number, stagedDirs: string[], dependencies?: Record<string, string>, signal?: AbortSignal,
): Promise<string> {
  const bundledRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../plugins/dsh-engine');
  const bundled = existsSync(join(bundledRoot, 'node_modules/@deepseek-ai/dsh-tools/package.json'))
    && dirname(realpathSync(pkgDir)) === realpathSync(bundledRoot) && !existsSync(join(pkgDir, 'node_modules'));
  const stageDir = bundled ? pkgDir : join(dataDir, 'dsh-plugins', 'staged', `${sanitizeSegment(pkgName)}-${process.pid}-${stageId}`);
  const shims = ['dsh-tools', 'schemastery', 'dsh-user-questions'];
  if (!bundled) {
    mkdirSync(stageDir, { recursive: true }); stagedDirs.push(stageDir);
    await copyDirRecursive(pkgDir, stageDir, true, signal);
    const scopedDir = join(stageDir, 'node_modules', '@deepseek-ai');
    mkdirSync(scopedDir, { recursive: true });
    for (const shim of shims) symlinkSync(join(dshShimsRoot(), '@deepseek-ai', shim), join(scopedDir, shim), 'junction');
  }
  if (dependencies !== undefined) {
    if (!dependencies || typeof dependencies !== 'object' || Array.isArray(dependencies)) throw new DshBridgeError('bridge_bad_manifest', 'dependencies must be an object');
    const installedRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..', 'node_modules');
    const semver = createRequire(import.meta.url)('semver') as { satisfies(v: string, r: string): boolean };
    for (const [name, range] of Object.entries(dependencies)) {
      if (!/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name) || typeof range !== 'string') throw new DshBridgeError('bridge_bad_manifest', 'invalid dependency declaration');
      if (name.startsWith('@deepseek-ai/') && shims.includes(name.slice('@deepseek-ai/'.length))) continue;
      const source = join(installedRoot, name), manifestPath = join(source, 'package.json');
      if (!existsSync(manifestPath) || !semver.satisfies(JSON.parse(readFileSync(manifestPath, 'utf8')).version, range)) throw new DshBridgeError('bridge_bad_manifest', `declared dependency ${name} is unavailable or incompatible with the locked host closure`);
      if (!bundled) { const dest = join(stageDir, 'node_modules', name); mkdirSync(dirname(dest), { recursive: true }); symlinkSync(source, dest, 'junction'); }
    }
  }
  return stageDir;
}

export function entryOf(manifest: DshPackageManifestLite, stageDir: string): string {
  const candidates: string[] = [], exp = (manifest as { exports?: Record<string, unknown> }).exports;
  const pushExport = (val: unknown) => {
    if (typeof val === 'string') candidates.push(val);
    else if (val && typeof val === 'object' && typeof (val as { default?: unknown }).default === 'string') candidates.push((val as { default: string }).default);
  };
  if (exp && typeof exp === 'object') pushExport(exp['./dsh']);
  if (typeof manifest.main === 'string' && manifest.main.trim()) candidates.push(manifest.main);
  if (exp && typeof exp === 'object') pushExport(exp['.']);
  candidates.push('index.js');
  for (const c of candidates) if (existsSync(join(stageDir, c))) return c;
  throw new DshBridgeError('bridge_bad_manifest', `package ${manifest.name}: no resolvable entry (exports['./dsh']/main/exports['.']/index.js) in staged ${stageDir}`);
}

export function detectShape(mod: Record<string, unknown>): DetectedShape | undefined {
  if (typeof mod.apply === 'function') {
    return { name: typeof mod.name === 'string' ? mod.name : undefined, inject: Array.isArray(mod.inject) ? (mod.inject as string[]) : [], config: mod.Config, apply: (_m, cfg, face) => (mod.apply as (c: unknown, cfg: unknown) => unknown)(face, cfg) };
  }
  const dflt = mod.default as Record<string, unknown> | undefined;
  if (dflt && typeof dflt === 'object' && typeof dflt.apply === 'function') {
    return { name: typeof dflt.name === 'string' ? dflt.name : undefined, inject: Array.isArray(dflt.inject) ? (dflt.inject as string[]) : [], config: dflt.Config, apply: (_m, cfg, face) => (dflt.apply as (c: unknown, cfg: unknown) => unknown)(face, cfg) };
  }
  if (typeof mod.default === 'function') {
    const shape3: DetectedShape = {
      name: undefined, inject: [],
      apply: (_m, cfg, face) => {
        const isClass = /^class\s/.test(Function.prototype.toString.call(mod.default as () => unknown));
        const inst = isClass ? new (mod.default as new (...a: unknown[]) => unknown)(face, cfg) : (mod.default as (...a: unknown[]) => unknown)(face, cfg);
        const c = inst as { dispose?: unknown; stop?: unknown } | undefined;
        if (typeof c?.dispose === 'function') shape3.disposer = (c.dispose as () => void).bind(inst);
        else if (typeof c?.stop === 'function') shape3.disposer = (c.stop as () => void).bind(inst);
        return inst;
      },
    };
    return shape3;
  }
  return undefined;
}

export function validatePluginConfig(shape: DetectedShape, rowConfig: Record<string, unknown>, notes: string[]): Record<string, unknown> {
  const schema = shape.config;
  if (schema && typeof (schema as { parse?: unknown }).parse === 'function') {
    try { return (schema as { parse: (d: unknown) => Record<string, unknown> }).parse(rowConfig) ?? {}; }
    catch (err) { throw new DshBridgeError('bridge_unsupported_config', `plugin config rejected by its own Config schema: ${errorMessage(err)}`); }
  }
  if (schema) notes.push('Config export is not a recognizable schemastery-shim graph - config passed through unvalidated (named residual)');
  return rowConfig;
}

export const mapApprovalOutcome = (r: Awaited<ReturnType<typeof askToolApproval>>): DshApprovalOutcome =>
  !r.required ? 'allowed-once' : r.decision === 'allow' ? 'allowed-once' : r.decision === 'deny' ? 'rejected' : 'unavailable';

export function mapUserInputResolution(res: { status: string; answers?: { id: string; label: string; value: string }[] }): { answers: DshQuestionsAnswer[] } {
  if (res.status !== 'submitted' || !Array.isArray(res.answers)) return { answers: [] };
  return { answers: res.answers.map((a) => ({ id: a.id, selected: [a.value], ...(a.label && a.label !== a.value ? { custom: a.label } : {}) })) };
}

export function normalizeDecision(result: unknown, pluginId: string): DshPreExecuteDecision {
  if (typeof result === 'object' && result !== null) {
    const kind = (result as DshPreExecuteDecision).kind;
    if (kind === 'allow' || kind === 'deny' || kind === 'cancel' || kind === 'ask') return result as DshPreExecuteDecision;
  }
  throw new DshBridgeError('bridge_bad_decl', `${pluginId}: a tools/pre-execute listener must call next() or return {kind: allow|deny|cancel|ask} - got ${JSON.stringify(result)}`);
}

export const TIMED_PENDING_NOTICE = 'No answer batch arrived before the timeout. This is pending, not a skipped answer. Continue useful independent work. The user can still answer; their reply will arrive as a normal user-input resolution on this thread (Juscite A7 face, no answer_to_pending_question channel). Do not treat this as permission.';

export function buildThreadReadService(store: import('../../store/db.js').Store): NonNullable<import('./context.js').DshContextServices['threadRead']> {
  return {
    getThread(id) {
      const r = store.getThread(id);
      return r && r.scope !== 'document' ? { id: r.id, case_id: r.case_id, status: r.status } : undefined;
    },
    listItemsOfThread(id) {
      if (store.getThread(id)?.scope === 'document') return [];
      return store.listItemsOfThread(id)
        .filter((i) => i.threadId === id && i.status === 'completed' && !i.background && ((i.kind === 'user_message' && i.role === 'user') || (i.kind === 'assistant_text' && i.role === 'assistant')))
        .map(({ id: iid, turnId, kind, text, displayText, quoted }) => ({ id: iid, turnId, kind, text: displayText ?? text ?? '', quoted: quoted?.map(({ sourceThread, sourceSeq, text: t }) => ({ sourceThread, sourceSeq, text: t })) }));
    },
  };
}
