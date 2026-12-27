import React from 'react'
import { h } from './client-core.js'

const { useState } = React

export function renderLabelManager({ labels = [], labelsets = [], candidates = [], query = '', onQuery, onSelect, onCreate, onSetDefault, onDisable } = {}) {
  return h('section', { className: 'jd-w21-labels', 'data-label-manager': '1' },
    h('h3', null, '标签词表管理（四类型）'),
    h('div', { className: 'jd-cr-row' }, labelsets.map((ls) => h('button', { key: ls.id, type: 'button', onClick: () => onSetDefault?.(ls.id) }, ls.name + (ls.isDefault ? '（默认）' : '')))),
    h('div', { className: 'jd-cr-row' }, h('input', { type: 'text', value: query, placeholder: '输入关键词搜索候选标签', onChange: (e) => onQuery?.(e.target.value) }), h('button', { type: 'button', onClick: () => onCreate?.(query) }, '新建标签')),
    h('ul', null, candidates.map((c) => h('li', { key: c.id }, h('button', { type: 'button', onClick: () => onSelect?.(c) }, c.text)))),
    h('ul', null, labels.map((l) => h('li', { key: l.id }, `${l.type}: ${l.text}${l.disabled ? '（已停用）' : ''}`, !l.readonly && h('button', { type: 'button', onClick: () => onDisable?.(l.id) }, '停用')))))
}

export function renderFolderTree({ folders = [], error = '', onCreate, onMove, onDelete } = {}) {
  return h('section', { className: 'jd-w21-folders', 'data-folder-tree': '1' },
    h('h3', null, '文件夹树'), error && h('p', { role: 'alert' }, error),
    h('button', { type: 'button', onClick: () => onCreate?.() }, '新建文件夹'),
    h('ul', null, folders.map((f) => h('li', { key: f.id }, `${f.name}（${f.docCount || 0}）`,
      h('button', { type: 'button', onClick: () => onMove?.(f.id) }, '移动'),
      h('button', { type: 'button', onClick: () => onDelete?.(f.id, 'only_folder') }, '仅删夹'),
      h('button', { type: 'button', onClick: () => onDelete?.(f.id, 'subtree_trash') }, '整树入回收站')))))
}

export function renderNamingPreview({ items = [], onApply } = {}) {
  return h('section', { className: 'jd-w21-naming', 'data-naming-preview': '1' },
    h('h3', null, '命名模板预览'),
    h('table', null,
      h('thead', null, h('tr', null, h('th', null, '原名'), h('th', null, '新名'), h('th', null, '缺失字段'), h('th', null, '冲突'))),
      h('tbody', null, items.map((it, i) => h('tr', { key: it.id || i }, h('td', null, it.oldName), h('td', null, it.newName), h('td', null, (it.missing || []).join(', ') || '—'), h('td', null, it.conflict ? '重名冲突' : '正常'))))),
    h('button', { type: 'button', onClick: () => onApply?.(items) }, '确认套用命名'))
}

export function renderTagRuleEditor({ rules = [], previewItems = [], onToggle, onRunPreview, onApply } = {}) {
  return h('section', { className: 'jd-w21-tag-rules', 'data-tag-rule-editor': '1' },
    h('h3', null, '自动打标规则'),
    h('ul', null, rules.map((r) => h('li', { key: r.id }, `${r.name}（${r.enabled ? '启用' : '关闭'}）`, h('button', { type: 'button', onClick: () => onToggle?.(r.id) }, r.enabled ? '关闭' : '启用')))),
    h('button', { type: 'button', onClick: () => onRunPreview?.() }, '规则预览'), h('button', { type: 'button', onClick: () => onApply?.() }, '批量重跑'),
    h('ul', null, previewItems.map((p, i) => h('li', { key: p.docId || i }, JSON.stringify(p.decisions?.map((d) => ({ id: d.ruleId, status: d.status })))))))
}

