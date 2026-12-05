# Runtime 运行契约

本文面向维护桌面接线、运行时和插件的开发者，说明当前进程、HTTP、事件、回合与数据边界。产品使用入口见[用户指南](user-guide.md)，整体结构见[架构](architecture.md)。

当前运行契约以代码和探针为依据。历史考古说明用于解释兼容字段，不能覆盖当前实现。产品版本、运行时包版本和执行器版本分别读取[栈锁](../tools/stack-lock.json)、[运行时清单](../runtime/package.json)与[壳清单](../shell-source/package.json)。

## 1. 启动与就绪

桌面由 Electron 主进程监督独立的私有 Node 运行时。执行器来自随包 `resources/node-runtime/node.exe`；入口依次为 `juscite/boot/serve-entry.js`、`juscite/dist/cli/serve-entry.js`、`juscite/dist/cli/serve.js`。boot 为原始 tsc 可达模块的 ESM 构建件，外部依赖与原 dist 保留。

一次启动的共同 deadline 为10秒。只有具名端口占用错误才在同一 deadline 内回退一次到自动分配端口；不会给每条路径重新分配10秒。单次 health 请求预算2秒。桌面在确认 health 后发送 `juscite-runtime-started`，插件随后挂载；窗口可交互、R就绪、插件目录就绪和模型可用是不同状态。

| 观察 | 合同 |
|---|---|
| stdout | 单行 `JUSCITE_READY ` 前缀加 JSON，供监督器确认本次子进程 |
| HTTP health | Host 检查通过后，`GET /health` 提供免认证的存活响应 |
| 插件目录 | `GET /v1/dsh/client-bundles` 区分挂载中与 final；final 不代表客户端零失败 |
| 渲染采纳 | 客户端安装完成后分别记录 applied / failed，不能拿空的首个目录当完成 |
| 模型 | 未配置或服务不可用给具名错误，显式测试替身不作生产回退 |

桌面以明确的数据根、进程句柄和启动参数监督运行时。独立 CLI 的参数以 [serve-entry.ts](../runtime/src/cli/serve-entry.ts) 为准；不要通过裸运行桌面 EXE 的版本开关探测环境。

依据：[运行时监督](../shell-source/src/main/runtime-client.ts)、[桌面装配](../shell-source/src/main/index.ts)、[CLI](../runtime/src/cli/serve-entry.ts)、[boot 生成与只读校验](../packaging/scripts/bundle-runtime-cli.mjs)。

## 2. HTTP 与访问保护

HTTP 是桌面到运行时、运行时到插件的公共边界。处理顺序为 Host 约束、health 特例、业务访问 owner 授权，再分派 SSE 或普通请求。

独立 CLI 默认生成临时 Bearer；显式 insecure 模式是单独条件。桌面当前显式使用 `--insecure` 的传输方式，案件等业务保护由 P 访问 owner、登录 cookie 和操作级验证承接。因此“桌面所有请求都要求 Bearer”不是当前合同。访问保护是否启用、是否登录以及 step-up 是否有效，须分别判断。

常用平台入口如下；完整路由必须查询实际注册面。

| 入口 | 用途 |
|---|---|
| `GET /health` | 就绪/存活 |
| `GET /v1/runtime/info` | 运行时身份与配置摘要 |
| `GET,POST /v1/threads` | 会话列表与创建 |
| `GET,PATCH /v1/threads/{id}` | 会话读取与更新 |
| `POST /v1/threads/{id}/turns` | 提交回合 |
| `GET /v1/threads/{id}/events` | SSE 与重放 |
| `POST /v1/threads/{id}/turns/{turn}/interrupt` | 中断所属回合 |
| `POST /v1/threads/{id}/turns/{turn}/steer` | 运行中转向 |
| `GET /v1/runtime/tool-catalog` | 当前工具目录 |
| `GET /v1/dsh/client-bundles` | 插件客户端目录与阶段 |

R 路由由 core 和存续模块按序注册；P 通过唯一 plugin-api 接口按声明的方法和路径分派。G2 未声明的方法返回405，无匹配路由返回404。客户新业务进入现有 P 插件，R 维护装配、会话平台、认证与公共管道。

请求级错误、引擎级错误与未知路径的合同由 [HTTP 实现](../runtime/src/server/http-server.ts) 和[错误探针](../probes/probe-162-error-contract.mjs)共同约束。拒绝请求不得悄写业务数据。

依据：[路由器](../runtime/src/server/router.ts)、[HTTP 入口](../runtime/src/server/http-server.ts)、[P 注册表](../runtime/src/host/dsh/counter.ts)、[宿主](../runtime/src/host/dsh/host.ts)。

## 3. SSE 与重放

SSE 帧包含 id、event、data。事件使用线程内单调 seq；`since_seq` 优先于 `Last-Event-ID`。服务先重放存储事件，再接 live 流，并按 seq 去重；连接关闭时退订。heartbeat 周期15秒。

主要事件族包括回合起止、中断、item 生命周期、文本/推理增量、工具起止、审批、用户补充输入、usage、压缩和错误。具体 payload 由 [事件类型](../runtime/src/server/events.ts)与产生事件的 owner 共同维护。

`assistant_text_delta` 表示新增片段，不能把已收到的全文重复拼接。终态、usage 和流关闭须分别处理；收到文本不等于回合完成。模型输出也不等于已取得工具执行授权。

## 4. 回合、并发与取消

生产模型委托为 Pi 单核；每个活跃线程维护自己的 Agent，工具目录在请求边界刷新。供应商协议由 pi-ai 适配，旧 OpenCode sidecar 不再参与生产执行。

