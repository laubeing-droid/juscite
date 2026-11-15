/**
 * L-05 dual-process audit: two runtimes sharing one dataDir (bug-hunt 2026-11-15).
 * Shell port-fallback can produce this (old runtime alive on 8899, new spawn
 * binds 8899+1 with the SAME userData dataDir). Each process caches its seq
 * watermark independently -> events PK(thread_id, seq) collisions.
 *
 * Usage: node probes/repromats/layers/probe-dual-process.mjs
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as lib from './lib-spawn.mjs';
const { spawnRuntime, waitReady, req, sleep, cleanup, report } = lib;

const out = {};
let rtA, rtB;

try {
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-dual-'));
  rtA = spawnRuntime({ port: 18840, dataDir });
  await waitReady(rtA);
  rtB = spawnRuntime({ port: 18841, dataDir });
  const readyB = await waitReady(rtB);
  out.bothBooted = Boolean(rtA.readyLine && readyB);

  // turn 1 via A
  const th = await req(rtA, '/v1/threads', { method: 'POST', body: { title: 'dual' } });
  const t1 = await req(rtA, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'via A' } });
  await sleep(600);
  const t1d = await req(rtA, `/v1/threads/${th.json.id}/turns/${t1.json.turnId}`);
  out.turn1ViaA = { start: t1.status, final: t1d.json.status };

  // turn 2 via B (B caches watermark fresh from the shared DB)
  const t2 = await req(rtB, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'via B' } });
  await sleep(600);
  const t2d = await req(rtB, `/v1/threads/${th.json.id}/turns/${t2.json.turnId}`);
  out.turn2ViaB = { start: t2.status, final: t2d.json.status };

  // turn 3 via A again: A's in-memory cache is now stale -> PK collision?
  const t3 = await req(rtA, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'via A again' } });
  await sleep(600);
  const t3d = t3.json?.turnId
    ? await req(rtA, `/v1/threads/${th.json.id}/turns/${t3.json.turnId}`).catch((e) => ({ status: 0, json: { error: String(e) } }))
    : null;
  out.turn3ViaA = {
    startStatus: t3.status,
    startBody: t3.json,
    rowStatus: t3d?.json?.status ?? 'unavailable',
    rowError: String(t3d?.json?.error ?? '').slice(0, 120),
  };

  // is the thread now locked on A? on B?
  const t4a = await req(rtA, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'A again 2' } });
  const t4b = await req(rtB, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'B again 2' } });
  out.aftermath = {
    aNextTurn: { status: t4a.status, code: t4a.json?.code },
    bNextTurn: { status: t4b.status, code: t4b.json?.code },
    aHealthy: (await req(rtA, '/health', { token: false })).status,
    bHealthy: (await req(rtB, '/health', { token: false })).status,
  };
  await sleep(400);

  cleanup(rtA);
  cleanup(rtB);
  await sleep(400);
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* wal lock */ }
  report('L-05 dual-process seq collision results', out);
  console.log('\nDONE L-05');
  process.exit(0);
} catch (err) {
  console.error('PROBE ERROR:', err);
  if (rtA) cleanup(rtA);
  if (rtB) cleanup(rtB);
  process.exit(1);
}
