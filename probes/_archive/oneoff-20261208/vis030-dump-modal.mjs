// launch app, dump the first-setup modal form structure, kill app
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchApp, cdpAttach, findRuntimePort, sleep } from './vis030-lib.mjs';

const child = launchApp({});
console.log(`pid=${child.pid}`);
try { await findRuntimePort(child, 150000); } catch (e) { console.log('health wait:', e.message); }
const { browser, page } = await cdpAttach(90000);
await page.bringToFront();
await sleep(3000);
const dump = await page.evaluate(() => {
  // dialog-ish container: the frontmost element tree with form controls
  const ctrls = [...document.querySelectorAll('input, select, textarea, button, [role=combobox], [role=listbox]')].map((e) => ({
    tag: e.tagName.toLowerCase(),
    type: e.getAttribute('type') ?? '',
    ph: e.getAttribute('placeholder') ?? '',
    value: (e.tagName === 'SELECT' || e.getAttribute('type') === 'password') ? '(withheld)' : String(e.value ?? '').slice(0, 60),
    options: e.tagName === 'SELECT' ? [...e.options].map((o) => o.textContent.trim()) : undefined,
    text: e.tagName === 'BUTTON' ? (e.textContent || '').trim().slice(0, 40) : undefined,
    disabled: e.disabled ?? false,
    cls: String(e.className).slice(0, 50),
    id: e.id ?? '',
  }));
  const labels = [...document.querySelectorAll('label, [class*=label]')].map((e) => (e.textContent || '').trim().slice(0, 40)).filter(Boolean);
  return { ctrls, labels: [...new Set(labels)].slice(0, 40), title: document.title };
});
console.log(JSON.stringify(dump, null, 1).slice(0, 6000));
import { writeFileSync } from 'node:fs';
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'repromats', 'vis-shell', 'modal-dump.json'), JSON.stringify(dump, null, 1));
await page.screenshot({ path: join(dirname(fileURLToPath(import.meta.url)), 'screenshots', 'vision', 'vis030-modal.png') });
const { spawnSync } = await import('node:child_process');
spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
process.exit(0);
