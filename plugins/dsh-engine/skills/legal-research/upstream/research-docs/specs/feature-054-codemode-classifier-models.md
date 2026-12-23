# Spec-054：模型设置支持决策模型与 CodeMode 按配置开放决策 / 文本模型能力

**日期：** 2026-11-29

**状态：** 已完成决策模型与文本模型（LLM，默认不思考）实现与 WSL 自动化验证；Windows 开发预览验证中

**相关文档：** [单次 AI 处理能力上游议题草稿](../drafts/upstream-issue-single-shot-ai-task.md)（上游 Issue #565）

## 1. 背景与目标

在批量数据整理场景中（例如对几百上千条记录批量打标签、分流、打分或做是非判断），让主对话大模型逐条处理既慢又贵、还会撑满上下文；委派子代理则过重。底层运行时 Pi 1.6.1 已经内置了专门的「决策模型（`classifier`）」目录和 `classify()` 调用能力，但目前在 ResearchCore 里还没有接通：

- **设置层缺失**：ResearchCore 的模型类型只有聊天、语音转写、语音合成、图像生成 4 类，同步内置服务商模型时只同步了聊天模型，决策模型未进入模型目录，也无法在设置里查看与启停。
- **CodeMode 未接通且需受控**：ResearchCore 在 CodeMode 中显式关闭了 Pi 原生 `models` 接口（`models: false`）。若直接打开，会绕过 ResearchCore 自己的模型开关，并顺带放出 Pi 原生生图接口，与 ResearchCore 现有生图工具冲突；且后续还计划在 CodeMode 中统一加入 LLM 文本处理、生图、音频等能力，不能把协议割裂成两套。

本规格确立第一版的四项核心原则：

1. **统一采用 ResearchCore 工具体系（方案 B）**：保持 Pi `models: false` 不变，把决策能力做成仅向 CodeMode 暴露的 ResearchCore 内置工具，底层复用 Pi 的 `runtime.classify()`。这样后续扩展 LLM 单次文本、生图、音频时沿用同一套架构，且不魔改上游 Pi。
2. **不配置不开放（Opt-in）**：CodeMode 的决策模型在「设置 → 运行时 → CodeMode」中配置。默认未配置；**未配置（或已选模型失效）时，不向 CodeMode 开放决策工具**。
3. **模型池与能力开关分层**：「设置 → 模型 → 服务商」负责发现、查看和启停决策模型；「设置 → 运行时 → CodeMode」负责决定是否向 CodeMode 开放决策能力以及绑定哪个已启用的决策模型。
4. **首版先覆盖 Pi 内置服务商**：优先接通 Pi 1.6.1 已内置接好决策接口的 7 家服务商。普通自定义 OpenAI 兼容中转站大多只转发聊天接口，首版暂不为其开放自定义决策协议配置。

## 2. 第一版范围与交互

### 2.1 「设置 → 模型 → 服务商」：新增「决策」模型类型

1. **类型筛选与展示**：
   - 在模型类型筛选栏新增第 5 种类型「决策」（内部值 `classifier`），与「聊天」「语音转写」「语音合成」「图像生成」并列。
   - 模型行沿用现有样式，展示显示名称、模型 ID、类型标签、「管理」按钮和启用开关；支持图片输入的决策模型展示「支持图片输入」标识。
   - 决策模型不展示聊天模型的上下文窗口和最大输出 token 参数。
2. **内置服务商自动同步**：
   - 同步内置服务商模型时，除了聊天模型外，同时把 Pi 中该服务商目录里的 `classifier` 模型同步进 ResearchCore 模型库。
   - 首版覆盖 Pi 1.6.1 已内置支持决策接口的 7 家服务商：

