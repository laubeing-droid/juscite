/**
 * C1 记忆 contracts (ROADMAP B5; port of the original
 * juscite-Kun版 dist/contracts/memory.js field by field - audit
 * docs/audit/named-caliber-1.md §C1 记录形状行).
 * This runtime has no zod dependency of its own, so validation is explicit
 * with the same strict semantics: unknown keys rejected, declared defaults
 * applied on parse (original zod .default()).
 */

export const MEMORY_SCOPES = ['user', 'workspace', 'project'] as const;
export const MEMORY_CATEGORIES = ['profile', 'preference', 'workflow', 'project', 'interest', 'matter', 'other'] as const;
export const MEMORY_RECALL_POLICIES = ['always', 'relevant'] as const;
export const MEMORY_CAPTURE_SOURCES = ['automatic', 'explicit', 'confirmed', 'manual', 'legacy'] as const;
export const MEMORY_STATES = ['active', 'disabled', 'deleted'] as const;
export const MEMORY_ORIGINS = ['manual', 'agent', 'learning-iteration', 'legacy'] as const;

export type MemoryScope = (typeof MEMORY_SCOPES)[number];
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];
export type MemoryRecallPolicy = (typeof MEMORY_RECALL_POLICIES)[number];
export type MemoryCaptureSource = (typeof MEMORY_CAPTURE_SOURCES)[number];
export type MemoryRecordState = (typeof MEMORY_STATES)[number];
export type MemoryOrigin = (typeof MEMORY_ORIGINS)[number];

export interface MemoryEvidence {
  sourceKey: string;
  note?: string;
}

/** The strict record shape (original MemoryRecord zod object). */
export interface MemoryRecord {
  /** Only for explicit user or case preferences. Never a chat recall candidate. */
  taskType?: 'documentGenerate';
  id: string;
  content: string;
  scope: MemoryScope;
  category: MemoryCategory;
  recallPolicy: MemoryRecallPolicy;
  captureSource: MemoryCaptureSource;
  workspace?: string;
  project?: string;
  sourceThreadId?: string;
  sourceTurnId?: string;
  origin: MemoryOrigin;
  sourceIterationId?: string;
  evidence: MemoryEvidence[];
  tags: string[];
  confidence: number;
  /**
   * P15-W02: edit revision (CAS baseline). Optional — records written before
   * P15-W02 carry no field and read as 0; every successful mutation writes
   * revision+1 (monotonic, never rolled back).
   */
  revision?: number;
  createdAt: string;
  updatedAt: string;
  disabledAt?: string;
  deletedAt?: string;
}

export interface MemoryCreateRequest {
  confirmed?: true;
  /** Only for explicit user or case preferences. Never a chat recall candidate. */
  taskType?: 'documentGenerate';
  expectedRevision?: number;
  content: string;
  scope: MemoryScope;
  category: MemoryCategory;
  recallPolicy: MemoryRecallPolicy;
  captureSource: Exclude<MemoryCaptureSource, 'legacy'>;
  workspace?: string;
  project?: string;
  sourceThreadId?: string;
  sourceTurnId?: string;
  origin: Exclude<MemoryOrigin, 'legacy'>;
  sourceIterationId?: string;
  evidence: MemoryEvidence[];
  tags: string[];
  confidence: number;
}

export interface MemoryUpdateRequest {
  confirmed?: true;
  /** Only for explicit user or case preferences. Never a chat recall candidate. */
  taskType?: 'documentGenerate';
  content?: string;
  scope?: MemoryScope;
  category?: MemoryCategory;
  recallPolicy?: MemoryRecallPolicy;
  workspace?: string;
  project?: string;
  tags?: string[];
  confidence?: number;
  disabled?: boolean;
  restore?: true;
  /**
   * P15-W02: CAS baseline (client's read revision). Absent = skip the
   * comparison (back-compat client semantics); present and unequal to the
   * current revision -> memory_revision_conflict (409 at the HTTP face).
   * The DELETE request carries the same optional field over the query string
   * (deleteMemoryFace), so no separate delete-request interface is needed.
   */
  expectedRevision?: number;
}

export interface MemoryDiagnostics {
  enabled: boolean;
  rootDir: string;
  activeCount: number;
  tombstoneCount: number;
  lastInjectedIds: string[];
}

