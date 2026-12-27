/**
 * Sub-views and RAG chat/upload helpers for KnowledgeApp.
 */
import React from 'react';
import {
  api, C, dlog, h, I_BACK, I_DOC, I_FOLDER, I_SEND, I_UPLOAD,
  pageTextOf, renderMarkdown, Row, rt, setRecentSourceMap, svg, TEXT_EXTS,
} from './kb-shared.js';
import { renderFeedbackButtons } from './kb-widgets.js';
import Questions from './qa-panel.js';

export function pollTurn(liveRef, threadId, turnId) {
  const deadline = Date.now() + 240000;
  const loop = () => {
    if (!liveRef.current) return Promise.reject(new Error('页面已卸载'));
    return rt(`/v1/threads/${threadId}/turns/${turnId}`, 'GET').then((t) => {
      if (t.status === 'completed') {
        const reasoning = (t.items || []).filter((i) => (i.kind === 'assistant_reasoning' || i.kind === 'reasoning_text') && i.text).map((i) => i.text).join('\n\n');
        const content = (t.items || []).filter((i) => i.kind === 'assistant_text' && i.text).map((i) => i.text).join('\n\n');
        return { content, reasoning };
      }
      if (t.status === 'failed') throw new Error(t.error || 'AI 响应失败');
      if (t.status === 'aborted') throw new Error('对话被中断');
      if (Date.now() > deadline) throw new Error('AI 响应超时');
      return new Promise((r) => setTimeout(r, 1000)).then(loop);
    });
  };
  return loop();
}

export function searchWithRetry(q, attempt = 0) {
  return api('/search', { query: q, limit: 8 }).then((data) => {
    dlog({ step: 'search', attempt, count: data && data.count, hits: data?.results ? data.results.length : null });
    if ((data && data.count) > 0) return data;
    if (data?.state && data.state !== 'ready_no_hits') throw new Error(data.hint || data.state);
    if (!data?.results || attempt >= 3) return data;
    return new Promise((r) => setTimeout(r, 3000)).then(() => searchWithRetry(q, attempt + 1));
  });
}

export async function runRagChatTurn({ q, threadIdRef, liveRef }) {
  const sourceMapping = {};
  let contextText = '（未检索到相关知识库内容）';
  let citations = '无';
  const data = await searchWithRetry(q, 0);
  const hits = data?.results || [];
  if (hits.length > 0) {
    const top = hits.slice(0, 6);
    top.forEach((s, i) => { const p = String(s.path || ''); sourceMapping[String(i + 1)] = { path: p, title: String(s.title || p) }; });
    setRecentSourceMap(sourceMapping);
    const pd = await api('/pages/read', { refs: top.map((s) => String(s.path)) });
    const parts = (pd?.items || []).map((it) => pageTextOf(it).slice(0, 1600)).filter(Boolean);
    contextText = parts.join('\n\n---\n\n').slice(0, 4000) || contextText;
    citations = top.map((s, i) => `[来源 ${i + 1}] ${String(s.title || s.path)}（${String(s.path)}${s.score != null ? '，本次检索分 ' + s.score : ''}）`).join('\n') || citations;
  }
  const prompt = `你是一个专业的法律知识助手。请基于以下从知识库中检索到的相关内容回答用户的问题。\n\n## RAG 检索上下文\n${contextText}\n\n## 可引用来源\n${citations}\n\n## 用户问题\n${q}\n\n## 回答要求\n直接回答用户问题，不要在回答开头重复、改写或概括用户问题；引用来源时请标注对应的 [来源编号]（如 [来源 1]），不要编造未出现在上下文中的依据。如果内容不足以回答问题，请明确说明。`;
  let threadId = threadIdRef.current;
  if (!threadId) {
    const settings = window.dsGui.getSettings ? await Promise.resolve(window.dsGui.getSettings()) : null;
    const model = settings?.agents?.juscite?.model ? String(settings.agents.juscite.model).trim() : '';
    const body = { workspace: settings?.workspaceRoot || '', title: '知识库问答 · ' + q.slice(0, 24), relation: 'side', ...(model ? { model } : {}) };
    threadId = (await rt('/v1/threads', 'POST', body)).id;
    threadIdRef.current = threadId;
  }
  const tr = await rt(`/v1/threads/${threadId}/turns`, 'POST', { prompt });
  const answer = await pollTurn(liveRef, threadId, tr.turnId);
  return { answer, sourceMapping };
}

