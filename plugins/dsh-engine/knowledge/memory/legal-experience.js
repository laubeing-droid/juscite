import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { localBusinessRequest } from '../lib/http.mjs';
import { DENSE_DIMENSIONS, DENSE_MODEL_ID } from '../lib/shared.js';
import { MemoryRevisionConflictError } from './legacy-memory.js';
import { assertMemoryContentHasNoSecrets, containsSensitiveIdentifier } from './legacy/memory-policy.ts';
import {
  BINDING_KEY_PREFIX,
  memoryHomeRoot,
  MemoryScopeError,
  resolveHomeForScope,
  scopeDirFor,
  THREAD_POLICY_KEY_PREFIX,
} from './scopes.js';

const PREFIX = 'juscite.memory.candidate.';
const INDEX = 'juscite.memory.experience.index';
const LEARNING = 'juscite.memory.learning.enabled';
const SKILLS = '/v1/dsh/plugin-api/api/juscite-skills';
const METHOD_PREFIX = 'juscite.memory.method.';
const HOUR = 3_600_000;
const FORMATS = {
  'heading-numbering': '使用编号标题',
  'paragraph-spacing': '统一段落间距',
  'table-header': '保留表格标题行',
};
const METHODS = {
  chronology: '按证据顺序整理事件时间线，并标出日期缺失的事项。',
  'issue-checklist': '列出待核实的争点与证据缺口，供人工复核。',
  'citation-review': '逐条核对引用所指的原始材料与定位信息。',
};
const OBSERVE_KEYS = ['workspaceId', 'docId', 'revision', 'formatEvents', 'committedAt', 'userCommitted'];

const invalid = (text, code = 'invalid_argument') => new MemoryScopeError(code, text, 400);
const identifier = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,96}$/.test(value);
const candidateKey = (outputId, revision) => PREFIX + outputId + '.' + revision;
const revisionNumber = (value) => Number.isSafeInteger(value) && value >= 0;
const skillName = (candidate) => 'juscite-method-' + createHash('sha256').update(candidate.id).digest('hex').slice(0, 24);
const threadCaseId = (core, threadId) => (threadId ? core.kvGet(BINDING_KEY_PREFIX + threadId, null)?.caseId ?? null : null);

function candidateContent(value) {
  if (typeof value !== 'string' || !value.trim()) throw invalid('候选正文不能为空');
  const normalized = value.normalize('NFKC');
  assertMemoryContentHasNoSecrets(normalized);
  if (containsSensitiveIdentifier(normalized) || /[（(]\d{4}[）)]\s*[\p{Script=Han}A-Za-z0-9]+?\d+号/u.test(normalized)) {
    throw invalid('候选含账户或案件敏感信息', 'sensitive_candidate');
  }
  return value;
}

function saveCandidate(core, candidate) {
  const keys = core.kvGet(INDEX, []);
  if (!keys.some((entry) => entry.id === candidate.id)) core.kvSet(INDEX, [...keys, { id: candidate.id, caseId: candidate.caseId }]);
  core.kvSet(candidate.id, candidate);
  return candidate;
}

async function isSourceCurrent(records, candidate) {
  if (!candidate.source) return true;
  return (await records.get(candidate.source.id))?.revision === candidate.source.revision;
}

async function viewCandidate(records, candidate) {
  if (!candidate) return null;
  const { content, ...metadata } = candidate;
  if (candidate.status === 'rejected') return metadata;
  if (!await isSourceCurrent(records, candidate)) return { ...metadata, status: 'stale' };
  if (candidate.recordId) {
    const record = await records.get(candidate.recordId);
    return record ? { ...metadata, content: record.content } : { ...metadata, status: 'withdrawn' };
  }
  return { ...metadata, content };
}

