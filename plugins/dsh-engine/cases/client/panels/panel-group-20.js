/* Extracted panel module: panel-group-20.js */
import { ContactImportWizard } from './panel-group-19.js'
import { api, button, color, control, h, useState } from './shared-ui.js'
const call = api

export function VendorsPanel({ api: requestApi } = {}) {
    const call = requestApi || api
    const [vendors, setVendors] = useState([])
    const [stats, setStats] = useState(null)
    const [name, setName] = useState('')
    const [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const load = async () => {
      setBusy(true); setError('')
      try {
        const res = await call('/vendors')
        setVendors(res.vendors || [])
        setStats(await call('/vendors/stats', { amounts: [] }))
      } catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    const addVendor = async () => {
      setBusy(true); setError('')
      try {
        await call('/clients', { name: name.trim(), profile: { category: 'supplier', supplier: 'supplier' } })
        setName('')
        await load()
      } catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    return h('section', { 'data-vendors-panel': true },
      h('h3', null, '供应商台账（复用主体档案 supplier 角色）'),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        h('input', { placeholder: '供应商名称', value: name, onChange: (e) => setName(e.target.value), style: control }),
        button('新增供应商', addVendor, busy || !name.trim()),
        button('刷新', load, busy)),
      stats && h('div', { 'data-vendor-stats': true },
        h('p', null, `供应商 ${stats.vendorCount} · 本月新增 ${stats.createdThisMonth} · 文书 ${stats.documentCount} · 待审批 ${stats.pendingReviewCount}`),
        h('p', null, '按币种金额：' + Object.entries(stats.amountsByCurrency || {}).map(([cur, v]) => `${cur} ${v}`).join(' / '))),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      h('ul', null, vendors.map((v) => h('li', { key: v.id }, `${v.name} · ${v.isRetainedClient ? '兼具委托客户' : '仅供应商（非受委托客户）'}`))))
  }
export function DemoSeedCard({ api: requestApi, onCreated } = {}) {
    const call = requestApi || api
    const [status, setStatus] = useState(null)
    const [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const createDemo = async (confirmRebuild = false) => {
      setBusy(true); setError('')
      try {
        const res = await call('/demo/create', { confirmRebuild })
        setStatus(res)
        if (res.caseId) onCreated?.(res)
      } catch (e) { setError(e.message) }
      finally { setBusy(false) }
    }
    return h('section', { 'data-demo-seed-card': true },
      h('h3', null, '一键体验演示案件（数据为虚构）'),
      h('p', null, '内置民间借贷纠纷 6 份虚构材料；当事人陈述、文书主张与材料摘录分列，删除后不自动补种。'),
      button('一键体验演示案件', () => createDemo(false), busy),
      status?.alreadySeeded && status.state === 'deleted' && button('确认手动重建演示案件', () => createDemo(true), busy),
      status?.caseId && h('p', { 'data-demo-fictional-badge': true }, `演示案 ${status.caseId}（虚构 · 未核实）`),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error))
  }
export function CaseRecoveryDialog({ api: requestApi, caseId, expectedRevision, pickState = null, onRecovered } = {}) {
    const call = requestApi || api
    const [dir, setDir] = useState(pickState?.selectedDir || '')
    const [res, setRes] = useState(null)
    const [error, setError] = useState(pickState?.error || '')
    const submit = async (confirm = false) => {
      setError('')
      try {
        const out = await call('/cases/reconnect-dir', { id: caseId, expectedRevision, candidateDir: dir, confirm })
        setRes(out)
        if (out.bound) onRecovered?.(out)
      } catch (e) { setError(e.message) }
    }
    return h('section', { 'data-case-recovery-dialog': true },
      h('h3', null, '案件目录恢复对话框'),
      h('input', { placeholder: '目标目录路径', value: dir, onChange: (e) => setDir(e.target.value), style: control }),
      button('核对并恢复', () => submit(false), !dir.trim() || Boolean(error && !dir)),
      res?.unknownOwnership && h('div', { 'data-recovery-warning': true },
        h('p', null, res.warning),
        button('确认重建目录骨架（不虚构缺失材料）', () => submit(true))),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error))
  }
export function ContactImportEntry({ api: requestApi, onDone } = {}) {
    const [open, setOpen] = useState(false)
    return h('div', { 'data-contact-import-entry': true },
      button('批量导入联系人', () => setOpen((v) => !v)),
      open && h(ContactImportWizard, { api: requestApi || api, onDone }))
  }
export function OaImportPanel({ api: requestApi } = {}) {
    const call = requestApi || api
    const [session, setSession] = useState(null)
    const [error, setError] = useState('')
    const confirm = async () => {
      if (!session?.sessionId) return
      setError('')
      try { setSession(await call('/oa/confirm', { sessionId: session.sessionId, expectedFileSha: session.fileSha256 })) }
      catch (e) { setError(e.message) }
    }
    const retry = async () => {
      if (!session?.sessionId) return
      setError('')
      try { setSession(await call('/oa/retry', { sessionId: session.sessionId })) }
      catch (e) { setError(e.message) }
    }
    return h('section', { 'data-oa-import-panel': true },
      h('h3', null, '律所 OA 案件/客户批量导入'),
      h('p', null, '无远端凭据时显示 integration_not_configured，本地 Excel 预览与逐案事务不受阻。'),
      session && h('div', null,
        h('p', null, `状态：${session.status} · 成功 ${session.created || 0} / 更新 ${session.updated || 0} / 跳过 ${session.skipped || 0} / 失败 ${session.error || 0} / 取消 ${session.cancelled || 0}`),
        button('确认导入', confirm),
        button('重试失败项', retry)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error))
  }
export function CaseMetaExtraFields({ value = {}, onChange, gate } = {}) {
    const set = (k) => (e) => onChange?.({ ...value, [k]: e.target.value })
    return h('section', { 'data-case-meta-extra-fields': true },
      h('h4', null, '案件著录扩展'),
      gate && gate.ok === false && Array.isArray(gate.missing) && gate.missing.length > 0 && h('p', { role: 'status', style: { color: color.warning || '#b45309' } }, `对手研究/企业消歧待补项（不拦截保存）：${gate.missing.join('、')}`),
      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 8 } },
        h('label', null, '承办法官/审判庭', h('input', { value: value.judge_name || '', onChange: set('judge_name'), style: control })),
        h('label', null, '对方代理律师姓名', h('input', { value: value.opposing_counsel_name || '', onChange: set('opposing_counsel_name'), style: control })),
        h('label', null, '对方律所全称', h('input', { value: value.opposing_counsel_firm || '', onChange: set('opposing_counsel_firm'), style: control })),
        h('label', null, '对方企业法定全称', h('input', { value: value.opposing_company_name || '', onChange: set('opposing_company_name'), style: control })),
        h('label', null, '对方企业统一社会信用代码（USCC）', h('input', { value: value.opposing_company_uscc || '', onChange: set('opposing_company_uscc'), style: control }))))
  }
