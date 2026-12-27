import React from 'react'
import { api, control, DISTILL_REASON_LABELS, docsApi, skillsApi } from './client-api.js'

const h = React.createElement
const { useEffect, useState } = React

export function WorkflowSharesAndPacksPanel() {
  const [workflowId, setWorkflowId] = useState(''), [email, setEmail] = useState(''), [allowEdit, setAllowEdit] = useState(false)
  const [sharesData, setSharesData] = useState(null), [packs, setPacks] = useState([]), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => { skillsApi('packs').then((res) => setPacks(res.packs || [])).catch((e) => setNotice(e.message)) }, [])
  const run = async (fn) => { setBusy(true); setNotice(''); try { await fn() } catch (e) { setNotice(e.message) } finally { setBusy(false) } }
  const loadShares = () => run(async () => { if (workflowId.trim()) setSharesData(await skillsApi('shares/read?workflowId=' + encodeURIComponent(workflowId.trim()))) })
  const upsert = () => run(async () => {
    const res = await skillsApi('shares/upsert', { workflowId: workflowId.trim(), email: email.trim(), allowEdit })
    setNotice('已登记本地分享 ACL（未发送邮件；在线 allow_edit：' + (res.onlineAllowEdit?.code || 'shared_delivery_unavailable') + '）')
    await loadShares()
  })
  const copyZip = () => run(async () => {
    const res = await skillsApi('shares/copy', { workflowId: workflowId.trim(), email: email.trim() || undefined })
    setNotice(res.deliveryNote || '已生成独立副本（未强制远端只读，未发送邮件）')
  })
  return h('div', { 'data-workflow-shares-packs': '', style: { margin: '16px 0', padding: 14, border: '1px solid var(--ds-border)', borderRadius: 6, background: 'var(--ds-surface-subtle)' } },
    h('h3', { style: { fontSize: 15, margin: '0 0 8px' } }, '工作流分享 ACL 与方法 Pack 目录'),
    h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)', margin: '0 0 8px' } }, '在线 allow_edit 当前不可用（shared_delivery_unavailable：当前本地单账户无收件人认证与共同服务端读面）。副本传递请使用独立 ZIP 导出或邮件草稿。'),
    h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 } },
      h('input', { 'aria-label': '工作流 ID', placeholder: '工作流 ID', value: workflowId, onChange: (e) => setWorkflowId(e.target.value), style: control }),
      h('input', { 'aria-label': '分享邮箱', placeholder: '邮箱', value: email, onChange: (e) => setEmail(e.target.value), style: control }),
      h('label', { style: { display: 'flex', gap: 4, alignItems: 'center', fontSize: 12 } },
        h('input', { type: 'checkbox', checked: allowEdit, onChange: (e) => setAllowEdit(e.target.checked) }), 'allow_edit（仅 ACL 记录）'),
      h('button', { type: 'button', disabled: busy, style: control, onClick: loadShares }, '查看分享'),
      h('button', { type: 'button', disabled: busy || !workflowId || !email, style: control, onClick: upsert }, '保存 ACL'),
      h('button', { type: 'button', disabled: busy || !workflowId, style: control, onClick: copyZip }, '发独立副本')),
    notice && h('p', { role: 'status', style: { fontSize: 12 } }, notice),
    sharesData && h('div', { style: { fontSize: 12, marginTop: 8 } },
      h('p', { style: { margin: '4px 0' } }, '当前角色：' + sharesData.role + (sharesData.isSystem ? ' · 系统内置件只读' : '')),
      (sharesData.shares || []).map((s) => h('div', { key: s.email_normalized, style: { display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0' } },
        h('span', null, s.email_normalized + ' · ' + (s.allow_edit ? 'editor' : 'reader') + (s.is_system ? ' · system' : '') + ' · rev ' + s.revision)))),
    h('details', { style: { marginTop: 10 } },
      h('summary', { style: { fontSize: 13, cursor: 'pointer' } }, '工作流方法 Pack（共 ' + packs.length + ' 份，可选资产）'),
      packs.map((p) => h('div', { key: p.packPath, style: { borderTop: '1px solid var(--ds-border)', padding: '6px 0', fontSize: 12 } },
        h('strong', null, p.title || p.id), ' · ' + p.category + ' · ' + (p.originKind === 'local_modified' ? '个人修改' : '技术储备'),
        !p.runnable && h('span', { style: { marginLeft: 8, color: 'var(--ds-danger, #c00)' } }, '缺成员不可运行：' + (p.missingMembers || []).join(', ')),
        h('div', { style: { color: 'var(--ds-text-muted)' } }, p.sourcePath + ' · ' + p.connectorWarning)))))
}

