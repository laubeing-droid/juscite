/**
 * L-01 entry-layer audit (bug-hunt 2026-11-15, 分层递归抽查员).
 * Targets: spawn contract extras (JUSCITE_HOST bind, port-conflict exit),
 * route-face three-way check (SPEC §2 table vs arch01 §1.4 vs live router),
 * and request-parsing edges (malformed JSON / oversized body / missing
 * fields / wrong content-type / bad percent-encoding) - one real shot each.
 *
 * Usage: node probes/repromats/layers/probe-entry-edge.mjs
 */
import net from 'node:net';
import * as lib from './lib-spawn.mjs';
const { spawnRuntime, waitReady, req, sleep, cleanup, report } = lib;

const PORT = 18810;
const out = {};
let rt;

try {
  // ---------- A. JUSCITE_HOST binding (127.0.0.3 loopback alias) ----------
  rt = spawnRuntime({ port: PORT, host: '127.0.0.3', extraEnv: { JUSCITE_HOST: '127.0.0.3' } });
  const readyA = await waitReady(rt);
  out.readyOnHost = readyA;
  out.healthOnBoundHost = (await fetch(`http://127.0.0.3:${PORT}/health`)).status;
  let refused = false;
  try { await fetch(`http://127.0.0.1:${PORT}/health`, { signal: AbortSignal.timeout(1500) }); }
  catch { refused = true; }
  out.healthOnOtherLoopbackRefused = refused;
  cleanup(rt);
  await sleep(300);

  // ---------- B. port conflict -> loud exit ----------
  const blocker = await new Promise((resolve) => {
    const s = net.createServer();
    s.listen(PORT + 1, '127.0.0.1', () => resolve(s));
  });
  const conflictRt = spawnRuntime({ port: PORT + 1 });
  const t0 = Date.now();
  while (!conflictRt.dead && Date.now() - t0 < 6000) await sleep(100);
  out.portConflictExited = conflictRt.dead;
  out.portConflictExitMs = Date.now() - t0;
  out.portConflictStderrTail = conflictRt.stderr.split('\n').filter(Boolean).slice(-2).join(' | ');
  cleanup(conflictRt);
  blocker.close();

  // ---------- C. parsing edges on a fresh runtime ----------
  rt = spawnRuntime({ port: PORT + 2 });
  await waitReady(rt);

  // C1. malformed JSON body
  out.malformedJson = await req(rt, '/v1/threads', { method: 'POST', raw: true, body: '{"title": ' });

  // C2. oversized body (>64MB default cap in router.readJsonBody)
  const big = Buffer.alloc(64 * 1024 * 1024 + 1024, 0x61);
  const t1 = Date.now();
  try {
    const res = await fetch(`${rt.base}/v1/threads`, {
      method: 'POST',
      headers: { authorization: `Bearer ${rt.token}`, 'content-type': 'application/json' },
      body: big,
    });
    out.oversizedBody = { status: res.status, body: (await res.text()).slice(0, 200), ms: Date.now() - t1 };
  } catch (err) {
    out.oversizedBody = { fetchError: String(err).slice(0, 200) };
  }
  // server must still be alive after the oversized shot
  out.aliveAfterOversized = (await req(rt, '/health', { token: false })).status;

  // C3. wrong content-type carrying valid JSON (leniency check)
  out.textPlainJsonBody = await req(rt, '/v1/threads', {
    method: 'POST',
    raw: true,
    body: JSON.stringify({ title: 'via-text-plain' }),
    headers: { 'content-type': 'text/plain' },
  });

  // C4. empty body / missing prompt on turns
  out.turnsEmptyBody = await req(rt, '/v1/threads/x/turns', { method: 'POST', raw: true, body: '' });
  out.turnsNoPrompt = await req(rt, '/v1/threads/x/turns', { method: 'POST', body: {} });

  // C5. bad percent-encoding in a path param (regular route + SSE route)
  out.badPercentRoute = await req(rt, '/v1/threads/%zz');
  out.badPercentSse = await req(rt, '/v1/threads/%zz/events');

  // C6. garbage request line via raw socket
  out.rawSocketGarbage = await new Promise((resolve) => {
    const sock = net.connect(PORT + 2, '127.0.0.1');
    let buf = '';
    sock.on('connect', () => sock.write('GET /%zz\x00bad HTTP/1.1\r\nHost: x\r\n\r\n'));
    sock.on('data', (d) => { buf += String(d); });
    sock.on('close', () => resolve(buf.split('\r\n')[0]));
    sock.on('error', (e) => resolve(`sock-err ${String(e)}`));
    setTimeout(() => { sock.destroy(); resolve(buf.split('\r\n')[0] || 'timeout'); }, 3000);
  });

  // C7. SSE endpoint requires bearer too (spec: everything but /health)
  const sseThread = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'sse-auth' } });
  out.sseNoAuth = await req(rt, `/v1/threads/${sseThread.json.id}/events`, { token: false });

  // ---------- D. route-face sweep: spec §2 + arch01 §1.4 vs live router ----------
  // [method, path-template] - :id/:turn filled with probes; expect: never bare
  // "no route" 404 for anything the shell/arch01 lists.
  const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'route-sweep' } });
  const threadId = th.json.id;
  const sweep = [
    ['GET', '/health'],
    ['GET', '/v1/runtime/info'],
    ['GET', '/v1/runtime/tools'],
    ['GET', '/v1/threads'],
    ['POST', '/v1/threads'],
    ['GET', `/v1/threads/${threadId}`],
    ['PATCH', `/v1/threads/${threadId}`],
    ['POST', `/v1/threads/${threadId}/turns`],
    ['GET', `/v1/threads/${threadId}/turns/turn_probe`],
    ['POST', `/v1/threads/${threadId}/turns/turn_probe/interrupt`],
    ['POST', `/v1/threads/${threadId}/turns/turn_probe/steer`],
    ['POST', `/v1/threads/${threadId}/fork`],
    ['POST', `/v1/threads/${threadId}/goal`],
    ['GET', `/v1/threads/${threadId}/goal`],
    ['DELETE', `/v1/threads/${threadId}/goal`],
    ['GET', `/v1/threads/${threadId}/todos`],
    ['POST', `/v1/threads/${threadId}/todos`],
    ['DELETE', `/v1/threads/${threadId}/todos`],
    ['POST', `/v1/threads/${threadId}/compact`],
    ['GET', `/v1/threads/${threadId}/review`],
    ['POST', `/v1/threads/${threadId}/review`],
    ['DELETE', `/v1/threads/${threadId}/review`],
    ['POST', '/v1/approvals/ap1'],
    ['POST', '/v1/user-inputs/ui1'],
    ['POST', '/v1/user-input/ui1'],
    ['GET', '/v1/attachments'],
    ['POST', '/v1/attachments'],
    ['POST', '/v1/attachments/from-file'],
    ['GET', '/v1/attachments/att1'],
    ['GET', '/v1/attachments/att1/content'],
    ['GET', '/v1/attachments/att1/diagnostics'],
    ['GET', '/v1/attachments/diagnostics'],
    ['GET', '/v1/memory'],
    ['POST', '/v1/memory'],
    ['GET', '/v1/memory/diagnostics'],
    ['PATCH', '/v1/memory/m1'],
    ['DELETE', '/v1/memory/m1'],
    ['POST', '/v1/knowledge/sync'],
    ['POST', '/v1/knowledge/search'],
    ['GET', '/v1/knowledge/tree'],
    ['POST', '/v1/knowledge/folder'],
    ['POST', '/v1/knowledge/file/extract-text'],
    ['DELETE', '/v1/knowledge/file'],
    ['GET', '/v1/skills'],
    ['POST', '/v1/skills/refresh'],
    ['POST', '/v1/skills/install'],
    ['GET', '/v1/usage'],
    ['POST', '/v1/sessions/s1/resume-thread'],
    ['POST', '/v1/model/generate'],
    ['GET', '/v1/workspace/status'],
    ['GET', '/data-compliance/status'],
    ['POST', '/data-compliance/submit'],
    ['DELETE', `/v1/threads/${threadId}`], // last: removes the sweep thread
  ];
  const rows = [];
  for (const [method, path] of sweep) {
    const r = await req(rt, path, { method, body: method === 'POST' || method === 'PATCH' ? {} : undefined });
    rows.push(`${method} ${path.replace(threadId, ':id')} -> ${r.status}${r.json?.code ? `/${r.json.code}` : ''}${r.json?.message ? ` "${String(r.json.message).slice(0, 60)}"` : ''}`);
  }
  out.routeSweep = rows;
  const bare404 = rows.filter((r) => r.includes('-> 404'));
  out.bare404Routes = bare404;

  // unknown route must 404 with the unified shape
  out.unknownRoute = await req(rt, '/v1/nope');
  // method mismatch on a known path
  out.methodMismatch = await req(rt, '/v1/runtime/info', { method: 'POST', body: {} });

  // C4b. validation on an EXISTING thread (empty body / no prompt)
  const vth = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'validation' } });
  out.turnsEmptyBodyExisting = await req(rt, `/v1/threads/${vth.json.id}/turns`, { method: 'POST', raw: true, body: '' });
  out.turnsNoPromptExisting = await req(rt, `/v1/threads/${vth.json.id}/turns`, { method: 'POST', body: {} });

  report('L-01 entry-layer edge results', out);
  cleanup(rt);
  console.log('\nDONE L-01 (results above; findings assessed in 02-layer-findings.md)');
  process.exit(0);
} catch (err) {
  console.error('PROBE ERROR:', err);
  if (rt) cleanup(rt);
  process.exit(1);
}
