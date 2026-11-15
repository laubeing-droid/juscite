#!/usr/bin/env node
/**
 * probe-stress-faultinjection - 异常注入压测（跑绿 + 指标）。
 *   A. sidecar kill -9 中途（假内核承接，零额度）：runtime 存活 200、
 *      新线程 turn 触发 sidecar 重生（新 pid/端口）。
 *   B. SSE 中断：5 订阅者 mid-replay 同时消失 → 重连重放完整含终态、服务存活。
 *   C. 坏库重启（kill -9 runtime mid-turn → 同 dataDir 重启）：boot 清扫收敛遗留
 *      running turn、seq 水位续 max 之上、线程可用。
 * （sidecar 中途死亡的 live/handler 滞留与端点陈旧缺陷本体 = BH-08/BH-09 bug 探针；
 *   本探针断言的是【服务韧性面】：不死、能重生、恢复后可用。）
 */
import { existsSync, readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { spawnRt, waitReady, req, sleep, cleanupRt, openSse, parseFrames, seedFakeKernel, makeChecks } from './rig.mjs';

const execFileP = promisify(execFile);
const killPid = (pid) => execFileP('taskkill.exe', ['/PID', String(pid), '/F']).catch(() => {});
const { check, finish } = makeChecks();
const metrics = {};

// ---------- A. sidecar kill -9 mid-turn (fake kernel, zero quota) ----------
{
  const PORT = 18942;
  const rt = spawnRt({
    port: PORT,
    extraEnv: {
      JUSCITE_DELEGATE: '', JUSCITE_API_KEY: 'mk-fi',
      DEEPSEEK_API_KEY: '', OPENCODE_PROVIDER_API_KEY: '',
      JUSCITE_OPENCODE_BIN: process.execPath,
      JUSCITE_TURN_HARD_CAP_MS: '15000',
      JUSCITE_FAKE_KERNEL_MODE: 'healthy',
    },
  });
  const kernelPids = [];
  try {
    const { dumpPath } = seedFakeKernel(rt.dataDir);
    const ready = await waitReady(rt);
    check('A0', 'runtime(opencode 模式+假内核) 就绪', Boolean(ready), ready ?? '');
    const th1 = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'kill-midturn' } });
    const t1 = await req(rt, `/v1/threads/${th1.json.id}/turns`, { method: 'POST', body: { prompt: 'occupy' } });
    let dump = null;
    const tA = Date.now();
    while (Date.now() - tA < 20000) {
      if (existsSync(dumpPath)) { try { dump = JSON.parse(readFileSync(dumpPath, 'utf8')); } catch { /* racing */ } }
      if (dump?.pid) break;
      await sleep(200);
    }
    if (dump?.pid) kernelPids.push(dump.pid);
    const t0 = Date.now();
    for (const p of kernelPids) await killPid(p);
    await sleep(2000);
    const health = await req(rt, '/health', { token: false });
    metrics.a_killToHealthCheckMs = Date.now() - t0;
    check('A1', 'sidecar kill -9 后 runtime 存活（/health 200，进程不随内核死）', health.status === 200, `health=${health.status}`);

    // new turn on a NEW thread must bring a fresh sidecar up
    const th2 = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'after-kill' } });
    const t2Start = Date.now();
    const t2 = await req(rt, `/v1/threads/${th2.json.id}/turns`, { method: 'POST', body: { prompt: 'revive' } });
    let dump2 = null;
    const tB = Date.now();
    while (Date.now() - tB < 25000) {
      try { dump2 = JSON.parse(readFileSync(dumpPath, 'utf8')); } catch { dump2 = null; }
      if (dump2?.pid && !kernelPids.includes(dump2.pid)) break;
      await sleep(200);
    }
    metrics.a_reviveMs = Date.now() - t2Start;
    const revived = Boolean(dump2?.pid && !kernelPids.includes(dump2.pid));
    if (dump2?.pid) kernelPids.push(dump2.pid);
    check('A2', '新线程 turn 触发 sidecar 重生（新 pid）', revived && t2.status === 200, `t2=${t2.status} revived=${revived} in ${metrics.a_reviveMs}ms`);
    // free the hung turn1
    await req(rt, `/v1/threads/${th1.json.id}/turns/${t1.json.turnId}/interrupt`, { method: 'POST', body: {} }).catch(() => {});
  } catch (err) {
    check('A-case', 'A 段执行完整', false, String(err).slice(0, 200));
  } finally {
    cleanupRt(rt);
    for (const p of kernelPids) await killPid(p);
    await sleep(300);
  }
}

