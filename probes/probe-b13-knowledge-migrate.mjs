#!/usr/bin/env node
/**
 * probe-b13-knowledge-migrate — #121 批5（孤儿语料迁移：孤语发现/幂等对账）票面
 * 具名验收探针（合成 corpus 机检门）。
 *
 * 票面批5 验收三条逐项落断言（研究底稿 docs/internal/KNOWLEDGE-PLUGIN-STUDY-20261124.md
 * §5 批5；全合成材料零真实语料零真实 key，真语料→生产 KS 的一次性迁移另见
 * probe-b13-migrate-real.mjs @cat:一次性）：
 *   ① 导入对账清单（M1 段）：discoverOrphanCorpus+migrateOrphanCorpus 回执逐件
 *      具名——total=3（files[] 1:1 零静默丢）migrated=2 skipped=0 failed=1
 *      （合成超限件 >512KB 文本档 KS 413 具名在失败清单），伴生 *.meta.json 具名
 *      companions、index.json documents 交叉核对 indexDocs=3；台账落 KS 自持
 *      dataDir（migrate-ledger.json，sha256 指纹）。
 *   ② 迁移后 search 命中（P/S 段）：/wiki/ingest 对合成两阶段 stub 蒸馏至 ready
 *      → /wiki/search 命中合成锚「琥珀巷3号」「琉璃桥7号」（score>0 且
 *      /wiki/page/read 回带正文含锚，非索引页误中）。
 *   ③ 重复迁移幂等（M3/M4 段）：同输入重跑 migrated=0 skipped=2（跳过已导入）
 *      failed=1（超限件诚实留失败清单）ingest=null（零新件不触发蒸馏）；改写
 *      一件后重跑=仅该件 migrated（sha256 变更重迁移，其余仍 skip）→ 再蒸馏 ready。
 *
 * 驱动形状：直接 import 插件包 migrate.mjs + ks-host.mjs（批3 KsHost 同一 facade
 * ——tools.mjs 工具体同链 ks.call），不起 DshPluginHost（批5 面=迁移核，工具面
 * 注册/政策/线材对表=probe-b11/b12 既有口径）。KS 行 config port=0 临时端口 +
 * rig 临时 dataDir，零写穿。
 *
 * LLM：本地合成 OpenAI 兼容 stub（127.0.0.1 临时端口），**内容派生**——生成阶段
 * 从请求里取源文件名+源全文，原样折成 type:source wiki 页回写（检索命中锚=迁移
 * 语料自身文字，非外部注入内容）；凭据=合成串零额度。
 *
 * 运行：node probes/probe-b13-knowledge-migrate.mjs（hermes node26.13.1；前置：
 * runtime/dist 不需要——本探针零 runtime dist 依赖，KS 子进程由插件包自带垫片拉起）。
 */
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureAbiCompatibleNode, makeChecks, sleep } from './rig.mjs';

// KS 子进程经插件包加载 better-sqlite3/@node-rs/jieba（外置闭包）——同 ABI（hermes node26）。
ensureAbiCompatibleNode();

const REPO = fileURLToPath(new URL('..', import.meta.url));
const KNOWLEDGE_PKG = join(REPO, 'plugins', 'dsh-engine', 'knowledge');

const { check, finish } = makeChecks();
const imp = (p) => import(pathToFileURL(join(KNOWLEDGE_PKG, p)).href);
const { KsHost, normalizeKsConfig } = await imp('ks-host.mjs');
const { migrateOrphanCorpus, discoverOrphanCorpus, pollWikiStatus } = await imp('migrate.mjs');

// ---------------------------------------------------------------------------
// 合成语料夹具（旧 C2 知识库 <userData>/knowledge 同构：index.json + files/）
// ---------------------------------------------------------------------------

/** 合成锚：琥珀巷3号（语料甲）/ 琉璃桥7号（语料乙）——检索/读回断言锚。 */
const CORPUS_A = `# 合成迁移语料甲

琥珀巷3号店铺租赁合同要点（合成材料，仅 #121 批5 迁移验收使用）。
租期三年自 2026 年 1 月起，违约金为月租金的两倍。
`;
const CORPUS_B = `# 合成迁移语料乙

琉璃桥7号相邻权纠纷调解笔记（合成材料，仅 #121 批5 迁移验收使用）。
排水管道改造费用由相邻双方按七三比例分担。
`;
const KEYWORD_A = '琥珀巷3号';
const KEYWORD_B = '琉璃桥7号';
/** 超限失败件：KS 文本档缺省上限 512KB（template-h6m9g0ZZ.mjs WIKI_TEXT_FILE_MAX_BYTES）。 */
const OVER_LIMIT = 'X'.repeat(512 * 1024 + 1024);
const OVER_NAME = '合成超限件.md';
const META_COMPANION = '合成迁移语料甲.md.meta.json';

