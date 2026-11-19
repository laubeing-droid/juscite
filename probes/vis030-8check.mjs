#!/usr/bin/env node
/**
 * vis030-8check — installed-app (D:\JusciteVision030) CDP visual acceptance,
 * 2026-11-16 build. Covers the eight requested surfaces:
 *   1 reply renders (no duplicate bloat)      2 usage display
 *   3 approval card appears + adjudicable     4 question form appears + refillable
 *   5 skill injection observable (trigger)    6 knowledge retrieval citation (GB/T 7714)
 *   7 attachment carried into the conversation 8 model switch takes effect
 *
 * Real-model turns are kept short (six turns). Approval/question cards are
 * driven through the runtime's internal executor routes while a real turn is
 * running - the shell renders the real card form and its buttons perform the
 * real adjudication POST (no stubbed UI path).
 *
 * KEY discipline: the provider key is read from runtime/.env in-process and
 * written only into the shell's live settings file (%APPDATA%\Juscite\v0.3\
 * shell\juscite-settings.json once the C5 data root is live, else the legacy
 * %APPDATA%\Juscite\juscite-settings.json); it is never printed, never logged,
 * never written into evidence.
 *
 * Run: node probes/vis030-8check.mjs
 * Screenshots + evidence: probes/screenshots/vision030-<stamp>/
 */
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { openSse, parseFrames, sleep } from './rig.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const WORKSPACE = join(REPO, '..');
const require = createRequire(join(WORKSPACE, '.tools', 'package.json'));
const { chromium } = require('playwright-core');

// A5/R1a①: env-overridable target - the packaged install (default) or a
// shell-source dev app (VIS_APP_EXE=electron.exe, VIS_APP_CWD=shell-source).
const APP_EXE = process.env.VIS_APP_EXE ?? 'D:/JusciteVision030/Juscite.exe';
const APP_CWD = process.env.VIS_APP_CWD ?? 'D:/JusciteVision030';
const CDP_PORT = 9333;
const STAMP = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const SHOT_DIR = join(HERE, 'screenshots', `vision030-${STAMP}`);
mkdirSync(SHOT_DIR, { recursive: true });

const results = [];
const evidence = { at: new Date().toISOString(), app: APP_EXE, shots: [], checks: results };
const push = (id, pass, note, shots = []) => {
  results.push({ id, pass, note, shots });
  evidence.shots.push(...shots);
  console.log(`${pass ? 'PASS' : 'FAIL'} [${id}] ${note}`);
};

// ---------------------------------------------------------------- env / key
function parseDotEnv() {
  const text = readFileSync(join(REPO, 'runtime', '.env'), 'utf8');
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}
const dotenv = parseDotEnv();
const KEY = dotenv.OPENCODE_PROVIDER_API_KEY;
if (!KEY || KEY.length < 8) throw new Error('OPENCODE_PROVIDER_API_KEY missing in runtime/.env (not printed)');
const PROVIDER_BASE = dotenv.OPENCODE_PROVIDER_BASE_URL || '';
const PROVIDER_MODEL = dotenv.OPENCODE_MODEL || '';
const PROVIDER_ENDPOINT_FORMAT = dotenv.OPENCODE_ENDPOINT_FORMAT || 'chat_completions';

