#!/usr/bin/env node
/**
 * probe-b4-ui-slots — 批4-01（issue #4 项 1）L2 壳 slots 五族的具名验收探针。
 *
 * 验收载荷 = probes/fixtures/dsh-ui-five-slots（DSH client 插件真形态合成包，
 * wire 格式按 dsh-context@0.86.0 解剖实录，PROVENANCE.md）。
 *
 * 断言分相：
 *   R*  runtime 出线面：JUSCITE_PLUGINS_MANIFEST 挂载 fixture（Node 行 started）
 *       → GET /v1/dsh/client-bundles（真表尾新路由）返回
 *       {plugin, platform:'web', code 含 __ModuleLoader__.load}。
 *   S1  boot 面：真 dev 壳（Electron+CDP）渲染端 boot 完成，applied 含
 *       'dsh-ui-five-slots'；failed 空。
 *   S2  登记面：五族 snapshot 逐族计数（header 2=动作+崩溃载荷 / 其余 1）。
 *   S3  SLOT-1 DOM：插件动作钮渲染（同族第一登记项完好）。
 *   S4  错误围栏：同族第二登记项（渲染即抛）只塌自己卡位——宿主兜底中性
 *       错误条 [data-slot-error] 具名出现，S3 不受影响。
 *   S5  SLOT-4 DOM：composer 工具栏左区插件胶囊芯片渲染。
 *   S6  SLOT-3 DOM：点击插件侧栏页行（插件页冒烟）→ 整页内容组件换装。
 *   S7  SLOT-2 DOM：renderProbe 挂真实 SlotOutlet（keyed=probe_echo）→ keyed
 *       内容区渲染且 owner props 透传（data-tool-name）。
 *   S8  SLOT-5 DOM：renderProbe approval.detail → 只读详情渲染（data-approval-id）。
 *   S9  __ModuleLoader__ 懒 CJS 表：registered() 含 fixture id。
 *
 * 口径：Phase R = 真实 dist serve-entry（stub delegate）；Phase S = 真壳
 * 冒烟（合成 profile，不起真回合，零模型调用）。杀进程按命令行匹配。
 * 运行：hermes node22 probes/probe-b4-ui-slots.mjs（先构建 runtime dist 与壳 out/）。
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { cleanupRt, makeChecks, req, sleep, spawnRt, waitReady } from './rig.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');
const FIXTURE = join(REPO, 'probes', 'fixtures', 'dsh-ui-five-slots');
const SHELL_DIR = join(REPO, 'shell-source');
const IS_WIN = process.platform === 'win32';
const ELECTRON = process.env.JUSCITE_ELECTRON_BIN || join(SHELL_DIR, 'node_modules', 'electron', 'dist', IS_WIN ? 'electron.exe' : 'electron');
const require = createRequire(join(REPO, '..', '.tools', 'package.json'));
const { chromium } = require('playwright-core');

const { check, finish } = makeChecks();

if (!existsSync(join(FIXTURE, 'lib', 'client.js'))) {
  console.error('FAIL: fixture missing');
  process.exit(1);
}

// ---- Phase R：runtime 出线面（真实 serve-entry + 清单装配 + 表尾路由） ----
let rt = null;
{
  console.log('== Phase R: runtime client-bundles face ==');
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b4-slots-rt-'));
  const manifestDir = join(dataDir, 'dsh-plugins');
  mkdirSync(manifestDir, { recursive: true });
  writeFileSync(join(manifestDir, 'plugins.json'), JSON.stringify({
    version: 1,
    plugins: [{ source: FIXTURE.replace(/\\/g, '/') }]
  }, null, 2));
  rt = spawnRt({ port: 0, dataDir, extraEnv: { JUSCITE_PLUGINS_MANIFEST: join(manifestDir, 'plugins.json') } });
  const ready = await waitReady(rt, 30000);
  // --port 0（OS 临时端口，EADDRINUSE 物理不可能）：readyLine 回带实际绑定端口，
  // rt.base 就绪后重指（probe-host-route-table caps/ready 同款根治姿势）。
  if (ready) {
    try {
      const bound = JSON.parse(ready);
      if (Number.isFinite(bound?.port) && bound.port > 0) rt.base = `http://127.0.0.1:${bound.port}`;
    } catch { /* readyLine 非 JSON 时保持请求端口 base */ }
  }
  check('R0-ready', 'stub runtime 起服就绪（fixture 清单在位）', Boolean(ready), ready ? rt.base : `dead=${rt.dead} stderr=${rt.stderr.slice(-200)}`);
  if (ready) {
    // 装配异步：等 dsh plugins started 日志（具名 stderr）
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline && !rt.stderr.includes('dsh plugins: 1 started')) await sleep(200);
    check('R1-mounted', 'fixture Node 行经清单装配 started', rt.stderr.includes('dsh plugins: 1 started'),
      rt.stderr.split('\n').find((l) => l.includes('dsh plugins')) ?? 'no log');
    const res = await req(rt, '/v1/dsh/client-bundles');
    const row = res.json?.bundles?.[0];
    check('R2-face', 'GET /v1/dsh/client-bundles 出线（真表尾新路由）', res.status === 200 && Array.isArray(res.json?.bundles), `status=${res.status}`);
    check('R3-entry', 'client 半端入口读出（exports ./client → lib/client.js）',
      row?.plugin === 'dsh-ui-five-slots' && row?.platform === 'web' && typeof row?.code === 'string' && row.code.includes('__ModuleLoader__.load'),
      row ? `plugin=${row.plugin} platform=${row.platform} codeLen=${row.code?.length ?? 0}` : JSON.stringify(res.json).slice(0, 200));
    check('R4-wire', 'bundle wire 形状 = load({id, factory}) + {name, inject:[slots], apply}', typeof row?.code === 'string'
      && row.code.includes('window.__ModuleLoader__.load') && row.code.includes("inject: [`slots`]"),
      typeof row?.code === 'string' ? 'ok' : 'no code');
  }
  cleanupRt(rt);
}

