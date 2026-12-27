/**
 * P15-W01 旧记忆面投影与一次性导入（A0803 / MEM-PATH-AND-IMPORT-01 / K0252）。
 *
 * 查询响应保 {query,total,memories} 形状；活动正文/标签来自 Core trace，
 * scope/category/recallPolicy/state/pinned/confidence 存同库 kv juscite.memory.<traceId>
 * 元数据（legacy 子对象全量保真）。模型 read 即使传 include_deleted 也不返回禁用/删除项
 * （管理读走 records 路由显式 includeInactive）。
 *
 * 导入：源目录固定 join(JUSCITE_DATA_DIR,'memory') 只读；导入键 kv juscite.memory.legacy.<legacyId>
 * 存原 updatedAt 与 traceId，同键再导入跳过（幂等）；旧 active 且 scope='user'、
 * category∈{profile,preference,workflow}、captureSource∈{manual,explicit,confirmed} 的进
 * personal home，其余一律落 legacy-unassigned home 待用户归案，禁止按路径猜 case；
 * legacy-unassigned 管理区可见原文、不参加模型召回（独立 home，天然不在召回路径）。
 *
 * K0252 隐私边界随包执行（legacy/memory-policy.ts 保原三态）：手工 create 过凭据闸、
 * update 拒密；已启用的显式写入必须真实人确认；本轮不启用自动写；已知案卷来源不自动入记忆。
 *
 * @module @juscite/dsh-memory/legacy-memory
 */

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseMemoryRecord, MEMORY_STATES } from './legacy/contracts.ts';
import {
  assessMemoryCapture,
  assertMemoryContentHasNoSecrets,
} from './legacy/memory-policy.ts';
import {
  MemoryScopeError,
  resolveHomeForScope,
  scopeDirFor,
  BINDING_KEY_PREFIX,
} from './scopes.js';

const AGENT_KIND = 'juscite';
const MANUAL_SESSION_PREFIX = 'juscite-memory-manual-';

export class MemoryRevisionConflictError extends Error {
  constructor(message, detail = {}) {
    super(message);
    this.name = 'MemoryRevisionConflictError';
    this.code = 'memory_revision_conflict';
    this.status = 409;
    this.detail = detail;
  }
}

/** 编辑元数据 kv 键（与 Core CAS 同键语义）。 */
const metaKeyOf = (traceId) => `juscite.memory.${traceId}`;

function emptyLegacyMeta() {
  return {
    scope: 'user',
    category: 'other',
    recallPolicy: 'relevant',
    captureSource: 'manual',
    origin: 'manual',
    evidence: [],
    confidence: 1,
    pinned: false,
    workspace: undefined,
    project: undefined,
    sourceThreadId: undefined,
    sourceTurnId: undefined,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    disabledAt: undefined,
    deletedAt: undefined,
  };
}

