# jurisdiction-packs（管辖区工作流包索引）

P13-W45（U0106）登记页。六个管辖区工作流包本体按 P06-W56/P12-W04 已导入的
正本位置存放于本目录上一级（`packaging/assets-src/skills/<包名>/`，与全库技能
同一发现根，避免同 id 双份拷贝造成目录重复发现）：

| 包目录 | jurisdiction | 成员数 | 来源 |
|---|---|---|---|
| `../finnish-law-pack/` | fi | 78 | mike-workflows `assistant-workflows/finnish-law-pack`（MIT） |
| `../german-liquidity-planning-pack/` | de | 20 | mike-workflows `assistant-workflows/german-liquidity-planning-pack`（MIT） |
| `../eu-ai-governance-pack/` | eu | 3 | mike-workflows `assistant-workflows/eu-ai-governance-pack`（MIT） |
| `../eu-gdpr-pack/` | eu | 6 | mike-workflows `assistant-workflows/eu-gdpr-pack`（MIT） |
| `../china-pipl-pack/` | cn | 4 | mike-workflows `assistant-workflows/china-pipl-pack`（MIT） |
| `../legal-verification-pack/` | intl | 4 | mike-workflows `assistant-workflows/legal-verification-pack`（MIT） |

每个成员 `SKILL.md` frontmatter 已由 P13-W45 追加 `jurisdiction` 字段
（fi/de/eu/eu/cn/intl）；原 `pack.yaml` 不导入产品资产面，只在各包
`SOURCE.md` 备案（不参与发现）。

## 使用边界（硬约束）

- 涉外科目**仅用户显式选涉外任务时使用**：芬兰法/德国流动资金/欧盟 AI 治理/
  GDPR/中国 PIPL/国际法源核验等外国或涉外规则，不进入中国法默认答案。
- **中国材料不得静默套用这些包里的外国期限、门槛与程序**（如芬兰起诉期限、
  德国 IDW s6、GDPR 72 小时通报等）；涉外任务需用户显式给出法域输入。
- 工作流只产出待核草稿；外国法结论须另行核验，不因包内文本视为已核。