export function UploadSection({ fileInputRef, folderInputRef, onFilesChosenRef, navigationTarget, source, setSource, reading, readStructured, cancelStructured, preview, setPreview, uploading, uploadMsg, distill }) {
  const btnStyle = { flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, padding: '6px 0', fontSize: 12, borderRadius: 8, border: '1px solid ' + C.borderSoft, background: C.card, color: C.ink, cursor: 'pointer' };
  const bindInput = (refObj) => (el) => { refObj.current = el; if (el) el.onchange = (e) => onFilesChosenRef.current && onFilesChosenRef.current(e.target.files); };
  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, paddingBottom: 8 } },
    h('div', { style: { display: 'flex', gap: 6 } },
      h('button', { type: 'button', 'data-kb-upload-btn': '', onClick: () => fileInputRef.current?.click(), style: btnStyle }, svg(I_UPLOAD, 13), '上传文件'),
      h('button', { type: 'button', 'data-kb-upload-folder-btn': '', onClick: () => folderInputRef.current?.click(), style: btnStyle }, svg(I_FOLDER, 13), '上传文件夹')),
    h('input', { ref: bindInput(fileInputRef), type: 'file', multiple: true, 'data-kb-upload-input': '', accept: TEXT_EXTS.join(','), style: { display: 'none' } }),
    h('input', { ref: bindInput(folderInputRef), type: 'file', multiple: true, 'data-kb-upload-folder-input': '', webkitdirectory: 'true', directory: 'true', style: { display: 'none' } }),
    h(Questions, { api, initialCase: navigationTarget?.caseId }),
    h('details', null, h('summary', null, '预读本案已登记材料'),
      ['caseId', 'materialId'].map((key) => h('label', { key }, key === 'caseId' ? '案件编号' : '材料编号',
        h('input', { value: source[key], disabled: reading, onChange: (e) => { setPreview(null); setSource({ ...source, [key]: e.target.value }); } }))),
      h('button', { disabled: !source.caseId || !source.materialId, onClick: reading ? cancelStructured : readStructured }, reading ? '取消解析' : '解析预览'),
      preview && h('div', null, preview.error || [preview.truncated ? '已截断' : '', preview.needs_ocr ? '需补充 OCR' : '', ...(preview.warnings || []).map((w) => w.message)].join(' '),
        h('pre', { style: { maxHeight: 240, overflow: 'auto', whiteSpace: 'pre-wrap' } }, preview.text))),
    uploading ? h('div', { 'data-kb-upload-status': '', style: { fontSize: 11, color: C.muted } }, `上传中 ${uploading.done}/${uploading.total}…`) : null,
    uploadMsg ? h('div', { 'data-kb-upload-skip': '', style: { fontSize: 11, color: C.muted, wordBreak: 'break-all' } }, uploadMsg) : null,
    distill ? h('div', { 'data-kb-distill-status': '', style: { fontSize: 11, color: distill.includes('失败') ? C.danger : (distill === '蒸馏完成' ? C.accent : C.muted) } }, distill) : null);
}

