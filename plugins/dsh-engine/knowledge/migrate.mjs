/**
 * 孤儿语料迁移核（#121 批5）：旧知识库（#120 已退役的 C2 知识库）遗留在
 * `<userData>/knowledge/` 的语料 → 本插件 KS 批量导入。
 *
 * 职责（研究底稿 docs/internal/KNOWLEDGE-PLUGIN-STUDY-20261124.md §5 批5；
 * knowledge_migrate 工具核=批3 tools.mjs 本批不动，孤语发现/幂等对账在此接）：
 *   1. 孤语发现 `discoverOrphanCorpus(sourceDir)`：读旧 FileKnowledgeStore 的
 *      index.json（documents[] 清单，交叉核对）+ 递归走 files/——内容件=全部文件
 *      减 `*.meta.json` 伴生元数据（伴生件逐条具名列出，不静默丢）。
 *   2. 幂等台账：`<KS dataDir>/migrate-ledger.json`，键=语料相对路径，值=
 *      {sha256,bytes,migratedAt,wikiId}。同路径同 sha256 同库=skipped（跳过已
 *      导入，验收③）；内容变了（sha256 不同）=重迁移——KS /wiki/raw/write
 *      同名覆盖旧源（tools.mjs knowledge_ingest 描述既述）。
 *   3. 逐件回执：每件单文件 raw/write（KS 单调用 ≤10 文件上限天然满足；单件
 *      失败只标该件，其余继续——失败清单逐条具名带错误原文，不静默丢，验收①），
 *      全部完成后有新迁移件才触发一次 /wiki/ingest（异步蒸馏）。
 *
 * 消费方=一次性脚本/探针（probes/probe-b13-migrate-real.mjs 真 语料→生产 KS；
 * probes/probe-b13-knowledge-migrate.mjs 合成 corpus 机检门），经 KsHost 同一
 * facade（ensureWiki/call——tools.mjs 工具体同链）。本文件零上游 KS 改动。
 *
 * 语义边界（票面红线逐条对应）：
 *   - 源目录只读，绝不写绝不删（旧语料原样保留=回滚缝，data-root.ts 迁移纪律同款）。
 *   - 台账/回执落 KS 自持数据目录（ks.cfg.dataDir），不入 Git、不落源目录。
 *   - 单件 >KS 文本档上限（缺省 512KB）等错误由 KS 413 具名返回 → 记入失败清单。
 *   - 并行迁移同库：KS /wiki/ingest busy=409 具名回带（receipt.ingest.error），
 *     不假成功。
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, existsSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** 伴生元数据后缀（旧 FileKnowledgeStore 的 <name>.md.meta.json 分类/标签件）。 */
const META_SUFFIX = '.meta.json';
/** 清单文件名（旧 FileKnowledgeStore index.json——documents[] 为旧库存货清单）。 */
const MANIFEST_NAME = 'index.json';

/** sha256（幂等台账指纹；十六进制）。 */
function sha256Of(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

/** 递归收集 <dir> 下全部文件绝对路径（media 目录跳过——KS scanRecursive 同口径）。 */
function walkFiles(dir, baseDir, out) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    out.errors.push({ dir, error: String(err?.message ?? err) });
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'media') continue;
      walkFiles(full, baseDir, out);
    } else if (entry.isFile()) {
      out.files.push(full);
    }
  }
}

/**
 * 孤语发现：`<sourceDir>/files/` 递归走件 + index.json 清单交叉核对。
 * @returns {{ sourceDir, manifest: object|null, manifestError: string|null,
 *   indexDocs: number, files: Array<{filename, absPath, bytes, sha256}>,
 *   companions: Array<{filename, reason}>, walkErrors: Array<object> }}
 *   files/为空目录或缺 files/ 时 files=[]（调用方据回执判断——不抛错不假报）。
 */
export function discoverOrphanCorpus(sourceDir) {
  const filesDir = join(sourceDir, 'files');
  const walk = { files: [], errors: [] };
  if (existsSync(filesDir)) walkFiles(filesDir, filesDir, walk);
  const corpus = [];
  const companions = [];
  for (const abs of walk.files) {
    const rel = relative(filesDir, abs).split(sep).join('/');
    if (rel.endsWith(META_SUFFIX)) {
      companions.push({ filename: rel, reason: 'meta-companion（旧库伴生元数据，非语料正文）' });
      continue;
    }
    let bytes = 0;
    let sha256 = '';
    try {
      const buf = readFileSync(abs);
      bytes = buf.length;
      sha256 = sha256Of(buf);
    } catch (err) {
      // 读不动=发现期具名失败件（bytes=0/sha256 空），迁移期走失败清单不静默丢
      corpus.push({ filename: rel, absPath: abs, bytes: -1, sha256: '', error: String(err?.message ?? err) });
      continue;
    }
    corpus.push({ filename: rel, absPath: abs, bytes, sha256 });
  }
  corpus.sort((a, b) => (a.filename < b.filename ? -1 : a.filename > b.filename ? 1 : 0));
  companions.sort((a, b) => (a.filename < b.filename ? -1 : a.filename > b.filename ? 1 : 0));
  let manifest = null;
  let manifestError = null;
  const manifestPath = join(sourceDir, MANIFEST_NAME);
  if (existsSync(manifestPath)) {
    try {
      manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    } catch (err) {
      manifestError = `index.json unreadable: ${String(err?.message ?? err)}`;
    }
  }
  return {
    sourceDir,
    manifest,
    manifestError,
    indexDocs: Array.isArray(manifest?.documents) ? manifest.documents.length : 0,
    files: corpus,
    companions,
    walkErrors: walk.errors,
  };
}

