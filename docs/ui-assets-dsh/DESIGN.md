---
version: alpha
name: Juscite × DSH 法律工作台
description: 自有 DSH 引擎上六个法律业务插件的前端设计系统；所有界面复用 DSH 原生 token 与 ui-primitives，只补法律业务面板与工具卡。
colors:
  primary: "rgb(15, 17, 21)"
  secondary: "rgb(97, 102, 107)"
  tertiary: "rgb(129, 133, 140)"
  caption: "rgb(173, 178, 184)"
  background: "rgb(255, 255, 255)"
  surface: "rgb(249, 250, 251)"
  surfaceRaised: "rgb(245, 246, 247)"
  border: "rgba(0, 0, 0, 0.10)"
  borderHairline: "rgba(0, 0, 0, 0.04)"
  accent: "rgb(65, 118, 230)"
  success: "rgb(1, 162, 65)"
  warning: "rgb(245, 158, 11)"
  error: "rgb(186, 39, 35)"
typography:
  caption:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.5
  small:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: 12.5px
    fontWeight: 400
    lineHeight: 1.6
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.65
  bodyLarge:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.7
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 1.5
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: 19px
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: -0.01em
  display:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: 25px
    fontWeight: 600
    lineHeight: 1.28
    letterSpacing: -0.02em
  numeric:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
rounded:
  sm: 6px
  md: 8px
  lg: 12px
  xl: 16px
  xxl: 22px
  full: 999px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 20px
  xxl: 24px
  section: 32px
  panel: 40px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.background}"
    rounded: "{rounded.md}"
    typography: "{typography.label}"
    height: 36px
    padding: "0 16px"
  button-ghost:
    backgroundColor: transparent
    rounded: "{rounded.md}"
    typography: "{typography.label}"
    height: 36px
    padding: "0 16px"
  button-outline:
    backgroundColor: "{colors.background}"
    textColor: "{colors.primary}"
    rounded: "{rounded.md}"
    typography: "{typography.label}"
    height: 36px
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.primary}"
    rounded: "{rounded.lg}"
    height: 36px
    padding: "0 12px"
  segmented-tabs:
    backgroundColor: "{colors.surfaceRaised}"
    textColor: "{colors.secondary}"
    rounded: "{rounded.md}"
    height: 34px
  switch:
    backgroundColor: "{colors.surfaceRaised}"
    textColor: "{colors.primary}"
    rounded: "{rounded.full}"
    width: 44px
    height: 24px
  pill:
    backgroundColor: "{colors.surfaceRaised}"
    textColor: "{colors.secondary}"
    rounded: "{rounded.full}"
    height: 24px
    padding: "0 10px"
  card:
    backgroundColor: "{colors.background}"
    textColor: "{colors.primary}"
    rounded: "{rounded.lg}"
    padding: 16px
  panel:
    backgroundColor: "{colors.background}"
    textColor: "{colors.primary}"
    rounded: "{rounded.xl}"
    padding: 32px
  list-row:
    backgroundColor: "{colors.background}"
    textColor: "{colors.primary}"
    typography: "{typography.label}"
    rounded: 14px
    height: 64px
    padding: "15px 13px"
  tool-card:
    backgroundColor: "{colors.background}"
    textColor: "{colors.primary}"
    rounded: "{rounded.xxl}"
    padding: 20px
  status-dot:
    backgroundColor: "{colors.caption}"
    rounded: "{rounded.full}"
    size: 6px
  divider:
    backgroundColor: "{colors.borderHairline}"
    height: 1px
  link:
    textColor: "{colors.accent}"
  badge-success:
    backgroundColor: "{colors.success}"
    rounded: "{rounded.sm}"
  badge-warning:
    backgroundColor: "{colors.warning}"
    rounded: "{rounded.sm}"
  badge-error:
    backgroundColor: "{colors.error}"
    rounded: "{rounded.sm}"
  status-dot-success:
    backgroundColor: "{colors.success}"
    rounded: "{rounded.full}"
    size: 6px
  status-dot-warning:
    backgroundColor: "{colors.warning}"
    rounded: "{rounded.full}"
    size: 6px
  status-dot-error:
    backgroundColor: "{colors.error}"
    rounded: "{rounded.full}"
    size: 6px
  focus-ring:
    backgroundColor: "{colors.border}"
    rounded: "{rounded.sm}"
    size: 3px
---

# Juscite × DSH 法律工作台 — 设计系统

## Overview

这是 Juscite 法律工作台在**自有 DSH 引擎**上的前端设计系统。产品形态是
「DSH 原生外壳 + 法律业务插件」：对话、文档预览、文件树、插件管理、MCP、Skills、
日程与设置一律用 DSH 原生界面，本设计系统只约束六个法律业务插件（案件/客户、
法规检索、脱敏、文书、日程关联）的面板、子 tab、输入区 chip 与对话内工具卡。

**来源（可核对）**：

- DSH 设计 token：`..\juscite-runtime\packages\client\ui-theme\src\styles\design-platform.css`
  （语义 alias、静态色阶、0.5px 发丝线、暗色层）
