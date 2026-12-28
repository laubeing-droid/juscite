/**
 * Team route allow-lists and public share/team HTTP delegates.
 */
import type { IncomingMessage } from 'node:http';
import { readBodyWithPolicy } from './router.js';
import type { RuntimeContext } from './http-types.js';

const memberCaseReads = new Set([
  '/evidence/page-text', '/evidence/annotations', '/evidence/lineage', '/page-vision/pages', '/page-vision/readiness', '/vision-readiness',
  '/volumes/supplement',
  '/intake/requests', '/intake/requests/get', '/intake/messages', '/intake/stats', '/intake/search', '/intake/agent/runs',
  '/interviews/forms', '/interviews/monitor',
  '/interviews/definitions', '/interviews/sessions/list', '/interviews/history', '/interviews/templates',
  '/interviews/kv/get', '/interviews/kv/keys', '/interviews/kv/defined',
  '/interviews/jobs/get', '/interviews/chat/list', '/interviews/debug/variables',
  '/cases', '/cases/get', '/cases/search', '/parties/list', '/workbench/cases', '/workbench/attention',
  '/dashboard-summary', '/notification-sources', '/evidence', '/evidence/search', '/conflicts', '/conflicts/item',
  '/conflicts/records', '/audit-events', '/walls/status', '/org/teams', '/org/members', '/access/preview',
]);

const memberCaseWrites = new Set([
  '/materials/catalog', '/materials/pages', '/materials/read-error', '/materials/layer', '/materials/excerpts',
  '/materials/split', '/materials/merge', '/materials/reclassify', '/materials/batch',
  '/evidence/page-text', '/evidence/annotations', '/evidence/artifacts', '/page-vision/start', '/page-vision/rescan', '/page-vision/cancel', '/evidence-gaps/preview', '/evidence-gaps/save',
  '/evidence-lists', '/volumes/supplement', '/party-certificates',
  '/evidence-workbench/items', '/evidence-workbench/status', '/evidence-workbench/batch-status', '/evidence-workbench/segments', '/evidence-workbench/split-confirm', '/evidence-workbench/merge', '/evidence-workbench/groups', '/evidence-workbench/batches', '/evidence-workbench/move', '/evidence-workbench/facts', '/evidence-workbench/links', '/evidence-workbench/cross-exam', '/evidence-workbench/units', '/evidence-workbench/hearing', '/evidence-workbench/suggest',
  '/intake/requests/create', '/intake/commands', '/intake/seen', '/intake/assign',
  '/interviews/set_language',
  '/interviews/sessions/start', '/interviews/answer', '/interviews/action', '/interviews/back', '/interviews/stop',
  '/interviews/sessions/download', '/interviews/file', '/interviews/source', '/interviews/migrate', '/interviews/suggest',
  '/interviews/accept', '/interviews/party', '/interviews/save',
  '/interviews/table/edit', '/interviews/table/delete', '/interviews/table/reorder', '/interviews/table/export',
  '/interviews/ml/groups', '/interviews/ml/samples', '/interviews/ml/confirm', '/interviews/ml/train',
  '/interviews/ml/predict', '/interviews/ml/export',
  '/interviews/forms/create', '/interviews/sessions', '/interviews/sessions/answer', '/interviews/participants',
  '/interviews/presence', '/interviews/chat', '/interviews/complete', '/interviews/stash', '/interviews/stash/consume',
  '/interviews/stash/extend', '/interviews/upload', '/interviews/download', '/interviews/request-control',
  '/interviews/kv/set', '/interviews/kv/delete', '/interviews/jobs/start',
  '/interviews/chat/post', '/interviews/tts',
  '/cases', '/cases/update', '/workbench/save', '/parties/add', '/parties/update', '/conflicts', '/conflicts/resolve',
  '/access/check', '/access/batch', '/access/grants', '/org/teams', '/org/members', '/org/case-grants',
  '/walls/set', '/walls/remove', '/walls/break-glass', '/walls/revoke', '/walls/scan', '/walls/decide', '/walls/declare',
]);

const memberDocReads = new Set([
  '/documents/get', '/approvals/flows', '/approvals/instances', '/approvals/instances/logs', '/approvals/rules', '/approvals/requests',
  '/governance/members', '/governance/log',
]);

