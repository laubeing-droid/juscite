#!/usr/bin/env node
/**
 * probe-114-butler-patrol — #114 butler 管家插件建包探针（吸收 #99 DoD）。
 *
 * 票面 DoD：
 *   1. 合成案件巡检三通知全到+零写面断言（探针）——本探针 P/Z 两相。
 *   2. 定时可配置+手动「立即巡检」——S 相（settings 面+清单行 config 种子+
 *      调度观测面+插件内 scheduler 静态断言）+ P 相（POST /patrol 手动核）。
 *   3. #112 打卡——施工票台账（PROVENANCE/登记单/commit），非探针项。
 *
 * 调度确定性口径：探针自有清单（JUSCITE_PLUGINS_MANIFEST 指向，11 行绝对
 * 源路径），butler 行 config={enabled:false} 首启种子=挂载期 catch-up tick
 * 不跑（boot 瞬态不与播种/巡检相竞争；清单行 config 通道本身=S 相验收点）。
 * 调度器自持语义以静态对表（setInterval+unref+每日时点判定+meta 持久化）
 * + /state 观测面验收——探针不等待真实时钟。
 *
 * 断言分相：
 *   M  挂载面：fresh 冷启 11/0/0（#114 池增 butler）；butler 具名 mounted；
 *      butler /state provider=configured + scheduler enabled=false（清单行
 *      config 种子生产消费证据）；catalog 含 butler 二工具。
 *   D  数据面（提供方标准接口）：#114 追加两读面 E2E——manifest?caseId=
 *      （在案 200/无在案 404 透传）、law?wjbs=&as_of=（合成镜像三态：
 *      有效/已修改/未命中 found:false）。消费方 butler 源静态对表（只读 GET
 *      +无 approval 键+自身域存储）；runtime/src 零 butler 引用（无后门）。
 *   S  设置面：GET/POST /settings 闭键校验（合法合并/非法 dailyTime 400/
 *      未知键 400）；/state scheduler 面回读；插件内 scheduler 静态断言。
 *   P  巡检面（手动「立即巡检」+ 三通知全到）：合成案件三件（缺证/已申报/
 *      终局排除）+ 合成日程三件（临期 +2d/过期 -3d/窗口外 +30d）+ 关注清单
 *      三行（已修改 03/有效 01/镜像外）→ POST /patrol → 三规则报告
 *      （deadline 2/evidence 1/law 2）+ 通知五件（deadline/deadline_overdue/
 *      evidence_gap/law_change/law_unknown 全到）；同日幂等：再巡零新增；
 *      窗口外/已申报/终局排除三负向具名不出现在通知面。
 *   T  工具面出口：butler_notifications 经 /v1/runtime/mcp/call 真实执行命中
 *      （auto 直行；U-02 生产消费证据）；butler_patrol_now 在册（on-request，
 *      手动核已经 P 相 E2E，本相不重复 park 审批）。
 *   Z  零写面断言（#99 DoD 2）：巡检前后 M19 审计链条目零新增；cases/日程
 *      行数不变；manifest 在案性不变；butler 唯一写=自身域存储文件。
 *
 * 口径：Phase 实跑=dev dist serve-entry（hermes node26.13.1）；数据卫生=
 * DSH_HOME/JUSCITE_* 临时重定向（b7-02/probe-122 同款，防合成写穿用户机
 * ~/.dsh）；法源=合成 lccc 镜像（b3 makeMirror 同款口径，只服务 effectivity
 * 读面，不冒充真镜像）。运行：
 * C:/Users/being/AppData/Local/hermes/node/node.exe probes/probe-114-butler-patrol.mjs
 * （先 npm run build in runtime/）。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import { makeChecks } from './rig.mjs';

const HERE = normalize(import.meta.dirname);
const REPO = normalize(join(HERE, '..'));
const DEV_ENTRY = join(REPO, 'runtime', 'dist', 'cli', 'serve-entry.js');
const RUNTIME_SRC = join(REPO, 'runtime', 'src');
const BUTLER_INDEX = join(REPO, 'plugins', 'dsh-engine', 'butler', 'index.js');
const POOL = join(REPO, 'plugins', 'dsh-engine');

if (!existsSync(DEV_ENTRY)) {
  console.error(`FAIL: ${DEV_ENTRY} not found; build first (npm run build in runtime/)`);
  process.exit(1);
}

const { check, finish } = makeChecks();
const spawned = [];
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

/** 假内核（probe-122-model-outlet 同款手法；prompt_async 落库即回、SSE 永不
 * 下发回合完成 → turn 保持 running，B2-1/A4 回合归属门的前提面）。 */
