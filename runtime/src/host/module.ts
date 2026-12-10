/**
 * C1 ModuleHost 契约四件套（docs/module-contract-20261117.md §1/§2）。
 *
 * 与 Cordis 插件形状完全对齐（name / Config / inject / apply 四导出同名同序，
 * dsh-askuser-index.js:211-218 实测口径），语义只收紧不放宽：
 *   - 服务面封闭：inject 只能声明 18 个 ServiceKey（类型即白名单，§1.5）；
 *   - 事件面单向：events 只能订阅既有 32 kind（EventKind 联合即白名单，
 *     契约层不提供「声明新 kind」的 API，不变量 I-2 / R1 红线，§1.6）；
 *   - 审批面唯一：模块要人裁决只能走 approvalGate.askToolApproval
 *     （parking 范式不动，不变量 I-3，§5）；
 *   - 能力面统一：壳能力也是 CapabilityDecl（executor:'host'），走同一
 *     capabilities 注册面（不变量 I-4，§5）；
 *   - 路由面追加：模块路由 path 必须 `/v1/<moduleId>/` 前缀，只能追加在
 *     core 路由之后（不变量 I-1，§5；宿主校验在 registry.ts）。
 *
 * 本文件是纯类型契约（编译后只余类型擦除物，零运行时依赖）；
 * 装配/生命周期在 ./registry.ts，Config 校验器在 ./config-validate.ts。
 */
import type { Handler } from '../server/router.js';
import type { ThreadRecord, TurnRecord, TurnItem, EventKind, ContractEvent, RuntimeEvent } from '../contract/types.js';
import type { ModelCatalog } from '../server/model-face.js';
import type { UserInputResolution } from '../server/user-input-gate.js';
import type { GuiPlanContext } from '../shared/gui-plan.js';
import type { ToolResultIsError } from '../tools/tool-result.js';

// ---------------------------------------------------------------------------
// ServiceKey：注入面封闭清单（§2.1 窄服务面）
// ---------------------------------------------------------------------------

/** 服务键运行时清单与类型单一真源：数组派生类型，白名单即枚举
 * （禁字符串随意扩展，§1.2）。顺序即 §1.2 原文顺序。
 * #165 S4.2/§6.1 行3 清退注记：原 'kernel' 键（ModuleKernelService =
 * KernelSessionOps，旧内核会话 fork/summarize 窄面）随旧核退役移除——
 * 模块不再有任何旧内核通道；历史读取走只读迁移映射
 * （store/opencode-legacy.ts）。 */
export const SERVICE_KEYS = [
  'store', 'attachments', 'approvalGate', 'userInputGate',
  'knowledge', 'memory', 'learning', 'delegation', 'dataCompliance',
  'toolCatalog', 'codexAuth', 'modelCatalog', 'officeFallback',
  'events', 'routes', 'tools', 'capabilities',
  // P15-W01（MEM-TEXT-API-01）：拟新增 Juscite 扩展键——只暴露 complete(input)
  // 的无工具直连文本流（DSH ctx 面=modelText.complete；宿主惰性 callback，
  // 缺模型调用时抛 model_unavailable，不阻插件挂载）。
  'modelText',
] as const;

export type ServiceKey = (typeof SERVICE_KEYS)[number];

// ---------------------------------------------------------------------------
// 窄服务接口（§2.1：给模块的不是原对象，是只暴露必需方法的窄接口）
// ---------------------------------------------------------------------------

/** store —— 只读窄面（v2 §5.4：模块不得写核心库，凡写诉求走所有者模块的 HTTP 面）。 */
export interface ModuleStoreService {
  getThread(id: string): ThreadRecord | undefined;
  getTurn(id: string): TurnRecord | undefined;
  listItemsOfTurn(turnId: string): TurnItem[];
}

/** #165 S4.2/§6.1 行3 清退注记：原 kernel 服务窄面（ModuleKernelService =
 * KernelSessionOps，旧内核会话 fork/summarize）随旧核退役移除——'kernel'
 * 键已出 SERVICE_KEYS 封闭清单；模块历史读取走只读迁移映射
 * （store/opencode-legacy.ts）。 */

