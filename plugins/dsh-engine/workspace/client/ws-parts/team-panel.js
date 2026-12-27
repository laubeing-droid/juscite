import { h, Fragment, useState, useEffect, control, homeRequest, accessApi, ACCESS_EXPIRED_EVENT } from './api.js'
import { SharingPanel } from '../SharingPanel.js'
import { PublicUploadPage } from '../public-upload.js'

const ROLES = [['member', '成员'], ['admin', '管理员'], ['owner', '所有者']]
const RIGHTS = [['viewer', '只读'], ['editor', '编辑'], ['owner', '管理授权'], ['deny', '拒绝']]
const KINDS = [
  ['case', '案件'], ['document', '文书'], ['chat', '会话'], ['skill', '技能'],
  ['tabular_review', '表格审查'], ['questionnaire', '问卷'], ['calendar', '日历'],
  ['mailbox', '邮箱'], ['invoicePool', '票据池'], ['schedule-link', '日程链接'], ['calc', '计算'],
]
const INVITE_STATUS = { pending: '待投递或待确认', accepted: '已接受', revoked: '已撤销', expired: '已过期', declined: '已拒绝' }
const DEPART_STATUS = { pending: '待跨模块回执', archived: '归档', restored: '已恢复', kept: '保留', abandoned: '已放弃', done: '已处理' }
const SSO_STATE = { configured: '已配置', needs_config: '需配置', unconfigured: '未接入' }

const teamCall = (path, body) => homeRequest('juscite-workspace/team/' + path, body)
const ssoCall = (path, body) => homeRequest('juscite-workspace/sso/' + path, body)
const otpCall = (path, body) => homeRequest('juscite-workspace/otp/' + path, body)

const mkField = (name, label, type = 'text') =>
  h('label', null, label, h('input', { name, type, required: true, style: control, autoComplete: type === 'password' ? 'new-password' : 'off' }))
const mkSelect = (name, items, initial, onChange) =>
  h('select', { name, defaultValue: initial, onChange, style: control, 'aria-label': name },
    items.map(([value, label]) => h('option', { key: value, value }, label)))
const mkForm = (busy, title, fn, ...children) =>
  h('form', {
    style: { display: 'flex', gap: 8, alignItems: 'end', flexWrap: 'wrap', marginBlock: 10 },
    onSubmit: e => { e.preventDefault(); const f = e.currentTarget; fn(Object.fromEntries(new FormData(f))); f.reset() },
  }, ...children, h('button', { type: 'submit', style: control, disabled: busy }, title))
const enrollmentFields = () => [
  mkField('displayName', '姓名'), mkField('email', '邮箱', 'email'), mkField('username', '登录名'),
  mkField('password', '口令', 'password'), mkField('confirmPassword', '确认口令', 'password'),
]

function TeamEnrollmentSection({ busy, submit, setMessage }) {
  const parseInvite = (raw, onOk) => {
    try { const { token, organizationId, inviteId } = JSON.parse(raw); onOk({ token, organizationId, inviteId }) }
    catch { setMessage('请粘贴完整的邀请材料。') }
  }
  return h('details', null, h('summary', null, '申请加入或接受邀请'),
    mkForm(busy, '申请加入团队', v => submit('sharing/requests', v), ...enrollmentFields(), mkField('message', '申请理由')),
    mkForm(busy, '核对邀请并加入', v => parseInvite(v.invite, p => submit('sharing/invites/accept', { ...v, ...p })), mkField('invite', '邀请材料'), ...enrollmentFields()),
    mkForm(busy, '拒绝邀请', v => parseInvite(v.invite, p => submit('sharing/invites/decline', { email: v.email, ...p })), mkField('invite', '邀请材料'), mkField('email', '邮箱', 'email')))
}

