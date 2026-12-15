# assets/ 来源与边界（P05-W50 · A0202 主审改口 2026-12-14）

## 本目录是什么

- `ai-law-catalog.json`：Juscite **独立编写**的来源绑定案例集索引——7 例、5 法条卡、6 模板共 12 个条目，附 12 来源事实索引（URL、采集日期、类型、字节摘要）。10 份唯一快照 id 供 12 条目共享。
- 条目正文性内容（案情摘要、裁判要旨、证据清单、模板正文）**全部未复制**：来源仓库 legal-reasoning（20261206 克隆 `backend/app/data/ai-law-catalog.json` 与 `ai-law-sources/`）**无许可文件＝未授予复制权**，遵守 NONE 边界，禁止复制受限正文、脚本与模板。
- 保留的机制：本机授权快照**逐件导入 → SHA-256 字节严格校验 → 逐项可引用/停用**（`../legal-snapshot.mjs`）。快照正文不随包分发；缺件与失配都不可引用，具体显示未核状态。

## 事实索引的数据来源（只读核对）

- URL、采集日期（2026-10-13）、HTML 类型、字节摘要（SHA-256）与字节数：对照 legal-reasoning `backend/app/data/ai-law-sources/manifest.json` 只读抄录的**纯事实元数据**。
- 案号、法院、法条名、发布机关：公开事实记录。
- 「适用边界」「注意」各条：Juscite 自写。
- 主审改口在案：K50/manifest.tsv 显示检出 0/10——本机现存快照字节与 manifest 摘要普遍不一致；保持严格核验口径，真实缺件或失配一律停引并列未核项，不放宽哈希比对。

## 引用规则（fail-closed）

1. 条目可引用 ⇔ 其 `source.id` 在数据目录 `ai-law-catalog-state.json` 记录 `verified` 且字节摘要与事实索引一致且未被人工停用。
2. 失配（字节替换）/ 缺件（本机无该快照）→ 该条目不可引用，显示具体未核状态；**只影响该条目**，其余条目按各自核验状态独立判断（隔离）。
3. 法条现行性/生效日期不随本目录断言（恒 `status=unknown`、`effective=null`）；现行法源查询走 law-library 只读共享调用。

## 许可

本目录全部内容为 Juscite 自有编写（License: see ../LICENSE）。引用的外部事实元数据（URL/日期/哈希）不构成对 legal-reasoning 内容的再分发。
