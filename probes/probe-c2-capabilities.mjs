#!/usr/bin/env node
/**
 * probe-c2-capabilities — C2 六能力 capability 注册落地门（ROADMAP 线C C2 行；
 * 设计依据 = docs/module-contract-20261117.md 不变量 I-4 + port-plan-modular
 * -20261117.md §5.2 六能力统一 capability 注册 + §5.2.3 两条执行路径）。
 *
 * 断言：
 *   1. build        HEAD 源码临时 tsc 构建成功（量测对象永远是 HEAD；构建目录
 *                   在 runtime/ 内以解析 node_modules，跑完即删）；
 *   2. mount        juscite.host.capabilities 模块经 ModuleHost 装配：start 无
 *                   失败；2 条新路由追加在 core 99 条之后（I-1），前 99 sha
 *                   == 基线；路由 path 以 /v1/juscite.host.capabilities/ 前缀
 *                   （宿主校验面）；
 *   3. decl         六能力 CapabilityDecl 簿记可见（== 6 条），逐条形状校验
 *                   （executor:'host' / scope 枚举 / policy 枚举 / state 形状）
 *                   + id 与 primitive 对照 v2 §5.2.2 登记表字面；
 *   4. negative     六能力 id 重复注册 → capability_conflict（宿主拒绝）；
 *   5. trigger      六能力逐个可触发：askHostCapability park 一次宿主调用，
 *                   下行信号 = 既有 32 kind 的 tool_call_ready（I-2 零新增；
 *                   fields 贴 ToolCallReadyEvent 形状 {toolName, callId,
 *                   readyCount}），toolName == capabilityId；
 *   6. adjudicate   六能力逐个可裁决（放行/拒绝两路径）：裁决面 POST
 *                   /v1/juscite.host.capabilities/calls/:callId 放行
 *                   {ok:true,output} → park 收敛 {ok:true,status:'ok'}；
 *                   拒绝 {ok:false} → 收敛 {ok:false,status:'error',
 *                   isError:true}（fail-closed）；
 *   7. negative     unknown callId → not_found(404)；已裁决再裁决 →
 *                   conflict(409)（审批门 parking 范式同款，I-3）；orphan
 *                   thread 触发 → not_found；
 *   8. ttl          Config.hostCalls.timeoutMs 真实改变 park TTL（§1.3 可变
 *                   量走 Config）：timeoutMs=200 触发不裁决 → expired 收敛；
 *   9. declare      声明面（壳启动时一次性声明能力表，v2 §5.2.3 路径 B）：合
 *                   法声明 → {acknowledged,count,declaredIds} 且簿记可见；非
 *                   法条目（executor≠host / scope 越枚举 / state 缺失）→
 *                   validation_error 且不部分收下；再次声明幂等整表替换；
 *  10. spawn        stub runtime HTTP 全链：裁决面 unknown → 404；声明面合法
 *                   → 200 acknowledged；非法 → 400（真实 http-server 装配态）。
 *
 * 口径：纯进程内 + 一次 stub spawn，零模型额度；断言绑定退出码（rig.mjs
 * makeChecks）。风格照 probe-host-route-table / probe-b2-a4（hermes node22 直跑）。
 * 用法：node probes/probe-c2-capabilities.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnRt, waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode, sleep } from './rig.mjs';

// better-sqlite3 ABI 不兼容即重 exec（必须在任何检查/状态之前——rig.mjs 既有口径）
ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

// v2 §5.2.2 六能力登记表字面（id → primitive/scope/policy）。
// scope erratum：登记表 notification/keychain 记「turn + ui」复合值，C1 已入库
// CapabilityDecl.scope 为单值形状——以已入库代码为准取 'turn'（本批唯一有触发/
 // 裁决机电路径的面；ui 侧经声明面登记），erratum candidate 随返回值上报。
const REGISTRY_TABLE = [
  { id: 'host.tray', primitive: 'Tray+Menu', scope: 'ui', policy: 'auto' },
  { id: 'host.notification', primitive: 'Notification', scope: 'turn', policy: 'auto' },
  { id: 'host.print-pdf', primitive: 'webContents.printToPDF', scope: 'turn', policy: 'on-request' },
  { id: 'host.keychain', primitive: 'safeStorage', scope: 'turn', policy: 'on-request' },
  { id: 'host.updater', primitive: 'autoUpdater', scope: 'ui', policy: 'on-request' },
  { id: 'host.file-dialog', primitive: 'dialog.showOpenDialog/showSaveDialog', scope: 'ui', policy: 'auto' },
];

// 与 probe-host-route-table 同一基线常量（前 99 core 的 sha；漂移时两门同红）
const BASELINE_SHA256 = 'e02f1384323ab1a82d041a69c257f6044afa364aaa2fbc246e52314897c4788a';
const BASELINE_LINES = [
  'GET /v1/runtime/info',
  'GET /v1/threads',
  'POST /v1/threads',
  'GET /v1/threads/:id',
  'PATCH /v1/threads/:id',
  'DELETE /v1/threads/:id',
  'POST /v1/threads/:id/turns',
  'GET /v1/threads/:id/turns/:turnId',
  'POST /v1/threads/:id/turns/:turnId/interrupt',
  'POST /v1/threads/:id/turns/:turnId/steer',
  'GET /v1/usage',
  'GET /v1/workspace/status',
  'POST /v1/threads/:id/fork',
  'GET /v1/threads/:id/goal',
  'POST /v1/threads/:id/goal',
  'DELETE /v1/threads/:id/goal',
  'GET /v1/threads/:id/todos',
  'POST /v1/threads/:id/todos',
  'DELETE /v1/threads/:id/todos',
  'POST /v1/threads/:id/compact',
  'POST /v1/sessions/:id/resume-thread',
  'GET /v1/runtime/gui-tool-context',
  'POST /v1/runtime/office-fallback/mark',
  'POST /v1/runtime/office-fallback/consume',
  'GET /v1/runtime/office-fallback/status',
  'POST /v1/runtime/approvals/ask',
  'POST /v1/runtime/tool-updates',
  'POST /v1/approvals/:id',
  'POST /v1/user-inputs/:id',
  'POST /v1/user-input/:id',
  'POST /v1/runtime/user-inputs/ask',
  'GET /v1/attachments',
  'POST /v1/attachments',
  'POST /v1/attachments/from-file',
  'GET /v1/attachments/diagnostics',
  'GET /v1/attachments/:id',
  'GET /v1/attachments/:id/content',
  'GET /v1/memory',
  'POST /v1/memory',
  'GET /v1/memory/diagnostics',
  'PATCH /v1/memory/:id',
  'DELETE /v1/memory/:id',
  'POST /v1/knowledge/sync',
  'GET /v1/knowledge/search',
  'GET /v1/knowledge/agent-sources',
  'GET /v1/knowledge/retrieve',
  'GET /v1/knowledge/diagnostics',
  'GET /v1/knowledge/tree',
  'POST /v1/knowledge/folder',
  'GET /v1/knowledge/file/extract-text',
  'GET /v1/knowledge/file/absolute-path',
  'POST /v1/knowledge/file',
  'GET /v1/knowledge/file',
  'DELETE /v1/knowledge/file',
  'POST /v1/knowledge/move',
  'POST /v1/knowledge/classify',
  'GET /v1/knowledge/:action',
  'POST /v1/knowledge/:action',
  'DELETE /v1/knowledge/:action',
  'GET /v1/knowledge/:action/:sub',
  'POST /v1/knowledge/:action/:sub',
  'DELETE /v1/knowledge/:action/:sub',
  'GET /v1/skills',
  'POST /v1/skills/refresh',
  'POST /v1/skills/install',
  'GET /v1/skills/:id',
  'GET /v1/learning-iteration/status',
  'GET /v1/learning-iteration/list',
  'POST /v1/learning-iteration/queue',
  'POST /v1/learning-iteration/cancel',
  'GET /v1/learning-iteration/:id',
  'POST /v1/learning-iteration/:id/rollback',
  'GET /v1/runtime/tools',
  'GET /v1/runtime/models',
  'GET /v1/runtime/mcp/catalog',
  'POST /v1/runtime/mcp/call',
  'POST /v1/runtime/mcp/refresh',
  'GET /v1/runtime/tool-catalog',
  'POST /v1/runtime/tool-catalog/changed',
  'POST /v1/runtime/delegation/child-run',
  'GET /v1/runtime/delegation/diagnostics',
  'GET /v1/runtime/auth/status',
  'POST /v1/runtime/auth/login',
  'POST /v1/runtime/auth/cancel',
  'POST /v1/runtime/auth/logout',
  'POST /v1/model/generate',
  'GET /v1/threads/:id/review',
  'POST /v1/threads/:id/review',
  'DELETE /v1/threads/:id/review',
  'GET /data-compliance/environment',
  'POST /data-compliance/tasks',
  'GET /data-compliance/tasks',
  'GET /data-compliance/tasks/:id',
  'DELETE /data-compliance/tasks/:id',
  'GET /data-compliance/tasks/:id/progress',
  'GET /data-compliance/tasks/:id/files/:fileKey',
  'GET /data-compliance/tasks/:id/input',
  'GET /v1/runtime/data-compliance/tasks/:id',
  'POST /v1/runtime/compress-context',
];
const shaOf = (ls) => createHash('sha256').update(ls.join('\n'), 'utf8').digest('hex');

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url)); // probes/ -> repo root
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时构建（量测对象 = HEAD；构建目录在 runtime/ 内以解析 node_modules）
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-c2-caps-${process.pid}`);
const builtOk = (() => {
  if (!existsSync(TSC)) return false;
  const r = spawnSync(process.execPath, [TSC, '-p', join(RT, 'tsconfig.json'), '--outDir', BUILD], {
    cwd: RT, encoding: 'utf8', timeout: 300000,
  });
  if (r.status !== 0) {
    console.error(r.stderr?.slice(0, 1500));
    return false;
  }
  return true;
})();
if (!check('build/fresh', 'HEAD 源码临时 tsc 构建成功（exit 0）', builtOk, TSC)) {
  try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
  process.exit(finish('probe-c2-capabilities'));
}

const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);

process.on('exit', () => {
  try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
});

// ---------------------------------------------------------------------------
// 装配 helper：core 99 基线重放 + mountHostCapabilitiesModule（宿主真实装配路径）
// ---------------------------------------------------------------------------
const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule, createHostCapabilitiesModule, HOST_CAPABILITIES, HOST_MODULE_NAME } = await imp('modules/host-capabilities.js');
const { ServiceRegistry, ModuleHost } = await imp('host/registry.js');
const { askHostCapability, HostCallGate } = await imp('server/host-call-gate.js');

const THREAD_ID = 'thr_c2probe';
const fakeThread = { id: THREAD_ID, title: 'c2 probe thread' };

/** 装配一台「core 99 + C2 模块」的宿主；返回 {router, gate, emitted, mounted}。 */
async function assembleHost({ moduleConfigs } = {}) {
  const router = new Router();
  for (const line of BASELINE_LINES) {
    const sp = line.indexOf(' ');
    router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
  }
  const emitted = [];
  const storeStub = {
    getThread: (id) => (id === THREAD_ID ? fakeThread : undefined),
    getTurn: () => undefined,
    listItemsOfTurn: () => [],
  };
  const mounted = moduleConfigs
    ? (() => {
        // 带模块 Config 的装配（TTL 段用）：直接走 ServiceRegistry + ModuleHost
        const services = new ServiceRegistry();
        services.provide('store', storeStub);
        services.provide('events', { emit: (threadId, kind, fields, opts) => { emitted.push({ threadId, kind, fields, opts }); return { seq: emitted.length }; } });
        const host = new ModuleHost({ services, router });
        const handle = createHostCapabilitiesModule();
        host.register(handle.module);
        const report = host.startSync({ [HOST_MODULE_NAME]: moduleConfigs });
        return { report, gate: handle.getGate(), declarations: handle.declarations };
      })()
    : mountHostCapabilitiesModule(router, {
        store: storeStub,
        bus: { emit: (threadId, kind, fields, opts) => { emitted.push({ threadId, kind, fields, opts }); return { seq: emitted.length }; } },
      });
  return { router, emitted, storeStub, mounted };
}