/** kv 编辑元数据 → 旧 MemoryRecord 投影（正文/标签来自 Core trace）。 */
function projectRecord(trace, meta, { legacyImportedAt } = {}) {
  const legacy = meta?.legacy ?? {};
  const state = meta?.state === 'disabled' || meta?.state === 'deleted' ? meta.state : 'active';
  const revision = Number(meta?.revision ?? 0);
  const captured = trace?.sessionId?.startsWith('juscite-capture-');
  const content = String(trace?.agentText || trace?.userText || '');
  const captureSource = legacy.captureSource ?? (captured ? 'automatic' : 'legacy');
  const sourceActor = ['confirmed', 'manual', 'explicit'].includes(captureSource) ? 'lawyer'
    : captured ? (trace.agentText ? 'model' : 'user') : 'unknown';
  const createdAt = legacy.createdAt ?? (trace ? new Date(trace.ts).toISOString() : legacyImportedAt ?? new Date().toISOString());
  const updatedAt = legacy.updatedAt ?? createdAt;
  const record = {
    id: trace?.id ?? '',
    content,
    scope: legacy.scope ?? (captured ? 'project' : 'user'),
    category: legacy.category ?? 'other',
    recallPolicy: legacy.recallPolicy ?? 'relevant',
    captureSource,
    sourceActor,
    origin: legacy.origin ?? (captured ? 'agent' : 'legacy'),
    evidence: Array.isArray(legacy.evidence) ? legacy.evidence : [],
    tags: Array.isArray(trace?.tags) ? trace.tags : [],
    confidence: typeof legacy.confidence === 'number' ? legacy.confidence : (captured ? 0 : 1),
    createdAt,
    updatedAt,
    state,
    pinned: Boolean(legacy.pinned),
    revision,
  };
  if (legacy.workspace !== undefined) record.workspace = legacy.workspace;
  if (legacy.project !== undefined) record.project = legacy.project;
  if (legacy.sourceThreadId !== undefined) record.sourceThreadId = legacy.sourceThreadId;
  if (legacy.sourceTurnId !== undefined) record.sourceTurnId = legacy.sourceTurnId;
  if (legacy.disabledAt !== undefined) record.disabledAt = legacy.disabledAt;
  if (legacy.deletedAt !== undefined) record.deletedAt = legacy.deletedAt;
  return record;
}

/** 手工/导入写痕：开一个独立 session+episode，把正文作为 agentText 落成 trace（原管线正规入口）。 */
async function writeTraceForContent(core, content) {
  const sessionId = await core.openSession({ agent: AGENT_KIND, meta: { origin: 'juscite-memory-manual' } });
  try {
    const episodeId = await core.openEpisode({ sessionId, userMessage: '' });
    let traceId;
    try {
      const result = await core.onTurnEnd({
        agent: AGENT_KIND,
        sessionId,
        episodeId,
        agentText: content,
        toolCalls: [],
        ts: Date.now(),
      });
      traceId = result.traceId;
    } finally {
      await core.closeEpisode(episodeId).catch(() => { /* 关闭失败不掩盖主结果 */ });
    }
    return traceId;
  } finally {
    await core.closeSession(sessionId).catch(() => { /* 同上 */ });
  }
}