| 行为 | 当前约束 |
|---|---|
| 并发 | 默认最多4个实际模型流 |
| 忙时提交 | 显式 `queue:true` 才持久排队；否则返回具名409 |
| 幂等 | 按 thread 与 clientRequestId 识别重复提交 |
| 排队 | 线程内 FIFO；创建 queued item 不伪发模型已开始 |
| 重启 | 恢复队列不携带旧授权 cookie 自动执行 |
| 取消 | 校验 thread/turn 归属；先置 aborted，再停止委托 |
| queued 取消 | 不启动委托；已有终态再次操作返回409 |

默认事件流静默保护150秒、回合硬上限30分钟、事件上限10000。它们是不同保护条件。模型探针的60秒观察点不等于产品首字 SLO。

`toolPolicy:"none"` 只作用于当前合法组合的回合，不给 Pi 暴露可执行工具；普通后续回合不继承。未知参数或冲突模式在入口拒绝。

依据：[TurnManager](../runtime/src/delegate/turn-manager.ts)、[Pi 委托](../runtime/src/delegate/pi-delegate.ts)、[工具目录](../runtime/src/tools/pi-tool-catalog.ts)。

## 5. 审批和工具

runtime ApprovalGate 是工具执行的检查点。审批必须归属当前回合，拒绝、过期和回合终止均收敛；不能把模型请求、界面展示或重放事件当作批准。

工具目录来自现有平台工具、DSH 插件与外部 MCP provider。名称按精确声明登记，冲突具名拒绝；不要猜前缀放行。技能启停、工具策略和外部源变化须在后续请求边界采纳。

M21 是应用出站闸，允许受支持的本机处理路径；它不替代操作系统防火墙或物理断网。隐私开关、引擎是否配置、模型是否可用和人工复核是否完成分别显示。本机脱敏交付沿公开 review/collect/restore 约束，签署前拒领。

依据：[审批 gate](../runtime/src/server/approval-gate.ts)、[工具目录](../runtime/src/tools/pi-tool-catalog.ts)、[隐私 owner](../plugins/dsh-engine/workspace/privacy.js)、[隐私控制](../plugins/dsh-engine/workspace/privacy-control.js)。

## 6. 数据所有权

S 负责数据根、原生配置和凭据桥；R 的 `juscite.db` 保存会话、回合、items 与事件。案件、待办、庭期、资料与其他业务数据由各 P owner 保有原库。data-provider 提供跨 owner 的只读投影，不建立第二份业务账。

显式 `JUSCITE_DATA_ROOT` 下使用 shell、runtime 与 owner 记录；默认治理目录和兼容归一由数据根实现决定。不要因为路径段包含旧版本号，就新建另一份用户库。

| 数据面 | 实现来源 |
|---|---|
| 根与原生装配 | [data-root.ts](../shell-source/src/main/data-root.ts) |
| 可写插件清单、保留 disabled/manual source | [plugin-manifest.ts](../shell-source/src/main/plugin-manifest.ts) |
| 会话与事件 | [store/db.ts](../runtime/src/store/db.ts) |
| 案件、当事人 | [cases/registry.js](../plugins/dsh-engine/cases/registry.js) |
| 待办 | [butler/tasks.js](../plugins/dsh-engine/butler/tasks.js) |
| 庭期 | [schedule-links/board.js](../plugins/dsh-engine/schedule-links/board.js) |
| 本机资料 | [workspace/profile.js](../plugins/dsh-engine/workspace/profile.js) |
| 备份与恢复 | [workspace/backup.js](../plugins/dsh-engine/workspace/backup.js) |

恢复、merge、replace 与回滚有独立合同。新版本不得复活整库 snapshot/meta 写通道；版本检查、输入拒绝和数量来自实际 owner。跨账户密文恢复及真人签署未由合成工程测试证明。

## 7. 构建与验证

完整生产栈由 [stack-lock.json](../tools/stack-lock.json) 锁定。产品、运行时包和 Electron 内置 Node 版本不能混用。私有 Node 负责 R 和相应原生依赖，Electron 内置 Node 负责桌面进程。

boot 由 tsc 产物生成；`bundle-runtime-cli.mjs <staged-juscite> --check` 只读比较，不以重生掩盖陈旧。完整打包、哈希与普通成品核验见[发布维护](construction-playbook.md)。功能基线与缺陷覆盖分别见[功能清单](feature-checklist.md)、[探针映射](defect-probe-map.md)。

`verify.ps1 -TestRun` 已退役且禁止使用，包括间接调用。测试只用合成材料、隔离数据根和明确拥有的进程。旧探针数字、单轮绿或协议夹具不得冒完整成品、法律正确性或真实识别质量。

## 8. 契约勘误与历史依据

以下勘误保留兼容事实；完整旧文可从 Git 历史和[考古目录](archaeology/)追溯。

| 日期 / 标识 | 勘误与当前处理 |
|---|---|
| 2026-11-15 SE-01 勘误 | delta 为增量；历史全文 part 不得重复追加，现 Pi 流继续保持增量语义。 |
| 2026-11-16 B9 勘误 | 工具按 EXACT-NAME，审批落 runtime gate；历史前缀猜测和未接线描述作废。 |
| 2026-11-30 #165 勘误 | 生产委托改 Pi；OpenCode SDK/sidecar 退役，历史兼容字段不代表第二内核。 |
| 2026-12-05 #175 勘误 | 脱敏合规业务归入 P；旧 R 注册退役，旧记录仅按明确兼容/拒绝合同读取。 |

旧 OpenCode 1.19.5 的分发指纹仅作历史核对，前缀 `d7b47338`，原基线见 [opencode.exe.sha256](../packaging/hashes/opencode.exe.sha256)。它不是当前安装前提。

下一步：[架构](architecture.md)解释组件关系；[开发](development.md)给出实际构建与定向验证；[验证范围](verification.md)区分已测、未测及保留事项。
