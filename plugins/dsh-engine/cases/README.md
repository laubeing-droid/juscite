# @juscite/dsh-cases（池包 · 作用域挂载面 · 批7-09 / 主仓 issue #27；#124 批1a 扩容）

案件风险体检（caseRisk，G-⑧）的 DSH 插件化整合面 + 案件域搬迁批1a/1b 承接面
（#124：runtime 过渡件 juscite.evidence.board 证据面与 juscite.cases.registry/
juscite.clients.book/cases-conflict-model 案件域三件随主-5 小木作搬迁迁入，
模块与 51 条 runtime 路由行已退役——承接=本包 /api/juscite-cases/* 39 条
G2 exact 路由；判定核=registry.js 纯函数单源；审计=插件域 audit_events 账）。

## 案件工作台（#143 / #167）

应用抽屉「案件与项目」及左侧「案件」入口打开同一插件页面。支持案件查询、主档编辑、
13 类程序工作清单、节点完成与日期、当事人、证据原件登记及办案笔记；保存复用既有
registry、parties、stages、notes 与 evidence 数据面。金额按整数分存储，界面按元填写。
编辑携带服务器版本，冲突返回 409 并保留当前版本；程序变更保留旧节点和完成记录。
清单是办案工作提示，节点日期由律师确认，不自动声称法定期限。收案命中既有冲突线索
时须显式专业复核并记理由；系统匹配结果不能代替律师判断。

新增四条 G2 exact 路由位于 `/api/juscite-cases/workbench/{meta,cases,case,save}`。
`client/cases-client.js` 通过现有 sidebar.pages 插槽注册 application 范围页面，切换会话
保留应用入口。检查：`node probes/probe-167-case-workbench.mjs` 与
`node probes/probe-167-case-ui.mjs`。源码页面检查不能代替最终安装包验收。

## 案源空间（#166，#143获客环）

同一client注册“案源空间”应用页（key/id `case-leads`），四阶段计数与筛选、姓名/电话搜索、下次跟进及逾期数量、完整跟进历史、委托转换。页面沿既定字体与`--ds-*`色调，紧凑表格和直接表单提供保存/取消/失败反馈。案件关联使用既有应用导航，`navigationTarget.sourceId`打开具体线索、案件页按`caseId`定位；通知源给route=`case-leads`。

同一registry DB新增`leads`、`lead_followups`，不建第二案件库；沿既有registry备份归属。标的额按安全整数分保存，代理费另存整数分字符串，二者不混用。办理委托在同一事务内调用既有案件写入、生成23工作节点并保存线索关联；冲突闸保持有效。失败回滚保留原线索；已转换重试不重建案件或节点。

七条G2：GET/HEAD `leads`、`leads/item?id=`、`leads/statistics`、`notification-sources`；POST `leads/save`、`leads/follow`、`leads/convert`。均在`/api/juscite-cases/`。编辑携带`expectedRevision`；跟进日期仅采用登记值。真实案源分母由`leads/statistics?year=&case_id=`提供，按线索登记年与关联案件筛选，零分母不编转化率；calc统计已消费该源，分母不再从案件数猜测。

转换后才调用butler `tasks/derive`，origin固定`{kind:'lead-action',id:leadId,action:'retainer'}`。依赖失败会返回已建案件和`partial.task`，保留稳定来源供重试，不冒充已派生。既有butler派生接口已在真实cases/calc/data-provider/butler同宿主链中验证；probe-166-leads-ui为17项，覆盖先503后真实恢复、稳定origin及节点精准定位。安装候选准入和#143全票仍须另行验证。通知源当前仅lead可用，intake/mail明确未完成，后续分票逐一接入。

检查：`node probes/probe-166-leads.mjs`、`node probes/probe-166-leads-ui.mjs`；原案件主档24项仅既有基础，不代表#167全票或九模块全验。

## 法律咨询（#170）

“法律咨询”应用页key/id=`case-consultations`，沿同一registry DB的`consultations`保存事项、当事人ID、案件ID、案源ID、日期、渠道、时长与记录。保存、编辑、搜索、状态/案件筛选、取消与重开均从正常入口完成。咨询日期、时长未登记可如实留空；费用未确认不能结案，免费须明确填0。报价和结案前收付登记是来源记录，实际收入、待收、到账日期始终从calc唯一fees台账读取，不复制收付账。

五条G2位于`/api/juscite-cases/consultations`：GET/HEAD列表、GET/HEAD`/item?id=`、POST`/save`、POST`/close`、POST`/fee-state`。`item?source_only=true`给费用侧核对实际持久结案，不依赖费用装饰读面。当前cases实际G2为55（43原面+7案源+5咨询），模型工具不增，备份沿同一registry DB。新关联会阻止删除引用中的案件/当事人。

结案先持久化实际日期，再以稳定consultation来源键调用费用source-close。503保留已结状态和明确待补记；重试、并发结案都不重记费用，无变化的重复核对不推高版本。实际收付回转直接修改唯一费用行；来源500元→本月/本年/趋势500，改待收→同源回退。已结报价和结案关联保留原记录，当前金额可在费用台账修改后从咨询读取。已删除费用不因重复结案复活。

“打开咨询费用台账”按真实fee.id定位行，“查看咨询”从经核来源行反查具体咨询。均用既有应用导航ownerProps；案件/线索也用其真实ID定位。咨询日期不猜测归年，费用发生日按明确的结案入账日，实收按实际到账日；页面直接显示口径。

定向检查`probes/probe-170-consultations.mjs`、`probes/probe-170-consultations-ui.mjs`；这里只验证合成源码链，最终包、真实保护准入和完整壳联验由主线执行。

## #124 批1b 案件承接面（2026-11-25，历史）

- 31 条 G2 exact 路由（registry.js）：cases CRUD/search/get/detail/三域
  （summary·strategies·risk-update）/parties×3/stages×3/notes/conflicts×2
  （POST|GET 合并注册）/import 家族 4/autofill·analyze·recognize（501 具名
  数据面）/ai-requests/manifest（POST|GET；caseId body|query 同收）/clients×4。
- 利冲突定核（registry.js 纯函数，导出名与原 cases-conflict-model.ts 逐一对应，
  probe-b7-06 E 组逐针对表零改动过验）：四级双向匹配/严重度矩阵/去重键/检索
  条件构造/指纹/送审转案闸核全量在包。
- 存储：`<JUSCITE_DATA_DIR>/modules/juscite.cases.registry.db` +
  `juscite.clients.book.db` + 案件文件区（runtime 旧路径不变，零数据迁移；
  定位链 config > JUSCITE_CASES_REGISTRY_DB/ROOT/JUSCITE_CLIENTS_BOOK_DB >
  JUSCITE_DATA_DIR；全链无着落=挂载期具名抛错 fail-closed）。
- 审计随迁：case.importFolder/case.create/case.manifest.set → cases 库
  audit_events；GET /audit-events = cases+evidence 两账合并倒序读出口。
- runtime 侧配套（不在本包）：server/cases-bridge-read.ts 只读缝（tasks-board
  关联校验/文件区定位与 support 计数）；firstparty 三工具与 data-provider
  路径重锚（形状零变）。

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

- **原风险能力单一事实源** = `upstream/index.js`（engine fork `juscite/rc5 @
  2eeefb3c50` 的 `packages/juscite/cases`，**整包逐字节驻留**，SHA-256
  见 `../PROVENANCE.md`；业主圈定出处 = salvage-engine.md 逐行表 S6 /
  补丁链 #24）。执行口径 = 票 #27 器官移植禁令更正评论「**插件化整合**」
  （晚于票面平推口径）：经宿主挂载承接能力、逐能力验收、冗余面不挂载
  即治理。零复制零转写——本包入口经 upstream 模块面
  （`openCaseDatabase` / `createCaseService`）调用能力。
- **原风险宿主半** `index.js` 本仓新写（形态样板 = 池内 legal 包批7-05）：
  风险挂载面两件——`case_risk` 工具 + `GET /api/juscite-cases/cases/risk`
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

## 非诉与顾问（#171，项目与服务记录）

应用页key/id为case-nonlit，沿既有案件库新增nonlit_projects与nonlit_services；不新建案件/客户/费用库，备份沿registry归属。常年顾问与非诉项目支持关联既有案件、当事人、承办人、范围、起止日、状态及备注；日期与服务分钟未知保持空/null。服务记录支持办理、完成、取消及带版本编辑，跨项目重绑拒绝，关联案件/当事人删除受保护。

四条新增G2均在/api/juscite-cases/nonlit：GET/HEAD根列表、item?id=，POST save、services/save；项目/服务编辑携带expectedRevision。没有新增模型工具，cases当前59条G2。正常入口合成探针 node probes/probe-171-nonlit-ui.mjs 为25项（项目创建/取消/档案、服务办理、归档、重开、版本冲突、日期拒绝、关联保护、双案隔离、来源定位）。项目/服务链与下述合同审查共用同一页面；安装候选及法律审查质量不能仅据源码探针确认。

### 合同审查与所选Word修订（#171）

同一项目详情读取UTF-8文本或粘贴完整合同（最多500000字符），同registry DB的nonlit_reviews、nonlit_review_steps保存不可变原文、分段回执、逐条意见、选择及导出来源。全文按6000字符就近换行分段，不截断；每段初审与独立复核分用独立Pi线程，最后单独回合联动全部意见。仅调用现有平台threads/turns/poll/interrupt，mode=agent、toolPolicy=none，依赖平台55b71d14；不创建模型客户端或第二执行核。原文位置由逐字引文确定性匹配；重复引文须明确occurrence，已知start/end须精确，非法或跨段合并替换拒绝接纳并可重试。

七条G2位于/api/juscite-cases/nonlit/reviews：GET/HEAD根列表（project_id）、item（id），POST create、start、cancel、select、export。cases从59增至66条，工具不变。入口捕获当前已准入cookie仅在内存延续本次作业，所有回环限127.0.0.1、禁止重定向；未配置模型、拒绝、无正文、坏JSON/定位、部分失败均明确保留状态，重试不重跑已完成环节。用户取消会中断真实平台回合，保留已取得意见；宿主同步退役先停止接收结果并保留前次回合ID，重开显示精确partial，不冒称旧平台回合已被中断。

每条意见保留原文引用、全篇字符范围、阶段/分段、真实thread/turn/step和跨段关联。法律依据与审查质量一律UNKNOWN、需人工专业核验。仅勾选且互不重叠的建议进入既有docs的Word插入/删除修订；署名由用户提供，未提供实际审阅时间时元数据固定2000-01-01，不伪装人工审阅日。导出文本合同副本保留正文换行，不继承来源Word版式，不改读取的原始文件。

验证：node probes/probe-171-contract-review-ui.mjs 使用真实Pi SDK + 原生TurnManager/HTTP + 127.0.0.1合成chat.completion.chunk SSE + 真实cases/docs正常页面，含失败重试、独立/联动、工具禁用及恶意工具拒绝、取消恢复、实际插件重开、无模型、Word XML和现有Office reader重开、所选修订确定性。该证据不是商业模型法律意见质量、Word/WPS实际桌面打开或同候选安装/准入全量验收；这些保持UNKNOWN/NOT_RUN。

## 当事人档案与稳定案件身份（#172）

正常应用页case-parties，沿既有client表增加profile_json与revision、既有case_parties增加client_id；不新建名册/DB。十九项扩展档案覆盖主体/类别/国籍、证件/信用码、代表人、联系地址/注册地、联系人与工作单位信息；空白未知保留，不默认国籍/主体类型，不验证为法律身份事实。同名档案各持独立ID，创建不自动归并。原clients POST和clients/update扩充profile，完整档案编辑带expectedRevision，原仅name/contact/note调用继续兼容。

新增五条G2均在/api/juscite-cases/clients：meta、profiles（查询/类别/主体类型/分页）、profile?id=（详情/稳定ID关联/历史名称候选/真实业务往来）、link POST、export（当前全部筛选范围CSV或无损JSON）。cases从66至71条，工具不变。案件关联只扩原case_parties，重复同主体/案件/身份幂等；旧名称关联单列UNKNOWN候选，不自动当作同一主体或已确认案件。同一主体的案源/咨询/非诉历史直接取既有实体，缺日期不以登记时间猜补。档案引用仍受删除保护。

32项正常UI/HTTP合成探针：node probes/probe-172-contacts-ui.mjs。覆盖全字段、同名分立、版本冲突、关联/删除取消、真实source导航、CSV/JSON、55条分页与全范围导出、公式文本边界、原版名册原地升级及实际插件DB重开。档案与下述冲突检索共用正常页面，既有收案冲突闸保留。安装/保护下全候选与真实身份法律核验NOT_RUN/UNKNOWN。

### 冲突检索与专业处置（#172）

当事人页可按当前主体ID或手填名称/识别码和拟收案身份检索。既有checkConflict仍唯一判定核：详细模式复用名称归一/匹配/严重度函数，补稳定ID或同类型识别码文字匹配；旧queryName-only默认行为保留。直接风险线索要求登记为在办、主体可关联且登记角色产生高风险；已结束/归档案件列历史关联；仅名称、不同识别码或未明确关系列待核。同名名册逐主体ID保留，数据匹配不当作法律身份认证或冲突审查结论。每行来源可只读展开实际案件/档案，不跳走未保存的收案表单。

新增GET/HEAD conflicts/item?id=、conflicts/records（q/classification/page/pageSize），cases由71到73条G2，无新增模型工具。既有POST conflicts新增detailed:true、queryRole/idNumber/idType/clientId；选中clientId时以当前名册为准。hitDetail保存query、各命中sourceId/clientId/caseId、classification=direct|historical|unknown、identity及revision，法律效力UNKNOWN。来源状态是本次检索快照；当前来源已删除时不伪造可读来源，详细检索及专业处置快照仍保留。

既有POST conflicts/resolve的详细模式需conclusion（NEED_INFO/SAME_SUBJECT/DIFFERENT）、note、reviewer、expectedRevision；NEED_INFO仍open，其他结论只表示人工陈述。处置留在原conflict_checks.hit_detail及原audit_events，不建审批账；同记录并发修改以版本和原始载荷条件拒绝覆盖。旧简单outcome解除继续兼容，不能用它绕过新详细记录的处置要求。

旧收案闸仍当场重新检查，既有记录已处置也不直接放行；正常案件表单显示本次命中，律师明确勾选并填本次理由后才保存，检查ID/理由沿原审计落账。更换对方、取消或新建草稿会清掉旧命中展示。同名但被不同稳定主体ID明确关联的案件不会误作当前主体的删除引用，未确认旧名称引用仍保守保护。

node probes/probe-172-conflicts-ui.mjs 为33项真实宿主/正常页面与合成HTTP，包括三类风险、来源读取、同名分立、识别码及证件类型区分、人工处置/取消/版本冲突/审计、旧合同、收案真闸/人工理由、原库重开及来源删除快照保留。另档案32项、案件核心24/页面10项、案源27项通过。所有法律与真实身份判断UNKNOWN，保护下安装候选/真实案件验收NOT_RUN。

## 办案邮件（#173）

正常应用页key/id=case-mail，使用原registry DB内case_mail_accounts、case_mail_threads、case_mail_messages及case_mail_jobs。最后一表仅SMTP发送/IMAP同步作业与回执，不存律师待办，律师任务仍由Butler拥有。备份沿原cases-registry归属，无新增DB；邮件原件/附件保留在同库。账号密码/授权码仅通过宿主keychain写读，DB只存引用；停用或更换密码清理旧引用，清理失败明确保留pending并可重试，不回退到文件/环境变量存密。

新增18组G2位于/api/juscite-cases/mail：GET/HEAD accounts、threads、thread、message、export、attachment、jobs；POST accounts/save、accounts/clean-credentials、accounts/disable、accounts/verify、receive、threads/update、messages/read、import、drafts/save、send、jobs/cancel。cases从73至91条，无新增模型工具，插件inject增加keychain。编辑和发送携带expectedRevision，send还必须confirm_send=true；先保存草稿不联网。发送/收取返回持久job并轮询实际结果，不把已排队当已完成。

传输复用随附Office Python及标准库smtplib/imaplib/email，无新依赖或模型客户端。开发环境可使用已有py -3；安装资源声明存在而Office Python缺失时具名拒绝，不静默安装依赖。凭据仅stdin内存，工作进程环境不继承provider keys/cookie/transport token。原生DNS/连接、每次SMTP/IMAP协议写入及8192字节SMTP正文分块均询问现ctx.connection.assertOutbound，缺装配、未知、保护开启一律不外发；已连接后开启保护也阻断下一协议写入。依赖宿主真实异步disposeAllAsync等待退出后再退役文件/DB。

SMTP真实认证后提交保存的MIME原件，Bcc仅在信封中，部分拒收逐地址记录；重试只给原被拒地址，再次拒收不丢失已有接纳事实。明确拒绝可重试；DATA发送后回执丢失为unknown，拒绝自动重发。sent仅表示服务器接纳，送达/阅读UNKNOWN。用户可核对后另存新草稿；不会改写未知原件。IMAP采用只读EXAMINE与BODY.PEEK[]，按账号源版本/文件夹/UIDVALIDITY/UID幂等导入，后续失败保留先前实际导入并可重试；不把标题相同当同线程，线程只取邮件声明Message-ID/References关系。

完整EML原件可导入导出，附件由标准MIME解析器读取，HTML只抽纯文字且不加载远端内容。手工EML源未核，不进入认证邮箱提醒；邮件认证、UID与收取记录是协议事实，不代表发件人法律身份。业务已读仅显式操作，不随打开或通知已读修改。线程可归档及关联真实案件，案件筛选/源ID定位保留，关联案件删除受保护。

notification-sources中的mail只取实际认证IMAP导入、业务未读、未归档且账号启用的稳定邮件ID，route=case-mail，identityBasis=authenticated_mailbox_import、senderIdentity=UNVERIFIED；缺认证源保持available=false与partial。不得以手工导入、草稿、SMTP成功或账号配置冒充已认证收件源。

验证：node probes/probe-173-mail.mjs为32项真实Python/本机SMTP-IMAP/M21/宿主异步退出；node probes/probe-173-mail-ui.mjs为20项正常AppDrawer/SlotOutlet页面。包括动态保护切换、回执丢失/部分拒收、取消、字节级MIME/附件、凭据DB/WAL排除、真实库重开、精确通知定位、案件隔离与明暗主题。真实邮箱账号/TLS发行方/实际送达、安装候选准入全链保持NOT_RUN，不使用真实账户或凭据补验。

## 首页实时汇总与精确筛选（#139）

GET/HEAD /api/juscite-cases/dashboard-summary?asOf=YYYY-MM-DD&fromMonth=YYYY-MM只读同一registry，不建快照。返回cases.total/byStatus/byType、按当前登记opened_on/closed_on的monthly、courtTop/ourRoleTop（每项name/count）；leads直接复用既有statistics的四态/分母/转化率及按asOf比较的逾期，零分母仍null。默认本月加前五个月；显式fromMonth到asOf所在月均补零点，仅统计日期不晚于asOf的真实登记值，不以创建时间补收/结案日期，也不重建过去状态。archived与closed分列，不默默相加。

nodes.total/done/open来自真实工作清单，attention.overdue/today/next7/total只取全部案件中open且有效due_date，next7为(asOf,asOf+7]。案件关闭不自动改变节点状态，工作清单不能当法定期限。partial分列缺收案/结案日期、无效日期、缺法院/角色/类型/未知状态、节点缺失/无效工作日期及活跃线索缺跟进日期；不猜日期。response标realtime=true、cache-control=no-store。

原GET workbench/cases增加court、our_role精确交集筛选；案件正常页面接navigationTarget.filters={court?,ourRole?}，清旧搜索/状态/详情后显示精确列表，输入可修改并一键清除。不增加导航状态或新props。新增1G2，cases从91至92，无新增模型工具。node probes/probe-139-case-summary.mjs为18项，原案件UI增至14项；覆盖空库、日期边界、六个月/单点、原始案源真实转换及任务pending、未知值、当前源修改、实际DB重开与Top5到列表筛选。

## 快递寄收（#174）

正常应用页key/id=case-couriers，沿registry新增case_couriers与case_courier_events，关联同包原案件/证据库，不复制材料文件或另建律师待办账。寄收主题、方向、承运人/单号、寄收双方、材料说明/实际证据ID、明确寄出/签收日、状态和备注保存；无日期保持空。所有来源服务器强制manual/UNVERIFIED，无实时物流源，不接账号或付费服务，不伪造轨迹。登记签收只是用户陈述，不能当外部物流核验。

八组G2均在/api/juscite-cases/couriers：GET/HEAD根列表、item、export；POST save、events/add、archive、reminder、import。cases从92至100，工具不变。列表q/caseId/status/archive/sort筛选搜索排序，JSON/CSV导出当前全部筛选，JSON版本1导入只建新人工记录，不覆盖原ID/审计；整包原子接纳，重复或异案材料拒绝并回滚。相同承运人/单号按NFKC、去空格、大小写归一拒重复并提供原记录ID；不推定承运人别名相同。修改带expectedRevision与change_reason，历史保留前后值/理由。日期校验/事件明确发生日/签收不早于寄出；备注事件无发生日可以如实留空，数据库created_at仅表示登记时刻。

跟进、寄出、签收、异常和撤销事件独立留痕，归档可恢复并保留原件引用。实际材料必须同案；正常按钮带caseId+真实evidenceId跳原案件证据页并定位该材料，另一案件或已移除的材料不伪造来源。案件删除受关联保护；证据如被用户从原库删除，寄收记录明确显示引用不可读取。

用户明确跟进日后，reminder先在同库事务建立/复用一个真实case_stage_events工作节点并保存node_id，再调用现Butler tasks/derive的case-node/execute。courier只存node_id/task_id引用与跨域失败信息，不存独立律师任务实体或复制任务状态。重试沿同node/origin，不新增节点/事项、不覆盖人工改题/改期/优先级/完成/取消；已有node不能跨案挪移。签收、归档、撤销快递均不推定律师事项完成或取消；已签收/撤销不自动建立新提醒。工作节点和待办都有真实定位按钮。跨域失败保留真实节点与partial，可同记录重试；退出中止本次回环并等待处理结束后才关闭DB。

node probes/probe-174-couriers.mjs为33项真实cases/data-provider/Butler合成HTTP；node probes/probe-174-couriers-ui.mjs为23项正常AppDrawer/SlotOutlet与上述真实拥有者。包括取消/失败重试、修改及事件历史、重复/导入原子性、材料精确定位、保存重开/跨案隔离、归档恢复、JSON浏览器导入导出、真实任务人工状态保留。页面探针只读借主集成树当前renderer源与主题（需要application.toolbar族），不把它说成整包同候选安装验收；实际承运人源、付费账号与真实签收核验NOT_RUN/UNVERIFIED，安装准入全链NOT_RUN。

## 智能录入的来件来源与人审建档（#142）

案件包仅拥有唯一持久来源，三模式识别/OCR/视觉/脱姓名及case-intake正常页由对应录入客户端消费，不在此新增模型运行时或第二识别器。原registry新增case_intakes；title/text为用户明确登记的标题/完整原文，mode为smart/model/offline，recognition仅保留used/modelConfigured/recognitionVersion并标caller_recorded_metadata，不认证模型配置或识别/法律质量。draft保存人审要素、unknowns与稳定key的任务草稿，status为pending/converted/cancelled，due只取用户明确来件处理日，archived独立。无图片base64、任意路径、密钥或脱敏映射列。

六组G2位于/api/juscite-cases/intake：GET/HEAD根列表（q/status/archive，返回records/total/pending）、item?id、names；POST save、state、convert。cases从100至106，工具不变。save需title/text/mode/recognition/draft，编辑带id/expectedRevision，due未知可空；响应{ok,intake,case,pendingTasks,partial?}。draft的title/party/opponent/caseNo/case_type/cause/court/our_role/opened_on/amount_cents/client_id/hearing_at为文本，unknowns为字符串数组，tasks为{key,title,due,priority}数组；可选case_status缺省draft、agency_fee_cents/冲突人审理由另存，未知金额保留空。convert必须confirm_review=true及版本号；state接受{id,expectedRevision,status?:pending|cancelled,archived?:boolean}，已转换仅可归档/恢复归档，不反转已建案件。

人审转换沿原workbench.save同事务创建真实案件、23工作节点、各草稿任务的真实工作节点，并回写case_id与仅引用的task_links[{key,node_id,task_id,error}]；选中client_id须与当前名册名称相符，并写原case_parties稳定主体ID。未知标的额不自动变0；人审须明确整数分，无财产须明确填0。active转换仍受原收案冲突闸，命中时409含原check并回滚全部建案。未知收案日保持空。hearing_at仅来源草稿，未关联确认日历记录时明确partial，不假写日历或声称全局无庭期。

建案提交后通过原Butler case-node/execute派生任务，失败保留partial和同一节点/案件，已转换旧提交版本可重试，不能重复建案或节点。任务标题/日期/人工状态仍由Butler拥有，来件不复制状态或恢复人工已取消事项。已转换原文/草稿/识别快照锁定，案件修改走原案件页；来源关联案件及主体受删除保护。notification-sources.intake只取pending、未归档且明确due的稳定来件ID，route=case-intake；缺日期单列partial.missing_due，不猜处理日。

names只读cases.party/opponent、case_parties.name及clients.names全量集合，去空/去重/按Unicode字符数至少3字，返回scope=registered-case-and-client-names、minimumLength=3及sourceCounts；不读联系方式、证件/电话、地址或画像列，不返回脱敏映射。它只是有限辅助姓名替换的登记名称来源，不等同于完整脱敏。

node probes/probe-142-intake.mjs为34项真实三拥有者HTTP，覆盖人审前不建案、未知金额、来源元数据/日期、取消恢复/归档、原冲突闸、真实主体关联、待办部分失败重试、双HTTP并发幂等、人工状态不覆盖、原库重开与105名册全量辅助姓名源排除其他字段。识别器/模型/视觉/OCR/正常录入页及整包准入由对应拥有者另行联验，本来源探针不冒充整票完成。

### 案件结案来源费用（#167）

主档补procedure_code（程序代字，未知可空）及closure_fee_id/closure_fee_sync/closure_fee_error引用与传输回执三列。金额/实际收付仍仅在原calc.db fees，标的额amount_cents与约定代理费agency_fee_cents分别登记，引用/回执字段不由主档编辑请求写入。原workbench/save在真实结案状态/日期提交后才调用现fees/source-close，来源键case:<id>:closed；日期或约定费用未知不猜，不把标的额或未知自动变0，明确无偿填0可登记。

新增一组GET/HEAD/POST /workbench/closure-fee：GET?id读唯一费用拥有者实际记录，POST{id}补记来源。cases从106至107，工具不变。失败已结案事实保留并显示pending；并发重试复用同一来源费，不覆盖人工到账、金额变更或删除墓碑。主档约定与实际台账金额不同仅提示复核，不猜哪一方发生变更。默认应收，不把结案日当实际到账日。已归档但无明确结案日期不提前入账。

案件正常页有独立结案费用回执、补记与精确跳营收台账的真实来源ID入口；重开从原台账读取实际到账日及收付状态，墓碑已确认后不显示自动复活入口。刷新读取当前选中详情，编辑草稿中不丢弃未保存表单。退出会中止本次本机回环并等待处理完再关库；只透传当前准入cookie到127.0.0.1，禁止重定向，无全局凭据回退。

node probes/probe-167-case-fees.mjs为15项真实cases/calc HTTP，node probes/probe-167-case-fees-ui.mjs为10项正常案件/营收页链。两者仅结案代理费及程序代字链，不把通过这些探针当作#167模板/节点/期限/庭期全票已完成；其余接线另行验证。完整安装与保护准入同候选NOT_RUN。

### 流程节点与真实拥有者关联（#167）

原case_stage_events补position/template_key；每案/程序/序号唯一，十三类默认23节点。切换程序保留原ID、日期和完成事实，切回已应用程序不再追加23；历史应用事实取原case.workbench审计，不建立新快照账。存量完整23节点仅精确全组匹配恢复template_key，历史自定义节点不猜逐节点流程来源；已有原应用审计仍防止重复添加。手动新增节点仍在原表，可改名、明确工作日期、上下调整、完成和恢复，均不代表法律程序/期限已自动认定。

新增四组G2均在workbench：GET/HEAD links?caseId；POST node{caseId,nodeId,expectedRevision,name?,dueDate?,move?:up|down}；node-task{caseId,nodeId,priority?}；node-state{caseId,nodeId,expectedRevision,status:open|done}。cases从107至111，工具不变。修改与案件同一个writer锁/版本检查，相同版本并发一成功；节点状态相同的补同步可幂等重试。新案件标的额表单默认为空，需人审明确金额，非财产填0，不把默认0充当未知事实。

links逐页读真实Butler tasks/board及schedule deadlines/hearings，均status=all保留取消历史，超过100也读全。空源返回可用空列表；不可读/坏分页返回null+available=false+partial，不冒充空库。节点待办仅按实际origin case-node/execute，期限按真实nodeId，庭期只按caseId（没有节点字段，不伪造节点关联）；没有第二任务/期限/庭期表。普通case读面保留原单案合同，不强制嵌套跨域依赖供来源校验。

正常案件页有工作节点/关联待办/法律期限/庭期/当事人/证据/笔记七页签；节点调整明确保存/取消与反馈，可生成真实幂等待办、精确跳待办、期限或已登记庭期。节点完成/恢复先提交本身事实，再只同步已存在的来源管理事项；人工修改状态保持，失败保留节点事实+partial并有“同步待办状态”重试，不通过反向切换节点来假作补同步。节点完成不更改法律期限/庭期状态，工作日期不传作法定到期日。新期限只传同案节点上下文进入原期限页复核，庭期只传案ID或真实庭期ID到hearing-calendar。

probes/probe-167-node-links.mjs为28项真实cases/Butler/schedule跨域HTTP（同修订并发、103事项分页、人工覆盖/失败复跑、实际旧结构DROP新增列后重开迁移、完整及自定义旧模板）；probes/probe-167-node-links-ui.mjs为23项正常三客户端与真实R年度/阴历接口，含精确跳转和工作/法律日期独立、取消调整、可恢复状态、幂等程序切换、重开及主题。使用根已编译runtime/dist与当前renderer源，不构建发行链。工程与源记录关联可验；法律规则适用/专业程序正确性不据此认证，历史自定义逐节点来源UNKNOWN，完整安装/账户保护同候选NOT_RUN。
