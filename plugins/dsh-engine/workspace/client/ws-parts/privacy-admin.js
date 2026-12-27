import { h, Fragment, useState, useEffect, control, homeRequest } from './api.js'
import { StrictText } from '../governance.js'
import {
  PRIVILEGE_PREFLIGHT_FACTORS, PRIVILEGE_PREFLIGHT_LEVELS, PRIVILEGE_PREFLIGHT_TARGETS,
  PRIVILEGE_PREFLIGHT_TERM_SOURCES, gradePrivilegePreflight, backfillDiffColumns, composeAdoptedDraft,
} from '../privilege-preflight.js'
import {
  privacyScopeLabels, privacyRequest, refreshPrivacy, usePrivacy, changePrivacy,
  openPrivacyUrl, downloadPrivateBytes, encodePrivateBytes, privacyCases,
  PrivacyRuleBinding, PrivacyWhitelistType, PrivacyReviewDecisions, DocumentReview,
} from './privacy-core.js'

const OUTBOUND_REASONS = {
  privacy_review_required: '尚未复核签署', source_revision_changed: '源版本已变化须重审',
  privacy_derived_text_unavailable: '复核派生文字不可用', privacy_delivery_unavailable: '本机交付副本不可用',
}
const RULES_COLLAB_QUOTE = '我想修改 Juscite 的合同脱敏规则。请只按我的要求修改下面的规则清单，保留其他规则、表格结构和程序需要的字段，不修改程序代码。请返回可以直接回填并经规则页应用的完整 Markdown 内容，不要省略未修改的部分，不要用代码围栏包裹全文；最后单独说明改动和用虚构信息测试的方法。只共享规则和虚构样本，不含真实合同。我的修改要求是：【在这里填写】。以下是当前规则文件的全部内容：【在这里粘贴】。'

