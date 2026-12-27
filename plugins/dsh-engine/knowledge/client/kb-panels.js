/**
 * Standalone collapsible panels: CapsulePanel, SnapshotPanel, WatchPanel, BrandingPanel.
 */
import React, { useEffect, useState } from 'react';
import catalogJson from '../assets/ai-law-catalog.json';
import { api as defaultApi, C, h } from './kb-shared.js';

const WATCH_STATUS_TEXT = {
  ok: '成功', ok_no_new: '成功·无新增', empty: '空返回', failed: '失败', final_rule: '已生效规则',
  proposed_comment_window: '提案·评论期', pre_rule_comment_window: '预规则·评论待办（无已生效义务）',
  enforcement_action: '执法行动', guidance: '指引', notices: '通知',
  unverified_secondary: '二手未溯源·不标生效', unverified_manual: '人工提供·未核不标生效',
};

export function CapsulePanel({ results }) {
  const [selected, choose] = useState([]), [compiled, save] = useState(null), [verified, showCheck] = useState(null);
  const [receipts, list] = useState([]), [receipt, show] = useState(null), [busy, working] = useState(false);
  const [error, report] = useState(''), [binding, bind] = useState({ threadId: '', turnId: '', outcome: '' });
  const hits = results?.results ?? [];
  const capsule = compiled?.capsule;
  useEffect(() => { choose([]); save(null); showCheck(null); }, [results]);
  const run = async (action) => { working(true); report(''); try { await action(); } catch (e) { report(e.message); } finally { working(false); } };
  const button = (lbl, fn, disabled = false) => h('button', { type: 'button', disabled: busy || disabled, onClick: () => run(fn) }, lbl);
  const refresh = async () => list((await defaultApi('/receipts/list')).receipts);
  const status = (v) => (v?.record_valid ? '记录有效' : v?.stale ? '来源已变化' : '未通过 · ' + (v?.reasons || []).join('、'));
  return h('details', { style: { padding: 8, overflowWrap: 'anywhere' } },
    h('summary', null, '受控上下文（Capsule）'),
    h('p', null, '仅使用选中页面。最多 12 项、正文 12000 字，保留来源版本。知识页为待核摘要。'),
    !hits.length && h('p', null, '请先检索，再选择来源。'),
    ...hits.map((hit) => h('label', { key: hit.path, style: { display: 'block' } },
      h('input', { type: 'checkbox', disabled: busy, checked: selected.includes(hit.path), onChange: (e) => { choose(e.target.checked ? [...selected, hit.path] : selected.filter((p) => p !== hit.path)); save(null); showCheck(null); } }),
      hit.title || hit.path)),
    button('编译所选来源', async () => { showCheck(null); save(null); save(await defaultApi('/capsules/compile', { wiki_id: results.wiki_id, sources: selected })); }, !selected.length),
    compiled && h('div', null,
      h('p', null, `选入 ${capsule.counts.items} 项 · 正文 ${capsule.counts.chars} 字 · 估算 ${capsule.counts.tokens} tokens`),
      h('code', null, capsule.digest),
      ...compiled.gaps.map((g, i) => h('p', { key: i }, g.path + ' · ' + g.reason)),
      ...capsule.items.map((row) => h('details', { key: row.source_ref.path }, h('summary', null, row.source_ref.path), h('p', null, row.text), h('code', null, row.source_ref.revision))),
      button('复验来源', async () => showCheck(await defaultApi('/capsules/verify', { capsule })), !capsule.items.length),
      verified && h('p', { role: 'status' }, status(verified)),
      verified?.record_valid && h('details', null, h('summary', null, '关联实际运行回执'),
        h('p', null, '按回合核对状态。输出内容只保存摘要，关联不证明模型曾使用全部页面。'),
        ...Object.entries({ threadId: '会话编号', turnId: '回合编号', outcome: '输出内容' }).map(([key, lbl]) => h('label', { key, style: { display: 'block' } }, lbl,
          h(key === 'outcome' ? 'textarea' : 'input', { value: binding[key], onChange: (e) => bind({ ...binding, [key]: e.target.value }) }))),
        button('登记回执', async () => { const row = await defaultApi('/receipts/register', { capsule, ...binding }); bind({ ...binding, outcome: '' }); await refresh(); show(await defaultApi('/receipts/show', { id: row.id })); }, Object.values(binding).some((v) => !v.trim())))),
    h('div', null, button('读取回执', refresh)),
    ...receipts.map((r) => h('div', { key: r.id }, button(r.created_at + ' · ' + r.turn_id, async () => { show(null); show(await defaultApi('/receipts/show', { id: r.id })); }))),
    receipt && h('div', null, h('p', null, status(receipt) + ' · 实际回合 ' + (receipt.turn?.status || '未知')),
      h('p', null, receipt.current_source_stale ? '当前来源已变化' : '以复验时的来源为准'),
      h('code', null, receipt.outcomeDigest), button('复验回执', async () => show(await defaultApi('/receipts/verify', { id: receipt.id })))),
    error && h('p', { role: 'alert' }, error));
}

