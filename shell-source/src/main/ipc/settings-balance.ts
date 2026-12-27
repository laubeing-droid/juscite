/** Settings snapshot/audit, DeepSeek official balance snapshot, MCP/anonymizer config, IMA & remote window IPC. */
import { app, dialog, shell } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { BalanceSnapshot } from '../../shared/ds-gui-api.js';
import { installFlint, matchesFlint } from '../flint-chart.js';
import { createImaAuth } from '../ima-auth-manager.js';
import { DEFAULT_HTTP_TIMEOUT_MS, isPlainRecord } from '../main-utils.js';
import { assertRuntimeOutbound } from '../outbound-policy.js';
import { createRemoteWindowCommand } from '../remote-window.js';
import { SECRET_MASK } from '../settings.js';
import { requireString, type IpcRegistrarDeps, type ShellContext } from './types.js';

const BALANCE_SNAPSHOT_FILE = 'balance-snapshot.json';

type StoredBalanceSnapshot = {
  currency: string; current: number; granted: number; topup: number;
  fetchedAt: number; baseline: { value: number; date: string } | null;
};

function localBalanceDate(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function parseBalanceDecimal(value: unknown): number | null {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseDeepSeekBalanceResponse(raw: unknown): { currency: string; current: number; granted: number; topup: number } | null {
  if (!isPlainRecord(raw) || Object.keys(raw).some((k) => k !== 'is_available' && k !== 'balances')) return null;
  if (raw.is_available !== true || !Array.isArray(raw.balances)) return null;
  const cny: Record<string, unknown>[] = [];
  for (const entry of raw.balances) {
    if (!isPlainRecord(entry) || Object.keys(entry).some((k) => !['currency', 'total_balance', 'granted', 'topup'].includes(k))) return null;
    if (typeof entry.currency !== 'string' || !entry.currency.trim()) return null;
    if (entry.currency === 'CNY') cny.push(entry);
  }
  if (cny.length !== 1) return null;
  const row = cny[0]!;
  const current = parseBalanceDecimal(row.total_balance);
  const granted = parseBalanceDecimal(row.granted);
  const topup = parseBalanceDecimal(row.topup);
  return current === null || granted === null || topup === null ? null : { currency: 'CNY', current, granted, topup };
}

function readBalanceSnapshotMap(path: string): Record<string, StoredBalanceSnapshot> {
  if (!existsSync(path)) return {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!isPlainRecord(parsed)) return {};
    const out: Record<string, StoredBalanceSnapshot> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!isPlainRecord(value)) continue;
      const b = value.baseline;
      const bValid = b === null || (isPlainRecord(b) && typeof b.value === 'number' && Number.isFinite(b.value) && typeof b.date === 'string');
      if (typeof value.currency !== 'string' || typeof value.current !== 'number' || typeof value.granted !== 'number'
        || typeof value.topup !== 'number' || typeof value.fetchedAt !== 'number' || !bValid) continue;
      out[key] = {
        currency: value.currency, current: value.current, granted: value.granted, topup: value.topup, fetchedAt: value.fetchedAt,
        baseline: b !== null ? { value: (b as { value: number }).value, date: (b as { date: string }).date } : null
      };
    }
    return out;
  } catch { return {}; }
}

function shapeBalanceSnapshot(snapshot: StoredBalanceSnapshot, today: string): BalanceSnapshot {
  const { baseline } = snapshot;
  const deltaToday = baseline && baseline.date === today ? Math.round((snapshot.current - baseline.value) * 1e6) / 1e6 : null;
  return { ok: true, currency: snapshot.currency, current: snapshot.current, granted: snapshot.granted, topup: snapshot.topup, fetchedAt: snapshot.fetchedAt, baseline, deltaToday };
}

