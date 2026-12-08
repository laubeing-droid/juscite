/**
 * 法规核验视图（P05-W61，K0196 缺口补齐）：主法律页（LawLibraryView）已有
 * 目录/检索入口；本视图只补现页实缺的消费段——
 *   检索/定位 → 条文详情 → 选时点（asOf）看效力 → 引证闸允许才可作现行引文复制。
 * 在线连接：当前壳未给插件跳设置页的通道（onNavigateApplication 只收
 * sidebar.pages 的 key），故只如实提示去设置配置，不复制密钥表单、不伪报已连接。
 * 离线可用：查询全走本机镜像 HTTP 面，无需外网。
 */
import * as o from 'react';
import { citationText } from './law-api.js';
import './law-library.css';

const h = o.createElement

export { citationText }

export function ResearchLibraryView({ lawApi }) {
  const [query, setQuery] = o.useState('')
  const [asOf, setAsOf] = o.useState('')
  const [busy, setBusy] = o.useState(false)
  const [error, setError] = o.useState('')
  const [doc, setDoc] = o.useState(null)
  const [gate, setGate] = o.useState(null)
  const [copied, setCopied] = o.useState(false)

  const lookup = async () => {
    if (!lawApi || !query.trim()) return
    setBusy(true), setError(''), setCopied(false), setDoc(null), setGate(null)
    try {
      const value = await lawApi.get({ id: query.trim(), asOf: asOf.trim() || undefined })
      setDoc(value)
      setGate(value.citation || null)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  const canCopyCurrentCitation = !!gate && gate.decision === 'ALLOWED'
  const copyCitation = async () => {
    if (!canCopyCurrentCitation || !doc) return
    const text = citationText(doc, gate, asOf.trim())
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      setError('剪贴板不可用：引用单未能复制')
    }
  }

  return h('section', { className: 'legal-research', 'aria-label': '法规核验' },
    h('h2', { style: { margin: '0', fontSize: '16px' } }, '法规核验（按具体时点）'),
    h('p', { className: 'legal-data-description', style: { margin: '4px 0 0' } },
      '输入法规名称、文号或 WJBS，选适用时点（YYYYMMDD，可空）；效力按本机镜像 + 时点核对，闸不允许不作现行引文复制。'),
    h('div', { className: 'legal-research-form' },
      h('input', {
        value: query,
        onChange: e => setQuery(e.target.value),
        placeholder: '法规名称 / 文号 / WJBS',
        'aria-label': '法规定位词',
      }),
      h('input', {
        name: 'asOf',
        value: asOf,
        onChange: e => setAsOf(e.target.value),
        placeholder: '时点 YYYYMMDD',
        'aria-label': '适用时点',
      }),
      h('button', { type: 'button', className: 'legal-setup-action', onClick: () => void lookup(), disabled: busy || !query.trim() || !lawApi },
        busy ? '核验中…' : '核验'),
    ),
    error && h('div', { className: 'legal-data-error', role: 'alert' }, error),
    doc && h('div', null,
      h('div', { className: 'legal-result-title' },
        h('strong', null, doc.title || ''),
        h('span', { className: `legal-status s-${doc.status}` }, doc.statusLabel || doc.status || '官方未标注'),
      ),
      h('div', { className: 'legal-result-meta' },
        doc.documentNumber && h('span', null, `文号 ${doc.documentNumber}`),
        doc.issuingAuthority && h('span', null, doc.issuingAuthority),
        doc.publicationDate && h('span', null, `${doc.publicationDate}公布`),
        doc.effectiveDate && h('span', null, `${doc.effectiveDate}施行`),
      ),
      gate && h('div', { className: `legal-research-gate is-${gate.decision.toLowerCase()}`, role: 'status' },
        `引证闸：${gate.decision}（${gate.code}）${gate.reasons?.length ? '；' + gate.reasons.join('；') : ''}`),
      h('button', {
        type: 'button',
        className: 'legal-research-copy',
        onClick: () => void copyCitation(),
        disabled: !canCopyCurrentCitation,
        title: canCopyCurrentCitation ? '复制现行引文' : '闸不允许时不可作现行引文复制',
      }, copied ? '已复制现行引文' : '复制现行引文'),
      !gate && h('p', { className: 'legal-research-link-note' }, '未给时点：闸按缺时点 fail-closed（UNKNOWN），不签现行。'),
    ),
    h('p', { className: 'legal-research-link-note' },
      '离线可用本机镜像；在线官方检索需在设置中配置对应连接（本页不内嵌任何密钥表单；元典/企查查等仅在真实授权连通时才可标已连接）。'),
  )
}
