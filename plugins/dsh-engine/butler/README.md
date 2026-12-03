# @juscite/dsh-butler（#114 butler 管家插件建包；吸收 #99）

「主动巡检/提醒/通知」功能点的**整合壳**（插件整合矩阵 v3 域 8；#99 业主四问
已答：每日定时/只读零动作/应用内+桌面通知/期限+证据缺口+法条变更三规则起步）。

## 三巡检规则（只读零动作）

| 规则 | 读面（经提供方标准接口，全 GET） | 判定 | 通知 kind |
|---|---|---|---|
| 期限临近 | `…/schedule`（M09 日程事件） | 事件日 ∈ [今日, 今日+deadlineWindowDays] → 临期；< 今日 → 过期未销 | `deadline` / `deadline_overdue` |
| 证据缺口 | `…/cases` × `…/manifest?caseId=` | 在案案件准入 manifest 缺省（404）= 缺口候选 | `evidence_gap` |
| 法条变更 | `…/law?wjbs=&as_of=`（law-library L06 效力面） | 关注清单行基线 status_code：03/04/05→变更、02→尚未施行、未命中/闭集外→UNKNOWN | `law_change` / `law_not_yet` / `law_unknown` |

诚实边界（不代判不冒充）：
- 证据缺口的「材料清单 vs **已登记**逐份比对」——已登记侧 = M05 evidence
  registry pending（cases detail 域 `pendingModules` 具名），本包只做「manifest
  在案性」判定，不冒充逐份核查通过。
- 法条变更取 **基线效力状态**（lccc SXX 闭集）；时点窗口/signs_current 不冒充
  时点比对。自动从案件文书抽取引用法条=引用引擎域（残项）；v1 用设置面
  `lawWatch`（`{wjbs, label?, caseRef?}`）显式关注清单。
- 日程事件无 caseId 维度（data-provider 注记同源）；schedule-links 案件关联账
  富化=残项。阶段为自由文本，本包不代判「在办」——`evidenceStageExclude`
  设置供终局阶段排除（缺省空=全扫描）。
- 某规则读面失败 = 该规则具名 `patrol_error` 通知（fail-closed 不静默），其余
  规则继续。

## 数据通道（#94 第六节工程裁定）

插件读主程序数据 = **提供方插件经标准接口**，不在 runtime 开专用数据后门。
本包=消费方，只读 `GET /v1/dsh/plugin-api/api/juscite-data-provider/*`
（#122 步3 分派行；地址/凭据=同一 env 注入面 `JUSCITE_RUNTIME_URL`/
`JUSCITE_RUNTIME_TOKEN`，缺省=具名 503 不冒充空数据）。
manifest/law 两读面为 #114 随本票对 data-provider 的**追加读面**（同
loopbackRead 既有模式，只读 GET/HEAD；跨票记账见 PROVENANCE.md）。
票面原文「M09/schedule-links/cases/law-library 经 ctx hub 柜台」按
2026-11-24 裁定改走本通道（hub 无业务数据柜台，AUDIT-CONSISTENCY-20261123 H3）。

## 定时自持（插件内 scheduler，不新造宿主注册面）

- `setInterval` 60s（unref）+ 挂载后 3s 宽限首查；`dailyTime`（HH:MM 本地）
  到点 + `lastRunDate`（meta 表持久化，重启不重跑）≠ 今日 → 当日巡检一次；
  日间启动错过时点 = 首个到点 tick 补跑。
- 启动序宽限：提供方地址未注入（serve-entry 在 listen 回调才注入端口，晚于
  挂载）= 调度面暂跳并具名 `lastSchedulerError`，下个 tick 重试——boot 瞬态
  不冒充「巡检失败」刷通知；**手动巡检无宽限**，读面失败=具名 patrol_error。
- 设置面：`GET/POST /api/juscite-butler/settings`（闭键：`dailyTime`/`enabled`/
  `deadlineWindowDays`/`evidenceStageExclude`/`lawWatch`；清单行 config 可作
  首启种子，已存设置优先）。

## 七源通知事实（#163，#135 的后端承接）

通知使用既有 `juscite.tasks.board.db` 的 `notifications` 表，与待办共用拥有者和句柄，
不另建通知库。业务 kind 闭集为 `todo/deadline/hearing/intake/lead/advance/mail`。
id 固定为 `<kind>:<sourceId>`；target 含稳定 sourceId 和 caseId，键排序后与 kind/title/detail/route
组成 SHA-256 签名。同签名且 active 时保留 read_at 与 updated_at，内容变化或重新激活才回到未读。
已读只写通知行，不改变待办完成、材料归档或邮件已读。

