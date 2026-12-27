/**
 * P15-W01 旧记忆面投影与一次性导入（A0803 / MEM-PATH-AND-IMPORT-01 / K0252）。
 * 活动正文/标签来自 Core trace；scope/category/recallPolicy/state/pinned/confidence
 * 存同库 kv juscite.memory.<traceId> 元数据。
 *
 * @module @juscite/dsh-memory/legacy-memory
 */

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  MANUAL_CAPTURE_SOURCES,
  MEMORY_STATES,
  PERSONAL_PREFERENCE_CATEGORIES,
} from '../lib/shared.js';
import { parseMemoryRecord } from './legacy/contracts.ts';
import { assessMemoryCapture, assertMemoryContentHasNoSecrets } from './legacy/memory-policy.ts';
import { BINDING_KEY_PREFIX, MemoryScopeError, resolveHomeForScope, scopeDirFor } from './scopes.js';

const AGENT_KIND = 'juscite';
const TASK_ALLOWED_FIELDS = [
  'taskType', 'id', 'project', 'scope', 'category', 'content', 'expectedRevision', 'disabled',
  'confirmed', 'captureSource', 'origin', 'tags', 'confidence', 'evidence', 'recallPolicy', '_override', 'purge',
];
const LEGACY_FIELDS = ['scope', 'category', 'recallPolicy', 'confidence', 'workspace', 'project'];

export class MemoryRevisionConflictError extends Error {
  constructor(message, detail = {}) {
    super(message);
    this.name = 'MemoryRevisionConflictError';
    this.code = 'memory_revision_conflict';
    this.status = 409;
    this.detail = detail;
  }
}

export const metaKeyOf = (traceId) => `juscite.memory.${traceId}`;

function emptyLegacyMeta() {
  const now = new Date().toISOString();
  return {
    scope: 'user', category: 'other', recallPolicy: 'relevant', captureSource: 'manual',
    origin: 'manual', evidence: [], confidence: 1, pinned: false,
    workspace: undefined, project: undefined, sourceThreadId: undefined, sourceTurnId: undefined,
    createdAt: now, updatedAt: now, disabledAt: undefined, deletedAt: undefined,
  };
}

export function projectRecord(trace, meta, { legacyImportedAt } = {}) {
  const legacy = meta?.legacy ?? {};
  const state = meta?.state === 'disabled' || meta?.state === 'deleted' ? meta.state : 'active';
  const captured = trace?.sessionId?.startsWith('juscite-capture-');
  const captureSource = legacy.captureSource ?? (captured ? 'automatic' : 'legacy');
  const sourceActor = MANUAL_CAPTURE_SOURCES.includes(captureSource)
    ? 'lawyer' : captured ? (trace.agentText ? 'model' : 'user') : 'unknown';
  const createdAt = legacy.createdAt ?? (trace ? new Date(trace.ts).toISOString() : legacyImportedAt ?? new Date().toISOString());
  const record = {
    id: trace?.id ?? '', content: String(trace?.agentText || trace?.userText || ''),
    scope: legacy.scope ?? (captured ? 'project' : 'user'), category: legacy.category ?? 'other',
    recallPolicy: legacy.recallPolicy ?? 'relevant', captureSource, sourceActor,
    origin: legacy.origin ?? (captured ? 'agent' : 'legacy'),
    evidence: Array.isArray(legacy.evidence) ? legacy.evidence : [],
    tags: Array.isArray(trace?.tags) ? trace.tags : [],
    confidence: typeof legacy.confidence === 'number' ? legacy.confidence : (captured ? 0 : 1),
    createdAt, updatedAt: legacy.updatedAt ?? createdAt, state,
    pinned: Boolean(legacy.pinned), revision: Number(meta?.revision ?? 0),
  };
  for (const k of ['workspace', 'project', 'sourceThreadId', 'sourceTurnId', 'disabledAt', 'deletedAt']) {
    if (legacy[k] !== undefined) record[k] = legacy[k];
  }
  return record;
}

