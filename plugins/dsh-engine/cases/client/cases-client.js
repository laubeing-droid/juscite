/* Plugin-owned case application; uses the existing shell bridge and page slot. */
window.__ModuleLoader__.load({ id: '@juscite/dsh-cases/client', factory: function (require) {
  const React = require('react')
  const h = React.createElement
  const { useState, useEffect } = React
  const API = '/v1/dsh/plugin-api/api/juscite-cases'
  const color = { text: 'var(--ds-text)', muted: 'var(--ds-text-muted)', border: 'var(--ds-border)', card: 'var(--ds-panel)', background: 'var(--ds-background)', danger: 'var(--ds-danger)' }
  const control = { font: 'inherit', color: color.text, background: color.card, border: `1px solid ${color.border}`, borderRadius: 6, padding: '7px 10px', minHeight: 34 }
  const button = (label, onClick, disabled = false, more = {}) => h('button', { type: 'button', onClick, disabled, style: { ...control, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? .55 : 1 }, ...more }, label)
  async function api(path, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(API + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    let result
    try { result = JSON.parse(response.body || '{}') } catch { throw new Error('未收到可读取的响应，请重试') }
    if (!response.ok) {
      const error = new Error(typeof result.error === 'string' ? result.error : result.error?.message || result.message || '操作未完成')
      error.payload = result; throw error
    }
    return result
  }
  const money = (cents) => `${Math.trunc(Number(cents || 0) / 100)}.${String(Math.abs(Number(cents || 0) % 100)).padStart(2, '0')}`
  const centsOf = (value) => {
    if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw new Error('标的额请填写非负金额，最多两位小数')
    const [whole, fraction = ''] = value.split('.')
    const cents = Number(BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')))
    if (!Number.isSafeInteger(cents)) throw new Error('金额超出当前表单精确范围')
    return cents
  }
  const statusNames = { draft: '草稿', active: '在办', closed: '已结案', archived: '已归档' }
  const fresh = () => ({ title: '', party: '', caseNo: '', owner: '', case_type: 'civil_first', cause: '', court: '', our_role: '', opponent: '', amount: '0.00', opened_on: new Date().toLocaleDateString('sv-SE'), closed_on: '', case_status: 'draft', conflictReviewed: false, conflictReason: '' })

  function CaseApplication() {
    const [rows, setRows] = useState([]), [procedures, setProcedures] = useState({})
    const [query, setQuery] = useState(''), [status, setStatus] = useState('')
    const [selected, setSelected] = useState(null), [form, setForm] = useState(null)
    const [tab, setTab] = useState('nodes'), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(true)
    const [parties, setParties] = useState([]), [evidence, setEvidence] = useState([])
    const [note, setNote] = useState(''), [source, setSource] = useState(''), [nodeName, setNodeName] = useState('')
    const refresh = async () => {
      const result = await api('/workbench/cases')
      setRows(result.cases)
    }
    useEffect(() => {
      let active = true
      Promise.all([api('/workbench/meta'), api('/workbench/cases')]).then(([meta, result]) => {
        if (active) { setProcedures(meta.procedures); setRows(result.cases); setBusy(false) }
      }).catch((e) => { if (active) { setError(e.message); setBusy(false) } })
      return () => { active = false }
    }, [])
    const run = async (fn) => {
      setBusy(true); setError(''); setNotice('')
      try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    const open = async (id) => {
      const [detail, files] = await Promise.all([api('/workbench/case?id=' + encodeURIComponent(id)), api('/evidence?caseId=' + encodeURIComponent(id))])
      setSelected(detail); setParties(detail.parties); setEvidence(files.items || files.evidence || []); setForm(null)
    }
    const save = () => run(async () => {
      const result = await api('/workbench/save', { ...form, amount_cents: centsOf(form.amount), ...(form.id ? { expectedRevision: form.revision } : {}) })
      await refresh(); await open(result.case.id); setNotice('案件已保存')
    })
    const field = (label, key, type = 'text', required = false) => h('label', { style: { display: 'grid', gap: 5 } },
      h('span', null, label, required ? ' *' : ''), h('input', { type, required, value: form[key] || '', style: control, onChange: (e) => setForm({ ...form, [key]: e.target.value, ...(key === 'opponent' ? { conflictReviewed: false, conflictReason: '' } : {}) }) }))
    const selectField = (label, key, values) => h('label', { style: { display: 'grid', gap: 5 } }, h('span', null, label),
      h('select', { style: control, value: form[key], onChange: (e) => setForm({ ...form, [key]: e.target.value }) }, Object.entries(values).map(([value, text]) => h('option', { key: value, value }, text))))
    const visible = rows.filter((r) => (!status || r.case_status === status) && (!query || [r.title, r.caseNo, r.party, r.court, r.owner].some((v) => String(v || '').toLowerCase().includes(query.toLowerCase()))))
    const th = (text) => h('th', { key: text, style: { textAlign: 'left', padding: 10, color: color.muted, fontWeight: 500, borderBottom: `1px solid ${color.border}` } }, text)
    const td = (content, props = {}) => h('td', { style: { padding: 10, borderBottom: `1px solid ${color.border}` }, ...props }, content)
    return h('section', { 'data-cases-workbench': true, style: { padding: 24, color: color.text, height: '100%', overflow: 'auto', background: color.background, fontSize: 13 } },
      h('header', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 20 } },
        h('div', null, h('h1', { style: { margin: '0 0 5px', fontSize: 22, fontWeight: 600 } }, '案件'), h('span', { style: { color: color.muted } }, `${rows.length} 件 · 本机保存`)),
        h('div', { style: { display: 'flex', gap: 8 } }, button('刷新', () => run(refresh), busy), button('新建案件', () => { setForm(fresh()); setError(''); setNotice('') }, busy))),
      error && h('div', { role: 'alert', style: { color: color.danger, marginBottom: 12 } }, error),
      notice && h('div', { role: 'status', style: { marginBottom: 12 } }, notice),
      form ? h('form', { onSubmit: (e) => { e.preventDefault(); save() }, style: { maxWidth: 820 } },
        h('h2', { style: { fontSize: 17 } }, form.id ? '编辑案件' : '新建案件'),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))', gap: 14 } },
          field('案名', 'title', 'text', true), field('委托人', 'party', 'text', true), field('案号', 'caseNo'), field('承办人', 'owner'),
          selectField('程序', 'case_type', procedures), field('案由', 'cause'), field('受理机关', 'court'), field('我方角色', 'our_role', 'text', true),
          field('对方主体', 'opponent'), field('标的额（元）', 'amount', 'text', true), field('收案日期', 'opened_on', 'date'),
          selectField('状态', 'case_status', statusNames), field('结案日期', 'closed_on', 'date')),
        h('p', { style: { color: color.muted, lineHeight: 1.7 } }, '草稿可保留未齐信息。标记在办前进行冲突检查；23个工作节点用于安排工作，期限须结合具体材料和适用规则另行确认。'),
        h('label', { style: { display: 'block', margin: '12px 0' } }, h('input', { type: 'checkbox', checked: form.conflictReviewed, onChange: (e) => setForm({ ...form, conflictReviewed: e.target.checked }) }), ' 我已对命中线索完成专业复核，允许收案'),
        form.conflictReviewed && h('label', { style: { display: 'grid', gap: 5, marginBottom: 14 } }, '专业复核理由', h('textarea', { value: form.conflictReason, style: control, required: true, onChange: (e) => setForm({ ...form, conflictReason: e.target.value }) })),
        h('div', { style: { display: 'flex', gap: 8 } }, h('button', { type: 'submit', style: control, disabled: busy }, busy ? '保存中…' : '保存案件'), button('取消', () => setForm(null), busy))) :
      h(React.Fragment, null,
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 } },
          h('input', { 'aria-label': '搜索案件', placeholder: '搜索案名、案号、当事人、机关', value: query, onChange: (e) => setQuery(e.target.value), style: { ...control, flex: '1 1 230px' } }),
          h('select', { 'aria-label': '案件状态', style: control, value: status, onChange: (e) => setStatus(e.target.value) }, h('option', { value: '' }, '全部状态'), Object.entries(statusNames).map(([key, label]) => h('option', { key, value: key }, label)))),
        h('div', { style: { overflowX: 'auto' } }, h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
          h('thead', null, h('tr', null, ['案名 / 案号', '委托人', '程序 / 机关', '标的额（元）', '状态', '操作'].map(th))),
          h('tbody', null, visible.map((r) => h('tr', { key: r.id }, td(h('div', null, h('strong', { style: { fontWeight: 500 } }, r.title), h('div', { style: { color: color.muted, marginTop: 4 } }, r.caseNo || '尚无案号'))), td(r.party || '待补充'), td(h('div', null, procedures[r.case_type] || '待确认程序', h('div', { style: { color: color.muted } }, r.court))), td(money(r.amount_cents)), td(statusNames[r.case_status] || '待确认'), td(button('打开', () => run(() => open(r.id)), busy))))))),
        visible.length === 0 && h('p', { style: { padding: '28px 0', color: color.muted } }, rows.length ? '没有符合条件的案件，调整搜索或状态后重试。' : '还没有案件。点击“新建案件”建立第一份案卷。'),
        selected && h('article', { style: { marginTop: 24, borderTop: `1px solid ${color.border}`, paddingTop: 18 } },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 12 } }, h('h2', { style: { margin: 0, fontSize: 18 } }, selected.case.title), button('编辑', () => setForm({ ...selected.case, amount: money(selected.case.amount_cents), conflictReviewed: false, conflictReason: '' }), busy)),
          h('p', { style: { color: color.muted } }, `${selected.case.caseNo || '尚无案号'} · ${selected.case.party || '委托人待补充'} · ${selected.case.court || '受理机关待确认'}`),
          h('div', { role: 'tablist', 'aria-label': '案件资料', style: { display: 'flex', gap: 8, marginBottom: 16 } }, [['nodes','工作节点'],['parties','当事人'],['evidence','证据材料'],['notes','办案笔记']].map(([key, label]) => button(label, () => setTab(key), false, { key, role: 'tab', 'aria-selected': tab === key }))),
          tab === 'nodes' && h('div', null, h('p', { style: { color: color.muted } }, '节点日期待律师确认，不自动生成法定期限。'),
            h('form', { style: { display: 'flex', gap: 8 }, onSubmit: (e) => { e.preventDefault(); run(async () => { await api('/stages/add', { caseId: selected.case.id, name: nodeName }); setNodeName(''); await open(selected.case.id) }) } },
              h('input', { required: true, value: nodeName, onChange: (e) => setNodeName(e.target.value), 'aria-label': '新增工作节点', placeholder: '补充本案工作节点', style: { ...control, flex: 1 } }), h('button', { type: 'submit', disabled: busy, style: control }, '新增节点')),
            selected.nodes.map((node) => h('div', { key: node.id, style: { display: 'flex', gap: 10, alignItems: 'center', padding: '8px 0', borderBottom: `1px solid ${color.border}` } },
            h('input', { type: 'checkbox', checked: node.status === 'done', disabled: busy || node.status === 'done', 'aria-label': `完成${node.name}`, onChange: () => run(async () => { await api('/stages/complete', { caseId: selected.case.id, stageId: node.id }); await open(selected.case.id) }) }),
            h('span', { style: { flex: 1 } }, node.name), h('input', { type: 'date', 'aria-label': `${node.name}确认日期`, style: control, defaultValue: node.dueDate || '', onBlur: (e) => { if (e.target.value !== (node.dueDate || '')) run(async () => { await api('/stages/date', { caseId: selected.case.id, stageId: node.id, dueDate: e.target.value || null }); await open(selected.case.id) }) } })))),
          tab === 'parties' && h('div', null, parties.length ? parties.map((p) => h('p', { key: p.id }, `${p.name} · ${p.role}`)) : h('p', { style: { color: color.muted } }, '暂无单独登记的当事人；委托人已保存在案件主档。')),
          tab === 'evidence' && h('div', null, h('form', { onSubmit: (e) => { e.preventDefault(); run(async () => { await api('/evidence', { caseId: selected.case.id, fromPath: source, name: source.split(/[\\/]/).at(-1) }); setSource(''); await open(selected.case.id) }) }, style: { display: 'flex', gap: 8 } }, h('input', { required: true, value: source, onChange: (e) => setSource(e.target.value), placeholder: '本机原件的完整路径', 'aria-label': '证据原件路径', style: { ...control, flex: 1 } }), h('button', { type: 'submit', disabled: busy, style: control }, '登记原件')), evidence.map((item) => h('p', { key: item.id }, `${item.name || item.fileName} · ${item.size} 字节${item.sha256 ? ' · 完整性已记录' : ''}`))),
          tab === 'notes' && h('div', null, selected.notes.map((n) => h('p', { key: n.id, style: { whiteSpace: 'pre-wrap' } }, n.body)), h('form', { onSubmit: (e) => { e.preventDefault(); run(async () => { await api('/notes/add', { caseId: selected.case.id, body: note }); setNote(''); await open(selected.case.id) }) } }, h('textarea', { required: true, value: note, onChange: (e) => setNote(e.target.value), 'aria-label': '新增办案笔记', style: { ...control, width: '100%', minHeight: 80 } }), h('button', { type: 'submit', disabled: busy, style: control }, '保存笔记'))))))
  }
  return { name: 'juscite-cases-client', inject: ['slots'], apply(ctx) {
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'juscite-cases-workbench', id: 'cases-workbench', scope: 'application', category: 'cases', order: 10, label: '案件' }, () => h(CaseApplication)))
  } }
} })