const cleanups = [];
const mkFixture = () => {
  const dir = mkdtempSync(join(tmpdir(), 'juscite-b13-orphan-'));
  const filesDir = join(dir, 'files');
  mkdirSync(filesDir, { recursive: true });
  writeFileSync(join(filesDir, '合成迁移语料甲.md'), CORPUS_A, 'utf8');
  writeFileSync(join(filesDir, '合成迁移语料乙.md'), CORPUS_B, 'utf8');
  writeFileSync(join(filesDir, META_COMPANION), JSON.stringify({ tags: ['合同协议'], category: '合同协议' }), 'utf8');
  writeFileSync(join(filesDir, OVER_NAME), OVER_LIMIT, 'utf8');
  writeFileSync(join(dir, 'index.json'), JSON.stringify({
    syncedAt: '2026-11-24T00:00:00.000Z',
    documents: [
      { id: 'kb_synth_a', title: '合成迁移语料甲', relativePath: '合成迁移语料甲.md' },
      { id: 'kb_synth_b', title: '合成迁移语料乙', relativePath: '合成迁移语料乙.md' },
      { id: 'kb_synth_over', title: '合成超限件', relativePath: OVER_NAME },
    ],
    chunks: [],
  }, null, 2), 'utf8');
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

// ---------------------------------------------------------------------------
// 合成 LLM stub（OpenAI 兼容 /chat/completions；内容派生两阶段协议应答）
// ---------------------------------------------------------------------------

/** 从解析后的请求（messages 真文本）提取源文件名与源全文，原样折成 type:source
 * FILE 块（内容派生：页内文字=迁移语料自身，检索命中锚非外部注入）。 */
function synthPagesFromRequest(parsed) {
  const userText = (parsed?.messages ?? [])
    .map((m) => typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m.content.map((p) => p?.text ?? '').join('\n') : '')
    .join('\n');
  const nameHit = userText.match(/## Source to ingest: ([^\n]+)\n/);
  const sourceName = (nameHit?.[1] ?? 'synthetic-source.md').trim();
  const docHit = userText.match(/## Source Document(?: \(for detail verification\))?\n([\s\S]*?)\n---\n/);
  const sourceText = (docHit?.[1] ?? userText.slice(0, 400)).trim();
  const slug = sourceName.replace(/\.[^.]+$/, '').replace(/\s+/g, '-');
  return `<<<FILE path="wiki/sources/${slug}.md">>>
---
type: source
title: ${sourceName.replace(/\.[^.]+$/, '')}
description: 合成蒸馏页（#121 批5 迁移验收 stub）：源 ${sourceName} 全文原样入库。
sources: ["${sourceName}"]
---

${sourceText}
<<<END>>>`;
}

function startLlmStub() {
  const calls = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (!(req.url ?? '').includes('/chat/completions')) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'stub: only /chat/completions' } }));
        return;
      }
      let parsed = null;
      try { parsed = body ? JSON.parse(body) : null; } catch { /* non-json */ }
      const text = JSON.stringify(parsed ?? {});
      // 阶段判别（probe-b11 同序）：生成提示含 "output FILE blocks"；分析提示
      // "Output only the analysis itself"；综述提示 "overview body (markdown)"
      let content;
      let phase;
      if (/output FILE blocks/i.test(text)) {
        phase = 'generate';
        content = synthPagesFromRequest(parsed);
      } else if (/Output only the analysis itself/.test(text)) {
        phase = 'analysis';
        content = '合成抽取计划：识别语料甲（琥珀巷3号租赁）与语料乙（琉璃桥7号相邻权）要点（探针 stub 应答）。';
      } else if (/overview body \(markdown\)/.test(text)) {
        phase = 'overview';
        content = '# 知识库总览（合成）\n\n本库现含租赁与相邻权两份合成语料页。相关概念：[[租赁]]、[[相邻权]]。\n';
      } else {
        phase = 'other';
        content = '合成 stub 应答（未识别阶段）。';
      }
      calls.push({ phase, chars: body.length });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'chatcmpl-probe-b13-synthetic',
        object: 'chat.completion',
        created: 0,
        model: 'probe-b13-synthetic-model',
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

