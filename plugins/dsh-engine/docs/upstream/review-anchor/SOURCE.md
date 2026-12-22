# review-anchor upstream 副本（P01-W12 / P06-W51）

- 来源仓库：`review-anchor` @ `c49b6d09c28b374b915fd0753b74d3d6b6b69caf`（AGPL-3.0；仓库根 `LICENSE` 原样复制为本目录 `LICENSE.txt`）。不标宽许可。
- `convert.js`（P01-W12，A0495）：`backend/src/lib/convert.ts` 的 `normalizeDocxZipPaths` 转写为 ESM。
- `column-presets.js`（P06-W51，A0050）：原文件 `frontend/src/app/components/tabular/columnPresets.ts`（104 行）整模块复制去 TS 类型改 ESM 导出；13 预设名称/正则/prompt/format 逐字保留；文末追加 `COLUMN_PRESETS_ZH_ALIASES` 中文别名表，`getPresetConfig`/`getPresetPrompt` 扩展中文别名匹配并附命中信息（不改原 13 列含义）。
- 运行面：`plugins/dsh-engine/docs/matrix.js` 的 `importColumnPresets`/`listColumnPresets` 静态 import 本目录 `column-presets.js`；`docs/client/docs-client.js` 的列编辑器经路由读取同一份预设（同源，不复制第二份配置）。
- 来源总登记见 `plugins/dsh-engine/PROVENANCE.md` 的 P01-W12 与 P06-W51 节；`packaging/THIRD-PARTY-NOTICES.md` 为生成物不手改。

## P13-W158 补登（2026-12-22）

- `backend/src/lib/storage.ts:149-172`（normalizeDownloadFilename/sanitizeDispositionFilename/encodeRFC5987/buildContentDisposition 四个纯函数）→ 就近并入 `plugins/dsh-engine/docs/index.js`（export 函数；清洗名沿用现 safeExportName、ASCII 备用名折非 ASCII、RFC5987 补转义 '()*）。登记见 `plugins/dsh-engine/PROVENANCE.md`「docs 包 P13-W158」节。

## P12-W22 补登（2026-12-23，A0041 / A0045）

- `backend/src/lib/builtinWorkflowsData.json`（14 项 canonical JSON：3 assistant + 11 tabular，首项 `builtin-cp-checklist`）→ 原样复制至本目录 `builtinWorkflowsData.json`（AGPL-3.0，不改标 MIT）。
- `backend/src/lib/builtinWorkflows.ts`（3-ID `CHAT_BUILTIN_IDS` 筛选语义）与 `frontend/src/app/components/workflows/practices.ts`（19 分类 `PRACTICE_OPTIONS`）→ 并入 `plugins/dsh-engine/docs/matrix.js`（`listBuiltinWorkflows` / `getBuiltinWorkflow` / `mountBuiltinWorkflows`）。
- `backend/src/routes/projects.ts:222-299`（`assign-or-copy` 决策语义）→ 适配并入 `plugins/dsh-engine/docs/docx.js`（`transferDocument` / `POST /docx/transfer`）。
