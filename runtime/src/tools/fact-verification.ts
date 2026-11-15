/**
 * fact_verification_finalize - structured claim-by-claim evidence ledger.
 *
 * Semantics ported from the original juscite-Kun版
 * dist/adapters/tool/builtin-fact-verification-tool.js +
 * dist/loop/fact-verification.js validateFactVerificationLedger (read
 * 2026-11-15 for .tmp-bughunt/audit/named-caliber-1.md §B1 per-tool table):
 *
 *   input  {claims:[{statement, verdict:verified|contradicted|mixed|unverified,
 *                    rationale, evidence:[{title,url,support?}]}],
 *           unresolved?: string[]}
 *   output {verificationPassed:true, claimCount, sourceCount, sourceUrls,
 *           claims, unresolved}
 *
 * Validation failures are NAMED isError payloads with
 * {verificationPassed:false,error} - never a silent pass (the original's
 * "校验失败必须 isError" contract). Structure is checked strictly: a
 * non-object claim is rejected by index instead of being silently dropped.
 */
import { ToolResultIsError } from './tool-result.js';

const VERDICTS = new Set(['verified', 'contradicted', 'mixed', 'unverified']);

export interface FactVerificationClaim {
  statement: string;
  verdict: 'verified' | 'contradicted' | 'mixed' | 'unverified';
  rationale: string;
  evidence: Array<{ title: string; url: string; support?: string }>;
}

export interface FactVerificationValidated {
  ok: true;
  claims: FactVerificationClaim[];
  sourceUrls: string[];
  unresolved: string[];
}

export interface FactVerificationInvalid {
  ok: false;
  error: string;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Normalize an http(s) URL exactly like the original (hash dropped, trailing
 * slash trimmed); anything else is invalid evidence. */
export function normalizeHttpUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    url.hash = '';
    if (url.pathname !== '/') url.pathname = url.pathname.replace(/\/+$/, '');
    return url.href;
  } catch {
    return '';
  }
}

export function validateFactVerificationLedger(args: unknown): FactVerificationValidated | FactVerificationInvalid {
  const input = record(args);
  if (!Array.isArray(input.claims)) return { ok: false, error: 'claims 必须是数组。' };
  const claims: FactVerificationClaim[] = [];
  const sourceUrls = new Set<string>();
  for (let index = 0; index < input.claims.length; index += 1) {
    const raw = input.claims[index];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, error: `第 ${index + 1} 项不是有效的 claim 对象。` };
    }
    const claim = raw as Record<string, unknown>;
    const statement = typeof claim.statement === 'string' ? claim.statement.trim() : '';
    const verdict = typeof claim.verdict === 'string' ? claim.verdict.trim().toLowerCase() : '';
    const rationale = typeof claim.rationale === 'string' ? claim.rationale.trim() : '';
    if (claim.evidence !== undefined && !Array.isArray(claim.evidence)) {
      return { ok: false, error: `第 ${index + 1} 项 evidence 必须是数组。` };
    }
    const evidence = Array.isArray(claim.evidence) ? claim.evidence : [];
    if (statement.length < 4) return { ok: false, error: `第 ${index + 1} 项缺少明确的待核实陈述。` };
    if (!VERDICTS.has(verdict)) return { ok: false, error: `第 ${index + 1} 项 verdict 无效。` };
    if (rationale.length < 10) return { ok: false, error: `第 ${index + 1} 项缺少核验理由。` };
    if (verdict !== 'unverified' && evidence.length === 0) {
      return { ok: false, error: `第 ${index + 1} 项作出 ${verdict} 结论但没有来源证据。` };
    }
    const normalizedEvidence: Array<{ title: string; url: string; support?: string }> = [];
    for (const rawEvidence of evidence) {
      const entry = record(rawEvidence);
      const url = normalizeHttpUrl(entry.url);
      const title = typeof entry.title === 'string' ? entry.title.trim() : '';
      if (!url || !title) return { ok: false, error: `第 ${index + 1} 项含有缺少标题或有效 URL 的证据。` };
      normalizedEvidence.push({
        title,
        url,
        ...(typeof entry.support === 'string' && entry.support.trim() ? { support: entry.support.trim() } : {}),
      });
      sourceUrls.add(url);
    }
    claims.push({
      statement,
      verdict: verdict as FactVerificationClaim['verdict'],
      rationale,
      evidence: normalizedEvidence,
    });
  }
  let unresolved: string[] = [];
  if (input.unresolved !== undefined) {
    if (!Array.isArray(input.unresolved) || input.unresolved.some((item) => typeof item !== 'string')) {
      return { ok: false, error: 'unresolved 必须是字符串数组。' };
    }
    unresolved = input.unresolved.map((item) => String(item));
  }
  if (claims.length === 0) return { ok: false, error: '事实核验账本至少需要 1 项。' };
  return { ok: true, claims, sourceUrls: [...sourceUrls], unresolved };
}

/** MCP executor: output on success, ToolResultIsError on validation failure. */
export function factVerificationFinalize(args: unknown): Record<string, unknown> | ToolResultIsError {
  const validated = validateFactVerificationLedger(args);
  if (!validated.ok) {
    return new ToolResultIsError({ verificationPassed: false, error: validated.error });
  }
  return {
    verificationPassed: true,
    claimCount: validated.claims.length,
    sourceCount: validated.sourceUrls.length,
    sourceUrls: validated.sourceUrls,
    claims: validated.claims,
    unresolved: validated.unresolved,
  };
}
