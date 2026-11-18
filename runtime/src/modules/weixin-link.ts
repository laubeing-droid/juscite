/**
 * C3 剩余·乙批 · M15 微信助手（port-plan §5.3 M15：4 通道 ◐4；目标落点
 * 「长轮询必须搬进 runtime，不能留在壳」）。
 *
 * 通道映射（§3.2 M15 #148-151）：
 *   weixin:status     → GET  /link/status（连接状态 + 游标 + 退避，落模块 DB）
 *   weixin:login:start    → POST /link/login/start（transport 未配置 → 503 具名
 *                        fail-closed——iLink 远端协议按业主红线默认不碰，
 *                        与 jc/anonymizer 同型：外部面显式注入才启用）
 *   weixin:login:verify   → POST /link/login/verify
 *   weixin:disconnect → POST /link/disconnect（本地状态清除，不依赖远端）
 *
 * runtime 侧承接的状态机语义（原版协议常量为主仓 E5 搬迁对照源，port-plan
 * M15 复用行）：
 *   - 状态机 disconnected → pending_qr → online → disconnected（登录态落 DB，
 *     重启不丢——原版是壳内存 + JSON 密文状态文件，runtime 侧改模块 DB 唯一真源）；
 *   - 长轮询游标持久化（原版 get_updates_buf 语义：cursor 只进不丢）；
 *   - 轮询退避 1500ms 起步、每次失败翻倍、30s 封顶、成功复位（原版
 *     1.5s→30s 退避曲线同型）；
 *   - errcode -14（登录态失效）→ 游标重置 + 状态落回 disconnected 具名
 *     （原版 -14 重置语义）；
 *   - 出站 1800 字切分与入站去重集合持久化（原版切分/去重语义；
 *     去重集合不再只存内存——内存 Set 重启会重复处理，具名修正项）。
 *
 * transport 注入面（iLink 公开协议调用；本仓零实现零复刻）：
 *   { startLogin, verifyLogin, poll } 三方法；缺省未注入 → login 两通道 503
 *   fail-closed、status 照常可读（连接状态是本地台账）。凭据经壳侧
 *   host.keychain（B0-R3 已还债），本模块只存非密状态。
 *
 * 审计：login:start/verify/disconnect 经宿主装配 auditAppend 落 M19 哈希链。
 *
 * 契约四件套：name / Config / inject / apply。路由 I-1 前缀
 * /v1/juscite.weixin.link/。
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHostError, ModuleHost, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';

export const WEIXIN_MODULE_NAME = 'juscite.weixin.link';

/** 轮询退避曲线（原版 1.5s→30s 同型）：起步/翻倍/封顶/成功复位。 */
export const WEIXIN_BACKOFF_START_MS = 1_500;
export const WEIXIN_BACKOFF_MAX_MS = 30_000;

/** 出站消息切分上限（原版 1800 字语义）。 */
export const WEIXIN_MESSAGE_CHUNK_CHARS = 1_800;

export type WeixinLinkStatus = 'disconnected' | 'pending_qr' | 'online';

/** iLink transport 注入面（外部协议公开调用；缺省未注入 = login 面具名关闭）。 */
export interface WeixinTransport {
  startLogin(): Promise<{ ticket: string; qrContent?: string }>;
  verifyLogin(input: { ticket: string }): Promise<{ ok: boolean; errcode?: number; message?: string }>;
  poll(input: { cursor: string }): Promise<{ messages?: { id: string; text: string }[]; nextCursor?: string; errcode?: number; retriable?: boolean }>;
}

export interface WeixinLinkState {
  status: WeixinLinkStatus;
  ticket: string | null;
  cursor: string;
  backoffMs: number;
  lastPollAt: number | null;
  lastError: string | null;
}

export type WeixinAuditAppend = (input: { threadId?: string; kind: string; subject?: string; payload?: unknown }) => unknown;

/** 出站切分（原版 1800 字语义）：按上限硬切，不丢字；空文本 → 空数组。 */
export function splitWeixinMessage(text: string, limit = WEIXIN_MESSAGE_CHUNK_CHARS): string[] {
  if (!text) return [];
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += limit) chunks.push(text.slice(i, i + limit));
  return chunks;
}

/** 退避曲线：失败翻倍封顶 30s；成功复位 1.5s。 */
export function nextBackoffMs(currentMs: number, ok: boolean): number {
  if (ok) return WEIXIN_BACKOFF_START_MS;
  const doubled = Math.max(currentMs, WEIXIN_BACKOFF_START_MS) * 2;
  return Math.min(doubled, WEIXIN_BACKOFF_MAX_MS);
}

