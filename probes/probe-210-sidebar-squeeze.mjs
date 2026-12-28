#!/usr/bin/env node
// probe-210-sidebar-squeeze — #210（P2）防复发：「全部应用」披露展开＋侧栏顶块内容
// 过高时，下方 flex-1 内容区（文书写作模板库）不得被压到 0 高不可点。
//
// 票面锚（baseline-20261226/flow-D run1 attempt2）：展开「全部应用」→点「文书写作」
// → 插件页行占满侧栏，模板库/文书记录 tab 挤到底、模板网格 0 高——卡片在 DOM
// （button[title=民事起诉状] resolved）但不可见，Playwright click 15s 超时；
// 收起披露后网格恢复可见。根因=侧栏 flex 挤压：顶块（新建会话行+披露行组）是无
// min-h-0/overflow 约束的普通 flex 项，min 高度地板=内容高；下方内容区 flex-1
// basis-0 在负余量下恒为 0。
//
// 被测契约（布局机制级，与"把顶块填高的具体来源"无关——插件页行只是票面里把顶块
// 撑过侧栏高度的填料）：顶块内容超出侧栏可用高度时顶块内部滚让位，文书写作内容
// 区保有可操作地板（tabs+首行模板卡完整可见、中心点可命中、可点击选中）。
// 复现姿势：真壳 CDP 直驱（flow-D 同款 donor electron+临时 profile，全程合成），
// 双阶段——S4 票面原样态（自然视口+插件页行在档+披露展开，插件池收敛后导航）；
// S5 机制钉（Emulation 压视口至 400px 高，内置披露 4 行即足以撑爆可用高度，与
// 插件行数量解耦，环境无关）。两阶段断言同一契约：模板卡完整可见+中心点可命中+可点。
//
// 修复面：Sidebar.tsx 顶块 min-h-0+overflow-y-auto（#210 注记）；
// DocumentWritingSidebarContent 根 min-h-[220px] 地板。修复前本探针恰红
// （卡片被压出视口/中心点命中不到），修复后全绿。
//
// 运行：node probes/probe-210-sidebar-squeeze.mjs（全绿 exit 0；破线 exit 1）
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const { check, finish } = (() => {
  const results = [];
  const check = (id, desc, ok, detail) => {
    results.push({ id, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
    return ok;
  };
  const finish = (label) => {
    const failed = results.filter((r) => !r.ok);
    console.log(failed.length === 0 ? `\n${label}: ALL PASS (${results.length} checks)` : `\n${label}: ${failed.length} FAILED of ${results.length}`);
    return failed.length === 0 ? 0 : 1;
  };
  return { check, finish };
})();

const REPO = fileURLToPath(new URL('..', import.meta.url));
const WORKSPACE = join(REPO, '..');
const SHELL_DIR = join(REPO, 'shell-source');
const IS_WIN = process.platform === 'win32';
const APP = process.env.JUSCITE_ELECTRON_BIN || join(SHELL_DIR, 'node_modules', 'electron', 'dist', IS_WIN ? 'electron.exe' : 'electron');
const require = createRequire(join(WORKSPACE, '.tools', 'package.json'));
const { chromium } = require('playwright-core');

const PORT = 9561;          // CDP（避开 flow-C/D 的 946x/947x/948x 段）
const TAG = 'juscite-probe210';
const SQUEEZE_HEIGHT = 400; // 内置披露 4 行即撑爆的视口高（真实窗口 minHeight=640 不会走到）
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 插件池装载等待（flow-D waitSlots 同款：bundles=0 → reload 重放至多 3 次；
// 迟挂载重放会 reload 页面并重置视图状态，必须等收敛后再导航）
async function waitSlotsSettled(page) {
  const pollOnce = (budgetMs) => new Promise(async (resolve) => {
    const start = Date.now();
    for (;;) {
      const v = await evalHard(page, () => {
        const d = window.__JUSCITE_SLOTS_DEBUG__;
        return d && d.status === 'done' ? { bundles: d.bundles, failed: (d.failed || []).length } : null;
      }).catch(() => null);
      if (v) { resolve(v); return; }
      if (Date.now() - start > budgetMs) { resolve(null); return; }
      await sleep(1000);
    }
  });
  let slots = await pollOnce(240_000);
  for (let r = 1; r <= 3 && slots && slots.bundles === 0; r++) {
    console.log(`插件池 bundles=0 → reload 重放插件 boot（第${r}次）`);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => {});
    await evalHard(page, () => typeof window.dsGui !== 'undefined').catch(() => false);
    await handleGate(page);
    slots = await pollOnce(240_000);
  }
  if (!slots || slots.bundles === 0) throw new Error(`插件池未收敛（${JSON.stringify(slots)}）——boot churn 未定，禁止带病导航`);
  console.log(`插件池收敛 :: bundles=${slots.bundles} failed=${slots.failed}`);
  return slots;
}

function killByCmdline(match) {
  if (!IS_WIN) { spawnSync('pkill', ['-9', '-f', '--', match], { stdio: 'ignore', timeout: 10_000 }); return; }
  spawnSync('powershell', ['-NoProfile', '-Command',
    `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${match}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`],
    { stdio: 'ignore', timeout: 60_000 });
}
async function waitProcessesGone(match, tries = 12) {
  for (let i = 0; i < tries; i++) {
    const q = IS_WIN
      ? spawnSync('powershell', ['-NoProfile', '-Command',
        `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*${match}*' } | Select-Object -ExpandProperty ProcessId`],
        { encoding: 'utf8', timeout: 30_000 })
      : spawnSync('pgrep', ['-f', '--', match], { encoding: 'utf8', timeout: 10_000 });
    const left = (q.stdout ?? '').split(/\r?\n/).map((s) => s.trim()).filter((s) => s && s !== String(process.pid));
    if (left.length === 0) return true;
    killByCmdline(match);
    await sleep(1000);
  }
  return false;
}

const withTimeout = (promise, ms, name) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(`stalled:${name} ${ms}ms`)), ms))
]);
const evalHard = async (page, fn, arg, ms = 20_000) => withTimeout(page.evaluate(fn, arg), ms, 'evaluate');

