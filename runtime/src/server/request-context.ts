import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Ephemeral inbound authorization; never persisted with a turn or business record.
 *
 * P14-W61 (A1035): extends cookie-only context with verified `principalId` and
 * `identityRequired` metadata. Only verified authorization callbacks should
 * supply `principalId`; model-supplied arguments (e.g. args.userId) are never
 * trusted or copied into this store. Single-account mode operates with cookie
 * only and no principalId.
 */
export type RequestCredentials = Readonly<{
  cookie: string;
  principalId?: string;
  /** True when access protection is enabled (identity-enforced mode). */
  identityRequired?: boolean;
}>;

export const requestCredentials = new AsyncLocalStorage<RequestCredentials>();

/** Read the verified actor principalId from ALS; never falls back to a service account or model args. */
export function currentRequestPrincipal(): string | undefined {
  const principal = requestCredentials.getStore()?.principalId;
  return typeof principal === 'string' && principal.trim() ? principal.trim() : undefined;
}

/** True when the current request runs under enforced identity mode (access protection enabled). */
export function isRequestIdentityRequired(): boolean {
  return requestCredentials.getStore()?.identityRequired === true;
}

/** Normalize a non-empty principal identifier or return undefined. */
export function normalizePrincipalId(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
