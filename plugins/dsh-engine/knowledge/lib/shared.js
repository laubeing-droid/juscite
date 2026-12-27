/**
 * Single source of truth for shared constants and pure helpers across
 * the knowledge + memory domain (isomorphic: no node:* imports so both
 * host modules and bundled browser UI can import directly).
 */

export const MEMORY_SCOPES = Object.freeze(['user', 'workspace', 'project']);
export const MEMORY_CATEGORIES = Object.freeze([
  'profile', 'preference', 'workflow', 'project', 'interest', 'matter', 'other',
]);
export const PERSONAL_PREFERENCE_CATEGORIES = Object.freeze(['profile', 'preference', 'workflow']);
export const AUTOMATIC_MEMORY_CATEGORIES = Object.freeze(['profile', 'preference', 'workflow', 'project']);
export const MEMORY_RECALL_POLICIES = Object.freeze(['always', 'relevant']);
export const MEMORY_CAPTURE_SOURCES = Object.freeze(['automatic', 'explicit', 'confirmed', 'manual', 'legacy']);
export const MANUAL_CAPTURE_SOURCES = Object.freeze(['manual', 'explicit', 'confirmed']);
export const MEMORY_STATES = Object.freeze(['active', 'disabled', 'deleted']);
export const MEMORY_ORIGINS = Object.freeze(['manual', 'agent', 'learning-iteration', 'legacy']);
export const MEMORY_HOME_KINDS = Object.freeze(['personal', 'case', 'approved-experience', 'legacy-unassigned']);
export const MEMORY_TOOL_NAMES = Object.freeze([
  'memory_search', 'memory_create', 'memory_update', 'memory_delete',
]);

export const DENSE_MODEL_ID = 'aapot/bge-m3-onnx@76a603396f5eb9f03ed51bbab8f4893fcea7b2fe';
export const DENSE_DIMENSIONS = 1024;

export function namedError(code, message, status = 400, extra = undefined) {
  const err = new Error(message || code);
  err.code = code;
  if (typeof status === 'number') err.status = status;
  if (extra && typeof extra === 'object') Object.assign(err, extra);
  return err;
}

export function isHomeKind(value) {
  return MEMORY_HOME_KINDS.includes(value);
}

export function parseJsonSafe(text) {
  try {
    return JSON.parse(String(text));
  } catch {
    return null;
  }
}
