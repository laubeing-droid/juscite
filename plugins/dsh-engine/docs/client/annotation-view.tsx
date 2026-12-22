/**
 * P13-W156（U0317 / U0324）：标注来源高亮视图（AnnotationSourceView）与来源绑定/坐标转换纯函数。
 *
 * 语义参照：OpenContracts（**MIT**）`useViewerBindings.tsx` 来源选择/onActiveHighlight/AnnotationClick/Create/URL
 * 小闭包与 `convert.ts` 坐标转换语义。修复源 `parseHighlightId` 只取末尾 index 丢失 message 身份的缺陷：
 * `bindSourceHighlight` 强制核对 `currentMessageId`，旧 message 同 index 绝不误选新 message 来源。
 *
 * 安全：URL 经 `safeOpenSourceUrl` 白名单校验（仅放行 http/https/站内相对路径），
 * `javascript:`/`data:`/`vbscript:`/`file:` 一律具名拒绝 `unsafe_source_url`，不触发本机命令。
 */
import React from 'react'

const h = React.createElement

export const ANNOTATION_VIEW_CSS = `
.jd-w156-annot-view { display: flex; flex-direction: column; gap: 8px; padding: 8px; border: 1px solid var(--ds-border, #d8dee4); border-radius: 6px; }
.jd-w156-annot-item { padding: 6px 8px; border-radius: 4px; border: 1px solid transparent; cursor: pointer; }
.jd-w156-annot-item[data-active="1"] { background: #fff3b0; border-color: #d4a72c; }
.jd-w156-annot-item[data-stale="1"] { opacity: 0.72; border-style: dashed; border-color: #cf222e; }
.jd-w156-prefill-panel { display: flex; flex-direction: column; gap: 8px; padding: 10px; border: 1px solid var(--ds-border, #d8dee4); border-radius: 6px; }
.jd-w156-conflict { color: #9a6700; background: #fff8c5; padding: 4px 8px; border-radius: 4px; }
`

export function chatSourceHighlightId(messageId, sourceIndex, docId = '', revision = null) {
  const msg = String(messageId || '').trim()
  const idx = Number(sourceIndex)
  if (!msg) throw new Error('messageId 必填（防止跨消息 index 碰撞）')
  if (!Number.isInteger(idx) || idx < 0) throw new Error(`sourceIndex 非法：${sourceIndex}`)
  const suffix = docId ? `:${encodeURIComponent(String(docId))}:${revision ?? 'latest'}` : ''
  return `chat-src:${encodeURIComponent(msg)}:${idx}${suffix}`
}

export function parseHighlightId(highlightId) {
  const raw = String(highlightId || '').trim()
  if (!raw) return { valid: false, messageId: '', sourceIndex: -1, docId: '', revision: null, legacy: false }
  if (raw.startsWith('chat-src:')) {
    const parts = raw.split(':')
    if (parts.length < 3) return { valid: false, messageId: '', sourceIndex: -1, docId: '', revision: null, legacy: false }
    const messageId = decodeURIComponent(parts[1] || '')
    const sourceIndex = Number(parts[2])
    const docId = parts[3] ? decodeURIComponent(parts[3]) : ''
    const revision = parts[4] && parts[4] !== 'latest' ? Number(parts[4]) : null
    return {
      valid: Boolean(messageId) && Number.isInteger(sourceIndex) && sourceIndex >= 0,
      messageId,
      sourceIndex,
      docId,
      revision: Number.isFinite(revision) ? revision : null,
      legacy: false,
    }
  }
  const legacyMatch = raw.match(/^(?:.*-)?(\d+)$/)
  if (legacyMatch) {
    return { valid: true, messageId: '', sourceIndex: Number(legacyMatch[1]), docId: '', revision: null, legacy: true }
  }
  return { valid: false, messageId: '', sourceIndex: -1, docId: '', revision: null, legacy: false }
}

/** 强制核对 messageId：旧 message 同 index 绝不选中新 message 来源。 */
export function bindSourceHighlight(highlightId, currentMessageId, sources = []) {
  const parsed = parseHighlightId(highlightId)
  const curMsg = String(currentMessageId || '').trim()
  if (!parsed.valid) {
    return { matched: false, reason: 'invalid_highlight_id', highlightId, messageId: curMsg, sourceIndex: -1, source: null }
  }
  if (!parsed.messageId || !curMsg || parsed.messageId !== curMsg) {
    return {
      matched: false,
      reason: 'message_id_mismatch',
      highlightId,
      expectedMessageId: curMsg,
      actualMessageId: parsed.messageId || null,
      sourceIndex: parsed.sourceIndex,
      source: null,
    }
  }
  const source = sources.find((s, i) => {
    const idxMatch = (s.sourceIndex !== undefined ? Number(s.sourceIndex) : i) === parsed.sourceIndex
    const msgMatch = !s.messageId || String(s.messageId) === curMsg
    return idxMatch && msgMatch
  }) || null
  if (!source) {
    return { matched: false, reason: 'source_not_found', highlightId, messageId: curMsg, sourceIndex: parsed.sourceIndex, source: null }
  }
  return {
    matched: true,
    reason: 'ok',
    highlightId,
    messageId: curMsg,
    sourceIndex: parsed.sourceIndex,
    source,
  }
}

