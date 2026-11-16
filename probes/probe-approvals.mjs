#!/usr/bin/env node
/**
 * probe-approvals - A6 guard (spec §6 / §9).
 * FLIPPED 2026-11-15 (B2/A6 审批交互完整版): the adjudication endpoint is a
 * REAL implementation now (gate + delegate permission interception) - this
 * probe asserts the real endpoint face (unknown id -> 404 not_found, invalid
 * body -> 400 validation_error; never a 501/404-less stub) and keeps:
 *  - user-inputs endpoints REAL too (B2/A7 landed 2026-11-15 - unknown id
 *    answers 404; the full questions chain lives in
 *    probes/probe-b2-a7-questions.mjs);
 *  - capabilities honesty (memory/knowledge/attachments/mcp unavailable;
 *    skills flipped to the REAL available face 2026-11-16, D2/ROADMAP B4);
 *  - the checklist A6 row still NAMES the whitelist mode (SPEC §6 口径: the
 *    whitelist stays as the "approval not configured" fallback).
 * The full allow/deny/timeout chain lives in probe-b2-a6-approval.mjs.
 * Usage: node probes/probe-approvals.mjs [--port 18907]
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
  // best-effort: sqlite handle release can lag the kill on Windows (EPERM) -
  // the temp dir is disposable and the exit code must stay the FAIL signal
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* disposable */ }
  process.exit(1);
};

const t0 = Date.now();
while (!readyLine && Date.now() - t0 < 12000) await new Promise((r) => setTimeout(r, 200));
if (!readyLine) fail('no JUSCITE_READY line within 12s');

// adjudication endpoint is REAL: unknown id answers the original 404 face
// (pre-flip this was the 501 named stub - a 501/404-less response is a regression)
const unknown = await jfetch('/v1/approvals/appr_probe_none', { method: 'POST', body: JSON.stringify({ decision: 'allow' }) });
if (unknown.status !== 404 || unknown.body?.code !== 'not_found' || !/approval not found/.test(String(unknown.body?.message))) {
  fail(`approvals endpoint should answer 404 not_found for unknown id: ${JSON.stringify(unknown)}`);
}
// invalid body -> 400 validation_error (original zod face; validated before existence)
const badBody = await jfetch('/v1/approvals/appr_probe_none', { method: 'POST', body: JSON.stringify({ decision: 'approve' }) });
if (badBody.status !== 400 || badBody.body?.code !== 'validation_error') {
  fail(`invalid approval body should be 400 validation_error: ${JSON.stringify(badBody)}`);
}
const noBody = await jfetch('/v1/approvals/appr_probe_none', { method: 'POST' });
if (noBody.status !== 400 || noBody.body?.code !== 'validation_error') {
  fail(`missing approval body should be 400 validation_error: ${JSON.stringify(noBody)}`);
}

// user-inputs adjudication is REAL (B2/A7 landed 2026-11-15): unknown id
// answers 404 not_found; a 501 here means the questions chain regressed to a
// stub. Body validated first - {answers:{}} (object, not array) is a 400
// validation_error even for an unknown id (original zod face, same order as
// the approvals route)
const uiBad = await jfetch('/v1/user-inputs/ui_probe', { method: 'POST', body: JSON.stringify({ answers: {} }) });
if (uiBad.status !== 400 || uiBad.body?.code !== 'validation_error') {
  fail(`user-inputs invalid body should be 400 validation_error: ${JSON.stringify(uiBad)}`);
}
const uiUnknown = await jfetch('/v1/user-inputs/ui_probe', { method: 'POST', body: JSON.stringify({ cancelled: true }) });
if (uiUnknown.status !== 404 || uiUnknown.body?.code !== 'not_found') {
  fail(`user-inputs endpoint should answer 404 not_found for unknown id: ${JSON.stringify(uiUnknown)}`);
}

