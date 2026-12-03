/* Business settings remain in the existing workspace plugin. */
window.__ModuleLoader__.load({ id: '@juscite/dsh-workspace/client', factory: function (require) {
  const React = require('react'), h = React.createElement
  const { useState, useEffect, useRef } = React
  const { QRCodeSVG } = require('qrcode.react')
  const url = '/v1/dsh/plugin-api/api/juscite-workspace/profile'
  const eventName = 'juscite:professional-profile-changed'
  const labels = { name: '姓名', role: '身份', firm: '律师事务所或单位', license: '证号', phone: '联系电话', city: '所在城市', email: '电子邮箱', wechat: '微信号' }
  const control = { font: 'inherit', color: 'var(--ds-text)', background: 'var(--ds-surface-card)', border: '1px solid var(--ds-border)', borderRadius: 6, padding: '8px 12px' }
  async function request(body) {
    const r = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(url, body ? 'POST' : 'GET', body ? JSON.stringify(body) : undefined)
    const value = JSON.parse(r.body)
    if (!r.ok || value.ok === false) throw new Error(value.message || value.error?.message || '资料操作未完成')
    return value
  }
  const accessPrefix = '/v1/dsh/plugin-api/api/juscite-workspace/access/'
  const accessErrors = {
    access_credentials_invalid: '用户名、密码或验证资料不正确。', access_login_required: '未登录或会话已过期，请重新登录。',
    access_step_up_required: '此操作需要重新验证身份。', access_totp_required: '请输入有效动态验证码；刚使用过的码须等下一时段。',
    access_totp_invalid: '动态验证码不正确或已使用，请核对时间后重试。', access_keychain_unavailable: '系统凭据保管不可用，请先修复本机密文存储。',
    access_password_invalid: '密码至少8位，两次输入须一致。', access_questions_required: '请先设置三组密保问题。',
    access_recovery_disabled: '未开启在线找回。请使用已保存的账户维护方案。', access_recovery_challenge_invalid: '找回请求已失效，请重新获取问题。',
    access_totp_not_enabled: '请先绑定动态验证码再选择此策略。', access_rate_limited: '验证失败次数过多，请稍后重试。',
    access_state_invalid: '访问保护资料不可用，已拒绝访问。请从有效备份或账户维护记录排查。',
  }
  async function access(action, body) {
    const r = await window.dsGui.runtimeRequest(accessPrefix + action, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(r.body)
    if (!r.ok || value.ok === false) throw Object.assign(new Error(accessErrors[value.error] || value.message || '操作未完成（' + (value.error || r.status) + '），请核对输入或稍后重试。'), { code: value.error, status: r.status })
    return value
  }
  function AccessPanel({ initialStepUp = false, onVerified } = {}) {
    const [state, setState] = useState(null), [view, setView] = useState(initialStepUp ? 'stepup' : 'summary'), [tab, setTab] = useState('password')
    const [form, setForm] = useState({}), [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [codes, setCodes] = useState(null)
    const [binding, setBinding] = useState(null), [challenge, setChallenge] = useState(null), [showPassword, setShowPassword] = useState(false)
    const [failed, setFailed] = useState(false), dialogRef = useRef(null)
    const reload = async () => { const value = await access('status'); setState(value); return value }
    useEffect(() => { let live = true; access('status').then(value => { if (live) setState(value) }).catch(error => { if (live) setNotice(error.message) }); return () => { live = false } }, [])
    useEffect(() => {
      if (view !== 'account') return
      const previous = document.activeElement
      dialogRef.current?.querySelector('button')?.focus()
      return () => { if (previous?.isConnected) previous.focus(); else document.querySelector('[data-access-panel] button')?.focus() }
    }, [view])
    const change = (key, value) => setForm(previous => ({ ...previous, [key]: value }))
    const field = (key, label, type = 'text', required = false) => h('label', { key, style: { display: 'flex', flexDirection: 'column', gap: 5, marginTop: 12 } }, label,
      h('input', { 'aria-label': label, type: type === 'password' && showPassword ? 'text' : type, value: form[key] || '', required, autoFocus: view === 'stepup' && key === 'currentPassword', autoComplete: type === 'password' ? 'off' : undefined, style: control, onChange: event => change(key, event.target.value) }))
    const button = (label, onClick, more = {}) => h('button', { type: 'button', style: { ...control, marginRight: 8, marginTop: 14 }, disabled: busy, onClick, ...more }, label)
    async function run(action, body, { elevate = false, done = true } = {}) {
      setBusy(true); setNotice(''); setFailed(false)
      try {
        if (elevate && !state?.stepUp) await access('step-up', { currentPassword: form.currentPassword || '', totpCode: form.totpCode || '' })
        const value = await access(action, body)
        if (action === 'setup') setCodes(value.recoveryCodes)
        if (action === 'totp-start') setBinding(value)
        if (action === 'recovery-challenge') setChallenge(value)
        if (['totp-confirm', 'totp-disable'].includes(action)) setBinding(null)
        await reload(); window.dispatchEvent(new Event('juscite:access-changed'))
        if (done) { setForm({}); setView('summary'); setChallenge(null); setNotice('操作已完成') }
        if (action === 'step-up') onVerified?.(true)
        return value
      } catch (error) {
        setNotice(error.message); setFailed(true)
        if (error.code === 'access_login_required') { setState(previous => ({ ...previous, authenticated: false, stepUp: false })); setView('summary'); setForm({}) }
      } finally { setBusy(false) }
    }
    const submit = (handler, contents) => h('form', { onSubmit: event => { event.preventDefault(); handler() }, style: { maxWidth: 540 } }, contents,
      h('button', { type: 'submit', style: { ...control, marginTop: 16 }, disabled: busy }, busy ? '正在处理…' : '提交'))
    const credentials = (always = false) => h(React.Fragment, null, field('currentPassword', '当前密码（重新验证）', 'password', always || !state?.stepUp), state?.totpEnabled && field('totpCode', '动态验证码', 'text', !state?.stepUp))
    const policies = { offline: '仅离线维护', questions: '三组密保问题', 'questions-recovery-code': '密保问题和一次性恢复码', 'questions-totp': '密保问题和动态验证码', 'questions-totp-recovery-code': '密保问题、动态验证码及恢复码' }
    let body = null
    if (view === 'stepup' && state?.authenticated) body = submit(() => run('step-up', { currentPassword: form.currentPassword || '', totpCode: form.totpCode || '' }), credentials(true))
    else if (view === 'setup') body = submit(() => run('setup', form), h(React.Fragment, null,
      field('username', '用户名（3–32位字母、数字或 . _ -）', 'text', true), field('password', '密码（至少8位）', 'password', true), field('confirmPassword', '再次输入密码', 'password', true)))
    else if (view === 'recover') body = challenge ? submit(() => run('recover', { ...form, challengeId: challenge.challengeId, answers: challenge.questions.map((_, i) => form['answer' + i] || '') }), h(React.Fragment, null,
      h('p', null, '找回要求：' + policies[challenge.policy]), challenge.questions.map((question, index) => field('answer' + index, question, 'password', true)),
      challenge.requiresRecoveryCode && field('recoveryCode', '一次性恢复码', 'password', true), challenge.requiresTotp && field('totpCode', '动态验证码', 'text', true),
      field('password', '新密码（至少8位）', 'password', true), field('confirmPassword', '确认新密码', 'password', true)))
      : submit(() => run('recovery-challenge', { username: form.username || '' }, { done: false }), field('username', '找回账户的用户名', 'text', true))
    else if (state?.enabled && !state.authenticated) body = h(React.Fragment, null,
      submit(() => run('login', form), h(React.Fragment, null, field('username', '登录用户名', 'text', true), field('password', '登录密码', 'password', true), field('totpCode', '动态验证码（未开启可留空）'))),
      button('忘记口令', () => { setForm({}); setView('recover') }))
    else if (view === 'account' && state?.authenticated) body = h('div', { style: { position: 'fixed', inset: 0, zIndex: 80, padding: 24, display: 'grid', placeItems: 'center', background: 'rgba(0,0,0,.28)' }, onClick: event => { if (event.target === event.currentTarget) { setView('summary'); setForm({}); setBinding(null) } } }, h('div', { ref: dialogRef, role: 'dialog', 'aria-modal': true, 'aria-label': '账户与安全', onKeyDown: event => {
      if (event.key === 'Escape') { setView('summary'); setForm({}); setBinding(null) }
      if (event.key === 'Tab') {
        const items = [...event.currentTarget.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled])')]
        const target = event.shiftKey && document.activeElement === items[0] ? items.at(-1) : !event.shiftKey && document.activeElement === items.at(-1) ? items[0] : null
        if (target) { event.preventDefault(); target.focus() }
      }
    }, style: { width: 'min(760px,100%)', maxHeight: '100%', overflowY: 'auto', padding: 24, background: 'var(--ds-surface-card)', boxShadow: 'var(--ds-shadow-panel)', border: '1px solid var(--ds-border)', borderRadius: 8 } },
      h('h3', { style: { fontSize: 18, fontWeight: 600 } }, '账户与安全'),
      notice && h('p', { role: failed ? 'alert' : 'status', style: { marginTop: 12, color: failed ? 'var(--ds-danger)' : 'var(--ds-text)' } }, notice),
      h('label', { style: { display: 'block', marginTop: 12 } }, h('input', { type: 'checkbox', checked: showPassword, onChange: e => setShowPassword(e.target.checked) }), ' 显示本次输入的口令'),
      h('div', { role: 'tablist', 'aria-label': '账户安全分类', style: { display: 'flex', flexWrap: 'wrap' } }, [['password', '登录口令'], ['username', '用户名'], ['questions', '密保找回'], ['totp', '二次验证'], ['policy', '找回策略']].map(([key, label]) => button(label, () => { setTab(key); setForm({}); setNotice('') }, { key, role: 'tab', 'aria-selected': key === tab }))),
      tab === 'password' && submit(() => run('password', form), h(React.Fragment, null, h('p', { style: { marginTop: 12 } }, '口令以随机盐和60万次PBKDF2-SHA256保存。修改后其他会话失效。'), credentials(true), field('password', '新密码（至少8位）', 'password', true), field('confirmPassword', '确认新密码', 'password', true))),
      tab === 'username' && submit(() => run('username', form), h(React.Fragment, null, field('username', '新用户名', 'text', true), field('currentPassword', '当前密码（重新验证）', 'password', true))),
      tab === 'questions' && submit(() => run('questions', { ...form, questions: [0, 1, 2].map(i => ({ question: form['question' + i] || '', answer: form['answer' + i] || '' })) }), h(React.Fragment, null,
        h('p', { style: { marginTop: 12 } }, '三组答案只存哈希，不回显；忽略答案首尾空格与大小写。问题须不同。'),
        [0, 1, 2].map(i => h(React.Fragment, { key: i }, field('question' + i, '密保问题' + (i + 1), 'text', true), field('answer' + i, '密保答案' + (i + 1), 'password', true))), credentials(true))),
      tab === 'policy' && h('div', null, submit(() => run('recovery-policy', { policy: form.policy || state.recoveryPolicy }, { elevate: true }), h(React.Fragment, null,
        h('p', { style: { marginTop: 12 } }, '策略变更需要重新验证，并使其他会话失效；在线找回严格要求所选的全部因子。'),
        h('label', null, '找回要求', h('select', { 'aria-label': '找回要求', style: { ...control, display: 'block', marginTop: 12 }, value: form.policy || state.recoveryPolicy, onChange: event => change('policy', event.target.value) }, Object.entries(policies).map(([key, label]) => h('option', { value: key, key }, label)))), credentials())),
        button('关闭访问保护', () => { if (window.confirm('关闭后本机业务接口将不再要求登录。此操作只取消访问保护，不删除业务资料。')) void run('disable', {}, { elevate: true }) })),
      tab === 'totp' && h('div', null, h('p', { style: { marginTop: 12 } }, state.totpEnabled ? '已开启动态验证码。关闭后登录只验证口令，敏感操作仍须提权。' : '尚未开启。支持Google Authenticator、Bitwarden及1Password等标准验证器；增加保护也会增加登录步骤。'),
        credentials(),
        state.totpEnabled ? button('关闭二次验证', () => run('totp-disable', {}, { elevate: true }))
          : binding ? h(React.Fragment, null, h('div', { style: { background: '#fff', color: '#000', width: 216, padding: 12, marginTop: 16 } }, h(QRCodeSVG, { value: binding.otpauthUrl, size: 192, marginSize: 1 })),
            h('p', { style: { overflowWrap: 'anywhere', marginTop: 12 } }, '手工绑定密钥：' + binding.secret), h('p', null, '请勿将此密钥或二维码发给他人；过期后须重新绑定。'),
            field('totpCode', '绑定验证码', 'text', true), button('确认绑定', () => run('totp-confirm', { totpCode: form.totpCode || '' }, { elevate: true })))
          : button('开启二次验证', () => run('totp-start', {}, { elevate: true, done: false }))),
      button('关闭弹窗', () => { setView('summary'); setForm({}); setBinding(null) })))
    return h('section', { 'data-access-panel': '', style: { marginTop: 24, padding: 20, border: '1px solid var(--ds-border)', borderRadius: 8 } },
      h('h2', { style: { fontSize: 20, fontWeight: 600 } }, '安全与访问'),
      h('p', { style: { marginTop: 8, color: 'var(--ds-text-muted)' } }, state ? (state.enabled ? '已开启' : '未开启') : '正在读取访问保护状态…'),
      h('p', { style: { marginTop: 8 } }, '统一管理本机口令、动态验证码、一次性恢复码和三组密保问题。开启后未登录无法访问案件接口；敏感操作需要重新验证。请妥善保管恢复资料并定期备份。'),
      notice && view !== 'account' && h('p', { role: failed ? 'alert' : 'status', style: { marginTop: 12, color: failed ? 'var(--ds-danger)' : 'var(--ds-text)' } }, notice),
      codes && h('div', { role: 'alert', style: { marginTop: 16 } }, h('strong', null, '恢复码仅本次显示，请立即另行妥善保存。每个只能用一次。'), h('textarea', { readOnly: true, 'aria-label': '一次性恢复码', value: codes.join('\n'), rows: 8, style: { ...control, display: 'block', marginTop: 10, width: '100%' } }), button('已保存恢复码', () => setCodes(null))),
      body,
      !state?.enabled && state && view === 'summary' && button('设置访问保护', () => { setForm({}); setView('setup') }),
      state?.authenticated && view === 'summary' && h(React.Fragment, null,
        h('p', { style: { marginTop: 12 } }, '当前账户：' + state.username + ' · ' + (state.stepUp ? '提权有效' : '敏感操作须重新验证')),
        button('账户与安全', () => { setView('account'); setForm({}) }), button('重新验证敏感操作', () => { setView('stepup'); setForm({}) }), button('退出登录', () => run('logout', {}))),
      view === 'setup' || view === 'recover' ? button('返回', () => { setView('summary'); setForm({}); setChallenge(null) }) : null,
      view !== 'summary' && view !== 'account' && h('label', { style: { display: 'block', marginTop: 12 } }, h('input', { type: 'checkbox', checked: showPassword, onChange: e => setShowPassword(e.target.checked) }), ' 显示本次输入的口令'))
  }
  function Profile() {
    const [saved, setSaved] = useState(null), [draft, setDraft] = useState(null), [busy, setBusy] = useState(true), [notice, setNotice] = useState('')
    useEffect(() => { let live = true; request().then(value => { if (live) setSaved(value) }).catch(error => { if (live) setNotice(error.message) }).finally(() => { if (live) setBusy(false) }); return () => { live = false } }, [])
    async function save(event) {
      event.preventDefault(); setBusy(true); setNotice('')
      try { const value = await request(draft); setSaved(value); setDraft(null); setNotice('资料已保存'); window.dispatchEvent(new CustomEvent(eventName, { detail: value })) }
      catch (error) { setNotice(error.message) } finally { setBusy(false) }
    }
    const p = saved?.profile
    return h('section', { 'data-professional-profile': '', style: { color: 'var(--ds-text)' } },
      h('h2', { style: { fontSize: 22, fontWeight: 600, marginBottom: 20 } }, '我的资料'),
      notice && h('p', { role: 'status', style: { margin: '12px 0' } }, notice),
      !p ? h('p', null, busy ? '正在读取资料…' : '资料读取失败，请重新打开设置') : h(React.Fragment, null,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 16, padding: 20, border: '1px solid var(--ds-border)', borderRadius: 8 } },
          h('span', { 'aria-hidden': true, style: { fontSize: 28, padding: 12, background: 'var(--ds-surface-subtle)', borderRadius: '50%' } }, p.name.slice(0, 1) || '律'),
          h('div', { style: { flex: 1 } }, h('strong', null, p.name || '尚未填写姓名'), ' · ', p.role,
            !saved.complete && h('span', { style: { marginLeft: 10, color: 'var(--ds-warning)' } }, '资料未补全'),
            h('p', { style: { color: 'var(--ds-text-muted)', marginTop: 6 } }, [p.firm, p.city, p.license].filter(Boolean).join(' · ') || '填写后用于侧栏身份、文书落款及模板占位')),
          h('button', { type: 'button', style: control, disabled: busy, onClick: () => setDraft({ ...p }) }, '编辑资料')),
        draft && h('form', { onSubmit: save, style: { marginTop: 24 } },
          h('h3', { style: { fontSize: 18, marginBottom: 12 } }, '编辑我的资料'),
          h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 16 } },
            Object.keys(labels).map(key => h('label', { key, style: { display: 'flex', flexDirection: 'column', gap: 6 } },
              key === 'license' ? (draft.role === '执业律师' ? '执业证号' : draft.role === '实习律师' ? '实习证号' : '工作证号') : labels[key],
              key === 'role' ? h('select', { 'aria-label': labels[key], value: draft[key], style: control, onChange: e => setDraft({ ...draft, [key]: e.target.value }) }, saved.roles.map(role => h('option', { key: role }, role)))
                : h('input', { 'aria-label': key === 'license' ? (draft.role === '执业律师' ? '执业证号' : draft.role === '实习律师' ? '实习证号' : '工作证号') : labels[key], value: draft[key], style: control, type: key === 'email' ? 'email' : 'text', onChange: e => setDraft({ ...draft, [key]: e.target.value }) })))),
          h('p', { style: { marginTop: 16, color: 'var(--ds-text-muted)' } }, '身份决定称谓与证号标签。资料保存在本机；文书生成使用最新资料，可在具体文书中明确覆盖。'),
          h('div', { style: { display: 'flex', gap: 8, marginTop: 16 } }, h('button', { type: 'submit', disabled: busy, style: control }, busy ? '正在保存…' : '保存资料'),
            h('button', { type: 'button', disabled: busy, style: control, onClick: () => setDraft(null) }, '取消')))), h(AccessPanel))
  }
  function Identity() {
    const [profile, setProfile] = useState(null)
    useEffect(() => {
      let live = true; request().then(value => { if (live) setProfile(value.profile) }).catch(() => { if (live) setProfile(null) })
      const changed = event => setProfile(event.detail.profile); window.addEventListener(eventName, changed)
      return () => { live = false; window.removeEventListener(eventName, changed) }
    }, [])
    return profile?.name ? h('div', { style: { fontSize: 12, color: 'var(--ds-text-muted)', maxWidth: 220 }, title: profile.firm }, [profile.name, profile.firm, profile.city].filter(Boolean).join(' · ')) : null
  }
  const privacyUrl = '/v1/dsh/plugin-api/api/juscite-workspace/privacy/'
  const privacyMessages = {
    privacy_mode_required: '请先开启隐私保护，再在本机处理材料。', privacy_gate_unavailable: '联网保护状态无法确认，请刷新状态后重试。',
    privacy_engine_unavailable: '本机脱敏引擎暂不可用，材料未改交其他服务。', model_unavailable: '本机识别模型不可用，请检查已接入引擎的模型配置。',
    ner_disabled: '本机识别未启用，任务未创建。', anonymizer_root_not_configured: '尚未接入本机脱敏引擎。', anonymizer_engine_dist_missing: '本机脱敏引擎安装不完整。',
    text_required: '请输入需要处理的文字。', text_too_long: '文字超过此本机入口的长度上限。',
    privacy_file_format_unsupported: '此入口只接收列出的文本格式，不能处理 PDF、Office 或图片。', privacy_file_too_large: '文件超过此本机入口的大小上限。',
    privacy_file_encoding_invalid: '文件不是有效 UTF-8 文本，请使用正确编码的文本副本。', privacy_file_base64_invalid: '文件传输未完成，请重新选择文件。',
    job_not_found: '未找到本机任务，请核对任务是否仍在当前引擎中。', job_not_ready: '任务尚未完成复核与签署。', delivery_blocked: '尚不能领取，请在本机复核页完成全部必需项并签署。',
    signed_plan_required: '请先在本机复核页签署，再领取脱敏稿。', map_unavailable: '当前任务的本机还原映射不可用。',
    access_login_required: '请先登录本机账户。', access_step_up_required: '此操作需要重新验证身份。'
    , privacy_document_not_configured: '尚未接入原格式文件的本机复核入口。', privacy_document_node26_required: '原格式复核需要已核实的 Node 26 运行器，当前任务未启动。',
    privacy_document_cli_unavailable: '本机脱敏器的公开复核入口不可用。', privacy_document_not_found: '此任务已随本机服务结束，请重新选择材料。',
    privacy_document_not_signed: '复核尚未签署，没有可领取的原格式文件。', privacy_document_restore_irreversible: 'PDF 与图片采用不可逆烧录，不能还原原值。',
    privacy_document_format_unsupported: '请选择支持的 Word、表格、PDF 或图片文件。'
  }
  const privacyScopeLabels = { 'pi-model-provider': '对话与摘要模型', 'runtime-mcp-provider': '远程工具连接与调用', 'model-provider': '对话与摘要模型', 'runtime-mcp': '远程工具连接与调用', 'runtime-gated-law-updates': '法库在线更新', 'runtime-gated-model-probes': '模型连接测试', 'runtime-gated-support': '诊断上传', 'runtime-plugin-fetch': '插件联网读取', 'desktop-network': '桌面联网请求', 'knowledge-model-provider': '知识库模型处理', 'compliance-model-provider': '合规模型处理' }
  let privacyState = { value: null, error: '' }, privacyPending = null, privacyTimer = null, privacyChanging = false
  const privacyListeners = new Set()
  const publishPrivacy = patch => { privacyState = { ...privacyState, ...patch }; for (const listener of privacyListeners) listener() }
  async function privacyRequest(action, body) {
    const r = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(privacyUrl + action, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(r.body)
    if (!r.ok || value.ok === false) throw new Error(privacyMessages[value.error] || '本机隐私操作未完成，请刷新状态或重试。')
    return value
  }
  function refreshPrivacy() {
    if (privacyPending) return privacyPending
    if (privacyChanging) return Promise.resolve()
    privacyPending = privacyRequest('state').then(value => publishPrivacy({ value, error: '' }), () => publishPrivacy({ error: '未能读取隐私状态，保护开关尚未确认。' })).finally(() => { privacyPending = null })
    return privacyPending
  }
  function usePrivacy() {
    const [state, setState] = useState(privacyState)
    useEffect(() => {
      const listener = () => setState(privacyState); privacyListeners.add(listener); listener()
      if (privacyListeners.size === 1) { void refreshPrivacy(); privacyTimer = setInterval(() => { if (!document.hidden) void refreshPrivacy() }, 15000) }
      return () => { privacyListeners.delete(listener); if (!privacyListeners.size) { clearInterval(privacyTimer); privacyTimer = null } }
    }, [])
    return state
  }
  async function changePrivacy(enabled) {
    privacyChanging = true
    try {
      if (privacyPending) await privacyPending
      await privacyRequest('mode', { enabled })
    } finally { privacyChanging = false; await refreshPrivacy() }
  }
  function localPrivacyUrl(value) {
    const parsed = new URL(value)
    if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' || parsed.username || parsed.password) throw new Error('复核与还原只允许打开本机地址')
    return parsed.href
  }
  async function openPrivacyUrl(value) { await window.dsGui.openExternal(localPrivacyUrl(value)) }
  function PrivacyBadge({ onNavigateApplication }) {
    const { value, error } = usePrivacy(), [busy, setBusy] = useState(false), [failure, setFailure] = useState('')
    const known = !error && value?.gateAvailable && typeof value.enabled === 'boolean'
    return h('div', { className: 'juscite-privacy-badge', 'data-privacy-enabled': known ? String(value.enabled) : 'unknown' },
      h('button', { type: 'button', role: 'switch', 'aria-checked': known ? value.enabled : false, 'aria-label': '本机隐私保护', disabled: busy || !known,
        title: error || failure || '开启后暂停已接线的模型、检索和远程工具。本机查看与脱敏仍可使用。', onClick: async () => {
          setBusy(true); setFailure(''); try { await changePrivacy(!value.enabled) } catch (error) { setFailure(error.message) } finally { setBusy(false) }
        } },
        h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, 'aria-hidden': true }, h('path', { d: 'M12 3 4 6v6c0 4 4 7 8 9 4-2 8-5 8-9V6l-8-3Z' }), known && value.enabled && h('path', { d: 'm8 12 3 3 5-6' })),
        busy ? '正在切换…' : !known ? '隐私状态待确认' : value.enabled ? '隐私保护已开启' : '开启隐私保护'),
      h('button', { type: 'button', className: 'juscite-privacy-open', onClick: () => { if (!onNavigateApplication?.('workspace-privacy')) setFailure('本机脱敏页面尚未就绪，请重试') }, 'aria-label': '打开本机脱敏', title: '本机脱敏、复核与还原' }, '本机脱敏'),
      failure && h('span', { role: 'alert', className: 'juscite-privacy-inline-error' }, failure))
  }
  function DocumentReview({ state, enabled }) {
    const configuration = state?.documents, tasks = configuration?.tasks || []
    const fileInput = useRef(null)
    const [file, setFile] = useState(null), [current, setCurrent] = useState(null), [savedId, setSavedId] = useState(() => localStorage.getItem('juscite.privacy.documentId') || '')
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [responseText, setResponseText] = useState('')
    const active = current && ['preparing', 'review_required'].includes(current.status)
    const labels = { preparing: '正在准备', review_required: '等待人工复核与签署', done: '已签署，可领取', failed: '未完成', cancelled: '已取消' }
    const phases = { starting: '准备任务', 'loading-engine': '加载本机引擎', 'securing-vault': '准备私有存储', 'reading-file': '读取所选文件', 'opening-review': '打开本机复核', reviewing: '等待逐项复核与签署' }
    useEffect(() => {
      if (current || !configuration) return
      const previous = tasks.find(task => task.documentId === savedId) || tasks.at(-1)
      if (previous) setCurrent(previous)
      else if (savedId) { localStorage.removeItem('juscite.privacy.documentId'); setSavedId(''); setNotice('上一轮任务已随本机服务结束，可重新选择材料。') }
    }, [configuration, current?.documentId, savedId])
    useEffect(() => {
      if (!active) return
      let live = true
      const refresh = async () => {
        try { const value = await privacyRequest('document-status', { documentId: current.documentId }); if (live) setCurrent(value) }
        catch (error) { if (live) setError(error.message) }
      }
      const timer = setInterval(() => { void refresh() }, 1500)
      return () => { live = false; clearInterval(timer) }
    }, [current?.documentId, Boolean(active)])
    const remember = value => { setCurrent(value); setSavedId(value.documentId); localStorage.setItem('juscite.privacy.documentId', value.documentId) }
    const run = async action => { setBusy(true); setError(''); setNotice(''); try { await action() } catch (error) { setError(error.message) } finally { setBusy(false) } }
    const button = (label, onClick, extra = {}) => h('button', { type: 'button', className: 'juscite-privacy-button', disabled: busy, onClick, ...extra }, label)
    async function submit() {
      if (active) throw new Error('请先完成或取消当前复核任务，再提交下一份文件。')
      if (!file) throw new Error('请选择需要在本机复核的文件。')
      if (file.size > configuration.maxFileBytes) throw new Error('文件超过 20 MB 上限。')
      const bytes = new Uint8Array(await file.arrayBuffer()); let binary = ''
      for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
      remember(await privacyRequest('document-submit', { fileName: file.name, contentBase64: btoa(binary) })); setFile(null); if (fileInput.current) fileInput.current.value = ''; await refreshPrivacy()
      setNotice('任务已在本机启动。请逐项复核并签署，未签署时不能领取文件。')
    }
    return h('div', { 'data-document-privacy': '' },
      error && h('p', { role: 'alert', className: 'juscite-privacy-error' }, error), notice && h('p', { role: 'status', className: 'juscite-privacy-feedback' }, notice),
      h('div', { className: 'juscite-privacy-columns' },
        h('section', { className: 'juscite-privacy-section' }, h('h2', null, '原格式文件'),
          h('div', { className: 'juscite-privacy-upload' }, 'Word、表格、PDF 或图片',
            h('input', { ref: fileInput, hidden: true, type: 'file', accept: configuration?.supportedExtensions.join(','), disabled: busy || !configuration?.configured, 'aria-label': '选择原格式脱敏文件', onChange: event => setFile(event.target.files[0] || null) }),
            button('选择原格式文件', () => fileInput.current?.click(), { disabled: busy || !configuration?.configured }),
            h('span', null, file?.name || '文件留在本机，先复核再领取')),
          h('p', { className: 'juscite-privacy-help' }, configuration?.configured ? '支持 ' + configuration.supportedExtensions.join('、') + '，每份最多 20 MB。Word 与表格按原格式写回；PDF 和图片为不可逆烧录。' : '原格式复核尚未接入。粘贴文字与文本文件仍按各自已接入状态显示。'),
          button(busy ? '正在提交…' : '开始本机文件复核', () => run(submit), { className: 'juscite-privacy-button primary', disabled: busy || !enabled || !configuration?.configured || !file || Boolean(active) }),
          active && h('p', { className: 'juscite-privacy-help' }, '当前复核尚在进行。可切换页面后回来处理；请先完成或取消，再提交下一份文件。'),
          h('p', { className: 'juscite-privacy-help' }, '关闭本机服务会结束未完成任务。源文件不会被覆盖，复核与映射仍由本机脱敏器保管。')),
        h('section', { className: 'juscite-privacy-section' }, h('h2', null, '复核与原格式交付'),
          tasks.length > 1 && h('label', null, '本次已创建任务', h('select', { value: current?.documentId || '', 'aria-label': '切换本机复核任务', style: control, onChange: event => run(async () => remember(await privacyRequest('document-status', { documentId: event.target.value }))) }, tasks.map(task => h('option', { key: task.documentId, value: task.documentId }, (task.sourceName || task.documentId.slice(-8)) + ' · ' + labels[task.documentId === current?.documentId ? current.status : task.status])))),
          !current ? h('p', { className: 'juscite-privacy-empty' }, '选择文件并开启隐私保护后，在本机逐项复核。签署前没有可领取的交付文件。')
            : h(React.Fragment, null, h('h3', { 'aria-live': 'polite' }, labels[current.status]), h('p', { className: 'juscite-privacy-job' }, current.sourceName || current.documentId),
              current.status === 'preparing' && h('p', { className: 'juscite-privacy-help' }, phases[current.phase] || '正在准备本机复核'),
              current.status === 'failed' && h('p', { role: 'alert', className: 'juscite-privacy-error' }, privacyMessages[current.error] || '本机复核未完成，未提供交付文件。请核对引擎与材料后重新提交。'),
              current.reviewUrl && button('打开原格式本机复核', () => run(() => openPrivacyUrl(current.reviewUrl)), { className: 'juscite-privacy-button primary' }),
              active && button('取消当前文件任务', () => run(async () => { remember(await privacyRequest('document-cancel', { documentId: current.documentId })); await refreshPrivacy(); setNotice('任务已取消，本机复核进程已退出。') })),
              button('刷新文件任务', () => run(async () => remember(await privacyRequest('document-status', { documentId: current.documentId })))),
              current.status !== 'cancelled' && button(current.deliveryAvailable ? '领取已签署原格式文件' : '检查签署并领取文件', () => run(async () => {
                const value = await privacyRequest('document-collect', { documentId: current.documentId }); remember(value)
                if (value.downloadUrl) { await openPrivacyUrl(value.downloadUrl); setNotice('已打开本机下载，交付文件保持其支持的原格式。') }
                else setNotice('尚无签署后的交付文件，请在本机复核页完成必需项并签署。')
              }), { className: current.deliveryAvailable ? 'juscite-privacy-button primary' : 'juscite-privacy-button', disabled: busy || !enabled }),
              current.restoration === 'irreversible-visual-burn' ? h('p', { className: 'juscite-privacy-help' }, '此 PDF 或图片以不可逆方式烧录，不提供原值还原。')
                : current.deliveryAvailable && h('details', null, h('summary', null, '在本机还原回复中的代号'), h('p', null, '只还原所选任务对应的回复文字，打开本机 TXT；不修改交付文档，也不把原值回填模型。'),
                  h('textarea', { value: responseText, rows: 5, 'aria-label': '原格式任务的待还原回复', onChange: event => setResponseText(event.target.value) }),
                  button('打开回复的本机还原稿', () => run(async () => { const value = await privacyRequest('document-restore', { documentId: current.documentId, text: responseText }); await openPrivacyUrl(value.restoreUrl); setNotice(`已在本机还原 ${value.restoredTokens} 个代号，仍有 ${value.leftoverCount} 个未还原。`) }), { disabled: busy || !enabled || !responseText.trim() }))))))
  }
  function PrivacyPage() {
    const { value: state, error: stateError } = usePrivacy()
    const [mode, setMode] = useState('document'), [text, setText] = useState(''), [file, setFile] = useState(null), [job, setJob] = useState(null)
    const [restoration, setRestoration] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
    const [recentJobId, setRecentJobId] = useState(() => localStorage.getItem('juscite.privacy.jobId') || '')
    const enabled = !stateError && state?.gateAvailable && state.enabled === true
    const perform = async action => { setBusy(true); setError(''); setNotice(''); try { await action() } catch (error) { setError(error.message) } finally { setBusy(false) } }
    const consume = result => {
      setJob(result)
      setRecentJobId(result.jobId); localStorage.setItem('juscite.privacy.jobId', result.jobId)
      if (result.status === 'review_required') { setText(''); setFile(null); setNotice('任务已留在本机，请逐项复核并签署后领取脱敏稿。') }
      else if (result.status === 'done') setNotice('已领取签署后的脱敏稿。下载和还原均由你主动操作。')
    }
    async function submit() {
      if (mode === 'text') return consume(await privacyRequest('scrub', { text }))
      if (!file) throw new Error('请选择文本文件')
      if (file.size > state.maxFileBytes) throw new Error('文件超过本机文本入口的大小上限')
      const bytes = new Uint8Array(await file.arrayBuffer()); let binary = ''
      for (let index = 0; index < bytes.length; index += 16384) binary += String.fromCharCode(...bytes.subarray(index, index + 16384))
      consume(await privacyRequest('file', { fileName: file.name, contentBase64: btoa(binary) }))
    }
    function download() {
      const href = URL.createObjectURL(new Blob([job.sanitizedText], { type: 'text/plain;charset=utf-8' })), link = document.createElement('a')
      link.href = href; link.download = 'sanitized-' + job.jobId + '.txt'; link.click(); setTimeout(() => URL.revokeObjectURL(href), 1000)
    }
    const action = (label, onClick, extra = {}) => h('button', { type: 'button', className: 'juscite-privacy-button', disabled: busy, onClick, ...extra }, label)
    return h('main', { className: 'juscite-privacy-page', 'data-local-privacy': '' },
      h('header', { className: 'juscite-privacy-heading' }, h('div', null, h('h1', null, '本机隐私保护'), h('p', null, '先在本机处理敏感材料，再决定交付哪份内容。')),
        action(busy ? '正在处理…' : enabled ? '关闭隐私保护' : '一键开启隐私保护', () => perform(() => changePrivacy(!enabled)), { className: 'juscite-privacy-button primary', disabled: busy || !state?.gateAvailable || Boolean(stateError) })),
      h('section', { className: 'juscite-privacy-status', role: 'status' }, h('strong', null, stateError ? '状态未确认' : enabled ? '已开启，以下联网服务已暂停' : '尚未开启隐私保护'),
        h('p', null, stateError || ('开启后暂停已接线的' + (state?.scope || []).map(key => privacyScopeLabels[key] || '其他受控通道').join('、') + '。')),
        h('p', null, state?.engine.configured || state?.documents.configured ? '本机复核入口已接入，模型可用性以实际提交结果为准。所有结果仍须人工复核与签署。' : '本机脱敏引擎尚未接入；当前不会以其他服务替代处理。'),
        h('p', null, '保护作用于 Juscite 后续发起的受控请求。已发出的请求、外部浏览器和其他程序由各自管理。'),
        action('刷新状态', () => perform(refreshPrivacy))),
      error && h('p', { role: 'alert', className: 'juscite-privacy-error' }, error), notice && h('p', { role: 'status', className: 'juscite-privacy-feedback' }, notice),
      h('div', { className: 'juscite-privacy-source' }, [['document', 'Word / 表格 / PDF / 图片'], ['text', '粘贴文字'], ['file', '文本文件']].map(([key, label]) => action(label, () => setMode(key), { key, 'aria-pressed': mode === key }))),
      mode === 'document' ? h(DocumentReview, { state, enabled }) : h('div', { className: 'juscite-privacy-columns' },
        h('section', { className: 'juscite-privacy-section' }, h('h2', null, '提交本机复核'),
          mode === 'text' ? h('label', null, '待脱敏文字', h('textarea', { value: text, rows: 11, maxLength: state?.maxChars, onChange: event => setText(event.target.value), placeholder: '粘贴需要在本机复核的材料', 'aria-label': '待脱敏文字' }))
            : h('label', { className: 'juscite-privacy-upload' }, 'UTF-8 文本文件', h('input', { type: 'file', accept: state?.supportedExtensions.join(','), onChange: event => setFile(event.target.files[0] || null), 'aria-label': '选择本机文本文件' }), h('span', null, file?.name || '选择文件后在本机创建复核任务')),
          h('p', { className: 'juscite-privacy-help' }, '支持 ' + (state?.supportedExtensions || []).join('、') + '。输出为 TXT，不保留原文档版式；此入口不接收 PDF、Office 或图片。'),
          action(busy ? '正在创建任务…' : '创建本机复核任务', () => perform(submit), { className: 'juscite-privacy-button primary', disabled: busy || !enabled || !state?.engine.configured || (mode === 'text' ? !text.trim() : !file) })),
        h('section', { className: 'juscite-privacy-section' }, h('h2', null, '复核与交付'),
          !job ? h(React.Fragment, null, h('p', { className: 'juscite-privacy-empty' }, '提交后在这里打开本机复核，签署后领取脱敏稿。原文和身份映射不会通过此页面交给模型。'),
            recentJobId && action('恢复最近本机任务', () => perform(async () => consume(await privacyRequest('collect', { jobId: recentJobId }))), { disabled: busy || !enabled }))
            : h(React.Fragment, null, h('p', { className: 'juscite-privacy-job' }, '本机任务：', job.jobId),
              job.status === 'review_required' ? h(React.Fragment, null, h('h3', null, '等待复核与签署'), h('p', null, '在本机复核页逐项确认。未签署时不能领取脱敏稿。'),
                action('打开本机复核', () => perform(() => openPrivacyUrl(job.reviewUrl)), { className: 'juscite-privacy-button primary' }),
                action('领取已签署脱敏稿', () => perform(async () => consume(await privacyRequest('collect', { jobId: job.jobId }))))) : null,
              job.status === 'done' ? h(React.Fragment, null, h('label', null, '已签署脱敏稿', h('textarea', { readOnly: true, value: job.sanitizedText, rows: 9, 'aria-label': '已签署脱敏稿' })),
                action('下载脱敏 TXT', download, { className: 'juscite-privacy-button primary' }),
                h('details', null, h('summary', null, '在本机还原代号'), h('p', null, '还原内容只在本机页面显示。此操作不把原值回填给模型。'),
                  h('textarea', { value: restoration, rows: 5, onChange: event => setRestoration(event.target.value), 'aria-label': '需要本机还原的代号文本' }),
                  action('打开本机还原稿', () => perform(async () => { const result = await privacyRequest('rehydrate', { text: restoration, mapHandle: job.mapHandle }); await openPrivacyUrl(result.restoreUrl); setNotice(`本机还原 ${result.restoredChars} 字，仍有 ${result.leftoverCount} 个代号未还原。`) }), { disabled: busy || !enabled || !restoration.trim() }))) : null))))
  }
  const privacyCss = `.juscite-privacy-badge{display:flex;align-items:center;border:1px solid var(--ds-border);border-radius:8px;position:relative;flex-shrink:0}.juscite-privacy-badge button{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:5px 10px;background:transparent;color:var(--ds-text);font:inherit;font-size:12px;border:0;cursor:pointer}.juscite-privacy-badge[data-privacy-enabled=true]{background:var(--ds-success-surface);color:var(--ds-on-success-surface)}.juscite-privacy-badge[data-privacy-enabled=true] button{color:inherit}.juscite-privacy-badge .juscite-privacy-open{border-left:1px solid var(--ds-border)}.juscite-privacy-badge button:disabled{opacity:.55;cursor:default}.juscite-privacy-inline-error{position:absolute;top:100%;right:0;min-width:220px;padding:8px;background:var(--ds-surface-card);border:1px solid var(--ds-border);color:var(--ds-danger);z-index:30}.juscite-privacy-page{height:100%;overflow:auto;color:var(--ds-text);font:inherit;padding:24px;max-width:1360px;margin:auto}.juscite-privacy-heading{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:24px}.juscite-privacy-page h1{font-size:24px;font-weight:600}.juscite-privacy-page h2{font-size:17px;font-weight:600;margin-bottom:16px}.juscite-privacy-page h3{font-weight:600;margin:16px 0 8px}.juscite-privacy-heading p,.juscite-privacy-help{color:var(--ds-text-muted);margin-top:8px;font-size:13px;line-height:1.65}.juscite-privacy-status{padding:16px 0;border-top:1px solid var(--ds-border);border-bottom:1px solid var(--ds-border);margin-bottom:24px}.juscite-privacy-status p{font-size:13px;color:var(--ds-text-muted);margin-top:6px}.juscite-privacy-columns{display:grid;grid-template-columns:1fr 1fr;gap:32px}.juscite-privacy-section{min-width:0}.juscite-privacy-page label{display:flex;flex-direction:column;gap:8px;font-size:13px}.juscite-privacy-page textarea{width:100%;resize:vertical;min-height:100px;background:var(--ds-surface-card);color:var(--ds-text);border:1px solid var(--ds-border);border-radius:8px;padding:12px;font:inherit;line-height:1.6;box-sizing:border-box}.juscite-privacy-button{min-height:32px;padding:6px 12px;border:1px solid var(--ds-border);border-radius:6px;background:var(--ds-surface-card);color:var(--ds-text);font:inherit;font-size:13px;cursor:pointer;margin:12px 8px 0 0}.juscite-privacy-button.primary{background:var(--ds-accent);color:var(--ds-accent-foreground)}.juscite-privacy-button:disabled{opacity:.45;cursor:default}.juscite-privacy-source{display:flex;gap:4px;margin-bottom:16px}.juscite-privacy-source button{margin-top:0}.juscite-privacy-source [aria-pressed=true]{background:var(--ds-surface-subtle);border-color:var(--ds-text-muted)}.juscite-privacy-upload{min-height:220px;justify-content:center;border:1px dashed var(--ds-border);border-radius:8px;padding:16px}.juscite-privacy-empty{padding:32px 20px;border:1px dashed var(--ds-border);color:var(--ds-text-muted);line-height:1.7}.juscite-privacy-job{font-size:12px;color:var(--ds-text-muted);overflow-wrap:anywhere}.juscite-privacy-error,.juscite-privacy-feedback{padding:12px 16px;border-left:3px solid var(--ds-danger);background:var(--ds-surface-subtle);margin-bottom:16px}.juscite-privacy-feedback{border-color:var(--ds-success)}.juscite-privacy-page details{border-top:1px solid var(--ds-border);margin-top:24px;padding-top:16px}.juscite-privacy-page summary{cursor:pointer;font-size:13px}.juscite-privacy-page details p{font-size:13px;color:var(--ds-text-muted);margin:12px 0}.juscite-privacy-page button:focus-visible,.juscite-privacy-page textarea:focus-visible,.juscite-privacy-badge button:focus-visible{outline:2px solid var(--ds-text);outline-offset:2px}@media(max-width:900px){.juscite-privacy-columns{grid-template-columns:1fr}.juscite-privacy-heading{align-items:flex-start;flex-direction:column}.juscite-privacy-page{padding:20px}}`
  const backupMessages={backup_busy:'已有备份或维护作业正在进行，请等待完成。',backup_schema_upgrade_required:'此归档由较新版本生成，请更新程序后再恢复。',backup_schema_unsupported:'此归档的数据版本尚不兼容，未执行恢复。',backup_plan_invalid:'恢复计划已失效，请重新选择归档并校验。',backup_job_not_found:'未找到此作业，请重新导出或校验。',backup_cancelled:'作业已取消。',backup_recovery_required:'上次维护尚未结束，业务服务保持停止，请使用维护恢复入口。',backup_rollback_failed:'恢复与自动回滚均未完成。业务服务保持停止，回滚点保留；请按维护记录恢复。',backup_restore_failed_rolled_back:'本次恢复失败，已自动回滚并重启服务。请重新登录后核对资料。',backup_owner_unavailable:'本机备份服务尚未就绪，请稍后重试。',access_login_required:'请先重新登录后再操作。',access_step_up_required:'此操作需要重新验证身份。'}
  const maintenanceLabels={idle:'本机备份服务已就绪',restoring:'正在停机恢复资料',recovering:'正在处理未完成的维护',restarting:'正在重新启动业务服务',recovery_required:'维护尚未结束，业务服务保持停止',completed:'本轮维护已完成',failed:'本轮维护未完成',unavailable:'此桌面版本的备份维护入口尚不可用'}
  async function backupAction(payload){
    if(typeof window.dsGui.backupAction!=='function')throw Object.assign(new Error('请使用具备本机备份维护入口的桌面版本。'),{code:'backup_owner_unavailable'})
    const reply=await window.dsGui.backupAction(payload)
    if(!reply?.ok||reply.result?.ok===false){const code=reply?.code||reply?.result?.code||'backup_operation_failed';throw Object.assign(new Error(backupMessages[code]||'操作未完成，错误代码：'+code),{code,details:reply?.details})}
    return reply.result
  }
  function BackupPage({mode}={}){
    const recovery=mode==='recovery',[maintenance,setMaintenance]=useState(null),[stateError,setStateError]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[loginRequired,setLoginRequired]=useState(false)
    const [archive,setArchive]=useState(''),[restoreMode,setRestoreMode]=useState('merge'),[directory,setDirectory]=useState(''),[jobId,setJobId]=useState(()=>localStorage.getItem('juscite.backup.jobId')||''),[job,setJob]=useState(null),[prepared,setPrepared]=useState(null),[points,setPoints]=useState([]),[confirmation,setConfirmation]=useState(null),[consent,setConsent]=useState(false)
    const file=useRef(null),dialog=useRef(null)
    const offline=recovery||maintenance?.blocked,working=busy||maintenance?.busy||job?.status==='running',available=maintenance&&maintenance.phase!=='unavailable'&&!stateError
    const emit=()=>{window.dispatchEvent(new Event('juscite:maintenance-changed'));window.dispatchEvent(new Event('juscite:access-changed'))}
    const refreshState=async()=>{if(typeof window.dsGui.getMaintenanceState!=='function')throw Error('本机维护状态接口不可用');const value=await window.dsGui.getMaintenanceState();setMaintenance(value);setStateError('');return value}
    useEffect(()=>{let live=true,pending=false;const refresh=async()=>{if(pending)return;pending=true;try{const value=await window.dsGui.getMaintenanceState?.();if(!value||typeof value.busy!=='boolean'||typeof value.blocked!=='boolean')throw Error('本机维护状态尚不可读取');if(live){setMaintenance(value);setStateError('')}}catch(failure){if(live)setStateError(failure.message)}finally{pending=false}};void refresh();const timer=setInterval(()=>{void refresh()},1000);return()=>{live=false;clearInterval(timer)}},[])
    useEffect(()=>{if(offline||!available||busy||maintenance.busy||loginRequired)return;let live=true;backupAction({action:'rollback-list'}).then(value=>{if(live)setPoints(value.items||[])},failure=>{if(live)setError(failure.message)});return()=>{live=false}},[offline,!!available,busy,maintenance?.busy,loginRequired])
    useEffect(()=>{if(!jobId||offline||!available||busy||maintenance.busy||loginRequired)return;let live=true,pending=false,timer;const refresh=async()=>{if(pending)return;pending=true;try{const value=await backupAction({action:'status',job:jobId});if(live){setJob(value.job);if(value.job.status!=='running')clearInterval(timer)}}catch(failure){if(live){setError(failure.message);clearInterval(timer)}}finally{pending=false}};void refresh();timer=setInterval(()=>{void refresh()},800);return()=>{live=false;clearInterval(timer)}},[jobId,offline,!!available,busy,maintenance?.busy,loginRequired])
    useEffect(()=>{setConsent(false);if(!confirmation)return;const before=document.activeElement;dialog.current?.querySelector('input,button')?.focus();return()=>{if(before?.isConnected)before.focus()}},[confirmation])
    const run=async(work,message)=>{setBusy(true);setError('');setNotice('');try{await work();if(message)setNotice(message)}catch(failure){setError(failure.message);if(failure.details?.restarted||failure.code==='backup_restore_failed_rolled_back'){setLoginRequired(true);emit()}}finally{setBusy(false);try{await refreshState()}catch(failure){setStateError(failure.message)}}}
    const remember=id=>{setJobId(id);localStorage.setItem('juscite.backup.jobId',id)}
    const begin=operation=>{void run(async()=>{setPrepared(null);setConfirmation(null);setJob(null);const value=await backupAction({action:operation,...(operation==='export'?(directory?{outputDirectory:directory}:{}):{archivePath:archive,mode:restoreMode})});remember(value.job);setJob({id:value.job,operation,status:'running',target:value.target});if(operation==='prepare')setPrepared({jobId:value.job,archivePath:archive,mode:restoreMode})},operation==='export'?'备份作业已开始，完成后会显示归档位置。':'正在校验归档，尚未写入业务资料。')}
    const chooseDirectory=()=>{void run(async()=>{const value=await backupAction({action:'pick-output-directory'});if(!value.cancelled)setDirectory(value.directory)},'')}
    const chooseArchive=event=>{const selected=event.target.files?.[0];event.target.value='';if(!selected)return;try{const path=window.dsGui.getLocalFilePath(selected);if(!path)throw Error('无法取得本机文件路径，请从桌面文件选择器重新选择。');setArchive(path);setPrepared(null);setConfirmation(null);setError('')}catch(failure){setError(failure.message)}}
    const cancel=()=>{void run(async()=>{await backupAction({action:'cancel',job:jobId});const value=await backupAction({action:'status',job:jobId});setJob(value.job)},'作业取消请求已提交；以实际作业状态为准。')}
    const ready=prepared&&job?.id===prepared.jobId&&job.operation==='prepare'&&job.status==='completed'&&job.result?.ok===true&&job.result.mode===prepared.mode&&archive===prepared.archivePath&&restoreMode===prepared.mode
    const ask=value=>{setConsent(false);setConfirmation(value);setError('')}
    const execute=()=>{if(!consent||!confirmation)return;void run(async()=>{if(typeof window.jusciteEnsureStepUp!=='function')throw Error('身份验证入口尚未就绪，未执行维护。');if(!await window.jusciteEnsureStepUp()){setNotice('已取消身份验证，未执行维护。');return}const target=confirmation;if(target.action==='apply'&&!ready)throw Error('恢复预览已改变，请重新校验并确认。');setConfirmation(null);const pending=backupAction({action:target.action,...(target.action==='apply'?{job:prepared.jobId}:target.action==='rollback'?{path:target.path}:{})});emit();const result=await pending;if(result?.ok!==true||result.restarted!==true)throw Error('维护未回传重启完成确认，请检查本机维护状态。');setPrepared(null);setJob(null);setJobId('');localStorage.removeItem('juscite.backup.jobId');setLoginRequired(true);setNotice('维护已完成，业务服务已重新启动。请重新登录后核对资料。');emit()},'')}
    const button=(text,onClick,extra={})=>h('button',{type:'button',className:'juscite-backup-button',onClick,...extra},text)
    const jobLabels={running:'进行中',completed:'已完成',cancelled:'已取消',failed:'未完成',interrupted:'已中断'}
    const phase=maintenance?.phase||'',pendingRecovery=maintenance?.blocked&&!maintenance?.busy
    const progress=h('section',{className:'juscite-backup-state','aria-label':'本机维护状态',role:'status'},h('strong',null,stateError||maintenanceLabels[phase]||'正在读取本机维护状态…'),maintenance?.busy&&h('p',null,'请等待本机维护完成。停机期间通过桌面维护接口读取进度。'),maintenance?.code&&h('p',{className:'juscite-backup-error'},backupMessages[maintenance.code]||'维护错误代码：'+maintenance.code),maintenance?.blocked&&!maintenance?.busy&&h('p',null,'此处只处理本机维护记录；业务服务保持停止，未请求业务HTTP判断恢复结果。'),button('刷新维护状态',()=>{void run(async()=>{},'')},{disabled:busy}))
    const recover=h('section',{className:'juscite-backup-card','aria-label':'恢复未完成的维护'},h('h2',null,'恢复未完成的维护'),h('p',null,'按本机保留的维护记录完成恢复或回滚，再重新启动业务服务。当前凭据、数据根与已安装来源继续由本机拥有者保留。'),button('检查记录并恢复服务',()=>ask({action:'recover'}),{disabled:!available||!pendingRecovery||busy,className:'juscite-backup-button primary'}))
    const completed=job?.status==='completed',failed=job?.status==='failed'||job?.status==='interrupted'
    return h('main',{className:'juscite-backup-page','aria-label':offline?'本机恢复维护':'备份与恢复'},h('header',null,h('h1',null,offline?'本机恢复维护':'备份与恢复'),h('p',null,offline?'完成本机维护后再继续使用业务页面。':'将业务资料、原件与已纳入的公共配置保存在本机归档。账户口令、模型密钥及独立记忆服务的数据不在此归档内。')),
      progress,error&&h('p',{role:'alert',className:'juscite-backup-error'},error),notice&&h('p',{role:'status',className:'juscite-backup-notice'},notice),loginRequired&&h('p',{className:'juscite-backup-notice'},'请重新登录；服务重启后的业务接口401表示需要新会话。'),
      offline?recover:!loginRequired&&h(React.Fragment,null,h('div',{className:'juscite-backup-columns'},h('section',{className:'juscite-backup-card','aria-label':'导出本机备份'},h('h2',null,'导出本机备份'),h('p',null,'导出完整性清单、原件清单CSV及ZIP64归档。作业完成后才会提供归档位置。'),h('label',null,'输出目录',h('input',{readOnly:true,value:directory,placeholder:'使用已配置的默认备份目录'})),h('div',{className:'juscite-backup-actions'},button('选择输出目录',chooseDirectory,{disabled:!available||working}),button('使用默认目录',()=>setDirectory(''),{disabled:!available||working||!directory}),button('开始导出',()=>begin('export'),{disabled:!available||working,className:'juscite-backup-button primary'}))),
        h('section',{className:'juscite-backup-card','aria-label':'从归档恢复'},h('h2',null,'从归档恢复'),h('input',{ref:file,type:'file',accept:'.zip',hidden:true,'aria-label':'选择本机备份ZIP',onChange:chooseArchive}),h('label',null,'备份归档',h('input',{readOnly:true,value:archive,placeholder:'请选择本机备份ZIP'})),button('浏览备份归档',()=>file.current.click(),{disabled:!available||working}),h('label',null,'恢复方式',h('select',{'aria-label':'恢复方式',value:restoreMode,disabled:working,onChange:event=>{setRestoreMode(event.target.value);setPrepared(null);setConfirmation(null)}},h('option',{value:'merge'},'合并：只补缺失资料'),h('option',{value:'replace'},'替换：先留回滚点再恢复'))),h('p',null,restoreMode==='merge'?'合并保留本机已有记录与原件，只补缺项。':'替换会更新当前业务资料，执行前先创建完整回滚点。'),button('校验并预览',()=>begin('prepare'),{disabled:!available||working||!archive,className:'juscite-backup-button primary'}))),
        job&&h('section',{className:'juscite-backup-card','aria-label':'备份作业'},h('header',{className:'juscite-backup-row'},h('h2',null,(job.operation==='prepare'?'归档校验':'备份导出')+' · '+(jobLabels[job.status]||'状态未确认')),job.status==='running'&&button('取消作业',cancel,{disabled:busy||maintenance?.busy})),failed&&h('p',{role:'alert',className:'juscite-backup-error'},job.status==='interrupted'?'上次作业已中断，请重新导出或重新校验；未执行恢复。':backupMessages[job.code]||'作业未完成，错误代码：'+(job.code||'backup_operation_failed')),completed&&job.operation==='export'&&h(React.Fragment,null,h('p',null,'归档已完成。'+(Number.isInteger(job.result?.files)?' 共 '+job.result.files+' 个归档条目。':'')),h('label',null,'归档位置',h('input',{readOnly:true,value:job.result?.archive||''}))),completed&&job.operation==='prepare'&&h('p',null,ready?'校验通过，可以核对以下预览。':'校验作业已完成；请重新选择并校验归档，以确认当前恢复来源。')),
        ready&&h('section',{className:'juscite-backup-card','aria-label':'恢复预览'},h('h2',null,'恢复预览'),h('p',null,'已校验的归档：'+prepared.archivePath),h('p',null,'执行方式：'+(prepared.mode==='merge'?'合并，只补缺项':'替换，执行前先留回滚点')),h('p',null,'确认后将暂停本机业务服务，保留执行前回滚点，恢复资料并应用可恢复的公共配置，再重新启动。当前凭据、数据根与安装来源不会从归档替换。'),button('核对并准备恢复',()=>ask({action:'apply',archivePath:prepared.archivePath,mode:prepared.mode}),{disabled:working||!available,className:'juscite-backup-button primary'})),
        h('section',{className:'juscite-backup-card','aria-label':'最近回滚点'},h('header',{className:'juscite-backup-row'},h('h2',null,'最近3个回滚点'),button('刷新回滚点',()=>{void run(async()=>setPoints((await backupAction({action:'rollback-list'})).items||[]),'')},{disabled:working||!available})),points.length?points.slice(0,3).map((path,index)=>h('article',{key:path,className:'juscite-backup-point'},h('strong',null,'回滚点 '+(index+1)),h('p',null,path),button('从此点回滚',()=>ask({action:'rollback',path}),{disabled:working||!available}))):h('p',null,'尚无可用回滚点。执行恢复前由维护拥有者创建。'))),
      confirmation&&h('div',{className:'juscite-backup-overlay',onKeyDown:event=>{if(event.key==='Escape'&&!busy)setConfirmation(null);if(event.key==='Tab'){const nodes=[...dialog.current.querySelectorAll('input,button:not([disabled])')],target=event.shiftKey&&document.activeElement===nodes[0]?nodes.at(-1):!event.shiftKey&&document.activeElement===nodes.at(-1)?nodes[0]:null;if(target){event.preventDefault();target.focus()}}}},h('section',{ref:dialog,role:'alertdialog','aria-modal':true,'aria-label':'确认本机恢复',className:'juscite-backup-confirm'},h('h2',null,confirmation.action==='apply'?'确认停机并恢复归档':confirmation.action==='rollback'?'确认回滚当前资料':'确认处理未完成的维护'),h('p',null,confirmation.archivePath||confirmation.path||'按本机持久维护记录完成恢复或回滚。'),confirmation.mode&&h('p',null,'恢复方式：'+(confirmation.mode==='merge'?'只补缺项':'替换当前资料')),h('p',null,'执行期间业务服务暂停；完成后需要重新登录。失败时保留回滚点，未能回滚时保持停机。'),h('label',{className:'juscite-backup-consent'},h('input',{type:'checkbox',checked:consent,onChange:event=>setConsent(event.target.checked)}),'我已核对来源与恢复方式，确认执行本机维护'),h('div',{className:'juscite-backup-actions'},button('暂不执行',()=>setConfirmation(null),{disabled:busy}),button('验证身份并执行',execute,{disabled:!consent||busy,className:'juscite-backup-button primary'})))))
  }
  const backupCss=`.juscite-backup-page{font:inherit;color:var(--ds-text);padding:24px;max-width:1160px;margin:auto}.juscite-backup-page h1{font-size:24px;font-weight:600;margin:0 0 10px}.juscite-backup-page h2{font-size:17px;font-weight:550;margin:0 0 12px}.juscite-backup-page p{font-size:13px;line-height:1.75;color:var(--ds-text-muted);overflow-wrap:anywhere}.juscite-backup-state{padding:16px 0;margin:20px 0;border-top:1px solid var(--ds-border);border-bottom:1px solid var(--ds-border)}.juscite-backup-state strong{display:block;font-size:14px}.juscite-backup-columns{display:grid;grid-template-columns:1fr 1fr;gap:18px}.juscite-backup-card{padding:20px;border:1px solid var(--ds-border);border-radius:8px;background:var(--ds-surface-card);margin-bottom:18px;min-width:0}.juscite-backup-page label{display:flex;flex-direction:column;font-size:12px;gap:8px;margin:14px 0}.juscite-backup-page input,.juscite-backup-page select{font:inherit;color:var(--ds-text);background:var(--ds-surface-card);border:1px solid var(--ds-border);border-radius:6px;padding:8px;min-height:36px;min-width:0;width:100%;box-sizing:border-box}.juscite-backup-actions,.juscite-backup-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.juscite-backup-row{justify-content:space-between}.juscite-backup-button{font:inherit;font-size:13px;color:var(--ds-text);background:var(--ds-surface-card);border:1px solid var(--ds-border);border-radius:6px;padding:7px 11px;min-height:34px;cursor:pointer;margin-top:8px}.juscite-backup-button.primary{background:var(--ds-text);color:var(--ds-surface-card);border-color:var(--ds-text)}.juscite-backup-button:disabled{opacity:.45;cursor:default}.juscite-backup-page .juscite-backup-error{color:var(--ds-danger);padding:10px 0}.juscite-backup-page .juscite-backup-notice{border-left:3px solid var(--ds-text-muted);padding:10px 14px;background:var(--ds-surface-subtle)}.juscite-backup-point{padding:12px 0;border-top:1px solid var(--ds-border)}.juscite-backup-point strong{font-size:13px}.juscite-backup-overlay{position:fixed;inset:0;background:#0005;z-index:60;display:flex;align-items:center;justify-content:center;padding:20px}.juscite-backup-confirm{max-width:600px;max-height:calc(100vh - 40px);overflow:auto;padding:24px;border:1px solid var(--ds-border);border-radius:10px;background:var(--ds-surface-card)}.juscite-backup-page .juscite-backup-consent{flex-direction:row;align-items:center;line-height:1.7}.juscite-backup-consent input{width:16px;min-height:16px;flex-shrink:0}.juscite-backup-page :focus-visible{outline:2px solid var(--ds-text);outline-offset:2px}@media(max-width:760px){.juscite-backup-columns{grid-template-columns:1fr;gap:0}.juscite-backup-page{padding:18px}.juscite-backup-card{padding:16px}.juscite-backup-overlay{padding:12px}.juscite-backup-confirm{padding:18px}}`

  const homePrefix='/v1/dsh/plugin-api/api/'
  async function homeRequest(path,body) {
    const response=await(window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)(homePrefix+path,body===undefined?'GET':'POST',body===undefined?undefined:JSON.stringify(body))
    const value=JSON.parse(response.body)
    if(!response.ok||value.ok===false)throw new Error(value.message||value.error?.message||'业务操作未完成（'+(value.error?.code||value.error||response.status)+'）')
    return value
  }
  const homeMoney=value=>value===undefined||value===null?'—':String(value).replace(/\B(?=(\d{3})+(?!\d))/g,',')
  const homeDays=(date,today)=>Math.round((Date.parse(date+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000)
  const homeRemaining=(date,today)=>{const days=homeDays(date,today);return days<0?'逾期 '+(-days)+' 天':days===0?'今天':'还有 '+days+' 天'}
  function HomeTrend({rows,series,money=false,label}) {
    if(!rows)return h('p',null,'此来源暂不可读取，未用零值补齐趋势。')
    if(!rows.length)return h('p',null,'此日期范围没有已登记数据。')
    const amount=value=>money?BigInt(String(value||'0').replace('.','')):BigInt(value||0)
    const maximum=rows.reduce((max,row)=>series.reduce((m,item)=>amount(row[item.key])>m?amount(row[item.key]):m,max),0n)||1n
    const xy=(row,index,key)=>[36+(rows.length===1?250:index*500/(rows.length-1)),112-Number(amount(row[key])*9000n/maximum)/100]
    return h('figure',{className:'juscite-home-trend','aria-label':label},h('svg',{viewBox:'0 0 572 146',role:'img','aria-label':label},
      [22,67,112].map(y=>h('line',{key:y,x1:36,x2:536,y1:y,y2:y,stroke:'currentColor',opacity:.12})),
      series.map((item,index)=>h('g',{key:item.key},money&&h('polygon',{points:'36,112 '+rows.map((row,i)=>xy(row,i,item.key).join(',')).join(' ')+' 536,112',fill:'currentColor',opacity:.08}),h('polyline',{points:rows.map((row,i)=>xy(row,i,item.key).join(',')).join(' '),fill:'none',stroke:'currentColor',strokeWidth:2,strokeDasharray:index?'5 4':undefined,opacity:index?.45:1}),rows.map((row,i)=>h('circle',{key:i,cx:xy(row,i,item.key)[0],cy:xy(row,i,item.key)[1],r:3,fill:'currentColor'},h('title',null,row.month+' '+item.label+' '+(money?homeMoney(row[item.key])+' 元':row[item.key])))))),
      rows.map((row,i)=>h('text',{key:row.month,x:xy(row,i,series[0].key)[0],y:138,textAnchor:'middle',fill:'currentColor',fontSize:11},row.month.slice(2)))),
      h('figcaption',null,series.map((item,i)=>h('span',{key:item.key},(i?'┄ ':'━ ')+item.label))),
      h('details',null,h('summary',null,'查看精确数值'),h('table',null,h('thead',null,h('tr',null,h('th',null,'月份'),series.map(item=>h('th',{key:item.key},item.label+(money?'（元）':''))))),h('tbody',null,rows.map(row=>h('tr',{key:row.month},h('td',null,row.month),series.map(item=>h('td',{key:item.key},money?homeMoney(row[item.key]):row[item.key]))))))))
  }
  function HomePage({onNavigateApplication}={}) {
    const [snapshot,setSnapshot]=useState(null),[clock,setClock]=useState(new Date()),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[editor,setEditor]=useState(null),[mail,setMail]=useState(null),[confirmed,setConfirmed]=useState(false)
    const dialog=useRef(null),live=useRef(true)
    const refresh=async()=>{try{const value=await homeRequest('juscite-data-provider/dashboard');if(live.current){setSnapshot(value);setError('')}}catch(error){if(live.current)setError(error.message)}}
    useEffect(()=>{live.current=true;void refresh();const polling=setInterval(refresh,30000),ticker=setInterval(()=>setClock(new Date()),1000);window.addEventListener('juscite-business-facts-changed',refresh);window.addEventListener(eventName,refresh);return()=>{live.current=false;clearInterval(polling);clearInterval(ticker);window.removeEventListener('juscite-business-facts-changed',refresh);window.removeEventListener(eventName,refresh)}},[])
    useEffect(()=>{if(!editor&&!mail)return;const previous=document.activeElement;dialog.current?.querySelector('input,button')?.focus();return()=>previous?.isConnected&&previous.focus()},[!!editor,!!mail])
    const sources=snapshot?.sources||{},data=key=>sources[key]?.state==='available'?sources[key].data:null,cases=data('cases'),caseMeta=data('caseMeta'),tasks=data('tasks'),schedule=data('schedule'),finance=data('finance'),rates=data('rates'),profile=data('profile')
    const today=snapshot?.asOf||clock.toLocaleDateString('sv-SE'),navigate=(page,target)=>{if(onNavigateApplication?.(page,target)!==true)setError('目标页面尚未注册，未跳转。')}
    const button=(label,action,props={})=>h('button',{type:'button',className:'juscite-home-button',disabled:busy,onClick:action,...props},label)
    const card=(title,body,extra)=>h('section',{className:'juscite-home-card'},h('header',{className:'juscite-home-row'},h('h2',null,title),extra),body)
    const unknown=key=>h('p',{className:'juscite-home-muted'},sources[key]?.reason||'正在读取业务来源…')
    const stat=(label,value,action,money=false)=>h('button',{type:'button',className:'juscite-home-stat',onClick:action,disabled:value===null||value===undefined},h('span',null,label),h('strong',null,value===null||value===undefined?'—':money?homeMoney(value):value),money&&h('small',null,'元'))
    const emit=()=>window.dispatchEvent(new Event('juscite-business-facts-changed'))
    async function run(action,message){setBusy(true);setError('');setNotice('');try{await action();setNotice(message);emit();await refresh()}catch(error){setError(error.message)}finally{setBusy(false)}}
    async function beginMail(task){await run(async()=>{const value=await homeRequest('juscite-cases/mail/accounts'),accounts=value.accounts.filter(row=>row.status==='active');setConfirmed(false);setMail({task,accounts,account_id:accounts[0]?.id||'',to:'',subject:'待办提醒：'+task.title,text:task.title+(task.due?'\n登记日期：'+task.due:'')+'\n请核对并处理。',draft:null})},'请填写收件人并核对内容。尚未发送邮件。')}
    async function saveDraft(){await run(async()=>{const value=await homeRequest('juscite-cases/mail/drafts/save',{account_id:mail.account_id,to:mail.to,cc:'',bcc:'',subject:mail.subject,text:mail.text,attachments:[],case_id:mail.task.caseId||''});setMail(previous=>({...previous,draft:value.message}));setConfirmed(false)},'草稿已保存在本机。请再次确认收件人和内容后发送。')}
    async function sendMail(){await run(async()=>{const value=await homeRequest('juscite-cases/mail/send',{id:mail.draft.id,expectedRevision:mail.draft.revision,confirm_send:true});setMail(previous=>({...previous,job:value.job}));setConfirmed(false)},'邮件已提交传输，请等待服务器返回结果。')}
    useEffect(()=>{if(!mail?.job||!['queued','running'].includes(mail.job.status))return;let cancelled=false;const timer=setInterval(async()=>{try{const value=await homeRequest('juscite-cases/mail/jobs?id='+encodeURIComponent(mail.job.id));if(cancelled)return;if(['completed','partial','failed','cancelled'].includes(value.job.status)){const result=await homeRequest('juscite-cases/mail/message?id='+encodeURIComponent(mail.draft.id));if(!cancelled)setMail(previous=>({...previous,job:value.job,message:result.message}))}else setMail(previous=>({...previous,job:value.job}))}catch(error){if(!cancelled)setError(error.message)}},1000);return()=>{cancelled=true;clearInterval(timer)}},[mail?.job?.id,mail?.job?.status])
    const changeMail=(key,value)=>{setMail(previous=>({...previous,[key]:value,draft:null}));setConfirmed(false)}
    const field=(label,value,onChange,type='text',props={})=>h('label',null,label,h('input',{type,value:value||'',onChange:event=>onChange(event.target.value),...props}))
    const sectionMissing=Object.entries(sources).filter(([,row])=>row.state!=='available')
    const chartMonths=finance?.months.filter(row=>row.month>=snapshot.fromMonth&&row.month<=today.slice(0,7))
    const week=[...(tasks?.week||[]).map(row=>({...row,kind:'task'})),...(schedule?.week||[]).map(row=>({...row,kind:'deadline'}))].sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id))
    const completion=(label,done,total)=>h('div',{className:'juscite-home-completion'},h('span',null,label),h('strong',null,total?Math.round(done*1000/total)/10+'%':'暂无分母'),h('meter',{min:0,max:total||1,value:done||0,'aria-label':label}),h('small',null,(done??'—')+' / '+(total??'—')))
    const top=(title,rows,key)=>card(title,rows?.length?h('ol',{className:'juscite-home-top'},rows.slice(0,5).map(row=>h('li',{key:row.name},button(row.name,()=>navigate('juscite-cases-workbench',{filters:{[key]:row.name}})),h('strong',null,row.count)))):h('p',null,rows?'尚无已登记分组。':'来源暂不可读取。'),button('完整分析',()=>navigate('juscite-statistics')))
    const hour=clock.getHours(),greeting=hour<6?'夜深了':hour<12?'上午好':hour<18?'下午好':'晚上好'
    return h('main',{className:'juscite-home','aria-label':'工作台首页'},h('header',{className:'juscite-home-header'},h('div',null,h('p',{className:'juscite-home-eyebrow'},'JUSCITE · 工作台'),h('h1',null,greeting+(profile?.name?'，'+profile.name:'')),h('p',null,clock.toLocaleDateString('zh-CN',{year:'numeric',month:'long',day:'numeric',weekday:'long'}),' · ',h('time',{'aria-label':'当前本机时间'},clock.toLocaleTimeString('zh-CN',{hour12:false})))),h('nav',{'aria-label':'首页快捷入口'},button('历年分析',()=>navigate('juscite-statistics',{section:'history'})),button('开庭日历',()=>navigate('hearing-calendar')),button('智能录入建档',()=>navigate('case-intake'),{disabled:true,title:'智能录入人审建档正在接入真实来源，暂不可用'}))),
      error&&h('p',{role:'alert',className:'juscite-home-error'},error),notice&&h('p',{role:'status'},notice),
      h('section',{className:'juscite-home-banner','aria-label':'今日业务概览'},h('div',null,h('h2',null,profile?.firm||'本机法律工作台'),h('p',null,'以当前本地业务记录为准 · '+today),h('div',{className:'juscite-home-banner-counts'},[['在办案件',cases?.cases.byStatus.active],['工作节点',cases?.nodes.open],['登记庭期',schedule?.hearing.total],['今日到期',tasks&&schedule?tasks.totals.today+schedule.deadlines.today:null],['近7日开庭',schedule?.hearing.near7]].map(([label,value])=>h('span',{key:label},label+' ',h('b',null,value??'—'))))),h('div',{className:'juscite-home-lpr'},h('strong',null,'贷款市场报价利率 LPR'),rates?.latest?h(React.Fragment,null,h('p',null,'1年期 '+rates.latest.rates_percent['1y']+'% · 5年期以上 '+rates.latest.rates_percent.over_5y+'%'),h('small',null,'最新已纳入发布日 '+rates.latest.published_on),h('a',{href:rates.latest.source_url,target:'_blank',rel:'noreferrer'},'查看原始来源')):h('p',null,rates?'尚无已纳入数据':'来源暂不可读取'))),
      h('div',{className:'juscite-home-stats four','aria-label':'业务总量'},stat('案件总数',cases?.cases.total,()=>navigate('juscite-cases-workbench')),stat('在办案件',cases?.cases.byStatus.active,()=>navigate('juscite-cases-workbench')),stat('待办任务',tasks?.totals.queued,()=>navigate('butler-tasks')),stat('需关注工作节点',cases?.nodes.attention.total,()=>navigate('juscite-cases-workbench'))),
      h('div',{className:'juscite-home-stats eight','aria-label':'八项业务指标'},stat('待收款（含垫付）',finance?.cards.pending_yuan,()=>navigate('juscite-revenue'),true),stat('逾期法律期限',schedule?.deadlines.overdue,()=>navigate('butler-deadlines')),stat('近7日法律期限',schedule?.deadlines.near7,()=>navigate('butler-deadlines')),stat('近7日开庭',schedule?.hearing.near7,()=>navigate('hearing-calendar')),stat('已结案件',cases?.cases.byStatus.closed,()=>navigate('juscite-cases-workbench')),stat('本月实收',finance?.cards.month_received_yuan,()=>navigate('juscite-revenue'),true),stat('待收费用',finance?.cards.fee_pending_yuan,()=>navigate('juscite-revenue'),true),stat('待回收垫付',finance?.cards.advance_pending_yuan,()=>navigate('juscite-revenue'),true)),
      h('div',{className:'juscite-home-grid'},card('案源漏斗',cases?h(React.Fragment,null,h('div',{className:'juscite-home-funnel'},Object.entries(cases.leads.stage_labels).map(([key,label])=>h('div',{key},h('span',null,label),h('strong',null,cases.leads.stages[key]),h('meter',{min:0,max:cases.leads.denominator||1,value:cases.leads.stages[key],'aria-label':label})))),h('p',null,'登记分母 '+cases.leads.denominator+' · 转化率 '+(cases.leads.conversion_percent===null?'暂无分母':cases.leads.conversion_percent+'%')+' · 逾期跟进 '+cases.leads.overdue),h('small',null,cases.leads.boundary)):unknown('cases'),button('管理案源',()=>navigate('case-leads'))),
      card('近6个月新收与结案',h(React.Fragment,null,h(HomeTrend,{rows:cases?.cases.monthly,series:[{key:'opened',label:'新收'},{key:'closed',label:'结案'}],label:'按已登记收案日和结案日统计'}),h('small',null,'仅使用已登记收案日、结案日；当前登记口径，不是历史快照。'))),
      card('近6个月实收',h(React.Fragment,null,h(HomeTrend,{rows:chartMonths,series:[{key:'received_yuan',label:'实收'}],money:true,label:'实际收款月份趋势'}),h('small',null,'以实际收款日计入，不含垫付回收；无日期记录另列。')),button('收支明细',()=>navigate('juscite-revenue'))),
      card('今日必办',tasks?h(React.Fragment,null,h('p',null,'待办 '+tasks.totals.queued+' 项 · 逾期 '+tasks.totals.overdue+' · 今日 '+tasks.totals.today),tasks.urgent.items.length?h('ul',{className:'juscite-home-tasks'},tasks.urgent.items.map(task=>h('li',{key:task.id},h('input',{type:'checkbox',checked:false,'aria-label':'完成 '+task.title,disabled:busy,onChange:()=>run(()=>homeRequest('juscite-butler/tasks/complete',{id:task.id}),'待办已完成。')}),h('div',null,button(task.title,()=>navigate('butler-tasks',{sourceId:task.id,...(task.caseId?{caseId:task.caseId}:{})})),h('p',null,(task.priority==='high'?'高优先级 · ':task.priority==='low'?'低优先级 · ':'')+task.due+' · '+homeRemaining(task.due,today))),h('div',{className:'juscite-home-task-actions'},button('编辑',()=>setEditor({...task})),button('删除',()=>setEditor({...task,deleting:true})),button('邮件',()=>beginMail(task)))))):h('p',null,'已登记日期内没有未来7日及逾期待办。'),h('small',null,'按日期紧迫程度、优先级显示前8项；范围含逾期、今日与未来7日。'+(tasks.totals.undated?' 另有 '+tasks.totals.undated+' 项待办未登记有效日期。':''))):unknown('tasks'),button('全部待办',()=>navigate('butler-tasks'))),
      card('未来14天开庭',schedule?schedule.hearing.near14.length?h('ul',{className:'juscite-home-agenda'},schedule.hearing.near14.map(row=>h('li',{key:row.id},h('time',null,row.start.replace('T',' ').slice(0,16)),button(row.title,()=>navigate('hearing-calendar',{sourceId:row.id,...(row.caseId?{caseId:row.caseId}:{})})),h('small',null,row.court||'法院未登记')))):h('p',null,'当前时刻起14天内没有计划中或已确认庭期。'):unknown('schedule'),button('开庭日历',()=>navigate('hearing-calendar'))),
      card('本周提醒 · 今日起7日',h(React.Fragment,null,(!tasks||!schedule)&&h('p',null,'部分来源不可读取；以下仅展示已接通来源。'),week.length?h('ul',{className:'juscite-home-agenda'},week.map(row=>h('li',{key:row.kind+row.id},h('time',null,row.date),button(row.title,()=>navigate(row.kind==='task'?'butler-tasks':'butler-deadlines',{sourceId:row.id,...(row.caseId?{caseId:row.caseId}:{})})),h('small',null,row.kind==='task'?'待办':'已登记期限')))):h('p',null,tasks&&schedule?'此范围没有已登记待办或期限。':'已接通来源暂无记录。'),h('small',null,'与今日必办分开：这里不含逾期记录，包含今日和未来7日。'))),
      card('案件结构',cases?h(React.Fragment,null,h('div',{className:'juscite-home-structure'},h('svg',{viewBox:'0 0 120 120',role:'img','aria-label':'案件类型占比'},h('circle',{cx:60,cy:60,r:45,fill:'none',stroke:'currentColor',strokeWidth:14,opacity:.1}),cases.cases.byType.reduce((out,row,index)=>{const share=cases.cases.total?row.count/cases.cases.total:0,offset=out.offset||0;out.items.push(h('circle',{key:row.name,cx:60,cy:60,r:45,fill:'none',stroke:'currentColor',strokeWidth:14,pathLength:100,strokeDasharray:share*100+' '+(100-share*100),strokeDashoffset:-offset*100,opacity:1-index/(cases.cases.byType.length+1),transform:'rotate(-90 60 60)'},h('title',null,(caseMeta?.procedures?.[row.name]||row.name)+' '+row.count)));out.offset=offset+share;return out},{items:[],offset:0}).items),h('ul',null,cases.cases.byType.map(row=>h('li',{key:row.name},(caseMeta?.procedures?.[row.name]||row.name)+' · '+row.count)))),h('div',{className:'juscite-home-ratios'},completion('案件结案',cases.cases.byStatus.closed,cases.cases.total),completion('工作节点完成',cases.nodes.done,cases.nodes.total),tasks?completion('任务完成',tasks.completion.done,tasks.completion.total):h('p',null,'任务完成率来源不可读取')),h('small',null,'归档案件独立保留，不并入已结；已取消任务不计完成率分母。')):unknown('cases')),
      top('我方地位 Top5',cases?.cases.ourRoleTop,'ourRole'),top('法院 Top5',cases?.cases.courtTop,'court')),
      h('details',{className:'juscite-home-sources'},h('summary',null,'数据口径与来源状态'+(sectionMissing.length?' · '+sectionMissing.length+' 项未接通':'')),h('p',null,'所有指标即时读取原业务拥有者，不保存统计快照。工作节点是办案清单，不能当作法定期限。法律期限仅计已登记或人工复核的期限。'),Object.entries(sources).map(([key,row])=>h('p',{key},({caseMeta:'案件分类名称',cases:'案件与案源',tasks:'律师待办',schedule:'期限与庭期',finance:'费用与收款',rates:'利率',profile:'我的资料'})[key]+'：'+(row.state==='available'?'已接通':row.reason))),cases&&h('p',null,'案件缺收案日 '+cases.partial.cases.missingOpenedOn+'，无效收案日 '+cases.partial.cases.invalidOpenedOn+'；缺结案日 '+cases.partial.cases.missingClosedOn+'，无效结案日 '+cases.partial.cases.invalidClosedOn+'；缺法院 '+cases.partial.cases.missingCourt+'、我方地位 '+cases.partial.cases.missingOurRole+'、类型 '+cases.partial.cases.missingCaseType+'；未知状态 '+cases.partial.cases.unknownStatus+'。工作节点缺日期 '+cases.partial.nodes.missingDueDate+'，无效日期 '+cases.partial.nodes.invalidDueDate+'。案源缺跟进日 '+cases.partial.leads.missingNextFollowUp+'。'),finance&&h('p',null,'财务无日期记录 '+finance.undated_count+'。'+finance.boundary),schedule&&h('p',null,schedule.boundary+' 未分类历史日程 '+schedule.excludedLegacyScheduleDates+' 项。'),button('刷新全部来源',refresh)),
      (editor||mail)&&h('div',{className:'juscite-home-overlay',onKeyDown:event=>{if(event.key==='Escape'&&!busy){setEditor(null);setMail(null)}if(event.key==='Tab'){const nodes=[...dialog.current.querySelectorAll('input:not([disabled]),select:not([disabled]),textarea:not([disabled]),button:not([disabled])')],target=event.shiftKey&&document.activeElement===nodes[0]?nodes.at(-1):!event.shiftKey&&document.activeElement===nodes.at(-1)?nodes[0]:null;if(target){event.preventDefault();target.focus()}}}},h('section',{ref:dialog,className:'juscite-home-dialog',role:'dialog','aria-modal':true,'aria-label':editor?(editor.deleting?'确认删除待办':'编辑待办'):'待办邮件'},
        editor?h('form',{onSubmit:event=>{event.preventDefault();void run(async()=>{await homeRequest('juscite-butler/tasks/'+(editor.deleting?'delete':'update'),editor.deleting?{id:editor.id}:{id:editor.id,title:editor.title,due:editor.due||'',caseId:editor.caseId||'',priority:editor.priority});setEditor(null)},editor.deleting?'待办已删除或取消，派生来源不会因重试复活。':'待办已更新。')}},h('h2',null,editor.deleting?'确认删除待办':'编辑待办'),editor.deleting?h('p',null,'确认删除“'+editor.title+'”？来源派生任务保留取消记录。'):h(React.Fragment,null,field('待办标题',editor.title,value=>setEditor({...editor,title:value}),'text',{required:true}),field('日期（未确定可留空）',editor.due,value=>setEditor({...editor,due:value}),'date'),h('label',null,'优先级',h('select',{value:editor.priority,onChange:event=>setEditor({...editor,priority:event.target.value})},[['high','高'],['normal','普通'],['low','低']].map(([value,label])=>h('option',{key:value,value},label))))),h('button',{type:'submit',className:'juscite-home-button',disabled:busy},editor.deleting?'确认删除':'保存待办')):
        h(React.Fragment,null,h('h2',null,'待办邮件'),h('p',null,'先在本机保存草稿，再明确确认发送。不猜测收件地址。'),!mail.accounts.length?h('p',null,'尚无启用的邮件账户。请先在邮件页配置。'):h(React.Fragment,null,h('form',{onSubmit:event=>{event.preventDefault();void saveDraft()}},h('label',null,'发件账户',h('select',{value:mail.account_id,disabled:!!mail.job,onChange:event=>changeMail('account_id',event.target.value)},mail.accounts.map(row=>h('option',{key:row.id,value:row.id},row.label+' <'+row.address+'>')))),field('收件人',mail.to,value=>changeMail('to',value),'email',{required:true,disabled:!!mail.job}),field('主题',mail.subject,value=>changeMail('subject',value),'text',{required:true,disabled:!!mail.job}),h('label',null,'邮件正文',h('textarea',{value:mail.text,required:true,disabled:!!mail.job,onChange:event=>changeMail('text',event.target.value),rows:5})),h('button',{type:'submit',className:'juscite-home-button',disabled:busy||!!mail.job},mail.draft?'更新本机草稿':'保存本机草稿')),mail.draft&&!mail.job&&h(React.Fragment,null,h('label',{className:'juscite-home-consent'},h('input',{type:'checkbox',checked:confirmed,onChange:event=>setConfirmed(event.target.checked)}),'我已核对发件账户、收件人和正文，确认发送'),button('确认发送邮件',sendMail,{disabled:busy||!confirmed}))),mail.job&&h('p',{role:'status'},'传输作业：'+({running:'处理中',queued:'等待处理',completed:'处理完成',partial:'部分完成',failed:'失败',cancelled:'已取消'})[mail.job.status]+(mail.job.error_code?'（'+mail.job.error_code+'）':'')),mail.message&&h('p',{role:'status'},'邮件状态：'+mail.message.status+'。SMTP接纳仅表示服务器接受，实际送达与阅读情况未知。'),button('打开邮件页',()=>navigate('case-mail',mail.message?{sourceId:mail.message.id}:undefined))),button('关闭',()=>{setEditor(null);setMail(null)},{disabled:busy}))))
  }
  const homeCss=`.juscite-home{max-width:1440px;margin:auto;padding:30px;color:var(--ds-text);font:inherit}.juscite-home h1{font-size:28px;font-weight:600;margin:6px 0}.juscite-home h2{font-size:16px;font-weight:600;margin:0}.juscite-home p{font-size:13px;line-height:1.7;margin:8px 0}.juscite-home small{font-size:12px;color:var(--ds-text-muted);line-height:1.7}.juscite-home-header,.juscite-home-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.juscite-home-header{margin-bottom:24px}.juscite-home-eyebrow{font-size:11px!important;letter-spacing:2px;color:var(--ds-text-muted)}.juscite-home-header nav{display:flex;gap:8px;flex-wrap:wrap}.juscite-home-button{font:inherit;font-size:12px;color:inherit;background:transparent;border:1px solid var(--ds-border);border-radius:5px;padding:7px 11px;min-height:32px;cursor:pointer}.juscite-home button:disabled{opacity:.45;cursor:default}.juscite-home :focus-visible{outline:2px solid var(--ds-text);outline-offset:3px}.juscite-home-banner{display:flex;justify-content:space-between;gap:20px;padding:24px;background:#242426;color:#fafafa;border-radius:8px}.juscite-home-banner p,.juscite-home-banner small{color:#c9c9cb}.juscite-home-banner-counts{display:flex;gap:16px;flex-wrap:wrap;margin-top:16px;font-size:12px;color:#c9c9cb}.juscite-home-banner-counts b{color:#fff;font-size:17px}.juscite-home-lpr{border-left:1px solid #555;padding-left:24px;min-width:240px;font-size:12px}.juscite-home-lpr a{display:block;color:inherit;margin-top:6px}.juscite-home-stats{display:grid;gap:12px;margin:16px 0}.juscite-home-stats.four{grid-template-columns:repeat(4,minmax(0,1fr))}.juscite-home-stats.eight{grid-template-columns:repeat(8,minmax(0,1fr));margin-bottom:24px}.juscite-home-stat{display:flex;flex-direction:column;text-align:left;gap:10px;min-width:0;border:1px solid var(--ds-border);border-radius:6px;background:var(--ds-surface-card);color:inherit;padding:16px;cursor:pointer}.juscite-home-stat span{font-size:12px;color:var(--ds-text-muted)}.juscite-home-stat strong{font-size:24px;font-weight:600;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}.juscite-home-stats.eight strong{font-size:18px}.juscite-home-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}.juscite-home-card{padding:20px;border:1px solid var(--ds-border);border-radius:7px;background:var(--ds-surface-card);min-width:0}.juscite-home-card>header{margin-bottom:14px}.juscite-home-funnel{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}.juscite-home-funnel div{display:flex;flex-direction:column;gap:8px;font-size:12px}.juscite-home-funnel strong{font-size:24px}.juscite-home meter{width:100%;height:6px;accent-color:#666}.juscite-home meter::-webkit-meter-optimum-value{background:#666}.juscite-home meter::-moz-meter-bar{background:#666}.juscite-home-trend{margin:0}.juscite-home-trend svg{width:100%;height:auto;display:block}.juscite-home-trend figcaption{display:flex;gap:20px;font-size:12px;margin-bottom:10px}.juscite-home details{font-size:12px;margin-top:12px}.juscite-home summary{cursor:pointer}.juscite-home table{width:100%;text-align:right;border-collapse:collapse;margin:12px 0}.juscite-home td,.juscite-home th{padding:7px;border-bottom:1px solid var(--ds-border)}.juscite-home-tasks,.juscite-home-agenda,.juscite-home-top{list-style:none;padding:0;margin:0}.juscite-home-tasks li{display:flex;gap:10px;align-items:flex-start;padding:12px 0;border-bottom:1px solid var(--ds-border)}.juscite-home-tasks input{margin-top:10px;width:16px;height:16px;flex-shrink:0}.juscite-home-tasks li>div:nth-child(2){flex:1;min-width:0}.juscite-home-tasks li>div:nth-child(2)>button{font-size:14px;text-align:left;border:0;padding:3px 0;word-break:break-word}.juscite-home-tasks li p{font-size:11px;color:var(--ds-text-muted);margin-bottom:0}.juscite-home-task-actions{display:flex;gap:5px;flex-wrap:wrap}.juscite-home-task-actions button{padding:5px 7px}.juscite-home-agenda li{display:grid;grid-template-columns:130px 1fr;align-items:center;gap:8px;padding:10px 0;border-bottom:1px solid var(--ds-border);font-size:12px}.juscite-home-agenda button{text-align:left;border:0;padding:4px 0;overflow-wrap:anywhere}.juscite-home-agenda small{grid-column:2}.juscite-home-structure{display:flex;align-items:center;gap:20px}.juscite-home-structure svg{width:130px;flex-shrink:0}.juscite-home-structure ul{padding-left:16px;font-size:12px;line-height:2}.juscite-home-ratios{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin:20px 0}.juscite-home-completion{display:flex;flex-direction:column;gap:8px;font-size:12px}.juscite-home-completion strong{font-size:18px}.juscite-home-top li{display:flex;justify-content:space-between;gap:12px;align-items:center;padding:10px 0;border-bottom:1px solid var(--ds-border)}.juscite-home-top button{text-align:left;border:0;padding:3px 0;overflow-wrap:anywhere}.juscite-home-top strong{font-size:16px}.juscite-home-sources{padding:18px 0;color:var(--ds-text-muted)}.juscite-home-error{color:var(--ds-danger)}.juscite-home-overlay{position:fixed;inset:0;background:#0005;z-index:70;display:grid;place-items:center;padding:20px}.juscite-home-dialog{width:min(560px,100%);max-height:90vh;overflow:auto;background:var(--ds-surface-card);padding:24px;border-radius:8px;border:1px solid var(--ds-border)}.juscite-home-dialog label{display:flex;flex-direction:column;gap:7px;font-size:12px;margin:14px 0}.juscite-home-dialog input,.juscite-home-dialog select,.juscite-home-dialog textarea{font:inherit;color:inherit;background:var(--ds-surface-card);padding:9px;border:1px solid var(--ds-border);border-radius:5px;min-width:0;width:100%}.juscite-home-dialog .juscite-home-consent{flex-direction:row;align-items:center;line-height:1.6}.juscite-home-consent input{width:16px;flex-shrink:0}.juscite-home-dialog button{margin-right:8px;margin-top:8px}@media(max-width:1100px){.juscite-home-stats.eight{grid-template-columns:repeat(4,minmax(0,1fr))}.juscite-home-task-actions{max-width:75px}}@media(max-width:720px){.juscite-home{padding:18px}.juscite-home-grid{grid-template-columns:1fr}.juscite-home-stats.four,.juscite-home-stats.eight{grid-template-columns:repeat(2,minmax(0,1fr))}.juscite-home-banner{flex-direction:column}.juscite-home-lpr{border-left:0;border-top:1px solid #555;padding:16px 0 0;min-width:0}.juscite-home-header h1{font-size:24px}.juscite-home-agenda li{grid-template-columns:110px 1fr}.juscite-home-card{padding:16px}.juscite-home-funnel{gap:8px}.juscite-home-ratios{gap:10px}.juscite-home-stat{padding:14px}.juscite-home-dialog{padding:18px}}`
  return { name: 'juscite-workspace-client', inject: ['slots'], apply(ctx) {
    ctx.effect(() => { const style = document.createElement('style'); style.textContent = privacyCss+backupCss+homeCss; document.head.append(style); return () => style.remove() })
    ctx.slots.register({ name: 'application.toolbar', id: 'juscite-privacy-control', scope: 'application', order: 0 }, props => h(PrivacyBadge, props))
    ctx.slots.register({ name: 'sidebar.pages', key: 'workspace-privacy', id: 'workspace-privacy', scope: 'application', category: 'materials', label: '本机隐私与脱敏', order: 5 }, () => h(PrivacyPage))
    ctx.slots.register({name:'sidebar.pages',key:'workspace-home',id:'workspace-home',scope:'application',category:'desktop',label:'工作台首页',order:-10},props=>h(HomePage,props))
    ctx.slots.register({name:'sidebar.pages',key:'workspace-backup',id:'workspace-backup',scope:'application',category:'desktop',settingsTab:true,label:'备份与恢复',order:30},props=>h(BackupPage,props))
    ctx.slots.register({ name: 'sidebar.pages', key: 'juscite-workspace-profile', id: 'juscite-workspace-profile', scope: 'application', category: 'desktop', settingsTab: true, accessGate: true, label: '我的资料', order: 0 }, props => props.mode === 'stepup' ? h(AccessPanel, { initialStepUp: true, onVerified: props.onVerified }) : props.mode === 'access' ? h(AccessPanel) : h(Profile))
    ctx.slots.register({ name: 'sidebar.identity', id: 'juscite-workspace-identity', scope: 'application', order: 0 }, () => h(Identity))
  } }
} })
