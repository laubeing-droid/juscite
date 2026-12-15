/**
 * 法源快照校验 + 条文级切分（P05-W50 · A0208）——legal-reasoning
 * backend/app/services/verified_legal_catalog.py 的 source_articles（原第 21 行）
 * 与 chinese_number（原第 34 行）薄转 JS，只取解析/切分纯函数，不搬其硬编码
 * 有效状态（GROUPS 四组常量与 effective 推断一律不迁移：离线快照与当前权威
 * 法源分类型，现行性走现 law-library 只读共享调用，引用沿 as_of/status
 * UNKNOWN 语义）。
 *
 * 原算法改点（成员卡 exact_changes 逐条）：
 *  (a) 每次调用重新读盘再校验哈希——不复用原 lru_cache（缓存会掩盖第一次
 *      读取之后的文件变化：同进程替换快照再读必须拒失配）；
 *  (b) 数字条号 / 「条之一」/ 同标签重复条 保留并具名报告，不静默取第一
 *      （原 setdefault 会丢重复条）；
 *  (c) 保存 sourceURL / retrievedAt / 条文 span 与原 snapshot 引用；
 *      effective/生效日期不从常量推断，恒 status:'unknown'。
 *
 * 同文件承载 A0202（主审改口 2026-12-14）：legal-reasoning 该批资产未查到另授再分
 * 发权（NONE 边界）——本目录 assets/ 只独立编写 7 例、6 模板与 12 来源事实
 * 索引（URL/日期/类型/字节摘要，纯事实元数据，无受限正文/脚本/模板）；本
 * 模块提供「本机授权快照逐件导入 → 字节校验 → 逐项可引用/停用」机制，缺件
 * 与失配都不得引用，具体显示未核状态。真实原件只读核对，测试用合成件。
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ASSETS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'assets');

/** 中文条号（verified_legal_catalog.py chinese_number 逐字算法转写）。 */
export function chineseNumber(number) {
  if (!Number.isSafeInteger(number) || number < 0 || number > 9999) throw Error('article_number_out_of_range');
  const digits = '零一二三四五六七八九';
  if (number < 10) return digits[number];
  if (number < 20) return '十' + (number % 10 ? digits[number % 10] : '');
  if (number < 100) return digits[Math.floor(number / 10)] + '十' + (number % 10 ? digits[number % 10] : '');
  if (number < 1000) {
    const remainder = number % 100;
    return digits[Math.floor(number / 100)] + '百' +
      (remainder === 0 ? '' : remainder < 10 ? '零' + chineseNumber(remainder)
        : (remainder < 20 ? '一' : '') + chineseNumber(remainder));
  }
  const remainder = number % 1000;
  if (!remainder) return digits[Math.floor(number / 1000)] + '千';
  return digits[Math.floor(number / 1000)] + '千' + (remainder < 100 ? '零' : '') +
    (remainder >= 10 && remainder < 20 ? '一' : '') + chineseNumber(remainder);
}

const CN_DIGITS = '一二三四五六七八九';

/** script/style 剥离取正文（legal-reasoning SourceText HTMLParser 行为：剥标签内
 * 文本，保留其余 data 短语，按 \n 连接）。 */
function extractText(html) {
  const parts = [];
  let skip = 0;
  for (const token of String(html).split(/(<\/?[^>]*>)/)) {
    if (/^<\/?(script|style)\b[^>]*>$/i.test(token)) {
      skip = /^<\//.test(token) ? Math.max(0, skip - 1) : skip + 1;
      continue;
    }
    if (!skip && token && !token.startsWith('<')) {
      const text = token.trim();
      if (text) parts.push(text);
    }
  }
  return parts.join('\n');
}

/**
 * 条文切分（source_articles 切分面 + 改点 b 具名报告）。
 * @param {string} text 已剥 HTML 的快照正文
 * @returns {{articles: Array, duplicates: string[], unsupported: Array}}
 *  - articles: 每条 {label, numberToken, kind:'chinese'|'zhiyi', ordinal|null,
 *    start, end, body, duplicate}——同标签重复条全部保留（duplicate:true），
 *    不静默取第一；
 *  - duplicates: 出现多次的标签具名清单；
 *  - unsupported: 「第12条」式数字条号等无法按中文条号观察的具名条目
 *    （原文与 span 保留，不静默消失）。
 */
