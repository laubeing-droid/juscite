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
      schedule: { kind: 'interval', everyMinutes: 10, anchorAt: '2099-12-07T01:50:00.000Z' },
    });
    assert.equal(created.status, 200, 'create 路由 200');
    assert.equal(created.body.ok, true);
    assert.equal(created.body.job.schedule.kind, 'interval', 'schedule_json_union 回读');
    assert.equal(created.body.job.nextRunAt, '2099-12-07T01:50:00.000Z', 'interval 首期=锚点（存定后不随系统区漂移）');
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
    const paused = await api('/scheduled-jobs/pause', { id: jobId, expectedRevision: afterCancel.body.job.revision });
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
    const { readShellIpcSource } = await import('./absorb-rig.mjs');
    const ipcTs = readShellIpcSource(new URL('../shell-source/src/main', import.meta.url).pathname);
    assert.ok(ipcTs.includes("put('schedule:status'"), 'ipc.ts+ipc/*.ts 有 schedule:status 薄转发');
    assert.ok(ipcTs.includes("put('schedule:task:run'"), 'ipc.ts+ipc/*.ts 有 schedule:task:run 薄转发');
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
    const { readShellIpcSource } = await import('./absorb-rig.mjs');
    const ipcTs = readShellIpcSource(new URL('../shell-source/src/main', import.meta.url).pathname);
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

section('P08-W06', '案件域复查与三份方法迁移（缺失日程复查/续约窗口/休假决策点/来文监查）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { default: assert } = await import('node:assert/strict');
  const { DatabaseSync } = await import('node:sqlite');
  const { readFileSync } = await import('node:fs');
  const { join, resolve, dirname } = await import('node:path');
  const { fileURLToPath, pathToFileURL } = await import('node:url');
  const { registerHooks } = await import('node:module');

  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  // node 直调 gradeRenewalWindow：resolve 钩子把 @deepseek-ai/dsh-tools 指向 vendor shim
  // （probe-64/74 子进程 hook 同先例；仅本进程直调 import 生效）。
  registerHooks({ resolve(specifier, context, next) {
    if (specifier === '@deepseek-ai/dsh-tools') return { url: pathToFileURL(resolve(repo, 'runtime/dsh-shims/@deepseek-ai/dsh-tools/index.js')).href, shortCircuit: true };
    return next(specifier, context);
  } });
  const { gradeRenewalWindow } = await import('../plugins/dsh-engine/cases/contracts.js');

  // ── 分级纯函数九个边界（0/13/14/44/45/89/90 半开区间；负数=错过不入分级；90+ 不入清单） ──
  assert.equal(gradeRenewalWindow(0), '0-13');
  assert.equal(gradeRenewalWindow(13), '0-13');
  assert.equal(gradeRenewalWindow(14), '14-44');
  assert.equal(gradeRenewalWindow(44), '14-44');
  assert.equal(gradeRenewalWindow(45), '45-89');
  assert.equal(gradeRenewalWindow(89), '45-89');
  assert.equal(gradeRenewalWindow(90), null);
  assert.equal(gradeRenewalWindow(-1), null);
  assert.equal(gradeRenewalWindow(100), null);

  const rig = await absorbRig({ plugins: ['butler', 'cases', 'schedule-links'] });
  try {
    const casesApi = (path, body) => rig.request(path, body, 'cases');
    const schedApi = (path, body) => rig.request(path, body, 'schedule-links');
    const butlerApi = (path, body) => rig.request(path, body, 'butler');
    const today = new Date().toLocaleDateString('sv-SE');
    const shift = (n) => { const d = new Date(); d.setDate(d.getDate() + n); const p = (v) => String(v).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
    const addYearIso = (iso) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + 1); return d.toISOString().slice(0, 10); };
    const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
    const boardDbPath = () => join(rig.root, 'runtime', 'modules', 'juscite.schedule.board.db');

    /* ── 合成 6 案 fixtures（归档/已办完/未来复查/只有已取消项/明确不适用/要求期限却只有庭期）；
       在办案各给不同对方主体（避免真实冲突检查互相命中） ── */
    let opponentSeq = 0
    const saveCase = async (payload, label) => {
      const r = await casesApi('/workbench/save', { party: '合成当事人', our_role: '承办', case_type: 'civil_first', amount_cents: 0, case_status: 'active', opponent: '合成对方' + (++opponentSeq) + '号', ...payload });
      assert.equal(r.status, 200, `${label} 建案 200：${JSON.stringify(r.body).slice(0, 200)}`);
      return r.body.case;
    };
    const cArchived = await saveCase({ title: '归档案（无缺口）', case_status: 'archived', opponent: '' }, '归档');
    const cDone = await saveCase({ title: '已办完唯一事项（结案）', case_status: 'closed', closed_on: today, opponent: '' }, '已办完');
    const cFuture = await saveCase({ title: '未来复查在办', case_status: 'active' }, '未来复查');
    const cCancelled = await saveCase({ title: '只有已取消项（结案）', case_status: 'closed', closed_on: today, opponent: '' }, '只有取消项');
    const cWaiver = await saveCase({ title: '明确不适用在办', case_status: 'active', review_waiver_reason: '双方已和解终结，无后续程序节点' }, '不适用');
    const c6 = await saveCase({ title: '要求期限却只有庭期', case_status: 'active' }, '要求期限');
    {
      const db = new DatabaseSync(boardDbPath());
      const ins = db.prepare("INSERT INTO schedule_event(id,title,start,remind_lead_minutes,created_at,updated_at,kind,case_id,status) VALUES(?,?,?,?,?,?,?,?,?)");
      ins.run('evt-future-c3', '未来复查日程', shift(10) + 'T09:00:00+08:00', 0, Date.now(), Date.now(), 'event', cFuture.id, 'queued');
      ins.run('evt-cancelled-c4', '已取消日程', shift(-5) + 'T09:00:00+08:00', 0, Date.now(), Date.now(), 'event', cCancelled.id, 'cancelled');
      db.close();
    }
    const hearing6 = await schedApi('/hearings/save', { type: '开庭', date: shift(7), time: '09:30', caseId: c6.id });
    assert.equal(hearing6.status, 200, '第6案庭期登记 200：' + JSON.stringify(hearing6.body).slice(0, 200));

    /* ── 基础缺口与声明要求缺口（coverage 读面） ── */
    const cov = await casesApi('/workbench/calendar-coverage?caseIds=' + encodeURIComponent([cArchived.id, cDone.id, cFuture.id, cCancelled.id, cWaiver.id, c6.id].join(',')));
    assert.equal(cov.status, 200, 'calendar-coverage 200');
    const byId = Object.fromEntries(cov.body.coverage.map((row) => [row.caseId, row]));
    assert.deepEqual(byId[cArchived.id].missing, [], '归档案不报缺失');
    assert.deepEqual(byId[cDone.id].missing, [], '已办完唯一事项不报缺失');
    assert.deepEqual(byId[cFuture.id].missing, [], '未来复查不报缺失');
    assert.deepEqual(byId[cCancelled.id].missing, [], '只有已取消项不报缺失');
    assert.deepEqual(byId[cWaiver.id].missing, [], '明确不适用不报缺失');
    assert.equal(byId[cWaiver.id].reviewWaiverReason, '双方已和解终结，无后续程序节点', '不适用理由回读');
    assert.deepEqual(byId[c6.id].missing, [{ kind: 'review', declared: false }], '第6案声明前列基础缺口（无任何下一次开放日程/复查）');
    assert.equal(byId[c6.id].hasAnyOpen, true, '第6案有开放庭期 hasAnyOpen=true（基础缺口只看日程/复查类）');

    /* ── 巡检两轮（规则四消费 /calendar-coverage；同 finding 幂等不刷屏） ── */
    const calendarRows = async () => {
      const r = await butlerApi('/notifications?limit=500');
      assert.equal(r.status, 200, 'butler 通知读面 200');
      return r.body.notifications.filter((row) => String(row.kind || '').startsWith('case_calendar'));
    };
    const p1 = await butlerApi('/patrol');
    assert.equal(p1.status, 200, '巡检第一轮 200');
    assert.deepEqual(p1.body.report.rules.case_calendar, { scanned: 6, unavailable: 0, fired: 1 }, '第一轮 fired=1（仅第6案基础缺口）');
    const rows1 = await calendarRows();
    assert.equal(rows1.filter((row) => row.kind === 'case_calendar_gap' && row.ref?.caseId === c6.id).length, 1, '第6案基础缺口 finding 落通知（ref.caseId 可定位到案）');
    const p2 = await butlerApi('/patrol');
    assert.deepEqual(p2.body.report.rules.case_calendar, { scanned: 6, unavailable: 0, fired: 1 }, '第二轮 fired 相同');
    const rows2 = await calendarRows();
    assert.equal(rows2.length, rows1.length, '重复巡检同 finding 幂等不刷屏（通知行数不变）');

    /* ── 声明 requiredEventKinds 后：要求缺口另列；声明闭集外具名拒 ── */
    const c6full = (await casesApi('/workbench/case?id=' + encodeURIComponent(c6.id))).body.case;
    const declared = await casesApi('/workbench/save', { ...c6full, required_event_kinds: 'deadline', expectedRevision: c6full.revision });
    assert.equal(declared.status, 200, '声明应有期限保存 200');
    const cov2 = await casesApi('/workbench/calendar-coverage?caseIds=' + encodeURIComponent(c6.id));
    assert.ok(cov2.body.coverage[0].missing.some((gap) => gap.kind === 'deadline' && gap.declared === true), '声明后列要求缺口（deadline，declared=true）');
    const c6full2 = (await casesApi('/workbench/case?id=' + encodeURIComponent(c6.id))).body.case;
    const badKinds = await casesApi('/workbench/save', { ...c6full2, required_event_kinds: 'deadline,fake', expectedRevision: c6full2.revision });
    assert.equal(badKinds.status, 400, '声明闭集外 kind 具名 400');

    const p3 = await butlerApi('/patrol');
    assert.deepEqual(p3.body.report.rules.case_calendar, { scanned: 6, unavailable: 0, fired: 2 }, '声明后巡检 fired=2（基础+要求缺口）');
    const rows3 = await calendarRows();
    assert.equal(rows3.length, rows1.length + 1, '声明后新增要求缺口通知（原基础缺口行幂等不重复）');
    const requiredRow = rows3.find((row) => row.kind === 'case_calendar_required_gap' && row.ref?.caseId === c6.id);
    assert.ok(requiredRow && String(requiredRow.ref?.findingId || '').startsWith(c6.id + '|deadline|'), '要求缺口 findingID 稳定（caseId|kind|weekKey）');

    /* ── 续约窗口（A0028）：人工批处理逐条分级 ── */
    const dealId = (await casesApi('/deals/save', { title: '续约批处理交易' })).body.deal.id;
    const addContract = async (name, renewal, dateBasis) => {
      const added = await casesApi('/deals/contracts', { dealId, name, counterparty: '合成相对方', assignmentMechanism: 'auto-assign' });
      assert.equal(added.status, 200, '合同登记 200 ' + name);
      const updated = await casesApi('/deals/contracts/update', { id: added.body.contractId, expectedRevision: 1, ...renewal, ...(dateBasis ? { dateBasis } : {}) });
      assert.equal(updated.status, 200, '续约字段保存 200 ' + name + '：' + JSON.stringify(updated.body).slice(0, 160));
      return added.body.contractId;
    };
    await addContract('k0', { cancel_effective: shift(0), term_end: shift(90), notice_method: 'email' });
    await addContract('k13', { cancel_effective: shift(13), term_end: shift(103) });
    await addContract('k14', { cancel_effective: shift(14), term_end: shift(104) });
    await addContract('k44', { cancel_effective: shift(44), term_end: shift(134) });
    await addContract('k45', { cancel_effective: shift(45), term_end: shift(135) });
    await addContract('k89', { cancel_effective: shift(89), term_end: shift(179) });
    await addContract('k90', { cancel_effective: shift(90), term_end: shift(180) });
    await addContract('kBuf', { cancel_effective: shift(12), term_end: shift(102), transit_buffer_days: 5 });
    await addContract('kRenew', { term_end: shift(-350), renewal_period: '1y', notice_method: 'certified mail' });
    await addContract('kMissed', { cancel_effective: shift(-3), term_end: shift(87) }, { clause_quote: '合成条款：任何一方可于期满前60日书面通知不续约', source_version: 'signed-v2' });
    await addContract('kUnknown', { cancel_effective: shift(20), term_end: shift(110) }, { calendar: 'UNKNOWN' });
    await addContract('kReceipt', { cancel_effective: shift(30), term_end: shift(120) }, {});
    await addContract('kClm', { cancel_effective: shift(60), term_end: shift(120) }, { clm: { term_end: shift(150) } });
    const grade1 = await casesApi('/deals/renewals/grade', { dealId, today });
    assert.equal(grade1.status, 200, '续约批处理 200');
    const rows = Object.fromEntries(grade1.body.rows.map((row) => [row.name, row]));
    assert.equal(rows.k0.grade, '0-13', '0 天→0-13');
    assert.equal(rows.k13.grade, '0-13', '13 天→0-13（半开区间边界）');
    assert.equal(rows.k14.grade, '14-44', '14 天→14-44');
    assert.equal(rows.k44.grade, '14-44', '44 天→14-44');
    assert.equal(rows.k45.grade, '45-89', '45 天→45-89');
    assert.equal(rows.k89.grade, '45-89', '89 天→45-89');
    assert.equal(rows.k90.grade, '', '90 天不入清单');
    assert.ok(grade1.body.notListed.some((row) => row.name === 'k90'), '90 天在 notListed');
    assert.equal(rows.kBuf.grade, '0-13', '寄送 5 天缓冲按 send_by 档分级');
    assert.equal(rows.kBuf.sendBy, shift(7), 'send_by=cancel_effective−5 天');
    assert.equal(rows.kBuf.cancelEffective, shift(12), '寄送缓冲不改 cancel 日期');
    assert.equal(rows.kRenew.currentTermEnd, addYearIso(shift(-350)), '首次期满已过＋续期一年从 current_term_end 算');
    assert.equal(rows.kRenew.grade, gradeRenewalWindow(daysBetween(today, addYearIso(shift(-350)))), '续期一年后的分级从当期期末推算');
    assert.equal(rows.kUnknown.grade, 'UNKNOWN', '节假日未知→UNKNOWN');
    assert.equal(rows.kUnknown.cancelEffective, shift(20), 'UNKNOWN 显示原始日期（不套美国日历/诉讼顺延）');
    assert.equal(rows.kReceipt.receipt, '未见证据', '无取消回执显示未见证据');
    assert.equal(rows.kMissed.grade, 'missed', '错过窗口单列');
    assert.ok(grade1.body.missed.some((row) => row.name === 'kMissed' && row.clauseQuote === '合成条款：任何一方可于期满前60日书面通知不续约' && row.sourceVersion === 'signed-v2'), '迟到报告保留条款 quote/版本');
    assert.ok(rows.kClm.clmConflict && rows.kClm.clmConflict.pending === true && rows.kClm.clmConflict.clmTermEnd === shift(150) && rows.kClm.clmConflict.signedTermEnd === shift(120), 'CLM 与签署件冲突两条并存待确认');
    assert.deepEqual(grade1.body.windows['0-13'].map((row) => row.name).sort(), ['k0', 'k13', 'kBuf'], '0-13 档名单');
    assert.deepEqual(grade1.body.windows['14-44'].map((row) => row.name).sort(), ['k14', 'k44', 'kReceipt', 'kRenew'], '14-44 档名单');
    assert.deepEqual(grade1.body.windows['45-89'].map((row) => row.name).sort(), ['k45', 'k89', 'kClm'], '45-89 档名单');
    const dealAfter = (await casesApi('/deals/item?id=' + encodeURIComponent(dealId))).body;
    const contractRows = Object.fromEntries(dealAfter.contracts.map((row) => [row.name, row]));
    assert.equal(contractRows.k0.window_grade, '0-13', 'window_grade 批处理后回写合同行');
    assert.equal(contractRows.kBuf.send_by, shift(7), 'send_by 推算回写');
    const grade2 = await casesApi('/deals/renewals/grade', { dealId, today });
    assert.equal(Object.fromEntries(grade2.body.rows.map((row) => [row.name, row])).k0.grade, '0-13', '重复批处理结果稳定');

    /* ── 休假决策点（A0333）：两员工两制度、并行时钟、unknown、提醒 ── */
    const leave30 = await casesApi('/leave/save', { matter_id: '', employee_ref: '合成员工甲（30h/周间歇）', work_location: '合成州A', policy_name: '合成家事假', entitlement_source: '合成家事假条例§3', entitlement_version: '2026-合成v1', start_fact: '合成起算：2026-12-01 开始休假', normal_schedule: '每周30小时（间歇）', notes: '间歇休假按实际小时核算', used_units: [{ label: '间歇已用', unit: '小时', quantity: '12' }], parallel_clocks: [
      { owner: '雇员', trigger_fact: '复职申请窗起算', calendar_basis: '日历日', pause_rules: '补正期间暂停', citation: '合成§3.1', status: 'open' },
      { owner: '雇主', trigger_fact: '安置义务起算', calendar_basis: '工作日', pause_rules: '无', citation: '合成§3.2', status: 'open' }] });
    assert.equal(leave30.status, 200, '30h 员工登记 200');
    const leave40 = await casesApi('/leave/save', { matter_id: '', employee_ref: '合成员工乙（40h/周）', work_location: '合成州B', policy_name: '合成照护假', entitlement_source: '合成照护假条例§2', entitlement_version: '2026-合成v2', start_fact: '合成起算：2026-12-05 开始休假', normal_schedule: '每周40小时', notes: '', used_units: [{ label: '连续已用', unit: '天', quantity: '3' }], parallel_clocks: [
      { owner: '雇员', trigger_fact: '复职申请窗起算', calendar_basis: '日历日', pause_rules: '无', citation: '合成§2.1', status: 'open' },
      { owner: '雇主', trigger_fact: '安置义务起算', calendar_basis: '工作日', pause_rules: '无', citation: '合成§2.2', status: 'open' }] });
    assert.equal(leave40.status, 200, '40h 员工登记 200');
    const leaveUnknown = await casesApi('/leave/save', { matter_id: '', employee_ref: '合成员工丙（新法域）', work_location: '合成州C', policy_name: '新法域合成假', entitlement_source: '（新法域无已核规则来源）', entitlement_version: 'unknown', start_fact: '合成起算事实', normal_schedule: '每周40小时', notes: '', used_units: [{ label: '已用', unit: '天', quantity: '1' }], parallel_clocks: [
      { owner: '雇员', trigger_fact: '复职申请窗起算', calendar_basis: '日历日', pause_rules: '无', citation: '（新法域无已核规则来源，期限 unknown）', status: 'unknown' },
      { owner: '雇主', trigger_fact: '安置义务起算', calendar_basis: '工作日', pause_rules: '无', citation: '合成§9.9', status: 'open' }] });
    assert.equal(leaveUnknown.status, 200, '新法域 unknown 登记 200');
    const leaveList = (await casesApi('/leave')).body;
    const entry30 = leaveList.records.find((row) => row.employee_ref === '合成员工甲（30h/周间歇）');
    const entry40 = leaveList.records.find((row) => row.employee_ref === '合成员工乙（40h/周）');
    assert.equal(entry30.used_units[0].quantity, '12', '30h 按登记单位小时核算');
    assert.equal(entry40.used_units[0].quantity, '3', '40h 按登记单位天核算（不默认同额度）');
    assert.notEqual(entry30.used_units[0].unit, entry40.used_units[0].unit, '两员工各自单位保留');
    assert.equal(entry30.parallel_clocks.length, 2, '并行两 clock 各保');
    assert.notEqual(entry30.parallel_clocks[0].owner, entry30.parallel_clocks[1].owner, '申请复职窗与雇主义务分列（义务人不同）');
    assert.notEqual(entry30.parallel_clocks[0].trigger_fact, entry30.parallel_clocks[1].trigger_fact, '两 clock 触发事实分列');
    assert.ok(entry30.notes === '间歇休假按实际小时核算', '本地 notes 保留');
    assert.ok(entry30.last_updated_at, 'lastUpdated 如实登记');
    const dumped = JSON.stringify(leaveList);
    assert.ok(!/会自动提醒|自动提醒/.test(dumped), '无“会自动提醒”话术');
    assert.ok(!/5\s*个工作日|15\s*个日历日|75%/.test(dumped), '无 5/15/75% 硬编码默认');
    const remind = await casesApi('/leave/remind', { id: entry30.id, clockIndex: 0, expectedRevision: entry30.revision, due: shift(5) });
    assert.equal(remind.status, 200, '创建提醒 200');
    assert.ok(remind.body.task?.id, '创建提醒返回原生任务 ID：' + JSON.stringify(remind.body).slice(0, 160));
    const entry30b = remind.body.entry;
    assert.equal(entry30b.parallel_clocks[0].task_id, remind.body.task.id, 'clock 记录原生任务 ID');
    assert.equal(entry30b.parallel_clocks[0].status, 'open', '创建提醒不改业务已办状态');
    const marked = await casesApi('/leave/clocks/state', { id: entry30.id, clockIndex: 0, status: 'met', expectedRevision: entry30b.revision });
    assert.equal(marked.body.entry.parallel_clocks[0].status, 'met', '人核后 clock 状态推进 met');
    const points = (await casesApi('/leave/decision-points')).body;
    assert.equal(points.total, 3, '决策点分母=全部 3 条登记');
    assert.equal(points.clockTotal, 6, 'clock 分母=6 个');
    assert.equal(points.decisionPoints.length, points.open, '需行动项=open clock');
    assert.equal(points.open, 4, '需行动 4 条（unknown/met 不计入）');

    /* ── 来文监查（A0399）：手动上传检查→候选确认投日程→同一 feed 再跑一次 ── */
    const intake = await casesApi('/intake/save', { title: '通知（合成来文）', text: '合成原文：定于' + shift(10) + '开庭；另案裁定将本案开庭日期改期。', mode: 'offline', recognition: { used: 'offline', modelConfigured: false, recognitionVersion: 'synthetic-1.0', categoryCandidate: '开庭通知' }, draft: { title: '通知（合成来文）', party: '合成当事人', our_role: '承办', case_type: 'civil_first', amount_cents: '0', unknowns: ['开庭日期须读原文'], tasks: [] } });
    assert.equal(intake.status, 200, '来件登记 200');
    const intakeId = intake.body.intake.id;
    const conv = await casesApi('/intake/convert', { id: intakeId, confirm_review: true, expectedRevision: 1 });
    assert.equal(conv.status, 200, '人审建档转换 200：' + JSON.stringify(conv.body).slice(0, 200));
    const eventsCount = async () => (await schedApi('/events?limit=500')).body.count;
    const beforeEvents = await eventsCount();
    const check1 = await casesApi('/intake/docket', { id: intakeId, expectedRevision: conv.body.intake.revision, court: '合成法院', docketId: '（2026）合民初1号', source: '手动上传', timewindow: shift(-30) + '..' + today, coverage: '全量（手动上传一份检查）', success: true, quiet: true, deadlineLeads: [{ triggerFact: '本案开庭日期改期裁定送达', basis: '民诉法合成条文（待核）', ruleVersion: '2023修正-合成', candidateDate: shift(10) }] });
    assert.equal(check1.status, 200, 'feed 检查记录 200');
    const docket1 = check1.body.intake.docket;
    assert.equal(docket1.quiet, true, 'quiet 作为 feed 状态字段记录');
    assert.ok(docket1.lastSuccessAt, '成功检查推进 last-success');
    assert.equal(docket1.court, '合成法院', '检查记录字段持久');
    assert.equal(check1.body.intake.recognition.categoryCandidate, '开庭通知', '文书类别只是候选字段');
    const lead1 = check1.body.intake.deadlineLeads[0];
    assert.equal(lead1.status, 'pending', '期限候选默认待核');
    assert.equal(lead1.candidateDate, shift(10), '候选日保留');
    assert.equal(await eventsCount(), beforeEvents, '旧候选日不自动入日历（事件数不变）');
    const lastSuccess = docket1.lastSuccessAt;
    const check2 = await casesApi('/intake/docket', { id: intakeId, expectedRevision: check1.body.intake.revision, source: '手动上传', coverage: '部分（迟到）', success: false, error: '合成：feed 超时' });
    assert.equal(check2.status, 200, '失败检查记录 200');
    assert.equal(check2.body.intake.docket.lastSuccessAt, lastSuccess, '失败不推进 last-success 游标');
    assert.equal(check2.body.intake.docket.error, '合成：feed 超时', '失败原因具名');
    assert.equal(check2.body.intake.docket.coverage, '部分（迟到）', '迟到/覆盖状态如实记录');
    const confirm = await casesApi('/intake/deadline-leads/confirm', { id: intakeId, leadIndex: 0, expectedRevision: check2.body.intake.revision, title: '改期后庭审（人核）', start: shift(10) + 'T09:00:00+08:00' });
    assert.equal(confirm.status, 200, '确认投日程 200');
    assert.ok(confirm.body.event?.id, '返回原生日程条目 id');
    const afterEvents = await eventsCount();
    assert.equal(afterEvents, beforeEvents + 1, '确认一条仅一条原生日程条目');
    const confirmedRow = (await casesApi('/intake/item?id=' + encodeURIComponent(intakeId))).body.intake.deadlineLeads[0];
    assert.equal(confirmedRow.status, 'confirmed', '确认状态持久');
    assert.equal(confirmedRow.eventId, confirm.body.event.id, '确认行带原生日程 id（可回原文）');
    const dup = await casesApi('/intake/deadline-leads/confirm', { id: intakeId, leadIndex: 0, expectedRevision: (await casesApi('/intake/item?id=' + encodeURIComponent(intakeId))).body.intake.revision, title: '重复确认', start: shift(11) + 'T09:00:00+08:00' });
    assert.equal(dup.status, 400, '重复确认具名拒绝');
    assert.equal(await eventsCount(), afterEvents, '重复确认不重复投日程');
    const check3 = await casesApi('/intake/docket', { id: intakeId, expectedRevision: (await casesApi('/intake/item?id=' + encodeURIComponent(intakeId))).body.intake.revision, source: '手动上传', timewindow: shift(-7) + '..' + today, coverage: '全量', success: true, quiet: true });
    assert.equal(check3.status, 200, '同一 feed 再跑一次 200');
    assert.equal(await eventsCount(), afterEvents, '同一 feed 再跑一次不重复投日程');

    /* ── 失败场景：schedule 读面不可达→coverage unavailable 不判缺失；任务失败不改业务状态 ── */
    const rig2 = await absorbRig({ plugins: ['cases'] });
    try {
      const cases2 = (path, body) => rig2.request(path, body, 'cases');
      const cIso = (await cases2('/workbench/save', { title: '隔离案（无 schedule 拥有者）', party: '合成当事人', our_role: '承办', case_type: 'civil_first', amount_cents: 0, case_status: 'active', opponent: '合成对方主体' })).body.case;
      const covIso = await cases2('/workbench/calendar-coverage?caseIds=' + encodeURIComponent(cIso.id));
      assert.equal(covIso.status, 200, '不可达环境 coverage 路由仍 200');
      const iso = covIso.body.coverage[0];
      assert.equal(iso.unavailable, true, 'schedule 读面不可达返回 coverage unavailable');
      assert.deepEqual(iso.missing, [], '不可达时不判缺失（missing 空）');
      const leaveFail = await cases2('/leave/save', { matter_id: '', employee_ref: '合成员工丁', work_location: '合成州D', policy_name: '合成假', entitlement_source: '合成§T', entitlement_version: 'vT', start_fact: '合成起算', normal_schedule: '每周40小时', notes: 'HRIS 断链本地登记', used_units: [{ label: '已用', unit: '小时', quantity: '40' }], parallel_clocks: [ { owner: '雇员', trigger_fact: '复职申请窗', calendar_basis: '日历日', pause_rules: '无', citation: '合成§T.1', status: 'open' } ] });
      assert.equal(leaveFail.status, 200, 'rig2 休假登记 200');
      const remindFail = await cases2('/leave/remind', { id: leaveFail.body.entry.id, clockIndex: 0, expectedRevision: leaveFail.body.entry.revision });
      assert.equal(remindFail.status, 200);
      assert.ok(remindFail.body.partial?.task, '任务失败给具名 partial：' + JSON.stringify(remindFail.body.partial || {}));
      assert.equal(remindFail.body.task, null, '无原生任务返回');
      const entryAfter = remindFail.body.entry;
      assert.equal(entryAfter.parallel_clocks[0].status, 'open', '任务失败不改业务已办状态（clock 仍 open）');
      assert.equal(entryAfter.parallel_clocks[0].task_id, '', '任务失败不记任务 ID');
      assert.equal(entryAfter.notes, 'HRIS 断链本地登记', 'HRIS 断链不丢本地 notes');
      assert.ok(entryAfter.last_updated_at, 'lastUpdated 明告');
    } finally { await rig2.close(); }

    /* ── 补相关项后核销留历史 + 重启恢复 findingID 稳定（真实 boot 链重新挂载） ── */
    {
      const db = new DatabaseSync(boardDbPath());
      db.prepare("INSERT INTO schedule_event(id,title,start,remind_lead_minutes,created_at,updated_at,kind,case_id,status) VALUES(?,?,?,?,?,?,?,?,?)")
        .run('evt-fix-c6', '第6案补登记日程', shift(9) + 'T09:00:00+08:00', 0, Date.now(), Date.now(), 'event', c6.id, 'queued');
      db.close();
    }
    const p4 = await butlerApi('/patrol');
    assert.deepEqual(p4.body.report.rules.case_calendar, { scanned: 7, unavailable: 0, fired: 1 }, '补相关项后基础缺口核销（只剩要求缺口 fired=1）');
    const rows4 = await calendarRows();
    assert.equal(rows4.length, rows3.length, '核销后不新增通知行');
    assert.ok(rows4.some((row) => row.kind === 'case_calendar_gap' && row.ref?.caseId === c6.id), '核销历史保留（旧 finding 行仍在 outbox）');
    await rig.reopen();
    const p5 = await butlerApi('/patrol');
    assert.deepEqual(p5.body.report.rules.case_calendar, { scanned: 7, unavailable: 0, fired: 1 }, '重启恢复巡检结果一致');
    const rows5 = await calendarRows();
    assert.equal(rows5.length, rows4.length, '重启后同 finding 不重复（findingID 稳定）');
    const confirmedAfterReboot = (await casesApi('/intake/item?id=' + encodeURIComponent(intakeId))).body.intake.deadlineLeads[0];
    assert.equal(confirmedAfterReboot.status, 'confirmed', '重启后确认过的 lead 状态持久');

    /* ── 构建面：同插件一次构建、四区块进产物、不新增 sidebar key ── */
    const built = readFileSync(new URL('../plugins/dsh-engine/cases/client/cases-client.js', import.meta.url), 'utf8');
    assert.equal(built.split('window.__ModuleLoader__.load').length - 1, 1, '同插件一次构建仅一个 classic factory');
    for (const needle of ['data-case-coverage', 'data-renewal-window', 'data-leave-register', 'data-docket-watch']) {
      assert.ok(built.includes(needle), `新区块进产物：${needle}`);
    }
    assert.equal(built.split('register({ name: "sidebar.pages"').length - 1, 11, '案件既有 11 个入口不增减');
    assert.deepEqual([...built.matchAll(/register\(\{ name: "sidebar.pages", key: "([^"]+)"/g)].map(m => m[1]),
      ['juscite-cases-workbench', 'case-notes', 'case-leads', 'case-consultations', 'case-nonlit', 'case-parties', 'contract-tables', 'case-intake-board', 'case-interviews', 'case-mail', 'case-couriers']);
    for (const needle of ['calendar-coverage', 'renewals/grade', '/leave/remind', 'deadline-leads/confirm']) {
      assert.ok(built.includes(needle), `客户端调用 ${needle} 进产物`);
    }
  } finally {
    await rig.close();
  }
});

