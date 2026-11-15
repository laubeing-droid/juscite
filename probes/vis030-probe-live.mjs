// attach to the already-running app over CDP and dump live UI state (status bar, composer)
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const WORKSPACE_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const require = createRequire(join(WORKSPACE_ROOT, '.tools', 'package.json'));
const { chromium } = require('playwright-core');

const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const ctx = browser.contexts()[0];
const pages = ctx.pages();
console.log('pages:', pages.map((p) => p.url()));
const page = pages.find((p) => /index\.html|workbench/i.test(p.url())) ?? pages[0];
await page.bringToFront();
const state = await page.evaluate(() => {
  const ta = [...document.querySelectorAll('textarea')].map((e) => ({ ph: e.placeholder, disabled: e.disabled }));
  const bars = [...document.querySelectorAll('body *')]
    .filter((e) => e.children.length === 0 && /运行时|连接|离线|在线|runtime/i.test(e.textContent || '') && (e.textContent || '').trim().length < 80)
    .map((e) => ({ t: (e.textContent || '').trim().slice(0, 80), cls: String(e.className).slice(0, 40) }));
  return { ta, bars: [...new Map(bars.map((b) => [b.t, b])).values()], title: document.title };
});
console.log(JSON.stringify(state, null, 1));
await page.screenshot({ path: join(dirname(fileURLToPath(import.meta.url)), 'screenshots', 'vision', 'vis030-live-state.png') });
process.exit(0);
