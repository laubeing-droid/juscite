#!/usr/bin/env node
/** #167 real plugin/storage/API, synthetic material only. @cat:守卫 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventBus } from '../runtime/dist/server/events.js';
import { ApprovalGate } from '../runtime/dist/server/approval-gate.js';
import { UserInputGate } from '../runtime/dist/server/user-input-gate.js';
import { DshPluginHost } from '../runtime/dist/host/dsh/host.js';
import { makeChecks } from './rig.mjs';
const { check, finish } = makeChecks();
const root = mkdtempSync(join(tmpdir(), 'juscite-167-'));
process.env.JUSCITE_DATA_DIR = root;
process.env.JUSCITE_CASES_DIR = join(root, 'engine');
Object.assign(process.env, { JUSCITE_CASES_REGISTRY_DB: join(root,'modules/juscite.cases.registry.db'), JUSCITE_CASES_REGISTRY_ROOT: join(root,'files'), JUSCITE_CLIENTS_BOOK_DB: join(root,'modules/juscite.clients.book.db'), JUSCITE_EVIDENCE_DB: join(root,'modules/juscite.evidence.board.db'), JUSCITE_EVIDENCE_ROOT: join(root,'evidence') });
const store = {}, bus = new EventBus(store);
const host = new DshPluginHost({ dataDir: root, store, bus, gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto' });
const call = async (path, body) => {
  const route = host.connectionFetchResolve('/api/juscite-cases' + path.split('?')[0]);
  assert.ok(route, path);
  const response = await route.fetch(new Request('http://127.0.0.1/api/juscite-cases' + path,
    body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }));
  return { status: response.status, data: await response.json() };
};
const input = { title: '合成案件甲', party: '合成委托方甲', opponent: '合成对方乙', caseNo: '(2026)示民初1号', owner: '合成律师',
  case_type: 'civil_first', cause: '合成争议', court: '合成法院', our_role: '原告代理人', amount_cents: 50_000_000,
  opened_on: '2026-12-04', closed_on: '', case_status: 'draft' };
try {
  const mounted = await host.mountPackage(fileURLToPath(new URL('../plugins/dsh-engine/cases', import.meta.url)));
  check('mount', 'existing cases package mounts', mounted[0]?.status === 'started', mounted[0]?.reason);
  const meta = await call('/workbench/meta');
  check('procedures', '13 procedure checklists, no automatic legal deadline claim', Object.keys(meta.data.procedures).length === 13 && meta.data.automaticLegalDeadlines === false);
  const created = await call('/workbench/save', input);
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const first = created.data.case;
  check('create', 'normal plugin API saves all case fields and integer cents', first.amount_cents === 50_000_000 && first.court === input.court && first.caseNo === input.caseNo && first.our_role === input.our_role && first.revision === 1);
  check('nodes', '23 unique work nodes in order, with no invented due dates', created.data.nodes.length === 23 && new Set(created.data.nodes.map((r) => r.id)).size === 23 && created.data.nodes.every((r) => r.dueDate === null) && created.data.nodes[0].name === '收案核对');
  check('parties', 'primary and opposing parties enter the existing party table', created.data.parties.some((r) => r.name === input.party && r.role === 'CLIENT') && created.data.parties.some((r) => r.name === input.opponent && r.role === 'OPPOSING_PARTY'));
  const update = await call('/workbench/save', { ...input, id: first.id, expectedRevision: 1, title: '合成案件修订' });
  check('revision', 'edit advances server revision exactly once', update.data.case.revision === 2 && update.data.nodes.length === 23);
  const dbPath = join(root, 'modules/juscite.cases.registry.db');
  const before = (await call('/workbench/case?id=' + first.id)).data;
  const stale = await call('/workbench/save', { ...input, id: first.id, expectedRevision: 1, case_status: 'active' });
  const after = (await call('/workbench/case?id=' + first.id)).data;
  check('stale', 'stale edit returns exact conflict without changing case or nodes', stale.status === 409 && stale.data.conflict.current === 2 && stale.data.conflict.submitted === 1 && JSON.stringify(before) === JSON.stringify(after));
  for (const [key, value] of [['title', ''], ['case_type', '__proto__'], ['amount_cents', 1.5], ['opened_on', '2026-02-30'], ['case_status', 'bogus']]) {
    const r = await call('/workbench/save', { ...input, [key]: value });
    check('invalid-' + key, 'invalid required/enum/money/date input rejected', r.status === 400);
  }
  const listBefore = await call('/workbench/cases');
  const conflict = await call('/workbench/save', { ...input, title: '冲突收案', party: '合成委托方丙', opponent: input.party, case_status: 'active' });
  const listAfter = await call('/workbench/cases');
  check('conflict-gate', 'known client on the opposing side blocks intake with no new case', conflict.status === 409 && conflict.data.check && listBefore.data.count === listAfter.data.count);
  const reviewed = await call('/workbench/save', { ...input, title: '人工复核合成收案', party: '合成委托方丙', opponent: input.party, case_status: 'active', conflictReviewed: true, conflictReason: '合成测试：已核实同名不同主体' });
  check('human-decision', 'explicit professional decision can be recorded, never inferred', reviewed.status === 200 && reviewed.data.case.case_status === 'active');
  const second = reviewed.data.case.id;
  const stageId = created.data.nodes[0].id;
  const wrongComplete = await call('/stages/complete', { caseId: second, stageId });
  const wrongDate = await call('/stages/date', { caseId: second, stageId, dueDate: '2026-12-06' });
  check('node-isolation', 'other case cannot complete or date the first case node', wrongComplete.status === 404 && wrongDate.status === 404);
  const badDate = await call('/stages/date', { caseId: first.id, stageId, dueDate: '2026-02-30' });
  const setDate = await call('/stages/date', { caseId: first.id, stageId, dueDate: '2026-12-06' });
  const clearDate = await call('/stages/date', { caseId: first.id, stageId, dueDate: null });
  check('node-date', 'real date is required and an entered date can be cleared', badDate.status === 400 && setDate.data.dueDate === '2026-12-06' && clearDate.data.dueDate === null);
  await call('/stages/complete', { caseId: first.id, stageId });
  const changed = await call('/workbench/save', { ...input, id: first.id, expectedRevision: 2, case_type: 'civil_second', party: '更正合成委托方', opponent: '更正合成对方' });
  check('procedure-history', 'procedure change preserves completed nodes and adds its checklist', changed.status === 200 && changed.data.nodes.length === 46 && changed.data.nodes.find(row => row.id === stageId).status === 'done');
  check('party-edit', 'editing primary fields updates their existing party records', changed.data.parties.length === 2 && changed.data.parties.some(row => row.name === '更正合成委托方' && row.role === 'CLIENT') && !changed.data.parties.some(row => row.name === input.party));
  const benignActiveEdit = await call('/workbench/save', { ...input, title: '人工复核合成收案更名', party: '合成委托方丙', opponent: input.party, case_status: 'active', id: second, expectedRevision: reviewed.data.case.revision });
  check('intake-preserved', 'unchanged intake parties retain the recorded professional review during ordinary edits', benignActiveEdit.status === 200);
  await call('/notes/add', { caseId: first.id, body: '仅属于案件甲的合成笔记' });
  const isolated = await call('/workbench/case?id=' + second);
  check('isolation', 'other case never receives the first case note', isolated.data.notes.length === 0);
  for (const key of Object.keys(meta.data.procedures).filter((k) => k !== 'civil_first')) {
    const r = await call('/workbench/save', { ...input, title: '合成' + key, case_type: key });
    assert.equal(r.status, 200, key); assert.equal(r.data.nodes.length, 23, key);
  }
  check('all-procedures', 'all 13 supported templates save 23 work nodes', true);
  const filtered = await call('/workbench/cases?q=' + encodeURIComponent('合成法院') + '&status=draft');
  check('filter', 'court search and status filter compose', filtered.data.cases.length >= 13 && filtered.data.cases.every((r) => r.case_status === 'draft' && r.court === input.court));
  check('client', 'package publishes its application client bundle', host.clientBundles().some((r) => r.plugin === '@juscite/dsh-cases'));
  check('same-store', 'existing registry DB is the owning store', readFileSync(dbPath).subarray(0, 15).toString() === 'SQLite format 3');
} finally { host.disposeAll(); assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep + 'juscite-167-')); rmSync(root, { recursive: true, force: true }); }
process.exitCode = finish('PROBE-167');
