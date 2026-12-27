/* Tab views for CaseApplication: nodes, links, parties, evidence, notes, and specialized tabs. */
import { EvidenceWorkbenchPanel } from '../evidence-records.js'
import { CaseAiAnalysisPanels } from '../case-ai-panel.js'
import { MaterialPages } from '../material-pages.js'
import { MaterialVolume } from '../material-volume.js'
import { EvidencePanel } from '../evidence-panel.js'
import { PartyCertificates } from '../party-certificates.js'
import { InterviewsPanel } from '../questionnaire-panel.js'
import { ContractsTab } from './contracts-tab.js'
import { FactSheetPanel } from './fact-sheet.js'
import { PARTY_ROLES } from './panel-group-01.js'
import { CaseMaterialJobs } from './panel-group-02.js'
import { CaseInterviewFiles, CaseMailPanel, CaseReviewPanel } from './panel-group-03.js'
import { CaseAnalysis, CitationAnchorPanel, CourtPresentPanel, SelectedMaterialsAnalysis } from './panel-group-05.js'
import { CaseFoldersTree, ChronologyPanel } from './panel-group-06.js'
import { CaseArchiveTab } from './panel-group-07.js'
import { CasesBatesPanel, EvidenceConfirmAction } from './panel-group-09.js'
import { SyllogismPanel } from './panel-group-11.js'
import { ChatPage, DiscussionPanel, FaxPage } from './panel-group-12.js'
import { ComplianceRegisterTab } from './panel-group-13.js'
import { CaseFactCandidates, DocketWatchPanel, EntityComplianceTab, ExtractionProfileTab, OwnWordsPanel } from './panel-group-14.js'
import { ExecutionStancePanel } from './panel-group-15.js'
import { CaseAccessPanel, TeamPanel } from './panel-group-18.js'
import { CourtFilingEnvTab } from './panel-group-22.js'
import { BriefCorrection, OpinionButton, React, button, color, control, downloadContractFile, h, primaryControl } from './shared-ui.js'
import { TrialAnalysisPanel } from './trial-analysis.js'
import { TrialRehearsalPanel } from './trial-rehearsal.js'

export const CASE_TABS = [['nodes', '工作节点'], ['tasks', '关联待办'], ['deadlines', '法律期限'], ['schedule', '办案日程'], ['hearings', '庭期'], ['parties', '当事人'], ['evidence', '证据材料'], ['analysis', '案件分析'], ['trial', '模拟庭审'], ['execution', '执行立场'], ['facts', '事实候选'], ['factsheet', '事实底稿'], ['chronology', '编年史'], ['interview', '问卷文件'], ['mail', '回邮短码'], ['notes', '办案笔记'], ['profile', '画像待核'], ['processing', '合规登记'], ['filings', '实体合规'], ['own-words', '法官原话'], ['docket', '来文监查'], ['syllogism', '三段论'], ['folders', '案卷夹'], ['archive', '结案案卷'], ['contracts', '合同台账'], ['access', '访问权限'], ['team', '团队接力'], ['filing-env', '立案环境']]

async function importDroppedFiles(files, caseId, setImportReceipts, open) {
  const items = []
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    let bin = ''
    for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768))
    items.push({ name: file.name, size: file.size, contentBase64: btoa(bin) })
  }
  const resp = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-workspace/materials/import', 'POST', JSON.stringify({ caseId, items }))
  const payload = JSON.parse(resp.body || '{}')
  if (!resp.ok || payload.ok === false) throw new Error(payload.message || payload.error || '导入失败')
  setImportReceipts(payload.items || [])
  await open(caseId)
}

