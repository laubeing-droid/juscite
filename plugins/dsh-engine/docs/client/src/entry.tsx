// P02-W58（A0816）法研结果工具栏 HTML 导出动作：在 legal-research.result.actions
// 槽注册 docs-export-research-html（application scope / order 30，与 Word 导出并列）。
import { createElement, useEffect, useRef, useState, type ReactElement } from 'react'
import { buildReportHtml } from './report-html'

export interface LegalResearchResultProps {
  reportKind?: string; recordId?: string; title?: string; markdown?: string
  reportRevision?: number; recordStatus?: string; threadId?: string; turnId?: string | null
  [key: string]: unknown
}

export interface SlotRegisterFace {
  register: (
    decl: { name: string; key?: string; id: string; scope?: 'session' | 'application'; order?: number; label?: string },
    component: (props: Record<string, unknown>) => ReactElement,
  ) => () => void
}

function safeDownloadBase(value: string): string {
  const cleaned = String(value || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').replace(/\.+$/, '').trim()
  return (cleaned || '法律调研报告').slice(0, 80)
}

function revokeUrlSafe(url: string, urls: Set<string>): void {
  if (!url) return
  try { URL.revokeObjectURL(url) } catch { /* revoke 幂等 */ }
  urls.delete(url)
}

async function runHtmlExport(
  snapshot: { markdown: string; title: string; recordId: string; reportRevision: number | string; recordStatus: string },
  mountedRef: { current: boolean },
  urlsRef: { current: Set<string> },
  setNotice: (s: string) => void,
  setError: (s: string) => void,
): Promise<void> {
  let url = ''
  try {
    await Promise.resolve()
    if (!mountedRef.current) return
    const html = buildReportHtml(snapshot.markdown, { title: snapshot.title, recordId: snapshot.recordId, reportRevision: snapshot.reportRevision, recordStatus: snapshot.recordStatus })
    url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }))
    urlsRef.current.add(url)
    if (!mountedRef.current) { revokeUrlSafe(url, urlsRef.current); return }
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${safeDownloadBase(snapshot.title)}-r${snapshot.reportRevision || 'draft'}.html`
    anchor.style.display = 'none'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    setTimeout(() => revokeUrlSafe(url, urlsRef.current), 0)
    if (mountedRef.current) setNotice(`已导出 HTML（版本 r${snapshot.reportRevision || 'draft'}）`)
  } catch (failure) {
    revokeUrlSafe(url, urlsRef.current)
    if (mountedRef.current) setError(`HTML 导出失败：${failure instanceof Error ? failure.message : String(failure)}`)
  }
}

export function ExportHtmlAction(props: LegalResearchResultProps): ReactElement {
  const markdown = typeof props.markdown === 'string' ? props.markdown : ''
  const title = typeof props.title === 'string' ? props.title : ''
  const recordId = typeof props.recordId === 'string' ? props.recordId : ''
  const reportRevision = props.reportRevision ?? 0
  const recordStatus = typeof props.recordStatus === 'string' ? props.recordStatus : ''
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const mountedRef = useRef(true), urlsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      for (const u of [...urlsRef.current]) revokeUrlSafe(u, urlsRef.current)
    }
  }, [])

  const disabled = busy || markdown.trim() === '' || recordStatus === 'running'
  const exportHtml = async (): Promise<void> => {
    if (disabled) return
    setBusy(true); setError(''); setNotice('')
    try { await runHtmlExport({ markdown, title, recordId, reportRevision, recordStatus }, mountedRef, urlsRef, setNotice, setError) }
    finally { if (mountedRef.current) setBusy(false) }
  }

  return createElement('span', { 'data-export-html-action': '1', 'data-export-html-busy': busy ? '1' : '0', 'data-export-html-version': String(reportRevision), style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
    createElement('button', {
      type: 'button', disabled, 'data-export-html-button': '1', onClick: () => { void exportHtml() },
      title: `导出离线单文件 HTML（当前版本 r${reportRevision || 'draft'}）`,
      style: { height: '32px', padding: '0 12px', borderRadius: '12px', border: '1px solid var(--ds-border, #d0d5dd)', background: 'var(--ds-card-soft, #f8f9fa)', color: 'var(--ds-ink, #1f2328)', fontSize: '12px', fontWeight: 500, cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.45 : 1 },
    }, busy ? '导出 HTML…' : '导出 HTML'),
    error !== '' ? createElement('span', { role: 'alert', 'data-export-html-error': '1', style: { color: 'var(--ds-danger, #b42318)', fontSize: '11px' } }, error) : null,
    notice !== '' ? createElement('span', { role: 'status', 'data-export-html-notice': '1', style: { color: 'var(--ds-faint, #667085)', fontSize: '11px' } }, notice) : null)
}

/** 在 legal-research.result.actions 槽注册 HTML 导出动作（application scope/order 30）。 */
export function registerHtmlExportAction(ctx: { slots: SlotRegisterFace }): () => void {
  return ctx.slots.register(
    { name: 'legal-research.result.actions', key: 'docs-export-research-html', id: 'docs-export-research-html', scope: 'application', order: 30, label: '导出 HTML' },
    (ownerProps) => createElement(ExportHtmlAction, ownerProps as LegalResearchResultProps),
  )
}

export default registerHtmlExportAction
