import { readFileSync } from 'node:fs';
import type { McpServerConfig } from './config.js';
import { mcpServerSecretValues, redactKnownSecretText } from './pkulaw-fallback-auth.js';
import { mcpOutboundDomain, type ProviderState } from './provider-types.js';

export const IMA_SERVER = 'ima-knowledge-base';
type NativeBinding = { generation: string; command: string; args: string[]; marker: string };

const nativeIma = (() => {
  const binding = process.env.JUSCITE_IMA_BINDING;
  const cookie = process.env.JUSCITE_SECRET_IMA_COOKIE;
  const bkn = process.env.JUSCITE_SECRET_IMA_BKN;
  for (const key of Object.keys(process.env)) {
    if (/^JUSCITE_(SECRET_IMA_|IMA_BINDING$)/i.test(key)) delete process.env[key];
  }
  if (!binding || !cookie || !bkn) return;
  try { return { ...(JSON.parse(binding) as NativeBinding), cookie, bkn }; } catch { return undefined; }
})();

export function authorizedIma(server: McpServerConfig) {
  const session = nativeIma;
  if (
    !session || !session.generation || server.transport !== 'stdio' || !server.enabled ||
    server.trustScope !== 'user' || server.command !== session.command ||
    JSON.stringify(server.args) !== JSON.stringify(session.args) ||
    Object.keys(server.env).length !== 2 ||
    server.env.IMA_COOKIE !== '${JUSCITE_SECRET_IMA_COOKIE}' ||
    server.env.IMA_BKN !== '${JUSCITE_SECRET_IMA_BKN}'
  ) return;
  try { if (readFileSync(session.marker, 'utf8') === session.generation) return session; } catch { return undefined; }
}

function collectSecrets(servers: readonly McpServerConfig[], extraSecrets?: readonly string[]): string[] {
  const secrets = mcpServerSecretValues(servers);
  if (nativeIma && servers.some((s) => s.command === nativeIma.command)) secrets.push(nativeIma.cookie, nativeIma.bkn);
  if (extraSecrets) {
    for (const value of extraSecrets) {
      const trimmed = value.trim();
      if (trimmed.length >= 8) secrets.push(trimmed);
    }
  }
  return secrets;
}

export function redactMcpErrorMessage(
  error: unknown,
  servers: readonly McpServerConfig[],
  extraSecrets?: readonly string[],
): string {
  return redactKnownSecretText(error instanceof Error ? error.message : String(error), collectSecrets(servers, extraSecrets));
}

export function redactedMcpError(
  error: unknown,
  servers: readonly McpServerConfig[],
  extraSecrets?: readonly string[],
): Error {
  const safe = new Error(redactMcpErrorMessage(error, servers, extraSecrets));
  safe.name = error instanceof Error ? error.name : 'Error';
  return safe;
}

export function redactMcpPayload(
  value: unknown,
  servers: readonly McpServerConfig[],
  extraSecrets?: readonly string[],
): unknown {
  const secrets = collectSecrets(servers, extraSecrets);
  const visit = (input: unknown): unknown => {
    if (typeof input === 'string') return redactKnownSecretText(input, secrets);
    if (Array.isArray(input)) return input.map(visit);
    if (!input || typeof input !== 'object') return input;
    return Object.fromEntries(
      Object.entries(input as Record<string, unknown>).map(([key, child]) => [
        key,
        /authorization|token|secret|password|api[-_]?key/i.test(key) ? '[redacted]' : visit(child),
      ]),
    );
  };
  return visit(value);
}

export function gateOutbound(s: ProviderState, serverId: string, transport: string): void {
  if (s.config.servers[serverId]?.enabled === false) throw new Error('mcp_server_disabled');
  if (serverId === IMA_SERVER) {
    const source = s.config.servers[serverId];
    if (!source || !authorizedIma(source)) throw Error('ima_not_authorized');
  }
  s.assertOutbound?.(mcpOutboundDomain(serverId, transport));
}