function writeSettings() {
  const ud = join(process.env.APPDATA ?? '', 'Juscite');
  mkdirSync(ud, { recursive: true });
  // C5 data-root (0.3.0 shell): once owner.json exists the one-time legacy
  // migration is consumed and the shell reads <ud>\v0.3\shell\juscite-settings.json
  // only - writing the legacy root is then a no-op for the app (2026-11-19
  // closure round: first-setup wizard resurfaced exactly because the KEY landed
  // in a file the shell no longer reads). Merge-write the live file; the legacy
  // root stays as fallback for a not-yet-migrated profile.
  const v03Path = join(ud, 'v0.3', 'shell', 'juscite-settings.json');
  const legacyPath = join(ud, 'juscite-settings.json');
  const settingsPath = existsSync(v03Path) ? v03Path : legacyPath;
  // bug-hunt round: back up the pre-existing settings file before overwriting
  // (content never printed / never copied into evidence)
  if (existsSync(settingsPath)) {
    const bdir = join(REPO, '.tmp-bughunt');
    mkdirSync(bdir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    copyFileSync(settingsPath, join(bdir, `settings-backup-${stamp}.json`));
  }
  // provider block lets the composer model picker load the upstream model ids
  // (same upstream + key the runtime already uses); key never leaves this file.
  let existing = {};
  try { existing = JSON.parse(readFileSync(settingsPath, 'utf8')); } catch { /* fresh doc */ }
  // Coherent provider quad for the runtime spawn face: the shell passes
  // agents.juscite.{apiKey,baseUrl,model,endpointFormat} to the runtime as
  // JUSCITE_API_KEY/BASE_URL/MODEL/ENDPOINT_FORMAT (runtime-client.ts provider()
  // reads agents.juscite ONLY - the provider block drives the composer picker,
  // not the runtime). Mixed quadruple (key of provider A + baseUrl of provider
  // B) = guaranteed upstream "API Key invalid" - 2026-11-19 round-1实证.
  const quad = {
    apiKey: KEY,
    ...(PROVIDER_BASE ? { baseUrl: PROVIDER_BASE } : {}),
    ...(PROVIDER_MODEL ? { model: PROVIDER_MODEL } : {}),
    endpointFormat: PROVIDER_ENDPOINT_FORMAT,
  };
  const settings = existsSync(settingsPath)
    ? {
        ...existing,
        version: existing.version ?? 1,
        provider: { ...(existing.provider ?? {}), apiKey: KEY, ...(PROVIDER_BASE ? { baseUrl: PROVIDER_BASE } : {}) },
        agents: { ...(existing.agents ?? {}), juscite: { ...(existing.agents?.juscite ?? {}), ...quad, approvalPolicy: 'on-request' } },
      }
    : {
        version: 1,
        ...(PROVIDER_BASE ? { provider: { apiKey: KEY, baseUrl: PROVIDER_BASE } } : {}),
        agents: { juscite: { ...quad, approvalPolicy: 'on-request' } },
      };
  writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
}

// ---------------------------------------------------------------- launch
function killStrays() {
  spawnSync('powershell', ['-NoProfile', '-Command',
    'Get-Process -Name Juscite,opencode -ErrorAction SilentlyContinue | Stop-Process -Force'], { stdio: 'ignore' });
  spawnSync('taskkill', ['/IM', 'opencode.exe', '/T', '/F'], { stdio: 'ignore' });
}
const STRIP_ENV = ['JUSCITE_API_KEY', 'JUSCITE_BASE_URL', 'JUSCITE_MODEL', 'DEEPSEEK_API_KEY', 'KIMI_API_KEY',
  'OPENCODE_PROVIDER_API_KEY', 'OPENCODE_PROVIDER_BASE_URL', 'OPENCODE_MODEL', 'JUSCITE_DELEGATE',
  'HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy',
  // dev-electron (R1a①): 继承此值会让 electron 退化成纯 Node（DSH 前车之鉴）
  'ELECTRON_RUN_AS_NODE'];

let child;
let appLog = [];
async function launch() {
  killStrays();
  await sleep(1500);
  writeSettings();
  const env = { ...process.env };
  for (const k of STRIP_ENV) delete env[k];
  // dev electron（R1a①）: DSH 实测可用形态 = app 路径在前、port 开关在后
  const argv = process.env.VIS_APP_CWD
    ? [`.`, `--remote-debugging-port=${CDP_PORT}`]
    : [`--remote-debugging-port=${CDP_PORT}`];
  child = spawn(APP_EXE, argv, {
    cwd: APP_CWD, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  const chunks = [];
  child.stdout.on('data', (d) => chunks.push(d));
  child.stderr.on('data', (d) => chunks.push(d));
  child.appLog = () => Buffer.concat(chunks).toString('utf8');
  console.log(`[app] pid=${child.pid}`);
}

// ---------------------------------------------------------------- runtime
let base = '';
let runtimePort = 0;
async function discoverRuntime() {
  const deadline = Date.now() + 180000;
  while (Date.now() < deadline) {
    const m = /JUSCITE_READY[^\n]*?"port"\s*:\s*(\d+)/.exec(child.appLog());
    if (m) runtimePort = Number(m[1]);
    if (!runtimePort) {
      for (let p = 8899; p <= 8948; p++) {
        try {
          const r = await fetch(`http://127.0.0.1:${p}/health`, { signal: AbortSignal.timeout(500) });
          if (r.ok) {
            const j = await r.json();
            if (j.service === 'juscite') { runtimePort = p; break; }
          }
        } catch { /* keep scanning */ }
      }
    }
    if (runtimePort) {
      const h = await fetch(`http://127.0.0.1:${runtimePort}/health`).then((r) => r.json()).catch(() => null);
      if (h?.status === 'ok') { base = `http://127.0.0.1:${runtimePort}`; return h; }
    }
    await sleep(1000);
  }
  throw new Error('runtime not discovered within 180s');
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep null */ }
  return { status: res.status, json, text };
}
const threadList = async () => {
  const r = await api('/v1/threads');
  const arr = Array.isArray(r.json) ? r.json : (r.json?.threads ?? []);
  return arr;
};
// GET /v1/threads/:id/turns is POST-only (method_not_allowed); the wire face
// carries the turns inside the thread detail (GET /v1/threads/:id).
const turnsOf = async (tid) => {
  const r = await api(`/v1/threads/${tid}`);
  return Array.isArray(r.json?.turns) ? r.json.turns : [];
};

async function waitThreadForPrompt(prompt, timeout = 60000, opts = {}) {
  const needle = prompt.slice(0, 12);
  // strict mode (bug-hunt): when createdAfter is given, ONLY a thread created
  // after that instant may match. The V3 prompt repeats across attempts, so
  // the old 15s-fallback (trust arr[0]) kept matching the PREVIOUS round's
  // thread whose title was already generated - the just-created thread (title
  // still pending) was skipped, and the stale thread's dead turn starved the
  // attach window (snapshot-proofed across 4 rounds).
  const strict = Boolean(opts.createdAfter);
  const sinceIso = opts.createdAfter ? new Date(opts.createdAfter).toISOString() : '';
  const deadline = Date.now() + timeout;
  let fallbackAt = Date.now() + 15000;
  while (Date.now() < deadline) {
    const arr = await threadList();
    const hit = arr.find((t) => String(t.title ?? '').includes(needle)
      && (!strict || String(t.createdAt ?? '') >= sinceIso));
    if (hit) return hit;
    // non-strict callers keep the legacy fallback (title derivation may strip
    // command prefixes / punctuation; after 15s trust the newest row)
    if (!strict && arr.length > 0 && Date.now() > fallbackAt) return arr[0];
    await sleep(1000);
  }
  return null;
}
async function waitRunningTurn(tid, timeout = 60000) {
  // A2 (CD-2): 200ms poll + no early-exit - a turn that completes FAST used to
  // return null here (the 8s early-exit fired on a completed last turn), which
  // starved V3/V4 of their attach window. Now: poll the full window; only a
  // STABLE completed turn (same terminal id across 3 consecutive polls) gives
  // up this attempt, so the caller retries with a fresh send.
  const deadline = Date.now() + timeout;
  let stableDone = null, stableCount = 0;
  while (Date.now() < deadline) {
    const turns = await turnsOf(tid);
    const running = turns.find((t) => t.status === 'running');
    if (running) return running;
    const last = turns.at(-1);
    if (last && last.status !== 'running') {
      const key = last.id ?? '';
      if (key && key === stableDone) { stableCount += 1; } else { stableDone = key; stableCount = 1; }
      if (stableCount >= 3) return null;
    } else {
      stableDone = null; stableCount = 0;
    }
    await sleep(200);
  }
  return null;
}
async function interruptTurn(tid, turnId) {
  try { await api(`/v1/threads/${tid}/turns/${turnId}/interrupt`, { method: 'POST', body: { discard: true } }); } catch { /* best effort */ }
}

// ---------------------------------------------------------------- page helpers
let browser;
let page;
async function attach() {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
      const pages = browser.contexts()[0].pages();
      page = pages.find((p) => /index\.html|workbench/i.test(p.url())) ?? pages[0];
      if (page) {
        await page.bringToFront();
        // bug-hunt: side-register a frame recorder inside the renderer (the
        // main process broadcasts {streamId, data: frame|frame[]} in batches;
        // extra ipcRenderer.on listeners are multi-handler safe). Zero-distortion
        // observation of approval_requested arrival at the renderer layer.
        await page.evaluate(() => {
          if (typeof window.dsGui === 'undefined') return 'no-dsGui';
          window.__probeFrames = [];
          window.dsGui.onSseEvent((p) => {
            const arr = Array.isArray(p?.data) ? p.data : (p?.data != null ? [p.data] : []);
            for (const d of arr) {
              window.__probeFrames.push({
                t: Date.now(), sid: p?.streamId ?? null,
                kind: d?.kind ?? null, approvalId: d?.approvalId ?? null,
              });
            }
          });
          return 'registered';
        }).catch(() => 'register-failed');
        return;
      }
    } catch { /* retry */ }
    await sleep(1000);
  }
  throw new Error('CDP attach failed');
}
async function waitComposer(timeout = 120000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const st = await page.evaluate(() => {
      const t = [...document.querySelectorAll('textarea')].pop();
      return t ? { disabled: t.disabled, ph: t.placeholder } : null;
    }).catch(() => null);
    if (st && !st.disabled) return st;
    await sleep(1500);
  }
  throw new Error('composer never enabled');
}
const bodyText = () => page.evaluate(() => document.body.innerText);
const shot = async (name) => {
  const p = join(SHOT_DIR, name);
  await page.screenshot({ path: p });
  console.log(`[shot] ${p}`);
  return p;
};
async function clipFor(needle, name) {
  const rect = await page.evaluate((t) => {
    const leaves = [...document.querySelectorAll('body *')]
      .filter((e) => e.children.length === 0 && (e.textContent || '').includes(t));
    if (leaves.length === 0) return null;
    let el = leaves[leaves.length - 1];
    for (let i = 0; i < 8 && el; i++) {
      if (String(el.className || '').includes('rounded-[22px]')) break;
      el = el.parentElement;
    }
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return {
      x: Math.max(0, Math.floor(r.x - 10)),
      y: Math.max(0, Math.floor(r.y - 10)),
      width: Math.min(window.innerWidth - Math.max(0, Math.floor(r.x - 10)), Math.ceil(r.width + 20)),
      height: Math.min(window.innerHeight - Math.max(0, Math.floor(r.y - 10)), Math.ceil(r.height + 20)),
    };
  }, needle).catch(() => null);
  if (!rect || rect.width < 20 || rect.height < 20) return null;
  const p = join(SHOT_DIR, name);
  await page.screenshot({ path: p, clip: rect });
  console.log(`[shot] ${p} (clip)`);
  return p;
}
/** JS click (bubbling MouseEvent): avoids floating-menu mouseup landing on a
 * neighbouring row after the first click re-lays-out the menu. */