// ---- Phase S：真 dev 壳五族冒烟（CDP） ----
{
  console.log('== Phase S: dev shell five-family smoke ==');
  const results = [];
  if (!existsSync(ELECTRON) || !existsSync(join(SHELL_DIR, 'out', 'renderer', 'index.html'))) {
    check('S-prebuild', '壳构建产物在位（electron/dist + out/renderer）', false, '先构建 shell-source');
  } else {
    check('S-prebuild', '壳构建产物在位（electron/dist + out/renderer）', true);
    const PORT = 9387;
    const SMOKETAG = 'juscite-b4-ui-slots';
    const killByCmdline = (match) => {
      if (!IS_WIN) { spawnSync('pkill', ['-9', '-f', '--', match], { stdio: 'ignore', timeout: 10_000 }); return; }
      const ps = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${match}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
      spawnSync('powershell', ['-NoProfile', '-Command', ps], { stdio: 'ignore', timeout: 60_000 });
    };
    killByCmdline(`--remote-debugging-port=${PORT}`);
    killByCmdline(SMOKETAG);
    await sleep(1000);

    const root = mkdtempSync(join(tmpdir(), `${SMOKETAG}-`));
    const profileDir = join(root, 'profile');
    const dataDir = join(root, 'data');
    mkdirSync(profileDir, { recursive: true });
    mkdirSync(join(dataDir, 'dsh-plugins'), { recursive: true });
    const legalVersion = readFileSync(join(SHELL_DIR, 'src', 'shared', 'legal-documents.ts'), 'utf8').match(/LEGAL_DOCUMENT_VERSION\s*=\s*["']([^"']+)["']/)?.[1] ?? '2026-12-06.1';
    writeFileSync(join(profileDir, 'juscite-settings.json'), JSON.stringify({
      version: 1,
      legalConsent: { version: legalVersion, acceptedAt: '2026-12-28T00:00:00.000Z', kind: 'accepted' },
      agents: { juscite: { apiKey: 'sk-synth-b4-ui-slots', autoStart: true, insecure: true, dataDir: dataDir.replace(/\\/g, '/') } }
    }, null, 2));
    writeFileSync(join(dataDir, 'dsh-plugins', 'plugins.json'), JSON.stringify({
      version: 1,
      plugins: [{ source: FIXTURE.replace(/\\/g, '/') }]
    }, null, 2));

    let child = null;
    let browser = null;
    try {
      const env = { ...process.env, JUSCITE_USER_DATA_DIR: profileDir, JUSCITE_PLUGINS_MANIFEST: join(dataDir, 'dsh-plugins', 'plugins.json'), ...(IS_WIN ? {} : { JUSCITE_DEV_NODE: process.execPath }) };
      delete env.ELECTRON_RUN_AS_NODE;
      const args = IS_WIN ? ['.', `--remote-debugging-port=${PORT}`] : ['--no-sandbox', '--disable-gpu', '.', `--remote-debugging-port=${PORT}`];
      child = spawn(ELECTRON, args, {
        cwd: SHELL_DIR, env, stdio: ['ignore', 'ignore', 'ignore'] /* 子进程输出无人消费：Electron 45 启动日志会写满 64KB 管道缓冲冻结 boot（背压），丢弃即可 */, windowsHide: true
      });

      let page = null;
      const pageErrors = [];
      {
        const deadline = Date.now() + 90_000;
        while (Date.now() < deadline && !page) {
          try {
            const res = await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(900) });
            const targets = await res.json();
            if (Array.isArray(targets) && targets.length > 0) {
              browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
              const pages = browser.contexts()[0]?.pages() ?? [];
              const cand = pages.find((p) => /index\.html|workbench/i.test(p.url())) ?? pages[0] ?? null;
              if (cand && await cand.evaluate(() => typeof window.dsGui !== 'undefined').catch(() => false)) {
                page = cand;
                page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 300)));
              }
            }
          } catch { /* not up yet */ }
          if (!page) await sleep(500);
        }
      }
      check('S0-attach', '真 dev 壳 CDP attach + dsGui 桥在位', page !== null, page ? page.url() : 'timeout');
      if (page) {
        // S1 boot 面（boot 有界重试 12×1.5s = 最多 ~18s；再留等装配余量）
        let debug = null;
        {
          const deadline = Date.now() + 90_000;
          while (Date.now() < deadline) {
            debug = await page.evaluate(() => {
              const d = window.__JUSCITE_SLOTS_DEBUG__;
              return d && d.status === 'done' ? {
                status: d.status, bundles: d.bundles, applied: d.applied,
                failed: d.failed, snapshot: d.snapshot,
                registered: window.__ModuleLoader__ ? window.__ModuleLoader__.registered() : []
              } : null;
            }).catch(() => null);
            if (debug) break;
            await sleep(500);
          }
        }
        check('S1-boot', 'client 半端 boot done 且 fixture applied', Boolean(debug?.applied?.includes('dsh-ui-five-slots')),
          debug ? `applied=${JSON.stringify(debug.applied)} failed=${JSON.stringify(debug.failed)}` : 'debug face timeout');
        check('S1b-no-fail', 'boot 零具名失败', Array.isArray(debug?.failed) && debug.failed.length === 0,
          debug ? JSON.stringify(debug.failed) : 'no debug');
        check('S0b-zero-pageerror', '冷启动至 slots done 零未捕获 pageerror（#215）', pageErrors.length === 0,
          pageErrors.length === 0 ? 'pageErrors=0' : JSON.stringify(pageErrors.slice(0, 6)));
        check('S2-registry', '五族登记计数（header 2=动作+崩溃载荷 / toolview+sidebar+activity+approval 各 1）',
          Boolean(debug?.snapshot
            && debug.snapshot['conversation.session.header.actions'] === 2
            && debug.snapshot['tool.call.toolview'] === 1
            && debug.snapshot['sidebar.pages'] === 1
            && debug.snapshot['conversation.input.activity'] === 1
            && debug.snapshot['approval.detail'] === 1),
          debug ? JSON.stringify(debug.snapshot) : 'no debug');
        check('S9-loader', '__ModuleLoader__ 懒 CJS 表登记 fixture', Boolean(debug?.registered?.includes('dsh-ui-five-slots')),
          debug ? JSON.stringify(debug.registered) : 'no debug');

        // S3 SLOT-1 DOM + S4 错误围栏
        {
          const deadline = Date.now() + 15_000;
          let ok = false;
          while (Date.now() < deadline && !ok) {
            ok = await page.evaluate(() => Boolean(document.querySelector('[data-testid="slot-header-action"]'))).catch(() => false);
            if (!ok) await sleep(400);
          }
          check('S3-slot1-dom', 'SLOT-1 会话头动作钮渲染（工具岛行尾）', ok);
        }
        {
          const deadline = Date.now() + 15_000;
          let ok = false;
          let named = '';
          while (Date.now() < deadline && !ok) {
            const st = await page.evaluate(() => {
              const el = document.querySelector('[data-slot-error]');
              return el ? el.textContent : null;
            }).catch(() => null);
            if (st) { ok = true; named = st; break; }
            await sleep(400);
          }
          check('S4-boundary', 'S4 错误围栏：渲染即抛的同族登记只塌自己卡位（中性错误条具名）', ok && named.includes('five-slots-crasher'), named);
          const siblingOk = await page.evaluate(() => Boolean(document.querySelector('[data-testid="slot-header-action"]'))).catch(() => false);
          check('S4b-sibling', 'S4b 同族第一登记项不受崩溃影响（SLOT-1 仍在 DOM）', siblingOk);
        }

        // S5 SLOT-4 DOM（composer 芯片）
        {
          const deadline = Date.now() + 15_000;
          let ok = false;
          while (Date.now() < deadline && !ok) {
            ok = await page.evaluate(() => Boolean(document.querySelector('[data-testid="slot-composer-chip"]'))).catch(() => false);
            if (!ok) await sleep(400);
          }
          check('S5-slot4-dom', 'SLOT-4 composer 活动区芯片渲染（工具栏左区）', ok);
        }

        // S6 SLOT-3 DOM：点插件侧栏页行 → 页体换装（DOM 级点击——avoid
        // playwright 可见性规则误伤；行元素 = SidebarCommandRow button）
        {
          let ok = false;
          let detail = 'row not found';
          try {
            const clicked = await page.evaluate(() => {
              const btns = [...document.querySelectorAll('button[data-sidebar-hover-target]')];
              const row = btns.find((el) => (el.textContent || '').includes('插件页冒烟'));
              if (!row) return { clicked: false, rows: btns.length, texts: btns.map((el) => (el.textContent || '').trim().slice(0, 12)) };
              row.click();
              return { clicked: true, rows: btns.length, texts: [] };
            }).catch(() => ({ clicked: false, rows: -1, texts: [] }));
            if (clicked.clicked) {
              const deadline = Date.now() + 8000;
              while (Date.now() < deadline && !ok) {
                ok = await page.evaluate(() => Boolean(document.querySelector('[data-testid="slot-sidebar-page"]'))).catch(() => false);
                if (!ok) await sleep(300);
              }
              detail = ok ? 'page body mounted' : 'page body not mounted after click';
            } else {
              detail = `plugin row not in DOM (sidebar buttons=${clicked.rows} texts=${JSON.stringify(clicked.texts)})`;
            }
          } catch (err) {
            detail = `click failed: ${String(err).slice(0, 120)}`;
          }
          check('S6-slot3-dom', 'SLOT-3 侧栏页：插件行点击 → 整页内容换装', ok, detail);
        }

        // S7/S8 renderProbe：真实 SlotOutlet（工具卡/审批详情两族——宿主载体需
        // 会话内事件，探针面直接挂真 outlet 做真实 DOM 断言，不造线程状态）
        {
          await page.evaluate(() => window.__JUSCITE_SLOTS_DEBUG__.renderProbe('tool.call.toolview', 'probe_echo', { toolName: 'probe_echo', status: 'success' }));
          await sleep(600);
          const st = await page.evaluate(() => {
            const el = document.querySelector('[data-slot-probe-container] [data-testid="slot-toolview"]');
            return el ? { ok: true, tool: el.getAttribute('data-tool-name') } : { ok: false };
          }).catch(() => ({ ok: false }));
          check('S7-slot2-dom', 'SLOT-2 工具卡视图：keyed=probe_echo 内容区渲染 + owner props 透传', st.ok && st.tool === 'probe_echo', JSON.stringify(st));
        }
        {
          await page.evaluate(() => window.__JUSCITE_SLOTS_DEBUG__.renderProbe('approval.detail', undefined, { approvalId: 'probe-a1', toolName: 'probe_tool' }));
          await sleep(600);
          const st = await page.evaluate(() => {
            const el = document.querySelector('[data-slot-probe-container] [data-testid="slot-approval-detail"]');
            return el ? { ok: true, id: el.getAttribute('data-approval-id') } : { ok: false };
          }).catch(() => ({ ok: false }));
          check('S8-slot5-dom', 'SLOT-5 审批详情：只读详情渲染（审批按钮仍归宿主）', st.ok && st.id === 'probe-a1', JSON.stringify(st));
        }
      }
    } finally {
      if (browser) await browser.close().catch(() => {});
      if (child) {
        try { child.kill(); } catch { /* already dead */ }
      }
      killByCmdline(`--remote-debugging-port=${PORT}`);
      killByCmdline(SMOKETAG);
      await sleep(800);
      try { rmSync(root, { recursive: true, force: true }); } catch { /* temp best effort */ }
    }
  }
  void results;
}

process.exitCode = finish('probe-b4-ui-slots');
