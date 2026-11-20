---
name: Juscite
version: v2（批4-01 令牌收敛后正本，2026-11-21，issue #4）
colors:
  # ===== 基底画布（浅色主题为正本；存在深色主题，键名加 -dark 后缀）=====
  canvas-milk-white: '#f8f9fa'            # 应用主底色（bg-app / ds-bg-main）
  canvas-milk-white-dark: '#101010'
  sidebar-mist-grey: '#f6f7f9'            # 左侧栏实体底（液态玻璃层同值；v2 起 accent 类令牌单正本，见 accent 注记）
  sidebar-mist-grey-dark: '#17181c'
  stage-vapor-white: '#fcfcfd'            # 对话舞台画布（bg-canvas）
  stage-vapor-white-dark: '#181818'
  titlebar-frost: '#fbfcfe'               # 窗口标题栏 / 舞台渐变顶端
  titlebar-frost-dark: '#1d1d1d'
  # ===== 表面与容器 =====
  surface-card-glass: 'rgba(255,255,255,0.92)'   # 卡片一级表面（半透明白，液体玻璃质感）
  surface-card-glass-dark: 'rgba(29,30,34,0.92)'
  surface-elevated: 'rgba(255,255,255,0.97)'     # 二级表面（弹出层 / 更亮卡片）
  surface-elevated-dark: 'rgba(35,36,41,0.97)'
  surface-subtle: '#f0f2f5'                      # 弱化面板 / 工具卡底色
  surface-subtle-dark: '#202020'
  surface-hover-veil: 'rgba(15,23,42,0.055)'     # 行悬停统一薄纱
  surface-hover-veil-dark: 'rgba(255,255,255,0.10)'
  solid-white: '#ffffff'                         # 纯白实体（三级表面 / 控件高光）
  # ===== 强调与交互 =====
  accent-apple-blue: '#007aff'            # 主强调色（v2 单一正本 = base-shell --ds-accent；液态玻璃层第二份蓝值已退役）
  accent-apple-blue-dark: '#0a84ff'       # 深色主题强调（同一正本令牌的深色值）
  accent-soft-wash: 'rgba(0,122,255,0.13)'       # 强调色柔和水洗底（选中/信息底）
  accent-soft-wash-dark: 'rgba(10,132,255,0.18)'
  accent-button-tint: 'rgba(0,122,255,0.12)'     # 主按钮水染底（非实心蓝）
  accent-button-tint-hover: 'rgba(0,122,255,0.17)'
  accent-button-border: 'rgba(0,122,255,0.22)'
  accent-button-ink: '#0068d8'            # 主按钮文字蓝
  accent-button-ink-dark: '#8bc7ff'
  focus-ring-blue: 'rgba(0,122,255,0.72)'        # 键盘焦点环
  selection-wash: 'rgba(0,122,255,0.18)'         # 文本选区（v2：0,136,255 旧族归一到 accent 正本族）
  # ===== 文字层级 =====
  ink-graphite: '#222222'                 # 正文主墨色
  ink-graphite-dark: '#ffffff'
  ink-apple-black: '#1d1d1f'              # 液态玻璃层墨色
  ink-apple-black-dark: '#f5f5f7'
  ink-secondary-slate: '#5f6878'          # 次级文字（蓝灰）
  ink-secondary-slate-dark: '#c7c7c7'
  ink-tertiary-mist: '#8a93a4'            # 三级文字
  ink-tertiary-mist-dark: '#858585'
  ink-placeholder: '#949dad'              # 占位符
  ink-placeholder-dark: '#7a7a7a'
  # ===== 边界与描边 =====
  border-hairline-slate: 'rgba(15,23,42,0.12)'   # 常规发丝边
  border-hairline-slate-dark: 'rgba(255,255,255,0.10)'
  border-muted-hairline: 'rgba(15,23,42,0.08)'   # 弱化边
  border-strong-hairline: 'rgba(15,23,42,0.18)'  # 强边（焦点/活跃）
  border-strong-hairline-dark: 'rgba(255,255,255,0.16)'
  sidebar-border-steel: 'rgba(128,148,170,0.2)'  # 侧栏分隔钢灰
  sidebar-row-active-wash: 'rgba(224,235,250,0.78)'  # 侧栏活跃行水蓝底
  sidebar-row-active-wash-dark: 'rgba(255,255,255,0.115)'
  # ===== 功能状态 =====
  success-legal-green: '#128a4a'          # 成功 / diff 新增 / 审批"允许"实心底（v2 三族绿归一正本）
  success-legal-green-dark: '#40c977'
  success-soft-wash: 'rgba(18,138,74,0.14)'      # v2：旧 emerald rgba 退役，success 主色同族
  danger-crimson: '#c92a2a'               # 危险 / diff 删除 / 审批出错（v2 三族红归一正本）
  danger-crimson-dark: '#fa423e'
  danger-soft-wash: 'rgba(201,42,42,0.12)'       # v2：旧 red-500 rgba 退役，danger 主色同族
  warning-amber-soft: 'rgba(245,158,11,0.14)'    # 运行中工具 / 更新提醒（琥珀水洗）
  approval-wash-from: 'accent 派生 color-mix 8%'   # 审批/追问卡专属渐变起点（v2：由 --ds-accent 派生，独立裸值族 rgba(79,124,255,…) 退役）
  approval-wash-to: 'accent 派生 color-mix 12%'    # 审批/追问卡专属渐变终点（随双主题自动换血）
  skill-violet: '#7c3aed'                 # 技能标识紫
  skill-violet-dark: '#ad7bf9'
  skill-violet-soft: 'rgba(124,58,237,0.12)'
  user-bubble-charcoal-wash: 'rgba(0,0,0,0.06)'  # 用户气泡底（浅色）
  user-bubble-charcoal-wash-dark: 'rgba(255,255,255,0.08)'
  ai-markdown-gradient-blue: '#3699ff'    # AI 图标 / 进度条渐变起点（具名例外：AI 盾徽自有渐变族）
  ai-gradient-indigo-end: '#5966e9'       # AI 图标渐变终点
  document-cta-blue: '#1b8dff'            # 文书页主按钮渐变起点（具名例外：文书 CTA 自有渐变族，终点 = accent 正本）
