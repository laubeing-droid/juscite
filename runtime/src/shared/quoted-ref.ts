/**
 * #101 会话引用批注 - the shared quote contract (gui-plan.ts family face:
 * renderer owns the authoring surface, the runtime validates at the turn
 * door and persists on the user_message item).
 *
 * Consumers in this runtime:
 *  - delegate/turn-manager.ts: validates the renderer-advertised quoted refs
 *    riding StartTurnRequest.quoted before the user_message item persists
 *    them (invalid = named 400, never a silently ignored field - FIX-20 line);
 *  - delegate/pi-delegate.ts (#165 S2 起唯一执行核；旧 opencode/codex 委托同纪律
 *    已随旧核退役): injects the quote blocks into the model-facing prompt at
 *    assembly (the same injection discipline as plan/skills/memory/attachments
 *    - zero new channel, the prompt text is the only model surface).
 */

/** Per-entry cap for the quoted fragment text (chars). Authored in the shell
 * picker; the door rejects overlong entries fail-closed (named 400) instead
 * of silently truncating evidence. */
export const MAX_QUOTED_TEXT_CHARS = 4000;
/** Per-entry cap for the user annotation. */
export const MAX_QUOTED_COMMENT_CHARS = 1000;
/** Entries per turn (zcode conversation_quote semantics: a handful of
 * fragments per message, not a document dump). */
export const MAX_QUOTED_REFS = 10;

/** One quoted fragment + its user annotation, riding
 * StartTurnRequest.quoted (original-face schema pinned by ticket #101:
 * quoted: [{sourceThread, sourceSeq, text, comment}]). */
export interface QuotedRef {
  /** Source thread id (same-session quotes point at the current thread). */
  sourceThread: string;
  /** 1-based position of the quoted message among the source thread's
   * user/assistant messages (shell-computed; the 溯源 face reads it back). */
  sourceSeq: number;
  /** The quoted fragment text. */
  text: string;
  /** The user's inline annotation (批注). */
  comment?: string;
}

/**
 * Validate the wire quoted refs. Returns the normalized refs or the list of
 * issues (caller maps them to a 400 validation_error).
 */
export function validateQuotedRefs(input: unknown): { ok: true; refs: QuotedRef[] } | { ok: false; issues: string[] } {
  if (input === undefined || input === null) return { ok: true, refs: [] };
  if (!Array.isArray(input)) return { ok: false, issues: ['quoted must be an array'] };
  if (input.length > MAX_QUOTED_REFS) {
    return { ok: false, issues: [`quoted accepts at most ${MAX_QUOTED_REFS} entries`] };
  }
  const issues: string[] = [];
  const refs: QuotedRef[] = [];
  for (let index = 0; index < input.length; index += 1) {
    const raw = input[index];
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      issues.push(`quoted[${index}] must be an object`);
      continue;
    }
    const entry = raw as Record<string, unknown>;
    const sourceThread = typeof entry.sourceThread === 'string' ? entry.sourceThread.trim() : '';
    if (!sourceThread) issues.push(`quoted[${index}].sourceThread is required`);
    const sourceSeq = entry.sourceSeq;
    if (typeof sourceSeq !== 'number' || !Number.isInteger(sourceSeq) || sourceSeq < 1) {
      issues.push(`quoted[${index}].sourceSeq must be a positive integer`);
    }
    const text = typeof entry.text === 'string' ? entry.text.trim() : '';
    if (!text) issues.push(`quoted[${index}].text is required`);
    else if (text.length > MAX_QUOTED_TEXT_CHARS) {
      issues.push(`quoted[${index}].text exceeds ${MAX_QUOTED_TEXT_CHARS} chars`);
    }
    const rawComment = typeof entry.comment === 'string' ? entry.comment.trim() : '';
    if (rawComment.length > MAX_QUOTED_COMMENT_CHARS) {
      issues.push(`quoted[${index}].comment exceeds ${MAX_QUOTED_COMMENT_CHARS} chars`);
    }
    if (issues.some((issue) => issue.startsWith(`quoted[${index}]`))) continue;
    refs.push({
      sourceThread,
      sourceSeq: sourceSeq as number,
      text,
      ...(rawComment ? { comment: rawComment } : {}),
    });
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, refs };
}
