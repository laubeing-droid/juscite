/* Extracted panel module: panel-group-15.js */
import { DueDiligenceTab } from './panel-group-16.js'
import { api, button, color, control, ddForm, ddInput, ddLine, ddSelect, ddSubmit, h, leadCell, primaryControl, useEffect, useState } from './shared-ui.js'

const LEAVE_BLANK = { employee_ref: '', work_location: '', policy_name: '', entitlement_source: '', entitlement_version: '', start_fact: '', normal_schedule: '', notes: '', unit_label: '主制度已用', unit_name: '', unit_quantity: '',
  c0_owner: '', c0_trigger_fact: '', c0_calendar_basis: '', c0_pause_rules: '', c0_citation: '', c1_owner: '', c1_trigger_fact: '', c1_calendar_basis: '', c1_pause_rules: '', c1_citation: '' }
const LEAVE_CLOCK_SPECS = [['c0_', 0, '并行 clock 1（申请复职窗——雇员义务）'], ['c1_', 1, '并行 clock 2（雇主义务——安置/复职）']]
const LEAVE_CLOCK_FIELDS = [['义务人', 'owner'], ['触发事实', 'trigger_fact'], ['日历或工作日', 'calendar_basis'], ['暂停补正规则', 'pause_rules'], ['引用', 'citation']]
function renderLeaveForm({ form, setForm, busy, saveEntry }) {
  const rowStyle = { display: 'flex', flexWrap: 'wrap', gap: 8 }
  const entryField = (label, key) => h('label', { key }, label, h('input', { required: !['notes', 'unit_name', 'unit_quantity'].includes(key), 'aria-label': label, value: form[key], onChange: (e) => setForm({ ...form, [key]: e.target.value }) }))
  const clockField = (prefix, index, label, key) => h('label', { key: prefix + key }, `${label}（clock ${index + 1}）`, h('input', { required: true, 'aria-label': `${label} clock${index + 1}`, value: form[prefix + key], onChange: (e) => setForm({ ...form, [prefix + key]: e.target.value }) }))
  return h('form', { 'aria-label': '登记休假', onSubmit: (e) => { e.preventDefault(); saveEntry() }, style: { display: 'grid', gap: 10, padding: 12, border: '1px solid var(--ds-border)' } },
    h('div', { style: rowStyle }, [['员工标识（稳定 ID/化名）', 'employee_ref'], ['工作地（决定适用规则）', 'work_location'], ['制度名称', 'policy_name'], ['entitlement 来源（引用）', 'entitlement_source'], ['entitlement 来源版本', 'entitlement_version'], ['起算事实', 'start_fact'], ['实际正常排班（如 30h/周）', 'normal_schedule']].map(([l, k]) => entryField(l, k))),
    h('div', { style: rowStyle }, [['已用额度标签', 'unit_label'], ['计量单位（小时/天/周）', 'unit_name'], ['已用数量', 'unit_quantity'], ['备注（HRIS 断链时明告覆盖范围）', 'notes']].map(([l, k]) => entryField(l, k))),
    LEAVE_CLOCK_SPECS.map(([prefix, idx, title]) => h('fieldset', { key: prefix, style: { border: '1px solid var(--ds-border)', padding: 10 } }, h('legend', null, title),
      h('div', { style: rowStyle }, LEAVE_CLOCK_FIELDS.map(([l, k]) => clockField(prefix, idx, l, k))))),
    h('div', { style: { display: 'flex', gap: 8 } }, h('button', { type: 'submit', style: control, disabled: busy }, '保存休假登记'), button('取消登记', () => setForm(null), busy)))
}
export function LeaveRegisterPanel({ projectId }) {
    const [data, setData] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [form, setForm] = useState(null)
    const run = async (fn) => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const load = async () => { setData(await api('/leave?matterId=' + encodeURIComponent(projectId || ''))) }
    useEffect(() => { run(async () => { await load() }) }, [projectId])
    const saveEntry = () => run(async () => {
      await api('/leave/save', { matter_id: projectId || '', employee_ref: form.employee_ref, work_location: form.work_location, policy_name: form.policy_name,
        entitlement_source: form.entitlement_source, entitlement_version: form.entitlement_version, start_fact: form.start_fact, normal_schedule: form.normal_schedule, notes: form.notes,
        used_units: [{ label: form.unit_label, unit: form.unit_name, quantity: form.unit_quantity }],
        parallel_clocks: ['c0_', 'c1_'].map((p) => ({ owner: form[p + 'owner'], trigger_fact: form[p + 'trigger_fact'], calendar_basis: form[p + 'calendar_basis'], pause_rules: form[p + 'pause_rules'], citation: form[p + 'citation'], status: 'open' })) })
      setForm(null); await load(); setNotice('休假登记已保存；两个并行 clock 分列（申请复职窗与雇主义务不混同一due）；提醒只在明确创建后存在。')
    })
    const remind = (entry, index) => run(async () => { const result = await api('/leave/remind', { id: entry.id, clockIndex: index, expectedRevision: entry.revision }); await load(); setNotice(result.partial?.task || ('已创建原生日程待办，任务 ID：' + result.task.id + '（业务已办状态未改动）。')) })
    const markDone = (entry, index) => run(async () => { await api('/leave/clocks/state', { id: entry.id, clockIndex: index, status: 'met', expectedRevision: entry.revision }); await load(); setNotice('clock 已标记 met（人核）。') })
    return h('section', { 'data-leave-register': true, style: { borderTop: '1px solid var(--ds-border)', paddingTop: 20, marginTop: 28 } },
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' } },
        h('h2', null, '休假登记'),
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
          data ? h('span', { style: { color: color.muted } }, `分母 ${data.decisionPoints.total} 条登记 / ${data.decisionPoints.clockTotal} 个 clock，需行动 ${data.decisionPoints.open} 条（不隐藏分母）`) : null,
          button('登记休假', () => setForm({ ...LEAVE_BLANK }), busy, { 'data-leave-new': true }))),
      h('p', { style: { color: color.muted } }, '方法资产：leave-tracker（真实排班/并行时钟/研究规则）。资格与期限全部人工登记，不从 40 小时或默认法表推算；无规则来源的新法域期限按登记显示 unknown；周期执行不自动发解雇/拒绝休假/HR 消息。'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error), notice && h('p', { role: 'status' }, notice),
      form ? renderLeaveForm({ form, setForm, busy, saveEntry }) : null,
      data?.records.length ? data.records.map((entry) => h('article', { key: entry.id, 'data-leave-entry': entry.id, style: { borderBottom: '1px solid var(--ds-border)', padding: '12px 0' } },
        h('strong', null, entry.employee_ref), h('span', { style: { color: color.muted } }, ` · ${entry.work_location} · ${entry.policy_name} · 排班 ${entry.normal_schedule} · entitlement ${entry.entitlement_source}（${entry.entitlement_version || '版本未登记'}） · 登记更新 ${entry.last_updated_at || '未登记'}`),
        entry.used_units.map((unit, index) => h('p', { key: index, style: { color: color.muted, margin: '4px 0' } }, `已用额度：${unit.label} ${unit.quantity || '未登记'} ${unit.unit || '（单位按登记）'}`)),
        entry.notes ? h('p', { style: { color: color.muted } }, '备注：' + entry.notes) : null,
        h('ul', null, entry.parallel_clocks.map((clock, index) => h('li', { key: index, 'data-leave-clock': index, style: clock.status === 'open' ? { color: color.danger } : { color: color.muted } },
          h('strong', null, ({ open: '需行动', met: '已处理', unknown: 'unknown（无规则来源，不自动推算）' })[clock.status] || clock.status),
          ` · 义务人 ${clock.owner} · 触发事实 ${clock.trigger_fact} · ${clock.calendar_basis} · 暂停/补正 ${clock.pause_rules} · 引用 ${clock.citation}`,
          clock.task_id ? h('span', null, ` · 提醒任务 ${clock.task_id}`) : null,
          clock.task_error ? h('span', { style: { color: color.danger } }, ' · ' + clock.task_error) : null,
          h('span', null, ' '),
          clock.status === 'open' ? button('创建提醒', () => remind(entry, index), busy, { 'data-leave-remind': index }) : null,
          clock.status === 'open' ? button('标记已处理', () => markDone(entry, index), busy) : null)))))
        : h('p', { style: { color: color.muted } }, '本顾问事项暂无休假登记；登记后逐 clock 显示义务人/触发事实/暂停规则/引用。'))
  }
