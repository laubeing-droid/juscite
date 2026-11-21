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