- 组件原子：`@deepseek-ai/dsh-client-ui-primitives`（Button/Input/SegmentedTabs/Switch/Pill/
  StateDot/Tag/MenuSurface/Modal/Tooltip）
- 浮层与圆角：`gradient-shadow-text.css`（`--dsw-elevation-*`）、`corner-shape.css`
  （`superellipse(1.5)`）
- 设计方向与验收：本仓 `docs/UI-REVAMP.md`（v4 定稿）、`docs/REGRESSION.md`

**设计性格**：精确、克制、有纸感（exact, reserved, paper-like）。案卷与法庭的世界：
纸、墨、装订线。颜色来自 DSH 的 bluish 中性纸色 + 墨色主文字，唯一强调色只用于
选中/链接/活跃状态。

**签名版式**：*编号即版式*——案号、条号、日期、金额一律 `font-variant-numeric: tabular-nums`；
卡片与详情左缘保留 0.5px 发丝「案卷边线」，只在 hover/选中时出现强调色。

## Colors

只用 DSH 语义 token，不写十六进制/rgba 字面量（`colors.*` 是 token 的**解析值**，
代码里必须写 `var(--dsw-alias-*)`）。四个 Client 包的 `hex/rgba` 计数必须保持 0。

| 角色 | 代码 token | 亮色解析值 |
|---|---|---|
| 主文字/主按钮 | `--dsw-alias-label-primary` / `--dsw-alias-brand-primary` | `rgb(15, 17, 21)` |
| 次文字 | `--dsw-alias-label-secondary` | `rgb(97, 102, 107)` |
| 弱文字/时间 | `--dsw-alias-label-tertiary` | `rgb(129, 133, 140)` |
| 计数/占位 | `--dsw-alias-label-caption` / `--dsw-alias-label-dimmed` | `rgb(173, 178, 184)` |
| 纸面/画布 | `--dsw-alias-bg-base` / `--dsw-alias-bg-layer-1/2` | `#fff` / `rgb(249,250,251)` / `rgb(245,246,247)` |
| 发丝线 | `--dsw-alias-border-l1/l2`（0.5px） | `rgba(0,0,0,.04)` / `.10` |
| 唯一强调 | `--dsw-alias-link` / `--dsw-alias-state-business-primary` | `rgb(65, 118, 230)` |
| 语义 | `--dsw-alias-state-{error,warn,success}-primary` | `rgb(186,39,35)` / `rgb(245,158,11)` / `rgb(1,162,65)` |
| 工具提示/浮层 | `--dsw-alias-tooltip-bg` / `--dsw-elevation-panel/prominent` | 由 token 提供 |

**暗色**：不要在代码里判断主题。DSH 在 `body` 上切换 `data-ds-dark-theme` 属性，
语义 token 自动换层；写死颜色即视为违规。`probe-ui-visual.mjs` 会在暗色下截图。

## Typography

字体族：DSH 默认系统栈（`--dsh-font-family-text-default`），品牌字 Montserrat 只用于
拉丁品牌位；中文走系统字体（PingFang SC / Microsoft YaHei）。字重只有 400/500/600。
每个面板只允许以下字号（px）：**11 / 12 / 12.5 / 13 / 13.5 / 14 / 15 / 19 / 20 / 21 / 25**。

| 层级 | 字号/行高 | 字重 | 用途 |
|---|---|---|---|
| caption | 12px / 1.5 | 400 | 计数、时间、单位、占位 |
| small | 12.5px / 1.6 | 400 | 元信息、卡片片段、表单说明 |
| body | 14px / 1.65 | 400 | 正文、工具卡正文 |
| bodyLarge | 15px / 1.7 | 400 | 面板正文、列表标题 |
| label | 13px / 1.5 | 500 | 列表标题、按钮、字段标签 |
| title | 19px / 1.4 | 600 | 面板标题（案头） |
| display | 25px / 1.28 | 600 | 详情标题（案由） |
| numeric | 13px / 1.5 | 400 + `tnum` | 案号/条号/日期/金额/计数 |

中文排版：`…` 不用 `...`；中文引号用「」；数字与英文之间不强制空格；标题不用全大写。

## Layout

- 空间网格：4px 基准（4/8/12/16/20/24/32/40）。控件高 28/32/36；列表行 44/48/56/64；
  面板 padding 32-40；卡片 padding 16/20。
- 面板骨架：左栏 = DSH 原生侧栏（不改）；业务面板 = 标题行（标题 + 计数 + 主操作）+
  可选筛选行 + 内容区。案件面板是「列表 380px + 详情自适应」，列表行 56-64px。
- 响应式断点：全局内容宽度 < **1180px** 收窄列表（380→320）；脱敏扫描分栏 < **1100px**
  改上下堆叠。不做移动端布局——桌面 DSH 应用。
- 文案容器必须能处理长文本：标题 `text-overflow: ellipsis`，元信息行
  `min-width:0` + 逐项 ellipsis，正文 `line-clamp` 或换行；空数组/空字符串渲染空态，
  不允许撑破布局。
- **flex 列表坑**：列表行放在 `display:flex;flex-direction:column` 的滚动容器里时
  必须 `flex:0 0 auto`，否则长列表会把行压扁导致文字重叠。