function PrivacyScopedRules({ contexts, sources, legacyRules, globalRevision, onMetadataChanged }) {
  const [scope, setScope] = useState('context'), [contextId, setContextId] = useState(''), [sourceId, setSourceId] = useState(''), [data, setData] = useState(null), [extraSources, setExtraSources] = useState([])
  const [id, setId] = useState(''), [type, setType] = useState('regex'), [pattern, setPattern] = useState(''), [value, setValue] = useState(''), [label, setLabel] = useState(''), [track, setTrack] = useState('mask'), [enabled, setEnabled] = useState(true), [entityType, setEntityType] = useState('')
  const [name, setName] = useState(''), [contextName, setContextName] = useState(''), [kind, setKind] = useState('project'), [caseId, setCaseId] = useState(''), [cases, setCases] = useState([]), [caseError, setCaseError] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [password, setPassword] = useState(''), [file, setFile] = useState(null), [mode, setMode] = useState('merge'), [confirmTarget, setConfirmTarget] = useState(false), [legacyId, setLegacyId] = useState(''), [migrationType, setMigrationType] = useState('regex'), [migrationTrack, setMigrationTrack] = useState('replace'), [enableLegacy, setEnableLegacy] = useState(false)
  const choices = [...sources, ...extraSources.filter(r => !sources.some(s => s.id === r.id))], target = scope === 'context' ? { scope, contextId } : { scope, sourceId }, targetId = scope === 'context' ? contextId : sourceId
  const selectedContext = contexts.find(r => r.id === contextId), selectedSource = choices.find(r => r.id === sourceId)
  const load = async () => { if (!targetId) { setData(null); return } setData(await privacyRequest('scope-rules?' + new URLSearchParams(target))); setId('') }
  useEffect(() => { void load().catch(f => setError(f.message)) }, [scope, contextId, sourceId])
  useEffect(() => setContextName(selectedContext?.name || ''), [contextId, selectedContext?.name])
  useEffect(() => { privacyCases().then(setCases, f => setCaseError(f.message)) }, [])
  const run = async action => { setBusy(true); setError(''); setNotice(''); try { await action() } catch (f) { setError(f.message) } finally { setBusy(false) } }
  const btn = (text, action, extra = {}) => h('button', { type: 'button', className: 'juscite-privacy-button', disabled: busy, onClick: () => run(action), ...extra }, text)
  const fields = () => ({ type, ...(type === 'regex' ? { pattern, label, track } : { value }), ...(type === 'whitelist' ? { entityType } : {}), enabled })
  const edit = r => { setId(r.id); setType(r.type); setPattern(r.pattern || ''); setValue(r.value || ''); setLabel(r.label || ''); setTrack(r.track || 'mask'); setEnabled(r.enabled); setEntityType(r.entityType || '') }
  return h('details', { 'data-scoped-rules': '' }, h('summary', null, '上下文与来源专用规则'),
    error && h('p', { role: 'alert', className: 'juscite-privacy-error' }, error), notice && h('p', { role: 'status', className: 'juscite-privacy-feedback' }, notice),
    h('p', { className: 'juscite-privacy-help' }, '全局、当前上下文及来源规则共同生效。它们仍由同一公开引擎校验；专用值在原资料库中加密，在审任务冻结其版本。'),
    h('form', { onSubmit: e => { e.preventDefault(); void run(async () => { const r = await privacyRequest('context-save', { name, kind, caseId: kind === 'case' ? caseId : null }); setContextId(r.context.id); setScope('context'); setName(''); await onMetadataChanged(); setNotice('已在原上下文表登记，尚未给任何材料强行指定此域。') }) } },
      h('label', null, '新上下文名称', h('input', { style: control, value: name, onChange: e => setName(e.target.value), 'aria-label': '新上下文名称', required: true })),
      h('label', null, '上下文类型', h('select', { style: control, value: kind, onChange: e => setKind(e.target.value), 'aria-label': '上下文类型' }, h('option', { value: 'project' }, '项目域'), h('option', { value: 'case' }, '案件域'))),
      kind === 'case' && h('label', null, '绑定真实案件', h('select', { style: control, value: caseId, onChange: e => setCaseId(e.target.value), 'aria-label': '规则上下文绑定案件', required: true }, h('option', { value: '' }, '请选择案件'), cases.map(r => h('option', { key: r.id, value: r.id }, r.title || r.id)))),
      caseError && h('p', { role: 'status' }, caseError), h('button', { type: 'submit', className: 'juscite-privacy-button', disabled: busy || !name.trim() || (kind === 'case' && !caseId) }, '登记新上下文')),
    h('label', null, '编辑作用域', h('select', { style: control, value: scope, onChange: e => { setScope(e.target.value); setData(null); setId('') }, 'aria-label': '编辑规则作用域' }, h('option', { value: 'context' }, '上下文专用'), h('option', { value: 'source' }, '来源专用'))),
    scope === 'context'
      ? h('label', null, '选择上下文', h('select', { style: control, value: contextId, onChange: e => setContextId(e.target.value), 'aria-label': '专用规则上下文' }, h('option', { value: '' }, '请选择上下文'), contexts.map(r => h('option', { key: r.id, value: r.id, disabled: r.archived }, r.name + (r.archived ? '（已归档）' : '')))))
      : h('label', null, '选择已有来源', h('select', { style: control, value: sourceId, onChange: e => setSourceId(e.target.value), 'aria-label': '专用规则来源' }, h('option', { value: '' }, '请选择来源'), choices.map(r => h('option', { key: r.id, value: r.id }, r.displayName + (r.legacy ? '（旧来源）' : ''))))),
    selectedSource?.legacySourceId && h('p', null, '当前来源继承旧来源规则。', btn('编辑其原来源规则', async () => { const r = await privacyRequest('source?id=' + encodeURIComponent(selectedSource.legacySourceId)); setExtraSources(rows => [...rows, r.source]); setSourceId(r.source.id) })),
    scope === 'context' && selectedContext && !selectedContext.archived && h('div', null, h('label', null, '当前上下文名称', h('input', { style: control, value: contextName, onChange: e => setContextName(e.target.value), 'aria-label': '当前上下文名称' })), btn('保存上下文名称', async () => { await privacyRequest('context-save', { ...selectedContext, name: contextName, expectedRevision: data?.revision ?? selectedContext.revision }); await onMetadataChanged(); await load() }), btn('归档此上下文', async () => { if (!confirm('归档后，仍绑定此上下文的材料会要求重新选择，不能悄悄忽略其规则。')) return; await privacyRequest('context-save', { ...selectedContext, expectedRevision: data?.revision ?? selectedContext.revision, archived: true }); setContextId(''); setData(null); await onMetadataChanged(); setNotice('上下文已归档，原记录和规则保留。') })),
    contexts.some(r => r.archived) && h('details', null, h('summary', null, '恢复已归档上下文'), contexts.filter(r => r.archived).map(r => btn('恢复上下文 ' + r.name, async () => { await privacyRequest('context-save', { ...r, expectedRevision: r.revision, archived: false }); await onMetadataChanged() }, { key: r.id }))),
    data && h(Fragment, null, h('p', null, '当前作用域版本：', data.revision), (type === 'whitelist' || file) && h(PrivacyWhitelistType, { types: data.entityTypes, value: entityType, onChange: setEntityType, label: '专用白名单敏感类型' }),
      h('ul', null, data.rules.map(r => h('li', { key: r.id }, h('strong', null, r.label || ({ regex: '正则', blacklist: '黑名单', whitelist: '白名单' }[r.type])), h('code', null, ' ' + (r.pattern || r.value)), ' · ', r.enabled ? '启用' : '停用', btn('编辑专用规则 ' + r.id, async () => edit(r)), btn(r.enabled ? '停用专用规则 ' + r.id : '启用专用规则 ' + r.id, async () => { await privacyRequest('scope-rule-save', { ...target, expectedRevision: data.revision, ...r, enabled: !r.enabled }); await load() }), btn('删除专用规则 ' + r.id, async () => { if (!confirm('删除此专用规则？其他作用域不会修改。')) return; await privacyRequest('scope-rule-delete', { ...target, id: r.id, expectedRevision: data.revision }); await load() })))),
      h('form', { onSubmit: e => { e.preventDefault(); void run(async () => { await privacyRequest('scope-rule-save', { ...target, expectedRevision: data.revision, ...(id ? { id } : {}), ...fields() }); await load(); setPattern(''); setValue(''); setLabel(''); setNotice('专用规则已保存；现有在审任务仍使用技术储备原型本。') }) } },
        h('label', null, '专用规则类型', h('select', { style: control, value: type, onChange: e => setType(e.target.value), 'aria-label': '专用规则类型' }, h('option', { value: 'regex' }, '正则'), h('option', { value: 'blacklist' }, '精确黑名单'), h('option', { value: 'whitelist' }, '精确白名单'))),
        type === 'regex' ? h(Fragment, null, h('label', null, '专用匹配正则', h('input', { style: control, value: pattern, onChange: e => setPattern(e.target.value), 'aria-label': '专用匹配正则', required: true })), h('label', null, '专用规则名称', h('input', { style: control, value: label, onChange: e => setLabel(e.target.value) })), h('label', null, '专用处理轨道', h('select', { style: control, value: track, onChange: e => setTrack(e.target.value) }, h('option', { value: 'mask' }, '遮盖'), h('option', { value: 'replace' }, '代号替换'))))
          : h('label', null, '专用精确匹配值', h('input', { style: control, value, onChange: e => setValue(e.target.value), 'aria-label': '专用精确匹配值', required: true })),
        h('label', null, h('input', { type: 'checkbox', checked: enabled, onChange: e => setEnabled(e.target.checked) }), '启用此专用规则'), h('button', { type: 'submit', className: 'juscite-privacy-button primary', disabled: busy }, id ? '保存专用规则修改' : '添加专用规则')),
      h('details', null, h('summary', null, '专用规则加密包'), h('label', null, '专用规则包密码', h('input', { style: control, type: 'password', autoComplete: 'new-password', value: password, onChange: e => setPassword(e.target.value), 'aria-label': '专用规则包密码' })), btn('导出当前专用规则', async () => { const r = await privacyRequest('scope-rules-export', { ...target, password }); downloadPrivateBytes(Uint8Array.from(atob(r.contentBase64), c => c.charCodeAt(0)), 'privacy-scope.lvrules'); setPassword('') }), h('input', { type: 'file', accept: '.lvrules', 'aria-label': '选择专用规则包', onChange: e => setFile(e.target.files[0] || null) }), h('label', null, '专用规则导入方式', h('select', { style: control, value: mode, onChange: e => setMode(e.target.value) }, h('option', { value: 'merge' }, '只补充，保留现有规则'), h('option', { value: 'replace' }, '替换当前作用域规则'))), h('label', null, h('input', { type: 'checkbox', checked: confirmTarget, onChange: e => setConfirmTarget(e.target.checked), 'aria-label': '确认专用规则导入落点' }), '确认导入到当前明确选中的作用域，包内 ID 不决定落点'), btn('导入到当前专用作用域', async () => { if (file.size > 6 * 1024 * 1024) throw Error('规则包超过6 MB上限。'); await privacyRequest('scope-rules-import', { ...target, password, mode, expectedRevision: data.revision, confirmTarget, whitelistEntityType: entityType, contentBase64: encodePrivateBytes(new Uint8Array(await file.arrayBuffer())) }); setPassword(''); setFile(null); setConfirmTarget(false); await load(); setNotice('专用规则包已校验并写入当前作用域。') }, { disabled: busy || !file || !confirmTarget }))),
    h('h3', null, '显式迁入旧规则'), h('p', { className: 'juscite-privacy-help' }, '旧匹配值在本机解密后原样作为新字面值，原记录保留，不改变原作用域。请明确确认新的遮盖或代号方式；已迁入规则不会因重试覆盖人工修改。'),
    h('label', null, '待迁入旧规则', h('select', { style: control, value: legacyId, onChange: e => setLegacyId(e.target.value), 'aria-label': '待迁入旧规则' }, h('option', { value: '' }, '请选择旧规则'), legacyRules.map(r => h('option', { key: r.id, value: r.id, disabled: !!r.migratedTo }, (r.contextName || r.scope) + ' · ' + r.entityType + ' · ' + r.valuePreview + (r.migratedTo ? '（已迁入）' : ''))))),
    h('label', null, '迁入后的类型', h('select', { style: control, value: migrationType, onChange: e => setMigrationType(e.target.value) }, h('option', { value: 'regex' }, '精确字面值正则'), h('option', { value: 'blacklist' }, '精确黑名单'), h('option', { value: 'whitelist' }, '精确白名单'))),
    migrationType === 'regex' && h('label', null, '迁入处理轨道', h('select', { style: control, value: migrationTrack, onChange: e => setMigrationTrack(e.target.value) }, h('option', { value: 'replace' }, '代号替换'), h('option', { value: 'mask' }, '遮盖'))),
    h('label', null, h('input', { type: 'checkbox', checked: enableLegacy, onChange: e => setEnableLegacy(e.target.checked) }), '若原全局名单规则已停用，明确允许此次启用'),
    btn('确认并迁入旧规则', async () => { const old = legacyRules.find(r => r.id === legacyId); if (!old || !confirm('确认按所选新处理方式迁入该旧规则，并保持其原作用域？')) return; const t = old.scope === 'source' ? { scope: 'source', sourceId: old.sourceId } : old.scope === 'context' ? { scope: 'context', contextId: old.contextId } : null; const rev = t ? (await privacyRequest('scope-rules?' + new URLSearchParams(t))).revision : globalRevision; const res = await privacyRequest('scope-rule-migrate', { id: old.id, targetType: migrationType, track: migrationTrack, expectedRevision: rev, confirmMigration: true, enable: enableLegacy }); await onMetadataChanged(); if (t) { setScope(t.scope); if (t.scope === 'context') setContextId(t.contextId); else setSourceId(t.sourceId) } setNotice(res.created ? '已显式迁入原作用域，请人工核对新规则。' : '此旧规则已迁入，未覆盖后续人工修改。') }, { disabled: busy || !legacyId }),
    h('details', { 'data-rules-collab-help': '', style: { marginTop: 12 } }, h('summary', null, 'AI 协作改规则（防泄密指导）'), h('p', null, '只共享规则和虚构样本，不发送真实合同。改完规则在 Juscite 的规则页点应用（rules apply），不要手工覆盖规则文件；不新增每轮确认弹窗；试改失败可恢复旧 revision。'), h('blockquote', { style: { padding: 10, borderLeft: '3px solid var(--ds-border)' } }, RULES_COLLAB_QUOTE)))
}

