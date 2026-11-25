#!/usr/bin/env node
/**
 * probe-m10-tasks-residual — 批6 M10 残余 4 通道承接门（日程待办域搬迁
 * 2026-11-25，主-5 小木作搬迁；#108 caseList / #110 update / #111 setDue /
 * #112 remove 语义在 butler DSH 插件 tasks.js 承接面逐条对账）+ cases detail
 * 聚合面联动（回环改锚 butler 承接面）+ AGENTS.md 同步 + task.* 插件域审计账。
 * 原版 ipc.js tasks:* 语义逐条对账不变，被测面 = 承接面（原 runtime
 * /v1/juscite.tasks.board/* 随搬迁退役）。
 *
 * 断言（材料 = 合成案件 + 合成待办；HEAD build serve-entry 真实装配态）：
 *   1. build        HEAD 临时 tsc 构建；
 *   2. caseList     POST tasks 带 caseId：缺案 400「关联案件不存在」原文；建案
 *                   后落账；GET tasks?caseId= 排序照原版（queued 先 → done 殿
 *                   后 → due 空值殿后 → due ASC → 插入序）；
 *   3. update       POST tasks/update：title 必填 400「待办标题不能为空」/ due
 *                   格式 400「截止日期格式应为 YYYY-MM-DD」/ caseId ''→null 清
 *                   关联 / 正常改名改期；
 *   4. setDue       POST tasks/due：设置 + 清空（null）；
 *   5. remove       POST tasks/delete：删行 + unknown 404 + caseList 里消失；
 *   6. agents-md    AGENTS.md 同步（syncCaseWorkspaceTodos/buildTodoSection
 *                   EXACT 移植）：建文件 `# <标题>` + `## 待办` 节、checkbox
 *                   [x]/[ ]、截止标注、清关联后原案节更新、换案双向同步；
 *   7. audit        task.add/update/due/remove/toggle 五类 kind 落插件域
 *                   audit_events（M19 链不再收 task.* = 具名记账，#124 同款）；
 *   8. detail       cases detail tasks 域注入（回环改锚 butler 承接面
 *                   /api/juscite-butler/tasks?caseId=——案件待办聚合不再空）。
 *
 * 用法：node probes/probe-m10-tasks-residual.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');
const PLUGIN_API = '/v1/dsh/plugin-api/api/juscite-butler';
const CASES_API = '/v1/dsh/plugin-api/api/juscite-cases';

console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-m10-${process.pid}`);
const builtOk = (() => {
  if (!existsSync(TSC)) return false;
  const r = spawnSync(process.execPath, [TSC, '-p', join(RT, 'tsconfig.json'), '--outDir', BUILD], {
    cwd: RT, encoding: 'utf8', timeout: 300000,
  });
  if (r.status !== 0) { console.error(r.stderr?.slice(0, 1500)); return false; }
  return true;
})();
if (!check('build/fresh', 'HEAD 源码临时 tsc 构建成功（exit 0）', builtOk, TSC)) {
  try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
  process.exit(finish('probe-m10-tasks-residual'));
}
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

// env 卫生（DSH 系 env 重定向；tasks/案件两库链 = JUSCITE_DATA_DIR 生产注入面）
const ROOT = mkdtempSync(join(tmpdir(), 'juscite-m10-'));
process.env.DSH_HOME = join(ROOT, 'dsh-home');
process.env.JUSCITE_SCHEDULE_LINKS_DB = join(ROOT, 'sl-links', 'links.db');

console.log('== 2) spawn real assembly (HEAD build serve-entry) ==');
const dir = mkdtempSync(join(tmpdir(), 'juscite-m10-rt-'));
const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', '18901', '--data-dir', dir], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-m10', JUSCITE_DELEGATE: 'stub' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const rt = { child, dataDir: dir, base: 'http://127.0.0.1:18901', token: 'probe-token-m10', stdout: '', stderr: '', readyLine: null, dead: false };
child.stdout.on('data', (d) => {
  rt.stdout += String(d);
  for (const line of String(d).split('\n')) {
    if (line.startsWith('JUSCITE_READY ')) rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
  }
});
child.stderr.on('data', (d) => (rt.stderr += String(d)));
child.on('exit', () => (rt.dead = true));

const TP = `${PLUGIN_API}/tasks`;
const caseAreaRoot = () => join(rt.dataDir, 'modules', 'juscite.cases.registry', 'cases');
const agentsOf = (caseId) => {
  const p = join(caseAreaRoot(), caseId, 'AGENTS.md');
  return existsSync(p) ? readFileSync(p, 'utf8') : '';
};

try {
  const ready = await waitReady(rt, 90000);
  // 就绪窗口 90s 家族口径（DSH 池 12 包首启 staging 在慢速盘/AV 节流下可 >15s）。
  if (!check('spawn/ready', 'stub runtime 起服就绪（JUSCITE_READY，真实装配态）', Boolean(ready), rt.stderr.slice(-200))) {
    process.exit(finish('probe-m10-tasks-residual'));
  }
  // 日程待办域搬迁（2026-11-25）：池挂载=listen 后异步装配（serve-entry void
  // mountFromManifest 既有序）——JUSCITE_READY ≠ 池挂载完成；断言面首打插件
  // 承接面路由（butler=装配序第 11 包）需等装配完成。就绪门=轮询 butler /state
  // 至 200（其前 10 包全到位；末位 viz 零 HTTP 面）——增强非弱化。
  let poolMounted = false;
  for (let i = 0; i < 240 && !poolMounted; i += 1) {
    try {
      const st = await req(rt, '/v1/dsh/plugin-api/api/juscite-butler/state');
      poolMounted = st.status === 200;
    } catch { /* 未就绪继续轮询 */ }
    if (!poolMounted) await new Promise((r) => setTimeout(r, 250));
  }
  if (!check('spawn/pool-mounted', 'DSH 池异步装配完成（butler /state → 200；装配序第 11 包到位=其前全到位）', poolMounted, 'polled 60s')) {
    process.exit(finish('probe-m10-tasks-residual'));
  }

  // 建两合成案（cases 插件承接面）+ 案件文件区脚手架（四子目录=案件域 create 同款）
  const mkCase = async (title) => {
    const r = await req(rt, `${CASES_API}/cases`, { method: 'POST', body: { title } });
    if (r.status !== 200) throw new Error(`seed case failed: ${r.status} ${JSON.stringify(r.json)}`);
    const id = r.json.id;
    for (const sub of ['documents', 'evidence', 'notes', 'outputs']) mkdirSync(join(caseAreaRoot(), id, sub), { recursive: true });
    return id;
  };
  const caseA = await mkCase('批6合成案件甲');
  const caseB = await mkCase('批6合成案件乙');
  if (!check('caselist/cases', 'cases 插件面种子两合成案建成（关联校验真链）', Boolean(caseA && caseB), JSON.stringify({ a: caseA, b: caseB }))) {
    process.exit(finish('probe-m10-tasks-residual'));
  }

  // ---------------------------------------------------------------------------
  // 3) caseList（#108）：缺案 400 原文 + 落账 + 排序
  // ---------------------------------------------------------------------------
  console.log('== 3) caseList (#108) ==');
  {
    const missing = await req(rt, TP, { method: 'POST', body: { title: '无案待办', caseId: 'case_missing' } });
    check('caselist/missing-case', 'caseId=缺案 → validation_error(400)「关联案件不存在」原文（原版 throw 消息 EXACT）',
      missing.status === 400 && missing.json?.code === 'validation_error' && missing.json?.message === '关联案件不存在',
      `${missing.status} ${JSON.stringify(missing.json)}`);

    // 排序矩阵：t1(queued,due 12-10) t2(queued,无due) t3(done,due 12-01) t4(queued,due 12-05)
    // 原版 ORDER BY (status='done') ASC, (due IS NULL OR due='') ASC, due ASC, 插入序
    // → 期望 t4(12-05) → t1(12-10) → t2(无due) → t3(done 殿后)
    const seq = [
      ['m10-t1', '2026-12-10'], ['m10-t2', null], ['m10-t3', '2026-12-01'], ['m10-t4', '2026-12-05'],
    ];
    const ids = {};
    for (const [name, due] of seq) {
      const r = await req(rt, TP, { method: 'POST', body: { title: `待办${name}`, caseId: caseA, ...(due ? { due } : {}) } });
      if (r.status !== 200) throw new Error(`seed task failed: ${r.status} ${JSON.stringify(r.json)}`);
      ids[name] = r.json.id;
    }
    const comp3 = await req(rt, `${TP}/complete`, { method: 'POST', body: { id: ids['m10-t3'] } });
    check('caselist/seed-done', '排序种子：t3 complete → done（单向推进）', comp3.status === 200 && comp3.json?.status === 'done', `${comp3.status}`);

    const list = await req(rt, `${TP}?caseId=${encodeURIComponent(caseA)}`);
    const order = (list.json?.tasks ?? []).map((t) => t.title.replace('待办m10-', ''));
    check('caselist/order', 'GET tasks?caseId= 排序照原版：queued 先（due ASC）→ 无 due 殿后 → done 殿后（[t4,t1,t2,t3]）',
      list.status === 200 && JSON.stringify(order) === JSON.stringify(['t4', 't1', 't2', 't3']),
      `order=${JSON.stringify(order)} count=${list.json?.count}`);

    const agentsA = agentsOf(caseA);
    check('caselist/agents-seeded', '四种子落账后 AGENTS.md 同步在位（`## 待办` 节 + 四行 checkbox + 截止标注）',
      agentsA.includes('## 待办') && /- \[ \] 待办m10-t1（截止：2026-12-10）/.test(agentsA) && /- \[ \] 待办m10-t2（待办m10-t2）/.test(agentsA) === false && agentsA.includes('- [ ] 待办m10-t2') && /- \[x\] 待办m10-t3（截止：2026-12-01）/.test(agentsA) && agentsA.includes('- [ ] 待办m10-t4（截止：2026-12-05）'),
      JSON.stringify(agentsA).slice(0, 240));
  }

  // ---------------------------------------------------------------------------
  // 4) update（#110）+ 换案双向同步
  // ---------------------------------------------------------------------------
  console.log('== 4) update (#110) ==');
  {
    const r = await req(rt, `${CASES_API}/cases`, { method: 'POST', body: { title: '批6合成案件丙' } });
    const caseC = r.json?.id;
    for (const sub of ['documents', 'evidence', 'notes', 'outputs']) mkdirSync(join(caseAreaRoot(), caseC, sub), { recursive: true });
    const created = await req(rt, TP, { method: 'POST', body: { title: '换案待办', caseId: caseA, due: '2026-12-15' } });
    const id = created.json?.id;
    const emptyTitle = await req(rt, `${TP}/update`, { method: 'POST', body: { id, title: '  ', due: null, caseId: null } });
    check('update/empty-title', '#110 空标题 → 400「待办标题不能为空」原文', emptyTitle.status === 400 && emptyTitle.json?.message === '待办标题不能为空', `${emptyTitle.status} ${JSON.stringify(emptyTitle.json)}`);
    const badDue = await req(rt, `${TP}/update`, { method: 'POST', body: { id, title: '改', due: '2026/01/02', caseId: null } });
    check('update/bad-due', '#110 due 越格式 → 400「截止日期格式应为 YYYY-MM-DD」原文', badDue.status === 400 && badDue.json?.message === '截止日期格式应为 YYYY-MM-DD', `${badDue.status}`);

    // 换案：A → C（原版触发序：旧案先同步，换案再同步新案）
    const moved = await req(rt, `${TP}/update`, { method: 'POST', body: { id, title: '换案待办(改)', due: '2026-12-20', caseId: caseC } });
    check('update/move-ok', '#110 换案生效（caseId=C + title/due 全量替换）', moved.status === 200 && moved.json?.caseId === caseC && moved.json?.title === '换案待办(改)' && moved.json?.due === '2026-12-20', JSON.stringify(moved.json));
    const agentsA = agentsOf(caseA);
    const agentsC = agentsOf(caseC);
    check('update/move-sync', '换案双向 AGENTS.md 同步：原案节不再含该待办、新案节含之（旧案先同步换案再同步=原版触发序）',
      !agentsA.includes('换案待办') && agentsC.includes('- [ ] 换案待办(改)（截止：2026-12-20）'),
      JSON.stringify({ a: agentsA.slice(-160), c: agentsC.slice(-160) }));

    // 清关联（caseId ''→null）：C 节更新为无该待办
    const cleared = await req(rt, `${TP}/update`, { method: 'POST', body: { id, title: '无案待办(清)', due: null, caseId: null } });
    check('update/clear-case', "#110 caseId ''→null 清关联生效", cleared.status === 200 && cleared.json?.caseId === null && cleared.json?.due === null, JSON.stringify(cleared.json));
    const agentsC2 = agentsOf(caseC);
    check('update/clear-sync', '清关联后原案节更新（新案节不再含该待办）', !agentsC2.includes('无案待办(清)'), JSON.stringify(agentsC2.slice(-140)));

    const unknown = await req(rt, `${TP}/update`, { method: 'POST', body: { id: 'task_none', title: 'x', due: null, caseId: null } });
    check('update/notfound', '#110 unknown id → not_found(404)', unknown.status === 404 && unknown.json?.code === 'not_found', `${unknown.status}`);
  }

  // ---------------------------------------------------------------------------
  // 5) setDue（#111）
  // ---------------------------------------------------------------------------
  console.log('== 5) setDue (#111) ==');
  {
    const t = await req(rt, TP, { method: 'POST', body: { title: '到期待办', caseId: caseA } });
    const id = t.json?.id;
    const set = await req(rt, `${TP}/due`, { method: 'POST', body: { id, due: '2027-01-15' } });
    check('due/set', '#111 setDue 设置生效', set.status === 200 && set.json?.due === '2027-01-15', JSON.stringify(set.json));
    const bad = await req(rt, `${TP}/due`, { method: 'POST', body: { id, due: '20270115' } });
    check('due/bad', '#111 越格式 → 400 原文', bad.status === 400 && bad.json?.message === '截止日期格式应为 YYYY-MM-DD', `${bad.status}`);
    const clear = await req(rt, `${TP}/due`, { method: 'POST', body: { id, due: null } });
    check('due/clear', '#111 清空（null）生效', clear.status === 200 && clear.json?.due === null, JSON.stringify(clear.json));
    const unknown = await req(rt, `${TP}/due`, { method: 'POST', body: { id: 'task_none', due: '2027-01-01' } });
    check('due/notfound', '#111 unknown id → 404', unknown.status === 404, `${unknown.status}`);
  }

  // ---------------------------------------------------------------------------
  // 6) remove（#112）
  // ---------------------------------------------------------------------------
  console.log('== 6) remove (#112) ==');
  {
    const t = await req(rt, TP, { method: 'POST', body: { title: '待删待办', caseId: caseA } });
    const id = t.json?.id;
    const removed = await req(rt, `${TP}/delete`, { method: 'POST', body: { id } });
    check('remove/ok', '#112 删行 → {removed:true, task=删前快照}', removed.status === 200 && removed.json?.removed === true && removed.json?.task?.id === id, JSON.stringify(removed.json));
    const again = await req(rt, `${TP}/delete`, { method: 'POST', body: { id } });
    check('remove/notfound', '#112 unknown id → 404', again.status === 404, `${again.status}`);
    const list = await req(rt, `${TP}?caseId=${encodeURIComponent(caseA)}`);
    check('remove/gone-from-caseList', 'caseList 里消失', !(list.json?.tasks ?? []).some((x) => x.id === id), `count=${list.json?.count}`);
    const agentsA = agentsOf(caseA);
    check('remove/sync', '删行后原案 AGENTS.md 节同步（不含该待办）', !agentsA.includes('待删待办'), JSON.stringify(agentsA.slice(-140)));
  }

  // ---------------------------------------------------------------------------
  // 7) 审计：五类 kind 落插件域 audit_events
  // ---------------------------------------------------------------------------
  console.log('== 7) plugin-domain audit ==');
  {
    const t = await req(rt, TP, { method: 'POST', body: { title: '审计待办', caseId: caseA } });
    const id = t.json?.id;
    await req(rt, `${TP}/complete`, { method: 'POST', body: { id } });
    await req(rt, `${TP}/update`, { method: 'POST', body: { id, title: '审计待办改', due: null, caseId: caseA } });
    await req(rt, `${TP}/due`, { method: 'POST', body: { id, due: '2027-02-01' } });
    await req(rt, `${TP}/delete`, { method: 'POST', body: { id } });
    const aud = await req(rt, `${PLUGIN_API}/tasks/audit-events`);
    const kinds = (aud.json?.events ?? []).map((e) => e.kind);
    check('audit/kinds', '五类 kind 照落插件域 audit_events（task.add/update/due/remove/toggle 原名；M19 链不再收 task.*=具名记账）',
      aud.status === 200 && ['task.add', 'task.update', 'task.due', 'task.remove', 'task.toggle'].every((k) => kinds.includes(k)),
      JSON.stringify(kinds.slice(0, 10)));
  }

  // ---------------------------------------------------------------------------
  // 8) cases detail tasks 域（回环改锚 butler 承接面）
  // ---------------------------------------------------------------------------
  console.log('== 8) cases detail tasks domain ==');
  {
    await req(rt, TP, { method: 'POST', body: { title: '详情聚合待办', caseId: caseA, due: '2027-03-03' } });
    const detail = await req(rt, `${CASES_API}/cases/detail?id=${encodeURIComponent(caseA)}`);
    const tasks = detail.json?.tasks ?? [];
    check('detail/tasks-nonempty', 'cases detail tasks 域注入不再空（回环上游=butler 承接面 /api/juscite-butler/tasks?caseId=）',
      detail.status === 200 && Array.isArray(tasks) && tasks.some((t) => t.title === '详情聚合待办'),
      `status=${detail.status} tasks=${JSON.stringify(tasks).slice(0, 160)}`);
    const pending = detail.json?.pendingModules ?? [];
    check('detail/pending-note', 'tasks 回环在场 → pendingModules 不含 tasks 缺 env 注记',
      !pending.some((p) => String(p).includes('tasks 读面回环')), JSON.stringify(pending));
  }
} finally {
  cleanupRt(rt);
}

try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
try { rmSync(dir, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-m10-tasks-residual'));