export function SnapshotPanel({ api }) {
  const [state, setState] = useState(null), [paths, setPaths] = useState({}), [busy, working] = useState(false);
  const [error, report] = useState(''), [outcome, showOutcome] = useState(null);
  const stateOf = (id) => state?.items?.find((it) => it.source?.id === id || it.id === id) || { check: 'unverified', display: '不可引用 · 快照未核（NOT_RUN）' };
  const refresh = async () => setState(await api('/legal-snapshot/catalog'));
  useEffect(() => { refresh().catch((e) => report(e.message)); }, []);
  const run = (fn) => async () => { working(true); report(''); try { showOutcome(await fn()); await refresh(); } catch (e) { report(e.message); } finally { working(false); } };
  const checkColor = (chk) => ({ verified: '可引用', self_authored: '自写·可用', disabled: '已停用', mismatch: '失配·不可引用', unverified: '未核·不可引用' }[chk] || chk);
  const items = [
    ...catalogJson.cases.map((item) => ({ kind: 'case', item, state: stateOf(item.source?.id) })),
    ...catalogJson.laws.map((item) => ({ kind: 'law', item, state: stateOf(item.source?.id) })),
    ...catalogJson.templates.map((item) => ({ kind: 'template', item, state: stateOf(item.id) })),
  ];
  return h('details', { 'data-kb-snapshot-panel': '', style: { padding: 8, overflowWrap: 'anywhere' } },
    h('summary', null, '来源绑定案例集（AI 法律工作台 · 事实索引）'),
    h('p', null, '快照正文不随包分发（来源无许可）：由本机授权副本逐件导入并按字节摘要校验；缺件/失配项不可引用。法条现行性不随本页断言。'),
    h('div', null, h('button', { type: 'button', disabled: busy, onClick: run(() => refresh()) }, '刷新核验状态')),
    h('div', null,
      h('p', { style: { fontSize: 11, color: C.muted } }, `目录 ${catalogJson.version} · 核对日 ${catalogJson.reviewed_at} · 条目 ${items.length}`),
      ...items.map(({ kind, item, state: st }) => h('details', { key: item.id, 'data-kb-catalog-item': item.id, style: { padding: '2px 0' } },
        h('summary', null, (kind === 'case' ? '案例 ' : kind === 'law' ? '法条卡 ' : '模板 ') + item.title + ' · ' + checkColor(st.check)),
        item.source ? h('div', { style: { fontSize: 11, color: C.muted } },
          h('div', null, '来源 ' + item.source.id + ' · ' + item.source.url),
          h('div', null, `采集 ${item.source.retrieved_at} · 类型 ${item.source.type} · sha256 ${String(item.source.sha256).slice(0, 16)}…`),
          item.summaryKind ? h('div', null, '摘要类别 ' + item.summaryKind) : item.kind ? h('div', null, '模板类型 ' + item.kind) : null,
          h('div', { role: 'status' }, st.display),
          h('div', { style: { display: 'flex', gap: 4, paddingTop: 4 } },
            h('input', { 'aria-label': '快照路径 ' + item.source.id, placeholder: '本机授权快照路径', value: paths[item.source.id] || '', onChange: (e) => setPaths({ ...paths, [item.source.id]: e.target.value }), style: { flex: 1, minWidth: 0 } }),
            h('button', { type: 'button', disabled: busy || !paths[item.source.id], onClick: run(() => api('/legal-snapshot/import', { sourceId: item.source.id, snapshotPath: paths[item.source.id] })) }, '导入校验'),
            h('button', { type: 'button', disabled: busy, onClick: run(() => api('/legal-snapshot/import', { sourceId: item.source.id, disable: st.check !== 'disabled', reason: '人工停用' })) }, st.check === 'disabled' ? '恢复' : '停用')))
          : h('div', { style: { fontSize: 11, color: C.muted } }, (st.display || '自写模板 · 可用（不依赖外部快照）') + ' · 无来源绑定（自写模板）'),
        item.boundary ? h('div', { style: { fontSize: 11, color: C.muted, paddingTop: 2 } }, item.boundary) : null)),
      outcome ? h('p', { role: 'status', 'data-kb-snapshot-outcome': outcome.check || outcome.ok }, outcome.ok ? (`校验通过：${outcome.sourceId} · ${outcome.articles} 条${outcome.duplicates?.length ? ' · 重复条 ' + outcome.duplicates.join('、') : ''}${outcome.unsupported?.length ? ' · 不支持 ' + outcome.unsupported.map((u) => u.label).join('、') : ''}`) : `${outcome.display}（${outcome.check || ''}）`) : null),
    error ? h('p', { role: 'alert' }, error) : null);
}