export function renderMaintenancePanel({ candidates = [], onGenerate, onCancel, onApply } = {}) {
  return h('section', { className: 'jd-w21-maintenance', 'data-maintenance-panel': '1' },
    h('h3', null, '语料维护（目录/摘要/描述）'),
    h('button', { type: 'button', onClick: () => onGenerate?.('summary') }, '生成摘要候选'), h('button', { type: 'button', onClick: () => onCancel?.() }, '取消'),
    h('ul', null, candidates.map((c) => h('li', { key: c.id }, `${c.kind}（r${c.sourceRevision}）：${String(c.content || '').slice(0, 60)}`, c.status === 'candidate' && h('button', { type: 'button', onClick: () => onApply?.(c.id) }, 'Apply')))))
}

export function renderInterviewPanel({ interview, onAnswer, onSkip, onCancel, onComplete } = {}) {
  const fields = interview?.fields || [], collected = interview?.collectedValues || {}, missing = interview?.missingRequired || []
  const canGenerate = interview?.status === 'active' && missing.length === 0
  return h('section', { className: 'jd-w52-interview', 'data-interview-panel': interview?.chatId || '' },
    h('h3', null, `模板访谈问卷（${interview?.templateName || '未启动'}）`),
    interview?.status && h('p', { 'data-interview-status': interview.status }, `状态：${interview.status}`),
    h('ul', null, fields.map((f) => h('li', { key: f.id }, `${f.label}${f.required ? ' *' : '（可选）'}：${collected[f.id] ?? '—'}`))),
    missing.length > 0 && h('p', { 'data-interview-missing': missing.map((m) => m.id).join(','), role: 'alert' }, `缺少必填项：${missing.map((m) => m.label).join('、')}`),
    interview?.nextQuestion && h('p', null, interview.nextQuestion),
    h('div', { style: { display: 'flex', gap: 8 } },
      h('button', { type: 'button', onClick: () => onAnswer?.() }, '提交答复'),
      h('button', { type: 'button', disabled: interview?.nextField?.required === true, onClick: () => onSkip?.() }, '跳过可选'),
      h('button', { type: 'button', onClick: () => onCancel?.() }, '取消（保留已收字段）'),
      h('button', { type: 'button', disabled: !canGenerate, onClick: () => onComplete?.() }, '生成文书')))
}

export function renderDraftsPanel({ draft, dirtyAnswers, conflict, onSave, onReload, onPublish } = {}) {
  return h('section', { className: 'jd-w52-drafts', 'data-drafts-panel': draft?.id || '' },
    h('h3', null, `草稿会话（r${draft?.revision ?? 0}）`),
    conflict && h('p', { 'data-draft-conflict': '1', role: 'alert' }, '草稿已在另一窗口修改（409），本地未保存输入已保留，请刷新对照后再提交。'),
    dirtyAnswers && h('pre', { 'data-draft-dirty': '1' }, JSON.stringify(dirtyAnswers, null, 2)),
    draft?.status === 'published' && h('p', { 'data-draft-published': draft.publishedTemplateId || '' }, `已发布共享模板：${draft.publishedTemplateId} — ${draft.description || ''}`),
    h('div', { style: { display: 'flex', gap: 8 } },
      h('button', { type: 'button', onClick: () => onSave?.(dirtyAnswers) }, '保存草稿'),
      h('button', { type: 'button', onClick: () => onReload?.() }, '刷新对照'),
      h('button', { type: 'button', disabled: draft?.status === 'published', onClick: () => onPublish?.() }, '发布为共享模板')))
}

