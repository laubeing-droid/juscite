// P04-W11：Playbook 客户端入口（PlaybookPage + 导出 PlaybookEditor / PlaybookRuleForm / RulebookDraftPanel 与纯函数）。
import React from 'react'
import {
  PlaybookRuleForm, PLAYBOOK_FORMATS, clauseUsageConflict, createPlaybookRule,
  describeSourceRefs, movePlaybookRule, playbooksApi, jbBtn, jbCard, jbHelp, jbInput,
} from './playbooks/rule-form.js'
import { PlaybookEditor, RulebookDraftPanel, usePlaybookAutosave } from './playbooks/editor.js'

const { createElement: h, useCallback, useEffect, useState } = React
const FINDING_BADGE = { not_applicable: '不适用', acceptable: '可接受', needs_review: '需复核', unacceptable: '不可接受', missing_required: '缺失必备', outside_scope: '超出范围' }
const FINDING_COLOR = { unacceptable: '#a13f3f', missing_required: '#92400e', needs_review: '#92400e', acceptable: '#277244', not_applicable: '#5f6368', outside_scope: '#5f6368' }

async function pollUntilDone(path) {
  for (;;) {
    const row = await playbooksApi(path)
    if (row.status !== 'running') return row
    await new Promise((r) => setTimeout(r, 800))
  }
}

function PlaybookImportAndRun({ documents, items, selected, busy, importForm, setImportForm, importJob, doImport, runForm, setRunForm, runJob, doRun }) {
  return h(React.Fragment, null,
    h('section', { 'aria-label': '导入指南编译', style: jbCard },
      h('h3', { style: { fontSize: 14, margin: '0 0 8px' } }, '导入指南编译'),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
        h('select', { value: importForm.documentId, style: { ...jbInput, maxWidth: 280 }, disabled: busy, onChange: (e) => setImportForm({ ...importForm, documentId: e.target.value }) },
          h('option', { value: '' }, '选择指南 DOCX（源段标记 P1/T2R3C1）'), documents.map((it) => h('option', { value: it.id, key: it.id }, it.title))),
        h('input', { value: importForm.revision, placeholder: '版本（默认最新）', 'aria-label': '指南版本', disabled: busy, style: { ...jbInput, width: 130 }, onChange: (e) => setImportForm({ ...importForm, revision: e.target.value }) }),
        h('input', { value: importForm.name, placeholder: '规则库名（可选）', 'aria-label': '规则库名', disabled: busy, style: { ...jbInput, width: 180 }, onChange: (e) => setImportForm({ ...importForm, name: e.target.value }) }),
        h('button', { style: jbBtn, disabled: busy || !importForm.documentId, onClick: () => doImport(false) }, '编译为新规则库'),
        selected && selected.canManageAccess && h('button', { style: jbBtn, disabled: busy || !importForm.documentId, onClick: () => doImport(selected.id) }, `替换「${selected.name}」内容`)),
      importJob && h('p', { style: jbHelp }, `导入 ${importJob.id} 进行中：${importJob.stage}…`)),
    h('section', { 'aria-label': '运行审查', style: jbCard },
      h('h3', { style: { fontSize: 14, margin: '0 0 8px' } }, '运行审查'),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
        h('select', { value: runForm.playbookId, style: { ...jbInput, maxWidth: 220 }, disabled: busy, onChange: (e) => setRunForm({ ...runForm, playbookId: e.target.value }) },
          h('option', { value: '' }, '选择规则库'), items.map((it) => h('option', { value: it.id, key: it.id }, `${it.name} · V${it.revision}`))),
        h('select', { value: runForm.documentId, style: { ...jbInput, maxWidth: 220 }, disabled: busy, onChange: (e) => setRunForm({ ...runForm, documentId: e.target.value }) },
          h('option', { value: '' }, '选择目标文书'), documents.map((it) => h('option', { value: it.id, key: it.id }, it.title))),
        h('select', { value: runForm.reviewMode, disabled: busy, style: { ...jbInput, width: 120 }, onChange: (e) => setRunForm({ ...runForm, reviewMode: e.target.value }) }, h('option', { value: 'strict' }, 'strict'), h('option', { value: 'permissive' }, 'permissive')),
        h('select', { value: runForm.reviewScope, disabled: busy, style: { ...jbInput, width: 120 }, onChange: (e) => setRunForm({ ...runForm, reviewScope: e.target.value }) }, h('option', { value: 'full' }, 'full'), h('option', { value: 'issues' }, 'issues-only')),
        h('button', { style: jbBtn, disabled: busy || !runForm.playbookId || !runForm.documentId, onClick: doRun }, '发起审查')),
      runJob && h('p', { style: jbHelp }, `审查 ${runJob.id} 状态：${runJob.status}…`)))
}