重汇使用同一 SQLite `BEGIN IMMEDIATE`：整批 upsert 与缺项 inactive 同事务提交，任何写失败整批回滚。
mail 不因某次重汇缺席而下线。来源不可用时也不把旧事实当成空源删除，刷新回执会明确可用性。
提交后可通过 service.subscribe/onChange 收到 `{type:'notifications.changed',reason,unread,counts}`；
它由已提交的同一 SQL 事实计算，不伪造 thread/turn，也不冒充应用级 SSE。客户层正常轮询承接 #135。

| API | 合同 |
|---|---|
| GET `/api/juscite-butler/notifications` | `{ok,items,total,page,pageSize,unread,counts}`；可叠加 kind/unread=1/page/pageSize；未读优先、updated_at 降序、id 升序；页码最小 1，页容量 10–100，默认 20；无 signature |
| POST `…/notifications/read` | `{ids:[...],all_active?:boolean}`；空选择 400，缺失 id 幂等成功；全部已读只作用于当前 active 未读行 |
| POST `…/notifications/refresh` | 由服务器只读汇入实际来源，不接收客户端编造的业务批；返回列表及 available/sourceStatus |
| POST `…/notifications/mail` | `{sourceId}`；必须从邮件拥有者的已登记来源核实身份，找不到 404、来源未就绪 503，不用客户端标题伪造邮件事实 |

窗口为全部逾期至今天+7 日，+8 日不收。todo/deadline 排除完成/取消，hearing 排除已开庭/改期/取消，
intake 排除归档，lead 排除转案/关闭，advance 必须明确为垫付、已支付、未回收，且有约定到期日。
没有日期不猜，提醒日期不构成自动法定期限。通知的 route 是应用内页面定位键，target 保留源实体标识。

来源分工：todo 读本包原 tasks 表；schedule-links 的 `/notification-sources` 读原 schedule_event，
当前仅有手工日程日期，结构化 hearing 尚未实现时 available.hearing=false；
intake/lead/mail 通过 cases 的唯一 `/notification-sources`，未实现时明确不可用；
advance 直接读 calc 的 `/notification-sources`，不复制费用事实。calc 的 PARTIAL/COMPLETE 与
缺 due_on/paid_on 数量单独保留在 sourceStatus.advance.partial，available=true 不冒充源完整。
所有回环仅无 userinfo 的本机 HTTP，拒绝重定向，并捕获当前 Request Cookie；transport bearer 不代替登录。
后台没有用户会话时可刷新自己拥有的待办；只有公共访问保护状态明确未开启才执行原远端定时巡检。

旧 G5 `butler_state.json` 的通知行会幂等迁入同一 SQL 事实存储，落盘成功后清除旧表中的副本；
该 JSON 继续持有 settings/runs/meta。law/evidence 等巡检建议保留为 advisory 投影，不伪装成第八业务类。
期限巡检按原事件 sourceId 与业务中心合并同一行，不按天制造重复业务事实。
显式 `GET …/notifications?limit=` 与 `butler_notifications` 工具保留旧巡检投影及 channels/ref 格式；
advisory 仍限最近 200 条，业务中心不会因这个容量上限丢弃 active 提醒。
应用内/桌面投递仍须由客户链确认；channels 标记不代表已经送达，当前实现不真实外发。

专项 `node probes/probe-163-notifications.mjs` 验证七键、原子失败、真实并发写、持久已读、G5 迁移、
巡检兼容、真实拥有者与合成受保护回环。客户界面、完整案件/费用源整合及成品验收须分别验证。

## 提醒弹层（#135）

`client/butler-client.js` 随包导出 `./client`，在既有客户端装配中注册两个 application scope 入口：
`application.toolbar` 的全局铃铛，以及 `sidebar.pages` 的 `butler-notifications`「提醒中心」，
归主动服务分类。二者打开同一组交互，复用一个 30 秒轮询周期；不会为当前会话伪造后台线程。
铃铛有实际未读数和 99+ 视觉上限；分类八项使用同一服务未读计数。分类与只看未读可叠加，
每页 20 项，分页边界禁用；切页/切分类时先显示读取态，不把旧页伪装为新页。
单条与全部已读只调用通知 read 面，源业务不变。已读项仍可查看，切换筛选不丢已读状态。

「查看」调用宿主 `onNavigateApplication(pageId,target):boolean`，target 仅 sourceId/caseId；
成功才关闭弹层，目的页负责按 navigationTarget 定位。宿主只接受已登记的 application 页面，
不存在的入口保留提醒并显示失败。目标业务仍待实现时，不把泛列表或空跳转算定位完成。
来源未就绪、需登录、垫付款日期不完整和刷新失败分别显示；刷新失败保留上次计数并标明失败，
不清成零。Esc、关闭按钮与键盘分类导航可用，窄屏弹层保持操作可达；字体和色调继承宿主既定令牌。