function CaseNodesTab({ selected, procedures, links, nodeName, setNodeName, nodeEditing, setNodeEditing, targetNodeId, targetNodeRef, busy, run, open, caseRequest, commitNodeState, moveNode, navigateCaseLink, setNotice }) {
  return h('div', null, h('p', { style: { color: color.muted } }, '节点日期待律师确认，不自动生成法定期限。'),
    h('form', { style: { display: 'flex', gap: 8 }, onSubmit: (e) => { e.preventDefault(); run(async () => { await caseRequest('/stages/add', { caseId: selected.case.id, name: nodeName }); setNodeName(''); await open(selected.case.id) }) } },
      h('input', { required: true, value: nodeName, onChange: (e) => setNodeName(e.target.value), 'aria-label': '新增工作节点', placeholder: '补充本案工作节点', style: { ...control, flex: 1 } }), h('button', { type: 'submit', disabled: busy, style: control }, '新增节点')),
    nodeEditing && h('form', { 'aria-label': '调整工作节点', onSubmit: (e) => { e.preventDefault(); run(async () => { await caseRequest('/workbench/node', { caseId: selected.case.id, nodeId: nodeEditing.id, expectedRevision: selected.case.revision, name: nodeEditing.name, dueDate: nodeEditing.dueDate || null }); await open(selected.case.id); setNotice('节点名称和工作日期已保存；关联待办的人工内容与法律期限保持独立。') }) }, style: { padding: 14, border: '1px solid var(--ds-border)', margin: '12px 0', display: 'flex', gap: 10, flexWrap: 'wrap' } },
      h('label', null, '节点名称 ', h('input', { 'aria-label': '节点名称', required: true, value: nodeEditing.name, style: control, onChange: (e) => setNodeEditing({ ...nodeEditing, name: e.target.value }) })),
      h('label', null, '节点工作日期 ', h('input', { 'aria-label': '节点工作日期', type: 'date', value: nodeEditing.dueDate || '', style: control, onChange: (e) => setNodeEditing({ ...nodeEditing, dueDate: e.target.value }) })),
      h('button', { type: 'submit', style: primaryControl, disabled: busy }, '保存节点调整'),
      button('取消节点调整', () => { setNodeEditing(null); setNotice('已取消，节点修改未保存。') }, busy)),
    selected.nodes.map((node, index) => {
      const task = links?.tasks?.find((t) => t.origin?.kind === 'case-node' && t.origin.id === node.id && t.origin.action === 'execute')
      const deadlines = links?.deadlines?.filter((d) => d.nodeId === node.id) || []
      return h('div', { key: node.id, role: 'group', 'aria-label': targetNodeId === node.id ? '定位程序节点' : node.name, 'data-case-node-id': node.id, ref: targetNodeId === node.id ? targetNodeRef : null, style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', padding: '10px 0', borderBottom: '1px solid var(--ds-border)', ...(targetNodeId === node.id ? { background: 'var(--ds-accent-soft)' } : {}) } },
        h('input', { type: 'checkbox', checked: node.status === 'done', disabled: busy, 'aria-label': `${node.status === 'done' ? '恢复' : '完成'}${node.name}`, onChange: () => commitNodeState(node, node.status === 'done' ? 'open' : 'done') }),
        h('span', { style: { flex: '1 1 190px' } }, node.name, h('small', { style: { display: 'block', color: color.muted, marginTop: 4 } }, '工作日期：' + (node.dueDate || '未登记') + (node.templateKey ? ' · ' + (procedures[node.templateKey.split(':')[0]] || '') : ' · 补充或历史节点'))),
        button('调整节点', () => setNodeEditing({ id: node.id, name: node.name, dueDate: node.dueDate || '' }), busy, { 'aria-label': '调整节点 ' + node.name }),
        button('↑', () => moveNode(node, 'up'), busy || index === 0, { 'aria-label': '上移节点 ' + node.name }),
        button('↓', () => moveNode(node, 'down'), busy || index === selected.nodes.length - 1, { 'aria-label': '下移节点 ' + node.name }),
        task ? h(React.Fragment, null, button('待办 · ' + ({ queued: '待办', done: '已完成', cancelled: '已取消' }[task.status] || task.status), () => navigateCaseLink('butler-tasks', { caseId: selected.case.id, sourceId: task.id }), busy, { 'aria-label': '查看节点待办 ' + node.name }), button('同步待办状态', () => commitNodeState(node, node.status), busy, { 'aria-label': '同步节点待办 ' + node.name }))
          : node.status !== 'done' && button('关联或生成待办', () => run(async () => { const r = await caseRequest('/workbench/node-task', { caseId: selected.case.id, nodeId: node.id }); await open(selected.case.id); setNotice(r.partial?.task || (r.task.status === 'cancelled' ? '原待办已被用户取消，本次保留其状态。' : '真实待办已关联，同来源重试不重复或覆盖人工内容。')) }), busy, { 'aria-label': '生成节点待办 ' + node.name }),
        button(deadlines.length ? '期限 ' + deadlines.map((r) => r.dueDate + ' · ' + ({ queued: '未完成', done: '已完成', cancelled: '已取消' }[r.status] || r.status)).join('；') : '登记/复核期限', () => navigateCaseLink('butler-deadlines', { caseId: selected.case.id, sourceId: deadlines[0]?.id || node.id }), busy, { 'aria-label': '查看节点期限 ' + node.name }))
    }))
}

function CaseEvidenceTab({ selected, evidence, setEvidence, source, setSource, receipts, registerFiles, importReceipts, setImportReceipts, moveTargets, setMoveTargets, targetNodeId, activeEvidenceFocus, targetEvidenceRef, busy, run, open, caseRequest, navigateCaseLink, onAskAgent, setNotice }) {
  const onFiles = (files) => files.length && run(() => importDroppedFiles(files, selected.case.id, setImportReceipts, open))
  return h('div', null,
    h('div', { 'data-p13-w11-dropzone': '', style: { border: '1px dashed var(--ds-border)', borderRadius: 6, padding: '8px 10px', marginBottom: 8 }, onDragOver: (e) => e.preventDefault?.(), onDrop: (e) => { e.preventDefault?.(); onFiles([...(e.dataTransfer?.files || [])]) } },
      h('span', { style: { color: color.muted, marginRight: 8 } }, '拖放文件到此入卷，或选择文件导入：'),
      h('input', { type: 'file', multiple: true, 'aria-label': '选择材料导入案卷', disabled: busy, onChange: (e) => { const picked = [...(e.target.files || [])]; e.target.value = ''; onFiles(picked) } }),
      importReceipts.length > 0 && h('ul', { 'data-p13-w11-import-receipts': '', style: { margin: '6px 0 0', paddingLeft: 18 } }, importReceipts.map((r, i) => h('li', { key: i, style: r.error ? { color: color.danger } : undefined }, r.name + (r.error ? ' · ' + (r.reason || r.error) : ' → ' + r.path))))),
    h('textarea', { 'aria-label': '证据原件路径', placeholder: '每行填写一条本机原件完整路径', value: source, onChange: (e) => setSource(e.target.value), style: control }),
    button('登记原件', () => registerFiles(source.split(/\r?\n/).map((p) => p.trim()).filter(Boolean)), busy || !source.trim()),
    button('复核来源', () => run(() => open(selected.case.id)), busy),
    receipts.map((r, i) => h('p', { key: i, style: r.error ? { color: color.danger } : undefined }, r.fromPath + ' · ' + (r.error || r.row.id + ' · ' + r.row.size + ' 字节'), r.error && button('重试', () => registerFiles([r.fromPath]), busy))),
    evidence.map((item) => {
      const focused = targetNodeId === item.id || activeEvidenceFocus?.evidenceId === item.id
      return h('p', { key: item.id, 'data-case-evidence-id': item.id, ref: focused ? targetEvidenceRef : null, style: focused ? { background: 'var(--ds-accent-soft)', padding: 8 } : undefined },
        `${item.name} · ${item.id} · ${item.sourcePath} · ${item.size} 字节${item.sha256 ? ' · 完整性已记录' : ''}`,
        activeEvidenceFocus?.evidenceId === item.id && h('span', { 'data-evidence-source-label': true, style: { marginLeft: 8, color: 'var(--ds-accent)' } }, '↳ ' + activeEvidenceFocus.label),
        h(EvidenceConfirmAction, { key: 'confirm-' + item.id, row: item, api: caseRequest, onConfirmed: (res) => { setNotice('证据已确认：' + (res.approvedBy || '')); setEvidence((old) => old.map((ev) => (ev.id === res.id ? { ...ev, ...res } : ev))) } }),
        h('span', { style: { marginLeft: 8 } },
          h('input', { 'aria-label': '移动到目标子目录 ' + item.name, placeholder: 'documents/', value: moveTargets[item.id] || '', style: { ...control, width: 120 }, onChange: (e) => setMoveTargets((p) => ({ ...p, [item.id]: e.target.value })) }),
          button('移动到…', () => run(async () => {
            const dest = (moveTargets[item.id] || '').trim(); if (!dest) throw new Error('请填写目标子目录')
            const resp = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-workspace/materials/move', 'POST', JSON.stringify({ caseId: selected.case.id, from: item.sourcePath || ('evidence/' + item.name), to: dest }))
            const payload = JSON.parse(resp.body || '{}'); if (!resp.ok || payload.ok === false) throw new Error(payload.message || payload.error || '移动失败')
            setNotice('已移动至 ' + payload.to); await open(selected.case.id)
          }), busy)),
        item.sourceAvailable === false && h('span', null, '来源不可用。请在登记框填写一条新路径。', button('复核恢复', () => { if (window.confirm('保留原记录 ' + item.id + '，从以下新路径另行登记材料？\n' + source.trim())) registerFiles([source.trim()]) }, busy || !source.trim() || source.trim().includes('\n'))))
    }),
    h(CaseMaterialJobs, { key: selected.case.id, caseId: selected.case.id }), h(EvidenceWorkbenchPanel, { key: 'evidence-work-' + selected.case.id, caseId: selected.case.id, api: caseRequest, navigate: navigateCaseLink }), h(CaseAiAnalysisPanels, { key: 'case-ai-' + selected.case.id, caseId: selected.case.id, api: caseRequest, evidence }), h(MaterialPages, { key: 'pages-' + selected.case.id, caseId: selected.case.id, api: caseRequest, evidence, onAskAgent }), h(MaterialVolume, { key: 'materials-' + selected.case.id, caseId: selected.case.id, api: caseRequest }), h(EvidencePanel, { key: 'volume-' + selected.case.id, caseId: selected.case.id, api: caseRequest, button, control }), h(CasesBatesPanel, { key: 'bates-' + selected.case.id, caseId: selected.case.id, api: caseRequest }), h(PartyCertificates, { key: 'cert-' + selected.case.id, caseId: selected.case.id }), h(CaseReviewPanel, { caseId: selected.case.id, evidence, notes: selected.notes, onChanged: () => open(selected.case.id), busy }), h(SelectedMaterialsAnalysis, { caseId: selected.case.id, caseNo: selected.case.case_no || selected.case.caseNo || '', evidence, api: caseRequest, busy }), h(CitationAnchorPanel, { caseId: selected.case.id, evidence }), h(CourtPresentPanel, { caseId: selected.case.id, evidence, api: caseRequest }))
}

function CaseNotesTab({ selected, note, setNote, noteExtras, notePanel, setNotePanel, noteBody, setNoteBody, noteMaterial, setNoteMaterial, busy, run, open, caseRequest, setError, setNotice }) {
  return h('div', null, selected.notes.map((n) => {
    const extra = noteExtras[n.id]
    return h('div', { key: n.id, style: { padding: '8px 0', borderBottom: '1px solid var(--ds-border)' } },
      h('p', { style: { whiteSpace: 'pre-wrap' } }, n.body),
      button('版本与材料', () => { setNotePanel(notePanel === n.id ? null : n.id); setNoteBody(n.body); setNoteMaterial(''); setError(''); setNotice('') }, busy, { 'data-note-versions': n.id, 'aria-label': '版本与材料 ' + (n.body || '').split('\n')[0].slice(0, 20) }),
      notePanel === n.id && h('div', { 'data-note-panel': n.id, style: { marginTop: 8 } },
        h('textarea', { 'aria-label': '编辑笔记正文', value: noteBody, onChange: (e) => setNoteBody(e.target.value), style: { ...control, width: '100%', minHeight: 70 } }),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, margin: '8px 0' } },
          button('保存新版本', () => run(async () => { await caseRequest('/notes/save-version', { caseId: selected.case.id, noteId: n.id, body: noteBody, expectedRevision: extra?.revision }); setNotice('笔记新版本已保存；旧正文已入版本历史'); await open(selected.case.id) }), busy || !noteBody.trim(), { 'data-save-note-version': n.id }),
          h('input', { 'aria-label': '挂接材料ID', placeholder: '粘贴本案材料ID后挂接', value: noteMaterial, style: { ...control, flex: '1 1 200px' }, onChange: (e) => setNoteMaterial(e.target.value) }),
          button('挂接', () => run(async () => { await caseRequest('/notes/materials', { caseId: selected.case.id, noteId: n.id, materialId: noteMaterial.trim() }); setNoteMaterial(''); await open(selected.case.id); setNotice('材料已挂接到本条笔记') }), busy || !noteMaterial.trim(), { 'data-bind-note-material': n.id })),
        h('p', { style: { color: color.muted } }, '已挂材料：' + ((extra?.materials || []).join('、') || '无（解绑只解除关联，不删除证据面材料）')),
        (extra?.versions || []).length ? h('ol', { 'aria-label': '笔记历史版本' }, extra.versions.map((v) => h('li', { key: v.seq, style: { margin: '6px 0' } }, h('span', { style: { color: color.muted } }, new Date(v.editedAt).toLocaleString() + ' 的旧正文：'), h('pre', { style: { whiteSpace: 'pre-wrap', font: 'inherit', margin: '4px 0 0' } }, v.body)))) : h('p', { style: { color: color.muted } }, '暂无历史版本。')))
  }), h('form', { onSubmit: (e) => { e.preventDefault(); run(async () => { await caseRequest('/notes/add', { caseId: selected.case.id, body: note }); setNote(''); await open(selected.case.id) }) } }, h('textarea', { required: true, value: note, onChange: (e) => setNote(e.target.value), 'aria-label': '新增办案笔记', style: { ...control, width: '100%', minHeight: 80 } }), h('button', { type: 'submit', disabled: busy, style: control }, '保存笔记')))
}