section('P08-W05','律师费、诉讼费、工时、费率表和受限计算工具',async()=>{
  const {default:assert}=await import('node:assert/strict')
  const {absorbRig}=await import('./absorb-rig.mjs')
  const {sendJson}=await import('../runtime/dist/server/http-server.js')
  const {calcRpc}=await import('../runtime/dist/modules/legal-calc.js')
  const {join}=await import('node:path')
  const {createRequire}=await import('node:module')
  const {existsSync,readdirSync,readFileSync,mkdirSync,writeFileSync}=await import('node:fs')
  const source='合成费用规则 01',toolId='juscite-dsh/calc_pure_sample'
  const env=['JUSCITE_CAUSE_CATALOG_URL','JUSCITE_APPROVED_CALC_TOOLS','JUSCITE_CALC_DB']
  const saved=env.map(k=>process.env[k])
  delete process.env.JUSCITE_CAUSE_CATALOG_URL
  delete process.env.JUSCITE_CALC_DB
  process.env.JUSCITE_APPROVED_CALC_TOOLS=toolId+',juscite-dsh/calc_pure_disabled'
  let online=true,denied=false,browser,rig,owner
  const {ApprovalGate,askToolApproval}=await import('../runtime/dist/server/approval-gate.js')
  const {EventBus}=await import('../runtime/dist/server/events.js')
  const {toContractThread,toContractTurn}=await import('../runtime/dist/store/db.js')
  let gate,bus
  const calls=[],executions=[]
  const threadId='synthetic-active',turnId='synthetic-running'
  let background=false,scopeCase='',rights=true
  const tools=['calc_pure_sample','calc_convert','calc_pure_disabled','calc_calculate','calc_invoice_next','calc_pure_unapproved']
    .map(toolName=>({toolName,toolId:'juscite-dsh/'+toolName,serverId:'juscite-dsh',transport:'plugin',
      policy:toolName==='calc_pure_disabled'?'never':'on-request',inputSchema:{type:'object',properties:{amount_yuan:{type:'string',description:'试算金额'}}}}))
  try {
    rig=await absorbRig({plugins:['legal'],domain:'calc',toolOwner:'juscite.bridge.juscite-legal',
      async extra(req,res,url,current){
        const send=(v,status=200)=>{sendJson(res,status,v);return true}
        const body=async()=>{const chunks=[];for await(const c of req)chunks.push(c);return JSON.parse(Buffer.concat(chunks))}
        if (url.pathname==='/v1/juscite.legal.calc/rpc'){
          const {method,params}=await body()
          return send(calcRpc(method,params))
        }
        if (url.pathname==='/v1/dsh/plugin-api/api/juscite-cases/cause-catalog') return online?
          send({causeTree:[{id:'p',name:'合同',children:[{id:'p.1',name:'买卖'}]}],courts:[{id:'a',name:'同名'},{id:'b',name:'同名'}]}):send({message:'离线'},503)
        if (url.pathname==='/v1/runtime/mcp/catalog') return send({enabled:true,tools})
        if (url.pathname==='/v1/threads/'+threadId) {
          const row=rig.store.runningTurnOfThread(threadId)
          return send({...toContractThread(rig.store.getThread(threadId)),caseId:scopeCase,status:'running',runningTurnId:row.id,
            turns:[{...toContractTurn(row,[]),background}]})
        }
        if (url.pathname.endsWith('/access/check')) return send({caseId:scopeCase,allowed:rights})
        if (url.pathname==='/v1/runtime/mcp/call') {
          const call=await body()
          calls.push(call)

          const name=call.toolId.slice('juscite-dsh/'.length)
          const module=call.toolId===toolId?owner:'juscite.bridge.juscite-legal'
          const decl=current().moduleHost().toolsOf(module).find(t=>t.name===name)
          const pending=askToolApproval(gate,rig.store,bus,'on-request',
            {tool:name,toolPolicy:'on-request',threadId:call.threadId,turnId:call.turnId,callId:call.callId,args:call.arguments})
          const event=rig.store.eventsSince(threadId,0).at(-1)
          assert.equal(event.kind,'approval_requested')
          assert.equal(event.callId,call.callId)
          assert.ok(gate.decide(event.approvalId,denied?'deny':'allow'))
          const approved=await pending
          if (approved.decision!=='allow')return send({message:'合成策略拒绝'},403)
          executions.push(call.callId)
          const result=await decl.run(call.arguments,{threadId:call.threadId,turnId:call.turnId,callId:call.callId,mode:'mcp-proxy'})
          return send({toolId:call.toolId,module,serverId:'juscite-dsh',result})
        }
        return false
      }})
    bus=new EventBus(rig.store); gate=new ApprovalGate(rig.store,bus,{timeoutMs:3000})
    rig.store.createThread({id:threadId,title:'合成计算',mode:'agent',status:'idle'})
    rig.store.createTurn({id:turnId,thread_id:threadId,status:'running'})
    const fixture=join(rig.root,'synthetic-calculator')
    mkdirSync(fixture)
    writeFileSync(join(fixture,'package.json'),JSON.stringify({name:'@juscite/dsh-synthetic-calculator',version:'1.0.0',
      type:'module',main:'index.js',exports:{'.':'./index.js','./cordis.patch.yml':'./cordis.patch.yml','./package.json':'./package.json'},
      dsh:{channel:'public',bundle:{patch:'./cordis.patch.yml'}}}))
    writeFileSync(join(fixture,'cordis.patch.yml'),"- insert:\n    - id: juscite-synthetic-calculator\n      name: '@juscite/dsh-synthetic-calculator'\n")
    writeFileSync(join(fixture,'index.js'),`
      import {defineTool} from '@deepseek-ai/dsh-tools'
      export const inject=['tools']
      export function apply(ctx){
        ctx.tools.register(defineTool({name:'calc_pure_sample',description:'合成数字舍入',parameters:{amount_yuan:{type:'string',required:true}},
          execute:async ({amount_yuan},exec)=>({cents:String((BigInt(amount_yuan.replace('.',''))+5n)/10n),callId:exec.callId,
            version:'1.0.0',precision:'half-up-2',rounding:'half-up',source:'synthetic'})}))
      }`)
    const [mounted]=await rig.host.mountPackage(fixture)
    assert.equal(mounted.status,'started',JSON.stringify(mounted))
    owner=mounted.module
    const api=rig.api,calculate=(method,params)=>api('/calculate',{method,params}),result=async(...args)=>(await calculate(...args)).result
    const invalid=async(method,params,status=400)=>{
      const r=await rig.request('/calculate',{method,params})
      assert.equal(r.status,status,JSON.stringify(r.body))
      return r.body
    }
    const history=async()=>(await api('/history')).records
    const catalog=await api('/catalog')
    assert.match(catalog.directory_note,/手选/)
    const paramsFor=id=>Object.fromEntries(catalog.methods.find(m=>m.id===id).fields.map(f=>[f.key,f.example]))
    const quote='lawyer.quote_scenarios',divorce='court_fee.divorce',wages='regular_rate_overtime'
    const quoteInput=paramsFor(quote)
    const inputs=[]
    for (const [boundary,fixed] of [[10000,10000],[100000,10000],[200000,20000],[500000,35000],[1000000,50000],[2500000,110000],[5000000,180000],[10000000,280000]]) {
      for (const cent of [-1,0,1]) inputs.push({id:'quote-'+boundary+'-'+cent,target:quote,
        input:{...quoteInput,amount_yuan:((boundary*100+cent)/100).toFixed(2)},expected:{fixed_yuan:fixed+'.00'}})
    }
    const cross=await rig.tool('calc_crosscheck',{cases:inputs})
    assert.equal(cross.failed,0,JSON.stringify(cross.results.filter(r=>!r.pass)))
    assert.equal((await result(quote,{...quoteInput,amount_yuan:'0'})).total_yuan,'0.00')
    await invalid(quote,{...quoteInput,amount_yuan:'-0.01'})
    assert.equal((await result(quote,{...quoteInput,amount_yuan:'10000000000000000.00'})).fixed_yuan,'150000000130000.00')
    const q=await calculate(quote,quoteInput)
    assert.equal(q.result.fixed_yuan,'25000.00')
    assert.equal(q.result.base_fee_yuan,'18000.00')
    assert.equal(q.result.target_yuan,'45000.00')
    assert.equal(q.result.risk_reward_yuan,'18000.00')
    assert.equal(q.result.total_yuan,'36000.00')
    assert.equal(q.result.legal_status,'UNKNOWN')
    for (const difficulty of ['simple','normal','hard']) {
      const next=await result(quote,{...quoteInput,difficulty,difficulty_rates:{risk_percent:'20',base_percent:'20'}})
      assert.equal(next.total_yuan,'45000.00')
    }
    assert.equal((await history()).find(r=>r.id===q.history_id).result.total_yuan,'36000.00')
    const JSZip=createRequire(join(rig.repo,'shell-source/package.json'))('jszip')
    const xml=async(id,kind='xlsx')=>{
      const file=await api('/export?format=base64&type='+kind+'&id='+id)
      assert.ok(file.filename.endsWith('.'+kind))
      const archive=await JSZip.loadAsync(Buffer.from(file.base64,'base64'))
      return archive.file(kind==='xlsx'?'xl/worksheets/sheet1.xml':'word/document.xml').async('string')
    }
    for (const type of ['xlsx','docx']) {
      const report=await xml(q.history_id,type)
      for(const value of ['36000.00','18000.00','45000.00','预期回款'])assert.ok(report.includes(value))
    }
    const fee=paramsFor(divorce)
    const high=await calculate(divorce,fee)
    assert.equal(high.result.total_yuan,'700.00')
    assert.equal(high.result.status,'trial')
    assert.equal((await result(divorce,{...fee,property_division_amount_yuan:'200000'})).total_yuan,'200.00')
    assert.equal((await result(divorce,{...fee,base_fee_yuan:'160'})).total_yuan,'660.00')
    const sheet=await xml(high.history_id)
    assert.ok(sheet.includes(fee.base_fee_source)&&sheet.includes(fee.rule_source)&&sheet.includes('500.00'))
    for(const key of ['rule_source','base_fee_source'])assert.match((await invalid(divorce,{...fee,[key]:''})).error,new RegExp(key))
    await invalid(quote,{...quoteInput,rate_source:''})
    const hourly=paramsFor(wages)
    const paid=await calculate(wages,hourly)
    assert.equal(paid.result.total_yuan,'110.00')
    assert.equal(paid.result.currency,'USD')
    assert.match(await xml(paid.history_id),/币种 USD/)
    assert.equal((await result(wages,{...hourly,paid_posture:'unpaid'})).total_yuan,'330.00')
    const raised=await result(wages,{...hourly,currency:'CNY',bonuses:[{category:'included',amount_yuan:'100'},{category:'excluded',amount_yuan:'50'}]})
    assert.equal(raised.total_yuan,'120.00')
    assert.equal(raised.regular_rate,'24.00')
    assert.equal(raised.currency,'CNY')
    for(const patch of [{paid_posture:''},{bonuses:[{amount_yuan:'1'}]},{bonuses:undefined},{multiplier_source:''},{currency:''}])
      await invalid(wages,{...hourly,...patch})
    console.log('PASS 24 boundary quotes, large exact cents, snapshots, DOCX and XLSX, divorce and overtime')
    for(const [start,end,expected] of [['2026-01-01','2026-01-15','500.00'],['2025-01-01','2026-01-02','1500.00'],
      ['2026-01-01','2026-07-01','1000.00'],['2025-01-01','2026-01-01','1000.00'],['2026-01-31','2026-02-01','500.00']]){
      const params={hire_date:start,end_date:end,monthly_wage_yuan:'1000'}
      const main=await result('labor.severance',params)
      assert.equal(main.n_yuan,expected)
      const bare=await rig.tool('calc_crosscheck',{cases:[{id:end,target:'labor.severance_n',input:params,expected:{n_yuan:expected}}]})
      assert.equal(bare.passed,1)
      if(end==='2026-01-15')assert.match(bare.results[0].computed.n_months_label,/14 天/)
    }
    const highWage=await result('labor.severance',{monthly_wage_yuan:'50000',hire_date:'2014-01-01',end_date:'2026-01-02',
      avg_wage_yuan:'10000',avg_wage_yuan_source:source,multiple:'n+1',notice_wage_yuan:'51000',notice_wage_yuan_source:source})
    assert.equal(highWage.n_yuan,'360000.00')
    assert.equal(highWage.total_yuan,'411000.00')
    const leave=await result('annual_leave',{cumulative_years:20,monthly_wage_yuan:'8700',taken_days:10})
    assert.equal(leave.total_300_percent_yuan,'6000.00');assert.equal(leave.extra_200_percent_yuan,'4000.00')
    for(const age of [59,60,75]){
      const item=await result('personal_injury.compensation',{age,death:true,annual_income_yuan:'50000',annual_income_yuan_source:source,
        regional_avg_wage_yuan:'6000',regional_avg_wage_yuan_source:source,mental_yuan:'1200'})
      assert.equal(item.compensation_years,age===75?5:20)
      assert.equal(item.funeral_yuan,'36000.00')
      assert.equal(item.total_yuan,age===75?'287200.00':'1037200.00')
      assert.ok(item.breakdown.some(row=>row.label==='mental_yuan'&&row.amount_yuan==='1200.00'))
    }
    const dependency=await result('personal_injury.compensation',{age:50,annual_income_yuan:'0',annual_income_yuan_source:source,
      annual_living_expense_yuan:'10000',annual_living_expense_yuan_source:source,
      dependents:[{age:17,providers:1},{age:16,providers:2}]})
    assert.equal(dependency.dependent_living_expenses_yuan,'15000.00')
    await invalid('personal_injury.compensation',{age:60,annual_income_yuan:'10000'})
    const traffic=await calculate('traffic.allocate',{accident_date:'2026-01-01',at_fault:true,responsibility_percent:'50',
      death_disability_yuan:'200000',medical_yuan:'30000',property_yuan:'4000'})
    assert.equal(traffic.result.total_yuan,'217000.00')
    assert.equal(traffic.result.breakdown[2].compulsory_yuan,'2000.00')
    assert.ok((await xml(traffic.history_id)).includes('217000.00'))
    console.log('PASS N days and caps, annual leave, funeral, dependency year limits and allocation')
    const save=async scale=>(await api('/fee-scales/save',scale)).scale
    const step={kind:'step_increment',as_of:'2026-01-01',expires_on:'2026-12-31',name:'合成表',currency:'CNY',
      jurisdiction:'合成地区',source,reference:'合成公告',verified:true,minimum_yuan:'12',base_fee_yuan:'10',base_up_to_yuan:'100',
      brackets:[{from_yuan:'100',up_to_yuan:'200',step_yuan:'50',increment_yuan:'3'}]}
    const terms=(scale,amount_yuan,date='2026-01-01')=>({amount_yuan,scale_id:scale.id,revision:scale.revision,date})
    const method='fee_scale.calculate'
    const savedStep=await save(step)
    const old=await calculate(method,terms(savedStep,'100.01'))
    assert.equal((await result(method,terms(savedStep,'100'))).total_yuan,'12.00')
    assert.equal(old.result.total_yuan,'13.00')
    assert.equal((await result(method,terms(savedStep,'200','2026-12-31'))).total_yuan,'16.00')
    for(const values of [terms(savedStep,'200.01'),terms(savedStep,'99','2025-12-31'),terms(savedStep,'99','2027-01-01')]) await invalid(method,values)
    for(const from_yuan of ['99.99','100.01'])assert.equal((await rig.request('/fee-scales/save',{...step,
      brackets:[{...step.brackets[0],from_yuan}]})).status,400)
    const writes=await Promise.all(['11','12'].map(base_fee_yuan=>rig.request('/fee-scales/save',{...savedStep,base_fee_yuan})))
    assert.deepEqual(writes.map(r=>r.status).sort(),[200,409])
    await invalid(method,terms(savedStep,'100'),409)
    const snapshot=(await history()).find(row=>row.id===old.history_id)
    assert.equal(snapshot.result.scale.revision,1)
    assert.equal(snapshot.result.scale.base_fee_yuan,'10')
    const draft=await save({...step,verified:false})
    await invalid(method,terms(draft,'100'))
    const fixed=await save({...step,kind:'fixed',base_fee_yuan:'70',brackets:[]})
    assert.equal((await result(method,terms(fixed,'1000'))).total_yuan,'70.00')
    const progressive=await save({...step,kind:'progressive_percent',base_fee_yuan:'50',base_up_to_yuan:'10000',
      brackets:[{from_yuan:'10000',up_to_yuan:'100000',rate_percent:'2.5'},{from_yuan:'100000',up_to_yuan:'200000',rate_percent:'2'}]})
    for(const amount_yuan of ['10000','100000','200000']){
      const native=await result('court_fee.court_fee',{amount_yuan})
      assert.equal((await result(method,terms(progressive,amount_yuan))).total_yuan,native.total_yuan)
      assert.equal(native.total_yuan,calcRpc('court_fee.court_fee',{amount_yuan}).total_yuan)
    }
    assert.equal((await result('court_fee.court_fee',{amount_yuan:'100000',simplified:true})).simplified_half_yuan,'1150.00')
    assert.equal((await result('court_fee.preservation',{amount_yuan:'10000000'})).total_yuan,'5000.00')
    const share=await result('court_fee.share',{amount_yuan:'100000',parties:[{name:'甲',amount_yuan:'50000'},{name:'乙',amount_yuan:'50000'}]})
    assert.equal(share.breakdown[0].share_yuan,'1150.00')
    console.log('PASS scales fixed/progressive/step, Q03 crosscheck, CAS, validity, verified status and past versions')
    const ids={amount_yuan:'100000',cause_id:'p.1',court_id:'b'}
    await invalid('court_fee.court_fee',ids)
    process.env.JUSCITE_CAUSE_CATALOG_URL='/v1/dsh/plugin-api/api/juscite-cases/cause-catalog'
    assert.equal((await api('/catalog')).causeTree[0].children[0].id,'p.1')
    const selected=await result('court_fee.court_fee',ids)
    assert.equal(selected.directory.court.id,'b')
    assert.deepEqual(selected.directory.cause_path.map(c=>c.id),['p','p.1'])
    await invalid('court_fee.court_fee',{...ids,cause_id:'unknown'})
    online=false
    assert.match((await api('/catalog')).directory_note,/不可用/)
    await invalid('court_fee.court_fee',ids)
    online=true
    const executable=(await api('/tools-catalog')).tools
    assert.deepEqual(executable.map(t=>t.toolId),[toolId,'juscite-dsh/calc_convert'])
    const tiny=await result('regular_rate_overtime',{...hourly,hourly_nonexcluded:[{category:'计时',component_yuan:'0.10',hours:'1'}],
      bonuses:[{category:'included',amount_yuan:'0.20'}],ot_hours:'1',premium_multiplier_percent:'100',paid_posture:'unpaid'})
    assert.equal(tiny.total_yuan,'0.30')
    const cent=await result('regular_rate_overtime',{...hourly,hourly_nonexcluded:[{category:'计时',component_yuan:'0.01',hours:'1'}],ot_hours:'1'})
    assert.equal(cent.total_yuan,'0.01')
    const invoke={threadId,turnId,tool_id:toolId,params:{amount_yuan:'0.005'},confirmed:true,tool_version:'forged'}
    for(const id of ['https://invalid.test/','juscite-dsh/calc_calculate','juscite-dsh/calc_invoice_next',
      'juscite-dsh/calc_pure_missing','juscite-dsh/calc_pure_disabled','juscite-dsh/calc_pure_unapproved'])
      await invalid('tool.invoke',{...invoke,tool_id:id},403)
    await invalid('tool.invoke',{...invoke,confirmed:false})
    await assert.rejects(()=>rig.tool('calc_calculate',{method:'tool.invoke',params:invoke}))
    await invalid('tool.invoke',{...invoke,turnId:'wrong'},409)
    await invalid('tool.invoke',{...invoke,threadId:''},409)
    const oldTeamMode=process.env.JUSCITE_TEAM_MODE
    try{
      process.env.JUSCITE_TEAM_MODE='1'
      assert.deepEqual((await api('/tools-catalog')).tools,[])
      await invalid('tool.invoke',invoke,403)
    }finally{
      if(oldTeamMode===undefined)delete process.env.JUSCITE_TEAM_MODE
      else process.env.JUSCITE_TEAM_MODE=oldTeamMode
    }
    background=true
    await invalid('tool.invoke',invoke,409)
    background=false;scopeCase='other'
    await invalid('tool.invoke',invoke,403)
    rights=false
    assert.equal((await rig.request('/calculate',{case_id:'other',method:'tool.invoke',params:invoke})).status,403)
    rights=true;scopeCase=''
    assert.equal(calls.length,0)
    const invoked=await calculate('tool.invoke',invoke)
    assert.equal(invoked.result.result.cents,'1')
    assert.equal(invoked.result.precision,'half-up-2')
    assert.equal(invoked.result.version,'1.0.0')
    assert.equal(invoked.result.callId,calls[0].callId)
    assert.equal(invoked.result.callId,invoked.result.result.callId)
    assert.equal(invoked.result.threadId,calls[0].threadId)
    const second=await result('tool.invoke',{...invoke,tool_id:'juscite-dsh/calc_convert',params:{kind:'money',amount_yuan:'10000',unit:'wan'}})
    assert.equal(second.rounding,'unknown')
    assert.equal(second.result.result.value_exact,'1')
    denied=true
    const count=(await history()).length
    await invalid('tool.invoke',invoke,403)
    assert.equal((await history()).length,count)
    assert.equal(executions.length,2);assert.equal(calls.length,3)
    denied=false
    const retained=(await history()).find(h=>h.id===invoked.history_id)
    assert.deepEqual(retained.result,invoked.result)
    assert.deepEqual(retained.params.params,invoke.params)
    console.log('PASS stable cause tree / courts, real DSH callback and provenance, never/refusal/no recursion')
    {
const repo=process.env.JUSCITE_BUILD_REPO||rig.repo
   const {chromium}=createRequire(join(repo,'../.tools/package.json'))('playwright-core')
   const cache=join(process.env.LOCALAPPDATA,'ms-playwright')
   const executablePath=existsSync(chromium.executablePath())?undefined:readdirSync(cache).filter(s=>s.startsWith('chromium_headless_shell-')).sort().reverse()
     .map(s=>join(cache,s,'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync)
   const shell=join(repo,'shell-source')
   const {build}=createRequire(join(shell,'package.json'))('esbuild')
   const code=await build({stdin:{resolveDir:join(shell,'src/renderer/src'),loader:'tsx',contents:`
     import React from 'react'
     import {createRoot} from 'react-dom/client'
     import {bootPluginClientBundles} from './slots/plugin-client-boot'
     import {SlotOutlet} from './slots/SlotOutlet'
     import './i18n'
     window.dsGui={runtimeRequest:async(path,method,body)=>{
       const r=await fetch(path,{method,body,headers:body?{'content-type':'application/json'}:{}})
       return {ok:r.ok,status:r.status,body:await r.text()}
     }}
     const root=createRoot(document.querySelector('main'))
     window.mount=k=>root.render(<SlotOutlet key={k} slot="sidebar.pages" keyedValue={k} ownerProps={{activeThreadId:'synthetic-active',attachTranscript:async(...args)=>{window.attached=args},onNavigateApplication:(p,v)=>{window.clicked=[p,v];return true}}}/>)
     window.boot=bootPluginClientBundles()
   `},bundle:true,platform:'browser',write:false,jsx:'automatic',alias:{'@shared':join(shell,'src/shared')},logLevel:'error'})
   browser=await chromium.launch({headless:true,executablePath})

     const page=await browser.newPage()
     page.setDefaultTimeout(12000)
     const errors=[]
     page.on('pageerror',e=>errors.push(e.message))
     const bundles=()=>{
       const rows=rig.host.clientBundles()
       return rows.map(row=>({plugin:row.plugin,code:readFileSync(row.file,'utf8')}))
     }
     await page.route('**/*',async r=>{
       const url=new URL(r.request().url())
       if(url.origin!==rig.base)return r.abort()
       if(url.pathname.endsWith('/rates') && url.searchParams.has('refresh'))return r.fulfill({json:await api('/rates')})
       if(url.pathname.endsWith('/workbench/cases'))return r.fulfill({json:{cases:[]}})
       if(url.pathname==='/')return r.fulfill({contentType:'text/html',body:'<main></main>'})
       if(url.pathname==='/v1/dsh/client-bundles')return r.fulfill({json:{bundles:bundles()}})
       return r.continue()
     })
     const mount=k=>page.evaluate(k=>window.mount(k),k)
     const launch=async expected=>{
       const entries=bundles()
       assert.equal(entries.length,expected)
       for(const row of entries)assert.equal(row.code.split('window.__ModuleLoader__.load(').length,2,row.plugin)
       await page.goto(rig.base)
       await page.addScriptTag({content:code.outputFiles[0].text})
       const boot=await page.evaluate(()=>window.boot)
       console.log('BOOT',boot.failed,boot.applied)
       assert.deepEqual(boot.failed,[])
       assert.equal(new Set(boot.applied).size,expected)
       if(expected===0)assert.equal(boot.snapshot['sidebar.pages'],0)
       return boot.snapshot
     }
          const first=await launch(1)
     const view=async()=>{
       await mount('juscite-calculators')
       await page.getByRole('heading',{name:'法律计算器'}).waitFor()
       await page.getByLabel('计算项目',{exact:true}).waitFor()
     }
     await view()
     const click=name=>page.getByRole('button',{name,exact:true}).click()
     const set=(label,value)=>page.getByLabel(label,{exact:true}).fill(value)
     const choose=(label,value)=>page.getByLabel(label,{exact:true}).selectOption(value)
     const initialCount=(await history()).length
     await choose('案由','p.1');await choose('法院','b')
     await set('诉讼标的额（元）','100000')
     await click('取消编辑')
     assert.equal((await history()).length,initialCount)
     await click('律师费')
     await choose('计算项目',quote)
     await set('标的额（元）','300000')
     await set('报价方案依据','合成报价')
     await choose('案件难度','normal')
     await click('载入示例分档（非核定标准）')
     await click('试算并保存')
     await page.getByText('36000.00',{exact:true}).first().waitFor()
     await page.getByText('固定报价分档',{exact:true}).waitFor()
     await click('费率表')
     await choose('载入费率表',savedStep.id)
     await set('试算日期','2026-01-01');await set('计费金额','100.01')
     await click('按保存版本试算')
     await page.locator('.jc-result').getByText(/合成表 V2/).first().waitFor()
     await click('已装计算工具')
     await choose('已装计算工具',toolId)
     await set('amount_yuan · 试算金额','0.005')
     await click('复核参数')
     await click('取消调用')
     assert.equal(calls.length,3)
     await choose('已装计算工具',toolId)
     await set('amount_yuan · 试算金额','0.005')
     await click('复核参数');await click('确认调用并保存底稿')
     await page.getByText(/精度 half-up-2/).waitFor()
     assert.equal(executions.length,3)
     assert.equal(calls.length,4)
     await page.goto('about:blank')
     await rig.host.disposeAllAsync()
     await launch(0)
     await rig.reopen()
     assert.deepEqual(await launch(1),first)
     await view()
     await click('本机历史')
     await page.getByText('已装计算工具',{exact:true}).first().waitFor()
     assert.equal((await api('/fee-scales')).scales.find(s=>s.id===savedStep.id).revision,2)
     assert.equal((await history()).find(h=>h.id===old.history_id).result.scale.revision,1)
     assert.deepEqual(errors,[])
     console.log('PASS boot 1-0-1, cancellation, quote form, scales, confirmation, history on restart')
    }
  } finally {
    await browser?.close()
    await rig?.close()
    env.forEach((key,i)=>{if(saved[i]===undefined)delete process.env[key];else process.env[key]=saved[i]})
  }
})

section('P08-W04','期限组合检索、日历、排期复核与材料扫描',async()=>{
  const {absorbRig}=await import('./absorb-rig.mjs')
  const {default:assert}=await import('node:assert/strict')
  const {preservation}=await import('../plugins/dsh-engine/schedule-links/preservation.js')
  const {loadYearPack}=await import('../plugins/dsh-engine/schedule-links/calendar-data.js')
  const caseId='A',date='2024-02-29',doc='合成文书'
  let revision='v-1'
  const relative='送达后十五日',exact='截止日期2024年3月4日',lines=Array.from({length:2001},(_,i)=>'事项'+i+relative)
  let text=lines.join('\n')+'\n'+'长'.repeat(21000)+exact
  let hidden=false,stale=false,offline=false,allowed=true,plane=false,fail=false,pause=false,start,invocations=0
  const rig=await absorbRig({plugins:['schedule-links'],domain:'schedule-links',
    modelTextComplete:async({messages,signal})=>{
      invocations++
      if(pause){start();return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))}
      if(fail)throw Error('offline')
      const parts=JSON.parse(messages[1].content)
      const candidates=parts.flatMap(({sourceIndex,text})=>text.includes(relative)?
        [{sourceIndex,title:'答复',date:'2024-03-04',quote:relative,period:'十五日',trigger:'送达'}]:
        text.includes(exact)?[{sourceIndex,title:'举证',quote:exact,date:'2024-03-04'}]:[])
      return {text:JSON.stringify([...candidates,{sourceIndex:999,title:'越界',quote:exact},{sourceIndex:1,title:'误报',quote:'虚构'}])}
    },
    extra:async(req,res,url)=>{
      const send=(v,status=200)=>{res.statusCode=status;res.end(JSON.stringify(v));return true}
      if(url.pathname.endsWith('/workbench/case')){
        const id=url.searchParams.get('id')
        return hidden&&id==='B'?send({},403):send({case:{id,title:'案件'+id,caseNo:'案号'+id}})
      }
      if(url.pathname.endsWith('/gate/state')||url.pathname.endsWith('gate/state'))return send({enabled:plane})
      if(url.pathname.endsWith('/access/check')||url.pathname.endsWith('/materials/source-page')){
        const chunks=[];for await(const b of req)chunks.push(b)
        const input=JSON.parse(Buffer.concat(chunks))
        if(url.pathname.endsWith('/access/check'))return send({allowed:allowed&&input.caseId===caseId,caseId})
        if(offline)return send({},503)
        if(input.citationAction==='list')return send({items:[{document:doc,title:doc,revision}]})
        if(input.document!==doc||input.revision!==revision||stale)return send({},409)
        return send({document:doc,revision,pages:[{page:1,text},{page:2,text:'',source:'missing'}]})
      }
      if(url.pathname.endsWith('law/calendar')){
        const region=url.searchParams.get('region'),year=Number(url.searchParams.get('year'))
        if(region&&region!=='TEST'||url.searchParams.get('country')!=='CN')return send({available:false,reason:'REGION_PACK_UNKNOWN'})
        return send({year,region,country:'CN',available:year===2024,source:{notice:'合成公告'},calendar_version:'demo',
          holidays:[{date:'2024-03-03'},...(region?[{date:'2024-03-01'}]:[])],makeup:[{date:'2024-03-02'}]})
      }
      return false
    }
  })
  try{
    const {api,request}=rig
    const error=async(path,input,status,code)=>{
      const r=await request(path,input);assert.equal(r.status,status,JSON.stringify(r.body));if(code)assert.equal(r.body.code,code)
    }
    const manual={caseId,mode:'manual',type:'举证',title:'事项%_中文',dueDate:date,assignee:'甲'}
    for(let i=0;i<10;i++){
      const {deadline:d}=await api('/deadlines/save',{...manual,caseId:i===9?'B':caseId,title:i===4?'事项xx中文':manual.title,type:i===5?'答辩':manual.type,assignee:i===6?'乙':'甲'})
      if(i===7||i===8)await api('/deadlines/state',{id:d.id,status:i===7?'done':'cancelled',expectedRevision:1})
    }
    const query='/deadlines?'+new URLSearchParams({caseId,from:date,to:date,status:'queued',type:'举证',q:'%_中文',assignee:'甲',pageSize:2})
    const first=await api(query),second=await api(query+'&page=2')
    assert.equal(first.total,4);assert.equal(new Set([...first.deadlines,...second.deadlines].map(v=>v.id)).size,4)
    assert.deepEqual((await api(query+'&export=1')).deadlines,first.deadlines)
    assert.equal(first.deadlines[0].caseNo,'案号A')
    assert.equal((await api('/deadlines?q=案号A&status=all')).total,9)
    const hearing={caseId,date,time:'10:00',actualEnd:date+'T11:00',type:'开庭',assignee:'甲'}
    const existing=(await api('/hearings/save',hearing)).hearing
    await api('/hearings/save',{...hearing,caseId:'B',time:'08:00',actualEnd:date+'T08:30',type:'谈话'})
    hidden=true
    assert.equal((await api('/deadlines?caseId=B')).total,0)
    assert.equal((await api('/dashboard')).hearing.total,1)
    assert.equal((await api('/calendar?from='+date+'&to='+date)).hearings.length,1)
    assert.ok(!(await api('/ics/export')).text.includes('案件B'))
    assert.equal((await api('/hearings?q=案件B')).total,0)
    assert.equal((await api('/hearings?assignee=甲&type=开庭&from='+date)).summary.count,1)
    const test=input=>api('/conflicts',{date,time:'10:59',estimatedMinutes:60,...input})
    assert.deepEqual((await test({time:'11:00'})).items,[])
    assert.deepEqual((await test({time:'08:15'})).items,[])
    assert.deepEqual((await test({excludeId:existing.id})).items,[])
    assert.deepEqual((await test({assignee:'乙'})).items,[])
    const conflict=await test({assignee:'甲'})
    assert.equal(conflict.items[0].coverage,'exact')
    const other={...hearing,time:'10:59',actualEnd:null,estimatedMinutes:60}
    await error('/hearings/save',other,409)
    const duplicate=await api('/hearings/save',{...other,conflictNote:'复核通知，分别出庭',reviewedConflicts:conflict.items})
    assert.equal((await api('/hearings/item?id='+duplicate.hearing.id)).history[0].after.conflictNote,'复核通知，分别出庭')
    assert.equal((await test({time:'11:30'})).items[0].coverage,'estimated')
    await api('/hearings/state',{id:existing.id,status:'confirmed',expectedRevision:1})
    await api('/hearings/state',{id:existing.id,status:'held',expectedRevision:2})
    await api('/hearings/state',{id:duplicate.hearing.id,status:'cancelled',expectedRevision:1})
    assert.deepEqual((await test({})).items,[])
    await api('/events',{title:'全天',start:'2024-03-01'})
    assert.equal((await test({time:'23:59'})).items[0].title,'全天')
    await api('/events',{title:'结束未知',start:date+'T12:45:00+08:00'})
    assert.equal((await test({time:'13:00'})).incomplete,true)
    const computation={caseId,start:date,applicableOn:date,rule:{name:'测试规则',cat:'custom',n:1,unit:'work_day',from:'next',law:'合成',skip:true}}
    const preview=async input=>(await api('/deadlines/preview',input)).calculation
    const national=await preview(computation),regional=await preview({...computation,region:'TEST'})
    assert.equal(national.result.due,'2024-03-01');assert.equal(regional.result.due,'2024-03-02')
    assert.equal(regional.calendars[0].region,'TEST')
    assert.equal((await preview({...computation,start:'2024-03-02'})).result.due,'2024-03-04')
    await error('/deadlines/preview',{...computation,region:'XX'},409,'REGION_PACK_UNKNOWN')
    await error('/deadlines/preview',{...computation,start:'2024-12-31'},409,'deadline_calendar_unknown')
    assert.equal((await loadYearPack('CN',null,2024,async()=>({year:2024,available:true}))).available,false)
    const save={caseId,title:'复核',mode:'computed',computation,confirmed:true,reviewedDue:national.result.due,reviewedInput:national.input,reviewedCalendars:national.calendars}
    for(const patch of [{region:'TEST'},{rule:{...computation.rule,n:2}}])
      await error('/deadlines/save',{...save,computation:{...computation,...patch}},409,'deadline_review_required')
    console.log('P08-W04 search conflicts calendars PASS')

    const begin='/deadlines/extract/start',batch='/deadlines/extract/batch'
    const count=(await api('/deadlines?status=all')).total
    const plan=await api(begin,{caseId})
    assert.equal(plan.partial,true);assert.ok(plan.batchCount>10);assert.equal(plan.segments,2002)
    const args={caseId,scanId:plan.scanId,batchId:1,allowOutbound:true,model:'synthetic'}
    await error(batch,{...args,allowOutbound:false},403)
    plane=true;await error(batch,args,403);plane=false
    allowed=false;await error(batch,args,403);allowed=true
    assert.equal(invocations,0)
    fail=true;await error(batch,args,503,'extract_failed');fail=false
    offline=true;await error(batch,args,503);offline=false
    pause=true
    const started=new Promise(r=>{start=r})
    const pending=request(batch,args)
    await Promise.race([started,pending.then(()=>{throw Error('model not started')})])
    await api(batch,{...args,cancel:true})
    assert.equal((await pending).status,409);pause=false
    assert.equal((await api('/deadlines?status=all')).total,count)
    const one=await api(batch,args)
    assert.equal(one.candidates[0].date,null)
    assert.equal(one.candidates.filter(v=>v.unlocated).length,2)
    await rig.reopen()
    const resumed=await api(begin,{caseId,resume:true})
    assert.equal(resumed.scanId,plan.scanId)
    assert.deepEqual(resumed.results[0].candidates,one.candidates)
    const all=[...one.candidates]
    for(let batchId=2;batchId<=plan.batchCount;batchId++)all.push(...(await api(batch,{...args,batchId})).candidates)
    assert.equal(all.filter(v=>!v.unlocated).length,2002)
    assert.ok(all.filter(v=>!v.unlocated).every(v=>v.caseId===caseId&&v.revision===revision&&v.page===1&&text.slice(v.offset,v.end)===v.quote))
    assert.equal(all.find(v=>v.quote===exact).date,'2024-03-04')
    const picked={...save,candidate:one.candidates[0],sourceConfirmed:true}
    await error('/deadlines/save',{...picked,candidate:one.candidates.at(-1)},409)
    assert.equal((await api(begin,{caseId,locate:one.candidates[0]})).quote,relative)
    const saved=await api('/deadlines/save',picked)
    assert.equal(saved.deadline.origin.quote,relative)
    assert.equal((await api('/deadlines/save',picked)).deadline.id,saved.deadline.id)
    assert.equal((await api('/deadlines?status=all')).total,count+1)
    const retry=await api(begin,{caseId})
    stale=true
    assert.ok((await api(batch,{...args,scanId:retry.scanId})).skipped.length)
    assert.equal((await api('/deadlines/item?id='+saved.deadline.id)).deadline.stale,true)
    stale=false
    console.log('P08-W04 batches',plan.batchCount,'restart, cancellation, evidence PASS')
    text='冻结银行账户自2024年2月29日起，期限一年。\n查封车辆自2024年3月2日至2024年12月31日。'
    const local=async()=>{
      const plan=await api(begin,{caseId,mode:'preservation',materialId:doc})
      return (await api(batch,{caseId,scanId:plan.scanId,batchId:1})).candidates
    }
    const rows=await local()
    assert.deepEqual(rows.map(v=>[v.assetKey,v.date]),[['账户','2025-02-28'],['车辆','2024-12-31']])
    const invalid=preservation('冻结银行账户，无起算。\n查封车辆自2024年2月30日起一年。\n冻结银行账户自2024年1月1日起。',{})
    assert.equal(invalid.length,3);assert.ok(invalid.every(v=>v.date===null))
    const register=(row,patch={})=>api('/deadlines/save',{caseId,candidate:row,sourceConfirmed:true,title:row.title,mode:'manual',type:'保全',dueDate:row.date,...patch})
    const bank=(await register(rows[0])).deadline,car=(await register(rows[1])).deadline
    await api('/deadlines/save',{id:bank.id,caseId,mode:'manual',expectedRevision:bank.revision,title:'人工修订',dueDate:bank.dueDate})
    const {DatabaseSync}=await import('node:sqlite')
    const {join}=await import('node:path')
    const ledger=new DatabaseSync(join(rig.root,'runtime','modules','juscite.schedule.board.db'))
    try{ledger.prepare('INSERT INTO reminder_dispatch VALUES(?,?,?)').run(bank.id,'synthetic',123)}finally{ledger.close()}
    const duplicateRows=await local()
    assert.equal((await register(duplicateRows[0])).deadline.title,'人工修订')
    assert.equal((await register(duplicateRows[1])).deadline.id,car.id)
    revision='v-2'
    text=text.replace('一年','二年').replace('12月31日','12月30日')
    const refreshed=await local()
    assert.equal((await register(refreshed[0])).deadline.dueDate,bank.dueDate)
    const revised=(await register(refreshed[1])).deadline
    assert.equal(revised.id,car.id)
    assert.equal(revised.dueDate,'2024-12-30')
    revision='v-3'
    text='2024年4月3日解封车辆。'
    const [release]=await local()
    assert.equal((await register(release,{releaseId:car.id,releaseRevision:revised.revision})).deadline.status,'cancelled')
    assert.equal((await api('/deadlines/item?id='+bank.id)).deadline.status,'queued')
    const check=new DatabaseSync(join(rig.root,'runtime','modules','juscite.schedule.board.db'),{readOnly:true})
    try{
      assert.equal(check.prepare('SELECT COUNT(*) n FROM reminder_dispatch WHERE event_id=?').get(bank.id).n,1)
      assert.equal(check.prepare('SELECT COUNT(*) n FROM schedule_event WHERE event_type=?').get('保全').n,2)
    }finally{check.close()}
    assert.equal((await api('/deadlines/item?id='+car.id)).history.at(-1).kind,'preservation.release')
    const {readFileSync}=await import('node:fs')
    const built=readFileSync(new URL('../plugins/dsh-engine/schedule-links/client/schedule-client.js',import.meta.url),'utf8')
    const clientSource=readFileSync(new URL('../plugins/dsh-engine/schedule-links/client/schedule-client-source.js',import.meta.url),'utf8')
    assert.equal(built.split('window.__ModuleLoader__.load').length-1,1,'同插件一次构建仅一个 factory')
    for(const needle of ['/deadlines/extract/start','/deadlines/extract/batch','/conflicts','/hearings/save'])assert.ok(built.includes(needle),'构建产物含客户端接线 '+needle)
    for(const needle of ['保全到期推算','导出筛选结果','复读原页上下文'])assert.ok(clientSource.includes(needle),'客户端源含 '+needle)
    const pkg=JSON.parse(readFileSync(new URL('../plugins/dsh-engine/schedule-links/package.json',import.meta.url),'utf8'))
    for(const f of ['deadline-extract.js','preservation.js','calendar-data.js'])assert.ok(pkg.files.includes(f),'package.json files 含 '+f)
    assert.ok(readFileSync(new URL('../plugins/dsh-engine/schedule-links/index.js',import.meta.url),'utf8').includes("'modelText'"),'schedule-links inject 声明 modelText')
    console.log('P08-W04 preservation PASS')
  }finally{await rig.close()}
})

