# C1 工单：ModuleHost 插件契约（Cordis 对齐 + 双向 shim）

> 文档性质：**只读分析与设计**（不改代码、不跑构建、不装依赖、不 commit、不 push）。
> 版本：v1（2026-11-17）。归属：接 `docs/port-plan-modular-20261117.md` v2 的 C1 工单。
> 前置裁定：B0 三闸已闭（壳全量逆向 `shell-source/`、目标 UI = Kun 壳、自有仓公开面适配）。本文件**不改**该 v2 的 249 项清单与四态事实层。
> 产物：本文件为唯一产出。参照目录（`juscite-opencode版`/`juscite-opencode-组员跑路前作品`/`juscite-Kun版`/`juscite-kun-组员跑路前作品`）全程只读。

---

## 0. 本工单的口径与三处勘误（先钉事实，再设计）

### 0.1 权威形状来自哪（不靠记忆）

| 事实 | 来源 | 强度 |
|---|---|---|
| Cordis 插件四件套的真实导出 | `dsh-askuser-index.js`：`Config` `:211-214`、`name` `:215`、`inject` `:216`、`apply` `:218`、**`export { Config, apply, inject, name }` `:324`** | **实测（活样例源码）** |
| 注册即 effect、返回 disposer | `dsh-askuser-index.js:66`/`:223` 的 `ctx.tools.register(...)`；官方文档 `host-plugin.md:65`「Register every resource inside `apply` with `ctx.effect` or `ctx.on` and return its cleanup」 | **实测（样例 + 官方文档双向印证）** |
| Host 插件两种导出形态（不可混用） | `host-plugin.md:60-64`：①`export function apply(ctx, config)` + 可选 `inject`/`Config`；②**默认导出一个 service class** | **实测（官方文档）** |
| `Config` 在激活时校验行的 `config` | `host-plugin.md:65` | 实测 |
| bundle 清单与 patch 形状 | `host-plugin.md:9-27`：`package.json` 的 `dsh.bundle.patch` → `cordis.patch.yml` 的 `- insert: [{id, name, config}]` | 实测 |
| 展示元数据要求 | `host-plugin.md:31-52`：`locale/{en,zh}.json` 的 `meta.title/description/detail` + 图标 + `files` | 实测 |
| DSH 服务面目录（含 `tools`/`approval`/`attachments`/`userQuestions`/`commands`/`credentials`…） | `cordis_inspect_query(host, Service, listService)` 实测返回 | **实测（活运行时）** |
| `tools.register(definition, options?): () => void` | 同上，`tools` 服务签名 | 实测 |
| `userQuestions.ask` / `askTimed` / `attachWait` / `answer` | 同上，`userQuestions` 服务签名 | 实测 |
| `approval.request(req): Promise<ApprovalOutcome>` | 同上，`approval` 服务签名 | 实测 |

### 0.2 三处勘误（如实记录，不静默对齐）

| # | 工单表述 | 实测 | 处置 |
|---|---|---|---|
| **E-1** | 「`mcp-server.ts` **27 个** `defineTool`」 | 该文件**零** `defineTool` 调用；工具以 `interface ToolDef`（`mcp-server.ts:1405-1417`）+ `const TOOLS: ToolDef[]`（`:1419`，闭合于 `:2320`）声明，**共 50 条**。且 `ALLOWED_TOOL_NAMES` = **54**（`tool-allowlist.ts:131-141`）= 50 + 4 个 MCP 代理元工具（`mcp/tool-search.ts:19-24`，不在此文件） | 本文件一律按 **50 / 54** 口径。§6 的同构论证按 50 条逐条对齐 |
| **E-2** | 「runtime 管家」版本隐含 0.2.0 | `runtime/package.json` 的 `name` = `juscite-runtime`、`version` = **`0.1.0`**。故仓内**同时存在三个版本号**：运行时自身 0.1.0、交付包 0.2.0（`packaging/out/asar-src/package.json:4`）、工程里程碑 0.3.0 | 契约文档一律用 **`juscite-runtime@0.1.0`** 指运行时本体，避免与交付包口径混淆 |
| **E-3** | — | 我尝试 `cordis_inspect_query(host, Config, listConfigs, name='@deepseek-ai/dsh-tool-ask-user')` 取**活 Config 投影**，返回 `entries: [], total: 0` → 该插件在当前 profile **未挂载**，拿不到活 schema | ask-user 的 Config 形状改用**源码实证**（`dsh-askuser-index.js:211-214`），§7 标 UNKNOWN U-C1-03 |

### 0.3 一个决定后文全部设计的事实

`juscite-runtime` 的依赖只有三个：`@modelcontextprotocol/sdk@1.32.2`、`@opencode-ai/sdk@1.19.5`、`better-sqlite3@12.11.1`（`runtime/package.json`）。全 `runtime/src` 对 `zod` / `schemastery` / `@deepseek-ai/*` / `ctx.effect` **零引用**（grep 实测）。

→ 所以：**Juscite 的 Config 校验器必须自带**，不能假定 `schemastery` 可用。这一条直接决定 §1.3 与 §7 的取舍。

---

## 1. RuntimeModule 契约四件套（对齐 Cordis 形状）

### 1.1 设计目标：形状同构，语义降级必须显式

Cordis 插件形如（`dsh-askuser-index.js` 实证）：

```js
const Config = z.object({ mode: z.union(["legacy","timed"]).default("legacy"), timeout: ... })
const name = "tool-ask-user"
const inject = ["tools", "userQuestions"]
function apply(ctx, config = {}) { ctx.tools.register(defineTool({...})) }
export { Config, apply, inject, name }
```

Juscite 的 `RuntimeModule` **采用完全相同的四个导出名与调用签名**，使「Cordis 插件 → Juscite 模块」的转换退化为一次改名 + 一次 `ctx` 包装，而不是一次重写。

### 1.2 契约定义（`runtime/src/host/module.ts`，新增）

```ts
/** 服务键：注入面只有这些，枚举即白名单（禁字符串随意扩展）。 */
export type ServiceKey =
  | 'store' | 'kernel' | 'attachments' | 'approvalGate' | 'userInputGate'
  | 'knowledge' | 'memory' | 'learning' | 'delegation' | 'dataCompliance'
  | 'toolCatalog' | 'codexAuth' | 'modelCatalog' | 'officeFallback'
  | 'events' | 'routes' | 'tools' | 'capabilities';

/** 四面注册。每个 register 返回 disposer（Cordis effect 语义）。 */
export interface ModuleContext {
  readonly name: string;
  /** 只读窄服务：`inject` 声明过才有值，未声明为 undefined。 */
  readonly services: Readonly<Partial<Record<ServiceKey, unknown>>>;
  readonly routes: { register(decl: RouteDecl): () => void };
  readonly tools: { register(decl: ToolDecl): () => void };
  readonly capabilities: { register(decl: CapabilityDecl): () => void };
  /** 只订阅既有 32 kind，**不得声明新 kind**（R1）。 */
  readonly events: { register(decl: EventDecl): () => void };
  readonly logger: { info(msg: string): void; warn(msg: string): void; error(msg: string, err?: unknown): void };
}

/**
 * 模块契约。四个导出名与 Cordis 完全一致。
 * 模块文件：`export { name, Config, inject, apply }`。
 */
export interface RuntimeModule<P = Record<string, unknown>> {
  /** 稳定 id，命名空间 `juscite.<域名>.<名>`，全局唯一，不可改。 */
  name: string;
  /** 声明式配置 schema（JSON Schema draft-07 子集）。缺省 = 无配置。 */
  Config?: JsonSchemaObject;
  /** 依赖的窄服务键；宿主按此注入。未声明的服务不可用（fail closed）。 */
  inject?: readonly ServiceKey[];
  /** 唯一入口。所有注册必须经 ctx.*，返回的 disposer 由宿主统一回收。 */
  apply(ctx: ModuleContext, config: P): void | Promise<void>;
}
```

