import React from 'react'
import { api, control, DISTILL_REASON_LABELS, downloadZip, skillsApi } from './lib/client-api.js'
import { Methods, SkillMaterials } from './lib/client-methods.js'
import { DistillWizard, QuickActionsPanel, RunsTelemetryRow, WorkflowSharesAndPacksPanel } from './lib/client-panels.js'

const h = React.createElement
const { useEffect, useState } = React

// P13-W45（U0026/C097/A0917）：本机目录导入区——预览 + 异步安装轮询。
function LocalInstallPanel({ refresh }) {
  const [path, setPath] = useState(''), [preview, setPreview] = useState(null), [job, setJob] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const act = async (work) => { setBusy(true); setError(''); try { await work() } catch (e) { setError(e.message) } finally { setBusy(false) } }
  const pick = () => act(async () => {
    const bridge = window.dsGui
    if (!bridge || typeof bridge.pickSkillInstallSource !== 'function') throw new Error('当前壳不支持选择技能包，请直接输入本机路径')
    const result = await bridge.pickSkillInstallSource()
    if (!result || result.canceled || !result.path) return
    setPath(result.path); setPreview(null); setJob(null)
  })
  const runPreview = () => act(async () => { setPreview(await skillsApi('preview', { path })); setJob(null) })
  const startInstall = () => act(async () => {
    const started = await skillsApi('install-jobs/start', { sourcePath: path })
    setPreview(null)
    setJob({ jobId: started.jobId, status: started.status, stages: [], error: null, installed: null })
  })
  useEffect(() => {
    if (!job?.jobId) return
    let alive = true
    const timer = setInterval(async () => {
      try {
        const value = await skillsApi('install-jobs/status', { jobId: job.jobId })
        if (!alive || !value.job) return
        setJob(value.job)
        if (['completed', 'failed', 'interrupted'].includes(value.job.status)) {
          clearInterval(timer)
          if (value.job.status === 'completed') await refresh()
        }
      } catch (e) { if (alive) setError('轮询失败：' + e.message) }
    }, 2000)
    return () => { alive = false; clearInterval(timer) }
  }, [job?.jobId])
  const stageText = job ? [job.status, ...(job.stages || [])].filter((v, i, all) => all.indexOf(v) === i).join(' → ') : ''
  return h('details', { 'data-skills-local-import': '', style: { marginBlock: 12 } },
    h('summary', null, '本机目录导入（预览 → 异步安装）'),
    h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBlock: 8 } },
      h('input', { 'aria-label': '技能包路径', placeholder: '本机技能目录或 .zip 绝对路径', value: path, disabled: busy, onChange: (e) => setPath(e.target.value), style: { ...control, flex: 1, minWidth: 220 } }),
      h('button', { type: 'button', disabled: busy, style: control, onClick: pick }, '选择目录/ZIP'),
      h('button', { type: 'button', disabled: busy || !path, style: control, onClick: runPreview }, '预览'),
      h('button', { type: 'button', disabled: busy || !path, style: control, onClick: startInstall }, '开始安装')),
    preview && h('div', { 'data-skills-preview': '', style: { fontSize: 12, background: 'var(--ds-surface-subtle)', padding: 8, borderRadius: 6 } },
      h('p', { style: { margin: '0 0 4px' } }, '名称 ' + (preview.title || preview.name) + ' · 版本 ' + (preview.version || '?') + ' · 文件 ' + preview.fileCount + ' 个 · 渠道声明 ' + (preview.channelDeclared ? '有' : '无') + (preview.shadowsInstalled ? ' · 同名已装（装上即覆盖）' : '')),
      h('p', { style: { margin: '0 0 4px', color: 'var(--ds-text-muted)' } }, '风险：hooks ' + preview.risks.riskHints.hooks + ' · 脚本 ' + preview.risks.scripts.count + ' · 可执行 ' + preview.risks.riskHints.executables + ' · 外链 ' + preview.risks.riskHints.externalUrls),
      h('details', null, h('summary', null, '文件清单（前 20 项）'), ...(preview.files || []).slice(0, 20).map((file) => h('div', { key: file.relative }, file.relative + (file.isScript ? '（脚本）' : ''))))),
    job && h('p', { 'data-skills-install-job': '', role: 'status', style: { fontSize: 12 } },
      '安装作业 ' + job.jobId.slice(0, 8) + '：' + stageText + (job.error ? ' · ' + job.error : '') + (job.installed ? ' · 已装 ' + job.installed.skillName : '')),
    error && h('p', { role: 'alert', style: { fontSize: 12 } }, error))
}

