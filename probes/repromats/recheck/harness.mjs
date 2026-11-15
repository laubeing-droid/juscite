/**
 * Shared in-process harness: drive the REAL compiled TurnManager + OpenCodeDelegate
 * with a fake sidecar/client (constructor-injectable seams).
 * Import from sibling probes: import { makeRig } from './harness.mjs'
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url)); // probes/repromats/recheck -> repo root
const imp = (rel) => import(pathToFileURL(join(ROOT, rel)).href);

export async function makeRig() {
  const { openStore } = await imp('runtime/dist/store/db.js');
  const { EventBus } = await imp('runtime/dist/server/events.js');
  const { TurnManager } = await imp('runtime/dist/delegate/turn-manager.js');
  const { OpenCodeDelegate } = await imp('runtime/dist/delegate/opencode-delegate.js');

  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-recheck-rig-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);

  /** Fake kernel client: records prompt_async calls, lets the test push raw kernel events. */
  const calls = { promptAsync: [], aborts: [] };
  let handler = null;
  let promptBehavior = null; // (n, sessionId, text) => Promise<void>
  const client = {
    ensurePump: async () => {},
    onEvent: (h) => { handler = h; return () => { handler = null; }; },
    sessionCreate: async () => 'ses_test_1',
    sessionPromptAsync: async (sessionId, text, tools) => {
      const rec = { sessionId, text, tools, ok: true };
      calls.promptAsync.push(rec);
      const n = calls.promptAsync.length;
      try {
        if (promptBehavior) await promptBehavior(n, sessionId, text);
      } catch (e) {
        rec.ok = false;
        throw e;
      }
    },
    sessionAbort: async (id) => { calls.aborts.push(id); },
    toolIds: async () => ['bash', 'edit', 'write', 'read', 'grep', 'pkulaw-search'],
    health: async () => ({ healthy: true }),
    providers: async () => ({}),
  };
  const sidecar = { ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }), getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }) };
  const delegate = new OpenCodeDelegate(sidecar, client, {}, store);
  const turns = new TurnManager(store, bus, delegate);

  const pushEvent = (type, properties) => handler?.({ type, properties });
  const thread = store.createThread({ id: 'thread_rig', title: 'rig', status: 'idle', mode: 'agent' });
  const events = () => store.eventsSince(thread.id, 0).map((e) => ({ seq: e.seq, kind: e.kind, ...(e.item ? { itemText: e.item.text } : {}), ...(e.message ? { message: e.message } : {}) }));
  const itemsOf = (turnId) => store.listItemsOfTurn(turnId).map((i) => ({ id: i.id, kind: i.kind, text: i.text ?? '' }));
  const done = () => { try { rmSync(dataDir, { recursive: true, force: true }); } catch {} };
  return { store, bus, turns, delegate, client, calls, pushEvent, thread, events, itemsOf, done, setPromptBehavior: (fn) => { promptBehavior = fn; } };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
