/**
 * [juscite] 来源：juscite-internal-memory-ref（无许可文件，未授予复制权——自有授权范围内使用）
 * 原文件：runtime/src/memory/contracts.ts（保留运行时消费的枚举与 parseMemoryRecord 严格校验）。
 */

import {
  MEMORY_SCOPES,
  MEMORY_CATEGORIES,
  MEMORY_RECALL_POLICIES,
  MEMORY_CAPTURE_SOURCES,
  MEMORY_STATES,
  MEMORY_ORIGINS,
} from '../../lib/shared.js';

export {
  MEMORY_SCOPES,
  MEMORY_CATEGORIES,
  MEMORY_RECALL_POLICIES,
  MEMORY_CAPTURE_SOURCES,
  MEMORY_STATES,
  MEMORY_ORIGINS,
};

const isStr = (v: unknown): v is string => typeof v === 'string';

function enumIn(options: readonly string[], value: unknown, path: string[], message: string) {
  if (value === undefined) return {};
  if (typeof value === 'string' && options.includes(value)) return { value };
  return { issue: { path, message } };
}

function optionalStr(raw: Record<string, unknown>, key: string) {
  const v = raw[key];
  if (v === undefined) return {};
  return isStr(v) ? { value: v } : { issue: { path: [key], message: 'optional string' } };
}

function evidenceCheck(raw: Record<string, unknown>, key: string) {
  const v = raw[key];
  if (v === undefined) return { value: [] };
  if (!Array.isArray(v)) return { issue: { path: [key], message: 'expected an array' } };
  const items: { sourceKey: string; note?: string }[] = [];
  for (const item of v) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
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
}

function tagsCheck(raw: Record<string, unknown>, key: string) {
  const v = raw[key];
  if (v === undefined) return { value: [] };
  return Array.isArray(v) && v.every(isStr) ? { value: v } : { issue: { path: [key], message: 'expected an array of strings' } };
}

function confidenceCheck(raw: Record<string, unknown>, key: string) {
  const v = raw[key];
  if (v === undefined) return { value: 1 };
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) {
    return { issue: { path: [key], message: 'expected a number between 0 and 1' } };
  }
  return { value: v };
}

const RECORD_CHECKS: Record<string, (raw: Record<string, unknown>) => { value?: unknown; issue?: { path: string[]; message: string } }> = {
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
  evidence: (raw) => evidenceCheck(raw, 'evidence'),
  tags: (raw) => tagsCheck(raw, 'tags'),
  confidence: (raw) => confidenceCheck(raw, 'confidence'),
  createdAt: (raw) => (isStr(raw.createdAt) ? { value: raw.createdAt } : { issue: { path: ['createdAt'], message: 'required string' } }),
  updatedAt: (raw) => (isStr(raw.updatedAt) ? { value: raw.updatedAt } : { issue: { path: ['updatedAt'], message: 'required string' } }),
  disabledAt: (raw) => optionalStr(raw, 'disabledAt'),
  deletedAt: (raw) => optionalStr(raw, 'deletedAt'),
};

/** Strict MemoryRecord parser (unknown keys rejected, declared defaults applied). */
export function parseMemoryRecord(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false as const, issues: [{ path: [] as string[], message: 'expected an object' }] };
  }
  const raw = body as Record<string, unknown>;
  const issues: { path: string[]; message: string }[] = [];
  const value: Record<string, unknown> = {};
  for (const [key, check] of Object.entries(RECORD_CHECKS)) {
    const result = check(raw);
    if (result.issue) issues.push(result.issue);
    else if (result.value !== undefined) value[key] = result.value;
  }
  for (const key of Object.keys(raw)) {
    if (!(key in RECORD_CHECKS)) issues.push({ path: [key], message: 'unrecognized key' });
  }
  return issues.length > 0 ? { ok: false as const, issues } : { ok: true as const, value, issues: [] as const };
}
