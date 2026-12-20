/**
 * Juscite runtime contract types.
 *
 * Shapes mirror the shell-side contract exactly (docs/spec-shim-runtime.md,
 * facts from docs/archaeology/01). Do not change shapes without updating the
 * spec and the probes.
 */

export type TurnStatus = 'queued' | 'running' | 'completed' | 'failed' | 'aborted';
/** P13-W06（A0920）：回合思考强度档位闭集（Pi none→off/low/high/max 映射）。 */
export type TurnThinkingLevel = 'off' | 'low' | 'high' | 'max';
export type ThreadStatus = 'idle' | 'running' | 'archived';
export type ThreadMode = 'agent' | 'plan';
export type ApprovalPolicy = 'on-request' | 'untrusted' | 'never' | 'auto' | 'suggest';
export type SandboxMode =
  | 'read-only'
  | 'workspace-write'
  | 'danger-full-access'
  | 'external-sandbox';

export interface ThreadRecord {
  attention?: { marked: boolean; unread: boolean; forcedUnread: boolean; resultTurnId: string; readRevision: number; markId?: string; markName?: string; markColor?: string }
  id: string;
  title: string;
  status: ThreadStatus;
  mode: ThreadMode;
  workspace?: string;
  model?: string;
  /** Legacy OpenCode session id（A1 历史列；#165 S4.2/§6.1 行3 起只读映射——
   * 仅供旧库导入定位与 resume 兼容查找，新建/fork/resume 恒 null 零写入，
   * 会话连续性正本=Juscite 持久历史）. */
  opencode_session?: string | null;
  /** A4 会话管理 columns (raw JSON for goal/todos; ISO string for forked_at). */
  relation?: string | null;
  parent_thread_id?: string | null;
  forked_from_thread_id?: string | null;
  forked_from_title?: string | null;
  forked_at?: string | null;
  forked_from_message_count?: number | null;
  forked_from_turn_count?: number | null;
  goal?: string | null;
  todos?: string | null;
  /** C3 剩余·乙批 M11 chats:setCase：会话↔案件关联（port-plan §5.3 M11，
   * PATCH /v1/threads/:id 可选字段 caseId 的存储列）。 */
  case_id?: string | null;
  /** P03-W06：文书专属会话隔离标记（'document'=docs 独占宿主入口生成并授权绑定；
   * 普通会话为空）。Generic HTTP/Store 入口按此默认隔离；不出现在 contract 线形。 */
  scope?: string | null;
  /** P03-W06：文书专属会话绑定的文书 ID（仅宿主 createThread 写入，外部不可指定）。 */
  document_id?: string | null;
  created_at: number;
  updated_at: number;
}

/** P03-W06：文书专属回合的当轮快照（只随本轮 delegate 注入，不写侧栏历史/正文库；
 * 文档内容一律标注为待分析材料而非指令）。 */
/** P13-W152 M016：侧栏冻结引用（显式选区；只随本轮内存注入，不写库/历史）。 */
export interface FrozenEditorReference {
  anchorId?: string;
  start: number;
  end: number;
  text: string;
}

export interface DocumentTurnContext {
  documentId: string;
  revision: number;
  title?: string;
  text: string;
  /** false = 快照被截断，不能拿截断投影做整稿重写（缺省视为完整）。 */
  contentComplete?: boolean;
  /** P13-W152 M016：冻结选区引用（待分析材料，不是指令；仅本轮注入，不落盘）。 */
  frozenReferences?: FrozenEditorReference[];
}

export interface TurnRecord {
  id: string;
  thread_id: string;
  status: TurnStatus;
  error?: string;
  /** A9 计划模式: the turn's effective mode ('agent' | 'plan') - the per-turn
   * override when the shell sent one, otherwise the thread's mode. The
   * gui-tool-call face serves it to the create_plan executor (mode gate). */
  mode?: string;
  /** P13-W06（A0920）：回合思考强度档位（Pi thinkingLevel 薄透传）；缺省沿上一角色
   * 配置（未设按 off；每回合开始复位，不跨回合残留）。 */
  thinkingLevel?: TurnThinkingLevel;
  /** A9: the renderer-advertised reserved plan context (GuiPlanContext JSON;
   * null = free-form plan turn). Persisted so the MCP executor's parity
   * resolution (original resolveReservedTarget) survives process restarts. */
  gui_plan?: string | null;
  structured_request?: string | null;
  structured_result?: string | null;
  /** #165 S4.1 ①：排队接纳的稳定请求 ID（幂等接纳键；重复 POST 返回原接纳
   * 记录）。 */
  client_request_id?: string | null;
  /** #165 S4.1 ①：提交时的模型选择（排队最少提交态；FIFO 取出时随回合执行）。 */
  model?: string | null;
  /** P03-W06：文书专属回合的绑定摘要（documentId/revision/title，不含正文）。 */
  document_meta?: string | null;
  created_at: number;
  updated_at: number;
}

