/**
 * vis030-full — end-to-end installed-app vision retest at D:\JusciteVision030.
 * Phase A (fresh boot): real reply -> FIX-02 (render, no duplicate bloat),
 *   FIX-11 (usage display), FIX-15 (sidebar list vs thread detail model labels,
 *   plus /v1/threads list vs detail API - the literal FIX-15 surface).
 * Phase B (after app restart): FIX-12 history reload - old session shows no
 *   stuck "running"/进行中 tool blocks (DOM scan + turns items state via API),
 *   FIX-15 re-checked on history-loaded state.
 * 手法 from probes/vision-retest.mjs (composer fill + stability poll + body text
 * heuristics); launch pattern from probes/probe-l5-watchdog.mjs (cleaned env).
 * Screenshots -> probes/screenshots/vision/vis030-*.png; evidence JSON alongside.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { launchApp, cdpAttach, findRuntimePort, sleep, appLogTail, CDP_PORT } from './vis030-lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const shotDir = join(here, 'screenshots', 'vision');
mkdirSync(shotDir, { recursive: true });
const shot = (page, name) => page.screenshot({ path: join(shotDir, `vis030-${name}.png`), fullPage: false });
const out = { at: new Date().toISOString(), phases: {} };

const PROMPT = '请用大约一百二十字介绍《民法典》的七编结构，直接开始正文，不要使用列表。';
const killTree = (pid) => spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });

// ---------------- phase A: fresh boot ----------------
let child = launchApp({});
console.log(`[A] spawned pid=${child.pid}`);
const { port, health } = await findRuntimePort(child, 150000);
console.log(`[A] runtime port=${port} health=${JSON.stringify(health)}`);
out.phases.bootA = { pid: child.pid, port, health };
let { browser, page } = await cdpAttach(90000);
await page.bringToFront();
await sleep(2000);

// composer: wait until VISIBLE and ENABLED (renderer connected to runtime)
const composer = page.locator('textarea:visible').last();
let enabled = false;
let disabledPh = '';
for (let i = 0; i < 60; i++) {
  if ((await composer.count()) > 0) {
    const state = await page.evaluate(() => {
      const t = [...document.querySelectorAll('textarea')].pop();
      return t ? { disabled: t.disabled, ph: t.placeholder } : null;
    });
    if (state && !state.disabled) { enabled = true; break; }
    disabledPh = state?.ph ?? '';
  }
  await sleep(2000);
}
await shot(page, 'a0-home');
if (!enabled) {
  out.phases.A = { ok: false, error: `composer never enabled; last placeholder=${disabledPh}` };
  console.log(JSON.stringify(out.phases.A));
  finish(1);
}
console.log('[A] composer enabled');

// list-only state labels (welcome screen, no thread open yet)
out.phases.listLabelsBefore = await collectModelLabels(page);
console.log(`[A] list-only labels before send: ${JSON.stringify(out.phases.listLabelsBefore)}`);

// --- send real message (FIX-02) ---
await composer.click();
await composer.fill(PROMPT);
await shot(page, 'a1-typed');
await composer.press('Enter');
console.log('[A] sent; polling for stable reply...');

const deadline = Date.now() + 150000;
let prev = ''; let stable = 0; let reply = ''; let sawFailure = false; let lastShotMs = 0;
while (Date.now() < deadline) {
  await sleep(2500);
  const body = await page.innerText('body');
  if (/turn failed|UNIQUE constraint/i.test(body)) sawFailure = true;
  if (!sawFailure && Date.now() - lastShotMs > 9000) { lastShotMs = Date.now(); await shot(page, 'a2-progress'); }
  reply = extractReply(body, PROMPT);
  if (reply.length > 0 && reply === prev) { stable += 2500; if (stable >= 5000) break; } else stable = 0;
  prev = reply;
}
await shot(page, 'a3-reply-final');
const bodyFinal = await page.innerText('body');
reply = extractReply(bodyFinal, PROMPT);
const dup = duplicationAnalysis(reply, PROMPT);
out.phases.fix02 = { replyLength: reply.length, reply: reply.slice(0, 500), dup, sawFailure };
console.log(`[A][fix02] reply(${reply.length}): ${JSON.stringify(reply.slice(0, 260))}`);
console.log(`[A][fix02] dup: lrsLen=${dup.lrsLen} repeatedSentences=${JSON.stringify(dup.repeatedSentences)}`);

// --- FIX-11: usage display ---
const usageEls = await page.evaluate(() => {
  const els = [...document.querySelectorAll('.ds-composer-usage-tokens')];
  return els.map((e) => ({ text: (e.textContent || '').trim(), visible: !!(e.offsetWidth || e.offsetHeight) }));
});
out.phases.fix11 = { usageEls };
console.log(`[A][fix11] usage elements: ${JSON.stringify(usageEls)}`);
try {
  await page.locator('.ds-composer-usage-tokens').first().screenshot({ path: join(shotDir, 'vis030-a4-usage.png') });
} catch { /* full-page shot already covers it */ }

