/**
 * L-04b resource-leak audit: sidecar orphan on runtime kill (bug-hunt 2026-11-15).
 * Spawns the runtime in opencode mode with a bogus provider key (sidecar comes
 * up, no LLM quota is ever consumed: the kernel's provider call 401s / never
 * completes before we act). Kills the runtime with hard taskkill (kill -9
 * analog) and counts residual opencode.exe processes.
 *
 * Usage: node probes/repromats/layers/probe-sidecar-orphan.mjs
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as lib from './lib-spawn.mjs';
const { spawnRuntime, waitReady, req, sleep, report, REPO_ROOT } = lib;
const execFileP = promisify(execFile);

const PORT = 18833;
const out = {};
let rt;
let mySpawnedPids = []; // ONLY pids this probe created - never touch other reviewers' sidecars

async function opencodePids() {
  try {
    const { stdout } = await execFileP('tasklist.exe', ['/FI', 'IMAGENAME eq opencode.exe', '/FO', 'CSV', '/NH']);
    return stdout
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.toLowerCase().startsWith('"opencode.exe"'))
      .map((l) => Number(l.split('","')[1]));
  } catch {
    return [];
  }
}

async function hardKill(pid) {
  // NO /T: the shell watchdog kills only the runtime process itself; a tree
  // kill would drag the sidecar down with it and mask the orphan we probe for.
  await execFileP('taskkill.exe', ['/PID', String(pid), '/F']).catch(() => {});
}

try {
  const before = await opencodePids();
  out.opencodeBefore = before;

  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-orphan-'));
  rt = spawnRuntime({
    port: PORT,
    dataDir,
    extraEnv: {
      // opencode mode with a bogus key: sidecar spawns; the kernel's provider
      // auth fails -> zero real quota. JUSCITE_DELEGATE explicitly emptied.
      JUSCITE_DELEGATE: '',
      JUSCITE_API_KEY: 'bogus-key-for-orphan-probe-only',
    },
  });
  await waitReady(rt);
  out.readyLine = rt.readyLine;
  out.delegateMode = rt.stderr.includes('delegate=opencode') ? 'opencode' : rt.stderr.includes('delegate=stub') ? 'stub' : 'unknown';

  const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'orphan' } });
  const turn = await req(rt, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'spawn the sidecar' } });
  out.turnStart = turn.status;

  // wait until the sidecar process appears (spawn happens on first turn)
  const t0 = Date.now();
  let after = [];
  while (Date.now() - t0 < 30000) {
    after = await opencodePids();
    if (after.length > before.length) break;
    await sleep(500);
  }
  out.opencodeWhileRuntimeAlive = after;
  const spawned = after.filter((p) => !before.includes(p));
  mySpawnedPids = spawned;
  out.sidecarSpawned = spawned.length > 0;

  // kill -9 the runtime
  const runtimePid = rt.child.pid;
  await hardKill(runtimePid);
  rt.dead = true;
  await sleep(2500);
  const residue = await opencodePids();
  out.opencodeAfterRuntimeKill = residue;
  out.orphans = residue.filter((p) => spawned.includes(p));
  out.orphanConfirmed = out.orphans.length > 0;

  // cleanup the orphan(s) we created
  for (const pid of out.orphans) await hardKill(pid);
  await sleep(1000);
  out.afterCleanup = await opencodePids();
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* wal lock */ }

  report('L-04b sidecar orphan results', out);
  console.log('\nDONE L-04b');
  process.exit(0);
} catch (err) {
  console.error('PROBE ERROR:', err);
  if (rt && !rt.dead) await hardKill(rt.child.pid).catch(() => {});
  // kill ONLY the sidecars this probe spawned (other reviewers' processes are off-limits)
  for (const pid of mySpawnedPids) await hardKill(pid).catch(() => {});
  process.exit(1);
}
