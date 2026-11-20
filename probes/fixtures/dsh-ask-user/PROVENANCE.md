# PROVENANCE — probes/fixtures/dsh-ask-user

- **来源（真插件本体）**：`@deepseek-ai/dsh-tool-ask-user` 官方 DSH 生态工具插件
  （安装版 DSH 发行物中的编译产物 index.js，与官方仓
  `packages/interaction/tool-ask-user` 同源）。
- **本地原件**：`D:\Codex\1.法律工作区\juscite工作区\dsh-askuser-index.js`
  （批1 深挖期留档，docs/module-contract-20261117.md §0.1 以其为实测活样例）。
- **逐字节保真**：`index.js` 为原样拷贝（零修改）；
  SHA-256 = `bd67c94dcecde5c8c0211a5f347fd28ae9c650d631a5d7f4d6f285dd13250438`，
  324 行。`package.json` 与 `cordis.patch.yml` 为探针侧**合成包装**（形状按
  P1-HOST-API.md §1.3 官方 bundle 语法；名字沿用上游 npm 包名 `@deepseek-ai/dsh-tool-ask-user`）。
- **上游版本锚**：DSH 0.2.2-rc.5（官方仓浅克隆 `.tmp-dsh-study/dsh`，
  `package.json:4`）；许可 MIT（`packages/interaction/tool-ask-user/package.json`
  license 字段，官方仓全仓 MIT）。
- **用途**：批2-01（issue #1）验收画像「DSH 官方生态随便挑一个工具类真插件，
  扔进本仓能挂载能跑」的具名验收载荷（probe-b2-dsh-plugin-host.mjs）。
- **边界**：上游包的 `dependencies`（@deepseek-ai/dsh-tools / schemastery /
  dsh-user-questions）由本仓 `runtime/dsh-shims/` vendor-name shim 包在挂载
  staging 时以 junction 进驻解析——宿主不携带 DeepSeek 私有包。
