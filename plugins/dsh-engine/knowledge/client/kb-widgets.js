/**
 * Patrol, search feedback, vote block, and P12-W20 library/lineage/article widgets.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, C, h } from './kb-shared.js';

const patrolBudgetLine = (budgets) => (!budgets ? '' : ['sources', 'hits', 'chars', 'hops', 'draftSteps']
  .map((k) => (budgets[k] ? `${k} ${budgets[k].used}/${budgets[k].limit}${budgets[k].truncated ? '（截断）' : ''}` : '')).filter(Boolean).join(' · '));

function copyDraftText(draftText) {
  const dsGui = (typeof window !== 'undefined' && window.dsGui) ? window.dsGui : null;
  if (dsGui && typeof dsGui.clipboardWriteText === 'function') { dsGui.clipboardWriteText(draftText); return; }
  try { navigator.clipboard.writeText(draftText); } catch { /* noop */ }
}

export function renderPatrolPanel(patrol) {
  const result = patrol && patrol.result;
  if (!result) return null;
  const gaps = result.gaps || {};
  const gapGroups = [
    { key: 'emptySearch', label: '空检索', items: gaps.emptySearch || [], fmt: (g) => '查询「' + g.query + '」无命中' },
    { key: 'missingSources', label: '缺来源页', items: gaps.missingSources || [], fmt: (g) => (g.title || g.path) + '（' + g.path + '）' },
    { key: 'unresolvedLinks', label: '未解析链接', items: gaps.unresolvedLinks || [], fmt: (g) => '[[' + g.target + ']] ← ' + g.from },
    { key: 'orphanCandidates', label: '孤立候选（报告范围内）', items: gaps.orphanCandidates || [], fmt: (g) => (g.title || g.path) + '（' + g.path + '）' },
    { key: 'missingRawFiles', label: '声明的原文缺失', items: gaps.missingRawFiles || [], fmt: (g) => g.filename },
  ];
  const needsReview = (result.conflicts && result.conflicts.needsReview) || [];
  const draftSteps = result.draftSteps || [];
  const draftText = draftSteps.map((s) => `- ${s.instruction} :: ${s.standard}  （来源：${s.source.path}）`).join('\n');
  const lineStyle = { fontSize: 11.5, color: C.ink, wordBreak: 'break-all' };
  return h('div', { 'data-kb-patrol-panel': '', style: { display: 'flex', flexDirection: 'column', gap: 6, padding: '6px 2px' } },
    h('div', { style: { fontSize: 11, color: C.muted } }, '预算：' + patrolBudgetLine(result.budgets)),
    (result.degradedPaths || []).length > 0 && h('div', { 'data-kb-patrol-degraded': '', style: { fontSize: 11, color: C.danger, wordBreak: 'break-all' } }, '读取失败：' + result.degradedPaths.map((d) => d.path).join('、')),
    h('div', { 'data-kb-patrol-results': '', style: { display: 'flex', flexDirection: 'column', gap: 3 } },
      h('div', { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, '结果与预算（' + (result.results || []).length + ' 条）'),
      (result.results || []).map((r, i) => h('div', { key: 'pr' + i, style: lineStyle }, (r.truncated ? '【已截断】' : '') + (r.title || r.path) + ' · ' + r.chars + ' 字符 · 来源 ' + ((r.sources || []).length) + ' 个'))),
    h('div', { 'data-kb-patrol-conflicts': '', style: { display: 'flex', flexDirection: 'column', gap: 3 } },
      h('div', { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, '待复核关系（' + needsReview.length + '）'),
      needsReview.length === 0 ? h('div', { style: { fontSize: 11, color: C.muted } }, '无待复核关系。') : null,
      needsReview.map((c, i) => h('div', { key: 'pc' + i, 'data-kb-patrol-needs-review': '', style: lineStyle }, '【needs_review】' + c.relation + '：' + c.source.path + ' ⇄ ' + c.target.path + '（两条证据并列，待人工复核）'))),
    h('div', { 'data-kb-patrol-gaps': '', style: { display: 'flex', flexDirection: 'column', gap: 3 } },
      h('div', { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, '缺口'),
      gapGroups.map((g) => (g.items.length === 0 ? null : h('div', { key: g.key, 'data-kb-patrol-gap': g.key, style: lineStyle }, g.label + '（' + g.items.length + '）：' + g.items.map(g.fmt).join('；'))))),
    h('div', { 'data-kb-patrol-drafts': '', style: { display: 'flex', flexDirection: 'column', gap: 3 } },
      h('div', { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, '步骤草稿（' + draftSteps.length + '，仅预览不安装）'),
      draftSteps.length === 0 ? h('div', { style: { fontSize: 11, color: C.muted } }, '未发现显性可核对步骤。') : null,
      draftSteps.map((s, i) => h('div', { key: 'pd' + i, style: lineStyle }, `${i + 1}. ${s.instruction} => ${s.standard}（${s.source.path}）`)),
      draftText ? h('button', { type: 'button', 'data-kb-patrol-copy': '', onClick: () => copyDraftText(draftText), style: { alignSelf: 'flex-start', fontSize: 11, padding: '3px 10px', borderRadius: 8, border: '1px solid ' + C.borderSoft, background: C.card, color: C.ink, cursor: 'pointer' } }, '复制') : null));
}

const FB_FIELDS = [
  ['observation', 'data-kb-feedback-observation', '观察（可选，≤2000 字）'],
  ['missing_knowledge', 'data-kb-feedback-missing-knowledge', '缺的知识（每行一条，可选）'],
  ['missing_sources', 'data-kb-feedback-missing-sources', '缺的来源（每行一条，可选）'],
  ['incorrect_relations', 'data-kb-feedback-incorrect-relations', '不正确的关系（每行一条，可选）'],
  ['budget_failures', 'data-kb-feedback-budget-failures', '预算不足（每行一条，可选）'],
];

export function renderFeedbackButtons(feedback, fbForm, setFbForm, onSubmit, toggling) {
  if (!feedback || !feedback.receiptId) return null;
  const disabled = feedback.busy || feedback.done;
  const taStyle = { fontSize: 11.5, borderRadius: 6, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.ink, padding: '4px 6px', resize: 'vertical' };
  return h('div', { 'data-kb-feedback': '', style: { display: 'flex', flexDirection: 'column', gap: 4, padding: '4px 2px' } },
    h('button', { type: 'button', 'data-kb-feedback-btn': '', disabled, onClick: toggling, style: { alignSelf: 'flex-start', fontSize: 11, padding: '3px 10px', borderRadius: 8, border: '1px solid ' + C.borderSoft, background: C.card, color: disabled ? C.faint : C.ink, cursor: disabled ? 'default' : 'pointer' } }, feedback.done ? '已提交反馈' : '反馈'),
    feedback.duplicate ? h('div', { 'data-kb-feedback-duplicate': '', style: { fontSize: 11, color: C.muted } }, '该回执已提交过反馈，不会重复记录。') : null,
    feedback.error ? h('div', { 'data-kb-feedback-error': '', style: { fontSize: 11, color: C.danger, wordBreak: 'break-all' } }, feedback.error) : null,
    feedback.open && !feedback.done ? h('div', { 'data-kb-feedback-form': '', style: { display: 'flex', flexDirection: 'column', gap: 4, padding: 6, border: '1px solid ' + C.borderSoft, borderRadius: 8 } },
      h('input', { value: fbForm.outcome, 'data-kb-feedback-outcome': '', onChange: (e) => setFbForm({ ...fbForm, outcome: e.target.value }), placeholder: '结果如何（有帮助/无帮助/部分有帮助…）', style: { height: 26, fontSize: 11.5, borderRadius: 6, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.ink, padding: '0 6px' } }),
      ...FB_FIELDS.map(([key, attr, placeholder]) => h('textarea', { key, value: fbForm[key] || '', [attr]: '', onChange: (e) => setFbForm({ ...fbForm, [key]: e.target.value }), placeholder, rows: 2, style: taStyle })),
      h('button', { type: 'button', 'data-kb-feedback-submit': '', disabled: feedback.busy, onClick: onSubmit, style: { alignSelf: 'flex-start', fontSize: 11, padding: '3px 12px', borderRadius: 8, border: '1px solid ' + C.accent, background: 'color-mix(in srgb, ' + C.accent + ' 12%, transparent)', color: C.accent, cursor: feedback.busy ? 'default' : 'pointer' } }, feedback.busy ? '提交中…' : '提交反馈')) : null);
}

export function VoteBlock({ wikiId }) {
  const [sum, setSum] = useState(null), [mine, setMine] = useState(null), [voteBusy, setVoteBusy] = useState(false), [voteError, setVoteError] = useState('');
  const live = useRef(true);
  const refresh = useCallback(() => {
    if (!wikiId) return;
    api('/votes/summary', { wiki_id: wikiId }).then((d) => { if (live.current) setSum({ up: d.up, down: d.down, score: d.score }); }, () => { if (live.current) setSum(null); });
    api('/votes/mine', { wiki_id: wikiId }).then((d) => { if (live.current) setMine(d.vote || null); }, () => { if (live.current) setMine(null); });
  }, [wikiId]);
  useEffect(() => { live.current = true; refresh(); return () => { live.current = false; }; }, [refresh]);
  const cast = useCallback((vote) => {
    if (!wikiId || voteBusy) return;
    setVoteBusy(true); setVoteError('');
    api('/votes', { wiki_id: wikiId, vote }).then(() => { if (live.current) { setVoteBusy(false); refresh(); } },
      (err) => { if (live.current) { setVoteBusy(false); setVoteError(String(err?.message || err)); } });
  }, [wikiId, voteBusy, refresh]);
  if (!wikiId) return null;
  const mineText = mine === 'up' ? '我的票：赞成' : (mine === 'down' ? '我的票：反对' : '未投票');
  const btn = (attr, text, activeColor, active, disabled, onClick) => h('button', {
    type: 'button', [attr]: '', disabled, onClick,
    style: { fontSize: 12, padding: '4px 10px', borderRadius: 8, border: '1px solid ' + (active ? activeColor : C.borderSoft), background: active ? `color-mix(in srgb, ${activeColor} 12%, transparent)` : C.card, color: disabled && !active ? C.faint : (active ? activeColor : C.ink), cursor: disabled ? 'default' : 'pointer' },
  }, text);
  return h('div', { 'data-kb-vote-block': '', style: { display: 'flex', flexDirection: 'column', gap: 4, paddingBottom: 8 } },
    h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
      btn('data-kb-vote-up', '赞成', C.accent, mine === 'up', voteBusy, () => cast('up')),
      btn('data-kb-vote-down', '反对', C.danger, mine === 'down', voteBusy, () => cast('down')),
      btn('data-kb-vote-withdraw', '撤票', C.borderSoft, false, voteBusy || !mine, () => cast('none')),
      h('span', { 'data-kb-vote-mine': '', style: { fontSize: 11, color: C.muted } }, mineText)),
    h('div', { 'data-kb-vote-summary': '', style: { fontSize: 11, color: C.muted } }, sum ? `合计：赞成 ${sum.up} · 反对 ${sum.down} · 得分 ${sum.score}` : '合计：—'),
    h('span', { 'data-kb-vote-disclaimer': '', style: { fontSize: 10.5, color: C.faint } }, '使用反馈，不代表权威或现行有效'),
    voteError ? h('div', { 'data-kb-vote-error': '', style: { fontSize: 11, color: C.danger, wordBreak: 'break-all' } }, voteError) : null);
}

export function renderLibraryManager(props = {}) {
  const { wikiId, wikis = [], categories = [], selectedCats = [], onCreateWiki, onRenameWiki, onToggleCat, onForkWiki } = props;
  const actBtn = (attr, text, disabled, onClick) => h('button', { type: 'button', [attr]: '', disabled, onClick, style: { fontSize: 11, padding: '3px 8px', borderRadius: 7, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.ink, cursor: disabled ? 'default' : 'pointer' } }, text);
  return h('div', { 'data-kb-library-manager': '', style: { display: 'flex', flexDirection: 'column', gap: 6, padding: '6px 8px', border: '1px solid ' + C.borderSoft, borderRadius: 9, background: C.card, marginBottom: 8 } },
    h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 } },
      h('strong', { style: { fontSize: 12, color: C.ink } }, '库管理'),
      wikiId ? h('span', { 'data-kb-wiki-id': wikiId, style: { fontSize: 10.5, color: C.muted } }, 'ID: ' + wikiId) : null),
    categories.length > 0 ? h('div', { 'data-kb-cat-filter': '', style: { display: 'flex', flexWrap: 'wrap', gap: 4 } },
      categories.map((cat) => {
        const active = selectedCats.indexOf(cat.id) >= 0;
        return h('button', {
          key: cat.id, type: 'button', 'data-kb-cat-chip': cat.id, onClick: () => onToggleCat && onToggleCat(cat.id),
          style: { fontSize: 10.5, padding: '2px 7px', borderRadius: 999, border: '1px solid ' + (active ? C.accent : C.borderSoft), background: active ? `color-mix(in srgb, ${C.accent} 14%, transparent)` : 'transparent', color: active ? C.accent : C.muted, cursor: 'pointer' },
        }, cat.name + (cat.wiki_count != null ? ` (${cat.wiki_count})` : ''));
      })) : null,
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 4 } },
      actBtn('data-kb-wiki-create-btn', '新建库', false, onCreateWiki),
      actBtn('data-kb-wiki-rename-btn', '改名（保 ID）', !wikiId, onRenameWiki),
      actBtn('data-kb-wiki-fork-btn', 'Fork 副本', !wikiId, onForkWiki)),
    wikis.length > 0 ? h('div', { 'data-kb-wiki-count': String(wikis.length), style: { fontSize: 10.5, color: C.muted } }, '已载入 ' + wikis.length + ' 个知识库') : null);
}

