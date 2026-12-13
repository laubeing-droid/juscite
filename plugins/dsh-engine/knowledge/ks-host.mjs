/**
 * KS 子进程生命周期管理器（#121 批3；研究底稿 docs/internal/KNOWLEDGE-PLUGIN-STUDY-20261124.md
 * §3.5/§3.6「KS 生命周期管理器 ~百行级」）。
 *
 * 职责（票面批3 做-list 逐项对应）：
 *   - spawn：apply() 内拉起 vendored KS（`node ks/win-start.mjs` Windows 直启垫片）
 *     绑 127.0.0.1 回环；行 config → KS env（PORT/KNOWLEDGE_DATA_DIR/KNOWLEDGE_DB_PATH/
 *     LLM_*）。LLM 绑定=业主 U5 决议 2026-11-24「沿用用户在壳设置自填的既有 LLM 配置」
 *     → LLM_MODE=custom + 行 config llm.{baseUrl,apiKey,model,protocol} 原样注入子进程
 *     env（凭据不进 Git，包内零凭据）。
 *   - 探活：就绪握手=垫片 KS_READY_FILE 端口回写 + GET /health 200；运行期
 *     `probe()` 短超时探活；fetch 回环豁免 M21 出站闸（airplane-gate.ts:48 loopback）。
 *   - 具名不可达：子进程退出/未就绪/回环请求失败 → 抛 `knowledge_unreachable:` 前缀
 *     具名错误（模型可见、壳可见、runtime 不倒——宿主管线 per-call 捕获既有）。
 *   - 退役：`stop()` kill 子进程；插件经 ctx.effect 注册为 disposer（宿主 disposeAll
 *     /挂载失败回滚统一消费，host.ts collectShimDisposer 既有链）。
 *
 * 端口：缺省 **0（OS 临时端口）**——研究底稿 §3.5 曾钉 8424，批3 施工具名偏差改
 * 临时端口（行 config port 可钉回固定值）：桌面单机形态 KS 唯一消费者=本插件自身
 * （工具经同进程回环 fetch），固定端口只会带来双实例端口冲突（研究底稿 R1）与并行
 * 探针互踩；对外服务面（批6 壳 UI）走 G2 plugin-api 分派不直连端口。垫片与插件间
 * 握手用 KS_READY_FILE（本仓垫片自有行，非上游面）。
 *
 * KS 不挂载面（装而不用，PROVENANCE 具名）：code-graph、auto-sync、telemetry
 * （无 key no-op）。本文件零上游源改动——只写 env/spawn/HTTP 回环。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { devNull, homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG_ROOT = dirname(fileURLToPath(import.meta.url));
const KS_DIR = join(PKG_ROOT, 'ks');
const KS_ENTRY = join(KS_DIR, 'win-start.mjs');

/** 插件对 KS 的固定租户身份（KS /v3 面要求 x-tdai-service-id 头 + team_id 体字段；
 * 单机单租户，值只须过 KS 白名单 ^[A-Za-z0-9_-]+$）。 */
export const KS_SERVICE_ID = 'juscite';
export const KS_TEAM_ID = 'local';
/** 缺省知识库（wiki）名——ensureWiki 幂等 create（同名 existed 200）。 */
export const DEFAULT_WIKI_NAME = 'juscite-kb';

/** 就绪/探活/退役时限（毫秒）。KS 冷启含 node26 boot + SQLite 打开，批2 烟测量级数秒。 */
const READY_TIMEOUT_MS = 60_000;
const PROBE_TIMEOUT_MS = 2_000;
const STOP_GRACE_MS = 5_000;

/**
 * 行 config → KS 托管配置（缺省全显式；HERO：不做的面不配）。
 * @param {Record<string, unknown>} config 插件行 config（plugins.json entry.config /
 *   mountPackage config；U5：壳设置 LLM 配置经此注入）。
 */
export function normalizeKsConfig(config = {}) {
  const c = config ?? {};
  const dataHome = process.env.DSH_HOME || join(homedir(), '.dsh');
  const dataDir = typeof c.dataDir === 'string' && c.dataDir.trim()
    ? c.dataDir.trim()
    : join(dataHome, 'data', 'dsh-plugins', 'knowledge', 'data');
  const llm = (c.llm && typeof c.llm === 'object') ? c.llm : {};
  const port = Number.isInteger(c.port) && c.port >= 0 ? c.port : 0; // 0 = OS 临时端口（具名偏差，见文件头）
  return {
    port,
    ragEnabled:c.ragEnabled!==false,
    dataDir,
    dbPath: typeof c.dbPath === 'string' && c.dbPath.trim() ? c.dbPath.trim() : join(dataDir, 'knowledge.db'),
    logLevel: typeof c.logLevel === 'string' && c.logLevel.trim() ? c.logLevel.trim() : 'warn',
    // U5 决议：LLM_MODE 恒 custom（沿用用户自填配置直连，不经 proxy 绑定链）
    llm: {
      baseUrl: typeof llm.baseUrl === 'string' ? llm.baseUrl : '',
      apiKey: typeof llm.apiKey === 'string' ? llm.apiKey : '',
      model: typeof llm.model === 'string' && llm.model.trim() ? llm.model.trim() : 'Memory-Model',
      protocol: llm.protocol === 'anthropic' ? 'anthropic' : 'openai',
    },
  };
}

