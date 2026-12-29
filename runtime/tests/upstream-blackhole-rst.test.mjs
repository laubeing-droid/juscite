import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { openStore } from '../dist/store/db.js';
import { EventBus } from '../dist/server/events.js';
import { TurnManager } from '../dist/delegate/turn-manager.js';
import { createPiModels, PiDelegate } from '../dist/delegate/pi-delegate.js';
import { createHttpServer } from '../dist/server/http-server.js';
import { resolveModelCatalog } from '../dist/server/model-face.js';
import { UPSTREAM_SILENT_HINT_CODE, UPSTREAM_SILENT_HINT_MESSAGE } from '../dist/delegate/turn-guardrails.js';

function startTcpServer(onSocket) {
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    onSocket(socket);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        close() {
          for (const s of sockets) { try { s.destroy(); } catch {} }
          server.close();
        },
      });
    });
  });
}

async function makePiRuntime(baseUrl) {
  const dir = mkdtempSync(join(tmpdir(), 'juscite-219-'));
  const store = openStore(dir);
  const bus = new EventBus(store);
  const modelId = 'synthetic-blackhole-model';
  const catalog = resolveModelCatalog(modelId);
  const settings = { baseUrl, apiKey: 'synthetic-key', model: modelId, endpointFormat: 'chat_completions' };
  const bundle = createPiModels(settings, catalog);
  const delegate = new PiDelegate(bundle, { settings, modelCatalog: catalog }, store);
  const turns = new TurnManager(store, bus, delegate, 'auto');
  const token = 'test-219-token';
  const server = createHttpServer({
    config: { host: '127.0.0.1', port: 0, dataDir: dir, insecure: false, token, startedAt: new Date() },
    store, bus, turns, servedModel: modelId, modelCatalog: catalog,
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  const thread = store.createThread({ id: 'thr_219', title: 'Blackhole Test', status: 'idle', mode: 'agent', model: modelId });
  return {
    dir, store, bus, turns, server, port, token, thread,
    cleanup() {
      server.closeAllConnections?.();
      server.close();
      try { store.close(); } catch {}
      try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* Windows SQLite handle release */ }
    },
  };
}

async function collectSseUntil(port, token, threadId, stopPredicate, timeoutMs) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  const frames = [];
  let buf = '';
  try {
    const res = await fetch(`http://127.0.0.1:${port}/v1/threads/${threadId}/events?since_seq=0`, {
      headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' },
      signal: ac.signal,
    });
    for await (const chunk of res.body) {
      buf += Buffer.from(chunk).toString('utf8');
      let idx = buf.indexOf('\n\n');
      while (idx >= 0) {
        const raw = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const dataLine = raw.split('\n').find((l) => l.startsWith('data: '));
        if (dataLine) {
          const ev = JSON.parse(dataLine.slice(6));
          frames.push(ev);
          if (stopPredicate(ev, frames)) { ac.abort(); break; }
        }
        idx = buf.indexOf('\n\n');
      }
      if (ac.signal.aborted) break;
    }
  } catch (err) {
    if (err?.name !== 'AbortError') throw err;
  } finally {
    clearTimeout(timer);
  }
  return frames;
}

