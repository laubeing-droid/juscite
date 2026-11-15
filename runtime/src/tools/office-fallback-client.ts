/**
 * Office fallback client (executor side) - request_office_fallback and the
 * eligibility mark document_skill_execute performs after a trusted structural
 * limitation. The runtime owns the per-(thread,turn) registry
 * (server/office-fallback.ts); this module only talks to its internal HTTP
 * face, so eligibility survives MCP-server restarts and is never local-only.
 */
import { runtimeFetch } from './runtime-face.js';

export async function markOfficeFallbackEligible(
  threadId: string,
  turnId: string,
  evidence: { reason: string; operation: string },
): Promise<boolean> {
  const res = await runtimeFetch('/v1/runtime/office-fallback/mark', {
    method: 'POST',
    body: { threadId, turnId, reason: evidence.reason, operation: evidence.operation },
  });
  return res.status === 200 && res.body?.marked === true;
}

export async function consumeOfficeFallback(
  threadId: string,
  turnId: string,
): Promise<{ reason: string; operation: string } | undefined> {
  const res = await runtimeFetch('/v1/runtime/office-fallback/consume', {
    method: 'POST',
    body: { threadId, turnId },
  });
  if (res.status !== 200 || res.body?.eligible !== true) return undefined;
  return { reason: String(res.body?.reason ?? ''), operation: String(res.body?.operation ?? '') };
}

/** tools/list advertisement gate (original shouldAdvertise(context)). */
export async function officeFallbackEligible(): Promise<boolean> {
  try {
    const res = await runtimeFetch('/v1/runtime/office-fallback/status', { timeoutMs: 2_000 });
    return res.status === 200 && res.body?.eligible === true;
  } catch {
    // runtime unreachable -> do not advertise (fail closed)
    return false;
  }
}

export interface OfficeFallbackOutcome {
  output: Record<string, unknown>;
  isError?: boolean;
}

/**
 * request_office_fallback executor. Eligibility is consumed exactly once; a
 * call without a genuine structural-limitation mark is a named isError
 * (original "Office fallback is not eligible for this turn."). A successful
 * grant is scoped to the current turn (scope:'turn') and lives in the runtime
 * registry, never in the model-created filesystem.
 */
export async function requestOfficeFallback(ctx: { threadId: string; turnId?: string }): Promise<OfficeFallbackOutcome> {
  if (!ctx.turnId) {
    return {
      output: {
        error: 'Office fallback is not eligible for this turn.',
        note: 'Use document_skill_execute and exhaust safe local Skill methods first. Environment, dependency, argument, file-type, and ordinary formatting errors never unlock Office MCP.',
      },
      isError: true,
    };
  }
  const evidence = await consumeOfficeFallback(ctx.threadId, ctx.turnId);
  if (!evidence) {
    return {
      output: {
        error: 'Office fallback is not eligible for this turn.',
        note: 'Use document_skill_execute and exhaust safe local Skill methods first. Environment, dependency, argument, file-type, and ordinary formatting errors never unlock Office MCP.',
      },
      isError: true,
    };
  }
  return {
    output: {
      granted: true,
      scope: 'turn',
      reason: evidence.reason,
      operation: evidence.operation,
      note: 'Office fallback is now authorized only for this turn as a last-resort fallback. Use the minimum necessary calls.',
    },
  };
}
