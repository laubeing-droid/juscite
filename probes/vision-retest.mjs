/**
 * vision-retest - drive the installed Juscite app over CDP (playwright-core),
 * send a message through the real composer, and visually verify the reply.
 * Usage: node probes/vision-retest.mjs --cdp 9333 --msg "你好" [--out <png-prefix>]
 * Output: one JSON line { ok, replyText, modelLabels, pageFlags, shot }.
 * Screenshots land in probes/screenshots/vision/ (gitignored).
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// dependency resolution anchored to the checkout layout (probes/ -> repo root
// -> workspace root holds .tools/) instead of a machine-absolute path
const WORKSPACE_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const require = createRequire(join(WORKSPACE_ROOT, '.tools', 'package.json'));
const { chromium } = require('playwright-core');

const here = dirname(fileURLToPath(import.meta.url));
const shotDir = join(here, '..', 'probes', 'screenshots', 'vision');
mkdirSync(shotDir, { recursive: true });

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
}
const cdpPort = arg('cdp', '9333');
const msg = arg('msg', '你好');
const outPrefix = arg('out', `retest-${Date.now()}`);
const waitMs = Number(arg('wait', '45000'));

const shot = (page, name) => page.screenshot({ path: join(shotDir, `${outPrefix}-${name}.png`), fullPage: false });

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
const ctx = browser.contexts()[0];
const pages = ctx.pages();
const page = pages.find((p) => /index\.html|workbench/i.test(p.url())) ?? pages[0];
if (!page) {
  console.log(JSON.stringify({ ok: false, error: 'no page found over CDP', pages: pages.map((p) => p.url()) }));
  process.exit(1);
}
await page.bringToFront();
await page.waitForTimeout(1500);
await shot(page, '0-home');

// composer: the Workbench input - placeholder varies by state (welcome:
// 输入后发送，系统会自动新建会话…; thread view: 向智能体提问...)
const composer = page.locator('textarea:visible').last();
const composerInfo = await composer.count();
if (composerInfo === 0) {
  const text = (await page.innerText('body')).slice(0, 2500);
  await shot(page, '0-no-composer');
  console.log(JSON.stringify({ ok: false, error: 'composer not found', pageText: text }));
  process.exit(1);
}
await composer.click();
await composer.fill(msg);
await shot(page, '1-typed');
await composer.press('Enter');

// poll the page for a reply / failure markers
const deadline = Date.now() + waitMs;
let replyText = '';
let sawFailure = false;
let lastShotMs = 0;
while (Date.now() < deadline) {
  await page.waitForTimeout(1500);
  const body = await page.innerText('body');
  if (/turn failed|UNIQUE constraint/i.test(body)) sawFailure = true;
  if (Date.now() - lastShotMs > 8000) {
    lastShotMs = Date.now();
    await shot(page, '2-progress');
  }
  // reply heuristic: assistant text blocks accumulate; grab the tail of the
  // transcript that is neither the echoed prompt nor a failure banner
  const texts = body
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && l !== msg && !/turn failed|UNIQUE constraint/i.test(l));
  const joined = texts.join(' ');
  const replyMatch = joined.match(new RegExp(`${msg}([\\s\\S]*)`));
  replyText = replyMatch ? replyMatch[1].replace(/\s+/g, ' ').trim().slice(0, 400) : '';
  // stable for two consecutive polls with non-trivial content = done
  if (replyText.length > 0 && replyText === (globalThis.__prev ?? '')) break;
  globalThis.__prev = replyText;
}
await shot(page, '3-final');

const body = await page.innerText('body');
const modelLabels = [...new Set((body.match(/glm-[0-9a-z.+-]+/gi) ?? []).map((s) => s.toLowerCase()))];
const flags = {
  turnFailed: /turn failed/i.test(body),
  uniqueConstraint: /UNIQUE constraint/i.test(body),
  missingAuth: /missing_model_auth|缺少.*凭据|未配置/i.test(body),
};

const ok = !sawFailure && !flags.uniqueConstraint && !flags.missingAuth && replyText.length > 0 && !flags.turnFailed;
console.log(
  JSON.stringify({
    ok,
    replyText,
    modelLabels,
    flags,
    shot: join(shotDir, `${outPrefix}-3-final.png`),
  }),
);
