import { createElement as h, useState, useEffect, useRef } from 'react'

const button = (label, onClick, disabled = false) => h('button', { type: 'button', onClick, disabled }, label)
const field = (name, label, value = '', type = 'text') => h('label', null, label, h('input', { name, type, defaultValue: value, required: true, style: { width: '96%' } }))
const block = (title, ...items) => h('details', { className: 'jd-change' }, h('summary', null, title), ...items)
const p = (...args) => h('p', null, ...args)
const pretty = (data) => JSON.stringify(data, null, 2)
const jsonField = (label, value) => h('label', null, label, h('textarea', { name: 'data', rows: 8, style: { width: '96%' }, defaultValue: pretty(value) }))
const state = { pending: '待复核', draft: '草稿', approved: '已通过', awaiting: '复核中', rejected: '已退回', cancelled: '已取消', needs_review: '当前版本待复核', open: '可复核', decided: '已决定', revoked: '已撤销', expired: '已过期', stale: '版本已失效' }
const roles = { owner: '管理人', viewer: '只读', reviewer: '复核评语', approver: '审批人', exporter: '导出', drafter: '起草人' }
const GRANT = 'governance/members/grant', REVOKE = 'governance/members/revoke'

function choose(name, value) {
  return h('select', { name, defaultValue: value }, Object.entries(roles).filter(([k]) => k !== 'owner').map(([k, label]) => h('option', { key: k, value: k }, label)))
}

function makeForm(warn) {
  return (label, handle, ...fields) => h('form', {
    onSubmit: (e) => {
      e.preventDefault()
      try { handle(Object.fromEntries(new window.FormData(e.currentTarget))) }
      catch { warn('请检查 JSON 格式') }
    },
  }, ...fields, h('button', { type: 'submit' }, label))
}

function renderSetup(row, form, send) {
  const example = ['Draft', 'Review', 'Publish'].map((name) => ({ name, approvers: [row.principal] }))
  const policy = row.policy ? JSON.parse(row.policy.policy_json) : { roles: [{ key: 'legal', approvers: [row.principal] }], rules: [{ key: 'terms', roleKey: 'legal', pattern: 'liability', flags: 'i' }] }
  return block('节点与审批规则',
    p('审批人填写已授权的成员 ID。示例规则须确认保存后才启用。'),
    form('新增流程', (q) => send('approvals/flows', { name: q.name, nodes: JSON.parse(q.data) }), field('name', '流程名称'), jsonField('顺序节点', example)),
    row.flows.map((f) => h('div', { key: f.id + f.revision }, form('保存流程 r' + f.revision, (q) => send('approvals/flows', { flowId: f.id, flowRevision: f.revision, name: q.name, nodes: JSON.parse(q.data) }), field('name', '名称', f.name), jsonField('节点', JSON.parse(f.nodes_json))))),
    form('保存审批矩阵', (q) => send('approvals/rules', { policy: JSON.parse(q.data), policyRevision: row.policy?.revision }), jsonField('角色、正则和优先级', policy)))
}

