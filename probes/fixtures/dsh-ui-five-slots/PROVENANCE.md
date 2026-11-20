# PROVENANCE — probes/fixtures/dsh-ui-five-slots

- **性质**：批4-01（issue #4 项 1）验收载荷。**合成插件、真实 wire 形态**：
  本包全部内容为本仓合成的「带 UI 的 DSH client 插件」，其 wire 格式不是
  发明——逐位对照 DSH 生态真实 UI 插件的 client bundle 解剖实录（下条）。
- **wire 格式证据（生态真包解剖）**：`dsh-context@0.86.0`（npm 正式包，
  Apache-2.0，github.com/bowenliang123/dsh-context）的 `lib/client.js`
  （980,889 字节，2026-11-21 经 npm pack 下载解剖）：
  - 自注册形状：`window.__ModuleLoader__.load({id:'dsh-context',factory:e=>{...}})`；
  - factory 外键面：仅 `e("react")` / `e("react/jsx-runtime")` / `e("react-dom")` /
    `e("@deepseek-ai/dsh-client-ui-primitives")` 四键；
  - 模块导出：`{name:'dsh-context', inject:['slots','locale'], apply}`；
  - slot 登记两段式：`ctx.slots.inject(key, () => ctx.slots.register({name, id,
    order, locale, label}, props => createElement(Comp, props)))`。
  - 对照参照：docs/internal/research/2026-11-19-DSH-compat-and-absorb/
    notes-plugin-ui.md §3 形态 A + §8.3（dsh-context 五 UI 入口）。
  - 本仓留存解剖原件：docs/internal/tmp-dsh-context-inspect/package/
    （tarball `dsh-context-0.86.0.tgz`，审计后可清）。
- **合成边界（诚实声明）**：本 fixture 的 UI 内容（五族 slot 注册 + 组件树）
  为本仓编写（非生态包代码拷贝）。生态真包（dsh-context）的 slot 注册键
  （conversation.view / conversation.chat.assistant-actions /
  conversation.input.overlay / plugins.bundle.config）在 DSH 拥有者组件语义
  下不属于本票五族声明面——真包五族域挂载需另行声明 DSH 会话域键 + shim
  其 `@deepseek-ai/dsh-client-ui-primitives` 组件库依赖，为具名残项
  （design.md v2 §8 残项）。故「DSH 生态带 UI 插件真实挂载」的验收口径 =
  真实 wire 通道（blob script → __ModuleLoader__ 懒 CJS 表 → apply(ctx)）
  + 真实形状插件，DOM 断言在真 dev 壳（probe-b4-ui-slots）。
- **包装**：`package.json` / `cordis.patch.yml` 形状按 P1-HOST-API.md §1.3
  官方 bundle 语法（与 probes/fixtures/dsh-ask-user 同构）；Node 半端
  lib/index.js 为零工具占位模块（真实生态带 UI 插件同为 Node+client 双端包）。
- **用途**：probe-b4-ui-slots.mjs（runtime 侧 client-bundles 出线面 + dev 壳
  五族 slot 逐族 DOM 冒烟 + 错误围栏）。
