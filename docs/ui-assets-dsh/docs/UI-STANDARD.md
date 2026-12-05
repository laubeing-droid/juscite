# 前端 UI 标准（Juscite × DSH）

> 生效：2026-11-11 · 适用于 `..\juscite-runtime\packages\juscite\client-*` 的全部前端代码
> （面板、子 tab、输入区 chip、对话内工具卡）。
>
> 本标准的依据（本机 UI 设计技能 + 引擎设计系统）：
>
> - **unslop**（Damir Sokolovsky, CC BY 4.0）：去模板味审计清单与"九遍法"（间距→颜色→
>   图标→文案→字体→布局→细节→视觉→动效），本标准的 Do's/Don'ts 与检查项来自它。
> - **frontend-design**：设计方向要从产品本身长出来，不用默认模板。
> - **web-design-guidelines**（vercel-labs，2026-11-11 拉取 `command.md`）：可访问性、
>   焦点、表单、动效、长内容处理等工程规则。
> - **google-design-md**（`@google/design.md` CLI 0.4.0）：设计系统档案格式与校验。
> - **DSH 设计系统**：`..\juscite-runtime\packages\client\ui-theme`（语义 token、0.5px
>   发丝线、`--dsw-elevation-*`、`corner-shape`）与 `ui-primitives`。
>
> 配套文件：
> - [`DESIGN.md`](../DESIGN.md) —— 设计系统档案（token/组件/Do's & Don'ts，机器可读、
>   通过 `designmd lint` 0 error 0 warning）。
> - `UI-REVAMP.md` —— 原仓v4设计方向、视觉稿、落地记录与遗留，未随本档案入库；现行设计见[主仓设计规范](../../design.md)。
> - `REGRESSION.md` —— 原仓功能与视觉验收矩阵，未随本档案入库；当前验证入口见[开发指南](../../development.md)。

## 0. 文件地位与适用范围

| 文件 | 地位 |
|---|---|
| `DESIGN.md` | **设计系统**：token、组件规格、设计原则。改视觉先改这里。 |
| `docs/UI-STANDARD.md`（本文） | **工程标准**：怎么在插件里写、哪些不能做、怎么验收。 |
| `docs/UI-REVAMP.md` | 改版决策与视觉稿（v2/v3/v4）；历史记录，不驱动新开发。 |

适用对象：`client-cases`、`client-laws`、`client-redaction`、`client-docs` 四个 lazy-CJS
Client 包，以及任何新增的 `tool.call.toolview` 工具卡。**不适用于 DSH 原生界面**——对话、
文档预览、文件树、插件管理、MCP、Skills、日程、设置一律不重写，只在原生 slot 里扩展。

## 1. 设计原则

1. **原生优先**：能复用 DSH 的组件/界面就复用；插件只补法律业务实体（案件、当事人、
   法规、脱敏、文书、日程关联），不造第二套壳。
2. **纸墨与克制**：中性纸面 + 墨色文字 + 一个强调色；不用渐变、glow、彩色阴影、
   玻璃拟态。浓郁的视觉只允许出现在**内容本身**（如工具卡片里的条文排版）。
3. **一个浓墨点**：每个面板只有一个视觉主角（案件详情头、法规卡的"法名+条号"）。
   其余元素安静。
4. **编号即版式（签名）**：案号、条号、日期、金额、计数一律 tabular-nums；中文字号
   层级固定，不靠颜色堆叠。
5. **错误与空态也是界面**：错误=原因+下一步；空态=一句说明+一个动作；加载=骨架。

## 2. Token 标准

代码里**只允许** `var(--dsw-alias-*)`、`var(--dsw-elevation-*)`、`var(--dsw-radius-*)`
（若存在）、`var(--ds-font-family-code)`、`var(--dsw-static-*)`（仅主题文件用）。
具体 token 清单与解析值见 [`DESIGN.md`](../DESIGN.md)。

