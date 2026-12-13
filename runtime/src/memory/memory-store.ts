/**
 * C1 FileMemoryStore (ROADMAP B5; faithful port of the original
 * juscite-Kun版 dist/memory/memory-store.js - audit named-caliber-1.md §C1
 * 存储/去重复活/软删恢复/检索行): one JSON file per record under rootDir,
 * atomic write + chmod 600 (root 700), id whitelist regex, corrupt files
 * silently skipped, same-scope+normalized-content dedup with evidence merge /
 * revive, tombstone delete -> purge gate, and the 60%-quota `always` +
 * scored `relevant` retrieval with deterministic tiebreakers.
 */
import { chmod, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { rename, writeFile } from 'node:fs/promises';
import {
  parseMemoryRecord,
  validateMemoryCreateRequest,
  validateMemoryUpdateRequest,
  type MemoryCategory,
  type MemoryCreateRequest,
  type MemoryDiagnostics,
  type MemoryEvidence,
  type MemoryListPage,
  type MemoryRecord,
  type MemoryRecordState,
  type MemoryScope,
  type MemoryUpdateRequest,
} from './contracts.js';
import {
  assertMemoryCaptureAllowed,
  assertMemoryContentHasNoSecrets,
  MemoryPolicyError,
  normalizeMemoryText,
} from './memory-policy.js';

export interface FileMemoryStoreConfig {
  enabled: boolean;
  maxInjectedRecords: number;
}

export interface FileMemoryStoreOptions {
  rootDir: string;
  config: FileMemoryStoreConfig;
  idGenerator?: () => string;
  nowIso?: () => string;
}

export interface MemoryCreateInput extends Omit<MemoryCreateRequest, 'content'> {
  content: string;
}

export interface MemoryListFilter {
  workspace?: string;
  project?: string;
  includeDeleted?: boolean;
  query?: string;
  scope?: MemoryScope;
  category?: MemoryCategory;
  state?: MemoryRecordState;
  limit?: number;
  offset?: number;
}

export interface MemoryRetrieveInput {
  query: string;
  workspace?: string;
  project?: string;
  limit?: number;
}

export class FileMemoryStore {
  /** Public like the original (`options` field): the capability face reads
   * config.enabled/maxInjectedRecords from it. */
  readonly options: FileMemoryStoreOptions;
  private lastInjectedIds: string[] = [];
  private readonly injections = new Map<string, { turnId: string; ids: string[] }>();
  /**
   * P15-W02: single-writer chain serializing each read-validate-write mutation.
   * Without it two concurrent CAS updates both read the pre-write revision and
   * both pass the comparison (the fs awaits yield the event loop between the
   * read and the write), so the guard would be decorative.
   */
  private writeChain: Promise<unknown> = Promise.resolve();

  constructor(options: FileMemoryStoreOptions) {
    this.options = options;
  }

  /** P15-W02: run `task` as the only in-flight mutation (one writer at a time;
   * a failing task must not stall the chain). */
  private enqueueMutation<T>(task: () => Promise<T>): Promise<T> {
    const run = this.writeChain.then(task, task);
    this.writeChain = run.then(() => undefined, () => undefined);
    return run;
  }

  async create(input: MemoryCreateInput): Promise<MemoryRecord> {
    await this.ensureRoot();
    const normalized = normalizeCreateInput(input);
    assertMemoryCaptureAllowed(normalized);
    const records = await this.readAll();
    const duplicate = records.find((record) => sameMemory(record, normalized));
    if (duplicate?.deletedAt && normalized.captureSource === 'automatic') {
      throw new MemoryPolicyError('confirmation_required', 'An equivalent memory was previously deleted and cannot be restored automatically.');
    }
    const now = this.now();
    if (duplicate) {
      const revived = parseMemoryRecordOrThrow({
        ...duplicate,
        content: normalized.content,
        category: normalized.category,
        recallPolicy: normalized.recallPolicy === 'always' ? 'always' : duplicate.recallPolicy,
        captureSource: normalized.captureSource,
        workspace: normalized.workspace,
        project: normalized.project,
        sourceThreadId: normalized.sourceThreadId ?? duplicate.sourceThreadId,
        sourceTurnId: normalized.sourceTurnId ?? duplicate.sourceTurnId,
        origin: normalized.origin,
        sourceIterationId: normalized.sourceIterationId ?? duplicate.sourceIterationId,
        evidence: mergeEvidence(duplicate.evidence, normalized.evidence),
        tags: [...new Set([...duplicate.tags, ...normalized.tags])],
        confidence: Math.max(duplicate.confidence, normalized.confidence),
        disabledAt: undefined,
        deletedAt: undefined,
        // P15-W02: 去重复活也是一次成功修改 → revision 恰 +1（单调不回拨）。
        revision: revisionOf(duplicate) + 1,
        updatedAt: now,
      });
      await this.write(revived);
      return revived;
    }
    const parsed = parseMemoryRecordOrThrow({
      id: this.options.idGenerator?.() ?? `mem_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`,
      ...normalized,
      // P15-W02: 新建记录版本起点 0（旧件无字段读取时同样按 0）。
      revision: 0,
      createdAt: now,
      updatedAt: now,
    });
    await this.write(parsed);
    return parsed;
  }

  async update(id: string, patch: MemoryUpdateRequest): Promise<MemoryRecord> {
    // P15-W02: CAS read-validate-write chain runs inside the single-writer
    // mutation queue — the comparison always sees the post-write revision.
    return this.enqueueMutation(async () => {
      const current = await this.mustGet(id);
      const parsedPatch = validateUpdateOrThrow(patch);
      // request without expectedRevision skips the comparison (back-compat);
      // unequal revision throws memory_revision_conflict before any write.
      assertExpectedRevision(current, parsedPatch.expectedRevision);
      if (parsedPatch.content !== undefined) {
        assertMemoryContentHasNoSecrets(parsedPatch.content);
      }
      const now = this.now();
      const scope = parsedPatch.scope ?? current.scope;
      const workspace = parsedPatch.workspace ?? current.workspace;
      const project = parsedPatch.project ?? current.project ?? workspace;
      assertScopeContext(scope, workspace, project);
      const next = parseMemoryRecordOrThrow({
        ...current,
        ...(parsedPatch.content !== undefined ? { content: parsedPatch.content.trim() } : {}),
        ...(parsedPatch.scope !== undefined ? { scope: parsedPatch.scope } : {}),
        ...(parsedPatch.category !== undefined ? { category: parsedPatch.category } : {}),
        ...(parsedPatch.recallPolicy !== undefined ? { recallPolicy: parsedPatch.recallPolicy } : {}),
        ...(workspace !== undefined ? { workspace } : {}),
        ...(project !== undefined ? { project } : {}),
        ...(parsedPatch.tags !== undefined ? { tags: normalizedTags(parsedPatch.tags) } : {}),
        ...(parsedPatch.confidence !== undefined ? { confidence: parsedPatch.confidence } : {}),
        ...(parsedPatch.disabled === true ? { disabledAt: current.disabledAt ?? now } : {}),
        ...(parsedPatch.disabled === false ? { disabledAt: undefined } : {}),
        ...(parsedPatch.restore === true ? { deletedAt: undefined } : {}),
        // 成功修改版本单调 +1（软删/恢复同样；失败路径不写任何字段）。
        revision: revisionOf(current) + 1,
        updatedAt: now,
      });
      await this.write(next);
      return next;
    });
  }

  async delete(id: string, options: { expectedRevision?: number } = {}): Promise<MemoryRecord> {
    return this.enqueueMutation(async () => {
      const current = await this.mustGet(id);
      assertExpectedRevision(current, options.expectedRevision);
      const now = this.now();
      const next = parseMemoryRecordOrThrow({
        ...current,
        deletedAt: current.deletedAt ?? now,
        revision: revisionOf(current) + 1,
        updatedAt: now,
      });
      await this.write(next);
      return next;
    });
  }

  async purge(id: string, options: { expectedRevision?: number } = {}): Promise<{ id: string; purged: boolean }> {
    return this.enqueueMutation(async () => {
      const current = await this.mustGet(id);
      assertExpectedRevision(current, options.expectedRevision);
      if (!current.deletedAt) {
        throw new Error(`memory must be deleted before it can be permanently removed: ${id}`);
      }
      await rm(this.recordPath(current.id), { force: true });
      return { id: current.id, purged: true };
    });
  }

  async list(filter: Omit<MemoryListFilter, 'limit' | 'offset'> = {}): Promise<MemoryRecord[]> {
    return (await this.listPage(filter)).memories;
  }

  async listPage(filter: MemoryListFilter = {}): Promise<MemoryListPage> {
    const records = await this.readAll();
    const filtered = records
      .filter((record) => filter.includeDeleted || filter.state === 'deleted' || !record.deletedAt)
      .filter((record) => inScope(record, filter.workspace, filter.project))
      .filter((record) => !filter.scope || record.scope === filter.scope)
      .filter((record) => !filter.category || record.category === filter.category)
      .filter((record) => !filter.state || memoryState(record) === filter.state)
      .filter((record) => !filter.query || scoreMemory(record, filter.query!) > 0)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const total = filtered.length;
    const offset = Math.max(0, Math.floor(filter.offset ?? 0));
    const limit =
      filter.limit === undefined ? undefined : Math.max(1, Math.min(500, Math.floor(filter.limit)));
    return {
      memories: limit === undefined ? filtered.slice(offset) : filtered.slice(offset, offset + limit),
      total,
    };
  }

  async retrieve(input: MemoryRetrieveInput): Promise<MemoryRecord[]> {
    if (!this.options.config.enabled) return [];
    const limit = Math.max(1, Math.min(input.limit ?? this.options.config.maxInjectedRecords, this.options.config.maxInjectedRecords));
    const active = (await this.list({ workspace: input.workspace, project: input.project })).filter(
      (record) => !record.disabledAt,
    );
    // 排序必须以 id 收尾（确定性 tiebreaker）：updatedAt 可能在 turn 中途被
    // 学习线程刷新，仅用 updatedAt 排序会让同一查询在不同 model step 返回
    // 不同顺序，导致注入的 memory 指令漂移、破坏 provider 前缀缓存。
    const always = active
      .filter((record) => record.recallPolicy === 'always')
      .sort((a, b) => b.confidence - a.confidence || b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
      .slice(0, Math.ceil(limit * 0.6));
    const relevant = active
      .filter((record) => record.recallPolicy === 'relevant')
      .map((record) => ({ record, score: scoreMemory(record, input.query) }))
      .filter((entry) => entry.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score ||
          b.record.confidence - a.record.confidence ||
          b.record.updatedAt.localeCompare(a.record.updatedAt) ||
          a.record.id.localeCompare(b.record.id),
      )
      .map((entry) => entry.record);
    return [...always, ...relevant]
      .filter((record, index, values) => values.findIndex((candidate) => candidate.id === record.id) === index)
      .slice(0, limit);
  }

  async diagnostics(): Promise<MemoryDiagnostics> {
    const records = await this.readAll();
    return {
      enabled: this.options.config.enabled,
      rootDir: this.options.rootDir,
      activeCount: records.filter((record) => !record.deletedAt && !record.disabledAt).length,
      tombstoneCount: records.filter((record) => Boolean(record.deletedAt)).length,
      lastInjectedIds: [...this.lastInjectedIds],
    };
  }

  setLastInjected(ids: string[], threadId?: string, turnId?: string): void {
    this.lastInjectedIds = [...ids];
    if (threadId && turnId) {
      if (this.injections.size >= 128) this.injections.delete(this.injections.keys().next().value!);
      this.injections.set(threadId, { turnId, ids: [...ids] });
    }
  }

  getLastInjected(threadId?: string, turnId?: string): string[] {
    if (!threadId) return [...this.lastInjectedIds];
    const entry = this.injections.get(threadId);
    return entry && (!turnId || entry.turnId === turnId) ? [...entry.ids] : [];
  }

  private async mustGet(id: string): Promise<MemoryRecord> {
    const record = (await this.readAll()).find((candidate) => candidate.id === id);
    if (!record) throw new Error(`memory not found: ${id}`);
    return record;
  }

  private async readAll(): Promise<MemoryRecord[]> {
    await this.ensureRoot();
    const entries = await readdir(this.options.rootDir).catch(() => [] as string[]);
    const records = await Promise.all(
      entries
        .filter((entry) => entry.endsWith('.json'))
        .map((entry) =>
          readFile(join(this.options.rootDir, entry), 'utf8')
            .then((text) => parseMemoryRecordOrThrow(JSON.parse(text)))
            .catch(() => null),
        ),
    );
    return records.filter((record): record is MemoryRecord => Boolean(record));
  }

  private async write(record: MemoryRecord): Promise<void> {
    const path = this.recordPath(record.id);
    await atomicWriteFile(path, `${JSON.stringify(record, null, 2)}\n`);
    await chmod(path, 0o600).catch(() => undefined);
  }

  private async ensureRoot(): Promise<void> {
    await mkdir(this.options.rootDir, { recursive: true });
    await chmod(this.options.rootDir, 0o700).catch(() => undefined);
  }

  recordPath(id: string): string {
    if (!/^[A-Za-z0-9._-]{1,200}$/.test(id)) {
      throw new Error(`invalid memory id: ${id}`);
    }
    return join(this.options.rootDir, `${id}.json`);
  }

  private now(): string {
    return this.options.nowIso?.() ?? new Date().toISOString();
  }
}

async function atomicWriteFile(path: string, data: string): Promise<void> {
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, data, 'utf8');
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined);
  }
}

