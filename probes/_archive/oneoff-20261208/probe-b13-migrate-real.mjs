#!/usr/bin/env node
/**
 * probe-b13-migrate-real — #121 批5 孤儿语料迁移·**真语料→生产 KS** 一次性迁移
 * 执行器（票面「一次性脚本+工具回执」路径）。
 *
 * @cat:一次性
 *
 * 迁移对象（业主现役数据，只读）：
 *   `<userData>/knowledge/` = %APPDATA%\Juscite\v0.3\runtime\knowledge\
 *   （旧 C2 知识库 #120 退役后的孤儿语料：index.json 清单 + files/ 正文 +
 *   *.meta.json 伴生）。现册内容=验收合成文献（index.json 自证「本条为合成验收
 *   语料，仅用于引用格式验证」——非案件数据）。
 * 落点：生产 KS 数据目录 `~/.dsh/data/dsh-plugins/knowledge/data`（插件自持目录，
 * 行 config 缺省同款；台账 migrate-ledger.json + 回执 migrate-receipt-b5.json
 * 同目录，不入 Git 不落源目录）。
 *
 * 验收三条（研究底稿 §5 批5）：
 *   ① 导入对账清单：discoverOrphanCorpus+migrateOrphanCorpus 回执全量打印 stdout
 *      （文件数/成功数/失败清单逐条具名，files[] 1:1 零静默丢），并落盘回执。
 *   ② 迁移后 search 命中旧语料关键词一例：蒸馏至 ready 后 /wiki/search 命中
 *      语料自身关键词（index.json keywords 具名锚「蓝鲸协议甲」）→ page/read
 *      正文回带锚文本。
 *   ③ 重复迁移幂等：同输入重跑 migrated=0 skipped=total failed=0（跳过已导入）
 *      → search 仍命中。
 *
 * LLM（具名边界）：U5 真实凭据→行 config 生产写面=批6/生产化范围（加密 enc: 串
 * 解密属壳 secure-store 链，本批不碰）；本执行器沿用 probe-b11/b13 的合成
 * OpenAI 兼容 stub 注入链（LLM_MODE=custom，行 config llm.*），stub 为**内容
 * 派生**（蒸馏页=语料全文原样折成 type:source 页，检索锚=语料自身文字）。生产
 * wiki 的蒸馏页因此为 stub 产物、已具名标注；批6 接真凭据后随下次 ingest 按源
 * 重蒸馏（KS raw/ 源文件=正本，页=派生物）。
 *
 * 红线对账：源目录只读（前后 sha256 对账断言未动）；不 push 不 PR；凭据/语料
 * 不入 Git（回执仅记文件名与字节数）。进程卫生：KS 短驻（起-迁-停）；生产库
 * SQLite WAL 多进程既有口径（.ks-ready 历史面同款）。
 *
 * 运行：C:/Users/being/AppData/Local/hermes/node/node.exe
 *   probes/probe-b13-migrate-real.mjs
 * 环境缝：JUSCITE_B5_ORPHAN_DIR（语料替身）/ JUSCITE_B5_KS_DATA_DIR（KS 数据
 * 目录替身——他机复现用；缺省=生产落点，语义即真迁移）。
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureAbiCompatibleNode, makeChecks } from './rig.mjs';

ensureAbiCompatibleNode();

const REPO = fileURLToPath(new URL('..', import.meta.url));
const KNOWLEDGE_PKG = join(REPO, 'plugins', 'dsh-engine', 'knowledge');
const ORPHAN_DIR = process.env.JUSCITE_B5_ORPHAN_DIR?.trim()
  || String.raw`C:\Users\being\AppData\Roaming\Juscite\v0.3\runtime\knowledge`;
const KS_DATA_DIR = process.env.JUSCITE_B5_KS_DATA_DIR?.trim()
  || join(homedir(), '.dsh', 'data', 'dsh-plugins', 'knowledge', 'data');
/** 旧语料自证关键词锚（index.json keywords 具名锚——验收②的检索词）。 */
const LEGACY_KEYWORD = '蓝鲸协议甲';

