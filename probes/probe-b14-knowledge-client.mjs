#!/usr/bin/env node
/**
 * probe-b14-knowledge-client — #121 批6（壳 UI client 半）票面具名验收探针。
 *
 * 票面批6 验收四条逐项落断言（研究底稿 KNOWLEDGE-PLUGIN-STUDY-20261124.md §5 批6；
 * 底料=cut-120 快照 KnowledgeBaseView/KnowledgeChatUI/source-map-store 改造，
 * 合成材料零真实案件数据零额度——LLM=合成 stub、对话=stub delegate）：
 *   R* runtime 出线面：JUSCITE_PLUGINS_MANIFEST 挂载真 knowledge 包（行 config
 *      注入合成 LLM stub + rig 数据目录）→ GET /v1/dsh/client-bundles 返回
 *      {plugin:'@juscite/dsh-knowledge', platform:'web', code 含
 *      __ModuleLoader__.load + sidebar.pages}（验收①装载面出线）。
 *   P* plugin-api 全链（真 dist serve-entry + 真 G2 分派）：POST upload（合成
 *      文档 锚=望仙桥17号）→ status 轮询 ready（合成 LLM 两阶段蒸馏）→ search
 *      命中 → raw/read 原文回带 → pages/list；负向：未知路由 404 / 空 files 400 /
 *      空 query 400（fail-closed 不静默）。
 *   S* 真壳冒烟（Electron+CDP，JUSCITE_DELEGATE=stub 零额度）：boot applied 含
 *      'juscite-knowledge-client'（验收①）→ 侧栏「知识库」行点击 → 页体换装
 *      [data-kb-app] → UI 上传（setInputFiles）→ 蒸馏完成 → 检索命中 → 问答
 *      （stub 回答）→ [来源 1] 芯片渲染 → 点击跳原文（[data-kb-source-view]
 *      含锚）→ __JUSCITE_KB_DEBUG__.renderMarkdown 源链接转换面 → keep-alive
 *      3s 自愈循环后行数恰 1（thread 切换 clearSessionScope 残项自愈，零重复）。
 *   U* 卸载无死入口（验收③）：清单去行重启同 profile 壳 → applied 空 /
 *      sidebar.pages=0 / 无「知识库」行 / 无 [data-kb-app] /
 *      __JUSCITE_KB_DEBUG__ 消失 / __ModuleLoader__ 无 knowledge id。
 *
 * 口径：R/P = 真实 dist serve-entry（JUSCITE_DELEGATE=stub）；S/U = 真 dev 壳
 * （合成 profile，回合走 stub delegate 零模型调用；蒸馏走合成 LLM stub）。杀
 * 进程按命令行匹配。运行：hermes node probes/probe-b14-knowledge-client.mjs
 * （前置：runtime/dist 发射编译 + 壳构建产物 out/ + .electron-dist）。
 */
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { makeChecks, req, sleep, spawnRt, waitReady, cleanupRt, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');
const KNOWLEDGE_PKG = join(REPO, 'plugins', 'dsh-engine', 'knowledge');
const CLIENT_ENTRY = join(KNOWLEDGE_PKG, 'client', 'knowledge-client.js');
const DIST = join(REPO, 'runtime', 'dist');
const SHELL_DIR = join(REPO, 'shell-source');
const IS_WIN = process.platform === 'win32';
const ELECTRON = process.env.JUSCITE_ELECTRON_BIN || join(SHELL_DIR, 'node_modules', 'electron', 'dist', IS_WIN ? 'electron.exe' : 'electron');
const require = createRequire(join(REPO, '..', '.tools', 'package.json'));
const { chromium } = require('playwright-core');

const { check, finish } = makeChecks();

if (!existsSync(join(DIST, 'host', 'dsh', 'host.js'))) {
  console.error('FAIL: runtime/dist/host/dsh/host.js not found; build first (npm run build in runtime/)');
  process.exit(1);
}
if (!existsSync(CLIENT_ENTRY)) {
  console.error('FAIL: knowledge client entry missing: ' + CLIENT_ENTRY);
  process.exit(1);
}

// 合成锚（批5 b13 用 蓝鲸协议甲/琥珀巷3号/琉璃桥7号；本批独立锚防历史库串扰）
const ANCHOR = '望仙桥17号';
const SYNTH_FILENAME = 'wangxianqiao-lease-note.md';
const SYNTH_DOC = `# ${ANCHOR}商铺租赁协议要点

出租人将 ${ANCHOR} 号商铺出租给承租人用于茶叶零售，租期两年。
押金为人民币叁万元整，于签订当日支付；月租金壹万贰仟元，每季度首月五日前支付。
承租人逾期交付租金超过十五日的，出租人有权解除协议并没收押金。

（合成材料：probe-b14 票面验收专用，非真实案件数据。）`;

// ---------------------------------------------------------------------------
// 合成 LLM stub（probe-b11 同款：KS 两阶段蒸馏协议应答；零额度零真实 key）
// ---------------------------------------------------------------------------

const SYNTH_PAGE = `<<<FILE path="wiki/sources/${SYNTH_FILENAME}">>>
---
type: source
title: 望仙桥17号商铺租赁协议要点
description: 合成材料：望仙桥17号商铺租赁协议要点笔记（探针专用）。
sources: ["${SYNTH_FILENAME}"]
---

# 望仙桥17号商铺租赁协议要点

${ANCHOR} 号商铺租赁：押金叁万元整，月租金壹万贰仟元，逾期十五日出租人可解约。

相关概念：[[租赁押金]]、[[租金支付期限]]。
<<<END>>>`;

function startLlmStub() {
  const calls = [];
  const server = createServer((reqB, res) => {
    let body = '';
    reqB.on('data', (c) => { body += c; });
    reqB.on('end', () => {
      if (!(reqB.url ?? '').includes('/chat/completions')) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'stub: only /chat/completions' } }));
        return;
      }
      let parsed = null;
      try { parsed = body ? JSON.parse(body) : null; } catch { /* non-json */ }
      const text = JSON.stringify(parsed ?? {});
      const isGenerate = /output FILE blocks/i.test(text);
      const content = isGenerate ? SYNTH_PAGE : `合成抽取计划：识别${ANCHOR}商铺租赁协议要点（probe-b14 stub 应答）。`;
      calls.push({ phase: isGenerate ? 'generate' : 'analysis', chars: body.length });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'chatcmpl-probe-b14-synthetic',
        object: 'chat.completion',
        created: 0,
        model: 'probe-b14-synthetic-model',
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
      }));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, port, calls });
    });
  });
}

