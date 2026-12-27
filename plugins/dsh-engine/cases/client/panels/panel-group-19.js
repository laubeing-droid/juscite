/* Extracted panel module: panel-group-19.js */
import { createContactImportWizard } from '../contact-import.js'
import { React, api, button, color, control, h, useEffect, useState } from './shared-ui.js'

const renderTagDefCard = ({ d, domain, selected, toggleValue, call, setImpact }) => h('div', { key: d.id, style: { border: `1px solid ${color.border}`, padding: 6 } },
  h('strong', null, `${d.name} (${d.kind})`),
  d.kind === 'boolean'
    ? h('label', null, h('input', { type: 'checkbox', checked: (selected[d.id] || []).includes('__bool__'), onChange: () => toggleValue(d.id, '__bool__') }), '已标记')
    : (d.values || []).map((v) => h('label', { key: v, style: { marginLeft: 6 } },
      h('input', { type: 'checkbox', checked: (selected[d.id] || []).includes(v), onChange: () => toggleValue(d.id, v) }), v)),
  button('预览改名影响', async () => { setImpact(await call('/tags/defs/rename', { domain, tagId: d.id, newName: `${d.name}_renamed` })) }))
export function TagFilterBar({ domain = 'case', api: requestApi, onQuery } = {}) {
    const call = requestApi || api
    const [defs, setDefs] = useState([]), [newName, setNewName] = useState(''), [newKind, setNewKind] = useState('enum'), [newValuesText, setNewValuesText] = useState('')
    const [selected, setSelected] = useState({}), [mode, setMode] = useState('OR'), [impact, setImpact] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState('')
    const load = async () => { try { setDefs((await call(`/tags/defs?domain=${encodeURIComponent(domain)}`)).defs || []) } catch (e) { setError(e.message) } }
    useEffect(() => { load() }, [domain])
    const createDef = async () => {
      setError(''); setNotice('')
      try {
        const values = newKind === 'enum' ? newValuesText.split('\n').filter((x) => x !== '') : []
        await call('/tags/defs/create', { domain, name: newName, kind: newKind, values })
        setNewName(''); setNewValuesText(''); setNotice('标签已创建'); await load()
      } catch (e) { setError(e.message) }
    }
    const runQuery = async () => {
      const conds = Object.entries(selected).filter(([, vals]) => vals && vals.length > 0).map(([tagId, values]) => ({ tagId, values, op: 'OR' }))
      try { const res = await call('/tags/query', { domain, conds, mode }); if (onQuery) onQuery(res); setNotice(`命中 ${res.count} 条`) } catch (e) { setError(e.message) }
    }
    const toggleValue = (tagId, value) => setSelected((prev) => {
      const cur = new Set(prev[tagId] || [])
      if (cur.has(value)) cur.delete(value); else cur.add(value)
      return { ...prev, [tagId]: [...cur] }
    })
    return h('section', { 'data-tag-filter-bar': domain },
      h('h3', null, `统一标签（${domain}）`),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
        h('input', { placeholder: '标签名', value: newName, onChange: (e) => setNewName(e.target.value), style: control }),
        h('select', { value: newKind, onChange: (e) => setNewKind(e.target.value), style: control },
          h('option', { value: 'boolean' }, '布尔'), h('option', { value: 'enum' }, '多值枚举')),
        newKind === 'enum' && h('textarea', { placeholder: '每行一个选项值（不按逗号拆分）', value: newValuesText, onChange: (e) => setNewValuesText(e.target.value), style: control }),
        button('新建标签', createDef, !newName.trim())),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
        defs.map((d) => renderTagDefCard({ d, domain, selected, toggleValue, call, setImpact })),
        h('select', { value: mode, onChange: (e) => setMode(e.target.value), style: control },
          h('option', { value: 'OR' }, '标签间 OR'), h('option', { value: 'AND' }, '标签间 AND')),
        button('筛选', runQuery)),
      impact && h('p', { 'data-tag-impact': true }, `影响 ${impact.affectedCount} 条赋值（${impact.oldName} → ${impact.newName}）`),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error), notice && h('p', { role: 'status' }, notice))
  }
