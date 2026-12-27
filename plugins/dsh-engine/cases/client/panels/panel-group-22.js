/* Extracted panel module: panel-group-22.js */
import { api, button, color, control, h, useEffect, useState } from './shared-ui.js'

export function CourtDeliveryPanel({ api: requestApi, caseId = '' } = {}) {
    const call = requestApi || api
    const [smsText, setSmsText] = useState('')
    const [notices, setNotices] = useState([])
    const [selected, setSelected] = useState(null)
    const [dryRunPlan, setDryRunPlan] = useState(null)
    const [error, setError] = useState('')
    const load = async () => {
      try {
        const res = await call('/incoming-notices/list')
        setNotices(res.notices || [])
      } catch (e) { setError(e.message) }
    }
    const submitSms = async () => {
      setError('')
      try {
        const res = await call('/incoming-notices', { rawSms: smsText })
        setSelected(res.notice)
        setSmsText('')
        await load()
      } catch (e) { setError(e.message) }
    }
    const claim = async (id, cid) => {
      setError('')
      try { const res = await call('/incoming-notices/claim', { id, caseId: cid || caseId }); setSelected(res.notice); await load() }
      catch (e) { setError(e.message) }
    }
    const runDryRun = async (id) => {
      setError('')
      try { setDryRunPlan(await call('/incoming-notices/dry-run', { id })) }
      catch (e) { setError(e.message) }
    }
    useEffect(() => { load() }, [])
    return h('section', { 'data-p11-w55-court-delivery': true, style: { border: `1px solid ${color.border}`, borderRadius: 8, padding: 12, marginTop: 12 } },
      h('h3', null, '法院送达（解析 / 候选 / 逐链接下载 / 归档 partial / dry-run 恢复）'),
      h('p', { role: 'note', style: { color: color.muted } }, '未认案列表仅显示本人提交；短信接收时间与法律送达认定分列显示，归档与通知状态独立呈现。'),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        h('textarea', { value: smsText, onChange: (e) => setSmsText(e.target.value), placeholder: '粘贴法院送达短信原文', rows: 2, style: { ...control, flex: 1 } }),
        button('解析并登记', submitSms)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      h('ul', null, notices.map((n) => h('li', { key: n.id },
        `${n.id} · ${n.status} · 归档=${n.archiveStatus} · 通知=${n.notificationStatus} · 接收 ${n.receivedAt} · 送达认定 ${n.legalServiceConfirmed ? '已确认' : '待核定'} `,
        button('查看', () => setSelected(n)),
        button('dry-run 恢复预览', () => runDryRun(n.id))))),
      selected && h('div', { 'data-court-delivery-detail': true, style: { marginTop: 8 } },
        h('p', null, `案号：${(selected.parsed?.caseNumbers || []).join('、') || '未识别'} · 缺失附件：${(selected.archiveMissingItems || []).join('、') || '无'}`),
        (selected.candidates || []).map((c) => h('div', { key: c.caseId },
          `${c.title || c.caseId}（${(c.reasons || []).join('，')}）`,
          button('确认归属本案', () => claim(selected.id, c.caseId))))),
      dryRunPlan && h('pre', { 'data-court-delivery-dryrun': true, style: { fontSize: 11 } }, JSON.stringify(dryRunPlan.plan || [], null, 2)))
  }