export async function loadCatalogModels() {
    const request = window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest
    if (typeof request !== 'function') return []
    const response = await request('/v1/runtime/models', 'GET')
    if (!response || !response.ok) return []
    let data = {}
    try { data = JSON.parse(response.body || '{}') } catch { return [] }
    const ids = []
    const add = id => { if (typeof id === 'string' && id.trim() && !ids.includes(id.trim())) ids.push(id.trim()) }
    for (const key of ['primary', 'pro', 'flash']) add(data.catalog?.[key])
    for (const entry of data.catalog?.entries || []) add(entry)
    for (const provider of data.providers || []) for (const item of provider.models || []) add(typeof item === 'string' ? item : item?.modelID ?? item?.id)
    return ids
  }
const EXEC_PHASES = [['prompt_asset', '提示资产'], ['objection', '异议'], ['compliance', '合规'], ['settlement', '和解']]
const EXEC_COLUMNS = [['materials', '引用材料：', 'm'], ['adjudicated', '裁判认定：', 'a'], ['counsel', '律师判断：', 'c']]
function renderExecPhase({ run, phase, label, busy, runOne }) {
  const entry = run?.phase?.[phase], nextPhase = EXEC_PHASES.find(([key]) => !run?.phase?.[key])?.[0]
  return h('div', { key: phase, 'data-exec-phase': phase, style: { border: '1px solid ' + color.border, padding: 8, marginBottom: 8 } },
    h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
      h('strong', null, label), h('span', { style: { color: color.muted } }, entry?.status || '未执行'),
      !entry && nextPhase === phase && button('运行' + label, () => runOne(phase), busy || run?.stale || run?.status === 'published')),
    entry?.status === 'completed' && h('div', null,
      EXEC_COLUMNS.map(([col, title, prefix]) => h('div', { key: col }, h('span', { 'data-exec-column': col }, title), (entry.columns?.[col] || []).map((line, i) => h('p', { key: prefix + i, style: { margin: '2px 0' } }, line)))),
      String(entry.markedText || '').split(/\r?\n/).some(line => line.includes('待核')) && h('p', { 'data-exec-pending': true, style: { background: '#fef3c7', padding: 4 } }, '含未核法条/豁免事项：已逐行标「待核」')),
    entry?.status === 'failed' && h('p', { style: { color: color.danger } }, (entry.error?.code || '') + ' · ' + (entry.error?.message || '')))
}
const renderExecRunSection = ({ run, staleInfo, report, busy, runOne, publish, showReport }) => h('section', { 'aria-label': '编排阶段', 'data-exec-run': run.id },
  h('h4', null, `编排 ${run.id} · ${run.stance === 'debtor' ? '被执行人（防御立场）' : run.stance === 'creditor' ? '申请执行人（可执行线索）' : '立场待确认'} · ${run.status}${run.stale ? ' · 已失效（stale）' : ''}`),
  run.stance === 'debtor' && h('p', { 'data-exec-defense': true, style: { padding: 6, background: '#fef3c7' } }, '本报告服务防御立场'),
  staleInfo?.stale && h('div', { 'data-exec-stale': true, role: 'alert', style: { color: color.danger, padding: 6, border: '1px solid ' + color.danger } },
    h('strong', null, '已失效（stale）'), h('span', null, '：' + (staleInfo.reasons || []).join('；') + '（旧报告只读可查，不充当前报告）')),
  EXEC_PHASES.map(([phase, label]) => renderExecPhase({ run, phase, label, busy, runOne })),
  h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 } },
    button('发布报告', publish, busy || run.stale || (['active', 'partial'].includes(run.status) && !EXEC_PHASES.every(([k]) => run.phase?.[k]?.status === 'completed'))),
    button('查看报告', showReport, busy)),
  report && h('section', { 'aria-label': '执行立场报告', 'data-exec-report': true, 'data-exec-readonly': staleInfo?.stale ? 'true' : 'false', style: { marginTop: 8, padding: 10, background: color.card } },
    h('h4', null, `执行立场报告 · ${report.stanceLabel || report.stance} · ${report.status || ''}${staleInfo?.stale ? ' · 已失效（只读）' : ''}`),
    report.defenseNotice && h('p', { 'data-exec-defense': true }, report.defenseNotice),
    h('pre', { style: { whiteSpace: 'pre-wrap', maxHeight: 360, overflow: 'auto' } }, report.markdown || '')))
