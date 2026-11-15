/**
 * vis030-lib — shared helpers for the D:\JusciteVision030 vision retest.
 * Launch pattern follows probes/probe-l5-watchdog.mjs (cleaned env + CDP),
 * interaction pattern follows probes/vision-retest.mjs (composer fill/poll).
 * KEY discipline: runtime/.env is parsed in-process, never printed, never logged.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const WORKSPACE_ROOT = fileURLToPath(new URL('../..', import.meta.url)); // probes/ -> repo -> workspace
const REPO = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(join(WORKSPACE_ROOT, '.tools', 'package.json'));

export const APP_EXE = 'D:/JusciteVision030/Juscite.exe';
export const CDP_PORT = 9333;

/** parse runtime/.env into an object; value never leaves this process except as child env */
export function parseDotEnv() {
  const p = join(REPO, 'runtime', '.env');
  if (!existsSync(p)) throw new Error('runtime/.env missing');
  const out = {};
  for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

const STRIP_ENV = ['JUSCITE_API_KEY', 'JUSCITE_BASE_URL', 'JUSCITE_MODEL', 'DEEPSEEK_API_KEY', 'KIMI_API_KEY',
  'OPENCODE_PROVIDER_API_KEY', 'OPENCODE_PROVIDER_BASE_URL', 'OPENCODE_MODEL', 'JUSCITE_DELEGATE',
  'HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy'];

/** spawn the installed app; key channel = settings apiKey (field-test 通道二:
 *  userData juscite-settings.json carries ONLY apiKey -> baseURL/model fall
 *  back to the runtime's built-in zhipu coding-plan defaults, verified working).
 *  The key never appears in logs, console or reports. */
export function launchApp({}) {
  const dotenv = parseDotEnv();
  const key = dotenv.OPENCODE_PROVIDER_API_KEY;
  if (!key || key.length < 8) throw new Error('OPENCODE_PROVIDER_API_KEY missing in runtime/.env (len<8, not printed)');
  const env = { ...process.env };
  for (const k of STRIP_ENV) delete env[k];
  // pre-write userData settings (channel two) - key value only in file, never printed
  const ud = join(process.env.APPDATA ?? '', 'Juscite');
  mkdirSync(ud, { recursive: true });
  writeFileSync(join(ud, 'juscite-settings.json'), JSON.stringify({ version: 1, agents: { juscite: { apiKey: key } } }, null, 2));
  const child = spawn(APP_EXE, [`--remote-debugging-port=${CDP_PORT}`], {
    cwd: 'D:/JusciteVision030',
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const chunks = [];
  child.stdout.on('data', (d) => chunks.push(d));
  child.stderr.on('data', (d) => chunks.push(d));
  child.on('exit', (code) => console.error(`[app] exited code=${code}`));
  child.__chunks = chunks;
  return child;
}

export const appLogTail = (child, n = 4000) => Buffer.concat(child.__chunks).toString('utf8').slice(-n);

/** wait for CDP endpoint then return playwright browser + workbench page (vision-retest page-pick) */
export async function cdpAttach(timeoutMs = 90000) {
  const { chromium } = require('playwright-core');
  const deadline = Date.now() + timeoutMs;
  let lastErr = '';
  while (Date.now() < deadline) {
    try {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
      const ctx = browser.contexts()[0];
      const pages = ctx.pages();
      const page = pages.find((p) => /index\.html|workbench/i.test(p.url())) ?? pages[0];
      if (page) return { browser, page };
      lastErr = `no page among ${pages.length}`;
    } catch (e) {
      lastErr = String(e.message || e).slice(0, 120);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`CDP attach failed within ${timeoutMs}ms: ${lastErr}`);
}

/** find the app runtime HTTP port: JUSCITE_READY in app stdout, else scan 8899..8948 /health */
export async function findRuntimePort(child, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  let port = null;
  while (Date.now() < deadline && !port) {
    const log = appLogTail(child, 20000);
    const m = log.match(/JUSCITE_READY[^\n]*?"port"\s*:\s*(\d+)/) || log.match(/--port\s+(\d+)/);
    if (m) port = Number(m[1]);
    if (!port) await new Promise((r) => setTimeout(r, 1500));
  }
  if (!port) {
    // fallback scan
    for (let p = 8899; p <= 8948; p++) {
      try {
        const r = await fetch(`http://127.0.0.1:${p}/health`, { signal: AbortSignal.timeout(700) });
        if (r.ok) { const j = await r.json().catch(() => ({})); if (j.service === 'juscite') { port = p; break; } }
      } catch { /* not it */ }
    }
  }
  if (!port) throw new Error('runtime port not discovered');
  const h = await (await fetch(`http://127.0.0.1:${port}/health`)).json();
  return { port, health: h };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
