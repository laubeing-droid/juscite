#!/usr/bin/env node
/**
 * probe-122-data-provider — #122 步6（验收⑤）提供方插件探针。
 *
 * 票面条目⑤：「hub 模块数据面=提供方插件方案落地（案件/日程读面，不开 runtime
 * 后门）——提供方插件挂载成功，其读面数据与 runtime 既有案件/日程读路由一致
 * （同源回环取证）；runtime 侧零新增专用数据出口路由（I-1 追加段只含分派行，
 * 无数据直通行）。」
 *
 * 断言分相：
 *   M  挂载面：fresh 冷启 11/0/0（池增 data-provider 包；#121 批2 起 knowledge、#113 起 calc、#114 起 butler 在池）；stderr 具名 mounted；
 *      catalog juscite-dsh 记录=55（#121 批3 knowledge 六工具入册 41→47；#116 docs 三件 47→50【#113 批既存漂移归位】；#113 calc 三件 50→53；#114 butler 二件 53→55；提供方仍零模型工具）。
 *   E  env 通道：/state runtime=configured（serve-entry JUSCITE_RUNTIME_URL 注入面
 *      生产消费证据；插件源含具名 503 未配置分支=静态对表）。
 *   D  案件读面：合成案件经 runtime 写路由落库 → 消费方经标准分派行
 *      /v1/dsh/plugin-api/api/juscite-data-provider/cases 读回 → 与 runtime 读路由
 *      直读**同源比对**（id/题目一致）；单案 ?id= / 搜索 ?q= 两形；未知 id 404
 *      插件语义透传。
 *   S  日程读面：合成事件两件（不同日期）→ 提供方列表与 runtime 直读同源；
 *      ?date= 过滤只留当日；跨维注记（无 caseId 维度，README/头注具名）。
 *   NB 不开后门断言：runtime/src 内零 'juscite-data-provider' 引用（runtime 不识
 *      插件=无专用数据出口）；http-server.ts #122 追加仅 `* /v1/dsh/plugin-api/*`
 *      一条分派行；I-1 路由表行数保持 253（步3 基线，probe-host-route-table 门禁
 *      另有全量对表）。
 *
 * 口径：Phase 实跑=dev dist serve-entry（hermes node26.13.1）；数据卫生=
 * DSH_HOME/JUSCITE_* 八键临时重定向（b7-02/b7-05 先例；防合成写穿用户机 ~/.dsh）。
 * 运行：node probes/probe-122-data-provider.mjs
 * （先 npm run build in runtime/）。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecks, sleep } from './rig.mjs';

const HERE = normalize(import.meta.dirname);
const REPO = normalize(join(HERE, '..'));
const DEV_ENTRY = join(REPO, 'runtime', 'dist', 'cli', 'serve-entry.js');
const HTTP_SERVER_TS = join(REPO, 'runtime', 'src', 'server', 'http-server.ts');
const RUNTIME_SRC = join(REPO, 'runtime', 'src');
const PROVIDER_INDEX = join(REPO, 'plugins', 'dsh-engine', 'workspace', 'data-provider', 'index.js');
const POOL_MANIFEST = join(REPO, 'plugins', 'dsh-engine', 'plugins.json');

if (!existsSync(DEV_ENTRY)) {
  console.error(`FAIL: ${DEV_ENTRY} not found; build first (npm run build in runtime/)`);
  process.exit(1);
}

const { check, finish } = makeChecks();
const spawned = [];

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

/** spawn serve-entry（port 0 绑定回带 readyLine；env 全量卫生重定向）。 */
function spawnProvider({ extraEnv = {} } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-122-dataprovider-'));
  const dshHome = mkdtempSync(join(tmpdir(), 'juscite-122-dataprovider-dsh-'));
  const env = { ...process.env };
  delete env.JUSCITE_PLUGINS_MANIFEST;
  Object.assign(env, {
    ELECTRON_RUN_AS_NODE: '1',
    JUSCITE_RUNTIME_TOKEN: 'probe-token-123',
    JUSCITE_DELEGATE: 'stub',
    // 数据卫生（probe-122-bundled-mount D 段同款八键）：docs/cases 等上游契约
    // 落 $DSH_HOME/data/*，不重定向则合成写穿用户机 ~/.dsh。
    DSH_HOME: dshHome,
    JUSCITE_DOCS_DB: join(dshHome, 'data', 'juscite-docs', 'docs.db'),
    JUSCITE_CASES_DB: join(dshHome, 'data', 'juscite-cases', 'cases.db'),
    JUSCITE_SCHEDULE_LINKS_DB: join(dshHome, 'data', 'juscite-schedule-links', 'schedule.db'),
    JUSCITE_REDACTION_DB: join(dshHome, 'data', 'juscite-redaction', 'redaction.db'),
    JUSCITE_RESEARCH_DIR: join(dshHome, 'data', 'juscite-research'),
    JUSCITE_SKILLS_DIR: join(dshHome, 'skills'),
    JUSCITE_SKILL_MARKET: join(dshHome, 'skill-market'),
    JUSCITE_SKILL_TRASH: join(dshHome, 'skill-trash'),
    JUSCITE_DATA_DIR: dataDir,
  }, extraEnv);
  const child = spawn(process.execPath, [DEV_ENTRY, '--host', '127.0.0.1', '--port', '0', '--data-dir', dataDir], {
    env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir, dshHome, base: 'http://127.0.0.1:0', token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
  child.stdout.on('data', (d) => {
    rt.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) {
        rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
        try {
          const bound = JSON.parse(rt.readyLine);
          if (Number.isFinite(bound?.port) && bound.port > 0) rt.base = `http://127.0.0.1:${bound.port}`;
        } catch { /* 非 JSON readyLine 保持缺省 base */ }
      }
    }
  });
  child.stderr.on('data', (d) => (rt.stderr += String(d)));
  child.on('exit', () => (rt.dead = true));
  spawned.push(rt);
  return rt;
}