export function ExecutionStancePanel({ caseId, evidence = [], parties = [], caseRevision, api: call }) {
    const [stance, setStance] = useState('unknown'), [partyId, setPartyId] = useState(''), [materialIds, setMaterialIds] = useState([])
    const [runs, setRuns] = useState([]), [run, setRun] = useState(null), [report, setReport] = useState(null), [staleInfo, setStaleInfo] = useState(null)
    const [notice, setNotice] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const nameCount = new Map()
    for (const p of parties || []) nameCount.set(p.name, (nameCount.get(p.name) || 0) + 1)
    const duplicateNames = new Set([...nameCount.entries()].filter(([, count]) => count > 1).map(([name]) => name))
    const op = async (fn, ok) => {
      setBusy(true); setError(''); setNotice('')
      try { const value = await fn(); if (ok) setNotice(ok); return value }
      catch (e) { setError((e.payload?.code ? e.payload.code + ' · ' : '') + (e.message || '操作未完成')); if (e.payload?.stale) setStaleInfo({ stale: true, reasons: e.payload.reasons || [] }); return null }
      finally { setBusy(false) }
    }
    const loadItem = async id => {
      const item = await call('/exec-inv/item?id=' + encodeURIComponent(id))
      setRun(item.run); setStaleInfo(item.stale ? { stale: true, reasons: item.reasons || [] } : null)
      if (item.report) setReport(item.report); return item
    }
    const loadRuns = async () => { const list = await call('/exec-inv/runs?caseId=' + encodeURIComponent(caseId)), items = list.items || []; setRuns(items); if (items[0]) await loadItem(items[0].id); return list }
    useEffect(() => { loadRuns().catch(e => setError(e.message)) }, [caseId])
    const start = () => op(async () => {
      const value = await call('/exec-inv/stance', { caseId, stance, partyId, partyRevision: caseRevision, ...(materialIds.length ? { materialIds } : {}) })
      setReport(null); setStaleInfo(null); await loadItem(value.run.id); await loadRuns(); return value
    }, '执行立场编排已建立')
    const runOne = phase => op(async () => { const value = await call('/exec-inv/phase', { id: run.id, phase, expectedRevision: run.revision }); await loadItem(run.id); return value })
    const publish = () => op(async () => {
      const value = await call('/exec-inv/publish', { id: run.id, expectedRevision: run.revision }); await loadItem(run.id)
      if (value.stale) { setStaleInfo({ stale: true, reasons: value.reasons || [] }); if (value.report) setReport(value.report) } else { setReport(value.report); setStaleInfo(null) }
      return value
    }, '报告已发布')
    const showReport = () => op(async () => { const value = await call('/exec-inv/report?id=' + encodeURIComponent(run.id)); if (value.report) setReport(value.report); setStaleInfo(value.stale ? { stale: true, reasons: value.reasons || [] } : null); return value })
    return h('section', { 'aria-label': '执行立场编排', 'data-exec-panel': true, style: { lineHeight: 1.6 } },
      h('h3', null, '执行立场编排'),
      h('p', { style: { color: color.muted } }, '律师显式选定我方是申请执行人还是被执行人并确认唯一委托人 partyId 后才生成；不从原告/被告自动推断，变更后旧结果标失效只读。'),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 } },
        h('label', null, '立场 ', h('select', { 'aria-label': '执行立场', 'data-exec-stance': true, value: stance, style: control, onChange: e => setStance(e.target.value) },
          h('option', { value: 'creditor' }, '申请执行人（债权人）'), h('option', { value: 'debtor' }, '被执行人（债务人）'), h('option', { value: 'unknown' }, '待确认'))),
        h('label', null, '委托 partyId ', h('select', { 'aria-label': '委托 partyId', 'data-exec-party': true, value: partyId, style: control, onChange: e => setPartyId(e.target.value) },
          h('option', { value: '' }, '请选择（同名需明确选择具体 partyId）'),
          (parties || []).map(p => h('option', { key: p.id, value: p.id }, `${p.name} · ${p.role || ''} · ${p.id}${duplicateNames.has(p.name) ? '（同名多个）' : ''}`)))),
        h('span', { style: { color: color.muted } }, `案件版本 r${caseRevision ?? '?'}`)),
      h('fieldset', { style: { border: '1px solid ' + color.border, padding: 8, marginBottom: 8 } },
        h('legend', null, '冻结来源材料（可选）'),
        (evidence || []).map(e => h('label', { key: e.id, style: { display: 'block' } }, h('input', { type: 'checkbox', 'data-exec-material': e.id, checked: materialIds.includes(e.id), onChange: () => setMaterialIds(materialIds.includes(e.id) ? materialIds.filter(x => x !== e.id) : [...materialIds, e.id]) }), `${e.name} · ${e.id}`)),
        !(evidence || []).length && h('span', { style: { color: color.muted } }, '本案暂无证据登记')),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8, alignItems: 'center' } },
        button('开始编排', start, busy || !partyId || !caseRevision),
        runs.length > 1 && h('label', null, '历史编排 ', h('select', { 'aria-label': '历史编排', value: run?.id || '', style: control, onChange: e => op(() => loadItem(e.target.value)) }, runs.map(r => h('option', { key: r.id, value: r.id }, `${r.stance} · ${r.status}${r.stale ? ' · 已失效' : ''}`))))),
      error && h('p', { role: 'alert', 'data-exec-error': true, style: { color: color.danger } }, error),
      notice && h('p', { role: 'status', 'data-exec-notice': true, style: { color: color.muted } }, notice),
      run && renderExecRunSection({ run, staleInfo, report, busy, runOne, publish, showReport }))
  }
