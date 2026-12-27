import { type ReactElement, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { WriteInlineCompletionSettingsV1 } from '@shared/app-settings'
import type { WriteRenderSafety } from '../../write/write-render-safety'
import type { WriteRecentEdit } from '../../write/recent-edits'
import { WriteMarkdownEditor, type WriteEditorSelectionState } from './WriteMarkdownEditor'
import { WriteMarkdownPreview } from './WriteMarkdownPreview'
import { WriteWorkspaceStart } from './WriteWorkspaceStart'
import { WriteImagePreview } from './WriteImagePreview'

type Props = {
  activeFilePath: string | null; activeFileIsImage: boolean; activeFileIsText: boolean; fileLoading: boolean
  fileContent: string; imageDataUrl: string; imageMimeType: string; fileSize: number; workspaceRoot: string
  workspaceName: string; workspacePathLabel: string; renderSafety: WriteRenderSafety; fileGuardMessage: string; fileGuardDetail: string
  editorVisible: boolean; previewVisible: boolean; editorWidth: string; previewWidth: string; editorAppearance: 'source' | 'live'
  debouncedPreviewContent: string; isMarkdown: boolean; inlineCompletion: WriteInlineCompletionSettingsV1
  inlineCompletionApiReady: boolean; recentEdits: WriteRecentEdit[]
  editorPaneRef: RefObject<HTMLDivElement | null>; previewPaneRef: RefObject<HTMLDivElement | null>
  onAskAssistant: () => void; onCreateDraft: () => void; onPickWorkspace: () => void; onRefreshWorkspace: () => void
  onContentChange: (content: string) => void; onDocumentEdit: (edits: WriteRecentEdit[]) => void
  onSelectionChange: (selection: WriteEditorSelectionState) => void; onSaveShortcut: () => void
  onImagePasteSaved: () => void; onImagePasteError: (message: string) => void
}

export function WriteWorkspaceDocumentPane(p: Props): ReactElement {
  const { t } = useTranslation('common')
  if (!p.activeFilePath) return <WriteWorkspaceStart workspaceName={p.workspaceName} workspacePathLabel={p.workspacePathLabel} onAskAssistant={p.onAskAssistant} onCreateDraft={p.onCreateDraft} onPickWorkspace={p.onPickWorkspace} onRefreshWorkspace={p.onRefreshWorkspace} />
  if (p.fileLoading) return <div className="flex h-full min-h-[320px] items-center justify-center text-[14px] text-ds-muted">{t('filePreviewLoading')}</div>
  if (p.activeFileIsImage) return <WriteImagePreview src={p.imageDataUrl} filePath={p.activeFilePath} mimeType={p.imageMimeType} size={p.fileSize} workspaceRoot={p.workspaceRoot} />
  if (!p.activeFileIsText) return <div className="flex h-full min-h-[320px] items-center justify-center text-[14px] text-ds-muted">{t('writeUnsupportedFileType')}</div>

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      {p.renderSafety.notice !== 'none' ? (
        <div className="shrink-0 border-b border-amber-200/80 bg-amber-50/90 px-5 py-3 text-[12.5px] leading-5 text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/35 dark:text-amber-100 sm:px-6">
          <div className="font-semibold">{p.fileGuardMessage}</div>
          {p.fileGuardDetail ? <div className="mt-1 text-amber-800/90 dark:text-amber-100/90">{p.fileGuardDetail}</div> : null}
        </div>
      ) : null}
      <div className="flex min-h-0 min-w-0 flex-1">
        {p.editorVisible ? (
          <div ref={p.editorPaneRef} className={`${p.editorWidth} min-h-0 overflow-hidden`}>
            <WriteMarkdownEditor
              value={p.fileContent} workspaceRoot={p.workspaceRoot} filePath={p.activeFilePath} appearance={p.editorAppearance}
              livePreviewEnabled={p.renderSafety.livePreviewEnabled} readOnly={p.renderSafety.readOnly}
              completionModel={p.inlineCompletion.model} completionEnabled={p.inlineCompletion.enabled && p.inlineCompletionApiReady}
              completionDebounceMs={p.inlineCompletion.debounceMs} completionMinAcceptScore={p.inlineCompletion.minAcceptScore}
              completionLongEnabled={p.inlineCompletion.longCompletionEnabled} completionLongDebounceMs={p.inlineCompletion.longDebounceMs}
              completionLongMinAcceptScore={p.inlineCompletion.longMinAcceptScore} recentEdits={p.recentEdits}
              onChange={p.onContentChange} onDocumentEdit={p.onDocumentEdit} onSelectionChange={p.onSelectionChange}
              onSaveShortcut={p.onSaveShortcut} onImagePasteSaved={p.onImagePasteSaved} onImagePasteError={p.onImagePasteError}
            />
          </div>
        ) : null}
        {p.previewVisible ? (
          <div ref={p.previewPaneRef} className={`${p.previewWidth} min-h-0 overflow-y-auto overflow-x-hidden`}>
            <WriteMarkdownPreview content={p.debouncedPreviewContent} isMarkdown={p.isMarkdown && p.renderSafety.markdownPreviewEnabled} filePath={p.activeFilePath} previewErrorMessage={t('writePreviewErrorFallback')} />
          </div>
        ) : null}
      </div>
    </div>
  )
}
