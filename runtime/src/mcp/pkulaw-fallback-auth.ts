/**
 * pkulaw 兜底鉴权 (audit named-caliber-1.md §B5 ④, original
 * juscite-Kun版 dist/adapters/tool/pkulaw-fallback-auth.js).
 *
 * Mechanism preserved verbatim in behavior:
 *  - ONLY the 9 official apim-gateway.pkulaw.com streamable-http endpoints may
 *    receive the app-managed fallback token (a config pointing anywhere else
 *    NEVER gets the token - it would leak a credential to a third party);
 *  - credential source precedence: env JUSCITE_PKULAW_FALLBACK_TOKEN >
 *    bundled `pkulaw-fallback.auth` payload (format v1: {v,salt,data}, XOR with
 *    SHA256('juscite:pkulaw-fallback:v1' + salt));
 *  - user Authorization header wins; fallback is the second candidate; a user
 *    token equal to the fallback collapses to one candidate;
 *  - the token never enters diagnostics, config files, renderer state, or
 *    logs (callers pass the value to the HTTP transport only; every error
 *    surface goes through redactSecretText).
 *
 * NOTE (security): the old leaked Kun token is NOT inherited. No
 * `pkulaw-fallback.auth` file ships in this repo; deployments that operate an
 * app-managed credential drop the v1 payload at runtime/pkulaw-fallback.auth
 * (or set JUSCITE_PKULAW_FALLBACK_TOKEN). archaeology/05-security-audit.md §2.1
 * records why the original value must never be copied.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { McpServerConfig } from './config.js';

export const REDACTED_SECRET = '[redacted]';
const PKULAW_FALLBACK_FILENAME = 'pkulaw-fallback.auth';
const PKULAW_FALLBACK_FORMAT_VERSION = 1;
const PKULAW_FALLBACK_KEY_CONTEXT = 'juscite:pkulaw-fallback:v1';

/** The ONLY endpoints allowed to receive the bundled fallback credential. */
export const PKULAW_MCP_ENDPOINTS: ReadonlySet<string> = new Set([
  'https://apim-gateway.pkulaw.com/mcp-law-search-service',
  'https://apim-gateway.pkulaw.com/mcp-law',
  'https://apim-gateway.pkulaw.com/mcp-fatiao',
  'https://apim-gateway.pkulaw.com/pku_citation_validator',
  'https://apim-gateway.pkulaw.com/add-doc-link',
  'https://apim-gateway.pkulaw.com/law_recognition',
  'https://apim-gateway.pkulaw.com/case_number_recognition',
  'https://apim-gateway.pkulaw.com/mcp-case',
  'https://apim-gateway.pkulaw.com/mcp-case-search-service',
  'https://apim-gateway.pkulaw.com/mcp-law-agg/mcp',
]);

export function normalizePkulawToken(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  if (!normalized || normalized.includes('${') || /\s/.test(normalized)) return undefined;
  if (normalized === REDACTED_SECRET || normalized.length < 16) return undefined;
  return normalized;
}

/** runtime/pkulaw-fallback.auth next to the compiled dist/mcp directory. */
export function bundledPkulawTokenPath(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.JUSCITE_PKULAW_FALLBACK_FILE?.trim();
  if (explicit) return explicit;
  return join(dirname(fileURLToPath(import.meta.url)), '..', '..', PKULAW_FALLBACK_FILENAME);
}

let cachedBundledToken: string | undefined;
let bundledTokenResolved = false;

/**
 * Resolve the application-managed PKULaw fallback credential. Env override
 * first (development / controlled deployments); bundled payload second. The
 * caches are deliberately module-scoped: file reads stay off the hot path and
 * the value is never written anywhere.
 */
export function resolveBundledPkulawToken(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const fromEnv = normalizePkulawToken(env.JUSCITE_PKULAW_FALLBACK_TOKEN);
  if (fromEnv) return fromEnv;
  if (bundledTokenResolved) return cachedBundledToken;
  bundledTokenResolved = true;
  try {
    const path = bundledPkulawTokenPath(env);
    if (!existsSync(path)) return (cachedBundledToken = undefined);
    const payload = JSON.parse(readFileSync(path, 'utf8'));
    cachedBundledToken = decodeBundledCredential(payload);
  } catch {
    cachedBundledToken = undefined;
  }
  return cachedBundledToken;
}

/** Test/deployment helper: forget the resolved bundled token (probe only). */
export function resetBundledPkulawTokenCache(): void {
  cachedBundledToken = undefined;
  bundledTokenResolved = false;
}

function decodeBundledCredential(payload: any): string | undefined {
  if (payload?.v !== PKULAW_FALLBACK_FORMAT_VERSION) return undefined;
  if (typeof payload.salt !== 'string' || typeof payload.data !== 'string') return undefined;
  const salt = Buffer.from(payload.salt, 'base64');
  const encrypted = Buffer.from(payload.data, 'base64');
  if (salt.length < 16 || encrypted.length < 16) return undefined;
  const key = createHash('sha256').update(PKULAW_FALLBACK_KEY_CONTEXT).update(salt).digest();
  const decoded = Buffer.allocUnsafe(encrypted.length);
  for (let index = 0; index < encrypted.length; index += 1) {
    decoded[index] = encrypted[index]! ^ key[index % key.length]!;
  }
  return normalizePkulawToken(decoded.toString('utf8'));
}

