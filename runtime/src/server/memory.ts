/**
 * C1 记忆 HTTP face (ROADMAP B5; port of the original
 * juscite-Kun版 dist/server/routes/memory.js wire shapes and error semantics,
 * audit named-caliber-1.md §C1 端点×5 行 + 全量目标深度):
 *   GET    /v1/memory            filters scope/category/state/workspace/project/
 *                                include_deleted/query + limit<=500/offset
 *                                -> {memories[], total}
 *   POST   /v1/memory            -> 201 {memory}
 *   PATCH  /v1/memory/{id}       -> {memory}
 *   DELETE /v1/memory/{id}       soft delete -> {memory};
 *                                ?permanent=true -> purge {id, purged:true};
 *                                purge before soft delete -> 409 conflict
 *   GET    /v1/memory/diagnostics -> {enabled,rootDir,activeCount,tombstoneCount,
 *                                lastInjectedIds} (all-zero shape without a store,
 *                                exactly like the original)
 * Error mapping (memoryMutationError): MemoryPolicyError confirmation_required
 * -> 409 conflict; any other MemoryPolicyError (secret_rejected) -> 400
 * validation_error; "memory not found:" -> 404; "memory must be deleted
 * before" -> 409; everything else -> 400 validation_error. No store -> 503
 * capability_unavailable "memory store is unavailable" (list/create/update/
 * delete only - diagnostics keeps the original all-zero 200).
 */
import { RuntimeApiError, ERROR_CODES } from '../contract/types.js';
import {
  MEMORY_CATEGORIES,
  MEMORY_SCOPES,
  MEMORY_STATES,
  memoryEnumParam,
  memoryIntegerParam,
  validateMemoryCreateRequest,
  validateMemoryUpdateRequest,
  type MemoryCategory,
  type MemoryDiagnostics,
  type MemoryRecord,
  type MemoryRecordState,
  type MemoryScope,
} from '../memory/contracts.js';
import { MemoryPolicyError } from '../memory/memory-policy.js';
import type { FileMemoryStore } from '../memory/memory-store.js';

export type { FileMemoryStore };

/**
 * P15-W01：memory 插件 G2 面转发器（http-server 用 ctx.dshPluginApi.connectionResolve
 * + route.fetch 真实执行；forward 返回 null = 插件缺席/未挂载）。
 */
export interface MemoryPluginForwarder {
  forward(path: string, init: { method?: string; body?: unknown }): Promise<{ status: number; body: any } | null>;
}

/** P15-W01：插件缺席 = 具名 503 memory_plugin_unavailable，不回读旧空库冒成功。 */
function requireForwarder(forwarder: MemoryPluginForwarder | undefined): MemoryPluginForwarder {
  if (!forwarder) {
    throw new RuntimeApiError('memory_plugin_unavailable', 'memory plugin not mounted (activity memory capability unavailable)', 503);
  }
  return forwarder;
}

/** P15-W01：把 P 面的 {ok:false, code, error} 状态码透传成旧 RuntimeApiError 形状。 */
function memoryPluginError(status: number, body: any): never {
  const rawCode = String(body?.code ?? 'invalid_request');
  const message = String(body?.error ?? body?.message ?? `memory plugin error HTTP ${status}`);
  if (rawCode === 'memory_revision_conflict' || status === 409) {
    throw new RuntimeApiError('memory_revision_conflict', `${message}（请重读当前版本后按新 expectedRevision 重提，草稿已保留）`, 409);
  }
  const code = (ERROR_CODES as readonly string[]).includes(rawCode)
    ? (rawCode as RuntimeApiError['code'])
    : 'invalid_request';
  throw new RuntimeApiError(code, message, status >= 400 ? status : 400);
}

function validationError(message: string, issues?: unknown): never {
  throw new RuntimeApiError('validation_error', message, 400, issues);
}

/** Original memoryMutationError mapping, as a throw. */
function memoryMutationError(error: unknown): never {
  if (error instanceof MemoryPolicyError) {
    if (error.code === 'confirmation_required') {
      throw new RuntimeApiError('conflict', error.message, 409);
    }
    throw new RuntimeApiError('validation_error', error.message, 400);
  }
  const message = error instanceof Error ? error.message : String(error);
  if (message.startsWith('memory not found:')) {
    throw new RuntimeApiError('not_found', message, 404);
  }
  if (message.startsWith('memory must be deleted before')) {
    throw new RuntimeApiError('conflict', message, 409);
  }
  throw new RuntimeApiError('validation_error', message, 400);
}

export interface MemoryListQuery {
  scope?: MemoryScope;
  category?: MemoryCategory;
  state?: MemoryRecordState;
  workspace?: string;
  project?: string;
  includeDeleted: boolean;
  query?: string;
  limit?: number;
  offset?: number;
}

/** Parse the GET /v1/memory query string (original optionalEnum/optionalInteger
 * discipline: bad enum -> "invalid memory list filter"; bad integer ->
 * "invalid memory list pagination"). */