`node probes/probe-135-notifications-ui.mjs` 使用真实 P 客户端、SQLite 通知/待办和新建无生产资料的
headless 浏览器，校验交互与插槽/定位回调合同；只访问自身 127.0.0.1 夹具。
截图落 `.local/data-recovery/probe135-{wide,narrow}.png`。该浏览器夹具不冒充真实壳 IPC、
共享顶栏挂点、完整业务目的页或同候选成品验收；这些由主集成另验。

## 只读纪律（#99「只读零动作」）

- 业务面全 GET 零写：provider 读面 GET/HEAD-only；上游写路由零桥接。
- inject 无 `approval`（不过审批闸）；events 不订阅不发射。
- 巡检只写本包通知事实与 settings/runs/meta，不改变其读取的源业务；
  tasks.js 显式业务动作仍沿原任务表，二者不混同。

## 工具面（2，ctx.tools.register → EXACT-NAME → 审批门既有链）

| 工具 | 策略 | 说明 |
|---|---|---|
| `butler_patrol_now` | on-request | 手动「立即巡检」：三规则当场跑一遍，返回报告+本次新落通知。 |
| `butler_notifications` | auto | 通知面读出（新→旧，limit 1..500 缺省 50）。 |

## 形态

- 四件套：`index.js` + `package.json` + `cordis.patch.yml` + `README.md`；
  模块 id `juscite.bridge.juscite-butler`（patch 行 id `juscite-butler`）。
- 来源=**本仓新写**（#114 施工票；非上游拷贝，SHA 随 git 提交自证）——
  见 `plugins/dsh-engine/PROVENANCE.md` butler 节。
- 探针：`probes/probe-114-butler-patrol.mjs`（挂载/三通知全到/零写面/
  定时设置面/工具面出口五段）。

## 待办域承接面（tasks.js，2026-11-25 日程待办域搬迁）

runtime 过渡件 juscite.tasks.board（M10 律所待办，C3 首批+批6）随主-5 小木作
搬迁并入本包：`tasks.js` 新件 6 条 G2 exact 路由（响应 JSON 逐字段保持 runtime
版；错误面 `{code,message}`+HTTP status=RuntimeApiError 同语义）：

- `POST/GET /api/juscite-butler/tasks`：建待办（title 必填/due YYYY-MM-DD/
  caseId 关联校验）/ 列表（`?status=&limit=`；`?caseId=`=#108 caseList 语义：
  queued 先→due 空值殿后→due ASC→插入序）。
- `POST /api/juscite-butler/tasks/complete|update|due|delete`：单向推进
  （done 再裁决 409）/ #110 全量替换（caseId ''→null 清关联）/ #111 setDue /
  #112 remove（body/query 传 id）。
- `GET /api/juscite-butler/tasks/audit-events`：插件域审计账只读面。

存储零数据迁移：`node:sqlite` 直读直写 runtime 既有模块库
`<JUSCITE_DATA_DIR>/modules/juscite.tasks.board.db`（tasks 表 DDL+case_id/source
列幂等迁移与原 TasksBoardStore 逐字一致；定位链 config.tasksDbPath >
`JUSCITE_TASKS_BOARD_DB` > `JUSCITE_DATA_DIR`，全链无着落=挂载期具名抛错
fail-closed）。审计随迁：task.add/toggle/update/due/remove 五类 kind 原名落本库
`audit_events` 表（M19 链不再收 task.* 事件=具名记账，#124 同款；批5-02 W1
缺位 503 面为结构保证不可复现——sink=同库句柄挂载即在场）。

关联案件校验与 AGENTS.md 同步：查找通道=提供方标准接口
`GET <PROVIDER_BASE>/cases?id=`（#94 第六节裁定，不直开他包库文件）——200=在案
（标题同面取回）/404=缺案（400「关联案件不存在」原文）/其余=查找不可用
（503 具名拒写）。AGENTS.md 同步（syncCaseWorkspaceTodos EXACT 移植）：
目录=`<JUSCITE_DATA_DIR>/modules/juscite.cases.registry/cases/<id>`（runtime
装配段同式推导），只写「## 待办」节不越界；同步失败不阻断主操作（fail-silent
照原版）。

**巡检零写纪律不因 tasks 承接面改变**：巡检核（runPatrol）对业务面仍全 GET
零写；tasks 写面属用户/工具显式调用的 M10 功能点本体，与巡检纪律各自成立。
既有巡检四路由与两工具零触碰=器官禁令。