/** Router.resolve 直调裁决面 handler（真实 HTTP handler）；RuntimeApiError
 * 折叠为普通对象（code/status 为自有属性，spread 可见），不打断检查流。 */
async function adjudicate(router, callId, body) {
  const resolved = router.resolve('POST', `/v1/juscite.host.capabilities/calls/${callId}`);
  if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
  try {
    return await resolved.handler({}, { params: { callId }, query: new URLSearchParams() }, body, undefined);
  } catch (err) {
    return { thrown: true, ...err };
  }
}

// ---------------------------------------------------------------------------
// 2) mount：追加式挂载 + 前缀 + I-1 快照
// ---------------------------------------------------------------------------
console.log('== 2) mount: append-only wiring + I-1 snapshot ==');
const { router, emitted, mounted } = await assembleHost();
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  const mountFailed = mounted.report?.failed?.length ?? 0; // 手动装配分支才有 report；helper 分支失败即抛
  check('mount/start', '装配 start 无失败（startSync 同步完成），路由表 == 101', mountFailed === 0 && lines.length === 101, `len=${lines.length} failed=${mountFailed}`);
  check('mount/append-tail', '2 条新路由逐位追加在表尾（I-1）：[99]=声明面、[100]=裁决面',
    lines[99] === 'POST /v1/juscite.host.capabilities/capabilities' && lines[100] === 'POST /v1/juscite.host.capabilities/calls/:callId',
    `at99=${JSON.stringify(lines[99])} at100=${JSON.stringify(lines[100])}`);
  check('mount/first99-sha', '追加后前 99 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 99)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 99))}`);
  check('mount/prefix', '两条路由 path 均带 /v1/juscite.host.capabilities/ 命名空间前缀（宿主 module_route_prefix 校验面）',
    lines[99].startsWith('POST /v1/juscite.host.capabilities/') && lines[100].startsWith('POST /v1/juscite.host.capabilities/'),
    `at99=${lines[99]} at100=${lines[100]}`);
}