// 文本定位可见点击（flow-D 同款：过滤折叠 details 里的隐藏行，按可见性后 JS click）
const visibleClickByText = (arg) => {
  const want = arg.text;
  const exact = arg.exact === true;
  const els = [...document.querySelectorAll('button, summary')];
  const match = (el) => {
    const t = (el.textContent ?? '').trim();
    return exact ? t === want : t.includes(want);
  };
  const isVisible = (el) => {
    if (!el.getClientRects().length) return false;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none') return false;
    return true;
  };
  const target = els.find((el) => match(el) && isVisible(el));
  if (!target) return false;
  target.click();
  return true;
};
async function clickText(page, text, label, { exact = false, tries = 3 } = {}) {
  for (let i = 1; i <= tries; i++) {
    const ok = await evalHard(page, visibleClickByText, { text, exact }).catch(() => false);
    if (ok) { console.log(`点击 ${label ?? text}（text=${text}）`); return; }
    await sleep(800);
  }
  throw new Error(`可见文本点击未命中：${text}（${label ?? ''}）`);
}

// 法律同意门「暂不确认」+ 首配向导「关闭」（fresh profile；flow-D 同款）
async function handleGate(page) {
  const deadline = Date.now() + 60_000;
  let deferred = false;
  while (Date.now() < deadline) {
    const st = await evalHard(page, () => ({
      gate: !!document.querySelector('[role="dialog"][aria-label*="用户协议"]'),
      defer: !!document.querySelector('button[data-legal-defer]:not(:disabled)'),
      wizard: !!document.querySelector('#initial-setup-title')
    })).catch(() => ({ gate: false, defer: false, wizard: false }));
    if (st.wizard) {
      await page.locator('div[role="dialog"]:has(#initial-setup-title) button:has-text("关闭")').first()
        .click({ timeout: 5000 }).catch(() => {});
      console.log('首配向导关闭');
    }
    if (st.defer) {
      await page.locator('button[data-legal-defer]:not(:disabled)').first().click();
      console.log('法律同意门「暂不确认」:: deferred');
      deferred = true;
      break;
    }
    await sleep(400);
  }
  return deferred;
}