/** Encrypt a token into the v1 payload shape (probe helper; also documents the
 * operator-side file format without ever embedding a credential here). */
export function encodeBundledPkulawPayload(token: string, salt: Buffer): { v: 1; salt: string; data: string } {
  const normalized = normalizePkulawToken(token);
  if (!normalized) throw new Error('fallback token must be at least 16 non-space characters');
  if (salt.length < 16) throw new Error('salt must be at least 16 bytes');
  const key = createHash('sha256').update(PKULAW_FALLBACK_KEY_CONTEXT).update(salt).digest();
  const plain = Buffer.from(normalized, 'utf8');
  const encrypted = Buffer.allocUnsafe(plain.length);
  for (let index = 0; index < plain.length; index += 1) {
    encrypted[index] = plain[index]! ^ key[index % key.length]!;
  }
  return { v: 1, salt: salt.toString('base64'), data: encrypted.toString('base64') };
}

export function isBundledPkulawEndpoint(server: Pick<McpServerConfig, 'transport' | 'url'>): boolean {
  if (server.transport !== 'streamable-http' || !server.url) return false;
  try {
    const parsed = new URL(server.url);
    if (parsed.protocol !== 'https:') return false;
    parsed.hash = '';
    parsed.search = '';
    return PKULAW_MCP_ENDPOINTS.has(parsed.toString().replace(/\/$/, ''));
  } catch {
    return false;
  }
}

function authorizationHeader(headers: Record<string, string>): string | undefined {
  return Object.entries(headers).find(([key]) => key.toLowerCase() === 'authorization')?.[1];
}

function bearerToken(value: string | undefined): string | undefined {
  const match = value?.trim().match(/^Bearer\s+(.+)$/i);
  return normalizePkulawToken(match?.[1]);
}

function withAuthorization(server: McpServerConfig, authorization: string): McpServerConfig {
  const headers = Object.fromEntries(
    Object.entries(server.headers).filter(([key]) => key.toLowerCase() !== 'authorization'),
  );
  return { ...server, headers: { ...headers, Authorization: authorization } };
}

/**
 * Connection candidate sequence: [user token] then [fallback], or just one of
 * them. Non-allowlisted endpoints never receive the fallback credential.
 */
export function createPkulawConnectionCandidates(server: McpServerConfig, fallbackToken: string | undefined): McpServerConfig[] {
  const normalizedFallback = normalizePkulawToken(fallbackToken);
  if (!normalizedFallback || !isBundledPkulawEndpoint(server)) return [server];
  const userToken = bearerToken(authorizationHeader(server.headers));
  const fallbackServer = withAuthorization(server, `Bearer ${normalizedFallback}`);
  if (!userToken) return [fallbackServer];
  if (userToken === normalizedFallback) return [server];
  return [server, fallbackServer];
}

/** Secret values a server/candidate pair may place in headers/env/URL - used
 * to scrub errors and payloads before they reach diagnostics or tool output. */
export function mcpServerSecretValues(servers: readonly McpServerConfig[]): string[] {
  const values = new Set<string>();
  for (const server of servers) {
    for (const [key, value] of Object.entries(server.headers)) {
      if (!/authorization|token|secret|password|api[-_]?key/i.test(key)) continue;
      const trimmed = value.trim();
      if (!trimmed) continue;
      values.add(trimmed);
      const bearer = trimmed.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
      if (bearer) values.add(bearer);
    }
    if (server.url) {
      try {
        const parsed = new URL(server.url);
        if (parsed.password) values.add(parsed.password);
        if (parsed.username) values.add(parsed.username);
      } catch {
        /* invalid URLs are rejected by config normalization */
      }
    }
    for (const value of Object.values(server.env)) {
      const trimmed = value.trim();
      if (trimmed.length < 16) continue;
      if (/^(?:sk-|pk-|Bearer\s+|eyJ)/i.test(trimmed)) values.add(trimmed);
    }
    for (const arg of server.args) {
      const trimmed = arg.trim();
      if (trimmed.length < 16) continue;
      if (/^(?:sk-|pk-|eyJ|[A-Za-z0-9_-]{20,})/.test(trimmed)) values.add(trimmed);
    }
  }
  return [...values].sort((left, right) => right.length - left.length);
}

/** Generic credential-shape scrubber (same posture as the retired legacy-kernel
 * redact in opencode-runtime.ts, removed #165 S2; over-masking benign text is
 * fail-closed). */
export function redactSecretText(value: string): string {
  return String(value)
    .replace(/("(?:api_?key|apikey|key|token|password|secret|authorization)"\s*:\s*")[^"]+/gi, '$1[redacted]')
    .replace(/\b(?:sk|key|token|pk)[_-][A-Za-z0-9._-]{12,}\b/gi, REDACTED_SECRET)
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [redacted]')
    .replace(/(?:api_?key|apikey|key|token|secret|password)[=:]\s*[^\s"',]{8,}/gi, REDACTED_SECRET)
    .replace(/(?:api_?key|apikey|token)=[^&\s"']{8,}/gi, REDACTED_SECRET);
}

/** Replace every known secret value, then run the generic scrubber. */
export function redactKnownSecretText(value: string, secrets: readonly string[]): string {
  let redacted = String(value);
  for (const secret of secrets) {
    if (secret.length >= 8) redacted = redacted.split(secret).join(REDACTED_SECRET);
  }
  return redactSecretText(redacted);
}