export class WeixinLinkStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS link_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS seen_messages (
        msg_id TEXT PRIMARY KEY,
        seen_at INTEGER NOT NULL
      );
    `);
  }

  private getState(): WeixinLinkState {
    const row = this.db.prepare(`SELECT value FROM link_state WHERE key = 'state'`).get() as { value: string } | undefined;
    if (!row) {
      return { status: 'disconnected', ticket: null, cursor: '', backoffMs: WEIXIN_BACKOFF_START_MS, lastPollAt: null, lastError: null };
    }
    try {
      const parsed = JSON.parse(row.value) as Partial<WeixinLinkState>;
      return {
        status: parsed.status === 'pending_qr' || parsed.status === 'online' ? parsed.status : 'disconnected',
        ticket: typeof parsed.ticket === 'string' ? parsed.ticket : null,
        cursor: typeof parsed.cursor === 'string' ? parsed.cursor : '',
        backoffMs: typeof parsed.backoffMs === 'number' && parsed.backoffMs >= WEIXIN_BACKOFF_START_MS ? parsed.backoffMs : WEIXIN_BACKOFF_START_MS,
        lastPollAt: typeof parsed.lastPollAt === 'number' ? parsed.lastPollAt : null,
        lastError: typeof parsed.lastError === 'string' ? parsed.lastError : null,
      };
    } catch {
      // 损坏状态按全新断开处理（fail-closed，不猜）
      return { status: 'disconnected', ticket: null, cursor: '', backoffMs: WEIXIN_BACKOFF_START_MS, lastPollAt: null, lastError: 'state corrupted, reset to disconnected' };
    }
  }

  private setState(state: WeixinLinkState): void {
    this.db
      .prepare(`INSERT INTO link_state (key, value) VALUES ('state', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .run(JSON.stringify(state));
  }

  get status(): WeixinLinkState {
    return this.getState();
  }

  beginLogin(ticket: string): void {
    const cur = this.getState();
    this.setState({ ...cur, status: 'pending_qr', ticket, lastError: null });
  }

  confirmOnline(): void {
    const cur = this.getState();
    this.setState({ ...cur, status: 'online', ticket: null, lastError: null });
  }

  disconnect(): void {
    // 断开清票据与错误；游标保留（重连后按游标续拉，原版 get_updates_buf 语义）
    const cur = this.getState();
    this.setState({ ...cur, status: 'disconnected', ticket: null, lastError: null });
  }

  recordPoll(input: { ok: boolean; cursor?: string; errcode?: number; message?: string }): WeixinLinkState {
    const cur = this.getState();
    const isAuthReset = input.errcode === -14;
    const next: WeixinLinkState = {
      status: isAuthReset ? 'disconnected' : cur.status,
      ticket: isAuthReset ? null : cur.ticket,
      // -14 登录态失效 → 游标重置（原版 errcode -14 重置语义）；否则游标只进
      cursor: isAuthReset ? '' : input.cursor !== undefined ? input.cursor : cur.cursor,
      backoffMs: nextBackoffMs(cur.backoffMs, input.ok),
      lastPollAt: Date.now(),
      lastError: input.ok ? null : input.message ?? (input.errcode !== undefined ? `errcode ${input.errcode}` : 'poll failed'),
    };
    this.setState(next);
    return next;
  }

  /** 入站去重（持久化集合；原版内存 Set 重启丢失 → 具名修正项）。返回是否首次。 */
  markSeenIfFirst(msgId: string): boolean {
    const info = this.db
      .prepare('INSERT INTO seen_messages (msg_id, seen_at) VALUES (?, ?) ON CONFLICT(msg_id) DO NOTHING')
      .run(msgId, Date.now());
    return Number(info.changes) > 0;
  }

  seenCount(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM seen_messages').get() as { n: number }).n);
  }

  close(): void {
    this.db.close();
  }
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

export interface WeixinModuleHandle {
  module: RuntimeModule;
  store: WeixinLinkStore;
  setTransport(t: WeixinTransport | null): void;
  setAuditAppend(fn: WeixinAuditAppend): void;
}