// 侧栏/网格几何取证（红态诊断用）
const diagSnapshot = () => {
  const summary = [...document.querySelectorAll('summary')].find((s) => (s.textContent ?? '').includes('全部应用'));
  const card = [...document.querySelectorAll('button')].find((el) => (el.getAttribute('title') ?? '') === '民事起诉状');
  const grid = document.querySelector('.grid.grid-cols-2');
  const canvas = document.querySelector('.document-writing-canvas');
  const rectOf = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom) };
  };
  const scrollBlock = summary?.parentElement?.parentElement; // 顶块（#210 修复面：min-h-0+overflow-y-auto）
  return {
    viewport: { w: window.innerWidth, h: window.innerHeight },
    detailsOpen: Boolean(summary?.parentElement?.open),
    canvas: Boolean(canvas),
    card: rectOf(card),
    grid: rectOf(grid),
    topBlock: {
      rect: rectOf(scrollBlock),
      overflowY: scrollBlock ? getComputedStyle(scrollBlock).overflowY : null,
      scrollable: scrollBlock ? scrollBlock.scrollHeight > scrollBlock.clientHeight : null
    },
    cardAtCenterHit: (() => {
      if (!card) return null;
      const r = card.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit ? (hit === card || card.contains(hit)) : false;
    })()
  };
};

// ================= 主流程 =================
let child = null, browser = null, page = null, tmpRoot = null;
const cleanup = () => {
  try { if (browser) { browser.close(); } } catch { /* ignore */ }
  try { if (child && child.exitCode === null) child.kill(); } catch { /* ignore */ }
  killByCmdline(`--remote-debugging-port=${PORT}`);
  killByCmdline(TAG);
  try { if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* ignore */ }
};
const watchdog = setTimeout(() => {
  console.error('WATCHDOG 9min 强制退出');
  cleanup();
  process.exit(3);
}, 9 * 60_000);
process.on('exit', () => { clearTimeout(watchdog); cleanup(); });

