/**
 * OpenCodeDelegate - TurnDelegate implementation delegating turns to the
 * opencode kernel (session per thread, prompt_async + global SSE mapping).
 * Event mapping table: docs/spec-shim-runtime.md §5.
 */
import { randomUUID } from 'node:crypto';
import type { TurnDelegate, DelegateTurnInput, ThreadSessions } from './types.js';
import type { TurnItem, TurnRecord } from '../contract/types.js';
import type { KernelSessionOps } from '../server/thread-ops.js';
import { mcpContextToolNameOf, type GuiToolContext } from '../server/gui-tools.js';
import { isAllowedToolId, bareToolName } from '../server/tool-allowlist.js';
import type { ApprovalGate } from '../server/approval-gate.js';
import type { UserInputGate } from '../server/user-input-gate.js';
import { OpencodeSidecar } from './opencode-runtime.js';
import { OpencodeClient, type OpencodeEvent } from './opencode-client.js';
import { boundToolOutput, truncateToolText } from '../tools/output-guard.js';
import type { SkillResolver, SkillResolution } from '../server/skills-bridge.js';
import type { McpToolProvider } from '../mcp/provider.js';
import type { MemoryTurnResolution, MemoryTurnResolver } from '../memory/memory-injector.js';
import type { QuotedRef } from '../shared/quoted-ref.js';
import { attachmentPromptBlocks, clampAttachmentContext } from '../attachments/attachment-turn.js';
import { isLegalResearchWorkflowPrompt, legalResearchStageInstruction } from '../mcp/research-workflow.js';
import { routeAutoModel, resolveSelectionModel, type KernelModelRef, type ModelCatalog } from '../server/model-face.js';

interface LiveTurn {
  input: DelegateTurnInput;
  sessionId: string;
  off: () => void;
  settle: (err?: Error) => void;
  resolve: () => void;
  reject: (err: any) => void;
  /** per-partID items - user-message echo parts must not bleed into the assistant's */
  textParts: Map<string, TurnItem>;
  reasoningParts: Map<string, TurnItem>;
  /** per-partID emitted visible-char counts - wire deltas are increments (FIX-02/BH-02) */
  textEmitted: Map<string, number>;
  reasoningEmitted: Map<string, number>;
  toolItems: Map<string, { callItemId: string; callItem: TurnItem; lastStatus?: string }>;
  /** usage emitted once per assistant message id (message.updated can repeat) */
  usageEmitted: Set<string>;
  /** steers waiting for the current exchange to end (runtime-side queue) */
  steerQueue: string[];
  /** BH-06/FIX-06: per-request tool map computed once at first fire and
   *  re-sent with every steer exchange - the kernel tool face must stay
   *  deny-by-default + legal whitelist mid-turn, never config defaults */
  restrictedTools: Record<string, boolean>;
  /** A6: kernel permission ids already surfaced as approvals (reconnect
   *  replay of permission.updated must not double-park the gate) */
  askedPermissions: Set<string>;
  /** a kernel exchange is in flight (prompt fired, idle not yet seen) */
  runInFlight: boolean;
  finished: boolean;
  /** P1 pipeline stages: kernel exchange index within the turn (0 = initial,
   *  +1 per steer exchange) - the original's stepIndex analog (agent-loop.js
   *  :1822 records input_received {stepIndex} per model step) */
  exchangeNo: number;
  /** last assistant finish reason seen on message.updated (stopReason source
   *  for the response_received stage details; original agent-loop.js:3264) */
  lastFinish?: string;
  /** exchangeNo whose response_received stage already emitted (once per
   *  exchange - message.updated finish and session.idle both converge it) */
  responseStageExchange: number;
  /** P1 tool_result_upload_wait: partIds whose tool result completed in this
   *  turn - a step>0 exchange re-uploads them to the kernel (original counts
   *  the turn's tool_result items, agent-loop.js:1835-1845) */
  toolResultsDone: Set<string>;
  /** B3-5/B5⑥ (2026-11-16): the text the kernel actually received for the
   * INITIAL exchange - input.prompt, or the research-advisory-augmented
   * kernelPrompt. The echo seed guard must compare against THIS, not the raw
   * input: the kernel seeds the assistant text part with the message text it
   * received, so a guard against the unaugmented prompt fails on research
   * turns and the whole advisory block ships as the assistant reply. Steer
   * exchanges send their own text and stay outside this guard (unchanged). */
  seedPrompt: string;
  /** A3+K1 (ROADMAP B7): the kernel model reference THIS turn runs on -
   * resolved once per turn (selection token -> catalog entry, "auto" routed
   * over the kernel-facing prompt) and re-sent with every steer exchange
   * (same turn, same model - the restrictedTools caching precedent). Absent
   * when no catalog/provider is wired (pre-B7 rigs) -> the kernel default
   * model applies and the wire stays byte-identical. */
  model?: KernelModelRef;
}

/** Original pipeline stage labels (agent-loop.js:126-140) - stable, shared
 * with the renderer contract (PipelineStageEvent carries stage+label+details,
 * original contracts/events.js:172-177). */
const PIPELINE_STAGE_LABELS: Record<string, string> = {
  setup: 'Setup',
  pre_start: 'Pre-Start',
  post_start: 'Post-Start',
  input_received: 'Input Received',
  input_cached: 'Input Cached',
  input_routed: 'Input Routed',
  input_compressed: 'Input Compressed',
  input_remembered: 'Input Remembered',
  pre_send: 'Pre-Send',
  post_send: 'Post-Send',
  prefix_stability_warning: 'Prefix Stability Warning',
  response_received: 'Response Received',
};

/** D3 ③: append the resolved skill injection block to the kernel-facing
 * prompt (no-op without a resolution or an empty one - pre-D3 turns keep
 * their exact prompt bytes). Exported for the codex delegate (ISSUES-05):
 * same injection channel, one implementation. */
export function withSkillInjection(prompt: string, resolution: SkillResolution | null): string {
  if (!resolution?.injectionText) return prompt;
  return `${prompt}\n\n${resolution.injectionText}`;
}

/**
 * A9 计划模式 (ROADMAP B7; original loop PLAN_MODE_INSTRUCTION,
 * agent-loop.js:144-153): the plan-mode guidance rides the kernel-facing
 * prompt as an advisory block - the architecture translation of the original
 * second system message after the byte-stable prefix (modeInstruction
 * channel). Active when the turn's effective mode is 'plan' OR a renderer
 * guiPlan context is present (original isPlanToolContextActive,
 * create-plan-tool.js:176-180). Read-only investigation discipline
 * (read/grep/find/ls 优先) + the create_plan save contract, text verbatim
 * from the original constant. Innermost wrap: skill/memory/attachment blocks
 * still append after it; the seedPrompt echo guard compares the full
 * kernel-facing text either way.
 */
