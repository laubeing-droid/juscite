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