export function renderTemplateTree({ tree = { folders: [], templates: [] }, selectedPath = '', onSelect, onMove, onClone, onDelete, onRestore } = {}) {
  const renderNode = (node, depth = 0) => h('div', { key: 'f:' + node.path, 'data-template-folder': node.path, style: { paddingLeft: depth * 12 } },
    node.path && h('button', { type: 'button', 'aria-pressed': selectedPath === node.path, onClick: () => onSelect?.(node.path) }, node.name),
    (node.templates || []).map((tpl) => h('div', { key: tpl.id, 'data-template-id': tpl.id }, h('span', null, tpl.name + (tpl.source_missing ? '（缺原件）' : '')),
      onClone && h('button', { type: 'button', onClick: () => onClone(tpl) }, '克隆'), onMove && h('button', { type: 'button', onClick: () => onMove(tpl) }, '移动'),
      onDelete && h('button', { type: 'button', onClick: () => onDelete(tpl) }, '删除'), onRestore && tpl.deleted_at && h('button', { type: 'button', onClick: () => onRestore(tpl) }, '恢复'))),
    (node.folders || []).map((child) => renderNode(child, depth + 1)))
  return h('section', { className: 'jd-w03-template-tree', 'data-p02-w03-template-tree': '1' }, h('h3', null, '模板目录树'), renderNode(tree, 0))
}

export function renderPlaceholderCatalog({ items = [], query = '', activeGroup = '', onQuery, onSelectGroup, onInsert } = {}) {
  const q = String(query || '').trim().toLowerCase()
  const filtered = items.filter((it) => (!activeGroup || it.category === activeGroup) && (!q || String(it.label || it.key).toLowerCase().includes(q) || String(it.key).toLowerCase().includes(q)))
  const groups = [...new Set(items.map((it) => it.category).filter(Boolean))]
  return h('section', { className: 'jd-w03-placeholder-catalog', 'data-p02-w03-placeholder-catalog': '1' },
    h('h3', null, '占位符目录'),
    h('input', { 'aria-label': '搜索占位符', value: query, onChange: (e) => onQuery?.(e.target.value), placeholder: '按中文标签或 key 搜索' }),
    h('div', null, groups.map((g) => h('button', { key: g, type: 'button', 'aria-pressed': activeGroup === g, onClick: () => onSelectGroup?.(activeGroup === g ? '' : g) }, g))),
    h('ul', null, filtered.map((it) => h('li', { key: it.key, 'data-placeholder-key': it.key }, h('button', { type: 'button', onClick: () => onInsert?.(`{{${it.key}}}`), onDoubleClick: () => onInsert?.(`{{${it.key}}}`) }, (it.label || it.key) + ' · ' + it.key)))))
}

export function renderSubtypePicker({ items = [], value = '', onChange } = {}) {
  return h('section', { className: 'jd-w03-subtype-picker', 'data-p02-w03-subtype-picker': '1' },
    h('h3', null, '33 类典型合同目录'),
    h('select', { 'aria-label': '合同子类', value, onChange: (e) => onChange?.(e.target.value) }, h('option', { value: '' }, '请选择合同类型'),
      items.map((it) => h('option', { key: it.docType, value: it.docType, disabled: !it.available }, it.label + (it.available ? `（${it.templateCount} 份可用）` : '（缺本机模板）')))))
}

export function renderTransferAction({ documentId = '', currentCaseId = '', cases = [], onTransfer, result = null, error = '', busy = false } = {}) {
  const [targetCaseId, setTargetCaseId] = useState(''), [mode, setMode] = useState(currentCaseId ? 'copy' : 'move')
  return h('div', { className: 'jd-w22-transfer', 'data-p12-w22-transfer': '1', style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
    h('select', { 'aria-label': '目标事项', value: targetCaseId, onChange: (e) => setTargetCaseId(e.target.value) }, h('option', { value: '' }, '选择目标事项'), cases.map((c) => h('option', { key: c.id, value: c.id }, c.title || c.id))),
    h('select', { 'aria-label': '转移方式', value: mode, onChange: (e) => setMode(e.target.value) }, h('option', { value: 'move' }, '移入事项（move）'), h('option', { value: 'copy' }, '复制到他案（copy）')),
    h('button', { type: 'button', disabled: busy || !documentId || !targetCaseId, onClick: () => onTransfer?.({ documentId, targetCaseId, mode }) }, mode === 'copy' ? '复制到目标事项' : '移入事项'),
    result && h('span', { role: 'status' }, result.mode === 'copy' ? `已复制新文书 ${result.documentId} r${result.revision}（源 ${result.source_document}@r${result.source_revision}）` : `已移入 ${result.targetCaseId}`),
    error && h('span', { role: 'alert' }, error))
}

export function renderTemplateAssetPanel({ preview = null, imported = null, onPreview, onImport, onExport, busy = false } = {}) {
  return h('section', { className: 'jd-w22-template-assets', 'data-p12-w22-template-assets': '1' },
    h('h3', null, '模板资产包（ZIP 导入导出）'),
    h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } }, h('button', { type: 'button', disabled: busy, onClick: () => onPreview?.() }, '预览资产包'), h('button', { type: 'button', disabled: busy || !preview?.valid, onClick: () => onImport?.() }, '确认导入'), h('button', { type: 'button', disabled: busy, onClick: () => onExport?.() }, '导出资产包')),
    preview && h('div', { 'data-template-asset-preview': '1' }, h('p', null, `新增 ${(preview.new || []).length} · 缺失 ${(preview.missing || []).join('、') || '无'} · 冲突 ${(preview.conflicts || []).length} · 未支持组件 ${(preview.unresolved || []).length}`)),
    imported && h('p', { role: 'status' }, `已导入模板 ${imported.template?.id || ''}`))
}

