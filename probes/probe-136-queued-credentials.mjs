#!/usr/bin/env node
/** #136 queued turns retain their own ephemeral HTTP context, without storing cookies. @cat:守卫 */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { openStore } from '../runtime/dist/store/db.js';
import { EventBus } from '../runtime/dist/server/events.js';
import { requestCredentials } from '../runtime/dist/server/request-context.js';
import { TurnManager } from '../runtime/dist/delegate/turn-manager.js';
import { makeChecks } from './rig.mjs';
const { check, finish } = makeChecks();
const worker = process.argv[2] === '--worker';
const root = worker ? process.argv[3] : mkdtempSync(join(tmpdir(), 'juscite-136-queue-'));
assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep + 'juscite-136-queue-'));
if (!worker) {
  try {
    // Store intentionally exposes no close method. Let its owning process exit,
    // then inspect committed DB/WAL and delete only this synthetic root.
    const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--worker', root], { encoding: 'utf8', timeout: 15000, windowsHide: true });
    process.stdout.write(result.stdout || ''); process.stderr.write(result.stderr || '');
    assert.equal(result.status, 0, result.error?.message || 'credential queue worker failed');
    const count = Number(/QUEUE-WORKER: ALL PASS \((\d+) checks\)/.exec(result.stdout)?.[1]);
    assert.ok(count > 0);
    for (const name of readdirSync(root).filter(name => name.startsWith('juscite.db'))) {
      assert.ok(!readFileSync(join(root, name)).includes(Buffer.from('synthetic-cookie-')), 'cookie persisted in ' + name);
    }
    console.log('PASS [not-persisted] cookies never enter committed SQLite/WAL');
    console.log(`PROBE-136-QUEUE: ALL PASS (${count + 1} checks = worker ${count} + post-exit 1)`);
  } finally { rmSync(root, { recursive: true, force: true }); }
  process.exit(0);
}
const store = openStore(root), bus = new EventBus(store), seen = [], waiters = [];
const delegate = { name: 'synthetic-credential-queue', execute: async input => {
  seen.push({ id: input.turnId, cookie: requestCredentials.getStore()?.cookie || '', toolPolicy: input.toolPolicy });
  await new Promise(resolve => waiters.push(resolve));
}, abort: async () => { while (waiters.length) waiters.shift()(); } };
const turns = new TurnManager(store, bus, delegate);
async function until(test) {
  const deadline = Date.now() + 3000;
  while (!test() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(test(), 'synthetic queue did not settle');
}
try {
  store.createThread({ id: 'synthetic-136-q', title: '合成排队', mode: 'agent', status: 'idle' });
  const first = requestCredentials.run({ cookie: 'synthetic-cookie-A' }, () => turns.startTurn('synthetic-136-q', { prompt: '第一条' }));
  await until(() => seen.length === 1);
  const second = requestCredentials.run({ cookie: 'synthetic-cookie-B' }, () => turns.startTurn('synthetic-136-q', { prompt: '第二条', toolPolicy: 'none' }, { queue: true }));
  const third = requestCredentials.run({ cookie: 'synthetic-cookie-C' }, () => turns.startTurn('synthetic-136-q', { prompt: '第三条' }, { queue: true }));
  check('queued', 'two accepted turns wait in the existing FIFO', second.queued && third.queued && seen.length === 1);
  waiters.shift()(); await until(() => seen.length === 2);
  check('queued-owner', 'dispatch from the first callback restores the second request credentials', seen[1].id === second.turnId && seen[1].cookie === 'synthetic-cookie-B');
  check('queued-no-tools', 'queued structured requests retain their admitted tool restriction', seen[1].toolPolicy === 'none');
  check('stored-no-tools', 'a new database reader sees the same persisted restriction', openStore(root).listItemsOfTurn(second.turnId).find(item => item.kind === 'user_message')?.toolPolicy === 'none');
  waiters.shift()(); await until(() => seen.length === 3);
  check('third-owner', 'a subsequent queued request never inherits the preceding session', seen[2].id === third.turnId && seen[2].cookie === 'synthetic-cookie-C');
  check('turn-only-tools', 'an ordinary subsequent turn does not inherit the previous restriction', seen[2].toolPolicy === undefined);
  waiters.shift()(); await until(() => [first, second, third].every(turn => store.getTurn(turn.turnId)?.status === 'completed'));
  check('no-ambient', 'credentials do not remain in unrelated execution', requestCredentials.getStore() === undefined);
  assert.throws(() => turns.startTurn('synthetic-136-q', { prompt: '无效', toolPolicy: 'invented' }), /unsupported toolPolicy/);
  assert.throws(() => turns.startTurn('synthetic-136-q', { prompt: '冲突', toolPolicy: 'none', mode: 'plan' }), /requires an agent turn/);
  check('no-tools-invalid', 'unsupported policies and contradictory plan requests are refused', true);
  await new Promise(resolve => setImmediate(resolve));
} finally {
  while (waiters.length) waiters.shift()();
}
process.exitCode = finish('QUEUE-WORKER');