// ---------------------------------------------------------------------------
// 3) decl：六能力 CapabilityDecl 簿记 + 形状 + 登记表对照
// ---------------------------------------------------------------------------
console.log('== 3) CapabilityDecl bookkeeping + shape ==');
{
  const caps = HOST_CAPABILITIES;
  check('decl/count', '六能力 CapabilityDecl 簿记 == 6 条（I-4 同一注册面）', Array.isArray(caps) && caps.length === 6, `got=${caps.length}`);
  const shapeBad = [];
  for (const c of caps) {
    if (c.executor !== 'host' || !['turn', 'ui'].includes(c.scope) || !['auto', 'on-request', 'never'].includes(c.policy)
      || !c.state || !['available', 'disabled', 'unavailable'].includes(c.state.status) || typeof c.state.enabled !== 'boolean'
      || typeof c.id !== 'string' || typeof c.title !== 'string' || !c.title.trim()) shapeBad.push(c.id);
  }
  check('decl/shape', '逐条形状：executor=host / scope∈{turn,ui} / policy 枚举 / state{status∈枚举,enabled:bool} / title 非空',
    shapeBad.length === 0, shapeBad.join(','));
  const tableBad = [];
  for (const row of REGISTRY_TABLE) {
    const c = caps.find((x) => x.id === row.id);
    if (!c) { tableBad.push(`${row.id}: missing`); continue; }
    if (c.primitive !== row.primitive || c.scope !== row.scope || c.policy !== row.policy) {
      tableBad.push(`${row.id}: primitive=${c.primitive} scope=${c.scope} policy=${c.policy}`);
    }
  }
  check('decl/table', 'id+primitive+scope+policy 对照 v2 §5.2.2 登记表字面（六行逐一对上）', tableBad.length === 0, tableBad.join(' | '));

  // 负向：同 id 再注册 → capability_conflict（宿主拒绝，不覆盖；apply 内抛错
  // 走该模块 failed 报告 + disposer 回滚，宿主继续——§2.2）。冲突簿记在同一个
  // ModuleHost 内共享：先 register C2 模块（六能力入簿记），再 register 重复
  // id 的假模块，同一次 start 里 C2 先 apply、假模块后抛。
  let failedWithConflict = null;
  try {
    const services = new ServiceRegistry();
    services.provide('store', {});
    services.provide('events', { emit: () => ({}) });
    const router3 = new Router();
    const host3 = new ModuleHost({ services, router: router3 });
    host3.register(createHostCapabilitiesModule().module);
    host3.register({
      name: 'juscite.support.dupcap',
      apply(ctx) {
        ctx.capabilities.register({ id: 'host.print-pdf', title: 'dup', executor: 'host', scope: 'turn', policy: 'on-request', state: { status: 'available', enabled: true } });
      },
    });
    const rep = await host3.start({});
    failedWithConflict = rep.failed.find((f) => f.id === 'juscite.support.dupcap')?.error ?? null;
  } catch (err) {
    failedWithConflict = String(err);
  }
  check('decl/conflict-negative', '同 id 再注册 → capability_conflict（模块 failed 回滚，宿主不覆盖）',
    typeof failedWithConflict === 'string' && failedWithConflict.includes('capability_conflict'), String(failedWithConflict).slice(0, 160));
}

