# SOURCE — upstream/workflow-schema（P04-W11 资产许可目录）

- 来源仓库：workflow-schema（`产品/juscite线/1-关注/mike/20261206_克隆/workflow-schema`，克隆锚 `a2a520710e7fd3412fd50c10db500acd8645fd41`，VERSION 2.1.0）
- 许可：AGPL-3.0-only（本目录 LICENSE.txt = 该仓库根 LICENSE 全文）
- 本目录角色：仅为 P04-W11 复制来源的许可与登记落点（被复制模块目录内无 LICENSE 原件，按许可义务把仓库根 LICENSE 全文复制到此处）。
- 复制/改编的代码文件（不在本目录，施工单点名目标路径）：
  - `backend/src/modules/playbooks/playbooks.schemas.ts`（+ `playbooks.operations.ts` 五入口函数）→ `plugins/dsh-engine/docs/upstream/playbooks.schemas.js`（去类型编译）
  - `backend/src/modules/playbooks/playbooks.word.ts`（docx 分支）→ `plugins/dsh-engine/docs/upstream/playbooks.word.js`（去类型编译；PDF 分支未搬运）
  - `backend/src/modules/playbooks/`（access/jobs/operations/sharing 等）与 `frontend/src/app/components/playbooks/`（PlaybookEditor/PlaybookRuleForm/playbookRuleMoves/playbookRules）+ `frontend/src/app/hooks/usePlaybookAutosave.ts` → `plugins/dsh-engine/docs/playbooks.js`、`plugins/dsh-engine/docs/client/playbooks.js`（复制后适配）
- 逐件来源登记（仓库/版本/原路径/目标路径/改了什么）以 `plugins/dsh-engine/PROVENANCE.md`「docs 包 P04-W11」节为准。

## P13-W158 补登（2026-12-22）

- `backend/src/lib/manifestSigning.ts` → `plugins/dsh-engine/docs/upstream/manifest-signing.js`（去类型编译；域分隔串换 `juscite-docs-manifest-v1`、公钥 ID 改 `'ed25519:'+sha256(公钥)hex` 全长（legal-sidecar 口径）、unsigned 由 null 改显式 `'unsigned'` 字面标记、新增 initializeSigningKey 回调注入与 verifyManifest）。逐字段改动见 `plugins/dsh-engine/PROVENANCE.md`「docs 包 P13-W158」节。
