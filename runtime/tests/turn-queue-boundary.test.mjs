import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { openStore } from '../dist/store/db.js';
import { EventBus } from '../dist/server/events.js';
import { TurnManager } from '../dist/delegate/turn-manager.js';
import { createHttpServer } from '../dist/server/http-server.js';
import { resolveModelCatalog } from '../dist/server/model-face.js';

function makeHarness(delegateImpl, approvalGate) {
  const dir = mkdtempSync(join(tmpdir(), 'juscite-queue-218-'));
  const store = openStore(dir);
  const bus = new EventBus(store);
  const turns = new TurnManager(store, bus, delegateImpl, 'auto', undefined, undefined, undefined, approvalGate);
  const thread = store.createThread({ id: 'thr_q218', title: 'Queue Test', status: 'idle', mode: 'agent', model: 'synthetic-model' });
  return {
    dir, store, bus, turns, thread,
    cleanup() {
      try { store.close(); } catch {}
      try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* Windows SQLite handle release */ }
    },
  };
}

async function waitForEvent(bus, store, threadId, predicate, timeoutMs = 3000) {
  const existing = store.eventsSince(threadId, 0).find(predicate);
  if (existing) return existing;
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { off(); reject(new Error(`timed out after ${timeoutMs}ms waiting for event`)); }, timeoutMs);
    const off = bus.subscribe(threadId, (ev) => {
      if (predicate(ev)) { clearTimeout(timer); off(); resolve(ev); }
    });
  });
}

test('#218: 10/10 boundary-window queue:true turns reach turn_started within <= 3s with zero stalls', async () => {
  const gates = new Map();
  const delegate = {
    name: 'boundary-mock',
    execute(input) {
      return new Promise((resolve) => {
        if (input.prompt.startsWith('turn1-')) {
          gates.set(input.turnId, resolve);
          return;
        }
        queueMicrotask(() => resolve());
      });
    },
    async abort() {},
  };
  const h = makeHarness(delegate);
  try {
    const latencies = [];
    for (let i = 0; i < 10; i += 1) {
      const t1 = h.turns.startTurn(h.thread.id, { prompt: `turn1-${i}` });
      await new Promise((r) => setImmediate(r));
      const releaseT1 = gates.get(t1.turnId);
      assert.ok(releaseT1, `turn1-${i} entered execute`);

      const submitStart = Date.now();
      let t2;
      if (i % 3 === 0) {
        t2 = h.turns.startTurn(h.thread.id, { prompt: `turn2-${i}` }, { queue: true, clientRequestId: `req-b-${i}` });
        releaseT1();
      } else if (i % 3 === 1) {
        releaseT1();
        t2 = h.turns.startTurn(h.thread.id, { prompt: `turn2-${i}` }, { queue: true, clientRequestId: `req-b-${i}` });
      } else {
        let injected;
        const offOnce = h.bus.subscribe(h.thread.id, (ev) => {
          if (ev.kind === 'turn_completed' && ev.turnId === t1.turnId) {
            offOnce();
            injected = h.turns.startTurn(h.thread.id, { prompt: `turn2-${i}` }, { queue: true, clientRequestId: `req-b-${i}` });
          }
        });
        releaseT1();
        await new Promise((r) => setImmediate(r));
        t2 = injected;
      }

      assert.ok(t2?.turnId, `turn2-${i} accepted`);
      const startedEv = await waitForEvent(h.bus, h.store, h.thread.id, (e) => e.kind === 'turn_started' && e.turnId === t2.turnId, 3000);
      const elapsed = Date.now() - submitStart;
      latencies.push(elapsed);
      assert.ok(startedEv, `turn2-${i} emitted turn_started`);
      assert.ok(elapsed <= 3000, `turn2-${i} started in ${elapsed}ms <= 3000ms`);
      await waitForEvent(h.bus, h.store, h.thread.id, (e) => e.kind === 'turn_completed' && e.turnId === t2.turnId, 3000);
    }
    assert.equal(latencies.length, 10);
  } finally {
    h.cleanup();
  }
});

