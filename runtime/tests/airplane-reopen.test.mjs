import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AirplaneGateStore } from '../dist/modules/airplane-gate.js';

test('offline survives reopening and reconnect never revives an earlier request', t => {
  const dir = mkdtempSync(join(tmpdir(), 'juscite-offline-'));
  const db = join(dir, 'gate.db');
  let gate = new AirplaneGateStore(db);
  t.after(() => {
    gate.close();
    rmSync(dir, {recursive:true, force:true});
  });
  const initial = gate.networkSignal();
  assert.equal(initial.aborted, false);
  gate.set({enabled:true});
  assert.equal(initial.aborted, true);
  gate.close();
  gate = new AirplaneGateStore(db);
  assert.equal(gate.isOffline(), true);
  assert.throws(() => gate.assertOutboundAllowed('example.invalid'), {code:'policy_blocked'});
  const offline = gate.networkSignal();
  assert.equal(offline.aborted, true);
  gate.set({enabled:false});
  assert.deepEqual(gate.assertOutboundAllowed('example.invalid'), {allowed:true});
  assert.equal(gate.networkSignal().aborted, false);
  assert.equal(offline.aborted, true);
  const online = gate.networkSignal();
  gate.set({enabled:true});
  gate.set({enabled:false});
  assert.equal(online.aborted, true);
  assert.equal(gate.networkSignal().aborted, false);
});