test('#219: blackhole upstream emits progress hint quickly and converges cleanly on silence guardrail', async () => {
  const prevHint = process.env.JUSCITE_SILENCE_HINT_MS;
  const prevSilence = process.env.JUSCITE_TURN_SILENCE_MS;
  process.env.JUSCITE_SILENCE_HINT_MS = '150';
  process.env.JUSCITE_TURN_SILENCE_MS = '650';
  const blackhole = await startTcpServer((socket) => { socket.resume(); });
  const rt = await makePiRuntime(`http://127.0.0.1:${blackhole.port}/v1`);
  try {
    const t0 = Date.now();
    const res = await fetch(`http://127.0.0.1:${rt.port}/v1/threads/${rt.thread.id}/turns`, {
      method: 'POST',
      headers: { authorization: `Bearer ${rt.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'blackhole guardrail test' }),
    });
    assert.equal(res.status, 200);
    const { turnId } = await res.json();

    const frames = await collectSseUntil(rt.port, rt.token, rt.thread.id, (ev) => ev.kind === 'turn_failed' && ev.turnId === turnId, 5000);
    const elapsed = Date.now() - t0;
    const hint = frames.find((f) => f.kind === 'pipeline_stage' && f.code === UPSTREAM_SILENT_HINT_CODE);
    const failed = frames.find((f) => f.kind === 'turn_failed' && f.turnId === turnId);
    assert.ok(hint, `expected ${UPSTREAM_SILENT_HINT_CODE} progress hint on SSE`);
    assert.equal(hint.message, UPSTREAM_SILENT_HINT_MESSAGE);
    assert.ok(failed, 'expected turn_failed after silence guardrail');
    assert.equal(failed.guardrail, 'silence');
    assert.equal(failed.reason, 'guardrail-timeout');
    assert.ok(elapsed < 4000, `converged in ${elapsed}ms`);
    assert.equal(rt.store.runningTurnOfThread(rt.thread.id), undefined);
  } finally {
    if (prevHint === undefined) delete process.env.JUSCITE_SILENCE_HINT_MS; else process.env.JUSCITE_SILENCE_HINT_MS = prevHint;
    if (prevSilence === undefined) delete process.env.JUSCITE_TURN_SILENCE_MS; else process.env.JUSCITE_TURN_SILENCE_MS = prevSilence;
    rt.cleanup();
    blackhole.close();
  }
});

test('#219: blackhole upstream can be interrupted cleanly after progress hint, while RST fails immediately', async () => {
  const prevHint = process.env.JUSCITE_SILENCE_HINT_MS;
  const prevSilence = process.env.JUSCITE_TURN_SILENCE_MS;
  process.env.JUSCITE_SILENCE_HINT_MS = '150';
  process.env.JUSCITE_TURN_SILENCE_MS = '10000';
  let blackholeClosed = false;
  const blackhole = await startTcpServer((socket) => {
    socket.resume();
    socket.on('close', () => { blackholeClosed = true; });
  });
  const rtBlackhole = await makePiRuntime(`http://127.0.0.1:${blackhole.port}/v1`);
  try {
    const startRes = await fetch(`http://127.0.0.1:${rtBlackhole.port}/v1/threads/${rtBlackhole.thread.id}/turns`, {
      method: 'POST',
      headers: { authorization: `Bearer ${rtBlackhole.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'blackhole interrupt test' }),
    });
    const { turnId } = await startRes.json();
    const hintFrames = await collectSseUntil(rtBlackhole.port, rtBlackhole.token, rtBlackhole.thread.id, (ev) => ev.kind === 'pipeline_stage' && ev.code === UPSTREAM_SILENT_HINT_CODE, 3000);
    assert.ok(hintFrames.some((f) => f.code === UPSTREAM_SILENT_HINT_CODE), 'hint emitted before stop');

    const tStop = Date.now();
    const stopRes = await fetch(`http://127.0.0.1:${rtBlackhole.port}/v1/threads/${rtBlackhole.thread.id}/turns/${turnId}/interrupt`, {
      method: 'POST',
      headers: { authorization: `Bearer ${rtBlackhole.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ reason: 'user-stop' }),
    });
    assert.equal(stopRes.status, 200);
    assert.ok(Date.now() - tStop < 1000, 'interrupt returned quickly');
    assert.equal(rtBlackhole.store.getTurn(turnId)?.status, 'aborted');
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(blackholeClosed, true, 'blackhole socket closed after interrupt');
  } finally {
    rtBlackhole.cleanup();
    blackhole.close();
  }

  const rst = await startTcpServer((socket) => { socket.resetAndDestroy(); });
  const rtRst = await makePiRuntime(`http://127.0.0.1:${rst.port}/v1`);
  try {
    const t0 = Date.now();
    const startRes = await fetch(`http://127.0.0.1:${rtRst.port}/v1/threads/${rtRst.thread.id}/turns`, {
      method: 'POST',
      headers: { authorization: `Bearer ${rtRst.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'rst immediate failure test' }),
    });
    const { turnId } = await startRes.json();
    const frames = await collectSseUntil(rtRst.port, rtRst.token, rtRst.thread.id, (ev) => ev.kind === 'turn_failed' && ev.turnId === turnId, 8000);
    const elapsed = Date.now() - t0;
    assert.ok(frames.some((f) => f.kind === 'turn_failed' && f.turnId === turnId), 'RST turn converged to turn_failed');
    assert.ok(elapsed < 7000, `RST failed promptly in ${elapsed}ms (well below silence guardrail)`);
  } finally {
    if (prevHint === undefined) delete process.env.JUSCITE_SILENCE_HINT_MS; else process.env.JUSCITE_SILENCE_HINT_MS = prevHint;
    if (prevSilence === undefined) delete process.env.JUSCITE_TURN_SILENCE_MS; else process.env.JUSCITE_TURN_SILENCE_MS = prevSilence;
    rtRst.cleanup();
    rst.close();
  }
});