export function CourtFilingPanel({ api: requestApi, caseId = '' } = {}) {
    const call = requestApi || api
    const [filingType, setFilingType] = useState('civil')
    const [jobs, setJobs] = useState([])
    const [receiptNo, setReceiptNo] = useState('')
    const [captchaAnswer, setCaptchaAnswer] = useState('')
    const [error, setError] = useState('')
    const load = async () => {
      try { const res = await call('/court-filing/jobs'); setJobs(res.jobs || []) }
      catch (e) { setError(e.message) }
    }
    const confirmReceipt = async (id) => {
      setError('')
      try { await call('/court-filing/jobs/confirm-manual', { id, receiptNo }); setReceiptNo(''); await load() }
      catch (e) { setError(e.message) }
    }
    const submitCaptcha = async (j) => {
      setError('')
      try { await call('/court-filing/jobs/captcha', { id: j.id, round: j.captchaRound, answer: captchaAnswer }); setCaptchaAnswer(''); await load() }
      catch (e) { setError(e.message) }
    }
    useEffect(() => { load() }, [])
    return h('section', { 'data-p11-w55-court-filing': true, style: { border: `1px solid ${color.border}`, borderRadius: 8, padding: 12, marginTop: 12 } },
      h('h3', null, '人民法院在线服务 · 在线立案批填'),
      h('p', { role: 'note', style: { color: color.muted } }, '请在官方界面完成送达地址、签章与最终提交；未提交状态不显示回执或立案成功宣称。'),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        h('select', { value: filingType, onChange: (e) => setFilingType(e.target.value), style: control },
          h('option', { value: 'civil' }, '民事一审（6 步）'),
          h('option', { value: 'execution' }, '申请执行（5 步）')),
        button('刷新立案任务', load)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      h('ul', null, jobs.map((j) => h('li', { key: j.id },
        `${j.id} · ${j.filingType} · ${j.status} · 签章调用=${j.sealCallCount} · 提交=${j.submitted ? '已人工登记回执' : '未提交'} `,
        j.captchaPending && h('span', null,
          h('input', { value: captchaAnswer, onChange: (e) => setCaptchaAnswer(e.target.value), placeholder: `第 ${j.captchaRound} 轮验证码`, style: control }),
          button('提交验证码', () => submitCaptcha(j))),
        j.status === 'preview' && h('span', null,
          h('input', { value: receiptNo, onChange: (e) => setReceiptNo(e.target.value), placeholder: '人工登记官方回执号', style: control }),
          button('登记回执', () => confirmReceipt(j.id)),
          button('释放浏览器', () => call('/court-filing/jobs/release-browser', { id: j.id }).then(load))),
        j.status === 'running' && button('取消', () => call('/court-filing/jobs/cancel', { id: j.id }).then(load))))))
  }
export function CaseQaPanel({ caseId, threads = [], coverage = null, onNewQa, onClear } = {}) {
    return h('section', { 'data-p12-w51-case-qa': true, style: { border: `1px solid ${color.border}`, padding: 10, borderRadius: 6 } },
      h('h4', null, `案件绑定问答 · ${caseId || ''}`),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 } },
        button('发起新问答', () => onNewQa?.(caseId)),
        button('清除本案问答映射', () => onClear?.(caseId))),
      coverage && h('div', { 'data-coverage-summary': true, style: { fontSize: 12 } },
        `已覆盖 ${coverage.included ?? 0} · 未覆盖 ${coverage.truncatedUnread ?? 0} · 首块节选：${coverage.firstTruncated ? '是' : '否'} · OCR 部分：${(coverage.partial || []).length} · 过期：${(coverage.stale || []).length}`),
      h('ul', null, threads.map((t) => h('li', { key: t.threadId || t.id }, `${t.threadId}（引用 ${(t.selectedRefs || []).length} 条）`))))
  }
export function OutputsChainPanel({ outputs = [], onSupersede, onAdopt } = {}) {
    return h('section', { 'data-p12-w51-outputs-chain': true, style: { border: `1px solid ${color.border}`, padding: 10, borderRadius: 6 } },
      h('h4', null, '技能产出版本链'),
      outputs.length === 0
        ? h('p', null, '暂无技能产出记录。')
        : h('ul', null, outputs.map((o) => h('li', { key: o.id, 'data-output-depth': o.depth },
          h('strong', null, `[${o.chainKind} · d${o.depth}] ${o.skillName}@${o.skillVersion}`),
          h('span', { style: { marginLeft: 8, fontSize: 12 } }, `doc:${o.docId}@r${o.docRevision} · ${o.superseded ? '已作废（保留引用）' : o.confirmState}`),
          h('div', { style: { display: 'flex', gap: 6, marginTop: 4 } },
            !o.superseded && button('作废', () => onSupersede?.(o.id)),
            button('采纳', () => onAdopt?.(o.id)))))))
  }
