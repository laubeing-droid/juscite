import {
  h, apiButler, apiCases, buildChatAttachment, escapeHtml, fetchDocxOpen, invalidateDocxBytesCache,
  officeFileTypeOf, officeKindOf, PPTX_METHOD_GUIDE, verifyFrozenLocator, zipMagicOk,
} from './sections/client-core.js'
import {
  classifyDocxMountFailure, createDocxEditor, exportNativePdf, groupAgentChanges, recoveryPane,
  renderEditorFailurePane, renderPdfOptions, scheduleIdleSave, serializeTrackChanges, updateDocumentFields,
} from './sections/docx-editor.js'
import {
  renderCompliancePanel, renderContextPanel, renderCopyTemplateDialog, renderPlainLanguageAction,
  renderPreviewPanel, renderReviewDeliveryPanel, renderSourceDocumentPanel, renderTranslationPanel,
} from './sections/doc-panels.js'
import { classifyIntent, DocAiPanel, INTENT_ACTION_TOOLS, intentChipRequest, intentChips } from './sections/doc-ai-panel.js'
import { deliveryPane, renderDeliveriesPanel, renderSummaryPanel, renderWorkReportPanel } from './sections/deliveries-panels.js'
import { RedactCopyPanel } from './sections/quality-panels.js'
import {
  importHtmlToSession, renderBlocksPanel, renderBulkScopePanel, renderFieldsPanel, renderFormEntry,
  renderPatchPreview, renderProposalsPanel, renderReferenceFormatPanel, renderReviewsPanel, renderTemplateBatchArea,
} from './sections/review-panels.js'
import {
  bookmarkClauses, bookmarkNameFor, documentProtectionState, findRanges, gatherExtraScopes, goToBookmark,
  officeError, officeUnknownError, searchWindow, stripLeadingEnumerator, watchDocumentChanges, WORD_SEARCH_LIMIT,
} from './sections/word-search.js'
import {
  anchorMatches, applyRedline, buildDraftHtml, buildSelectionToolRequest, clauseBlocks, clearHighlights,
  createSelectionToolRunner, CRITIQUE_SCHEME_BY_LEVEL, critiqueHint, FILL_TOKEN_LIMIT, fillTokens, headWindow,
  highlightIssues, insertBriefAtCursor, JUSCITE_CONTROL_TAG, ladderCard, locateClauseRangeLocal, lockControls,
  replySelectionComment, resolveCommentThreadForSelection, richInsert, SELECTION_TOOLS, selectionConflict,
  selectionTools, tagControls, tailWindow, useSelectionSafe,
} from './sections/word-selection.js'
import {
  buildCaseNoteBody, CaseNoteDialog, citationText, insertCitationFootnote, insertCitationTable, locateCitation,
  negotiationClauseRow, renderChangeRequestPanel, renderNegotiationPanel, renderReviewSnapshotPanel,
  saveAnswerToCaseNotes, snapshotDecisionRows,
} from './sections/case-notes-citations.js'
import {
  AiSessionResumePanel, counterReplyOutgoingText, DraftingRunPanel, DraftJobsPanel, renderCounterReplyCard,
  renderDraftingRunPanel,
} from './sections/drafting-panels.js'
import {
  renderDeliverySetPanel, renderElementPanel, renderInsightPanel, renderLanguageControl, renderLitigationPanel,
  renderMemoView, renderSpecializedPanel, renderStagingPanel, renderStanceConfirmPanel, renderVerifyReportView,
} from './sections/litigation-review-panels.js'
import { MatrixPage, matrixStepStrict, renderAttempt, renderRunSteps } from './sections/matrix-page.js'
import {
  matrixApplyPresetOnRename, pollMatrixStatus, presetForTitle, renderCellByDto, renderChatPanel,
  renderColumnEditor, renderExportButton, renderGenerateControls, renderMatrixTable,
} from './sections/matrix-table-chat.js'
import { renderConceptColumnEditor, renderDecisionColumnPanel, renderTypedCellInput } from './sections/matrix-concept-decision.js'
import { ExportWordAction, MatrixReviewPage, renderReportExportActions } from './sections/matrix-review-page.js'
import { ExtractsPage, renderDatacellQueue, renderFieldsetEditor } from './sections/extracts-page.js'
import {
  ApiCreateInfoCard, CaseTemplateRenderPanel, ComparisonPanel, DestinationCheckBar, ExtSignDeliveryPanel,
  loadColumnPrefs, MultiDocTablePanel, PdfEncryptExportPanel, PptxGeneratorPanel, renderBuiltinWorkflowPicker,
  renderColumnSelector, renderDraftsPanel, renderEditCardsGroup, renderFolderTree, renderInterviewPanel,
  renderLabelManager, renderMaintenancePanel, renderNamingPreview, renderPlaceholderCatalog, renderSubtypePicker,
  renderTagRuleEditor, renderTemplateAssetPanel, renderTemplateTree, renderTextBlockMenu, renderTransferAction,
  renderWorkProductHeader, saveColumnPrefs, SharePresignPanel, VersionComparePanel,
} from './sections/workspace-panels.js'
import { css } from './sections/docs-css.js'
import { DocsPage } from './sections/docs-page/index.js'
import { ExportHtmlAction } from './src/entry.tsx'
import { buildReportHtml } from './src/report-html.tsx'
import {
  BatchDownloadPanel, DefaultSignatureProfilePanel, ParticipantEditor, RecipientListPanel, RecipientSignPage,
  renderInviteMailDialog, renderSigningPanel, renderTemplateAdminActions, reorderRecipientsImmutable, RequestList,
  routeDraftState, SignaturesPage, SignaturesPanel, SignaturesView, SigningWorkflowPage, VIEW_META,
} from './signatures-client.js'
import { DOCX_READONLY_HINT, mountPdf, PdfViewerPage, registerPdfPage, selfSignPanel, verifyPanel } from './pdf-client.js'
import {
  ANNOTATION_VIEW_CSS, AnnotationSourceView, bindSourceHighlight, chatSourceHighlightId, convert, markStaleSources,
  parseHighlightId, safeOpenSourceUrl, searchHighlight,
} from './annotation-view.tsx'
import {
  createPrefillSession, removePrefillWidgetAndPruneRoles, syncDateWidgets, validatePrefillWidgets,
  widgetDataValue, WidgetPrefillPanel,
} from './pdf-widget-prefill.jsx'

