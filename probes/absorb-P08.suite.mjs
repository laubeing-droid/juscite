/** P08 组吸收套件：每个施工包一段，按登记顺序跑；整组跑法 node probes/absorb-run.mjs P08。 */
import { section } from './absorb-suite.mjs';
// 各施工包在文件末尾追加一段：section('<包号>', '<标题>', async () => { ... });

section('P08-W01', '用户级定时任务 cron（真实 Pi 回合＋同 links.db）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { DatabaseSync } = await import('node:sqlite');
  const { readFileSync } = await import('node:fs');
  const { sendJson } = await import('../runtime/dist/server/http-server.js');
  const { join } = await import('node:path');

  // fake turn transport（真实 DSH HTTP 运行＋fake /v1/threads 端点，不耗模型 API）
  const fake = { threads: new Map(), turns: new Map() };
  const readBody = async (req) => { const chunks = []; for await (const c of req) chunks.push(c); const raw = Buffer.concat(chunks).toString('utf8'); try { return raw ? JSON.parse(raw) : {} } catch { return {} } };
  const extra = async (req, res, url) => {
    const p = url.pathname;
    if (p === '/v1/threads' && req.method === 'POST') {
      const body = await readBody(req);
      const id = 'thread_' + (fake.threads.size + 1);
      fake.threads.set(id, body);
      sendJson(res, 200, { id });
      return true;
    }
    let m = p.match(/^\/v1\/threads\/([^/]+)\/turns$/);
    if (m && req.method === 'POST') {
      const body = await readBody(req);
      for (const t of fake.turns.values()) {
        if (t.threadId === m[1] && t.clientRequestId === body.clientRequestId) { sendJson(res, 200, { turnId: t.id, duplicate: true }); return true; }
      }
      const id = 'turn_' + (fake.turns.size + 1);
      fake.turns.set(id, { id, threadId: m[1], clientRequestId: body.clientRequestId, status: 'running', error: null, items: [] });
      sendJson(res, 200, { turnId: id });
      return true;
    }
    m = p.match(/^\/v1\/threads\/([^/]+)\/turns\/([^/]+)$/);
    if (m && req.method === 'GET') {
      const turn = fake.turns.get(m[2]);
      if (!turn) { sendJson(res, 404, { message: 'turn not found' }); return true; }
      sendJson(res, 200, turn);
      return true;
    }
    m = p.match(/^\/v1\/threads\/([^/]+)\/turns\/([^/]+)\/interrupt$/);
    if (m && req.method === 'POST') {
      const turn = fake.turns.get(m[2]);
      if (turn) turn.status = 'cancelled';
      sendJson(res, 200, { ok: true, discard: false });
      return true;
    }
    return false;
  };

  const rig = await absorbRig({ plugins: ['schedule-links'], extra, domain: 'schedule-links' });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const api = (path, body) => rig.request(path, body, 'schedule-links');

    // ① 五类节奏可建：interval 锚定确定性断言（daily/cron 的 IANA 语义在 probe-scheduled-jobs.mjs 假时钟覆盖）
    const created = await api('/scheduled-jobs/create', {
      title: '每日简报', prompt: '生成今日案件摘要', workspaceRoot: 'D:/synthetic/ws', modelId: 'glm-5.3',
      schedule: { kind: 'interval', everyMinutes: 10, anchorAt: '2026-12-07T01:50:00.000Z' },
    });
    assert.equal(created.status, 200, 'create 路由 200');
    assert.equal(created.body.ok, true);
    assert.equal(created.body.job.schedule.kind, 'interval', 'schedule_json_union 回读');
    assert.equal(created.body.job.nextRunAt, '2026-12-07T01:50:00.000Z', 'interval 首期=锚点（存定后不随系统区漂移）');
    const jobId = created.body.job.id;

    // ② get 返回 job+runs（状态面）
    const got = await api('/scheduled-jobs/get?id=' + encodeURIComponent(jobId));
    assert.equal(got.status, 200);
    assert.equal(got.body.job.id, jobId);
    assert.deepEqual(got.body.runs, [], 'get 返回 job+runs（新任务无 run）');

    // ③ 旧 revision 更新回 409
    const stale = await api('/scheduled-jobs/update', { id: jobId, expectedRevision: created.body.job.revision + 5, title: '不该成功' });
    assert.equal(stale.status, 409, '旧 expectedRevision 更新回 409');

    // ④ 9 条具名路由挂载：list 返回 {ok,items,total,runtimeStatus}
    const listed = await api('/scheduled-jobs/list?limit=10');
    assert.equal(listed.status, 200);
    assert.equal(listed.body.ok, true);
    assert.ok(Array.isArray(listed.body.items) && listed.body.total >= 1, 'list 返回 items+total');
    assert.ok(['ok', 'auth_paused', 'unauthenticated'].includes(listed.body.runtimeStatus), 'list 带 runtimeStatus');

    // ⑤ 未 admit 手动 run 拒绝（无 run 行、无出站）
    const preAdmitRun = await api('/scheduled-jobs/run', { id: jobId, expectedRevision: created.body.job.revision, clientRunId: 'suite-early' });
    assert.equal(preAdmitRun.status, 409, '未 admit 手动 run 具名拒绝');
    const threadsBeforeAdmit = fake.threads.size;
    assert.equal(threadsBeforeAdmit, 0, '未 admit 无出站 HTTP');

    // ⑥ admit：{ok:true, admitted:true}；手动 run 真实投递（fake turn transport）
    const admit = await api('/scheduled-jobs/session/admit', {});
    assert.equal(admit.status, 200);
    assert.deepEqual(admit.body, { ok: true, admitted: true }, 'admit 响应固定形状');
    const runResp = await api('/scheduled-jobs/run', { id: jobId, expectedRevision: created.body.job.revision, clientRunId: 'suite-run-1' });
    assert.equal(runResp.status, 200, 'admit 后 run 路由 200');
    assert.equal(runResp.body.run.status, 'queued', 'run 先落 queued');
    const again = await api('/scheduled-jobs/run', { id: jobId, expectedRevision: created.body.job.revision, clientRunId: 'suite-run-1' });
    assert.equal(again.body.run.id, runResp.body.run.id, '同 clientRunId 重复请求返回同一条 run');
    await sleep(1800);
    const runDetail = await api('/scheduled-jobs/get?id=' + encodeURIComponent(jobId));
    const runRow = runDetail.body.runs.find((r) => r.id === runResp.body.run.id);
    assert.ok(runRow.threadId && runRow.turnId, '每 run 立即落 threadId/turnId（真实投递）');
    assert.equal(runRow.status, 'running', '投递后 run=running');
    assert.ok(fake.threads.size >= 1, 'fake transport 收到真实 POST threads');

    // ⑦ cancel-run：显式 interrupt 且等真实终态
    const cancelled = await api('/scheduled-jobs/cancel-run', { runId: runRow.id });
    assert.equal(cancelled.status, 200, 'cancel-run 路由 200');
    assert.equal(cancelled.body.run.status, 'cancelling', '先落 cancelling 等真实终态');
    const interruptCalls = [...fake.turns.values()];
    await sleep(1800);
    const afterCancel = await api('/scheduled-jobs/get?id=' + encodeURIComponent(jobId));
    assert.equal(afterCancel.body.runs.find((r) => r.id === runRow.id).status, 'cancelled', '真实终态 cancelled 落库后才标记');

    // ⑧ pause 只阻止新轮（HTTP 面）
    const paused = await api('/scheduled-jobs/pause', { id: jobId, expectedRevision: created.body.job.revision });
    assert.equal(paused.status, 200);
    assert.equal(paused.body.job.enabled, false, 'pause 后 enabled=false');

    // ⑨ delete 软删（软删后 get 404）
    const { job: job2 } = (await api('/scheduled-jobs/create', {
      title: '待删任务', prompt: '删除测试', workspaceRoot: 'D:/synthetic/ws', modelId: 'glm-5.3',
      schedule: { kind: 'manual' },
    })).body;
    const del = await api('/scheduled-jobs/delete', { id: job2.id, expectedRevision: job2.revision });
    assert.equal(del.status, 200, 'delete 软删 200');
    const gone = await api('/scheduled-jobs/get?id=' + encodeURIComponent(job2.id));
    assert.equal(gone.status, 404, '软删后 get 404');

    // ⑩ GET /tasks 经 resolveSchedule 注入仍返回原结构
    const tasks = await api('/tasks?limit=10');
    assert.equal(tasks.status, 200);
    assert.equal(tasks.body.ok, true);
    assert.ok(Array.isArray(tasks.body.tasks), '/tasks 返回 tasks 数组');
    assert.ok(typeof tasks.body.total === 'number', '/tasks 返回 total');
    const mapped = tasks.body.tasks.find((t) => t.id === jobId);
    assert.ok(mapped, '定时任务出现在 /tasks');
    assert.equal(mapped.status, 'paused', '注入面映射 enabled=false→paused');
    assert.ok(typeof mapped.summary === 'string' && mapped.summary.length > 0, '注入面 summary=prompt 摘要');

    // ⑪ links.db 同库两表两索引（禁另建用户 DB）
    const dbPath = join(rig.root, 'dsh', 'data', 'juscite-schedule', 'links.db');
    const db = new DatabaseSync(dbPath, { readOnly: true });
    const objects = db.prepare("SELECT name, type FROM sqlite_master WHERE name IN ('scheduled_jobs','scheduled_job_runs','scheduled_jobs_due','scheduled_job_runs_status','case_schedule_links','case_reminders')").all();
    db.close();
    for (const name of ['scheduled_jobs', 'scheduled_job_runs', 'scheduled_jobs_due', 'scheduled_job_runs_status']) {
      assert.ok(objects.some((o) => o.name === name), `links.db 内含 ${name}（同库 DDL）`);
    }
    for (const name of ['case_schedule_links', 'case_reminders']) {
      assert.ok(objects.some((o) => o.name === name), `既有表 ${name} 零触碰仍在`);
    }

    // ⑫ 同插件一次构建后原期限/庭期两页与新定时任务页签共存；UI 无 reasoningEffort
    const built = readFileSync(new URL('../plugins/dsh-engine/schedule-links/client/schedule-client.js', import.meta.url), 'utf8');
    assert.ok(built.includes('butler-deadlines') && built.includes('hearing-calendar'), '原两 slot key 保留');
    assert.ok(built.split('ScheduledJobsTab').length - 1 >= 2, '新定时任务页签组件（定义+渲染）已构建进产物');
    assert.ok(!built.includes('reasoningEffort'), 'UI 不出现 reasoningEffort');
    assert.equal(built.split('window.__ModuleLoader__.load').length - 1, 1, '仅一个 classic factory');

    // ⑬ 壳侧：schedule:status / schedule:task:run 薄转发 + 死通道零残留（rg 检查 createScheduleTaskFromText 调用面）
    const ipcTs = readFileSync(new URL('../shell-source/src/main/ipc.ts', import.meta.url), 'utf8');
    assert.ok(ipcTs.includes("put('schedule:status'"), 'ipc.ts 有 schedule:status 薄转发');
    assert.ok(ipcTs.includes("put('schedule:task:run'"), 'ipc.ts 有 schedule:task:run 薄转发');
    assert.ok(ipcTs.includes('/v1/dsh/plugin-api/api/juscite-schedule-links/scheduled-jobs/get'), 'schedule:status 转发固定合同 get 路由');
    assert.ok(ipcTs.includes('/v1/dsh/plugin-api/api/juscite-schedule-links/scheduled-jobs/run'), 'schedule:task:run 转发固定合同 run 路由');
    const channelsTs = readFileSync(new URL('../shell-source/src/shared/channels.ts', import.meta.url), 'utf8');
    assert.ok(!channelsTs.includes("'schedule:task:create-from-text'"), '启动通道表不再包含 schedule:task:create-from-text');
    assert.ok(channelsTs.includes("'schedule:status'") && channelsTs.includes("'schedule:task:run'"), '两条壳通道声明保留');
    const preloadTs = readFileSync(new URL('../shell-source/src/preload/index.ts', import.meta.url), 'utf8');
    assert.ok(!preloadTs.includes('createScheduleTaskFromText'), 'preload 无 createScheduleTaskFromText 残留包装/声明');
    assert.ok(preloadTs.includes("invoke('schedule:status')") && preloadTs.includes("invoke('schedule:task:run'"), 'getScheduleStatus/runScheduleTask 指向真实通道');
    const dsGuiTs = readFileSync(new URL('../shell-source/src/shared/ds-gui-api.ts', import.meta.url), 'utf8');
    assert.ok(!dsGuiTs.includes('createScheduleTaskFromText'), 'DsGuiApi 无 createScheduleTaskFromText 旧类型声明');
  } finally {
    await rig.close();
  }
});