function QuickActionRow({ action, index, total, busy, onRun, onMove, onRename, onPatch, onDelete }) {
  return h('div', { style: { borderTop: '1px solid var(--ds-border)', padding: '12px 0', display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' } },
    h('div', { style: { minWidth: 0 } },
      h('strong', { style: { fontSize: 14 } }, action.title),
      h('span', { style: { fontSize: 11, color: 'var(--ds-text-muted)', marginLeft: 8 } }, '@' + action.skillId + (action.needsMaterial ? ' · 需材料' : '')),
      action.prompt && h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)', margin: '4px 0 0', overflowWrap: 'anywhere' } }, action.prompt)),
    h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0 } },
      h('button', { type: 'button', 'aria-label': '启动' + action.title, disabled: busy, style: control, onClick: () => onRun(action) }, '启动'),
      h('button', { type: 'button', 'aria-label': '上移' + action.title, disabled: busy || index === 0, style: control, onClick: () => onMove(action, -1) }, '↑'),
      h('button', { type: 'button', 'aria-label': '下移' + action.title, disabled: busy || index === total - 1, style: control, onClick: () => onMove(action, 1) }, '↓'),
      h('button', { type: 'button', disabled: busy, style: control, onClick: () => onRename(action) }, '改名'),
      h('label', { style: { display: 'flex', gap: 4, alignItems: 'center', fontSize: 13 } },
        h('input', { type: 'checkbox', 'aria-label': '启用' + action.title, disabled: busy, checked: action.enabled !== false, onChange: (e) => onPatch(action.id, { enabled: e.target.checked }) }),
        action.enabled === false ? '已停用' : '已启用'),
      h('button', { type: 'button', disabled: busy, style: control, onClick: () => onDelete(action) }, '删除')))
}

function QuickActionDocModal({ picking, docQuery, setDocQuery, docs, searchDocs, launchWith, onClose }) {
  return h('div', { role: 'dialog', 'aria-label': '选择材料文档', style: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50 } },
    h('div', { style: { background: 'var(--ds-surface-card)', border: '1px solid var(--ds-border)', borderRadius: 8, padding: 20, maxWidth: 560, width: '90%', maxHeight: '70vh', overflow: 'auto' } },
      h('h3', { style: { fontSize: 15, margin: '0 0 8px' } }, '为「' + picking.title + '」选择材料文档'),
      h('div', { style: { display: 'flex', gap: 8, margin: '0 0 12px' } },
        h('input', { 'aria-label': '搜索文档', value: docQuery, onChange: (e) => setDocQuery(e.target.value), style: { ...control, flex: 1 } }),
        h('button', { type: 'button', onClick: searchDocs, style: control }, '搜索')),
      docs === null && h('p', { role: 'status', style: { fontSize: 13 } }, '输入关键词搜索现文书库…'),
      docs !== null && docs.length === 0 && h('p', { style: { fontSize: 13, color: 'var(--ds-text-muted)' } }, '没有匹配的文档。'),
      (docs || []).map((doc) => h('div', { key: doc.id, style: { display: 'flex', justifyContent: 'space-between', gap: 8, padding: '6px 0', borderTop: '1px solid var(--ds-border)' } },
        h('span', { style: { fontSize: 13, overflowWrap: 'anywhere' } }, doc.title + '（rev ' + doc.revision + '）'),
        h('button', { type: 'button', style: control, onClick: () => launchWith(doc) }, '选择并启动'))),
      h('div', { style: { marginTop: 12 } }, h('button', { type: 'button', style: control, onClick: onClose }, '取消'))))
}