function parseMemoryRecordOrThrow(body: unknown): MemoryRecord {
  const parsed = parseMemoryRecord(body);
  if (!parsed.ok) {
    const detail = parsed.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ');
    throw new Error(`invalid memory record: ${detail}`);
  }
  return parsed.value;
}

function validateUpdateOrThrow(patch: MemoryUpdateRequest): MemoryUpdateRequest {
  const parsed = validateMemoryUpdateRequest(patch);
  if (!parsed.ok) {
    const detail = parsed.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ');
    throw new Error(`invalid memory update body: ${detail}`);
  }
  return parsed.value;
}

/** P15-W02: revision reader — records without the field (pre-P15-W02 files) read as 0. */
function revisionOf(record: MemoryRecord): number {
  return Number(record.revision ?? 0);
}

/**
 * P15-W02 CAS guard (named throw in the existing MemoryPolicyError style):
 * absent expectedRevision = skip the comparison (back-compat client
 * semantics); a mismatch throws before any field is written.
 */
function assertExpectedRevision(current: MemoryRecord, expectedRevision: number | undefined): void {
  if (expectedRevision === undefined) return;
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw new MemoryPolicyError('validation_error', `expectedRevision must be a non-negative integer: ${expectedRevision}`);
  }
  if (revisionOf(current) !== expectedRevision) {
    throw new MemoryPolicyError(
      'memory_revision_conflict',
      `memory was modified by another session (revision ${revisionOf(current)}, expected ${expectedRevision}); re-read the current version and resubmit with a fresh expectedRevision`,
    );
  }
}

