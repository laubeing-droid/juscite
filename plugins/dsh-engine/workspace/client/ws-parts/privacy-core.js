import { h, Fragment, useState, useEffect, useRef, control, WS_ROOT, API_ROOT } from './api.js'

export const privacyMessages = {
  privacy_mode_required: '请先开启隐私保护，再在本机处理材料。', privacy_gate_unavailable: '联网保护状态无法确认，请刷新状态后重试。',
  privacy_engine_unavailable: '本机脱敏引擎暂不可用，材料未改交其他服务。', model_unavailable: '本机识别模型不可用，请检查已接入引擎的模型配置。',
  ner_disabled: '本机识别未启用，任务未创建。', anonymizer_root_not_configured: '尚未接入本机脱敏引擎。', anonymizer_engine_dist_missing: '本机脱敏引擎安装不完整。',
  text_required: '请输入需要处理的文字。', text_too_long: '文字超过此本机入口的长度上限。',
  privacy_file_format_unsupported: '此入口只接收列出的文本格式，不能处理 PDF、Office 或图片。', privacy_file_too_large: '文件超过此本机入口的大小上限。',
  privacy_file_encoding_invalid: '文件不是有效 UTF-8 文本，请使用正确编码的文本副本。', privacy_file_base64_invalid: '文件传输未完成，请重新选择文件。',
  job_not_found: '未找到本机任务，请核对任务是否仍在当前引擎中。', job_not_ready: '任务尚未完成复核与签署。', delivery_blocked: '尚不能领取，请在本机复核页完成全部必需项并签署。',
  signed_plan_required: '请先在本机复核页签署，再领取脱敏稿。', map_unavailable: '当前任务的本机还原映射不可用。',
  access_login_required: '请先登录本机账户。', access_step_up_required: '此操作需要重新验证身份。',
  privacy_document_not_configured: '尚未接入原格式文件的本机复核入口。', privacy_document_node26_required: '原格式复核需要已核实的 Node 26 运行器，当前任务未启动。',
  privacy_document_cli_unavailable: '本机脱敏器的公开复核入口不可用。', privacy_document_not_found: '此任务已随本机服务结束，请重新选择材料。',
  source_revision_changed: '源已更新须重审，请刷新并重新选取原件。',
  privacy_pdf_encrypted: '此 PDF 已加密，无法提交复核。', privacy_pdf_uninspectable: '此 PDF 无法可靠读取，未提交复核。',
  privacy_pdf_review_dependency_unavailable: '本机缺少 PDF 复核组件，未生成交付文件。',
  privacy_document_not_signed: '复核尚未签署，没有可领取的原格式文件。', privacy_document_restore_irreversible: 'PDF 与图片采用不可逆烧录，不能还原原值。',
  privacy_document_format_unsupported: '请选择支持的 Word、表格、PDF 或图片文件。',
  privacy_rules_not_configured: '尚未配置同一本机规则文件，请在本机引擎设置中保存路径并重启。', privacy_source_changed: '保留的来源文件已改变，不能领取；请重新登记原件。',
  privacy_review_cancel_required: '请先取消当前复核，再重新处理。', privacy_pending_revision_conflict: '这条记录已更新，请刷新后再操作。',
  privacy_rule_context_selection_required: '此案件有多个有效规则域，请明确选择本次复核上下文。', privacy_context_archived: '原绑定上下文已归档，请明确选择可用上下文后重开复核。',
  privacy_rule_context_case_mismatch: '所选规则上下文属于其他案件，不能用于此材料。', privacy_legacy_rule_migration_required: '本次作用域尚有未迁入旧规则，请到规则管理明确迁入原作用域后再复核。',
  privacy_scope_revision_conflict: '专用规则版本已改变，请重新载入后操作。', privacy_pending_attachment_reselection_required: '请明确确认旧附件由当前选择的来源替代。',
  rules_revision_conflict: '全局规则已改变，请重新载入表单再保存。',
}

