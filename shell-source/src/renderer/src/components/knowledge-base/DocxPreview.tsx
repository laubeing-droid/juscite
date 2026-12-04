import type { ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'
import { File, Loader2 } from 'lucide-react'
import type { DocumentLayoutEngine } from '@shared/app-settings'

type DocxPreviewProps = {
  base64Content: string
  fileName: string
  fallbackText: string
}

function decodeBase64(base64Content: string): Uint8Array {
  const byteString = atob(base64Content)
  const bytes = new Uint8Array(byteString.length)
  for (let index = 0; index < byteString.length; index += 1) {
    bytes[index] = byteString.charCodeAt(index)
  }
  return bytes
}

/** Separate text layout fallback. It never loads document relationships or external resources. */
async function renderClassic(bytes: Uint8Array, body: HTMLElement): Promise<void> {
  const { default: JSZip } = await import('jszip')
  const archive = await JSZip.loadAsync(bytes)
  const part = archive.file('word/document.xml')
  if (!part) throw new Error('Word 文件缺少正文部件。')
  const xml = new DOMParser().parseFromString(await part.async('string'), 'application/xml')
  if (xml.getElementsByTagName('parsererror').length) throw new Error('Word 正文 XML 无法读取。')
  const namespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  let page: HTMLElement, lines = 0
  const nextPage = (): void => {
    page = document.createElement('section')
    page.setAttribute('data-classic-page', '')
    page.className = 'mx-auto mb-5 min-h-[700px] max-w-[800px] border border-ds-border bg-ds-card p-8 text-ds-ink'
    body.append(page); lines = 0
  }
  nextPage()
  for (const paragraph of Array.from(xml.getElementsByTagNameNS(namespace, 'p'))) {
    const chunks: string[] = []
    for (const node of Array.from(paragraph.getElementsByTagNameNS(namespace, '*'))) {
      if (node.localName === 't') chunks.push(node.textContent || '')
      else if (node.localName === 'tab') chunks.push('\t')
      else if (node.localName === 'br') chunks.push('\n')
    }
    const text = chunks.join(''), count = text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(Array.from(line).length / 45)), 0)
    if (lines && (lines + count > 34 || paragraph.getElementsByTagNameNS(namespace, 'pageBreakBefore').length)) nextPage()
    const block = document.createElement('p')
    block.className = 'mb-3 whitespace-pre-wrap break-words text-[14px] leading-7'
    block.textContent = text || '\u00a0'
    page!.append(block); lines += count
    if (Array.from(paragraph.getElementsByTagNameNS(namespace, 'br')).some(node => node.getAttributeNS(namespace, 'type') === 'page')) nextPage()
  }
}

export function DocxPreview({
  base64Content,
  fileName,
  fallbackText
}: DocxPreviewProps): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null)
  const renderVersionRef = useRef(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [engine, setEngine] = useState<DocumentLayoutEngine>('modern')

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const previewContainer: HTMLDivElement = container

    const renderVersion = renderVersionRef.current + 1
    renderVersionRef.current = renderVersion
    let cancelled = false
    let resizeObserver: ResizeObserver | null = null
    setLoading(true)
    setError(null)

    async function renderDocument(): Promise<void> {
      try {
        const stagedBody = document.createElement('div')
        const stagedStyles = document.createElement('div')
        const bytes = decodeBase64(base64Content)
        const settings = await window.dsGui.getSettings()
        const selected = settings.documentLayoutEngine === 'classic' ? 'classic' : 'modern'
        if (cancelled) return
        setEngine(selected)
        if (selected === 'classic') await renderClassic(bytes, stagedBody)
        else {
          const { renderAsync } = await import('docx-preview')
          await renderAsync(bytes, stagedBody, stagedStyles, {
          className: 'juscite-docx',
          inWrapper: true,
          ignoreWidth: false,
          ignoreHeight: false,
          ignoreFonts: false,
          breakPages: true,
          ignoreLastRenderedPageBreak: false,
          experimental: true,
          useBase64URL: true,
          renderHeaders: true,
          renderFooters: true,
          renderFootnotes: true,
          renderEndnotes: true,
          renderChanges: false,
          renderComments: false,
          renderAltChunks: false
          })
        }

        if (cancelled || renderVersionRef.current !== renderVersion) return
        previewContainer.replaceChildren(
          ...Array.from(stagedStyles.childNodes),
          ...Array.from(stagedBody.childNodes)
        )

        const pages = Array.from(
          previewContainer.querySelectorAll<HTMLElement>('section.juscite-docx')
        )
        const fitPagesToPanel = (): void => {
          if (!pages.length) return
          for (const page of pages) page.style.zoom = '1'
          const naturalWidth = pages[0]?.offsetWidth ?? 0
          const availableWidth = Math.max(280, previewContainer.clientWidth - 48)
          const zoom = naturalWidth > 0 ? Math.min(1, availableWidth / naturalWidth) : 1
          for (const page of pages) page.style.zoom = String(zoom)
        }
        fitPagesToPanel()
        resizeObserver = new ResizeObserver(fitPagesToPanel)
        resizeObserver.observe(previewContainer)
      } catch (renderError) {
        if (cancelled || renderVersionRef.current !== renderVersion) return
        previewContainer.replaceChildren()
        setError(renderError instanceof Error ? renderError.message : 'Word 文档渲染失败')
      } finally {
        if (!cancelled && renderVersionRef.current === renderVersion) {
          setLoading(false)
        }
      }
    }

    void renderDocument()
    return () => {
      cancelled = true
      resizeObserver?.disconnect()
      if (renderVersionRef.current === renderVersion) {
        renderVersionRef.current += 1
      }
    }
  }, [base64Content, fileName])

  return (
    <div className="docx-layout-preview relative min-h-full" data-document-engine={engine}>
      {!loading && <p className="px-4 py-2 text-[12px] leading-5 text-ds-muted">{engine === 'classic' ? '经典排版 · 文字分页回退：不保留图片、批注、表格线或原样式，页数不代表原文页码，请用原文件复核。' : '新版排版 · Word 版式预览，请与原文件核对。'}</p>}
      <div ref={containerRef} className="docx-layout-preview__content min-h-full" />

      {loading ? (
        <div className="absolute inset-0 flex min-h-[240px] items-center justify-center bg-[var(--ds-main)]/88 text-[13px] text-[var(--ds-muted)] backdrop-blur-[2px]">
          <div className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.8} />
            正在还原 {fileName} 的 Word 版式…
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="flex min-h-[280px] flex-col items-center justify-center gap-3 px-8 py-12 text-center text-[13px] text-[var(--ds-muted)]">
          <File className="h-10 w-10 text-[var(--ds-faint)]" strokeWidth={1.4} />
          <div className="font-medium text-[var(--ds-ink)]">Word 版式预览失败</div>
          <div className="max-w-xl text-[12px] leading-5">{error}</div>
          {fallbackText ? (
            <pre className="mt-3 max-h-[360px] w-full max-w-3xl overflow-auto whitespace-pre-wrap rounded-xl border border-ds-border bg-ds-card p-4 text-left font-sans text-[13px] leading-6 text-[var(--ds-ink)]">
              {fallbackText}
            </pre>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