function TeamRosterSection({ data, owner, busy, btn, submit }) {
  const { admin, prefs, members, invites, applications, roster } = data
  return h(Fragment, null,
    h('div', { 'data-roster-members': true }, (roster?.members ?? members).map(m => {
      const id = m.principalId ?? m.id
      const label = (m.displayName && String(m.displayName).trim()) ? m.displayName.trim() : m.emailNorm
      return h('div', { key: id, 'data-roster-state': m.role === 'owner' ? 'owner' : 'member' },
        h('span', { 'data-roster-badge': true, style: { marginRight: 6, fontSize: 11, padding: '1px 6px', borderRadius: 4, border: '1px solid var(--ds-border)' } }, m.role === 'owner' ? 'owner' : '成员'),
        label + ' · ' + m.emailNorm + (m.emailVerified === false ? ' （邮箱未核实） ' : ' '),
        m.disabledAt ? '已停用' : admin ? mkSelect('role', ROLES, m.role, e => submit('members', { action: 'role', principalId: id, role: e.target.value })) : m.role,
        admin && id !== prefs.principalId && btn(m.disabledAt ? '重新启用' : '停用', () => submit('members', { action: m.disabledAt ? 'enable' : 'disable', principalId: id })))
    })),
    (roster?.pendingInvites ?? []).length > 0 && h('div', { 'data-roster-pending': true, style: { marginTop: 8, borderTop: '1px dashed var(--ds-border)', paddingTop: 6 } },
      h('strong', { style: { fontSize: 12 } }, '待接受邀请（未注册邮箱，非已登录成员）'),
      roster.pendingInvites.map(i => h('div', { key: 'pending-' + i.id, 'data-roster-state': 'pending_invite', style: { color: 'var(--ds-text-muted)', fontStyle: 'italic' } },
        h('span', { 'data-roster-badge': true, style: { marginRight: 6, fontSize: 11, padding: '1px 6px', borderRadius: 4, border: '1px dashed var(--ds-border)' } }, '待接受邀请'),
        i.emailNorm + ' · 过期 ' + new Date(i.expiresAt).toLocaleString()))),
    owner && mkForm(busy, '登记账户', v => submit('members', { ...v, action: 'register' }), ...enrollmentFields(), mkSelect('role', ROLES)),
    admin && mkForm(busy, '生成邀请', v => submit('sharing/invites', v), mkField('email', '收件邮箱', 'email'), mkSelect('role', ROLES.slice(0, owner ? 2 : 1))),
    invites.map(i => h('div', { key: i.id },
      i.emailNorm + ' · ' + (INVITE_STATUS[i.status] || i.status) + ' · 到期 ' + new Date(i.expiresAt).toLocaleString(),
      ['pending', 'expired'].includes(i.status) && btn('重发材料', () => submit('sharing/invites/resend', { inviteId: i.id })),
      i.status === 'pending' && btn('撤销', () => submit('sharing/invites/revoke', { inviteId: i.id })),
      owner && i.status === 'pending' && mkForm(busy, '发送邀请邮件（仅生成通知草稿）', v => submit('sharing/invites/draft', { inviteId: i.id, ...v }), mkField('accountId', '已配置邮箱 ID')))),
    admin && h('h4', null, '待审加入申请（批准前请先复核身份）'),
    applications.map(r => h('div', { key: r.id },
      r.displayName + ' · ' + r.emailNorm + ' （邮箱未核实） ' + [r.kind, r.resourceId, r.message].filter(Boolean).join(' · '),
      mkForm(busy, '批准', v => { if (window.confirm('邮箱权属未核实，请确认已核对申请人及申请对象。')) submit('sharing/requests/review', { id: r.id, decision: 'approve', confirmUnverified: true, ...v }) }, mkSelect('role', ROLES.slice(0, owner ? 2 : 1))),
      btn('拒绝', () => submit('sharing/requests/review', { id: r.id, decision: 'reject' })))))
}

