# 架构概览

**最后更新：** 2026-10-09

**适用范围：** `apps/buddy/`（基于 Lexora 二次开发的 ResearchCore 桌面应用）

**查看图形：** 本文的 Mermaid 代码块在 Codex / Cursor 对话里可直接渲染；用 VS Code 打开本文件后按 `Ctrl+Shift+V` 预览也可以看图。

---

## 1. 一句话

ResearchCore 桌面应用是**纯本地桌面软件，没有远程服务器**。它由三个进程组成，全部跑在用户自己的电脑上；数据存在两个地方 —— 一个配置文件和一个 SQLite 数据库。

本地存储、桌面工作台和本机工具不依赖产品远程服务器；模型服务、联网查询和远端 MCP 等外部能力仍需连接用户选择的服务。

## 2. 三个进程

```mermaid
graph TD
    A["① 界面层（渲染进程）<br/>apps/buddy/src/<br/>Vue 界面：窗口、任务页、设置页"]
    B["② 主进程<br/>apps/buddy/electron/main/<br/>桌面程序总控：窗口、托盘、配置文件"]
    C["③ 本地服务<br/>apps/buddy/service/<br/>对话、模型调用、审批、命令执行"]
    D[("buddy.sqlite3<br/>本机 SQLite 数据库")]
    E["~/.research_core/buddy/<br/>会话文件、附件、事件日志"]
    F["~/.research_core/config.toml<br/>用户偏好设置"]
    S["apps/buddy/shared/<br/>三边共享的类型与常量"]

    A -->|"Electron IPC<br/>ipcRenderer.invoke"| B
    B -->|"utilityProcess.fork<br/>进程名 Buddy Local Service"| C
    B <-->|"消息式 RPC<br/>utilityProcess.postMessage"| C
    C --> D
    C --> E
    B --> F
    S -.-> A
    S -.-> B
    S -.-> C
```

| 层 | 目录 | 干什么 | 关键入口 |
|---|---|---|---|
| ① 界面层 | `apps/buddy/src/` | 画界面。用户点下拉框、点开关，都是这一层在响应 | `src/main.ts`、`src/modules/` |
| ② 主进程 | `apps/buddy/electron/main/` | 桌面程序的"总控"。管窗口、托盘、开机启动，读写 `config.toml`，并监管本地服务的启动与重启 | `electron/main/app/DesktopApplication.ts`、`electron/main/runtime/BuddyServiceSupervisor.ts` |
| ③ 本地服务 | `apps/buddy/service/` | 干重活。存对话、调模型、跑命令、审批操作，读写 `buddy.sqlite3` | `service/src/index.ts`、`service/src/BuddyService.ts` |

**为什么界面层不直接读写数据库：** 界面层只能通过"预加载脚本"（`apps/buddy/electron/preload/`）暴露出来的受限接口发请求，由主进程转给本地服务。这样界面层拿不到文件系统和数据库的任意访问权。

## 3. 数据存在哪里（最关键的一节）

| 位置 | 存什么 | 归谁管 | 代码入口 |
|---|---|---|---|
| `~/.research_core/config.toml` | 用户偏好：语言、主题、窗口行为、聊天偏好、快捷键 | 主进程 | `electron/main/config/LexoraConfigStore.ts` |
| `~/.research_core/buddy/buddy.sqlite3` | 对话、草稿、任务、运行记录、用量 | 本地服务 | `service/src/storage/database.ts` |
| `~/.research_core/buddy/conversations/`、`spaces/`、`drafts/` | 会话文件、附件、事件日志（`.jsonl`） | 本地服务 | `service/src/storage/BuddyDataPaths.ts` |

数据根目录由 `electron/main/paths.ts` 决定：正式版是 `~/.research_core`，开发版是 `~/.research_core-dev`。通过 `RESEARCH_CORE_HOME` 指定自定义目录，通过 `RESEARCH_CORE_BUDDY_PROFILE` 指定档位；不自动导入 Lexora 数据。独立应用隔离详见 [Spec-024](../archive/specs/feature-024-research_core-independent-application.md)。

### 3.1 数据库迁移与回滚

当前 ResearchCore schema 为 v25：保留已发布的 v23 运行事件检查点迁移，v24 增加 Azure Provider 来源转换及消息索引，v25 增加 MCP 工具命名空间和暴露策略。上游的 v23 是另一种迁移，不能按相同版本号覆盖本地历史。

迁移入口为 `service/src/storage/database.ts` 和 `schema.ts`，已用临时旧库验证已有检查点、消息 rowid、MCP 配置与凭据引用的保留和重复打开。首次用新程序访问正式数据前应备份；旧程序不能直接打开升级后的数据库，回滚需恢复升级前备份。`stable` 开发档位也会执行迁移，并非只读预览。详见 [集成记录](../archive/upstream/upstream-remaining-integration.md)。