test('#218: queued turns still dispatch if expireTurn throws or head queued turn is interrupted', async () => {
  let releaseFirst;
  let expireThrowCount = 0;
  const delegate = {
    name: 'fault-mock',
    execute(input) {
      if (input.prompt === 'first') return new Promise((resolve) => { releaseFirst = resolve; });
      return Promise.resolve();
    },
    async abort() {},
  };
  const flakyGate = {
    expireTurn() {
      if (expireThrowCount < 2) {
        expireThrowCount += 1;
        throw new Error(`simulated expireTurn failure #${expireThrowCount}`);
      }
    },
  };
  const h = makeHarness(delegate, flakyGate);
  try {
    h.turns.startTurn(h.thread.id, { prompt: 'first' });
    await new Promise((r) => setImmediate(r));
    const q1 = h.turns.startTurn(h.thread.id, { prompt: 'queued-head' }, { queue: true, clientRequestId: 'q-head' });
    const q2 = h.turns.startTurn(h.thread.id, { prompt: 'queued-tail' }, { queue: true, clientRequestId: 'q-tail' });
    assert.equal(q1.queued, true);
    assert.equal(q2.queued, true);

    h.turns.interruptTurn(h.thread.id, q1.turnId, false, 'user-stop');
    releaseFirst();

    await waitForEvent(h.bus, h.store, h.thread.id, (e) => e.kind === 'turn_started' && e.turnId === q2.turnId, 2000);
    await waitForEvent(h.bus, h.store, h.thread.id, (e) => e.kind === 'turn_completed' && e.turnId === q2.turnId, 2000);
    assert.equal(h.store.getTurn(q2.turnId)?.status, 'completed');
    assert.equal(expireThrowCount, 2);
    await new Promise((r) => setImmediate(r));
  } finally {
    h.cleanup();
  }
});

test('#218: HTTP boundary queue:true with clientRequestId dedup dispatches cleanly', async () => {
  let releaseTurn1;
  const delegate = {
    name: 'http-boundary-mock',
    execute(input) {
      if (input.prompt === 'http-turn-1') return new Promise((resolve) => { releaseTurn1 = resolve; });
      return Promise.resolve();
    },
    async abort() {},
  };
  const h = makeHarness(delegate);
  const token = 'test-queue-token';
  const server = createHttpServer({
    config: { host: '127.0.0.1', port: 0, dataDir: h.dir, insecure: false, token, startedAt: new Date() },
    store: h.store, bus: h.bus, turns: h.turns, servedModel: 'synthetic-model', modelCatalog: resolveModelCatalog('synthetic-model'),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    const r1 = await fetch(`http://127.0.0.1:${port}/v1/threads/${h.thread.id}/turns`, {
      method: 'POST', headers, body: JSON.stringify({ prompt: 'http-turn-1' }),
    });
    assert.equal(r1.status, 200);
    await new Promise((r) => setImmediate(r));

    const r2 = await fetch(`http://127.0.0.1:${port}/v1/threads/${h.thread.id}/turns`, {
      method: 'POST', headers, body: JSON.stringify({ prompt: 'http-turn-2', queue: true, clientRequestId: 'http-q-1' }),
    });
    const b2 = await r2.json();
    assert.equal(r2.status, 200);
    assert.equal(b2.queued, true);

    releaseTurn1();
    const r2Dup = await fetch(`http://127.0.0.1:${port}/v1/threads/${h.thread.id}/turns`, {
      method: 'POST', headers, body: JSON.stringify({ prompt: 'http-turn-2', queue: true, clientRequestId: 'http-q-1' }),
    });
    const b2Dup = await r2Dup.json();
    assert.equal(r2Dup.status, 200);
    assert.equal(b2Dup.turnId, b2.turnId);
    assert.equal(b2Dup.duplicate, true);

    await waitForEvent(h.bus, h.store, h.thread.id, (e) => e.kind === 'turn_started' && e.turnId === b2.turnId, 2000);
    await waitForEvent(h.bus, h.store, h.thread.id, (e) => e.kind === 'turn_completed' && e.turnId === b2.turnId, 2000);
  } finally {
    server.closeAllConnections?.();
    server.close();
    await new Promise((r) => setImmediate(r));
    h.cleanup();
  }
});
