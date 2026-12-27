/**
 * C1 记忆捕获策略 (ROADMAP B5; faithful port of the original
 * juscite-Kun版 dist/memory/memory-policy.js - audit named-caliber-1.md §C1
 * 捕获策略行): secret patterns -> reject; automatic captures are limited to
 * four categories, need confidence >= 0.8, and park on sensitive identifiers.
 */

export const AUTOMATIC_MEMORY_CONFIDENCE_THRESHOLD = 0.8;

const AUTOMATIC_CATEGORIES = new Set(['profile', 'preference', 'workflow', 'project']);

const SECRET_PATTERNS = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/i,
  /(?:api[_\s-]?key|token|client[_\s-]?secret|secret|password|passwd|密码|口令|密钥|秘钥|验证码|verification\s*code)\s*(?:[:=：]|是|为)\s*\S+/i,
  /\b(?:sk|pk|api)[-_][A-Za-z0-9]{16,}\b/i,
  /\bAKIA[A-Z0-9]{16}\b/,
];

const SENSITIVE_PATTERNS = [
  /\b1[3-9]\d{9}\b/,
  /\b\d{16,19}\b/,
  /\b\d{17}[\dXx]\b/,
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
  /(?:身份证|手机号|电话号码|银行卡|账号标识|账号|账户|用户名|住址|客户|当事人|证人|案号)/,
];

export class MemoryPolicyError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'MemoryPolicyError';
  }
}

export interface MemoryCaptureAssessment {
  content: string;
  captureSource: string;
  category: string;
  confidence: number;
}

export type MemoryCaptureDecision = { status: 'allow' } | { status: 'reject' | 'confirmation_required'; reason: string };

export function assessMemoryCapture(input: MemoryCaptureAssessment): MemoryCaptureDecision {
  if (containsSecret(input.content)) {
    return {
      status: 'reject',
      reason: 'Secrets such as passwords, API keys, tokens, and verification codes cannot be stored in memory.',
    };
  }
  if (input.captureSource !== 'automatic') return { status: 'allow' };
  if (!AUTOMATIC_CATEGORIES.has(input.category)) {
    return {
      status: 'confirmation_required',
      reason: `Automatic capture is not allowed for memory category "${input.category}".`,
    };
  }
  if (input.confidence < AUTOMATIC_MEMORY_CONFIDENCE_THRESHOLD) {
    return {
      status: 'confirmation_required',
      reason: `Memory confidence must be at least ${AUTOMATIC_MEMORY_CONFIDENCE_THRESHOLD} for automatic capture.`,
    };
  }
  if (containsSensitiveIdentifier(input.content)) {
    return {
      status: 'confirmation_required',
      reason: 'This memory may contain client, matter, or account-identifying information.',
    };
  }
  return { status: 'allow' };
}

export function assertMemoryCaptureAllowed(input: MemoryCaptureAssessment): void {
  const decision = assessMemoryCapture(input);
  if (decision.status === 'allow') return;
  throw new MemoryPolicyError(decision.status === 'reject' ? 'secret_rejected' : 'confirmation_required', decision.reason);
}

export function assertMemoryContentHasNoSecrets(content: string): void {
  if (!containsSecret(content)) return;
  throw new MemoryPolicyError('secret_rejected', 'Secrets such as passwords, API keys, tokens, and verification codes cannot be stored in memory.');
}

export function normalizeMemoryText(value: string): string {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function containsSecret(content: string): boolean {
  return SECRET_PATTERNS.some((pattern) => pattern.test(content));
}

import type { MemoryEvidence, MemoryRecord, MemoryScope } from './contracts.js';

export function containsSensitiveIdentifier(content: string): boolean {
  return SENSITIVE_PATTERNS.some((pattern) => pattern.test(content));
}

export function formatMemoryIssues(issues: readonly { path: (string | number)[]; message: string }[]): string {
  return issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ');
}

export function revisionOf(record: MemoryRecord): number {
  return Number(record.revision ?? 0);
}

export function assertExpectedRevision(current: MemoryRecord, expectedRevision: number | undefined): void {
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

export function assertScopeContext(scope: MemoryScope, workspace?: string, project?: string): void {
  if (scope === 'workspace' && !workspace) throw new Error('workspace is required for workspace-scoped memory');
  if (scope === 'project' && !project) throw new Error('project is required for project-scoped memory');
}

export function normalizedTags(tags: string[]): string[] {
  return [...new Set(tags.map((tag) => normalizeMemoryText(tag)).filter(Boolean))];
}

export function mergeEvidence(current: MemoryEvidence[], incoming: MemoryEvidence[]): MemoryEvidence[] {
  const merged = new Map(current.map((item) => [item.sourceKey, item]));
  for (const item of incoming) merged.set(item.sourceKey, item);
  return [...merged.values()].slice(-20);
}

export function sameMemory(
  record: MemoryRecord,
  input: { scope: MemoryScope; workspace?: string; project?: string; content: string },
): boolean {
  if (record.scope !== input.scope) return false;
  if (record.scope === 'workspace' && record.workspace !== input.workspace) return false;
  if (record.scope === 'project' && (record.project ?? record.workspace) !== input.project) return false;
  return normalizeMemoryText(record.content) === normalizeMemoryText(input.content);
}

export function inScope(record: MemoryRecord, workspace?: string, project?: string): boolean {
  if (record.scope === 'user') return true;
  if (record.scope === 'workspace') return Boolean(workspace && record.workspace === workspace);
  const projectKey = project ?? workspace;
  return Boolean(projectKey && (record.project ?? record.workspace) === projectKey);
}

export function memoryTokens(value: string): Set<string> {
  const tokens = new Set<string>();
  for (const token of value.match(/[a-z0-9_]{2,}/g) ?? []) tokens.add(token);
  for (const run of value.match(/\p{Script=Han}+/gu) ?? []) {
    if (run.length <= 4) tokens.add(run);
    for (let i = 0; i < run.length - 1; i += 1) tokens.add(run.slice(i, i + 2));
  }
  const Segmenter = Intl.Segmenter;
  if (Segmenter) {
    for (const part of new Segmenter('zh-CN', { granularity: 'word' }).segment(value)) {
      if (part.isWordLike && part.segment.length >= 2) tokens.add(part.segment);
    }
  }
  return tokens;
}

export function scoreMemory(record: MemoryRecord, query: string): number {
  const normalizedQuery = normalizeMemoryText(query);
  if (!normalizedQuery) return 0;
  const normalizedText = normalizeMemoryText(`${record.content} ${record.tags.join(' ')}`);
  let score = normalizedText.includes(normalizedQuery) ? 4 : 0;
  const textTokens = memoryTokens(normalizedText);
  for (const token of memoryTokens(normalizedQuery)) {
    if (textTokens.has(token)) score += token.length >= 4 ? 1.5 : 1;
  }
  return score;
}

export function memoryState(record: MemoryRecord): 'active' | 'disabled' | 'deleted' {
  if (record.deletedAt) return 'deleted';
  if (record.disabledAt) return 'disabled';
  return 'active';
}