/** 读台账（缺文件/坏 JSON=空台账，具名 reason 随回执回带）。 */
function loadLedger(path) {
  if (!existsSync(path)) return { map: {}, note: null };
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    return { map: parsed && typeof parsed === 'object' ? parsed : {}, note: null };
  } catch (err) {
    // 坏台账=按空台账重迁（幂等由 KS 同名覆盖兜底），具名不静默
    return { map: {}, note: `ledger unreadable (remigrating): ${String(err?.message ?? err)}` };
  }
}

function saveLedger(path, map) {
  writeFileSync(path, JSON.stringify(map, null, 2), 'utf8');
}

/**
 * 孤儿语料迁移（幂等；逐件回执）。
 * @param {import('./ks-host.mjs').KsHost} ks 批3 生命周期管理器（须已 start）。
 * @param {{ sourceDir: string, ledgerPath?: string, wikiId?: string, log?: (m:string)=>void }} opts
 * @returns {Promise<object>} 回执（对账清单）：{ sourceDir, wiki_id, ledger, ledgerNote,
 *   total, migrated, skipped, failed:[{filename,error}], files:[{filename,bytes,result,error?}],
 *   companions, indexDocs, walkErrors, ingest:{queued,status,error?}|null }
 */
export async function migrateOrphanCorpus(ks, opts) {
  const log = opts.log ?? (() => {});
  const found = discoverOrphanCorpus(opts.sourceDir);
  const ledgerPath = opts.ledgerPath ?? join(ks.cfg.dataDir, 'migrate-ledger.json');
  const { map: ledger, note: ledgerNote } = loadLedger(ledgerPath);
  const wikiId = await ks.ensureWiki(typeof opts.wikiId === 'string' && opts.wikiId ? opts.wikiId : undefined);

  const migrated = [];
  const failed = [];
  const skipped = [];
  const filesFace = [];
  for (const f of found.files) {
    const prev = ledger[f.filename];
    const prevWiki = prev && typeof prev === 'object' ? prev.wikiId : undefined;
    if (prev && prevWiki === wikiId && f.sha256 && prev.sha256 === f.sha256) {
      skipped.push(f.filename);
      filesFace.push({ filename: f.filename, bytes: f.bytes, result: 'skipped' });
      continue;
    }
    if (f.bytes < 0 || !f.sha256) {
      // 发现期已具名的读失败件（error 在 f.error）
      failed.push({ filename: f.filename, error: f.error ?? 'unreadable' });
      filesFace.push({ filename: f.filename, bytes: f.bytes, result: 'failed', error: f.error ?? 'unreadable' });
      continue;
    }
    let content;
    try {
      content = readFileSync(f.absPath).toString('base64');
    } catch (err) {
      const error = `read failed: ${String(err?.message ?? err)}`;
      failed.push({ filename: f.filename, error });
      filesFace.push({ filename: f.filename, bytes: f.bytes, result: 'failed', error });
      continue;
    }
    try {
      // 单件单调用：KS 校验（档位上限/编码）失败只标本件；同名覆盖旧源（幂等重迁）
      await ks.call('/wiki/raw/write', {
        team_id: 'local',
        wiki_id: wikiId,
        files: [{ filename: f.filename, content, encoding: 'base64' }],
      });
      ledger[f.filename] = { sha256: f.sha256, bytes: f.bytes, migratedAt: new Date().toISOString(), wikiId };
      migrated.push(f.filename);
      filesFace.push({ filename: f.filename, bytes: f.bytes, result: 'migrated' });
      log(`migrated: ${f.filename} (${f.bytes}B)`);
    } catch (err) {
      const error = String(err?.message ?? err);
      failed.push({ filename: f.filename, error });
      filesFace.push({ filename: f.filename, bytes: f.bytes, result: 'failed', error });
      log(`failed: ${f.filename} — ${error}`);
    }
  }
  if (migrated.length > 0) saveLedger(ledgerPath, ledger);

  let ingest = null;
  if (migrated.length > 0) {
    try {
      const queued = await ks.call('/wiki/ingest', { team_id: 'local', wiki_id: wikiId });
      ingest = { queued: queued.queued === true, status: queued.status ?? null };
    } catch (err) {
      ingest = { queued: false, status: null, error: String(err?.message ?? err) };
    }
  }

  return {
    sourceDir: found.sourceDir,
    wiki_id: wikiId,
    ledger: ledgerPath,
    ledgerNote,
    total: found.files.length,
    migrated: migrated.length,
    skipped: skipped.length,
    failed,
    files: filesFace,
    companions: found.companions,
    indexDocs: found.indexDocs,
    manifestError: found.manifestError,
    walkErrors: found.walkErrors,
    ingest,
  };
}

/** 轮询 wiki 蒸馏状态到 ready/failed（/wiki/list 同 knowledge_status 工具口径）。 */
export async function pollWikiStatus(ks, wikiId, { timeoutMs = 180_000, intervalMs = 1_000 } = {}) {
  const t0 = Date.now();
  let last = null;
  for (;;) {
    const list = await ks.call('/wiki/list', { team_id: 'local', limit: 100 });
    const row = (list.items ?? []).find((w) => w.wiki_id === wikiId);
    last = row ? { status: row.status, page_count: row.page_count ?? null, error: row.sync_error ?? null } : null;
    if (last && (last.status === 'ready' || last.status === 'failed')) return last;
    if (Date.now() - t0 > timeoutMs) return { ...last, timeout: true };
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
