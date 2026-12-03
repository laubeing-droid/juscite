/** #161: real cases plugin, existing SQLite stores, synthetic isolated originals. @cat:守卫 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventBus } from '../runtime/dist/server/events.js';
import { ApprovalGate } from '../runtime/dist/server/approval-gate.js';
import { UserInputGate } from '../runtime/dist/server/user-input-gate.js';
import { DshPluginHost } from '../runtime/dist/host/dsh/host.js';

const root = mkdtempSync(join(tmpdir(), 'juscite-161-'));
process.env.JUSCITE_DATA_DIR = root;
process.env.JUSCITE_CASES_DIR = join(root, 'engine-cases');
const store = {};
const bus = new EventBus(store);
const host = new DshPluginHost({ dataDir: root, store, bus,
  gate: new ApprovalGate(store, bus, { timeoutMs: 1000 }), userInputGate: new UserInputGate(),
  approvalPolicy: 'auto', registerToolNames() {}, registerToolPolicies() {} });
let checks = 0;
const check = (label, test) => { test(); checks++; console.log(`PASS ${label}`); };
const call = async (path, body) => {
  const route = host.connectionFetchRoutesList().find(r => r.path === '/api/juscite-cases' + path.split('?')[0]);
  assert.ok(route, path);
  const res = await route.fetch(new Request('http://127.0.0.1/api/juscite-cases' + path,
    body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }));
  return { status: res.status, data: await res.json() };
};
try {
  await host.mountPackage(fileURLToPath(new URL('../plugins/dsh-engine/cases', import.meta.url)));
  const created = await call('/cases', { id: 'case_synthetic', title: '合成案件', revision: 900 });
  check('server owns initial revision', () => assert.equal(created.data.revision, 1));
  const updated = await call('/cases/update', { id: created.data.id, title: '第二版', expectedRevision: 1, revision: 900 });
  check('write increments revision once', () => assert.equal(updated.data.revision, 2));
  const dbPath = join(root, 'modules', 'juscite.cases.registry.db');
  const before = readFileSync(dbPath);
  const stale = await call('/cases/update', { id: created.data.id, title: '不应写入', expectedRevision: 1 });
  check('stale write returns conflict values', () => {
    assert.equal(stale.status, 409);
    assert.deepEqual(stale.data.conflict, { current: 2, submitted: 1 });
  });
  check('rejected write leaves database bytes intact', () => assert.deepEqual(readFileSync(dbPath), before));
  const after = await call('/cases/get?id=case_synthetic');
  check('rejected write leaves logical state intact', () => assert.equal(after.data.title, '第二版'));
  const invalid = await call('/cases/update', { id: created.data.id, expectedRevision: '2' });
  check('invalid revision is rejected', () => assert.equal(invalid.status, 400));
  const writes = await Promise.all([0, 1].map(i => call('/cases/update', {
    id: created.data.id, title: `并发窗口${i}`, expectedRevision: 2,
  })));
  check('two windows: exactly one success and one conflict', () =>
    assert.deepEqual(writes.map(x => x.status).sort(), [200, 409]));
  const summary = await call('/cases/summary', { id: created.data.id, summary: '合成摘要', expectedRevision: 2 });
  check('secondary edit face also checks revisions', () => assert.equal(summary.status, 409));
  const source = join(root, '合成证据.txt');
  const content = Buffer.from('合成证据'.repeat(16000));
  writeFileSync(source, content);
  const goodHash = createHash('sha256').update(content).digest('hex');
  const bad = await call('/evidence', { caseId: created.data.id, name: '合成证据.txt', fromPath: source, expectedSha256: '0'.repeat(64) });
  check('same-length wrong content is rejected by SHA', () => {
    assert.equal(bad.status, 400); assert.equal(bad.data.code, 'attachment_hash_mismatch');
  });
  const dir = join(root, 'modules', 'juscite.evidence.board', 'cases', created.data.id, 'evidence');
  check('failed import leaves no partial or original', () => assert.deepEqual(readdirSync(dir), []));
  const good = await call('/evidence', { caseId: created.data.id, name: '合成证据.txt', fromPath: source, expectedSha256: goodHash });
  check('stream import records actual digest and byte count', () => {
    assert.equal(good.status, 200); assert.equal(good.data.sha256, goodHash); assert.equal(good.data.size, content.length);
  });
  check('published original matches bytes', () => assert.deepEqual(readFileSync(join(dir, good.data.fileName)), content));
  const listed = await call('/evidence?caseId=case_synthetic');
  check('persisted evidence digest is visible on normal read', () => assert.equal(listed.data.evidence[0].sha256, goodHash));
  console.log(`probe-161-data-safety PASS ${checks}/${checks}`);
} finally {
  await host.disposeAll();
  rmSync(root, { recursive: true, force: true });
}