// P13-W45（U0107/K0451）：资产区——已导入工作流包带 owner/read/edit 徽标与 jurisdiction 标签。
function ImportedAssetsPanel({ insertApplicationDraft }) {
  const [rows, setRows] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const load = async () => setRows((await skillsApi('assets/list')).assets || [])
  useEffect(() => { let alive = true; load().catch((e) => { if (alive) setError(e.message) }); return () => { alive = false } }, [])
  const act = async (work) => { setBusy(true); setError(''); try { await work(); await load() } catch (e) { setError(e.message) } finally { setBusy(false) } }
  const run = (row) => act(async () => {
    const result = await skillsApi('assets/prepare-role-turn', { assetId: row.assetId, jurisdiction: (row.jurisdictions || [])[0] || '' })
    if (insertApplicationDraft) insertApplicationDraft(result.instructions)
    setNotice('已按 ' + row.assetId + ' v' + row.revision + ' 生成执行指令')
  })
  const copy = (row) => act(async () => {
    const result = await skillsApi('assets/copy', { assetId: row.assetId })
    setNotice('已另存副本 ' + result.assetId + '（原资产未改动）')
  })
  return h('details', { 'data-skills-imported-assets': '', style: { marginBlock: 12 } },
    h('summary', null, '资产区 · 已导入工作流包 ' + (rows ? rows.length : '…')),
    notice && h('p', { role: 'status', style: { fontSize: 12 } }, notice),
    error && h('p', { role: 'alert', style: { fontSize: 12 } }, error),
    rows !== null && rows.length === 0 && h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)' } }, '还没有导入的工作流包。'),
    (rows || []).map((row) => h('div', { key: row.assetId, style: { borderTop: '1px solid var(--ds-border)', padding: '8px 0', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
      h('strong', { style: { fontSize: 13 } }, row.title),
      h('span', { style: { fontSize: 11, color: 'var(--ds-text-muted)' } }, row.assetId + ' · ' + row.packId),
      h('span', { style: { fontSize: 11, background: 'var(--ds-surface-subtle)', padding: '2px 6px', borderRadius: 4 } }, 'owner ' + (row.owner || 'read/edit')),
      h('span', { style: { fontSize: 11, background: row.readOnly ? 'var(--ds-surface-subtle)' : 'transparent', padding: '2px 6px', borderRadius: 4 } }, row.readOnly ? 'read 只读共享' : '可编辑'),
      ...(row.jurisdictions || []).map((tag) => h('span', { key: tag, 'data-jurisdiction': tag, style: { fontSize: 11, border: '1px solid var(--ds-border)', padding: '1px 6px', borderRadius: 4 } }, 'jurisdiction ' + tag)),
      h('span', { style: { flex: 1 } }),
      h('button', { type: 'button', disabled: busy, style: control, onClick: () => run(row) }, '执行'),
      h('button', { type: 'button', disabled: busy, style: control, onClick: () => copy(row) }, '另存副本'),
      row.readOnly && h('span', { style: { fontSize: 11, color: 'var(--ds-text-muted)' } }, '只读共享：可执行/另存副本，不可改原资产'))))
}

function SkillRow({ skill, own, busy, insertApplicationDraft, materialsOpen, setMaterialsOpen, act }) {
  const hints = own?.riskHints
  return h('div', null,
    h('div', { style: { borderTop: '1px solid var(--ds-border)', padding: '16px 0', display: 'flex', gap: 20, alignItems: 'start', justifyContent: 'space-between' } },
      h('div', { style: { minWidth: 0 } },
        h('strong', { style: { fontSize: 14 } }, skill.name),
        skill.hidden === true && h('span', { style: { marginLeft: 8, fontSize: 11, color: 'var(--ds-text-muted)', background: 'var(--ds-surface-subtle)', padding: '2px 8px', borderRadius: 4 } }, '已隐藏'),
        h('p', { style: { fontSize: 13, lineHeight: 1.7, color: 'var(--ds-text-muted)', margin: '6px 0', overflowWrap: 'anywhere' } }, skill.description || '此技能未提供说明。'),
        h('span', { style: { fontSize: 11, color: 'var(--ds-text-muted)' } }, skill.id),
        own && h('div', { style: { display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' } },
          h('button', { type: 'button', 'data-insert-skill-ref': skill.id, disabled: busy || typeof insertApplicationDraft !== 'function', style: control, onClick: () => insertApplicationDraft('$' + skill.id) }, '插入引用'),
          h('button', { type: 'button', disabled: busy, style: control, onClick: () => { const title = window.prompt('新标题', own.title || skill.name); if (title && title.trim()) act(() => skillsApi('rename', { name: own.name, title: title.trim() })) } }, '重命名'),
          h('button', { type: 'button', disabled: busy, style: control, onClick: () => act(async () => { const value = await skillsApi('export', { name: own.name }); downloadZip(own.name, value.zip) }) }, '导出 ZIP'),
          h('button', { type: 'button', 'aria-label': '材料' + skill.name, style: control, onClick: () => setMaterialsOpen(materialsOpen === skill.id ? null : skill.id) }, materialsOpen === skill.id ? '收起材料' : '材料'),
          own.scripts && h('label', { style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 } },
            h('input', { type: 'checkbox', 'aria-label': '脚本授权' + skill.name, disabled: busy, checked: own.scriptsAuthorized === true, onChange: (e) => act(() => skillsApi('authorize', { name: own.name, scriptsAuthorized: e.target.checked })) }), '脚本授权'),
          hints && h('span', { style: { fontSize: 11, color: 'var(--ds-text-muted)' } }, `hooks ${hints.hooks} · 脚本 ${own.scripts?.count ?? 0} · 外链 ${hints.externalUrls}`))),
      h('label', { style: { display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0, fontSize: 13 } },
        own && h('label', { style: { display: 'flex', gap: 4, alignItems: 'center', marginRight: 8 } },
          h('input', { type: 'checkbox', 'aria-label': '隐藏' + skill.name, disabled: busy, checked: skill.hidden === true, onChange: (e) => act(() => skillsApi('hidden', { name: own.name, hidden: e.target.checked })) }), '隐藏'),
        h('input', { type: 'checkbox', 'aria-label': '启用' + skill.name, disabled: busy, checked: skill.enabled !== false, onChange: (e) => act(() => api('activation', { id: skill.id, enabled: e.target.checked })) }),
        skill.enabled === false ? '已关闭' : '已启用')),
    own && materialsOpen === skill.id && h(SkillMaterials, { skillName: own.name }),
    h(RunsTelemetryRow, { catalogId: skill.id }))
}

function SkillsPanel({ insertApplicationDraft, activeThreadId } = {}) {
  const [data, setData] = useState(null), [installed, setInstalled] = useState(null), [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [showHidden, setShowHidden] = useState(false)
  const [mode, setMode] = useState('on'), [materialsOpen, setMaterialsOpen] = useState(null)
  const load = async () => {
    const [list, state] = await Promise.all([api('list'), skillsApi('state')])
    setData(list); setInstalled(state)
  }
  useEffect(() => { let alive = true; load().catch((e) => { if (alive) setError(e.message) }); return () => { alive = false } }, [])
  const act = async (work) => { setBusy(true); setError(''); try { await work(); await load() } catch (e) { setError(e.message) } finally { setBusy(false) } }
  const installOf = (skill) => (installed?.skills || []).find((entry) => entry.name === skill.name || entry.name === skill.id)
  const skills = (data?.skills || [])
    .filter((skill) => [skill.name, skill.id, skill.description].some((v) => String(v || '').toLowerCase().includes(query.toLowerCase())))
    .filter((skill) => showHidden || skill.hidden !== true)
  return h('section', { 'data-skills-panel': '', style: { font: 'inherit', color: 'var(--ds-text)', maxWidth: 960, margin: 'auto', padding: 24 } },
    h(Methods, { key: activeThreadId, sessionId: activeThreadId, insertApplicationDraft, refresh: load, state: installed, showHidden }),
    h(WorkflowSharesAndPacksPanel, { skills: data?.skills || [] }),
    h(ImportedAssetsPanel, { insertApplicationDraft }),
    h(LocalInstallPanel, { refresh: load }),
    h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'center' } },
      h('div', null, h('h2', { style: { fontSize: 18, margin: '0 0 8px' } }, '本机技能'), h('p', { style: { fontSize: 13, color: 'var(--ds-text-muted)', margin: 0 } }, '启停沿同一技能目录生效。关闭后不会自动注入，也不能由加载工具重新启用。')),
      h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0 } },
        h('label', { style: { display: 'flex', gap: 4, alignItems: 'center', fontSize: 13 } }, '注入模式',
          h('select', { 'aria-label': '注入模式', value: mode, disabled: busy, onChange: (e) => { const next = e.target.value; setMode(next); act(() => api('activation', { mode: next })) }, style: control },
            h('option', { value: 'on' }, 'on'), h('option', { value: 'dry' }, 'dry'), h('option', { value: 'off' }, 'off'))),
        h('label', { style: { display: 'flex', gap: 4, alignItems: 'center', fontSize: 13 } }, h('input', { type: 'checkbox', 'aria-label': '查看隐藏', disabled: busy, checked: showHidden, onChange: (e) => setShowHidden(e.target.checked) }), '查看隐藏'),
        h('button', { type: 'button', disabled: busy, onClick: () => act(() => api('refresh', {})), style: control }, '刷新技能'))),
    h(DistillWizard, { onAdopted: load }),
    error && h('p', { role: 'alert', style: { background: 'var(--ds-surface-subtle)', padding: 12 } }, error),
    h('label', { style: { display: 'block', margin: '20px 0 8px', fontSize: 13 } }, '搜索技能', h('input', { 'aria-label': '搜索技能', value: query, onChange: (e) => setQuery(e.target.value), style: { ...control, width: '100%', boxSizing: 'border-box', marginTop: 8 } })),
    h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)', margin: '0 0 16px' } }, '外部候选技能只作参考，安装一律走本机导入。'),
    data ? h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)' } }, `共 ${data.skills.length} 项，已启用 ${data.skills.filter((skill) => skill.enabled !== false).length} 项`) : !error && h('p', { role: 'status' }, '正在读取本机技能…'),
    data && !skills.length && h('p', { style: { padding: '24px 0', color: 'var(--ds-text-muted)' } }, data.skills.length ? '没有匹配的技能。' : '尚未发现技能。技能包的安装与导入使用现有插件管理入口。'),
    skills.map((skill) => h(SkillRow, { key: skill.id, skill, own: installOf(skill), busy, insertApplicationDraft, materialsOpen, setMaterialsOpen, act })),
    data?.validationErrors?.length > 0 && h('p', { role: 'note', style: { fontSize: 12, color: 'var(--ds-text-muted)' } }, `${data.validationErrors.length} 项技能未通过原目录校验，未作为可用技能列出。`))
}

