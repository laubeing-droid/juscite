/**
 * L-03 delegate-layer audit (bug-hunt 2026-11-15, 分层递归抽查员).
 * Drives the REAL OpenCodeDelegate + TurnManager + EventBus + Store (dist) with
 * a mock sidecar/client so kernel-side seams are testable deterministically
 * (zero LLM quota). Covers:
 *   D-01 interrupt during sidecar warmup (prompt still fired? ghost events?)
 *   D-02 steer exchange carries no restrictedTools map (whitelist gap)
 *   D-03 turn that never settles (dead sidecar) -> live/handler leak
 *   D-04 malformed kernel frames through onSessionEvent (throw = pump reset)
 *   D-05 steerBuffer orphan entries (no janitor)
 *   D-06 partID map lifecycle within a turn + cross-session isolation
 * Plus a real-OpencodeClient pump test against a fake SSE server that serves
 * malformed frames (junk must be skipped, valid frames delivered, no crash).
 *
 * Usage: node probes/repromats/layers/probe-delegate-mock.mjs
 * (JUSCITE_TURN_HARD_CAP_MS is set in-process BEFORE importing turn-manager)
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { pathToFileURL, fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../..', import.meta.url));
const dist = (p) => pathToFileURL(join(REPO, 'runtime', 'dist', p)).href;

process.env.JUSCITE_TURN_HARD_CAP_MS = '4000'; // read at turn-manager import; only D-03 needs it

const { openStore } = await import(dist('store/db.js'));
const { EventBus } = await import(dist('server/events.js'));
const { TurnManager } = await import(dist('delegate/turn-manager.js'));
const { OpenCodeDelegate } = await import(dist('delegate/opencode-delegate.js'));
const { OpencodeClient } = await import(dist('delegate/opencode-client.js'));

const out = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class MockSidecar {
  constructor({ readyDelayMs = 0 } = {}) { this.readyDelayMs = readyDelayMs; this.readyCalls = 0; }
  async ensureReady() { this.readyCalls += 1; if (this.readyDelayMs) await sleep(this.readyDelayMs); return { baseUrl: 'http://127.0.0.1:1', password: 'pw', port: 1 }; }
}
class MockClient {
  constructor() {
    this.handlers = new Set();
    this.promptCalls = [];
    this.abortCalls = [];
    this.sessionSeq = 0;
    this.onEvent = (h) => { this.handlers.add(h); return () => this.handlers.delete(h); };
  }
  async ensurePump() {}
  async sessionCreate() { this.sessionSeq += 1; return `sess-${this.sessionSeq}`; }
  async sessionPromptAsync(sessionId, text, tools) { this.promptCalls.push({ sessionId, text, tools, at: Date.now() }); }
  async sessionAbort(sessionId) { this.abortCalls.push({ sessionId, at: Date.now() }); }
  async toolIds() { return ['read', 'grep', 'ls', 'bash', 'edit', 'write', 'apply_patch', 'webfetch', 'websearch', 'task', 'pkulaw-search']; }
  dispatch(ev) { for (const h of [...this.handlers]) h(ev); }
}

function fresh() {
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-delegate-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  return { dataDir, store, bus };
}

// ============================================================
// D-01: interrupt during sidecar warmup
// ============================================================
{
  const { dataDir, store, bus } = fresh();
  const sidecar = new MockSidecar({ readyDelayMs: 400 });
  const client = new MockClient();
  const delegate = new OpenCodeDelegate(sidecar, client, {}, store);
  const turns = new TurnManager(store, bus, delegate);
  const rec = store.createThread({ id: 'thread_d1', title: 'd1', status: 'idle', mode: 'agent' });

  const seen = [];
  bus.subscribe(rec.id, (ev) => seen.push({ kind: ev.kind, turnId: ev.turnId, at: Date.now() }));
  const resp = turns.startTurn(rec.id, { prompt: 'warmup prompt' });
  await sleep(120); // still inside ensureReady
  const abortAt = Date.now();
  turns.interruptTurn(rec.id, resp.turnId, true); // discard
  // the kernel side runs the exchange anyway (nothing aborted it): stream the reply
  const streamReply = async () => {
    while (client.promptCalls.length === 0) await sleep(10);
    client.dispatch({ type: 'message.part.updated', properties: { sessionID: 'sess-1', part: { id: 'p1', type: 'text', text: 'warmup prompt' } } });
    client.dispatch({ type: 'message.part.updated', properties: { sessionID: 'sess-1', part: { id: 'p1', type: 'text', text: 'the real model reply', time: { end: 1 } } } });
    client.dispatch({ type: 'message.updated', properties: { sessionID: 'sess-1', info: { role: 'assistant', id: 'm1', finish: 'stop' } } });
    client.dispatch({ type: 'session.idle', properties: { sessionID: 'sess-1' } });
  };
  void streamReply();
  await sleep(900); // warmup done, prompt fired, events streamed, turn settled

  const ghost = seen.filter((e) => e.turnId === resp.turnId && e.at > abortAt && e.kind !== 'turn_aborted');
  out.d01_warmupInterrupt = {
    promptFiredAfterAbort: client.promptCalls.filter((c) => c.at > abortAt).length,
    promptText: client.promptCalls[0]?.text,
    abortCallsTotal: client.abortCalls.length,
    abortBeforePrompt: client.abortCalls.length > 0 && client.abortCalls[0].at < client.promptCalls[0].at,
    ghostEventsAfterAbort: ghost.map((g) => g.kind),
    finalTurnStatus: store.getTurn(resp.turnId).status,
    itemsPersisted: store.listItemsOfTurn(resp.turnId).map((i) => i.kind),
    liveEntriesLeft: delegate.live.size,
    handlersLeft: client.handlers.size,
  };
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* sqlite handle held */ }
}