export async function writeTraceForContent(core, content, origin = 'juscite-memory-manual') {
  const sessionId = await core.openSession({ agent: AGENT_KIND, meta: { origin } });
  try {
    const episodeId = await core.openEpisode({ sessionId, userMessage: '' });
    try {
      const result = await core.onTurnEnd({
        agent: AGENT_KIND, sessionId, episodeId, agentText: content, toolCalls: [], ts: Date.now(),
      });
      return result.traceId;
    } finally {
      await core.closeEpisode(episodeId).catch(() => {});
    }
  } finally {
    await core.closeSession(sessionId).catch(() => {});
  }
}

function applyLegacyPatch(target, patch, nowIso) {
  for (const field of LEGACY_FIELDS) {
    if (patch[field] !== undefined) target[field] = patch[field];
  }
  if (patch.pinned !== undefined) target.pinned = Boolean(patch.pinned);
  target.updatedAt = nowIso;
}

function buildTraceEditor(expectedRevision, body, tags, disabled, restore) {
  let tracePatch;
  let editor;
  if (restore === true || disabled === false) editor = { expectedRevision, action: 'restore' };
  else if (disabled === true) editor = { expectedRevision, action: 'state', targetState: 'disabled' };
  if (body !== undefined) {
    tracePatch = { agentText: body };
    editor = { expectedRevision, action: 'content', ...(editor?.targetState ? { targetState: editor.targetState } : {}) };
  }
  if (Array.isArray(tags)) tracePatch = { ...(tracePatch ?? {}), tags };
  return { tracePatch, editor };
}

export async function casUpdateRecord(core, traceId, patch, { checkSecrets = true, markManualOnContent = false, requireTrace = false } = {}) {
  const expectedRevision = Number(patch.expectedRevision);
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw new MemoryScopeError('invalid_argument', '编辑记忆须携带 expectedRevision 整数版本号', 400);
  }
  const body = patch.content === undefined ? undefined : String(patch.content);
  if (body !== undefined) {
    if (!body.trim()) throw new MemoryScopeError('invalid_argument', '记忆正文不能为空', 400);
    if (checkSecrets) assertMemoryContentHasNoSecrets(body);
  }
  const key = metaKeyOf(String(traceId));
  const meta = core.kvGet(key, null);
  const currentRevision = Number(meta?.revision ?? 0);
  if (currentRevision !== expectedRevision) {
    throw new MemoryRevisionConflictError('记忆已被另一窗口修改，请刷新后按新版本重提', { expectedRevision, currentRevision });
  }
  const nowIso = new Date().toISOString();
  const { tracePatch, editor } = buildTraceEditor(expectedRevision, body, patch.tags, patch.disabled, patch.restore);
  if (tracePatch || editor) {
    await core.updateTrace(String(traceId), tracePatch ?? {}, editor);
    const written = core.kvGet(key, null);
    const legacyMerged = { ...(written?.legacy ?? meta?.legacy ?? emptyLegacyMeta()) };
    if (markManualOnContent && body !== undefined) {
      legacyMerged.captureSource = 'confirmed';
      legacyMerged.origin = 'manual';
    }
    if (patch.restore === true || patch.disabled === false) legacyMerged.disabledAt = undefined;
    else if (patch.disabled === true) legacyMerged.disabledAt = nowIso;
    applyLegacyPatch(legacyMerged, patch, nowIso);
    core.kvSet(key, { ...(written ?? {}), legacy: legacyMerged });
  } else {
    const legacy = { ...(meta?.legacy ?? emptyLegacyMeta()) };
    applyLegacyPatch(legacy, patch, nowIso);
    const baseState = meta?.state === 'disabled' || meta?.state === 'deleted' ? meta.state : 'active';
    core.kvSet(key, { revision: currentRevision + 1, state: baseState, legacy });
  }
  const authoritative = core.kvGet(key, null);
  const trace = await core.getTrace(String(traceId), undefined, { includeInactive: true });
  if (requireTrace && !trace) throw new MemoryScopeError('not_found', `记忆不存在: ${traceId}`, 404);
  return projectRecord(trace, authoritative);
}