export interface MemoryListPage {
  memories: MemoryRecord[];
  total: number;
}

export interface ValidationFailure {
  ok: false;
  issues: { path: string[]; message: string }[];
}
export interface ValidationSuccess<T> {
  ok: true;
  value: T;
  issues: [];
}
export type ValidationResult<T> = ValidationSuccess<T> | ValidationFailure;

type Check<T> = (raw: Record<string, unknown>) => { value?: unknown; issue?: { path: string[]; message: string } };

/** Build a strict-object validator: unknown keys are rejected, declared fields
 * run their checks (original zod `.strict()` semantics). Defaults are applied
 * through the check functions themselves. */
function strictObject<T>(checks: Record<string, Check<T>>): (body: unknown) => ValidationResult<T> {
  return (body: unknown): ValidationResult<T> => {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return { ok: false, issues: [{ path: [], message: 'expected an object' }] };
    }
    const raw = body as Record<string, unknown>;
    const issues: { path: string[]; message: string }[] = [];
    const out: Record<string, unknown> = {};
    for (const [key, check] of Object.entries(checks)) {
      const result = check(raw);
      if (result.issue) issues.push(result.issue);
      else if (result.value !== undefined) out[key] = result.value;
    }
    for (const key of Object.keys(raw)) {
      if (!(key in checks)) issues.push({ path: [key], message: 'unrecognized key' });
    }
    if (issues.length > 0) return { ok: false, issues };
    return { ok: true, value: out as unknown as T, issues: [] };
  };
}

const isStr = (v: unknown): v is string => typeof v === 'string';
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** P15-W02: optional non-negative integer (revision / expectedRevision). */
const optionalNonNegativeInt = (raw: Record<string, unknown>, key: string) => {
  const v = raw[key];
  if (v === undefined) return {};
  if (!isInt(v) || v < 0) return { issue: { path: [key], message: 'optional non-negative integer' } };
  return { value: v };
};

const enumIn = <const E extends readonly string[]>(options: E, value: unknown, path: string[], message: string) => {
  if (value === undefined) return {};
  if (typeof value === 'string' && (options as readonly string[]).includes(value)) return { value: value as E[number] };
  return { issue: { path, message } };
};

const optionalStr = (raw: Record<string, unknown>, key: string) => {
  const v = raw[key];
  if (v === undefined) return {};
  if (!isStr(v)) return { issue: { path: [key], message: 'optional string' } };
  return { value: v };
};

const evidenceCheck = (raw: Record<string, unknown>, key: string, required: boolean) => {
  const v = raw[key];
  if (v === undefined) {
    return required ? { value: [] } : {};
  }
  if (!Array.isArray(v)) return { issue: { path: [key], message: 'expected an array' } };
  const items: MemoryEvidence[] = [];
  for (const item of v) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      return { issue: { path: [key], message: 'expected evidence objects' } };
    }
    const entry = item as Record<string, unknown>;
    if (!isStr(entry.sourceKey) || entry.sourceKey.length < 1) {
      return { issue: { path: [key], message: 'sourceKey must be a non-empty string' } };
    }
    for (const k of Object.keys(entry)) {
      if (k !== 'sourceKey' && k !== 'note') return { issue: { path: [key], message: 'unrecognized key' } };
    }
    items.push(entry.note === undefined ? { sourceKey: entry.sourceKey } : { sourceKey: entry.sourceKey, note: String(entry.note) });
  }
  return { value: items };
};

const tagsCheck = (raw: Record<string, unknown>, key: string, required: boolean) => {
  const v = raw[key];
  if (v === undefined) return required ? { value: [] } : {};
  if (!Array.isArray(v) || !v.every(isStr)) return { issue: { path: [key], message: 'expected an array of strings' } };
  return { value: v as string[] };
};

const confidenceCheck = (raw: Record<string, unknown>, key: string, fallback?: number) => {
  const v = raw[key];
  if (v === undefined) return fallback === undefined ? {} : { value: fallback };
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) {
    return { issue: { path: [key], message: 'expected a number between 0 and 1' } };
  }
  return { value: v };
};

/** Original MemoryRecord.parse: id/content/scope/createdAt/updatedAt required;
 * category/recallPolicy/captureSource/origin default; evidence/tags default [];
 * confidence default 1; unknown keys rejected (strict). */
