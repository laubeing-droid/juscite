/**
 * L-04a resource-leak audit: SSE connect/disconnect churn (bug-hunt 2026-11-15).
 * 70 SSE connections opened+aborted against one runtime, plus 70 plain request
 * cycles; child process HandleCount sampled before/after via PowerShell.
 *
 * Usage: node probes/repromats/layers/probe-leak-sse.mjs
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as lib from './lib-spawn.mjs';
const { spawnRuntime, waitReady, req, sleep, cleanup, report, openSse } = lib;
const execFileP = promisify(execFile);

const PORT = 18832;
const out = {};
let rt;

async function handleCount(pid) {
  const { stdout } = await execFileP('powershell.exe', [
    '-NoProfile', '-Command', `(Get-Process -Id ${pid}).HandleCount`,
  ]);
  return Number(stdout.trim());
}

try {
  rt = spawnRuntime({ port: PORT });
  await waitReady(rt);
  const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'leak-churn' } });
  const threadId = th.json.id;
  // a backlog so every new SSE connection replays data
  await req(rt, `/v1/threads/${threadId}/turns`, { method: 'POST', body: { prompt: 'backlog' } });
  await sleep(600);

  const before = await handleCount(rt.child.pid);
  const t0 = Date.now();
  for (let i = 0; i < 70; i++) {
    const sse = await openSse(rt, threadId);
    if (i % 3 === 0) await sleep(15); // some die mid-replay, some immediately
    sse.abort();
  }
  for (let i = 0; i < 70; i++) {
    await req(rt, `/v1/threads/${threadId}`);
  }
  await sleep(2500); // let the runtime finish close/teardown bookkeeping
  const after = await handleCount(rt.child.pid);
  const again = await handleCount(rt.child.pid);
  out.churn = { cycles: '70 sse + 70 get', ms: Date.now() - t0, handleBefore: before, handleAfter: after, handleAfter2s: again, delta: after - before };
  out.serverStillHealthy = (await req(rt, '/health', { token: false })).status;
  // a fresh SSE connection still delivers replay after the churn
  const sse = await openSse(rt, threadId);
  await sleep(500);
  const frames = lib.parseFrames(sse);
  out.replayAfterChurn = { frames: frames.length, hasBacklogTurn: frames.some((f) => f.kind === 'turn_started') };
  sse.abort();

  report('L-04a SSE churn leak results', out);
  cleanup(rt);
  console.log('\nDONE L-04a');
  process.exit(0);
} catch (err) {
  console.error('PROBE ERROR:', err);
  if (rt) cleanup(rt);
  process.exit(1);
}