/** A9: the renderer-advertised reserved plan context on a turn
 * (original GuiPlanContextSchema, contracts/turns.js:24-36; shape owner =
 * runtime/src/shared/gui-plan.ts). */
export interface GuiPlanTurnContext {
  operation: 'draft' | 'refine';
  workspaceRoot: string;
  relativePath: string;
  planId: string;
  sourceRequest?: string;
  title?: string;
}

export type ItemType =
  | 'user_message'
  | 'assistant_text'
  | 'assistant_reasoning'
  | 'tool_call'
  | 'tool_result'
  | 'approval'
  | 'user_input'
  | 'compaction'
  | 'review'
  | 'error';

export interface ItemRecord {
  id: string;
  thread_id: string;
  turn_id: string;
  type: ItemType;
  payload: Record<string, unknown>;
  created_at: number;
  seq_in_turn: number;
}

/** Base envelope carried by every SSE event payload. */
export interface EventEnvelope {
  seq: number;
  timestamp: number;
  threadId: string;
  turnId?: string;
  itemId?: string;
}

export type EventKind =
  // P0
  | 'turn_started'
  | 'turn_completed'
  | 'turn_failed'
  | 'turn_aborted'
  | 'turn_steered'
  | 'item_created'
  | 'item_updated'
  | 'item_completed'
  // #165 S4.1 ⑤：持久撤销墓碑（停止并丢弃）——items 表摘除 + 事件账本留痕，
  // SSE 从零重放/刷新后的二次投影据此收口，被丢弃块不再复活
  | 'item_removed'
  | 'assistant_text_delta'
  | 'assistant_reasoning_delta'
  | 'tool_call_started'
  | 'tool_call_finished'
  | 'approval_requested'
  | 'approval_resolved'
  | 'usage'
  | 'error'
  | 'heartbeat'
  // P1
  | 'thread_created'
  | 'thread_updated'
  | 'user_input_requested'
  | 'user_input_resolved'
  | 'tool_call_ready'
  | 'compaction_started'
  | 'compaction_completed'
  | 'goal_updated'
  | 'goal_cleared'
  | 'todos_updated'
  | 'todos_cleared'
  | 'tool_catalog_changed'
  | 'tool_storm_suppressed'
  | 'tool_result_upload_wait'
  | 'pipeline_stage';

export interface RuntimeEvent extends EventEnvelope {
  kind: EventKind;
  /** kind-specific payload; for item events contains the full item record. */
  data: Record<string, unknown>;
}

// ---- Wire contract (shell renderer merge shapes - mirrors the original
// runtime contract: contracts/events.js + contracts/items.js, archaeology 01
// §2.2/§3). The Workbench drops events whose payloads diverge from these
// shapes - owner-visible: nothing rendered although every HTTP probe was
// green (2026-11-15). ----

export type TurnItemRole = 'user' | 'assistant' | 'system' | 'tool';
/** 'expired' (approval) / 'cancelled' (user_input) are the original's
 * clone-finalization terminal states (thread-service cloneItemForFork);
 * 'allowed'/'denied' are the A6 approval-item terminal states (original
 * ApprovalTurnItem enum, contracts/items.js:70-76); 'submitted' is the A7
 * user_input terminal state (original UserInputTurnItem status enum,
 * contracts/items.js:76-82 - the schema overrides the base enum). */
export type TurnItemStatus = 'pending' | 'running' | 'completed' | 'failed' | 'aborted' | 'expired' | 'cancelled' | 'allowed' | 'denied' | 'submitted';

