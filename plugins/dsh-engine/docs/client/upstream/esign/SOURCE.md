# P01-W16 esign 上游签署准备原件

- 来源仓库：`esign`（`2-观察/esign/20261206_克隆/esign`）
- 许可：**AGPL-3.0**（根目录 `LICENSE` 已逐字节复制为同目录 `LICENSE.txt`；不得标为 MIT 或其他宽许可）。
- 随附文件：
  - `PdfTools.jsx`：来自 `apps/esign/src/components/pdf/PdfTools.jsx`（原样保留）
  - `PageReorderModal.jsx`：来自 `apps/esign/src/components/pdf/PageReorderModal.jsx`（原样保留）
  - `DownloadPdfZip.jsx`：来自 `apps/esign/src/primitives/DownloadPdfZip.jsx`（原样保留）
  - `pdf-widgets.js`：从 `apps/esign/src/constant/Utils.js`（`handleRemoveWidgets` / `reorderPdfPages` / `deletePdfPage`）摘取适配的纯函数与重入安全弹层状态机、批量下载组包规划器（错误显式上抛，不吞异常）。
- 未随附 `Utils.js` 全量（168 KB 含无关 Parse/UI/i18n 依赖）。

## P03-W53 esign 签署控件族原件随附

- 来源仓库：`esign`（`2-观察/esign/20261206_克隆/esign`）
- 许可：**AGPL-3.0**（根目录 `LICENSE` 已留存于同目录 `LICENSE.txt`，**不得标为 MIT 或其他宽许可**）。
- 新增原件与适配：
  - `signature-tabs/{DefaultSignature,Draw,PenColorComponent,TypeSignature,UploadImage}.jsx`：来自 `apps/esign/src/components/pdf/tab/`（原样保留）。
  - `useWidgetHistory.js`：来自 `apps/esign/src/hook/useWidgetHistory.js`（原样保留）。
  - `WidgetHistoryControls.jsx`：来自 `apps/esign/src/components/pdf/WidgetHistoryControls.jsx`（原样保留）。
  - `WidgetsValueModal.jsx`：来自 `apps/esign/src/components/pdf/WidgetsValueModal.jsx`（原样保留）。
  - `PlaceholderCopy.jsx`：来自 `apps/esign/src/components/pdf/PlaceholderCopy.jsx`（应用 A0219 三处修正：按 `key` 过滤不误删同 x 控件、`Width`/`width` 与 `Height`/`height` 大小写兼容、异尺寸页缩放边界钳制）。
  - `pdf-widgets.js`：在 `P01-W16` 既有导出基础上追加 16 类控件枚举、默认工厂、服务端/客户端同源校验规则、`prefill` 白名单与参与人剔除（保留 `viewer`/`approver` 显式策略）、5 模式批量复制纯函数、`useWidgetHistory` 纯 reducer 与键盘守卫、`computeStampRect`（修正 CropBox `x0` 并支持 0/90/180/270 四旋转）及 `embedWidgetsToDoc`/`flattenPdf` 适配器。

## P03-W12 esign 核验页与生命周期参考原件随附

- 来源仓库：`esign`（`2-观察/esign/20261206_克隆/esign`）
- 许可：**AGPL-3.0**（根目录 `LICENSE` 已留存于同目录 `LICENSE.txt`，**不得标为 MIT 或其他宽许可**）。
- 新增原件：`VerifyDocument.jsx`（来自 `apps/esign/src/pages/VerifyDocument.jsx`，原样保留用于 OID 映射表与结构展示参照）。
- 适配与补强：`docs/signing.js` 提供真实 PKCS#7/CMS 密码学验签（基于随包 Python `cryptography` 的 X.509/ASN.1 DER 解析、`ByteRange`/`Contents` 范围检查、摘要比对与 RSA/ECDSA 公钥验签，修复原 `VerifyDocument.jsx:502-512` 仅按日期落 `isValid` 的缺陷）、自签（无其他收件人即 `completed`）、AcroForm `/Sig` 域嵌入及文档生命周期动作（owner 强校验、撤回与拒签分账、重建保历史 artifact 且新 ID）。
- 离线依赖说明：`pkijs@3.4.3` 在当前离线环境中未安装于 `docs/node_modules`，因此服务端验签采用本机随包 Python `cryptography` 实现真实密码学验签，未伪造任何校验结果。

## P13-W156 PDF 控件预填与标注来源高亮（U0307 / U0314 / U0317 / U0324）

- 来源仓库：`esign`（`2-观察/esign/20261206_克隆/esign`）
- 许可：**AGPL-3.0**（沿用同目录 `LICENSE.txt`，**不得标为 MIT 或其他宽许可**）。
- 参照/适配来源：
  - `apps/esign/src/constant/Utils.js:1475-1488`（`widgetDataValue`）与 `:4314-4383`（`updateDateWidgetsRes`）：适配为 `plugins/dsh-engine/docs/client/pdf-widget-prefill.jsx`，移除 `localStorage.Extand_Class` 全局优先级、限定同 role/同 type 同步并显式报冲突值、保留 y 容差 5px 再按 x 排序与删空 `prefill` 角色、日期保明确格式/时区、只读字段不可改、校验 `minSelect`、仅另存副本不写签章/不发邮件。
  - `apps/esign/src/components/pdf/WidgetsValueModal.jsx:98-122`：`isSave` 同值编辑器两入口语义（`template` 与 `document`）。
- 标注高亮来源：`OpenContracts`（**MIT**，`useViewerBindings.tsx` 与 `convert.ts` 受控语义，落于 `plugins/dsh-engine/docs/client/annotation-view.tsx`）。