export async function casRemoveRecord(core, traceId, { expectedRevision, purge = false } = {}) {
  const rev = expectedRevision === undefined ? undefined : Number(expectedRevision);
  if (rev !== undefined && (!Number.isSafeInteger(rev) || rev < 0)) {
    throw new MemoryScopeError('invalid_argument', 'expectedRevision 须为非负整数', 400);
  }
  const key = metaKeyOf(String(traceId));
  const meta = core.kvGet(key, null);
  const currentRevision = Number(meta?.revision ?? 0);
  if (rev !== undefined && currentRevision !== rev) {
    throw new MemoryRevisionConflictError('记忆已被另一窗口修改，请刷新后按新版本重提', { expectedRevision: rev, currentRevision });
  }
  if (purge === true) {
    await core.deleteTrace(String(traceId));
    core.kvDel(key);
    return { id: String(traceId), deleted: true, purged: true };
  }
  const nowIso = new Date().toISOString();
  core.kvSet(key, {
    revision: currentRevision + 1,
    state: 'deleted',
    legacy: { ...(meta?.legacy ?? emptyLegacyMeta()), deletedAt: nowIso, updatedAt: nowIso },
  });
  return { id: String(traceId), deleted: true, purged: false };
}

function validateTaskPreferenceInput(body) {
  const { expectedRevision, content, disabled } = body;
  const invalid = (msg) => { throw new MemoryScopeError('invalid_argument', msg, 400); };
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) invalid('起草偏好须携带版本号');
  if (Object.keys(body).some((f) => !TASK_ALLOWED_FIELDS.includes(f)) || body.purge
      || (body.origin !== undefined && body.origin !== 'manual')
      || (body.captureSource !== undefined && body.captureSource !== 'manual')
      || (content !== undefined && body.confirmed !== true)) invalid('起草偏好仅允许手工确认');
  if (disabled !== undefined && typeof disabled !== 'boolean') invalid('停用状态无效');
  if (content !== undefined) {
    if (typeof content !== 'string' || !content.trim() || content.length > 1000) invalid('请填写 1 至 1000 字的格式与风格约定');
    assertMemoryContentHasNoSecrets(content);
    const policy = assessMemoryCapture({ content, captureSource: 'manual', category: 'preference', confidence: 1 });
    if (policy.status !== 'allow') invalid(policy.reason);
  }
}

async function importSingleLegacyEntry(withScope, acquire, record) {
  const targetKind = !record.disabledAt && !record.deletedAt && record.scope === 'user'
    && PERSONAL_PREFERENCE_CATEGORIES.includes(record.category)
    && MANUAL_CAPTURE_SOURCES.includes(record.captureSource) ? 'personal' : 'legacy-unassigned';
  const imported = await withScope('personal', undefined, async (personalCore) => {
    const importKey = `juscite.memory.legacy.${record.id}`;
    if (personalCore.kvGet(importKey, null)) return false;
    const { core, release } = await acquire({ home: resolveHomeForScope({ dir: scopeDirFor(targetKind, undefined) }) });
    try {
      const traceId = await writeTraceForContent(core, record.content);
      const state = record.state === 'deleted' ? 'deleted' : record.state === 'disabled' ? 'disabled' : 'active';
      const legacy = {
        scope: record.scope, category: record.category, recallPolicy: record.recallPolicy,
        captureSource: record.captureSource, origin: record.origin ?? 'legacy', evidence: record.evidence,
        tags: record.tags, confidence: record.confidence, workspace: record.workspace, project: record.project,
        sourceThreadId: record.sourceThreadId, sourceTurnId: record.sourceTurnId,
        createdAt: record.createdAt, updatedAt: record.updatedAt, disabledAt: record.disabledAt, deletedAt: record.deletedAt,
      };
      core.kvSet(metaKeyOf(traceId), { revision: 0, state, legacy });
      personalCore.kvSet(importKey, { traceId, home: targetKind, legacyUpdatedAt: record.updatedAt });
      return true;
    } finally {
      release();
    }
  });
  return { imported, targetKind };
}