export function DiligencePanel({project}) {
    const [tab,setTab]=useState(''),[data,setData]=useState(null),[busy,setBusy]=useState(false),[note,setNote]=useState('')
    const call=(name,body={})=>api('/nonlit/dd/'+name,{projectId:project.id,requestId:data?.selected?.id,...body})
    async function run(fn) {
      setBusy(true);setNote('')
      try {await fn()} catch(error){setNote(error.message)} finally {setBusy(false)}
    }
    const refresh=async requestId=>setData(await call('requests',{requestId}))
    const change=(action,body={})=>run(async()=>{
      const result=await call(action,body)
      await refresh(result.requestId??data?.selected?.id)
      setNote(action==='vdr'?'发现 '+result.changes.length+' 份新增或换版材料，尚未核读。':'已更新')
    })
    const props={call,run,change,busy,data}
    return h('section',{'aria-label':'材料归类与尽调',style:{padding:'12px 16px',border:'1px solid '+color.border,borderRadius:10,marginTop:18}},
      h('div',{style:ddLine},['电子数据归类','尽调'].map(label=>button(label,()=>run(async()=>{
        setTab(label);await refresh(data?.selected?.id)
      }),busy,{key:label,'aria-pressed':tab===label,style:tab===label?primaryControl:control}))),
      h('p',{role:'status'},busy?'处理中…':note),
      data&&tab==='电子数据归类'&&h(ElectronicClassifyTab,props),
      data&&tab==='尽调'&&h(DueDiligenceTab,{...props,key:data.selected?.id??'new',refresh}))
  }
