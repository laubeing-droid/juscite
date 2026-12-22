# case-access-ref

AGPL-3.0. See LICENSE.txt.

- `backend/src/modules/documents/documents.context.service.ts（100 行完整类）` → `documents.context.service.mjs`。完整类转写为 MJS，方法名与错误语义逐个保留（canRead/readableContextRows/requireTarget/list/listContexts/add/remove/readableRows；repository 端口方法名 findDocumentById/listContextFiles/addContextFile/removeContextFile 同原件）；默认大 repository import 换构造函数显式注入的 { repository, errorFactory } 端口；DocumentPermissionError 判别改错误 name 标记；不迁 83 文件应用/PG。
- `backend/src/lib/previewSummary.ts` → `previewSummary.mjs`。buildPreviewSummary/extractPreviewSummaryText/DTO/generateSummary 逐段转写；模型/解析默认 import 换显式注入的 { extractText, complete } 端口；hasMeaningfulText 的 ≥25 个 ASCII 判据改为真实 CJK+字母数字字符计数（阈值逻辑保留，纯中文 100 字可摘要）；无模型回 NOT_RUN 新态（保原件不落假摘要）。

## P12-W22 补登（2026-12-23，A0699）

- `docs/template-provenance.json`（54 项模板来源/commit/作者/许可/attribution/sha256 清单）→ 原样复制至本目录 `template-provenance.json`（**AGPL-3.0**，不改标 MIT）。
- `docs/template-license.md`（再分发许可与署名全文）→ 原样复制至本目录 `template-license.md`。
- 登记口：`plugins/dsh-engine/docs/shelf.js`（`registerProvenance` / `getProvenance` / `/shelf/provenance`），不新增运行时 hash 校验。