function normalizeCreateInput(input: MemoryCreateInput): MemoryCreateInput {
  const parsed = validateMemoryCreateRequest(input);
  if (!parsed.ok) {
    const detail = parsed.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ');
    throw new Error(`invalid memory create body: ${detail}`);
  }
  const value = parsed.value;
  const content = value.content.trim();
  const workspace = value.workspace?.trim() || undefined;
  const project = value.project?.trim() || workspace;
  assertScopeContext(value.scope, workspace, project);
  return {
    ...value,
    content,
    workspace,
    project,
    tags: normalizedTags(value.tags),
  };
}

function assertScopeContext(scope: MemoryRecord['scope'], workspace?: string, project?: string): void {
  if (scope === 'workspace' && !workspace) {
    throw new Error('workspace is required for workspace-scoped memory');
  }
  if (scope === 'project' && !project) {
    throw new Error('project is required for project-scoped memory');
  }
}

function normalizedTags(tags: string[]): string[] {
  return [...new Set(tags.map((tag) => normalizeMemoryText(tag)).filter(Boolean))];
}

function mergeEvidence(current: MemoryEvidence[], incoming: MemoryEvidence[]): MemoryEvidence[] {
  const merged = new Map(current.map((item) => [item.sourceKey, item]));
  for (const item of incoming) merged.set(item.sourceKey, item);
  return [...merged.values()].slice(-20);
}

