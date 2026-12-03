#!/usr/bin/env node
/** #138 professional profile through real plugin APIs and document rendering. @cat:守卫 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventBus } from '../runtime/dist/server/events.js';
import { ApprovalGate } from '../runtime/dist/server/approval-gate.js';
import { UserInputGate } from '../runtime/dist/server/user-input-gate.js';
import { DshPluginHost } from '../runtime/dist/host/dsh/host.js';
import { backupStores } from '../plugins/dsh-engine/workspace/backup.js';
import { readProfessionalProfile } from '../plugins/dsh-engine/workspace/profile.js';
import { makeChecks } from './rig.mjs';
const { check, finish } = makeChecks();
const root = mkdtempSync(join(tmpdir(), 'juscite-138-'));
process.env.JUSCITE_DATA_DIR = root;
process.env.JUSCITE_DOCS_DB = join(root, 'docs.db');
const store = {}, bus = new EventBus(store);
const host = new DshPluginHost({ dataDir: root, store, bus, gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto' });
async function call(path, body) {
  const route = host.connectionFetchResolve(path);
  assert.ok(route, path);
  const response = await route.fetch(new Request('http://127.0.0.1' + path, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }));
  return { status: response.status, data: await response.json() };
}
const profilePath = '/api/juscite-workspace/profile';
const profile = { name: '合成律师甲', role: '执业律师', firm: '合成律所', license: '合成证号001', phone: '', city: '合成城市', email: '', wechat: '' };
try {
  for (const pkg of ['workspace', 'docs']) {
    const result = await host.mountPackage(fileURLToPath(new URL('../plugins/dsh-engine/' + pkg, import.meta.url)));
    check('mount-' + pkg, 'real owning package mounts', result[0]?.status === 'started', result[0]?.reason);
  }
  const initial = await call(profilePath);
  check('empty', 'new profile is incomplete with five role choices', initial.data.complete === false && initial.data.roles.length === 5);
  const saved = await call(profilePath, { ...profile, apiKey: 'synthetic-field-must-not-persist' });
  check('save', 'core identity fields complete the profile', saved.status === 200 && saved.data.complete === true);
  const serialized = readFileSync(join(root, 'modules/juscite.profile.json'), 'utf8');
  check('closed-fields', 'unrelated credential or arbitrary fields never persist', !serialized.includes('apiKey') && !serialized.includes('synthetic-field'));
  const template = await call('/api/juscite-docs/templates/create', { name: '合成落款模板', kind: '函件', body: '{{律师姓名}}\n{{律师身份}}\n{{律师事务所}}\n{{执业证号}}\n落款：{{落款}}' });
  const render = () => call('/api/juscite-docs/render', { templateId: template.data.template.id, vars: {} });
  const first = await render();
  check('template-signature', 'latest profile supplies both placeholders and document signature', first.data.missing.length === 0 && first.data.content.includes('合成律所　执业律师　合成律师甲'));
  await call(profilePath, { ...profile, role: '实习律师', name: '合成律师乙' });
  const second = await render();
  check('live-profile', 'a subsequent render reads updated identity without restarting', second.data.content.includes('合成律所　实习律师　合成律师乙') && !second.data.content.includes('合成律师甲'));
  const override = await call('/api/juscite-docs/render', { templateId: template.data.template.id, vars: { 律师姓名: '该文书明确指定姓名' } });
  check('explicit-override', 'an explicit document field takes precedence', override.data.content.startsWith('该文书明确指定姓名'));
  const incomplete = await call(profilePath, { ...profile, name: '' });
  check('badge', 'clearing a required field immediately marks incomplete', incomplete.data.complete === false);
  const missing = await render();
  check('missing', 'missing identity is left for review, never fabricated', missing.data.missing.includes('律师姓名') && missing.data.content.includes('{{律师姓名}}'));
  const rejected = await call(profilePath, { ...profile, role: '__proto__' });
  check('bad-role', 'invalid identity enum rejected without changing the saved profile', rejected.status === 400 && readProfessionalProfile().profile.name === '');
  const reloaded = readProfessionalProfile(root);
  check('reopen', 'saved fields and fixed consumption mappings survive reopening', reloaded.profile.firm === profile.firm && Object.keys(reloaded.contexts).length === 3);
  check('backup-scope', 'profile and calculation history use owned backup paths', backupStores(root)['professional-profile'].path === join(root, 'modules/juscite.profile.json') && backupStores(root)['calculations-db'].kind === 'database');
  check('client', 'existing package exposes settings client bundle', host.clientBundles().some(row => row.plugin === '@juscite/dsh-workspace'));
} finally {
  host.disposeAll(); assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep + 'juscite-138-')); rmSync(root, { recursive: true, force: true });
}
process.exitCode = finish('PROBE-138');