function PrivacyAdminConfigTab({ configuration, setConfiguration, engineRoot, setEngineRoot, vault, setVault, rulesPath, setRulesPath, policy, setPolicy, busy, run, btn, load, setNotice }) {
  const onSubmit = e => {
    e.preventDefault()
    void run(async () => {
      if (!confirm('保存并重新连接本机脱敏服务？进行中的复核将结束，原件和已登记记录会保留。')) return
      if (typeof window.jusciteEnsureStepUp !== 'function' || await window.jusciteEnsureStepUp() === false) throw Error('需要重新验证本机身份。')
      const value = await window.dsGui.setAnonymizerConfiguration({ engineRoot, vaultDir: vault, rulesFile: rulesPath, policy })
      setConfiguration(value); setEngineRoot(value.documentReview.engineRoot || '')
      const auditPartial = value.nativeAudit?.recorded === false
      if (value.restartRequired) { const reply = await window.dsGui.reconnectRuntime({ forceRestart: true }); if (reply?.ready !== true) throw Error((auditPartial ? '设置已保存，操作日志未落账；' : '配置已保存，') + '但本机服务尚未就绪；未声称已应用。') }
      await refreshPrivacy(); setNotice((auditPartial ? '设置已保存，操作日志未落账。' : '已保存并等待到本机服务就绪。') + '请再核对当前引擎状态；这不代表模型或交付已就绪。')
    })
  }
  return h('section', null, h('p', { className: 'juscite-privacy-help' }, '软件接入不代表模型可用。保存会重启本机服务并结束未完成的复核；已登记来源仍保留。原文和身份映射不会发往模型。'),
    configuration && h('form', { onSubmit },
      h('label', null, '本机引擎包目录（留空使用随包引擎）', h('input', { style: control, value: engineRoot, onChange: e => setEngineRoot(e.target.value), 'aria-label': '本机引擎包目录', disabled: busy || configuration.readonly })),
      btn('选择本机引擎包目录', async () => { if (typeof window.dsGui.pickAnonymizerDirectory !== 'function') throw Error('当前桌面版本没有本机引擎目录选择器。'); const v = await window.dsGui.pickAnonymizerDirectory(engineRoot || undefined); if (!v.canceled) setEngineRoot(v.path) }, { disabled: busy || configuration.readonly }),
      btn('使用随包引擎', async () => setEngineRoot(''), { disabled: busy || configuration.readonly || !engineRoot }),
      h('p', { className: 'juscite-privacy-help' }, '可选择已有本机交付包的原目录，仅连接其引擎和模型，不读取原包中的原件、身份映射或旧资料库。本页下方的私有资料目录与规则文件继续独立使用。清空目录并保存可恢复随包引擎。'),
      h('label', null, '当前引擎目录（只读）', h('input', { style: control, readOnly: true, value: configuration.documentReview.anonymizerRoot })),
      h('label', null, '运行器（本产品私有 Node）', h('input', { style: control, readOnly: true, value: configuration.documentReview.nodeExecutable })),
      h('label', null, '本机私有资料目录', h('input', { style: control, value: vault, onChange: e => setVault(e.target.value), 'aria-label': '本机私有资料目录' })),
      h('label', null, '唯一规则文件', h('input', { style: control, value: rulesPath, onChange: e => setRulesPath(e.target.value), 'aria-label': '唯一规则文件' })),
      h('label', null, '默认策略', h('select', { style: control, value: policy, onChange: e => setPolicy(e.target.value) }, ['light', 'balanced', 'max'].map(k => h('option', { key: k, value: k }, k)))),
      h('button', { type: 'submit', className: 'juscite-privacy-button primary', disabled: busy || configuration.readonly }, '保存并重启本机服务')),
    btn('刷新引擎设置', load),
    btn('检查引擎就绪', async () => { const v = await privacyRequest('engine-readiness', {}); setNotice(v.reason === 'model_unavailable' ? '当前缺少可分发 NER 模型，能复核但不能签署交付。' : v.deliveryPrerequisitesAvailable ? '本机模型与运行依赖已核验，仍须逐份人工复核签署。' : '引擎尚未就绪：' + (v.reason || 'UNKNOWN')) }))
}

function PrivacyAdminRulesTab({ rules, globalDraftRevision, contexts, sources, blacklist, setBlacklist, whitelist, setWhitelist, busy, run, btn, load, apply, metadataChanged, setNotice }) {
  const [pattern, setPattern] = useState(''), [ruleId, setRuleId] = useState(''), [ruleLabel, setRuleLabel] = useState(''), [track, setTrack] = useState('mask')
  const [password, setPassword] = useState(''), [ruleFile, setRuleFile] = useState(null), [replace, setReplace] = useState(false)
  const [whitelistEntityType, setWhitelistEntityType] = useState(''), [mdFile, setMdFile] = useState(null), [mdErrors, setMdErrors] = useState([])
  return h('section', null, h('p', { className: 'juscite-privacy-help' }, '此处管理全局、上下文和来源规则，原旧规则需明确迁入原作用域。正常来源复核使用版本快照；历史独立文本工具不会被冒充为支持专用规则。'),
    rules && h(Fragment, null, h(PrivacyScopedRules, { contexts, sources, legacyRules: rules.legacy?.rules || [], globalRevision: rules.revision, onMetadataChanged: metadataChanged }),
      h('h3', null, '全局规则'), btn('重新载入全局规则表单', load), h('p', null, '当前版本：', rules.revision),
      h('div', { style: { overflowX: 'auto' } }, h('table', { style: { width: '100%', textAlign: 'left' } }, h('thead', null, h('tr', null, ['名称 / ID', '模式', '状态', '操作'].map(l => h('th', { key: l }, l)))),
        h('tbody', null, rules.rules.map(rule => h('tr', { key: rule.id }, h('td', null, rule.label || rule.id), h('td', null, h('code', null, rule.pattern)), h('td', null, rule.enabled === false ? '停用' : '启用'),
          h('td', null, btn('编辑 ' + rule.id, async () => { setRuleId(rule.id); setPattern(rule.pattern); setRuleLabel(rule.label || ''); setTrack(rule.track || 'mask') }), btn(rule.enabled === false ? '启用 ' + rule.id : '停用 ' + rule.id, () => apply({ update: [{ ...rule, enabled: rule.enabled === false }] })), btn('删除 ' + rule.id, async () => { if (confirm('删除这条全局规则？')) await apply({ remove: [rule.id] }) }))))))),
      h('form', { onSubmit: e => { e.preventDefault(); void run(async () => { const rule = { id: ruleId, pattern, label: ruleLabel, track, enabled: true }; await apply(rules.rules.some(it => it.id === ruleId) ? { update: [rule] } : { add: [rule] }); setRuleId(''); setPattern(''); setRuleLabel('') }) } },
        h('label', null, '规则 ID', h('input', { style: control, required: true, value: ruleId, onChange: e => setRuleId(e.target.value), 'aria-label': '规则 ID' })),
        h('label', null, '匹配正则', h('input', { style: control, required: true, value: pattern, onChange: e => setPattern(e.target.value), 'aria-label': '匹配正则' })),
        h('label', null, '规则名称', h('input', { style: control, value: ruleLabel, onChange: e => setRuleLabel(e.target.value) })),
        h('label', null, '处理轨道', h('select', { style: control, value: track, onChange: e => setTrack(e.target.value) }, h('option', { value: 'mask' }, '遮盖'), h('option', { value: 'replace' }, '代号替换'))),
        h('button', { type: 'submit', className: 'juscite-privacy-button primary', disabled: busy }, '保存规则')),
      h(PrivacyWhitelistType, { types: rules.entityTypes, value: whitelistEntityType, onChange: setWhitelistEntityType, label: '全局白名单敏感类型' }),
      h('p', null, '新增或从旧包导入白名单必须明确类型；高风险类型不能加入持久白名单。每批新增值按所选类型核对。'),
      h('div', { className: 'juscite-privacy-columns' }, h('label', null, '黑名单（每行一个完整值）', h('textarea', { value: blacklist, onChange: e => setBlacklist(e.target.value), 'aria-label': '规则黑名单' })), h('label', null, '白名单（每行一个完整值）', h('textarea', { value: whitelist, onChange: e => setWhitelist(e.target.value), 'aria-label': '规则白名单' }))),
      btn('保存黑白名单', () => { const vals = t => [...new Set(t.split('\n').map(v => v.trim()).filter(Boolean))], nb = vals(blacklist), nw = vals(whitelist); return apply({ whitelistEntityType, blacklist: { add: nb.filter(v => !rules.blacklist.includes(v)), remove: rules.blacklist.filter(v => !nb.includes(v)) }, whitelist: { add: nw.filter(v => !rules.whitelist.includes(v)), remove: rules.whitelist.filter(v => !nw.includes(v)) } }) }),
      h('details', null, h('summary', null, 'Markdown 规则清单'),
        btn('导出 MD', async () => { const v = await privacyRequest('rules-export', { format: 'markdown' }); downloadPrivateBytes(new TextEncoder().encode(v.content), 'privacy-rules.md') }),
        h('input', { type: 'file', accept: '.md,text/markdown', 'aria-label': '选择 Markdown 规则清单', onChange: e => { setMdFile(e.target.files[0] || null); setMdErrors([]) } }),
        btn('导入 MD', async () => { setMdErrors([]); if (mdFile.size > 6 * 1024 * 1024) throw Error('规则清单超过 6 MB 上限。'); if (!confirm('用此 Markdown 清单替换当前全局规则？')) return; try { await privacyRequest('rules-import', { format: 'markdown', content: await mdFile.text(), revision: globalDraftRevision ?? rules.revision, confirmReplace: true, whitelistEntityType }) } catch (f) { if (!f.errors?.length) throw f; setMdErrors(f.errors); return } setMdFile(null); await load(); setNotice('已校验并导入全局规则。') }, { disabled: busy || !mdFile }),
        mdErrors.length > 0 && h('ul', { role: 'alert' }, mdErrors.map(({ line, code }) => h('li', { key: line + '-' + code }, '第 ' + line + ' 行 ' + code)))),
      h('details', null, h('summary', null, '加密规则包导入 / 导出'), h('label', null, '规则包密码', h('input', { style: control, type: 'password', autoComplete: 'new-password', value: password, onChange: e => setPassword(e.target.value), 'aria-label': '规则包密码' })), btn('导出加密规则包', async () => { const v = await privacyRequest('rules-export', { password }); downloadPrivateBytes(Uint8Array.from(atob(v.contentBase64), c => c.charCodeAt(0)), 'privacy-rules.lvrules'); setPassword('') }), h('input', { type: 'file', accept: '.lvrules', 'aria-label': '选择加密规则包', onChange: e => setRuleFile(e.target.files[0] || null) }), h('label', null, h('input', { type: 'checkbox', checked: replace, onChange: e => setReplace(e.target.checked) }), '确认用此包替换当前全局规则'), btn('导入加密规则包', async () => { await privacyRequest('rules-import', { password, whitelistEntityType, contentBase64: encodePrivateBytes(new Uint8Array(await ruleFile.arrayBuffer())), revision: globalDraftRevision ?? rules.revision, confirmReplace: replace }); setPassword(''); setRuleFile(null); setReplace(false); await load(); setNotice('已由公开规则 owner 原子校验并导入。') }, { disabled: busy || !ruleFile || !replace })),
      h('p', { className: 'juscite-privacy-help' }, '旧规则 ', rules.legacy?.count || 0, ' 条；上下文 ', contexts.length, ' 个。未迁入的适用旧规则会拦住复核，不会静默忽略。'),
      rules.legacy?.rules.map(r => h('p', { key: r.id }, (r.contextName || r.scope) + ' · ' + r.entityType + ' · ' + r.valuePreview + (r.migratedTo ? ' · 已明确迁入，旧行保留只读' : ' · 待明确迁入，原行只读')))))
}

