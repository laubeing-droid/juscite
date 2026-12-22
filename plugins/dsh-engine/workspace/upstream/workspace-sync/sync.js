'use strict';
/**
 * 工作空间双向同步（P11-W05 综合适配版 + P12-W83 冲突双版本与授权边界，源：workspace-syncAI source/src/sync.js WorkspaceSync，UNLICENSED，不得标为 MIT）。
 *
 * P12-W83 增补：
 *   (1) 同名不同内容/两端各改默认「双版本」：本地备份为 `.workspace-sync-backup/<stem>.conflict-<stamp><ext>`，
 *       云端落原名，回调 onConflict({relPath,localBackup,remotePath}) 并在 SyncStore 记 pending 决策；
 *       支持 resolveConflict(relPath, 'local'|'remote'|'rollback') 从备份回拷并保留回滚点。
 *   (2) 备份目录不可写/备份复制失败记 pending 并抛具名 backup_failed（不冒成功、不静默覆盖）。
 *   (3) 每实际 PUT 及远端请求前调注入 authorize(relPath/host)；拒绝则 0 外发、保留 pending。
 *   (4) 跨实例同根单执行器互斥锁、allowedPaths 范围限定、PUT If-Match 失败具名 PUT_IF_MATCH_FAILED、
 *       URL 获取失败立即原子落盘 cursor+pending。
 *
 * 与原件的差异（按施工单 A0926 改口）：去掉原 config/vault/Electron 绑定；当前根、
 * 远端 origin、认证头、凭据与出站授权全部经注入的 getScope()/transport 提供；同步记录
 * key 用配置的 `profileId/workspaceId`（不再用 8 位 uid/wsKey 哈希）。保留原执行器
 * 语义：无定时轮询、单执行器 full > up > down > retry；cursor+pending；上行先比
 * mtimeMs/size 再算哈希；每文件 claim（真 AbortSignal）。保留 held：目标被占用
 * （EBUSY/EPERM/EACCES）不失败，挂 held {tmp, etag}；同 ETag 重试只读本地 tmp 并
 * 重试改名（不再下载、只通知一次）；关句柄后换上；远端 ETag 变了丢旧 held；取消/切根
 * 清掉旧 tmp、in-flight 不写新 scope。held/pending 未成功前状态保持 waiting/partial。
 */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { BACKUP_DIR, NO_ROOT, backupStamp, realpathGuard } = require('./localfs');
const { guessType, sanitizeRelpath, planDownloads } = require('./reconcile');
const wsfetch = require('./wsfetch');
const { SyncStore } = require('./syncstore');

const NET_RETRY_MS = 5000;
const NET_RETRY_MAX_MS = 5 * 60 * 1000;
const LOCK_RETRY_MS = 1000;
const LOCK_RETRY_MAX_MS = 10000;
const WATCH_DEBOUNCE_MS = 2000;
const FLUSH_MAX_MS = 3000;
const SYNC_GRACE_MS = 1000;
const MAX_SYNC_BYTES = 200 * 1024 * 1024;
const MAX_TREE_ENTRIES = 5000;
const SKIP_DIRS = new Set(['.git', 'node_modules', '.DS_Store', '__pycache__', '.venv', 'venv']);
const TMP_RE = /^\.dl\.\d+\.\d+(?:\.[0-9a-f]+)?$/;
const LOCKED_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);

const later = (fn, ms) => { const t = setTimeout(fn, ms); if (t.unref) t.unref(); return t; };
const settle = (waiters) => { for (const r of waiters.splice(0)) r(); };
const abortError = () => Object.assign(new Error('已停止'), { code: 'aborted' });
const _activeRootLocks = new Map(); // normalized root -> WorkspaceSync instance

function _normRootKey(root) {
  const abs = path.resolve(String(root || ''));
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
}

function _conflictBackupPath(rootAbs, safe, now) {
  const ext = path.extname(safe);
  const stem = ext ? safe.slice(0, -ext.length) : safe;
  return path.join(rootAbs, BACKUP_DIR, `${stem}.conflict-${backupStamp(now)}${ext}`);
}

class WorkspaceSync {
  constructor({
    store, getScope, transport, onStatus, onNotify, onProgress, onConflict, authorize, watch, fsp, now,
    watchDebounceMs = WATCH_DEBOUNCE_MS, graceMs = SYNC_GRACE_MS,
    netRetryMs = NET_RETRY_MS, lockRetryMs = LOCK_RETRY_MS,
  } = {}) {
    if (!store) throw new Error('WorkspaceSync 需要注入 store');
    if (typeof getScope !== 'function') throw new Error('WorkspaceSync 需要注入 getScope');
    this._store = store;
    this._getScope = getScope;
    this._transport = transport || {};
    this._onStatus = typeof onStatus === 'function' ? onStatus : () => {};
    this._onNotify = typeof onNotify === 'function' ? onNotify : () => {};
    this._onProgress = typeof onProgress === 'function' ? onProgress : () => {};
    this._onConflict = typeof onConflict === 'function' ? onConflict : () => {};
    this._authorize = typeof authorize === 'function' ? authorize : null;
    this._fsp = fsp || fs.promises;
    this._now = typeof now === 'function' ? now : () => new Date();
    this._watch = watch || fs.watch;
    this._debounceMs = watchDebounceMs;
    this._graceMs = graceMs;
    this._netRetryMs = netRetryMs;
    this._lockRetryMs = lockRetryMs;
    this._key = '';
    this._sk = '';
    this._rootLockKey = '';
    this._stage = 'idle';
    this._jobLog = [];
    this._stopped = false;
    this._fullDue = false;
    this._upSet = new Set();
    this._downQueue = [];
    this._downSeq = 0;
    this._downDone = 0;
    this._lockedUrls = new Map();
    this._held = new Map();
    this._tmps = new Set();
    this._lockNotified = new Map();
    this._pushRetry = new Map();
    this._flushWaiters = [];
    this._idleWaiters = [];
    this._running = null;
    this._job = null;
    this._cur = null;
    this._watcher = null;
    this._debounce = new Map();
    this._lastError = '';
    this._lastOutcome = 'ok';
    this._retry = {
      net: { timer: null, delay: netRetryMs, base: netRetryMs, max: NET_RETRY_MAX_MS, due: false },
      lock: { timer: null, delay: lockRetryMs, base: lockRetryMs, max: LOCK_RETRY_MAX_MS, due: false },
      listFailed: false,
    };
  }

