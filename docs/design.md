---
version: alpha
name: Juscite
description: Juscite 四列法律工作台前端规范 v3，双主题取 ZCode，功能通过应用抽屉组织。
colors:
  primary: "#000000"
  light:
    primary: "{colors.primary}"
    primary-foreground: "#FFFFFF"
    brand: "{colors.light.primary}"
    background: "#F8F8F8"
    background-win-alt: "#ECECEE"
    background-alt: "rgba(248, 248, 248, 0.70)"
    header: "#FFFFFF"
    panel: "{colors.light.header}"
    sidebar: "#F0F0F0"
    surface: "rgba(13, 13, 13, 0.03)"
    surface-hover: "{colors.light.hover}"
    card: "{colors.light.header}"
    card-selected: "{colors.light.input}"
    popover: "{colors.light.card}"
    popover-header: "{colors.light.background}"
    menu: "{colors.light.popover}"
    menu-hover: "{colors.light.sidebar}"
    input: "{colors.light.card}"
    input-focused: "{colors.light.input}"
    text: "oklch(20.5% 0 0)"
    text-muted: "oklch(20.5% 0 0 / 70%)"
    text-faint: "oklch(20.5% 0 0 / 40%)"
    text-inverse: "{colors.light.primary-foreground}"
    border: "rgba(13, 13, 13, 0.10)"
    border-hover: "rgba(13, 13, 13, 0.15)"
    input-border: "{colors.light.border}"
    input-border-hover: "{colors.light.border-hover}"
    input-border-focused: "{colors.light.input-border-hover}"
    hover: "rgba(13, 13, 13, 0.05)"
    selected: "{colors.light.hover}"
    secondary: "#E6E6E6"
    accent-surface: "#EBF4FF"
    icon-blue: "#0066DD"
    resize-handle: "oklch(68.5% 0.169 237.323)"
    tab: "{colors.light.sidebar}"
    tab-active: "{colors.light.header}"
    tag: "{colors.light.secondary}"
    tooltip: "{colors.light.sidebar}"
    tooltip-text: "#0D0D0D"
    toast: "{colors.light.popover}"
    success: "#1E8A3E"
    on-success: "#FFFFFF"
    success-surface: "#EAF7EE"
    on-success-surface: "#166B32"
    confirmation: "{colors.light.success-surface}"
    on-confirmation: "{colors.light.on-success-surface}"
    warning: "#E07B00"
    on-warning: "#FFFFFF"
    warning-surface: "rgba(224, 123, 0, 0.12)"
    on-warning-surface: "#914E00"
    danger: "#E03131"
    on-danger: "#FFFFFF"
    danger-surface: "rgba(224, 49, 49, 0.10)"
    on-danger-surface: "#B42020"
    progress-surface: "oklch(97% 0.014 254.604)"
    on-progress-surface: "oklch(48.8% 0.243 264.376)"
    diff-added: "{colors.light.success}"
    on-diff-added: "#FFFFFF"
    diff-removed: "{colors.light.danger}"
    on-diff-removed: "#FFFFFF"
    find-highlight: "#FFF4EB"
    find-highlight-active: "#FFB26B"
    skill-surface: "rgba(116, 83, 176, 0.10)"
    skill-hover: "rgba(116, 83, 176, 0.16)"
    skill-text: "#7453B0"
    file-surface: "rgba(26, 112, 184, 0.10)"
    file-hover: "rgba(26, 112, 184, 0.16)"
    file-text: "#1A70B8"
    user-bubble: "{colors.light.hover}"
  dark:
    primary: "#FFFFFF"
    primary-foreground: "#000000"
    brand: "{colors.dark.primary}"
    background: "#161616"
    background-win-alt: "#2B2B2B"
    background-alt: "rgba(43, 43, 43, 0.60)"
    header: "#202020"
    panel: "{colors.dark.header}"
    sidebar: "{colors.dark.background}"
    surface: "rgba(255, 255, 255, 0.05)"
    surface-hover: "{colors.dark.selected}"
    card: "{colors.dark.background-win-alt}"
    card-selected: "{colors.dark.input}"
    popover: "{colors.dark.card}"
    popover-header: "{colors.dark.header}"
    menu: "{colors.dark.popover}"
    menu-hover: "#363636"
    input: "{colors.dark.card}"
    input-focused: "{colors.dark.input}"
    text: "oklch(97% 0 0)"
    text-muted: "oklch(87% 0 0 / 60%)"
    text-faint: "oklch(87% 0 0 / 30%)"
    text-inverse: "{colors.dark.primary-foreground}"
    border: "rgba(255, 255, 255, 0.10)"
    border-hover: "rgba(255, 255, 255, 0.15)"
    input-border: "{colors.dark.border}"
    input-border-hover: "{colors.dark.border-hover}"
    input-border-focused: "{colors.dark.input-border-hover}"
    hover: "rgba(255, 255, 255, 0.05)"
    selected: "rgba(255, 255, 255, 0.10)"
    secondary: "{colors.dark.menu-hover}"
    accent-surface: "#001D3D"
    icon-blue: "#80BEFF"
    resize-handle: "oklch(74.6% 0.16 232.661)"
    tab: "{colors.dark.header}"
    tab-active: "{colors.dark.background}"
    tag: "{colors.dark.secondary}"
    tooltip: "{colors.dark.popover}"
    tooltip-text: "#F8F8F8"
    toast: "{colors.dark.popover}"
    success: "#46BF72"
    on-success: "#000000"
    success-surface: "rgba(70, 191, 114, 0.16)"
    on-success-surface: "#87D9A4"
    confirmation: "{colors.dark.success-surface}"
    on-confirmation: "{colors.dark.on-success-surface}"
    warning: "#FF8A30"
    on-warning: "#000000"
    warning-surface: "rgba(255, 138, 48, 0.16)"
    on-warning-surface: "#FFA159"
    danger: "#FF5C5C"
    on-danger: "#FFFFFF"
    danger-surface: "rgba(255, 92, 92, 0.16)"
    on-danger-surface: "#FF8585"
    progress-surface: "rgba(70, 130, 240, 0.16)"
    on-progress-surface: "oklch(80.9% 0.105 251.813)"
    diff-added: "{colors.dark.success}"
    on-diff-added: "#000000"
    diff-removed: "{colors.dark.danger}"
    on-diff-removed: "#000000"
    find-highlight: "#542500"
    find-highlight-active: "#FF8A30"
    skill-surface: "rgba(166, 137, 218, 0.16)"
    skill-hover: "rgba(166, 137, 218, 0.22)"
    skill-text: "#BDA5E6"
    file-surface: "rgba(112, 174, 224, 0.16)"
    file-hover: "rgba(112, 174, 224, 0.22)"
    file-text: "#8FC5EF"
    user-bubble: "rgba(255, 255, 255, 0.08)"
