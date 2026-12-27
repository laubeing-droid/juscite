import { h, homeRequest } from './ws-parts/api.js'
import { FinanceSortPage, ReportsPage } from './finance-pages.js'
import { FileOrganizerPage } from './file-organizer.js'
import { ConnectorSettings } from './connectors.js'
import { IntegrationsPage } from './integrations-client.js'
import { QuotePage } from './governance.js'
import { TaskFile } from './task-file.js'
import { SessionLibrary } from './session-library.js'
import { ComposerActivity } from './composer.js'
import { registerVideoPage } from './video-client.js'
import { ConversationBranches } from './ConversationBranches.tsx'
import { registerResearchPage, registerResearchWorkPage, LawReviewPanel, ProvisionalStream } from './research-client.js'
import { AccessPanel } from './ws-parts/access-panel.js'
import { Profile, Identity } from './ws-parts/identity-panel.js'
import { PrivacyBadge } from './ws-parts/privacy-core.js'
import { PrivacyPage, privacyCss } from './ws-parts/privacy-admin.js'
import { CompliancePage } from './ws-parts/compliance-page.js'
import { BackupPage, backupCss } from './ws-parts/backup-panel.js'
import { IntakePage, intakeCss } from './ws-parts/intake-page.js'
import { HomePage, homeCss } from './ws-parts/home-page.js'
import { VoiceActivity, ElectronicMaterialsPreview, MaterialReaderPanel } from './ws-parts/material-reader.js'
import { WorkspaceRootsPanel } from './ws-parts/workspace-roots.js'
import { CommunityEntry, InboxPage, GroupDiscussionPanel, ChangeRunsCard, DevicesSettingsCard } from './ws-parts/plugin-panels-a.js'
import { ManagedMaterialsPanel, IngestionMonitorTab, ExportTransfersPanel, CourtAccountsPanel, ConversationExportTrigger, DirectoryStatsAndMentionsPanel } from './ws-parts/plugin-panels-b.js'

export {
  materialCoverageLine, taskHistoryView, sessionActivityView, searchEnginesView, searchDisplay,
  WorkspaceTaskHistoryPanel, SessionActivityPanel, WorkspaceSearchPanel,
} from './ws-parts/home-activity.js'
export { derivedWorkspaceStatusView, DerivedWorkspacePanel } from './ws-parts/usage-panel.js'

const composerRequest = (path, body) => homeRequest('juscite-workspace/' + path, body)