export function BundleMergeDialog({ api: requestApi, onMerged } = {}) {
    const call = requestApi || api
    const [zipPath, setZipPath] = useState('')
    const [preview, setPreview] = useState(null)
    const [targetCaseId, setTargetCaseId] = useState('')
    const [report, setReport] = useState(null)
    const [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const doPreview = async () => {
      setBusy(true); setError(''); setReport(null)
      try {
        const res = await call('/bundle/preview', { zipPath })
        setPreview(res)
        if (!targetCaseId && res.candidates?.[0]) setTargetCaseId(res.candidates[0].caseId)
      } catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    const doMerge = async (createNew = false) => {
      setBusy(true); setError('')
      try {
        const res = await call('/bundle/merge', { zipPath, targetCaseId: createNew ? undefined : targetCaseId, createNew, confirm: true })
        setReport(res)
        if (onMerged) onMerged(res)
      } catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    return h('section', { 'data-bundle-merge-dialog': true },
      h('h3', null, '案件资料包合并'),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
        h('input', { placeholder: '资料包 ZIP 路径', value: zipPath, onChange: (e) => setZipPath(e.target.value), style: { ...control, flex: '1 1 260px' } }),
        button('预览资料包', doPreview, busy || !zipPath.trim())),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      preview && h('div', { 'data-bundle-preview': true },
        h('div', null, `候选匹配案件（${(preview.candidates || []).length}）：`),
        h('select', { value: targetCaseId, onChange: (e) => setTargetCaseId(e.target.value), style: control },
          (preview.candidates || []).map((c) => h('option', { key: c.caseId, value: c.caseId }, `${c.name} (${c.caseNo || c.caseId})`))),
        h('ul', null, (preview.files || []).map((f) => h('li', { key: f.rel }, `${f.name} · hashMatch=${String(f.hashMatch)} · ${f.status}`))),
        (preview.violations || []).length > 0 && h('p', { style: { color: color.danger } }, `校验拒绝：${JSON.stringify(preview.violations)}`),
        button('合并到选定案件', () => doMerge(false), busy || !targetCaseId),
        button('新建草稿案并合并', () => doMerge(true), busy)),
      report && h('div', { 'data-bundle-report': true },
        h('p', null, `新增 ${report.added} · 跳过 ${report.skipped} · 失败 ${(report.failed || []).length} · 保留冲突字段 ${(report.fieldConflicts || []).length}`),
        (report.failed || []).length > 0 && button('重试合并', () => doMerge(false), busy)))
  }
export const ContactImportWizard = createContactImportWizard(React)
const BLANK_COURT_FORM = { name: '', level: '', courtKind: '', address: '', contact: '', externalCode: '', externalProvider: '', fnScope: '', territoryScope: '', sourceNote: '', validFrom: '', sourceUpdatedAt: '' }
const COURT_FORM_FIELDS = [['name', '法院名称 *'], ['level', '层级（人工配置）'], ['fnScope', '职能域（如 执行）'], ['territoryScope', '地域域（如 甲市）'], ['sourceNote', '管辖来源（空=UNKNOWN）'], ['externalCode', '外部编码']]
export function CourtsAdminPanel({ api: requestApi } = {}) {
    const call = requestApi || api
    const [courts, setCourts] = useState([]), [form, setForm] = useState(BLANK_COURT_FORM), [csvText, setCsvText] = useState('')
    const [csvResult, setCsvResult] = useState(null), [includeDeactivated, setIncludeDeactivated] = useState(false), [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const load = async (inc = includeDeactivated) => { try { setCourts((await call('/courts?includeDeactivated=' + (inc ? '1' : '0'))).courts || []) } catch (e) { setError(e.message) } }
    const run = async (fn) => { setBusy(true); setError(''); try { await fn(); await load() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const create = () => run(async () => {
      const scopes = []
      if (form.fnScope.trim()) scopes.push({ kind: 'function', value: form.fnScope.trim(), sourceNote: form.sourceNote.trim() })
      if (form.territoryScope.trim()) scopes.push({ kind: 'territory', value: form.territoryScope.trim(), sourceNote: form.sourceNote.trim() })
      await call('/courts', { ...form, scopes }); setForm(BLANK_COURT_FORM)
    })
    const deactivate = (id) => run(() => call('/courts/deactivate', { id }))
    const importCsv = () => run(async () => {
      setCsvResult(null)
      const rows = csvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => {
        const [name = '', level = '', externalCode = '', externalProvider = ''] = line.split(',').map((s) => s.trim())
        return { name, level, externalCode, externalProvider }
      })
      setCsvResult(await call('/courts/import-csv', { rows }))
    })
    return h('section', { 'data-courts-admin-panel': true },
      h('h3', null, '全所法院名录'),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
        button('刷新名录', () => load(), busy),
        h('label', null, h('input', { type: 'checkbox', checked: includeDeactivated, onChange: (e) => { setIncludeDeactivated(e.target.checked); load(e.target.checked) } }), ' 含已停用')),
      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: 6, marginBottom: 8 } },
        COURT_FORM_FIELDS.map(([k, placeholder]) => h('input', { key: k, placeholder, value: form[k], onChange: (e) => setForm({ ...form, [k]: e.target.value }), style: control })),
        button('新建法院', create, busy || !form.name.trim())),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        h('textarea', { placeholder: '导入 CSV：名称,层级,外部编码,来源', value: csvText, onChange: (e) => setCsvText(e.target.value), style: { ...control, flex: 1, minHeight: 56 } }),
        button('导入 CSV', importCsv, busy || !csvText.trim())),
      csvResult && h('div', { 'data-courts-csv-result': true },
        h('p', null, `已导入 ${csvResult.importedCount} · 失败 ${csvResult.failedCount}`),
        (csvResult.failed || []).map((f) => h('div', { key: f.row, style: { color: color.danger } }, `第 ${f.row} 行：${f.error}`))),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      h('ul', null, courts.map((c) => h('li', { key: c.id },
        `${c.name}${c.deactivated ? '（已停用）' : ''} · 来源 ${c.jurisdictionSource || 'UNKNOWN'} `,
        !c.deactivated && button('停用', () => deactivate(c.id), busy)))))
  }