export function createWeixinLinkModule(deps: { dbPath: string }): WeixinModuleHandle {
  const store = new WeixinLinkStore(deps.dbPath);
  let transport: WeixinTransport | null = null;
  let auditAppend: WeixinAuditAppend | null = null;
  /** 已注册 capability 的可变 state 引用（setTransport 时同步翻转，能力面
   * 如实反映接线状态；CapabilityDecl.state 以引用簿记，改字段即可见）。 */
  let bridgeState: { status: 'available' | 'disabled' | 'unavailable'; enabled: boolean } | null = null;

  const module: RuntimeModule = {
    name: WEIXIN_MODULE_NAME,
    inject: [],
    apply(ctx: ModuleContext): void {
      const requireTransport = (): WeixinTransport => {
        if (!transport) {
          throw new RuntimeApiError(
            'capability_unavailable',
            'weixin iLink transport is not configured (external protocol stays off by default; inject a transport via host wiring to enable login channels)',
            503,
          );
        }
        return transport;
      };

      ctx.capabilities.register({
        id: 'juscite.weixin.link.bridge',
        title: 'WeChat assistant link (runtime-side poll state machine)',
        executor: 'runtime',
        scope: 'ui',
        policy: 'auto',
        state: (bridgeState = transport ? { status: 'available', enabled: true } : { status: 'unavailable', enabled: false }),
      });

      // GET /link/status —— weixin:status（本地台账；transport 形态一并具名）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.weixin.link/link/status',
        handler: () => {
          const s = store.status;
          return {
            status: s.status,
            cursor: s.cursor,
            backoffMs: s.backoffMs,
            lastPollAt: s.lastPollAt,
            lastError: s.lastError,
            transport: transport ? 'configured' : 'unconfigured',
            seenCount: store.seenCount(),
          };
        },
      });

      // POST /link/login/start —— weixin:login:start（transport 未配置 → 503）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.weixin.link/link/login/start',
        handler: async () => {
          const t = requireTransport();
          const started = await t.startLogin();
          store.beginLogin(started.ticket);
          auditAppend?.({ kind: 'weixin_login_started', subject: started.ticket, payload: {} });
          return { status: 'pending_qr' as const, ticket: started.ticket, ...(started.qrContent ? { qrContent: started.qrContent } : {}) };
        },
      });

      // POST /link/login/verify —— weixin:login:verify
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.weixin.link/link/login/verify',
        handler: async (_req, _match, body) => {
          const t = requireTransport();
          const b = (body ?? {}) as Record<string, unknown>;
          const ticket = typeof b.ticket === 'string' && b.ticket.trim() ? b.ticket.trim() : store.status.ticket;
          if (!ticket) {
            throw new RuntimeApiError('validation_error', 'login verify needs a ticket (body or a pending login:start)', 400);
          }
          const out = await t.verifyLogin({ ticket });
          if (!out.ok) {
            store.recordPoll({ ok: false, errcode: out.errcode, message: out.message ?? 'login verify failed' });
            throw new RuntimeApiError('conflict', `login verify failed: ${out.message ?? `errcode ${out.errcode ?? 'unknown'}`}`, 409, {
              errcode: out.errcode ?? null,
            });
          }
          store.confirmOnline();
          auditAppend?.({ kind: 'weixin_login_confirmed', subject: ticket, payload: {} });
          return { status: 'online' as const };
        },
      });

      // POST /link/disconnect —— weixin:disconnect（本地状态清除）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.weixin.link/link/disconnect',
        handler: () => {
          store.disconnect();
          auditAppend?.({ kind: 'weixin_disconnected', payload: {} });
          return { status: 'disconnected' as const, disconnected: true };
        },
      });

      // POST /link/poll —— 长轮询单步（transport 经由模块；游标/退避/-14 全在
      // store.recordPoll 收敛；该路由是 runtime 侧承接长轮询的具名挂点）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.weixin.link/link/poll',
        handler: async () => {
          const t = requireTransport();
          const cur = store.status;
          const out = await t.poll({ cursor: cur.cursor });
          const isAuthReset = out.errcode === -14;
          const fresh: { id: string; text: string }[] = [];
          for (const m of out.messages ?? []) {
            if (store.markSeenIfFirst(m.id)) fresh.push(m); // 去重集合持久化，重启不重复
          }
          const next = store.recordPoll({
            ok: !out.errcode,
            cursor: out.nextCursor,
            errcode: out.errcode,
            message: out.errcode && out.errcode !== -14 ? `errcode ${out.errcode}` : undefined,
          });
          return {
            status: next.status,
            freshMessages: fresh,
            cursor: next.cursor,
            backoffMs: next.backoffMs,
            authReset: isAuthReset,
          };
        },
      });
    },
  };

  return {
    module,
    store,
    setTransport(t: WeixinTransport | null): void {
      transport = t;
      if (bridgeState) {
        bridgeState.status = t ? 'available' : 'unavailable';
        bridgeState.enabled = !!t;
      }
    },
    setAuditAppend(fn: WeixinAuditAppend): void {
      auditAppend = fn;
    },
  };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：追加序由 http-server 装配段决定（I-1 追加）。失败即抛。 */
export function mountWeixinLinkModule(
  router: Router,
  deps: { dbPath: string },
): { host: ModuleHost; store: WeixinLinkStore; setTransport(t: WeixinTransport | null): void; setAuditAppend(fn: WeixinAuditAppend): void } {
  const services = new ServiceRegistry();
  const handle = createWeixinLinkModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `weixin link module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host, store: handle.store, setTransport: handle.setTransport, setAuditAppend: handle.setAuditAppend };
}