async function clickExactButton(text, { last = false } = {}) {
  return page.evaluate(({ text, last }) => {
    const hit = (e) => (e.offsetWidth || e.offsetHeight) && (e.textContent || '').trim() === text;
    let els = [...document.querySelectorAll('button')].filter(hit);
    if (els.length === 0) els = [...document.querySelectorAll('[role=button],a')].filter(hit);
    if (els.length === 0) {
      els = [...document.querySelectorAll('div,span')].filter((e) => e.children.length === 0 && hit(e));
    }
    const el = last ? els[els.length - 1] : els[0];
    if (!el) return false;
    el.scrollIntoView({ block: 'center' });
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    return true;
  }, { text, last }).catch(() => false);
}
async function clickModelRow(text) {
  return page.evaluate((text) => {
    const menus = [...document.querySelectorAll('[role=menu]')].filter((m) => m.offsetWidth || m.offsetHeight);
    const scope = menus[menus.length - 1] ?? document;
    const els = [...scope.querySelectorAll('button')]
      .filter((e) => (e.offsetWidth || e.offsetHeight) && (e.textContent || '').trim() === text);
    const el = els[0];
    if (!el) return false;
    el.scrollIntoView({ block: 'center' });
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    return true;
  }, text).catch(() => false);
}
async function newConversation() {
  for (let attempt = 0; attempt < 2; attempt++) {
    const ok = await clickExactButton('新建会话');
    if (!ok) return false;
    // wait for the welcome composer: proves the active-thread switch happened
    // (sending before it lands creates a background thread the view never opens)
    for (let i = 0; i < 14; i++) {
      const st = await page.evaluate(() => {
        const t = [...document.querySelectorAll('textarea')].find((x) => x.offsetWidth || x.offsetHeight);
        return t ? { ph: t.placeholder, disabled: t.disabled } : null;
      }).catch(() => null);
      if (st && !st.disabled && /输入后发送|自动新建会话/.test(st.ph ?? '')) return true;
      await sleep(500);
    }
    await sleep(800);
  }
  return false;
}
async function sendPrompt(prompt) {
  await waitComposer(30000);
  const ta = page.locator('textarea:visible').last();
  await ta.click();
  await ta.fill(prompt);
  await ta.press('Enter');
}
async function settleTurn(tid, turnId) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await interruptTurn(tid, turnId);
    for (let i = 0; i < 12; i++) {
      const turns = await turnsOf(tid);
      const t = turns.find((x) => x.id === turnId);
      if (!t || t.status !== 'running') return t?.status ?? 'gone';
      await sleep(500);
    }
  }
  return 'still-running';
}
async function waitRuntimeOnline(timeout = 60000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const h = await api('/health').catch(() => ({ status: 0 }));
    const uiOffline = await page.evaluate(() => document.body.innerText.includes('请先连接运行时')).catch(() => true);
    if (h.status === 200 && !uiOffline) return true;
    await sleep(1000);
  }
  return false;
}
async function openThreadByTitle(needle) {
  const ok = await page.evaluate((needle) => {
    const els = [...document.querySelectorAll('body *')]
      .filter((e) => e.children.length === 0 && (e.textContent || '').includes(needle));
    const el = els[els.length - 1];
    if (!el) return false;
    el.scrollIntoView({ block: 'center' });
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    return true;
  }, needle).catch(() => false);
  await sleep(2500);
  return ok;
}
function extractReply(body, prompt) {
  const idx = body.lastIndexOf(prompt.slice(0, 20));
  const seg = idx >= 0 ? body.slice(idx) : body;
  return seg.split('\n').map((l) => l.trim())
    .filter((l) => l.length > 0 && l !== prompt
      && !/^向智能体提问|^输入后发送|^新建会话|^设置|^欢迎|^自动$|^高$/.test(l))
    .join(' ').replace(/\s+/g, ' ').trim().slice(0, 700);
}
function duplication(text) {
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
  return {
    lrs: best.slice(0, 80),
    lrsLen: best.length,
    repeatedSentences: [...seen.entries()].filter(([, c]) => c > 1),
  };
}
async function waitReply(prompt, timeout = 180000) {
  const deadline = Date.now() + timeout;
  let prev = ''; let stable = 0; let reply = ''; let fail = false; let lastShot = 0;
  while (Date.now() < deadline) {
    await sleep(2500);
    const body = await bodyText();
    if (/turn failed|UNIQUE constraint|missing_model_auth/i.test(body)) fail = true;
    if (!fail && Date.now() - lastShot > 12000) { lastShot = Date.now(); await page.screenshot({ path: join(SHOT_DIR, `progress-${Date.now()}.png`) }).catch(() => {}); }
    reply = extractReply(body, prompt);
    if (reply.length > 0 && reply === prev) { stable += 2500; if (stable >= 5000) break; } else stable = 0;
    prev = reply;
  }
  return { reply, fail, body: await bodyText() };
}

