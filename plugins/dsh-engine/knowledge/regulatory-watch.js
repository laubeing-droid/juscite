/**
 * 法规 feed 增量与覆盖检查（P05-W50 · A0326）——reg-feed-watcher 方法迁移。
 * 配置/抓取结果/游标存同 knowledge 数据目录（regulatory-watch-state.json），无调度器。
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const STATE_FILE = 'regulatory-watch-state.json';
const FEED_TIMEOUT_MS = 30_000;
const MATERIALITY = {
  rule: { tier: 'always', status: 'final_rule' },
  proposed: { tier: 'review', status: 'proposed_comment_window' },
  anpr: { tier: 'review', status: 'pre_rule_comment_window', complianceImpact: false },
  rfi: { tier: 'review', status: 'pre_rule_comment_window', complianceImpact: false },
  enforcement: { tier: 'review', status: 'enforcement_action' },
  guidance: { tier: 'review', status: 'guidance' },
  other: { tier: 'fyi', status: 'notices' },
};

const emptyState = () => ({ config: { watchlist: [], feeds: [] }, sources: {}, runs: [], items: [] });
const normalize = (v) => String(v ?? '').toLowerCase().replace(/[\s\p{P}]+/gu, '');
const itemKey = (item) => (typeof item.docId === 'string' && item.docId.trim() ? 'doc:' + item.docId.trim() : 'title:' + normalize(item.title));

function readWatchState(statePath) {
  try {
    const state = JSON.parse(readFileSync(statePath, 'utf8'));
    return { ...emptyState(), ...state, config: { ...emptyState().config, ...(state.config ?? {}) } };
  } catch { return emptyState(); }
}

function writeWatchState(statePath, state) {
  mkdirSync(dirname(statePath), { recursive: true });
  const tmp = statePath + '.tmp';
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
  renameSync(tmp, statePath);
}

async function fetchFeed({ doFetch, assertOutbound }, feed, signal, since) {
  if (typeof assertOutbound === 'function') assertOutbound('regulatory-feed');
  if (feed.format !== 'json') throw Error(`feed_format_unsupported: ${feed.id}（执行器仅支持 json 结构化 feed；RSS/HTML 源走 legal_research skill 人工核对面）`);
  const url = new URL(feed.url);
  if (typeof feed.sinceParam === 'string' && feed.sinceParam && since) url.searchParams.set(feed.sinceParam, since);
  const res = await doFetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(FEED_TIMEOUT_MS)].filter(Boolean)), redirect: 'error' });
  if (!res.ok) throw Error(`feed_http_${res.status}`);
  let parsed;
  try { parsed = JSON.parse(await res.text()); } catch { throw Error('feed_payload_not_json'); }
  if (!Array.isArray(parsed?.items)) throw Error('feed_payload_missing_items');
  return parsed.items;
}

function coverageGaps(state) {
  const configured = new Set(state.config.feeds.filter((f) => f.checkedAt).flatMap((f) => f.jurisdictions ?? []));
  const candidates = new Set(state.config.feeds.filter((f) => !f.checkedAt).flatMap((f) => f.jurisdictions ?? []));
  const gaps = [];
  for (const w of state.config.watchlist) {
    const region = typeof w === 'string' ? w : w.region;
    const targets = typeof w === 'string' || !w.regulators?.length ? [region] : w.regulators;
    for (const target of targets) {
      if (!configured.has(target)) {
        gaps.push({
          target, region, status: candidates.has(target) ? 'candidate_unverified' : 'no_source',
          note: candidates.has(target) ? '已配置但未探测成功（NOT_RUN）' : 'watchlist 有该项但无已核源——不默认免费源即全世界覆盖',
        });
      }
    }
  }
  return gaps;
}

function buildWatchReport(state) {
  return {
    runs: state.runs, sources: state.sources, items: state.items,
    coverage: {
      gaps: coverageGaps(state),
      untestedFeeds: state.config.feeds.filter((f) => !f.checkedAt).map((f) => ({ id: f.id, status: 'NOT_RUN', note: '源 URL 未真实探测' })),
    },
    note: '无新增不推案件；ANPR/RFI 仅评论待办不记已生效合规义务；二手未溯源不标生效。',
  };
}

async function ingestWatchItem(ingestOriginal, run, item) {
  if (typeof ingestOriginal !== 'function' || !run.caseId) {
    item.ingested = false;
    item.ingestReason = run.caseId ? 'ingest_unconfigured' : 'case_required_for_ingest';
    return;
  }
  try {
    const payload = { title: item.title, url: item.url, publishedAt: item.publishedAt, eventDate: item.eventDate, type: item.type, status: item.status, sources: item.sources };
    const res = await ingestOriginal({
      caseId: run.caseId, documentId: item.id, filename: item.id + '.txt',
      content: Buffer.from(JSON.stringify(payload, null, 2), 'utf8').toString('base64'),
    });
    item.ingested = Boolean(res?.ok);
    item.ingestReason = res?.ok ? undefined : String(res?.reason ?? 'ingest_failed');
  } catch (error) {
    item.ingested = false;
    item.ingestReason = String(error?.message ?? error);
  }
}

async function processFeedItems(state, feed, feedItems, run, result, ingestOriginal) {
  for (const raw of feedItems) {
    if (typeof raw?.title !== 'string' || !raw.title) throw Error('feed_item_invalid');
    const key = itemKey(raw);
    const type = MATERIALITY[raw.type] ? raw.type : 'other';
    const profile = MATERIALITY[type];
    const feedSource = { feedId: feed.id, feedName: feed.name ?? feed.id, scope: feed.scope, url: raw.url ?? feed.url, publishedAt: raw.publishedAt ?? null };
    const existing = state.items.find((r) => r.key === key);
    if (existing) {
      if (!existing.sources.some((r) => r.url === feedSource.url)) existing.sources.push(feedSource);
      if ((existing.status === 'unverified_secondary' || existing.status === 'unverified_manual') && feed.scope === 'primary') {
        existing.status = profile.status; existing.complianceImpact = profile.complianceImpact ?? true; existing.primaryTrace = undefined;
      }
      continue;
    }
    const item = {
      key, id: 'reg-' + createHash('sha256').update(key).digest('hex').slice(0, 12), type, title: raw.title,
      url: feedSource.url, publishedAt: feedSource.publishedAt, eventDate: raw.eventDate ?? null,
      docId: typeof raw.docId === 'string' ? raw.docId : null, tier: profile.tier, status: profile.status,
      complianceImpact: profile.complianceImpact ?? true, commentDeadline: raw.commentDeadline ?? null,
      firstSeenAt: new Date().toISOString(), firstFeedScope: feed.scope, sources: [feedSource],
    };
    if (feed.scope === 'secondary' || feed.scope === 'manual') {
      item.status = feed.scope === 'manual' ? 'unverified_manual' : 'unverified_secondary';
      item.complianceImpact = false;
      item.primaryTrace = feed.scope === 'manual' ? '人工提供条目：核对发布机关原文后才能给确定规则状态' : '待溯源一手来源（到发布机关原文核对）后才能给确定规则状态';
    }
    state.items.push(item);
    result.newItems += 1;
    await ingestWatchItem(ingestOriginal, run, item);
  }
}

async function configureWatch(env, { watchlist, feeds } = {}) {
  const state = readWatchState(env.statePath);
  if (Array.isArray(watchlist)) state.config.watchlist = watchlist;
  if (Array.isArray(feeds)) {
    const known = new Map(state.config.feeds.map((f) => [f.id, f]));
    for (const feed of feeds) {
      if (typeof feed?.id !== 'string' || !feed.id || typeof feed?.url !== 'string' || !feed.url) throw Error('feed_config_invalid');
      const prior = known.get(feed.id);
      const entry = {
        ...prior, ...feed, jurisdictions: Array.isArray(feed.jurisdictions) ? feed.jurisdictions : (prior?.jurisdictions ?? []),
        scope: ['primary', 'secondary', 'manual'].includes(feed.scope) ? feed.scope : 'primary',
      };
      if (!prior?.checkedAt) {
        try { await fetchFeed(env, entry, undefined); entry.checkedAt = new Date().toISOString(); entry.probeError = undefined; }
        catch (err) { entry.checkedAt = prior?.checkedAt ?? null; entry.probeError = String(err?.message ?? err); }
      }
      known.set(feed.id, entry);
    }
    state.config.feeds = [...known.values()];
  }
  writeWatchState(env.statePath, state);
  return { ok: true, config: state.config };
}

async function runWatchBatchOp(env, input = {}) {
  if (input.manual !== true) throw Error('regwatch_manual_required: 人控跑批须显式 manual:true（无自动调度器）');
  const state = readWatchState(env.statePath);
  const runId = 'run-' + new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14) + '-' + createHash('sha256').update(String(Math.random())).digest('hex').slice(0, 6);
  const run = { runId, startedAt: new Date().toISOString(), manual: true, caseId: typeof input.caseId === 'string' ? input.caseId : null, results: [] };
  const controller = new AbortController();
  env.aborts.add(controller);
  try {
    for (const feed of state.config.feeds) {
      const source = state.sources[feed.id] ?? (state.sources[feed.id] = { cursor: null, lastRunAt: null, lastStatus: null });
      const result = { feedId: feed.id, newItems: 0, totalItems: 0 };
      try {
        const feedItems = await fetchFeed(env, feed, controller.signal, source.cursor);
        result.totalItems = feedItems.length;
        if (!feedItems.length) { source.lastStatus = 'empty'; result.status = 'empty'; }
        else {
          await processFeedItems(state, feed, feedItems, run, result, env.ingestOriginal);
          source.cursor = feedItems.map((i) => i.publishedAt).filter(Boolean).sort().at(-1) ?? source.cursor;
          source.lastStatus = 'ok'; result.status = 'ok'; result.cursor = source.cursor;
        }
      } catch (err) {
        source.lastStatus = 'failed'; source.lastError = String(err?.message ?? err);
        result.status = 'failed'; result.error = source.lastError;
      }
      source.lastRunAt = new Date().toISOString();
      if (result.status === 'ok' && result.newItems === 0 && result.totalItems > 0) result.status = 'ok_no_new';
      run.results.push(result);
    }
  } finally { env.aborts.delete(controller); }
  state.runs.push(run);
  run.coverage = coverageGaps(state);
  writeWatchState(env.statePath, state);
  return { ok: true, run, report: buildWatchReport(state) };
}

export function createRegulatoryWatch({ dataDir, assertOutbound, fetchImpl, ingestOriginal } = {}) {
  if (typeof dataDir !== 'string' || !dataDir) throw Error('regwatch_data_dir_required');
  const env = {
    statePath: join(dataDir, STATE_FILE), aborts: new Set(), assertOutbound, ingestOriginal,
    doFetch: typeof fetchImpl === 'function' ? fetchImpl : (url, options) => fetch(url, options),
  };
  return {
    configure: (opts) => configureWatch(env, opts),
    runWatchBatch: (input) => runWatchBatchOp(env, input),
    report: () => ({ ok: true, ...buildWatchReport(readWatchState(env.statePath)) }),
    coverage() {
      const state = readWatchState(env.statePath);
      return {
        ok: true,
        coverage: {
          gaps: coverageGaps(state),
          untestedFeeds: state.config.feeds.filter((f) => !f.checkedAt).map((f) => ({ id: f.id, status: 'NOT_RUN', note: '源 URL 未真实探测' })),
          configured: state.config.feeds.map((f) => ({ id: f.id, scope: f.scope, jurisdictions: f.jurisdictions ?? [], checkedAt: f.checkedAt ?? null, probeError: f.probeError ?? null })),
        },
      };
    },
    close() { for (const c of env.aborts) c.abort(); env.aborts.clear(); },
  };
}