async function createCandidateOp(records, core, body, sourceKind = 'panel') {
  if (body.threadId && core.kvGet(THREAD_POLICY_KEY_PREFIX + body.threadId, null) === 'none') {
    throw new MemoryScopeError('thread_policy_none', '当前线程关闭记忆', 409);
  }
  const { outputId, outputRevision = body.revision, kind = 'experience' } = body;
  if (!identifier(outputId) || !revisionNumber(outputRevision)) throw invalid('须提供候选来源 ID 和版本');
  if (!['preference', 'method', 'experience'].includes(kind)) throw invalid('候选类型不受支持');
  const caseId = threadCaseId(core, body.threadId);
  const id = candidateKey(outputId, outputRevision);
  const previous = core.kvGet(id, null);
  if (previous && previous.caseId !== caseId) throw new MemoryScopeError('candidate_not_found', '候选不存在', 404);
  if (previous) return viewCandidate(records, previous);
  const content = candidateContent(body.content);
  const source = body.recordId ? await records.get(body.recordId) : null;
  if (body.recordId && !source) throw invalid('来源记忆不可用', 'source_unavailable');
  const method = kind === 'method' && Object.hasOwn(METHODS, body.method) ? body.method : null;
  const sig = body.modelSignal;
  const modelSignal = sig && (typeof sig.validated === 'boolean' || Number.isFinite(sig.score))
    ? { validated: typeof sig.validated === 'boolean' ? sig.validated : null,
      score: Number.isFinite(sig.score) && sig.score >= 0 && sig.score <= 1 ? sig.score : null }
    : null;
  return saveCandidate(core, {
    id, outputId, outputRevision, revision: 0, content, kind, method, sourceKind, status: 'pending',
    source: source ? { id: source.id, revision: source.revision } : null,
    caseId, modelSignal, embeddingSpace: { modelId: DENSE_MODEL_ID, dimensions: DENSE_DIMENSIONS },
    analysisReference: null, analysisReferenceStatus: 'accepted_analysis_provider_unavailable',
  });
}

async function applyDecisionAction(records, candidate, next, body, observations) {
  if (body.action === 'reject') {
    delete next.content;
    next.status = 'rejected';
    if (candidate.sourceKind === 'format') observations.clear();
    return;
  }
  if (!await isSourceCurrent(records, candidate)) throw new MemoryRevisionConflictError('候选来源已变化，请重新复核');
  if (body.action === 'edit') {
    if (body.retainedParagraphs !== undefined) {
      const paragraphs = candidate.content.split(/\r?\n[\t ]*\r?\n/);
      const retained = body.retainedParagraphs;
      if (body.content !== undefined || !Array.isArray(retained) || retained.some((idx) => !revisionNumber(idx) || idx >= paragraphs.length)) {
        throw invalid('候选段落选择无效');
      }
      const selected = new Set(retained);
      next.content = candidateContent(paragraphs.filter((_p, i) => selected.has(i)).join('\n\n'));
    } else {
      next.content = candidateContent(body.content);
    }
    return;
  }
  if (body.action !== 'approve') throw invalid('候选操作不受支持');
  if (candidate.kind === 'method' && (!candidate.method || body.redacted !== true)) {
    throw invalid('须确认脱敏并选择可发布的静态方法', 'method_review_required');
  }
  if (candidate.caseId && candidate.kind === 'preference') throw invalid('本案候选不能批准为跨案个人偏好');
  if (candidate.kind === 'preference') {
    const record = await records.findCandidateRecord(candidate.id) ?? await records.create({
      content: candidate.content, scope: 'user', category: 'preference', captureSource: 'confirmed',
      evidence: [{ sourceKey: candidate.id }],
    });
    next.recordId = record.id;
    delete next.content;
  }
  next.status = 'approved';
}

async function decideCandidateOp(records, observations, core, body) {
  const candidate = core.kvGet(String(body.id ?? ''), null);
  const caseId = threadCaseId(core, body.threadId);
  if (!candidate || candidate.caseId !== caseId || !String(body.id).startsWith(PREFIX)) {
    throw new MemoryScopeError('candidate_not_found', '候选不存在', 404);
  }
  if (!revisionNumber(body.expectedRevision)) throw invalid('须携带候选读取版本');
  if (candidate.revision !== body.expectedRevision || candidate.status !== 'pending') {
    throw new MemoryRevisionConflictError('候选已修改，请重新读取后复核');
  }
  const next = { ...candidate, revision: candidate.revision + 1 };
  await applyDecisionAction(records, candidate, next, body, observations);
  saveCandidate(core, next);
  return viewCandidate(records, next);
}