const memberDocWrites = new Set([
  '/pdf-tools/inspect', '/pdf-tools/cert-crop', '/pdf-tools/merge-supplement',
  '/documents/update', '/approvals/flows', '/approvals/instances/create', '/approvals/instances/decide', '/approvals/rules',
  '/approvals/rules/evaluate', '/approvals/requests/create', '/governance/members/grant', '/governance/members/revoke',
]);

export function teamMemberCaseRoute(method: string | undefined, path: string): boolean {
  if (process.env.JUSCITE_TEAM_MODE !== '1') return false;
  if (method === 'POST' && path === '/v1/dsh/plugin-api/api/juscite-workspace/materials/jobs/certificate-ocr') return true;
  const docsPrefix = '/v1/dsh/plugin-api/api/juscite-docs';
  if (path.startsWith(docsPrefix)) {
    const route = path.slice(docsPrefix.length);
    return method === 'GET' ? memberDocReads.has(route) : method === 'POST' && memberDocWrites.has(route);
  }
  const prefix = '/v1/dsh/plugin-api/api/juscite-cases';
  if (!path.startsWith(prefix)) return false;
  const route = path.slice(prefix.length);
  return method === 'GET' ? memberCaseReads.has(route) : method === 'POST' && memberCaseWrites.has(route);
}

const SHARE_ROUTES = new Map([
  ['/share/material-link', 'GET'], ['/share/material-link/info', 'GET'],
  ['/share/material-link/files', 'POST'], ['/share/material-link/result-file', 'GET'],
  ['/share/guest', 'GET'], ['/share/guest/exchange', 'POST'], ['/share/guest/read', 'POST'],
  ['/share/guest/write', 'POST'], ['/share/guest/events', 'GET'],
  ['/oauth2/callback', 'GET'],
  ['/sso/authorize', 'GET'], ['/sso/callback', 'POST'],
  ['/otp/request', 'POST'], ['/otp/verify', 'POST'],
]);

type ShareResolver = (path: string) => { fetch: (request: Request) => unknown } | undefined;

const failShare = (status: number, code: string) => Response.json({ ok: false, code }, { status });

async function handleInterviewOrIntakeShare(
  resolveShare: ShareResolver,
  limits: Map<string, { at: number; count: number }>,
  request: IncomingMessage,
  url: URL,
  opts: { approval: boolean; intake: boolean; expected: string },
): Promise<Response> {
  if (url.search || (request.headers['sec-fetch-site'] === 'cross-site' && request.method === 'POST')) {
    return failShare(403, 'share_origin_denied');
  }
  const now = Date.now();
  const peer = request.socket.remoteAddress || 'unknown';
  for (const [key, value] of limits) if (value.at + 60000 <= now) limits.delete(key);
  const limit = limits.get(peer) || { at: now, count: 0 };
  if (++limit.count > 180 || limits.size > 10000) return failShare(429, 'share_rate_limit');
  limits.set(peer, limit);
  const target = opts.approval
    ? '/api/juscite-docs/public-approvals/' + (opts.expected === 'GET' ? 'view' : 'decide')
    : '/api/juscite-cases/interviews/' + (opts.intake ? 'sms/callback' : 'guest');
  const route = resolveShare(target);
  if (!route) return failShare(503, 'interview_unavailable');
  const allowedHeaders = opts.approval
    ? ['content-type', 'x-review-token']
    : opts.intake
      ? ['content-type', 'x-juscite-timestamp', 'x-juscite-signature', 'x-slack-signature', 'x-slack-request-timestamp', 'x-twilio-signature', 'authorization']
      : ['content-type', 'x-interview-token'];
  const headers = new Headers();
  for (const key of allowedHeaders) {
    const value = request.headers[key];
    if (typeof value === 'string') headers.set(key, value);
  }
  const bytes = opts.expected === 'POST'
    ? await readBodyWithPolicy(request, { maxBytes: opts.approval ? 16384 : 1048576, idleTimeoutMs: 15000, allowTransferEncoding: false })
    : undefined;
  const response = await route.fetch(new Request('http://127.0.0.1' + url.pathname, {
    method: opts.expected,
    headers,
    body: bytes ? new Uint8Array(bytes) : undefined,
  }));
  return response instanceof Response ? response : failShare(503, 'interview_unavailable');
}