// ---------------------------------------------------------------- checks
async function checkReplyAndUsage() {
  const prompt = '请用大约一百字介绍《民法典》的七编结构，直接开始正文，不要使用列表。';
  await newConversation();
  await waitComposer();
  await page.locator('textarea:visible').last().fill(prompt);
  const typed = await shot('01-typed.png');
  await page.locator('textarea:visible').last().press('Enter');
  const { reply, fail, body } = await waitReply(prompt);
  const dup = duplication(reply);
  const finalShot = await shot('01-reply-final.png');
  const replyPass = !fail && reply.length >= 20 && dup.lrsLen < 40 && dup.repeatedSentences.length === 0;
  push('V1-reply-no-duplicate', replyPass,
    `replyLen=${reply.length} lrsLen=${dup.lrsLen} repeatedSentences=${dup.repeatedSentences.length} fail=${fail} :: ${reply.slice(0, 120)}`,
    [typed, finalShot]);

  const thread = await waitThreadForPrompt(prompt, 15000);
  evidence.thread1 = thread ? { id: thread.id, title: thread.title, model: thread.model } : null;

  const usageEls = await page.evaluate(() => [...document.querySelectorAll('.ds-composer-usage-tokens')]
    .map((e) => ({ text: (e.textContent || '').trim(), visible: !!(e.offsetWidth || e.offsetHeight) })));
  let usageShot = null;
  try { usageShot = join(SHOT_DIR, '02-usage.png'); await page.locator('.ds-composer-usage-tokens').first().screenshot({ path: usageShot }); } catch { usageShot = null; }
  const usageApi = thread ? await api(`/v1/usage?group_by=thread`) : { json: null };
  const buckets = usageApi.json?.buckets ?? [];
  const bucket = thread ? buckets.find((b) => b.thread_id === thread.id) : null;
  const usagePass = usageEls.some((e) => e.visible && /token/i.test(e.text) && /回合/.test(e.text)) || Boolean(bucket);
  push('V2-usage-display', usagePass,
    `UI=${JSON.stringify(usageEls)} apiBucket=${bucket ? JSON.stringify(bucket).slice(0, 160) : 'none'}`,
    usageShot ? [usageShot] : []);
  evidence.usage = { ui: usageEls, bucket };
  return thread;
}

