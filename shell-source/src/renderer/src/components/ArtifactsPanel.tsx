import { useMemo, type ReactElement } from 'react'
import { Calculator, Download, Eye, FileBarChart2, FileSearch, FileText, Package, PanelRightClose, Radar, SquareDashed } from 'lucide-react'
import type { ArtifactDomain, ArtifactEntry } from '../lib/artifact-index'
import { ARTIFACT_DOMAIN_LABELS } from '../lib/artifact-index'

const DOMAIN_ICONS: Record<ArtifactDomain, typeof FileText> = {
  calc: Calculator, viz: FileBarChart2, doc: FileText, patrol: Radar, evidence: FileSearch, other: Package
}
const ACTION_BTN_CLS = 'inline-flex h-7 items-center gap-1 rounded-lg border border-ds-border-muted px-2 text-[12px] text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink'

type Props = {
  artifacts: ArtifactEntry[]; className?: string; onPreview: (a: ArtifactEntry) => void
  onDownload: (a: ArtifactEntry) => void; onBackToTask: (a: ArtifactEntry) => void
  activeThreadId: string | null; onClose?: () => void
}

function ArtifactCard({ artifact, onPreview, onDownload, onBackToTask, inActiveThread }: {
  artifact: ArtifactEntry; onPreview: (a: ArtifactEntry) => void; onDownload: (a: ArtifactEntry) => void; onBackToTask: (a: ArtifactEntry) => void; inActiveThread: boolean
}): ReactElement {
  const Icon = DOMAIN_ICONS[artifact.domain]
  const fileName = artifact.filePath.replaceAll('\\', '/').split('/').filter(Boolean).pop() ?? artifact.filePath
  return (
    <section className="rounded-[12px] border border-ds-border-muted bg-ds-card px-3 py-2.5" data-u3-artifact-card={artifact.domain}>
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-ds-border-muted bg-ds-subtle"><Icon className="h-4 w-4 text-ds-muted" strokeWidth={1.7} /></span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium text-ds-ink" title={artifact.title}>{artifact.title}</div>
          <div className="mt-0.5 truncate text-[11px] text-ds-faint" title={artifact.filePath}>{ARTIFACT_DOMAIN_LABELS[artifact.domain]} · {fileName}</div>
        </div>
      </div>
      <div className="mt-2 flex items-center gap-1.5">
        <button type="button" onClick={() => onPreview(artifact)} className={ACTION_BTN_CLS} title="预览"><Eye className="h-3.5 w-3.5" strokeWidth={1.8} />预览</button>
        <button type="button" onClick={() => onDownload(artifact)} className={ACTION_BTN_CLS} title="下载"><Download className="h-3.5 w-3.5" strokeWidth={1.8} />下载</button>
        {!inActiveThread ? <button type="button" onClick={() => onBackToTask(artifact)} className={ACTION_BTN_CLS} title="回到原任务"><SquareDashed className="h-3.5 w-3.5" strokeWidth={1.8} />回到原任务</button> : null}
      </div>
    </section>
  )
}

export function ArtifactsPanel({ artifacts, className, onPreview, onDownload, onBackToTask, activeThreadId, onClose }: Props): ReactElement {
  const grouped = useMemo(() => {
    const groups = new Map<ArtifactDomain, ArtifactEntry[]>()
    for (const a of artifacts) groups.set(a.domain, [...(groups.get(a.domain) ?? []), a])
    return [...groups.entries()]
  }, [artifacts])

  return (
    <aside className={`ds-no-drag flex min-h-0 flex-col overflow-hidden bg-ds-sidebar ${className ?? ''}`} data-u3-artifacts-panel="true">
      <div className="flex h-[50px] shrink-0 items-center gap-2 border-b border-ds-border-muted px-3">
        <Package className="h-[18px] w-[18px] text-ds-muted" strokeWidth={1.75} />
        <div className="min-w-0 flex-1 text-[14px] font-semibold text-ds-ink">产物</div>
        {artifacts.length > 0 ? <span className="rounded-full bg-ds-subtle px-2 py-0.5 text-[10px] font-semibold text-ds-muted">{artifacts.length}</span> : null}
        {onClose ? <button type="button" onClick={onClose} className="ds-code-sidebar-icon-button" aria-label="关闭产物面板" title="关闭"><PanelRightClose className="h-4 w-4" strokeWidth={1.8} /></button> : null}
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-3">
        {!artifacts.length ? (
          <div className="flex min-h-[240px] flex-col items-center justify-center gap-2 px-6 text-center text-[12.5px] leading-6 text-ds-faint"><Package className="h-6 w-6 opacity-60" strokeWidth={1.6} /><p>暂无产物。任务生成图表或文书后会出现在这里。</p></div>
        ) : (
          <div className="space-y-4">
            {grouped.map(([domain, entries]) => (
              <div key={domain}>
                <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] font-semibold text-ds-faint"><span>{ARTIFACT_DOMAIN_LABELS[domain]}</span><span>{entries.length}</span></div>
                <div className="space-y-2">{entries.map((a) => <ArtifactCard key={a.id} artifact={a} onPreview={onPreview} onDownload={onDownload} onBackToTask={onBackToTask} inActiveThread={Boolean(activeThreadId) && a.threadId === activeThreadId} />)}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  )
}