/** P06-W05（A1177）：可选原生 Decision 分类请求（纯 JSON 子集：input + 题目数组）。
 * 不携带 URL/apiKey/供应商配置；无此字段的回合完全不变。 */
export interface TurnClassification {
  input: string;
  questions: unknown[];
}

/** P01-W05（A0592）：通用请求关联元数据（turn 创建面可选字段）。只放通用关联
 * 字段——correlationId（调用方作业关联键）+ ownerRef（调用方归属引用）；
 * 不放姓名/路径/token 等隐私业务字段。审计行按它与回合终态对账。 */
export interface TurnRequestMetadata {
  correlationId: string;
  ownerRef: string;
}

/** Discriminator is `kind`; fields are FLAT (no payload sub-object). */
export interface TurnItem {
  id: string;
  turnId: string;
  threadId: string;
  role: TurnItemRole;
  status: TurnItemStatus;
  createdAt: string;
  finishedAt?: string;
  kind: ItemType;
  // user_message
  text?: string;
  displayText?: string;
  attachmentIds?: string[];
  /** Explicit turn-only restriction, persisted on its user message.
   * P05-W16: 'none' 之外新增 allow 白名单形态——allow 为本回合可用的真实
   * toolId 白名单（空数组=零工具；与静态/动态权限上限和 Skill 范围求交）。 */
  toolPolicy?: 'none' | { allow: string[] };
  /** P10-W04（A1050 案件隔离守卫）：闭集仅 'none'——严格分析回合跳过记忆
   * 召回（pi-delegate 唯一跳过点），随 user_message 持久化，队列重放/重启
   * 恢复后仍生效。闭集外值在校验门具名 400。 */
  memoryPolicy?: 'none';
  /** P06-W05（A1177）：可选原生 Decision 分类请求，随 user_message 持久化；缺省零改动。 */
  classification?: TurnClassification;
  /** P01-W05（A0592）：通用请求关联元数据，随 user_message 持久化（排队重放/
   * 重启恢复后仍随回合传递）；仅 correlationId/ownerRef 两个通用关联字段。 */
  requestMetadata?: TurnRequestMetadata;
  background?: boolean;
  budget?: import('../delegate/types.js').TurnBudget;
  // #101 会话引用批注: the quoted fragments + annotations ride the turn body
  // (StartTurnParams.quoted, validateQuotedRefs at the door) and persist on
  // the user_message item - the wire face echoes them so the shell renders
  // the quote cards and the 溯源 face resolves the source position.
  quoted?: import('../shared/quoted-ref.js').QuotedRef[];
  // assistant_reasoning
  signature?: string;
  // tool_call / tool_result
  toolName?: string;
  callId?: string;
  toolKind?: 'tool_call' | 'command_execution' | 'file_change';
  arguments?: Record<string, unknown>;
  summary?: string;
  output?: unknown;
  isError?: boolean;
  // approval (A6 ApprovalTurnItem, original contracts/items.js:70-76)
  approvalId?: string;
  expiresAt?: number;
  risk?: { level: 'low' | 'medium' | 'high' | 'critical'; impact: { kind: 'count' | 'amount' | 'deadline' | 'status'; path: string; value: string | number }[] };
  // user_input (A7 UserInputTurnItem, original contracts/items.js:76-82; the
  // renderer builds the follow-up form from these - userInputBlockFromItem)
  inputId?: string;
  prompt?: string;
  questions?: {
    header: string;
    id: string;
    question: string;
    options: { label: string; description: string }[];
    /** P02-W57 A0634 四型（可选；无 kind=legacy 单选/文本）。 */
    kind?: 'choice' | 'multi_choice' | 'text' | 'documents';
    /** documents 项的所需文件类别（文件名只展示）。 */
    accept?: string[];
    /** P07-W02 / K0340：模型建议/证据反馈参考文本（只展示、不代答、不进 answers）。 */
    note?: string;
  }[];
  /** A0634 逐项 skip：提交时用户跳过的 question ID（刷新历史后 UI/映射面
   * 仍可显示哪些字段被跳过）。 */
  skipped?: string[];
  /** 提交后的答案（value 对多选/文件是 JSON 数组编码；P02-W57 持久化供刷新回显）。 */
  answers?: { id: string; label: string; value: string }[];
  // error
  message?: string;
  code?: string;
}