function TeamDepartureSection({ current, plan, setPlan, history, busy, btn, depart, perform, archives }) {
  return h('div', null, h('h4', null, '离岗移交 · 请先复核身份'),
    mkForm(busy, '预览移交', v => depart('preview', v), '离岗成员', mkSelect('principalId', current), '继任成员', mkSelect('successorPrincipalId', current)),
    plan && h('div', null,
      '自有 ' + plan.counts.owned + ' · 共享 ' + plan.counts.shared + ' · 会话材料 ' + plan.counts.dependencies + ' · 参与 ' + plan.counts.participation,
      plan.items.map(i => h('div', { key: i.key }, i.key + (i.shared ? ' · 共享' : '') + (i.participation ? ' · 参与' : ''),
        i.dependencies.map(r => h('p', { key: r.resourceId }, r.kind + ' · ' + r.resourceId)),
        i.owned ? mkSelect('action', [['transfer', '移交'], ['archive', '归档'], ['keep', '原地保留']], i.action, e => setPlan({ ...plan, items: plan.items.map(r => r === i ? { ...i, action: e.target.value } : r) })) : '保留原件，移除离岗人员权限')),
      plan.cursor !== null ? btn('下一页', () => depart('preview', { planId: plan.planId, cursor: plan.cursor }))
        : btn('确认执行', () => depart('execute', { planId: plan.planId, items: plan.items.map(({ key, action }) => ({ key, action })) }))),
    btn('查看档案和待办', () => perform(archives)),
    history.map(record => h('section', { key: record.id }, new Date(record.executedAt).toLocaleString() + ' · ' + record.leavingPrincipalId,
      record.status === 'pending' && btn('重试待办', () => depart('execute', { planId: record.id })),
      record.items.map(i => h('div', { key: i.itemId },
        i.kind + ' · ' + i.resourceId + ' · ' + (DEPART_STATUS[i.status] || i.status),
        i.status === 'archived' && mkForm(busy, '恢复给继任者', v => depart('restore', { planId: record.id, itemIds: [i.itemId], ...v }), mkSelect('successorPrincipalId', current)),
        i.status === 'archived' && btn('放弃恢复', () => { if (window.confirm('确认放弃该项恢复？')) depart('restore', { planId: record.id, itemIds: [i.itemId], abandon: true }) }))))),
    btn('清扫档案', () => depart('sweep', { confirm: true })))
}

