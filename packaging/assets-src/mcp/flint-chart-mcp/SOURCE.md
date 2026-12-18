# SOURCE — 随包 flint-chart-mcp 1.2.0（P12-W87 / D009）

- 上游包：`flint-chart-mcp` **1.2.0**（npm 官方包，Microsoft Corporation，MIT）。
  上游仓库：https://github.com/microsoft/flint-chart （`packages/flint-mcp`）。
- 取材：整目录复制自方案目录 `补读源码/Flint现成包/source/package`
  （原 tgz 解包固定；8618 个文件，241,798,954 字节），未改任何上游文件：
  `dist/`、`assets/`、`node_modules/`（196 个顶层已安装包及其嵌套依赖闭包）、
  `package-lock.json`、`package.json`、`LICENSE`、`README.md` 均原字节保留。
- 本目录仅新增三件 Juscite 随包元数据：`SOURCE.md`（本文件）、
  `LICENSE.txt`（上游 `LICENSE` 的逐字节副本，便于通知/许可工具识别）、
  以及包外仓库根 `.gitignore` 对 `node_modules/` 的例外（不改变本目录内容）。
- 运行方式（Juscite 壳主进程固定接线）：
  `node dist/cli.js --transport stdio --disable-file-reference`。
  仅走 stdio；不启用 CLI 的 HTTP 模式（其默认绑定 0.0.0.0），不入本包接线。
  `--disable-file-reference` 与 `dist/cli.js` 的 `resolveDataSource` 共同拒绝：
  远端 `data.url`（不发起网络取数）与本机 `file:`/路径 `data.url`；数据仅从
  inline `data.values` 进入，渲染在本机进程内完成。
- 许可：本包 MIT，全文见 `LICENSE`（`LICENSE.txt` 为同字节副本）。
  `node_modules/` 内各第三方依赖保留其自身 package 目录中的 `LICENSE*` /
  `package.json` 许可声明。其中 Windows 原生绑定
  `@resvg/resvg-js-win32-x64-msvc` 2.6.2 声明 MPL-2.0，
  `@napi-rs/canvas-win32-x64-msvc` 1.2.1 声明 MIT；原生二进制未改动。
  不宣称已对全部第三方依赖完成逐组件法律审查；对外发布前由业主/主审核定。
- 来源登记同步见 `plugins/dsh-engine/PROVENANCE.md` 的 P12-W87 节；
  `packaging/THIRD-PARTY-NOTICES.md` 由 `packaging/scripts/gen-notices.mjs` 生成。
