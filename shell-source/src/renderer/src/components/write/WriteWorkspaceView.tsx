import { useEffect, type ReactElement } from 'react'
import { Columns2, Eye, FileCode2 } from 'lucide-react'
import { type WritePreviewMode, writeBasenameFromPath, writeRelativeToWorkspace } from '../../write/write-workspace-store'
import { useWriteSplitScrollSync } from './use-write-split-scroll-sync'
import { WriteWorkspaceEmptyState } from './WriteWorkspaceEmptyState'
import { WriteWorkspaceToolbar } from './WriteWorkspaceToolbar'
import { WriteInlineAgent } from './WriteInlineAgent'
import { WriteWorkspaceDocumentPane } from './WriteWorkspaceDocumentPane'
import { WRITE_PREVIEW_DEBOUNCE_MS, formatSaveLabel, inlineAgentPosition, useDebouncedValue } from './write-workspace-view-utils'
import { useWriteWorkspaceController } from './use-write-workspace-view'

type Props = {
  leftSidebarCollapsed: boolean; onToggleLeftSidebar: () => void
  input: string; setInput: (value: string) => void; onSubmitPrompt?: (value: string) => void
}

function buildModeMenuItems(previewMode: WritePreviewMode, sourceModeActive: boolean, t: (k: string) => string) {
  return [
    { mode: 'source' as const, label: t('writeModeSource'), shortLabel: t('writeModeSource'), icon: <FileCode2 className="h-4 w-4" strokeWidth={1.85} />, active: sourceModeActive },
    { mode: 'split' as const, label: t('writeModeSplit'), shortLabel: t('writeModeSplit'), icon: <Columns2 className="h-4 w-4" strokeWidth={1.85} />, active: previewMode === 'split' },
    { mode: 'preview' as const, label: t('writeModePreview'), shortLabel: t('writeModePreview'), icon: <Eye className="h-4 w-4" strokeWidth={1.85} />, active: previewMode === 'preview' }
  ]
}

function WriteToastBanners({ fileError, exportNotice }: { fileError: string | null; exportNotice: { tone: 'success' | 'error'; message: string } | null }): ReactElement {
  return (
    <>
      {fileError ? <div className="pointer-events-none fixed bottom-5 left-1/2 z-40 -translate-x-1/2 rounded-full border border-red-200/70 bg-red-50/92 px-4 py-2 text-[13px] text-red-700 shadow-[0_14px_32px_rgba(15,23,42,0.12)] dark:border-red-900/60 dark:bg-red-950/84 dark:text-red-200">{fileError}</div> : null}
      {exportNotice ? <div className={`pointer-events-none fixed left-1/2 z-40 -translate-x-1/2 rounded-full border px-4 py-2 text-[13px] shadow-[0_14px_32px_rgba(15,23,42,0.12)] ${exportNotice.tone === 'error' ? 'border-red-200/70 bg-red-50/92 text-red-700 dark:border-red-900/60 dark:bg-red-950/84 dark:text-red-200' : 'border-emerald-200/80 bg-emerald-50/92 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/84 dark:text-emerald-200'}`} style={{ bottom: fileError ? 68 : 20 }}>{exportNotice.message}</div> : null}
    </>
  )
}