// ---------------------------------------------------------------------------
// 5-6) 六能力逐个触发 + 裁决（放行/拒绝两路径）
// ---------------------------------------------------------------------------
console.log('== 5-6) per-capability trigger + adjudicate (allow/deny) ==');
{
  let allowOk = 0, denyOk = 0, emitOk = 0;
  const detail = [];
  for (const cap of REGISTRY_TABLE) {
    // 放行路径
    const emittedBefore = emitted.length;
    const parkedAllow = askHostCapability(mounted.gate, { getThread: (id) => (id === THREAD_ID ? fakeThread : undefined) }, { threadId: THREAD_ID, capabilityId: cap.id, payload: { probe: cap.id } });
    await sleep(20); // 让 emit 与 park 就位
    const readyFrames = emitted.slice(emittedBefore).filter((e) => e.kind === 'tool_call_ready');
    const emitMatch = readyFrames.length === 1 && readyFrames[0].fields.toolName === cap.id
      && typeof readyFrames[0].fields.callId === 'string' && Number.isFinite(readyFrames[0].fields.readyCount);
    const res = await adjudicate(router, readyFrames[0]?.fields.callId, { ok: true, output: { echoed: cap.id } });
    const outcome = await parkedAllow;
    const allowMatch = res && !res.noRoute && res.callId === readyFrames[0]?.fields.callId && res.status === 'ok'
      && outcome.ok === true && outcome.status === 'ok' && outcome.output?.echoed === cap.id;
    if (emitMatch) emitOk++;
    if (allowMatch) allowOk++;
    else detail.push(`${cap.id} allow: res=${JSON.stringify(res)} outcome=${JSON.stringify(outcome)}`);

    // 拒绝路径
    const parkedDeny = askHostCapability(mounted.gate, { getThread: (id) => (id === THREAD_ID ? fakeThread : undefined) }, { threadId: THREAD_ID, capabilityId: cap.id });
    await sleep(20);
    const denyFrames = emitted.slice(-1);
    const denyCallId = denyFrames[0]?.fields?.callId;
    const resDeny = await adjudicate(router, denyCallId, { ok: false });
    const outcomeDeny = await parkedDeny;
    const denyMatch = resDeny && !resDeny.noRoute && resDeny.status === 'error'
      && outcomeDeny.ok === false && outcomeDeny.status === 'error' && outcomeDeny.isError === true;
    if (denyMatch) denyOk++;
    else detail.push(`${cap.id} deny: res=${JSON.stringify(resDeny)} outcome=${JSON.stringify(outcomeDeny)}`);
  }
  check('trigger/emit', '六能力逐个触发：下行信号 = 既有 tool_call_ready（零新增 kind），fields {toolName=capabilityId, callId, readyCount}（I-2）', emitOk === 6, `emitOk=${emitOk}/6`);
  check('adjudicate/allow', '六能力逐个放行：裁决面 {ok:true,output} → 200 {callId,status:ok}，park 收敛 {ok:true,output 透传}', allowOk === 6, detail.filter((d) => d.includes('allow')).join(' | ').slice(0, 400));
  check('adjudicate/deny', '六能力逐个拒绝：裁决 {ok:false} → park 收敛 {ok:false,status:error,isError:true}（fail-closed）', denyOk === 6, detail.filter((d) => d.includes('deny')).join(' | ').slice(0, 400));
}