| 内置服务商 | 代表决策模型（以 Pi 内置目录及账号实际返回为准） | 认证与可用性说明 |
| --- | --- | --- |
| OpenRouter | `typesafe/jev-1.13`、`typesafe/jev-1.14`、`~typesafe/jev-latest`、`cloudflare/clef`、`cloudflare/clef-flash`、`cloudflare/clef-omni` | API Key 或 OAuth 均可；部分模型支持图片输入 |
| OpenAI | `gpt-6-luna` | **仅 API Key 可用**；ChatGPT OAuth 登录时标记不可用 |
| GitHub Copilot | `gpt-6-luna-decisions`、`microsoft-decision-1` | 取决于账号订阅与组织策略，同步后按实际目录展示 |
| TypeSafe | `jev-latest` | API Key；支持图片输入 |
| Cloudflare Workers AI | Jev / Clef 系列 | API Key；支持图片输入 |
| Vercel AI Gateway | `typesafe-ai/jev` | API Key；仅文本 |
| OpenCode Zen | `jev-1.13`、`jev-1.13-free` | API Key；仅文本 |

3. **详情弹窗与手动添加**：
   - 模型「管理」详情弹窗展示服务商、模型 ID、类型、支持的输入模态（文本 / 图片）和可用状态，并在类型下方给出简短说明：「用于 CodeMode 分类、打分与是非判断。」
   - 手动添加模型表单仅在所属服务商本身已接入决策接口时才开放「决策」类型选项；对未接入决策接口的自定义中转，不提供「决策」选项，避免配出必定调用失败的条目。

### 2.2 「设置 → 运行时 → CodeMode」：决策模型配置

1. **展示条件**：
   - 仅当 CodeMode 模式为 `开启（on）` 或 `仅 CodeMode（only）` 时，在现有 CodeMode 设置项（模式、并发限制、溢出策略）下方展示「决策模型」配置行。
   - 当 CodeMode 模式设为 `关闭（off）` 时，该配置行随其他 CodeMode 子项一并收起。
2. **选项与默认行为**：
   - 默认值为「未启用（不向 CodeMode 开放）」，支持随时清空回到未启用状态。
   - 下拉候选项只包含「所属服务商已启用、认证有效，且模型本身已启用、可用」的 `classifier` 模型，每项清晰标明服务商名与模型名（支持图片输入的可附简短标注）。
   - 当前版本保持设置行简洁，**不添加**「前往模型设置」的跨页跳转链接。
   - 变更后沿用现有 CodeMode 规则，在**下一轮运行**生效。
3. **配置失效反馈**：
   - 若用户已选中某个决策模型，但之后在模型设置里关闭了该模型、禁用了对应服务商、切换到了不支持的认证方式（如 OpenAI 切为 OAuth）或删除了该服务商：
     - 运行时设置行保留原配置标识但明确标示「当前模型不可用（已停用 CodeMode 决策能力）」，允许用户重新选择或清空。
     - 后端自动将其视作未配置，不再向 CodeMode 开放决策工具。

### 2.3 CodeMode 工具与执行规则

1. **按配置暴露（仅 CodeMode 可调用）**：
   - 保持 `createCodemodeExtension({ models: false })` 不变。
   - 新增 CodeMode 专属内置工具 `lexora_classify`（`exposure: 'codemode'`），不进入主对话常规直出工具栏，只在 CodeMode 脚本中通过 `tools.lexora_classify(...)` 调用。
   - 当且仅当同时满足以下条件时，通过 `ToolDisclosure` 的 `available()` 向当前会话的 CodeMode 开放：
     - CodeMode 未关闭；
     - 运行时已配置 `codemodeClassifierModel`；
     - 所配置的决策模型在当前模型目录中处于**服务商已启用 + 模型已启用 + 可用**状态。
   - 任一条件不满足时，工具不注册到可发现/可调用目录中，不占用主对话与脚本说明上下文，脚本也无法调用。
2. **输入与输出契约**：
   - 入参对齐 Pi `ClassifierContext`：
     - `state`：对象，待判断的结构化数据；
     - `questions`：问题字典，支持 `choice`（单选分类）、`score`（有序打分）、`bool`（是非判断）三种题型；
     - `images`（可选）：图片输入块或经现有文件读取工具取得的图片块，仅当目标决策模型支持图片输入时允许传入；
     - `model`（可选）：`{ providerId, modelId }`。省略时默认使用运行时配置的决策模型；显式指定时，后端必须校验该模型属于当前**已启用且可用**的 `classifier` 模型，不允许脚本绕过开关调用已禁用模型。
   - 出参返回结构化对象：`{ provider, model, answers, usage?, responseId?, stopReason, errorMessage? }`。单次调用失败不抛致命异常中断整批脚本，而是返回 `stopReason: 'error'` 与 `errorMessage`，便于脚本在批量处理时自行汇总或重试。
