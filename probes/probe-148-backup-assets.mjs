/** #148/#164 actual skills + KS owners publish storage without credentials. @cat:守卫 */
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventBus } from '../runtime/dist/server/events.js';
import { ApprovalGate } from '../runtime/dist/server/approval-gate.js';
import { UserInputGate } from '../runtime/dist/server/user-input-gate.js';
import { DshPluginHost } from '../runtime/dist/host/dsh/host.js';
import { collectBackupAssets, runBackupWorker, sanitizeBackupConfiguration, readRestoredConfiguration } from '../plugins/dsh-engine/workspace/backup.js';
import { readZipEntries } from '../plugins/dsh-engine/skills/zip.mjs';

const root = mkdtempSync(join(tmpdir(), 'juscite-backup-assets-'));
const repo = fileURLToPath(new URL('../', import.meta.url));
process.env.JUSCITE_DATA_DIR = root;
process.env.DSH_HOME = join(root, 'dsh');
process.env.JUSCITE_VIZ_DIR = join(root, 'explicit-diagram-artifacts');
for (const key of ['JUSCITE_SKILLS_DIR', 'JUSCITE_SKILL_MARKET', 'JUSCITE_SKILL_TRASH',
  'JUSCITE_USER_SKILL_ROOT', 'JUSCITE_SKILLS_CUSTOM_ROOT', 'JUSCITE_SKILLS_TRASH_ROOT']) process.env[key] = join(root, key);
process.env.JUSCITE_SKILL_ROOTS = join(root, 'discovery');
process.env.JUSCITE_NATIVE_SKILL_ROOTS = process.env.JUSCITE_SKILL_ROOTS;
process.env.KNOWLEDGE_SERVICE_KEY = '';
process.env.KNOWLEDGE_TELEMETRY_ENABLED = 'false';
const customData = join(root, 'explicit-KS-data');
const customDb = join(root, 'explicit-KS-metadata.db');
const syntheticSecret = 'SYNTHETIC-CONFIG-CREDENTIAL-NEVER-EXPORTED';
const manifestPath = join(root, 'active-plugins.json');
const privateVault = join(root, 'attachments', 'synthetic-private-vault'), rulesFile = join(privateVault, 'rules.json');
writeFileSync(manifestPath, JSON.stringify({ version: 1, plugins: [
  { source: join(repo, 'plugins/dsh-engine/workspace'), config: { documentReview: { vaultDir: privateVault, rulesFile } } },
  { source: join(repo, 'plugins/dsh-engine/cases') },
  { source: join(repo, 'plugins/dsh-engine/skills'), config: { customRoot: join(root, 'row-custom-root'), trashRoot: join(root, 'row-trash-root') } },
  { source: join(repo, 'plugins/dsh-engine/knowledge'), config: { dataDir: customData, dbPath: customDb,
    llm: { apiKey: syntheticSecret, baseUrl: 'http://127.0.0.1:1', model: 'synthetic', protocol: 'openai' } } },
] }));
const store = {};
const bus = new EventBus(store);
const host = new DshPluginHost({ dataDir: root, store, bus,
  gate: new ApprovalGate(store, bus, { timeoutMs: 1000 }), userInputGate: new UserInputGate(),
  approvalPolicy: 'auto', registerToolNames() {}, registerToolPolicies() {} });