### 1.3 Config：声明式行为变体，禁写死分支

**硬规则（可机检）**：
1. `Config` 用 **JSON Schema 子集**声明（`type` / `properties` / `required` / `enum` / `default` / `minimum` / `maximum` / `pattern`），不引入 `zod`/`schemastery` 依赖（§0.3）。
2. **凡「同一能力的不同行为」必须由 Config 表达，不得写死 `if` 分支**。判定标准：把 `config` 换一个合法值，模块代码路径数不变、行为改变。
3. 模块内 **禁止读 `process.env`**、禁止硬编码阈值；一切可变量走 Config（env 只在 `serve-entry` 聚合为 config 初值）。
4. 每个 Config 字段必须在文档注释里写明「它改变哪个可观测行为」；写不出来的字段删掉。

校验器规模：约 80 行（`runtime/src/host/config-validate.ts`），只实现上列关键字 + `additionalProperties: false` 默认拒绝。**不给未知键留后门**（默认拒绝优于静默容忍）。

示例（M09 日程，把 v2 里「`setInterval(60s)` 写死」改为可配置）：

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "reminder": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "mode": { "enum": ["interval", "off"], "default": "interval" },
        "intervalSeconds": { "type": "number", "minimum": 30, "maximum": 3600, "default": 60 },
        "leadMinutes": { "type": "number", "minimum": 0, "maximum": 1440, "default": 30 },
        "windowSeconds": { "type": "number", "minimum": 0, "maximum": 600, "default": 60 }
      }
    }
  }
}
```
> 这正是 v2 §5.3 M09 里记录的缺陷修正：opencode 版把 `mode/interval/lead/window` 写死在 `reminders.js:39-43`、`62-64`，迁移后变成四个 Config 键，且「重启后不重复提醒」也从代码补丁变成 `mode` 语义的一部分。

### 1.4 name：命名空间规则

`juscite.<域名>.<名>`，全小写、点分层、段内 `[a-z0-9-]`。

| 层 | 取值 | 例 |
|---|---|---|
| 固定前缀 | `juscite` | —— |
| 域名 | `cases`/`docs`/`evidence`/`redaction`/`privacy`/`law`/`schedule`/`tasks`/`chat`/`agent`/`skills`/`mcp`/`im`/`settings`/`account`/`support`/`audit`/`onboarding`/`net`/`bridge` | 与 v2 §5.3 的 21 模块一一对应 |
| 名 | 模块内唯一 | `juscite.cases.matters`、`juscite.redaction.jobs`、`juscite.bridge.cordis` |

规则：
- **`juscite.` 前缀是保留命名空间**——第三方/桥接模块必须用 `juscite.bridge.<plugin-name>`，不得占用 `juscite.cases.*` 等自有段（否则与自有模块冲突、且未来无法区分责任方）。
- 模块 id 即数据命名空间与路由前缀归属（v2 §5.4 第三层），改名 = 数据迁移，故**一旦发布不可改**。
- 冲突即启动失败（不覆盖、不静默取后者）。

### 1.5 inject：声明式依赖，禁 import 他模块内部

- `inject` 是 `ServiceKey[]`，宿主只注入**声明过的**服务；未声明访问 = `undefined`，不做隐式兜底。
- **禁止 `import` 其他模块目录**（构建期静态检查：模块目录的 import 不得指向 `modules/<otherId>/`）。跨模块只允许两条路：①经 `inject` 注入的窄服务；②经该模块的 HTTP 面（同一协议）。
- 循环依赖：`requires` 拓扑排序检测到环 → **启动失败并打印环路径**（不猜测、不剪断）。
- 与 Cordis `inject` 的差异：Cordis 的 `inject` 是**服务名数组**，Juscite 同形；但 Juscite 额外要求键必须在 `ServiceKey` 白名单内（Cordis 允许任意服务名），因为 Juscite 的服务面是**封闭清单**（§2）。

### 1.6 apply(ctx)：四面注册的精确语义

| 面 | 注册什么 | 宿主去向 | disposer 语义 | 现存阻塞 |
|---|---|---|---|---|
| `routes` | `{method, path, handler}` | 既有 `Router`（`router.ts:31-39`） | 卸载时移除该条 | **`Router` 当前无移除能力**（只有 `add`，`routes: RouteDef[]` 私有）→ 需新增 `remove(handle)`，**不得重排既有条目** |
| `tools` | `{name, policy, executor, description, inputSchema, run?}` | 静态族 + `ALLOWED_TOOL_NAMES`（`tool-allowlist.ts:131-141`）+ `ToolCatalogMonitor.sync()` | 卸载时从动态集移除 + 触发一次指纹重算 | 动态工具名侧只增不减（`registerExternalToolNames`）→ 需成对的 `unregister` |
| `capabilities` | `{id, title, executor, scope, policy, state}` | `/v1/runtime/info` 的 `capabilities`（`contract/types.ts:394-400`） | 卸载时删除该键 + `state.status='disabled'` | 能力面现为**内联手写对象**（`http-server.ts` 内 12 键）→ 需抽出注册表 |
| `events` | `{kind, handler}`，**kind 必须是既有 32 之一** | `EventBus.subscribe`（`events.ts:112-123`，**已返回 disposer** ✓） | 直接复用 `subscribe` 的 disposer | 无（唯一开箱即用的面） |

`ctx.events.register` 的**单向性必须写进契约**：Juscite 的模块**只能订阅**既有 kind，**不能声明新 kind**。这一条与 Cordis 有本质差异（Cordis 插件可自由 `ctx.on('任意事件')`），也是 v2 R1 红线的契约化落点。

### 1.7 与 Cordis 的形状差异表（逐条，差异必须显式）

| 维度 | Cordis（实测） | Juscite 契约 | 差异性质 |
|---|---|---|---|
| 四件套导出 | `name`/`Config`/`inject`/`apply` | **同名同序** | 零差异（有意对齐） |
| `Config` 载体 | `schemastery` `z.object` | **JSON Schema 子集**（自带校验器） | **载体差异**，靠 shim 投影（§3.4） |
| `apply` 第二参 | `config = {}` 已校验 | 同 | 零差异 |
| 注册回收 | `ctx.effect` / `ctx.on` 自动回收 | **每个 `register` 返回 disposer**，宿主统一回收 | 语义等价，机制不同（Juscite 不引入 Cordis 的 Context 树） |
| 服务名 | 开放（任意 key） | **封闭白名单** `ServiceKey` | 收紧（因为 Juscite 服务面是封闭的） |
| 事件 | 可 `ctx.on(...)` 任意事件 | **只能订阅 32 kind**，不能新增 | **收紧**（R1 红线） |
| 插件形态 | 两种（函数 / service class 默认导出） | **只支持函数式四件套** | 收紧：service class 形态需 shim 转函数式（§3.5） |
| 生活周期 | Cordis Context 树 + 可重入 | **一次性启动 → 逆序 dispose** | 简化（Juscite 不做热重载，见 U-C1-05） |

> 一句话概括设计取向：**形状完全对齐（降低移植成本），语义只允许收紧（不引入 Cordis 运行时）**。收紧项全部落在红线上，不收就会破 R1/R2。

---

## 2. 服务注册表：窄服务面、注入、生命周期

### 2.1 窄服务面清单（宿主提供什么）

来源：`RuntimeContext`（`http-server.ts:96-182`）现持 20 余个可选服务。**注入给模块的不是原对象，而是窄接口**——只暴露模块必需的方法，不暴露内部字段与写能力。

| ServiceKey | 窄接口（暴露给模块的全部） | 来源实现 | 为何必须窄 |
|---|---|---|---|
| `store` | `getThread/getTurn/listItemsOfTurn`（**只读**） | `store/db.ts` | v2 §5.4：模块不得写核心库，故只给读 |
| `kernel` | `fork/compact/resumeThread`（`KernelSessionOps`） | `delegate/opencode-*.ts` | 内核会话操作，不暴露 sidecar 生命周期 |
| `attachments` | `put/getMeta/readContent` | `attachments/` | 内容寻址，不暴露物理路径 |
| `approvalGate` | `askToolApproval(tool, payload)` | `server/approval-gate.ts` | 复用 parking 范式，模块不自己造审批 |
| `userInputGate` | `ask({questions, threadId, turnId, timeoutMs?})` | `server/user-input-gate.ts` | A7 追问面，**正向 shim 的 `userQuestions` 映射目标**（§3.3） |
| ~~`knowledge`~~ | ~~search/retrieve/tree~~ | ~~`knowledge/`~~ | ~~C2 面~~（2026-11-24 知识库清退 #120：store/face/管线整体移除；幸存=citation-engine/verifier、legal-external-search、writing-style、text-extractor[附件链]、chunker.parseHeadingMarker[附件链]） |
| `memory` | `list/create/update/delete` | `memory/` | C1 面 |
| ~~`learning`~~ | ~~status/list/queue/cancel/rollback~~ | ~~`learning/`~~ | ~~F2 面~~（2026-11-24 学习迭代清退，整体移除；承接面=记忆库） |
| `delegation` | `childRun/diagnostics` | `delegation/` | A8 面 |
| `dataCompliance` | `createTask/listTasks/download` | `server/data-compliance.ts` | I1 面 |
| `toolCatalog` | `sync(trigger)` / `fingerprint()` | `server/tool-catalog.ts` | 工具集变更须重算指纹 |
| ~~`codexAuth`~~ | ~~`status/login/logout`~~ | ~~`auth/`~~ | ~~K3 面~~（2026-11-24 #100 A04 登录面砍除：CodexAuthManager 与 /v1/runtime/auth/* 四路由整体退役；SERVICE_KEYS 键面照 knowledge 先例保留=协议封闭清单不回改） |
| `modelCatalog` | `primary/pro/flash/entries` | `server/model-face.ts` | A3/K1 面 |
| `officeFallback` | `mark/consume/hasAnyEligible` | `server/office-fallback.ts` | B3-3 面 |
| `events` | `emit(kind, fields, opts)` | `server/events.ts` | **只允许既有 32 kind**，由 `EventKind` 类型强制 |
| `routes` / `tools` / `capabilities` | 见 §1.6 | —— | 注册面本身 |

> 原则：**服务是能力缝隙（seam），不是数据通道**。凡模块想「直接读某张表」的诉求，答案一律是「调该表所有者模块的 HTTP 面」，不是放宽 `store`。

### 2.2 声明 → 注入 → 生命周期

```
declare(inject)  →  validate(ServiceKey 白名单)  →  topo-order(requires)
   →  instantiate(窄接口)  →  apply(ctx, config)  →  collect(disposers, 逆序)