export const privacyScopeLabels = {
  'pi-model-provider': '对话与摘要模型', 'runtime-mcp-provider': '远程工具连接与调用', 'model-provider': '对话与摘要模型',
  'runtime-mcp': '远程工具连接与调用', 'runtime-gated-law-updates': '法库在线更新', 'runtime-gated-model-probes': '模型连接测试',
  'runtime-gated-support': '诊断上传', 'runtime-plugin-fetch': '插件联网读取', 'desktop-network': '桌面联网请求',
  'knowledge-model-provider': '知识库模型处理', 'compliance-model-provider': '合规模型处理',
}
const PRIVACY_TYPE_LABELS = {
  person_name: '姓名', organization: '机构', case_number: '案号', id_card: '身份证', mobile: '手机号', landline: '固定电话',
  bank_card: '银行卡', email: '电子邮箱', address: '地址', passport: '护照', credit_code: '信用代码', vehicle_plate: '车牌',
  secret: '秘密', face: '人脸', seal: '印章',
}
const DOC_STATUS_LABELS = {
  preparing: '正在准备', review_required: '等待人工复核与签署', done: '已签署，可领取', failed: '未完成',
  cancelled: '已取消', cleanup_failed: '清理失败', cleaned: '已清理', interrupted: '上轮复核已中断，须重新复核',
}
const DOC_PHASES = {
  starting: '准备任务', 'loading-engine': '加载本机引擎', 'securing-vault': '准备私有存储',
  'reading-file': '读取所选文件', 'opening-review': '打开本机复核', reviewing: '等待逐项复核与签署',
}
const DECISION_MESSAGES = {
  privacy_rule_persistence_unavailable: '暂时无法记住修改；请选择“仅本次”，或检查本机规则设置后刷新。尚未改动这处候选。',
  privacy_review_owner_unavailable: '暂时无法连接本机复核，请检查引擎设置后重新进入。',
  privacy_review_high_risk_whitelist_forbidden: '该高风险类型不能保存为持久白名单；当前误报仍可选择“仅本次”纠正。',
  privacy_review_type_occurrence_only: '当前类型没有明确的十五类对应，请选择“仅本次”。',
  privacy_review_reference_conflict: '本次复核已更换，请重新载入候选并核对。',
  privacy_review_revision_conflict: '本机复核已有变化，请刷新候选并重新核对。',
  privacy_scope_revision_conflict: '规则版本已有变化，请刷新候选后重试。',
  privacy_visual_review_scope_unavailable: '视觉材料请在其本机复核页处理；这里不把框选误报冒充文本白名单。',
}

let privacyState = { value: null, error: '' }, privacyPending = null, privacyTimer = null, privacyChanging = false
const privacyListeners = new Set()
const publishPrivacy = patch => { privacyState = { ...privacyState, ...patch }; for (const l of privacyListeners) l() }

export async function privacyRequest(action, body) {
  const r = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(WS_ROOT + '/privacy/' + action, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
  const value = JSON.parse(r.body)
  if (!r.ok || value.ok === false) throw Object.assign(new Error(privacyMessages[value.error] || '本机隐私操作未完成，请刷新状态或重试。'), { errors: value.errors })
  return value
}

export function refreshPrivacy() {
  if (privacyPending) return privacyPending
  if (privacyChanging) return Promise.resolve()
  privacyPending = privacyRequest('state').then(value => publishPrivacy({ value, error: '' }), () => publishPrivacy({ error: '未能读取隐私状态，保护开关尚未确认。' })).finally(() => { privacyPending = null })
  return privacyPending
}

export function usePrivacy() {
  const [state, setState] = useState(privacyState)
  useEffect(() => {
    const listener = () => setState(privacyState); privacyListeners.add(listener); listener()
    if (privacyListeners.size === 1) { void refreshPrivacy(); privacyTimer = setInterval(() => { if (!document.hidden) void refreshPrivacy() }, 15000) }
    return () => { privacyListeners.delete(listener); if (!privacyListeners.size) { clearInterval(privacyTimer); privacyTimer = null } }
  }, [])
  return state
}

export async function changePrivacy(enabled) {
  privacyChanging = true
  try { if (privacyPending) await privacyPending; await privacyRequest('mode', { enabled }) }
  finally { privacyChanging = false; await refreshPrivacy() }
}

export async function openPrivacyUrl(value) {
  const parsed = new URL(value)
  if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' || parsed.username || parsed.password) throw new Error('复核与还原只允许打开本机地址')
  await window.dsGui.openExternal(parsed.href)
}

export const downloadPrivateBytes = (bytes, name) => {
  const href = URL.createObjectURL(new Blob([bytes])), link = document.createElement('a')
  link.href = href; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(href), 1000)
}