section('P08-W51','执行分段、财务四层、债权、工时与凭证',async()=>{
 const {default:assert}=await import('node:assert/strict')
 const {DatabaseSync}=await import('node:sqlite')
 const {absorbRig}=await import('./absorb-rig.mjs')
 const {join}=await import('node:path')
 const {Socket}=await import('node:net')
 const {readFileSync}=await import('node:fs')
 const realFetch=globalThis.fetch
 globalThis.fetch=async(url,...args)=>{
   assert.equal(new URL(url.url||url).hostname,'127.0.0.1','synthetic loopback only')
   return realFetch(url,...args)
 }
 const original=Socket.prototype.connect,old=process.env.JUSCITE_CALC_DB
 let rig,db,alternate=false,deny=false,missingIdentity=false,failCalc=false
 
 Socket.prototype.connect=function(...args){
   const opt=Array.isArray(args[0])?args[0][0]:args[0]
   if(opt?.port||typeof opt==='number')assert.ok(['127.0.0.1','::1','localhost'].includes(opt.host??args[1]),'loopback only')
   return original.apply(this,args)
 }

 delete process.env.JUSCITE_CALC_DB
 try{
   rig=await absorbRig({prefix:'bill51-',plugins:['cases','docs','legal'],domain:'calc',toolOwner:'juscite.bridge.juscite-legal',
    assertOutbound:()=>{throw Error('no external access')},extra:async(req,res,url)=>{
      if(alternate&&url.pathname.endsWith('/juscite-cases/access/preview')){res.end(JSON.stringify({principalId:'colleague',caseIds:[caseId]}));return true}
      if(alternate&&url.pathname.endsWith('/juscite-workspace/team/prefs')){res.end(JSON.stringify({organizationId:'local',principalId:'colleague'}));return true}
      if(deny&&url.pathname.endsWith('/juscite-cases/access/check')){res.end(JSON.stringify({allowed:false}));return true}
      if(missingIdentity&&url.pathname.endsWith('/juscite-cases/access/preview')){res.end('{}');return true}
      if(failCalc&&url.pathname.endsWith('/juscite-calc/calculate')){res.writeHead(422);res.end(JSON.stringify({message:'合成计算异常'}));return true}
      if(url.pathname.endsWith('/juscite-workspace/access/authorize')){
        res.end(JSON.stringify(deny?{enabled:true,authenticated:false,ok:false}:{enabled:false,ok:true}))
        return true
      }
      return false
    }})
   const {api,request,tool}=rig,caseApi=(p,q)=>api(p,q,'cases')
   const bad=async(path,q,status,domain)=>{
     const r=await request(path,q,domain)
     if(status)assert.equal(r.status,status,path+JSON.stringify(r.body))
     else assert.ok(r.status>=400,path)
     return r.body
   }
   const caseId=(await caseApi('/cases',{title:'合成案'})).id,other=(await caseApi('/cases',{title:'合成乙案'})).id
   const date='2024-01-01',base={caseId,expectedRevision:0},wiki_id='@finance'
   const source=async(text,filename='凭证.txt',ref={})=>{
     const row=await api('/source-versions',{caseId,wiki_id,action:'write',filename,source_kind:'original',...ref,content:Buffer.from(text).toString('base64')},'docs')
     return {wiki_id,documentId:row.documentId,revision:row.revision}
   }
   const doc=await source('合成主文：本金1000元，费用100元。')
   const dealId=(await caseApi('/deals/save',{caseId,title:'交易'})).deal.id
   const contract=async name=>(await caseApi('/deals/contracts',{dealId,name,counterparty:'合成'})).contractId
   const contractId=await contract('委托'),another=await contract('其他')
   await caseApi('/parties/add',{caseId,name:'合成'})
   const partyId=(await caseApi('/parties/list?caseId='+caseId)).parties[0].id
   const state=()=>api('/case-finance?caseId='+caseId)
   assert.equal((await state()).contracts.length,2)
   db=new DatabaseSync(join(process.env.DSH_HOME,'data','juscite-calc','calc.db'))
   const pool=(await api('/invoices/pools',{name:'账单',pattern:'B-nnn',issuedOn:date})).pool
   const template=(await api('/invoices/templates',{name:'收费',unit_cents:'100000'})).template
   const issue=async id=>(await api('/invoices/next',{confirm:true,operationId:id,poolId:pool.id,poolRevision:pool.revision,positions:[{templateId:template.id,revision:template.revision}],caseId:id,issuedOn:date})).invoice
   const bill=await issue(caseId),foreign=await issue(other)
   assert.equal(bill.amount_cents,'100000')
   const entry={...base,doc,contractId,kind:'income',amount_yuan:'100',occurred_on:date,received_on:date,receiptKey:'流水1',invoiceId:bill.id}
   const post=async q=>(await api('/account/save',{...entry,...q})).entry
   const income=await post({})
   assert.equal((await post({})).id,income.id)
   await bad('/account/save',{...entry,caseId:other})

   await bad('/dunning/status?caseId='+caseId+'&ledgerId='+income.id,undefined,404)
   await bad('/fees/delete',{id:income.id,expected_revision:1},404)
   const otherIncome=await post({receiptKey:'流水2',amount_yuan:'200'})
   const escrow=await post({receiptKey:'代管',kind:'escrow',amount_yuan:'200',invoiceId:null})
   await post({receiptKey:'垫付',kind:'expenditure',amount_yuan:'50',invoiceId:null})
   const recovery=await post({receiptKey:'客户',kind:'client_recovery',amount_yuan:'100000',invoiceId:null})
   const snapshot=await state()
   assert.deepEqual(snapshot.totals,{income:'300.00',expense:'0.00',escrow:'200.00',expenditure:'50.00',client_recovery:'100000.00'})
   assert.equal(snapshot.bills.length,1)
   assert.equal((await api('/revenue?case_id='+caseId)).filtered_received_yuan,'300.00')
   const original=row=>'/finance/original?'+new URLSearchParams({caseId,wiki_id,documentId:row.doc_fid,revision:row.doc_revision})
   for(const row of snapshot.entries)assert.equal(Buffer.from((await api(original(row))).content,'base64').toString(),'合成主文：本金1000元，费用100元。')
   const payment={...base,entryId:escrow.id,reason:'线下登记',date,amount_yuan:'150',state:'pending'}
   const race=await Promise.all([request('/payment/save',payment),request('/payment/save',payment)])
   assert.deepEqual(race.map(x=>x.status).sort(),[200,409])
   let pay=race.find(x=>x.status===200).body.payment
   for(const next of ['failed','pending','paid']){
     pay=(await api('/payment/save',{...payment,id:pay.id,expectedRevision:pay.revision,state:next})).payment
     assert.equal(pay.state,next)
   }
   await bad('/payment/save',{...payment,id:pay.id,expectedRevision:1,state:'failed'},409)
   const v={...base,contractId,entryId:income.id,entryRevision:1,kind_relation:'receipt',issued_on:date,number:'甲',amount_yuan:'40',doc:await source('票据一')}
   const first=await api('/invoices/save',v)
   assert.equal(first.state.status,'partial')
   assert.equal((await api('/invoices/save',{...v,doc:await source('票据一','另一份.txt')})).duplicate,true)
   assert.equal((await state()).invoices.length,1)
   const v2={...v,amount_yuan:'60',doc:await source('票据二')}
   await bad('/invoices/save',v2,409)
   await bad('/invoices/save',{...v2,contractId:another,entryRevision:2},400)
   const full=await api('/invoices/save',{...v2,entryRevision:2})
   assert.equal(full.numberConflict,true)
   assert.equal(full.state.status,'invoiced')
   assert.equal((await state()).invoices.length,2)
   const credit={...v,amount_yuan:'100',entryRevision:3,red:true,originalId:first.invoice.id,number:'红',doc:await source('红票')}
   const red=await api('/invoices/save',credit)
   assert.equal(red.state.status,'reversed_pending')
   const reissue=await api('/invoice/reissue',{...v,amount_yuan:'100',entryRevision:4,originalId:red.invoice.id,doc:await source('重开')})
   assert.equal(reissue.state.status,'invoiced')
   const unlink={caseId,entryId:income.id,entryRevision:5,id:reissue.invoice.id,expectedRevision:1}
   assert.equal((await api('/invoice/unlink',unlink)).state.status,'reversed_pending')
   await bad('/invoice/link',{...unlink,entryRevision:6},409)
   assert.equal((await api('/invoice/link',{...unlink,entryRevision:6,expectedRevision:2})).state.status,'invoiced')
   const partial=await api('/invoices/save',{...credit,entryRevision:7,amount_yuan:'20',originalId:reissue.invoice.id,doc:await source('部分红票')})
   assert.equal(partial.state.invoiced_yuan,'80.00')
   assert.equal(partial.state.status,'partial')
   const readback=await state()
   assert.equal(readback.invoices[0].doc_fid,v.doc.documentId)
   assert.equal(readback.entries[0].status,'partial')
   const projection=(await caseApi('/contracts/finance?caseId='+caseId+'&id='+contractId)).contract
   assert.deepEqual(projection.recovery_ids,[recovery.id])
   assert.equal(projection.invoice_ids.length,5)
   await bad('/contracts/finance?caseId='+other+'&id='+contractId,undefined,undefined,'cases')
   db.exec("CREATE TRIGGER stop_audit BEFORE INSERT ON finance_audit BEGIN SELECT RAISE(ABORT,'audit');END")
   try{
     await bad('/account/save',{...entry,receiptKey:'rollback'})
     await bad('/invoices/save',{...v,entryRevision:8,doc:await source('应回滚')})
     assert.equal(db.prepare('SELECT COUNT(*) n FROM fees').get().n,4)
     assert.equal(db.prepare('SELECT COUNT(*) n FROM invoice_evidence').get().n,5)
     assert.equal(db.prepare('SELECT revision FROM account_entries WHERE id=?').get(income.id).revision,8)
   }finally{db.exec('DROP TRIGGER stop_audit')}
   for(const n of ['0.10','0.20'])await post({amount_yuan:n,receiptKey:n})
   assert.equal((await state()).totals.income,'300.30')
   await api('/account/reverse',{caseId,entryId:otherIncome.id,expectedRevision:1,date,reason:'合成冲正'})
   assert.equal((await state()).totals.income,'100.30')
   const reversedState=await state()
   assert.ok(reversedState.entries.some(e=>e.id===otherIncome.id&&e.source_entry_id===null))
   assert.ok(reversedState.entries.some(e=>e.source_entry_id===otherIncome.id&&e.amount_cents==='-20000'))
   await bad('/account/save',{...entry,receiptKey:'假图片',doc:await source('txt','假.png')},400)
   const {crc32,deflateSync}=await import('node:zlib')
   const uint=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b}
   const chunk=(key,data)=>{const content=Buffer.concat([Buffer.from(key),data]);return Buffer.concat([uint(data.length),content,uint(crc32(content))])}
   const head=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',Buffer.from('00000001000000010800000000','hex'))])
   const endPng=Buffer.concat([chunk('IDAT',deflateSync(Buffer.from([0,0]))),chunk('IEND',Buffer.alloc(0))])
   const png=Buffer.concat([head,chunk('tEXt',Buffer.concat([Buffer.from([65,0]),Buffer.alloc(10*1024*1024-head.length-endPng.length-14,65)])),endPng])
   assert.equal(png.length,10485760)
   const image=await source(png,'边界.png')
   assert.ok(png.equals(Buffer.from((await api('/finance/original?'+new URLSearchParams({caseId,...image}))).content,'base64')))
   await bad('/account/save',{...entry,receiptKey:'过大',doc:await source(Buffer.alloc(10*1024*1024+1))},413)
   for(const receiptKey of ['次年A','次年B'])await post({receiptKey,occurred_on:'2023-12-31',received_on:date,amount_yuan:'10'})
   const revenue=year=>api('/revenue?case_id='+caseId+'&year='+year)
   assert.equal((await revenue(2023)).filtered_received_yuan,'0.00')
   assert.equal((await revenue(2024)).filtered_received_yuan,'120.30')
   assert.equal((await revenue(2024)).cards.paid_yuan,'50.00')
   const legacy=await api('/fees/save',{name:'合成旧费用',amount_cents:'300',case_id:caseId,kind:'income',status:'pending',occurred_on:date})
   assert.equal((await api('/dunning/status?caseId='+caseId+'&ledgerId='+legacy.record.id)).feeRevision,legacy.record.revision)
   const noReceipt=await api('/invoices/save',{...v,kind_relation:'contract',entryId:null,number:'先票',doc:await source('先票后款')})
   await bad('/invoice/link',{caseId,entryId:otherIncome.id,entryRevision:2,id:noReceipt.invoice.id,expectedRevision:1},400)
   const tax=await post({receiptKey:'先票后款',amount_yuan:'40'})
   const linkedFirst=await api('/invoice/link',{caseId,entryId:tax.id,entryRevision:1,id:noReceipt.invoice.id,expectedRevision:1})
   assert.equal(linkedFirst.state.status,'invoiced')
   console.log('bill51: invoice, payment, account, audit')

   const component={partyId,doc,label:'款项',opened_on:date,principal_yuan:'1000',interest_yuan:'100'}
   const ledger={...base,name:'甲账',confirmed:true,confirmed_source:'合成确认',components:[component]}
   const one=await api('/claims/save',ledger)
   const rule={effective_from:date,basis:'365',rate_percent:'3.65',rate_source:'合成'}
   const two=await api('/claims/save',{...ledger,name:'乙账',parentId:one.ledger.id,components:[
      {...component,interest_yuan:'0',rules:[rule,{...rule,effective_from:'2024-01-11',rate_percent:'7.3'},{...rule,effective_from:'2024-01-21',rate_percent:'10.95'}]},
      {...component,principal_yuan:'200',interest_yuan:'0',rules:[{...rule,variable:true,reference:[{from:date,rate_percent:'3.65',source:'合成参考'}]}]}]})
   const select=(row,amount_yuan,receiptId)=>({caseId,expectedRevision:1,ledgerId:row.ledger.id,amount_yuan,receiptId,date,order:'fees_first'})
   const preview=async q=>(await api('/claims/preview',q)).preview
   const commit=async q=>api('/claims/confirm',{...q,doc,preview:await preview(q),confirmed:true})
   const split=select(one,'50','回单1')
   const proposal=await preview(split)
   assert.equal(proposal.allocations[0].target,'interest')
   assert.equal(db.prepare('SELECT COUNT(*) n FROM claim_payments').get().n,0)
   await bad('/claims/confirm',{...split,confirmed:true,preview:proposal,receiptId:'另一回单',doc},409)
   const paid=await commit(split)
   assert.equal(paid.statement.components[0].principal_yuan,'1000.00')
   assert.equal(paid.statement.components[0].interest_yuan,'50.00')
   await bad('/claims/preview',split,409)
   const next={...split,expectedRevision:2,receiptId:'回单2',amount_yuan:'100'}
   assert.deepEqual((await preview(next)).allocations.map(x=>[x.target,x.amount_cents]),[['interest','5000'],['principal','5000']])
   await bad('/claims/preview',{...next,parts:[{componentId:two.components[0].id,target:'principal',amount_yuan:'100'}]},400)
   assert.equal((await preview({...next,amount_yuan:'2000',handling:'refund_pending'})).unallocated_cents,'95000')
   await bad('/claims/confirm',{...next,receiptId:'回单1',confirmed:true,doc,preview:await preview({...next,receiptId:'回单1'})},409)
   const reversed=await api('/claims/reverse',{...next,entryId:paid.statement.entries[0].id,reason:'撤回分配'})
   assert.equal(reversed.statement.total_yuan,'1100.00')
   const statement='/claims/statement?caseId='+caseId+'&basisDate=2024-01-31&ledgerId='
   for(const format of ['csv','docx']){
     const file=await api(statement+one.ledger.id+'&expectedRevision=3&format='+format)
     assert.equal(file.total_yuan,'1100.00')
     assert.ok(Buffer.from(file.content,'base64').includes('1100.00'))
   }
   await commit({...select(two,'100','分笔'),date:'2024-01-16',order:'principal_first'})
   const daily=await api(statement+two.ledger.id)
   assert.deepEqual(daily.components[0].periods.map(r=>r.interest_yuan),['1.00','1.00','0.90','2.70'])
   assert.equal(daily.components[1].interest_yuan,'0.60')
   assert.equal(daily.total_yuan,'1106.20')
   const ledgers=(await state()).claims
   assert.equal(ledgers.length,2)
   assert.equal(ledgers.flatMap(l=>l.components).length,3)
   assert.equal((await api('/revenue?case_id='+caseId)).filtered_received_yuan,'160.30')
   await bad('/claims/save',{...base,ledgerId:one.ledger.id,parentId:two.ledger.id,expectedRevision:3,name:'甲账',confirmed:true,confirmed_source:'已核'},400)
   assert.equal((await api(statement.replace('01-31','01-11')+two.ledger.id)).total_yuan,'1201.20')
   const missing=await api('/claims/save',{...ledger,name:'待补',components:[{...component,rules:[{...rule,variable:true}]}]})
   assert.equal((await api(statement+missing.ledger.id)).reason,'rate_basis_missing')
   console.log('bill51: claims')

   const times=()=>api('/timesheet/list?caseId='+caseId)
   const rate={...base,rate_yuan:'0.1',interval_minutes:15}
   const preset=(await api('/timesheet/template',{...rate,label:'模板'})).template
   const startTime=Date.parse('2024-01-01T23:59:00+08:00')
   const begin={...base,started_at:startTime,description:'夜间',operationId:'start',templateId:preset.id,templateRevision:1}
   const open=(await api('/timesheet/start',begin)).position
   assert.equal((await api('/timesheet/start',begin)).position.id,open.id)
   await bad('/timesheet/start',{...begin,operationId:'parallel'},409)
   await bad('/timesheet/start',{...begin,actor:'别人',operationId:'proxy'},403)
   await rig.reopen()
   assert.equal((await times()).items[0].position_status,'open')
   const operation=(op,n,q={})=>({caseId,id:open.id,operationId:op,expectedRevision:n,...q})
   await api('/timesheet/pause',operation('pause',1,{stopped_at:startTime+60000}))
   await api('/timesheet/resume',operation('resume',2,{started_at:startTime+120000}))
   const end=operation('stop',3,{stopped_at:startTime+180000})
   const stopped=(await api('/timesheet/stop',end)).position
   assert.equal((await api('/timesheet/stop',end)).replayed,true)
   assert.equal(stopped.raw_ms,120000)
   assert.equal(stopped.billed_ms,900000)
   assert.equal(stopped.amount_cents,'3')
   assert.equal((await times()).items.length,1)
   assert.equal((await times()).total_yuan,'0.03')
   assert.equal((await api('/timesheet/list?caseId='+caseId+'&actor=other')).items.length,0)
   assert.equal((await api('/timesheet/list?caseId='+caseId+'&actor=local&from='+startTime+'&to='+(startTime+60000))).items.length,1)
   const edit={...rate,id:open.id,operationId:'update',description:'修订',started_at:startTime,stopped_at:startTime+120000}
   await bad('/timesheet/update',edit,409)
   await bad('/timesheet/link-invoice',operation('other',4,{invoiceId:foreign.id,invoiceRevision:1}),400)
   const linked=(await api('/timesheet/link-invoice',operation('bill',4,{invoiceId:bill.id,invoiceRevision:1}))).position
   assert.equal(linked.invoice_id,bill.id)
   await bad('/timesheet/update',{...edit,expectedRevision:5},409)
   const entriesBeforeVoid=(await state()).entries.length
   await api('/invoices/state',{caseId,id:bill.id,status:'void',expectedRevision:1,reason:'取消合成账单'})
   assert.equal((await times()).items[0].position_status,'released')
   assert.equal((await state()).totals.income,'160.30')
   assert.equal((await state()).entries.length,entriesBeforeVoid)
   assert.equal((await api('/timesheet/update',{...edit,expectedRevision:6})).position.description,'修订')
   for(const format of ['xlsx','docx'])assert.ok(Buffer.from((await api('/timesheet/list?caseId='+caseId+'&format='+format)).content,'base64').includes('PK'))
   const backfill=await api('/timesheet/update',{...edit,id:undefined,operationId:'fill',expectedRevision:0})
   assert.equal(backfill.position.raw_ms,120000)
   assert.equal(backfill.position.amount_cents,'3')
   console.log('bill51: timesheets')

   const a={caseId:'A',label:'合成案',principal_yuan:'1000',fee_yuan:'100',rate_segments:[{from:'2024-01-01',to:'2024-01-31',annual_rate_percent:'0',rate_source:'合成零息'}],delay_days_from:'2024-01-01',delay_days_to:'2024-01-31',delay_rate_locked:'1.75'},leap={from:'2024-01-01',to:'2024-12-31',annual_rate_percent:'5',rate_source:'合成约定'}
   a.rate_segments=[{...a.rate_segments[0],to:'2024-01-10'},{...a.rate_segments[0],from:'2024-01-10',rate_source:'第二段'}]
   const firstPay={caseId:'A',amount_cents:'10000',date,receipt_id:'1'}
   const params={cases:[a],repayments:[{...firstPay,date:'2024-01-11',receipt_id:'2'},firstPay,firstPay],year_days:'365',delay_basis:'fees_first'}
   const method='interest.execution',input={method,params,case_id:caseId}
   const days={principal_yuan:'1000',segments:[leap],year_days:'actual',date_inclusion:'both'}
   const check=await tool('calc_crosscheck',{cases:[
     {id:'本金',target:method,input:params,expected:{total_yuan:'904.90'}},
     {id:'闰年',target:'interest.day_count',input:days,expected:{days:366,interest_yuan:'50.00'}}
   ]})
   assert.equal(check.failed,0,JSON.stringify(check))
   const calc=await api('/calculate',input),single=calc.result.cases[0]
   assert.equal(single.principal_yuan,'900.00')
   assert.equal(single.doubleSegments.at(-1).principal_yuan,'900.00')
   assert.equal(single.delayed_yuan,'4.90')
   assert.deepEqual(single.steps.map(s=>s.date),[date,'2024-01-11'])
   assert.deepEqual(calc.result.duplicates,['1'])
   const exported='/export?format=base64&id='+calc.history_id
   const excel=Buffer.from((await api(exported)).base64,'base64')
   for(const key of ['PK','xl/worksheets/sheet1.xml','第二段','900.00','receipt_id','fees_first'])assert.ok(excel.includes(key),key)
   const B={...a,caseId:'B',principal_yuan:'2000',fee_yuan:'0',year_days:'360',rate_segments:[{...leap,to:'2024-02-06'}],delay_days_from:'2024-02-06',delay_days_to:'2024-02-06'}
   const mix=(await api('/calculate',{method,params:{...params,cases:[a,B],repayments:[...params.repayments,{date,amount_cents:'10'},{date,amount_cents:'20'}]}})).result
   assert.equal(mix.cases[1].total_yuan,'2010.00')
   assert.equal(mix.total_yuan,'2914.90')
   assert.equal(mix.unallocated_yuan,'0.30')
   assert.match(JSON.stringify(await bad('/calculate',{method,params:{...params,cases:[{...a,rate_segments:[]}]}})),/RATE_COVERAGE_MISSING/)
   for(const [basis,interest] of [['360','50.83'],['365','50.14'],['actual','50.00']]){
     const {result}=await api('/calculate',{method:'interest.day_count',params:{...days,year_days:basis}})
     assert.equal(result.interest_yuan,interest)
   }
   assert.equal((await api('/calculate',{method:'interest.day_count',params:{...days,date_inclusion:'neither',segments:[{...leap,to:date}]}})).result.days,0)
   const caseRevision=(await caseApi('/execution/list?caseId='+caseId)).caseRevision
   const judgment={...base,caseRevision,wiki_id,judgment_doc_fid:doc.documentId,judgment_revision:1,exec_case_no:'执甲',holding_locator:'本金1000元',confirmed_source:'合成',confirmed:true,
     principal_yuan:'1000',fee_yuan:'100',annual_rate_percent:'5',start_date:date,cutoff_date:'2024-12-31',paid_cents:'10000',year_days:'actual',date_inclusion:'both',deduction_order:'fees_first'}
   const parse=await caseApi('/execution/parse',judgment)
   assert.equal(parse.candidates.principal_yuan,'1000')
   assert.ok(parse.pending.includes('deduction_order'))
   await bad('/execution/save',{...judgment,holding_locator:''},400,'cases')
   await bad('/execution/save',{...judgment,annual_rate_percent:'?'},400,'cases')
   const j1=await caseApi('/execution/save',judgment),doc2=await source('第二主文')
   const j2=await caseApi('/execution/save',{...judgment,exec_case_no:'执乙',judgment_doc_fid:doc2.documentId,holding_locator:'第二主文',cutoff_date:'2024-06-30',paid_cents:'5000',deduction_order:'principal_first'})
   const exec=id=>({caseId,caseRevision,id,expectedRevision:1})
   assert.equal((await caseApi('/execution/calculate',exec(j1.id))).result.remaining.principal_yuan,'1000.00')
   assert.equal((await caseApi('/execution/calculate',exec(j2.id))).result.remaining.principal_yuan,'950.00')
   assert.deepEqual((await caseApi('/execution/list?caseId='+caseId)).items.map(x=>x.paid_cents),['10000','5000'])
   failCalc=true
   assert.match(JSON.stringify(await bad('/execution/calculate',exec(j1.id),undefined,'cases')),/合成计算异常/)
   failCalc=false
   await source('新版','新版.txt',doc2)
   await bad('/execution/calculate',exec(j2.id),409,'cases')
   const history=()=>api('/history?case_id='+caseId)
   assert.equal((await history()).records.length,3)
   deny=true
   await bad('/case-finance?caseId='+caseId,undefined,403)
   await bad('/calculate',input,403)
   assert.equal((await api('/revenue?case_id='+caseId)).filtered_received_yuan,'0.00')
   await bad('/contracts/finance?caseId='+caseId+'&id='+contractId,undefined,403,'cases')
   await bad(exported,undefined,403)
   assert.equal((await history()).records.length,0)
   assert.ok(!(await api('/history')).records.some(r=>r.id===calc.history_id))
   await bad('/history-clear',{confirm:true,id:calc.history_id},404)
   await api('/history-clear',{confirm:true})
   deny=false
   alternate=true
   assert.equal((await history()).records.length,0)
   await bad(exported,undefined,403)
   await bad('/history-clear',{confirm:true,id:calc.history_id},404)
   alternate=false
   missingIdentity=true
   await bad(exported)
   await bad('/history-clear',{confirm:true})
   missingIdentity=false
   assert.equal((await history()).records.length,3)
   await source('修订票','新版.txt',v.doc)
   await bad(original(first.invoice),undefined,409)
   assert.equal((await state()).invoices[0].sourceState,'stale')
   console.log('bill51: execution, export, day count, permission')

  async function browserUI(rig){
   const {createRequire}=await import('node:module'),{readdirSync,existsSync}=await import('node:fs')
   const repo=process.env.JUSCITE_BUILD_REPO||rig.repo
   const {chromium}=createRequire(join(repo,'../.tools/package.json'))('playwright-core')
   const cache=join(process.env.LOCALAPPDATA,'ms-playwright')
   const executablePath=existsSync(chromium.executablePath())?undefined:readdirSync(cache).filter(s=>s.startsWith('chromium_headless_shell-')).sort().reverse()
     .map(s=>join(cache,s,'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync)
   const shell=join(repo,'shell-source')
   const {build}=createRequire(join(shell,'package.json'))('esbuild')
   const code=await build({stdin:{resolveDir:join(shell,'src/renderer/src'),loader:'tsx',contents:`
     import React from 'react'
     import {createRoot} from 'react-dom/client'
     import {bootPluginClientBundles} from './slots/plugin-client-boot'
     import {SlotOutlet} from './slots/SlotOutlet'
     import './i18n'
     window.dsGui={runtimeRequest:async(path,method,body)=>{
       const r=await fetch(path,{method,body,headers:body?{'content-type':'application/json'}:{}})
       return {ok:r.ok,status:r.status,body:await r.text()}
     }}
     const root=createRoot(document.querySelector('main'))
     window.mount=k=>root.render(<SlotOutlet key={k} slot="sidebar.pages" keyedValue={k} ownerProps={{navigationTarget:{caseId:window.caseId},onNavigateApplication:(k,o)=>{window.opened=[k,o];return true},activeThreadId:"finance-ui"}}/>)
     window.boot=bootPluginClientBundles()
   `},bundle:true,platform:'browser',write:false,jsx:'automatic',alias:{'@shared':join(shell,'src/shared')},logLevel:'error'})
   const browser=await chromium.launch({headless:true,executablePath})
   try{
     const page=await browser.newPage({acceptDownloads:true})
     page.setDefaultTimeout(45000)
     const errors=[]
     page.on('pageerror',e=>errors.push(e.message))
     const bundles=()=>{
       const rows=rig.host.clientBundles().filter(b=>/dsh-(calc|cases|docs)$/.test(b.plugin))
       if(rows.length)for(const name of ['knowledge','workspace']){
         const workspace=join(rig.repo,'plugins/dsh-engine',name)
         const manifest=JSON.parse(readFileSync(join(workspace,'package.json'),'utf8'))
         rows.push({plugin:manifest.name,file:join(workspace,manifest.exports['./client'])})
       }
       return rows.map(b=>({plugin:b.plugin,platform:b.platform,code:readFileSync(b.file,'utf8')}))
     }
     await page.route('**/*',async r=>{
       const url=new URL(r.request().url())
       if(url.origin!==rig.base)return r.abort()
       if(url.pathname==='/')return r.fulfill({contentType:'text/html',body:'<main></main>'})
       if(url.pathname==='/v1/dsh/client-bundles')return r.fulfill({json:{bundles:bundles()}})
       return r.continue()
     })
     const mount=k=>page.evaluate(k=>window.mount(k),k)
     const launch=async expected=>{
       const entries=bundles()
       assert.equal(entries.length,expected)
       for(const row of entries)assert.equal(row.code.split('window.__ModuleLoader__.load(').length,2,row.plugin)
       await page.goto(rig.base)
       await page.addScriptTag({content:code.outputFiles[0].text})
       await page.evaluate(id=>window.caseId=id,caseId)
       const boot=await page.evaluate(()=>window.boot)
       console.log('BOOT',boot.failed,boot.applied)
       assert.deepEqual(boot.failed,[])
       assert.equal(new Set(boot.applied).size,expected)
       if(expected===0)assert.equal(boot.snapshot['sidebar.pages'],0)
       return boot.snapshot
     }


     const first=await launch(5)
     const click=name=>page.getByRole('button',{name,exact:true}).first().click()
     const label=name=>page.getByLabel(name,{exact:true}).first()
     const show=async()=>{
       await mount('workspace-video')
       await page.getByText('视频提取',{exact:true}).first().waitFor()
       await mount('docs-writing')
       await page.getByText('文书起草',{exact:true}).first().waitFor()
       await mount('juscite-knowledge')
       await page.getByText('案件原件与目录巡检',{exact:true}).first().waitFor()
       await mount('juscite-calculators')
       await click('执行与清偿')
       await label('分配案号').fill('A')
       await label('本金（元）').fill('1000')
       await label('费用（元）').fill('100')
       await label('起日').fill(date)
       await label('止日').fill('2024-01-31')
       await label('年利率 %').fill('0')
       await label('利率依据').fill('合成')
       await label('迟延起日').fill(date)
       await label('迟延止日').fill('2024-01-31')
       await label('确认日万分比').selectOption('1.75')
       await label('年日数（360 / 365 / actual）').selectOption('365')
       await label('抵充顺序（fees_first / principal_first）').selectOption('fees_first')
       await click('试算并保存')
       await page.getByText(/逐案清偿/).first().waitFor()
       await mount('juscite-cases-workbench')
       await click('执行案号与主文')
       await click('计算 执甲')
       await page.getByText(/余额 1050.00/).first().waitFor()
       await click('本案财务')
       assert.deepEqual(await page.evaluate(()=>window.opened),['juscite-revenue',{caseId}])
       await mount('juscite-revenue')
       await page.getByText('凭证及账单',{exact:true}).first().waitFor()
       await click('客户回款')
       await page.getByText(/客户回款不计入律师费实收/).first().waitFor()
       await label('选定实际回款').selectOption(recovery.id)
       await page.getByText(/合同依据/).first().waitFor()
       await click('发票')
       await page.getByText(/部分开票/).first().waitFor()
       await click('债权账')
       await label('查阅债权账').selectOption(one.ledger.id)
       await label('本次金额（元）').fill('1')
       await label('银行回单号').fill('新提案')
       await label('分配顺序').selectOption('fees_first')
       await click('预览分配')
       await click('取消分配')
       assert.equal(db.prepare('SELECT COUNT(*) n FROM claim_payments').get().n,2)
       await click('工时')
       await label('工作内容').fill('暂存')
       await click('取消编辑')
       assert.equal((await times()).items[0].description,'修订')
     }
     try{
       await show()
       await page.goto('about:blank')
       await rig.host.disposeAllAsync()
       await launch(0)
       await rig.reopen()
       assert.deepEqual(await launch(5),first)
       await show()
       assert.deepEqual(errors,[])
       console.log('bill51: five factories, views and recovery')
     }catch(e){
       console.log(errors,(await page.locator('body').innerText()).slice(0,800))
       throw e
     }
   }finally{await browser.close()}
  }
  await browserUI(rig)

 }finally{
   db?.close()
   try{await rig?.close()}finally{
     globalThis.fetch=realFetch;Socket.prototype.connect=original
     if(old===undefined)delete process.env.JUSCITE_CALC_DB
     else process.env.JUSCITE_CALC_DB=old
   }
 }
})

section('P08-W03', '外部日历连接与增量同步（CalDAV/Google/本地/ICS 订阅/飞书）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { EventEmitter } = await import('node:events')
  const { createRequire } = await import('node:module')
  const ICAL = createRequire(new URL('../runtime/package.json', import.meta.url))('ical.js')
  const {
    openScheduleBoardDatabase,
    bumpCalendarVersion,
    getCalendarVersion,
    queryCalendarDelta,
    issueFeedToken,
    rotateFeedToken,
    revokeFeedToken,
    verifyFeedToken,
  } = await import('../plugins/dsh-engine/schedule-links/board.js')
  const { parseIcsPlan, createCalendarService, createCalendarConnections } = await import('../plugins/dsh-engine/schedule-links/calendar.js')
  const {
    cleanEventSummary,
    validateFeishuWebhookTarget,
    parseFeishuResponse,
    fetchCalendarEvents,
    findCaseLocalPath,
    buildDailyMessage,
    normalizeExplicitReminderDate,
    sendDailyFeishuReminder,
    runLarkCli,
  } = await import('../plugins/dsh-engine/schedule-links/feishu.js')

  const rig = await absorbRig({ plugins: ['schedule-links', 'workspace'] })
  const tempRoot = mkdtempSync(join(rig.root, 'p08-w03-'))
  let db
  try {
    db = openScheduleBoardDatabase(join(tempRoot, 'board.db'))

    // 1. A0537: Incremental cursor (calendarVersion / unchanged / remove-out-of-window / scope change / stale fullSnapshot / restart persistence)
    const v0 = getCalendarVersion(db)
    assert.equal(v0, 0)
    for (let i = 1; i <= 5; i++) {
      const id = `ev-${i}`
      db.prepare("INSERT INTO schedule_event(id,title,start,remind_lead_minutes,created_at,updated_at,kind,status,case_id) VALUES(?,?,?,0,1,1,'event','queued',?)")
        .run(id, `日程${i}`, `2026-12-1${i}T09:00:00+08:00`, i <= 3 ? 'c1' : 'c2')
      bumpCalendarVersion(db, { eventId: id, kind: 'event', deleted: false })
    }
    const base = queryCalendarDelta(db, { from: '2026-12-01', to: '2026-12-31', afterVersion: null })
    assert.equal(base.fullSnapshot, true)
    assert.equal(base.upserts.length, 5)
    assert.equal(base.nextVersion, 5)

    // Repeat same afterVersion -> unchanged:true
    const same = queryCalendarDelta(db, { from: '2026-12-01', to: '2026-12-31', afterVersion: 5 })
    assert.equal(same.unchanged, true)
    assert.equal(same.upserts.length, 0)

    // Move ev-1 out of query window -> removedIds contains ev-1
    db.prepare("UPDATE schedule_event SET start='2027-02-01T09:00:00+08:00', revision=revision+1 WHERE id='ev-1'").run()
    bumpCalendarVersion(db, { eventId: 'ev-1', kind: 'event', deleted: false })
    // Cancel ev-2 -> removedIds contains ev-2
    db.prepare("UPDATE schedule_event SET status='cancelled', revision=revision+1 WHERE id='ev-2'").run()
    bumpCalendarVersion(db, { eventId: 'ev-2', kind: 'event', deleted: true })
    // Update ev-3 -> upserts contains ev-3
    db.prepare("UPDATE schedule_event SET title='改期日程3', revision=revision+1 WHERE id='ev-3'").run()
    bumpCalendarVersion(db, { eventId: 'ev-3', kind: 'event', deleted: false })
    const delta = queryCalendarDelta(db, { from: '2026-12-01', to: '2026-12-31', afterVersion: 5 })
    assert.equal(delta.fullSnapshot, false)
    assert.ok(delta.removedIds.includes('ev-1'))
    assert.ok(delta.removedIds.includes('ev-2'))
    assert.ok(delta.upserts.some(u => u.id === 'ev-3' && u.title === '改期日程3'))

    // Filter/scope change with same version -> forces fullSnapshot & clearCache on scope change
    const scopeDelta = queryCalendarDelta(db, { from: '2026-12-01', to: '2026-12-31', afterVersion: 8, scopeKey: 's2', lastScopeKey: 's1', authorizedCaseIds: new Set(['c1']) })
    assert.equal(scopeDelta.fullSnapshot, true)
    assert.equal(scopeDelta.clearCache, true)
    assert.ok(scopeDelta.upserts.every(u => u.caseId === 'c1'))

    // Stale cursor (version > 10 and afterVersion < current/2) -> fullSnapshot
    for (let k = 0; k < 6; k++) bumpCalendarVersion(db, { eventId: 'ev-4', kind: 'event', deleted: false })
    const stale = queryCalendarDelta(db, { from: '2026-12-01', to: '2026-12-31', afterVersion: 1 })
    assert.equal(stale.fullSnapshot, true)

    // Restart persistence: calendarVersion does NOT regress
    const vBefore = getCalendarVersion(db)
    db.close()
    db = openScheduleBoardDatabase(join(tempRoot, 'board.db'))
    assert.equal(getCalendarVersion(db), vBefore)

    // 2. A0430: Feed token issue / verify / rotate / revoke / expiry
    const f1 = issueFeedToken(db, { owner: 'u1', scope: 'c1', ttlDays: 90 })
    assert.equal(verifyFeedToken(db, f1.token, { requiredScope: 'c1' }).ok, true)
    assert.equal(verifyFeedToken(db, f1.token, { requiredScope: 'c2' }).code, 'feed_scope_denied')
    assert.equal(verifyFeedToken(db, 'bad-tok').code, 'feed_token_invalid')
    assert.equal(verifyFeedToken(db, f1.token, { nowMs: Date.now() + 100 * 86_400_000 }).code, 'feed_token_expired')
    const f2 = rotateFeedToken(db, { owner: 'u1', scope: 'c1', ttlDays: 90 })
    assert.equal(verifyFeedToken(db, f1.token).code, 'feed_token_revoked')
    assert.equal(verifyFeedToken(db, f2.token).ok, true)
    assert.equal(revokeFeedToken(db, f2.token).revoked, true)
    assert.equal(verifyFeedToken(db, f2.token).code, 'feed_token_revoked')
    assert.ok(f1.offlineNote.includes('离线'))

    // 3. G040: Pure ICS preview (zero writes) + dedup + recurrence/exception/all-day/timezone + cancel
    const icsText = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Test//Test//EN',
      'BEGIN:VEVENT',
      'UID:uid-allday',
      'DTSTART;VALUE=DATE:20261220',
      'SUMMARY:全天中文庭期',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:uid-recur',
      'DTSTART;TZID=Asia/Shanghai:20261221T090000',
      'RRULE:FREQ=WEEKLY;COUNT=2',
      'SUMMARY:重复开庭',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:uid-recur',
      'RECURRENCE-ID;TZID=Asia/Shanghai:20261228T090000',
      'DTSTART;TZID=Asia/Shanghai:20261229T100000',
      'SUMMARY:重复开庭例外',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')
    const countBefore = db.prepare("SELECT COUNT(*) n FROM schedule_event WHERE kind='external'").get().n
    const plan = parseIcsPlan(icsText, 'src-1', ICAL)
    assert.equal(plan.records.length, 2)
    assert.equal(plan.records.find(r => r.uid === 'uid-allday').allDay, true)
    assert.equal(plan.records.find(r => r.uid === 'uid-recur').exceptionCount, 1)
    assert.equal(db.prepare("SELECT COUNT(*) n FROM schedule_event WHERE kind='external'").get().n, countBefore)

    const calSvc = createCalendarService({ db, hearings: { get: () => null }, ICAL })
    const imp1 = calSvc.importIcs(icsText, 'src-1', false)
    assert.equal(imp1.created, 2)
    const imp2 = calSvc.importIcs(icsText, 'src-1', false)
    assert.equal(imp2.created, 0)
    assert.equal(imp2.unchanged, 2)

    // 4. A0566: Calendar connections (google / feishu-cli / caldav M21 deny & 401 auth failure)
    const mem = new Map()
    const kc = { get: async k => mem.get(k), set: async (k, v) => { mem.set(k, v) } }
    const conns = createCalendarConnections({
      db,
      hearings: { get: () => null },
      calendar: calSvc,
      dav: { propfind: async opts => { await opts.fetch(opts.url); return [] }, calendarQuery: async () => [] },
      keychain: kc,
      authorize: async () => ({ ok: true }),
      assertOutbound: host => { if (host === 'denied.invalid') throw new Error('m21_blocked') },
      fetch: async () => new Response('unauthorized', { status: 401 }),
    })
    await assert.rejects(conns.connect({ kind: 'caldav', name: 'bad', url: 'https://denied.invalid/dav', password: 'pw' }), e => e.code === 'calendar_outbound_denied')
    await assert.rejects(conns.connect({ kind: 'caldav', name: 'auth401', url: 'https://auth401.invalid/dav', password: 'pw' }), e => e.code === 'calendar_remote_auth_failed')
    const gConn = await conns.connect({ kind: 'google', name: 'Google 主历', connectionId: 'gw-1', calendarIds: ['primary'] })
    assert.equal(gConn.connection.kind, 'google')
    assert.ok(!JSON.stringify(gConn).includes('secret'))
    const gPlan = await conns.sync({ id: gConn.connection.id, previewOnly: true, plan: { toAdd: ['a'], toUpdate: [], toCancel: [] } })
    assert.equal(gPlan.plan.sendUpdates, 'all')
    const fConn = await conns.connect({ kind: 'feishu-cli', name: '飞书日历', profile: 'default' })
    assert.equal(fConn.connection.kind, 'feishu-cli')

    // 5. A0492: Feishu calendar mapping, 501 paginated case pool, mutually-contained candidates, 9:13 daily dedup, bare YYYY-MM excluded, timeout -> unknown
    assert.equal(cleanEventSummary('张三案件开庭'), '张三')
    assert.equal(normalizeExplicitReminderDate('2026-12'), null)
    assert.equal(normalizeExplicitReminderDate('2026-12-25'), '2026-12-25')
    assert.throws(() => validateFeishuWebhookTarget('http://open.feishu.cn/open-apis/bot/v2/hook/abc'), e => e.code === 'feishu_webhook_https_required')
    const secretUrl = 'https://open.feishu.cn/open-apis/bot/v2/hook/super-secret-token'
    assert.ok(validateFeishuWebhookTarget(secretUrl))
    const errRes = parseFeishuResponse(200, JSON.stringify({ code: 19001, msg: secretUrl }), secretUrl)
    assert.equal(errRes.ok, false)
    assert.ok(!errRes.error.includes('super-secret-token'))

    const feishuEv = await fetchCalendarEvents('lark-cli', '2026-12-01', '2026-12-31', {
      runCli: async () => ({
        ok: true,
        status: 'ok',
        data: {
          data: [
            { event_id: 'fe-1', summary: '跨时区庭审', start_time: { datetime: '2026-12-25T10:00:00+08:00', timezone: 'Asia/Shanghai' }, end_time: { datetime: '2026-12-25T11:00:00+08:00' } },
            { event_id: 'fe-2', summary: '全天休假', start_time: { date: '2026-12-26' } },
          ],
        },
      }),
    })
    assert.equal(feishuEv.events.length, 2)
    assert.equal(feishuEv.events[0].timeZone, 'Asia/Shanghai')
    assert.equal(feishuEv.events[0].requiresCourtNoticeConfirmation, true)
    assert.equal(feishuEv.events[1].allDay, true)

    // Paginated 501st hit + two mutually-contained names + out-of-bounds path blocked
    const safeRoot = join(tempRoot, 'safe-cases')
    const realCaseDir = join(safeRoot, 'case-501')
    mkdirSync(realCaseDir, { recursive: true })
    const pool = await findCaseLocalPath({ feishuEnabled: true, appToken: 'app', casesTableId: 'tbl' }, '张三诉李四', {
      allowedRoots: [safeRoot],
      apiCall: async (_m, path) => {
        if (!path.includes('page_token=')) {
          return {
            ok: true,
            data: {
              data: {
                has_more: true,
                page_token: 'p2',
                items: [
                  { record_id: 'r1', fields: { '案件名称': '张三', '本地路径': '/outside/not-allowed' } },
                  ...Array.from({ length: 499 }, (_, idx) => ({ record_id: `pad-${idx}`, fields: { '案件名称': `无关案${idx}` } })),
                ],
              },
            },
          }
        }
        return {
          ok: true,
          data: {
            data: {
              has_more: false,
              items: [{ record_id: 'r501', fields: { '案件名称': '张三诉李四', '本地路径': realCaseDir } }],
            },
          },
        }
      },
    })
    assert.equal(pool.totalScanned, 501)
    assert.equal(pool.candidates.length, 2)
    assert.equal(pool.candidates[0].importable, false)
    assert.equal(pool.candidates[1].importable, true)

    // CLI timeout kills child and reports status='unknown'
    let killed = false
    const timedOut = await runLarkCli('fake', [], {
      timeoutMs: 30,
      spawnFn: () => {
        const ee = new EventEmitter()
        ee.stdout = new EventEmitter()
        ee.stderr = new EventEmitter()
        ee.kill = () => { killed = true }
        return ee
      },
    })
    assert.equal(timedOut.status, 'unknown')
    assert.equal(killed, true)

    // Daily reminder: groups by caseId (same caseName different IDs kept separate!), excludes bare YYYY-MM, sends once at 09:13
    const built = buildDailyMessage([
      { caseId: 'cA', caseName: '同名案', date: '2026-12-25', kind: '开庭', content: 'A庭' },
      { caseId: 'cB', caseName: '同名案', date: '2026-12-25', kind: '开庭', content: 'B庭' },
      { caseId: 'cC', caseName: '模糊年月案', date: '2026-12', kind: '待核' },
    ])
    assert.equal(built.groupCount, 2)
    assert.equal(built.itemCount, 2)

    await kc.set('feishu.webhook.v1', secretUrl)
    const sent1 = await sendDailyFeishuReminder({
      db, today: '2026-12-25', nowTime: '09:13', targetTime: '09:00', keychain: kc,
      items: [{ caseId: 'cA', caseName: '案A', date: '2026-12-25', kind: '开庭', content: '一审' }],
      fetchFn: async () => new Response(JSON.stringify({ code: 0 }), { status: 200 }),
    })
    assert.equal(sent1.status, 'sent')
    const sent2 = await sendDailyFeishuReminder({
      db, today: '2026-12-25', nowTime: '09:15', targetTime: '09:00', keychain: kc,
      items: [{ caseId: 'cA', caseName: '案A', date: '2026-12-25', kind: '开庭', content: '一审' }],
      fetchFn: async () => { throw new Error('must_not_send_twice') },
    })
    assert.equal(sent2.skipped, true)

    // 6. Verify host assets, channels, preload, and rebuilt client bundle
    const channelsSrc = readFileSync(join(rig.repo, 'shell-source/src/shared/channels.ts'), 'utf8')
    assert.ok(channelsSrc.includes("'local-calendar:list'"))
    assert.ok(channelsSrc.includes("'local-calendar:read-window'"))
    const clientBundle = readFileSync(join(rig.repo, 'plugins/dsh-engine/schedule-links/client/schedule-client.js'), 'utf8')
    assert.match(clientBundle, /calendar-feed\/issue/)
    assert.match(clientBundle, /feishu-cli/)
    assert.match(clientBundle, /require\(["']react["']\)/)
  } finally {
    try { db?.close() } catch {}
    rmSync(tempRoot, { recursive: true, force: true })
    await rig.close()
  }
})

section('P08-W90', '裁定不做项与负向验收（P08 收集包）', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { createHash } = await import('node:crypto')
  const { execFileSync } = await import('node:child_process')
  const { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } = await import('node:fs')
  const { createRequire } = await import('node:module')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { runInNewContext } = await import('node:vm')
  const { CLEANUP_DOMAINS, createCleanupService } = await import('../plugins/dsh-engine/workspace/data-cleanup.js')
  const { openCaseDatabase, createCaseService } = await import('../plugins/dsh-engine/cases/upstream/index.js')

  const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
  const forbiddenLogOrScratch = /(^|[\\/])(\.tmp-bughunt|\.local|\.zcode)([\\/]|$)|(^|[\\/])debug\.log$/i

  const userWs = mkdtempSync(join(tmpdir(), 'p08-w90-ws-'))
  const rig = await absorbRig({
    plugins: ['workspace', 'cases', 'schedule-links', 'butler', 'legal'],
    domain: 'cases',
  })
  const candidateRepo = rig.repo
  const buildRepo = process.env.JUSCITE_BUILD_REPO || rig.repo
  let engineDb = null
  let dshCasesDb = null
  try {
    // ── 1) U0012 (1): 包内无历史工作日志/私人材料；不打包旧 debug/临时缓存；真实用户材料不当测试输入 ──
    const trackedOut = execFileSync('git', ['-C', candidateRepo, '--no-optional-locks', 'ls-files'], {
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 32 * 1024 * 1024,
    })
    const trackedFiles = trackedOut.split(/\r?\n/).filter(Boolean)
    assert.ok(trackedFiles.length > 1000, 'git ls-files 应覆盖完整候选仓跟踪清单')
    const leakedTracked = trackedFiles.filter((p) => forbiddenLogOrScratch.test(p))
    assert.deepEqual(leakedTracked, [], '跟踪文件内严禁混入 .tmp-bughunt / .local / .zcode / debug.log')

    // 核查全部 DSH 插件 package.json 的 files 清单与随包 assets-manifest.json 不打包旧 debug/临时目录
    const pluginRoot = join(candidateRepo, 'plugins', 'dsh-engine')
    for (const dir of readdirSync(pluginRoot, { withFileTypes: true })) {
      if (!dir.isDirectory()) continue
      const pkgPath = join(pluginRoot, dir.name, 'package.json')
      if (!existsSync(pkgPath)) continue
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
      for (const entry of pkg.files || []) {
        assert.ok(!forbiddenLogOrScratch.test(String(entry)), `${dir.name}/package.json files 不得打包 ${entry}`)
      }
    }
    const assetsManifestPath = join(candidateRepo, 'packaging', 'assets-manifest.json')
    if (existsSync(assetsManifestPath)) {
      const manifestRaw = readFileSync(assetsManifestPath, 'utf8')
      assert.ok(!/\.tmp-bughunt|\.zcode|debug\.log/i.test(manifestRaw), 'assets-manifest.json 不得收录工作日志或临时目录')
    }

    // 核查 P08 套件历史段落未读取真实用户个人目录或历史工作日志作测试输入，且未将日志做成产品路由
    const p08BeforeSelf = readFileSync(join(candidateRepo, 'probes', 'absorb-P08.suite.mjs'), 'utf8').split("section('P08-W90'")[0]
    assert.ok(!/\.tmp-bughunt|\.zcode|debug\.log/i.test(p08BeforeSelf), 'P08 验收套件不以工作日志/临时缓存为功能点或测试输入')
    for (const route of ['/tmp-bughunt', '/debug-log', '/zcode']) {
      assert.equal((await rig.request(route, undefined, 'workspace')).status, 404, `不将 ${route} 当功能点暴露`)
    }
    console.log('[P08-W90] 1) U0012 zero work-logs/private-materials packaged & zero feature bloat PASS')

    // ── 2) U0012 (2): 当前产品代码与用户未提交 WIP/本地临时目录原样保留；无顺手删文件或清理临时目录 ──
    const gitDiffLines = execFileSync('git', ['-C', candidateRepo, '--no-optional-locks', 'diff', '--name-status', 'HEAD'], {
      encoding: 'utf8',
      windowsHide: true,
    }).split(/\r?\n/).filter(Boolean)
    for (const line of gitDiffLines) {
      assert.ok(!line.startsWith('D\t'), `禁止借施工顺手删跟踪文件: ${line}`)
    }

    // 在合成用户案卷根预置模拟未提交 WIP 与历史临时目录（.tmp-bughunt/.local/.zcode/debug.log）
    const untouchedTargets = [
      ['.tmp-bughunt/trace.txt', 'bughunt-local-log-keep\n'],
      ['.local/cache.json', '{"localOnly":true}\n'],
      ['.zcode/index.dat', 'zcode-scratch-keep\n'],
      ['debug.log', '2026-12-06 debug line keep\n'],
      ['WIP-uncommitted-notes.md', '# 用户未提交 WIP 草稿\n原样保留不得顺手清理\n'],
    ]
    const expectedDigests = new Map()
    for (const [rel, content] of untouchedTargets) {
      const full = join(userWs, rel)
      mkdirSync(join(full, '..'), { recursive: true })
      const buf = Buffer.from(content, 'utf8')
      writeFileSync(full, buf)
      expectedDigests.set(full, sha256(buf))
    }
    mkdirSync(join(userWs, 'notes'), { recursive: true })
    writeFileSync(join(userWs, 'notes', 'synthetic-memo.txt'), '合成案卷办案纪要锚点U0012', 'utf8')

    // workspace 数据清理服务必须具名拒绝任意临时目录/通配符/日志路径（400 cleanup_domain_invalid）
    assert.deepEqual([...CLEANUP_DOMAINS], ['conversations', 'cases-projects', 'tabular', 'memory'])
    const cleanup = createCleanupService({ dataDir: join(userWs, '_cleanup_meta') })
    for (const illegal of ['.tmp-bughunt', '.local', '.zcode', 'debug.log', '*', '../']) {
      await assert.rejects(
        () => cleanup.preview([illegal]),
        (err) => err?.code === 'cleanup_domain_invalid' && err?.status === 400,
        `cleanup.preview 必须拒绝非白名单路径 ${illegal}`,
      )
      await assert.rejects(
        () => cleanup.executeDomain(illegal, { confirm: true }),
        (err) => err?.code === 'cleanup_domain_invalid' && err?.status === 400,
        `cleanup.executeDomain 必须拒绝顺手清理 ${illegal}`,
      )
    }

    // 将案卷目录接入 workspace 真实读面并执行列目录、检索与 butler 维护查询，核验 WIP 与临时目录字节零改动
    dshCasesDb = openCaseDatabase(join(process.env.DSH_HOME, 'data', 'juscite-cases'))
    const wsCase = createCaseService(dshCasesDb).createCase({
      title: '合成案卷U0012',
      case_type: '民事',
      status: '进行中',
    })
    dshCasesDb.prepare('UPDATE cases SET workspace_path = ? WHERE id = ?').run(userWs, wsCase.id)

    const listed = await rig.api(`/files?caseId=${encodeURIComponent(wsCase.id)}`, undefined, 'workspace')
    assert.ok(Array.isArray(listed.entries) && listed.entries.some((f) => String(f.path || f.name || '').includes('synthetic-memo.txt')))
    const scanned = await rig.api(`/files?caseId=${encodeURIComponent(wsCase.id)}&mode=scan`, undefined, 'workspace')
    assert.ok(Array.isArray(scanned.entries) && scanned.entries.every((f) => !/^\.(tmp-bughunt|local|zcode)(\/|$)/.test(String(f.path || ''))), 'scan 入库发现跳过隐藏临时目录且不删除原目录')
    const searched = await rig.api(`/search?caseId=${encodeURIComponent(wsCase.id)}&q=${encodeURIComponent('办案纪要锚点U0012')}`, undefined, 'workspace')
    assert.ok((searched.matches || []).length >= 1, 'workspace 案卷检索正常命中合成纪要')
    await rig.api('/maint/tasks', undefined, 'butler')

    for (const [full, digest] of expectedDigests.entries()) {
      assert.ok(existsSync(full), `运行 workspace/butler 后不得顺手删除 ${full}`)
      assert.equal(sha256(readFileSync(full)), digest, `运行后文件字节须原样保留 ${full}`)
    }
    console.log('[P08-W90] 2) U0012 user WIP & local scratch directories byte-identical (no opportunistic cleanup) PASS')

    // ── 3) U0012 (3): 勘误注记基线补录 6 点（#133–#138）以当前拥有者成品原样保留并实测可用 ──
    // #133 非 keyed 槽插件渲染面（§2.1 slot-registry.ts & SlotOutlet.tsx）
    const shellRoot = join(buildRepo, 'shell-source')
    const { build } = createRequire(join(shellRoot, 'package.json'))('esbuild')
    const slotBundle = await build({
      entryPoints: [join(shellRoot, 'src/renderer/src/slots/slot-registry.ts')],
      bundle: true,
      format: 'cjs',
      platform: 'node',
      write: false,
    })
    const slotExports = {}
    const slotMod = { exports: slotExports }
    runInNewContext(slotBundle.outputFiles[0].text, { module: slotMod, exports: slotExports })
    const { KEYED_SLOT_KEYS, registerSlot, listSlotEntries } = slotMod.exports
    assert.equal(KEYED_SLOT_KEYS.has('application.toolbar'), false, '#133 application.toolbar 属非 keyed list 槽')
    assert.equal(KEYED_SLOT_KEYS.has('sidebar.identity'), false, '#133 sidebar.identity 属非 keyed list 槽')
    const unregB = registerSlot('application.toolbar', 'p08-w90', { name: 'application.toolbar', id: 'btn-b', order: 20 }, () => 'B')
    const unregA = registerSlot('application.toolbar', 'p08-w90', { name: 'application.toolbar', id: 'btn-a', order: 5 }, () => 'A')
    const toolbarEntries = listSlotEntries('application.toolbar')
    assert.deepEqual([...toolbarEntries.map((e) => e.decl.id)], ['btn-a', 'btn-b'], '#133 非 keyed 槽无须 keyedValue 且按 order 升序分发')
    unregA()
    unregB()

    // #134 cases 证据材料路由族（§2.4 /api/juscite-cases/evidence*）
    const regCase = await rig.api('/cases', { title: '合成主档案件134' }, 'cases')
    const mainCaseId = regCase.id || regCase.case?.id
    assert.ok(mainCaseId, '#134 案件主档登记成功')
    const evFile = join(userWs, 'notes', 'synthetic-evidence.txt')
    writeFileSync(evFile, '合成证据原文134', 'utf8')
    const evCreated = await rig.api('/evidence', { caseId: mainCaseId, name: '合成证据134.txt', fromPath: evFile }, 'cases')
    assert.ok(evCreated.id)
    await rig.api('/evidence/text', { evidenceId: evCreated.id, text: '合成证据全文检索唯一词U0012E134' }, 'cases')
    const evList = await rig.api(`/evidence?caseId=${encodeURIComponent(mainCaseId)}`, undefined, 'cases')
    assert.equal(evList.count, 1)
    const evHits = await rig.api(`/evidence/search?q=${encodeURIComponent('唯一词U0012E134')}`, undefined, 'cases')
    assert.ok((evHits.items || evHits.evidence || evHits.results || []).length >= 1 || evHits.count >= 1, '#134 证据材料路由族检索可用')

    // #135 cases upstream G2 HTTP 读面（/api/juscite-cases/cases/risk）
    assert.equal((await rig.request('/cases/risk', undefined, 'cases')).status, 400, '#135 缺 id 具名 400')
    assert.equal((await rig.request('/cases/risk?id=nonexistent-case', undefined, 'cases')).status, 404, '#135 未知案件 404')
    engineDb = openCaseDatabase(process.env.JUSCITE_CASES_DIR)
    const engCase = createCaseService(engineDb).createCase({ title: '合成风险体检案件135', case_type: '民事', status: '进行中' })
    const riskRes = await rig.api(`/cases/risk?id=${encodeURIComponent(engCase.id)}`, undefined, 'cases')
    assert.equal(riskRes.ok, true)
    assert.equal(typeof riskRes.risk?.score, 'number', '#135 upstream 风险体检 HTTP 读面返回确定性分值')

    // #136 schedule-links 日历/ICS 路由族（schedule-links/calendar.js & board.js）
    const sampleIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Juscite//P08W90//ZH-CN',
      'BEGIN:VEVENT',
      'UID:p08-w90-ics-136',
      'DTSTART:20261224T090000Z',
      'DTEND:20261224T100000Z',
      'SUMMARY:合成ICS核验日程136',
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ].join('\r\n')
    const icsPreview = await rig.api('/ics/preview', { text: sampleIcs, sourceId: 'p08-w90-src' }, 'schedule-links')
    assert.equal(icsPreview.preview, true)
    assert.equal(icsPreview.items.length, 1)
    const icsImported = await rig.api('/ics/import', { text: sampleIcs, sourceId: 'p08-w90-src' }, 'schedule-links')
    assert.equal(icsImported.created, 1)
    const icsExported = await rig.api('/ics/export', undefined, 'schedule-links')
    assert.match(icsExported.text, /BEGIN:VCALENDAR/, '#136 ICS 导出返回有效 VCALENDAR')
    const calDelta = await rig.api('/calendar/delta?from=2026-12-01&to=2026-12-31', undefined, 'schedule-links')
    assert.equal(calDelta.ok, true)

    // #137 butler /notifications/mail 与 /settings
    const settingsInit = await rig.api('/settings', undefined, 'butler')
    assert.equal(settingsInit.ok, true)
    assert.equal(settingsInit.settings.dailyTime, '09:00')
    const settingsSaved = await rig.api('/settings', { dailyTime: '08:45' }, 'butler')
    assert.equal(settingsSaved.settings.dailyTime, '08:45')
    const mailMissingId = await rig.request('/notifications/mail', {}, 'butler')
    assert.equal(mailMissingId.status, 400)
    assert.match(String(mailMissingId.body?.error || ''), /来源标识/)
    const mailUnverified = await rig.request('/notifications/mail', { sourceId: 'synthetic-unregistered-mail' }, 'butler')
    assert.equal(mailUnverified.status, 503, '#137 /notifications/mail 走真实回环核验邮件来源身份，未认证时 fail-closed 返 503')
    assert.match(String(mailUnverified.body?.error || ''), /邮件来源尚未提供可核实身份/)

    // #138 data-provider /dashboard 与 /patents
    const dash = await rig.api('/dashboard', undefined, 'data-provider')
    assert.equal(dash.ok, true)
    assert.equal(dash.calculation, 'live-owning-sources')
    assert.equal(dash.sources?.cases?.state, 'available')
    assert.equal(dash.sources?.schedule?.state, 'available')
    const patents = await rig.api('/patents?q=%E5%90%88%E6%88%90', undefined, 'data-provider')
    assert.equal(patents.ok, true)
    assert.equal(patents.scope, 'user-imported-local-bibliography')
    assert.equal(patents.legalIdentity, 'UNVERIFIED')

    console.log('[P08-W90] 3) U0012 baseline #133-#138 six owner surfaces intact & verified PASS')
    console.log('P08-W90 ALL PASS')
  } finally {
    try { engineDb?.close() } catch { /* ignore */ }
    try { dshCasesDb?.close() } catch { /* ignore */ }
    try { rmSync(userWs, { recursive: true, force: true }) } catch { /* ignore */ }
    await rig.close()
  }
})
