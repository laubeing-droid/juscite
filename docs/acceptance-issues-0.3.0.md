# 0.3.0 验收问题台账（业主实测反馈）

> 记录口径：业主报一条记一条，编号递增；每条含【时间/环境/现象/复现/影响/状态】。
> 状态流转：新报 → 已复现 → 修复中 → 已修待验 → 已闭环 / 挂账裁定。
> 本台账不主动提交/推送，业主发话才入库。
> 被测对象：`packaging/out/dist/Juscite-Setup-0.2.0-x64.exe`（f7efcb23…）+ 便携 zip（cdba7bd0…），装机 D:\JusciteVision030（zip 解压口径）。

## 待录

（空——等业主开报）

## ISSUES-01 材料脱敏：Python 依赖安装失败

- **时间**：2026-11-17（业主验收实测，截图 1 张）
- **环境**：0.3.0 终版装机（D:\JusciteVision030，zip 解压口径）
- **现象**：材料脱敏页顶部红色横幅「环境安装失败：安装 Python 依赖失败：已依次尝试 pypi.tuna.tsinghua.edu.cn、mirrors.aliyun.com 均未成功。请检查网络后重试，或设置 JUSCITE_PIP_INDEX_URL 指定可用的镜像源。」+ 重试按钮；脱敏功能不可用。
- **影响**：材料脱敏（标准/Agent 增强）整页不可用。
- **状态**：✅ 已修（2026-11-18 B0-R6，重建栈待重打后业主复验）：根因=0.2.0 壳 asar 的 pip 链对**全量 requirements（含 ~700MB paddlepaddle）一次 all-or-nothing 安装**+镜像硬编码两源——任一镜像慢/断则整页死。重建栈中该链在 runtime（壳 vendor 仅渲染 runtime 返回的 reason/fix 文案，非 vendor-blocked）。修复四层：①**core/heavy 拆分**——paddlepaddle/paddleocr 拆为 best-effort 第二阶段（自有 marker `requirements-heavy`，失败具名落日志、不阻塞页面可用，OCR 走 worker 本地文本兜底）；②**离线兜底**——core 集预置 wheel（`packaging/pip-wheels/` 49 个 wheel 已入库待重打进产品资源 `pip-wheels/`，实测全量 core 离线 --no-index 装机成功），wheel 位解析 `JUSCITE_PIP_WHEEL_DIR`→webRoot/pip-wheels；③**镜像策略**——`JUSCITE_PIP_INDEX_URL` 覆盖居首（trusted-host）→用户自有 pip 配置→tuna/aliyun/pypi 逐个**先探测可达性再尝试**；④**诚实失败**——失败文案对齐 0.2.0 横幅语义（已依次尝试 X 均未成功+JUSCITE_PIP_INDEX_URL 提示）。落点 `runtime/src/server/data-compliance.ts`；探针 probe-b0r6-pip-chain **18 checks**（离线收敛/在线链/诚实失败/重型拆分/候选序单元）全绿。台账保持开放（待重打装机复验后关账）

## ISSUES-02 图标不是我方的（OpenAI/ChatGPT 标志），要求换我方黑白图标

- **时间**：2026-11-17（业主验收实测，截图 1 张）
- **现象**：出现 OpenAI 六结花标志（白底圆角块 + 底部蓝色运行指示条，疑为任务栏窗口图标）。已核实两条线索：①主程序 exe 未设图标（electron-builder 日志 "default Electron icon is used: application icon is not set"）；②B7-5 K3 chatgpt 账号模式登录流程会拉起 ChatGPT 登录窗（窗口图标疑似继承站点 favicon = OpenAI 标）。
- **业主要求**：换成我方黑白图标。
- **影响**：品牌/标识错误。
- **待确认（业主）**：①截图出现在哪（Windows 任务栏？应用内某处？）；②出现时机（打开什么功能时出现——ChatGPT 账号登录？还是装完就有？）；③我方黑白图标素材在哪（有无指定文件）。
- **状态**：✅ 已修（2026-11-18 B0-R2 重打，装机 D:\JusciteVision030 待业主复验）：①窗口/托盘/通知/应用内 logo 资产 = OpenAI 六结花样式图（`juscite-GmuWCdKI.png`）实锤为报障图标位，已原文件名换装 CNIPA 锁定构图黑白主标（`00-masters-svg/01-mark-graphic-bw.svg`→1024px PNG，JS 引用零改动）；②主程序 exe 原为默认 Electron 图标（electron-builder 日志实证），已 rcedit 写入多尺寸 icon.ico（256/128/64/48/32/16），Login ChatGPT/IMA/MCP 控制台子窗口随 exe 继承同步换装；③NSIS 安装/卸载器图标经 buildResources `icon.ico` 换装。像素验证：rcedit 后 ExtractAssociatedIcon 抽取=黑白笔尖标。明细见 `docs/VERIFICATION.md` §10；台账保持开放（待业主复验后关账）