function TeamGrantsAndPolicySection({ data, owner, current, target, setTarget, acl, setAcl, models, audit, setAudit, busy, btn, submit, perform, setMessage }) {
  const { admin, prefs, members, requests, resources, groups, keys } = data
  return h(Fragment, null,
    owner && mkForm(busy, '建立组', v => submit('groups', { ...v, action: 'create' }), mkField('name', '组名')),
    owner && groups.length > 0 && mkForm(busy, '更新组员', v => submit('groups', v), mkSelect('groupId', groups.map(g => [g.id, g.name])), mkSelect('principalId', current), mkSelect('action', [['add', '加入'], ['remove', '移除']])),
    h('h4', null, '对象授权'),
    mkSelect('kind', KINDS, target.kind, e => { setTarget({ ...target, kind: e.target.value }); setAcl(null) }),
    h('input', { placeholder: '资源 ID', value: target.resourceId, style: control, onChange: e => { setTarget({ ...target, resourceId: e.target.value }); setAcl(null) } }),
    owner && btn('登记独立对象', () => submit('grants', { ...target, action: 'register' })),
    btn('申请访问', () => submit('access-requests', { ...target, action: 'request' })),
    btn('查看授权', () => perform(async () => setAcl(await teamCall('grants?' + new URLSearchParams(target))))),
    acl && h('div', null, acl.inherited && h('p', null, '权限继承自案件，请在案件上管理。'),
      acl.grants.map(g => h('p', { key: g.principalId }, (current.find(([id]) => id === g.principalId)?.[1] ?? g.principalId) + ' · ' + g.role,
        !acl.inherited && btn('撤销授权', () => submit('grants', { ...target, principalId: g.principalId, action: 'revoke' })))),
      !acl.inherited && mkForm(busy, '保存授权', v => submit('grants', { ...target, ...v, action: 'grant' }), mkSelect('principalId', [...current, ...groups.map(g => [g.id, '组 · ' + g.name])]), mkSelect('role', RIGHTS))),
    h(SharingPanel, { key: prefs.principalId, prefs, members, call: teamCall }),
    owner && h(PublicUploadPage, { key: 'links-' + prefs.principalId }),
    mkForm(busy, '按邮箱分享', v => perform(async () => {
      const r = await teamCall('sharing/shares', { ...target, ...v })
      setMessage(r.status === 'pending_invitation' ? '收件人尚未核验，请先邀请或按成员身份授权。' : '已授予对象权限')
    }), mkField('email', '邮箱', 'email'), mkSelect('role', RIGHTS.slice(0, 3))),
    h('p', null, '当前可见对象 ' + resources.length + ' 项'),
    requests.filter(r => r.status === 'pending').map(r => h('div', { key: r.id }, r.kind + ' · ' + r.resourceId + ' · ' + r.principalId,
      mkForm(busy, '批准', v => submit('access-requests', { ...v, id: r.id, action: 'approve' }), mkSelect('role', RIGHTS.slice(0, 2))),
      btn('拒绝', () => submit('access-requests', { id: r.id, action: 'reject' })))),
    h('h4', null, 'API 密钥'),
    mkForm(busy, '为当前对象创建密钥', v => submit('api-keys', { ...target, action: 'create', actions: [v.action], expiresAt: Date.parse(v.expiry) }),
      mkSelect('action', [['read', '读取'], ['write', '写入'], ['export', '导出']]), mkField('expiry', '有效期至', 'datetime-local')),
    keys.map(k => h('p', { key: k.id }, '••••' + k.last4 + ' · ' + k.scope.kind + ' ' + k.scope.resourceId + ' · ' + k.scope.actions.join('/') + ' · ' + new Date(k.expiresAt).toLocaleString(),
      k.revokedAt ? ' 已撤销' : btn('撤销密钥', () => submit('api-keys', { id: k.id, action: 'revoke' })),
      btn('删除记录', () => submit('api-keys', { id: k.id, action: 'delete' })))),
    h('h4', null, '模型与数据政策'),
    h('p', null, '团队默认模型 ' + (prefs.model || '未设置')),
    admin && mkForm(busy, '更新偏好', v => submit('prefs', { model: v.model || null }), mkSelect('model', [['', '不设置'], ...models.map(m => [m, m])], prefs.model)),
    owner && mkForm(busy, '更新政策（须复核身份）', v => submit('policy', { allowMemberExports: !!v.exports, allowMemberDeletes: !!v.deletes }),
      h('label', null, h('input', { type: 'checkbox', name: 'exports', defaultChecked: prefs.allowMemberExports }), '允许成员导出'),
      h('label', null, h('input', { type: 'checkbox', name: 'deletes', defaultChecked: prefs.allowMemberDeletes }), '允许成员删除')),
    admin && h('details', null, h('summary', null, '授权审计'),
      audit.map(e => h('p', { key: e.id }, new Date(e.createdAt).toLocaleString() + ' · ' + e.actor + ' · ' + e.action + ' · ' + e.result)),
      audit.length > 0 && btn('更早记录', () => perform(async () => setAudit((await teamCall('audit?before=' + audit.at(-1).id)).events)))))
}