- **颜色**：0 处 `#hex`、0 处 `rgb()/rgba()` 字面量（`tools/check-ui-standard.mjs` 强制）。
  状态只用「圆点 + 文字」，不用彩色底 badge；唯一强调色 = `--dsw-alias-link`。
- **字号**：只允许 11 / 12 / 12.5 / 13 / 13.5 / 14 / 15 / 19 / 20 / 21 / 25（px）。
- **字重**：只允许 400 / 500 / 600（600 仅标题）。
- **字体**：系统栈 + 中文系统字体；代码/条号可用 `--ds-font-family-code`。
- **间距**：4px 网格（4/8/12/16/20/24/32/40）；列表行 44/48/56/64。
- **圆角**：控件 6/8/10（primitives 自带 md=12、sm=8）、卡片 12、大卡/工具卡 22、
  面板 16、胶囊 999；内圆角 = 外圆角 − padding。
- **边框**：0.5px 发丝线（`--dsw-alias-border-l1/l2/l3/l4`），不要 1px 以上实线。
- **阴影**：只允许 `--dsw-elevation-panel` / `--dsw-elevation-prominent`。
- **暗色**：不判断主题、不写死颜色；`body[data-ds-dark-theme]` 下 token 自动切换。
  `probe-ui-visual.mjs` 会强制截图暗色。
- **禁止**：`!important`（除非有注释说明的第三方覆盖）、`transition: all`、
  `outline: none`（除非同时提供 `:focus-visible` 环）、`text-shadow`、emoji 图标。

## 3. 组件标准

一律使用 `@deepseek-ai/dsh-client-ui-primitives`（lazy-CJS 内
`require('@deepseek-ai/dsh-client-ui-primitives')`，调用点 try/catch 回退原生语义元素；
根节点标记 `data-primitives="1"`）。纯工具卡（如 `client-laws`）可以只用 token 卡片。

| 场景 | 组件 | 要求 |
|---|---|---|
| 主操作 | `Button variant="primary"` | 每屏最多一个；中文具体动词（新建案件/保存） |
| 次操作 | `Button variant="ghost/outline"` | 并列操作高度一致；危险操作 quiet 红色文本 |
| 搜索/表单 | `Input` | 有 label 或 placeholder；回车可提交 |
| 面板/详情 tab | `SegmentedTabs` | `md`/`sm`；钩子挂内层 label span |
| 布尔开关 | `Switch` | 变更立即生效或明确保存按钮；无中间态歧义 |
| chip/筛选 | `Pill` | 24px；hover 才描边 |
| 状态 | 圆点 + 文字（`StateDot`/`Tag`） | 不用彩色底 badge |
| 浮层 | `MenuSurface`/`Menu`/`Modal`/`Tooltip` | portal 到 body；`--dsw-elevation-prominent` |
| 加载 | 骨架条（`--dsw-alias-bg-skeleton`） | 尊重 `prefers-reduced-motion` |

**状态矩阵**：每个交互组件必须有 default / hover / active / focus-visible / disabled；
每个数据区域必须有 loading / empty / error / 成功。错误显示 Host 返回原文，不吞错。

**图标**：线性图标，1.5px stroke，16/18px，颜色继承文字角色，`aria-hidden="true"`
（装饰）或 `aria-label`（独立按钮）；**禁止 emoji**。

## 4. 交互与可访问性标准（adapted from Web Interface Guidelines）

- **语义元素优先**：动作 `<button>`，导航 `<a>`，表单 `<label>`；不用 `<div onClick>`。
- **焦点**：每个可交互元素有 `:focus-visible` 可见焦点环；禁止裸 `outline:none`；
  `:focus-visible` 优于 `:focus`（点击不出现焦点环）。
- **键盘**：Tab 顺序符合视觉顺序；弹层 Esc 关闭；Enter/Space 触发按钮；高亮行可键盘操作。
- **图标按钮**必须 `aria-label`；装饰图标 `aria-hidden="true"`；图片有 `alt`（或空 alt 装饰）。
- **表单**：控件有可点击 label（`htmlFor` 或包裹）；错误就近显示 + 提交时聚焦第一个错误；
  `autocomplete`/`name` 按语义填写；不要阻止粘贴。