  _scope() {
    let scope;
    try { scope = this._getScope(); } catch (e) { this._lastError = (e && e.code) || 'sync_scope_error'; return null; }
    if (!scope || !scope.enabled || !scope.root || !scope.origin || !scope.token || !scope.scopeKey) return null;
    return scope;
  }

  _ctx() {
    if (this._stopped) return null;
    const scope = this._scope();
    if (!scope) return null;
    return { ...scope, origin: String(scope.origin).replace(/\/+$/, '') };
  }

  start() {
    this._stopped = false;
    const ctx = this._ctx();
    this._key = ctx ? ctx.scopeKey : '';
    this._watchRoot(ctx);
    this._fullDue = !!ctx;
    this._emit();
    return this._kick();
  }

  stop() {
    this._stopped = true;
    this._unwatch();
    this._clearRetry();
    this._clearPushRetry();
    if (this._job) this._job.ac.abort();
    this._dropHeld();
    this._releaseRootLock();
    this._stage = 'stopped';
    settle(this._flushWaiters);
    this._releaseIdle(true);
    this._flushStore();
    this._emit();
  }

  _acquireRootLock(root) {
    if (!root) return true;
    const rk = _normRootKey(root);
    const holder = _activeRootLocks.get(rk);
    if (holder && holder !== this) return false;
    _activeRootLocks.set(rk, this);
    this._rootLockKey = rk;
    return true;
  }

  _releaseRootLock() {
    if (this._rootLockKey && _activeRootLocks.get(this._rootLockKey) === this) {
      _activeRootLocks.delete(this._rootLockKey);
    }
    this._rootLockKey = '';
  }

  _inAllowedPaths(ctx, rel) {
    if (!ctx || !Array.isArray(ctx.allowedPaths) || ctx.allowedPaths.length === 0) return true;
    const norm = sanitizeRelpath(rel);
    if (!norm) return false;
    const allowed = ctx.allowedPaths.map((p) => sanitizeRelpath(p)).filter(Boolean);
    return allowed.includes(norm);
  }

  async _checkAuthorize(ctx, target) {
    const fn = this._authorize || (ctx && typeof ctx.authorize === 'function' ? ctx.authorize : null);
    if (!fn) return true;
    try {
      const ok = await fn(target, ctx);
      if (ok === false) return false;
      return true;
    } catch (e) {
      if (e && e.code === 'OUTBOUND_DENIED') return false;
      throw e;
    }
  }

  /** 显式启用/重启用后的入口 */
  refresh() {
    this._stopped = false;
    const ctx = this._ctx();
    if (ctx && ctx.scopeKey !== this._key) {
      return this.switchScope();
    }
    this._key = ctx ? ctx.scopeKey : '';
    this._watchRoot(ctx);
    if (ctx) this._fullDue = true;
    this._emit();
    return this._kick();
  }

  /** 切根/换 profile：停旧任务，旧 tmp/pending/up 清空，旧回执不写新 scope */
  switchScope() {
    if (this._job) this._job.ac.abort();
    this._clearRetry();
    this._clearPushRetry();
    this._dropHeld();
    this._downQueue = [];
    this._downDone = this._downSeq;
    this._releaseIdle(true);
    this._upSet.clear();
    this._lockedUrls.clear();
    this._releaseRootLock();
    this._sk = '';
    this._flushStore();
    const ctx = this._ctx();
    this._key = ctx ? ctx.scopeKey : '';
    this._lastError = '';
    this._lastOutcome = 'ok';
    this._stage = 'idle';
    this._watchRoot(ctx);
    this._fullDue = !!ctx;
    this._emit();
    return this._kick();
  }

  /** 同 scopeKey 换到另一案卷根/端点：停旧任务，清旧 held/临时文件/队列/旧回执，不把旧 scope 结果写进新根。 */
  resetForRootChange(scopeKey) {
    if (this._job) this._job.ac.abort();
    this._unwatch();
    this._clearRetry();
    this._clearPushRetry();
    this._dropHeld();
    this._downQueue = [];
    this._downDone = this._downSeq;
    this._releaseIdle(true);
    this._upSet.clear();
    this._lockedUrls.clear();
    this._sk = '';
    this._key = '';
    this._fullDue = false;
    this._lastError = '';
    this._lastOutcome = 'ok';
    if (scopeKey && this._store && typeof this._store.reset === 'function') this._store.reset(scopeKey);
    this._emit();
  }

  cancel() {
    if (this._job) this._job.ac.abort();
    this._clearRetry();
    this._clearPushRetry();
    this._dropHeld();
    this._upSet.clear();
    this._downQueue = [];
    this._lockedUrls.clear();
    this._lastOutcome = 'ok';
    this._releaseIdle(true);
    this._flushStore();
    this._emit();
    return this.status();
  }

  queueDown() {
    const ctx = this._ctx();
    if (ctx) {
      this._key = ctx.scopeKey;
      this._downQueue.push(ctx.scopeKey);
      this._downSeq += 1;
      this._emit();
      this._kick();
    }
    return this._running;
  }

  /** 手动触发一轮：full / down / lock（lock = 只重试被占用条目，不重新列云端） */
  trigger(mode = 'down') {
    if (!this._scope()) return Promise.resolve(this.status());
    this._stopped = false;
    const ctx = this._ctx();
    if (!ctx) return Promise.resolve(this.status());
    this._key = ctx.scopeKey;
    if (mode === 'full') {
      this._fullDue = true;
    } else if (mode === 'down') {
      this._downQueue.push(ctx.scopeKey);
      this._downSeq += 1;
    } else if (mode === 'lock') {
      const { lock } = this._retry;
      if (lock.timer) { clearTimeout(lock.timer); lock.timer = null; }
      lock.due = true;
    }
    this._emit();
    return this._kick().then(() => this._kick()).then(() => this.status());
  }

  async flushUp() {
    const ctx = this._ctx();
    const sk = this._sk;
    if (!ctx || !sk) return;
    let files;
    try { files = this._store.files(sk); } catch (e) { this._noteStoreError(e); return; }
    const changed = await Promise.all(Object.entries(files).map(async ([rel, rec]) => {
      if (!rec.etag || !rec.hash) return '';
      const st = await this._fsp.stat(path.resolve(ctx.root, rel)).catch(() => null);
      return st && st.isFile() && (st.mtimeMs !== rec.mtimeMs || st.size !== rec.size) ? rel : '';
    }));
    if (this._sk !== sk || !changed.some(Boolean)) return;
    for (const rel of changed) if (rel) this._upSet.add(rel);
    const done = new Promise((r) => this._flushWaiters.push(r));
    this._kick();
    await Promise.race([done, new Promise((r) => later(r, FLUSH_MAX_MS))]);
  }

