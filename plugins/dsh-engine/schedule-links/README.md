# Juscite schedule-links（阶段 E2 Host）

Juscite × DSH 的「案件 ↔ 自动化任务」关联插件。DSH 的 `schedule` 是**定时指令 /
自动化任务**（不是日历事件），本插件只补充案件业务关联，不重画原生日程页面。

## 引擎 service 形状（已核实 `packages/schedule/schedule/src`）

- 注入名：`schedule`（`Context.schedule: ScheduleService`，本包 `inject` 含 `'schedule'`）。
- `await ctx.schedule.list(request)`：
  - `request`: `{ active?: boolean, limit?: number(1–500), offset?: number }`
  - 返回：`{ items: ScheduleCatalogEntry[], shown, total, limit, offset }`
- `ScheduleCatalogEntry` 关键字段：`id`、`title`、`prompt`（投递指令）、`scheduledAt`、
  `status: 'active' | 'paused' | 'ended'`，另有 `target` / `involvedSessionIds` 等。
- 本插件把任务映射为 `{ id, title, summary, status }`，其中 `summary` 由 `prompt`
  去空白、截断 200 字得到。

## 数据

`POST /api/juscite-schedule-links/deadline` 承接调用方完整规则的期间运算：
`{rule:{name,cat,unit:"day"|"work_day",n,from:"next"|"same",skip,law,desc},start,holidays:[],makeup:[]}`。
`from` 指计数是否包含当日，`work_day` 按提供的休假/补班日计数；`skip` 默认 true，表示届满日非工作日时顺延。
补班日按工作日处理。返回 `{ok,result:{due,trace,lawRef,shifted,ruleName,engine,basis}}`，连环顺延合并为一条 trace。
规则、日期、枚举或日历成员不合法会具名拒算。每步保留来源，具体法律适用与起算事实由调用方确认，
`basis.legalApplicabilityVerified` 保持 false。通则出处为[民诉法第85条](https://fgw.sh.gov.cn/cmsres/17/174d01343ec64661906c55c08be28728/f02d970d965e35aa2e6788546f5b1373.pdf#page=18)。
原 `GET .../deadline?start=&days=` 及 runtime 既有受控预设、拒算状态保持原合同。

验收：仓根运行 `node probes/probe-160-generic-period.mjs`；可用 `JUSCITE_PERIOD_CORPUS` 指定现有本地法源文本作条文定位。

- 存储：`node:sqlite`（Node 内置，无原生模块），WAL，可写单文件
  `$DSH_HOME/data/juscite-schedule/links.db`（profile config `dbPath` 或
  `JUSCITE_SCHEDULE_LINKS_DB` 覆盖）。
- 表：`case_schedule_links(id PK, case_id, schedule_id, title, summary, status,
  created_at, UNIQUE(case_id, schedule_id))`；`case_id` / `schedule_id` 索引。
- 表：`case_reminders(id PK, case_id, title, due_at, remind_minutes, note, done,
  legacy_id, created_at)`；`(case_id, done)` 与 `due_at` 索引。提醒是**案件侧登记**，
  真正的定时投递仍由 DSH 原生自动化任务负责（见文首 service 形状）。

## 服务层（`createScheduleLinksService(db, resolveSchedule)`）

- `listScheduleTasks({ active?, limit? })`：调 `ctx.schedule.list` 映射为
  `{ tasks: [{id,title,summary,status}], total, active, error }`；**schedule service
  不可用或读取失败时返回 `tasks: []` + 中文 `error`，不抛、不崩**；`active` 接受
  1/0/true/false/空。
- `listLinks(caseId?)`：某案件的关联（按 created_at 升序）；不传则返回全部链接。
- `link(caseId, scheduleId, title?)`：先去 `ctx.schedule.list({limit:500})` 按 id 找任务——
  找到则回填 title（显式 title 优先）/ summary（prompt 截断）/ status；找不到（或 schedule
  不可用）视为**手工关联**，必须带 `title` 否则 400，手工行 `status='manual'`、`summary=''`。
  同一 `case_id+schedule_id` 已存在时幂等返回 `{ link, created: false }`。
- `unlink(id)` / `stats()`（`{ links, cases, reminders, reminders_open }`）。
- 提醒：`listReminders({ caseId?, includeDone?, limit? })`（默认只看未完成，按到期升序）/
  `createReminder({ caseId, title, dueAt?, remindMinutes?, note? })` /
  `completeReminder(id)`（幂等）/ `deleteReminder(id)` /
  `upcomingReminders({ withinHours=72, caseId? })`（含已逾期，按到期升序）。

## 模型工具（`ctx.tools.register(defineTool(...))`，`inject = ['tools','connection','schedule']`）

- `case_schedule_list(case_id)` — 该案件已关联任务 + 当前原生任务（可关联项）；
- `schedule_link(case_id, schedule_id, title?)` — 关联（任务不存在时 title 必填，手工关联）；
- `schedule_unlink(link_id)` — 解除关联；
- `reminder_create(case_id, title, due_at?, remind_minutes?, note?)` — 案件提醒；
- `reminder_list(case_id?, include_done?, limit?)` — 提醒列表；
- `reminder_done(reminder_id)` — 标记完成。

## HTTP API（`ctx.connection.fetch.register`，Connection 统一鉴权）

```
GET  /api/juscite-schedule-links/state?caseId=…   → { ok, caseId, links, stats }
GET  /api/juscite-schedule-links/tasks?active=1   → { ok, tasks:[{id,title,summary,status}], total, active, error }
POST /api/juscite-schedule-links/link             { caseId, scheduleId, title? } → { ok, link, created }
POST /api/juscite-schedule-links/unlink           { id } → { ok, id }
GET  /api/juscite-schedule-links/reminders?caseId=&includeDone=&limit=
GET  /api/juscite-schedule-links/reminders/upcoming?withinHours=&caseId=
POST /api/juscite-schedule-links/reminders/create   { case_id, title, due_at?, remind_minutes?, note? }
POST /api/juscite-schedule-links/reminders/done     { id }
POST /api/juscite-schedule-links/reminders/delete   { id }
```

错误统一 `{ ok:false, error:'中文' }`：参数缺失/手工关联缺 title 400，链接不存在 404；
`/tasks` 在 schedule 不可用时仍 200、`tasks:[]` + `error` 说明。

## 日程域承接面（board.js，2026-11-25 日程待办域搬迁）

runtime 过渡件 juscite.schedule.board（M09 日程）随主-5 小木作搬迁并入本包：
`board.js` 新件 5 条 G2 exact 路由（响应 JSON 逐字段保持 runtime 版）：

- `POST/GET /api/juscite-schedule-links/events`：建日程（title/start 必填、
  负段拒绝=借 money.py 半开段口径具名）/ 按 start 升序列表 `{events,count}`。
- `POST /api/juscite-schedule-links/events/update`：改期/改题（body 传 id；
  G2 闭集无路径参数=动词路由，#124 批1b 形状）。
- `POST /api/juscite-schedule-links/events/delete` / `.../events/remind`：
  删日程 / 到期判定+派发记账（body/query 传 id）。
- `GET /api/juscite-schedule-links/deadline?start&days`：期间算术（generic
  calendar arithmetic；`basis` 具名「新写（U-16…」判定依据原样随迁，
  `legalApplicabilityVerified:false` 不冒充法律结论）。

存储零数据迁移：`node:sqlite` 直读直写 runtime 既有模块库
`<JUSCITE_DATA_DIR>/modules/juscite.schedule.board.db`（schedule_event 主档 +
reminder_dispatch 提醒去重账，DDL 与原 ScheduleStore 逐字一致；定位链
config.boardDbPath > `JUSCITE_SCHEDULE_BOARD_DB` > `JUSCITE_DATA_DIR`，全链
无着落=挂载期具名抛错 fail-closed 不开第二份数据面）。提醒窗口状态机
`[start-lead, start+window]`、windowKey 锚 start（改期=新窗口可再提醒）、去重账
持久化、`Config.reminder` 定时器（缺省 `off` fail-closed；`interval` 插件内
setInterval+记账，unref 不阻退出）原样随迁。错误面=`{code,message}`+HTTP
status（RuntimeApiError 同语义）；既有 links/reminders 面（本件）零触碰=器官禁令。