async function importBatchCandidates(batchFiles, sources, selected) {
  const files = new Map(batchFiles.map(f => [f.webkitRelativePath.split('/').slice(1).join('/'), f]))
  const read = async name => { const f = files.get(name); if (!f || f.size > 10 * 1024 * 1024) throw Error('批量产物缺失或超过 10 MB'); return JSON.parse(await f.text()) }
  const manifest = await read('batch-report.json')
  if (manifest.schemaVersion !== 'batch-report/v1' || !Array.isArray(manifest.results) || manifest.results.length > 500) throw Error('批量清单格式不符')
  const results = []
  for (const entry of manifest.results) {
    if (entry.status !== 'done') { results.push({ file: entry.file, status: entry.status }); continue }
    try {
      if (typeof entry.report !== 'string' || !entry.report.endsWith('.report.json') || typeof entry.selection !== 'string' || !entry.selection.endsWith('.selection.json')) throw Error('产物类型不符')
      const selection = await read(entry.selection), report = await read(entry.report)
      const matches = sources.filter(it => !it.legacy && it.sha256 === selection.sourceSha256 && it.displayName === entry.file)
      const source = matches.find(it => it.id === selected?.source?.id) || (matches.length === 1 ? matches[0] : null)
      if (!source) { results.push({ file: entry.file, status: 'done', selection: {} }); continue }
      results.push({ file: entry.file, status: 'done', sourceId: source.id, caseId: source.caseId, report: { sha256: report.source?.sha256, ref: entry.report }, selection: { schema: selection.schema, status: selection.status, source: selection.source, sourceSha256: selection.sourceSha256, items: selection.items.map(({ type, offset }) => ({ type, offset })) } })
    } catch { results.push({ file: entry.file, status: 'failed' }) }
  }
  return (await privacyRequest('batch-import', { schemaVersion: manifest.schemaVersion, results })).results
}