export function RoutingConfirmCard({ candidates = [], fixedCaseId = '', onConfirm, onReject } = {}) {
    if (fixedCaseId) {
      return h('div', { 'data-p12-w51-routing-fixed': true, style: { fontSize: 12, padding: 6 } }, `本会话已绑定案件：${fixedCaseId}`)
    }
    return h('div', { 'data-p12-w51-routing-card': true, role: 'region', 'aria-label': '案件路由确认', style: { border: `1px solid ${color.border}`, padding: 8, borderRadius: 6 } },
      h('strong', null, '请确认是否绑定候选案件（未确认前不会注入候选案材料）：'),
      h('ul', null, candidates.slice(0, 5).map((c) => h('li', { key: c.caseId, style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 4 } },
        h('span', null, `${c.caseNo || c.caseId} · ${c.party || '—'} · 分数 ${c.score}（${(c.matchedFields || []).join(',')}）`),
        button('确认绑定', () => onConfirm?.(c.caseId)),
        button('拒绝', () => onReject?.(c.caseId))))))
  }
export function SimulationPanel({ assets = [], sessions = [], onInstall, onStart, onPause, onResume, onEnd } = {}) {
    return h('section', { 'data-p12-w51-simulation': true, style: { border: `1px solid ${color.border}`, padding: 10, borderRadius: 6 } },
      h('h4', null, '庭审三角色模拟（私密模拟隔离面未就绪，仅禁工具）'),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 } },
        button('安装三角色预设', () => onInstall?.()),
        ['courtroom-plaintiff', 'courtroom-judge', 'courtroom-defendant'].map((slug) =>
          button(`启动 ${slug}`, () => onStart?.({ roleSlug: slug, stage: '举证质证' })))),
      h('div', { style: { fontSize: 12 } }, `已安装角色：${assets.map((a) => `${a.slug}${a.customized ? '(已自定义跳过覆盖)' : ''}`).join('、') || '无'}`),
      h('ul', null, sessions.map((s) => h('li', { key: s.id },
        `${s.stage} · ${s.roleSlug} · ${s.status}（可见 ${(s.visibleRefs || []).length} 条）`,
        s.status === 'active' && button('暂停', () => onPause?.(s.id)),
        s.status === 'paused' && button('继续', () => onResume?.(s.id)),
        s.status !== 'ended' && button('结束', () => onEnd?.(s.id))))))
  }
export function EvidenceSearchHitRow({ hit, onJump } = {}) {
    if (!hit) return null
    const range = hit.physicalPageRange
      ? `第 ${hit.physicalPageRange.firstPage}${hit.physicalPageRange.lastPage !== hit.physicalPageRange.firstPage ? `–${hit.physicalPageRange.lastPage}` : ''} 页`
      : '无页范围（未建立页卡索引）'
    const typeLabel = { title: '标题命中', fulltext: '全文命中（不代表全卷已读）', pageCard: '页卡理解命中' }[hit.hitType] || hit.hitType
    return h('div', { 'data-p05-w22-hit': hit.sourceId || '', style: { borderBottom: `1px solid ${color.border}`, padding: '6px 0' } },
      h('strong', null, `${hit.evidence?.name || hit.sourceId || ''} · r${hit.revision || 1}`),
      h('span', { style: { marginLeft: 8, color: color.muted } }, `${hit.volumeId ? `卷宗 ${hit.volumeId} · ` : ''}${range} · ${typeLabel}`),
      hit.staleRevisionNotice && h('p', { role: 'note', style: { color: color.danger, margin: '2px 0' } }, hit.staleRevisionNotice),
      hit.quote && h('p', { style: { margin: '2px 0', color: color.muted } }, hit.quote),
      button('回原页查看', () => onJump?.({ sourceId: hit.sourceId, revision: hit.revision, volumeId: hit.volumeId, firstPage: hit.physicalPageRange?.firstPage || 1, lastPage: hit.physicalPageRange?.lastPage || 1 })))
  }
export function GroundedSanitizePanel({ result, enabled = true, onToggle } = {}) {
    return h('section', { 'data-p05-w22-grounded': true, style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 8, marginTop: 8 } },
      h('label', null,
        h('input', { type: 'checkbox', checked: enabled, onChange: (e) => onToggle?.(e.target.checked) }),
        ' 启用 grounded 块净化（跨案/伪块/旧版/读失败自动剥锚）'),
      result && h('div', { style: { marginTop: 6, fontSize: 12 } },
        h('p', null, `状态：${result.status} · 保留 ${result.keptIds?.length || 0} · 剥离 ${result.stripped?.length || 0} · 待核 ${result.needsReviewIds?.length || 0}`),
        (result.stripped || []).length > 0 && h('ul', null, result.stripped.map((s) => h('li', { key: s.id }, `已剥离 ${s.id}：${s.reason}`)))))
  }