export function AdvancedSearchSection({ expanded, setExpanded, setResults, setFeedback, source, setSource, reading, setPreview, purpose, setPurpose, pendingRef, cancelSearch, setBusy, retrieval, searchMaterials }) {
  const plan = retrieval?.plan;
  const retrievalStatus = (on, used) => (used ? '已采用' : on ? '未采用' : '未启用');
  return h('div', { style: { paddingBottom: 8, overflowWrap: 'anywhere' } },
    h('label', null, h('input', { type: 'checkbox', checked: expanded, onChange: (e) => { setExpanded(e.target.checked); setResults(null); setFeedback(null); } }), '扩展检索（本案已发布材料）'),
    expanded && h('div', null,
      h('input', { 'aria-label': '检索案件编号', placeholder: '案件编号', value: source.caseId, disabled: reading, onChange: (e) => { setPreview(null); setSource({ ...source, caseId: e.target.value }); } }),
      h('select', { 'aria-label': '检索目的', value: purpose, onChange: (e) => setPurpose(e.target.value) },
        [['verify', '核对'], ['quote', '引用'], ['timeline', '时间线']].map(([value, lbl]) => h('option', { key: value, value }, lbl))),
      pendingRef.current && h('button', { onClick: () => { cancelSearch(); setBusy(false); } }, '取消检索'),
      retrieval && h('div', { 'aria-live': 'polite' },
        !plan ? h('p', null, '字段查询仅使用原词') : h('div', null,
          h('p', null, `原查询 ${plan.queries[0]} · ${plan.mode} · 已执行扩展 ${plan.executed?.slice(1).join('、') || '无'}`),
          h('p', null, `语义 ${retrievalStatus(plan.semanticEnabled, plan.semanticApplied)} · 精排 ${retrievalStatus(plan.rerankEnabled, plan.rerankApplied)} · 模型用量 ${plan.usage?.totalTokens ?? '无记录'}`),
          h('p', null, `未读 ${plan.unread.count} 块 ${plan.unread.documents.join('、')}`),
          plan.reasons.length > 0 && h('p', null, '保留本地结果 · ' + plan.reasons.join('、')),
          plan.reasons.includes('review_required') && h('button', { onClick: () => searchMaterials({ preview: true }) }, '预览脱敏出站内容'),
          plan.preview && h('details', null, h('summary', null, '逐项审阅出站内容（两分钟内有效）'),
            h('pre', { style: { whiteSpace: 'pre-wrap' } }, JSON.stringify(plan.preview.payload, null, 2)),
            h('button', { onClick: () => searchMaterials({ ticket: plan.preview.ticket, confirm: true }) }, '我已核对，发送本次内容')),
          plan.capsule && h('ol', null, plan.capsule.parts.filter((p) => p.text).map((p) => h('li', { key: p.chunkId }, p.assessment.day, ' ', p.text, ' · ', p.chunkId, ' ', p.assessment.gaps.join('、'))))),
        h('p', null, `候选 ${retrieval.items.length} 条，请回原文核对`),
        retrieval.items.map((item) => h('details', { key: item.chunkId || item.id }, h('summary', null, item.documentTitle || item.title || item.chunkId, ' · ', item.page || '页码待核', ' · ', item.revision), item.quote || item.content)))));
}

export function SearchResultsSection({ results, busy, setBusy, setResults, setError, liveRef, openPage, feedback, fbForm, setFbForm, submitFeedbackAction, toggleFeedbackForm }) {
  if (!results) return null;
  const hits = results.results || [];
  const rec = results.receipt;
  const rv = results.receipt_verification;
  const receiptBlock = rec ? h('details', { 'data-kb-receipt': '', style: { fontSize: 11, color: C.muted, padding: '2px 2px 4px' } },
    h('summary', null, `检索回执 · ${String(rec.query_plan_sha256).slice(0, 12)}… · 来源分区 ${rec.origin === 'user_original' ? '用户原件' : 'wiki 提炼'}`),
    h('div', null,
      h('div', null, '计划：' + JSON.stringify(rec.query_plan)),
      h('div', null, `来源绑定 ${rec.source_bindings?.length ?? 0} 条 · 事件头 ${rec.audit_head?.kind}${rec.audit_head?.digest ? `（${String(rec.audit_head.digest).slice(0, 12)}…）` : ''}`),
      h('div', null, '缺口：' + rec.gaps.join('、') + (rec.gaps.includes('legal_source_partition_not_connected') ? '（未接已核法源分区——检索结果不作法律效力认定）' : '')),
      h('div', null, `legal_authority=${rec.legal_authority}（不借 official 标签）`),
      h('button', {
        type: 'button', 'data-kb-receipt-replay': '', disabled: busy,
        onClick: () => {
          setBusy(true);
          api('/search', { query: rec.query_plan.query, limit: rec.query_plan.limit, hop: rec.query_plan.hop, wiki_id: rec.query_plan.wiki_id || undefined, receipt: rec })
            .then((d) => setResults(d || { count: 0, results: [] }), (err) => setError(String(err?.message || err)))
            .finally(() => { if (liveRef.current) setBusy(false); });
        },
      }, '同参复验本回执'),
      rv ? h('div', { 'data-kb-receipt-verification': rv.stale ? 'stale' : String(rv.valid), role: 'status' },
        rv.stale ? `回执已过期（${rv.reasons.join('、')}）` : rv.valid ? '回执复验有效：同源同计划，来源未变化' : `复验未通过：${rv.reasons.join('、')}`) : null)) : null;
  return h('div', { 'data-kb-search-results': '', 'data-kb-state': results.state, style: { paddingBottom: 8 } },
    hits.length > 0 && h('div', { style: { fontSize: 11, color: C.muted, padding: '0 2px 4px' } }, '检索命中 ' + (results.count || hits.length) + ' 条'),
    hits.length === 0 ? h('div', { style: { fontSize: 11.5, color: C.muted, padding: '2px 2px 6px' } }, results.hint || '本次未返回结果，知识库状态未确认') : null,
    hits.map((s, i) => h(Row, { key: 'r' + i, tag: 'search', icon: svg(I_DOC, 13), title: String(s.title || s.path || `结果 ${i + 1}`), subtitle: (s.score != null ? `本次检索分 ${s.score} · ` : '') + String(s.snippet || s.path || '').slice(0, 60), onClick: () => openPage(String(s.path), String(s.title || s.path)) })),
    receiptBlock,
    renderFeedbackButtons(feedback, fbForm, setFbForm, submitFeedbackAction, toggleFeedbackForm));
}