async function runLegacyImport(withScope, acquire) {
  const dataDir = process.env.JUSCITE_DATA_DIR;
  if (!dataDir || !String(dataDir).trim()) {
    throw new MemoryScopeError('config_invalid', 'JUSCITE_DATA_DIR 未设置：旧记忆源目录无法确定', 503);
  }
  const sourceDir = join(String(dataDir), 'memory');
  const entries = await readdir(sourceDir).catch(() => []);
  const report = { sourceDir, seen: 0, imported: 0, skipped: 0, personal: 0, legacyUnassigned: 0, invalid: 0 };
  for (const entry of entries) {
    if (!entry.endsWith('.json')) continue;
    report.seen += 1;
    let parsed;
    try { parsed = parseMemoryRecord(JSON.parse(await readFile(join(sourceDir, entry), 'utf8'))); }
    catch { report.invalid += 1; continue; }
    if (!parsed.ok) { report.invalid += 1; continue; }
    const { imported, targetKind } = await importSingleLegacyEntry(withScope, acquire, parsed.value);
    if (!imported) { report.skipped += 1; continue; }
    report.imported += 1;
    if (targetKind === 'personal') report.personal += 1;
    else report.legacyUnassigned += 1;
  }
  return report;
}

function buildStatusReport({ memoryIds = [], rootDir = '', activeCount = 0, tombstoneCount = 0, lastInjectedIds = [] } = {}) {
  return {
    status: 'enabled', enabled: true, available: true, reason: '',
    scopes: ['user', 'workspace', 'project', 'case', 'thread'],
    maxInjectedRecords: 8, memoryIds: [...memoryIds], rootDir,
    activeCount, tombstoneCount, lastInjectedIds: [...lastInjectedIds],
  };
}

function createRecordMutations(withScope, onRecordChanged) {
  return {
    async create(input = {}) {
      const { content, scope = 'user', category = 'other', recallPolicy = 'relevant', captureSource = 'manual',
        origin = 'manual', evidence = [], tags = [], confidence = 1, workspace, project, sourceThreadId, sourceTurnId } = input;
      const body = String(content ?? '');
      if (!body.trim()) throw new MemoryScopeError('invalid_argument', '记忆正文不能为空', 400);
      assertMemoryContentHasNoSecrets(body);
      const decision = assessMemoryCapture({ content: body, captureSource, category, confidence });
      if (decision.status !== 'allow') {
        throw new MemoryScopeError(decision.status === 'reject' ? 'secret_rejected' : 'confirmation_required', decision.reason, 400);
      }
      if (captureSource === 'automatic') {
        throw new MemoryScopeError('automatic_capture_disabled', '自动写入记忆未启用；请通过显式确认入口保存', 400);
      }
      const legacy = { ...emptyLegacyMeta(), scope, category, recallPolicy, captureSource, origin, evidence, tags, confidence, workspace, project, sourceThreadId, sourceTurnId };
      return withScope('personal', undefined, async (core) => {
        const traceId = await writeTraceForContent(core, body);
        core.kvSet(metaKeyOf(traceId), { revision: 0, state: 'active', legacy });
        return projectRecord(await core.getTrace(traceId, undefined, { includeInactive: true }), { revision: 0, state: 'active', legacy });
      });
    },
    async update(traceId, patch = {}) {
      const result = await withScope('personal', undefined, (core) => casUpdateRecord(core, traceId, patch));
      await onRecordChanged?.(String(traceId));
      return result;
    },
    async remove(traceId, opts = {}) {
      const result = await withScope('personal', undefined, (core) => casRemoveRecord(core, traceId, opts));
      await onRecordChanged?.(String(traceId));
      return result;
    },
  };
}

