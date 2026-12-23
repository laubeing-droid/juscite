// P02-W58（A0816）法研结果工具栏 HTML 导出动作：在 legal-research.result.actions
// 槽注册 docs-export-research-html（application scope / order 30，与 Word 导出并列）。
// 只消费宿主真实 ownerProps（reportKind/recordId/title/markdown/reportRevision/
// recordStatus/threadId/turnId）；markdown 为 editedSummary ?? summary 完整原文。
// 纯浏览器侧生成单文件 HTML Blob，不落模板/render/研究副状态，不发模型请求；
// 组件卸载清理未释放的 ObjectURL；CSS 只在导出的 HTML 文档内，不注入全局。
import { createElement, useEffect, useRef, useState, type ReactElement } from 'react'
import { buildReportHtml } from './report-html'

export interface LegalResearchResultProps {
  reportKind?: string
  recordId?: string
  title?: string
  markdown?: string
  reportRevision?: number
  recordStatus?: string
  threadId?: string
  turnId?: string | null
  [key: string]: unknown
}

export interface SlotRegisterFace {
  register: (
    decl: { name: string; key?: string; id: string; scope?: 'session' | 'application'; order?: number; label?: string },
    component: (props: Record<string, unknown>) => ReactElement,
  ) => () => void
}

function safeDownloadBase(value: string): string {
  const cleaned = String(value || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/\.+$/, '')
    .trim()
  return (cleaned || '法律调研报告').slice(0, 80)
}

export function ExportHtmlAction(props: LegalResearchResultProps): ReactElement {
  const markdown = typeof props.markdown === 'string' ? props.markdown : ''
  const title = typeof props.title === 'string' ? props.title : ''
  const recordId = typeof props.recordId === 'string' ? props.recordId : ''
  const reportRevision = props.reportRevision ?? 0
  const recordStatus = typeof props.recordStatus === 'string' ? props.recordStatus : ''
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const mountedRef = useRef(true)
  const urlsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      for (const url of urlsRef.current) {
        try { URL.revokeObjectURL(url) } catch { /* revoke 幂等 */ }
      }
      urlsRef.current.clear()
    }
  }, [])

  const disabled = busy || markdown.trim() === '' || recordStatus === 'running'

  const exportHtml = async (): Promise<void> => {
    if (disabled) return
    // 点击瞬间冻结本次导出的正文/标题/身份/版本，之后 props 变化只影响下一次点击。
    const snapshot = { markdown, title, recordId, reportRevision, recordStatus }
    setBusy(true)
    setError('')
    setNotice('')
    let url = ''
    try {
      await Promise.resolve()
      if (!mountedRef.current) return
      const html = buildReportHtml(snapshot.markdown, {
        title: snapshot.title,
        recordId: snapshot.recordId,
        reportRevision: snapshot.reportRevision,
        recordStatus: snapshot.recordStatus,
      })
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
      url = URL.createObjectURL(blob)
      urlsRef.current.add(url)
      if (!mountedRef.current) {
        URL.revokeObjectURL(url)
        urlsRef.current.delete(url)
        return
      }
      const filename = `${safeDownloadBase(snapshot.title)}-r${snapshot.reportRevision || 'draft'}.html`
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      anchor.style.display = 'none'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      const revoke = () => {
        try { URL.revokeObjectURL(url) } catch { /* revoke 幂等 */ }
        urlsRef.current.delete(url)
      }
      setTimeout(revoke, 0)
      if (mountedRef.current) setNotice(`已导出 HTML（版本 r${snapshot.reportRevision || 'draft'}）`)
    } catch (failure) {
      if (url) {
        try { URL.revokeObjectURL(url) } catch { /* revoke 幂等 */ }
        urlsRef.current.delete(url)
      }
      if (mountedRef.current) setError(`HTML 导出失败：${failure instanceof Error ? failure.message : String(failure)}`)
    } finally {
      if (mountedRef.current) setBusy(false)
    }
  }

  return createElement(
    'span',
    {
      'data-export-html-action': '1',
      'data-export-html-busy': busy ? '1' : '0',
      'data-export-html-version': String(reportRevision),
      style: { display: 'inline-flex', alignItems: 'center', gap: '6px' },
    },
    createElement(
      'button',
      {
        type: 'button',
        disabled,
        'data-export-html-button': '1',
        onClick: () => { void exportHtml() },
        title: `导出离线单文件 HTML（当前版本 r${reportRevision || 'draft'}）`,
        style: {
          height: '32px',
          padding: '0 12px',
          borderRadius: '12px',
          border: '1px solid var(--ds-border, #d0d5dd)',
          background: 'var(--ds-card-soft, #f8f9fa)',
          color: 'var(--ds-ink, #1f2328)',
          fontSize: '12px',
          fontWeight: 500,
          cursor: disabled ? 'not-allowed' : 'pointer',
          opacity: disabled ? 0.45 : 1,
        },
      },
      busy ? '导出 HTML…' : '导出 HTML',
    ),
    error !== ''
      ? createElement('span', { role: 'alert', 'data-export-html-error': '1', style: { color: 'var(--ds-danger, #b42318)', fontSize: '11px' } }, error)
      : null,
    notice !== ''
      ? createElement('span', { role: 'status', 'data-export-html-notice': '1', style: { color: 'var(--ds-faint, #667085)', fontSize: '11px' } }, notice)
      : null,
  )
}

/** 在 legal-research.result.actions 槽注册 HTML 导出动作（application scope/order 30）。 */
export function registerHtmlExportAction(ctx: { slots: SlotRegisterFace }): () => void {
  return ctx.slots.register(
    { name: 'legal-research.result.actions', key: 'docs-export-research-html', id: 'docs-export-research-html', scope: 'application', order: 30, label: '导出 HTML' },
    (ownerProps) => createElement(ExportHtmlAction, ownerProps as LegalResearchResultProps),
  )
}

export default registerHtmlExportAction