const { check, finish } = makeChecks();
const imp = (p) => import(pathToFileURL(join(KNOWLEDGE_PKG, p)).href);
const { KsHost, normalizeKsConfig } = await imp('ks-host.mjs');
const { migrateOrphanCorpus, discoverOrphanCorpus, pollWikiStatus } = await imp('migrate.mjs');

// --- 内容派生 stub（probe-b13-knowledge-migrate.mjs 同款；两探针各自内联保持
// 自包含——探针间不互相 import 顶层有副作用模块）。 ---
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
      let content;
      let phase;
      if (/output FILE blocks/i.test(text)) {
        phase = 'generate';
        content = synthPagesFromRequest(parsed);
      } else if (/Output only the analysis itself/.test(text)) {
        phase = 'analysis';
        content = '合成抽取计划：识别旧库语料引用格式验证要点（批5 迁移 stub 应答）。';
      } else if (/overview body \(markdown\)/.test(text)) {
        phase = 'overview';
        content = '# 知识库总览（合成）\n\n本库现含旧知识库迁移语料页。相关概念：[[引用格式]]。\n';
      } else {
        phase = 'other';
        content = '合成 stub 应答（未识别阶段）。';
      }
      calls.push({ phase, chars: body.length });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'chatcmpl-probe-b13-real-synthetic',
        object: 'chat.completion',
        created: 0,
        model: 'probe-b13-synthetic-model',
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
      }));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, calls }));
  });
}

/** 源目录前后指纹（红线：源只读——sha256 对账）。 */
function sourceFingerprint(dir) {
  const disc = discoverOrphanCorpus(dir);
  return disc.files.map((f) => `${f.filename}:${f.sha256 || 'unreadable'}`).sort().join('|')
    + '#' + disc.companions.map((c) => c.filename).sort().join('|');
}

/** 对账清单 stdout 面框（回执=验收①工件）。 */
function printReceipt(tag, r) {
  const line = '='.repeat(72);
  console.log(`${line}\n导入对账清单[${tag}] source=${r.sourceDir}\n${line}`);
  console.log(`wiki_id=${r.wiki_id}  台账=${r.ledger}${r.ledgerNote ? ` (${r.ledgerNote})` : ''}`);
  console.log(`文件数 total=${r.total}  成功 migrated=${r.migrated}  跳过 skipped=${r.skipped}  失败 failed=${r.failed.length}`);
  for (const f of r.files) {
    console.log(`  [${f.result}] ${f.filename} (${f.bytes}B)${f.error ? ` — ${f.error}` : ''}`);
  }
  for (const c of r.companions ?? []) console.log(`  [companion] ${c.filename} — ${c.reason}`);
  if (r.manifestError) console.log(`  [manifest-error] ${r.manifestError}`);
  for (const w of r.walkErrors ?? []) console.log(`  [walk-error] ${w.dir} — ${w.error}`);
  console.log(`ingest=${JSON.stringify(r.ingest)}\n${line}`);
}

if (!existsSync(ORPHAN_DIR)) {
  console.error(`FAIL: 孤儿语料目录不存在: ${ORPHAN_DIR}（fail-closed，不假跑）`);
  process.exit(1);
}

const fingerprintBefore = sourceFingerprint(ORPHAN_DIR);
const stub = await startLlmStub();
const ks = new KsHost(normalizeKsConfig({
  port: 0,
  dataDir: KS_DATA_DIR,
  llm: { baseUrl: `http://127.0.0.1:${stub.port}/v1`, apiKey: 'synthetic-b5-key', model: 'probe-b13-synthetic-model' },
}));