function PrivacyAdminSourcesTab({ enabled, sources, pending, history, selected, setSelected, busy, run, btn, load, setNotice }) {
  const [prompt, setPrompt] = useState(''), [pendingCaseId, setPendingCaseId] = useState(''), [pendingContextId, setPendingContextId] = useState('')
  const [confirmAttachments, setConfirmAttachments] = useState(false), [selectedSources, setSelectedSources] = useState([]), [batchFiles, setBatchFiles] = useState([]), [batchResult, setBatchResult] = useState([])
  const hintText = hint => hint && (hint.hint ? '疑似已脱敏' : '不确定：未检出占位符') + '（扫描范围：' + hint.scanned.map(p => p.part + ' ' + p.bytes + ' 字节').join('、') + (hint.complete ? '' : '；未全面扫描') + '）'
  const inspect = async (source, action) => { const v = await privacyRequest(action, { id: source.id, ...(action === 'source-review' ? { restart: true } : {}) }); setSelected({ ...v, kind: 'source' }); await load(); const res = v.review || v.delivery; if (res?.downloadUrl) await openPrivacyUrl(res.downloadUrl) }
  const showReview = v => v && h('div', null,
    h('p', { role: 'status' }, v.reason === 'source_revision_changed' ? '源已更新须重审。可领取历史签署副本。' : v.status === 'cleanup_failed' ? '清理失败。' : v.status === 'interrupted' ? '复核已中断，必须重新复核。' : v.status === 'done' ? '已签署，可本机领取。' : '尚未签署或未完成复核，不可交付。'),
    v.outputMode === 'irreversible-visual-burn' && h('p', { className: 'juscite-privacy-help' }, 'PDF 和图片请在本机视觉复核页逐框处理；输出不可逆，不在此记住文字误报。'),
    v.status === 'cleanup_failed' && btn('重试清理', async () => { await privacyRequest('document-status', { documentId: v.documentId, retryCleanup: true }); await inspect(selected.source, 'job-review') }),
    v.reviewUrl && btn('打开选中记录的本机复核', () => openPrivacyUrl(v.reviewUrl)),
    v.downloadUrl && btn('打开已签署本机文件', () => openPrivacyUrl(v.downloadUrl)))
  return h('section', null, btn('刷新来源与待发记录', load),
    h('details', null, h('summary', null, '导入本机批量复核候选'), h('p', null, '若同名同内容的材料分属多个来源，请先在下方查看本次要导入的来源。'),
      h('label', null, '选择 CLI 批量输出目录', h('input', { type: 'file', webkitdirectory: '', multiple: true, onChange: e => { setBatchFiles(Array.from(e.target.files)); setBatchResult([]) } })),
      btn('导入候选', async () => setBatchResult(await importBatchCandidates(batchFiles, sources, selected)), { disabled: busy || !enabled || !batchFiles.length }),
      batchResult.length > 0 && h('ul', null, batchResult.map((r, i) => h('li', { key: i }, r.file + ' · ' + ({ done: '成功', failed: '失败', skipped: '跳过' }[r.status] || r.status), r.status === 'done' ? ' · 待人工复核 ' + r.pendingCandidates + ' 项' : '', r.reason ? ' · ' + r.reason : '')))),
    h('h3', null, '已登记来源'), sources.length ? h('ul', null, sources.map(s => h('li', { key: s.id }, h('strong', null, s.displayName), ' · ', s.legacy ? '旧记录，需当前复核' : s.caseId ? '已关联案件' : '本机材料', s.lineage?.docRevision != null && h('span', null, ' · 版本 ' + s.lineage.docRevision), selected?.source?.id === s.id && (selected.delivery || selected.review)?.reason === 'source_revision_changed' && h('strong', null, ' · 源已更新须重审'), btn('查看 ' + s.displayName, () => inspect(s, 'job-review')), btn('复核 ' + s.displayName, () => inspect(s, 'source-review'), { disabled: busy || !enabled }), btn('取消 ' + s.displayName, () => inspect(s, 'job-cancel')), btn('领取 ' + s.displayName, () => inspect(s, 'job-collect'), { disabled: busy || !enabled })))) : h('p', null, '尚未登记来源。使用原格式文件入口提交后，来源会保留在这里。'),
    selected?.kind === 'source' && h('div', null, showReview(selected.review || selected.delivery),
      (selected.hint || (selected.delivery || selected.review)?.redactedHint) && h('p', { role: 'status' }, hintText(selected.hint || (selected.delivery || selected.review).redactedHint)),
      (selected.review?.importedCandidates || selected.importedCandidates)?.length > 0 && h('details', null, h('summary', null, '批量候选，待人工复核 ' + (selected.review?.importedCandidates || selected.importedCandidates).length + ' 项'), h('ul', null, (selected.review?.importedCandidates || selected.importedCandidates).map((it, i) => h('li', { key: i }, it.type + ' · [' + it.start + ',' + it.end + ')'))))),
    selected?.kind === 'source' && selected.review?.status === 'review_required' && selected.review.outputMode !== 'irreversible-visual-burn' && h(PrivacyReviewDecisions, { source: selected.source, enabled, onPaused: setNotice, imported: selected.review.importedCandidates }),
    h('h3', null, '加密待发材料'), h('p', { className: 'juscite-privacy-help' }, '这里只保存在本机，仍须提示稿和每份附件分别复核签署。领取仅打开本机文件，绝不自动发送给模型。'),
    h('form', { onSubmit: e => { e.preventDefault(); void run(async () => { await privacyRequest('pending-save', { scope: 'chat', prompt, sourceIds: selectedSources, caseId: pendingCaseId || null, ruleContextId: pendingContextId || null }); setPrompt(''); setSelectedSources([]); await load(); setNotice('已加密保存待发材料；尚未交付或发送。') }) } },
      h('label', null, '待发提示文字', h('textarea', { value: prompt, maxLength: 100000, onChange: e => setPrompt(e.target.value), 'aria-label': '待发提示文字' })),
      h(PrivacyRuleBinding, { caseId: pendingCaseId, onCaseChange: setPendingCaseId, contextId: pendingContextId, onContextChange: setPendingContextId, disabled: busy }),
      h('fieldset', null, h('legend', null, '关联已有来源'), sources.filter(s => !s.legacy).map(s => h('label', { key: s.id }, h('input', { type: 'checkbox', checked: selectedSources.includes(s.id), onChange: e => setSelectedSources(vs => e.target.checked ? [...vs, s.id] : vs.filter(id => id !== s.id)) }), s.displayName))),
      h('button', { type: 'submit', className: 'juscite-privacy-button primary', disabled: busy || !prompt.trim() }, '加密保存待发材料')),
    h('p', { className: 'juscite-privacy-help' }, '迁入旧待发记录时，原文只在本机密文拥有者中转，不回传此表单。请先在上方重新勾选本次附件；原附件不会自动沿用。'),
    h('label', null, h('input', { type: 'checkbox', checked: confirmAttachments, onChange: e => setConfirmAttachments(e.target.checked), 'aria-label': '确认旧待发附件替代集合' }), '确认旧附件由上方当前勾选来源替代（可以为空）'),
    pending.map(item => h('div', { key: item.id, id: 'privacy-pending-' + item.id }, h('p', null, new Date(item.updatedAt).toLocaleString(), ' · ', item.legacy ? '历史待发，须明确迁入并重新复核' : '加密待发记录'),
      item.legacy && (item.migratedTo ? btn('查看已迁入记录 ' + item.id, async () => document.getElementById('privacy-pending-' + item.migratedTo)?.scrollIntoView({ block: 'center' })) : btn('迁入当前流程 ' + item.id, async () => { const r = await privacyRequest('pending-save', { legacyId: item.id, scope: item.scope, sourceIds: selectedSources, caseId: pendingCaseId || null, ruleContextId: pendingContextId || null, confirmMigration: true, confirmAttachmentReplacement: confirmAttachments }); setConfirmAttachments(false); await load(); setNotice(r.created ? '旧提示已在本机重新加密迁入，尚未交付或发送。' : '这条旧提示已迁入，未覆盖后续人工选择。') }, { disabled: busy || !confirmAttachments })),
      btn('复核待发 ' + item.id, async () => { setSelected({ ...(await privacyRequest('pending-review', { id: item.id })), kind: 'pending', id: item.id }); await load() }, { disabled: busy || !enabled }),
      btn('重开中断复核 ' + item.id, async () => { setSelected({ ...(await privacyRequest('pending-review', { id: item.id, restart: true })), kind: 'pending', id: item.id }); await load() }, { disabled: busy || !enabled }),
      btn('领取待发 ' + item.id, async () => { const v = await privacyRequest('pending-resume', { id: item.id }); setSelected({ ...v, kind: 'pending' }); setNotice(v.ready ? '全部材料已签署，可在本机逐份领取；未发送模型。' : '尚有未签署材料，不能交付。') }, { disabled: busy || !enabled || item.legacy }),
      btn('删除待发 ' + item.id, async () => { if (!confirm('取消本轮复核并删除这条加密待发记录？')) return; await privacyRequest('pending-delete', { id: item.id, expectedRevision: item.revision }); setSelected(null); await load() }))),
    selected?.kind === 'pending' && h('div', null, showReview(selected.review), selected.attachments?.map(it => h('div', { key: it.sourceId }, showReview(it.delivery)))),
    selected?.kind === 'pending' && h(OutboundGatePanel, { pending: selected, enabled }),
    selected?.kind === 'pending' && h(BackfillPanel, { pending: selected, enabled }),
    h('h3', null, '旧处理历史'), h('p', { className: 'juscite-privacy-help' }, '旧完成状态不等于当前签署。旧原件、密文与来源保留；重新处理必须经过当前独立复核。'),
    history.length ? h('ul', null, history.map(it => h('li', { key: it.id }, it.id, ' · ', it.historicalStatus, ' · 只读，须当前复核'))) : h('p', null, '没有旧处理记录。'))
}

