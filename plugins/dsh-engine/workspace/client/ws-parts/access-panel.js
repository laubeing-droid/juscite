import { QRCodeSVG } from 'qrcode.react'
import { h, Fragment, useState, useEffect, useRef, control, cardBox, accessApi, accessErrors, homeRequest, apiRequest, WS_ROOT } from './api.js'
import { SecurityEvents } from '../security-forensics.js'

const ACCESS_POLICIES = {
  offline: '仅离线维护', questions: '三组密保问题',
  'questions-recovery-code': '密保问题和一次性恢复码',
  'questions-totp': '密保问题和动态验证码',
  'questions-totp-recovery-code': '密保问题、动态验证码及恢复码',
}
const ACCOUNT_TABS = [
  ['password', '登录口令'], ['username', '用户名'], ['questions', '密保找回'],
  ['totp', '二次验证'], ['sms', '短信验证'], ['policy', '找回策略'],
]

function AccessAccountTabBody({ tab, state, form, binding, change, field, button, submit, credentials, run }) {
  if (tab === 'password') return submit(() => run('password', form), h(Fragment, null,
    h('p', { style: { marginTop: 12 } }, '口令以随机盐和60万次PBKDF2-SHA256保存。修改后其他会话失效。'),
    credentials(true), field('password', '新密码（至少8位）', 'password', true), field('confirmPassword', '确认新密码', 'password', true)))
  if (tab === 'username') return submit(() => run('username', form), h(Fragment, null,
    field('username', '新用户名', 'text', true), field('currentPassword', '当前密码（重新验证）', 'password', true)))
  if (tab === 'questions') return submit(() => run('questions', { ...form, questions: [0, 1, 2].map(i => ({ question: form['question' + i] || '', answer: form['answer' + i] || '' })) }), h(Fragment, null,
    h('p', { style: { marginTop: 12 } }, '三组答案只存哈希，不回显；忽略答案首尾空格与大小写。问题须不同。'),
    [0, 1, 2].map(i => h(Fragment, { key: i }, field('question' + i, '密保问题' + (i + 1), 'text', true), field('answer' + i, '密保答案' + (i + 1), 'password', true))), credentials(true)))
  if (tab === 'policy') return h('div', null, submit(() => run('recovery-policy', { policy: form.policy || state.recoveryPolicy }, { elevate: true }), h(Fragment, null,
    h('p', { style: { marginTop: 12 } }, '策略变更需要重新验证，并使其他会话失效；在线找回严格要求所选的全部因子。'),
    h('label', null, '找回要求', h('select', { 'aria-label': '找回要求', style: { ...control, display: 'block', marginTop: 12 }, value: form.policy || state.recoveryPolicy, onChange: e => change('policy', e.target.value) }, Object.entries(ACCESS_POLICIES).map(([k, l]) => h('option', { value: k, key: k }, l)))), credentials())),
    button('关闭访问保护', () => { if (window.confirm('关闭后本机业务接口将不再要求登录。此操作只取消访问保护，不删除业务资料。')) void run('disable', {}, { elevate: true }) }))
  if (tab === 'totp') return h('div', null,
    h('p', { style: { marginTop: 12 } }, state.totpEnabled ? '已开启动态验证码。关闭后登录只验证口令，敏感操作仍须提权。' : '尚未开启。支持Google Authenticator、Bitwarden及1Password等标准验证器；增加保护也会增加登录步骤。'),
    credentials(),
    state.totpEnabled ? button('关闭二次验证', () => run('totp-disable', {}, { elevate: true }))
      : binding ? h(Fragment, null, h('div', { style: { background: '#fff', color: '#000', width: 216, padding: 12, marginTop: 16 } }, h(QRCodeSVG, { value: binding.otpauthUrl, size: 192, marginSize: 1 })),
        h('p', { style: { overflowWrap: 'anywhere', marginTop: 12 } }, '手工绑定密钥：' + binding.secret), h('p', null, '请勿将此密钥或二维码发给他人；过期后须重新绑定。'),
        field('totpCode', '绑定验证码', 'text', true), button('确认绑定', () => run('totp-confirm', { totpCode: form.totpCode || '' }, { elevate: true })))
        : button('开启二次验证', () => run('totp-start', {}, { elevate: true, done: false })))
  if (tab === 'sms') return h('div', null,
    h('p', { style: { marginTop: 12 } }, state.smsMfaEnabled ? '已绑定短信验证（尾号 ' + state.smsPhone + '）。登录需在口令之外输入短信验证码。' : '尚未绑定。绑定后登录需输入短信验证码作为第二步；须已配置本机短信通道。'),
    credentials(),
    state.smsMfaEnabled ? button('停用短信验证', () => run('sms-disable', {}, { elevate: true }))
      : h(Fragment, null, field('phone', '手机号码', 'text', true),
        button('发送挑战', () => run('sms-setup', { phone: (form.phone || '').trim() }, { elevate: true, done: false })),
        field('smsCode', '短信验证码', 'text', true),
        button('确认绑定', () => run('sms-setup-confirm', { phone: (form.phone || '').trim(), smsCode: form.smsCode || '' }, { elevate: true }))))
  return null
}