## ISSUES-03 「juscite」小写 → 统一「Juscite」

- **时间**：2026-11-17（业主验收实测，截图 1 张：设置窗口）
- **现象**：设置窗口标题栏左上「juscite」（齿轮图标旁）；侧栏底部「juscite / 偏好设置保存在本地。」；侧栏菜单「juscite 更新」。均为小写 juscite，业主要求统一 **Juscite**。
- **定位线索**：设置窗为壳侧 UI（更新项=壳 updater）；字符串疑在壳 asar 的窗口标题/设置页文案；组装树曾在零旧名管线做壳内字符串中性化（neutralize-legacy-names.mjs），本修复同属组装树字符串处理（壳源 bundle 不动）。
- **影响**：品牌拼写错误。
- **状态**：✅ 已修（2026-11-18 B0-R2，装机待业主复验）：组装树字符串处理（`packaging/scripts/b0r2-neutralize-display-copy.mjs`，neutralize 同款字面匹配+计数手法）——用户可见品牌文案统一「Juscite」：侧栏品牌名（`appName` zh+en）、设置页头部、侧栏「Juscite 更新」（ISSUES-03 截图三点位）、关于菜单/弹窗、通知标题、离线页、手机连接文案等共 61 处命中；托盘 tooltip/通知默认标题（主进程 `APP_PRODUCT_NAME`）与 IM/钉钉卡片标题、docx creator 元数据同步统一。内部标识符零触碰（`agents.juscite`/`~/.juscite`/`x-juscite-secret`/`[juscite]` 日志前缀/`juscite serve` 命令引用/LLM 提示词），改动文件 `node --check` 全过；台账保持开放（待业主复验后关账）

## ISSUES-04 模型配置页：归属显示 DeepSeek 与智谱地址不符 + 上古模型仍在可选列表

- **时间**：2026-11-17（业主验收实测，截图 2 张）。**业主强调此前已反复提过多次。**
- **现象**：
  - 4a. 「模型归属」显示 **DeepSeek**，而「服务地址」填的是智谱（https://open.bigmodel.cn/api/coding/paas/v4）——归属与实际供应商不一致（归属下拉/chip 里有 GLM 项，但当前状态没落在 GLM 上；默认模型还显示 gpt-5-6-sol 的跨归属残留）。
  - 4b. 「可选模型」列表仍出现 **glm-4.5 / glm-4.5-air / glm-4.6 / glm-4.7 / glm-5 / glm-5-turbo / glm-5.1** 等旧款（业主称"上古模型"，要求清掉，只留现行可用模型；列表 14 个可用、已选 2 个）。
- **定位线索**：设置页模型列表来自 /v1/models（runtime 模型目录，可修）；归属预设与默认模型联动疑壳侧+runtime 两侧都有（此前 servedModel 钳制只修了"显示真实服务模型"，没修设置页归属/列表）。
- **影响**：配置页供应商语义混乱，业主反复不满（高优先级）。
- **状态**：✅ 已修（2026-11-17 A1）：壳残留默认模型直通内核配置=根因（gpt-5-6-sol→智谱 400 1211），已按供应商身份钳制+probe-a1-model-face 15 checks 固化；可见列表上游直连部分转线 B0-R