// --- FIX-15: sidebar vs detail labels + API list vs detail ---
out.phases.labelsAfter = await collectModelLabels(page);
console.log(`[A][fix15] labels after reply: ${JSON.stringify(out.phases.labelsAfter)}`);
const threadsList = await (await fetch(`http://127.0.0.1:${port}/v1/threads`)).json();
const arr = Array.isArray(threadsList) ? threadsList : (threadsList.threads ?? []);
const first = arr[0];
let detailJson = null;
if (first?.id) detailJson = await (await fetch(`http://127.0.0.1:${port}/v1/threads/${first.id}`)).json();
out.phases.fix15api = { listCount: arr.length, listFirst: { id: first?.id, model: first?.model, title: first?.title }, detail: { id: detailJson?.id, model: detailJson?.model } };
console.log(`[A][fix15] API list[0] model=${first?.model} title=${JSON.stringify(first?.title ?? '')} / detail model=${detailJson?.model}`);
// turns items state for this thread (FIX-12 data source)
const turnsJson = await (await fetch(`http://127.0.0.1:${port}/v1/threads/${first.id}/turns`)).json().catch(() => null);
const turns = Array.isArray(turnsJson) ? turnsJson : (turnsJson?.turns ?? []);
const itemStates = turns.flatMap((t) => (t.items ?? []).map((i) => ({ kind: i.kind ?? i.type, status: i.status ?? i.state })));
out.phases.turnsItemsA = { turnCount: turns.length, itemStates };
console.log(`[A] turns=${turns.length} itemStates=${JSON.stringify(itemStates)}`);

// ---------------- restart for phase B (history reload path) ----------------
const pidA = child.pid;
killTree(pidA);
await sleep(4000);
child = launchApp({});
console.log(`[B] respawned pid=${child.pid}`);
const hp = await findRuntimePort(child, 150000);
console.log(`[B] runtime port=${hp.port} health=${JSON.stringify(hp.health)}`);
({ browser, page } = await cdpAttach(90000));
await page.bringToFront();
await sleep(2500);
await shot(page, 'b0-history-home');

// wait composer enabled again
const composer2 = page.locator('textarea:visible').last();
for (let i = 0; i < 60; i++) {
  const st = await page.evaluate(() => {
    const t = [...document.querySelectorAll('textarea')].pop();
    return t ? !t.disabled : false;
  });
  if (st) break;
  await sleep(2000);
}

// sidebar labels on history-loaded state (list rebuilt from DB)
out.phases.listLabelsAfterRestart = await collectModelLabels(page);
console.log(`[B][fix15] list labels after restart: ${JSON.stringify(out.phases.listLabelsAfterRestart)}`);

// open the old session: click a sidebar item that mentions the prompt topic
let opened = false;
try {
  const candidates = await page.evaluate((needle) => {
    const els = [...document.querySelectorAll('body *')].filter((e) => e.children.length === 0 && (e.textContent || '').includes(needle));
    return els.slice(-8).map((e) => ({ t: (e.textContent || '').trim().slice(0, 50), tag: e.tagName, cls: String(e.className).slice(0, 40), x: Math.round(e.getBoundingClientRect().x), y: Math.round(e.getBoundingClientRect().y) }));
  }, '民法典');
  out.phases.bCandidates = candidates;
  console.log(`[B] session-title candidates: ${JSON.stringify(candidates)}`);
  // click the topmost-leftmost candidate in the sidebar region (x < 400)
  const target = candidates.filter((c) => c.x < 400).sort((a, b) => a.y - b.y)[0];
  if (target) {
    await page.mouse.click(target.x + 10, target.y + 5);
    opened = true;
  }
} catch (e) {
  console.log(`[B] open click failed: ${e.message}`);
}
await sleep(4000);
await shot(page, 'b1-old-session');
console.log(`[B] opened=${opened}`);

