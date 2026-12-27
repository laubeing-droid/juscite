/**
 * M18 支持与诊断：无自有 DB，诊断包仅内存白名单字段构成，出口 fail-closed。
 * 路由 I-1 前缀 /v1/juscite.support.diagnostics/。
 */
import { arch, platform } from 'node:os';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Session } from 'node:inspector/promises';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { ModuleHostError, ModuleHost, ServiceRegistry } from '../host/registry.js';
import { RuntimeApiError } from '../contract/types.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';
import { isoNow, mountRouteTable } from '../shared/runtime-utils.js';

export const SUPPORT_MODULE_NAME = 'juscite.support.diagnostics';

export interface SupportDiagnosticsConfig { outboundUrl?: string }
export interface SupportDiagnosticsPackage {
  appVersion: string; platform: string; arch: string; generatedAt: string;
  licenseState: string; tableCounts: Record<string, number>; contentDeclaration: 'no-case-content';
}
export interface SupportDiagnosticsModuleHandle { module: RuntimeModule; buildPackage(): SupportDiagnosticsPackage }

type SupportDeps = { appVersion?: string; licenseState?: () => string; tableCounts?: () => Record<string, number>; isOffline?: () => boolean };

const OUTBOUND_URL_PATTERN = /^https?:\/\/.+$/;
const PROFILE_DURATION_MS = 5_000;
const PROFILE_RUNTIME_FRAMES = new Map([
  [new URL('../server/http-server.js', import.meta.url), 'server/http-server.js'],
  [new URL('../server/router.js', import.meta.url), 'server/router.js'],
  [new URL('../store/db.js', import.meta.url), 'store/db.js'],
  [new URL('../server/events.js', import.meta.url), 'server/events.js'],
  [new URL('../delegate/pi-delegate.js', import.meta.url), 'delegate/pi-delegate.js'],
  [new URL('./support-diagnostics.js', import.meta.url), 'modules/support-diagnostics.js'],
].flatMap(([url, p]) => [[String(url), String(p)], [fileURLToPath(url), String(p)]]));
const PROFILE_SAFE_NAMES = new Set(['handle', 'handleSse', 'resolve', 'sendJson', 'listThreads', 'getThread', 'publish', 'captureCpuProfile', 'summarizeCpuProfile']);

function sendProfileError(res: ServerResponse, status: number, code: string, message: string): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify({ code, message }));
}

function summarizeCpuProfile(profile: Awaited<ReturnType<typeof captureCpuProfile>>) {
  const groups = new Map<string, { name: string; location: string; count: number }>();
  let total = 0;
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  for (const sample of profile.samples ?? []) {
    const frame = byId.get(sample)?.callFrame;
    if (!frame) continue;
    const location = PROFILE_RUNTIME_FRAMES.get(frame.url) ?? 'external';
    const name = frame.url === '' && (frame.functionName === '(idle)' || frame.functionName === '(garbage collector)' || frame.functionName === '(program)')
      ? frame.functionName : location === 'external' ? '(external)' : PROFILE_SAFE_NAMES.has(frame.functionName) ? frame.functionName : '(runtime)';
    const key = `${name}:${location}`;
    const existing = groups.get(key);
    if (existing) existing.count++; else groups.set(key, { name, location, count: 1 });
    total++;
  }
  return [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 20)
    .map(({ name, location, count }) => ({ name, location, percent: Math.round(count * 10_000 / total) / 100 }));
}

async function captureCpuProfile(signal: AbortSignal) {
  const session = new Session();
  try {
    session.connect();
    await session.post('Profiler.enable');
    await session.post('Profiler.start');
    await setTimeout(PROFILE_DURATION_MS, undefined, { signal });
    const { profile } = await session.post('Profiler.stop');
    return profile;
  } finally {
    session.disconnect();
  }
}

async function outboundFetch(outboundUrl: string, path: string, deps: SupportDeps, init?: RequestInit, errLabel = 'support outbound request'): Promise<Response> {
  if (deps.isOffline?.()) throw new RuntimeApiError('policy_blocked', 'airplane mode: support outbound blocked');
  if (!outboundUrl) throw new RuntimeApiError('policy_blocked', 'support outbound not configured (set Config.outboundUrl to enable tickets/upload)');
  const res = await fetch(new URL(path, outboundUrl).toString(), init);
  if (!res.ok) throw new RuntimeApiError('provider_unavailable', `${errLabel} failed: HTTP ${res.status}`);
  return res;
}