async function req(rt, path, { method = 'GET', token = true, body } = {}) {
  const h = {};
  if (token) h.authorization = `Bearer ${rt.token}`;
  if (body !== undefined) {
    h['content-type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const res = await fetch(rt.base + path, { method, headers: h, body, signal: AbortSignal.timeout(20000) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep text */ }
  return { status: res.status, text, json };
}

async function waitMountReport(rt, ms = 90_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const m = /dsh plugins: (\d+) started, (\d+) failed, (\d+) skipped \(manifest: (.+?)\)\n/.exec(rt.stderr);
    if (m) return { started: Number(m[1]), failed: Number(m[2]), skipped: Number(m[3]), manifest: m[4] };
    if (rt.dead) return null;
    await sleepMs(150);
  }
  return null;
}

function isoDaysFromNow(days, hour = 10) {
  const d = new Date(Date.now() + days * 86_400_000);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

// ---------------------------------------------------------------------------
console.log('== Phase M: mount face ==');
const rt = spawnProvider();
{
  const t0 = Date.now();
  while (!rt.readyLine && !rt.dead && Date.now() - t0 < 30_000) await sleepMs(150);
}
check('M0/ready', 'runtime readyLine 在位（--port 0 绑定回带）', !!rt.readyLine, rt.readyLine ?? rt.stderr.slice(-300));
const report = await waitMountReport(rt);
check('M1/装配报告', 'fresh 冷启装配报告 started=12 failed=0 skipped=0（池增 data-provider 包，步2 基线 7→8；#121 批2 池增 knowledge 包，基线 8→9；#113 池增 calc 包，基线 9→10；#114 池增 butler 包，基线 10→11；#115 池增 viz 包，基线 11→12）',
  !!report && report.started === 12 && report.failed === 0 && report.skipped === 0,
  report ? `${report.started}/${report.failed}/${report.skipped}` : rt.stderr.slice(-300));
check('M2/具名挂载', 'workspace 承接 data-provider 具名 mounted（juscite.bridge.juscite-workspace stderr 行；旧 juscite-data-provider 不再独立挂载）',
  rt.stderr.includes('[dsh-host] juscite.bridge.juscite-workspace mounted')
  && !rt.stderr.includes('[dsh-host] juscite.bridge.juscite-data-provider mounted'));
check('M3/dev候选', 'manifest=仓根 plugins/dsh-engine/plugins.json（dev 态候选命中）',
  !!report && normalize(report.manifest).toLowerCase() === normalize(POOL_MANIFEST).toLowerCase(), report?.manifest);

const catalog = await req(rt, '/v1/runtime/mcp/catalog');
const dshTools = Array.isArray(catalog.json?.tools) ? catalog.json.tools.filter((t) => t?.serverId === 'juscite-dsh') : [];
check('M4/catalog基线', 'catalog juscite-dsh 记录=65（#121 批3 knowledge 六工具入册 41→47；#116 docs 三件 47→50【本批既存漂移归位：#116 未随批重锚本探针】；#113 calc 三件 50→53；#114 butler 二件 53→55；#115 viz 三件 55→58；技能域搬迁 skills 四件 58→65【本批既存漂移归位：技能域搬迁未随批重锚本探针，日程待办域搬迁随票归位具名，2026-11-25】；提供方零模型工具不漂移）',
  catalog.status === 200 && dshTools.length === 65, `dshTools=${dshTools.length}`);
check('M5/无data-provider工具', '工具名单内零旧 juscite-data-provider 出线（data-provider 已并入 workspace）',
  dshTools.every((t) => String(t?.module ?? '') !== 'juscite.bridge.juscite-data-provider'));

console.log('== Phase E: env loopback channel ==');
const API = '/v1/dsh/plugin-api';
const state = await req(rt, `${API}/api/juscite-data-provider/state`);
check('E1/state-configured', 'GET /state → {ok, runtime:configured}（serve-entry JUSCITE_RUNTIME_URL 注入面的生产消费证据）',
  state.status === 200 && state.json?.ok === true && state.json?.runtime === 'configured',
  `status=${state.status} runtime=${state.json?.runtime}`);
check('E2/providers面', '/state 具名上游源（cases=/v1/dsh/plugin-api/api/juscite-cases【#124 批1b 起】、schedule=/v1/dsh/plugin-api/api/juscite-schedule-links【日程待办域搬迁 2026-11-25 起，原 runtime 读路由退役】；manifest=/v1/dsh/plugin-api/api/juscite-cases/manifest?caseId=、law=/v1/juscite.law.library/effectivity）',
  state.json?.providers?.cases === '/v1/dsh/plugin-api/api/juscite-cases' && state.json?.providers?.schedule === '/v1/dsh/plugin-api/api/juscite-schedule-links'
  && String(state.json?.providers?.manifest ?? '').startsWith('/v1/dsh/plugin-api/api/juscite-cases') && state.json?.providers?.law === '/v1/juscite.law.library/effectivity',
  JSON.stringify(state.json?.providers));
{
  const src = existsSync(PROVIDER_INDEX) ? readFileSync(PROVIDER_INDEX, 'utf8') : '';
  check('E3/未配置503分支', '插件源具名未配置 503 分支在位（JUSCITE_RUNTIME_URL 缺省不冒充空数据）',
    src.includes('JUSCITE_RUNTIME_URL 未设置') && src.includes('503'));
}
{
  const manifestBad = await req(rt, `${API}/api/juscite-data-provider/manifest`);
  const lawBad = await req(rt, `${API}/api/juscite-data-provider/law`);
  const dashboard = await req(rt, `${API}/api/juscite-data-provider/dashboard`);
  const patents = await req(rt, `${API}/api/juscite-data-provider/patents?q=synthetic`);
  const authFetch = await req(rt, `${API}/api/juscite-data/authority/fetch`, { method: 'POST', body: {} });
  check('E4/扩展读面在位', 'manifest/law/dashboard/patents 全部由 workspace 承接在位（无 404）',
    manifestBad.status === 400 && lawBad.status === 400 && dashboard.status === 200 && dashboard.json?.ok === true && patents.status !== 404,
    `manifest=${manifestBad.status} law=${lawBad.status} dash=${dashboard.status} patents=${patents.status}`);
  check('E5/权威源路由保留', 'POST /api/juscite-data/authority/fetch 异名前缀路由在位（空请求返回 400 authority_budget_invalid）',
    authFetch.status === 400 && authFetch.json?.error === 'authority_budget_invalid',
    `status=${authFetch.status} err=${authFetch.json?.error}`);
}

console.log('== Phase D: case read face (loopback same-source) ==');
const seeded = await req(rt, '/v1/dsh/plugin-api/api/juscite-cases/cases', {
  method: 'POST',
  body: { title: '合成案件-122步6-回环取证', caseNo: '（2026）合成民初1号', party: '张合成', owner: '李探针', stage: '审理中' },
});
check('D0/种子落库', '合成案件经 cases 插件承接面 POST 落库（200；#124 批1b 起 runtime 行已退役）',
  seeded.status === 200 && typeof seeded.json?.id === 'string', `status=${seeded.status} id=${seeded.json?.id ?? seeded.text.slice(0, 120)}`);
const seededId = seeded.json?.id;

const viaProvider = await req(rt, `${API}/api/juscite-data-provider/cases?limit=50`);
const directRuntime = await req(rt, '/v1/dsh/plugin-api/api/juscite-cases/cases?limit=50');
check('D1/消费方命中', '消费方经标准分派行 GET /cases → 200（source 具名回环上游）',
  viaProvider.status === 200 && viaProvider.json?.ok === true && viaProvider.json?.source === '/v1/dsh/plugin-api/api/juscite-cases/cases',
  `status=${viaProvider.status} source=${viaProvider.json?.source}`);
check('D2/同源比对', '提供方读面数据与承接面直读一致（cases id 集合逐位同源）',
  viaProvider.status === 200 && directRuntime.status === 200
  && JSON.stringify(viaProvider.json?.cases) === JSON.stringify(directRuntime.json?.cases),
  `provider=${viaProvider.json?.cases?.length} runtime=${directRuntime.json?.cases?.length}`);
check('D3/种子在读面', '合成案件出现在提供方读面（id+title 命中）',
  Array.isArray(viaProvider.json?.cases) && viaProvider.json.cases.some((c) => c?.id === seededId && c?.title === '合成案件-122步6-回环取证'));

const single = await req(rt, `${API}/api/juscite-data-provider/cases?id=${encodeURIComponent(String(seededId))}`);
check('D4/单案id', 'GET /cases?id= → 单案同源（id/题目逐字段一致）',
  single.status === 200 && single.json?.case?.id === seededId && single.json?.case?.title === '合成案件-122步6-回环取证',
  `status=${single.status}`);
const search = await req(rt, `${API}/api/juscite-data-provider/cases?q=${encodeURIComponent('回环取证')}`);
check('D5/搜索q', 'GET /cases?q= → 搜索命中合成案（count>=1 且 id 命中）',
  search.status === 200 && search.json?.ok === true && Array.isArray(search.json?.cases)
  && search.json.cases.some((c) => c?.id === seededId),
  `count=${search.json?.count}`);
const missing = await req(rt, `${API}/api/juscite-data-provider/cases?id=case-nonexistent-9999`);
check('D6/404透传', '未知 id → runtime 404 具名透传（{ok:false}，不冒充空数据）',
  missing.status === 404 && missing.json?.ok === false, `status=${missing.status} err=${String(missing.json?.error).slice(0, 80)}`);

console.log('== Phase S: schedule read face ==');
// 日程待办域搬迁（2026-11-25）：种子与直读比对改经 schedule-links 插件承接面
// （board /events 双面，经 plugin-api 分派行）——原 runtime 读路由随搬迁退役；
// 提供方上游同面改锚，响应形状零变。
const SCHED_BOARD = '/v1/dsh/plugin-api/api/juscite-schedule-links/events';
const evA = await req(rt, SCHED_BOARD, {
  method: 'POST', body: { title: '合成日程-庭审（明日）', start: isoDaysFromNow(1) },
});
const evB = await req(rt, SCHED_BOARD, {
  method: 'POST', body: { title: '合成日程-举证期限（后天）', start: isoDaysFromNow(2) },
});
check('S0/种子落库', '合成事件两件经 schedule-links 承接面落库（200×2）',
  evA.status === 200 && evB.status === 200, `A=${evA.status} B=${evB.status}`);

const schedProvider = await req(rt, `${API}/api/juscite-data-provider/schedule?limit=100`);
const schedDirect = await req(rt, SCHED_BOARD + '?limit=100');
check('S1/同源比对', '提供方日程读面与承接面直读一致（events id 集合逐位同源）',
  schedProvider.status === 200 && schedDirect.status === 200
  && JSON.stringify(schedProvider.json?.events) === JSON.stringify(schedDirect.json?.events),
  `provider=${schedProvider.json?.count} board=${schedDirect.json?.count}`);
const dayA = String(evA.json?.start ?? '').slice(0, 10);
const schedFiltered = await req(rt, `${API}/api/juscite-data-provider/schedule?date=${encodeURIComponent(dayA)}`);
check('S2/date过滤', '?date=YYYY-MM-DD 只留当日事件（count=1 且 id=明日事件）',
  schedFiltered.status === 200 && schedFiltered.json?.count === 1 && schedFiltered.json?.events?.[0]?.id === evA.json?.id,
  `date=${dayA} count=${schedFiltered.json?.count}`);
check('S3/无caseId维度注记', '插件源具名「无 caseId 维度」诚实边界（不冒充案件关联过滤）',
  (existsSync(PROVIDER_INDEX) ? readFileSync(PROVIDER_INDEX, 'utf8') : '').includes('无 caseId 维度'));

console.log('== Phase NB: no-backdoor assertions ==');
{
  const httpServer = existsSync(HTTP_SERVER_TS) ? readFileSync(HTTP_SERVER_TS, 'utf8') : '';
  const runtimeKnowsPlugin = httpServer.includes('juscite-data-provider');
  check('NB1/runtime零识插件', 'runtime http-server.ts 零 juscite-data-provider 引用（runtime 不识该插件=无专用数据出口路由）', !runtimeKnowsPlugin);
  const dispatchRows = httpServer.split('\n').filter((l) => l.includes("router.add('*', '/v1/dsh/plugin-api/*'"));
  check('NB2/分派行唯一', '#122 在 I-1 的追加仅 `* /v1/dsh/plugin-api/*` 一条分派行（步3 接线；本步零新增路由行）',
    dispatchRows.length === 1, `rows=${dispatchRows.length}`);
  // 全 runtime/src 面 grep（Node 目录遍历）：提供方路由前缀零命中=无数据直通行。
  const { readdirSync } = await import('node:fs');
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, name.name);
      if (name.isDirectory()) walk(p);
      else if (/\.(ts|js|mjs)$/.test(name.name)) {
        try {
          if (readFileSync(p, 'utf8').includes('/api/juscite-data-provider')) hits.push(p);
        } catch { /* binary/locked; disposable */ }
      }
    }
  };
  walk(RUNTIME_SRC);
  check('NB3/全src零直通', 'runtime/src 全树零 /api/juscite-data-provider 命中（插件读面只在插件池内注册）', hits.length === 0, hits.join(','));
}

await sleepMs(1200);
check('Z1/进程存活', '全程读面往返后进程存活', !rt.dead);

for (const r of spawned) {
  try { r.child.kill('SIGKILL'); } catch { /* already gone */ }
  try { if (r.dataDir?.includes(tmpdir())) rmSync(r.dataDir, { recursive: true, force: true }); } catch { /* wal lock; disposable */ }
  try { if (r.dshHome?.includes(tmpdir())) rmSync(r.dshHome, { recursive: true, force: true }); } catch { /* disposable */ }
}
process.exit(finish('probe-122-data-provider'));