export function QuickActionsPanel({ onAskAgent } = {}) {
  const [actions, setActions] = useState(null), [skills, setSkills] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [newSkill, setNewSkill] = useState(''), [newTitle, setNewTitle] = useState(''), [newPrompt, setNewPrompt] = useState(''), [newNeedsMaterial, setNewNeedsMaterial] = useState(false)
  const [picking, setPicking] = useState(null), [docQuery, setDocQuery] = useState(''), [docs, setDocs] = useState(null)
  const load = async () => {
    const [list, catalogList] = await Promise.all([skillsApi('quick-actions?surface=app'), api('list')])
    setActions(list.actions || []); setSkills((catalogList.skills || []).filter((skill) => skill.enabled !== false))
  }
  useEffect(() => { let alive = true; load().catch((e) => { if (alive) setError(e.message) }); return () => { alive = false } }, [])
  const act = async (work) => { setBusy(true); setError(''); try { await work(); await load() } catch (e) { setError(e.message) } finally { setBusy(false) } }
  const create = () => act(async () => {
    if (!newSkill) throw new Error('请选择要绑定的技能')
    await skillsApi('quick-actions', { skillId: newSkill, ...(newTitle.trim() ? { title: newTitle.trim() } : {}), prompt: newPrompt, needsMaterial: newNeedsMaterial, order: (actions || []).length })
    setNewTitle(''); setNewPrompt(''); setNewNeedsMaterial(false)
  })
  const patch = (id, fields) => act(() => skillsApi('quick-actions/update', { id, ...fields }))
  const move = (action, direction) => act(async () => {
    const neighbor = actions[actions.findIndex((item) => item.id === action.id) + direction]
    if (!neighbor) return
    await skillsApi('quick-actions/update', { id: action.id, order: neighbor.order })
    await skillsApi('quick-actions/update', { id: neighbor.id, order: action.order })
  })
  const rename = (action) => { const title = window.prompt('新名称', action.title); if (title && title.trim()) patch(action.id, { title: title.trim() }) }
  const remove = (action) => { if (window.confirm('删除快捷动作「' + action.title + '」？')) act(() => skillsApi('quick-actions/delete', { id: action.id })) }
  const run = async (action) => {
    if (!onAskAgent) throw new Error('当前工作台尚未接入对话')
    if (!action.needsMaterial) { await onAskAgent('@' + action.skillId + ' ' + action.prompt); return }
    setDocQuery(''); setDocs(null); setPicking(action)
  }
  const searchDocs = async () => setDocs((await docsApi('documents?query=' + encodeURIComponent(docQuery))).documents || [])
  const launchWith = async (doc) => {
    if (!picking || !onAskAgent) return
    const action = picking; setPicking(null)
    await onAskAgent('@' + action.skillId + ' 处理文档 ' + doc.title + '（document_id=' + doc.id + '，revision=' + doc.revision + '）\n' + action.prompt)
  }
  return h('section', { 'data-quick-actions-panel': '', style: { font: 'inherit', color: 'var(--ds-text)', maxWidth: 960, margin: 'auto', padding: 24 } },
    h('h2', { style: { fontSize: 18, margin: '0 0 8px' } }, '快捷动作'),
    h('p', { style: { fontSize: 13, color: 'var(--ds-text-muted)', margin: '0 0 16px' } }, '一键启动已装技能。绑定的技能卸载或停用后动作自动隐藏；停用的动作不消失，可再启用。'),
    error && h('p', { role: 'alert', style: { background: 'var(--ds-surface-subtle)', padding: 12 } }, error),
    h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '0 0 16px' } },
      h('select', { 'aria-label': '选择技能', value: newSkill, disabled: busy, onChange: (e) => setNewSkill(e.target.value), style: control },
        h('option', { value: '' }, '选择技能…'), (skills || []).map((skill) => h('option', { key: skill.id, value: skill.id }, skill.name))),
      h('input', { 'aria-label': '动作名称', placeholder: '动作名称（缺省用技能名）', value: newTitle, disabled: busy, onChange: (e) => setNewTitle(e.target.value), style: control }),
      h('input', { 'aria-label': '提示词', placeholder: '提示词', value: newPrompt, disabled: busy, onChange: (e) => setNewPrompt(e.target.value), style: { ...control, flex: 1, minWidth: 160 } }),
      h('label', { style: { display: 'flex', gap: 4, alignItems: 'center', fontSize: 13 } }, h('input', { type: 'checkbox', 'aria-label': '需材料', disabled: busy, checked: newNeedsMaterial, onChange: (e) => setNewNeedsMaterial(e.target.checked) }), '需材料'),
      h('button', { type: 'button', disabled: busy, onClick: create, style: control }, '新建动作')),
    actions === null && h('p', { role: 'status' }, '正在读取快捷动作…'),
    actions !== null && actions.length === 0 && h('p', { style: { padding: '16px 0', color: 'var(--ds-text-muted)' } }, '还没有快捷动作。'),
    (actions || []).map((action, index) => h(QuickActionRow, { key: action.id, action, index, total: actions.length, busy, onRun: run, onMove: move, onRename: rename, onPatch: patch, onDelete: remove })),
    picking && h(QuickActionDocModal, { picking, docQuery, setDocQuery, docs, searchDocs, launchWith, onClose: () => setPicking(null) }))
}