typography:
  ui-base:
    fontFamily: "MiSans, \"MiSans L3\", \"Microsoft YaHei UI\", \"PingFang SC\", \"Noto Sans CJK SC\", ui-sans-serif, system-ui, sans-serif, \"Apple Color Emoji\", \"Segoe UI Emoji\", \"Segoe UI Symbol\", \"Noto Color Emoji\""
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
  ui-reading:
    fontFamily: "{typography.ui-base.fontFamily}"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.625
  ui-label:
    fontFamily: "{typography.ui-base.fontFamily}"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1.5
  ui-xl:
    fontFamily: "{typography.ui-base.fontFamily}"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 1.25
  ui-lg:
    fontFamily: "{typography.ui-base.fontFamily}"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 1.25
  ui-caption:
    fontFamily: "{typography.ui-base.fontFamily}"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.5
  ui-sm:
    fontFamily: "{typography.ui-base.fontFamily}"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.5
  ui-xs:
    fontFamily: "{typography.ui-base.fontFamily}"
    fontSize: 10px
    fontWeight: 400
    lineHeight: 1.5
  workflow-axis:
    fontFamily: "{typography.mono-code.fontFamily}"
    fontSize: 9px
    fontWeight: 400
    lineHeight: 1.5
  ui-settings-title:
    fontFamily: "{typography.ui-base.fontFamily}"
    fontSize: 24px
    fontWeight: 500
    lineHeight: 1.3333333333333333
  ui-settings-title-lg:
    fontFamily: "{typography.ui-base.fontFamily}"
    fontSize: 30px
    fontWeight: 500
    lineHeight: 1.2
  mobile-input-safe:
    fontFamily: "{typography.ui-base.fontFamily}"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.5
  mono-code:
    fontFamily: "SFMono-Regular, Menlo, Monaco, Consolas, \"Liberation Mono\", \"Courier New\", MiSans, \"MiSans L3\", \"Microsoft YaHei UI\", \"PingFang SC\", \"Noto Sans CJK SC\", ui-monospace, monospace"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
spacing:
  unit: 4px
  inline: 8px
  compact: 12px
  panel: 16px
  section: 20px
  section-wide: 24px
  group: 32px
  menu-row-gap: 2px
  popover-padding: 4px
  border: 1px
  composer-border: 0.5px
  sidebar-inset: 8px
  global-rail: 48px
  project-list: {default: 256px, min: 224px, max: 384px}
  app-drawer: 32rem
  reading-max: 48rem
  conversation-min: 480px
  side-pane-min: 320px
  workspace-inset-windows: 6px
  workspace-inset-linux: 4px
  sidebar-resize: 4px
  side-pane-resize: 3px
  resize-indicator: 2px
  side-pane-ratio: 0.45
  launcher-two-column: 36rem
  file-compact: 24rem
  height: {xs: 20px, sm: 24px, default: 28px, lg: 32px, form: 36px}
  icon: {xs: 10px, compact: 12px, inline: 14px, default: 16px, lead: 20px, feature: 24px}
  breakpoint: {sm: 40rem, md: 48rem, lg: 64rem, xl: 80rem, wide: 96rem}
rounded: {none: 0px, sm: 4px, md: 6px, lg: 8px, xl: 12px, 2xl: 16px, full: 9999px}
components:
  button-primary-light: {backgroundColor: "{colors.light.primary}", textColor: "{colors.light.primary-foreground}", typography: "{typography.ui-base}", rounded: "{rounded.lg}", height: "{spacing.height.default}", padding: "{spacing.inline}"}
  button-primary-hover-light: {backgroundColor: "rgba(0, 0, 0, 0.80)"}
  button-secondary-light: {backgroundColor: "{colors.light.secondary}", textColor: "{colors.light.text}", typography: "{typography.ui-base}", rounded: "{rounded.lg}", height: "{spacing.height.default}"}
  input-light: {backgroundColor: "{colors.light.input}", textColor: "{colors.light.text}", typography: "{typography.ui-base}", rounded: "{rounded.lg}", height: "{spacing.height.form}"}
  input-focused-light: {backgroundColor: "{colors.light.input-focused}"}
  navigation-item-light: {textColor: "{colors.light.text}", typography: "{typography.ui-base}", rounded: "{rounded.lg}", height: "{spacing.height.lg}"}
  navigation-item-hover-light: {backgroundColor: "{colors.light.hover}"}
  navigation-item-selected-light: {backgroundColor: "{colors.light.selected}"}
  card-light: {backgroundColor: "{colors.light.card}", textColor: "{colors.light.text}", typography: "{typography.ui-reading}", rounded: "{rounded.xl}", padding: "{spacing.panel}"}
  card-selected-light: {backgroundColor: "{colors.light.card-selected}"}
  approval-card-light: {backgroundColor: "{colors.light.popover}", textColor: "{colors.light.text}", typography: "{typography.ui-base}", rounded: "{rounded.2xl}", padding: "{spacing.compact}"}
  approval-option-hover-light: {backgroundColor: "{colors.light.hover}"}
  approval-option-selected-light: {backgroundColor: "{colors.light.selected}"}
  approval-waiting-light: {backgroundColor: "{colors.light.confirmation}", textColor: "{colors.light.on-confirmation}", typography: "{typography.ui-xs}"}
  approval-confirm-light: {backgroundColor: "{colors.light.brand}", textColor: "{colors.light.text-inverse}", rounded: "{rounded.lg}", height: "{spacing.height.lg}"}
  button-primary-dark: {backgroundColor: "{colors.dark.primary}", textColor: "{colors.dark.primary-foreground}", typography: "{typography.ui-base}", rounded: "{rounded.lg}", height: "{spacing.height.default}", padding: "{spacing.inline}"}
  button-primary-hover-dark: {backgroundColor: "rgba(255, 255, 255, 0.80)"}
  button-secondary-dark: {backgroundColor: "{colors.dark.secondary}", textColor: "{colors.dark.text}", typography: "{typography.ui-base}", rounded: "{rounded.lg}", height: "{spacing.height.default}"}
  input-dark: {backgroundColor: "{colors.dark.input}", textColor: "{colors.dark.text}", typography: "{typography.ui-base}", rounded: "{rounded.lg}", height: "{spacing.height.form}"}
  input-focused-dark: {backgroundColor: "{colors.dark.input-focused}"}
  navigation-item-dark: {textColor: "{colors.dark.text}", typography: "{typography.ui-base}", rounded: "{rounded.lg}", height: "{spacing.height.lg}"}
  navigation-item-hover-dark: {backgroundColor: "{colors.dark.hover}"}
  navigation-item-selected-dark: {backgroundColor: "{colors.dark.selected}"}
  card-dark: {backgroundColor: "{colors.dark.card}", textColor: "{colors.dark.text}", typography: "{typography.ui-reading}", rounded: "{rounded.xl}", padding: "{spacing.panel}"}
  card-selected-dark: {backgroundColor: "{colors.dark.card-selected}"}
  approval-card-dark: {backgroundColor: "{colors.dark.popover}", textColor: "{colors.dark.text}", typography: "{typography.ui-base}", rounded: "{rounded.2xl}", padding: "{spacing.compact}"}
  approval-option-hover-dark: {backgroundColor: "{colors.dark.hover}"}
  approval-option-selected-dark: {backgroundColor: "{colors.dark.selected}"}
  approval-waiting-dark: {backgroundColor: "{colors.dark.confirmation}", textColor: "{colors.dark.on-confirmation}", typography: "{typography.ui-xs}"}
  approval-confirm-dark: {backgroundColor: "{colors.dark.brand}", textColor: "{colors.dark.text-inverse}", rounded: "{rounded.lg}", height: "{spacing.height.lg}"}
---

# Juscite 设计规范

## Overview

Juscite 面向长期办案和团队工作。宽桌面打开四列，依次是功能栏、聊天与项目、主对话、右侧面板。五六十项能力统一从功能栏的应用抽屉找。用户可以留在主对话的原阅读位置，在右侧继续追问、核对材料或预览产物。