function renderMembers(row, owner, local, form, send) {
  return block('成员、分享引用与活动',
    p('文书权限独立于 Word 作者和建议人。团队邀请接受后仍须授予案件及文书权限。未自动发送通知。'),
    row.members.map((m) => h('div', { key: m.principal + m.revision }, p(m.principal, ' · ', roles[m.role]),
      owner && m.role !== 'owner' && form('调整角色', (q) => send(GRANT, { principal: m.principal, memberRevision: m.revision, role: q.role }), choose('role', m.role)),
      owner && m.role !== 'owner' && button('撤销成员', () => send(REVOKE, { principal: m.principal, memberRevision: m.revision })))),
    owner && !local && form('授予角色', (q) => send(GRANT, { ...q, memberRevision: row.revoked.find((m) => m.principal === q.principal)?.revision }), field('principal', '团队成员 ID'), choose('role')),
    owner && !local && form('关联邀请', (q) => send(GRANT, q), field('shareRef', '团队邀请或访客授权 ID'), h('label', null, h('input', { type: 'checkbox', name: 'guest' }), '绑定本版本访客授权（只读/建议/编辑对应只读/复核评语/起草人）'), choose('role')),
    row.shares.map((m) => h('div', { key: m.share_ref + m.revision }, p(m.share_ref, ' · ', roles[m.role], m.revoked_at ? ' · 已撤销' : ''),
      !m.revoked_at && form('调整引用', (q) => send(GRANT, { shareRef: m.share_ref, shareRevision: m.revision, guest: !!m.principal, ...q }), choose('role', m.role)),
      !m.revoked_at && button('撤销引用', () => send(REVOKE, { shareRef: m.share_ref, shareRevision: m.revision })))),
    row.events.map((v) => h('p', { key: v.id }, v.actor + ' · ' + v.action + ' · ' + v.target + ' · ' + new Date(v.acted_at).toLocaleString(), v.action === 'comment' && (' · ' + JSON.parse(v.detail).comment))))
}

function renderPublicLinks(row, link, expose, form, send) {
  const available = row.publicState.available
  return block('外部条目复核',
    available
      ? form('确认公开并生成一次决定链接', (q) => send('public-approvals/link', { items: JSON.parse(q.data), ttl: Number(q.hours) * 3600000, confirm: true }),
        p('仅公开下列条目。持链接者可一次决定，请先核对披露范围。'), jsonField('公开条目', [{ title: '', reason: '' }]), field('hours', '小时', '24', 'number'))
      : p('公开复核网关或管理权限不可用 · public_egress_unavailable'),
    link && h('div', null, h('textarea', { value: link, readOnly: true, 'aria-label': '仅展示一次的复核链接' }), button('隐藏链接', () => expose(''))),
    row.publicState.items.map((m) => h('div', { key: m.id }, p('r' + m.document_revision, ' · ', state[m.state], ' · ', new Date(m.expires_at).toLocaleString(), m.decision === 'approve' ? ' · 通过' : m.decision === 'reject' ? ' · 退回' : ''),
      m.state === 'open' && button('撤销链接', () => send('public-approvals/link', { action: 'revoke', linkId: m.id })))))
}