### 为什么这件事很重要

**一个"设置"经常横跨两边。** 举例：开关本身是"偏好"（存在 `config.toml`），但它要影响的对象 —— 每个任务的权限模式 —— 是 `buddy.sqlite3` 里的一条条草稿记录。

而且这两个文件归**两个不同的进程**管。所以一个设置值要"过几道门"才能生效：

1. 界面层把新值通过 IPC 发给主进程；
2. 主进程校验后写进 `config.toml`；
3. 如果这个设置还要影响任务状态，值必须再往下传到本地服务，由本地服务写进数据库。

漏掉第 3 步，就会出现"设置改了但完全没生效，而且不报错"。具体案例见 `docs/specs/feature-005-default-permission-mode.md`。

## 4. 核心业务流程

### 4.1 发送一条消息

```mermaid
sequenceDiagram
    participant UI as ① 界面层
    participant Main as ② 主进程
    participant Svc as ③ 本地服务
    participant DB as buddy.sqlite3
    participant API as 模型服务商

    UI->>Main: ipcRenderer.invoke（Electron IPC）
    Main->>Svc: RPC 请求（utilityProcess.postMessage）
    Svc->>DB: 读取草稿的权限设置与模型选择
    Svc->>Svc: 提交草稿，创建会话与回合
    Svc->>API: 发起模型请求
    API-->>Svc: 流式返回
    Svc->>DB: 写入运行记录与事件
    Svc-->>Main: 推送运行事件
    Main-->>UI: 转发事件（通道 lexora:buddy:runs:event）
    UI->>UI: 渲染消息、审批卡片、变更集
```

界面层收到的是"推送"而不是"轮询"：主进程用 `send()` 把运行事件发给窗口（`electron/main/local-chat/notifications.ts`），预加载脚本把它包装成订阅接口（`electron/preload/local-chat/conversation.ts`）。历史事件另有一条拉取通道 `runs.listEvents`。

### 4.2 修改一个设置

```mermaid
sequenceDiagram
    participant UI as ① 界面层
    participant Main as ② 主进程
    participant Toml as ~/.research_core/config.toml
    participant Svc as ③ 本地服务
    participant DB as buddy.sqlite3

    UI->>Main: settings.update(patch)
    Main->>Main: 校验（lexoraConfigPatchSchema）
    Main->>Toml: 合并后写回（mergeConfig / encodeConfig）
    Main-->>UI: 返回完整新配置

    Note over UI,DB: 如果这个设置还要影响任务状态，需要第二步

    UI->>Main: 任务相关请求（携带新值）
    Main->>Svc: RPC 请求
    Svc->>DB: 写入该任务的记录
```

### 4.3 工作台文字选区引用（第一批）

文件编辑器、只读源码和 Markdown 预览分别采集选区，统一交给工作台引用服务；不是把文件伪装成一条聊天消息，也不是广播给所有对话。

```mermaid
flowchart LR
    Source["文件 / Markdown 选区<br/>冻结文字与来源"]
    Workbench["工作台引用服务<br/>捕获来源与草稿身份"]
    Menu["组件右键菜单<br/>明确一个目标"]
    Draft["目标草稿<br/>追加引用，保留最新正文"]
    Send["现有发送与历史通路<br/>保存并展示快照"]
    Source --> Workbench --> Menu
    Menu -->|"重新校验来源和目标"| Draft
    Draft -->|"用户自行发送"| Send
```

| 文件或标识 | 中文含义 | 职责 |
|---|---|---|
| `src/shared/ui/selection/workbenchSelectionReferences.ts` | 工作台公共引用服务 | 捕获来源与目标、去重、写入前重验、追加最新草稿 |
| `src/app/workbench/createDesktopSelectionReferences.ts` | 桌面目标适配器 | 根据真实分屏、资源标签页关联和可写状态确定候选，不用最近焦点猜目标 |
| `resourceQuotes` | 用户内容里的资源引用字段 | 保存冻结片段、文件来源与可用位置；与原聊天引用 `quotes` 并存 |
| `src/shared/ui/selection/ResourceSelectionQuoteMenu.vue` | 资源选区组件菜单 | 使用现有 NDropdown（下拉菜单组件）承载适用的编辑操作和引用目标，限制主菜单与子菜单宽度 |
| `lexora:selection-reference:edit` | 受限选区编辑通道 | 仅允许可信主渲染器主框架调用固定编辑命令，不接受任意脚本或角色 |