// ---------------------------------------------------------------------------
// 7) 负向：unknown 404 / 已裁决 409 / orphan thread
// ---------------------------------------------------------------------------
console.log('== 7) negative: unknown/conflict/orphan ==');
{
  const unknownRes = await adjudicate(router, 'host_call_nonexistent', { ok: true });
  check('negative/notfound', 'unknown callId → not_found(404)（审批门同款）', unknownRes?.code === 'not_found' && unknownRes?.status === 404, JSON.stringify({ code: unknownRes?.code, status: unknownRes?.status }));

  const parked = askHostCapability(mounted.gate, { getThread: (id) => (id === THREAD_ID ? fakeThread : undefined) }, { threadId: THREAD_ID, capabilityId: 'host.tray' });
  await sleep(20);
  const callId = emitted[emitted.length - 1]?.fields?.callId;
  await adjudicate(router, callId, { ok: true, output: {} });
  await parked;
  const again = await adjudicate(router, callId, { ok: true });
  check('negative/conflict', '已裁决 callId 再裁决 → conflict(409)（parking 范式，I-3 不动）', again?.code === 'conflict' && again?.status === 409, JSON.stringify({ code: again?.code, status: again?.status }));

  let orphanErr = null;
  try {
    await askHostCapability(mounted.gate, { getThread: () => undefined }, { threadId: 'thr_orphan', capabilityId: 'host.tray' });
  } catch (err) {
    orphanErr = err;
  }
  check('negative/orphan-thread', 'orphan thread 触发 → not_found（fail closed，归属校验照审批门）', orphanErr?.code === 'not_found', String(orphanErr?.message ?? orphanErr).slice(0, 160));
}