- **异步反馈**：错误/成功提示、校验用 `aria-live="polite"`；加载态结束用「…」（如「保存中…」）。
- **危险操作**：删除必须确认（Modal）或可撤销，不允许点一下立即删。
- **动效**：只动 `transform`/`opacity`，200ms 内 ease-out；尊重 `prefers-reduced-motion`；
  禁止循环/弹跳；hover 不做放大位移。
- **长内容**：文本容器 `min-width:0` + `truncate`/`line-clamp`；列表行在 flex 列容器里
  `flex:0 0 auto`（v4 落地时踩过的坑，会压扁行导致文字重叠）。
- **日期/数字**：展示用 `Intl.DateTimeFormat` / `Intl.NumberFormat` 或 `tabular-nums`，
  不手写格式串；金额与计数带单位。
- **暗色**：`color-scheme` 由 DSH 主题处理；原生 `<select>` 在暗色下显式使用 token
  背景/文字（已由基样式覆盖时不要重复写死）。

## 5. 文案标准（中文界面）

- **具体动词**：「新建案件」「保存模板」「标记已核查」，不用「提交」「继续」这类模糊词。
- **主动语态**：「导入失败，请检查文件格式」而不是「文件不被支持」。
- **错误 = 原因 + 下一步**：显示 Host 原文 + 可执行动作（重试/检查输入/去设置）。
- **空态 = 邀请动作**：「还没有案件，新建第一个案件」+ 按钮，不渲染空白面板。
- **标点**：省略号用「…」；中文引号用「」；句末不加句号（短标签/按钮）。
- **数字**：计数用阿拉伯数字（8 条命中），单位与数字之间按中文习惯留窄空。
- **禁止**：感叹号、emoji、营销词（supercharge/seamless/魔法）、无来源的夸张表述。
- **术语一致**：案件/当事人/阶段/笔记/任务/日程/脱敏/文书/法规，与 Host 工具名一致。

## 6. 布局与响应式标准

- 面板骨架：标题行（标题 19px/600 + 计数 + 主操作）→ 可选筛选行 → 内容区。
  面板 padding 32-40；卡片 padding 16-20。
- 案件面板：列表 380px + 详情自适应；列表行 56-64px；详情标题 25px/600 + 编号行
  （13.5px tabular）+ 7 个子 tab。
- **断点**：内容宽度 < 1180px 列表收窄（380→320）；脱敏扫描分栏 < 1100px 上下堆叠。
  不实现移动端（DSH 是桌面应用），但要保证 1024 宽可用、不横向滚动。
- **滚动**：只有内容区滚动（`min-height:0` + `overflow:auto`）；页面本身不滚。
- **浮层**：portal 到 body；`overscroll-behavior: contain`；不会被裁切。

## 7. 代码标准

```js
window.__ModuleLoader__.load({
  id: '@juscite/dsh-client-xxx',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const CSS = `...`                     // 只含 token；每个类前缀唯一（.jc-/.jl-/..）
    // 纯渲染组件：不发请求、不读业务数据、不做 I/O
    return { inject: ['slots'], apply(ctx) {
      ctx.effect(() => { const style = ensureStyle(); return () => style.remove() })
      ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(...)))
    } }
  },
})
```

- **文件结构**：`client.js` 手写 lazy-CJS；样式内联字符串 + 固定 style id；不要新增
  require（`react` / `react-dom` / `@deepseek-ai/dsh-client-ui-primitives` 之外禁止）。
- **数据**：全部走 Host 的 Connection 鉴权 HTTP（`api/...` 相对 base）；写后重拉，
  不做本地权威缓存；错误显示 Host 原文。