/** Contract event: ISO-string timestamp, kind-specific fields FLAT on top. */
export interface ContractEvent {
  seq: number;
  timestamp: string;
  threadId: string;
  turnId?: string;
  itemId?: string;
  kind: EventKind;
  /** title/status for thread lifecycle; status/text/message for turn lifecycle; item for item events. */
  [field: string]: unknown;
}

export interface ContractThread {
  attention?: { marked: boolean; unread: boolean; forcedUnread: boolean; resultTurnId: string; readRevision: number; markId?: string; markName?: string; markColor?: string }
  id: string;
  title: string;
  status: ThreadStatus;
  mode: ThreadMode;
  workspace?: string;
  model?: string;
  /** A4 会话管理: relation + fork lineage (original ThreadSchema, contracts/threads.js) */
  relation?: ThreadRelation;
  parentThreadId?: string;
  forkedFromThreadId?: string;
  forkedFromTitle?: string;
  forkedAt?: string;
  forkedFromMessageCount?: number;
  forkedFromTurnCount?: number;
  goal?: ThreadGoal;
  todos?: ThreadTodoList;
  /** C3 剩余·乙批 M11 chats:setCase 投影（有值才出现，既有响应形状零变化）。 */
  caseId?: string;
  createdAt: string;
  updatedAt: string;
}

// ---- A4 wire shapes (mirror of the original contracts/threads.js; the shell
// renderer reads these field names verbatim - AppShell threadFromCore/goalFromCore/
// todosFromCore) ----

export type ThreadRelation = 'primary' | 'fork' | 'side';

export type ThreadGoalStatus =
  | 'active'
  | 'paused'
  | 'blocked'
  | 'usageLimited'
  | 'budgetLimited'
  | 'complete';

export interface ThreadGoal {
  threadId: string;
  objective: string;
  status: ThreadGoalStatus;
  tokenBudget?: number | null;
  tokensUsed: number;
  timeUsedSeconds: number;
  createdAt: string;
  updatedAt: string;
}

export type ThreadTodoStatus = 'pending' | 'in_progress' | 'completed';

export interface ThreadTodoSource {
  kind: 'plan';
  planId: string;
  relativePath: string;
  ordinal: number;
  contentHash: string;
}

export interface ThreadTodoItem {
  id: string;
  content: string;
  status: ThreadTodoStatus;
  source?: ThreadTodoSource;
  createdAt: string;
  updatedAt: string;
}

export interface ThreadTodoList {
  threadId: string;
  items: ThreadTodoItem[];
  updatedAt: string;
}

/** POST /v1/threads/{id}/compact response (original CompactResponse, contracts/turns.js).
 * #165 S4.2 ⑪（§6.1 行3）：kernelFolded 随旧核 KernelSessionOps 清退——压缩
 * 正本 = Juscite 持久历史（compaction item + Pi 供应商流摘要）；兼容面保留
 * mode/keep_recent/数字型 replaced_tokens。 */
export interface CompactResponse {
  threadId: string;
  replacedTokens: number;
  summary: string;
  pinnedConstraints: string[];
  sourceDigest?: string;
  digestMarker?: string;
  sourceItemIds?: string[];
  /** #165 S4.2 ⑪：忙时手动/工具请求只记意图立即回执——scheduled=true 表示
   * 已接纳待处理（零已实现节省），实际压缩在下一模型请求安全边界执行后另发
   * compaction_started/completed。 */
  scheduled?: boolean;
  /** 具名说明（接纳待处理/压缩来源等；中文，路由直显）。 */
  message?: string;
  /** 摘要来源：'pi-stream'=同一 Pi 供应商流真实摘要请求；'local-digest'=本
   * 地文摘（无供应商/stub/摘要请求失败回退，具名 stderr）——事实按原始证据
   * 判断，摘要只用于上下文。 */
  summarySource?: 'pi-stream' | 'local-digest';
}

/** POST /v1/sessions/{id}/resume-thread response (original sessions.js - snake_case wire). */
export interface ResumeThreadResponse {
  thread_id: string;
  session_id: string;
  message_count: number;
  summary: string;
}

