import type { ReactElement, ReactNode } from 'react'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { builtInTemplates, type LegalTemplate, type TemplateCategory, withInferredTemplateFields } from './legal-templates'
import type { DocumentHistoryRecord } from '../../../../shared/document-history'
import type { UserTemplate } from '../../../../shared/user-templates'
import { getProvider } from '../../agent/registry'
import { useChatStore } from '../../store/chat-store'
import { createDocumentWritingStages, type DocumentWritingStageStatus } from './document-writing-agent'
import {
  extractMaterialText, extractTemplateText, idleWorkflow, loadedMaterials,
  runDocumentWritingGeneration, userTemplateToLegalTemplate, withTimeout,
  type DocumentWritingWorkflow, type DocumentWritingWorkflowVisibility, type UploadedMaterial
} from './document-writing-runner'

export type { DocumentWritingStageStatus, DocumentWritingWorkflow, DocumentWritingWorkflowVisibility, UploadedMaterial }

type DocumentWritingContextValue = {
  leftTab: 'templates' | 'history'; setLeftTab: (tab: 'templates' | 'history') => void; historyRefreshSignal: number
  activeCategory: TemplateCategory | 'all'; activeTemplateId: string | null; searchQuery: string; setSearchQuery: (query: string) => void
  fieldValues: Record<string, string>; generatedContent: string | null; generating: boolean; error: string | null
  uploaderOpen: boolean; setUploaderOpen: (open: boolean) => void; userTemplates: LegalTemplate[]; loadingTemplates: boolean
  deletingTemplateId: string | null; uploadedMaterials: UploadedMaterial[]; instruction: string; setInstruction: (value: string) => void
  workflow: DocumentWritingWorkflow; workflowVisibility: DocumentWritingWorkflowVisibility; setWorkflowVisibility: (v: DocumentWritingWorkflowVisibility) => void
  handleSendGuidance: (text: string) => Promise<void>; showUserTemplates: boolean; allTemplates: LegalTemplate[]; activeTemplate: LegalTemplate | null
  handleSelectTemplate: (template: LegalTemplate) => void; handleFieldChange: (fieldId: string, value: string) => void
  handleGeneratedContentChange: (content: string) => void; handleGenerate: () => Promise<void>; handleNewDocument: () => void
  handleUpload: (file: File) => Promise<void>; handleRestoreHistory: (record: DocumentHistoryRecord) => void
  handleDeleteUserTemplate: (templateId: string) => Promise<void>; handleAddMaterial: (file: File) => Promise<void>
  handleRemoveMaterial: (index: number) => void; handleCategoryChange: (category: TemplateCategory | 'all') => void
}

const DocumentWritingContext = createContext<DocumentWritingContextValue | null>(null)

function useTemplateCatalog(activeCategory: TemplateCategory | 'all', activeTemplateId: string | null, onDeletedActive: () => void) {
  const [userTemplates, setUserTemplates] = useState<LegalTemplate[]>([])
  const [loadingTemplates, setLoadingTemplates] = useState(false)
  const [deletingTemplateId, setDeletingTemplateId] = useState<string | null>(null)
  const normalizedBuiltIn = useMemo(() => builtInTemplates.map(withInferredTemplateFields), [])

  const loadUserTemplates = useCallback(async () => {
    setLoadingTemplates(true)
    try { setUserTemplates((await withTimeout(window.dsGui.listUserTemplates(), 10_000, '加载自定义模板超时')).map(userTemplateToLegalTemplate)) }
    catch { /* fallback to built-in */ } finally { setLoadingTemplates(false) }
  }, [])

  useEffect(() => { void loadUserTemplates() }, [loadUserTemplates])

  const allTemplates = useMemo(() => {
    const docsBacked = userTemplates.some((t) => t.category !== 'custom')
    if (activeCategory === 'custom') return userTemplates.filter((t) => t.category === 'custom')
    if (activeCategory === 'all') return docsBacked ? userTemplates : [...normalizedBuiltIn, ...userTemplates]
    return (docsBacked ? userTemplates : normalizedBuiltIn).filter((t) => t.category === activeCategory)
  }, [activeCategory, normalizedBuiltIn, userTemplates])

  const handleUpload = useCallback(async (file: File) => {
    const text = await extractTemplateText(file), now = new Date().toISOString(), templateId = `custom-${Date.now()}`
    const tpl: UserTemplate = {
      id: templateId, name: file.name.replace(/\.[^/.]+$/, ''), description: `用户上传模板：${file.name}`, category: 'custom', content: text,
      fields: [{ id: 'content', label: '文书内容', type: 'textarea', placeholder: '请输入或编辑文书内容', required: true }],
      sourceFile: file.name, createdAt: now, updatedAt: now
    }
    const res = await withTimeout(window.dsGui.saveUserTemplate(tpl), 10_000, '保存模板超时，请重试。')
    if (!res.ok) throw new Error(res.message)
    setUserTemplates((cur) => [...cur.filter((t) => t.id !== templateId), userTemplateToLegalTemplate(res as unknown as UserTemplate)])
  }, [])

  const handleDeleteUserTemplate = useCallback(async (templateId: string) => {
    setDeletingTemplateId(templateId)
    try { await window.dsGui.deleteUserTemplate(templateId); await loadUserTemplates(); if (activeTemplateId === templateId) onDeletedActive() }
    finally { setDeletingTemplateId(null) }
  }, [activeTemplateId, loadUserTemplates, onDeletedActive])

  return { userTemplates, loadingTemplates, deletingTemplateId, allTemplates, handleUpload, handleDeleteUserTemplate }
}

