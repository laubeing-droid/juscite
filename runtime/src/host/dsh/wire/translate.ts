/**
 * DSH defineTool 作者 DSL → Juscite ToolDecl 翻译器（wire 边界具名件之四，
 * 批7-03/issue #21 业主令：协议升级只改 wire/ 一处）。自 dsh/translate.ts
 * 迁入；G7（P1-HOST-API §2.4 exec.parent/rootCallId）随迁补齐。
 *
 * 对照词典：P1-HOST-API.md §2.2/§2.3（DefineToolOptions/参数作者 DSL）与
 * docs/module-contract-20261117.md §6.1（工具层同构表）。
 *
 * 翻译面：
 *   - name/description 逐字保留（EXACT 名；模型可见文案）；
 *   - parameters 作者 DSL → inputSchema JSON Schema（属性映射；required:true
 *     内联 → 父级 required 数组；对象节点显式 additionalProperties 必带——缺失
 *     即 bridge_bad_decl，与上游 defineTool 校验同判；隐式参数根保持开放）；
 *   - execute(args, exec) → run(args, jctx)：exec 映射 {agent: undefined,
 *     signal: 每调用 AbortSignal, callId, name, arguments}；deferContext/
 *     concludeTurn 无 Juscite 等价 → 具名抛错（不静默）；
 *   - G7（批7-03 补齐）：exec.parent 恒 undefined + exec.rootCallId=本调用
 *     callId——主仓无 PTC 嵌套/传输子派发面（上游非空 parent=PTC 嵌套子调用），
 *     平铺执行模型下每次调用即根调用，rootCallId=callId 语义精确非近似；
 *     嵌套派发若立项为具名残项（对账表 G7 注记）；
 *   - output.schema/render 丢弃（Juscite ToolDef 无 output 面，§6.1 ❌）——
 *     工具返回 canonical JSON 值语义无损；展示卡片回退宿主通用卡
 *     （design.md §7.4「未注册工具名回退宿主通用卡」）；挂载报告具名注记；
 *   - policy（#121 批3 起）：definition.policy 出线——闭集 auto|on-request|never
 *     逐字保留（I-3 askToolApproval 同一 McpToolPolicy 空间：auto 读面免 park、
 *     on-request 写面 park、never 具名拒）；缺省/闭集外值 = shim 缺省 'on-request'
 *     （批2 前的既定缺省，不漂移；闭集外具名注记不静默）。
 *
 * 有损项挂载报告具名：timeoutMs/isConcurrencySafe/presentCall/presentResult/
 * presentationMeta/projectContent/finalizeContent 在 ToolDecl 无字段，丢弃并
 * 记入 notes（不静默）。
 */
import type { ToolDecl } from '../../module.js';
import { DshBridgeError } from '../errors.js';

/** DSH defineTool 产物（本仓 shim 原样保留作者形状，见 dsh-shims/@deepseek-ai/dsh-tools）。 */
export interface DshToolDefinition {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
  output?: unknown;
  execute?: (args: Record<string, unknown>, exec: DshToolExec) => unknown;
  timeoutMs?: unknown;
  [key: string]: unknown;
}

/** DSH ToolRunContext 的 shim 形状（P1-HOST-API §2.4 子集；G7=批7-03 补齐）。
 * 文书域搬迁增补（G7 同款宿主 shim 扩展先例）：threadId/turnId/workspace——
 * 线程 scoped 工具（request_document_preferences 的 A7 门回环、
 * document_skill_execute 的 workspace 基准与 office fallback 资格标记归属）
 * 必需的调用上下文；stdio 模型链经 gui-tool-context 解析后随 mcp/call 体
 * 透传（proxyExternalCall→dsh 分支→shimExecPipeline），缺省 undefined=无
 * 上下文（工具自身具名报错，不猜测线程）。 */