## Elevation & Depth

- 深度只允许来自 token：`--dsw-elevation-panel`（卡片/面板）、`--dsw-elevation-prominent`
  （浮层/菜单/确认框）。禁止自绘彩色阴影、glow、渐变底。
- 卡片默认近无边框：0.5px 发丝线 + 极轻投影；hover 用底色 `--dsw-alias-interactive-bg-hover`
  或 `--dsw-alias-bg-layer-1` 分层，不用放大/位移。
- 浮层（chip popover、确认框）必须 `ReactDOM.createPortal(..., document.body)`；
  菜单优先 `MenuSurface`/`Menu`，确认框优先 `Modal`。

## Shapes

- 圆角：控件 6/8/10px（`Button` 自带 md 12px 与 sm 8px）、卡片 12px、大卡/工具卡 22px、
  面板 16px、胶囊 999px。内圆角 = 外圆角 − 内边距，避免嵌套圆角错位。
- 边框：统一 0.5px 发丝线（`--dsw-alias-border-*`）；不用 1px 以上实线边框。
- 允许 DSH 的 `corner-shape: superellipse(1.5)`（引擎全局已开，不要覆盖）。
- 图标：线性图标，1.5px stroke，16/18px 两种尺寸，颜色继承文字角色；禁用 emoji 当图标。

## Components

组件一律来自 `@deepseek-ai/dsh-client-ui-primitives`（lazy-CJS 里
`require('@deepseek-ai/dsh-client-ui-primitives')`，调用点用 try/catch 回退原生语义元素；
根节点 `data-primitives="1"` 标记走了原子）。禁止自绘按钮/输入/tab/开关/弹层。

| 组件 | 用法 | 约束 |
|---|---|---|
| `Button` | `primary`（墨色主操作）、`ghost`（次操作）、`outline`（并列次操作）、`toolbar` | 尺寸 `md` 36 / `sm` 28；删除等危险操作在 panel 内用 quiet 红色文本按钮 |
| `Input` | 搜索、表单 | 必带 `placeholder` 或 label；焦点环走 token |
| `SegmentedTabs` | 面板顶层与详情子 tab | `md`/`sm`；tab 钩子挂内层 label span（原子不透传 data-*） |
| `Switch` | 规则启停等布尔 | 钩子挂包裹 span（原子不透传） |
| `Pill` | 输入区案件 chip、筛选 | 24px 高，hover 才描边 |
| `StateDot` / `Tag` | 状态 | 默认「圆点 + 文字」，不用彩色底 badge |
| `MenuSurface`/`Modal`/`Tooltip` | 浮层/确认/提示 | 必用 portal 与 elevation token |

组件状态必须齐：default / hover / active / focus-visible / disabled / loading / error / empty。
加载用骨架（`--dsw-alias-bg-skeleton` + 1.4s 脉冲，尊重 `prefers-reduced-motion`）；
错误显示 Host 原文 + 重试动作；空态 = 一句说明 + 一个动作，不留空白面板。

业务组件：案件列表行（标题/案号·客户/状态圆点/日期）、详情 defs 网格（标签 104px +
值）、时间线（阶段）、复选行（任务）、法规工具卡（法名 + 条号 + 章节 + 片段 + 排名）、
脱敏命中行（类型 + 掩码 + 位置，原值只在复核详情展开）、文书模板列表与编辑器。

## Do's and Don'ts

**Do**

- 用语义 token（`--dsw-alias-*`）与 elevation token；颜色/字号/圆角/间距全部来自本文件。
- 数字与编号用 `tabular-nums`；中文界面文案用「」引号与「…」省略号。
- 每个可交互元素有 `:focus-visible` 焦点环、`aria-label`（图标按钮）或 `<label>`（表单）。
- 状态用「圆点 + 文字」；空态、错误、加载态都实现；窄宽与暗色都要截图验证。
- 列表行 `flex:0 0 auto`、文本容器 `min-width:0`；长文本省略/换行而不是撑破。
- 动效只做 `transform`/`opacity`，200ms 内 ease-out；尊重 `prefers-reduced-motion`。
- 每个面板交付前跑 `node tools\check-ui-standard.mjs` 与 `node tools\probe-ui-visual.mjs`。

**Don't**

- 不写 hex/rgba 颜色字面量（必须 0 处）、不写渐变文字/glow/彩色阴影/玻璃拟态。
- 不用 emoji 当图标或状态；不用全大写标签；不用 800/900 字重。
- 不重写 DSH 原生界面（对话/预览/文件树/插件/MCP/Skills/日程/设置），只在
  `sidebar.panellist` / `main` / `conversation.input.left` / `tool.call.toolview` 扩展。
- 不自绘按钮/输入/tab/开关/弹层；不在组件里发请求或读业务数据（纯渲染 + 事件回调）。
- 不放大/位移卡片做 hover；不用 `transition: all`；不用循环/弹跳动效。
- 不把 `data-juscite` 钩子改名或删除（验收探针依赖）；不改 Host/工具/HTTP 契约。
- 不复制外部产品（含 upstream-doc-tools）的素材、文案或品牌元素，只借鉴结构。