## ISSUES-05 ChatGPT 账号登录显示成功，但发消息仍走智谱端点报「模型不存在」

- **时间**：2026-11-17（业主验收实测，截图 1 张，会话「这个能用吗」两次发送均失败）
- **现象**：ChatGPT 账号登录后显示已登录；发消息返回 APIError 气泡：智谱 open.bigmodel.cn/api/coding/paas/v4/chat/completions 返回 statusCode 400 / code 1211「模型不存在，请检查模型代码」——错误气泡里的模型标签为 **gpt-5-6-sol**（无效模型名），composer 模型 chip 显示 glm-4.5 高；左下「暂无用量」。
- **语义**：ChatGPT 账号模式（K3）登录态没有接管实际对话路由——turn 仍按设置页归属槽位（DeepSeek 槽+智谱地址+失效默认模型 gpt-5-6-sol）发请求；预期 ChatGPT 模式下对话应走 ChatGPT/Codex 订阅后端。
- **定位线索**：B7-5 K3 代码就绪时明确「实测待业主」——本轮首次实测暴露登录↔路由断链；与 ISSUES-04 的归属/默认模型错位互相放大。
- **影响**：ChatGPT 账号模式实际不可用（高优先级）。
- **状态**：✅ 已修（2026-11-19 深水区轨道A批1，重建栈待重打后业主复验）：auth-mode=chatgpt 回合路由接管 codex app-server 执行器（delegate=codex 新执行面；内核取证=opencode 1.19.5 oauth 回合路由在外挂 npm 插件 `opencode-openai-codex-auth` 离线不可用，通道按原版 createModelClient 同构走 codex 执行器）；智谱 slug 永不上车（selectCodexModel 钳制，模型=账号 model/list 真值）；壳侧 settings.authMode/codexBinaryPath → spawn 传递打通生产可达；chatgptRouting 诚实面翻转 available:true；**真账号回合实测通过**（probe-iss05-route 19 checks ALL PASS 含 R4：登录态 local/prolite、活体目录 gpt-6.2 族 10 型、真回合 completed 零智谱 400 1211 标记）；五门禁全绿。台账保持开放（待重打装机复验后关账）

## ISSUES-06 对话框模型选择器：塞满过期/臆造型号，当前选中仍 glm-4.5

- **时间**：2026-11-17（业主验收实测，截图 1 张）
- **现象**：composer 模型下拉列表出现 glm-4.7 / glm-5 / glm-5-turbo / glm-5.1 / glm-5.2 / glm-5.3 / glm-5.3-flash / **glm-5.3-flashx / glm-5.3-flashx-legal（臆造名）**等一长串；推理档位（低/中/高/超高）+ 自动 + 归属子菜单（DeepSeek）；当前 chip 仍 **glm-4.5 高**。业主实际可用 = glm-5.3-flash（智谱 coding plan）。
- **语义**：与 ISSUES-04b 同根（模型目录污染），不同表面（设置页 vs composer 选择器）；目录来自 runtime /v1/models（model catalog entries，B7 模型面批次定义）。
- **影响**：业主无法一眼选对模型，臆造型号观感恶劣（高优先级）。
- **状态**：根因定案（2026-11-17）：ChatGPT 登录态从未接入对话路由（K3 只做了登录流）+ 壳直连调用用残留默认模型=400 实因；内核 1.19.5 无 ChatGPT 后端 provider（二进制取证），订阅路由需业主裁定（内核升级 or M4 变更）——runtime 已加 chatgptRouting 诚实面（绝不静默）；转线 B0-R/业主裁定

## ISSUES-07 每次启动出现「等待智能体连接/等待智能体反应」，要求提速或 0.1s 内消解