export interface DshToolExec {
  /** 本宿主无 Agent 对象 → undefined（上游非 Agent 调用同形；P1 §2.4）。 */
  agent: undefined;
  /** 每次工具调用的 AbortSignal（进程内无人中止；上游取消面收敛具名残项）。 */
  signal: AbortSignal;
  turnSignal?: AbortSignal;
  callId?: string;
  /** G7（批7-03）：PTC 嵌套溯源——非空=嵌套子调用/传输子派发。主仓无 PTC
   * 面 → 恒 undefined（非嵌套同形；P1 §2.4 `exec.parent` 根调用语义）。 */
  parent: undefined;
  /** G7（批7-03）：根调用 id——平铺执行模型下=本调用 callId（无嵌套可回溯）。 */
  rootCallId?: string;
  /** 文书域搬迁（2026-11-25）：本调用归属线程（工具回环 runtime 线程面用）。 */
  threadId?: string;
  /** 文书域搬迁（2026-11-25）：本调用归属 turn（office fallback 资格键）。 */
  turnId?: string;
  /** 文书域搬迁（2026-11-25）：线程 workspace（相对路径基准；缺省=执行进程 cwd）。 */
  workspace?: string;
  name: string;
  arguments: Record<string, unknown>;
  deferContext: (...args: unknown[]) => never;
  concludeTurn: () => never;
}

/** 翻译注记（挂载报告具名用，不静默）。 */
export interface TranslateNote {
  tool: string;
  note: string;
}

export interface TranslateResult {
  decl: ToolDecl;
  notes: TranslateNote[];
}

const DSL_PROPERTY_KEYS = new Set([
  'type', 'required', 'description', 'title', 'default', 'enum', 'const',
  'items', 'properties', 'additionalProperties', 'oneOf', 'examples',
]);

/** parameters 作者 DSL → JSON Schema（draft-07 子集）。 */
export function translateParameters(toolName: string, parameters: Record<string, unknown> | undefined): Record<string, unknown> {
  if (parameters === undefined) return { type: 'object', properties: {} };
  if (typeof parameters !== 'object' || Array.isArray(parameters)) {
    throw new DshBridgeError('bridge_bad_decl', `tool ${toolName}: parameters must be a property map (author DSL), got ${typeof parameters}`);
  }
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const [key, raw] of Object.entries(parameters)) {
    const prop = translateValueSchema(toolName, `${key}`, raw);
    if ((raw as Record<string, unknown>)?.required === true) required.push(key);
    properties[key] = prop;
  }
  const schema: Record<string, unknown> = { type: 'object', properties };
  // 隐式参数根保持开放（P1 §2.3：不写 additionalProperties）
  if (required.length > 0) schema.required = required;
  return schema;
}

