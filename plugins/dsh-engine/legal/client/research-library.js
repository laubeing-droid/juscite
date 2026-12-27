/** 法规核验视图（P05-W61，K0196 缺口补齐）。 */
import * as o from 'react'
import { citationText } from './law-api.js'
import './law-library.css'

const h = o.createElement
export { citationText }

function ResearchDocResult({ doc, gate, historical, hasText, dialog, canCopyCurrentCitation, copied, copyCitation }) {
  return h('div', null,
    h('div', { className: 'legal-result-title' }, h('strong', null, doc.title || ''), h('span', { className: `legal-status s-${doc.status}` }, doc.statusLabel || doc.status || '官方未标注')),
    h('div', { className: 'legal-result-meta' }, doc.documentNumber && h('span', null, `文号 ${doc.documentNumber}`), doc.issuingAuthority && h('span', null, doc.issuingAuthority), doc.publicationDate && h('span', null, `${doc.publicationDate}公布`), doc.effectiveDate && h('span', null, `${doc.effectiveDate}施行`)),
    historical && h('strong', null, '历史版本，仅供回读，不作现行依据'),
    h('button', { type: 'button', className: 'legal-setup-action', onClick: () => dialog.current.showModal() }, '查看依据'),
    h('dialog', { ref: dialog, className: 'legal-basis', 'aria-label': '法律依据' },
      h('button', { type: 'button', className: 'legal-setup-action', onClick: () => dialog.current.close() }, '关闭'),
      h('h3', null, doc.title),
      h('p', null, '版本标识 ' + doc.id + ' · 公布 ' + (doc.publicationDate || '未取得') + ' · 施行 ' + (doc.effectiveDate || '未取得')),
      h('p', null, '适用时点 ' + (doc.asOf || '未指定') + ' · ' + (doc.statusLabel || '状态未核') + ' · ' + (gate?.decision || 'UNKNOWN')),
      historical && h('strong', null, '历史版本，不作现行依据'),
      doc.sourceUrl && h('p', null, doc.sourceUrl),
      !hasText ? h('p', null, '正文未取得') : doc.articles.map(a => h('section', { key: a.index }, h('strong', null, a.articleNo || '条号未取得'), h('p', null, a.content?.trim() || '正文未取得'))),
      doc.capped && h('p', null, '仅显示已取得的条文，未取得完整正文。')),
    gate && h('div', { className: `legal-research-gate is-${gate.decision.toLowerCase()}`, role: 'status' }, `引证闸：${gate.decision}（${gate.code}）${gate.reasons?.length ? '；' + gate.reasons.join('；') : ''}`),
    h('button', { type: 'button', className: 'legal-research-copy', onClick: () => void copyCitation(), disabled: !canCopyCurrentCitation, title: canCopyCurrentCitation ? '复制现行引文' : '闸不允许时不可作现行引文复制' }, copied ? '已复制现行引文' : '复制现行引文'),
    !doc.asOf && h('p', { className: 'legal-research-link-note' }, '未给时点：闸按缺时点 fail-closed（UNKNOWN），不签现行。'))
}

export function ResearchLibraryView({ lawApi }) {
  const [query, setQuery] = o.useState(''), [asOf, setAsOf] = o.useState(''), [busy, setBusy] = o.useState(false), [error, setError] = o.useState('')
  const [doc, setDoc] = o.useState(null), [navigation, setNavigation] = o.useState(null), [navigationError, setNavigationError] = o.useState(''), [copied, setCopied] = o.useState(false)
  const revision = o.useRef(0), dialog = o.useRef(null)
  o.useEffect(() => {
    let active = true
    lawApi.referenceMaterial('fi-official-sources-navigation').then(v => { if (active) setNavigation(v) }).catch(e => { if (active) setNavigationError(e.message) })
    return () => { active = false }
  }, [lawApi])
  const invalidate = () => { revision.current++; setBusy(false); setDoc(null); setError(''); setCopied(false) }
  const lookup = async () => {
    if (!lawApi || !query.trim()) return
    invalidate(); const cur = revision.current; setBusy(true)
    try { const v = await lawApi.get({ id: query.trim(), asOf: asOf.trim() || undefined }); if (cur === revision.current) setDoc({ ...v, asOf: asOf.trim() }) }
    catch (e) { if (cur === revision.current) setError(e instanceof Error ? e.message : String(e)) }
    finally { if (cur === revision.current) setBusy(false) }
  }
  const gate = doc?.citation, historical = ['03', '04', '05'].includes(doc?.status), hasText = doc?.articles?.some(a => a.content?.trim())
  const canCopyCurrentCitation = !!(hasText && !historical && doc.asOf && gate?.decision === 'ALLOWED' && gate.signs_current)
  const copyCitation = async () => {
    if (!canCopyCurrentCitation || !doc) return
    const cur = revision.current
    try { await navigator.clipboard.writeText(citationText(doc, gate, doc.asOf)); if (cur === revision.current) setCopied(true) }
    catch { if (cur === revision.current) setError('剪贴板不可用：引用单未能复制') }
  }
  return h('section', { className: 'juscite-law-library legal-research', 'aria-label': '法规核验' },
    h('h2', { style: { margin: '0', fontSize: '16px' } }, '法规核验（按具体时点）'),
    h('p', { className: 'legal-data-description', style: { margin: '4px 0 0' } }, '输入法规名称、文号或 WJBS，选适用时点（YYYYMMDD，可空）；效力按本机镜像 + 时点核对，闸不允许不作现行引文复制。'),
    h('div', { className: 'legal-research-form' },
      h('input', { value: query, onChange: e => { invalidate(); setQuery(e.target.value) }, placeholder: '法规名称 / 文号 / WJBS', 'aria-label': '法规定位词' }),
      h('input', { name: 'asOf', value: asOf, onChange: e => { invalidate(); setAsOf(e.target.value) }, placeholder: '时点 YYYYMMDD', 'aria-label': '适用时点' }),
      h('button', { type: 'button', className: 'legal-setup-action', onClick: () => void lookup(), disabled: busy || !query.trim() || !lawApi }, busy ? '核验中…' : '核验')),
    error && h('div', { className: 'legal-data-error', role: 'alert' }, error),
    doc && h(ResearchDocResult, { doc, gate, historical, hasText, dialog, canCopyCurrentCitation, copied, copyCitation }),
    navigationError && h('p', { role: 'alert' }, '法源导航未取得：' + navigationError),
    navigation && h('section', { 'aria-label': navigation.title }, h('h3', null, navigation.title), h('p', null, navigation.note), navigation.sources.map(s => h('button', { key: s.name, type: 'button', className: 'legal-setup-action', onClick: () => lawApi.openSource({ url: s.url }) }, s.name + ' · ' + s.role))),
    h('p', { className: 'legal-research-link-note' }, '离线可用本机镜像；在线官方检索需在设置中配置对应连接（元典/企查查等仅在真实授权连通时才可标已连接）。'))
}