```

| 阶段 | 规则 | 失败行为 |
|---|---|---|
| 声明 | `inject` 每项必须在 `ServiceKey` 内 | 启动失败，打印未知键（不忽略） |
| 装配 | `requires` 拓扑排序；同层保持注册声明顺序（**确定性**） | 检出环 → 启动失败并打印环 |
| 实例化 | 宿主为每个键构造窄接口；缺失实现（如 `JUSCITE_MEMORY=off`）→ 该键注入 `undefined` | 模块访问即 `TypeError` 前被宿主预检：**声明了却不可用 → 启动失败**（具名 `capability_unavailable`） |
| 执行 | `await apply(ctx, config)` | 抛错 → 该模块标记 `failed`，**其 disposer 全部回滚**，其它模块继续（除非 `critical: true`） |
| 卸载 | 逆序执行 disposer；`JUSCITE_MODULES=off:<id>` 单模块关闭 | 关闭 = 路由 503 + capability `disabled`（v2 §5.1.3 既有口径） |

**启动顺序的可观测性**：`GET /v1/runtime/info` 的 `capabilities.modules.<id>` 增加 `{status, enabled, startedAt, order}` 四个字段，使「谁先起、谁失败、谁关闭」在契面上可读（不自造第二套健康检查）。

### 2.3 与 Cordis 生命周期的对照

| 维度 | Cordis | Juscite |
|---|---|---|
| 加载 | Context 树，可热插拔 | 一次性启动（进程级），**无热插拔** |
| 卸载 | Context dispose 递归 | 进程退出 / 单模块 `off:` → 逆序 dispose |
| 重入 | 支持 | 不支持（见 U-C1-05） |
| 依赖解析 | `inject` + service 注册时机 | `inject` + `requires` 拓扑（显式、可静态检查） |

---

## 3. 正向 shim：Cordis 插件 → Juscite

### 3.1 目标：几十行、单文件、无构建

`runtime/src/host/bridge/cordis-to-juscite.ts`（或纯 JS 版 `cordis-to-juscite.mjs` 供第三方免构建使用），核心约 **60–80 行**：

```ts
import type { RuntimeModule } from '../module.js';

/** Cordis 插件形状（按 dsh-askuser-index.js 实测口径）。 */
interface CordisPlugin {
  name: string;
  Config?: unknown;                    // schemastery z.object
  inject?: string[];
  apply: (ctx: any, config?: any) => void | Promise<void>;
}