export function AssignmentsPanel({ caseId } = {}) {
    const [rows, setRows] = useState([])
    const [name, setName] = useState('')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const load = async () => {
      if (!caseId) return
      try { const res = await call(`/assignments?caseId=${encodeURIComponent(caseId)}`); setRows(res.assignments || []) }
      catch (e) { setError(e.message) }
    }
    const addMember = async (isPrimary = false) => {
      if (!name.trim()) return
      setBusy(true); setError('')
      try {
        const manuals = rows.filter((r) => r.source === 'manual').map((r) => ({ personId: r.personId, personName: r.personName, isPrimary: isPrimary ? false : r.isPrimary, sortOrder: r.sortOrder }))
        manuals.push({ personId: name.trim(), personName: name.trim(), isPrimary, sortOrder: manuals.length })
        const res = await call('/assignments/set', { caseId, assignments: manuals })
        setRows(res.assignments || []); setName('')
      } catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    return h('section', { 'data-assignments-panel': true },
      h('h4', null, '承办律师指派（主办/协办）'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        h('input', { placeholder: '律师姓名', value: name, onChange: (e) => setName(e.target.value), style: control }),
        button('添加协办', () => { void addMember(false) }, busy || !name.trim()),
        button('设为主办', () => { void addMember(true) }, busy || !name.trim()),
        button('刷新', () => { void load() }, busy)),
      h('ul', null, rows.map((r) => h('li', { key: `${r.source}:${r.personId}` }, `${r.personName} · ${r.isPrimary ? '主办' : '协办'} · 来源：${r.source === 'contract' ? '合同' : '手工'} · 序 ${r.sortOrder}`))))
  }
export function PropertyCluesPanel({ subjectKind = 'case_party', subjectId = '', caseId = '' } = {}) {
    const [clues, setClues] = useState([])
    const [clueType, setClueType] = useState('bank')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const load = async () => {
      try {
        const res = await call(`/parties/clues?subjectKind=${encodeURIComponent(subjectKind)}&subjectId=${encodeURIComponent(subjectId)}`)
        setClues(res.clues || [])
      } catch (e) { setError(e.message) }
    }
    const create = async () => {
      setBusy(true); setError('')
      try { await call('/parties/clues/create', { subjectKind, subjectId, caseId, clueType }); await load() }
      catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    return h('section', { 'data-property-clues-panel': true },
      h('h4', null, '财产线索（五类）'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        h('select', { value: clueType, onChange: (e) => setClueType(e.target.value), style: control },
          [['bank', '银行账户'], ['alipay', '支付宝'], ['wechat', '微信'], ['real_estate', '不动产'], ['other', '其他']].map(([k, l]) => h('option', { key: k, value: k }, l))),
        button('新建线索', () => { void create() }, busy || !subjectId),
        button('刷新', () => { void load() }, busy)),
      h('ul', null, clues.map((c) => h('li', { key: c.id }, `${c.clueType} · ${c.status === 'unverified' ? '待核验' : c.status} · 附件 ${c.attachments?.length || 0}`))))
  }
export function WorkflowStageBar({ caseId, initialWorkflow, onSaveStage } = {}) {
    const [wf, setWf] = useState(initialWorkflow || null)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const suggest = async () => {
      if (!caseId) return
      setBusy(true); setError('')
      try { setWf(await call(`/workbench/workflow-suggest?id=${encodeURIComponent(caseId)}`)) }
      catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    const options = [['intake', '接案'], ['filing', '立案中'], ['arbitration', '仲裁中'], ['awaiting_hearing', '待开庭'], ['trial', '审理中'], ['mediated', '已调解'], ['appeal_window', '上诉期'], ['appeal', '二审中'], ['retrial', '再审中'], ['execution', '执行中'], ['closed', '已结案']]
    return h('div', { 'data-workflow-stage-bar': true },
      h('strong', null, `工作流阶段：${wf?.label || '未确定'}${wf?.locked ? '（已锁定）' : ''}`),
      wf?.clue && h('span', { style: { marginLeft: 8 } }, wf.clue),
      h('div', { style: { display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' } },
        h('select', { value: wf?.stage || '', onChange: (e) => onSaveStage?.(e.target.value, wf?.locked), style: control },
          options.map(([k, l]) => h('option', { key: k, value: k }, l))),
        button('按材料重新推断', () => { void suggest() }, busy)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error))
  }
export function InsightsPanel() {
    const [snap, setSnap] = useState(null)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const load = async () => {
      setBusy(true); setError('')
      try { setSnap(await call('/insights')) } catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    const exportMd = () => {
      if (!snap?.markdown) return
      const blob = new Blob([snap.markdown], { type: 'text/markdown;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url; a.download = `insights-${snap.asOf || 'snapshot'}.md`; a.click()
      URL.revokeObjectURL(url)
    }
    return h('section', { 'data-insights-panel': true },
      h('h4', null, '律师洞察看板（仅集中度候选标签）'),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        button('刷新洞察', () => { void load() }, busy),
        button('导出 Markdown', exportMd, !snap?.markdown)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      snap && h('div', null,
        h('p', null, `时点 ${snap.asOf} · 样本 ${snap.total} 件 · ${snap.note}`),
        h('p', null, `金额（整分）：合计 ${snap.amounts?.totalCents}（${snap.amounts?.note}）`),
        h('p', null, `未采集指标：${(snap.missing || []).join('、')}`)))
  }
export function EnforcementPanel({ caseId } = {}) {
    const [data, setData] = useState(null)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const load = async () => {
      if (!caseId) return
      setBusy(true); setError('')
      try { setData(await call(`/enforcement?caseId=${encodeURIComponent(caseId)}`)) }
      catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    const syncDeadlines = async () => {
      if (!caseId) return
      setBusy(true); setError('')
      try { await call('/enforcement/sync-deadlines', { caseId }); await load() }
      catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    return h('section', { 'data-enforcement-panel': true },
      h('h4', null, '强制执行全流程'),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        button('刷新执行台账', () => { void load() }, busy),
        button('同步期限', () => { void syncDeadlines() }, busy)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      data && h('p', null, `执行依据 ${data.titles?.length || 0}（可申请 ${data.summary?.enforceableTitles || 0}）· 金钱义务 ${data.summary?.moneyObligations || 0} · 非金钱义务 ${data.summary?.nonMoneyObligations || 0} · 措施 ${data.summary?.totalMeasures || 0}`))
  }
