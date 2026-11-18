#!/usr/bin/env node
/**
 * probe-b0r4-startup-editor — B0-R4 体验两修探针（ISSUES-07 + ISSUES-08）。
 *
 * ISSUES-07 启动等待态：
 *   S1  量化「spawn → composer 可编辑」毫秒数（真壳 spawn，CDP 轮询 textarea）；
 *   S2  全程不出现「请先连接运行时」闩死态（CD-4 纪律：runtime 先于 renderer 就绪）；
 *   S3  主进程 boot 时间线：runtime spawn（module-init，早于 whenReady）→ IPC bound
 *       → window created，从日志量出「提前拉起」节省毫秒 = t(IPC bound)-t(spawn)。
 *
 * ISSUES-08 打开文件弹第三方选择器：
 *   E1  editor:list 契约 = { editors:[...第三方行, system 行], defaultEditorId:'system' }
 *       （默认 = System default，绝不默认第三方 IDE）；
 *   E2  editor:open-path 无 editorId → system 默认直开 {ok:true, editorId:'system'}；
 *   E3  editor:open-path 指定未安装编辑器 → 具名回退 system 直开；
 *   E4  vendor 编辑器选择菜单（aria-label=选择默认编辑器）展开后默认勾选行 = System
 *       default（菜单是 vendor UI 只读；默认归属在主进程侧改）。
 *
 * 运行：node probes/probe-b0r4-startup-editor.mjs
 * 杀进程纪律：按命令行匹配（唯一 CDP 端口）。
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');
const SHELL_DIR = join(REPO, 'shell-source');
const ELECTRON = join(SHELL_DIR, '.electron-dist', 'electron.exe');
const OUT_MAIN = join(SHELL_DIR, 'out', 'main', 'index.js');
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

if (!existsSync(ELECTRON) || !existsSync(OUT_MAIN)) {
  console.error('FAIL: shell-source out/ or .electron-dist missing; build first');
  process.exit(1);
}

const PORT = 9372;
function killByPort(port) {
  const match = `--remote-debugging-port=${port}`;
  const ps = `Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.CommandLine -like '*${match}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  spawnSync('powershell', ['-NoProfile', '-Command', ps], { stdio: 'ignore', timeout: 30_000 });
}

const root = mkdtempSync(join(tmpdir(), 'juscite-probe-b0r4-'));
const profileDir = join(root, 'profile');
mkdirSync(profileDir, { recursive: true });
// 合成 profile：合成 apiKey（过 vendor 的「先配置」门，不依赖真实凭据），
// autoStart 开（拉真内核，量启动），dataDir 指到 temp（零接触 ~/.juscite）。
writeFileSync(join(profileDir, 'juscite-settings.json'), JSON.stringify({
  version: 1,
  agents: { juscite: { apiKey: 'sk-synth-b0r4-startup', autoStart: true, insecure: true, dataDir: join(root, 'data').replace(/\\/g, '/') } },
}, null, 2));

const OPEN_TARGET = join(root, '验收直开文件.txt');
writeFileSync(OPEN_TARGET, 'B0-R4 ISSUES-08 直开验证材料\n', 'utf8');

let child = null;
try {
  const env = { ...process.env, JUSCITE_USER_DATA_DIR: profileDir };
  delete env.ELECTRON_RUN_AS_NODE;
  const t0 = Date.now();
  child = spawn(ELECTRON, ['.', `--remote-debugging-port=${PORT}`], {
    cwd: SHELL_DIR, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  const chunks = [];
  child.stdout.on('data', (d) => chunks.push(d));
  child.stderr.on('data', (d) => chunks.push(d));
  const appLog = () => Buffer.concat(chunks).toString('utf8');

  // S0: window frame visible = first CDP target appears（窗口先出框、渲染后挂）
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
  check('S0-window-frame-visible', 'spawn→窗口框可见（首个 CDP target 出现）毫秒数（ISSUES-07 感知量化）', frameMs !== null,
    frameMs !== null ? `${frameMs}ms` : 'timeout');

  // CDP attach
  let browser = null;
  let page = null;
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
      const pages = browser.contexts()[0]?.pages() ?? [];
      page = pages.find((p) => /index\.html|workbench/i.test(p.url())) ?? pages[0] ?? null;
      if (page) {
        const ok = await page.evaluate(() => typeof window.dsGui !== 'undefined').catch(() => false);
        if (ok) break;
      }
    } catch { /* retry */ }
    await sleep(500);
  }
  if (!page) throw new Error('CDP attach failed within 120s');

  // S1: spawn -> composer editable (textarea visible + enabled)
  let composerMs = null;
  let latchSeen = false;
  while (Date.now() - t0 < 180_000) {
    const st = await page.evaluate(() => {
      const tas = [...document.querySelectorAll('textarea')].filter((t) => t.offsetWidth || t.offsetHeight);
      const t = tas[tas.length - 1] ?? null;
      return {
        enabled: t ? !t.disabled : false,
        latch: (document.body?.innerText ?? '').includes('请先连接运行时'),
      };
    }).catch(() => ({ enabled: false, latch: true }));
    if (st.latch) latchSeen = true;
    if (st.enabled) { composerMs = Date.now() - t0; break; }
    await sleep(200);
  }
  check('S1-startup-to-composer', 'spawn→composer 可编辑毫秒数（量化）', composerMs !== null,
    composerMs !== null ? `${composerMs}ms (预算内=<180s)` : 'timeout');
  check('S2-no-runtime-latch', '全程未出现「请先连接运行时」闩死态', composerMs !== null && !latchSeen,
    `latchSeen=${latchSeen}`);

  // S3: boot timeline from shell.log
  await sleep(1500);
  const shellLog = existsSync(join(profileDir, 'shell.log')) ? readFileSync(join(profileDir, 'shell.log'), 'utf8') : '';
  const tsOf = (needle) => {
    for (const line of shellLog.split(/\r?\n/)) {
      if (line.includes(needle)) {
        try { return Date.parse(JSON.parse(line).ts); } catch { /* skip */ }
      }
    }
    return null;
  };
  const tSpawn = tsOf('spawn: about to spawn');
  const tIpc = tsOf('IPC bound');
  const tJoined = tsOf('runtime boot joined');
  const shaveMs = tSpawn !== null && tIpc !== null ? tIpc - tSpawn : null;
  check('S3a-boot-preready', 'runtime 在 module-init（早于 whenReady）即 spawn：日志含 spawn 行', tSpawn !== null,
    `spawnTs=${tSpawn ? new Date(tSpawn).toISOString() : 'null'}`);
  check('S3b-prefree-shave', '提前拉起节省 = t(IPC bound)-t(spawn) 毫秒（ISSUES-07 主进程侧量化）',
    shaveMs !== null && shaveMs > 0, `shave=${shaveMs}ms runtimeReadyToBootJoin=${tJoined && tSpawn ? tJoined - tSpawn : 'n/a'}ms`);

  // ---- ISSUES-08: editor contract ----
  const list = await page.evaluate(async () => window.dsGui.listEditors());
  const rows = Array.isArray(list?.editors) ? list.editors : [];
  const systemRow = rows.find((r) => r?.id === 'system');
  check('E1a-list-contract', 'editor:list 返回 {editors[], defaultEditorId} 契约（vendor 消费面）',
    Array.isArray(list?.editors) && typeof list?.defaultEditorId === 'string',
    `rows=${rows.length} defaultEditorId=${list?.defaultEditorId}`);
  check('E1b-system-row', 'system 行在列且 available=true', Boolean(systemRow?.available),
    `systemRow=${JSON.stringify(systemRow)}`);
  check('E1c-default-is-system', 'defaultEditorId=system（第三方 IDE 不再默认）', list?.defaultEditorId === 'system',
    `defaultEditorId=${list?.defaultEditorId}`);

  const open1 = await page.evaluate(async (p) => window.dsGui.openEditorPath({ path: p }), OPEN_TARGET);
  check('E2-open-system-default', 'openEditorPath 无 editorId → system 默认直开 ok',
    open1?.ok === true && open1?.editorId === 'system', `result=${JSON.stringify(open1).slice(0, 160)}`);

  const open2 = await page.evaluate(async (p) => window.dsGui.openEditorPath({ path: p, editorId: 'not-installed-ide' }), OPEN_TARGET);
  check('E3-open-unknown-fallback', 'openEditorPath 指定未知/未装编辑器 → 具名回退 system 直开',
    open2?.ok === true && open2?.editorId === 'system', `result=${JSON.stringify(open2).slice(0, 160)}`);

  // E4: vendor picker menu — open it and read the ACTIVE row (default marker)
  const menuOpened = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? '') === '选择默认编辑器');
    if (!btn) return false;
    btn.scrollIntoView({ block: 'center' });
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    return true;
  }).catch(() => false);
  await sleep(800);
  let menuState = { activeRow: null, rows: [], menuTitleSeen: false };
  if (menuOpened) {
    menuState = await page.evaluate(() => {
      // 菜单容器：ds-card-strong 浮层且含标题「打开文件使用」（vendor 类名，只读定位）
      const menus = [...document.querySelectorAll('div')]
        .filter((d) => (d.offsetWidth || d.offsetHeight) && String(d.className ?? '').includes('ds-card-strong') && (d.textContent ?? '').includes('打开文件使用'));
      const menu = menus[menus.length - 1];
      const text = (document.body?.innerText ?? '');
      const active = menu ? [...menu.querySelectorAll('button')].find((b) => String(b.className ?? '').includes('bg-ds-hover'))?.textContent?.trim() : null;
      const rowTexts = menu ? [...menu.querySelectorAll('button')].map((b) => b.textContent?.trim()) : [];
      return { activeRow: active, rows: rowTexts, menuTitleSeen: text.includes('打开文件使用') };
    }).catch(() => ({ activeRow: null, rows: [], menuTitleSeen: false }));
  }
  check('E4-picker-default-system', 'vendor 选择器菜单默认勾选行 = System default（菜单本体 vendor 只读）',
    menuState.activeRow === 'System default',
    `menuOpened=${menuOpened} activeRow=${JSON.stringify(menuState.activeRow)} rows=${JSON.stringify(menuState.rows)}`);
} catch (err) {
  console.error('[fatal]', err?.stack ?? String(err));
  check('fatal', 'probe crashed', false, String(err?.message ?? err));
} finally {
  killByPort(PORT);
  await sleep(500);
  try { rmSync(root, { recursive: true, force: true }); } catch { /* temp disposable */ }
}
const failed = results.filter((r) => !r.ok);
console.log(`\nprobe-b0r4-startup-editor: ${failed.length === 0 ? 'ALL PASS' : `${failed.length} FAILED`} (${results.length} checks)`);
process.exit(failed.length === 0 ? 0 : 1);