async function observeFormatOp(records, observations, learningProducer, core, body, fixture) {
  const workspaceId = body.workspaceId;
  if (body.action === 'clear') {
    observations.clear();
    return { enabled: identifier(workspaceId) && core.kvGet(LEARNING + '.' + workspaceId, false) };
  }
  if (body.action === 'configure') {
    if (!identifier(workspaceId) || typeof body.enabled !== 'boolean') throw invalid('须提供工作区和学习开关');
    if (body.enabled && !learningProducer && !fixture) return { enabled: false, reason: 'docs_commit_producer_unavailable' };
    core.kvSet(LEARNING + '.' + workspaceId, body.enabled);
    if (!body.enabled) observations.delete(workspaceId);
    return { enabled: body.enabled };
  }
  if (!identifier(workspaceId) || !core.kvGet(LEARNING + '.' + workspaceId, false) || (!learningProducer && !fixture)) {
    observations.delete(workspaceId);
    return { enabled: false, reason: 'disabled' };
  }
  const { docId, revision, formatEvents, committedAt, userCommitted } = body;
  const now = Date.now();
  if (userCommitted !== true || !identifier(docId) || !revisionNumber(revision)
    || !Number.isSafeInteger(committedAt) || committedAt < now - HOUR || committedAt > now
    || Object.keys(body).some((k) => !OBSERVE_KEYS.includes(k))
    || !Array.isArray(formatEvents) || formatEvents.length !== 1) return { enabled: true, reason: 'ignored' };
  const event = formatEvents[0];
  if (!event || Object.keys(event).length !== 2 || !Object.hasOwn(FORMATS, event.kind)
    || !Number.isSafeInteger(event.count) || event.count < 1) return { enabled: true, reason: 'ignored' };
  let state = observations.get(workspaceId);
  if (!state || now >= state.expiresAt) {
    state = { expiresAt: (Math.floor(now / HOUR) + 1) * HOUR, seen: new Set(), formats: new Map() };
    observations.set(workspaceId, state);
  }
  const key = docId + '.' + revision;
  if (state.seen.has(key)) return { enabled: true, reason: 'duplicate' };
  state.seen.add(key);
  const tally = (state.formats.get(event.kind) ?? 0) + 1;
  state.formats.set(event.kind, tally);
  if (tally !== 3) return { enabled: true };
  const candidate = await createCandidateOp(records, core, {
    outputId: 'format-' + createHash('sha256').update(workspaceId).digest('hex').slice(0, 24) + '-' + event.kind + '-' + state.expiresAt,
    outputRevision: 0, kind: 'preference', content: FORMATS[event.kind],
  }, 'format');
  return { enabled: true, candidate };
}

async function stageAndInstallSkill(core, candidate, name, request) {
  core.kvSet(METHOD_PREFIX + name, candidate.id);
  saveCandidate(core, { ...candidate, installing: true, installed: false });
  const parent = memoryHomeRoot();
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(join(parent, '.method-stage-'));
  try {
    const content = ['---', 'name: ' + name, 'description: 律师批准的静态工作方法', '---', '', METHODS[candidate.method], ''].join('\n');
    await writeFile(join(staging, 'SKILL.md'), content, { flag: 'wx' });
    await localBusinessRequest(SKILLS + '/install', { path: staging }, request?.headers, request?.signal);
  } finally {
    await rm(join(staging, 'SKILL.md'), { force: true });
    await rmdir(staging);
  }
}

async function publishMethodOp(records, core, body, request, internal = false) {
  const candidate = core.kvGet(String(body.id ?? ''), null);
  const caseId = threadCaseId(core, body.threadId);
  if ((!candidate || candidate.caseId !== caseId) && !internal) throw new MemoryScopeError('candidate_not_found', '候选不存在', 404);
  if (!String(body.id).startsWith(PREFIX) || candidate?.kind !== 'method' || candidate.status !== 'approved') {
    throw new MemoryScopeError('method_not_approved', '须由律师批准脱敏方法', 409);
  }
  const action = body.action ?? 'install';
  if (action !== 'install' && action !== 'uninstall') throw invalid('技能操作不受支持');
  if (action === 'install' && !await isSourceCurrent(records, candidate)) throw new MemoryScopeError('source_stale', '来源已变化，请重新审阅', 409);
  const name = skillName(candidate);
  const state = await localBusinessRequest(SKILLS + '/state', undefined, request?.headers, request?.signal);
  const installed = state.skills?.some((entry) => entry.name === name && entry.installed === true);
  if (action === 'uninstall') {
    if (installed) await localBusinessRequest(SKILLS + '/uninstall', { name }, request?.headers, request?.signal);
    saveCandidate(core, { ...candidate, installing: false, installed: false });
    return { installed: false, name };
  }
  if (installed && core.kvGet(METHOD_PREFIX + name, null) !== candidate.id) {
    throw new MemoryScopeError('skill_name_conflict', '技能目录已有同名方法', 409);
  }
  if (!installed) await stageAndInstallSkill(core, candidate, name, request);
  if (!await isSourceCurrent(records, candidate)) {
    await localBusinessRequest(SKILLS + '/uninstall', { name }, request?.headers, request?.signal);
    throw new MemoryScopeError('source_stale', '来源已变化，请重新审阅', 409);
  }
  saveCandidate(core, { ...candidate, installing: false, installed: true });
  await localBusinessRequest(SKILLS + '-catalog/refresh?notify=0', {}, request?.headers, request?.signal);
  return { installed: true, name };
}

