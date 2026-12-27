/* Extracted panel module: panel-group-17.js */
import { api, button, color, control, h, leadCell, useEffect, useState } from './shared-ui.js'

export function ScanSessionPanel({ contract, rootPath, api: requestApi, busy }) {
    const call = requestApi || api
    const [session, setSession] = useState(null), [selected, setSelected] = useState([])
    const [root, setRoot] = useState(rootPath || ''), [scope, setScope] = useState('all')
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [localBusy, setLocalBusy] = useState(false)
    useEffect(() => { setRoot(rootPath || '') }, [rootPath])
    const disabled = busy || localBusy
    const statusLabels = { pending: '待扫描', running: '扫描中', classifying: '归类中', completed: '已完成', staged: '暂存待确认', failed: '失败' }
    const start = async (defer = false) => {
      setLocalBusy(true); setError(''); setNotice('')
      try {
        const v = await call('/folders/scan/start', { ownerType: 'contract', ownerId: contract.id, root, scope: scope.trim() || 'all', ...(defer ? { defer: true } : {}) })
        setSession(v.session); setSelected([])
        setNotice((v.reused ? '已复用活动扫描会话 ' : '扫描会话已创建 ') + v.session.id + ' · ' + (statusLabels[v.session.status] || v.session.status))
      } catch (e) { setError(e.message) } finally { setLocalBusy(false) }
    }
    const refresh = async () => {
      if (!session) return
      try { const v = await call('/folders/scan?id=' + encodeURIComponent(session.id)); setSession(v.session) } catch (e) { setError(e.message) }
    }
    const confirm = async () => {
      if (!session) return
      setLocalBusy(true); setError(''); setNotice('')
      try {
        const ids = selected.length ? selected : (session.candidates || []).filter((c) => c.status !== 'imported').map((c) => c.id)
        const v = await call('/folders/scan/confirm', { sessionId: session.id, ids })
        setSession(v.session); setSelected([])
        setNotice('确认入卷：新增 ' + v.added + ' 件，跳过 ' + (v.skipped?.length || 0) + ' 件')
      } catch (e) {
        setError('确认失败（整批已回滚，无半批正式材料）：' + e.message)
        await refresh()
      } finally { setLocalBusy(false) }
    }
    return h('section', { 'data-scan-session-panel': contract.id, style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 10, margin: '10px 0' } },
      h('h4', { style: { margin: '0 0 6px' } }, '目录自动捕获（扫描会话）'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
        h('input', { 'aria-label': '扫描目录', value: root, onChange: (e) => setRoot(e.target.value), style: { ...control, flex: '1 1 200px' } }),
        h('input', { 'aria-label': '扫描 scope', placeholder: 'scope（默认 all）', value: scope, onChange: (e) => setScope(e.target.value), style: control }),
        button('启动扫描', () => start(false), disabled || !root.trim(), { 'data-scan-start': contract.id }),
        button('刷新会话', refresh, disabled || !session)),
      session && h('div', { 'data-scan-session': session.id },
        h('p', { 'data-scan-status': session.status },
          '状态：' + (statusLabels[session.status] || session.status) + '（' + session.status + '） · 进度 ' + session.progress + '%' +
          (session.status === 'completed' && session.progress < 100 ? '（无 OCR 后处理时封顶 99）' : '')),
        session.error && h('p', { 'data-scan-error': true, role: 'alert', style: { color: color.danger } }, '错误：' + session.error),
        session.recognition?.filesScanned !== undefined && h('p', { style: { color: color.muted } },
          `扫描 ${session.recognition.filesScanned} 文件 · 新候选 ${session.recognition.newCandidates} · 已入卷跳过 ${session.recognition.alreadyImported} · OCR ${session.recognition.ocrConfigured ? '已配置' : '未配置'} · 后处理 ${session.recognition.postprocess || 'skipped'}`),
        (session.candidates || []).length > 0 && h('div', { 'data-scan-candidates': true },
          (session.candidates || []).map((candidate) => h('label', { key: candidate.id, style: { display: 'block', padding: '3px 0' } },
            h('input', { type: 'checkbox', disabled: disabled || candidate.status === 'imported', checked: selected.includes(candidate.id) || candidate.status === 'imported',
              onChange: (e) => setSelected(e.target.checked ? [...selected, candidate.id] : selected.filter((id) => id !== candidate.id)) }),
            candidate.name + ' · ' + candidate.size + 'B · ' + (candidate.status === 'imported' ? '已入卷' + (candidate.evidenceId ? ' ' + candidate.evidenceId : '') : '待确认')))),
        h('div', { style: { display: 'flex', gap: 8, marginTop: 6 } },
          (session.status === 'staged' || session.status === 'completed') && button('确认入卷', confirm, disabled, { 'data-scan-confirm': session.id }),
          session.status === 'failed' && button('重扫', () => start(false), disabled, { 'data-scan-rescan': session.id }))))
  }