typography:
  # v2 字阶：caption 12px / label 13px 两档死令牌退役（全库零消费 + 14px 地板
  # 抬升永不生效）——有效字阶自 secondary 14px 起步；≤13.5px 的任意值由
  # readable-font-size.css 统一抬到 14px（地板=正本，源码声明值≠渲染值由地板规则背书）。
  secondary:
    fontFamily: SF Pro Text / PingFang SC（Win：Segoe UI Variable Text / Microsoft YaHei UI）
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 1.5
    letterSpacing: '-0.006em'
  chat-body:
    fontFamily: SF Pro Text / PingFang SC
    fontSize: 15px
    fontWeight: '600'   # 会话回答刻意加重为阅读基准
    lineHeight: 1.62
    letterSpacing: '-0.006em'
  body:
    fontFamily: SF Pro Text / PingFang SC
    fontSize: 17px
    fontWeight: '400'
    lineHeight: 1.72
    letterSpacing: '-0.006em'
  title-3:
    fontFamily: SF Pro Display / PingFang SC
    fontSize: 18px
    fontWeight: '600'
    lineHeight: 1.3
    letterSpacing: '-0.018em'
  title-2:
    fontFamily: SF Pro Display / PingFang SC
    fontSize: 22px
    fontWeight: '600'
    lineHeight: 1.22
    letterSpacing: '-0.018em'
  title-1:
    fontFamily: SF Pro Display / PingFang SC
    fontSize: 28px
    fontWeight: '700'
    lineHeight: 1.16
    letterSpacing: '-0.018em'
  display-hero:
    fontFamily: SF Pro Display / PingFang SC
    fontSize: 30px
    fontWeight: '700'
    lineHeight: 1.16
    letterSpacing: '-0.018em'
  mono-code:
    fontFamily: SF Mono / Cascadia Mono（平台自适应）
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 1.65
    letterSpacing: '0'
  legal-document-body:
    fontFamily: 仿宋 FangSong / Songti（Win：仿宋_GB2312）
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 1.9
    letterSpacing: '0'
  legal-document-title:
    fontFamily: 宋体 SimSun / Songti SC（Win：SimSun）
    fontSize: 25px
    fontWeight: '700'
    lineHeight: 1.4
    letterSpacing: '0'
radius-ladder:
  # v2 成文硬阶梯（issue #4 第 0 步·第 6 点；对标 DSH ui-radius R4-R28 六档的
  # Juscite 实测等价物——组件任意值 12/14/18/20/22/24 全在档，26px 面板已归 24）
  widget-nested: 4 / 6 / 8 / 10 px    # 微件与密集嵌套（徽章、嵌套明细）
  control: 12 px                      # 标准控件 / --lg-radius-control
  card: 14 / 18 / 22 px               # 卡三档（= Tailwind xl/2xl/3xl 覆写值）
  mid-panel: 16 / 20 px               # 分段控制容器 / 推理卡
  large-container: 24 px              # composer 壳 / 会话头 / 大面板（+ 菜单面板已归档）
  cap: 28 px                          # 上限：顶栏玻璃岛 / 英雄卡
  exempt: '>28px 仅限插图与设备框（连接手机手机壳 40/48px 等演示插画，非阶梯管辖）'
---

# Design System: Juscite

> **v2（批4-01，issue #4）**：本版为令牌收敛后的正本。v1 为壳源码提取稿
> （`shell-source/tailwind.config.cjs` + `src/renderer/src/styles/*` + 布局骨架
> `Workbench.tsx` / `AppShell.tsx` / `workbench-layout.ts` + 组件抽查）；
> v2 完成六处不一致收敛（双蓝/三族绿/审批裸值蓝/字号死令牌/双 body/圆角阶梯成文）
> 并把 §7 slots 体系从「大概 UI」落成已施工面。变更明细见各节注记与 §8。
> Tailwind 3.4.17 + React 19 + Electron 33；设计令牌经 `--ds-*` CSS 变量承载，浅/深双主题
> （`[data-theme='dark']` 切换）+ macOS/Windows 双平台字形自适应 + `.apple-liquid-app` 液态玻璃增强层。

## 1. Visual Theme & Atmosphere

推开 Juscite，像走进一间铺着磨砂玻璃的律师事务所晨间办公室：底色是掺了一丝冷调的奶白
（#f8f9fa → #fbfcfe → #ffffff 的纵向微渐变），左栏是一整块安静的金雾灰石板，顶部工具条
则是一枚悬浮的玻璃岛——鼠标划过时，一束柔光会跟着指针在玻璃表面游走（radial 高光随
`--lg-light-x/y` 实时偏移），边缘有一道 135° 的白色斜切描边，像清晨光线擦过玻璃边缘的
那一瞬。所有层级靠"材质"而非粗黑边框区分：卡片是 88%-96% 不透明的白玻璃，弹出层是
94% 白 + 16px 背景模糊，最上层的对话输入舱则带着 18px 阴影和内侧顶部一线高光，安静地
浮在舞台正下方。强调色只有一种——苹果蓝（#007aff），而且几乎从不以实心色块出现：
按钮是 12% 的蓝水染底 + 22% 蓝描边 + 深蓝文字，选中行是一层 13% 的蓝水洗，连光标
闪烁的"正在生成"竖线也只是一根 2px 的发光蓝丝。

一切动效都遵循" Preview, not click "的弹簧哲学：悬停高亮不是逐行刷新色块，而是一整块
共享的柔光板以 340ms 弹簧曲线在列表行之间连续滑行；分段控制器（iOS 风格）的白色滑块
以 420ms 回弹就位；按下任何控件会轻微收缩到 0.96 倍，松手弹回。文本永远是主角：
会话回答以加重到 600 的 15px 字直接铺在玻璃上（无气泡包裹），标题收紧字距
（-0.018em）呈现 SF Pro 式的精密感，而法律文书预览页会切换成仿宋/宋体/黑体/楷体的
公文字阶——同一个壳，既盛得下液态玻璃的现代感，也盛得下红头文件的庄重。