try {
  if (!existsSync(APP)) throw new Error(`donor electron 缺失：${APP}`);

  // S0 一次性临时 profile + 合成 agent settings（dataDir 必备——backupStores 对
  // 缺数据根 fail-fast；baseUrl 指向未监听的回环端口，本探针不碰模型面）
  killByCmdline(`--remote-debugging-port=${PORT}`);
  killByCmdline(TAG);
  await waitProcessesGone(TAG, 5);
  tmpRoot = mkdtempSync(join(tmpdir(), `${TAG}-`));
  const profileDir = join(tmpRoot, 'profile');
  mkdirSync(profileDir, { recursive: true });
  writeFileSync(join(profileDir, 'juscite-settings.json'), JSON.stringify({
    version: 1,
    agents: {
      juscite: {
        apiKey: 'synthetic-probe210-key',
        baseUrl: 'http://127.0.0.1:9599/v1',
        model: 'synthetic-probe210',
        providerId: 'ollama',
        endpointFormat: 'chat_completions',
        autoStart: true,
        insecure: true,
        dataDir: join(tmpRoot, 'data').replace(/\\/g, '/')
      }
    }
  }, null, 2));

  // S1 启动真壳 + CDP attach
  const env = { ...process.env, JUSCITE_USER_DATA_DIR: profileDir, ...(IS_WIN ? {} : { JUSCITE_DEV_NODE: process.execPath }) };
  delete env.ELECTRON_RUN_AS_NODE;
  const args = IS_WIN ? ['.', `--remote-debugging-port=${PORT}`] : ['--no-sandbox', '--disable-gpu', '.', `--remote-debugging-port=${PORT}`];
  child = spawn(APP, args, {
    cwd: SHELL_DIR, env, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: false
  });
  let bootTail = '';
  child.stderr.on('data', (d) => { bootTail = (bootTail + String(d)).slice(-800); });
  child.on('exit', (code) => { if (code !== 0) console.log(`壳进程退出 code=${code}`); });

  let targetUp = false;
  {
    const deadline = Date.now() + 240_000;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(900) });
        const targets = await res.json();
        if (Array.isArray(targets) && targets.length > 0) { targetUp = true; break; }
      } catch { /* not up yet */ }
      await sleep(250);
    }
  }
  if (!targetUp) throw new Error(`CDP 240s 未出 target；boot 尾部：${bootTail}`);
  let attached = false;
  {
    const deadline = Date.now() + 150_000;
    while (Date.now() < deadline && !attached) {
      try {
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
        const pages = browser.contexts()[0]?.pages() ?? [];
        const cand = pages.find((p) => /index\.html/i.test(p.url())) ?? pages[0] ?? null;
        if (cand && await cand.evaluate(() => typeof window.dsGui !== 'undefined').catch(() => false)) {
          page = cand; attached = true; break;
        }
      } catch { /* retry */ }
      await sleep(500);
    }
  }
  if (!attached) throw new Error('CDP attach 失败');
  page.setDefaultTimeout(15000);
  console.log('CDP attach :: ' + page.url().slice(0, 90));

  // S2 同意门 + 首屏可操作（rail+全部应用披露在位）
  await handleGate(page);
  {
    const deadline = Date.now() + 180_000;
    let ok = false;
    while (Date.now() < deadline && !ok) {
      ok = await evalHard(page, () => {
        const rail = document.querySelector('[data-u6-activity-rail="true"]');
        const summary = [...document.querySelectorAll('summary')].find((s) => (s.textContent ?? '').includes('全部应用'));
        return Boolean(rail && summary && summary.getClientRects().length > 0);
      }).catch(() => false);
      if (!ok) await sleep(500);
    }
    if (!ok) throw new Error('首屏 180s 未可操作（rail+全部应用披露）');
  }
  console.log('首屏可操作 :: rail+全部应用披露在位');

  // S2b 插件池收敛（迟挂载 reload 重放会重置视图，必须等定再导航——flow-D 教训）
  const slots = await waitSlotsSettled(page);
  check('boot/slots-settled', '插件池收敛（reload 重放落定，导航不再被重置）', slots.bundles > 0, `bundles=${slots.bundles}`);

  // S3 复现票面路径：展开「全部应用」→ 点「文书写作」→ 文书写作视图打开
  await clickText(page, '全部应用', '侧栏展开「全部应用」', { exact: true });
  await clickText(page, '文书写作', '侧栏行 文书写作', { exact: true });
  {
    let opened = false;
    for (let i = 0; i < 30 && !opened; i++) {
      opened = await evalHard(page, () => Boolean(document.querySelector('.document-writing-canvas'))).catch(() => false);
      if (!opened) await sleep(400);
    }
    if (!opened) throw new Error('文书写作视图未出（document-writing-canvas）');
    await sleep(2000);
    const stable = await evalHard(page, () => Boolean(document.querySelector('.document-writing-canvas'))).catch(() => false);
    check('s3/view-stable', '文书写作视图打开且 2s 后仍在（未被 boot 重放重置）', stable === true);
    if (!stable) throw new Error('文书写作视图被重置（reload 重放竞态）');
  }

  // S4 票面原样态检查（自然视口+披露展开+插件页行在档）：模板卡必须可见可命中
  const natural = await evalHard(page, diagSnapshot).catch(() => null);
  check('s4/natural-precondition', '票面状态在位：画布+披露展开+模板卡在 DOM',
    Boolean(natural && natural.canvas && natural.detailsOpen && natural.card),
    JSON.stringify(natural ? { detailsOpen: natural.detailsOpen, card: natural.card, topBlock: natural.topBlock, viewport: natural.viewport } : null));
  if (!natural || !natural.canvas || !natural.detailsOpen || !natural.card) {
    throw new Error('票面前置不成立（画布/披露/卡片缺失），禁止对账');
  }
  check('s4/card-operable-natural', `自然视口+披露展开：模板卡完整可见且中心点可命中（票面原样态）`,
    natural.card.h >= 60 && natural.card.top >= 0 && natural.card.bottom <= natural.viewport.h && natural.cardAtCenterHit === true,
    `card=${JSON.stringify(natural.card)} vh=${natural.viewport.h} topBlock=${JSON.stringify(natural.topBlock)}`);

  // S5 压缩视口（内置披露行即足以撑爆——与票面插件行同机理；环境无关的机制钉）
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 900, height: SQUEEZE_HEIGHT, deviceScaleFactor: 1, mobile: false,
    screenOrientation: { angle: 0, type: 'landscapePrimary' }
  });
  await sleep(600);
  const squeezed = await evalHard(page, () => ({ ih: window.innerHeight, dh: document.documentElement.clientHeight })).catch(() => null);
  check('squeeze/engaged', `布局视口压至 ${SQUEEZE_HEIGHT}px 生效（emulation 可用性 fail-loud）`,
    Boolean(squeezed && squeezed.dh <= SQUEEZE_HEIGHT + 30), JSON.stringify(squeezed));
  if (!squeezed || squeezed.dh > SQUEEZE_HEIGHT + 30) {
    throw new Error('视口压缩未生效——探针前置不成立，禁止假绿（emulation 不可用需换复现姿势）');
  }

  // S5b 挤压契约检查（披露保持展开=票面状态；压缩视口下内置 4 行也足以触发同机理）
  const state = await evalHard(page, diagSnapshot).catch(() => null);
  const diag = JSON.stringify(state);
  check('squeeze/precondition', '压缩视口下画布+披露展开+模板卡在 DOM',
    Boolean(state && state.canvas && state.detailsOpen && state.card), diag);
  if (!state || !state.canvas || !state.detailsOpen || !state.card) {
    throw new Error('前置状态不成立（画布/披露/卡片缺失），无法对账挤压契约');
  }

  check('squeeze/card-fully-visible', `模板卡完整落在视口内（h=${state.card.h} top=${state.card.top} bottom=${state.card.bottom} vh=${state.viewport.h}）`,
    state.card.h >= 60 && state.card.top >= 0 && state.card.bottom <= state.viewport.h,
    `grid=${JSON.stringify(state.grid)}`);

  check('squeeze/card-center-hittable', '模板卡中心点 elementFromPoint 命中卡片自身/子节点（溢出裁剪=不可点）',
    state.cardAtCenterHit === true, `card=${JSON.stringify(state.card)}`);

  // S6 可操作性闭环：真实点击选中模板（编辑器头+字段区出现）
  const clicked = await evalHard(page, () => {
    const b = [...document.querySelectorAll('button')].find((el) => (el.getAttribute('title') ?? '') === '民事起诉状');
    if (b && b.getClientRects().length > 0) { b.click(); return true; }
    return false;
  }).catch(() => false);
  check('s6/card-click', '模板卡可见后 JS click 命中（flow-D 同款口径）', clicked === true);
  const selected = await evalHard(page, () => {
    const h2 = [...document.querySelectorAll('h2')].find((h) => (h.textContent ?? '').includes('民事起诉状'));
    return Boolean(h2 && document.querySelector('.document-writing-fields'));
  }).catch(() => false);
  check('s6/template-selected', '选中生效：模板头+字段区渲染', selected === true);

  // S7 复原视口：默认尺寸下模板卡照常可见（正常路径不回退）
  await cdp.send('Emulation.clearDeviceMetricsOverride');
  await sleep(600);
  const restored = await evalHard(page, diagSnapshot).catch(() => null);
  check('s7/restore-normal', '复原视口后模板卡仍完整可见（正常路径零回退）',
    Boolean(restored?.card && restored.card.h >= 60 && restored.cardAtCenterHit === true),
    JSON.stringify(restored?.card));

  const code = finish('probe-210-sidebar-squeeze');
  cleanup();
  process.exit(code); // CDP 句柄会吊住事件循环，显式收口（exit 钩子再兜底清理）
} catch (e) {
  console.error(`probe-210-sidebar-squeeze: ERROR :: ${String(e?.message ?? e)}`);
  cleanup();
  process.exit(1);
}