let checks = 0;
const check = (label, assertion) => { assertion(); checks++; console.log('PASS ' + label); };
const requestOwner = async path => {
  const route = host.connectionFetchRoutesList().find(r => r.path === path);
  assert.ok(route, path);
  const response = await route.fetch(new Request('http://127.0.0.1' + path));
  assert.equal(response.status, 200);
  return response.json();
};
try {
  const mounted = await host.mountFromManifest(manifestPath);
  check('real skills and knowledge owners mount', () => {
    assert.equal(mounted.failed.length, 0, JSON.stringify(mounted.failed)); assert.equal(mounted.started.length, 4);
  });
  const skillScope = await requestOwner('/api/juscite-skills-catalog/backup-scope');
  const vizScope = await requestOwner('/api/juscite-viz/backup-scope');
  const diagramInput = join(vizScope.artifactsDir, 'timeline-12345678.input.json');
  mkdirSync(vizScope.artifactsDir, { recursive: true });
  writeFileSync(diagramInput, JSON.stringify({ title: '合成图件输入与来源' }));
  check('skills scope consumes actual row config and existing env roots', () => {
    assert.equal(skillScope.directories.custom, join(root, 'row-custom-root'));
    assert.equal(skillScope.directories.installed, process.env.JUSCITE_SKILLS_DIR);
  });
  const knowledgeScope = await requestOwner('/api/juscite-knowledge/backup-scope');
  const privacyScope = await requestOwner('/api/juscite-workspace/privacy/backup-scope');
  mkdirSync(privateVault, { recursive: true });
  writeFileSync(rulesFile, '{"syntheticRuleBackup":true}');
  writeFileSync(join(privateVault, 'private-engine-marker.txt'), 'SYNTHETIC-INDEPENDENT-VAULT-NEVER-ARCHIVE');
  mkdirSync(privacyScope.directories['privacy-source-files'].path, { recursive: true });
  writeFileSync(join(privacyScope.directories['privacy-source-files'].path, 'synthetic-owned-source.txt'), '合成归属源文件');
  mkdirSync(privacyScope.directories['compliance-tasks'].path, { recursive: true });
  writeFileSync(join(privacyScope.directories['compliance-tasks'].path, 'synthetic-owned-task.json'), '{"syntheticTask":true}');
  check('KS scope reports explicit active dataDir and dbPath', () => {
    assert.equal(knowledgeScope.dataDir, customData); assert.equal(knowledgeScope.dbPath, customDb);
    assert.ok(Number.isInteger(knowledgeScope.pid));
  });
  check('owner projections contain no LLM keys or model settings', () => {
    assert.ok(!JSON.stringify(knowledgeScope).includes(syntheticSecret)); assert.equal(knowledgeScope.llm, undefined);
  });
  const skillFile = join(skillScope.directories.custom, 'synthetic', 'SKILL.md');
  mkdirSync(resolve(skillFile, '..'), { recursive: true });
  writeFileSync(skillFile, '---\nname: synthetic\n---\n合成自定义技能');
  const stores = await collectBackupAssets({ dataDir: root, manifestPath, requestOwner,
    shellSettingsSnapshot: { theme: 'dark', tokenEconomyMode: true, provider: { apiKey: syntheticSecret,
      baseUrl: 'https://synthetic-user:synthetic-password@example.invalid/v1?api_key=synthetic-query-key' } } });
  check('asset map uses owner paths instead of guessed defaults', () => {
    assert.equal(stores['knowledge-db'].path, customDb); assert.equal(stores['skills-custom'].path, join(root, 'row-custom-root'));
    assert.equal(stores['viz-artifacts'].path, process.env.JUSCITE_VIZ_DIR);
  });
  check('privacy asset map consumes the actual owner scope and excludes the nested independent vault', () => {
    assert.equal(stores['privacy-vault'].path, privacyScope.databases['privacy-vault'].path);
    assert.equal(stores['privacy-sources'].path, privacyScope.databases['privacy-sources'].path);
    assert.equal(stores['privacy-global-rules'].path, rulesFile);
    assert.ok(stores.attachments.exclude.includes('synthetic-private-vault'));
  });
  check('plugin and shell snapshots exclude credential fields and URL secrets', () => {
    const serialized = JSON.stringify([stores['plugin-configuration'], stores['shell-settings']]);
    assert.ok(!serialized.includes(syntheticSecret)); assert.ok(!serialized.includes('synthetic-password'));
    assert.ok(!serialized.includes('synthetic-query-key')); assert.equal(stores['shell-settings'].value.tokenEconomyMode, true);
  });
  const exported = await runBackupWorker({ operation: 'export', stores, target: join(root, 'export') }, { python: 'py' });
  const entries = readZipEntries(readFileSync(exported.archive));
  check('real owned assets include custom skill and both configuration snapshots', () => {
    assert.ok(entries.some(entry => entry.name.endsWith('/synthetic/SKILL.md')));
    assert.ok(entries.some(entry => entry.name.endsWith('/timeline-12345678.input.json') && entry.data.includes(Buffer.from('合成图件输入与来源'))));
    assert.equal(entries.filter(entry => entry.name.endsWith('/snapshot.json')).length, 2);
  });
  check('no synthetic configuration credential appears in any archived plaintext member', () => {
    assert.ok(entries.every(entry => !entry.data.includes(Buffer.from(syntheticSecret))));
  });
  check('actual ZIP includes owned privacy state, source files, compliance tasks and only the explicit global rule file', () => {
    for (const name of ['privacy-vault/data.db', 'privacy-sources/data.db', 'privacy-global-rules/rules.json', 'privacy-source-files/synthetic-owned-source.txt', 'compliance-tasks/synthetic-owned-task.json']) assert.ok(entries.some(entry => entry.name === 'stores/' + name), name);
    assert.ok(entries.every(entry => !entry.data.includes(Buffer.from('SYNTHETIC-INDEPENDENT-VAULT-NEVER-ARCHIVE'))));
  });
  const publicConfig = join(root, 'restored-public.json');
  writeFileSync(publicConfig, JSON.stringify({ theme: 'light', provider: { apiKey: syntheticSecret } }));
  check('restored public configuration is sanitized again before owner setters', () =>
    assert.deepEqual(readRestoredConfiguration({ restoreKey: 'shell-settings', mode: 'replace', path: publicConfig }).value,
      { theme: 'light', provider: {} }));
  check('non-secret mode fields survive sanitization', () =>
    assert.deepEqual(sanitizeBackupConfiguration({ tokenEconomyMode: false, authorization: 'synthetic' }), { tokenEconomyMode: false }));
  console.log(`probe-148-backup-assets PASS ${checks}/${checks}`);
} finally {
  await host.disposeAllAsync();
  // KS may need its existing stop grace to release native Windows DB handles.
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}
