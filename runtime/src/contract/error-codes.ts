/**
 * Single Source of Truth (SSOT) for runtime contract error codes, HTTP status mapping, and RuntimeApiError.
 */

/** Stable error codes exposed by the runtime contract. */
export const ERROR_CODES = [
  'invalid_request',
  'validation_error',
  'local_fallback_disabled',
  'unauthorized',
  'forbidden',
  'not_found',
  'conflict',
  'rate_limited',
  'turn_in_progress',
  'turn_request_conflict',
  'turn_request_incomplete',
  'turn_admission_failed',
  'turn_not_running',
  'approval_not_pending',
  'capability_unavailable',
  'provider_unavailable',
  'policy_blocked',
  'model_modality_unsupported',
  'attachment_validation_failed',
  'internal_error',
  'not_implemented',
  'aborted',
  'data_owner_mismatch',
  'memory_plugin_unavailable',
  'memory_revision_conflict',
  'confirmation_required',
  'automatic_capture_disabled',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export class RuntimeApiError extends Error {
  code: ErrorCode;
  status: number;
  details?: unknown;
  constructor(code: ErrorCode, message: string, status = 400, details?: unknown) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export const STATUS_OF_CODE: Record<ErrorCode, number> = {
  invalid_request: 400,
  validation_error: 400,
  local_fallback_disabled: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  turn_in_progress: 409,
  turn_request_conflict: 409,
  turn_request_incomplete: 409,
  turn_admission_failed: 500,
  turn_not_running: 409,
  approval_not_pending: 409,
  capability_unavailable: 503,
  provider_unavailable: 503,
  policy_blocked: 403,
  model_modality_unsupported: 400,
  attachment_validation_failed: 400,
  internal_error: 500,
  not_implemented: 501,
  aborted: 499,
  data_owner_mismatch: 409,
  memory_plugin_unavailable: 503,
  memory_revision_conflict: 409,
  confirmation_required: 400,
  automatic_capture_disabled: 400,
};