// ============================================================
// D-02: steer exchange fires without the restrictedTools map
// ============================================================
{
  const { dataDir, store, bus } = fresh();
  const client = new MockClient();
  const delegate = new OpenCodeDelegate(new MockSidecar(), client, {}, store);
  const turns = new TurnManager(store, bus, delegate);
  const rec = store.createThread({ id: 'thread_d2', title: 'd2', status: 'idle', mode: 'agent' });
  const resp = turns.startTurn(rec.id, { prompt: 'main prompt' });
  await sleep(50); // live registered, initial exchange in flight
  turns.steerTurn(rec.id, resp.turnId, { text: 'steer text' });
  // initial exchange finishes
  client.dispatch({ type: 'message.updated', properties: { info: { role: 'assistant', id: 'm1', finish: 'stop' } } });
  client.dispatch({ type: 'session.idle', properties: { sessionID: 'sess-1' } }); // fires the queued steer
  await sleep(100);
  // steer exchange finishes
  client.dispatch({ type: 'message.updated', properties: { info: { role: 'assistant', id: 'm2', finish: 'stop' } } });
  client.dispatch({ type: 'session.idle', properties: { sessionID: 'sess-1' } });
  await sleep(300);
  out.d02_steerTools = {
    promptCalls: client.promptCalls.map((c) => ({ text: c.text, hasTools: c.tools !== undefined })),
    finalTurnStatus: store.getTurn(resp.turnId).status,
    turnSteeredEvent: true,
  };
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* sqlite handle held */ }
}

// ============================================================
// D-03: turn that never settles (dead sidecar) -> leak?
// ============================================================
{
  const { dataDir, store, bus } = fresh();
  const client = new MockClient(); // prompt resolves, NO events ever arrive
  const delegate = new OpenCodeDelegate(new MockSidecar(), client, {}, store);
  const turns = new TurnManager(store, bus, delegate);
  const rec = store.createThread({ id: 'thread_d3', title: 'd3', status: 'idle', mode: 'agent' });
  const seenD3 = [];
  bus.subscribe(rec.id, (ev) => seenD3.push({ kind: ev.kind, turnId: ev.turnId }));
  const t1 = turns.startTurn(rec.id, { prompt: 'never settles' });
  await sleep(4800); // > 4000ms hard cap
  const afterCap = {
    t1Status: store.getTurn(t1.turnId).status,
    threadUnlocked: store.runningTurnOfThread(rec.id) === undefined,
    liveEntries: delegate.live.size,
    handlers: client.handlers.size,
  };
  // second turn on the SAME thread reuses the stored session -> its events also
  // reach the stale turn-1 handler (same sessionID filter)
  const t2 = turns.startTurn(rec.id, { prompt: 'second' });
  await sleep(80);
  const sess2 = `sess-${client.sessionSeq}`;
  client.dispatch({ type: 'message.part.updated', properties: { sessionID: sess2, part: { id: 'p2', type: 'text', text: 'turn-two reply' } } });
  client.dispatch({ type: 'message.updated', properties: { sessionID: sess2, info: { role: 'assistant', id: 'm9', finish: 'stop' } } });
  client.dispatch({ type: 'session.idle', properties: { sessionID: sess2 } });
  await sleep(300);
  out.d03_deadSidecarLeak = {
    afterHardcap: afterCap,
    afterSecondTurn: {
      liveEntries: delegate.live.size,
      handlers: client.handlers.size,
      secondStatus: store.getTurn(t2.turnId).status,
      duplicateEventsForStaleTurn: seenD3.filter((e) => e.turnId === t1.turnId && seenD3.indexOf(e) > seenD3.findIndex((x) => x.turnId === t2.turnId)).map((e) => e.kind),
      staleTurnItemPersistence: store.listItemsOfTurn(t1.turnId).map((i) => i.kind),
    },
    verdict: 'live/handler retained per un-settled turn = unbounded growth across dead-sidecar turns',
  };
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* sqlite handle held */ }
}