async function checkApproval() {
  const prompt = '请系统论述《民法典》合同编中缔约过失责任的构成要件、类型与赔偿范围，不少于八百字。';
  for (let attempt = 1; attempt <= 3; attempt++) {
    await newConversation();
    await waitComposer();
    await sendPrompt(prompt);
    // strict thread matching (bug-hunt): only a thread created around THIS
    // send may attach - the repeated prompt previously matched the previous
    // attempt's already-renamed thread and starved the attach window
    const thread = await waitThreadForPrompt(prompt, 60000, { createdAfter: Date.now() - 3000 });
    if (!thread) continue;
    const turn = await waitRunningTurn(thread.id, 60000);
    if (!turn) {
      // bug-hunt: record the thread/turn state at the failed attach so the
      // timing question (C) is answerable from evidence alone
      const snap = {
        at: new Date().toISOString(), attempt, threadId: thread.id,
        turns: (await turnsOf(thread.id)).map((t) => ({ id: t.id, status: t.status })),
        threadsTop5: (await threadList()).slice(0, 5).map((t) => ({ id: t.id, title: t.title, status: t.status, updatedAt: t.updatedAt })),
      };
      (evidence.approvalAttachFailures ??= []).push(snap);
      console.log('[approval] no running turn to attach to', JSON.stringify(snap.turns));
      continue;
    }

    const askP = fetch(`${base}/v1/runtime/approvals/ask`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ threadId: thread.id, tool: 'todo_write', args: { items: ['验收测试'] }, policy: 'on-request' }),
    }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));

    let appeared = false;
    for (let i = 0; i < 30; i++) {
      const body = await bodyText();
      if (body.includes('需要审批')) { appeared = true; break; }
      await sleep(1000);
    }
    if (!appeared) {
      // bug-hunt: settle first (interrupt releases the server-side ask hold),
      // then wait the ask out to 40s so status+body distinguish A (4xx/5xx
      // rejected) from B (200 accepted but card never rendered)
      const frameObs = await page.evaluate(() => {
        const fr = window.__probeFrames ?? [];
        const approval = fr.filter((f) => f.kind === 'approval_requested');
        const delta = fr.filter((f) => f.kind === 'assistant_text_delta' || f.kind === 'assistant_reasoning_delta');
        // grab the chat store straight from the React fiber tree: does the
        // store actually hold the approval block at this moment?
        let store = null;
        try {
          const root = document.getElementById('root') ?? document.body;
          const fiberKey = Object.keys(root).find((k) => k.startsWith('__reactContainer') || k.startsWith('__reactFiber'));
          if (fiberKey) {
            const seen = new Set();
            const queue = [root[fiberKey]];
            let visited = 0;
            outer: while (queue.length > 0 && visited < 40000) {
              const f = queue.shift();
              if (!f || seen.has(f)) continue;
              seen.add(f);
              visited += 1;
              let hook = f.memoizedState;
              let hops = 0;
              while (hook && hops < 60) {
                const cand = hook.memoizedState;
                // selector-projection shape: useChatStore((s) => ({blocks, ...}))
                // memoizes the projected OBJECT in the hooks chain
                if (cand && typeof cand === 'object' && !Array.isArray(cand) && Array.isArray(cand.blocks)) {
                  store = {
                    via: 'projection',
                    blocksLen: cand.blocks.length,
                    kinds: cand.blocks.reduce((acc, b) => { const k = b.kind ?? '?'; acc[k] = (acc[k] ?? 0) + 1; return acc; }, {}),
                    approvalBlocks: cand.blocks.filter((b) => b.kind === 'approval').map((b) => ({ id: b.id, status: b.status, approvalId: b.approvalId })),
                    last4: cand.blocks.slice(-4).map((b) => ({ kind: b.kind, id: String(b.id ?? '').slice(0, 30), status: b.status })),
                  };
                  break outer;
                }
                if (cand && typeof cand === 'function' && typeof cand.getState === 'function') {
                  try {
                    const st = cand.getState();
                    if (st && Array.isArray(st.blocks)) {
                      store = {
                        activeThreadId: st.activeThreadId ?? null,
                        busy: st.busy ?? null,
                        blocksLen: st.blocks.length,
                        kinds: st.blocks.reduce((acc, b) => { const k = b.kind ?? '?'; acc[k] = (acc[k] ?? 0) + 1; return acc; }, {}),
                        approvalBlocks: st.blocks.filter((b) => b.kind === 'approval').map((b) => ({ id: b.id, status: b.status, approvalId: b.approvalId })),
                        last4: st.blocks.slice(-4).map((b) => ({ kind: b.kind, id: String(b.id ?? '').slice(0, 30), status: b.status })),
                        error: st.error ? String(st.error).slice(0, 120) : null,
                      };
                      break outer;
                    }
                  } catch { /* keep walking */ }
                }
                hook = hook.next;
                hops += 1;
              }
              if (f.child) queue.push(f.child);
              if (f.sibling) queue.push(f.sibling);
              if (f.return) queue.push(f.return);
            }
          } else store = { error: 'no-fiber-key' };
        } catch (e) { store = { error: String(e).slice(0, 120) }; }
        return {
          totalFrames: fr.length,
          approvalRequestedInRenderer: approval.map((f) => ({ sid: f.sid, approvalId: f.approvalId, t: f.t })),
          deltaSids: [...new Set(delta.map((f) => f.sid))],
          store,
          last10: fr.slice(-10).map((f) => ({ kind: f.kind, sid: (f.sid ?? '').slice(0, 8) })),
        };
      }).catch(() => ({ error: 'evaluate-failed' }));
      evidence.approvalFrameObs = frameObs;
      console.log('[approval] frameObs', JSON.stringify(frameObs));
      const settled = await settleTurn(thread.id, turn.id);
      const askEarly = await Promise.race([askP, sleep(40000).then(() => ({ status: 0, json: null, timeout: true }))])
        .catch((e) => ({ status: -1, json: null, fetchError: String(e) }));
      const askBodyExcerpt = JSON.stringify(askEarly?.json ?? null)?.slice(0, 300) ?? 'null';
      (evidence.approvalAskFailures ??= []).push({
        at: new Date().toISOString(), attempt, threadId: thread.id, turnId: turn.id,
        status: askEarly?.status ?? null, bodyExcerpt: askBodyExcerpt, settled,
      });
      if (askEarly && askEarly.status !== 200) continue;
      evidence.approval = { threadId: thread.id, turnId: turn.id, cardAppeared: false, ask: askEarly, settled };
      push('V3-approval-card', false,
        `approval card did not render within 30s; askStatus=${askEarly?.status} askBody=${askBodyExcerpt} settled=${settled}`,
        [await shot('03-approval-missing.png')]);
      return;
    }
    const cardShot = await shot('03-approval-card.png');
    const clipShot = await clipFor('需要审批', '03-approval-card-clip.png');
    const clicked = await clickExactButton('允许', { last: true });
    let allowedSeen = false;
    for (let i = 0; i < 20; i++) {
      const body = await bodyText();
      if (body.includes('已允许')) { allowedSeen = true; break; }
      await sleep(500);
    }
    const allowedShot = await shot('03-approval-allowed.png');
    const res = await Promise.race([askP, sleep(30000).then(() => ({ status: 0, json: null, timeout: true }))]);
    const pass = appeared && clicked && res.status === 200 && res.json?.required === true && /allow/i.test(String(res.json?.decision));
    push('V3-approval-card', pass,
      `appeared=true clickedAllow=${clicked} uiStatusText=${allowedSeen} api=${JSON.stringify(res.json)} status=${res.status}`,
      [cardShot, ...(clipShot ? [clipShot] : []), allowedShot]);
    evidence.approval = { threadId: thread.id, turnId: turn.id, uiStatusText: allowedSeen, api: res.json, status: res.status };
    evidence.approval.settled = await settleTurn(thread.id, turn.id);
    return;
  }
  push('V3-approval-card', false, 'could not attach an approval to a running turn (2 attempts)', []);
}

