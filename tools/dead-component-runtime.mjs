import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

async function attachPage(port, chromium) {
  const deadline = Date.now() + 90_000;
  let browser = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(900) });
      const targets = await res.json();
      if (Array.isArray(targets) && targets.length > 0) {
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        const pages = browser.contexts()[0]?.pages() ?? [];
        const cand = pages.find((p) => /index\.html|workbench/i.test(p.url())) ?? pages[0] ?? null;
        if (cand && await cand.evaluate(() => Boolean(document.querySelector('body *'))).catch(() => false)) {
          return { browser, page: cand };
        }
      }
    } catch { /* retry while shell boots */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return { browser, page: null };
}

async function waitForReactAndUi(page, collectFn, fail) {
  let bootNames = [];
  const fiberDeadline = Date.now() + 30_000;
  while (Date.now() < fiberDeadline) {
    const c = await page.evaluate(collectFn).catch(() => null);
    if (c && c.ok) { bootNames = c.names; break; }
    await new Promise((r) => setTimeout(r, 500));
  }
  if (bootNames.length === 0) {
    const diag = await page.evaluate(() => ({
      title: document.title,
      text: (document.body?.innerText || '').slice(0, 400),
      buttons: document.querySelectorAll('button').length,
      html: (document.body ? document.body.innerHTML : '').slice(0, 400)
    })).catch((e) => ({ err: String(e).slice(0, 160) }));
    fail('fiber 根未找到（30s 内页面未挂载 React）诊断=' + JSON.stringify(diag));
  }
  let uiReady = false, consentDeferred = false;
  const uiDeadline = Date.now() + 120_000;
  while (Date.now() < uiDeadline && !uiReady) {
    const st = await page.evaluate(() => {
      const deferBtn = document.querySelector('button[data-legal-defer]:not(:disabled)');
      if (deferBtn) { deferBtn.click(); return 'deferred'; }
      if (document.querySelector('[role="dialog"][aria-label*="用户协议"]')) return 'gate';
      return document.querySelector('button, [role="tab"], [data-sidebar-hover-target]') ? 'ready' : 'loading';
    }).catch(() => 'loading');
    if (st === 'deferred') consentDeferred = true;
    if (st === 'ready') uiReady = true;
    await new Promise((r) => setTimeout(r, st === 'loading' ? 1000 : 500));
  }
  if (!uiReady) {
    const diag = await page.evaluate(() => ({
      text: (document.body?.innerText || '').slice(0, 300),
      buttons: document.querySelectorAll('button').length
    })).catch((e) => ({ err: String(e).slice(0, 160) }));
    fail(`真壳 120s 未到主界面（同意门处理=${consentDeferred ? 'deferred' : '未出现'}）诊断=${JSON.stringify(diag)}`);
  }
  return { bootNames, consentDeferred };
}

async function crawlClickables(page, clickablesFn, merge) {
  const clicked = new Set();
  const roundLog = [];
  for (let round = 0; round < 48; round += 1) {
    const list = await page.evaluate(clickablesFn);
    const next = list.find((c) => !clicked.has(c.key));
    if (!next) break;
    const okClick = await page.evaluate((key) => {
      const els = [...document.querySelectorAll('button, a, [role="tab"], [role="menuitem"], [role="option"], [data-sidebar-hover-target]')];
      const el = els.find((e) => e.tagName + '|' + (e.textContent || '').trim().replace(/\s+/g, ' ') === key);
      if (!el) return false;
      el.click();
      return true;
    }, next.key).catch(() => false);
    clicked.add(next.key);
    if (!okClick) continue;
    await new Promise((r) => setTimeout(r, 700));
    const n = await merge();
    await page.evaluate(() => {
      for (const t of [window, document, document.activeElement]) {
        t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      }
    }).catch(() => {});
    roundLog.push({ round, clicked: next.text, mountedNow: n });
  }
  return { clickedCount: clicked.size, roundLog };
}