function writeFakeKernel(dataDir) {
  const cfgDir = join(dataDir, 'opencode-runtime', 'config');
  mkdirSync(cfgDir, { recursive: true });
  const script = String.raw`
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const port = Number(process.argv[process.argv.indexOf('--port') + 1] ?? 0);
try { fs.writeFileSync(path.join(process.cwd(), 'port.txt'), String(port)); } catch {}
const state = { prompts: [], emitted: 0, toolIds: ['bash', 'edit', 'read', 'juscite-gui_create_goal'] };
const clients = new Set();
const json = (res, body) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
http.createServer((req, res) => {
  if (req.url === '/global/health') return json(res, { healthy: true, version: '114-butler-fake-kernel' });
  if (req.url === '/experimental/tool/ids') return json(res, state.toolIds);
  if (req.url === '/admin/emit' && req.method === 'POST') {
    let body = ''; req.on('data', (c) => body += c);
    req.on('end', () => {
      for (const client of clients) client.write('data: ' + body + '\n\n');
      state.emitted += 1;
      json(res, { ok: true });
    });
    return;
  }
  if (req.url && req.url.includes('/event')) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write(': keepalive\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (req.method === 'POST') {
    let body = ''; req.on('data', (c) => body += c);
    req.on('end', () => {
      if (req.url && req.url.includes('/prompt_async')) {
        let parsed = null; try { parsed = body ? JSON.parse(body) : null; } catch {}
        state.prompts.push({ url: req.url, body: parsed, at: Date.now() });
      }
      json(res, { id: 'ses_fake_1' });
    });
    return;
  }
  res.writeHead(404); res.end('{}');
}).listen(port, '127.0.0.1');
setInterval(() => {}, 30000);
`;
  writeFileSync(join(cfgDir, 'serve'), script, 'utf8');
  return cfgDir;
}

/** spawn serve-entry（port 0 绑定回带 readyLine；env 全量卫生重定向）。
 * 探针自有清单：11 行绝对源路径；butler 行 config={enabled:false} 种子。
 * 假内核委托（T 相跑动回合前提面）。 */