function AccessAccountDialog({ dialogRef, notice, failed, showPassword, setShowPassword, tab, setTab, setForm, setNotice, close, button, tabProps }) {
  const onKeyDown = event => {
    if (event.key === 'Escape') close()
    if (event.key === 'Tab') {
      const items = [...event.currentTarget.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled])')]
      const target = event.shiftKey && document.activeElement === items[0] ? items.at(-1) : !event.shiftKey && document.activeElement === items.at(-1) ? items[0] : null
      if (target) { event.preventDefault(); target.focus() }
    }
  }
  return h('div', { style: { position: 'fixed', inset: 0, zIndex: 80, padding: 24, display: 'grid', placeItems: 'center', background: 'rgba(0,0,0,.28)' }, onClick: e => { if (e.target === e.currentTarget) close() } },
    h('div', { ref: dialogRef, role: 'dialog', 'aria-modal': true, 'aria-label': '账户与安全', onKeyDown, style: { width: 'min(760px,100%)', maxHeight: '100%', overflowY: 'auto', padding: 24, background: 'var(--ds-surface-card)', boxShadow: 'var(--ds-shadow-panel)', border: '1px solid var(--ds-border)', borderRadius: 8 } },
      h('h3', { style: { fontSize: 18, fontWeight: 600 } }, '账户与安全'),
      notice && h('p', { role: failed ? 'alert' : 'status', style: { marginTop: 12, color: failed ? 'var(--ds-danger)' : 'var(--ds-text)' } }, notice),
      h('label', { style: { display: 'block', marginTop: 12 } }, h('input', { type: 'checkbox', checked: showPassword, onChange: e => setShowPassword(e.target.checked) }), ' 显示本次输入的口令'),
      h('div', { role: 'tablist', 'aria-label': '账户安全分类', style: { display: 'flex', flexWrap: 'wrap' } },
        ACCOUNT_TABS.map(([k, label]) => button(label, () => { setTab(k); setForm({}); setNotice('') }, { key: k, role: 'tab', 'aria-selected': k === tab }))),
      h(AccessAccountTabBody, { tab, ...tabProps }),
      button('关闭弹窗', close)))
}

function AccessActionBody({ view, state, form, challenge, smsLogin, setSmsLogin, setNotice, setForm, setView, submit, field, button, credentials, run, dialogProps }) {
  if (view === 'stepup' && state?.authenticated) return submit(() => run('step-up', { currentPassword: form.currentPassword || '', totpCode: form.totpCode || '' }), credentials(true))
  if (view === 'setup') return submit(() => run('setup', form), h(Fragment, null, field('username', '用户名（3–32位字母、数字或 . _ -）', 'text', true), field('password', '密码（至少8位）', 'password', true), field('confirmPassword', '再次输入密码', 'password', true)))
  if (view === 'recover') return challenge
    ? submit(() => run('recover', { ...form, challengeId: challenge.challengeId, answers: challenge.questions.map((_, i) => form['answer' + i] || '') }), h(Fragment, null,
      h('p', null, '找回要求：' + ACCESS_POLICIES[challenge.policy]),
      challenge.questions.map((q, i) => field('answer' + i, q, 'password', true)),
      challenge.requiresRecoveryCode && field('recoveryCode', '一次性恢复码', 'password', true),
      challenge.requiresTotp && field('totpCode', '动态验证码', 'text', true),
      field('password', '新密码（至少8位）', 'password', true), field('confirmPassword', '确认新密码', 'password', true)))
    : submit(() => run('recovery-challenge', { username: form.username || '' }, { done: false }), field('username', '找回账户的用户名', 'text', true))
  if (state?.enabled && !state.authenticated) return smsLogin
    ? h(Fragment, null, submit(() => run('sms-verify', { challengeId: smsLogin.challengeId, smsCode: form.smsCode || '' }, { done: false }), h(Fragment, null,
      h('p', { style: { marginTop: 12 } }, '验证码已发送到绑定手机，10 分钟内有效。'), field('smsCode', '短信验证码', 'text', true))),
      button('返回口令登录', () => { setSmsLogin(null); setNotice(''); setForm({}) }))
    : h(Fragment, null, submit(() => run('login', form), h(Fragment, null, field('username', '登录用户名', 'text', true), field('password', '登录密码', 'password', true), field('totpCode', '动态验证码（未开启可留空）'))),
      button('忘记口令', () => { setForm({}); setView('recover') }))
  if (view === 'account' && state?.authenticated) return h(AccessAccountDialog, dialogProps)
  return null
}

