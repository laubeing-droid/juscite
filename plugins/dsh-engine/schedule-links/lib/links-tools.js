/** Model tool definitions for @juscite/dsh-schedule-links. */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { str } from './shared.js'

const LINK_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: 'Stable link id, prefixed `link-`.' },
    case_id: { type: 'string', required: true, description: '案件 id.' },
    schedule_id: { type: 'string', required: true, description: '原生自动化任务 id.' },
    title: { type: 'string', required: true, description: '任务标题（关联时快照）.' },
    summary: { type: 'string', required: true, description: '任务摘要（prompt 截断）; manual 关联时为空.' },
    status: { type: 'string', required: true, description: '关联时任务状态 active/paused/ended; 手工关联为 manual.' },
    created_at: { type: 'string', required: true, description: 'ISO timestamp.' },
  },
}
const SCHEDULE_TASK_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: '原生自动化任务 id.' },
    title: { type: 'string', required: true, description: '任务标题.' },
    summary: { type: 'string', required: true, description: '任务摘要（prompt 截断）.' },
    status: { type: 'string', required: true, description: '任务状态 active/paused/ended.' },
  },
}
const REMINDER_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: '提醒 id，`reminder-` 前缀.' },
    case_id: { type: 'string', required: true, description: '案件 id.' },
    title: { type: 'string', required: true, description: '提醒标题.' },
    due_at: { type: 'string', required: true, description: '到期时间（YYYY-MM-DD HH:mm 推荐）; 可空.' },
    remind_minutes: { type: 'integer', required: true, description: '提前多少分钟提醒; 0 = 未设置.' },
    note: { type: 'string', required: true, description: '备注.' },
    done: { type: 'boolean', required: true, description: '是否已完成.' },
    legacy_id: { type: 'string', required: true, description: '旧库 schedule_event id; 新建为空.' },
    created_at: { type: 'string', required: true, description: 'ISO 时间戳.' },
    meta: {
      type: 'object', required: true, additionalProperties: false, description: '办案日程六类元数据（P07-W52）.',
      properties: {
        kind: { type: 'string', required: true, description: '六类之一：motion/evidence/deadline/external/meeting/other.' },
        due_type: { type: 'string', required: true, description: 'due_at/waiting_on/waiting_since 三值之一.' },
        source_ref: { type: 'string', required: true, description: '真实文书/版本/段落或会话依据; 确认生效必填.' },
        waiting_on: { type: 'string', required: true, description: '等谁（external 等待类）.' },
        waiting_since: { type: 'string', required: true, description: '从哪天起等（external 等待类）.' },
        state: { type: 'string', required: true, description: 'proposed=候选待确认 / confirmed=已生效.' },
      },
    },
    revision: { type: 'integer', required: true, description: '乐观锁版本号；每次成功写恰 +1.' },
    origin_key: { type: 'string', required: true, description: '同源幂等锚（材料 docId+类型+锚点哈希）; 无锚为空.' },
    meta_error: { type: 'string', required: false, description: 'case_meta_json 解析失败时的具名说明; 正常为空.' },
  },
}
const SCHEDULED_JOB_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: '任务 id，`job_` 前缀.' },
    title: { type: 'string', required: true, description: '任务标题.' },
    enabled: { type: 'boolean', required: true, description: '是否启用.' },
    next_run_at: { type: 'string', required: true, description: '下次运行时间（ISO）；manual/at 消费后为空.' },
    last_status: { type: 'string', required: true, description: '最近一轮状态.' },
    last_message: { type: 'string', required: true, description: '最近一轮摘要或错误.' },
    revision: { type: 'integer', required: true, description: '乐观锁版本号.' },
    schedule: { type: 'object', required: true, description: 'manual/at/interval/daily/cron 节奏对象.' },
  },
}
const SCHEDULED_RUN_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: '运行记录 id，`run_` 前缀.' },
    job_id: { type: 'string', required: true, description: '所属任务 id.' },
    status: { type: 'string', required: true, description: 'queued/running/cancelling/completed/failed/cancelled.' },
    thread_id: { type: 'string', required: true, description: '真实会话 id; 未投递为空.' },
    turn_id: { type: 'string', required: true, description: '真实回合 id; 未投递为空.' },
    result_summary: { type: 'string', required: true, description: '真实结果摘要（最后一条助手文本截断）.' },
    error_message: { type: 'string', required: true, description: '真实错误信息.' },
    started_at: { type: 'string', required: true, description: '开始时间.' },
    finished_at: { type: 'string', required: true, description: '结束时间; 在途为空.' },
  },
}