export function adaptCordisPlugin(p: CordisPlugin, opts?: { namespace?: string }): RuntimeModule {
  return {
    name: `${opts?.namespace ?? 'juscite.bridge'}.${p.name}`,
    Config: projectSchemastery(p.Config),          // ① Config 翻译
    inject: (p.inject ?? []).map(mapServiceKey),   // ② 服务名映射（未知即抛）
    apply: (ctx, config) => p.apply(wrapCtx(ctx), config),  // ③ ctx 包装
  };
}
```

三个函数就是全部工作量：`projectSchemastery`、`mapServiceKey`、`wrapCtx`。

### 3.2 `mapServiceKey`：服务名映射表

| Cordis/DSH 服务 | Juscite ServiceKey | 映射质量 |
|---|---|---|
| `tools` | `tools`（注册面本身） | ✅ 直接 |
| `userQuestions` | `userInputGate` | ✅ 强（§3.3 详述） |
| `approval` | `approvalGate` | ✅ 强（同为 parking + 裁决） |
| `attachments` | `attachments` | ✅ 强 |
| `subagents` | `delegation` | ◐ 部分（DSH 有 `waitForTreeWork`/消息面，Juscite 无） |
| `credentials` | （无直接服务） | ◐ 走 `capabilities['host.keychain']`（v2 §5.2） |
| `commands` | —— | ❌ 无等价：Juscite 无斜杠命令注册面 |
| `systemPrompt` | —— | ❌ 无等价：Juscite 不做 prompt 装配（内核侧） |
| `web` / `webServer` | —— | ❌ 无等价 |
| `agentLoop` / `agents` | —— | ❌ 无等价（会话由内核 + TurnManager 管） |
| `compaction` | `kernel.compact` | ◐ 部分（无 `compactIfNeeded` 自动触发） |
| 其它（`storageDomain`/`typert`/`timer`/…） | —— | ❌ |

**未知服务 = 声明期硬失败**（不静默丢弃）：`mapServiceKey` 遇到表外键 → 抛 `bridge_unsupported_service: <key>`，宿主拒绝加载该模块并具名记录。理由：静默丢弃会导致插件「挂上了但功能静默缺失」，比加载失败危险得多。

> 映射表口径：**表是封闭的、可枚举的、逐条带质量标注**。这既是诚实交付，也是后续扩展的唯一入口。

### 3.3 真实案例：把 `@deepseek-ai/dsh-tool-ask-user` 挂进 Juscite

**样例实证**（`dsh-askuser-index.js`）：
- `name = "tool-ask-user"`（`:215`）、`inject = ["tools","userQuestions"]`（`:216`）
- `Config = z.object({ mode: union(["legacy","timed"]).default("legacy"), timeout: union([-1, 1..2147483]).default(120) })`（`:211-214`）
- `apply(ctx, config)`：`mode==='timed'` 走 `registerTimedAskUser(ctx, config.timeout)`（`:219-221`）并 `return`；否则注册 legacy 版（`:223-321`）
- legacy 版 `execute` 直接 `await ctx.userQuestions.ask({questions, agent, signal})`（`:305`）
- timed 版 `execute` 走 `askTimed({...}, exec.callId, timeout*1e3)`（`:186-189`），超时返回 `{pending:true, callId, message}`（`:190-193`）

**Juscite 对应面（已存在，无需新建）**：

| DSH 侧 | Juscite 侧 | 证据 |
|---|---|---|
| `ctx.userQuestions.ask(request)` | `UserInputGate.ask(...)` → 事件 `user_input_requested` → `POST /v1/user-inputs/{id}` → `user_input_resolved` | `server/user-input-gate.ts`；`types.ts:124-125`（kind）；`types.ts:186-189`（`inputId/prompt/questions` 字段） |
| `askTimed(..., timeoutMs)` | A7 gate 的超时分支（**需核对是否已有 timeout**） | `user-input-gate.ts` 有 pending 表 + `:177` 注释「原 agent-loop awaitUserInput」 |
| `exec.callId` | 内核 tool part id（`callId`），`tool-stream.ts` 已用同键做精确关联 | `tool-stream.ts:51-52`、`:98-104` |
| `exec.signal` | turn 的中断/守护收敛信号 | `delegate/turn-manager.ts`、`tool-stream.ts:93-95`（turn 非 running 即拒） |
| `exec.agent` | Juscite 无 `Agent` 对象 → shim 以 `{threadId, turnId}` 句柄代替 | `ToolDef.run` 的 ctx 形状（`mcp-server.ts:1409-1415`） |

**shim 落地后**：`adaptCordisPlugin` 产出模块 `juscite.bridge.tool-ask-user`，其 `apply` 把 `ctx.tools.register(defineTool({...}))` 转成 Juscite 的 `ctx.tools.register({name:'ask_user_question', policy:'on-request', ...})`。

**⚠ 冲突（必须处理，不许静默）**：Juscite **已有**两个等价工具 `user_input` 与 `request_user_input`（`mcp-server.ts` TOOLS：第 7、8 条），语义与 `ask_user_question` 高度重叠。

| 处置选项 | 后果 | 建议 |
|---|---|---|
| A. 保留 `ask_user_question` 作为**新 EXACT 名** | 模型看到 3 个等价工具，选择成本上升；`policy` 需显式设 `on-request` 与既有两个一致 | 仅用于**验证 shim 可用性**的演示；不进默认预设 |
| B. shim 把 `ask_user_question` **改名为** `user_input` | 工具名冲突 → 覆盖风险，违反 EXACT-NAME 纪律 | ❌ 禁止 |
| C. shim 直接**不注册工具**，只产出「服务适配器」 | 保留 A7 面唯一，桥接层只提供 `userQuestions → userInputGate` 的服务等价物 | ✅ **推荐主路径** |

→ 推荐 **C 为主、A 为演示**：`dsh-tool-ask-user` 的真正价值在证明 `userQuestions` 服务可被 shim 接管；工具定义本身 Juscite 已有更好的（A7 全链 probe 绿）。

### 3.4 Config 翻译（schemastery → JSON Schema）

`projectSchemastery` 需要处理的映射：

| schemastery | JSON Schema 子集 |
|---|---|
| `z.object({...})` | `{type:'object', properties, additionalProperties:false}` |
| `z.union(["a","b"])` | `{enum:["a","b"]}` |
| `z.number().step(1).min(1).max(N)` | `{type:'number', minimum:1, maximum:N}` |
| `.default(v)` | `default: v` |
| `z.string()` | `{type:'string'}` |
| 自定义 `.role()`/transform/`z.dict()` | **无法投影 → 抛 `bridge_unsupported_config`** |

诚实标注：schemastery 的表达力超出 JSON Schema 子集，**投影是有损的**。有损时必须**报错而不是近似**——近似会让插件在错误 config 下静默跑错行为。

### 3.5 service class 形态的桥接

`host-plugin.md:63` 允许「默认导出一个 service class」。Juscite 契约只支持函数式四件套，故 shim 需提供 `adaptCordisServiceClass(Cls, opts)`：构造 `new Cls(ctx 包装)` 并把其实例注册为一个 Juscite 服务（`juscite.bridge.service.<name>`），在 `apply` 中返回 dispose = 调用实例的 `dispose`/`stop`（若存在）。

**限制**：service class 通常依赖 Cordis Context 的深层能力（`ctx.inject`/`ctx.set`），Juscite 不实现 Context 树 → 此形态仅支持「不侵入 Context 的服务」。超出即 `bridge_unsupported_service_class`。

### 3.6 shim 的验收探针（草案）

`probes/probe-c1-bridge.mjs`：
1. 挂 `dsh-tool-ask-user`（legacy + timed 两种 config）→ 模块 `status:available`；
2. legacy：调 `ask_user_question` → 断言 `user_input_requested` 事件发出 → `POST /v1/user-inputs/{id}` 回填 → `user_input_resolved` → 工具返回 `{answers:[...]}`；
3. timed：短 timeout → 断言返回 `{pending:true, callId}` 而非错误；
4. `inject` 含表外服务（如 `commands`）→ **断言加载失败且错误码 = `bridge_unsupported_service`**（负向断言，防静默）；
5. Config 含不可投影项 → 断言 `bridge_unsupported_config`；
6. 卸载模块 → 断言其注册的工具/路由/事件订阅全部消失（disposer 生效）。

---

## 4. 反向打包：Juscite 法律模块 → DSH 插件

### 4.1 两条路线与判据

| 路线 | 载体 | 适用 | 不适用 |
|---|---|---|---|
| **R-MCP｜宿主中立** | MCP server + `mcp_manifest.json`（活例：`juris-calculus` 的 4 工具 `jc_capabilities/jc_evaluate/jc_verify_run/jc_read_artifact`，`schema_version: jc/5.0`） | 纯能力：无状态、无 UI、不依赖宿主服务、输入输出可 schema 化 | 需要审批/追问/附件/会话上下文的能力 |
| **R-DSH｜dsh 插件** | `package.json` + `cordis.patch.yml` + `index.js`（`apply`+`inject`+`Config`）+ `locale` + 图标（`host-plugin.md:9-64`） | 需要宿主服务（`tools`/`approval`/`userQuestions`/`attachments`）、需要配置变体、需要 UI 条目 | 纯数据查询（用 MCP 更轻） |

**判据（四问，任一命中就走 R-MCP）**：
1. 能力是否需要**人**的介入（审批/追问）？→ 否则 R-DSH（需 `approval`/`userQuestions`）
2. 是否需要**宿主的文件/附件**？→ 否则 R-DSH
3. 是否**无状态且输入输出可 schema 化**？→ 是则 R-MCP
4. 是否需要在 DSH 侧**可配置变体**？→ 否则 R-DSH（MCP manifest 的 config 面弱）

> 这条判据本身就是 R5「适配优先于重造」在打包方向的镜像：**能用协议中立表达的，绝不绑宿主。**

### 4.2 21 模块归线（与 v2 §5.7 对齐）

| 路线 | 模块 | 理由 |
|---|---|---|
| **R-MCP** | M08 法规库（查询面）、M14 MCP 中心（本身就是 MCP 面）、M01 的案件查询子集、M19 审计链的 `verify` 只读面 | 无状态、可 schema 化、无人工介入 |
| **R-DSH** | M06 脱敏（需审批 + 附件 + 复核 UI）、M07 隐私（需规则配置 + 可逆映射）、M04 文书（需附件 + 模板）、M02/M03/M09/M10/M11/M13/M15/M16/M17/M18/M20/M21 | 需宿主服务或配置变体 |
| **不出口** | M05 证据（涉密原件不出主仓）、M12 内核桥（DSH 自带 agent loop） | 边界即安全 |

### 4.3 示意一：M08 法规库 → DSH（R-MCP 路线，详版）

**为什么这路线可行**：`juris-calculus` 已经用同一形状跑通了——`mcp_manifest.json` 声明 4 个工具、每个带 `inputSchema`/`outputSchema` 与 `$defs` 引用。M08 的查询面同构。

**产物形状**（Juscite 侧新增一个薄 MCP server 入口，**不重写检索**）：

```
juscite-mcp-legal/            # 独立包，可被任何 MCP 宿主加载
├─ package.json               # bin: { "juscite-legal-mcp": "./index.mjs" }
├─ mcp_manifest.json          # 工具清单（与 juris-calculus 同形）
└─ index.mjs                  # ~120 行：stdio MCP → HTTP 调 runtime /v1/legal-library/*
```

`mcp_manifest.json` 工具面（对齐 v2 §5.3 M08 的 9 个 EXACT 名，取只读子集）：

| 工具 | 转发到 | 说明 |
|---|---|---|
| `search_laws` | `GET /v1/legal-library/search` | 对齐 opencode 版 `search_laws`（`firstPartyServer.js:1551`）EXACT 名 |
| `get_law` | `GET /v1/legal-library/documents/:id` | |
| `get_law_article` | `GET /v1/legal-library/articles` | |
| `get_law_history` | `GET /v1/legal-library/documents/:id/history` | |

关键约束：
- **业务不搬家**：`index.mjs` 只做 MCP ↔ HTTP 转发，检索/排序/FTS 仍在 runtime（M08 模块）。这保证「一份实现、两个宿主」。
- **数据不出境**：lccc 镜像与本机 DB 留在 Juscite 数据层；DSH 侧只通过 runtime HTTP 访问，不直连 DB（R3 不双写）。
- **鉴权**：runtime 的 Bearer（`serve-entry.ts:87` 的 `JUSCITE_RUNTIME_TOKEN`）由 MCP server 从环境读取；**不写进 manifest**（schema 里无 key 字段）。
- DSH 侧装载：DSH 有 MCP bundle 形态（`dsh-doc` 的 `references/mcp-bundle.md` 即「configuration-only bundle 接 MCP server」）→ 用户侧零代码。

**验收**：`probe-c1-mcp-legal.mjs`：①`tools/list` 返回 4 个 EXACT 名；②`tools/call search_laws` 命中 runtime 且结果与 `/v1/legal-library/search` 逐字段一致；③runtime 关闭时 tool 调用返回具名错误而非空结果；④manifest 与运行时工具表**双向一致**（防漂移）。

### 4.4 示意二：M06 脱敏 → DSH（R-DSH 路线，简版）

**为何不能走 R-MCP**：四问里命中 2 条——需要**人**（复核动作 `redaction_review_action`）+ 需要**附件**（源文件/页面产物）。

**产物形状**：
```
@juscite/dsh-plugin-redaction/
├─ package.json      # dsh.bundle.patch → cordis.patch.yml
├─ cordis.patch.yml  # - insert: [{id: juscite-redaction, name: '@juscite/dsh-plugin-redaction', config: {...}}]
├─ index.js          # export { name, Config, inject, apply }
├─ locale/en.json    # meta.title/description/detail
├─ locale/zh.json
├─ icon.svg
└─ docs/DETAIL.md
```
`index.js` 形状（与 `dsh-askuser-index.js` 同构）：

```js
const Config = { /* JSON Schema 或 schemastery */ mode: 'review'|'auto', engine: 'anonymizer'|'ocr' }
const name = 'juscite-redaction'
const inject = ['tools', 'approval']          // 脱敏是破坏性操作 → 必须走宿主审批
function apply(ctx, config) {
  ctx.tools.register({ name: 'juscite_redact_text', ... })
  // 复核 UI 走 DSH Client slot（若做 UI 出口）
}
export { name, Config, inject, apply }
```
**取舍**：M06 的「检测/替换」可借 `legal-cn-anonymizer`（`deidentify`/`Vault`，v2 §5.7 强适配）；但**脱敏引擎作为 Python 进程**不宜直接塞进 DSH 插件（DSH 插件是 JS 包）→ 若走 R-DSH，必须把引擎侧做成**本地 HTTP/stdio 边车**，插件只做协议适配。这也是为什么 M06 更适合「先只出口只读的 `redaction_status`，导出能力留 Juscite」（U-C1-07）。

---

## 5. 与既有面的兼容：四条零破坏不变量

| # | 不变量 | 契约层的落实 | 放行门（既有） |
|---|---|---|---|
| **I-1** | 99 条路由**相对顺序**逐位不变 | 模块路由**只能追加在 core 之后**；`ctx.routes.register` 不得插入既有序列；单模块卸载只移除自己不重排 | `probe-host-route-table`（v2 §5.1.4 全 7 条，含「前 99 项 sha256 == 基线常量」） |
| **I-2** | 32 kind **零新增** | `ctx.events.register` 的 `kind` 类型锁定为 `EventKind` 联合；契约层不提供「声明新 kind」的 API（**连内部口子都不留**） | `probe-b9-consistency` 既有断言 + 类型层 `tsc` |
| **I-3** | 审批门 **parking 范式不变** | 模块只能用 `approvalGate.askToolApproval()`；**不得自建 pending 表或第二套裁决路由** | `probe-b2-a6-approval`（46 checks）、`probe-approvals` |
| **I-4** | 六能力 capability 注册**并入本契约** | 六能力即 6 个 `CapabilityDecl`（`executor:'host'`），走同一 `ctx.capabilities.register`；`executor:'host'` 的执行体仍在 `shell-source/`（B2 批次） | 六能力逐项探针（v2 §5.2）+ `capabilities` 12 既有键 deep-equal |

补充两条契约级的「不新增」：
- **不新增 HTTP 面**：C1 不引入任何新路由（模块贡献的路由都是各自业务面，且 `path` 必须以 `/v1/<moduleId>/` 开头，由宿主校验）。
- **不新增协议**：`ctx` 是进程内对象，不是 RPC；模块间通信只能经注入服务或 HTTP（R2）。

### 5.1 C1 需要的最小代码改动（只列，不施工）

| 改动点 | 现状 | 需要的增量 | 风险 |
|---|---|---|---|
| `Router` | 只有 `add`，`routes` 私有 | `add` 返回 handle + `remove(handle)` | 低（纯增量，不动 `resolve`） |
| `tool-allowlist` | 动态名只增不减 | `unregisterExternalToolNames` | 低 |
| `capabilities` | `http-server.ts` 内联手写 12 键 | 抽 `CapabilityRegistry`（保留 12 键为内建条目） | **中**（触碰 info 面，须 deep-equal 断言护航） |
| `ToolCatalogTrigger` | 4 个触发点 | `+ 'module_register'` | 低（联合类型加成员） |
| `EventBus` | `subscribe` 已返回 disposer | **无需改动** | 无 |

---

## 6. 工具层同构：50 条 `ToolDef` 与 `ctx.tools.register` 零迁移

### 6.1 形状对照（实测）

| 维度 | Juscite `ToolDef`（`mcp-server.ts:1405-1417`） | DSH `defineTool`（`dsh-askuser-index.js:66-200`） | 同构度 |
|---|---|---|---|
| 名 | `name` | `name` | ✅ 完全 |
| 描述 | `description` | `description` | ✅ 完全 |
| 入参 | `inputSchema`（**JSON Schema**） | `parameters`（**内联简写**，`required:true` 写在属性内） | ◐ 需翻译 |
| 出参 | 无（返回 record → MCP content） | `output.schema` + `output.render` | ❌ Juscite 无等价；`render` 在样例里就是 `JSON.stringify`（`:175-178`） |
| 执行 | `run(args, ctx, onUpdate?)` | `execute(args, exec)` | ◐ ctx 形状不同 |
| ctx | `{threadId, turnId?, workspace?, mode, callId?, guiPlan?}` | `{agent, signal, callId}` | ◐ 双向映射 |
| 策略 | `policy: 'auto'|'on-request'|'never'` | 无此字段（由 guards/`ToolRegistrationOptions` 表达） | Juscite 侧独有 → shim 默认 `on-request` |
| 注册 | 静态数组（`const TOOLS: ToolDef[]`） | `ctx.tools.register(def)` → disposer | ◐ 静态 → 动态 |

### 6.2 为什么「零迁移」成立

50 条工具**不需要重写**，因为契约的 `ctx.tools.register` 接收的 `ToolDecl` 就是 `ToolDef` 的超集（新增可选 `executor` 字段，缺省 `'runtime'`）。迁移退化为两步机械动作：

1. 把 `const TOOLS: ToolDef[]` 的 50 个元素按归属模块**分组**（下表）；
2. 每组在对应模块的 `apply` 内 `for (const t of group) ctx.tools.register(t)`。

**不改**：`name`、`description`、`inputSchema`、`policy`、`run` 一字不改。**只改**：注册时机（静态 → `apply` 内动态）。

> 这正是不变量 I-2/I-4 之外「零破坏」的第三层含义：**工具实现零改动，只有注册时机变化**。

### 6.3 50 条工具的模块归属（迁移分组）

| 模块 | 工具（EXACT 名） | 条数 |
|---|---|---|
| `juscite.agent.goal` | get_goal, create_goal, update_goal, todo_list, todo_write, create_plan | 6 |
| `juscite.agent.userinput`（A7 面，**shim 目标**） | user_input, request_user_input | 2 |
| `juscite.skills` | search_skills, load_skill, refresh_skills, install_skill | 4 |
| `juscite.docs.skill` | document_skill_execute, request_document_preferences, resolve_legal_document_template, request_office_fallback | 4 |
| `juscite.compliance` | data_compliance | 1 |
| `juscite.agent.verify` | fact_verification_finalize, compress_context | 2 |
| `juscite.knowledge` | knowledge_legal_external_sources, knowledge_writing_style | 2（2026-11-24 #120 知识库清退后幸存者；原 14 条中 12 存库工具＋citation_verify 随库退役；本表为 2026-11-17 快照，合计列不回改） |
| `juscite.memory` | memory_search, memory_create, memory_update, memory_delete | 4 |
| ~~`juscite.learning`~~ | ~~learning_iteration_*（6 条）~~ | 6→0（2026-11-24 学习迭代清退；本表为 2026-11-17 快照，合计列不回改） |
| `juscite.evidence` | attachment_get, attachment_read_content, attachment_diagnostics | 3 |
| `juscite.delegation` | delegate_task | 1 |
| ~~`juscite.settings.auth`~~ | ~~codex_auth_status, codex_auth_login, codex_auth_logout~~ | 3→0（2026-11-24 #100 A04 登录面砍除；本表为 2026-11-17 快照，合计列不回改） |
| **合计** | | **50** ✓ |

另 4 条不在 `mcp-server.ts`：`mcp_search`/`mcp_describe`/`mcp_call`/`mcp_refresh_catalog`（`mcp/tool-search.ts:19-24`）→ 归 `juscite.mcp.center`。故全量 54 = 50 + 4。

### 6.4 迁移批次建议（哪些模块第一批）

判据（三条，按优先级）：① 是否**新增模块**（零回归风险）；② 依赖面是否**窄**（`inject` 越少越好）；③ 既有探针是否已绿（有回归网可兜）。

| 批次 | 模块 | 为什么这批 | 放行门 |
|---|---|---|---|
| **C1-a｜契约先行（不碰业务）** | `ModuleHost` 骨架 + `ServiceKey` + 四面注册 + Config 校验器 + **零业务模块**（只挂 1 个 `juscite.selftest` 假模块） | 先把契约本身跑通、把 disposer 语义验穿，不引入任何业务风险 | `probe-c1-contract`（注册/卸载/回滚/顺序四类断言）+ I-1 路由快照 |
| **C1-b｜首个真模块（新增，零回归）** | `juscite.audit`（M19 审计链） | **纯新增**，无既有路由要动；`inject` 只有 `store`+`capabilities`；且它是 v2 里「所有写数据模块的前置」——先立它，后批才有审计可用 | `probe-m19-audit` + 断言「零既有路由变化」 |
| **C1-c｜桥接验证（不进默认预设）** | `juscite.bridge.tool-ask-user`（正向 shim 首个真实案例） | 证明双向闸门的「正向」半边可用；不注册冲突工具（§3.3 选项 C） | `probe-c1-bridge` 全 6 条（含负向） |
| **C1-d｜工具层分组零迁移** | 把 50 条按 §6.3 分组挂到各自模块的 `apply`（**实现零改动**） | 机械动作，风险集中在「注册时机」；有 54 条既有 probe 兜 | 全量 probe 零回归 + `tool_catalog_changed` 指纹不变（同一集合） |
| **C1-e｜低风险既有簇抽取** | `skills`(4 路由) → `learning`(6) → `attachments`(5) → `memory`(4) | 都是**独立前缀**、无遮蔽关系、有专属 probe | 每簇迁移后该簇 probe 绿 + 路由快照前 99 项 sha256 不变 |
| **C1-f｜数据模块** | M01/M02/M03/M04/M05/M08/M09/M10（接 v2 B3/B4） | 依赖 C1-b 的审计 + 契约稳定 | 按 v2 各模块 probe |
| **C1-g｜重资产** | M06/M07（接 v2 B5） | 依赖 §4.4 反向打包决策 + `shell-source` | 按 v2 M06/M07 probe |

**不建议第一批的**：`user-input-gate` / `approval-gate`（I-3 高危，动它们等于动 parking 范式）、`mcp-face` / `tool-catalog`（指纹面牵连全量工具）、`learning`（103 KB 单文件，先做 C1-e 的最后一位）。

---

## 7. UNKNOWN

### 7.1 主项：Cordis 库本体 npm 化复用 vs 契约形状模仿

| 维度 | 甲案：直接依赖 Cordis 库（`cordis` npm 包） | 乙案：只模仿形状（本文件 §1 方案） |
|---|---|---|
| 依赖增量 | +Cordis 运行时（含 Context 树、effect 系统、service 容器）+ 传递依赖 | **+0**（`juscite-runtime` 仍只有 3 个依赖，§0.3） |
| 双向转化成本 | 最低：Juscite 模块直接就是 Cordis 插件，**正反向都零 shim** | 低：正向/反向各约 60–100 行 shim（§3.1、§4） |
| 学习曲线 | 要学 Cordis 的 Context/service/effect 三套概念，且它们是**隐式**的（作用域、继承、重入） | 学本契约（4 导出 + 4 注册面 + 1 白名单），**约一页纸** |
| 版本漂移风险 | **高**：Cordis 是 DSH 的内部实现，DSH 升级可能改 Context/effect 语义；Juscite 会被外部节奏拖着走 | **低**：形状是取样（四件套），语义由 Juscite 定义；DSH 变则只改 shim 映射表 |
| 语义冲突风险 | **高**：Cordis 允许插件自由 `ctx.on(任意事件)` 与任意服务注入，与 Juscite 的 R1（32 kind 零新增）+ 封闭 `ServiceKey` 直接冲突，需大量拦截 | **无**：契约从第一天就是收紧的 |
| 生命周期冲突 | Cordis 支持热插拔/重入；Juscite 是进程级单次启动 | 甲案需抑制 Cordis 的能力，等于「引入后禁用一半」 |
| 可测性 | Cordis Context 隐式作用域使单测需构造 Context 树 | 纯函数式 `apply(ctx)`，ctx 可手搓 stub |
| 供应链预期 | 新增一个第三方运行时依赖，需过 `dependency-audit`（仓内已有 `docs/dependency-audit-0.3.0.md`） | 无新增审计面 |
| 未来互操作 | 若 DSH 公开稳定 Cordis API，甲案更「原生」 | 形状对齐已足够，后续可增量切甲案（shim 是可替换层） |

**建议：乙案（形状模仿），并按下述「可逆性」设计保留切甲案的门**：

1. **契约即 shim 的接口**：`RuntimeModule` 的四个导出名与 Cordis 完全一致（§1.2），因此**将来换甲案时，自有模块零改动**——只替换 `ModuleHost` 的装配实现。
2. **shim 是独立可替换层**：`host/bridge/` 目录内不出现 Cordis 概念（只有映射表），替换成本有界。
3. **现在不引入 Cordis** 的三条硬理由：
   - R1（32 kind 零新增）与 Cordis 的开放事件模型**结构性冲突**——引入后必须拦截，拦截逻辑本身就是维护负担；
   - 生命周期不匹配（Juscite 无热插拔）→ 引入后大半能力闲置；
   - `juscite-runtime` 只有 3 个依赖是**资产**（`better-sqlite3` 已是唯一的原生依赖），不应为「形状」付出运行时代价。
4. **触发切甲案的唯一条件**（写死，避免反复讨论）：DSH 侧公开 `cordis` 的**稳定语义版本 API**（非内部实现），且其事件模型支持「受限订阅」——两条同时成立才重评。

### 7.2 其余 UNKNOWN

| ID | 未知项 | 为什么未知 | 影响 | 澄清方式 |
|---|---|---|---|---|
| **U-C1-01** | Juscite A7 `userInputGate` 是否已有**超时**分支（timed 模式的落点） | 只读了 `user-input-gate.ts` 的结构与注释，未逐行确认 timeout | `tool-ask-user` timed 模式能否 1:1 映射，抑或需给 gate 加超时 | 读 `user-input-gate.ts` 全文 + 跑一次短超时调用 |
| **U-C1-02** | DSH `defineTool.parameters` 的**完整简写语法** | 只从样例看到 5 种写法（`required:true` 内联 / `items` / `enum` / 计算键 / 嵌套 object），未知是否有更多 | `parameters → inputSchema` 翻译器的完备性；漏一种就静默丢约束 | 取 `@deepseek-ai/dsh-tools` 的类型定义或 tool-catalog 文档 |
| **U-C1-03** | `@deepseek-ai/dsh-tool-ask-user` 的**活 Config 投影** | `Config.listConfigs(name=…)` 返回 `entries:[], total:0`（§0.2 E-3）→ 当前 profile 未挂载 | Config 翻译器只能用源码实证，未与活投影对账 | 在挂载该插件的 profile 上重查，或读其 `src/index.ts` 类型 |
| **U-C1-04** | `ctx.effect` 的**精确语义**（作用域边界、嵌套、清理顺序） | 官方文档只给一行（`host-plugin.md:65`），未见实现 | 若甲案被考虑，需此语义；乙案只需「返回 disposer」，不依赖它 | 读 `cordis` 源码 |
| **U-C1-05** | Juscite 是否**将来需要热插拔** | 当前进程级单次启动是既有事实，产品是否需要运行时装卸未定 | 若需要，`ModuleHost` 的 dispose 语义要升级为可重入，契约要预留 `load/unload` | 业主/产品裁定 |
| **U-C1-06** | DSH 侧 MCP bundle 的**具体 manifest 要求** | 本工单未展开 `references/mcp-bundle.md`（另属 C2 范畴） | §4.3 的 R-MCP 路线的 DSH 侧装载细节 | 读 `references/mcp-bundle.md` |
| **U-C1-07** | M06 脱敏出口到 DSH 的**边界**（只读 status vs 全量） | 脱敏引擎是 Python（anonymizer/redaction-ocr），DSH 插件是 JS 包，边车形态未定 | §4.4 的方案选择 | 先定「只出口只读面」的最小方案，再看需求 |

---

## 8. 自检

### 8.1 红线遵守

| 红线 | 遵守 |
|---|---|
| 只读分析、不改代码、不跑构建、不装依赖、不 commit、不 push | ✅ 全程只读；唯一写操作是本文件 |
| 四参照目录只读 | ✅ `juscite-opencode版`/`juscite-opencode-组员跑路前作品`/`juscite-Kun版`/`juscite-kun-组员跑路前作品` 未读改；本工单只读 `dsh-askuser-*.{js,md}`（工作区根，非四参照目录）+ DSH 安装目录文档 |
| 不改 249 项清单与四态事实层 | ✅ 未触碰 `docs/port-plan-modular-20261117.md`；本文件只在 §6.3 引用其模块归属 |
| 产出唯一文件 | ✅ `docs/module-contract-20261117.md` |
| 不确定标 UNKNOWN | ✅ U-C1-01…07 + 主项 §7.1 |

### 8.2 数字自检

| 断言 | 值 | 复核方式 |
|---|---|---|
| `mcp-server.ts` 工具数 | **50**（`TOOLS` L1419–2320） | 逐行数 `^\s+name: '…'` |
| `ALLOWED_TOOL_NAMES` | **54** = 50 + 4 代理元工具 | `tool-allowlist.ts:131-141` + `tool-search.ts:19-24` |
| 既有路由 | 99 | `router.<verb>(` 计数（v2 已复核） |
| 既有事件 kind | 32 | `types.ts:102-136` |
| 既有 capability 键 | 12 | `http-server.ts` info 面 |
| Cordis 四件套 | 4 导出（`Config`/`apply`/`inject`/`name`） | `dsh-askuser-index.js:324` |
| Host 插件导出形态 | 2（函数式 / service class） | `host-plugin.md:60-64` |
| DSH 服务目录 | 实测返回（含 `tools`/`approval`/`attachments`/`userQuestions` 等） | `cordis_inspect_query` 实跑 |
| 服务名映射表 | 12 行 = 4 直接（`tools`/`userQuestions`/`approval`/`attachments`）+ 3 部分（`subagents`/`credentials`/`compaction`）+ 5 不支持 | §3.2 |
| 迁移批次 | 7 个（C1-a…C1-g） | §6.4 |

### 8.3 与 v2 的关系

- **不改** v2 的任何结论；本文件是 v2 §5.1（ModuleHost）在「Cordis 对齐 + 双向 shim」方向上的**细化与扩展**。
- v2 §5.1.2 的 `RuntimeModule` 草案（`id`/`version`/`requires`/`capability`/`tools`/`routes`/`migrations`/`setup`）在本文件被**形状替换**为 Cordis 四件套（`name`/`Config`/`inject`/`apply`），其中 `requires` 语义保留为 `inject` 的拓扑约束、`migrations` 保留为模块数据命名空间内的自管 schema（v2 §5.4 第三层）。
- **待业主确认**：v2 §5.1.2 与本文 §1.2 形状不一致时以本文为准（C1 工单即为此下发）。

---

*报告完。全部证据行号可复现：Cordis/DSH 侧取自 `D:\Codex\1.法律工作区\juscite工作区\dsh-askuser-index.js`、`dsh-askuser-readme.md` 与 DSH 安装目录 `...\skills\dsh-doc\references\host-plugin.md`；Juscite 侧取自 `runtime/src/{tools/mcp-server.ts, server/tool-allowlist.ts, mcp/tool-search.ts, server/router.ts, server/events.ts, server/http-server.ts, contract/types.ts}`。*

---

## 9. CommandKey 幂等重放口径（批5-02 增补，2026-11-21）

> 增补性质：本文件 §1-§8 为 C1 工单原稿（只读分析）；本节为批5-02（issue #9）
> 纪律补强随批增补的**模块写面契约口径**，自本批起新模块写面采纳，存量模块
> 不回改（absorb-harness.md §四 W3 行同款）。

### 9.1 口径来源

legal-harness `src/legal_harness/state/command_tx.py`（A4 原子命令提交）：
每个业务命令把「revision 检查 + 新版本 + 依赖更新 + **CommandKey 幂等回执**
+ change_seq + 审计条目」装进**同一个数据库事务**；`authorize()` 在幂等重放
返回**之前**运行。只抄口径零 import。

### 9.2 三条纪律（新模块写面契约）

1. **重放返回同响应**：同一 CommandKey（调用方域 + scope + request id）重复
   提交同一命令 → 返回首次执行的缓存结果，不重复执行业务写；同键不同命令体
   → 具名拒（`idempotency_conflict`），绝不静默覆盖。
2. **authorize 先于重放**：鉴权/资格校验必须发生在幂等回执查表**之前**——
   被撤权主体不得借旧 request id 读缓存结果（harness execute_command :49 同款
   顺序）。
3. **回执与业务写同事务**：幂等回执与业务行同库事务落盘（回执缺失 = 命令未
   发生；业务回滚 = 回执一并回滚）。跨库形态（如审计链独立 DB）按
   audit-ledger.ts 批5-02 头注的 fail-fast + 对账边界如实声明，不冒充原子。

### 9.3 采纳面

- **本批落地件**：cases-registry manifest 写面（UNIQUE(case_id) 原子替换 =
  幂等重建语义）、documents-shelf delivery-check（同名 target 冲突 409、
  CAS 同址 put 幂等验哈返回）。
- **存量模块**：不回改（M01-M21 既有写面语义各自成立）。
- **后续新模块**：写面设计评审按本节三条对照。

## 10. DSH进度、密钥与HTTP错误合同（#134/#162）

插件继续经现有hub与plugin-api出线。inject声明emit后，ctx.emit(event,fields,threadId?)
只发目录已登记的pipeline_stage进度；接受短名或本插件的<moduleId>.pipeline_stage。
SSE仍用kind=pipeline_stage，eventName携完整命名空间，pluginId由宿主写入，保持现有壳
消费合同。字段不能覆盖事件信封；活调用归属冲突、迟到调用、无归属、不存在的线程、
其他插件命名空间或生命周期事件均拒绝。该兼容投影不允许插件伪造审批或回合终态。

inject声明keychain后，异步get/set/delete复用壳父子IPC密钥桥；实际键落
plugins.<moduleId>.<localKey>，本地键只接受字母数字及点/下划线/短横线，不允许双点。
不提供跨插件或壳自有键访问；桥缺席则拒绝，不落明文备用文件。成功与拒绝均记hub审计；
密钥名、值与可能回显值的下游错误不写审计。

Response声明text/event-stream或application/ndjson、application/x-ndjson时按流投递；
保留回压，客户端断开取消上游读取并记审计，HEAD不消费正文。其他Response沿缓冲合同。
流开始后失败结束连接，不另写JSON伪装成功。

HTTP统一投影位于server/router.ts的projectApiError，由core sendJson与插件错误JSON
同源消费：400含ok:false/error/code/retryable:false/action:check_request；invalid_request
入既有错误闭集，已有具名code保留供壳兼容。500引擎失败对外投影502，error.message含
处理层与脱敏原始原因，内部路径/栈/令牌不回显；404含error.message，未知路由记录
方法与pathname；401保留壳识别的bearer提示并加ok:false/error。409及其conflict双版本
不改作400/502。插件投影保留响应头；顶层code/message保留兼容。

定向探针：probe-134-hub-capabilities.mjs、probe-162-error-contract.mjs。
定向结果不替代整包和界面验收，完整门禁沿当前交付流程。

### 应用页面作用域（#143/#167）

既有 `sidebar.pages` 声明可带 `scope: 'application'` 与八域之一的 `category`。
缺省仍为 session；application 允许页面、sidebar.identity 与 application.toolbar，不改变其他插槽生命周期。
切会话只清 session 项，卸载插件仍清其全部注册。壳抽屉和侧栏通过同一个页面key打开
主区 SlotOutlet，返回按钮回现有工作台；业务数据与表单仍由插件提供。
非法分类回既有知识分组，不创造第九域；没有打开回调的入口保持禁用。
检查为 slot-registry.test.ts 与 probe-167-case-ui.mjs。

#138 新增 sidebar.identity（列表式）供插件投影身份卡。原五族合同保留；新增的第六族只
承接侧栏身份呈现，不是新能力域，也不赋予壳写业务数据的权限。sidebar.pages 可带
settingsTab:true，在现有设置页顶部呈现，抽屉与侧栏不重复列入应用菜单。检查为
probe-138-profile-ui.mjs；账户与安全、其余设置能力按各自工单继续完成。

#134 异步退役：DSH 宿主提供 `await disposeAllAsync()`，逐插件/逐effect逆序等待真实
关闭完成，再回收staging与柜台；清理失败继续收余下资源，最终具名bridge_cleanup_failed。
挂载失败回滚也等待异步effect，并在报告notes保留清理失败。旧disposeAll同步接口保留给
既有同步消费者，不能把其返回当作异步服务已关闭的证明。SIGINT/SIGTERM走等待路径，
清理失败退出1。进程exit最后同步兜底仍不能等待Promise；异常硬终止不宣称优雅退役。

本轮新增 `application.toolbar`（非 keyed 列表，第七族）承接插件的常驻控件，设置、
Workbench 与业务页头使用同一挂点。ownerProps 提供
`onNavigateApplication(pageId,{sourceId?,caseId?}):boolean` 与 `navigationTarget`。
导航仅接受当前已注册的 application 页面，安全/设置标签不作业务跳转；页面选择和
定位编号归现有 chat-store 的纯UI态，业务对象和通知事实仍归各P插件。

workspace隐私客户面复用M21唯一出站开关，文本由独立脱敏器公开DSH面人审签署后领取；
原格式文件复用该产品公开CLI并等待真实人工签署，插件仅管理自有进程与暂存目录。
未签不得领取，视觉烧录不可逆，Office回复文本还原不等于原格式二进制逆变换。
原文与身份映射不得成为工具返回、日志或自动回填模型的内容。

`connection.assertOutbound(domain):void` 是 Juscite 宿主扩展（并非上游 DSH API
声明），使托管子进程和非 fetch socket 在每次出站前直接询问同一个 M21 权威。
缺装配与拒绝均抛错；不返回凭据、不保存第二份开关。知识库 KS 的自有启动垫片
经私有父子 IPC 执行此检查，未修改 vendored 上游算法。壳保持现有 Electron；
唯一 Pi runtime 子进程使用随包官方 Node 26 通道，供脱敏器公开接口与本机 worker
复用，不新增第二运行时或独立产品。

插件 `dependencies` 可声明由宿主已锁 runtime 闭包提供的普通 npm 依赖；staging
通过自有 junction 提供标准裸名解析，不运行 npm、不从插件开发目录搬 node_modules。
依赖缺失、版本不兼容或名称越界均具名拒挂；SDK 的三个既有 shim 仍由原装配提供。
