# P14-W63 BYOK 共享夹具与来源说明

- `byok-cases.json`：原样复制自 `mike/packages/byok-validation/cases.json`（**MIT**，`LICENSE.mike.txt` 原样保留）。
- `accountModelProviders` 所列 6 家（`bedrock`、`azure`、`azure-foundry`、`vertex`、`xai`、`custom`）在 `byok-validation.ts` 中显式标记 `UNSUPPORTED_ACCOUNT_PROVIDERS`（适用用例照跑对拍，6 家特殊分支显式标 `unsupported`，不冒称支持）。
- `shell-source/src/shared/byok-validation.ts` 取自 `workflow-schema/packages/client/src/modelCatalog.ts`（**AGPL-3.0**，`LICENSE.workflow-schema.txt` 原样保留，按业主令 #60 直接使用，未改标 MIT）。