// ---------- B. SSE interruption storm + reconnect ----------
{
  const PORT = 18943;
  const rt = spawnRt({ port: PORT });
  try {
    const ready = await waitReady(rt);
    if (!ready) throw new Error('not ready');
    const th = (await req(rt, '/v1/threads', { method: 'POST', body: { title: 'sse-die' } })).json.id;
    await req(rt, `/v1/threads/${th}/turns`, { method: 'POST', body: { prompt: 'backlog' } });
    await sleep(700);
    const subs = [];
    for (let i = 0; i < 5; i++) subs.push(await openSse(rt, th));
    await sleep(120); // mid-replay
    const t0 = Date.now();
    for (const s of subs) s.abort(); // all die at once
    await sleep(400);
    metrics.b_abortStormMs = Date.now() - t0;
    const health = await req(rt, '/health', { token: false });
    check('B1', '5 订阅者 mid-replay 同时消失：服务存活', health.status === 200, `health=${health.status}`);

    // reconnect: replay must be complete and terminal included
    const live = await req(rt, `/v1/threads/${th}/turns`, { method: 'POST', body: { prompt: 'after-storm' } });
    await sleep(800);
    const re = await openSse(rt, th);
    await sleep(600);
    const frames = parseFrames(re);
    re.abort();
    const seqs = frames.filter((f) => f.kind !== 'heartbeat').map((f) => f.seq);
    const mono = seqs.every((v, i) => i === 0 || v > seqs[i - 1]);
    const hasTerminal = frames.some((f) => ['turn_completed', 'turn_failed'].includes(f.kind));
    check('B2', '重连重放完整：seq 严格递增 + 含终态', live.status === 200 && mono && hasTerminal,
      `frames=${frames.length} seqs=${seqs.length}..${seqs.at(-1)} terminal=${hasTerminal}`);
    metrics.b_replayFrames = frames.length;
  } catch (err) {
    check('B-case', 'B 段执行完整', false, String(err).slice(0, 200));
  } finally {
    cleanupRt(rt);
  }
}

// ---------- C. kill -9 the RUNTIME mid-turn, restart on the same dataDir ----------
{
  const PORT = 18944;
  const rt = spawnRt({ port: PORT });
  try {
    const ready = await waitReady(rt);
    if (!ready) throw new Error('not ready');
    const dataDir = rt.dataDir;
    const th = (await req(rt, '/v1/threads', { method: 'POST', body: { title: 'restart' } })).json.id;
    const t1 = await req(rt, `/v1/threads/${th}/turns`, { method: 'POST', body: { prompt: 'before-crash' } });
    await sleep(80); // mid-stub-stream
    rt.child.kill('SIGKILL');
    await sleep(600);
    // note: dataDir cleanup belongs to rt; keep it for the restart
    const rt2 = spawnRt({ port: PORT, dataDir });
    const ready2 = await waitReady(rt2);
    check('C1', 'kill -9 后同 dataDir 重启就绪（清扫完成）', Boolean(ready2), `ready=${ready2}`);
    const row = await req(rt2, `/v1/threads/${th}/turns/${t1.json.turnId}`);
    const sweep = rt2.stderr.includes('recovered 1 interrupted turn');
    check('C2', '遗留 running turn 被启动清扫收敛 aborted', row.json.status === 'aborted' && sweep, `status=${row.json.status} sweepLine=${sweep}`);

    const replay = await openSse(rt2, th);
    await sleep(500);
    const before = parseFrames(replay).filter((f) => f.kind !== 'heartbeat').map((f) => f.seq);
    const t2 = await req(rt2, `/v1/threads/${th}/turns`, { method: 'POST', body: { prompt: 'after-crash' } });
    await sleep(900);
    const frames = parseFrames(replay);
    replay.abort();
    const seqs = frames.filter((f) => f.kind !== 'heartbeat').map((f) => f.seq);
    const liveSeqs = seqs.slice(before.length);
    const watermarkOk = liveSeqs.length === 0 || liveSeqs[0] > before[before.length - 1];
    check('C3', '坏库重启后：新 turn 200 + seq 续水位之上（无 PK 冲突/无重数）',
      t2.status === 200 && watermarkOk, `t2=${t2.status} replayMax=${before.at(-1)} liveMin=${liveSeqs[0]}`);
    const row2 = await req(rt2, `/v1/threads/${th}/turns/${t2.json.turnId}`);
    check('C4', '重启后新 turn 正常收敛（线程可用）', row2.json.status === 'completed', `status=${row2.json.status}`);
    metrics.c_replayBefore = before.length;
    // keep dataDir cleanup: rt2 owns it now
    rt2.dataDir = dataDir;
    cleanupRt(rt2);
    rt.dataDir = null; // already cleaned via rt2
  } catch (err) {
    check('C-case', 'C 段执行完整', false, String(err).slice(0, 200));
  } finally {
    cleanupRt(rt);
  }
}

console.log(`METRICS ${JSON.stringify(metrics)}`);
const code = finish('probe-stress-faultinjection');
process.exit(code === 0 ? 0 : 1);