function spawnButler() {
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-114-butler-'));
  writeFakeKernel(dataDir);
  const dshHome = mkdtempSync(join(tmpdir(), 'juscite-114-butler-dsh-'));
  const mirror = mkdtempSync(join(tmpdir(), 'juscite-114-butler-mirror-'));
  writeFileSync(join(mirror, 'legal_documents.csv'), [
    'WJBS,BT,FWZH,ZDJGMC,GBRQ,SXRQ,SHXRQ,SXX,DE_01001,DE_01018',
    // WJBS 主体=31 位数字（前 14 位 + GBRQ 8 位 + 后 9 位）；两行全 checks 过
    '1.2.156.3005.6-1099000000000020200101000000001,合成民法规,合成令第1号,合成制定机关,20200101,20200601,,01,1099000000000020200101000000001,01',
    '1.2.156.3005.6-1099000000000020210202000000001,合成合同条例,合成令第2号,合成制定机关,20210202,20210802,,03,1099000000000020210202000000001,03',
  ].join('\n'), 'utf8');
  const manifestPath = join(tmpdir(), `juscite-114-manifest-${process.pid}.json`);
  const sources = ['workspace', 'skills', 'docs', 'flow', 'legal', 'schedule-links', 'cases', 'data-provider', 'knowledge', 'calc'];
  writeFileSync(manifestPath, JSON.stringify({
    version: 1,
    plugins: [
      ...sources.map((name) => ({ source: join(POOL, name) })),
      // #114：butler 行 config 首启种子 enabled=false——调度 catch-up 与播种/
      // 巡检相解耦（探针确定性）；清单行 config 通道本身=S 相验收点。
      { source: join(POOL, 'butler'), config: { enabled: false } },
    ],
  }, null, 2), 'utf8');
  const env = { ...process.env };
  Object.assign(env, {
    ELECTRON_RUN_AS_NODE: '1',
    JUSCITE_RUNTIME_TOKEN: 'probe-token-114',
    JUSCITE_DELEGATE: 'opencode',
    JUSCITE_API_KEY: 'synthetic-114-butler-key',
    JUSCITE_OPENCODE_BIN: process.execPath,
    JUSCITE_TURN_HARD_CAP_MS: '180000',
    JUSCITE_SKILLS: 'off',
    JUSCITE_LAW_MIRROR_ROOT: mirror,
    JUSCITE_PLUGINS_MANIFEST: manifestPath,
    // 数据卫生（probe-122 八键同款）：上游契约落 $DSH_HOME/data/*。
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
  });
  const child = spawn(process.execPath, [DEV_ENTRY, '--host', '127.0.0.1', '--port', '0', '--data-dir', dataDir], {
    env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir, dshHome, mirror, manifestPath, base: 'http://127.0.0.1:0', token: 'probe-token-114', stdout: '', stderr: '', readyLine: null, dead: false };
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

const BUTLER = '/v1/dsh/plugin-api/api/juscite-butler';
const PROVIDER = '/v1/dsh/plugin-api/api/juscite-data-provider';
const WJBS_VALID = '1.2.156.3005.6-1099000000000020200101000000001';
const WJBS_MODIFIED = '1.2.156.3005.6-1099000000000020210202000000001';
const WJBS_MISSING = '1.2.156.3005.6-9999999999999919990101000000001';

// ---------------------------------------------------------------------------
console.log('== Phase M: mount face ==');
const rt = spawnButler();
{
  const t0 = Date.now();
  while (!rt.readyLine && !rt.dead && Date.now() - t0 < 30_000) await sleepMs(150);
}
check('M0/ready', 'runtime readyLine 在位（--port 0 绑定回带）', !!rt.readyLine, rt.readyLine ?? rt.stderr.slice(-300));
const report = await waitMountReport(rt);
check('M1/装配报告', 'fresh 冷启装配报告 started=11 failed=0 skipped=0（#114 池增 butler 包，基线 10→11）',
  !!report && report.started === 11 && report.failed === 0 && report.skipped === 0,
  report ? `${report.started}/${report.failed}/${report.skipped}` : rt.stderr.slice(-300));
check('M2/具名挂载', 'butler 包具名 mounted（juscite.bridge.juscite-butler stderr 行）',
  rt.stderr.includes('[dsh-host] juscite.bridge.juscite-butler mounted'));
check('M3/探针清单', 'manifest=探针自有清单（11 行绝对源路径；butler 行 config 种子；probe-122 E 段同款 env 通道）',
  !!report && normalize(report.manifest).toLowerCase() === normalize(rt.manifestPath).toLowerCase(), report?.manifest);

const butlerState = await req(rt, `${BUTLER}/state`);
check('M4/butler-state', 'GET /api/juscite-butler/state → 200 {ok,scheduler,provider:configured}；scheduler.enabled=false（清单行 config 种子的生产消费证据）；provider=configured（#122 步3 分派行消费面；提供方地址 env 注入面生产证据）',
  butlerState.status === 200 && butlerState.json?.ok === true && butlerState.json?.provider?.base === 'configured'
  && butlerState.json?.scheduler?.dailyTime === '09:00' && butlerState.json?.scheduler?.enabled === false,
  `status=${butlerState.status} provider=${butlerState.json?.provider?.base} sched=${JSON.stringify(butlerState.json?.scheduler)}`);

const catalog = await req(rt, '/v1/runtime/mcp/catalog');
const butlerTools = Array.isArray(catalog.json?.tools) ? catalog.json.tools.filter((t) => t?.serverId === 'juscite-dsh' && ['butler_patrol_now', 'butler_notifications'].includes(t?.normalizedName)) : [];
check('M5/catalog-butler', 'catalog 含 butler 二工具（butler_patrol_now/butler_notifications，serverId=juscite-dsh；全池 55=53+#114 2）',
  catalog.status === 200 && butlerTools.length === 2 && butlerTools.every((t) => ['butler_patrol_now', 'butler_notifications'].includes(t?.normalizedName)),
  JSON.stringify(butlerTools.map((t) => [t.normalizedName, t.policy])));

console.log('== Phase D: provider faces added for #114 ==');
{
  const caseA = await req(rt, '/v1/dsh/plugin-api/api/juscite-cases/cases', {
    method: 'POST', body: { title: '合成案件-但勒A-缺证在办', caseNo: '（2026）合成民初A号', party: '张合成', owner: '李探针', stage: '审理中' },
  });
  const caseB = await req(rt, '/v1/dsh/plugin-api/api/juscite-cases/cases', {
    method: 'POST', body: { title: '合成案件-但勒B-已申报', caseNo: '（2026）合成民初B号', party: '王合成', owner: '李探针', stage: '审理中' },
  });
  const caseC = await req(rt, '/v1/dsh/plugin-api/api/juscite-cases/cases', {
    method: 'POST', body: { title: '合成案件-但勒C-终局排除', caseNo: '（2026）合成民初C号', party: '赵合成', owner: '李探针', stage: '已结案' },
  });
  check('D0/种子三案', '合成案件三件经 runtime 既有写路由落库（200×3：A 缺证在办/B 已申报/C 终局排除）',
    caseA.status === 200 && caseB.status === 200 && caseC.status === 200,
    `A=${caseA.status} B=${caseB.status} C=${caseC.status}`);
  rt.caseA = caseA.json?.id; rt.caseB = caseB.json?.id; rt.caseC = caseC.json?.id;

  const manifestSet = await req(rt, `/v1/dsh/plugin-api/api/juscite-cases/manifest?caseId=${rt.caseB}`, {
    method: 'POST',
    body: { sources: [{ name: '起诉状.pdf', sha256: 'a'.repeat(64), pages: 3, mediaType: 'application/pdf' }] },
  });
  check('D0b/manifest种子', 'B 案准入 manifest 经既有写路由在案（200；审计链种子写=巡检前落账）',
    manifestSet.status === 200 && typeof manifestSet.json?.manifest?.manifestId === 'string', `status=${manifestSet.status}`);

  // 日程待办域搬迁（2026-11-25）：日程种子改经 schedule-links 插件承接面（board
  // /events 双面，经 plugin-api 分派行）——原 runtime /v1/juscite.schedule.board/
  // events 行随搬迁退役；巡检规则一读面=提供方 /schedule（上游同面改锚，形状零变）。
  const evDue = await req(rt, '/v1/dsh/plugin-api/api/juscite-schedule-links/events', { method: 'POST', body: { title: '合成日程-庭审（临期）', start: isoDaysFromNow(2) } });
  const evOverdue = await req(rt, '/v1/dsh/plugin-api/api/juscite-schedule-links/events', { method: 'POST', body: { title: '合成日程-举证（已过期）', start: isoDaysFromNow(-3) } });
  const evFar = await req(rt, '/v1/dsh/plugin-api/api/juscite-schedule-links/events', { method: 'POST', body: { title: '合成日程-远期窗口外', start: isoDaysFromNow(30) } });
  check('D0c/日程三件', '合成日程三件落库（200×3：+2d 临期/-3d 过期/+30d 窗口外；种子=schedule-links 承接面）',
    evDue.status === 200 && evOverdue.status === 200 && evFar.status === 200,
    `due=${evDue.status} over=${evOverdue.status} far=${evFar.status}`);

  const mfB = await req(rt, `${PROVIDER}/manifest?caseId=${encodeURIComponent(String(rt.caseB))}`);
  const mfA = await req(rt, `${PROVIDER}/manifest?caseId=${encodeURIComponent(String(rt.caseA))}`);
  check('D1/manifest读面', '#114 追加读面 manifest?caseId= → 在案 200 {ok,source,manifest}；无在案 → 上游 404 原样透传（不冒充空 manifest）',
    mfB.status === 200 && mfB.json?.ok === true && mfB.json?.source === '/v1/dsh/plugin-api/api/juscite-cases/manifest?caseId='
      && mfA.status === 404 && mfA.json?.ok === false,
    `B=${mfB.status} A=${mfA.status} err=${String(mfA.json?.error ?? '').slice(0, 60)}`);
  const mfNone = await req(rt, `${PROVIDER}/manifest`);
  check('D1b/manifest缺参', 'manifest 缺 caseId → 400 具名（本面校验）',
    mfNone.status === 400 && mfNone.json?.ok === false, `status=${mfNone.status}`);

  const lawMod = await req(rt, `${PROVIDER}/law?wjbs=${encodeURIComponent(WJBS_MODIFIED)}&as_of=20261124`);
  const lawValid = await req(rt, `${PROVIDER}/law?wjbs=${encodeURIComponent(WJBS_VALID)}&as_of=20261124`);
  const lawMiss = await req(rt, `${PROVIDER}/law?wjbs=${encodeURIComponent(WJBS_MISSING)}&as_of=20261124`);
  check('D2/law读面三态', '#114 追加读面 law?wjbs=&as_of= → 已修改 status_label=已修改；有效=有效；镜像未命中 found:false（fail-closed 具名缺口透传）',
    lawMod.status === 200 && lawMod.json?.effectivity?.status_label === '已修改'
    && lawValid.status === 200 && lawValid.json?.effectivity?.status_label === '有效'
    && lawMiss.status === 200 && lawMiss.json?.effectivity?.found === false,
    `mod=${lawMod.json?.effectivity?.status_label} valid=${lawValid.json?.effectivity?.status_label} miss=${lawMiss.json?.effectivity?.found}`);
  const lawNoParam = await req(rt, `${PROVIDER}/law?wjbs=${encodeURIComponent(WJBS_VALID)}`);
  check('D2b/law缺参', 'law 缺 as_of → 400 具名（本面校验）',
    lawNoParam.status === 400 && lawNoParam.json?.ok === false, `status=${lawNoParam.status}`);

  // 消费方静态对表（只读纪律；probe-122 E3/NB3 同款手法）
  const src = existsSync(BUTLER_INDEX) ? readFileSync(BUTLER_INDEX, 'utf8') : '';
  check('D3/butler只读静态', 'butler 源静态对表：inject 无 approval（只读零动作）；provider 通道恒 method GET；唯一写=自身域存储（storageDomain butler_state）；未配置 503 分支具名',
    !src.includes("'approval'") && src.includes("method: 'GET'") && !src.includes("method: 'POST'")
    && src.includes("name: 'butler_state'") && src.includes('JUSCITE_RUNTIME_URL 未设置'),
    `approval=${src.includes("'approval'")} post=${src.includes("method: 'POST'")}`);
  let runtimeKnows = false;
  let runtimeSites = [];
  const walk = (dir) => {
    let items = [];
    try { items = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of items) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|js|mjs)$/.test(e.name)) {
        try { if (readFileSync(p, 'utf8').includes('juscite-butler')) runtimeSites.push(p); } catch { /* disposable */ }
      }
    }
  };
  walk(RUNTIME_SRC);
  // 日程待办域搬迁（2026-11-25）改锚记账：M10 待办过渡件迁入 butler 包后，
  // runtime firstparty list_tasks 工具执行面合法重锚 butler 承接面（经既有
  // /v1/dsh/plugin-api/* 标准分派行=与 list_cases→cases 承接面同形态的标准
  // 消费面，非专用数据出口/后门）——唯一合法引用文件=tools/firstparty-tools.ts；
  // 其余全树零引用（路由注册零行/直连零处=无专用出口语义保持，唯文件级白名单）。
  const legit = runtimeSites.filter((p) => p.replaceAll('\\', '/').includes('/runtime/src/tools/firstparty-tools.ts'));
  const extra = runtimeSites.filter((p) => !legit.includes(p));
  check('D4/runtime零识butler', 'runtime/src 零 butler 专用数据出口：唯一合法引用面=firstparty-tools 标准分派行消费[list_tasks 执行路径重锚=日程待办域搬迁，2026-11-25]；其余全树零引用',
    legit.length === 1 && extra.length === 0, `sites=${JSON.stringify(runtimeSites.map((p) => p.split(/[\\\\/]src[\\\\/]/).pop()))}`);
}

