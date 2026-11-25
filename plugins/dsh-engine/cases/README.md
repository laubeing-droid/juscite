# @juscite/dsh-cases（池包 · 作用域挂载面 · 批7-09 / 主仓 issue #27；#124 批1a 扩容）

案件风险体检（caseRisk，G-⑧）的 DSH 插件化整合面 + 案件域搬迁批1a 承接面
（#124：runtime 过渡件 juscite.evidence.board 证据面随主-5 小木作搬迁迁入，
模块与 8 条 runtime 路由行已退役——承接=本包 /api/juscite-cases/evidence*）。

## #124 批1a 证据面（2026-11-25）

- 七条 G2 exact 路由（8 通道；`/evidence` 与 `/evidence/text` 双方法合并注册）：
  `POST|GET /evidence`（登记+from-path 副本 / 列表）、`POST|GET /evidence/text`
  （全文登记+sidecar / 全文读取）、`POST /evidence/extract`（.txt/.md 直读，
  其余扩展 501 具名=解析引擎 G1–G3 域保留）、`GET /evidence/search?q=`
  （LIKE 确定性子串，CJK 可靠）、`POST /evidence/tag`、`POST /evidence/delete`
  （记录+副本+sidecar 三清）、`GET /audit-events`（插件域审计账只读面）。
- 存储复用 runtime 既有库文件（零数据迁移）：`<JUSCITE_DATA_DIR>/modules/
  juscite.evidence.board.db` + 副本工作区 `<JUSCITE_DATA_DIR>/modules/
  juscite.evidence.board/`。定位链 config > JUSCITE_EVIDENCE_DB/ROOT >
  JUSCITE_DATA_DIR（serve-entry 注入）；全链无着落=挂载期具名抛错 fail-closed。
  DB 驱动 node:sqlite（打包态缺口=池内四 storage 包同类残项）。
- 审计随迁：evidence_registered/tagged/deleted 三事件落插件域 audit_events
  表（M19 链不再收 evidence 事件=具名记账）。
- 模型工具零新增：evidence 三工具仍在 runtime firstparty 面（执行路径重锚
  plugin-api 分派行），池工具 58 不变。

## 来源与口径

- **能力单一事实源** = `upstream/index.js`（engine fork `juscite/rc5 @
  2eeefb3c50` 的 `packages/juscite/cases`，**整包逐字节驻留**，SHA-256
  见 `../PROVENANCE.md`；业主圈定出处 = salvage-engine.md 逐行表 S6 /
  补丁链 #24）。执行口径 = 票 #27 器官移植禁令更正评论「**插件化整合**」
  （晚于票面平推口径）：经宿主挂载承接能力、逐能力验收、冗余面不挂载
  即治理。零复制零转写——本包入口经 upstream 模块面
  （`openCaseDatabase` / `createCaseService`）调用能力。
- **宿主半** `index.js` 本仓新写（形态样板 = 池内 legal 包批7-05）：
  挂载面仅两件——`case_risk` 工具 + `GET /api/juscite-cases/cases/risk`
  读面，工具定义/路由 handler 文本 = 上游 apply() 内对应段原样。

## 冗余面不挂载即治理（具名清单）

上游 apply() 另注册、本入口**不注册**的面（主仓已有等价物）：

- 20 工具：case_list / case_get / case_create / case_bind / case_update /
  case_delete / client_list / client_create / client_update / client_delete /
  case_detail / party_add / stage_add / note_add / task_add /
  conflict_check / case_evidence_list / case_evidence_add /
  case_evidence_update / case_evidence_delete
  ——主仓 M01/M02 cases-registry、M03 clients-book、M05 evidence-board、
  M10 tasks-board（salvage-engine.md §1.1「宿主包主体不捞」同判）；
- 26 路由：/state、/health、/session、cases CRUD、clients CRUD、
  /cases/detail、parties、stages、notes、tasks、conflicts、bind/unbind、
  evidence 各写面；
- client-cases 面板与风险区块（client 半，另一包）本就不在池。

`case_detail.risk` 聚合与面板消费接线属后续票；主仓案件数据进 engine
库的接线属后续票/业主拍板（残项具名）。

## 数据面

风险判定读 engine 案件库 schema（cases / case_parties /
case_stage_events / case_tasks / conflict_checks）。库文件定位 =
`config.dataDir` > `JUSCITE_CASES_DIR` > `$DSH_HOME/data/juscite-cases`
（上游 resolveDataDir 同款）。存储 node:sqlite（Node 22+ 内建）。

## 验收

`probes/probe-b7-09-case-risk.mjs`（票面 DoD「风险面新探针」）：真宿主
mountFromManifest 全链 + 挂载工具面逐规则对表（10 finding 码逐位）
+ G2 柜台风险路由状态映射 + 模块面聚合/边界针 + 退役段。
