/* Sub-sections for CaseApplication: form, list/trash table, conflicts, coverage, actions, closure fee. */
import { React, button, color, control, h, money, statusNames } from './shared-ui.js'
import { AttentionStrip } from './panel-group-03.js'
import { CASE_ACTION_ROUTES } from './panel-group-02.js'

export function CaseFormSection({ form, setForm, procedures, lawyerProfiles, busy, save, setConflictCheck, setError }) {
  const field = (label, key, type = 'text', required = false) => h('label', { style: { display: 'grid', gap: 5 } },
    h('span', null, label, required ? ' *' : ''),
    h('input', { type, required, value: form[key] || '', style: control, onChange: (e) => { if (key === 'opponent') { setConflictCheck(null); setError('') } setForm({ ...form, [key]: e.target.value, ...(key === 'opponent' ? { conflictReviewed: false, conflictReason: '' } : {}) }) } }))
  const selectField = (label, key, values) => h('label', { style: { display: 'grid', gap: 5 } }, h('span', null, label),
    h('select', { 'aria-label': label, style: control, value: form[key], onChange: (e) => setForm({ ...form, [key]: e.target.value }) }, Object.entries(values).map(([value, text]) => h('option', { key: value, value }, text))))
  return h('form', { onSubmit: (e) => { e.preventDefault(); save() }, style: { maxWidth: 820 } },
    h('h2', { style: { fontSize: 17 } }, form.id ? '编辑案件' : '新建案件'),
    h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))', gap: 14 } },
      field('案名', 'title', 'text', true), field('委托人', 'party', 'text', true), field('案号', 'caseNo'), field('承办人', 'owner'),
      selectField('程序', 'case_type', procedures), field('程序代字', 'procedure_code'), field('案由', 'cause'), field('受理机关', 'court'), field('我方角色', 'our_role', 'text', true),
      field('对方主体', 'opponent'), field('标的额（元）', 'amount', 'text', true), field('约定案件代理费（元，可留空）', 'agency_fee'), field('收案日期', 'opened_on', 'date'),
      selectField('状态', 'case_status', statusNames), field('结案日期', 'closed_on', 'date'),
      h('label', { style: { display: 'grid', gap: 5 } }, '署名律师档案（不改委托人/对方主体）',
        h('select', { 'aria-label': '署名律师档案', style: control, value: form.profileId || '', onChange: (e) => { const p = lawyerProfiles.find((x) => x.id === e.target.value); setForm({ ...form, profileId: p ? p.id : '', profileSnapshot: p ? { profileId: p.id, revision: p.revision, name: p.name, role: p.role, firm: p.firm, license: p.license } : null }) } },
          h('option', { value: '' }, '未指定（保持手工填写）'),
          lawyerProfiles.map((p) => h('option', { key: p.id, value: p.id }, `${p.name}（${p.role}${p.license ? ' · ' + p.license : ''}）`))))),
    h('p', { style: { color: color.muted, lineHeight: 1.7 } }, '标的额需人工确认，非财产标的请明确填0。草稿可保留其余未齐信息。标记在办前进行冲突检查；23个工作节点用于安排工作，期限须结合具体材料和适用规则另行确认。'),
    h('label', { style: { display: 'block', margin: '12px 0' } }, h('input', { type: 'checkbox', checked: form.conflictReviewed, onChange: (e) => setForm({ ...form, conflictReviewed: e.target.checked }) }), ' 我已对命中线索完成专业复核，允许收案'),
    form.conflictReviewed && h('label', { style: { display: 'grid', gap: 5, marginBottom: 14 } }, '专业复核理由', h('textarea', { value: form.conflictReason, style: control, required: true, onChange: (e) => setForm({ ...form, conflictReason: e.target.value }) })),
    !form.id && h('label', { style: { display: 'grid', gap: 5, marginBottom: 14 } }, '首条办案笔记（可选；填写后本表单按组合建档一次建齐标题、两方与首条笔记）', h('textarea', { 'aria-label': '首条办案笔记', value: form.firstNote, style: { ...control, minHeight: 70 }, onChange: (e) => setForm({ ...form, firstNote: e.target.value }) })),
    h('div', { style: { display: 'flex', gap: 8 } }, h('button', { type: 'submit', style: control, disabled: busy }, busy ? '保存中…' : '保存案件'), button('取消', () => { setForm(null); setConflictCheck(null); setError('') }, busy)))
}