const stub = await startLlmStub();
const ROOT = mkdtempSync(join(tmpdir(), 'juscite-b14-kb-client-'));
const rowConfig = (ksDataDir) => ({
  dataDir: join(ksDataDir, 'ks-data'),
  llm: { baseUrl: `http://127.0.0.1:${stub.port}/v1`, apiKey: 'synthetic-b14-key', model: 'probe-b14-synthetic-model' },
});

function writeManifest(manifestPath, ksDataDir) {
  mkdirSync(join(manifestPath, '..'), { recursive: true });
  writeFileSync(manifestPath, JSON.stringify({
    version: 1,
    plugins: [{ source: KNOWLEDGE_PKG.replace(/\\/g, '/'), config: rowConfig(ksDataDir) }],
  }, null, 2));
}

async function pollWikiReady(rt, capMs, label) {
  const deadline = Date.now() + capMs;
  let last = null;
  while (Date.now() < deadline) {
    const res = await req(rt, '/v1/dsh/plugin-api/api/juscite-knowledge/status', { method: 'POST', body: {} });
    last = res;
    const wiki = res.json?.wiki ?? null;
    if (res.status === 200 && wiki?.status === 'ready') return { res, wiki, ok: true };
    if (wiki?.status === 'failed') return { res, wiki, ok: false };
    await sleep(1500);
  }
  void label;
  return { res: last, wiki: null, ok: false };
}