function renderReviewBody({ row, id, current, working, blocked, link, expose, form, send }) {
  const owner = row.role === 'owner', local = row.basis === 'local_single_user'
  return h('fieldset', { disabled: working || blocked, style: { minWidth: 0, border: 0, padding: 0 } },
    p(row.title, ' · r' + row.revision, ' · ', state[row.status]), p(id, ' · ', roles[row.role]),
    p(local ? '仅本机自查，未送交团队，不构成双人复核。' : '审批只记录流程状态，不替代签章或法律判断。'),
    block('查看已存正文', p(row.content || '仅有附件，请核对原件后再决策。')),
    row.role === 'drafter' && !current && form('保存正文', (q) => send('documents/update', { id, expected_revision: row.revision, content: q.data, documentId: undefined, revision: undefined }), h('textarea', { name: 'data', rows: 8, defaultValue: row.content })),
    ['owner', 'reviewer', 'approver'].includes(row.role) && form('写复核评语', (q) => send(GRANT, { ...q, action: 'comment' }), field('comment', '评语')),
    owner && renderSetup(row, form, send), button('按审批规则分析', () => send('approvals/rules/evaluate', {})),
    row.matches.map((v) => { const d = JSON.parse(v.result); return h('p', { key: v.id }, 'r' + d.version + ' · 矩阵 ' + d.policyRevision + ' · 命中 ' + (d.matches.join('、') || '无') + ' · 需要 ' + (d.required_roles.join('、') || '无') + ' · 缺少 ' + (d.missing_roles.join('、') || '无')) }),
    (owner || row.role === 'drafter') && form('创建复核草稿', (q) => send('approvals/requests/create', q), field('reason', '请求说明')),
    row.requests.map((r) => h('div', { key: r.id }, p('r' + r.document_revision + ' · ' + state[r.state] + ' · ' + r.reason),
      owner && r.state === 'draft' && r.document_revision === row.revision && form(local ? '发起本机自查' : '发起人工复核', (q) => {
        const flow = row.flows.find((f) => f.id === q.flowId)
        send('approvals/instances/create', { ...q, flowRevision: flow?.revision, policyRevision: row.policy?.revision, requestId: r.id, requestRevision: r.revision, localReview: local })
      }, h('select', { name: 'flowId' }, h('option', { value: '' }, '按已配置规则'), row.flows.map((f) => h('option', { key: f.id, value: f.id }, f.name)))))),
    row.instances.map((v) => h('article', { key: v.id }, p('r' + v.document_revision + ' · ' + v.node.name + ' · ' + state[v.state] + (v.current ? '' : ' · 历史')),
      v.canDecide && form('提交决定', (q) => send('approvals/instances/decide', { instanceId: v.id, instanceRevision: v.revision, ...q }), h('select', { name: 'decision' }, h('option', { value: 'approve' }, '通过'), h('option', { value: 'reject' }, '退回')), field('comment', '意见')),
      owner && v.current && v.state === 'pending' && button('取消复核', () => send('approvals/instances/decide', { instanceId: v.id, instanceRevision: v.revision, decision: 'cancel' })))),
    block('流转日志', row.logs.map((l) => h('p', { key: l.id }, 'r' + l.document_revision + ' · ' + l.reviewer_principal + ' · ' + l.from_node + ' → ' + l.to_node + ' · ' + l.decision + ' · ' + l.comment + ' · ' + l.identity_basis))),
    renderMembers(row, owner, local, form, send), owner && renderPublicLinks(row, link, expose, form, send))
}

export function ApprovalReviewPage({ api, current, dirty }) {
  const [key, select] = useState(current?.id || ''), [row, set] = useState(), [notice, warn] = useState(''), [link, expose] = useState('')
  const [working, busy] = useState(false), epoch = useRef(0), id = current?.id || key
  async function refresh() {
    if (!id) return
    const stamp = ++epoch.current, get = (path) => api(path + '?documentId=' + encodeURIComponent(id))
    try {
      const members = await get('governance/members')
      const [review, events, publicState] = await Promise.all([get('approvals/instances'), get('governance/log'), members.role === 'owner' ? api('public-approvals/link', { documentId: id, action: 'list' }).catch(() => ({ items: [], available: false })) : null])
      if (stamp === epoch.current) set({ ...members, ...review, events: events.events, publicState })
    } catch (e) { if (stamp === epoch.current) { set(null); expose(''); warn(e.message) } }
  }
  useEffect(() => { set(null); warn(''); expose(''); refresh(); return () => { epoch.current++ } }, [id])
  async function send(path, q) {
    const stamp = epoch.current; busy(true); warn('')
    try {
      const result = await api(path, { documentId: id, revision: row.revision, ...q })
      if (stamp !== epoch.current) return
      if (result.url) expose(result.url)
      if (q.action === 'revoke') expose('')
      warn(result.required_roles ? '所需角色 ' + result.required_roles.join('、') + '，缺少 ' + (result.missing_roles.join('、') || '无') : '操作已记录')
      await refresh()
    } catch (e) { if (stamp === epoch.current) warn(e.message) }
    finally { busy(false) }
  }
  const form = makeForm(warn), blocked = dirty || (current && row && current.revision !== row.revision)
  return h('section', { className: 'jd-change', 'data-approval-review': '1' }, h('h2', null, '文书复核'),
    !current && form('打开复核', (q) => select(q.id), field('id', '文书 ID', id)),
    id && button('刷新复核', refresh, working), notice && h('p', { role: 'status' }, notice),
    blocked && p('请保存或重新载入当前版本后再复核。'),
    row && renderReviewBody({ row, id, current, working, blocked, link, expose, form, send }))
}

export default { ApprovalReviewPage }
