/** 法律法规页视图（P05-W61）。拆分视图子组件，保留全部检索/高亮/字号/沿革/更新/官方来源能力。 */
import * as o from 'react'
import * as t from 'react/jsx-runtime'
import './law-library.css'

const ICONS = {
  drive: ['M5.5 5.5h13l3 9h-19l3-9Z', 'M2.5 14.5v4a1 1 0 0 0 1 1h17a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-4', 'M16 17h.01M18.5 17h.01'],
  search: ['M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Z', 'M15.5 15.5 20 20'],
  chevD: ['M6 9l6 6 6-6'], chevR: ['M9 6l6 6-6 6'], chevL: ['M15 6l-6 6 6 6'],
  file: ['M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z', 'M14 3v4h4', 'M9.5 12.5h5', 'M9.5 16h5'],
  shield: ['M12 3.5 5 6v5.3c0 4.4 3 7.6 7 9.2 4-1.6 7-4.8 7-9.2V6l-7-2.5Z', 'm9.3 11.8 2 2 3.4-3.6'],
  link: ['M10 14a4.2 4.2 0 0 0 6 0l3-3a4.24 4.24 0 0 0-6-6l-1.5 1.5', 'M14 10a4.2 4.2 0 0 0-6 0l-3 3a4.24 4.24 0 0 0 6 6L12.5 17.5'],
  arrowR: ['M4 12h15', 'm13 6 6 6-6 6'],
  scale: ['M12 4v16', 'M6 7h12', 'M6 7 3.5 13a3 3 0 0 0 5 0L6 7Z', 'M18 7l-2.5 6a3 3 0 0 0 5 0L18 7Z', 'M8.5 20h7'],
  refresh: ['M20 12a8 8 0 1 1-2.5-5.8', 'M20 3.5V8h-4.5'],
  download: ['M12 4v11', 'm7 10.5 5 5 5-5', 'M5 19.5h14'],
  warn: ['M12 4 2.8 19.5h18.4L12 4Z', 'M12 10v4.2', 'M12 16.8h.01'],
  info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'M12 10.5v5', 'M12 8h.01'],
}
const STATUS_TABS = [
  { key: 'current', label: '现行有效' }, { key: 'not_yet_effective', label: '尚未施行' },
  { key: 'amended', label: '已修改' }, { key: 'repealed', label: '已废止' },
  { key: 'expired', label: '已失效' }, { key: 'unknown', label: '未标注' }, { key: 'all', label: '全部' },
]
const STATUS_LABELS = { '01': '现行有效', '02': '尚未施行', '03': '已修改', '04': '已废止', '05': '已失效', not_yet_effective: '尚未施行', amended: '已修改', repealed: '已废止', expired: '已失效', unknown: '官方未标注' }
const FONT_KEY = 'juscite.legal-reader.font-size'
const FONT_SIZES = [16, 18, 20, 22, 24]

