# 监管动态盯守方法（regulatory-watch）

> 本参考由模型按需读取（legal_research Skill 的 SKILL.md 调用面不变）。
> 方法迁自 legal-work-methods `regulatory-legal/skills/reg-feed-watcher/SKILL.md`
> 与 `references/source-catalog.md`（Apache-2.0，URL 核验日期 2026-05，转写
> 于 2026-12-14）；知识库侧的人控执行器是 `knowledge/regulatory-watch.js`
> （工具 `regulatory_watch_run`，路由 `/api/juscite-knowledge/regulatory-watch/*`）。

## 何时用本方法

用户要「盯监管动态」「法规有什么新增」「查监管更新」，或要求配置监管 watch、
解读跑批报告时。

## 核心步骤（人控，无自动调度）

1. **覆盖检查（拉取之前）**：先对照用户 watchlist（地区/机构/议题）与已配置
   源——哪个关心的类别没有已核源，先明示缺口（如「watchlist 有中国市场监管
   总局，但当前只有 US Federal Register 源」），**不默认免费 Federal Register
   等于全世界覆盖**。缺口给选项：补源/换源/扩大日期窗/停，由用户决定。
2. **拉取**：知识库侧执行器仅支持 JSON 结构化 feed（如 Federal Register API
   `conditions[publication_date][gte]=游标` 分页）；RSS/HTML 源执行器具名不支
   持——列表与逐条核对由模型在本 Skill 面按下面源目录人工读取。同日可多次
   跑批，报告追加不覆盖。
3. **按重要性过滤**（材料性阈值，the filter is the value）：

   | 条目类型 | 档位 | 备注 |
   |---|---|---|
   | Final rule（已生效规则） | always material | 记生效日期 |
   | Proposed rule / NPRM | review-worthy | 必记评论截止 |
   | **ANPR / RFI** | review-worthy（**策略预置位**） | **不改变现行法，无已生效合规义务**；只记评论截止，进评论待办不进合规缺口 |
   | Enforcement action | 议题匹配→material | 记处置要点 |
   | Guidance | review-worthy | — |
   | Speech / blog | FYI | 只计数不逐条 |

4. **来源标注与溯源**：每条记 `[一手：发布机关]` / `[二手：评论方/聚合方]` /
   `[用户提供]`。**二手消息必须溯源到一手（发布机关原文）之后才能给确定规
   则状态**；未溯源的二手条目一律标「二手未溯源」，不得标已生效。同一监管动
   作的一手+二手去重合并，**保留两个来源**。
5. **游标与补漏**：只有成功抓取的源前移游标；失败/空返回/完整无新增三种结
   果分开记录；失败的源下次运行从原游标自动补漏。
6. **无新增不硬造**：feed 无新增就如实报「无新增」，不推案件、不写合规变化；
   **禁止用模型知识或网络检索静默补缺口**——用户明确要求网络检索时，结果标
   `[web search — verify]` 并提醒到发布机关原文核对后才可作为依据。

## 源目录（候选；首次配置须真实探测）

源 URL 以发布机关当前页面为准（下列为方法来源目录 2026-05 核验值，**只作待
验证候选，配置后以执行器真实探测记录 checkedAt 为准，未探测标 NOT_RUN**）：

- **US Federal（一手）**：Federal Register API（结构化，首选：
  `https://www.federalregister.gov/api/v1/documents.json`，支持机构/日期/类型
  过滤）；regulations.gov（docket，需免费 key）；SEC/FTC/DOL 等 RSS（执行器
  不支持 RSS 时人工读取）。
- **US State（一手）**：覆盖零散——多数州 AG 页面无 RSS，标 manual 或人工。
- **EU/UK、国际**：按 watchlist 配置；无源即列缺口。
- **二手/聚合**（IAPP、FPB、律所评论等）：只作线索，必须溯源一手。
- **中国监管**：发布机关官网（市场监管总局、网信办、金融监管总局等）多为
  HTML 页——执行器不支持时人工读取本表并由模型逐条核对；不得因只有 US 源
  就宣称中国监管全覆盖。

## 与本仓其它面的边界

- 法规**现行效力**判定走 law-library（本仓唯一法源核，只读共享调用）；本方
  法只管「监管动态增量」，不判效力、不冒充政府法源。
- 条目原文入档走知识库 source 库（按案件去重），不另建法源库。
- 周期性自动抓取只有用户另行要求时才复用现 automation；默认人控。

## 输出纪律

- 报告分档列条目（须行动 / 须复核 / FYI 计数），每条带来源标签、原链接、发
  布时间、事件日期、状态与评论截止（如有）。
- 覆盖缺口明示；未探测源标 NOT_RUN；无新增如实说无新增。
- 全部条目提醒：AI 整理的监管线索须到发布机关原文核对后才能作为法律依据。