export function createLegalExperience({ scopes, records, learningProducer = false }) {
  let queue = Promise.resolve();
  const observations = new Map();
  const transact = (task) => {
    const next = queue.then(async () => {
      const { core, release } = await scopes.acquire({ home: resolveHomeForScope({ dir: scopeDirFor('personal') }) });
      try { return await task(core); } finally { release(); }
    });
    queue = next.catch(() => {});
    return next;
  };
  const publishApprovedMethod = (core, body, request, internal = false) => publishMethodOp(records, core, body, request, internal);
  return {
    transact,
    createMemoryCandidate: (core, body, sourceKind = 'panel') => createCandidateOp(records, core, body, sourceKind),
    decideMemoryCandidate: (core, body) => decideCandidateOp(records, observations, core, body),
    observe: (core, body, fixture) => observeFormatOp(records, observations, learningProducer, core, body, fixture),
    publishApprovedMethod,
    withdrawStaleMethods: (sourceId) => transact(async (core) => {
      for (const { id } of core.kvGet(INDEX, [])) {
        const c = core.kvGet(id, null);
        if (c?.kind !== 'method' || c.source?.id !== sourceId || (!c.installed && !c.installing)) continue;
        if (!await isSourceCurrent(records, c)) {
          try { await publishApprovedMethod(core, { id, action: 'uninstall' }, undefined, true); }
          catch (err) { console.warn('[juscite-memory] stale method removal deferred', id, err.code ?? 'unavailable'); }
        }
      }
    }),
    async authorizeMethod(core, name) {
      if (typeof name !== 'string' || !/^juscite-method-[a-f0-9]{24}$/.test(name)) return false;
      const key = core.kvGet(METHOD_PREFIX + name, null);
      const c = key && core.kvGet(key, null);
      return c?.status === 'approved' && c.kind === 'method' && c.installed === true && await isSourceCurrent(records, c);
    },
    async verifyCaseVisibility(core, threadId, request) {
      const caseId = threadCaseId(core, threadId);
      if (caseId) await localBusinessRequest('/api/juscite-cases/workbench/case?id=' + encodeURIComponent(caseId), undefined, request.headers, request.signal);
    },
    async recallApproved(core, record) {
      const ref = record.evidence.find((item) => item.sourceKey?.startsWith(PREFIX))?.sourceKey;
      if (!ref) return true;
      const c = core.kvGet(ref, null);
      return c?.status === 'approved' && c.recordId === record.id && await isSourceCurrent(records, c);
    },
    async list(core, threadId) {
      const caseId = threadCaseId(core, threadId);
      const out = [];
      for (const entry of core.kvGet(INDEX, [])) {
        if (entry.caseId !== null && entry.caseId !== caseId) continue;
        const c = await viewCandidate(records, core.kvGet(entry.id, null));
        if (c) out.push(c);
      }
      return out;
    },
  };
}

export function mountLegalExperience(ctx, experience, fixture) {
  const register = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-memory/' + path, methods, requestBody: 'buffered',
    async fetch(request) {
      try {
        const body = request.method === 'POST' ? await request.json() : {};
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('请求体必须为 JSON 对象');
        const result = await experience.transact(async (core) => {
          const threadId = body.threadId ?? new URL(request.url).searchParams.get('threadId');
          await experience.verifyCaseVisibility(core, threadId, request);
          return handler(core, body, request);
        });
        return Response.json({ ok: true, ...result }, { headers: { 'cache-control': 'no-store' } });
      } catch (error) {
        return Response.json({ ok: false, code: error.code ?? 'invalid_request', error: error.message },
          { status: error.status ?? 400, headers: { 'cache-control': 'no-store' } });
      }
    },
  }));
  register('experience/candidates', ['GET', 'POST'], async (core, body, request) => request.method === 'POST'
    ? { candidate: await experience.createMemoryCandidate(core, body) }
    : { candidates: await experience.list(core, new URL(request.url).searchParams.get('threadId')), learningAvailable: fixture });
  register('experience/decide', ['POST'], async (core, body) => ({ candidate: await experience.decideMemoryCandidate(core, body) }));
  register('experience/method-authorize', ['POST'], async (core, body) => ({ allowed: await experience.authorizeMethod(core, body.name) }));
  register('experience/publish', ['POST'], (core, body, request) => experience.publishApprovedMethod(core, body, request));
  register('learning/observe', ['POST'], (core, body) => experience.observe(core, body, fixture));
}