async function checkQuestions() {
  const prompt = '请详细说明《民法典》物权编中善意取得制度的适用条件与法律效果，不少于八百字。';
  for (let attempt = 1; attempt <= 3; attempt++) {
    await newConversation();
    await waitComposer();
    await sendPrompt(prompt);
    const thread = await waitThreadForPrompt(prompt, 60000);
    if (!thread) continue;
    const turn = await waitRunningTurn(thread.id, 60000);
    if (!turn) continue;

    const questions = [{
      header: '验收测试', id: 'q1', question: '请选择一项作为回填测试',
      options: [{ label: '红色', description: '选项一' }, { label: '蓝色', description: '选项二' }],
    }];
    const askP = fetch(`${base}/v1/runtime/user-inputs/ask`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ threadId: thread.id, prompt: '请选择测试选项', questions }),
    }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));

    let appeared = false;
    for (let i = 0; i < 30; i++) {
      const body = await bodyText();
      if (body.includes('需要你的输入')) { appeared = true; break; }
      await sleep(1000);
    }
    if (!appeared) {
      const askEarly = await Promise.race([askP, sleep(1000).then(() => null)]);
      await settleTurn(thread.id, turn.id);
      if (askEarly && askEarly.status !== 200) continue;
      push('V4-question-form', false, 'question form did not render within 30s', [await shot('04-question-missing.png')]);
      return;
    }
    const formShot = await shot('04-question-form.png');
    const clipShot = await clipFor('需要你的输入', '04-question-form-clip.png');
    const picked = await clickExactButton('红色', { last: true });
    await sleep(400);
    const submitted = await clickExactButton('提交', { last: true });
    let submittedSeen = false;
    for (let i = 0; i < 20; i++) {
      const body = await bodyText();
      if (body.includes('已提交')) { submittedSeen = true; break; }
      await sleep(500);
    }
    const submittedShot = await shot('04-question-submitted.png');
    const res = await Promise.race([askP, sleep(30000).then(() => ({ status: 0, json: null, timeout: true }))]);
    const answers = res.json?.answers ?? [];
    const pass = appeared && picked && submitted && res.status === 200 && res.json?.status === 'submitted'
      && answers.some((a) => String(a.label ?? '').includes('红色') || String(a.value ?? '').includes('红色'));
    push('V4-question-form', pass,
      `appeared=true picked=${picked} submitted=${submitted} uiStatusText=${submittedSeen} api=${JSON.stringify(res.json)} status=${res.status}`,
      [formShot, ...(clipShot ? [clipShot] : []), submittedShot]);
    evidence.questions = { threadId: thread.id, turnId: turn.id, uiStatusText: submittedSeen, api: res.json, status: res.status };
    evidence.questions.settled = await settleTurn(thread.id, turn.id);
    return;
  }
  push('V4-question-form', false, 'could not attach a question to a running turn (2 attempts)', []);
}

async function checkSkillInjection() {
  const prompt = '/adminvalue 请用一句话说明行政裁量基准的作用。';
  await newConversation();
  await waitComposer();
  await sendPrompt(prompt);
  const thread = await waitThreadForPrompt(prompt, 60000);
  if (!thread) {
    push('V5-skill-injection', false, 'thread not created', [await shot('05-skill-no-thread.png')]);
    return;
  }
  // Replay SSE from 0: the pipeline_stage injected frame is persisted.
  const state = await openSse({ base, token: '' }, thread.id, { sinceSeq: 0 });
  const deadline = Date.now() + 20000;
  let frames = [];
  while (Date.now() < deadline) {
    frames = parseFrames(state);
    if (frames.some((f) => f.kind === 'pipeline_stage')) break;
    await sleep(300);
  }
  state.abort();
  const stage = frames.find((f) => f.kind === 'pipeline_stage' && (f.data?.stage === 'input_remembered' || f.data?.details));
  const details = stage?.data?.details ?? stage?.data ?? {};
  const active = details.activeSkillIds ?? [];
  const activations = details.activations ?? [];
  const instructions = String(details.instructions ?? '');
  const toolDiag = await api('/v1/runtime/tools');
  const lastInjection = toolDiag.json?.skills?.lastInjection ?? null;
  const diagActive = lastInjection?.activeSkillIds ?? [];
  const wait = await waitReply(prompt, 120000);
  const finalShot = await shot('05-skill-injection.png');
  const pass = active.length > 0 && (activations.length > 0 || instructions.includes('Active Skill'))
    && (diagActive.length > 0 || lastInjection !== null);
  push('V5-skill-injection', pass,
    `sseStage=${stage?.data?.stage ?? 'none'} activeSkillIds=${JSON.stringify(active)} activations=${activations.length} injectedBytes=${details.injectedBytes ?? 'n/a'} diagActive=${JSON.stringify(diagActive)} replyLen=${wait.reply.length}`,
    [finalShot]);
  evidence.skillInjection = {
    stage: stage?.data?.stage ?? null,
    activeSkillIds: active,
    activations: activations.map((a) => ({ skillId: a.skillId, reason: a.reason, score: a.score })),
    injectedBytes: details.injectedBytes ?? null,
    instructionsExcerpt: instructions.slice(0, 300),
    diagnosticsLastInjection: lastInjection ? { activeSkillIds: diagActive, injectedBytes: lastInjection.injectedBytes } : null,
  };
}