async function fetchOfficialBalance(ctx: ShellContext, balanceUrl: string, apiKey: string): Promise<{ ok: true; data: { currency: string; current: number; granted: number; topup: number } } | { ok: false; code: string }> {
  if (typeof ctx.runtime.protectionConfigured === 'function' && ctx.runtime.protectionConfigured()) {
    try {
      const permission = await ctx.runtime.checkAccess(true);
      if (!permission.ok) return { ok: false, code: permission.error || 'access_denied' };
    } catch { return { ok: false, code: 'access_denied' }; }
  }
  try { await assertRuntimeOutbound(ctx.runtime, balanceUrl); } catch { return { ok: false, code: 'outbound_blocked' }; }
  let response: Response;
  try {
    response = await fetch(balanceUrl, {
      method: 'GET',
      headers: { Accept: 'application/json', Authorization: `Bearer ${apiKey}`, 'Cache-Control': 'no-cache' },
      redirect: 'manual',
      signal: AbortSignal.timeout(DEFAULT_HTTP_TIMEOUT_MS)
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    return { ok: false, code: name === 'TimeoutError' || name === 'AbortError' ? 'balance_timeout' : 'balance_fetch_failed' };
  }
  if (response.status >= 300 && response.status < 400) return { ok: false, code: 'balance_redirect_refused' };
  if (!response.ok) return { ok: false, code: 'balance_http_error' };
  try {
    const parsed = parseDeepSeekBalanceResponse(await response.json());
    return parsed ? { ok: true, data: parsed } : { ok: false, code: 'balance_parse_failed' };
  } catch { return { ok: false, code: 'balance_parse_failed' }; }
}

/** P13-W38 A0441: DeepSeek official balance snapshot read/refresh. */
export async function readBalanceSnapshot(
  ctx: ShellContext,
  force: boolean,
  officialBaseUrl: string,
  balancePath: string
): Promise<BalanceSnapshot> {
  const settings = ctx.settings.get() as unknown as { agents?: { juscite?: { baseUrl?: unknown; apiKey?: unknown } } };
  const rawBaseUrl = typeof settings?.agents?.juscite?.baseUrl === 'string' ? settings.agents.juscite.baseUrl.trim() : '';
  const apiKey = typeof settings?.agents?.juscite?.apiKey === 'string' ? settings.agents.juscite.apiKey.trim() : '';
  const baseUrl = rawBaseUrl.replace(/\/+$/, '');
  if (baseUrl !== officialBaseUrl) return { ok: false, code: 'non_official_endpoint' };
  if (!apiKey) return { ok: false, code: 'missing_api_key' };
  const today = localBalanceDate();
  const snapshotPath = join(app.getPath('userData'), BALANCE_SNAPSHOT_FILE);
  const identity = createHash('sha256').update(baseUrl + apiKey).digest('hex').slice(0, 16);
  const stored = readBalanceSnapshotMap(snapshotPath);
  const existing = stored[identity];
  if (!force) return existing ? shapeBalanceSnapshot(existing, today) : { ok: false, code: 'no_snapshot' };
  const fetched = await fetchOfficialBalance(ctx, `${officialBaseUrl}${balancePath}`, apiKey);
  if (!fetched.ok) return { ok: false, code: fetched.code };
  const baseline = existing?.baseline?.date === today ? existing.baseline : { value: fetched.data.current, date: today };
  const snapshot: StoredBalanceSnapshot = { ...fetched.data, fetchedAt: Date.now(), baseline };
  try {
    stored[identity] = snapshot;
    writeFileSync(snapshotPath, JSON.stringify(stored, null, 2));
  } catch { return { ok: false, code: 'balance_snapshot_write_failed' }; }
  return shapeBalanceSnapshot(snapshot, today);
}

export function changesConnectionSecrets(current: unknown, incoming: unknown, key = ''): boolean {
  if (incoming === SECRET_MASK) return false;
  if (Array.isArray(incoming)) {
    return incoming.some((row) => changesConnectionSecrets(Array.isArray(current) ? current.find((item) => item?.id === row?.id) : undefined, row));
  }
  if (incoming && typeof incoming === 'object') {
    return Object.entries(incoming).some(([name, value]) => changesConnectionSecrets(
      current && typeof current === 'object' ? (current as Record<string, unknown>)[name] : undefined, value, name
    ));
  }
  return ['apiKey', 'runtimeToken', 'baseUrl', 'endpointFormat', 'dataDir'].includes(key) && incoming !== current;
}

export async function buildSettingsSnapshot(ctx: ShellContext) {
  const configured = ctx.runtime.protectionConfigured();
  const permission = configured ? await ctx.runtime.checkAccess(true) : { ok: true };
  const value = ctx.settings.rendererSnapshot(permission.ok);
  if (!permission.ok) {
    const configuredToken = Boolean(value.agents.juscite.runtimeToken);
    value.agents.juscite.runtimeToken = SECRET_MASK;
    value.credentialStatus['agents.juscite.runtimeToken'] = { configured: configuredToken, redacted: true };
  }
  return { ...value, accessProtectionConfigured: configured };
}

async function handleDeepseekConfigWrite({ ctx, recordNative }: IpcRegistrarDeps, payload: unknown) {
  if (!ctx.mcpConfiguration) throw new Error('mcp_configuration_owner_unavailable');
  const permission = await ctx.runtime.checkAccess(true);
  if (!permission.ok) throw new Error(permission.error || 'access_step_up_required');
  if (isPlainRecord(payload) && payload.preset === 'cua-driver' && typeof payload.enabled === 'boolean') {
    ctx.mcpConfiguration.setComputerUse(payload.enabled);
    if (!payload.enabled) {
      const stopped = await ctx.runtime.request('/v1/runtime/mcp/refresh', 'POST', JSON.stringify({ action: 'stop-disabled', serverId: 'cua-driver' }));
      if (!stopped.ok || JSON.parse(stopped.body).stopped !== 'cua-driver') throw new Error('已保存停用配置，但未能确认当前连接停止。请立即取消当前任务并退出应用。');
    }
  } else {
    const content = requireString(payload, 'content');
    let parsed: unknown;
    try { parsed = JSON.parse(content); } catch { parsed = undefined; }
    const servers = isPlainRecord(parsed) ? parsed.servers : undefined;
    if (isPlainRecord(servers) && servers['flint-chart'] !== undefined && !matchesFlint(servers['flint-chart'], ctx.flint)) {
      throw new Error('mcp_install_refused');
    }
    ctx.mcpConfiguration.set(content);
  }
  return { ok: true, path: ctx.mcpConfiguration.path, nativeAudit: await recordNative('shell.mcp-configuration.changed', 'mcp') };
}

function registerConfigOwnerHandlers(deps: IpcRegistrarDeps): void {
  const { ctx, put, recordNative } = deps;
  put('deepseek:config:read', async () => {
    if (!ctx.mcpConfiguration) throw new Error('mcp_configuration_owner_unavailable');
    return ctx.mcpConfiguration.get((await ctx.runtime.checkAccess(true)).ok);
  });
  put('anonymizer:configuration:get', () => {
    if (!ctx.anonymizerConfiguration) throw new Error('anonymizer_configuration_owner_unavailable');
    return ctx.anonymizerConfiguration.get();
  });
  put('anonymizer:configuration:set', async (payload) => {
    if (!ctx.anonymizerConfiguration) throw new Error('anonymizer_configuration_owner_unavailable');
    const permission = await ctx.runtime.checkAccess(true);
    if (!permission.ok) throw new Error(permission.error || 'access_step_up_required');
    return { ...ctx.anonymizerConfiguration.set(payload), nativeAudit: await recordNative('shell.anonymizer-configuration.changed', 'anonymizer') };
  });
  put('anonymizer:configuration:pick-directory', async (payload) => {
    const result = await dialog.showOpenDialog(ctx.getMainWindow()!, {
      title: '选择已有的本机脱敏包', ...(typeof payload === 'string' && payload ? { defaultPath: payload } : {}), properties: ['openDirectory']
    });
    return result.canceled || !result.filePaths.length ? { canceled: true, path: null } : { canceled: false, path: result.filePaths[0]! };
  });
  put('skills:pick-install-source', async () => {
    const result = await dialog.showOpenDialog(ctx.getMainWindow()!, {
      title: '选择技能目录或 ZIP', properties: ['openFile', 'openDirectory'], filters: [{ name: '技能包', extensions: ['zip'] }]
    });
    return result.canceled || !result.filePaths.length ? { canceled: true, path: null } : { canceled: false, path: result.filePaths[0]! };
  });
  put('mcp:install-optional-package', async (payload) => {
    const result = await installFlint(ctx, payload);
    if (result.ok) await recordNative('shell.mcp-configuration.changed', 'flint-chart');
    return result;
  });
  put('deepseek:config:write', (payload) => handleDeepseekConfigWrite(deps, payload));
  put('deepseek:config:open-dir', async () => {
    if (!ctx.mcpConfiguration) throw new Error('mcp_configuration_owner_unavailable');
    const path = dirname(ctx.mcpConfiguration.path);
    mkdirSync(path, { recursive: true });
    const message = await shell.openPath(path);
    return message ? { ok: false, message } : { ok: true };
  });
}

export function registerSettingsAndConfigHandlers(deps: IpcRegistrarDeps): void {
  const { ctx, put, recordNative } = deps;
  let ima: ReturnType<typeof createImaAuth> | undefined;
  for (const ch of ['ima:auth-status', 'ima:auth-login', 'ima:auth-relogin', 'ima:auth-logout', 'ima:get-config', 'ima:get-mcp-config', 'ima:auth-refresh'] as const) {
    put(ch, () => (ima ??= createImaAuth(ctx))(ch));
  }
  let lastClearedAt: string | undefined;
  put('app:cache:state', async () => {
    if (!ctx.httpCache) throw new Error('http_cache_unavailable');
    return { bytes: await ctx.httpCache.getCacheSize(), scope: 'electron-http-cache', lastClearedAt };
  });
  put('app:cache:clear', async () => {
    if (!ctx.httpCache) throw new Error('http_cache_unavailable');
    const bytesBefore = await ctx.httpCache.getCacheSize();
    await ctx.httpCache.clearCache();
    lastClearedAt = new Date().toISOString();
    return { bytesBefore, bytesAfter: await ctx.httpCache.getCacheSize(), clearedAt: lastClearedAt, audit: await recordNative('shell.http-cache.cleared', 'electron-http-cache') };
  });
  put('app:bundled-notices', () => {
    if (!ctx.noticesPath) throw new Error('bundled_notices_unavailable');
    return { text: readFileSync(ctx.noticesPath, 'utf8'), source: 'bundled-third-party-notices' };
  });
  put('app:audit-action', async (payload) => {
    if (payload !== 'credential-reveal') throw new Error('sensitive_action_invalid');
    const permission = await ctx.runtime.checkAccess(true);
    if (!permission.ok) throw new Error(permission.error || 'access_step_up_required');
    return recordNative('shell.credential-reveal.requested', 'settings');
  });
  put('settings:get', async () => {
    const value = await buildSettingsSnapshot(ctx);
    const hasAgents = Boolean(value && typeof value === 'object' && (value as { agents?: unknown }).agents);
    const runtimeRow = hasAgents ? (value as unknown as { agents: { juscite?: Record<string, unknown> } }).agents.juscite : undefined;
    ctx.logs.append({
      category: 'settings',
      message: `get -> hasAgents=${hasAgents} hasRuntimeRow=${Boolean(runtimeRow)} port=${String(runtimeRow?.['port'])} dataDir=${String(runtimeRow?.['dataDir']).slice(0, 40)} insecure=${String(runtimeRow?.['insecure'])}`
    });
    return value;
  });
  registerConfigOwnerHandlers(deps);
  put('native-window:command', createRemoteWindowCommand(() => ctx.getMainWindow(), async (operation) => {
    if (operation) return ctx.runtime.requestSourceClaimSettings(operation);
    const result = await ctx.runtime.request('/v1/dsh/plugin-api/api/juscite-legal/source-settings', 'GET');
    if (!result.ok) throw new Error('remote_window_claim_settings_failed');
    return JSON.parse(result.body);
  }));
}
