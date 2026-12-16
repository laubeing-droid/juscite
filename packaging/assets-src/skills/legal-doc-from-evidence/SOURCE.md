# legal-doc-from-evidence 来源登记（P02-W05 / A0940）

来源：juscite-cn-doc-261205-v0.3.17（仓库无许可文件＝NONE，未授予复制权；
SKILL.md frontmatter 自标 `license: Proprietary`，按 Q4 仅标义务——本资产不标任何
宽许可、不标 MIT；对外发布前由业主掌握）。原路径：
`source/{%USERPROFILE}/.legalclaw/skills/legal-doc-from-evidence/`。

## 复制范围

| 文件 | 处理 |
|---|---|
| `SKILL.md` | 复制后按施工单做薄改：**工具名改现 docs/事实主档**（映射见下节）；其余流程/规范/骨架逐字保留 |
| `references/`（7 份） | 字节复制未改动：case_facts_template.md、民事起诉状格式规范.md、民事答辩状格式规范.md、法律意见书格式规范-非诉用.md、法律意见书（诉讼用）格式规范.md、法律意见书（非诉用）格式规范.md、知识产权专家法律意见书格式规范.md |
| 原目录 `scripts/`（extract_evidence.py、template_based_docx.py）与 `_skillhub_meta.json` | 未复制（其硬编码宿主路径与 S3 依赖不适用现链；思路按 A0940 记录由现材料索引/原件链承接） |

## 工具名适配映射（改了什么）

| 原文 | 现链对应 |
|---|---|
| `evidence-list-organizer` skill | 现 docs/workspace 材料索引与 A0795 事实锚点（材料 FID/revision/页码/正文块、FTS 检索） |
| `docx` skill（unpack.py/pack.py） | 现原件编辑链（A0114 OnlyOffice/native 修订，严格同 documentId/baseRevision）与现 docx_worker |
| `legalClawDocWriterMcp` 工具2/工具3、S3 模板路径 | 现模板库（用户模板与同案由内置模板），不依赖任何外部对象存储 |
| `ShowCard` | 交付卡（现交付登记：documents/doc_versions + 交付状态） |
| `AskUserQuestion` | 用户输入门 |
| `trademark-legaldoc-writer` | 原专有 skill 未吸收：该类行政程序文书不适用本 Skill |

## 验收注意（A0940/U0030）

- 每个子差异独立验；原 XLSX 超时或 DOCX 红字不能被算完整可接受修订。
- 单份文稿直接写：用户点名起诉状时只产起诉状，不擅自产另外两份；证据清单仅作
  内部事实来源，不冒成交付物。
- 实际本地模板优先；无本地模板用现模板库；不依赖未给 S3。
- 不搬硬编码借贷案例算法（原年份当金额、姓李/余硬编码、float 汇总一律不用）；
  金额/日期/凭证号等关键数据逐项回填并回查，缺替换项如实报告未写入。
- 正文写入统一现 OnlyOffice/现 docx_worker 原件链；模板内部字段不足留空/待补，
  不推定性别/代理权限/法院。