export const PLAN_MODE_INSTRUCTION = [
  '你现在处于计划模式。内部思考、分析过程和计划内容均默认使用简体中文。',
  '先使用只读工具调查任务：优先使用 `read`、`grep`、`find` 和 `ls` 收集所需事实。',
  '在此模式下不要修改项目文件、应用编辑、运行 shell 命令或执行其他会改变状态的命令。',
  '充分理解任务后，调用 `create_plan` 工具，以 Markdown 保存完整的实施计划。',
  '第一次制定计划时使用 `operation: "draft"`，完善现有计划时使用 `operation: "refine"`；计划演进过程中可以多次调用 `create_plan`。',
  '写出具体、可执行的步骤（摘要、实施步骤、测试、风险），不要只写笼统意图。',
  '保存后，用简体中文向用户简短说明计划概要和需要审阅的内容。',
].join('\n');

/** Exported for the codex delegate (ISSUES-05): same injection channel. */
export function withPlanModeInjection(prompt: string, input: DelegateTurnInput): string {
  const planActive = input.mode === 'plan' || Boolean(input.guiPlan);
  if (!planActive) return prompt;
  return `${prompt}\n\n${PLAN_MODE_INSTRUCTION}`;
}

/** C1 注入通道 (ROADMAP B5, audit named-caliber-1.md §C1 ②-3): append the
 * resolved long-term-memory block to the kernel-facing prompt - the
 * architecture translation of the original model-request-layer memory
 * instructions (agent-loop.js memoryInstructions; format verbatim:
 * "Relevant long-term memories for this turn:\n- [{id}] ({scope}) {content}").
 * No-op without a resolution or an empty one - memory-less turns keep their
 * exact prompt bytes. */
/** Exported for the codex delegate (ISSUES-05): same injection channel. */
export function withMemoryInjection(prompt: string, resolution: MemoryTurnResolution | null): string {
  if (!resolution?.injectionText) return prompt;
  return `${prompt}\n\n${resolution.injectionText}`;
}

/** C4 注入通道 (ROADMAP B6, audit named-caliber-2.md §3 ② turn 集成): append
 * the resolved attachment blocks (textFallbacks + <attachment_context> with
 * file access/document map/OCR + the vision note) to the kernel-facing
 * prompt - the architecture translation of the original
 * attachResolvedAttachmentContextToHistory + attachTextFallbacksToLatestUser
 * Message. Appended LAST (after skill/memory): attachment content is
 * per-turn user content, closest to the message it rides. No-op without a
 * resolution - attachment-less turns keep their exact prompt bytes. */
/** Exported for the codex delegate (ISSUES-05): same injection channel. */
export function withAttachmentInjection(prompt: string, attachments: import('../attachments/attachment-turn.js').TurnAttachmentsResolution | undefined): string {
  if (!attachments) return prompt;
  const blocks = attachmentPromptBlocks(attachments);
  if (!blocks) return prompt;
  return `${prompt}\n\n${clampAttachmentContext(blocks)}`;
}

/** #101 会话引用批注 injection channel: append the turn's quote blocks
 * (quoted fragment + the user's annotation each) to the kernel-facing
 * prompt at session assembly - the model receives the reference plus the
 * annotation as deterministic context, zero new channel. Appended after the
 * attachment wrap: quotes are authored per-turn user content referencing
 * prior conversation, so they ride closest to the message it annotates.
 * No-op without refs - quote-less turns keep their exact prompt bytes
 * (the injection family rule). Clamped like the attachment face
 * (MAX_QUOTED_CONTEXT_CHARS). */
export const MAX_QUOTED_CONTEXT_CHARS = 16_000;

/** Exported for the codex delegate (ISSUES-05): same injection channel. */
export function withQuotedInjection(prompt: string, quoted: QuotedRef[] | undefined): string {
  if (!quoted || quoted.length === 0) return prompt;
  const lines: string[] = ['<quoted_references>'];
  quoted.forEach((ref, index) => {
    lines.push(`[引用${index + 1}] 来源会话 ${ref.sourceThread} · 第${ref.sourceSeq}条`);
    lines.push(ref.text.split(/\r?\n/).map((line) => `> ${line}`).join('\n'));
    if (ref.comment?.trim()) lines.push(`批注: ${ref.comment.trim()}`);
  });
  lines.push('</quoted_references>');
  const block = lines.join('\n');
  const clamped = block.length > MAX_QUOTED_CONTEXT_CHARS ? block.slice(0, MAX_QUOTED_CONTEXT_CHARS) : block;
  return `${prompt}\n\n${clamped}`;
}

export class OpenCodeDelegate implements TurnDelegate, KernelSessionOps {
  readonly name = 'opencode';
  private live = new Map<string, LiveTurn>(); // by runtime turn id
  /** steers that arrived before the turn's kernel session existed (sidecar warmup) */
  private steerBuffer = new Map<string, string[]>();
  /** BH-22/FIX-21: turns whose execute() already returned - steer() drops their
   *  steers with a named log instead of stranding them in steerBuffer forever
   *  (turn ids are unique, nothing ever re-executes a closed id) */
  private closedTurns = new Set<string>();

  constructor(
    private sidecar: OpencodeSidecar,
    private client: OpencodeClient,
  private opts: {
    agent?: string;
    guiTools?: GuiToolContext;
    provider?: { id: string; model: string };
    /** A3+K1 (ROADMAP B7): the served-model catalog. Wired together with
     * provider (provider.id names the opencode.json provider the catalog
     * entries live under); absent = no per-turn model channel (pre-B7 rigs,
     * kernel default model applies). */
    modelCatalog?: ModelCatalog;
    approvalGate?: ApprovalGate;
    userInputGate?: UserInputGate;
    /** B5: external MCP provider - the research-prompt pkulaw wait and the
     * catalog's named tool registration live here (same process). */
    mcp?: McpToolProvider;
    /** D3 技能注入 (ROADMAP B4): per-turn skill resolution over the shared
     * catalog. When wired (serve-entry), a matched turn gets the skill
     * instruction block appended to the kernel prompt (the original
     * contextInstructions channel translated to this architecture, B5⑥
     * advisory precedent) plus a pipeline_stage 'input_remembered' event
     * carrying the resolution (probe-assertable observability). Absent = no
     * injection (pre-B4 delegates/probes keep their exact behavior). */
    skills?: SkillResolver;
    /** C1 记忆注入 (ROADMAP B5): per-turn memory retrieval + instruction
     * block over the FileMemoryStore (createFileMemoryTurnResolver). Same
     * injection channel as skills; observability rides pipeline_stage
     * 'input_remembered' (memory details) and diagnostics.lastInjectedIds.
     * Absent = no injection. */
    memory?: MemoryTurnResolver;
    /** A8 子代理委派 (ROADMAP B7): the delegation runtime's chip index - for a
     * delegate_task kernel tool part, childOfCall(callId) yields the renderer
     * child payload ({parentThreadId, parentTurnId, childId, childLabel?,
     * childStatus, childSeq}, the exact AppShell normalizeChildMetadata read
     * shape) once the child run exists. The delegate attaches it to the call's
     * completion frames so the tool block keeps the child chip after the
     * kernel canonical frames land. Absent (pre-A8 rigs) = frames unchanged. */
    delegation?: { childOfCall(callId: string): object | undefined };
  } = {},
    private sessions?: ThreadSessions,
  ) {
    // event routing happens per-turn via the subscription taken in execute();
    // a constructor-level global router here would double-handle every event
    // (duplicate deltas / tool_result items) alongside the per-turn one.
  }