## 2. Color Palette & Roles

> 深浅双主题并存：浅色为正本，深色以 `-dark` 后缀键列于 YAML。v2 起强调色
> 单一正本 = base-shell `--ds-accent`（浅 `#007aff` / 深 `#0a84ff`）；v1 的
> 基础层 #0088ff/#339cff 与液态玻璃层第二份蓝值已退役归一（旧族 rgba 字面
> 同步归入正本族）。rgba 白玻璃系按不透明度归并为 card-glass / elevated /
> solid-white 三档。

### Primary Foundation（基底与表面）

| 名称 | 值 | 角色 |
|---|---|---|
| Canvas Milk White | `#f8f9fa` | 应用最底色（主舞台背板） |
| Stage Vapor White | `#fcfcfd` | 对话画布，比主底略亮半度 |
| Titlebar Frost | `#fbfcfe` | 窗口标题栏与舞台渐变顶端 |
| Sidebar Mist Grey | `#f6f7f9` | 左侧栏实体石板底（静态材质，GPU 友好，不做背景模糊） |
| Surface Card Glass | `rgba(255,255,255,0.92)` | 一级卡片玻璃（88%~96% 区间代表值） |
| Surface Elevated | `rgba(255,255,255,0.97)` | 弹层/悬浮件更亮玻璃 |
| Surface Subtle | `#f0f2f5` | 弱化面板、工具卡、代码块衬底 |
| Surface Hover Veil | `rgba(15,23,42,0.055)` | 全局统一的行悬停薄纱（冷黑 5.5%） |
| Solid White | `#ffffff` | 纯白实体面（高光、指示器滑块） |

深色主题对应：`#101010`（主底）→ `#181818`（画布）→ `#1d1d1d`（标题栏），
侧栏 `#17181c`，卡片玻璃转深灰 `rgba(29,30,34,0.92)`，阴影从"空气感"转为
"深井感"（0 38px 96px 纯黑 55%）。深色侧栏雾霭里藏着一枚 12% 蓝的右上角
radial 光晕——冷夜里的唯一温度。

### Accent & Interactive（强调与交互）

| 名称 | 值 | 角色 |
|---|---|---|
| Accent Apple Blue | `#007aff` | 唯一强调色：选中态、活跃指示、焦点、链接、光标（深色 `#0a84ff`；v2 单一正本） |
| Accent Soft Wash | `rgba(0,122,255,0.13)` | 选中行/信息胶囊的蓝水洗底 |
| Accent Button Tint | `rgba(0,122,255,0.12)` | 主按钮水染底（hover 升至 0.17） |
| Accent Button Ink | `#0068d8` | 主按钮文字（深色转浅蓝 `#8bc7ff`） |
| Focus Ring Blue | `rgba(0,122,255,0.72)` | 2px 键盘焦点环 |
| Selection Wash | `rgba(0,122,255,0.18)` | 文本选区高亮（v2 归一 accent 族） |
| Approval Wash | accent 派生 `color-mix 8%→12%` | 审批/追问卡专属纵向蓝渐变（v2：`--ds-approval-wash-from/to`，随双主题自动换血；独立裸值族退役） |
| Skill Violet | `#7c3aed` | 技能（skill）标识紫，柔底 12%（深色 `#ad7bf9`） |

### Typography & Text Hierarchy（文字层级）

| 名称 | 值 | 角色 |
|---|---|---|
| Ink Graphite | `#222222` | 正文主墨（深色反转纯白；玻璃层用苹果黑 `#1d1d1f`） |
| Ink Secondary Slate | `#5f6878` | 次级说明、侧栏标题（深色 `#c7c7c7`） |
| Ink Tertiary Mist | `#8a93a4` | 三级弱文字、快捷键、时间戳（深色 `#858585`） |
| Ink Placeholder | `#949dad` | 输入占位符（深色 `#7a7a7a`） |
| Border Hairline Slate | `rgba(15,23,42,0.12)` | 常规发丝边（弱 0.08 / 强 0.18 三档同族） |
| Sidebar Border Steel | `rgba(128,148,170,0.2)` | 侧栏分隔线（钢蓝灰） |
| Sidebar Row Active Wash | `rgba(224,235,250,0.78)` | 侧栏活跃行的水蓝底 + 16% 钢灰内环 |

### Functional States（功能状态）

| 名称 | 值 | 角色 |
|---|---|---|
| Success Legal Green | `#128a4a` | 成功态、diff 新增文字、**审批"允许"实心底**（v2 三族绿归一；深色 `#40c977`） |
| Danger Crimson | `#c92a2a` | 危险态、diff 删除、审批出错与出错卡边底（v2 三族红归一；深色 `#fa423e`） |
| Warning Amber Wash | `rgba(245,158,11,0.14)` | 工具运行中、更新提醒琥珀水洗（常配 Tailwind amber-50/300/950 实体族） |
| User Bubble Charcoal Wash | `rgba(0,0,0,0.06)` | 用户气泡碳洗底（深色反转 `rgba(255,255,255,0.08)`） |
| AI Gradient Blue→Indigo | `#3699ff→#5966e9` | AI 图标渐变盾牌与进度条填充（具名例外族） |

## 3. Typography Rules

### Hierarchy & Weights

- **字族性格**：UI 层用 SF Pro Text / PingFang SC（Windows 换装 Segoe UI Variable Text +
  Microsoft YaHei UI）——人本主义无衬线，x 高适中，苹方中宫松、雅黑骨韧，中西文同排不
  破功；展示层（h1-h6）换 SF Pro Display / Segoe UI Variable Display，光学尺寸更大、
  收字距 -0.018em，标题有一种"印刷品级别"的紧密精密感；等宽层 SF Mono / Cascadia Mono
  只服务代码与参数。**平台自适应是硬规则**：Windows 上取消负字距并关闭抗锯齿淡化
  （`-webkit-font-smoothing: auto`），因为 Segoe 本身光学偏紧。
