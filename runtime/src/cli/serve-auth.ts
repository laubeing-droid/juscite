/**
 * Live credential verification, HTTP request authorization, and compaction hooks for serve-entry.
 */
import type { IncomingMessage } from 'node:http';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import type { EventBus } from '../server/events.js';
import type { Store } from '../store/db.js';
import type { TurnItem } from '../contract/types.js';
import type { DshPluginHost } from '../host/dsh/host.js';
import type { PiDelegate } from '../delegate/pi-delegate.js';
import { requestCredentials, type RequestCredentials } from '../server/request-context.js';
import { teamMemberCaseRoute } from '../server/http-server.js';
import { compactThread, estimateItems } from '../server/thread-ops.js';

const STEP_UP_POST_PATHS = new Set([
  '/v1/dsh/plugin-api/api/juscite-calc/history-clear',
  '/v1/dsh/plugin-api/api/juscite-cases/cases/delete',
  '/v1/dsh/plugin-api/api/juscite-docs/documents/purge',
  '/v1/dsh/plugin-api/api/juscite-docs/documents/ai-turns/clear',
  '/v1/dsh/plugin-api/api/juscite-schedule-links/calendars/connect',
  '/v1/dsh/plugin-api/api/juscite-schedule-links/calendars/select',
  '/v1/dsh/plugin-api/api/juscite-schedule-links/calendars/disconnect',
  '/v1/dsh/plugin-api/api/juscite-schedule-links/calendars/sync',
]);

export function createCompactionHooks(store: Store, bus: EventBus, getPiDelegate: () => PiDelegate | undefined) {
  const pendingCompactions = new Map<string, { keepRecent: number; mode: string }>();
  const compactionBusy = new Set<string>();
  const threshold = Number(process.env.JUSCITE_COMPACT_AUTO_TOKENS) || 140_000;
  const hooks = {
    schedule: (threadId: string, intent: { keepRecent: number; mode: string }): void => { pendingCompactions.set(threadId, intent); },
    summarizer: (head: TurnItem[], signal?: AbortSignal) => getPiDelegate()!.summarizeItems(head, signal),
    pendingIntent: (threadId: string): boolean => pendingCompactions.has(threadId) || compactionBusy.has(threadId),
    runPending: async (threadId: string): Promise<boolean> => {
      if (compactionBusy.has(threadId)) return false;
      const scheduled = pendingCompactions.get(threadId);
      if (!scheduled && !hooks.overBudget(threadId)) return false;
      if (scheduled) pendingCompactions.delete(threadId);
      compactionBusy.add(threadId);
      try {
        const pi = getPiDelegate();
        await compactThread(store, bus, threadId, {
          reason: scheduled ? `scheduled compaction (mode=${scheduled.mode}, keepRecent=${scheduled.keepRecent})` : 'automatic context budget exceeded',
          keepRecent: scheduled?.keepRecent,
          summarizer: pi ? pi.summarizeItems.bind(pi) : undefined,
        });
        return true;
      } finally { compactionBusy.delete(threadId); }
    },
    overBudget: (threadId: string): boolean => {
      const items: TurnItem[] = [];
      for (const t of store.listTurnsOfThread(threadId).filter((r) => r.status !== 'queued')) items.push(...store.listItemsOfTurn(t.id));
      let latest: TurnItem | undefined;
      for (const item of items) if (item.kind === 'compaction') latest = item;
      const covered = new Set<string>(latest ? (((latest as unknown as Record<string, unknown>).sourceItemIds as string[] | undefined) ?? []) : []);
      return estimateItems(items.filter((i) => !covered.has(i.id) && i.kind !== 'error' && (i.kind !== 'compaction' || i === latest))) > threshold;
    },
  };
  return hooks;
}