function useGenerationController(params: {
  activeTemplate: LegalTemplate | null; composerModel: string; fieldValues: Record<string, string>
  uploadedMaterials: UploadedMaterial[]; instruction: string
  setGeneratedContent: (c: string) => void; setError: (e: string | null) => void; saveHistory: (c: string) => Promise<void>
}) {
  const { activeTemplate, composerModel, fieldValues, uploadedMaterials, instruction, setGeneratedContent, setError, saveHistory } = params
  const [generating, setGenerating] = useState(false)
  const [workflow, setWorkflow] = useState<DocumentWritingWorkflow>(idleWorkflow)
  const [workflowVisibility, setWorkflowVisibility] = useState<DocumentWritingWorkflowVisibility>('hidden')
  const abortRef = useRef<AbortController | null>(null)
  const runSeqRef = useRef(0)
  const activeRunRef = useRef<{ threadId: string; turnId: string } | null>(null)

  useEffect(() => () => {
    abortRef.current?.abort()
    const run = activeRunRef.current
    if (run) void getProvider().interruptTurn(run.threadId, run.turnId, { reason: 'disposed' }).catch(() => undefined)
  }, [])

  const handleGenerate = useCallback(async () => {
    if (!activeTemplate) return
    const materials = loadedMaterials(uploadedMaterials)
    if (!materials.length && !instruction.trim() && !Object.values(fieldValues).some((v) => v.trim())) {
      setError('请上传案件材料、粘贴案情文字，或填写必要的文书信息后再生成。'); return
    }
    abortRef.current?.abort()
    if (activeRunRef.current) { void getProvider().interruptTurn(activeRunRef.current.threadId, activeRunRef.current.turnId, { reason: 'disposed' }).catch(() => undefined); activeRunRef.current = null }
    const ac = new AbortController(); abortRef.current = ac; const runId = ++runSeqRef.current
    setGenerating(true); setError(null); setWorkflowVisibility('expanded')
    setWorkflow({ status: 'running', stages: createDocumentWritingStages(materials.length), toolCount: 0, reasoning: '' })
    try {
      await runDocumentWritingGeneration({
        template: activeTemplate, fieldValues, materials, instruction, composerModel, runId, abortController: ac,
        isCurrentRun: () => runSeqRef.current === runId, setActiveRun: (r) => { activeRunRef.current = r },
        setWorkflow, setGeneratedContent, setError, saveHistory
      })
    } catch (err) {
      if (!ac.signal.aborted) { const msg = err instanceof Error ? err.message : '生成失败，请重试。'; setError(msg); setWorkflow((c) => ({ ...c, status: 'error', error: msg })) }
    } finally {
      if (runSeqRef.current === runId) { setGenerating(false); abortRef.current = null; activeRunRef.current = null }
    }
  }, [activeTemplate, composerModel, fieldValues, instruction, saveHistory, setError, setGeneratedContent, uploadedMaterials])

  const handleSendGuidance = useCallback(async (text: string) => {
    const trimmed = text.trim(); if (!trimmed) return
    const run = activeRunRef.current
    if (!run || workflow.status !== 'running') { setError('文书生成已结束，无法再发送引导。'); return }
    try { await getProvider().steerUserMessage?.(run.threadId, run.turnId, trimmed) }
    catch (err) { setError(err instanceof Error ? err.message : '发送引导失败，请重试。') }
  }, [setError, workflow.status])

  return { generating, workflow, workflowVisibility, setWorkflowVisibility, handleGenerate, handleSendGuidance }
}

function useMaterialUploads(setUploadedMaterials: React.Dispatch<React.SetStateAction<UploadedMaterial[]>>, setError: (e: string | null) => void) {
  const handleAddMaterial = useCallback(async (file: File) => {
    const id = `${file.name}-${Date.now()}`
    setUploadedMaterials((prev) => [...prev, { id, file, name: file.name, content: '', loaded: false }])
    try {
      const content = await extractMaterialText(file)
      setUploadedMaterials((prev) => prev.map((m) => m.id === id ? { ...m, content, loaded: true } : m))
    } catch (err) {
      const msg = err instanceof Error ? err.message : '材料读取失败'
      setUploadedMaterials((prev) => prev.map((m) => m.id === id ? { ...m, error: msg, loaded: false } : m))
      setError(msg)
    }
  }, [setError, setUploadedMaterials])
  const handleRemoveMaterial = useCallback((index: number) => { setUploadedMaterials((prev) => prev.filter((_, i) => i !== index)) }, [setUploadedMaterials])
  return { handleAddMaterial, handleRemoveMaterial }
}