console.log('== Phase S: settings & scheduler face ==');
{
  const s0 = await req(rt, `${BUTLER}/settings`);
  check('S1/设置读', 'GET /settings → 清单行 config 种子已生效（enabled=false）+缺省合并（dailyTime 09:00/window 7/lawWatch []）',
    s0.status === 200 && s0.json?.settings?.dailyTime === '09:00' && s0.json?.settings?.enabled === false
    && s0.json?.settings?.deadlineWindowDays === 7 && Array.isArray(s0.json?.settings?.lawWatch) && s0.json.settings.lawWatch.length === 0,
    JSON.stringify(s0.json?.settings ?? {}).slice(0, 160));

  const watchSet = await req(rt, `${BUTLER}/settings`, {
    method: 'POST',
    body: {
      deadlineWindowDays: 7,
      evidenceStageExclude: ['已结案'],
      lawWatch: [
        { wjbs: WJBS_MODIFIED, label: '合成合同条例', caseRef: String(rt.caseA) },
        { wjbs: WJBS_VALID, label: '合成民法规' },
        { wjbs: WJBS_MISSING, label: '镜像外合成条' },
      ],
    },
  });
  check('S2/设置写', 'POST /settings 合法合并 → 200（关注清单三行+终局阶段排除在位）',
    watchSet.status === 200 && watchSet.json?.settings?.lawWatch?.length === 3
    && watchSet.json?.settings?.evidenceStageExclude?.includes('已结案'),
    `status=${watchSet.status} watch=${watchSet.json?.settings?.lawWatch?.length}`);

  const badTime = await req(rt, `${BUTLER}/settings`, { method: 'POST', body: { dailyTime: '99:99' } });
  const unknownKey = await req(rt, `${BUTLER}/settings`, { method: 'POST', body: { foo: 1 } });
  check('S3/闭键负向', 'settings 负向具名 400×2（dailyTime 99:99 非法；未知键 foo 字段不闭）',
    badTime.status === 400 && unknownKey.status === 400,
    `time=${badTime.status} key=${unknownKey.status} err=${String(badTime.json?.error ?? '').slice(0, 40)}`);

  const sched = await req(rt, `${BUTLER}/state`);
  check('S4/调度观测面', '/state scheduler 面回读（dailyTime/enabled/window/lastRunDate 形状）+ 插件内 scheduler 静态对表（setInterval+unref 自持+meta 持久化；不新造宿主注册面=宿主源零 butler 引用，D4 已证）',
    sched.status === 200 && sched.json?.scheduler?.deadlineWindowDays === 7
    && ['string', 'object'].includes(typeof sched.json?.scheduler?.lastRunDate)
    && (existsSync(BUTLER_INDEX) ? readFileSync(BUTLER_INDEX, 'utf8') : '').includes('setInterval')
    && (existsSync(BUTLER_INDEX) ? readFileSync(BUTLER_INDEX, 'utf8') : '').includes("table('meta')"),
    `sched=${JSON.stringify(sched.json?.scheduler ?? {})}`);
}