function computeVerdicts(results, union, controlsList) {
  const cands = results.filter((r) => r.verdict === 'dead-static' || r.verdict === 'suspicious-chunk');
  const verdicts = cands.map((c) => {
    if (c.isBarrel) return { path: c.path, basename: c.basename, staticVerdict: c.verdict, mountedName: null, runtime: 'n/a-barrel' };
    const hit = [c.basename, ...c.exports].find((n) => union.has(n)) ?? null;
    return { path: c.path, basename: c.basename, staticVerdict: c.verdict, mountedName: hit, runtime: hit ? 'mounted' : 'not-mounted' };
  });
  const controls = controlsList.map((rel) => {
    const row = results.find((r) => r.path === rel);
    if (!row) return { path: rel, present: false };
    const hit = [row.basename, ...row.exports].find((n) => union.has(n)) ?? null;
    return { path: rel, present: Boolean(hit), mountedName: hit };
  });
  return { verdicts, controls, reliable: controls.every((c) => c.present) };
}

export async function runRuntimePhase(ctx) {
  const { REPO, SHELL_DIR, OUT_RENDERER, ELECTRON, PORT, SMOKETAG, CONTROLS, staticPhase, listComponents, killByCmdline, collectFn, clickablesFn, fail } = ctx;
  const st = staticPhase();
  if (!existsSync(ELECTRON)) fail('缺 shell-source/.electron-dist/electron.exe');
  if (!existsSync(join(OUT_RENDERER, 'index.html'))) fail('缺 out/renderer/index.html（先 cd shell-source && npm run build:renderer）');
  const newestSrc = Math.max(...listComponents().map((p) => statSync(p).mtimeMs));
  if (newestSrc > statSync(join(OUT_RENDERER, 'index.html')).mtimeMs + 2000) {
    fail('out/renderer 落后于组件源码（先重构建 npm run build:renderer，保证产物=源码再观测）');
  }
  const { chromium } = createRequire(join(REPO, '..', '.tools', 'package.json'))('playwright-core');
  console.log('\n== runtime 相：真壳挂载观测（CDP 9387，合成 profile，零模型调用）==');
  killByCmdline(`--remote-debugging-port=${PORT}`);
  killByCmdline(SMOKETAG);
  await new Promise((r) => setTimeout(r, 1000));
  const root = mkdtempSync(join(tmpdir(), `${SMOKETAG}-`));
  const profileDir = join(root, 'profile');
  const dataDir = join(root, 'data');
  mkdirSync(profileDir, { recursive: true });
  mkdirSync(join(dataDir, 'dsh-plugins'), { recursive: true });
  writeFileSync(join(profileDir, 'juscite-settings.json'), JSON.stringify({
    version: 1,
    agents: { juscite: { apiKey: 'sk-synth-dcp', autoStart: true, insecure: true, dataDir: dataDir.replace(/\\/g, '/') } }
  }, null, 2));
  let child = null, browser = null;
  try {
    const env = { ...process.env, JUSCITE_USER_DATA_DIR: profileDir };
    delete env.ELECTRON_RUN_AS_NODE;
    child = spawn(ELECTRON, ['.', `--remote-debugging-port=${PORT}`], { cwd: SHELL_DIR, env, stdio: ['ignore', 'ignore', 'ignore'], windowsHide: false });
    const attached = await attachPage(PORT, chromium);
    browser = attached.browser;
    if (!attached.page) fail('90s 内未完成 CDP attach（真壳没起来）');
    console.log(`attach: ${attached.page.url()}`);
    const { bootNames, consentDeferred } = await waitForReactAndUi(attached.page, collectFn, fail);
    console.log(`UI 就绪（同意门${consentDeferred ? '已放行' : '未出现'}）；boot 挂载名=${bootNames.length}`);
    const union = new Set(bootNames);
    const merge = () => attached.page.evaluate(collectFn).then((c) => {
      if (!c || !c.ok) throw new Error('fiber 根未找到（页面非 React 或渲染失败）');
      for (const n of c.names) union.add(n);
      return c.names.length;
    });
    await merge();
    const { clickedCount, roundLog } = await crawlClickables(attached.page, clickablesFn, merge);
    console.log(`遍历完成：点击 ${clickedCount} 项 / ${roundLog.length} 轮，挂载集合并集 ${union.size} 个组件名`);
    const { verdicts, controls, reliable } = computeVerdicts(st.results, union, CONTROLS);
    if (!reliable) console.log('WARN: 对照组未全部挂载——本次观测不可靠，runtime 证据不得采信');
    return { st, mountedNames: [...union].sort(), verdicts, controls, reliable, roundLog };
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (child) { try { child.kill(); } catch { /* exited */ } }
    killByCmdline(`--remote-debugging-port=${PORT}`);
    killByCmdline(SMOKETAG);
    await new Promise((r) => setTimeout(r, 800));
    try { rmSync(root, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}
