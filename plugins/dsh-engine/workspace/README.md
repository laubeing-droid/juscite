# Juscite workspace（G⑥ Host）

Juscite × DSH 的**案卷材料 + 研究记录**插件（对应旧产品 `mcp-workspace` 的
`list_case_files` / `read_case_material` / `search_workspace`，以及研究记录的两个工具）。

## 能力

- **案卷目录**：读案件 `workspace_path`（`cases.db` 由 `@juscite/dsh-cases` 拥有，这里
  **只读**打开），列文件、读文本、按关键词检索文件名与正文。
  所有路径都约束在该目录内：`..`、绝对路径、软链接越界一律 400；二进制（前 1 KB 含 NUL）
  拒绝按文本读取；读取 ≤1 MB、检索 ≤400 文件 / 50 命中 / 单文件 256 KB。
- **材料解析（G-①）**：`case_file_extract` 把常见材料抽成纯文本 ——
  `.pdf`（vendored `unpdf`，自带 serverless pdfjs，无需 worker）、`.docx`（自解 OOXML，
  **不引 mammoth、不产 HTML**）、`.xlsx`（sharedStrings + 单元格，行内 tab 分隔）、
  `.txt/.md/.csv/.json/.xml/.html`。编码先按严格 UTF-8，失败回退 **gb18030**（Node 内置）。
  边界：单文件 ≤ 20 MB；`.doc` 老二进制明确提示另存为 `.docx`；扫描件 PDF 无文本层时
  返回 `needs_ocr: true`（OCR 属 P2，不许编造正文）。
- **研究记录**：每个案件一份 JSON（`$DSH_HOME/data/juscite-research/<case>.json`），
  字段 `case_id / topic / notes / candidates[] / updated_at`；`save` 只覆盖传入字段。
- **不做**：旧产品的 3 个技能资源工具（`list/read/search_skill_resources`）由 DSH 原生
  Skills 覆盖（见 LEGACY-PARITY A28）。

## 模型工具

| 工具 | 作用 |
|---|---|
| `case_files_list(case_id, subpath?, limit?)` | 列案卷文件（跳过 `node_modules`/`.git`，最多 500 条，深度 5） |
| `case_file_read(case_id, path, max_bytes?)` | 读纯文本（默认 256 KB） |
| `case_file_extract(case_id, path, max_chars?)` | **解析** pdf/docx/xlsx/txt 等（默认返回 12 万字，最大 40 万） |
| `workspace_search(case_id, query, limit?)` | 文件名 + 正文检索，返回路径/行号/摘要 |
| `case_research_get(case_id)` | 读研究记录 |
| `case_research_save(case_id, topic?, notes?, candidates?)` | 保存/合并研究记录 |
| `case_workspace_init(case_id)` | 建 `documents/evidence/notes/outputs` 四件套（幂等） |
| `case_file_redact(case_id, path, output?)` | **docx 归一化 + 脱敏**：段落级拼 run → 套脱敏规则 → 写 `outputs/*.redacted.docx`（原文件不动） |
| `case_autofill(case_id, path, overwrite?)` | 从材料抽案号/法院/原告/标的额/案由并回填案件（默认只填空） |

## HTTP API（同源、Connection 鉴权）

```
GET  /api/juscite-workspace/files?caseId=&subpath=&limit=
GET  /api/juscite-workspace/file?caseId=&path=&maxBytes=
GET  /api/juscite-workspace/extract?caseId=&path=&maxChars=
GET  /api/juscite-workspace/search?caseId=&q=&limit=
GET  /api/juscite-workspace/research?caseId=
POST /api/juscite-workspace/research/save   { caseId, topic?, notes?, candidates? }
POST /api/juscite-workspace/workspace/init  { caseId } → { ok, root, created[], existing[] }
POST /api/juscite-workspace/redact-docx     { caseId, path, output? } → { ok, source, output, hits[], changed }
POST /api/juscite-workspace/autofill        { caseId, path, overwrite? } → { ok, extracted{}, updated[], skipped[] }
```

错误统一 `{ ok:false, error:'中文' }`：缺案件/无案卷目录/路径越界/二进制 400，
案件或案卷目录不存在 404。

## 环境

`JUSCITE_CASES_DB` 覆盖 cases.db 路径；`JUSCITE_RESEARCH_DIR` 覆盖研究记录目录。

## 验收

`node tools\probe-workspace.mjs`（10 项）：建临时案卷 + 案件 → 列目录（跳过 node_modules）→
读文本 → `../` 越界 400 → 二进制 400 → 正文检索带行号 → 研究记录往返 → 模型
`case_files_list` + `workspace_search`。

`node tools\probe-file-extract.mjs`（12 项）：UTF-8 / GBK / DOCX / XLSX / PDF 抽取 →
扫描件 `needs_ocr` → `.doc` 400 → 路径越界 400 → 模型 `case_file_extract` 读合同。

## Third-party notices（批5-01 登记，2026-11-21）

本包源码 vendor 了 unpdf（github.com/unjs/unpdf，vendor/unpdf/：index.mjs 14,947 B + pdfjs.mjs 1,676,063 B），
按其 MIT License 原文保留于 vendor/unpdf/LICENSE（随包 files 分发；Copyright (c) 2023-PRESENT Johann Schopplich）。

- 版本 = UNKNOWN（具名）：vendor 目录无 package.json 与版本标记；与 npm 各版
  （0.10.0/0.11.0/0.12.1/1.0.0/1.6.0）dist 产物逐字节比对均不匹配（疑似 vendor 时 re-bundle）。PDF 解析行为面以
  extract 探针（probe-file-extract 12 项）为验收，不以版本号为准。
- 根 NOTICES 生成器盲区注记：仓库根 THIRD_PARTY_NOTICES.md 由 scripts/gen-third-party-notices.ts 从
  pnpm-workspace 成员 manifests 生成且 spec 逐字节锁定；本包无 npm dependencies 声明（vendor 是源码直引，
  extract.mjs:149 相对路径 import），故 unpdf 不在根 NOTICES 生成器输出内。本节即本包分发面的许可披露；
  若后续把 unpdf 改为 npm 依赖声明并入根 NOTICES 闭环，属独立工作项（需装依赖树重出+spec 重锁），
  未经票面批准不动。
  状态更新（批8-05，主仓 issue #44）：业主已挂小票，生成器以 `PACKAGE_VENDORED_SOURCES` 手工披露节把
  unpdf 并入根 THIRD_PARTY_NOTICES.md（「Package-vendored third-party source」节，版本仍记 UNKNOWN），
  --check/spec 字节全等保持闭合；npm 依赖声明化仍未做，如需仍属独立工作项。