function PlaybookRunsHistory({ runs }) {
  if (!runs.length) return null
  return h('section', { 'aria-label': '审查历史', style: jbCard },
    h('h3', { style: { fontSize: 14, margin: '0 0 8px' } }, '审查历史'),
    runs.map((run) => h('article', { key: run.id, className: 'jd-change' },
      h('div', { className: 'jd-change-meta' }, h('strong', null, `${run.reviewScope} · ${run.reviewMode}`), h('span', null, `${run.status}${run.editedRevision ? ` · V${run.editedRevision}` : ''}`)),
      run.error && h('p', null, run.error), run.summary && h('p', null, run.summary),
      run.findings.map((f) => h('div', { key: f.id, style: { borderTop: '1px solid var(--ds-border,#dadce0)', paddingTop: 6, marginTop: 6 } },
        h('strong', { style: { color: FINDING_COLOR[f.status] || undefined } }, `${FINDING_BADGE[f.status] || f.status} · ${f.ruleName}`),
        f.location && h('div', { className: 'jd-change-loc' }, f.location), f.quote && h('p', null, '引文：', f.quote),
        h('p', null, f.analysis), f.suggestedText && h('p', null, '建议：', f.suggestedText), f.insertAfter && h('p', null, '插入位置（其后）：', f.insertAfter),
        f.edit && h('p', { style: jbHelp }, `原生修订 changeIds：${(f.edit.changeIds || []).join('、') || '（未写入）'} · ${f.edit.status || ''}`))))))
}

function PlaybookListSection({ items, selected, busy, autosave, setSelected, setRuns }) {
  const statusText = autosave.status === 'idle' ? '空闲' : autosave.status === 'saving' ? '保存中' : autosave.status === 'saved' ? '已保存' : '失败'
  return h('section', { 'aria-label': '规则库列表', style: jbCard },
    h('h3', { style: { fontSize: 14, margin: '0 0 8px' } }, '规则库 ', h('span', { style: jbHelp }, `共 ${items.length}`)),
    !items.length && h('p', { className: 'jd-muted' }, '还没有规则库。先导入指南编译，或用规则簿生成起草。'),
    h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
      h('button', { style: jbBtn, disabled: !selected || busy, onClick: () => { setSelected(null); autosave.cancel(selected?.id) } }, '关闭编辑器'),
      selected && h('button', { style: jbBtn, disabled: busy, onClick: async () => { try { await autosave.flush() } catch {} } }, `保存（autosave ${statusText}）`)),
    h('ul', { style: { listStyle: 'none', padding: 0, margin: 0 } }, items.map((item) => h('li', { key: item.id, style: { padding: '6px 0', borderBottom: '1px solid var(--ds-border,#dadce0)', cursor: 'pointer', fontWeight: selected?.id === item.id ? 700 : 400 }, onClick: () => { autosave.flush(); setSelected(item); setRuns([]) } },
      `${item.name} · V${item.revision} · ${item.kind === 'rulebook' ? '规则簿' : '指南编译'} · ${item.role}${item.canEdit ? '（可编辑）' : '（只读）'}`,
      h('span', { style: jbHelp }, ` 规则 ${(item.content?.rules || []).length}，主题 ${(item.content?.topics || []).length}，来源 ${item.sourceDocumentId ? `doc ${item.sourceDocumentId}@${item.sourceRevision}` : item.source || '手动'}`)))))
}

function usePlaybookPageActions({ importForm, runForm, refresh, setBusy, setError, setNotice, setImportJob, setSelected, setItems, setRunJob, setRuns }) {
  const doImport = async (replaceId) => {
    setBusy(true); setError(''); setNotice('')
    try {
      const started = await playbooksApi('playbooks/import-compile', { documentId: importForm.documentId, ...(importForm.revision !== '' ? { revision: Number(importForm.revision) } : {}), ...(importForm.name.trim() ? { name: importForm.name.trim() } : {}), ...(replaceId ? { playbookId: replaceId } : {}) })
      setImportJob(started.import)
      const finished = await pollUntilDone('playbooks/import?id=' + encodeURIComponent(started.import.id))
      setImportJob(finished)
      if (finished.status === 'completed') {
        setNotice(finished.error ? `导入完成但有提示：${finished.error}` : `编译完成：${started.playbook?.name || finished.name || ''}`)
        if (started.playbook) { setSelected(started.playbook); setItems(await refresh()) }
      } else setError(`导入失败（${finished.stage}）：${finished.error || '未知原因'}；未发布任何规则。`)
      setImportJob(null)
    } catch (f) { setError(f.message) } finally { setBusy(false) }
  }
  const doRun = async () => {
    setBusy(true); setError(''); setNotice('')
    try {
      const run = await playbooksApi('playbooks/run', runForm)
      setRunJob(run)
      const finished = await pollUntilDone('playbooks/status?runId=' + encodeURIComponent(run.id))
      setRunJob(finished)
      setNotice(finished.status === 'completed' ? `审查完成：${finished.findings.length} 条发现${finished.editedRevision ? `，原生修订已写入 V${finished.editedRevision}（接受/拒绝走文书起草页修订区）` : '，未写文书'}` : `审查${finished.status}：${finished.error || ''}`)
      setRuns((await playbooksApi('playbooks/runs?playbookId=' + encodeURIComponent(runForm.playbookId))).items)
    } catch (f) { setError(f.message) } finally { setBusy(false) }
  }
  return { doImport, doRun }
}

