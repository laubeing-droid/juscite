/** #164: actual workspace plugin routes, isolated owned stores, async jobs. @cat:守卫 */
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join,basename,dirname,resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from '../runtime/dist/store/db.js'
import { EventBus } from '../runtime/dist/server/events.js';
import { ApprovalGate } from '../runtime/dist/server/approval-gate.js';
import { UserInputGate } from '../runtime/dist/server/user-input-gate.js';
import { DshPluginHost } from '../runtime/dist/host/dsh/host.js';
import { AuditLedgerStore } from '../runtime/dist/modules/audit-ledger.js';
import { backupStores, runBackupWorker } from '../plugins/dsh-engine/workspace/backup.js';

const root = mkdtempSync(join(tmpdir(), 'juscite-backup-jobs-'));
process.env.JUSCITE_DATA_DIR = root;
process.env.DSH_HOME = join(root, 'dsh');
process.env.JUSCITE_DOCUMENTS_DIR = join(root, 'Documents');
for (const key of ['JUSCITE_CASES_REGISTRY_DB', 'JUSCITE_CLIENTS_BOOK_DB', 'JUSCITE_EVIDENCE_DB',
  'JUSCITE_TASKS_BOARD_DB', 'JUSCITE_SCHEDULE_BOARD_DB', 'JUSCITE_DOCUMENTS_SHELF_DB', 'JUSCITE_DOCS_DB', 'JUSCITE_CASES_DB']) {
  process.env[key] = join(root, key + '.db');
}
for (const key of ['JUSCITE_CASES_REGISTRY_ROOT', 'JUSCITE_EVIDENCE_ROOT', 'JUSCITE_RESEARCH_DIR', 'JUSCITE_CASES_DIR']) {
  process.env[key] = join(root, key);
}
// Prefer the existing development Python explicitly; no keys or real data roots.
process.env.JUSCITE_OFFICE_PYTHON = process.env.JUSCITE_TEST_PYTHON || 'py';
openStore(root).close()
const db = new DatabaseSync(join(root, 'juscite.db'));
db.exec("CREATE TABLE synthetic(id TEXT PRIMARY KEY, body TEXT); INSERT INTO synthetic VALUES('one','合成内容')");
db.close();
mkdirSync(join(root, 'modules'), { recursive: true });
const initialAudit = new AuditLedgerStore(join(root, 'modules', 'juscite.audit.ledger.db'));
initialAudit.append({ kind: 'synthetic.seed', subject: '合成案件' });
initialAudit.close();
mkdirSync(join(root, 'dsh-plugins', 'storages'), { recursive: true });
const butlerState = join(root, 'dsh-plugins', 'storages', 'butler_state.json');
writeFileSync(butlerState, JSON.stringify({ synthetic: '原管家状态' }));
mkdirSync(join(root, 'attachments'));
writeFileSync(join(root, 'attachments', '合成材料.txt'), '合成材料');
const store = {};
const bus = new EventBus(store);
const host = new DshPluginHost({ dataDir: root, store, bus,
  gate: new ApprovalGate(store, bus, { timeoutMs: 1000 }), userInputGate: new UserInputGate(),
  approvalPolicy: 'auto', registerToolNames() {}, registerToolPolicies() {} });