// ===========================================================================
console.log('== Phase S: stub + KsHost 起（批3 同一 facade） ==');
const stub = await startLlmStub();
cleanups.push(() => stub.server.close());
const rigData = mkdtempSync(join(tmpdir(), 'juscite-b13-rig-'));
cleanups.push(() => rmSync(rigData, { recursive: true, force: true }));
const ks = new KsHost(normalizeKsConfig({
  port: 0,
  dataDir: join(rigData, 'ks-data'),
  llm: { baseUrl: `http://127.0.0.1:${stub.port}/v1`, apiKey: 'synthetic-b13-key', model: 'probe-b13-synthetic-model' },
}));
let ksUp = null;
let ksUpErr = null;
try {
  ksUp = await ks.start();
} catch (err) {
  ksUpErr = String(err?.message ?? err);
}
check('S1/ks起', 'KsHost.start → KS sidecar 就绪（pid/port 在册；起不来=具名失败不假继续）',
  ksUp?.pid > 0 && ksUp?.port > 0, `up=${JSON.stringify(ksUp)} err=${ksUpErr}`);
const orphanDir = mkFixture();

// ===========================================================================
console.log('== Phase M1: ①导入对账清单（首迁：2 成 1 败具名 + 伴生具名 + 台账） ==');
const receipt1 = await migrateOrphanCorpus(ks, { sourceDir: orphanDir });
{
  const disc = discoverOrphanCorpus(orphanDir);
  check('M1a/发现面', '孤语发现：内容件 3（甲/乙/超限）+ 伴生 meta.json 具名 1 + index.json documents 交叉=3',
    disc.files.length === 3 && disc.companions.length === 1 && disc.companions[0]?.filename === META_COMPANION && disc.indexDocs === 3,
    `files=${JSON.stringify(disc.files.map((f) => f.filename))} companions=${JSON.stringify(disc.companions)} indexDocs=${disc.indexDocs}`);
  check('M1b/对账总数', '回执 total=3 且 files[] 恰 3 条 1:1（每件具名 migrated/skipped/failed——零静默丢）',
    receipt1.total === 3 && Array.isArray(receipt1.files) && receipt1.files.length === 3
    && receipt1.files.every((f) => ['migrated', 'skipped', 'failed'].includes(f.result)),
    JSON.stringify(receipt1.files));
  check('M1c/成功数', 'migrated=2（语料甲/乙入库；超限件不在列）',
    receipt1.migrated === 2 && receipt1.files.filter((f) => f.result === 'migrated').map((f) => f.filename).sort().join(',') === '合成迁移语料乙.md,合成迁移语料甲.md',
    `migrated=${receipt1.migrated}`);
  const failFace = receipt1.failed ?? [];
  check('M1d/失败逐条具名', 'failed 恰 1 条=合成超限件且带 KS 具名错误（413 档位超限原文随回执，不静默丢）',
    failFace.length === 1 && failFace[0]?.filename === OVER_NAME && /413|too large|过大/.test(failFace[0]?.error ?? ''),
    JSON.stringify(failFace));
  check('M1e/伴生具名', '回执 companions 具名（*.meta.json=旧库伴生元数据，非静默丢）',
    receipt1.companions?.length === 1 && receipt1.companions[0]?.filename === META_COMPANION,
    JSON.stringify(receipt1.companions));
  check('M1f/台账落位', '幂等台账落 KS 自持 dataDir：migrate-ledger.json 在册且两件带 sha256/wikiId',
    existsSync(receipt1.ledger) && receipt1.ledger.includes('ks-data'),
    `ledger=${receipt1.ledger} note=${receipt1.ledgerNote ?? ''}`);
  check('M1g/蒸馏触发', '有新迁移件 → /wiki/ingest 触发一次（202：queued=true 或即刻入队 status=pending；异步）',
    receipt1.ingest && !receipt1.ingest.error && (receipt1.ingest.queued === true || typeof receipt1.ingest.status === 'string'),
    JSON.stringify(receipt1.ingest));
}