// capabilities must not advertise the unimplemented features as available.
// D2 flip (ROADMAP B4, 2026-11-16): skills graduated to the REAL face - it now
// reports the original skillsCapabilityState shape (available when the
// resources/skills tree is discovered; guarded by probes/probe-b4-d2-skills.mjs)
// and moved out of the unavailable loop below.
// C2 flip (ROADMAP B5, 2026-11-16): knowledge graduated to the REAL face too -
// available when the store is enabled (guarded by
// probes/probe-b5-c2-knowledge.mjs); it moves out of the unavailable loop as
// well, with its own graduation assertion right below.
// C1 flip (ROADMAP B5, 2026-11-16): memory graduated to the REAL face as well
// (five /v1/memory/* routes; guarded by probes/probe-b5-c1-memory.mjs) - it
// leaves the unavailable loop too, with its own graduation assertion below.
// C4 flip (ROADMAP B6, 2026-11-16): attachments graduated to the REAL face
// (five routes + real turn channels; guarded by
// probes/probe-b6-c4-attachments.mjs) - it leaves the unavailable loop too,
// with its own graduation assertion below.
const info = await jfetch('/v1/runtime/info');
if (info.status !== 200) fail(`runtime info failed: ${JSON.stringify(info)}`);
// D2 catalog deep-scan (91+ skills) is async on the runtime side: under a cold
// start the first /v1/runtime/info can read "still loading". Poll briefly for
// the real face before asserting (B8 gate node-v26 observation, 2026-11-17)
// - the assertion itself stays exact, only the readiness window is bounded.
const skillsReady = async (ms = 30_000) => {
  const deadline = Date.now() + ms;
  for (;;) {
    const r = await jfetch('/v1/runtime/info');
    const cap = r.body?.capabilities?.skills;
    if (cap?.status === 'available' && cap.available === true && (cap.discoveredSkills ?? 0) >= 91) return r;
    if (Date.now() > deadline) return r;
    await new Promise((res) => setTimeout(res, 500));
  }
};
if (info.body?.capabilities?.skills?.status !== 'available') {
  const r2 = await skillsReady();
  if (r2.status === 200) { info.body = r2.body; }
}
for (const key of ['mcp']) {
  const cap = info.body?.capabilities?.[key];
  if (!cap || cap.status !== 'unavailable' || cap.enabled !== false) {
    fail(`capabilities.${key} should honestly report {status:'unavailable',enabled:false}, got ${JSON.stringify(cap)}`);
  }
}
const knowledgeCap = info.body?.capabilities?.knowledge;
if (!knowledgeCap || knowledgeCap.status !== 'available' || knowledgeCap.enabled !== true || knowledgeCap.available !== true) {
  fail(`capabilities.knowledge should report the real C2 face {status:'available',enabled:true,available:true}, got ${JSON.stringify(knowledgeCap)}`);
}
const memoryCap = info.body?.capabilities?.memory;
if (!memoryCap || memoryCap.status !== 'available' || memoryCap.enabled !== true || memoryCap.available !== true
  || JSON.stringify(memoryCap.scopes) !== JSON.stringify(['user', 'workspace', 'project']) || memoryCap.maxInjectedRecords !== 8) {
  fail(`capabilities.memory should report the real C1 face {status:'available',enabled:true,available:true,scopes,maxInjectedRecords:8}, got ${JSON.stringify(memoryCap)}`);
}
const attachCap = info.body?.capabilities?.attachments;
if (!attachCap || attachCap.status !== 'available' || attachCap.enabled !== true || attachCap.available !== true
  || attachCap.maxImageBytes !== 5 * 1024 * 1024 || attachCap.textFallbackPreferredMimeType !== 'image/webp') {
  fail(`capabilities.attachments should report the real C4 face {status:'available',enabled:true,available:true,maxImageBytes,textFallbackPreferredMimeType}, got ${JSON.stringify(attachCap)}`);
}
const skillsCap = info.body?.capabilities?.skills;
if (!skillsCap || skillsCap.status !== 'available' || skillsCap.enabled !== true || skillsCap.available !== true
  || !(skillsCap.configuredRoots >= 1) || !(skillsCap.discoveredSkills >= 91)) {
  fail(`capabilities.skills should report the real D2 face {status:'available',configuredRoots,discoveredSkills>=91}, got ${JSON.stringify(skillsCap)}`);
}
if (info.body?.capabilities?.chat?.status !== 'available') fail('capabilities.chat should stay available');
if (info.body?.approvalPolicy !== 'auto') {
  fail(`unconfigured approval policy must report the whitelist fallback 'auto': ${JSON.stringify(info.body?.approvalPolicy)}`);
}

// the whitelist fallback mode must stay NAMED in the checklist (spec §6: 具名
// 不静默 - the whitelist is the "approval not configured" 兜底, so the A6 row
// keeps naming it whichever wording the ledger uses)
const checklist = readFileSync(join(REPO_ROOT, 'docs', 'feature-checklist.md'), 'utf8');
const a6row = checklist.split('\n').find((l) => l.startsWith('| A6 '));
if (!a6row || !/白名单/.test(a6row)) {
  fail(`feature-checklist A6 row lacks the named whitelist-mode record: ${(a6row ?? '<missing>').slice(0, 120)}`);
}

child.kill('SIGTERM');
await new Promise((r) => setTimeout(r, 800));
rmSync(dataDir, { recursive: true, force: true });
console.log('PASS: probe-approvals (real adjudication face 404/400 / user-inputs real 404/400 / capabilities honest / A6 whitelist-fallback named)');
process.exit(0);