export function createCredentialVerifiers(dataDir: string, dshHostRef: { current?: DshPluginHost }) {
  const verifyLiveCredentials = async (
    creds: RequestCredentials,
  ): Promise<{ ok: true; principalId?: string } | { ok: false; error: string }> => {
    const route = dshHostRef.current?.connectionFetchResolve('/api/juscite-workspace/access/authorize');
    if (!route) {
      try { lstatSync(join(dataDir, 'access-protection', 'account.json')); return { ok: false, error: 'access_protection_unavailable' }; }
      catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? { ok: true } : { ok: false, error: 'access_protection_unavailable' }; }
    }
    const response = await route.fetch(new Request('http://127.0.0.1/api/juscite-workspace/access/authorize', { headers: { cookie: creds.cookie || '' } }));
    if (!(response instanceof Response)) return { ok: false, error: 'access_protection_unavailable' };
    if (!response.ok) return { ok: false, error: 'principal_revoked_or_unauthorized' };
    const state = await response.json() as { ok?: boolean; enabled?: boolean; authenticated?: boolean; principalId?: string };
    if (state.ok !== true) return { ok: false, error: 'principal_revoked_or_unauthorized' };
    if (state.enabled !== true) return { ok: true };
    const principalId = typeof state.principalId === 'string' && state.principalId.trim() ? state.principalId.trim() : undefined;
    if (state.authenticated !== true || !principalId) return { ok: false, error: 'principal_revoked_or_unauthorized' };
    if (creds.principalId && creds.principalId !== principalId) return { ok: false, error: 'principal_identity_mismatch' };
    return { ok: true, principalId };
  };

  const assertLiveIdentity = async (): Promise<string | undefined> => {
    const creds = requestCredentials.getStore();
    if (!creds || (!creds.identityRequired && !creds.principalId)) return undefined;
    const verdict = await verifyLiveCredentials(creds);
    if (!verdict.ok) throw new Error(`principal_unauthorized: ${verdict.error}`);
    return verdict.principalId;
  };

  return { verifyLiveCredentials, assertLiveIdentity };
}

function isTeamRouteAllowed(state: { localOwner?: boolean; teamRole?: string }, method: string | undefined, path: string): boolean {
  if (state.localOwner !== false) return true;
  if (state.teamRole === 'admin' && method === 'GET' && path === '/v1/runtime/models') return true;
  if (method === 'POST' && /^\/v1\/runtime\/mcp\/oauth\/(start|callback|cancel)$/.test(path)) return true;
  if (teamMemberCaseRoute(method, path)) return true;
  if (/^\/v1\/dsh\/plugin-api\/api\/juscite-workspace\/connectors\/(list|detail|audit|register|authorize|cancel|callback|remove|call|approve|reject)$/.test(path)) return true;
  return path.startsWith('/v1/dsh/plugin-api/api/juscite-workspace/team/');
}

export function createRequestAuthorizer(dataDir: string, dshHost: DshPluginHost) {
  return async (
    request: IncomingMessage,
    bindIdentity?: (identity: { principalId?: string; identityRequired: boolean }) => void,
  ): Promise<Response | undefined> => {
    const path = new URL(request.url || '/', 'http://127.0.0.1').pathname;
    if (path.startsWith('/v1/') && request.headers['x-api-key'] !== undefined) {
      return Response.json({ ok: false, code: 'team_key_scope' }, { status: 403 });
    }
    if (!path.startsWith('/v1/') || path.startsWith('/v1/dsh/plugin-api/api/juscite-workspace/access/') || path === '/v1/dsh/client-bundles') return;
    const unavailable = () => Response.json({ ok: false, code: 'access_protection_unavailable', message: '访问保护尚未就绪，请稍后重试。' }, { status: 503 });
    const route = dshHost.connectionFetchResolve('/api/juscite-workspace/access/authorize');
    if (!route) {
      try { lstatSync(join(dataDir, 'access-protection', 'account.json')); return unavailable(); }
      catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : unavailable(); }
    }
    const headers: Record<string, string> = {
      cookie: request.headers.cookie || '',
      ...(request.method === 'POST' && STEP_UP_POST_PATHS.has(path) ? { 'x-juscite-step-up': '1' } : {}),
    };
    const response = await route.fetch(new Request('http://127.0.0.1/api/juscite-workspace/access/authorize', { headers }));
    if (!(response instanceof Response)) return unavailable();
    if (!response.ok) return response;
    const state = await response.json() as { ok?: boolean; enabled?: boolean; authenticated?: boolean; principalId?: string; localOwner?: boolean; teamRole?: string };
    if (!isTeamRouteAllowed(state, request.method, path)) return Response.json({ ok: false, code: 'team_resource_not_available' }, { status: 403 });
    if (state.ok !== true) return unavailable();
    const principalId = typeof state.principalId === 'string' && state.principalId.trim() ? state.principalId.trim() : undefined;
    bindIdentity?.({ ...(principalId ? { principalId } : {}), identityRequired: state.enabled === true });
    return undefined;
  };
}