const SIMPLE_PAGES = [
  [{ key: 'workspace-quote', category: 'materials', label: '核对选区', order: 8 }, p => h(QuotePage, { ...p, request: homeRequest })],
  [{ key: 'workspace-task-file', category: 'materials', label: '材料定位', order: 8 }, p => h(TaskFile, p)],
  [{ key: 'workspace-inbox', category: 'materials', label: '收件箱', order: 4 }, p => h(InboxPage, p)],
  [{ key: 'workspace-help', category: 'desktop', settingsTab: true, label: '帮助', order: 8 }, () => h(CommunityEntry)],
  [{ key: 'workspace-electronic', category: 'materials', label: '电子数据', order: 7 }, p => h(ElectronicMaterialsPreview, p)],
  [{ key: 'workspace-roots', category: 'materials', label: '工作区与电子源', order: 9 }, p => h(WorkspaceRootsPanel, p)],
  [{ key: 'workspace-material-reader', category: 'materials', label: '卷宗阅读', order: 6 }, p => h(MaterialReaderPanel, p)],
  [{ key: 'workspace-privacy', category: 'materials', label: '本机隐私与脱敏', order: 5 }, p => h(PrivacyPage, p)],
  [{ key: 'finance-sort', category: 'materials', label: '对账整理', order: 7 }, p => h(FinanceSortPage, p)],
  [{ key: 'workspace-file-organizer', category: 'materials', label: '案卷文件整理', order: 8 }, p => h(FileOrganizerPage, p)],
  [{ key: 'workspace-reports', category: 'desktop', label: '参数报表', order: 9 }, p => h(ReportsPage, p)],
  [{ key: 'workspace-compliance', category: 'materials', label: '数据合规审查', order: 6 }, p => h(CompliancePage, p)],
  [{ key: 'case-intake', category: 'cases', label: '智能录入建档', order: -5 }, p => h(IntakePage, p)],
  [{ key: 'workspace-research', category: 'desktop', label: '研究作业', order: 26 }, p => registerResearchWorkPage(p)],
  [{ key: 'workspace-branches', category: 'desktop', label: '分支画布', order: 7 }, p => h(ConversationBranches, { key: p.activeThreadId, activeThreadId: p.activeThreadId, onSelectThread: p.onSelectThread })],
  [{ key: 'workspace-home', category: 'desktop', label: '工作台首页', order: -10 }, p => h(HomePage, p)],
  [{ key: 'workspace-backup', category: 'desktop', settingsTab: true, label: '备份与恢复', order: 30 }, p => h(BackupPage, p)],
  [{ key: 'workspace-connectors', category: 'desktop', settingsTab: true, label: '连接器与模型凭据', order: 3 }, p => h(ConnectorSettings, p)],
  [{ key: 'workspace-integrations', category: 'desktop', settingsTab: true, label: '集成', order: 2 }, p => h(IntegrationsPage, p)],
  [{ key: 'juscite-workspace-profile', category: 'desktop', settingsTab: true, accessGate: true, label: '我的资料', order: 0 }, p => p.mode === 'stepup' ? h(AccessPanel, { initialStepUp: true, onVerified: p.onVerified }) : p.mode === 'access' ? h(AccessPanel) : h(Profile, p)],
  [{ key: 'workspace-group-discussion', category: 'desktop', label: '审校讨论', order: 12 }, p => h(GroupDiscussionPanel, p)],
  [{ key: 'workspace-change-runs', category: 'materials', label: '改动留痕', order: 11 }, () => h(ChangeRunsCard)],
  [{ key: 'workspace-managed-materials', category: 'materials', label: '受管资料', order: 6 }, () => h(ManagedMaterialsPanel)],
  [{ key: 'workspace-stats-mentions', category: 'materials', label: '目录统计与提及', order: 18 }, () => h(DirectoryStatsAndMentionsPanel)],
  [{ key: 'workspace-ingestion-monitor', category: 'materials', label: '摄取监视', order: 12 }, () => h(IngestionMonitorTab)],
  [{ key: 'workspace-export-transfers', category: 'materials', label: '导出任务', order: 14 }, () => h(ExportTransfersPanel)],
  [{ key: 'workspace-court-accounts', category: 'desktop', settingsTab: true, accessGate: true, label: '法院账号与送达', order: 16 }, () => h(CourtAccountsPanel)],
  [{ key: 'workspace-devices', category: 'desktop', settingsTab: true, accessGate: true, label: '设备与同步', order: 4 }, () => h(DevicesSettingsCard)],
]

const plugin = {
  name: 'juscite-workspace-client',
  inject: ['slots'],
  apply(host) {
    const slots = []
    const ctx = {
      effect: host.effect.bind(host),
      slots: { register: (decl, fn) => { const r = host.slots.register(decl, fn); slots.push(decl.label || decl.key || decl.id); return r } },
    }
    registerVideoPage(ctx)
    registerResearchPage(ctx, { LawReviewPanel, ProvisionalStream })
    ctx.effect(() => { const style = document.createElement('style'); style.textContent = privacyCss + backupCss + homeCss + intakeCss; document.head.append(style); return () => style.remove() }, undefined, 'application')
    ctx.slots.register({ name: 'conversation.input.activity', id: 'juscite-workspace-composer', scope: 'session', order: 1 }, p => (p.draftKey || p.threadId) && p.getText ? h(ComposerActivity, { ...p, threadId: p.draftKey || p.threadId, key: p.draftKey || p.threadId, call: composerRequest }) : null)
    ctx.slots.register({ name: 'conversation.input.activity', id: 'juscite-workspace-voice', scope: 'session', order: 0 }, p => h(VoiceActivity, p))
    ctx.slots.register({ name: 'application.toolbar', id: 'juscite-privacy-control', scope: 'application', order: 0 }, p => h(PrivacyBadge, p))
    ctx.slots.register({ name: 'application.toolbar', key: 'workspace-export-conversation', id: 'workspace-export-conversation', scope: 'application', label: '导出会话', order: 90 }, p => h(ConversationExportTrigger, p || {}))
    ctx.slots.register({ name: 'sidebar.identity', id: 'juscite-workspace-identity', scope: 'application', order: 0 }, () => h(Identity))
    ctx.slots.register({ name: 'sidebar.pages', key: 'workspace-sessions', id: 'workspace-sessions', scope: 'application', category: 'desktop', label: '会话管理', order: 6 }, p => h(SessionLibrary, { ...p, request: homeRequest, slots }))
    for (const [meta, render] of SIMPLE_PAGES) ctx.slots.register({ name: 'sidebar.pages', id: meta.key, scope: 'application', ...meta }, render)
  },
}

export default plugin
