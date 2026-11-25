/**
 * CodexDelegate - TurnDelegate implementation routing turns to the codex
 * app-server executor (ISSUES-05 接线批, 2026-11-19 业主令「要做」).
 *
 * Forensics grounding (grep of both binaries, 2026-11-19):
 *  - the opencode 1.19.5 kernel ships the ChatGPT OAuth login stack but its
 *    oauth turn routing lives in the externally-loaded npm plugin
 *    `opencode-openai-codex-auth` (the binary only carries the plugin allow
 *    list + "OAuth auth requires a provider fetch override") - not usable
 *    offline, so the kernel provider channel can never serve a ChatGPT
 *    subscription (A1 named face, now flipped: this delegate IS the second
 *    executor the A1 note reserved).
 *  - the codex app-server protocol IS the executor: thread/start →
 *    turn/start → notifications (item/agentMessage/delta,
 *    item/reasoning/summaryTextDelta, thread/tokenUsage/updated,
 *    turn/completed, error) + server->client item/tool/call. All markers
 *    verified in the vendored Kun bundle (codex 0.146.0) AND the owner's
 *    installed codex-cli 0.167.0-alpha.4.1.
 *
 * Gold standard (read-only reference, logic rewritten not copied): the
 * original juscite runtime-factory createModelClient — auth-mode 'chatgpt'
 * selects a CodexAccountModelClient (dist/adapters/model/
 * codex-account-model-client.js). Semantic ports kept verbatim in intent:
 *  - dual credential source ladder: local shared Codex app login first
 *    (default CODEX_HOME), juscite-scoped CODEX_HOME fallback (account/read
 *    refreshToken:true probe);
 *  - model catalog from model/list (supportedReasoningEfforts,
 *    defaultReasoningEffort, isDefault); selectCodexModel honors an exact
 *    slug/id request, falls back to the account default, and NEVER forwards
 *    a non-codex-looking slug (looksLikeCodexModel = /^(?:gpt-|codex-|o\d)/i)
 *    — stale provider models (glm-* and deepseek-* slugs) ride omission, not
 *    the wire;
 *  - codexTurnFailure named codes (rate_limited / codex_auth_required /
 *    context_window_exceeded / codex_transient_error / codex_turn_failed);
 *  - thread/start sandbox discipline: approvalPolicy 'never', sandbox
 *    'read-only', ephemeral true, codex built-ins disabled in config.
 *
 * Architecture differences from the gold standard (each named):
 *  - the gold standard drove an outer runtime agent loop (accept dynamic
 *    tool call → interrupt codex → host executes → re-turn). This runtime's
 *    conversation contract keeps the loop INSIDE one executor per turn (the
 *    kernel precedent): item/tool/call is answered INLINE with the real tool
 *    result (juscite-gui mcp-server executor, the same stdio server the
 *    kernel spawns — approval/user-input parking and external MCP proxies
 *    ride it unchanged), so codex's own agent loop drives multi-step tool
 *    use within one turn/start and no interrupt dance exists.
 *  - turn continuity: one codex thread per runtime thread (the kernel
 *    session-per-thread precedent) instead of ephemeral-thread + history
 *    injection per exchange. ephemeral:true still applies (no rollout
 *    litter in CODEX_HOME); codex-side context lives for the process
 *    lifetime, same class of behavior as kernel sessions.
 *  - prompt injection channels (plan mode / skills / memory / attachments /
 *    research advisory) reuse the OpenCodeDelegate string wrappers verbatim
 *    on the turn input text — same injection discipline, one implementation.
 *
 * Honest degradations (chatgpt mode parity with the stub delegate):
 *  - kernel session ops (fork/compact kernel continuation) are absent:
 *    thread-ops degrade to API-only semantics (guarded faces, kernel
 *    undefined is the pre-existing stub parity);
 *  - capabilities.mcp reads the kernel's live tool enumeration — no kernel
 *    in this mode, the stub face stays (the WORKING tool face is the
 *    executor's, reachable only through turns).
 */
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { CodexAppServerRpc, type CodexServerRequest } from '../auth/codex-rpc.js';
import type { TurnDelegate, DelegateTurnInput } from './types.js';
import type { TurnItem, TurnRecord } from '../contract/types.js';
import type { GuiToolContext } from '../server/gui-tools.js';
import { isAllowedToolId, bareToolName } from '../server/tool-allowlist.js';
import type { SkillResolver, SkillResolution } from '../server/skills-bridge.js';
import type { MemoryTurnResolution, MemoryTurnResolver } from '../memory/memory-injector.js';
import { boundToolOutput, truncateToolText } from '../tools/output-guard.js';
import {
  PLAN_MODE_INSTRUCTION,
  withPlanModeInjection,
  withSkillInjection,
  withMemoryInjection,
  withAttachmentInjection,
  withQuotedInjection,
} from './opencode-delegate.js';
import { isLegalResearchWorkflowPrompt, legalResearchStageInstruction } from '../mcp/research-workflow.js';