export function DocumentWritingProvider({ children }: { children: ReactNode }): ReactElement {
  const composerModel = useChatStore((s) => s.composerModel)
  const [leftTab, setLeftTab] = useState<'templates' | 'history'>('templates')
  const [historyRefreshSignal, setHistoryRefreshSignal] = useState(0)
  const [activeCategory, setActiveCategory] = useState<TemplateCategory | 'all'>('all')
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({})
  const [generatedContent, setGeneratedContent] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [uploaderOpen, setUploaderOpen] = useState(false)
  const [uploadedMaterials, setUploadedMaterials] = useState<UploadedMaterial[]>([])
  const [instruction, setInstruction] = useState('')

  const resetEditor = useCallback(() => { setFieldValues({}); setGeneratedContent(null); setError(null); setUploadedMaterials([]); setInstruction('') }, [])
  const handleNewDocument = useCallback(() => { setActiveTemplateId(null); resetEditor() }, [resetEditor])
  const catalog = useTemplateCatalog(activeCategory, activeTemplateId, handleNewDocument)
  const activeTemplate = useMemo(() => catalog.allTemplates.find((t) => t.id === activeTemplateId) ?? null, [activeTemplateId, catalog.allTemplates])

  const saveCurrentToHistory = useCallback(async (contentOverride?: string) => {
    const content = contentOverride ?? generatedContent
    if (!activeTemplate || !content) return
    try {
      await window.dsGui.saveDocumentHistoryRecord({
        id: `hist-${Date.now()}`, templateName: activeTemplate.name, templateCategory: activeTemplate.category,
        templateSource: activeTemplate.category === 'custom' ? 'custom' : 'builtin', fieldValues,
        materialFileNames: uploadedMaterials.filter((m) => m.loaded).map((m) => m.name), instructions: instruction,
        generatedContent: content, createdAt: new Date().toISOString()
      })
      setHistoryRefreshSignal((c) => c + 1)
    } catch { /* ignore history persistence errors */ }
  }, [activeTemplate, fieldValues, generatedContent, instruction, uploadedMaterials])

  const gen = useGenerationController({ activeTemplate, composerModel, fieldValues, uploadedMaterials, instruction, setGeneratedContent, setError, saveHistory: saveCurrentToHistory })
  const materials = useMaterialUploads(setUploadedMaterials, setError)
  const handleSelectTemplate = useCallback((tpl: LegalTemplate) => { setActiveTemplateId(tpl.id); resetEditor() }, [resetEditor])
  const handleFieldChange = useCallback((id: string, val: string) => {
    if (id === '__reset__') { setGeneratedContent(null); setError(null); return }
    setFieldValues((prev) => ({ ...prev, [id]: val }))
  }, [])
  const handleGeneratedContentChange = useCallback((c: string) => { setGeneratedContent(c); void saveCurrentToHistory(c) }, [saveCurrentToHistory])
  const handleRestoreHistory = useCallback((rec: DocumentHistoryRecord) => {
    const matched = catalog.allTemplates.find((t) => t.name === rec.templateName && (t.category === rec.templateCategory || rec.templateCategory === 'custom'))
    if (matched) setActiveTemplateId(matched.id)
    setFieldValues(rec.fieldValues); setGeneratedContent(rec.generatedContent); setUploadedMaterials([]); setInstruction(rec.instructions); setLeftTab('templates')
  }, [catalog.allTemplates])
  const handleCategoryChange = useCallback((c: TemplateCategory | 'all') => { setActiveCategory(c); setActiveTemplateId(null); resetEditor() }, [resetEditor])

  const value = useMemo<DocumentWritingContextValue>(() => ({
    ...catalog, ...gen, ...materials, leftTab, setLeftTab, historyRefreshSignal, activeCategory, activeTemplateId, searchQuery, setSearchQuery,
    fieldValues, generatedContent, error, uploaderOpen, setUploaderOpen, uploadedMaterials, instruction, setInstruction,
    showUserTemplates: activeCategory === 'custom', activeTemplate, handleSelectTemplate, handleFieldChange,
    handleGeneratedContentChange, handleNewDocument, handleRestoreHistory, handleCategoryChange
  }), [activeCategory, activeTemplate, activeTemplateId, catalog, error, fieldValues, gen, generatedContent, handleCategoryChange, handleFieldChange, handleGeneratedContentChange, handleNewDocument, handleRestoreHistory, handleSelectTemplate, historyRefreshSignal, instruction, leftTab, materials, searchQuery, uploadedMaterials, uploaderOpen])

  return <DocumentWritingContext.Provider value={value}>{children}</DocumentWritingContext.Provider>
}

export function useDocumentWriting(): DocumentWritingContextValue {
  const value = useContext(DocumentWritingContext)
  if (!value) throw new Error('useDocumentWriting must be used within DocumentWritingProvider')
  return value
}