function sameMemory(record: MemoryRecord, input: MemoryCreateInput): boolean {
  if (record.scope !== input.scope) return false;
  if (record.scope === 'workspace' && record.workspace !== input.workspace) return false;
  if (record.scope === 'project' && (record.project ?? record.workspace) !== input.project) return false;
  return normalizeMemoryText(record.content) === normalizeMemoryText(input.content);
}

function inScope(record: MemoryRecord, workspace?: string, project?: string): boolean {
  if (record.scope === 'user') return true;
  if (record.scope === 'workspace') return Boolean(workspace && record.workspace === workspace);
  const projectKey = project ?? workspace;
  return Boolean(projectKey && (record.project ?? record.workspace) === projectKey);
}

function scoreMemory(record: MemoryRecord, query: string): number {
  const normalizedQuery = normalizeMemoryText(query);
  if (!normalizedQuery) return 0;
  const normalizedText = normalizeMemoryText(`${record.content} ${record.tags.join(' ')}`);
  let score = normalizedText.includes(normalizedQuery) ? 4 : 0;
  const queryTokens = memoryTokens(normalizedQuery);
  const textTokens = memoryTokens(normalizedText);
  for (const token of queryTokens) {
    if (textTokens.has(token)) {
      score += token.length >= 4 ? 1.5 : 1;
    }
  }
  return score;
}

function memoryTokens(value: string): Set<string> {
  const tokens = new Set<string>();
  for (const token of value.match(/[a-z0-9_]{2,}/g) ?? []) tokens.add(token);
  for (const run of value.match(/\p{Script=Han}+/gu) ?? []) {
    if (run.length <= 4) tokens.add(run);
    for (let index = 0; index < run.length - 1; index += 1) {
      tokens.add(run.slice(index, index + 2));
    }
  }
  const Segmenter = Intl.Segmenter;
  if (Segmenter) {
    for (const part of new Segmenter('zh-CN', { granularity: 'word' }).segment(value)) {
      if (part.isWordLike && part.segment.length >= 2) tokens.add(part.segment);
    }
  }
  return tokens;
}

function memoryState(record: MemoryRecord): 'active' | 'disabled' | 'deleted' {
  if (record.deletedAt) return 'deleted';
  if (record.disabledAt) return 'disabled';
  return 'active';
}
