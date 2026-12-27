import { existsSync, unlinkSync, writeFileSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { ShellContext } from './ipc.js';
import { DEFAULT_HTTP_TIMEOUT_MS, WORKSPACE_API_PREFIX } from './main-utils.js';
import { assertRuntimeOutbound } from './outbound-policy.js';

type Credentials = { cookie: string; bkn: string };
type Verification = { status: number; libraries?: { id: string }[]; credentials?: Credentials };
/** Build-time authorization boundary. No renderer/settings/server supplied adapter. */
export interface ImaContract {
  origin: string;
  command: string;
  args: string[];
  authorize(signal: AbortSignal): Promise<Credentials>;
  verify(credentials: Credentials, signal: AbortSignal): Promise<Verification>;
  clearSession(): Promise<void>;
}
const verifiedContract: ImaContract | null = null;
const SECRET_KEY = 'ima.session.v1';
const SERVER_ID = 'ima-knowledge-base';
type Session = Credentials & { generation: string; count: number };
type State = 'not_configured' | 'configured' | 'valid' | 'expired' | 'network_error' | 'capturing';
const MESSAGES: Record<State, string> = {
  not_configured: '未配置', configured: '已保存，尚未核实', valid: '授权验证通过',
  expired: '授权已过期', network_error: '验证失败或超时', capturing: '等待授权'
};

interface ImaRuntimeState {
  ctx: ShellContext;
  contract: ImaContract | null;
  marker: string;
  state: State;
  operation?: AbortController;
  pending: boolean;
  count: number;
  revision: number;
  loggingOut: boolean;
  injected?: string;
}

function buildView(st: ImaRuntimeState) {
  const configured = st.ctx.secrets.has(SECRET_KEY);
  const status = st.state === 'configured' || st.state === 'capturing' ? 'unverified' : st.state;
  return {
    kind: st.state, configured, cookie: configured, bkn: configured, status, knowledgeBaseCount: st.count,
    loggedIn: !!st.contract && st.state === 'valid' && !st.pending, pendingReconnect: st.pending,
    message: !st.contract ? '官方只读目录与问答契约尚未核实，仅使用本地知识库'
      : st.pending && st.state === 'configured' ? '授权变更待生效。下次正常启动后再核验连接，不中断当前工作。' : MESSAGES[st.state]
  };
}

function loadSession(ctx: ShellContext): Session | undefined {
  const value = ctx.secrets.get(SECRET_KEY);
  return value ? JSON.parse(value) : undefined;
}

async function revokeSession(st: ImaRuntimeState): Promise<void> {
  st.injected = undefined;
  if (st.ctx.mcpConfiguration && existsSync(st.marker)) unlinkSync(st.marker);
  st.pending = true;
  if (!st.contract || !st.ctx.mcpConfiguration) return;
  if (st.ctx.mcpConfiguration.setIma(st.contract, false)) {
    const result = await st.ctx.runtime.request('/v1/runtime/mcp/refresh', 'POST', JSON.stringify({ action: 'stop-disabled', serverId: SERVER_ID }));
    if (!result.ok) throw Error('ima_stop_failed');
  }
}

async function performLogout(st: ImaRuntimeState) {
  st.revision++;
  st.loggingOut = true;
  st.operation?.abort();
  st.operation = undefined;
  st.count = 0;
  st.state = 'not_configured';
  try {
    try { await revokeSession(st); } finally {
      st.ctx.secrets.delete(SECRET_KEY);
      await st.contract?.clearSession();
    }
    st.pending = false;
  } finally { st.loggingOut = false; }
  return { ...buildView(st), ok: true };
}

async function performCaptureOrRefresh(st: ImaRuntimeState, refresh: boolean) {
  const contract = st.contract;
  const config = st.ctx.mcpConfiguration;
  if (!contract || !config || st.operation) return { ...buildView(st), ok: false };
  const controller = new AbortController();
  st.operation = controller;
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(refresh ? DEFAULT_HTTP_TIMEOUT_MS : 120_000)]);
  const ensureCurrent = () => { if (st.operation !== controller) throw Error('ima_cancelled'); signal.throwIfAborted(); };
  const previous = st.state;
  try {
    if (!st.ctx.secrets.isAvailable()) throw Error('secure_storage_unavailable');
    await assertRuntimeOutbound(st.ctx.runtime, contract.origin);
    ensureCurrent();
    st.state = 'capturing';
    const input = refresh ? loadSession(st.ctx) : await contract.authorize(signal);
    ensureCurrent();
    if (!input) { st.state = 'not_configured'; return { ...buildView(st), ok: false }; }
    const checked = await contract.verify(input, signal);
    ensureCurrent();
    if (checked.status === 401 || checked.status === 403) {
      if (refresh) { await revokeSession(st); ensureCurrent(); st.count = 0; st.state = 'expired'; }
      else st.state = previous;
      return { ...buildView(st), ok: false, message: '授权已过期' };
    }
    const credentials = checked.credentials || input;
    if (checked.status !== 200 || !Array.isArray(checked.libraries) || checked.libraries.some((row) => !row?.id)
      || !credentials.cookie || !credentials.bkn || /[\r\n\0]/.test(credentials.cookie + credentials.bkn)) throw Error('ima_invalid');
    if (!(await st.ctx.runtime.checkAccess(true)).ok) throw Error('access_denied');
    ensureCurrent();
    await revokeSession(st);
    ensureCurrent();
    const session = { generation: randomUUID(), cookie: credentials.cookie, bkn: credentials.bkn, count: checked.libraries.length };
    st.ctx.secrets.set(SECRET_KEY, JSON.stringify(session));
    st.count = session.count;
    config.setIma(contract, true);
    writeFileSync(st.marker, session.generation, { mode: 0o600 });
    st.state = 'configured';
    return { ...buildView(st), ok: true, changed: true };
  } catch (error) {
    if (st.operation === controller) {
      if (refresh) { st.injected = undefined; if (existsSync(st.marker)) unlinkSync(st.marker); st.pending = true; }
      st.state = error instanceof Error && error.name === 'AbortError' && !signal.aborted ? previous : 'network_error';
    }
    return { ...buildView(st), ok: false, message: st.state === 'network_error' ? MESSAGES.network_error : '授权未完成' };
  } finally {
    if (st.operation === controller) st.operation = undefined;
  }
}