function translateValueSchema(toolName: string, path: string, raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new DshBridgeError('bridge_bad_decl', `tool ${toolName}: schema at ${path} must be a property map, got ${typeof raw}`);
  }
  const node = raw as Record<string, unknown>;
  for (const key of Object.keys(node)) {
    if (!DSL_PROPERTY_KEYS.has(key)) {
      throw new DshBridgeError('bridge_bad_decl', `tool ${toolName}: schema key ${JSON.stringify(key)} at ${path} is outside the author-DSL subset (type/required/description/title/default/enum/const/items/properties/additionalProperties/oneOf/examples)`);
    }
  }
  const out: Record<string, unknown> = {};
  if (typeof node.description === 'string') out.description = node.description;
  if (typeof node.title === 'string') out.title = node.title;
  if (node.default !== undefined) out.default = node.default;
  if (node.examples !== undefined) out.examples = node.examples;
  if (Array.isArray(node.enum)) out.enum = node.enum;
  if (node.const !== undefined) {
    out.enum = [node.const];
    if (out.description === undefined) out.description = `must be ${JSON.stringify(node.const)}`;
  }
  if (Array.isArray(node.oneOf)) {
    // 评审 F4：oneOf（恰好一个匹配）原样保留为 oneOf——改译 anyOf 会放宽约束
    //（fail-open 侧）；JSON Schema draft-07 原生支持 oneOf，语义零漂移
    out.oneOf = (node.oneOf as unknown[]).map((branch, i) => translateValueSchema(toolName, `${path}.oneOf[${i}]`, branch));
  }
  const type = node.type;
  switch (type) {
    case 'string':
      out.type = 'string';
      break;
    case 'number':
    case 'integer': {
      out.type = type;
      break;
    }
    case 'boolean':
      out.type = 'boolean';
      break;
    case 'null':
      out.type = 'null';
      break;
    case 'json':
      // 作者 DSL 的 json = 任意 JSON 值；JSON Schema 子集无此类型 → 不约束
      // （named：本仓 schema 面无 any 类型键，留空 = 不约束）
      break;
    case 'array': {
      out.type = 'array';
      if (node.items !== undefined) out.items = translateValueSchema(toolName, `${path}.items`, node.items);
      break;
    }
    case 'object': {
      out.type = 'object';
      // 作者 DSL 契约：对象节点必须显式 additionalProperties（P1 §2.3，缺失上游
      // defineTool 直接抛错；shim 同判——不做隐式默认的静默近似）
      if (node.additionalProperties !== true && node.additionalProperties !== false) {
        throw new DshBridgeError('bridge_bad_decl', `tool ${toolName}: object schema at ${path} must declare additionalProperties explicitly (author-DSL contract; upstream defineTool throws the same)`);
      }
      out.additionalProperties = node.additionalProperties;
      const props: Record<string, unknown> = {};
      const required: string[] = [];
      const nodeProps = node.properties;
      if (nodeProps !== undefined) {
        if (typeof nodeProps !== 'object' || nodeProps === null || Array.isArray(nodeProps)) {
          throw new DshBridgeError('bridge_bad_decl', `tool ${toolName}: properties at ${path} must be a map`);
        }
        for (const [key, rawProp] of Object.entries(nodeProps as Record<string, unknown>)) {
          props[key] = translateValueSchema(toolName, `${path}.${key}`, rawProp);
          if ((rawProp as Record<string, unknown>)?.required === true) required.push(key);
        }
      }
      out.properties = props;
      if (required.length > 0) out.required = required;
      break;
    }
    case undefined:
      // 无 type 的分支（oneOf 分支/枚举叶子）允许；其余键已在上白名单校验
      break;
    default:
      throw new DshBridgeError('bridge_bad_decl', `tool ${toolName}: schema type ${JSON.stringify(type)} at ${path} is outside the author-DSL subset`);
  }
  return out;
}

const DROPPED_DEFINITION_KEYS = ['timeoutMs', 'isConcurrencySafe', 'presentCall', 'presentResult', 'presentationMeta', 'projectContent', 'finalizeContent'] as const;

/** definition.policy → McpToolPolicy 闭集（#121 批3；翻译/执行管线单一真源，
 * host.ts shimExecPipeline ③兜底 park 消费同值）。闭集=askToolApproval 的
 * McpToolPolicy 空间（approval-gate.ts:154）；缺省/闭集外=on-request（批2 前缺省）。 */
export function dshToolPolicyOf(definition: DshToolDefinition): 'auto' | 'on-request' | 'never' {
  return definition.policy === 'auto' || definition.policy === 'on-request' || definition.policy === 'never'
    ? definition.policy
    : 'on-request';
}

/** 宿主提供的执行管线（waterfall → I-3 审批 → guard → execute；host.ts
 * shimExecPipeline）。#165 S3：jctx.signal=回合信号（Pi 执行臂绑定；宿主
 * 接口合并进 exec.signal，取消贯通）。 */
export type RunPipeline = (
  definition: DshToolDefinition,
  args: Record<string, unknown>,
  jctx: { threadId: string; turnId?: string; workspace?: string; mode: string; callId?: string; guiPlan?: unknown; signal?: AbortSignal },
) => Promise<Record<string, unknown>>;

/** defineTool 产物 → ToolDecl（ModuleToolDef 超集）。翻译层薄：exec 形状映射
 * 与审批/waterfall 管线都在宿主 runPipeline（host.ts），这里只做形状翻译。 */