export { buildCaseNoteBody, saveAnswerToCaseNotes }

export default {
  name: 'juscite-docs-client', inject: ['slots'],
  renderInterviewPanel, renderDraftsPanel, renderLabelManager, renderFolderTree, renderNamingPreview, renderTagRuleEditor,
  renderMaintenancePanel, classifyIntent, intentChips, intentChipRequest, INTENT_ACTION_TOOLS, DocAiPanel, RedactCopyPanel,
  renderDraftingRunPanel, renderCounterReplyCard, counterReplyOutgoingText, DraftingRunPanel, DraftJobsPanel, AiSessionResumePanel,
  renderElementPanel, renderStagingPanel, renderLanguageControl, insertCitationFootnote, insertCitationTable, locateCitation,
  citationText, createDocxEditor, officeKindOf, officeFileTypeOf, zipMagicOk, verifyFrozenLocator, buildChatAttachment,
  PPTX_METHOD_GUIDE, groupAgentChanges, DocsPage, fetchDocxOpen, invalidateDocxBytesCache, updateDocumentFields,
  renderCopyTemplateDialog, renderTranslationPanel, renderReviewDeliveryPanel, renderContextPanel, renderPreviewPanel,
  renderSourceDocumentPanel, renderPlainLanguageAction, renderCompliancePanel, renderDeliveriesPanel, deliveryPane,
  renderSummaryPanel, renderWorkReportPanel, renderReportExportActions, ExportWordAction, ExportHtmlAction, buildReportHtml,
  exportNativePdf, renderPdfOptions, importHtmlToSession, renderProposalsPanel, renderTemplateBatchArea, renderLitigationPanel,
  renderSpecializedPanel, renderFieldsPanel, renderFormEntry, renderBlocksPanel, renderPatchPreview, renderReferenceFormatPanel,
  insertBriefAtCursor, scheduleIdleSave, recoveryPane, renderEditorFailurePane, classifyDocxMountFailure, serializeTrackChanges,
  renderBulkScopePanel, renderReviewsPanel, officeError, officeUnknownError, documentProtectionState, searchWindow,
  stripLeadingEnumerator, gatherExtraScopes, findRanges, bookmarkNameFor, bookmarkClauses, goToBookmark, watchDocumentChanges,
  useSelectionSafe, selectionConflict, buildSelectionToolRequest, createSelectionToolRunner, selectionTools, SELECTION_TOOLS,
  highlightIssues, clearHighlights, critiqueHint, richInsert, fillTokens, tagControls, lockControls, resolveCommentThreadForSelection,
  replySelectionComment, buildDraftHtml, clauseBlocks, escapeHtml, applyRedline, headWindow, tailWindow, anchorMatches,
  locateClauseRangeLocal, ladderCard, WORD_SEARCH_LIMIT, renderReviewSnapshotPanel, renderChangeRequestPanel, renderNegotiationPanel,
  apiButler, renderStanceConfirmPanel, renderDeliverySetPanel, renderMemoView, renderVerifyReportView, renderInsightPanel,
  MatrixPage, renderRunSteps, renderAttempt, matrixStepStrict, MatrixReviewPage, ExtractsPage, renderFieldsetEditor,
  renderDatacellQueue, renderMatrixTable, renderColumnEditor, renderCellByDto, renderConceptColumnEditor, renderTypedCellInput,
  renderDecisionColumnPanel, renderExportButton, renderGenerateControls, pollMatrixStatus, renderChatPanel, matrixApplyPresetOnRename,
  presetForTitle, apiCases, snapshotDecisionRows, negotiationClauseRow, JUSCITE_CONTROL_TAG, CRITIQUE_SCHEME_BY_LEVEL,
  FILL_TOKEN_LIMIT, buildCaseNoteBody, saveAnswerToCaseNotes, CaseNoteDialog, renderTemplateTree, renderPlaceholderCatalog,
  renderSubtypePicker, SignaturesPanel, BatchDownloadPanel, SignaturesPage, RequestList, ParticipantEditor, SigningWorkflowPage,
  mountPdf, registerPdfPage, verifyPanel, selfSignPanel, PdfViewerPage, DOCX_READONLY_HINT, VIEW_META, SignaturesView,
  routeDraftState, reorderRecipientsImmutable, RecipientListPanel, RecipientSignPage, renderSigningPanel, renderTemplateAdminActions,
  renderInviteMailDialog, DefaultSignatureProfilePanel, PdfEncryptExportPanel, DestinationCheckBar, renderTextBlockMenu,
  renderTransferAction, renderTemplateAssetPanel, renderBuiltinWorkflowPicker, renderWorkProductHeader, AnnotationSourceView,
  bindSourceHighlight, convert, chatSourceHighlightId, parseHighlightId, searchHighlight, markStaleSources, safeOpenSourceUrl,
  ANNOTATION_VIEW_CSS, WidgetPrefillPanel, widgetDataValue, syncDateWidgets, validatePrefillWidgets, removePrefillWidgetAndPruneRoles,
  createPrefillSession, ComparisonPanel, VersionComparePanel, MultiDocTablePanel, CaseTemplateRenderPanel, PptxGeneratorPanel,
  renderEditCardsGroup, loadColumnPrefs, saveColumnPrefs, renderColumnSelector, ApiCreateInfoCard, SharePresignPanel, ExtSignDeliveryPanel,
  apply(ctx) {
    ctx.effect(() => { const style = document.createElement('style'); style.textContent = css + '\n' + ANNOTATION_VIEW_CSS; document.head.append(style); return () => style.remove() }, undefined, 'application')
    ctx.slots.register({ name: 'sidebar.pages', key: 'docs-writing', id: 'docs-writing', scope: 'application', keepAlive: true, category: 'documents', label: '文书起草', order: 20 }, (props) => h(DocsPage, props))
    ctx.slots.register({ name: 'sidebar.pages', key: 'docs-signatures', id: 'docs-signatures', scope: 'application', keepAlive: true, category: 'documents', label: '电子签署', order: 25 }, (props) => h(SignaturesPage, props))
    ctx.slots.register({ name: 'sidebar.pages', key: 'docs-signing', id: 'docs-signing', scope: 'application', category: 'documents', label: '对外签署', order: 25 }, (props) => h(SigningWorkflowPage, props))
    registerPdfPage(ctx)
    ctx.effect(() => renderReportExportActions(ctx), undefined, 'application')
  },
}