async function fetchTeamSnapshot(prevPrincipalId, resetPlanHistory) {
  const status = await accessApi('status')
  if (!status.authenticated) return null
  const prefs = await teamCall('prefs').catch(e => (e.code === 'team_not_configured' || e.payload?.error?.code === 'team_not_configured') ? null : Promise.reject(e))
  if (!prefs) return { disabled: true }
  if (prevPrincipalId !== prefs.principalId) resetPlanHistory()
  const admin = ['owner', 'admin'].includes(prefs.role)
  const [{ members }, { requests }, { keys }, { invites }, { events }, { resources }, { groups }, roster] = await Promise.all([
    teamCall('members'), teamCall('access-requests'), teamCall('api-keys'), admin ? teamCall('sharing/invites') : { invites: [] },
    admin ? teamCall('audit') : { events: [] }, teamCall('grants'), admin ? teamCall('groups') : { groups: [] }, teamCall('roster').catch(() => null),
  ])
  const applications = admin ? (await teamCall('sharing/requests')).requests : []
  let models = []
  if (admin) {
    const res = await window.dsGui.runtimeRequest('/v1/runtime/models', 'GET')
    models = ((res.ok ? JSON.parse(res.body) : {}).providers ?? []).flatMap(p => p.models.map(id => p.id + '/' + id))
  }
  return { data: { prefs, admin, members, requests, keys, invites, resources, groups, applications, roster }, events, models }
}

export function TeamPanel() {
  const [data, setData] = useState(null), [message, setMessage] = useState(''), [busy, setBusy] = useState(false)
  const [plan, setPlan] = useState(null), [history, setHistory] = useState([]), [once, setOnce] = useState('')
  const [audit, setAudit] = useState([]), [models, setModels] = useState([])
  const [target, setTarget] = useState({ kind: 'case', resourceId: '' }), [acl, setAcl] = useState(null)
  const clearAll = () => { setPlan(null); setHistory([]); setData(null); setOnce(''); setAudit([]); setAcl(null) }
  useEffect(() => { window.addEventListener(ACCESS_EXPIRED_EVENT, clearAll); return () => window.removeEventListener(ACCESS_EXPIRED_EVENT, clearAll) }, [])
  const perform = async fn => { setBusy(true); setMessage(''); setOnce(''); setAcl(null); try { await fn() } catch (e) { setMessage(e.message) } finally { setBusy(false) } }
  const reload = async () => {
    const snap = await fetchTeamSnapshot(data?.prefs?.principalId, () => { setPlan(null); setHistory([]) })
    if (!snap) { clearAll(); return }
    if (snap.disabled) { setData({ disabled: true }); return }
    setData(snap.data); setAudit(snap.events); setModels(snap.models)
  }
  const submit = (path, body) => perform(async () => {
    const value = await teamCall(path, body)
    if (value.secret) setOnce(value.secret)
    if (value.token) setOnce(JSON.stringify({ organizationId: value.organizationId, inviteId: value.inviteId, token: value.token, expiresAt: value.expiresAt }))
    await reload()
    if (value.delivery === 'queued' || value.delivery === 'failed') { setMessage(value.delivery === 'queued' ? 'queued · 邀请通知已存为草稿，未发送，请另行安全交付令牌。' : 'failed · 草稿未保存，邀请材料仍待投递。'); return }
    setMessage(path === 'sharing/requests' ? '申请已提交，邮箱未核验，等待管理员审核。' : value.token ? '邀请待手动投递，请通过安全渠道交给指定收件人。' : '已保存')
  })
  const archives = async () => setHistory((await teamCall('departures/preview', { history: true })).plans)
  const depart = (action, input) => perform(async () => {
    if (action === 'execute' && !window.confirm('确认停用离岗账户并按清单移交？跨模块项目需单独确认。')) return
    if (action === 'sweep' && !window.confirm('只清除已恢复或已放弃且无引用的档案记录。确认继续？')) return
    const result = await teamCall('departures/' + action, input)
    if (action === 'preview') { setPlan(input.planId ? { ...result, items: [...plan.items, ...result.items] } : result); return }
    setPlan(null); await archives(); await reload()
    setMessage(action === 'sweep' ? '已清理 ' + result.removed + ' 条档案记录' : result.status === 'pending' ? '团队权限已处理，跨模块移交待回执。' : '已处理')
  })
  const btn = (text, fn) => h('button', { type: 'button', style: control, onClick: fn, disabled: busy }, text)
  const prefs = data?.prefs, owner = prefs?.role === 'owner'
  const current = data?.members?.filter(m => !m.disabledAt).map(m => [m.id, m.displayName]) ?? []
  return h('section', { 'aria-label': '团队协作', style: { marginTop: 24 } },
    h('h3', null, '团队协作'), btn('查看或刷新团队', () => perform(reload)),
    message && h('p', { role: 'status' }, message),
    once && h('div', null, h('strong', null, '仅本次显示，请立即妥善保存'), h('textarea', { value: once, readOnly: true, onFocus: e => e.target.select() }), btn('隐藏', () => setOnce(''))),
    !data && h(TeamEnrollmentSection, { busy, submit, setMessage }),
    !data && h('p', null, '请先登录访问保护账户，再查看团队。'),
    data?.disabled && h('div', null, h('p', null, '未启用团队协作。请先在访问保护中完成身份复核。'),
      mkForm(busy, '启用本机团队', values => submit('enable', values), mkField('email', '所有者邮箱', 'email'))),
    prefs && h('fieldset', { disabled: busy },
      h('legend', null, ROLES.find(([id]) => id === prefs.role)?.[1] + ' · 团队成员'),
      h(TeamRosterSection, { data, owner, busy, btn, submit }),
      owner && h(TeamDepartureSection, { current, plan, setPlan, history, busy, btn, depart, perform, archives }),
      h(TeamGrantsAndPolicySection, { data, owner, current, target, setTarget, acl, setAcl, models, audit, setAudit, busy, btn, submit, perform, setMessage })))
}