async function handlePublicShare(
  resolveShare: ShareResolver,
  uploadCounter: { count: number },
  request: IncomingMessage,
  url: URL,
  expected: string,
): Promise<Response> {
  const path = url.pathname;
  const route = resolveShare('/api/juscite-workspace/share-public');
  if (!route) return failShare(503, 'share_unavailable');
  const headers = new Headers();
  for (const name of ['x-upload-token', 'x-share-token', 'content-type']) {
    const value = request.headers[name];
    if (typeof value === 'string') headers.set(name, value);
  }
  const upload = path === '/share/material-link/files';
  const openAuthPost = path === '/sso/callback' || path === '/otp/request' || path === '/otp/verify';
  if (expected === 'POST' && !openAuthPost && !headers.has(upload ? 'x-upload-token' : 'x-share-token')) {
    return failShare(401, 'share_credential_required');
  }
  if (upload) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(headers.get('x-upload-token')!)) return failShare(401, 'share_credential_invalid');
    if (uploadCounter.count >= 2) return failShare(429, 'share_upload_busy');
    uploadCounter.count++;
  }
  try {
    const controller = new AbortController();
    request.once('aborted', () => controller.abort());
    const body = expected === 'POST' ? await readBodyWithPolicy(request, {
      maxBytes: upload ? 64 * 1024 * 1024 : 2 * 1024 * 1024, idleTimeoutMs: 30_000, allowTransferEncoding: false,
    }) : undefined;
    const response = await route.fetch(new Request('http://127.0.0.1' + path + url.search, {
      method: expected, headers, body: body && new Uint8Array(body), signal: controller.signal,
    }));
    return response instanceof Response ? response : failShare(503, 'share_unavailable');
  } finally {
    if (upload) uploadCounter.count--;
  }
}

export function shareDelegateFor(resolveShare: ShareResolver): NonNullable<RuntimeContext['shareDelegate']> {
  const questionnaireLimits = new Map<string, { at: number; count: number }>();
  const uploadCounter = { count: 0 };
  return async (request, url) => {
    const path = url.pathname;
    const approval = path === '/share/approval';
    const interview = path === '/share/questionnaire' || approval;
    const intake = /^\/share\/intake\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(path);
    const expected = intake
      ? 'POST'
      : interview
        ? request.method === 'GET' ? 'GET' : 'POST'
        : SHARE_ROUTES.get(path) ?? (/^\/share\/download\/[A-Za-z0-9_-]{43}$/.test(path) ? 'GET' : undefined);
    if (!expected) return undefined;
    if (request.method !== expected) return failShare(405, 'share_method_not_allowed');
    const origin = request.headers.origin;
    if (origin && origin !== 'http://' + request.headers.host && origin !== 'https://' + request.headers.host) {
      return failShare(403, 'share_origin_denied');
    }
    if (intake || interview) {
      return handleInterviewOrIntakeShare(resolveShare, questionnaireLimits, request, url, { approval, intake, expected });
    }
    return handlePublicShare(resolveShare, uploadCounter, request, url, expected);
  };
}

export function teamDelegateFor(
  resolveTeam: (path: string) => { fetch: (request: Request) => unknown } | undefined,
): NonNullable<RuntimeContext['teamDelegate']> {
  return async (request, url) => {
    const method = request.method ?? 'GET';
    if (method !== 'GET' && method !== 'POST') return Response.json({ ok: false, code: 'team_method_not_allowed' }, { status: 405 });
    const route = resolveTeam(url.pathname);
    if (!route) return Response.json({ ok: false, code: 'team_unavailable' }, { status: 503 });
    const headers = new Headers();
    for (const name of ['content-type', 'cookie', 'x-api-key', 'origin', 'sec-fetch-site']) {
      const value = request.headers[name];
      if (typeof value === 'string') headers.set(name, value);
    }
    const body = method === 'POST'
      ? (await readBodyWithPolicy(request, { maxBytes: 65536, idleTimeoutMs: 30000, allowTransferEncoding: false })).toString('utf8')
      : undefined;
    const response = await route.fetch(new Request('http://' + request.headers.host + url.pathname + url.search, {
      method, headers, body,
    }));
    return response instanceof Response ? response : Response.json({ ok: false, code: 'team_unavailable' }, { status: 503 });
  };
}