export function WatchPanel({ api }) {
  const [report, setReport] = useState(null), [coverage, setCoverage] = useState(null), [caseId, setCaseId] = useState('');
  const [configText, setConfigText] = useState(''), [busy, working] = useState(false), [error, reportError] = useState('');
  const refresh = async () => {
    const [rep, cov] = await Promise.all([api('/regulatory-watch/report', {}), api('/regulatory-watch/coverage', {})]);
    setReport(rep); setCoverage(cov);
  };
  useEffect(() => { refresh().catch((e) => reportError(e.message)); }, []);
  const run = (fn) => async () => { working(true); reportError(''); try { await fn(); await refresh(); } catch (e) { reportError(e.message); } finally { working(false); } };
  const statusText = (s) => WATCH_STATUS_TEXT[s] || s;
  const statusStyle = (s) => ({ color: s === 'failed' ? C.danger : s === 'unverified_secondary' || s === 'unverified_manual' ? 'var(--ds-warning, #b8860b)' : C.muted });
  return h('details', { 'data-kb-watch-panel': '', style: { padding: 8, overflowWrap: 'anywhere' } },
    h('summary', null, '法规增量（监管 watch · 人控跑批）'),
    h('p', null, '配置/游标/报告存本机知识数据目录；原文入本案 source 库去重；每次运行都人工触发，无自动调度。'),
    h('div', { style: { display: 'flex', gap: 4, flexWrap: 'wrap' } },
      h('input', { 'aria-label': '监管跑批案件编号', placeholder: '案件编号（新条目原文入档）', value: caseId, onChange: (e) => setCaseId(e.target.value), style: { flex: 1, minWidth: 120 } }),
      h('button', { type: 'button', 'data-kb-watch-run': '', disabled: busy, onClick: run(() => api('/regulatory-watch/run', { manual: true, caseId: caseId.trim() || undefined })) }, '立即跑批'),
      h('button', { type: 'button', disabled: busy, onClick: run(refresh) }, '刷新')),
    coverage ? h('div', { 'data-kb-watch-coverage': '', style: { fontSize: 11, color: C.muted, paddingTop: 4 } },
      `覆盖：已核源 ${coverage.coverage.configured.filter((f) => f.checkedAt).length}/${coverage.coverage.configured.length}`,
      coverage.coverage.gaps.length ? h('div', { style: { color: C.danger } }, '缺口（不显示全覆盖）：' + coverage.coverage.gaps.map((g) => `${g.target}（${g.note}）`).join('；')) : null,
      coverage.coverage.untestedFeeds.length ? h('div', null, '未探测源（NOT_RUN）：' + coverage.coverage.untestedFeeds.map((f) => f.id).join('、')) : null) : null,
    report ? h('div', { 'data-kb-watch-report': '', style: { paddingTop: 4 } },
      h('p', { style: { fontSize: 11, color: C.muted } }, `运行 ${report.runs?.length ?? 0} 次（同日追加不覆盖） · 条目 ${report.items?.length ?? 0}`),
      ...(report.runs ?? []).slice(-3).reverse().map((r) => h('div', { key: r.runId, style: { fontSize: 11 } }, h('strong', null, r.startedAt), ' ', r.results.map((x) => `${x.feedId}=${statusText(x.status)}${x.newItems ? `（新 ${x.newItems}）` : ''}`).join(' · '), r.coverage?.length ? ' · 缺口 ' + r.coverage.length : null)),
      ...(report.items ?? []).slice().reverse().map((item) => h('details', { key: item.id, 'data-kb-watch-item': item.type, style: { padding: '2px 0' } },
        h('summary', { style: statusStyle(item.status) }, item.title + ' · ' + statusText(item.status)),
        h('div', { style: { fontSize: 11, color: C.muted } },
          `类型 ${item.type} · 档 ${item.tier}${item.eventDate ? ' · 事件日 ' + item.eventDate : ''}${item.publishedAt ? ' · 发布 ' + item.publishedAt : ''}`,
          item.commentDeadline ? h('div', null, `评论截止 ${item.commentDeadline}（评论待办，非已生效合规义务）`) : null,
          item.primaryTrace ? h('div', { style: { color: '#f8c43c' } }, item.primaryTrace) : null,
          h('div', null, `来源（${item.sources.length}，一手/二手/人工分列）：` + item.sources.map((s) => (s.scope === 'secondary' ? '[二手]' : s.scope === 'manual' ? '[人工]' : '[一手]') + s.feedName).join('、')),
          item.ingested === false ? h('div', null, `原文入档：未入（${item.ingestReason || '未配置'}）`) : item.ingested ? h('div', null, '原文已入本案 source 库') : null)))) : null,
    h('details', { style: { paddingTop: 4 } }, h('summary', null, '配置 watchlist 与源（JSON）'),
      h('textarea', { 'aria-label': '监管配置 JSON', rows: 5, value: configText, onChange: (e) => setConfigText(e.target.value), style: { width: '100%' }, placeholder: '{"watchlist":[{"region":"US-federal","regulators":["federal-register"]}],"feeds":[{"id":"fr","url":"https://...","format":"json","sinceParam":"since","jurisdictions":["US-federal"],"scope":"primary"}]}' }),
      h('button', { type: 'button', disabled: busy || !configText.trim(), onClick: run(async () => { const p = JSON.parse(configText); await api('/regulatory-watch/run', { configure: true, watchlist: p.watchlist, feeds: p.feeds }); }) }, '保存并真实探测（新源记 checkedAt）')),
    error ? h('p', { role: 'alert' }, error) : null);
}