- **完整字阶**（v2，见 YAML）：secondary 14 → chat-body 15 → body 17 →
  title-3 18 → title-2 22 → title-1 28 → display-hero 30（文档预览）。
  v1 的 caption 12 / label 13 两档为死令牌（全库零消费），已退役；Tailwind
  fontSize 表 body 档已指向 `var(--type-body)`（双 body 定义收敛为
  apple-typography.css 单正本）。
  行高哲学：正文宽舒（1.72），会话 1.62，标题紧凑（1.16~1.3）。
- **权重的法律级克制**：全库只有 400/500/600/700 四档。反常规的一点：**会话回答正文
  以 600 半粗为基准**（普通 UI 是 400）——长篇法律阅读被刻意加重，显式强调才升 700。
  用户气泡 400/500，按钮与标签一律 500，侧栏按钮 500。
- **领域字阶（法律文书预览）**：正文仿宋 16px/1.9 两端对齐首行缩进 2em；大标题宋体
  25px 居中加粗；二级黑体 16px；三级楷体 16px——公文字体规范直接内嵌进设计系统，
  Windows 映射到 SimSun/FangSong/SimHei/KaiTi。

### Spacing Principles

- 正文块间距统一 1.05em（markdown 段落后距）；时间线块间距 1.25rem（20px，矮窗降
  0.875rem）；卡片内文 13.5~14px 配 leading-6。
- 字号下限守卫：`readable-font-size.css` 把全库 ≤13.5px 的 Tailwind 任意值统一抬升
  到 **14px 地板**（!important）——徽章、状态胶囊、时间戳在真实渲染中一律 ≥14px。
  这是给"功能页可读性"上的保险丝；**v2 起地板即正本**（小字阶 YAML 已与地板收敛，
  表观不一致随 caption/label 死令牌退役而消除）。
- 标题字距 -0.018em 只在 Apple 系字族上生效；Windows 全局归零。代码 0.9em 相对缩小，
  代码块 14px/1.65。

## 4. Component Stylings

### Buttons

- **主按钮（水染蓝）**：全壳性规则——凡 `bg-accent/bg-primary` 的按钮被液态玻璃层重写为
  12% 蓝水染底 + 1px 22% 蓝边（含 inset 双描边）+ `#0068d8` 深蓝字。**不做实心蓝锚点**
  ——这是"工具冷静、内容为王"的表达。例外：审批"允许"（v2 归一为 `bg-ds-success`
  实心——三族绿归一后仍是全壳唯一实心彩按钮）、文书页主按钮
  （`#1b8dff→#007aff` 纵向渐变 + 蓝色 20% 投影 + 顶部高光内线，具名例外族）。
- **次级/幽灵按钮**：卡玻璃底（`bg-ds-card`）+ 发丝边 + 主墨字，hover 换悬停薄纱。
- **形状**：标准控制统一 **12px 圆角**（`--lg-radius-control`），胶囊类（顶栏工具、状态徽章）
  `rounded-full`；分段控制容器 16px、其滑块 12px。
- **状态与过渡**：hover 220ms 材质曲线（cubic-bezier(0.2,0.8,0.2,1)）淡入；按下
  scale(0.96)/90ms 回弹；弹簧曲线 cubic-bezier(0.22,1.42,0.36,1) 管所有位移类动画；
  焦点环 2px 蓝 + 2px offset；禁用 45% 透明 + not-allowed。图标随容器一起 260ms 弹簧
  微动（活跃 tab 图标上浮 0.5px 放大 1.08）。
- **尺寸**：顶栏胶囊按钮 px-2.5/py-1.5（约 28px 高）图标 16px/1.75 描边；文书页按钮
  min-height 36px；composer 工具钮 32px（2rem）方形。

### Cards & Containers（玻璃卡片体系）

- **五档卡片材质**：`card-ghost`（58% 白，最透）→ `card-soft`（88%）→ `card`（92%）
  → `card-strong`（96%，弹层用 94%+blur16px+sat135%）→ `card-hover`（98-99%）。
  所有卡片带 `linear-gradient(180deg, rgba(255,255,255,0.07), transparent 36%)` 顶部
  微光和 88% 浓度的发丝边——"轻轻立起来的纸"。
- **阴影双档**：soft = `0 1px 2px + 0 8px 26px`（蓝灰黑 4-5.5%），strong =
  `0 2px 7px + 0 16px 42px`（5.5-9%）；深色下全部加深加长（最长 0 22px 54px 黑 30%）。
- **圆角阶梯**（v2 成文硬阶梯，见 YAML `radius-ladder`）：卡片 18-22px
  （rounded-2xl/3xl + 审批卡 22px + 推理卡 20px），工具过程嵌套明细 12px，代码块 14px，
  弹出菜单 8px（Windows 标题栏菜单）/ 16-24px（composer 面板族；+ 菜单面板 26px 已归
  24px 与 composer 壳同档）。Tailwind 的 xl/2xl/3xl 被覆写为 14/18/22px。
- **交互卡**：hover 上浮 translateY(-1px) + 边缘透出蓝味；内嵌交互面板
  （`ds-card-interactive`）200-320ms 双曲线过渡。

### Navigation

- **三段式骨架**：左侧栏（实体石板）→ 5px 分割条（可拖拽）→ 中央舞台（玻璃渐变）→
  右栏（按需滑出）→ 顶部悬浮工具岛。整窗是 `-webkit-app-region: drag` 的拖拽面，
  交互件逐一 `ds-no-drag` 解除。
- **左侧栏**：iOS 分段控制器（内凹灰玻璃槽 + 白色弹簧滑块 + 活跃图标微浮起）做工作区
  切换；命令行是 12px 圆角行 + 16px 图标（1.75 描边）+ 13/14px 中等字重标签；**共享悬停
  光板**（单一 DOM 元素以 340ms 弹簧在行间滑行，行本体 background 透明）+ 活跃行水蓝底
  + 内环。侧栏底色静态（无 backdrop-filter），只在顶部铺 12%~-4% 白 radial 雾霭。