export function parseSnapshotArticles(text) {
  const articles = [];
  const duplicates = [];
  const unsupported = [];
  const matches = [...text.matchAll(/^[ \t]*(第[一二三四五六七八九十百千零〇]+条(之一)?)[ \t]*/gm)];
  const seen = new Set();
  for (const [index, match] of matches.entries()) {
    const label = match[1];
    const start = match.index + match[0].length;
    const end = index + 1 < matches.length ? matches[index + 1].index : text.length;
    const zhiji = label.endsWith('之一');
    const bodyOfLabel = label.slice(1, zhiji ? -3 : -1);
    const ordinal = [...bodyOfLabel].every(ch => CN_DIGITS.includes(ch)) && bodyOfLabel.length === 1
      ? CN_DIGITS.indexOf(bodyOfLabel) + 1
      : null; // 复合中文数（十/百/千…）不猜数值——具名保留原 token
    if (seen.has(label)) duplicates.push(label);
    seen.add(label);
    articles.push({ label, numberToken: bodyOfLabel, kind: zhiji ? 'zhiyi' : 'chinese', ordinal,
      start, end, body: text.slice(start, end).trim(), duplicate: seen.has(label) && duplicates.includes(label) && articles.some(a => a.label === label) });
  }
  // 数字条号（第12条 等）：中文正则观察不到 → 具名列出不支持，保原文 span
  for (const match of text.matchAll(/^[ \t]*(第\d+(?:[-‐–—]\d+)?条(之[一二三四五六七八九十]+)?)[ \t]/gm)) {
    unsupported.push({ label: match[1], reason: 'digit_article_number', start: match.index, body: text.slice(match.index, match.index + 200).trim() });
  }
  return { articles, duplicates: [...new Set(duplicates)], unsupported };
}

/**
 * 快照字节严格校验（wiring 面 verifySnapshot；改点 a：每次重新读盘，无缓存）。
 * 失配具名抛 snapshot_hash_mismatch（status 409）；返回 {sha256, bytes, payload}。
 */
export function verifySnapshot(snapshotPath, sha256) {
  if (typeof snapshotPath !== 'string' || !snapshotPath.trim()) throw Error('snapshot_path_required');
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(sha256)) throw Error('snapshot_sha256_required');
  const payload = readFileSync(snapshotPath);
  const actual = createHash('sha256').update(payload).digest('hex');
  if (actual !== sha256.toLowerCase()) {
    const error = Error(`法律来源快照校验失败：sha256 失配（期望 ${sha256.toLowerCase()}，实际 ${actual}）`);
    error.code = 'snapshot_hash_mismatch';
    error.status = 409;
    throw error;
  }
  return { sha256: actual, bytes: payload.length, payload };
}

/**
 * 读快照并校验（改点 a：每次重新读盘，无缓存；失配具名拒绝）。
 * @returns {{sha256, bytes, sourceURL, retrievedAt, status:'unknown', effective:null,
 *            snapshot, articles, duplicates, unsupported}}
 */
export function readSnapshot({ snapshotPath, sha256, sourceURL, retrievedAt }) {
  const { sha256: actual, bytes, payload } = verifySnapshot(snapshotPath, sha256);
  const { articles, duplicates, unsupported } = parseSnapshotArticles(extractText(payload.toString('utf8')));
  return { sha256: actual, bytes, sourceURL: sourceURL ?? null, retrievedAt: retrievedAt ?? null,
    snapshot: snapshotPath, status: 'unknown', effective: null, articles, duplicates, unsupported };
}

/** 快照→条文切分（wiring 面 sourceArticles：readSnapshot 的解析面薄导出）。 */
export function sourceArticles(snapshotPath, sha256) {
  const { articles, duplicates, unsupported } = readSnapshot({ snapshotPath, sha256 });
  return { articles, duplicates, unsupported };
}

// ---- A0202（主审改口）：来源绑定案例集 · 事实索引 + 逐件导入/校验/停用 ----

/** 自编事实索引（assets/ai-law-catalog.json；只含来源事实元数据与自有摘要
 * 边界，不含受限正文）。catalogPath 仅测试面可指合成目录（产品面缺省随包
 * 事实索引）。只读；无该文件=目录未随包（具名）。 */
export function loadCatalog(catalogPath) {
  return JSON.parse(readFileSync(catalogPath ?? join(ASSETS_DIR, 'ai-law-catalog.json'), 'utf8'));
}

const catalogEntries = catalog => [...catalog.cases, ...catalog.laws, ...catalog.templates];
const entryBySourceId = (catalog, sourceId) => catalogEntries(catalog).find(item => item.source?.id === sourceId || item.id === sourceId);

/** 目录项引用状态（fail-closed）：有来源绑定的条目 verified 且字节一致且未
 * 停用才可引用；无绑定条目（自写模板）不依赖外部快照，恒可用。 */
export function catalogItemStatus(entry, state) {
  const source = entry.source;
  if (!source) return { referenceable: true, check: 'self_authored', display: '自写模板 · 可用（不依赖外部快照）' };
  if (state?.disabled?.[source.id]) return { referenceable: false, check: 'disabled', display: '已停用 · ' + state.disabled[source.id] };
  const verified = state?.verified?.[source.id];
  if (!verified) return { referenceable: false, check: 'unverified', display: '不可引用 · 快照未核（NOT_RUN）' };
  if (verified.sha256 !== source.sha256) return { referenceable: false, check: 'mismatch', display: '不可引用 · 快照校验失配' };
  return { referenceable: true, check: 'verified', display: '快照字节一致 · 可引用' };
}

