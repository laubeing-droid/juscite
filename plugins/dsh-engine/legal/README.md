# @juscite/dsh-legal — 导出守卫与政策参考原文

## 本机政策参考资料（#144 A5）

既有包另承接两件官方公开政策原文，供计算器回链；不建数据库、不检索全库、不联网读取，也不生成 WJBS 或判断效力。LCCC 已编码法条仍只读唯一法源镜像。这里的 `pNNN` 是各资料内部段落定位，不能当作国标内容码。

`GET/HEAD /api/juscite-legal/reference-materials?id=<id>&paragraphs=p023,p024` 经现 G2 宿主访问权限；省略 paragraphs 返回该资料全文，未知 id/段落具名404，不回退其他正文。响应的 `BT/articles[{contentCode,text}]/missing/capped` 与现计算器读文合同一致，并额外带 `kind=policy_reference`、来源URL/机关、落款与转载日期、`lcccEncoded=false`、`legalApplicabilityVerified=false`。没有新增模型工具。

| id | 原文来源与日期 | 计算器精确段落 |
|---|---|---|
| mohrss-non-compete-2025-40 | [中国政府网客户端](https://app.www.gov.cn/govdata/gov/202509/13/536638/article.html)，注明人社部网站；人社厅发〔2025〕40号，落款2025-09-04、转载2025-09-13 | 第十三条及其续段 p023/p024；全文25条、38个原始HTML段落 |
| moj-lawyer-fees-2021-87 | [会宁县人民政府官方转载](https://www.huining.gov.cn/xxgk/bmxxgk/sfj/fdzdgknr/ggflfw/art/2023/art_5cf50fe642b742a0a9c44dc2cca25826.html)，注明司法部官网；司发通〔2021〕87号，落款2021-12-28、转载2022-04-05 | （六）风险代理收费金额 p011；全文16个子项、25个HTML段落 |

`reference-materials.json` 从2026-12-04实际取得的两篇UTF-8 HTML中按 `p.textContent` 确定性抽出正文，解码HTML实体、移除内联标签、连续空白折为一个空格；未生成补句。资源记录原始字节SHA-256/提取规则/来源。司法部原站本轮302循环，故不把其转载说成原站抓取成功。政策本身为官方公开文件；保留原机关及来源，不把它们重新许可成自有撰写的政策。生效与个案适用未认证，特别不把“自发布之日施行”替换为猜测的日期。

下文保留原导出守卫的范围与出处。

## 官方法规目录分发（P05-W61，A1185 口径记录）

镜像更新只走既有 R 模块三入口（本插件不新建更新路由、不移 Runtime 镜像实现）：

| 入口 | 语义 | 口径 |
|---|---|---|
| `GET /v1/juscite.law.library/update` | 更新状态面（phase/bundle） | 只读 |
| `POST /v1/juscite.law.library/update/check` | 检查远端签名清单 | 只有检查后 `phase=available` 才允许 install |
| `POST /v1/juscite.law.library/update/install` | 下载→哈希链核对→原子换目录 | lccc 只做哈希链核对（release-SHA256SUMS→dataset-manifest→SHA256SUMS→文件四层），公库无签名服务——语义是「哈希链核对」，不冒充「官方签名已验证」 |

`enable/disable/uninstall` 语义明确不取不伪报（R 面无这三入口；法律页不提供伪按钮）。镜像安装位 = `<dataDir>/modules/law-mirror/`（4 CSV + SHA256SUMS）；本插件经受限本机请求 `GET /v1/juscite.law.library/mirror` 取可信 root/shaSelf256 后只读消费，客户端不可传任意本地 root。缺镜像时法律页显示真实安装/失败状态，不要求任何第三方账号。

## 私有法规库边界（P05-W61，A1186 口径记录）

原「私有法规库」是独立私有发行链，其 `add/search/get/verify` 四命令**不移植**；其原七类闭集（自备参考件/公开政策/官方实时/LCCC 编码法条/私有发行件/合成参考件/普通资料原件）此处仅列名，不声称本插件实施该七类。本仓边界：

- LCCC 已编码法条仍只读唯一法源镜像（`lccc 唯一镜像入口`，上文 mirror 面）；本插件全部法律页读取都走该镜像，无第二法库。
- 普通资料原件走现 knowledge 原件回读，不并入法规镜像；本插件 `reference-materials` 政策资料是只读引用面（`lcccEncoded=false`、`legalApplicabilityVerified=false`），不冒段落级校验。
- 合成参考件不产生 LCCC WJBS、不出现在官方镜像命中、不签发法规段落回执；KS upload/search/raw read 等通道不改名伪作等价。

Juscite × DSH 插件池第 5 包：CSV/表格导出公式注入 sanitizer（tabularExportGuard）
的模型工具面。**插件化整合口径**（业主 2026-11-21 器官移植禁令更正评论）：
能力经 DSH 宿主挂载承接，runtime `src/` 零改动。

## 工具（1 个，带 execute——过宿主挂载期硬校验 wire/translate.ts:202）

| 工具 | 面 | 语义 |
|---|---|---|
| `csv_export_guard` | 批量守卫 | entries=[{value, ref?}] → 逐条 {lead, action, guarded}，与输入一一对应零丢弃；命中注入起始形=前置 `'` 转义，其余原样放行 |

守卫口径（源件头注随迁）：

- 任一行首（去零宽/前导空白后；全角 ＝＋－＠ 折半角）落入 `= + - @ \t \r`
  闭集 → CSV 前置 `'`（Excel 惯用转义）。
- **自产纯数字金额不拦**：`-1200.00` / `+300` / `-1,200.50`（十进制串，金额
  不落浮点）——不是注入向量，原样放行。
- 换行后的新起始符同防（表格软件会折叠或另起一行）。
- 除前置 `'` 外零改写——交付值逐字保留是台账口径。

## 出处与许可（PROVENANCE.md 为正本）

- 能力核心 `tabular-export-guard.mjs`：zcode 冻结仓（自有仓）
  `packages/juscite-legal/src/kernel/tabularExportGuard.ts` @ main
  `f532448ca6ea241093094673fee4aeb503b86332` 的 **TS→ESM 转写**（仅剥离类型
  标注，逻辑/注释逐行同源；源件为 .ts 宿主 node22 不能 import，非逐字节
  拷贝情形，如实记账）。源件 SHA-256（CRLF 原样字节）
  `ed04b7ac207124d02766250c3eecbabeb6764494c0718e79e2c3a8e8b17e8128`。
  行为等值性=验收探针 probe-b7-05-export-guard.mjs 以 zcode
  tests/adversarial/s01-csv-formula-injection.mjs 全部 16 场景 + 源仓 vitest
  合同测试 20 负例 payload 逐条对表实证。
- 票面来源更正记账：票文/派单称「engine juscite-legal 包」——engine fork
  检出（.tmp-dsh-study/juscite-engine）`packages/` 实证无 juscite-legal 包；
  juscite-legal 实在 **zcode 冻结仓**（salvage-zcode.md 漏项 #14 同证，业主
  圈定出处即该文档）。zcode 冻结资产 = 工作区 AGENTS.md DSH 铁律 2 明列
  「非插件形态资产」→ 走移植路线装既有插件池（#22 flow 包先例同款；
  零新造注册面/装载器/审批路径/插件格式——plugins.json 行+defineTool
  全部既有机制）。
- 宿主半 `index.js` / 装配件（package.json / cordis.patch.yml / README）：
  本仓新写（Juscite Host half，形态样板 = 池内既有四包
  workspace/skills/docs/flow）。
- 机制出处：源件头注自带声明——竞品情报《2026-11-01 官方开源与兄弟逆向波》
  A 报告 §④ 条 6/7 机制学习（零文本搬运，文案自写）；OWASP CSV Injection
  口径收口。零第三方代码复制，无新增披露面（THIRD-PARTY-NOTICES 零改动）。

## 冗余面不挂载即治理

同包 `src/kernel/` 其余 18 件（bridgeHttpBase / caseGraphModel /
caseTimelineModel / configWriteModel / conflictModel / deliveryChainModel /
diligenceBoardModel / diligenceChronicleModel / diligenceLedgerModel /
diligenceListModel / diligenceSchemaModel / ediscUiModel / flowStudioModel /
layeredMemoryModel / learningModel / researchModel / skillActivationModel /
subscriptionUiModel）与 `src/panels/` 全部渲染面（client 半）+ `test/`
**不进池**（PROVENANCE.md 具名清单）。原导出守卫无client半端、无vendor依赖；当前唯一HTTP增量为上面的政策资料只读面。

## 落点列与消费接线

票面落点列 = #15 导出面（富文本/表格导出）内嵌守卫件。插件化口径下本票
交付 = 守卫能力经宿主挂载落位 + 逐能力验收（对抗 s01 全场景对表）+
#15 交付探针联动零回归（probe-b6-g6-rich-copy.mjs 复跑）；导出面消费接线
（renderer 经工具通道调用守卫）属后续票（#22 document_anchor 消费接线
先例同款）。