export function renderBuiltinWorkflowPicker({ items = [], practices = [], selectedType = '', selectedPractice = '', onType, onPractice, onSelect } = {}) {
  return h('section', { className: 'jd-w22-builtin-workflows', 'data-p12-w22-builtin-workflows': '1' },
    h('h3', null, '内置工作流单源清单（14 项）'),
    h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 } },
      h('select', { 'aria-label': '工作流类型', value: selectedType, onChange: (e) => onType?.(e.target.value) }, h('option', { value: '' }, '全部（assistant + tabular）'), h('option', { value: 'assistant' }, '助手全文（3）'), h('option', { value: 'tabular' }, '表格审查（11）')),
      h('select', { 'aria-label': '执业领域', value: selectedPractice, onChange: (e) => onPractice?.(e.target.value) }, h('option', { value: '' }, '全部 19 分类'), practices.map((p) => h('option', { key: p, value: p }, p)))),
    items.length === 0 ? h('p', null, '当前分类暂无内置工作流。') : h('ul', null, items.map((wf) => h('li', { key: wf.id }, h('button', { type: 'button', onClick: () => onSelect?.(wf) }, `${wf.titleZh || wf.title}（${wf.type} · ${wf.practice}）`)))))
}

export function renderWorkProductHeader(header) {
  if (!header) return null
  const lines = Array.isArray(header.lines) ? header.lines : [`来源：${header.sourceNote || '未登记'}`, `保密标记：${header.confidentiality || 'PRIVILEGED & CONFIDENTIAL'}`, `法律地位：${header.legalStatus || '该标记不自动成立特权，依所属法域另行判断'}`]
  return h('aside', { className: 'jd-w22-work-product-header', 'data-p12-w22-header': '1', role: 'note' }, lines.map((l, i) => h('div', { key: i }, l)))
}

export function ComparisonPanel({ leftDoc = null, rightDoc = null, result = null, pendingWarning = '', onCompare, onSwap, onDownloadRedline, onExportXlsx, busy = false } = {}) {
  const changes = Array.isArray(result?.changes) ? result.changes : []
  return h('section', { className: 'jd-p04-w09-comparison', 'data-p04-w09-comparison': '1', 'data-direction': result?.direction || 'original_to_revised' },
    h('h3', null, '文档比对（红线修订 · 原件字节不变）'), pendingWarning && h('p', { role: 'alert', 'data-pending-revisions': '1' }, pendingWarning),
    h('div', null, h('span', null, `左侧：${leftDoc ? `${leftDoc.title}@V${leftDoc.revision}` : '未选'} `), h('span', null, `右侧：${rightDoc ? `${rightDoc.title}@V${rightDoc.revision}` : '未选'}`)),
    h('div', null, h('button', { type: 'button', disabled: busy, onClick: () => onCompare?.() }, '开始比对'), h('button', { type: 'button', disabled: busy, onClick: () => onSwap?.() }, '交换方向（清空旧预览）'), result?.blacklineBase64 && h('button', { type: 'button', onClick: () => onDownloadRedline?.(result) }, '下载红线 DOCX'), changes.length > 0 && h('button', { type: 'button', onClick: () => onExportXlsx?.(result) }, '保存为对照表(XLSX)')),
    h('ul', { 'data-diff-list': '1' }, changes.map((c, i) => h('li', { key: c.diff_id || i, 'data-diff-id': c.diff_id || 'unlocated' }, `${c.diff_id || 'unlocated'} · ${c.kind || 'modified'} · L${c.before_line ?? '-'}→L${c.after_line ?? '-'}`))))
}