function createRecordQueries(withScope, recallApproved) {
  return {
    async list({ query = '', state, scope, category, limit = 50, offset = 0, includeInactive = false } = {}) {
      return withScope('personal', undefined, async (core) => {
        const rows = await core.listTraces({ q: query || undefined, limit: 500, includeAllNamespaces: true });
        let memories = rows.map((t) => projectRecord(t, core.kvGet(metaKeyOf(t.id), null)));
        if (recallApproved) {
          const allowed = await Promise.all(memories.map((r) => recallApproved(core, r)));
          memories = memories.filter((_r, i) => allowed[i]);
        }
        if (!includeInactive) memories = memories.filter((r) => r.state === 'active');
        else if (state && MEMORY_STATES.includes(state)) memories = memories.filter((r) => r.state === state);
        if (scope) memories = memories.filter((r) => r.scope === scope);
        if (category) memories = memories.filter((r) => r.category === category);
        return { query, total: memories.length, memories: memories.slice(Math.max(0, offset), Math.max(0, offset) + Math.max(1, limit)) };
      });
    },
    async get(traceId, { includeInactive = false } = {}) {
      return withScope('personal', undefined, async (core) => {
        const trace = await core.getTrace(String(traceId), undefined, { includeInactive: true });
        if (!trace) return null;
        const meta = core.kvGet(metaKeyOf(trace.id), null);
        const state = meta?.state === 'disabled' || meta?.state === 'deleted' ? meta.state : 'active';
        if (!includeInactive && state !== 'active') return null;
        const record = projectRecord(trace, meta);
        return !recallApproved || await recallApproved(core, record) ? record : null;
      });
    },
    async findCandidateRecord(sourceKey) {
      return withScope('personal', undefined, async (core) => {
        for (const trace of await core.listTraces({ limit: 10000, includeAllNamespaces: true })) {
          const meta = core.kvGet(metaKeyOf(trace.id), null);
          if (meta?.legacy?.evidence?.some((item) => item.sourceKey === sourceKey)) return projectRecord(trace, meta);
        }
        return null;
      });
    },
  };
}

function createTaskPreferences(withScope) {
  return {
    async listTaskPreferences(id, includeInactive) {
      return withScope('personal', undefined, (core) => {
        const record = core.kvGet('juscite.' + id, null);
        if (!record || (!includeInactive && (record.disabledAt || record.deletedAt || record.captureSource !== 'confirmed'))) return [];
        return [record];
      });
    },
    async saveTaskPreference(id, project, body) {
      validateTaskPreferenceInput(body);
      const { _override: action, expectedRevision, content, disabled } = body;
      return withScope('personal', undefined, (core) => {
        const key = 'juscite.' + id;
        const previous = core.kvGet(key, null);
        if ((previous?.revision ?? 0) !== expectedRevision || Boolean(previous) !== Boolean(action)) {
          throw new MemoryRevisionConflictError('起草偏好版本冲突，请重读后再确认');
        }
        if (action === 'DELETE' && previous.deletedAt) throw new MemoryRevisionConflictError('起草偏好已删除');
        if (action !== 'DELETE' && content === undefined && (!previous || previous.deletedAt || disabled === undefined)) {
          throw new MemoryScopeError('invalid_argument', '请重新填写并确认起草偏好', 400);
        }
        const now = new Date().toISOString();
        const record = {
          id, taskType: 'documentGenerate', scope: project ? 'project' : 'user', project: project || undefined,
          category: 'preference', recallPolicy: 'relevant', captureSource: 'confirmed', origin: 'manual',
          tags: [], evidence: [], confidence: 1, revision: expectedRevision + 1,
          createdAt: previous?.createdAt ?? now, updatedAt: now,
          content: action === 'DELETE' ? '' : (content?.trim() ?? previous.content),
          deletedAt: action === 'DELETE' ? now : undefined,
          disabledAt: action !== 'DELETE' && (disabled ?? previous?.disabledAt) ? now : undefined,
        };
        core.kvSet(key, record);
        return record;
      });
    },
  };
}

export function createLegacyMemoryFace({ acquire, recallApproved, onRecordChanged }) {
  async function withScope(kind, id, task) {
    const { core, release } = await acquire({ home: resolveHomeForScope({ dir: scopeDirFor(kind, id) }) });
    try { return await task(core); } finally { release(); }
  }
  return {
    ...createTaskPreferences(withScope),
    ...createRecordQueries(withScope, recallApproved),
    ...createRecordMutations(withScope, onRecordChanged),
    legacyImported: (legacyId) => withScope('personal', undefined, (core) => core.kvGet(`juscite.memory.legacy.${legacyId}`, null) ?? null),
    importLegacy: () => runLegacyImport(withScope, acquire),
    status: buildStatusReport,
    projectRecord,
    metaKeyOf,
    BINDING_KEY_PREFIX,
  };
}