const renderArchiveMatrix = ({ matrix, reasons, setReasons, busy, archiveMissing }) => h('table', { 'aria-label': '归档缺件矩阵', style: { width: '100%', borderCollapse: 'collapse', marginBottom: 8 } },
  h('thead', null, h('tr', null, ['项目', '状态', '依据', '衍生件', '带理由归档'].map((t) => h('th', { key: t, style: leadCell }, t)))),
  h('tbody', null, (matrix.rows || []).map((row) => h('tr', { key: row.required_key },
    h('td', { style: leadCell }, row.required_key), h('td', { style: leadCell }, row.state),
    h('td', { style: leadCell }, row.basis || ''), h('td', { style: leadCell }, row.derived_id || '—'),
    h('td', { style: leadCell },
      h('input', { 'aria-label': `归档理由 ${row.required_key}`, placeholder: '缺件理由', value: reasons[row.required_key] || '', onChange: (e) => setReasons({ ...reasons, [row.required_key]: e.target.value }), style: { ...control, width: 120, marginRight: 4 } }),
      button('带理由归档', () => archiveMissing(row.required_key), busy))))))
const renderArchiveOutputs = ({ candidates, derivatives, staging, busy, decideCandidate }) => [
  candidates.length > 0 && h('ul', { key: 'cand', 'data-supervision-candidates': true },
    candidates.map((c) => h('li', { key: `${c.evidenceId}-${c.pageNo}` },
      `第 ${c.pageNo} 页 · 关键词「${c.keyword}」 · ${c.status} · ${c.excerpt || ''} `,
      button('确认', () => decideCandidate(c, false), busy || c.status === 'confirmed'), ' ',
      button('忽略', () => decideCandidate(c, true), busy || c.status === 'ignored')))),
  derivatives.length > 0 && h('ul', { key: 'deriv', 'data-archive-derivatives': true },
    derivatives.map((d) => h('li', { key: d.id }, `${d.fileName} · ${d.kind} · 源 ${d.sourceEvidenceId}@r${d.sourceRevision} · 页映射 ${d.pageMap?.length || 0} 页`))),
  staging && h('div', { key: 'stage', 'data-archive-staging': staging.state },
    h('p', null, `发布状态：${staging.state}${staging.state === 'partial' ? '（存在失败，旧正式产物仍可读）' : ''}`),
    h('ul', null, (staging.results || []).map((r, i) => h('li', { key: r.id || i }, `${r.fileName || r.id}：${r.status}${r.error ? ' · ' + r.error : ''}`)))),
]
export function ArchivePanel({ contractId, domain = 'retainer', api: requestApi }) {
    const call = requestApi || api
    const [matrix, setMatrix] = useState(null), [compact, setCompact] = useState(false), [derivatives, setDerivatives] = useState([]), [staging, setStaging] = useState(null)
    const [candidates, setCandidates] = useState([]), [scanPath, setScanPath] = useState(''), [evidenceId, setEvidenceId] = useState(''), [ruleText, setRuleText] = useState(''), [sourceVersion, setSourceVersion] = useState('v1')
    const [reasons, setReasons] = useState({}), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const refresh = async (nextCompact = compact) => {
      if (!contractId) return
      const q = `ownerType=contract&ownerId=${encodeURIComponent(contractId)}`
      const [m, d, s] = await Promise.all([call(`/archive/matrix?${q}&domain=${encodeURIComponent(domain)}&compact=${nextCompact ? 1 : 0}`), call(`/archive/derivatives?${q}`), call(`/archive/staging?${q}`)])
      setMatrix(m); setDerivatives(d.derivatives || []); setStaging(s.staging || null)
    }
    useEffect(() => { refresh().catch((e) => setError(e.message)) }, [contractId, domain])
    const run = async (fn) => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const owner = { ownerType: 'contract', ownerId: contractId }
    const saveRules = () => run(async () => { await call('/archive/rules/save', { domain, sourceVersion: sourceVersion.trim() || 'v1', required: ruleText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((key) => ({ key, label: key, basis: key })) }); setNotice('归档清单规则已保存'); await refresh() })
    const scanCards = () => run(async () => { const res = await call('/archive/supervision/scan', { evidenceId: evidenceId.trim(), path: scanPath.trim() }); setCandidates(res.candidates || []); setNotice('监督卡候选扫描完成（仅作候选，原件未改）') })
    const decideCandidate = (c, ignore) => run(async () => { const res = await call('/archive/supervision/confirm', { evidenceId: c.evidenceId, pageNo: c.pageNo, confirmedBy: ignore ? '' : '当前律师', ignore }); setCandidates((prev) => prev.map((x) => x.pageNo === c.pageNo && x.evidenceId === c.evidenceId ? { ...x, status: res.status } : x)); setNotice(ignore ? `第 ${c.pageNo} 页已忽略` : `第 ${c.pageNo} 页已确认提取（原件未改）`) })
    const makeA4 = () => run(async () => { await call('/archive/derivatives/a4', { ...owner, sourceEvidenceId: evidenceId.trim(), path: scanPath.trim() }); setNotice('已生成 A4 等比缩放衍生件'); await refresh() })
    const combineAll = () => run(async () => { await call('/archive/derivatives/combine', { ...owner, sourceEvidenceId: evidenceId.trim(), files: scanPath.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) }); setNotice('已生成合订衍生件'); await refresh() })
    const publish = () => run(async () => { const res = await call('/archive/staging/publish', owner); setStaging(res); setNotice(`发布状态：${res.state}${res.state === 'partial' ? '（存在失败产物，旧正式产物仍可读）' : ''}`) })
    const archiveMissing = (requiredKey) => run(async () => { await call('/archive/matrix/archive-missing', { ...owner, requiredKey, stateReason: String(reasons[requiredKey] || '').trim() }); setNotice('缺件已带理由归档（不自动结案）'); await refresh() })
    const noSource = busy || !evidenceId.trim() || !scanPath.trim()
    return h('section', { 'data-archive-panel': contractId || '', style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 10, margin: '10px 0' } },
      h('h4', { style: { margin: '0 0 6px' } }, '合同归档材料（retainer）'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error), notice && h('p', { role: 'status' }, notice),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 } },
        button(compact ? '切换完整视图' : '切换精简视图（分母不变）', () => { const next = !compact; setCompact(next); refresh(next).catch((e) => setError(e.message)) }, busy),
        matrix && h('span', { 'data-archive-denominator': matrix.denominator }, `分母 ${matrix.denominator} 项 · 缺件 ${matrix.missingCount} 项 · ${matrix.ready ? '可归档' : '未齐备'}${matrix.templateMissing ? '（模板未配置）' : ''}`)),
      matrix && renderArchiveMatrix({ matrix, reasons, setReasons, busy, archiveMissing }),
      h('div', { style: { marginBottom: 8 } },
        h('input', { 'aria-label': '规则来源版本', value: sourceVersion, onChange: (e) => setSourceVersion(e.target.value), style: { ...control, width: 100, marginRight: 6 } }),
        h('textarea', { 'aria-label': '规则清单项', placeholder: '每行一条 required 依据', value: ruleText, onChange: (e) => setRuleText(e.target.value), style: { ...control, width: 260, verticalAlign: 'middle', marginRight: 6 } }),
        button('保存规则', saveRules, busy || !ruleText.trim())),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 } },
        h('input', { 'aria-label': '证据 ID', placeholder: 'evidenceId', value: evidenceId, onChange: (e) => setEvidenceId(e.target.value), style: control }),
        h('input', { 'aria-label': '源 PDF 路径', placeholder: 'PDF 路径（合订每行一份）', value: scanPath, onChange: (e) => setScanPath(e.target.value), style: { ...control, minWidth: 220 } }),
        button('扫描监督卡候选', scanCards, noSource), button('生成 A4 衍生件', makeA4, noSource),
        button('合订', combineAll, noSource), button('发布', publish, busy)),
      ...renderArchiveOutputs({ candidates, derivatives, staging, busy, decideCandidate }))
  }