  status() {
    const ctx = this._ctx();
    const held = [];
    for (const [rel, h] of this._held) held.push({ rel, etag: h.etag, code: h.code || 'locked' });
    let pending = [];
    let conflicts = [];
    const sk = this._sk || (ctx ? `${ctx.profileId || 'profile'}/${ctx.workspaceId || 'workspace'}` : '');
    try {
      if (sk) {
        pending = Object.keys(this._store.pending(sk));
        if (typeof this._store.conflicts === 'function') {
          conflicts = Object.entries(this._store.conflicts(sk)).map(([relPath, rec]) => ({ relPath, ...rec }));
        }
      }
    } catch (e) { this._noteStoreError(e); }
    const unresolvedConflicts = conflicts.filter((c) => !c.choice);
    let state;
    if (this._stopped) state = 'stopped';
    else if (!ctx) state = this._scope() ? 'unavailable' : 'disabled';
    else if (this._lastError === 'sync_store_corrupt' || this._lastError === 'sync_store_unreadable' || this._lastError === 'sync_store_write_failed') state = 'error';
    else if (held.length || this._lastOutcome === 'waiting') state = 'waiting';
    else if (this._job) state = 'syncing';
    else if (pending.length || this._lastOutcome === 'partial') state = 'partial';
    else state = 'idle';
    const stage = this._stopped ? 'stopped'
      : this._job ? this._job.kind
      : unresolvedConflicts.length ? 'conflict'
      : this._stage === 'stopped' ? 'stopped' : state;
    return {
      state,
      stage,
      ...(this._lastError ? { error: this._lastError } : {}),
      held, waiting: held, pending, pendingCount: pending.length,
      conflicts,
      unresolvedConflicts,
      jobLog: this._jobLog.slice(-20),
      scopeKey: ctx ? ctx.scopeKey : null,
      outcome: this._lastOutcome,
      watched: !!this._watcher,
    };
  }

  _emit() {
    try { this._onStatus(this.status()); } catch (_) { /* ignore */ }
  }
  _noteStoreError(e) {
    const code = e && e.code;
    if (code === 'sync_store_corrupt' || code === 'sync_store_unreadable') this._lastError = code;
    else if (!this._lastError) this._lastError = 'sync_store_error';
  }
  _flushStore() {
    try {
      const ok = this._store.flush();
      if (ok === false) this._lastError = 'sync_store_write_failed';
      else if (this._lastError === 'sync_store_write_failed') this._lastError = '';
    } catch (e) { this._lastError = (e && e.code) || 'sync_store_write_failed'; }
  }
  _log(...args) {
    // eslint-disable-next-line no-console
    if (process.env.JUSCITE_SYNC_DEBUG) console.log('[workspace-sync]', ...args);
  }
  _notify(payload) {
    try { this._onNotify(payload); } catch (_) { /* ignore */ }
  }

  // ── 执行器 ──────────────────────────────────────────────────────
  _nextJob() {
    if (this._fullDue) return 'full';
    if (this._upSet.size) return 'up';
    if (this._downQueue.length) return 'down';
    if (this._retry.net.due || this._retry.lock.due) return 'retry';
    return '';
  }
  _kick() {
    if (this._running) return this._running;
    this._running = this._drain().finally(() => {
      this._running = null;
      if (this._ctx() && this._nextJob()) this._kick();
    });
    return this._running;
  }
  async _drain() {
    for (; ;) {
      const ctx = this._ctx();
      const kind = ctx && this._nextJob();
      if (!kind) break;
      const sk = `${ctx.profileId || 'profile'}/${ctx.workspaceId || 'workspace'}`;
      try {
        this._store.files(sk);   // 触发一次加载，损坏在动手前暴露
      } catch (e) {
        this._noteStoreError(e);
        // 记录损坏/不可读：停止本轮重试排队，避免 _kick finally 自激循环；显式 error 状态留给状态面
        this._fullDue = false;
        this._retry.net.due = false;
        this._retry.lock.due = false;
        this._downQueue = [];
        this._upSet.clear();
        this._emit();
        break;
      }
      if (ctx.scopeKey !== this._key) continue;
      if (!this._acquireRootLock(ctx.root)) {
        this._lastError = 'sync_executor_busy';
        this._lastOutcome = 'waiting';
        this._emit();
        break;
      }
      this._sk = sk;
      await this._runJob(kind, { ...ctx, sk });
      if (this._key !== ctx.scopeKey) break;
    }
    this._releaseRootLock();
    settle(this._flushWaiters);
    this._releaseIdle(true);
    this._emit();
  }
  async _runJob(kind, ctx) {
    const ac = new AbortController();
    this._job = { kind, ac };
    this._stage = kind;
    this._jobLog.push({ kind, at: this._now().toISOString() });
    if (this._jobLog.length > 50) this._jobLog.splice(0, this._jobLog.length - 50);
    const runCtx = { ...ctx, signal: ac.signal };
    this._emit();
    try {
      if (kind === 'full') {
        this._fullDue = false;
        await this._full(runCtx);
      } else if (kind === 'up') {
        await this._up(runCtx);
      } else if (kind === 'down') {
        const seq = this._downSeq;
        try {
          if (this._downQueue.splice(0).includes(ctx.scopeKey)) {
            this._clearRetry();
            await this._down(runCtx, 'list');
          }
        } finally {
          this._downDone = Math.max(this._downDone, seq);
          this._releaseIdle();
        }
      } else {
        const { net, lock } = this._retry;
        const mode = !net.due ? 'lock' : (this._retry.listFailed ? 'list' : 'net');
        net.due = false;
        lock.due = false;
        await this._down(runCtx, mode);
      }
      this._flushStore();
    } catch (e) {
      if (e && (e.code === 'sync_store_corrupt' || e.code === 'sync_store_unreadable')) this._lastError = e.code;
      else if (!ac.signal.aborted) { this._lastError = (e && e.code) ? String(e.code) : 'sync_failed'; this._log(kind, e); }
    } finally {
      this._job = null;
      this._releaseIdle();
      this._flushStore();
      this._emit();
    }
  }
  _stale(ctx) { return !!(ctx.signal && ctx.signal.aborted) || ctx.scopeKey !== this._key; }

