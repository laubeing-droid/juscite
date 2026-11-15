/**
 * request_office_fallback eligibility registry (B3-3 文书四工具).
 *
 * Semantics ported from the original juscite-Kun版
 * dist/adapters/tool/office-fallback-policy.js (read 2026-11-15 for
 * .tmp-bughunt/audit/named-caliber-1.md §B1 per-tool table):
 *  - only document_skill_execute may MARK a turn eligible, and only after the
 *    worker returned the trusted structural-limitation marker
 *    (JUSCITE_DOCUMENT_UNSUPPORTED) with real structural evidence
 *    (tracked changes / macros / run-spanning replacements / unresolved keys /
 *    legacy format conversion). Environment, dependency, argument, file-type
 *    and ordinary formatting errors never mark eligibility.
 *  - request_office_fallback CONSUMES the per-(thread,turn) eligibility and
 *    GRANTS Office fallback for that turn only (scope:'turn', 1h TTL mirroring
 *    the original OFFICE_FALLBACK_TTL_MS).
 *  - shouldAdvertise(context) in the original translates to the MCP face:
 *    tools/list advertises request_office_fallback only while an eligibility
 *    exists (see tools/mcp-server.ts officeFallbackStatus()).
 *
 * State is in-memory by design (the original kept process-local Maps; a
 * fallback grant must never survive a runtime restart or outlive its turn).
 */
export const OFFICE_FALLBACK_TTL_MS = 60 * 60 * 1000;

export interface OfficeFallbackEvidence {
  reason: string;
  operation: string;
  createdAt: number;
}

interface EligibilityEntry extends OfficeFallbackEvidence {}

function key(threadId: string, turnId: string): string {
  return `${threadId}:${turnId}`;
}

/**
 * Original hasStructuralOfficeFallbackEvidence: a detail object only counts
 * when it carries a structural fact, never a generic error string.
 */
export function hasStructuralOfficeFallbackEvidence(detail: unknown): boolean {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return false;
  const record = detail as Record<string, unknown>;
  if (record.tracked_changes === true || record.macros === true) return true;
  if (typeof record.spanning_paragraphs === 'number' && record.spanning_paragraphs > 0) return true;
  if (Array.isArray(record.keys) && record.keys.length > 0) return true;
  if (
    typeof record.legacy_format === 'string' &&
    (record.legacy_format === '.doc' || record.legacy_format === '.xls' || record.legacy_format === '.ppt') &&
    record.local_conversion_attempted === true
  ) {
    return true;
  }
  return false;
}

export class OfficeFallbackRegistry {
  private eligibility = new Map<string, EligibilityEntry>();
  private grants = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  private prune(): void {
    const current = this.now();
    for (const [entryKey, evidence] of this.eligibility) {
      if (current - evidence.createdAt > OFFICE_FALLBACK_TTL_MS) this.eligibility.delete(entryKey);
    }
    for (const [entryKey, grantedAt] of this.grants) {
      if (current - grantedAt > OFFICE_FALLBACK_TTL_MS) this.grants.delete(entryKey);
    }
  }

  /** document_skill_execute recorded a genuine structural limitation. */
  mark(threadId: string, turnId: string, evidence: { reason: string; operation: string }): void {
    this.prune();
    this.eligibility.set(key(threadId, turnId), { ...evidence, createdAt: this.now() });
  }

  /** tools/list advertisement gate: any live eligibility at all. */
  hasAnyEligible(): boolean {
    this.prune();
    return this.eligibility.size > 0;
  }

  isEligible(threadId: string, turnId: string): boolean {
    this.prune();
    return this.eligibility.has(key(threadId, turnId));
  }

  /** Consume-once: request_office_fallback turns eligibility into a grant. */
  consume(threadId: string, turnId: string): { reason: string; operation: string } | undefined {
    this.prune();
    const entryKey = key(threadId, turnId);
    const evidence = this.eligibility.get(entryKey);
    if (!evidence) return undefined;
    this.eligibility.delete(entryKey);
    return { reason: evidence.reason, operation: evidence.operation };
  }

  grant(threadId: string, turnId: string): void {
    this.prune();
    this.grants.set(key(threadId, turnId), this.now());
  }

  isGranted(threadId: string, turnId: string): boolean {
    this.prune();
    return this.grants.has(key(threadId, turnId));
  }

  clear(threadId: string, turnId: string): void {
    this.eligibility.delete(key(threadId, turnId));
    this.grants.delete(key(threadId, turnId));
  }
}
