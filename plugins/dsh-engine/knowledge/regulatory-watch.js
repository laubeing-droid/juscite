/**
 * 法规 feed 增量与覆盖检查（P05-W50 · A0326）——legal-workflows
 * reg-feed-watcher（SKILL.md §Step 0-3，Apache-2.0）的 watchlist/coverage/
 * materiality 方法迁移为 knowledge 侧人控跑批模块。
 *
 * 边界（成员卡 exact_changes 逐条）：
 *  - 配置/每源抓取结果/游标存同 knowledge 数据目录（regulatory-watch-state.json）；
 *    抓到的原文经 ingestOriginal 回调入 KS 原 source 库去重，不另建法源库；
 *  - 只对成功抓取的 source 前移 cursor；失败/空返回/完整无新增三种结果分开记录；
 *    下次 run 从未前移的游标补漏；
 *  - 原目录只作待验证候选：首次配置真实探测并保存 checkedAt；未探测的源标
 *    NOT_RUN；
 *  - watchlist 地区/机构缺源列 coverage 缺口，不把免费 FederalRegister 当
 *    全世界覆盖；
 *  - 条目保 primary/secondary 来源与原链接/发布时间/事件日期/状态；同动作
 *    一手+二手去重合并保两个来源；二手未溯源不标生效；
 *  - ANPR/RFI 为策略+评论截止，不记已生效合规义务；
 *  - 人控立即跑批（manual:true 必填），同日追加 run 不覆盖；无调度器——周期
 *    抓取只有用户另行要求时复用现 automation，本模块不建定时器。
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const STATE_FILE = 'regulatory-watch-state.json';
const FEED_TIMEOUT_MS = 30_000;

/** 条目类型 → 重要性档（SKILL.md Step 2 方法表；ANPR/RFI=策略预置位不记生效义务）。 */
const MATERIALITY = {
  rule: { tier: 'always', status: 'final_rule' },
  proposed: { tier: 'review', status: 'proposed_comment_window' },
  anpr: { tier: 'review', status: 'pre_rule_comment_window', complianceImpact: false },
  rfi: { tier: 'review', status: 'pre_rule_comment_window', complianceImpact: false },
  enforcement: { tier: 'review', status: 'enforcement_action' },
  guidance: { tier: 'review', status: 'guidance' },
  other: { tier: 'fyi', status: 'notices' },
};

function emptyState() {
  return { config: { watchlist: [], feeds: [] }, sources: {}, runs: [], items: [] };
}