3. **并发、取消与用量统计**：
   - 单次运行内限制同时在途的 `lexora_classify` 请求数（默认上限 4，与 Pi 原生行为一致），超出部分排队等待，支持脚本直接用 `Promise.all` / `Promise.allSettled` 批量发起。
   - 全程传递 `AbortSignal`，脚本停止、超时或用户中止任务时及时取消在途与排队中的请求。
   - 每次调用复用 ResearchCore 现有 `UsageService` 记录用量（`purpose: 'tool'`），计入会话统计。

### 2.4 CodeMode 单次文本模型（LLM，默认不思考）

在「设置 → 运行时 → CodeMode」的「决策模型」下方新增「文本模型（LLM）」配置项，沿用完全一致的「不配置不开放」原则：

1. **运行时配置**：
   - 新增 `RuntimePreferences.codemodeTextModel`（TOML 字段 `runtime.codemode_text_model`，默认 `null`，支持清空，旧配置缺失自动回退 `null`）。
   - 仅在 CodeMode 非 `关闭` 时展示；下拉仅列出所属服务商已启用且认证可用（`status === 'available'`）的已启用可用聊天模型（`type === 'chat'`）。
   - 不提供思考档位配置（默认关闭思考 / 不传 `reasoning`），不添加跨页跳转链接；已选模型失效或目录加载异常时的降级提示与「决策模型」一致。
2. **CodeMode 工具 `lexora_generate_text`**：
   - `exposure: 'codemode'`，仅当 CodeMode 未关闭且所选聊天模型处于已启用可用状态时向 CodeMode 开放。
   - 入参支持 `{ prompt, system?, maxTokens?, model? }`，返回结构化 `{ provider, model, text, usage?, stopReason, errorMessage? }`。
   - 底层复用 `runtime.completeSimple`（`cacheRetention: 'none'`，不传 `reasoning` 参数即默认不思考），与 `lexora_classify` 共享单会话模型请求并发池（`RuntimePreferences.codemodeModelConcurrency` / `runtime.codemode_model_concurrency`，默认 `4`，范围 `1–16`；当配置了任一 CodeMode 模型时在运行时设置页显示）、支持拿槽后二次校验开关、`AbortSignal` 取消与 `UsageService`（`purpose: 'tool'`）记账。

## 3. 复用现有能力与涉及文件

