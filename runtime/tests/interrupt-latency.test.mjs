import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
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

function startStreamingUpstream(modelId) {
  const activeTimers = new Set();
  const records = [];
  const server = http.createServer(async (req, res) => {
    for await (const _chunk of req) { /* drain request body */ }
    const rec = { startedAt: Date.now(), abortedAt: null, completed: false, chunksSent: 0 };
    records.push(rec);
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    const sendChunk = (content) => {
      if (res.destroyed || res.writableEnded) return;
      rec.chunksSent += 1;
      res.write(`data: ${JSON.stringify({
        id: `chunk-${rec.chunksSent}`, object: 'chat.completion.chunk', created: 1, model: modelId,
        choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }],
      })}\n\n`);
    };
    sendChunk('stream-start ');
    const timer = setInterval(() => {
      if (res.destroyed || res.writableEnded) { clearInterval(timer); activeTimers.delete(timer); return; }
      if (rec.chunksSent >= 100) {
        clearInterval(timer);
        activeTimers.delete(timer);
        rec.completed = true;
        res.end('data: [DONE]\n\n');
        return;
      }
      sendChunk(`seg-${rec.chunksSent} `);
    }, 40);
    activeTimers.add(timer);
    const markAborted = () => {
      clearInterval(timer);
      activeTimers.delete(timer);
      if (!rec.completed && rec.abortedAt === null) rec.abortedAt = Date.now();
    };
    req.on('close', markAborted);
    res.on('close', markAborted);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        records,
        close() {
          for (const t of activeTimers) clearInterval(t);
          server.closeAllConnections?.();
          server.close();
        },
      });
    });
  });
}

async function waitUntil(predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`condition not met within ${timeoutMs}ms`);
}

test('#217: interruptTurn aborts upstream AbortController synchronously before DB update or SSE emit', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'juscite-217-order-'));
  const store = openStore(dir);
  const bus = new EventBus(store);
  const order = [];
  let capturedSignal;
  const delegate = {
    name: 'order-mock',
    execute(input) {
      capturedSignal = input.signal;
      input.signal.addEventListener('abort', () => order.push('abort_controller'), { once: true });
      return new Promise(() => {});
    },
    async abort() { order.push('delegate_abort'); },
  };
  const turns = new TurnManager(store, bus, delegate, 'auto');
  const thread = store.createThread({ id: 'thr_217_order', title: 'Order', status: 'idle', mode: 'agent' });
  try {
    const origUpdateTurn = store.updateTurn.bind(store);
    store.updateTurn = (...args) => { order.push('db_update'); return origUpdateTurn(...args); };
    bus.subscribe(thread.id, (ev) => { if (ev.kind === 'turn_aborted') order.push('sse_turn_aborted'); });

    const started = turns.startTurn(thread.id, { prompt: 'order check' });
    await new Promise((r) => setImmediate(r));
    assert.ok(capturedSignal);
    turns.interruptTurn(thread.id, started.turnId, false, 'user-stop');
    assert.equal(order[0], 'abort_controller', `expected abort_controller first, got ${JSON.stringify(order)}`);
    assert.ok(order.indexOf('abort_controller') < order.indexOf('db_update'));
    assert.ok(order.indexOf('abort_controller') < order.indexOf('sse_turn_aborted'));
    await new Promise((r) => setImmediate(r));
  } finally {
    store.close();
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* Windows SQLite handle release */ }
  }
});

test('#217: 10/10 streaming turns interrupt mid-stream with p95 < 1s and upstream client-aborted', async () => {
  const modelId = 'synthetic-stream-217';
  const upstream = await startStreamingUpstream(modelId);
  const dir = mkdtempSync(join(tmpdir(), 'juscite-217-http-'));
  const store = openStore(dir);
  const bus = new EventBus(store);
  const catalog = resolveModelCatalog(modelId);
  const settings = { baseUrl: `http://127.0.0.1:${upstream.port}/v1`, apiKey: 'synthetic-key', model: modelId, endpointFormat: 'chat_completions' };
  const bundle = createPiModels(settings, catalog);
  const delegate = new PiDelegate(bundle, { settings, modelCatalog: catalog }, store);
  const turns = new TurnManager(store, bus, delegate, 'auto');
  const token = 'test-217-token';
  const server = createHttpServer({
    config: { host: '127.0.0.1', port: 0, dataDir: dir, insecure: false, token, startedAt: new Date() },
    store, bus, turns, servedModel: modelId, modelCatalog: catalog,
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const thread = store.createThread({ id: 'thr_217_stream', title: 'Stream Interrupt', status: 'idle', mode: 'agent', model: modelId });
  try {
    const latencies = [];
    for (let i = 0; i < 10; i += 1) {
      const startRes = await fetch(`http://127.0.0.1:${port}/v1/threads/${thread.id}/turns`, {
        method: 'POST', headers, body: JSON.stringify({ prompt: `stream-${i}` }),
      });
      assert.equal(startRes.status, 200);
      const { turnId } = await startRes.json();

      await waitUntil(() => upstream.records.length === i + 1 && upstream.records[i].chunksSent >= 2, 4000);
      const rec = upstream.records[i];
      const tClick = Date.now();
      const stopRes = await fetch(`http://127.0.0.1:${port}/v1/threads/${thread.id}/turns/${turnId}/interrupt`, {
        method: 'POST', headers, body: JSON.stringify({ reason: 'user-stop', discard: false }),
      });
      assert.equal(stopRes.status, 200);
      await waitUntil(() => rec.abortedAt !== null, 2000);
      const latency = Math.max(0, rec.abortedAt - tClick);
      latencies.push(latency);
      assert.equal(rec.completed, false, `run ${i} must abort before natural completion`);
      assert.equal(store.getTurn(turnId)?.status, 'aborted');
      await waitUntil(() => store.runningTurnOfThread(thread.id) === undefined, 1000);
    }
    latencies.sort((a, b) => a - b);
    const p95 = latencies[Math.min(latencies.length - 1, Math.ceil(latencies.length * 0.95) - 1)];
    assert.equal(latencies.length, 10);
    assert.ok(p95 < 1000, `interrupt p95=${p95}ms must be < 1000ms (all=${JSON.stringify(latencies)})`);
  } finally {
    server.closeAllConnections?.();
    server.close();
    upstream.close();
    await new Promise((r) => setImmediate(r));
    store.close();
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* Windows SQLite handle release */ }
  }
});