const toSnakeJob = (job) => ({ id: job.id, title: job.title, enabled: job.enabled, next_run_at: job.nextRunAt ?? '', last_status: job.lastStatus, last_message: job.lastMessage ?? '', revision: job.revision, schedule: job.schedule })
const toSnakeRun = (run) => ({ id: run.id, job_id: run.jobId, status: run.status, thread_id: run.threadId ?? '', turn_id: run.turnId ?? '', result_summary: run.resultSummary ?? '', error_message: run.errorMessage ?? '', started_at: run.startedAt, finished_at: run.finishedAt ?? '' })

function registerReminderTools(ctx, links) {
  ctx.tools.register(defineTool({
    name: 'reminder_create',
    description: '给某个案件建一条办案日程记录（六类：motion/evidence/deadline/external/meeting/other）。due_type 三选一：due_at/waiting_on/waiting_since；来源提取候选传 state="proposed" 并带 source_ref。',
    parameters: { case_id: { type: 'string', required: true }, title: { type: 'string', required: true }, due_at: { type: 'string' }, remind_minutes: { type: 'integer' }, note: { type: 'string' }, kind: { type: 'string' }, due_type: { type: 'string' }, source_ref: { type: 'string' }, waiting_on: { type: 'string' }, waiting_since: { type: 'string' }, state: { type: 'string' }, origin_key: { type: 'string' } },
    output: { schema: { type: 'object', additionalProperties: false, properties: { reminder: REMINDER_SCHEMA } }, render: (_a, v) => [{ type: 'text', text: `已建提醒：${v.reminder.title}${v.reminder.due_at === '' ? '（未设到期时间）' : ` · ${v.reminder.due_at}`}（id=${v.reminder.id}）` }] },
    execute(args) { const caseId = str(args?.case_id); if (!caseId) throw new Error('缺少案件 id'); return Promise.resolve({ reminder: links.createReminder({ ...args, caseId }) }) },
    presentCall: () => ({ card: 'generic', title: '新建提醒', kind: 'other' }),
  }))
  ctx.tools.register(defineTool({
    name: 'reminder_list',
    description: '列出案件提醒（默认只看未完成，按到期时间从近到远）。不传 case_id 时列出全部案件提醒。',
    parameters: { case_id: { type: 'string' }, include_done: { type: 'boolean' }, limit: { type: 'integer' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { count: { type: 'integer', required: true }, reminders: { type: 'array', required: true, items: REMINDER_SCHEMA } } },
      render: (_a, v) => [{ type: 'text', text: v.count === 0 ? '没有待办提醒。' : v.reminders.map((r) => `- ${r.title}${r.due_at ? ` · ${r.due_at}` : ''}${r.done ? ' · 已完成' : ''}${r.note ? ` · ${r.note}` : ''}（id=${r.id}）`).join('\n') }],
    },
    execute(args) { const reminders = links.listReminders({ caseId: args?.case_id, includeDone: args?.include_done === true, limit: args?.limit }); return Promise.resolve({ count: reminders.length, reminders }) },
    presentCall: () => ({ card: 'generic', title: '案件提醒', kind: 'read' }),
  }))
  ctx.tools.register(defineTool({
    name: 'reminder_done',
    description: '把一条案件提醒标记为已完成（幂等）。reminder_id 来自 reminder_list。',
    parameters: { reminder_id: { type: 'string', required: true } },
    output: { schema: { type: 'object', additionalProperties: false, properties: { reminder: REMINDER_SCHEMA } }, render: (_a, v) => [{ type: 'text', text: `已标记完成：${v.reminder.title}（id=${v.reminder.id}）` }] },
    execute(args) { const id = str(args?.reminder_id); if (!id) throw new Error('缺少提醒 id'); return Promise.resolve({ reminder: links.completeReminder(id) }) },
    presentCall: () => ({ card: 'generic', title: '完成提醒', kind: 'other' }),
  }))
}