export function CaseListSection({ rows, visible, procedures, filters, setFilters, applied, filterCases, courtFilter, setCourtFilter, roleFilter, setRoleFilter, query, setQuery, status, setStatus, trashMode, setTrashMode, trashRows, setTrashRows, page, setPage, listTotal, totalPages, selected, listSeq, busy, run, open, refresh, caseRequest, onNavigateApplication, setError, setNotice }) {
  const th = (text) => h('th', { key: text, style: { textAlign: 'left', padding: 10, color: color.muted, fontWeight: 500, borderBottom: `1px solid ${color.border}` } }, text)
  const td = (content, props = {}) => h('td', { style: { padding: 10, borderBottom: `1px solid ${color.border}` }, ...props }, content)
  return h(React.Fragment, null,
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 } },
      ...Object.entries({ created: '按创建时间', updated: '按更新时间' }).map(([sort, label]) => button(label + (filters.sort === sort ? (filters.order === 'asc' ? ' ↑' : ' ↓') : ''), () => setFilters({ ...filters, sort, order: filters.sort === sort && filters.order === 'desc' ? 'asc' : 'desc' }), busy, { key: sort })),
      (applied?.dueWindow || applied?.month) && button('清除筛选 · ' + (applied.month ? applied.month + (applied.monthField === 'closed' ? '结案' : '新收') : ({ all: '关注节点', overdue: '逾期', today: '今日', next7: '七日内', none: '无日期' })[applied.dueWindow]), () => filterCases({}), busy),
      h('input', { 'aria-label': '按受诉法院精确筛选', placeholder: '受诉法院（精确）', value: courtFilter, onChange: (e) => setCourtFilter(e.target.value), style: control }),
      h('input', { 'aria-label': '按我方角色精确筛选', placeholder: '我方角色（精确）', value: roleFilter, onChange: (e) => setRoleFilter(e.target.value), style: control }),
      (courtFilter || roleFilter) && button('清除法院与角色筛选', () => { setCourtFilter(''); setRoleFilter('') }, busy),
      h('input', { 'aria-label': '搜索案件', placeholder: '搜索案名、案号、当事人、机关', value: query, onChange: (e) => setQuery(e.target.value), style: { ...control, flex: '1 1 230px' } }),
      h('select', { 'aria-label': '案件状态', style: control, value: status, onChange: (e) => setStatus(e.target.value) }, h('option', { value: '' }, '全部状态'), Object.entries(statusNames).map(([k, l]) => h('option', { key: k, value: k }, l))),
      button('回收站', () => run(async () => { const v = await caseRequest('/cases/trash'); setTrashRows(v.cases); setError(''); setNotice('') }), busy, { 'data-open-trash': true, 'aria-label': '打开回收站' }),
      h('label', { 'data-trash-toggle': true, style: { display: 'inline-flex', gap: 6, alignItems: 'center' } }, h('input', { type: 'checkbox', checked: trashMode, onChange: (e) => { setTrashMode(e.target.checked); setPage(1); setTrashRows(null); setError(''); setNotice('') } }), '回收站')),
    !trashRows && h(AttentionStrip, { key: (selected?.case.id || 'all') + filters.asOf + listSeq.current, caseId: selected?.case.id, asOf: filters.asOf, busy, onFilter: filterCases, onJump: (row) => { if (row.kind === 'node') run(() => open(row.caseId, row.id)); else if (!onNavigateApplication?.(row.kind === 'deadline' ? 'butler-deadlines' : 'hearing-calendar', { caseId: row.caseId, sourceId: row.id })) setError('来源入口不可用') } }),
    trashRows === null ? h(React.Fragment, null,
      h('div', { style: { overflowX: 'auto' } }, h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
        h('thead', null, h('tr', null, ['案名 / 案号', '委托人', '程序 / 机关', '标的额（元）', '命中节点', '状态', '操作'].map(th))),
        h('tbody', null, visible.map((r) => h('tr', { key: r.id }, td(h('div', null, h('strong', { style: { fontWeight: 500 } }, r.title), r.accessRole && h('span', { 'data-case-access-badge': r.accessRole, style: { marginLeft: 6, fontSize: 11, padding: '1px 6px', borderRadius: 4, border: '1px solid var(--ds-border)', color: color.muted } }, r.accessInherited ? '继承' : r.accessRole), h('div', { style: { color: color.muted, marginTop: 4 } }, r.caseNo || '尚无案号'))), td(r.party || '待补充'), td(h('div', null, procedures[r.case_type] || '待确认程序', h('div', { style: { color: color.muted } }, r.court))), td(money(r.amount_cents)), td(r.attentionCount), td(statusNames[r.case_status] || '待确认'), td(button('打开', () => run(() => open(r.id)), busy))))))),
      h('div', { 'data-cases-pagination': true, style: { display: 'flex', gap: 8, alignItems: 'center', margin: '10px 0' } },
        button('上一页', () => setPage((p) => Math.max(1, p - 1)), busy || page <= 1, { 'data-page-prev': true }),
        h('span', { 'data-page-info': true }, `页 ${page}／共 ${totalPages} 页（${listTotal} 件）`),
        button('下一页', () => setPage((p) => p + 1), busy || page >= totalPages, { 'data-page-next': true })),
      visible.length === 0 && h('p', { style: { padding: '28px 0', color: color.muted } }, rows.length ? '没有符合条件的案件，调整筛选后重试。' : '还没有案件。点击“新建案件”建立第一份案卷。'))
      : h('div', { 'data-trash-view': true },
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 } }, button('返回案件列表', () => setTrashRows(null), busy), h('span', { style: { color: color.muted } }, `回收站 ${trashRows.length} 件（恢复回原状态；彻底删除需先解除来件/案源等关联）`)),
        trashRows.length ? h('div', { style: { overflowX: 'auto' } }, h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
          h('thead', null, h('tr', null, ['案名', '删除日期', '删除前状态', '操作'].map(th))),
          h('tbody', null, trashRows.map((row) => h('tr', { key: row.id }, td(h('div', null, h('strong', { style: { fontWeight: 500 } }, row.title), h('div', { style: { color: color.muted, marginTop: 4 } }, row.id))), td(row.deleted_at || ''), td(statusNames[row.deleted_from_status] || row.deleted_from_status || '待确认'), td(h('div', { style: { display: 'flex', gap: 8 } },
            button('恢复', () => run(async () => { await caseRequest('/cases/restore', { id: row.id, expectedRevision: row.revision }); setTrashRows(null); await refresh(); setNotice('案件已从回收站恢复') }), busy),
            button('彻底删除', () => run(async () => { await caseRequest('/cases/purge', { id: row.id }); setTrashRows((rs) => rs.filter((it) => it.id !== row.id)); setNotice('案件已彻底删除') }), busy)))))))) : h('p', { style: { padding: '28px 0', color: color.muted } }, '回收站是空的。')))
}

