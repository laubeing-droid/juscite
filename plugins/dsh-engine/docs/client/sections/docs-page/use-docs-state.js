import React from 'react'
import { api, apiCases } from '../client-core.js'

const { useLayoutEffect, useRef, useState } = React

function useCoreDocStates(caseId) {
  const caseRef = useRef(caseId); caseRef.current = caseId
  const [batchIds, setBatchIds] = useState([]), [zipMode, setZipMode] = useState('partial'), [batchResult, setBatchResult] = useState(null)
  const [copyCount, setCopyCount] = useState(1), [copyTitle, setCopyTitle] = useState(''), [copyResponse, setCopyResponse] = useState(null)
  const [comparisonPage, setComparisonPage] = useState(null), [agentRequest, setAgentRequest] = useState('')
  const [intentDismissed, setIntentDismissed] = useState(false), [intentPending, setIntentPending] = useState(null)
  const [draftModel, setDraftModel] = useState(''), [generatedDraft, setGeneratedDraft] = useState(null)
  const [documents, setDocuments] = useState([]), [selected, setSelected] = useState(''), [current, setCurrent] = useState(null)
  const [native, setNative] = useState([]), [proposals, setProposals] = useState([]), [history, setHistory] = useState([])
  const [triageMarks, setTriageMarks] = useState(new Map()), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false), [dirty, setDirty] = useState(false), [mode, setMode] = useState('editing'), [externalRevision, setExternalRevision] = useState(null)
  const draftScope = useRef(0)
  useLayoutEffect(() => { draftScope.current++; setGeneratedDraft(null); setAgentRequest('') }, [caseId, current?.id])
  return {
    caseId, caseRef, batchIds, setBatchIds, zipMode, setZipMode, batchResult, setBatchResult, copyCount, setCopyCount, copyTitle, setCopyTitle, copyResponse, setCopyResponse,
    comparisonPage, setComparisonPage, agentRequest, setAgentRequest, intentDismissed, setIntentDismissed, intentPending, setIntentPending, draftModel, setDraftModel,
    generatedDraft, setGeneratedDraft, documents, setDocuments, selected, setSelected, current, setCurrent, native, setNative, proposals, setProposals, history, setHistory,
    triageMarks, setTriageMarks, error, setError, notice, setNotice, busy, setBusy, dirty, setDirty, mode, setMode, externalRevision, setExternalRevision, draftScope,
  }
}

function useIoAndFeatureStates() {
  const [staged, setStaged] = useState([]), [templates, setTemplates] = useState([]), [office, setOffice] = useState(null)
  const [ocrEngines, setOcrEngines] = useState(null), [ocrJobs, setOcrJobs] = useState([]), [ocrPaths, setOcrPaths] = useState([]), [ocrMode, setOcrMode] = useState('pipeline'), [doclingReport, setDoclingReport] = useState(null)
  const [renditions, setRenditions] = useState([]), [pdfArchive, setPdfArchive] = useState({ pdfa: false, tagged: false })
  const [ann, setAnn] = useState({ page: 1, pageUrl: '', pageSource: null, items: [], structural: [], region: null, drawing: null, box: null, boxPt: null })
  const [copyForm, setCopyForm] = useState({ sourceId: '', count: 1, name: '' }), [copyResult, setCopyResult] = useState(null)
  const [trans, setTrans] = useState({ target: '', jurisdiction: '', segments: '', draft: null, warnings: [], notice: '' })
  const [deliveryForm, setDeliveryForm] = useState({ kind: 'stakeholder-summary', audience: '', channel: 'email', text: '' }), [deliveries, setDeliveries] = useState([]), [reconcileResult, setReconcileResult] = useState(null)
  const [plain, setPlain] = useState({ audience: '', explanation: '', result: null }), [compliance, setCompliance] = useState({ method: 'hiring-review', steps: {}, unverified_jurisdictions: '', manifest: null })
  const [contextForm, setContextForm] = useState({ contextId: '' }), [contexts, setContexts] = useState([]), [previewForm, setPreviewForm] = useState({ model: '' }), [preview, setPreview] = useState({})
  const [sourceForm, setSourceForm] = useState({ id: '', quote: '' }), [sourceResult, setSourceResult] = useState(null), [sourceVerification, setSourceVerification] = useState(null)
  const [downloadAs, setDownloadAs] = useState(''), [assignCase, setAssignCase] = useState(''), [assignCandidates, setAssignCandidates] = useState([])
  const [printStub, setPrintStub] = useState({ html: null, meta: null, busy: false, notice: '' }), [printFavorites, setPrintFavorites] = useState([])
  const [showPlaybooks, setShowPlaybooks] = useState(false), [showProofread, setShowProofread] = useState(false), [showQualityReview, setShowQualityReview] = useState(false)
  const [showAdversarial, setShowAdversarial] = useState(false), [showPptxMethod, setShowPptxMethod] = useState(false), [frozenSelection, setFrozenSelection] = useState(null)
  const [batch, setBatch] = useState({ phase: 'idle', templateId: '', encoding: 'utf-8', read: null, mapping: {}, preview: null, batchId: null, batchStatus: '', rows: [], notice: '' })
  const [refFormat, setRefFormat] = useState({ scope: 'all', name: '', result: null }), [extSessions, setExtSessions] = useState([]), [editorFailure, setEditorFailure] = useState(null)
  return {
    staged, setStaged, templates, setTemplates, office, setOffice, ocrEngines, setOcrEngines, ocrJobs, setOcrJobs, ocrPaths, setOcrPaths, ocrMode, setOcrMode, doclingReport, setDoclingReport,
    renditions, setRenditions, pdfArchive, setPdfArchive, ann, setAnn, copyForm, setCopyForm, copyResult, setCopyResult, trans, setTrans, deliveryForm, setDeliveryForm,
    deliveries, setDeliveries, reconcileResult, setReconcileResult, plain, setPlain, compliance, setCompliance, contextForm, setContextForm, contexts, setContexts,
    previewForm, setPreviewForm, preview, setPreview, sourceForm, setSourceForm, sourceResult, setSourceResult, sourceVerification, setSourceVerification,
    downloadAs, setDownloadAs, assignCase, setAssignCase, assignCandidates, setAssignCandidates, printStub, setPrintStub, printFavorites, setPrintFavorites,
    showPlaybooks, setShowPlaybooks, showProofread, setShowProofread, showQualityReview, setShowQualityReview, showAdversarial, setShowAdversarial,
    showPptxMethod, setShowPptxMethod, frozenSelection, setFrozenSelection, batch, setBatch, refFormat, setRefFormat, extSessions, setExtSessions, editorFailure, setEditorFailure,
  }
}