// P05-W20（A0588/A1296）：六助手方法与 14 个 DocRef 变体选择器。
const ROLE_METHODS = [
  { catalogId: 'legal-case-analysis', label: '主助手分析', role: 'primary' },
  { catalogId: 'document_drafting', label: '文书起草', role: 'draft' },
  { catalogId: 'evidence_evaluation', label: '证据梳理', role: 'evidence' },
  { catalogId: 'case_retrieval', label: '判例检索', role: 'precedent' },
  { catalogId: 'legal_research', label: '法规研究', role: 'statute' },
  { catalogId: 'legal_time_management', label: '日程期限', role: 'schedule' },
]

const DOC_WORKER_VARIANTS = [
  { id: 'case-context-overview', catalogId: 'legal-case-analysis', label: '案件全貌概览' },
  { id: 'case-summary', catalogId: 'legal-case-analysis', label: '案情摘要' },
  { id: 'complaint-draft', catalogId: 'document_drafting', label: '起诉状草稿（含借贷）' },
  { id: 'contract-review-opinion', catalogId: 'contract_risk_review', label: '合同审查意见书' },
  { id: 'defense-draft', catalogId: 'document_drafting', label: '答辩状草稿' },
  { id: 'due-diligence-report', catalogId: 'due_diligence', label: '尽职调查报告' },
  { id: 'lawyer-letter', catalogId: 'document_drafting', label: '律师函' },
  { id: 'legal-document-formatting', catalogId: 'document_drafting', label: '文书排版规范' },
  { id: 'legal-risk-alert', catalogId: 'legal_risk_assessment', label: '法律风险提示函' },
  { id: 'missing-materials', catalogId: 'evidence_evaluation', label: '缺失材料清单' },
  { id: 'representation-outline', catalogId: 'document_drafting', label: '代理意见提纲' },
  { id: 'timeline', catalogId: 'fact_extraction', label: '案件时间线' },
  { id: 'trial-outline', catalogId: 'litigation-prep', label: '庭审提纲' },
  { id: 'trial-wakeup', catalogId: 'litigation-prep', label: '庭前唤醒底稿' },
]

