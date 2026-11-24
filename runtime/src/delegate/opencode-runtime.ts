/**
 * opencode sidecar lifecycle: spawn `opencode serve`, generate config, readiness
 * probe, health, teardown. Facts from docs/archaeology/03 §1.1-1.2.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

export interface SidecarConfig {
  dataDir: string;
  binPath: string;
  /** OpenAI-compatible provider settings (from runtime/.env). */
  providerBaseUrl: string;
  providerApiKey: string;
  providerName: string;
  model: string;
  /** A3+K1 (ROADMAP B7): every model this runtime serves - writeConfig
   * declares ALL of them under the provider (opencode.json models 多条目) so
   * a /model switch can actually re-point a turn at another served entry.
   * Absent (older rigs/probes) -> [model]. */
  models?: string[];
  host?: string;
  preferredPort?: number;
  /** A4/B3: registers the juscite-gui MCP local server (goal/todo/create_plan)
   * in the opencode.json mcp section when present (opencode delegate only). */
  guiMcp?: {
    serverScript: string;
    runtimeUrl: string;
    runtimeToken: string;
    /** A6: mirrors the runtime gate TTL so the MCP long-poll outlives it. */
    approvalTimeoutMs?: number;
  };
  /** B5: model-facing legal-research guidance written into the kernel project
   * rules (primaryLegalSource ladder + research workflow report contract).
   * Never contains credentials - strings are static guidance only. */
  legalGuidance?: string[];
  /** (renamed 2026-11-15, B2-2/A6) the old permissionAsk armed kernel permission
   * knobs and relaxed the static deny list - dropped with the guardrail-inversion
   * fix (see writeConfig notes). approvalPark only widens the kernel-side MCP
   * timeout so a human-adjudication park outlives the approval TTL; it gates
   * NOTHING else. */
  approvalPark?: boolean;
}

export interface SidecarEndpoint {
  baseUrl: string;
  password: string;
  port: number;
}

/** 批3-01 (#3③): officecli 直连注入的落点解析（原版 resolveOfficeCliBinaryPath
 * 的架构翻译，asar-pristine main index.cjs:6423 同链路）：
 *   1. env JUSCITE_OFFICECLI_ROOT = @officecli/officecli 包根（探针/开发显式
 *      指定；JUSCITE_LAW_MIRROR_ROOT 同款 env→运行时聚合口径）；
 *   2. 自动解析 = 本运行时根下 node_modules/@officecli/officecli（dev =
 *      runtime/node_modules/...；打包 = <app.asar.unpacked>/juscite/
 *      node_modules/...，与原版 resolveOfficeCliRoot 同一落点）。
 * 二进制在场（win32 vendor/officecli.exe，其余 vendor/officecli）→
 * command=[二进制, 'mcp']；仅 shim（officecli.js）在场 → command=[execPath,
 * shim, 'mcp']（ELECTRON_RUN_AS_NODE 同 juscite-gui 口径）；两者都缺 =
 * undefined → writeConfig 的 mcp 段不出现 officecli 条目（诚实缺席，绝不
 * 注一个起不来的死 server）。 */
export function officecliMcpEntry(): { officecli: {
  type: 'local';
  command: string[];
  environment: Record<string, string>;
  enabled: true;
  timeout: number;
} } | Record<string, never> {
  const roots: string[] = [];
  const envRoot = process.env.JUSCITE_OFFICECLI_ROOT;
  if (envRoot && envRoot.trim()) roots.push(envRoot.trim());
  // dist/delegate/opencode-runtime.js -> 运行时根（dev=runtime/，打包=<unpacked>/juscite/）
  roots.push(join(fileURLToPath(dirname(import.meta.url)), '..', '..', 'node_modules', '@officecli', 'officecli'));
  for (const root of roots) {
    const binary = join(root, 'vendor', process.platform === 'win32' ? 'officecli.exe' : 'officecli');
    if (existsSync(binary)) {
      return {
        officecli: {
          type: 'local' as const,
          command: [binary, 'mcp'],
          environment: officecliEnv(false),
          enabled: true,
          timeout: 30_000,
        },
      };
    }
    const shim = join(root, 'officecli.js');
    if (existsSync(shim)) {
      return {
        officecli: {
          type: 'local' as const,
          command: [process.execPath, shim, 'mcp'],
          environment: officecliEnv(true),
          enabled: true,
          timeout: 30_000,
        },
      };
    }
  }
  return {};
}

