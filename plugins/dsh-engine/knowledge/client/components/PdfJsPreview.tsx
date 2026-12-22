/**
 * P03-W12（U0061 / A0393）：knowledge 侧受控 PdfJsPreview 组件（源自壳内
 * shell-source/src/renderer/src/components/knowledge-base/PdfJsPreview.tsx，
 * 复用同源受控标注与页/框回跳语义，不引入第二份 pdf.js / React）。
 */
import React from 'react'

export type ControlledPdfAnnotation = {
  id: string
  pageNumber: number
  text?: string
  rect: { x: number; y: number; width: number; height: number }
  label?: string
}

export type PdfJumpTarget = {
  sourceId: string
  pageNumber: number
  rect?: { x: number; y: number; width: number; height: number }
  quote?: string
}

export function resolvePdfJumpTarget(target: PdfJumpTarget | null | undefined, totalPages = 0): {
  ok: boolean
  sourceId: string
  pageNumber: number
  rect: { x: number; y: number; width: number; height: number } | null
  quote: string
  error?: string
} {
  if (!target || !String(target.sourceId || '').trim()) {
    return { ok: false, sourceId: '', pageNumber: 0, rect: null, quote: '', error: '缺少来源 ID' }
  }
  const pageNum = Number(target.pageNumber)
  if (!Number.isInteger(pageNum) || pageNum < 1 || (totalPages > 0 && pageNum > totalPages)) {
    return { ok: false, sourceId: String(target.sourceId), pageNumber: pageNum || 0, rect: null, quote: String(target.quote || ''), error: '目标页码超出原件范围' }
  }
  const r = target.rect
  const validRect = r && [r.x, r.y, r.width, r.height].every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0) && r.width > 0 && r.height > 0
    ? { x: r.x, y: r.y, width: r.width, height: r.height }
    : null
  return {
    ok: true,
    sourceId: String(target.sourceId),
    pageNumber: pageNum,
    rect: validRect,
    quote: String(target.quote || ''),
  }
}

export function PdfJsPreview(props: {
  sourceId?: string
  fileName?: string
  pageNumber?: number
  totalPages?: number
  rects?: Array<{ x: number; y: number; width: number; height: number }>
  annotations?: ControlledPdfAnnotation[]
  annotationMode?: boolean
  onAnnotate?: (annotation: ControlledPdfAnnotation) => void
  jumpTarget?: PdfJumpTarget
}) {
  const { sourceId = '', fileName = '', pageNumber = 1, totalPages = 0, rects = [], annotations = [], annotationMode = false, jumpTarget } = props
  const resolved = jumpTarget ? resolvePdfJumpTarget(jumpTarget, totalPages) : { ok: true, sourceId, pageNumber, rect: rects[0] || null, quote: '' }
  return React.createElement(
    'div',
    {
      'data-knowledge-pdf-preview': '1',
      'data-source-id': resolved.sourceId || sourceId,
      'data-page-number': String(resolved.pageNumber || pageNumber),
      'data-annotation-mode': annotationMode ? '1' : '0',
      'data-jump-ok': resolved.ok ? '1' : '0',
      'data-annot-count': String(annotations.length),
    },
    fileName ? `${fileName} · 第 ${resolved.pageNumber || pageNumber} 页` : `第 ${resolved.pageNumber || pageNumber} 页`,
    resolved.rect
      ? React.createElement('div', {
          'data-source-rect': '1',
          'data-rect': JSON.stringify(resolved.rect),
        })
      : null,
  )
}

export default PdfJsPreview