let exitCode = 1;
try {
  console.log(`== 起 KS（生产数据目录 ${KS_DATA_DIR}）+ stub LLM(合成,内容派生) ==`);
  const up = await ks.start();
  check('R0/ks起', 'KS sidecar 就绪（生产数据目录挂上；pid/port 在册）', up?.pid > 0 && up?.port > 0, JSON.stringify(up));

  // ---- 迁移第一遍（真迁移）----
  const receipt1 = await migrateOrphanCorpus(ks, { sourceDir: ORPHAN_DIR });
  printReceipt('第一遍', receipt1);
  const receiptPath = join(KS_DATA_DIR, 'migrate-receipt-b5.json');
  writeFileSync(receiptPath, JSON.stringify({ at: new Date().toISOString(), first: receipt1 }, null, 2), 'utf8');
  console.log(`回执落盘: ${receiptPath}`);

  const disc = discoverOrphanCorpus(ORPHAN_DIR);
  check('R1/对账零静默丢', '回执 files[] 与发现 1:1（每件 migrated/skipped/failed 具名；total=文件数）',
    receipt1.total === disc.files.length && receipt1.files.length === disc.files.length
    && receipt1.files.every((f) => ['migrated', 'skipped', 'failed'].includes(f.result))
    && receipt1.companions.length === disc.companions.length,
    `total=${receipt1.total} files=${receipt1.files.length} companions=${receipt1.companions.length}`);
  check('R2/无失败残留', '首遍 failed=0（全数入库；有失败将逐条具名在回执且本断言红——不静默）',
    receipt1.failed.length === 0, JSON.stringify(receipt1.failed));
  check('R3/源目录未动', '迁移前后源目录 sha256 指纹全等（源只读红线；语料原样保留=回滚缝）',
    sourceFingerprint(ORPHAN_DIR) === fingerprintBefore, fingerprintBefore);

  // ---- ②蒸馏 ready → search 命中旧语料关键词 ----
  const st = await pollWikiStatus(ks, receipt1.wiki_id, { timeoutMs: 180_000 });
  check('R4/蒸馏ready', 'pollWikiStatus → status=ready（本遍有新迁移件时 stub 两阶段 generate≥1；幂等重跑零新件=沿用已 ready 库态，calls=0 亦真）',
    st?.status === 'ready' && (receipt1.migrated > 0 ? stub.calls.filter((c) => c.phase === 'generate').length >= 1 : true),
    `status=${JSON.stringify(st)} calls=${stub.calls.length} migratedThisRun=${receipt1.migrated}`);
  const search = await ks.call('/wiki/search', { team_id: 'local', wiki_id: receipt1.wiki_id, query: LEGACY_KEYWORD, hop: 0 });
  const hit = (search.results ?? [])[0];
  let hitBody = '';
  if (hit?.path) {
    const page = await ks.call('/wiki/page/read', { team_id: 'local', wiki_id: receipt1.wiki_id, refs: [hit.path] });
    hitBody = page.items?.map((i) => i.content ?? '').join('\n') ?? '';
  }
  check('R5/search命中旧语料', `迁移后 search「${LEGACY_KEYWORD}」（index.json keywords 具名锚）→ count≥1 + 正文含锚`,
    (search.count ?? 0) >= 1 && hitBody.includes(LEGACY_KEYWORD) && hitBody.includes('验收合成文献'),
    `count=${search.count} top=${JSON.stringify({ path: hit?.path, title: hit?.title, score: hit?.score })}`);
  console.log(`命中示例: path=${hit?.path} title=${hit?.title} score=${hit?.score}\n  snippet=${hit?.snippet}`);

  // ---- ③幂等重跑 ----
  const receipt2 = await migrateOrphanCorpus(ks, { sourceDir: ORPHAN_DIR });
  printReceipt('第二遍(幂等)', receipt2);
  check('R6/幂等重跑', '重跑：migrated=0 skipped=total failed=0 ingest=null（台账跳过已导入；零新件不触发蒸馏）',
    receipt2.migrated === 0 && receipt2.skipped === receipt2.total && receipt2.failed.length === 0 && receipt2.ingest === null,
    `m=${receipt2.migrated} s=${receipt2.skipped}/${receipt2.total} f=${receipt2.failed.length}`);
  const search2 = await ks.call('/wiki/search', { team_id: 'local', wiki_id: receipt1.wiki_id, query: LEGACY_KEYWORD, hop: 0 });
  check('R7/重跑后仍命中', '幂等重跑后 search 仍命中（库态稳定）', (search2.count ?? 0) >= 1, `count=${search2.count}`);

  exitCode = finish('probe-b13-migrate-real');
} catch (err) {
  console.error(`FAIL: ${String(err?.stack ?? err)}`);
  process.exitCode = 1;
} finally {
  ks.stop();
  stub.server.close();
}
process.exit(exitCode);