/** officecli 子进程 env（原版 buildOfficeCliJusciteMcpServer 注记同款：SKIP_UPDATE
 * 消后台自更新弹窗源；NO_AUTO_RESIDENT 兜底文件操作不拉常驻服务进程）。 */
function officecliEnv(runAsNode: boolean): Record<string, string> {
  return {
    OFFICECLI_SKIP_UPDATE: '1',
    OFFICECLI_NO_AUTO_RESIDENT: '1',
    ...(runAsNode ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
  };
}

/** Mask credential-shaped material before it enters lastError (SPEC §5 尾部脱敏). */
function redact(s: string): string {
  return s
    .replace(/("(?:api_?key|apikey|key|token|password|secret)"\s*:\s*")[^"]+/gi, '$1[redacted]')
    .replace(/\b(?:sk|key|token)[_-][A-Za-z0-9._-]{12,}\b/gi, '[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._-]{12,}/gi, 'Bearer [redacted]')
    // BH-13 (FIX-13): kv assignment form (env-dump `API_KEY=…`, header `key: …`).
    // Bare `key` joins the keyword set - the prefix rule above already treats
    // it as credential-shaped; over-masking benign stderr text is fail-closed.
    .replace(/(?:api_?key|apikey|key|token|secret)[=:]\s*[^\s"',]{8,}/gi, '[redacted]')
    // BH-13 (FIX-13): URL query pair (`?apikey=…&token=…`)
    .replace(/(?:api_?key|apikey|token)=[^&\s"']{8,}/gi, '[redacted]')
    // BH-13 (FIX-13): zhipu hex.secret form (`<hex>.<alnum>`; real keys carry
    // a 32-hex head, synthetic markers 16-hex/14-alnum tails - {16,}/{12,}
    // covers both)
    .replace(/\b[0-9a-f]{16,}\.[A-Za-z0-9]{12,}\b/g, '[redacted]');
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

export class OpencodeSidecar {
  private proc?: ChildProcess;
  private password?: string;
  private endpoint?: SidecarEndpoint;
  private state: 'stopped' | 'starting' | 'ready' | 'unavailable' = 'stopped';
  private starting?: Promise<SidecarEndpoint>;
  private lastError = '';
  private generation = 0;

  constructor(private cfg: SidecarConfig) {}

  /**
   * BH-09 (FIX-09): lifecycle hook for dependents (OpencodeClient). Every
   * (re)spawn draws a fresh port+password, so anything that cached the old
   * endpoint is dead weight the moment this process exits - the handler must
   * drop it right here, not on the next lucky call.
   */
  private exitHandlers = new Set<() => void>();
  onExit(handler: () => void): void {
    this.exitHandlers.add(handler);
  }

  getState() {
    return this.state;
  }
  getEndpoint(): SidecarEndpoint | undefined {
    return this.state === 'ready' ? this.endpoint : undefined;
  }
  /** Kernel identity reported by /global/health (baseline check aid). */
  kernelVersion?: string;

  static resolveBin(explicit?: string): string {
    if (explicit && existsSync(explicit)) return explicit;
    // packaged layout (arch04 §4): shell spawns this runtime via the Electron
    // binary (ELECTRON_RUN_AS_NODE), so execPath = <app-dir>/Juscite.exe and
    // the kernel mount lives at <app-dir>/resources/app/bin/opencode.exe
    const packaged = join(dirname(process.execPath), 'resources', 'app', 'bin', 'opencode.exe');
    if (existsSync(packaged)) return packaged;
    // dev layout: <runtime root>/vendor/opencode/package/bin/opencode.exe
    // runtime root = dist/../.. when compiled (dist/delegate/.. -> runtime/)
    let dir = join(import.meta.dirname ?? '.');
    for (let i = 0; i < 6; i++) {
      const candidate = join(dir, 'vendor', 'opencode', 'package', 'bin', 'opencode.exe');
      if (existsSync(candidate)) return candidate;
      dir = join(dir, '..');
    }
    throw new Error(
      'opencode.exe not found: set JUSCITE_OPENCODE_BIN or place vendor/opencode/package/bin/opencode.exe',
    );
  }

  async ensureReady(timeoutMs = 30_000): Promise<SidecarEndpoint> {
    if (this.state === 'ready' && this.endpoint) return this.endpoint;
    if (this.state === 'starting' && this.starting) return this.starting;
    const starting = this.start(timeoutMs);
    this.starting = starting;
    return starting;
  }

  private async start(timeoutMs: number): Promise<SidecarEndpoint> {
    this.generation++;
    const gen = this.generation;
    this.state = 'starting';

    // XDG quarantine - all kernel state inside our data dir
    const xdg = (name: string) => {
      const p = join(this.cfg.dataDir, 'opencode-runtime', name);
      mkdirSync(p, { recursive: true });
      return p;
    };
    const configDir = xdg('config');
    const configPath = join(this.cfg.dataDir, 'opencode', 'opencode.json');
    mkdirSync(join(this.cfg.dataDir, 'opencode'), { recursive: true });
    this.writeConfig(configPath);
    this.writeAgentRules(configDir);

    const port = this.cfg.preferredPort ?? (await freePort());
    this.password = randomBytes(16).toString('base64url');

    const proc = spawn(
      this.cfg.binPath,
      ['serve', '--hostname', this.cfg.host ?? '127.0.0.1', '--port', String(port)],
      {
        cwd: configDir, // instance dir; .opencode/agent under cwd is auto-loaded
        env: {
          ...process.env,
          XDG_CONFIG_HOME: configDir,
          XDG_DATA_HOME: xdg('data'),
          XDG_CACHE_HOME: xdg('cache'),
          XDG_STATE_HOME: xdg('state'),
          OPENCODE_CONFIG: configPath,
          OPENCODE_SERVER_PASSWORD: this.password!,
          // the kernel interpolates {env:JUSCITE_PROVIDER_API_KEY} from the
          // config - no plaintext key at rest in <dataDir>/opencode/opencode.json
          JUSCITE_PROVIDER_API_KEY: this.cfg.providerApiKey,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );
    this.proc = proc;
    // kernel stdout is talkative and has no consumer: an unread 64KB pipe
    // buffer would stall the sidecar - drain and discard
    proc.stdout?.resume();
    proc.stderr?.on('data', (d) => {
      // BH-13 (FIX-13): rolling append, not per-chunk overwrite - a crash dump
      // split across chunks keeps its head instead of keeping only the last
      // fragment; tail-truncate bounds the buffer.
      this.lastError = (this.lastError + redact(String(d))).slice(-4096);
    });
    proc.on('exit', (code) => {
      if (gen === this.generation) {
        this.state = 'unavailable';
        this.lastError = redact(`sidecar exited code=${code} ${this.lastError.slice(-512)}`);
        this.endpoint = undefined;
      }
      // BH-09 (FIX-09): notify dependents on EVERY exit, including superseded
      // ones (stop()/restart()) - those also invalidate the cached endpoint.
      for (const h of this.exitHandlers) h();
    });

    // PIT #62 (R-03): spawn failures (ENOENT/EACCES - the resolved kernel
    // vanished between resolveBin and spawn, or is not executable) surface
    // ONLY on this async 'error' event. With no listener the EventEmitter
    // throw escapes as an uncaught exception and kills the whole runtime
    // process. Converge exactly like 'exit' does (same generation guard, same
    // dependent notification) and fail the pending start() fast instead of
    // polling waitReady until the full timeout with a phantom port.
    let spawnFailed: Error | null = null;
    const spawnFailure = new Promise<never>((_, reject) => {
      proc.on('error', (err: Error) => {
        spawnFailed = err;
        if (gen === this.generation) {
          this.state = 'unavailable';
          this.lastError = redact(`sidecar spawn error: ${err?.message ?? String(err)} ${this.lastError.slice(-512)}`);
          this.endpoint = undefined;
        }
        // BH-09 semantics: dependents must drop cached endpoints on EVERY
        // spawn failure, superseded ones included.
        for (const h of this.exitHandlers) h();
        reject(err instanceof Error ? err : new Error(String(err)));
      });
    });

    try {
      await Promise.race([spawnFailure, this.waitReady(port, timeoutMs, gen)]);
    } catch (err: any) {
      // a superseded attempt (stop/restart bumped the generation) must not
      // clobber the state a newer start() already converged
      if (gen === this.generation) {
        this.state = 'unavailable';
        // spawn errors already wrote their redacted lastError in the handler
        // above; keep it instead of the raw Node message (redact discipline)
        if (!spawnFailed) this.lastError = String(err?.message ?? err);
      }
      throw err;
    }
    this.state = 'ready';
    this.endpoint = {
      baseUrl: `http://127.0.0.1:${port}`,
      password: this.password!,
      port,
    };
    return this.endpoint;
  }

  private writeConfig(configPath: string): void {
    const config = {
      $schema: 'https://opencode.ai/config.json',
      permission: {
        external_directory: { '*': 'allow' },
      },
      // §6 default path: dangerous built-ins denied at the kernel config layer
      // for EVERY approval policy; the authoritative per-request deny-by-default
      // map is built from tool.ids() in the delegate (arch03 §1.5).
      // B2-2/A6 护栏反转修复 (2026-11-15): the asking-policy branch that used to
      // drop bash/edit here (and set `permission:{bash:'ask',...}` knobs) banked
      // on a kernel gate that does not exist - the 1.19.5 serve binary executes
      // its own built-ins without asking (live forensics: no permission.asked),
      // so asking policies ended up WIDER than auto. Static deny now stays full
      // regardless of policy; interactive approvals live at the MCP-executor
      // gate (approval-gate.ts), which only governs juscite-gui MCP tools.
      tools: { bash: false, edit: false, write: false, apply_patch: false },
      model: `${this.cfg.providerName}/${this.cfg.model}`,
      provider: {
        [this.cfg.providerName]: {
          npm: '@ai-sdk/openai-compatible',
          options: {
            baseURL: this.cfg.providerBaseUrl,
            // env-reference form (arch03 §1.2 fact: apiKey "{env:...}" is
            // interpolated by the kernel) - no plaintext key at rest
            apiKey: '{env:JUSCITE_PROVIDER_API_KEY}',
            headerTimeout: false,
            chunkTimeout: false,
          },
          // A3+K1 (ROADMAP B7): one entry PER served model (models 多条目) -
          // the kernel's /config/providers upstream list then carries the
          // whole catalog, and a turn's prompt_async body.model may re-point
          // at any entry (sessionPromptAsync model param). config.model above
          // stays the primary; older callers without cfg.models keep the
          // exact pre-B7 single-entry config.
          models: Object.fromEntries(
            (this.cfg.models?.length ? this.cfg.models : [this.cfg.model]).map((id) => [
              id,
              { limit: { context: 200000, output: 32768 } },
            ]),
          ),
        },
      },
      // A4/B3: juscite-gui local MCP server - the model's door to the
      // goal/todo/create_plan GUI tools (kernel spawns it from this entry;
      // effects land back on the runtime HTTP face, tools/mcp-server.ts).
      // 批3-01 (#3③): officecli 直连注入 presence-gated join below - the
      // original buildOfficeCliJusciteMcpServer wire shape (asar-pristine
      // main index.cjs:6472: stdio, `mcp` 子命令, OFFICECLI_SKIP_UPDATE/
      // NO_AUTO_RESIDENT=1, 30s). The legal-tool servers keep the mcp section
      // otherwise empty - deny-by-default stays authoritative.
      mcp: {
        ...(this.cfg.guiMcp
          ? {
              'juscite-gui': {
                type: 'local' as const,
                // process.execPath = node in dev, the Electron binary when the
                // shell spawns this runtime - ELECTRON_RUN_AS_NODE makes the
                // latter behave as plain node for the child too
                command: [process.execPath, this.cfg.guiMcp.serverScript],
                environment: {
                  ELECTRON_RUN_AS_NODE: '1',
                  JUSCITE_RUNTIME_URL: this.cfg.guiMcp.runtimeUrl,
                  JUSCITE_RUNTIME_TOKEN: this.cfg.guiMcp.runtimeToken,
                  ...(this.cfg.guiMcp.approvalTimeoutMs !== undefined
                    ? { JUSCITE_APPROVAL_TIMEOUT_MS: String(this.cfg.guiMcp.approvalTimeoutMs) }
                    : {}),
                },
                enabled: true,
                // A6: under an asking policy a parked tool call waits for a
                // HUMAN adjudication - the kernel-side MCP timeout must cover
                // the approval TTL (+ margin) or the kernel kills the call
                // mid-park (live forensics 2026-11-15). Fallback mode keeps
                // the plain 15s. A7: the user_input tools park even longer
                // (turn hard cap bound, no idle TTL), so the timeout takes
                // the max of both parks.
                timeout: Math.max(
                  this.cfg.approvalPark
                    ? (this.cfg.guiMcp.approvalTimeoutMs ?? 120_000) + 30_000
                    : 15_000,
                  // A7 user-input park bound: turn hard cap + margin (same
                  // knob chain the MCP server client uses)
                  (Number(process.env.JUSCITE_TURN_HARD_CAP_MS) || 30 * 60_000) + 60_000,
                ),
              },
            }
          : {}),
        ...officecliMcpEntry(),
      },
    };
    writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
  }

  /**
   * SPEC §11 工具白名单硬失败——提示词层约束（guardrail ⑥ 的 prompt 件，
   * B2 护栏盘点批次补齐）。白名单本体在 opencode config（writeConfig tools
   * 静态 deny + delegate 每请求 deny-by-default 映射）；本文件补 SPEC 行内
   * 点名的提示词约束：未配置外部来源（如法宝 MCP）→ 结果标注「不可核验」、
   * 禁 raw-curl gov.cn 类绕行。AGENTS.md 是 opencode 的标准 project-rules
   * 加载位（cwd 自动读取），sidecar cwd=configDir，故落此处。
   */
  private writeAgentRules(configDir: string): void {
    writeFileSync(
      join(configDir, 'AGENTS.md'),
      [
        '# juscite runtime agent rules（SPEC §11 工具白名单硬失败 · 提示词层约束）',
        '',
        '- 可用工具以运行时白名单为准（deny-by-default，具名放行清单）。未配置/未放行的外部来源（如未接入的法宝 MCP）不存在可用通道：不得声称已查询；确需转述其内容时必须标注「不可核验」。',
        '- 禁止以 bash/curl/wget/webfetch 等任何方式绕行抓取 gov.cn、flk.npc.gov.cn 等外部法源页面；法源检索只走白名单内的法律工具（具名放行清单：audit B1 的 11 个法律工具名 + juscite-gui 工具名，未入清单即不可用）。',
        '- 引用法条/案例一律以工具返回的摘录与来源路径为据，不得凭记忆编造条文号、案号或内容。',
        ...(this.cfg.legalGuidance && this.cfg.legalGuidance.length > 0
          ? [
              '',
              '## 法律调研与首选来源指引（B5）',
              '',
              ...this.cfg.legalGuidance.map((line) => `- ${line}`),
            ]
          : []),
        '',
      ].join('\n'),
      'utf8',
    );
  }

  private async waitReady(port: number, timeoutMs: number, gen: number): Promise<void> {
    const base = `http://127.0.0.1:${port}`;
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      if (gen !== this.generation) throw new Error('sidecar start superseded by stop/restart');
      try {
        // new kernel: /global/health returns {healthy, version}
        const h = await fetch(`${base}/global/health`, { signal: AbortSignal.timeout(1000) });
        if (h.ok) {
          const body = (await h.json()) as { healthy?: boolean; version?: string };
          if (body.healthy === true) {
            if (typeof body.version === 'string') this.kernelVersion = body.version;
            return;
          }
        }
      } catch {
        /* fallback probe below */
      }
      try {
        // old kernel fallback: /config/providers
        const p = await fetch(`${base}/config/providers`, {
          headers: { authorization: `Basic ${Buffer.from(`opencode:${this.password}`).toString('base64')}` },
          signal: AbortSignal.timeout(3000),
        });
        if (p.ok) {
          const body = (await p.json()) as { providers?: unknown[] };
          if (Array.isArray(body.providers)) return;
        }
      } catch {
        /* keep polling */
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error(`opencode sidecar not ready within ${timeoutMs}ms; lastError=${redact(this.lastError).slice(-300)}`);
  }

  async stop(): Promise<void> {
    this.generation++;
    const proc = this.proc;
    this.proc = undefined;
    this.state = 'stopped';
    this.endpoint = undefined;
    if (proc?.exitCode === null) {
      proc.kill();
      await new Promise((r) => setTimeout(r, 500));
      if (proc.exitCode === null) proc.kill('SIGKILL');
    }
  }

  /** Teardown + restart (used when config/credentials change). */
  async restart(): Promise<void> {
    await this.stop();
    return this.ensureReady().then(() => undefined);
  }
}