  // ── 重试 ────────────────────────────────────────────────────────
  _scheduleRetry(kind) {
    const r = this._retry[kind];
    if (r.timer) return;
    const delay = kind === 'lock' ? this._lockRetryMs : this._netRetryMs;
    r.delay = Math.min(r.delay * 2, r.max);
    r.timer = later(() => { r.timer = null; r.due = true; this._kick(); }, delay);
  }
  _clearRetry() {
    for (const r of [this._retry.net, this._retry.lock]) {
      if (r.timer) clearTimeout(r.timer);
      Object.assign(r, { timer: null, due: false, delay: r.base });
    }
    this._retry.listFailed = false;
  }
  _clearPushRetry(rel) {
    for (const [r, x] of this._pushRetry) {
      if (rel && r !== rel) continue;
      clearTimeout(x.timer);
      this._pushRetry.delete(r);
    }
  }

  // ── 文件监听：显式启用且配置 watch 才装 ─────────────────────────
  _watchRoot(ctx) {
    this._unwatch();
    if (!ctx || ctx.watch !== true || !ctx.root) return;
    try {
      this._watcher = this._watch(ctx.root, { recursive: true }, (_ev, name) => this._onFsEvent(name));
      this._watcher.on('error', () => { this._lastError = 'sync_watch_failed'; });
    } catch (e) {
      this._lastError = 'sync_watch_failed';
      this._log('watch', e);
    }
  }
  _unwatch() {
    if (this._watcher) {
      try { this._watcher.close(); } catch (_) { /* ignore */ }
      this._watcher = null;
    }
    for (const t of this._debounce.values()) clearTimeout(t);
    this._debounce.clear();
  }
  _onFsEvent(name) {
    const sk = this._sk;
    const rel = name ? String(name).split(path.sep).join('/') : '';
    if (!sk || !rel) return;
    let rec;
    try { rec = this._store.get(sk, rel); } catch (e) { this._noteStoreError(e); return; }
    if (!rec) return;
    clearTimeout(this._debounce.get(rel));
    this._debounce.set(rel, later(() => {
      this._debounce.delete(rel);
      if (this._sk !== sk || this._locked(rel)) return;
      this._upSet.add(rel);
      this._kick();
    }, this._debounceMs));
  }

  // ── 每文件 claim ────────────────────────────────────────────────
  _locked(rel) { return !!(this._cur && this._cur.rel === rel); }
  _claim(rel) {
    let end;
    const done = new Promise((r) => { end = r; });
    const ac = new AbortController();
    this._cur = { rel, ac, done, end };
    const jobSignal = this._job ? this._job.ac.signal : null;
    return { signal: jobSignal ? AbortSignal.any([jobSignal, ac.signal]) : ac.signal, rel };
  }
  _unclaim(claim) {
    if (this._cur && this._cur.rel === claim.rel) {
      const c = this._cur;
      this._cur = null;
      c.end();
    }
  }
  _releaseIdle(all) {
    const keep = [];
    for (const w of this._idleWaiters) {
      if (all || w.seq <= this._downDone) w.resolve(); else keep.push(w);
    }
    this._idleWaiters = keep;
  }

  // ── 下行 ────────────────────────────────────────────────────────
  async _down(ctx, mode) {
    const { sk } = ctx;
    const store = this._store;
    const snap = { ...store.files(sk) };
    let rows = [];
    let cursor = null;
    if (mode === 'list') {
      try {
        const since = store.cursor(sk);
        const tracked = Object.keys(snap);
        const j = await this._post(ctx, 'changes', since == null ? { tracked } : { since, tracked });
        cursor = j.cursor ?? null;
        rows = (j.files || []).map((f) => ({ relpath: f.relpath || '', etag: wsfetch.normEtag(f.etag), output: !!f.output }));
        this._retry.listFailed = false;
      } catch (e) {
        if (this._stale(ctx)) return;
        this._log('changes', e);
        this._retry.listFailed = true;
        this._lastOutcome = 'partial';
        this._scheduleRetry('net');
        return;
      }
    }
    if (this._stale(ctx)) return;
    const pending = store.pending(sk);
    const want = new Map();
    if (mode === 'lock') {
      for (const rel of this._lockedUrls.keys()) if (rel in pending) want.set(rel, pending[rel]);
    } else {
      for (const r of planDownloads(rows, snap)) want.set(r.relpath, r.etag);
      for (const [rel, etag] of Object.entries(pending)) if (!want.has(rel)) want.set(rel, etag);
    }
    let urls;
    if (mode === 'lock') {
      urls = this._lockedUrls;
    } else if (want.size) {
      try {
        urls = await this._urls(ctx, [...want.keys()]);
      } catch (e) {
        if (this._stale(ctx)) return;
        this._log('download-urls', e);
        for (const [rel, etag] of want) store.setPending(sk, rel, etag);
        if (mode === 'list') store.setCursor(sk, cursor);
        this._lastOutcome = 'partial';
        this._flushStore();
        this._scheduleRetry('net');
        return;
      }
      this._lockedUrls.clear();
    } else {
      urls = new Map();
    }
    const failed = { net: false, lock: false };
    for (const [rel, etag] of want) {
      if (this._upSet.size) await this._up(ctx);
      if (this._stale(ctx)) return;
      if (!this._inAllowedPaths(ctx, rel)) continue;
      const u = urls.get(rel);
      if (!u) { store.setPending(sk, rel, etag); failed.net = true; continue; }
      if (!u.url) { store.setPending(sk, rel, null); continue; }
      const r = await this._downOne(ctx, rel, u, snap[rel]);
      if (r === 'locked') { this._lockedUrls.set(rel, u); failed.lock = true; } else this._lockedUrls.delete(rel);
      if (r === 'failed' || r === 'later') failed.net = true;
    }
    if (this._stale(ctx)) return;
    if (mode === 'list') store.setCursor(sk, cursor);
    for (const kind of ['net', 'lock']) {
      if (failed[kind]) this._scheduleRetry(kind);
      else if (mode !== 'lock' || kind === 'lock') this._retry[kind].delay = this._retry[kind].base;
    }
    if (failed.lock || this._held.size) this._lastOutcome = 'waiting';
    else if (failed.net) this._lastOutcome = 'partial';
    else this._lastOutcome = 'ok';
    this._flushStore();
  }