function useReviewStates() {
  const [serviceProposals, setServiceProposals] = useState([]), [htmlPreview, setHtmlPreview] = useState(null), [structuralItems, setStructuralItems] = useState([])
  const [compare, setCompare] = useState({ running: false, otherName: '', documentTitle: '', baseRevision: null, currentRevision: null, preview: null, notice: '', limitation: '' })
  const [tracked, setTracked] = useState([]), [trackedScope, setTrackedScope] = useState(''), [bulk, setBulk] = useState({ grain: 'literal', literal: '', author: '', checked: {} })
  const [bulkProgress, setBulkProgress] = useState(null), [authorFilter, setAuthorFilter] = useState(''), [intentBookmarks, setIntentBookmarks] = useState([])
  const [reviewInput, setReviewInput] = useState({ find: '', context: '', suggestion: '', replace: '', precheck: null, review: null }), [contractReviewStale, setContractReviewStale] = useState(null)
  const [stanceByDoc, setStanceByDoc] = useState({}), [deliverySet, setDeliverySet] = useState(null), [reduxTable, setReduxTable] = useState(null)
  const [memoView, setMemoView] = useState(null), [verifyReport, setVerifyReport] = useState(null), [insightState, setInsightState] = useState(null)
  const [exchanges, setExchanges] = useState({ prepared: null, inspection: null, receipt: null, items: [] }), [exchangeForm, setExchangeForm] = useState({ requestId: '', party: '', baseRevision: '' })
  const [historyQuery, setHistoryQuery] = useState({ text: '', result: null, source: null }), [markupItems, setMarkupItems] = useState([]), [markupDecide, setMarkupDecide] = useState({})
  const [registry, setRegistry] = useState({ form: { target: '', before: '', after: '', reason: '' }, status: null })
  const [selectionTool, setSelectionTool] = useState({ tool: 'rewrite', busy: false, cancelled: false, error: '', snapshot: null, result: null, conflict: null }), [selectionLive, setSelectionLive] = useState(null)
  const [snap, setSnap] = useState(null), [crForm, setCrForm] = useState({ reviewer: '', scope: '', category: '实质', note: '' }), [crPending, setCrPending] = useState([])
  const [negForm, setNegForm] = useState({ dealId: '', contractId: '', clauseKey: '', status: 'proposed', actor: '', source: 'lawyer', basis: '' })
  const [negRows, setNegRows] = useState([]), [negContracts, setNegContracts] = useState([]), [negCandidate, setNegCandidate] = useState(null)
  const [redlineEdits, setRedlineEdits] = useState({}), [redlineFeedback, setRedlineFeedback] = useState({}), [cardNote, setCardNote] = useState({}), [clauseSaved, setClauseSaved] = useState(null), [ladderBusy, setLadderBusy] = useState(false)
  return {
    serviceProposals, setServiceProposals, htmlPreview, setHtmlPreview, structuralItems, setStructuralItems, compare, setCompare, tracked, setTracked, trackedScope, setTrackedScope,
    bulk, setBulk, bulkProgress, setBulkProgress, authorFilter, setAuthorFilter, intentBookmarks, setIntentBookmarks, reviewInput, setReviewInput, contractReviewStale, setContractReviewStale,
    stanceByDoc, setStanceByDoc, deliverySet, setDeliverySet, reduxTable, setReduxTable, memoView, setMemoView, verifyReport, setVerifyReport, insightState, setInsightState,
    exchanges, setExchanges, exchangeForm, setExchangeForm, historyQuery, setHistoryQuery, markupItems, setMarkupItems, markupDecide, setMarkupDecide, registry, setRegistry,
    selectionTool, setSelectionTool, selectionLive, setSelectionLive, snap, setSnap, crForm, setCrForm, crPending, setCrPending, negForm, setNegForm, negRows, setNegRows,
    negContracts, setNegContracts, negCandidate, setNegCandidate, redlineEdits, setRedlineEdits, redlineFeedback, setRedlineFeedback, cardNote, setCardNote, clauseSaved, setClauseSaved, ladderBusy, setLadderBusy,
  }
}

