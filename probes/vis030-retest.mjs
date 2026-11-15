/**
 * vis030-retest phase A — installed-app vision retest at D:\JusciteVision030.
 * 手法 from probes/vision-retest.mjs: CDP attach -> composer fill -> Enter ->
 * stability-poll -> body text + screenshots. Extends it with:
 *   FIX-02: reply renders with no duplicated bloat (longest-repeated-substring probe)
 *   FIX-11: usage display appears (.ds-composer-usage-tokens, Workbench bundle marker)
 *   FIX-15: sidebar list vs thread detail model labels (+ /v1/threads list vs detail API)
 * App is left RUNNING at the end for phase B (history reload after restart).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchApp, cdpAttach, findRuntimePort, sleep, appLogTail } from './vis030-lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const shotDir = join(here, 'screenshots', 'vision');
mkdirSync(shotDir, { recursive: true });
const shot = (page, name) => page.screenshot({ path: join(shotDir, `vis030-${name}.png`), fullPage: false });

const PROMPT = '请用大约一百二十字介绍《民法典》的七编结构，直接开始正文，不要使用列表。';
const MARK = '民法典';

const child = launchApp({});
console.log(`[boot] spawned pid=${child.pid}`);
const { port, health } = await findRuntimePort(child, 150000);
console.log(`[boot] runtime port=${port} health=${JSON.stringify(health)}`);
const { browser, page } = await cdpAttach(90000);
await page.bringToFront();
await sleep(2500);
await shot(page, 'a0-home');

// wait for composer (vision-retest 手法)
const composer = page.locator('textarea:visible').last();
let composerReady = false;
for (let i = 0; i < 30; i++) {
  if ((await composer.count()) > 0) { composerReady = true; break; }
  await sleep(2000);
}
if (!composerReady) {
  await shot(page, 'a0-no-composer');
  console.log(JSON.stringify({ ok: false, stage: 'composer', pageText: (await page.innerText('body')).slice(0, 1200) }));
  process.exit(1);
}

// pre-send: model labels visible in list-only state (welcome screen, no thread open)
const listLabelsBefore = await collectModelLabels(page);
console.log(`[fix15] list-only labels before send: ${JSON.stringify(listLabelsBefore)}`);

// --- FIX-02: send real message ---
await composer.click();
await composer.fill(PROMPT);
await shot(page, 'a1-typed');
await composer.press('Enter');
console.log('[fix02] sent, polling for stable reply...');

const deadline = Date.now() + 150000;
let prev = '';
let stableSince = 0;
let replyRegion = '';
let sawFailure = false;
let lastShot = 0;
while (Date.now() < deadline) {
  await sleep(2500);
  const body = await page.innerText('body');
  if (/turn failed|UNIQUE constraint/i.test(body)) sawFailure = true;
  if (Date.now() - lastShot > 9000 && !sawFailure) { lastShot = Date.now(); await shot(page, 'a2-progress'); }
  replyRegion = extractReply(body, PROMPT);
  if (replyRegion && replyRegion === prev) { stableSince += 2500; if (stableSince >= 5000) break; }
  else stableSince = 0;
  prev = replyRegion;
}
await shot(page, 'a3-reply-final');
const bodyFinal = await page.innerText('body');
const reply = extractReply(bodyFinal, PROMPT);
console.log(`[fix02] reply region (${reply.length} chars): ${JSON.stringify(reply.slice(0, 500))}`);

// duplication analysis on the reply region (strip UI chrome lines)
const dup = duplicationAnalysis(reply, PROMPT);
console.log(`[fix02] duplication analysis: ${JSON.stringify(dup)}`);

// --- FIX-11: usage display ---
const usage = await page.evaluate(() => {
  const els = [...document.querySelectorAll('.ds-composer-usage-tokens')];
  return els.map((e) => ({ text: (e.textContent || '').trim(), visible: !!(e.offsetWidth || e.offsetHeight) }));
});
console.log(`[fix11] usage elements: ${JSON.stringify(usage)}`);
try { await page.locator('.ds-composer-usage-tokens').first().screenshot({ path: join(shotDir, 'vis030-a4-usage.png') }); } catch { /* include in full shot instead */ }