- **顶部工具岛**（`data-liquid-surface="toolbar"`）：22px 圆角玻璃胶囊，含 135° 斜切
  描边 + 顶部 76% 白内高光 + 底部深色内阴影；内部按钮全部胶囊形，活跃态
  `bg-white/70 + border-strong`，静默态 `bg-white/38 + faint 字`；角标是 16px 蓝胶囊
  白字（会话数/文件数），运行中另挂 8px 绿呼吸点（emerald 实体族，非令牌面）。
- **会话头**：46px 高、24px 圆角的顶栏容器（渐变白玻璃 0.82→0.3 自上而下淡出），
  左侧会话元信息 + 右侧工具岛，容器查询 640px 以下折为单列。

### Inputs & Forms

- **对话输入舱（composer）**：24px 大圆角玻璃壳（`ds-composer-shell` + `ds-chat-composer`），
  97% 白/深灰底 + 16px blur + 140% 饱和（不支持时回退 94% 实底）；双层阴影
  （环境 20px 52px + 近距 5px 16px）+ 顶部 82% 白内高光 + 底部深色内压线；聚焦时边框
  加深、阴影加深一层并外扩 3px 淡蓝光环（0.035 黑/0.075 白）；textarea 无边框直卧
  玻璃上，最小高 32px；工具栏以 6.5% 发丝顶边分隔，左附件/技能右模型选择。
  "+ 按钮"的动作菜单从按钮原点**弹簧生长**出来（440ms：模糊 7px→0，scale 0.88→1.025
  →0.992→1，三次关键帧回弹）。
- **表单控件（文书页）**：12px 圆角控件壳，88% 场域底 + 内凹 2px 阴影 + 顶部高光内线；
  focus-within 换 48% 蓝边 + 卡亮底 + 3px 10% 蓝光环；占位符用 mist 灰。
  文件上传按钮是 13px 圆角虚线框（30% 蓝）+ 2.5% 蓝底，hover 边框加深至 54% 并上浮 1px。
- **通用焦点**：focus-visible 一律 2px `rgba(0,122,255,0.72)` 外环 + 2px offset，
  输入类在玻璃舱内则免环（舱体代为表达）。

### Domain-Specific（领域组件）

- **审批卡（approval card）**：22px 圆角，专属蓝渐变底
  （v2：`--ds-approval-wash-from/to` = accent 派生 color-mix 8%→12% 纵向）+
  35% accent 边（color-mix 表达）+ 极轻蓝灰投影
  （`0 12px 30px rgba(86,103,136,0.04)`）；标题"需要审批"accent 半粗，工具名 12px 次灰，
  摘要 14px 主墨 markdown；摘要下可挂插件只读详情组件（§7.2 `approval.detail` slot，
  pending 态）；动作对：**允许 = `bg-ds-success` 实心白字（hover color-mix 加深）**、
  **拒绝 = 卡玻璃+发丝边主墨字**，均 8px 圆角 px-3 py-1.5；已决状态显示 12px 半粗状态语
  （allowed/denied/failed）；出错变体换 danger 令牌族（color-mix 50% 边 + `--ds-danger-soft` 底
  + `text-ds-danger` 错误段）。审批卡是时间线里唯一允许实心彩按钮的位置——法律动作的
  "一次决断"必须显眼。追问卡（user_input）同构收敛到同一对渐变令牌与 danger 族。
- **会话气泡族**：**用户消息**是唯一真气泡——20px 圆角、6% 碳洗底、最大 72%/640px、
  0.72/1.05rem 内距、15px/1.58 中字重、`0 8px 22px` 软投影；引用变体加 35% accent 边
  + 15% accent 内环。**助手回答不裹气泡**：600 字重 15px/1.62 直接铺在玻璃上（阅读
  连续性优先），流式片段以 140ms 模糊→清晰动画逐段显影（blur 0.6px→0），完成后悬停
  才浮现时间戳与复制钮。**推理摘要**是 20px 圆角软玻璃卡（13.5px 次灰）；**系统提示**
  是 18px 圆角描边条（错误红系/警告琥珀系/中性 subtle 三变体）；**压缩/审查记录**是
  18px 弱玻璃卡。
- **工具卡（tool entry）**：中性态 `bg-ds-subtle + border-ds-border`（**错误不染红**
  ——工具小错由 agent 自愈，只显示中性文案；仅运行中染琥珀底提示"还在干活"）；
  运行中自动展开、结束自动收起；按 toolKind 换图标（文件改动 FileEdit / 命令 Terminal /
  通用 Wrench）。嵌套过程明细是 12px 圆角的 72% subtle 底小卡，多步过程以 1px 左轨
  （`ds-work-stack`）纵列——审判卷宗式的层级。
- **法律文书预览卡**：18px 圆角纸感卡（`document-writing-card`：卡亮底 + 16% 白顶光
  + 双层蓝灰投影 + 74% 白内高光）；版心最大 760px，公文字阶（见第 3 节）；
  AI 助手卡带 40px 渐变盾徽（`#3699ff→#087cff→#5966e9`，145°）+ 蓝色 22% 投影；
  状态胶囊 10.5px/600 绿系水洗（9999px 全圆）；3px 全圆进度条走蓝渐变 240ms 缓动。
- **检索直播带（legal research）**：2px 蓝渐变横轨 2.4s 无限扫描；直播报告左侧 2px
  竖轨（流式中加粗到 3px + 蓝渐变呼吸）；行文尾随 2px 发光蓝光标 1s 阶跃闪烁；
  骨架屏是三根 10px 高、宽度递减（100%/82%/58%）的银灰渐变条交错平移。

## 5. Layout Principles

### Grid & Structure

- **三栏可拖拽分割布局**（实测尺寸，`workbench-layout.ts`）：
  - 左侧栏：默认 **304px**，范围 280–480px，可整体折叠；
  - 右栏：默认 **360px**，范围 280–760px（文件预览自动撑到 ≥720，代码面板偏好 560）；
  - 分割条：**5px** 命中区（`cursor-col-resize`，视觉只是 1px 渐变线 + 悬停透蓝光）；
  - 主舞台保底 **560px**，两侧栏硬下限 180px——窗口缩窄时按"右先让、左后让、都不低于
    180"的次序压缩，宽度持久化到 localStorage；
  - 右栏六种模式：files / todo / plan / changes / browser / file（顶栏图标互斥切换）。
