# esign (AGPL-3.0)

- 上游仓库：`esign`（本地克隆 `20261206_克隆/esign`）
- 许可证：**AGPL-3.0**（全文见同目录 [LICENSE.txt](./LICENSE.txt)，不得标为 MIT）
- 涉及原件：`apps/esignServer/utils/workflowUtils.js`（:1-48，`findPlaceholderIndex`、`findPendingPriorSigner`）
- 参考线索（未直接复制）：`apps/esignServer/cloud/parsefunction/pdf/PDF.js:433-450`、`migrationdb/createNormalizedEmailUnqiue.js`、`cloud/parsefunction/ContactBookSignupOtp.js`
- 适配目标：`plugins/dsh-engine/docs/upstream/esign/workflow-utils.js`（P14-W08 / A0221）
- 局部修正：
  1. `findPendingPriorSigner` 新增 `allowedActions = ['Signed']` 参数，显式支持业务配置的 action 集合（如 `['Signed', 'Approved']`）；
  2. `isCompletionRelevant` 排除 `prefill` 与 `viewer`（均不阻塞顺序门）；
  3. 文件头注明「SendinOrder 只排邀请顺序，Strict 才排提交顺序；viewer/prefill 不计入阻塞」。

## P14-W09（A0222 / A0223 / A0224 / A0225）

- 涉及源文件：`apps/esignServer/cloud/parsefunction/{ContactBookSignupOtp.js,pdf/PDF.js,SendMailOTPv1.js,triggerEvent.js,DocumentAftersave.js,declinedocument.js}` 与 `apps/esign/src/pages/PdfRequestFiles.jsx:1209`
- 目标文件：`plugins/dsh-engine/docs/signatures.js`（增量追加 OTP/审计/有效期/拒签）、`plugins/dsh-engine/docs/client/signatures-client.js`（审计/延期/拒签通知重发 UI）
- 改造说明：以 `node:crypto.randomInt` 替换原 `Math.random`，仅存 SHA-256 哈希；10 分钟过期、60 秒冷却、5 次错误锁定、一次消费；资源会话限本请求；审计 `actor`/`ip` 取服务端事实；拒签事务与独立通知失败状态分离。
- 许可证：**AGPL-3.0**（沿用本目录 `LICENSE.txt`，不得改标为 MIT）。

## P14-W54 增补（A0506 / AGPL-3.0）
- 涉及原件：`apps/esignServer/utils/brandContext.js`（六纯函数：`escapeHtml`、`resolveDeploymentBrand`、`resolveBrandContext`、`renderEmailLogo`、`renderEmailHeading`、`colorToPdfRgb`）
- 适配目标：`plugins/dsh-engine/docs/upstream/esign/brand-context.js`
- 局部修正：删除直接读 `process.env` 分支、删除 esign 营销默认 logo/投诉地址/远程字体 CDN 常量、输入改 `{orgProfile:{letterhead,logoAssetId,accentColor,emailSignature}}`、保留 `escapeHtml`/`colorToPdfRgb` 原算法。

## P14-W10 增补（A0297 / A0298 / AGPL-3.0）
- 涉及原件：`apps/esignServer/cloud/parsefunction/pdf/{PDF.js,Placeholder.js,GenerateCertificate.js}`
- 适配目标：`plugins/dsh-engine/docs/upstream/esign/{Placeholder.js,pdf-process.js,GenerateCertificate.js}`
- 许可证：**AGPL-3.0**（沿用本目录 `LICENSE.txt`，不得改标为 MIT）。
- 离线依赖说明：`esignServer/package.json` 原声明 `@signpdf/* ^3.3.0`、`pdf-lib ^1.17.1`、`@pdf-lib/fontkit ^1.1.1`、`node-forge ^1.3.3`；当前离线环境未预装上述 npm 包，故 `pdf-process.js` 与 `GenerateCertificate.js` 沿 `P03-W12` 同路线由本机随包 Python `pymupdf` + `cryptography 50.0.0` + `reportlab` 实现真实表单压平、标准 `adbe.pkcs7.detached` 分离签名、多页 CJK 证书与数学验签。

## P14-W12 批量签署、通知邮件模板与催签提醒（A0503 / C032 / A0277 / A0444）

- 许可：**AGPL-3.0**（沿用同目录 `LICENSE.txt`，**不得标为 MIT 或其他宽许可**）。
- 新增 `batch-signing.js`：复制适配自 `apps/esignServer/cloud/parsefunction/createBatchDocs.js:14-32,45-88`（`mapWithConcurrency` + `sendOwnerSummaryEmail` 汇总组装）及 `pdf/PDF.js:155-309` 通知邮件变量模板；修复 `false` 被 `|| true` 覆盖缺陷，移除 Parse/axios/计费/请求头域名/Base64 链接，并发固定 5。


## P14-W13 API 建档、预签名 URL 外发分享与外部签章递送归档（A0504 / C033 / C034 / C035）

- 许可：**AGPL-3.0**（沿用同目录 `LICENSE.txt`，**不得标为 MIT 或其他宽许可**）。
- 适配自 `apps/esignServer/cloud/parsefunction/createDocumentFromApp.js:4-51`（`getOwnedDocumentFolder`/`getDocumentSenderIdentity`/`createDocumentFromApp`），落于 `docs/signatures.js`（`ensureApiCreateSchema`/`registerApiFolder`/`getOwnedDocumentFolder`/`createDocumentFromAppApi` 与 `/sign/api/{folders,create,get}`）。
- 外部参考：`response-schema` `docusign.ex:189-211`（**AGPL-3.0**，仅引用回执归档语义，未直连 demo 地址）、`mike` `downloadTokens.ts`（**MIT**，仅作负向验收对照）。
