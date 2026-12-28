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
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runRuntimePhase } from './dead-component-runtime.mjs';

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

function analyzeComponent(abs, contents, chunkFiles, chunkTexts) {
  const rel = relative(REPO, abs).replace(/\\/g, '/');
  const src = readFileSync(abs, 'utf8');
  const { symbols, isBarrel } = extractExports(src);
  const base = basename(abs, extname(abs));
  const ownTest = (f) => basename(f).startsWith(base + '.') && /\.test\.(ts|tsx|js|mjs)$/.test(basename(f));
  const refFiles = [], traces = [];
  if (isBarrel) {
    const endName = base === 'index' ? basename(dirnameOf(abs)) : base;
    const barrelRe = new RegExp("['\"][^'\"]*/" + escRe(endName) + "['\"]");
    for (const [f, content] of contents) {
      if (f === rel || ownTest(f)) continue;
      if (barrelRe.test(content) || content.includes(endName + '/index')) { refFiles.push(f); traces.push({ file: f, kind: kindOf(f) }); }
    }
  } else {
    const wordRe = new RegExp('\\b(?:' + [base, ...symbols].map(escRe).join('|') + ')\\b');
    for (const [f, content] of contents) {
      if (f === rel || ownTest(f)) continue;
      if (wordRe.test(content)) { refFiles.push(f); traces.push({ file: f, kind: kindOf(f) }); }
    }
  }
  const chunkHits = [];
  if (!isBarrel) {
    const wordRe = new RegExp('\\b(?:' + [base, ...symbols].map(escRe).join('|') + ')\\b');
    for (let i = 0; i < chunkTexts.length; i++) {
      if (wordRe.test(chunkTexts[i])) chunkHits.push(relative(REPO, chunkFiles[i]).replace(/\\/g, '/'));
    }
  }
  const verdict = refFiles.length > 0 ? 'referenced' : (!isBarrel && chunkHits.length > 0) ? 'suspicious-chunk' : 'dead-static';
  return {
    path: rel, basename: base, layer: '前端组件', exports: symbols.slice(0, 12), isBarrel,
    refCount: refFiles.length, traces: traces.slice(0, 10), traceKinds: countKinds(traces),
    chunkHitCount: chunkHits.length, chunkHitFiles: chunkHits.slice(0, 5), verdict
  };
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
  const chunkFiles = existsSync(OUT_RENDERER) ? walk(OUT_RENDERER).filter((p) => /\.(js|html|css)$/.test(p)) : [];
  if (!chunkFiles.length) console.log('WARN: out/renderer 不存在，产物对表跳过（先 npm run build:renderer）');
  const chunkTexts = chunkFiles.map((p) => readFileSync(p, 'utf8'));
  console.log(`产物 chunk 对表面: ${chunkFiles.length} 个（.js/.html/.css）`);
  const t0 = Date.now();
  const results = comps.map((abs) => analyzeComponent(abs, contents, chunkFiles, chunkTexts));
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
  return runRuntimePhase({
    REPO, SHELL_DIR, OUT_RENDERER, ELECTRON, PORT, SMOKETAG, CONTROLS,
    staticPhase, listComponents, killByCmdline, collectFn, clickablesFn, fail
  });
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