引用写入只改变指定草稿的引用区域，不自动发送、不新建任务、不切换分屏或抢输入框焦点。菜单编辑操作先恢复来源选区；Monaco（源码编辑器）的撤销、重做和全选在原编辑器执行，复制等操作沿用宿主编辑命令。

目标身份包含草稿、编辑器、对话目标和导航世代；切走后返回同一草稿也不能接受旧操作。模型接收的是标为不可信上下文的冻结片段，不重新读取原文件，也不增加文件访问授权。

当前只完成文件/Markdown 第一批接入。浏览器按钮式元素拾取、网页桥接和隔离插件接口仍待实现；完整设计及验证边界见 [Spec-013：工作台选区引用与多分屏目标](../archive/specs/feature-013-workbench-selection-reference.md)。

### 4.4 即时切换与停止队列

`ActiveTaskProjection.taskId` 从活动资源立即派生归属，任务数据由 `TaskWorkspacePool` 异步初始化；`peek()` 只返回就绪任务，`DesktopTaskLoading.vue` 承载加载、失败与重试，过期结果不能覆盖新任务。

点击停止先冻结当前展示，真实取消仍经 `ChatQueueService.cancelRun()` 等待中断和清理。取消待处理期间，派发、steer 和 follow-up 均受保护，新旧队列都暂停；取消完成后不自动继续，需明确队列操作。前端独立保存待处理取消，不能因 activeRun 已隐藏就误认为后台空闲。

### 4.5 显式会话引用

`sessionReferences` 保存 ID/title，`session_ref` 节点保存行内位置；冻结选区 `resourceQuotes` 与这些结构并存。`SessionReferenceService` 通过 `lexora_session_search` / `lexora_session_read` 按需搜索、分页读取消息及附件/交付物；早期的 `lexora_session_ask` 已移除。

引用只限定当前会话中用户显式附加过的历史会话（后续消息沿用，仅限活动分支）以及这些会话里用户同样附加过的会话（引用链，最多 3 层 / 24 个会话，`sessionReferenceChain.ts`），不授予任意文件权限，也不开放未引用的会话。附件读取仍经正常权限分类和执行前来源校验；历史内容是不可信数据，删除/变更/取消会阻断或撤销对应读取。renderer 和模型不直接访问数据库。

### 4.6 Codemode、MCP 与资源空间联动

Pi 1.1.0 承载 Agent loop；应用注入 Codemode 内部扩展，使模型可组合调用已授权工具。并发、计算预算、嵌套审批和清理仍在本地运行时约束内，不绕过授权。

MCP 连接器维护连接、凭据、工具目录与命名空间，支持 deferred/direct/codemode/hidden 暴露策略；隐藏和发现策略不是新的访问授权。会话入口和设置共享 MCP 管理 UI。

资源面板支持 task/space/independent 三种模式；`useTaskResourceSpaces` 提供成员映射，标签所有权仍属于原任务/草稿。空间模式共享标签、选择和开合，原任务布局记忆及 Office/选区引用逻辑保留。临时拖放/页面显示与保存的布局偏好分离。

## 5. 目录职责

| 目录 | 职责 |
|---|---|
| `apps/buddy/src/` | 界面层。Vue 组件、路由、设置页、任务页 |
| `apps/buddy/src/modules/` | 界面层的功能模块：`tasks/`（对话与任务）、`settings/`（设置页）、`prompt-input/`（输入框）、`automations/`（定时任务）等 |
| `apps/buddy/electron/main/` | 主进程。窗口、托盘、IPC 注册、配置文件读写、本地服务监管 |
| `apps/buddy/electron/preload/` | 预加载脚本。把受限的接口暴露给界面层 |
| `apps/buddy/electron/shared/` | 主进程与界面层共享的 IPC 契约：通道名、类型、校验规则 |
| `apps/buddy/service/` | 本地服务。对话、模型、审批、命令、存储、技能、插件 |
| `apps/buddy/shared/` | 三个进程共享的纯类型与常量（不含副作用代码） |
| `apps/buddy/platform/` | 平台适配层。把各操作系统的差异封装起来 |
| `apps/buddy/native/` | 原生代码（Rust）。桌宠等需要原生进程的能力 |
| `packages/` | 仓库内共享包 |

### 5.1 工作台插件与 Agent 内部扩展

用户界面统一使用“插件”：它是可安装、启用、禁用、更新和卸载的功能包。内部代码使用 `Extension`（工作台扩展）作为这套机制的技术名称，不代表另一类可安装产品。`apps/buddy/platform/extensions/ExtensionService.ts`（插件运行管理服务）管理其生命周期，`apps/buddy/electron/main/extensions/SandboxedExtensionHost.ts`（隔离插件宿主）负责隔离执行。