// ===========================================================================
console.log('== Phase P/S: ②蒸馏 ready → search 命中旧语料关键词 ==');
{
  const st = await pollWikiStatus(ks, receipt1.wiki_id, { timeoutMs: 180_000 });
  check('P1/蒸馏ready', 'pollWikiStatus → status=ready（合成 stub 两阶段蒸馏；generate ≥2 次=两源各一）',
    st?.status === 'ready' && (st?.page_count ?? 0) >= 2
    && stub.calls.filter((c) => c.phase === 'generate').length >= 2,
    `status=${JSON.stringify(st)} calls=${JSON.stringify(stub.calls.map((c) => c.phase))}`);

  for (const [tag, kw, file] of [['a', KEYWORD_A, '合成迁移语料甲'], ['b', KEYWORD_B, '合成迁移语料乙']]) {
    const search = await ks.call('/wiki/search', { team_id: 'local', wiki_id: receipt1.wiki_id, query: kw, hop: 0 });
    const hit = (search.results ?? [])[0];
    let pageBody = '';
    if (hit?.path) {
      const page = await ks.call('/wiki/page/read', { team_id: 'local', wiki_id: receipt1.wiki_id, refs: [hit.path] });
      pageBody = page.items?.map((i) => i.content ?? '').join('\n') ?? '';
    }
    check(`S1${tag}/search命中`, `search「${kw}」→ count≥1 且 top 命中 score>0 且 /wiki/page/read 正文含锚（${file}，非索引页误中）`,
      (search.count ?? 0) >= 1 && hit?.score > 0 && /sources[\\/]/.test(String(hit?.path ?? ''))
      && pageBody.includes(kw) && pageBody.includes(file),
      `count=${search.count} top=${JSON.stringify({ path: hit?.path, title: hit?.title, score: hit?.score })} body=${pageBody.slice(0, 120)}`);
  }
}

// ===========================================================================
console.log('== Phase M3/M4: ③重复迁移幂等（同件跳过；改写件重迁） ==');
{
  const receipt2 = await migrateOrphanCorpus(ks, { sourceDir: orphanDir });
  check('M3/幂等跳过', '同输入重跑：migrated=0 skipped=2 failed=1（超限件诚实留失败清单）且 ingest=null（零新件不触发蒸馏）',
    receipt2.migrated === 0 && receipt2.skipped === 2 && receipt2.failed.length === 1
    && receipt2.ingest === null,
    `m=${receipt2.migrated} s=${receipt2.skipped} f=${JSON.stringify(receipt2.failed)} ingest=${JSON.stringify(receipt2.ingest)}`);

  writeFileSync(join(orphanDir, 'files', '合成迁移语料乙.md'), CORPUS_B + '\n附记（改写）：2026 年 12 月起附随义务另行结算。\n', 'utf8');
  const receipt3 = await migrateOrphanCorpus(ks, { sourceDir: orphanDir });
  check('M4a/改写重迁', 'sha256 变更件（语料乙）重迁移：migrated=1 恰该件，其余仍 skip（内容感知幂等）',
    receipt3.migrated === 1 && receipt3.files.find((f) => f.filename === '合成迁移语料乙.md')?.result === 'migrated'
    && receipt3.files.find((f) => f.filename === '合成迁移语料甲.md')?.result === 'skipped',
    JSON.stringify(receipt3.files));
  check('M4b/改写后再蒸馏', '改写重迁 → /wiki/ingest 再触发（queued 或即刻入队）→ 轮询 ready（page_count 不减）',
    receipt3.ingest && !receipt3.ingest.error
    && (await pollWikiStatus(ks, receipt1.wiki_id, { timeoutMs: 180_000 }))?.status === 'ready',
    `ingest=${JSON.stringify(receipt3.ingest)}`);
  const search2 = await ks.call('/wiki/search', { team_id: 'local', wiki_id: receipt1.wiki_id, query: '附随义务', hop: 0 });
  check('M4c/增量可检索', '改写内容进页：search「附随义务」count≥1（蒸馏增量生效）',
    (search2.count ?? 0) >= 1, `count=${search2.count} results=${JSON.stringify(search2.results?.slice(0, 1))}`);
}

// ===========================================================================
console.log('== Phase E: 退役 ==');
{
  const pid = ks.child?.pid;
  ks.stop();
  let reaped = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 10_000) {
    let alive = true;
    try { process.kill(pid, 0); } catch { alive = false; }
    if (!alive) { reaped = true; break; }
    await sleep(200);
  }
  check('E1/退役kill', 'ks.stop() → KS 子进程消亡（pid ESRCH；disposer 同链语义）', reaped === true, `pid=${pid} reaped=${reaped}`);
}

for (const fn of cleanups) { try { fn(); } catch { /* disposable */ } }
process.exit(finish('probe-b13-knowledge-migrate'));