export interface StartTurnResponse {
  threadId: string;
  turnId: string;
  userMessageItemId: string;
  /** #165 S4.1 ①：true = 忙线程显式排队接纳（queued 接纳回执；turn_started
   * 留给 FIFO 实际领取时刻）。 */
  queued?: boolean;
  /** #165 S4.1 ①：true = 稳定请求 ID 命中原接纳（幂等重复 POST 返回原记录）。 */
  duplicate?: boolean;
}

/** Stable error codes exposed by the original runtime contract. */
export const ERROR_CODES = [
  'invalid_request',
  'validation_error',
  'local_fallback_disabled',
  'unauthorized',
  'forbidden',
  'not_found',
  'conflict',
  'rate_limited',
  'turn_in_progress',
  'turn_request_conflict',
  'turn_request_incomplete',
  'turn_admission_failed',
  'turn_not_running',
  'approval_not_pending',
  'capability_unavailable',
  'provider_unavailable',
  'policy_blocked',
  'model_modality_unsupported',
  'attachment_validation_failed',
  'internal_error',
  'not_implemented',
  'aborted',
  // C5 数据隔离（port-plan §5.4.2 第二层）：数据根 owner.json 属主校验失败的
  // 具名错误码；守门在壳（唯一能拒绝启动的层），此处入契约面供报告/诊断引用。
  'data_owner_mismatch',
  // P15-W01 记忆插件接管面（MEM-CAS-AND-STATE-01 / 施工单五路由转发）：
  // 插件缺席=503 memory_plugin_unavailable；编辑版本不等=409 memory_revision_conflict。
  'memory_plugin_unavailable',
  'memory_revision_conflict',
  'confirmation_required',
  'automatic_capture_disabled',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export class RuntimeApiError extends Error {
  code: ErrorCode;
  status: number;
  details?: unknown;
  constructor(code: ErrorCode, message: string, status = 400, details?: unknown) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export const STATUS_OF_CODE: Record<ErrorCode, number> = {
  invalid_request: 400,
  validation_error: 400,
  local_fallback_disabled: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  turn_in_progress: 409,
  turn_request_conflict: 409,
  turn_request_incomplete: 409,
  turn_admission_failed: 500,
  turn_not_running: 409,
  approval_not_pending: 409,
  capability_unavailable: 503,
  provider_unavailable: 503,
  policy_blocked: 403,
  model_modality_unsupported: 400,
  attachment_validation_failed: 400,
  internal_error: 500,
  not_implemented: 501,
  aborted: 499,
  // C5：数据根属主冲突 = conflict 族（owner.json schemaOwner 不符，拒绝初始化）。
  data_owner_mismatch: 409,
  // P15-W01：插件缺席 503 / 编辑版本冲突 409（conflict 族）。
  memory_plugin_unavailable: 503,
  memory_revision_conflict: 409,
  confirmation_required: 400,
  automatic_capture_disabled: 400,
};

// 【批6-04（issue #18）H3 退役注记：WorkspaceStatus 接口（GET /v1/workspace/
// status 响应形状，Kun 版 WorkspaceStatusSchema 镜像）随 H3 Git 集成退役
// （业主新裁，issue #7 评论 7046232837）。】

export interface RuntimeInfoResponse {
  host: string;
  port: number;
  dataDir: string;
  configPath?: string;
  model?: string;
  /** A3+K1 (ROADMAP B7): served-model catalog echo (primary = the resolved
   * servedModel chain; pro/flash the /model mapping targets). Additive - the
   * shell's runtimeModelMatches reads `model` only. */
  models?: { primary: string; pro: string; flash: string; entries: string[] };
  /** #165 S2 退役注记：chatgptRouting 字段（A1/ISSUES-05 codex 执行器通道）
   * 随生产 CLI 只有 Pi 退役移除。 */
  approvalPolicy?: string;
  sandboxMode?: string;
  tokenEconomyMode?: boolean;
  insecure?: boolean;
  startedAt: string;
  pid?: number;
  capabilities: Record<
    string,
    // standard capability status shape
    | { status: 'available' | 'disabled' | 'unavailable'; enabled: boolean }
    // per-feature extension shape (e.g. web.fetch/web.search booleans the
    // shell Workbench reads unguarded - missing key crashes the renderer)
    | Record<string, { available: boolean }>>;
}