export function ProjectDocsChatPanel({ api: requestApi, projectId, onExportDraft } = {}) {
    const call = requestApi || api
    const [docs, setDocs] = useState([])
    const [threads, setThreads] = useState([])
    const [error, setError] = useState('')
    const load = async () => {
      if (!projectId) return
      setError('')
      try {
        const [dRes, tRes] = await Promise.all([
          call(`/nonlit/projects/documents/list?project_id=${encodeURIComponent(projectId)}`),
          call(`/nonlit/projects/threads/list?project_id=${encodeURIComponent(projectId)}`),
        ])
        setDocs(dRes.documents || [])
        setThreads(tRes.threads || [])
      } catch (e) { setError(e.message) }
    }
    useEffect(() => { load() }, [projectId])
    return h('section', { 'data-p05-w22-project-chat': true, style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 8, marginTop: 8 } },
      h('h4', null, '项目已选文稿与关联线程（仅在本项目内可读）'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      h('p', null, `已选文稿 ${docs.length} 份 · 关联线程 ${threads.length} 条`),
      threads.map((t) => h('div', { key: t.thread_id, style: { display: 'flex', gap: 8, alignItems: 'center' } },
        h('span', null, t.thread_id),
        button('导出底稿', () => onExportDraft?.(t.thread_id)))))
  }
export function CourtFilingEnvTab({ api: requestApi = api } = {}) {
    const [report, setReport] = useState(null)
    const [jobs, setJobs] = useState([])
    const [busy, setBusy] = useState(false)
    const [err, setErr] = useState('')
    const load = async (force = false) => {
      try {
        const [r, j] = await Promise.all([requestApi(force ? '/court-filing/report?force=1' : '/court-filing/report'), requestApi('/court-filing/env-jobs')])
        setReport(r)
        setJobs(Array.isArray(j?.jobs) ? j.jobs : [])
      } catch (e) { setErr(e?.message || '读取环境报告失败') }
    }
    useEffect(() => { void load(false) }, [])
    const missingKeys = (report?.components || []).filter((c) => c.status !== 'ok').map((c) => c.key)
    const handleRepair = async () => {
      setBusy(true); setErr('')
      try {
        await requestApi('/court-filing/install', { components: missingKeys })
        await load(true)
      } catch (e) { setErr(e?.message || '修复启动失败') } finally { setBusy(false) }
    }
    const handleCancel = async (jobId) => {
      try { await requestApi('/court-filing/cancel', { jobId }); await load(false) } catch (e) { setErr(e?.message || '取消失败') }
    }
    return h('section', { 'data-p13-w53-filing-env': true, style: { border: `1px solid ${color.border}`, padding: 12, borderRadius: 6 } },
      h('h3', null, '立案环境体检与一键修复'),
      err && h('p', { role: 'alert', style: { color: color.danger } }, err),
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
        button('重新检测', () => void load(true), busy),
        report?.verdict === 'repairable' && button('一键修复缺失组件', () => void handleRepair(), busy)),
      report && h('table', { style: { width: '100%', fontSize: 12, marginBottom: 8 } },
        h('tbody', null, (report.components || []).map((c) => h('tr', { key: c.key, 'data-component-key': c.key },
          h('td', null, c.label),
          h('td', null, c.status === 'ok' ? 'ok' : c.status === 'missing' ? '缺失' : '失败'),
          h('td', null, c.detail || '—'))))),
      jobs.length > 0 && h('div', { 'data-p13-w53-jobs': true, style: { fontSize: 12 } },
        jobs.slice(0, 10).map((j) => h('div', { key: j.id, style: { borderTop: `1px solid ${color.border}`, padding: '4px 0' } },
          h('strong', null, `${j.component} · ${j.status === 'interrupted' ? '应用重启中断，可复跑续补' : j.status}`),
          j.status === 'running' && button('取消安装', () => void handleCancel(j.id)),
          j.lines && h('pre', { style: { margin: '4px 0', whiteSpace: 'pre-wrap' } }, j.lines)))),
      h('p', { role: 'note', style: { fontSize: 12, color: color.muted, marginTop: 8 } },
        '环境就绪仅代表本机运行面可用；法院登录与填单执行未启用（自动网上立案不在产品范围）'))
  }