let checks = 0;
const check = (label, assertion) => { assertion(); checks++; console.log('PASS ' + label); };
const call = async (suffix, body) => {
  const path = '/api/juscite-workspace/backup/' + suffix;
  const route = host.connectionFetchRoutesList().find(r => r.path === path.split('?')[0]);
  assert.ok(route, suffix);
  const response = await route.fetch(new Request('http://127.0.0.1' + path,
    body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }));
  return { status: response.status, data: await response.json() };
};
const waitJob = async id => {
  const until = Date.now() + 30000;
  while (Date.now() < until) {
    const status = await call('status?job=' + id);
    if (status.data.job.status !== 'running') return status.data.job;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('synthetic backup job timeout');
};
let primary
try {
  await host.mountPackage(fileURLToPath(new URL('../plugins/dsh-engine/workspace', import.meta.url)));
  check('five backup routes plus seven configured exit and sync routes mounted', () => {
    const prefix='/api/juscite-workspace/backup/'
    const names=host.connectionFetchRoutesList().filter(r=>r.path.startsWith(prefix))
      .map(r=>r.path.slice(prefix.length)+':'+[...r.methods].sort().join(',')).sort()
    assert.deepEqual(names,['export:POST','prepare:POST','status:GET,HEAD','cancel:POST','rollback:GET,HEAD',
      'exit-config:GET,POST','exit:POST','sync/config:GET,POST','sync/list:POST','sync/upload:POST','sync/download:POST','sync/cancel:POST'].sort())
  })
  const exported = await call('export', {});
  check('export returns async 202 with job and Documents target', () => {
    assert.equal(exported.status, 202); assert.match(exported.data.job, /^backup_/);
    assert.ok(exported.data.target.startsWith(process.env.JUSCITE_DOCUMENTS_DIR));
  });
  const result = await waitJob(exported.data.job);
  check('real worker completes owned database and original backup', () => {
    assert.equal(result.status, 'completed', JSON.stringify(result)); assert.equal(result.result.files, 4);
  });
  check('job records survive read after completion', () => assert.equal((JSON.parse(readFileSync(join(root, 'backup-jobs', exported.data.job + '.json'), 'utf8'))).status, 'completed'));
  const invalid = await call('prepare', { archivePath: join(root, 'missing.zip'), mode: 'merge' });
  check('missing backup path follows request error contract', () => {
    assert.equal(invalid.status, 400); assert.equal(invalid.data.ok, false); assert.equal(invalid.data.code, 'invalid_request');
    assert.equal(invalid.data.retryable, false); assert.equal(invalid.data.action, 'check_request');
  });
  const prepared = await call('prepare', { archivePath: result.result.archive, mode: 'replace' });
  check('prepare is async and requires maintenance restart', () => assert.equal(prepared.status, 202));
  const preparation = await waitJob(prepared.data.job);
  check('prepare validates real archive and emits restore plan', () => {
    assert.equal(preparation.status, 'completed', JSON.stringify(preparation));
    assert.equal(preparation.result.restartRequired, true);
    assert.equal(JSON.parse(readFileSync(preparation.result.plan, 'utf8')).mode, 'replace');
  });
  const stopped = spawnSync(process.execPath, ['-e', ''], { windowsHide: true });
  writeFileSync(butlerState, JSON.stringify({ synthetic: '恢复前本机状态' }));
  const applied = await runBackupWorker({ operation: 'apply', stores: backupStores(root), plan: preparation.result.plan,
    rollbackDirectory: join(root, 'rollback-points'), runtimePid: stopped.pid }, { python: 'py' });
  const restoredAudit = new AuditLedgerStore(join(root, 'modules', 'juscite.audit.ledger.db'));
  try {
    check('maintenance append is accepted by the real runtime audit verifier', () => {
      assert.equal(applied.ok, true); assert.deepEqual(restoredAudit.verify(), { ok: true, count: 2 });
    });
  } finally { restoredAudit.close(); }
  check('single-file butler state restores through its existing storage path', () =>
    assert.equal(JSON.parse(readFileSync(butlerState, 'utf8')).synthetic, '原管家状态'));
  const rollbacks = await call('rollback');
  check('rollback list exposes the real retained point with keep=3', () => {
    assert.equal(rollbacks.data.keep, 3); assert.equal(rollbacks.data.items.length, 1);
  });
  const large = join(root, 'attachments', 'cancel-synthetic.bin');
  writeFileSync(large, ''); truncateSync(large, 256 * 1024 ** 2);
  const cancellable = await call('export', {});
  const cancelled = await call('cancel', { job: cancellable.data.job });
  check('cancellation targets its own worker', () => assert.equal(cancelled.status, 200));
  const cancelledJob = await waitJob(cancellable.data.job);
  check('cancelled state is observable', () => assert.equal(cancelledJob.status, 'cancelled'));
  // Wait for process exit and terminal job persistence before deleting the fixture.
  await new Promise(resolve => setTimeout(resolve, 500));
  console.log(`probe-164-backup-jobs PASS ${checks}/${checks}`);
} catch(error) {
  primary=error
  throw error
} finally {
  try {
    await host.disposeAllAsync()
    assert.equal(dirname(resolve(root)),resolve(tmpdir()))
    assert.ok(basename(root).startsWith('juscite-backup-jobs-'))
    rmSync(root,{recursive:true,force:true,maxRetries:10,retryDelay:100})
  } catch(error) {
    if(!primary)throw error
    console.error('cleanup failed',error)
  }
}