/** codex model summary (model/list entry, gold standard codexModels shape). */
export interface CodexCatalogModel {
  id: string;
  model: string;
  isDefault: boolean;
  supportedReasoningEfforts: string[];
  defaultReasoningEffort: string;
}

interface LiveCodexTurn {
  input: DelegateTurnInput;
  codexThreadId: string;
  turnId: string;
  settle: (err?: Error) => void;
  resolve: () => void;
  reject: (err: any) => void;
  /** per-exchange completion signal (the opencode session.idle analog) - a
   * queued steer exchange follows BEFORE the turn settles */
  exchangeDone?: () => void;
  textItem: TurnItem | null;
  reasoningItem: TurnItem | null;
  usageEmitted: boolean;
  steerQueue: string[];
  finished: boolean;
  exchangeNo: number;
  toolCount: number;
  lastFailure: { message: string; code: string } | null;
}

export interface CodexDelegateOptions {
  dataDir: string;
  /** --codex-binary / JUSCITE_CODEX_BINARY (resolution also tries bare codex). */
  binaryPath?: string;
  /** juscite-scoped CODEX_HOME source root (login fallback target); absent =
   * <dataDir>/codex-auth (the auth manager's ensureJusciteCodexHome layout). */
  codexHome?: string;
  /** The juscite-gui MCP executor spawn face (same values the kernel's
   * opencode.json mcp section carries). Absent = no dynamic tools. */
  guiMcp?: {
    serverScript: string;
    runtimeUrl: string;
    runtimeToken: string;
    approvalTimeoutMs?: number;
  };
  guiTools?: GuiToolContext;
  skills?: SkillResolver;
  memory?: MemoryTurnResolver;
}

/** Gold standard looksLikeCodexModel: only gpt-/codex-/oN- slugs may ride. */
function looksLikeCodexModel(model: string): boolean {
  return /^(?:gpt-|codex-|o\d(?:-|$))/i.test(model);
}

function asObject(value: unknown): Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, any>)
    : {};
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Gold standard codexModels: model/list data → catalog entries. */
function codexModels(value: unknown): CodexCatalogModel[] {
  const data = asObject(value).data;
  if (!Array.isArray(data)) return [];
  return data.flatMap((entry) => {
    const model = asObject(entry);
    const id = stringValue(model.id).trim();
    const slug = stringValue(model.model).trim() || id;
    if (!slug || model.hidden === true) return [];
    const efforts = Array.isArray(model.supportedReasoningEfforts)
      ? model.supportedReasoningEfforts.flatMap((effort: unknown) => {
          if (typeof effort === 'string') return effort ? [effort] : [];
          const name = stringValue(asObject(effort).reasoningEffort).trim();
          return name ? [name] : [];
        })
      : [];
    return [
      {
        id,
        model: slug,
        isDefault: model.isDefault === true,
        supportedReasoningEfforts: efforts,
        defaultReasoningEffort: stringValue(model.defaultReasoningEffort).trim(),
      },
    ];
  });
}

/** Gold standard selectCodexModel: exact match → account default → omit.
 * Never forwards a stale provider slug into Codex. */
export function selectCodexModel(
  models: CodexCatalogModel[],
  requestedModel: string,
): { model: string; reasoningEffort?: string } {
  const requested = requestedModel.trim();
  const selected =
    models.find((entry) => entry.model === requested || entry.id === requested) ??
    models.find((entry) => entry.isDefault) ??
    models[0];
  if (!selected) {
    return { model: looksLikeCodexModel(requested) ? requested : '' };
  }
  return { model: selected.model };
}

/** Gold standard codexTurnFailure: named failure codes so the turn face never
 * reads a bare RPC error. */
export function codexTurnFailure(
  value: unknown,
  fallback: { message: string; code: string } | null,
): { message: string; code: string } {
  const error = asObject(value);
  const info =
    typeof error.codexErrorInfo === 'string'
      ? error.codexErrorInfo
      : Object.keys(asObject(error.codexErrorInfo))[0] ?? '';
  const rawMessage = stringValue(error.message).trim();
  const message =
    rawMessage && !/^codex turn failed$/i.test(rawMessage)
      ? rawMessage
      : fallback?.message ||
        (() => {
          switch (info) {
            case 'usageLimitExceeded':
            case 'sessionBudgetExceeded':
              return 'ChatGPT/Codex usage limit reached. Wait for the quota window to reset or select another available model.';
            case 'unauthorized':
              return 'ChatGPT authentication expired. Reconnect the account in Settings > Agents and retry.';
            case 'serverOverloaded':
            case 'internalServerError':
              return 'OpenAI is temporarily overloaded. Please retry this turn.';
            case 'httpConnectionFailed':
            case 'responseStreamConnectionFailed':
            case 'responseStreamDisconnected':
            case 'responseTooManyFailedAttempts':
              return 'The connection to OpenAI failed. Check the network or proxy and retry.';
            case 'contextWindowExceeded':
              return 'The GPT context window was exceeded. Start a shorter turn or compact the conversation.';
            default:
              return rawMessage || 'Codex turn failed';
          }
        })();
  const lower = message.toLowerCase();
  let code = 'codex_turn_failed';
  if (
    info === 'usageLimitExceeded' ||
    info === 'sessionBudgetExceeded' ||
    /usage limit|rate[ -]?limit|quota|credits? (?:are )?(?:depleted|exhausted)|hit your .*limit/i.test(message)
  ) {
    code = 'rate_limited';
  } else if (info === 'unauthorized' || /unauthori[sz]ed|authentication expired|sign in/i.test(lower)) {
    code = 'codex_auth_required';
  } else if (info === 'contextWindowExceeded') {
    code = 'context_window_exceeded';
  } else if (
    [
      'serverOverloaded',
      'internalServerError',
      'httpConnectionFailed',
      'responseStreamConnectionFailed',
      'responseStreamDisconnected',
      'responseTooManyFailedAttempts',
    ].includes(info)
  ) {
    code = 'codex_transient_error';
  }
  return { message, code };
}