/** attachments —— 内容寻址窄面（不暴露物理路径）。载荷形状 = 附件面 wire 形状。 */
export interface ModuleAttachmentsService {
  put(input: unknown): Promise<unknown>;
  getMeta(id: string): Promise<unknown>;
  readContent(id: string): Promise<unknown>;
}

/**
 * approvalGate —— 审批门唯一入口（不变量 I-3 的契约落点）：模块要人工裁决
 * 只能用 askToolApproval（复用既有 parking + /v1/approvals/{id} 裁决面），
 * 不得自建 pending 表或第二套裁决路由。形状 = askToolApproval 的 input/返回
 * （server/approval-gate.ts:177-183），gate/store/bus/policy 由宿主绑定。
 */
export interface ModuleApprovalGateService {
  askToolApproval(input: {
    threadId: string;
    tool: string;
    args?: Record<string, unknown>;
    toolPolicy?: 'auto' | 'on-request' | 'never';
  }): Promise<{ required: false } | { required: true; approvalId: string; decision: 'allow' | 'deny' | 'expired' }>;
}

/** userInputGate —— A7 追问面（正向 shim 的 userQuestions 映射目标，§3.3）。
 * 形状 = askUserInput 的 input/返回（server/user-input-gate.ts:187-192）。 */
export interface ModuleUserInputGateService {
  ask(input: {
    threadId: string;
    prompt?: unknown;
    question?: unknown;
    message?: unknown;
    questions?: unknown;
  }): Promise<UserInputResolution & { inputId: string }>;
}

/** knowledge —— C2 面（载荷形状 = knowledge 面 wire 形状，B1 装配时对账）。 */
export interface ModuleKnowledgeService {
  search(input: unknown): Promise<unknown>;
  retrieve(input: unknown): Promise<unknown>;
  tree(input: unknown): Promise<unknown>;
}

/** memory —— C1 面。 */
export interface ModuleMemoryService {
  list(input: unknown): Promise<unknown>;
  create(input: unknown): Promise<unknown>;
  update(input: unknown): Promise<unknown>;
  delete(input: unknown): Promise<unknown>;
}

/** learning —— F2 面（六命令：status/list/queue/cancel/rollback + get 归 list）。 */
export interface ModuleLearningService {
  status(input: unknown): Promise<unknown>;
  list(input: unknown): Promise<unknown>;
  queue(input: unknown): Promise<unknown>;
  cancel(input: unknown): Promise<unknown>;
  rollback(input: unknown): Promise<unknown>;
}

/** delegation —— A8 面。 */
export interface ModuleDelegationService {
  childRun(input: unknown): Promise<unknown>;
  diagnostics(input: unknown): Promise<unknown>;
}

/** dataCompliance —— I1 面。 */
export interface ModuleDataComplianceService {
  createTask(input: unknown): Promise<unknown>;
  listTasks(input: unknown): Promise<unknown>;
  download(input: unknown): Promise<unknown>;
}

/** toolCatalog —— 工具集变更须重算指纹（sync 触发点经 ToolCatalogTrigger 联合）。 */
export interface ModuleToolCatalogService {
  sync(trigger: 'refresh_skills' | 'install_skill' | 'mcp_server' | 'startup' | 'module_register'): Promise<unknown>;
  fingerprint(): Promise<unknown>;
}

/** codexAuth —— K3 面。 */
export interface ModuleCodexAuthService {
  status(input: unknown): Promise<unknown>;
  login(input: unknown): Promise<unknown>;
  logout(input: unknown): Promise<unknown>;
}

/** modelCatalog —— A3/K1 面（只读目录，真实 ModelCatalog 形状）。 */
export type ModuleModelCatalogService = ModelCatalog;

/** officeFallback —— B3-3 面。 */
export interface ModuleOfficeFallbackService {
  mark(input: unknown): Promise<unknown>;
  consume(input: unknown): Promise<unknown>;
  hasAnyEligible(): boolean;
}

/** events —— 只允许既有 32 kind（emit 的 kind 参数即 EventKind，I-2 类型层强制）。 */
export interface ModuleEventsService {
  emit(
    threadId: string,
    kind: EventKind,
    fields?: Record<string, unknown>,
    opts?: { turnId?: string; itemId?: string },
  ): ContractEvent;
}