function makeProfileHandler() {
  let profiling = false;
  return async (req: IncomingMessage, _m: unknown, _b: unknown, res: ServerResponse) => {
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) return sendProfileError(res, 415, 'profile_json_required', 'CPU sampling requires a JSON POST');
    if (profiling) return sendProfileError(res, 409, 'profile_busy', 'CPU sampling is already in progress');
    if (res.destroyed) return;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once('close', cancel);
    profiling = true;
    try {
      const profile = await captureCpuProfile(controller.signal);
      return { durationMs: PROFILE_DURATION_MS, hotspots: summarizeCpuProfile(profile) };
    } catch {
      if (!controller.signal.aborted) sendProfileError(res, 503, 'profile_unavailable', 'CPU sampling failed');
    } finally {
      res.off('close', cancel);
      profiling = false;
    }
  };
}

function buildDiagnosticsPackage(deps: SupportDeps): SupportDiagnosticsPackage {
  return {
    appVersion: deps.appVersion ?? '0.3.0-runtime',
    platform: platform(), arch: arch(), generatedAt: isoNow(),
    licenseState: deps.licenseState?.() ?? 'local-unlicensed',
    tableCounts: deps.tableCounts?.() ?? {},
    contentDeclaration: 'no-case-content',
  };
}

export function createSupportDiagnosticsModule(deps: SupportDeps): SupportDiagnosticsModuleHandle {
  const withBuilder: { fn?: () => SupportDiagnosticsPackage } = {};
  const module: RuntimeModule<SupportDiagnosticsConfig> = {
    name: SUPPORT_MODULE_NAME,
    Config: {
      type: 'object',
      description: '支持与诊断：outboundUrl 为工单/上传统一出口（缺省空 = 未配置，POST 具名拒绝）',
      properties: { outboundUrl: { type: 'string', pattern: OUTBOUND_URL_PATTERN.source, default: '' } },
    },
    inject: [],
    apply(ctx: ModuleContext, config: SupportDiagnosticsConfig): void {
      const outboundUrl = typeof config.outboundUrl === 'string' ? config.outboundUrl : '';
      ctx.capabilities.register({ id: 'juscite.support.diagnostics.pkg', title: 'Support diagnostics (in-process, no case content)', executor: 'runtime', scope: 'ui', policy: 'auto', state: { status: 'available', enabled: true } });
      const buildPackage = () => buildDiagnosticsPackage(deps);
      withBuilder.fn = buildPackage;
      const p = '/v1/juscite.support.diagnostics';
      mountRouteTable(ctx, [
        ['GET', `${p}/diagnostics`, () => buildPackage()],
        ['POST', `${p}/diagnostics/upload`, async () => {
          const res = await outboundFetch(outboundUrl, 'diagnostics', deps, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(buildPackage()) }, 'support outbound upload');
          return { uploaded: true, status: res.status };
        }],
        ['POST', `${p}/tickets`, async (_req, _m, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.title !== 'string' || !b.title.trim()) {
            throw new RuntimeApiError('validation_error', 'ticket needs a non-empty string title', 400);
          }
          const res = await outboundFetch(outboundUrl, 'tickets', deps, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: b.title, detail: typeof b.detail === 'string' ? b.detail : '' }) }, 'support ticket create');
          return { submitted: true, status: res.status };
        }],
        ['GET', `${p}/tickets`, async () => (await outboundFetch(outboundUrl, 'tickets', deps, { method: 'GET' }, 'support ticket list')).json() as Promise<unknown>],
        ['POST', `${p}/profile`, makeProfileHandler()],
      ]);
    },
  };
  return {
    module,
    buildPackage(): SupportDiagnosticsPackage {
      if (!withBuilder.fn) throw new ModuleHostError('module_bad_decl', 'support diagnostics module not started (no builder wired)');
      return withBuilder.fn();
    },
  };
}

export function mountSupportDiagnosticsModule(
  router: Router,
  deps: SupportDeps & { config?: SupportDiagnosticsConfig },
): { host: ModuleHost; buildPackage(): SupportDiagnosticsPackage } {
  const handle = createSupportDiagnosticsModule(deps);
  const host = new ModuleHost({ services: new ServiceRegistry(), router });
  host.register(handle.module);
  const report = host.startSync(deps.config ? { [SUPPORT_MODULE_NAME]: deps.config } : {});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `support diagnostics module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host, buildPackage: handle.buildPackage };
}
