# 期限、庭期与案件日程

`@juscite/dsh-schedule-links` 保存案件日程、人工核对的庭期和期限记录，并把外部日历、案件待办与本机月历联系起来。

同一个日期可能来自法院通知、律师工作安排或外部订阅。它们不能互相替代。本包保留来源和确认状态：外部日程导入不会自动变成已确认庭期，工作清单日期也不会自动变成法定期限。

## 从正常界面开始

在 Juscite 应用菜单打开 **开庭日历** 或 **期限管理**：

1. 依真实通知登记庭期，填写日期、北京时间、类型与可选关联案件，再人工核对状态。
2. 在月历选择某日查看当日事项和近期安排；待办与期限来自各自记录的只读投影。
3. 在期限管理选择已有规则或人工登记到期日，核对起算事实、日历来源及计算过程后保存。
4. 需要外部日历时，使用 ICS 文件、ICS 只读订阅或 CalDAV 接入。同步冲突保留双方信息，先核对再处理。

通用操作和访问保护见[用户指南](../../../docs/user-guide.md)。页面实现见 [schedule-client.js](client/schedule-client.js)。

## 能力与使用边界

- **期限记录**：支持计算预览、人工日期、状态变更和历史。缺少受支持的年度休班资料、规则或必要事实时，保留具名拒算，不外推未知年度。
- **庭期记录**：保存关联案件、法院、人员、时间及状态历史。改期、取消和已举行等状态由人工操作，不能从标题猜测法律性质。
- **外部日历**：保留外部 UID 和来源。重复导入及远端修改按已有来源核对；不把导入当作法院通知已经确认。
- **同步**：CalDAV 使用已有版本与同步基线处理变更；双方同时修改、版本缺失等情况不会强制覆盖。
- **传统历书信息**：农历、宜忌及相关展示来自独立历书数据，不是法定节假日来源，也不是法律判断或行动建议。

一般期间算术接受调用方明确提供的规则与休班表。`basis.legalApplicabilityVerified` 保持 `false`：算术过程可复核，具体适用规则和起算事实仍由使用者确认。

## 开发集成

同源 API 前缀为 `/api/juscite-schedule-links`，通过宿主既有插件 API 桥访问。

| 接口 | 用途 |
|---|---|
| `GET /calendar`、`GET /dashboard` | 月历聚合与当前事项摘要 |
| `GET /hearings`、`/hearings/item` | 庭期列表与详情 |
| `POST /hearings/save`、`/hearings/state` | 登记、编辑及改变庭期状态 |
| `GET /deadlines`、`/deadlines/item` | 期限列表与详情 |
| `POST /deadlines/preview`、`/deadlines/save`、`/deadlines/state` | 预览、人工确认保存与状态变更 |
| `GET/POST /events`、`POST /events/update`、`/events/delete`、`/events/remind` | 既有一般日程及提醒判定 |
| `GET/POST /deadline` | 既有简单日期算术与完整规则的期间运算 |
| `POST /ics/import`、`GET /ics/export` | ICS 文件导入与导出 |
| `GET /calendars/status`、`POST /calendars/*` | 已声明的日历连接、选择、同步及移除动作 |

字段、修订号、分页、时区及支持的日历规则以 [board.js](board.js)、[period.js](period.js) 和 [calendar.js](calendar.js) 为准。`/calendars/*` 是动作组的简写，不代表接受任意路径。

完整规则运算的输入形状为：

```json
{
  "rule": { "name": "已核规则", "cat": "自定义", "unit": "day", "n": 7, "from": "next", "skip": true, "law": "调用方已核依据", "desc": "适用事实说明" },
  "start": "2030-01-02",
  "holidays": [],
  "makeup": []
}
```

`unit` 为 `day` 或 `work_day`，`from` 为 `next` 或 `same`；`skip` 控制届满非工作日顺延。返回到期日、过程、依据和顺延信息。示例仅说明结构，不表示该规则适用于任何真实事项。

## 自动化关联与配置

本包还保留案件与宿主自动化任务的关联，以及案件侧提醒登记。模型工具为 `case_schedule_list`、`schedule_link`、`schedule_unlink`、`reminder_create`、`reminder_list`、`reminder_done`；接口为 `/state`、`/tasks`、`/link`、`/unlink` 及 `/reminders` 动作组。它们不等同于庭期，也不表示已经创建一个可运行的外部调度服务。

| 配置 | 数据或行为 |
|---|---|
| `dbPath` / `JUSCITE_SCHEDULE_LINKS_DB` | 关联与提醒库；默认在 `DSH_HOME` 下本包的 `links.db` |
| `boardDbPath` / `JUSCITE_SCHEDULE_BOARD_DB` | 期限、庭期和日程库；正常宿主沿用 `JUSCITE_DATA_DIR/modules/juscite.schedule.board.db` |
| `reminder.mode` | 一般日程的定时提醒检查；默认关闭，显式 `interval` 才启用 |
| `reminder.intervalSeconds`、`leadMinutes`、`windowSeconds` | 定时检查频率及提醒窗口 |

外部连接中的地址、用户名和密码由现有本机凭据接口保存，不应写入日程数据库或日志。联网同步经过已有外发控制；隐私保护开启时，被禁止的远程同步应明确失败，本机读取与日历运算仍可使用。

## 维护与验证

- [index.js](index.js)：关联、提醒工具及存储入口。
- [board.js](board.js)：日程、期限和庭期的状态与来源。
- [calendar.js](calendar.js)：月历、ICS 和 CalDAV。
- [period.js](period.js)及[期间探针](../../../probes/probe-160-generic-period.mjs)：调用方规则的算术行为。

官方休班公告、历书展示、用户登记事实和程序计算分别保留来源，不能合并成“已认证法律期限”。