export function renderLineagePanel(docId, events, onOpenRevision) {
  const list = Array.isArray(events) ? events : [];
  return h('div', { 'data-kb-lineage-panel': docId || '', style: { display: 'flex', flexDirection: 'column', gap: 4, padding: '6px 8px', border: '1px solid ' + C.borderSoft, borderRadius: 9, background: C.card } },
    h('strong', { style: { fontSize: 12, color: C.ink } }, '源版本血统' + (docId ? ' · ' + docId : '')),
    list.length === 0 ? h('div', { style: { fontSize: 11, color: C.muted } }, '暂无血统事件。') : null,
    list.map((ev, i) => h('div', { key: 'ln' + i, 'data-kb-lineage-event': ev.event || 'new', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, fontSize: 11, color: ev.bytesVerified === false ? C.danger : C.ink, borderBottom: '1px solid ' + C.borderSoft, paddingBottom: 3 } },
      h('span', null, `[${ev.event || 'new'}] r${ev.sourceRevision ?? ev.revision ?? '?'} · ${ev.locator || ev.filename || ''} · ${ev.bytesVerified === false ? '链可读、字节未验证' : '字节已验证'}`),
      h('button', { type: 'button', 'data-kb-lineage-open': String(ev.sourceRevision ?? ev.revision ?? ''), onClick: () => onOpenRevision && onOpenRevision(ev), style: { fontSize: 10.5, padding: '2px 6px', borderRadius: 6, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.accent, cursor: 'pointer' } }, '查看原件'))));
}