export function useDocsState(caseId) {
  const core = useCoreDocStates(caseId), io = useIoAndFeatureStates(), rev = useReviewStates()
  const refs = {
    zipRequest: useRef(null), replacementInput: useRef(null), mount: useRef(), toolbar: useRef(), fileInput: useRef(), editor: useRef(), documentRef: useRef(),
    dirtyRef: useRef(false), changeSequence: useRef(0), alive: useRef(true), operation: useRef(false), savePromise: useRef(), cursor: useRef('0'), openSequence: useRef(0),
    stageInput: useRef(), ocrInput: useRef(), doclingInput: useRef(), runningOcr: useRef(new Set()), assignInput: useRef(null), assignFileInput: useRef(null),
    compareInput: useRef(), compareWorker: useRef(null), reviewIntentTarget: useRef(null), bulkRunning: useRef(false), batchInput: useRef(), refFormatInput: useRef(),
    exchangeInput: useRef(), idleSave: useRef(null), salvagedBytes: useRef(null), salvageTimer: useRef(null), selectionRunner: useRef(null),
  }
  const assetBase = (() => { try { return new URL('dsh/docs/', typeof document !== 'undefined' ? document.baseURI : undefined).href } catch { return 'dsh/docs/' } })()
  const act = async (work) => {
    const prev = refs.operation.current; refs.operation.current = true; core.setBusy(true); core.setError('')
    try { await work() } catch (f) { if (refs.alive.current) core.setError(f.message) } finally { refs.operation.current = prev; if (refs.alive.current) core.setBusy(false) }
  }
  const salvageSnapshot = async () => {
    refs.salvageTimer.current = null
    if (!refs.editor.current || !refs.dirtyRef.current || !refs.documentRef.current) return
    try { refs.salvagedBytes.current = { id: refs.documentRef.current.id, bytes: await refs.editor.current.save() } } catch {}
  }
  const changed = () => {
    refs.changeSequence.current++; refs.dirtyRef.current = true
    if (refs.alive.current) core.setDirty(true)
    if (refs.idleSave.current) refs.idleSave.current.reset()
    if (!refs.salvageTimer.current) refs.salvageTimer.current = setTimeout(() => { salvageSnapshot().catch(() => {}) }, 2000)
  }
  const refresh = async () => {
    const reqCase = core.caseRef.current
    const r = await api('documents' + (reqCase ? '?caseId=' + encodeURIComponent(reqCase) : ''))
    if (refs.alive.current && core.caseRef.current === reqCase) core.setDocuments(r.documents || r.items || [])
  }
  const refreshStaged = async () => { const r = await api('templates/stage'); if (refs.alive.current) io.setStaged(r.items || []) }
  const refreshTemplates = async () => { const r = await api('state'); if (refs.alive.current) io.setTemplates(r.templates || []) }
  const refreshOffice = async () => { const r = await api('templates/libreoffice'); if (refs.alive.current) io.setOffice(r) }
  const refreshRenditions = async () => { if (!refs.documentRef.current) return; const r = await api('documents/renditions?documentId=' + encodeURIComponent(refs.documentRef.current.id)); if (refs.alive.current) io.setRenditions(r.items || []) }
  const refreshServiceProposals = async () => { if (!refs.documentRef.current) return; const r = await api('proposals?documentId=' + encodeURIComponent(refs.documentRef.current.id)); if (refs.alive.current) rev.setServiceProposals(r.items || []) }
  const loadAssignCandidates = () => { if (!io.assignCandidates.length) apiCases('workbench/cases?limit=50').then((r) => { if (refs.alive.current) io.setAssignCandidates(r.cases || []) }).catch(() => {}) }
  return { ...core, ...io, ...rev, ...refs, assetBase, act, changed, refresh, refreshStaged, refreshTemplates, refreshOffice, refreshRenditions, refreshServiceProposals, loadAssignCandidates }
}