**v3 · 2026-11-28。** 本版接续 Juscite v2（`ba6da2a2`）。视觉采用 ZCode 的现代简约基调，以 Codex 的正文留白、底部输入区和按需显示的工具区做细节参照。浅深色、字阶、密度、形状、层级和动效以 ZCode v4.0.0 的主题与组件规范为底，固定在 `a4b4445141eb`。字体采用 MiSans 补足中文，品牌沿用 Juscite 原标。已观察到本机 Windows ZCode `4.0.0.10870` 的浅色任务侧栏、正文、输入区和窄右栏启动页。该安装包的确切源码提交和深色实机样式为 `UNKNOWN`。[ZCode 设计规范](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/DESIGN.md) · [ZCode 双主题源码](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/packages/ui/src/styles.css#L636)

四列次序以用户标注的 Codex 截图为准。右侧对话、标签切换和键盘交互取 ZCode。WorkBuddy 5.11.3 的归档走查帧提供「打开浏览器」「查看文件」等通用任务表达。Mike 的项目工作区、文档面板和引用出处用于细化律师工作流。Juscite 用项目、文书、法规和证据组织入口，案件、产物、手机连接、审批和 DSH 插件沿用各自的产品约定。[UI 方向终版](internal/UI-ALIGNMENT-DRAFT-20261126.md) · [UI 轮票面](internal/UI-WAVE-TICKETS-20261127.md) · [WorkBuddy 右栏走查](internal/UI-REFS-20261125/走查-WorkBuddy/21-workspace-rightpanel.png) · [Mike 项目与材料](https://github.com/open-legal-products/mike/blob/7a1e16eafdd57cba0421ef4c046a0cf7b9221600/README.md#features)

## Colors

浅色和深色分别使用 `colors.light` 和 `colors.dark`。设置保留「跟随系统」「浅色」「深色」，首次使用取 Zai Dark，显式设置优先。Juscite 通过现有 `<html data-theme>` 和 `color-scheme` 切换，同一组件两套主题用同一语义。头部令牌的 alpha 是底材的一部分，使用半透明色时先确认其下方承载面。[ZCode 主题切换](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/packages/ui/src/useTheme.ts#L58)

| 角色 | 使用规则 |
| --- | --- |
| `background`、`background-alt`、`background-win-alt` | 阅读与工作区帧用 `background`。macOS 窗口外沿用 `background-alt`，Windows、Linux 和宽屏 Web 用 `background-win-alt`。 |
| `sidebar`、`header`、`panel` | 只给侧栏、标题区和需要单独着底的结构面。会话与右侧面板的大面积底按 Layout 的独立帧规则。 |
| `surface`、`surface-hover`、`card`、`card-selected` | 弱承载面、弱承载面的交互悬停、标准卡、当前卡。选中卡仍保留可见勾选或当前项标记。 |
| `popover`、`popover-header`、`menu`、`menu-hover` | 弹窗或浮层底、浮层头、菜单底、菜单项高亮。卡边和浮层边用 `border`。 |
| `input`、`input-focused`、`input-border*` | 字段和组合输入壳专用。常态、悬停、焦点依次用同名边线，焦点同时换 `input-focused`。 |
| `text`、`text-muted`、`text-faint`、`text-inverse` | 主阅读文字、说明和次级标签、占位与弱元信息、反色填充上的文字。金额、期限、审批动作与出错原因用主文字或对应的状态文字。 |
| `primary`、`primary-foreground`、`brand`、`secondary` | 浅色黑底白字、深色白底黑字。主动作使用成对的主色令牌，品牌强调同黑白体系，次按钮用中性底。标题和大面积内容使用各自的结构色。 |
| `hover`、`selected`、`tab`、`tab-active` | 交互悬停与持续选中各有角色。工作区右栏标签按透明、悬停、选中的顺序呈现，`tab` 和 `tab-active` 供确有独立标签底的控件使用。选中项悬停时保持选中色。 |
| `accent-surface`、`icon-blue`、`resize-handle` | 淡蓝底用于弱提示。浏览器式链接及有明确含义的蓝图标用 `icon-blue`。桌面拖动线用专属 Sky 色。普通链接沿用正文并加下划线。 |
| `success`、`warning`、`danger` 及其 `on-*`、`*-surface` | 实色用于图标、明确的语义动作或状态点。标签和通知条用 `*-surface` 搭配 `on-*-surface`。状态随文字一起出现。 |
| `confirmation`、`on-confirmation`、`progress-surface`、`on-progress-surface` | 等待用户审批、回答或确认时统一使用绿色等待标签，标签正文写明「等待确认」。在后台确实推进的步骤才用进度配色。 |
| `diff-added`、`diff-removed` 及对应文字 | 只用于行级新增和删除标记。变更正文仍用阅读文字色，同时保留增删符号。 |
| `tag`、`tooltip`、`tooltip-text`、`toast` | 标记与行内代码用 `tag`。悬浮说明使用成对的提示色。Toast 用 `toast`，按共享组件以 60% 底材配合背景模糊。 |
| `find-highlight`、`find-highlight-active` | 页内查找的全部命中和当前命中各用一档。原生文本选区由系统绘制。 |
| `skill-*`、`file-*`、`user-bubble` | 技能、文件引用各自使用对应的底、悬停和文字。用户消息用专属中性气泡底，助手正文直接放在阅读面上。 |

现有 CSS 消费名按下面的角色接入两套主题。普通控件取本页定义的角色。组件所需的专属状态写在 Components。

| Juscite 消费名 | 本版角色 |
| --- | --- |
| `--ds-bg-main`、`--ds-bg-canvas`、`--ds-bg-sidebar` | `background`、`background`、`sidebar`。平台窗口外层使用平台背景。 |
| `--ds-surface-card`、`--ds-surface-elevated`、`--ds-surface-subtle`、`--ds-surface-hover` | `card`、`popover`、`surface`、`surface-hover`。 |
| `--ds-text`、`--ds-text-muted`、`--ds-text-faint` | `text`、`text-muted`、`text-faint`。占位对应 `text-faint`。 |
| `--ds-border`、`--ds-border-muted`、`--ds-border-strong` | `border`、半强度 `border`、`border-hover`。半强度用于轻分隔。 |
| `--ds-accent`、`--ds-accent-soft`、`--ds-bubble-user` | `brand`、`accent-surface`、`user-bubble`。主按钮按成对主色。 |
| `--ds-success`、`--ds-warning-soft`、`--ds-danger` 及其同族 | 成对的成功、警告、危险颜色。等待标签和 Diff 各用自己的角色。 |

**可读性按实际组合检查。** 在浅深色、叠色和系统高对比模式下检查文字、图标、选中及键盘焦点。出现含混时，按 ZCode 角色提升到更清楚的前景、边线或系统焦点样式。查看警告和结果时文字始终可见。对比度无固定的项目验收比值。[ZCode 的无障碍与主题规则](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/DESIGN.md#L633) · [Material 色彩角色配对](https://m3.material.io/styles/color/the-color-system/)

## Typography

界面用 MiSans，常用中文及拉丁字符由主字体渲染，缺字回退到 MiSans L3 Regular，再按平台回退。稿件、案卷和文书仍按原件的字体与版式显示。路径、快捷键、编号对齐和代码使用等宽。字体设置只更新基准字号，默认 14px。常规字阶随基准加减，行距比例和字重按角色，窗口、图标和间距维持原尺寸。简体中文界面标记 `zh-CN`。渲染、输入、检索原值和复制分别保住人名、地名、条号和异体字的原始字符。[ZCode 字阶规范](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/DESIGN.md#L263) · [MiSans 生僻字支持](https://hyperos.mi.com/font/zh/rare-word/)

MiSans 允许免费商用和按协议随软件嵌入。随包交付用官方原始文件，在应用内标注字体来源并保留随包版权及许可。备选用 Inter、Noto Sans CJK SC 和遍黑体，遵循各自的 OFL。实际字形测试用 `𠮷`、`𪀋`、`𰻝` 和案号混排，另检验字体栈遇到缺字时的回退。当前字体选择为目标，现行壳仍使用自身样式。[MiSans 许可与使用说明](https://hyperos.mi.com/font/zh/faq/) · [Inter 许可](https://github.com/rsms/inter/blob/master/LICENSE.txt) · [Noto CJK 许可](https://github.com/notofonts/noto-cjk/blob/main/Sans/LICENSE) · [遍黑体许可](https://github.com/Fitzgerald-Porthmouth-Koenigsegg/Plangothic_Project/blob/main/LICENSE-OFL.txt)

| 字阶 | 默认尺寸及用途 |
| --- | --- |
| `ui-base` / `ui-label` / `ui-reading` | 都是 14px。按钮、导航、普通正文用常规。表单标签和卡标题用 500。正文持续阅读区用 1.625 行高。 |
| `ui-xl` / `ui-lg` | 基准 +4 / +2，默认 18 / 16px。用于 Markdown 一级和二级标题、阅读区同级标题。Markdown 三级至六级用 14px，字重依次 600、600、500、400。 |
| `ui-caption` / `ui-sm` / `ui-xs` | 基准 -1 / -2 / -4，默认 13 / 12 / 10px。依次用于紧凑说明、辅助文字及提示、徽章或计数。关乎操作结果的说明使用普通正文档。 |
| `ui-settings-title` / `ui-settings-title-lg` | 仅设置页顶标题，基准 +10 / +16。低于 `lg` 为 24px / 32px 行高，自 `lg` 起 30px / 36px。 |
| `mono-code` / `mobile-input-safe` | 代码块默认 14px，代码、Diff 和终端内容可用各自字号。行内代码用 12px 界面档和等宽字族。窄 Web 的 iOS 可编辑字段固定 16px。 |
| `workflow-axis` | 基准 -5，默认 9px，仅用于工作流图轴刻度、通道码和图轴单位。 |

助手和用户消息均用 `ui-reading`，显式强调用 600。默认字距不压缩。案号、条号保留原文，表格同列数字用等宽数字，小数和金额沿用来源精度。PDF、Word 和模板预览按原件排版，周边导航、编辑控件和说明采用上述字阶。

## Layout

**桌面展开四列。** 左边两列负责切换和找任务，右边两列负责当前任务。会话头留在主对话内，右栏独立管理标签。右栏收起后主区填满余宽，展开与收起用同一个入口，随开合由会话头移到右栏标题区。

```text
功能栏   │ 聊天与项目         │ 主对话             │ 右侧标签面板
工作台   │ 新聊天             │ 会话头             │ 侧边对话、文件
应用入口 │ 主动式机器人预留位 │ 正文或当前工作页   │ 浏览器、产物
手机连接 │ 项目及其聊天列表   │ 底部输入区         │ 当前标签内容
```

功能入口和项目列表各自显示当前项。主对话和右栏各自滚动，右栏切换标签、提问或查看材料时保留主对话的草稿与阅读位置。长任务标题可截断并能查看全名，审批摘要、案号、金额和实际错误允许换行。[ZCode 工作区面板规范](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/docs/design/workspace-independent-panels.md#L11)

| 尺寸 | 用途 |
| --- | --- |
| 4 / 8 / 12 / 16 / 20 / 24px | 4 是基网格和同组紧间距，8 是图标与正文间距及紧控件横距，12 是密列表、审批卡和输入舱内距，16 是标准卡和对话框内距，20 和 24 用于外层分节。弹层菜单内距 4、选项间隔 2px。 |
| 1px / 0.5px | 标准容器和输入描边 1px，主对话输入舱边线 0.5px。 |
| 20 / 24 / 28 / 32 / 36px | 20 仅极密辅助项，24 为小控件，28 为默认按钮和紧凑字段，32 为侧栏入口、大按钮及工具条筛选，36 为普通表单。触屏可扩大命中区或换可达的等效控件。 |
| 10 / 12 / 14 / 16 / 20 / 24px | 10、12、14 分别配极小、小和默认紧凑按钮里的图标，普通导航和工具图标 16。20、24 用在功能入口图标位。线图标沿用 Lucide 的默认线宽和 `currentColor`。 |
| 6 / 4 / 3 / 2px | Windows 工作区外沿 6，Linux 外沿 4。侧栏分割热区 4、右栏 3。桌面悬停、焦点或拖动显示 2px Sky 指示，宽屏 Web 用 `text-faint` 的 50% 绘制。分割条可键盘操作，触屏覆盖面板不显示拖条。 |
| 48px / 256px | 第一列固定 48px，横向各留 8px，入口为 32px 方形按钮。第二列默认 256px，在 224–384px 范围内拖动，受主区与右栏最小宽度限制。这两列使用 Juscite 四列排布值。 |
| 32rem / 48rem | 桌面应用抽屉首选 32rem，视窗较窄时缩到可用宽度。主对话和输入区共用居中的 48rem 最大版心，随主区宽度缩进。 |
| 480px / 320px / 45% | 并排时主区至少 480px，右栏至少 320px。右栏首次并排开启取两区可用宽度的 45%，在这两个约束内保持用户的拖动偏好。关闭释放空间，恢复时复用当前工作区标签。 |
| 右栏容器 36rem / 24rem | 启动页低于 36rem 单列，自 36rem 起双列，行距 4px、列距 32px。文件面板小于 24rem 进入紧凑浏览，在树和当前预览间切换。 |

宽度断点沿用 ZCode 的 40 / 48 / 64 / 80 / 96rem，依次用于小窗弹层和动作换行、表单加列、桌面工具栏、复杂内容排布和宽屏版心。桌面宽度自 80rem 起，首次打开工作区默认展开四列，右栏在没有活动标签时显示启动页。已有开合和宽度偏好优先。

四列放不下时，先把第二列收进项目抽屉。主对话和右栏仍无法并排时，右栏进入覆盖式显示，关闭后回原触发点。按扣除功能栏、分隔条和边距后的实际宽度判定。窗口重新放宽时恢复此前偏好，临时收起不覆盖用户选择。同一时间只打开一个覆盖层。分隔条可聚焦，方向键调整宽度，有可读名称。手机与低于 40rem 的窄 Web 使用单列与覆盖抽屉，窄桌面继续使用桌面窗控。空间不足时先收起快捷提示和低频操作。「侧边对话」「发送」「确认」「关闭」始终有可达入口。Windows、Linux 窗控跟随最右侧标题栏。macOS 使用原生红绿灯。[ZCode 响应式规则](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/DESIGN.md#L603) · [右栏初始比率](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/packages/ui/src/app-shell/sidePaneLayout.ts#L1) · [启动页容器断点](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/packages/ui/src/app-shell/AnimatedSidePanePanel.tsx#L831)

## Elevation & Depth

阴影使用同一中性层级，两套主题依靠独立的面色和描边区分。浮层拥有自己的层级，键盘焦点和菜单滚动保留原阴影。被动提示让位于菜单和选择器。

| 层级 | 浅色 | 深色 |
| --- | --- | --- |
| 基底、侧栏、会话帧、普通卡片 | `none` | `none` |
| 审批卡 · `shadow-xs` | `0 1px 2px 0 rgb(0 0 0 / 5%)` | 同浅色 |
| 菜单、独立弹层、对话框 · `shadow-md` | `0 4px 6px -1px rgb(0 0 0 / 10%), 0 2px 4px -2px rgb(0 0 0 / 10%)` | 同浅色 |
| Toast 等独立提醒 · `shadow-lg` | `0 10px 15px -3px rgb(0 0 0 / 10%), 0 4px 6px -4px rgb(0 0 0 / 10%)` | 同浅色 |
| 主输入舱 | `0 1px 3px rgb(0 0 0 / 4%), 0 6px 18px rgb(0 0 0 / 4%)` | 透明阴影 |
| 输入舱状态浮层 | `0 4px 20px rgb(0 0 0 / 8%)` | 同浅色 |

普通内容用实底和边线，主输入舱也用实底。系统减少透明度、高对比或强制色启用时，叠层换实底、去模糊，并保留文字、边线和可见焦点。[ZCode 层级规则](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/DESIGN.md#L574) · [Tailwind 4.2.2 阴影令牌](https://github.com/tailwindlabs/tailwindcss/blob/v4.2.2/packages/tailwindcss/theme.css#L405)

## Shapes

形状随可见容器的嵌套递减。首层卡、用户气泡和组合输入为 `xl`（12px），后续嵌套依次 `lg`（8px）、`md`（6px）、`sm`（4px），同层同档。标准独立控件以及处于 `xl` 及以上容器内的控件用 8px，处于 8px 容器内用 6px，处于 6 或 4px 容器内用 4px。透明布局包装和工作区帧不计层级。

- 主对话输入舱、审批卡、Toast、状态浮层、对话框用 `2xl`（16px）。对话框内的第一层可见内容仍从 12px 起。附件预览外框用 12px。
- 菜单和选择弹层外框用 8px，菜单行用 6px，行内控件用 4px。子菜单独立从 8px 起。连体控件的接合边用 0px，外角仍按普通控件归档。圆形按钮、圆形点和真正的胶囊才用 `full`。
- 工作区面板外角在 Windows 为 6px，Linux 和宽屏 Web 为 12px。macOS 26 及以上为 12px，较早或版本未知为 6px。窗口触及平台外边沿时尊重原生裁切。分割线两端内缩相邻帧的圆角，侧栏竖线在 Windows 内缩 12px、Linux 内缩 16px。[ZCode 圆角规范](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/DESIGN.md#L374) · [平台面板尺寸](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/docs/design/workspace-independent-panels.md#L7)
- 品牌识别沿用 Juscite 原图形。上撇留原斜势，横底左端以小圆弧收成卷宗卷口。标题栏和列表在 16–32px 用加厚底线的小图形，浅底用黑版，深底用反白。品牌上色版取 Juscite 蓝 `#356DB2`，App 图标用蓝底反白，Windows 应用图标读对应尺寸帧。文字标已转曲，中文用 MiSans Semibold，英文用 MiSans Demibold。图文组合取归档母版。[商标母版与应用效果](../../juscite-trademark-2026-11-06-wordmark-oneline/2026-11-29-logo-applications/README.md)

## Motion & Micro-interaction

| 场景 | 时长和缓动 | 规则 |
| --- | --- | --- |
| 控件颜色 | 150ms，`cubic-bezier(0.4, 0, 0.2, 1)` | 按钮、导航、输入、交互卡和审批选项只过渡颜色属性。键盘焦点立刻可见。 |
| 菜单和对话框 | 100ms，`ease` | 入退场淡入淡出并在 95% 和 100% 之间缩放，菜单可沿锚点进出 8px。 |
| 流式块入场 | 260ms，`cubic-bezier(0.16, 1, 0.3, 1)` | 流式块使用短淡入。 |
| 词或字显影 | 300ms，`ease-out` | 首帧占满最终位置，只改变透明度。标记与文字同步。 |
| 工具历史收起 | 300ms，`ease-in-out` | 用于完成后确需收起的历史。列表滚动、拖动分栏和提交审批即时响应。 |
| 减弱动效 | 0ms | `prefers-reduced-motion` 下直接显示最终状态和完整信息。 |

让悬停和选中停在各自的行上。滚动时保留阅读位置，持续任务依靠状态文字和实际进度表达。进度未知时显示正在做的事。现行玻璃追光、弹簧滑板、控件按压缩放和装饰呼吸轨待对齐。动效时长随上游组件角色走，原 U8 的 220ms 保留在票面记录。[ZCode 动效规则](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/DESIGN.md#L592) · [ZCode 流式与减弱动效](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/packages/ui/src/styles.css#L1199) · [U8](https://github.com/laubeing-droid/juscite/issues/157)

## Voice & Content Strategy

语气直接、克制。入口用用户手里的事命名，例如「新聊天」「查看文件」「查找法规」「下载证据清单」。顶层只有必要的导航文字。少见的设置和工具在相应任务处展开。公开名称统一用「侧边对话」，消息操作写「在侧边对话中提问」，对应 U2 票面的辅助对话。同一对象在导航、标签和操作反馈中保持同名。列表图标服务识别，数字只在表示真实顺序、数量或进度时出现。中文短按钮用动词，英文用句首大写。删去欢迎套话、夸张承诺、装饰性标签和连续感叹号。

- 空态说明缺少什么以及能做什么，例如「暂无产物。任务生成图表或文书后会出现在这里」。暂无结果、服务不可用、未开始各有独立文案。
- 处理中讲清当前步骤，完成时给结果，失败时说明可见原因及可执行的恢复动作。用户可以取消、重试或换输入时才显示相应动作。
- 审批请求写明哪项操作、相关文件或其他对象及可见影响。状态用「等待确认」「已允许」「已拒绝」「请求失败」。自动化运行记录说明错过的运行是否会补跑，按既有 U9 边界用「错过的运行不保证补跑」。
- 长标签和错误支持换行。列表空间紧时可截断次要文字，完整名称可由键盘与辅助技术取得。表格日期用 `YYYY-MM-DD`，有时效要求时附时间与时区。相对时间同时可查绝对时间。

## Components

### 通用组件的五种状态

机器令牌的组件后缀 `-light` / `-dark` 只选择主题。以下边线、组合、焦点和禁用规则作用于两套主题。焦点使用控件自己的边线、高亮或系统 `outline: auto`，以看到实际键盘位置为准。深色和强制色下，选中标记、文本和焦点继续可见。禁用项保持原顺序与尺寸，语义用原生 `disabled` 或需要继续可聚焦时用 `aria-disabled`，同时屏蔽提交。全局焦点重置不得抹掉局部提示。[ZCode 按钮](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/packages/ui/src/components/ui/button.tsx#L9) · [ZCode 输入](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/packages/ui/src/components/ui/input.tsx#L6) · [ZCode 卡组件](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/packages/ui/src/components/ui/card.tsx#L5) · [Vercel 键盘和表单规则](https://github.com/vercel-labs/web-interface-guidelines/blob/main/AGENTS.md)

| 组件 | 默认 | 悬停 | 选中 | 焦点 | 禁用 |
| --- | --- | --- | --- | --- | --- |
| 按钮 | 主按钮用成对主色。次按钮 `secondary`。线框按钮透明配 `border`。幽灵按钮透明。普通高度 28px，横距 8px，默认图文距 4px。 | 主色与次色底分别取原色 80%。线框用 `border-hover` 加 50% `input`。幽灵用 `hover`。语义色按钮用原色 90%。 | 切换钮和展开入口保留 `selected` 或该变体的展开底与选中语义。单次动作在执行后显示结果。 | 键盘可辨认当前按钮，原变体的底色保留。回车和空格触发当前可用动作。 | 按钮自身 50% 不透明度，悬停与触发停止。原因放在关联说明。提交中保留动作标签并显示进行状态。 |
| 输入框 | `input` + `input-border` + `text`，占位用 `text-faint`。普通 36px。内联 28px，工具栏 32px。普通横距 12px，内联 8px。 | 边线用 `input-border-hover`，输入底保留。 | 输入的字使用原生选区。选择器显示当前值，选项用勾或单选标识。 | `input-focused` + `input-border-focused`。标签与错误可关联。组合输入以外壳表达焦点，内部值保持可编辑和可粘贴。 | 50% 不透明度，编辑与提交停用。只读状态保留正常文字及复制能力。 |
| 导航项 | 幽灵行，高 32px，左对齐，图标 16px、距正文 8px，列表行与上下文菜单独立。 | 一级命令和标签用 `hover`。任务行可用 `surface-hover`。 | `selected` 持续显示并用 `aria-current`、`aria-pressed` 或 `aria-selected` 暴露对应语义。打开右侧工具的动作行保持瞬时动作形态。 | 所在行有可见焦点，Tab 顺序按屏幕布局，标签组可用方向键切换。 | 保留行高，导航文字减弱，触发停止。当前视图、可用入口与禁用原因用文字说明。 |
| 卡片 | 标准 `card` + `border`、12px、16px 内距和 16px 内容间隙。紧凑卡间隙和内距 12px。 | 仅交互卡使用 `surface-hover` 或较强边线，保留位置与尺寸。 | `card-selected` 配可见的勾选或当前项标记。 | 可点击区域显示焦点，内部多个动作分别可达。纯阅读卡只在内含控件上显示焦点。 | 保留可读卡体和原因，仅禁用依赖不可用条件的动作。 |
| 审批卡 | 16px 圆角、`popover`、1px `border`、最轻阴影、内距 12px。标题与说明为 14px。等待用成对的 `confirmation` 标签。 | 仅操作选项用 `hover`。确认按钮按主按钮的 80% 悬停规则。 | 选项行用 `selected`，勾或序位强化位置，保留所选动作文字。 | 方向键移动选项，焦点高亮可见。焦点或选中本身保持等待。同一确认按钮执行明确选择。 | 提交中禁用选项、确认及重复触发。保留请求内容和已选项。已决只显示结果。失败靠错误文字及可用恢复动作。 |

输入出错时使用语义边线和近邻错误文字，带 `aria-invalid`。首次编辑后失焦或提交时校验，提交有错时焦点到首错，校验通过清除文案。键盘交互尊重中文输入法的组合输入。可取消的浮层支持 Esc 并回到触发点，焦点不得藏在粘性头尾后面。

### 对话、审批与浮层

- **对话。** 助手内容直接排在会话帧上，用户消息靠右，以 12px 中性气泡承载。代码、Diff、表格可在卡内横向滚动。消息动作在悬停及键盘聚焦时同样可达。主输入舱「编辑区、附件和模型工具、发送」共用一个 16px 外壳。外壳内距与纵向间隔均为 12px，原生键盘编辑保持正常。附件与技能引用用对应实体角色。简短工具摘要用弱底，报错或完成以文字说明。[ZCode 主输入舱](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/packages/ui/src/prompt-editor/ChatPromptEditor.tsx#L419)
- **审批。** 对齐 ZCode 的「请求内容、处理选项、确认」顺序。选项行圆角 12px，横向内距 12px、纵向 8px、间隔 12px，选项内容可换行。主按钮高 32px，用黑白主色。允许和拒绝仍经同一 `ApprovalGate`，待审批详情可通过 `approval.detail` 查看。只在实际确认时提交明确选项，结果由宿主返回。等待态和成功态的标签文字分别表达事实，失败用 `on-danger-surface` 配错误条。追问复用等待处理方式和字段样式。[ZCode 权限卡结构](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/packages/ui/src/PermissionDialog.tsx#L893) · [选项、键盘与提交](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/packages/ui/src/PermissionDialog.tsx#L1020)
- **菜单、提示与确认。** 下拉和右键菜单行高至少 28px，左右 8px、上下 4px、行内间隔 8px。悬停和键盘高亮共享 `menu-hover`，选中用勾或单选记号，禁用用 `text-faint`。提示说明 12px、快捷键 10px，避开正在操作的选项。确认弹窗主按钮用主色，次按钮取消，风险通过标题和动作原词说清。[ZCode 菜单](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/packages/ui/src/components/ui/dropdown-menu.tsx#L33) · [ZCode 二次确认](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/docs/design/confirm-dialog-primary-action.md#L7)

### 四列工作台、侧边对话和产物

- **第一列 · 功能栏。** 放工作台、应用、自动化、插件管理这些稳定入口，一级入口最多七项。「应用」打开应用抽屉。自动化打开主区正式视图，插件管理打开右栏对应页。「手机连接」放底部独立位，对应标注图里额度圈的位置，采用手机线图标和可读标签。设置保留在底部。[U6、U7、U9](internal/UI-WAVE-TICKETS-20261127.md)
- **第二列 · 聊天与项目。** 顶部固定「新聊天」，点击直接开主对话。其下位置为未来的「主动式机器人」预留，能力可用时显示入口。再下方是「项目」标题和各项目的聊天列表，保留分组、查找、置顶和归档。业务功能入口都在第一列。后台活动放在所属项目或机器人入口旁，状态只在有内容时出现。[U6、U9](internal/UI-WAVE-TICKETS-20261127.md)
- **第三列 · 主对话。** 会话头显示当前聊天和项目，正文留出连续阅读空间，输入区固定在该列底部。会话头保留侧边对话入口。流式消息只在已跟随会话末尾时自动滚动。用户向上阅读时显示「回到最新」，后台更新保持焦点和阅读位置。业务概览等正式视图从应用进入，同样复用主区帧。
- **第四列 · 右侧面板。** 标签栏提供总览、新标签页和收起。标签间距 4px，按每个标签至少 60px 预算溢出，关闭键在选中、悬停和焦点进入时可达，空间不足时渐隐标题，辅助技术仍能读取全名。启动页把侧边对话列在第一个可用项，其后是文件、浏览器、产物，再列可用的插件面。工作区范围内保留打开的标签，重启后从初始界面开始。产品启用的面板才显示入口。[UI 轮 U1–U7](internal/UI-WAVE-TICKETS-20261127.md) · [ZCode 标签栏](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/docs/design/workspace-independent-panels.md#L40)
- **侧边对话。** 会话头「侧边对话」直接打开空白子会话。消息操作「在侧边对话中提问」带入用户选中的消息引用。子会话使用右栏的普通标签，以项目与父会话标识确定引用范围，同一主会话的多个子会话按开启顺序显示。它和主对话共用阅读及输入组件，独立保留草稿。附带主会话上下文由既有开关控制。收起面板保留打开的标签，关闭标签清理当前引用作用域，用户可把子会话转为主任务。[U2](internal/UI-WAVE-TICKETS-20261127.md) · [现有侧边对话链](../shell-source/src/renderer/src/store/chat-store-side-actions.ts#L303)
- **文件和浏览器。** 文件用目录树和同栏预览，按文件类型显示，法律文书预览提供页码锚点。浏览器空态给「打开浏览器」，以票面的人用浏览为范围。[U4、U5](internal/UI-WAVE-TICKETS-20261127.md) · [ZCode 源码拆解](internal/ZCODE-SOURCE-TEARDOWN-20261126.md)
- **产物。** 右侧有固定「产物」入口。计算报告、文书、图表、审查发现、证据清单和巡检报告以实际文件名或标题成行，按当前工作区来源显示。卡片承载预览与下载，消息里用紧凑指向入口。加载、失败和空结果复用同一组件骨架。[产物栏裁定](internal/UI-ALIGNMENT-DRAFT-20261126.md) · [U3](internal/UI-WAVE-TICKETS-20261127.md)

### 应用抽屉

抽屉在第一列「应用」图标旁展开。桌面优先覆盖第二列，保持主对话和右栏的滚动、草稿与活动标签。窄屏用同一抽屉内容覆盖主区，关闭回到开启位置。

| 部位 | 规则 |
| --- | --- |
| 搜索 | 顶部是 36px「搜索应用」输入，按显示名和常用叫法筛选，例如用「算利息」找到金额计算。搜索范围是应用入口。输入框聚焦后可直接打字，方向键选项，回车打开当前选项，Esc 返回。输入法组字时由输入法处理回车和 Esc。 |
| 常用项 | 搜索下方展示用户固定的应用和近期使用。两组各显示最多六项，重复项优先保留在固定组。固定项按用户排序，近期按最近打开时间倒序。空组省去标题。鼠标和键盘共用固定、取消固定和排序动作。 |
| 分类 | 案件与项目、文书与合同、法规与研究、期限与金额、材料与脱敏、知识与资料、交付物、主动服务。仅显示有可用入口的组。终端等高级工具单独折叠。 |
| 应用行 | 最小高 32px，16px 线图标、8px 图文间距，名称取具体动作或成果。确需解释时加一行说明。使用既有导航行的默认、悬停、焦点和选中样式。只给已有入口显示可用或禁用状态及其实际原因。 |
| 打开位置 | 文书工作页、自动化等完整流程进第三列。侧边对话、独立预览、文件和产物进第四列。针对当前项目的入口清楚显示项目。成功打开后收起抽屉，返回时继续原有项目。 |
| 能力来源 | 宿主聚合已可用的内置页面和 DSH 声明，按工作区和可用性显示。打开前使用当前工作区权限，失效时就地说明。应用抽屉复用现有导航、面板与审批链，安装由已有插件管理入口负责。 |

用 60 条合成应用数据核对搜索、分组、常用项去重、键盘顺序和打开位置。第一列宽度及一级入口数量保持稳定。高频找入口走抽屉，当前对象的复核、出域和审批留在原任务，全局配置进设置。60 个用户动作及出处另见功能图谱。[功能图谱](internal/FRONTEND-CAPABILITY-MAP-20261128.md) · [Juscite 功能域](internal/FEATURE-MODULE-REGISTRY.md#L15) · [U6/U7](internal/UI-WAVE-TICKETS-20261127.md)

### 律师业务特化

表中规则适用于具备相关数据和能力的界面。应用抽屉负责找到能力，界面回到项目、材料和具体任务。Mike 的项目页将材料、会话和表格审查组织在同一项目下，引用区提供来源、页位和核对状态。Juscite 借用这种组织方式，字段和结论取自 Juscite 现有链路。[Mike 项目工作区](https://github.com/open-legal-products/mike/blob/7a1e16eafdd57cba0421ef4c046a0cf7b9221600/frontend/src/app/components/projects/ProjectWorkspace.tsx#L741) · [Mike 文档页签](https://github.com/open-legal-products/mike/blob/7a1e16eafdd57cba0421ef4c046a0cf7b9221600/frontend/src/app/components/projects/ProjectDocumentTabs.tsx#L38) · [Mike 引用定位](https://github.com/open-legal-products/mike/blob/7a1e16eafdd57cba0421ef4c046a0cf7b9221600/frontend/src/app/components/assistant/message/CitationSources.tsx#L28)

| 业务 | 界面规则 |
| --- | --- |
| 项目与材料范围 | 在主会话头显示所属项目，未归属时明确显示。输入区列出本次携带的材料，输出卡继承来源项目与任务。重名文件以项目、路径或版本的实际字段区分。切换项目后用新范围重新选择引用材料。 |
| 法规、裁判与材料引用 | 正文引文可在第四列核对。卡先显示类别、名称与来源，再显示已有的条号、页段、版本或时点。能定位时打开原文位置，定位或核对依据缺失时显示「待核对」。引用原文与助手表述在视觉上有明确标签。 |
| 材料与证据 | 文件树和预览标题同显所属项目。证据列表可从实际出处回到材料页、段或文件。扫描或结构化识别有待复核字段时在原位置标注。合规与脱敏面标明当前项是原件还是脱敏副本，以及是否需要人工复核。 |
| 文书、合同及交付 | 预览中显示文书标题、版本与来源任务。合同审查结果先给具体条款位置、问题与建议，有修订能力的面板提供预览。导出时明确所选版本和文件格式。发现字段缺失时就近显示。 |
| 期限和金额 | 结果与计算依据同屏。展开项用实际数据列出起算事件、日期、规则版本、输入、币种或分段。缺关键事实时写明缺哪一项，并保留核对入口。 |
| 审批与外部动作 | 审批卡在确认前展示实际动作、对象、范围和可用的去向。决定绑定原请求和工作区。对象、授权或范围变化后回到发起处重核。宿主返回决定时才能显示「已允许」或「已拒绝」。执行与人工决定分别显示对应状态。 |
| 主动式机器人 | 第二列入口是用户查看发现和回原任务的地方。每项发现展示项目、时间、发生了什么及下一步。最后一次执行、待处理、已处理与未执行保持独立状态，并保留 U9 的补跑边界。 |

以上是界面呈现规则。案件独立管理面、主动式机器人的上架和通知接线，以各自票面为准。测试用合成材料。[Juscite 功能登记单](internal/FEATURE-MODULE-REGISTRY.md) · [产物、文件和自动化票面](internal/UI-WAVE-TICKETS-20261127.md)

### 宿主组合与插件

按钮、输入、侧栏行、正文卡和弹层复用宿主组件。复杂面采用头部、内容和操作区的组合。变化用明确的组件变体。状态放在拥有该控件的会话、面板或宿主，组件消费既有 props 与动作回调。主题和密度通过 `ds-*` 传播到知识库及其他插件 UI。已有五族 slot 使用原注入合同，壳主管框架和交互。

2026-12-04 #138：既有五族保留，增 sidebar.identity 通用身份呈现点；数据与资料表单由
workspace 插件拥有。设置顶部标签通过 sidebar.pages 的 settingsTab 声明承接插件设置，
与模型、外观、快捷键等现有设置保持同一页面；应用型注册跨会话保留，卸载插件时清除。

| 注入位 | 宿主界面 |
| --- | --- |
| `conversation.session.header.actions` | 会话头工具行中的动作和受控弹层。 |
| `tool.call.toolview` | 工具卡内容区按工具名挂载，外框与展开操作归宿主。 |
| `sidebar.pages` | 功能栏及应用抽屉中的插件入口与内容面。U6 的导航槽走 DSH 宿主。 |
| `conversation.input.activity` | 输入区工具行与动作菜单内的入口。 |
| `approval.detail` | 待审批时可见的只读详情，决策和状态由宿主管理。 |

插件组件消费宿主提供的上下文、语言与回调，出错时由该槽位显示简短状态。插件页复用宿主字号、菜单、卡、字段和焦点规则。令牌缺失在宿主统一修，避免每个插件带一套裸值兜底。插件管理服务已装的 DSH 插件，安装仍用现有渠道准入和审批。档案里的 DSH 设计稿供核对槽位与内容结构。[Juscite Slot 清单](../shell-source/src/renderer/src/slots/slot-registry.ts#L17) · [Slot 渲染](../shell-source/src/renderer/src/slots/SlotOutlet.tsx) · [DSH 设计资产](ui-assets-dsh/DESIGN.md)

## Do's and Don'ts

- 新页面先放进现有会话帧、右侧面板或正式的主区视图，复用对应组件和状态。每个区域明确一个主动作。关闭、返回、取消和提交在键盘上都能到达。
- 颜色集中在主题定义。现有 `--ds-bg-*` 对应结构面，`--ds-surface-*` 对应承载面，`--ds-text*` 对应文字层，`--ds-accent` 对应黑白主强调，弱蓝与语义色各自保留角色。审批与选择器按组件用局部角色。Tailwind 3 的 CSS 变量透明度在构建产物中核对，复用可生成的主题用途或显式 CSS 混色。
- 验收四列时用一个连续场景。先在第二列的项目下打开任务，在主区保留草稿并滚动至一条消息，从该消息打开侧边对话，再切换到文件和产物。返回时检查主区位置、草稿、侧边引用和键盘焦点，缩窄窗口后仍能打开侧边对话。
- 收起品牌渐变、装饰发光和反复运动。强色由导航、状态或用户动作的语义决定。正文、字段标签和审批理由优先可读，浅深色、不同窗口尺寸、中文长名和系统减弱动效都应覆盖。
- 壳统一负责焦点、可见反馈和审批动作。使用合成任务、材料与产物核对键盘、鼠标、明暗主题和各组件状态。设计文档以 Google DESIGN.md alpha 的章节及令牌格式编写，阴影和动效数值见对应章节。视觉对齐按实际构建验证。[Google DESIGN.md 规范](https://github.com/google-labs-code/design.md/blob/main/docs/spec.md)

### 现行源码与目标的差异

现状取自 Juscite `b66c50e2` 的源码声明。本次定稿是前端目标，以下变更交给对应施工票。

| 项目 | 现行证据 | 定稿处理 |
| --- | --- | --- |
| 配色和层级 | Apple 蓝 `#007aff/#0a84ff`、玻璃卡、浮动工具岛、强投影。[基础主题](../shell-source/src/renderer/src/styles/base-shell.css#L20) · [玻璃覆盖](../shell-source/src/renderer/src/styles/apple-liquid-glass.css#L73) | **待对齐。** Zai 黑白主色、独立帧和中性实底。旧 `ds-*` 消费面迁到对应语义。 |
| 字体和圆角 | 14px 文字地板、15px/600 对话、17px UI 正文、全壳 zoom，原卡片 14/18/22px 和输入舱 24px。[字号地板](../shell-source/src/renderer/src/styles/readable-font-size.css#L7) · [字阶](../shell-source/src/renderer/src/styles/apple-typography.css#L9) · [全壳缩放](../shell-source/src/renderer/src/styles/base-shell.css#L517) · [圆角](../shell-source/tailwind.config.cjs#L82) | **待对齐。** 用语义字阶和独立基准字号，按 ZCode 嵌套规则赋圆角，已确认的文书原件排版归文档内容。 |
| 焦点和审批 | 全局蓝色薄环。审批卡 22px 蓝渐变，实心绿「允许」和立即生效的「拒绝」。[焦点](../shell-source/src/renderer/src/styles/apple-liquid-glass.css#L646) · [审批卡](../shell-source/src/renderer/src/components/chat/message-timeline-bubbles.tsx#L998) | **待对齐。** 宿主局部焦点，ZCode 中性审批卡、明确的选项和黑白确认按钮。审批权限范围沿既有后端。 |
| 动效和知识库 | 340ms 侧栏滑板、420ms 分段滑块、440ms 输入菜单。知识库带裸色回退、内联小字和取消 outline 的搜索框。[滑板](../shell-source/src/renderer/src/styles/apple-liquid-glass.css#L779) · [滑块](../shell-source/src/renderer/src/styles/apple-liquid-glass.css#L600) · [菜单](../shell-source/src/renderer/src/styles/apple-liquid-glass.css#L916) · [知识库配色](../plugins/dsh-engine/knowledge/client/knowledge-client.js#L208) · [搜索字段](../plugins/dsh-engine/knowledge/client/knowledge-client.js#L656) | **待对齐。** 采用本页 ZCode 动效和宿主字段。U8 原固定对比度比值与 220ms 验收口径仍见原票。设计定稿以本页可读性规则及各组件时长为准。[U8](https://github.com/laubeing-droid/juscite/issues/157) |
| 四列与右栏 | 当前左栏把导航与任务放在同栏，右栏是互斥模式和 5px 分割条，辅助对话另有浮层。U1 摘要写「两列」，本机 ZCode 窄栏实际单列，开源码自 36rem 才变两列。[Juscite 布局](../shell-source/src/renderer/src/components/workbench-layout.ts#L13) · [当前浮层](../shell-source/src/renderer/src/components/Workbench.tsx#L1686) · [上游启动页](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/packages/ui/src/app-shell/AnimatedSidePanePanel.tsx#L831) | **待对齐。** 四列依次为功能栏、聊天与项目、主对话、右侧面板。手机连接放第一列底部额度圈原位。侧边对话合入 U2 标签并直达。启动清单使用上游容器断点，标签按 U1 的工作区范围管理。 |
| 「部署」入口 | 本机 `4.0.0.10870` 的启动页可见「部署」。公开版也有同名入口，内部 id 是 `sites`，可用时打开 Sites 插件。此前拆解漏对了中文标签与 id。[公开组件](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/packages/ui/src/app-shell/AnimatedSidePanePanel.tsx#L753) · [中文标签](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/packages/ui/src/i18n/locales/zh-CN.ts#L2012) | **能力差异。** Juscite 复用启动清单和标签交互，入口按 U1/U7 的已立项能力显示。 |
| 旧文档工具 | DSH 档案对照器沿用 v2 的 `radius-ladder` 和旧字重写法。本版运行该工具时圆角与字重栏为空，目录仍引用 v2 的节号。[对照器](ui-assets-dsh/tools/check-ui-standard.mjs#L116) · [文档目录](INDEX.md#L15) | **待对齐。** 此版使用 Google 的 `rounded` 和标准章节，按官方 lint/export 消费。 |

当前四列和应用抽屉有明确的设计口径。本机版与公开基线的完整差异仍为 `UNKNOWN`，本次按已核实的界面和公开令牌定稿。

### 律师访谈预备

**状态 `NOT_RUN`。** 四列次序、手机连接位置、第二列排序和侧边对话直达为已定条件。访谈验证各业务屏需优先露出什么字段。用一个合成合同审查任务贯穿，另准备另一项目的同名文件、一条缺适用时点的引用、两版同名产物和两条不同状态的巡检记录。先请受访者操作，再询问为什么。记录第一点击、误选和返回后丢失的上下文。

| 场景 | 中性提问 | 记录 |
| --- | --- | --- |
| 任务入口 | 请开始处理这份合同。你会从哪里开始？ | 先找应用、新聊天还是项目。能否说明任务所属项目。 |
| 材料归属 | 两个项目都有《合同.pdf》。请打开这项任务需要的那份。你怎么认出来？ | 用项目、路径、版本还是来源区分。切换项目后是否拿错。 |
| 引用核对 | 你准备把这句话写进交付稿。请核一下依据。哪些信息够用？ | 是否能从引文到原文和页位。能否识别缺时点仍待核。 |
| 主侧对话 | 主对话还在起草。请先查一个分支问题，再继续起草。你预计右栏会用到哪些材料？ | 从空白侧聊还是从消息打开。能否理解上下文开关和引用范围，回主区后能否继续草稿。 |
| 产物交付 | 请找出要交付的那一版，再找回产生这份产物的任务。 | 能否选对版本、打开预览、定位原任务。判断依据是标题、时间、版本还是出处。 |
| 主动提醒 | 软件重开后有两条巡检记录。你会怎么处理？ | 能否分辨待处理和未执行，识别项目和依据，并回到正确任务。 |