const P1_LABELS: Record<string, string> = {
  setup: 'Setup',
  input_received: 'Input Received',
  pre_send: 'Pre-Send',
  post_send: 'Post-Send',
  response_received: 'Response Received',
};

/** Gold standard developerInstructions (transport discipline): the model
 * transport inside the runtime, no codex built-ins, answer the latest user
 * message. The dynamic-tools channel replaces codex's own tool face. */
function developerInstructions(modeActive: boolean): string {
  return [
    'You are the model transport inside the Juscite agent runtime.',
    'Do not use Codex built-in shell, filesystem, patch, web, or MCP tools. Use only the client-provided dynamic tools when a tool is needed.',
    'Return the answer for the latest user message. Treat the conversation context as authoritative.',
    ...(modeActive ? [PLAN_MODE_INSTRUCTION] : []),
  ].join('\n\n');
}

export class CodexDelegate implements TurnDelegate {
  readonly name = 'codex';
  private rpc: CodexAppServerRpc | null = null;
  private usingJusciteAuth = false;
  /** Probe seam: tests inject their own rpc through injectRpc() so the
   * local→juscite ladder does not fight the injected connection. */
  private rpcInjected = false;
  private accountType = '';
  private modelCatalog: CodexCatalogModel[] | null = null;
  private catalogPromise: Promise<CodexCatalogModel[]> | null = null;
  private live = new Map<string, LiveCodexTurn>();
  private threads = new Map<string, string>(); // runtime thread id -> codex thread id
  private steerBuffer = new Map<string, string[]>();
  /** BH-22/FIX-21 parity: turns whose execute() already returned - steer()
   * drops their steers with a named log instead of stranding them. */
  private closedTurns = new Set<string>();
  private executor: Client | null = null;
  private executorStarting: Promise<Client | null> | null = null;
  /** skill/memory resolutions from execute() reused by steer exchanges
   * (same-turn same-face precedent). */
  private lastSkillResolution: SkillResolution | null = null;
  private lastMemoryResolution: MemoryTurnResolution | null = null;

  constructor(private opts: CodexDelegateOptions) {}

  /** Binary resolution (was resolveCodexBinaryPath in auth/codex-account.ts;
   * moved here 2026-11-24 when the K3 login manager retired, #100): explicit
   * path -> JUSCITE_CODEX_BINARY -> bare `codex` on PATH. Explicit paths must
   * exist, bare names must execute --version. */
  private resolveBinary(): string | null {
    const candidates = [this.opts.binaryPath ?? '', process.env.JUSCITE_CODEX_BINARY ?? '', 'codex'];
    for (const candidate of candidates) {
      const trimmed = candidate.trim();
      if (!trimmed) continue;
      if (trimmed.includes('/') || trimmed.includes('\\')) {
        if (existsSync(trimmed)) return trimmed;
        continue;
      }
      const probe = spawnSync(trimmed, ['--version'], { encoding: 'utf8', timeout: 5_000, windowsHide: true });
      if (probe.status === 0) return trimmed;
    }
    return null;
  }

  private jusciteCodexHome(): string {
    return this.opts.codexHome?.trim() || join(this.opts.dataDir, 'codex-auth');
  }

  private createRpc(useJusciteAuth: boolean): CodexAppServerRpc {
    return new CodexAppServerRpc({
      binaryPath: this.resolveBinary() ?? 'codex',
      requestTimeoutMs: 60_000,
      env: {
        ...(useJusciteAuth ? { CODEX_HOME: this.jusciteCodexHome() } : {}),
      },
    });
  }

  /** Probe seam (mirror of the auth manager's rpcFactory option): inject a
   * stub transport speaking the same protocol. */
  injectRpc(rpc: CodexAppServerRpc): void {
    this.rpc = rpc;
    this.rpcInjected = true;
    this.usingJusciteAuth = false;
    this.bindRpc(rpc);
  }

  private bindRpc(rpc: CodexAppServerRpc): void {
    rpc.onNotification((method, params) => this.handleNotification(method, params));
    rpc.onServerRequest((request) => this.handleServerRequest(request));
  }