// ---------------------------------------------------------------------------
// 8) TTL：Config.hostCalls.timeoutMs 真实改变 park TTL（§1.3）
// ---------------------------------------------------------------------------
console.log('== 8) TTL via module Config ==');
{
  const assembled = await assembleHost({ moduleConfigs: { hostCalls: { timeoutMs: 200 } } });
  const ttlFailed = assembled.mounted.report?.failed ?? [];
  const t0 = Date.now();
  // 门 TTL 定时器是 unref 的（审批门同款：不阻止进程退出）——本段进程内再无
  // 其他事件循环任务，需一个 keepAlive 引用撑住循环，否则 Node 判空转直接退出。
  const keepAlive = setInterval(() => {}, 50);
  const outcome = ttlFailed.length === 0
    ? await askHostCapability(assembled.mounted.gate, { getThread: (id) => (id === THREAD_ID ? fakeThread : undefined) }, { threadId: THREAD_ID, capabilityId: 'host.print-pdf' })
    : null;
  clearInterval(keepAlive);
  const elapsed = Date.now() - t0;
  check('ttl/config', 'Config hostCalls.timeoutMs=200 → 触发不裁决 ~200ms expired 收敛 {ok:false,isError:true,status:expired}（可变量走 Config，§1.3）',
    ttlFailed.length === 0 && outcome && outcome.ok === false && outcome.status === 'expired' && outcome.isError === true && elapsed >= 150 && elapsed < 5000,
    `outcome=${JSON.stringify(outcome)} elapsed=${elapsed}ms failed=${JSON.stringify(ttlFailed)}`);
}

// ---------------------------------------------------------------------------
// 9) 声明面：壳角色声明能力表（合法 / 非法 / 幂等）
// ---------------------------------------------------------------------------
console.log('== 9) declaration face ==');
{
  const resolved = router.resolve('POST', '/v1/juscite.host.capabilities/capabilities');
  check('declare/route', '声明面路由 resolve 命中', Boolean(resolved) && resolved !== 'method_mismatch');
  const handler = resolved.handler;
  const legal = {
    capabilities: [
      { id: 'host.tray', title: 'System tray', executor: 'host', scope: 'ui', policy: 'auto', state: { status: 'available', enabled: true } },
      { id: 'host.file-dialog', title: 'File dialogs', executor: 'host', scope: 'ui', primitive: 'dialog.showOpenDialog/showSaveDialog', policy: 'auto', state: { status: 'available', enabled: true } },
    ],
  };
  const ack = await handler({}, { params: {}, query: new URLSearchParams() }, legal, undefined);
  check('declare/ok', '合法声明 → {acknowledged:true, count, declaredIds}', ack?.acknowledged === true && ack.count === 2 && JSON.stringify(ack.declaredIds) === JSON.stringify(['host.tray', 'host.file-dialog']), JSON.stringify(ack));
  check('declare/visible', '声明簿记可见（最后声明为准）', JSON.stringify(mounted.declarations().map((d) => d.id)) === JSON.stringify(['host.tray', 'host.file-dialog']), JSON.stringify(mounted.declarations().map((d) => d.id)));

  const bad = {
    capabilities: [
      { id: 'host.tray', title: 'x', executor: 'runtime', scope: 'ui', policy: 'auto', state: { status: 'available', enabled: true } },
      { id: 'host.updater', title: 'x', executor: 'host', scope: 'somewhere', policy: 'auto', state: { status: 'available', enabled: true } },
      { id: 'host.keychain', title: 'x', executor: 'host', scope: 'turn', policy: 'sometimes', state: { status: 'available', enabled: true } },
      { id: 'host.print-pdf', title: 'x', executor: 'host', scope: 'turn', policy: 'on-request', state: { status: 'floating' } },
    ],
  };
  let badErr = null;
  try {
    await handler({}, { params: {}, query: new URLSearchParams() }, bad, undefined);
  } catch (err) {
    badErr = err;
  }
  const badIssues = Array.isArray(badErr?.details) ? badErr.details.map((i) => i.message).join(' / ') : String(badErr);
  check('declare/bad', '非法声明（executor≠host / scope 越枚举 / policy 越枚举 / state 缺 enabled）→ validation_error 具名 issues，不部分收下',
    badErr?.code === 'validation_error' && badErr?.status === 400 && mounted.declarations().length === 2
    && badIssues.includes('executor') && badIssues.includes('scope') && badIssues.includes('policy') && badIssues.includes('enabled'),
    `${JSON.stringify({ code: badErr?.code, status: badErr?.status })} ${badIssues}`.slice(0, 300));

  const second = { capabilities: [{ id: 'host.notification', title: 'Notifications', executor: 'host', scope: 'turn', policy: 'auto', state: { status: 'available', enabled: true } }] };
  const ack2 = await handler({}, { params: {}, query: new URLSearchParams() }, second, undefined);
  check('declare/idempotent', '再次声明幂等（整表替换，壳重启重声明语义）', ack2?.count === 1 && mounted.declarations().length === 1 && mounted.declarations()[0]?.id === 'host.notification', JSON.stringify(mounted.declarations()));
}

