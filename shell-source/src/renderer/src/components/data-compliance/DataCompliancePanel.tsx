/** Compatibility routes render the same P pages as the normal application drawer. */
import type { ReactElement } from 'react'
import { SlotOutlet, useSlotEntries } from '../../slots/SlotOutlet'
export type DataComplianceSection = 'review' | 'desensitize' | 'history' | 'results'
export type DesensitizeSection = 'material' | 'history' | 'results'
function WorkspacePage({ page }: { page: string }): ReactElement {
  const available = useSlotEntries('sidebar.pages').some(entry => entry.decl.key === page)
  return <div className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-ds-main">{available
    ? <SlotOutlet slot="sidebar.pages" keyedValue={page} />
    : <p role="status" className="p-6 text-[13px] text-ds-muted">本机处理插件尚未就绪，请检查工作台连接后重试。</p>}</div>
}
export function DataCompliancePanel(_props: { activeSection: DataComplianceSection; onSectionChange: (section: DataComplianceSection) => void; modeScope?: 'review' | 'desensitize'; desensitizeKind?: 'info' | 'material' }): ReactElement {
  return <WorkspacePage page="workspace-compliance" />
}
export function DesensitizationPanel(_props: { activeSection: DesensitizeSection; onSectionChange: (section: DesensitizeSection) => void }): ReactElement {
  return <WorkspacePage page="workspace-privacy" />
}
export function DataComplianceSidebarNav(_props: { activeSection: DataComplianceSection; onSectionChange: (section: DataComplianceSection) => void }): ReactElement {
  return <div className="p-4 text-[13px] leading-6 text-ds-muted"><h2 className="mb-2 font-medium text-ds-ink">本机合规审查</h2>在工作页提交材料、查看任务与领取审查报告。</div>
}
export function DesensitizeSidebarNav(_props: { activeSection: DesensitizeSection; onSectionChange: (section: DesensitizeSection) => void }): ReactElement {
  return <div className="p-4 text-[13px] leading-6 text-ds-muted"><h2 className="mb-2 font-medium text-ds-ink">本机脱敏</h2>选择材料后，在本机复核并确认可以交付的内容。</div>
}