async function checkKnowledgeCitation() {
  const marker = '蓝鲸协议甲';
  const doc = `# 验收合成文献\n\n${marker}：本条为合成验收语料，仅用于引用格式验证。\n\n作者：张三，李四\n本文载《法学研究》2023年第5期。doi:10.1234/juscite.2023.0456\n`;
  const write = await api('/v1/knowledge/file', { method: 'POST', body: { path: '验收合成文献.md', content: doc } });
  // tags drive source-type detection -> journal_article so the citation is a
  // GB/T 7714 [J] entry (probe-b5-c3 fixture pattern)
  await api('/v1/knowledge/file', {
    method: 'POST',
    body: { path: '验收合成文献.meta.json', content: JSON.stringify({ tags: ['期刊', '法学'], category: '论文', confidence: 'high' }) },
  });
  const sync = await api('/v1/knowledge/sync', { method: 'POST', body: {} });
  const search = await api(`/v1/knowledge/search?q=${encodeURIComponent(marker)}&include_content=true`);
  const retrieve = await api(`/v1/knowledge/retrieve?q=${encodeURIComponent(marker)}`);
  const citations = retrieve.json?.citations ?? [];
  const gbt = citations.find((c) => String(c).includes('张三') && String(c).includes('[J]') && String(c).includes('法学研究') && String(c).includes('2023'));
  evidence.knowledgeApi = {
    writeStatus: write.status, syncStatus: sync.status,
    hits: (search.json?.hits ?? []).length, citations: citations.slice(0, 4),
  };

  const prompt = `请调用 knowledge_search 工具，检索关键词「${marker}」，然后把返回结果里的 citation 字段原样输出，不要改动，也不要省略。`;
  await waitRuntimeOnline();
  await newConversation();
  await waitComposer();
  await sendPrompt(prompt);
  const thread = await waitThreadForPrompt(prompt, 60000);
  let wait = await waitReply(prompt, 150000);
  // the send may create the thread without the view following it; open the
  // knowledge thread explicitly so the citation is on screen for the shot
  if (!String(wait.body).includes('knowledge_search') && thread) {
    await openThreadByTitle('knowledge_search');
    wait = { ...wait, body: await bodyText() };
  }
  const finalShot = await shot('06-knowledge-citation.png');
  const body = wait.body;
  const uiCitation = body.includes('张三') && body.includes('[J]') && body.includes('法学研究') && /2023/.test(body);
  let toolItem = null;
  let toolOutput = '';
  if (thread) {
    const turns = await turnsOf(thread.id);
    for (const t of turns) {
      for (const item of (t.items ?? [])) {
        if (item.kind !== 'tool_result' && item.kind !== 'tool_call') continue;
        const blob = JSON.stringify(item);
        if (blob.includes(marker) || blob.includes('法学研究') || blob.includes('张三')) {
          toolItem = { kind: item.kind, name: item.toolName ?? item.name, status: item.status };
          toolOutput = String(item.output ?? '').slice(0, 600);
          break;
        }
      }
      if (toolItem) break;
    }
  }
  const toolCitation = /张三/.test(toolOutput) && /\[J\]/.test(toolOutput) && /法学研究/.test(toolOutput);
  const pass = Boolean(gbt) && (uiCitation || toolCitation);
  push('V6-knowledge-citation', pass,
    `apiCitation=${gbt ? gbt.slice(0, 140) : 'MISSING'} uiCitation=${uiCitation} toolItem=${JSON.stringify(toolItem)} toolCitation=${toolCitation} toolOutput=${JSON.stringify(toolOutput.slice(0, 160))}`,
    [finalShot]);
  evidence.knowledgeUi = { uiCitation, toolItem, toolCitation, toolOutput: toolOutput.slice(0, 600), bodyExcerpt: body.slice(-1200) };
}

async function checkAttachment() {
  const dir = join(process.env.TEMP ?? '.', 'vision030-synth');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, '验收附件-海豚计划.txt');
  writeFileSync(file, '验收附件标记词：海豚计划乙。请复述这个标记词。\n', 'utf8');
  await waitRuntimeOnline();
  await newConversation();
  await waitComposer();
  const input = page.locator('input[type=file][accept="*/*"]').last();
  await input.setInputFiles(file);
  let chipSeen = false;
  for (let i = 0; i < 20; i++) {
    const body = await bodyText();
    if (body.includes('验收附件-海豚计划')) { chipSeen = true; break; }
    await sleep(500);
  }
  const chipShot = await shot('07-attachment-chip.png');
  const prompt = '请阅读我上传的附件，并只回复其中的标记词。';
  await sendPrompt(prompt);
  const thread = await waitThreadForPrompt(prompt, 60000);
  const wait = await waitReply(prompt, 120000);
  const finalShot = await shot('07-attachment-conversation.png');
  const body = wait.body;
  let attachmentId = null;
  let turnUserItem = null;
  if (thread) {
    const turns = await turnsOf(thread.id);
    for (const t of turns) {
      for (const item of (t.items ?? [])) {
        const ids = item?.meta?.attachmentIds ?? item?.attachmentIds ?? [];
        if (Array.isArray(ids) && ids.length > 0) { attachmentId = ids[0]; turnUserItem = { kind: item.kind, role: item.role }; }
      }
    }
  }
  let meta = null;
  if (attachmentId) meta = (await api(`/v1/attachments/${attachmentId}`)).json;
  const metaName = meta?.attachment?.name ?? meta?.name ?? '';
  const pass = chipSeen && body.includes('验收附件-海豚计划') && Boolean(attachmentId)
    && String(metaName).includes('验收附件-海豚计划');
  push('V7-attachment', pass,
    `chip=${chipSeen} uiName=${body.includes('验收附件-海豚计划')} attachmentId=${attachmentId ?? 'none'} metaName=${JSON.stringify(metaName)} replyHasMarker=${body.includes('海豚计划乙')}`,
    [chipShot, finalShot]);
  evidence.attachment = { chipSeen, attachmentId, metaName, meta, replyHasMarker: body.includes('海豚计划乙'), userItem: turnUserItem };
}