/** 具名不可达错误（模型/壳可见；宿主管线 per-call 上抛不倒进程）。 */
function unreachable(msg) {
  return new Error(`knowledge_unreachable: ${msg}`);
}

/**
 * KS 子进程解释器（批6 具名覆盖点，批3 缺省不变）：缺省 `process.execPath`
 * （批3 钉定；探针态=hermes node，生产打包态=Electron 自身）。环境变量
 * `JUSCITE_KS_NODE` 存在且文件在位时改用之——动机（probe-b14 S 相实证）：
 * vendored better-sqlite3@13.2.0 的 win32 prebuild 在 electron-as-node
 * （Electron 34/node20 ABI）下 `new Database()` dlopen 即 0xC0000005 段错误
 * （同二进制 hermes node26 正常；runtime 自用 12.11.1 同 electron 正常）。
 * 部署态经此覆盖把 KS 子进程钉到统一 node 通道；生产根治（重 pin 版本或随包
 * node 通道）=打包轮/业主拍板另账，本覆盖不改变任何缺省行为。
 */
function ksExecPath() {
  const override = process.env.JUSCITE_KS_NODE;
  if (typeof override === 'string' && override.trim() && existsSync(override.trim())) {
    return override.trim();
  }
  return process.execPath;
}

export class KsHost {
  constructor(cfg, assertOutbound) {
    this.cfg = cfg;
    this.assertOutbound = assertOutbound;
    this.child = undefined;
    this.port = cfg.port; // 临时端口态由就绪握手回填实际绑定值
    this.ready = false;
    this.deadReason = undefined;
    this.readyFile = join(cfg.dataDir, `.ks-ready-${process.pid}-${Date.now()}`);
  }

