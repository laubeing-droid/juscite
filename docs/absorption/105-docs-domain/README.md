# #105 竞品文书域吸收底稿（域 1：合同审查族+md→docx 报告生成器+中国法模板+Office 工具链）

> 票面：laubeing-droid/juscite#105（业主 2026-11-23 拍板「全都要」；落点列喂 #102/#116）。
> 本目录 = 票面 DoD 的**纯底稿产出**：Juscite 仓**零代码变更**（全部为非代码交付物），
> 蒸馏区**全程只读**（全部经 Read/py 只读扫描，分析脚本落 `%TEMP%\105-scratch\`），
> 源件**零进产品仓**（🔴禁通道直搬——做法可进底稿，代码/模板正文不进）。
> 施工日 2026-11-25；工具面基线 = #116 docs 包 18 工具（本地 commit `8802f8fa` 未推）。

## 验收摘要（本票实际执行）

| DoD | 票面原文 | 结果 | 证据 |
|---|---|---|---|
| DoD1 | 合同审查族去重清单（62→实存去重后件数）+做法底稿（审查计划/解析/批注三段） | **达成**：62=19+18+18+7 py 实证吻合；去重=包级 **26** 实存（脚本级 45），克隆 17/18 脚本逐字节同+workflow.py 分叉两版保留；做法三段=《合同审查族-做法底稿.md》§一/§二/§三（全素材取自非砍出件） | 《合同审查族-去重清单.md》（逐件 md5）；四包文件清单 find 实测；pan↔jicheng diff 实证（22 同/4 差/1 单侧） |
| DoD2 | Office 插件装载验证（公开技能包装机记录） | **达成 12/12 ALL PASS**：公开技能包 docx-cn（MIT 仓声明+fork-of anthropics/skills 披露）经 runtime skill-catalog `installFromPath` 真链装机（stage-verify-replace PIT #70+渠道声明契约批7-12 #30），refresh 后 supplemental 可见/search 命中/load 出入口+执行合同/整目录字节同 3/3 抽样；负向 N1 无声明+N2 坏声明均具名拒装 fail-closed | 《Office-装机记录-105.json》（12 checks 全文）；真编译产物 `runtime/dist/tools/skill-catalog.js`（sha256 前 16 `2b81e5f2…`）+hermes node v26.13.1；隔离 user root=临时目录（零写 `~/.juscite` 真根） |
| DoD3 | 全程只读蒸馏区；Juscite 仓零代码变更 | **达成**：蒸馏区零写入零移动（只读扫描 5 轮+harness 落 `%TEMP%`）；产品仓变更=仅 `docs/absorption/105-docs-domain/` 新增 5 件非代码文档（`git status` 收尾对账） | 本表+收尾 git status |

**门禁/探针 NOT_RUN（如实记）**：本票=纯底稿票（#104 先例同口径），零代码变更=无新面无漂移，未跑探针/门禁五件套；DoD2 的 12 checks 即本票机器验收。

## 一、口径对账（票面数字 vs 实测）

| 票面数字 | 实测 | 判定 |
|---|---|---|
| 合同审查族 62 脚本（19/18/18/7） | py 计数 19+18+18+7=**62** ✓（hub 四包） | 吻合 |
| 「后两包文件清单完全相同系克隆」 | 文件清单 27↔26 全对齐（pan 多 LICENSE.txt）；内容 22 件逐字节同、**4 件有差**（SKILL.md 四层 vs 三层审查/checklist/language/workflow.py 分叉 1421↔1135 行） | 吻合+细化（非逐字节克隆，去重保留分叉） |
| md→docx：document.py 9 包 | 全树 **10 处**落 10 包 → md5 归并 **5 唯一实现**（copilot 家族×3 处同版+modify-plus 独版+patent 两版+pan 系 4 处同版）；票面 9 包口径未含 external-pull 副本计数差异如实记 | 吻合+细化 |
| generate_report.py 9 包 | **9 处 9 包** ✓ → md5 归并 **7 唯一**（legal-consultation-report≡zhihe-030、sanctions-screening≡yuanli datainftra 两对全同） | 吻合 |
| report_generator.py 7 包 | **7 处** ✓ → md5 归并 **6 唯一**（app-compliance-review hub≡yuanli-pull 全同） | 吻合 |
| 中国法模板约 7-18 件 | 文件名命中 **66**、md5 唯一 **52**（净可收候选≈39，许可栏筛选后） | **实测远超票面上限**（口径差异如实记，见《中国法模板-摸底与许可.md》§一） |
| Office 工具链（unpack/pack/docx/soffice 10+ 包重复） | 实证：ooxml unpack+pack 同现目录 10 处（hub 4+wave3 1+external-pull 5）；soffice.py 4 处（yuanli docx/pptx/xlsx=**Anthropic 官方 document skills**©ToS+wave3 docx-cn MIT 变体）；checking-两包 ooxml 与 pan ooxml **0 文件同 md5**（同族异版） | 吻合 |
| held 池 template 类 803 条 | `held_records.jsonl` 逐行解析 `asset_type=template` =**803** ✓（all 侧 1,024）；hold 分布 761 法域改造/108 待复核/234 备而不用/107 退役；中国法标记词粗筛 254 | 吻合 |

## 二、四族摸底（要点索引）

### 2.1 合同审查族（详见另两件文档）

- 去重清单：《合同审查族-去重清单.md》——62→26（包级）/45（脚本级）；🔴→✅ contract-copilot 三处副本=杨卫薪本人著（frontmatter 实证）——2026-11-25 业主确认杨卫薪授权→解除隔离，补做法摸底=#125（原 QUARANTINE 待裁记录留痕）（同 #104 C1 形态）；超 #104 C3 幅度的诚实披露=施工中曾读 copilot SKILL.md 头 90 行+plan_loader.py 全文+action_executor.py 头 120 行，发现标记即停，已读内容零进入产物。
- 做法三段：《合同审查族-做法底稿.md》——审查计划（批注数组契约+步骤机+cleaner 五段流水线+确定性规则引擎 9 类闭集「AI 只做语义」）/解析（pandoc 抽文本静默降级缺陷+关键词计分+**条款结构 AST 在源件不存在=净自研面**）/批注修订（OOXML DOM 批注引擎：三确保幂等+整段挂载+风险级审核人名编码+verify_comments 闭环；缺陷=fail-open 回退+now() 时间戳）。
- 许可：pan/cleaner=Apache-2.0（授权链完整，做法参照正本）；jicheng 无许可文件（UNKNOWN）；copilot=CC-BY-NC+砍出。

### 2.2 md→docx/报告生成器（25 处文件，票面 9+9+7）

- **document.py 10 处→5 唯一**：`d4efc216`（copilot 家族，56,354B×3 处=砍出）、`da68434c`（contract-modify-plus，56,425B——与 copilot 版差 71B 的同族独版，CC-BY-NC 龚家勇）、`3e5c3412`（pan/jicheng 系 11,859B×4 处=§三批注引擎已在做法底稿 §三）、`051ae5b0`（checking-cn-patent-format 41,333B）、`cc2d01bf`（checking-patdocx-cn-single-agent 29,509B——两件专利域 docx 检查器，域外用途 reject 只登记）。
- **generate_report.py 9 处→7 唯一**、**report_generator.py 7 处→6 唯一**：全部为「分析结果→Markdown/文本报告」的模板渲染器（无 docx OOXML 生成；docx 导出集中在 document.py 族与 cleaner docx_exporter）。**主仓承接面已有**：doc_export（docs 包 #20 管线）+learn_template（#116）——对照列①「参照吸收不另立」，报告渲染器做法只作 `contract_review`/`evidence_list` 输出面的风格参照，零新立。

### 2.3 中国法模板（详见《中国法模板-摸底与许可.md》）

- 66 命中→52 唯一；许可图谱：MIT 全绿 6 包（净可收候选≈39 含 GPL/AGPL 待业主 13 件）；版权保留×2（kai 谢凯/qilinbashe 七邻八舍）+UNKNOWN×4 包=13 件 fail-closed 不吸收。
- 喂 #102：md 模板走骨架字段表（起诉状五段骨架+模块速览双件形态），docx 模板走 learn_template；证据目录族与 `evidence_list` 重叠=已有承接不重复建面。
- held template 803 ✓（761 法域改造大头+中国法粗筛 254+来源高度分散）——联动 #G 记录在案，本票零放行。

### 2.4 Office 工具链（落点列 4 兑现记录）

- 票面裁决：「生态有公开现成件=装插件不自养（铁律②）——落点=DSH 技能装载面（skill-catalog install 链），零移植」。
- 实证：源件族 unpack/pack/soffice 重复 10+ 包中，yuanli docx/pptx/xlsx 三包=**Anthropic 官方 document skills**（LICENSE.txt「© 2025 Anthropic, PBC…受服务条款约束」——非开源，不可再分发）；wave3 docx-cn=MIT 仓+frontmatter `fork-of: anthropics/skills` 中文变体；hub 内 checking-两包/pan 系 ooxml=同族异版各自携带。
- **零移植兑现**：本票对源件 Office 代码零搬运；装机验证对象=公开技能包 **docx-cn**（DoD2 12/12 ALL PASS，见验收摘要）——装机链四道闸全走真实现（skill 目录判定→渠道声明 fail-closed→PIT #49 entry/assets 包含性→PIT #70 stage-verify-replace 整目录换装+回滚），装后 search/load/字节同完整性全断言过。
- 边界披露：装机用隔离 user root（env `JUSCITE_USER_SKILL_ROOT` 指向临时目录）——未写 `~/.juscite` 真根（不污染真实环境）；渠道声明 `catalog.json {channel:"public"}` 由安装流程侧按「公开 GitHub 仓+MIT 声明」登记写入 staging 副本（声明机制本身即被验对象）。生产真根安装随 #102 施工时按本记录复跑。

## 三、吸收分类表（逐族归宿）

| # | 资产 | 分类 | 归宿 |
|---|---|---|---|
| 1 | pan/jicheng 批注引擎+步骤机+解析器（26 实存脚本族） | reuse_reference（做法） | docx 批注面=净新增候选后续票；findings 动作字段扩展=contract_review 后续票；§四缺陷重写要点随附 |
| 2 | contract-cleaner 确定性规则引擎+五段流水线（Apache-2.0） | reuse_reference（做法） | #102/#116 系扩容票引用（「确定性归代码、语义归模型」同主仓纪律） |
| 3 | contract-copilot 三副本（19 py×3） | 🔴 QUARANTINE → **已解除（2026-11-25 授权，摸底增件见同目录《合同审查族-copilot做法对照.md》）** | 原注：待业主一句话（砍出冲突）；零素材进底稿。解除后补摸底=做法对照件三段取强/已有双列+净新增候选 §五 |
| 4 | md→docx 报告生成器 25 处（17 唯一 md5） | reuse_reference（风格）/已有承接 | doc_export+learn_template 已有（对照列①）；不另立 |
| 5 | 中国法模板 52 唯一 | reuse_reference（MIT 26 直收候选；GPL/AGPL 13 待业主；版权保留/UNKNOWN 13 fail-closed） | #102 模板学习+D07 模板库（随 #102 施工吸收，许可核查本票已完成） |
| 6 | held template 803 | 联动记账 | #G held 排期票（761 法域改写大头；口径三栏在模板件 §四） |
| 7 | Office 工具链 10+ 重复包 | 装插件不自养（票面裁决） | docx-cn 装机验证已过（DoD2）；Anthropic 官方三包=ToS 通道不移植；生产真根安装随 #102 |
| 8 | pandoc 外部依赖/美式 4 类合同分类/random RSID/now() 时间戳 | reject | 缺陷清单随做法底稿 §四（通道/法域/非确定性三拦） |

## 四、残项与待业主（全部具名）

1. ~~**copilot 砍出冲突一句话**~~ **已解除（2026-11-25 业主确认杨卫薪授权；原 QUARANTINE 记录留痕于此）**——补做法摸底已落：同目录《合同审查族-copilot做法对照.md》（三段对照取强/已有双列+净新增候选 §五，候选走准入闸不开票于此）。超幅披露留痕=已读 90+247+120 行零入产物。
2. **GPL/AGPL 模板 13 件入 D07 与否**（recovery/gaoyao GPL-3.0-only ×8 + laborpilot AGPL docx）——传染面业主拍板；MIT 26 件无此问题。
3. **jicheng 分叉版权链**（无 LICENSE 文件；修改件无授权）——若按 pan Apache-2.0 视同需业主确认；不影响做法底稿（以 pan 为正本）。
4. **生产真根装机**（docx-cn 及后续 Office 现成件装 `~/.juscite/skills`）——随 #102 施工按 DoD2 记录复跑；本票只验链路（隔离根）。
5. **docx 批注工具立项与否**（做法底稿 §三净新增候选：OOXML 批注引擎+findings 动作字段）——走准入闸对照列后开票（对照列已写：runtime/壳现无 docx 批注工具面；docx_cn 装机件为现成承接候选）。

## 五、文件清单（本目录）

| 文件 | 内容 |
|---|---|
| `README.md` | 本文件（总账+验收摘要+口径对账+四族摸底+分类表+待业主） |
| `合同审查族-去重清单.md` | DoD1 前半：62→26/45 逐件 md5+克隆实证+砍出冲突具名+超幅披露 |
| `合同审查族-做法底稿.md` | DoD1 后半：审查计划/解析/批注修订三段（file:line 全锚）+缺陷重写要点+分类表 |
| `合同审查族-copilot做法对照.md` | #125 增件：copilot 三副本解除隔离后做法摸底（三副本对账+三段取强/已有双列+净新增候选单列） |
| `中国法模板-摸底与许可.md` | 落点列 3 前置件：52 唯一件清单+许可图谱+held 803 联动 #G |
| `Office-装机记录-105.json` | DoD2：装机验证 12/12 记录（链路/包/渠道声明/隔离环境/全 checks 原文） |