function catalogStatePath(dataDir) {
  if (typeof dataDir !== 'string' || !dataDir) throw Error('catalog_data_dir_required');
  return join(dataDir, 'ai-law-catalog-state.json');
}
function readCatalogState(dataDir) {
  try {
    const state = JSON.parse(readFileSync(catalogStatePath(dataDir), 'utf8'));
    return { verified: state.verified ?? {}, disabled: state.disabled ?? {} };
  } catch {
    return { verified: {}, disabled: {} };
  }
}
function writeCatalogState(dataDir, state) {
  const path = catalogStatePath(dataDir);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = path + '.tmp'; // 先写临时名再换名，避免半截状态文件
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
  renameSync(tmp, path);
}

/** 逐件导入校验：按事实索引条目核本机授权快照字节；成功记录 verified，失配
 * / 缺件不引用并返回具体未核状态（不静默）。 */
export function importCatalogSnapshot({ sourceId, snapshotPath, dataDir, catalogPath }) {
  if (typeof sourceId !== 'string' || !sourceId) throw Error('catalog_source_required');
  const catalog = loadCatalog(catalogPath);
  const entry = entryBySourceId(catalog, sourceId);
  if (!entry?.source) throw Error('catalog_source_not_found: ' + sourceId);
  const state = readCatalogState(dataDir);
  if (typeof snapshotPath !== 'string' || !snapshotPath.trim()) throw Error('snapshot_path_required');
  let outcome;
  try {
    const result = readSnapshot({ snapshotPath, sha256: entry.source.sha256 });
    state.verified[entry.source.id] = { sha256: result.sha256, bytes: result.bytes, checkedAt: new Date().toISOString(), articles: result.articles.length };
    outcome = { ok: true, sourceId: entry.source.id, ...catalogItemStatus(entry, state), articles: result.articles.length,
      duplicates: result.duplicates, unsupported: result.unsupported };
  } catch (error) {
    if (error?.code === 'snapshot_hash_mismatch') {
      // 失配持久记录实际字节摘要（状态面持续显示「失配·不可引用」）；缺件才清记录
      let actualSha = null, actualBytes = null;
      try {
        const payload = readFileSync(snapshotPath);
        actualSha = createHash('sha256').update(payload).digest('hex');
        actualBytes = payload.length;
      } catch { /* 读不到按缺件处理 */ }
      if (actualSha) state.verified[entry.source.id] = { sha256: actualSha, bytes: actualBytes, checkedAt: new Date().toISOString(), mismatch: true };
      else delete state.verified[entry.source.id];
      outcome = { ok: false, sourceId: entry.source.id, ...catalogItemStatus(entry, state) };
    } else {
      delete state.verified[entry.source.id];
      outcome = { ok: false, sourceId: entry.source.id, check: 'missing', referenceable: false, display: '不可引用 · 快照缺件（' + String(error?.message ?? error).slice(0, 80) + '）' };
    }
  }
  writeCatalogState(dataDir, state);
  return { ...outcome, url: entry.source.url, retrievedAt: entry.source.retrieved_at, type: entry.source.type, catalog: catalogSummary(catalog, state) };
}

/** 逐项停用/恢复（人工决定；停用后该来源绑定条目全部不可引用）。 */
export function setCatalogItemDisabled({ sourceId, disable, reason, dataDir, catalogPath }) {
  const catalog = loadCatalog(catalogPath);
  const entry = entryBySourceId(catalog, sourceId);
  if (!entry?.source) throw Error('catalog_source_not_found: ' + sourceId);
  const state = readCatalogState(dataDir);
  if (disable) state.disabled[entry.source.id] = typeof reason === 'string' && reason.trim() ? reason.trim() : 'user_disabled';
  else delete state.disabled[entry.source.id];
  writeCatalogState(dataDir, state);
  return { ok: true, sourceId: entry.source.id, ...catalogItemStatus(entry, state) };
}

/** 目录逐项引用状态总览（资产页展示面；缺件/失配/未核都具体显示）。
 * state 缺省=空态（全部未核）——catalogState(dataDir) 读真实状态。 */
export function catalogSummary(catalog = loadCatalog(), state = { verified: {}, disabled: {} }) {
  return {
    version: catalog.version, reviewedAt: catalog.reviewed_at,
    items: [
      ...catalog.cases.map(item => ({ kind: 'case', id: item.id, title: item.title, ...catalogItemStatus(item, state), source: item.source })),
      ...catalog.laws.map(item => ({ kind: 'law', id: item.id, title: item.title, ...catalogItemStatus(item, state), source: item.source })),
      ...catalog.templates.map(item => ({ kind: 'template', id: item.id, title: item.title, genre: item.kind, ...catalogItemStatus(item, state), source: item.source })),
    ],
  };
}

/** 读目录引用状态（dataDir=知识数据目录；index.js/client-api 注入）。 */
export function catalogState(dataDir) {
  return readCatalogState(dataDir);
}