插件可以提供插件视图、命令、AI 工具和任务动作等。资源面板只是插件视图的一种展示容器，插件本身不属于资源面板；关闭标签页不等于禁用整个插件。

ResearchCore 当前市场使用随应用提供的本地目录，不连接上游市场。`packaging/buddy/release/prepare-bundled-extensions.mjs`（预装资源生成脚本）将 `plugins/office/`（Office 插件源码目录）打包，发行资源包含目录文件与插件包；`BundledExtensionCatalog`（本地目录与包校验服务）负责读取、校验和首次预装。Office 是真实的已安装插件，保留正常隔离与文件授权。`preinstalled.json`（已处理的预装插件登记）使禁用、卸载、既有版本及配置跨启动保持原样；卸载后可从市场正常确认并离线重装。2026-10-07，用户确认本轮预装展示及官方署名需求验收通过；发行级验证边界见 [Spec-024 第 14–15 节](../archive/specs/feature-024-research_core-independent-application.md)。

`apps/buddy/service/src/agent/extensions/BuddyInProcessExtension.ts`（Agent 进程内扩展类型）则用于应用向底层 AI 运行时注入工具、策略和事件处理逻辑。`apps/buddy/service/src/agent/resources/createBuddyResourceLoader.ts`（Agent 资源加载器）关闭自动发现外部扩展，使用应用注入的内部扩展。用户安装的插件通过宿主受限接口贡献 AI 能力，不直接成为进程内扩展。

术语规则与验收范围见 [Spec-012：插件术语统一](../archive/specs/feature-012-plugin-terminology.md)。现有协议、清单文件名和安装包后缀保持不变。

## 6. 外部依赖

| 依赖 | 用途 | 接入层 |
|---|---|---|
| 模型服务商 API | 对话推理 | 本地服务 `service/src/providers/` |
| `@earendil-works/pi-ai` / `pi-coding-agent` 1.1.0 | 模型适配与 Agent 运行时 | 本地服务 `service/src/agent/`、`service/src/providers/` |
| `@earendil-works/pi-codemode` 1.1.0 | 受约束的工具组合执行 | 本地服务 `service/src/agent/extensions/codemodeExtension.ts` |
| MCP 连接器 | 外部工具接入、命名空间与暴露策略 | 本地服务 `service/src/connectors/` |
| 本机 SQLite（Node 内置 `node:sqlite`） | 数据持久化 | 本地服务 `service/src/storage/` |

## 7. 不变量（当前代码中已固化的约束）

以下约束来自代码本身，改动时必须保持：

- **权限不能向上越级。** 子运行、子会话的权限不得超过所属会话的权限上限，由 `isExecutionProfileWithin()` 限制。见 `service/src/storage/turnRequestRepository.ts`、`service/src/chat/ChatTurnService.ts`、`service/src/agent/sessions/BuddySessionFactory.ts`。
- **桌面窗口 IPC 校验发送方窗口和主框架。** `electron/main/ipc.ts` 使用 `assertTrustedSender()` 或 `requireTrustedWindow()` 校验；选区编辑入口另通过固定命令枚举与严格结构校验，不接受任意脚本或角色。
- **新任务的出厂默认权限是"智能审批"。** 由 `BUDDY_DEFAULT_APPROVAL_POLICY = 'policy'` 和 `BUDDY_DEFAULT_EXECUTION_PROFILE = 'workspace_write'` 决定，经 `resolveBuddyPermissionMode()` 解析为 `policy_approval`。见 `apps/buddy/shared/permissions/permissionMode.ts`。
- **配置文件以私有权限创建并原子替换。** `LexoraConfigStore.ts` 使用 `0o600` 创建配置；POSIX mode 位断言仅适用于相应平台，不能把 Windows 的 `stat.mode` 当成 ACL 或据此证明访问隔离。

> 说明：本仓库当前**没有** `docs/adr/` 目录，因此以上不变量直接引用代码位置，而不是引用 ADR 编号。

## 8. 相关文档

| 类型 | 路径 | 说明 |
|---|---|---|
| 功能规格 | `docs/specs/` | 个人功能规格、方案与决定记录 |
| 架构概览 | `docs/architecture/overview.md` | 本文件 |
| 首轮上游集成 | `docs/archive/upstream/upstream-round-1-integration.md` | 切换、停止、工具历史与资源面板交互 |
| 后续上游集成 | `docs/archive/upstream/upstream-remaining-integration.md` | 空间/会话引用/Pi/MCP、迁移与验证边界 |