  async _downOne(ctx, rel, u, snapRec) {
    const store = this._store;
    const { sk } = ctx;
    const claim = this._claim(rel);
    const signal = claim.signal;
    try {
      const s = store.get(sk, rel);
      if (JSON.stringify(s) !== JSON.stringify(snapRec)) { store.setPending(sk, rel, u.etag); return 'later'; }
      if (s && s.etag && wsfetch.normEtag(s.etag) === wsfetch.normEtag(u.etag)) {
        this._dropHeld(rel);
        store.setPending(sk, rel, null);
        return 'ok';
      }
      const abs = path.resolve(ctx.root, rel);
      const st = await this._fsp.stat(abs).catch(() => null);
      const exists = !!st && st.isFile();
      const edited = async (p, pst) => !!s && !!s.hash && (await wsfetch.localHash(p, pst, s).catch(() => '')) !== s.hash;
      const compare = (exists && !(s && s.etag)) || (exists && await edited(abs, st));
      const localBeforeBuf = compare ? await this._fsp.readFile(abs).catch(() => null) : null;
      const res = await this._download(ctx.root, { relpath: rel, url: u.url, etag: u.etag }, { compare, signal });
      if (res === 'locked') { store.setPending(sk, rel, u.etag); return 'locked'; }
      if (signal.aborted || this._stale(ctx)) return 'later';
      store.setPending(sk, rel, null);
      if (!res) return 'skip';
      store.set(sk, rel, res.rec);
      const bst = res.backup && await this._fsp.stat(res.backup).catch(() => null);
      const modified = !!bst && await edited(res.backup, bst).catch(() => true);
      if (res.backup && compare) {
        const conflictRec = {
          choice: null,
          reason: modified ? 'both_modified' : 'same_name_different_content',
          backupPath: res.backup,
          remotePath: abs,
          etag: u.etag,
          localHash: localBeforeBuf ? wsfetch.hashBuffer(localBeforeBuf) : null,
          remoteHash: res.rec.hash,
          at: this._now().toISOString(),
        };
        if (typeof store.setConflict === 'function') store.setConflict(sk, rel, conflictRec);
        this._stage = 'conflict';
        try {
          this._onConflict({ relPath: rel, localBackup: res.backup, remotePath: abs, etag: u.etag, sk, reason: conflictRec.reason });
        } catch (_) { /* ignore */ }
        this._notify({
          title: '同步冲突：已保留双版本待裁决',
          body: `「${path.basename(rel)}」本地版本已备份至「${path.relative(ctx.root, res.backup)}」，云端版本位于「${path.relative(ctx.root, abs)}」；请选择保留版本。`,
          relPath: rel,
          localBackup: res.backup,
          remotePath: abs,
          conflict: true,
        });
      } else if (res.backup && (modified || !(s && s.hash))) {
        this._notify({
          title: modified ? '本地修改已另存为备份' : '本地文件已另存为备份',
          body: `「${path.basename(rel)}」${modified ? '在本地有修改' : '本地原有一份不同的同名文件'}，`
            + `已另存到「${path.relative(ctx.root, res.backup)}」，原文件已更新为云端新版。`,
          relPath: rel,
          localBackup: res.backup,
          remotePath: abs,
        });
      }
      return 'ok';
    } catch (e) {
      if (signal.aborted || this._stale(ctx)) return 'later';
      this._log('download', rel, e);
      if (e && e.code === 'backup_failed') {
        this._lastError = 'backup_failed';
        this._lastOutcome = 'partial';
        this._notify({
          title: '备份失败，未覆盖本地文件',
          body: `「${path.basename(rel)}」备份目录不可写或复制失败（${e.cause?.code || e.message}），已保留待同步项。`,
          code: 'backup_failed',
          relPath: rel,
        });
      }
      store.setPending(sk, rel, u.etag);
      return 'failed';
    } finally {
      this._unclaim(claim);
    }
  }

  async _prune(ctx) {
    const { sk, root } = ctx;
    const gone = [];
    for (const rel of Object.keys(this._store.files(sk))) {
      if (!await this._fsp.stat(path.resolve(root, rel)).catch(() => null)) gone.push(rel);
    }
    if (!gone.length) return;
    const urls = await this._urls(ctx, gone);
    for (const rel of gone) {
      const u = urls.get(rel);
      if (u && !u.etag) {
        this._store.set(sk, rel, null);
        this._store.setPending(sk, rel, null);
      }
    }
  }

  async _post(ctx, api, body) {
    const url = `${ctx.origin}/api/workspace/${api}`;
    const headers = { 'content-type': 'application/json', ...(ctx.headers || {}), 'X-workspace-sync-Workspace': ctx.workspaceId || '' };
    const res = await this._transport.fetch(url, {
      method: 'POST', headers, body: JSON.stringify(body), signal: ctx.signal, redirect: 'error',
    });
    if (!res.ok) throw new Error(`workspace ${api} HTTP ${res.status}`);
    return res.json();
  }

  async _urls(ctx, rels) {
    const j = await this._post(ctx, 'download-urls', { relpaths: rels });
    return new Map((j.files || []).map((f) => [f.relpath, { url: f.url || '', etag: wsfetch.normEtag(f.etag) }]));
  }

  // ── 上行 ────────────────────────────────────────────────────────
  async _up(ctx, rels) {
    let waiters = [];
    if (!rels) {
      rels = [...this._upSet];
      waiters = this._flushWaiters.splice(0);
      this._upSet.clear();
    }
    try {
      for (const rel of rels) {
        if (this._stale(ctx)) return;
        if (!this._inAllowedPaths(ctx, rel)) continue;
        await this._pushOne(ctx, rel);
      }
    } finally {
      settle(waiters);
      if (!this._stale(ctx) && !this._pushRetry.size) this._lastOutcome = 'ok';
    }
  }

