/**
 * Juscite knowledge — 壳 client 半端入口（sidebar.pages keyed slot + 记忆库页）。
 * 拆分聚合 client/kb-{shared,widgets,panels,views}.js，构建脚本产出 client/knowledge-client.js。
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { normalizeQuoteText } from '../../flow/quote-back.mjs';
import ImaPanel from './ima-panel.tsx';
import { BrandingPanel, CapsulePanel, SnapshotPanel, WatchPanel } from './kb-panels.js';
import {
  api, C, debugState, dlog, h, I_BOOK, I_CHAT, I_DOC, I_FOLDER, I_SEARCH, isTextFile,
  markSourceReferences, pageTextOf, parseFrontmatterSources, renderMarkdown, Row,
  SLOT_DECL, StatusPill, svg, TabButton, verifyQuote,
} from './kb-shared.js';
import { AdvancedSearchSection, ChatView, DetailView, runRagChatTurn, SearchResultsSection, SourceOverlay, UploadSection } from './kb-views.js';
import { LibraryExtensionsPanel, renderArticleEditor, renderLibraryManager, renderLineagePanel, renderPatrolPanel, VoteBlock } from './kb-widgets.js';
import { MEMORY_SLOT_DECL, MemoryLibraryPage } from './memory-client.tsx';
import ResearchPanel from './research-panel.tsx';
import SourceManager from './source-manager.tsx';

export { verifyQuote };

function useSourceAnchorEffect(navigationTarget, sourceGeneration, setSourceView) {
  const materialAnchor = navigationTarget?.materialAnchor;
  useEffect(() => {
    if (!materialAnchor) return;
    const gen = ++sourceGeneration.current;
    const { caseId, sourceId: chunkId } = navigationTarget;
    const { revision, page, candidate } = materialAnchor;
    setSourceView({ title: '材料原页', pending: true });
    api('/materials/source-page', { caseId, chunkId, revision, page }).then((item) => {
      if (gen !== sourceGeneration.current) return;
      if (item.chunkId !== chunkId || item.revision !== revision || item.page !== page) { setSourceView({ title: '材料原页', match: { status: 'unavailable' } }); return; }
      const tentative = candidate || item.source !== 'text-layer';
      const match = item.pdfBase64 ? { status: !normalizeQuoteText(item.quote) ? 'fabricated' : item.source === 'missing' ? 'unavailable' : 'pdf' } : verifyQuote(item.content, item.quote, tentative);
      const citation = match.status === 'pdf' ? { quote: item.quote, verify: (text, passage) => verifyQuote(text, passage, tentative) } : undefined;
      setSourceView({ ...item, match, citation });
    }, () => { if (gen === sourceGeneration.current) setSourceView({ title: '材料原页', match: { status: 'unavailable' } }); });
    return () => { sourceGeneration.current++; };
  }, [navigationTarget, materialAnchor]);
}

function useUploadAndDistill({ liveRef, fileInputRef, folderInputRef, setStatus, setUploading, setUploadMsg, setDistill, setError, refreshPages }) {
  const clearInputs = () => { if (fileInputRef.current) fileInputRef.current.value = ''; if (folderInputRef.current) folderInputRef.current.value = ''; };
  const pollDistill = useCallback(() => {
    setDistill('蒸馏中…');
    let tries = 0;
    const loop = () => {
      if (!liveRef.current) return;
      tries += 1;
      api('/status', {}).then((data) => {
        setStatus({ state: data.state, hint: data.hint, ksOk: Boolean(data?.ks?.ok), wikiStatus: data?.wiki?.status ?? null, pageCount: data?.wiki?.page_count ?? null });
        const st = data?.wiki?.status;
        if (st === 'ready') { setDistill('蒸馏完成'); refreshPages().catch(() => {}); return; }
        if (st === 'failed') { setDistill('蒸馏失败' + (data.wiki?.error ? '：' + data.wiki.error : '')); return; }
        if (tries >= 90) { setDistill('蒸馏超时（仍在后台继续，可稍后手动刷新）'); return; }
        setTimeout(loop, 2000);
      }, () => { if (tries >= 90) setDistill('蒸馏状态查询超时'); else setTimeout(loop, 2000); });
    };
    setTimeout(loop, 1500);
  }, [refreshPages]);

  return useCallback((fileList) => {
    const files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    const accepted = files.filter((f) => isTextFile(f.webkitRelativePath || f.name));
    const skipped = files.filter((f) => !isTextFile(f.webkitRelativePath || f.name)).map((f) => f.webkitRelativePath || f.name);
    setUploadMsg(skipped.length ? `跳过 ${skipped.length} 个非文本文件（当前通道仅收 md/txt/html 等文本类）：${skipped.slice(0, 3).join('、')}${skipped.length > 3 ? '…' : ''}` : '');
    if (!accepted.length) { clearInputs(); return; }
    setError(''); setDistill(''); setUploading({ done: 0, total: accepted.length });
    let idx = 0;
    const sendNext = () => {
      if (!liveRef.current) return;
      if (idx >= accepted.length) { setUploading(null); pollDistill(); clearInputs(); return; }
      const chunk = accepted.slice(idx, idx + 10);
      idx += chunk.length;
      Promise.all(chunk.map((f) => f.text().then((content) => ({ filename: f.name, content, encoding: 'utf8' }))))
        .then((filesPayload) => api('/upload', { files: filesPayload }))
        .then(() => { setUploading({ done: Math.min(idx, accepted.length), total: accepted.length }); sendNext(); })
        .catch((err) => { setUploading(null); setError('上传失败：' + String(err?.message || err)); clearInputs(); });
    };
    sendNext();
  }, [pollDistill]);
}

function useSearchAndChat({ liveRef, wikiIdRef, query, busy, setBusy, setError, setDetail, setResults, feedback, setFeedback, fbForm, input, setInput, sending, setSending, setMessages, setChatError, threadIdRef }) {
  const issueFeedback = useCallback((data) => {
    const hits = Array.isArray(data?.results) ? data.results : [];
    if (!hits.length || !wikiIdRef.current) { setFeedback(null); return; }
    api('/feedback/issue', { wiki_id: wikiIdRef.current, results: hits })
      .then((r) => setFeedback({ receiptId: r?.receiptId, wikiId: wikiIdRef.current, open: false, busy: false, done: false, duplicate: false, error: '' }), () => setFeedback(null));
  }, []);
  const submitFeedback = useCallback(() => {
    if (!feedback?.receiptId || feedback.busy || feedback.done) return;
    const lines = (t) => String(t || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    setFeedback({ ...feedback, busy: true, error: '' });
    api('/feedback', {
      receiptId: feedback.receiptId, wiki_id: feedback.wikiId, outcome: fbForm.outcome, observation: fbForm.observation,
      missing_knowledge: lines(fbForm.missing_knowledge), missing_sources: lines(fbForm.missing_sources),
      incorrect_relations: lines(fbForm.incorrect_relations), budget_failures: lines(fbForm.budget_failures),
    }).then((res) => {
      if (res?.code === 'feedback_duplicate') setFeedback({ ...feedback, busy: false, duplicate: true, open: false });
      else if (res?.ok) setFeedback({ ...feedback, busy: false, done: true, open: false });
      else setFeedback({ ...feedback, busy: false, error: String(res?.error || '提交失败') });
    }, (err) => setFeedback({ ...feedback, busy: false, error: String(err?.message || err) }));
  }, [feedback, fbForm]);
  const doSearch = useCallback(() => {
    const q = query.trim();
    if (!q || busy) return;
    setBusy(true); setError(''); setDetail(null); setFeedback(null);
    api('/search', { query: q, limit: 20 }).then((data) => { setResults(data || { count: 0, results: [] }); if (data?.results?.length) issueFeedback(data); },
      (err) => { setResults({ count: 0, results: [], state: err.state, hint: err.state ? err.message : '检索未完成' }); setError(String(err?.message || err)); })
      .finally(() => { if (liveRef.current) setBusy(false); });
  }, [query, busy, issueFeedback]);
  const sendChat = useCallback((overrideQ) => {
    const q = String(typeof overrideQ === 'string' ? overrideQ : input).trim();
    dlog({ step: 'send', q: q.slice(0, 40), sending, inputLen: input.length });
    if (!q || sending) return;
    setSending(true); setChatError('');
    const pending = { role: 'assistant', content: '…', pending: true, sources: [], ts: Date.now() };
    setMessages((prev) => [...prev, { role: 'user', content: q, ts: Date.now() }, pending]);
    setInput('');
    runRagChatTurn({ q, threadIdRef, liveRef }).then(({ answer, sourceMapping }) => {
      setMessages((prev) => prev.map((m) => (m !== pending ? m : { ...m, pending: false, content: answer?.content || '（AI 未返回任何内容）', reasoning: answer?.reasoning || '', sources: Object.keys(sourceMapping).map((k) => ({ n: k, title: sourceMapping[k].title })) })));
      dlog({ step: 'answered', sources: Object.keys(sourceMapping).length });
    }, (err) => {
      dlog({ step: 'error', err: String(err?.message || err).slice(0, 120) });
      setMessages((prev) => prev.filter((m) => m !== pending));
      setChatError(String(err?.message || err));
    }).finally(() => { if (liveRef.current) setSending(false); });
  }, [input, sending]);
  return { submitFeedback, doSearch, sendChat };
}

function DevDiagnosticDetails({ expanded, devWiki, setDevWiki, wikiId, devLimit, setDevLimit, devHop, setDevHop, busy, query, inspectSearch, diagnostic }) {
  if (expanded) return null;
  return h('details', { 'data-kb-dev': '', style: { paddingBottom: 8 } },
    h('summary', null, '开发者模式 · 只读检索诊断'),
    h('p', null, '采用上方查询词，仅查本机，不创建知识库或保存诊断词。下方显示最近一次结果。'),
    h('label', null, '知识库 ID ', h('input', { value: devWiki, placeholder: wikiId || '当前默认库', onChange: (e) => setDevWiki(e.target.value) })),
    h('label', null, ' 返回上限 ', h('input', { type: 'number', min: 1, max: 100, value: devLimit, onChange: (e) => setDevLimit(e.target.value) })),
    h('label', null, ' 图跳数 ', h('input', { type: 'number', min: 0, max: 5, value: devHop, onChange: (e) => setDevHop(e.target.value) })),
    h('button', { type: 'button', disabled: busy || !query.trim(), onClick: () => inspectSearch('retrieve') }, '诊断本次检索'),
    h('button', { type: 'button', disabled: busy || !query.trim() || !(devWiki.trim() || wikiId), onClick: () => inspectSearch('compare') }, '对照 0 跳与 2 跳'),
    diagnostic && h('div', { role: 'status', 'data-kb-diagnostic': diagnostic.state },
      diagnostic.wiki_id && h('p', null, '目标库 ' + diagnostic.wiki_id),
      h('p', null, diagnostic.hint, ' ', diagnostic.notice || ''),
      diagnostic.forwarded && h('p', null, `实际转发上限 ${diagnostic.forwarded.limit}，图跳数 ${diagnostic.forwarded.hop}，命中 ${diagnostic.hitCount ?? '未知'}。候选拒绝原因不可得。`),
      diagnostic.comparable === false && h('p', null, '不可比较，失败分支 ' + diagnostic.failedBranch),
      diagnostic.plans?.map((plan) => h('section', { key: plan.hop }, h('strong', null, `${plan.hop} 跳，返回上限 ${plan.limit}，命中 ${plan.hitCount}`),
        h('ol', null, plan.paths.map((p, i) => h('li', { key: i }, p))), h('p', null, '独有页 ' + (plan.only.join('、') || '无')))),
      diagnostic.intersection && h('p', null, '共同页 ' + (diagnostic.intersection.join('、') || '无'))));
}

function LibraryMainView(props) {
  const { wikiId, navigationTarget, activeThreadId, busy, pages, query, setQuery, expanded, setExpanded, doSearch, searchMaterials, results, setResults, setBusy, setError, liveRef, openPage, feedback, setFeedback, fbForm, setFbForm, submitFeedback, patrol, runPatrol, devProps, uploadProps, advProps } = props;
  const p13Btn = (attr, text, endpoint, body) => h('button', { type: 'button', [attr]: '', onClick: () => { void api(endpoint, body).catch((e) => setError(e.message)); }, style: { fontSize: 11.5, padding: '3px 8px', borderRadius: 6, border: '1px solid ' + C.borderSoft, background: C.card, color: C.ink, cursor: 'pointer' } }, text);
  return h('div', { style: { display: 'flex', flexDirection: 'column', minHeight: 0, overflowY: 'auto', flex: 1 } },
    h(UploadSection, uploadProps),
    h('div', { style: { display: 'flex', gap: 6, paddingBottom: 8 } },
      h('input', { value: query, 'data-kb-search-input': '', onChange: (e) => setQuery(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter' && !busy) expanded ? searchMaterials() : doSearch(); }, placeholder: '检索知识库…', style: { flex: 1, minWidth: 0, height: 30, fontSize: 12.5, borderRadius: 8, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.ink, padding: '0 8px', outline: 'none', boxSizing: 'border-box' } }),
      h('button', { type: 'button', 'data-kb-search-btn': '', onClick: expanded ? () => searchMaterials() : doSearch, disabled: busy, style: { display: 'flex', alignItems: 'center', gap: 4, padding: '0 10px', height: 30, fontSize: 12, borderRadius: 8, border: '1px solid ' + C.borderSoft, background: C.card, color: C.ink, cursor: 'pointer' } }, svg(I_SEARCH, 13), '检索')),
    h(SourceManager, { api, initialCase: navigationTarget?.caseId, wiki: wikiId }),
    h('div', { 'data-kb-p13-w44': '', style: { display: 'flex', flexDirection: 'column', gap: 4, padding: '6px 2px', borderTop: '1px solid ' + C.borderSoft } },
      h('div', { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, '巡检候选与投影预览（authority=derived，仅提示不改事实）'),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
        p13Btn('data-kb-patrol-candidates-btn', '查看待审候选', '/patrol/candidates', {}),
        p13Btn('data-kb-projections-preview-btn', '投影差异预览', '/projections/preview', { sources: [] }),
        p13Btn('data-kb-projections-activate-btn', '激活派生页（失败保旧页）', '/projections/activate', { sources: [] }))),
    h(ImaPanel, { api, threadId: activeThreadId, key: activeThreadId }),
    h(ResearchPanel, { api, initialCase: navigationTarget?.caseId, verifyQuote, activeThreadId }),
    h(DevDiagnosticDetails, devProps),
    h(AdvancedSearchSection, advProps),
    h(SearchResultsSection, { results, busy, setBusy, setResults, setError, liveRef, openPage, feedback, fbForm, setFbForm, submitFeedbackAction: submitFeedback, toggleFeedbackForm: () => setFeedback((prev) => (prev ? { ...prev, open: !prev.open } : prev)) }),
    h(CapsulePanel, { results }), h(SnapshotPanel, { api }), h(WatchPanel, { api }), h(BrandingPanel, { api, wikiId }), h(LibraryExtensionsPanel, { wikiId }),
    h('div', { 'data-kb-pages-list': '', style: { paddingBottom: 8 } },
      h('div', { style: { fontSize: 11, color: C.muted, padding: '0 2px 4px' } }, '库内页面 ' + pages.length),
      pages.length === 0 && !busy ? h('div', { style: { fontSize: 11.5, color: C.muted, padding: '2px 2px 6px' } }, '库为空。上传 md/txt 等文本文件后自动蒸馏成页。') : null,
      pages.map((p, i) => { const path = String(p.path || p.ref || ''), title = String(p.title || path || `页 ${i + 1}`); return h(Row, { key: 'p' + i, tag: 'page', icon: svg(I_DOC, 13), title, subtitle: path, onClick: () => openPage(path, title) }); })),
    h(VoteBlock, { wikiId }),
    h('div', { 'data-kb-patrol-block': '', style: { display: 'flex', flexDirection: 'column', gap: 4, paddingBottom: 8 } },
      h('button', { type: 'button', 'data-kb-patrol-btn': '', disabled: patrol.busy, onClick: runPatrol, style: { alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, padding: '5px 12px', borderRadius: 8, border: '1px solid ' + C.borderSoft, background: C.card, color: patrol.busy ? C.faint : C.ink, cursor: patrol.busy ? 'default' : 'pointer' } }, svg(I_SEARCH, 13), patrol.busy ? '巡检中…' : '巡检此库'),
      patrol.error ? h('div', { 'data-kb-patrol-error': '', style: { fontSize: 11, color: C.danger, wordBreak: 'break-all' } }, patrol.error) : null,
      patrol.busy ? h('div', { style: { fontSize: 11, color: C.muted } }, '单次只读巡检进行中（页面关闭即结束）。') : null,
      renderPatrolPanel(patrol)));
}

function useStructuredAndMaterialSearch({ liveRef, query, source, expanded, purpose, setBusy, setError, setResults, setFeedback }) {
  const [preview, setPreview] = useState(null), [reading, setReading] = useState(false), [retrieval, setRetrieval] = useState(null);
  const readingRef = useRef(null), pendingRef = useRef(null);
  useEffect(() => () => { if (readingRef.current) { const r = readingRef.current; readingRef.current = null; api('/extract/cancel', r).catch(() => console.warn('解析已结束或取消未确认')); } }, []);
  const cancelSearch = () => { const id = pendingRef.current; pendingRef.current = null; if (id) api('/materials/search', { expanded: true, cancel: true, requestId: id }).catch((e) => { if (liveRef.current) setError('取消检索未获确认 ' + e.message); }); };
  useEffect(() => { setRetrieval(null); return () => { if (pendingRef.current) { cancelSearch(); setBusy(false); } }; }, [query, source.caseId, expanded, purpose]);
  const readStructured = async () => {
    const req = { ...source, requestId: crypto.randomUUID() };
    readingRef.current = req; setReading(true); setPreview(null);
    try { const res = await api('/extract', req); if (readingRef.current === req) setPreview(res.result); }
    catch (err) { if (readingRef.current === req) setPreview({ error: err.message }); }
    finally { if (readingRef.current === req) { readingRef.current = null; setReading(false); } }
  };
  const cancelStructured = async () => {
    const req = readingRef.current;
    if (!req) return;
    try { await api('/extract/cancel', req); if (readingRef.current === req) { readingRef.current = null; setReading(false); setPreview({ error: '本次解析已取消' }); } }
    catch (err) { if (readingRef.current === req) setPreview({ error: err.message }); }
  };
  const searchMaterials = async (review) => {
    const caseId = source.caseId.trim();
    if (!caseId || !query.trim()) { setError('请填写案件编号和检索词'); return; }
    const requestId = crypto.randomUUID();
    pendingRef.current = requestId; setBusy(true); setError(''); setRetrieval(null); setResults(null); setFeedback(null);
    try { const data = await api('/materials/search', { expanded: true, scope: 'current_case', requestId, query: query.trim(), caseId, purpose, review }); if (liveRef.current && pendingRef.current === requestId) setRetrieval(data); }
    catch (err) { if (liveRef.current && pendingRef.current === requestId) setError(err.message); }
    finally { if (pendingRef.current === requestId) { pendingRef.current = null; if (liveRef.current) setBusy(false); } }
  };
  return { preview, setPreview, reading, readStructured, cancelStructured, retrieval, pendingRef, cancelSearch, searchMaterials };
}

function usePageAndSourceReaders({ setError, setDetail, setSourceView }) {
  const openPage = useCallback((path, title) => {
    setError('');
    api('/pages/read', { refs: [path] }).then((data) => {
      const item = data?.items?.[0] || null, content = pageTextOf(item);
      setDetail({ title: title || item?.title || item?.ref || path, content, sources: parseFrontmatterSources(content) });
    }, (err) => setError(String(err?.message || err)));
  }, []);
  const openRawByName = useCallback((rawName, fallbackPath, title) => {
    setError('');
    api('/raw/read', { filenames: [rawName] }).then((data) => {
      const item = data?.items?.[0] || null, content = item ? String(item.content ?? item.text ?? '') : '';
      if ((!item || item.not_found === true || !content) && fallbackPath) return openPage(fallbackPath, title);
      setSourceView({ title: title || rawName, content: content || '（原文为空）' });
    }, () => { if (fallbackPath) openPage(fallbackPath, title); else setError('原文读取失败：' + rawName); });
  }, [openPage]);
  const jumpToSource = useCallback((n) => {
    const src = debugState.recentSourceMap[String(n)];
    if (!src) { setError(`来源 ${n} 映射不存在（本轮问答未携带该来源）`); return; }
    setError('');
    api('/pages/read', { refs: [src.path] }).then((data) => {
      const content = pageTextOf(data?.items?.[0] || null), names = parseFrontmatterSources(content);
      if (!names.length) { setSourceView({ title: src.title || src.path, content: content || '（原文与蒸馏页均为空）' }); return null; }
      return api('/raw/read', { filenames: names }).then((rawData) => {
        const rawItem = rawData?.items?.[0] || null, rawContent = rawItem ? String(rawItem.content ?? rawItem.text ?? '') : '';
        setSourceView(!rawContent || rawItem?.not_found === true ? { title: src.title || src.path, content } : { title: names[0], content: rawContent });
      });
    }, (err) => setError('原文读取失败：' + String(err?.message || err)));
  }, []);
  return { openPage, openRawByName, jumpToSource };
}

function KnowledgeApp({ navigationTarget, activeThreadId } = {}) {
  const [tab, setTab] = useState('library'), [status, setStatus] = useState(null), [pages, setPages] = useState([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [uploading, setUploading] = useState(null);
  const [source, setSource] = useState({ caseId: '', materialId: '' }), [uploadMsg, setUploadMsg] = useState(''), [distill, setDistill] = useState('');
  const [detail, setDetail] = useState(null), [query, setQuery] = useState(''), [results, setResults] = useState(null);
  const [messages, setMessages] = useState([]), [input, setInput] = useState(''), [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState(''), [sourceView, setSourceView] = useState(null), [wikiId, setWikiId] = useState(null);
  const [patrol, setPatrol] = useState({ busy: false, error: '', result: null }), [feedback, setFeedback] = useState(null);
  const [fbForm, setFbForm] = useState({ outcome: '', observation: '', missing_knowledge: '', missing_sources: '', incorrect_relations: '', budget_failures: '' });
  const [expanded, setExpanded] = useState(false), [purpose, setPurpose] = useState('verify');
  const [diagnostic, setDiagnostic] = useState(null), [devWiki, setDevWiki] = useState(''), [devLimit, setDevLimit] = useState(8), [devHop, setDevHop] = useState(0);
  const sourceGeneration = useRef(0), threadIdRef = useRef(null), fileInputRef = useRef(null), folderInputRef = useRef(null);
  const liveRef = useRef(true), onFilesChosenRef = useRef(null), wikiIdRef = useRef(null);
  useEffect(() => { liveRef.current = true; return () => { liveRef.current = false; }; }, []);
  useEffect(() => { setDiagnostic(null); }, [query, devWiki, wikiId]);
  useSourceAnchorEffect(navigationTarget, sourceGeneration, setSourceView);
  const refreshPages = useCallback(() => api('/pages/list', {}).then((d) => setPages(d?.items || [])), []);
  const refreshStatus = useCallback(() => api('/status', {}).then((d) => {
    wikiIdRef.current = d?.wiki?.wiki_id || null; setWikiId(wikiIdRef.current);
    setStatus({ state: d.state, hint: d.hint, ksOk: Boolean(d?.ks?.ok), wikiStatus: d?.wiki?.status ?? null, pageCount: d?.wiki?.page_count ?? null });
    return d;
  }), []);
  useEffect(() => { refreshStatus().then((d) => (d?.wiki ? refreshPages() : setPages([]))).catch((e) => setError(String(e?.message || e))); }, [refreshStatus, refreshPages]);
  const onFilesChosen = useUploadAndDistill({ liveRef, fileInputRef, folderInputRef, setStatus, setUploading, setUploadMsg, setDistill, setError, refreshPages });
  onFilesChosenRef.current = onFilesChosen; debugState.uploadRef = onFilesChosen;
  const { openPage, openRawByName, jumpToSource } = usePageAndSourceReaders({ setError, setDetail, setSourceView });
  const { submitFeedback, doSearch, sendChat } = useSearchAndChat({ liveRef, wikiIdRef, query, busy, setBusy, setError, setDetail, setResults, feedback, setFeedback, fbForm, input, setInput, sending, setSending, setMessages, setChatError, threadIdRef });
  debugState.sendRef = sendChat;
  const sm = useStructuredAndMaterialSearch({ liveRef, query, source, expanded, purpose, setBusy, setError, setResults, setFeedback });
  const runPatrol = useCallback(() => {
    if (!wikiIdRef.current) { setPatrol({ busy: false, error: '当前没有已登记库：先上传材料等整理完成，再对已登记库巡检。', result: null }); return; }
    setPatrol({ busy: true, error: '', result: null });
    api('/patrol', { wiki_id: wikiIdRef.current }).then((d) => setPatrol({ busy: false, error: '', result: d }), (e) => setPatrol({ busy: false, error: String(e?.message || e), result: null }));
  }, []);
  const inspectSearch = async (mode) => {
    setBusy(true); setError(''); setDiagnostic(null);
    try { const r = await api('/diagnostics/' + mode, { wiki_id: devWiki.trim() || wikiId || undefined, query: query.trim(), limit: Number(devLimit), ...(mode === 'retrieve' ? { hop: Number(devHop) } : {}) }); if (liveRef.current) setDiagnostic(r); }
    catch (e) { setError(e.message); } finally { if (liveRef.current) setBusy(false); }
  };
  const onSourceClick = (e) => { for (let t = e.target; t && t !== e.currentTarget; t = t.parentNode) if (t.getAttribute?.('data-kb-source-ref')) { e.preventDefault(); jumpToSource(t.getAttribute('data-kb-source-ref')); return; } };
  return h('div', { 'data-kb-app': '', onClick: onSourceClick, style: { position: 'relative', display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden', fontSize: 12.5, color: C.ink, boxSizing: 'border-box' } },
    h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, padding: '2px 2px 6px' } },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 } }, h('span', { style: { color: C.accent, display: 'flex' } }, svg(I_BOOK, 15)), h('span', { style: { fontSize: 13, fontWeight: 600, color: C.ink } }, '知识库')),
      h(StatusPill, { status })),
    h('div', { style: { display: 'flex', gap: 6, paddingBottom: 8 } },
      h(TabButton, { tag: 'library', active: tab === 'library', onClick: () => { setTab('library'); setSourceView(null); }, icon: svg(I_FOLDER, 13), label: '库面' }),
      h(TabButton, { tag: 'chat', active: tab === 'chat', onClick: () => { setTab('chat'); setDetail(null); }, icon: svg(I_CHAT, 13), label: '问答' })),
    error ? h('div', { 'data-kb-error': '', style: { fontSize: 11.5, color: C.danger, padding: '0 2px 6px', wordBreak: 'break-all' } }, error) : null,
    tab === 'library' ? (detail ? h(DetailView, { detail, onBack: () => setDetail(null), onSourceClick, openRawByName }) : h(LibraryMainView, {
      wikiId, navigationTarget, activeThreadId, busy, pages, query, setQuery, expanded, setExpanded, doSearch, searchMaterials: sm.searchMaterials, results, setResults, setBusy, setError, liveRef, openPage, feedback, setFeedback, fbForm, setFbForm, submitFeedback, patrol, runPatrol,
      devProps: { expanded, devWiki, setDevWiki, wikiId, devLimit, setDevLimit, devHop, setDevHop, busy, query, inspectSearch, diagnostic },
      uploadProps: { fileInputRef, folderInputRef, onFilesChosenRef, navigationTarget, source, setSource, reading: sm.reading, readStructured: sm.readStructured, cancelStructured: sm.cancelStructured, preview: sm.preview, setPreview: sm.setPreview, uploading, uploadMsg, distill },
      advProps: { expanded, setExpanded, setResults, setFeedback, source, setSource, reading: sm.reading, setPreview: sm.setPreview, purpose, setPurpose, pendingRef: sm.pendingRef, cancelSearch: sm.cancelSearch, setBusy, retrieval: sm.retrieval, searchMaterials: sm.searchMaterials },
    })) : h(ChatView, { messages, onSourceClick, jumpToSource, chatError, input, setInput, sending, sendChat }),
    h(SourceOverlay, { sourceView, onClose: () => { sourceGeneration.current++; setSourceView(null); } }));
}

function jumpToPdfSource(target, totalPages) {
  const src = target?.sourceId ? String(target.sourceId) : '', pg = Number(target?.pageNumber);
  const validPage = Number.isInteger(pg) && pg >= 1 && (!totalPages || pg <= totalPages);
  const r = target?.rect;
  const validRect = r && typeof r.x === 'number' && typeof r.y === 'number' && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
  const res = { ok: Boolean(src && validPage), sourceId: src, pageNumber: validPage ? pg : 0, rect: validRect, quote: String(target?.quote || '') };
  debugState.log.push({ event: 'pdf_source_jump', target: res });
  return res;
}

export default {
  name: 'juscite-knowledge-client',
  inject: ['slots'],
  apply(ctx) {
    ctx.slots.register(SLOT_DECL, (props) => h(KnowledgeApp, props || {}));
    ctx.slots.register(MEMORY_SLOT_DECL, (props) => h(MemoryLibraryPage, { activeThreadId: props?.activeThreadId, onNavigateApplication: props?.onNavigateApplication }));
    if (typeof window !== 'undefined') {
      window.__JUSCITE_KB_DEBUG__ = {
        version: 1, markSourceReferences, renderMarkdown, parseFrontmatterSources,
        renderLibraryManager, renderLineagePanel, renderArticleEditor, jumpToPdfSource,
        sources: () => JSON.parse(JSON.stringify(debugState.recentSourceMap)),
        upload: (fileList) => (debugState.uploadRef ? (debugState.uploadRef(fileList), true) : false),
        send: (q) => (debugState.sendRef ? (debugState.sendRef(String(q || '')), true) : false),
        log: () => JSON.parse(JSON.stringify(debugState.log)),
      };
    }
  },
};