export function renderArticleEditor(st = {}) {
  const draft = st.draft ?? st.content ?? '';
  const candidates = Array.isArray(st.candidates) ? st.candidates : [];
  const unverifiable = Array.isArray(st.unverifiable) ? st.unverifiable : [];
  return h('div', { 'data-kb-article-editor': '', style: { display: 'flex', flexDirection: 'column', gap: 5, padding: '6px 8px', border: '1px solid ' + C.borderSoft, borderRadius: 9, background: C.card } },
    h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 } },
      h('strong', { style: { fontSize: 12, color: C.ink } }, 'CAML 文章编辑器'),
      st.revision != null ? h('span', { 'data-kb-article-rev': String(st.revision), style: { fontSize: 10.5, color: C.muted } }, 'r' + st.revision) : null),
    st.conflict ? h('div', { 'data-kb-article-conflict': '', role: 'alert', style: { fontSize: 11, color: C.danger } }, `版本冲突（服务端当前 r${st.conflict.currentRevision ?? '?'}），草稿已保留`) : null,
    h('textarea', { 'data-kb-article-input': '', value: draft, rows: 5, onChange: st.onChange || (() => {}), placeholder: '输入 Markdown / {{@cite ...}} 指令（代码围栏内指令跳过不执行）', style: { fontSize: 11.5, borderRadius: 6, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.ink, padding: '5px 7px', resize: 'vertical' } }),
    h('div', { style: { display: 'flex', gap: 6 } },
      h('button', { type: 'button', 'data-kb-article-propose': '', onClick: st.onPropose, style: { fontSize: 11, padding: '3px 9px', borderRadius: 7, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.ink, cursor: 'pointer' } }, '候选引用核对'),
      h('button', { type: 'button', 'data-kb-article-apply': '', onClick: st.onApply, style: { fontSize: 11, padding: '3px 9px', borderRadius: 7, border: '1px solid ' + C.accent, background: `color-mix(in srgb, ${C.accent} 12%, transparent)`, color: C.accent, cursor: 'pointer' } }, 'Apply')),
    candidates.length > 0 ? h('div', { 'data-kb-article-candidates': '', style: { fontSize: 11, color: C.ink } }, candidates.map((c, i) => h('div', { key: 'ac' + i }, `可核引用：${c.filename || c.sourceKey} @r${c.sourceRevision} ${c.locator || ''}`))) : null,
    unverifiable.length > 0 ? h('div', { 'data-kb-article-unverifiable': '', style: { fontSize: 11, color: C.danger } }, unverifiable.map((u, i) => h('div', { key: 'au' + i }, '【未核】' + (u.ref || '无匹配源')))) : null);
}