export function DetailView({ detail, onBack, onSourceClick, openRawByName }) {
  if (!detail) return null;
  return h('div', { 'data-kb-page-view': '', style: { display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 } },
    h('div', { style: { display: 'flex', alignItems: 'center', gap: 4, paddingBottom: 6 } },
      h('button', { type: 'button', 'data-kb-back-btn': '', onClick: onBack, style: { display: 'flex', alignItems: 'center', gap: 2, fontSize: 12, color: C.muted, background: 'transparent', border: 'none', cursor: 'pointer', padding: '2px 4px' } }, svg(I_BACK, 13), '返回'),
      h('span', { style: { fontSize: 12.5, fontWeight: 600, color: C.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: 1 } }, detail.title)),
    h('div', { 'data-kb-page-content': '', onClick: onSourceClick, dangerouslySetInnerHTML: { __html: renderMarkdown(detail.content || '（空页）') }, style: { fontSize: 12.5, lineHeight: 1.6, color: C.ink, whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowY: 'auto', flex: 1, minHeight: 0, background: C.card, border: '1px solid ' + C.borderSoft, borderRadius: 9, padding: '8px 10px' } }),
    detail.sources?.length > 0 ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 4, paddingTop: 6 } },
      detail.sources.map((name) => h('button', { key: name, type: 'button', 'data-kb-raw-link': '', onClick: () => openRawByName(name, null, name), style: { fontSize: 11, color: C.accent, background: 'transparent', border: '1px solid ' + C.borderSoft, borderRadius: 999, padding: '2px 8px', cursor: 'pointer', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, '原文 · ' + name))) : null);
}

