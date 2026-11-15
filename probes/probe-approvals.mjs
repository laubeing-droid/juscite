#!/usr/bin/env node
/**
 * probe-approvals - A6 named degradation guard (spec §6 / §9).
 * The runtime runs the whitelist mode (1.19.5 has no stable interactive
 * permission path): no approval events, approvals endpoints answer 501
 * not_implemented, and the degradation MUST be named in the checklist -
 * never silent. Usage: node probes/probe-approvals.mjs [--port 18907]
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const argOf = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const runtimeDist = argOf('--runtime-dist', 'runtime/dist');
const port = Number(argOf('--port', '18907'));
const TOKEN = 'probe-token-123';

const entry = join(REPO_ROOT, runtimeDist, 'cli', 'serve-entry.js');
if (!existsSync(entry)) {
  console.error(`FAIL: ${entry} not found; build first (npm run build in runtime/)`);
  process.exit(1);
}

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-probe-approvals-'));
const child = spawn(process.execPath, [entry, '--host', '127.0.0.1', '--port', String(port), '--data-dir', dataDir], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: TOKEN, JUSCITE_DELEGATE: 'stub' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let readyLine = null;
child.stdout.on('data', (d) => {
  for (const line of String(d).split('\n')) {
    if (line.startsWith('JUSCITE_READY ')) readyLine = line.slice('JUSCITE_READY '.length).trim();
  }
});
const base = `http://127.0.0.1:${port}`;
const jfetch = async (path, opts = {}) => {
  const res = await fetch(base + path, {
    ...opts,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...(opts.headers ?? {}) },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const fail = (msg) => {
  console.error('FAIL:', msg);
  child.kill('SIGKILL');
  rmSync(dataDir, { recursive: true, force: true });
  process.exit(1);
};

const t0 = Date.now();
while (!readyLine && Date.now() - t0 < 12000) await new Promise((r) => setTimeout(r, 200));
if (!readyLine) fail('no JUSCITE_READY line within 12s');

// approvals/user-inputs adjudication endpoints are named stubs (501), not 404
const approval = await jfetch('/v1/approvals/approval_probe', { method: 'POST', body: JSON.stringify({ decision: 'approve' }) });
if (approval.status !== 501 || approval.body?.code !== 'not_implemented') {
  fail(`approvals endpoint should be 501 not_implemented: ${JSON.stringify(approval)}`);
}
const userInput = await jfetch('/v1/user-inputs/ui_probe', { method: 'POST', body: JSON.stringify({ answers: {} }) });
if (userInput.status !== 501 || userInput.body?.code !== 'not_implemented') {
  fail(`user-inputs endpoint should be 501 not_implemented: ${JSON.stringify(userInput)}`);
}

// capabilities must not advertise the unimplemented features as available
const info = await jfetch('/v1/runtime/info');
if (info.status !== 200) fail(`runtime info failed: ${JSON.stringify(info)}`);
for (const key of ['memory', 'knowledge', 'attachments', 'skills', 'mcp']) {
  const cap = info.body?.capabilities?.[key];
  if (!cap || cap.status !== 'unavailable' || cap.enabled !== false) {
    fail(`capabilities.${key} should honestly report {status:'unavailable',enabled:false}, got ${JSON.stringify(cap)}`);
  }
}
if (info.body?.capabilities?.chat?.status !== 'available') fail('capabilities.chat should stay available');

// the degradation must be NAMED in the checklist (spec §6: 具名不静默)
const checklist = readFileSync(join(REPO_ROOT, 'docs', 'feature-checklist.md'), 'utf8');
const a6row = checklist.split('\n').find((l) => l.startsWith('| A6 '));
if (!a6row || !a6row.includes('映射降级：白名单模式')) {
  fail(`feature-checklist A6 row lacks the named degradation record: ${(a6row ?? '<missing>').slice(0, 120)}`);
}

child.kill('SIGTERM');
await new Promise((r) => setTimeout(r, 800));
rmSync(dataDir, { recursive: true, force: true });
console.log('PASS: probe-approvals (501 named stubs / honest capabilities / A6 whitelist-mode named record)');
process.exit(0);