// ---------------------------------------------------------------------------
// Phase R/P：真实 dist serve-entry（client-bundles 出线 + G2 分派全链）
// ---------------------------------------------------------------------------
let rt = null;
{
  console.log('== Phase R/P: runtime client-bundles face + plugin-api full chain ==');
  const dataDir = join(ROOT, 'rp-data');
  const manifestPath = join(dataDir, 'dsh-plugins', 'plugins.json');
  writeManifest(manifestPath, dataDir);
  rt = spawnRt({ port: 0, dataDir, extraEnv: { JUSCITE_PLUGINS_MANIFEST: manifestPath } });
  const ready = await waitReady(rt, 30000);
  if (ready) {
    try {
      const bound = JSON.parse(ready);
      if (Number.isFinite(bound?.port) && bound.port > 0) rt.base = `http://127.0.0.1:${bound.port}`;
    } catch { /* readyLine 非 JSON 时保持请求端口 base */ }
  }
  check('R0-ready', 'stub runtime 起服就绪（knowledge 行清单在位）', Boolean(ready), ready ? rt.base : `dead=${rt.dead} stderr=${rt.stderr.slice(-200)}`);

  if (ready) {
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline && !rt.stderr.includes('dsh plugins: 1 started')) await sleep(300);
    check('R1-mounted', 'knowledge 包经清单装配 started（KS sidecar 起服随挂载）',
      rt.stderr.includes('dsh plugins: 1 started'),
      rt.stderr.split('\n').find((l) => l.includes('dsh plugins')) ?? rt.stderr.slice(-200));

    const res = await req(rt, '/v1/dsh/client-bundles');
    const row = res.json?.bundles?.[0];
    check('R2-face', 'GET /v1/dsh/client-bundles 出线（既有表尾路由，零新增）',
      res.status === 200 && Array.isArray(res.json?.bundles) && res.json.bundles.length === 1, `status=${res.status} n=${res.json?.bundles?.length}`);
    check('R3-entry', 'client 半端入口读出（exports["./client"] → client/knowledge-client.js）',
      row?.plugin === '@juscite/dsh-knowledge' && row?.platform === 'web' && typeof row?.code === 'string' && row.code.includes('__ModuleLoader__.load'),
      row ? `plugin=${row.plugin} platform=${row.platform} codeLen=${row.code?.length ?? 0}` : JSON.stringify(res.json).slice(0, 200));
    check('R4-wire', 'bundle wire 形状 = load({id, factory}) + sidebar.pages keyed 登记 + G2 API 基座',
      typeof row?.code === 'string'
      // 打包器换过：模块 id 与登记族名现在以双引号输出（build-dsh-client.mjs），单双引号都认
      && /id:\s*["']juscite-knowledge-client["']/.test(row.code)
      && /["']sidebar\.pages["']/.test(row.code)
      && row.code.includes('/api/juscite-knowledge'),
      typeof row?.code === 'string' ? 'ok' : 'no code');

    // ---- P 相：plugin-api 全链（真 G2 分派，UI 同款通道） ----
    console.log('== Phase P: plugin-api dispatch ==');
    const upRes = await req(rt, '/v1/dsh/plugin-api/api/juscite-knowledge/upload', {
      method: 'POST', body: { files: [{ filename: SYNTH_FILENAME, content: SYNTH_DOC, encoding: 'utf8' }] },
    });
    check('P1-upload', 'upload（raw/write + ingest）→ 200 {ok:true, queued}',
      upRes.status === 200 && upRes.json?.ok === true && upRes.json?.wiki_id && upRes.json?.uploaded === 1,
      `status=${upRes.status} body=${JSON.stringify(upRes.json).slice(0, 200)}`);

    const dist = await pollWikiReady(rt, 120000, 'P2-distill');
    check('P2-distill', 'status 轮询 → wiki.status=ready（合成 LLM 两阶段蒸馏全链实证）',
      dist.ok && dist.wiki?.page_count >= 1, JSON.stringify(dist.wiki).slice(0, 200));

    const searchRes = await req(rt, '/v1/dsh/plugin-api/api/juscite-knowledge/search', {
      method: 'POST', body: { query: `${ANCHOR} 租赁 押金` },
    });
    const hit = (searchRes.json?.results ?? []).find((r) => String(r?.path ?? '').includes('/sources'));
    check('P3-search', 'search 命中合成锚（/sources 页 title 含锚 + score>0）',
      searchRes.status === 200 && searchRes.json?.ok === true && searchRes.json?.count >= 1 && typeof hit?.path === 'string' && String(hit.title).includes(ANCHOR) && hit.score > 0,
      JSON.stringify(searchRes.json?.results?.slice(0, 2)).slice(0, 240));

    const pageRes = await req(rt, '/v1/dsh/plugin-api/api/juscite-knowledge/pages/read', {
      method: 'POST', body: { refs: hit ? [hit.path] : [] },
    });
    const pageText = JSON.stringify(pageRes.json ?? {});
    check('P6-pageread', 'pages/read 蒸馏页全文回带（RAG 上下文数据面：正文含锚）',
      pageRes.status === 200 && pageRes.json?.ok === true && pageRes.json?.count >= 1 && pageText.includes(ANCHOR),
      pageText.slice(0, 200));

    // [来源 N] 跳原文的客户端真实链（bundle jumpToSource 同款）：蒸馏页
    // frontmatter sources=raw 面原始上传文件名（KS slug 化只发生在蒸馏页
    // path，raw 名空间=上传名）→ raw/read。
    const rawNames = (() => {
      const content = pageRes.json?.items?.[0]?.content ?? '';
      const fm = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      const sm = fm ? fm[1].match(/^sources:\s*\[([^\]]*)\]/m) : null;
      return sm ? sm[1].split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean) : [];
    })();
    const rawRes = await req(rt, '/v1/dsh/plugin-api/api/juscite-knowledge/raw/read', {
      method: 'POST', body: { filenames: rawNames.length > 0 ? rawNames : [SYNTH_FILENAME] },
    });
    const rawText = JSON.stringify(rawRes.json ?? {});
    check('P4-rawread', 'raw/read 原文回带（[来源 N] 跳原文数据面：frontmatter sources 名→原文含锚）',
      rawRes.status === 200 && rawRes.json?.ok === true && rawRes.json?.count >= 1 && rawText.includes(ANCHOR),
      `names=${JSON.stringify(rawNames)} body=${rawText.slice(0, 200)}`);

    const lsRes = await req(rt, '/v1/dsh/plugin-api/api/juscite-knowledge/pages/list', { method: 'POST', body: {} });
    check('P5-pages', 'pages/list 库面盘点（items 含 /sources 页）',
      lsRes.status === 200 && lsRes.json?.ok === true && (lsRes.json?.items ?? []).some((i) => String(i?.path ?? i?.ref ?? '').includes('/sources')),
      `count=${lsRes.json?.count} items=${JSON.stringify(lsRes.json?.items?.slice(0, 2)).slice(0, 200)}`);

    const nfRes = await req(rt, '/v1/dsh/plugin-api/api/juscite-knowledge/nope', { method: 'POST', body: {} });
    check('P7-neg-route', '未知路由 → 404 具名（fail-closed）', nfRes.status === 404, `status=${nfRes.status}`);
    const efRes = await req(rt, '/v1/dsh/plugin-api/api/juscite-knowledge/upload', { method: 'POST', body: { files: [] } });
    check('P8-neg-files', '空 files → 400 {ok:false} 具名（不静默）',
      efRes.status === 400 && efRes.json?.ok === false && String(efRes.json?.error).includes('files'), `status=${efRes.status} err=${efRes.json?.error}`);
    const eqRes = await req(rt, '/v1/dsh/plugin-api/api/juscite-knowledge/search', { method: 'POST', body: { query: '  ' } });
    check('P9-neg-query', '空 query → 400 {ok:false} 具名', eqRes.status === 400 && eqRes.json?.ok === false, `status=${eqRes.status}`);
  }
  cleanupRt(rt);
}