const Icon = ({ name, size = 16, className, style, strokeWidth = 1.6 }) => t.jsx('svg', {
  width: size, height: size, viewBox: '0 0 24 24', fill: 'none', className, style, stroke: 'currentColor', strokeWidth, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
  children: (ICONS[name] ?? ICONS.file).map((d, i) => t.jsx('path', { d }, i)),
})
const errMsg = (e) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '')
const fmtBytes = (n) => (!n ? '' : n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`)
const loadFont = () => { try { const v = Number(window.localStorage.getItem(FONT_KEY)); return FONT_SIZES.includes(v) ? v : 18 } catch { return 18 } }

function findSpans(text, query) {
  const raw = query.trim().split(/[\s,，。；;、/|]+/u).map(s => s.trim()).filter(Boolean)
  const terms = [...new Set(raw.length ? raw : [query.trim()])].sort((a, b) => b.length - a.length)
  const lower = text.toLocaleLowerCase(), spans = []
  for (const term of terms) {
    const needle = term.toLocaleLowerCase()
    for (let pos = 0; needle && pos < lower.length;) {
      const idx = lower.indexOf(needle, pos)
      if (idx < 0) break
      const end = idx + needle.length
      if (!spans.some(v => idx < v.end && end > v.start)) spans.push({ start: idx, end })
      pos = end
    }
  }
  return spans.sort((a, b) => a.start - b.start)
}

function Highlight({ text, query, detail = false }) {
  const spans = findSpans(text, query)
  if (!spans.length) return t.jsx(t.Fragment, { children: text })
  const out = []; let pos = 0
  for (const s of spans) {
    if (s.start > pos) out.push(text.slice(pos, s.start))
    out.push(t.jsx('mark', { className: detail ? 'legal-reader-match' : undefined, children: text.slice(s.start, s.end) }, `${s.start}-${s.end}`))
    pos = s.end
  }
  if (pos < text.length) out.push(text.slice(pos))
  return t.jsx(t.Fragment, { children: out })
}

function BackToCaseButton({ caseId, onBack }) {
  if (!caseId || typeof onBack !== 'function') return null
  return t.jsxs('button', {
    type: 'button', className: 'legal-source-button legal-back-case-button', 'data-action': 'back-to-case', 'data-case-id': caseId,
    onClick: onBack, title: `返回来源案件 ${caseId}`,
    children: [t.jsx(Icon, { name: 'chevL', size: 13 }), '返回案件'],
  })
}

function LawLibraryHeader({ st, disabled, onUpdate, sourceCaseId, onBackToCase }) {
  const titleText = st.updatePhase === 'available' ? `发现镜像更新 ${st.latestVersion || ''} · ${fmtBytes(st.updateBytes)}` : st.updatePhase === 'downloading' ? `正在下载镜像更新 ${st.updatePercent ?? 0}%` : st.updatePhase === 'installing' ? '正在安全安装' : st.updatePhase === 'checking' ? '正在检查镜像更新' : st.updatePhase === 'error' ? st.error || '镜像更新检查失败' : `本机法规镜像${st.complete === false ? '不完整' : '就绪'} · 指纹 ${st.dataVersion || '—'}`
  const subText = st.updatePhase === 'available' ? '点击经官方哈希链核对后安装' : st.updatePhase === 'downloading' ? `${fmtBytes(st.updateDownloadedBytes) || '0 KB'} / ${fmtBytes(st.updateBytes) || '未知大小'}` : st.updatePhase === 'installing' ? '正在校验并原子替换，请保持应用开启' : st.updatePhase === 'checking' ? '正在连接更新服务' : st.updatePhase === 'error' ? '点击重新检查' : '点击检查最新版本'
  return t.jsx('header', {
    className: 'legal-data-head',
    children: t.jsxs('div', {
      children: [
        t.jsxs('div', { className: 'legal-data-head-row', children: [t.jsx('h1', { children: '法律法规' }), t.jsx(BackToCaseButton, { caseId: sourceCaseId, onBack: onBackToCase })] }),
        t.jsx('p', { className: 'legal-data-description', children: t.jsxs(t.Fragment, { children: [t.jsx('span', { title: st.sourceName || undefined, children: '本机法规镜像 · lccc 唯一入口' }), st.sourceDatasetCount > 1 ? ` · ${st.sourceDatasetCount} 个官方数据集` : ''] }) }),
        Boolean(st.sourceCoverage?.length) && t.jsxs('details', {
          className: 'legal-coverage',
          children: [
            t.jsx('summary', { children: '查看数据覆盖范围' }),
            t.jsxs('div', {
              className: 'legal-coverage-panel',
              children: [
                t.jsxs('header', { children: [t.jsx('strong', { children: '当前已安装法规镜像' }), t.jsxs('span', { children: ['共 ', st.documentCount?.toLocaleString('zh-CN') || 0, ' 份 · 数据版本 ', st.dataVersion || '未标注'] })] }),
                t.jsx('div', {
                  className: 'legal-coverage-list',
                  children: st.sourceCoverage.map((item, i) => t.jsxs('section', {
                    children: [
                      t.jsxs('div', { children: [t.jsx('strong', { children: item.included.map(f => f.label).join('、') || item.dataset || `数据集 ${i + 1}` }), t.jsxs('span', { children: [item.catalogCount.toLocaleString('zh-CN'), ' 份'] })] }),
                      item.coverageCaveat && t.jsxs('p', { children: [t.jsx(Icon, { name: 'info', size: 13 }), item.coverageCaveat] }),
                      item.validityCaveat && t.jsxs('p', { children: [t.jsx(Icon, { name: 'warn', size: 13 }), item.validityCaveat] }),
                    ],
                  }, `${item.dataset}-${i}`)),
                }),
                t.jsx('footer', { children: '覆盖范围随法规镜像更新；检索与引用以当前已安装版本为准。' }),
              ],
            }),
          ],
        }),
        st.available && t.jsxs('button', {
          type: 'button', className: `legal-version-card is-${st.updatePhase}`, onClick: onUpdate, disabled,
          children: [
            t.jsx('span', { children: t.jsx(Icon, { name: st.updatePhase === 'available' ? 'download' : 'refresh', size: 16 }) }),
            t.jsxs('div', { children: [t.jsx('strong', { children: titleText }), t.jsx('small', { children: subText }), st.updatePhase === 'downloading' && t.jsx('i', { className: 'legal-version-progress', 'aria-label': `下载进度 ${st.updatePercent ?? 0}%`, children: t.jsx('b', { style: { width: `${st.updatePercent ?? 0}%` } }) })] }),
          ],
        }),
      ],
    }),
  })
}

function LawSearchFilters({ q, setQ, statusFilter, setStatusFilter, fieldCode, setFieldCode, authority, setAuthority, categories }) {
  return t.jsxs('section', {
    className: 'legal-search-panel',
    children: [
      t.jsxs('div', {
        className: 'legal-search-box',
        children: [
          t.jsx(Icon, { name: 'search', size: 18 }),
          t.jsx('input', { value: q, onChange: e => setQ(e.target.value), placeholder: '搜索法规名称、文号，例如：劳动合同 诉讼费用', autoFocus: true }),
          q && t.jsx('button', { type: 'button', onClick: () => setQ(''), 'aria-label': '清空搜索', children: '×' }),
        ],
      }),
      t.jsxs('div', {
        className: 'legal-filters',
        children: [
          t.jsx('div', { className: 'legal-status-tabs', children: STATUS_TABS.map(tab => t.jsx('button', { type: 'button', 'aria-pressed': statusFilter === tab.key, className: statusFilter === tab.key ? 'active' : '', onClick: () => setStatusFilter(tab.key), children: tab.label }, tab.key)) }),
          t.jsxs('label', { children: [t.jsx('span', { children: '文件类型原码' }), t.jsxs('select', { value: fieldCode, onChange: e => setFieldCode(e.target.value), children: [t.jsx('option', { value: '', children: '全部（未核字典）' }), categories.map(c => t.jsxs('option', { value: c.key, children: [c.label, ' · ', c.count] }, c.key))] })] }),
          t.jsxs('label', { children: [t.jsx('span', { children: '地区 / 制定机关' }), t.jsx('input', { value: authority, onChange: e => setAuthority(e.target.value), placeholder: '例如：深圳市、广东省人大' })] }),
        ],
      }),
    ],
  })
}

function LawResultColumn({ loading, items, total, page, totalPages, setPage, statusFilter, hasFilters, resetFilters, activeId, openDoc, q }) {
  return t.jsxs('section', {
    className: `legal-result-column${loading ? ' is-loading' : ''}`, 'aria-busy': loading,
    children: [
      t.jsx('span', { className: 'legal-result-progress', 'aria-hidden': true }),
      t.jsxs('div', {
        className: 'legal-result-summary',
        children: [
          t.jsxs('div', { children: [t.jsx('strong', { children: loading ? '检索中' : total.toLocaleString('zh-CN') }), t.jsx('span', { children: loading ? '请稍候…' : '份法规' }), statusFilter === 'current' && t.jsx('em', { children: '仅含官方标注现行有效的文件；未标注效力的在「未标注」组单独核对' }), !['current', 'all'].includes(statusFilter) && t.jsx('em', { children: '包含非现行依据，引用前请核对适用时间' })] }),
          hasFilters && t.jsx('button', { type: 'button', onClick: resetFilters, children: '重置筛选' }),
        ],
      }),
      !loading && items.length === 0
        ? t.jsxs('div', { className: 'legal-empty', children: [t.jsx('span', { className: 'legal-empty-icon', children: t.jsx(Icon, { name: 'search', size: 24 }) }), t.jsx('strong', { children: '没有找到匹配法规' }), t.jsx('span', { children: '尝试缩短关键词，或调整效力状态和筛选。' }), hasFilters && t.jsx('button', { type: 'button', onClick: resetFilters, children: '清除全部筛选' })] })
        : t.jsx('div', {
          className: 'legal-result-list',
          children: items.map(item => t.jsxs('button', {
            type: 'button', className: `legal-result-card${activeId === item.id ? ' active' : ''}`, onClick: () => void openDoc(item.id),
            children: [
              t.jsxs('div', { className: 'legal-result-title', children: [t.jsx('strong', { children: t.jsx(Highlight, { text: item.title, query: q }) }), t.jsx('span', { className: `legal-status s-${item.status}`, children: STATUS_LABELS[item.status] || '官方未标注' })] }),
              t.jsxs('div', { className: 'legal-result-meta', children: [t.jsx('span', { children: item.category || '法律文件' }), item.documentNumber && t.jsxs(t.Fragment, { children: [t.jsx('i', {}), t.jsx('span', { children: item.documentNumber })] }), item.issuingAuthority && t.jsxs(t.Fragment, { children: [t.jsx('i', {}), t.jsx('span', { children: item.issuingAuthority })] }), item.effectiveDate && t.jsxs(t.Fragment, { children: [t.jsx('i', {}), t.jsxs('span', { children: [item.effectiveDate, ' 施行'] })] })] }),
              item.snippet && t.jsxs('p', { children: [item.articleNo && t.jsxs('b', { children: [item.articleNo, '　'] }), t.jsx(Highlight, { text: item.snippet, query: q })] }),
              t.jsxs('footer', { children: [t.jsx('span', { children: item.contentAvailability === 'metadata_only' ? '仅目录元数据' : item.articleCount ? `${item.articleCount} 条` : '全文文件' }), t.jsxs('span', { children: [item.contentAvailability === 'metadata_only' ? '查看目录信息' : '查看全文', t.jsx(Icon, { name: 'arrowR', size: 13 })] })] }),
            ],
          }, item.id)),
        }),
      totalPages > 1 && t.jsxs('div', { className: 'legal-pagination', children: [t.jsx('button', { disabled: page <= 1, onClick: () => setPage(p => p - 1), children: '上一页' }), t.jsxs('span', { children: [page, ' / ', totalPages] }), t.jsx('button', { disabled: page >= totalPages, onClick: () => setPage(p => p + 1), children: '下一页' })] }),
    ],
  })
}

function LawDetailPanel({ doc, loading, fontSize, setFontSize, detailQuery, setDetailQuery, matchIdx, matchCount, stepMatch, detailRef, searchInputRef, fontMenuRef, onClose, openDoc, lawApi, sourceCaseId, onBackToCase }) {
  return t.jsxs('aside', {
    ref: detailRef, className: 'legal-detail-panel', style: { '--legal-reader-font-size': `${fontSize}px` },
    children: [
      t.jsxs('header', {
        children: [
          t.jsx('button', { type: 'button', className: 'legal-detail-close', onClick: onClose, 'aria-label': '关闭详情', children: '×' }),
          t.jsxs('div', { className: 'legal-detail-title-row', children: [t.jsx('span', { className: `legal-status s-${doc.status}`, children: STATUS_LABELS[doc.status] || '官方未标注' }), t.jsx('h2', { children: doc.title })] }),
          t.jsxs('div', {
            className: 'legal-detail-info-row',
            children: [
              t.jsxs('div', { className: 'legal-detail-meta', children: [doc.documentNumber && t.jsxs('span', { children: [t.jsx('b', { children: '文号' }), doc.documentNumber] }), doc.issuingAuthority && t.jsxs('span', { children: [t.jsx('b', { children: '制定机关' }), doc.issuingAuthority] }), doc.publicationDate && t.jsxs('span', { children: [t.jsx('b', { children: '公布日期' }), doc.publicationDate] }), doc.effectiveDate && t.jsxs('span', { children: [t.jsx('b', { children: '施行日期' }), doc.effectiveDate] })] }),
              t.jsxs('div', { className: 'legal-detail-actions', children: [t.jsx(BackToCaseButton, { caseId: sourceCaseId, onBack: onBackToCase }), t.jsxs('button', { type: 'button', className: 'legal-source-button', title: doc.sourceUrl || '镜像未提供原文链接', onClick: () => lawApi.openSource({ id: doc.id, url: doc.sourceUrl }), children: [t.jsx(Icon, { name: 'link', size: 13 }), '官方来源'] })] }),
            ],
          }),
        ],
      }),
      t.jsxs('div', {
        className: 'legal-reader-toolbar',
        children: [
          t.jsxs('details', {
            ref: fontMenuRef, className: 'legal-reader-font-menu',
            children: [
              t.jsxs('summary', { 'aria-label': `正文字号 ${fontSize} 像素`, children: [t.jsx('span', { className: 'legal-reader-font-glyph', children: 'Aa' }), t.jsx('span', { className: 'legal-reader-font-value', children: fontSize }), t.jsx(Icon, { name: 'chevD', size: 12 })] }),
              t.jsxs('div', { className: 'legal-reader-font-popover', children: [t.jsxs('header', { children: [t.jsx('strong', { children: '正文字号' }), t.jsxs('span', { children: [fontSize, 'px'] })] }), t.jsx('div', { children: FONT_SIZES.map(sz => t.jsx('button', { type: 'button', className: fontSize === sz ? 'active' : '', 'aria-pressed': fontSize === sz, onClick: () => { setFontSize(sz); fontMenuRef.current?.removeAttribute('open') }, children: sz }, sz)) })] }),
            ],
          }),
          t.jsxs('div', {
            className: `legal-reader-search${detailQuery ? ' has-query' : ''}`,
            children: [
              t.jsx(Icon, { name: 'search', size: 15 }),
              t.jsx('input', { ref: searchInputRef, value: detailQuery, onChange: e => setDetailQuery(e.target.value), onKeyDown: e => { if (e.key === 'Enter') { e.preventDefault(); stepMatch(e.shiftKey ? -1 : 1) } }, placeholder: '在正文中搜索（Ctrl+F）', 'aria-label': '在法规正文中搜索' }),
              detailQuery && t.jsxs('span', { className: 'legal-reader-search-count', children: [matchCount ? Math.min(matchIdx + 1, matchCount) : 0, ' / ', matchCount] }),
              detailQuery && t.jsx('button', { type: 'button', onClick: () => stepMatch(-1), disabled: !matchCount, 'aria-label': '上一个匹配', children: t.jsx(Icon, { name: 'chevL', size: 14 }) }),
              detailQuery && t.jsx('button', { type: 'button', onClick: () => stepMatch(1), disabled: !matchCount, 'aria-label': '下一个匹配', children: t.jsx(Icon, { name: 'chevR', size: 14 }) }),
              detailQuery && t.jsx('button', { type: 'button', className: 'legal-reader-search-clear', onClick: () => { setDetailQuery(''); searchInputRef.current?.focus() }, 'aria-label': '清空正文搜索', children: '×' }),
            ],
          }),
        ],
      }),
      t.jsx('div', {
        className: 'legal-detail-body',
        children: loading ? t.jsx('div', { className: 'legal-detail-loading', children: '正在加载法规全文…' }) : t.jsxs(t.Fragment, {
          children: [
            doc.status !== '01' && t.jsxs('div', { className: 'legal-validity-warning', children: [t.jsx(Icon, { name: 'warn', size: 15 }), t.jsxs('span', { children: [t.jsx('strong', { children: STATUS_LABELS[doc.status] || '官方未标注' }), '　本文件不是已核验的现行依据，引用前请结合行为发生时间和后续沿革核对；「法规核验」页可按具体时点走效力闸。'] })] }),
            doc.contentAvailability === 'metadata_only' && t.jsxs('div', { className: 'legal-content-warning', children: [t.jsx(Icon, { name: 'warn', size: 15 }), t.jsxs('span', { children: [t.jsx('strong', { children: '官方仅提供目录元数据' }), '　可按标题、文号和制定机关发现本文件，但当前镜像没有可核验正文，不能据此引用具体条文。请通过「官方来源」另行核验原文。'] })] }),
            doc.contentAvailability === 'ocr_text' && t.jsxs('div', { className: 'legal-content-warning', children: [t.jsx(Icon, { name: 'warn', size: 15 }), t.jsxs('span', { children: [t.jsx('strong', { children: '图片 OCR 文本，引用前必须核对原图' }), '　本页文字由本机从官方页面图片识别，可用于检索和定位，但不作为已核验条文证据。请点击「官方来源」逐字核对后再引用。'] })] }),
            doc.history.length > 1 && t.jsxs('section', { className: 'legal-history', children: [t.jsx('h3', { children: '版本沿革' }), t.jsx('div', { children: doc.history.map((h, i) => t.jsxs('button', { type: 'button', className: h.bbbs === doc.id || h.highLight ? 'current' : '', disabled: !h.bbbs || h.bbbs === doc.id, onClick: () => h.bbbs && void openDoc(h.bbbs), children: [t.jsx('span', { children: h.gbrq || '日期未标注' }), t.jsx('strong', { children: h.bbbs === doc.id || h.highLight ? '当前查看' : h.status ? STATUS_LABELS[h.status] || '查看版本' : '查看版本' })] }, `${h.bbbs || h.gbrq || i}`)) })] }),
            doc.contentAvailability !== 'metadata_only' && doc.preamble && t.jsx('div', { className: 'legal-preamble', children: t.jsx(Highlight, { text: doc.preamble, query: detailQuery, detail: true }) }),
            t.jsx('div', { className: 'legal-articles', children: doc.articles.map(a => t.jsxs('article', { id: `law-article-${a.index}`, children: [a.context.length > 0 && t.jsx('div', { className: 'legal-article-context', children: t.jsx(Highlight, { text: a.context.join('　'), query: detailQuery, detail: true }) }), a.articleNo && t.jsx('h3', { children: t.jsx(Highlight, { text: a.articleNo, query: detailQuery, detail: true }) }), t.jsx('p', { children: t.jsx(Highlight, { text: a.content, query: detailQuery, detail: true }) })] }, a.index)) }),
          ],
        }),
      }),
    ],
  })
}

function LawSetupView({ st, ready, busy, disabled, error, lawApi, onUpdate }) {
  const title = ready ? st.updatePhase === 'downloading' ? '正在下载法规镜像' : st.updatePhase === 'installing' ? '正在安装法规镜像' : '获取本机法规镜像' : '正在读取法规镜像状态'
  const cta = ready ? st.updatePhase === 'checking' ? '正在获取下载信息…' : st.updatePhase === 'downloading' ? `正在下载 ${st.updatePercent ?? 0}%` : st.updatePhase === 'installing' ? '正在安装…' : busy ? '正在准备下载…' : st.updatePhase === 'error' || error ? '重试' : '检查并获取镜像更新' : '正在读取…'
  return t.jsx('section', {
    className: 'legal-setup', 'aria-labelledby': 'legal-setup-title', 'aria-busy': disabled,
    children: t.jsxs('div', {
      className: 'legal-setup-card',
      children: [
        t.jsx('span', { className: 'legal-setup-icon', children: t.jsx(Icon, { name: 'scale', size: 26 }) }),
        t.jsx('h2', { id: 'legal-setup-title', children: title }),
        t.jsx('p', { children: '安装本机法规镜像后，可检索法规名称、文号，并阅读原文；全程本机读取，不要求任何第三方账号。' }),
        t.jsxs('div', { className: 'legal-setup-benefits', children: [t.jsxs('span', { children: [t.jsx(Icon, { name: 'drive', size: 14 }), '本地存储 · 离线查阅'] }), t.jsxs('span', { children: [t.jsx(Icon, { name: 'shield', size: 14 }), '安装经官方哈希链核对'] })] }),
        t.jsxs('div', {
          className: 'legal-setup-download',
          children: [
            t.jsx('div', {
              className: 'legal-setup-status', role: 'status',
              children: st.updatePhase === 'downloading' ? t.jsxs(t.Fragment, { children: [t.jsxs('strong', { children: ['下载进度 ', st.updatePercent ?? 0, '%'] }), t.jsxs('span', { children: [fmtBytes(st.updateDownloadedBytes) || '0 KB', ' / ', fmtBytes(st.updateBytes) || '正在获取大小'] })] })
                : st.updatePhase === 'installing' ? t.jsxs(t.Fragment, { children: [t.jsx('strong', { children: '正在校验并安装，请保持应用开启' }), t.jsx('span', { children: '完成后自动进入检索页面' })] })
                  : t.jsxs(t.Fragment, { children: [t.jsx('strong', { children: st.updateBytes ? `下载大小 ${fmtBytes(st.updateBytes)}` : '镜像更新需要联网' }), t.jsx('span', { children: '更新只经现有镜像更新入口，完成后自动启用' })] }),
            }),
            st.updatePhase === 'downloading' && t.jsx('div', { className: 'legal-setup-progress', role: 'progressbar', 'aria-label': '法规镜像下载进度', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': st.updatePercent ?? 0, children: t.jsx('span', { style: { width: `${st.updatePercent ?? 0}%` } }) }),
            (error || st.updatePhase === 'error') && t.jsxs('div', { className: 'legal-setup-error', role: 'alert', children: [t.jsx(Icon, { name: 'warn', size: 16 }), t.jsx('span', { children: error || st.error || '镜像不可用或更新检查失败，请检查本机镜像安装状态后重试。' })] }),
            t.jsxs('button', { type: 'button', className: 'legal-setup-action', onClick: onUpdate, disabled: disabled || !lawApi, children: [t.jsx(Icon, { name: disabled ? 'refresh' : 'download', size: 16 }), cta] }),
            t.jsx('small', { children: '更新期间可使用其他功能，返回此页查看进度。' }),
          ],
        }),
      ],
    }),
  })
}

function useDetailHighlights(doc, detailQuery, setDetailQuery, matchIdx, setMatchIdx, detailRef, searchInputRef, fontMenuRef) {
  const matchCount = o.useMemo(() => {
    if (!doc || !detailQuery.trim()) return 0
    return findSpans([doc.preamble || '', ...doc.articles.flatMap(a => [a.context.join('　'), a.articleNo || '', a.content])].join('\n'), detailQuery).length
  }, [doc, detailQuery])
  o.useEffect(() => { setMatchIdx(0) }, [doc?.id, detailQuery])
  o.useEffect(() => {
    const els = detailRef.current?.querySelectorAll('.legal-reader-match')
    if (!els?.length || !detailQuery.trim()) return
    els.forEach(el => el.classList.remove('is-current'))
    const hit = els[Math.min(matchIdx, els.length - 1)]
    hit?.classList.add('is-current'); hit?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [matchIdx, doc?.id, matchCount, detailQuery])
  o.useEffect(() => {
    if (!doc) return
    const onKey = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLocaleLowerCase() === 'f') { e.preventDefault(); searchInputRef.current?.focus(); searchInputRef.current?.select() }
      else if (e.key === 'Escape' && document.activeElement === searchInputRef.current) { setDetailQuery(''); searchInputRef.current?.blur() }
    }
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey)
  }, [doc])
  o.useEffect(() => {
    const onPtr = e => { const m = fontMenuRef.current; if (m?.open && !m.contains(e.target)) m.removeAttribute('open') }
    document.addEventListener('pointerdown', onPtr); return () => document.removeEventListener('pointerdown', onPtr)
  }, [])
  return matchCount
}

function useLawMirrorStatus(lawApi, setError) {
  const [st, setSt] = o.useState({ available: false, updatePhase: 'idle' }), [ready, setReady] = o.useState(false), [updBusy, setUpdBusy] = o.useState(false)
  const updLock = o.useRef(false), [categories, setCategories] = o.useState([])
  o.useEffect(() => {
    if (!lawApi) { setReady(true); setError('法规库接口未接入：请确认 legal 插件已启用。'); return }
    let dead = false
    lawApi.status().then(async s => {
      if (dead) return
      setSt(s); setReady(true)
      if (!s.available && ['idle', 'current'].includes(s.updatePhase)) { setSt({ ...s, updatePhase: 'checking' }); const next = await lawApi.updateCheck(); if (!dead) setSt(next) }
    }).catch(e => { if (!dead) { setReady(true); setError(errMsg(e)) } })
    return () => { dead = true }
  }, [])
  o.useEffect(() => {
    if (!st.available || !lawApi) return
    let dead = false
    lawApi.facets().then(f => { if (!dead) setCategories(f?.categories || []) }).catch(e => { if (!dead) setError(errMsg(e)) })
    return () => { dead = true }
  }, [st.available, st.dataVersion])
  const triggerUpdate = async () => {
    if (!lawApi || updLock.current || ['checking', 'downloading', 'installing'].includes(st.updatePhase)) return
    updLock.current = true; setUpdBusy(true); setError('')
    try {
      let cur = st
      if (cur.updatePhase !== 'available') { cur = await lawApi.updateCheck(); setSt(cur) }
      if ((!st.available || st.updatePhase === 'available') && cur.updatePhase === 'available') setSt(await lawApi.updateInstall())
      else if (!cur.available && cur.updatePhase === 'current') setError('本机法规镜像已是可用状态，没有可下载的更新。')
    } catch (e) { setError(errMsg(e)) } finally { updLock.current = false; setUpdBusy(false) }
  }
  return { st, ready, updBusy, categories, triggerUpdate, disabled: !ready || updBusy || ['checking', 'downloading', 'installing'].includes(st.updatePhase) }
}

function LawLibraryView({ lawApi, navigationTarget, onNavigateApplication }) {
  const [error, setError] = o.useState(''), { st, ready, updBusy, categories, triggerUpdate, disabled } = useLawMirrorStatus(lawApi, setError)
  const [q, setQ] = o.useState(''), [statusFilter, setStatusFilter] = o.useState('current'), [fieldCode, setFieldCode] = o.useState(''), [authority, setAuthority] = o.useState('')
  const [items, setItems] = o.useState([]), [total, setTotal] = o.useState(0), [page, setPage] = o.useState(1), [loading, setLoading] = o.useState(false)
  const [activeId, setActiveId] = o.useState(''), [doc, setDoc] = o.useState(null), [docLoading, setDocLoading] = o.useState(false)
  const [fontSize, setFontSize] = o.useState(loadFont), [detailQuery, setDetailQuery] = o.useState(''), [matchIdx, setMatchIdx] = o.useState(0)
  const detailRef = o.useRef(null), searchInputRef = o.useRef(null), fontMenuRef = o.useRef(null), pageSize = 20
  const sourceCaseId = typeof navigationTarget?.caseId === 'string' ? navigationTarget.caseId.trim() : ''
  const onBackToCase = o.useMemo(() => (sourceCaseId && typeof onNavigateApplication === 'function' ? () => {
    if (onNavigateApplication('juscite-cases-workbench', { caseId: sourceCaseId }) === false) setError('案件入口暂不可用，请稍后重试。')
  } : null), [sourceCaseId, onNavigateApplication])
  const runSearch = o.useCallback(async () => {
    if (!st.available || !lawApi) return
    setLoading(true); setError('')
    try { const r = await lawApi.search({ q, status: statusFilter, fieldCode: fieldCode || undefined, authority: authority.trim() || undefined, page, pageSize }); setItems(r.items || []); setTotal(r.total || 0) }
    catch (e) { setItems([]); setTotal(0); setError(errMsg(e)) } finally { setLoading(false) }
  }, [authority, fieldCode, page, q, statusFilter, st.available, st.dataVersion])
  o.useEffect(() => { const id = window.setTimeout(() => void runSearch(), q ? 260 : 0); return () => window.clearTimeout(id) }, [runSearch, q])
  o.useEffect(() => { setPage(1) }, [q, statusFilter, fieldCode, authority])
  o.useEffect(() => { try { window.localStorage.setItem(FONT_KEY, String(fontSize)) } catch {} }, [fontSize])
  const openDoc = o.useCallback(async id => {
    if (!lawApi) return
    setActiveId(id); setDetailQuery(''); setMatchIdx(0); setDocLoading(true)
    try { setDoc(await lawApi.get({ id })) } catch (e) { setError(errMsg(e)) } finally { setDocLoading(false) }
  }, [])
  const matchCount = useDetailHighlights(doc, detailQuery, setDetailQuery, matchIdx, setMatchIdx, detailRef, searchInputRef, fontMenuRef)
  const hasFilters = !!(q.trim() || statusFilter !== 'current' || fieldCode || authority.trim())
  const resetFilters = () => { setQ(''); setStatusFilter('current'); setFieldCode(''); setAuthority('') }
  return t.jsxs('div', {
    className: 'juscite-law-library',
    children: [
      t.jsx(LawLibraryHeader, { st, disabled, onUpdate: () => void triggerUpdate(), sourceCaseId, onBackToCase }),
      st.available ? t.jsxs(t.Fragment, {
        children: [
          t.jsx(LawSearchFilters, { q, setQ, statusFilter, setStatusFilter, fieldCode, setFieldCode, authority, setAuthority, categories }),
          error && t.jsxs('div', { className: 'legal-data-error', children: [t.jsx(Icon, { name: 'warn', size: 15 }), error] }),
          t.jsxs('div', {
            className: `legal-data-workspace${doc ? ' with-detail' : ''}`,
            children: [
              t.jsx(LawResultColumn, { loading, items, total, page, totalPages: Math.max(1, Math.ceil(total / pageSize)), setPage, statusFilter, hasFilters, resetFilters, activeId, openDoc, q }),
              doc && t.jsx(LawDetailPanel, { doc, loading: docLoading, fontSize, setFontSize, detailQuery, setDetailQuery, matchIdx, matchCount, stepMatch: d => matchCount && setMatchIdx(i => (i + d + matchCount) % matchCount), detailRef, searchInputRef, fontMenuRef, onClose: () => { setDoc(null); setActiveId('') }, openDoc, lawApi, sourceCaseId, onBackToCase }),
            ],
          }),
        ],
      }) : t.jsx(LawSetupView, { st, ready, busy: updBusy, disabled, error, lawApi, onUpdate: () => void triggerUpdate() }),
    ],
  })
}

export { LawLibraryView }