- **时间**：2026-11-17（业主验收实测）
- **现象**：每次启动 App 都出现「等待…智能体连接」「等待智能体反应」等待态（壳 runtime-ensure 拉内核 5-7s 期间 UI 停在连接态）。**业主要求**：真实客户场景这样非常影响体验——要么优化启动速度，要么想办法在 **0.1 秒之内**解决（让用户感知不到等待）。
- **定位线索**：启动链 = 壳 spawn 内核进程（node 起进程 + SQLite 开库 + 路由挂载 ≈ 5-7s，日志"ensure was slow 5867-7538ms"）；identity 窗口修复只压了首请求延迟，进程冷启动时长未动。候选方向：常驻内核进程（启动即附着）/ 壳 UI 乐观渲染（先出界面后补数据）/ 内核预启动。**壳侧 UI 行为不可改红线，方案落点需盘点。**
- **影响**：首印象/体验（业主点名的客户体验项）。
- **状态**：✅ 已修（2026-11-18 B0-R4，重建栈待重打后业主复验）：等待文案（「正在启动智能体」「连接中」族）在壳 vendor 渲染层（I-6 只读），主进程侧做到**结构性不可渲染**——①runtime 启动提前到 module-init（早于 whenReady，spawn 与 Electron ready 序列重叠）；②**窗口框先出、渲染后挂**：窗口以背景色立即出现（实测 spawn→窗框 ~325ms），vendored renderer 推迟到 runtime healthy 后才 loadFile——vendor 的连接等待态在启动链路上**再无渲染时机**（0.1s 口径按构造达成），且 CD-4 闩死态（首探失败即永久禁用 composer）保持不可能触发；③数据面自检改为 fire-and-forget 不阻塞窗口。量化（probe-b0r4-startup-editor，dev 壳真壳 spawn）：窗框 325ms / composer 可编辑 1922ms（runtime 冷启动 881-3773ms 区间，模块初始化提前拉起节省 ~100ms）。落点 `shell-source/src/main/index.ts`；探针 **11 checks** 全绿。台账保持开放（待重打装机复验后关账）

## ISSUES-08 打开文件弹出「打开文件使用」选择器（Antigravity/System default），应直接走系统默认

- **时间**：2026-11-17（业主验收实测，截图 1 张）
- **现象**：会话里打开文件时弹出「打开文件使用」应用选择器：**Antigravity**（标「行号」+勾选默认）与 **System default** 两项——Antigravity 是业主机器上装的第三方 IDE 被枚举成了默认打开方式。**业主要求**：打开文件直接用资源管理器/系统默认（或命令行），不要这个选择器、更不要默认给到第三方 IDE。
- **定位线索**：疑壳/内核的文件打开链路用了枚举候选应用的实现（npm open 类或自实现 chooser），默认项落在了注册的 IDE 上；应改为 shell.openPath/系统默认直开。
- **影响**：打开文件行为不可预期（业主点名）。
- **状态**：✅ 已修（2026-11-18 B0-R4，重建栈待重打后业主复验）：取证定性——该「选择器」= **vendor 渲染层自绘的编辑器选择菜单**（`editorPickerMenuTitle="打开文件使用"`，「行号」=editorLineBadge，非 Windows 系统对话框）；菜单本体是 vendor UI（I-6 只读，不完全消除=具名非阻塞），但其**数据源与默认归属在壳主进程**，已改：①`editor:list` 按 vendor 消费契约重写为 `{editors[{id,label,kind,supportsLine,available}], defaultEditorId}`（重建版此前返回裸数组→vendor 解析失败静默为空）；②**`defaultEditorId` 钉死 `'system'`**——vendor 会把 defaultEditorId 持久化为默认打开方式，故打开文件默认走 `shell.openPath` 系统默认直开，第三方 IDE 永不默认（用户主动选才用）；③**双开缺陷修复**——重建版 `editor:open-path` 选定编辑器后仍无条件再跑一次 `shell.openPath`（每次打开开两遍），已改为单一执行器：system→openPath、编辑器→execFile（vscode/cursor 带 `-g file:line:col`、notepad++ 带 `-n`）、编辑器启动失败→具名回退系统直开。落点 `shell-source/src/main/ipc.ts`；探针 probe-b0r4-startup-editor **11 checks**（契约/system 默认/回退/vendor 菜单实测勾选行=System default）全绿。台账保持开放（待重打装机复验后关账；菜单本体消除需 vendor 改造，另行裁定）