// --- FIX-15: sidebar vs detail model labels + API list vs detail ---
const labelsAfter = await collectModelLabels(page);
console.log(`[fix15] labels after reply (sidebar/detail classified): ${JSON.stringify(labelsAfter)}`);
const threadsList = await (await fetch(`http://127.0.0.1:${port}/v1/threads`)).json();
const first = Array.isArray(threadsList) ? threadsList[0] : (threadsList.threads ?? [])[0];
let detail = null;
if (first?.id) detail = await (await fetch(`http://127.0.0.1:${port}/v1/threads/${first.id}`)).json();
console.log(`[fix15] API list[0]: id=${first?.id} model=${first?.model} title=${JSON.stringify(first?.title ?? '')}`);
console.log(`[fix15] API detail: id=${detail?.id} model=${detail?.model}`);

// DOM dump for offline analysis (assistant bubbles candidates + sidebar)
const domDump = await page.evaluate(() => {
  const leaves = [...document.querySelectorAll('body *')].filter((e) => e.children.length === 0);
  const glmLeaves = leaves
    .filter((e) => /glm[-\w./]+/i.test(e.textContent || ''))
    .map((e) => ({ t: (e.textContent || '').trim().slice(0, 60), x: Math.round(e.getBoundingClientRect().x), cls: String(e.className).slice(0, 50) }));
  const toolish = leaves
    .filter((e) => /工具|tool/i.test(e.textContent || '') && (e.textContent || '').trim().length < 60)
    .map((e) => ({ t: (e.textContent || '').trim().slice(0, 60), cls: String(e.className).slice(0, 50) }));
  return { glmLeaves, toolish };
});
console.log(`[dom] glm leaves: ${JSON.stringify(domDump.glmLeaves.slice(0, 20))}`);
console.log(`[dom] tool-ish leaves: ${JSON.stringify(domDump.toolish.slice(0, 10))}`);

writeFileSync(join(shotDir, 'vis030-phaseA.json'), JSON.stringify({
  at: new Date().toISOString(), appPid: child.pid, port, prompt: PROMPT, reply, dup, usage,
  listLabelsBefore, labelsAfter, apiList: { id: first?.id, model: first?.model }, apiDetail: { id: detail?.id, model: detail?.model },
  sawFailure, appLogTail: appLogTail(child, 3000),
}, null, 2));
console.log('[phaseA] DONE (app left running for phase B)');
process.exit(0);

// ---- helpers ----
function extractReply(body, prompt) {
  const lines = body.split('\n').map((l) => l.trim());
  // drop leading chrome up to & including the last occurrence of the echoed prompt,
  // then keep lines until the composer hint / usage bar
  const idx = body.lastIndexOf(prompt.slice(0, 20));
  let seg = idx >= 0 ? body.slice(idx) : body;
  const cleaned = seg
    .split('\n').map((l) => l.trim())
    .filter((l) => l.length > 0 && l !== prompt && !/^向智能体提问|^输入后发送|^会话|^新会话|^设置|^欢迎/.test(l));
  return cleaned.join(' ').replace(/\s+/g, ' ').trim().slice(0, 600);
}

function duplicationAnalysis(text, prompt) {
  const t = text.replace(/\s+/g, '');
  // longest repeated substring (char-level, O(n^2) fine for <=600 chars)
  let best = '';
  for (let i = 0; i < t.length; i++) {
    for (let len = Math.min(t.length - i, Math.floor(t.length / 2)); len > best.length; len--) {
      const sub = t.slice(i, i + len);
      if (t.indexOf(sub, i + 1) >= 0) { best = sub; break; }
    }
  }
  // sentence-level repeats
  const sentences = text.split(/[。；;！!？?\n]/).map((s) => s.trim()).filter((s) => s.length >= 8);
  const seen = new Map();
  for (const s of sentences) seen.set(s, (seen.get(s) ?? 0) + 1);
  const repeatedSentences = [...seen.entries()].filter(([, c]) => c > 1);
  return { len: t.length, longestRepeatedSubstring: best.slice(0, 80), lrsLen: best.length, repeatedSentences };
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