| 现有文件或模块 | 在本功能中的用途 |
| --- | --- |
| [`apps/buddy/shared/providers/providerModelType.ts`](../../apps/buddy/shared/providers/providerModelType.ts) | 模型类型枚举与判断函数，新增 `'classifier'` 类型 |
| [`apps/buddy/shared/providers/providerApi.ts`](../../apps/buddy/shared/providers/providerApi.ts) | 模型与自定义服务商 schema 校验，保证非聊天模型不要求聊天 token 参数 |
| [`apps/buddy/shared/runtime/runtimePreferences.ts`](../../apps/buddy/shared/runtime/runtimePreferences.ts) | 运行时配置 schema 与默认值，新增 `codemodeClassifierModel` |
| [`apps/buddy/service/src/providers/ProviderService.ts`](../../apps/buddy/service/src/providers/ProviderService.ts) | 内置服务商同步 `#reconcileBuiltinModels`、认证可用性判断 `supportsOperation` |
| [`apps/buddy/service/src/providers/ProviderModelCatalog.ts`](../../apps/buddy/service/src/providers/ProviderModelCatalog.ts) | 同步与持久化内置 `classifier` 模型、提供已启用可用决策模型查询 |
| [`apps/buddy/service/src/providers/createBuiltinProviderInstance.ts`](../../apps/buddy/service/src/providers/createBuiltinProviderInstance.ts) | 已桥接 `getAllModels` 与 `classify()`，复用其原生分类执行链路 |
| [`apps/buddy/service/src/providers/extensionModelCapabilities.ts`](../../apps/buddy/service/src/providers/extensionModelCapabilities.ts) | 参考现有单次模型调用的 `UsageService` 记账与 `AbortSignal` 处理方式 |
| [`apps/buddy/service/src/agent/extensions/codemodeExtension.ts`](../../apps/buddy/service/src/agent/extensions/codemodeExtension.ts) | 保持 `models: false`，不改动 Pi 原生 `codemode` 行为 |
| [`apps/buddy/service/src/agent/extensions/createBuddySessionExtensions.ts`](../../apps/buddy/service/src/agent/extensions/createBuddySessionExtensions.ts) | 注册新的 CodeMode 决策能力扩展，接入当前运行时配置与模型目录 |
| [`apps/buddy/service/src/agent/extensions/discovery/ToolDisclosure.ts`](../../apps/buddy/service/src/agent/extensions/discovery/ToolDisclosure.ts) | 复用 `exposure: 'codemode'` 与 `available()` 动态控制工具是否开放 |
| [`apps/buddy/src/modules/models/widgets/providers/DesktopProviderDetail.vue`](../../apps/buddy/src/modules/models/widgets/providers/DesktopProviderDetail.vue) | 模型列表类型筛选新增「决策」 |
| [`apps/buddy/src/modules/models/widgets/providers/DesktopManualModelForm.vue`](../../apps/buddy/src/modules/models/widgets/providers/DesktopManualModelForm.vue) | 仅对支持决策接口的服务商开放手动添加「决策」类型 |
| [`apps/buddy/src/modules/models/widgets/providers/DesktopModelDetailDialog.vue`](../../apps/buddy/src/modules/models/widgets/providers/DesktopModelDetailDialog.vue) | 展示决策模型说明、输入模态与可用状态 |
| [`apps/buddy/src/modules/settings/pages/DesktopRuntimeSettingsView.vue`](../../apps/buddy/src/modules/settings/pages/DesktopRuntimeSettingsView.vue) | 向运行时设置组件传入 `providerSettings` 以读取已启用决策模型列表 |
| [`apps/buddy/src/modules/settings/widgets/runtime/DesktopCodemodeSettings.vue`](../../apps/buddy/src/modules/settings/widgets/runtime/DesktopCodemodeSettings.vue) | 在 CodeMode 开启时渲染「决策模型」选择与失效状态提示 |

## 4. 新增实现、数据结构与异常处理

### 4.1 配置与存储结构

- **运行时配置**（`RuntimePreferences`）：
  ```ts
  codemodeClassifierModel: z.object({
    providerId: z.string().min(1),
    modelId: z.string().min(1),
  }).strict().nullable()
  ```
  - 共享 `runtimePreferencesSchema` 不加 `.default(null)`（避免 `runtimePreferencesSchema.partial()` 在无关局部更新时把已保存的配置冲成 `null`）；`DEFAULT_RUNTIME_PREFERENCES` 设为 `null`，且 `LexoraConfigStore` 在读取缺少 `codemode_classifier_model` 的旧配置文件时默认回退为 `null`。
- **模型目录状态**（`provider_model_states`）：
  - `model_type` / `type_override` 需支持 `'classifier'`。
  - **数据库升级策略（已确认）**：[`v38ImageModels.ts`](../../apps/buddy/service/src/storage/migrations/v38ImageModels.ts) 为 `provider_model_states` 建了 SQLite `CHECK` 约束，当前只允许 `('chat', 'transcription', 'speech', 'image-generation')`；上游 `upstream/master` 已占用 `v43Persistence.ts`。为彻底避免与上游迁移撞号，采用与 [`providerAuthenticationSchema.ts`](../../apps/buddy/service/src/storage/migrations/providerAuthenticationSchema.ts) 相同的**独立幂等后置升级**（`completeClassifierModelTypeSchema`）：不递增 `BUDDY_SCHEMA_VERSION`（保持 `42`），打开数据库时若检测到 `provider_model_states` 表定义尚未允许 `'classifier'`，则在事务内重建表并完整保留所有列（含 `v39` 的 `resolution_json`）、索引及触发器。