function PlaybookPage() {
  const [items, setItems] = useState([]), [documents, setDocuments] = useState([]), [selected, setSelected] = useState(null)
  const [notice, setNotice] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [importForm, setImportForm] = useState({ documentId: '', revision: '', name: '' }), [importJob, setImportJob] = useState(null)
  const [runForm, setRunForm] = useState({ playbookId: '', documentId: '', reviewMode: 'strict', reviewScope: 'full' }), [runJob, setRunJob] = useState(null)
  const [runs, setRuns] = useState([]), [showRulebook, setShowRulebook] = useState(false)
  const autosave = usePlaybookAutosave((saved) => {
    setSelected((cur) => (cur && cur.id === saved.id ? saved : cur))
    setItems((cur) => cur.map((it) => (it.id === saved.id ? saved : it)))
  })
  const refresh = useCallback(async () => {
    const [list, docs] = await Promise.all([playbooksApi('playbooks/list'), playbooksApi('documents')])
    setItems(list); setDocuments((docs.documents || []).filter((it) => /\.docx$/i.test(it.attachment_path || it.title || '') || it.docx_available))
    return list
  }, [])
  useEffect(() => { refresh().catch((f) => setError(f.message)) }, [refresh])
  const { doImport, doRun } = usePlaybookPageActions({ importForm, runForm, refresh, setBusy, setError, setNotice, setImportJob, setSelected, setItems, setRunJob, setRuns })
  const editing = selected && selected.canEdit && !busy
  const changeContent = (next) => setSelected((cur) => { if (!cur) return cur; autosave.schedule({ id: cur.id, content: next, expectedRevision: cur.revision }); return { ...cur, content: next } })
  return h('div', { className: 'jd-page', 'data-playbook-page': true },
    h('header', { className: 'jd-header' }, h('div', null, h('h1', null, '规则库（Playbook）'), h('p', { className: 'jd-muted' }, '导入中文审查指南编译为结构化规则；对文书发起逐规则审查；无指南时从样例文档生成规则簿。跨人分享未配置远端协作，仅本机可用。')),
      h('div', { className: 'jd-actions' }, h('button', { style: jbBtn, onClick: () => setShowRulebook((c) => !c) }, showRulebook ? '收起规则簿生成' : '规则簿生成'))),
    error && h('p', { className: 'jd-error', role: 'alert' }, error), notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
    showRulebook && h(RulebookDraftPanel, { documents, onSaved: () => refresh().catch(() => {}) }),
    h(PlaybookImportAndRun, { documents, items, selected, busy, importForm, setImportForm, importJob, doImport, runForm, setRunForm, runJob, doRun }),
    h(PlaybookListSection, { items, selected, busy, autosave, setSelected, setRuns }),
    selected && h('section', { 'aria-label': '规则库编辑器', 'data-playbook-editor': true, style: jbCard },
      h('h3', { style: { fontSize: 14, margin: '0 0 8px' } }, `编辑：${selected.name} · V${selected.revision}`, h('span', { style: jbHelp }, selected.canEdit ? '（编辑中，autosave 串行保存）' : '（只读浏览）')),
      h(PlaybookEditor, { key: selected.id + ':' + selected.revision, content: selected.content, disabled: !editing, selectedRuleId: null, onSelectRule: () => {}, onChange: changeContent })),
    h(PlaybookRunsHistory, { runs }),
    h('p', { className: 'jd-muted', style: { marginTop: 12, fontSize: 12 } }, '规则导入成功不等于法律有效性已核；规则簿生成的列不构成现行法认证。'))
}

export { PlaybookPage, PlaybookEditor, PlaybookRuleForm, RulebookDraftPanel, movePlaybookRule, createPlaybookRule, describeSourceRefs, clauseUsageConflict, PLAYBOOK_FORMATS }