function BrandingBody({ wikiId, st, adopt, setAdopt, onLoad, onRun, onAccept }) {
  const status = st.status || {}, state = status.branding_state || {}, local = status.local_icon || state.local_icon || null, ai = state.ai || null;
  return h('section', { 'data-kb-branding': '', style: { paddingBottom: 10, borderBottom: '1px solid ' + C.borderSoft, display: 'flex', flexDirection: 'column', gap: 6 } },
    h('div', { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, '语料库品牌 · ' + (status.name || wikiId)),
    h('div', { 'data-kb-branding-icon': '', style: { display: 'flex', gap: 10, alignItems: 'center' } },
      status.icon_data_url ? h('img', { src: status.icon_data_url, alt: '语料库图标', width: 56, height: 56, style: { borderRadius: 8, border: '1px solid ' + C.borderSoft } })
        : local?.initials ? h('span', { 'data-kb-branding-initials': '', style: { width: 56, height: 56, borderRadius: 8, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: local.color || '#2563EB', color: '#fff', fontWeight: 700 } }, local.initials) : null,
      h('div', { style: { fontSize: 11, color: C.muted } },
        h('div', null, '当前图标来源：' + (state.source === 'ai' ? 'AI 美化' : state.source === 'manual' ? '手工更换' : '本地确定性图标（无联网/无 key 可用）')),
        local?.initials ? h('div', { 'data-kb-branding-local-meta': '' }, `本地图标首字：${local.initials} · 色 ${local.color}`) : null,
        ai ? h('div', { 'data-kb-branding-ai-status': ai.status || '' }, `AI 状态：${ai.status === 'ok' ? '成功' : ai.status === 'cancelled' ? '已取消' : '失败'}${ai.code ? `（${ai.code}）` : ''}`) : null)),
    h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
      h('button', { type: 'button', 'data-kb-branding-run': '', disabled: st.busy, onClick: () => onRun({ mode: 'ai' }, 'AI 美化') }, st.busy ? (st.progress || '处理中…') : 'AI 美化（当前配置）'),
      h('button', { type: 'button', disabled: st.busy, onClick: () => onRun({ mode: 'manual', icon_ref: 'manual:local-logo' }, '手工更换图标') }, '手工换 logo'),
      h('button', { type: 'button', disabled: st.busy, onClick: onLoad }, '刷新品牌状态')),
    st.progress ? h('div', { role: 'status', 'data-kb-branding-progress': '', style: { fontSize: 11, color: C.muted } }, `进行中：${st.progress}（服务来源：${state.source === 'ai' ? 'AI 图像服务' : '本地 Pillow monogram'}）`) : null,
    st.error ? h('div', { role: 'alert', 'data-kb-branding-error': '', style: { fontSize: 11, color: C.danger, wordBreak: 'break-all' } }, st.error) : null,
    st.notice ? h('div', { role: 'status', style: { fontSize: 11, color: C.muted } }, st.notice) : null,
    h('div', { 'data-kb-branding-readme': '', style: { fontSize: 11, color: C.muted } },
      h('div', { style: { fontWeight: 600, color: C.ink } }, 'README 候选（人工采纳才写入库说明）'),
      h('textarea', { 'aria-label': 'README 候选', value: adopt.text, rows: 4, style: { width: '100%', fontSize: 11.5 }, onChange: (e) => setAdopt({ text: e.target.value, editing: true }) }),
      h('div', { style: { display: 'flex', gap: 6, marginTop: 4 } },
        h('button', { type: 'button', 'data-kb-branding-accept': '', disabled: st.busy || !adopt.text.trim(), onClick: () => onAccept('accept') }, '采纳说明候选'),
        h('button', { type: 'button', 'data-kb-branding-discard': '', disabled: st.busy, onClick: () => onAccept('discard') }, '放弃候选'),
        h('button', { type: 'button', disabled: st.busy, onClick: () => onRun({ mode: 'readme' }, '重生成说明候选') }, '重生成说明候选'))));
}