export function DistillWizard({ onAdopted } = {}) {
  const [status, setStatus] = useState(null), [open, setOpen] = useState(false), [step, setStep] = useState(1)
  const [sourceText, setSourceText] = useState(''), [namesText, setNamesText] = useState('')
  const [preview, setPreview] = useState(null), [drafts, setDrafts] = useState([]), [msg, setMsg] = useState('')
  useEffect(() => { let alive = true; skillsApi('distill/status').then((s) => { if (alive) setStatus(s) }).catch(() => {}); return () => { alive = false } }, [])
  if (!status?.enabled) return null
  const refreshDrafts = async () => setDrafts((await skillsApi('distill/list')).drafts || [])
  const parsedNames = () => namesText.split(/[,，]/).map((s) => s.trim()).filter(Boolean)
  const doPreview = async () => { setPreview(await skillsApi('distill/preview', { projectionTexts: [sourceText], names: parsedNames() })); setStep(2) }
  const doStart = async () => {
    setStep(3); setMsg('正在本机蒸馏…')
    const r = await skillsApi('distill/start', { sourceRefs: ['manual-selection'], projectionTexts: [sourceText], names: parsedNames() })
    setMsg(r.ok ? '已生成草稿，请人工审阅后再采纳' : (DISTILL_REASON_LABELS[r.reason] || r.reason || '蒸馏失败'))
    await refreshDrafts()
  }
  return h('div', { 'data-p12-w06-distill': '1', style: { marginBlock: 12, padding: 12, border: '1px solid var(--ds-border)', borderRadius: 6 } },
    h('button', { type: 'button', style: control, onClick: () => { setOpen(!open); if (!open) refreshDrafts().catch(() => {}) } }, '提炼方法草稿'),
    open && h('div', { style: { marginTop: 8, display: 'grid', gap: 8 } },
      step === 1 && h('div', { style: { display: 'grid', gap: 6 } },
        h('textarea', { 'aria-label': '已复核会话片段', rows: 4, value: sourceText, onChange: (e) => setSourceText(e.target.value), placeholder: '粘贴已复核会话片段或本机指引' }),
        h('input', { 'aria-label': '待映射人名', value: namesText, onChange: (e) => setNamesText(e.target.value), placeholder: '待区分姓名（逗号分隔）' }),
        h('button', { type: 'button', style: control, onClick: doPreview }, '预览脱敏投影')),
      step === 2 && preview && h('div', { style: { display: 'grid', gap: 6 } },
        h('pre', { style: { whiteSpace: 'pre-wrap', background: 'var(--ds-surface-subtle)', padding: 8 } }, (preview.projected || []).join('\n---\n')),
        h('button', { type: 'button', style: control, onClick: doStart }, '开始本机蒸馏')),
      msg && h('p', { role: 'status' }, msg),
      drafts.map((d) => h('div', { key: d.id, 'data-draft-status': d.status, style: { borderTop: '1px solid var(--ds-border)', paddingTop: 6, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
        d.status === 'stale' && h('span', { 'data-stale-badge': '1', style: { color: '#c00', fontWeight: 'bold' } }, '● 已过期'),
        h('span', null, d.id + ' · ' + d.status + (d.rejectReason ? ' · ' + (DISTILL_REASON_LABELS[d.rejectReason] || d.rejectReason) : '')),
        d.status === 'draft' && !d.reviewOnly && h('button', { type: 'button', style: control, onClick: async () => { await skillsApi('distill/adopt', { draftId: d.id }); await refreshDrafts(); onAdopted?.() } }, '采纳为技能')))))
}

export function RunsTelemetryRow({ catalogId }) {
  const [open, setOpen] = useState(false), [pf, setPf] = useState(null), [runs, setRuns] = useState([])
  const load = async () => {
    const [p, l] = await Promise.all([skillsApi('runs/preflight', { catalogId }), skillsApi('runs/list?catalogId=' + encodeURIComponent(catalogId) + '&limit=10')])
    setPf(p); setRuns(l.runs || [])
  }
  return h('details', { 'data-p12-w06-runs': catalogId, style: { marginTop: 6, fontSize: 12 }, onToggle: (e) => { if (e.target.open && !open) { setOpen(true); load().catch(() => {}) } } },
    h('summary', null, '运行/变体/最近记录'),
    pf && h('div', null, '预检：' + (pf.ok ? '就绪' : pf.missing.map((m) => m.detail).join('；'))),
    runs.map((r) => h('div', { key: r.runId, style: { display: 'flex', gap: 8, alignItems: 'center', padding: '2px 0' } },
      h('span', null, r.runId + ' · ' + r.status + ' · ' + r.reviewStatus + (r.artifactDocIds?.length ? ' · 产物 ' + r.artifactDocIds.join(',') : '')),
      h('button', { type: 'button', style: control, title: '重新生成将创建新运行，不覆盖人工修改稿', onClick: () => skillsApi('runs/regenerate', { parentRunId: r.runId }).then(load).catch(() => {}) }, '重新生成'))))
}