function registerMethodPicker({ input = '', setInput, onActiveMethodChange } = {}) {
  const [activeMethod, setActiveMethod] = useState(null)
  const select = (item) => {
    const token = '$' + item.catalogId + ' ' + item.label
    if (typeof setInput === 'function') {
      setInput((prev) => {
        const base = typeof prev === 'string' ? prev : String(input || '')
        return base.trim() ? token + '\n' + base : token
      })
    }
    setActiveMethod(item); onActiveMethodChange?.(item)
  }
  const resetNormal = () => { setActiveMethod(null); onActiveMethodChange?.(null) }
  return h('section', { 'data-p05-w20-method-picker': '1', style: { padding: 12, border: '1px solid var(--ds-border)', borderRadius: 6, marginBlock: 8 } },
    h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
      h('strong', null, '方法与技能变体选择（只填草稿，不自动发送）'),
      activeMethod
        ? h('span', { 'data-active-method': activeMethod.catalogId, role: 'status' }, '当前方法：' + activeMethod.label)
        : h('span', { 'data-active-method': 'normal', role: 'status' }, '当前方法：普通问答'),
      activeMethod && h('button', { type: 'button', style: control, onClick: resetNormal }, '切回普通问答')),
    h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 } },
      ROLE_METHODS.map((m) => h('button', { key: m.catalogId, type: 'button', style: control, 'data-role-method': m.catalogId, onClick: () => select(m) }, m.label))),
    h('details', { style: { marginTop: 8 } },
      h('summary', null, '14 个工作稿与模板变体（DocRef references/doc-practice）'),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 } },
        DOC_WORKER_VARIANTS.map((v) => h('button', { key: v.id, type: 'button', style: control, 'data-doc_worker-variant': v.id, onClick: () => select(v) }, v.label)))))
}

export default {
  name: 'juscite-skills-client',
  inject: ['slots'],
  registerMethodPicker,
  ROLE_METHODS,
  DOC_WORKER_VARIANTS,
  DistillWizard,
  RunsTelemetryRow,
  DISTILL_REASON_LABELS,
  apply(ctx) {
    ctx.slots.register({ name: 'sidebar.pages', key: 'skills-catalog', id: 'skills-catalog', scope: 'application', category: 'knowledge', label: '本机技能', order: 40 }, (props) => h(SkillsPanel, props))
    ctx.slots.register({ name: 'sidebar.pages', key: 'skills-quick-actions', id: 'skills-quick-actions', scope: 'application', category: 'knowledge', label: '快捷动作', order: 41 }, (props) => h(QuickActionsPanel, props))
  },
}