  async _pushOne(ctx, rel) {
    const claim = this._claim(rel);
    const signal = claim.signal;
    let stamp = '';
    let failed = false;
    try {
      const rec = this._store.get(ctx.sk, rel);
      if (!rec || !rec.etag || !rec.hash) return;
      const abs = path.resolve(ctx.root, rel);
      const st = await this._fsp.stat(abs).catch(() => null);
      if (!st || !st.isFile() || st.size > MAX_SYNC_BYTES) return;
      if (st.mtimeMs === rec.mtimeMs && st.size === rec.size) return;
      stamp = `${st.mtimeMs}:${st.size}`;
      const hash = await wsfetch.hashFile(abs).catch(() => '');
      if (!hash || signal.aborted) return;
      const local = { mtimeMs: st.mtimeMs, size: st.size, hash };
      if (hash === rec.hash) { this._store.set(ctx.sk, rel, { ...rec, ...local }); return; }
      const allowed = await this._checkAuthorize(ctx, rel);
      if (!allowed) {
        this._store.setPending(ctx.sk, rel, rec.etag || 'pending-auth');
        this._flushStore();
        this._lastError = 'OUTBOUND_DENIED';
        this._lastOutcome = 'partial';
        this._notify({ title: '出站未授权，已保留待同步项', body: `「${path.basename(rel)}」未获出站授权，未发送且已保留待同步。`, code: 'OUTBOUND_DENIED', relPath: rel });
        failed = true;
        return;
      }
      const etag = await this._upload(ctx, { rel, abs, st }, { ifCloudEtag: rec.etag, signal });
      if (signal.aborted || this._stale(ctx)) return;
      if (etag === null) {
        this._store.set(ctx.sk, rel, null);
        this._store.setPending(ctx.sk, rel, null);
      } else if (etag === '') {
        // 云端 ETag 已变化（两端各改）：不静默覆盖，记录冲突待用户裁决
        this._store.setPending(ctx.sk, rel, rec.etag || 'conflict');
        if (typeof this._store.setConflict === 'function') {
          this._store.setConflict(ctx.sk, rel, {
            choice: null,
            reason: 'both_modified',
            backupPath: abs,
            remotePath: abs,
            etag: rec.etag,
            localHash: hash,
            remoteHash: null,
            at: this._now().toISOString(),
          });
        }
        this._stage = 'conflict';
        this._lastOutcome = 'partial';
        try { this._onConflict({ relPath: rel, localBackup: abs, remotePath: abs, etag: rec.etag, sk: ctx.sk, reason: 'both_modified' }); } catch (_) { /* ignore */ }
        this._notify({ title: '同步冲突：两端均有修改', body: `「${path.basename(rel)}」本地与云端均已修改，未覆盖云端，请裁决。`, relPath: rel, conflict: true });
      } else if (etag) {
        this._store.set(ctx.sk, rel, { ...local, etag });
        this._store.setPending(ctx.sk, rel, null);
      }
    } catch (e) {
      this._log('push', rel, e);
      failed = !!stamp && !signal.aborted && !this._stale(ctx);
      if (e && e.code === 'PUT_IF_MATCH_FAILED') {
        this._lastError = 'PUT_IF_MATCH_FAILED';
        this._lastOutcome = 'partial';
        this._store.setPending(ctx.sk, rel, 'if-match-failed');
        this._flushStore();
        this._notify({ title: '上传版本校验失败（If-Match）', body: `「${path.basename(rel)}」远端版本已变动，未覆盖远端。`, code: 'PUT_IF_MATCH_FAILED', relPath: rel });
      } else if (e && e.code === 'OUTBOUND_DENIED') {
        this._lastError = 'OUTBOUND_DENIED';
        this._lastOutcome = 'partial';
        this._store.setPending(ctx.sk, rel, 'pending-auth');
        this._flushStore();
      } else if (failed) this._pushFailed(rel, stamp, e);
    } finally {
      if (!failed) this._clearPushRetry(rel);
      this._unclaim(claim);
    }
  }

  _pushFailed(rel, stamp, e) {
    const prev = this._pushRetry.get(rel);
    const same = !!prev && prev.stamp === stamp;
    if (prev) clearTimeout(prev.timer);
    const delay = same ? Math.min(prev.delay * 2, NET_RETRY_MAX_MS) : this._netRetryMs;
    const timer = later(() => { this._upSet.add(rel); this._kick(); }, delay);
    const told = same && prev.told;
    this._pushRetry.set(rel, { stamp, delay, timer, told: told || !!(e && e.code === 'QUOTA') });
    this._lastOutcome = 'partial';
    if (!told && e && e.code === 'QUOTA') {
      this._notify({ title: '云端存储空间不足', body: `「${path.basename(rel)}」的修改没有同步上去，清理出空间后会自动重试。` });
    }
  }