- **舞台版心**：水平留白用夹逼公式 `clamp(0.75rem, (100%-56rem)/2+1.25rem, 4rem)`
  （对话列 48rem 版心、上限 2rem）——内容永远先居中、余量才变边距；矮窗（≤820px 高）
  全局收紧一档。composer 以 `sm:px-4 md:px-6 lg:px-8` 分级外距居中悬浮。
- **文档双栏**：文书页 `1fr + 280px` 固定辅助栏（≤980px 折单列）；知识库文件页是
  文档+聊天侧栏的分栏，≤980px 容器宽时聊天变右抽屉（min(23rem, 100%-3rem)），
  ≤620px 全宽接管。
- **断点体系**：窗口媒体查询（720px 字阶降档 / 640px 移动壳 / 860px 知识页标题栏）
  + 组件容器查询（chat-topbar 420/520/640/760px，write-workspace 520/620/700/900/1080/
  1280px，composer 640px 工具栏折双行）——**以容器查询为主**，组件自适应不依赖窗口。

### Whitespace Strategy

- 基准节奏 4px 网格，常用档 8/12/16/20/24px；时间线呼吸 20px 块距；顶栏 mt-3+py-2；
  composer 距底 12px（有消息时）。侧栏内水平 16px（px-4）+ 行内 10-12px。
- 留白哲学："版心优先于边距"——宁可用 clamp 居中收缩边距，不让正文超宽；
  大空态（无消息时）在舞台正中放一句 22px 中字重的提问（"我们需要在…中做什么？"）
  + composer，其余全部留白。

### Alignment & Visual Balance

- 全局左对齐阅读轴；唯二居中：空态提问与 composer（视觉锚定在版心中轴）。
  顶栏是"左元信息 + 右工具岛"的双极天平（`minmax(0,1fr) auto` 网格），容器变窄时
  工具岛折行回左。助手回答不裹泡、用户气泡靠右缩进——对话的"重量"一目了然。
- 视觉重量分配：强调元素（审批卡、运行中胶囊、直播竖轨）恒定小而亮，大面积永远是
  玻璃白/雾灰——十位点彩不超过一成版面。

### Responsive & Touch

- 这是桌面优先（Electron）应用，无触屏专属尺寸；触达目标随控件盒自然 ≥28px
  （顶栏胶囊）、工具钮 32px、文书按钮 36px。窗口控制按钮 46px 宽全高命中区。
- 尊重系统偏好四件套齐全：`prefers-reduced-motion`（动画压到 0.01ms / 关位移）、
  `prefers-reduced-transparency`（玻璃回退 94% 实底）、`prefers-contrast: more`
  （边框改 currentColor）、`forced-colors`（系统画布色硬切换）。滚动条 8px 细杆、
  悬停加深 thumb。

## 6. Design System Notes for Stitch Generation

### Language to Use

用这套词生成：**"苹果液态玻璃法律工作台"**、"半透明白玻璃卡片 + 顶部微光 + 发丝边"、
"悬浮玻璃工具岛（指针追光）"、"弹簧交互（滑行高亮板/回弹滑块/按压缩放）"、"唯一强调色
苹果蓝且永远以水染/水洗形式出现"、"用户消息是唯一气泡（碳洗灰），AI 回答直接铺在玻璃上"。
避免：实心大色块、彩虹多强调色、重边框卡片、直角硬切、匀速动画。

### Color References

- 基底：Milk White `#f8f9fa` / Vapor `#fcfcfd` / Mist Grey 侧栏 `#f6f7f9`；
- 玻璃：白 92% 卡片、97% 弹层；深色：`#101010/#181818/#17181c` + 深灰玻璃；
- 强调：Apple Blue `#007aff`（深 `#0a84ff`）+ 13% 水洗 + 12% 按钮水染；
- 文字：`#222222 / #5f6878 / #8a93a4`（深色 `#fff / #c7c7c7 / #858585`）；
- 状态：绿 `#128a4a`、红 `#c92a2a`、琥珀水洗、技能紫 `#7c3aed`、审批专属蓝渐变。

### Component Prompts

1. **对话输入舱**："A floating frosted-glass composer bar with 24px rounded corners,
   92% white translucent background with 16px backdrop blur, a crisp white top-edge
   inner highlight, deep soft ambient shadow below, borderless textarea resting on the
   glass, and a thin hairline separating a bottom toolbar of small 32px icon controls;
   the attachment menu grows out of its trigger button with a springy overshoot."
2. **审批卡**："A 22px-rounded approval card with a subtle vertical blue gradient wash
   (8% to 12% opacity blue), a translucent accent hairline border, an accent-colored
   semibold title, a solid green Allow button (single source of truth: ds-success
   legal green) next to a neutral glass Deny
   button with 8px rounded corners — the only place solid color buttons appear."
3. **左侧栏**："A solid mist-grey sidebar slab with an iOS-style segmented control
   (inset grey glass track, white spring-loaded indicator), command rows with 12px
   rounded corners where a single soft hover highlight plate glides continuously
   between rows with a spring curve, and the active row wearing a pale blue wash with
   an inner steel-grey ring."

### Incremental Iteration

先定基底（三栏 + 玻璃材质 + 双主题），再逐件加组件；每轮只动一个部件族。调玻璃浓度
用"88/92/96/97/99"这五档不透明度语言沟通；调动效只用两条曲线（材质 0.2,0.8,0.2,1 /
弹簧 0.22,1.42,0.36,1）与 120/220/240/340/420ms 五档时长。改色时只说角色名
（"accent 水染"、"活跃行水蓝"），不直接对 hex。深色主题不是反色——它是同一套布局换
深井材质（更深的阴影、更长的投影、右上角一枚蓝雾），生成时单独走一轮。

## 7. Plugin Slot Architecture (DSH 兼容 slots 体系)

