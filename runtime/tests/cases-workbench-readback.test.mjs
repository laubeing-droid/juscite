import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from '../dist/store/db.js';
import { EventBus } from '../dist/server/events.js';
import { ApprovalGate } from '../dist/server/approval-gate.js';
import { UserInputGate } from '../dist/server/user-input-gate.js';
import { DshPluginHost } from '../dist/host/dsh/host.js';
import { TurnManager } from '../dist/delegate/turn-manager.js';
import { createHttpServer } from '../dist/server/http-server.js';
import { resolveModelCatalog } from '../dist/server/model-face.js';

const CASES_PLUGIN_DIR = fileURLToPath(new URL('../../plugins/dsh-engine/cases', import.meta.url));

function makePayload(index) {
  return {
    title: `合成快速读回案-${index}`,
    party: `合成委托人-${index}`,
    opponent: `合成对方-${index}`,
    caseNo: `(2026)合民初${100 + index}号`,
    owner: '合成主办律师',
    case_type: 'civil_first',
    cause: '合成合同纠纷',
    court: '合成基层法院',
    our_role: '原告代理人',
    amount_cents: 1_000_000 + index * 10_000,
    opened_on: '2026-12-20',
    closed_on: '',
    case_status: 'draft',
  };
}

test('#227: 10/10 rapid save-case -> immediate GET /workbench/cases readback meets p95 < 2s with zero timeouts', async () => {
  const root = mkdtempSync(join(tmpdir(), 'juscite-227-'));
  const prevEnv = {
    JUSCITE_DATA_DIR: process.env.JUSCITE_DATA_DIR,
    JUSCITE_CASES_DIR: process.env.JUSCITE_CASES_DIR,
    JUSCITE_CASES_REGISTRY_DB: process.env.JUSCITE_CASES_REGISTRY_DB,
    JUSCITE_CASES_REGISTRY_ROOT: process.env.JUSCITE_CASES_REGISTRY_ROOT,
    JUSCITE_CLIENTS_BOOK_DB: process.env.JUSCITE_CLIENTS_BOOK_DB,
    JUSCITE_EVIDENCE_DB: process.env.JUSCITE_EVIDENCE_DB,
    JUSCITE_EVIDENCE_ROOT: process.env.JUSCITE_EVIDENCE_ROOT,
  };
  const casesDbPath = join(root, 'modules', 'juscite.cases.registry.db');
  Object.assign(process.env, {
    JUSCITE_DATA_DIR: root,
    JUSCITE_CASES_DIR: join(root, 'engine'),
    JUSCITE_CASES_REGISTRY_DB: casesDbPath,
    JUSCITE_CASES_REGISTRY_ROOT: join(root, 'files'),
    JUSCITE_CLIENTS_BOOK_DB: join(root, 'modules', 'juscite.clients.book.db'),
    JUSCITE_EVIDENCE_DB: join(root, 'modules', 'juscite.evidence.board.db'),
    JUSCITE_EVIDENCE_ROOT: join(root, 'evidence'),
  });

  const store = openStore(root);
  const bus = new EventBus(store);
  const gate = new ApprovalGate(store, bus, { timeoutMs: 30_000 });
  const userInputGate = new UserInputGate();
  const host = new DshPluginHost({ dataDir: root, store, bus, gate, userInputGate, approvalPolicy: 'auto' });
  const turns = new TurnManager(store, bus, { name: 'noop', execute: async () => {}, abort: async () => {} }, 'auto');
  const token = 'test-227-token';
  const server = createHttpServer({
    config: { host: '127.0.0.1', port: 0, dataDir: root, insecure: false, token, startedAt: new Date() },
    store, bus, turns, gate, userInputGate, servedModel: 'synthetic-model', modelCatalog: resolveModelCatalog('synthetic-model'),
    dshPluginApi: {
      setToolAudit: (a) => host.setToolAudit(a),
      auditResponse: (p, o) => host.auditResponse(p, o),
      connectionResolve: (p) => host.connectionFetchResolve(p),
      requestRejection: (h) => host.connectionRequestRejection(h),
      webServerResolve: (m, p) => host.webServerResolve(m, p),
      toolCatalogRecords: () => host.dshToolCatalogRecords(),
      runTool: (t, a, j) => host.runPluginTool(t, a, j),
    },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

  try {
    const mounted = await host.mountPackage(CASES_PLUGIN_DIR);
    assert.equal(mounted[0]?.status, 'started', mounted[0]?.reason);

    const readLatencies = [];
    for (let i = 0; i < 10; i += 1) {
      const saveRes = await fetch(`http://127.0.0.1:${port}/v1/dsh/plugin-api/api/juscite-cases/workbench/save`, {
        method: 'POST', headers, body: JSON.stringify(makePayload(i)),
      });
      assert.equal(saveRes.status, 200);
      const saved = await saveRes.json();
      assert.ok(saved.case?.id, `save ${i} returned case.id`);

      const tRead = Date.now();
      const [readRes, pagedRes] = await Promise.all([
        fetch(`http://127.0.0.1:${port}/v1/dsh/plugin-api/api/juscite-cases/workbench/cases`, {
          method: 'GET', headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(2000),
        }),
        fetch(`http://127.0.0.1:${port}/v1/dsh/plugin-api/api/juscite-cases/workbench/cases?page=1&pageSize=20`, {
          method: 'GET', headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(2000),
        }),
      ]);
      const elapsed = Date.now() - tRead;
      readLatencies.push(elapsed);

      assert.equal(readRes.status, 200);
      assert.equal(pagedRes.status, 200);
      assert.ok(Number(readRes.headers.get('content-length')) > 0, 'buffered plugin response carries explicit content-length');
      const listed = await readRes.json();
      assert.ok(listed.cases.some((c) => c.id === saved.case.id), `readback ${i} includes saved case ${saved.case.id}`);
      const paged = await pagedRes.json();
      assert.equal(paged.total, i + 1);
    }

    readLatencies.sort((a, b) => a - b);
    const p95 = readLatencies[Math.min(readLatencies.length - 1, Math.ceil(readLatencies.length * 0.95) - 1)];
    assert.equal(readLatencies.length, 10);
    assert.ok(p95 < 2000, `readback p95=${p95}ms must be < 2000ms (all=${JSON.stringify(readLatencies)})`);

    const inspect = new DatabaseSync(casesDbPath);
    try {
      const journal = inspect.prepare('PRAGMA journal_mode').get();
      assert.equal(String(journal.journal_mode).toLowerCase(), 'wal');
      const idx = inspect.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_case_stage_events_status'").get();
      assert.ok(idx, 'performance index on case_stage_events(status, case_id) exists');
    } finally {
      inspect.close();
    }
  } finally {
    server.closeAllConnections?.();
    server.close();
    await host.disposeAllAsync();
    try { store.close(); } catch { /* ignore */ }
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* Windows SQLite handle release */ }
  }
});