- **钩子**：`data-juscite` 钩子是验收探针契约，**只增不改不删**；命名 kebab-case，
  列表行带 `data-*-id` 便于断言。
- **样式作用域**：所有选择器以包前缀开头，不写全局标签/类；`ctx.effect` 负责移除 style。
- **无 console.log**；调试用 `console.debug` 也要在提交前删。
- **自检**：复制成 `.mjs` 跑 `node --check`；改 UI 后必须过 checker + 截图探针。

## 8. 验收门禁（每个 UI 改动必跑）

```powershell
# 1) 机械标准（颜色字面量/字号/字重/圆角/焦点/动效/primitives）
node tools\check-ui-standard.mjs

# 2) 设计系统档案校验（0 error 0 warning 才算过）
npx.cmd -y -p '@google/design.md' designmd lint DESIGN.md

# 3) 视觉截图：三面板 × 亮/暗/1024 + 案件详情 + 日程
node tools\probe-ui-visual.mjs

# 4) 对应功能探针（改哪个包跑哪个，至少一组）
node tools\probe-cases-ui.mjs
node tools\probe-redaction-ui.mjs
node tools\probe-docs-ui.mjs
node tools\probe-laws-ui.mjs
node tools\probe-schedule-ui.mjs
```

提交要求（缺一不可）：

- [ ] `check-ui-standard.mjs` 退出码 0；
- [ ] `designmd lint DESIGN.md` 0 error 0 warning；
- [ ] 相关 `probe-*-ui.mjs` 退出码 0，截图更新到 `shots/`；
- [ ] 亮色 + 暗色 + 1024 窄宽截图齐（新面板补进 `probe-ui-visual.mjs`）；
- [ ] 文档更新（`UI-REVAMP.md` 落地记录 / 本标准的例外）；
- [ ] `git commit` + `git push origin main`；引擎改动另存补丁到 `docs/patches/`。

## 9. 合规现状（2026-11-11）

| 包 | 颜色字面量 | 字号/字重/圆角 | 焦点环 | primitives | 状态 |
|---|---|---|---|---|---|
| `client-cases` | 0 | 合规 | 合规 | Button/Input/SegmentedTabs/Pill | ✅ |
| `client-laws` | 0 | 合规 | 合规 | 纯卡片（豁免） | ✅ |
| `client-redaction` | 0 | 合规 | 合规（2026-11-11 补齐 focus-visible） | Button/Input/SegmentedTabs/Switch/StateDot | ✅ |
| `client-docs` | 0 | 合规 | 合规（同上） | Button/Input/SegmentedTabs | ✅ |

**已知遗留**（以下保留2026-11-11原仓 `UI-REVAMP.md` §6记录，原页未随本档案入库；当前验证范围见[验证说明](../../verification.md)）：

1. 案件列表 1024 宽下元信息省略偏早（标题完整）；
2. 法规工具卡只截了亮色截图；
3. 与 DSH 原生设置页的并排视觉对比未做。

**例外流程**：确需突破本标准时，在 `UI-REVAMP.md` 记「例外 + 理由 + 到期点」，
并在 `check-ui-standard.mjs` 的规则里注释；不允许静默跳过。

## 10. 参考与许可

- unslop —— Damir Sokolovsky（@heydamir），CC BY 4.0。本标准的审计清单与修复顺序
  改编自它，保留署名。
- frontend-design、web-design-guidelines、google-design-md —— 本机技能；
  web 指南源：`https://raw.githubusercontent.com/vercel-labs/web-interface-guidelines/main/command.md`
  （2026-11-11 拉取）。
- `@google/design.md` CLI `0.4.0`（`npx -y -p '@google/design.md' designmd lint DESIGN.md`）。
- DSH（deepseek-harness）MIT；设计 token 与组件来自引擎 fork
  `packages/client/ui-theme` 与 `packages/client/ui-primitives`。
- 外部产品（含 upstream-doc-tools，PolyForm Noncommercial 1.0.0）只借鉴结构，不复制素材/文案/代码。
