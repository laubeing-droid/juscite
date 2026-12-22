# review-anchor upstream 副本（P01-W12 / P06-W51）

- 来源仓库：`review-anchor` @ `c49b6d09c28b374b915fd0753b74d3d6b6b69caf`（AGPL-3.0；仓库根 `LICENSE` 原样复制为本目录 `LICENSE.txt`）。不标宽许可。
- `convert.js`（P01-W12，A0495）：`backend/src/lib/convert.ts` 的 `normalizeDocxZipPaths` 转写为 ESM。
- `column-presets.js`（P06-W51，A0050）：原文件 `frontend/src/app/components/tabular/columnPresets.ts`（104 行）整模块复制去 TS 类型改 ESM 导出；13 预设名称/正则/prompt/format 逐字保留；文末追加 `COLUMN_PRESETS_ZH_ALIASES` 中文别名表，`getPresetConfig`/`getPresetPrompt` 扩展中文别名匹配并附命中信息（不改原 13 列含义）。
- 运行面：`plugins/dsh-engine/docs/matrix.js` 的 `importColumnPresets`/`listColumnPresets` 静态 import 本目录 `column-presets.js`；`docs/client/docs-client.js` 的列编辑器经路由读取同一份预设（同源，不复制第二份配置）。
- 来源总登记见 `plugins/dsh-engine/PROVENANCE.md` 的 P01-W12 与 P06-W51 节；`packaging/THIRD-PARTY-NOTICES.md` 为生成物不手改。

## P13-W158 补登（2026-12-22）

- `backend/src/lib/storage.ts:149-172`（normalizeDownloadFilename/sanitizeDispositionFilename/encodeRFC5987/buildContentDisposition 四个纯函数）→ 就近并入 `plugins/dsh-engine/docs/index.js`（export 函数；清洗名沿用现 safeExportName、ASCII 备用名折非 ASCII、RFC5987 补转义 '()*）。登记见 `plugins/dsh-engine/PROVENANCE.md`「docs 包 P13-W158」节。