export const encodePrivateBytes = bytes => {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
  return btoa(binary)
}

export async function privacyCases() {
  const reply = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(API_ROOT + 'juscite-cases/workbench/cases', 'GET')
  const value = JSON.parse(reply.body)
  if (!reply.ok || !Array.isArray(value.cases)) throw Error('案件来源暂不可读取；可继续使用无案件绑定的项目域。')
  return value.cases
}

export function PrivacyBadge({ onNavigateApplication }) {
  const { value, error } = usePrivacy(), [busy, setBusy] = useState(false), [failure, setFailure] = useState('')
  const known = !error && value?.gateAvailable && typeof value.enabled === 'boolean'
  return h('div', { className: 'juscite-privacy-badge', 'data-privacy-enabled': known ? String(value.enabled) : 'unknown' },
    h('button', {
      type: 'button', role: 'switch', 'aria-checked': known ? value.enabled : false, 'aria-label': '本机隐私保护', disabled: busy || !known,
      title: error || failure || '开启后暂停已接线的模型、检索和远程工具。本机查看与脱敏仍可使用。',
      onClick: async () => { setBusy(true); setFailure(''); try { await changePrivacy(!value.enabled) } catch (e) { setFailure(e.message) } finally { setBusy(false) } },
    }, h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, 'aria-hidden': true },
      h('path', { d: 'M12 3 4 6v6c0 4 4 7 8 9 4-2 8-5 8-9V6l-8-3Z' }), known && value.enabled && h('path', { d: 'm8 12 3 3 5-6' })),
    busy ? '正在切换…' : !known ? '隐私状态待确认' : value.enabled ? '隐私保护已开启' : '开启隐私保护'),
    h('button', { type: 'button', className: 'juscite-privacy-open', onClick: () => { if (!onNavigateApplication?.('workspace-privacy')) setFailure('本机脱敏页面尚未就绪，请重试') }, 'aria-label': '打开本机脱敏', title: '本机脱敏、复核与还原' }, '本机脱敏'),
    failure && h('span', { role: 'alert', className: 'juscite-privacy-inline-error' }, failure))
}

export function PrivacyRuleBinding({ caseId, onCaseChange, contextId, onContextChange, disabled = false }) {
  const [cases, setCases] = useState([]), [contexts, setContexts] = useState([]), [failure, setFailure] = useState(''), [loading, setLoading] = useState(false)
  const load = async () => {
    setLoading(true); setFailure('')
    const values = await Promise.allSettled([privacyCases(), privacyRequest('contexts')])
    if (values[0].status === 'fulfilled') setCases(values[0].value); else setFailure(values[0].reason.message)
    if (values[1].status === 'fulfilled') setContexts(values[1].value.contexts); else setFailure('上下文来源暂不可读取，提交时仍由拥有者核验。')
    setLoading(false)
  }
  useEffect(() => { void load() }, [])
  return h('fieldset', { style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 12, margin: '12px 0' } }, h('legend', null, '本次材料的规则作用域'),
    h('label', null, '关联案件（可选）', h('select', { style: control, value: caseId || '', disabled, onChange: e => { onCaseChange(e.target.value); onContextChange('') }, 'aria-label': '隐私材料关联案件' },
      h('option', { value: '' }, '不关联案件'), caseId && !cases.some(r => r.id === caseId) && h('option', { value: caseId }, '当前已绑定案件'), cases.map(r => h('option', { key: r.id, value: r.id }, r.title || r.id)))),
    h('label', null, '本次复核上下文', h('select', { style: control, value: contextId || '', disabled, onChange: e => onContextChange(e.target.value), 'aria-label': '本次复核上下文' },
      h('option', { value: '' }, '自动：唯一案件域；其余使用全局与来源规则'), contexts.filter(r => !r.archived && (!r.caseId || r.caseId === caseId)).map(r => h('option', { key: r.id, value: r.id }, r.name)))),
    h('p', { className: 'juscite-privacy-help' }, '在审材料不会自动换规则。多个案件域须明确选择；选择其他案件的域会被拒绝。'),
    failure && h('p', { role: 'status' }, failure),
    h('button', { type: 'button', className: 'juscite-privacy-button', disabled: loading, onClick: () => void load() }, '刷新规则作用域'))
}