function ElectronicClassifyTab({call,run,change,busy,data}) {
    const [sources,setSources]=useState([]),[active,setActive]=useState(null),[page,setPage]=useState(null)
    const [checks,setChecks]=useState([]),[selected,setSelected]=useState([])
    useEffect(()=>{run(async()=>setSources((await call('sources')).sources))},[])
    const load=(source,table,offset=0)=>run(async()=>{
      setActive(source);setPage(null)
      if(source)setPage(await call('rows',{sourceId:source.id,table,expectedRevision:source.revision,offset}))
    })
    const classify=form=>{
      const rows=form.getAll('row').map(number=>({sourceId:active.id,expectedRevision:active.revision,table:page.table,
        originalRowNumber:Number(number),category:form.get('category'),reason:form.get('reason'),purpose:form.get('purpose')}))
      change('classify',{rows})
    }
    const verify=()=>run(async()=>setChecks((await call('verify',{ids:selected})).checks))
    const adopt=()=>{if(window.confirm('确认已人工核对并采纳这些行？将保存行摘录，不改变原件。'))change('adopt',{ids:selected,confirm:true})}
    return h('div',null,
      h('p',null,'仅列本案已登记电子数据。可重复选择同一原行，按不同证明目的分别归类。'),
      ddSelect('source',[['','选择来源'],...sources.map(s=>[s.id,s.fileName+' · r'+s.revision])],
        {'aria-label':'本案电子源',disabled:busy,onChange:e=>load(sources.find(s=>s.id===e.target.value))}),
      page&&h('form',{onSubmit:ddForm(classify)},h('div',{style:ddLine},
        ddSelect('table',page.tables.map(t=>[t.name,t.name]),{value:page.table,disabled:busy,onChange:e=>load(active,e.target.value)}),
        button('上一批行',()=>load(active,page.table,page.offset-50),busy||!page.offset),
        button('下一批行',()=>load(active,page.table,page.nextOffset),busy||page.nextOffset===null)),
        h('div',{style:{maxHeight:220,overflow:'auto'}},page.rows.map(row=>h('label',{key:row.originalRowNumber,style:{display:'block',padding:6}},
          h('input',{type:'checkbox',name:'row',value:row.originalRowNumber}),row.originalRowNumber+' · '+row.values.map(cell=>cell.v===null?'NULL':JSON.stringify(cell.v)).join(' | ')))),
        h('div',{style:ddLine},ddInput('category','归类',{required:true}),ddInput('reason','理由',{required:true}),
          ddInput('purpose','证明目的',{required:true}),ddSubmit('归类所选行',busy))),
      h('div',{style:ddLine},button('生成候选清单',()=>change('generate'),busy),
        button('核对所选来源',verify,busy||!selected.length),button('采纳所选摘录',adopt,busy||!selected.length)),
      h('p',null,'核对仅确认来源与行内容。真实性、合法性和关联性仍待核。'),
      h('div',{style:{overflowX:'auto'}},h('table',null,h('thead',null,h('tr',null,
        ['选择','来源及行位置','原始内容','归类与理由','证明目的','操作者','核对与采纳'].map(label=>h('th',{key:label,style:leadCell},label)))),
        h('tbody',null,data.items.map(row=>h('tr',{key:row.id},
          [h('input',{type:'checkbox',disabled:row.status!=='candidate',checked:selected.includes(row.id),
            onChange:e=>setSelected(e.target.checked?[...selected,row.id]:selected.filter(id=>id!==row.id))}),
            row.sourceId+' · r'+row.revision+' · '+row.table+' · '+row.originalRowNumber,
            h('details',null,h('summary',null,'查看原行'),h('pre',null,JSON.stringify(row.values,null,2))),
            row.category+' · '+row.reason,row.purpose,row.actor,
            (checks.find(c=>c.id===row.id)?.state??(row.status==='candidate'?'候选待核':'已归类'))+(row.evidenceId?' · 已采纳':'')]
            .map((value,i)=>h('td',{key:i,style:leadCell},value))))))))
  }