export function LibraryExtensionsPanel({ wikiId }) {
  const [wikis, setWikis] = useState([]), [cats, setCats] = useState([]), [selCats, setSelCats] = useState([]);
  const [events] = useState([]), [artDraft, setArtDraft] = useState(''), [artRev, setArtRev] = useState(1);
  const [artCand, setArtCand] = useState([]), [artUnv, setArtUnv] = useState([]), [artConf, setArtConf] = useState(null), [msg, setMsg] = useState('');
  const refresh = useCallback(() => {
    api('/wikis/list', { category_ids: selCats }).then((d) => setWikis(d.items || [])).catch(() => {});
    api('/categories/list', {}).then((d) => setCats(d.items || [])).catch(() => {});
  }, [selCats]);
  useEffect(() => { refresh(); }, [refresh]);
  const promptApi = (promptText, endpoint, payloadFn, okMsg) => {
    const name = typeof window !== 'undefined' && window.prompt ? window.prompt(promptText) : '';
    if (!name || !name.trim()) return;
    api(endpoint, payloadFn(name.trim())).then(() => { setMsg(okMsg(name.trim())); refresh(); }).catch((e) => setMsg(String(e.message || e)));
  };
  return h('div', { 'data-kb-p12-w20': '', style: { display: 'flex', flexDirection: 'column', gap: 6, paddingBottom: 8 } },
    renderLibraryManager({
      wikiId, wikis, categories: cats, selectedCats: selCats,
      onToggleCat: (cid) => setSelCats((prev) => (prev.includes(cid) ? prev.filter((x) => x !== cid) : [...prev, cid])),
      onCreateWiki: () => promptApi('新建知识库名称', '/wikis/create', (name) => ({ name }), (name) => '已创建：' + name),
      onRenameWiki: () => wikiId && promptApi('新名称（wiki_id 不变）', '/wikis/rename', (name) => ({ wiki_id: wikiId, name }), () => '已改名（ID 不变）：' + wikiId),
      onForkWiki: () => {
        if (!wikiId || !(typeof window !== 'undefined' && window.confirm && window.confirm(`将把当前库（${wikiId}）的全部可见快照与关系 fork 为私有副本，确认执行？`))) return;
        api('/wikis/fork', { parent_wiki_id: wikiId }).then((d) => { setMsg('已 Fork 私有副本：' + (d.child_wiki_id || '')); refresh(); }).catch((e) => setMsg(String(e.message || e)));
      },
    }),
    renderLineagePanel(wikiId || '', events, (ev) => api('/source-history/read', { source_key: ev.sourceKey, revision: ev.sourceRevision }).then((d) => setMsg(d.verification_note || ('已读取 r' + d.revision))).catch((e) => setMsg(String(e.message || e)))),
    renderArticleEditor({
      draft: artDraft, revision: artRev, candidates: artCand, unverifiable: artUnv, conflict: artConf,
      onChange: (e) => setArtDraft(e.target.value),
      onPropose: () => api('/article/propose', { wiki_id: wikiId, markdown: artDraft }).then((d) => { setArtCand(d.candidates || []); setArtUnv(d.unverifiable || []); }).catch((e) => setMsg(String(e.message || e))),
      onApply: () => {
        setArtConf(null);
        api('/article/apply', { wiki_id: wikiId, markdown: artDraft, current_revision: artRev, expected_revision: artRev, target_text: artDraft, replacement_text: artDraft })
          .then((d) => { if (!d.ok && d.code === 'revision_conflict') { setArtConf({ currentRevision: d.currentRevision }); return; } if (d.revision != null) setArtRev(d.revision); })
          .catch((e) => setMsg(String(e.message || e)));
      },
    }),
    msg ? h('div', { style: { fontSize: 10.5, color: C.muted } }, msg) : null);
}