export function ClosingPanel({ contractId, api: requestApi }) {
    const call = requestApi || api
    const [data, setData] = useState(null)
    const [form, setForm] = useState({ actionType: 'consent', sourceKind: 'pa', sourceRef: '', title: '', category: 'Third-party consents', blocking: false, dueOn: '', estimateDays: '' })
    const [evidenceNote, setEvidenceNote] = useState('')
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const refresh = async () => {
      if (!contractId) return
      setData(await call(`/closing?contractId=${encodeURIComponent(contractId)}`))
    }
    useEffect(() => { refresh().catch((e) => setError(e.message)) }, [contractId])
    const run = async (fn) => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const addItem = (e) => {
      e.preventDefault()
      run(async () => {
        await call('/closing/upsert', { contractId, ...form, estimateDays: form.estimateDays === '' ? null : Number(form.estimateDays) })
        setForm({ ...form, sourceRef: '', title: '' }); setNotice('已写入交割清单'); await refresh()
      })
    }
    const setStatus = (item, status) => run(async () => {
      await call('/closing/status', { id: item.id, expectedRevision: item.revision, status, evidence: evidenceNote.trim() ? { note: evidenceNote.trim() } : undefined })
      setNotice(`已更新状态为 ${status}`); await refresh()
    })
    return h('section', { 'data-closing-panel': contractId || '', style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 10, margin: '10px 0' } },
      h('h4', { style: { margin: '0 0 6px' } }, '交割清单驱动（CP / 交付 / 先行义务）'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      data && h('p', { 'data-closing-ready': String(data.ready) },
        data.ready ? '交割清单：已全部满足/豁免（最终放款/交割证书仍由律师控制）' : `未 ready：仍有 ${data.notReadyItems?.length || 0} 项未决`,
        h('span', { style: { marginLeft: 8, color: color.muted } }, data.note || '估算余量非关键路径算法')),
      h('form', { onSubmit: addItem, style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 } },
        h('select', { 'aria-label': '行动类型', value: form.actionType, onChange: (e) => setForm({ ...form, actionType: e.target.value }), style: control },
          ['consent', 'release', 'filing', 'deliverable', 'waiver'].map((v) => h('option', { key: v, value: v }, v))),
        h('select', { 'aria-label': '来源类型', value: form.sourceKind, onChange: (e) => setForm({ ...form, sourceKind: e.target.value }), style: control },
          ['pa', 'dd', 'disclosure', 'summary'].map((v) => h('option', { key: v, value: v }, v))),
        h('input', { 'aria-label': '来源条款', placeholder: '来源条款/ID', value: form.sourceRef, onChange: (e) => setForm({ ...form, sourceRef: e.target.value }), style: control }),
        h('input', { 'aria-label': '标题', placeholder: '交割项标题', value: form.title, onChange: (e) => setForm({ ...form, title: e.target.value }), style: control }),
        h('input', { 'aria-label': '截止日期', placeholder: 'YYYY-MM-DD', value: form.dueOn, onChange: (e) => setForm({ ...form, dueOn: e.target.value }), style: { ...control, width: 115 } }),
        h('input', { 'aria-label': '估时天数', placeholder: '估时天', value: form.estimateDays, onChange: (e) => setForm({ ...form, estimateDays: e.target.value }), style: { ...control, width: 70 } }),
        h('label', null, h('input', { type: 'checkbox', checked: form.blocking, onChange: (e) => setForm({ ...form, blocking: e.target.checked }) }), ' 阻塞'),
        h('button', { type: 'submit', disabled: busy || !form.sourceRef.trim(), style: control }, '新增项')),
      h('div', { style: { marginBottom: 6 } },
        h('input', { 'aria-label': '完成或豁免凭据', placeholder: '凭据（satisfied/waived/replaced 必填）', value: evidenceNote, onChange: (e) => setEvidenceNote(e.target.value), style: { ...control, width: 320 } })),
      data && h('table', { 'aria-label': '交割清单', style: { width: '100%', borderCollapse: 'collapse' } },
        h('thead', null, h('tr', null, ['标题', '分类', '阻塞', '状态', '截止', '阻塞关系/余量', '操作'].map((t) => h('th', { key: t, style: leadCell }, t)))),
        h('tbody', null, (data.items || []).map((item) => h('tr', { key: item.id },
          h('td', { style: leadCell }, item.title),
          h('td', { style: leadCell }, item.category),
          h('td', { style: leadCell }, item.blocking ? '是' : '否'),
          h('td', { style: leadCell }, item.status),
          h('td', { style: leadCell }, item.dueOn || '—'),
          h('td', { style: leadCell }, `blockedBy:${(item.blockedBy || []).length} · slack:${item.slackDays ?? '—'} · ${item.atRisk ? 'at-risk' : 'ok'}`),
          h('td', { style: leadCell },
            ['open', 'satisfied', 'waived', 'replaced', 'pending_countersignature'].map((st) =>
              button(st, () => setStatus(item, st), busy || item.status === st, { key: st, style: { ...control, marginRight: 3, fontSize: 12 } }))))))),
      h('p', { style: { color: color.muted, fontSize: 12 } }, '注：余量提示仅做确定性到期日减估时，估算余量非关键路径算法。'))
  }