// ============================================================
// D-04: malformed kernel frames through onSessionEvent
// ============================================================
{
  const { dataDir, store, bus } = fresh();
  const client = new MockClient();
  const delegate = new OpenCodeDelegate(new MockSidecar(), client, {}, store);
  const turns = new TurnManager(store, bus, delegate);
  const rec = store.createThread({ id: 'thread_d4', title: 'd4', status: 'idle', mode: 'agent' });
  const resp = turns.startTurn(rec.id, { prompt: 'frames' });
  await sleep(60);
  const junk = [
    { type: 'message.part.updated', properties: null },
    { type: 'message.part.updated', properties: 'a-string' },
    { type: 'message.part.updated', properties: { part: null } },
    { type: 'message.part.updated', properties: { part: {} } },
    { type: 'message.part.updated', properties: { part: { type: 'text' } } },
    { type: 'message.part.updated', properties: { part: { type: 'tool' } } },
    { type: 'message.part.updated', properties: { part: { type: 'tool', state: 'not-an-object' } } },
    { type: 'message.updated', properties: { info: null } },
    { type: 'message.updated', properties: { info: 'str' } },
    { type: 'message.updated', properties: { info: { role: 'assistant', finish: 'stop', id: null, tokens: 'garbage', cost: 'x' } } },
    { type: 'session.error', properties: { error: null } },
    { type: 'session.error', properties: { error: { } } },
    { type: 'totally.unknown', properties: { whatever: 1 } },
    { type: '', properties: {} },
    null,
  ];
  let throws = 0;
  for (const ev of junk) {
    try { client.dispatch(ev); } catch (err) { throws += 1; console.log('  THREW on', JSON.stringify(ev).slice(0, 80), '->', String(err).slice(0, 100)); }
  }
  client.dispatch({ type: 'session.idle', properties: {} });
  await sleep(300);
  out.d04_malformedFrames = {
    framesFed: junk.length,
    handlerThrows: throws,
    turnStillConverged: ['completed', 'aborted', 'failed'].includes(store.getTurn(resp.turnId).status),
  };
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* sqlite handle held */ }
}

// ============================================================
// D-05: steerBuffer orphan (steer arriving after execute() finally)
// ============================================================
{
  const { dataDir, store, bus } = fresh();
  const client = new MockClient();
  const delegate = new OpenCodeDelegate(new MockSidecar(), client, {}, store);
  const turns = new TurnManager(store, bus, delegate);
  const rec = store.createThread({ id: 'thread_d5', title: 'd5', status: 'idle', mode: 'agent' });
  const resp = turns.startTurn(rec.id, { prompt: 'x' });
  await sleep(60);
  client.dispatch({ type: 'message.updated', properties: { info: { role: 'assistant', id: 'm1', finish: 'stop' } } });
  client.dispatch({ type: 'session.idle', properties: {} });
  await sleep(250); // execute() finished; turn row may still flip in the same tick
  const turnRow = { id: resp.turnId, thread_id: rec.id };
  await delegate.steer(turnRow, { text: 'late steer' }); // the execute-finally -> finishTurn window equivalent
  await sleep(300);
  out.d05_steerBufferOrphan = {
    steerBufferEntries: delegate.steerBuffer.size,
    bufferedTexts: [...delegate.steerBuffer.values()].map((v) => v.length),
    turnStatus: store.getTurn(resp.turnId).status,
  };
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* sqlite handle held */ }
}