export function parseMemoryListQuery(searchParams: URLSearchParams): MemoryListQuery {
  const scope = memoryEnumParam(MEMORY_SCOPES, searchParams.get('scope'));
  const category = memoryEnumParam(MEMORY_CATEGORIES, searchParams.get('category'));
  const state = memoryEnumParam(MEMORY_STATES, searchParams.get('state'));
  if (!scope.ok || !category.ok || !state.ok) {
    validationError('invalid memory list filter');
  }
  const limit = memoryIntegerParam(searchParams.get('limit'));
  const offset = memoryIntegerParam(searchParams.get('offset'));
  if (!limit.ok || !offset.ok) {
    validationError('invalid memory list pagination');
  }
  return {
    workspace: searchParams.get('workspace') ?? undefined,
    project: searchParams.get('project') ?? undefined,
    includeDeleted: searchParams.get('include_deleted') === 'true',
    query: searchParams.get('query') ?? undefined,
    ...(scope.value ? { scope: scope.value as MemoryScope } : {}),
    ...(category.value ? { category: category.value as MemoryCategory } : {}),
    ...(state.value ? { state: state.value as MemoryRecordState } : {}),
    ...(limit.value !== undefined ? { limit: limit.value } : {}),
    ...(offset.value !== undefined ? { offset: offset.value } : {}),
  };
}

export async function listMemoriesFace(
  forwarderOrStore: MemoryPluginForwarder | FileMemoryStore | undefined,
  searchParams: URLSearchParams,
): Promise<{ memories: MemoryRecord[]; total: number }> {
  // P15-W01：优先转发 memory 插件 G2 面；forwarder 缺席（对象是旧 store）时若
  // 也没有插件 → 具名 503，不回读旧空库冒成功。
  const forwarder = asForwarder(forwarderOrStore);
  if (forwarder) {
    requireForwarder(forwarder);
    const query = parseMemoryListQuery(searchParams);
    const params = new URLSearchParams();
    params.set('query', query.query ?? '');
    if (query.scope) params.set('scope', query.scope);
    if (query.category) params.set('category', query.category);
    if (query.state) params.set('state', query.state);
    if (query.workspace) params.set('workspace', query.workspace);
    if (query.project) params.set('project', query.project);
    if (query.includeDeleted) params.set('includeInactive', '1');
    if (query.limit !== undefined) params.set('limit', String(query.limit));
    if (query.offset !== undefined) params.set('offset', String(query.offset));
    const result = await forwarder.forward(`records?${params.toString()}`, { method: 'GET' });
    if (!result) throw pluginMissing();
    if (result.status !== 200 || result.body?.ok !== true) memoryPluginError(result.status, result.body);
    return { memories: Array.isArray(result.body.memories) ? result.body.memories : [], total: Number(result.body.total ?? 0) };
  }
  throw pluginMissing();
}

function asForwarder(value: MemoryPluginForwarder | FileMemoryStore | undefined): MemoryPluginForwarder | null {
  if (!value) return null;
  if (typeof (value as MemoryPluginForwarder).forward === 'function') return value as MemoryPluginForwarder;
  return null;
}

function pluginMissing(): never {
  throw new RuntimeApiError('memory_plugin_unavailable', 'memory plugin not mounted (activity memory capability unavailable)', 503);
}

export async function listTaskPreferencesFace(forwarder: MemoryPluginForwarder | undefined, query: URLSearchParams) {
  const params = new URLSearchParams({
    taskType: query.get('taskType') ?? '',
    scope: query.get('scope') ?? '',
    project: query.get('project') ?? '',
    includeInactive: query.get('includeInactive') === '1' ? '1' : '0',
  });
  const result = await requireForwarder(forwarder).forward('records?' + params, { method: 'GET' });
  if (!result) throw pluginMissing();
  if (result.status !== 200 || result.body?.ok !== true) memoryPluginError(result.status, result.body);
  return { memories: result.body.memories as MemoryRecord[] };
}

export async function createMemoryFace(
  forwarder: MemoryPluginForwarder | undefined,
  _store: FileMemoryStore | undefined,
  body: unknown,
): Promise<MemoryRecord> {
  requireForwarder(forwarder);
  const parsed = validateMemoryCreateRequest(body);
  if (!parsed.ok) validationError('invalid memory create body', parsed.issues);
  const payload: Record<string, unknown> = { ...(parsed.value as unknown as Record<string, unknown>) };
  if (body && typeof body === 'object' && typeof (body as Record<string, unknown>).threadId === 'string') {
    payload.threadId = (body as Record<string, unknown>).threadId;
  }
  const result = await forwarder!.forward('records', { method: 'POST', body: payload });
  if (!result) throw pluginMissing();
  if (result.status !== 201 || result.body?.ok !== true) memoryPluginError(result.status, result.body);
  return result.body.memory as MemoryRecord;
}