/** 注入面（§1.2）：`services` 只含声明过的键，未声明访问 = undefined（fail closed）。 */
export type ModuleServices = Readonly<Partial<{
  store: ModuleStoreService;
  attachments: ModuleAttachmentsService;
  approvalGate: ModuleApprovalGateService;
  userInputGate: ModuleUserInputGateService;
  knowledge: ModuleKnowledgeService;
  memory: ModuleMemoryService;
  learning: ModuleLearningService;
  delegation: ModuleDelegationService;
  dataCompliance: ModuleDataComplianceService;
  toolCatalog: ModuleToolCatalogService;
  codexAuth: ModuleCodexAuthService;
  modelCatalog: ModuleModelCatalogService;
  officeFallback: ModuleOfficeFallbackService;
  events: ModuleEventsService;
  /** P15-W01：modelText 窄面（MEM-TEXT-API-01，只暴露 complete）。 */
  modelText: ModuleModelTextService;
}>>;

/** P15-W01（MEM-TEXT-API-01）：无工具直连文本流窄接口——只暴露 complete(input)，
 * 输入输出=原 HostLlmCompleteInput/HostLlmCompletion 同形（upstream/MemOS
 * core/llm/host-bridge.ts:14–29）；缺模型调用时抛 model_unavailable。 */
