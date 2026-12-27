/* Plugin-owned case application; uses the existing shell bridge and page slot. */
import { IntakeBoard } from './intake-board.js'
import { InterviewRunner } from './interview-runner.js'
import { VizLazyPage } from './viz-lazy-page.js'
import { QuickSearchPanel, IntentSuggestBar } from './intent-search.js'
import { CaseApplication } from './panels/case-application.js'
import { ContractsTab } from './panels/contracts-tab.js'
import { ContractTablesPanel } from './panels/panel-group-01.js'
import { EventStreamList, renderAiReviewList, renderTelemetrySection } from './panels/panel-group-07.js'
import { AnalysisOverviewPanel, PreparationChecklist, ReferenceFreshnessBar, applyCaseUpdateList, buildReferenceFreshness, locateOpinionSourceTarget, resolveOpinionSource, verifyReferenceFreshness } from './panels/panel-group-08.js'
import { ConsultationApplication, EvidenceConfirmAction, EvidenceConfirmDialog, LeadApplication } from './panels/panel-group-09.js'
import { NonlitApplication } from './panels/panel-group-10.js'
import { ContactApplication, CourierApplication, MailApplication } from './panels/panel-group-12.js'
import { FolderBindingPanel, SupplementaryPanel } from './panels/panel-group-16.js'
import { ArchivePanel, ClosingPanel, MatterGatePanel, ReviewSignoffPanel, ScanSessionPanel } from './panels/panel-group-17.js'
import { CaseAccessPanel, MaterialsTab, TeamPanel, VolumePanel } from './panels/panel-group-18.js'
import { BundleMergeDialog, ClientProfileExtraFields, ConflictScanPanel, CourtsAdminPanel, CrossCaseContactSearch, TagFilterBar } from './panels/panel-group-19.js'
import { AssignmentsPanel, CaseMetaExtraFields, CaseRecoveryDialog, ContactImportEntry, DemoSeedCard, EnforcementPanel, InsightsPanel, OaImportPanel, PropertyCluesPanel, VendorsPanel, WorkflowStageBar } from './panels/panel-group-20.js'
import { CaseDocDrawer, MatterContextForm, OaWorkflowPanel, P12W50ProjectThreadsPanel, ProjectFoldersTree, ProjectWorkbenchTab, ProjectWorkspacePanel } from './panels/panel-group-21.js'
import { CaseQaPanel, CourtDeliveryPanel, CourtFilingEnvTab, CourtFilingPanel, EvidenceSearchHitRow, GroundedSanitizePanel, OutputsChainPanel, ProjectDocsChatPanel, RoutingConfirmCard, SimulationPanel, VolumePasswordRow, YuandianInvestigationPanel, renderMailTemplatePicker, renderTextBlockInsert } from './panels/panel-group-22.js'
import { api, h } from './panels/shared-ui.js'

const NotesRoot = require('./notes/notes-entry.js').default
export default { name: 'juscite-cases-client', inject: ['slots'], renderMailTemplatePicker, renderTextBlockInsert, VolumePasswordRow, apply(ctx) {
    // P13-W21：只读页面注册查询（按真实 sidebar.pages 注册表判断入口是否启用，不伪造未注册页面）。
    const hasPage = (key) => typeof ctx.slots?.hasPage === 'function' ? ctx.slots.hasPage(key) === true : false
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'juscite-cases-workbench', id: 'cases-workbench', scope: 'application', category: 'cases', order: 10, label: '案件' }, (ownerProps) => h(CaseApplication, { ...ownerProps, hasPage })))
    // P07-W01 笔记空间页（UpstreamDoc 移植入口；收件箱/案件本/自定义本三本 + 富文本 + 双链 + KB 副本）
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'case-notes', id: 'case-notes', scope: 'application', category: 'cases', order: 45, label: '笔记' }, (ownerProps) => h(NotesRoot, { initialNotebookId: typeof ownerProps?.navigationTarget?.notebookId === 'string' ? ownerProps.navigationTarget.notebookId : undefined })))
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'case-leads', id: 'case-leads', scope: 'application', category: 'cases', order: 5, label: '案源空间' }, (ownerProps) => h(LeadApplication, { navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication })))
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'case-consultations', id: 'case-consultations', scope: 'application', category: 'cases', order: 20, label: '法律咨询' }, (ownerProps) => h(ConsultationApplication, { navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication })))
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'case-nonlit', id: 'case-nonlit', scope: 'application', category: 'cases', order: 30, label: '非诉与顾问' }, (ownerProps) => h(NonlitApplication, ownerProps)))
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'case-parties', id: 'case-parties', scope: 'application', category: 'cases', order: 40, label: '当事人' }, (ownerProps) => h(ContactApplication, { navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication })))
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'contract-tables', id: 'contract-tables', scope: 'application', category: 'cases', order: 49, label: '合同子表' }, () => h(ContractTablesPanel)))
    ctx.effect(() => ctx.slots.register({ name:'sidebar.pages',key:'case-intake-board',id:'case-intake-board',scope:'application',category:'cases',order:7,label:'接案台账' }, props=>h(IntakeBoard,{...props,api})))
    ctx.effect(() => ctx.slots.register({ name:'sidebar.pages',key:'case-interviews',id:'case-interviews',scope:'application',category:'cases',order:8,label:'协作问卷' }, props=>h(InterviewRunner,{...props,api})))
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'case-mail', id: 'case-mail', scope: 'application', category: 'cases', order: 50, label: '邮件' }, (ownerProps) => h(MailApplication, { navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication })))
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'case-couriers', id: 'case-couriers', scope: 'application', category: 'cases', order: 60, label: '快递寄收' }, (ownerProps) => h(CourierApplication, { navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication })))
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'case-visualization', id: 'case-visualization', scope: 'application', category: 'cases', label: '案件可视化', order: 60 }, (ownerProps) => h(VizLazyPage, ownerProps)))
  } }
export { renderTelemetrySection, renderAiReviewList, AnalysisOverviewPanel, EventStreamList, PreparationChecklist, CaseApplication, applyCaseUpdateList, buildReferenceFreshness, verifyReferenceFreshness, ReferenceFreshnessBar, resolveOpinionSource, locateOpinionSourceTarget, EvidenceConfirmDialog, EvidenceConfirmAction, QuickSearchPanel, IntentSuggestBar, ContractsTab, SupplementaryPanel, FolderBindingPanel, ScanSessionPanel, ArchivePanel, ClosingPanel, ReviewSignoffPanel, MatterGatePanel, TeamPanel, CaseAccessPanel, MaterialsTab, VolumePanel, TagFilterBar, BundleMergeDialog, CourtsAdminPanel, ConflictScanPanel, ClientProfileExtraFields, CrossCaseContactSearch, VendorsPanel, DemoSeedCard, CaseRecoveryDialog, ContactImportEntry, OaImportPanel, CaseMetaExtraFields, AssignmentsPanel, PropertyCluesPanel, WorkflowStageBar, InsightsPanel, EnforcementPanel, OaWorkflowPanel, ProjectWorkbenchTab, ProjectFoldersTree, P12W50ProjectThreadsPanel, MatterContextForm, ProjectWorkspacePanel, CaseDocDrawer, CourtDeliveryPanel, CourtFilingPanel, CaseQaPanel, OutputsChainPanel, RoutingConfirmCard, SimulationPanel, EvidenceSearchHitRow, GroundedSanitizePanel, ProjectDocsChatPanel, CourtFilingEnvTab, YuandianInvestigationPanel, renderMailTemplatePicker, renderTextBlockInsert, VolumePasswordRow }