export function BrandingPanel({ api, wikiId }) {
  const [st, setSt] = useState({ loading: true, status: null, error: '', notice: '', busy: false, progress: '' });
  const [adopt, setAdopt] = useState({ text: '', editing: false });
  const load = () => {
    if (!wikiId) return Promise.resolve();
    setSt((s) => ({ ...s, loading: true, error: '' }));
    return api('/branding/status', { wiki_id: wikiId }).then((data) => {
      setSt((s) => ({ ...s, loading: false, status: data, error: '' }));
      if (data?.readme_candidate && !adopt.editing) setAdopt({ text: data.readme_candidate, editing: false });
    }, (err) => setSt((s) => ({ ...s, loading: false, error: String(err?.message || err) })));
  };
  useEffect(() => { setSt((s) => ({ ...s, status: null, notice: '', error: '' })); setAdopt({ text: '', editing: false }); load(); }, [wikiId]);
  const runBranding = (body, label) => {
    setSt((s) => ({ ...s, busy: true, error: '', notice: '', progress: label }));
    return api('/branding/run', { wiki_id: wikiId, ...body }).then((data) => {
      if (data?.ok === false) { setSt((s) => ({ ...s, busy: false, progress: '', error: `${data.code || 'branding_failed'}：${data.error || ''}`, notice: 'AI 美化失败，原库与本地图标保持不变' })); return null; }
      setSt((s) => ({ ...s, busy: false, progress: '', notice: `品牌已更新（${label}）` }));
      return load();
    }, (err) => setSt((s) => ({ ...s, busy: false, progress: '', error: String(err?.message || err) })));
  };
  const acceptReadme = (action) => {
    setSt((s) => ({ ...s, busy: true, error: '', notice: '' }));
    return api('/branding/accept-readme', { wiki_id: wikiId, action, text: action === 'accept' ? adopt.text : undefined }).then((data) => {
      if (data?.ok === false) { setSt((s) => ({ ...s, busy: false, error: `${data.code || 'branding_accept_failed'}：${data.error || ''}` })); return; }
      setSt((s) => ({ ...s, busy: false, notice: action === 'accept' ? '说明候选已采纳为库说明' : '说明候选已放弃' }));
      return load();
    }, (err) => setSt((s) => ({ ...s, busy: false, error: String(err?.message || err) })));
  };
  if (!wikiId) return h('section', { 'data-kb-branding': '', style: { paddingBottom: 8, fontSize: 11.5, color: C.muted } }, '知识库尚未建立：上传文件或刷新后即可生成本地图标与说明候选。');
  return h(BrandingBody, { wikiId, st, adopt, setAdopt, onLoad: load, onRun: runBranding, onAccept: acceptReadme });
}