const emptySsoForm = p => ({
  enabled: !!p?.enabled, clientId: p?.clientId || '', issuer: p?.issuer || '', domain: p?.domain || '',
  realm: p?.realm || '', authorizeUrl: p?.authorizeUrl || '', tokenUrl: p?.tokenUrl || '', userinfoUrl: p?.userinfoUrl || '', secret: '',
})

function ExternalIdentityMembers({ members, identities, bindForm, setBindForm, busy, linkMember, unlinkIdentity, startLogin }) {
  return h('div', { style: { marginTop: 14 } },
    h('h4', null, '成员外部身份绑定'),
    h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
      h('input', { style: control, placeholder: '外部 Subject（如 sub / unionid）', value: bindForm.subject, onChange: e => setBindForm({ ...bindForm, subject: e.target.value }) }),
      h('input', { style: control, placeholder: 'Issuer（可留空取当前提供方）', value: bindForm.issuer, onChange: e => setBindForm({ ...bindForm, issuer: e.target.value }) })),
    members.map(m => {
      const linked = identities.filter(i => i.principalId === m.id)
      return h('div', { key: m.id, style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBlock: 4 } },
        h('span', null, m.displayName + ' · ' + m.emailNorm),
        h('button', { type: 'button', style: control, disabled: busy || !bindForm.subject, onClick: () => linkMember(m.id) }, '绑定'),
        linked.map(row => h(Fragment, { key: row.provider + ':' + row.issuer + ':' + row.subject },
          h('span', null, '[' + row.provider + ':' + row.subject + ']'),
          h('button', { type: 'button', style: control, disabled: busy, onClick: () => unlinkIdentity(row) }, '解除'),
          h('button', { type: 'button', style: control, disabled: busy, onClick: () => startLogin(row.provider) }, '用此外部身份登录'))))
    }))
}