console.log('== Phase P: manual patrol + three notifications ==');
{
  const auditBefore = await req(rt, '/v1/juscite.audit.ledger/entries?limit=10000');

  const p1 = await req(rt, `${BUTLER}/patrol`, { method: 'POST' });
  const r1 = p1.json ?? {};
  check('P1/巡检报告', 'POST /patrol（手动立即巡检）→ 200 {ok,report,notifications}；三规则报告 deadline fired=2（临期+过期）/evidence fired=1（A 缺证）/law watched=3 fired=2（已修改+镜像外）',
    p1.status === 200 && r1.ok === true && r1.report?.rules?.deadline?.fired === 2
    && r1.report?.rules?.evidence?.fired === 1 && r1.report?.rules?.law?.watched === 3 && r1.report?.rules?.law?.fired === 2,
    `status=${p1.status} rules=${JSON.stringify(r1.report?.rules ?? {})}`);
  check('P2/三通知全到', '三通知全到（#99/#114 DoD 1）：本次新落 5 件，kind 闭集 {deadline,deadline_overdue,evidence_gap,law_change,law_unknown} 全在位',
    (r1.notifications ?? []).length === 5
    && ['deadline', 'deadline_overdue', 'evidence_gap', 'law_change', 'law_unknown'].every((k) => (r1.notifications ?? []).some((n) => n.kind === k)),
    `emitted=${(r1.notifications ?? []).length} kinds=${[...(r1.notifications ?? [])].map((n) => n.kind).sort().join(',')}`);
  const gapRow = (r1.notifications ?? []).find((n) => n.kind === 'evidence_gap');
  const lawRow = (r1.notifications ?? []).find((n) => n.kind === 'law_change');
  check('P3/载荷形状', '通知载荷对齐 U04 消费面：title/body 非空串+channels {inApp,desktop}=true+ref 具名（evidence_gap ref.caseId=A；law_change ref statusLabel=已修改+涉案 caseRef=A）',
    typeof gapRow?.title === 'string' && gapRow.title.length > 0 && typeof gapRow?.body === 'string'
    && gapRow?.channels?.inApp === true && gapRow?.channels?.desktop === true
    && gapRow?.ref?.caseId === String(rt.caseA)
    && lawRow?.ref?.statusLabel === '已修改' && lawRow?.ref?.caseRef === String(rt.caseA),
    `gap=${JSON.stringify(gapRow ?? {}).slice(0, 140)} law=${JSON.stringify(lawRow ?? {}).slice(0, 140)}`);

  const outbox = await req(rt, `${BUTLER}/notifications?limit=500`);
  const kinds = (outbox.json?.notifications ?? []).map((n) => n.kind);
  check('P4/outbox读面', 'GET /notifications（应用内通知读面）→ total>=5 且五 kind 全在 outbox',
    outbox.status === 200 && (outbox.json?.total ?? 0) >= 5
    && ['deadline', 'deadline_overdue', 'evidence_gap', 'law_change', 'law_unknown'].every((k) => kinds.includes(k)),
    `total=${outbox.json?.total} kinds=${[...new Set(kinds)].sort().join(',')}`);

  const p2 = await req(rt, `${BUTLER}/patrol`, { method: 'POST' });
  const outbox2 = await req(rt, `${BUTLER}/notifications?limit=500`);
  check('P5/同日幂等', '同日再巡 → 零新增通知（同日同发现去重；outbox total 不变）',
    p2.status === 200 && (p2.json?.notifications ?? []).length === 0
    && outbox2.json?.total === outbox.json?.total,
    `second=${(p2.json?.notifications ?? []).length} total=${outbox2.json?.total}`);

  const said = JSON.stringify(outbox2.json?.notifications ?? []);
  check('P6/负向三不至', '负向具名不出现在通知面：窗口外日程（+30d）/已申报案件 B/终局排除案件 C（evidenceStageExclude 生效）',
    !said.includes('窗口外') && !said.includes('但勒B') && !said.includes('但勒C'),
    `窗口外=${said.includes('窗口外')} B=${said.includes('但勒B')} C=${said.includes('但勒C')}`);

  rt.auditBefore = auditBefore.json;
}

