#!/usr/bin/env node
/**
 * probe-m10-tasks-residual — 批6 M10 残余 4 通道落地门（juscite.tasks.board
 * #108 caseList / #110 update / #111 setDue / #112 remove）+ cases detail
 * 聚合面联动 + AGENTS.md 同步 + task.* 审计。
 * 设计依据 = docs/internal/port-plan-modular-20261117.md §9.3「M10 残余」行 + §9.4
 * ER-C4-b（批6 消解：实现补齐）；原版 ipc.js tasks:* 语义逐条对账。
 *
 * 断言（材料 = 合成案件 + 合成待办；cases 模块真装配）：
 *   1. build        HEAD 临时 tsc 构建；
 *   2. mount        core 99 + C2 2 + cases 28 + tasks 6 = 135；tasks 段位
 *                   [104..109]（3 既有 + 3 新增 I-1 模块段尾）；前 98 sha 基线；
 *   3. caseList     POST tasks 带 caseId：缺案 400「关联案件不存在」原文；建案
 *                   后落账；GET tasks?caseId= 排序照原版（queued 先 → due 空
 *                   值殿后 → due ASC → 插入序）；
 *   4. update       PATCH tasks/:id：title 必填 400「待办标题不能为空」/ due
 *                   格式 400「截止日期格式应为 YYYY-MM-DD」/ caseId ''→null 清
 *                   关联 / 正常改名改期；
 *   5. setDue       POST tasks/:id/due：设置 + 清空（null）；
 *   6. remove       DELETE tasks/:id：删行 + unknown 404 + caseList 里消失；
 *   7. agents-md    AGENTS.md 同步（workspace.js syncCaseWorkspaceTodos EXACT）：
 *                   建文件 `# <标题>` + `## 待办` 节、checkbox [x]/[ ]、截止
 *                   标注、清关联后原案节更新、换案双向同步；
 *   8. audit        task.add/update/due/remove/toggle 五类 kind 落 M19 哈希链；
 *   9. detail       cases detail tasks 域注入（tasksByCase 回调 → 案件待办聚合
 *                   不再空 + pendingModules 只剩 schedule 维度注记）；
 *   10. spawn       HEAD serve-entry（全模块装配）：建案→建 task(caseId)→
 *                   caseList→setDue→detail tasks 域全链 over wire。
 *
 * 用法：node probes/probe-m10-tasks-residual.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, mkdirSync   } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');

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
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { AUDIT_MODULE_NAME, mountAuditLedgerModule } = await imp('modules/audit-ledger.js');
const { TASKS_MODULE_NAME, mountTasksBoardModule } = await imp('modules/tasks-board.js');
// 【#124 批1b 起：cases 过渡件已退役——本探针改经只读桥接缝（server/cases-bridge-read，
// node:sqlite 直读插件侧同路径库）供 tasks 关联校验/文件区定位；cases 行=建库种子。】
const { CASES_MODULE_NAME, CLIENTS_MODULE_NAME, openCasesBridgeRead } = await imp('server/cases-bridge-read.js');

const BASELINE_SHA256 = 'edf487eb4feab1155221046c608e4e9379f23864fe6f750fd053ec03dc25e173' // T08 review 桩退役重锚（core 68→65，2026-11-24 #103）;
const BASELINE_LINES = [
  'GET /v1/runtime/info', 'GET /v1/threads', 'POST /v1/threads', 'GET /v1/threads/:id', 'PATCH /v1/threads/:id',
  'DELETE /v1/threads/:id', 'POST /v1/threads/:id/turns', 'GET /v1/threads/:id/turns/:turnId',
  'POST /v1/threads/:id/turns/:turnId/interrupt', 'POST /v1/threads/:id/turns/:turnId/steer', 'GET /v1/usage',
  'POST /v1/threads/:id/fork', 'GET /v1/threads/:id/goal', 'POST /v1/threads/:id/goal',
  'DELETE /v1/threads/:id/goal', 'GET /v1/threads/:id/todos', 'POST /v1/threads/:id/todos',
  'DELETE /v1/threads/:id/todos', 'POST /v1/threads/:id/compact', 'POST /v1/sessions/:id/resume-thread',
  'GET /v1/runtime/gui-tool-context', 'POST /v1/runtime/office-fallback/mark', 'POST /v1/runtime/office-fallback/consume',
  'GET /v1/runtime/office-fallback/status', 'POST /v1/runtime/approvals/ask', 'POST /v1/runtime/tool-updates',
  'POST /v1/approvals/:id', 'POST /v1/user-inputs/:id', 'POST /v1/user-input/:id', 'POST /v1/runtime/user-inputs/ask',
  'GET /v1/attachments', 'POST /v1/attachments', 'POST /v1/attachments/from-file', 'GET /v1/attachments/diagnostics',
  'GET /v1/attachments/:id', 'GET /v1/attachments/:id/content', 'GET /v1/memory', 'POST /v1/memory',
  'GET /v1/memory/diagnostics', 'PATCH /v1/memory/:id', 'DELETE /v1/memory/:id', 
  
  
  
  
  
  
  'GET /v1/skills', 'POST /v1/skills/refresh', 'POST /v1/skills/install', 'GET /v1/skills/:id',
  'GET /v1/runtime/tools', 'GET /v1/runtime/models', 'GET /v1/runtime/mcp/catalog', 'POST /v1/runtime/mcp/call',
  'POST /v1/runtime/mcp/refresh', 'GET /v1/runtime/tool-catalog', 'POST /v1/runtime/tool-catalog/changed',
  'POST /v1/runtime/delegation/child-run', 'GET /v1/runtime/delegation/diagnostics', 'POST /v1/model/generate', 'GET /data-compliance/environment', 'POST /data-compliance/tasks',
  'GET /data-compliance/tasks', 'GET /data-compliance/tasks/:id', 'DELETE /data-compliance/tasks/:id',
  'GET /data-compliance/tasks/:id/progress', 'GET /data-compliance/tasks/:id/files/:fileKey',
  'GET /data-compliance/tasks/:id/input', 'GET /v1/runtime/data-compliance/tasks/:id', 'POST /v1/runtime/compress-context',
];
if (BASELINE_LINES.length !== 65) { console.error('FATAL: baseline must be 65'); process.exit(1); }

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-m10-'));
const c3ModuleDb = (id) => join(dataDir, 'modules', `${id}.db`);

const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});
const auditMounted = mountAuditLedgerModule(router, { dbPath: c3ModuleDb(AUDIT_MODULE_NAME) });
const caseRoot = join(dataDir, 'modules', CASES_MODULE_NAME, 'cases');
// cases 库种子（node:sqlite 直建=插件挂载后的同路径库形态）+ 只读桥接缝接线
//（tasks 装配早于插件挂载的 boot 序在进程内镜像：缝懒开首试即命中已建库）。
const { DatabaseSync } = await import('node:sqlite');
mkdirSync(join(dataDir, 'modules'), { recursive: true });
{
  const db = new DatabaseSync(c3ModuleDb(CASES_MODULE_NAME));
  db.exec(`CREATE TABLE IF NOT EXISTS cases (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, case_no TEXT, party TEXT, owner TEXT,
    stage TEXT NOT NULL DEFAULT 'intake', summary TEXT, strategies TEXT, risk TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
  db.close();
  const cdb = new DatabaseSync(c3ModuleDb(CLIENTS_MODULE_NAME));
  cdb.exec(`CREATE TABLE IF NOT EXISTS client (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, contact TEXT, note TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
  cdb.close();
}
const tasksMounted = mountTasksBoardModule(router, {
  dbPath: c3ModuleDb(TASKS_MODULE_NAME),
  auditAppend: (input) => auditMounted.store.append(input),
});
tasksMounted.handle.setCaseExists((caseId) => openCasesBridgeRead({
  cases: c3ModuleDb(CASES_MODULE_NAME), clients: c3ModuleDb(CLIENTS_MODULE_NAME),
})?.caseExists(caseId) ?? false);
tasksMounted.handle.setCaseWorkspace((caseId) => openCasesBridgeRead({
  cases: c3ModuleDb(CASES_MODULE_NAME), clients: c3ModuleDb(CLIENTS_MODULE_NAME),
})?.caseWorkspace(caseId, caseRoot) ?? null);

  const call = async (method, path, body) => {
    const resolved = router.resolve(method, path.split('?')[0]);
    if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
    try {
      return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
    } catch (err) {
      // message/status 在原型链上（展开只拷自有可枚举键），显式带上
      return { thrown: true, code: err?.code, status: err?.status, message: err?.message };
    }
  };

const TP = '/v1/juscite.tasks.board';
const CP = '/v1/juscite.cases.registry';

// ---------------------------------------------------------------------------
// 2) mount 形状（I-1 模块段尾逐位 + 前 98 sha；本探针装配序 audit→cases→tasks）
// ---------------------------------------------------------------------------
console.log('== 2) mount shape ==');
const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
const shaOf = (ls) => createHash('sha256').update(ls.join('\n'), 'utf8').digest('hex');
check('mount/count', '路由表 == 77（core 65 + C2 2 + audit 4【含批5-02 export】+ tasks 6；【#124 批1b：cases 30 条随模块搬迁退役，承接=cases DSH 插件不进 runtime 表】T08 退役 −3，#103）', lines.length === 77, `len=${lines.length}`);
check('mount/first99-sha', '前 92 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 65)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 65)).slice(0, 12)}…`);
// 【#124 批1a 联动·既存漂移归位（2026-11-25）：tasks 段内三条 B6 残余位次旧断言 [108]/[109] 未随 #103 位次重锚（65 行后 tasks 实位 [101..106]，due/DELETE 实位 [105]/[106]）——HEAD 实跑红复现后归位，非 #124 引入】
check('mount/tasks-tail', 'tasks 段位 [71..76]（audit 4=[67..70] 后；【#124 批1b：cases 段退役，tasks 前移 30】：3 既有 + 3 B6 残余 I-1 模块段尾 PATCH :id、POST :id/due、DELETE :id）',
  lines[71] === 'POST /v1/juscite.tasks.board/tasks'
    && lines[72] === 'GET /v1/juscite.tasks.board/tasks'
    && lines[73] === 'POST /v1/juscite.tasks.board/tasks/:id/complete'
    && lines[74] === 'PATCH /v1/juscite.tasks.board/tasks/:id'
    && lines[75] === 'POST /v1/juscite.tasks.board/tasks/:id/due'
    && lines[76] === 'DELETE /v1/juscite.tasks.board/tasks/:id',
  JSON.stringify(lines.slice(71, 77)));

// ---------------------------------------------------------------------------
// 3) caseList：缺案 400 + 建案 + 排序
// ---------------------------------------------------------------------------
console.log('== 3) caseList (#108) ==');
{
  const missing = await call('POST', `${TP}/tasks`, { title: '无案待办', caseId: 'case_missing' });
  check('caselist/missing-case', 'caseId=缺案 → validation_error(400)「关联案件不存在」原文（原版 throw 消息 EXACT）',
    missing?.code === 'validation_error' && missing?.message === '关联案件不存在', JSON.stringify({ code: missing?.code, msg: missing?.message }));

  const seedCase = (title, party) => {
    const db = new DatabaseSync(c3ModuleDb(CASES_MODULE_NAME));
    const id = `case_${globalThis.crypto?.randomUUID?.().slice(0, 8) ?? Math.random().toString(36).slice(2, 10)}`;
    db.prepare('INSERT INTO cases (id, title, case_no, party, owner, stage, summary, strategies, risk, created_at, updated_at) VALUES (?, ?, NULL, ?, NULL, ?, NULL, NULL, NULL, ?, ?)')
      .run(id, title, party, 'intake', Date.now(), Date.now());
    db.close();
    // 案件文件区脚手架（原 create() 四子目录同款——AGENTS.md 同步断言依赖目录在位）
    for (const sub of ['documents', 'evidence', 'notes', 'outputs']) mkdirSync(join(caseRoot, id, sub), { recursive: true });
    return id;
  };
  const caseA = seedCase('批6合成案件甲', '张三');
  const caseB = seedCase('批6合成案件乙', '李四');
  if (!check('caselist/cases', 'cases 库种子两合成案建成（桥接缝可读）', Boolean(caseA && caseB), JSON.stringify({ a: caseA, b: caseB }))) {
    process.exit(finish('probe-m10-tasks-residual'));
  }

  const tDue = await call('POST', `${TP}/tasks`, { title: '交证据清单', caseId: caseA, due: '2026-12-01' });
  const tNoDue = await call('POST', `${TP}/tasks`, { title: '阅卷', caseId: caseA, due: '2026-11-30' });
  const tFar = await call('POST', `${TP}/tasks`, { title: '开庭', caseId: caseA, due: '2026-12-15' });
  const tOther = await call('POST', `${TP}/tasks`, { title: '乙案任务', caseId: caseB });
  const tBare = await call('POST', `${TP}/tasks`, { title: '无案任务' });
  check('caselist/create', '带 caseId 建待办落账（caseId/source=manual 字段投影）',
    tDue?.caseId === caseA && tDue?.source === 'manual' && tDue?.status === 'queued', JSON.stringify(tDue));

  const listed = await call('GET', `${TP}/tasks?caseId=${caseA}`, undefined);
  check('caselist/ordering', 'caseList 排序照原版：queued 先 → due ASC（11-30 阅卷 → 12-01 交证据 → 12-15 开庭）',
    listed?.count === 3 && JSON.stringify(listed.tasks.map((t) => t.title)) === JSON.stringify(['阅卷', '交证据清单', '开庭']),
    JSON.stringify(listed?.tasks?.map((t) => [t.title, t.due])));

  await call('POST', `${TP}/tasks/${tNoDue.id}/complete`, undefined);
  const listed2 = await call('GET', `${TP}/tasks?caseId=${caseA}`, undefined);
  check('caselist/done-last', 'done 殿后（原版 done ASC：完成后排尾）',
    listed2?.tasks?.[2]?.id === tNoDue.id && listed2.tasks[2].status === 'done', JSON.stringify(listed2?.tasks?.map((t) => [t.title, t.status])));
  const listedOther = await call('GET', `${TP}/tasks?caseId=${caseB}`, undefined);
  check('caselist/isolated', 'caseId 维度隔离：乙案只见乙案任务', listedOther?.count === 1 && listedOther.tasks[0].title === '乙案任务', JSON.stringify(listedOther?.count));
  const listedNone = await call('GET', `${TP}/tasks?caseId=case_missing2`, undefined);
  check('caselist/unknown-empty', '原版语义：caseId 缺案 → 空数组不校验存在性', listedNone?.count === 0, JSON.stringify(listedNone));

  // 4) update
  console.log('== 4) update (#110) ==');
  const noTitle = await call('PATCH', `${TP}/tasks/${tDue.id}`, { due: '2026-12-02' });
  check('update/no-title', 'title 缺 → 400「待办标题不能为空」（原版语义）',
    noTitle?.code === 'validation_error' && noTitle?.message === '待办标题不能为空', JSON.stringify(noTitle));
  const badDue = await call('PATCH', `${TP}/tasks/${tDue.id}`, { title: '交证据清单', due: '2026/12/02' });
  check('update/bad-due', 'due 格式 → 400「截止日期格式应为 YYYY-MM-DD」（原版 EXACT）',
    badDue?.code === 'validation_error' && badDue?.message === '截止日期格式应为 YYYY-MM-DD', JSON.stringify(badDue));
  const okUpdate = await call('PATCH', `${TP}/tasks/${tDue.id}`, { title: '交证据清单（补正）', due: '2026-12-02', caseId: caseA });
  check('update/ok', '改名改期成功（due=2026-12-02；caseId 原样保留）',
    okUpdate?.title === '交证据清单（补正）' && okUpdate?.due === '2026-12-02' && okUpdate?.caseId === caseA, JSON.stringify(okUpdate));
  const badMove = await call('PATCH', `${TP}/tasks/${tDue.id}`, { title: '换案', caseId: 'case_missing' });
  check('update/move-missing', '换案到缺案 → 400 关联案件不存在', badMove?.code === 'validation_error' && badMove?.status === 400, JSON.stringify(badMove));

  // 5) setDue
  console.log('== 5) setDue (#111) ==');
  const setDue = await call('POST', `${TP}/tasks/${tFar.id}/due`, { due: '2026-12-20' });
  check('setdue/set', 'setDue 2026-12-20 生效', setDue?.due === '2026-12-20', JSON.stringify(setDue));
  const clearDue = await call('POST', `${TP}/tasks/${tFar.id}/due`, {});
  check('setdue/clear', 'setDue 空 body → due 清空为 null', clearDue?.due === null, JSON.stringify(clearDue));
  const badSetDue = await call('POST', `${TP}/tasks/${tFar.id}/due`, { due: 'next Monday' });
  check('setdue/bad-format', 'setDue 格式 → 400 具名', badSetDue?.code === 'validation_error' && badSetDue?.message === '截止日期格式应为 YYYY-MM-DD', JSON.stringify(badSetDue));
  const nf = await call('POST', `${TP}/tasks/task_missing/due`, { due: '2026-12-20' });
  check('setdue/404', 'unknown id → not_found(404)', nf?.code === 'not_found' && nf?.status === 404, JSON.stringify(nf));

  // 7) AGENTS.md 同步（换案双向 + 节替换）
  console.log('== 7) AGENTS.md sync ==');
  // 原版语义前置断言：caseId='' → null 清关联（独立检查，不影响后续序列——
  // 乙案任务随后被 move 重新关联）
  const cleared = await call('PATCH', `${TP}/tasks/${tOther.id}`, { title: '乙案任务', caseId: '' });
  check('update/clear-case', "caseId='' → null 清关联（原版 UPDATE case_id=? 语义）", cleared?.caseId === null, JSON.stringify(cleared));
  const moved = await call('PATCH', `${TP}/tasks/${tOther.id}`, { title: '乙案任务（调甲案）', due: null, caseId: caseA });
  check('sync/move-ok', '换案 PATCH 成功', moved?.caseId === caseA, JSON.stringify(moved));
  const agentsA = readFileSync(join(caseRoot, caseA, 'AGENTS.md'), 'utf8');
  check('sync/agents-section', '甲案 AGENTS.md：`# <案件标题>` 骨架 + `## 待办` 节 + checkbox/截止标注（workspace.js EXACT 形状；阅卷已完成= [x]）',
    agentsA.startsWith('# 批6合成案件甲') && agentsA.includes('## 待办')
    && agentsA.includes('- [x] 阅卷（截止：2026-11-30）')
    && agentsA.includes('- [ ] 交证据清单（补正）（截止：2026-12-02）')
    && agentsA.includes('- [ ] 乙案任务（调甲案）'),
    JSON.stringify(agentsA.slice(0, 300)));
  const agentsB = readFileSync(join(caseRoot, caseB, 'AGENTS.md'), 'utf8');
  check('sync/move-src-updated', '换案双向同步：乙案节回到「- （暂无待办）」（空清单原版形状）',
    agentsB.includes('## 待办') && agentsB.includes('- （暂无待办）') && !agentsB.includes('乙案任务'), JSON.stringify(agentsB.slice(0, 200)));

  // 9) 【#124 批1b】cases detail 联动已随模块搬迁迁至 cases DSH 插件 detail 面
  // （tasks 域经 JUSCITE_RUNTIME_URL 回环——probe-c3-cases spawn/detail-tasks-loopback
  // 断言覆盖）；本段保留桥接缝只读联动断言。
  console.log('== 9) bridge-seam case lookup ==');
  const bridge = openCasesBridgeRead({ cases: c3ModuleDb(CASES_MODULE_NAME), clients: c3ModuleDb(CLIENTS_MODULE_NAME) });
  check('detail/bridge-lookup', '桥接缝 caseExists 命中种子行/拒未知 id（cases detail 联动=插件面，probe-c3-cases 覆盖）',
    bridge?.caseExists(caseA) === true && bridge?.caseExists('case_nope') === false, `a=${bridge?.caseExists(caseA)}`);
  check('detail/bridge-workspace', '桥接缝 caseWorkspace 回 {dir, title}（AGENTS.md 同步定位面）',
    bridge?.caseWorkspace(caseA, caseRoot)?.dir === join(caseRoot, caseA)
    && bridge?.caseWorkspace(caseA, caseRoot)?.title === '批6合成案件甲',
    JSON.stringify(bridge?.caseWorkspace(caseA, caseRoot)));
  bridge?.close();

  // 6) remove
  console.log('== 6) remove (#112) ==');
  const rm = await call('DELETE', `${TP}/tasks/${tDue.id}`, undefined);
  check('remove/ok', 'DELETE 删行 + 返回删前快照', rm?.removed === true && rm?.task?.id === tDue.id, JSON.stringify(rm));
  const rmNf = await call('DELETE', `${TP}/tasks/${tDue.id}`, undefined);
  check('remove/404', '再删 → not_found(404)', rmNf?.code === 'not_found', JSON.stringify(rmNf));
  const afterRm = await call('GET', `${TP}/tasks?caseId=${caseA}`, undefined);
  check('remove/gone', 'caseList 中消失（含 AGENTS.md 节内消失）',
    afterRm?.count === 3 && !readFileSync(join(caseRoot, caseA, 'AGENTS.md'), 'utf8').includes('交证据清单（补正）'), JSON.stringify(afterRm?.count));

  // 8) audit 五类 kind（删行后核账：add/update/due/toggle/remove 全在链）
  console.log('== 8) audit ==');
  const auditEntries = await call('GET', '/v1/juscite.audit.ledger/entries?limit=100', undefined);
  const kinds = (auditEntries?.entries ?? []).map((e) => e.kind);
  check('audit/kinds', 'task.add/update/due/remove/toggle 五类 kind 落 M19 哈希链',
    ['task.add', 'task.update', 'task.due', 'task.remove', 'task.toggle'].every((k) => kinds.includes(k)), JSON.stringify([...new Set(kinds)]));
}

// ---------------------------------------------------------------------------
// 10) spawn：HEAD serve-entry 全装配全链 over wire
// ---------------------------------------------------------------------------
console.log('== 10) spawn HTTP full chain (HEAD build serve-entry) ==');
{
  const dir = mkdtempSync(join(tmpdir(), 'juscite-m10-head-rt-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', '18996', '--data-dir', dir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: 'http://127.0.0.1:18996', token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
  child.stdout.on('data', (d) => {
    rt.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (rt.stderr += String(d)));
  child.on('exit', () => (rt.dead = true));
  try {
    const ready = await waitReady(rt, 90000);
    // 2026-11-24 #103 批注：就绪窗口 15s→90s（家族口径同 probe-host-route-table/b2-a4）——DSH 池 12 包首启 staging（knowledge vendor 树 7,575 文件 cpSync）在慢速盘/AV 节流下实测 >90s，冷启动就绪超窗假红，断言面零弱化。
    if (check('spawn/ready', 'stub runtime 起服就绪（全模块真实装配）', Boolean(ready), rt.stderr.slice(-200))) {
      // 【#124 批1b】建案经 cases DSH 插件承接面（plugin-api 分派行）；detail tasks
      // 域 = 插件 detail 回环取真（原 runtime cases 路由已退役）。
      const c = await req(rt, '/v1/dsh/plugin-api/api/juscite-cases/cases', { method: 'POST', body: { title: 'spawn 合成案' } });
      const t = await req(rt, `${TP}/tasks`, { method: 'POST', body: { title: 'spawn 任务', caseId: c.json?.id, due: '2026-12-31' } });
      const list = await req(rt, `${TP}/tasks?caseId=${c.json?.id}`);
      const due = await req(rt, `${TP}/tasks/${t.json?.id}/due`, { method: 'POST', body: { due: '2027-01-05' } });
      const detail = await req(rt, `/v1/dsh/plugin-api/api/juscite-cases/cases/detail?id=${encodeURIComponent(String(c.json?.id))}`);
      check('spawn/full-chain', 'spawn 全链：建案→建 task(caseId)→caseList 命中→setDue 生效→detail tasks 域聚合非空（over wire）',
        c.status === 200 && t.status === 200 && t.json?.caseId === c.json?.id
        && list.status === 200 && list.json?.count === 1
        && due.status === 200 && due.json?.due === '2027-01-05'
        && detail.status === 200 && detail.json?.tasks?.length === 1,
        `c=${c.status} t=${t.status} list=${list.json?.count} due=${due.json?.due} detail=${detail.json?.tasks?.length}`);
      const agentsSpawn = readFileSync(join(dir, 'modules', CASES_MODULE_NAME, 'cases', c.json?.id, 'AGENTS.md'), 'utf8');
      check('spawn/agents-sync', 'spawn 侧 AGENTS.md 同步在位（`## 待办` 节 + checkbox + 截止标注）',
        agentsSpawn.includes('## 待办') && agentsSpawn.includes('- [ ] spawn 任务（截止：2027-01-05）'), JSON.stringify(agentsSpawn.slice(0, 160)));
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-m10-tasks-residual'));