export function ReviewSignoffPanel({ review, escalations = [], signoffs = [], signoffSummary = {}, onRefresh, disabled = false }) {
    const [evidenceById, setEvidenceById] = useState({})
    const [decidedBy, setDecidedBy] = useState('')
    const [decision, setDecision] = useState('approved')
    const [reason, setReason] = useState('')
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)
    const run = async (fn) => {
      setBusy(true); setError(''); setNotice('')
      try { await fn(); if (onRefresh) await onRefresh() } catch (e) { setError(e.message || '操作失败') } finally { setBusy(false) }
    }
    const markSent = (esc) => run(async () => {
      const sentEvidence = (evidenceById[esc.id] || '').trim()
      const res = await api('/nonlit/reviews/escalations', { id: review.id, escalationId: esc.id, status: 'sent', sentEvidence })
      if (!res.ok) throw new Error(res.message || '未记录为 sent')
      setNotice('已登记人工发送凭据')
    })
    const addSignoff = () => run(async () => {
      await api('/nonlit/reviews/signoffs', { id: review.id, decided_by: decidedBy, decision, reason, basis_revision: review.revision })
      setDecidedBy(''); setReason(''); setNotice('已记录内档自述签核（attested_unverified）')
    })
    const verify = (s) => run(async () => {
      await api('/nonlit/reviews/signoffs/verify', { id: review.id, signoffId: s.id })
      setNotice('已完成真实权限校验（authority_verified）')
    })
    return h('section', { 'data-review-signoff-panel': review?.id || '', style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 10, margin: '10px 0' } },
      h('h4', { style: { margin: '0 0 6px' } }, '升级路由与双路径签核'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      signoffSummary.clearToSend
        ? h('p', { 'data-clear-to-send': 'true' }, 'Clear to send（已配置角色制度且 authority_verified；不是法律承诺）')
        : h('p', { 'data-clear-to-send': 'false', style: { color: color.muted } }, '未达到 Clear to send（不是法律承诺；不阻断本地编辑与导出）'),
      h('div', { 'data-escalations': true },
        escalations.map((esc) => h('div', { key: esc.id, style: { borderTop: `1px solid ${color.border}`, padding: '6px 0' } },
          h('strong', null, `${esc.approver} · ${esc.status}`),
          esc.draft_ask && h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: 12, margin: '4px 0' } }, esc.draft_ask),
          esc.status === 'drafted' && h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
            h('input', { 'aria-label': '发送凭据', placeholder: '实际发送凭据（未发送勿填）', value: evidenceById[esc.id] || '', onChange: (e) => setEvidenceById({ ...evidenceById, [esc.id]: e.target.value }), style: control }),
            button('登记已发送', () => markSent(esc), disabled || busy))))),
      h('div', { 'data-signoffs': true, style: { marginTop: 8 } },
        signoffs.map((s) => h('div', { key: s.id, style: { borderTop: `1px solid ${color.border}`, padding: '6px 0' } },
          h('span', { 'data-authority-status': s.authority_status },
            s.authority_status === 'authority_verified' ? 'authority_verified' : 'attested_unverified（未验证身份）'),
          s.stale && h('span', { 'data-signoff-stale': 'true', style: { color: color.danger, marginLeft: 6 } }, '旧版本'),
          ` · ${s.decided_by} · ${s.decision} · rev ${s.basis_revision}`,
          s.authority_status !== 'authority_verified' && button('权限校验', () => verify(s), disabled || busy, { style: { ...control, marginLeft: 8 } })))),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 } },
        h('input', { 'aria-label': '签核人（自述）', placeholder: '签核人姓名', value: decidedBy, onChange: (e) => setDecidedBy(e.target.value), style: control }),
        h('select', { 'aria-label': '签核决定', value: decision, onChange: (e) => setDecision(e.target.value), style: control },
          h('option', { value: 'approved' }, 'approved'),
          h('option', { value: 'rejected' }, 'rejected'),
          h('option', { value: 'conditional' }, 'conditional'),
          h('option', { value: 'pending' }, 'pending')),
        h('input', { 'aria-label': '签核理由', placeholder: '理由', value: reason, onChange: (e) => setReason(e.target.value), style: control }),
        button('记录自述签核', addSignoff, disabled || busy || !decidedBy.trim())))
  }