export function VersionComparePanel({ documentId = '', versions = [], selectedLeft = null, selectedRight = null, result = null, onSelectLeft, onSelectRight, onCompare, onSwap, onDownloadRedline, busy = false } = {}) {
  return h('section', { className: 'jd-p04-w09-version-compare', 'data-p04-w09-version-compare': '1' },
    h('h3', null, `历史版本两版对照（${documentId || '当前文书'}）`),
    h('div', null,
      h('select', { 'aria-label': '左侧版本', value: selectedLeft ?? '', onChange: (e) => onSelectLeft?.(Number(e.target.value)) }, versions.map((v) => h('option', { key: v.revision, value: v.revision }, `V${v.revision} ${v.display_name || ''}`))),
      h('select', { 'aria-label': '右侧版本', value: selectedRight ?? '', onChange: (e) => onSelectRight?.(Number(e.target.value)) }, versions.map((v) => h('option', { key: v.revision, value: v.revision }, `V${v.revision} ${v.display_name || ''}`)))),
    ComparisonPanel({ leftDoc: selectedLeft ? { title: documentId, revision: selectedLeft } : null, rightDoc: selectedRight ? { title: documentId, revision: selectedRight } : null, result, onCompare, onSwap, onDownloadRedline, busy }))
}

export function MultiDocTablePanel({ table = null, onGenerate, onExportXlsx, onJumpSource, busy = false } = {}) {
  const cols = Array.isArray(table?.columns) ? table.columns : [], rows = Array.isArray(table?.rows) ? table.rows : [], takeaways = Array.isArray(table?.keyTakeaways) ? table.keyTakeaways.slice(0, 5) : []
  return h('section', { className: 'jd-p04-w09-multi-table', 'data-p04-w09-multi-table': '1', 'data-column-count': String(cols.length) },
    h('h3', null, '多文档结构化对照表（2–8 份）'),
    h('div', null, h('button', { type: 'button', disabled: busy, onClick: () => onGenerate?.() }, '生成对照表'), rows.length > 0 && h('button', { type: 'button', onClick: () => onExportXlsx?.(table) }, '导出 XLSX')),
    cols.length > 0 && h('table', null, h('thead', null, h('tr', null, cols.map((c, i) => h('th', { key: i }, c)))),
      h('tbody', null, rows.map((r, ri) => h('tr', { key: ri }, h('td', null, r.topic), (r.cells || []).map((cell, ci) => h('td', { key: ci, onClick: () => cell.present && onJumpSource?.(cell) }, cell.text || 'Not stated')), h('td', null, r.difference), h('td', null, r.risk))))),
    takeaways.length > 0 && h('ul', { 'data-takeaways': '1' }, takeaways.map((t, i) => h('li', { key: i }, t))))
}