export async function updateMemoryFace(
  forwarder: MemoryPluginForwarder | undefined,
  _store: FileMemoryStore | undefined,
  id: string,
  body: unknown,
): Promise<MemoryRecord> {
  requireForwarder(forwarder);
  const parsed = validateMemoryUpdateRequest(body);
  if (!parsed.ok) validationError('invalid memory update body', parsed.issues);
  const source = (body ?? {}) as Record<string, unknown>;
  const expectedRevision = source.expectedRevision;
  const payload: Record<string, unknown> = {
    id,
    ...(parsed.value as unknown as Record<string, unknown>),
  };
  if (expectedRevision !== undefined) payload.expectedRevision = expectedRevision;
  if (typeof source.threadId === 'string') payload.threadId = source.threadId;
  const result = await forwarder!.forward('records', { method: 'PATCH', body: payload });
  if (!result) throw pluginMissing();
  if (result.status !== 200 || result.body?.ok !== true) memoryPluginError(result.status, result.body);
  return result.body.memory as MemoryRecord;
}

export async function deleteMemoryFace(
  forwarder: MemoryPluginForwarder | undefined,
  _store: FileMemoryStore | undefined,
  id: string,
  permanent: boolean,
  expectedRevision?: number,
): Promise<MemoryRecord | { id: string; purged: boolean }> {
  requireForwarder(forwarder);
  const payload: Record<string, unknown> = { id, purge: permanent };
  if (expectedRevision !== undefined) payload.expectedRevision = expectedRevision;
  const result = await forwarder!.forward('records', { method: 'DELETE', body: payload });
  if (!result) throw pluginMissing();
  if (result.status !== 200 || result.body?.ok !== true) memoryPluginError(result.status, result.body);
  if (result.body.purged === true) return { id: String(result.body.id ?? id), purged: true };
  return result.body.memory as MemoryRecord;
}

export async function memoryDiagnosticsFace(
  forwarder: MemoryPluginForwarder | undefined,
  store: FileMemoryStore | undefined,
  threadId?: string,
  turnId?: string,
): Promise<MemoryDiagnostics> {
  // P15-W01：取 memory 插件真实状态（P status 路由）；lastInjectedIds 仍来自
  // 本进程注入槽的记录源（store.setLastInjected 时点不变）。插件缺席 = 具名 503，
  // 不回读旧空库冒成功（原「无 store 保持 200 全零形状」随活动面接管退役）。
  if (!forwarder) throw pluginMissing();
  const result = await forwarder.forward('status', { method: 'GET' });
  if (!result) throw pluginMissing();
  if (result.status !== 200 || result.body?.available !== true) memoryPluginError(result.status, result.body);
  const lastInjected = store?.getLastInjected(threadId, turnId) ?? [];
  return {
    enabled: result.body.enabled === true,
    rootDir: String(result.body.rootDir ?? ''),
    activeCount: Number(result.body.activeCount ?? 0),
    tombstoneCount: Number(result.body.tombstoneCount ?? 0),
    lastInjectedIds: Array.isArray(lastInjected) ? lastInjected : [],
  };
}

/** GET /v1/runtime/info capabilities.memory block (audit §C1 ②-5: the
 * `{…state, scopes, maxInjectedRecords}` shape, original
 * contracts/capabilities.js:300-303 + providerCapabilityState).
 * P15-W01：改取 memory 插件真实状态（P status 路由的 {status,enabled,available,
 * reason,scopes,maxInjectedRecords} 加本轮注入 memoryIds）；插件缺席 = status
 * 'disabled' 且 reason='memory plugin not mounted'。 */
export async function memoryCapabilityFace(
  forwarder: MemoryPluginForwarder | undefined,
  _store?: FileMemoryStore,
): Promise<{
  status: 'available' | 'disabled';
  enabled: boolean;
  available: boolean;
  reason?: string;
  scopes: string[];
  maxInjectedRecords: number;
  memoryIds?: string[];
}> {
  if (!forwarder) {
    return {
      status: 'disabled',
      enabled: false,
      available: false,
      reason: 'memory plugin not mounted',
      scopes: [...MEMORY_SCOPES],
      maxInjectedRecords: DEFAULT_MEMORY_MAX_INJECTED_RECORDS,
    };
  }
  const result = await forwarder.forward('status', { method: 'GET' });
  if (!result || result.status !== 200 || result.body?.available !== true) {
    return {
      status: 'disabled',
      enabled: false,
      available: false,
      reason: 'memory plugin not mounted',
      scopes: [...MEMORY_SCOPES],
      maxInjectedRecords: DEFAULT_MEMORY_MAX_INJECTED_RECORDS,
    };
  }
  return {
    status: 'available',
    enabled: result.body.enabled === true,
    available: true,
    reason: typeof result.body.reason === 'string' && result.body.reason ? result.body.reason : undefined,
    scopes: Array.isArray(result.body.scopes) ? result.body.scopes : [...MEMORY_SCOPES],
    maxInjectedRecords: Number(result.body.maxInjectedRecords ?? DEFAULT_MEMORY_MAX_INJECTED_RECORDS),
    memoryIds: Array.isArray(result.body.memoryIds) ? result.body.memoryIds : [],
  };
}

/** Original MemoryCapabilityConfig default (contracts/capabilities.js:173). */
export const DEFAULT_MEMORY_MAX_INJECTED_RECORDS = 8;