function PrivacyAdministration({ enabled }) {
  const [tab, setTab] = useState('configuration'), [configuration, setConfiguration] = useState(null), [engineRoot, setEngineRoot] = useState(''), [vault, setVault] = useState(''), [rulesPath, setRulesPath] = useState(''), [policy, setPolicy] = useState('balanced')
  const [sources, setSources] = useState([]), [pending, setPending] = useState([]), [history, setHistory] = useState([]), [rules, setRules] = useState(null), [globalDraftRevision, setGlobalDraftRevision] = useState(null), [contexts, setContexts] = useState([]), [selected, setSelected] = useState(null)
  const [blacklist, setBlacklist] = useState(''), [whitelist, setWhitelist] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const load = async () => {
    if (tab === 'configuration') { if (typeof window.dsGui.getAnonymizerConfiguration !== 'function') throw Error('当前桌面版本没有本机引擎配置入口。'); const v = await window.dsGui.getAnonymizerConfiguration(); setConfiguration(v); setEngineRoot(v.documentReview.engineRoot || ''); setVault(v.documentReview.vaultDir); setRulesPath(v.documentReview.rulesFile); setPolicy(v.policy) }
    else if (tab === 'rules') { const v = await privacyRequest('rules'); setRules(v); setGlobalDraftRevision(v.revision); setBlacklist(v.blacklist.join('\n')); setWhitelist(v.whitelist.join('\n')); setContexts((await privacyRequest('contexts')).contexts); setSources((await privacyRequest('sources?pageSize=500')).sources) }
    else { const vs = await Promise.all([privacyRequest('sources?pageSize=500'), privacyRequest('pending'), privacyRequest('history')]); setSources(vs[0].sources); setPending(vs[1].items); setHistory(vs[2].items) }
  }
  useEffect(() => { void load().catch(f => setError(f.message)) }, [tab])
  useEffect(() => {
    if (!selected || !['preparing', 'review_required'].includes(selected.review?.status)) return
    let live = true
    const timer = setInterval(() => { const action = selected.kind === 'source' ? 'job-review' : 'pending-review', id = selected.kind === 'source' ? selected.source.id : selected.id; void privacyRequest(action, { id }).then(v => { if (live) setSelected({ ...v, kind: selected.kind, id: selected.id }) }, f => { if (live) setError(f.message) }) }, 1500)
    return () => { live = false; clearInterval(timer) }
  }, [selected?.kind, selected?.id, selected?.source?.id, selected?.review?.status])
  const run = async action => { setBusy(true); setError(''); setNotice(''); try { await action() } catch (f) { setError(f.message) } finally { setBusy(false) } }
  const btn = (label, action, extra = {}) => h('button', { type: 'button', className: 'juscite-privacy-button', disabled: busy, onClick: () => run(action), ...extra }, label)
  const apply = async change => { await privacyRequest('rules-apply', { revision: globalDraftRevision ?? rules.revision, ...change }); await load(); setNotice('已更新同一本机规则文件。后续 CLI 复核使用新版本；现有已启动任务不会偷偷换规则。') }
  const metadataChanged = async () => { const vs = await Promise.all([privacyRequest('contexts'), privacyRequest('rules'), privacyRequest('sources?pageSize=500')]); setContexts(vs[0].contexts); setRules(vs[1]); setSources(vs[2].sources) }
  return h('section', { 'data-privacy-administration': '' }, h('h2', null, '本机引擎与资料管理'),
    h('div', { className: 'juscite-privacy-source' }, [['configuration', '引擎设置'], ['sources', '来源与待发'], ['rules', '规则']].map(([k, l]) => btn(l, async () => { setTab(k); setSelected(null); setError('') }, { key: k, 'aria-pressed': tab === k }))),
    error && h('p', { role: 'alert', className: 'juscite-privacy-error' }, error), notice && h('p', { role: 'status', className: 'juscite-privacy-feedback' }, notice),
    tab === 'configuration' ? h(PrivacyAdminConfigTab, { configuration, setConfiguration, engineRoot, setEngineRoot, vault, setVault, rulesPath, setRulesPath, policy, setPolicy, busy, run, btn, load, setNotice })
      : tab === 'rules' ? h(PrivacyAdminRulesTab, { rules, globalDraftRevision, contexts, sources, blacklist, setBlacklist, whitelist, setWhitelist, busy, run, btn, load, apply, metadataChanged, setNotice })
        : h(PrivacyAdminSourcesTab, { enabled, sources, pending, history, selected, setSelected, busy, run, btn, load, setNotice }))
}

function LegacyTextReview({ enabled }) {
  const [id, setId] = useState(() => localStorage.getItem('juscite.privacy.jobId') || ''), [job, setJob] = useState(null), [restoration, setRestoration] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const run = async action => { setBusy(true); setError(''); setNotice(''); try { await action() } catch (f) { setError(f.message) } finally { setBusy(false) } }
  const btn = (label, action, extra = {}) => h('button', { type: 'button', className: 'juscite-privacy-button', disabled: busy || !enabled, onClick: () => run(action), ...extra }, label)
  return h('details', { style: { marginTop: 20 } }, h('summary', null, '早期独立文本任务：领取与还原'), h('p', { className: 'juscite-privacy-help' }, '这里只读取已存在的独立文本任务。它不支持本页的上下文与来源规则；新材料请使用上方正常复核入口。旧任务没有公开取消接口，不能假报取消。'), error && h('p', { role: 'alert', className: 'juscite-privacy-error' }, error), notice && h('p', { role: 'status' }, notice),
    h('label', null, '已有文本任务 ID', h('input', { style: control, value: id, onChange: e => setId(e.target.value), 'aria-label': '已有文本任务 ID' })), btn('查询早期文本任务', async () => setJob(await privacyRequest('collect', { jobId: id })), { disabled: busy || !enabled || !id.trim() }),
    job && h('div', null, job.status === 'review_required' ? h(Fragment, null, h('p', null, '原任务尚未签署，不能领取。'), job.reviewUrl && btn('打开早期文本复核', () => openPrivacyUrl(job.reviewUrl)))
      : job.status === 'done' && h(Fragment, null, h('label', null, '早期已签署文本', h('textarea', { readOnly: true, rows: 7, value: job.sanitizedText })), btn('保存早期文本 TXT', async () => downloadPrivateBytes(new TextEncoder().encode(job.sanitizedText), 'sanitized-' + job.jobId + '.txt')), h('label', null, '早期任务待还原回复', h('textarea', { value: restoration, rows: 4, onChange: e => setRestoration(e.target.value) })), btn('打开早期任务本机还原稿', async () => { const v = await privacyRequest('rehydrate', { text: restoration, mapHandle: job.mapHandle }); await openPrivacyUrl(v.restoreUrl); setNotice('已打开本机还原稿，未向模型发送。') }, { disabled: busy || !enabled || !restoration.trim() }))))
}

function OutboundGatePanel({ pending, enabled }) {
  const [collected, setCollected] = useState(null), [receipt, setReceipt] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  useEffect(() => { setCollected(null); setReceipt(null); setError(''); setNotice('') }, [pending?.id, pending?.revision])
  const run = async action => { setBusy(true); setError(''); setNotice(''); try { await action() } catch (f) { setError(f.message) } finally { setBusy(false) } }
  const btn = (label, action, extra = {}) => h('button', { type: 'button', className: 'juscite-privacy-button', disabled: busy || !enabled, onClick: action, ...extra }, label)
  return h('section', { 'data-outbound-gate': '' }, h('h4', null, '待出站清单与确认'),
    h('p', { className: 'juscite-privacy-help' }, '只有已签署的本机副本与复核派生文字会出站；未复核源原文、原值与映射表在本机拦下。'),
    error && h('p', { role: 'alert', className: 'juscite-privacy-error' }, error), notice && h('p', { role: 'status' }, notice),
    btn('收集待出站清单（不发模型）', () => run(async () => { const v = await privacyRequest('outbound-collect', { pendingId: pending.id }); setCollected(v); setNotice(v.ready ? '出站包已就绪（尚未发送），缺源为 0。' : '尚未就绪：请按缺源清单补签。') })),
    collected && h('div', null, h('p', { role: 'status' }, collected.ready ? '待出站清单就绪（尚未发送）' : '缺源阻塞，未发送'),
      h('ul', null, (collected.confirmedCopies || []).map(c => h('li', { key: c.sourceId + c.role }, '已签副本：' + (c.title || c.sourceId) + ' · ' + c.documentId + ' · r' + c.sourceRevision))),
      (collected.blocked || []).length > 0 && h('ul', { role: 'alert' }, collected.blocked.map((it, i) => h('li', { key: i }, '缺源 ' + (it.sourceId || '') + '：' + (OUTBOUND_REASONS[it.reason] || it.reason)))),
      (collected.blocked || []).length === 0 && btn('确认外发', () => run(async () => { if (!window.confirm('确认将以上已签副本与复核派生文字外发？源原文、原值与映射表不会随请求发送。')) return; const v = await privacyRequest('outbound-confirm', { pendingId: pending.id, requestId: collected.requestId, confirm: true }); setReceipt(v.outboundReceipt); setNotice('已确认外发并签发回执；原值与映射不入回执。') }), { className: 'juscite-privacy-button primary' })),
    receipt && h('div', { 'data-outbound-receipt': '' }, h('p', null, '回执 requestId：' + receipt.requestId + ' · mappingRef：' + receipt.mappingRef + ' · 签发：' + receipt.issuedAt),
      h('ul', null, (receipt.copies || []).map(c => h('li', { key: c.sourceId + c.role }, c.title + ' · ' + c.documentId + ' · r' + c.sourceRevision))),
      btn('取消出站', () => run(async () => { const v = await privacyRequest('outbound-cancel', { requestId: receipt.requestId }); setReceipt({ ...receipt, cancelledAt: v.cancelledAt }); setNotice('已取消出站：该回执禁新出站，已完成副本仍可下载。') }))))
}