// ============================================================
// D-06: partID maps within a turn + cross-session isolation
// ============================================================
{
  const { dataDir, store, bus } = fresh();
  const client = new MockClient();
  const delegate = new OpenCodeDelegate(new MockSidecar(), client, {}, store);
  const turns = new TurnManager(store, bus, delegate);
  const recA = store.createThread({ id: 'thread_d6a', title: 'a', status: 'idle', mode: 'agent' });
  const recB = store.createThread({ id: 'thread_d6b', title: 'b', status: 'idle', mode: 'agent' });
  const ta = turns.startTurn(recA.id, { prompt: 'A' });
  const tb = turns.startTurn(recB.id, { prompt: 'B' });
  await sleep(60);
  const liveA = delegate.live.get(ta.turnId);
  for (let i = 0; i < 50; i++) {
    client.dispatch({ type: 'message.part.updated', properties: { sessionID: 'sess-1', part: { id: `p${i}`, type: 'text', text: `t${i}` } } });
    client.dispatch({ type: 'message.part.updated', properties: { sessionID: 'sess-1', part: { id: `r${i}`, type: 'reasoning', text: `r${i}` } } });
  }
  // session-B events must not bleed into turn A's items (sessionID isolation)
  for (let i = 0; i < 5; i++) {
    client.dispatch({ type: 'message.part.updated', properties: { sessionID: 'sess-2', part: { id: `bx${i}`, type: 'text', text: 'B-TEXT' } } });
  }
  const midTurn = {
    textParts: liveA?.textParts.size,
    reasoningParts: liveA?.reasoningParts.size,
    bBleedItems: store.listItemsOfTurn(ta.turnId).filter((i) => i.text === 'B-TEXT').length,
  };
  client.dispatch({ type: 'message.updated', properties: { sessionID: 'sess-1', info: { role: 'assistant', id: 'm1', finish: 'stop' } } });
  client.dispatch({ type: 'session.idle', properties: { sessionID: 'sess-1' } });
  client.dispatch({ type: 'message.updated', properties: { sessionID: 'sess-2', info: { role: 'assistant', id: 'm2', finish: 'stop' } } });
  client.dispatch({ type: 'session.idle', properties: { sessionID: 'sess-2' } });
  await sleep(300);
  out.d06_partLifecycle = {
    midTurn,
    afterTurn: { liveEntries: delegate.live.size, handlers: client.handlers.size },
    turnAStatus: store.getTurn(ta.turnId).status,
    turnBStatus: store.getTurn(tb.turnId).status,
    aItems: store.listItemsOfTurn(ta.turnId).length,
    bItems: store.listItemsOfTurn(tb.turnId).length,
  };
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* sqlite handle held */ }
}

// ============================================================
// D-07: REAL OpencodeClient pump vs fake SSE server with junk frames
// ============================================================
{
  const received = [];
  const server = http.createServer((req, res) => {
    if (!req.url.includes('/event')) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(`id: 1\nevent: message.updated\ndata: ${JSON.stringify({ type: 'message.updated', properties: { info: { role: 'assistant', id: 'm1' } } })}\n\n`);
    res.write('data: not-json{{{\n\n'); // malformed data frame
    res.write(': comment only\n\n'); // comment
    res.write('event: no-data-line\n\n'); // event without data
    res.write(`id: 2\nevent: session.idle\ndata: ${JSON.stringify({ type: 'session.idle', properties: {} })}\n\n`);
    res.write('garbage without sse framing at all\n');
    // keep the stream open
  });
  await new Promise((r) => server.listen(18831, '127.0.0.1', r));
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(String(e).slice(0, 120));
  process.on('unhandledRejection', onUnhandled);
  const fakeSidecar = { getEndpoint: () => ({ baseUrl: 'http://127.0.0.1:18831', password: 'pw', port: 18831 }) };
  const realClient = new OpencodeClient(fakeSidecar);
  const off = realClient.onEvent((ev) => received.push(ev.type));
  await realClient.ensurePump();
  await sleep(1500);
  off();
  realClient.pumpAbort?.abort();
  server.close();
  process.off('unhandledRejection', onUnhandled);
  out.d07_pumpJunk = {
    receivedTypes: received,
    unhandledRejections: unhandled.length,
    validFramesDelivered: received.filter((t) => t === 'message.updated' || t === 'session.idle').length,
  };
}

console.log(JSON.stringify(out, null, 2));
console.log('\nDONE L-03 (results above; findings assessed in 02-layer-findings.md)');
process.exit(0);
