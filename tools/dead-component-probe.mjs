#!/usr/bin/env node
/**
 * dead-component-probe — 「无引用前端组件」双证据定性工具（可复跑）。
 *
 * 背景：docs/internal/待裁定表-20261225.md 裁定项 3（业主 2026-12-25 拍板：
 * 「删（先查动态引用，删后构建＋UI 探针）」）。摸底重算全集 = components 目录
 * 全部 .ts/.tsx；本工具把该定性做成可复跑设施，后续组件增删可重跑对表。
 *
 * 两相证据（双证据才判死件；单证据=存疑保留）：
 *   static  静态面：
 *     a) 引用计数——对每个组件抽导出符号（含 basename 路径口径），在受管树
 *        （git ls-files 文本面，排除组件自身与其同名义伴测试）做精确词命中；
 *        barrel（纯 re-export 的 index.ts）只查目录式 import 路径。
 *     b) 产物对表——shell-source/out/renderer chunk（.js/.html/.css）同名命中
 *        计数（tree-shake 铁证：vite 不保留未引用模块）。
 *   runtime 真壳挂载观测：
 *     spawn .electron-dist/electron.exe（合成 profile + 独立 temp dataDir，
 *     零模型调用，windowsHide，唯一 CDP 端口 9387，按命令行匹配杀进程——
 *     与 probes/probe-b4-ui-slots.mjs Phase S 同纪律）→ playwright-core
 *     connectOverCDP → 页内 React fiber 树全量走查收集「已挂载组件函数名」
 *     → 侧栏/页签逐行 DOM 级点击遍历（b4 S6 同款，规避可见性规则误伤），
 *     每步合并挂载集合 → 与静态候选对表。
 *
 * 用法：
 *   node tools/dead-component-probe.mjs static    # 仅静态面
 *   node tools/dead-component-probe.mjs runtime   # 静态面 + 真壳挂载观测
 *   node tools/dead-component-probe.mjs all       # 同 runtime，另出 markdown 定性表
 *
 * 输出：人类可读汇总 + 末尾「=== JSON ===」机器段（重跑对表/台账引用用）。
 * 前置：npm run build:renderer（shell-source）后产物=源码；runtime 相另需
 *       ../.tools/node_modules/playwright-core 与 .electron-dist 在位。
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join, relative } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');
const SELF_REL = 'tools/dead-component-probe.mjs';
const SHELL_DIR = join(REPO, 'shell-source');
const COMPONENTS_DIR = join(SHELL_DIR, 'src', 'renderer', 'src', 'components');
const OUT_RENDERER = join(SHELL_DIR, 'out', 'renderer');
const ELECTRON = join(SHELL_DIR, 'node_modules', 'electron', 'dist', 'electron.exe');
const TEXT_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.md', '.html', '.htm',
  '.css', '.scss', '.ps1', '.py', '.sh', '.yml', '.yaml', '.txt', '.svg', '.xml', '.csv']);
const CONTROLS = ['shell-source/src/renderer/src/components/RuntimeBanner.tsx',
  'shell-source/src/renderer/src/components/astryx/AstryxButton.tsx'];

function fail(msg) { console.error('FAIL: ' + msg); process.exit(1); }
function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

function listComponents() {
  return walk(COMPONENTS_DIR).filter((p) => /\.tsx?$/.test(p)).filter((p) => !/\.test\./.test(basename(p))).sort();
}

/** 抽导出符号；barrel=全部导出均为 `export {...} from` / `export * from` 形态且无具名声明 */
function extractExports(src) {
  const syms = new Set();
  let namedDecl = false;
  const reDecl = /export\s+(?:const|let|var|function\*?|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g;
  for (let m; (m = reDecl.exec(src));) { syms.add(m[1]); namedDecl = true; }
  let braceWithoutFrom = false;
  const reBrace = /export\s*\{([^}]*)\}(?:\s*from\s*['"][^'"]+['"])?/g;
  for (let m; (m = reBrace.exec(src));) {
    if (!/from\s*['"]/.test(m[0])) braceWithoutFrom = true;
    for (const part of m[1].split(',')) {
      const seg = part.trim();
      if (!seg) continue;
      const asM = seg.match(/^([\w$]+)\s+as\s+([\w$]+)$/);
      if (asM) { syms.add(asM[1]); syms.add(asM[2]); } else syms.add(seg);
    }
  }
  const hasDefault = /export\s+default\b/.test(src);
  if (hasDefault) syms.add('default');
  const isBarrel = namedDecl === false && braceWithoutFrom === false && hasDefault === false && syms.size > 0;
  return { symbols: [...syms], isBarrel };
}

function refSurfaceFiles() {
  const r = spawnSync('git', ['-c', 'core.quotepath=false', 'ls-files', '-z'], { cwd: REPO, maxBuffer: 1 << 29 });
  if (r.status !== 0) fail('git ls-files 失败: ' + String(r.stderr));
  return r.stdout.toString('utf8').split('\0').filter((f) => {
    if (!f || f === SELF_REL) return false;
    if (/(^|\/)node_modules\//.test(f)) return false;
    if (f.startsWith('shell-source/out/') || f.startsWith('shell-source/.electron-dist/')) return false;
    if (!TEXT_EXT.has(extname(f).toLowerCase())) return false;
    // 删除轮复扫：git ls-files 含「已删未提交」的受管文件，盘面已缺的跳过（引用面=工作树现状）
    return existsSync(join(REPO, f));
  });
}

function staticPhase() {
  const comps = listComponents();
  console.log(`== static 相：components 全集 ${comps.length} 个 .ts/.tsx ==`);
  const surface = refSurfaceFiles();
  console.log(`引用面（受管文本文件，已排除工具自身与构建产物）: ${surface.length}`);
  const contents = new Map();
  for (const f of surface) {
    try { contents.set(f, readFileSync(join(REPO, f), 'utf8')); }
    catch (e) { fail(`引用面读失败 ${f}: ${e.message}`); }
  }
  let chunkFiles = [];
  if (existsSync(OUT_RENDERER)) chunkFiles = walk(OUT_RENDERER).filter((p) => /\.(js|html|css)$/.test(p));
  else console.log('WARN: out/renderer 不存在，产物对表跳过（先 npm run build:renderer）');
  const chunkTexts = chunkFiles.map((p) => readFileSync(p, 'utf8'));
  console.log(`产物 chunk 对表面: ${chunkFiles.length} 个（.js/.html/.css）`);
  const t0 = Date.now();
  const results = [];
  for (const abs of comps) {
    const rel = relative(REPO, abs).replace(/\\/g, '/');
    const src = readFileSync(abs, 'utf8');
    const { symbols, isBarrel } = extractExports(src);
    const base = basename(abs, extname(abs));
    const ownTest = (f) => {
      const b = basename(f);
      return b.startsWith(base + '.') && /\.test\.(ts|tsx|js|mjs)$/.test(b);
    };
    // 引用计数（排除自身与同名义伴测试；barrel 只认目录式 import 路径）
    const refFiles = [];
    const traces = [];
    if (isBarrel) {
      // barrel 引用口径：index.ts 认「以父目录名收尾」的目录式 import（…/astryx'）；
      // 其余 barrel 文件认「以自身文件名收尾」的 import（…/settings-sections'）。
      const endName = base === 'index' ? basename(dirnameOf(abs)) : base;
      const barrelRe = new RegExp("['\"][^'\"]*/" + escRe(endName) + "['\"]");
      for (const [f, content] of contents) {
        if (f === rel || ownTest(f)) continue;
        if (barrelRe.test(content) || content.includes(endName + '/index')) {
          refFiles.push(f);
          traces.push({ file: f, kind: kindOf(f) });
        }
      }
    } else {
      const wordRe = new RegExp('\\b(?:' + [base, ...symbols].map(escRe).join('|') + ')\\b');
      for (const [f, content] of contents) {
        if (f === rel || ownTest(f)) continue;
        if (wordRe.test(content)) {
          refFiles.push(f);
          traces.push({ file: f, kind: kindOf(f) });
        }
      }
    }
    // 产物对表（barrel 纯 re-export 无自身产物可查，结构性跳过）
    let chunkHits = [];
    if (!isBarrel) {
      const wordRe = new RegExp('\\b(?:' + [base, ...symbols].map(escRe).join('|') + ')\\b');
      for (let i = 0; i < chunkTexts.length; i++) {
        if (wordRe.test(chunkTexts[i])) chunkHits.push(relative(REPO, chunkFiles[i]).replace(/\\/g, '/'));
      }
    }
    let verdict;
    if (refFiles.length > 0) verdict = 'referenced';
    else if (isBarrel) verdict = 'dead-static';
    else if (chunkHits.length > 0) verdict = 'suspicious-chunk';
    else verdict = 'dead-static';
    results.push({
      path: rel, basename: base, layer: '前端组件',
      exports: symbols.slice(0, 12), isBarrel,
      refCount: refFiles.length, traces: traces.slice(0, 10),
      traceKinds: countKinds(traces),
      chunkHitCount: chunkHits.length, chunkHitFiles: chunkHits.slice(0, 5),
      verdict
    });
  }
  console.log(`静态分析耗时 ${Math.round((Date.now() - t0) / 1000)}s\n`);
  return { results, chunkFileCount: chunkFiles.length };
}

function dirnameOf(p) {
  const parts = p.replace(/\\/g, '/').split('/');
  parts.pop();
  return parts.join('/');
}
function kindOf(f) {
  if (/(^|\/)__tests__\//.test(f) || /\.test\.[a-z]+$/.test(f)) return 'test';
  if (f.startsWith('shell-source/src/')) return 'src';
  return 'other';
}
function countKinds(traces) {
  const k = { src: 0, test: 0, other: 0 };
  for (const t of traces) k[t.kind] += 1;
  return k;
}

// ---- runtime 相：真壳挂载观测（纪律同 probes/probe-b4-ui-slots.mjs Phase S）----
const PORT = 9387;
const SMOKETAG = 'juscite-dead-component-probe';

function killByCmdline(match) {
  const ps = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${match}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  spawnSync('powershell', ['-NoProfile', '-Command', ps], { stdio: 'ignore', timeout: 60_000 });
}

function collectFn() {
  const names = new Set();
  let anchor = null;
  for (const el of document.querySelectorAll('body *')) {
    if (Object.keys(el).some((k) => k.startsWith('__reactFiber$'))) { anchor = el; break; }
  }
  if (!anchor) return { ok: false, names: [] };
  const key = Object.keys(anchor).find((k) => k.startsWith('__reactFiber$'));
  let root = anchor[key];
  while (root.return) root = root.return;
  const stack = [root];
  let guard = 0;
  while (stack.length && guard < 300000) {
    const f = stack.pop();
    guard += 1;
    if (!f) continue;
    const t = f.type;
    if (typeof t === 'function') names.add(t.displayName || t.name || '(anon)');
    else if (t && typeof t === 'object') {
      if (typeof t.render === 'function') names.add(t.render.displayName || t.render.name || '(forwardRef)');
      else if (typeof t.type === 'function') names.add(t.type.displayName || t.type.name || '(lazy)');
    }
    if (f.child) stack.push(f.child);
    if (f.sibling) stack.push(f.sibling);
  }
  return { ok: true, visited: guard, names: [...names] };
}

function clickablesFn() {
  const SKIP = /(发送|send|停止|stop$|删除|delete|重试|retry|清空|清\(空\)|重置|reset|关闭|close|退出|登出|注销|卸载|uninstall|重启|restart|检查更新|立即更新|install|升级|打开日志|打开数据|打开.*目录|打开.*文件夹|官网|浏览器|反馈|http|www\.)/i;
  const els = [...document.querySelectorAll('button, a, [role="tab"], [role="menuitem"], [role="option"], [data-sidebar-hover-target]')];
  const seen = new Set();
  const out = [];
  for (const el of els) {
    const text = (el.textContent || '').trim().replace(/\s+/g, ' ');
    if (!text || text.length > 24) continue;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
    if (SKIP.test(text)) continue;
    const key = el.tagName + '|' + text;
    if (seen.has(key)) continue;
    seen.add(key);
    const role = el.getAttribute('role');
    const prio = el.hasAttribute('data-sidebar-hover-target') ? 0 : (role === 'tab' || role === 'menuitem') ? 1 : 2;
    out.push({ key, text, prio, visible: Boolean(el.offsetParent) });
  }
  const vis = out.filter((c) => c.visible);
  const list = vis.length > 0 ? vis : out;
  list.sort((a, b) => a.prio - b.prio);
  return list.slice(0, 150).map(({ key, text, prio }) => ({ key, text, prio }));
}

async function runtimePhase() {
  const st = staticPhase();
  if (!existsSync(ELECTRON)) fail('缺 shell-source/.electron-dist/electron.exe');
  if (!existsSync(join(OUT_RENDERER, 'index.html'))) fail('缺 out/renderer/index.html（先 cd shell-source && npm run build:renderer）');
  const newestSrc = Math.max(...listComponents().map((p) => statSync(p).mtimeMs));
  const builtAt = statSync(join(OUT_RENDERER, 'index.html')).mtimeMs;
  if (newestSrc > builtAt + 2000) fail('out/renderer 落后于组件源码（先重构建 npm run build:renderer，保证产物=源码再观测）');
  const require = createRequire(join(REPO, '..', '.tools', 'package.json'));
  const { chromium } = require('playwright-core');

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

  let child = null;
  let browser = null;
  const roundLog = [];
  let mountedNames = [];
  try {
    const env = { ...process.env, JUSCITE_USER_DATA_DIR: profileDir };
    delete env.ELECTRON_RUN_AS_NODE;
    child = spawn(ELECTRON, ['.', `--remote-debugging-port=${PORT}`], {
      // windowsHide 与 b6-g6/b0r7 对齐（false）：Electron 45 下 true 会让壳停在
      // StartupShell（35 时代无此现象），真壳遍历没有主界面可走。
      cwd: SHELL_DIR, env, stdio: ['ignore', 'ignore', 'ignore'] /* 子进程输出无人消费：Electron 45 启动日志会写满 64KB 管道缓冲冻结 boot（背压），丢弃即可 */, windowsHide: false
    });
    let page = null;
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
            if (cand && await cand.evaluate(() => Boolean(document.querySelector('body *'))).catch(() => false)) page = cand;
          }
        } catch { /* 壳未起完，轮询重试 */ }
        if (!page) await new Promise((r) => setTimeout(r, 500));
      }
    }
    if (!page) fail('90s 内未完成 CDP attach（真壳没起来）');
    console.log(`attach: ${page.url()}`);
    let bootNames = [];
    {
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        const c = await page.evaluate(collectFn).catch(() => null);
        if (c && c.ok) { bootNames = c.names; break; }
        await new Promise((r) => setTimeout(r, 500));
      }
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
    const bootDiag = await page.evaluate(() => ({
      title: document.title,
      text: (document.body?.innerText || '').slice(0, 300),
      allButtons: document.querySelectorAll('button, a, [role="tab"], [role="menuitem"], [role="option"], [data-sidebar-hover-target]').length,
      visibleButtons: [...document.querySelectorAll('button')].filter((b) => b.offsetParent).length
    })).catch((e) => ({ err: String(e).slice(0, 160) }));
    // UI 就绪等待 + 法律同意门放行（LegalConsentBoundary）：合成 profile 冷启动在
    // Electron 45 上比 35 慢（Loading→设置读取→同意门→主界面），门出现就「暂不确认」
    // 放行（不写同意记录），侧栏可点即就绪；120s 等不到=大声失败，不带病产出证据。
    let uiReady = false, consentDeferred = false;
    {
      const deadline = Date.now() + 120_000;
      while (Date.now() < deadline && !uiReady) {
        const st = await page.evaluate(() => {
          const deferBtn = document.querySelector('button[data-legal-defer]:not(:disabled)');
          if (deferBtn) { deferBtn.click(); return 'deferred'; }
          const gate = document.querySelector('[role="dialog"][aria-label*="用户协议"]');
          if (gate) return 'gate';
          const clickable = document.querySelector('button, [role="tab"], [data-sidebar-hover-target]');
          return clickable ? 'ready' : 'loading';
        }).catch(() => 'loading');
        if (st === 'deferred') consentDeferred = true;
        if (st === 'ready') uiReady = true;
        await new Promise((r) => setTimeout(r, st === 'loading' ? 1000 : 500));
      }
    }
    if (!uiReady) {
      const diag = await page.evaluate(() => ({
        text: (document.body?.innerText || '').slice(0, 300),
        buttons: document.querySelectorAll('button').length
      })).catch((e) => ({ err: String(e).slice(0, 160) }));
      fail(`真壳 120s 未到主界面（同意门处理=${consentDeferred ? 'deferred' : '未出现'}）诊断=${JSON.stringify(diag)}`);
    }
    console.log(`UI 就绪（同意门${consentDeferred ? '已放行' : '未出现'}）；boot 诊断: ${JSON.stringify(bootDiag)}`);
    console.log(`boot 挂载名(${bootNames.length}): ${JSON.stringify(bootNames.slice(0, 25))}${bootNames.length > 25 ? ' …' : ''}`);
    const union = new Set(bootNames);
    const merge = () => page.evaluate(collectFn).then((c) => {
      if (!c || !c.ok) throw new Error('fiber 根未找到（页面非 React 或渲染失败）');
      for (const n of c.names) union.add(n);
      return c.names.length;
    });
    await merge();
    console.log(`boot 挂载集合: ${union.size} 个组件名`);
    // 侧栏/页签逐行 DOM 级点击遍历（b4 S6 同款：行内 el.click()，规避可见性规则误伤）
    const clicked = new Set();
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
      if (!okClick) { clicked.add(next.key); continue; }
      clicked.add(next.key);
      await new Promise((r) => setTimeout(r, 700));
      const n = await merge();
      // Escape 收起弹层，避免下一轮困在对话框里
      await page.evaluate(() => {
        for (const t of [window, document, document.activeElement]) {
          t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        }
      }).catch(() => {});
      roundLog.push({ round, clicked: next.text, mountedNow: n, unionSize: union.size });
    }
    console.log(`遍历完成：点击 ${clicked.size} 项 / ${roundLog.length} 轮，挂载集合并集 ${union.size} 个组件名`);
    mountedNames = [...union].sort();

    // 对表：静态候选 × 挂载集合（basename 或任一导出符号出现在挂载集合=活）
    // barrel 是编译期门面（纯 re-export 无自身运行时形态），运行时对表记 n/a。
    const cands = st.results.filter((r) => r.verdict === 'dead-static' || r.verdict === 'suspicious-chunk');
    const verdicts = cands.map((c) => {
      if (c.isBarrel) return { path: c.path, basename: c.basename, staticVerdict: c.verdict, mountedName: null, runtime: 'n/a-barrel' };
      const names = [c.basename, ...c.exports];
      const hit = names.find((n) => union.has(n)) ?? null;
      return { path: c.path, basename: c.basename, staticVerdict: c.verdict, mountedName: hit, runtime: hit ? 'mounted' : 'not-mounted' };
    });
    const controls = CONTROLS.map((rel) => {
      const row = st.results.find((r) => r.path === rel);
      if (!row) return { path: rel, present: false };
      const names = [row.basename, ...row.exports];
      const hit = names.find((n) => union.has(n)) ?? null;
      return { path: rel, present: Boolean(hit), mountedName: hit };
    });
    const reliable = controls.every((c) => c.present);
    if (!reliable) console.log('WARN: 对照组未全部挂载——本次观测不可靠（页面未渲染出完整工作台），runtime 证据不得采信');
    console.log('\n-- 静态候选 × 挂载观测 --');
    for (const v of verdicts) console.log(`${v.runtime === 'mounted' ? 'MOUNTED' : 'absent '} ${v.basename}  (${v.path})`);
    console.log('-- 对照组（活件应 mounted）--');
    for (const c of controls) console.log(`${c.present ? 'MOUNTED' : 'absent '} ${c.path}${c.mountedName ? ' as ' + c.mountedName : ''}`);
    return { st, mountedNames, verdicts, controls, reliable, roundLog };
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (child) { try { child.kill(); } catch { /* 已退出 */ } }
    killByCmdline(`--remote-debugging-port=${PORT}`);
    killByCmdline(SMOKETAG);
    await new Promise((r) => setTimeout(r, 800));
    try { rmSync(root, { recursive: true, force: true }); } catch { /* temp 清理尽力 */ }
  }
}

