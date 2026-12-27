import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCENARIO_TOOL_PROFILES,
  resolveToolExposureScenario,
  selectDefaultProgressiveTools,
  formatLoadToolsDescription,
  measureToolExposure,
} from '../dist/tools/scenario-tool-profiles.js';

test('resolveToolExposureScenario maps mode, hasCaseId, and isPlanMode deterministically', () => {
  assert.equal(resolveToolExposureScenario({ mode: 'agent', hasCaseId: false }), 'general');
  assert.equal(resolveToolExposureScenario({ mode: 'agent', hasCaseId: true }), 'case_bound');
  assert.equal(resolveToolExposureScenario({ mode: 'plan', hasCaseId: false }), 'plan_general');
  assert.equal(resolveToolExposureScenario({ mode: 'plan', hasCaseId: true }), 'plan_case');
  assert.equal(resolveToolExposureScenario({ mode: 'agent', hasCaseId: false, isPlanMode: true }), 'plan_general');
  assert.equal(resolveToolExposureScenario({ mode: 'agent', hasCaseId: true, isPlanMode: true }), 'plan_case');
});

test('selectDefaultProgressiveTools strictly enforces policy === auto and scenario allowlist', () => {
  const records = [
    { name: 'statute_lookup', module: 'juscite.bridge.juscite-legal', policy: 'auto' },
    { name: 'citation_verify', module: 'juscite.bridge.juscite-legal', policy: 'on-request' },
    { name: 'docx_read', module: 'juscite.bridge.juscite-docs', policy: 'never' },
    { name: 'docx_edit', module: 'juscite.bridge.juscite-docs', policy: 'auto' },
    { name: 'case_documents_list', module: 'juscite.bridge.juscite-workspace', policy: 'auto' },
    { name: 'case_file_read', module: 'juscite.bridge.juscite-workspace', policy: 'on-request' },
    { name: 'patent_search', module: 'juscite.bridge.juscite-patent', policy: 'auto' },
  ];

  const general = selectDefaultProgressiveTools(records, { mode: 'agent', hasCaseId: false });
  assert.deepEqual([...general], ['statute_lookup']);

  const caseBound = selectDefaultProgressiveTools(records, { mode: 'agent', hasCaseId: true });
  assert.deepEqual([...caseBound].sort(), ['case_documents_list', 'statute_lookup']);

  const planGeneral = selectDefaultProgressiveTools(records, { mode: 'plan', hasCaseId: false });
  assert.deepEqual([...planGeneral], ['statute_lookup']);
});

test('scenario profile hierarchy stays strictly nested and excludes mutating tools', () => {
  for (const name of SCENARIO_TOOL_PROFILES.plan_general) {
    assert.ok(SCENARIO_TOOL_PROFILES.general.has(name), `general must include ${name}`);
    assert.ok(SCENARIO_TOOL_PROFILES.plan_case.has(name), `plan_case must include ${name}`);
  }
  for (const name of SCENARIO_TOOL_PROFILES.general) {
    assert.ok(SCENARIO_TOOL_PROFILES.case_bound.has(name), `case_bound must include ${name}`);
  }
  for (const forbidden of ['case_file_read', 'docx_edit', 'docx_redact_apply', 'workspace_write', 'install_skill', 'pdf_encrypt']) {
    for (const [scenario, set] of Object.entries(SCENARIO_TOOL_PROFILES)) {
      assert.ok(!set.has(forbidden), `${scenario} must never include ${forbidden}`);
    }
  }
});

test('formatLoadToolsDescription reports loaded, partial, full, and untouched owner counts', () => {
  const owners = new Map([
    ['owner-loaded', ['a', 'b']],
    ['owner-partial', ['c', 'd', 'e']],
    ['owner-visible', ['f']],
    ['owner-hidden', ['g', 'h']],
  ]);
  const text = formatLoadToolsDescription(owners, new Set(['c', 'f']), new Set(['owner-loaded']));
  assert.match(text, /owner-loaded \(loaded, 2 tools\)/);
  assert.match(text, /owner-partial \(2 more of 3 tools\)/);
  assert.match(text, /owner-visible \(all 1 tools visible\)/);
  assert.match(text, /owner-hidden \(2 tools\)/);
});

test('measureToolExposure computes exact UTF-8 schema bytes and estimated tokens', () => {
  const decls = [
    { name: 'statute_lookup', description: '法条定位', parameters: { type: 'object', properties: { q: { type: 'string' } } } },
  ];
  const m = measureToolExposure(decls);
  assert.equal(m.toolCount, 1);
  assert.ok(m.schemaBytes > 40);
  assert.equal(m.estimatedTokens, Math.ceil(m.schemaBytes / 4));
});