export interface ModuleModelTextService {
  complete(input: {
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    model: string;
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<{
    text: string;
    model: string;
    usage: { promptTokens: number; completionTokens: number; totalTokens: number; costUsd?: number };
    durationMs: number;
  }>;
}

// ---------------------------------------------------------------------------
// 四个注册面的 Decl（§1.6）
// ---------------------------------------------------------------------------

export type ModuleRouteMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export interface RouteDecl {
  method: ModuleRouteMethod;
  /** 必须 `/v1/<moduleId>/` 前缀（宿主 registry 校验，I-1 追加命名空间）。 */
  path: string;
  handler: Handler;
}

/** B6 流式回调（tools/mcp-server.ts:174 形状镜像；该处未导出）。 */
export type ModuleToolUpdateFn = (update: { output: unknown; isError?: boolean }) => Promise<void>;

/** ToolDef 结构镜像（tools/mcp-server.ts:1405-1417——该处接口未导出，契约层
 * 自持同形定义；B1 工具接线以结构兼容对账，字段漂移由 probe-b3-tools 族兜底）。
 * name 为 EXACT 名。 */
export interface ModuleToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** 原 defineTool policy 空间；驱动审批门 askToolApproval（I-3 同一面）。 */
  policy: 'auto' | 'on-request' | 'never';
  run: (
    args: Record<string, unknown>,
    ctx: { threadId: string; turnId?: string; workspace?: string; mode: string; callId?: string; guiPlan?: GuiPlanContext },
    onUpdate?: ModuleToolUpdateFn,
  ) => Promise<Record<string, unknown> | ToolResultIsError>;
}

/** ToolDecl = 既有 ToolDef 的超集（§6.2：50 条工具零迁移，只加注册时机）。
 * 经宿主并入工具等值集（B1 接 tool-allowlist / catalog sync）。 */
export interface ToolDecl extends ModuleToolDef {
  /** 谁执行：runtime 进程内（缺省）或壳进程（Electron 原语，§5.2）。 */
  executor?: 'runtime' | 'host';
}

/** CapabilityDecl（v2 §5.2.1 CapabilityRecord）：六能力与模块能力走同一注册面
 * （不变量 I-4）。id 如 host.notification / juscite.<域名>.<名>。 */
export interface CapabilityDecl {
  id: string;
  title: string;
  /** runtime = 本进程执行；host = 壳进程（Electron 原语，落点 shell-source/）。 */
  executor: 'runtime' | 'host';
  /** turn = 模型/回合可触发（注册为工具）；ui = 用户界面可触发。 */
  scope: 'turn' | 'ui';
  /** executor:'host' 时的 Electron 原语名（审计与策略用）。 */
  primitive?: string;
  policy: 'auto' | 'on-request' | 'never';
  state: { status: 'available' | 'disabled' | 'unavailable'; enabled: boolean };
}

export interface EventDecl {
  /** I-2：必须是既有 32 kind 之一——EventKind 联合即白名单，契约层不提供
   * 声明新 kind 的 API（连内部口子都不留，§5）。 */
  kind: EventKind;
  handler: (ev: RuntimeEvent) => void;
}

// ---------------------------------------------------------------------------
// ModuleContext 与 RuntimeModule（§1.2 原文形状）
// ---------------------------------------------------------------------------

/** 四面注册。每个 register 返回 disposer（Cordis effect 语义），宿主统一回收。 */
export interface ModuleContext {
  readonly name: string;
  /** 只读窄服务：`inject` 声明过才有值，未声明为 undefined（fail closed）。 */
  readonly services: ModuleServices;
  readonly routes: { register(decl: RouteDecl): () => void };
  readonly tools: { register(decl: ToolDecl): () => void };
  readonly capabilities: { register(decl: CapabilityDecl): () => void };
  /** 只订阅既有 32 kind，不得声明新 kind（R1 / I-2）。 */
  readonly events: { register(decl: EventDecl): () => void };
  readonly logger: { info(msg: string): void; warn(msg: string): void; error(msg: string, err?: unknown): void };
}

/**
 * 模块契约。四个导出名与 Cordis 完全一致（§1.1）：
 * 模块文件 `export { name, Config, inject, apply }`。
 */
export interface RuntimeModule<P = Record<string, unknown>> {
  /** 稳定 id，命名空间 `juscite.<域名>.<名>`（§1.4），全局唯一，不可改。 */
  name: string;
  /** 声明式配置 schema（JSON Schema draft-07 子集，§1.3）。缺省 = 无配置。 */
  Config?: JsonSchemaObject;
  /** 依赖的窄服务键；宿主按此注入。未声明的服务不可用（fail closed）。 */
  inject?: readonly ServiceKey[];
  /** 唯一入口。所有注册必须经 ctx.*，返回的 disposer 由宿主统一回收（§1.6）。 */
  apply(ctx: ModuleContext, config: P): void | Promise<void>;
}

// ---------------------------------------------------------------------------
// name 命名空间与路由前缀规则（§1.4 / §5 补充）
// ---------------------------------------------------------------------------

/** `juscite.<域名>.<名>`：全小写、点分层、段内 [a-z0-9-]。 */
export const MODULE_NAME_PATTERN = /^juscite\.[a-z0-9-]+\.[a-z0-9-]+$/;

/** 模块路由前缀（§5 补充「不新增 HTTP 面」）：`/v1/<moduleId>/`。
 * moduleId = 模块 name（四件套形状里唯一的稳定 id）。 */
export function routePrefixOf(moduleName: string): string {
  return `/v1/${moduleName}/`;
}

// ---------------------------------------------------------------------------
// Config：JSON Schema draft-07 子集类型（§1.3 关键字清单，不引入 zod/schemastery）
// ---------------------------------------------------------------------------

interface JsonSchemaCommon {
  title?: string;
  description?: string;
  default?: unknown;
  enum?: readonly unknown[];
}

export interface JsonSchemaString extends JsonSchemaCommon {
  type: 'string';
  pattern?: string;
}

export interface JsonSchemaNumber extends JsonSchemaCommon {
  type: 'number';
  minimum?: number;
  maximum?: number;
}

export interface JsonSchemaBoolean extends JsonSchemaCommon {
  type: 'boolean';
}

export interface JsonSchemaArray extends JsonSchemaCommon {
  type: 'array';
}

/** 枚举叶子（§1.3 示例形状：`{ "enum": [...], "default": ... }`，无 type）。 */
export interface JsonSchemaEnum {
  type?: undefined;
  title?: string;
  description?: string;
  enum: readonly unknown[];
  default?: unknown;
}

export interface JsonSchemaObject extends JsonSchemaCommon {
  type: 'object';
  properties?: Record<string, JsonSchemaValue>;
  required?: readonly string[];
  /** 缺省即 false（默认拒绝未知键，§1.3：不给未知键留后门）。 */
  additionalProperties?: false;
}

export type JsonSchemaValue =
  | JsonSchemaEnum
  | JsonSchemaString
  | JsonSchemaNumber
  | JsonSchemaBoolean
  | JsonSchemaArray
  | JsonSchemaObject;
