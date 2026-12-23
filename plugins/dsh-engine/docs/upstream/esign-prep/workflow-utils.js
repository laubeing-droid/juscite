/**
 * Esign workflowUtils.js adaptation (P14-W08 / A0221).
 *
 * Source repository: esign (20261206_克隆/esign)
 * Original file: apps/EsignServer/utils/workflowUtils.js (lines 1-48)
 * License: AGPL-3.0 (see ./LICENSE.txt and ./SOURCE.md — NOT relicensed as MIT).
 *
 * Adaptations (per P14-W08 / A0221):
 * - SendinOrder 只排邀请顺序，Strict 才排提交顺序；viewer/prefill 不计入阻塞。
 * - `findPendingPriorSigner` accepts an explicit `allowedActions` parameter (default `['Signed']`)
 *   so callers can supply business-configured actions (e.g. `['Signed', 'Approved']`).
 * - `isCompletionRelevant` excludes both `prefill` and `viewer` roles from blocking.
 */

export const COMPLETION_ACTIVITIES = ['Signed'];

// A placeholder participates in completion unless it is a prefill entry.
export function isParticipantBasic(placeholder) {
  return placeholder?.Role !== 'prefill';
}

// A placeholder participates in completion unless it is a prefill entry or a viewer.
export function isCompletionRelevant(placeholder) {
  if (!isParticipantBasic(placeholder)) return false;
  if (placeholder?.Role === 'viewer') return false;
  return true;
}

// Locate a placeholder index by signerObjId. Prefill and viewer placeholders are
// excluded so caller indices stay aligned with the signing participant list.
export function findPlaceholderIndex(placeholders, signerObjId) {
  if (!Array.isArray(placeholders) || !signerObjId) return -1;
  return placeholders.findIndex(
    p => (p?.signerObjId || p?.signerPtr?.objectId) === signerObjId && isCompletionRelevant(p)
  );
}

// Strict-order gating: returns the signerObjId of the prior placeholder
// still pending, or null when the strict-order requirement is satisfied.
// SendinOrder 只排邀请顺序，Strict 才排提交顺序；viewer/prefill 不计入阻塞。
export function findPendingPriorSigner(placeholders, idx, auditTrail, allowedActions = COMPLETION_ACTIVITIES) {
  if (!Array.isArray(placeholders) || idx <= 0) return null;
  const trail = Array.isArray(auditTrail) ? auditTrail : [];
  const allowed = Array.isArray(allowedActions) && allowedActions.length > 0 ? allowedActions : COMPLETION_ACTIVITIES;
  for (let i = 0; i < idx; i++) {
    const ph = placeholders[i];
    if (!isCompletionRelevant(ph)) continue;
    const signerObjId = ph?.signerObjId || ph?.signerPtr?.objectId;
    if (!signerObjId) continue;
    const acted = trail.some(
      a => a?.UserPtr?.objectId === signerObjId && allowed.includes(a?.Activity)
    );
    if (!acted) return signerObjId;
  }
  return null;
}