> 对标 DSH（DeepSeek Harness）slots 体系（宿主声明类型化挂载点，插件注册 React 组件，
> 挂载点/props/主题/生命周期全由宿主受控）。Juscite 壳的容纳原则：**插件永不自绘窗口、
> 永不碰裸色值**——只能在宿主预留的 slot 位内挂组件，只准消费 `ds-*` 语义令牌。
> **v2 已施工（批4-01，issue #4 项 1）**：五族 slot 注册表 + SlotOutlet 挂载组件 +
> DSH client 插件通道（`window.__ModuleLoader__` 懒 CJS 表，wire 格式=dsh-context
> 真包解剖实录）+ runtime 出线面 `GET /v1/dsh/client-bundles`；验收探针
> probe-b4-ui-slots（18 checks，dev 壳真 DOM 五族冒烟+错误围栏）。API 形状见
> `shell-source/src/renderer/src/slots/`（slot-registry / SlotOutlet /
> dsh-module-loader / plugin-client-boot）。

### 7.1 现态三栏 ASCII 布局（标注 5 族 slot 位）

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ [Windows 标题栏 40px / macOS 红绿灯安全区 —— 宿主独占，无 slot]              │
├──────────┬─5px─┬─────────────────────────────────────────────┬─5px─┬───────┤
│ 左侧栏    │拖拽│  中央舞台（玻璃渐变版心 ≤56rem）             │拖拽│ 右栏    │
│ 304px    │分割│  ┌───────────────────────────────────────┐  │分割│ 360px  │
│ 280-480  │ 条 │  │ 会话头 topbar（46px/24px 圆角）        │  │ 条 │280-760│
│          │    │  │ [SLOT-1 会话头动作] SessionHeader 右侧 │  │    │       │
│ 分段控制器 │    │  │  · 工具岛旁并挂插件动作钮（胶囊态）     │  │    │ files │
│ (宿主独占) │    │  └───────────────────────────────────────┘  │    │ todo  │
│ [SLOT-3  │    │  ┌───────────────────────────────────────┐  │    │ plan  │
│  侧栏页]  │    │  │ 消息时间线（垂直滚动）                  │  │    │changes│
│ 命令行    │    │  │  · 助手回答（无泡直排）                 │  │    │browser│
│ 行区：    │    │  │  · 用户气泡（碳洗灰 20px）              │  │    │ file  │
│ · 会话/项目│    │  │  · 工具卡 [SLOT-2 工具卡视图]           │  │    │       │
│ · 插件页 →│    │  │    按工具名 keyed 换业务卡片内容        │  │    │ 右栏   │
│   在此换  │    │  │  · 审批卡（22px 蓝渐变）                │  │    │ 容器   │
│   整页内容 │    │  │    └ [SLOT-5 审批详情] 展开区/证据面板  │  │    │ (六模式│
│ (Sidebar  │    │  │      · pending 时嵌插件只读详情组件     │  │    │  宿主  │
│  内容 swap)│    │  └───────────────────────────────────────┘  │    │  独占，│
│          │    │  ┌───────────────────────────────────────┐  │    │  插件  │
│ 页脚：    │    │  │ 对话输入舱 composer（24px 玻璃壳）      │  │    │  经    │
│ 更新徽章  │    │  │ 工具栏：附件│技能│模型…                 │  │    │  右栏  │
│ CLAW/设置 │    │  │  [SLOT-4 composer 活动区]              │  │    │  slot  │
│ (宿主独占) │    │  │  · 工具栏左区并挂插件胶囊钮/芯片         │  │    │  申请) │
│          │    │  │  · 插件面板从 + 菜单弹簧生长             │  │    │       │
└──────────┴─────┴───────────────────────────────────────┴────┴───────┘
  ↑ 侧栏可折叠                                       玻璃壳圆角 24px ↑
```

### 7.2 Slot 清单表

| Slot key（建议） | 宿主受控组件 | 挂载插件形态 |
|---|---|---|
| `conversation.session.header.actions` | 会话头 topbar 右侧工具岛（WorkbenchTopBar 胶囊行） | 单个胶囊动作钮（22px 岛内 12px 圆角行），带 aria-pressed 活跃态；点开宿主代管弹层 |
| `tool.call.toolview` | 消息时间线工具卡（ToolEntry：中性 subtle 卡 + 运行中琥珀） | 按工具名 keyed 的卡片**内容区**替换组件；卡壳/展开逻辑/图标语义仍归宿主 |
| `sidebar.pages` | 左侧栏内容区（Sidebar 按视图整页换装：命令行区 + 页体） | 一级侧栏页 = 一行命令行 + 整页内容组件；宿主管选中态/滑行高亮/图标位 |
| `conversation.input.activity` | composer 工具栏左区（附件/技能芯片排）+ "+" 动作菜单 | 胶囊芯片（如技能芯片 12px 圆角水洗底）或 + 菜单里一个菜单项；菜单弹出动画归宿主 |
| `approval.detail` | 审批卡摘要区下方展开区（pending 态可见） | 只读详情组件（diff 表/参数树）；审批/拒绝按钮与状态机永归宿主，插件不可代办 |

约束（全 slot 通用）：cardinality 默认 list（按 order 排序）；scope 会话级（随 thread
切换卸载）；组件 props 由宿主注入（会话上下文 + locale t + 受控行为回调），**拿不到
运行时 ctx**；崩溃只塌自己卡位，宿主兜底显示中性错误条。

### 7.3 主题令牌策略（插件 UI 只准消费 ds-* 语义令牌）

- **只准用**：`--ds-bg-main/sidebar/canvas`、`--ds-surface-card/elevated/subtle/hover`、
  `--ds-border/border-muted/border-strong`、`--ds-text/text-muted/text-faint`、
  `--ds-accent(-soft)`、`--ds-success/danger/warning(-soft)`、`--ds-skill(-soft)`、
  `--ds-bubble-user(-fg)`、`--ds-shadow-card-soft/strong`、
  圆角五档 `12/14/18/20/22/24px`（控制/卡片各归其位）。
- **不准**：裸 hex/rgba 字面色、自建 Tailwind 任意值色、自带字体族、自带阴影公式、
  改 `lg-*` 玻璃材料变量（那是宿主材质层）。玻璃质感想用？用 `ds-card-soft/strong`
  类，不自己写 backdrop-filter。
- **双主题自动成立**：语义令牌在 `[data-theme='dark']` 下整体换血，插件零适配；
  液态玻璃层（`.apple-liquid-app`）对 accent 按钮的水染重写同样自动作用于插件按钮。
- 校验姿势：插件包审核时 grep 禁 `#[0-9a-f]{3,8}` 与 `rgba?\(` 于插件样式产物
  （豁免：透明度黑白可用 ds 令牌 + color-mix 表达）。