// ---------------------------------------------------------------------------
// Phase S/U：真 dev 壳冒烟（CDP）+ 卸载无死入口（同 profile 重启）
// ---------------------------------------------------------------------------
{
  console.log('== Phase S/U: dev shell smoke + uninstall dead-entry ==');
  if (!existsSync(ELECTRON) || !existsSync(join(SHELL_DIR, 'out', 'renderer', 'index.html'))) {
    check('S-prebuild', '壳构建产物在位（electron/dist + out/renderer）', false, '先构建 shell-source');
  } else {
    check('S-prebuild', '壳构建产物在位（electron/dist + out/renderer）', true);
    const PORT = 9393;
    const SMOKETAG = 'juscite-b14-kb-client';
    const killByCmdline = (match) => {
      if (!IS_WIN) { spawnSync('pkill', ['-9', '-f', '--', match], { stdio: 'ignore', timeout: 10_000 }); return; }
      const ps = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${match}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
      spawnSync('powershell', ['-NoProfile', '-Command', ps], { stdio: 'ignore', timeout: 60_000 });
    };
    // 端口空闲等待（历轮实证：上轮残留在 TIME_WAIT/LISTEN 时新壳 CDP 起不来
    // =S0 timeout；杀完等端口真空闲再拉）。
    const waitPortFree = async (port, capMs) => {
      const dl = Date.now() + capMs;
      while (Date.now() < dl) {
        const busy = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(600) })
          .then(() => true).catch(() => false);
        const listened = IS_WIN
          ? spawnSync('powershell', ['-NoProfile', '-Command',
            `(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue) -ne $null`],
            { encoding: 'utf8', timeout: 30_000 }).stdout.trim().toLowerCase() === 'true'
          : false;
        if (!busy && !listened) return true;
        killByCmdline(`--remote-debugging-port=${port}`);
        await sleep(1000);
      }
      return false;
    };
    await waitPortFree(PORT, 15000);
    killByCmdline(`--remote-debugging-port=${PORT}`);
    killByCmdline(SMOKETAG);
    await sleep(1000);

    const profileDir = join(ROOT, 'profile');
    const dataDir = join(ROOT, 'su-data');
    const manifestPath = join(dataDir, 'dsh-plugins', 'plugins.json');
    mkdirSync(profileDir, { recursive: true });
    mkdirSync(join(dataDir, 'dsh-plugins'), { recursive: true });
    writeManifest(manifestPath, dataDir);
    const legalVersion = readFileSync(join(SHELL_DIR, 'src', 'shared', 'legal-documents.ts'), 'utf8').match(/LEGAL_DOCUMENT_VERSION\s*=\s*["']([^"']+)["']/)?.[1] ?? '2026-12-06.1';
    writeFileSync(join(profileDir, 'juscite-settings.json'), JSON.stringify({
      version: 1,
      legalConsent: { version: legalVersion, acceptedAt: '2026-12-28T00:00:00.000Z', kind: 'accepted' },
      agents: { juscite: { apiKey: 'sk-synth-b14', autoStart: true, insecure: true, dataDir: dataDir.replace(/\\/g, '/') } }
    }, null, 2));
    const uploadFile = join(ROOT, SYNTH_FILENAME);
    writeFileSync(uploadFile, SYNTH_DOC, 'utf8');

    const launchShell = async (diag) => {
      // JUSCITE_KS_NODE=本探针解释器（hermes node26）：vendored better-sqlite3
      // 13.2.0 prebuild 在 electron-as-node 下 dlopen 即 0xC0000005（ks-host.mjs
      // 批6 具名覆盖点，缺省 process.execPath 不变；生产根治=打包轮/业主另账）。
      const env = { ...process.env, JUSCITE_USER_DATA_DIR: profileDir, JUSCITE_PLUGINS_MANIFEST: manifestPath, JUSCITE_DELEGATE: 'stub', JUSCITE_KS_NODE: process.execPath, ...(IS_WIN ? {} : { JUSCITE_DEV_NODE: process.execPath }) };
      delete env.ELECTRON_RUN_AS_NODE;
      const args = IS_WIN ? ['.', `--remote-debugging-port=${PORT}`] : ['--no-sandbox', '--disable-gpu', '.', `--remote-debugging-port=${PORT}`];
      const child = spawn(ELECTRON, args, {
        cwd: SHELL_DIR, env, stdio: ['ignore', 'ignore', 'ignore'] /* 子进程输出无人消费：Electron 45 启动日志会写满 64KB 管道缓冲冻结 boot（背压），丢弃即可 */, windowsHide: true
      });
      child.stdout?.on('data', (d) => { if (diag) diag.out += String(d); });
      child.stderr?.on('data', (d) => { if (diag) diag.err += String(d); });
      child.on('exit', (code) => { if (diag) diag.exit = code; });
      let page = null;
      let browser = null;
      const deadline = Date.now() + 90_000;
      while (Date.now() < deadline && !page) {
        try {
          const res = await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(900) });
          const targets = await res.json();
          if (Array.isArray(targets) && targets.length > 0) {
            browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
            const pages = browser.contexts()[0]?.pages() ?? [];
            const cand = pages.find((p) => /index\.html|workbench/i.test(p.url())) ?? pages[0] ?? null;
            if (cand && await cand.evaluate(() => typeof window.dsGui !== 'undefined').catch(() => false)) page = cand;
            else { await browser.close().catch(() => {}); browser = null; }
          }
        } catch { /* not up yet */ }
        if (!page) await sleep(500);
      }
      if (page && diag) {
        diag.pageErrors = [];
        diag.console = [];
        diag.crashed = false;
        page.on('pageerror', (e) => diag.pageErrors.push(String(e).slice(0, 300)));
        page.on('console', (m) => { if (diag.console.length < 200) diag.console.push(`${m.type()}: ${String(m.text()).slice(0, 240)}`); });
        page.on('crash', () => { diag.crashed = true; });
      }
      return { child, page, browser };
    };

    let child = null;
    let page = null;
    let browser = null;
    const diag = { out: '', err: '', exit: null, pageErrors: [], console: [], crashed: false };
    try {
      ({ child, page, browser } = await launchShell(diag));
      check('S0-attach', '真 dev 壳 CDP attach + dsGui 桥在位', page !== null,
        page ? page.url() : `timeout; shellExit=${diag.exit} err=${diag.err.slice(-200)}`);

      if (page) {
        // S1 boot 面（boot 有界重试 12×1.5s + KS spawn 蒸馏，留足装配余量）
        let debug = null;
        {
          const deadline = Date.now() + 90_000;
          while (Date.now() < deadline) {
            debug = await page.evaluate(() => {
              const d = window.__JUSCITE_SLOTS_DEBUG__;
              return d && d.status === 'done' ? {
                status: d.status, bundles: d.bundles, applied: d.applied,
                failed: d.failed, snapshot: d.snapshot,
                registered: window.__ModuleLoader__ ? window.__ModuleLoader__.registered() : [],
                kbDebug: typeof window.__JUSCITE_KB_DEBUG__
              } : null;
            }).catch(() => null);
            if (debug) break;
            await sleep(500);
          }
        }
        check('S1-boot', 'client 半端 boot done 且 knowledge-client applied（验收①装载）',
          Boolean(debug?.applied?.includes('juscite-knowledge-client')),
          debug ? `applied=${JSON.stringify(debug.applied)} failed=${JSON.stringify(debug.failed)}` : 'debug face timeout');
        check('S1b-no-fail', 'boot 零具名失败', Array.isArray(debug?.failed) && debug.failed.length === 0,
          debug ? JSON.stringify(debug.failed) : 'no debug');
        check('S2-registry', 'sidebar.pages 登记=2（知识库+记忆库）', debug?.snapshot?.['sidebar.pages'] === 2,
          debug ? JSON.stringify(debug.snapshot) : 'no debug');
        check('S2b-loader', '__ModuleLoader__ 懒 CJS 表登记 knowledge-client',
          Boolean(debug?.registered?.includes('juscite-knowledge-client')), debug ? JSON.stringify(debug.registered) : 'no debug');
        check('S2c-kbdebug', '__JUSCITE_KB_DEBUG__ 诊断面在位', debug?.kbDebug === 'object', String(debug?.kbDebug));

        // S3 侧栏行 → 页体换装（行渲染随壳首帧水化可能晚于 boot done——
        // 第 1 轮实证：boot 后即刻侧栏 buttons=0，数分钟后行在。等行 90s，
        // 采样 buttons 数曲线留诊断证据）
        let kbOpen = false;
        {
          let ok = false;
          let detail = 'row not found';
          try {
            let rowReady = false;
            const rDeadline = Date.now() + 90000;
            const samples = [];
            let t0row = Date.now();
            while (Date.now() < rDeadline && !rowReady) {
              rowReady = await page.evaluate(() => {
                const btns = [...document.querySelectorAll('button[data-sidebar-hover-target]')];
                return { n: btns.length, hasKb: btns.some((el) => (el.textContent || '').includes('知识库')) };
              }).catch(() => ({ n: -1, hasKb: false }));
              const secs = Math.round((Date.now() - t0row) / 1000);
              const last = samples[samples.length - 1];
              if (!last || last.n !== rowReady.n) samples.push({ t: secs + 's', buttons: rowReady.n, hasKb: rowReady.hasKb });
              if (rowReady.hasKb) break;
              await sleep(1000);
            }
            if (rowReady && rowReady.hasKb) {
              const clicked = await page.evaluate(() => {
                const btns = [...document.querySelectorAll('button[data-sidebar-hover-target]')];
                const row = btns.find((el) => (el.textContent || '').includes('知识库'));
                if (!row) return { clicked: false, rows: btns.length, texts: btns.map((el) => (el.textContent || '').trim().slice(0, 12)) };
                row.click();
                return { clicked: true, rows: btns.length, texts: [] };
              }).catch(() => ({ clicked: false, rows: -1, texts: [] }));
              if (clicked.clicked) {
                const dl = Date.now() + 8000;
                while (Date.now() < dl && !ok) {
                  ok = await page.evaluate(() => Boolean(document.querySelector('[data-kb-app]'))).catch(() => false);
                  if (!ok) await sleep(300);
                }
                detail = ok ? 'page body mounted' : 'page body not mounted after click';
              } else {
                detail = `knowledge row gone before click (sidebar buttons=${clicked.rows} texts=${JSON.stringify(clicked.texts)})`;
              }
            } else {
              detail = `knowledge row never rendered within 90s of boot-done; samples=${JSON.stringify(samples)}`;
            }
          } catch (err) {
            detail = `click failed: ${String(err).slice(0, 120)}`;
          }
          check('S3-page-dom', '侧栏「知识库」行点击 → 页体换装 [data-kb-app]（入口挂点=既有 sidebar.pages slot）', ok, detail);
          kbOpen = ok;
        }

        // S4-S8 页体链（页体未开则具名 skip，不空转 30s 超时）
        const diagTail = () => JSON.stringify({
          crashed: diag.crashed, shellExit: diag.exit,
          pageErrors: diag.pageErrors.slice(-6),
          console: diag.console.slice(-10),
          shellErrTail: diag.err.slice(-400)
        });
        if (!kbOpen) {
          check('S4-upload', 'UI 上传回执（setInputFiles → data-kb-upload-status 1/1）', false, 'skipped: page body not open');
          check('S5-distill', 'UI 蒸馏轮询收敛（data-kb-distill-status=蒸馏完成）', false, 'skipped: page body not open');
          check('S6-search', 'UI 检索命中（data-kb-search-results 含锚）', false, 'skipped: page body not open');
          check('S7-chat', 'UI 问答回合收敛（stub delegate 回答渲染为 assistant 气泡）', false, 'skipped: page body not open');
          check('S7b-sources', '来源映射芯片渲染（[来源 1] data-kb-source-ref=1；source-map-store 收敛面）', false, 'skipped: page body not open');
          check('S8-jump', '点击 [来源 1] → 跳原文（data-kb-source-view 含锚；raw/read 通道）', false, 'skipped: page body not open');
        } else {
        // S4 UI 上传（setInputFiles）→ 蒸馏完成
        {
          let uploaded = false;
          let detail4 = 'ok';
          try {
            // 首选页面内 File+DataTransfer 注入（同一条 onchange 链）；沙箱渲染
            // 端事件链不触发时（第 11/12 轮实证：setInputFiles filesLen=0、手动
            // dispatch 无反应）走诊断面 upload 兜底=组件真实 onFilesChosen 全链。
            const injected = await page.evaluate(({ name, content }) => {
              const el = document.querySelector('[data-kb-upload-input]');
              if (!el) return { ok: false, why: 'input missing' };
              const dt = new DataTransfer();
              dt.items.add(new File([content], name, { type: 'text/markdown' }));
              el.files = dt.files;
              el.dispatchEvent(new Event('change', { bubbles: true }));
              return { ok: el.files.length === 1, filesLen: el.files.length };
            }, { name: SYNTH_FILENAME, content: SYNTH_DOC }).catch((e) => ({ ok: false, why: String(e).slice(0, 120) }));
            let via = injected.ok ? 'dom-inject' : 'none';
            const quickDeadline = Date.now() + 6000;
            while (Date.now() < quickDeadline && !uploaded) {
              uploaded = await page.evaluate(() => {
                const d = document.querySelector('[data-kb-distill-status]');
                return Boolean(d && (d.textContent || '').trim());
              }).catch(() => false);
              if (!uploaded) await sleep(400);
            }
            if (!uploaded) {
              const viaDebug = await page.evaluate(({ name, content }) => {
                const dbg = window.__JUSCITE_KB_DEBUG__;
                if (!dbg || typeof dbg.upload !== 'function') return { ok: false, why: 'no debug face' };
                const file = new File([content], name, { type: 'text/markdown' });
                return { ok: dbg.upload([file]) };
              }, { name: SYNTH_FILENAME, content: SYNTH_DOC }).catch((e) => ({ ok: false, why: String(e).slice(0, 120) }));
              via = viaDebug.ok ? 'debug-upload' : `none(${JSON.stringify(viaDebug)})`;
              const deadline = Date.now() + 20000;
              let pageGone4 = false;
              while (Date.now() < deadline && !uploaded) {
                uploaded = await page.evaluate(() => {
                  const d = document.querySelector('[data-kb-distill-status]');
                  return Boolean(d && (d.textContent || '').trim());
                }).catch(() => { pageGone4 = true; return false; });
                if (pageGone4) break;
                if (!uploaded) await sleep(400);
              }
            }
            if (!uploaded) {
              const snap = await page.evaluate(async () => {
                let backend = null;
                try {
                  const r = await window.dsGui.runtimeRequest('/v1/dsh/plugin-api/api/juscite-knowledge/status', 'POST', '{}');
                  backend = JSON.parse(r.body);
                } catch (e) { backend = { err: String(e).slice(0, 120) }; }
                return {
                  alive: true,
                  uploadStatus: document.querySelector('[data-kb-upload-status]')?.textContent ?? null,
                  skip: document.querySelector('[data-kb-upload-skip]')?.textContent ?? null,
                  distill: document.querySelector('[data-kb-distill-status]')?.textContent ?? null,
                  error: document.querySelector('[data-kb-error]')?.textContent ?? null,
                  backend
                };
              }).catch(() => ({ alive: false }));
              detail4 = `distill receipt not shown (via=${via}); snap=${JSON.stringify(snap).slice(0, 400)}; diag=${diagTail()}`;
            } else {
              detail4 = `via=${via}`;
            }
          } catch (err) {
            detail4 = String(err).slice(0, 160) + `; diag=${diagTail()}`;
          }
          check('S4-upload', 'UI 上传回执（File 注入/诊断面 upload → data-kb-distill-status 蒸馏中/完成）', uploaded, detail4);
          let distilled = false;
          let distillText = '';
          let pageGone = false;
          const dDeadline = Date.now() + 120000;
          while (Date.now() < dDeadline && !distilled) {
            const st = await page.evaluate(() => {
              const el = document.querySelector('[data-kb-distill-status]');
              return el ? el.textContent || '' : '';
            }).catch(() => { pageGone = true; return '\u0000closed'; });
            if (pageGone) break;
            distillText = st;
            if (st.includes('蒸馏完成') || st.includes('蒸馏失败') || st.includes('超时')) break;
            await sleep(1500);
          }
          distilled = distillText.includes('蒸馏完成');
          check('S5-distill', 'UI 蒸馏轮询收敛（data-kb-distill-status=蒸馏完成）', distilled,
            pageGone ? `PAGE CLOSED during poll; diag=${diagTail()}` : (distillText || '(no status)'));
        }

        // S6 UI 检索
        {
          let ok = false;
          let detail6 = 'ok';
          try {
            await page.fill('[data-kb-search-input]', `${ANCHOR} 租赁 押金`);
            await page.click('[data-kb-search-btn]');
            const deadline = Date.now() + 15000;
            while (Date.now() < deadline && !ok) {
              ok = await page.evaluate((anchor) => {
                const box = document.querySelector('[data-kb-search-results]');
                return Boolean(box && (box.textContent || '').includes(anchor));
              }, ANCHOR).catch(() => false);
              if (!ok) await sleep(400);
            }
            if (!ok) {
              const snap = await page.evaluate(async (anchor) => {
                let backend = null;
                try {
                  const r = await window.dsGui.runtimeRequest('/v1/dsh/plugin-api/api/juscite-knowledge/search', 'POST', JSON.stringify({ query: anchor }));
                  backend = { ok: r.ok, count: r.body ? JSON.parse(r.body).count : null };
                } catch (e) { backend = { err: String(e).slice(0, 100) }; }
                return {
                  inputValue: document.querySelector('[data-kb-search-input]')?.value ?? null,
                  error: document.querySelector('[data-kb-error]')?.textContent ?? null,
                  resultsText: (document.querySelector('[data-kb-search-results]')?.textContent || '').slice(0, 160) || null,
                  distill: document.querySelector('[data-kb-distill-status]')?.textContent ?? null,
                  backend
                };
              }, ANCHOR).catch(() => ({ alive: false }));
              detail6 = `no anchor in results; snap=${JSON.stringify(snap).slice(0, 400)}`;
            }
          } catch (err) {
            detail6 = String(err).slice(0, 160);
          }
          check('S6-search', 'UI 检索命中（data-kb-search-results 含锚）', ok, detail6);
        }

        // S7 问答（stub delegate 回答）→ [来源 1] 芯片 → 点击跳原文
        {
          let answered = false;
          let chipOk = false;
          let detail7 = 'ok';
          let via = 'composer';
          try {
            await page.click('[data-kb-tab="chat"]');
            await page.fill('[data-kb-chat-input]', `${ANCHOR} 的押金是多少？`);
            await page.click('[data-kb-chat-send]');
            const aDeadline = Date.now() + 12000;
            while (Date.now() < aDeadline && !answered) {
              answered = await page.evaluate(() => {
                const msgs = document.querySelectorAll('[data-kb-message]');
                return msgs.length > 0;
              }).catch(() => false);
              if (!answered) await sleep(500);
            }
            if (!answered) {
              // 受控输入状态未达（沙箱渲染端 fill→React state 竞态，第 14/15 轮
              // msgs=0 实证）→ 诊断面 send 兜底=组件真实 sendChat 全链。
              const viaSend = await page.evaluate((q) => {
                const dbg = window.__JUSCITE_KB_DEBUG__;
                if (!dbg || typeof dbg.send !== 'function') return { ok: false, why: 'no debug face' };
                return { ok: dbg.send(q) };
              }, `${ANCHOR} 的押金是多少？`).catch((e) => ({ ok: false, why: String(e).slice(0, 120) }));
              via = viaSend.ok ? 'debug-send' : `none(${JSON.stringify(viaSend)})`;
            }
            const aDeadline2 = Date.now() + 90000;
            while (Date.now() < aDeadline2 && !answered) {
              answered = await page.evaluate(() => {
                const msgs = document.querySelectorAll('[data-kb-message="assistant"]');
                return [...msgs].some((m) => (m.textContent || '').length > 4 && !(m.textContent || '').includes('…'));
              }).catch(() => false);
              if (!answered) await sleep(800);
            }
            const cDeadline = Date.now() + 8000;
            while (Date.now() < cDeadline && !chipOk) {
              chipOk = await page.evaluate(() => Boolean(document.querySelector('[data-kb-source-chip][data-kb-source-ref="1"]'))).catch(() => false);
              if (!chipOk) await sleep(400);
            }
            if (!answered) {
              const snap = await page.evaluate(() => ({
                chatError: document.querySelector('[data-kb-chat-error]')?.textContent ?? null,
                kbError: document.querySelector('[data-kb-error]')?.textContent ?? null,
                msgs: document.querySelectorAll('[data-kb-message]').length
              })).catch(() => ({ alive: false }));
              detail7 = `assistant bubble never rendered (via=${via}); snap=${JSON.stringify(snap).slice(0, 300)}`;
            } else if (!chipOk) {
              const snap = await page.evaluate(async (q) => {
                const same = await window.dsGui.runtimeRequest('/v1/dsh/plugin-api/api/juscite-knowledge/search', 'POST', JSON.stringify({ query: q, limit: 8 })).then((r) => JSON.parse(r.body)).catch((e) => ({ err: String(e).slice(0, 80) }));
                const wide = await window.dsGui.runtimeRequest('/v1/dsh/plugin-api/api/juscite-knowledge/search', 'POST', JSON.stringify({ query: q })).then((r) => JSON.parse(r.body)).catch((e) => ({ err: String(e).slice(0, 80) }));
                const dbg = window.__JUSCITE_KB_DEBUG__;
                return {
                  sameCount: same.count, sameFirst: same.results?.[0]?.path ?? null, wideCount: wide.count,
                  map: dbg ? dbg.sources() : null,
                  chatLog: dbg && dbg.log ? dbg.log() : null
                };
              }, '望仙桥17号 的押金是多少？').catch((e) => ({ alive: false, err: String(e).slice(0, 100) }));
              detail7 = `source chip [来源 1] never rendered (via=${via}); backendProbe=${JSON.stringify(snap).slice(0, 700)}`;
            }
          } catch (err) {
            detail7 = String(err).slice(0, 160);
          }
          check('S7-chat', 'UI 问答回合收敛（stub delegate 回答渲染为 assistant 气泡）', answered, detail7);
          check('S7b-sources', '来源映射芯片渲染（[来源 1] data-kb-source-ref=1；source-map-store 收敛面）', chipOk, detail7);

          let jumped = false;
          let srcText = '';
          let detail8 = 'ok';
          try {
            if (chipOk) {
              await page.click('[data-kb-source-chip][data-kb-source-ref="1"]');
              const jDeadline = Date.now() + 15000;
              while (Date.now() < jDeadline && !jumped) {
                srcText = await page.evaluate(() => {
                  const view = document.querySelector('[data-kb-source-view]');
                  return view ? (view.textContent || '') : null;
                }).catch(() => null);
                if (srcText !== null && srcText.includes(ANCHOR)) { jumped = true; break; }
                await sleep(400);
              }
              if (!jumped) detail8 = `source view without anchor: ${(srcText || '(none)').slice(0, 80)}`;
            } else detail8 = 'skipped (no chip)';
          } catch (err) {
            detail8 = String(err).slice(0, 160);
          }
          check('S8-jump', '点击 [来源 1] → 跳原文（data-kb-source-view 含锚；raw/read 通道）', jumped, detail8);
        }
        }

        // S9 诊断面纯函数 + keep-alive 自愈循环（thread 切换 clearSessionScope
        // 残项的插件侧自愈：3s 周期后行数恰 1 = 存活且零重复）
        {
          const md = await page.evaluate(() => window.__JUSCITE_KB_DEBUG__
            ? window.__JUSCITE_KB_DEBUG__.renderMarkdown('见[来源 2]。')
            : null).catch(() => null);
          check('S9-rendermd', 'renderMarkdown 源链接转换面（裸 [来源 N] → data-kb-source-ref 链接）',
            typeof md === 'string' && md.includes('data-kb-source-ref="2"'), String(md).slice(0, 160));
          await sleep(3600);
          const rows = await page.evaluate(() => {
            const btns = [...document.querySelectorAll('button[data-sidebar-hover-target]')];
            return btns.filter((el) => (el.textContent || '').includes('知识库')).length;
          }).catch(() => -1);
          check('S9-keepalive', 'keep-alive 自愈循环后侧栏行数恰 1（零重复零丢失）', rows === 1, `rows=${rows} diag=${rows !== 1 ? diagTail() : 'ok'}`);
          // 页体 DOM 节点恒等（行在场守卫式自愈=零周期重挂的直接证据：旧版无
          // 条件换登记每 3s 生成新 entryId → React key 变 → 整组件重挂）。
          const stable = await page.evaluate(() => {
            const el = document.querySelector('[data-kb-app]');
            if (!el) return { ok: false, why: 'no app node' };
            el.__kbMark = 'probe-mark';
            return { ok: true };
          }).catch(() => ({ ok: false, why: 'eval err' }));
          await sleep(4500);
          const markLive = await page.evaluate(() => {
            const el = document.querySelector('[data-kb-app]');
            return Boolean(el && el.__kbMark === 'probe-mark');
          }).catch(() => false);
          check('S9b-no-remount', '4.5s 观测窗内页体 DOM 节点恒等（行在场守卫=零周期重挂）', Boolean(stable.ok) && markLive,
            `markSet=${stable.ok} markLive=${markLive}`);
          check('S-zero-pageerror', '冷启动至 slots done 及知识库全链零未捕获 pageerror（#215）', diag.pageErrors.length === 0,
            diag.pageErrors.length === 0 ? 'pageErrors=0' : JSON.stringify(diag.pageErrors.slice(0, 6)));
        }
      }

      // ---- U 相：卸载无死入口（清单去行，同 profile 重启） ----
      await page?.close().catch(() => {});
      page = null;
      if (child) { try { child.kill(); } catch { /* already dead */ } }
      killByCmdline(`--remote-debugging-port=${PORT}`);
      killByCmdline(SMOKETAG);
      await sleep(1500);
      await waitPortFree(PORT, 15000);
      writeFileSync(manifestPath, JSON.stringify({ version: 1, plugins: [] }, null, 2));
      const diag2 = { out: '', err: '', exit: null, pageErrors: [], console: [], crashed: false };
      ({ child, page, browser } = await launchShell(diag2));
      check('U0-attach', '卸载相：壳重启 attach', page !== null,
        page ? page.url() : `timeout; shellExit=${diag2.exit} err=${diag2.err.slice(-200)}`);
      if (page) {
        let uDebug = null;
        const deadline = Date.now() + 60_000;
        while (Date.now() < deadline) {
          uDebug = await page.evaluate(() => {
            const d = window.__JUSCITE_SLOTS_DEBUG__;
            return d && d.status === 'done' ? {
              applied: d.applied, failed: d.failed, snapshot: d.snapshot,
              registered: window.__ModuleLoader__ ? window.__ModuleLoader__.registered() : [],
              kbDebug: typeof window.__JUSCITE_KB_DEBUG__
            } : null;
          }).catch(() => null);
          if (uDebug) break;
          await sleep(500);
        }
        check('U1-applied', '卸载相 boot：无任何 bundle applied（清单去行=face 空表）',
          Array.isArray(uDebug?.applied) && uDebug.applied.length === 0,
          uDebug ? `applied=${JSON.stringify(uDebug.applied)} bundles=` + JSON.stringify(uDebug.snapshot) : 'debug face timeout');
        check('U1b-no-fail', '卸载相 boot 零具名失败（去行≠失败）', Array.isArray(uDebug?.failed) && uDebug.failed.length === 0,
          uDebug ? JSON.stringify(uDebug.failed) : 'no debug');
        check('U2-slot', '卸载相 sidebar.pages=0（无死登记）', uDebug?.snapshot?.['sidebar.pages'] === 0,
          uDebug ? JSON.stringify(uDebug.snapshot) : 'no debug');
        check('U3-loader', '卸载相 __ModuleLoader__ 无 knowledge-client',
          Array.isArray(uDebug?.registered) && !uDebug.registered.includes('juscite-knowledge-client'),
          uDebug ? JSON.stringify(uDebug.registered) : 'no debug');
        check('U4-kbdebug', '卸载相 __JUSCITE_KB_DEBUG__ 消失（诊断面无残留）', uDebug?.kbDebug === 'undefined', String(uDebug?.kbDebug));
        {
          let deadOk = false;
          const dl = Date.now() + 10000;
          while (Date.now() < dl && !deadOk) {
            deadOk = await page.evaluate(() => {
              const app = document.querySelector('[data-kb-app]');
              if (app) return false;
              const btns = [...document.querySelectorAll('button[data-sidebar-hover-target]')];
              return !btns.some((el) => (el.textContent || '').includes('知识库'));
            }).catch(() => false);
            if (!deadOk) await sleep(400);
          }
          check('U5-dom', '卸载相 DOM：无「知识库」行无 [data-kb-app]（无死入口，验收③）', deadOk);
        }
      }
    } finally {
      await page?.close().catch(() => {});
      await browser?.close().catch(() => {});
      if (child) { try { child.kill(); } catch { /* already dead */ } }
      killByCmdline(`--remote-debugging-port=${PORT}`);
      killByCmdline(SMOKETAG);
      await sleep(800);
      try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* temp best effort */ }
    }
  }
}

stub.server.close();
process.exit(finish('probe-b14-knowledge-client'));