function BackfillPanel({ pending, enabled }) {
  const [derived, setDerived] = useState(''), [restored, setRestored] = useState(''), [diff, setDiff] = useState(null), [notice, setNotice] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const run = async action => { setBusy(true); setError(''); try { await action() } catch (f) { setError(f.message) } finally { setBusy(false) } }
  return h('section', { 'data-backfill-diff': '' }, h('h4', null, '回填预览：脱敏稿→回填稿'),
    h('p', { className: 'juscite-privacy-help' }, '模型响应先展示脱敏稿；本机回填先看前后差异列，点「采纳」才写回工作区草稿，不自动写事实、不覆盖原件，来源锚仍指原件。'),
    h('label', null, '模型响应（脱敏稿）', h('textarea', { rows: 3, value: derived, onChange: e => setDerived(e.target.value), 'aria-label': '模型响应脱敏稿' })),
    h('label', null, '本机回填稿（待核对）', h('textarea', { rows: 3, value: restored, onChange: e => setRestored(e.target.value), 'aria-label': '本机回填稿' })),
    h('div', null, h('button', { type: 'button', className: 'juscite-privacy-button', disabled: busy || !enabled, onClick: () => run(async () => { setDiff(backfillDiffColumns(derived, restored)); setNotice('已展示前后差异；未采纳前不落盘、不写事实。') }) }, '查看前后差异（不落笔）'),
      diff && h('button', { type: 'button', className: 'juscite-privacy-button primary', disabled: busy || !enabled || !diff.changed, onClick: () => run(async () => { if (!window.confirm('采纳此回填稿并写入工作区草稿？原件与事实不会被覆盖。')) return; const v = composeAdoptedDraft({ derivedText: derived, restoredText: restored, adopted: true, title: '本机回填草稿', sourceAnchor: { pendingId: pending.id, revision: pending.revision } }); await homeRequest('juscite-docs/documents/create', { title: v.draft.title, content: v.draft.content }); setNotice('已按你的采纳写入工作区草稿；来源锚仍指原件，未自动写事实 FID。') }) }, '采纳写入工作区草稿')),
    error && h('p', { role: 'alert', className: 'juscite-privacy-error' }, error), notice && h('p', { role: 'status' }, notice),
    diff && h('div', { style: { display: 'flex', gap: 12, flexWrap: 'wrap' } }, diff.columns.map(col => h('div', { key: col.key, style: { flex: 1, minWidth: 180 } }, '【' + col.label + '】', h('pre', { style: { whiteSpace: 'pre-wrap' } }, col.text))),
      diff.diffs.length > 0 && h('ul', null, diff.diffs.map((it, i) => h('li', { key: i }, '差异：' + JSON.stringify(it.before) + ' → ' + JSON.stringify(it.after))))))
}

function PrivilegePreflightPanel({ enabled }) {
  const [fragment, setFragment] = useState(''), [target, setTarget] = useState('external-cloud'), [tier, setTier] = useState('unknown'), [termSource, setTermSource] = useState('unknown')
  const [levels, setLevels] = useState(() => Object.fromEntries(PRIVILEGE_PREFLIGHT_FACTORS.map(it => [it.key, 'CLEAN']))), [result, setResult] = useState(null), [review, setReview] = useState(null), [draft, setDraft] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [assist, setAssist] = useState(false)
  const run = async action => { setBusy(true); setError(''); try { await action() } catch (f) { setError(f.message) } finally { setBusy(false) } }
  const form = () => ({ fragment, target, tier, termSource, factors: levels })
  const grade = () => run(async () => { const v = gradePrivilegePreflight(form()); setResult(v); setReview(null); setDraft(null); setNotice(v.ok ? '纯本地机械分级完成（预检本身零云请求）。' : '请补全五因子后再分级。') })
  const makeDraft = () => run(async () => { const v = gradePrivilegePreflight(form()); if (!v.ok) throw Error('五因子未填全，不能产草稿。'); if (v.verdict === 'SAFE') throw Error('SAFE 不需要本地脱敏草稿。'); setReview(await privacyRequest('review-submit', { fileName: 'privilege-preflight.txt', contentBase64: encodePrivateBytes(new TextEncoder().encode(fragment)) })); setDraft(null); setNotice('已将待发片段送现本机脱敏复核产草稿（未出站、未签署前不可交付）。') })
  const refresh = () => run(async () => { if (!review?.documentId) throw Error('尚未提交本机复核。'); const s = await privacyRequest('document-status', { documentId: review.documentId }); const c = s.status === 'done' && s.deliveryAvailable === true ? await privacyRequest('document-collect', { documentId: review.documentId }) : null; setReview({ ...review, ...s }); setDraft(c && typeof c.sanitizedText === 'string' ? c : null); setNotice(s.deliveryAvailable === true && c?.sanitizedText ? '已取回本机草稿，请对照原文逐行核对；未签署前不标可交付。' : '尚未签署或草稿尚未产生：deliveryAvailable=false，不可交付。') })
  const sel = (value, onChange, options, label) => h('label', null, label, h('select', { style: control, value, onChange: e => onChange(e.target.value), 'aria-label': label }, options.map(o => h('option', { key: o.key ?? o, value: o.key ?? o }, o.label ?? o))))
  const snapshot = result?.ok ? result.snapshot : null
  return h('section', { 'data-privilege-preflight': '' }, h('h2', null, '外发云 AI 前特权预检（本地五因子）'),
    h('p', { className: 'juscite-privacy-help' }, '方法原文随包技能资产 privilege-preflight/SKILL.md。五因子表单与机械分级只在本机运行，点预检本身零云请求；SAFE 只表示未发现风险因子，不是法律担保。'),
    h('label', null, '实际待发片段', h('textarea', { rows: 4, value: fragment, onChange: e => setFragment(e.target.value), 'aria-label': '实际待发片段' })),
    sel(target, setTarget, PRIVILEGE_PREFLIGHT_TARGETS, '目标服务'), h('label', null, '服务套餐', h('input', { style: control, value: tier, onChange: e => setTier(e.target.value), 'aria-label': '服务套餐' })), sel(termSource, setTermSource, PRIVILEGE_PREFLIGHT_TERM_SOURCES, '保留训练/地域条款来源'),
    h('p', { className: 'juscite-privacy-help' }, '未知条款显式为 unknown，不编造 DPA 或保留天数。'),
    h('fieldset', null, h('legend', null, '五因子评分（CLEAN / CAUTION / CRITICAL）'), PRIVILEGE_PREFLIGHT_FACTORS.map(it => h('label', { key: it.key }, '(' + it.code + ') ' + it.label, sel(levels[it.key], v => setLevels(prev => ({ ...prev, [it.key]: v })), PRIVILEGE_PREFLIGHT_LEVELS, '因子 ' + it.label)))),
    h('label', null, h('input', { type: 'checkbox', checked: assist, onChange: e => setAssist(e.target.checked) }), '本地模型辅助建议（显式选择；仅本机无记忆回合，主闸不依赖）'),
    assist && h('p', { className: 'juscite-privacy-help' }, '本地模型辅助仅在 STOP 后路按显式选择使用；未配置本地模型时不发起任何云请求。'),
    h('div', null, h('button', { type: 'button', className: 'juscite-privacy-button primary', disabled: busy, onClick: grade }, '按机械规则分级（零云请求）'), result?.ok && result.verdict !== 'SAFE' && h('button', { type: 'button', className: 'juscite-privacy-button', disabled: busy || !enabled, onClick: makeDraft }, '送本机脱敏复核产草稿')),
    error && h('p', { role: 'alert', className: 'juscite-privacy-error' }, error), notice && h('p', { role: 'status' }, notice), result && !result.ok && h('p', { role: 'alert', className: 'juscite-privacy-error' }, result.message),
    result?.ok && h('div', { 'data-preflight-verdict': result.verdict }, h('h3', null, '判定：' + result.verdict), h('p', null, result.reason), h('ul', null, result.factors.map(it => h('li', { key: it.key }, '(' + it.code + ') ' + it.label + ' · ' + it.level + (it.assumed ? '（按最坏变体假设）' : '') + (it.unknown ? ' · unknown' : '')))), h('p', null, '外发影响：' + result.disclosureImpact), h('p', null, '建议：' + result.recommendation), h('p', null, '条款：' + result.terms.status + ' · DPA ' + result.terms.dpa + ' · 保留 ' + result.terms.retentionDays + ' · 训练 ' + result.terms.trainsOnData + ' · 地域 ' + result.terms.region + '；' + result.terms.note), snapshot && h('details', null, h('summary', null, '表单快照'), h('pre', null, JSON.stringify(snapshot)))),
    review && h('div', { 'data-preflight-draft': '' }, h('h3', null, '本机脱敏草稿复核（原 / 草稿对照）'), h('p', { role: 'status' }, '复核状态：' + review.status + ' · deliveryAvailable=' + String(review.deliveryAvailable === true) + (review.reviewUrl ? ' · 可在本机复核页逐项核对与签署' : '')), review.reviewUrl && h('button', { type: 'button', className: 'juscite-privacy-button', onClick: () => openPrivacyUrl(review.reviewUrl) }, '打开本机复核页'), h('button', { type: 'button', className: 'juscite-privacy-button', disabled: busy, onClick: refresh }, '刷新复核草稿状态'), h('div', { style: { display: 'flex', gap: 12, flexWrap: 'wrap' } }, h('div', { style: { flex: 1, minWidth: 180 } }, '【原片段】', h('pre', { style: { whiteSpace: 'pre-wrap' } }, fragment)), draft && h('div', { style: { flex: 1, minWidth: 180 } }, '【本机脱敏草稿（未签署）】', h('pre', { style: { whiteSpace: 'pre-wrap' } }, draft.sanitizedText)))))
}