export function PrivacyWhitelistType({ types = [], value, onChange, label }) {
  return h('label', null, label, h('select', { style: control, value, onChange: e => onChange(e.target.value), 'aria-label': label },
    h('option', { value: '' }, '新增白名单前请选择敏感类型'), types.map(t => h('option', { key: t, value: t }, PRIVACY_TYPE_LABELS[t] || t))))
}

export function PrivacyReviewDecisions({ source, enabled, onPaused, imported = [] }) {
  const [review, setReview] = useState(null), [index, setIndex] = useState(''), [scope, setScope] = useState('source')
  const [confirmed, setConfirmed] = useState(false), [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [error, setError] = useState('')
  useEffect(() => { setReview(null); setIndex(''); setScope('source'); setConfirmed(false); setNotice(''); setError('') }, [source.id, source.reviewRef])
  const load = async () => {
    const v = await privacyRequest('review-candidates', { id: source.id })
    setReview(v); setConfirmed(false); if (v.persistenceAvailable === false) setScope('occurrence')
    setIndex(cur => v.candidates.some(r => String(r.index) === cur) ? cur : '')
  }
  const run = async action => { setBusy(true); setError(''); try { await action() } catch (f) { setError(DECISION_MESSAGES[f.message] || f.message) } finally { setBusy(false) } }
  const onSubmit = event => {
    event.preventDefault()
    void run(async () => {
      const value = await privacyRequest('review-decision', { id: source.id, index: Number(index), ruleScope: scope, confirmReviewed: confirmed, expectedReviewRef: review.reviewRef, expectedEventCount: review.eventCount, expectedRevision: review.revisions[scope] })
      setNotice(value.partial ? (value.error === 'privacy_review_concurrent_decision' ? '本次决定与其他编辑交错，复核已暂停；保留来源及决定记录，需重新启动并核对，不会交付。' : (value.ruleApplied ? '本次决定及全局规则已生效，但登记回执未完成：' : '本次决定已应用，但规则尚未保存：') + value.error + '。刷新后可重试；尚未签署。') : scope === 'occurrence' ? '仅保留本次候选，未新增持久规则；尚未签署。' : value.deduped ? (value.ruleActive === false ? '已有相同规则已被人工停用，本次未启用或提升版本；尚未签署。' : '已有相同规则，未重复新增或提升版本；尚未签署。') : '本次决定已应用，并保存到所选作用域；后续复核使用新规则，尚未签署。')
      if (value.reviewPaused) { setReview(null); setConfirmed(false); onPaused('复核已暂停，来源与决定记录已保留；请从此来源重新启动并核对，尚未签署或交付。'); return }
      await load()
    })
  }
  return h('section', { 'aria-label': '复核误报决定' }, h('h4', null, '本次误报与规则复用'),
    h('p', null, '请先打开上方本机复核页，对照候选类型及同一位置范围 [起点,终点) 核对对象。这里不显示原文；此操作不签署或交付材料。'),
    h('button', { type: 'button', className: 'juscite-privacy-button', disabled: busy || !enabled, onClick: () => run(load) }, '载入本机复核候选'),
    error && h('p', { role: 'alert' }, error), notice && h('p', { role: 'status' }, notice),
    review?.persistenceAvailable === false && h('p', { role: 'status' }, review.persistenceError === 'privacy_rules_timeout' ? '读取已有规则超时，暂时无法记住修改；仅本次纠正仍可用。请稍后刷新。' : '本机规则暂不可用，暂时无法记住修改；仅本次纠正仍可用。请检查规则文件与本机引擎设置。'),
    review && h('form', { onSubmit },
      h('label', null, '本机复核候选', h('select', { 'aria-label': '本机复核候选', style: control, value: index, onChange: e => { setIndex(e.target.value); setConfirmed(false) } },
        h('option', { value: '' }, '请核对位置后选择'),
        review.candidates.filter(r => r.status === 'active').map(r => h('option', { key: r.index, value: String(r.index) }, r.type + ' · [' + r.start + ',' + r.end + ')' + (imported.some(it => it.type === r.type && it.start === r.start && it.end === r.end) ? ' · 批量候选' : '') + (r.action === 'keep' ? ' · 已保留本次' : ''))))),
      h('label', null, '误报决定作用域', h('select', { 'aria-label': '误报决定作用域', style: control, value: scope, onChange: e => { setScope(e.target.value); setConfirmed(false) } },
        h('option', { value: 'source', disabled: review.persistenceAvailable === false }, '当前来源（默认）'), h('option', { value: 'occurrence' }, '仅本次候选，不保存规则'),
        h('option', { value: 'context', disabled: !review.contextId || review.persistenceAvailable === false }, '当前已绑定上下文'), h('option', { value: 'global', disabled: review.persistenceAvailable === false }, '全局（明确选择后生效）'))),
      h('label', null, h('input', { type: 'checkbox', checked: confirmed, onChange: e => setConfirmed(e.target.checked) }), '我已在本机复核页核对相同类型和位置范围，并确认这是误报。'),
      h('button', { type: 'submit', className: 'juscite-privacy-button', disabled: busy || !enabled || index === '' || !confirmed }, '确认误报并保存所选作用域')))
}

function DocumentReviewResult({ current, textMode, sourceId, contextId, enabled, busy, active, responseText, setResponseText, btn, run, sourceAction, consumeSource, remember, setNotice }) {
  return h('section', { className: 'juscite-privacy-section' }, h('h2', null, textMode ? '正文复核与交付' : '复核与原格式交付'),
    !current ? h('p', { className: 'juscite-privacy-empty' }, '选择文件并开启隐私保护后，在本机逐项复核。签署前没有可领取的交付文件。')
      : h(Fragment, null,
        h('h3', { 'aria-live': 'polite' }, current.reason === 'source_revision_changed' ? '源已更新须重审' : DOC_STATUS_LABELS[current.status]),
        h('p', { className: 'juscite-privacy-job' }, current.sourceName || current.documentId),
        current.status === 'preparing' && h('p', { className: 'juscite-privacy-help' }, DOC_PHASES[current.phase] || '正在准备本机复核'),
        current.ruleLineage && h('p', { className: 'juscite-privacy-help' }, '本轮已冻结全局、上下文及来源规则版本；更改规则不会改动在审材料。'),
        current.status === 'failed' && h('p', { role: 'alert', className: 'juscite-privacy-error' }, privacyMessages[current.error] || '本机复核未完成，未提供交付文件。请核对引擎与材料后重新提交。'),
        current.reviewUrl && btn(textMode ? '打开正文本机复核' : '打开原格式本机复核', () => run(() => openPrivacyUrl(current.reviewUrl)), { className: 'juscite-privacy-button primary' }),
        sourceId && current.status === 'review_required' && current.outputMode !== 'irreversible-visual-burn' && h(PrivacyReviewDecisions, { source: { id: sourceId, reviewRef: current.documentId }, enabled, onPaused: setNotice }),
        active && btn(textMode ? '取消当前正文任务' : '取消当前文件任务', () => run(async () => { await sourceAction('job-cancel', 'document-cancel'); await refreshPrivacy(); setNotice('任务已取消，本机复核进程已退出。') })),
        current.reason === 'source_revision_changed' && h('p', { role: 'status' }, '旧签署副本仅供历史查阅。'),
        current.status === 'cleanup_failed' && btn('重试清理', () => run(async () => remember(await privacyRequest('document-status', { documentId: current.documentId, retryCleanup: true })))),
        current.status !== 'cleaned' && btn('刷新文件任务', () => run(() => sourceAction('job-review', 'document-status'))),
        sourceId && ['interrupted', 'cancelled', 'failed', 'done'].includes(current.status) && btn('重新打开本机复核', () => run(async () => consumeSource(await privacyRequest('source-review', { id: sourceId, restart: true, ruleContextId: contextId || null }))), { disabled: busy || !enabled }),
        !['cancelled', 'cleanup_failed', 'cleaned'].includes(current.status) && btn(current.reason === 'source_revision_changed' ? '领取历史签署副本' : current.deliveryAvailable ? (textMode ? '下载已签署正文 TXT' : '领取已签署原格式文件') : '检查签署并领取文件', () => run(async () => {
          const value = await sourceAction('job-collect', 'document-collect')
          if (value.downloadUrl) { await openPrivacyUrl(value.downloadUrl); setNotice(value.reason === 'source_revision_changed' ? '已打开历史签署副本。' : '已打开本机下载，交付文件保持其支持的原格式。') }
          else setNotice('尚无签署后的交付文件，请在本机复核页完成必需项并签署。')
        }), { className: current.deliveryAvailable ? 'juscite-privacy-button primary' : 'juscite-privacy-button', disabled: busy || !enabled }),
        textMode && current.deliveryAvailable && typeof current.sanitizedText === 'string' && h('div', null,
          h('label', null, '已签署脱敏稿', h('textarea', { readOnly: true, rows: 9, value: current.sanitizedText, 'aria-label': '已签署脱敏稿' })),
          btn('复制已签署脱敏稿', () => run(async () => { await navigator.clipboard.writeText(current.sanitizedText); setNotice('已复制本机签署稿；未向模型发送。') }))),
        current.restoration === 'irreversible-visual-burn' ? h('p', { className: 'juscite-privacy-help' }, '此 PDF 或图片以不可逆方式烧录，不提供原值还原。')
          : current.deliveryAvailable && h('details', null, h('summary', null, '在本机还原回复中的代号'), h('p', null, '只还原所选任务对应的回复文字，打开本机 TXT；不修改交付文档，也不把原值回填模型。'),
            h('textarea', { value: responseText, rows: 5, 'aria-label': '原格式任务的待还原回复', onChange: e => setResponseText(e.target.value) }),
            btn('打开回复的本机还原稿', () => run(async () => { const value = await privacyRequest('document-restore', { documentId: current.documentId, text: responseText }); await openPrivacyUrl(value.restoreUrl); setNotice(`已在本机还原 ${value.restoredTokens} 个代号，仍有 ${value.leftoverCount} 个未还原。`) }), { disabled: busy || !enabled || !responseText.trim() }))))
}

async function fetchDocxLibrary(caseId) {
  const params = new URLSearchParams({ limit: '100', ...(caseId ? { caseId } : {}) })
  const result = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(API_ROOT + 'juscite-docs/documents?' + params, 'GET')
  const value = JSON.parse(result.body)
  if (!result.ok || !value.ok) throw Error('未能读取本机文书库。')
  return value.documents.filter(doc => /\.docx$/i.test(doc.attachment_path) && Number.isSafeInteger(doc.revision))
}

function DocumentReviewInput({ state, configuration, textMode, inputMode, text, setText, file, setFile, fileInput, library, setLibrary, libraryDoc, setLibraryDoc, caseId, setCaseId, contextId, setContextId, enabled, busy, active, btn, run, submit }) {
  return h('section', { className: 'juscite-privacy-section' }, h('h2', null, textMode ? '正文材料' : '原格式文件'),
    inputMode === 'text' ? h('label', null, '待脱敏文字', h('textarea', { value: text, rows: 10, maxLength: state?.maxChars, disabled: busy || Boolean(active), onChange: e => setText(e.target.value), 'aria-label': '待脱敏文字' }))
      : h('div', { className: 'juscite-privacy-upload' }, textMode ? 'UTF-8 文本文件' : 'Word、表格、PDF 或图片',
        h('input', { ref: fileInput, hidden: true, type: 'file', accept: (textMode ? state?.supportedExtensions : configuration?.supportedExtensions)?.join(','), disabled: busy || Boolean(active) || !configuration?.configured, 'aria-label': textMode ? '选择本机文本文件' : '选择原格式脱敏文件', onChange: e => { const c = e.target.files[0]; if (c) { setFile(c); setLibraryDoc(null) } } }),
        btn(textMode ? '选择文本文件' : '选择原格式文件', () => fileInput.current?.click(), { disabled: busy || Boolean(active) || !configuration?.configured }),
        h('span', null, file?.name || '文件留在本机，先复核再领取')),
    !textMode && h(Fragment, null, btn('从文书库选取 Word 原件', () => run(async () => { setLibraryDoc(null); setLibrary(await fetchDocxLibrary(caseId)) }), { disabled: busy || Boolean(active) || !configuration?.configured }),
      library && (library.length ? h('label', null, '文书库 Word 原件', h('select', { style: control, value: libraryDoc?.id || '', disabled: busy || Boolean(active), onChange: e => { const s = library.find(r => r.id === e.target.value) || null; setLibraryDoc(s); if (s) { setFile(null); if (fileInput.current) fileInput.current.value = '' } } }, h('option', { value: '' }, '选择文书'), library.map(r => h('option', { key: r.id, value: r.id }, r.title + ' · 版本 ' + r.revision)))) : h('p', null, '没有可选的 Word 原件。'))),
    h('p', { className: 'juscite-privacy-help' }, textMode ? '正文和 UTF-8 文本文件使用同一来源、作用域及公开 CLI 复核；输出 TXT，最长 20 MB，页面仅预览不超过 20 万字的已签稿。' : configuration?.configured ? '支持 ' + configuration.supportedExtensions.join('、') + '，每份最多 20 MB。Word 与表格按原格式写回；PDF 和图片为不可逆烧录。' : '原格式复核尚未接入。'),
    h(PrivacyRuleBinding, { caseId, onCaseChange: v => { setCaseId(v); setLibrary(null); setLibraryDoc(null) }, contextId, onContextChange: setContextId, disabled: busy || Boolean(active) }),
    btn(busy ? '正在提交…' : textMode ? '创建本机复核任务' : '开始本机文件复核', () => run(submit), { className: 'juscite-privacy-button primary', disabled: busy || !enabled || !configuration?.configured || (inputMode === 'text' ? !text.trim() : !file && !libraryDoc) || Boolean(active) }),
    active && h('p', { className: 'juscite-privacy-help' }, '当前复核尚在进行。可切换页面后回来处理；请先完成或取消，再提交下一份文件。'),
    h('p', { className: 'juscite-privacy-help' }, '关闭本机服务会结束未完成任务。源文件不会被覆盖，复核与映射仍由本机脱敏器保管。'))
}

export function DocumentReview({ state, enabled, inputMode = 'document', navigationTarget }) {
  const configuration = state?.documents, tasks = configuration?.tasks || [], textMode = inputMode !== 'document', storagePrefix = textMode ? 'juscite.privacy.text' : 'juscite.privacy'
  const fileInput = useRef(null), [library, setLibrary] = useState(null), [libraryDoc, setLibraryDoc] = useState(null)
  const [file, setFile] = useState(null), [text, setText] = useState(''), [current, setCurrent] = useState(null)
  const [savedId, setSavedId] = useState(() => localStorage.getItem(storagePrefix + '.documentId') || ''), [sourceId, setSourceId] = useState(() => localStorage.getItem(storagePrefix + '.sourceId') || '')
  const [caseId, setCaseId] = useState(navigationTarget?.caseId || ''), [contextId, setContextId] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [responseText, setResponseText] = useState('')
  const active = current && ['preparing', 'review_required'].includes(current.status)
  const remember = v => { setCurrent(v); setSavedId(v.documentId); localStorage.setItem(storagePrefix + '.documentId', v.documentId) }
  const consumeSource = v => { setSourceId(v.source.id); localStorage.setItem(storagePrefix + '.sourceId', v.source.id); setCaseId(v.source.caseId || ''); setContextId(v.source.ruleContextId || ''); setCurrent({ ...(v.review || v.delivery), sourceName: v.source.displayName, ruleLineage: v.source.ruleLineage }) }
  useEffect(() => {
    if (current || file || !configuration) return
    if (sourceId) { let live = true; privacyRequest('job-review', { id: sourceId }).then(v => { if (live) consumeSource(v) }, e => { if (live) setError(e.message) }); return () => { live = false } }
    const previous = tasks.find(t => t.documentId === savedId)
    if (previous) setCurrent(previous)
    else if (savedId) { localStorage.removeItem(storagePrefix + '.documentId'); setSavedId(''); setNotice('上一轮任务已随本机服务结束，可重新选择材料。') }
  }, [configuration, current?.documentId, savedId, sourceId, Boolean(file)])
  useEffect(() => {
    if (!active) return
    let live = true
    const poll = async () => { try { if (sourceId) { const v = await privacyRequest('job-review', { id: sourceId }); if (live) consumeSource(v) } else { const v = await privacyRequest('document-status', { documentId: current.documentId }); if (live) setCurrent(v) } } catch (e) { if (live) setError(e.message) } }
    const timer = setInterval(() => { void poll() }, 1500)
    return () => { live = false; clearInterval(timer) }
  }, [current?.documentId, Boolean(active), sourceId])
  const sourceAction = async (action, fallback) => {
    if (sourceId) { const v = await privacyRequest(action, { id: sourceId }); consumeSource(v); return v.review || v.delivery }
    const v = await privacyRequest(fallback, { documentId: current.documentId }); remember(v); return v
  }
  const run = async action => { setBusy(true); setError(''); setNotice(''); try { await action() } catch (e) { setError(e.message) } finally { setBusy(false) } }
  const btn = (label, onClick, extra = {}) => h('button', { type: 'button', className: 'juscite-privacy-button', disabled: busy, onClick, ...extra }, label)
  const submit = async () => {
    if (active) throw new Error('请先完成或取消当前复核任务，再提交下一份文件。')
    if (inputMode === 'text' && !text.trim()) throw Error('请粘贴需要复核的正文。')
    if (inputMode !== 'text' && !file && !libraryDoc) throw Error('请选择需要在本机复核的文件。')
    if (file && file.size > configuration.maxFileBytes) throw Error('文件超过 20 MB 上限。')
    const registered = libraryDoc ? await privacyRequest('source-document', { documentId: libraryDoc.id, originKind: 'docs-docx', expectedRevision: libraryDoc.revision, caseId: caseId || undefined })
      : await privacyRequest('source-register', { fileName: inputMode === 'text' ? '粘贴材料.txt' : file.name, contentBase64: encodePrivateBytes(inputMode === 'text' ? new TextEncoder().encode(text) : new Uint8Array(await file.arrayBuffer())), caseId: caseId || null })
    consumeSource(await privacyRequest('source-review', { id: registered.source.id, ruleContextId: contextId || null }))
    setText(''); setFile(null); setLibraryDoc(null); if (fileInput.current) fileInput.current.value = ''
    await refreshPrivacy(); setNotice('任务已在本机启动。请逐项复核并签署，未签署时不能领取文件。')
  }
  return h('div', { 'data-document-privacy': '' },
    error && h('p', { role: 'alert', className: 'juscite-privacy-error' }, error), notice && h('p', { role: 'status', className: 'juscite-privacy-feedback' }, notice),
    h('div', { className: 'juscite-privacy-columns' },
      h(DocumentReviewInput, { state, configuration, textMode, inputMode, text, setText, file, setFile, fileInput, library, setLibrary, libraryDoc, setLibraryDoc, caseId, setCaseId, contextId, setContextId, enabled, busy, active, btn, run, submit }),
      h(DocumentReviewResult, { current, textMode, sourceId, contextId, enabled, busy, active, responseText, setResponseText, btn, run, sourceAction, consumeSource, remember, setNotice })))
}