export function createLegacyMemoryFace({ acquire, recallApproved, onRecordChanged }) {
  /** 在指定作用域 home 上跑一段互斥任务（singleflight acquire → release）。 */
  async function withScope(kind, id, task) {
    const home = resolveHomeForScope({ dir: scopeDirFor(kind, id) });
    const { core, release } = await acquire({ home });
    try {
      return await task(core);
    } finally {
      release();
    }
  }

  /** kv 访问统一走装配方注入的 kvAt 钩子（Core 接口不直接暴露 kv repo）。 */
  let kvAt = null;

  return {
    /** 装配方注入 kvAt(getMeta, setMeta)：在同一 home 库 kv 上读写编辑元数据。 */
    bindKvAccess(impl) {
      kvAt = impl;
    },

    // 与 P15 编辑共用 personal home。在同一事件循环内同步比较、写入。
    // 不落 trace，因此普通搜索、自动捕获、经验草稿及聊天快照都不能召回此键。
    async listTaskPreferences(id, includeInactive) {
      return withScope('personal', undefined, core => {
        const record = kvAt.getMeta(core, 'juscite.' + id);
        if (!record || (!includeInactive && (record.disabledAt || record.deletedAt || record.captureSource !== 'confirmed'))) return [];
        return [record];
      });
    },

    async saveTaskPreference(id, project, body) {
      const { _override: action, expectedRevision, content, disabled } = body;
      const invalid = message => { throw new MemoryScopeError('invalid_argument', message, 400); };
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) invalid('起草偏好须携带版本号');
      const allowed = ['taskType', 'id', 'project', 'scope', 'category', 'content', 'expectedRevision', 'disabled',
        'confirmed', 'captureSource', 'origin', 'tags', 'confidence', 'evidence', 'recallPolicy', '_override', 'purge'];
      if (Object.keys(body).some(field => !allowed.includes(field)) ||
          body.purge || (body.origin !== undefined && body.origin !== 'manual') ||
          (body.captureSource !== undefined && body.captureSource !== 'manual') ||
          (content !== undefined && body.confirmed !== true)) invalid('起草偏好仅允许手工确认');
      if (disabled !== undefined && typeof disabled !== 'boolean') invalid('停用状态无效');
      if (content !== undefined) {
        if (typeof content !== 'string' || !content.trim() || content.length > 1000) invalid('请填写 1 至 1000 字的格式与风格约定');
        assertMemoryContentHasNoSecrets(content);
        const policy = assessMemoryCapture({ content, captureSource: 'manual', category: 'preference', confidence: 1 });
        if (policy.status !== 'allow') invalid(policy.reason);
      }
      return withScope('personal', undefined, core => {
        const key = 'juscite.' + id;
        const previous = kvAt.getMeta(core, key);
        if ((previous?.revision ?? 0) !== expectedRevision || Boolean(previous) !== Boolean(action)) {
          throw new MemoryRevisionConflictError('起草偏好版本冲突，请重读后再确认');
        }
        if (action === 'DELETE' && previous.deletedAt) throw new MemoryRevisionConflictError('起草偏好已删除');
        if (action !== 'DELETE' && content === undefined && (!previous || previous.deletedAt || disabled === undefined)) {
          invalid('请重新填写并确认起草偏好');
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
        kvAt.setMeta(core, key, record);
        return record;
      });
    },

    /**
     * 管理查询：{query,total,memories}。includeInactive=false（默认）时模型 read
     * 即使请求 include_deleted 也只返回 active 项。
     */
    async list({ query = '', state, scope, category, limit = 50, offset = 0, includeInactive = false } = {}) {
      return withScope('personal', undefined, async (core) => {
        const rows = await core.listTraces({ q: query || undefined, limit: 500, includeAllNamespaces: true });
        const metas = rows.map((trace) => kvAt.getMeta(core, metaKeyOf(trace.id)));
        let memories = rows.map((trace, i) => projectRecord(trace, metas[i]));
        if (recallApproved) {
          const allowed = await Promise.all(memories.map((record) => recallApproved(core, record)));
          memories = memories.filter((_record, i) => allowed[i]);
        }
        if (!includeInactive) {
          memories = memories.filter((record) => record.state === 'active');
        } else if (state && MEMORY_STATES.includes(state)) {
          memories = memories.filter((record) => record.state === state);
        }
        if (scope) memories = memories.filter((record) => record.scope === scope);
        if (category) memories = memories.filter((record) => record.category === category);
        const total = memories.length;
        memories = memories.slice(Math.max(0, offset), Math.max(0, offset) + Math.max(1, limit));
        return { query, total, memories };
      });
    },

    /** 单条管理读；includeInactive=true 显式读禁用/删除项。 */
    async get(traceId, { includeInactive = false } = {}) {
      return withScope('personal', undefined, async (core) => {
        const trace = await core.getTrace(String(traceId), undefined, { includeInactive: true });
        if (!trace) return null;
        const meta = kvAt.getMeta(core, metaKeyOf(trace.id));
        const state = meta?.state === 'disabled' || meta?.state === 'deleted' ? meta.state : 'active';
        if (!includeInactive && state !== 'active') return null;
        const record = projectRecord(trace, meta);
        return !recallApproved || await recallApproved(core, record) ? record : null;
      });
    },

    async findCandidateRecord(sourceKey) {
      return withScope('personal', undefined, async (core) => {
        for (const trace of await core.listTraces({ limit: 10000, includeAllNamespaces: true })) {
          const meta = kvAt.getMeta(core, metaKeyOf(trace.id));
          if (meta?.legacy?.evidence?.some((item) => item.sourceKey === sourceKey)) return projectRecord(trace, meta);
        }
        return null;
      });
    },

    /** 手工新建：先过凭据闸与捕获政策（manual 显式来源 → allow 除非含密），再落 trace + kv 元数据。 */
    async create({ content, scope = 'user', category = 'other', recallPolicy = 'relevant', captureSource = 'manual', origin = 'manual', evidence = [], tags = [], confidence = 1, workspace, project, sourceThreadId, sourceTurnId } = {}) {
      const body = String(content ?? '');
      if (!body.trim()) throw new MemoryScopeError('invalid_argument', '记忆正文不能为空', 400);
      assertMemoryContentHasNoSecrets(body);
      const decision = assessMemoryCapture({ content: body, captureSource, category, confidence });
      if (decision.status !== 'allow') {
        throw new MemoryScopeError(decision.status === 'reject' ? 'secret_rejected' : 'confirmation_required', decision.reason, 400);
      }
      if (captureSource === 'automatic') {
        // K0252：本轮不启用自动写；显式自动来源一律拒。
        throw new MemoryScopeError('automatic_capture_disabled', '自动写入记忆未启用；请通过显式确认入口保存', 400);
      }
      const legacy = { ...emptyLegacyMeta(), scope, category, recallPolicy, captureSource, origin, evidence, tags, confidence, workspace, project, sourceThreadId, sourceTurnId };
      return withScope('personal', undefined, async (core) => {
        const traceId = await writeTraceForContent(core, body);
        kvAt.setMeta(core, metaKeyOf(traceId), { revision: 0, state: 'active', legacy });
        const trace = await core.getTrace(traceId, undefined, { includeInactive: true });
        return projectRecord(trace, { revision: 0, state: 'active', legacy });
      });
    },

    /**
     * 管理编辑（CAS）：正文/状态走 Core updateTrace editor 路径（Core 写 revision+1 与
     * state），完成后读回权威元数据；纯旧面字段（scope/category/recallPolicy/confidence/
     * pinned/workspace/project）有变化时在 Core 新版本基础上再 +1（同键同语义，revision
     * 只增不回拨）。update 拒密（K0252）。
     */
    async update(traceId, { expectedRevision, content, tags, disabled, restore, scope, category, recallPolicy, confidence, pinned, workspace, project } = {}) {
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
        throw new MemoryScopeError('invalid_argument', '编辑记忆须携带 expectedRevision 整数版本号', 400);
      }
      const body = content === undefined ? undefined : String(content);
      if (body !== undefined) {
        if (!body.trim()) throw new MemoryScopeError('invalid_argument', '记忆正文不能为空', 400);
        assertMemoryContentHasNoSecrets(body);
      }
      const result = await withScope('personal', undefined, async (core) => {
        const key = metaKeyOf(String(traceId));
        const meta = kvAt.getMeta(core, key);
        const currentRevision = Number(meta?.revision ?? 0);
        if (currentRevision !== expectedRevision) {
          throw new MemoryRevisionConflictError('记忆已被另一窗口修改，请刷新后按新版本重提', { expectedRevision, currentRevision });
        }
        const nowIso = new Date().toISOString();
        let tracePatch;
        let editor;
        if (restore === true || disabled === false) {
          editor = { expectedRevision, action: 'restore' };
        } else if (disabled === true) {
          editor = { expectedRevision, action: 'state', targetState: 'disabled' };
        }
        if (body !== undefined) {
          tracePatch = { ...(tracePatch ?? {}), agentText: body };
          // 同一请求既有状态意图又有正文更正：正文优先走 content 动作，状态意图随 targetState 并入。
          editor = { expectedRevision, action: 'content', ...(editor?.targetState ? { targetState: editor.targetState } : {}) };
        }
        if (Array.isArray(tags)) {
          tracePatch = { ...(tracePatch ?? {}), tags };
        }
        if (tracePatch || editor) {
          // 正文/状态修改：Core CAS 一次恰 +1；旧面字段（disabledAt 等）搭车并入同一次
          // 写（revision 不再变——一次请求一次修改一次 +1）。
          await core.updateTrace(String(traceId), tracePatch ?? {}, editor);
          const written = kvAt.getMeta(core, key);
          const legacyMerged = {
            ...(written?.legacy ?? meta?.legacy ?? emptyLegacyMeta()),
          };
          if (restore === true || disabled === false) legacyMerged.disabledAt = undefined;
          else if (disabled === true) legacyMerged.disabledAt = nowIso;
          if (scope !== undefined) legacyMerged.scope = scope;
          if (category !== undefined) legacyMerged.category = category;
          if (recallPolicy !== undefined) legacyMerged.recallPolicy = recallPolicy;
          if (confidence !== undefined) legacyMerged.confidence = confidence;
          if (pinned !== undefined) legacyMerged.pinned = Boolean(pinned);
          if (workspace !== undefined) legacyMerged.workspace = workspace;
          if (project !== undefined) legacyMerged.project = project;
          legacyMerged.updatedAt = nowIso;
          kvAt.setMeta(core, key, { ...(written ?? {}), legacy: legacyMerged });
        } else {
          // 仅旧面字段变化：legacy 层对同一 kv revision 做 CAS，恰 +1。
          const legacy = { ...(meta?.legacy ?? emptyLegacyMeta()) };
          if (scope !== undefined) legacy.scope = scope;
          if (category !== undefined) legacy.category = category;
          if (recallPolicy !== undefined) legacy.recallPolicy = recallPolicy;
          if (confidence !== undefined) legacy.confidence = confidence;
          if (pinned !== undefined) legacy.pinned = Boolean(pinned);
          if (workspace !== undefined) legacy.workspace = workspace;
          if (project !== undefined) legacy.project = project;
          legacy.updatedAt = nowIso;
          const baseState = meta?.state === 'disabled' || meta?.state === 'deleted' ? meta.state : 'active';
          kvAt.setMeta(core, key, { revision: currentRevision + 1, state: baseState, legacy });
        }
        const authoritative = kvAt.getMeta(core, key);
        const trace = await core.getTrace(String(traceId), undefined, { includeInactive: true });
        return projectRecord(trace, authoritative);
      });
      await onRecordChanged?.(String(traceId));
      return result;
    },

    /**
     * 删除：普通删除=kv state 墓碑（保原 trace/feedback/history）；purge=true 才硬删
     * （原 deleteTrace + 队列清理由 Core/CAS 完成）。expectedRevision 缺省时服务端按
     * 当前版本删除（旧面兼容），携带时按 CAS 比对（memory_revision_conflict）。
     */
    async remove(traceId, { expectedRevision, purge = false } = {}) {
      if (expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)) {
        throw new MemoryScopeError('invalid_argument', 'expectedRevision 须为非负整数', 400);
      }
      const result = await withScope('personal', undefined, async (core) => {
        const key = metaKeyOf(String(traceId));
        const meta = kvAt.getMeta(core, key);
        const currentRevision = Number(meta?.revision ?? 0);
        if (expectedRevision !== undefined && currentRevision !== expectedRevision) {
          throw new MemoryRevisionConflictError('记忆已被另一窗口修改，请刷新后按新版本重提', { expectedRevision, currentRevision });
        }
        const legacy = { ...(meta?.legacy ?? emptyLegacyMeta()) };
        const nowIso = new Date().toISOString();
        if (purge === true) {
          await core.deleteTrace(String(traceId));
          kvAt.delMeta(core, key);
          return { id: String(traceId), deleted: true, purged: true };
        }
        kvAt.setMeta(core, key, {
          revision: currentRevision + 1,
          state: 'deleted',
          legacy: { ...legacy, deletedAt: nowIso, updatedAt: nowIso },
        });
        return { id: String(traceId), deleted: true, purged: false };
      });
      await onRecordChanged?.(String(traceId));
      return result;
    },

    /** 导入状态查询：某 legacyId 是否已导入（幂等键命中）。 */
    async legacyImported(legacyId) {
      return withScope('personal', undefined, async (core) => {
        const key = `juscite.memory.legacy.${legacyId}`;
        const entry = kvAt.getMeta(core, key);
        return entry ?? null;
      });
    },

    /**
     * 一次性导入：源目录 join(JUSCITE_DATA_DIR,'memory') 只读读 *.json；逐条 parseMemoryRecord；
     * 幂等键 kv juscite.memory.legacy.<legacyId>；符合 personal 条件的进 personal home，
     * 其余（含 scope=project、禁用/删除、captureSource 不符）一律落 legacy-unassigned home。
     * 禁止按路径猜 case。
     */
    async importLegacy() {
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
        try {
          parsed = parseMemoryRecord(JSON.parse(await readFile(join(sourceDir, entry), 'utf8')));
        } catch {
          report.invalid += 1;
          continue;
        }
        if (!parsed.ok) {
          report.invalid += 1;
          continue;
        }
        const record = parsed.value;
        const legacyId = record.id;
        // 旧契约由 disabledAt/deletedAt 推导状态（parseMemoryRecord 无 state 字段）：
        // 旧 active 且 scope=user、category∈{profile,preference,workflow}、
        // captureSource∈{manual,explicit,confirmed} → personal；其余 legacy-unassigned。
        const targetKind = !record.disabledAt && !record.deletedAt
          && record.scope === 'user'
          && ['profile', 'preference', 'workflow'].includes(record.category)
          && ['manual', 'explicit', 'confirmed'].includes(record.captureSource)
          ? 'personal'
          : 'legacy-unassigned';
        const imported = await withScope('personal', undefined, async (personalCore) => {
          const importKey = `juscite.memory.legacy.${legacyId}`;
          if (kvAt.getMeta(personalCore, importKey)) return false;
          const home = resolveHomeForScope({ dir: scopeDirFor(targetKind, undefined) });
          const { core, release } = await acquire({ home });
          try {
            const traceId = await writeTraceForContent(core, record.content);
            const state = record.state === 'deleted' ? 'deleted' : record.state === 'disabled' ? 'disabled' : 'active';
            kvAt.setMeta(core, metaKeyOf(traceId), {
              revision: 0,
              state,
              legacy: {
                scope: record.scope,
                category: record.category,
                recallPolicy: record.recallPolicy,
                captureSource: record.captureSource,
                origin: record.origin ?? 'legacy',
                evidence: record.evidence,
                tags: record.tags,
                confidence: record.confidence,
                workspace: record.workspace,
                project: record.project,
                sourceThreadId: record.sourceThreadId,
                sourceTurnId: record.sourceTurnId,
                createdAt: record.createdAt,
                updatedAt: record.updatedAt,
                disabledAt: record.disabledAt,
                deletedAt: record.deletedAt,
              },
            });
            kvAt.setMeta(personalCore, importKey, { traceId, home: targetKind, legacyUpdatedAt: record.updatedAt });
            return true;
          } finally {
            release();
          }
        });
        if (imported) {
          report.imported += 1;
          if (targetKind === 'personal') report.personal += 1;
          else report.legacyUnassigned += 1;
        } else {
          report.skipped += 1;
        }
      }
      return report;
    },

    /** 真实状态（runtime/info capabilities.memory 与诊断面消费）。 */
    status({ memoryIds = [], rootDir = '', activeCount = 0, tombstoneCount = 0, lastInjectedIds = [] } = {}) {
      return {
        status: 'enabled',
        enabled: true,
        available: true,
        reason: '',
        scopes: ['user', 'workspace', 'project', 'case', 'thread'],
        maxInjectedRecords: 8,
        memoryIds: [...memoryIds],
        rootDir,
        activeCount,
        tombstoneCount,
        lastInjectedIds: [...lastInjectedIds],
      };
    },

    projectRecord,
    metaKeyOf,
    BINDING_KEY_PREFIX,
  };
}