  /** spawn KS 子进程并等待就绪（垫片端口回写 + /health 200）。失败=具名抛错
   * （宿主 mountRow 捕获 → 该行 failed 其余继续，host.ts:384-389 既有语义）。 */
  async start() {
    if (this.child) throw unreachable('start() called twice');
    mkdirSync(this.cfg.dataDir, { recursive: true });
    rmSync(this.readyFile, { force: true });
    const env = {
      ...Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT', 'PROGRAMFILES', 'ProgramFiles(x86)', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP'].filter(name => process.env[name]).map(name => [name, process.env[name]])),
      // KS bundles dotenv/config. The owning config below is its only source;
      // neither the parent environment nor a source-adjacent .env may supply it.
      DOTENV_CONFIG_PATH: devNull,
      PORT: String(this.cfg.port),
      KNOWLEDGE_DATA_DIR: this.cfg.dataDir,
      KNOWLEDGE_DB_PATH: this.cfg.dbPath,
      LOG_LEVEL: this.cfg.logLevel,
      KS_READY_FILE: this.readyFile,
      // U5（业主 2026-11-24）：KS 的 LLM 绑定=壳设置既有 LLM 配置同源注入，custom 直连
      LLM_MODE: 'custom',
      LLM_PROTOCOL: this.cfg.llm.protocol,
      LLM_BASE_URL: this.cfg.llm.baseUrl,
      LLM_API_KEY: this.cfg.llm.apiKey,
      LLM_MODEL: this.cfg.llm.model,
    };
    console.error(`[juscite-knowledge-phase] spawn-before at=${Date.now()} pid=${process.pid}`);
    const child = spawn(ksExecPath(), [KS_ENTRY], {
      cwd: KS_DIR, // ks/node_modules 外置闭包相对解析（better-sqlite3/@hono/node-server）
      env,
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      windowsHide: true,
    });
    console.error(`[juscite-knowledge-phase] spawn-returned at=${Date.now()} pid=${process.pid} childPid=${child.pid ?? 0}`);
    this.child = child;
    // In the pinned Windows Node build, explicit IPC disconnect can leave the
    // aggregate 'close' event pending after exit=0 and stderr.closed=true.
    // Wait for those two concrete resources instead.
    this.closed = Promise.all([
      new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); }),
      new Promise(resolve => child.stderr.once('close', resolve)),
    ]);
    child.once('error', error => { this.ready = false; this.deadReason = `ks sidecar spawn failed (${error.code || 'unknown'})`; });
    child.on('message', message => {
      if (message?.type === 'juscite-knowledge-phase') {
        if (message.pid === child.pid && Number.isSafeInteger(message.at)
          && ['import-before', 'import-after', 'create-app-after', 'telemetry-after', 'listen'].includes(message.phase)) {
          console.error(`[juscite-knowledge-phase] child-${message.phase} at=${message.at} pid=${process.pid} childPid=${child.pid}`);
        }
        return;
      }
      if (message?.type !== 'juscite-outbound-check' || typeof message.id !== 'string' || typeof message.domain !== 'string') return;
      let allowed = false;
      try {
        if (!this.assertOutbound) throw unreachable('outbound policy unavailable');
        this.assertOutbound(message.domain); allowed = true;
      } catch { allowed = false; }
      if (child.connected) child.send({ type: 'juscite-outbound-result', id: message.id, allowed }, () => {});
    });
    child.stderr?.on('data', () => { /* 排水防背压；KS 自身日志落 LOG_LEVEL 面 */ });
    child.on('exit', (code) => {
      this.ready = false;
      this.deadReason = `ks sidecar exited (pid=${child.pid} code=${code})`;
    });
    const t0 = Date.now();
    let readyFileSeen = false;
    for (;;) {
      if (this.deadReason) throw unreachable(`start failed: ${this.deadReason}`);
      if (existsSync(this.readyFile)) {
        if (!readyFileSeen) {
          readyFileSeen = true;
          console.error(`[juscite-knowledge-phase] ready-file-first-seen at=${Date.now()} pid=${process.pid}`);
        }
        const bound = Number(readFileSync(this.readyFile, 'utf8').trim());
        if (Number.isInteger(bound) && bound > 0) this.port = bound;
      }
      if (this.port > 0 && await this.health()) {
        this.ready = true;
        console.error(`[juscite-knowledge-phase] health-passed at=${Date.now()} pid=${process.pid}`);
        return { pid: child.pid, port: this.port };
      }
      if (Date.now() - t0 > READY_TIMEOUT_MS) {
        throw unreachable(`start timed out after ${READY_TIMEOUT_MS}ms (port=${this.port}, pid=${child.pid})`);
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  /** 运行期探活：/health 短超时；失败即标死（后续调用具名不可达）。 */
  async health() {
    if (!this.child || this.port <= 0) return false;
    try {
      const res = await fetch(`http://127.0.0.1:${this.port}/health`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
      return res.ok;
    } catch {
      return false;
    }
  }

  /** 探活 + 进程面快照（knowledge_status 工具背书）。 */
  async probe() {
    const ok = this.ready && await this.health();
    if (!ok && this.child && !this.child.killed && this.deadReason === undefined) {
      // health 失败但子进程未报退出 → 仍以 health 结论为准（标死但保 pid 供观测）
      if (this.ready) this.deadReason = 'ks sidecar health check failed';
      this.ready = false;
    }
    return { ok, pid: this.child?.pid ?? null, port: this.port, dead: this.deadReason ?? null };
  }

  /** KS /v3 回环请求（POST JSON 信封 {code,message,data}）。回环豁免 M21
   * （airplane-gate.ts:48 loopback 非出站明文）。 */
  async call(path, body) {
    if (!this.ready || !this.child) {
      throw unreachable(`${this.deadReason ?? 'sidecar not ready'} (port=${this.port})`);
    }
    let res;
    try {
      res = await fetch(`http://127.0.0.1:${this.port}/v3${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-tdai-service-id': KS_SERVICE_ID },
        body: JSON.stringify(body ?? {}),
        signal: AbortSignal.timeout(120_000),
        redirect: 'error',
      });
    } catch (err) {
      this.ready = false;
      if (this.deadReason === undefined) this.deadReason = `loopback fetch failed: ${String((err)?.message ?? err)}`;
      throw unreachable(this.deadReason);
    }
    let envelope = null;
    try { envelope = await res.json(); } catch { /* 非 JSON → 走状态码分支 */ }
    if (!res.ok || !envelope || envelope.code !== 0) {
      const msg = envelope?.message ?? `http ${res.status}`;
      const err = new Error(`ks_http_${envelope?.code ?? res.status}: ${msg}`);
      err.ksStatus = res.status;
      throw err;
    }
    return envelope.data;
  }

  /** 幂等取缺省知识库（wiki）：create 同名 existed 200 → wiki_id 稳定。 */
  async ensureWiki(wikiId) {
    if (wikiId) return wikiId;
    const detail = await this.call('/wiki/create', { team_id: KS_TEAM_ID, name: DEFAULT_WIKI_NAME });
    return detail.wiki_id;
  }

  /** 退役：kill 子进程 + 清就绪文件（幂等；插件 ctx.effect disposer 消费）。 */
  async stop() {
    const child = this.child;
    this.ready = false;
    this.child = undefined;
    if (this.deadReason === undefined) this.deadReason = 'stopped by plugin disposer';
    rmSync(this.readyFile, { force: true });
    if (!child) return;
    if (child.exitCode !== null || child.signalCode !== null) { await this.closed; return; }
    if (!child.killed) child.kill();
    const timer = setTimeout(() => { child.kill('SIGKILL'); }, STOP_GRACE_MS);
    try { await this.closed; } finally { clearTimeout(timer); }
  }
}

/** 就绪文件句柄面（探针/观测用；生产插件不消费）。 */
export function ksDir() {
  return KS_DIR;
}
