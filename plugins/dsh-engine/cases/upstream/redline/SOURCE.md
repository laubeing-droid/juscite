# SOURCE — redline 编年史三件原件（P07-W03 / A1135/A1137）

- 来源仓库：redline（`<local>/1.法律工作区\竞品情报工作区\产品\juscite线\1-关注\redline\20261206_克隆\redline`，2026-12-06 克隆）
- 许可：GPL-3.0（本目录 `LICENSE.txt` = 该仓库根 LICENSE 全文原样复制；原件目录原无 LICENSE 文件）
- 目标路径与本目录文件：
  - `chronology-contract.js` ← `redline/lib/chronology.ts`（335 行；TS→JS 类型擦除，逐函数保留）
  - `chronology-store.js` ← `services/ingest/src/chronology-store.ts`（1421 行；TS→JS；仓口适配=deps 注入 registry.cases.db 单表 case_chronology + 受控案卷已登记源 + 本地 verifyCitation 等价替换，详见各文件头与 plugins/dsh-engine/PROVENANCE.md P07-W03 节）
  - `chronology-generation.js` ← `services/ingest/src/chronology-generation.ts`（2190 行；TS→JS；deps 注入 pi/tokenizer/sources；修正源 1909–1911 非 complete coverage 不得 complete；新增中文『YYYY年MM月DD日』原文可证归一分支；CJK 候选词表由注入 tokenizer 提供）
  - `telemetry-store.js` ← `redline/lib/telemetry.ts`（256 行；TS→JS 类型擦除，函数体/表结构/导出名逐个保留；P13-W19/A0757 仅两处适配：bun:sqlite `Database`/`db.query` → node:sqlite `DatabaseSync`/`db.prepare`，`openTelemetryDb(dbPath)` 直接接收库文件路径；聚合与按案清除在 `plugins/dsh-engine/cases/telemetry.js`，不在此文件）
- 改动明细：逐函数对应见 `plugins/dsh-engine/PROVENANCE.md` P07-W03 节与 P13-W19 节（本目录文件为综合优化成一套的一部分；redline 的目录+文件锁存储被宿主注入存储替换，算法主体逐函数保留）。
- 对外发布前义务：GPL-3.0 强著佐权——对外分发或联网提供服务须以同一许可公开相应源码或另获作者授权（条款照记，业主掌握）。
