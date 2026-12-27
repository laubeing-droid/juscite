import type { ReactElement, RefObject } from 'react'
import { ChevronDown, Copy, Download, FileCode2, FilePenLine, FolderOpen, Loader2, Save, Sparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { WriteExportFormat } from '@shared/write-export'
import type { WritePreviewMode, WriteSaveStatus } from '../../write/write-workspace-store'
import { SidebarTitlebarToggleButton } from '../sidebar/SidebarPrimitives'
import { WRITE_EXPORT_FORMATS, exportFormatLabel, modeButtonClass, toolbarIconButtonClass, toolbarMenuButtonClass, type WriteModeMenuItem } from './write-workspace-view-utils'

type Props = {
  activeFileIsImage: boolean; activeFileIsText: boolean; activeFileLabel: string; activeFileName: string; activeFilePath: string
  assistantOpen: boolean; exportInFlight: boolean; exportMenuOpen: boolean; exportMenuRef: RefObject<HTMLDivElement | null>
  leftSidebarCollapsed: boolean; liveModeActive: boolean; modeMenuItems: WriteModeMenuItem[]; modeMenuOpen: boolean; modeMenuRef: RefObject<HTMLDivElement | null>
  onCopyRichText: () => void; onExportFile: (format: WriteExportFormat) => void; onPickWorkspace: () => void
  onSave: () => void; onToggleLeftSidebar: () => void; previewMode: WritePreviewMode; readOnly: boolean; saveLabel: string
  saveStatus: WriteSaveStatus; setAssistantOpen: (open: boolean) => void
  setExportMenuOpen: (open: boolean | ((open: boolean) => boolean)) => void; setModeMenuOpen: (open: boolean | ((open: boolean) => boolean)) => void
  setPreviewMode: (mode: WritePreviewMode) => void
}

const SAVE_STATUS_CLS: Record<WriteSaveStatus, string> = {
  error: 'bg-red-500/12 text-red-600 dark:text-red-300',
  dirty: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
  saving: 'bg-sky-500/12 text-sky-700 dark:text-sky-300',
  saved: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
}

function ModeMenu({ activeFileIsText, liveModeActive, modeMenuItems, modeMenuOpen, modeMenuRef, setModeMenuOpen, setPreviewMode, t }: Pick<Props, 'activeFileIsText' | 'liveModeActive' | 'modeMenuItems' | 'modeMenuOpen' | 'modeMenuRef' | 'setModeMenuOpen' | 'setPreviewMode'> & { t: (k: string) => string }): ReactElement {
  return (
    <div ref={modeMenuRef} className="write-workspace-toolbar-modes relative flex min-w-0 items-center justify-start gap-1 rounded-xl border border-ds-border-muted bg-white/68 p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.72)] dark:bg-white/[0.06] dark:shadow-none">
      <button type="button" onClick={() => setPreviewMode('live')} disabled={!activeFileIsText} className={`${modeButtonClass(liveModeActive)} gap-1.5 ${!activeFileIsText ? 'cursor-not-allowed opacity-45' : ''}`} title={t('writeModeLive')} aria-label={t('writeModeLive')}>
        <FileCode2 className="h-4 w-4" strokeWidth={1.85} /><span className="hidden text-[12.5px] font-semibold sm:inline">{t('writeModeLiveShort')}</span>
      </button>
      <button type="button" onClick={() => setModeMenuOpen((o) => !o)} disabled={!activeFileIsText} className={`${modeButtonClass(modeMenuOpen || !liveModeActive)} px-2 ${!activeFileIsText ? 'cursor-not-allowed opacity-45' : ''}`} title={t('writeModePreview')} aria-label={t('writeModePreview')} aria-haspopup="menu" aria-expanded={modeMenuOpen}>
        <ChevronDown className={`h-4 w-4 transition ${modeMenuOpen ? 'rotate-180' : ''}`} strokeWidth={1.9} />
      </button>
      {modeMenuOpen ? (
        <div role="menu" className="absolute left-0 top-full z-30 mt-2 min-w-[188px] overflow-hidden rounded-2xl border border-slate-200 bg-white p-1.5 shadow-[0_18px_40px_rgba(15,23,42,0.12)] dark:border-white/10 dark:bg-[#131722]">
          {modeMenuItems.map((item) => (
            <button key={item.mode} type="button" role="menuitem" disabled={!activeFileIsText} onClick={() => { setPreviewMode(item.mode); setModeMenuOpen(false) }} className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-[13px] transition ${item.active ? 'bg-[color-mix(in_srgb,var(--ds-accent)_12%,transparent)] text-accent' : 'text-ds-ink hover:bg-slate-100'} ${!activeFileIsText ? 'cursor-not-allowed opacity-40' : ''}`}>
              <span className="flex items-center gap-2">{item.icon}<span>{item.shortLabel}</span></span>
              {item.active ? <span className="text-[11px] font-semibold uppercase tracking-[0.08em]">ON</span> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function ExportMenu({ activeFilePath, activeFileIsText, exportInFlight, exportMenuOpen, exportMenuRef, setExportMenuOpen, onCopyRichText, onExportFile, t }: Pick<Props, 'activeFilePath' | 'activeFileIsText' | 'exportInFlight' | 'exportMenuOpen' | 'exportMenuRef' | 'setExportMenuOpen' | 'onCopyRichText' | 'onExportFile'> & { t: (k: string) => string }): ReactElement {
  return (
    <div ref={exportMenuRef} className="relative">
      <button type="button" onClick={() => setExportMenuOpen((o) => !o)} disabled={!activeFilePath || !activeFileIsText || exportInFlight} className={`${toolbarMenuButtonClass(exportMenuOpen)} disabled:cursor-not-allowed disabled:opacity-40`} title={exportInFlight ? t('writeExporting') : t('writeExport')} aria-label={exportInFlight ? t('writeExporting') : t('writeExport')} aria-haspopup="menu" aria-expanded={exportMenuOpen}>
        {exportInFlight ? <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.85} /> : <Download className="h-4 w-4" strokeWidth={1.85} />}
        <span className="hidden lg:inline">{t('writeExport')}</span>
        <ChevronDown className="h-3.5 w-3.5 opacity-70" strokeWidth={1.9} />
      </button>
      {exportMenuOpen ? (
        <div role="menu" className="absolute right-0 top-full z-30 mt-2 w-52 overflow-hidden rounded-2xl border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_95%,transparent)] p-1.5 shadow-[0_22px_48px_rgba(15,23,42,0.16)] backdrop-blur-xl">
          <button type="button" role="menuitem" onClick={onCopyRichText} className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[13px] text-ds-ink transition hover:bg-[color-mix(in_srgb,var(--ds-surface-hover)_80%,transparent)]">
            <span>{t('writeCopyRichText')}</span><Copy className="h-3.5 w-3.5 text-ds-faint" strokeWidth={1.9} />
          </button>
          <div className="my-1 h-px bg-ds-border-muted" />
          {WRITE_EXPORT_FORMATS.map((fmt) => (
            <button key={fmt} type="button" role="menuitem" onClick={() => onExportFile(fmt)} className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[13px] text-ds-ink transition hover:bg-[color-mix(in_srgb,var(--ds-surface-hover)_80%,transparent)]">
              <span>{exportFormatLabel(fmt, t)}</span><span className="font-mono text-[11px] uppercase tracking-[0.08em] text-ds-faint">{fmt}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

export function WriteWorkspaceToolbar(props: Props): ReactElement {
  const { t } = useTranslation('common')
  const saveTitle = props.activeFileIsImage ? t('writeImageSaveDisabled') : props.readOnly ? t('writeReadOnlySaveDisabled') : t('writeSaveFile')
  return (
    <div className="ds-stage-inset -mx-3 shrink-0 sm:-mx-4 md:-mx-6 lg:-mx-8">
      <header className="ds-topbar-surface relative z-10 mt-3 flex min-h-[56px] w-full items-stretch overflow-visible rounded-[18px]">
        <div className="write-workspace-toolbar-grid grid w-full min-w-0 items-center gap-2 px-3 py-2 sm:px-4 md:pl-5 md:pr-2 lg:gap-4">
          <div className={`flex min-w-0 items-center gap-2.5 ${props.leftSidebarCollapsed ? 'ds-window-controls-safe-inset' : ''}`}>
            {props.leftSidebarCollapsed ? <SidebarTitlebarToggleButton onClick={props.onToggleLeftSidebar} title={t('sidebarExpand')} ariaLabel={t('sidebarExpand')} /> : null}
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--ds-accent)_10%,transparent)] text-accent"><FilePenLine className="h-4 w-4" strokeWidth={1.9} /></span>
            <div className="min-w-0 flex-1 leading-none">
              <div className="truncate text-[15px] font-semibold tracking-[-0.01em] text-ds-ink">{props.activeFileName}</div>
              <div className="mt-1.5 truncate text-[12px] text-ds-faint">{props.activeFileLabel}</div>
            </div>
          </div>
          <ModeMenu activeFileIsText={props.activeFileIsText} liveModeActive={props.liveModeActive} modeMenuItems={props.modeMenuItems} modeMenuOpen={props.modeMenuOpen} modeMenuRef={props.modeMenuRef} setModeMenuOpen={props.setModeMenuOpen} setPreviewMode={props.setPreviewMode} t={t} />
          <div className="write-workspace-toolbar-actions flex min-w-0 items-center justify-start gap-1.5">
            <button type="button" onClick={props.onPickWorkspace} className={toolbarIconButtonClass()} aria-label={t('changeWorkspace')} title={t('changeWorkspace')}><FolderOpen className="h-4 w-4" strokeWidth={1.85} /></button>
            <button type="button" onClick={() => props.setAssistantOpen(!props.assistantOpen)} className={toolbarIconButtonClass(props.assistantOpen)} title={t('writeToggleAssistant')} aria-label={t('writeToggleAssistant')}><Sparkles className="h-4 w-4" strokeWidth={1.85} /></button>
            <ExportMenu activeFilePath={props.activeFilePath} activeFileIsText={props.activeFileIsText} exportInFlight={props.exportInFlight} exportMenuOpen={props.exportMenuOpen} exportMenuRef={props.exportMenuRef} setExportMenuOpen={props.setExportMenuOpen} onCopyRichText={props.onCopyRichText} onExportFile={props.onExportFile} t={t} />
            <button type="button" onClick={props.onSave} disabled={!props.activeFilePath || !props.activeFileIsText || props.readOnly} className={`${toolbarIconButtonClass()} disabled:cursor-not-allowed disabled:opacity-40`} title={saveTitle} aria-label={saveTitle}><Save className="h-4 w-4" strokeWidth={1.85} /></button>
            <span className={`ml-1 inline-flex min-w-[64px] justify-center rounded-lg px-2.5 py-1 text-[11.5px] font-semibold ${props.readOnly ? 'bg-slate-500/12 text-slate-700 dark:text-slate-300' : SAVE_STATUS_CLS[props.saveStatus]}`}>{props.saveLabel}</span>
          </div>
        </div>
      </header>
    </div>
  )
}