export function YuandianInvestigationPanel({ caseId, api: requestApi = api } = {}) {
    const call = requestApi || api
    const [status, setStatus] = useState(null)
    const [selectedIds, setSelectedIds] = useState([])
    const [err, setErr] = useState('')
    const load = async () => {
      if (!caseId) return
      try {
        const res = await call('/execution-investigation/yuandian/status?caseId=' + encodeURIComponent(caseId))
        setStatus(res)
      } catch (e) { setErr(e?.message || '读取调查状态失败') }
    }
    useEffect(() => { void load() }, [caseId])
    const hints = status?.run?.pendingHints || []
    const toggle = (id) => setSelectedIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])
    const continueP2 = async () => {
      setErr('')
      try {
        await call('/execution-investigation/yuandian/p2', { caseId, runId: status?.run?.stage === 'P2' ? status.run.id : undefined, selectedHintIds: selectedIds })
        setSelectedIds([])
        await load()
      } catch (e) { setErr(e?.message || '继续深挖失败') }
    }
    return h('section', { 'data-p05-w58-yuandian': true, style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 10, marginTop: 10 } },
      h('h4', null, '被执行人调查 · P1 风险评估与 P2 多轮深挖'),
      err && h('p', { role: 'alert', style: { color: color.danger } }, err),
      status?.stale && h('p', { role: 'alert', style: { color: color.danger } }, '委托人或材料版本已变更，旧报告只读不冒当前。'),
      status?.run && h('div', { style: { fontSize: 12 } },
        h('p', null, `阶段 ${status.run.stage} · 第 ${status.run.round} 轮 · 状态 ${status.run.status} · 调用 ${status.run.callsUsed}/${status.run.maxCalls} · 费用 ${status.run.costTotal} · 停止原因 ${status.run.stopReason || '—'}`),
        status.run.reportDocId && h('p', null, `报告版本：${status.run.reportDocId}@r${status.run.reportDocRevision || 1}`),
        status.run.failures?.length > 0 && h('p', { style: { color: color.danger } }, `失败端点：${status.run.failures.map((f) => `${f.endpoint}(${f.error})`).join('、')}（不得视为未发现）`),
        hints.length > 0 && h('div', null,
          h('strong', null, `待选深挖线索（dig_hints，${hints.length} 条）`),
          hints.map((hint) => h('label', { key: hint.id, style: { display: 'block', fontSize: 12 } },
            h('input', { type: 'checkbox', checked: selectedIds.includes(hint.id), onChange: () => toggle(hint.id) }),
            `[${hint.kind}] ${hint.target} — ${hint.reason}`)),
          button('按所选线索继续深挖（P2）', () => void continueP2(), !selectedIds.length))),
      h('p', { role: 'note', style: { fontSize: 12, color: color.muted, marginTop: 6 } },
        '本报告含原件定位和未覆盖范围，不称全无风险；自然人无身份证接口仅标覆盖限制与疑似同名。'))
  }
export function renderMailTemplatePicker({ templates = [], onSelect } = {}) {
    return h('div', { 'data-p02-w53-mail-template-picker': true, style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
      (Array.isArray(templates) ? templates : []).map((tpl) => h('button', {
        key: tpl.id,
        type: 'button',
        onClick: () => onSelect?.(tpl),
      }, tpl.name || tpl.id)))
  }
export function renderTextBlockInsert({ blocks = [], onInsert } = {}) {
    return h('div', { 'data-p02-w53-case-text-block-insert': true, style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
      (Array.isArray(blocks) ? blocks : []).map((b) => h('button', {
        key: b.id,
        type: 'button',
        onClick: () => onInsert?.(b),
      }, `${b.folder ? b.folder + '/' : ''}${b.name}`)))
  }
export function VolumePasswordRow({ volumeId = '', state = 'unset', error = '', onSetPassword } = {}) {
    const label = state === 'set' ? '已设' : state === 'input_required' ? '需输入' : '未设'
    return h('div', { 'data-p10-w58-volume-password': volumeId || '1', 'data-state': state, style: { display: 'flex', gap: 8, alignItems: 'center' } },
      h('span', null, `卷宗密码状态：${label}`),
      h('button', { type: 'button', onClick: () => onSetPassword?.(volumeId) }, '设置密码'),
      error && h('span', { role: 'alert' }, error))
  }