export function WriteWorkspaceView({ leftSidebarCollapsed, onToggleLeftSidebar, input, setInput, onSubmitPrompt }: Props): ReactElement {
  const c = useWriteWorkspaceController(input, setInput, onSubmitPrompt), { store, t, renderSafety } = c
  const debouncedPreviewContent = useDebouncedValue(store.fileContent, WRITE_PREVIEW_DEBOUNCE_MS)
  const selectionAction = store.selection.charCount > 0 ? inlineAgentPosition(store.selection) : null
  useWriteSplitScrollSync({ enabled: c.workspaceReady && store.previewMode === 'split' && c.activeFileIsText, editorRootRef: c.editorPaneRef, previewRef: c.previewPaneRef, rebindKey: store.activeFilePath ?? 'write-preview' })
  useEffect(() => { if (selectionAction && c.inlineAgentOpen) window.requestAnimationFrame(() => c.inlineAgentTextareaRef.current?.focus()) }, [c.inlineAgentOpen, c.inlineAgentTextareaRef, selectionAction?.left, selectionAction?.top])
  useEffect(() => { c.setInlineAgentOpen(false); c.setInlineAgentValue('') }, [store.selection.charCount, store.selection.text])
  if (!c.workspaceReady) return <WriteWorkspaceEmptyState error={store.fileError} onPickWorkspace={() => void c.pickWriteWorkspace()} />
  const sourceModeActive = store.previewMode === 'source' || (store.previewMode === 'live' && !renderSafety.livePreviewEnabled), workspacePathLabel = store.rootDirectory || store.workspaceRoot
  const saveNow = (): void => { if (c.saveTimerRef.current) window.clearTimeout(c.saveTimerRef.current); void store.flushSave(store.workspaceRoot) }

  return (
    <div className="write-workspace-view ds-no-drag flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden px-3 sm:px-4 md:px-6 lg:px-8">
      <WriteWorkspaceToolbar
        activeFileIsImage={c.activeFileIsImage} activeFileIsText={c.activeFileIsText}
        activeFileLabel={store.activeFilePath ? writeRelativeToWorkspace(store.workspaceRoot, store.activeFilePath) : t('writeNoFileOpen')}
        activeFileName={store.activeFilePath ? writeBasenameFromPath(store.activeFilePath) : t('writeStudio')}
        activeFilePath={store.activeFilePath ?? ''} assistantOpen={store.assistantOpen} exportInFlight={c.exportInFlight}
        exportMenuOpen={c.exportMenuOpen} exportMenuRef={c.exportMenuRef} leftSidebarCollapsed={leftSidebarCollapsed}
        liveModeActive={store.previewMode === 'live' && renderSafety.livePreviewEnabled}
        modeMenuItems={buildModeMenuItems(store.previewMode, sourceModeActive, t)} modeMenuOpen={c.modeMenuOpen} modeMenuRef={c.modeMenuRef}
        previewMode={store.previewMode} readOnly={renderSafety.readOnly}
        saveLabel={c.activeFileIsImage ? t('writeImagePreview') : renderSafety.readOnly ? t('writeReadOnly') : formatSaveLabel(store.saveStatus, t)}
        saveStatus={store.saveStatus} setAssistantOpen={store.setAssistantOpen} setExportMenuOpen={c.setExportMenuOpen}
        setModeMenuOpen={c.setModeMenuOpen} setPreviewMode={store.setPreviewMode}
        onCopyRichText={() => void c.copyCurrentFileAsRichText()} onExportFile={(f) => void c.exportCurrentFile(f)}
        onPickWorkspace={() => void c.pickWriteWorkspace()} onSave={saveNow} onToggleLeftSidebar={onToggleLeftSidebar}
      />
      <div className="flex min-h-0 min-w-0 flex-1 gap-3 overflow-hidden pb-3 pt-3">
        <div className="min-w-0 flex-1 overflow-hidden rounded-[28px] border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_88%,transparent)] shadow-[0_20px_56px_rgba(15,23,42,0.06)] backdrop-blur-xl">
          <WriteWorkspaceDocumentPane
            activeFilePath={store.activeFilePath} activeFileIsImage={c.activeFileIsImage} activeFileIsText={c.activeFileIsText}
            fileLoading={store.fileLoading} fileContent={store.fileContent} imageDataUrl={store.imageDataUrl} imageMimeType={store.imageMimeType}
            fileSize={store.fileSize} workspaceRoot={store.workspaceRoot} workspaceName={workspacePathLabel ? writeBasenameFromPath(workspacePathLabel) : t('writeWorkspace')}
            workspacePathLabel={workspacePathLabel} renderSafety={renderSafety}
            fileGuardMessage={renderSafety.notice === 'truncated' ? t('writeLargeFileTruncated') : renderSafety.notice === 'large-file' ? t('writeLargeFileSafeMode') : ''}
            fileGuardDetail={renderSafety.notice === 'large-file' ? t('writeLargeFileSafeModeSub') : ''}
            editorVisible={c.activeFileIsText && store.previewMode !== 'preview'} previewVisible={c.activeFileIsText && (store.previewMode === 'split' || store.previewMode === 'preview')}
            editorWidth={store.previewMode === 'split' ? 'min-w-0 flex-1 basis-1/2 border-r border-ds-border-muted' : 'min-w-0 flex-1'}
            previewWidth={store.previewMode === 'split' ? 'min-w-0 flex-1 basis-1/2' : 'min-w-0 flex-1'}
            editorAppearance={sourceModeActive ? 'source' : 'live'} debouncedPreviewContent={debouncedPreviewContent} isMarkdown={c.isMarkdown}
            inlineCompletion={store.inlineCompletion} inlineCompletionApiReady={store.inlineCompletionApiReady} recentEdits={store.recentEdits}
            editorPaneRef={c.editorPaneRef} previewPaneRef={c.previewPaneRef}
            onAskAssistant={() => c.setAssistantPrompt(t('writeStartAskAiPrompt'))} onCreateDraft={() => void c.createDraftFile()}
            onPickWorkspace={() => void c.pickWriteWorkspace()} onRefreshWorkspace={() => void store.refreshWorkspace(store.workspaceRoot)}
            onContentChange={store.setFileContent} onDocumentEdit={store.recordRecentEdits} onSelectionChange={store.setSelection}
            onSaveShortcut={() => { if (!renderSafety.readOnly) saveNow() }}
            onImagePasteSaved={() => { store.setFileError(null); void store.refreshWorkspace(store.workspaceRoot) }}
            onImagePasteError={store.setFileError}
          />
        </div>
      </div>
      {selectionAction && store.activeFilePath && c.activeFileIsText ? <WriteInlineAgent action={selectionAction} open={c.inlineAgentOpen} value={c.inlineAgentValue} inFlight={c.inlineEditInFlight} textareaRef={c.inlineAgentTextareaRef} onOpen={() => c.setInlineAgentOpen(true)} onClose={() => c.setInlineAgentOpen(false)} onValueChange={c.setInlineAgentValue} onSubmitPrompt={c.submitInlineAgent} onApplyEdit={(v) => void c.submitInlineEdit(v)} /> : null}
      <WriteToastBanners fileError={store.fileError} exportNotice={c.exportNotice} />
    </div>
  )
}