export function createImaAuth(ctx: ShellContext, contract: ImaContract | null = verifiedContract) {
  const st: ImaRuntimeState = {
    ctx, contract, marker: ctx.mcpConfiguration?.path + '.ima-active',
    state: ctx.secrets.has(SECRET_KEY) ? 'configured' : 'not_configured',
    pending: false, count: 0, revision: 0, loggingOut: false
  };
  ctx.runtime.setImaEnvironment(() => {
    st.injected = undefined;
    if (!contract || !ctx.mcpConfiguration || !existsSync(st.marker)) return {};
    try {
      const auth = loadSession(ctx);
      if (!auth || readFileSync(st.marker, 'utf8') !== auth.generation) return {};
      st.injected = auth.generation;
      st.count = auth.count;
      st.pending = true;
      return {
        JUSCITE_IMA_BINDING: JSON.stringify({ marker: st.marker, generation: auth.generation, command: contract.command, args: contract.args }),
        JUSCITE_SECRET_IMA_COOKIE: auth.cookie, JUSCITE_SECRET_IMA_BKN: auth.bkn
      };
    } catch { st.state = 'network_error'; return {}; }
  });

  return async function run(channel: string) {
    const started = st.revision;
    const change = !['ima:auth-status', 'ima:get-config', 'ima:get-mcp-config'].includes(channel);
    if (!(await ctx.runtime.checkAccess(change)).ok) throw Error('access_denied');
    if (contract && ctx.runtime.protectionConfigured()) {
      const auth = await ctx.runtime.request(`${WORKSPACE_API_PREFIX}/access/authorize`, 'GET');
      const user = auth.ok && JSON.parse(auth.body);
      if (!user?.authenticated || !user.localOwner) throw Error('access_denied');
    }
    if (started !== st.revision || st.loggingOut) return { ...buildView(st), ok: false };
    if (channel === 'ima:get-mcp-config') return contract ? { id: SERVER_ID, configured: ctx.secrets.has(SECRET_KEY), pendingReconnect: st.pending } : { error: 'contract_not_verified' };
    if (!change) {
      if (st.injected && !st.operation) {
        const current = st.injected;
        const reply = await ctx.runtime.request('/v1/runtime/mcp/catalog', 'GET');
        if (current === st.injected && !st.operation) {
          st.pending = !reply.ok || JSON.parse(reply.body).ima?.generation !== current;
          st.state = st.pending ? 'configured' : 'valid';
        }
      }
      return buildView(st);
    }
    if (channel === 'ima:auth-logout') return performLogout(st);
    return performCaptureOrRefresh(st, channel === 'ima:auth-refresh');
  };
}