### 4.2 权限、可用性与边界处理

- **严格遵守启用开关**：无论模型是默认配置还是脚本显式传入，执行前必须实时校验所属服务商已启用、模型已启用且 `available === true`。用户在设置里关闭开关后，下一轮及执行期校验均不允许再调用。
- **OpenAI OAuth 限制**：当 `openai` 使用 OAuth（ChatGPT 登录）时，Pi 侧不支持 Decisions API，`supportsOperation(providerId, 'classifier')` 应返回 `false`，使 `gpt-6-luna` 显示不可用，并自动阻断 CodeMode 调用。
- **图片输入校验**：目标决策模型的 `input` 不包含 `'image'` 而调用方传入了 `images` 时，直接返回明确的校验错误，不发无效远程请求。
- **服务未就绪降级**：「运行时」设置页本身 `requiresRuntime: false`。当本地服务尚未就绪时，仅禁用「决策模型」下拉选择并提示等待服务就绪，不影响其他运行时设置项正常修改。

## 5. 后续扩展预留（本版不实现）

按本规格确立的「方案 B（CodeMode 专属 ResearchCore 工具）+ 运行时按配置开放」骨架，后续可在同一位置平滑扩展，不返工：

- **生图与音频**：在「运行时 → CodeMode」按相同「未启用 / 绑定或沿用现有图像与语音设置」的方式控制开放策略，避免与现有「图像」「语音」设置重复配置。
- **文本模型思考档位（按需）**：若后续批处理场景需要启用推理，可在 `codemodeTextModel` 旁平滑扩展可选思考档位。
- （已支持）内置 `TypeSafe` 服务商预设与自定义 **`TypeSafe System One`（`typesafe-system-one`）** 中转站均已开放，支持同步 `/v1/models` 并注册为决策模型。

## 6. 验收条件

- [ ] **模型设置可见可管**：登录或配置支持决策模型的内置服务商（如 OpenRouter / OpenAI API Key）并同步后，在「设置 → 模型 → 该服务商」的「决策」筛选下能看到对应决策模型，可查看详情（含是否支持图片输入）并独立开关启停；OpenAI 使用 OAuth 登录时决策模型显示不可用。
- [ ] **运行时配置联动**：在「设置 → 运行时 → CodeMode」中，CodeMode 为 `关闭` 时不显示「决策模型」；切换为 `开启` 或 `仅 CodeMode` 后显示，默认为「未启用」，下拉仅列出已启用且可用的决策模型，且可随时清空。
- [ ] **不配置不开放**：当「决策模型」为「未启用」时，即使服务商里已启用了决策模型，CodeMode 的工具目录与提示中也不出现 `lexora_classify`，脚本无法调用。
- [ ] **开了能用、关了就停**：配置有效决策模型后，下一轮 CodeMode 脚本可调用 `tools.lexora_classify(...)` 并返回结构化 `answers`；之后在「模型」设置里关闭该决策模型（或在「运行时」清空配置），下一轮工具自动隐藏且调用被拒绝，运行时设置页对失效配置有清晰提示。
- [ ] **并发、取消与记账**：单次脚本并发调用多条 `lexora_classify` 时受并发上限保护不报错，中止任务能取消在途请求，调用产生的 token/费用记入会话用量。
- [ ] **不引入原生副作用**：Pi 原生 `models` 保持关闭，CodeMode 中不会出现未受控的 `models.generateImages()` 或绕过开关的 `models.classify()`。
- [ ] **测试验证**：在 WSL 中补充并跑通相关单元测试（模型类型与同步、运行时配置读写、工具披露开关与执行校验、前端设置组件）；Windows 开发预览与真实服务商联调在 Windows 本机验证并记录结果。

## 7. 已确认决定记录

- **数据库迁移策略**：已确认采用**做法 A**（独立幂等升级 `completeClassifierModelTypeSchema`，不占用上游 `v43+` 版本号），因为 `upstream/master` 已使用 `v43Persistence.ts`。