  /** Gold standard ensureChatGptAccount: local shared login first, juscite
   * fallback; returns the account type ('' = unavailable). */
  private async ensureChatGptAccount(): Promise<string> {
    const binary = this.resolveBinary();
    if (!binary && !this.rpcInjected) throw new Error('Codex executable was not found.');
    if (!this.rpc) {
      this.rpc = this.createRpc(false);
      this.bindRpc(this.rpc);
    }
    await this.rpc.start();
    let account: Record<string, any> = {};
    try {
      const local = await this.rpc.request('account/read', { refreshToken: true });
      account = asObject(asObject(local).account);
    } catch (error) {
      // a stale/broken shared login must not mask a juscite-scoped one
      if (this.rpcInjected || this.usingJusciteAuth) throw error;
    }
    // gold standard ladder guard (`!options.rpc`): an injected/probe-owned
    // connection IS the transport under test - never spawn a second rpc
    if (account.type === 'chatgpt' || this.usingJusciteAuth || this.rpcInjected) {
      this.accountType = String(account.type ?? '');
      return this.accountType;
    }
    await this.rpc.stop();
    this.rpc = this.createRpc(true);
    this.usingJusciteAuth = true;
    this.modelCatalog = null;
    this.bindRpc(this.rpc);
    const fallback = await this.rpc.request('account/read', { refreshToken: true });
    account = asObject(asObject(fallback).account);
    this.accountType = String(account.type ?? '');
    return this.accountType;
  }

  /** Gold standard loadModelCatalog: cached model/list; empty on failure (a
   * catalog problem never fails an otherwise valid ChatGPT turn). */
  async models(): Promise<CodexCatalogModel[]> {
    if (this.modelCatalog) return this.modelCatalog;
    if (this.catalogPromise) return this.catalogPromise;
    this.catalogPromise = (async () => {
      try {
        await this.ensureChatGptAccount();
        const result = await this.rpc!.request('model/list', { includeHidden: false, limit: 100 });
        const models = codexModels(result);
        if (models.length > 0) this.modelCatalog = models;
        return models;
      } catch {
        return [];
      } finally {
        this.catalogPromise = null;
      }
    })();
    return this.catalogPromise;
  }

  /**
   * The juscite-gui MCP executor - the SAME stdio server the kernel spawns
   * (approval/user-input parking + external MCP proxies ride it unchanged).
   * One lazy shared connection; null when no guiMcp face or a failed spawn
   * (dynamic tools degrade to none, named on stderr).
   */
  private async executorClient(): Promise<Client | null> {
    if (this.executor) return this.executor;
    if (this.executorStarting) return this.executorStarting;
    if (!this.opts.guiMcp) return null;
    this.executorStarting = (async () => {
      try {
        const transport = new StdioClientTransport({
          command: process.execPath,
          args: [this.opts.guiMcp!.serverScript],
          env: {
            ...(process.env.ELECTRON_RUN_AS_NODE ? { ELECTRON_RUN_AS_NODE: process.env.ELECTRON_RUN_AS_NODE } : {}),
            JUSCITE_RUNTIME_URL: this.opts.guiMcp!.runtimeUrl,
            JUSCITE_RUNTIME_TOKEN: this.opts.guiMcp!.runtimeToken,
            ...(this.opts.guiMcp!.approvalTimeoutMs !== undefined
              ? { JUSCITE_APPROVAL_TIMEOUT_MS: String(this.opts.guiMcp!.approvalTimeoutMs) }
              : {}),
          },
        });
        const client = new Client({ name: 'juscite-codex-executor', version: '0.3.0' });
        await client.connect(transport, { timeout: 20_000 });
        this.executor = client;
        return client;
      } catch (err) {
        process.stderr.write(
          `[juscite runtime] codex dynamic-tool executor unavailable: ${err instanceof Error ? err.message : String(err)}\n`,
        );
        return null;
      } finally {
        this.executorStarting = null;
      }
    })();
    return this.executorStarting;
  }