async function checkModelSwitch() {
  await waitRuntimeOnline();
  const conv1 = await newConversation();
  await waitComposer();
  const btn = page.locator('button[aria-label="模型与推理设置"]').first();
  await btn.click();
  await sleep(1200);
  const providerClicked = await clickModelRow('DeepSeek');
  await sleep(1200);
  const pickerShot = await shot('08-model-picker.png');
  const rowClicked = await clickModelRow('glm-5.3');
  await sleep(1500);
  const label = (await btn.innerText().catch(() => '')).replace(/\s+/g, ' ');
  const selectedShot = await shot('08-model-selected.png');

  // send a turn with the selected model on a fresh conversation. The thread
  // row keeps the model it was created with (createThread passes no model),
  // so the proof is the per-turn model chip the shell renders under the user
  // message (rememberTurnModel(userMessageItemId, userModelChip)).
  const conv2 = await newConversation();
  await waitComposer();
  const prompt = '只回复两个字：收到';
  await sendPrompt(prompt);
  const thread = await waitThreadForPrompt(prompt, 60000);
  const wait = await waitReply(prompt, 120000);
  const turnShot = await shot('08-model-switch-turn.png');
  let detail = null;
  let listModel = null;
  if (thread) {
    detail = (await api(`/v1/threads/${thread.id}`)).json;
    listModel = thread.model;
  }
  const info = await api('/v1/runtime/info');
  const models = info.json?.models ?? {};
  const expected = 'glm-5.3';
  // 芯片轮询（2026-11-18）：vendor 芯片渲染竞态族（§10/§13 既载）下单次采样会把
  // 「当轮缺席」误判为回归——改 60s 轮询，缺席到底才判 FAIL（同 V3 waitThreadForPrompt 先例）。
  const sampleChips = () => page.evaluate(() => {
    const btnEl = document.querySelector('button[aria-label="模型与推理设置"]');
    const composerY = btnEl ? btnEl.getBoundingClientRect().y : window.innerHeight;
    return [...document.querySelectorAll('body *')]
      .filter((e) => e.children.length === 0 && /^glm-5\.3$/i.test((e.textContent || '').trim()))
      .map((e) => ({ text: (e.textContent || '').trim(), x: Math.round(e.getBoundingClientRect().x), y: Math.round(e.getBoundingClientRect().y), aboveComposer: e.getBoundingClientRect().y < composerY - 40 }));
  });
  const chipTimeline = [];
  let chips = await sampleChips();
  let chatChip = chips.some((c) => c.aboveComposer && c.x > 300);
  chipTimeline.push({ t: 0, chatChip, n: chips.length });
  for (let i = 1; i <= 30 && !chatChip; i++) {
    await sleep(2000);
    chips = await sampleChips();
    chatChip = chips.some((c) => c.aboveComposer && c.x > 300);
    chipTimeline.push({ t: i * 2, chatChip, n: chips.length });
  }
  evidence.chipRaceProbe = chipTimeline;
  const labelLower = label.toLowerCase();
  const pass = providerClicked && rowClicked && labelLower.includes('glm-5.3') && !labelLower.includes('flash')
    && chatChip && wait.reply.length > 0 && !wait.fail;
  push('V8-model-switch', pass,
    `providerRow=${providerClicked} modelRow=${rowClicked} label=${JSON.stringify(label)} chatChip=${chatChip} chips=${JSON.stringify(chips)} threadRowModel=${listModel} detailModel=${detail?.model} expected=${expected} replyLen=${wait.reply.length} newConv=${conv1}/${conv2}`,
    [pickerShot, selectedShot, turnShot]);
  evidence.modelSwitch = { label, chatChip, chips, listModel, detailModel: detail?.model ?? null, expected, infoModels: models, newConversation: { conv1, conv2 } };
}

// ---------------------------------------------------------------- main
let checksDone = 0;
try {
  await launch();
  const health = await discoverRuntime();
  evidence.health = health;
  evidence.runtimePort = runtimePort;
  const info = await api('/v1/runtime/info');
  evidence.runtimeInfo = {
    approvalPolicy: info.json?.approvalPolicy,
    servedModel: info.json?.servedModel,
    models: info.json?.models,
    delegate: info.json?.delegate,
  };
  console.log('[runtime]', JSON.stringify(evidence.runtimeInfo));
  await attach();
  const comp = await waitComposer();
  console.log('[ui] composer', JSON.stringify(comp));
  await shot('00-home.png');

  await checkReplyAndUsage(); checksDone++;
  await checkApproval(); checksDone++;
  await checkQuestions(); checksDone++;
  await checkSkillInjection(); checksDone++;
  await checkKnowledgeCitation(); checksDone++;
  await checkAttachment(); checksDone++;
  await checkModelSwitch(); checksDone++;
} catch (err) {
  console.error('[fatal]', err?.stack || String(err));
  results.push({ id: 'fatal', pass: false, note: String(err?.message ?? err), shots: [] });
  try { await shot('99-fatal.png'); } catch { /* best effort */ }
} finally {
  evidence.appLogTail = child?.appLog?.().slice(-4000) ?? '';
  writeFileSync(join(SHOT_DIR, 'evidence.json'), JSON.stringify(evidence, null, 2));
  console.log(`[evidence] ${join(SHOT_DIR, 'evidence.json')}`);
  try { spawnSync('taskkill', ['/IM', 'Juscite.exe', '/T', '/F'], { stdio: 'ignore' }); } catch { /* best effort */ }
  spawnSync('powershell', ['-NoProfile', '-Command',
    'Get-Process -Name Juscite,opencode -ErrorAction SilentlyContinue | Stop-Process -Force'], { stdio: 'ignore' });
  const failed = results.filter((r) => !r.pass);
  console.log(`SUMMARY checks=${results.length} passed=${results.length - failed.length} failed=${failed.length}`);
  process.exit(failed.length === 0 ? 0 : 1);
}