export function createRegulatoryWatch({ dataDir, assertOutbound, fetchImpl, ingestOriginal } = {}) {
  if (typeof dataDir !== 'string' || !dataDir) throw Error('regwatch_data_dir_required');
  const statePath = join(dataDir, STATE_FILE);
  const aborts = new Set();

  const readState = () => {
    try {
      const state = JSON.parse(readFileSync(statePath, 'utf8'));
      return { ...emptyState(), ...state, config: { ...emptyState().config, ...(state.config ?? {}) } };
    } catch {
      return emptyState();
    }
  };
  const writeState = state => {
    mkdirSync(dirname(statePath), { recursive: true });
    const tmp = statePath + '.tmp'; // 先写临时名再换名，避免半截状态
    writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
    renameSync(tmp, statePath);
  };

  const doFetch = typeof fetchImpl === 'function' ? fetchImpl : (url, options) => fetch(url, options);

  async function fetchFeed(feed, signal, since) {
    if (typeof assertOutbound === 'function') assertOutbound('regulatory-feed');
    if (feed.format !== 'json') throw Error(`feed_format_unsupported: ${feed.id}（执行器仅支持 json 结构化 feed；RSS/HTML 源走 legal_research skill 人工核对面）`);
    const url = new URL(feed.url);
    // 游标即增量窗口：声明了 sinceParam 的源按上次成功游标续拉（失败源游标
    // 未前移 → 下次 run 自动补漏）
    if (typeof feed.sinceParam === 'string' && feed.sinceParam && since) url.searchParams.set(feed.sinceParam, since);
    const response = await doFetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(FEED_TIMEOUT_MS)].filter(Boolean)), redirect: 'error' });
    if (!response.ok) throw Error(`feed_http_${response.status}`);
    const text = await response.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw Error('feed_payload_not_json');
    }
    const items = Array.isArray(parsed?.items) ? parsed.items : null;
    if (!items) throw Error('feed_payload_missing_items');
    return items;
  }

  const normalize = value => String(value ?? '').toLowerCase().replace(/[\s\p{P}]+/gu, '');
  const itemKey = item => (typeof item.docId === 'string' && item.docId.trim() ? 'doc:' + item.docId.trim() : 'title:' + normalize(item.title));

  /** 首次配置：新源真实探测并保存 checkedAt；失败源保持候选（checkedAt 缺失=NOT_RUN）。 */
  async function configure({ watchlist, feeds } = {}) {
    const state = readState();
    if (Array.isArray(watchlist)) state.config.watchlist = watchlist;
    if (Array.isArray(feeds)) {
      const known = new Map(state.config.feeds.map(feed => [feed.id, feed]));
      for (const feed of feeds) {
        if (typeof feed?.id !== 'string' || !feed.id || typeof feed?.url !== 'string' || !feed.url) throw Error('feed_config_invalid');
        const prior = known.get(feed.id);
        const entry = { ...prior, ...feed, jurisdictions: Array.isArray(feed.jurisdictions) ? feed.jurisdictions : prior?.jurisdictions ?? [],
          scope: ['primary', 'secondary', 'manual'].includes(feed.scope) ? feed.scope : 'primary' };
        if (!prior?.checkedAt) {
          try {
            await fetchFeed(entry, undefined);
            entry.checkedAt = new Date().toISOString();
            entry.probeError = undefined;
          } catch (error) {
            entry.checkedAt = prior?.checkedAt ?? null;
            entry.probeError = String(error?.message ?? error);
          }
        }
        known.set(feed.id, entry);
      }
      state.config.feeds = [...known.values()];
    }
    writeState(state);
    return { ok: true, config: state.config };
  }

  /**
   * 人控跑批：逐源抓取→去重合并→游标推进（仅成功源）。同日多 run 追加不覆盖。
   * @param {{manual:true, caseId?:string}} input
   */
  async function runWatchBatch(input = {}) {
    if (input.manual !== true) throw Error('regwatch_manual_required: 人控跑批须显式 manual:true（无自动调度器）');
    const state = readState();
    const runId = 'run-' + new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14) + '-' + createHash('sha256').update(String(Math.random())).digest('hex').slice(0, 6);
    const run = { runId, startedAt: new Date().toISOString(), manual: true, caseId: typeof input.caseId === 'string' ? input.caseId : null, results: [] };
    const controller = new AbortController();
    aborts.add(controller);
    try {
      for (const feed of state.config.feeds) {
        const source = state.sources[feed.id] ?? (state.sources[feed.id] = { cursor: null, lastRunAt: null, lastStatus: null });
        const result = { feedId: feed.id, newItems: 0, totalItems: 0 };
        try {
          const feedItems = await fetchFeed(feed, controller.signal, source.cursor);
          result.totalItems = feedItems.length;
          if (feedItems.length === 0) {
            // 空返回：成功抓取但零条目（与失败、与完整无新增分开记录；游标不前移也无漏可补）
            source.lastStatus = 'empty';
            result.status = 'empty';
          } else {
            for (const raw of feedItems) {
              if (typeof raw?.title !== 'string' || !raw.title) throw Error('feed_item_invalid');
              const key = itemKey(raw);
              const type = MATERIALITY[raw.type] ? raw.type : 'other';
              const profile = MATERIALITY[type];
              const feedSource = { feedId: feed.id, feedName: feed.name ?? feed.id, scope: feed.scope, url: raw.url ?? feed.url, publishedAt: raw.publishedAt ?? null };
              // 同动作一手+二手去重合并：已有条目 → 并成第二来源（保两个来源不重复计）
              const existing = state.items.find(row => row.key === key);
              if (existing) {
                if (!existing.sources.some(row => row.url === feedSource.url)) existing.sources.push(feedSource);
                // 一手后到：补确定状态并清二手/人工待溯源标记
                if ((existing.status === 'unverified_secondary' || existing.status === 'unverified_manual') && feed.scope === 'primary') {
                  existing.status = profile.status;
                  existing.complianceImpact = profile.complianceImpact ?? true;
                  existing.primaryTrace = undefined;
                }
                continue;
              }
              const item = {
                key, id: 'reg-' + createHash('sha256').update(key).digest('hex').slice(0, 12), type,
                title: raw.title, url: feedSource.url,
                publishedAt: feedSource.publishedAt, eventDate: raw.eventDate ?? null,
                docId: typeof raw.docId === 'string' ? raw.docId : null,
                tier: profile.tier, status: profile.status,
                complianceImpact: profile.complianceImpact ?? true,
                commentDeadline: raw.commentDeadline ?? null,
                firstSeenAt: new Date().toISOString(),
                firstFeedScope: feed.scope,
                sources: [feedSource],
              };
              // 二手/人工来源：未溯源一手前不给确定规则状态，不标生效
              if (feed.scope === 'secondary' || feed.scope === 'manual') {
                item.status = feed.scope === 'manual' ? 'unverified_manual' : 'unverified_secondary';
                item.complianceImpact = false;
                item.primaryTrace = feed.scope === 'manual'
                  ? '人工提供条目：核对发布机关原文后才能给确定规则状态'
                  : '待溯源一手来源（到发布机关原文核对）后才能给确定规则状态';
              }
              state.items.push(item);
              result.newItems += 1;
              // 原文入 KS 原 source 库去重（回调；缺回调=仅入册，具名不冒充已入档）
              if (typeof ingestOriginal === 'function' && run.caseId) {
                try {
                  const ingested = await ingestOriginal({
                    caseId: run.caseId, documentId: item.id, filename: item.id + '.txt',
                    content: Buffer.from(JSON.stringify({ title: item.title, url: item.url, publishedAt: item.publishedAt, eventDate: item.eventDate, type: item.type, status: item.status, sources: item.sources }, null, 2), 'utf8').toString('base64'),
                  });
                  item.ingested = Boolean(ingested?.ok);
                  item.ingestReason = ingested?.ok ? undefined : String(ingested?.reason ?? 'ingest_failed');
                } catch (error) {
                  item.ingested = false;
                  item.ingestReason = String(error?.message ?? error);
                }
              } else {
                item.ingested = false;
                item.ingestReason = run.caseId ? 'ingest_unconfigured' : 'case_required_for_ingest';
              }
            }
            // 只有成功抓取的源前移 cursor（空返回不前移：下次恢复仍可补漏）
            const latest = feedItems.map(item => item.publishedAt).filter(Boolean).sort().at(-1);
            source.cursor = latest ?? source.cursor;
            source.lastStatus = 'ok';
            result.status = 'ok';
            result.cursor = source.cursor;
          }
        } catch (error) {
          source.lastStatus = 'failed';
          source.lastError = String(error?.message ?? error);
          result.status = 'failed';
          result.error = source.lastError;
        }
        source.lastRunAt = new Date().toISOString();
        if (result.status === 'ok' && result.newItems === 0 && result.totalItems > 0) result.status = 'ok_no_new';
        run.results.push(result);
      }
    } finally {
      aborts.delete(controller);
    }
    state.runs.push(run);
    // 覆盖检查随 run 一起记录（watchlist 地区/机构 vs 已配置源）
    run.coverage = coverageGaps(state);
    writeState(state);
    return { ok: true, run, report: buildReport(state) };
  }

  /** watchlist 地区/机构 vs 已配置源 → 缺口清单（不把单一免费源当全世界覆盖）。 */
  function coverageGaps(state) {
    const configured = new Set(state.config.feeds.filter(feed => feed.checkedAt).flatMap(feed => feed.jurisdictions ?? []));
    const candidates = new Set(state.config.feeds.filter(feed => !feed.checkedAt).flatMap(feed => feed.jurisdictions ?? []));
    const gaps = [];
    for (const watch of state.config.watchlist) {
      const region = typeof watch === 'string' ? watch : watch.region;
      const regulators = typeof watch === 'string' ? [] : watch.regulators ?? [];
      const targets = regulators.length ? regulators : [region];
      for (const target of targets) {
        if (!configured.has(target)) gaps.push({ target, region, status: candidates.has(target) ? 'candidate_unverified' : 'no_source', note: candidates.has(target) ? '已配置但未探测成功（NOT_RUN）' : 'watchlist 有该项但无已核源——不默认免费源即全世界覆盖' });
      }
    }
    return gaps;
  }

  /** 报告：runs 追加历史 + items + 每源游标（同日多 run 全保留）。 */
  function report() {
    return { ok: true, ...buildReport(readState()) };
  }

  function buildReport(state) {
    return {
      runs: state.runs, sources: state.sources, items: state.items,
      coverage: { gaps: coverageGaps(state), untestedFeeds: state.config.feeds.filter(feed => !feed.checkedAt).map(feed => ({ id: feed.id, status: 'NOT_RUN', note: '源 URL 未真实探测' })) },
      note: '无新增不推案件；ANPR/RFI 仅评论待办不记已生效合规义务；二手未溯源不标生效。',
    };
  }

  /** 覆盖缺口面（/coverage 路由）。 */
  function coverage() {
    const state = readState();
    return { ok: true, coverage: { gaps: coverageGaps(state), untestedFeeds: state.config.feeds.filter(feed => !feed.checkedAt).map(feed => ({ id: feed.id, status: 'NOT_RUN', note: '源 URL 未真实探测' })), configured: state.config.feeds.map(feed => ({ id: feed.id, scope: feed.scope, jurisdictions: feed.jurisdictions ?? [], checkedAt: feed.checkedAt ?? null, probeError: feed.probeError ?? null })) } };
  }

  /** 退役：中止在途抓取（无定时器/常驻句柄）。 */
  function close() {
    for (const controller of aborts) controller.abort();
    aborts.clear();
  }

  return { configure, runWatchBatch, report, coverage, close };
}