console.log('== Phase T: model tool outlet ==');
{
  const thread = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'probe-114-toolout' } });
  const turn = await req(rt, `/v1/threads/${thread.json?.id}/turns`, { method: 'POST', body: { prompt: '合成回合 probe-114' } });
  const threadId = thread.json?.id;
  const turnId = turn.json?.turnId ?? null;
  let running = false;
  for (let i = 0; i < 100 && !running; i += 1) {
    const info = await req(rt, `/v1/threads/${threadId}/turns/${turnId}`);
    running = info.json?.status === 'running';
    if (info.json?.status && info.json.status !== 'pending' && info.json.status !== 'running') break;
    await sleepMs(150);
  }
  check('T0/跑动回合', '合成线程+running turn 在位（B2-1/A4 回合归属门前置）', !!threadId && !!turnId && running, `thread=${threadId} turn=${turnId} running=${running}`);

  const call = await req(rt, '/v1/runtime/mcp/call', { method: 'POST', body: { toolId: 'juscite-dsh/butler_notifications', threadId, arguments: { limit: 10 } } });
  check('T1/butler_notifications出线', 'POST mcp/call juscite-dsh/butler_notifications（auto 直行）→ 200 命中插件 execute（result.notifications ≥5；U-02 生产消费证据=toolsOf().run）',
    call.status === 200 && call.json?.serverId === 'juscite-dsh' && call.json?.toolId === 'juscite-dsh/butler_notifications'
    && /juscite\.bridge\.juscite-butler/.test(String(call.json?.module ?? ''))
    && Array.isArray(call.json?.result?.notifications) && call.json.result.notifications.length >= 5,
    `status=${call.status} module=${call.json?.module} n=${call.json?.result?.notifications?.length}`);

  const decl = (catalog.json?.tools ?? []).find((t) => t?.normalizedName === 'butler_patrol_now');
  check('T2/patrol_now在册', 'butler_patrol_now 在册且 policy=on-request（手动核 P 相已经 POST /patrol E2E；本相不重复 park 审批）',
    decl?.policy === 'on-request' && decl?.toolId === 'juscite-dsh/butler_patrol_now',
    JSON.stringify(decl ?? {}).slice(0, 140));
}