export function CaseTemplateRenderPanel({ caseId = '', caseContext = {}, templates = [], onRender, onExport, busy = false, result = null, error = '' } = {}) {
  const [templateId, setTemplateId] = useState(templates[0]?.id || ''), [values, setValues] = useState(() => ({ case_no: caseContext.case_no || '', case_name: caseContext.case_name || '', party_name: caseContext.party_name || '' }))
  const placeholders = Array.isArray(templates.find((t) => t.id === templateId)?.placeholders) ? templates.find((t) => t.id === templateId).placeholders : []
  return h('section', { className: 'jd-w155-case-render', 'data-p13-w155-case-render': '1' },
    h('h3', null, '案件模板生成'),
    h('select', { 'aria-label': '选择文书模板', value: templateId, onChange: (e) => setTemplateId(e.target.value) }, h('option', { value: '' }, '请选择模板'), templates.map((t) => h('option', { key: t.id, value: t.id }, t.name || t.id))),
    placeholders.length > 0 && h('div', { className: 'jd-w155-vars' }, placeholders.map((k) => h('label', { key: k, style: { display: 'block', marginTop: 4 } }, h('span', null, `${k}：`), h('input', { 'aria-label': k, value: values[k] ?? '', onChange: (e) => setValues((p) => ({ ...p, [k]: e.target.value })) })))),
    h('button', { type: 'button', disabled: busy || !templateId, onClick: () => onRender?.({ caseId, templateId, fieldValues: { ...values, caseContext } }) }, '确认变量并生成'),
    result?.ok && h('div', { role: 'status' }, h('span', null, `已生成 renderId=${result.renderId} `), h('button', { type: 'button', onClick: () => onExport?.(result.renderId, 'docx') }, '导出 DOCX')),
    result && !result.ok && h('p', { role: 'alert' }, `缺必填变量：${(result.missing || []).join('、') || result.error}`),
    error && h('p', { role: 'alert' }, error))
}

export function PptxGeneratorPanel({ items = [], onGenerate, busy = false, result = null, error = '' } = {}) {
  const [title, setTitle] = useState(''), [outline, setOutline] = useState(''), empty = outline.trim() === ''
  return h('section', { className: 'jd-w155-pptx', 'data-p13-w155-pptx': '1' },
    h('h3', null, '演示文稿（PPTX）生成'),
    h('input', { 'aria-label': '演示标题', placeholder: '输入演示文稿标题', value: title, onChange: (e) => setTitle(e.target.value) }),
    h('textarea', { 'aria-label': '演示提纲', placeholder: '每页标题与要点（不能为空）', value: outline, onChange: (e) => setOutline(e.target.value) }),
    h('button', { type: 'button', disabled: busy || empty, onClick: () => onGenerate?.({ title, outline }) }, '生成 PPTX'),
    empty && h('p', { className: 'jd-muted' }, '提纲为空，已禁用生成。'),
    result?.overflow && h('p', { role: 'status' }, `超长要点已自动拆页（${(result.warnings || []).length} 处提示），未截断。`),
    error && h('p', { role: 'alert' }, error),
    items.length > 0 && h('ul', null, items.map((it) => h('li', { key: it.id }, h('a', { href: it.downloadPath, download: it.filename }, `${it.title}（r${it.revision}）`)))))
}

