#!/usr/bin/env node
/**
 * probe-52-approval-finalize-converge — PIT #52（RV-05）票面验收：审批通知/
 * 持久化异常不再使 parking Promise 失敛。
 *
 * 票面判定（静态锚，L2B-007）：
 *   finalize 在 bus.emit 之前已清 timer、写终态；EventBus.emit 的订阅者同步
 *   异常会从 emit 原样传播（events.ts 扇出无隔离）→ record.resolve 永不可达；
   *   而 decide()/expireTurn() 只收 pending，门内没有任何恢复该等待的路径——
 *   停泊的 askToolApproval 挂死整个回合。
 * 处置要求（票面建议处置）：隔离通知异常；必需持久化失败时具名 fail-closed
 *   收敛；不得无条件 finally allow。
 *
 * 修法（runtime/src/server/approval-gate.ts finalize）：终态后的副作用分两段
 *   各自隔离（approval_resolved 帧持久化+扇出一段；deny·expired 的 ledger item
 *   落库+item_created 扇出一段）——通知扇出故障不得连带压制必需持久化；每段
 *   故障具名 console.error，record.resolve(outcome) 无条件可达（裁决结果原样
 *   收敛，不改人类裁决）。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 ApprovalGate + EventBus 进程内
 * 直驱（真 EventBus 走合成 Store 的 appendEvent/maxSeqOf；合成材料零外网）。
 *
 * 运行：node probes/probe-52-approval-finalize-converge.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const { check, finish } = (() => {
  const results = [];
  const check = (id, desc, ok, detail) => {
    results.push({ id, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
    return ok;
  };
  const finish = (label) => {
    const failed = results.filter((r) => !r.ok);
    console.log(failed.length === 0 ? `\n${label}: ALL PASS (${results.length} checks)` : `\n${label}: ${failed.length} FAILED of ${results.length}`);
    return failed.length === 0 ? 0 : 1;
  };
  return { check, finish };
})();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RUNTIME = join(REPO_ROOT, 'runtime');
const RT_TSC = join(RUNTIME, 'node_modules', 'typescript', 'bin', 'tsc');
const RT_BUILD = join(RUNTIME, `.probe-dist-52-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

let uncaughtCount = 0;
let unhandledRejectionCount = 0;
process.on('uncaughtException', (err) => { uncaughtCount += 1; console.log(`  [trap] uncaughtException: ${err?.message ?? err}`); });
process.on('unhandledRejection', (err) => { unhandledRejectionCount += 1; console.log(`  [trap] unhandledRejection: ${String(err)}`); });

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时 tsc 构建
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD runtime source ==');
if (!existsSync(RT_TSC)) { console.error('FAIL: runtime typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [RT_TSC, '-p', join(RUNTIME, 'tsconfig.json'), '--outDir', RT_BUILD], {
  cwd: RUNTIME, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-52-approval-finalize-converge'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const { ApprovalGate } = await import(pathToFileURL(join(RT_BUILD, 'server', 'approval-gate.js')).href);
const { EventBus } = await import(pathToFileURL(join(RT_BUILD, 'server', 'events.js')).href);
check('boot/import', '真编译产物 server/approval-gate.js + server/events.js 导入成功', typeof ApprovalGate === 'function' && typeof EventBus === 'function');

// ---------------------------------------------------------------------------
// 2) 合成 Store：appendEvent（EventBus.persist 面）/ maxSeqOf / createItem
//    三个合成故障开关（failAppend/failItem）按用例翻转
// ---------------------------------------------------------------------------
const events = [];
const items = [];
const store = {
  appendEvent(ev) { if (store.failAppend) throw new Error('SQLITE_FULL: synthetic append failure'); events.push(ev); },
  maxSeqOf(threadId) { return events.filter((e) => e.thread_id === threadId).length; },
  createItem(item) { if (store.failItem) throw new Error('SQLITE_BUSY: synthetic item failure'); items.push(item); return item; },
  failAppend: false,
  failItem: false,
};
const bus = new EventBus(store);
const gate = new ApprovalGate(store, bus, { timeoutMs: 30_000 });

const entryOf = (id, threadId, turnId) => ({
  id, threadId, turnId, toolName: 'bash', summary: `Run bash(${id})`,
  sessionId: 'sess-1', permissionId: id, status: 'pending', createdAt: new Date().toISOString(),
});

// ---------------------------------------------------------------------------
// 3) 锚①：订阅者对 approval_resolved 同步抛错 → decide('allow') 不上抛、
//    停泊 Promise 收敛 'allow'（原缺陷：decide 抛错 + Promise 永不落定）
// ---------------------------------------------------------------------------
console.log('== 3) subscriber throws on approval_resolved: decide + parked convergence ==');
{
  const sub = () => { throw new Error('synthetic subscriber bug'); };
  const dispose = bus.subscribe('thr-a', sub);
  const parked = gate.request(entryOf('appr_a1', 'thr-a', 'turn-a'));
  const parkedP = parked.then(
    (v) => ({ settled: true, v }),
    (e) => ({ settled: true, e })
  );
  let decideOk = false;
  try { decideOk = gate.decide('appr_a1', 'allow') === true; } catch (e) { decideOk = false; }
  check('anchor/allow-decide-nothrow', '订阅者抛错时 decide() 不向调用方上抛且返回 true', decideOk === true);
  const res = await parkedP;
  check('anchor/allow-parked-converges', '停泊 Promise 收敛为 allow（原缺陷=永不落定）', res.settled && res.v === 'allow', JSON.stringify(res));
  check('anchor/allow-409-face', '终态后重裁决仍走 409 面（decide 返回 false）', gate.decide('appr_a1', 'deny') === false);
  dispose();
}

// ---------------------------------------------------------------------------
// 4) 锚②：同款抛错下 deny 决策 → 停泊收敛 'deny'（不许无条件 finally-allow），
//    ledger approval item 照常落库（item_created 扇出异常同样被隔离）
// ---------------------------------------------------------------------------
console.log('== 4) subscriber throws on deny path: outcome stays deny, item persists ==');
{
  const dispose = bus.subscribe('thr-b', () => { throw new Error('synthetic subscriber bug'); });
  const parked = gate.request(entryOf('appr_b1', 'thr-b', 'turn-b'));
  const decideOk = (() => { try { return gate.decide('appr_b1', 'deny') === true; } catch { return false; } })();
  const v = await parked.then((x) => x, () => 'REJECTED');
  check('anchor/deny-parked-deny', '订阅者抛错时停泊仍收敛 deny（不是 allow）', v === 'deny', String(v));
  const item = items.find((i) => i.id === 'item_appr_b1');
  check('anchor/deny-item-persisted', 'approval ledger item 照常落库（kind=approval/status=denied）', !!item && item.kind === 'approval' && item.status === 'denied');
  dispose();
}

// ---------------------------------------------------------------------------
// 5) 锚③（必需持久化失败具名收敛）：createItem 抛 SQLITE 合成错 → deny 决策
//    仍收敛，console.error 具名（含 [approval-gate] 标签与原错误文本）
// ---------------------------------------------------------------------------
console.log('== 5) persistence failure: named convergence, parked still settles ==');
{
  const errLogs = [];
  const origError = console.error;
  console.error = (...a) => { errLogs.push(a.map(String).join(' ')); };
  try {
    store.failItem = true;
    const dispose = bus.subscribe('thr-c', () => {});
    const parked = gate.request(entryOf('appr_c1', 'thr-c', 'turn-c'));
    const decideOk = (() => { try { return gate.decide('appr_c1', 'deny') === true; } catch { return false; } })();
    const v = await parked.then((x) => x, () => 'REJECTED');
    check('anchor/persist-fail-deny-converges', '持久化失败（createItem 抛错）时停泊仍收敛 deny', decideOk && v === 'deny', String(v));
    console.error = origError;
    const named = errLogs.find((l) => l.includes('[approval-gate]') && l.includes('appr_c1') && l.includes('SQLITE_BUSY'));
    check('anchor/persist-fail-named', '失败具名：console.error 带 [approval-gate] 标签+审批 id+原错误', !!named, (errLogs[0] ?? '').slice(0, 160));
    dispose();
  } finally {
    console.error = origError;
    store.failItem = false;
  }
}

// ---------------------------------------------------------------------------
// 6) 锚④：approval_resolved 帧持久化失败（appendEvent 抛错）→ allow 决策仍
//    收敛且具名（帧缺失是已声明的降级面，不回改人类裁决）
// ---------------------------------------------------------------------------
console.log('== 6) event-frame persist failure: allow converges, named ==');
{
  const errLogs = [];
  const origError = console.error;
  console.error = (...a) => { errLogs.push(a.map(String).join(' ')); };
  try {
    store.failAppend = true;
    const dispose = bus.subscribe('thr-d', () => {});
    const parked = gate.request(entryOf('appr_d1', 'thr-d', 'turn-d'));
    let decideOk = false;
    try { decideOk = gate.decide('appr_d1', 'allow') === true; } catch { decideOk = false; }
    const v = await parked.then((x) => x, () => 'REJECTED');
    check('anchor/frame-fail-allow-converges', '帧持久化失败时 allow 决策仍收敛（裁决原样，不 finally-allow 也拒不过改）', decideOk && v === 'allow', String(v));
    console.error = origError;
    const named = errLogs.find((l) => l.includes('[approval-gate]') && l.includes('SQLITE_FULL'));
    check('anchor/frame-fail-named', '帧失败同样具名（[approval-gate] + 原错误文本）', !!named, (errLogs[0] ?? '').slice(0, 160));
    dispose();
  } finally {
    console.error = origError;
    store.failAppend = false;
  }
}

// ---------------------------------------------------------------------------
// 7) 锚⑤：expireTurn 与订阅者抛错叠加 → 同回合两个停泊全部收敛 'expired'
//    （原缺陷：第一个 finalize 抛错即打断循环并上抛，第二个永不停）
// ---------------------------------------------------------------------------
console.log('== 7) expireTurn with throwing subscriber converges every pending ==');
{
  const dispose = bus.subscribe('thr-e', () => { throw new Error('synthetic subscriber bug'); });
  const p1 = gate.request(entryOf('appr_e1', 'thr-e', 'turn-e'));
  const p2 = gate.request(entryOf('appr_e2', 'thr-e', 'turn-e'));
  let expireOk = false;
  try { gate.expireTurn('turn-e'); expireOk = true; } catch { expireOk = false; }
  const [v1, v2] = await Promise.all([
    p1.then((x) => x, () => 'REJECTED'),
    p2.then((x) => x, () => 'REJECTED'),
  ]);
  check('anchor/expire-turn-nothrow', 'expireTurn 不因订阅者抛错而上抛', expireOk);
  check('anchor/expire-turn-all-converge', '同回合两个停泊全部收敛 expired', v1 === 'expired' && v2 === 'expired', `${v1}/${v2}`);
  dispose();
}

// ---------------------------------------------------------------------------
// 8) 回归：健康订阅者 + 正常裁决链 + TTL 到期面原语义
// ---------------------------------------------------------------------------
console.log('== 8) regression: healthy path + TTL expiry unchanged ==');
{
  const seen = [];
  const dispose = bus.subscribe('thr-f', (ev) => seen.push(ev.kind));
  const parked = gate.request(entryOf('appr_f1', 'thr-f', 'turn-f'));
  check('regress/decide-allow', '健康路径 decide(allow) 返回 true', gate.decide('appr_f1', 'allow') === true);
  check('regress/parked-allow', '停泊收敛 allow', (await parked) === 'allow');
  check('regress/event-kind', 'approval_resolved 帧照发（订阅者收到）', seen.includes('approval_resolved'), seen.join(','));
  check('regress/no-item-on-allow', 'allow 不落 ledger item（原语义）', !items.some((i) => i.id === 'item_appr_f1'));

  const ttlGate = new ApprovalGate(store, bus, { timeoutMs: 30 });
  const t0 = Date.now();
  // gate 的 timer unref'd（不保活事件循环）——探针侧自持保活直到落定
  const keepAlive = setInterval(() => {}, 50);
  let expired;
  try {
    expired = await ttlGate.request(entryOf('appr_f2', 'thr-f', 'turn-f'));
  } finally {
    clearInterval(keepAlive);
  }
  check('regress/ttl-expired', 'TTL 到期停泊收敛 expired（fail-closed 原语义）', expired === 'expired', `${Date.now() - t0}ms`);
  dispose();
}

// ---------------------------------------------------------------------------
// 9) W 钉：实现面具名（try/catch 在位 + resolve(outcome) 在 catch 之后无条件可达）
// ---------------------------------------------------------------------------
console.log('== 9) source pins ==');
{
  const src = read(join(REPO_ROOT, 'runtime', 'src', 'server', 'approval-gate.ts'));
  check('pin/try-catch-before-resolve', 'finalize：catch 块先于 record.resolve(outcome)（resolve 无条件可达）',
    /catch \(error\) \{[\s\S]*?\n    \}\n    record\.resolve\(outcome\);/.test(src));
  check('pin/pit-comment', 'finalize 内 PIT #52 具名注记在位', src.includes('PIT #52 (RV-05)'));
  check('pin/no-finally-allow', '不存在无条件 finally-allow 形状（resolve 只以 outcome 实参出现）',
    (src.match(/record\.resolve\(/g) ?? []).length === 1 && src.includes('record.resolve(outcome)'));
}

check('trap/uncaught-zero', '全程零 uncaughtException', uncaughtCount === 0, String(uncaughtCount));
check('trap/unhandled-zero', '全程零 unhandledRejection', unhandledRejectionCount === 0, String(unhandledRejectionCount));

process.exit(finish('probe-52-approval-finalize-converge'));
