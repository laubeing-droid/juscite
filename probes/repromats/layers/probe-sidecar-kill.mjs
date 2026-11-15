/**
 * L-04c exceptional path: kill the REAL sidecar mid-turn (bug-hunt 2026-11-15).
 * Bogus provider key (no quota): the kernel sits on a failing provider call
 * while we hard-kill opencode.exe. Asserts: runtime survives, turn not
 * insta-failed (silence watchdog is 150s; its convergence machinery is the
 * same trip()->finishTurn path proven by L-02 b_hardcap + L-03 D-03), the pump
 * reconnect loop does not crash the process, and a NEW turn spawns a fresh
 * sidecar (ensureReady from execute).
 *
 * Usage: node probes/repromats/layers/probe-sidecar-kill.mjs
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as lib from './lib-spawn.mjs';
const { spawnRuntime, waitReady, req, sleep, report } = lib;
const execFileP = promisify(execFile);

const PORT = 18834;
const out = {};
let rt;
let mine = [];

async function opencodePids() {
  const { stdout } = await execFileP('tasklist.exe', ['/FI', 'IMAGENAME eq opencode.exe', '/FO', 'CSV', '/NH']).catch(() => ({ stdout: '' }));
  return stdout
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.toLowerCase().startsWith('"opencode.exe"'))
    .map((l) => Number(l.split('","')[1]));
}
const hardKill = (pid) => execFileP('taskkill.exe', ['/PID', String(pid), '/F']).catch(() => {});

try {
  const before = await opencodePids();
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-sidecar-kill-'));
  rt = spawnRuntime({
    port: PORT,
    dataDir,
    extraEnv: { JUSCITE_DELEGATE: '', JUSCITE_API_KEY: 'bogus-key-no-quota-sidecar-kill-probe' },
  });
  await waitReady(rt);

  const th1 = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'kill-midturn' } });
  const t1 = await req(rt, `/v1/threads/${th1.json.id}/turns`, { method: 'POST', body: { prompt: 'occupy the kernel' } });
  const t0 = Date.now();
  let pids = [];
  while (Date.now() - t0 < 30000) {
    pids = (await opencodePids()).filter((p) => !before.includes(p));
    if (pids.length > 0) break;
    await sleep(400);
  }
  mine = pids;
  out.sidecarUp = pids;

  // hard-kill the sidecar mid-turn
  for (const p of pids) await hardKill(p);
  await sleep(2000);
  out.runtimeHealthyAfterSidecarKill = (await req(rt, '/health', { token: false })).status;
  const t1d = await req(rt, `/v1/threads/${th1.json.id}/turns/${t1.json.turnId}`);
  out.turn1ShortlyAfterKill = t1d.json.status; // expect still running/failed-slowly, not a crash
  out.runtimeStderrTail = rt.stderr.split('\n').filter(Boolean).slice(-2).join(' | ').slice(0, 200);

  // a NEW turn must be able to bring a fresh sidecar up
  const th2 = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'after-kill' } });
  const t2 = await req(rt, `/v1/threads/${th2.json.id}/turns`, { method: 'POST', body: { prompt: 'revive' } });
  const t1rev = Date.now();
  let revived = [];
  while (Date.now() - t1rev < 30000) {
    revived = (await opencodePids()).filter((p) => !before.includes(p) && !mine.includes(p));
    if (revived.length > 0) break;
    await sleep(400);
  }
  mine = [...mine, ...revived];
  out.newTurnStart = t2.status;
  out.sidecarRevivedForNewTurn = revived;

  // cleanup: runtime first (single-process kill, matching the shell), then leftovers
  await hardKill(rt.child.pid);
  rt.dead = true;
  await sleep(2500);
  const residue = (await opencodePids()).filter((p) => mine.includes(p));
  out.sidecarResidueAfterRuntimeKill = residue;
  for (const p of residue) await hardKill(p);
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* wal lock */ }

  report('L-04c sidecar mid-turn kill results', out);
  console.log('\nDONE L-04c');
  process.exit(0);
} catch (err) {
  console.error('PROBE ERROR:', err);
  if (rt && !rt.dead) await hardKill(rt.child.pid).catch(() => {});
  for (const p of mine) await hardKill(p).catch(() => {});
  process.exit(1);
}