export function parseMemoryRecord(body: unknown): ValidationResult<MemoryRecord> {
  return strictObject<MemoryRecord>({
    taskType: (raw) => enumIn(['documentGenerate'], raw.taskType, ['taskType'], 'invalid task type'),
    id: (raw) => (isStr(raw.id) && raw.id.length >= 1 ? { value: raw.id } : { issue: { path: ['id'], message: 'required string' } }),
    content: (raw) => (isStr(raw.content) && raw.content.length >= 1 ? { value: raw.content } : { issue: { path: ['content'], message: 'required string' } }),
    scope: (raw) => (raw.scope === undefined ? { issue: { path: ['scope'], message: 'required' } } : enumIn(MEMORY_SCOPES, raw.scope, ['scope'], 'invalid scope')),
    category: (raw) => (raw.category === undefined ? { value: 'other' } : enumIn(MEMORY_CATEGORIES, raw.category, ['category'], 'invalid category')),
    recallPolicy: (raw) => (raw.recallPolicy === undefined ? { value: 'relevant' } : enumIn(MEMORY_RECALL_POLICIES, raw.recallPolicy, ['recallPolicy'], 'invalid recallPolicy')),
    captureSource: (raw) => (raw.captureSource === undefined ? { value: 'legacy' } : enumIn(MEMORY_CAPTURE_SOURCES, raw.captureSource, ['captureSource'], 'invalid captureSource')),
    workspace: (raw) => optionalStr(raw, 'workspace'),
    project: (raw) => optionalStr(raw, 'project'),
    sourceThreadId: (raw) => optionalStr(raw, 'sourceThreadId'),
    sourceTurnId: (raw) => optionalStr(raw, 'sourceTurnId'),
    origin: (raw) => (raw.origin === undefined ? { value: 'legacy' } : enumIn(MEMORY_ORIGINS, raw.origin, ['origin'], 'invalid origin')),
    sourceIterationId: (raw) => optionalStr(raw, 'sourceIterationId'),
    evidence: (raw) => evidenceCheck(raw, 'evidence', true),
    tags: (raw) => tagsCheck(raw, 'tags', true),
    confidence: (raw) => confidenceCheck(raw, 'confidence', 1),
    revision: (raw) => optionalNonNegativeInt(raw, 'revision'),
    createdAt: (raw) => (isStr(raw.createdAt) ? { value: raw.createdAt } : { issue: { path: ['createdAt'], message: 'required string' } }),
    updatedAt: (raw) => (isStr(raw.updatedAt) ? { value: raw.updatedAt } : { issue: { path: ['updatedAt'], message: 'required string' } }),
    disabledAt: (raw) => optionalStr(raw, 'disabledAt'),
    deletedAt: (raw) => optionalStr(raw, 'deletedAt'),
  })(body);
}

/** Original MemoryCreateRequest: captureSource/origin exclude 'legacy' and
 * default to 'manual'; scope defaults 'workspace'; content required. */