// FIX-12: DOM scan for running tool blocks / pending indicators inside the thread view
const bScan = await page.evaluate(() => {
  const leaves = [...document.querySelectorAll('body *')].filter((e) => e.children.length === 0);
  const toolish = leaves
    .filter((e) => /工具|tool_call/i.test(e.textContent || '') && (e.textContent || '').trim().length < 80)
    .map((e) => ({ t: (e.textContent || '').trim().slice(0, 80), cls: String(e.className).slice(0, 60) }));
  const spinners = [...document.querySelectorAll('[class*=animate-spin],[class*=animate-pulse],[class*=loading]')]
    .filter((e) => (e.offsetWidth || e.offsetHeight))
    .map((e) => ({ cls: String(e.className).slice(0, 80), t: (e.textContent || '').trim().slice(0, 40) }));
  const pendingText = leaves.filter((e) => /进行中|正在|等待中|pending/i.test(e.textContent || '') && (e.textContent || '').trim().length < 40)
    .map((e) => ({ t: (e.textContent || '').trim().slice(0, 40), cls: String(e.className).slice(0, 40) }));
  return { toolish: toolish.slice(0, 20), spinners: spinners.slice(0, 20), pendingText: pendingText.slice(0, 20) };
});
out.phases.fix12dom = bScan;
console.log(`[B][fix12] DOM: toolish=${JSON.stringify(bScan.toolish)} spinners=${bScan.spinners.length} pendingText=${JSON.stringify(bScan.pendingText)}`);

// detail labels in the reopened old session (FIX-15 second leg)
out.phases.detailLabelsAfterReopen = await collectModelLabels(page);
console.log(`[B][fix15] labels in reopened session: ${JSON.stringify(out.phases.detailLabelsAfterReopen)}`);

// API re-check after restart: turns items of the old thread
const list2 = await (await fetch(`http://127.0.0.1:${hp.port}/v1/threads`)).json();
const arr2 = Array.isArray(list2) ? list2 : (list2.threads ?? []);
const old2 = arr2[0];
if (old2?.id) {
  const tj = await (await fetch(`http://127.0.0.1:${hp.port}/v1/threads/${old2.id}/turns`)).json().catch(() => null);
  const ts = Array.isArray(tj) ? tj : (tj?.turns ?? []);
  out.phases.turnsItemsB = {
    turnCount: ts.length,
    turnStatuses: ts.map((t) => t.status),
    itemStates: ts.flatMap((t) => (t.items ?? []).map((i) => ({ kind: i.kind ?? i.type, status: i.status ?? i.state }))),
    listModel: old2.model,
  };
  console.log(`[B] old thread turns=${ts.length} statuses=${JSON.stringify(ts.map((t) => t.status))} listModel=${old2.model}`);
}

out.appLogTailA = appLogTail(child, 2000);
finish(0);

function finish(code) {
  writeFileSync(join(shotDir, 'vis030-evidence.json'), JSON.stringify(out, null, 2));
  console.log(`[done] evidence -> probes/screenshots/vision/vis030-evidence.json`);
  process.exit(code);
}

// ---- helpers (extractReply/duplication/collectModelLabels: vision-retest 手法) ----
function extractReply(body, prompt) {
  const idx = body.lastIndexOf(prompt.slice(0, 20));
  const seg = idx >= 0 ? body.slice(idx) : body;
  const cleaned = seg
    .split('\n').map((l) => l.trim())
    .filter((l) => l.length > 0 && l !== prompt && !/^(向智能体提问|输入后发送|新会话|设置|欢迎|请先连接)/.test(l));
  return cleaned.join(' ').replace(/\s+/g, ' ').trim().slice(0, 600);
}

function duplicationAnalysis(text) {
  const t = text.replace(/\s+/g, '');
  let best = '';
  for (let i = 0; i < t.length; i++) {
    for (let len = Math.min(t.length - i, Math.floor(t.length / 2)); len > best.length; len--) {
      const sub = t.slice(i, i + len);
      if (t.indexOf(sub, i + 1) >= 0) { best = sub; break; }
    }
  }
  const sentences = text.split(/[。；;！!？?\n]/).map((s) => s.trim()).filter((s) => s.length >= 8);
  const seen = new Map();
  for (const s of sentences) seen.set(s, (seen.get(s) ?? 0) + 1);
  return { len: t.length, longestRepeatedSubstring: best.slice(0, 80), lrsLen: best.length, repeatedSentences: [...seen.entries()].filter(([, c]) => c > 1) };
}

async function collectModelLabels(page) {
  return page.evaluate(() => {
    const out = [];
    for (const e of document.querySelectorAll('body *')) {
      if (e.children.length > 0) continue;
      const m = (e.textContent || '').match(/glm[-\w./]+/i);
      if (m) out.push({ label: m[0], x: Math.round(e.getBoundingClientRect().x), y: Math.round(e.getBoundingClientRect().y), cls: String(e.className).slice(0, 40) });
    }
    return out;
  });
}