function registerLinkAndReminderTools(ctx, links) {
  ctx.tools.register(defineTool({
    name: 'case_schedule_list',
    description: '列出某个 Juscite 案件已关联的原生自动化任务（定时指令，不是日历事件），并附带当前可关联的原生任务列表。用户问「这个案子关联了哪些提醒/自动化任务」时使用；把可关联任务的 id 传给 schedule_link 建立关联。',
    parameters: { case_id: { type: 'string', required: true, description: '案件 id.' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { case_id: { type: 'string', required: true }, links: { type: 'array', required: true, items: LINK_SCHEMA }, count: { type: 'integer', required: true }, tasks: { type: 'array', required: true, items: SCHEDULE_TASK_SCHEMA }, task_error: { type: 'string', required: true } } },
      render: (_args, value) => {
        const lines = [`案件 ${value.case_id} 已关联 ${value.count} 个自动化任务：`, ...(value.links.length ? value.links.map((l) => `- ${l.title} · ${l.status}${l.summary ? ` · ${l.summary}` : ''} · id=${l.id}（task=${l.schedule_id}）`) : ['- （暂无）']), `可关联的原生任务 ${value.tasks.length} 个：`]
        if (value.task_error !== '') lines.push(`- 原生任务列表不可用：${value.task_error}`)
        else if (!value.tasks.length) lines.push('- （暂无）')
        else { lines.push(...value.tasks.slice(0, 20).map((t) => `- ${t.title} · ${t.status} · task=${t.id}`)); if (value.tasks.length > 20) lines.push(`…（共 ${value.tasks.length} 个，已省略其余）`) }
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    async execute(args) {
      const caseId = str(args?.case_id)
      if (caseId === '') throw new Error('缺少案件 id')
      const linked = links.listLinks(caseId), taskResult = await links.listScheduleTasks({ limit: 100 })
      return { case_id: caseId, links: linked, count: linked.length, tasks: taskResult.tasks, task_error: taskResult.error }
    },
    presentCall: () => ({ card: 'generic', title: '案件日程关联', kind: 'read' }),
  }))
  ctx.tools.register(defineTool({
    name: 'schedule_link',
    description: '把一个原生自动化任务（定时提醒/指令，不是日历事件）关联到 Juscite 案件。schedule_id 来自 case_schedule_list 的可关联任务；若任务不存在（例如已被删除或无法读取日程服务），必须提供 title 做手工关联。同一任务重复关联是幂等的。',
    parameters: { case_id: { type: 'string', required: true }, schedule_id: { type: 'string', required: true }, title: { type: 'string' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { link: LINK_SCHEMA, created: { type: 'boolean', required: true } } },
      render: (_args, v) => [{ type: 'text', text: v.created ? `已关联：${v.link.title}（task=${v.link.schedule_id}，状态 ${v.link.status}，id=${v.link.id}）` : `该案件已关联此任务，未重复创建：${v.link.title}（id=${v.link.id}）` }],
    },
    async execute(args) {
      const caseId = str(args?.case_id), scheduleId = str(args?.schedule_id)
      if (caseId === '') throw new Error('缺少案件 id')
      if (scheduleId === '') throw new Error('缺少自动化任务 id')
      return links.link(caseId, scheduleId, args?.title)
    },
    presentCall: () => ({ card: 'generic', title: '关联日程任务', kind: 'other' }),
  }))
  ctx.tools.register(defineTool({
    name: 'schedule_unlink',
    description: '解除某个案件与原生自动化任务（定时指令）的关联（不删除原生任务本身）。link_id 来自 case_schedule_list 的已关联列表；解除后原生日程任务仍保留。',
    parameters: { link_id: { type: 'string', required: true } },
    output: { schema: { type: 'object', additionalProperties: false, properties: { ok: { type: 'boolean', required: true }, id: { type: 'string', required: true } } }, render: (_a, v) => [{ type: 'text', text: v.ok ? `已解除关联：${v.id}` : `关联不存在：${v.id}` }] },
    execute(args) { const id = str(args?.link_id); if (!id) throw new Error('缺少关联 id'); return Promise.resolve(links.unlink(id)) },
    presentCall: () => ({ card: 'generic', title: '解除日程关联', kind: 'other' }),
  }))
  registerReminderTools(ctx, links)
}

function registerScheduledJobTools(ctx, scheduler) {
  const jobArgs = (args) => ({ title: args?.title, prompt: args?.prompt, workspaceRoot: args?.workspace_root ?? args?.workspaceRoot, modelId: args?.model_id ?? args?.modelId, mode: args?.mode, schedule: args?.schedule, enabled: args?.enabled })
  ctx.tools.register(defineTool({
    name: 'scheduled_job_list',
    description: '列出用户级定时 LLM 任务（manual/at/interval/daily/cron 五种节奏，可显示下次运行时间与最近状态）。',
    parameters: { limit: { type: 'integer' }, active: { type: 'boolean' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { count: { type: 'integer', required: true }, total: { type: 'integer', required: true }, jobs: { type: 'array', required: true, items: SCHEDULED_JOB_SCHEMA }, runtime_status: { type: 'string', required: true } } },
      render: (_a, v) => [{ type: 'text', text: [`${v.count}/${v.total} 个定时任务 · 会话 ${v.runtime_status}`, ...(v.count ? v.jobs.map((j) => `- ${j.title} · ${j.enabled ? '启用' : '已暂停'} · ${j.schedule?.kind ?? '?'}${j.next_run_at ? ` · 下次 ${j.next_run_at}` : ''} · ${j.last_status}${j.last_message ? `：${j.last_message}` : ''}（id=${j.id}）`) : ['- （暂无定时任务）'])].join('\n') }],
    },
    execute(args) { const p = scheduler.list({ limit: args?.limit, active: args?.active === true ? true : undefined }); return Promise.resolve({ count: p.items.length, total: p.total, jobs: p.items.map(toSnakeJob), runtime_status: p.runtimeStatus }) },
    presentCall: () => ({ card: 'generic', title: '定时任务列表', kind: 'read' }),
  }))
  ctx.tools.register(defineTool({
    name: 'scheduled_job_create', policy: 'on-request',
    description: '创建一个用户级定时 LLM 任务：到点后用当前登录会话投递真实模型回合并保留真实结果。',
    parameters: { title: { type: 'string', required: true }, prompt: { type: 'string', required: true }, workspace_root: { type: 'string', required: true }, model_id: { type: 'string', required: true }, mode: { type: 'string' }, schedule: { type: 'object', required: true, additionalProperties: true }, enabled: { type: 'boolean' } },
    output: { schema: { type: 'object', additionalProperties: false, properties: { job: SCHEDULED_JOB_SCHEMA } }, render: (_a, v) => [{ type: 'text', text: `已建定时任务：${v.job.title} · ${v.job.schedule?.kind ?? '?'} · ${v.job.enabled ? '启用' : '已暂停'}（id=${v.job.id}）` }] },
    execute: (args) => Promise.resolve(scheduler.create(jobArgs(args))),
    presentCall: () => ({ card: 'generic', title: '新建定时任务', kind: 'other' }),
  }))
  ctx.tools.register(defineTool({
    name: 'scheduled_job_update', policy: 'on-request',
    description: '修改一个定时任务（须带 expectedRevision 乐观锁；被另一窗口改过会得到 409）。',
    parameters: { id: { type: 'string', required: true }, expected_revision: { type: 'integer', required: true }, title: { type: 'string' }, prompt: { type: 'string' }, workspace_root: { type: 'string' }, model_id: { type: 'string' }, mode: { type: 'string' }, schedule: { type: 'object', additionalProperties: true }, enabled: { type: 'boolean' } },
    output: { schema: { type: 'object', additionalProperties: false, properties: { job: SCHEDULED_JOB_SCHEMA } }, render: (_a, v) => [{ type: 'text', text: `已更新定时任务：${v.job.title} · 版本 ${v.job.revision}（id=${v.job.id}）` }] },
    execute: (args) => Promise.resolve(scheduler.update({ id: args?.id, expectedRevision: args?.expected_revision ?? args?.expectedRevision, ...jobArgs(args) })),
    presentCall: () => ({ card: 'generic', title: '修改定时任务', kind: 'other' }),
  }))
  ctx.tools.register(defineTool({
    name: 'scheduled_job_run', policy: 'on-request',
    description: '立即手动运行一个定时任务（须带 expectedRevision 与 clientRunId 幂等键）。',
    parameters: { id: { type: 'string', required: true }, expected_revision: { type: 'integer', required: true }, client_run_id: { type: 'string', required: true } },
    output: { schema: { type: 'object', additionalProperties: false, properties: { run: SCHEDULED_RUN_SCHEMA } }, render: (_a, v) => [{ type: 'text', text: `已发起运行：${v.run.status}（run=${v.run.id}${v.run.thread_id ? ` · thread=${v.run.thread_id}` : ''}）` }] },
    execute: (args) => Promise.resolve(scheduler.run({ id: args?.id, expectedRevision: args?.expected_revision ?? args?.expectedRevision, clientRunId: args?.client_run_id ?? args?.clientRunId })),
    presentCall: () => ({ card: 'generic', title: '立即运行定时任务', kind: 'other' }),
  }))
  ctx.tools.register(defineTool({
    name: 'scheduled_job_cancel', policy: 'on-request',
    description: '取消一条在途运行（run_id 来自任务详情的运行记录；已完成的记录不能取消）。',
    parameters: { run_id: { type: 'string', required: true } },
    output: { schema: { type: 'object', additionalProperties: false, properties: { run: SCHEDULED_RUN_SCHEMA } }, render: (_a, v) => [{ type: 'text', text: `运行 ${v.run.id} 当前状态：${v.run.status}` }] },
    execute: (args) => Promise.resolve(scheduler.cancelRun({ runId: args?.run_id ?? args?.runId })),
    presentCall: () => ({ card: 'generic', title: '取消定时任务运行', kind: 'other' }),
  }))
}

function registerAutomationTools(ctx, scheduler) {
  const NOTICE = '法律上报/签字/外发不因自动化自动获授权；未明确建立的计划不会由文书分析自动生成。'
  const rev = (a) => a?.expected_revision ?? a?.expectedRevision
  const autoTools = [
    ['automation_list', 'auto', '列出用户级定时任务。' + NOTICE, { active: { type: 'boolean' }, limit: { type: 'integer' } }, (a) => ({ items: scheduler.list({ active: a?.active, limit: a?.limit }).items.map(toSnakeJob) })],
    ['automation_get', 'auto', '按 ID 读取定时任务与运行记录。' + NOTICE, { id: { type: 'string', required: true } }, (a) => { const r = scheduler.get({ id: a?.id }); return { job: toSnakeJob(r.job), runs: r.runs.map(toSnakeRun) } }],
    ['automation_upsert', 'on-request', '创建或按 expected_revision 更新定时任务（仅在用户明确要求时调用）。' + NOTICE, { id: { type: 'string' }, expected_revision: { type: 'integer' }, title: { type: 'string' }, prompt: { type: 'string' }, workspace_root: { type: 'string' }, model_id: { type: 'string' }, mode: { type: 'string' }, schedule: { type: 'object', additionalProperties: true }, enabled: { type: 'boolean' } }, (a) => {
      const base = { title: a?.title, prompt: a?.prompt, workspaceRoot: a?.workspace_root ?? a?.workspaceRoot, modelId: a?.model_id ?? a?.modelId, mode: a?.mode, schedule: a?.schedule, enabled: a?.enabled }
      return { job: toSnakeJob((a?.id ? scheduler.update({ id: a.id, expectedRevision: rev(a), ...base }) : scheduler.create(base)).job) }
    }],
    ['automation_pause', 'on-request', '暂停定时任务（不取消正在运行的回合）。' + NOTICE, { id: { type: 'string', required: true }, expected_revision: { type: 'integer', required: true } }, (a) => ({ job: toSnakeJob(scheduler.pause({ id: a?.id, expectedRevision: rev(a) }).job) })],
    ['automation_resume', 'on-request', '恢复已暂停的定时任务。' + NOTICE, { id: { type: 'string', required: true }, expected_revision: { type: 'integer', required: true } }, (a) => ({ job: toSnakeJob(scheduler.update({ id: a?.id, expectedRevision: rev(a), enabled: true }).job) })],
    ['automation_delete', 'on-request', '软删除定时任务（与取消当前在途运行分开）。' + NOTICE, { id: { type: 'string', required: true }, expected_revision: { type: 'integer', required: true } }, (a) => ({ job: toSnakeJob(scheduler.delete({ id: a?.id, expectedRevision: rev(a) }).job) })],
    ['automation_run_now', 'on-request', '立即手动运行定时任务（幂等 client_run_id）。' + NOTICE, { id: { type: 'string', required: true }, expected_revision: { type: 'integer', required: true }, client_run_id: { type: 'string', required: true } }, async (a) => ({ run: toSnakeRun((await scheduler.run({ id: a?.id, expectedRevision: rev(a), clientRunId: a?.client_run_id ?? a?.clientRunId })).run) })],
  ]
  for (const [toolName, policy, description, parameters, fn] of autoTools) {
    ctx.tools.register(defineTool({ name: toolName, description, parameters, policy, execute: (args) => Promise.resolve(fn(args)), presentCall: () => ({ card: 'generic', title: toolName, kind: policy === 'auto' ? 'read' : 'other' }) }))
  }
}

export function registerScheduleLinksTools(ctx, { links, scheduler }) {
  registerLinkAndReminderTools(ctx, links)
  registerScheduledJobTools(ctx, scheduler)
  registerAutomationTools(ctx, scheduler)
}