export function PrivacyPage({ navigationTarget } = {}) {
  const { value: state, error: stateError } = usePrivacy(), [mode, setMode] = useState('document'), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const enabled = !stateError && state?.gateAvailable && state.enabled === true
  const perform = async action => { setBusy(true); setError(''); setNotice(''); try { await action() } catch (f) { setError(f.message) } finally { setBusy(false) } }
  const action = (label, onClick, extra = {}) => h('button', { type: 'button', className: 'juscite-privacy-button', disabled: busy, onClick, ...extra }, label)
  return h('main', { className: 'juscite-privacy-page', 'data-local-privacy': '' },
    h('header', { className: 'juscite-privacy-heading' }, h('div', null, h('h1', null, '本机隐私保护'), h('p', null, '先在本机处理敏感材料，再决定交付哪份内容。')),
      action(busy ? '正在处理…' : enabled ? '关闭隐私保护' : '一键开启隐私保护', () => perform(() => changePrivacy(!enabled)), { className: 'juscite-privacy-button primary', disabled: busy || !state?.gateAvailable || Boolean(stateError) })),
    h(StrictText, { api: privacyRequest, enabled: !state?.gateAvailable || enabled }),
    h('section', { className: 'juscite-privacy-status', role: 'status' }, h('strong', null, stateError ? '状态未确认' : enabled ? '已开启，以下联网服务已暂停' : '尚未开启隐私保护'),
      h('p', null, stateError || ('开启后暂停已接线的' + (state?.scope || []).map(k => privacyScopeLabels[k] || '其他受控通道').join('、') + '。')),
      h('p', null, state?.engine.configured || state?.documents.configured ? '本机复核入口已接入，模型可用性以实际提交结果为准。所有结果仍须人工复核与签署。' : '本机脱敏引擎尚未接入；当前不会以其他服务替代处理。'),
      h('p', null, '保护作用于 Juscite 后续发起的受控请求。已发出的请求、外部浏览器和其他程序由各自管理。'),
      action('刷新状态', () => perform(refreshPrivacy))),
    state?.documents?.readiness?.reason === 'model_unavailable' && h('p', { role: 'alert', className: 'juscite-privacy-error' }, '当前缺少可分发 NER 模型，能复核但不能签署交付。软件已接入不代表模型或交付已就绪。'),
    error && h('p', { role: 'alert', className: 'juscite-privacy-error' }, error), notice && h('p', { role: 'status', className: 'juscite-privacy-feedback' }, notice),
    h('div', { className: 'juscite-privacy-source', style: { flexWrap: 'wrap' } }, [['document', 'Word / 表格 / PDF / 图片'], ['text', '粘贴文字'], ['file', '文本文件'], ['preflight', '特权预检'], ['manage', '引擎与资料管理']].map(([k, l]) => action(l, () => setMode(k), { key: k, 'aria-pressed': mode === k }))),
    mode === 'manage' ? h(PrivacyAdministration, { enabled }) : mode === 'preflight' ? h(PrivilegePreflightPanel, { enabled }) : h(Fragment, null, h(DocumentReview, { key: mode === 'document' ? 'document' : 'text', state, enabled, inputMode: mode, navigationTarget }), h(LegacyTextReview, { enabled })))
}

export const privacyCss = `.juscite-privacy-badge{display:flex;align-items:center;border:1px solid var(--ds-border);border-radius:8px;position:relative;flex-shrink:0}.juscite-privacy-badge button{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:5px 10px;background:transparent;color:var(--ds-text);font:inherit;font-size:12px;border:0;cursor:pointer}.juscite-privacy-badge[data-privacy-enabled=true]{background:var(--ds-success-surface);color:var(--ds-on-success-surface)}.juscite-privacy-badge[data-privacy-enabled=true] button{color:inherit}.juscite-privacy-badge .juscite-privacy-open{border-left:1px solid var(--ds-border)}.juscite-privacy-badge button:disabled{opacity:.55;cursor:default}.juscite-privacy-inline-error{position:absolute;top:100%;right:0;min-width:220px;padding:8px;background:var(--ds-surface-card);border:1px solid var(--ds-border);color:var(--ds-danger);z-index:30}.juscite-privacy-page{height:100%;overflow:auto;color:var(--ds-text);font:inherit;padding:24px;max-width:1360px;margin:auto}.juscite-privacy-heading{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:24px}.juscite-privacy-page h1{font-size:24px;font-weight:600}.juscite-privacy-page h2{font-size:17px;font-weight:600;margin-bottom:16px}.juscite-privacy-page h3{font-weight:600;margin:16px 0 8px}.juscite-privacy-heading p,.juscite-privacy-help{color:var(--ds-text-muted);margin-top:8px;font-size:13px;line-height:1.65}.juscite-privacy-status{padding:16px 0;border-top:1px solid var(--ds-border);border-bottom:1px solid var(--ds-border);margin-bottom:24px}.juscite-privacy-status p{font-size:13px;color:var(--ds-text-muted);margin-top:6px}.juscite-privacy-columns{display:grid;grid-template-columns:1fr 1fr;gap:32px}.juscite-privacy-section{min-width:0}.juscite-privacy-page label{display:flex;flex-direction:column;gap:8px;font-size:13px}.juscite-privacy-page textarea{width:100%;resize:vertical;min-height:100px;background:var(--ds-surface-card);color:var(--ds-text);border:1px solid var(--ds-border);border-radius:8px;padding:12px;font:inherit;line-height:1.6;box-sizing:border-box}.juscite-privacy-button{min-height:32px;padding:6px 12px;border:1px solid var(--ds-border);border-radius:6px;background:var(--ds-surface-card);color:var(--ds-text);font:inherit;font-size:13px;cursor:pointer;margin:12px 8px 0 0}.juscite-privacy-button.primary{background:var(--ds-accent);color:var(--ds-accent-foreground)}.juscite-privacy-button:disabled{opacity:.45;cursor:default}.juscite-privacy-source{display:flex;gap:4px;margin-bottom:16px}.juscite-privacy-source button{margin-top:0}.juscite-privacy-source [aria-pressed=true]{background:var(--ds-surface-subtle);border-color:var(--ds-text-muted)}.juscite-privacy-upload{min-height:220px;justify-content:center;border:1px dashed var(--ds-border);border-radius:8px;padding:16px}.juscite-privacy-empty{padding:32px 20px;border:1px dashed var(--ds-border);color:var(--ds-text-muted);line-height:1.7}.juscite-privacy-job{font-size:12px;color:var(--ds-text-muted);overflow-wrap:anywhere}.juscite-privacy-error,.juscite-privacy-feedback{padding:12px 16px;border-left:3px solid var(--ds-danger);background:var(--ds-surface-subtle);margin-bottom:16px}.juscite-privacy-feedback{border-color:var(--ds-success)}.juscite-privacy-page details{border-top:1px solid var(--ds-border);margin-top:24px;padding-top:16px}.juscite-privacy-page summary{cursor:pointer;font-size:13px}.juscite-privacy-page details p{font-size:13px;color:var(--ds-text-muted);margin:12px 0}.juscite-privacy-page button:focus-visible,.juscite-privacy-page textarea:focus-visible,.juscite-privacy-badge button:focus-visible{outline:2px solid var(--ds-text);outline-offset:2px}@media(max-width:900px){.juscite-privacy-columns{grid-template-columns:1fr}.juscite-privacy-heading{align-items:flex-start;flex-direction:column}.juscite-privacy-page{padding:20px}}`