const COLUMN_PREFS_PREFIX = 'juscite.docs.columns'
const columnPrefsKey = (view = 'default', orgId = 'local') => { const clean = (s) => String(s || 'default').replace(/[^A-Za-z0-9._-]/g, '_'); return `${COLUMN_PREFS_PREFIX}.${clean(orgId)}.${clean(view)}` }
export function loadColumnPrefs({ view = 'default', orgId = 'local', allColumns = [], storage = null } = {}) {
  const store = storage || (typeof window !== 'undefined' ? window.localStorage : null), fallback = Array.isArray(allColumns) ? [...allColumns] : []
  if (!store || typeof store.getItem !== 'function') return fallback
  try { const raw = store.getItem(columnPrefsKey(view, orgId)); if (!raw) return fallback; const p = JSON.parse(raw); if (!Array.isArray(p)) return fallback; const allowed = new Set(fallback); return p.filter((c) => allowed.has(c)) } catch { return fallback }
}
export function saveColumnPrefs({ view = 'default', orgId = 'local', visibleColumns = [], storage = null } = {}) {
  const store = storage || (typeof window !== 'undefined' ? window.localStorage : null), clean = Array.isArray(visibleColumns) ? [...new Set(visibleColumns.map(String))] : []
  if (store && typeof store.setItem === 'function') store.setItem(columnPrefsKey(view, orgId), JSON.stringify(clean))
  return clean
}
export function renderColumnSelector({ isOpen = true, view = 'default', orgId = 'local', allColumns = [], columnLabels = {}, visibleColumns, storage = null, onApply, onClose } = {}) {
  if (!isOpen) return null
  const current = Array.isArray(visibleColumns) ? visibleColumns.filter((c) => allColumns.includes(c)) : loadColumnPrefs({ view, orgId, allColumns, storage })
  const toggle = (col) => { const next = current.includes(col) ? current.filter((c) => c !== col) : [...current, col]; saveColumnPrefs({ view, orgId, visibleColumns: next, storage }); onApply?.(next) }
  const restoreAll = () => { const next = [...allColumns]; saveColumnPrefs({ view, orgId, visibleColumns: next, storage }); onApply?.(next) }
  return h('div', { className: 'jd-p06-w53-col-selector', 'data-p06-w53-column-selector': view, 'data-org-id': orgId, role: 'dialog', 'aria-label': '选择显示列' },
    h('div', { className: 'jd-col-list' }, allColumns.map((col) => h('label', { key: col, style: { display: 'flex', gap: 6, alignItems: 'center' } }, h('input', { type: 'checkbox', checked: current.includes(col), onChange: () => toggle(col), 'aria-label': columnLabels[col] || col }), h('span', null, columnLabels[col] || col)))),
    h('div', { style: { display: 'flex', gap: 8, marginTop: 8 } }, allColumns.length > 0 && current.length === 0 && h('button', { type: 'button', 'data-p06-w53-restore-columns': '1', onClick: restoreAll }, '恢复全部列'), h('button', { type: 'button', onClick: () => { saveColumnPrefs({ view, orgId, visibleColumns: current, storage }); onApply?.(current); onClose?.() } }, '应用')))
}

export function renderEditCardsGroup({ groupId = 'group-1', cards = [], summary = '', collapsed = false, batchResult = null, onToggle, onBulkAccept, onBulkReject, renderCard } = {}) {
  const list = Array.isArray(cards) ? cards : []
  if (list.length === 0) return null
  if (list.length === 1) return typeof renderCard === 'function' ? renderCard(list[0], 0) : h('div', { 'data-edit-card': list[0]?.id || 'single' }, list[0]?.excerpt || String(list[0]?.id || ''))
  const batchText = batchResult && typeof batchResult.total === 'number' ? `已处理 ${batchResult.done ?? 0}/${batchResult.total}${batchResult.conflicts ? `（${batchResult.conflicts} 冲突保留）` : ''}` : null
  return h('section', { className: 'jd-p06-w53-edit-group', 'data-p06-w53-edit-group': groupId, 'data-collapsed': String(Boolean(collapsed)), 'data-card-count': String(list.length) },
    h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } }, h('strong', null, summary || `${list.length} 项修订建议`), batchText && h('span', { 'data-batch-summary': '1' }, batchText),
      h('button', { type: 'button', 'aria-expanded': String(!collapsed), onClick: () => onToggle?.(groupId, !collapsed) }, collapsed ? '展开' : '折叠'),
      onBulkAccept && h('button', { type: 'button', onClick: () => onBulkAccept(groupId, list) }, '全部接受'),
      onBulkReject && h('button', { type: 'button', onClick: () => onBulkReject(groupId, list) }, '全部拒绝')),
    !collapsed && h('div', { className: 'jd-p06-w53-edit-group-body' }, list.map((c, idx) => (typeof renderCard === 'function' ? renderCard(c, idx) : h('div', { key: c?.id || idx, 'data-edit-card': c?.id || String(idx) }, c?.excerpt || String(c?.id || ''))))))
}