export function CaseConflictsAndCoverage({ selected, conflictOpenId, setConflictOpenId, conflictDetail, setConflictDetail, coverage, coverageForm, setCoverageForm, waiverOpen, setWaiverOpen, waiverText, setWaiverText, busy, run, open, caseRequest, onNavigateApplication, setError, setNotice }) {
  return h(React.Fragment, null,
    h('section', { 'data-case-conflicts': true, 'aria-label': '利冲', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 14, margin: '14px 0' } },
      h('h3', { style: { margin: '0 0 6px', fontSize: 14 } }, '利冲'),
      (selected.conflicts || []).length === 0 ? h('p', { style: { color: color.muted } }, '本案尚无利冲检索登记（未登记）') : h('ul', { style: { listStyle: 'none', margin: 0, padding: 0 } }, selected.conflicts.map((row) => h('li', { key: row.id, style: { padding: '8px 0', borderBottom: '1px solid var(--ds-border)' } },
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
          h('strong', null, row.queryName || '识别码检索'),
          h('span', { 'data-conflict-state': row.status === 'resolved' ? 'resolved' : 'open', style: { color: color.muted } }, row.status === 'resolved' ? '已记录处置' : '待核对'),
          button('查看详情', () => run(async () => { const v = await caseRequest('/conflicts/item?id=' + encodeURIComponent(row.id)); setConflictDetail(v.check); setConflictOpenId(conflictOpenId === row.id ? null : row.id) }), busy)),
        conflictOpenId === row.id && conflictDetail?.id === row.id && h('div', { style: { marginTop: 8 } },
          (conflictDetail.hitDetail?.hits || []).length ? h('ul', null, conflictDetail.hitDetail.hits.map((hit, idx) => hit.restricted ? h('li', { key: idx }, '受限命中 · ' + hit.classification + ' · ' + hit.matchedField) : h('li', { key: (hit.sourceId || hit.name) + idx, style: { margin: '4px 0' } }, `${hit.name} · ${({ BLOCKING: '重点规避', HIGH: '高风险', MEDIUM: '需核实', LOW: '一般提示' })[hit.severity] || hit.severity} · ${hit.reason || ''}${hit.caseTitle ? ' · 命中案件：' + hit.caseTitle : ''}`))) : h('p', { style: { color: color.muted } }, '本次检索未命中已登记的冲突线索。'),
          conflictDetail.hitDetail?.review && h('div', { style: { marginTop: 6 } }, h('p', null, '处置结论：' + ({ SAME_SUBJECT: '判断为同一主体，需处理风险', DIFFERENT: '判断为不同主体，记录依据', NEED_INFO: '资料不足，继续核实' }[conflictDetail.hitDetail.review.conclusion] || conflictDetail.hitDetail.review.conclusion)), h('p', null, conflictDetail.hitDetail.review.note), h('p', { style: { color: color.muted } }, '审阅署名：' + conflictDetail.hitDetail.review.reviewer)))))),
      h('div', { style: { marginTop: 10 } }, button('发起检索', () => { if (!onNavigateApplication?.('case-parties', { caseId: selected.case.id })) setError('利冲检索入口暂不可用，请刷新应用入口。') }, busy, { 'data-open-conflict-search': true }))),
    h('section', { 'data-case-coverage': true, 'aria-label': '日程复查', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 14, margin: '14px 0' } },
      h('h3', { style: { margin: '0 0 6px', fontSize: 14 } }, '日程复查'),
      !coverage ? h('p', { style: { color: color.muted } }, '正在读取日程覆盖…') :
        coverage.unavailable ? h('p', { role: 'note', style: { color: color.danger } }, 'schedule 读面不可达（coverage unavailable），本次不判缺失：' + (coverage.reason || '')) :
          h(React.Fragment, null,
            h('p', { style: { color: color.muted } }, `开放登记：期限 ${coverage.open.deadline} · 庭期 ${coverage.open.hearing} · 日程/复查 ${coverage.open.review}。基础缺口=在办案无任何下一次开放日程/复查；声明要求缺口按人工声明另列；不从 23 节点名字自动算期限。`),
            coverage.reviewWaiverReason ? h('p', { 'data-coverage-waiver': true }, '不适用声明：' + coverage.reviewWaiverReason) : null,
            coverage.missing.length ? h('ul', { 'data-coverage-missing': true }, coverage.missing.map((gap) => h('li', { key: gap.kind }, ({ review: '日程/复查', hearing: '庭期', deadline: '期限' })[gap.kind] + (gap.declared ? ' · 声明应有，当前无开放登记（要求缺口）' : ' · 基础缺口（待核安排，非违法缺期）')))) : h('p', { style: { color: color.muted } }, '当前无待核缺口；归档/已结案/明确不适用案件不报缺失。'),
            h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 } },
              button('声明应有复查/庭期/期限', () => { setCoverageForm({ review: coverage.declaredKinds.includes('review'), hearing: coverage.declaredKinds.includes('hearing'), deadline: coverage.declaredKinds.includes('deadline') }); setWaiverOpen(false) }, busy, { 'data-coverage-declare': true }),
              button('声明不适用', () => { setWaiverOpen(true); setCoverageForm(null) }, busy, { 'data-coverage-waiver-open': true }),
              (coverageForm || waiverOpen) && button('取消声明编辑', () => { setCoverageForm(null); setWaiverOpen(false) }, busy)),
            coverageForm && h('form', { 'aria-label': '声明应有节点', onSubmit: (e) => { e.preventDefault(); run(async () => { const kinds = ['review', 'hearing', 'deadline'].filter((k) => coverageForm[k]); const r = await caseRequest('/workbench/save', { ...selected.case, required_event_kinds: kinds.join(','), expectedRevision: selected.case.revision }); await open(r.case.id); setCoverageForm(null); setNotice('声明已保存；下次巡检按声明 kind 另列要求缺口。') }) } },
              ['review', 'hearing', 'deadline'].map((k) => h('label', { key: k, style: { display: 'inline-flex', gap: 6, alignItems: 'center', marginRight: 12 } }, h('input', { type: 'checkbox', checked: coverageForm[k], onChange: (e) => setCoverageForm({ ...coverageForm, [k]: e.target.checked }) }), ({ review: '复查/日程', hearing: '庭期', deadline: '期限' })[k] + '（人工声明，非自动推算）')),
              h('div', { style: { marginTop: 8 } }, h('button', { type: 'submit', style: control, disabled: busy }, '保存声明'))),
            waiverOpen && h('form', { 'aria-label': '声明不适用', onSubmit: (e) => { e.preventDefault(); run(async () => { if (!waiverText.trim()) throw new Error('请填写不适用理由（如实记录，不判违法缺期）'); const r = await caseRequest('/workbench/save', { ...selected.case, review_waiver_reason: waiverText, expectedRevision: selected.case.revision }); await open(r.case.id); setWaiverOpen(false); setWaiverText(''); setNotice('不适用声明已保存；本案日程/复查基础缺口不再外显。') }) } },
              h('textarea', { required: true, 'aria-label': '不适用理由', value: waiverText, style: { ...control, minHeight: 60, width: '100%' }, onChange: (e) => setWaiverText(e.target.value) }),
              h('div', { style: { marginTop: 8 } }, h('button', { type: 'submit', style: control, disabled: busy }, '保存不适用声明'))))))
}