  async execute(input: DelegateTurnInput): Promise<void> {
    // BH-07/FIX-07: the abort listener must exist from execute entry - one
    // registered only after sessionCreate never fires for a signal aborted
    // during sidecar warmup (a listener added to an already-aborted signal is
    // a no-op, DOM semantics), so dispatch manually once in that case.
    let kernelSession: string | undefined;
    const onAbort = () => {
      if (kernelSession !== undefined) void this.client.sessionAbort(kernelSession).catch(() => {});
    };
    if (input.signal.aborted) onAbort();
    else input.signal.addEventListener('abort', onAbort);

    // BH-07/FIX-07: an interrupt landing anywhere in the warmup chain below
    // (ensureReady alone can span seconds when cold) must stop the turn
    // BEFORE the prompt fires - bailing here sends nothing to the kernel (no
    // quota burned, no ghost events under an already-aborted turn id). The
    // buffer/closed cleanup mirrors the execute-finally contract: this turn
    // id will never execute again, late steers must be dropped, not stranded.
    const aborted = (): boolean => {
      if (!input.signal.aborted) return false;
      this.steerBuffer.delete(input.turnId);
      this.closedTurns.add(input.turnId);
      return true;
    };
    if (aborted()) return;
    // P1 pipeline_stage 'setup' - the turn pipeline begins (original records
    // it first inside the turn try-block, agent-loop.js:1618). Warmup, session
    // wiring and the exchange stages follow; kernel-internal steps (cache
    // heal / skill routing / compaction / prefix checks) have no delegate-side
    // counterpart, so their stage values are honestly absent here.
    input.emit('pipeline_stage', { stage: 'setup', label: PIPELINE_STAGE_LABELS['setup'] });
    // D3 技能注入 (ROADMAP B4): trigger-match the conversation content against
    // the shared skill catalog (explicit/command/pattern/fileType classes,
    // priority-sorted, active limit 3, 24KB budget with annotated truncation).
    // Fail-open like the B5 MCP init: a catalog problem never breaks the turn
    // (injection is an enhancement, not a gate). No match -> zero events, zero
    // prompt change (the pre-D3 turn shape is byte-identical).
    let skillResolution: SkillResolution | null = null;
    if (this.opts.skills) {
      try {
        await this.opts.skills.ready();
        if (!aborted()) {
          // 技能域搬迁（2026-11-25）：resolveTurn 改异步（memory resolver 同款
          // 形状）——注入决策经 skills DSH 插件 /resolve-turn 承接面（skills-bridge
          // in-process 投影）。
          skillResolution = await this.opts.skills.resolveTurn({ prompt: input.prompt });
          if (skillResolution.instructions.length > 0) {
            // original recordPipelineStage 'input_remembered' role: memory +
            // skill instructions recorded onto the turn pipeline (agent-loop
            // resolves skills in the same input stage, agent-loop.js:1938);
            // the payload carries the injected CONTENT so events/SSE/replay
            // are the assertion surface (work order D3 ③).
            input.emit('pipeline_stage', {
              stage: 'input_remembered',
              label: PIPELINE_STAGE_LABELS['input_remembered'],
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
        skillResolution = null;
      }
      if (aborted()) return;
    }
    // C1 记忆注入 (ROADMAP B5): retrieve once per turn and record the block on
    // the turn pipeline (original recordPipelineStage 'input_remembered'
    // covers memory + skill instructions, agent-loop.js:1938; retrieveMemories
    // turn-cache semantics). Fail-open like the D3 skill resolution: a store
    // problem never breaks the turn. No match -> zero events, zero prompt
    // change; diagnostics.lastInjectedIds is updated inside the resolver.
    let memoryResolution: MemoryTurnResolution | null = null;
    if (this.opts.memory) {
      try {
        if (!aborted()) {
          memoryResolution = await this.opts.memory.resolveTurn({
            prompt: input.prompt,
            threadId: input.threadId,
            turnId: input.turnId,
            workspace: input.workspace,
          });
          if (memoryResolution.instructions.length > 0) {
            input.emit('pipeline_stage', {
              stage: 'input_remembered',
              label: PIPELINE_STAGE_LABELS['input_remembered'],
              details: {
                memoryIds: memoryResolution.memoryIds,
                instructions: memoryResolution.instructions,
              },
            });
          }
        }
      } catch (err) {
        process.stderr.write(`[juscite runtime] memory injection skipped: ${err instanceof Error ? err.message : String(err)}\n`);
        memoryResolution = null;
      }
      if (aborted()) return;
    }
    // B5 ③: research prompts that name 北大法宝/PKULaw/法律调研/多源调研 wait
    // for an enabled pkulaw* MCP server to finish initializing, at most 30s
    // (original runtime-factory.js listTools gate). A failed/slow source never
    // breaks the turn - the wait is bounded and diagnostics stay named.
    if (this.opts.mcp) {
      try {
        await this.opts.mcp.prepareForPrompt(input.prompt);
      } catch {
        // MCP initialization is fail-open for the main flow (§B5 ①)
      }
      if (aborted()) return;
    }
    await this.sidecar.ensureReady();
    if (aborted()) return;
    await this.client.ensurePump();
    if (aborted()) return;

    // one kernel session per runtime thread - the kernel keeps conversation
    // history in the session, so subsequent turns continue in context (A1
    // 多轮上下文连续; arch03 §1.4 前端会话↔opencode session 映射复用)
    let sessionId = this.sessions?.getThreadSession(input.threadId);
    if (!sessionId) {
      sessionId = await this.client.sessionCreate(`Juscite thread ${input.threadId}`);
      this.sessions?.setThreadSession(input.threadId, sessionId);
    }
    kernelSession = sessionId; // the entry-registered abort listener can now reach the kernel
    // computed before the live entry exists, so any fireSteer (late-duplicate
    // session.idle included) always finds a ready map on the LiveTurn
    // B4-2/D3: active skills' allowedToolNames narrow the face for the whole
    // turn (steer exchanges reuse live.restrictedTools - same turn, same face)
    const restrictedTools = await this.restrictedTools(skillResolution?.allowedToolNames);
    // B5 ⑥: research-workflow prompts carry the legal-research advisory
    // (plan guidance + required report sections) as a system-style block on
    // the kernel prompt; the user-visible prompt item keeps the original.
    // Computed BEFORE the live entry: the echo seed guard compares against
    // this kernel-facing text (see LiveTurn.seedPrompt).
    // D3 ③: the resolved skill instruction block rides the same channel
    // (appended last - each instruction is self-describing "Active Skill:"),
    // and seedPrompt below stays the FULL kernel-facing text so the echo
    // guard holds on injected turns too.
    // C1 ④: the memory instruction block appends after the skill block (the
    // seed guard covers the whole kernel-facing text either way).
    // C4 ⑤: the attachment blocks (textFallbacks + <attachment_context> +
    // vision note) append after memory - per-turn user content rides closest
    // to the message; the seed guard covers them the same way.
    // A9 ⑥: the plan-mode instruction is the innermost wrap (plan-active
    // turns only; agent-mode turns keep byte-identical prompts).
    // #101 ⑦: the quote blocks append after the attachment wrap (authored
    // per-turn user content referencing prior conversation - closest to the
    // message it annotates); quote-less turns keep byte-identical prompts.
    const kernelPrompt = withQuotedInjection(
      withAttachmentInjection(
        withMemoryInjection(
          withSkillInjection(
            withPlanModeInjection(
              isLegalResearchWorkflowPrompt(input.prompt)
                ? `${input.prompt}\n\n${legalResearchStageInstruction({ planPublished: false, reportComplete: false })}`
                : input.prompt,
              input,
            ),
            skillResolution,
          ),
          memoryResolution,
        ),
        input.attachments,
      ),
      input.quoted,
    );
    // A3+K1 (ROADMAP B7): resolve THIS turn's kernel model reference once -
    // selection token -> catalog entry; "auto" routes over the USER's prompt.
    // B7-1/A3+K1 (2026-11-16): the earlier revision routed over the augmented
    // kernelPrompt - but the original baseline is the user text
    // (agent-loop.js:1888-1893 latestRequest: turn?.prompt -> auto-model-router
    // fallbackAutoRoute). Injection blocks (research advisory / skill
    // instructions / memory / <attachment_context>) routinely push the length
    // past the 800 threshold and carry strong keywords (implement/重构/
    // 架构设计), so plain legal Q&A got lifted to pro (~3x cost) - exactly the
    // over-routing autoModelHeuristic's comment guards against. Requires BOTH
    // catalog and provider (provider.id = the opencode.json provider id);
    // otherwise no model param rides and the kernel default (config.model)
    // applies - pre-B7 wire, byte-identical.
    const turnModel: KernelModelRef | undefined =
      this.opts.modelCatalog && this.opts.provider
        ? {
            providerID: this.opts.provider.id,
            modelID:
              input.model?.trim().toLowerCase() === 'auto'
                ? routeAutoModel(input.prompt, this.opts.modelCatalog)
                : resolveSelectionModel(input.model, this.opts.modelCatalog),
          }
        : undefined;
    const live: LiveTurn = {
      input,
      sessionId,
      restrictedTools,
      seedPrompt: kernelPrompt,
      model: turnModel,
      off: () => {},
      settle: () => {},
      resolve: () => {},
      reject: () => {},
      textParts: new Map(),
      reasoningParts: new Map(),
      textEmitted: new Map(),
      reasoningEmitted: new Map(),
      toolItems: new Map(),
      usageEmitted: new Set(),
      askedPermissions: new Set(),
      steerQueue: [],
      runInFlight: false,
      finished: false,
      exchangeNo: 0,
      responseStageExchange: -1,
      toolResultsDone: new Set(),
    };
    // wire the real resolvers BEFORE prompt_async: a terminal event arriving
    // while the HTTP call is in flight must settle this promise, not a no-op
    // (a missed settle hangs the turn as 'running' until process restart)
    const settled = new Promise<void>((resolve, reject) => {
      live.resolve = resolve;
      live.reject = reject;
    });
    // BH-08 (FIX-08): a sidecar death mid-turn means the terminal kernel event
    // never arrives - awaiting `settled` alone would hang execute forever, so
    // the finally below (live entry + onEvent handler release) never runs: one
    // leaked handler per broken stream, and the next turn on the same session
    // double-emits through the stale handler. Guardrail trips and interrupts
    // abort this signal (TurnManager trip()/interruptTurn), so racing that
    // abort releases live + handler the moment the turn is terminated.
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
    live.off = this.client.onEvent((ev) => {
      // session isolation: ignore events of other sessions, but tolerate
      // kernels that omit sessionID on the event properties
      const evSession = ev.properties?.sessionID;
      if (typeof evSession === 'string' && evSession !== live.sessionId) return;
      this.onSessionEvent(live, ev);
    });
    this.live.set(input.turnId, live);
    // V6 (2026-11-16): register the owning turn BEFORE the kernel prompt fires.
    // Live forensics: the kernel can execute an MCP tool in the same
    // millisecond it streams the tool-part SSE frame (part sighting
    // 14:11:03.894 / tool failure 14:11:03.895), so part-sighting-only
    // context recording loses that race and every first knowledge/skill tool
    // call in a turn died with "no active thread context". The turn-level
    // record cannot race: it exists before prompt_async is even sent.
    this.opts.guiTools?.beginTurn(input.threadId, live.sessionId, input.turnId);

    try {
      // steers that arrived during sidecar warmup (before the session existed)
      // join the queue - they fire when the initial exchange goes idle
      const buffered = this.steerBuffer.get(input.turnId) ?? [];
      this.steerBuffer.delete(input.turnId);
      live.steerQueue.push(...buffered);
      live.runInFlight = true;
      // BH-07/FIX-07: last window before the kernel exchange fires - an abort
      // that landed while the turn was wiring up still stops the prompt (the
      // finally below unwires the just-registered live entry)
      if (input.signal.aborted) return;
      // P1 pipeline stages around the initial kernel exchange (original
      // per-step order: input_received -> ... -> pre_send -> post_send ->
      // response_received, agent-loop.js:1822/:3039/:3068/:3264). The initial
      // exchange is step 0; a fresh turn carries no tool results yet, so
      // tool_result_upload_wait (step>0-only) honestly never fires here.
      // C4: pre_send carries the original attachmentRequestPipelineDetails
      // (agent-loop.js:3044-3054) - the probe-assertable surface that the
      // resolved attachments reached the kernel send.
      this.stage(live, 'input_received', { stepIndex: live.exchangeNo });
      const attachmentDetails = input.attachments?.pipelineDetails ?? {};
      this.stage(live, 'pre_send', Object.keys(attachmentDetails).length > 0 ? attachmentDetails : undefined);
      // C4: image attachments ride the kernel exchange as data-URL file parts
      // (visual models only - resolveTurnAttachments routed text-only models
      // to the textFallback channel already).
      const imageFiles = (input.attachments?.imageAttachments ?? []).map((image) => ({
        mime: image.mimeType,
        filename: image.name,
        url: `data:${image.mimeType};base64,${image.dataBase64}`,
      }));
      // BH-08 (FIX-08): both waits race the abort - no await in here may
      // outlive the turn's termination (a hung prompt_async on a dead sidecar
      // must not strand the live entry any more than a missing terminal event)
      // post_send fires only on actual acceptance (an aborted race must not
      // record a send that never happened; the TurnManager emit guard drops
      // late frames anyway once the signal is aborted)
      const fired = this.client
        .sessionPromptAsync(sessionId, live.seedPrompt, live.restrictedTools, imageFiles.length > 0 ? imageFiles : undefined, live.model)
        .then(() => this.stage(live, 'post_send'));
      await Promise.race([fired, abortSettle]);
      await Promise.race([settled, abortSettle]);
    } finally {
      live.off();
      this.live.delete(input.turnId);
      // V6: the turn registration must not outlive the turn (a late MCP call
      // after completion/interrupt stays an orphan: named refusal, no ghost
      // attribution to a finished turn).
      this.opts.guiTools?.endTurn(input.threadId, input.turnId);
      this.steerBuffer.delete(input.turnId); // turn over - late steers cannot reach it
      this.closedTurns.add(input.turnId); // BH-22/FIX-21: steer() drops, never re-buffers
      // A6: no approval may outlive its turn - expire the still-pending ones
      // (the parked kernel asks get their 'reject' answer, cards resolve
      // 'expired'). Runs on every exit path: idle, error, abort, guardrail.
      this.opts.approvalGate?.expireTurn(input.turnId);
      // A7: no user input may outlive its turn either - converge still-pending
      // inputs to cancelled (audit §A7 ②-4: turn 中断时 pending 输入必须收敛，
      // 防僵尸挂起). The parked MCP ask returns {status:'cancelled'} so the
      // kernel-side tool call settles instead of hanging the session.
      this.opts.userInputGate?.cancelTurn(input.turnId);
    }
  }

  /** P1 pipeline_stage helper (original recordPipelineStage shape:
   * {stage, label, details?} - agent-loop.js:4287-4295; details omitted when
   * empty, exactly like the original spread). */
  private stage(live: LiveTurn, stage: string, details?: Record<string, unknown>): void {
    live.input.emit('pipeline_stage', {
      stage,
      label: PIPELINE_STAGE_LABELS[stage] ?? stage,
      ...(details && Object.keys(details).length > 0 ? { details } : {}),
    });
  }

  /** response_received for the CURRENT exchange, once per exchange (both the
   * message.updated finish and the session.idle convergence route here; the
   * original records it per model step end with {stopReason, toolCallCount},
   * agent-loop.js:3262-3266). */
  private responseReceived(live: LiveTurn): void {
    if (live.responseStageExchange === live.exchangeNo) return;
    live.responseStageExchange = live.exchangeNo;
    this.stage(live, 'response_received', {
      stopReason: live.lastFinish ?? 'idle',
      toolCallCount: live.toolItems.size,
    });
  }

  /** Fire one queued steer exchange; kernel is idle here, so prompt_async runs. */
  private fireSteer(live: LiveTurn): void {
    const text = live.steerQueue.shift()!;
    live.runInFlight = true;
    // a steer exchange is a step>0 model request within the SAME turn - the
    // original pipeline stages apply, plus tool_result_upload_wait when this
    // turn already completed tool results (they ride the next kernel request;
    // original counts the turn's tool_result items, agent-loop.js:1835-1845,
    // toolResultCount>0 guard included)
    live.exchangeNo += 1;
    this.stage(live, 'input_received', { stepIndex: live.exchangeNo });
    const toolResultCount = live.toolResultsDone.size;
    if (toolResultCount > 0) {
      live.input.emit('tool_result_upload_wait', { status: 'waiting', toolResultCount });
    }
    this.stage(live, 'pre_send');
    this.client
      // A3+K1: a steer exchange is the SAME turn - it re-sends the turn's
      // resolved model reference (live.model), never a fresh resolution
      .sessionPromptAsync(live.sessionId, text, live.restrictedTools, undefined, live.model)
      .then(() => this.stage(live, 'post_send'))
      .catch((err: unknown) => {
        // BH-05 (FIX-05): these steers were already accepted and broadcast
        // (turn_steered) - a kernel refusal here (sidecar crash/restart window)
        // must not silently evaporate them behind a fake 'completed'. Converge
        // with a NAMED failure: rejecting execute makes TurnManager emit the
        // 'error' event and finish the turn 'failed'; the remaining queue dies
        // with the turn (retrying a dead kernel would only re-fail).
        const detail = err instanceof Error ? err.message : String(err);
        live.settle(new Error(`steer re-send failed: ${detail}`));
      });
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
        // BH-22 (FIX-21): this turn's execute() already returned (the
        // execute-finally -> finishTurn window, or after) - no live entry will
        // ever drain a buffer entry now. Drop with a named log instead of
        // stranding the text in steerBuffer forever.
        process.stderr.write(`[juscite runtime] steer dropped: turn ${turn.id} is no longer running\n`);
        return;
      }
      // the turn is executing but its kernel session does not exist yet
      // (sidecar warmup) - buffer it; execute() flushes into the queue
      const buf = this.steerBuffer.get(turn.id) ?? [];
      buf.push(text);
      this.steerBuffer.set(turn.id, buf);
      return;
    }
    // SPEC §4 named choice: session-internal message injection, runtime-queued.
    // Kernel fact (forensics 2026-11-15): a prompt_async accepted while the
    // kernel is busy is stored but NOT auto-run (message row stranded, no
    // assistant reply) - so the queue drains only when the session goes idle.
    if (live.runInFlight) {
      live.steerQueue.push(text);
      return;
    }
    this.fireSteer(live);
  }

  /**
   * Per-request deny-by-default tool map (SPEC §5 restrictedTools; arch03 §1.5):
   * enumerate every kernel tool id, default all to false, then allow the NAMED
   * allow-list (B3 flip 2026-11-15, audit B1 §②-3/③: 放行表=具名清单，非前缀
   * 猜测) - the 11 legal-domain tool names + the juscite-gui GUI tools
   * (exact-name match after ONE server-id prefix strip; bare names match for
   * kernels that forward MCP ids unprefixed; server/tool-allowlist.ts).
   * The old pkulaw-/yuandian/qcc-legal- prefix regexes matched none of the
   * legal-domain names (registered tools stayed denied) and allowed unseen
   * external tools on sight - both sides of that are gone; B5 servers add
   * their exact names to the list when they land.
   *
   * A6 (SPEC §6) — B2-2/A6 护栏反转修复 (2026-11-15): the earlier revision let
   * an ASKING approval policy (on-request/suggest/untrusted) ENABLE the
   * dangerous built-ins (bash/edit/webfetch) betting on the kernel permission
   * gate (`permission:{bash:'ask'}`). Live forensics: the 1.19.5 serve binary
   * executes its own built-ins WITHOUT asking (no permission.asked), and the
   * kernel gives MCP calls no gate either - so "asking" policies were WIDER
   * than auto (bash/edit/webfetch ran ungated on real kernels: guardrail
   * inversion). The built-ins now stay denied for EVERY policy; the
   * interactive approval that actually suspends calls on this kernel is the
   * MCP-executor gate (approval-gate.ts askToolApproval), which only governs
   * juscite-gui MCP tools. Stray kernel permission asks are still handled
   * below (asking policy → card, otherwise fail-closed reject).
   *
   * B4-2/D3 白名单联动 (2026-11-16): a turn whose ACTIVE SKILLS declare a
   * narrow allowedTools face (skill-injection SkillResolution.allowedToolNames)
   * now INTERSECTS the tool face with it - the original semantics
   * (agent-loop.js:1959 allowedToolNamesWithGuiStateTools -> toolContext ->
   * capability-registry.js:105-107 `return !allowed || allowed.includes(toolName)`:
   * a skill-declared narrow face hard-filters the model-visible catalog).
   * Before this fix the declaration was diagnostics-only while skill-catalog's
   * instruction text told the model "Allowed tools: ..." - a constraint that
   * did not exist. Layering: the named static allow-list stays the SECURITY
   * ceiling (a skill declaring bash still gets bash=false); the skill face is
   * a CAPABILITY narrowing on top. Always-available rungs of the original
   * merge (agent-loop.js:1380) carry over: todo_list/todo_write and
   * resolve_legal_document_template are unconditional; the conditional rungs
   * (activeGoal -> get_goal/update_goal, planTurnActive -> create_plan,
   * prompt-dependent web_search/knowledge) stay OUT - this delegate side has
   * no goal/plan activation signal to key them on and inventing one would be
   * new semantics, not translation. Names may be bare (skill.json face) or
   * kernel-prefixed; both match via the own-server prefix strip.
   */
  private static readonly ASKING_POLICIES = new Set(['on-request', 'suggest', 'untrusted']);
  /** Original allowedToolNamesWithGuiStateTools unconditional rungs. */
  private static readonly SKILL_NARROW_ALWAYS_AVAILABLE = new Set(['todo_list', 'todo_write', 'resolve_legal_document_template']);
  private async restrictedTools(allowedToolNames?: string[]): Promise<Record<string, boolean>> {
    let ids: string[] = [];
    try {
      ids = await this.client.toolIds();
    } catch {
      // enumeration failed -> config-layer static denies (writeConfig tools)
      // remain the only guard; request-level stays all-off for the known set
      return { bash: false, edit: false, write: false, apply_patch: false, task: false, webfetch: false, websearch: false };
    }
    // skill-declared narrow face: undefined/empty = no narrowing (the catalog
    // ships all-empty allowedTools - the pre-B4 face stays byte-identical)
    const skillNarrow = allowedToolNames && allowedToolNames.length > 0
      ? new Set([...allowedToolNames, ...OpenCodeDelegate.SKILL_NARROW_ALWAYS_AVAILABLE])
      : undefined;
    const map: Record<string, boolean> = {};
    for (const id of ids) {
      // static named allow-list = security ceiling; skill face = capability
      // narrowing (bare or kernel-prefixed names both hit the narrow set)
      map[id] = isAllowedToolId(id) && (!skillNarrow || skillNarrow.has(id) || skillNarrow.has(bareToolName(id)));
    }
    return map;
  }

  private onSessionEvent(live: LiveTurn, ev: OpencodeEvent): void {
    const { input } = live;
    const p = ev.properties ?? {};
    switch (ev.type) {
      case 'message.part.updated': {
        const part = p.part ?? {};
        const partId = String(part.id ?? randomUUID());
        const type = String(part.type ?? '');
        const nowIso = () => new Date().toISOString();
        if (type === 'text') {
          const finished = Boolean(part.time?.end);
          let item = live.textParts.get(partId);
          let created = false;
          if (item === undefined) {
            // the kernel seeds the assistant text part with the message text it
            // RECEIVED on creation (observed live: echo shows the user their
            // own text as the reply). Exact-match guard against live.seedPrompt
            // - the kernel-facing initial prompt - so a research-advisory
            // augmented send (B3-5/B5⑥) still guards (the seed is the augmented
            // kernelPrompt, not the raw user prompt). No fuzzy matching (owner
            // ruling style: fixed kernel constants only).
            const seed = String(part.text ?? '');
            item = {
              id: `item_${randomUUID()}`,
              turnId: input.turnId,
              threadId: input.threadId,
              role: 'assistant',
              status: finished ? 'completed' : 'running',
              createdAt: nowIso(),
              kind: 'assistant_text',
              text: seed === live.seedPrompt ? '' : seed,
              ...(finished ? { finishedAt: nowIso() } : {}),
            };
            live.textParts.set(partId, item);
            created = true;
            // the renderer instantiates bubbles from item_created - required
            // for assistant text/reasoning (owner-visible: reply never rendered)
            input.emit('item_created', { item }, item.id);
          } else {
            item.text = String(part.text ?? '');
            if (finished) {
              item.status = 'completed';
              item.finishedAt = nowIso();
            }
          }
          // the renderer renders assistant text ONLY from *_delta events
          // (emitItem ignores assistant_text/item_completed). BH-02 (FIX-02):
          // the wire delta text is an INCREMENT of the accumulated part text
          // (emittedLength diff) - consumers (renderer onDeltas append, shell
          // proxy concat, original runtime agent-loop slice) all treat delta
          // text as append-only. The creation frame always emits (empty when
          // the echo guard nulled the seed: carries the item, zero content);
          // later frames emit only when new text arrived, so the finish frame
          // re-sends only the remainder, never the full text again.
          const full = item.text ?? '';
          const emitted = live.textEmitted.get(partId) ?? 0;
          const increment = full.slice(emitted);
          if (created || increment.length > 0) {
            live.textEmitted.set(partId, full.length);
            input.emit('assistant_text_delta', { item: { ...item, text: increment } }, item.id);
          }
          if (finished) {
            input.createItem(item);
            input.emit('item_completed', { item }, item.id);
          }
        } else if (type === 'reasoning') {
          const finished = Boolean(part.time?.end);
          let item = live.reasoningParts.get(partId);
          let created = false;
          if (item === undefined) {
            item = {
              id: `item_${randomUUID()}`,
              turnId: input.turnId,
              threadId: input.threadId,
              role: 'assistant',
              status: finished ? 'completed' : 'running',
              createdAt: nowIso(),
              kind: 'assistant_reasoning',
              text: String(part.text ?? ''),
              ...(finished ? { finishedAt: nowIso() } : {}),
            };
            live.reasoningParts.set(partId, item);
            created = true;
            input.emit('item_created', { item }, item.id);
          } else {
            item.text = String(part.text ?? '');
            if (finished) {
              item.status = 'completed';
              item.finishedAt = nowIso();
            }
          }
          // BH-02 (FIX-02): reasoning deltas are increments too - same
          // emittedLength diff as the text branch above
          const full = item.text ?? '';
          const emitted = live.reasoningEmitted.get(partId) ?? 0;
          const increment = full.slice(emitted);
          if (created || increment.length > 0) {
            live.reasoningEmitted.set(partId, full.length);
            input.emit('assistant_reasoning_delta', { item: { ...item, text: increment } }, item.id);
          }
          if (finished) {
            input.createItem(item);
            input.emit('item_completed', { item }, item.id);
          }
        } else if (type === 'tool') {
          const state = part.state ?? {};
          // A9 guiPlan 渲染事件: items/events carry the BARE tool name - the
          // kernel prefixes our own MCP server ids onto the wire
          // (`juscite-gui_create_plan`), but the renderer contract only knows
          // bare names (the original registered in-process tools unprefixed;
          // AppShell isPlanItem matches `toolName === "create_plan"` exactly,
          // and the PlanPanel never renders off a prefixed id). The strip is
          // bounded to our own `juscite-*` server namespace (bareToolName);
          // foreign kernel ids pass through unchanged.
          const toolName = bareToolName(String(part.tool ?? state.title ?? 'tool'));
          let tracked = live.toolItems.get(partId);
          if (!tracked) {
            // A4/B3: a local MCP tool (GUI goal/todo/create_plan/user_input or
            // the skill quartet) part sighting happens right before the kernel
            // executes the MCP call - record the owning thread so the MCP
            // server's /gui-tool-context resolution hits THIS thread
            // (gui-tools.ts exact-tool record ladder)
            const contextTool = mcpContextToolNameOf(toolName);
            if (contextTool && this.opts.guiTools) this.opts.guiTools.record(input.threadId, live.sessionId, contextTool, input.turnId, partId);
            const callItem: TurnItem = {
              id: `item_${randomUUID()}`,
              turnId: input.turnId,
              threadId: input.threadId,
              role: 'tool',
              status: state.status === 'completed' || state.status === 'error' ? 'completed' : 'running',
              createdAt: nowIso(),
              kind: 'tool_call',
              toolName,
              callId: partId,
              toolKind: 'tool_call',
              arguments: (state.input ?? {}) as Record<string, unknown>,
            };
            tracked = { callItemId: callItem.id, callItem, lastStatus: String(state.status ?? '') };
            live.toolItems.set(partId, tracked);
            input.createItem(callItem);
            input.emit('item_created', { item: callItem }, callItem.id);
            // FIX-22: carry the full item contract object (original ItemEvent,
            // contracts/events.js:72-80, requires item: TurnItem; renderer
            // drops the whole frame when event.item is absent - AppShell:4483)
            input.emit('tool_call_started', { toolName, callId: partId, item: callItem }, callItem.id);
            // P1 tool_call_ready: the kernel decided and surfaced the call -
            // from the runtime vantage it is ready to run (original emits it
            // right after the tool_call item exists and before dispatch,
            // agent-loop.js:3213-3219; payload {toolName, callId, readyCount}
            // per ToolCallReadyEvent, contracts/events.js:123-128 - renderer
            // toolReadyFromEvent reads callId/toolName and DROPS the frame when
            // either is empty). readyCount = calls readied in this turn so far
            // (original chunk path reports its ready-count at that moment).
            input.emit('tool_call_ready', { toolName, callId: partId, readyCount: live.toolItems.size }, callItem.id);
          } else if (String(state.status ?? '') !== tracked.lastStatus) {
            // tool_call item mutates in place (pending -> running -> ...) -
            // item_updated is the contract channel for that (P0 kind set)
            tracked.lastStatus = String(state.status ?? '');
            input.emit('item_updated', { item: tracked.callItem }, tracked.callItemId);
          }
          if (state.status === 'completed' || state.status === 'error') {
            // completed tool result of this turn - a later steer exchange
            // re-uploads it to the kernel (tool_result_upload_wait counts it)
            live.toolResultsDone.add(partId);
            const isError = state.status === 'error';
            const resultItem: TurnItem = {
              id: `item_${randomUUID()}`,
              turnId: input.turnId,
              threadId: input.threadId,
              role: 'tool',
              status: isError ? 'failed' : 'completed',
              createdAt: nowIso(),
              kind: 'tool_result',
              toolName,
              callId: partId,
              toolKind: 'tool_call',
              // §11 工具输出截断（guardrail ①，delegate 落点）：tool_result 的
              // 账本/SSE/UI 镜像必经收口（清单 >100KB 计数摘要、文本 >8000
              // 头尾截断+省略标注——output-guard.ts）。小输出保形不改动。
              output: isError ? truncateToolText(String(state.error ?? 'tool error')) : boundToolOutput(state.output ?? ''),
              isError,
            };
            // A8 (ROADMAP B7): a delegate_task call whose child run exists by
            // completion time carries the renderer child payload on BOTH
            // completion frames (event-level `child`, the exact
            // normalizeChildMetadata shape) - the kernel canonical frames are
            // the LAST upserts for this callId's tool block, so without this
            // the child chip the milestones raised would be erased on landing
            const child = this.opts.delegation?.childOfCall(partId);
            input.createItem(resultItem);
            input.emit('item_created', { item: resultItem, ...(child ? { child } : {}) }, resultItem.id);
            // FIX-22: carry the full item on finish too - the original reducer
            // upserts tool frames by event.item (runtime-event-reducer.js:46-49,
            // 'replace'); the result item is the final state (output/isError)
            input.emit('tool_call_finished', { toolName, callId: partId, item: resultItem, ...(child ? { child } : {}) }, tracked.callItemId);
          }
        }
        break;
      }
      case 'message.updated': {
        const info = p.info ?? {};
        if (info.role === 'assistant') {
          // stopReason source for the response_received stage details (original
          // records {stopReason, toolCallCount} per step end, agent-loop.js:3264)
          if (info.finish) live.lastFinish = String(info.finish);
          // the kernel finished the assistant message = the exchange response
          // is fully received (fires once per exchange via responseReceived)
          if (info.finish) this.responseReceived(live);
          // SPEC §11 usage 必发: token/cost observability per turn; guard by
          // message id - message.updated can fire repeatedly with finish set
          const msgId = String(info.id ?? '');
          if (info.finish && msgId && !live.usageEmitted.has(msgId)) {
            live.usageEmitted.add(msgId);
            const tokens = (info.tokens ?? {}) as Record<string, any>;
            const inputTokens = Number(tokens.input ?? 0);
            const outputTokens = Number(tokens.output ?? 0);
            const cacheRead = Number(tokens.cache?.read ?? 0);
            const cacheWrite = Number(tokens.cache?.write ?? 0);
            const cacheTotal = cacheRead + cacheWrite;
            input.emit('usage', {
              model: `${String(info.providerID ?? '')}/${String(info.modelID ?? '')}`,
              // BH-11 (FIX-11): the renderer reads event.usage
              // (usageFromCore, AppShell) with the original UsageSnapshot
              // field names - a flat {tokens,cost}-only payload left
              // event.usage undefined and the usage UI silently empty.
              // cacheHitRate: null (not a guessed 0) when no cache traffic.
              usage: {
                promptTokens: inputTokens,
                completionTokens: outputTokens,
                reasoningTokens: Number(tokens.reasoning ?? 0),
                totalTokens: inputTokens + outputTokens,
                cachedTokens: cacheRead,
                cacheHitTokens: cacheRead,
                cacheMissTokens: cacheWrite,
                cacheHitRate: cacheTotal > 0 ? cacheRead / cacheTotal : null,
                turns: 1,
                costUsd: Number(info.cost ?? 0),
              },
              // flat mirror kept for the /v1/usage aggregate + probe read points
              tokens: {
                input: inputTokens,
                output: outputTokens,
                reasoning: Number(tokens.reasoning ?? 0),
                cache: {
                  read: cacheRead,
                  write: cacheWrite,
                },
              },
              cost: Number(info.cost ?? 0),
            });
          }
          if (info.finish === 'stop') {
            // a queued steer's exchange is still owed - only its idle converges;
            // settling here would end the turn before the steer reply streams
            if (live.steerQueue.length === 0) live.settle();
          }
        }
        break;
      }
      case 'session.idle': {
        // authoritative end marker for prompt_async flows; a queued steer
        // exchange fires NOW (the kernel does not auto-run messages accepted
        // while busy - forensics 2026-11-15), and its idle settles the turn
        // P1: idle also converges the exchange's response_received (kernels
        // that skip a finish-bearing message.updated still get the stage; a
        // stray idle with no exchange in flight records nothing)
        if (live.runInFlight) this.responseReceived(live);
        live.runInFlight = false;
        if (live.steerQueue.length > 0) {
          this.fireSteer(live);
          break;
        }
        live.settle();
        break;
      }
      case 'session.error': {
        const err = p.error ?? p;
        live.settle(new Error(typeof err === 'string' ? err : String(err?.message ?? JSON.stringify(err))));
        break;
      }
      case 'permission.asked':
      case 'permission.updated': {
        // A6 审批拦截 (SPEC §5 permission row): the kernel suspended a tool
        // call and asks. Surface approval_requested with the full adjudication
        // context, park the decision in the gate, and answer the kernel only
        // when the adjudication resolves (allow -> 'once' releases exactly
        // this call; deny/expired -> 'reject' - the parked call fails without
        // executing).
        // Wire shapes (both handled):
        //  - 'permission.asked' (the 1.19.5 SERVE binary's name - string-proven
        //    in vendored opencode.exe; SDK v2 gen types): {id, sessionID,
        //    permission, patterns[], metadata, always[], tool?{messageID,callID}}
        //  - 'permission.updated' (SDK v1 gen types, forward-compat):
        //    {id, type, pattern?, sessionID, messageID, callID?, title, metadata}
        const asked = ev.type === 'permission.asked'
          ? {
              id: p.id,
              type: p.permission,
              pattern: Array.isArray(p.patterns) ? p.patterns : p.pattern,
              callID: p.tool?.callID,
              metadata: p.metadata,
            }
          : { id: p.id, type: p.type, pattern: p.pattern, callID: p.callID, metadata: p.metadata };
        const permissionId = String(asked.id ?? '');
        if (!permissionId || live.askedPermissions.has(permissionId)) break;
        live.askedPermissions.add(permissionId);
        const replyReject = () => {
          void this.client.sessionPermissionReply(live.sessionId, permissionId, 'reject').catch((err: unknown) => {
            process.stderr.write(`[juscite runtime] permission reject reply failed: ${err instanceof Error ? err.message : String(err)}\n`);
          });
        };
        if (!this.opts.approvalGate || !OpenCodeDelegate.ASKING_POLICIES.has(input.approvalPolicy)) {
          // whitelist-fallback policies (auto/never - unconfigured approval,
          // SPEC §6 兜底) never arm the kernel ask path; a stray ask anyway
          // is answered fail-closed, no card, no event
          replyReject();
          break;
        }
        if (input.signal.aborted) {
          // turn already terminated - answer the kernel so its parked call
          // converges; no event (the turn's emit guard would drop it anyway)
          replyReject();
          break;
        }
        const meta = (asked.metadata ?? {}) as Record<string, unknown>;
        const toolName = String(meta.toolName ?? meta.tool ?? asked.type ?? 'tool');
        // summary format = original buildApprovalSummary (local-tool-host.js:
        // `Run {toolName}({k=v,...})`); the kernel hands us the ask payload in
        // metadata.args/command or the permission pattern (bash command / file path)
        const argsSource = meta.args ?? meta.command ?? (Array.isArray(asked.pattern) ? asked.pattern.join(' ') : asked.pattern);
        const summary = `Run ${toolName}(${typeof argsSource === 'object' && argsSource !== null
          ? Object.entries(argsSource as Record<string, unknown>).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ')
          : String(argsSource ?? '')})`;
        const approvalId = `appr_${String(asked.callID ?? permissionId)}`;
        if (this.opts.approvalGate.get(approvalId)?.status === 'pending') break; // never double-park one ask
        input.emit('approval_requested', { approvalId, toolName, status: 'pending', summary });
        void this.opts.approvalGate
          .request({
            id: approvalId,
            threadId: input.threadId,
            turnId: input.turnId,
            toolName,
            summary,
            sessionId: live.sessionId,
            permissionId,
            status: 'pending',
            createdAt: new Date().toISOString(),
          })
          .then((outcome) => {
            this.client
              .sessionPermissionReply(live.sessionId, permissionId, outcome === 'allow' ? 'once' : 'reject')
              .catch((err: unknown) => {
                process.stderr.write(`[juscite runtime] permission reply failed: ${err instanceof Error ? err.message : String(err)}\n`);
              });
          });
        break;
      }
      default:
        break;
    }
  }

  async abort(turn: TurnRecord): Promise<void> {
    const live = this.live.get(turn.id);
    if (live) await this.client.sessionAbort(live.sessionId).catch(() => {});
  }

  /** A4 KernelSessionOps: fork the kernel session (thread fork/resume keeps
   * the kernel-side conversation, not just the API history). */
  async forkSession(sessionId: string): Promise<string | undefined> {
    return this.client.sessionFork(sessionId);
  }

  /** A4 KernelSessionOps: kernel-side context summarization for compact. */
  async summarizeSession(threadId: string): Promise<boolean | undefined> {
    const sessionId = this.sessions?.getThreadSession(threadId);
    if (!sessionId) return undefined;
    const provider = this.opts.provider;
    if (!provider) return undefined;
    return this.client.sessionSummarize(sessionId, provider.id, provider.model);
  }

  /** Diagnostic passthrough for probes. */
  async diagnostics(): Promise<{ health: unknown; providers: unknown }> {
    return {
      health: await this.client.health().catch((e: unknown) => ({ error: String(e) })),
      providers: await this.client.providers().catch((e: unknown) => ({ error: String(e) })),
    };
  }
}
