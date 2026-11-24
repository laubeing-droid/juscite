#!/usr/bin/env node
/**
 * probe-deferred-stubs - guard for the decision-#9 named-deferral surface
 * (spec §2 P1/P2 + feature-checklist notes). Every deferred route must answer
 * 501 {code:"not_implemented"} - never a bare 404 and never a silent fake -
 * and the implemented surfaces (turn-attachments channels, usage aggregate)
 * must behave as documented.
 * Usage: node probes/probe-deferred-stubs.mjs [--runtime-dist runtime/dist] [--port 18908]
 *
 * Checks:
 *  1. every named-stub route -> 501 {code:"not_implemented"} (full route walk)
 *  2. POST turns with a nonexistent attachment id -> 400 attachment_validation_failed
 *     (C4 real face; named refusal - never silent, never 501)
 *  3. GET /v1/usage -> 200 aggregate shape; after a stub turn total.turns >= 1
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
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
const port = Number(argOf('--port', '18908'));
const TOKEN = 'probe-token-123';

const entry = join(REPO_ROOT, runtimeDist, 'cli', 'serve-entry.js');
if (!existsSync(entry)) {
  console.error(`FAIL: ${entry} not found; build first (npm run build in runtime/)`);
  process.exit(1);
}

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-probe-stubs-'));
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
    // hard per-call timeout: a silent server hang must surface as a named
    // failure, not as a probe that never returns
    signal: AbortSignal.timeout(8000),
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...(opts.headers ?? {}) },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const fail = async (msg) => {
  console.error('FAIL:', msg);
  child.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 800));
  rmSync(dataDir, { recursive: true, force: true });
  process.exit(1);
};

const t0 = Date.now();
// 2026-11-24 #103 批注：就绪窗口 12s→90s（家族口径）——DSH 池 12 包首启 staging（knowledge vendor 树同步拷贝）慢速盘下可超短窗，断言面零弱化。
while (!readyLine && Date.now() - t0 < 90000) await new Promise((r) => setTimeout(r, 200));
if (!readyLine) await fail('no JUSCITE_READY line within 90s');

// ---- 1. full walk of the named-stub surface (spec §2 P1/P2, decision #9) ----
// A4 会话管理 five endpoints (fork / goal GET+POST+DELETE / todos
// GET+POST+DELETE / compact / resume-thread) graduated from stub to REAL
// implementations (ROADMAP B2, 2026-11-15) - removed from the 501 walk on the
// same change; guarded by probes/probe-b2-a4-threadops.mjs (same pattern as
// the H3 workspace/status graduation below).
// A6 审批裁决 POST /v1/approvals/{id} graduated from stub to REAL
// implementation (ROADMAP B2/A6, 2026-11-15) - same removal pattern; guarded
// by probes/probe-b2-a6-approval.mjs + probes/probe-approvals.mjs, with the
// real 404-not_found face asserted right after the walk below.
// A7 用户输入追问 POST /v1/user-inputs/{id} (+legacy /v1/user-input/{id})
// graduated from stub to REAL implementation (ROADMAP B2/A7, 2026-11-15) -
// same removal pattern; guarded by probes/probe-b2-a7-questions.mjs, with the
// real 404-not_found face asserted right after the walk below.
// D2 技能管理 GET /v1/skills + POST /v1/skills/refresh + POST /v1/skills/install
// graduated from stub to REAL implementation (ROADMAP B4/D2, 2026-11-16) -
// same removal pattern; guarded by probes/probe-b4-d2-skills.mjs, with the
// real list face asserted right after the walk below.
// C2 知识库 14 routes (tree/sync/search/retrieve/agent-sources/diagnostics/
// folder/file×5/move/classify) graduated from the decision-#9 wildcard 501
// stubs to the REAL implementations (ROADMAP B5/C2, 2026-11-16) - same
// removal pattern; guarded by probes/probe-b5-c2-knowledge.mjs, with the
// real tree/diagnostics faces asserted right after the walk below.
// C4 附件五路由 (upload/from-file/:id/:id/content/collection-level diagnostics)
// graduated from the decision-#9 501 stubs to the REAL implementations
// (ROADMAP B6/C4, 2026-11-16) - same removal pattern; guarded by
// probes/probe-b6-c4-attachments.mjs, with the real graduation guard right
// after the walk below. GET /v1/attachments (the list face the ORIGINAL
// contract never had) keeps its named 501 in the walk.
const stubRoutes = [
  ['GET', '/v1/attachments'],
  // C1 记忆五路由 graduated from the decision-#9 501 stubs to the REAL
  // implementations (ROADMAP B5/C1, 2026-11-16) - same removal pattern as the
  // knowledge family; guarded by probes/probe-b5-c1-memory.mjs, with the real
  // graduation guard right after the walk below.
  // 【知识库清退注记（2026-11-24，#120）：/v1/knowledge/* 14 实路由 + 6 未知
  // action 501 桩随 FileKnowledgeStore 整体退役——knowledge 族不在 501 walk
  //（负向守卫见下方清退段），承接=#121 P:dsh-knowledge 插件既有链。】
  // GET /v1/runtime/tools graduated from stub to REAL implementation (B3 MCP
  // 地基, 2026-11-15) - same removal pattern; guarded by
  // probes/probe-b3-mcp.mjs, with the real face asserted right after the walk.
  ['POST', '/v1/model/generate'],
  // GET /v1/workspace/status graduated from stub to real implementation (H3,
  // ROADMAP B1) - retired in batch 6-04 (issue #18): the route itself was
  // removed with the H3 git service (owner ruling, issue #7 comment
  // 7046232837); probe-h3-status.mjs was withdrawn in the same batch. Still
  // absent from the 501 walk (route no longer exists at all).
  // 【T08 模型直调 review 退役注记（2026-11-24，#103）：GET/POST(/DELETE)
  // /v1/threads/{id}/review 三条 501 调试桩随桩族整体退役移除——负向守卫
  // （退役面必须答 404 非 501）见下方 T08 清退段。】
  // /data-compliance/* graduated from the decision-#9 wildcard 501 stubs to
  // the REAL 9-endpoint family (B3-4/I1, 2026-11-15) - same removal pattern;
  // guarded by probes/probe-b3-tools-compliance.mjs (environment/201/SSE/
  // downloads/DELETE), which also asserts the old wildcard no longer answers
  // 501. Removed from the 501 walk on the same change.
];
const badStubs = [];
for (const [method, path] of stubRoutes) {
  const res = await jfetch(path, { method, body: method === 'GET' || method === 'DELETE' ? undefined : '{}' });
  if (res.status !== 501 || res.body?.code !== 'not_implemented') {
    badStubs.push(`${method} ${path} -> ${res.status} ${JSON.stringify(res.body)?.slice(0, 80)}`);
  }
}
if (badStubs.length > 0) await fail(`named-stub surface broken (${badStubs.length}/${stubRoutes.length}):\n  ${badStubs.join('\n  ')}`);
console.log(`stub surface OK: ${stubRoutes.length}/${stubRoutes.length} routes answer 501 not_implemented`);

// A6 graduation guard: the adjudication endpoint must answer the REAL face -
// 404 not_found for an unknown id (a 501 here means the approval chain
// regressed back to a stub)
const appr = await jfetch('/v1/approvals/ap_x', { method: 'POST', body: JSON.stringify({ decision: 'allow' }) });
if (appr.status !== 404 || appr.body?.code !== 'not_found') {
  await fail(`POST /v1/approvals/{unknown} must answer 404 not_found (A6 real face): ${JSON.stringify(appr)}`);
}
console.log('approvals graduation OK: unknown id answers 404 not_found');

// A7 graduation guard: both spellings of the user-input adjudication endpoint
// must answer the REAL face - 404 not_found for an unknown id (a 501 here
// means the questions chain regressed back to a stub)
const uiA = await jfetch('/v1/user-inputs/ui_x', { method: 'POST', body: JSON.stringify({ cancelled: true }) });
if (uiA.status !== 404 || uiA.body?.code !== 'not_found') {
  await fail(`POST /v1/user-inputs/{unknown} must answer 404 not_found (A7 real face): ${JSON.stringify(uiA)}`);
}
const uiB = await jfetch('/v1/user-input/ui_x', { method: 'POST', body: JSON.stringify({ cancelled: true }) });
if (uiB.status !== 404 || uiB.body?.code !== 'not_found') {
  await fail(`POST /v1/user-input/{unknown} (legacy spelling) must answer 404 not_found (A7 real face): ${JSON.stringify(uiB)}`);
}
console.log('user-inputs graduation OK: both spellings answer 404 not_found');

// B3 graduation guard: GET /v1/runtime/tools is a REAL diagnostics endpoint
// now - 200 with the named allow-list and the honest stub mcp face (a 501
// here means the tools diagnostics regressed back to a stub)
const rt = await jfetch('/v1/runtime/tools');
if (rt.status !== 200 || Array.isArray(rt.body?.tools) === false || rt.body?.allowList?.kind !== 'named-exact'
  || Array.isArray(rt.body?.allowList?.legal) === false || rt.body?.delegate !== 'stub' || rt.body?.mcp?.status !== 'unavailable') {
  await fail(`GET /v1/runtime/tools must answer the real diagnostics face (B3): ${JSON.stringify(rt)?.slice(0, 200)}`);
}
console.log('runtime-tools graduation OK: 200 real diagnostics face (named allow-list + honest stub mcp)');

// D2 graduation guard: GET /v1/skills is a REAL list endpoint now - 200 with
// the original envelope (a 501 here means the skills face regressed back to a
// stub). The full list/detail/refresh/install semantics live in
// probes/probe-b4-d2-skills.mjs.
const skills = await jfetch('/v1/skills');
if (skills.status !== 200 || skills.body?.enabled !== true || !Array.isArray(skills.body?.skills) || !Array.isArray(skills.body?.roots)
  || !Array.isArray(skills.body?.validationErrors) || skills.body.skills.length < 91) {
  await fail(`GET /v1/skills must answer the real list face (D2): ${JSON.stringify(skills)?.slice(0, 200)}`);
}
console.log(`skills graduation OK: 200 real list face (${skills.body.skills.length} skills, ${skills.body.roots.length} roots)`);

// C2 retirement guard (2026-11-24, owner 'knowledge 也要砍', #120): the whole
// knowledge family is RETIRED - diagnostics/tree and unknown-action stubs must
// answer 404 (route gone), never 501 (stub regression) and never 200 (family
// revival). Successor = #121 P:dsh-knowledge plugin (existing chains only).
const kDiag = await jfetch('/v1/knowledge/diagnostics');
const kTree = await jfetch('/v1/knowledge/tree');
const kWild = await jfetch('/v1/knowledge/definitely-not-an-action');
if (kDiag.status !== 404 || kDiag.body?.code !== 'not_found') {
  await fail(`GET /v1/knowledge/diagnostics must answer 404 not_found (#120 retired face): ${JSON.stringify(kDiag)?.slice(0, 160)}`);
}
if (kTree.status !== 404 || kTree.body?.code !== 'not_found') {
  await fail(`GET /v1/knowledge/tree must answer 404 not_found (#120 retired face): ${JSON.stringify(kTree)?.slice(0, 160)}`);
}
if (kWild.status !== 404 || kWild.body?.code !== 'not_found') {
  await fail(`GET /v1/knowledge/{unknown-action} must answer 404 not_found (#120 retired face): ${JSON.stringify(kWild)?.slice(0, 160)}`);
}
const kInfo = await jfetch('/v1/runtime/info');
if (kInfo.body?.capabilities?.knowledge !== undefined) {
  await fail(`capabilities.knowledge must be absent (#120 retired face): ${JSON.stringify(kInfo.body?.capabilities?.knowledge)}`);
}
console.log('knowledge retirement OK: family answers 404 + capabilities.knowledge absent (#120)');

// T08 retirement guard (2026-11-24, owner 终裁 review 职能由独立评审代理承担, #103):
// the /v1/threads/{id}/review stub family (GET/POST/DELETE, spec §2 P2) is
// RETIRED - every verb must answer 404 (route gone), never 501 (stub
// regression). capabilities.review must be absent too (key removed with the
// stub family). Shell-side /review command chain retired in the same batch.
const revGet = await jfetch('/v1/threads/t1/review');
const revPost = await jfetch('/v1/threads/t1/review', { method: 'POST', body: '{}' });
const revDel = await jfetch('/v1/threads/t1/review', { method: 'DELETE' });
for (const [verb, r] of [['GET', revGet], ['POST', revPost], ['DELETE', revDel]]) {
  if (r.status !== 404 || r.body?.code !== 'not_found') {
    await fail(`${verb} /v1/threads/{id}/review must answer 404 not_found (T08 retired face, #103 - a 501 means the stub regressed): ${JSON.stringify(r)?.slice(0, 160)}`);
  }
}
const revInfo = await jfetch('/v1/runtime/info');
if (revInfo.body?.capabilities?.review !== undefined) {
  await fail(`capabilities.review must be absent (T08 retired face, #103): ${JSON.stringify(revInfo.body?.capabilities?.review)}`);
}
console.log('T08 retirement OK: review family answers 404 ×3 + capabilities.review absent (#103)');

// C1 graduation guard: the memory family is REAL now - diagnostics answers
// 200 {enabled,rootDir,activeCount,tombstoneCount,lastInjectedIds} (all-zero
// counts on a fresh runtime) and capabilities.memory is available (a 501 here
// means the memory face regressed back to a stub). Full CRUD/policy/recall
// semantics live in probes/probe-b5-c1-memory.mjs.
const mDiag = await jfetch('/v1/memory/diagnostics');
if (mDiag.status !== 200 || mDiag.body?.enabled !== true || mDiag.body?.activeCount !== 0 || mDiag.body?.tombstoneCount !== 0
  || !Array.isArray(mDiag.body?.lastInjectedIds)) {
  await fail(`GET /v1/memory/diagnostics must answer the real face (C1): ${JSON.stringify(mDiag)?.slice(0, 200)}`);
}
const mList = await jfetch('/v1/memory');
if (mList.status !== 200 || Array.isArray(mList.body?.memories) === false || mList.body?.total !== 0) {
  await fail(`GET /v1/memory must answer the real list face (C1): ${JSON.stringify(mList)?.slice(0, 200)}`);
}
const mInfo = await jfetch('/v1/runtime/info');
if (mInfo.body?.capabilities?.memory?.status !== 'available' || mInfo.body?.capabilities?.memory?.enabled !== true) {
  await fail(`capabilities.memory must be available (C1): ${JSON.stringify(mInfo.body?.capabilities?.memory)}`);
}
console.log('memory graduation OK: diagnostics/list 200 real face + capabilities.memory available');

// ---- 2. turn attachments channels (C4 real face, 2026-11-16) ----
// The BH-21/FIX-20 named 501 retired WITH the C4 work order: both channels
// are real now (probes/probe-b6-c4-attachments.mjs guards the full family).
// The never-silently-drop red line stays, upgraded: a NONEXISTENT reference
// id is a named 400 attachment_validation_failed (never a silent 200 drop,
// never a 501 refusal).
const created = await jfetch('/v1/threads', { method: 'POST', body: JSON.stringify({ title: 'stub-probe' }) });
if (created.status !== 200 || !created.body?.id) await fail(`thread create failed: ${JSON.stringify(created)}`);
const tid = created.body.id;
const attTurn = await jfetch(`/v1/threads/${tid}/turns`, {
  method: 'POST',
  body: JSON.stringify({ prompt: '带附件', attachmentIds: ['att_probe_1'] }),
});
if (attTurn.status !== 400 || attTurn.body?.code !== 'attachment_validation_failed') {
  await fail(`turn with a nonexistent attachment id should 400 attachment_validation_failed (named refusal, never silent, never 501): ${JSON.stringify(attTurn)}`);
}
console.log('turn attachments channel OK: bogus id -> 400 attachment_validation_failed (named refusal)');

// C4 graduation guard: the attachment family is REAL now - the collection
// level diagnostics answers 200 {enabled,rootDir,count,totalBytes} and
// capabilities.attachments is available (a 501 here means the face regressed
// back to a stub). Full family semantics live in
// probes/probe-b6-c4-attachments.mjs.
const aDiag = await jfetch('/v1/attachments/diagnostics');
if (aDiag.status !== 200 || aDiag.body?.enabled !== true || typeof aDiag.body?.rootDir !== 'string'
  || typeof aDiag.body?.count !== 'number' || typeof aDiag.body?.totalBytes !== 'number') {
  await fail(`GET /v1/attachments/diagnostics must answer the real face (C4): ${JSON.stringify(aDiag)?.slice(0, 200)}`);
}
const aInfo = await jfetch('/v1/runtime/info');
const aCap = aInfo.body?.capabilities?.attachments;
if (aCap?.status !== 'available' || aCap?.enabled !== true || aCap?.available !== true) {
  await fail(`capabilities.attachments must be available (C4): ${JSON.stringify(aCap)}`);
}
console.log('attachments graduation OK: diagnostics 200 real face + capabilities.attachments available');

// ---- 3. usage aggregate (A10): empty then after a stub turn ----
const usageEmpty = await jfetch('/v1/usage');
if (usageEmpty.status !== 200 || !Array.isArray(usageEmpty.body?.threads) || typeof usageEmpty.body?.total?.turns !== 'number') {
  await fail(`usage shape wrong: ${JSON.stringify(usageEmpty)}`);
}
const stubTurn = await jfetch(`/v1/threads/${tid}/turns`, { method: 'POST', body: JSON.stringify({ prompt: 'usage 探针' }) });
if (stubTurn.status !== 200 || !stubTurn.body?.turnId) await fail(`stub turn failed: ${JSON.stringify(stubTurn)}`);
await new Promise((r) => setTimeout(r, 1500)); // stub streams ~13 chunks @20ms
const usage = await jfetch('/v1/usage');
const total = usage.body?.total;
if (usage.status !== 200 || !total || total.turns < 1) await fail(`usage after turn wrong: ${JSON.stringify(usage.body)}`);
for (const k of ['inputTokens', 'outputTokens', 'reasoningTokens', 'cacheReadTokens', 'cacheWriteTokens', 'cost']) {
  if (typeof total[k] !== 'number') await fail(`usage.total.${k} not numeric: ${JSON.stringify(total)}`);
}
const usageEv = await jfetch(`/v1/threads/${tid}/events?since_seq=0`);
void usageEv; // event-level usage assertion covered by probe-turn-delegate (real kernel stream)
console.log(`usage aggregate OK: total.turns=${total.turns} in=${total.inputTokens} out=${total.outputTokens} (stub honest-zero allowed)`);
console.log('PASS: probe-deferred-stubs (stub surface/attachments channels/usage aggregate)');
child.kill('SIGTERM');
await new Promise((r) => setTimeout(r, 800));
rmSync(dataDir, { recursive: true, force: true });
process.exit(0);
