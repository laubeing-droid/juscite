/* Extracted panel module: contract-review-app.js (decomposed into <=60L sub-components). */
import { ProvisionalStream } from '../../../workspace/client/research-client.js'
import { api, button, color, control, downloadContractFile, h, primaryControl, useEffect, useState } from './shared-ui.js'

const STATES = { draft: '尚未开始', running: '审查中', partial: '部分完成', completed: '已完成', cancelled: '已取消', needs_decision: '待决定（dealbreaker 命中）' }
const PHASES = { precheck: 'dealbreaker 预查', segment: '分段初审', independent: '独立复核', cross: '跨段联动' }
const PROFILE_HINTS = { 'nda-review': '例如：披露方 / 接收方', 'bpo-agreement-review': '例如：客户 / 供应商', 'commercial-lease-review': '例如：出租人 / 承租人', 'credit-agreement-review': '例如：借款人 / 贷款人', 'employment-agreement-review': '例如：雇主 / 雇员', 'guarantee-agreement-review': '例如：保证人 / 权利人', 'shareholder-agreement-review': '例如：多数股东 / 少数股东', 'issues-list-draft': '例如：我方代表的合同方', 'contract-risk-review': '例如：卖方 / 买方', 'contract-clause-checklist': '例如：我方代表的合同方' }
const TRIAGE_BADGE = { accept: ['建议接受', { border: '1px solid #1a7f37', color: '#1a7f37' }], review: ['待审', { border: '1px solid #b8860b', color: '#8a6d3b' }], reject: ['建议拒绝', {}] }
const profileSuffix = (key) => (key === 'contract-risk-review' || key === 'contract-clause-checklist' ? '（专用/覆盖清单，中国法合同勿选）' : key === 'msa-review' || key === 'dpa-review' || key === 'design-partner-review' ? '（含只读对照模板；报告只指来件）' : '')
const severityBadge = (sev) => ({ critical: ['致命', { border: `1px solid ${color.danger}`, color: color.danger }], high: ['高', {}], medium: ['中', {}], low: ['低', {}], unknown: ['待核', {}] })[sev] || ['待核', {}]
const freshReviewForm = () => ({ title: '', stance: '', text: '', contractStrategy: { reviewScale: 'balanced', ourPartyLabel: '' }, profile: { key: '', representedParty: '' }, targets: [], primaryIndex: 0, draftSessionId: 'draft-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8), routing: { route: '', reason: '', companySide: '', dataRole: 'unknown', clientRules: { clientId: '', revision: '', text: '' }, playbookId: '' } })

function TriagePanel({ triage, setTriage, runTriage, triageLocal, busy }) {
  if (!triage) return null
  return h('div', { 'data-change-triage': true, style: { border: `1px solid ${color.border}`, borderRadius: 8, padding: 14, marginTop: 12 } },
    h('div', { className: 'nonlit-actions', style: { justifyContent: 'space-between' } }, h('strong', null, '对手方变更分诊（AI 建议·人控批处置）'), button('收起分诊表单', () => setTriage(null), busy)),
    h('p', { className: 'nonlit-muted' }, '逐行录入或粘贴对手方变更（| 分隔：changeId|documentId|baseRevision|author|type|before|after|scope），附规则快照全文；缺规则或缺上下文由模型一律标待审，不自动放行。结果只作建议留档，正式接受/拒绝走 docs 原生修订流程。'),
    h('label', null, '对手方变更清单', h('textarea', { 'aria-label': '对手方变更清单', rows: 5, placeholder: 'C-001|doc-9|r2|对方律所|deletion|原文表述||付款条款', value: triage.changes, style: { ...control, width: '100%', boxSizing: 'border-box' }, onChange: (e) => setTriage({ ...triage, changes: e.target.value }) })),
    h('label', null, '规则快照文本（playbook / preferred positions 全文）', h('textarea', { 'aria-label': '规则快照文本', rows: 4, placeholder: '我方常用立场、底线条款等完整规则快照；可空（缺规则项将标待审）', value: triage.rules, style: { ...control, width: '100%', boxSizing: 'border-box' }, onChange: (e) => setTriage({ ...triage, rules: e.target.value }) })),
    h('div', { className: 'nonlit-actions', style: { marginTop: 8 } }, button('开始分诊（发送一次模型回合）', runTriage, busy, { 'data-triage-run': true, style: primaryControl })),
    triage.result && triage.result.ok === false && triage.result.code === 'triage_incomplete' ? h('p', { 'data-triage-incomplete': true, role: 'alert', style: { marginTop: 10, color: color.danger } }, '原始模型输出已留档，未完成分诊。' + (triage.result.detail ? '（' + triage.result.detail + '）' : '')) : null,
    triage.result?.ok ? h('div', { style: { marginTop: 10 } },
      triage.result.salvaged ? h('p', { role: 'status', style: { color: '#8a6d3b' } }, '回合收尾中断，已抢救完整结果并落库（salvage）。') : null,
      h('p', { className: 'nonlit-muted', 'data-triage-total': true }, `共 ${triage.result.triage.verdicts.length} 条结论${triage.result.triage.conflicts.length ? ` · 重复 changeId 冲突 ${triage.result.triage.conflicts.length} 条（保留先值）` : ''}${triage.result.triage.missing.length ? ` · 缺项补录 ${triage.result.triage.missing.length} 条` : ''}（分母=输入变更总数）`),
      triage.result.triage.verdicts.map((item) => {
        const [label, bs] = TRIAGE_BADGE[item.verdict] || ['待审', {}]
        return h('div', { key: item.changeId, 'data-triage-verdict-row': item.changeId, style: { borderTop: `1px solid ${color.border}`, padding: '8px 0', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
          h('code', null, item.changeId), h('span', { 'data-triage-verdict': item.verdict, style: { border: `1px solid ${color.border}`, borderRadius: 4, padding: '1px 6px', fontSize: 12, ...bs } }, label),
          item.inferred ? h('span', { style: { border: `1px solid ${color.border}`, borderRadius: 4, padding: '1px 6px', fontSize: 12, color: color.muted } }, '缺项补录') : null,
          h('span', { style: { flex: '1 1 240px' } }, item.reason),
          ['accept', 'review', 'reject'].map((verb) => button('本地记录：' + TRIAGE_BADGE[verb][0], () => triageLocal(item.changeId, verb), busy, { key: verb, style: { ...control, padding: '3px 8px', ...(item.local === verb ? { fontWeight: 700 } : {}) } })))
      })) : null)
}

function ReviewCreateForm({ projectId, form, setForm, profiles, playbooks, clients, busy, create, run, onNavigateApplication, setError, setNotice }) {
  const setTarget = (idx, k, v) => setForm((c) => ({ ...c, targets: c.targets.map((r, i) => (i === idx ? { ...r, [k]: v } : r)) }))
  const partyField = form.profile.key ? h('label', null, '我方代表', h('input', { 'aria-label': '我方代表', required: true, placeholder: PROFILE_HINTS[form.profile.key] || '我方代表的合同身份', value: form.profile.representedParty, onChange: (e) => setForm({ ...form, profile: { ...form.profile, representedParty: e.target.value } }) })) : null
  return h('form', { className: 'nonlit-form', onSubmit: (e) => { e.preventDefault(); create() } },
    h('div', { className: 'nonlit-fields' },
      h('label', null, '审查标题', h('input', { 'aria-label': '审查标题', required: true, value: form.title, onChange: (e) => setForm({ ...form, title: e.target.value }) })),
      h('label', null, '审查立场', h('input', { 'aria-label': '审查立场', placeholder: '例如：服务接受方；关注付款、验收与责任', required: true, value: form.stance, onChange: (e) => setForm({ ...form, stance: e.target.value }) })),
      h('label', null, '审查尺度', h('select', { 'aria-label': '审查尺度', value: form.contractStrategy.reviewScale, onChange: (e) => setForm({ ...form, contractStrategy: { ...form.contractStrategy, reviewScale: e.target.value } }) }, [['strict', '严格'], ['balanced', '均衡'], ['fast', '快速']].map(([v, l]) => h('option', { key: v, value: v }, l)))),
      h('label', null, '我方代表方', h('input', { 'aria-label': '我方代表方', placeholder: '例如：甲方（可空）', value: form.contractStrategy.ourPartyLabel, onChange: (e) => setForm({ ...form, contractStrategy: { ...form.contractStrategy, ourPartyLabel: e.target.value } }) })),
      h('label', null, '专项方法', h('select', { 'aria-label': '专项方法', value: form.profile.key, onChange: (e) => setForm({ ...form, profile: { key: e.target.value, representedParty: '' } }) }, h('option', { value: '' }, '通用（不选）'), profiles.map((k) => h('option', { key: k, value: k }, k + profileSuffix(k))))),
      partyField),
    h('details', { 'data-review-targets': true }, h('summary', null, '目标与参照文件（可选：引用文书库 documents 的 documentId/revision，恰好一份目标）'),
      form.targets.length === 0 && h('p', { className: 'nonlit-muted' }, '尚未添加目标文件；不添加则按粘贴全文直接审查。'),
      form.targets.map((row, idx) => h('div', { key: idx, style: { display: 'flex', gap: 8, alignItems: 'center', margin: '6px 0', flexWrap: 'wrap' } },
        h('select', { 'aria-label': '第' + (idx + 1) + '行角色', value: row.role, onChange: (e) => setTarget(idx, 'role', e.target.value) }, [['target', '目标主文件'], ['reference', '参照文件']].map(([v, l]) => h('option', { key: v, value: v }, l))),
        h('input', { 'aria-label': '第' + (idx + 1) + '行documentId', placeholder: 'documentId', style: { ...control, flex: '1 1 200px' }, value: row.documentId, onChange: (e) => setTarget(idx, 'documentId', e.target.value) }),
        h('input', { 'aria-label': '第' + (idx + 1) + '行revision', type: 'number', min: 1, step: 1, placeholder: 'revision', style: { ...control, maxWidth: 110 }, value: row.revision, onChange: (e) => setTarget(idx, 'revision', e.target.value) }),
        h('label', { style: { display: 'flex', gap: 4, alignItems: 'center' } }, h('input', { type: 'radio', 'aria-label': '第' + (idx + 1) + '行设为主文件', name: 'review-primary', disabled: row.role !== 'target', checked: form.primaryIndex === idx, onChange: () => setForm({ ...form, primaryIndex: idx }) }), '主文件'),
        button('移除第' + (idx + 1) + '行', () => setForm((c) => ({ ...c, targets: c.targets.filter((_, i) => i !== idx) })), busy, { style: { ...control, padding: '4px 8px' } }))),
      h('div', { className: 'nonlit-actions' }, button('添加一行目标/参照', () => setForm((c) => ({ ...c, targets: [...c.targets, { role: 'target', documentId: '', revision: '' }] })), busy))),
    h('details', { 'data-review-routing': true }, h('summary', null, '入口判边（可选：审查路由 / 我方侧别 / 数据角色 / 客户 standing rules）'),
      h('div', { className: 'nonlit-fields', style: { marginTop: 10 } },
        h('label', null, '审查入口路由', h('select', { 'aria-label': '审查入口路由', value: form.routing.route, onChange: (e) => setForm({ ...form, routing: { ...form.routing, route: e.target.value } }) }, [['', '自动（generic）'], ['vendor', '供应商协议（先跑 dealbreaker 预查）'], ['nda', '保密协议（三色分诊）'], ['saas', 'SaaS 协议（六专项覆盖）'], ['dpa', '数据处理协议（按角色双向审查）'], ['msa', '主服务协议'], ['design-partner', '设计伙伴协议']].map(([v, l]) => h('option', { key: v, value: v }, l)))),
        h('label', null, '我方侧别', h('select', { 'aria-label': '我方侧别', value: form.routing.companySide, onChange: (e) => setForm({ ...form, routing: { ...form.routing, companySide: e.target.value } }) }, [['', '不明'], ['采购方', '采购方'], ['供应方', '供应方'], ['销售方', '销售方']].map(([v, l]) => h('option', { key: v, value: v }, l)))),
        h('label', null, '数据角色（DPA）', h('select', { 'aria-label': '数据角色', value: form.routing.dataRole, onChange: (e) => setForm({ ...form, routing: { ...form.routing, dataRole: e.target.value } }) }, [['unknown', '不明（不猜，先澄清）'], ['controller', '控制者 controller'], ['processor', '处理者 processor']].map(([v, l]) => h('option', { key: v, value: v }, l)))),
        h('label', null, '判边理由', h('input', { 'aria-label': '判边理由', placeholder: '例如：标题为供应商协议且为我方采购', value: form.routing.reason, onChange: (e) => setForm({ ...form, routing: { ...form.routing, reason: e.target.value } }) })),
        h('label', null, '立场规则', h('select', { 'aria-label': '立场规则', value: form.routing.playbookId || '', onChange: (e) => setForm({ ...form, routing: { ...form.routing, playbookId: e.target.value } }) }, h('option', { value: '' }, '不附立场规则（可空）'), playbooks.map((r) => h('option', { key: r.id, value: r.id }, `${r.name}（${r.contract_type} · ${r.jurisdiction} · ${r.side}${r.builtin ? ' · 内置' : ''}）`))), h('p', { className: 'nonlit-muted' }, '选用后本审查同步输出 playbook fit 判定（四态+逐字引用）；审查中冻结所选版本。'), button('把立场规则带入工作台', () => { if (!onNavigateApplication?.('workspace-home', undefined, { id: crypto.randomUUID(), kind: 'runPlaybook', payload: { playbookId: form.routing.playbookId, projectId } })) setError('工作台入口不可用') }, !form.routing.playbookId || busy)),
        h('details', null, h('summary', null, '客户 standing rules（可选：随首轮快照并入，冲突不静默）'),
          h('label', null, '客户', h('select', { 'aria-label': '客户规则客户', value: form.routing.clientRules.clientId, onChange: (e) => setForm({ ...form, routing: { ...form.routing, clientRules: { ...form.routing.clientRules, clientId: e.target.value } } }) }, h('option', { value: '' }, '不并入客户规则'), clients.map((r) => h('option', { key: r.id, value: r.id }, r.name)))),
          h('label', null, '规则文本', h('textarea', { 'aria-label': '客户规则文本', rows: 4, placeholder: '客户已审定的 standing rules 全文', value: form.routing.clientRules.text, onChange: (e) => setForm({ ...form, routing: { ...form.routing, clientRules: { ...form.routing.clientRules, text: e.target.value } } }) })),
          h('p', { className: 'nonlit-muted' }, `规则版本 rev ${form.routing.clientRules.revision || '1'}（只读，随审查冻结；冲突项出具名待决定，不由模型静默取舍）`)))),
    h('label', null, '读取UTF-8合同文本', h('input', { 'aria-label': '读取UTF-8合同文本', type: 'file', accept: '.txt,.md', onChange: (e) => { const file = e.target.files?.[0]; if (file) run(async () => { const text = await file.text(); if (text.length > 500000) throw Error(`合同 ${text.length} 字符，超过500000字符，请按独立合同处理，不能截断`); setForm((c) => ({ ...c, text })) }) } })),
    button('用 Pi 识别类型（首 6000 字）', () => run(async () => { const r = await api('/nonlit/reviews/classify', { text: form.text }); setForm((c) => (c && c.text === form.text && c.reviewType === form.reviewType ? { ...c, reviewType: r.reviewType } : c)) }), busy || !form.text),
    h('label', null, '合同类型（可覆盖）', h('input', { value: form.reviewType ?? form.text.match(/(?:买卖|租赁|劳动|服务|借款|保密)(?:合同|协议)/)?.[0] ?? '', onChange: (e) => setForm({ ...form, reviewType: e.target.value }) })),
    h('label', null, '合同全文', h('textarea', { 'aria-label': '合同全文', required: true, rows: 14, value: form.text, onChange: (e) => setForm({ ...form, text: e.target.value }) })),
    h('p', { className: 'nonlit-muted' }, `${form.text.length}字符。导出为文本合同的Word修订副本；保留换行，不继承来源Word的版式。原始文件只读。`),
    h('div', { className: 'nonlit-actions' }, h('button', { type: 'submit', style: primaryControl, disabled: busy }, '保存审查任务'), button('取消审查草稿', () => { setForm(null); setNotice('草稿已取消，未创建审查任务') }, busy)))
}

function ReviewDetailView({ value, setValue, setError, setNotice, list, error, start, continueReview, cancel, picked, setPicked, decisions, setDecisions, author, setAuthor, select, download, exportTable, exportError, exportIssues, triage, setTriage, runTriage, triageLocal, busy, run }) {
  const running = value.review.status === 'running'
  return h('div', null,
    value.steps?.filter((s) => s.stream && s.turn_id && s.status !== 'queued' && s.status !== 'completed').map((s) => h(ProvisionalStream, { key: value.review.id + s.turn_id, stream: s.stream })),
    value.review.status === 'completed' && h('p', null, '原文定位已核验 · 法律适用待核'),
    h('div', { className: 'nonlit-actions' }, button('返回审查列表', () => { setValue(null); setError(''); list() }, busy), h('strong', null, value.review.title), h('span', { 'aria-label': '合同审查状态' }, STATES[value.review.status]),
      running ? button('取消正在进行的审查', cancel, busy) : value.review.status === 'needs_decision' ? button('继续常规审查（已知晓命中）', continueReview, busy, { 'data-review-continue': true, style: primaryControl }) : value.review.status !== 'completed' && button(value.review.status === 'draft' && !/usage_budget_exhausted|admission_full/.test(error) ? '开始审查' : '重试未完成审查', start, busy, { style: primaryControl }),
      value.routing?.route === 'vendor' && value.review.status !== 'needs_decision' && value.review.status !== 'completed' ? h('span', { 'data-review-precheck-hint': true, className: 'nonlit-muted' }, '先跑 dealbreaker 预查') : null),
    value.queue && h('p', { 'aria-label': '审查队列' }, `第 ${Math.min(value.steps.length, value.steps.filter((s) => s.status === 'completed').length + 1)}/${value.steps.length} 项 · 在途 ${value.queue.running} · 排队 ${value.queue.queued}`, value.usage && ` · 模型预算 ${value.usage.usedCalls}/${value.usage.plan.modelCalls} 次 · 已用及预留 ${value.usage.usedOutputTokens}/${value.usage.plan.outputTokens} 输出 token`),
    value.review.error && h('p', { style: { color: color.danger } }, value.review.error),
    Array.isArray(value.stale) && value.stale.length ? h('div', { 'data-review-stale': true, role: 'note', style: { border: `1px solid ${color.border}`, borderLeft: `3px solid ${color.danger}`, padding: '8px 12px', marginBottom: 10 } }, value.stale.map((e, i) => h('p', { key: i, style: { margin: '2px 0' } }, e.documentId ? (e.unknown ? `来源版本暂读不到，未核（${e.label || e.documentId}），不当作仍新鲜。` : `第 ${i + 1} 份文件已从 revision ${e.from} 变为 ${e.to}，意见基于旧版本。`) : e.strategy === 'reviewScale' ? `审查尺度设置已从原始值「${e.from}」归一为 balanced。` : e.strategy === 'stance' ? `审查立场在创建后已变更（${e.from} → ${e.to}），意见基于旧立场。` : ''))) : null,
    h('p', { className: 'nonlit-muted' }, `${value.review.original_text.length}字符 · ${value.steps.filter((s) => s.status === 'completed').length}/${value.steps.length}个审查环节完成 · ${value.issues.length}条已取得意见`),
    h('div', { className: 'nonlit-actions', 'data-triage-entry': true }, button('对手方变更分诊', () => setTriage({ changes: '', rules: '', result: null }), busy, { 'data-triage-open': true })),
    h(TriagePanel, { triage, setTriage, runTriage, triageLocal, busy }),
    h('details', null, h('summary', null, '查看审查原文'), h('pre', { style: { whiteSpace: 'pre-wrap', font: 'inherit', maxHeight: 320, overflow: 'auto' } }, value.review.original_text)),
    h('ul', { 'aria-label': '合同审查环节', style: { paddingLeft: 20 } }, value.steps.map((s) => h('li', { key: s.id }, `${PHASES[s.phase]}${s.phase === 'cross' ? '' : ' 第' + (s.part_no + 1) + '段'}：${({ queued: '等待', running: '进行中', completed: '已完成', failed: '失败', interrupted: '已中断', cancelled: '已取消' })[s.status]}`, s.error && h('span', { style: { color: color.danger } }, '；' + s.error)))),
    value.issues.length ? h('div', null, value.issues.map((issue, idx) => h('article', { key: issue.id, 'data-review-issue-id': issue.id, style: { padding: '16px 0', borderTop: '1px solid var(--ds-border)' } },
      h('label', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
        issue.reanchor !== 'needs_reanchor' && h('input', { type: 'checkbox', 'aria-label': '选用修改 ' + (idx + 1), disabled: busy || running, checked: picked.includes(issue.id), onChange: (e) => setPicked(e.target.checked ? [...picked, issue.id] : picked.filter((id) => id !== issue.id)) }),
        h('label', null, '决策 ', h('select', { value: decisions[issue.id] || issue.decision || 'open', disabled: busy, onChange: (e) => setDecisions({ ...decisions, [issue.id]: e.target.value }) }, [['open', '未决定'], ['accepted', '接受'], ['rejected', '拒绝']].map(([k, l]) => h('option', { key: k, value: k }, l)))),
        issue.reanchor === 'needs_reanchor' && h('span', { 'data-reanchor': 'needs_reanchor', style: { border: `1px solid ${color.border}`, borderRadius: 4, padding: '1px 6px', fontSize: 12, color: color.danger } }, '待重新定位'),
        h('strong', null, `${idx + 1}. ${PHASES[issue.source.phase]}${issue.source.phase === 'cross' ? '' : ' · 第' + (issue.source.part + 1) + '段'}`),
        h('span', { 'data-review-severity': issue.severity, style: { border: `1px solid ${color.border}`, borderRadius: 4, padding: '1px 6px', fontSize: 12, ...(issue.severity === 'critical' ? { borderColor: color.danger, color: color.danger } : {}) } }, '严重度：' + severityBadge(issue.severity)[0]),
        Array.isArray(issue.sources) && issue.sources.some((s) => String(s).includes('客户规则冲突')) ? h('span', { 'data-review-client-rule-conflict': true, style: { border: '1px solid #b8860b', borderRadius: 4, padding: '1px 6px', fontSize: 12, color: '#8a6d3b' } }, '客户规则冲突-待决定') : null),
      h('p', null, '原文：', h('q', null, issue.quote)), h('p', null, '建议改为：', issue.replacement || '（删除所引原文）'), h('p', null, issue.reason),
      h('p', { className: 'nonlit-muted' }, '依据待核：' + (issue.sources.join('；') || '未提供法律依据，不据此确认法律结论')),
      h('details', null, h('summary', null, '查看意见来源与联动'), h('p', null, `原文字符 ${issue.start}–${issue.end} · 意见 ${issue.id}`), h('p', null, `模型会话 ${issue.source.threadId} / 回合 ${issue.source.turnId}`), issue.links.length ? h('p', null, '关联意见：' + issue.links.join('；')) : h('p', null, '未关联其他意见')))),
      h('div', { className: 'nonlit-form', style: { marginTop: 20 } }, h('p', { className: 'nonlit-muted' }, '相互重叠的建议需比较后只选一条。仅将当前勾选项写成Word插入/删除修订。'),
        h('div', { className: 'nonlit-actions' }, button('保存所选修订', () => run(async () => { await select(); setNotice('所选修订已保存') }), busy || running), h('label', null, '修订署名', h('input', { 'aria-label': '修订署名', value: author, onChange: (e) => setAuthor(e.target.value) })),
          button('导出所选Word修订', download, busy || running || !author.trim(), { style: { ...primaryControl, opacity: busy || running || !author.trim() ? .55 : 1 } }),
          button('导出 CSV', () => exportTable('csv'), busy || !picked.length || running), button('导出 TSV', () => exportTable('tsv'), busy || !picked.length || running), button('复制 TSV', () => exportTable('tsv', true), busy || !picked.length || running),
          exportError && button('下载导出错误', () => downloadContractFile({ filename: 'export-error.txt', contentType: 'text/plain', text: exportError })),
          button('生成 issues 清单', exportIssues, busy || running || !value.issues.length || !author.trim(), { 'data-review-issues-docx': true, style: { opacity: busy || running || !value.issues.length || !author.trim() ? .55 : 1 } }))),
      value.review.last_export.path && h('p', { 'aria-label': '上次合同修订导出' }, '上次导出：' + value.review.last_export.path))
      : h('p', { className: 'nonlit-muted' }, value.review.status === 'completed' ? '本轮审查未提出修改意见，仍需人工核对合同。' : '尚未取得有效意见，失败或取消不会记作审查通过。'))
}

export function ContractReviewApplication({ projectId, initialDraft, onDraftConsumed, openedReview, onReviewConsumed, onNavigateApplication }) {
  const [jobs, setJobs] = useState([]), [value, setValue] = useState(null), [form, setForm] = useState(null), [picked, setPicked] = useState([]), [author, setAuthor] = useState('')
  const [profiles, setProfiles] = useState([]), [clients, setClients] = useState([]), [playbooks, setPlaybooks] = useState([]), [decisions, setDecisions] = useState({})
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [exportError, setExportError] = useState(''), [triage, setTriage] = useState(null)
  const run = async (fn) => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
  const list = async () => setJobs((await api('/nonlit/reviews?project_id=' + encodeURIComponent(projectId))).reviews)
  const show = (res) => { setValue(res); setPicked(res.review.selected_ids); setAuthor(res.review.reviewerName || ''); setDecisions({}) }
  const open = async (id) => { setValue(null); setForm(null); show(await api('/nonlit/reviews/item?id=' + encodeURIComponent(id))) }
  useEffect(() => { if (openedReview?.review?.project_id === projectId) { setForm(null); show(openedReview); onReviewConsumed?.() } }, [openedReview, projectId])
  useEffect(() => { run(list) }, [projectId])
  useEffect(() => { api('/nonlit/profiles').then((v) => setProfiles(v.profiles)).catch((e) => setError(e.message)); api('/clients?limit=500').then((v) => setClients(v.clients || [])).catch(() => {}); api('/playbooks/list').then((v) => setPlaybooks(v.playbooks || [])).catch(() => {}) }, [])
  useEffect(() => { if (value?.review.status !== 'running') return; let active = true; const t = setInterval(() => api('/nonlit/reviews/item?id=' + encodeURIComponent(value.review.id)).then((r) => { if (active) { setValue(r); if (r.review.status !== 'running') list() } }).catch((e) => { if (active) setError(e.message) }), 5000); return () => { active = false; clearInterval(t) } }, [value?.review.id, value?.review.status])
  useEffect(() => { if (initialDraft) { setValue(null); setError(''); setNotice(''); setForm({ ...freshReviewForm(), title: initialDraft.title || '' }); onDraftConsumed?.() } }, [initialDraft])
  useEffect(() => { const jump = (e) => { if (e.detail?.reviewId) run(() => open(e.detail.reviewId)) }; window.addEventListener('juscite:open-contract-review', jump); return () => window.removeEventListener('juscite:open-contract-review', jump) }, [])
  const create = () => run(async () => {
    if (form.profile.key && !form.profile.representedParty.trim()) throw Error('选择专项方法时须填写我方代表（未明确代表方先完成一次必要追问）')
    const targets = form.targets.map((r) => ({ role: r.role, documentId: r.documentId.trim(), revision: Number(r.revision) })).filter((r) => r.documentId)
    const rt = form.routing, hasRules = rt.clientRules.text.trim()
    if (hasRules && !rt.clientRules.clientId) throw Error('填写客户规则时须先选择客户（clientId）')
    const routingPayload = (rt.route || rt.companySide.trim() || rt.dataRole !== 'unknown' || rt.reason.trim() || hasRules) ? { ...(rt.route ? { route: rt.route } : {}), ...(rt.reason.trim() ? { reason: rt.reason.trim() } : {}), ...(rt.companySide.trim() ? { companySide: rt.companySide.trim() } : {}), dataRole: rt.dataRole || 'unknown', ...(hasRules ? { clientRules: { clientId: rt.clientRules.clientId, revision: Number(rt.clientRules.revision) || 1, text: rt.clientRules.text } } : {}) } : undefined
    if (form.text.length > 500000) throw Error(`合同正文 ${form.text.length} 字符，超过 500000 字符上限`)
    const res = await api('/nonlit/reviews/create', { reviewType: form.reviewType, project_id: projectId, title: form.title, stance: form.stance, text: form.text, contractStrategy: { reviewScale: form.contractStrategy.reviewScale, ...(form.contractStrategy.ourPartyLabel.trim() ? { ourPartyLabel: form.contractStrategy.ourPartyLabel.trim() } : {}) }, draftSessionId: form.draftSessionId, ...(form.profile.key ? { profile: { key: form.profile.key, representedParty: form.profile.representedParty.trim() } } : {}), ...(targets.length ? { targets, primaryIndex: form.primaryIndex } : {}), ...(routingPayload ? { routing: routingPayload } : {}), ...(rt.playbookId ? { playbookId: rt.playbookId } : {}) })
    sessionStorage.setItem('jc.lastReviewId', res.review.id); show(res); setForm(null); await list(); setNotice('审查任务已保存，原文保持独立副本；点击“开始审查”运行。')
  })
  const start = () => run(async () => { show(await api('/nonlit/reviews/start', { id: value.review.id, expectedRevision: value.review.revision })); await list(); setNotice('审查已开始，可随时取消；已取得意见会保留。') })
  const continueReview = () => run(async () => { show(await api('/nonlit/reviews/continue', { id: value.review.id, expectedRevision: value.review.revision, confirmed: true })); await list(); setNotice('已确认知晓 dealbreaker 命中；点击“重试未完成审查”继续常规审查。') })
  const cancel = () => run(async () => { const r = await api('/nonlit/reviews/cancel', { id: value.review.id }); show(r); await list(); setNotice(r.partial?.interrupt || '审查已取消，已取得意见保留，可重试剩余环节。') })
  const select = async () => { const r = await api('/nonlit/reviews/select', { id: value.review.id, expectedRevision: value.review.revision, ids: picked, decisions }); show(r); return r }
  const exportTable = (format, copy = false) => run(async () => { setExportError(''); try { const sel = await select(), res = await api('/nonlit/reviews/export', { id: sel.review.id, expectedRevision: sel.review.revision, format }); show(res); if (copy) { try { await navigator.clipboard.writeText(new TextDecoder().decode(Uint8Array.from(atob(res.export.base64), (c) => c.charCodeAt(0)))); setNotice('已复制 ' + res.export.applied_ids.length + ' 条意见。'); return } catch { downloadContractFile(res.export); setNotice('剪贴板不可用，已下载同一份 TSV。'); return } } downloadContractFile(res.export); setNotice('已导出 ' + res.export.applied_ids.length + ' 条意见。') } catch (e) { setExportError(e.message); throw e } })
  const download = () => run(async () => { const sel = await select(), res = await api('/nonlit/reviews/export', { id: sel.review.id, expectedRevision: sel.review.revision, author }); show(res); downloadContractFile({ base64: res.export.base64, filename: res.export.filename, contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }); setNotice(`所选${res.export.applied_ids.length}条修订已导出：${res.export.path}。原文未改。署名显示：${res.displayAuthor || author || '（空）'}（DOCX 修订 author 语义不变）。`) })
  const exportIssues = () => run(async () => { const sel = await select(), res = await api('/nonlit/reviews/issues-docx', { id: sel.review.id, expectedRevision: sel.review.revision, author }); show(res); downloadContractFile({ base64: res.issues_docx.base64, filename: 'issues 清单-' + sel.review.title + '.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }); setNotice('issues 清单已生成：' + res.issues_docx.path) })
  const runTriage = () => run(async () => {
    const changes = String(triage.changes || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => { const p = l.split('|').map((x) => x.trim()); if (!p[0]) throw Error('每行须以 changeId 开头（| 分隔：changeId|documentId|baseRevision|author|type|before|after|scope）'); const [changeId, documentId = '', baseRevision = '', lineAuthor = '', type = '', before = '', after = '', scope = ''] = p; return { changeId, documentId, baseRevision, author: lineAuthor, type, before, after, scope } })
    if (!changes.length) throw Error('请逐行录入对手方变更（每行以 changeId 开头，| 分隔八列）')
    setTriage({ ...triage, result: await api('/nonlit/reviews/changes/triage', { changes, rulesSnapshot: triage.rules, reviewId: value.review.id }) })
  })
  const triageLocal = (cid, v) => setTriage((c) => ({ ...c, result: { ...c.result, triage: { ...c.result.triage, verdicts: c.result.triage.verdicts.map((it) => (it.changeId === cid ? { ...it, local: v } : it)) } } }))
  return h('section', { 'data-contract-review': true, style: { borderTop: '1px solid var(--ds-border)', paddingTop: 20, marginTop: 28 } },
    h('div', { className: 'nonlit-actions', style: { justifyContent: 'space-between' } }, h('h2', null, '合同审查'), button('新建合同审查', () => { setForm(freshReviewForm()); setValue(null); setError(''); setNotice('') }, busy)),
    h('p', { className: 'nonlit-muted' }, '全文分段初审、独立复核及跨段联动后，逐条选择修改。意见中的法律依据仍需专业核验。'),
    error && h('p', { role: 'alert', style: { color: color.danger } }, error), notice && h('p', { role: 'status' }, notice),
    form ? h(ReviewCreateForm, { projectId, form, setForm, profiles, playbooks, clients, busy, create, run, onNavigateApplication, setError, setNotice })
      : value ? h(ReviewDetailView, { value, setValue, setError, setNotice, list, error, start, continueReview, cancel, picked, setPicked, decisions, setDecisions, author, setAuthor, select, download, exportTable, exportError, exportIssues, triage, setTriage, runTriage, triageLocal, busy, run })
        : jobs.length ? h('ul', { 'aria-label': '合同审查任务', style: { listStyle: 'none', padding: 0 } }, jobs.map((j) => h('li', { key: j.id, style: { borderBottom: '1px solid var(--ds-border)', padding: '10px 0' } }, button(j.title, () => run(() => open(j.id)), busy), h('span', { className: 'nonlit-muted', style: { marginLeft: 12 } }, STATES[j.status])))) : h('p', { className: 'nonlit-muted' }, '还没有合同审查任务，点击“新建合同审查”读取或粘贴全文。'))
}