export function translateDefineTool(toolName: string, definition: DshToolDefinition, runPipeline: RunPipeline): TranslateResult {
  const notes: TranslateNote[] = [];
  if (definition?.__dshDefineTool !== true) {
    throw new DshBridgeError('bridge_bad_decl', `tool ${toolName}: not a defineTool() product (shim marker missing) - plugins must register via ctx.tools.register(defineTool({...}))`);
  }
  if (typeof definition.name !== 'string' || !definition.name.trim()) {
    throw new DshBridgeError('bridge_bad_decl', `a defineTool product of ${toolName} has no name`);
  }
  if (typeof definition.execute !== 'function') {
    throw new DshBridgeError('bridge_bad_decl', `tool ${definition.name}: execute(args, exec) is required`);
  }
  if (definition.output !== undefined) {
    notes.push({ tool: definition.name, note: 'output.schema/render dropped - the Juscite ToolDef face has no output field (module-contract §6.1); the tool still returns its canonical JSON value and the shell falls back to the generic tool card' });
  }
  for (const key of DROPPED_DEFINITION_KEYS) {
    if (definition[key] !== undefined) {
      notes.push({ tool: definition.name, note: `${key} dropped - no ToolDecl field (named residual, not silent)` });
    }
  }
  const inputSchema = translateParameters(definition.name, definition.parameters as Record<string, unknown> | undefined);
  const policy = dshToolPolicyOf(definition);
  if (definition.policy !== undefined && definition.policy !== policy) {
    notes.push({ tool: definition.name, note: `policy ${JSON.stringify(definition.policy)} is outside the closed set (auto/on-request/never) - normalized to on-request (named, not silent)` });
  }
  const decl: ToolDecl = {
    name: definition.name,
    description: typeof definition.description === 'string' ? definition.description : '',
    inputSchema,
    // #121 批3：definition.policy 闭集出线（缺省/闭集外=on-request 不漂移）
    policy,
    executor: 'runtime',
    run: (args, jctx) => runPipeline(definition, args, jctx),
  };
  return { decl, notes };
}

/** DSH exec shim（P1 §2.4 子集；缺面即具名抛错；G7 parent/rootCallId=批7-03；
 * 文书域搬迁：threadId/turnId/workspace 随 jctx 透传入 exec）。
 * #165 S3 取消贯通（方案 §3.3）：jctx.signal（回合信号，Pi 执行臂绑定）在场
 * 时与内部信号合并（AbortSignal.any，node 26 原生）——回合取消即插件的
 * exec.signal 立即中止；缺席时保持旧行为（永不中止的独立信号，旧 stdio 调用
 * 者零变化）。 */
export function buildExec(toolName: string, args: Record<string, unknown>, jctx: { callId?: string; threadId?: string; turnId?: string; workspace?: string; signal?: AbortSignal }): DshToolExec {
  const internal = new AbortController().signal;
  const signal = jctx.signal ? AbortSignal.any([jctx.signal, internal]) : internal;
  return {
    agent: undefined,
    signal,
    ...(jctx.turnId && jctx.signal ? { turnSignal: jctx.signal } : {}),
    callId: jctx.callId,
    parent: undefined,
    rootCallId: jctx.callId,
    ...(jctx.threadId !== undefined ? { threadId: jctx.threadId } : {}),
    ...(jctx.turnId !== undefined ? { turnId: jctx.turnId } : {}),
    ...(jctx.workspace !== undefined ? { workspace: jctx.workspace } : {}),
    name: toolName,
    arguments: args,
    deferContext: () => {
      throw new DshBridgeError('bridge_unsupported_service', `exec.deferContext() has no Juscite equivalent (kernel-context channel is #3's EXACT-NAME face) - named refusal, not approximation`);
    },
    concludeTurn: () => {
      throw new DshBridgeError('bridge_unsupported_service', `exec.concludeTurn() has no Juscite equivalent (turn lifecycle is TurnManager-owned) - named refusal, not approximation`);
    },
  };
}