export function CaseActionsStrip({ selected, busy, memoryBindBusy, memoryBindNotice, bindMemoryForSession, onNavigateApplication, setError, setNotice }) {
  return h('section', { 'aria-label': '同案动作', 'data-case-actions': true, style: { display: 'flex', flexWrap: 'wrap', gap: 8, margin: '10px 0 4px' } },
    h('strong', { style: { width: '100%', fontSize: 13 } }, '同案动作'),
    CASE_ACTION_ROUTES.map(([key, label, page, ready]) => button(label, () => {
      if (!ready) { setNotice(`${label}动作尚未就绪：由本组后续施工包接线，当前不可用。`); return }
      if (!onNavigateApplication?.(page, { caseId: selected.case.id, ...(key === 'files' ? { view: 'evidence' } : {}) })) setError(`${label}入口暂不可用，请刷新应用入口。`)
      else setNotice(`${label}已打开（案卷目标 ${selected.case.id}）。`)
    }, busy, { key, 'data-case-action': key, 'data-case-action-ready': ready ? 'true' : 'false', 'aria-label': '同案动作 ' + label })),
    button('本案日程', () => {
      if (onNavigateApplication?.('hearing-calendar', { caseId: selected.case.id })) { setNotice('已打开本案庭期日历（案卷目标 ' + selected.case.id + '）。'); return }
      if (onNavigateApplication?.('butler-deadlines', { caseId: selected.case.id, view: 'case-schedule' })) { setNotice('已打开本案办案日程（案卷目标 ' + selected.case.id + '）。'); return }
      setError('本案日程入口暂不可用，请刷新应用入口。')
    }, busy, { key: 'case-schedule-entry', 'data-case-action': 'case-schedule', 'aria-label': '同案动作 本案日程' }),
    button('办案日程', () => {
      if (onNavigateApplication?.('butler-deadlines', { caseId: selected.case.id, view: 'case-schedule' })) { setNotice('已打开本案办案日程（案卷目标 ' + selected.case.id + '）。'); return }
      setError('办案日程入口暂不可用，请刷新应用入口。')
    }, busy, { key: 'case-schedule-deadlines-entry', 'data-case-action': 'case-schedule-deadlines', 'aria-label': '同案动作 办案日程' }),
    [['timeline', '时间线'], ['relation_graph', '关系图'], ['charts', '图表与导出']].map(([view, label]) => button(label, () => {
      if (onNavigateApplication?.('case-visualization', { caseId: selected.case.id, view })) { setNotice(`已打开本案${label}（案卷目标 ${selected.case.id}）。`); return }
      setError(`${label}入口暂不可用，请刷新应用入口。`)
    }, busy, { key: 'case-viz-' + view, 'data-case-action': 'viz-' + view, 'aria-label': '同案动作 ' + label })),
    h('span', { key: 'bind-memory-group', style: { display: 'inline-flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
      button('用于本会话', bindMemoryForSession, busy || memoryBindBusy, { key: 'bind-memory', 'data-case-action': 'bind-memory', 'aria-label': '同案动作 用于本会话' }),
      memoryBindNotice && h('span', { key: 'bind-memory-notice', role: 'status', 'data-memory-bind-notice': true, style: { color: color.muted, fontSize: 12 } }, memoryBindNotice + ' ',
        onNavigateApplication && button('打开记忆库', () => { if (!onNavigateApplication?.('memory-library')) setError('记忆库入口暂不可用，请刷新应用入口。') }, false, { key: 'open-memory-library', 'data-open-memory-library': true }))))
}
