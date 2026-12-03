# 接口与公开数值

前缀 `/api/juscite-patent`，经既有 `/v1/dsh/plugin-api` 总入口，同源 JSON 错误 `{ok:false,code,message}`。成功 `{ok:true,...}`。参数错误400、未知实体404、重复公布号/修订冲突409、来源不可用503。查询响应 `cache-control:no-store`。

| 动词 | 路径 | 合同 |
|---|---|---|
| GET/HEAD | `/state` | kinds/patentTypes/fields/calculations/counts/externalSearch |
| GET/HEAD | `/documents?q=&caseId=&status=active\|archived\|all` | documents,total |
| GET/HEAD | `/document?id=` | document,versions |
| POST | `/documents/save` | `{id?,expectedRevision?,title,case_id:'',kind,patent_type,input,body?}`；返回document,versions |
| POST | `/documents/state` | `{id,expectedRevision,status:draft\|reviewed\|archived,confirm_review?}` |
| POST | `/documents/restore` | `{id,expectedRevision,version}`；恢复为新draft修订 |
| GET/HEAD | `/documents/export?id=&format=md\|json` | 原正文/含历史来源JSON附件 |
| POST | `/catalog/import` | USER-GUIDE版本1来源/著录数组，整包事务；重复不覆盖 |
| GET/HEAD | `/search?q=&field=&page=&pageSize=` | records,total,page,pageSize,scope,complete,coverage,legalIdentity |
| GET/HEAD | `/catalog/item?id=` | record,source,legalIdentity |
| POST | `/calculate` | 下述input；返回result |
| POST | `/audit` | 草稿input；返回report |

`kind=disclosure|application|response`，`patent_type=invention|utility|design`。input 文本字段见 `/state.fields`；`sources:[{id,title,text,url?}]`；`claims:[{number,text,refs:number[],support:[{sourceId,quote}]}]`；`responses:[{id,objection,position,support}]`。来源 ID/答复 ID 不重复；来源引文不匹配列入机械报告，不悄悄丢弃。用户正文和材料分别保留，`bodyEdited` 不冒充全文回验。

工具 EXACT 六件均 `auto`：`patent_disclosure / patent_application / patent_response` 输入 `{title,patentType,input}`，返回确定性草稿与报告；`patent_claim_audit({input})`；`patent_search({q?,field?,page?,pageSize?})`；`patent_calculate({input})`。工具没有持久写入或联网副作用。`field=all|publication_no|title|applicant|inventor|ipc|abstract`，pageSize1–100。`complete` 仅当前本地匹配列表到尾；`coverage.officialDatabaseComplete=false` 恒明确。

## 官费试算

`{method:'fees',asOf,patentType,fee:'application'|'examination'|'review'|'annual',reduction:'none'|'85'|'70'|'open15',confirm_policy:true,confirm_reduction?:true,claims?,pages?,priorities?,patentYear?,grantPatentYear?,lateBracket?,applicationDate?}`。asOf限已核范围2024-08-06至2026-12-04；之后UNKNOWN拒算，不自动续期。PCT/海牙/补偿期/恢复程序和个案减免不套本试算。

逐行官方事实取[国知局现行缴费服务指南PDF](https://www.cnipa.gov.cn/module/download/down.jsp?colID=1518&i_ID=205552)印刷页28–30，2026-12-04核验。以下均人民币元，执行器转整数分，无浮点金额。各行回执包含source/sourcePages/verifiedOn。

| 公开事实 | 值 | 页 |
|---|---|---:|
| 发明/实用/外观普通申请费 | 900/500/500 | 28 |
| 发明公布印刷费（不减） | 50 | 28 |
| 权要11项起每项（不减） | 150 | 28 |
| 说明书31–300页/301页起每页（不减） | 50/100 | 28 |
| 每项优先权要求（不减） | 80 | 28 |
| 发明实审 | 2500 | 28 |
| 发明/实用/外观复审 | 1000/300/300 | 28 |
| 发明年费1–3/4–6/7–9/10–12/13–15/16–20年度 | 900/1200/2000/4000/6000/8000 | 29 |
| 实用年费1–3/4–5/6–8/9–10年度 | 600/900/1200/2000 | 29 |
| 外观年费1–3/4–5/6–8/9–10/11–15年度 | 600/900/1200/2000/3000 | 30 |
| 人核滞纳档（以全额年费） | 5/10/15/20/25% | 29–30 |

普通费减85/70%限用户明确已获准的费种，申请附加/印刷/优先权不减，年费授权当年起十年。开放许可年费减免15%不与其他政策叠加，见[公告594号](https://www.cnipa.gov.cn/art/2024/8/6/art_2468_205759.html)及同指南§5。[2026-04-14国知局答复](https://www.cnipa.gov.cn/jact/front/mailpubdetail.do?sysid=6&transactId=529465)列明滞纳档，不是旧底稿的30%封顶；此处不据日期自动判档或推法定到期。授权当年不套该滞纳计算。[旧制外观设计申请](https://www.cnipa.gov.cn/jact/front/mailpubdetail.do?sysid=6&transactId=449865)期限仍十年，第11–15年度须明确2021-06-01起实际申请日。

## 人工假设试算

`valuation`：`assumptions`必填；`scores:{technology,legal,market,economic,strategy}`各0–100整数，对应自设25/25/25/15/10权重；`cashflows`1–100年非负整数分字符串数组；`discountBasisPoints`0–100000整数。逐年现值用BigInt有理数四舍五入至分后求和，敏感性为年折现率±100基点（下限0）。自建启发式非法定估价，参数不自动估计。

`mapping`：`claimTerms`与`targetTerms`为人工非空词项数组；NFKC/小写/去重后Jaccard=交集/并集，显式分子/分母及两位百分比。不开法律阈值，不将文字相似当侵权/等同/新颖性结论。原 `us-*` 候选仅按已裁净室做法承接，法律状态仍UNKNOWN。