export function MatterGatePanel({ matter, settlement = { offers: [], acceptances: [] }, stale = {}, onRefresh, disabled = false }) {
    const [terms, setTerms] = useState('')
    const [authorizedBy, setAuthorizedBy] = useState('')
    const [authorityBasis, setAuthorityBasis] = useState('')
    const [clearReason, setClearReason] = useState('')
    const [gatePrompt, setGatePrompt] = useState(null)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)
    const run = async (fn) => {
      setBusy(true); setError(''); setNotice('')
      try { await fn(); if (onRefresh) await onRefresh() } catch (e) { setError(e.message || '操作失败') } finally { setBusy(false) }
    }
    const logOffer = () => run(async () => {
      await api('/nonlit/matters/offer', { id: matter.id, terms })
      setTerms(''); setNotice('已登记要约（不会自动结案）')
    })
    const logAcceptance = (confirmed = true) => run(async () => {
      const res = await api('/nonlit/matters/acceptance', { id: matter.id, terms, authorized_by: authorizedBy, authority_basis: authorityBasis, confirmed })
      if (res.gated) { setGatePrompt(res); return }
      setGatePrompt(null); setTerms(''); setAuthorizedBy(''); setAuthorityBasis(''); setNotice('已登记和解接受授权痕迹')
    })
    const clearStale = () => run(async () => {
      await api('/nonlit/matters/stale', { id: matter.id, action: 'clear', reason: clearReason })
      setClearReason(''); setNotice('已清除陈旧旗并保留历史')
    })
    return h('section', { 'data-matter-gate-panel': matter?.id || '', style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 10, margin: '10px 0' } },
      h('h4', { style: { margin: '0 0 6px' } }, '和解要约 / 接受闸 / 陈旧异常'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      stale.flag && h('div', { 'data-matter-stale': 'true', role: 'alert', style: { color: color.danger, marginBottom: 6 } },
        `该未结案事项已超过 30 天未更新（stale_since: ${stale.since || '未知'}）`,
        h('div', { style: { display: 'flex', gap: 6, marginTop: 4 } },
          h('input', { 'aria-label': '更新理由', placeholder: '填写更新理由以清除陈旧旗', value: clearReason, onChange: (e) => setClearReason(e.target.value), style: control }),
          button('清除陈旧旗', clearStale, disabled || busy || !clearReason.trim()))),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 } },
        h('input', { 'aria-label': '和解条款', placeholder: '要约/接受条款摘要', value: terms, onChange: (e) => setTerms(e.target.value), style: control }),
        h('input', { 'aria-label': '授权人', placeholder: 'authorized_by', value: authorizedBy, onChange: (e) => setAuthorizedBy(e.target.value), style: control }),
        h('input', { 'aria-label': '授权依据', placeholder: 'authority_basis', value: authorityBasis, onChange: (e) => setAuthorityBasis(e.target.value), style: control }),
        button('登记要约（不结案）', logOffer, disabled || busy || !terms.trim()),
        button('确认接受和解', () => logAcceptance(true), disabled || busy || !terms.trim())),
      gatePrompt && h('div', { 'data-acceptance-gate': 'true', style: { border: `1px solid ${color.danger}`, padding: 8, margin: '6px 0' } },
        h('p', null, gatePrompt.message),
        h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: 12 } }, JSON.stringify(gatePrompt.onePageSummary, null, 2))),
      h('p', { style: { color: color.muted, fontSize: 12 } },
        `要约记录：${(settlement.offers || []).length} 条 · 实际接受：${(settlement.acceptances || []).length} 条`))
  }