export function ApiCreateInfoCard({ targetId = '', submissionId = '' } = {}) {
  return h('section', { className: 'jd-p14-w13-apicreate', 'data-p14-w13-apicreate': '1' }, h('h3', null, 'API 建档（幂等 · 不发信不签署）'), h('p', null, `授权目标：${targetId || '未选'} · submissionId：${submissionId || '—'}`))
}
export function SharePresignPanel({ configured = false, url = '', expiresAt = '', onConfirmShare } = {}) {
  return h('section', { className: 'jd-p14-w13-share', 'data-p14-w13-share': '1' }, h('h3', null, '外发副本短时分享（160 秒 · no-store）'),
    !configured && h('p', { role: 'alert' }, '未配置对象分享服务，仅阻断外链分享，本机导出不受影响'),
    configured && h('button', { type: 'button', onClick: () => onConfirmShare?.() }, '确认并签发短链'),
    url && h('p', { 'data-share-expires': expiresAt }, `短链已签发（到期：${expiresAt}）`))
}
export function ExtSignDeliveryPanel({ tasks = [], onDeliver, onReconcile, onCancel } = {}) {
  return h('section', { className: 'jd-p14-w13-extsign', 'data-p14-w13-extsign': '1' }, h('h3', null, '外部签署递送与回执归档（opKey 防重）'),
    h('button', { type: 'button', onClick: () => onDeliver?.() }, '确认发起递送'),
    tasks.map((t) => h('div', { key: t.id, 'data-extsign-task': t.id }, `${t.id} · ${t.status}`, t.status === 'uncertain_needs_reconcile' && h('button', { type: 'button', onClick: () => onReconcile?.(t.id) }, '对账'), h('button', { type: 'button', onClick: () => onCancel?.(t.id) }, '撤销'))))
}
export function renderTextBlockMenu({ items = [], query = '', onSelect, onInsert } = {}) {
  const q = String(query || '').trim().toLowerCase()
  const filtered = (Array.isArray(items) ? items : []).filter((it) => !q || String(it.name || '').toLowerCase().includes(q) || String(it.folder || '').toLowerCase().includes(q))
  return h('div', { className: 'jd-p02-w53-text-blocks', 'data-p02-w53-text-blocks': '1', role: 'menu' },
    filtered.length === 0 ? h('div', null, '无匹配文本块') : filtered.map((it) => h('button', { key: it.id, type: 'button', role: 'menuitem', 'data-text-block-id': it.id, onClick: () => { onSelect?.(it); onInsert?.(it) } }, `${it.folder ? it.folder + ' / ' : ''}${it.name}${it.htmlAvailable ? ' [HTML]' : ''}${it.textAvailable ? ' [文本]' : ''}`)))
}
export function PdfEncryptExportPanel({ filename = '', bytes = null, generatedHint = '', onEncrypt, onGeneratePassword } = {}) {
  return h('section', { className: 'jd-p10-w58-pdf-encrypt', 'data-p10-w58-pdf-encrypt': '1' }, h('h3', null, '加密导出 PDF（AES-256 独立副本）'),
    h('p', { role: 'note' }, '请将密码与加密文件分开保存；口令不入命令行、日志或模型回执。'),
    h('div', { style: { display: 'flex', gap: 8 } }, h('button', { type: 'button', onClick: () => onGeneratePassword?.() }, '生成 16–32 位安全密码'), h('button', { type: 'button', onClick: () => onEncrypt?.() }, '确认加密导出')),
    generatedHint && h('div', { 'data-p10-w58-pw-hint': '1' }, generatedHint),
    filename && h('div', { 'data-p10-w58-encrypt-result': '1' }, `已生成：${filename}${bytes !== null ? `（${bytes} 字节）` : ''}`))
}
export function DestinationCheckBar({ destination = '', audience = '', confidentiality = 'internal', confirmed = false, onConfirm } = {}) {
  const promptRequired = !confirmed || !destination
  return h('div', { className: 'jd-p10-w58-destination-bar', 'data-p10-w58-destination-bar': '1', 'data-prompt-required': String(promptRequired) },
    h('span', null, `去向：${destination || '未指定'} · 读者：${audience || '未指定'} · 保密：${confidentiality} · ${confirmed ? '已确认（同类不重复追问）' : '待确认（未确认不自动外发）'}`),
    promptRequired && h('button', { type: 'button', onClick: () => onConfirm?.() }, '确认导出去向'))
}