/** DOCX offset 与 PDF token/bounds 坐标域严格隔离，禁止混用。 */
export function convert(source) {
  if (!source || typeof source !== 'object') {
    throw new Error('convert: source 必填')
  }
  const kind = String(source.kind || '').toLowerCase()
  if (kind === 'docx') {
    const startOffset = Number(source.startOffset ?? source.span?.startOffset ?? 0)
    const endOffset = Number(source.endOffset ?? source.span?.endOffset ?? startOffset)
    if (source.bounds !== undefined || source.tokenStart !== undefined) {
      throw new Error('coordinate_space_mismatch: DOCX span 不得混入 PDF token/bounds')
    }
    return {
      space: 'docx-offset',
      kind: 'docx',
      docId: String(source.docId || ''),
      revision: Number(source.revision ?? 1),
      paragraphId: String(source.paragraphId || source.span?.paragraphId || ''),
      startOffset,
      endOffset,
      text: String(source.text || ''),
    }
  }
  if (kind === 'pdf') {
    if (source.startOffset !== undefined || source.endOffset !== undefined || source.paragraphId !== undefined) {
      throw new Error('coordinate_space_mismatch: PDF token/bounds 不得混入 DOCX offset')
    }
    const b = source.bounds || {}
    return {
      space: 'pdf-token-bounds',
      kind: 'pdf',
      docId: String(source.docId || ''),
      revision: Number(source.revision ?? 1),
      pageNumber: Number(source.pageNumber || 1),
      tokenStart: Number(source.tokenStart ?? 0),
      tokenEnd: Number(source.tokenEnd ?? 0),
      bounds: {
        x: Number(b.x ?? 0),
        y: Number(b.y ?? 0),
        width: Number(b.width ?? 0),
        height: Number(b.height ?? 0),
      },
      text: String(source.text || ''),
    }
  }
  throw new Error(`unsupported_source_kind: ${kind}`)
}

/** 仅在当前限定池内搜索，不混入聊天来源。 */
export function searchHighlight(sources = [], query = '', { excludeChatSources = true } = {}) {
  const q = String(query || '').trim().toLowerCase()
  return sources.filter((s) => {
    if (excludeChatSources && s.origin === 'chat') return false
    if (!q) return true
    return String(s.text || '').toLowerCase().includes(q) || String(s.label || '').toLowerCase().includes(q)
  })
}

export function markStaleSources(sources = [], currentDocId, currentRevision) {
  const docId = String(currentDocId || '')
  const curRev = Number(currentRevision)
  return sources.map((s) => {
    const sameDoc = !docId || String(s.docId || '') === docId
    const stale = Boolean(sameDoc && Number.isFinite(curRev) && s.revision !== undefined && Number(s.revision) !== curRev)
    return {
      ...s,
      stale,
      staleReason: stale ? `原件已升版（来源 r${s.revision}，当前 r${curRev}）` : null,
    }
  })
}

export function safeOpenSourceUrl(url) {
  const raw = String(url || '').trim()
  if (!raw) return { ok: false, blocked: true, code: 'empty_url', url: raw }
  const lower = raw.replace(/\s+/g, '').toLowerCase()
  if (/^(javascript|data|vbscript|file):/.test(lower)) {
    return { ok: false, blocked: true, code: 'unsafe_source_url', url: raw, error: '已阻止不安全协议 URL，未执行本机命令' }
  }
  if (raw.startsWith('/') || /^https?:\/\//i.test(raw)) {
    return { ok: true, blocked: false, code: 'ok', url: raw }
  }
  return { ok: false, blocked: true, code: 'unsupported_url_scheme', url: raw, error: '仅允许 http/https 或站内相对路径' }
}

export function AnnotationSourceView(props: any = {}) {
  const {
    docId = '',
    revision = 1,
    sources = [],
    activeHighlightId = '',
    currentMessageId = '',
    readOnly = false,
    searchQuery = '',
    onActiveHighlight,
    onAnnotationClick,
    onAnnotationCreate,
    onOpenUrl,
  } = props
  const marked = markStaleSources(sources, docId, revision)
  const visible = searchQuery ? searchHighlight(marked, searchQuery, { excludeChatSources: true }) : marked
  const handleUrlClick = (url) => {
    const checked = safeOpenSourceUrl(url)
    if (onOpenUrl) onOpenUrl(checked)
    return checked
  }
  return h('section', {
    className: 'jd-w156-annot-view',
    'data-p13-w156-annot-view': '1',
    'data-doc-id': docId,
    'data-revision': String(revision),
    'data-readonly': readOnly ? '1' : '0',
  },
  h('header', null, h('strong', null, `来源引用高亮（${docId || '当前文书'} r${revision}）`)),
  visible.map((s, idx) => {
    const hid = s.highlightId || (currentMessageId ? chatSourceHighlightId(currentMessageId, s.sourceIndex ?? idx, s.docId, s.revision) : `src-${idx}`)
    const bind = currentMessageId && activeHighlightId
      ? bindSourceHighlight(activeHighlightId, currentMessageId, [s])
      : { matched: activeHighlightId === hid }
    const active = Boolean(activeHighlightId && bind.matched && activeHighlightId === hid)
    return h('div', {
      key: hid,
      className: 'jd-w156-annot-item',
      'data-highlight-id': hid,
      'data-active': active ? '1' : '0',
      'data-stale': s.stale ? '1' : '0',
      'data-coord-space': s.kind === 'pdf' ? 'pdf-token-bounds' : 'docx-offset',
      onClick: () => {
        onActiveHighlight?.(hid, s)
        onAnnotationClick?.(s)
      },
    },
    h('span', null, s.label || s.text || `来源 ${idx + 1}`),
    s.stale && h('span', { 'data-stale-badge': '1' }, ` · ${s.staleReason}`),
    s.url && h('button', { type: 'button', 'data-source-url': s.url, onClick: (e) => { e?.stopPropagation?.(); handleUrlClick(s.url) } }, '打开来源'))
  }),
  !readOnly && typeof onAnnotationCreate === 'function'
    ? h('button', { type: 'button', 'data-create-annot': '1', onClick: () => onAnnotationCreate({ docId, revision }) }, '新建标注')
    : null)
}

export default AnnotationSourceView