export function ConflictScanPanel({ api: requestApi } = {}) {
    const call = requestApi || api
    const [text, setText] = useState('')
    const [role, setRole] = useState('OPPOSING_PARTY')
    const [scope, setScope] = useState('all')
    const [result, setResult] = useState(null)
    const [overrideNote, setOverrideNote] = useState('')
    const [reviewer, setReviewer] = useState('')
    const [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const runScan = async () => {
      setBusy(true); setError('')
      try {
        const queries = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((name) => ({ name, role }))
        setResult(await call('/conflicts/scan', { queries, scope }))
      } catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    const saveOverride = async (conclusion) => {
      if (!result?.check?.id) return
      setBusy(true); setError('')
      try {
        const rev = result.check.hitDetail?.revision || 1
        const updated = await call('/conflicts/resolve', { id: result.check.id, conclusion, note: overrideNote, reviewer, expectedRevision: rev })
        setResult({ ...result, check: updated })
      } catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    return h('section', { 'data-conflict-scan-panel': true },
      h('h3', null, '全所跨案利冲扫描'),
      h('textarea', { placeholder: '每行一个查询主体名称', value: text, onChange: (e) => setText(e.target.value), style: { ...control, width: '100%', minHeight: 60 } }),
      h('div', { style: { display: 'flex', gap: 8, margin: '8px 0' } },
        h('select', { value: role, onChange: (e) => setRole(e.target.value), style: control },
          h('option', { value: 'OPPOSING_PARTY' }, '对方当事人'),
          h('option', { value: 'CLIENT' }, '委托人'),
          h('option', { value: 'THIRD_PARTY' }, '第三人')),
        h('select', { value: scope, onChange: (e) => setScope(e.target.value), style: control },
          h('option', { value: 'all' }, '全部（含归档与隔离）'),
          h('option', { value: 'active' }, '仅在办')),
        button('发起全所扫描', runScan, busy || !text.trim())),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      result && h('div', { 'data-conflict-scan-result': true },
        h('p', null, `命中 ${result.hitCount} · 隔离掩码 ${result.maskedHitCount} · authority_status=${result.authority_status || 'UNKNOWN'}`),
        (result.maskedHits || []).map((m, i) => h('div', { key: 'mask-' + i, 'data-conflict-masked': true }, `受限/隔离案件命中（masked）：${m.hitCount} 处`)),
        h('ul', null, (result.hits || []).map((hit, i) => h('li', { key: i }, `${hit.name} · ${hit.hitBasis} · ${hit.conflictKind} · ${hit.identity} · ${hit.severity}`))),
        h('div', { style: { display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' } },
          h('input', { placeholder: '决定人署名', value: reviewer, onChange: (e) => setReviewer(e.target.value), style: control }),
          h('input', { placeholder: '核对理由', value: overrideNote, onChange: (e) => setOverrideNote(e.target.value), style: { ...control, flex: 1 } }),
          button('记录 override（DIFFERENT）', () => saveOverride('DIFFERENT'), busy || !reviewer.trim() || !overrideNote.trim()),
          button('记录待补充（NEED_INFO）', () => saveOverride('NEED_INFO'), busy || !reviewer.trim() || !overrideNote.trim()))))
  }
export function ClientProfileExtraFields({ profile = {}, onChange } = {}) {
    const keys = [
      ['industry', '行业'], ['products', '服务或产品'], ['scale', '规模'],
      ['regions', '经营地域'], ['regulation', '适用监管'], ['riskPosture', '风险偏好'],
      ['keyIssues', '关键问题'], ['keyContact', '具名联系人'],
    ]
    const meta = profile.meta || {}
    const updateField = (key, val) => onChange?.({ ...profile, [key]: val })
    const updateMeta = (key, mk, val) => onChange?.({ ...profile, meta: { ...meta, [key]: { ...(meta[key] || {}), [mk]: val } } })
    return h('fieldset', { 'data-client-profile-extra-fields': true },
      h('legend', null, '公司维度共享档案（按 clientId/revision 引用）'),
      keys.map(([key, label]) => h('div', { key, style: { display: 'grid', gridTemplateColumns: '120px 1fr 140px 130px', gap: 6, marginBottom: 6 } },
        h('label', null, label),
        h('input', { value: profile[key] || '', onChange: (e) => updateField(key, e.target.value), style: control }),
        h('input', { placeholder: '来源', value: meta[key]?.source || '', onChange: (e) => updateMeta(key, 'source', e.target.value), style: control }),
        h('input', { placeholder: '核验日', type: 'date', value: meta[key]?.verifiedOn || '', onChange: (e) => updateMeta(key, 'verifiedOn', e.target.value), style: control }))),
      h('label', null, '供应商角色 ',
        h('select', { value: profile.supplier || '', onChange: (e) => updateField('supplier', e.target.value), style: control },
          h('option', { value: '' }, '未设置'),
          h('option', { value: '否' }, '否'),
          h('option', { value: 'supplier' }, 'supplier'))))
  }
export function CrossCaseContactSearch({ api: requestApi, onOpenCase } = {}) {
    const call = requestApi || api
    const [q, setQ] = useState('')
    const [res, setRes] = useState(null)
    const [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const search = async () => {
      setBusy(true); setError('')
      try { setRes(await call('/clients/cross-case-search?q=' + encodeURIComponent(q.trim()))) }
      catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    return h('section', { 'data-cross-case-contact-search': true },
      h('h3', null, '跨案联系人检索'),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        h('input', { placeholder: '按姓名检索法官/书记员/对方律师', value: q, onChange: (e) => setQ(e.target.value), style: { ...control, flex: 1 } }),
        button('检索', search, busy || !q.trim())),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      res && h('div', null,
        h('p', null, `共 ${res.total} 组（查询批次 ${res.queryCount}）`),
        h('table', null,
          h('thead', null, h('tr', null, ['机关', '角色', '姓名', '次数', '最新联系方式', '关联案件'].map((t) => h('th', { key: t }, t)))),
          h('tbody', null, (res.groups || []).map((g, i) => h('tr', { key: i },
            h('td', null, g.agency),
            h('td', null, g.role),
            h('td', null, g.name),
            h('td', null, g.count),
            h('td', null, g.latest?.contact || ''),
            h('td', null, (g.caseIds || []).map((cid) => button(cid, () => onOpenCase?.(cid), false, { key: cid })))))))))
  }