// ---------------------------------------------------------------------------
// 10) spawn：stub runtime HTTP 全链（真实 http-server 装配态）
// ---------------------------------------------------------------------------
console.log('== 10) stub spawn: HTTP full chain ==');
{
  const rt = spawnRt({ port: 18995 });
  try {
    const ready = await waitReady(rt, 15000);
    if (check('spawn/ready', 'stub runtime 起服就绪（JUSCITE_READY）', Boolean(ready), rt.stderr.slice(-200))) {
      const notFound = await req(rt, '/v1/juscite.host.capabilities/calls/host_call_none', { method: 'POST', body: { ok: true } });
      check('spawn/adjudicate-404', 'HTTP 裁决面 unknown callId → 404 not_found（真实装配态）', notFound.status === 404 && notFound.json?.code === 'not_found', `${notFound.status} ${JSON.stringify(notFound.json)}`);
      const decl = await req(rt, '/v1/juscite.host.capabilities/capabilities', {
        method: 'POST',
        body: { capabilities: [{ id: 'host.tray', title: 'System tray', executor: 'host', scope: 'ui', policy: 'auto', state: { status: 'available', enabled: true } }] },
      });
      check('spawn/declare-200', 'HTTP 声明面合法 → 200 {acknowledged:true,count:1}', decl.status === 200 && decl.json?.acknowledged === true && decl.json?.count === 1, `${decl.status} ${JSON.stringify(decl.json)}`);
      const declBad = await req(rt, '/v1/juscite.host.capabilities/capabilities', {
        method: 'POST',
        body: { capabilities: [{ id: 'x', title: 'x', executor: 'runtime', scope: 'ui', policy: 'auto', state: { status: 'available', enabled: true } }] },
      });
      check('spawn/declare-bad-400', 'HTTP 声明面 executor≠host → 400 validation_error', declBad.status === 400 && declBad.json?.code === 'validation_error', `${declBad.status} ${JSON.stringify(declBad.json)}`);
      const info = await req(rt, '/v1/runtime/info');
      const capKeys = Object.keys(info.json?.capabilities ?? {});
      const gotSorted = JSON.stringify([...capKeys].sort());
      const wantSorted = JSON.stringify(['web', 'chat', 'tools', 'mcp', 'skills', 'attachments', 'memory', 'knowledge', 'delegation', 'auth', 'review'].sort());
      check('spawn/info-untouched', '既有 capabilities 11 键面不被 C2 触碰（键只增不改的演进规则留给 B1/B2 接线）',
        gotSorted === wantSorted, `got=${gotSorted} want=${wantSorted}`);
    }
  } finally {
    cleanupRt(rt);
  }
}

// 清理临时构建目录
try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
console.log(`[cleanup] build dir removed: ${!existsSync(BUILD)}`);

process.exit(finish('probe-c2-capabilities'));
