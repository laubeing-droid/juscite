export const WRITE_EXPORT_FORMATS = ['html', 'pdf', 'doc', 'docx'] as const

export type WriteExportFormat = (typeof WRITE_EXPORT_FORMATS)[number]

export type WriteExportPayload = {
  path: string
  workspaceRoot?: string
  format: WriteExportFormat
  content: string
}

export type WriteRichClipboardPayload = {
  /** Backing file label, when the caller has one (clipboard flow itself is path-free) */
  path?: string
  workspaceRoot?: string
  /** Semantic HTML rendered from the document (headings/paragraphs/lists/bold/tables; no inline fonts) */
  html: string
  /** Plain-text fallback written alongside text/html */
  text: string
}

export type WriteExportResult =
  | {
      ok: true
      path: string
      format: WriteExportFormat
      exportedAt: string
    }
  | {
      ok: false
      canceled: true
      message?: string
    }
  | {
      ok: false
      canceled: false
      message: string
    }

export type WriteRichClipboardResult =
  | {
      ok: true
      copiedAt: string
    }
  | {
      ok: false
      message: string
    }