  async _presign(ctx, relpath, fileSize, contentType, signal) {
    const url = `${ctx.origin}/api/workspace/presign`;
    const res = await this._transport.fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(ctx.headers || {}), 'X-workspace-sync-Workspace': ctx.workspaceId || '' },
      body: JSON.stringify({ relpath, file_size: fileSize, content_type: contentType }),
      signal, redirect: 'error',
    });
    if (res.status === 413) throw Object.assign(new Error('云端存储空间不足'), { code: 'QUOTA' });
    if (!res.ok) throw new Error('ws presign HTTP ' + res.status);
    return res.json();
  }

  async _upload(ctx, j, { ifCloudEtag, signal } = {}) {
    const contentType = guessType(j.rel);
    const pj = await this._presign(ctx, j.rel, j.st.size, contentType, signal);
    if (ifCloudEtag) {
      if (pj.etag == null) throw new Error('云端版本暂时查不到');
      if (!pj.etag) return null;
      if (wsfetch.normEtag(pj.etag) !== wsfetch.normEtag(ifCloudEtag)) return '';
    }
    if (signal && signal.aborted) throw abortError();
    const putAllowed = await this._checkAuthorize(ctx, j.rel);
    if (!putAllowed) {
      throw Object.assign(new Error(`出站未授权，拒绝 PUT：${j.rel}`), { code: 'OUTBOUND_DENIED', status: 403 });
    }
    let last = 0;
    let put;
    const pre = await this._fsp.stat(j.abs).catch(() => null);
    try {
      put = await this._transport.put(pj.put_url, j.abs, j.st.size, pj.content_type || contentType,
        (sent, total) => {
          if (Date.now() - last < 500) return;
          last = Date.now();
          this._onProgress(`正在上传「${path.basename(j.rel)}」（${sent} / ${total}）`);
        }, signal, { ifMatch: ifCloudEtag ? wsfetch.normEtag(ifCloudEtag) : (pj.etag ? wsfetch.normEtag(pj.etag) : undefined) });
    } catch (e) {
      const msg = String((e && e.message) || '');
      if ((e && (e.status === 412 || e.code === 'PUT_IF_MATCH_FAILED')) || /\b412\b/.test(msg)) {
        throw Object.assign(new Error('PUT If-Match 版本冲突（HTTP 412）'), { code: 'PUT_IF_MATCH_FAILED', status: 412, cause: e });
      }
      throw e;
    } finally {
      if (last) this._onProgress('');
    }
    const post = await this._fsp.stat(j.abs).catch(() => null);
    if (!put || !put.etag) throw new Error('PUT 未返回 ETag（不当作已同步）');
    if (post && pre && (post.size !== pre.size || Math.round(post.mtimeMs) !== Math.round(pre.mtimeMs))) {
      throw new Error('文件在上传过程中变了');
    }
    if (pj.file_id) {
      try {
        const res = await this._transport.fetch(`${ctx.origin}/api/files/${encodeURIComponent(pj.file_id)}/overwrite-confirm`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(ctx.headers || {}) },
          body: JSON.stringify({ conversation_id: ctx.workspaceId || '', size: put.size }),
          signal, redirect: 'error',
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
      } catch (e) {
        this._log('overwrite-confirm', j.rel, e);
      }
    }
    return put.etag;
  }

  async _full(ctx) {
    await this._walkTree(ctx.root);
    let tracked = [];
    try { tracked = Object.keys(this._store.files(ctx.sk)); } catch (e) { this._noteStoreError(e); throw e; }
    await this._up(ctx, tracked);
    if (this._stale(ctx)) return;
    await this._down(ctx, 'list');
    if (!this._stale(ctx)) await this._prune(ctx).catch((e) => this._log('prune', e));
  }

  async _walkTree(root) {
    const out = [];
    const walk = async (absDir, relDir) => {
      if (out.length >= MAX_TREE_ENTRIES) return;
      let ents = [];
      try { ents = await this._fsp.readdir(absDir, { withFileTypes: true }); } catch (_) { return; }
      for (const ent of ents) {
        if (out.length >= MAX_TREE_ENTRIES) return;
        const name = ent.name;
        const abs = path.join(absDir, name);
        if (TMP_RE.test(name) && ent.isFile()) {
          if (!this._tmps.has(abs)) await this._fsp.unlink(abs).catch(() => {});
          continue;
        }
        if (name.startsWith('.') || SKIP_DIRS.has(name)) continue;
        const rel = relDir ? `${relDir}/${name}` : name;
        if (ent.isDirectory()) await walk(abs, rel);
        else if (ent.isFile()) {
          try {
            const st = await this._fsp.stat(abs);
            if (st.size <= MAX_SYNC_BYTES) out.push({ relpath: rel, size: st.size, mtimeMs: st.mtimeMs });
          } catch (_) { /* skip */ }
        }
      }
    };
    await walk(root, '');
    return out;
  }

  // ── 远端文件落到本地（含 held）─────────────────────────────────
  async _download(root, r, { compare = false, signal } = {}) {
    const _fsp = this._fsp;
    const safe = sanitizeRelpath(r.relpath);
    const etag = wsfetch.normEtag(r.etag);
    if (!safe || !r.url) return null;
    const rootAbs = path.resolve(root);
    const dest = path.resolve(rootAbs, safe);
    if (!dest.startsWith(rootAbs + path.sep) || !realpathGuard(rootAbs, dest)) return null;
    if (signal && signal.aborted) throw abortError();
    const cur0 = await _fsp.stat(dest).catch(() => null);
    if (cur0 && !cur0.isFile()) return null;
    const held = this._held.get(safe);
    if (held && held.etag !== etag) this._dropHeld(safe);
    const keep = held && held.etag === etag ? held : null;
    let tmp = keep ? keep.tmp : '';
    let backup = keep ? (keep.backup || '') : '';
    let buf = null;
    if (tmp) {
      // 同 ETag 重试：只读本地已下好的临时文件，不发起下载请求
      buf = await _fsp.readFile(tmp).catch(() => null);
      if (!buf) { this._dropHeld(safe); tmp = ''; backup = ''; }
    }
    if (!tmp) {
      try {
        tmp = path.join(path.dirname(dest), `.dl.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}`);
        this._tmps.add(tmp);
        await _fsp.mkdir(path.dirname(dest), { recursive: true });
        let u;
        try { u = new URL(r.url); } catch (_) { throw new Error('download URL 非法'); }
        if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('download protocol rejected');
        if (signal && signal.aborted) throw abortError();
        const res = await this._transport.fetch(r.url, { signal, redirect: 'error' });
        if (!res.ok) throw new Error('download HTTP ' + res.status);
        buf = Buffer.from(await res.arrayBuffer());
        if (signal && signal.aborted) throw abortError();
        await _fsp.writeFile(tmp, buf);
      } catch (e) {
        this._dropHeld(safe, tmp);
        throw e;
      }
    }
    if (signal && signal.aborted) { this._dropHeld(safe, tmp); throw abortError(); }
    const finish = (keptBackup) => {
      this._held.delete(safe);
      this._tmps.delete(tmp);
      this._lockNotified.delete(safe);
      return { rec: null, backup: keptBackup, tmp, buf };
    };
    const lockHeld = (code, bkp) => {
      this._held.set(safe, { tmp, etag, backup: bkp || '', code });
      if (this._lockNotified.get(safe) !== etag) {
        this._lockNotified.set(safe, etag);
        this._notify({
          title: '文件正被打开，暂未更新',
          body: `「${path.basename(dest)}」有新版本，关闭该文件后会自动更新（旧版会另存为备份）。`,
        });
      }
      return 'locked';
    };
    if (compare) {
      const cur = await _fsp.readFile(dest).catch(() => null);
      if (cur && cur.equals(buf)) {
        await _fsp.unlink(tmp).catch(() => {});
        const f = finish('');
        const st = await _fsp.stat(dest);
        return { rec: { mtimeMs: st.mtimeMs, size: st.size, hash: wsfetch.hashBuffer(buf), etag }, backup: '' };
      }
    }
    // 先把旧版复制到 .workspace-sync-backup（保留到换上新版之前），再以 rename 原子替换目标。
    // rename 覆盖被独占句柄占住的目标在 Windows 报 EBUSY/EPERM/EACCES → 挂 held，等释放后只重试改名。
    const destExists = await _fsp.stat(dest).then(() => true, () => false);
    if (destExists && (!backup || !await _fsp.stat(backup).then(() => true, () => false))) {
      backup = compare
        ? _conflictBackupPath(rootAbs, safe, this._now())
        : path.join(rootAbs, BACKUP_DIR, `${safe}.${backupStamp(this._now())}`);
      try {
        await _fsp.mkdir(path.dirname(backup), { recursive: true });
        await _fsp.copyFile(dest, backup, 1);   // COPYFILE_EXCL
      } catch (e) {
        const isBackupDirErr = compare || e.code === 'EROFS' || (e.path && String(e.path).includes(BACKUP_DIR));
        if (!isBackupDirErr && LOCKED_CODES.has(e.code)) return lockHeld(e.code, '');
        this._dropHeld(safe, tmp);
        throw Object.assign(new Error(`备份失败（${e.code || 'io_error'}）：未覆盖本地文件`), { code: 'backup_failed', cause: e });
      }
    }
    if (signal && signal.aborted) { this._dropHeld(safe, tmp); throw abortError(); }
    try {
      await _fsp.rename(tmp, dest);
    } catch (e) {
      if (LOCKED_CODES.has(e.code)) return lockHeld(e.code, backup);
      this._dropHeld(safe, tmp);
      throw e;
    }
    const doneRec = finish(backup);
    const st = await _fsp.stat(dest);
    return { rec: { mtimeMs: st.mtimeMs, size: st.size, hash: wsfetch.hashBuffer(doneRec.buf), etag }, backup: doneRec.backup };
  }

  /** P12-W83：用户逐条裁决冲突（local / remote / rollback），可从备份回滚且保留回滚副本。 */
  async resolveConflict(relPath, choice) {
    const ctx = this._ctx() || this._scope();
    if (!ctx || !ctx.root) throw Object.assign(new Error('同步范围未就绪'), { code: 'sync_unavailable', status: 503 });
    const sk = this._sk || `${ctx.profileId || 'profile'}/${ctx.workspaceId || 'workspace'}`;
    const safe = sanitizeRelpath(relPath);
    if (!safe) throw Object.assign(new Error('冲突路径非法'), { code: 'conflict_path_invalid', status: 400 });
    const normChoice = choice === 'keep_local' ? 'local' : choice === 'keep_remote' ? 'remote' : choice;
    if (!['local', 'remote', 'rollback'].includes(normChoice)) {
      throw Object.assign(new Error(`不支持的冲突裁决选项: ${choice}`), { code: 'conflict_choice_invalid', status: 400 });
    }
    const rec = typeof this._store.getConflict === 'function' ? this._store.getConflict(sk, safe) : null;
    if (!rec) throw Object.assign(new Error(`未找到冲突记录: ${safe}`), { code: 'conflict_not_found', status: 404 });
    const rootAbs = path.resolve(ctx.root);
    const dest = path.resolve(rootAbs, safe);
    if (!dest.startsWith(rootAbs + path.sep) || !realpathGuard(rootAbs, dest)) {
      throw Object.assign(new Error('目标路径越界'), { code: 'conflict_path_invalid', status: 400 });
    }
    const _fsp = this._fsp;
    const nowIso = this._now().toISOString();
    if (normChoice === 'remote') {
      this._store.setConflict(sk, safe, { ...rec, choice: 'remote', rollbackPath: rec.rollbackPath || rec.backupPath, resolvedAt: nowIso });
      this._store.setPending(sk, safe, null);
      this._flushStore();
      this._emit();
      return { ok: true, relPath: safe, choice: 'remote', activePath: dest, backupPath: rec.backupPath, rollbackPath: rec.rollbackPath || rec.backupPath };
    }
    const srcBackup = normChoice === 'rollback' ? (rec.rollbackPath || rec.backupPath) : rec.backupPath;
    if (!srcBackup || !await _fsp.stat(srcBackup).then(() => true, () => false)) {
      throw Object.assign(new Error(`备份文件缺失，无法执行 ${normChoice}`), { code: 'conflict_backup_missing', status: 409 });
    }
    let rollbackPath = rec.rollbackPath || srcBackup;
    if (normChoice === 'local' && await _fsp.stat(dest).then(() => true, () => false)) {
      const ext = path.extname(safe);
      const stem = ext ? safe.slice(0, -ext.length) : safe;
      rollbackPath = path.join(rootAbs, BACKUP_DIR, `${stem}.rollback-${backupStamp(this._now())}${ext}`);
      await _fsp.mkdir(path.dirname(rollbackPath), { recursive: true });
      await _fsp.copyFile(dest, rollbackPath, 1);
    }
    const tmp = path.join(path.dirname(dest), `.dl.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}`);
    const data = await _fsp.readFile(srcBackup);
    await _fsp.mkdir(path.dirname(dest), { recursive: true });
    await _fsp.writeFile(tmp, data);
    await _fsp.rename(tmp, dest);
    const st = await _fsp.stat(dest);
    const hash = wsfetch.hashBuffer(data);
    this._store.set(sk, safe, { mtimeMs: st.mtimeMs, size: st.size, hash, etag: rec.etag || null });
    this._store.setPending(sk, safe, null);
    this._store.setConflict(sk, safe, {
      ...rec,
      choice: normChoice === 'rollback' ? null : 'local',
      rollbackPath,
      ...(normChoice === 'rollback' ? { rolledBackAt: nowIso } : { resolvedAt: nowIso }),
    });
    this._flushStore();
    this._emit();
    return { ok: true, relPath: safe, choice: normChoice, activePath: dest, backupPath: rec.backupPath, rollbackPath };
  }

  /** 删掉下好了还没换上的临时文件；rel 不给 = 全部 */
  _dropHeld(rel, tmp) {
    const drop = (t) => {
      this._tmps.delete(t);
      this._fsp.unlink(t).catch(() => {});
    };
    if (tmp) drop(tmp);
    for (const [r, h] of [...this._held]) {
      if (rel && r !== rel) continue;
      if (h.tmp !== tmp) drop(h.tmp);
      if (h.backup) this._fsp.unlink(h.backup).catch(() => {});
      this._held.delete(r);
      this._lockNotified.delete(r);
    }
    if (rel && !this._held.has(rel)) this._lockNotified.delete(rel);
  }
}

function backupPath(root, rel, now) {
  return path.join(root, BACKUP_DIR, `${rel}.${backupStamp(now || new Date())}`);
}

module.exports = { WorkspaceSync, SyncStore, backupPath, NO_ROOT, _conflictBackupPath, _activeRootLocks };