export function ExternalIdentityPanel() {
  const [providers, setProviders] = useState([]), [identities, setIdentities] = useState([]), [members, setMembers] = useState([])
  const [selected, setSelected] = useState('google'), [form, setForm] = useState(() => emptySsoForm())
  const [bindForm, setBindForm] = useState({ principalId: '', subject: '', issuer: '' }), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const active = providers.find(p => p.provider === selected)
  const runBusy = async (fn, fallback) => { setBusy(true); setNotice(''); try { await fn() } catch (e) { setNotice(e.message || fallback) } finally { setBusy(false) } }
  const load = () => runBusy(async () => {
    const [cfg, idRes, memRes] = await Promise.all([ssoCall('config'), ssoCall('identities').catch(() => ({ identities: [] })), teamCall('members').catch(() => ({ members: [] }))])
    const list = cfg.providers || []
    setProviders(list); setIdentities(idRes.identities || []); setMembers((memRes.members || []).filter(m => !m.disabledAt))
    const cur = list.find(p => p.provider === selected); if (cur) setForm(emptySsoForm(cur))
  }, '读取外部身份配置失败')
  const saveProvider = e => {
    e.preventDefault()
    runBusy(async () => {
      const { secret, ...rest } = form
      await ssoCall('config', { provider: selected, ...rest, ...(secret ? { clientSecret: secret } : {}) })
      setForm(prev => ({ ...prev, secret: '' })); setNotice('已保存提供方配置（密钥已写入系统凭据库，不再回显）'); await load()
    }, '保存失败')
  }
  const linkMember = principalId => runBusy(async () => {
    await ssoCall('link', { principalId, identity: { provider: selected, issuer: bindForm.issuer || active?.issuer || '', subject: bindForm.subject } })
    setBindForm(prev => ({ ...prev, subject: '' })); setNotice('已绑定外部身份'); await load()
  }, '绑定失败')
  const unlinkIdentity = row => runBusy(async () => {
    await ssoCall('unlink', { principalId: row.principalId, identity: { provider: row.provider, issuer: row.issuer, subject: row.subject } })
    setNotice('已解除外部身份绑定'); await load()
  }, '解除失败')
  const startLogin = provider => runBusy(async () => {
    const r = await ssoCall('authorize?provider=' + encodeURIComponent(provider))
    setNotice('已生成授权请求（含 state 与 PKCE）：' + (r.authorizeUrl || ''))
  }, '发起外部登录失败')
  return h('section', { 'aria-label': '外部身份', style: { marginTop: 24 } },
    h('h3', null, '外部身份（SSO / 社交登录）'),
    h('p', { style: { color: 'var(--ds-text-muted)' } }, '仅允许已绑定的外部身份换取窄资源会话，不会替代本机口令/TOTP 或授予全局权限。'),
    h('button', { type: 'button', style: control, disabled: busy, onClick: load }, '加载提供方状态'),
    notice && h('p', { role: 'status' }, notice),
    providers.length > 0 && h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 } },
      providers.map(p => h('button', { key: p.provider, type: 'button', style: { ...control, fontWeight: p.provider === selected ? 700 : 400 }, onClick: () => { setSelected(p.provider); setForm(emptySsoForm(p)) } }, p.label + ' · ' + (SSO_STATE[p.status] || p.status)))),
    active && h('form', { onSubmit: saveProvider, style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 10, marginTop: 12 } },
      active.note && h('p', { style: { gridColumn: '1 / -1', color: 'var(--ds-text-muted)' } }, active.note),
      h('label', null, h('input', { type: 'checkbox', checked: form.enabled, onChange: e => setForm({ ...form, enabled: e.target.checked }) }), ' 启用此提供方'),
      h('label', null, 'Client ID', h('input', { style: control, value: form.clientId, onChange: e => setForm({ ...form, clientId: e.target.value }) })),
      h('label', null, 'Issuer URL', h('input', { style: control, value: form.issuer, onChange: e => setForm({ ...form, issuer: e.target.value }) })),
      h('label', null, '回调地址（本机自动生成）', h('input', { style: control, readOnly: true, value: active.callbackUrl || '' })),
      h('label', null, 'Client Secret（提交后不回显）', h('input', { type: 'password', autoComplete: 'new-password', style: control, value: form.secret, placeholder: active.hasSecret ? '已保存于系统凭据库' : '未保存', onChange: e => setForm({ ...form, secret: e.target.value }) })),
      h('button', { type: 'submit', style: control, disabled: busy }, '保存配置')),
    members.length > 0 && h(ExternalIdentityMembers, { members, identities, bindForm, setBindForm, busy, linkMember, unlinkIdentity, startLogin }))
}

