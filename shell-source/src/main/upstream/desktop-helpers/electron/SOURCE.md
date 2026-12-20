# desktop-helpers阅卷 window-close-coordinator 来源登记（P11-W51 A0682）

来源：desktop-helpers阅卷 20261205 克隆 `juscite-desktop-helpers阅卷-261205-v1.1.13`
（`source/electron/window-close-coordinator.cjs`，85 行）。来源仓库**无许可文件
（NONE：未授予复制权）**——照搬依据业主对自有接手件的授权（业主 2026-12-08
定照搬，条款照记，对外发布前由业主掌握）；本目录原文件逐字节复制留存
（`cmp` 核对一致），未标注任何宽许可。

| 文件 | 原路径 | 说明 |
|---|---|---|
| `window-close-coordinator.cjs` | `source/electron/window-close-coordinator.cjs` | 逐字节复制（`cmp` 一致）。`WINDOW_CLOSE_CONFIRMATION` 常量、`createWindowCloseCoordinator` 的 `requestPending` 防重入与窗口身份核对（确认期间 `getWindow()` 变窗即放弃）语义来源。原件无相对 require，无需改 require 路径后缀。 |

本仓适配：`shell-source/src/main/index.ts` 主窗 `close` 事件接线——仅当本窗有
未保存编辑标志（renderer 经 `window:close-dirty` IPC 上报的 dirty 状态）时走
`request()` 弹 `WINDOW_CLOSE_CONFIRMATION` 原生确认；无未保存编辑保持现关闭
行为；`minimize_to_tray`/托盘语义一字不动；确认（`request()` 返回 true，即已向
该窗 webContents 发 `tg:window:close-requested`）后由接线侧对**同一窗口**放行
关闭（按窗口身份，确认期间换窗不误关新窗）。`confirm()/cancel()/reset()` 等
原件 API 原样保留（本接线未使用 `confirm()` 的 `app.quit()` 面——单窗关闭不等
于应用退出，语义差异如实在此说明）。
来源同时登记于 `plugins/dsh-engine/PROVENANCE.md` 的 P11-W51 节。
