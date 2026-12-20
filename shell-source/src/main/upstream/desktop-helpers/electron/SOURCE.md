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

---

# desktop-helpers阅卷截图全套与打印原件来源登记（P11-W52 A1077/A1076）

来源：desktop-helpers阅卷 20261205 克隆 `juscite-desktop-helpers阅卷-261205-v1.1.13`
（`source/electron/screen-capture/` 全目录与 `source/electron/bridge/constants.cjs`、
`bridge/printing.cjs`）。来源仓库**无许可文件（NONE：未授予复制权）**——照搬依据
业主对自有接手件的授权（业主 2026-12-08 定照搬，条款照记，对外发布前由业主掌握）；
未标注任何宽许可。

## screen-capture/（逐字节复制，`cmp` 一致 ×10）

| 文件 | 原路径 | 说明 |
|---|---|---|
| `manager.cjs` | `source/electron/screen-capture/manager.cjs` | 逐字节复制。`ScreenCaptureManager`：选择会话 token+sender 双校验、预算（8 图/36MP/512MB 解码）、取消、隐藏既有置顶窗、`lockDownLocalWindow`（拒导航+非 file:/blob: 一律 cancel 的闭集拦截）语义来源。原件 require `../bridge/constants.cjs`（DesktopBridgeError）与 `./geometry.cjs`，按同目录结构落位后相对路径不变。 |
| `geometry.cjs` | `source/electron/screen-capture/geometry.cjs` | 逐字节复制（施工单「逐字不改」）。归一化选区→像素矩形、显示器签名、置顶窗初始 bounds/cascade。 |
| `selector.html/.css/.js/selector-preload.cjs` | 同源 | 逐字节复制 ×4。截图选择器窗口资源（CSP `default-src 'none'`；预加载只暴露 onImage/confirm/cancel）。 |
| `preview.html/.css/.js/preview-preload.cjs` | 同源 | 逐字节复制 ×4。置顶预览窗资源（同 CSP；拒外网加载由 manager 的闭集拦截承担）。 |

## bridge/（constants 逐字节复制；printing 复制后适配）

| 文件 | 原路径 | 说明 |
|---|---|---|
| `bridge/constants.cjs` | `source/electron/bridge/constants.cjs` | 逐字节复制（`cmp` 一致）。`DesktopBridgeError`、`MAX_PRINT_HTML_BYTES` 等常量来源；实际对外通道在本宿主 `src/main/ipc.ts` 白名单映射，不开放原件通道面。 |
| `bridge/printing.cjs` | `source/electron/bridge/printing.cjs`（458 行） | **复制后适配**（原件不在此目录留全件；改动说明见该文件头注释）：保留 canonicalizeLocalPath/isSameLocalFile/isCancelledReason/classifyPrintFailure/printerDiagnosticDetail（只整数与布尔）/inspectPrinters（探测失败不伪装零打印机）/validatePrintDialogRequest/openPrintDialog（独立 partition 宿主窗、闭集 file:// 拦截、count===0 才 NO_PRINTER_AVAILABLE、显式 A4 pageSize、10 分钟超时兜底、closed=取消、finally 回收窗与临时目录）；删 download-manager/download-stream/state 三个依赖与 printHtmlToPdf 下载会话 wrapper（本宿主 HTML→PDF 主路径由 P02-W16 强化版 `upstream/desktop-helpers/printing.cjs` 承接，不留两份重复实现）；签名 `(state, options, ctx)`→`(options, ctx={window,deviceName?,copies?,allowedFiles?})`——sender 与文件范围由挂接处（`src/main/ipc.ts` print:system）负责；`allowedFiles` 为调用方受控校验后的追加放行集（打 PDF 原件 embed 引用，闭集语义不扩大）。 |

本仓适配：`src/main/index.ts` 实例化 `ScreenCaptureManager`（electron 能力全参数注入，
cjs 按 createRequire 两级候选加载）+ `ipc.ts` `screenshot:request`（结果只回调用方窗口）；
`ipc.ts` `print:system`（路径经 canonicalizeLocalPath+resolveInside 限授权工作区根内，
探测失败返回 `{ok:false,error:'printer_probe_failed',diagnostic:{code}}` 不伪装零打印机，
诊断只整数/布尔不记打印机名）。
来源同时登记于 `plugins/dsh-engine/PROVENANCE.md` 的 P11-W52 节。
---

# desktop-helpers阅卷截图选择器/预览 UI 补件适配（P13-W41 U0147）

来源：同上 P11-W52 节的 `juscite-desktop-helpers阅卷-261205-v1.1.13`（`source/electron/screen-capture/`）。来源仓库**无许可文件（NONE：未授予复制权）**——照搬依据业主对自有接手件的授权（业主 2026-12-08 定照搬，条款照记，对外发布前由业主掌握）；未标注任何宽许可。

P11-W52 已将本目录四件逐字节复制；本包按施工单只做 U0147 适配（改过的原文件不加文件头声明，改动说明落此处与 `plugins/dsh-engine/PROVENANCE.md` 的 P13-W41 节）：

| 文件 | 改动 |
|---|---|
| `selector.js` | 复制后适配：原 `ignoreClosedSession` 空 catch 吞掉所有 promise 错误 → 改为仅 `err.message` 含 `closed`（会话已关闭）静默，其余错误在浮层顶部具名错误条 `#errorbar` 显示（新增 `showError` 与 `errorbarElement`，confirm/cancel/Esc 三路共用）；`clamp/draw/pointer/八柄 resize/归一化坐标 confirm` 与其余行为逐字保留。 |
| `selector.css` | 追加一条 `#errorbar` 布局规则（浮层顶部全宽错误条；hidden 态由 UA `[hidden]{display:none}` 生效）；其余逐字节保留。 |
| `preview.js` | 复制后适配：追加 `pagehide` 时 `revokeObjectURL` 释放当前对象 URL（关窗不留 Blob 残留）；原「更新即释放」逻辑逐字保留。 |
| `preview.css` | 无改动（与原件逐字节一致）。 |