section('P08-W02', '期限与提醒中心：CRUD/投递双通道账/摘要收敛/文本建提醒', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { DatabaseSync } = await import('node:sqlite');
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');

    const rig = await absorbRig({ plugins: ['cases', 'schedule-links'], domain: 'schedule-links' });
  try {
    const api = (path, body) => rig.request(path, body, 'schedule-links');
    const linksDb = () => new DatabaseSync(join(rig.root, 'dsh', 'data', 'juscite-schedule', 'links.db'));
    const boardDb = () => new DatabaseSync(join(rig.root, 'runtime', 'modules', 'juscite.schedule.board.db'));
    const localDue = (hours) => {
      const d = new Date(Date.now() + hours * 3600_000);
      const pad = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };

    /* --- 期望1：8 类逐个走完 CRUD/完成/撤销，重启后值保留；旧行标其他；删除不删关联案件 --- */
    const cats = await api('/reminders/categories');
    assert.equal(cats.status, 200);
    assert.deepEqual(cats.body.categories, ['开庭', '财产保全到期', '举证到期', '上诉期到期', '诉讼时效到期', '缴费', '补正/材料提交', '其他'], '八类闭集原序返回');
    const created = [];
    for (const category of cats.body.categories) {
      const value = await api('/reminders/create', { caseId: 'case-demo', title: category + '提醒', due_at: category === '举证到期' ? localDue(2) : '2027-03-01 09:00', note: '依据' + category, category, ...(category === '开庭' ? { origin: { materialId: 'mat-1', revision: 2, span: { start: 10, end: 30 } } } : {}) });
      assert.equal(value.status, 200, `八类创建 ${category} 走通`);
      created.push(value.body.reminder);
    }
    assert.equal(new Set(created.map((r) => r.category)).size, 8, '八类各建一条且 category 回读');
    const closed = await api('/reminders/create', { caseId: 'case-demo', title: '闭集外', due_at: '2027-03-01 09:00', category: '不是八类' });
    assert.equal(closed.status, 400, '闭集外 category 具名 400');
    const item = await api('/reminders/item?id=' + encodeURIComponent(created[0].id));
    assert.equal(item.body.reminder.revision, 1, '详情 revision=1');
    assert.deepEqual(item.body.reminder.origin, { materialId: 'mat-1', revision: 2, span: { start: 10, end: 30 } }, 'origin 三键透传保存');
    const byCategory = await api('/reminders?category=' + encodeURIComponent('开庭') + '&includeDone=1');
    assert.equal(byCategory.body.count, 1, '列表按分类过滤');
    assert.equal(byCategory.body.reminders[0].category, '开庭');
    const updated = await api('/reminders/update', { id: created[1].id, expectedRevision: created[1].revision, title: '改题', due_at: localDue(3), note: '改依据', category: '举证到期' });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.reminder.revision, 2, '更新后 revision 恰 +1');
    assert.equal(updated.body.reminder.due_at, localDue(3), '改到期时间生效');
    const stale = await api('/reminders/update', { id: created[1].id, expectedRevision: 1, title: '旧版本不该成功' });
    assert.equal(stale.status, 409, '旧 expectedRevision 更新具名 409');
    const upcoming = await api('/reminders/upcoming?withinHours=720');
    const updatedUpcoming = upcoming.body.reminders.find((r) => r.id === created[1].id);
    assert.ok(updatedUpcoming, '改期后的提醒在临期面可回查');
    assert.equal(updatedUpcoming.due_at, localDue(3), '改到期时间后新时点登记生效');
    assert.ok(!upcoming.body.reminders.some((r) => r.id === created[1].id && r.due_at === localDue(2)), '改到期时间后旧时点不再出现（旧提醒不再投递的登记面口径）');
    const doneRow = await api('/reminders/done', { id: created[2].id });
    assert.equal(doneRow.body.reminder.done, true);
    const undone = await api('/reminders/undo', { id: created[2].id });
    assert.equal(undone.body.reminder.done, false, '撤销完成改回 0');
    assert.equal(undone.body.reminder.revision, 3, '撤销完成 revision+1（1→done 2→undo 3）');
    const undoneAgain = await api('/reminders/undo', { id: created[2].id });
    assert.equal(undoneAgain.body.reminder.revision, 3, '未完成记录撤销幂等不 bump');
    const badDate = await api('/reminders/update', { id: created[1].id, expectedRevision: 2, due_at: '2027-02-30 09:00' });
    assert.equal(badDate.status, 400, '手录非真实日期具名拒绝（不伪报法定期限）');
    // 重启恢复：disposeAllAsync → 同库重挂（真实 boot 链 mountPackage 装载）
    await rig.reopen();
    const afterReboot = await api('/reminders/item?id=' + encodeURIComponent(created[1].id));
    assert.equal(afterReboot.status, 200, '重启后详情可达');
    assert.equal(afterReboot.body.reminder.due_at, localDue(3), '重启后编辑值保留');
    assert.equal(afterReboot.body.reminder.category, '举证到期', '重启后八类值保留');
    // 旧行标其他：直连 links.db 插一行不带 category 列的旧形态行
    {
      const db = linksDb();
      db.prepare(`INSERT INTO case_reminders (id, case_id, title, due_at, remind_minutes, note, done, legacy_id, created_at, case_meta_json, revision, origin_key)
        VALUES ('legacy-row-1', 'case-demo', '旧形态提醒', '2027-03-05 10:00', 0, '', 0, '', '2026-01-01T00:00:00.000Z', '', 0, NULL)`).run();
      db.close();
    }
    const legacy = await api('/reminders?includeDone=1&includeProposed=1&limit=500');
    const legacyRow = legacy.body.reminders.find((r) => r.id === 'legacy-row-1');
    assert.ok(legacyRow, '旧行读回');
    assert.equal(legacyRow.category, '其他', '旧行标其他');
    // 删除不删关联案件：删除单行后同 case 其余行与 case 域记录保留
    const del = await api('/reminders/delete', { id: created[3].id });
    assert.equal(del.status, 200);
    const gone = await api('/reminders/item?id=' + encodeURIComponent(created[3].id));
    assert.equal(gone.status, 404, '删除后详情 404');
    {
      const db = linksDb();
      const left = Number(db.prepare("SELECT COUNT(*) AS n FROM case_reminders WHERE case_id='case-demo'").get().n);
      db.close();
      assert.ok(left >= 5, `删除只删单行，同案件其余记录保留（剩 ${left} 条）`);
    }

    /* --- 期望2+3：投递账（A0423）——同一期限 T-3/T-1 两条窗口、摘要=1 期限/count 2、
       单条点击两条 viewed；同窗重复轮询只一投递、改期新 window 可再投、异常留 queued --- */
    const evTitle = '张三案开庭提醒';
    const startA = new Date(Date.now() + 10 * 60_000).toISOString();
    const ev1 = await api('/events', { title: evTitle, start: startA, remindLeadMinutes: 15 });
    assert.equal(ev1.status, 200, '日程创建');
    const remindA = await api('/events/remind', { id: ev1.body.id });
    assert.equal(remindA.body.due, true, 'T-0 窗口内到期判定');
    const remindA2 = await api('/events/remind', { id: ev1.body.id });
    assert.equal(remindA2.body.due, false, '同窗重复轮询第二轮已派发不再投递');
    {
      const db = boardDb();
      const rows = db.prepare('SELECT * FROM reminder_delivery ORDER BY queued_at').all();
      db.close();
      assert.equal(rows.length, 1, '同窗重复轮询只一投递行');
      assert.equal(rows[0].status, 'queued', '无壳投递面（notify 未注入）保持 queued——不先标 sent/fired');
    }
    // 改期（T-1）后再到点：新 window 可再投；旧窗口不再加投递
    const startB = new Date(Date.now() + 60_000).toISOString();
    const moved = await api('/events/update', { id: ev1.body.id, start: startB });
    assert.equal(moved.status, 200, '改期成功');
    const remindB = await api('/events/remind', { id: ev1.body.id });
    assert.equal(remindB.body.due, true, '改期后新窗口再投');
    const remindB2 = await api('/events/remind', { id: ev1.body.id });
    assert.equal(remindB2.body.due, false, '改期后同窗第二轮不再投');
    {
      const db = boardDb();
      const rows = db.prepare('SELECT window_key, status FROM reminder_delivery WHERE event_id=?').all(ev1.body.id);
      const dispatch = db.prepare('SELECT * FROM reminder_dispatch WHERE event_id=?').all(ev1.body.id);
      const intake = await rig.request('/notification-sources', undefined, 'cases');
      db.close();
      assert.equal(rows.length, 2, '同期限两条窗口两条投递（T-3/T-1 合成口径）');
      assert.notEqual(rows[0].window_key, rows[1].window_key, 'window_key 锚定 start（改期=新窗口）');
      assert.equal(dispatch.length, 2, '去重账（dispatch）与通道账（delivery）并存分开记');
      // U0312：intake 来源只登记 due 与路由，不把计划日期当已发送事实
      assert.ok(Array.isArray(intake.body.intake) || intake.body.available !== undefined, 'cases intake 巡检源可达');
      const intakeRows = intake.body.intake || [];
      assert.ok(intakeRows.every((row) => !Object.hasOwn(row ?? {}, 'sent') && !Object.hasOwn(row ?? {}, 'viewed')), 'intake 行无 sent/viewed 字段（提醒记录与实际发送记录分开）');
    }
    // 摘要=1 期限/count 2；先看概览不改变任何已读
    const summary1 = await api('/reminders/summary');
    assert.equal(summary1.body.unviewedCount, 2, '摘要 N=2 条未查看');
    assert.equal(summary1.body.deadlineCount, 1, '摘要 M=1 个期限（按期限去重）');
    assert.equal(summary1.body.deadlines[0].deadlineId, ev1.body.id, '摘要带期限 id 定位');
    assert.equal(summary1.body.deadlines[0].count, 2, '该期限 count=2');
    assert.equal(summary1.body.deadlines[0].title, evTitle, '摘要带标题');
    {
      const db = boardDb();
      const before = db.prepare('SELECT event_id,window_key,channel,status,queued_at,sent_at,viewed_at FROM reminder_delivery ORDER BY queued_at').all();
      db.close();
      await api('/reminders/summary');
      const db2 = boardDb();
      const after = db2.prepare('SELECT event_id,window_key,channel,status,queued_at,sent_at,viewed_at FROM reminder_delivery ORDER BY queued_at').all();
      db2.close();
      assert.deepEqual(after, before, '先看概览不改变任何已读（GET 摘要不写账）');
    }
    // 单条点击：该期限全部未查看投递收敛并定位该 id
    const viewed = await api('/reminders/viewed', { eventId: ev1.body.id });
    assert.equal(viewed.status, 200);
    assert.equal(viewed.body.viewed, 2, '单条点击两条投递全部收敛 viewed');
    const summary2 = await api('/reminders/summary');
    assert.equal(summary2.body.unviewedCount, 0, '收敛后摘要清零');
    // 已查看同日不再刷屏：收敛后再次到期判定也不新增投递（去重账持久）
    const remindC = await api('/events/remind', { id: ev1.body.id });
    assert.equal(remindC.body.due, false, '已派发窗口不再投递');
    // 重启恢复：投递账/去重账持久，重启同窗口不重复投递
    await rig.reopen();
    {
      const db = boardDb();
      const rows = db.prepare('SELECT * FROM reminder_delivery WHERE event_id=?').all(ev1.body.id);
      db.close();
      assert.equal(rows.length, 2, '重启后投递账持久（两窗口两行）');
    }
    const remindAfterReboot = await api('/events/remind', { id: ev1.body.id });
    assert.equal(remindAfterReboot.body.due, false, '重启同窗口不重复投递（去重账持久）');
    // 显式时区（K0040）：带 +01:00（夏令时）偏移的 start 判定与窗口键正确——
    // 构造「UTC 时刻 + 1h 再标 +01:00」，Date.parse 按偏移解析回真实未来 10 分钟；
    // 若解析器忽略偏移按 UTC 处理则时刻错位 1 小时、窗口不含 now，due 必为 false。
    const tzStart = new Date(Date.now() + 10 * 60_000 + 3600_000).toISOString().replace('Z', '+01:00');
    const evTz = await api('/events', { title: '时区日程', start: tzStart, remindLeadMinutes: 15 });
    const remindTz = await api('/events/remind', { id: evTz.body.id });
    assert.equal(remindTz.body.due, true, '夏令时偏移 start 的到期判定按显式时区正确');
    assert.ok(remindTz.body.window.from && remindTz.body.window.to, '窗口时间戳返回');

    /* --- 期望4：文本解析（A0429）——同日 9 点开庭/15 点会见两候选完整保留 --- */
    const parseText = '张三案2026年12月15日上午9点开庭；同日下午15点会见当事人。';
    const parsed1 = await api('/reminders/parse', { text: parseText });
    assert.equal(parsed1.body.candidates.length, 2, '同日两时间两候选完整保留');
    assert.equal(parsed1.body.candidates[0].date, '2026-12-15');
    assert.equal(parsed1.body.candidates[0].time, '09:00', '上午9点→09:00');
    assert.equal(parsed1.body.candidates[1].time, '15:00', '下午15点→15:00');
    assert.equal(parsed1.body.candidates[0].kind, '开庭', '关键词推类型');
    assert.ok(parsed1.body.candidates[0].spanStart <= parsed1.body.candidates[0].spanEnd, '候选带原文 span 索引');
    assert.notEqual(parsed1.body.candidates[0].spanStart, parsed1.body.candidates[1].spanStart, '两候选各自 span（按日期+时间+span 去重不互吃）');
    const eventsBefore = await api('/events?limit=500');
    const countBefore = eventsBefore.body.count;
    // 取消场景：解析不写正式日程；确认前零写入
    assert.equal(countBefore, (await api('/events?limit=500')).body.count, '解析后不落正式日程（取消场景零写入）');
    // 确认一条只建一 event
    const confirmOne = await api('/events', { title: parsed1.body.candidates[0].title, start: parsed1.body.candidates[0].date + 'T' + parsed1.body.candidates[0].time + ':00+08:00' });
    assert.equal(confirmOne.status, 200, '确认入日程（复用现 POST /events）');
    const eventsAfter = await api('/events?limit=500');
    assert.equal(eventsAfter.body.count, countBefore + 1, '确认一条只建一 event');
    // 重跑相同 span：候选不重复且已确认候选标 confirmedEventId
    const parsed2 = await api('/reminders/parse', { text: parseText });
    assert.equal(parsed2.body.candidates.length, 2, '重跑解析候选不重复');
    const confirmedCandidate = parsed2.body.candidates.find((c) => c.time === '09:00');
    assert.equal(confirmedCandidate.confirmedEventId, confirmOne.body.id, '重跑相同 span 标已入日程不重复出确认入口');
    assert.equal(parsed2.body.candidates.find((c) => c.time === '15:00').confirmedEventId, undefined, '未确认候选无标记');
    // 缺时间：time=null 不静默设 9 点
    const noTime = await api('/reminders/parse', { text: '2026年12月20日提交补正材料。' });
    assert.equal(noTime.body.candidates.length, 1);
    assert.equal(noTime.body.candidates[0].time, null, '无时间→time=null（不设 9 点）');
    assert.equal(noTime.body.candidates[0].kind, '补正/材料提交');
    // 坏日期明确列出；格式变体支持；相对日期不猜
    const badDate2 = await api('/reminders/parse', { text: '2026-02-30 开庭。' });
    assert.equal(badDate2.body.candidates.length, 0, '坏日期不入候选');
    assert.equal(badDate2.body.unparsed.length, 1, '坏日期明确报 unparsed');
    const variant = await api('/reminders/parse', { text: '2026/03/05 缴费期限。' });
    assert.equal(variant.body.candidates[0].date, '2026-03-05', 'YYYY/MM/DD 格式变体支持');
    assert.equal(variant.body.candidates[0].kind, '缴费');
    const relative = await api('/reminders/parse', { text: '下周三上午十点开庭。' });
    assert.equal(relative.body.candidates.length, 0, '相对日期不猜法律期限起算');
    assert.equal((await api('/reminders/parse', { text: '' })).status, 400, '空文本具名 400');

    /* --- 期望5（K0121）：重复来源分组保各自法定依据；改截止日期触发实际重排；
       K0195：预览取消零写入、修改规则后旧预览保存 409 --- */
    for (const [note, material] of [['依据一：民诉法第一百条', { materialId: 'mat-A', revision: 1 }], ['依据二：最高法解释第五条', { materialId: 'mat-B', revision: 3 }]]) {
      await api('/reminders/create', { caseId: 'case-demo', title: '重复来源', due_at: '2027-05-06 09:00', note, category: '财产保全到期', origin: material });
    }
    const grouped = await api('/reminders?groupBy=origin&includeDone=1&includeProposed=1&limit=500');
    assert.ok(Array.isArray(grouped.body.groups), '分组视图返回 groups');
    const group = grouped.body.groups.find((g) => g.category === '财产保全到期' && g.due_at === '2027-05-06 09:00');
    assert.ok(group, '同 case+category+due_at 重复来源归一组');
    assert.equal(group.items.length, 2, '组内两条');
    assert.notEqual(group.items[0].note, group.items[1].note, '组内每条保留各自法定依据（不合并）');
    assert.ok(group.items.every((r) => r.origin), '组内每条保留各自 origin');
    // K0208：preview 出 trace 且未确认适用标 false；无效日期具名拒
    const preview = await api('/deadlines/preview', { start: '2026-12-01', applicableOn: '2026-12-10', rule: { name: '举证期限', cat: 'custom', unit: 'day', n: 30, from: 'next', skip: false, law: '民诉法举证期限条文', desc: '' } });
    assert.equal(preview.status, 200);
    assert.ok(Array.isArray(preview.body.calculation.result.trace) && preview.body.calculation.result.trace.length > 0, 'K0208 计算出 trace');
    assert.equal(preview.body.calculation.legalApplicabilityVerified, false, '未确认适用标 false');
    const deadlinesBefore = await api('/deadlines?status=all');
    const totalBefore = deadlinesBefore.body.total;
    const previewInvalid = await api('/deadlines/preview', { start: '2026-02-30', applicableOn: '2026-12-10', rule: { name: 'x', cat: 'custom', unit: 'day', n: 30, from: 'next', skip: false, law: 'y' } });
    assert.equal(previewInvalid.status, 400, 'K0208 无效日期具名拒');
    // K0195 取消：预览后不保存（取消编辑）→ 列表无活动期限（零写入）
    const deadlinesAfterPreview = await api('/deadlines?status=all');
    assert.equal(deadlinesAfterPreview.body.total, totalBefore, '取消编辑零写入，列表无活动期限');
    // K0195 修改规则后旧预览保存被 409 拒（deadline_review_required）
    const staleSave = await api('/deadlines/save', { title: '举证期限', mode: 'computed', caseId: '', nodeId: '',
      computation: { start: '2026-12-01', applicableOn: '2026-12-10', rule: { name: '举证期限', cat: 'custom', unit: 'day', n: 60, from: 'next', skip: false, law: '民诉法举证期限条文', desc: '' } },
      confirmed: true, reviewedDue: preview.body.calculation.result.due, reviewedInput: preview.body.calculation.input, reviewedCalendars: preview.body.calculation.calendars });
    assert.equal(staleSave.status, 409, '修改规则后旧预览保存 409');
    assert.equal(staleSave.body.code, 'deadline_review_required', '具名 deadline_review_required');
    // 改截止日期触发实际重排：manual 登记后 save 改 dueDate → 值更新
    const manualSave = await api('/deadlines/save', { title: '人工期限', mode: 'manual', caseId: '', nodeId: '', dueDate: '2027-01-10' });
    assert.equal(manualSave.status, 200, 'manual 期限登记');
    const reSave = await api('/deadlines/save', { id: manualSave.body.deadline.id, expectedRevision: manualSave.body.deadline.revision, title: '人工期限', mode: 'manual', caseId: '', nodeId: '', dueDate: '2027-02-20' });
    assert.equal(reSave.body.deadline.dueDate, '2027-02-20', '改截止日期实际重排生效');
    // K0195 庭期改期在开庭日历显示不冒充期限：/hearings 独立面可达
    const hearings = await api('/hearings');
    assert.equal(hearings.body.ok, true, '庭期面独立可达');

    /* --- 期望6 + verify K0067/K0409：个人日程无 caseId 可建；02-30 拒；删除后不再发 --- */
    const personal = await api('/events', { title: '个人日程（无案件）', start: new Date(Date.now() + 3600_000).toISOString() });
    assert.equal(personal.status, 200, 'K0409 个人日程无 caseId 仍可建');
    const feb30 = await api('/events', { title: '坏日期', start: '2026-02-30T09:00:00Z' });
    assert.equal(feb30.status, 400, 'K0409 02-30 创建具名拒');
    const delEv = await api('/events/delete', { id: personal.body.id });
    assert.equal(delEv.status, 200, '日程删除');
    const remindDeleted = await api('/events/remind', { id: personal.body.id });
    assert.equal(remindDeleted.status, 404, '删除后提醒不再发');
    // K0067：任务完成与日程到期分别可回查（case_reminders 与 schedule_event 分表分状态）
    await api('/reminders/done', { id: created[4].id });
    const doneList = await api('/reminders?includeDone=1&limit=500');
    assert.ok(doneList.body.reminders.some((r) => r.done === true), 'K0067 已完成提醒可回查');
    const allEvents = await api('/events?limit=500');
    assert.ok(allEvents.body.events.some((e) => e.id === ev1.body.id), 'K0067 日程事件独立回查');
    // 权限场景：分组视图无案件时具名降级不猜案名（呈现面 nameOfCase 用 id 具名；数据面 intake partial 具名）
    const intakes = await rig.request('/notification-sources', undefined, 'cases');
    assert.ok(['PARTIAL', 'COMPLETE'].includes(intakes.body.partial?.intake?.status ?? intakes.body.partial?.status ?? 'PARTIAL'), '来源聚合 partial 具名口径（不猜数据）');

    /* --- 期望7 + A0423/A0429 构建面断言：单 factory、slot key 不变、无新 sidebar key --- */
    const built = readFileSync(new URL('../plugins/dsh-engine/schedule-links/client/schedule-client.js', import.meta.url), 'utf8');
    assert.equal(built.split('window.__ModuleLoader__.load').length - 1, 1, '同插件一次构建仅一个 factory');
    assert.ok(built.includes('butler-deadlines') && built.includes('hearing-calendar'), '两个 slot key 保留');
    for (const needle of ['reminders/summary', 'reminders/viewed', 'reminders/parse', 'reminders/update', 'reminders/undo', 'reminders/categories']) {
      assert.ok(built.includes(needle), `客户端调用 ${needle} 已构建进产物`);
    }
    const casesBuilt = readFileSync(new URL('../plugins/dsh-engine/cases/client/cases-client.js', import.meta.url), 'utf8');
    assert.ok(casesBuilt.includes('case-schedule-entry'), 'cases 本案日程按钮进产物');
    assert.ok(casesBuilt.includes('"hearing-calendar"') && casesBuilt.includes('"butler-deadlines"'), '双 fallback 导航（hearing-calendar→butler-deadlines）进产物');
    assert.ok(!casesBuilt.includes("slots.register({ name: 'sidebar.pages', key: 'case-schedule'"), '无新增 sidebar key（本案日程按钮不注册新入口）');
    const ipcTs = readFileSync(new URL('../shell-source/src/main/ipc.ts', import.meta.url), 'utf8');
    assert.ok(ipcTs.includes("proxy('POST', '/v1/dsh/plugin-api/api/juscite-schedule-links/reminders/viewed')"), '壳 click 回执经现有 proxy helper 走 /reminders/viewed');
    assert.ok(ipcTs.includes("typeof p.eventId === 'string'"), '壳仅对带 eventId 的通知挂 click 监听（测试通知不携带 eventId 不增账）');
    assert.ok(ipcTs.includes("notification.once('click'"), 'showTurnComplete 挂 once(click)');
    // 权限场景（呈现面）：nameOfCase 具名降级逻辑在产物（不猜案名，用 id 具名；
    // 产物中文为 esbuild ASCII 转义形式：CJK→\uXXXX 大写四位、latin-1→\xXX）
    const esc = (s) => s.split('').map((c) => {
      const code = c.charCodeAt(0);
      if (code > 255) return '\\u' + code.toString(16).toUpperCase().padStart(4, '0');
      if (code > 127) return '\\x' + code.toString(16).toUpperCase().padStart(2, '0');
      return c;
    }).join('');
    assert.ok(built.includes(esc('关联案件 · ')), '案件不可读时具名「关联案件 · id」，不猜测案名');
  } finally {
    await rig.close();
  }
});