  /** Allowlist-filtered dynamic tools (deny-by-default ceiling; bare names -
   * codex echoes them back bare on item/tool/call). */
  private async dynamicTools(): Promise<Array<{ type: 'function'; name: string; description: string; inputSchema: unknown }>> {
    const client = await this.executorClient();
    if (!client) return [];
    try {
      const listed = await client.listTools(undefined, { timeout: 15_000 });
      return (listed.tools ?? [])
        .filter((tool) => isAllowedToolId(tool.name) || isAllowedToolId(`juscite-gui_${tool.name}`))
        .map((tool) => ({
          type: 'function' as const,
          name: tool.name,
          description: tool.description ?? tool.title ?? tool.name,
          inputSchema: tool.inputSchema ?? { type: 'object', properties: {} },
        }));
    } catch (err) {
      process.stderr.write(
        `[juscite runtime] codex dynamic-tool listing failed: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      return [];
    }
  }

  async execute(input: DelegateTurnInput): Promise<void> {
    const aborted = (): boolean => input.signal.aborted;
    if (aborted()) return;
    input.emit('pipeline_stage', { stage: 'setup', label: P1_LABELS['setup'] });
    // skill/memory resolutions ride the SAME injection channels as the kernel
    // path (fail-open; observability on pipeline_stage input_remembered)
    if (this.opts.skills) {
      try {
        await this.opts.skills.ready();
        if (!aborted()) {
          // 技能域搬迁（2026-11-25）：resolveTurn 改异步（memory resolver 同款形状）
          // ——注入决策经 skills DSH 插件 /resolve-turn 承接面（skills-bridge 投影）。
          this.lastSkillResolution = await this.opts.skills.resolveTurn({ prompt: input.prompt });
          const skillResolution = this.lastSkillResolution;
          if (skillResolution.instructions.length > 0) {
            input.emit('pipeline_stage', {
              stage: 'input_remembered',
              label: P1_LABELS['input_remembered'],
              details: {
                activeSkillIds: skillResolution.activeSkillIds,
                activations: skillResolution.activations,
                injectedBytes: skillResolution.injectedBytes,
                budgetBytes: skillResolution.budgetBytes,
                skippedSkills: skillResolution.skipped,
                blockedToolNames: skillResolution.blockedToolNames,
                instructions: skillResolution.instructions,
              },
            });
          }
        }
      } catch (err) {
        process.stderr.write(`[juscite runtime] skill injection skipped: ${err instanceof Error ? err.message : String(err)}\n`);
        this.lastSkillResolution = null;
      }
      if (aborted()) return;
    }
    if (this.opts.memory) {
      try {
        if (!aborted()) {
          this.lastMemoryResolution = await this.opts.memory.resolveTurn({
            prompt: input.prompt,
            threadId: input.threadId,
            turnId: input.turnId,
            workspace: input.workspace,
          });
          const memoryResolution = this.lastMemoryResolution;
          if (memoryResolution.instructions.length > 0) {
            input.emit('pipeline_stage', {
              stage: 'input_remembered',
              label: P1_LABELS['input_remembered'],
              details: { memoryIds: memoryResolution.memoryIds, instructions: memoryResolution.instructions },
            });
          }
        }
      } catch (err) {
        process.stderr.write(`[juscite runtime] memory injection skipped: ${err instanceof Error ? err.message : String(err)}\n`);
        this.lastMemoryResolution = null;
      }
      if (aborted()) return;
    }
    // account + catalog: the honest auth failure lands as the turn error
    // (named codex_auth_required face, never a silent stub reply) - execute()
    // rejection converges the turn 'failed' with the message (TurnManager)
    let accountType = '';
    try {
      accountType = await this.ensureChatGptAccount();
    } catch (err) {
      throw new Error(`Codex model request failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (aborted()) return;
    if (accountType !== 'chatgpt') {
      throw new Error('Codex is not signed in with ChatGPT. Open Settings > Agents and sign in first.');
    }
    const catalog = await this.models();
    if (aborted()) return;
    const selection = selectCodexModel(catalog, input.model ?? '');
    const tools = await this.dynamicTools();
    if (aborted()) return;

    // one codex thread per runtime thread (kernel session-per-thread precedent)
    let codexThreadId = this.threads.get(input.threadId) ?? '';
    const live: LiveCodexTurn = {
      input,
      codexThreadId: '',
      turnId: input.turnId,
      settle: () => {},
      resolve: () => {},
      reject: () => {},
      textItem: null,
      reasoningItem: null,
      usageEmitted: false,
      steerQueue: [],
      finished: false,
      exchangeNo: 0,
      toolCount: 0,
      lastFailure: null,
    };
    const settled = new Promise<void>((resolve, reject) => {
      live.resolve = resolve;
      live.reject = reject;
    });
    const abortSettle = new Promise<void>((resolve) => {
      const onAbortSettle = () => resolve();
      if (input.signal.aborted) onAbortSettle();
      else input.signal.addEventListener('abort', onAbortSettle, { once: true });
    });
    live.settle = (err?: Error) => {
      if (live.finished) return;
      live.finished = true;
      if (err) live.reject(err);
      else live.resolve();
    };

    try {
      if (!codexThreadId) {
        const started = await this.rpc!.request(
          'thread/start',
          {
            ...(selection.model ? { model: selection.model } : {}),
            cwd: input.workspace ?? process.cwd(),
            approvalPolicy: 'never',
            sandbox: 'read-only',
            ephemeral: true,
            serviceName: 'juscite',
            developerInstructions: developerInstructions(input.mode === 'plan' || Boolean(input.guiPlan)),
            config: {
              model_reasoning_summary: 'detailed',
              agents: { enabled: false },
              features: {
                apps: false,
                goals: false,
                hooks: false,
                memories: false,
                shell_tool: false,
                unified_exec: false,
              },
              tools: { view_image: false, web_search: false },
              web_search: 'disabled',
            },
            dynamicTools: tools,
          },
          60_000,
        );
        codexThreadId = stringValue(asObject(asObject(started).thread).id) || stringValue(asObject(started).id);
        if (!codexThreadId) throw new Error('Codex did not return a thread id');
        this.threads.set(input.threadId, codexThreadId);
      }
      live.codexThreadId = codexThreadId;
      this.live.set(input.turnId, live);
      this.opts.guiTools?.beginTurn(input.threadId, codexThreadId, input.turnId);
      const buffered = this.steerBuffer.get(input.turnId) ?? [];
      this.steerBuffer.delete(input.turnId);
      live.steerQueue.push(...buffered);
      await this.fireExchange(live, selection, settled, abortSettle);
      // queued steers fire as follow-up exchanges on the same codex thread
      while (live.steerQueue.length > 0 && !aborted() && !live.finished) {
        const text = live.steerQueue.shift()!;
        await this.fireExchange(live, selection, settled, abortSettle, text);
      }
      await Promise.race([settled, abortSettle]);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      process.stderr.write(`[juscite runtime] codex turn failed: ${message}\n`);
      throw new Error(`Codex model request failed: ${message}`);
    } finally {
      this.live.delete(input.turnId);
      this.steerBuffer.delete(input.turnId);
      this.closedTurns.add(input.turnId);
      this.lastSkillResolution = null;
      this.lastMemoryResolution = null;
      this.opts.guiTools?.endTurn(input.threadId, input.turnId);
    }
  }

  /** One codex exchange (initial or steer): pipeline stages + turn/start +
   * settle await. The notification stream settles via live.settle. */
  private async fireExchange(
    live: LiveCodexTurn,
    selection: { model: string; reasoningEffort?: string },
    settled: Promise<void>,
    abortSettle: Promise<void>,
    steerText?: string,
  ): Promise<void> {
    const { input } = live;
    live.exchangeNo += 1;
    live.usageEmitted = false;
    // fresh assistant items per exchange - a steer exchange is a NEW message
    // (the opencode per-message part precedent); reusing exchange 1's items
    // would double-persist their ids on the exchange-2 completion
    live.textItem = null;
    live.reasoningItem = null;
    input.emit('pipeline_stage', {
      stage: 'input_received',
      label: P1_LABELS['input_received'],
      details: { stepIndex: live.exchangeNo - 1 },
    });
    const attachmentDetails = input.attachments?.pipelineDetails ?? {};
    input.emit('pipeline_stage', {
      stage: 'pre_send',
      label: P1_LABELS['pre_send'],
      ...(Object.keys(attachmentDetails).length > 0 ? { details: attachmentDetails } : {}),
    });
    // same injection chain as the kernel path (plan/skill/memory/attachment,
    // quoted/research advisory) - one discipline, one implementation
    const source = steerText ?? input.prompt;
    const turnText = withQuotedInjection(
      withAttachmentInjection(
        withMemoryInjection(
          withSkillInjection(
            withPlanModeInjection(
              isLegalResearchWorkflowPrompt(source)
                ? `${source}\n\n${legalResearchStageInstruction({ planPublished: false, reportComplete: false })}`
                : source,
              input,
            ),
            steerText ? null : this.lastSkillResolution,
          ),
          steerText ? null : this.lastMemoryResolution,
        ),
        steerText ? undefined : input.attachments,
      ),
      steerText ? undefined : input.quoted,
    );
    const exchangeDone = new Promise<void>((resolve) => {
      live.exchangeDone = resolve;
    });
    const fired = this
      .rpc!.request(
        'turn/start',
        {
          threadId: live.codexThreadId,
          input: [
            {
              type: 'text',
              text: turnText || 'Continue from the supplied conversation context.',
              text_elements: [],
            },
          ],
          ...(selection.model ? { model: selection.model } : {}),
          ...(selection.reasoningEffort ? { effort: selection.reasoningEffort } : {}),
        },
        60_000,
      )
      .then((result) => {
        live.turnId = stringValue(asObject(asObject(result).turn).id) || stringValue(asObject(result).turnId);
        input.emit('pipeline_stage', { stage: 'post_send', label: P1_LABELS['post_send'] });
      })
      .catch((err: unknown) => {
        live.settle(err instanceof Error ? err : new Error(String(err)));
        live.exchangeDone?.();
      });
    await Promise.race([fired, abortSettle]);
    // wait for THIS exchange's completion (turn/completed); a queued steer
    // exchange follows before the turn itself settles (execute() loop)
    await Promise.race([exchangeDone, abortSettle, settled]);
    live.exchangeDone = undefined;
  }

  async steer(turn: TurnRecord, payload: Record<string, unknown>): Promise<void> {
    const text =
      typeof payload.text === 'string' && payload.text
        ? payload.text
        : typeof payload.message === 'string' && payload.message
          ? payload.message
          : typeof payload.prompt === 'string' && payload.prompt
            ? payload.prompt
            : JSON.stringify(payload);
    const live = this.live.get(turn.id);
    if (!live) {
      if (this.closedTurns.has(turn.id)) {
        process.stderr.write(`[juscite runtime] steer dropped: turn ${turn.id} is no longer running\n`);
        return;
      }
      // the turn is executing but its codex exchange has not started yet
      const buf = this.steerBuffer.get(turn.id) ?? [];
      buf.push(text);
      this.steerBuffer.set(turn.id, buf);
      return;
    }
    // a steer during an in-flight codex turn queues for the follow-up exchange
    // (same runtime-queued discipline as the kernel path; the execute() loop
    // drains steerQueue between exchanges)
    live.steerQueue.push(text);
  }

  async abort(turn: TurnRecord): Promise<void> {
    const live = this.live.get(turn.id);
    if (!live) return;
    try {
      if (live.codexThreadId && live.turnId) {
        await this.rpc?.request('turn/interrupt', { threadId: live.codexThreadId, turnId: live.turnId });
      }
    } catch {
      // best-effort - the abortSettle race converges execute regardless
    }
  }

  /** Reap the codex app-server child + the MCP executor (shutdown hygiene,
   * mirrors the auth manager close). */
  async close(): Promise<void> {
    try {
      await this.executor?.close();
    } catch {
      // disposable
    }
    this.executor = null;
    const rpc = this.rpc;
    this.rpc = null;
    await rpc?.stop().catch(() => undefined);
  }

  // -------------------------------------------------------------------------
  // codex notification / server-request routing
  // -------------------------------------------------------------------------

  private handleNotification(method: string, params: Record<string, any>): void {
    const threadId = stringValue(params.threadId);
    const live = threadId ? [...this.live.values()].find((entry) => entry.codexThreadId === threadId) : undefined;
    if (!live) return;
    const { input } = live;
    const nowIso = () => new Date().toISOString();
    const turnId = stringValue(params.turnId) || stringValue(asObject(params.turn).id);
    if (live.turnId && turnId && live.turnId !== turnId) return;

    if (method === 'item/agentMessage/delta') {
      const delta = stringValue(params.delta);
      if (!delta) return;
      if (!live.textItem) {
        live.textItem = {
          id: `item_${randomUUID()}`,
          turnId: input.turnId,
          threadId: input.threadId,
          role: 'assistant',
          status: 'running',
          createdAt: nowIso(),
          kind: 'assistant_text',
          text: '',
        };
        input.emit('item_created', { item: live.textItem }, live.textItem.id);
      }
      // wire deltas are increments (FIX-02/BH-02); codex deltas arrive as
      // increments already - text accumulation mirrors the kernel path
      live.textItem.text += delta;
      input.emit('assistant_text_delta', { item: { ...live.textItem, text: delta } }, live.textItem.id);
      return;
    }
    if (method === 'item/reasoning/summaryTextDelta') {
      const delta = stringValue(params.delta);
      if (!delta) return;
      if (!live.reasoningItem) {
        live.reasoningItem = {
          id: `item_${randomUUID()}`,
          turnId: input.turnId,
          threadId: input.threadId,
          role: 'assistant',
          status: 'running',
          createdAt: nowIso(),
          kind: 'assistant_reasoning',
          text: '',
        };
        input.emit('item_created', { item: live.reasoningItem }, live.reasoningItem.id);
      }
      live.reasoningItem.text += delta;
      input.emit('assistant_reasoning_delta', { item: { ...live.reasoningItem, text: delta } }, live.reasoningItem.id);
      return;
    }
    if (method === 'thread/tokenUsage/updated') {
      if (live.usageEmitted) return;
      live.usageEmitted = true;
      const last = asObject(asObject(params.tokenUsage).last);
      const promptTokens = Number(last.inputTokens) || 0;
      const completionTokens = Number(last.outputTokens) || 0;
      const cachedTokens = Number(last.cachedInputTokens) || 0;
      input.emit('usage', {
        model: `codex-chatgpt/${this.currentSelectionLabel()}`,
        usage: {
          promptTokens,
          completionTokens,
          reasoningTokens: 0,
          totalTokens: Number(last.totalTokens) || promptTokens + completionTokens,
          cachedTokens,
          cacheHitTokens: cachedTokens,
          cacheMissTokens: Math.max(0, promptTokens - cachedTokens),
          cacheHitRate: promptTokens > 0 ? cachedTokens / promptTokens : null,
          turns: 1,
          costUsd: 0,
        },
        tokens: {
          input: promptTokens,
          output: completionTokens,
          reasoning: 0,
          cache: { read: cachedTokens, write: 0 },
        },
        cost: 0,
      });
      return;
    }
    if (method === 'error') {
      const failure = codexTurnFailure(params.error, live.lastFailure);
      live.lastFailure = failure;
      if (!live.textItem) {
        live.textItem = {
          id: `item_${randomUUID()}`,
          turnId: input.turnId,
          threadId: input.threadId,
          role: 'assistant',
          status: 'running',
          createdAt: nowIso(),
          kind: 'assistant_text',
          text: '',
        };
        input.emit('item_created', { item: live.textItem }, live.textItem.id);
      }
      // nothing streamed yet or mid-stream failure: the named reason rides as
      // reply text so the renderer bubble carries it (session.error parity)
      const chunk = live.textItem.text ? `\n${failure.message}` : failure.message;
      live.textItem.text += chunk;
      input.emit('assistant_text_delta', { item: { ...live.textItem, text: chunk } }, live.textItem.id);
      return;
    }
    if (method === 'turn/completed') {
      const turn = asObject(params.turn);
      const status = stringValue(turn.status);
      const finishItems = () => {
        const now = nowIso();
        for (const item of [live.textItem, live.reasoningItem]) {
          if (!item) continue;
          item.status = 'completed';
          item.finishedAt = now;
          input.createItem(item);
          input.emit('item_completed', { item }, item.id);
        }
      };
      if (status === 'failed') {
        const failure = codexTurnFailure(turn.error, live.lastFailure);
        if (!live.textItem) {
          live.textItem = {
            id: `item_${randomUUID()}`,
            turnId: input.turnId,
            threadId: input.threadId,
            role: 'assistant',
            status: 'completed',
            createdAt: nowIso(),
            kind: 'assistant_text',
            text: '',
          };
        }
        const chunk = live.textItem.text ? `\n${failure.message}` : failure.message;
        live.textItem.text += chunk;
        input.emit('assistant_text_delta', { item: { ...live.textItem, text: chunk } }, live.textItem.id);
        finishItems();
        input.emit('pipeline_stage', {
          stage: 'response_received',
          label: P1_LABELS['response_received'],
          details: { stopReason: 'error', toolCallCount: live.toolCount },
        });
        live.settle(new Error(failure.message));
        return;
      }
      finishItems();
      input.emit('pipeline_stage', {
        stage: 'response_received',
        label: P1_LABELS['response_received'],
        details: { stopReason: 'stop', toolCallCount: live.toolCount },
      });
      // the exchange ends HERE; the turn settles only when no steer exchange
      // is queued (opencode session.idle discipline: the queued steer fires
      // on idle, its own completion settles the turn)
      live.exchangeDone?.();
      if (live.steerQueue.length === 0) live.settle();
      return;
    }
  }

  private currentSelectionLabel(): string {
    return this.modelCatalog?.find((entry) => entry.isDefault)?.model ?? 'account-default';
  }

  /** item/tool/call: execute through the juscite-gui MCP executor inline and
   * answer codex with the real result (this runtime keeps the tool loop
   * inside one executor turn - see header). */
  private async handleServerRequest(request: CodexServerRequest): Promise<unknown> {
    if (request.method !== 'item/tool/call') return undefined;
    const threadId = stringValue(request.params.threadId);
    const live = [...this.live.values()].find((entry) => entry.codexThreadId === threadId);
    const toolName = bareToolName(stringValue(request.params.tool));
    const callId = stringValue(request.params.callId);
    if (!live || !toolName || !callId) {
      throw new Error('Codex dynamic tool request was incomplete');
    }
    const { input } = live;
    const args = asObject(request.params.arguments);
    // V6 discipline: register the sighting before execution so the MCP
    // server's gui-tool-context resolution hits THIS thread/turn
    this.opts.guiTools?.record(input.threadId, threadId, toolName, input.turnId, callId);
    const callItem: TurnItem = {
      id: `item_${randomUUID()}`,
      turnId: input.turnId,
      threadId: input.threadId,
      role: 'tool',
      status: 'running',
      createdAt: new Date().toISOString(),
      kind: 'tool_call',
      toolName,
      callId,
      toolKind: 'tool_call',
      arguments: args,
    };
    input.createItem(callItem);
    input.emit('item_created', { item: callItem }, callItem.id);
    input.emit('tool_call_started', { toolName, callId, item: callItem }, callItem.id);
    live.toolCount += 1;
    input.emit('tool_call_ready', { toolName, callId, readyCount: live.toolCount }, callItem.id);
    const client = await this.executorClient();
    let outputText = '';
    let isError = false;
    if (!client) {
      isError = true;
      outputText = 'the juscite dynamic tool executor is unavailable';
    } else {
      try {
        const result = await client.callTool({ name: toolName, arguments: args }, undefined, { timeout: 600_000 });
        if ((result as any).isError === true) isError = true;
        const content = (result as any).content;
        if (Array.isArray(content)) {
          outputText = content
            .map((piece: any) => (piece?.type === 'text' ? String(piece.text ?? '') : JSON.stringify(piece)))
            .join('\n');
        } else if (typeof (result as any).structuredContent !== 'undefined') {
          outputText = JSON.stringify((result as any).structuredContent);
        } else {
          outputText = JSON.stringify(result);
        }
      } catch (err) {
        isError = true;
        outputText = err instanceof Error ? err.message : String(err);
      }
    }
    const resultItem: TurnItem = {
      ...callItem,
      id: `item_${randomUUID()}`,
      role: 'tool',
      status: isError ? 'failed' : 'completed',
      kind: 'tool_result',
      output: isError ? truncateToolText(outputText || 'tool error') : boundToolOutput(outputText),
      isError,
    };
    input.createItem(resultItem);
    input.emit('item_created', { item: resultItem }, resultItem.id);
    input.emit('tool_call_finished', { toolName, callId, item: resultItem }, callItem.id);
    return {
      contentItems: [{ type: 'inputText', text: outputText || (isError ? 'Error: tool failed.' : 'ok') }],
      success: !isError,
    };
  }
}