function markdownTable({ st, verdicts }) {
  const byPath = new Map(st.results.map((r) => [r.path, r]));
  const runtimeByPath = new Map((verdicts ?? []).map((v) => [v.path, v]));
  const lines = [
    '| 组件 | 层级 | 静态证据 | 运行时证据 | 结论 |',
    '|---|---|---|---|---|'
  ];
  for (const r of st.results) {
    // referenced 行只保留「零代码引用、仅外部痕迹」的守卫相关行（如探针读源码型引用）
    const traceOnly = r.traceKinds.src === 0 && r.traceKinds.test === 0 && r.traceKinds.other > 0;
    const interesting = r.verdict !== 'referenced' || traceOnly || CONTROLS.includes(r.path);
    if (!interesting) continue;
    const rt = runtimeByPath.get(r.path);
    let staticEv;
    if (r.refCount > 0) {
      const tr = r.traces.slice(0, 3).map((t) => `${t.file}(${t.kind})`).join('、');
      staticEv = `引用计数=${r.refCount}：${tr}${r.refCount > 3 ? '…' : ''}`;
    } else {
      staticEv = `引用计数=0（${r.isBarrel ? 'barrel import 口径' : '路径+符号双口径'}）`;
    }
    if (!r.isBarrel) staticEv += `；chunk 命中=${r.chunkHitCount}`;
    const runtimeEv = !rt ? '（未跑 runtime 相）'
      : rt.runtime === 'mounted' ? `真壳挂载集合出现（${rt.mountedName}）`
        : rt.runtime === 'n/a-barrel' ? 'barrel 无运行时形态（n/a）'
          : '真壳挂载集合未出现';
    let conclusion;
    if (r.refCount > 0) conclusion = '有引用痕迹→存疑保留';
    else if (rt && rt.runtime === 'mounted') conclusion = '运行时动态引用→存疑保留';
    else if (r.verdict === 'suspicious-chunk') conclusion = '产物含名但源零引用→存疑保留';
    else if (rt && rt.runtime === 'n/a-barrel') conclusion = '静态死（barrel 零 import，运行时无形态）→死件（删）';
    else conclusion = rt ? '双证据齐→死件（删）' : '静态死（待 runtime 相确认）';
    lines.push(`| ${r.path} | ${r.layer} | ${staticEv} | ${runtimeEv} | ${conclusion} |`);
  }
  return lines.join('\n');
}

function main() {
  const mode = process.argv[2] ?? 'all';
  if (!['static', 'runtime', 'all'].includes(mode)) {
    console.error('用法: node tools/dead-component-probe.mjs [static|runtime|all]');
    process.exit(2);
  }
  const payload = mode === 'static'
    ? { st: staticPhase() }
    : null;
  const run = async () => {
    const out = mode === 'static' ? payload : await runtimePhase();
    if (mode !== 'static') {
      console.log('\n== markdown 定性表 ==\n');
      console.log(markdownTable(out));
    }
    console.log('\n=== JSON ===');
    const jsonOut = mode === 'static'
      ? { mode, ...out }
      : { mode, results: out.st.results, mountedCount: out.mountedNames.length, mountedNames: out.mountedNames, reliable: out.reliable, verdicts: out.verdicts, controls: out.controls, roundLog: out.roundLog };
    console.log(JSON.stringify(jsonOut, null, 1));
  };
  if (mode === 'static') run();
  else run().catch((e) => { console.error('FAIL: ' + (e && e.stack || e)); process.exit(1); });
}

main();