export function AccessPanel({ initialStepUp = false, onVerified } = {}) {
  const [state, setState] = useState(null), [view, setView] = useState(initialStepUp ? 'stepup' : 'summary'), [tab, setTab] = useState('password')
  const [form, setForm] = useState({}), [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [codes, setCodes] = useState(null)
  const [binding, setBinding] = useState(null), [challenge, setChallenge] = useState(null), [showPassword, setShowPassword] = useState(false)
  const [smsLogin, setSmsLogin] = useState(null), [failed, setFailed] = useState(false), dialogRef = useRef(null)
  const reload = async () => { const value = await accessApi('status'); setState(value); return value }
  useEffect(() => { let live = true; accessApi('status').then(v => { if (live) setState(v) }).catch(e => { if (live) setNotice(e.message) }); return () => { live = false } }, [])
  useEffect(() => {
    if (view !== 'account') return
    const previous = document.activeElement
    dialogRef.current?.querySelector('button')?.focus()
    return () => { if (previous?.isConnected) previous.focus(); else document.querySelector('[data-access-panel] button')?.focus() }
  }, [view])
  const change = (key, value) => setForm(prev => ({ ...prev, [key]: value }))
  const field = (key, label, type = 'text', required = false) => h('label', { key, style: { display: 'flex', flexDirection: 'column', gap: 5, marginTop: 12 } }, label,
    h('input', { 'aria-label': label, type: type === 'password' && showPassword ? 'text' : type, value: form[key] || '', required, autoFocus: view === 'stepup' && key === 'currentPassword', autoComplete: type === 'password' ? 'off' : undefined, style: control, onChange: e => change(key, e.target.value) }))
  const button = (label, onClick, more = {}) => h('button', { type: 'button', style: { ...control, marginRight: 8, marginTop: 14 }, disabled: busy, onClick, ...more }, label)
  async function run(action, body, { elevate = false, done = true } = {}) {
    setBusy(true); setNotice(''); setFailed(false)
    try {
      if (elevate && !state?.stepUp) await accessApi('step-up', { currentPassword: form.currentPassword || '', totpCode: form.totpCode || '' })
      const value = await accessApi(action, body)
      if (action === 'setup') setCodes(value.recoveryCodes)
      if (action === 'totp-start') setBinding(value)
      if (action === 'recovery-challenge') setChallenge(value)
      if (['totp-confirm', 'totp-disable'].includes(action)) setBinding(null)
      if (action === 'login' && value.smsRequired) { setSmsLogin({ challengeId: value.challengeId }); setNotice(accessErrors.access_sms_required); setForm({}); return value }
      if (action === 'sms-verify') setSmsLogin(null)
      await reload(); window.dispatchEvent(new Event('juscite:access-changed'))
      if (done) { setForm({}); setView('summary'); setChallenge(null); setNotice('操作已完成') }
      if (action === 'step-up') onVerified?.(true)
      return value
    } catch (error) {
      setNotice(error.message); setFailed(true)
      if (error.code === 'access_login_required') { setState(prev => ({ ...prev, authenticated: false, stepUp: false })); setView('summary'); setForm({}) }
    } finally { setBusy(false) }
  }
  const submit = (handler, contents) => h('form', { onSubmit: e => { e.preventDefault(); handler() }, style: { maxWidth: 540 } }, contents,
    h('button', { type: 'submit', style: { ...control, marginTop: 16 }, disabled: busy }, busy ? '正在处理…' : '提交'))
  const credentials = (always = false) => h(Fragment, null, field('currentPassword', '当前密码（重新验证）', 'password', always || !state?.stepUp), state?.totpEnabled && field('totpCode', '动态验证码', 'text', !state?.stepUp))
  const closeDialog = () => { setView('summary'); setForm({}); setBinding(null) }
  return h('section', { 'data-access-panel': '', style: cardBox },
    h('h2', { style: { fontSize: 20, fontWeight: 600 } }, '安全与访问'),
    h('p', { style: { marginTop: 8, color: 'var(--ds-text-muted)' } }, state ? (state.enabled ? '已开启' : '未开启') : '正在读取访问保护状态…'),
    h('p', { style: { marginTop: 8 } }, '统一管理本机口令、动态验证码、一次性恢复码和三组密保问题。开启后未登录无法访问案件接口；敏感操作需要重新验证。请妥善保管恢复资料并定期备份。'),
    notice && view !== 'account' && h('p', { role: failed ? 'alert' : 'status', style: { marginTop: 12, color: failed ? 'var(--ds-danger)' : 'var(--ds-text)' } }, notice),
    codes && h('div', { role: 'alert', style: { marginTop: 16 } }, h('strong', null, '恢复码仅本次显示，请立即另行妥善保存。每个只能用一次。'), h('textarea', { readOnly: true, 'aria-label': '一次性恢复码', value: codes.join('\n'), rows: 8, style: { ...control, display: 'block', marginTop: 10, width: '100%' } }), button('已保存恢复码', () => setCodes(null))),
    h(AccessActionBody, { view, state, form, challenge, smsLogin, setSmsLogin, setNotice, setForm, setView, submit, field, button, credentials, run, dialogProps: { dialogRef, notice, failed, showPassword, setShowPassword, tab, setTab, setForm, setNotice, close: closeDialog, button, tabProps: { state, form, binding, change, field, button, submit, credentials, run } } }),
    !state?.enabled && state && view === 'summary' && button('设置访问保护', () => { setForm({}); setView('setup') }),
    state?.authenticated && view === 'summary' && h(Fragment, null,
      h('p', { style: { marginTop: 12 } }, '当前账户：' + state.username + ' · ' + (state.stepUp ? '提权有效' : '敏感操作须重新验证')),
      state.stepUp && (state.teamRole ? ['admin', 'owner'].includes(state.teamRole) : state.localOwner) && h(SecurityEvents, { request: homeRequest, expiresAt: state.stepUpExpiresAt, key: state.stepUpExpiresAt }),
      button('账户与安全', () => { setView('account'); setForm({}) }), button('重新验证敏感操作', () => { setView('stepup'); setForm({}) }), button('退出登录', () => run('logout', {}))),
    (view === 'setup' || view === 'recover') && button('返回', () => { setView('summary'); setForm({}); setChallenge(null) }),
    view !== 'summary' && view !== 'account' && h('label', { style: { display: 'block', marginTop: 12 } }, h('input', { type: 'checkbox', checked: showPassword, onChange: e => setShowPassword(e.target.checked) }), ' 显示本次输入的口令'))
}

export function CommandPermissions() {
  const [state, setState] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [wsl, setWsl] = useState(null)
  const refresh = async (id, action, body) => {
    setBusy(true); setError('')
    try {
      if (id) await homeRequest('juscite-workspace/commands/revoke', { id })
      if (action === 'distributions') setWsl(await homeRequest('juscite-workspace/commands/distributions'))
      else if (action) await homeRequest('juscite-workspace/commands/' + action, body)
      setState(await homeRequest('juscite-workspace/commands/status'))
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  useEffect(() => { void refresh() }, [])
  const button = (label, id, action, body) => h('button', { type: 'button', disabled: busy, onClick: () => refresh(id, action, body) }, label)
  return h('section', { 'aria-label': '命令与目录授权', style: { marginTop: 24 } },
    h('h2', null, '命令与代码执行'),
    h('p', null, '命令或代码等待确认时，点击刷新授权记录并核对完整参数，90 秒内未确认将拒绝。'),
    state && h('p', null, state.sandbox === 'ready' ? '沙箱服务已就绪，按授权目录执行。' : '沙箱未就绪，请检查受信安装目录和服务后刷新。文书功能仍可使用。'),
    state && h('div', null,
      h('label', null, '本次运行权限 ', h('select', { disabled: busy || state.strictSelection, value: state.permissionMode, onChange: e => refresh(null, 'settings', { permissionMode: e.target.value, codeEnabled: false }) },
        [['read_only', '只读'], ['manual_approval', '逐项审批'], ['policy_approval', '策略审批'], ['full_access', '完整权限']].map(([value, title]) => h('option', { key: value, value }, title)))),
      h('p', null, '审批方式 ' + state.approval + ' · 请求范围 ' + state.execution + '。目录写权仅当前回合有效。宿主维护仅限逐次批准的白名单查询。'),
      h('label', null, h('input', { type: 'checkbox', checked: state.codeEnabled, disabled: busy || state.strictSelection || state.permissionMode === 'read_only', onChange: e => refresh(null, 'settings', { permissionMode: state.permissionMode, codeEnabled: e.target.checked }) }), '允许本机 Python 计算（用户权限，可访问本机文件，逐次确认）'),
      h('p', null, '最近计算 ' + state.latest + ' · 远程内核未配置。切换权限或重启后请重新确认。'),
      state.pending.map(item => h('article', { key: item.id }, h('strong', null, item.tool + ' · ' + (item.threadId || '单次计算')),
        h('pre', { style: { whiteSpace: 'pre-wrap' } }, JSON.stringify(item.args, null, 2)),
        button('仅批准本次', null, 'decision', { id: item.id, allow: true }), button('拒绝', null, 'decision', { id: item.id, allow: false }))),
      button('读取 WSL 发行版', null, 'distributions'),
      wsl && h('p', null, wsl.names.length ? wsl.names.join('、') + ' · 仅 WSL 案卷可用，属于宿主执行。' : wsl.state)),
    error && h('p', { role: 'alert' }, error),
    state && (state.grants.length ? h('ul', null, state.grants.map(g => h('li', { key: g.id },
      h('span', { style: { overflowWrap: 'anywhere' } }, g.caseId + ' · ' + g.access + ' · ' + g.path + ' · ' + new Date(g.authorizedAt).toLocaleString() + ' '),
      button('撤销', g.id)))) : h('p', null, '暂无目录授权记录。')),
    button('刷新授权记录'))
}

export function ImageSettings() {
  const [endpoint, setEndpoint] = useState(''), [model, setModel] = useState(''), [message, warn] = useState(''), [busy, lock] = useState(false)
  const key = useRef(null)
  async function update(action) {
    lock(true); warn('')
    try {
      const payload = { action, endpoint, model }
      if (action === 'save') payload.token = key.current.value
      key.current.value = ''
      const result = await apiRequest(WS_ROOT + '/images/settings', action ? payload : undefined, '图像服务配置不可用，请核对权限、HTTPS 地址和凭据。')
      setEndpoint(result.endpoint || ''); setModel(result.model || '')
      warn(result.configured ? '已配置。请到会话详情核准本次提示词。' : '未配置')
    } catch { warn('图像服务配置不可用，请核对权限、HTTPS 地址和凭据。') } finally { lock(false) }
  }
  return h('details', { onToggle: e => { if (e.currentTarget.open) void update() } },
    h('summary', null, '图像生成服务'),
    h('p', null, '仅支持返回 Base64 图片的兼容服务。更换地址须重新填写密钥。'),
    h('fieldset', { disabled: busy },
      h('input', { value: endpoint, placeholder: 'HTTPS …/images/generations', onChange: e => setEndpoint(e.target.value) }),
      h('input', { value: model, placeholder: '图像模型', onChange: e => setModel(e.target.value) }),
      h('input', { ref: key, type: 'password', autoComplete: 'off', placeholder: 'API 密钥' }),
      h('button', { type: 'button', onClick: () => update('save') }, '保存服务'),
      h('button', { type: 'button', onClick: () => update('clear') }, '清除配置及凭据')),
    h('p', { role: 'status' }, message))
}