### 7.4 与 DSH slots 概念的映射对照

| DSH 概念 | Juscite 对应 | 差异说明 |
|---|---|---|
| 类型化 SlotMap + 声明合并（slot key/cardinality/scope） | 第 7.2 表五族 slot key + 清单约束 | Juscite 先收敛为五族（大概 UI），不照搬全量层级树 |
| `ctx.slots.register()` + `ui-renderer` 统一挂载 | 各 slot 宿主组件内的注册表 + lazy React 挂载 | 同为"宿主渲染树、插件供组件"，渲染器不必独立成包 |
| 组件拿不到 ctx，只吃 owner props | props 由宿主注入（上下文 + t + 回调） | 一致，照抄 |
| `tool.call.toolview` 按工具名 keyed | SLOT-2 同构 keyed | 一致；未注册工具名回退宿主通用卡 |
| `conversation.session.header.views.actions` | SLOT-1 会话头动作 | DSH 挂 header views；Juscite 挂工具岛并位 |
| `conversation.input.activity` | SLOT-4 composer 活动区 | 命名同源，Juscite 限胶囊芯片/+菜单两形态 |
| 审批详情（interaction 包 + 卡片） | SLOT-5 审批详情只读区 | Juscite 明确禁插件代办决断按钮（更严） |
| `ui-theme` 独占令牌、插件只准语义别名、R4-R28 圆角档 | 7.3 节 ds-* 令牌策略 + 圆角五档 | 同构；Juscite 档位取自己实测值（12-24px） |
| 桌面 = Electron 壳加载同一 Web 应用，插件零改动复用 | Juscite 本身就是 Electron + React renderer | 前提天然成立 |
| 自由 webview/iframe 插件面（DSH 也不存在） | 不提供；桌面 `<webview>` 仅宿主内置浏览器面板 | 一致，双宿主同守此界 |

### 7.5 v2 施工残项（具名，批4-01）

- **生态真包挂载**：真实生态 UI 插件（dsh-context@0.86.0 解剖实证）注册的 slot 键
  属 DSH 拥有者组件域（`conversation.view` / `conversation.chat.assistant-actions` /
  `conversation.input.overlay` / `plugins.bundle.config` / 侧栏合成），不落本宿主五族
  声明面；真包域挂载需增声明 DSH 会话域键 + shim 其 `@deepseek-ai/dsh-client-ui-primitives`
  组件库外键（表外键现具名 `bridge_unsupported_module` 拒）。验收载荷 = 真实 wire 形态
  合成插件（probes/fixtures/dsh-ui-five-slots，PROVENANCE.md 具名解剖证据）。
- **会话域重登记**：thread 切换清空全部会话域登记（卸载半成立）；插件在新会话面的
  re-register 需 DSH session-ctx 事件面（未施工）。
- **marketplace/HMR/插件安装面**：照票后置（批2-01 残项口径不变）。

## 8. v2 令牌收敛施工备注（issue #4 第 0 步）

1. **双蓝归一**：accent 单一正本 = base-shell `--ds-accent`（浅 `#007aff`/深
   `#0a84ff`）；`--lg-accent` 与液态玻璃层 `--ds-accent` 覆盖线退役（运行时渲染值
   不变）。旧族字面（rgba(0,136,255,…)/rgba(51,156,255,…)/#0088ff）全壳归一到正本族；
   CodeMirror 编辑器主题（lib/code-highlighting.ts 的 #339cff 家族）为编辑器主题面，
   不属 UI 令牌层，未动。
2. **三族绿归一**：`--ds-success-soft`/`--ds-danger-soft` 旧 emerald/red-500 rgba
   → 主色同族；审批"允许"钮 `bg-emerald-600` → `bg-ds-success`；审批/追问出错卡
   red 字面 → danger 令牌族。功能徽章散点的 Tailwind emerald/red 实体族（非 token
   面）未动。
3. **审批裸值蓝**：`--ds-approval-wash-from/to` = accent 派生 color-mix（8%/12%），
   追问卡/侧栏点环同族收敛。
4. **字号死令牌**：caption 12/label 13（含 `.ds-caption/.ds-label` 类与 Tailwind
   档）全库零消费实证退役；双 body 归一（Tailwind body 档 → `var(--type-body)`）。
5. **圆角阶梯成文**：见 YAML `radius-ladder`（composer 菜单面板 26px→24px 为唯一
   归档改动；32px 英雄卡与设备框按豁免规则成文）。
6. **具名发现（v2 新账，待业主裁决）**：Tailwind 3.4 对 `var()` 色不生成 `/NN`
   透明度修饰类（v4 才有 color-mix 路径）——全库 **448 处** `border-accent/NN`、
   `ring-accent/NN`、`bg-ds-*/NN` 等类**静默未生成**（构建产物逐一样本核验，
   border/bg/ring 实际回退 currentColor/无底）；本批只修复票面具名卡面（审批卡/
   追问卡/时间线信息条），全库 448 处改写（color-mix 任意值形态）会引发全应用
   视觉轮，按 DoD「装机视觉轮留打包轮」留账，不在本票擅动。
7. **editorPicker 残件**（批4-01 项 3）：菜单本体已于 B0-R7 移除、i18n 三死键已于
   批3-01 清理；本轮全库复扫零残件（仅存历史注记注释与 `defaultEditorId='system'`
   系统直开语义面），兜底施工无必要。
