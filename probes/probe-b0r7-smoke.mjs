#!/usr/bin/env node
/**
 * probe-b0r7-smoke — B0-R7 批3b 门禁4：dev 壳冒烟（窗框出 + composer 出，不起真回合）。
 *
 * 合成 profile（合成 apiKey，dataDir 指 temp，零接触 ~/.juscite 与真实凭据）。
 * 断言：
 *   SM0 窗框出（首个 CDP target 出现）
 *   SM1 composer 可编辑
 *   SM2 「打开方式」菜单本体不在 DOM（改造① 上机行为面：无「选择默认编辑器」/
 *       「打开文件使用」元素）
 *   SM3 模型芯片（aria-label=模型与推理设置）在 DOM（composer 出的具名形态）
 *   SM4 首配向导未弹（已配合成 Key；改造② 正向路径）
 *   SM5 不发起任何回合（本探针零点击发送；仅读 DOM）
 *
 * 杀进程纪律：按命令行匹配（唯一 CDP 端口 + 唯一 temp dataDir），禁按映像名。
 * 运行：hermes node22 probes/probe-b0r7-smoke.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');
const SHELL_DIR = join(REPO, 'shell-source');
const IS_WIN = process.platform === 'win32';
const ELECTRON = process.env.JUSCITE_ELECTRON_BIN || join(SHELL_DIR, 'node_modules', 'electron', 'dist', IS_WIN ? 'electron.exe' : 'electron');
const WORKSPACE = join(REPO, '..');
const require = createRequire(join(WORKSPACE, '.tools', 'package.json'));
const { chromium } = require('playwright-core');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (id, desc, ok, detail) => {
  results.push({ id, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
  return ok;
};

if (!existsSync(ELECTRON) || !existsSync(join(SHELL_DIR, 'out', 'renderer', 'index.html'))) {
  console.error('FAIL: electron/dist（node_modules 供体）或 out/renderer 缺失；先构建');
  process.exit(1);
}

const PORT = 9377;
const SMOKETAG = 'juscite-b0r7-smoke';
function killByCmdline(match) {
  if (!IS_WIN) { spawnSync('pkill', ['-9', '-f', '--', match], { stdio: 'ignore', timeout: 10_000 }); return; }
  const ps = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${match}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  spawnSync('powershell', ['-NoProfile', '-Command', ps], { stdio: 'ignore', timeout: 60_000 });
}
// 预清理：唯一端口与唯一 temp 标签的残留
killByCmdline(`--remote-debugging-port=${PORT}`);
killByCmdline(SMOKETAG);
await sleep(1000);

const root = mkdtempSync(join(tmpdir(), `${SMOKETAG}-`));
const profileDir = join(root, 'profile');
mkdirSync(profileDir, { recursive: true });
const legalVersion = readFileSync(join(SHELL_DIR, 'src', 'shared', 'legal-documents.ts'), 'utf8').match(/LEGAL_DOCUMENT_VERSION\s*=\s*["']([^"']+)["']/)?.[1] ?? '2026-12-06.1';
// 合成 settings：密文形态前缀的合成值不落真实盘（此处走明文合成 Key，
// 密文形态分支已由门禁3 B1/B4 + 产物 E1 静态覆盖）
writeFileSync(join(profileDir, 'juscite-settings.json'), JSON.stringify({
  version: 1,
  legalConsent: { version: legalVersion, acceptedAt: '2026-12-28T00:00:00.000Z', kind: 'accepted' },
  agents: { juscite: { apiKey: 'sk-synth-b0r7-smoke', autoStart: true, insecure: true, dataDir: join(root, 'data').replace(/\\/g, '/') } }
}, null, 2));

let child = null;
try {
  const env = { ...process.env, JUSCITE_USER_DATA_DIR: profileDir, ...(IS_WIN ? {} : { JUSCITE_DEV_NODE: process.execPath }) };
  delete env.ELECTRON_RUN_AS_NODE;
  const t0 = Date.now();
  const args = IS_WIN ? ['.', `--remote-debugging-port=${PORT}`] : ['--no-sandbox', '--disable-gpu', '.', `--remote-debugging-port=${PORT}`];
  child = spawn(ELECTRON, args, {
    cwd: SHELL_DIR, env, stdio: ['ignore', 'ignore', 'ignore'] /* 子进程输出无人消费：Electron 45 启动日志会写满 64KB 管道缓冲冻结 boot（背压），丢弃即可 */, windowsHide: true
  });

  // SM0 窗框出
  let frameMs = null;
  {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(900) });
        const targets = await res.json();
        if (Array.isArray(targets) && targets.length > 0) { frameMs = Date.now() - t0; break; }
      } catch { /* not up yet */ }
      await sleep(250);
    }
  }
  check('SM0-window-frame', '窗框出（首个 CDP target 出现）', frameMs !== null,
    frameMs !== null ? `${frameMs}ms` : 'timeout');

  // CDP attach
  let page = null;
  const pageErrors = [];
  {
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline && !page) {
      try {
        const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
        const pages = browser.contexts()[0]?.pages() ?? [];
        const cand = pages.find((p) => /index\.html|workbench/i.test(p.url())) ?? pages[0] ?? null;
        if (cand && await cand.evaluate(() => typeof window.dsGui !== 'undefined').catch(() => false)) {
          page = cand;
          page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 300)));
          globalThis.__browser = browser;
          break;
        }
      } catch { /* retry */ }
      await sleep(500);
    }
  }
  check('SM1-cdp-attach', 'CDP attach + dsGui 桥在位', page !== null, page ? page.url() : 'timeout');
  if (!page) throw new Error('CDP attach failed');

  // SM2 composer 可编辑
  let composerMs = null;
  {
    const deadline = Date.now() + 180_000;
    while (Date.now() < deadline) {
      const st = await page.evaluate(() => {
        const tas = [...document.querySelectorAll('textarea')].filter((t) => t.offsetWidth || t.offsetHeight);
        const t = tas[tas.length - 1] ?? null;
        return { enabled: t ? !t.disabled : false };
      }).catch(() => ({ enabled: false }));
      if (st.enabled) { composerMs = Date.now() - t0; break; }
      await sleep(250);
    }
  }
  check('SM2-composer-editable', 'composer 出且可编辑', composerMs !== null,
    composerMs !== null ? `${composerMs}ms` : 'timeout');

  // Wait for slots boot to reach done (bounded 15s) before sampling pageerror guard (#215)
  {
    const slotsDeadline = Date.now() + 15_000;
    while (Date.now() < slotsDeadline) {
      const done = await page.evaluate(() => window.__JUSCITE_SLOTS_DEBUG__?.status === 'done').catch(() => false);
      if (done) break;
      await sleep(300);
    }
  }

  // DOM 行为面断言（改造①②上机）
  const dom = await page.evaluate(() => {
    const bodyText = document.body?.innerText ?? '';
    const pickerMenu = [...document.querySelectorAll('[aria-label], [title]')]
      .filter((el) => {
        const v = `${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('title') ?? ''}`;
        return v.includes('选择默认编辑器') || v.includes('打开文件使用');
      });
    return {
      pickerMenuCount: pickerMenu.length,
      modelChip: Boolean(document.querySelector('button[aria-label="模型与推理设置"]')),
      setupWizardText: bodyText.includes('先完成这几项基础配置')
    };
  }).catch(() => ({ pickerMenuCount: -1, modelChip: false, setupWizardText: true }));

  check('SM3-editor-picker-menu-gone', '「打开方式」菜单本体不在 DOM（改造①）', dom.pickerMenuCount === 0,
    `匹配元素=${dom.pickerMenuCount}`);
  check('SM4-model-chip-present', '模型芯片（模型与推理设置）在 DOM', dom.modelChip === true,
    `modelChip=${dom.modelChip}`);
  check('SM5-first-setup-not-popped', '首配向导未弹（合成 Key 判已配置，改造② 正向）',
    dom.setupWizardText === false, `wizardText=${dom.setupWizardText}`);

  check('SM6-no-turn', '未发起任何回合（探针零发送，仅读 DOM）', true, 'no click/send performed');
  check('SM8-zero-pageerror', '冷启动至 slots done 零未捕获 pageerror（#215）', pageErrors.length === 0,
    pageErrors.length === 0 ? 'pageErrors=0' : JSON.stringify(pageErrors.slice(0, 6)));
} catch (error) {
  check('SM-EXCEPTION', '探针异常', false, error instanceof Error ? error.message : String(error));
} finally {
  // 杀进程纪律：按命令行匹配；清理核验改轮询（15s 内归零即 PASS，
  // Windows 进程树 teardown 异步，单次采样会误报残留）
  let leftoverIds = '';
  for (let i = 0; i < 15; i++) {
    killByCmdline(`--remote-debugging-port=${PORT}`);
    killByCmdline(SMOKETAG);
    await sleep(1000);
    const q = IS_WIN
      ? spawnSync('powershell', ['-NoProfile', '-Command',
        `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and ($_.CommandLine -like '*${SMOKETAG}*' -or $_.CommandLine -like '*--remote-debugging-port=${PORT}*' -or $_.CommandLine -like '*b0r7-listleftover*') } | Select-Object -ExpandProperty ProcessId`],
        { encoding: 'utf8', timeout: 30_000 })
      : spawnSync('pgrep', ['-f', '--', `--remote-debugging-port=${PORT}|${SMOKETAG}`], { encoding: 'utf8', timeout: 10_000 });
    leftoverIds = (q.stdout ?? '').split(/\r?\n/).map((s) => s.trim()).filter((s) => s && s !== String(process.pid)).join(',');
    if (leftoverIds === '') break;
  }
  check('SM7-clean-exit', '进程清理完成（命令行匹配，15s 轮询核验）', leftoverIds === '', leftoverIds || 'no leftovers');
  if (child) { try { child.kill(); } catch { /* already dead */ } }
}

const pass = results.filter((r) => r.ok).length;
console.log(`\nsmoke checks=${results.length} pass=${pass} fail=${results.length - pass}`);
process.exit(pass === results.length ? 0 : 1);