export function ChatView({ messages, onSourceClick, jumpToSource, chatError, input, setInput, sending, sendChat }) {
  return h('div', { style: { display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 } },
    h('div', { 'data-kb-chat-messages': '', onClick: onSourceClick, style: { flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, padding: '2px 0 6px' } },
      messages.length === 0 ? h('div', { style: { fontSize: 11.5, color: C.muted, padding: '8px 2px' } }, '就库内资料提问（自动检索并引用 [来源 N]，点来源跳原文）。') : null,
      messages.map((m, i) => {
        const isUser = m.role === 'user';
        return h('div', { key: 'm' + i, style: { display: 'flex', justifyContent: isUser ? 'flex-end' : 'flex-start' } },
          h('div', { 'data-kb-message': isUser ? 'user' : 'assistant', style: { maxWidth: '92%', padding: '7px 10px', borderRadius: 12, fontSize: 12.5, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word', border: '1px solid ' + (isUser ? 'transparent' : C.borderSoft), background: isUser ? `color-mix(in srgb, ${C.accent} 16%, transparent)` : C.card, color: C.ink } },
            h('div', { dangerouslySetInnerHTML: { __html: renderMarkdown(m.content) } }),
            !isUser && m.sources?.length > 0 ? h('div', { 'data-kb-source-chips': '', style: { display: 'flex', flexWrap: 'wrap', gap: 4, paddingTop: 6 } },
              m.sources.map((s) => h('button', { key: s.n, type: 'button', 'data-kb-source-chip': '', 'data-kb-source-ref': s.n, onClick: () => jumpToSource(s.n), style: { fontSize: 11, color: C.accent, background: 'transparent', border: '1px solid ' + C.borderSoft, borderRadius: 999, padding: '1px 8px', cursor: 'pointer', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, `[来源 ${s.n}] ${s.title}`))) : null));
      })),
    chatError ? h('div', { 'data-kb-chat-error': '', style: { fontSize: 11, color: C.danger, padding: '0 2px 4px', wordBreak: 'break-all' } }, chatError) : null,
    h('div', { style: { display: 'flex', gap: 6, paddingBottom: 2 } },
      h('input', { value: input, 'data-kb-chat-input': '', onChange: (e) => setInput(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); } }, placeholder: sending ? '回答中…' : '就知识库提问…', disabled: sending, style: { flex: 1, minWidth: 0, height: 32, fontSize: 12.5, borderRadius: 10, border: '1px solid ' + C.borderSoft, background: 'transparent', color: C.ink, padding: '0 9px', outline: 'none', boxSizing: 'border-box' } }),
      h('button', { type: 'button', 'data-kb-chat-send': '', onClick: () => sendChat(), disabled: sending || !input.trim(), style: { display: 'flex', alignItems: 'center', justifyContent: 'center', width: 32, height: 32, borderRadius: 10, border: '1px solid ' + C.borderSoft, background: C.card, color: C.accent, cursor: input.trim() && !sending ? 'pointer' : 'default' } }, svg(I_SEND, 14))));
}

export function SourceOverlay({ sourceView, onClose }) {
  if (!sourceView) return null;
  const sourceMatch = sourceView.match;
  const sourceStatus = sourceMatch && {
    exact: '已核对逐字引文', candidate: '定位候选（非逐字）', mismatch: '原页未匹配引文',
    ambiguous: '引文在本页多处重复', fabricated: '缺少逐字引文', unavailable: '无源或原页不可读取',
  }[sourceMatch.status];
  let sourceContent = sourceView.content;
  if (sourceMatch?.status === 'exact') {
    sourceContent = [
      sourceContent.slice(0, sourceMatch.charStart),
      h('mark', { key: 'quote', 'data-kb-char-start': sourceMatch.charStart, style: { background: 'rgba(58, 200, 123, .32)', color: 'inherit' } }, sourceContent.slice(sourceMatch.charStart, sourceMatch.charEnd)),
      sourceContent.slice(sourceMatch.charEnd),
    ];
  }
  if (sourceView.pdfBase64) {
    const PdfPreview = window.__ModuleLoader__.require('juscite/pdf-preview');
    sourceContent = h(React.Suspense, { fallback: h('div', { role: 'status' }, '正在加载 PDF…') },
      h(PdfPreview, { base64Content: sourceView.pdfBase64, fileName: sourceView.title, pageNumber: sourceView.page, citation: sourceView.citation }));
  }
  return h('div', { 'data-kb-source-view': '', style: { position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', background: 'var(--ds-bg, inherit)', padding: 6, boxSizing: 'border-box', zIndex: 5 } },
    h('div', { style: { display: 'flex', alignItems: 'center', gap: 4, paddingBottom: 6 } },
      h('button', { type: 'button', 'data-kb-source-back-btn': '', onClick: onClose, style: { display: 'flex', alignItems: 'center', gap: 2, fontSize: 12, color: C.muted, background: 'transparent', border: 'none', cursor: 'pointer', padding: '2px 4px' } }, svg(I_BACK, 13), '返回'),
      h('span', { style: { fontSize: 12.5, fontWeight: 600, color: C.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: 1 } }, '来源 · ' + sourceView.title)),
    sourceView.pending && h('div', { role: 'status' }, '正在读取原页…'),
    sourceStatus && h('div', { role: 'status', 'data-kb-quote-status': sourceMatch.status, 'data-kb-source-page': sourceView.page, style: sourceMatch.status === 'candidate' ? { background: 'rgba(248, 196, 60, .28)' } : undefined }, sourceStatus),
    h('div', { 'data-kb-source-content': '', style: { fontSize: 12, lineHeight: 1.6, color: C.ink, whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowY: 'auto', flex: 1, minHeight: 0, background: C.card, border: '1px solid ' + C.borderSoft, borderRadius: 9, padding: '8px 10px' } }, sourceContent));
}