export function ResourceOtpPanel() {
  const [channels, setChannels] = useState(null), [purpose, setPurpose] = useState('signing'), [resourceId, setResourceId] = useState('')
  const [channel, setChannel] = useState('email'), [contact, setContact] = useState(''), [code, setCode] = useState('')
  const [linkInfo, setLinkInfo] = useState(null), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const loadChannels = async () => { try { setChannels((await otpCall('channels')).channels) } catch (e) { setNotice(e.message || '读取通道状态失败') } }
  const requestCode = async () => {
    setBusy(true); setNotice('')
    try {
      const res = await otpCall('request', { purpose, resourceId, channel, contact })
      setLinkInfo({ url: res.returnTarget, expiresAt: res.expiresAt })
      setNotice('验证码已发送，有效期至 ' + new Date(res.expiresAt).toLocaleString())
    } catch (e) { const c = e.code || e.message; setNotice(c === 'otp_channel_unavailable' ? '该通道未配置，不可发码' : c === 'otp_rate_limited' ? '发送过于频繁，请 60 秒后重试' : (e.message || '发送失败')) }
    finally { setBusy(false) }
  }
  const verifyCode = async () => {
    setBusy(true); setNotice('')
    try { const res = await otpCall('verify', { purpose, resourceId, channel, contact, code }); setCode(''); setNotice('验证通过，已签发窄资源会话（跳转目标：' + res.returnTarget + '）') }
    catch (e) { setNotice(e.message || '验证码无效或已过期') } finally { setBusy(false) }
  }
  const unavailable = channels && !channels[channel]
  return h('section', { 'aria-label': '资源 OTP', style: { marginTop: 24 } },
    h('h3', null, '资源 OTP 免密（问卷 / 签署）'),
    h('p', { style: { color: 'var(--ds-text-muted)' } }, '外部客户经六位一次性验证码进入指定问卷或签署资源（60 秒重发限制、错误 5 次作废、仅限该资源窄会话）。'),
    h('button', { type: 'button', style: control, onClick: loadChannels }, '检查发送通道'),
    channels && h('p', null, '邮件通道：' + (channels.email ? '已配置' : '未配置（不可发码）') + ' · 短信通道：' + (channels.sms ? '已配置' : '未配置（不可发码）')),
    notice && h('p', { role: 'status' }, notice),
    linkInfo && h('p', null, '免密入口：' + linkInfo.url + '（有效期至 ' + new Date(linkInfo.expiresAt).toLocaleString() + '）'),
    h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 } },
      h('select', { style: control, value: purpose, onChange: e => setPurpose(e.target.value), 'aria-label': '资源类型' }, h('option', { value: 'signing' }, '签署资源'), h('option', { value: 'questionnaire' }, '问卷资源')),
      h('input', { style: control, placeholder: '资源 ID', value: resourceId, onChange: e => setResourceId(e.target.value) }),
      h('select', { style: control, value: channel, onChange: e => setChannel(e.target.value), 'aria-label': '发送通道' }, h('option', { value: 'email' }, '邮件'), h('option', { value: 'sms' }, '短信')),
      h('input', { style: control, placeholder: channel === 'email' ? '客户邮箱' : '客户手机号', value: contact, onChange: e => setContact(e.target.value) }),
      h('button', { type: 'button', style: control, disabled: busy || unavailable || !resourceId || !contact, onClick: requestCode }, unavailable ? '通道未配置不可发码' : '生成免密链接并发送')),
    h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 } },
      h('input', { style: control, placeholder: '6 位验证码', value: code, maxLength: 6, onChange: e => setCode(e.target.value) }),
      h('button', { type: 'button', style: control, disabled: busy || code.length !== 6, onClick: verifyCode }, '验证并进入资源')))
}