export function validateMemoryCreateRequest(body: unknown): ValidationResult<MemoryCreateRequest> {
  return strictObject<MemoryCreateRequest>({
    confirmed: raw => raw.confirmed === undefined ? {} : raw.confirmed === true && raw.taskType === 'documentGenerate' ? { value: true } : { issue: { path: ['confirmed'], message: 'explicit task preference confirmation required' } },
    taskType: (raw) => enumIn(['documentGenerate'], raw.taskType, ['taskType'], 'invalid task type'),
    expectedRevision: (raw) => optionalNonNegativeInt(raw, 'expectedRevision'),
    content: (raw) => (isStr(raw.content) && raw.content.length >= 1 ? { value: raw.content } : { issue: { path: ['content'], message: 'required string' } }),
    scope: (raw) => (raw.scope === undefined ? { value: 'workspace' } : enumIn(MEMORY_SCOPES, raw.scope, ['scope'], 'invalid scope')),
    category: (raw) => (raw.category === undefined ? { value: 'other' } : enumIn(MEMORY_CATEGORIES, raw.category, ['category'], 'invalid category')),
    recallPolicy: (raw) => (raw.recallPolicy === undefined ? { value: 'relevant' } : enumIn(MEMORY_RECALL_POLICIES, raw.recallPolicy, ['recallPolicy'], 'invalid recallPolicy')),
    captureSource: (raw) => {
      if (raw.captureSource === undefined) return { value: 'manual' };
      const parsed = enumIn(MEMORY_CAPTURE_SOURCES, raw.captureSource, ['captureSource'], 'invalid captureSource');
      if (parsed.value === 'legacy') return { issue: { path: ['captureSource'], message: "'legacy' is not allowed here" } };
      return parsed;
    },
    workspace: (raw) => optionalStr(raw, 'workspace'),
    project: (raw) => optionalStr(raw, 'project'),
    sourceThreadId: (raw) => optionalStr(raw, 'sourceThreadId'),
    sourceTurnId: (raw) => optionalStr(raw, 'sourceTurnId'),
    origin: (raw) => {
      if (raw.origin === undefined) return { value: 'manual' };
      const parsed = enumIn(MEMORY_ORIGINS, raw.origin, ['origin'], 'invalid origin');
      if (parsed.value === 'legacy') return { issue: { path: ['origin'], message: "'legacy' is not allowed here" } };
      return parsed;
    },
    sourceIterationId: (raw) => optionalStr(raw, 'sourceIterationId'),
    evidence: (raw) => evidenceCheck(raw, 'evidence', true),
    tags: (raw) => tagsCheck(raw, 'tags', true),
    confidence: (raw) => confidenceCheck(raw, 'confidence', 1),
  })(body);
}

/** Original MemoryUpdateRequest: all optional; restore is literal true. */
export function validateMemoryUpdateRequest(body: unknown): ValidationResult<MemoryUpdateRequest> {
  return strictObject<MemoryUpdateRequest>({
    confirmed: raw => raw.confirmed === undefined ? {} : raw.confirmed === true && raw.taskType === 'documentGenerate' ? { value: true } : { issue: { path: ['confirmed'], message: 'explicit task preference confirmation required' } },
    taskType: (raw) => enumIn(['documentGenerate'], raw.taskType, ['taskType'], 'invalid task type'),
    content: (raw) => (raw.content === undefined ? {} : isStr(raw.content) && raw.content.length >= 1 ? { value: raw.content } : { issue: { path: ['content'], message: 'optional string (min 1)' } }),
    scope: (raw) => enumIn(MEMORY_SCOPES, raw.scope, ['scope'], 'invalid scope'),
    category: (raw) => enumIn(MEMORY_CATEGORIES, raw.category, ['category'], 'invalid category'),
    recallPolicy: (raw) => enumIn(MEMORY_RECALL_POLICIES, raw.recallPolicy, ['recallPolicy'], 'invalid recallPolicy'),
    workspace: (raw) => optionalStr(raw, 'workspace'),
    project: (raw) => optionalStr(raw, 'project'),
    tags: (raw) => tagsCheck(raw, 'tags', false),
    confidence: (raw) => confidenceCheck(raw, 'confidence'),
    disabled: (raw) => (raw.disabled === undefined ? {} : typeof raw.disabled === 'boolean' ? { value: raw.disabled } : { issue: { path: ['disabled'], message: 'optional boolean' } }),
    restore: (raw) => {
      if (raw.restore === undefined) return {};
      if (raw.restore !== true) return { issue: { path: ['restore'], message: 'literal true only' } };
      return { value: true as const };
    },
    expectedRevision: (raw) => optionalNonNegativeInt(raw, 'expectedRevision'),
  })(body);
}

/** List filter enum/pagination validation (original routes/memory.js
 * optionalEnum + optionalInteger semantics). */
export function memoryEnumParam(options: readonly string[], value: string | null): { ok: true; value?: MemoryScope | MemoryCategory | MemoryRecordState } | { ok: false } {
  if (value === null || value === '') return { ok: true };
  if ((options as readonly string[]).includes(value)) return { ok: true, value: value as MemoryScope & MemoryCategory & MemoryRecordState };
  return { ok: false };
}

export function memoryIntegerParam(value: string | null): { ok: true; value?: number } | { ok: false } {
  if (value === null || value === '') return { ok: true };
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? { ok: true, value: parsed } : { ok: false };
}

export { isInt as isMemoryIntParam };