console.log('== Phase Z: zero-write assertions ==');
{
  const auditAfter = await req(rt, '/v1/juscite.audit.ledger/entries?limit=10000');
  const before = rt.auditBefore?.entries?.length ?? -1;
  const after = auditAfter.json?.entries?.length ?? -2;
  // 【#124 批1b】种子期审计改落插件域 audit_events 账（原 runtime cases 写路由的
  // M19 联动随搬迁退役）——种子期在账证明移至插件账；M19 链零新增=巡检只读不变。
  const seedAudit = await req(rt, '/v1/dsh/plugin-api/api/juscite-cases/audit-events?kind=case.manifest.set');
  check('Z1/审计链零新增', '#99 DoD 2 零写面：巡检前后 M19 审计链条目零新增（before==after）+种子期审计在插件域账（case.manifest.set≥1）',
    before === after && (seedAudit.json?.count ?? 0) >= 1, `before=${before} after=${after} seedAudit=${seedAudit.json?.count}`);

  const casesNow = await req(rt, '/v1/dsh/plugin-api/api/juscite-cases/cases?limit=1000');
  // 日程待办域搬迁（2026-11-25）：日程计数读面改 schedule-links 承接面（原
  // runtime 读路由随搬迁退役；响应形状零变 {events,count}）。
  const schedNow = await req(rt, '/v1/dsh/plugin-api/api/juscite-schedule-links/events?limit=1000');
  check('Z2/业务行数不变', '巡检全程业务行数不变（cases=3/schedule=3；巡检只读 GET 零写）',
    casesNow.json?.count === 3 && schedNow.json?.count === 3,
    `cases=${casesNow.json?.count} schedule=${schedNow.json?.count}`);

  const mfB = await req(rt, `${PROVIDER}/manifest?caseId=${encodeURIComponent(String(rt.caseB))}`);
  const mfA = await req(rt, `${PROVIDER}/manifest?caseId=${encodeURIComponent(String(rt.caseA))}`);
  check('Z3/manifest在案性不变', '巡检不改业务面：B 案 manifest 仍在案（200）/A 案仍缺（404）',
    mfB.status === 200 && mfA.status === 404, `B=${mfB.status} A=${mfA.status}`);

  const storageFile = join(rt.dataDir, 'dsh-plugins', 'storages', 'butler_state.json');
  check('Z4/唯一写=自身账本', 'butler 唯一写=自身域存储文件在位（<dataDir>/dsh-plugins/storages/butler_state.json；业务库零触碰=Z1/Z2/Z3 三证）',
    existsSync(storageFile), storageFile);
}

await sleepMs(1200);
check('Z9/进程存活', '全程巡检往返后进程存活', !rt.dead);

for (const r of spawned) {
  try { r.child.kill('SIGKILL'); } catch { /* already gone */ }
  try { if (r.dataDir?.includes(tmpdir())) rmSync(r.dataDir, { recursive: true, force: true }); } catch { /* wal lock; disposable */ }
  try { if (r.dshHome?.includes(tmpdir())) rmSync(r.dshHome, { recursive: true, force: true }); } catch { /* disposable */ }
  try { if (r.mirror?.includes(tmpdir())) rmSync(r.mirror, { recursive: true, force: true }); } catch { /* disposable */ }
  try { rmSync(r.manifestPath, { force: true }); } catch { /* disposable */ }
}
process.exit(finish('probe-114-butler-patrol'));
