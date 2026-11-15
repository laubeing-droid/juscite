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
import { RuntimeApiError } from '../contract/types.js';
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

function requireStore(store: FileMemoryStore | undefined): FileMemoryStore {
  if (!store) {
    throw new RuntimeApiError('capability_unavailable', 'memory store is unavailable', 503);
  }
  return store;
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
  store: FileMemoryStore | undefined,
  searchParams: URLSearchParams,
): Promise<{ memories: MemoryRecord[]; total: number }> {
  const target = requireStore(store);
  return target.listPage(parseMemoryListQuery(searchParams));
}

export async function createMemoryFace(
  store: FileMemoryStore | undefined,
  body: unknown,
): Promise<MemoryRecord> {
  const target = requireStore(store);
  const parsed = validateMemoryCreateRequest(body);
  if (!parsed.ok) validationError('invalid memory create body', parsed.issues);
  try {
    return await target.create(parsed.value);
  } catch (error) {
    memoryMutationError(error);
  }
}

export async function updateMemoryFace(
  store: FileMemoryStore | undefined,
  id: string,
  body: unknown,
): Promise<MemoryRecord> {
  const target = requireStore(store);
  const parsed = validateMemoryUpdateRequest(body);
  if (!parsed.ok) validationError('invalid memory update body', parsed.issues);
  try {
    return await target.update(id, parsed.value);
  } catch (error) {
    memoryMutationError(error);
  }
}

export async function deleteMemoryFace(
  store: FileMemoryStore | undefined,
  id: string,
  permanent: boolean,
): Promise<MemoryRecord | { id: string; purged: boolean }> {
  const target = requireStore(store);
  try {
    if (permanent) {
      return await target.purge(id);
    }
    return await target.delete(id);
  } catch (error) {
    memoryMutationError(error);
  }
}

export async function memoryDiagnosticsFace(store: FileMemoryStore | undefined): Promise<MemoryDiagnostics> {
  // original memoryDiagnostics: no store keeps a 200 all-zero shape
  if (!store) {
    return { enabled: false, rootDir: '', activeCount: 0, tombstoneCount: 0, lastInjectedIds: [] };
  }
  return store.diagnostics();
}

/** GET /v1/runtime/info capabilities.memory block (audit §C1 ②-5: the
 * `{…state, scopes, maxInjectedRecords}` shape, original
 * contracts/capabilities.js:300-303 + providerCapabilityState). */
export async function memoryCapabilityFace(store?: FileMemoryStore): Promise<{
  status: 'available' | 'disabled';
  enabled: boolean;
  available: boolean;
  reason?: string;
  scopes: string[];
  maxInjectedRecords: number;
}> {
  const enabled = Boolean(store?.options.config.enabled);
  if (!enabled) {
    return {
      status: 'disabled',
      enabled: false,
      available: false,
      reason: 'memory is disabled by config',
      scopes: [...MEMORY_SCOPES],
      maxInjectedRecords: DEFAULT_MEMORY_MAX_INJECTED_RECORDS,
    };
  }
  return {
    status: 'available',
    enabled: true,
    available: true,
    scopes: [...MEMORY_SCOPES],
    maxInjectedRecords: store!.options.config.maxInjectedRecords,
  };
}

/** Original MemoryCapabilityConfig default (contracts/capabilities.js:173). */
export const DEFAULT_MEMORY_MAX_INJECTED_RECORDS = 8;