export function CaseDetailTabs(p) {
  const { tab, setTab, selected, parties, evidence, links, editingParty, setEditingParty, activeThreadId, busy, run, open, caseRequest, navigateCaseLink, onAskAgent, setError, setNotice } = p
  const cid = selected.case.id
  return h(React.Fragment, null,
    h('div', { role: 'tablist', 'aria-label': '案件资料', style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 } }, CASE_TABS.map(([key, label]) => button(label, () => setTab(key), false, { key, role: 'tab', 'aria-selected': tab === key }))),
    tab === 'filing-env' && h(CourtFilingEnvTab, { key: 'filing-env-' + cid, api: caseRequest }),
    tab === 'factsheet' && h(FactSheetPanel, { key: 'factsheet-' + cid, caseId: cid }),
    tab === 'factsheet' && h(TrialAnalysisPanel, { key: 'trial-analysis-' + cid, caseId: cid, parties }),
    tab === 'chronology' && h(ChronologyPanel, { key: 'chronology-' + cid, caseId: cid }),
    tab === 'facts' && h(CaseFactCandidates, { key: 'facts-' + cid, caseId: cid }),
    tab === 'analysis' && h(CaseAnalysis, { key: cid, caseId: cid, onTab: setTab }),
    tab === 'trial' && h(TrialRehearsalPanel, { key: 'trial-' + cid, caseId: cid, evidence, parties, caseRevision: selected.case.revision, api: caseRequest }),
    tab === 'execution' && h(ExecutionStancePanel, { key: 'exec-' + cid, caseId: cid, evidence, parties, caseRevision: selected.case.revision, api: caseRequest }),
    tab === 'processing' && h(ComplianceRegisterTab, { key: 'register-' + cid, caseId: cid }),
    tab === 'filings' && h(EntityComplianceTab, { key: 'register-' + cid, caseId: cid }),
    tab === 'profile' && h(ExtractionProfileTab, { key: 'register-' + cid, caseId: cid, caseRevision: selected.case.revision, onChanged: () => open(cid) }),
    tab === 'nodes' && h(CaseNodesTab, p),
    ['tasks', 'deadlines', 'hearings'].includes(tab) && h('section', { 'aria-label': { tasks: '本案真实待办', deadlines: '本案法律期限', hearings: '本案真实庭期' }[tab] },
      h('p', { style: { color: color.muted } }, tab === 'tasks' ? '由待办模块保存；手动事项与节点派生事项均按真实来源显示。' : tab === 'deadlines' ? '仅显示期限拥有者已登记记录，工作节点日期不当作法定期限；节点完成也不自动完成法律期限。' : '仅按案件关联真实庭期，不推断庭期与工作节点的关系。'),
      button({ tasks: '打开本案待办', deadlines: '打开本案期限', hearings: '登记/查看本案庭期' }[tab], () => navigateCaseLink({ tasks: 'butler-tasks', deadlines: 'butler-deadlines', hearings: 'hearing-calendar' }[tab], { caseId: cid }), busy),
      !links ? h('p', null, '正在读取关联来源…') : !links.available[tab] ? h('p', { role: 'note', style: { color: color.danger } }, '关联拥有者暂不可用：' + links.partial?.[tab]) : !links[tab].length ? h('p', { style: { color: color.muted } }, '本案尚无对应登记，可通过上方入口办理。') : h('ul', null, links[tab].map((row) => h('li', { key: row.id, style: { margin: '14px 0' } }, button(row.title, () => navigateCaseLink({ tasks: 'butler-tasks', deadlines: 'butler-deadlines', hearings: 'hearing-calendar' }[tab], { caseId: cid, sourceId: row.id }), busy), h('span', null, ' · ' + ({ queued: '未完成', done: '已完成', cancelled: '已取消', planned: '计划中', confirmed: '已确认', rescheduled: '已改期', held: '已开庭' }[row.status] || row.status) + ' · ' + (row.dueDate || row.due || row.start || '日期未登记')))))),
    tab === 'parties' && h('div', null, parties.length ? parties.map((pt) => h('div', { key: pt.id, style: { padding: '8px 0', borderBottom: '1px solid var(--ds-border)' } },
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } }, h('span', { style: { flex: '1 1 220px' } }, `${pt.name} · ${PARTY_ROLES.find(([k]) => k === pt.role)?.[1] || pt.role}`, pt.clientId ? h('span', { style: { color: color.muted } }, ' · 客户ID ' + pt.clientId) : null), button('编辑', () => { setEditingParty({ id: pt.id, name: pt.name, role: pt.role, clientId: pt.clientId || '' }); setError(''); setNotice('') }, busy, { 'data-edit-party': pt.id })),
      editingParty?.id === pt.id && h('form', { 'aria-label': '编辑当事人', style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }, onSubmit: (e) => { e.preventDefault(); run(async () => { try { await caseRequest('/parties/update', { caseId: cid, partyId: pt.id, name: editingParty.name, role: editingParty.role, clientId: editingParty.clientId, expectedRevision: selected.case.revision }); setEditingParty(null); await open(cid); setNotice('当事人已保存；partyId 不变') } catch (err) { if (err.payload?.code === 'revision_conflict') { setError('案件已被另一窗口修改'); await open(cid) } else throw err } }) } }, h('input', { 'aria-label': '当事人姓名', required: true, value: editingParty.name, style: control, onChange: (e) => setEditingParty({ ...editingParty, name: e.target.value }) }), h('select', { 'aria-label': '当事人角色', value: editingParty.role, style: control, onChange: (e) => setEditingParty({ ...editingParty, role: e.target.value }) }, PARTY_ROLES.map(([v, l]) => h('option', { key: v, value: v }, l))), h('input', { 'aria-label': '关联客户ID（可空）', placeholder: '关联客户ID（可空）', value: editingParty.clientId, style: control, onChange: (e) => setEditingParty({ ...editingParty, clientId: e.target.value }) }), h('button', { type: 'submit', style: control, disabled: busy }, '保存当事人'), button('取消编辑当事人', () => setEditingParty(null), busy)))) : h('p', { style: { color: color.muted } }, '暂无单独登记的当事人；委托人已保存在案件主档。')),
    tab === 'schedule' && h('div', null, h('p', { style: { color: color.muted } }, '按六类记录本案办案待办（动议/证据/期限跟踪/等待外部/会访/其他办案事项）；来源提取的候选先待确认，拟办不进真实期限/庭期统计。'), button('打开本案办案日程', () => navigateCaseLink('butler-deadlines', { caseId: cid, view: 'case-schedule' }), busy)),
    tab === 'evidence' && h(CaseEvidenceTab, p),
    tab === 'evidence' && h(React.Fragment, { key: 'brief-tools-' + cid }, h(BriefCorrection, { caseId: cid, api: caseRequest }), h(OpinionButton, { caseId: cid, api: caseRequest })),
    tab === 'interview' && h(InterviewsPanel, { key: cid, caseId: cid, api: caseRequest, button, evidence, activeThreadId, download: downloadContractFile }),
    tab === 'interview' && h(CaseInterviewFiles, { caseId: cid, owner: selected.case.owner }),
    tab === 'mail' && h(React.Fragment, { key: cid }, h(DiscussionPanel, { caseId: cid }), h(FaxPage, { caseId: cid }), h(ChatPage, { caseId: cid }), h(CaseMailPanel, { caseId: cid, owner: selected.case.owner })),
    tab === 'notes' && h(CaseNotesTab, p),
    tab === 'own-words' && h(OwnWordsPanel, { caseId: cid, caseTitle: selected.case.title, court: selected.case.court || '' }),
    tab === 'docket' && h(DocketWatchPanel, { caseId: cid, onChanged: () => open(cid) }),
    tab === 'syllogism' && h(SyllogismPanel, { caseId: cid, evidence, onAskAgent }),
    tab === 'folders' && h(CaseFoldersTree, { key: 'folders-' + cid, caseId: cid, expectedRevision: selected.case.revision, api: caseRequest, onChanged: () => open(cid), busy }),
    tab === 'archive' && h(CaseArchiveTab, { key: 'archive-' + cid, caseRow: selected.case, api: caseRequest, onChanged: () => open(cid), busy }),
    tab === 'contracts' && h(ContractsTab, { key: 'contracts', api: caseRequest, defaultCaseId: cid, busy }),
    tab === 'access' && h(CaseAccessPanel, { key: 'access-' + cid, caseId: cid, api: caseRequest }),
    tab === 'team' && h(TeamPanel, { key: 'team-' + cid, caseId: cid, api: caseRequest }))
}
