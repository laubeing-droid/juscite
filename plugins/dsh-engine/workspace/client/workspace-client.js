import { BrowserControls } from './browser-controls.js'
import {SecurityEvents} from './security-forensics.js'
import { SharingPanel } from './SharingPanel.js'
import { PublicUploadPage } from './public-upload.js'
import { FinanceSortPage, ReportsPage } from './finance-pages.js'
import { FileOrganizerPage } from './file-organizer.js'
import { ConnectorSettings } from './connectors.js'
import { IntegrationsPage } from './integrations-client.js'
/* Business settings remain in the existing workspace plugin. */
import { StrictText, McpSettings, QuotePage } from './governance.js'
import { MaterialPanel } from './context-tabs.js'
import { TaskFile } from './task-file.js'
import { SessionLibrary } from './session-library.js'
import { ComposerActivity, DraftList } from './composer.js'
import { registerVideoPage } from './video-client.js'
import { ConversationBranches } from './ConversationBranches.tsx'
import { ConversationExportDialog } from './components/ConversationExportDialog.js'
/* P05-W16：法规深研页（A0307 界面；四开关/质量门缺口/replace 流式修正就绪）。 */
import { registerResearchPage,registerResearchWorkPage,LawReviewPanel,ProvisionalStream,DurableResearch } from './research-client.js'
import {IntakeUploads} from './intake-uploads.js'
/* P01-W61：语音输入族（A1045）与电子数据只读查看器（U0366）。组件源见各文件来源头。 */
import { DataViewer } from './electronic-data-viewer.tsx'
import { installVoiceLifecycle } from './voice.js'
import { VoiceInput } from './voice/VoiceInput.tsx'
import { MicrophonePicker } from './voice/MicrophonePicker.tsx'
import { Recording } from './voice/audio.ts'
import {PRIVILEGE_PREFLIGHT_FACTORS,PRIVILEGE_PREFLIGHT_LEVELS,PRIVILEGE_PREFLIGHT_TARGETS,PRIVILEGE_PREFLIGHT_TERM_SOURCES,gradePrivilegePreflight,preflightFormSnapshot,backfillDiffColumns,composeAdoptedDraft} from './privilege-preflight.js'
import { attachMentionPicker } from '../mentions-client.js'
  const React = require('react'), h = React.createElement
  const { useState, useEffect, useRef, useCallback } = React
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
    access_sms_required: '请输入短信验证码完成登录。', access_sms_unavailable: '短信通道未配置，请使用动态验证码或密保问题。',
    access_otp_invalid: '验证码不正确或已使用。', access_otp_expired: '验证码已过期，请重新获取。',
    access_otp_resend_too_early: '发送过于频繁，请稍后再试。', access_sms_phone_invalid: '手机号码格式不正确，请检查后重试。',
    access_sms_phone_mismatch: '手机号码与发送挑战时不一致，请重新获取验证码。', access_sms_send_failed: '短信发送未完成，请稍后重试。',
  }
  /* P13-W112（K0218）：统一 401 处理——受保护请求命中 access_login_required 时在
     抛错前广播一次 juscite:access-expired（带 message）；各页经
     installAccessExpiredListener 注册，收到即停本页业务请求并显示过期横条。
     503 类（服务/存储/凭据保管不可用）不是会话失效：不广播、不清登录态，
     页面按「暂不可用，请稍后重试」提示。 */
  const accessExpiredEvent = 'juscite:access-expired'
  const accessServiceUnavailableCodes = ['access_service_closed', 'access_storage_unavailable', 'access_keychain_unavailable']
  async function access(action, body) {
    const r = await window.dsGui.runtimeRequest(accessPrefix + action, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(r.body)
    if (!r.ok || value.ok === false) {
      const error = Object.assign(new Error(accessErrors[value.error] || value.message || '操作未完成（' + (value.error || r.status) + '），请核对输入或稍后重试。'), { code: value.error, status: r.status })
      if (value.error === 'access_login_required') window.dispatchEvent(new CustomEvent(accessExpiredEvent, { detail: { message: error.message } }))
      throw error
    }
    return value
  }
  function installAccessExpiredListener(onExpired) {
    const listener = event => onExpired(event.detail?.message || accessErrors.access_login_required)
    window.addEventListener(accessExpiredEvent, listener)
    return () => window.removeEventListener(accessExpiredEvent, listener)
  }
  function AccessPanel({ initialStepUp = false, onVerified } = {}) {
    const [state, setState] = useState(null), [view, setView] = useState(initialStepUp ? 'stepup' : 'summary'), [tab, setTab] = useState('password')
    const [form, setForm] = useState({}), [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [codes, setCodes] = useState(null)
    const [binding, setBinding] = useState(null), [challenge, setChallenge] = useState(null), [showPassword, setShowPassword] = useState(false)
    const [smsLogin, setSmsLogin] = useState(null)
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
        // P14-W01（A0456）：登录口令通过后若绑定短信验证，服务端返回 smsRequired+challengeId，
        // 切到短信验证码输入视图；sms-verify 通过才建会话。
        if (action === 'login' && value.smsRequired) { setSmsLogin({ challengeId: value.challengeId }); setNotice(accessErrors.access_sms_required); setForm({}); return value }
        if (action === 'sms-verify') setSmsLogin(null)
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
    else if (state?.enabled && !state.authenticated) body = smsLogin ? h(React.Fragment, null,
      submit(() => run('sms-verify', { challengeId: smsLogin.challengeId, smsCode: form.smsCode || '' }, { done: false }), h(React.Fragment, null,
        h('p', { style: { marginTop: 12 } }, '验证码已发送到绑定手机，10 分钟内有效。'), field('smsCode', '短信验证码', 'text', true))),
      button('返回口令登录', () => { setSmsLogin(null); setNotice(''); setForm({}) }))
      : h(React.Fragment, null,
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
      h('div', { role: 'tablist', 'aria-label': '账户安全分类', style: { display: 'flex', flexWrap: 'wrap' } }, [['password', '登录口令'], ['username', '用户名'], ['questions', '密保找回'], ['totp', '二次验证'], ['sms', '短信验证'], ['policy', '找回策略']].map(([key, label]) => button(label, () => { setTab(key); setForm({}); setNotice('') }, { key, role: 'tab', 'aria-selected': key === tab }))),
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
      tab === 'sms' && h('div', null, h('p', { style: { marginTop: 12 } }, state.smsMfaEnabled ? '已绑定短信验证（尾号 ' + state.smsPhone + '）。登录需在口令之外输入短信验证码。' : '尚未绑定。绑定后登录需输入短信验证码作为第二步；须已配置本机短信通道。'),
        credentials(),
        state.smsMfaEnabled ? button('停用短信验证', () => run('sms-disable', {}, { elevate: true }))
          : h(React.Fragment, null, field('phone', '手机号码', 'text', true),
            button('发送挑战', () => run('sms-setup', { phone: (form.phone || '').trim() }, { elevate: true, done: false })),
            field('smsCode', '短信验证码', 'text', true),
            button('确认绑定', () => run('sms-setup-confirm', { phone: (form.phone || '').trim(), smsCode: form.smsCode || '' }, { elevate: true })))),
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
        state.stepUp&&(state.teamRole?['admin','owner'].includes(state.teamRole):state.localOwner)&&h(SecurityEvents,{request:homeRequest,expiresAt:state.stepUpExpiresAt,key:state.stepUpExpiresAt}),
        button('账户与安全', () => { setView('account'); setForm({}) }), button('重新验证敏感操作', () => { setView('stepup'); setForm({}) }), button('退出登录', () => run('logout', {}))),
      view === 'setup' || view === 'recover' ? button('返回', () => { setView('summary'); setForm({}); setChallenge(null) }) : null,
      view !== 'summary' && view !== 'account' && h('label', { style: { display: 'block', marginTop: 12 } }, h('input', { type: 'checkbox', checked: showPassword, onChange: e => setShowPassword(e.target.checked) }), ' 显示本次输入的口令'))
  }
  function CommandPermissions() {
    const [state, setState] = useState(null)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const [wsl,setWsl]=useState(null)
    const refresh = async (id,action,body) => {
      setBusy(true)
      setError('')
      try {
        if (id) await homeRequest('juscite-workspace/commands/revoke', { id })
        if (action==='distributions') setWsl(await homeRequest('juscite-workspace/commands/distributions'))
        else if (action) await homeRequest('juscite-workspace/commands/'+action,body)
        setState(await homeRequest('juscite-workspace/commands/status'))
      } catch (e) {
        setError(e.message)
      } finally {
        setBusy(false)
      }
    }
    useEffect(() => { void refresh() }, [])
    const button = (label, id, action, body) => h('button', { type: 'button', disabled: busy, onClick: () => refresh(id,action,body) }, label)
    return h('section', { 'aria-label': '命令与目录授权', style: { marginTop: 24 } },
      h('h2', null, '命令与代码执行'),
      h('p',null,'命令或代码等待确认时，点击刷新授权记录并核对完整参数，90 秒内未确认将拒绝。'),
      state && h('p', null, state.sandbox==='ready'?'沙箱服务已就绪，按授权目录执行。':'沙箱未就绪，请检查受信安装目录和服务后刷新。文书功能仍可使用。'),
      state && h('div',null,
        h('label',null,'本次运行权限 ',h('select',{disabled:busy||state.strictSelection,value:state.permissionMode,
          onChange:e=>refresh(null,'settings',{permissionMode:e.target.value,codeEnabled:false})},
          [['read_only','只读'],['manual_approval','逐项审批'],['policy_approval','策略审批'],['full_access','完整权限']].map(([value,title])=>h('option',{key:value,value},title)))),
        h('p',null,'审批方式 '+state.approval+' · 请求范围 '+state.execution+'。目录写权仅当前回合有效。宿主维护仅限逐次批准的白名单查询。'),
        h('label',null,h('input',{type:'checkbox',checked:state.codeEnabled,disabled:busy||state.strictSelection||state.permissionMode==='read_only',
          onChange:e=>refresh(null,'settings',{permissionMode:state.permissionMode,codeEnabled:e.target.checked})}),'允许本机 Python 计算（用户权限，可访问本机文件，逐次确认）'),
        h('p',null,'最近计算 '+state.latest+' · 远程内核未配置。切换权限或重启后请重新确认。'),
        state.pending.map(item=>h('article',{key:item.id},h('strong',null,item.tool+' · '+(item.threadId||'单次计算')),
          h('pre',{style:{whiteSpace:'pre-wrap'}},JSON.stringify(item.args,null,2)),
          button('仅批准本次',null,'decision',{id:item.id,allow:true}),button('拒绝',null,'decision',{id:item.id,allow:false}))),
        button('读取 WSL 发行版',null,'distributions'),
        wsl&&h('p',null,wsl.names.length?wsl.names.join('、')+' · 仅 WSL 案卷可用，属于宿主执行。':wsl.state)),
      error && h('p', { role: 'alert' }, error),
      state && (state.grants.length ? h('ul', null, state.grants.map(g => h('li', { key: g.id },
        h('span', { style: { overflowWrap: 'anywhere' } }, g.caseId + ' · ' + g.access + ' · ' + g.path + ' · ' + new Date(g.authorizedAt).toLocaleString() + ' '),
        button('撤销', g.id)))) : h('p', null, '暂无目录授权记录。')),
      button('刷新授权记录'))
  }

  function ImageSettings() {
    const [endpoint,setEndpoint]=useState(''),[model,setModel]=useState(''),[message,warn]=useState(''),[busy,lock]=useState(false)
    const key=useRef(null)
    async function update(action) {
      lock(true);warn('')
      try{
        const payload={action,endpoint,model}
        if(action==='save')payload.token=key.current.value
        key.current.value=''
        const r=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-workspace/images/settings',action?'POST':'GET',action?JSON.stringify(payload):undefined)
        if(!r.ok)throw Error('图像服务配置不可用，请核对权限、HTTPS 地址和凭据。')
        const result=JSON.parse(r.body)
        setEndpoint(result.endpoint||'');setModel(result.model||'')
        warn(result.configured?'已配置。请到会话详情核准本次提示词。':'未配置')
      }catch(e){warn('图像服务配置不可用，请核对权限、HTTPS 地址和凭据。')}finally{lock(false)}
    }
    return h('details',{onToggle:e=>{if(e.currentTarget.open)void update()}},
      h('summary',null,'图像生成服务'),
      h('p',null,'仅支持返回 Base64 图片的兼容服务。更换地址须重新填写密钥。'),
      h('fieldset',{disabled:busy},
        h('input',{value:endpoint,placeholder:'HTTPS …/images/generations',onChange:e=>setEndpoint(e.target.value)}),
        h('input',{value:model,placeholder:'图像模型',onChange:e=>setModel(e.target.value)}),
        h('input',{ref:key,type:'password',autoComplete:'off',placeholder:'API 密钥'}),
        h('button',{type:'button',onClick:()=>update('save')},'保存服务'),
        h('button',{type:'button',onClick:()=>update('clear')},'清除配置及凭据')),
      h('p',{role:'status'},message))
  }
  function Profile({ onSelectThread } = {}) {
    const [saved, setSaved] = useState(null), [draft, setDraft] = useState(null), [busy, setBusy] = useState(true), [notice, setNotice] = useState('')
    const avatarPicker = useRef(null)
    useEffect(() => { let live = true; request().then(value => { if (live) setSaved(value) }).catch(error => { if (live) setNotice(error.message) }).finally(() => { if (live) setBusy(false) }); return () => { live = false } }, [])
    async function save(event) {
      event.preventDefault(); setBusy(true); setNotice('')
      try { const value = await request(draft); setSaved(value); setDraft(null); setNotice('资料已保存'); window.dispatchEvent(new CustomEvent(eventName, { detail: value })) }
      catch (error) { setNotice(error.message) } finally { setBusy(false) }
    }
    /* P13-W16（K0139）：头像更换走文件选择＋与 parseProfileImageDataUrl 同约束
       的前置校验，随「保存资料」一并提交；删除＝draft.avatar=null。保存失败不改
       saved，旧头像照常显示。 */
    const pickAvatar = event => {
      const file = event.target.files?.[0]; event.target.value = ''
      if (!file) return
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 524288) { setNotice('头像须为 512KiB 内的 PNG/JPEG/WebP'); return }
      const reader = new FileReader()
      reader.onload = () => { setDraft(previous => ({ ...(previous || p), avatar: String(reader.result) })); setNotice('') }
      reader.onerror = () => setNotice('头像文件读取未完成，请重试')
      reader.readAsDataURL(file)
    }
    const p = saved?.profile
    const removeAvatar = () => setDraft(previous => ({ ...(previous || p), avatar: null }))
    return h('section', { 'data-professional-profile': '', style: { color: 'var(--ds-text)' } },
      h('h2', { style: { fontSize: 22, fontWeight: 600, marginBottom: 20 } }, '我的资料'),
      h(McpSettings,{request:homeRequest}),
      notice && h('p', { role: 'status', style: { margin: '12px 0' } }, notice),
      !p ? h('p', null, busy ? '正在读取资料…' : '资料读取失败，请重新打开设置') : h(React.Fragment, null,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 16, padding: 20, border: '1px solid var(--ds-border)', borderRadius: 8 } },
          saved.avatar
            ? h('img', { src: saved.avatar, alt: '头像', 'data-profile-avatar': 'set', style: { width: 52, height: 52, borderRadius: '50%', objectFit: 'cover', background: 'var(--ds-surface-subtle)', border: '1px solid var(--ds-border)' } })
            : h('span', { 'aria-hidden': true, 'data-profile-avatar': 'initial', style: { fontSize: 28, padding: 12, background: 'var(--ds-surface-subtle)', borderRadius: '50%' } }, p.name.slice(0, 1) || '律'),
          h('div', { style: { flex: 1 } }, h('strong', null, p.name || '尚未填写姓名'), ' · ', p.role,
            !saved.complete && h('span', { style: { marginLeft: 10, color: 'var(--ds-warning)' } }, '资料未补全'),
            h('p', { style: { color: 'var(--ds-text-muted)', marginTop: 6 } }, [p.firm, p.city, p.license].filter(Boolean).join(' · ') || '填写后用于侧栏身份、文书落款及模板占位')),
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
            h('button', { type: 'button', style: control, disabled: busy, onClick: () => avatarPicker.current?.click() }, '更换头像'),
            saved.avatar && h('button', { type: 'button', style: control, disabled: busy, onClick: removeAvatar }, '删除头像'),
            h('button', { type: 'button', style: control, disabled: busy, onClick: () => setDraft({ ...p, avatar: saved.avatar || null }) }, '编辑资料')),
          h('input', { ref: avatarPicker, type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, 'aria-label': '选择头像文件', onChange: pickAvatar })),
        draft && h('form', { onSubmit: save, style: { marginTop: 24 } },
          h('h3', { style: { fontSize: 18, marginBottom: 12 } }, '编辑我的资料'),
          h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 16 } },
            Object.keys(labels).map(key => h('label', { key, style: { display: 'flex', flexDirection: 'column', gap: 6 } },
              key === 'license' ? (draft.role === '执业律师' ? '执业证号' : draft.role === '实习律师' ? '实习证号' : '工作证号') : labels[key],
              key === 'role' ? h('select', { 'aria-label': labels[key], value: draft[key], style: control, onChange: e => setDraft({ ...draft, [key]: e.target.value }) }, saved.roles.map(role => h('option', { key: role }, role)))
                : h('input', { 'aria-label': key === 'license' ? (draft.role === '执业律师' ? '执业证号' : draft.role === '实习律师' ? '实习证号' : '工作证号') : labels[key], value: draft[key], style: control, type: key === 'email' ? 'email' : 'text', onChange: e => setDraft({ ...draft, [key]: e.target.value }) })))),
          h('p', { style: { marginTop: 16, color: 'var(--ds-text-muted)' } }, '身份决定称谓与证号标签。资料保存在本机；文书生成使用最新资料，可在具体文书中明确覆盖。头像随本次保存一并提交；保存未完成时保留原头像。'),
          h('div', { style: { display: 'flex', gap: 8, marginTop: 16 } }, h('button', { type: 'submit', disabled: busy, style: control }, busy ? '正在保存…' : '保存资料'),
            h('button', { type: 'button', disabled: busy, style: control, onClick: () => setDraft(null) }, '取消')))),
      h(LegacyProfileImport, { onImported: value => { setSaved(value); window.dispatchEvent(new CustomEvent(eventName, { detail: value })) } }),
      h(DisplayPreferences), h(ImageSettings), h(WebSearchPanel), h(UsageAnalyticsPanel, { onSelectThread }), h(ModelRolesPanel), h(ProviderManagementPanel), h(ServiceStatusPanel), h(UsageQuotaPanel), h(CommandPermissions), h(AccessPanel), h(TeamPanel), h(ExternalIdentityPanel), h(ResourceOtpPanel), h(MultiProfileCard), h(OrganizationsPanel), h(OrgBrandCard))
  }
  function TeamPanel() {
    const [data,setData]=useState(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
    const [plan,setPlan]=useState(null),[history,setHistory]=useState([])
    const [once,setOnce]=useState(''),[audit,setAudit]=useState([]),[models,setModels]=useState([])
    const [target,setTarget]=useState({kind:'case',resourceId:''}),[acl,setAcl]=useState(null)
    const call=(path,body)=>homeRequest('juscite-workspace/team/'+path,body)
    async function reload(){
      const status=await access('status')
      if(!status.authenticated){setHistory([]);setPlan(null);setData(null);setOnce('');setAudit([]);return}
      const prefs=await call('prefs').catch(error=>{
        if(error.code==='team_not_configured'||error.payload?.error?.code==='team_not_configured')return null
        throw error
      })
      if(!prefs){setData({disabled:true});return}
      if(data?.prefs?.principalId!==prefs.principalId){setPlan(null);setHistory([])}
      const admin=['owner','admin'].includes(prefs.role)
      const [{members},{requests},{keys},{invites},{events},{resources},{groups},roster]=await Promise.all([
        call('members'),call('access-requests'),call('api-keys'),admin?call('sharing/invites'):{invites:[]},
        admin?call('audit'):{events:[]},call('grants'),admin?call('groups'):{groups:[]},
        call('roster').catch(()=>null),
      ])
      const applications=admin?(await call('sharing/requests')).requests:[]
      setData({prefs,admin,members,requests,keys,invites,resources,groups,applications,roster})
      setAudit(events)
      if(admin){
        const res=await window.dsGui.runtimeRequest('/v1/runtime/models','GET')
        const catalog=res.ok?JSON.parse(res.body):{}
        setModels((catalog.providers??[]).flatMap(p=>p.models.map(id=>p.id+'/'+id)))
      }
    }
    async function perform(fn){
      setBusy(true);setMessage('');setOnce('');setAcl(null)
      try{await fn()}catch(error){setMessage(error.message)}finally{setBusy(false)}
    }
    useEffect(()=>{
      const clear=()=>{setPlan(null);setHistory([]);setData(null);setOnce('');setAudit([]);setAcl(null)}
      window.addEventListener(accessExpiredEvent,clear)
      return ()=>window.removeEventListener(accessExpiredEvent,clear)
    },[])
    const submit=(path,body)=>perform(async()=>{
      const value=await call(path,body)
      if(value.secret)setOnce(value.secret)
      if(value.token)setOnce(JSON.stringify({organizationId:value.organizationId,inviteId:value.inviteId,token:value.token,expiresAt:value.expiresAt}))
      await reload()
      if(value.delivery==='queued'||value.delivery==='failed'){
        setMessage(value.delivery==='queued'?'queued · 邀请通知已存为草稿，未发送，请另行安全交付令牌。':'failed · 草稿未保存，邀请材料仍待投递。')
        return
      }
      if(path==='sharing/requests'){setMessage('申请已提交，邮箱未核验，等待管理员审核。');return}
      setMessage(value.token?'邀请待手动投递，请通过安全渠道交给指定收件人。':'已保存')
    })
    const button=(text,fn)=>h('button',{type:'button',style:control,onClick:fn,disabled:busy},text)
    const field=(name,label,type='text')=>h('label',null,label,h('input',{name,type,required:true,style:control,autoComplete:type==='password'?'new-password':'off'}))
    const select=(name,items,initial,onChange)=>h('select',{name,defaultValue:initial,onChange,style:control,'aria-label':name},
      items.map(([value,label])=>h('option',{key:value,value},label)))
    const form=(title,fn,...children)=>h('form',{style:{display:'flex',gap:8,alignItems:'end',flexWrap:'wrap',marginBlock:10},
      onSubmit:e=>{e.preventDefault();const form=e.currentTarget;fn(Object.fromEntries(new FormData(form)));form.reset()}},
      ...children,h('button',{type:'submit',style:control,disabled:busy},title))
    const roles=[['member','成员'],['admin','管理员'],['owner','所有者']]
    const rights=[['viewer','只读'],['editor','编辑'],['owner','管理授权'],['deny','拒绝']]
    const {admin,prefs,members,requests,invites,resources,groups,keys,applications,roster}=data??{}
    const archives=async()=>setHistory((await call('departures/preview',{history:true})).plans)
    const depart=(action,input)=>perform(async()=>{
      if(action==='execute'&&!window.confirm('确认停用离岗账户并按清单移交？跨模块项目需单独确认。'))return
      if(action==='sweep'&&!window.confirm('只清除已恢复或已放弃且无引用的档案记录。确认继续？'))return
      const result=await call('departures/'+action,input)
      if(action==='preview'){
        setPlan(input.planId?{...result,items:[...plan.items,...result.items]}:result)
        return
      }
      setPlan(null)
      await archives()
      await reload()
      setMessage(action==='sweep'?'已清理 '+result.removed+' 条档案记录':result.status==='pending'?'团队权限已处理，跨模块移交待回执。':'已处理')
    })
    const owner=prefs?.role==='owner'
    const enrollment=[field('displayName','姓名'),field('email','邮箱','email'),field('username','登录名'),
      field('password','口令','password'),field('confirmPassword','确认口令','password')]
    const current=members?.filter(m=>!m.disabledAt).map(m=>[m.id,m.displayName])??[]
    const kinds=[['case','案件'],['document','文书'],['chat','会话'],['skill','技能'],['tabular_review','表格审查'],
      ['questionnaire','问卷'],['calendar','日历'],['mailbox','邮箱'],['invoicePool','票据池'],['schedule-link','日程链接'],['calc','计算']]
    return h('section',{'aria-label':'团队协作',style:{marginTop:24}},
      h('h3',null,'团队协作'),button('查看或刷新团队',()=>perform(reload)),
      message&&h('p',{role:'status'},message),
      once&&h('div',null,h('strong',null,'仅本次显示，请立即妥善保存'),h('textarea',{value:once,readOnly:true,onFocus:e=>e.target.select()}),button('隐藏',()=>setOnce(''))),
      !data&&h('details',null,h('summary',null,'申请加入或接受邀请'),
        form('申请加入团队',v=>submit('sharing/requests',v),...enrollment,field('message','申请理由')),
        form('核对邀请并加入',v=>{
          try {
            const {token,organizationId,inviteId}=JSON.parse(v.invite)
            submit('sharing/invites/accept',{...v,token,organizationId,inviteId})
          } catch {setMessage('请粘贴完整的邀请材料。')}
        },field('invite','邀请材料'),...enrollment),
        form('拒绝邀请',v=>{
          try {const {token,organizationId,inviteId}=JSON.parse(v.invite);submit('sharing/invites/decline',{email:v.email,token,organizationId,inviteId})}
          catch {setMessage('请粘贴完整的邀请材料。')}
        },field('invite','邀请材料'),field('email','邮箱','email'))),
      !data&&h('p',null,'请先登录访问保护账户，再查看团队。'),
      data?.disabled&&h('div',null,h('p',null,'未启用团队协作。请先在访问保护中完成身份复核。'),
        form('启用本机团队',values=>submit('enable',values),field('email','所有者邮箱','email'))),
      prefs&&h('fieldset',{disabled:busy},
        h('legend',null,roles.find(([id])=>id===prefs.role)?.[1]+' · 团队成员'),
        h('div',{'data-roster-members':true},
          (roster?.members??members).map(m=>{
            const id=m.principalId??m.id
            const label=(m.displayName&&String(m.displayName).trim())?m.displayName.trim():m.emailNorm
            const badge=m.role==='owner'?'owner':'成员'
            return h('div',{key:id,'data-roster-state':m.role==='owner'?'owner':'member'},
              h('span',{'data-roster-badge':true,style:{marginRight:6,fontSize:11,padding:'1px 6px',borderRadius:4,border:'1px solid var(--ds-border)'}},badge),
              label+' · '+m.emailNorm+(m.emailVerified===false?' （邮箱未核实） ':' '),
              m.disabledAt?'已停用':admin?select('role',roles,m.role,e=>submit('members',{action:'role',principalId:id,role:e.target.value})):m.role,
              admin&&id!==prefs.principalId&&button(m.disabledAt?'重新启用':'停用',()=>submit('members',{action:m.disabledAt?'enable':'disable',principalId:id})))
          })),
        (roster?.pendingInvites??[]).length>0&&h('div',{'data-roster-pending':true,style:{marginTop:8,borderTop:'1px dashed var(--ds-border)',paddingTop:6}},
          h('strong',{style:{fontSize:12}},'待接受邀请（未注册邮箱，非已登录成员）'),
          roster.pendingInvites.map(i=>h('div',{key:'pending-'+i.id,'data-roster-state':'pending_invite',style:{color:'var(--ds-text-muted)',fontStyle:'italic'}},
            h('span',{'data-roster-badge':true,style:{marginRight:6,fontSize:11,padding:'1px 6px',borderRadius:4,border:'1px dashed var(--ds-border)'}},'待接受邀请'),
            i.emailNorm+' · 过期 '+new Date(i.expiresAt).toLocaleString()))),
        owner&&form('登记账户',v=>submit('members',{...v,action:'register'}),...enrollment,select('role',roles)),
        admin&&form('生成邀请',v=>submit('sharing/invites',v),field('email','收件邮箱','email'),select('role',roles.slice(0,owner?2:1))),
        invites.map(i=>h('div',{key:i.id},i.emailNorm+' · '+({pending:'待投递或待确认',accepted:'已接受',revoked:'已撤销',expired:'已过期',declined:'已拒绝'}[i.status]||i.status)+' · 到期 '+new Date(i.expiresAt).toLocaleString(),
          ['pending','expired'].includes(i.status)&&button('重发材料',()=>submit('sharing/invites/resend',{inviteId:i.id})),
          i.status==='pending'&&button('撤销',()=>submit('sharing/invites/revoke',{inviteId:i.id})),
          owner&&i.status==='pending'&&form('发送邀请邮件（仅生成通知草稿）',v=>submit('sharing/invites/draft',{inviteId:i.id,...v}),field('accountId','已配置邮箱 ID')))),
        admin&&h('h4',null,'待审加入申请（批准前请先复核身份）'),
        applications.map(r=>h('div',{key:r.id},r.displayName+' · '+r.emailNorm+' （邮箱未核实） '+[r.kind,r.resourceId,r.message].filter(Boolean).join(' · '),
          form('批准',v=>{if(window.confirm('邮箱权属未核实，请确认已核对申请人及申请对象。'))submit('sharing/requests/review',{id:r.id,decision:'approve',confirmUnverified:true,...v})},select('role',roles.slice(0,owner?2:1))),
          button('拒绝',()=>submit('sharing/requests/review',{id:r.id,decision:'reject'})))),
        owner&&h('div',null,h('h4',null,'离岗移交 · 请先复核身份'),
          form('预览移交',v=>depart('preview',v),'离岗成员',select('principalId',current),'继任成员',select('successorPrincipalId',current)),
          plan&&h('div',null,'自有 '+plan.counts.owned+' · 共享 '+plan.counts.shared+' · 会话材料 '+plan.counts.dependencies+' · 参与 '+plan.counts.participation,
            plan.items.map(i=>h('div',{key:i.key},i.key+(i.shared?' · 共享':'')+(i.participation?' · 参与':''),
              i.dependencies.map(r=>h('p',{key:r.resourceId},r.kind+' · '+r.resourceId)),
              i.owned?select('action',[['transfer','移交'],['archive','归档'],['keep','原地保留']],i.action,e=>setPlan({...plan,items:plan.items.map(r=>r===i?{...i,action:e.target.value}:r)})):'保留原件，移除离岗人员权限')),
            plan.cursor!==null?button('下一页',()=>depart('preview',{planId:plan.planId,cursor:plan.cursor})):
              button('确认执行',()=>depart('execute',{planId:plan.planId,items:plan.items.map(({key,action})=>({key,action}))}))),
          button('查看档案和待办',()=>perform(archives)),
          history.map(record=>h('section',{key:record.id},new Date(record.executedAt).toLocaleString()+' · '+record.leavingPrincipalId,
            record.status==='pending'&&button('重试待办',()=>depart('execute',{planId:record.id})),
            record.items.map(i=>h('div',{key:i.itemId},i.kind+' · '+i.resourceId+' · '+({pending:'待跨模块回执',archived:'归档',restored:'已恢复',kept:'保留',abandoned:'已放弃',done:'已处理'}[i.status]||i.status),
              i.status==='archived'&&form('恢复给继任者',v=>depart('restore',{planId:record.id,itemIds:[i.itemId],...v}),select('successorPrincipalId',current)),
              i.status==='archived'&&button('放弃恢复',()=>{if(window.confirm('确认放弃该项恢复？'))depart('restore',{planId:record.id,itemIds:[i.itemId],abandon:true})}))))),
          button('清扫档案',()=>depart('sweep',{confirm:true}))),
        owner&&form('建立组',v=>submit('groups',{...v,action:'create'}),field('name','组名')),
        owner&&groups.length>0&&form('更新组员',v=>submit('groups',v),select('groupId',groups.map(g=>[g.id,g.name])),select('principalId',current),select('action',[['add','加入'],['remove','移除']])) ,
        h('h4',null,'对象授权'),
        select('kind',kinds,target.kind,e=>{setTarget({...target,kind:e.target.value});setAcl(null)}),
        h('input',{placeholder:'资源 ID',value:target.resourceId,style:control,onChange:e=>{setTarget({...target,resourceId:e.target.value});setAcl(null)}}),
        owner&&button('登记独立对象',()=>submit('grants',{...target,action:'register'})),
        button('申请访问',()=>submit('access-requests',{...target,action:'request'})),
        button('查看授权',()=>perform(async()=>setAcl(await call('grants?'+new URLSearchParams(target))))),
        acl&&h('div',null,acl.inherited&&h('p',null,'权限继承自案件，请在案件上管理。'),
          acl.grants.map(g=>h('p',{key:g.principalId},(current.find(([id])=>id===g.principalId)?.[1]??g.principalId)+' · '+g.role,
            !acl.inherited&&button('撤销授权',()=>submit('grants',{...target,principalId:g.principalId,action:'revoke'})))),
          !acl.inherited&&form('保存授权',v=>submit('grants',{...target,...v,action:'grant'}),select('principalId',[...current,...groups.map(g=>[g.id,'组 · '+g.name])]),select('role',rights))),
        h(SharingPanel,{key:prefs.principalId,prefs,members,call}),
        owner&&h(PublicUploadPage,{key:'links-'+prefs.principalId}),
        form('按邮箱分享',v=>perform(async()=>{
          const r=await call('sharing/shares',{...target,...v})
          setMessage(r.status==='pending_invitation'?'收件人尚未核验，请先邀请或按成员身份授权。':'已授予对象权限')
        }),field('email','邮箱','email'),select('role',rights.slice(0,3))),
        h('p',null,'当前可见对象 '+resources.length+' 项'),
        requests.filter(r=>r.status==='pending').map(r=>h('div',{key:r.id},r.kind+' · '+r.resourceId+' · '+r.principalId,
          form('批准',v=>submit('access-requests',{...v,id:r.id,action:'approve'}),select('role',rights.slice(0,2))),
          button('拒绝',()=>submit('access-requests',{id:r.id,action:'reject'})))),
        h('h4',null,'API 密钥'),
        form('为当前对象创建密钥',v=>submit('api-keys',{...target,action:'create',actions:[v.action],expiresAt:Date.parse(v.expiry)}),
          select('action',[['read','读取'],['write','写入'],['export','导出']]),field('expiry','有效期至','datetime-local')),
        keys.map(k=>h('p',{key:k.id},'••••'+k.last4+' · '+k.scope.kind+' '+k.scope.resourceId+' · '+k.scope.actions.join('/')+' · '+new Date(k.expiresAt).toLocaleString(),
          k.revokedAt?' 已撤销':button('撤销密钥',()=>submit('api-keys',{id:k.id,action:'revoke'})),
          button('删除记录',()=>submit('api-keys',{id:k.id,action:'delete'})))),
        h('h4',null,'模型与数据政策'),
        h('p',null,'团队默认模型 '+(prefs.model||'未设置')),
        admin&&form('更新偏好',v=>submit('prefs',{model:v.model||null}),select('model',[['','不设置'],...models.map(m=>[m,m])],prefs.model)),
        owner&&form('更新政策（须复核身份）',v=>submit('policy',{allowMemberExports:!!v.exports,allowMemberDeletes:!!v.deletes}),
          h('label',null,h('input',{type:'checkbox',name:'exports',defaultChecked:prefs.allowMemberExports}),'允许成员导出'),
          h('label',null,h('input',{type:'checkbox',name:'deletes',defaultChecked:prefs.allowMemberDeletes}),'允许成员删除')),
        admin&&h('details',null,h('summary',null,'授权审计'),audit.map(e=>h('p',{key:e.id},new Date(e.createdAt).toLocaleString()+' · '+e.actor+' · '+e.action+' · '+e.result)),
          audit.length>0&&button('更早记录',()=>perform(async()=>setAudit((await call('audit?before='+audit.at(-1).id)).events)))) ))
  }
  /* P14-W06（A0519/G016）：外部身份接入（多提供方 SSO 与身份绑定） */
  function ExternalIdentityPanel() {
    const [providers, setProviders] = useState([])
    const [identities, setIdentities] = useState([])
    const [members, setMembers] = useState([])
    const [selected, setSelected] = useState('google')
    const [form, setForm] = useState({ enabled: false, clientId: '', issuer: '', domain: '', realm: '', authorizeUrl: '', tokenUrl: '', userinfoUrl: '', secret: '' })
    const [bindForm, setBindForm] = useState({ principalId: '', subject: '', issuer: '' })
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)
    const stateLabel = s => ({ configured: '已配置', needs_config: '需配置', unconfigured: '未接入' }[s] || s)
    const ssoCall = (path, body) => homeRequest('juscite-workspace/sso/' + path, body)
    async function load() {
      setBusy(true); setNotice('')
      try {
        const cfg = await ssoCall('config')
        const list = cfg.providers || []
        setProviders(list)
        const idRes = await ssoCall('identities').catch(() => ({ identities: [] }))
        setIdentities(idRes.identities || [])
        const memRes = await homeRequest('juscite-workspace/team/members').catch(() => ({ members: [] }))
        setMembers((memRes.members || []).filter(m => !m.disabledAt))
        const cur = list.find(p => p.provider === selected)
        if (cur) setForm({ enabled: !!cur.enabled, clientId: cur.clientId || '', issuer: cur.issuer || '', domain: cur.domain || '', realm: cur.realm || '', authorizeUrl: cur.authorizeUrl || '', tokenUrl: cur.tokenUrl || '', userinfoUrl: cur.userinfoUrl || '', secret: '' })
      } catch (e) { setNotice(e.message || '读取外部身份配置失败') }
      finally { setBusy(false) }
    }
    const active = providers.find(p => p.provider === selected)
    async function saveProvider(e) {
      e.preventDefault(); setBusy(true); setNotice('')
      try {
        const payload = { provider: selected, enabled: form.enabled, clientId: form.clientId, issuer: form.issuer, domain: form.domain, realm: form.realm, authorizeUrl: form.authorizeUrl, tokenUrl: form.tokenUrl, userinfoUrl: form.userinfoUrl, ...(form.secret ? { clientSecret: form.secret } : {}) }
        await ssoCall('config', payload)
        setForm(prev => ({ ...prev, secret: '' }))
        setNotice('已保存提供方配置（密钥已写入系统凭据库，不再回显）')
        await load()
      } catch (err) { setNotice(err.message || '保存失败') }
      finally { setBusy(false) }
    }
    async function linkMember(principalId) {
      setBusy(true); setNotice('')
      try {
        await ssoCall('link', { principalId, identity: { provider: selected, issuer: bindForm.issuer || active?.issuer || '', subject: bindForm.subject } })
        setBindForm(prev => ({ ...prev, subject: '' }))
        setNotice('已绑定外部身份')
        await load()
      } catch (err) { setNotice(err.message || '绑定失败') }
      finally { setBusy(false) }
    }
    async function unlinkIdentity(row) {
      setBusy(true); setNotice('')
      try {
        await ssoCall('unlink', { principalId: row.principalId, identity: { provider: row.provider, issuer: row.issuer, subject: row.subject } })
        setNotice('已解除外部身份绑定')
        await load()
      } catch (err) { setNotice(err.message || '解除失败') }
      finally { setBusy(false) }
    }
    async function startLogin(provider) {
      setBusy(true); setNotice('')
      try {
        const r = await ssoCall('authorize?provider=' + encodeURIComponent(provider))
        setNotice('已生成授权请求（含 state 与 PKCE）：' + (r.authorizeUrl || ''))
      } catch (err) { setNotice(err.message || '发起外部登录失败') }
      finally { setBusy(false) }
    }
    return h('section', { 'aria-label': '外部身份', style: { marginTop: 24 } },
      h('h3', null, '外部身份（SSO / 社交登录）'),
      h('p', { style: { color: 'var(--ds-text-muted)' } }, '仅允许已绑定的外部身份换取窄资源会话，不会替代本机口令/TOTP 或授予全局权限。'),
      h('button', { type: 'button', style: control, disabled: busy, onClick: load }, '加载提供方状态'),
      notice && h('p', { role: 'status' }, notice),
      providers.length > 0 && h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 } },
        providers.map(p => h('button', { key: p.provider, type: 'button', style: { ...control, fontWeight: p.provider === selected ? 700 : 400 }, onClick: () => {
          setSelected(p.provider)
          setForm({ enabled: !!p.enabled, clientId: p.clientId || '', issuer: p.issuer || '', domain: p.domain || '', realm: p.realm || '', authorizeUrl: p.authorizeUrl || '', tokenUrl: p.tokenUrl || '', userinfoUrl: p.userinfoUrl || '', secret: '' })
        } }, p.label + ' · ' + stateLabel(p.status)))),
      active && h('form', { onSubmit: saveProvider, style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 10, marginTop: 12 } },
        active.note && h('p', { style: { gridColumn: '1 / -1', color: 'var(--ds-text-muted)' } }, active.note),
        h('label', null, h('input', { type: 'checkbox', checked: form.enabled, onChange: e => setForm({ ...form, enabled: e.target.checked }) }), ' 启用此提供方'),
        h('label', null, 'Client ID', h('input', { style: control, value: form.clientId, onChange: e => setForm({ ...form, clientId: e.target.value }) })),
        h('label', null, 'Issuer URL', h('input', { style: control, value: form.issuer, onChange: e => setForm({ ...form, issuer: e.target.value }) })),
        h('label', null, '回调地址（本机自动生成）', h('input', { style: control, readOnly: true, value: active.callbackUrl || '' })),
        h('label', null, 'Client Secret（提交后不回显）', h('input', { type: 'password', autoComplete: 'new-password', style: control, value: form.secret, placeholder: active.hasSecret ? '已保存于系统凭据库' : '未保存', onChange: e => setForm({ ...form, secret: e.target.value }) })),
        h('button', { type: 'submit', style: control, disabled: busy }, '保存配置')),
      members.length > 0 && h('div', { style: { marginTop: 14 } },
        h('h4', null, '成员外部身份绑定'),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
          h('input', { style: control, placeholder: '外部 Subject（如 sub / unionid）', value: bindForm.subject, onChange: e => setBindForm({ ...bindForm, subject: e.target.value }) }),
          h('input', { style: control, placeholder: 'Issuer（可留空取当前提供方）', value: bindForm.issuer, onChange: e => setBindForm({ ...bindForm, issuer: e.target.value }) })),
        members.map(m => {
          const linked = identities.filter(i => i.principalId === m.id)
          return h('div', { key: m.id, style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBlock: 4 } },
            h('span', null, m.displayName + ' · ' + m.emailNorm),
            h('button', { type: 'button', style: control, disabled: busy || !bindForm.subject, onClick: () => linkMember(m.id) }, '绑定'),
            linked.map(row => h(React.Fragment, { key: row.provider + ':' + row.issuer + ':' + row.subject },
              h('span', null, '[' + row.provider + ':' + row.subject + ']'),
              h('button', { type: 'button', style: control, disabled: busy, onClick: () => unlinkIdentity(row) }, '解除'),
              h('button', { type: 'button', style: control, disabled: busy, onClick: () => startLogin(row.provider) }, '用此外部身份登录'))))
        })))
  }
  /* P14-W06（A0453）：资源 OTP 免密入口（问卷 / 签署） */
  function ResourceOtpPanel() {
    const [channels, setChannels] = useState(null)
    const [purpose, setPurpose] = useState('signing')
    const [resourceId, setResourceId] = useState('')
    const [channel, setChannel] = useState('email')
    const [contact, setContact] = useState('')
    const [code, setCode] = useState('')
    const [linkInfo, setLinkInfo] = useState(null)
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)
    const otpCall = (path, body) => homeRequest('juscite-workspace/otp/' + path, body)
    async function loadChannels() {
      try { setChannels((await otpCall('channels')).channels) } catch (e) { setNotice(e.message || '读取通道状态失败') }
    }
    async function requestCode() {
      setBusy(true); setNotice('')
      try {
        const res = await otpCall('request', { purpose, resourceId, channel, contact })
        setLinkInfo({ url: res.returnTarget, expiresAt: res.expiresAt })
        setNotice('验证码已发送，有效期至 ' + new Date(res.expiresAt).toLocaleString())
      } catch (e) { const code = e.code || e.message; setNotice(code === 'otp_channel_unavailable' ? '该通道未配置，不可发码' : code === 'otp_rate_limited' ? '发送过于频繁，请 60 秒后重试' : (e.message || '发送失败')) }
      finally { setBusy(false) }
    }
    async function verifyCode() {
      setBusy(true); setNotice('')
      try {
        const res = await otpCall('verify', { purpose, resourceId, channel, contact, code })
        setCode('')
        setNotice('验证通过，已签发窄资源会话（跳转目标：' + res.returnTarget + '）')
      } catch (e) { setNotice(e.message || '验证码无效或已过期') }
      finally { setBusy(false) }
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
        h('select', { style: control, value: purpose, onChange: e => setPurpose(e.target.value), 'aria-label': '资源类型' },
          h('option', { value: 'signing' }, '签署资源'), h('option', { value: 'questionnaire' }, '问卷资源')),
        h('input', { style: control, placeholder: '资源 ID', value: resourceId, onChange: e => setResourceId(e.target.value) }),
        h('select', { style: control, value: channel, onChange: e => setChannel(e.target.value), 'aria-label': '发送通道' },
          h('option', { value: 'email' }, '邮件'), h('option', { value: 'sms' }, '短信')),
        h('input', { style: control, placeholder: channel === 'email' ? '客户邮箱' : '客户手机号', value: contact, onChange: e => setContact(e.target.value) }),
        h('button', { type: 'button', style: control, disabled: busy || unavailable || !resourceId || !contact, onClick: requestCode }, unavailable ? '通道未配置不可发码' : '生成免密链接并发送')),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 } },
        h('input', { style: control, placeholder: '6 位验证码', value: code, maxLength: 6, onChange: e => setCode(e.target.value) }),
        h('button', { type: 'button', style: control, disabled: busy || code.length !== 6, onClick: verifyCode }, '验证并进入资源')))
  }
  /* P12-W18（A0440/A0427/A1084/A1087）：多律师档案管理、律所惯例引用与首次配置向导 */
  /* P14-W54 (A0570/A0506): 组织多租户生命周期与品牌署名配置卡片（与个人资料分开）。 */
  function OrganizationsPanel() {
    const [data, setData] = useState(null)
    const [newName, setNewName] = useState('')
    const [notice, setNotice] = useState('')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const reload = async () => {
      try { setData(await homeRequest('juscite-workspace/organizations')); setError('') }
      catch (e) { setError(e.message) }
    }
    useEffect(() => { void reload() }, [])
    const run = async (fn, okText) => {
      setBusy(true); setError(''); setNotice('')
      try { await fn(); await reload(); if (okText) setNotice(okText) }
      catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    const orgs = data?.organizations || []
    return h('section', { 'data-organizations-panel': true, style: { marginTop: 24, padding: 20, border: '1px solid var(--ds-border)', borderRadius: 8 } },
      h('h3', { style: { fontSize: 18, fontWeight: 600 } }, '组织（多租户）'),
      h('p', { style: { color: 'var(--ds-text-muted)', marginTop: 6 } }, '一次只激活一个组织数据根；切换将保存待激活根并提示重启应用重新装配。删除仅归档指定组织根，不影响其他组织与共用法规。'),
      data?.pendingRoot && h('p', { className: 'juscite-backup-notice', 'data-org-pending-root': true }, `待激活根（重启后生效）：${data.pendingRoot}`),
      error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error),
      notice && h('p', { role: 'status' }, notice),
      h('div', { style: { display: 'flex', gap: 8, margin: '10px 0', flexWrap: 'wrap' } },
        h('input', { placeholder: '新组织名称', value: newName, onChange: e => setNewName(e.target.value), style: control }),
        h('button', { type: 'button', style: control, disabled: busy || !newName.trim(), onClick: () => run(() => homeRequest('juscite-workspace/organizations/create', { name: newName.trim() }).then(() => setNewName('')), '已创建组织') }, '创建组织'),
        h('button', { type: 'button', style: control, disabled: busy, onClick: () => { void reload() } }, '刷新')),
      h('ul', { style: { listStyle: 'none', paddingLeft: 0 } }, orgs.map(org => h('li', { key: org.id, 'data-org-row': org.id, style: { padding: '8px 0', borderTop: '1px solid var(--ds-border)', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
        h('strong', null, org.name),
        h('span', null, org.active ? '（当前）' : ''),
        h('span', null, `状态：${org.status}`),
        org.status !== 'archived' && !org.active && h('button', { type: 'button', style: control, disabled: busy, onClick: () => run(() => homeRequest('juscite-workspace/organizations/switch', { organizationId: org.id }), '已保存待激活根，请重启应用生效') }, '切换组织（将重启）'),
        org.status === 'active' && h('button', { type: 'button', style: control, disabled: busy, onClick: () => run(() => homeRequest('juscite-workspace/organizations/request-delete', { organizationId: org.id }), '已登记删除申请与备份清单') }, '申请删除'),
        org.status === 'pending_deletion' && h('button', { type: 'button', style: control, disabled: busy, onClick: () => run(() => homeRequest('juscite-workspace/organizations/cancel-delete', { organizationId: org.id }), '已撤回删除申请') }, '撤回删除'),
        org.status === 'archived' && h('button', { type: 'button', style: control, disabled: busy, onClick: () => run(() => homeRequest('juscite-workspace/organizations/restore', { organizationId: org.id }), '已恢复组织') }, '恢复组织')))))
  }

  function OrgBrandCard() {
    const [letterhead, setLetterhead] = useState('')
    const [logoAssetId, setLogoAssetId] = useState('')
    const [accentColor, setAccentColor] = useState('#334155')
    const [emailSignature, setEmailSignature] = useState('')
    const [previewHtml, setPreviewHtml] = useState('')
    const [notice, setNotice] = useState('')
    const [error, setError] = useState('')
    const load = async () => {
      try {
        const res = await homeRequest('juscite-workspace/organizations/brand')
        setLetterhead(res.brand?.letterhead || '')
        setLogoAssetId(res.brand?.logoAssetId || '')
        setAccentColor(res.brand?.accentColor || '#334155')
        setEmailSignature(res.brand?.emailSignature || '')
        setPreviewHtml(res.previewHtml || '')
      } catch (e) { setError(e.message) }
    }
    useEffect(() => { void load() }, [])
    const save = async () => {
      setError(''); setNotice('')
      try {
        const res = await homeRequest('juscite-workspace/organizations/brand', { letterhead, logoAssetId, accentColor, emailSignature })
        setAccentColor(res.brand?.accentColor || '#334155')
        setPreviewHtml(res.context?.emailSignatureHtml || '')
        setNotice(res.warning || '组织品牌署名已保存（离线零 CDN）')
      } catch (e) { setError(e.message) }
    }
    return h('section', { 'data-org-brand-card': true, style: { marginTop: 24, padding: 20, border: '1px solid var(--ds-border)', borderRadius: 8 } },
      h('h3', { style: { fontSize: 18, fontWeight: 600 } }, '组织品牌署名（白标）'),
      error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error),
      notice && h('p', { role: 'status' }, notice),
      h('div', { style: { display: 'grid', gap: 8, maxWidth: 540 } },
        h('input', { placeholder: '律所信头（letterhead）', value: letterhead, onChange: e => setLetterhead(e.target.value), style: control }),
        h('input', { placeholder: '本地 Logo 资产 ID（禁远程 CDN URL）', value: logoAssetId, onChange: e => setLogoAssetId(e.target.value), style: control }),
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
          h('input', { placeholder: '强调色 #RRGGBB', value: accentColor, onChange: e => setAccentColor(e.target.value), style: control }),
          h('span', { 'aria-label': '强调色预览', style: { width: 24, height: 24, borderRadius: 4, border: '1px solid var(--ds-border)', background: /^#[\da-f]{6}$/i.test(accentColor) ? accentColor : '#334155' } })),
        h('textarea', { placeholder: '邮件署名（预览经 HTML 转义）', value: emailSignature, onChange: e => setEmailSignature(e.target.value), style: { ...control, minHeight: 60 } }),
        h('button', { type: 'button', style: control, onClick: () => { void save() } }, '保存组织署名'),
        previewHtml && h('div', { 'data-org-brand-preview': true, style: { padding: 8, border: '1px dashed var(--ds-border)', borderRadius: 4 } }, previewHtml)))
  }

  function MultiProfileCard() {
    const [profiles, setProfiles] = useState([])
    const [defaultId, setDefaultId] = useState(null)
    const [conventions, setConventions] = useState(null)
    const [draft, setDraft] = useState({ name: '', role: '执业律师', firm: '', license: '', phone: '' })
    const [editingId, setEditingId] = useState(null)
    const [editingRev, setEditingRev] = useState(null)
    const [roleRouting, setRoleRouting] = useState({ riskSummary: '', contacts: [] })
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)
    const profileApi = (sub, body) => homeRequest('juscite-workspace/profile/' + sub, body)
    async function load() {
      setBusy(true); setNotice('')
      try {
        const res = await profileApi('profiles')
        setProfiles(res.profiles || [])
        setDefaultId(res.defaultProfileId || null)
        setConventions(res.conventions || null)
        setRoleRouting(res.roleRouting || { riskSummary: '', contacts: [] })
      } catch (e) { setNotice(e.message || '读取多档案失败') }
      finally { setBusy(false) }
    }
    async function saveProfile(e) {
      e.preventDefault(); setBusy(true); setNotice('')
      try {
        if (editingId) {
          await profileApi('profiles/update', { id: editingId, expectedRevision: editingRev, ...draft })
          setNotice('已保存档案修订（旧签名快照不随改档漂移）')
        } else {
          await profileApi('profiles', draft)
          setNotice('已新增署名档案')
        }
        setEditingId(null); setEditingRev(null)
        setDraft({ name: '', role: '执业律师', firm: '', license: '', phone: '' })
        await load()
      } catch (err) {
        if (err.code === 'profile_revision_conflict') setNotice('版本冲突（409）：档案已被更新，已保留当前草稿，请刷新核对后再保存')
        else setNotice(err.message || '保存档案失败')
      } finally { setBusy(false) }
    }
    async function setAsDefault(id) {
      setBusy(true); setNotice('')
      try { await profileApi('profiles/default', { id }); setNotice('已切换默认署名档案'); await load() }
      catch (err) { setNotice(err.message || '设置默认失败（原默认未更改）') }
      finally { setBusy(false) }
    }
    async function removeProfile(id) {
      setBusy(true); setNotice('')
      try { await profileApi('profiles/delete', { id, referenced: true }); setNotice('已停用被引用档案（历史署名仍可回看）'); await load() }
      catch (err) { setNotice(err.message || '删除/停用失败') }
      finally { setBusy(false) }
    }
    async function toggleAnnualReminder() {
      setBusy(true); setNotice('')
      try {
        await profileApi('conventions', { annualReviewReminder: !conventions?.annualReviewReminder, updatedBy: draft.name || 'user' })
        await load()
      } catch (err) { setNotice(err.message || '更新提醒失败') }
      finally { setBusy(false) }
    }
    const collabPrompt = '我想修改 Juscite 的合同脱敏规则。请只按我的要求修改下面的规则清单，保留其他规则、表格结构和程序需要的字段，不修改程序代码。请返回可以直接回填并经规则页应用的完整 Markdown 内容，不要省略未修改的部分，不要用代码围栏包裹全文；最后单独说明改动和用虚构信息测试的方法。只共享规则和虚构样本，不含真实合同。我的修改要求是：【在这里填写】。以下是当前规则文件的全部内容：【在这里粘贴】。'
    return h('section', { 'aria-label': '多律师档案与律所惯例', style: { marginTop: 24, padding: 16, border: '1px solid var(--ds-border)', borderRadius: 8 } },
      h('h3', null, '多律师署名档案与律所惯例'),
      h('p', { style: { color: 'var(--ds-text-muted)' } }, '维护多个署名档案并设默认我方；历史签名快照不随改档漂移；非律师角色不被默认律师跳过审批。'),
      h('button', { type: 'button', style: control, disabled: busy, onClick: load }, '加载档案列表'),
      notice && h('p', { role: 'status' }, notice),
      profiles.map(p => h('div', { key: p.id, style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBlock: 6 } },
        h('span', null, `${p.name}（${p.role} · ${p.firm || '—'} · ${p.license || '—'} · v${p.revision}）${p.id === defaultId ? ' ⭐默认' : ''}${p.active === false ? ' [已停用]' : ''}`),
        p.active !== false && h('button', { type: 'button', style: control, disabled: busy, onClick: () => { setEditingId(p.id); setEditingRev(p.revision); setDraft({ name: p.name, role: p.role, firm: p.firm, license: p.license, phone: p.phone }) } }, '编辑'),
        p.active !== false && p.id !== defaultId && h('button', { type: 'button', style: control, disabled: busy, onClick: () => setAsDefault(p.id) }, '设为默认'),
        p.active !== false && h('button', { type: 'button', style: control, disabled: busy, onClick: () => removeProfile(p.id) }, '停用/删除'))),
      h('form', { onSubmit: saveProfile, style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 } },
        h('input', { style: control, placeholder: '姓名', value: draft.name, required: true, onChange: e => setDraft({ ...draft, name: e.target.value }) }),
        h('select', { style: control, value: draft.role, onChange: e => setDraft({ ...draft, role: e.target.value }), 'aria-label': '角色' },
          ['执业律师', '实习律师', '法律工作者', '法务', '其他'].map(r => h('option', { key: r, value: r }, r))),
        h('input', { style: control, placeholder: '律所/单位', value: draft.firm, onChange: e => setDraft({ ...draft, firm: e.target.value }) }),
        h('input', { style: control, placeholder: '执业证号', value: draft.license, onChange: e => setDraft({ ...draft, license: e.target.value }) }),
        h('button', { type: 'submit', style: control, disabled: busy }, editingId ? '保存修订' : '新增档案'),
        editingId && h('button', { type: 'button', style: control, onClick: () => { setEditingId(null); setEditingRev(null) } }, '取消编辑')),
      conventions && h('div', { style: { marginTop: 12 } },
        h('h4', null, '律所惯例与首次配置'),
        h('p', null, `惯例文档：${conventions.documentId || '未登记'} · rev ${conventions.revision || 0} · 更新者：${conventions.updatedBy || '—'}`),
        h('label', null, h('input', { type: 'checkbox', checked: !!conventions.annualReviewReminder, onChange: toggleAnnualReminder }), ' 开启年度复核提醒（不自动改写惯例）'),
        h('p', null, `律师联系人：${roleRouting.contacts?.length ? roleRouting.contacts.map(c => c.name || c.contact).join('、') : '未配置（非律师不因默认律师跳过审批）'}`)),
      h('details', { style: { marginTop: 12 } },
        h('summary', null, 'AI 协作改规则（防泄密指导）'),
        h('p', null, '只共享规则和虚构样本，不发送真实合同、客户信息或原文映射。改完规则在 Juscite 的规则页点应用（rules apply），不要手工覆盖规则文件。试改失败可恢复旧 revision。'),
        h('blockquote', { style: { padding: 10, borderLeft: '3px solid var(--ds-border)' } }, collabPrompt)))
  }
  /* P13-W16（K0245）导入旧画像：粘贴/选择旧画像 JSON → 服务端预览（不落盘）→
     merged/skipped/unrecognized 三列如实展示 → 用户点「确认导入」才落盘；
     取消不清现资料。 */
  const profileImportUrl = '/v1/dsh/plugin-api/api/juscite-workspace/profile/import'
  async function profileImportRequest(body) {
    const r = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(profileImportUrl, 'POST', JSON.stringify(body))
    const value = JSON.parse(r.body)
    if (!r.ok || value.ok === false) throw new Error(value.message || '旧画像导入未完成')
    return value
  }
  function LegacyProfileImport({ onImported }) {
    const [raw, setRaw] = useState(''), [preview, setPreview] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
    const filePicker = useRef(null)
    const legacyOf = () => { try { return { legacy: JSON.parse(raw) } } catch { throw new Error('旧画像不是有效 JSON，请检查后重试') } }
    const read = (run, done) => { setBusy(true); setError(''); setNotice(''); try { const parsed = legacyOf(); run(parsed).then(value => done(value)).catch(err => setError(err.message)).finally(() => setBusy(false)) } catch (err) { setError(err.message); setBusy(false) } }
    const column = (title, items, empty) => h('div', { style: { flex: 1, minWidth: 160 } }, h('strong', null, title + '（' + items.length + '）'),
      items.length ? h('ul', { style: { margin: '6px 0', paddingLeft: 18 } }, items.map((item, index) => h('li', { key: item + ':' + index, style: { overflowWrap: 'anywhere' } }, typeof item === 'string' ? item : JSON.stringify(item)))) : h('p', { style: { color: 'var(--ds-text-muted)', margin: '6px 0' } }, empty))
    return h('section', { 'data-legacy-profile-import': '', style: { marginTop: 24, padding: 20, border: '1px solid var(--ds-border)', borderRadius: 8 } },
      h('h3', { style: { fontSize: 18, marginBottom: 8 } }, '导入旧画像'),
      h('p', { style: { color: 'var(--ds-text-muted)' } }, '粘贴或选择旧版画像 JSON，先预览再确认；只补本机空白字段，已填字段保留，无法识别的列不导入。旧文件本身只读，不会被改写。'),
      h('label', { style: { display: 'flex', flexDirection: 'column', gap: 6, marginTop: 12 } }, '旧画像 JSON',
        h('textarea', { 'aria-label': '旧画像 JSON', rows: 5, value: raw, placeholder: '{"name":"…","firm":"…"}', style: { ...control, width: '100%', boxSizing: 'border-box', fontFamily: 'monospace' }, onChange: event => setRaw(event.target.value) })),
      h('div', { style: { display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' } },
        h('button', { type: 'button', style: control, disabled: busy || !raw.trim(), onClick: () => read(async parsed => { const value = await profileImportRequest({ ...parsed, preview: true }); setPreview(value) }) }, busy ? '正在预览…' : '预览'),
        h('button', { type: 'button', style: control, disabled: busy, onClick: () => filePicker.current?.click() }, '选择 JSON 文件'),
        preview && !busy && h('button', { type: 'button', style: control, disabled: busy, onClick: () => read(async parsed => { const value = await profileImportRequest(parsed); setPreview(null); setRaw(''); setNotice('已导入旧画像；只补了本机空白字段。'); onImported?.(value) }) }, '确认导入'),
        (preview || raw) && h('button', { type: 'button', style: control, disabled: busy, onClick: () => { setPreview(null); setRaw(''); setError(''); setNotice('已取消；现资料未改动。') } }, '取消'),
        h('input', { ref: filePicker, type: 'file', accept: '.json,application/json', hidden: true, 'aria-label': '选择旧画像 JSON 文件', onChange: event => { const file = event.target.files?.[0]; event.target.value = ''; if (!file) return; const reader = new FileReader(); reader.onload = () => setRaw(String(reader.result)); reader.onerror = () => setError('文件读取未完成，请重试'); reader.readAsText(file) } })),
      error && h('p', { role: 'alert', style: { marginTop: 12, color: 'var(--ds-danger)' } }, error),
      notice && h('p', { role: 'status', style: { marginTop: 12, color: 'var(--ds-text-muted)' } }, notice),
      preview && h('div', { style: { display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 14, borderTop: '1px solid var(--ds-border)', paddingTop: 12 } },
        column('将补入', Object.entries(preview.merged || {}).filter(([key, value]) => typeof value === 'string' && value).map(([key, value]) => (labels[key] || key) + '：' + value), '没有可补入的空白字段'),
        column('保留现值（已填）', preview.skipped || [], '本机没有已填字段'),
        column('未导入（无法识别）', preview.unrecognized || [], '没有无法识别的字段')))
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
  /* P04-W52（C004）：显示偏好——界面昵称与合同审查人名两行输入框，各自独立
     「保存」「清空」（清空=提交空串）；每次只提交本行字段，两值互不覆盖；保存失败
     输入框还原为加载值并显示错误；页面加载 GET 回显。昵称只在本插件界面显示使用，
     不传给任何模型或 cases prompt；合同审查人名仅在创建审查时随任务快照为展示标签。 */
  const preferencesUrl = '/v1/dsh/plugin-api/api/juscite-workspace/profile-preferences'
  async function preferencesRequest(body) {
    const r = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(preferencesUrl, body ? 'POST' : 'GET', body ? JSON.stringify(body) : undefined)
    const value = JSON.parse(r.body)
    if (!r.ok || value.ok === false) throw new Error(value.message || value.error?.message || '显示偏好未保存')
    return value
  }
  function DisplayPreferences() {
    const [loaded, setLoaded] = useState(null)
    const [nickname, setNickname] = useState(''), [reviewer, setReviewer] = useState('')
    const [busyKey, setBusyKey] = useState(''), [notice, setNotice] = useState(''), [error, setError] = useState('')
    useEffect(() => { let live = true; preferencesRequest().then(value => { if (live) { setLoaded({ nickname: value.nickname || '', contractReviewerName: value.contractReviewerName || '' }); setNickname(value.nickname || ''); setReviewer(value.contractReviewerName || '') } }).catch(err => { if (live) setError(err.message) }); return () => { live = false } }, [])
    const save = async (key, value) => {
      setBusyKey(key); setNotice(''); setError('')
      try {
        const result = await preferencesRequest({ [key]: value })
        const next = { nickname: result.nickname || '', contractReviewerName: result.contractReviewerName || '' }
        setLoaded(next); setNickname(next.nickname); setReviewer(next.contractReviewerName)
        setNotice(key === 'nickname' ? '界面昵称已保存。' : '合同审查人名已保存。')
      } catch (err) {
        setError(err.message)
        setNickname(loaded?.nickname || ''); setReviewer(loaded?.contractReviewerName || '')
      } finally { setBusyKey('') }
    }
    const row = (key, label, value, setValue, testId) => h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 10 } },
      h('label', { style: { flex: '1 1 220px' } }, label,
        h('input', { 'aria-label': label, 'data-display-preference': testId, value, style: { ...control, display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 4 }, onChange: event => setValue(event.target.value) })),
      h('button', { type: 'button', style: control, disabled: busyKey !== '', onClick: () => { void save(key, value) } }, busyKey === key ? '正在保存…' : '保存'),
      h('button', { type: 'button', style: control, disabled: busyKey !== '', onClick: () => { void save(key, '') } }, '清空'))
    return h('section', { 'data-display-preferences': '', style: { marginTop: 24, padding: 20, border: '1px solid var(--ds-border)', borderRadius: 8 } },
      h('h3', { style: { fontSize: 18, marginBottom: 8 } }, '显示偏好'),
      h('p', { style: { color: 'var(--ds-text-muted)' } }, '界面昵称只用于本机界面显示；合同审查人名在创建审查任务时随任务快照为展示标签（导出仅作显示，不作签章或审计身份）。两项各自独立保存与清空，互不覆盖。'),
      row('nickname', '界面昵称', nickname, setNickname, 'nickname'),
      row('contractReviewerName', '合同审查人名', reviewer, setReviewer, 'reviewer'),
      notice && h('p', { role: 'status', style: { marginTop: 12 } }, notice),
      error && h('p', { role: 'alert', style: { marginTop: 12, color: 'var(--ds-danger)' } }, error))
  }
  /* P05-W21：网络搜索配置小区块（A1247）：两 provider 单独密钥（keychain 值不
     回显）、选用单选、限流等待/真实来源状态展示。放现有设置面板，不新增页面 slot。 */
  const webSearchUrl = '/v1/dsh/plugin-api/api/juscite-workspace/websearch/config'
  const providerLabels = { brave: 'Brave Search', tavily: 'Tavily' }
  async function webSearchRequest(body) {
    const r = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(webSearchUrl, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(r.body)
    if (!r.ok || value.ok === false) throw new Error(value.message || value.error || '网络搜索配置未保存')
    return value
  }
  function WebSearchPanel() {
    const [config, setConfig] = useState(null), [keys, setKeys] = useState({}), [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [error, setError] = useState('')
    const reload = () => { webSearchRequest().then(value => { setConfig(value); setKeys({}) }).catch(err => setError(err.message)) }
    useEffect(() => { reload() }, [])
    const save = async (provider, select) => {
      setBusy(true); setNotice(''); setError('')
      try {
        const value = await webSearchRequest({ provider, ...(keys[provider] !== undefined ? { apiKey: keys[provider] } : {}), select })
        setConfig(value); setKeys(previous => ({ ...previous, [provider]: '' }))
        setNotice(select ? `已选用 ${providerLabels[provider] || provider}。` : `${providerLabels[provider] || provider} 密钥已保存（不回显）。`)
      } catch (err) { setError(err.message) } finally { setBusy(false) }
    }
    const rateText = row => row.configured ? `本分钟 ${row.rate.used}/${row.rate.max} 次${row.rate.waiting > 0 ? `，${row.rate.waiting} 个请求在等待窗口` : ''}` : '未配置密钥，工具具名不可用'
    return h('section', { 'data-web-search-settings': '', style: { marginTop: 24, padding: 20, border: '1px solid var(--ds-border)', borderRadius: 8 } },
      h('h2', { style: { fontSize: 20, fontWeight: 600 } }, '网络搜索'),
      h('p', { style: { marginTop: 8, color: 'var(--ds-text-muted)' } }, '搜索词先经你确认才发往所选服务商；密钥保存在本机凭据保管，不回显、不落日志。搜索结果来自公开网页，未经核实。'),
      notice && h('p', { role: 'status', style: { marginTop: 12 } }, notice),
      error && h('p', { role: 'alert', style: { marginTop: 12, color: 'var(--ds-danger)' } }, error),
      !config ? h('p', { style: { marginTop: 12, color: 'var(--ds-text-muted)' } }, '正在读取网络搜索状态…')
        : h(React.Fragment, null,
          ['brave', 'tavily'].map(provider => {
            const row = (config.providers || []).find(item => item.name === provider) || { configured: false, rate: { used: 0, max: 30, waiting: 0 } }
            return h('div', { key: provider, style: { marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8 } },
              h('label', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                h('input', { type: 'radio', name: 'web-search-provider', 'aria-label': `选用 ${providerLabels[provider]}`, checked: config.provider === provider, disabled: busy || !row.configured, onChange: () => { void save(provider, true) } }),
                h('strong', null, providerLabels[provider]), h('span', { style: { color: 'var(--ds-text-muted)', fontSize: 12 } }, row.configured ? '已配置 · ' + rateText(row) : rateText(row))),
              h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
                h('input', { type: 'password', 'aria-label': `${providerLabels[provider]} API 密钥`, placeholder: row.configured ? '已保存（输入新值可替换）' : '输入 API 密钥', value: keys[provider] || '', autoComplete: 'off', style: { ...control, flex: 1 }, onChange: event => setKeys(previous => ({ ...previous, [provider]: event.target.value })) }),
                h('button', { type: 'button', style: control, disabled: busy || !(keys[provider] || '').trim(), onClick: () => { void save(provider, false) } }, '保存密钥')))
          })))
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
    source_revision_changed: '源已更新须重审，请刷新并重新选取原件。',
    privacy_pdf_encrypted: '此 PDF 已加密，无法提交复核。', privacy_pdf_uninspectable: '此 PDF 无法可靠读取，未提交复核。',
    privacy_pdf_review_dependency_unavailable: '本机缺少 PDF 复核组件，未生成交付文件。',
    privacy_document_not_signed: '复核尚未签署，没有可领取的原格式文件。', privacy_document_restore_irreversible: 'PDF 与图片采用不可逆烧录，不能还原原值。',
    privacy_document_format_unsupported: '请选择支持的 Word、表格、PDF 或图片文件。'
    ,privacy_rules_not_configured:'尚未配置同一本机规则文件，请在本机引擎设置中保存路径并重启。',privacy_source_changed:'保留的来源文件已改变，不能领取；请重新登记原件。',privacy_review_cancel_required:'请先取消当前复核，再重新处理。',privacy_pending_revision_conflict:'这条记录已更新，请刷新后再操作。',privacy_rule_context_selection_required:'此案件有多个有效规则域，请明确选择本次复核上下文。',privacy_context_archived:'原绑定上下文已归档，请明确选择可用上下文后重开复核。',privacy_rule_context_case_mismatch:'所选规则上下文属于其他案件，不能用于此材料。',privacy_legacy_rule_migration_required:'本次作用域尚有未迁入旧规则，请到规则管理明确迁入原作用域后再复核。',privacy_scope_revision_conflict:'专用规则版本已改变，请重新载入后操作。',privacy_pending_attachment_reselection_required:'请明确确认旧附件由当前选择的来源替代。',rules_revision_conflict:'全局规则已改变，请重新载入表单再保存。'
  }
  const privacyScopeLabels = { 'pi-model-provider': '对话与摘要模型', 'runtime-mcp-provider': '远程工具连接与调用', 'model-provider': '对话与摘要模型', 'runtime-mcp': '远程工具连接与调用', 'runtime-gated-law-updates': '法库在线更新', 'runtime-gated-model-probes': '模型连接测试', 'runtime-gated-support': '诊断上传', 'runtime-plugin-fetch': '插件联网读取', 'desktop-network': '桌面联网请求', 'knowledge-model-provider': '知识库模型处理', 'compliance-model-provider': '合规模型处理' }
  let privacyState = { value: null, error: '' }, privacyPending = null, privacyTimer = null, privacyChanging = false
  const privacyListeners = new Set()
  const publishPrivacy = patch => { privacyState = { ...privacyState, ...patch }; for (const listener of privacyListeners) listener() }
  async function privacyRequest(action, body) {
    const r = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(privacyUrl + action, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(r.body)
    if (!r.ok || value.ok === false) throw Object.assign(new Error(privacyMessages[value.error] || '本机隐私操作未完成，请刷新状态或重试。'),{errors:value.errors})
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
  function DocumentReview({ state, enabled, inputMode='document', navigationTarget }) {
    const configuration = state?.documents, tasks = configuration?.tasks || []
    const textMode=inputMode!=='document',storagePrefix=textMode?'juscite.privacy.text':'juscite.privacy'
    const fileInput = useRef(null)
    const [library,setLibrary]=useState(null),[libraryDoc,setLibraryDoc]=useState(null)
    const [file, setFile] = useState(null),[text,setText]=useState(''), [current, setCurrent] = useState(null), [savedId, setSavedId] = useState(() => localStorage.getItem(storagePrefix+'.documentId') || '')
    const [sourceId,setSourceId]=useState(()=>localStorage.getItem(storagePrefix+'.sourceId')||''),[caseId,setCaseId]=useState(navigationTarget?.caseId||''),[contextId,setContextId]=useState('')
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [responseText, setResponseText] = useState('')
    const active = current && ['preparing', 'review_required'].includes(current.status)
    const labels = { preparing: '正在准备', review_required: '等待人工复核与签署', done: '已签署，可领取', failed: '未完成', cancelled: '已取消',cleanup_failed:'清理失败',cleaned:'已清理',interrupted:'上轮复核已中断，须重新复核' }
    const phases = { starting: '准备任务', 'loading-engine': '加载本机引擎', 'securing-vault': '准备私有存储', 'reading-file': '读取所选文件', 'opening-review': '打开本机复核', reviewing: '等待逐项复核与签署' }
    useEffect(() => {
      if (current || file || !configuration) return
      if(sourceId){let live=true;privacyRequest('job-review',{id:sourceId}).then(value=>{if(live)consumeSource(value)},error=>{if(live)setError(error.message)});return()=>{live=false}}
      const previous = tasks.find(task => task.documentId === savedId)
      if (previous) setCurrent(previous)
      else if (savedId) { localStorage.removeItem(storagePrefix+'.documentId'); setSavedId(''); setNotice('上一轮任务已随本机服务结束，可重新选择材料。') }
    }, [configuration, current?.documentId, savedId,sourceId,Boolean(file)])
    useEffect(() => {
      if (!active) return
      let live = true
      const refresh = async () => {
        try { if(sourceId){const value=await privacyRequest('job-review',{id:sourceId});if(live)consumeSource(value)}else{const value=await privacyRequest('document-status',{documentId:current.documentId});if(live)setCurrent(value)} }
        catch (error) { if (live) setError(error.message) }
      }
      const timer = setInterval(() => { void refresh() }, 1500)
      return () => { live = false; clearInterval(timer) }
    }, [current?.documentId, Boolean(active),sourceId])
    const remember = value => { setCurrent(value); setSavedId(value.documentId); localStorage.setItem(storagePrefix+'.documentId', value.documentId) }
    const consumeSource=value=>{setSourceId(value.source.id);localStorage.setItem(storagePrefix+'.sourceId',value.source.id);setCaseId(value.source.caseId||'');setContextId(value.source.ruleContextId||'');setCurrent({...value.review||value.delivery,sourceName:value.source.displayName,ruleLineage:value.source.ruleLineage})}
    const sourceAction=async(action,fallback)=>{if(sourceId){const value=await privacyRequest(action,{id:sourceId});consumeSource(value);return value.review||value.delivery}const value=await privacyRequest(fallback,{documentId:current.documentId});remember(value);return value}
    const run = async action => { setBusy(true); setError(''); setNotice(''); try { await action() } catch (error) { setError(error.message) } finally { setBusy(false) } }
    const button = (label, onClick, extra = {}) => h('button', { type: 'button', className: 'juscite-privacy-button', disabled: busy, onClick, ...extra }, label)
    async function submit() {
      if (active) throw new Error('请先完成或取消当前复核任务，再提交下一份文件。')
      if(inputMode==='text'&&!text.trim())throw Error('请粘贴需要复核的正文。')
      if(inputMode!=='text'&&!file&&!libraryDoc)throw Error('请选择需要在本机复核的文件。')
      if(file&&file.size>configuration.maxFileBytes)throw Error('文件超过 20 MB 上限。')
      let registered
      if(libraryDoc){
        registered=await privacyRequest('source-document',{documentId:libraryDoc.id,originKind:'docs-docx',expectedRevision:libraryDoc.revision,caseId:caseId||undefined})
      }else{
        const bytes=inputMode==='text'?new TextEncoder().encode(text):new Uint8Array(await file.arrayBuffer())
        registered=await privacyRequest('source-register',{fileName:inputMode==='text'?'粘贴材料.txt':file.name,contentBase64:encodePrivateBytes(bytes),caseId:caseId||null})
      }
      consumeSource(await privacyRequest('source-review',{id:registered.source.id,ruleContextId:contextId||null}))
      setText('');setFile(null);setLibraryDoc(null)
      if(fileInput.current)fileInput.current.value=''
      await refreshPrivacy()
      setNotice('任务已在本机启动。请逐项复核并签署，未签署时不能领取文件。')
    }
    async function loadLibrary(){
      setLibraryDoc(null)
      const params=new URLSearchParams({limit:'100',...(caseId?{caseId}:{})})
      const result=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-docs/documents?'+params,'GET')
      const value=JSON.parse(result.body)
      if(!result.ok||!value.ok)throw Error('未能读取本机文书库。')
      setLibrary(value.documents.filter(doc=>/\.docx$/i.test(doc.attachment_path)&&Number.isSafeInteger(doc.revision)))
    }
    return h('div', { 'data-document-privacy': '' },
      error && h('p', { role: 'alert', className: 'juscite-privacy-error' }, error), notice && h('p', { role: 'status', className: 'juscite-privacy-feedback' }, notice),
      h('div', { className: 'juscite-privacy-columns' },
        h('section', { className: 'juscite-privacy-section' }, h('h2', null, textMode?'正文材料':'原格式文件'),
          inputMode==='text'?h('label',null,'待脱敏文字',h('textarea',{value:text,rows:10,maxLength:state?.maxChars,disabled:busy||Boolean(active),onChange:event=>setText(event.target.value),'aria-label':'待脱敏文字'})):
          h('div', { className: 'juscite-privacy-upload' }, textMode?'UTF-8 文本文件':'Word、表格、PDF 或图片',
            h('input', { ref: fileInput, hidden: true, type: 'file', accept: (textMode?state?.supportedExtensions:configuration?.supportedExtensions)?.join(','), disabled: busy || Boolean(active)|| !configuration?.configured, 'aria-label': textMode?'选择本机文本文件':'选择原格式脱敏文件', onChange: event => {const chosen=event.target.files[0];if(chosen){setFile(chosen);setLibraryDoc(null)}} }),
            button(textMode?'选择文本文件':'选择原格式文件', () => fileInput.current?.click(), { disabled: busy ||Boolean(active)|| !configuration?.configured }),
            h('span', null, file?.name || '文件留在本机，先复核再领取')),
          !textMode&&h(React.Fragment,null,button('从文书库选取 Word 原件',()=>run(loadLibrary),{disabled:busy||Boolean(active)||!configuration?.configured}),
            library&&(library.length?h('label',null,'文书库 Word 原件',h('select',{style:control,value:libraryDoc?.id||'',disabled:busy||Boolean(active),onChange:event=>{
              const selected=library.find(row=>row.id===event.target.value)||null
              setLibraryDoc(selected)
              if(selected){setFile(null);if(fileInput.current)fileInput.current.value=''}
            }},h('option',{value:''},'选择文书'),library.map(row=>h('option',{key:row.id,value:row.id},row.title+' · 版本 '+row.revision)))):h('p',null,'没有可选的 Word 原件。'))),
          h('p', { className: 'juscite-privacy-help' },textMode?'正文和 UTF-8 文本文件使用同一来源、作用域及公开 CLI 复核；输出 TXT，最长 20 MB，页面仅预览不超过 20 万字的已签稿。':configuration?.configured ? '支持 ' + configuration.supportedExtensions.join('、') + '，每份最多 20 MB。Word 与表格按原格式写回；PDF 和图片为不可逆烧录。' : '原格式复核尚未接入。'),
          h(PrivacyRuleBinding,{caseId,onCaseChange:value=>{setCaseId(value);setLibrary(null);setLibraryDoc(null)},contextId,onContextChange:setContextId,disabled:busy||Boolean(active)}),
          button(busy ? '正在提交…' : textMode?'创建本机复核任务':'开始本机文件复核', () => run(submit), { className: 'juscite-privacy-button primary', disabled: busy || !enabled || !configuration?.configured ||(inputMode==='text'?!text.trim():!file&&!libraryDoc)|| Boolean(active) }),
          active && h('p', { className: 'juscite-privacy-help' }, '当前复核尚在进行。可切换页面后回来处理；请先完成或取消，再提交下一份文件。'),
          h('p', { className: 'juscite-privacy-help' }, '关闭本机服务会结束未完成任务。源文件不会被覆盖，复核与映射仍由本机脱敏器保管。')),
        h('section', { className: 'juscite-privacy-section' }, h('h2', null, textMode?'正文复核与交付':'复核与原格式交付'),
          !current ? h('p', { className: 'juscite-privacy-empty' }, '选择文件并开启隐私保护后，在本机逐项复核。签署前没有可领取的交付文件。')
            : h(React.Fragment, null, h('h3', { 'aria-live': 'polite' }, current.reason==='source_revision_changed'?'源已更新须重审':labels[current.status]), h('p', { className: 'juscite-privacy-job' }, current.sourceName || current.documentId),
              current.status === 'preparing' && h('p', { className: 'juscite-privacy-help' }, phases[current.phase] || '正在准备本机复核'),
              current.ruleLineage&&h('p',{className:'juscite-privacy-help'},'本轮已冻结全局、上下文及来源规则版本；更改规则不会改动在审材料。'),
              current.status === 'failed' && h('p', { role: 'alert', className: 'juscite-privacy-error' }, privacyMessages[current.error] || '本机复核未完成，未提供交付文件。请核对引擎与材料后重新提交。'),
              current.reviewUrl && button(textMode?'打开正文本机复核':'打开原格式本机复核', () => run(() => openPrivacyUrl(current.reviewUrl)), { className: 'juscite-privacy-button primary' }),
              sourceId&&current.status==='review_required'&&current.outputMode!=='irreversible-visual-burn'&&h(PrivacyReviewDecisions,{source:{id:sourceId,reviewRef:current.documentId},enabled,onPaused:setNotice}),
              active && button(textMode?'取消当前正文任务':'取消当前文件任务', () => run(async () => { await sourceAction('job-cancel','document-cancel');await refreshPrivacy(); setNotice('任务已取消，本机复核进程已退出。') })),
              current.reason==='source_revision_changed'&&h('p',{role:'status'},'旧签署副本仅供历史查阅。'),
              current.status==='cleanup_failed'&&button('重试清理',()=>run(async()=>remember(await privacyRequest('document-status',{documentId:current.documentId,retryCleanup:true})))),
              current.status!=='cleaned'&&button('刷新文件任务', () => run(()=>sourceAction('job-review','document-status'))),
              sourceId&&['interrupted','cancelled','failed','done'].includes(current.status)&&button('重新打开本机复核',()=>run(async()=>consumeSource(await privacyRequest('source-review',{id:sourceId,restart:true,ruleContextId:contextId||null}))),{disabled:busy||!enabled}),
              !['cancelled','cleanup_failed','cleaned'].includes(current.status) && button(current.reason==='source_revision_changed'?'领取历史签署副本':current.deliveryAvailable ? textMode?'下载已签署正文 TXT':'领取已签署原格式文件' : '检查签署并领取文件', () => run(async () => {
                const value = await sourceAction('job-collect','document-collect')
                if (value.downloadUrl) { await openPrivacyUrl(value.downloadUrl); setNotice(value.reason==='source_revision_changed'?'已打开历史签署副本。':'已打开本机下载，交付文件保持其支持的原格式。') }
                else setNotice('尚无签署后的交付文件，请在本机复核页完成必需项并签署。')
              }), { className: current.deliveryAvailable ? 'juscite-privacy-button primary' : 'juscite-privacy-button', disabled: busy || !enabled }),
              textMode&&current.deliveryAvailable&&typeof current.sanitizedText==='string'&&h('div',null,h('label',null,'已签署脱敏稿',h('textarea',{readOnly:true,rows:9,value:current.sanitizedText,'aria-label':'已签署脱敏稿'})),button('复制已签署脱敏稿',()=>run(async()=>{await navigator.clipboard.writeText(current.sanitizedText);setNotice('已复制本机签署稿；未向模型发送。')}))),
              current.restoration === 'irreversible-visual-burn' ? h('p', { className: 'juscite-privacy-help' }, '此 PDF 或图片以不可逆方式烧录，不提供原值还原。')
                : current.deliveryAvailable && h('details', null, h('summary', null, '在本机还原回复中的代号'), h('p', null, '只还原所选任务对应的回复文字，打开本机 TXT；不修改交付文档，也不把原值回填模型。'),
                  h('textarea', { value: responseText, rows: 5, 'aria-label': '原格式任务的待还原回复', onChange: event => setResponseText(event.target.value) }),
                  button('打开回复的本机还原稿', () => run(async () => { const value = await privacyRequest('document-restore', { documentId: current.documentId, text: responseText }); await openPrivacyUrl(value.restoreUrl); setNotice(`已在本机还原 ${value.restoredTokens} 个代号，仍有 ${value.leftoverCount} 个未还原。`) }), { disabled: busy || !enabled || !responseText.trim() }))))))
  }
  const downloadPrivateBytes=(bytes,name)=>{const href=URL.createObjectURL(new Blob([bytes])),link=document.createElement('a');link.href=href;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(href),1000)}
  const encodePrivateBytes=bytes=>{let binary='';for(let index=0;index<bytes.length;index+=16384)binary+=String.fromCharCode(...bytes.subarray(index,index+16384));return btoa(binary)}
  async function privacyCases(){const reply=await(window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases','GET'),value=JSON.parse(reply.body);if(!reply.ok||!Array.isArray(value.cases))throw Error('案件来源暂不可读取；可继续使用无案件绑定的项目域。');return value.cases}
  function PrivacyRuleBinding({caseId,onCaseChange,contextId,onContextChange,disabled=false}){
    const[cases,setCases]=useState([]),[contexts,setContexts]=useState([]),[failure,setFailure]=useState(''),[loading,setLoading]=useState(false)
    const load=async()=>{setLoading(true);setFailure('');const values=await Promise.allSettled([privacyCases(),privacyRequest('contexts')]);if(values[0].status==='fulfilled')setCases(values[0].value);else setFailure(values[0].reason.message);if(values[1].status==='fulfilled')setContexts(values[1].value.contexts);else setFailure('上下文来源暂不可读取，提交时仍由拥有者核验。');setLoading(false)}
    useEffect(()=>{void load()},[])
    return h('fieldset',{style:{border:'1px solid var(--ds-border)',borderRadius:6,padding:12,margin:'12px 0'}},h('legend',null,'本次材料的规则作用域'),
      h('label',null,'关联案件（可选）',h('select',{style:control,value:caseId||'',disabled,onChange:event=>{onCaseChange(event.target.value);onContextChange('')},'aria-label':'隐私材料关联案件'},h('option',{value:''},'不关联案件'),caseId&&!cases.some(row=>row.id===caseId)&&h('option',{value:caseId},'当前已绑定案件'),cases.map(row=>h('option',{key:row.id,value:row.id},row.title||row.id)))),
      h('label',null,'本次复核上下文',h('select',{style:control,value:contextId||'',disabled,onChange:event=>onContextChange(event.target.value),'aria-label':'本次复核上下文'},h('option',{value:''},'自动：唯一案件域；其余使用全局与来源规则'),contexts.filter(row=>!row.archived&&(!row.caseId||row.caseId===caseId)).map(row=>h('option',{key:row.id,value:row.id},row.name)))),
      h('p',{className:'juscite-privacy-help'},'在审材料不会自动换规则。多个案件域须明确选择；选择其他案件的域会被拒绝。'),failure&&h('p',{role:'status'},failure),h('button',{type:'button',className:'juscite-privacy-button',disabled:loading,onClick:()=>void load()},'刷新规则作用域'))
  }
  const privacyTypeLabels={person_name:'姓名',organization:'机构',case_number:'案号',id_card:'身份证',mobile:'手机号',landline:'固定电话',bank_card:'银行卡',email:'电子邮箱',address:'地址',passport:'护照',credit_code:'信用代码',vehicle_plate:'车牌',secret:'秘密',face:'人脸',seal:'印章'}
  function PrivacyWhitelistType({types=[],value,onChange,label}){return h('label',null,label,h('select',{style:control,value,onChange:event=>onChange(event.target.value),'aria-label':label},h('option',{value:''},'新增白名单前请选择敏感类型'),types.map(type=>h('option',{key:type,value:type},privacyTypeLabels[type]||type))))}
  function PrivacyScopedRules({contexts,sources,legacyRules,globalRevision,onMetadataChanged}){
    const[scope,setScope]=useState('context'),[contextId,setContextId]=useState(''),[sourceId,setSourceId]=useState(''),[data,setData]=useState(null),[extraSources,setExtraSources]=useState([])
    const[id,setId]=useState(''),[type,setType]=useState('regex'),[pattern,setPattern]=useState(''),[value,setValue]=useState(''),[label,setLabel]=useState(''),[track,setTrack]=useState('mask'),[enabled,setEnabled]=useState(true)
    const[entityType,setEntityType]=useState('')
    const[name,setName]=useState(''),[contextName,setContextName]=useState(''),[kind,setKind]=useState('project'),[caseId,setCaseId]=useState(''),[cases,setCases]=useState([]),[caseError,setCaseError]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const[password,setPassword]=useState(''),[file,setFile]=useState(null),[mode,setMode]=useState('merge'),[confirmTarget,setConfirmTarget]=useState(false),[legacyId,setLegacyId]=useState(''),[migrationType,setMigrationType]=useState('regex'),[migrationTrack,setMigrationTrack]=useState('replace'),[enableLegacy,setEnableLegacy]=useState(false)
    const choices=[...sources,...extraSources.filter(row=>!sources.some(source=>source.id===row.id))],target=scope==='context'?{scope,contextId}:{scope,sourceId},targetId=scope==='context'?contextId:sourceId,selectedContext=contexts.find(row=>row.id===contextId),selectedSource=choices.find(row=>row.id===sourceId)
    const load=async()=>{if(!targetId){setData(null);return}const query=new URLSearchParams(target);setData(await privacyRequest('scope-rules?'+query));setId('')}
    useEffect(()=>{void load().catch(failure=>setError(failure.message))},[scope,contextId,sourceId])
    useEffect(()=>setContextName(selectedContext?.name||''),[contextId,selectedContext?.name])
    useEffect(()=>{privacyCases().then(setCases,failure=>setCaseError(failure.message))},[])
    const run=async action=>{setBusy(true);setError('');setNotice('');try{await action()}catch(failure){setError(failure.message)}finally{setBusy(false)}}
    const button=(text,action,extra={})=>h('button',{type:'button',className:'juscite-privacy-button',disabled:busy,onClick:()=>run(action),...extra},text)
    const fields=()=>({type,...(type==='regex'?{pattern,label,track}:{value}),...(type==='whitelist'?{entityType}:{}),enabled})
    const edit=row=>{setId(row.id);setType(row.type);setPattern(row.pattern||'');setValue(row.value||'');setLabel(row.label||'');setTrack(row.track||'mask');setEnabled(row.enabled);setEntityType(row.entityType||'')}
    return h('details',{'data-scoped-rules':''},h('summary',null,'上下文与来源专用规则'),error&&h('p',{role:'alert',className:'juscite-privacy-error'},error),notice&&h('p',{role:'status',className:'juscite-privacy-feedback'},notice),
      h('p',{className:'juscite-privacy-help'},'全局、当前上下文及来源规则共同生效。它们仍由同一公开引擎校验；专用值在原资料库中加密，在审任务冻结其版本。'),
      h('form',{onSubmit:event=>{event.preventDefault();void run(async()=>{const result=await privacyRequest('context-save',{name,kind,caseId:kind==='case'?caseId:null});setContextId(result.context.id);setScope('context');setName('');await onMetadataChanged();setNotice('已在原上下文表登记，尚未给任何材料强行指定此域。')})}},
        h('label',null,'新上下文名称',h('input',{style:control,value:name,onChange:event=>setName(event.target.value),'aria-label':'新上下文名称',required:true})),h('label',null,'上下文类型',h('select',{style:control,value:kind,onChange:event=>setKind(event.target.value),'aria-label':'上下文类型'},h('option',{value:'project'},'项目域'),h('option',{value:'case'},'案件域'))),kind==='case'&&h('label',null,'绑定真实案件',h('select',{style:control,value:caseId,onChange:event=>setCaseId(event.target.value),'aria-label':'规则上下文绑定案件',required:true},h('option',{value:''},'请选择案件'),cases.map(row=>h('option',{key:row.id,value:row.id},row.title||row.id)))),caseError&&h('p',{role:'status'},caseError),h('button',{type:'submit',className:'juscite-privacy-button',disabled:busy||!name.trim()||(kind==='case'&&!caseId)},'登记新上下文')),
      h('label',null,'编辑作用域',h('select',{style:control,value:scope,onChange:event=>{setScope(event.target.value);setData(null);setId('')},'aria-label':'编辑规则作用域'},h('option',{value:'context'},'上下文专用'),h('option',{value:'source'},'来源专用'))),
      scope==='context'
        ? h('label',null,'选择上下文',h('select',{style:control,value:contextId,onChange:event=>setContextId(event.target.value),'aria-label':'专用规则上下文'},h('option',{value:''},'请选择上下文'),contexts.map(row=>h('option',{key:row.id,value:row.id,disabled:row.archived},row.name+(row.archived?'（已归档）':'')))))
        : h('label',null,'选择已有来源',h('select',{style:control,value:sourceId,onChange:event=>setSourceId(event.target.value),'aria-label':'专用规则来源'},h('option',{value:''},'请选择来源'),choices.map(row=>h('option',{key:row.id,value:row.id},row.displayName+(row.legacy?'（旧来源）':''))))),
      selectedSource?.legacySourceId&&h('p',null,'当前来源继承旧来源规则。',button('编辑其原来源规则',async()=>{const result=await privacyRequest('source?id='+encodeURIComponent(selectedSource.legacySourceId));setExtraSources(rows=>[...rows,result.source]);setSourceId(result.source.id)})),
      scope==='context'&&selectedContext&&!selectedContext.archived&&h('div',null,h('label',null,'当前上下文名称',h('input',{style:control,value:contextName,onChange:event=>setContextName(event.target.value),'aria-label':'当前上下文名称'})),button('保存上下文名称',async()=>{await privacyRequest('context-save',{...selectedContext,name:contextName,expectedRevision:data?.revision??selectedContext.revision});await onMetadataChanged();await load()}),button('归档此上下文',async()=>{if(!confirm('归档后，仍绑定此上下文的材料会要求重新选择，不能悄悄忽略其规则。'))return;await privacyRequest('context-save',{...selectedContext,expectedRevision:data?.revision??selectedContext.revision,archived:true});setContextId('');setData(null);await onMetadataChanged();setNotice('上下文已归档，原记录和规则保留。')})),
      contexts.some(row=>row.archived)&&h('details',null,h('summary',null,'恢复已归档上下文'),contexts.filter(row=>row.archived).map(row=>button('恢复上下文 '+row.name,async()=>{await privacyRequest('context-save',{...row,expectedRevision:row.revision,archived:false});await onMetadataChanged()},{key:row.id}))),
      data&&h(React.Fragment,null,h('p',null,'当前作用域版本：',data.revision),(type==='whitelist'||file)&&h(PrivacyWhitelistType,{types:data.entityTypes,value:entityType,onChange:setEntityType,label:'专用白名单敏感类型'}),h('ul',null,data.rules.map(row=>h('li',{key:row.id},h('strong',null,row.label||({regex:'正则',blacklist:'黑名单',whitelist:'白名单'}[row.type])),h('code',null,' '+(row.pattern||row.value)),' · ',row.enabled?'启用':'停用',button('编辑专用规则 '+row.id,async()=>edit(row)),button(row.enabled?'停用专用规则 '+row.id:'启用专用规则 '+row.id,async()=>{await privacyRequest('scope-rule-save',{...target,expectedRevision:data.revision,...row,enabled:!row.enabled});await load()}),button('删除专用规则 '+row.id,async()=>{if(!confirm('删除此专用规则？其他作用域不会修改。'))return;await privacyRequest('scope-rule-delete',{...target,id:row.id,expectedRevision:data.revision});await load()})))),
        h('form',{onSubmit:event=>{event.preventDefault();void run(async()=>{await privacyRequest('scope-rule-save',{...target,expectedRevision:data.revision,...(id?{id}:{}),...fields()});await load();setPattern('');setValue('');setLabel('');setNotice('专用规则已保存；现有在审任务仍使用技术储备原型本。')})}},h('label',null,'专用规则类型',h('select',{style:control,value:type,onChange:event=>setType(event.target.value),'aria-label':'专用规则类型'},h('option',{value:'regex'},'正则'),h('option',{value:'blacklist'},'精确黑名单'),h('option',{value:'whitelist'},'精确白名单'))),type==='regex'?h(React.Fragment,null,h('label',null,'专用匹配正则',h('input',{style:control,value:pattern,onChange:event=>setPattern(event.target.value),'aria-label':'专用匹配正则',required:true})),h('label',null,'专用规则名称',h('input',{style:control,value:label,onChange:event=>setLabel(event.target.value)})),h('label',null,'专用处理轨道',h('select',{style:control,value:track,onChange:event=>setTrack(event.target.value)},h('option',{value:'mask'},'遮盖'),h('option',{value:'replace'},'代号替换')))):h('label',null,'专用精确匹配值',h('input',{style:control,value,onChange:event=>setValue(event.target.value),'aria-label':'专用精确匹配值',required:true})),h('label',null,h('input',{type:'checkbox',checked:enabled,onChange:event=>setEnabled(event.target.checked)}),'启用此专用规则'),h('button',{type:'submit',className:'juscite-privacy-button primary',disabled:busy},id?'保存专用规则修改':'添加专用规则')),
        h('details',null,h('summary',null,'专用规则加密包'),h('label',null,'专用规则包密码',h('input',{style:control,type:'password',autoComplete:'new-password',value:password,onChange:event=>setPassword(event.target.value),'aria-label':'专用规则包密码'})),button('导出当前专用规则',async()=>{const result=await privacyRequest('scope-rules-export',{...target,password});downloadPrivateBytes(Uint8Array.from(atob(result.contentBase64),character=>character.charCodeAt(0)),'privacy-scope.lvrules');setPassword('')}),h('input',{type:'file',accept:'.lvrules','aria-label':'选择专用规则包',onChange:event=>setFile(event.target.files[0]||null)}),h('label',null,'专用规则导入方式',h('select',{style:control,value:mode,onChange:event=>setMode(event.target.value)},h('option',{value:'merge'},'只补充，保留现有规则'),h('option',{value:'replace'},'替换当前作用域规则'))),h('label',null,h('input',{type:'checkbox',checked:confirmTarget,onChange:event=>setConfirmTarget(event.target.checked),'aria-label':'确认专用规则导入落点'}),'确认导入到当前明确选中的作用域，包内 ID 不决定落点'),button('导入到当前专用作用域',async()=>{if(file.size>6*1024*1024)throw Error('规则包超过6 MB上限。');await privacyRequest('scope-rules-import',{...target,password,mode,expectedRevision:data.revision,confirmTarget,whitelistEntityType:entityType,contentBase64:encodePrivateBytes(new Uint8Array(await file.arrayBuffer()))});setPassword('');setFile(null);setConfirmTarget(false);await load();setNotice('专用规则包已校验并写入当前作用域。')},{disabled:busy||!file||!confirmTarget}))),
      h('h3',null,'显式迁入旧规则'),h('p',{className:'juscite-privacy-help'},'旧匹配值在本机解密后原样作为新字面值，原记录保留，不改变原作用域。请明确确认新的遮盖或代号方式；已迁入规则不会因重试覆盖人工修改。'),
      h('label',null,'待迁入旧规则',h('select',{style:control,value:legacyId,onChange:event=>setLegacyId(event.target.value),'aria-label':'待迁入旧规则'},h('option',{value:''},'请选择旧规则'),legacyRules.map(row=>h('option',{key:row.id,value:row.id,disabled:!!row.migratedTo},(row.contextName||row.scope)+' · '+row.entityType+' · '+row.valuePreview+(row.migratedTo?'（已迁入）':''))))),h('label',null,'迁入后的类型',h('select',{style:control,value:migrationType,onChange:event=>setMigrationType(event.target.value)},h('option',{value:'regex'},'精确字面值正则'),h('option',{value:'blacklist'},'精确黑名单'),h('option',{value:'whitelist'},'精确白名单'))),migrationType==='regex'&&h('label',null,'迁入处理轨道',h('select',{style:control,value:migrationTrack,onChange:event=>setMigrationTrack(event.target.value)},h('option',{value:'replace'},'代号替换'),h('option',{value:'mask'},'遮盖'))),h('label',null,h('input',{type:'checkbox',checked:enableLegacy,onChange:event=>setEnableLegacy(event.target.checked)}),'若原全局名单规则已停用，明确允许此次启用'),
      button('确认并迁入旧规则',async()=>{const old=legacyRules.find(row=>row.id===legacyId);if(!old||!confirm('确认按所选新处理方式迁入该旧规则，并保持其原作用域？'))return;const target=old.scope==='source'?{scope:'source',sourceId:old.sourceId}:old.scope==='context'?{scope:'context',contextId:old.contextId}:null,revision=target?(await privacyRequest('scope-rules?'+new URLSearchParams(target))).revision:globalRevision;const result=await privacyRequest('scope-rule-migrate',{id:old.id,targetType:migrationType,track:migrationTrack,expectedRevision:revision,confirmMigration:true,enable:enableLegacy});await onMetadataChanged();if(target){setScope(target.scope);if(target.scope==='context')setContextId(target.contextId);else setSourceId(target.sourceId)}setNotice(result.created?'已显式迁入原作用域，请人工核对新规则。':'此旧规则已迁入，未覆盖后续人工修改。')},{disabled:busy||!legacyId}),
      h('details',{'data-rules-collab-help':'',style:{marginTop:12}},h('summary',null,'AI 协作改规则（防泄密指导）'),h('p',null,'只共享规则和虚构样本，不发送真实合同。改完规则在 Juscite 的规则页点应用（rules apply），不要手工覆盖规则文件；不新增每轮确认弹窗；试改失败可恢复旧 revision。'),h('blockquote',{style:{padding:10,borderLeft:'3px solid var(--ds-border)'}},'我想修改 Juscite 的合同脱敏规则。请只按我的要求修改下面的规则清单，保留其他规则、表格结构和程序需要的字段，不修改程序代码。请返回可以直接回填并经规则页应用的完整 Markdown 内容，不要省略未修改的部分，不要用代码围栏包裹全文；最后单独说明改动和用虚构信息测试的方法。只共享规则和虚构样本，不含真实合同。我的修改要求是：【在这里填写】。以下是当前规则文件的全部内容：【在这里粘贴】。')))
  }
  function PrivacyReviewDecisions({source,enabled,onPaused,imported=[]}){
    const [review,setReview]=useState(null),[index,setIndex]=useState(''),[scope,setScope]=useState('source'),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState('')
    useEffect(()=>{setReview(null);setIndex('');setScope('source');setConfirmed(false);setNotice('');setError('')},[source.id,source.reviewRef])
    const load=async()=>{const value=await privacyRequest('review-candidates',{id:source.id});setReview(value);setConfirmed(false);if(value.persistenceAvailable===false)setScope('occurrence');setIndex(current=>value.candidates.some(row=>String(row.index)===current)?current:'')}
    const messages={privacy_rule_persistence_unavailable:'暂时无法记住修改；请选择“仅本次”，或检查本机规则设置后刷新。尚未改动这处候选。',privacy_review_owner_unavailable:'暂时无法连接本机复核，请检查引擎设置后重新进入。',privacy_review_high_risk_whitelist_forbidden:'该高风险类型不能保存为持久白名单；当前误报仍可选择“仅本次”纠正。',privacy_review_type_occurrence_only:'当前类型没有明确的十五类对应，请选择“仅本次”。',privacy_review_reference_conflict:'本次复核已更换，请重新载入候选并核对。',privacy_review_revision_conflict:'本机复核已有变化，请刷新候选并重新核对。',privacy_scope_revision_conflict:'规则版本已有变化，请刷新候选后重试。',privacy_visual_review_scope_unavailable:'视觉材料请在其本机复核页处理；这里不把框选误报冒充文本白名单。'}
    const run=async action=>{setBusy(true);setError('');try{await action()}catch(failure){setError(messages[failure.message]||failure.message)}finally{setBusy(false)}}
    return h('section',{'aria-label':'复核误报决定'},h('h4',null,'本次误报与规则复用'),h('p',null,'请先打开上方本机复核页，对照候选类型及同一位置范围 [起点,终点) 核对对象。这里不显示原文；此操作不签署或交付材料。'),h('button',{type:'button',className:'juscite-privacy-button',disabled:busy||!enabled,onClick:()=>run(load)},'载入本机复核候选'),error&&h('p',{role:'alert'},error),notice&&h('p',{role:'status'},notice),review?.persistenceAvailable===false&&h('p',{role:'status'},review.persistenceError==='privacy_rules_timeout'?'读取已有规则超时，暂时无法记住修改；仅本次纠正仍可用。请稍后刷新。':'本机规则暂不可用，暂时无法记住修改；仅本次纠正仍可用。请检查规则文件与本机引擎设置。'),review&&h('form',{onSubmit:event=>{event.preventDefault();void run(async()=>{const value=await privacyRequest('review-decision',{id:source.id,index:Number(index),ruleScope:scope,confirmReviewed:confirmed,expectedReviewRef:review.reviewRef,expectedEventCount:review.eventCount,expectedRevision:review.revisions[scope]});setNotice(value.partial?(value.error==='privacy_review_concurrent_decision'?'本次决定与其他编辑交错，复核已暂停；保留来源及决定记录，需重新启动并核对，不会交付。':(value.ruleApplied?'本次决定及全局规则已生效，但登记回执未完成：':'本次决定已应用，但规则尚未保存：')+value.error+'。刷新后可重试；尚未签署。'):scope==='occurrence'?'仅保留本次候选，未新增持久规则；尚未签署。':value.deduped?(value.ruleActive===false?'已有相同规则已被人工停用，本次未启用或提升版本；尚未签署。':'已有相同规则，未重复新增或提升版本；尚未签署。'):'本次决定已应用，并保存到所选作用域；后续复核使用新规则，尚未签署。');if(value.reviewPaused){setReview(null);setConfirmed(false);onPaused('复核已暂停，来源与决定记录已保留；请从此来源重新启动并核对，尚未签署或交付。');return}await load()})}},
      h('label',null,'本机复核候选',h('select',{'aria-label':'本机复核候选',style:control,value:index,onChange:event=>{setIndex(event.target.value);setConfirmed(false)}},h('option',{value:''},'请核对位置后选择'),review.candidates.filter(row=>row.status==='active').map(row=>h('option',{key:row.index,value:String(row.index)},row.type+' · ['+row.start+','+row.end+')'+(imported.some(item=>item.type===row.type&&item.start===row.start&&item.end===row.end)?' · 批量候选':'')+(row.action==='keep'?' · 已保留本次':''))))),
      h('label',null,'误报决定作用域',h('select',{'aria-label':'误报决定作用域',style:control,value:scope,onChange:event=>{setScope(event.target.value);setConfirmed(false)}},h('option',{value:'source',disabled:review.persistenceAvailable===false},'当前来源（默认）'),h('option',{value:'occurrence'},'仅本次候选，不保存规则'),h('option',{value:'context',disabled:!review.contextId||review.persistenceAvailable===false},'当前已绑定上下文'),h('option',{value:'global',disabled:review.persistenceAvailable===false},'全局（明确选择后生效）'))),
      h('label',null,h('input',{type:'checkbox',checked:confirmed,onChange:event=>setConfirmed(event.target.checked)}),'我已在本机复核页核对相同类型和位置范围，并确认这是误报。'),h('button',{type:'submit',className:'juscite-privacy-button',disabled:busy||!enabled||index===''||!confirmed},'确认误报并保存所选作用域')))
  }
  function PrivacyAdministration({enabled}){
    const [tab,setTab]=useState('configuration'),[configuration,setConfiguration]=useState(null),[engineRoot,setEngineRoot]=useState(''),[vault,setVault]=useState(''),[rulesPath,setRulesPath]=useState(''),[policy,setPolicy]=useState('balanced')
    const [sources,setSources]=useState([]),[pending,setPending]=useState([]),[history,setHistory]=useState([]),[rules,setRules]=useState(null),[globalDraftRevision,setGlobalDraftRevision]=useState(null),[contexts,setContexts]=useState([]),[selected,setSelected]=useState(null)
    const [pattern,setPattern]=useState(''),[ruleId,setRuleId]=useState(''),[ruleLabel,setRuleLabel]=useState(''),[track,setTrack]=useState('mask'),[blacklist,setBlacklist]=useState(''),[whitelist,setWhitelist]=useState(''),[password,setPassword]=useState(''),[ruleFile,setRuleFile]=useState(null),[replace,setReplace]=useState(false)
    const [whitelistEntityType,setWhitelistEntityType]=useState(''),[mdFile,setMdFile]=useState(null),[mdErrors,setMdErrors]=useState([])
    const [prompt,setPrompt]=useState(''),[pendingCaseId,setPendingCaseId]=useState(''),[pendingContextId,setPendingContextId]=useState(''),[confirmAttachments,setConfirmAttachments]=useState(false),[selectedSources,setSelectedSources]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const [batchFiles,setBatchFiles]=useState([]),[batchResult,setBatchResult]=useState([])
    const importBatch=async()=>{
      const files=new Map(batchFiles.map(file=>[file.webkitRelativePath.split('/').slice(1).join('/'),file]))
      const read=async name=>{const file=files.get(name);if(!file||file.size>10*1024*1024)throw Error('批量产物缺失或超过 10 MB');return JSON.parse(await file.text())}
      const manifest=await read('batch-report.json')
      if(manifest.schemaVersion!=='batch-report/v1'||!Array.isArray(manifest.results)||manifest.results.length>500)throw Error('批量清单格式不符')
      const results=[]
      for(const entry of manifest.results){
        if(entry.status!=='done'){results.push({file:entry.file,status:entry.status});continue}
        try{
          if(typeof entry.report!=='string'||!entry.report.endsWith('.report.json')||typeof entry.selection!=='string'||!entry.selection.endsWith('.selection.json'))throw Error('产物类型不符')
          const selection=await read(entry.selection), report=await read(entry.report)
          const matches=sources.filter(item=>!item.legacy&&item.sha256===selection.sourceSha256&&item.displayName===entry.file)
          const source=matches.find(item=>item.id===selected?.source?.id)||(matches.length===1?matches[0]:null)
          if(!source){results.push({file:entry.file,status:'done',selection:{}});continue}
          results.push({file:entry.file,status:'done',sourceId:source.id,caseId:source.caseId,report:{sha256:report.source?.sha256,ref:entry.report},
            selection:{schema:selection.schema,status:selection.status,source:selection.source,sourceSha256:selection.sourceSha256,
              items:selection.items.map(({type,offset})=>({type,offset}))}})
        }catch{results.push({file:entry.file,status:'failed'})}
      }
      setBatchResult((await privacyRequest('batch-import',{schemaVersion:manifest.schemaVersion,results})).results)
    }
    const hintText=hint=>hint&&(hint.hint?'疑似已脱敏':'不确定：未检出占位符')+'（扫描范围：'+
      hint.scanned.map(part=>part.part+' '+part.bytes+' 字节').join('、')+(hint.complete?'':'；未全面扫描')+'）'
    const load=async()=>{
      if(tab==='configuration'){if(typeof window.dsGui.getAnonymizerConfiguration!=='function')throw Error('当前桌面版本没有本机引擎配置入口。');const value=await window.dsGui.getAnonymizerConfiguration();setConfiguration(value);setEngineRoot(value.documentReview.engineRoot||'');setVault(value.documentReview.vaultDir);setRulesPath(value.documentReview.rulesFile);setPolicy(value.policy)}
      else if(tab==='rules'){const value=await privacyRequest('rules');setRules(value);setGlobalDraftRevision(value.revision);setBlacklist(value.blacklist.join('\n'));setWhitelist(value.whitelist.join('\n'));setContexts((await privacyRequest('contexts')).contexts);setSources((await privacyRequest('sources?pageSize=500')).sources)}
      else{const values=await Promise.all([privacyRequest('sources?pageSize=500'),privacyRequest('pending'),privacyRequest('history')]);setSources(values[0].sources);setPending(values[1].items);setHistory(values[2].items)}
    }
    useEffect(()=>{void load().catch(failure=>setError(failure.message))},[tab])
    useEffect(()=>{if(!selected||!['preparing','review_required'].includes(selected.review?.status))return;let live=true;const timer=setInterval(()=>{const action=selected.kind==='source'?'job-review':'pending-review',id=selected.kind==='source'?selected.source.id:selected.id;void privacyRequest(action,{id}).then(value=>{if(live)setSelected({...value,kind:selected.kind,id:selected.id})},failure=>{if(live)setError(failure.message)})},1500);return()=>{live=false;clearInterval(timer)}},[selected?.kind,selected?.id,selected?.source?.id,selected?.review?.status])
    const run=async action=>{setBusy(true);setError('');setNotice('');try{await action()}catch(failure){setError(failure.message)}finally{setBusy(false)}}
    const button=(label,action,extra={})=>h('button',{type:'button',className:'juscite-privacy-button',disabled:busy,onClick:()=>run(action),...extra},label)
    const apply=async change=>{await privacyRequest('rules-apply',{revision:globalDraftRevision??rules.revision,...change});await load();setNotice('已更新同一本机规则文件。后续 CLI 复核使用新版本；现有已启动任务不会偷偷换规则。')}
    const metadataChanged=async()=>{const values=await Promise.all([privacyRequest('contexts'),privacyRequest('rules'),privacyRequest('sources?pageSize=500')]);setContexts(values[0].contexts);setRules(values[1]);setSources(values[2].sources)}
    const inspect=async(source,action)=>{const value=await privacyRequest(action,{id:source.id,...(action==='source-review'?{restart:true}:{})});setSelected({...value,kind:'source'});await load();const result=value.review||value.delivery;if(result?.downloadUrl)await openPrivacyUrl(result.downloadUrl)}
    const showReview=value=>{if(!value)return null;return h('div',null,h('p',{role:'status'},value.reason==='source_revision_changed'?'源已更新须重审。可领取历史签署副本。':value.status==='cleanup_failed'?'清理失败。':value.status==='interrupted'?'复核已中断，必须重新复核。':value.status==='done'?'已签署，可本机领取。':'尚未签署或未完成复核，不可交付。'),value.outputMode==='irreversible-visual-burn'&&h('p',{className:'juscite-privacy-help'},'PDF 和图片请在本机视觉复核页逐框处理；输出不可逆，不在此记住文字误报。'),value.status==='cleanup_failed'&&button('重试清理',async()=>{await privacyRequest('document-status',{documentId:value.documentId,retryCleanup:true});await inspect(selected.source,'job-review')}),value.reviewUrl&&button('打开选中记录的本机复核',()=>openPrivacyUrl(value.reviewUrl)),value.downloadUrl&&button('打开已签署本机文件',()=>openPrivacyUrl(value.downloadUrl)))}
    return h('section',{'data-privacy-administration':''},h('h2',null,'本机引擎与资料管理'),h('div',{className:'juscite-privacy-source'},[['configuration','引擎设置'],['sources','来源与待发'],['rules','规则']].map(([key,label])=>button(label,async()=>{setTab(key);setSelected(null);setError('')},{key,'aria-pressed':tab===key}))),
      error&&h('p',{role:'alert',className:'juscite-privacy-error'},error),notice&&h('p',{role:'status',className:'juscite-privacy-feedback'},notice),
      tab==='configuration'?h('section',null,h('p',{className:'juscite-privacy-help'},'软件接入不代表模型可用。保存会重启本机服务并结束未完成的复核；已登记来源仍保留。原文和身份映射不会发往模型。'),configuration&&h('form',{onSubmit:event=>{event.preventDefault();void run(async()=>{if(!confirm('保存并重新连接本机脱敏服务？进行中的复核将结束，原件和已登记记录会保留。'))return;if(typeof window.jusciteEnsureStepUp!=='function'||await window.jusciteEnsureStepUp()===false)throw Error('需要重新验证本机身份。');const value=await window.dsGui.setAnonymizerConfiguration({engineRoot,vaultDir:vault,rulesFile:rulesPath,policy});setConfiguration(value);setEngineRoot(value.documentReview.engineRoot||'');const auditPartial=value.nativeAudit?.recorded===false;if(value.restartRequired){const reply=await window.dsGui.reconnectRuntime({forceRestart:true});if(reply?.ready!==true)throw Error((auditPartial?'设置已保存，操作日志未落账；':'配置已保存，')+'但本机服务尚未就绪；未声称已应用。')}await refreshPrivacy();setNotice((auditPartial?'设置已保存，操作日志未落账。':'已保存并等待到本机服务就绪。')+'请再核对当前引擎状态；这不代表模型或交付已就绪。')})}},
        h('label',null,'本机引擎包目录（留空使用随包引擎）',h('input',{style:control,value:engineRoot,onChange:event=>setEngineRoot(event.target.value),'aria-label':'本机引擎包目录',disabled:busy||configuration.readonly})),button('选择本机引擎包目录',async()=>{if(typeof window.dsGui.pickAnonymizerDirectory!=='function')throw Error('当前桌面版本没有本机引擎目录选择器。');const value=await window.dsGui.pickAnonymizerDirectory(engineRoot||undefined);if(!value.canceled)setEngineRoot(value.path)},{disabled:busy||configuration.readonly}),button('使用随包引擎',async()=>setEngineRoot(''),{disabled:busy||configuration.readonly||!engineRoot}),h('p',{className:'juscite-privacy-help'},'可选择已有本机交付包的原目录，仅连接其引擎和模型，不读取原包中的原件、身份映射或旧资料库。本页下方的私有资料目录与规则文件继续独立使用。清空目录并保存可恢复随包引擎。'),
        h('label',null,'当前引擎目录（只读）',h('input',{style:control,readOnly:true,value:configuration.documentReview.anonymizerRoot})),h('label',null,'运行器（本产品私有 Node）',h('input',{style:control,readOnly:true,value:configuration.documentReview.nodeExecutable})),
        h('label',null,'本机私有资料目录',h('input',{style:control,value:vault,onChange:event=>setVault(event.target.value),'aria-label':'本机私有资料目录'})),h('label',null,'唯一规则文件',h('input',{style:control,value:rulesPath,onChange:event=>setRulesPath(event.target.value),'aria-label':'唯一规则文件'})),h('label',null,'默认策略',h('select',{style:control,value:policy,onChange:event=>setPolicy(event.target.value)},['light','balanced','max'].map(key=>h('option',{key,value:key},key)))),h('button',{type:'submit',className:'juscite-privacy-button primary',disabled:busy||configuration.readonly},'保存并重启本机服务')),button('刷新引擎设置',load),button('检查引擎就绪',async()=>{const value=await privacyRequest('engine-readiness',{});setNotice(value.reason==='model_unavailable'?'当前缺少可分发 NER 模型，能复核但不能签署交付。':value.deliveryPrerequisitesAvailable?'本机模型与运行依赖已核验，仍须逐份人工复核签署。':'引擎尚未就绪：'+(value.reason||'UNKNOWN'))}))
      :tab==='rules'?h('section',null,h('p',{className:'juscite-privacy-help'},'此处管理全局、上下文和来源规则，原旧规则需明确迁入原作用域。正常来源复核使用版本快照；历史独立文本工具不会被冒充为支持专用规则。'),rules&&h(React.Fragment,null,h(PrivacyScopedRules,{contexts,sources,legacyRules:rules.legacy?.rules||[],globalRevision:rules.revision,onMetadataChanged:metadataChanged}),h('h3',null,'全局规则'),button('重新载入全局规则表单',load),h('p',null,'当前版本：',rules.revision),h('div',{style:{overflowX:'auto'}},h('table',{style:{width:'100%',textAlign:'left'}},h('thead',null,h('tr',null,['名称 / ID','模式','状态','操作'].map(label=>h('th',{key:label},label)))),h('tbody',null,rules.rules.map(rule=>h('tr',{key:rule.id},h('td',null,rule.label||rule.id),h('td',null,h('code',null,rule.pattern)),h('td',null,rule.enabled===false?'停用':'启用'),h('td',null,button('编辑 '+rule.id,async()=>{setRuleId(rule.id);setPattern(rule.pattern);setRuleLabel(rule.label||'');setTrack(rule.track||'mask')}),button(rule.enabled===false?'启用 '+rule.id:'停用 '+rule.id,()=>apply({update:[{...rule,enabled:rule.enabled===false}]})),button('删除 '+rule.id,async()=>{if(confirm('删除这条全局规则？'))await apply({remove:[rule.id]})}))))))),
        h('form',{onSubmit:event=>{event.preventDefault();void run(async()=>{const rule={id:ruleId,pattern,label:ruleLabel,track,enabled:true};await apply(rules.rules.some(item=>item.id===ruleId)?{update:[rule]}:{add:[rule]});setRuleId('');setPattern('');setRuleLabel('')})}},h('label',null,'规则 ID',h('input',{style:control,required:true,value:ruleId,onChange:event=>setRuleId(event.target.value),'aria-label':'规则 ID'})),h('label',null,'匹配正则',h('input',{style:control,required:true,value:pattern,onChange:event=>setPattern(event.target.value),'aria-label':'匹配正则'})),h('label',null,'规则名称',h('input',{style:control,value:ruleLabel,onChange:event=>setRuleLabel(event.target.value)})),h('label',null,'处理轨道',h('select',{style:control,value:track,onChange:event=>setTrack(event.target.value)},h('option',{value:'mask'},'遮盖'),h('option',{value:'replace'},'代号替换'))),h('button',{type:'submit',className:'juscite-privacy-button primary',disabled:busy},'保存规则')),
        h(PrivacyWhitelistType,{types:rules.entityTypes,value:whitelistEntityType,onChange:setWhitelistEntityType,label:'全局白名单敏感类型'}),h('p',null,'新增或从旧包导入白名单必须明确类型；高风险类型不能加入持久白名单。每批新增值按所选类型核对。'),h('div',{className:'juscite-privacy-columns'},h('label',null,'黑名单（每行一个完整值）',h('textarea',{value:blacklist,onChange:event=>setBlacklist(event.target.value),'aria-label':'规则黑名单'})),h('label',null,'白名单（每行一个完整值）',h('textarea',{value:whitelist,onChange:event=>setWhitelist(event.target.value),'aria-label':'规则白名单'}))),button('保存黑白名单',()=>{const values=text=>[...new Set(text.split('\n').map(value=>value.trim()).filter(Boolean))],nextBlack=values(blacklist),nextWhite=values(whitelist);return apply({whitelistEntityType,blacklist:{add:nextBlack.filter(value=>!rules.blacklist.includes(value)),remove:rules.blacklist.filter(value=>!nextBlack.includes(value))},whitelist:{add:nextWhite.filter(value=>!rules.whitelist.includes(value)),remove:rules.whitelist.filter(value=>!nextWhite.includes(value))}})}),
        h('details',null,h('summary',null,'Markdown 规则清单'),
          button('导出 MD',async()=>{const value=await privacyRequest('rules-export',{format:'markdown'});downloadPrivateBytes(new TextEncoder().encode(value.content),'privacy-rules.md')}),
          h('input',{type:'file',accept:'.md,text/markdown','aria-label':'选择 Markdown 规则清单',onChange:event=>{setMdFile(event.target.files[0]||null);setMdErrors([])}}),
          button('导入 MD',async()=>{
            setMdErrors([])
            if(mdFile.size>6*1024*1024)throw Error('规则清单超过 6 MB 上限。')
            if(!confirm('用此 Markdown 清单替换当前全局规则？'))return
            try{await privacyRequest('rules-import',{format:'markdown',content:await mdFile.text(),revision:globalDraftRevision??rules.revision,confirmReplace:true,whitelistEntityType})}
            catch(failure){if(!failure.errors?.length)throw failure;setMdErrors(failure.errors);return}
            setMdFile(null);await load();setNotice('已校验并导入全局规则。')
          },{disabled:busy||!mdFile}),
          mdErrors.length>0&&h('ul',{role:'alert'},mdErrors.map(({line,code})=>h('li',{key:line+'-'+code},'第 '+line+' 行 '+code)))),
        h('details',null,h('summary',null,'加密规则包导入 / 导出'),h('label',null,'规则包密码',h('input',{style:control,type:'password',autoComplete:'new-password',value:password,onChange:event=>setPassword(event.target.value),'aria-label':'规则包密码'})),button('导出加密规则包',async()=>{const value=await privacyRequest('rules-export',{password});downloadPrivateBytes(Uint8Array.from(atob(value.contentBase64),character=>character.charCodeAt(0)),'privacy-rules.lvrules');setPassword('')}),h('input',{type:'file',accept:'.lvrules','aria-label':'选择加密规则包',onChange:event=>setRuleFile(event.target.files[0]||null)}),h('label',null,h('input',{type:'checkbox',checked:replace,onChange:event=>setReplace(event.target.checked)}),'确认用此包替换当前全局规则'),button('导入加密规则包',async()=>{await privacyRequest('rules-import',{password,whitelistEntityType,contentBase64:encodePrivateBytes(new Uint8Array(await ruleFile.arrayBuffer())),revision:globalDraftRevision??rules.revision,confirmReplace:replace});setPassword('');setRuleFile(null);setReplace(false);await load();setNotice('已由公开规则 owner 原子校验并导入。')},{disabled:busy||!ruleFile||!replace})),
        h('p',{className:'juscite-privacy-help'},'旧规则 ',rules.legacy?.count||0,' 条；上下文 ',contexts.length,' 个。未迁入的适用旧规则会拦住复核，不会静默忽略。'),rules.legacy?.rules.map(rule=>h('p',{key:rule.id},(rule.contextName||rule.scope)+' · '+rule.entityType+' · '+rule.valuePreview+(rule.migratedTo?' · 已明确迁入，旧行保留只读':' · 待明确迁入，原行只读')))))
      :h('section',null,button('刷新来源与待发记录',load),
        h('details',null,h('summary',null,'导入本机批量复核候选'),h('p',null,'若同名同内容的材料分属多个来源，请先在下方查看本次要导入的来源。'),h('label',null,'选择 CLI 批量输出目录',
          h('input',{type:'file',webkitdirectory:'',multiple:true,onChange:event=>{setBatchFiles(Array.from(event.target.files));setBatchResult([])}})),
          button('导入候选',importBatch,{disabled:busy||!enabled||!batchFiles.length}),
          batchResult.length>0&&h('ul',null,batchResult.map((row,index)=>h('li',{key:index},row.file+' · '+({done:'成功',failed:'失败',skipped:'跳过'}[row.status]||row.status),
            row.status==='done'?' · 待人工复核 '+row.pendingCandidates+' 项':'',row.reason?' · '+row.reason:'')))),
        h('h3',null,'已登记来源'),sources.length?h('ul',null,sources.map(source=>h('li',{key:source.id},h('strong',null,source.displayName),' · ',source.legacy?'旧记录，需当前复核':source.caseId?'已关联案件':'本机材料',source.lineage?.docRevision!=null&&h('span',null,' · 版本 '+source.lineage.docRevision),selected?.source?.id===source.id&&(selected.delivery||selected.review)?.reason==='source_revision_changed'&&h('strong',null,' · 源已更新须重审'),button('查看 '+source.displayName,()=>inspect(source,'job-review')),button('复核 '+source.displayName,()=>inspect(source,'source-review'),{disabled:busy||!enabled}),button('取消 '+source.displayName,()=>inspect(source,'job-cancel')),button('领取 '+source.displayName,()=>inspect(source,'job-collect'),{disabled:busy||!enabled})))):h('p',null,'尚未登记来源。使用原格式文件入口提交后，来源会保留在这里。'),selected?.kind==='source'&&h('div',null,showReview(selected.review||selected.delivery),
          (selected.hint||(selected.delivery||selected.review)?.redactedHint)&&h('p',{role:'status'},hintText(selected.hint||(selected.delivery||selected.review).redactedHint)),
          (selected.review?.importedCandidates||selected.importedCandidates)?.length>0&&h('details',null,h('summary',null,'批量候选，待人工复核 '+(selected.review?.importedCandidates||selected.importedCandidates).length+' 项'),
            h('ul',null,(selected.review?.importedCandidates||selected.importedCandidates).map((item,index)=>h('li',{key:index},item.type+' · ['+item.start+','+item.end+')'))))),selected?.kind==='source'&&selected.review?.status==='review_required'&&selected.review.outputMode!=='irreversible-visual-burn'&&h(PrivacyReviewDecisions,{source:selected.source,enabled,onPaused:setNotice,imported:selected.review.importedCandidates}),
        h('h3',null,'加密待发材料'),h('p',{className:'juscite-privacy-help'},'这里只保存在本机，仍须提示稿和每份附件分别复核签署。领取仅打开本机文件，绝不自动发送给模型。'),h('form',{onSubmit:event=>{event.preventDefault();void run(async()=>{await privacyRequest('pending-save',{scope:'chat',prompt,sourceIds:selectedSources,caseId:pendingCaseId||null,ruleContextId:pendingContextId||null});setPrompt('');setSelectedSources([]);await load();setNotice('已加密保存待发材料；尚未交付或发送。')})}},h('label',null,'待发提示文字',h('textarea',{value:prompt,maxLength:100000,onChange:event=>setPrompt(event.target.value),'aria-label':'待发提示文字'})),h(PrivacyRuleBinding,{caseId:pendingCaseId,onCaseChange:setPendingCaseId,contextId:pendingContextId,onContextChange:setPendingContextId,disabled:busy}),h('fieldset',null,h('legend',null,'关联已有来源'),sources.filter(source=>!source.legacy).map(source=>h('label',{key:source.id},h('input',{type:'checkbox',checked:selectedSources.includes(source.id),onChange:event=>setSelectedSources(values=>event.target.checked?[...values,source.id]:values.filter(id=>id!==source.id))}),source.displayName))),h('button',{type:'submit',className:'juscite-privacy-button primary',disabled:busy||!prompt.trim()},'加密保存待发材料')),
        h('p',{className:'juscite-privacy-help'},'迁入旧待发记录时，原文只在本机密文拥有者中转，不回传此表单。请先在上方重新勾选本次附件；原附件不会自动沿用。'),h('label',null,h('input',{type:'checkbox',checked:confirmAttachments,onChange:event=>setConfirmAttachments(event.target.checked),'aria-label':'确认旧待发附件替代集合'}),'确认旧附件由上方当前勾选来源替代（可以为空）'),pending.map(item=>h('div',{key:item.id,id:'privacy-pending-'+item.id},h('p',null,new Date(item.updatedAt).toLocaleString(),' · ',item.legacy?'历史待发，须明确迁入并重新复核':'加密待发记录'),item.legacy&&(item.migratedTo?button('查看已迁入记录 '+item.id,async()=>document.getElementById('privacy-pending-'+item.migratedTo)?.scrollIntoView({block:'center'})):button('迁入当前流程 '+item.id,async()=>{const result=await privacyRequest('pending-save',{legacyId:item.id,scope:item.scope,sourceIds:selectedSources,caseId:pendingCaseId||null,ruleContextId:pendingContextId||null,confirmMigration:true,confirmAttachmentReplacement:confirmAttachments});setConfirmAttachments(false);await load();setNotice(result.created?'旧提示已在本机重新加密迁入，尚未交付或发送。':'这条旧提示已迁入，未覆盖后续人工选择。')},{disabled:busy||!confirmAttachments})),button('复核待发 '+item.id,async()=>{setSelected({...await privacyRequest('pending-review',{id:item.id}),kind:'pending',id:item.id});await load()},{disabled:busy||!enabled}),button('重开中断复核 '+item.id,async()=>{setSelected({...await privacyRequest('pending-review',{id:item.id,restart:true}),kind:'pending',id:item.id});await load()},{disabled:busy||!enabled}),button('领取待发 '+item.id,async()=>{const value=await privacyRequest('pending-resume',{id:item.id});setSelected({...value,kind:'pending'});setNotice(value.ready?'全部材料已签署，可在本机逐份领取；未发送模型。':'尚有未签署材料，不能交付。')},{disabled:busy||!enabled||item.legacy}),button('删除待发 '+item.id,async()=>{if(!confirm('取消本轮复核并删除这条加密待发记录？'))return;await privacyRequest('pending-delete',{id:item.id,expectedRevision:item.revision});setSelected(null);await load()}))),selected?.kind==='pending'&&h('div',null,showReview(selected.review),selected.attachments?.map(item=>h('div',{key:item.sourceId},showReview(item.delivery)))),
        selected?.kind==='pending'&&h(OutboundGatePanel,{pending:selected,enabled}),
        selected?.kind==='pending'&&h(BackfillPanel,{pending:selected,enabled}),
        h('h3',null,'旧处理历史'),h('p',{className:'juscite-privacy-help'},'旧完成状态不等于当前签署。旧原件、密文与来源保留；重新处理必须经过当前独立复核。'),history.length?h('ul',null,history.map(item=>h('li',{key:item.id},item.id,' · ',item.historicalStatus,' · 只读，须当前复核'))):h('p',null,'没有旧处理记录。')))
  }
  function LegacyTextReview({enabled}) {
    const[id,setId]=useState(()=>localStorage.getItem('juscite.privacy.jobId')||''),[job,setJob]=useState(null),[restoration,setRestoration]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const run=async action=>{setBusy(true);setError('');setNotice('');try{await action()}catch(failure){setError(failure.message)}finally{setBusy(false)}}
    const button=(label,action,extra={})=>h('button',{type:'button',className:'juscite-privacy-button',disabled:busy||!enabled,onClick:()=>run(action),...extra},label)
    return h('details',{style:{marginTop:20}},h('summary',null,'早期独立文本任务：领取与还原'),h('p',{className:'juscite-privacy-help'},'这里只读取已存在的独立文本任务。它不支持本页的上下文与来源规则；新材料请使用上方正常复核入口。旧任务没有公开取消接口，不能假报取消。'),error&&h('p',{role:'alert',className:'juscite-privacy-error'},error),notice&&h('p',{role:'status'},notice),
      h('label',null,'已有文本任务 ID',h('input',{style:control,value:id,onChange:event=>setId(event.target.value),'aria-label':'已有文本任务 ID'})),button('查询早期文本任务',async()=>setJob(await privacyRequest('collect',{jobId:id})),{disabled:busy||!enabled||!id.trim()}),
      job&&h('div',null,job.status==='review_required'?h(React.Fragment,null,h('p',null,'原任务尚未签署，不能领取。'),job.reviewUrl&&button('打开早期文本复核',()=>openPrivacyUrl(job.reviewUrl))):job.status==='done'&&h(React.Fragment,null,h('label',null,'早期已签署文本',h('textarea',{readOnly:true,rows:7,value:job.sanitizedText})),button('保存早期文本 TXT',async()=>downloadPrivateBytes(new TextEncoder().encode(job.sanitizedText),'sanitized-'+job.jobId+'.txt')),h('label',null,'早期任务待还原回复',h('textarea',{value:restoration,rows:4,onChange:event=>setRestoration(event.target.value)})),button('打开早期任务本机还原稿',async()=>{const value=await privacyRequest('rehydrate',{text:restoration,mapHandle:job.mapHandle});await openPrivacyUrl(value.restoreUrl);setNotice('已打开本机还原稿，未向模型发送。')},{disabled:busy||!enabled||!restoration.trim()}))))
  }
  /* ── P10-W02：出站硬闸（待出站清单/确认外发/取消出站）、回填前后差异与特权预检面板 ── */
  function OutboundGatePanel({pending,enabled}){
    const[collected,setCollected]=useState(null),[receipt,setReceipt]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    useEffect(()=>{setCollected(null);setReceipt(null);setError('');setNotice('')},[pending?.id,pending?.revision])
    const run=async action=>{setBusy(true);setError('');setNotice('');try{await action()}catch(failure){setError(failure.message)}finally{setBusy(false)}}
    const reasons={privacy_review_required:'尚未复核签署',source_revision_changed:'源版本已变化须重审',privacy_derived_text_unavailable:'复核派生文字不可用',privacy_delivery_unavailable:'本机交付副本不可用'}
    const button=(label,action,extra={})=>h('button',{type:'button',className:'juscite-privacy-button',disabled:busy||!enabled,onClick:action,...extra},label)
    return h('section',{'data-outbound-gate':''},h('h4',null,'待出站清单与确认'),
      h('p',{className:'juscite-privacy-help'},'只有已签署的本机副本与复核派生文字会出站；未复核源原文、原值与映射表在本机拦下。'),
      error&&h('p',{role:'alert',className:'juscite-privacy-error'},error),notice&&h('p',{role:'status'},notice),
      button('收集待出站清单（不发模型）',()=>run(async()=>{const value=await privacyRequest('outbound-collect',{pendingId:pending.id});setCollected(value);setNotice(value.ready?'出站包已就绪（尚未发送），缺源为 0。':'尚未就绪：请按缺源清单补签。')})),
      collected&&h('div',null,
        h('p',{role:'status'},collected.ready?'待出站清单就绪（尚未发送）':'缺源阻塞，未发送'),
        h('ul',null,(collected.confirmedCopies||[]).map(copy=>h('li',{key:copy.sourceId+copy.role},'已签副本：'+(copy.title||copy.sourceId)+' · '+copy.documentId+' · r'+copy.sourceRevision))),
        (collected.blocked||[]).length>0&&h('ul',{role:'alert'},collected.blocked.map((item,index)=>h('li',{key:index},'缺源 '+(item.sourceId||'')+'：'+(reasons[item.reason]||item.reason)))),
        (collected.blocked||[]).length===0&&button('确认外发',()=>run(async()=>{if(!window.confirm('确认将以上已签副本与复核派生文字外发？源原文、原值与映射表不会随请求发送。'))return;const value=await privacyRequest('outbound-confirm',{pendingId:pending.id,requestId:collected.requestId,confirm:true});setReceipt(value.outboundReceipt);setNotice('已确认外发并签发回执；原值与映射不入回执。')}),{className:'juscite-privacy-button primary'})),
      receipt&&h('div',{'data-outbound-receipt':''},h('p',null,'回执 requestId：'+receipt.requestId+' · mappingRef：'+receipt.mappingRef+' · 签发：'+receipt.issuedAt),
        h('ul',null,(receipt.copies||[]).map(copy=>h('li',{key:copy.sourceId+copy.role},copy.title+' · '+copy.documentId+' · r'+copy.sourceRevision))),
        button('取消出站',()=>run(async()=>{const value=await privacyRequest('outbound-cancel',{requestId:receipt.requestId});setReceipt({...receipt,cancelledAt:value.cancelledAt});setNotice('已取消出站：该回执禁新出站，已完成副本仍可下载。')}))))
  }
  function BackfillPanel({pending,enabled}){
    const[derived,setDerived]=useState(''),[restored,setRestored]=useState(''),[diff,setDiff]=useState(null),[notice,setNotice]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
    const run=async action=>{setBusy(true);setError('');try{await action()}catch(failure){setError(failure.message)}finally{setBusy(false)}}
    return h('section',{'data-backfill-diff':''},h('h4',null,'回填预览：脱敏稿→回填稿'),
      h('p',{className:'juscite-privacy-help'},'模型响应先展示脱敏稿；本机回填先看前后差异列，点「采纳」才写回工作区草稿，不自动写事实、不覆盖原件，来源锚仍指原件。'),
      h('label',null,'模型响应（脱敏稿）',h('textarea',{rows:3,value:derived,onChange:event=>setDerived(event.target.value),'aria-label':'模型响应脱敏稿'})),
      h('label',null,'本机回填稿（待核对）',h('textarea',{rows:3,value:restored,onChange:event=>setRestored(event.target.value),'aria-label':'本机回填稿'})),
      h('div',null,h('button',{type:'button',className:'juscite-privacy-button',disabled:busy||!enabled,onClick:()=>run(async()=>{setDiff(backfillDiffColumns(derived,restored));setNotice('已展示前后差异；未采纳前不落盘、不写事实。')})},'查看前后差异（不落笔）'),
        diff&&h('button',{type:'button',className:'juscite-privacy-button primary',disabled:busy||!enabled||!diff.changed,onClick:()=>run(async()=>{if(!window.confirm('采纳此回填稿并写入工作区草稿？原件与事实不会被覆盖。'))return;const value=composeAdoptedDraft({derivedText:derived,restoredText:restored,adopted:true,title:'本机回填草稿',sourceAnchor:{pendingId:pending.id,revision:pending.revision}});await homeRequest('juscite-docs/documents/create',{title:value.draft.title,content:value.draft.content});setNotice('已按你的采纳写入工作区草稿；来源锚仍指原件，未自动写事实 FID。')})},'采纳写入工作区草稿')),
      error&&h('p',{role:'alert',className:'juscite-privacy-error'},error),notice&&h('p',{role:'status'},notice),
      diff&&h('div',{style:{display:'flex',gap:12,flexWrap:'wrap'}},diff.columns.map(column=>h('div',{key:column.key,style:{flex:1,minWidth:180}},'【'+column.label+'】',h('pre',{style:{whiteSpace:'pre-wrap'}},column.text))),
        diff.diffs.length>0&&h('ul',null,diff.diffs.map((item,index)=>h('li',{key:index},'差异：'+JSON.stringify(item.before)+' → '+JSON.stringify(item.after))))))
  }
  function PrivilegePreflightPanel({enabled}){
    const[fragment,setFragment]=useState(''),[target,setTarget]=useState('external-cloud'),[tier,setTier]=useState('unknown'),[termSource,setTermSource]=useState('unknown')
    const[levels,setLevels]=useState(()=>Object.fromEntries(PRIVILEGE_PREFLIGHT_FACTORS.map(item=>[item.key,'CLEAN']))),[result,setResult]=useState(null),[review,setReview]=useState(null),[draft,setDraft]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[assist,setAssist]=useState(false)
    const run=async action=>{setBusy(true);setError('');try{await action()}catch(failure){setError(failure.message)}finally{setBusy(false)}}
    const form=()=>({fragment,target,tier,termSource,factors:levels})
    const grade=()=>run(async()=>{const value=gradePrivilegePreflight(form());setResult(value);setReview(null);setDraft(null);setNotice(value.ok?'纯本地机械分级完成（预检本身零云请求）。':'请补全五因子后再分级。')})
    const makeDraft=()=>run(async()=>{const value=gradePrivilegePreflight(form());if(!value.ok)throw Error('五因子未填全，不能产草稿。');if(value.verdict==='SAFE')throw Error('SAFE 不需要本地脱敏草稿。');const submitted=await privacyRequest('review-submit',{fileName:'privilege-preflight.txt',contentBase64:encodePrivateBytes(new TextEncoder().encode(fragment))});setReview(submitted);setDraft(null);setNotice('已将待发片段送现本机脱敏复核产草稿（未出站、未签署前不可交付）。')})
    const refresh=()=>run(async()=>{if(!review?.documentId)throw Error('尚未提交本机复核。');const status=await privacyRequest('document-status',{documentId:review.documentId});let collected=null;if(status.status==='done'&&status.deliveryAvailable===true){collected=await privacyRequest('document-collect',{documentId:review.documentId})}setReview({...review,...status});setDraft(collected&&typeof collected.sanitizedText==='string'?collected:null);setNotice(status.deliveryAvailable===true&&collected?.sanitizedText?'已取回本机草稿，请对照原文逐行核对；未签署前不标可交付。':'尚未签署或草稿尚未产生：deliveryAvailable=false，不可交付。')})
    const select=(value,onChange,options,label)=>h('label',null,label,h('select',{style:control,value,onChange:event=>onChange(event.target.value),'aria-label':label},options.map(option=>h('option',{key:option.key??option,value:option.key??option},option.label??option))))
    const snapshot=result?.ok?result.snapshot:null
    return h('section',{'data-privilege-preflight':''},h('h2',null,'外发云 AI 前特权预检（本地五因子）'),
      h('p',{className:'juscite-privacy-help'},'方法原文随包技能资产 privilege-preflight/SKILL.md。五因子表单与机械分级只在本机运行，点预检本身零云请求；SAFE 只表示未发现风险因子，不是法律担保。'),
      h('label',null,'实际待发片段',h('textarea',{rows:4,value:fragment,onChange:event=>setFragment(event.target.value),'aria-label':'实际待发片段'})),
      select(target,setTarget,PRIVILEGE_PREFLIGHT_TARGETS,'目标服务'),
      h('label',null,'服务套餐',h('input',{style:control,value:tier,onChange:event=>setTier(event.target.value),'aria-label':'服务套餐'})),
      select(termSource,setTermSource,PRIVILEGE_PREFLIGHT_TERM_SOURCES,'保留训练/地域条款来源'),
      h('p',{className:'juscite-privacy-help'},'未知条款显式为 unknown，不编造 DPA 或保留天数。'),
      h('fieldset',null,h('legend',null,'五因子评分（CLEAN / CAUTION / CRITICAL）'),
        PRIVILEGE_PREFLIGHT_FACTORS.map(item=>h('label',{key:item.key},'('+item.code+') '+item.label,select(levels[item.key],value=>setLevels(previous=>({...previous,[item.key]:value})),PRIVILEGE_PREFLIGHT_LEVELS,'因子 '+item.label)))),
      h('label',null,h('input',{type:'checkbox',checked:assist,onChange:event=>setAssist(event.target.checked)}),'本地模型辅助建议（显式选择；仅本机无记忆回合，主闸不依赖）'),
      assist&&h('p',{className:'juscite-privacy-help'},'本地模型辅助仅在 STOP 后路按显式选择使用；未配置本地模型时不发起任何云请求。'),
      h('div',null,h('button',{type:'button',className:'juscite-privacy-button primary',disabled:busy,onClick:grade},'按机械规则分级（零云请求）'),
        result?.ok&&result.verdict!=='SAFE'&&h('button',{type:'button',className:'juscite-privacy-button',disabled:busy||!enabled,onClick:makeDraft},'送本机脱敏复核产草稿')),
      error&&h('p',{role:'alert',className:'juscite-privacy-error'},error),notice&&h('p',{role:'status'},notice),
      result&&!result.ok&&h('p',{role:'alert',className:'juscite-privacy-error'},result.message),
      result?.ok&&h('div',{'data-preflight-verdict':result.verdict},h('h3',null,'判定：'+result.verdict),h('p',null,result.reason),
        h('ul',null,result.factors.map(item=>h('li',{key:item.key},'('+item.code+') '+item.label+' · '+item.level+(item.assumed?'（按最坏变体假设）':'')+(item.unknown?' · unknown':'')))),
        h('p',null,'外发影响：'+result.disclosureImpact),h('p',null,'建议：'+result.recommendation),
        h('p',null,'条款：'+result.terms.status+' · DPA '+result.terms.dpa+' · 保留 '+result.terms.retentionDays+' · 训练 '+result.terms.trainsOnData+' · 地域 '+result.terms.region+'；'+result.terms.note),
        snapshot&&h('details',null,h('summary',null,'表单快照'),h('pre',null,JSON.stringify(snapshot)))),
      review&&h('div',{'data-preflight-draft':''},h('h3',null,'本机脱敏草稿复核（原 / 草稿对照）'),
        h('p',{role:'status'},'复核状态：'+review.status+' · deliveryAvailable='+String(review.deliveryAvailable===true)+(review.reviewUrl?' · 可在本机复核页逐项核对与签署':'')),
        review.reviewUrl&&h('button',{type:'button',className:'juscite-privacy-button',onClick:()=>openPrivacyUrl(review.reviewUrl)},'打开本机复核页'),
        h('button',{type:'button',className:'juscite-privacy-button',disabled:busy,onClick:refresh},'刷新复核草稿状态'),
        h('div',{style:{display:'flex',gap:12,flexWrap:'wrap'}},h('div',{style:{flex:1,minWidth:180}},'【原片段】',h('pre',{style:{whiteSpace:'pre-wrap'}},fragment)),
          draft&&h('div',{style:{flex:1,minWidth:180}},'【本机脱敏草稿（未签署）】',h('pre',{style:{whiteSpace:'pre-wrap'}},draft.sanitizedText)))))
  }
  function PrivacyPage({navigationTarget}={}) {
    const {value:state,error:stateError}=usePrivacy(),[mode,setMode]=useState('document'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const enabled=!stateError&&state?.gateAvailable&&state.enabled===true
    const perform=async action=>{setBusy(true);setError('');setNotice('');try{await action()}catch(failure){setError(failure.message)}finally{setBusy(false)}}
    const action=(label,onClick,extra={})=>h('button',{type:'button',className:'juscite-privacy-button',disabled:busy,onClick,...extra},label)
    return h('main', { className: 'juscite-privacy-page', 'data-local-privacy': '' },
      h('header', { className: 'juscite-privacy-heading' }, h('div', null, h('h1', null, '本机隐私保护'), h('p', null, '先在本机处理敏感材料，再决定交付哪份内容。')),
        action(busy ? '正在处理…' : enabled ? '关闭隐私保护' : '一键开启隐私保护', () => perform(() => changePrivacy(!enabled)), { className: 'juscite-privacy-button primary', disabled: busy || !state?.gateAvailable || Boolean(stateError) })),
      h(StrictText,{api:privacyRequest,enabled:!state?.gateAvailable||enabled}),
      h('section', { className: 'juscite-privacy-status', role: 'status' }, h('strong', null, stateError ? '状态未确认' : enabled ? '已开启，以下联网服务已暂停' : '尚未开启隐私保护'),
        h('p', null, stateError || ('开启后暂停已接线的' + (state?.scope || []).map(key => privacyScopeLabels[key] || '其他受控通道').join('、') + '。')),
        h('p', null, state?.engine.configured || state?.documents.configured ? '本机复核入口已接入，模型可用性以实际提交结果为准。所有结果仍须人工复核与签署。' : '本机脱敏引擎尚未接入；当前不会以其他服务替代处理。'),
        h('p', null, '保护作用于 Juscite 后续发起的受控请求。已发出的请求、外部浏览器和其他程序由各自管理。'),
        action('刷新状态', () => perform(refreshPrivacy))),
      state?.documents?.readiness?.reason==='model_unavailable'&&h('p',{role:'alert',className:'juscite-privacy-error'},'当前缺少可分发 NER 模型，能复核但不能签署交付。软件已接入不代表模型或交付已就绪。'),
      error && h('p', { role: 'alert', className: 'juscite-privacy-error' }, error), notice && h('p', { role: 'status', className: 'juscite-privacy-feedback' }, notice),
      h('div', { className: 'juscite-privacy-source',style:{flexWrap:'wrap'} }, [['document', 'Word / 表格 / PDF / 图片'], ['text', '粘贴文字'], ['file', '文本文件'],['preflight','特权预检'],['manage','引擎与资料管理']].map(([key, label]) => action(label, () => setMode(key), { key, 'aria-pressed': mode === key }))),
      mode==='manage'?h(PrivacyAdministration,{enabled}):mode==='preflight'?h(PrivilegePreflightPanel,{enabled}):h(React.Fragment,null,h(DocumentReview,{key:mode==='document'?'document':'text',state,enabled,inputMode:mode,navigationTarget}),h(LegacyTextReview,{enabled})))
  }
  async function complianceRequest(action,body){
    const response=await(window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-workspace/compliance/'+action,body===undefined?'GET':'POST',body===undefined?undefined:JSON.stringify(body)),value=JSON.parse(response.body)
    if(value.rules?.length&&response.status===413)throw Error('以下条目超过材料或上下文上限，未审查。请拆分后重试。'+value.rules.map(r=>r.id+' ('+r.code+')').join('、'))
    if(value.error==='compliance_material_version_changed')throw Error('原件版本已变化，旧任务不能继续。请更新材料及版本后重新执行。')
    if(!response.ok||value.ok===false)throw Error(privacyMessages[value.error]||({compliance_not_configured:'尚未接入本产品的合规资源与私有 Python。',compliance_runtime_missing:'合规运行资源缺失，请修复本机安装。',compliance_current_review_required:'这是一条历史记录，须使用当前引擎重新复核。',compliance_task_not_found:'未找到此合规任务。',compliance_worker_failed:'本机审查未完成。原始异常未写入工具或日志，请核对本机资源后重新提交。'}[value.error])||value.error||'合规操作未完成，请核对当前状态。')
    return value
  }
  function AssessmentEditor({tasks,initialCase,load}){
    const [caseId,setCase]=useState(initialCase||''),[docs,setDocs]=useState([]),[ids,setIds]=useState([])
    const [id,setId]=useState(''),[a,set]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
    const [draft,setDraft]=useState(null),[executing,setExecuting]=useState(false),[source,setSource]=useState(null)
    const [reconnecting,setReconnecting]=useState(false)
    useEffect(()=>{
      if(!a?.run||!a.running||!id)return
      let live=true,timer,cursor=a.run.sequence
      async function poll(){
        try{
          const value=await complianceRequest('assessment',{id,action:'reconnect',runId:a.run.runId,afterSequence:cursor})
          if(!live)return
          const {events,run}=value.assessment
          if(events.length||run.status!=='running'){
            const latest=await complianceRequest('assessment',{id,action:'get'})
            if(!live)return
            cursor=latest.assessment.run.sequence
            set(latest.assessment)
          }
          setReconnecting(false);setError('')
          if(run.status!=='running')return
        }catch(e){if(!live)return;setReconnecting(true);setError(e.message)}
        timer=setTimeout(poll,1000)
      }
      void poll()
      return()=>{live=false;clearTimeout(timer)}
    },[id,a?.run?.runId,a?.running])
    useEffect(()=>{
      if(!executing)return
      let live=true
      const timer=setInterval(async()=>{
        try{const value=await complianceRequest('assessment',{id,action:'get'});if(live&&value.assessment.running)set(value.assessment)}
        catch(e){if(live)setError(e.message)}
      },1000)
      return ()=>{live=false;clearInterval(timer)}
    },[id,executing])
    const openSource=async m=>{
      try{
        const {document}=await homeRequest('juscite-docs/documents/get?'+new URLSearchParams({id:m.id,...(m.revision?{revision:m.revision}:{})}))
        if(document.case_id!==caseId)throw Error('文书不属于当前案件')
        setSource(document)
      }catch(e){setError(e.message)}
    }
    const button=(label,click,disabled=busy||!!draft)=>h('button',{type:'button',onClick:click,disabled},label)
    const call=async(action,extra={})=>{
      if(action==='execute')setExecuting(true)
      if(action==='get'||action==='create')setSource(null)
      setBusy(true);setError('')
      try{
        const {assessment:value}=await complianceRequest('assessment',{action,id,...extra})
        if(action==='stop'){setBusy(false);set((await complianceRequest('assessment',{id,action:'get'})).assessment);return}
        set(value);setCase(value.caseId);setId(value.id||extra.id||id);setIds(value.materials.map(m=>m.id))
        if(['get','create'].includes(action))await load()
        return true
      }catch(e){setError(e.message)}finally{if(action!=='stop')setBusy(false);if(action==='execute')setExecuting(false)}
    }
    const choose=async()=>{
      if(!caseId.trim())return setError('请填写案件编号')
      try{setDocs((await homeRequest('juscite-docs/documents?limit=200&caseId='+encodeURIComponent(caseId))).documents)}
      catch(e){setError(e.message)}
    }
    const edit=(kind,row)=>setDraft({action:'upsert',kind,itemId:row?.id,text:row?.text||'',documentIds:row?row.materials.map(m=>m.id):ids})
    const remedy=row=>setDraft({action:'remedy',kind:row.kind,itemId:row.id,text:'',owner:'',due:'',evidenceId:'',opinion:''})
    const field=(key,label,type='text',required=true)=>h('label',null,label,h(type==='textarea'?'textarea':'input',{
      'aria-label':label,name:key,required,disabled:busy,value:draft[key],onChange:e=>setDraft({...draft,[key]:e.target.value}),
      ...(type==='textarea'?{rows:3,autoFocus:key==='text'}:{type})
    }))
    const form=draft&&h('form',{'aria-label':'编辑评估条目',onSubmit:async event=>{
      event.preventDefault()
      if(await call(draft.action,draft))setDraft(null)
    },onKeyDown:e=>{if(e.key==='Escape'&&!busy)setDraft(null)}},
      draft.action==='remedy'?h(React.Fragment,null,field('text','整改措施','textarea'),field('owner','负责人'),field('due','截止日期','date'),
        field('evidenceId','实际完成证据文书 ID（选填）','text',false),field('opinion','复核意见','textarea',false)):
        h(React.Fragment,null,field('text',draft.kind==='rules'?'规则条款':'待回答问题','textarea'),
          a.materials.map((m,i)=>h('label',{key:m.id},h('input',{type:'checkbox',disabled:busy||i===0,checked:draft.documentIds.includes(m.id),
            onChange:e=>setDraft({...draft,documentIds:e.target.checked?[...draft.documentIds,m.id]:draft.documentIds.filter(k=>k!==m.id)})}),m.title+' v'+m.revision))),
      h('button',{type:'submit',disabled:busy},draft.action==='remedy'?'确认加入本案待办':'保存条目'),button('取消编辑',()=>setDraft(null),busy))
    return h('section',null,h('h2',null,'规则评估与整改'),
      form,
      h('select',{value:id,disabled:busy||!!draft,'aria-label':'评估作业',onChange:e=>{setDocs([]);setIds([]);set(null);setId(e.target.value);if(e.target.value)void call('get',{id:e.target.value})}},
        h('option',{value:''},'新建评估'),tasks.filter(t=>t.product_type==='assessment').map(t=>h('option',{key:t.id,value:t.id},t.id+' · '+t.created_at))),
      h('input',{'aria-label':'案件编号',placeholder:'案件编号',value:caseId,disabled:!!id||busy,onChange:e=>{setCase(e.target.value);setDocs([]);setIds([])}}),
      button('读取本案文书',choose),
      docs.length>0&&h('div',null,h('p',null,'首选为主文件，后选为支撑文件。更新材料后可勾选子集编辑条款。'),
        docs.map(d=>h('label',{key:d.id},h('input',{type:'checkbox',checked:ids.includes(d.id),onChange:e=>setIds(e.target.checked?[...ids,d.id]:ids.filter(k=>k!==d.id))}),d.title+' v'+d.revision+(ids[0]===d.id?'（主文件）':''))),
        button(id?'更新材料及版本':'创建评估',()=>call(id?'materials':'create',{caseId,documentIds:ids}),busy||!!draft||!ids.length)),
      error&&h('p',{role:'alert'},error),a&&h('div',null,
        h('p',null,'分析：'+(a.analysis==='completed'?'已完成':'部分完成 / 待核')+' ｜ 规则符合候选得分：'+(a.score??'未知')+' ｜ 法律适用核验：UNKNOWN'),
        button('新增规则',()=>edit('rules')),button('新增问题',()=>edit('questions')),button('执行待查项',()=>call('start',{requestKey:crypto.randomUUID()}),busy||a.running||!!draft),
        a.run&&h('section',{'aria-label':'逐项运行记录'},
          a.run.error&&h('p',{role:'alert'},a.run.error==='compliance_material_version_changed'?'原件版本已变化，旧结果不再适用，请更新材料。':'已停止，原因 '+a.run.error),
          h('p',null,'事件序号 '+a.run.sequence+' · '+a.run.status+' · 已完成 '+a.run.done+'/'+a.run.total+' · 失败 '+a.run.failed+(reconnecting?' · 断线重连中':'')),
          a.run.details.map(r=>h('p',{key:r.id},r.id+' · '+r.status+(r.error?' · '+r.error:''))),
          ['interrupted','partial','cancelled'].includes(a.run.status)&&button('仅重试未完成项',()=>call('retry',{runId:a.run.runId,sourceRevision:a.run.sourceRevision}))),
        (executing||a.running)&&button('停止评估',()=>call('stop',{runId:a.run?.runId}),false),button('刷新',()=>call('get')),button('生成阶段报告',()=>call('report')),
        a.reportId&&button('打开阶段报告',()=>openSource({id:a.reportId})),
        source&&h('aside',null,h('h3',null,source.title+' v'+source.revision),button('关闭原文',()=>setSource(null)),h('pre',{style:{whiteSpace:'pre-wrap'}},source.content)),
        [...a.rules,...a.questions].map(row=>h('article',{key:row.id},
          h('strong',null,(row.kind==='rules'?'规则':'问题')+' v'+row.version+' '+row.text),
          h('p',null,row.materials.map(m=>h('button',{type:'button',key:m.id,onClick:()=>openSource(m)},m.title+' v'+m.revision))),
          h('p',null,row.stale?'已过期 · 待重查':row.result?.status==='failed'?'失败 · '+(row.result.error||'原文未匹配'):row.result?.answer||({compliant:'符合候选',non_compliant:'不符候选',partial:'部分符合候选'}[row.result?.statusCandidate]||'待分析')),
          h('p',null,row.result?.summary,' ',row.result?.reasoning),
          button('编辑',()=>edit(row.kind,row)),button('删除',()=>call('remove',{kind:row.kind,itemId:row.id})),button('重跑',()=>call('execute',{kind:row.kind,itemId:row.id})),
          row.result?.status==='done'&&!row.stale&&button('选择整改行动',()=>remedy(row)))),
        h('details',null,h('summary',null,'逐条历史、引文回验与整改记录'),h('pre',{style:{whiteSpace:'pre-wrap'}},JSON.stringify({history:a.history,actions:a.actions},null,2)))))
  }
  function CompliancePage({navigationTarget}={}){
    const[mode,setMode]=useState('review'),[inputMode,setInputMode]=useState('text'),[text,setText]=useState(''),[files,setFiles]=useState([]),[name,setName]=useState(''),[reviewType,setReviewType]=useState('document'),[format,setFormat]=useState('md')
    const[tasks,setTasks]=useState([]),[selected,setSelected]=useState(null),[environment,setEnvironment]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const labels={pending:'排队中',running:'本机处理中',review_required:'待人工复核签署',completed:'已生成本机产物',failed:'未完成',cancelled:'已取消',historical:'历史记录（只读）'}
    const fileLabels={report:'审查报告 JSON',report_md:'审查报告 Markdown',remediation:'整改建议',evidence:'证据清单',sdk_pack:'SDK 核对包',cross_border_pack:'跨境核对包',privacy_pack:'隐私政策核对包',code_suggestions:'代码建议'}
    const load=async()=>{const value=await complianceRequest('tasks');setTasks(value.tasks);try{setEnvironment(await complianceRequest('environment'))}catch(failure){setEnvironment({configured:false});setError(failure.message)}}
    useEffect(()=>{void load().catch(failure=>setError(failure.message))},[])
    useEffect(()=>{if(navigationTarget?.sourceId)void complianceRequest('task?id='+encodeURIComponent(navigationTarget.sourceId)).then(setSelected,failure=>setError(failure.message))},[navigationTarget?.sourceId])
    useEffect(()=>{if(!selected?.task||!['pending','running','review_required'].includes(selected.task.status))return;let live=true;const timer=setInterval(()=>{void complianceRequest('task?id='+encodeURIComponent(selected.task.id)).then(async value=>{if(!live)return;setSelected(value);if(!['pending','running','review_required'].includes(value.task.status)){const list=await complianceRequest('tasks');if(live)setTasks(list.tasks)}},failure=>{if(live)setError(failure.message)})},1500);return()=>{live=false;clearInterval(timer)}},[selected?.task?.id,selected?.task?.status])
    const run=async action=>{setBusy(true);setError('');setNotice('');try{await action()}catch(failure){setError(failure.message)}finally{setBusy(false)}}
    const button=(label,action,extra={})=>h('button',{type:'button',className:'juscite-privacy-button',disabled:busy,onClick:()=>run(action),...extra},label)
    const submit=async()=>{
      const payload={mode,documentName:name||'本机合规材料',reviewType,outputFormat:format,...(navigationTarget?.caseId?{caseId:navigationTarget.caseId}:{})}
      if(inputMode==='text')payload.inputText=text
      else{if(!files.length)throw Error('请选择需要在本机处理的材料。');if(files.length>50)throw Error('每批最多50份材料。');payload.files=[];for(const file of files){if(file.size>20*1024*1024)throw Error('每份文件最多20 MB。');payload.files.push({name:file.name,dataBase64:encodePrivateBytes(new Uint8Array(await file.arrayBuffer()))})}}
      const value=await complianceRequest('tasks',payload);setSelected(value);setText('');setFiles([]);await load();setNotice(mode==='desensitize'?'已提交当前独立复核；逐份人工签署前不能领取。':'已提交本机审查；审查产物仍须人工核对，不能当作法律结论。')
    }
    return h('main',{className:'juscite-privacy-page','data-compliance-page':''},h('header',{className:'juscite-privacy-heading'},h('div',null,h('h1',null,'数据合规与本机脱敏'),h('p',null,'审查报告留在本机；脱敏材料先人工复核签署，再主动领取。')),button('刷新合规任务',load)),
      error&&h('p',{role:'alert',className:'juscite-privacy-error'},error),notice&&h('p',{role:'status',className:'juscite-privacy-feedback'},notice),
      h('div',{className:'juscite-privacy-columns'},h('section',null,h('h2',null,'新建本机处理'),h('form',{onSubmit:event=>{event.preventDefault();void run(submit)}},
        h('label',null,'处理方式',h('select',{style:control,value:mode,onChange:event=>setMode(event.target.value),'aria-label':'合规处理方式'},h('option',{value:'review'},'数据合规审查'),h('option',{value:'desensitize'},'人工复核脱敏'))),
        h('label',null,'材料名称',h('input',{style:control,value:name,onChange:event=>setName(event.target.value),'aria-label':'合规材料名称'})),
        h('label',null,'输入方式',h('select',{style:control,value:inputMode,onChange:event=>setInputMode(event.target.value),'aria-label':'合规输入方式'},h('option',{value:'text'},'粘贴文字'),h('option',{value:'files'},'文件 / 批量材料'))),
        inputMode==='text'?h('label',null,'材料文字',h('textarea',{rows:10,value:text,maxLength:100000,onChange:event=>setText(event.target.value),'aria-label':'合规材料文字'})):h('label',null,'选择本机文件',h('input',{type:'file',multiple:true,onChange:event=>setFiles([...event.target.files]),'aria-label':'合规本机文件'}),h('span',null,files.length+' 份材料；每份最多20 MB，每批最多50份。')),
        mode==='review'&&h(React.Fragment,null,h('label',null,'审查类型',h('select',{style:control,value:reviewType,onChange:event=>setReviewType(event.target.value)},h('option',{value:'document'},'文档'),h('option',{value:'code'},'代码'))),h('label',null,'期望产物格式',h('select',{style:control,value:format,onChange:event=>setFormat(event.target.value)},['md','docx','pdf','txt'].map(value=>h('option',{key:value,value},value))))),
        h('p',{className:'juscite-privacy-help'},mode==='review'?'本机 worker 可调用当前会话所授权的模型；开启隐私保护会由同一出站闸拒绝模型请求。兜底结果会明确标注，不冒充完整审查。':'脱敏复用当前本机引擎和同一规则拥有者，不采用旧 worker 的未签脱敏输出。缺少 NER 时能复核但不能签署交付。'),
        h('button',{type:'submit',className:'juscite-privacy-button primary',disabled:busy||(inputMode==='text'?!text.trim():!files.length)||(mode==='review'&&!environment?.configured)},busy?'正在提交…':'提交本机处理'))),
      h(AssessmentEditor,{tasks,initialCase:navigationTarget?.caseId,load}),
      h('section',null,h('h2',null,'当前任务'),!selected?h('p',{className:'juscite-privacy-empty'},'提交新材料，或从下方选择已有任务。'):h(React.Fragment,null,h('h3',{'aria-live':'polite'},labels[selected.task.status]||'状态未确认'),h('p',null,selected.task.document_name),h('p',{className:'juscite-privacy-job'},selected.task.id),selected.task.partial&&h('p',{role:'alert'},'当前是本机兜底审查，未完成完整审查流水线；请核对报告中的限制。'),selected.task.error&&h('p',{role:'alert'},'本轮处理未完成：'+selected.task.error),selected.task.legacy?h('p',null,'历史状态只读，不作为当前签署证明。请重新提交原件到当前本机复核。'):h(React.Fragment,null,
        button('刷新当前任务',async()=>setSelected(await complianceRequest('task?id='+selected.task.id))),selected.task.product_type==='desensitize'&&button('核验签署并领取材料',async()=>{const value=await complianceRequest('collect',{id:selected.task.id});setSelected(value);setNotice(value.task.deliveryAvailable?'全部材料已签署，可逐份本机领取。':'尚有未签署材料，不能交付。')}),
        selected.reviews?.map(item=>h('div',{key:item.source.id},h('h3',null,item.source.displayName),h('p',null,labels[item.review?.status]||item.review?.status||'尚未复核'),item.review?.reviewUrl&&button('打开本机复核 '+item.source.displayName,()=>openPrivacyUrl(item.review.reviewUrl)))),selected.deliveries?.map(item=>h('div',{key:item.source.id},h('p',null,item.source.displayName),item.delivery.downloadUrl&&button('领取 '+item.source.displayName,()=>openPrivacyUrl(item.delivery.downloadUrl)))),
        (selected.task.downloadable_file_keys||[]).map(key=>button('保存 '+(fileLabels[key]||key),async()=>{if(typeof window.dsGui.downloadDataComplianceFile!=='function')throw Error('当前桌面版本没有本机产物保存入口。');const value=await window.dsGui.downloadDataComplianceFile(selected.task.id,key);if(value?.cancelled)return;if(value?.ok!==true||typeof value.dataBase64!=='string'||typeof value.filename!=='string')throw Error('本机文件下载未完成，没有有效产物回执。');downloadPrivateBytes(Uint8Array.from(atob(value.dataBase64),character=>character.charCodeAt(0)),value.filename);setNotice('已交给本机浏览器保存，请核对所选下载位置。')},{key})),
        button('取消并删除当前任务',async()=>{if(!confirm('取消本机处理并删除这条处理任务？已登记的来源仍保留。'))return;await complianceRequest('task-delete',{id:selected.task.id});setSelected(null);await load();setNotice('自有处理进程已退出，任务已删除。')}))))),
      h('section',{style:{marginTop:28}},h('h2',null,'本机处理记录'),tasks.length?h('div',{style:{overflowX:'auto'}},h('table',{style:{width:'100%',textAlign:'left'}},h('thead',null,h('tr',null,['材料','方式','状态','创建时间','操作'].map(label=>h('th',{key:label},label)))),h('tbody',null,tasks.map(task=>h('tr',{key:task.id},h('td',null,task.document_name),h('td',null,task.product_type==='desensitize'?'人工复核脱敏':'合规审查'),h('td',null,labels[task.status]||task.status),h('td',null,new Date(task.created_at).toLocaleString()),h('td',null,button('查看 '+task.document_name,async()=>setSelected(await complianceRequest('task?id='+task.id))))))))):h('p',null,'暂无处理记录。')))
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
  function BackupSettings({button,directory,chooseDirectory,job,restore}) {
    const [exit,setExit]=useState({}),[dav,setDav]=useState({}),[items,setItems]=useState([])
    const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
    const request=(path,body)=>homeRequest('juscite-workspace/backup/'+path,body)
    const refresh=async()=>{
      setExit(await request('exit-config'))
      setDav(await request('sync/config'))
    }
    useEffect(()=>{refresh().catch(()=>setMessage('请使用本机所有者账号登录后设置。'))},[])
    const act=(path,body)=>async()=>{
      setBusy(true);setMessage('处理中…')
      try {
        const result=await request(path,body)
        if(result.archivePath)restore(result.archivePath)
        if(path==='sync/config')setItems([])
        if(result.items)setItems(result.items)
        await refresh()
        setMessage(result.archivePath?'归档已下载，请在上方校验后再确认恢复。':'操作完成')
      }catch(error){setMessage(error.message)}
      finally{setBusy(false)}
    }
    const field=(key,label,type='text')=>h('label',null,label,h('input',{type,value:dav[key]||'',disabled:busy,autoComplete:'off',onChange:e=>setDav({...dav,dirty:true,[key]:e.target.value})}))
    const ready=dav.state==='ready'&&!busy&&!dav.dirty
    const upload=job?.operation==='export'&&job.status==='completed'?job.id:exit.last?.completed?exit.last.job:null
    return h('section',{className:'juscite-backup-card'},
      h('h2',null,'退出时自动备份 · '+(exit.enabled?'已启用':'关闭')),
      h('p',null,exit.dir||'仅在本机保存，不自动上传。'),
      button('选择备份目录',chooseDirectory,{disabled:busy}),
      directory&&h('p',null,'待保存目录 · '+directory),
      button('启用并保存目录',act('exit-config',{enabled:true,dir:directory}),{disabled:busy||!directory}),
      exit.enabled&&button('关闭退出备份',act('exit-config',{enabled:false}),{disabled:busy}),
      exit.last&&h('p',null,'上次退出 · '+exit.last.at+' · '+(exit.last.completed?'完成':exit.last.error)),
      h('h2',null,'WebDAV · '+({disabled:'已关闭',ready:'凭据已保存',missing:'凭据缺失',unavailable:'凭据不可用'}[dav.state]||'未知')),
      h('p',null,'手动上传会把完整归档发送到已保存的服务，请核对目标并确认已获授权。上次同步 · '+(dav.lastSync||'暂无')),
      h('div',{className:'juscite-backup-row'},field('endpoint','HTTPS 地址'),field('directory','目录'),field('username','用户名'),field('password','密码','password')),
      button('启用并保存 WebDAV',act('sync/config',{...dav,enabled:true}),{disabled:busy}),
      dav.enabled&&button('关闭并清除凭据',act('sync/config',{enabled:false}),{disabled:busy}),
      button('上传最近已完成的备份',act('sync/upload',{job:upload}),{disabled:!ready||!upload}),
      button('列出远端归档',act('sync/list',{}),{disabled:!ready}),
      button('取消同步',()=>request('sync/cancel',{}).catch(e=>setMessage(e.message)),{disabled:!busy&&!dav.busy}),
      items.map(key=>h('p',{key},key,button('下载以恢复',act('sync/download',{key}),{disabled:!ready}))),
      h('p',{role:'status'},message))
  }

  function AccountLifecycleCard({ button }) {
    // P10-W05 (A0474/G002/G004): 选择性导出范围选择器 + manifest 表 + 注销本机账户入口
    const [scope, setScope] = useState({ persons: true, cases: true, chats: true, docs: true, matrices: true, memory: true })
    const [manifest, setManifest] = useState(null)
    const [preview, setPreview] = useState(null)
    const [cleanupResult, setCleanupResult] = useState(null)
    const [confirmText, setConfirmText] = useState('')
    const [statusMsg, setStatusMsg] = useState('')
    const [busy, setBusy] = useState(false)
    const runScopedExport = async () => {
      setBusy(true); setStatusMsg('')
      try {
        const res = await homeRequest('juscite-workspace/backup/scoped-export', { scope, items: [] })
        setManifest(res.manifest || null)
        setStatusMsg('交付包状态：' + (res.status === 'partial' ? '部分完成（partial）' : res.status === 'queued' ? '已排队（未完成）' : res.status))
      } catch (e) { setStatusMsg('导出失败：' + e.message) } finally { setBusy(false) }
    }
    const runPreview = async () => {
      setBusy(true); setStatusMsg('')
      try {
        const res = await homeRequest('juscite-workspace/account-data/preview', {})
        setPreview(res)
        setStatusMsg('已生成清理预览（未删除任何数据）')
      } catch (e) { setStatusMsg('预览失败：' + e.message) } finally { setBusy(false) }
    }
    const runSelfDestruct = async () => {
      if (confirmText.trim() !== '注销本机账户') { setStatusMsg('请输入「注销本机账户」完成二次确认'); return }
      setBusy(true); setStatusMsg('')
      try {
        const res = await homeRequest('juscite-workspace/account-data/self-destruct', {
          confirmSelfDestruct: true,
          confirmScope: ['business', 'materials', 'connections', 'auth'],
        })
        setCleanupResult(res)
        setStatusMsg('注销结果：' + res.status)
      } catch (e) { setStatusMsg('注销未完成：' + e.message) } finally { setBusy(false) }
    }
    return h('section', { className: 'juscite-backup-card', 'data-p10-w05-lifecycle': '' },
      h('h2', null, '选择性法律交付包与本机注销'),
      h('div', { className: 'juscite-backup-row' },
        [['persons', '人员'], ['cases', '事项'], ['chats', '聊天'], ['docs', '文书'], ['matrices', '矩阵'], ['memory', '记忆']].map(([k, label]) =>
          h('label', { key: k, className: 'juscite-backup-consent' },
            h('input', { type: 'checkbox', checked: !!scope[k], onChange: e => setScope(s => ({ ...s, [k]: e.target.checked })) }), label))),
      button('生成选择性交付包（legal_delivery）', runScopedExport, { disabled: busy }),
      manifest && h('div', { 'data-p10-w05-manifest': manifest.status },
        h('p', null, `manifest：${manifest.summary} · 状态：${manifest.status}（含缺件/无权必标 partial，绝不冒充系统全备份）`),
        Array.isArray(manifest.items) && manifest.items.length > 0 && h('table', { style: { width: '100%', fontSize: 12 } },
          h('thead', null, h('tr', null, ['ID', '类型', '状态', '原因'].map(t => h('th', { key: t, style: { textAlign: 'left' } }, t)))),
          h('tbody', null, manifest.items.map(it => h('tr', { key: it.id },
            h('td', null, it.id), h('td', null, it.kind), h('td', null, it.status), h('td', null, it.reason || '—')))))),
      h('h2', { style: { marginTop: 14 } }, '注销本机账户（本人操作·可断点续跑）'),
      h('p', null, '先预览域计数，经 step-up 二次验证与明确确认后才按域清理；共享资料、备份归档与外部原文件保留不动；auth 最后退役。'),
      h('div', { className: 'juscite-backup-actions' },
        button('预览清理范围', runPreview, { disabled: busy })),
      preview && h('div', { 'data-p10-w05-preview': '' },
        h('ul', null, (preview.domains || []).map(d => h('li', { key: d.domain }, `${d.domain}：${d.count} 项`))),
        h('label', null, '二次确认（输入「注销本机账户」）',
          h('input', { value: confirmText, onChange: e => setConfirmText(e.target.value), placeholder: '注销本机账户' })),
        button('确认注销本机账户', runSelfDestruct, { disabled: busy })),
      cleanupResult && h('div', { 'data-p10-w05-result': cleanupResult.status },
        h('ul', null, (cleanupResult.domains || []).map(d => h('li', { key: d.domain }, `${d.domain}：${d.status}${d.error ? '（' + d.error + '）' : ''}`)))),
      statusMsg && h('p', { role: 'status' }, statusMsg))
  }

  function DataPortabilityCard({button}) {
    const [allowPartial,setAllowPartial]=useState(false),[scope,setScope]=useState({cases:true,documents:true,knowledge:true,conversations:true})
    const [zipPath,setZipPath]=useState(''),[preview,setPreview]=useState(null),[cleanupDomains,setCleanupDomains]=useState(['conversations']),[cleanupInfo,setCleanupInfo]=useState(null),[msg,setMsg]=useState('')
    const call=async(p,b)=>{const r=await homeRequest('juscite-workspace/'+p,b);setMsg('');return r}
    return h('section',{className:'juscite-backup-card','data-p12-w15-portability':''},
      h('h2',null,'材料 ZIP 导出'),
      h('p',null,'按材料 ID、文书 revision 与包内相对路径流式打包；默认任一必选件读取失败不发布完整包。'),
      h('label',{className:'juscite-backup-consent'},h('input',{type:'checkbox',checked:allowPartial,onChange:e=>setAllowPartial(e.target.checked)}),'允许缺件时导出 PARTIAL 包并附失败清单'),
      button('发起材料 ZIP 导出',()=>call('export/materials',{items:[],allowPartial}).then(r=>setMsg('材料导出作业：'+r.job),e=>setMsg(e.message))),
      h('h2',null,'跨环境迁移（V2 / V3）'),
      h('div',{className:'juscite-backup-row'},['cases','documents','knowledge','conversations'].map(k=>h('label',{key:k,className:'juscite-backup-consent'},h('input',{type:'checkbox',checked:!!scope[k],onChange:e=>setScope(s=>({...s,[k]:e.target.checked}))}),{cases:'事项',documents:'文书',knowledge:'知识',conversations:'会话'}[k]))),
      button('导出 V3 迁移包',()=>call('export/portable',{scope}).then(r=>setMsg('迁移导出作业：'+r.job),e=>setMsg(e.message))),
      h('label',null,'待导入迁移包 ZIP 路径',h('input',{value:zipPath,onChange:e=>setZipPath(e.target.value),placeholder:'选择或粘贴本地 ZIP 绝对路径'})),
      h('div',{className:'juscite-backup-actions'},
        button('校验并预览（prepare）',()=>call('import/portable/prepare',{zipPath}).then(r=>{setPreview(r);setMsg('已生成迁移预览')},e=>setMsg(e.message)),{disabled:!zipPath}),
        preview&&button('确认导入（apply）',()=>call('import/portable/apply',{jobId:preview.job}).then(r=>setMsg('导入状态：'+r.status),e=>setMsg(e.message)))),
      preview&&h('p',null,'版本：V'+preview.version+'（'+preview.compatMode+'）· 新增 '+(preview.summary?.create||0)+' · 幂等 '+(preview.summary?.idempotent||0)+' · 冲突 '+(preview.summary?.conflict||0)+' · 缺件 '+(preview.summary?.missing||0)),
      h('h2',null,'按域数据清理（备份先行，无云账户删除）'),
      h('div',{className:'juscite-backup-row'},[['conversations','对话'],['cases-projects','案件/项目'],['tabular','表格产物'],['memory','记忆']].map(([k,label])=>h('label',{key:k,className:'juscite-backup-consent'},h('input',{type:'checkbox',checked:cleanupDomains.includes(k),onChange:e=>setCleanupDomains(prev=>e.target.checked?[...prev,k]:prev.filter(x=>x!==k))}),label))),
      h('p',null,'排除范围：账户凭据、脱敏保险库、外部原件与未选数据域。清理前强制生成并验证可恢复归档。'),
      h('div',{className:'juscite-backup-actions'},
        button('预览所选域',()=>call('cleanup/preview',{domains:cleanupDomains}).then(r=>setCleanupInfo(r),e=>setMsg(e.message)),{disabled:!cleanupDomains.length}),
        cleanupInfo&&button('确认备份后清理所选域',()=>call('cleanup/execute',{domains:cleanupDomains,confirm:true}).then(r=>setMsg('清理状态：'+r.status),e=>setMsg(e.message)))),
      cleanupInfo&&h('p',null,'待清理数量：'+(cleanupInfo.totals?.count||0)+' · 附件：'+(cleanupInfo.totals?.attachments||0)+'（共享保留 '+(cleanupInfo.totals?.sharedAttachments||0)+'）'),
      msg&&h('p',{role:'status'},msg))
  }

  function DiskMaintenance() {
    const [items,setItems]=useState([]),[message,setMessage]=useState(''),[results,setResults]=useState({})
    const run=async id=>{
      try {
        if(id){
          const {item}=await homeRequest('juscite-workspace/maintenance/clean',{id})
          setResults(prev=>({...prev,[id]:item}))
        }
        setItems((await homeRequest('juscite-workspace/maintenance')).items)
        setMessage('')
      } catch(error){setMessage(error.message)}
    }
    return h('section',{className:'juscite-home-card'},h('h2',null,'磁盘维护'),
      h('button',{type:'button',className:'juscite-home-button',onClick:()=>run()},'测量缓存占用'),
      items.map(({id,name,bytes,reason})=>h('p',{key:id},name+' · '+(bytes==='unknown'?'unknown · '+reason:bytes+' B'),
        h('button',{type:'button',className:'juscite-home-button',onClick:()=>run(id)},'清理此项'),
        results[id]&&h('span',{style:{color:({cleaned:'#17804a',skipped:'#b27912',failed:'#ca403c'})[results[id].state]}},results[id].state+' '+(results[id].reason||'')))),
      message&&h('p',{role:'status'},message))
  }

  /* P12-W83 (A0925/A1288): 工作空间双向同步与冲突双版本裁决卡片（内嵌备份页，不开新后台控制台）。 */
  function WorkspaceSyncCard({ button }) {
    const [syncState, setSyncState] = useState(null)
    const [rootId, setRootId] = useState('')
    const [profileId, setProfileId] = useState('')
    const [pathsText, setPathsText] = useState('')
    const [msg, setMsg] = useState('')
    const [err, setErr] = useState('')
    const [busy, setBusy] = useState(false)
    const refresh = async () => {
      try {
        const res = await homeRequest('juscite-workspace/sync/status')
        setSyncState(res)
        setErr('')
      } catch (e) { setErr(e.message) }
    }
    useEffect(() => { void refresh() }, [])
    const runStart = async () => {
      setBusy(true); setErr(''); setMsg('')
      try {
        const paths = pathsText.split(/[\r\n,]+/).map(s => s.trim()).filter(Boolean)
        const res = await homeRequest('juscite-workspace/sync/start', { rootId: rootId.trim() || undefined, remoteProfileId: profileId.trim() || undefined, paths })
        setSyncState(res.status || res)
        setMsg('同步已启动')
      } catch (e) {
        setErr(e.code === 'sync_unavailable' ? '未配置云端工作空间，同步暂不可用（本地导入与整理不受影响）' : e.message)
      } finally { setBusy(false) }
    }
    const runStop = async () => {
      setBusy(true); setErr(''); setMsg('')
      try {
        const res = await homeRequest('juscite-workspace/sync/stop', {})
        setSyncState(res.status || res)
        setMsg('已停止同步并保留待同步项')
      } catch (e) { setErr(e.message) } finally { setBusy(false) }
    }
    const resolve = async (relPath, choice) => {
      setBusy(true); setErr(''); setMsg('')
      try {
        const res = await homeRequest('juscite-workspace/sync/conflict/resolve', { relPath, choice })
        setSyncState(res.status || res)
        setMsg(`冲突已处理（${relPath} → ${choice}）`)
      } catch (e) { setErr(e.message) } finally { setBusy(false) }
    }
    const stageLabels = { full: '全量同步', up: '上行推送', down: '下行拉取', retry: '重试中', conflict: '冲突待决', stopped: '已停止', idle: '空闲', partial: '部分待同步', waiting: '等待释放', unavailable: '未配置云端' }
    const conflicts = syncState?.conflicts || []
    return h('section', { className: 'juscite-backup-card', 'data-workspace-sync': true, 'aria-label': '工作空间双向同步' },
      h('h2', null, '工作空间双向同步'),
      h('p', null, '单执行器（full > up > down）：显式选定根、文件范围与目标云端 profile。冲突默认保留本地备份与云端版本，由你裁决后替换并可回滚。'),
      syncState?.profile && h('p', { 'data-sync-profile': true }, `目标：${syncState.profile.origin} · 版本：${syncState.profile.version} · 外发域：${syncState.profile.outboundHost || '未指定'}`),
      syncState && h('p', { 'data-sync-stage': syncState.stage || syncState.state }, `阶段：${stageLabels[syncState.stage] || syncState.stage || syncState.state} · 待同步：${syncState.pendingCount ?? 0} 项`),
      (syncState?.offlineNotice || (syncState?.pendingCount > 0 && syncState?.state !== 'syncing')) && h('p', { className: 'juscite-backup-notice', 'data-sync-offline-notice': true }, syncState.offlineNotice || '待同步项已保留、未外发'),
      err && h('p', { role: 'alert', className: 'juscite-backup-error' }, err),
      msg && h('p', { role: 'status', className: 'juscite-backup-notice' }, msg),
      h('label', null, '工作区根 ID（留空用当前活动根）', h('input', { value: rootId, onChange: e => setRootId(e.target.value), placeholder: 'activeWorkspaceId' })),
      h('label', null, '远端 Profile ID', h('input', { value: profileId, onChange: e => setProfileId(e.target.value), placeholder: 'default' })),
      h('label', null, '指定同步文件（每行或逗号分隔相对路径，留空按已登记集合）', h('input', { value: pathsText, onChange: e => setPathsText(e.target.value), placeholder: '例：合同/草稿.txt' })),
      h('div', { className: 'juscite-backup-actions' },
        button('开始同步', runStart, { disabled: busy, className: 'juscite-backup-button primary' }),
        button('停止同步', runStop, { disabled: busy }),
        button('刷新同步状态', () => { void refresh() }, { disabled: busy })),
      conflicts.length > 0 && h('div', { 'data-sync-conflicts': true, style: { marginTop: 12 } },
        h('h3', { style: { fontSize: 14, margin: '8px 0' } }, `冲突裁决（${conflicts.length}）`),
        conflicts.map(c => h('article', { key: c.relPath, className: 'juscite-backup-point', 'data-sync-conflict-item': c.relPath },
          h('strong', null, `${c.relPath} · ${c.choice ? '已选 ' + c.choice : '待裁决'}`),
          h('p', null, `本地备份：${c.backupPath || '无'} · 云端副本：${c.remotePath || '无'}`),
          h('div', { className: 'juscite-backup-actions' },
            button('保留本地副本', () => { void resolve(c.relPath, 'local') }, { disabled: busy }),
            button('保留云端副本', () => { void resolve(c.relPath, 'remote') }, { disabled: busy }),
            (c.rollbackPath || c.backupPath) && button('从备份回滚', () => { void resolve(c.relPath, 'rollback') }, { disabled: busy }))))))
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
        available&&h(BackupSettings,{button,directory,chooseDirectory,job,restore:path=>{setArchive(path);setPrepared(null);setConfirmation(null)}}),
        h(DataPortabilityCard,{button}),
        h(WorkspaceSyncCard,{button}),
        h(AccountLifecycleCard,{button}),
        h('section',{className:'juscite-backup-card','data-backup-automation':true,'aria-label':'自动备份、WebDAV、文件夹同步与传输'},
          h('h2',null,'自动备份与传输'),
          h('p',null,'日/周自动备份与保留份数（不要求 WebDAV 启用；输出目录禁入受备份源内）、WebDAV 快照同步（凭据入 keychain，未启用零外网）、案件文件夹游标同步（/workspace-sync/*）与断点下载/受控 OSS 直传（/transfers/*，302 与未授权域拒发）。'),
          h('div',{className:'juscite-backup-actions'},
            button('刷新备份计划',()=>{void homeRequest('juscite-workspace/backup/schedule').then(v=>setNotice('计划频率：'+(v.schedule?.cadence||'daily')+'，保留 '+(v.schedule?.retentionCount??2)+' 份')).catch(e=>setError(e.message))}),
            button('刷新同步状态',()=>{void homeRequest('juscite-workspace/workspace-sync/status').then(v=>setNotice('文件夹同步：'+(v.configured?v.scopeKey:'未配置'))).catch(e=>setError(e.message))}),
            button('刷新传输列表',()=>{void homeRequest('juscite-workspace/transfers/list').then(v=>setNotice('传输条目：'+(v.items?.length??0)+' 项')).catch(e=>setError(e.message))}),
            button('刷新下载状态',()=>{void homeRequest('juscite-workspace/transfers/status').then(v=>setNotice('下载状态：'+(v.items?.length??0)+' 项'+(v.items?.[0]?(' · '+v.items[0].status):''))).catch(e=>setError(e.message))}),
            button('取消最近下载',()=>{void homeRequest('juscite-workspace/transfers/status').then(v=>{const active=(v.items||[]).find(i=>['preparing','downloading','writing'].includes(i.status));if(!active){setNotice('当前无进行中的下载任务');return}return homeRequest('juscite-workspace/transfers/cancel',{id:active.id}).then(()=>setNotice('已请求取消下载：'+active.id))}).catch(e=>setError(e.message))}))),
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
    if(!response.ok||value.ok===false)throw Object.assign(new Error(value.message||value.error?.message||'业务操作未完成（'+(value.error?.code||value.error||response.status)+'）'),{payload:value,code:value.code||value.error})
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

  const intakeSamples=[
    ['12368开庭短信','【北京市朝阳区人民法院】12368通知：原告林安宁，被告赵明远，买卖合同纠纷，（2026）京0105民初142号，定于2026年12月18日09:30开庭。标的额：12万元。'],
    ['一句话说收案','新案：委托人林安宁，对方赵明远，民间借贷纠纷，拟提起民事一审。标的额：56000元。收案日期尚未确定。'],
    ['家庭纠纷','委托人林安宁，对方赵明远，离婚纠纷，需要整理子女抚养和财产资料，具体金额与程序阶段待核。'],
    ['非诉合同审查','委托人合成北辰有限公司，非诉合同审查：请核对服务合同版本、审查立场和交付要求，交付日期待确定。'],
    ['收到判决书','原告林安宁，被告赵明远，收到买卖合同纠纷一审判决书。实际送达日、是否上诉及后续办理事项待核，不推测法定期限。'],
  ]
  const intakeEmpty=()=>({title:'',party:'',opponent:'',caseNo:'',case_type:'',cause:'',court:'',our_role:'',opened_on:'',amount_cents:'',client_id:'',case_status:'draft',hearing_at:'',tasks:[],unknowns:[],conflictReviewed:false,conflictReason:''})
  const intakeYuan=value=>value===''?'':(BigInt(value)/100n)+'.'+String(BigInt(value)%100n).padStart(2,'0')
  const intakeCents=value=>{if(!value.trim())return '';if(!/^\d+(?:\.\d{1,2})?$/.test(value))throw new Error('标的额请填非负金额，最多两位小数；未知留空。');const[whole,fraction='']=value.split('.');return(BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0')))+''}
  /* P01-W58（A1253）：材料摄取作业失败调和展示区——原样显示 stage/code、部分完成
     数（两成功一失败显示 2/3 与失败原因）、重试失败段按钮（调现 /materials/retry
     调和入口：只重跑失败段）；重启后 running→interrupted 显示「已中断·可重试」；
     失败通知只落本列表，不建消息系统。 */
  const materialJobsUrl = '/v1/dsh/plugin-api/api/juscite-workspace/materials'
  const materialJobStatusLabel = { queued: '排队中', running: '摄取中', completed: '已完成', partial: '部分完成', failed: '失败', cancelled: '已取消', interrupted: '已中断·可重试' }
  const materialJobStageState = { pending: '待执行', running: '进行中', completed: '已完成' }
  async function materialJobsRequest(path, body) {
    const r = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(materialJobsUrl + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(r.body)
    if (!r.ok || value.ok === false) throw new Error(value.message || '材料摄取任务状态未取得')
    return value
  }
  function MaterialPagePanel({source}) {
    const button=(label,onClick,props)=>h('button',{type:'button',className:'juscite-home-button',onClick,...props},label)
    const [jobs,setJobs] = useState([]), [selected,setSelected] = useState([])
    const [config,setConfig] = useState(null), [parser,setParser] = useState('')
    const [notice,setNotice] = useState(''), [busy,setBusy] = useState(false)
    const keyInput = useRef(null)
    const [open,setOpen] = useState(false)
    const call = async (action,body={}) => {
      const r = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
        '/v1/dsh/plugin-api/api/juscite-workspace/material-jobs/'+action,'POST',JSON.stringify({...body,caseId:source.caseId}))
      const value = JSON.parse(r.body)
      if (!r.ok || !value.ok) throw new Error(value.message || value.error || '作业请求失败')
      return value
    }
    useEffect(()=>{
      if (!open) return
      let live=true,timer
      const read=async()=>{
        try {
          const data=await call('list')
          if(live)setJobs(data.jobs)
        } catch(error){ if(live)setNotice(error.message) }
        if(live)timer=setTimeout(read,1800)
      }
      call('settings').then(data=>{if(live)setConfig(data.settings)},error=>{if(live)setNotice(error.message)})
      read()
      return ()=>{live=false;clearTimeout(timer)}
    },[source.caseId,open])
    const act=async (action,body={})=>{
      if (['extract','volume','resume','recover-failed-pages'].includes(action)) {
        body.allowModel=window.confirm('允许将所选待处理页原文（表格仅限摘要）发送给已配置模型生成待核页卡吗？取消仅在本机提取。关闭表格摘要时跳过表格发送。')
      }
      setBusy(true)
      try {
        const value=await call(action,body)
        if(value.settings)setConfig(value.settings)
        setNotice(action==='corpus-key' ? value.enabled?'系统密钥已启用':'系统密钥已停用' : value.reused?'已复用作业':'已受理')
        setJobs((await call('list')).jobs)
      } catch(error){setNotice(error.message)} finally {setBusy(false)}
    }
    const start=type=>act(type,{sourceId:source.id,materialIds:selected,overrides:parser?{parser}:{}})
    const choices=source.items.filter(i=>i.path&&['done','partial'].includes(i.status))
    return h('details',{onToggle:event=>setOpen(event.currentTarget.open)},h('summary',null,'材料作业 · '+source.caseId+' · '+source.createdAt),
      h('p',null,'按勾选顺序分卷。模型页卡仅供核对，扫描页可能缺字。'),
      !choices.length&&h('p',null,'本批次没有已登记的案卷相对路径。请先刷新案卷目录，再摄取材料。'),
      choices.map(i=>h('label',{key:i.materialId},h('input',{type:'checkbox',checked:selected.includes(i.materialId),
        onChange:e=>setSelected(e.target.checked?[...selected,i.materialId]:selected.filter(id=>id!==i.materialId))}),i.name)),
      h('label',null,'仅本次覆盖 ',h('select',{value:parser,onChange:e=>setParser(e.target.value)},
        h('option',{value:''},'沿用默认'),h('option',{value:'local'},'本机详细'),h('option',{value:'native'},'内置简析'))),
      ['extract','volume'].map(type=>button(type==='volume'?'启动选卷':'启动抽取',()=>start(type),{key:type,disabled:busy||!selected.length})),
      config&&h('details',null,h('summary',null,'全局解析设置 v'+config.configVersion+' · '+config.parser),
        h('p',null,'PDF 按页读取，Office 默认使用本机详细解析，可改用内置简析。图片仅支持本机识别。'),
        button('默认本机详细',()=>act('settings',{settings:{parser:'local'}}),{disabled:busy}),
        button('默认内置简析',()=>act('settings',{settings:{parser:'native'}}),{disabled:busy}),
        button(config.options.ocr?'关本机 OCR':'开本机 OCR',()=>act('settings',{settings:{ocr:!config.options.ocr}}),{disabled:busy}),
        button(config.enrichers.length?'关表格摘要':'开表格摘要',()=>act('settings',{settings:{table:!config.enrichers.length}}),{disabled:busy}),
        h('input',{ref:keyInput,type:'password',autoComplete:'off',placeholder:'本案语料库密钥'}),
        button('保存至系统密钥库',()=>{const key=keyInput.current.value;keyInput.current.value='';act('corpus-key',{enabled:true,key})},{disabled:busy}),
        button('查询密钥状态',()=>act('corpus-key'),{disabled:busy}),
        button('删除密钥',()=>{if(window.confirm('删除本案保存的密钥？'))act('corpus-key',{enabled:false})},{disabled:busy})),
      h('p',{role:'status'},notice),
      jobs.map(job=>{
        const run=(name,options)=>act(name,{taskId:job.taskId,...options})
        return h('details',{key:job.taskId},h('summary',null,job.type+' · '+job.state+' · v'+job.config.configVersion+' · '+job.createdAt),
          ['running','queued'].includes(job.state)&&button('暂停',()=>run('pause'),{disabled:busy}),
          ['running','queued','paused','interrupted','pausing'].includes(job.state)&&button('取消',()=>run('cancel'),{disabled:busy}),
          ['paused','interrupted','partial','failed'].includes(job.state)&&button('恢复缺页',()=>run('resume'),{disabled:busy}),
          ['done','partial','failed'].includes(job.state)&&button('强制重扫',()=>{if(window.confirm('清除本作业页卡并重扫全部页？'))run('resume',{force:true})},{disabled:busy}),
          job.cardRevision&&button('整理本版页卡',()=>run('memo',{cardRevision:job.cardRevision}),{disabled:busy}),
          job.memo&&h('pre',null,job.memo.text),
          job.items.map(item=>h('details',{key:item.materialId},h('summary',null,item.name+' · '+item.state+' · 尝试 '+item.attempts),
            item.state==='failed'&&button('仅重试失败页',()=>run('recover-failed-pages',{materialId:item.materialId}),{disabled:busy}),
            item.pages.map(row=>h('details',{key:row.page},h('summary',null,'页 '+row.page+' · '+row.state+' '+(row.error||'')),
              h('pre',null,row.text),row.table&&h('p',null,row.table.rows+' 行 · '+row.table.columns+' 列'+(row.table.coverage?' · 未显示 '+row.table.coverage.skippedRows+' 行 · 截断区含关键词 '+row.table.coverage.lateKeywordRows+' 行，不能据此求和':'')),h('pre',null,row.card))))))
      }))
  }
  function LayoutPages({job,item,reload}){
    const [view,setView]=useState(null),[box,setBox]=useState(null),[pending,setPending]=useState(false),[error,setError]=useState('')
    const ticket=useRef(0)
    useEffect(()=>()=>{ticket.current++},[])
    const run=async(page,recognize=false)=>{
      const serial=++ticket.current
      setView(null);setBox(null);setError('');setPending(true)
      try{
        const response=await materialJobsRequest('/source-page',{caseId:job.caseId,document:item.materialId,revision:item.revision,page,
          ...(recognize?{action:'recognize-layout'}:{layoutJob:job.id})})
        if(serial!==ticket.current)return
        if(recognize)await reload()
        else setView(response)
      }catch(e){if(serial===ticket.current)setError(e.message)}
      finally{if(serial===ticket.current)setPending(false)}
    }
    const pages=(item.pages??[]).filter(p=>p.source!=='text-layer')
    if(!pages.length)return null
    const layout=view?.layout
    return h('div',{style:{marginBlock:8}},
      h('strong',null,item.name),
      job.generation!=='ppstructure-v3.6.0'&&h('button',{type:'button',className:'juscite-home-button',disabled:pending,
        onClick:()=>run(pages[0].page,true)},'用本机版面识别重读扫描页'),
      pages.map(p=>p.layoutAvailable?h('button',{key:p.page,type:'button',className:'juscite-home-button',disabled:pending,
        onClick:()=>run(p.page)},'核对第 '+p.page+' 页版面'):p.error&&h('p',{key:p.page},'第 '+p.page+' 页 · '+p.error)),
      error&&h('p',{role:'alert'},error),
      layout&&h('section',{'aria-label':'核对版面'},
        h('p',null,'第 '+view.page+' 页 · '+layout.width+' × '+layout.height+' · 机器识别，待核对原件'),
        h('div',{style:{display:'grid',gridTemplateColumns:'minmax(0, 3fr) minmax(0, 2fr)',gap:12}},
          h('svg',{viewBox:'0 0 '+layout.width+' '+layout.height,style:{width:'100%',maxHeight:520}},
            h('image',{href:'data:image/jpeg;base64,'+layout.preview,width:layout.width,height:layout.height}),
            box&&h('rect',{x:box[0],y:box[1],width:box[2]-box[0],height:box[3]-box[1],stroke:'#b53c00',strokeWidth:3,fill:'#ffb90033'})),
          h('div',{style:{maxHeight:520,overflow:'auto'}},layout.blocks.map(block=>
            h('div',{key:block.blockId},h('button',{type:'button',className:'juscite-home-button',onClick:()=>setBox(block.bbox)},
              block.readingOrder+' · '+block.label+' · '+(block.recScore==null?'无识别分数':Math.round(block.recScore*100)+'%')),
              block.cells?block.cells.map((b,i)=>h('button',{type:'button',key:i,onClick:()=>setBox(b)},'单元格 '+(i+1))):h('p',null,block.text))))),
        h('button',{type:'button',onClick:()=>setView(null)},'收起版面')))
  }
  /* P05-W59（A0419）：法院文书送达任务区块——列链接/文书/FID/真实状态、人工验证码续跑、独立签收（与下载分开）。 */
  const courtStatusLabel = { pending: '待处理', running: '处理中', waiting_captcha: '待人工验证码', waiting_user: '待用户确认页面操作', completed: '已完成', partial: '部分完成', failed: '失败', cancelled: '已取消', interrupted: '已中断·可重试' }
  const courtReceiptLabel = { not_sent: '未签收（下载不会自动签收）', sending: '签收发送中', confirmed: '签收确认已受理（以法院官方页面为准）', rejected: '签收被拒', unknown: '签收响应未知：请人工核对，不自动重发' }
  async function courtDocumentRequest(path, body) {
    const r = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-workspace/court-document' + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(r.body)
    if (!r.ok || value.ok === false) { const error = new Error(value.message || value.error || '法院文书任务请求未完成'); error.code = value.code; throw error }
    return value
  }
  function CourtDocumentPanel() {
    const [jobs, setJobs] = useState([]), [url, setUrl] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [open, setOpen] = useState(false)
    const [answers, setAnswers] = useState({})
    useEffect(() => {
      if (!open) return
      let live = true
      const tick = async () => { try { const value = await courtDocumentRequest('/jobs'); if (live) setJobs(value.jobs || []) } catch (error) { if (live) setNotice(error.message) } }
      void tick()
      const timer = setInterval(tick, 2500)
      return () => { live = false; clearInterval(timer) }
    }, [open])
    const act = async (fn, message) => { setBusy(true); try { const value = await fn(); if (value.job) setJobs(previous => [value.job, ...previous.filter(row => row.id !== value.job.id)]); setNotice(value.message || message || '已更新'); return value } catch (error) { setNotice(error.message); return null } finally { setBusy(false) } }
    const start = () => act(() => courtDocumentRequest('/start', { url }), '法院文书任务已受理')
    const resume = (job, extra = {}) => act(() => courtDocumentRequest('/resume', { id: job.id, ...extra }), '已续跑')
    const answer = job => resume(job, { captchaAnswer: answers[job.id] || '' })
    const confirmPage = job => { if (!job.userAction?.confirmKey) return; if (!window.confirm((job.userAction.message || '该页面按钮可能产生送达/核验效果') + '\n\n确认已由用户本人核对并继续？')) return; resume(job, { userConfirmations: [job.userAction.confirmKey] }) }
    const receipt = (job, acknowledgeUnknown = false) => { if (!acknowledgeUnknown && !window.confirm('签收是独立用户动作，可能产生送达效果。\n\n确认向法院端发送一次签收确认吗？普通下载不会自动签收。')) return; act(() => courtDocumentRequest('/receipt', { id: job.id, userConfirmed: true, acknowledgeUnknown }), '签收动作已提交') }
    return h('section', { 'data-court-document': '', 'aria-label': '法院文书送达', style: { marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--ds-border)' } },
      h('details', { onToggle: event => setOpen(event.currentTarget.open) }, h('summary', null, '法院文书送达任务（七站链接 · 逐文书 FID · 人工验证码 · 签收独立）'),
        h('p', { className: 'juscite-home-muted' }, '普通下载只取文书、不发送签收；签收确认是独立用户动作。验证码缺私有识别器时任务停在待人工，须本人辨认输入后续跑。站点真实账号/VPN/线上协议与法定签收效力以官方为准（未验证）。'),
        h('div', { className: 'juscite-home-row' }, h('input', { type: 'url', value: url, placeholder: '粘贴法院送达链接（http/https）', 'aria-label': '法院送达链接', onChange: event => setUrl(event.target.value), style: { minWidth: 320 } }), h('button', { type: 'button', className: 'juscite-home-button', disabled: busy || !url.trim(), onClick: start }, '发起文书下载')),
        notice && h('p', { role: 'status' }, notice),
        !jobs.length ? h('p', { className: 'juscite-home-muted' }, '当前没有法院文书任务。') : h('ul', { style: { listStyle: 'none', padding: 0, margin: '8px 0' } }, jobs.map(job => h('li', { key: job.id, 'data-court-job': job.id, style: { padding: '10px 0', borderTop: '1px solid var(--ds-border)' } },
          h('div', null, h('strong', null, '法院文书 ' + job.id), ' · ' + (courtStatusLabel[job.status] || job.status), h('a', { href: job.url, target: '_blank', rel: 'noopener noreferrer', style: { marginLeft: 8 } }, '原链接')),
          job.summary && h('small', { style: { display: 'block', color: 'var(--ds-text-muted)' } }, '文书 ' + (job.summary.total || 0) + ' · 成功 ' + (job.summary.success || 0) + ' · 失败 ' + (job.summary.failed || 0) + ' · 本轮跳过已成功 ' + (job.summary.skipped || 0)),
          job.message && h('p', null, job.message),
          job.error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, '[' + (job.error.code || 'error') + '] ' + job.error.message),
          (job.documents || []).length > 0 && h('table', { style: { width: '100%', fontSize: 12, borderCollapse: 'collapse' }, 'data-court-documents': '' }, h('thead', null, h('tr', null, ['文书', '远端ID', '文书号', 'FID', '状态', '原 URL', '失败原因'].map(label => h('th', { key: label, style: { textAlign: 'left', padding: '4px 6px' } }, label)))),
            h('tbody', null, job.documents.map(row => h('tr', { key: row.source + '|' + row.remoteId, 'data-court-fid': row.fid || '' }, h('td', null, row.name || '未命名文书'), h('td', null, row.remoteId || ''), h('td', null, row.docNo || '—'), h('td', null, row.fid || '—'), h('td', null, row.downloadStatus === 'success' ? '成功' : '失败'), h('td', null, row.originalUrl ? h('a', { href: row.originalUrl, target: '_blank', rel: 'noopener noreferrer' }, '来源') : '—'), h('td', null, row.error || '—'))))),
          job.status === 'waiting_captcha' && h('div', { 'data-court-captcha': '', style: { marginTop: 8, padding: 8, border: '1px dashed var(--ds-border)' } },
            h('strong', null, '待人工验证码 · ' + (job.captcha?.title || '')),
            h('span', null, '：该站点需要人工辨认验证码，系统不自动识别假称通过。'),
            job.captcha?.imageBase64 && h('div', null, h('img', { src: 'data:' + (job.captcha.mimeType || 'image/png') + ';base64,' + job.captcha.imageBase64, alt: '人工验证码图像', style: { maxHeight: 90, display: 'block', margin: '6px 0' } })),
            h('input', { value: answers[job.id] || '', 'aria-label': '人工验证码答案', placeholder: '输入验证码', onChange: event => setAnswers(previous => ({ ...previous, [job.id]: event.target.value })) }),
            h('button', { type: 'button', className: 'juscite-home-button', disabled: busy || !(answers[job.id] || '').trim(), onClick: () => answer(job) }, '提交验证码并续跑')),
          job.status === 'waiting_user' && h('div', { 'data-court-user-action': '', style: { marginTop: 8 } },
            h('p', null, job.userAction?.message || '页面出现可能产生送达/核验效果的按钮，等待用户确认。'),
            h('button', { type: 'button', className: 'juscite-home-button', disabled: busy || !job.userAction?.confirmKey, onClick: () => confirmPage(job) }, '已由用户确认「' + (job.userAction?.button || '页面确认') + '」，继续')),
          ['partial', 'failed', 'interrupted', 'cancelled', 'completed'].includes(job.status) && h('button', { type: 'button', className: 'juscite-home-button', style: { marginTop: 6 }, disabled: busy, onClick: () => resume(job) }, job.status === 'completed' ? '检查新增/缺失项并续跑' : '重试缺失/失败项'),
          ['running', 'pending'].includes(job.status) && h('button', { type: 'button', className: 'juscite-home-button', style: { marginTop: 6, marginLeft: 8 }, disabled: busy, onClick: () => act(() => courtDocumentRequest('/cancel', { id: job.id }), '已请求取消') }, '取消任务'),
          h('div', { 'data-court-receipt': '', style: { marginTop: 8, paddingTop: 6, borderTop: '1px dotted var(--ds-border)' } },
            h('small', null, '签收状态：' + (courtReceiptLabel[job.receipt?.state || 'not_sent'] || job.receipt?.state)),
            job.receipt?.message && h('span', { style: { marginLeft: 8, color: 'var(--ds-text-muted)' } }, job.receipt.message),
            job.receipt?.state !== 'confirmed' && h('button', { type: 'button', className: 'juscite-home-button', style: { marginLeft: 8 }, disabled: busy || job.receipt?.state === 'sending', onClick: () => receipt(job, job.receipt?.state === 'unknown') }, job.receipt?.state === 'unknown' ? '核对后确认再次签收（可能产生送达效果）' : '独立签收确认（可能产生送达效果）'),
            h('small', { style: { display: 'block', color: 'var(--ds-text-muted)' } }, '签收确认与下载分开：仅用户明确点击并确认后才发送；未知响应不会自动重发，需人工核对后再决定。')))))))
  }
  function MaterialJobsPanel() {
    const [jobs, setJobs] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
    const reload = async () => { const value = await materialJobsRequest('/jobs'); setJobs(value.jobs.slice(0, 5)); return value }
    useEffect(() => {
      let live = true, timer = null
      const tick = async () => { try { await reload(); setError('') } catch (err) { if (live) setError(err.message) } if (live) timer = setTimeout(tick, 1500) }
      tick()
      return () => { live = false; if (timer) clearTimeout(timer) }
    }, [])
    const act = async (path, body) => { setBusy(true); try { await materialJobsRequest(path, body); await reload() } catch (err) { setError(err.message) } finally { setBusy(false) } }
    const stageText = job => ['scan', 'parse', 'recognize', 'publish'].filter(name => job.stages?.[name]).map(name => name + ' ' + (materialJobStageState[job.stages[name]] || job.stages[name])).join(' · ')
    const troubleItems = job => (job.items || []).filter(item => ['failed', 'partial', 'rejected'].includes(item.status))
    return h('section', { 'data-material-jobs': '', className: 'juscite-home-card', 'aria-label': '材料摄取任务' },
      h('h2', null, '材料摄取任务'),
      jobs?.filter(job=>['completed','partial'].includes(job.status)).map(source=>h(MaterialPagePanel,{key:source.id,source})),
      h('p', { className: 'juscite-home-muted' }, '摄取失败原样显示阶段与错误码；已成功材料保留，重试只跑失败段。整理与命中不表示原文已核验。'),
      error && h('p', { role: 'alert', className: 'juscite-home-error' }, error),
      !jobs ? h('p', { className: 'juscite-home-muted' }, '正在读取摄取任务…')
        : jobs.length === 0 ? h('p', { className: 'juscite-home-muted' }, '当前没有材料摄取任务。')
          : h('ul', { style: { listStyle: 'none', padding: 0, margin: '8px 0' } }, jobs.map(job => h('li', { key: job.id, 'data-material-job': job.id, style: { padding: '8px 0', borderTop: '1px solid var(--ds-border)' } },
            h('div', null, h('strong', null, '作业 ' + job.id), ' · ' + (materialJobStatusLabel[job.status] || job.status),
              job.counts?.materials ? h('span', { style: { marginLeft: 8, color: 'var(--ds-text-muted)' }, 'data-material-counts': '' }, '完成 ' + (job.counts.done || 0) + '/' + job.counts.materials) : null,
              job.attempt > 1 ? h('span', { style: { marginLeft: 8, color: 'var(--ds-text-muted)' } }, '第 ' + job.attempt + ' 轮') : null),
            h('small', { style: { display: 'block', color: 'var(--ds-text-muted)' } }, stageText(job)),
            job.stages?.publish==='completed'&&job.items?.map(item=>h(LayoutPages,{key:job.id+':'+job.attempt+':'+item.materialId+':'+item.revision,job,item,reload})),
            job.error && h('p', { role: 'alert', style: { margin: '4px 0', color: 'var(--ds-danger)' }, 'data-material-job-error': '' }, '[' + (job.error.code || 'error') + '] ' + job.error.message),
            troubleItems(job).map(item => h('p', { key: item.materialId, style: { margin: '4px 0', color: 'var(--ds-danger)' } }, item.name + '：[' + (item.error?.code || item.status) + '] ' + (item.error?.message || '未完成') + (item.missing?.length ? '（缺页 ' + item.missing.join('、') + '）' : ''))),
            ['interrupted', 'partial', 'failed', 'cancelled'].includes(job.status) && h('button', { type: 'button', className: 'juscite-home-button', style: { marginTop: 6 }, 'data-material-retry': '', disabled: busy, onClick: () => act('/retry', { id: job.id }) }, '重试失败段'),
            ['running', 'queued'].includes(job.status) && h('button', { type: 'button', className: 'juscite-home-button', style: { marginTop: 6, marginLeft: 8 }, disabled: busy, onClick: () => act('/cancel', { id: job.id }) }, '取消摄取')))), h(CourtDocumentPanel))
  }
  function IntakeExtraction({row,api,button,run,dirty,accept}){
    const [materials,setMaterials]=useState([{name:row.title,text:row.text}])
    const [checked,setChecked]=useState([]),[override,setOverride]=useState(false)
    const [feedback,setFeedback]=useState(null),[failed,setFailed]=useState(null)
    const plan=row.plan,latest=useRef(null)
    latest.current={row,dirty,accept}
    useEffect(()=>()=>{latest.current=null},[])
    function update(i,key,value){
      setMaterials(materials.map((m,n)=>n===i?{...m,[key]:value}:m))
      setFailed(null)
    }
    function submit(extract){
      if(dirty||row.mode==='offline'&&extract)return
      if(extract&&!window.confirm('将把下列材料的名称和每份前 3000 字发送给当前模型，可能产生费用。确认已获授权？'))return
      const request={id:row.id,expectedRevision:row.revision}
      setFailed(null)
      run(async()=>{
        let value
        try{
          value=extract?await api('/extract',{...request,materials,confirm:true}):
            await api('/apply-plan',{...request,fields:checked,override,planHash:plan.planHash})
        }catch(e){if(e.payload?.readRanges)setFailed(e.payload);throw e}
        const now=latest.current
        if(!now||now.dirty||now.row!==row)throw Error('来件已变动，结果已保存。请重新打开来件核对，当前编辑未覆盖。')
        setChecked([]);setOverride(false);setFeedback(extract?null:value)
        await now.accept(value)
      })
    }
    const coverage=failed||plan
    return h('details',{className:'juscite-intake-receipt'},
      h('summary',null,'材料抽取 · 逐项复核后写入草稿'),
      dirty&&h('p',null,'请先保存来件及人审草稿。'),
      row.mode==='offline'?h('p',null,'纯离线模式不会发送材料。'):h('fieldset',null,
        h('legend',null,'最多 8 份，每份只读前 3000 字。仅在确认后调用模型。'),
        materials.map((m,i)=>h('div',{key:i},
          h('label',null,'材料名称 '+(i+1),h('input',{value:m.name,onChange:e=>update(i,'name',e.target.value)})),
          h('label',null,'材料正文 '+(i+1),h('textarea',{value:m.text,onChange:e=>update(i,'text',e.target.value)})),
          i>0&&button('移除材料 '+(i+1),()=>setMaterials(materials.filter((_,n)=>i!==n))))),
        materials.length<8&&button('添加材料',()=>setMaterials([...materials,{name:'',text:''}])),
        !dirty&&button('抽取候选',()=>submit(true))),
      coverage&&h('div',null,h('strong',null,failed?'本次失败，以下为送读范围':'已保存计划的送读范围'),
        coverage.readRanges.map(m=>h('p',{key:m.name},m.name+' · '+m.readChars+' 字，范围 '+m.range+'，未读尾部 '+m.omitted+' 字')),
        coverage.unread.map(m=>h('p',{key:m.name},m.name+' · '+m.reason))),
      plan&&!failed&&h('fieldset',null,h('legend',null,'候选来自上次抽取，修改上方材料后须重新抽取。'),
        Object.entries(plan.fields).map(([name,f])=>h('label',{key:name,className:'juscite-intake-inline'},
          h('input',{type:'checkbox',disabled:!!plan.appliedPlanHash||['client_id','conflictReason'].includes(name),checked:checked.includes(name),
            onChange:e=>setChecked(e.target.checked?[...checked,name]:checked.filter(k=>k!==name))}),
          name+' · '+f.value+'（'+f.source+' '+f.range+'）'+(row.draft[name]?' · 已有 '+row.draft[name]:''))),
        plan.unknowns.length>0&&h('p',null,'未识别或不能定位原文 · '+plan.unknowns.join('、')),
        plan.appliedPlanHash?h('p',null,'已应用，进一步更改请人工编辑或重新抽取。'):
          h(React.Fragment,null,h('label',{className:'juscite-intake-inline'},h('input',{type:'checkbox',checked:override,onChange:e=>setOverride(e.target.checked)}),'覆盖已有内容'),
            checked.length>0&&!dirty&&button('仅更新勾选字段',()=>submit(false)))),
      feedback&&h('p',{role:'status'},'已写入 '+(feedback.applied.join('、')||'无')+' · 跳过 '+(feedback.skipped.map(f=>f.field+' '+f.reason).join('、')||'无')))
  }
  /* ── P07-W02 / K0176：合同导入回填（真实 IntakePage；只对 workspace/intake-document.js 的
   * 文档文字层 contract 识别返回做待确认草稿展示；逐项复核、默认仅填空；取消/待确认不写案）。 ── */
  function ContractImportPanel({onNavigate}) {
    const [filePath,setFilePath]=useState(''),[mode,setMode]=useState('model'),[draft,setDraft]=useState(null),[requestId,setRequestId]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[selected,setSelected]=useState({}),[caseId,setCaseId]=useState(''),[confirmParty,setConfirmParty]=useState(false),[terms,setTerms]=useState([])
    const btn=(label,onClick,props={})=>h('button',{type:'button',className:'juscite-home-button',disabled:busy,onClick,...props},label)
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const pick=async file=>{if(!file)return;const path=window.dsGui?.getLocalFilePath?await window.dsGui.getLocalFilePath(file):'';if(!path)throw Error('无法取得本机文件路径，请从桌面文件选择器选择');setFilePath(path)}
    const recognize=()=>run(async()=>{
      const value=await homeRequest('juscite-cases/recognize-contract',{filePath,mode,...(caseId.trim()?{caseId:caseId.trim()}:{})})
      setDraft(value.draft);setRequestId(value.requestId);setSelected(Object.fromEntries(value.draft.fields.filter(f=>f.value).map(f=>[f.field,true])))
      setNotice('识别来源：'+(value.recognition?.used==='offline'?'离线规则兜底（未假称模型识别）':'模型建议')+' · 待逐项复核；尚未写入案件或合同台账。')
    })
    const loadTerms=()=>run(async()=>{if(!caseId.trim())throw Error('请填写案件 ID 以查询合同字段');setTerms((await homeRequest('juscite-cases/contract-terms?caseId='+encodeURIComponent(caseId.trim()))).terms||[])})
    const apply=()=>run(async()=>{
      if(!caseId.trim())throw Error('请填写案件 ID 以应用合同字段')
      const fields=Object.entries(selected).filter(([,v])=>v).map(([k])=>k)
      if(!fields.length)throw Error('请勾选需要回填的字段')
      if(!window.confirm('按勾选字段回填合同台账？默认仅填空，不覆盖已填字段，不写入收案日或诉争标的。'))return
      const value=await homeRequest('juscite-cases/recognize-contract/apply',{caseId:caseId.trim(),requestId,fields,confirm:true,confirmParty})
      setNotice('已应用：'+(value.applied.join('、')||'无')+(value.skipped.length?'；跳过已有内容：'+value.skipped.map(s=>s.field).join('、'):'')+'（未覆盖已填字段）')
    })
    const cancel=()=>run(async()=>{if(!requestId)throw Error('没有待确认的合同识别草稿');await homeRequest('juscite-cases/recognize-contract/cancel',{requestId});setDraft(null);setRequestId('');setNotice('已取消该待确认合同草稿，未写案。')})
    return h('section',{className:'juscite-home-card','aria-label':'合同导入回填','data-contract-import':true},
      h('h2',null,'合同导入回填（逐项复核后应用）'),
      h('p',null,'合同候选只取主体、签订日、价款/币种、事项及出处；不把合同日期/价款当作收案日或诉争标的；默认仅填空，不覆盖已填字段。'),
      h('label',null,'合同文件',h('input',{type:'file',accept:'.pdf,.doc,.docx,.xlsx,.xls,.txt',disabled:busy,onChange:event=>{const file=event.target.files?.[0];pick(file).catch(e=>setError(e.message))}})),
      h('label',null,'合同路径',h('input',{value:filePath,onChange:event=>setFilePath(event.target.value),placeholder:'本机合同文件绝对路径'})),
      h('label',null,'识别模式',h('select',{value:mode,onChange:event=>setMode(event.target.value)},h('option',{value:'model'},'模型（无模型走离线兜底并注明）'),h('option',{value:'smart'},'智能'),h('option',{value:'offline'},'纯离线'))),
      h('label',null,'案件 ID（可选；应用时必填）',h('input',{value:caseId,onChange:event=>setCaseId(event.target.value)})),
      h('div',{className:'juscite-home-row'},btn('识别合同',recognize,{disabled:busy||!filePath.trim()}),btn('查询合同字段',loadTerms,{disabled:busy||!caseId.trim()})),
      error&&h('p',{role:'alert'},error),notice&&h('p',{role:'status'},notice),
      draft&&h('div',{'data-contract-draft':true},
        h('ul',null,draft.fields.map(f=>h('li',{key:f.field},h('label',null,h('input',{type:'checkbox',checked:!!selected[f.field],disabled:!f.value,onChange:event=>setSelected({...selected,[f.field]:event.target.checked})}),f.field+'：'+(f.value||'（未知留空）')),(f.sourceRefs||[]).length?h('small',null,'出处：'+f.sourceRefs.map(r=>'第'+r.page+'页 / '+r.quote).join('；')):h('small',null,'未见可定位出处（unknown 留空）')))),
        draft.pending.length>0&&h('p',null,'待人工核对（unknown 留空）：'+draft.pending.join('、')),
        h('label',null,h('input',{type:'checkbox',checked:confirmParty,onChange:event=>setConfirmParty(event.target.checked)}),'若既有当事人字段为空，明确勾选可用合同主体回填该当事人'),
        h('div',{className:'juscite-home-row'},btn('按勾选应用（默认仅填空）',apply,{disabled:busy||!caseId.trim()}),btn('取消草稿',cancel,{disabled:busy}))),
      terms.length>0&&h('div',{'data-contract-terms':true},h('h3',null,'本案合同字段'),h('ul',null,terms.map(t=>h('li',{key:t.id},(t.partyName||'—')+' · '+(t.signedOn||'未填')+' · '+(t.amountCents?t.amountCents+' 分':'未填')+' · '+(t.currency||'—')+' · '+(t.subject||'—'))))))
  }
  /* K0462：来件事实候选（带出处候选；缺日期不编造、冲突并列、未读明示；采纳才写主档）。 */
  function FactCandidatesPanel({intakeId,caseId}) {
    const [data,setData]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
    const btn=(label,onClick,props={})=>h('button',{type:'button',className:'juscite-home-button',disabled:busy,onClick,...props},label)
    const run=async fn=>{setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
    const query=()=>intakeId?'?intakeId='+encodeURIComponent(intakeId):(caseId?'?caseId='+encodeURIComponent(caseId):'')
    const refresh=()=>run(async()=>{if(!intakeId&&!caseId)return;setData(await homeRequest('juscite-cases/case-analysis/fact-candidates'+query()))})
    useEffect(()=>{refresh()},[intakeId,caseId])
    const start=()=>run(async()=>{const body=intakeId?{intakeId}:{caseId};const value=await homeRequest('juscite-cases/case-analysis/fact-candidates',body);setData(value);setNotice(value.existing?'同批已有候选（不重复请求）。':'已生成待人工核对事实候选。')})
    const decide=(runId,candidateId,decision)=>run(async()=>{const body={runId,candidateId,decision,...(intakeId?{intakeId}:{}),...(caseId?{caseId}:{})};const value=await homeRequest('juscite-cases/case-analysis/fact-candidates',{...body,action:'decide'});setData(value);setNotice(decision==='adopt'?'候选已采纳并写入主档（留审计）。':'候选已驳回（保留候选记录）。')})
    return h('section',{className:'juscite-home-card','aria-label':'事实候选','data-fact-candidates':true},
      h('h3',null,'事实候选（带出处，待人工采纳/驳回）'),h('p',null,'缺日期不编造、冲突值并列；同批未读材料明示。只有采纳才写主档。'),
      intakeId&&!caseId&&h('p',null,'尚未人审建档：可启动候选，建档后才能采纳到主档。'),
      h('div',{className:'juscite-home-row'},btn('启动事实候选抽取',start,{disabled:busy||(!intakeId&&!caseId)}),btn('刷新候选',refresh,{disabled:busy||(!intakeId&&!caseId)})),
      error&&h('p',{role:'alert'},error),notice&&h('p',{role:'status'},notice),
      data?.unreadMaterials?.length>0&&h('p',null,'同批未读材料：'+data.unreadMaterials.map(m=>m.name+'('+m.materialId+')').join('、')),
      data?.gaps?.length>0&&h('p',null,'缺口：'+data.gaps.join('；')),
      data?.candidates?.map(c=>h('div',{key:c.id,'data-fact-candidate':c.id},h('strong',null,c.statement+' = '+c.value+'（'+(c.status||'pending')+'）'),(c.sourceRefs||[]).map((r,i)=>h('small',{key:i},' · 出处 '+r.materialId+' r'+r.revision+' 第'+r.page+'页 「'+r.quote+'」')),c.status==='pending'&&h('span',null,' ',btn('采纳',()=>decide(data.run.id,c.id,'adopt'),{disabled:busy}),btn('驳回',()=>decide(data.run.id,c.id,'reject'),{disabled:busy})))))
  }
  function IntakePage({navigationTarget,onNavigateApplication,activeThreadId}={}) {
    const [mode,setMode]=useState('smart'),[text,setText]=useState(''),[images,setImages]=useState([]),[capability,setCapability]=useState(null),[auxiliary,setAuxiliary]=useState(true),[imageConsent,setImageConsent]=useState(false)
    const edited=useRef(new Set()),[backup,setBackup]=useState('')
    const [job,setJob]=useState(null),[draft,setDraft]=useState(null),[row,setRow]=useState(null),[recognition,setRecognition]=useState(null),[entryTitle,setEntryTitle]=useState(''),[due,setDue]=useState(''),[amount,setAmount]=useState('')
    const [records,setRecords]=useState([]),[pending,setPending]=useState(null),[archive,setArchive]=useState('active'),[status,setStatus]=useState(''),[query,setQuery]=useState(''),[procedures,setProcedures]=useState({}),[clients,setClients]=useState([])
    const [scanError,setScanError]=useState(null),[lastScanParams,setLastScanParams]=useState(null),[materialCounts,setMaterialCounts]=useState({processing:0,pending:0,review:0})
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[confirmed,setConfirmed]=useState(false),[detail,setDetail]=useState(null),[conflict,setConflict]=useState(null)
    const batchPicker=useRef(null),imagePicker=useRef(null),documentPicker=useRef(null),live=useRef(true),activeJob=job?.status==='running',locked=row?.status==='converted'
    const api=(path,body)=>homeRequest('juscite-cases/intake'+path,body),recognizer=(path,body)=>homeRequest('juscite-workspace/intake'+path,body)
    const refreshList=async()=>{const result=await api('?'+new URLSearchParams({archive,status,q:query}));if(live.current){setRecords(result.records);setPending(result.pending);const activeRows=(result.records||[]).filter(r=>!r.archived);const review=activeRows.filter(r=>r.status==='pending').length;let processing=0,pendingJobs=0;try{const j=await materialJobsRequest('/jobs');for(const job of (j?.jobs||[])){if(['running'].includes(job.status))processing+=1;else if(['queued','pending','interrupted','partial'].includes(job.status))pendingJobs+=1}}catch{}setMaterialCounts({processing,pending:pendingJobs+review,review})}}
    const retryScan=async()=>{if(!lastScanParams)return;await run(async()=>{const qs=new URLSearchParams({...lastScanParams,mode:'scan'}).toString();const res=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-workspace/files?'+qs,'GET');const payload=JSON.parse(res.body||'{}');if(!res.ok&&payload.error==='scan_permission_denied'){setScanError(payload);return}if(!res.ok)throw new Error(payload.message||'扫描失败');setScanError(null);setNotice('目录扫描完成，共 '+(payload.candidates?.length||0)+' 个可提取候选。')})}
    const reloadState=async()=>{const state=await recognizer('/state');if(live.current)setCapability(state)}
    const navigate=(key,target)=>{if(onNavigateApplication?.(key,target)!==true)setError('目标页面尚未注册，未跳转。')}
    const emit=()=>window.dispatchEvent(new Event('juscite-business-facts-changed'))
    const acceptRecognition=result=>{if(result.document){edited.current.clear();setBackup("");setText(result.sourceText);setDraft(null);setRecognition(null);setImages([]);setImageConsent(false);setConfirmed(false);return}setDraft(previous=>previous?.case_status==='active'?{...result.draft,case_status:'active',conflictReviewed:false,conflictReason:previous.conflictReason||''}:result.draft);setRecognition(result.recognition);setAmount(intakeYuan(result.draft.amount_cents));setEntryTitle(previous=>previous||result.draft.title);if(result.sourceText)setText(result.sourceText);setConfirmed(false)}
    const load=value=>{const saved=value.intake;setBackup('')
     edited.current=new Set(['title','party','opponent','caseNo','case_type','cause','court','our_role','opened_on','amount_cents','hearing_at','client_id','tasks'].filter(key=>saved.draft?.[key]!==undefined))
     setRow(saved);setDetail(value);setDraft(saved.draft);setEntryTitle(saved.title);setText(saved.text);setMode(saved.mode);setRecognition(saved.recognition);setDue(saved.due);setAmount(intakeYuan(saved.draft.amount_cents));setConfirmed(false);setConflict(null);setImages([]);setImageConsent(false);setJob(null)}
    const edit=(key,value)=>{edited.current.add(key);if(key==='party')edited.current.add('client_id');setDraft(previous=>({...previous,[key]:value,...(key==='party'?{client_id:''}:{})}));setConfirmed(false);if(['party','opponent'].includes(key))setConflict(null)}
    async function run(action){setBusy(true);setError('');setNotice('');try{await action()}catch(error){setError(error.message);setConflict(error.payload?.check||null)}finally{if(live.current)setBusy(false)}}
    useEffect(()=>{live.current=true;void reloadState().catch(error=>setError(error.message));homeRequest('juscite-cases/workbench/meta').then(value=>setProcedures(value.procedures)).catch(error=>setError(error.message));homeRequest('juscite-cases/clients?limit=1000').then(value=>setClients(value.clients)).catch(error=>setError(error.message));return()=>{live.current=false}},[])
    useEffect(()=>{void refreshList().catch(error=>setError(error.message))},[archive,status,query])
    useEffect(()=>{if(!navigationTarget?.sourceId)return;void run(async()=>{const value=await api('/item?id='+encodeURIComponent(navigationTarget.sourceId));if(navigationTarget.caseId&&value.intake.case_id!==navigationTarget.caseId)throw Error('所选案件中没有此来件');load(value)})},[navigationTarget?.sourceId,navigationTarget?.caseId])
    useEffect(()=>{const id=localStorage.getItem('juscite:intake-recognition-job');if(!id)return;recognizer('/jobs?id='+encodeURIComponent(id)).then(value=>{if(live.current){setJob(value.job);if(value.job.status==='completed'){acceptRecognition(value.job.result)}setNotice(value.job.mode==='document'?'已恢复同会话本机文档解析作业，请对照原件核对；尚未登记或建案。':'已恢复同会话识别作业；原文不由此作业保存在表单中，请重新粘贴或打开已登记来件再核对。')}}).catch(()=>localStorage.removeItem('juscite:intake-recognition-job'))},[])
    useEffect(()=>{if(!activeJob)return;let active=true;const timer=setInterval(async()=>{try{const value=await recognizer('/jobs?id='+encodeURIComponent(job.id));if(!active)return;setJob(value.job);if(value.job.status==='completed'){acceptRecognition(value.job.result);setNotice(value.job.result.note);localStorage.removeItem('juscite:intake-recognition-job')}else if(value.job.status==='failed'){setError(value.job.error?.code||'识别失败，未采纳结果');localStorage.removeItem('juscite:intake-recognition-job')}else if(value.job.status==='cancelled'){setNotice(value.job.cancelUnconfirmed?'已停止接纳结果；远端回合停止未确认，请核对后再启动。':'识别已取消，未登记或建案。');localStorage.removeItem('juscite:intake-recognition-job')}}catch(error){if(active)setError(error.message)}},500);return()=>{active=false;clearInterval(timer)}},[job?.id,activeJob])
    async function addImages(files){if(activeJob||locked)return;await run(async()=>{if(mode==='offline')throw Error('纯离线规则不直接识图，请使用“解析文档为文字（OCR）”或粘贴已核对文字。');if(!capability?.imageInput)throw Error('当前模型未明确开启图像输入，请使用“解析文档为文字（OCR）”或粘贴已核对文字。');const incoming=[...files];if(incoming.length+images.length>3)throw Error('一次最多3张图片。');const added=[];for(const file of incoming){if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>5*1024*1024)throw Error('图片须为PNG、JPEG或WebP，单张不超过5MiB。');const bytes=new Uint8Array(await file.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));added.push({name:file.name||'粘贴图片.png',mimeType:file.type,dataBase64:btoa(binary)})}setImages(previous=>[...previous,...added]);setRecognition(null);setImageConsent(false);setConfirmed(false)})}
    async function readDocument(file){
      if(!file||activeJob||locked)return
      await run(async()=>{
        if(!file.size)throw Error('请选择非空文档或图片。')
        if(!batchPicker.current)throw Error('材料批次尚未就绪')
        await batchPicker.current(file)
      })
    }
    async function recognize(){await run(async()=>{if(locked)throw Error('已建档来源已锁定，请新建来件或到关联案件修改。');if(images.length&&!imageConsent)throw Error('请先确认图片将发送给已配置视觉模型，或先移除图片。');const manual={}
      if(draft)for(const key of edited.current)if(!['case_status','conflictReviewed','conflictReason'].includes(key))manual[key]=key==='amount_cents'?intakeCents(amount):draft[key]
      const fallbackModel=mode!=='offline'&&!images.length&&text.length>16000?backup:''
      setBackup('')
      const value=await recognizer('/recognize',{mode,text,images,manual,auxiliaryNames:auxiliary,confirmImageUpload:imageConsent,allowFallback:!!fallbackModel,fallbackModel});setJob(value.job);setConfirmed(false);setConflict(null);if(value.job.status==='completed'){acceptRecognition(value.job.result);setNotice(value.job.result.note)}else localStorage.setItem('juscite:intake-recognition-job',value.job.id)})}
    async function save(convert=false){await run(async()=>{if(convert&&!confirmed)throw Error('请先勾选已逐项核对来源和人审草稿。');if(convert){for(const[key,label]of [['title','拟建案件名称'],['party','委托人'],['case_type','案件程序类型'],['our_role','我方地位']])if(!draft[key]?.trim())throw Error('建档前请人工核对并填写'+label+'；信息未齐可先登记待复核。');if(intakeCents(amount)==='')throw Error('标的额未知，请先人工核对；无财产标的也须明确填0。')}await recognizer('/validate',{text,draft:{...draft,amount_cents:intakeCents(amount)}});const saved=await api('/save',{...(row?{id:row.id,expectedRevision:row.revision}:{}),title:entryTitle,text,mode,recognition,due,draft:{...draft,amount_cents:intakeCents(amount)}});load(saved);emit();if(convert){const value=await api('/convert',{id:saved.intake.id,expectedRevision:saved.intake.revision,confirm_review:true});load(value);setNotice(value.pendingTasks?'案件与来源节点已保存；'+value.pendingTasks+'项待办尚待同步，可重试既有来源。':'已在原案件库建档，待办已关联；关联不表示律师工作已完成。')}else setNotice('已登记到原案件库，保留待复核状态；尚未建案。');await refreshList()})}
    async function changeState(patch){await run(async()=>{load(await api('/state',{id:row.id,expectedRevision:row.revision,...patch}));emit();await refreshList();setNotice('来件状态已更新；未据此改动律师待办。')})}
    const button=(label,action,more={})=>h('button',{type:'button',className:'juscite-home-button',disabled:busy||activeJob,onClick:action,...more},label)
    const field=(label,key,type='text',more={})=>h('label',null,label,h('input',{'aria-label':label,type,value:draft?.[key]||'',disabled:busy||activeJob||locked,onChange:event=>edit(key,event.target.value),...more}))
    const fresh=()=>{if(activeJob){setError('请先取消当前识别作业，再新建来件。');return}edited.current.clear();setBackup('');setRow(null);setDetail(null);setDraft(null);setText('');setImages([]);setJob(null);setRecognition(null);setEntryTitle('');setDue('');setAmount('');setConfirmed(false);setNotice('');setError('');setConflict(null)}
    return h('main',{className:'juscite-intake','aria-label':'智能录入建档'},h('header',{className:'juscite-home-row'},h('div',null,h('h1',null,'智能录入建档'),h('p',null,'从来件原文生成待核草稿，逐项人审后登记到现有案件库。')),button('新建来件',fresh)),
      error&&h('p',{role:'alert',className:'juscite-home-error'},error),notice&&h('p',{role:'status',className:'juscite-intake-notice'},notice),
      h('div',{className:'juscite-intake-layout'},h('aside',{'aria-label':'来件登记'},h('header',{className:'juscite-home-row'},h('h2',null,'已登记来件'),h('strong',{'aria-label':'待复核来件数'},pending===null?'—':pending+' 待复核')),h('label',null,'搜索来件',h('input',{value:query,onChange:event=>setQuery(event.target.value)})),h('div',{className:'juscite-intake-filters'},h('label',null,'来件状态',h('select',{'aria-label':'来件状态',value:status,onChange:event=>setStatus(event.target.value)},[['','全部状态'],['pending','待复核'],['converted','已建档'],['cancelled','已取消']].map(([value,label])=>h('option',{key:value,value},label)))),h('label',null,'归档范围',h('select',{'aria-label':'归档范围',value:archive,onChange:event=>setArchive(event.target.value)},[['active','未归档'],['archived','已归档'],['all','全部']].map(([value,label])=>h('option',{key:value,value},label))))),records.length?h('ul',{className:'juscite-intake-records'},records.map(value=>h('li',{key:value.id},button(value.title,()=>run(async()=>load(await api('/item?id='+encodeURIComponent(value.id)))),{'aria-pressed':value.id===row?.id}),h('small',null,({pending:'待复核',converted:'已建档',cancelled:'已取消'})[value.status]+(value.archived?' · 已归档':'')+(value.due?' · '+value.due:''))))):h('p',null,'当前筛选没有登记记录。'),button('刷新来件',()=>run(refreshList))),
      h('div',{className:'juscite-intake-work'},h('div',{'data-p13-w11-status-row':'',className:'juscite-home-row',style:{marginBottom:10,gap:10,alignItems:'center'}},h('span',{'data-p13-w11-processing':materialCounts.processing},'加工中 '+materialCounts.processing),h('span',{'data-p13-w11-pending':materialCounts.pending},'待处理 '+materialCounts.pending),h('span',{'data-p13-w11-review-chip':materialCounts.review,style:{padding:'2px 8px',borderRadius:12,border:'1px solid var(--ds-border)',fontSize:12}},'待核 '+materialCounts.review)),scanError&&h('div',{role:'alert','data-p13-w11-scan-error':'',className:'juscite-home-row',style:{marginBottom:10,gap:8}},h('span',null,'目录不可读：'+(scanError.path||'')),button('目录不可读，请重选或授权后重试',retryScan,{disabled:busy})),h(IntakeUploads,{activeThreadId,batchPicker,request:homeRequest,caseId:navigationTarget?.caseId,disabled:busy||activeJob||locked,onText:value=>{edited.current.clear();setBackup('');setText(value);setDraft(null);setRecognition(null);setImages([]);setConfirmed(false);setNotice('已载入本机解析文字，请核对来源。')}}),h('section',{className:'juscite-home-card','aria-label':'识别来源'},h('h2',null,'1 · 粘贴来源与选择识别方式'),h('fieldset',{disabled:busy||activeJob||locked},h('legend',null,'识别模式'),[['smart','智能优先'],['model','强制模型'],['offline','纯离线规则']].map(([value,label])=>h('label',{key:value,className:'juscite-intake-inline'},h('input',{type:'radio',name:'intake-mode',value,checked:mode===value,onChange:()=>{setBackup('');setMode(value);setRecognition(null);setConfirmed(false);setNotice('来源或模式已改变，请重新识别；已有人审草稿保留供核对。')}}),label))),h('p',null,capability?'当前配置：'+(capability.configured?'模型已配置':'未配置可用模型')+' · '+(capability.imageInput?'图像输入已明确开启':'未开启图像输入'):'模型能力状态暂未取得。'),h('div',{className:'juscite-intake-samples','aria-label':'合成示例'},intakeSamples.map(([label,value])=>button(label,()=>{setBackup('');setText(value);setRecognition(null);setConfirmed(false);setNotice('来源或模式已改变，请重新识别；已有人审草稿保留供核对。');setNotice('已填入合成示例；未登记或建案。')},{key:label,disabled:busy||activeJob||locked}))),h('label',null,'来件原文',h('textarea',{'aria-label':'来件原文',rows:8,value:text,disabled:busy||activeJob||locked,onChange:event=>{setBackup('');setText(event.target.value);setRecognition(null);setConfirmed(false);setNotice('来源或模式已改变，请重新识别；已有人审草稿保留供核对。')},onPaste:event=>{const files=event.clipboardData?.files;if(files?.length){event.preventDefault();void addImages(files)}},placeholder:'粘贴法院短信、已核对OCR文字、微信描述或一句话案情。年份和日期不明时保留未知。'})),h('input',{ref:documentPicker,type:'file',accept:'.pdf,.docx,.xlsx,.xlsm,.txt,.md,.csv,.png,.jpg,.jpeg,.webp,.bmp,.tif,.tiff',hidden:true,'aria-label':'选择本机解析文档',onChange:event=>{void readDocument(event.target.files[0]);event.target.value=''}}),button('解析文档为文字（OCR）',()=>documentPicker.current.click(),{disabled:busy||activeJob||locked}),h('p',null,'请在批次中点击「载入已解析文字」。文档文字层直接提取，扫描页与图片使用本机OCR，不调用联网模型。结果请对照原件逐字核对。Ctrl+V 图片仍由已明确支持图像的模型识别，需单独确认。'),h('input',{ref:imagePicker,type:'file',multiple:true,accept:'image/png,image/jpeg,image/webp',hidden:true,'aria-label':'添加识别图片',onChange:event=>{void addImages(event.target.files);event.target.value=''}}),button('添加图片',()=>imagePicker.current.click(),{disabled:busy||activeJob||locked||mode==='offline'||!capability?.imageInput}),images.length>0&&h('ul',{className:'juscite-intake-images'},images.map((image,index)=>h('li',{key:index},h('details',null,h('summary',null,image.name+' · 查看原图'),h('img',{src:'data:'+image.mimeType+';base64,'+image.dataBase64,alt:'待核来源图片 '+image.name,style:{maxWidth:'100%',maxHeight:260,objectFit:'contain'}})),button('移除 '+image.name,()=>{setImages(previous=>previous.filter((_,i)=>i!==index));setRecognition(null);setImageConsent(false);setConfirmed(false)})))),images.length>0&&h('label',{className:'juscite-intake-inline'},h('input',{type:'checkbox',checked:imageConsent,disabled:busy||activeJob||locked,onChange:event=>setImageConsent(event.target.checked)}),'我确认图片未经姓名辅助替换，将发送给已配置视觉模型进行识别'),h('label',{className:'juscite-intake-inline'},h('input',{type:'checkbox',checked:auxiliary,disabled:busy||activeJob||locked,onChange:event=>{setBackup('');setAuxiliary(event.target.checked)}}),'模型调用前辅助替换已登记的至少3字姓名（默认开启）'),h('p',{className:'juscite-intake-limitation'},'此辅助仅替换现有案件与当事人名册姓名，不处理电话、证号、地址、金额、证据和图片，不保证完整脱敏。',button('打开本机隐私与完整脱敏',()=>navigate('workspace-privacy'))),mode!=='offline'&&!images.length&&text.length>16000&&h('label',null,'长文分片 · 本次允许向以下备用模型重发失败片（可选）',
        h('select',{value:backup,disabled:busy||activeJob||locked,onChange:e=>setBackup(e.target.value)},
          h('option',{value:''},'不授权备用模型'),(capability?.alternatives||[]).map(id=>h('option',{key:id,value:id},id)))),
      job?.parts?.length>1&&h('section',{'aria-label':'分片核对'},h('h3',null,'分片候选 · 仅本次会话'),
        h('p',null,'本次识别保留已修改字段。未完成片不合入草稿，冲突请对照原文。'),
        job.parts.map(part=>h('details',{key:job.id+'-'+part.index},
          h('summary',null,'第 '+part.index+' 片 ['+part.start+', '+part.end+') · '+({pending:'待处理',running:'处理中',empty:'明确为空',failed:'失败',completed:'待核',cancelled:'已取消'}[part.status]||part.status)),
          h('blockquote',null,part.excerpt),
          part.attempts.map((a,i)=>h('p',{key:i},(a.role==='fallback'?'备用':'主模型')+' '+a.model+' · '+(a.error||a.status))),
          part.candidate&&h('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}},JSON.stringify(part.candidate,null,2))))),
      h('div',{className:'juscite-home-row'},button(activeJob?(job.mode==='document'?'正在本机解析…':'正在识别…'):'识别并生成待核草稿',recognize,{disabled:busy||activeJob||locked||!text.trim()&&!images.length}),activeJob&&button(job.mode==='document'?'取消文档解析':'取消当前识别',()=>run(async()=>{const value=await recognizer('/cancel',{id:job.id});setJob(value.job);setNotice(value.job.cancelUnconfirmed?'已停止接纳结果；远端停止未确认，请核对回合。':'识别已取消，未登记或建案。');localStorage.removeItem('juscite:intake-recognition-job')}),{disabled:busy}))),h(MaterialJobsPanel),
      draft&&h('section',{className:'juscite-home-card','aria-label':'人审草稿'},h('h2',null,'2 · 逐项核对草稿'),h('p',null,'建档前需核对案件名称、委托人、程序类型、我方地位和明确标的额；信息未齐可先登记待复核。'),recognition&&h('p',null,'识别来源：'+(recognition.used==='model'?'模型建议':'离线规则')+' · '+recognition.recognitionVersion+' · 待人工复核'),locked&&h('p',null,'此来件已建档，来源与转换草稿已锁定。修改案件请进入真实关联案件。'),h('div',{className:'juscite-intake-fields'},h('label',null,'来件标题',h('input',{value:entryTitle,disabled:busy||activeJob||locked,onChange:event=>{setEntryTitle(event.target.value);setConfirmed(false)}})),h('label',null,'来件处理日（明确日期，可留空）',h('input',{type:'date',value:due,disabled:busy||activeJob||locked,onChange:event=>{setDue(event.target.value);setConfirmed(false)}})),field('拟建案件名称','title'),field('委托人','party'),field('对方主体','opponent'),h('label',null,'关联已登记当事人（可不选）',h('select',{'aria-label':'关联已登记当事人（可不选）',value:draft.client_id||'',disabled:busy||activeJob||locked,onChange:event=>{const client=clients.find(value=>value.id===event.target.value);edited.current.add('client_id');if(client)edited.current.add('party');setDraft(previous=>({...previous,client_id:client?.id||'',...(client?{party:client.name}:{})}));setConfirmed(false)}},h('option',{value:''},'不关联现有主体'),clients.map(client=>h('option',{key:client.id,value:client.id},client.name)))) ,field('案号','caseNo'),h('label',null,'案件程序类型',h('select',{'aria-label':'案件程序类型',value:draft.case_type||'',disabled:busy||activeJob||locked,onChange:event=>edit('case_type',event.target.value)},h('option',{value:''},'尚待核对'),Object.entries(procedures).map(([key,label])=>h('option',{key,value:key},label)))),field('案由','cause'),field('受理机关','court'),field('我方地位','our_role'),field('收案日期（可留空）','opened_on','date'),h('label',null,'标的额（元；未知留空）',h('input',{value:amount,inputMode:'decimal',disabled:busy||activeJob||locked,onChange:event=>{edited.current.add('amount_cents');setAmount(event.target.value);setConfirmed(false)},placeholder:'无财产标的须人工明确填0'})),field('庭期草稿（未自动登记日历）','hearing_at'),h('label',null,'拟建档状态',h('select',{'aria-label':'拟建档状态',value:draft.case_status||'draft',disabled:busy||activeJob||locked,onChange:event=>edit('case_status',event.target.value)},h('option',{value:'draft'},'案件草稿'),h('option',{value:'active'},'在办（须真实收案复核）')))),
      h('h3',null,'待办草稿'),h('p',null,'建档时先写入案件工作节点，再按稳定来源关联既有律师待办。日期未知可留空，不能当作法定期限。'),h('div',{className:'juscite-intake-task-list'},draft.tasks.map((task,index)=>h('div',{key:task.key,className:'juscite-intake-task'},h('label',null,'待办标题 '+(index+1),h('input',{value:task.title,disabled:busy||activeJob||locked,onChange:event=>edit('tasks',draft.tasks.map((row,i)=>i===index?{...row,title:event.target.value}:row))})),h('label',null,'待办日期 '+(index+1),h('input',{type:'date',value:task.due||'',disabled:busy||activeJob||locked,onChange:event=>edit('tasks',draft.tasks.map((row,i)=>i===index?{...row,due:event.target.value}:row))})),h('label',null,'待办优先级 '+(index+1),h('select',{'aria-label':'待办优先级 '+(index+1),value:task.priority,disabled:busy||activeJob||locked,onChange:event=>edit('tasks',draft.tasks.map((row,i)=>i===index?{...row,priority:event.target.value}:row))},[['normal','普通'],['high','高'],['low','低']].map(([value,label])=>h('option',{key:value,value},label)))),button('移除待办 '+(index+1),()=>edit('tasks',draft.tasks.filter((_,i)=>i!==index)),{disabled:busy||activeJob||locked})))),button('添加待办草稿',()=>edit('tasks',[...draft.tasks,{key:'task-'+crypto.randomUUID(),title:'',due:'',priority:'normal'}]),{disabled:busy||activeJob||locked}),h('label',null,'待核事项（每行一项）',h('textarea',{'aria-label':'待核事项（每行一项）',rows:3,value:draft.unknowns.join('\n'),disabled:busy||activeJob||locked,onChange:event=>edit('unknowns',event.target.value.split('\n').filter(Boolean))})),
      draft.case_status==='active'&&h('section',{className:'juscite-intake-conflict'},h('h3',null,'收案专业复核'),h('p',null,'在办状态沿现案件真实冲突闸；名称命中不等于法律上的利益冲突结论。'),conflict&&h('div',{role:'alert'},h('p',null,'命中现有登记线索，尚未建案。请核对当事人身份、代理关系并记录专业判断。'),h('ul',null,(conflict.hitDetail?.hits||[]).map((hit,index)=>h('li',{key:index},hit.name+' · '+(hit.source==='client_roster'?'已登记当事人':'案件主体')+' · 名称线索待核',hit.caseId&&button('核对关联案件',()=>navigate('juscite-cases-workbench',{caseId:hit.caseId}))))),button('到当事人档案核对',()=>navigate('case-parties'))),h('label',{className:'juscite-intake-inline'},h('input',{type:'checkbox',checked:draft.conflictReviewed===true,disabled:busy||activeJob||locked,onChange:event=>edit('conflictReviewed',event.target.checked)}),'我已完成收案专业复核'),field('专业复核理由','conflictReason')),
      !locked&&h(React.Fragment,null,h('label',{className:'juscite-intake-inline'},h('input',{type:'checkbox',checked:confirmed,disabled:busy||activeJob,onChange:event=>setConfirmed(event.target.checked)}),'我已逐项核对原文、身份、日期、标的额与待办，确认按此草稿建档'),h('div',{className:'juscite-intake-actions'},button('登记为待复核来件',()=>save(false),{disabled:busy||activeJob||!text.trim()||!recognition}),button('保存人审并建档',()=>save(true),{disabled:busy||activeJob||!confirmed||!recognition||row?.status==='cancelled'||row?.archived}))),
      row&&row.status==='pending'&&!row.archived&&h(IntakeExtraction,{key:row.id,row,api,button,run,
        dirty:entryTitle!==row.title||text!==row.text||due!==row.due||mode!==row.mode||amount!==intakeYuan(row.draft.amount_cents)||JSON.stringify(draft)!==JSON.stringify(row.draft),
        accept:async value=>{load(value);await refreshList()}}),
      row&&h(FactCandidatesPanel,{key:'facts-'+row.id,intakeId:row.id,caseId:row.case_id||''}),
      h(ContractImportPanel,{key:'contract-import',onNavigate:navigate}),
      row&&h('section',{className:'juscite-intake-receipt','aria-label':'来件处理回执'},h('h3',null,locked?'已关联真实案件':'来件已登记'),h('p',null,'来源状态：'+({pending:'待复核',converted:'已建档',cancelled:'已取消'})[row.status]+(row.archived?' · 已归档':'')),locked&&button('打开关联案件',()=>navigate('juscite-cases-workbench',{caseId:row.case_id})),row.task_links?.length>0&&h('ul',null,row.task_links.map(link=>h('li',{key:link.key},(draft.tasks.find(task=>task.key===link.key)?.title||'既有工作节点')+' · '+(link.task_id?'已关联律师待办':'尚待同步'),link.task_id&&button('查看待办',()=>navigate('butler-tasks',{sourceId:link.task_id,caseId:row.case_id})),link.error&&h('p',null,'待办拥有者暂未完成，请重试既有来源。')))),detail?.pendingTasks>0&&button('重试既有待办同步',()=>run(async()=>{const value=await api('/convert',{id:row.id,expectedRevision:row.revision,confirm_review:true});load(value);emit();await refreshList();setNotice(value.pendingTasks?'仍有待办尚待同步，已保留原案件与来源节点。':'既有待办已关联；未重复建案或工作节点。')})),detail?.partial?.hearing&&h('p',null,detail.partial.hearing,button('到开庭日历核对',()=>navigate('hearing-calendar',{caseId:row.case_id}))),h('div',{className:'juscite-intake-actions'},row.status!=='converted'&&button(row.status==='cancelled'?'恢复待复核':'取消来件',()=>changeState({status:row.status==='cancelled'?'pending':'cancelled'})),button(row.archived?'恢复归档来件':'归档来件',()=>changeState({archived:!row.archived}))))))))
  }
  const intakeCss=`.juscite-intake{padding:28px;max-width:1440px;margin:auto;color:var(--ds-text);font:inherit}.juscite-intake h1{font-size:25px;margin:0 0 8px;font-weight:600}.juscite-intake h2{font-size:16px;margin:0 0 14px;font-weight:600}.juscite-intake h3{font-size:14px;margin:20px 0 10px;font-weight:600}.juscite-intake p{font-size:12px;line-height:1.75;color:var(--ds-text-muted);margin:8px 0}.juscite-intake small{font-size:11px;color:var(--ds-text-muted)}.juscite-intake-layout{display:grid;grid-template-columns:260px minmax(0,1fr);gap:22px;margin-top:24px}.juscite-intake aside{border-right:1px solid var(--ds-border);padding-right:20px;min-width:0}.juscite-intake label{display:flex;flex-direction:column;gap:7px;font-size:12px;margin:13px 0;min-width:0}.juscite-intake input,.juscite-intake textarea,.juscite-intake select{font:inherit;color:inherit;background:var(--ds-surface-card);border:1px solid var(--ds-border);border-radius:5px;padding:8px;min-width:0;width:100%;box-sizing:border-box}.juscite-intake textarea{resize:vertical;line-height:1.7}.juscite-intake :disabled{opacity:.55;cursor:default}.juscite-intake :focus-visible{outline:2px solid var(--ds-text);outline-offset:2px}.juscite-intake fieldset{border:1px solid var(--ds-border);padding:5px 12px;display:flex;flex-wrap:wrap;gap:14px;font-size:12px}.juscite-intake .juscite-intake-inline{display:flex;flex-direction:row;align-items:center;gap:7px;line-height:1.7}.juscite-intake-inline input{width:15px;flex-shrink:0;accent-color:#555}.juscite-intake-samples,.juscite-intake-actions{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0}.juscite-intake-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 16px}.juscite-intake-work>.juscite-home-card{margin-bottom:20px}.juscite-intake-records{list-style:none;padding:0;margin:15px 0}.juscite-intake-records li{padding:12px 0;border-bottom:1px solid var(--ds-border);display:flex;flex-direction:column;gap:6px}.juscite-intake-records button{text-align:left;border:0;padding-left:0;overflow-wrap:anywhere}.juscite-intake-records [aria-pressed=true]{font-weight:600;text-decoration:underline}.juscite-intake-task{display:grid;grid-template-columns:minmax(150px,1fr) 150px 90px auto;gap:9px;align-items:end;padding:8px 0;border-bottom:1px solid var(--ds-border)}.juscite-intake-task label{margin:0}.juscite-intake-task button{margin-bottom:1px}.juscite-intake-notice,.juscite-intake-limitation,.juscite-intake-conflict{padding:12px 15px;border-left:3px solid var(--ds-text-muted);background:var(--ds-surface-subtle)}.juscite-intake .juscite-home-error{color:var(--ds-danger)}.juscite-intake-images{list-style:none;padding:0}.juscite-intake-images li{display:flex;justify-content:space-between;align-items:center;padding:8px 0;font-size:12px;gap:10px}.juscite-intake-receipt{margin-top:20px;padding-top:4px;border-top:1px solid var(--ds-border)}.juscite-intake-receipt li{font-size:12px;line-height:1.8;margin:8px 0}.juscite-intake-receipt button{margin-left:8px}@media(max-width:1000px){.juscite-intake-layout{grid-template-columns:210px minmax(0,1fr)}.juscite-intake-task{grid-template-columns:minmax(0,1fr) 120px}.juscite-intake-task>label:first-child{grid-column:1/-1}}@media(max-width:720px){.juscite-intake{padding:18px}.juscite-intake-layout{grid-template-columns:1fr;gap:18px}.juscite-intake aside{border-right:0;padding:0;border-bottom:1px solid var(--ds-border);padding-bottom:16px}.juscite-intake-records{max-height:220px;overflow:auto}.juscite-intake-fields{grid-template-columns:1fr}.juscite-intake-filters{display:grid;grid-template-columns:1fr 1fr;gap:12px}.juscite-intake-task{grid-template-columns:minmax(0,1fr) 100px}.juscite-intake fieldset{gap:6px 14px}}`
  /* P13-W16（K0072/K0512/K0513）开始使用卡：消费现 onboarding checklist（幂等完成、
     未登记 404）与 /capabilities 三态真实就绪检测；跳过＝折叠成「开始使用」小链接可
     再展开，关闭不自动标完成；新增控件只用 var(--ds-*) 现主题变量与既有 control
     样式，不加第二主题开关。 */
  const onboardingPrefix = '/v1/juscite.onboarding.checklist'
  const guideDismissKey = 'juscite:onboarding-guide'
  const guideRows = [
    { id: 'model', title: '接入模型', capability: 'model', hint: '模型接入在本机应用「设置」内（左侧活动栏 → 设置）；未接入时本地文档读写照常。' },
    { id: 'ocr', title: '本机 OCR', capability: 'ocr', target: 'case-intake', action: '去录入建档' },
    { id: 'editor', title: '文书编辑器', capability: 'editor', target: 'docs-writing', action: '去文书起草' },
  ]
  async function onboardingRequest(tail, body) {
    const r = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(onboardingPrefix + tail, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(r.body || '{}')
    if (!r.ok) throw Object.assign(new Error(value.message || '引导清单操作未完成'), { status: r.status, code: value.code })
    return value
  }
  /* P05-W17（A0637）：材料检索覆盖度行（调用 /materials/coverage；未索引/待OCR/失败如实列）。 */
  export function materialCoverageLine(cov) {
    return '已检 ' + Number(cov?.indexed ?? 0) + '/共 ' + Number(cov?.eligible ?? cov?.total ?? 0)
      + '（未索引 ' + Number(cov?.pending ?? 0) + '、待OCR ' + Number(cov?.needsOCR ?? cov?.needs_ocr ?? 0)
      + '、失败 ' + Number(cov?.failed ?? 0) + '）'
  }
  function MaterialSearch({caseId,onNavigate}) {
    const [scope,setScope]=useState('current_case'),[query,setQuery]=useState(''),[result,setResult]=useState(null)
    const [error,setError]=useState(''),[busy,setBusy]=useState(false)
    const [coverage,setCoverage]=useState(null)
    const [scenario,setScenario]=useState('')
    const [cases,setCases]=useState(null),[chosenCase,setChosenCase]=useState('')
    const activeCase=caseId||chosenCase
    const revision=useRef(0)
    useEffect(()=>{revision.current++;setResult(null);setCoverage(null);setBusy(false);return()=>{revision.current++}},[activeCase])
    useEffect(()=>{
      if(caseId||scope!=='current_case'||cases)return
      let live=true
      privacyCases().then(rows=>{if(live)setCases(rows)}).catch(failure=>{if(live)setError(failure.message)})
      return()=>{live=false}
    },[caseId,scope,cases])
    const search=async event=>{
      event.preventDefault()
      const id=++revision.current
      setBusy(true);setError('');setResult(null);setCoverage(null)
      try {
        const payload=await homeRequest('juscite-knowledge/materials/search',{
          query, scope, ...(scope==='current_case'?{caseId:activeCase}:{}), pageDiversity:true,
          ...(scenario ? { scenario } : {})
        })
        if(id===revision.current)setResult(payload)
        if(scope==='current_case'&&activeCase){
          try {
            const cov=await homeRequest('juscite-workspace/materials/coverage?'+new URLSearchParams({caseId:activeCase,scope:'all',q:query}).toString())
            if(id===revision.current)setCoverage(cov)
          } catch(failure) {
            if(id===revision.current)setCoverage(null)
          }
        }
      } catch(failure) {
        if(id===revision.current)setError(failure.message)
      } finally {
        if(id===revision.current)setBusy(false)
      }
    }
    const open=hit=>{
      if(hit.type==='contact')return onNavigate('case-parties',{sourceId:hit.sourceDocumentId})
      return onNavigate('juscite-cases-workbench',{caseId:hit.caseId,
        ...(hit.type==='document'?{sourceId:hit.sourceDocumentId,view:'evidence'}:{})})
    }
    return h('section',{className:'juscite-home-card','aria-label':'材料检索'},
      h('h2',null,'材料检索'),
      h('form',{onSubmit:search},
        h('label',null,'范围',h('select',{value:scope,onChange:event=>{
          revision.current++;setScope(event.target.value);setResult(null);setCoverage(null);setBusy(false);setError('')
        }},h('option',{value:'current_case'},'本案件'),h('option',{value:'all'},'全部资料'))),
        scope==='current_case'&&!caseId&&cases?.length>0&&h('label',null,'案件',
          h('select',{value:chosenCase,onChange:event=>setChosenCase(event.target.value)},
            h('option',{value:''},'选择案件'),
            cases.map(row=>h('option',{key:row.id,value:row.id},row.title)))),
        h('label',null,'检索词',h('input',{required:true,value:query,maxLength:1000,onChange:event=>setQuery(event.target.value)})),
        h('label',null,'扩词场景',h('select',{value:scenario,onChange:event=>{
          revision.current++;setScenario(event.target.value);setResult(null);setCoverage(null);setBusy(false);setError('')
        }},h('option',{value:''},'普通检索'),h('option',{value:'criminal-finance'},'刑事融资'))),
        h('button',{type:'submit',disabled:busy||!query.trim()||scope==='current_case'&&!activeCase},busy?'检索中…':'检索')),
      scope==='current_case'&&cases?.length===0&&h('p',null,'没有可供检索的案件。'),
      error&&h('p',{role:'alert'},error),
      coverage&&h('p',{role:'status','data-material-coverage':''},materialCoverageLine(coverage)),
      result?.meta.degradedPaths.length>0&&h('p',{role:'status'},'当前不可用通路：'+result.meta.degradedPaths.join('、')),
      result?.applied&&h('p',{role:'status'},'附加召回：'+result.expandedQuery),
      result?.items.length===0&&h('p',null,coverage?materialCoverageLine(coverage)+'；已检范围内没有命中，未索引/待OCR/失败部分未检，不能据此认定没有此类材料。':'没有符合条件的材料。'),
      result?.items.length>0&&h('ul',null,result.items.map(hit=>
        h('li',{key:hit.chunkId||hit.type+hit.sourceDocumentId},
          hit.caseId&&hit.domain!=='legal'&&hit.domain!=='precedent'||hit.type==='contact'
            ?h('button',{type:'button',onClick:()=>open(hit)},hit.documentTitle):h('strong',null,hit.documentTitle),
          hit.type==='document'&&(hit.page == null
            ? h('span',{role:'status'},' · 页索引缺失')
            : hit.domain==='case'&&hit.document&&hit.revision
              ? h('button',{type:'button','data-material-page-anchor':hit.page,onClick:()=>onNavigate('juscite-knowledge',{
                caseId:hit.caseId,sourceId:hit.chunkId,
                materialAnchor:{revision:hit.revision,page:hit.page,candidate:hit.candidate}
              })},'第 '+hit.page+' 页')
              : h('span',null,' · 第 '+hit.page+' 页')),
          hit.sourceRevision&&h('span',null,' · 版本 '+hit.sourceRevision),
          hit.adjacent&&h('span',null,' · 邻页'),
          hit.candidate&&!hit.adjacent&&h('span',null,' · 定位候选'),
          hit.rankingExplanation?.exactAmountCents.length>0&&h('span',null,' · 精确金额匹配'),
          hit.content&&h('p',null,hit.content)))))
  }

  /* ── P07-W13：工作台会话与检索三处界面（K0020 任务历史 / K0303 会话活动与待发队列 /
     K0114 搜索结果与引擎显示）。只追加组件与挂载点，不复制其他包组件。 ── */
  const TASK_KNOWN_STATUS = ['running','stopping','queued','succeeded','completed','failed','cancelled','aborted','interrupted','draft','partial','stale']
  export function taskHistoryView(task) {
    const status = String(task?.status ?? '')
    const question = typeof task?.question === 'string' ? task.question.trim() : ''
    const hasBody = question !== '' && (task?.hasBody === undefined || task?.hasBody === true)
    const gap = !task || !TASK_KNOWN_STATUS.includes(status) || !hasBody
    let statusLabel = '状态未知/正文缺口'
    if (!gap) {
      if (status === 'running' || status === 'queued') statusLabel = '进行中 · 状态卡'
      else if (status === 'stopping') statusLabel = '停止中 · 状态卡'
      else if (status === 'succeeded' || status === 'completed') statusLabel = '已完成 · 待律师复核'
      else if (status === 'failed') statusLabel = '失败 · 未完成'
      else if (status === 'cancelled' || status === 'aborted') statusLabel = '已停止 · 未完成'
      else if (status === 'interrupted') statusLabel = '已中断 · 未完成'
      else statusLabel = '未完成 · ' + status
    }
    const documents = (Array.isArray(task?.documents) ? task.documents : []).map((doc) => ({
      documentId: String(doc?.documentId ?? doc?.document_id ?? doc?.id ?? ''),
      title: String(doc?.title ?? doc?.filename ?? ''),
      revision: doc?.revision ?? null,
    }))
    return { status, statusLabel, gap, done: !gap && (status === 'succeeded' || status === 'completed'), documents, question }
  }

  export function sessionActivityView(events = [], queueItems = []) {
    const failedStatus = (status) => ['failed','error','aborted','cancelled'].includes(String(status ?? ''))
    const rows = []
    for (const event of Array.isArray(events) ? events : []) {
      if (!event || typeof event !== 'object') continue
      const action = String(event.action ?? '')
      const failed = failedStatus(event.status)
      if (action === 'turn') {
        rows.push({ kind: 'generation', label: '生成', detail: 'thread/turn · ' + String(event.turnId ?? ''),
          failed, status: String(event.status ?? ''), at: event.at ?? '' })
      } else if (/^document_(?:create|update|restore_version)$/.test(action)) {
        const documentId = event.documentId ?? ''
        const revision = event.revision ?? null
        rows.push({ kind: 'save', label: '实际保存', detail: 'DOCS 版本 ' + String(documentId || '未知文书') + '@r' + String(revision ?? '未知'),
          failed, status: String(event.status ?? ''), at: event.at ?? '', documentId, revision })
      } else if (/export/i.test(action)) {
        rows.push({ kind: 'export', label: '导出', detail: (event.documentId ? 'DOCS 版本 ' + event.documentId + '@r' + (event.revision ?? '未知') : action)
          + ' · ' + String(event.status ?? ''), failed, status: String(event.status ?? ''), at: event.at ?? '' })
      } else {
        rows.push({ kind: 'other', label: action || '活动', detail: String(event.status ?? ''), failed, status: String(event.status ?? ''), at: event.at ?? '' })
      }
    }
    rows.sort((a, b) => String(b.at).localeCompare(String(a.at)))
    const queued = []
    for (const item of Array.isArray(queueItems) ? queueItems : []) {
      if (!item || item.status !== 'queued') continue
      queued.push({ kind: 'queued', label: '已入队待续跑', detail: String(item.text ?? '').slice(0, 80),
        clientRequestId: item.clientRequestId ?? '', status: 'queued', at: item.createdAt ?? '' })
    }
    return { rows, queued }
  }

  const SEARCH_SCOPE_NOTE = '公开网页联网搜索 · 来源与摘要属不可信外部内容 · 摘要为生成概括非原文 · 不等于法条原文或法律结论（本地法律库/授权案卷另行读取）'
  export function searchEnginesView(engines = []) {
    return (Array.isArray(engines) ? engines : []).map((engine) => ({
      id: String(engine?.id ?? ''),
      label: String(engine?.label ?? engine?.id ?? ''),
      available: engine?.available === true,
      statusText: engine?.available === true ? '可用' : '不可用（' + String(engine?.reason || 'unavailable') + '）',
      requiresKey: engine?.requiresKey === true,
    }))
  }
  export function searchDisplay(result, engines = []) {
    const engineList = searchEnginesView(engines)
    if (!result) return {
      executed: false, searched: false, headline: '尚未执行搜索（不宣称已搜）',
      engineLabel: '', scopeNote: SEARCH_SCOPE_NOTE, sources: [], empty: false, error: '', generatedSummary: '', engineList,
    }
    const executed = result.executed === true && result.searched !== false
    const engineLabel = String(result.engineLabel || result.engine || '')
    const sources = Array.isArray(result.sources) ? result.sources : []
    const error = result.ok === false ? '未执行/失败：' + String(result.error_code || 'failed') + (result.error ? ' · ' + String(result.error) : '') : ''
    return {
      executed, searched: executed, headline: (executed ? '已搜索' : '未执行搜索（不宣称已搜）') + ' · 引擎：' + engineLabel,
      engineLabel, scopeNote: result.scope?.note || SEARCH_SCOPE_NOTE, sources, empty: result.empty === true,
      error, generatedSummary: typeof result.generatedSummary === 'string' ? result.generatedSummary : '',
      truncated: result.truncated === true, engineList,
    }
  }

  export function WorkspaceTaskHistoryPanel({ request = homeRequest, caseId = '', onNavigateApplication } = {}) {
    const [tasks, setTasks] = useState(null), [selected, setSelected] = useState(null), [error, setError] = useState('')
    const load = async () => {
      try {
        const value = await request('juscite-workspace/research/tasks' + (caseId ? '?caseId=' + encodeURIComponent(caseId) : ''))
        setTasks(Array.isArray(value.tasks) ? value.tasks : []); setError('')
      } catch (failure) { setError(failure.message) }
    }
    useEffect(() => { void load() }, [caseId])
    const open = async (taskId) => {
      try {
        const value = await request('juscite-workspace/research/tasks?taskId=' + encodeURIComponent(taskId))
        setSelected(value.task || null); setError('')
      } catch (failure) { setError(failure.message) }
    }
    return h('section', { className: 'juscite-home-card', 'aria-label': '任务历史', 'data-task-history': '' },
      h('header', { className: 'juscite-home-row' }, h('h2', null, '任务历史'),
        h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void load() }, '刷新任务历史')),
      h('p', { className: 'juscite-home-muted' }, '按 taskId 恢复所选问题与原件版本；沿用现有运行记录，不生成第二会话库。'),
      error && h('p', { role: 'alert', className: 'juscite-home-error' }, error),
      tasks === null ? h('p', { className: 'juscite-home-muted' }, '正在读取任务历史…')
        : tasks.length === 0 ? h('p', { className: 'juscite-home-muted' }, '暂无任务记录。')
          : h('ul', null, tasks.map((task) => {
            const view = taskHistoryView(task)
            return h('li', { key: task.taskId, 'data-task-id': task.taskId, 'data-task-status': task.status },
              h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void open(task.taskId) },
                (task.question || '（无问题正文）').slice(0, 80)),
              h('span', { 'data-task-status-label': '' }, view.statusLabel),
              view.gap && h('span', { 'data-task-gap': '' }, ' · 状态未知/正文缺口'))
          })),
      selected && (() => {
        const view = taskHistoryView(selected)
        return h('article', { 'data-task-detail': selected.taskId, 'data-task-detail-status': view.statusLabel },
          h('h3', null, '任务 ' + selected.taskId + ' · ' + view.statusLabel),
          h('p', null, '所选问题：' + (view.question || '（正文缺口）')),
          view.gap && h('p', { role: 'status' }, '状态未知/正文缺口（不当完成）'),
          view.documents.length === 0 ? h('p', null, '原件版本缺口：未记录所选原件或版本。')
            : h('ul', null, view.documents.map((doc) => h('li', { key: doc.documentId, 'data-task-document': doc.documentId },
              (doc.title || doc.documentId) + ' · 版本 ' + (doc.revision ?? '未知'),
              onNavigateApplication && h('button', { type: 'button', className: 'juscite-home-button',
                onClick: () => onNavigateApplication('docs-writing', { caseId: selected.caseId || caseId },
                  { id: crypto.randomUUID(), kind: 'draft', payload: { docId: doc.documentId, revision: doc.revision } }) }, '打开原件版本')))))
      })())
  }

  export function SessionActivityPanel({ request = homeRequest, threadId = '' } = {}) {
    const [tid, setTid] = useState(threadId || '')
    const [events, setEvents] = useState(null), [queue, setQueue] = useState([]), [notice, setNotice] = useState('')
    const load = async (idValue = tid) => {
      if (!idValue) { setEvents(null); setQueue([]); return }
      try {
        const [timeline, queueValue] = await Promise.all([
          request('juscite-workspace/sessions/timeline', { threadId: idValue }),
          request('juscite-workspace/sessions/queue?threadId=' + encodeURIComponent(idValue)),
        ])
        setEvents(Array.isArray(timeline.events) ? timeline.events : [])
        setQueue(Array.isArray(queueValue.items) ? queueValue.items : [])
        setNotice('')
      } catch (failure) { setNotice(failure.message) }
    }
    useEffect(() => { void load(threadId || tid) }, [threadId])
    const resume = async () => {
      if (!tid) return
      try {
        const value = await request('juscite-workspace/sessions/queue', { action: 'resume', threadId: tid })
        setNotice('已按 FIFO 续跑 ' + (value.delivered?.length ?? 0) + ' 条' + (value.failed?.length ? '；失败 ' + value.failed.length + ' 条（不自动重发）' : ''))
        await load(tid)
      } catch (failure) { setNotice(failure.message) }
    }
    const view = sessionActivityView(events || [], queue)
    return h('section', { className: 'juscite-home-card', 'aria-label': '会话活动', 'data-session-activity': '' },
      h('header', { className: 'juscite-home-row' }, h('h2', null, '会话活动与待发队列'),
        h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void load() }, '刷新活动')),
      h('label', null, '会话 ID', h('input', { value: tid, onChange: (event) => setTid(event.target.value), 'aria-label': '会话活动 ID' }),
        h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void load() }, '读取该会话活动')),
      h('p', { className: 'juscite-home-muted' }, '按时间显示生成（thread/turn）、实际保存与导出（DOCS 版本）回执；失败项标失败不当成果。'),
      notice && h('p', { role: 'status' }, notice),
      view.queued.length > 0 && h('div', { 'data-pending-queue': '' },
        h('h3', null, '待发消息'),
        view.queued.map((row) => h('p', { key: row.clientRequestId, 'data-queue-item': row.clientRequestId },
          h('strong', null, row.label + '：') , row.detail)),
        h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void resume() }, '续跑队列（FIFO）')),
      view.rows.length === 0 ? h('p', { className: 'juscite-home-muted' }, events === null ? '填写会话 ID 后读取活动回执。' : '暂无活动回执。')
        : h('ul', null, view.rows.map((row, index) => h('li', { key: row.at + '-' + index, 'data-activity-kind': row.kind, 'data-activity-failed': row.failed ? '1' : '0' },
          h('strong', null, row.label + (row.failed ? ' · 失败（不当成果）' : '')), ' · ', row.detail, row.at ? ' · ' + row.at : ''))))
  }

  export function WorkspaceSearchPanel({ request = homeRequest } = {}) {
    const [engines, setEngines] = useState([]), [engine, setEngine] = useState(''), [query, setQuery] = useState('')
    const [result, setResult] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const load = async () => {
      try {
        const value = await request('juscite-workspace/websearch')
        setEngines(Array.isArray(value.engines) ? value.engines : [])
        setEngine((previous) => previous || value.defaultEngine || '')
      } catch (failure) { setError(failure.message) }
    }
    useEffect(() => { void load() }, [])
    const run = async (event) => {
      event.preventDefault(); setBusy(true); setError(''); setResult(null)
      try { setResult(await request('juscite-workspace/websearch', { query, engine })) }
      catch (failure) { setError(failure.message) }
      finally { setBusy(false) }
    }
    const display = searchDisplay(result, engines)
    return h('section', { className: 'juscite-home-card', 'aria-label': '联网搜索', 'data-search-panel': '' },
      h('header', { className: 'juscite-home-row' }, h('h2', null, '联网搜索'),
        h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void load() }, '刷新可用引擎')),
      display.engineList.length === 0 ? h('p', { className: 'juscite-home-muted' }, '正在读取可用引擎配置…')
        : h('ul', { 'data-search-engines': '' }, display.engineList.map((item) => h('li', { key: item.id, 'data-search-engine': item.id, 'data-engine-available': item.available ? '1' : '0' },
          item.label + '（' + item.id + '）· ' + item.statusText))),
      h('form', { onSubmit: run },
        h('label', null, '引擎', h('select', { value: engine, onChange: (event) => setEngine(event.target.value), 'aria-label': '联网搜索引擎' },
          display.engineList.map((item) => h('option', { key: item.id, value: item.id, disabled: !item.available },
            item.label + (item.available ? '' : ' · 不可用（' + item.statusText.replace(/^不可用（|）$/g, '') + '）'))))),
        h('label', null, '查询词（不得含案件秘密）', h('input', { value: query, required: true, maxLength: 2000, onChange: (event) => setQuery(event.target.value), 'aria-label': '联网搜索查询词' })),
        h('button', { type: 'submit', className: 'juscite-home-button', disabled: busy || !query.trim() }, busy ? '搜索中…' : '执行搜索')),
      error && h('p', { role: 'alert', className: 'juscite-home-error' }, error),
      !result && h('p', { 'data-search-not-executed': '', className: 'juscite-home-muted' }, display.headline),
      result && h('section', { 'data-search-results': '', 'data-search-engine-used': String(result.engine ?? ''), 'data-search-executed': display.executed ? '1' : '0' },
        h('p', { role: 'status' }, display.headline),
        h('p', { 'data-search-scope': '', className: 'juscite-home-muted' }, display.scopeNote),
        display.error && h('p', { role: 'alert', 'data-search-error': String(result.error_code ?? '') }, display.error),
        display.empty && h('p', { 'data-search-empty': '' }, '空结果（该引擎未返回来源）。'),
        display.generatedSummary && h('p', { 'data-search-summary': '' }, '生成概括（非原文，非法律结论）：' + display.generatedSummary),
        display.truncated && h('p', null, '结果超过 12 条已截断明示。'),
        display.sources.length > 0 && h('ul', { 'data-search-sources': '' }, display.sources.map((source, index) => h('li', { key: source.url + index },
          h('a', { href: source.url, target: '_blank', rel: 'noreferrer' }, source.title || source.url),
          h('span', null, ' · ' + source.url), source.snippet && h('p', null, source.snippet))))))
  }

  const composerRequest = (path,body) => homeRequest('juscite-workspace/'+path,body)
  // ===== P13-W113（K0294）工作台插件状态区：经现插件管理公开面
  //（GET /v1/dsh/client-bundles）取已挂载插件清单——行状态 enabled（已挂载）/
  // failed（该行 bundle.error，显示归因摘要）；状态接口未返回（读取失败/不可达）
  // 显示「状态未请求」。自家插件随软件发、自动挂载（K0295 负向边界）：这里只有
  // 显示面——无安装/更新/下载入口、无市场链接，启停沿壳侧插件管理，不在此实现。
  function PluginStatusPanel() {
    const [rows,setRows]=useState(null),[unavailable,setUnavailable]=useState(false)
    useEffect(()=>{let live=true;(async()=>{
      try{
        const response=await(window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)('/v1/dsh/client-bundles','GET')
        const value=JSON.parse(response.body)
        if(!response.ok)throw new Error('插件状态未请求（'+response.status+'）')
        if(live)setRows((value.bundles||[]).map(row=>({name:row.plugin,status:row.error?'failed':'enabled',reason:row.error||''})))
      }catch{if(live)setUnavailable(true)}
    })();return()=>{live=false}},[])
    const badge=(label,tone)=>h('span',{'data-plugin-badge':label,style:{fontSize:11,padding:'2px 8px',borderRadius:10,border:'1px solid '+(tone==='failed'?'var(--ds-danger)':'var(--ds-border)'),color:tone==='failed'?'var(--ds-danger)':'var(--ds-text-muted)'}},label)
    return h('section',{'data-plugin-status':'',className:'juscite-home-card',style:{marginBottom:18}},
      h('header',{className:'juscite-home-row'},h('h2',null,'插件'),h('small',{className:'juscite-home-muted'},'自带插件随软件发；启停在壳侧插件管理。')),
      unavailable?h('p',{role:'status','data-plugin-status-unrequested':''},'状态未请求：插件状态接口未返回。')
        :rows===null?h('p',{className:'juscite-home-muted'},'正在读取插件状态…')
        :rows.length?h('ul',{style:{listStyle:'none',padding:0,margin:'8px 0 0'}},rows.map(row=>h('li',{key:row.name,'data-plugin-row':row.name,'data-plugin-state':row.status,style:{display:'flex',gap:10,alignItems:'center',flexWrap:'wrap',padding:'8px 0',borderTop:'1px solid var(--ds-border)'}},
          h('strong',null,row.name),badge(row.status==='failed'?'failed':'enabled',row.status),
          row.status==='failed'&&h('small',{role:'alert','data-plugin-reason':'',style:{overflowWrap:'anywhere'}},'归因：'+row.reason))))
        :h('p',{className:'juscite-home-muted'},'暂无已挂载插件。'))
  }
  // ===== P13-W113（C055）帮助入口：按需拉取——点击才 GET
  // /api/juscite-workspace/community；enabled=false（或未配置 contentUrl）显示
  // 「未配置帮助内容」且不发起任何图片加载；enabled 时渲染返回文本与图片：图片
  // 仅 http(s) 且同源才显示（其余具名「帮助图片已拒绝」），旧面 data: 图直接显示。
  // 离线/未授权域名点击＝现出站闸/运输层具名拒绝，不影响文书与案件页。
  function HelpEntry() {
    const [help,setHelp]=useState(null)
    const open=async()=>{
      setHelp({state:'loading'})
      try{
        const value=await homeRequest('juscite-workspace/community')
        if(value.enabled===false)setHelp({state:'none'})
        else setHelp({state:'ready',title:value.title||value.content?.title||'',text:value.text||value.content?.text||'',image:value.imageDataUrl||null,remoteImage:value.image||value.content?.image||''})
      }catch(error){setHelp({state:'error',message:error.message,code:error.code||''})}
    }
    const sameOriginImage=url=>{try{const target=new URL(url,location.href);return['http:','https:'].includes(target.protocol)&&target.origin===location.origin?target.href:null}catch{return null}}
    const remote=sameOriginImage(help?.remoteImage||'')
    return h('section',{'data-help-entry':'',style:{marginTop:18}},
      h('p',null,h('button',{type:'button',className:'juscite-home-button',onClick:open,disabled:help?.state==='loading'},'帮助')),
      help?.state==='loading'&&h('p',{role:'status'},'正在读取帮助内容…'),
      help?.state==='none'&&h('p',{role:'status','data-help-unconfigured':''},'未配置帮助内容。'),
      help?.state==='error'&&h('p',{role:'alert','data-help-error':help.code||''},'帮助内容读取未完成：'+(help.code?help.code+'（'+help.message+'）':help.message)),
      help?.state==='ready'&&h('article',{'data-help-ready':''},
        help.title&&h('h2',null,help.title),
        help.text&&h('p',null,help.text),
        help.image&&h('img',{src:help.image,alt:help.title||'帮助图片',style:{maxWidth:'100%'},'data-help-image':'inline'}),
        help.remoteImage&&(remote?h('img',{src:remote,alt:help.title||'帮助图片',style:{maxWidth:'100%'},'data-help-image':'same-origin'}):h('p',{role:'alert','data-help-image-rejected':''},'帮助图片已拒绝：仅显示与本机帮助同源的 http(s) 图片。'))))
  }
  function HomePage({activeThreadId,openDraftThread,onNavigateApplication,navigationTarget,pendingIntent,ackApplicationIntent,runApplicationIntent,insertApplicationDraft}={}) {
    const [intentDraft,setIntentDraft]=useState('')
    const [intentFailure,setIntentFailure]=useState('')
    const [questionDraft,setQuestionDraft]=useState('')
    useEffect(() => {
      if (!pendingIntent) return
      runApplicationIntent?.(pendingIntent, async () => {
        const { id, kind, payload } = pendingIntent
        setIntentFailure('')
        try {
          if (kind === 'openTool') {
            if (!['case-intake', 'workspace-privacy', 'juscite-legal-research'].includes(payload.toolId)
                || !onNavigateApplication?.(payload.toolId)) throw new Error('所选工具入口不可用')
          } else if (kind === 'selectionTool') {
            if (typeof payload.selection !== 'string' || !payload.selection.trim()) throw new Error('缺少有效选区')
            const ref = payload.reference
            const source = typeof ref?.docId === 'string' ? '\n来源：' + ref.docId + (ref.revision ? ' @r' + ref.revision : '') : ''
            setIntentDraft(previous => [previous, payload.selection + source].filter(Boolean).join('\n'))
          } else if (kind === 'runPlaybook') {
            if (typeof payload.playbookId !== 'string' || !payload.playbookId) throw new Error('缺少立场规则编号')
            const { playbook } = await homeRequest('juscite-cases/playbooks/item?id=' + encodeURIComponent(payload.playbookId))
            if (playbook?.id !== payload.playbookId) throw new Error('没有找到所选立场规则')
            const label = playbook.name || playbook.id
            setIntentDraft(previous => [previous, '请按已选择的立场规则「' + label + '」准备审查。'].filter(Boolean).join('\n'))
          } else throw new Error('工作台不支持此动作')
        } catch (error) { setIntentFailure(error.message) }
        finally { ackApplicationIntent?.(id) }
      })
    }, [pendingIntent])
    const [snapshot,setSnapshot]=useState(null),[clock,setClock]=useState(new Date()),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[editor,setEditor]=useState(null),[mail,setMail]=useState(null),[confirmed,setConfirmed]=useState(false)
    // P13-W112（K0218）：过期横条状态——expired 存统一 401 广播带来的 message；
    // accessStopped 为本页请求开关（置停后 refresh/run 都不再发业务请求，未保存
    // 稿不被清动）；accessUnavailable 只表示 503 类服务暂不可用，不改登录态显示。
    const [expired,setExpired]=useState(''),[accessUnavailable,setAccessUnavailable]=useState('')
    const dialog=useRef(null),live=useRef(true),accessStopped=useRef(false)
    const refresh=async()=>{if(accessStopped.current)return;try{const value=await homeRequest('juscite-data-provider/dashboard');if(live.current){setSnapshot(value);setError('');setAccessUnavailable('')}}catch(error){if(!live.current)return;if(accessServiceUnavailableCodes.includes(error.code)||(typeof error.code==='string'&&error.code.startsWith('access_')&&error.payload?.status===503))setAccessUnavailable('访问保护服务暂不可用，请稍后重试');else setError(error.message)}}
    useEffect(()=>{live.current=true;void refresh();const polling=setInterval(refresh,30000),ticker=setInterval(()=>setClock(new Date()),1000);window.addEventListener('juscite-business-facts-changed',refresh);window.addEventListener(eventName,refresh);return()=>{live.current=false;clearInterval(polling);clearInterval(ticker);window.removeEventListener('juscite-business-facts-changed',refresh);window.removeEventListener(eventName,refresh)}},[])
    // P13-W112：重登经壳侧 authenticated 跳变 reload 全页重建（横条随卸载消失），
    // 本页不自行恢复请求开关；「去登录」派发现有 juscite:access-changed 让壳立即
    // 重新核态并切到现 profile 槽 AccessPanel 登录视图。
    useEffect(()=>installAccessExpiredListener(message=>{accessStopped.current=true;setExpired(message)}),[])
    useEffect(()=>{if(!editor&&!mail)return;const previous=document.activeElement;dialog.current?.querySelector('input,button')?.focus();return()=>previous?.isConnected&&previous.focus()},[!!editor,!!mail])
    // P13-W16 引导卡：清单 state + capabilities 三态；实际可用即登记完成（清单幂等保 doneAt），
    // 未登记步骤 404 → 提示并隐藏该行；跳过持久化，重启不强制弹出，可再展开。
    const [guide,setGuide]=useState(null),[guideHidden,setGuideHidden]=useState([]),[guideNotice,setGuideNotice]=useState(''),[guideDismissed,setGuideDismissed]=useState(()=>{try{return localStorage.getItem(guideDismissKey)==='dismissed'}catch{return false}})
    const guideMarked=useRef(new Set())
    const loadGuide=async()=>{try{const [checklist,capabilities]=await Promise.all([onboardingRequest('/state'),homeRequest('juscite-workspace/capabilities')]);if(live.current)setGuide({steps:checklist.steps||[],capabilities})}catch(error){if(live.current)setGuideNotice(error.message)}}
    useEffect(()=>{if(guideDismissed)return;void loadGuide()},[guideDismissed])
    useEffect(()=>{if(!guide?.capabilities)return;for(const row of guideRows){const cap=guide.capabilities[row.capability];if(cap!==true||guideMarked.current.has(row.id)||guideHidden.includes(row.id))continue;guideMarked.current.add(row.id);onboardingRequest('/steps/'+row.id+'/complete',{}).then(()=>loadGuide()).catch(error=>{if(error.status===404){setGuideHidden(previous=>[...previous,row.id]);setGuideNotice('引导清单未登记「'+row.title+'」步骤，已隐藏该行。')}else setGuideNotice(error.message)})}},[guide?.capabilities])
    const dismissGuide=()=>{setGuideDismissed(true);try{localStorage.setItem(guideDismissKey,'dismissed')}catch{/* 本地存储不可用时本次会话内仍然收起 */}}
    const expandGuide=()=>{setGuide(null);setGuideHidden([]);setGuideNotice('');setGuideMarked.current=new Set();try{localStorage.removeItem(guideDismissKey)}catch{/* 同上 */}setGuideDismissed(false)}
    const sources=snapshot?.sources||{},data=key=>sources[key]?.state==='available'?sources[key].data:null,cases=data('cases'),caseMeta=data('caseMeta'),tasks=data('tasks'),schedule=data('schedule'),finance=data('finance'),rates=data('rates'),profile=data('profile')
    const filterCases=filters=>{
      if(!onNavigateApplication?.('juscite-cases-workbench',undefined,{id:crypto.randomUUID(),kind:'filterCases',payload:{...filters,asOf:snapshot.asOf}}))setError('案件入口不可用')
    }
    const today=snapshot?.asOf||clock.toLocaleDateString('sv-SE'),navigate=(page,target)=>{if(onNavigateApplication?.(page,target)!==true)setError('目标页面尚未注册，未跳转。')}
    const button=(label,action,props={})=>h('button',{type:'button',className:'juscite-home-button',disabled:busy,onClick:action,...props},label)
    const card=(title,body,extra)=>h('section',{className:'juscite-home-card'},h('header',{className:'juscite-home-row'},h('h2',null,title),extra),body)
    const unknown=key=>h('p',{className:'juscite-home-muted'},sources[key]?.reason||'正在读取业务来源…')
    const stat=(label,value,action,money=false)=>h('button',{type:'button',className:'juscite-home-stat',onClick:action,disabled:value===null||value===undefined},h('span',null,label),h('strong',null,value===null||value===undefined?'—':money?homeMoney(value):value),money&&h('small',null,'元'))
    const emit=()=>window.dispatchEvent(new Event('juscite-business-facts-changed'))
    async function run(action,message){if(accessStopped.current){setError('会话已过期，请重新登录；本页业务请求已停止。未保存的文书可先另存。');return}setBusy(true);setError('');setNotice('');try{await action();setNotice(message);emit();await refresh()}catch(error){setError(error.message)}finally{setBusy(false)}}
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
    return h('main',{className:'juscite-home','aria-label':'工作台首页'},h('header',{className:'juscite-home-header'},h('div',null,h('p',{className:'juscite-home-eyebrow'},'JUSCITE · 工作台'),h('h1',null,greeting+(profile?.name?'，'+profile.name:'')),h('p',null,clock.toLocaleDateString('zh-CN',{year:'numeric',month:'long',day:'numeric',weekday:'long'}),' · ',h('time',{'aria-label':'当前本机时间'},clock.toLocaleTimeString('zh-CN',{hour12:false})))),h('nav',{'aria-label':'首页快捷入口'},button('历年分析',()=>navigate('juscite-statistics',{section:'history'})),button('开庭日历',()=>navigate('hearing-calendar')),button('智能录入建档', () => {
      if (!onNavigateApplication?.('workspace-home', undefined, {
        id: crypto.randomUUID(), kind: 'openTool', payload: { toolId: 'case-intake' }
      })) navigate('case-intake')
    }))),
    activeThreadId&&h(BrowserControls,{key:'browser-'+activeThreadId,threadId:activeThreadId,request:homeRequest}),
    h(MaterialPanel,{key:'materials-'+activeThreadId,threadId:activeThreadId,request:homeRequest,onNavigateApplication,insertApplicationDraft}),
    h(DraftList,{key:activeThreadId,activeThreadId,openDraftThread,call:composerRequest}),
    h('section', { 'aria-label': '待确认的工作台输入' },
      intentFailure && h('p', { role: 'alert' }, intentFailure),
      intentDraft && h('div', null,
        h('label', null, '待确认草稿', h('textarea', { value: intentDraft, onChange: event => setIntentDraft(event.target.value) })),
        button('放入对话输入框', () => { insertApplicationDraft?.(intentDraft); setIntentDraft('') }, !insertApplicationDraft || !intentDraft.trim())),
      h('label', null, '研究问题', h('input', { value: questionDraft, onChange: event => setQuestionDraft(event.target.value) })),
      button('准备研究草稿', () => {
        if (!onNavigateApplication?.('juscite-legal-research', undefined, {
          id: crypto.randomUUID(), kind: 'assistantAsk', payload: { question: questionDraft }
        })) setIntentFailure('法规深研入口不可用')
      }, !questionDraft.trim())),
      error&&h('p',{role:'alert',className:'juscite-home-error'},error),notice&&h('p',{role:'status'},notice),
      !expired&&h(DiskMaintenance),
      expired&&h('section',{role:'alert','data-access-expired':'',className:'juscite-home-card',style:{marginBottom:18,borderColor:'var(--ds-warning)'}},
        h('h2',null,'会话已过期，请重新登录'),
        h('p',null,'未保存的文书可先另存；本页业务请求已停止，不做任何自动清缓存动作。'+(expired&&expired!==accessErrors.access_login_required?'（'+expired+'）':'')),
        h('button',{type:'button',className:'juscite-home-button',onClick:()=>window.dispatchEvent(new Event('juscite:access-changed'))},'去登录')),
      accessUnavailable&&h('p',{role:'status','data-access-unavailable':'',className:'juscite-home-muted'},'访问保护服务暂不可用，请稍后重试。登录状态未改变。'),
      !expired&&h(MaterialSearch,{caseId:navigationTarget?.caseId,onNavigate:navigate}),
      !expired&&h(WorkspaceTaskHistoryPanel,{key:'task-history',caseId:navigationTarget?.caseId,onNavigateApplication}),
      !expired&&h(SessionActivityPanel,{key:'session-activity',threadId:activeThreadId}),
      !expired&&h(WorkspaceSearchPanel,{key:'workspace-web-search'}),
      !expired&&h(PluginStatusPanel,{key:'plugin-status'}),
      !guideDismissed&&h('section',{className:'juscite-home-card','data-onboarding-guide':'',style:{marginBottom:18}},
        h('header',{className:'juscite-home-row'},h('h2',null,'开始使用'),button('跳过引导',dismissGuide)),
        h('p',{className:'juscite-home-muted'},'三项能力按真实就绪状态显示；实际可用后自动登记引导进度，随时可跳过，不再打扰。'),
        guideNotice&&h('p',{role:'status',className:'juscite-home-muted'},guideNotice),
        guide===null?h('p',{className:'juscite-home-muted'},'正在读取引导清单与能力状态…')
          :guideRows.filter(row=>!guideHidden.includes(row.id)).map(row=>{
            const cap=guide.capabilities?.[row.capability],done=guide.steps?.find(step=>step.stepId===row.id)?.done===true
            const badge=(label,on)=>h('span',{'data-guide-badge':label,style:{fontSize:11,padding:'2px 8px',borderRadius:10,border:'1px solid '+(on?'var(--ds-success)':'var(--ds-border)'),color:on?'var(--ds-success)':'var(--ds-text-muted)'}},label)
            return h('div',{key:row.id,'data-guide-step':row.id,style:{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap',padding:'10px 0',borderTop:'1px solid var(--ds-border)'}},
              h('strong',{style:{minWidth:84}},row.title),
              badge('已勾选',done),badge('已配置',cap!==undefined&&cap!=='unknown'),badge('实际可用',cap===true),
              row.target?button(row.action,()=>navigate(row.target)):h('span',{className:'juscite-home-muted',style:{fontSize:12}},row.hint),
              row.id==='model'&&cap===false&&h('small',{className:'juscite-home-muted'},'模型步未就绪原因：尚未接入模型；本地文档读写不受影响。'),
              row.id==='model'&&cap==='unknown'&&h('small',{className:'juscite-home-muted'},'模型状态暂不可读取，请稍后重试。'))}),
        h('small',{className:'juscite-home-muted'},'已勾选＝引导清单登记；已配置＝本机能力探测非 unknown；实际可用＝探测为 true。')),
      guideDismissed&&h('p',{style:{margin:'0 0 10px'}},h('button',{type:'button',className:'juscite-home-button',style:{fontSize:11,padding:'4px 8px'},'aria-label':'展开开始使用引导',onClick:expandGuide},'开始使用')),
      h('details',{className:'juscite-home-sources'},h('summary',null,'深研任务与法律翻译'),h(DurableResearch,{request:homeRequest})),
      h(DerivedWorkspacePanel,{key:'derived-workspace',caseId:navigationTarget?.caseId||'',threadId:activeThreadId||'',onNavigateApplication,request:homeRequest}),
      h('section',{className:'juscite-home-banner','aria-label':'今日业务概览'},h('div',null,h('h2',null,profile?.firm||'本机法律工作台'),h('p',null,'以当前本地业务记录为准 · '+today),h('div',{className:'juscite-home-banner-counts'},[['在办案件',cases?.cases.byStatus.active],['工作节点',cases?.nodes.open],['登记庭期',schedule?.hearing.total],['今日到期',tasks&&schedule?tasks.totals.today+schedule.deadlines.today:null],['近7日开庭',schedule?.hearing.near7]].map(([label,value])=>h('span',{key:label},label+' ',h('b',null,value??'—'))))),h('div',{className:'juscite-home-lpr'},h('strong',null,'贷款市场报价利率 LPR'),rates?.latest?h(React.Fragment,null,h('p',null,'1年期 '+rates.latest.rates_percent['1y']+'% · 5年期以上 '+rates.latest.rates_percent.over_5y+'%'),h('small',null,'最新已纳入发布日 '+rates.latest.published_on),h('a',{href:rates.latest.source_url,target:'_blank',rel:'noreferrer'},'查看原始来源')):h('p',null,rates?'尚无已纳入数据':'来源暂不可读取'))),
      h('div',{className:'juscite-home-stats four','aria-label':'业务总量'},stat('案件总数',cases?.cases.total,()=>navigate('juscite-cases-workbench')),stat('在办案件',cases?.cases.byStatus.active,()=>navigate('juscite-cases-workbench')),stat('待办任务',tasks?.totals.queued,()=>navigate('butler-tasks')),stat('需关注工作节点',cases?.nodes.attention.total,()=>filterCases({dueWindow:'all'}))),
      h('div',{className:'juscite-home-stats eight','aria-label':'八项业务指标'},stat('待收款（含垫付）',finance?.cards.pending_yuan,()=>navigate('juscite-revenue'),true),stat('逾期法律期限',schedule?.deadlines.overdue,()=>navigate('butler-deadlines')),stat('近7日法律期限',schedule?.deadlines.near7,()=>navigate('butler-deadlines')),stat('近7日开庭',schedule?.hearing.near7,()=>navigate('hearing-calendar')),stat('已结案件',cases?.cases.byStatus.closed,()=>navigate('juscite-cases-workbench')),stat('本月实收',finance?.cards.month_received_yuan,()=>navigate('juscite-revenue'),true),stat('待收费用',finance?.cards.fee_pending_yuan,()=>navigate('juscite-revenue'),true),stat('待回收垫付',finance?.cards.advance_pending_yuan,()=>navigate('juscite-revenue'),true)),
      h('div',{className:'juscite-home-grid'},card('案源漏斗',cases?h(React.Fragment,null,h('div',{className:'juscite-home-funnel'},Object.entries(cases.leads.stage_labels).map(([key,label])=>h('div',{key},h('span',null,label),h('strong',null,cases.leads.stages[key]),h('meter',{min:0,max:cases.leads.denominator||1,value:cases.leads.stages[key],'aria-label':label})))),h('p',null,'登记分母 '+cases.leads.denominator+' · 转化率 '+(cases.leads.conversion_percent===null?'暂无分母':cases.leads.conversion_percent+'%')+' · 逾期跟进 '+cases.leads.overdue),h('small',null,cases.leads.boundary)):unknown('cases'),button('管理案源',()=>navigate('case-leads'))),
      card('近6个月新收与结案',h(React.Fragment,null,h(HomeTrend,{rows:cases?.cases.monthly,series:[{key:'opened',label:'新收'},{key:'closed',label:'结案'}],label:'按已登记收案日和结案日统计'}),cases?.cases.monthly.map(row=>h('div',{key:row.month},row.month+' ',button('新收 '+row.opened,()=>filterCases({month:row.month,monthField:'opened'})),button('结案 '+row.closed,()=>filterCases({month:row.month,monthField:'closed'})))),h('small',null,'仅使用已登记收案日、结案日；当前登记口径，不是历史快照。'))),
      card('近6个月实收',h(React.Fragment,null,h(HomeTrend,{rows:chartMonths,series:[{key:'received_yuan',label:'实收'}],money:true,label:'实际收款月份趋势'}),h('small',null,'以实际收款日计入，不含垫付回收；无日期记录另列。')),button('收支明细',()=>navigate('juscite-revenue'))),
      card('今日必办',tasks?h(React.Fragment,null,h('p',null,'待办 '+tasks.totals.queued+' 项 · 逾期 '+tasks.totals.overdue+' · 今日 '+tasks.totals.today),tasks.urgent.items.length?h('ul',{className:'juscite-home-tasks'},tasks.urgent.items.map(task=>h('li',{key:task.id},h('input',{type:'checkbox',checked:false,'aria-label':'完成 '+task.title,disabled:busy,onChange:()=>run(()=>homeRequest('juscite-butler/tasks/complete',{id:task.id}),'待办已完成。')}),h('div',null,button(task.title,()=>navigate('butler-tasks',{sourceId:task.id,...(task.caseId?{caseId:task.caseId}:{})})),h('p',null,(task.priority==='high'?'高优先级 · ':task.priority==='low'?'低优先级 · ':'')+task.due+' · '+homeRemaining(task.due,today))),h('div',{className:'juscite-home-task-actions'},button('编辑',()=>setEditor({...task})),button('删除',()=>setEditor({...task,deleting:true})),button('邮件',()=>beginMail(task)))))):h('p',null,'已登记日期内没有未来7日及逾期待办。'),h('small',null,'按日期紧迫程度、优先级显示前8项；范围含逾期、今日与未来7日。'+(tasks.totals.undated?' 另有 '+tasks.totals.undated+' 项待办未登记有效日期。':''))):unknown('tasks'),button('全部待办',()=>navigate('butler-tasks'))),
      card('未来14天开庭',schedule?schedule.hearing.near14.length?h('ul',{className:'juscite-home-agenda'},schedule.hearing.near14.map(row=>h('li',{key:row.id},h('time',null,row.start.replace('T',' ').slice(0,16)),button(row.title,()=>navigate('hearing-calendar',{sourceId:row.id,...(row.caseId?{caseId:row.caseId}:{})})),h('small',null,row.court||'法院未登记')))):h('p',null,'当前时刻起14天内没有计划中或已确认庭期。'):unknown('schedule'),button('开庭日历',()=>navigate('hearing-calendar'))),
      card('本周提醒 · 今日起7日',h(React.Fragment,null,(!tasks||!schedule)&&h('p',null,'部分来源不可读取；以下仅展示已接通来源。'),week.length?h('ul',{className:'juscite-home-agenda'},week.map(row=>h('li',{key:row.kind+row.id},h('time',null,row.date),button(row.title,()=>navigate(row.kind==='task'?'butler-tasks':'butler-deadlines',{sourceId:row.id,...(row.caseId?{caseId:row.caseId}:{})})),h('small',null,row.kind==='task'?'待办':'已登记期限')))):h('p',null,tasks&&schedule?'此范围没有已登记待办或期限。':'已接通来源暂无记录。'),h('small',null,'与今日必办分开：这里不含逾期记录，包含今日和未来7日。'))),
      card('案件结构',cases?h(React.Fragment,null,h('div',{className:'juscite-home-structure'},h('svg',{viewBox:'0 0 120 120',role:'img','aria-label':'案件类型占比'},h('circle',{cx:60,cy:60,r:45,fill:'none',stroke:'currentColor',strokeWidth:14,opacity:.1}),cases.cases.byType.reduce((out,row,index)=>{const share=cases.cases.total?row.count/cases.cases.total:0,offset=out.offset||0;out.items.push(h('circle',{key:row.name,cx:60,cy:60,r:45,fill:'none',stroke:'currentColor',strokeWidth:14,pathLength:100,strokeDasharray:share*100+' '+(100-share*100),strokeDashoffset:-offset*100,opacity:1-index/(cases.cases.byType.length+1),transform:'rotate(-90 60 60)'},h('title',null,(caseMeta?.procedures?.[row.name]||row.name)+' '+row.count)));out.offset=offset+share;return out},{items:[],offset:0}).items),h('ul',null,cases.cases.byType.map(row=>h('li',{key:row.name},(caseMeta?.procedures?.[row.name]||row.name)+' · '+row.count)))),h('div',{className:'juscite-home-ratios'},completion('案件结案',cases.cases.byStatus.closed,cases.cases.total),completion('工作节点完成',cases.nodes.done,cases.nodes.total),tasks?completion('任务完成',tasks.completion.done,tasks.completion.total):h('p',null,'任务完成率来源不可读取')),h('small',null,'归档案件独立保留，不并入已结；已取消任务不计完成率分母。')):unknown('cases')),
      top('我方地位 Top5',cases?.cases.ourRoleTop,'ourRole'),top('法院 Top5',cases?.cases.courtTop,'court'),h(ElectronicMaterialsPreview,{navigationTarget})),
      h('details',{className:'juscite-home-sources'},h('summary',null,'数据口径与来源状态'+(sectionMissing.length?' · '+sectionMissing.length+' 项未接通':'')),h('p',null,'所有指标即时读取原业务拥有者，不保存统计快照。工作节点是办案清单，不能当作法定期限。法律期限仅计已登记或人工复核的期限。'),Object.entries(sources).map(([key,row])=>h('p',{key},({caseMeta:'案件分类名称',cases:'案件与案源',tasks:'律师待办',schedule:'期限与庭期',finance:'费用与收款',rates:'利率',profile:'我的资料'})[key]+'：'+(row.state==='available'?'已接通':row.reason))),cases&&h('p',null,'案件缺收案日 '+cases.partial.cases.missingOpenedOn+'，无效收案日 '+cases.partial.cases.invalidOpenedOn+'；缺结案日 '+cases.partial.cases.missingClosedOn+'，无效结案日 '+cases.partial.cases.invalidClosedOn+'；缺法院 '+cases.partial.cases.missingCourt+'、我方地位 '+cases.partial.cases.missingOurRole+'、类型 '+cases.partial.cases.missingCaseType+'；未知状态 '+cases.partial.cases.unknownStatus+'。工作节点缺日期 '+cases.partial.nodes.missingDueDate+'，无效日期 '+cases.partial.nodes.invalidDueDate+'。案源缺跟进日 '+cases.partial.leads.missingNextFollowUp+'。'),finance&&h('p',null,'财务无日期记录 '+finance.undated_count+'。'+finance.boundary),schedule&&h('p',null,schedule.boundary+' 未分类历史日程 '+schedule.excludedLegacyScheduleDates+' 项。'),button('刷新全部来源',refresh)),
      h(HelpEntry,{key:'help-entry'}),
      (editor||mail)&&h('div',{className:'juscite-home-overlay',onKeyDown:event=>{if(event.key==='Escape'&&!busy){setEditor(null);setMail(null)}if(event.key==='Tab'){const nodes=[...dialog.current.querySelectorAll('input:not([disabled]),select:not([disabled]),textarea:not([disabled]),button:not([disabled])')],target=event.shiftKey&&document.activeElement===nodes[0]?nodes.at(-1):!event.shiftKey&&document.activeElement===nodes.at(-1)?nodes[0]:null;if(target){event.preventDefault();target.focus()}}}},h('section',{ref:dialog,className:'juscite-home-dialog',role:'dialog','aria-modal':true,'aria-label':editor?(editor.deleting?'确认删除待办':'编辑待办'):'待办邮件'},
        editor?h('form',{onSubmit:event=>{event.preventDefault();void run(async()=>{await homeRequest('juscite-butler/tasks/'+(editor.deleting?'delete':'update'),editor.deleting?{id:editor.id}:{id:editor.id,title:editor.title,due:editor.due||'',caseId:editor.caseId||'',priority:editor.priority});setEditor(null)},editor.deleting?'待办已删除或取消，派生来源不会因重试复活。':'待办已更新。')}},h('h2',null,editor.deleting?'确认删除待办':'编辑待办'),editor.deleting?h('p',null,'确认删除“'+editor.title+'”？来源派生任务保留取消记录。'):h(React.Fragment,null,field('待办标题',editor.title,value=>setEditor({...editor,title:value}),'text',{required:true}),field('日期（未确定可留空）',editor.due,value=>setEditor({...editor,due:value}),'date'),h('label',null,'优先级',h('select',{value:editor.priority,onChange:event=>setEditor({...editor,priority:event.target.value})},[['high','高'],['normal','普通'],['low','低']].map(([value,label])=>h('option',{key:value,value},label))))),h('button',{type:'submit',className:'juscite-home-button',disabled:busy},editor.deleting?'确认删除':'保存待办')):
        h(React.Fragment,null,h('h2',null,'待办邮件'),h('p',null,'先在本机保存草稿，再明确确认发送。不猜测收件地址。'),!mail.accounts.length?h('p',null,'尚无启用的邮件账户。请先在邮件页配置。'):h(React.Fragment,null,h('form',{onSubmit:event=>{event.preventDefault();void saveDraft()}},h('label',null,'发件账户',h('select',{value:mail.account_id,disabled:!!mail.job,onChange:event=>changeMail('account_id',event.target.value)},mail.accounts.map(row=>h('option',{key:row.id,value:row.id},row.label+' <'+row.address+'>')))),field('收件人',mail.to,value=>changeMail('to',value),'email',{required:true,disabled:!!mail.job}),field('主题',mail.subject,value=>changeMail('subject',value),'text',{required:true,disabled:!!mail.job}),h('label',null,'邮件正文',h('textarea',{value:mail.text,required:true,disabled:!!mail.job,onChange:event=>changeMail('text',event.target.value),rows:5})),h('button',{type:'submit',className:'juscite-home-button',disabled:busy||!!mail.job},mail.draft?'更新本机草稿':'保存本机草稿')),mail.draft&&!mail.job&&h(React.Fragment,null,h('label',{className:'juscite-home-consent'},h('input',{type:'checkbox',checked:confirmed,onChange:event=>setConfirmed(event.target.checked)}),'我已核对发件账户、收件人和正文，确认发送'),button('确认发送邮件',sendMail,{disabled:busy||!confirmed}))),mail.job&&h('p',{role:'status'},'传输作业：'+({running:'处理中',queued:'等待处理',completed:'处理完成',partial:'部分完成',failed:'失败',cancelled:'已取消'})[mail.job.status]+(mail.job.error_code?'（'+mail.job.error_code+'）':'')),mail.message&&h('p',{role:'status'},'邮件状态：'+mail.message.status+'。SMTP接纳仅表示服务器接受，实际送达与阅读情况未知。'),button('打开邮件页',()=>navigate('case-mail',mail.message?{sourceId:mail.message.id}:undefined))),button('关闭',()=>{setEditor(null);setMail(null)},{disabled:busy}))))
  }
  const homeCss=`.juscite-home{max-width:1440px;margin:auto;padding:30px;color:var(--ds-text);font:inherit}.juscite-home h1{font-size:28px;font-weight:600;margin:6px 0}.juscite-home h2{font-size:16px;font-weight:600;margin:0}.juscite-home p{font-size:13px;line-height:1.7;margin:8px 0}.juscite-home small{font-size:12px;color:var(--ds-text-muted);line-height:1.7}.juscite-home-header,.juscite-home-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.juscite-home-header{margin-bottom:24px}.juscite-home-eyebrow{font-size:11px!important;letter-spacing:2px;color:var(--ds-text-muted)}.juscite-home-header nav{display:flex;gap:8px;flex-wrap:wrap}.juscite-home-button{font:inherit;font-size:12px;color:inherit;background:transparent;border:1px solid var(--ds-border);border-radius:5px;padding:7px 11px;min-height:32px;cursor:pointer}.juscite-home button:disabled{opacity:.45;cursor:default}.juscite-home :focus-visible{outline:2px solid var(--ds-text);outline-offset:3px}.juscite-home-banner{display:flex;justify-content:space-between;gap:20px;padding:24px;background:#242426;color:#fafafa;border-radius:8px}.juscite-home-banner p,.juscite-home-banner small{color:#c9c9cb}.juscite-home-banner-counts{display:flex;gap:16px;flex-wrap:wrap;margin-top:16px;font-size:12px;color:#c9c9cb}.juscite-home-banner-counts b{color:#fff;font-size:17px}.juscite-home-lpr{border-left:1px solid #555;padding-left:24px;min-width:240px;font-size:12px}.juscite-home-lpr a{display:block;color:inherit;margin-top:6px}.juscite-home-stats{display:grid;gap:12px;margin:16px 0}.juscite-home-stats.four{grid-template-columns:repeat(4,minmax(0,1fr))}.juscite-home-stats.eight{grid-template-columns:repeat(8,minmax(0,1fr));margin-bottom:24px}.juscite-home-stat{display:flex;flex-direction:column;text-align:left;gap:10px;min-width:0;border:1px solid var(--ds-border);border-radius:6px;background:var(--ds-surface-card);color:inherit;padding:16px;cursor:pointer}.juscite-home-stat span{font-size:12px;color:var(--ds-text-muted)}.juscite-home-stat strong{font-size:24px;font-weight:600;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}.juscite-home-stats.eight strong{font-size:18px}.juscite-home-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}.juscite-home-card{padding:20px;border:1px solid var(--ds-border);border-radius:7px;background:var(--ds-surface-card);min-width:0}.juscite-home-card>header{margin-bottom:14px}.juscite-home-funnel{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}.juscite-home-funnel div{display:flex;flex-direction:column;gap:8px;font-size:12px}.juscite-home-funnel strong{font-size:24px}.juscite-home meter{width:100%;height:6px;accent-color:#666}.juscite-home meter::-webkit-meter-optimum-value{background:#666}.juscite-home meter::-moz-meter-bar{background:#666}.juscite-home-trend{margin:0}.juscite-home-trend svg{width:100%;height:auto;display:block}.juscite-home-trend figcaption{display:flex;gap:20px;font-size:12px;margin-bottom:10px}.juscite-home details{font-size:12px;margin-top:12px}.juscite-home summary{cursor:pointer}.juscite-home table{width:100%;text-align:right;border-collapse:collapse;margin:12px 0}.juscite-home td,.juscite-home th{padding:7px;border-bottom:1px solid var(--ds-border)}.juscite-home-tasks,.juscite-home-agenda,.juscite-home-top{list-style:none;padding:0;margin:0}.juscite-home-tasks li{display:flex;gap:10px;align-items:flex-start;padding:12px 0;border-bottom:1px solid var(--ds-border)}.juscite-home-tasks input{margin-top:10px;width:16px;height:16px;flex-shrink:0}.juscite-home-tasks li>div:nth-child(2){flex:1;min-width:0}.juscite-home-tasks li>div:nth-child(2)>button{font-size:14px;text-align:left;border:0;padding:3px 0;word-break:break-word}.juscite-home-tasks li p{font-size:11px;color:var(--ds-text-muted);margin-bottom:0}.juscite-home-task-actions{display:flex;gap:5px;flex-wrap:wrap}.juscite-home-task-actions button{padding:5px 7px}.juscite-home-agenda li{display:grid;grid-template-columns:130px 1fr;align-items:center;gap:8px;padding:10px 0;border-bottom:1px solid var(--ds-border);font-size:12px}.juscite-home-agenda button{text-align:left;border:0;padding:4px 0;overflow-wrap:anywhere}.juscite-home-agenda small{grid-column:2}.juscite-home-structure{display:flex;align-items:center;gap:20px}.juscite-home-structure svg{width:130px;flex-shrink:0}.juscite-home-structure ul{padding-left:16px;font-size:12px;line-height:2}.juscite-home-ratios{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin:20px 0}.juscite-home-completion{display:flex;flex-direction:column;gap:8px;font-size:12px}.juscite-home-completion strong{font-size:18px}.juscite-home-top li{display:flex;justify-content:space-between;gap:12px;align-items:center;padding:10px 0;border-bottom:1px solid var(--ds-border)}.juscite-home-top button{text-align:left;border:0;padding:3px 0;overflow-wrap:anywhere}.juscite-home-top strong{font-size:16px}.juscite-home-sources{padding:18px 0;color:var(--ds-text-muted)}.juscite-home-error{color:var(--ds-danger)}.juscite-home-overlay{position:fixed;inset:0;background:#0005;z-index:70;display:grid;place-items:center;padding:20px}.juscite-home-dialog{width:min(560px,100%);max-height:90vh;overflow:auto;background:var(--ds-surface-card);padding:24px;border-radius:8px;border:1px solid var(--ds-border)}.juscite-home-dialog label{display:flex;flex-direction:column;gap:7px;font-size:12px;margin:14px 0}.juscite-home-dialog input,.juscite-home-dialog select,.juscite-home-dialog textarea{font:inherit;color:inherit;background:var(--ds-surface-card);padding:9px;border:1px solid var(--ds-border);border-radius:5px;min-width:0;width:100%}.juscite-home-dialog .juscite-home-consent{flex-direction:row;align-items:center;line-height:1.6}.juscite-home-consent input{width:16px;flex-shrink:0}.juscite-home-dialog button{margin-right:8px;margin-top:8px}@media(max-width:1100px){.juscite-home-stats.eight{grid-template-columns:repeat(4,minmax(0,1fr))}.juscite-home-task-actions{max-width:75px}}@media(max-width:720px){.juscite-home{padding:18px}.juscite-home-grid{grid-template-columns:1fr}.juscite-home-stats.four,.juscite-home-stats.eight{grid-template-columns:repeat(2,minmax(0,1fr))}.juscite-home-banner{flex-direction:column}.juscite-home-lpr{border-left:0;border-top:1px solid #555;padding:16px 0 0;min-width:0}.juscite-home-header h1{font-size:24px}.juscite-home-agenda li{grid-template-columns:110px 1fr}.juscite-home-card{padding:16px}.juscite-home-funnel{gap:8px}.juscite-home-ratios{gap:10px}.juscite-home-stat{padding:14px}.juscite-home-dialog{padding:18px}}`
  // ===== P01-W61（A1045）语音输入族：录音→本机转写→受控插入＋本地 Piper 朗读 =====
  // 装配现 API：/voice/* 路由（voice.js）；插入面经壳 conversation.input.activity
  // ownerProps 受控 captureInsertion/insertText（FloatingComposer），不在壳外写语音逻辑。
  // 唤醒词不做（业主 2026-12-08 定）：本装配无唤醒动作、开关或入口。
  const voicePrefix = '/v1/dsh/plugin-api/api/juscite-workspace/voice/'
  async function voiceApi(action, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(voicePrefix + action, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(response.body)
    if (!response.ok || value.ok === false) throw new Error(value.message || value.error || '语音操作未完成')
    return value
  }
  const base64Wav = value => { const written = atob(value); const bytes = new Uint8Array(written.length); for (let index = 0; index < written.length; index += 1) bytes[index] = written.charCodeAt(index); return new Blob([bytes], { type: 'audio/wav' }) }
  /** 轮询到终态；signal 中止即调 dictation-cancel 并如实返回取消。 */
  const pollVoiceJob = async (action, id, signal) => {
    const poll = await new Promise((resolve, reject) => {
      const timer = setInterval(async () => {
        try {
          const value = await voiceApi(action + '-status?id=' + encodeURIComponent(id))
          if (['completed', 'failed', 'cancelled'].includes(value.job.status)) { clearInterval(timer); cleanup(); resolve(value.job) }
        } catch (error) { clearInterval(timer); cleanup(); reject(error) }
      }, 400)
      const stop = () => {
        clearInterval(timer)
        voiceApi(action + '-cancel',{id}).then(()=>resolve({status:'cancelled'}),reject)
      }
      const cleanup = () => signal.removeEventListener('abort', stop)
      if(signal.aborted)stop()
      else signal.addEventListener('abort', stop, { once: true })
    })
    return poll
  }
  function VoiceActivity({ threadId, locked, inputActions, onActiveChange }) {
    const [environment, setEnvironment] = useState(null), [device, setDevice] = useState({ id: '', label: '' })
    const [ttsText, setTtsText] = useState(''), [ttsJob, setTtsJob] = useState(null), [ttsError, setTtsError] = useState(''), [ttsUrl, setTtsUrl] = useState('')
    useEffect(() => { let live = true; voiceApi('environment').then(value => { if (live) setEnvironment(value) }).catch(() => { if (live) setEnvironment({ asr: { status: 'unavailable', message: '语音环境读取未完成；请重试。' }, tts: { status: 'unavailable', message: '语音环境读取未完成。' } }) }); return () => { live = false } }, [])
    useEffect(() => () => { if (ttsUrl) URL.revokeObjectURL(ttsUrl) }, [ttsUrl])
    const [previewing, showPreview] = useState(false)
    const previewLease = useRef(null)
    const stopPreview = () => { previewLease.current?.(); previewLease.current=null; showPreview(false) }
    useEffect(()=>{stopPreview();return ()=>{previewLease.current?.();previewLease.current=null}},[threadId])
    const [enabled, setEnabled] = useState(() => localStorage.getItem('workspace.voice.disabled') !== '1')
    const usable = enabled && environment?.asr?.status === 'available'
    const unusableMessage = !enabled ? '语音输入已关闭' : environment ? (environment.asr.message || '本机语音转写未就绪。') : '正在读取本机语音环境…'
    const createRecording = useCallback(() => new Recording(() => {}, device.id), [device.id])
    const transcribe = useCallback(async (request, signal) => {
      const started = await voiceApi('dictation', { audioBase64: request.audioBase64, providerRevision: environment.asr.revision })
      const job = await pollVoiceJob('dictation', started.id, signal)
      if (job.status === 'completed') return { ok: true, value: { text: job.text || '' } }
      if (job.status === 'cancelled') return { ok: false, error: { message: '录音已取消。' } }
      return { ok: false, error: { message: job.error || '本机转写未完成。' } }
    }, [environment])
    const ttsAvailable = environment?.tts?.status === 'available'
    const speak = async () => {
      setTtsError(''); setTtsJob({ status: 'running' })
      try {
        const started = await voiceApi('tts', { text: ttsText })
        setTtsJob({ status: 'running', id: started.id })
        const job = await pollVoiceJob('tts', started.id, new AbortController().signal)
        if (job.status === 'completed') { setTtsJob({ status: 'completed', chunks: job.chunkCount }); setTtsUrl(URL.createObjectURL(base64Wav(job.audioBase64))) }
        else if (job.status === 'cancelled') setTtsJob(null)
        else { setTtsJob(null); setTtsError(job.error || (job.partialFiles?.length ? '本机朗读未全部完成；已成片段按序保留在任务目录，可重试剩余部分。' : '本机朗读未完成。')) }
      } catch (error) { setTtsJob(null); setTtsError(error.message) }
    }
    const stopSpeaking = async () => {
      if (!ttsJob?.id) { setTtsJob(null); return }
      try { const value = await voiceApi('tts-cancel', { id: ttsJob.id }); setTtsJob(null); if (value.job.partialFiles?.length) setTtsError('已停止朗读；已成片段按序保留在任务目录。') } catch (error) { setTtsError(error.message) }
    }
    return h('div', { className: 'jv-panel-picker', 'data-voice-panel': '', style: { position: 'relative' } },
      h(VoiceInput, { key: [enabled,environment?.asr?.revision].join(':'), sessionId: threadId || '', inputActions: inputActions || { captureInsertion: () => null, insertText: () => false }, locked: Boolean(locked), onActiveChange, usable, unusableMessage, createRecording, transcribe }),
      h('details', { 'data-voice-settings': '', onToggle:e=>{if(!e.currentTarget.open)stopPreview()} },
        h('summary', null, '麦克风与朗读'),
        h('label', null, h('input', { type:'checkbox', checked:enabled, onChange:e=>{
          stopPreview();localStorage.setItem('workspace.voice.disabled',e.target.checked?'0':'1');setEnabled(e.target.checked)
        } }), '语音输入 · '+(environment?.asr?.provider||'本机转写')),
        h('p',null,usable?environment.asr.message:unusableMessage),
        h('button',{type:'button',onClick:()=>voiceApi('environment').then(setEnvironment,e=>setEnvironment({asr:{status:'unavailable',message:e.message}}))},'刷新语音状态'),
        h('button',{type:'button',disabled:!enabled,onClick:()=>{
          if(previewing){stopPreview();return}
          previewLease.current=installVoiceLifecycle(stopPreview,60000)
          if(previewLease.current)showPreview(true)
          else setTtsError('麦克风正在使用中。')
        }},previewing?'停止试听':'选择并试听麦克风'),
        previewing && h(MicrophonePicker, { selected: device, onSelectDevice: setDevice, createRecording }),
        h('div', { style: { display: 'grid', gap: 6, marginTop: 10 } },
          h('label', null, '本机朗读（长文本，Piper 本地合成，不联网）',
            h('textarea', { value: ttsText, rows: 3, 'aria-label': '朗读文本', placeholder: environment?.tts?.modelPresent === false ? environment.tts.message : '粘贴需要朗读的长文本…', disabled: !ttsAvailable || ttsJob?.status === 'running', onChange: event => setTtsText(event.target.value), style: { font: 'inherit', fontSize: 12, width: '100%', border: '1px solid var(--ds-border, #444)', borderRadius: 6, padding: 6 } })),
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
            h('button', { type: 'button', className: 'jv-inline-action', disabled: !ttsAvailable || ttsJob?.status === 'running' || ttsText.trim() === '', onClick: () => void speak() }, ttsJob?.status === 'running' ? '正在合成…' : '开始朗读'),
            ttsJob?.status === 'running' && h('button', { type: 'button', className: 'jv-inline-action', onClick: () => void stopSpeaking() }, '停止朗读'),
            ttsUrl && h('audio', { src: ttsUrl, controls: true, 'aria-label': '本机朗读音频', style: { height: 28 } })),
          ttsJob?.status === 'completed' && ttsJob.chunks > 1 && h('p', { className: 'jv-activity-message' }, '长文按原顺序分 ' + ttsJob.chunks + ' 段合成并已合并为一个朗读文件。'),
          ttsError && h('p', { className: 'jv-device-error', role: 'alert' }, ttsError))));
  }
  // ===== P01-W61（U0366）电子数据只读查看器：workspace-home 材料预览（不新 sidebar key） =====
  // 电子数据 source 选中（选择文件登记或从已登记源里选中）即挂 DataViewer；登记/读取
  // 走现 electronic-data.js 只读读面（profile/rows/sources），原件字节不改写。
  const electronicPrefix = '/v1/dsh/plugin-api/api/juscite-workspace/electronic/'
  async function electronicApi(action, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(electronicPrefix + action, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(response.body)
    if (!response.ok || value.ok === false) throw new Error(value.message || value.error || '电子数据操作未完成')
    return value
  }
  function ElectronicMaterialsPreview({ navigationTarget }) {
    const [sources, setSources] = useState(null), [selected, setSelected] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const refresh = async () => { const value = await electronicApi('sources'+(navigationTarget?.caseId?'?caseId='+encodeURIComponent(navigationTarget.caseId):'')); setSources(value.sources); return value.sources }
    useEffect(() => {
      let live = true
      refresh().then(list => { if (live && navigationTarget?.sourceId && list.some(row => row.id === navigationTarget.sourceId)) setSelected(navigationTarget.sourceId) })
        .catch(failure => { if (live) setError(failure instanceof Error ? failure.message : String(failure)) })
      return () => { live = false }
    }, [navigationTarget?.sourceId,navigationTarget?.caseId])
    const choose = async event => {
      const file = event.target.files?.[0]
      event.target.value = ''
      if (!file) return
      setBusy(true); setError(''); setNotice('')
      try {
        const path = await window.dsGui.getLocalFilePath(file)
        if (!path) throw new Error('无法取得本机文件路径；请在桌面应用中选择文件')
        const value = await electronicApi('sources', { path, ...(navigationTarget?.caseId ? { caseId: navigationTarget.caseId } : {}) })
        const list = await refresh()
        setSelected(value.source.id)
        setNotice((value.reused ? '该原件此前已登记，直接打开只读预览。' : '已登记原件（只读指纹）；登记与预览都不改写原件。') + (list.some(row => row.id === value.source.id && row.supported === false) ? ' 该格式暂未支持解析：只封存来源、指纹与原件信息。' : ''))
      } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) } finally { setBusy(false) }
    }
    const active = selected && (sources || []).find(row => row.id === selected)
    return h('section', { className: 'juscite-home-card', 'aria-label': '电子数据预览', 'data-electronic-preview': '' },
      h('header', { className: 'juscite-home-row' }, h('h2', null, '电子数据预览'),
        h('label', { className: 'juscite-home-button', style: { cursor: busy ? 'default' : 'pointer' } }, busy ? '正在登记…' : '选择本机数据文件',
          h('input', { type: 'file', style: { display: 'none' }, onChange: event => { void choose(event) }, disabled: busy }))),
      h('p', { className: 'juscite-home-muted' }, '只读预览本机 CSV/XLSX/SQLite：切表、分页、行内搜索；如实显示总数与每页 80 行预览上限。原件与指纹不变。'),
      error && h('p', { role: 'alert', className: 'juscite-home-error' }, error),
      notice && h('p', { role: 'status', className: 'juscite-home-muted' }, notice),
      sources && sources.length > 0 && h('label', { style: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, margin: '12px 0' } }, '已登记电子数据源',
        h('select', { value: selected, 'aria-label': '选择电子数据源', onChange: event => setSelected(event.target.value) },
          sources.map(row => h('option', { key: row.id, value: row.id }, row.displayName + ' · r' + row.revision + (row.supported ? '' : ' · 未支持解析'))))),
      active && h(DataViewer, { key:active.id,sourceId: active.id, caseId: active.caseId }))
  }
  // ===== P01-W04（A0285/A0227/A0654/A0957/A0602/G038/A0268）：卷宗页图阅读器 =====
  // 五面：原件/页 PNG/缩略图/密码状态/块检索 + 续读检查点 + 视觉转录。口令只留会话内存。
  const p01Prefix = '/v1/dsh/plugin-api/api/juscite-workspace'
  async function p01Request(path, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
      p01Prefix + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    let value
    try { value = JSON.parse(response.body) } catch { value = {} }
    if (!response.ok || value.ok === false) {
      throw Object.assign(new Error(value.message || value.error || ('材料请求未完成（' + response.status + '）')), {
        code: value.code, status: response.status, payload: value,
      })
    }
    return value
  }
  const p01StatusText = { ready: '可读', locked: '已加密（需口令）', needsPassword: '仅限 owner 口令解锁（needsPassword）', failed: '失败' }
  function P01Snippet({ text }) {
    const parts = String(text || '').split(/(<mark>|<\/mark>)/)
    let inside = false
    return h('span', null, parts.map((part, index) => {
      if (part === '<mark>') { inside = true; return null }
      if (part === '</mark>') { inside = false; return null }
      return h(inside ? 'mark' : 'span', { key: index }, part)
    }))
  }
  function MaterialReaderPanel(props = {}) {
    const [caseId, setCaseId] = useState(props.navigationTarget?.caseId || '')
    const [items, setItems] = useState([]), [counts, setCounts] = useState(null)
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const [activeItem, setActiveItem] = useState(null), [readerPage, setReaderPage] = useState(1)
    const [dpi, setDpi] = useState(150), [zoomWidth, setZoomWidth] = useState('')
    const [pageImage, setPageImage] = useState(null), [readerError, setReaderError] = useState(''), [highlight, setHighlight] = useState(null)
    const [blockQuery, setBlockQuery] = useState(''), [blockResult, setBlockResult] = useState(null), [blockError, setBlockError] = useState('')
    const [passwords, setPasswords] = useState({}), [sharedPassword, setSharedPassword] = useState('')
    const [selectedUnlock, setSelectedUnlock] = useState([]), [unlockResults, setUnlockResults] = useState([]), [lastUnlocked, setLastUnlocked] = useState(null)
    const [thumbs, setThumbs] = useState({}), [thumbsLoading, setThumbsLoading] = useState({})
    const [visionReadiness, setVisionReadiness] = useState(null), [visionResult, setVisionResult] = useState(null), [visionError, setVisionError] = useState('')
    const [allowExternalVision, setAllowExternalVision] = useState(false)
    const [pageTo, setPageTo] = useState(10), [donePages, setDonePages] = useState([]), [cpResult, setCpResult] = useState(null)
    const threadId = props.threadId || props.activeThreadId || 'local-thread'
    const [turnId] = useState('turn-' + (props.activeThreadId || 'local'))
    const thumbEtags = useRef({})
    const recentRead = useRef({})
    useEffect(() => {
      const clear = () => setPasswords({})
      window.addEventListener('beforeunload', clear)
      return () => { window.removeEventListener('beforeunload', clear); recentRead.current = {} }
    }, [])
    const loadSecurity = async (overrideCaseId) => {
      const target = overrideCaseId ?? caseId
      if (!target) return
      setBusy(true); setError('')
      try {
        const value = await p01Request('/materials/security?' + new URLSearchParams({ caseId: target }))
        setItems(value.items || []); setCounts(value.counts || null)
      } catch (failure) { setError(failure.code ? ('[' + failure.code + '] ' + failure.message) : failure.message) }
      finally { setBusy(false) }
    }
    useEffect(() => { if (caseId) void loadSecurity(caseId) }, [caseId])
    useEffect(() => { if (activeItem) { recentRead.current[activeItem.revision] = recentRead.current[activeItem.revision] || []; setHighlight(null) } }, [activeItem?.id, activeItem?.revision])
    const loadThumbnail = async (item) => {
      if (!caseId || !item?.id || !item?.revision) return
      setThumbsLoading(prev => ({ ...prev, [item.id]: true }))
      try {
        const params = new URLSearchParams({ caseId, materialId: item.id, revision: item.revision, page: '1', width: '320', encoding: 'base64' })
        const etag = thumbEtags.current[item.id]
        if (etag) params.set('ifNoneMatch', etag)
        const value = await p01Request('/materials/thumbnail?' + params)
        if (value.notModified) {
          setThumbs(prev => ({ ...prev, [item.id]: { ...prev[item.id], revalidated: true, error: '' } }))
        } else {
          thumbEtags.current[item.id] = value.etag
          setThumbs(prev => ({ ...prev, [item.id]: {
            url: 'data:' + (value.mediaType || 'image/jpeg') + ';base64,' + value.dataBase64,
            etag: value.etag, widthPx: value.widthPx, heightPx: value.heightPx, error: '',
          } }))
        }
      } catch (failure) {
        setThumbs(prev => ({ ...prev, [item.id]: { ...prev[item.id], error: (failure.code || failure.message) } }))
      } finally { setThumbsLoading(prev => ({ ...prev, [item.id]: false })) }
    }
    const loadPage = async (item, pageNumber, dpiValue = dpi, widthValue = zoomWidth) => {
      if (!caseId || !item?.id) return
      setReaderError(''); setHighlight(null)
      const params = new URLSearchParams({
        caseId, materialId: item.id, revision: item.revision, page: String(pageNumber),
        dpi: String(dpiValue), encoding: 'base64',
      })
      if (widthValue) params.set('width', String(widthValue))
      setBusy(true)
      try {
        const value = await p01Request('/materials/pages?' + params)
        setPageImage({
          url: 'data:' + (value.mediaType || 'image/png') + ';base64,' + value.dataBase64,
          widthPx: value.widthPx, heightPx: value.heightPx, page: value.page, revision: value.revision,
          cached: value.cached, etag: value.etag,
        })
        setReaderPage(value.page)
        if (item.id) {
          const list = recentRead.current[item.revision] || []
          if (!list.includes(value.page)) recentRead.current[item.revision] = [...list, value.page].sort((a, b) => a - b)
          setDonePages(recentRead.current[item.revision])
        }
      } catch (failure) {
        setPageImage(null)
        setReaderError(failure.code ? ('[' + failure.code + '] ' + failure.message) : failure.message)
      } finally { setBusy(false) }
    }
    const openMaterial = async (item, pageNumber = 1) => {
      setActiveItem(item); setPageImage(null); setReaderPage(pageNumber); setBlockResult(null); setBlockError(''); setVisionResult(null); setVisionError('')
      if (item.previewable !== false) await loadPage(item, pageNumber)
      else setReaderError('[' + (item.reason || item.status) + '] ' + (p01StatusText[item.status] || item.status))
    }
    const closeReader = () => { setActiveItem(null); setPageImage(null); setHighlight(null); setReaderError('') }
    const unlockSingle = async (item) => {
      const password = passwords[item.id] || ''
      setBusy(true); setError(''); setNotice('')
      try {
        const value = await p01Request('/materials/unlock', {
          caseId, materialId: item.id, revision: item.revision, password,
          requestId: 'ui-single-' + Date.now().toString(36),
        })
        const row = value.results?.[0]
        setNotice(row?.status === 'unlocked' ? '已解锁为可写 PDF 副本，可在阅读器打开。' : '解锁未完成：' + (row?.error || row?.status || 'locked'))
        setPasswords(prev => ({ ...prev, [item.id]: '' }))
        await loadSecurity()
        if (value.derivedFid) {
          const derived = (await p01Request('/materials/security?' + new URLSearchParams({ caseId }))).items.find(entry => entry.id === value.derivedFid)
          if (derived) await openMaterial(derived, 1)
        }
      } catch (failure) { setError(failure.code ? ('[' + failure.code + '] ' + failure.message) : failure.message) }
      finally { setBusy(false) }
    }
    const unlockBatch = async () => {
      const targets = items.filter(item => selectedUnlock.includes(item.id))
      if (!targets.length) { setNotice('请先勾选需要解锁的卷宗。'); return }
      setBusy(true); setError(''); setNotice('')
      const files = targets.map(item => ({
        itemId: item.id, sourceRevision: item.revision,
        ...(passwords[item.id] ? { passwords: [passwords[item.id]] } : {}),
      }))
      try {
        const body = { caseId, files, requestId: 'ui-batch-' + Date.now().toString(36) }
        if (sharedPassword) body.passwords = [sharedPassword]
        const value = await p01Request('/materials/unlock', body)
        setUnlockResults(value.results || [])
        setNotice('批次已返回：成功 ' + (value.unlocked || 0) + '，未解锁 ' + (value.locked || 0) + '，失败 ' + (value.failed || 0) + '；单件失败不中止批次。')
        setPasswords({}); setSharedPassword('')
        const unlockedFid = (value.results || []).find(row => row.fid)?.fid || null
        setLastUnlocked(unlockedFid)
        await loadSecurity()
        if (unlockedFid) {
          const derived = (await p01Request('/materials/security?' + new URLSearchParams({ caseId }))).items.find(entry => entry.id === unlockedFid)
          if (derived) await openMaterial(derived, 1)
        }
      } catch (failure) { setError(failure.code ? ('[' + failure.code + '] ' + failure.message) : failure.message) }
      finally { setBusy(false) }
    }
    const queryBlocks = async (mode) => {
      if (!caseId) return
      setBlockError('')
      try {
        const params = new URLSearchParams({ caseId })
        if (activeItem && mode !== 'ids') { params.set('file', activeItem.id); params.set('revision', activeItem.revision) }
        if (mode === 'context') { params.set('context', blockQuery.trim()) }
        else if (mode === 'ids') { params.set('ids', blockQuery.trim()) }
        else { params.set('search', blockQuery); params.set('limit', '20') }
        const value = await p01Request('/materials/blocks?' + params)
        setBlockResult({ mode, ...value })
      } catch (failure) { setBlockError(failure.code ? ('[' + failure.code + '] ' + failure.message) : failure.message); setBlockResult(null) }
    }
    const locateBlock = async (hit) => {
      if (!activeItem) return
      await loadPage(activeItem, hit.page)
      const maxWidth = pageImage?.widthPx || 1240, maxHeight = pageImage?.heightPx || 1754
      if (Array.isArray(hit.bbox) && hit.bbox.length === 4 && hit.bbox.every(Number.isFinite)) {
        setHighlight({ page: hit.page, left: hit.bbox[0] / maxWidth * 100, top: hit.bbox[1] / maxHeight * 100, width: (hit.bbox[2] - hit.bbox[0]) / maxWidth * 100, height: (hit.bbox[3] - hit.bbox[1]) / maxHeight * 100 })
      }
    }
    const checkVision = async () => {
      setVisionError('')
      try {
        const value = await p01Request('/materials/vision-transcribe?' + new URLSearchParams({ ...(caseId ? { caseId } : {}) }))
        setVisionReadiness(value.readiness || value)
      } catch (failure) { setVisionError(failure.code ? ('[' + failure.code + '] ' + failure.message) : failure.message) }
    }
    const runVision = async () => {
      if (!activeItem) { setVisionError('请先打开一份材料。'); return }
      setBusy(true); setVisionError(''); setVisionResult(null)
      try {
        const value = await p01Request('/materials/vision-transcribe', {
          caseId, materialId: activeItem.id, revision: activeItem.revision, page: readerPage, dpi,
          allowExternal: allowExternalVision,
        })
        setVisionResult(value)
      } catch (failure) { setVisionError(failure.code ? ('[' + failure.code + '] ' + failure.message) : failure.message) }
      finally { setBusy(false) }
    }
    const saveCheckpoint = async (cancelled = false) => {
      if (!activeItem) return
      setError('')
      try {
        const value = await p01Request('/materials/checkpoint', {
          caseId, threadId, turnId, materialId: activeItem.id, revision: activeItem.revision,
          pageTo: Number(pageTo) || 1, donePages, cancelled,
        })
        setCpResult(value)
      } catch (failure) { setError(failure.code ? ('[' + failure.code + '] ' + failure.message) : failure.message) }
    }
    const readCheckpoint = async () => {
      if (!activeItem) return
      setError('')
      try {
        const value = await p01Request('/materials/checkpoint?' + new URLSearchParams({
          caseId, threadId, turnId, materialId: activeItem.id,
          ...(activeItem.revision ? { revision: activeItem.revision } : {}),
        }))
        setCpResult(value)
      } catch (failure) { setError(failure.code ? ('[' + failure.code + '] ' + failure.message) : failure.message) }
    }
    const statusPill = item => h('span', { style: { fontSize: 11, padding: '2px 6px', border: '1px solid var(--ds-border)', borderRadius: 8 } }, p01StatusText[item.status] || item.status)
    return h('section', { className: 'juscite-home-card', 'aria-label': '卷宗页图阅读器', 'data-material-reader': '' },
      h('header', { className: 'juscite-home-row' }, h('h2', null, '卷宗页图阅读器'),
        h('label', null, '案件 ', h('input', { 'aria-label': '卷宗阅读案件', value: caseId, onChange: event => setCaseId(event.target.value.trim()), placeholder: '案件 id' })),
        h('button', { type: 'button', className: 'juscite-home-button', disabled: busy || !caseId, onClick: () => void loadSecurity() }, '刷新材料')),
      counts && h('p', { className: 'juscite-home-muted', 'data-material-security-counts': '' }, '共 ' + counts.total + ' 件 · 可读 ' + counts.ready + ' · locked ' + counts.locked + ' · needsPassword ' + counts.needsPassword + ' · 失败 ' + counts.failed),
      error && h('p', { role: 'alert', className: 'juscite-home-error' }, error),
      notice && h('p', { role: 'status', className: 'juscite-home-muted' }, notice),
      h('ul', { style: { listStyle: 'none', padding: 0, margin: '8px 0' } }, items.map(item => h('li', { key: item.id, 'data-material-row': item.id, style: { padding: '6px 0', borderTop: '1px solid var(--ds-border)' } },
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
          h('input', { type: 'checkbox', 'aria-label': '选择解锁 ' + item.name, checked: selectedUnlock.includes(item.id), onChange: event => setSelectedUnlock(event.target.checked ? [...selectedUnlock, item.id] : selectedUnlock.filter(id => id !== item.id)) }),
          h('strong', null, item.name), statusPill(item),
          item.derivedFrom && h('small', null, '解锁副本'),
          h('button', { type: 'button', className: 'juscite-home-button', disabled: busy, onClick: () => void openMaterial(item, 1) }, item.sourceEncrypted && !item.derivedFrom ? '密码解锁/阅读' : '打开阅读'),
          h('button', { type: 'button', className: 'juscite-home-button', disabled: thumbsLoading[item.id], onClick: () => void loadThumbnail(item) }, thumbs[item.id]?.url ? '刷新缩略图' : '取缩略图')),
        h('details', { 'data-material-thumb': item.id, onToggle: event => { if (event.currentTarget.open && !thumbs[item.id] && item.previewable !== false) void loadThumbnail(item) } },
          h('summary', null, '缩略图（按需加载，带 ETag 复核）'),
          item.previewable === false
            ? h('p', { className: 'juscite-home-muted' }, '不可预览（' + (item.reason || item.status) + '）；材料条仍保留。')
            : thumbs[item.id]?.url
              ? h('img', { alt: item.name + ' 首页缩略图', src: thumbs[item.id].url, 'data-thumb-etag': thumbs[item.id].etag, style: { maxWidth: 320, height: 'auto', display: 'block', marginTop: 4 } })
              : h('p', { className: 'juscite-home-muted' }, thumbsLoading[item.id] ? '正在渲染缩略图…' : (thumbs[item.id]?.error ? '缩略图不可用：' + thumbs[item.id].error : '尚未取图（展开时按需加载）。'))),
        item.sourceEncrypted && !item.derivedFrom && h('div', { style: { display: 'flex', gap: 8, marginTop: 4, alignItems: 'center' } },
          h('input', { type: 'password', autoComplete: 'off', 'aria-label': '本次口令 ' + item.name, placeholder: '本次口令（仅会话内存）', value: passwords[item.id] || '', onChange: event => setPasswords(prev => ({ ...prev, [item.id]: event.target.value })) }),
          h('button', { type: 'button', className: 'juscite-home-button', disabled: busy, onClick: () => void unlockSingle(item) }, '解锁副本'))))),
      h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 } },
        h('input', { type: 'password', autoComplete: 'off', 'aria-label': '同批共用口令', placeholder: '同批共用口令（仅本次内存，不保存不打印）', value: sharedPassword, onChange: event => setSharedPassword(event.target.value) }),
        h('button', { type: 'button', className: 'juscite-home-button', disabled: busy || !selectedUnlock.length, onClick: () => void unlockBatch() }, '批量解锁所选（单件错误不中止）'),
        h('button', { type: 'button', className: 'juscite-home-button', onClick: () => { setPasswords({}); setSharedPassword('') } }, '清除会话口令')),
      unlockResults.length > 0 && h('ul', { 'data-unlock-results': '' }, unlockResults.map((row, index) => h('li', { key: index }, (row.itemId || '') + ' · ' + (row.status || row.error || '') + (row.fid ? (' → 派生 ' + row.fid) : '')))),
      activeItem && h('section', { 'data-material-reader-document': activeItem.id, 'data-render-key': activeItem.id + ':' + activeItem.revision, style: { marginTop: 12, paddingTop: 8, borderTop: '1px solid var(--ds-border)' } },
        h('header', { className: 'juscite-home-row' }, h('h3', null, '阅读：' + activeItem.name + ' · 版本 ' + activeItem.revision),
          h('button', { type: 'button', className: 'juscite-home-button', onClick: closeReader }, '关闭文档（销毁页图状态）')),
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '6px 0' } },
          h('button', { type: 'button', className: 'juscite-home-button', disabled: busy || readerPage <= 1, onClick: () => void loadPage(activeItem, readerPage - 1) }, '上一页'),
          h('label', null, '页 ', h('input', { type: 'number', min: 1, 'aria-label': '阅读页码', value: readerPage, onChange: event => setReaderPage(Number(event.target.value) || 1), style: { width: 64 } })),
          h('button', { type: 'button', className: 'juscite-home-button', disabled: busy, onClick: () => void loadPage(activeItem, readerPage) }, '翻到该页'),
          h('button', { type: 'button', className: 'juscite-home-button', disabled: busy, onClick: () => void loadPage(activeItem, readerPage + 1) }, '下一页'),
          h('label', null, 'dpi ', h('select', { 'aria-label': '渲染 dpi', value: dpi, onChange: event => { const next = Number(event.target.value); setDpi(next); void loadPage(activeItem, readerPage, next, zoomWidth) } }, [72, 150, 300].map(value => h('option', { key: value, value }, String(value))))),
          h('label', null, '等比宽度 ', h('input', { type: 'number', min: 16, max: 4000, 'aria-label': '等比宽度', value: zoomWidth, onChange: event => setZoomWidth(event.target.value), style: { width: 80 } })),
          h('button', { type: 'button', className: 'juscite-home-button', disabled: busy, onClick: () => void loadPage(activeItem, readerPage, dpi, zoomWidth) }, '应用缩放')),
        readerError && h('p', { role: 'alert', className: 'juscite-home-error' }, readerError),
        pageImage && h('div', { style: { position: 'relative', display: 'inline-block', maxWidth: '100%' } },
          h('img', { alt: activeItem.name + ' 页 ' + pageImage.page, src: pageImage.url, style: { maxWidth: '100%', height: 'auto', display: 'block' }, 'data-page-width': pageImage.widthPx || '', 'data-page-height': pageImage.heightPx || '' }),
          highlight && highlight.page === pageImage.page && h('div', { 'data-block-highlight': '', style: { position: 'absolute', left: highlight.left + '%', top: highlight.top + '%', width: highlight.width + '%', height: highlight.height + '%', border: '2px solid #d97706', pointerEvents: 'none' } })),
        h('p', { className: 'juscite-home-muted' }, '页图只输出派生 PNG，不改原件；页缓存键含材料 FID+版本+页+dpi/宽度。'),
        h('section', { 'aria-label': '块查询', style: { marginTop: 10 } },
          h('h4', null, 'OCR 块查询（file / ids / context / search）'),
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
            h('input', { 'aria-label': '块查询词或 blockId', placeholder: '搜索词 / blockId / 逗号分隔 ids', value: blockQuery, onChange: event => setBlockQuery(event.target.value), style: { minWidth: 240 } }),
            h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void queryBlocks('search') }, '案内搜索'),
            h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void queryBlocks('context') }, '上下文'),
            h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void queryBlocks('ids') }, '按 ID')),
          blockError && h('p', { role: 'alert', className: 'juscite-home-error' }, blockError),
          blockResult?.mode === 'context' && h('div', { 'data-block-context': '' },
            h('p', null, '总字符 ' + blockResult.totalChars + ' / 预算 ' + blockResult.maxChars + ' · ' + (blockResult.hasMore ? '已截断' : '未截断') + (blockResult.truncation ? (' · 中心 ' + blockResult.truncation.center.kept + '/' + blockResult.truncation.center.available + '，前 ' + blockResult.truncation.before.kept + '/' + blockResult.truncation.before.available + '，后 ' + blockResult.truncation.after.kept + '/' + blockResult.truncation.after.available) : '')),
            h('pre', { style: { whiteSpace: 'pre-wrap' } }, blockResult.text),
            h('p', null, '中心：第 ' + blockResult.center.page + ' 页 · 来源 ' + (blockResult.center.origin === 'ocr' ? '识别' : '文字层') + ' · 置信度 ' + (blockResult.center.confidence ?? '未知')),
            h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void locateBlock(blockResult.center) }, '定位回原图')),
          (blockResult?.mode === 'search' || blockResult?.mode === 'file' || blockResult?.mode === 'ids') && h('ul', { 'data-block-results': blockResult.mode },
            (blockResult.blocks || blockResult.results || []).map(hit => h('li', { key: hit.blockId },
              h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void locateBlock(hit) }, '第 ' + hit.page + ' 页 · 定位'),
              ' ', h(P01Snippet, { text: hit.snippet || hit.text }),
              hit.origin && h('small', null, ' · 来源 ' + (hit.origin === 'ocr' ? '识别' : '文字层') + ' · 置信度 ' + (hit.confidence ?? '未知') + (Array.isArray(hit.bbox) ? (' · bbox ' + hit.bbox.join(',')) : '')))))),
        h('section', { 'aria-label': '视觉转录', style: { marginTop: 10 } },
          h('h4', null, '扫描页视觉转录（失败自动回退本机 OCR）'),
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
            h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void checkVision() }, '检查三层就绪'),
            h('label', null, h('input', { type: 'checkbox', checked: allowExternalVision, onChange: event => setAllowExternalVision(event.target.checked) }), '允许外发到已配置视觉端点（默认否）'),
            h('button', { type: 'button', className: 'juscite-home-button', disabled: busy, onClick: () => void runVision() }, '视觉转录当前页')),
          visionReadiness && h('p', { className: 'juscite-home-muted', 'data-vision-readiness': visionReadiness.level || '' }, '配置可用 ' + (visionReadiness.configurationAvailable ? '是' : '否') + ' · 本机 OCR 可导入 ' + (visionReadiness.localOcrImportable ? '是' : '否') + ' · 合成图可处理 ' + (visionReadiness.syntheticImageProcessable ? '是' : '否')),
          visionError && h('p', { role: 'alert', className: 'juscite-home-error' }, visionError),
          visionResult && h('div', { 'data-vision-result': visionResult.status || '' },
            h('p', null, '状态 ' + visionResult.status + ' · 来源 ' + (visionResult.source || '无') + (visionResult.fallback ? (' · 回退原因 ' + visionResult.fallbackReason) : '') + (visionResult.cached ? ' · 命中缓存' : '')),
            visionResult.errors && h('p', { role: 'alert' }, '视觉 ' + visionResult.errors.vision + '；本机 OCR ' + visionResult.errors.localOcr),
            visionResult.text && h('pre', { style: { whiteSpace: 'pre-wrap' } }, visionResult.text))),
        h('section', { 'aria-label': '续读检查点', style: { marginTop: 10 } },
          h('h4', null, '有界读续读（取消保已读）'),
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
            h('label', null, '读到第 ', h('input', { type: 'number', min: 1, 'aria-label': '读取范围 pageTo', value: pageTo, onChange: event => setPageTo(Number(event.target.value) || 1), style: { width: 64 } }), ' 页'),
            h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void saveCheckpoint(false) }, '记录已读'),
            h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void saveCheckpoint(true) }, '取消并保留已读'),
            h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void readCheckpoint() }, '读取续读状态')),
          cpResult?.stale && h('p', { role: 'alert' }, '材料版本已变化（stale）：请重新选择阅读范围。'),
          cpResult?.checkpoint && !cpResult.stale && h('p', { 'data-checkpoint-state': cpResult.checkpoint.state }, '已读 ' + cpResult.checkpoint.donePages.length + ' / ' + cpResult.checkpoint.pageTo + ' 页 · 状态 ' + cpResult.checkpoint.state + (cpResult.checkpoint.nextPage ? (' · 下一页 ' + cpResult.checkpoint.nextPage) : ' · 已完成')),
          cpResult?.continueAvailable && h('button', { type: 'button', className: 'juscite-home-button', 'data-continue-read': '', onClick: () => void loadPage(activeItem, cpResult.checkpoint.nextPage) }, '继续读第 ' + cpResult.checkpoint.nextPage + ' 页'))),
      !activeItem && h('p', { className: 'juscite-home-muted' }, '选择一份材料打开页图阅读器；口令仅保留在本页会话内存，离开即清除，不写入本地存储。'))
  }
  // ===== P12-W14：工作区根管理 / 重定位 / 监视对账 / 硬删资格 / 电子源扫描 =====
  async function workspacePanelRequest(path, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-workspace' + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(response.body || '{}')
    if (!response.ok || value.ok === false) {
      const error = new Error(value.error || value.message || value.message || '操作未完成')
      error.code = value.code || ''
      error.references = value.references || null
      error.partial = value.partial || null
      throw error
    }
    return value
  }
  function WorkspaceRootsPanel() {
    const [roots, setRoots] = useState(null), [activeId, setActiveId] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const [registerRoot, setRegisterRoot] = useState(''), [scanPath, setScanPath] = useState(''), [discovered, setDiscovered] = useState(null)
    const [relocateTarget, setRelocateTarget] = useState(''), [relocateNew, setRelocateNew] = useState(''), [relocatePreview, setRelocatePreview] = useState(null), [relocateResult, setRelocateResult] = useState(null)
    const [watchRoot, setWatchRoot] = useState(''), [watchEvents, setWatchEvents] = useState([]), [ackedItems, setAckedItems] = useState({})
    const [resourceId, setResourceId] = useState(''), [hardDeleteCheck, setHardDeleteCheck] = useState(null), [deleteNotice, setDeleteNotice] = useState('')
    const [scanCaseRoot, setScanCaseRoot] = useState(''), [scanSubpath, setScanSubpath] = useState(''), [scanResult, setScanResult] = useState(null)
    const loadRoots = async (scan) => {
      setBusy(true); setError('')
      try {
        const query = scan ? ('?scan=' + encodeURIComponent(scan)) : ''
        const value = await workspacePanelRequest('/roots' + query)
        setRoots(value); setActiveId(value.activeWorkspaceId || '')
        if (scan) setDiscovered(value)
      } catch (failure) { setError(failure.message) } finally { setBusy(false) }
    }
    useEffect(() => { void loadRoots('') }, [])
    const run = async (operation, message) => {
      setBusy(true); setError(''); setNotice(''); setDeleteNotice('')
      try { const value = await operation(); if (message) setNotice(message); return value }
      catch (failure) { setError(failure.message + (failure.partial ? '（PARTIAL：' + JSON.stringify(failure.partial) + '）' : '')); return null }
      finally { setBusy(false) }
    }
    const button = (text, onClick, extra = {}) => h('button', { type: 'button', className: 'juscite-home-button', disabled: busy, onClick, ...extra }, text)
    const field = (label, value, setValue, extra = {}) => h('label', { style: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 } }, label,
      h('input', { value, onChange: event => setValue(event.target.value), style: { font: 'inherit', padding: '6px 8px' }, ...extra }))
    const registered = roots?.registered || []
    const missing = roots?.missing || []
    const discoveredRows = discovered?.discovered || roots?.discovered || []
    const rowsOf = (title, rows, empty) => h('section', { 'aria-label': title, style: { marginTop: 10 } },
      h('h3', null, title),
      rows.length === 0 ? h('p', { className: 'juscite-home-muted' }, empty) : h('ul', null, rows.map((row, index) => h('li', { key: row.workspaceId + ':' + index, style: { marginBottom: 6 } },
        h('strong', null, row.label || row.name || row.workspaceId), ' · ', h('code', null, row.workspaceId), ' · ', row.root || row.path,
        row.status ? h('span', null, ' · ', row.status) : null,
        row.workspaceId && h('span', null,
          row.active ? h('span', null, '（当前）') : button('切换到此根', () => void run(async () => { await workspacePanelRequest('/roots/switch', { workspaceId: row.workspaceId }); await loadRoots('') }, '已切换活动工作区；线程与材料 ID 保留')),
          ' ', button('重定位', () => { setRelocateTarget(row.workspaceId); setRelocateNew(''); setRelocatePreview(null); setRelocateResult(null) }),
          row.active ? null : button('移除登记', () => void run(async () => { await workspacePanelRequest('/roots/remove', { workspaceId: row.workspaceId }); await loadRoots('') }, '已取消登记，未删除任何文件'))) ))))
    return h('section', { className: 'juscite-home-card', 'aria-label': '工作区与电子源', 'data-workspace-roots': '' },
      h('header', { className: 'juscite-home-row' }, h('h2', null, '工作区与电子源')),
      h('p', { className: 'juscite-home-muted' }, '多文件夹工作区：登记根、扫描发现、切换、重定位、失联检测、文件夹监视对账、硬删资格与电子数据扫描登记。切换只改活动根与范围，不改线程/材料 ID；移除登记不删除文件。'),
      error && h('p', { role: 'alert', className: 'juscite-home-error' }, error),
      notice && h('p', { role: 'status', className: 'juscite-home-muted' }, notice),
      h('div', { style: { display: 'grid', gap: 6, marginTop: 8 } },
        field('登记工作区根（绝对目录）', registerRoot, setRegisterRoot, { placeholder: '本机目录路径', 'aria-label': '登记工作区根' }),
        button('登记根', () => void run(async () => { await workspacePanelRequest('/roots/register', { root: registerRoot }); await loadRoots('') }, '已登记根（只写根注册表，0 数据库写入）')),
        field('扫描用户选择的根 / 文件', scanPath, setScanPath, { placeholder: '本机目录或文件路径', 'aria-label': '扫描根路径' }),
        button('扫描发现', () => void run(() => loadRoots(scanPath), '发现只读：点击才切换，未选择不改变当前案件/对话')),
      ),
      rowsOf('已登记', registered, '尚未登记任何工作区根'),
      rowsOf('失联', missing, '无失联根'),
      rowsOf('已发现', discoveredRows, '未发现工作区标记（workspace.json）'),
      discovered?.warnings?.length > 0 && h('section', { 'aria-label': '扫描告警' }, h('h3', null, '扫描告警（不可读/根外链接）'),
        h('ul', null, discovered.warnings.map((warning, index) => h('li', { key: index }, (warning.path || '') + '：' + (warning.message || warning.code || '不可读'))))),
      discovered?.candidates?.length > 0 && h('section', { 'aria-label': '导入候选' }, h('h3', null, '可导入候选（.iwe 不自动当工作区）'),
        h('ul', null, discovered.candidates.map((row, index) => h('li', { key: index }, row.path)))),

      relocateTarget && h('section', { 'aria-label': '重定位对话框', style: { marginTop: 12 } }, h('h3', null, '重定位：' + relocateTarget),
        field('新已存在目录', relocateNew, setRelocateNew, { placeholder: '新根绝对路径', 'aria-label': '重定位新目录' }),
        h('div', { style: { display: 'flex', gap: 6, marginTop: 4 } },
          button('预览匹配/歧义/丢失', () => void run(async () => {
            const preview = await workspacePanelRequest('/roots/relocate', { workspaceId: relocateTarget, newRoot: relocateNew })
            setRelocatePreview(preview); setRelocateResult(null)
          }, '预览完成；确认前不改根绑定')),
          relocatePreview && button('确认重定位提交', () => void run(async () => {
            try {
              const result = await workspacePanelRequest('/roots/relocate', { workspaceId: relocateTarget, newRoot: relocateNew, confirm: true })
              setRelocateResult(result); await loadRoots('')
            } catch (failure) {
              setRelocateResult({ ok: false, partial: failure.partial, error: failure.message })
            }
          }, '已提交重定位')),
          button('取消重定位', () => { setRelocateTarget(''); setRelocatePreview(null); setRelocateResult(null) })),
        relocatePreview && h('div', { 'aria-label': '重定位预览结果' },
          h('p', null, '精确匹配 ' + (relocatePreview.matches || []).length + ' · 同名歧义 ' + (relocatePreview.ambiguous || []).length + ' · 候选 ' + (relocatePreview.candidates || []).length + ' · 丢失 ' + (relocatePreview.missing || []).length),
          (relocatePreview.ambiguous || []).length > 0 && h('p', { role: 'alert' }, '同名歧义不自动认：' + relocatePreview.ambiguous.map(row => row.basename + '（' + (row.candidates || []).join('、') + '）').join('；')),
          (relocatePreview.missing || []).length > 0 && h('p', { role: 'alert' }, '丢失项不自动恢复：' + relocatePreview.missing.map(row => row.rel || row.path).join('、'))),
        relocateResult && h('p', { role: relocateResult.ok === false ? 'alert' : 'status', className: relocateResult.ok === false ? 'juscite-home-error' : 'juscite-home-muted' },
          relocateResult.ok === false ? ('重定位失败，已回滚原根/路径：' + relocateResult.error)
            : ('重定位完成：更新案件 ' + relocateResult.updatedCases + ' · 文件 ' + relocateResult.updatedFiles + ' · ID/引用不变' + (relocateResult.partial ? ' · PARTIAL 可重试：' + JSON.stringify(relocateResult.partial) : ''))),

      h('hr', null),
      h('h3', null, '文件夹监视与 ACK 对账'),
      field('已绑定根/案件目录', watchRoot, setWatchRoot, { placeholder: '监视目录绝对路径', 'aria-label': '监视目录' }),
      h('div', { style: { display: 'flex', gap: 6, marginTop: 4 } },
        button('启动监视（先对账）', () => void run(async () => { await workspacePanelRequest('/watch/start', { root: watchRoot }); await refreshEvents() }, '监视已启动：监听 add/change/unlink，2 秒防抖合并')),
        button('停止监视', () => void run(async () => { await workspacePanelRequest('/watch/stop', { root: watchRoot }); setWatchEvents([]) }, '已停止；不再采旧根')),
        button('刷新差异', () => void run(() => refreshEvents(), ''))),
      watchEvents.length === 0 ? h('p', { className: 'juscite-home-muted' }, '暂无差异事件') : h('ul', { 'aria-label': '监视差异列表' }, watchEvents.map(event => h('li', { key: event.seq },
        h('label', null, h('input', { type: 'checkbox', checked: !!ackedItems[event.fid + '|' + event.revision], disabled: event.acked,
          onChange: () => setAckedItems(previous => ({ ...previous, [event.fid + '|' + event.revision]: !previous[event.fid + '|' + event.revision] })) }),
          ' ' + event.change + ' · ' + event.path + ' · fid ' + event.fid + ' · revision ' + event.revision + (event.acked ? ' · 已确认' : ' · 未读') + (event.change === 'changed' ? ' · 旧 OCR/抽取任务已标 stale' : ''))))),
      watchEvents.length > 0 && button('ACK 勾选项', () => void run(async () => {
        const items = Object.entries(ackedItems).filter(([, checked]) => checked).map(([key]) => { const [fid, revision] = key.split('|'); return { fid, revision: Number(revision) } })
        await workspacePanelRequest('/watch/ack', { root: watchRoot, items })
        setAckedItems({}); await refreshEvents()
      }, 'ACK 只确认勾选的 FID/revision；后到变化保持未读')),

      h('hr', null),
      h('h3', null, '硬删除资格'),
      field('资源/材料 ID', resourceId, setResourceId, { placeholder: 'materialId 或资源 ID', 'aria-label': '硬删资源 ID' }),
      h('div', { style: { display: 'flex', gap: 6, marginTop: 4 } },
        button('检查六路引用', () => void run(async () => {
          const result = await workspacePanelRequest('/resources/hard-delete/check', { resourceId })
          setHardDeleteCheck(result)
        }, '')),
        hardDeleteCheck?.deletable && button('确认硬删', () => void run(async () => {
          try { await workspacePanelRequest('/resources/hard-delete', { resourceId, confirm: true }); setDeleteNotice('已硬删除无引用临时材料'); setHardDeleteCheck(null) }
          catch (failure) { setDeleteNotice(failure.message) }
        }, '')),
        button('移入回收（软删）', () => void run(async () => {
          try { const value = await workspacePanelRequest('/resources/recycle', { resourceId }); setDeleteNotice('已移入回收，原字节保留' + ((value.references || []).length ? '（引用 ' + value.references.length + ' 处）' : '')) }
          catch (failure) { setDeleteNotice(failure.message) }
        }, ''))),
      hardDeleteCheck && h('div', { 'aria-label': '硬删引用位置列表' },
        h('p', { role: hardDeleteCheck.deletable ? 'status' : 'alert' }, hardDeleteCheck.deletable ? '无引用：可硬删（仅无引用 pending 临时材料）' : '存在引用：只可移入回收，列出使用位置'),
        (hardDeleteCheck.references || []).map((ref, index) => h('button', { type: 'button', key: index, className: 'juscite-home-button', title: '使用位置', style: { marginRight: 6, marginBottom: 4 },
          onClick: () => setNotice('使用位置：' + ref.owner + '/' + ref.table + '#' + ref.id) }, ref.owner + '/' + ref.table + '#' + ref.id))),
      deleteNotice && h('p', { role: 'status', className: 'juscite-home-muted' }, deleteNotice),

      h('hr', null),
      h('h3', null, '电子数据目录扫描'),
      field('案件根目录', scanCaseRoot, setScanCaseRoot, { placeholder: '案件根目录绝对路径', 'aria-label': '电子源案件根目录' }),
      field('子目录（可选）', scanSubpath, setScanSubpath, { placeholder: '相对子目录', 'aria-label': '电子源子目录' }),
      button('扫描并登记', () => void run(async () => { setScanResult(await workspacePanelRequest('/electronic/scan', { caseRoot: scanCaseRoot, subpath: scanSubpath })) }, '扫描只读：原件 bytes 不变')),
      scanResult && h('section', { 'aria-label': '电子源扫描结果' },
        h('p', null, '共 ' + scanResult.counts.total + ' · 已解析 ' + scanResult.counts.parsed + ' · 不支持 ' + scanResult.counts.unsupported + ' · 失败 ' + scanResult.counts.failed),
        h('ul', null, (scanResult.sources || []).map(row =>
          h('li', { key: row.path, style: { opacity: row.parse === 'unsupported' ? 0.55 : 1 } },
            row.path + ' · ' + (row.format || '') + ' · ' + row.status + '/' + row.parse + (row.status === 'parsed' ? ' · ' + (row.rowCount ?? 0) + ' 行' : '') + (row.error ? ' · ' + row.error : ''))))))
    )

    async function refreshEvents() {
      if (!watchRoot) return
      const value = await workspacePanelRequest('/watch/events?since=0&root=' + encodeURIComponent(watchRoot))
      setWatchEvents(value.events || [])
    }
  }
  const p13WorkspaceUrl = 'juscite-workspace/'
  async function p13Request(path, body) { return homeRequest(p13WorkspaceUrl + path, body) }
  const usageReasonLabel = { price_unknown: '单价未知', currency_unknown: '汇率/币种未知', usage_unknown: '用量未知', usage_partial: '部分用量未知' }
  const fixedBillingLine = '金额为估算，以服务商账单为准；取消后已发出的请求仍可能计费'

  function UsageAnalyticsPanel({ onSelectThread } = {}) {
    const [data, setData] = useState(null), [occupancy, setOccupancy] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const load = useCallback(async () => {
      setBusy(true); setError('')
      try {
        const [analytics, occ] = await Promise.all([
          p13Request('usage/analytics'),
          p13Request('usage/task-occupancy').catch(failure => ({ ok: false, error: failure.message })),
        ])
        setData(analytics); setOccupancy(occ)
      } catch (failure) { setError(failure.message) } finally { setBusy(false) }
    }, [])
    useEffect(() => { void load() }, [load])
    const openThread = threadId => {
      if (!threadId) return
      if (typeof onSelectThread === 'function') onSelectThread(threadId)
      else window.dispatchEvent(new CustomEvent('juscite:open-thread', { detail: { threadId } }))
    }
    const money = estimated => (estimated && estimated.byCurrency && estimated.byCurrency.length
      ? estimated.byCurrency.map(row => row.amount + ' ' + row.currency).join(' · ')
      : '无可累加的已定价调用（未计入项单列，不显示 0 元合计）')
    const table = (title, rows, keyField) => h('div', { 'data-usage-group': title }, h('h4', null, title),
      h('table', null,
        h('thead', null, h('tr', null, [keyField, '调用', '输入', '输出', 'cacheRead 单列', '合计（不含 cacheRead）', '未计入'].map(label => h('th', { key: label }, label)))),
        h('tbody', null, (rows || []).map((row, index) => h('tr', { key: String(row[keyField] ?? index) },
          h('td', null, String(row[keyField] ?? '')), h('td', null, row.modelCalls), h('td', null, row.inputTokens),
          h('td', null, row.outputTokens), h('td', null, row.cacheReadTokens), h('td', null, row.totalTokens),
          h('td', null, row.unknownCount))))))
    return h('section', { 'data-usage-analytics': '', style: { marginTop: 24, padding: 20, border: '1px solid var(--ds-border)', borderRadius: 8 } },
      h('h2', { style: { fontSize: 20, fontWeight: 600 } }, '用量'),
      h('p', { 'data-billing-note': 'fixed' }, fixedBillingLine),
      h('button', { type: 'button', style: control, disabled: busy, onClick: () => void load() }, busy ? '正在刷新…' : '刷新用量'),
      error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error),
      data && h(React.Fragment, null,
        h('div', { 'data-usage-estimated': '', style: { marginTop: 12 } }, h('strong', null, '估算合计：'), money(data.estimatedTotal),
          data.estimatedTotal?.mixedCurrency ? '（多币种分列，不合并）' : ''),
        h('div', { 'data-usage-unknown': '', style: { marginTop: 12 } }, h('strong', null, '未计入（' + (data.unknownCount ?? 0) + '）：'),
          (data.unknownItems || []).length === 0 ? '无' : h('ul', null, data.unknownItems.map((item, index) => h('li', { key: (item.key || '') + index },
            (item.model || '未知模型') + ' · ' + (usageReasonLabel[item.reason] || item.reason) + '（不显示为 0）')))),
        h('p', { style: { color: 'var(--ds-text-muted)' } }, data.billingNote || ''),
        h('div', { 'data-usage-trends': '' }, table('按日', data.groups?.day, 'date'), table('按模型', data.groups?.model, 'model'), table('按任务', data.groups?.task, 'purpose')),
        h('div', { 'data-usage-top-tasks': '' }, h('h4', null, 'Top 任务'),
          h('ul', null, (data.groups?.task || []).slice().sort((a, b) => b.modelCalls - a.modelCalls).map(row => h('li', { key: row.purpose },
            h('button', { type: 'button', style: control, onClick: () => openThread(row.threadIds?.[0]) }, '打开真实会话：' + row.purpose + ' · ' + row.modelCalls + ' 次')))))),
      occupancy && occupancy.ok && h('div', { 'data-usage-occupancy': '' }, h('h4', null, '任务占用条（回合 / 视频 / 解析 / 索引）'),
        h('ul', null, (occupancy.owners || []).map(row => h('li', { key: row.owner }, row.owner + ' · ' + row.status + ' · ' + row.count + (row.recovery ? ' · 恢复：' + row.recovery : '')))))
    )
  }

  function ModelRolesPanel() {
    const [state, setState] = useState(null), [roles, setRoles] = useState({}), [notice, setNotice] = useState(''), [error, setError] = useState('')
    const load = useCallback(async () => {
      try { const value = await p13Request('model-roles'); setState(value); setRoles(value.roles || {}); setError('') }
      catch (failure) { setError(failure.message) }
    }, [])
    useEffect(() => { void load() }, [load])
    const rolesList = [['agent', '智能体'], ['vision', '视觉扫描'], ['materialAnalysis', '材料分析']]
    const models = state?.models || []
    const levels = state?.thinkingLevels || ['off', 'low', 'high', 'max']
    const setRole = (role, patch) => setRoles(previous => ({ ...previous, [role]: { modelId: null, thinkingLevel: null, ...(previous?.[role] || {}), ...patch } }))
    const save = async () => {
      try {
        const value = await p13Request('model-roles', { roles })
        setState(previous => ({ ...previous, roles: value.roles }))
        setNotice('角色配置已保存（只存 workspace 配置域，不含密钥）')
      } catch (failure) { setError(failure.message) }
    }
    return h('section', { 'data-model-roles': '', style: { marginTop: 24, padding: 20, border: '1px solid var(--ds-border)', borderRadius: 8 } },
      h('h2', { style: { fontSize: 20, fontWeight: 600 } }, '模型角色'),
      h('p', { style: { color: 'var(--ds-text-muted)' } }, '三个角色分别选择模型目录 ID 与思考档位（off/low/high/max）；未设沿当前所选模型；不支持的档位不可调并以 thinking_unsupported 具名报错。'),
      error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error),
      notice && h('p', { role: 'status' }, notice),
      rolesList.map(([role, label]) => {
        const current = roles?.[role] || {}
        return h('div', { key: role, style: { marginTop: 12, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
          h('strong', null, label),
          h('select', { 'aria-label': label + ' 模型', style: control, value: current.modelId || '', onChange: event => setRole(role, { modelId: event.target.value || null }) },
            h('option', { value: '' }, '未设（沿当前所选模型）'),
            models.map((model, index) => h('option', { key: index, value: model.modelID }, (model.providerID ? model.providerID + '/' : '') + model.modelID))),
          h('select', { 'aria-label': label + ' 思考档位', style: control, value: current.thinkingLevel || '', onChange: event => setRole(role, { thinkingLevel: event.target.value || null }) },
            h('option', { value: '' }, '缺省（off）'),
            levels.map(level => h('option', { key: level, value: level }, level))))
      }),
      h('div', { style: { marginTop: 12 } },
        h('button', { type: 'button', style: control, onClick: () => void load() }, '刷新模型目录'),
        h('button', { type: 'button', style: { ...control, marginLeft: 8 }, onClick: () => void save() }, '保存角色配置')))
  }

  function ProviderManagementPanel() {
    const [data, setData] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState('')
    const [form, setForm] = useState({ label: '', baseUrl: '' })
    const load = useCallback(async () => {
      try { setData(await p13Request('providers')); setError('') } catch (failure) { setError(failure.message) }
    }, [])
    useEffect(() => { void load() }, [load])
    const act = async body => {
      try {
        const value = await p13Request('providers', body)
        setNotice('已处理：' + body.action + (value.error ? '（' + value.error + '）' : '')); setError(''); await load()
      } catch (failure) { setError(failure.message) }
    }
    const providers = [...(data?.added || []), ...(data?.custom || [])]
    return h('section', { 'data-provider-management': '', style: { marginTop: 24, padding: 20, border: '1px solid var(--ds-border)', borderRadius: 8 } },
      h('h2', { style: { fontSize: 20, fontWeight: 600 } }, '服务商'),
      h('p', { style: { color: 'var(--ds-text-muted)' } }, '服务商管理：添加/改名/启用停用/模型启停/默认/刷新来源/恢复来源。登录/取消/登出按钮与挑战文本不在此区（归「连接器与模型凭据」区块）。'),
      error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error),
      notice && h('p', { role: 'status' }, notice),
      data && h(React.Fragment, null,
        h('p', null, '默认服务商：' + (data.defaultProviderId || '未设')),
        providers.length === 0 ? h('p', null, '尚未登记服务商（或 settings-book 读面不可用）。') : h('ul', null, providers.map(row => h('li', { key: row.id },
          (row.label || row.id) + ' · ' + row.baseUrl + ' · ' + (row.enabled === false ? '已禁用' : '启用'),
          ' ' + h('button', { type: 'button', style: control, onClick: () => void act({ action: row.enabled === false ? 'enable' : 'disable', providerId: row.id }) }, row.enabled === false ? '启用' : '停用'),
          ' ' + h('button', { type: 'button', style: control, onClick: () => void act({ action: 'default', providerId: row.id }) }, '设为默认'),
          ' ' + h('button', { type: 'button', style: control, onClick: () => void act({ action: 'sync', providerId: row.id }) }, '刷新来源'),
          ' ' + h('button', { type: 'button', style: control, onClick: () => void act({ action: 'restore', providerId: row.id }) }, '恢复来源'),
          ' ' + h('button', { type: 'button', style: control, onClick: () => void act({ action: 'remove', providerId: row.id }) }, '移除'),
          Object.entries(data.models?.[row.id]?.models || {}).map(([modelId, model]) => h('div', { key: modelId, style: { marginLeft: 12 } },
            modelId + ' · ' + (model.enabled === false ? '模型停用' : '模型启用'),
            ' ' + h('button', { type: 'button', style: control, onClick: () => void act({ action: model.enabled === false ? 'modelEnable' : 'modelDisable', providerId: row.id, modelId }) }, model.enabled === false ? '启用模型' : '停用模型'),
            Object.keys(model.manual || {}).length ? ' · 手改参数（来源刷新不覆盖）' : '')),
          h('form', { key: 'rename-' + row.id, onSubmit: event => { event.preventDefault(); const value = event.currentTarget.elements.label.value; if (value.trim()) void act({ action: 'rename', providerId: row.id, label: value }) } },
            h('input', { name: 'label', placeholder: '新名称', style: control }), h('button', { type: 'submit', style: control }, '改名')))))),
      h('form', { 'aria-label': '添加服务商', style: { marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }, onSubmit: event => { event.preventDefault(); void act({ action: 'add', label: form.label, baseUrl: form.baseUrl }) } },
        h('input', { 'aria-label': '服务商名称', placeholder: '服务商名称', style: control, value: form.label, onChange: event => setForm({ ...form, label: event.target.value }) }),
        h('input', { 'aria-label': '服务商 Base URL', placeholder: 'https://…', style: control, value: form.baseUrl, onChange: event => setForm({ ...form, baseUrl: event.target.value }) }),
        h('button', { type: 'submit', style: control }, '添加服务商')),
      h('button', { type: 'button', style: { ...control, marginTop: 8 }, onClick: () => void load() }, '刷新服务商'))
  }

  function ServiceStatusPanel() {
    const [cached, setCached] = useState(null), [month, setMonth] = useState(null), [ocr, setOcr] = useState(null), [readiness, setReadiness] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState('')
    const load = useCallback(async () => {
      const settled = await Promise.allSettled([
        p13Request('provider-status/cached'), p13Request('provider-status/month'), p13Request('provider-status/ocr'), p13Request('readiness'),
      ])
      const val = index => settled[index].status === 'fulfilled' ? settled[index].value : { ok: false, error: settled[index].reason?.message || 'unavailable' }
      setCached(val(0)); setMonth(val(1)); setOcr(val(2)); setReadiness(val(3))
      setError(settled.every(item => item.status === 'rejected') ? '服务状态读取失败' : '')
    }, [])
    useEffect(() => { void load() }, [load])
    const refreshBalance = async () => {
      try {
        setNotice('')
        const value = await p13Request('provider-status/refresh', {})
        setCached(value)
        setNotice(value.refresh_error ? '刷新失败，保留旧值：' + (value.refresh_error.message || value.refresh_error.code) : '余额已刷新')
        await load()
      } catch (failure) { setError(failure.message) }
    }
    const verify = async engine => {
      try { setNotice(''); const value = await p13Request('provider-status/ocr/verify', { engine }); setNotice(engine + ' 探针：' + value.state); await load() }
      catch (failure) { setError(failure.message) }
    }
    const stateLabel = state => ({ authenticated: '已认证', auth_denied: '认证被拒', unknown: '未知（未绿）', unavailable: '不可用/未配置' }[state] || state)
    return h('section', { 'data-service-status': '', style: { marginTop: 24, padding: 20, border: '1px solid var(--ds-border)', borderRadius: 8 } },
      h('h2', { style: { fontSize: 20, fontWeight: 600 } }, '服务状态'),
      h('p', { style: { color: 'var(--ds-text-muted)' } }, '手动刷新：探针只验证连通与凭据、不携带案件数据、不声明生成质量或 strict 支持；元典积分只来自真实 MCP 回执。'),
      error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error),
      notice && h('p', { role: 'status' }, notice),
      h('div', { 'data-status-balance': '' }, h('h4', null, '元典余额 / 积分快照'),
        cached && cached.ok && cached.pointBalance !== undefined
          ? h('p', null, '积分：' + cached.pointBalance + ' · 计数：' + (cached.countUnknown || cached.count === null ? '未知' : cached.count)
            + (cached.stale ? ' · 旧值（刷新错误：' + (cached.refresh_error?.message || cached.refresh_error?.code || 'error') + '）' : '')
            + (cached.delta ? ' · 差额 ' + cached.delta + '（' + cached.deltaKind + '）' : ''))
          : h('p', null, '尚无余额快照：' + (cached?.error || cached?.errorCode || '未刷新')),
        h('button', { type: 'button', style: control, onClick: () => void refreshBalance() }, '刷新余额（手动）'),
        month?.ok && h('div', { 'data-status-month': '' }, h('h4', null, '月度差额'),
          (month.months || []).length === 0 ? h('p', null, '本月暂无快照') : h('ul', null, month.months.map(row => h('li', { key: row.month },
            row.month + ' · 快照 ' + row.snapshots + ' · 差额 ' + (row.delta ?? '—') + ' · 上升 ' + row.increases + ' / 下降 ' + row.decreases + ' / 重置 ' + row.resets + ' · 费用 ' + row.cost))),
          h('p', { style: { color: 'var(--ds-text-muted)' } }, month.note || ''))),
      h('div', { 'data-status-ocr': '' }, h('h4', null, 'OCR 服务探针'),
        Object.entries(ocr?.probes || {}).length === 0 ? h('p', null, '尚无探针结果（请在点击后验证）')
          : h('ul', null, Object.entries(ocr.probes).map(([engine, row]) => h('li', { key: engine }, engine + ' · ' + stateLabel(row.state) + (row.code ? ' · ' + row.code : '')))),
        ['user-endpoint', 'mineru', 'paddle-vl'].map(engine => h('button', { key: engine, type: 'button', style: { ...control, marginRight: 8 }, onClick: () => void verify(engine) }, '验证 ' + engine)),
        ocr?.modelList && h('p', { style: { color: 'var(--ds-text-muted)' } }, ocr.modelList.note || '')),
      h('div', { 'data-status-readiness': '' }, h('h4', null, '就绪分组（docs / knowledge / 法库 / video / 模型）'),
        readiness && h(React.Fragment, null,
          h('p', null, '整体：' + readiness.state + (readiness.degraded ? '（degraded，其余工作区仍可用）' : '')),
          h('ul', null, (readiness.groups || []).map(group => h('li', { key: group.owner }, group.owner + ' · ' + group.state + (group.recovery ? ' · 恢复：' + group.recovery : '')))))),
      h('button', { type: 'button', style: control, onClick: () => void load() }, '手动刷新状态'))
  }

  function UsageQuotaPanel() {
    const [data, setData] = useState(null), [error, setError] = useState('')
    const load = useCallback(async () => { try { setData(await p13Request('usage/summary')); setError('') } catch (failure) { setError(failure.message) } }, [])
    useEffect(() => { void load() }, [load])
    const value = row => row === 'UNKNOWN' ? 'UNKNOWN（未报 0）' : row
    const docs = data?.docs, cases = data?.cases
    return h('section', { 'data-usage-quota': '', style: { marginTop: 24, padding: 20, border: '1px solid var(--ds-border)', borderRadius: 8 } },
      h('h2', { style: { fontSize: 20, fontWeight: 600 } }, '用量配额'),
      h('p', { style: { color: 'var(--ds-text-muted)' } }, '只汇总各 owner 现有事实计数，不扫私密正文、不复制业务数据；默认不引入购买配额。'),
      error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error),
      h('button', { type: 'button', style: control, onClick: () => void load() }, '刷新配额统计'),
      docs && h('div', null, h('h4', null, '文书 / 模板 / 原件 / 派生'),
        docs.state === 'UNKNOWN' ? h('p', null, 'UNKNOWN（未报 0）：' + (docs.reason || '')) : h('ul', null,
          h('li', null, '模板：' + (docs.templates?.count ?? 0) + ' 个 · ' + (docs.templates?.bytes ?? 0) + ' 字节（' + (docs.templates?.note || '') + '）'),
          h('li', null, '原件：' + (docs.originals?.count ?? 0) + ' 个 · ' + (docs.originals?.bytes ?? 0) + ' 字节'),
          h('li', null, '派生：' + (docs.derived?.count ?? 0) + ' 个 · ' + (docs.derived?.bytes ?? 0) + ' 字节'))),
      cases && h('div', null, h('h4', null, '案件邮件发送计数'),
        cases.state === 'UNKNOWN' ? h('p', null, 'UNKNOWN（未报 0）：' + (cases.reason || '')) : h('p', null,
          '发送成功 ' + value(cases.sent) + ' · 部分 ' + value(cases.partial) + ' · unknown ' + value(cases.unknown) + ' · 失败 ' + value(cases.failed)),
        h('p', { style: { color: 'var(--ds-text-muted)' } }, cases.note || '')),
      data?.quotaNote && h('p', { style: { color: 'var(--ds-text-muted)' } }, data.quotaNote))
  }

  /* ── P11-W06 派生成品栏 + 研究稿保存三态（A1164/A0804）：来源与派生成品 ID、只读/
   * 可写徽标、当前版本、编辑目标与另存许可；打开走现 docs-writing 原件编辑（不新增
   * 页面）；409 冲突两键「重读/另存副本」；source copy 必须用户显式点击；归档只对
   * 派生成品；研究稿保存状态显示「已存为文书 reportDocId / 冲突保稿 / 保存失败重试」三态真实值。── */
  export function derivedWorkspaceStatusView(result) {
    if (!result) return { state: 'idle', label: '尚未保存为文书', reportDocId: '', latestRevision: null, retryable: false, error: '' }
    if (result.conflict) return { state: 'conflict', label: '冲突保稿', reportDocId: result.reportDocId || '', latestRevision: result.latestRevision ?? null, retryable: false, error: result.error || '' }
    if (result.saved === true || result.status === 'saved') return { state: 'saved', label: '已存为文书 ' + String(result.reportDocId || ''), reportDocId: result.reportDocId || '', latestRevision: result.revision ?? null, retryable: false, error: '' }
    if (result.partial === true || result.status === 'partial') return { state: 'partial', label: '保存失败重试', reportDocId: result.reportDocId || '', latestRevision: null, retryable: true, error: result.error || '' }
    if (result.status === 'cancelled') return { state: 'cancelled', label: '已取消，保草稿', reportDocId: '', latestRevision: null, retryable: false, error: '' }
    return { state: 'draft', label: '草稿待核', reportDocId: result.reportDocId || '', latestRevision: null, retryable: false, error: result.error || '' }
  }

  export function DerivedWorkspacePanel({ caseId = '', threadId = '', onNavigateApplication, request = homeRequest, initialDelivery = null } = {}) {
    const [data, setData] = useState(null)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const [conflict, setConflict] = useState(null)
    const [delivery, setDelivery] = useState(initialDelivery)
    const [lastDelivery, setLastDelivery] = useState(null)
    const [draftTitle, setDraftTitle] = useState('研究报告')
    const [draftContent, setDraftContent] = useState('')
    const [jobId] = useState(() => 'ui-research-' + Date.now())
    const scopeQuery = threadId ? '?threadId=' + encodeURIComponent(threadId) : (caseId ? '?caseId=' + encodeURIComponent(caseId) : '')
    const load = useCallback(async () => {
      if (!scopeQuery) { setData(null); return null }
      try {
        const value = await request('juscite-workspace/derived-workspace/list' + scopeQuery)
        setData(value); setError('')
        return value
      } catch (failure) { setError(failure.message); return null }
    }, [scopeQuery, request])
    useEffect(() => { void load() }, [load])
    const act = async (path, body) => {
      setBusy(true); setConflict(null); setError('')
      try { const value = await request('juscite-workspace/derived-workspace/' + path, body); await load(); return value }
      catch (failure) {
        const payload = failure.payload || {}
        if (failure.code === 'document_revision_conflict' || payload.revision !== undefined || /已有新版本/.test(String(failure.message || ''))) {
          setConflict({ message: failure.message, latestRevision: payload.revision ?? null, copy: body?.documentId ? { threadId, sourceDocumentId: body.documentId } : null })
        } else setError(failure.message)
        return null
      } finally { setBusy(false) }
    }
    const saveDraft = async (body) => {
      setBusy(true); setConflict(null); setError('')
      try {
        const result = await request('juscite-workspace/derived-workspace/deliver', body)
        setDelivery(result); setLastDelivery(body)
        if (result.conflict) setConflict({ message: result.error || '冲突保稿', latestRevision: result.latestRevision ?? null, copy: result.reportDocId ? { threadId, sourceDocumentId: result.reportDocId, title: String(body.title || '研究报告') + '（另存副本）' } : null })
        return result
      } catch (failure) {
        const result = { ok: false, partial: true, status: 'partial', error: failure.message, draft: String(body.content || ''), reportDocId: '' }
        setDelivery(result); setLastDelivery(body); setError(failure.message)
        return result
      } finally { setBusy(false) }
    }
    const view = derivedWorkspaceStatusView(delivery)
    const openDocument = item => {
      const target = { id: crypto.randomUUID(), kind: 'draft', payload: { docId: item.document_id, revision: item.revision } }
      if (!onNavigateApplication?.('docs-writing', { caseId: data?.scope?.case_id || caseId }, target)) setError('文书编辑器入口不可用')
    }
    return h('section', { className: 'juscite-derived-workspace', 'data-derived-workspace': '', style: { marginTop: 12, padding: 14, border: '1px solid var(--ds-border)', borderRadius: 8 } },
      h('h3', null, '派生成品'),
      h('p', { className: 'juscite-home-muted' }, '材料与派生成品都存现 docs 文书库：来源原件只读、派生物可写；打开走现文书编辑器（不新增页面）。'),
      error && h('p', { role: 'alert', className: 'juscite-home-error' }, error),
      data && h('p', { 'data-derived-editing-target': data.editing_document_id || '' }, '编辑目标：' + (data.editing_document_id || '未限定') + ' · 另存许可：' + (data.allow_new_workspace_file ? '已允许' : '未允许')),
      data ? (data.items?.length ? h('ul', { 'data-derived-items': data.items.length }, data.items.map(item => h('li', { key: item.document_id, 'data-derived-item': item.document_id, 'data-derived-writable': item.writable ? 'true' : 'false' },
        h('strong', null, item.title || item.document_id), ' · ID ' + item.document_id, ' · 版本 r' + item.revision,
        ' ', h('span', { 'data-derived-badge': item.writable ? 'writable' : 'readonly' }, item.writable ? '可写' : '只读'),
        item.source_id ? ' · 来源 ' + item.source_id : '',
        item.editing_target ? ' · 当前编辑目标' : '',
        ' ',
        h('button', { type: 'button', disabled: busy, onClick: () => openDocument(item) }, '打开'),
        item.writable
          ? h(React.Fragment, null,
            h('button', { type: 'button', disabled: busy || !threadId, onClick: () => void act('edit-target', { threadId, editingDocumentId: item.document_id, allowNewWorkspaceFile: false }) }, '设为编辑目标'),
            h('button', { type: 'button', disabled: busy || !threadId, onClick: () => void act('archive', { threadId, documentId: item.document_id }) }, '归档'))
          : h('button', { type: 'button', disabled: busy || !threadId, onClick: () => void act('copy', { threadId, sourceDocumentId: item.document_id, title: item.title + '（派生稿）' }) }, '复制为派生稿')))) : h('p', null, '当前工作区暂无材料或派生成品。')) : h('p', null, '未绑定会话/案件范围。'),
      data && h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        h('button', { type: 'button', disabled: busy || !threadId, onClick: () => void act('edit-target', { threadId, editingDocumentId: data.editing_document_id || '', allowNewWorkspaceFile: true }) }, '允许另存新副本'),
        h('button', { type: 'button', disabled: busy || !threadId, onClick: () => void act('edit-target', { threadId, editingDocumentId: '', allowNewWorkspaceFile: false }) }, '解除编辑目标')),
      conflict && h('div', { role: 'alert', 'data-derived-conflict': '409' },
        h('p', null, (conflict.message || '文书已有新版本') + (conflict.latestRevision ? '（最新版本 r' + conflict.latestRevision + '）' : '')),
        h('button', { type: 'button', disabled: busy, onClick: () => { setConflict(null); void load() } }, '重读'),
        conflict.copy && h('button', { type: 'button', disabled: busy, onClick: () => void act('copy', conflict.copy) }, '另存副本')),
      h('div', { 'data-research-delivery': view.state, style: { marginTop: 10 } },
        h('h4', null, '研究稿保存状态'),
        h('p', { role: 'status' }, view.label + (view.error ? '：' + view.error : '')),
        h('label', null, '研究稿标题', h('input', { value: draftTitle, onChange: event => setDraftTitle(event.target.value) })),
        h('label', null, '研究稿正文', h('textarea', { rows: 3, value: draftContent, onChange: event => setDraftContent(event.target.value) })),
        h('button', { type: 'button', disabled: busy || !draftContent.trim(), onClick: () => void saveDraft({ jobId, title: draftTitle, content: draftContent, caseId: data?.scope?.case_id || caseId, message: '保存为文件' }) }, '保存研究稿到文书'),
        view.retryable && h('button', { type: 'button', disabled: busy, onClick: () => lastDelivery && void saveDraft(lastDelivery) }, '重试')))
  }

  const plugin = { name: 'juscite-workspace-client', inject: ['slots'], apply(host) {
    const slots=[]
    const ctx={effect:host.effect.bind(host),slots:{register:(decl,fn)=>{
      const result=host.slots.register(decl,fn)
      slots.push(decl.label||decl.key||decl.id)
      return result
    }}}
    ctx.slots.register({name:'sidebar.pages',key:'workspace-quote',id:'workspace-quote',scope:'application',category:'materials',label:'核对选区',order:8},
      props=>h(QuotePage,{...props,request:homeRequest}))
    registerVideoPage(ctx)
    ctx.slots.register({name:'sidebar.pages',key:'workspace-task-file',id:'workspace-task-file',scope:'application',category:'materials',label:'材料定位',order:8},props=>h(TaskFile,props))
    registerResearchPage(ctx,{LawReviewPanel,ProvisionalStream})
    ctx.slots.register({name:'conversation.input.activity',id:'juscite-workspace-composer',scope:'session',order:1},
      props => (props.draftKey||props.threadId) && props.getText ? h(ComposerActivity,{...props,threadId:props.draftKey||props.threadId,key:props.draftKey||props.threadId,call:composerRequest}) : null)
    /* ── P01-W05（A0589）：帮助区社区条目——用户点击才请求 /community；
       enabled:false 显示未配置；故障只影响本动作并给重试，不影响案件/文书区。── */
    function CommunityEntry() {
      const [state, setState] = useState(null)
      const load = () => {
        setState({ status: 'loading' })
        homeRequest('juscite-workspace/community').then(value => {
          if (value && value.enabled === true) setState({ status: 'ready', title: value.title, imageDataUrl: value.imageDataUrl })
          else setState({ status: 'disabled' })
        }, error => setState({ status: 'error', message: error.message || String(error) }))
      }
      return h('section', { 'data-workspace-community': '', className: 'juscite-backup-card' },
        h('h2', null, '社区'),
        (state === null || state.status === 'idle') && h('p', null, '按需加载社区信息；不点击不发起任何网络请求。'),
        state?.status === 'loading' && h('p', null, '正在读取社区信息…'),
        state?.status === 'disabled' && h('p', null, '社区未配置。'),
        state?.status === 'ready' && h(React.Fragment, null,
          h('p', null, state.title || '产品社区'),
          h('img', { src: state.imageDataUrl, alt: '社区二维码', style: { maxWidth: 240 } })),
        state?.status === 'error' && h('p', { role: 'alert' }, '社区信息加载失败：' + state.message),
        (state === null || state.status === 'idle' || state.status === 'error') && h('button', { type: 'button', className: 'juscite-backup-button', onClick: load }, state?.status === 'error' ? '重试加载社区信息' : '加载社区信息'))
    }
    /* P12-W13（A0417/A0487/A0525/A0541）：统一收件箱与批量入卷页签（调既有 6 条 /inbox* 路由）。 */
    function renderDocumentName(template, ctx = {}) {
      const orig = String(ctx.origName || '未命名')
      const dot = orig.lastIndexOf('.')
      const ext = dot > 0 ? orig.slice(dot) : ''
      const stem = dot > 0 ? orig.slice(0, dot) : orig
      const raw = String(template || '').trim()
      if (!raw) return orig
      const dict = { caseId: ctx.caseId || '', origName: orig, stem, ext, date: ctx.date || '', party: ctx.party || '', direction: ctx.direction || '', keywords: ctx.keywords || '' }
      return raw.replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, k) => (dict[k] ? String(dict[k]).trim() : `{${k}}`))
    }
    function InboxPage() {
      const [items, setItems] = useState([])
      const [sources, setSources] = useState([])
      const [tab, setTab] = useState('all')
      const [selected, setSelected] = useState(null)
      const [checkedIds, setCheckedIds] = useState({})
      const [watchDir, setWatchDir] = useState('')
      const [splitRoot, setSplitRoot] = useState('')
      const [splitPlan, setSplitPlan] = useState(null)
      const [caseId, setCaseId] = useState('')
      const [folder, setFolder] = useState('')
      const [template, setTemplate] = useState('{origName}')
      const [metadata, setMetadata] = useState({ date: '', party: '', direction: '', keywords: '' })
      const [namingPreview, setNamingPreview] = useState(null)
      const [batch, setBatch] = useState(null)
      const [msg, setMsg] = useState('')
      const previewNaming = (targetItem) => homeRequest('juscite-docs/naming/render', 'POST', { pattern: template, originalName: targetItem?.origName || '', fields: { caseId, ...metadata } }).then(v => setNamingPreview(v)).catch(e => setMsg(e.message || String(e)))
      const refresh = () => homeRequest('juscite-workspace/inbox').then(v => {
        setItems(Array.isArray(v?.items) ? v.items : [])
        setSources(Array.isArray(v?.sources) ? v.sources : [])
      }).catch(e => setMsg(e.message || String(e)))
      useEffect(() => { refresh() }, [])
      const doScan = () => homeRequest('juscite-workspace/inbox/scan', 'POST', { dir: watchDir }).then(v => {
        setMsg(`扫描完成：新增 ${v.added?.length || 0}，未稳定 ${v.unstable?.length || 0}，缺失 ${v.missing?.length || 0}`)
        refresh()
      }).catch(e => setMsg(e.message || String(e)))
      const doAssign = (id) => homeRequest('juscite-workspace/inbox/assign', 'POST', { id, caseId, folder, template, metadata }).then(v => {
        setMsg(`指派成功：${v.documentId} r${v.revision}`)
        refresh()
      }).catch(e => setMsg(e.message || String(e)))
      const doBatch = (ids) => homeRequest('juscite-workspace/inbox/batch', 'POST', { ids, defaults: { caseId, folder, template, metadata } }).then(v => {
        setBatch(v)
        refresh()
      }).catch(e => setMsg(e.message || String(e)))
      const doPlanSplit = () => homeRequest('juscite-workspace/inbox/plan-split', 'POST', { root: splitRoot }).then(v => {
        setSplitPlan(v)
      }).catch(e => setMsg(e.message || String(e)))
      const filtered = tab === 'all' ? items : items.filter(it => it.sourceKind === tab)
      const selectedIds = Object.keys(checkedIds).filter(k => checkedIds[k])
      return h('section', { 'data-workspace-inbox': '', className: 'juscite-backup-card' },
        h('h2', null, '收件箱与批量入卷'),
        msg && h('p', { role: 'status' }, msg),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
          [['all', '全部来源'], ['imap', '邮件账号'], ['watch_dir', '观察目录'], ['manual', '手动上传'], ['court_inbox', '法院来源']].map(([k, label]) =>
            h('button', { key: k, type: 'button', className: 'juscite-backup-button', onClick: () => setTab(k), 'aria-pressed': tab === k }, label))),
        h('p', { style: { fontSize: 12 } }, `已登记来源：${sources.length}（法院在线适配器未接入时不会显示同步成功）`),
        h('div', { style: { display: 'flex', gap: 8, marginBottom: 8 } },
          h('input', { style: control, placeholder: '观察目录路径', value: watchDir, onChange: e => setWatchDir(e.target.value) }),
          h('button', { type: 'button', className: 'juscite-backup-button', onClick: doScan }, '扫描一次'),
          h('input', { style: control, placeholder: '多案拆分目录', value: splitRoot, onChange: e => setSplitRoot(e.target.value) }),
          h('button', { type: 'button', className: 'juscite-backup-button', onClick: doPlanSplit }, '预览拆分预案')),
        h('ul', null, filtered.map(it => h('li', { key: it.itemID },
          h('input', { type: 'checkbox', checked: !!checkedIds[it.itemID], onChange: e => setCheckedIds(prev => ({ ...prev, [it.itemID]: e.target.checked })) }),
          ' ', `[${it.sourceKind}] ${it.origName} (${it.status}) `,
          h('button', { type: 'button', onClick: () => homeRequest(`juscite-workspace/inbox/item?id=${encodeURIComponent(it.itemID)}`).then(v => setSelected(v.item)).catch(e => setMsg(e.message)) }, '预览'),
          ' ', h('button', { type: 'button', onClick: () => doAssign(it.itemID) }, '指派'))))),
        selected && h('div', { 'data-inbox-preview': '', style: { border: '1px solid var(--ds-border)', padding: 8, marginTop: 8 } },
          h('strong', null, `预览：${selected.origName}`),
          h('pre', { style: { whiteSpace: 'pre-wrap' } }, selected.bodyFull || selected.docText || '(无文本)'),
          selected.reviewHint && h('p', null, selected.reviewHint)),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 } },
          h('input', { style: control, placeholder: '目标案件 ID', value: caseId, onChange: e => setCaseId(e.target.value) }),
          h('input', { style: control, placeholder: '目标文件夹', value: folder, onChange: e => setFolder(e.target.value) }),
          h('input', { style: control, placeholder: '命名模板如 {date}_{origName}', value: template, onChange: e => setTemplate(e.target.value) }),
          h('input', { style: control, placeholder: '日期', value: metadata.date, onChange: e => setMetadata(m => ({ ...m, date: e.target.value })) }),
          h('input', { style: control, placeholder: '来往主体', value: metadata.party, onChange: e => setMetadata(m => ({ ...m, party: e.target.value })) }),
          h('button', { type: 'button', className: 'juscite-backup-button', disabled: !selectedIds.length, onClick: () => doBatch(selectedIds) }, `批量入卷 (${selectedIds.length})`),
          h('button', { type: 'button', className: 'juscite-backup-button', onClick: () => previewNaming(selected) }, '命名预览（docs）')),
        (selected || namingPreview) && h('p', { style: { fontSize: 12 } }, `命名预览：${namingPreview?.newName || renderDocumentName(template, { caseId, origName: selected?.origName, ...metadata })}${namingPreview?.missing?.length ? `（缺失：${namingPreview.missing.join(', ')}）` : ''}`),
        batch && h('div', { 'data-inbox-batch': '', style: { marginTop: 8 } },
          h('p', null, `批次 ${batch.batchId}：成功 ${batch.succeeded} / partial ${batch.partial} / 失败 ${batch.failed} / 待处理 ${batch.pending}（总计 ${batch.total}）`),
          batch.items?.filter(x => x.status !== 'succeeded').map(x => h('div', { key: x.itemID },
            `${x.itemID}: ${x.status} ${x.error} `,
            h('button', { type: 'button', onClick: () => doBatch([x.itemID]) }, '重试单项')))),
        splitPlan && h('div', { 'data-inbox-split-plan': '', style: { border: '1px solid var(--ds-border)', padding: 8, marginTop: 8 } },
          h('strong', null, `拆分预案（${splitPlan.multi ? '多案' : '单案'}，候选 ${splitPlan.cases?.length || 0}）`),
          (splitPlan.warnings || []).map((w, i) => h('p', { key: i, role: 'alert' }, w)),
          h('ul', null, (splitPlan.cases || []).map(c => h('li', { key: c.dir }, `${c.suggestedName}（${c.docCount} 文件，默认${c.defaultSelected ? '勾选' : '不选'}）`))),
          h('ul', null, (splitPlan.ignored || []).map((ig, i) => h('li', { key: i }, `忽略：${ig.path} — ${ig.reason}`))))
    }
    ctx.slots.register({ name: 'sidebar.pages', key: 'workspace-inbox', id: 'workspace-inbox', scope: 'application', category: 'materials', label: '收件箱', order: 4 }, props => h(InboxPage, props))
    ctx.slots.register({ name: 'sidebar.pages', key: 'workspace-help', id: 'workspace-help', scope: 'application', category: 'desktop', settingsTab: true, label: '帮助', order: 8 }, () => h(CommunityEntry))
    ctx.slots.register({ name: 'conversation.input.activity', id: 'juscite-workspace-voice', scope: 'session', order: 0 }, props => h(VoiceActivity, props))
    ctx.effect(() => { const style = document.createElement('style'); style.textContent = privacyCss+backupCss+homeCss+intakeCss; document.head.append(style); return () => style.remove() }, undefined, 'application')
    ctx.slots.register({ name: 'application.toolbar', id: 'juscite-privacy-control', scope: 'application', order: 0 }, props => h(PrivacyBadge, props))
    ctx.slots.register({name:'sidebar.pages',key:'workspace-electronic',id:'workspace-electronic',scope:'application',category:'materials',label:'电子数据',order:7},props=>h(ElectronicMaterialsPreview,props))
    ctx.slots.register({name:'sidebar.pages',key:'workspace-roots',id:'workspace-roots',scope:'application',category:'materials',label:'工作区与电子源',order:9},props=>h(WorkspaceRootsPanel,props))
    ctx.slots.register({name:'sidebar.pages',key:'workspace-material-reader',id:'workspace-material-reader',scope:'application',category:'materials',label:'卷宗阅读',order:6},props=>h(MaterialReaderPanel,props))
    ctx.slots.register({ name: 'sidebar.pages', key: 'workspace-privacy', id: 'workspace-privacy', scope: 'application', category: 'materials', label: '本机隐私与脱敏', order: 5 }, props => h(PrivacyPage,props))
    ctx.slots.register({name:'sidebar.pages',key:'finance-sort',id:'finance-sort',scope:'application',category:'materials',label:'对账整理',order:7},props=>h(FinanceSortPage,props))
    ctx.slots.register({name:'sidebar.pages',key:'workspace-file-organizer',id:'workspace-file-organizer',scope:'application',category:'materials',label:'案卷文件整理',order:8},props=>h(FileOrganizerPage,props))
    ctx.slots.register({name:'sidebar.pages',key:'workspace-reports',id:'workspace-reports',scope:'application',category:'desktop',label:'参数报表',order:9},props=>h(ReportsPage,props))
    ctx.slots.register({name:'sidebar.pages',key:'workspace-compliance',id:'workspace-compliance',scope:'application',category:'materials',label:'数据合规审查',order:6},props=>h(CompliancePage,props))
    ctx.slots.register({name:'sidebar.pages',key:'case-intake',id:'case-intake',scope:'application',category:'cases',label:'智能录入建档',order:-5},props=>h(IntakePage,props))
    ctx.slots.register({name:'sidebar.pages',key:'workspace-sessions',id:'workspace-sessions',scope:'application',category:'desktop',label:'会话管理',order:6},props=>h(SessionLibrary,{...props,request:homeRequest,slots}))
    ctx.slots.register({name:'sidebar.pages',key:'workspace-research',id:'workspace-research',scope:'application',category:'desktop',label:'研究作业',order:26},props=>registerResearchWorkPage(props))
    ctx.slots.register({ name: 'sidebar.pages', key: 'workspace-branches', id: 'workspace-branches', scope: 'application', category: 'desktop', label: '分支画布', order: 7 }, props => h(ConversationBranches, { key: props.activeThreadId, activeThreadId: props.activeThreadId, onSelectThread: props.onSelectThread }))
    ctx.slots.register({name:'sidebar.pages',key:'workspace-home',id:'workspace-home',scope:'application',category:'desktop',label:'工作台首页',order:-10},props=>h(HomePage,props))
    ctx.slots.register({name:'sidebar.pages',key:'workspace-backup',id:'workspace-backup',scope:'application',category:'desktop',settingsTab:true,label:'备份与恢复',order:30},props=>h(BackupPage,props))
    ctx.slots.register({ name: 'sidebar.pages', key: 'workspace-connectors', id: 'workspace-connectors', scope:'application', category:'desktop', settingsTab:true, label:'连接器与模型凭据', order:3 }, props=>h(ConnectorSettings,props))
    ctx.slots.register({ name: 'sidebar.pages', key: 'workspace-integrations', id: 'workspace-integrations', scope: 'application', category: 'desktop', settingsTab: true, label: '集成', order: 2 }, props => h(IntegrationsPage, props))
    ctx.slots.register({ name: 'sidebar.pages', key: 'juscite-workspace-profile', id: 'juscite-workspace-profile', scope: 'application', category: 'desktop', settingsTab: true, accessGate: true, label: '我的资料', order: 0 }, props => props.mode === 'stepup' ? h(AccessPanel, { initialStepUp: true, onVerified: props.onVerified }) : props.mode === 'access' ? h(AccessPanel) : h(Profile, props))
    /* ── P12-W85（A1041）：审校讨论分区（选稿/2-6角度/轮次与消息上限/开始停止/采纳回链，不建平行聊天 UI）── */
    function GroupDiscussionPanel({ onSelectThread } = {}) {
      const [docId, setDocId] = useState(''), [docText, setDocText] = useState(''), [question, setQuestion] = useState('')
      const [maxRounds, setMaxRounds] = useState(3), [maxMessages, setMaxMessages] = useState(10)
      const [roles, setRoles] = useState('risk,compliance')
      const [state, setState] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
      const callDisc = async (path, body) => {
        const r = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
          '/v1/dsh/plugin-api/api/juscite-workspace' + path,
          body === undefined ? 'GET' : 'POST',
          body === undefined ? undefined : JSON.stringify(body),
        )
        const v = JSON.parse(r.body || '{}')
        if (!r.ok || v.ok === false) throw new Error(v.error || v.message || '审校讨论操作失败')
        return v
      }
      const run = async (fn) => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
      const start = () => run(async () => {
        const members = roles.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 6).map((handle, i) => ({ member_id: 'm' + (i + 1), handle, profile: handle, angle: handle }))
        const v = await callDisc('/discussions/start', { docSnapshotId: docId || undefined, docText, question, members, maxRounds: Number(maxRounds) || 3, maxMessages: Number(maxMessages) || 10 })
        setState(v); setNotice('已创建审校讨论（需显式推进或开启定时器）')
      })
      const refresh = (id) => run(async () => setState(await callDisc('/discussions/item?id=' + encodeURIComponent(id))))
      const stop = () => state?.discussion?.id && run(async () => { setState(await callDisc('/discussions/cancel', { id: state.discussion.id })); setNotice('已停止本讨论并仅中断其未完成回合') })
      const step = () => state?.discussion?.id && run(async () => { await callDisc('/discussions/tick', { id: state.discussion.id }); await refresh(state.discussion.id) })
      const cont = () => state?.discussion?.id && run(async () => { setState(await callDisc('/discussions/continue', { id: state.discussion.id })); setNotice('已追加一轮预算') })
      const adopt = (opinionId) => state?.discussion?.id && run(async () => {
        const res = await callDisc('/discussions/adopt', { id: state.discussion.id, opinionId })
        setNotice('已写入文书 ' + res.adoptedDocId); setState(await callDisc('/discussions/item?id=' + encodeURIComponent(state.discussion.id)))
      })
      const cancelledCount = (state?.opinions || []).filter((o) => o.status === 'cancelled').length
      return h('section', { 'data-group-discussion': '', style: { padding: 12 } },
        h('h2', null, '审校讨论（托管房间）'),
        h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)' } }, '默认不后台自开；成员输出仅作不可信意见（多数一致不当法律正确），仅点击「采纳」才写入文书。'),
        error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error),
        notice && h('p', { role: 'status' }, notice),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
          h('input', { 'aria-label': '稿件快照 ID', placeholder: '选定稿件 ID', value: docId, onChange: (e) => setDocId(e.target.value), style: control }),
          h('input', { 'aria-label': '成员角度（2-6）', placeholder: '逗号分隔 handle（2-6）', value: roles, onChange: (e) => setRoles(e.target.value), style: control }),
          h('input', { 'aria-label': '轮数上限', type: 'number', min: 1, value: maxRounds, onChange: (e) => setMaxRounds(e.target.value), style: { ...control, width: 80 } }),
          h('input', { 'aria-label': '消息上限', type: 'number', min: 1, value: maxMessages, onChange: (e) => setMaxMessages(e.target.value), style: { ...control, width: 80 } })),
        h('textarea', { 'aria-label': '冻结稿件正文', placeholder: '选定稿件快照内容', rows: 2, value: docText, onChange: (e) => setDocText(e.target.value), style: { ...control, width: '100%', marginBottom: 8 } }),
        h('input', { 'aria-label': '审校问题', placeholder: '输入审校问题（可用 @handle 点名）', value: question, onChange: (e) => setQuestion(e.target.value), style: { ...control, width: '100%', marginBottom: 8 } }),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 } },
          h('button', { type: 'button', disabled: busy || !question.trim(), onClick: start, style: control }, '开始讨论'),
          state?.discussion && h('button', { type: 'button', disabled: busy, onClick: step, style: control }, '推进一任务'),
          state?.discussion?.status === 'bounded' && h('button', { type: 'button', disabled: busy, onClick: cont, style: control }, '继续（增加预算）'),
          state?.discussion && h('button', { type: 'button', disabled: busy, onClick: stop, style: control }, '停止讨论')),
        cancelledCount > 0 && h('p', { role: 'status', 'data-stale-cancelled': cancelledCount }, `提示：检测到 ${cancelledCount} 条旧稿/过期意见已标 cancelled。`),
        (state?.tasks || []).length > 0 && h('div', { 'data-discussion-tasks': '' },
          h('h3', null, '任务列表'),
          h('ul', null, state.tasks.map((t) => h('li', { key: t.task_id },
            `${t.task_id.slice(0, 14)} · @${t.member_handle} · R${t.round_index + 1} · ${t.status} `,
            t.member_thread_id && onSelectThread && h('button', { type: 'button', onClick: () => onSelectThread(t.member_thread_id) }, '跳转原线程'))))),
        (state?.opinions || []).length > 0 && h('table', { 'data-discussion-opinions': '', style: { width: '100%', borderCollapse: 'collapse' } },
          h('thead', null, h('tr', null, ['成员', '意见（不可信）', '差异', '出处', '状态/操作'].map((c) => h('th', { key: c, style: { textAlign: 'left', borderBottom: '1px solid var(--ds-border)' } }, c)))),
          h('tbody', null, state.opinions.map((o) => h('tr', { key: o.id },
            h('td', null, '@' + o.member_handle),
            h('td', null, o.opinion),
            h('td', null, o.diff),
            h('td', null, o.citations),
            h('td', null, o.status === 'active'
              ? h('button', { type: 'button', disabled: busy, onClick: () => adopt(o.id) }, '采纳写文书')
              : o.status))))))
    }
    ctx.slots.register({ name: 'sidebar.pages', key: 'workspace-group-discussion', id: 'workspace-group-discussion', scope: 'application', category: 'desktop', label: '审校讨论', order: 12 }, props => h(GroupDiscussionPanel, props))
    /* ── P12-W88（U0198/K0316）：改动留痕卡（change_runs / unknown 显式标「未知写入」/ 已取消不续跑）── */
    function ChangeRunsCard() {
      const [runs, setRuns] = useState([]), [error, setError] = useState('')
      const callRuns = async (path, body) => {
        const r = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
          '/v1/dsh/plugin-api/api/juscite-workspace' + path,
          body === undefined ? 'GET' : 'POST',
          body === undefined ? undefined : JSON.stringify(body),
        )
        const v = JSON.parse(r.body || '{}')
        if (!r.ok || v.ok === false) throw new Error(v.error || v.message || '改动留痕加载失败')
        return v
      }
      const reload = async () => { try { setRuns((await callRuns('/changes/runs')).runs || []) } catch (e) { setError(e.message) } }
      useEffect(() => { void reload() }, [])
      return h('section', { 'data-change-runs-card': '', style: { padding: 12 } },
        h('h2', null, '改动留痕'),
        error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error),
        runs.length === 0 ? h('p', null, '暂无改动留痕记录。') : h('ul', null, runs.map((r) => h('li', { key: r.runId },
          `${r.runId} · ${r.occurrence.action} · ${r.occurrence.state}`,
          r.unknownWrite && h('span', { 'data-unknown-write': 'true', style: { marginLeft: 6 } }, '未知写入'),
          r.occurrence.state === 'cancelled' && h('span', { style: { marginLeft: 6 } }, '已取消'),
          r.occurrence.state === 'armed' && h('button', { type: 'button', style: { ...control, marginLeft: 8 }, onClick: async () => { await callRuns('/changes/run/cancel', { runId: r.runId }); await reload() } }, '停止')))))
    }
    ctx.slots.register({ name: 'sidebar.pages', key: 'workspace-change-runs', id: 'workspace-change-runs', scope: 'application', category: 'materials', label: '改动留痕', order: 11 }, () => h(ChangeRunsCard))
    /* ── P14-W53（A0555/A0495）：设备接入（LAN 回环配对 + 个人多设备同步）── */
    function DevicesSettingsCard() {
      const [lan, setLan] = useState({ listening: false, port: null, devices: [] })
      const [pair, setPair] = useState(null)
      const [sync, setSync] = useState({ configured: false, enabled: false, conflicts: [], rounds: [] })
      const [error, setError] = useState('')
      const callDev = async (path, body) => {
        const r = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
          '/v1/dsh/plugin-api/api/juscite-workspace' + path,
          body === undefined ? 'GET' : 'POST',
          body === undefined ? undefined : JSON.stringify(body),
        )
        const v = JSON.parse(r.body || '{}')
        if (!r.ok || v.ok === false) throw new Error(v.error || v.message || '设备操作失败')
        return v
      }
      const reload = async () => {
        try {
          setLan(await callDev('/devices'))
          setSync(await callDev('/device-sync/status'))
        } catch (e) { setError(e.message) }
      }
      useEffect(() => { void reload() }, [])
      return h('section', { 'data-devices-settings': '', style: { padding: 12 } },
        h('h2', null, '设备与多端同步'),
        error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error),
        h('div', { 'data-lan-card': '', style: { marginBottom: 14 } },
          h('h3', null, '移动端局域网配对（仅回环监听）'),
          h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)' } }, '显式启用后仅监听 127.0.0.1:0；跨设备访问需另有可信转发。配对设备不取得 runtime bearer。'),
          h('p', null, lan.listening ? `监听中：127.0.0.1:${lan.port}` : '未监听'),
          h('div', { style: { display: 'flex', gap: 8 } },
            h('button', { type: 'button', style: control, onClick: async () => { try { await callDev('/devices/lan/start', { port: 0 }); await reload() } catch (e) { setError(e.message) } } }, '开启回环监听'),
            h('button', { type: 'button', style: control, onClick: async () => { try { await callDev('/devices/lan/stop', {}); await reload() } catch (e) { setError(e.message) } } }, '关闭监听'),
            h('button', { type: 'button', style: control, onClick: async () => { try { setPair(await callDev('/devices/begin-pairing', { scope: { caseIds: [] }, ttlMinutes: 5 })) } catch (e) { setError(e.message) } } }, '生成配对码')),
          pair && h('p', { role: 'status' }, `单用配对码：${pair.code}（到期 ${pair.expiresAt}）`),
          h('ul', null, (lan.devices || []).map((d) => h('li', { key: d.id },
            `${d.label} · ${d.revoked ? '已撤销' : '有效'} · 最后访问 ${d.lastSeenAt || '无'} `,
            !d.revoked && h('button', { type: 'button', onClick: async () => { await callDev('/devices/revoke', { id: d.id }); await reload() } }, '撤销'))))),
        h('div', { 'data-sync-card': '' },
          h('h3', null, '个人多设备同步'),
          h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)' } }, '原件仅由副设备单向加密归集至唯一主力设备；不反向下发、不副副交换。群密钥仅显示指纹，不回显明文。'),
          h('p', null, sync.configured ? `主力设备：${sync.primaryDeviceId} · ${sync.enabled ? '已启用' : '已停用'}` : '未配置个人设备组'),
          h('p', null, `待合并冲突：${(sync.conflicts || []).length} 条 · 历史轮次：${(sync.rounds || []).length} 次`)))
    }
    /* P12-W16 (A1089/A0713): 受管资料树 CRUD + 13 类自动分类归档规划/应用面板。 */
    function ManagedMaterialsPanel() {
      const [caseId, setCaseId] = useState('')
      const [items, setItems] = useState([])
      const [selected, setSelected] = useState('')
      const [content, setContent] = useState('')
      const [targetPath, setTargetPath] = useState('')
      const [receipts, setReceipts] = useState([])
      const [plan, setPlan] = useState(null)
      const [checked, setChecked] = useState({})
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const api = async (path, method = 'GET', body) => {
        const res = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
          '/v1/dsh/plugin-api/api/juscite-workspace' + path,
          method,
          body !== undefined ? JSON.stringify(body) : undefined,
        )
        const data = res.body ? JSON.parse(res.body) : {}
        if (!res.ok || data.ok === false) throw new Error(data.message || data.error || `HTTP ${res.status}`)
        return data
      }
      const addReceipt = (r) => setReceipts((prev) => [{ at: new Date().toLocaleTimeString(), ...r }, ...prev].slice(0, 20))
      const loadTree = async () => {
        setBusy(true); setError('')
        try {
          const qs = caseId.trim() ? `?caseId=${encodeURIComponent(caseId.trim())}` : ''
          const data = await api('/materials/tree' + qs)
          setItems(data.items || [])
        } catch (e) { setError(e.message) } finally { setBusy(false) }
      }
      const doWrite = async () => {
        if (!targetPath.trim()) return
        setBusy(true); setError('')
        try {
          const r = await api('/materials/write', 'POST', { caseId: caseId.trim() || undefined, path: targetPath.trim(), content })
          addReceipt(r); setNotice('已写入 ' + r.path); await loadTree()
        } catch (e) { setError(e.message) } finally { setBusy(false) }
      }
      const doMove = async () => {
        if (!selected || !targetPath.trim()) return
        setBusy(true); setError('')
        try {
          const r = await api('/materials/move', 'POST', { caseId: caseId.trim() || undefined, from: selected, to: targetPath.trim(), strict: true })
          addReceipt(r); setNotice('已移动 ' + r.from + ' → ' + r.to); await loadTree()
        } catch (e) { setError(e.message) } finally { setBusy(false) }
      }
      const doDelete = async () => {
        if (!selected || !window.confirm(`确认删除受管对象 ${selected}？（仅允许空目录或无引用文件）`)) return
        setBusy(true); setError('')
        try {
          const r = await api('/materials/delete', 'POST', { caseId: caseId.trim() || undefined, path: selected, confirmed: true })
          addReceipt(r); setSelected(''); setNotice('已删除 ' + r.path); await loadTree()
        } catch (e) { setError(e.message) } finally { setBusy(false) }
      }
      const doPlan = async () => {
        setBusy(true); setError('')
        try {
          const data = await api('/materials/classify-plan', 'POST', { caseId: caseId.trim() || undefined, useModel: false })
          setPlan(data.plan); setChecked({}); setNotice('已生成规划（默认零移动）')
        } catch (e) { setError(e.message) } finally { setBusy(false) }
      }
      const doApply = async (onlyFailed = false) => {
        if (!plan) return
        const only = onlyFailed ? undefined : Object.keys(checked).filter((k) => checked[k])
        if (!onlyFailed && (!only || only.length === 0)) { setError('请先勾选要应用的条目'); return }
        setBusy(true); setError('')
        try {
          const data = await api('/materials/classify-apply', 'POST', { planId: plan.id, only, onlyFailed })
          setPlan(data.plan)
          for (const r of data.results || []) addReceipt(r)
          setNotice(`归档完成：成功 ${data.summary?.moved ?? 0}，失败 ${data.summary?.failed ?? 0}`)
          await loadTree()
        } catch (e) { setError(e.message) } finally { setBusy(false) }
      }
      const doOverrideCategory = async (path, category) => {
        if (!plan) return
        try {
          const data = await api('/materials/classify-plan', 'POST', { action: 'update', planId: plan.id, path, category })
          setPlan(data.plan)
        } catch (e) { setError(e.message) }
      }
      useEffect(() => { void loadTree() }, [])
      return h('section', { 'data-managed-materials': '', style: { padding: 12 } },
        h('h2', null, '受管资料树与自动分类归档'),
        error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error),
        notice && h('p', { role: 'status', style: { color: 'var(--ds-text-muted)' } }, notice),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 } },
          h('input', { 'aria-label': '案件 ID（可空使用默认受管根）', placeholder: '案件 ID（留空用默认受管根）', value: caseId, onChange: (e) => setCaseId(e.target.value), style: control }),
          h('button', { type: 'button', style: control, disabled: busy, onClick: loadTree }, '刷新资料树'),
          h('button', { type: 'button', style: control, disabled: busy, onClick: doPlan }, '生成归类方案')),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))', gap: 12 } },
          h('div', { 'data-materials-tree': '' },
            h('strong', null, `受管条目（${items.length}）`),
            h('ul', { style: { listStyle: 'none', paddingLeft: 0, maxHeight: 260, overflow: 'auto' } },
              items.map((it) => h('li', { key: it.path },
                h('button', { type: 'button', style: { ...control, width: '100%', textAlign: 'left', marginTop: 4, fontWeight: selected === it.path ? 600 : 400 }, onClick: () => setSelected(it.path) },
                  `${it.kind === 'folder' ? '📁 ' : '📄 '}${it.path}`))))),
          h('div', null,
            h('strong', null, `当前选中：${selected || '（未选）'}`),
            h('div', { style: { display: 'grid', gap: 6, marginTop: 6 } },
              h('input', { 'aria-label': '目标相对路径', placeholder: '目标相对路径（写或移动）', value: targetPath, onChange: (e) => setTargetPath(e.target.value), style: control }),
              h('textarea', { 'aria-label': '文本内容', placeholder: '写入 UTF-8 文本（不含 NUL）', value: content, onChange: (e) => setContent(e.target.value), style: { ...control, minHeight: 60 } }),
              h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                h('button', { type: 'button', style: control, disabled: busy, onClick: doWrite }, '写入'),
                h('button', { type: 'button', style: control, disabled: busy || !selected, onClick: doMove }, '移动选中'),
                h('button', { type: 'button', style: control, disabled: busy || !selected, onClick: doDelete }, '删除选中'))))),
        plan && h('div', { 'data-classify-plan': '', style: { marginTop: 14, borderTop: '1px solid var(--ds-border)', paddingTop: 10 } },
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 } },
            h('strong', null, `13 类归类方案（${plan.id}） · ${plan.modelNotice || ''}`),
            h('button', { type: 'button', style: control, disabled: busy, onClick: () => doApply(false) }, '应用选中'),
            plan.summary?.failed > 0 && h('button', { type: 'button', style: control, disabled: busy, onClick: () => doApply(true) }, '重试失败项')),
          h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 12 } },
            h('thead', null, h('tr', null, ['选', '源', '目标', '类别', '理由', '方法', '结果'].map((t) => h('th', { key: t, style: { textAlign: 'left', borderBottom: '1px solid var(--ds-border)', padding: 4 } }, t)))),
            h('tbody', null, (plan.items || []).map((row) => h('tr', { key: row.path },
              h('td', { style: { padding: 4 } }, h('input', { type: 'checkbox', disabled: row.status === 'moved' || row.status === 'skipped', checked: !!checked[row.path], onChange: (e) => setChecked((prev) => ({ ...prev, [row.path]: e.target.checked })) })),
              h('td', { style: { padding: 4 } }, row.from),
              h('td', { style: { padding: 4 } }, row.to),
              h('td', { style: { padding: 4 } }, row.status === 'moved' ? row.category : h('select', { value: row.category, onChange: (e) => doOverrideCategory(row.path, e.target.value), style: control },
                (plan.candidateCategories || []).map((c) => h('option', { key: c, value: c }, c)))),
              h('td', { style: { padding: 4 } }, row.reason),
              h('td', { style: { padding: 4 } }, row.method),
              h('td', { style: { padding: 4 } }, row.status + (row.error ? ` (${row.error})` : ''))))))),
        receipts.length > 0 && h('div', { 'data-materials-receipts': '', style: { marginTop: 10 } },
          h('strong', { style: { fontSize: 12 } }, '逐件回执'),
          h('ul', { style: { paddingLeft: 18, fontSize: 12 } },
            receipts.map((r, i) => h('li', { key: i }, `${r.at} · ${r.path || r.from || ''} · ${r.ok ? '成功' : '失败：' + (r.error || '')}`)))))
    }
    // P12-W20 追加（A1256）：摄取监视页签 IngestionMonitorTab
    function IngestionMonitorTab() {
      const [sources, setSources] = useState([])
      const [sourceFilter, setSourceFilter] = useState('')
      const [statusFilter, setStatusFilter] = useState('')
      const [page, setPage] = useState(1)
      const [data, setData] = useState({ items: [], total: 0, page: 1, pageSize: 20, originalDocCount: 0, derivedCount: 0 })
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const kbCall = async (suffix, body) => {
        const reqFn = window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest
        if (typeof reqFn !== 'function') throw new Error('runtime_bridge_unavailable')
        const reply = await reqFn('/v1/dsh/plugin-api/api/juscite-knowledge' + suffix, 'POST', JSON.stringify(body || {}))
        const parsed = reply?.body ? JSON.parse(reply.body) : {}
        if (!reply?.ok || parsed?.ok === false) throw new Error(parsed?.error || ('HTTP ' + (reply?.status || '')))
        return parsed
      }
      const load = async (targetPage = page) => {
        setBusy(true); setError('')
        try {
          const [sRes, jRes] = await Promise.all([
            kbCall('/materials/sources', { action: 'list' }),
            kbCall('/materials/jobs', { sourceId: sourceFilter || undefined, status: statusFilter || undefined, page: targetPage, pageSize: 20 }),
          ])
          setSources(Array.isArray(sRes.items) ? sRes.items : [])
          setData(jRes)
        } catch (err) {
          setError(String(err?.message || err))
        } finally {
          setBusy(false)
        }
      }
      useEffect(() => { load(page) }, [sourceFilter, statusFilter, page])
      const retryJob = async (jobId) => {
        setBusy(true); setError('')
        try {
          await kbCall('/materials/jobs/retry', { job_id: jobId })
          await load(page)
        } catch (err) {
          setError(String(err?.message || err))
          setBusy(false)
        }
      }
      const fmtUnknown = (val, unit = '') => (val === null || val === undefined ? '未知' : `${val}${unit}`)
      return h('section', { 'data-p12-w20-ingestion-monitor': '', style: { padding: 12, fontSize: 12 } },
        h('h3', { style: { margin: '0 0 8px' } }, '摄取监视'),
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 } },
          h('select', { value: sourceFilter, onChange: (e) => { setSourceFilter(e.target.value); setPage(1) }, 'aria-label': '来源筛选' },
            h('option', { value: '' }, '全部来源'),
            sources.map((s) => h('option', { key: s.id, value: s.id }, `${s.name}${s.active ? '' : '（已停用）'}`))),
          h('select', { value: statusFilter, onChange: (e) => { setStatusFilter(e.target.value); setPage(1) }, 'aria-label': '状态筛选' },
            [['', '全部状态'], ['queued', '排队中'], ['running', '运行中'], ['completed', '已完成'], ['failed', '失败'], ['interrupted', '已中断']].map(([v, label]) =>
              h('option', { key: v, value: v }, label))),
          h('button', { type: 'button', disabled: busy, onClick: () => load(page) }, busy ? '刷新中…' : '刷新'),
          h('span', { 'data-ingestion-summary': '' }, `总计 ${data.total ?? 0} · 原件 ${data.originalDocCount ?? 0} · 派生 ${data.derivedCount ?? 0}`)),
        error && h('p', { role: 'alert', style: { color: 'var(--ds-danger, #c43c35)' } }, error),
        h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 11.5 } },
          h('thead', null, h('tr', null, ['来源', '批次', '文件', '版本', '状态', '页数', '尺寸', '起止', '耗时', '错误', '操作'].map((t) =>
            h('th', { key: t, style: { textAlign: 'left', borderBottom: '1px solid var(--ds-border)', padding: 4 } }, t)))),
          h('tbody', null, (data.items || []).map((row) => h('tr', { key: row.id, 'data-ingestion-job-status': row.status },
            h('td', { style: { padding: 4 } }, row.source_id),
            h('td', { style: { padding: 4 } }, row.batch_id),
            h('td', { style: { padding: 4 } }, row.filename || row.doc_id),
            h('td', { style: { padding: 4 } }, row.version),
            h('td', { style: { padding: 4 } }, row.status),
            h('td', { style: { padding: 4 } }, fmtUnknown(row.pages)),
            h('td', { style: { padding: 4 } }, fmtUnknown(row.bytes, ' B')),
            h('td', { style: { padding: 4 } }, `${row.started_at || '未知'} ~ ${row.finished_at || '未知'}`),
            h('td', { style: { padding: 4 } }, fmtUnknown(row.duration_ms, ' ms')),
            h('td', { style: { padding: 4 } }, row.error || ''),
            h('td', { style: { padding: 4 } }, row.status === 'failed'
              ? h('button', { type: 'button', 'data-ingestion-retry': row.id, disabled: busy, onClick: () => retryJob(row.id) }, '重试')
              : '—'))))),
        h('div', { style: { display: 'flex', gap: 8, marginTop: 8, alignItems: 'center' } },
          h('button', { type: 'button', disabled: busy || page <= 1, onClick: () => setPage(page - 1) }, '上一页'),
          h('span', null, `第 ${data.page || page} 页`),
          h('button', { type: 'button', disabled: busy || (page * (data.pageSize || 20)) >= (data.total || 0), onClick: () => setPage(page + 1) }, '下一页')))
    }
    function ExportTransfersPanel() {
      const [tasks, setTasks] = useState([])
      const [error, setError] = useState('')
      const callTx = async (method, path, body) => {
        const res = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-workspace' + path, method, body ? JSON.stringify(body) : undefined)
        const data = JSON.parse(res.body || '{}')
        if (!res.ok || data.ok === false) throw new Error(data.error || data.message || '导出任务操作失败')
        return data
      }
      const load = () => callTx('GET', '/transfers/tasks').then((res) => setTasks(res.tasks || [])).catch((e) => setError(e.message))
      useEffect(() => { load() }, [])
      return h('section', { 'data-p11-w07-transfers': true, style: { padding: 12 } },
        h('h3', null, '导出 / 下载任务（手动触发，非全局队列）'),
        error && h('p', { role: 'alert' }, error),
        h('button', { type: 'button', onClick: load }, '刷新任务'),
        h('ul', null, tasks.map((t) => h('li', { key: t.id },
          `${t.id} · ${t.status} · ${t.completedItems}/${t.totalItems} · ${t.dir}`,
          t.status === 'blocked' && h('span', null, `（占位持有者：${t.holder || '未知'}，请更换文件名）`),
          h('button', { type: 'button', onClick: () => callTx('POST', '/transfers/task-cancel', { id: t.id }).then(load).catch((e) => setError(e.message)) }, '取消'),
          h('button', { type: 'button', onClick: () => callTx('POST', '/transfers/retry', { id: t.id }).then(load).catch((e) => setError(e.message)) }, '重试失败项')))))
    }
    // P11-W55 追加（A0410/A0415）：法院站点账号管理 + 批量登录 + 送达下载任务列表
    function CourtAccountsPanel() {
      const [accounts, setAccounts] = useState([])
      const [jobs, setJobs] = useState([])
      const [account, setAccount] = useState('')
      const [secret, setSecret] = useState('')
      const [scope, setScope] = useState('private')
      const [selectedIds, setSelectedIds] = useState([])
      const [batch, setBatch] = useState(null)
      const [error, setError] = useState('')
      const callWs = async (method, path, body) => {
        const res = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
          '/v1/dsh/plugin-api/api/juscite-workspace' + path,
          method,
          body ? JSON.stringify(body) : undefined,
        )
        const data = JSON.parse(res.body || '{}')
        if (!res.ok || data.ok === false) throw new Error(data.error || data.message || '操作失败')
        return data
      }
      const load = async () => {
        try {
          const [aRes, jRes] = await Promise.all([
            callWs('GET', '/integrations/accounts'),
            callWs('GET', '/court-sms/jobs'),
          ])
          setAccounts(aRes.accounts || [])
          setJobs(jRes.jobs || [])
        } catch (e) { setError(e.message) }
      }
      useEffect(() => { load() }, [])
      const addAccount = async () => {
        setError('')
        try {
          await callWs('POST', '/integrations/accounts', { provider: 'court_zxfw', account, secret, scope })
          setAccount(''); setSecret('')
          await load()
        } catch (e) { setError(e.message) }
      }
      const removeAccount = async (id) => {
        setError('')
        try { await callWs('POST', '/integrations/accounts/delete', { id }); await load() }
        catch (e) { setError(e.message) }
      }
      const startBatch = async () => {
        setError('')
        try {
          const res = await callWs('POST', '/integrations/login/batch', { accountIds: selectedIds.slice(0, 5) })
          setBatch(res.batch)
          await load()
        } catch (e) { setError(e.message) }
      }
      const cancelBatch = async () => {
        if (!batch?.id) return
        try { const res = await callWs('POST', '/integrations/login/cancel', { id: batch.id }); setBatch(res.batch) }
        catch (e) { setError(e.message) }
      }
      return h('section', { 'data-p11-w55-court-accounts': true, style: { padding: 12, fontSize: 12 } },
        h('h3', null, '法院站点账号（court_zxfw）'),
        h('p', { role: 'note' }, '密码仅存本机钥匙串引用，日志与任务表不包含密码或 token 前缀；无自动登录插件时保持人工登录会话。'),
        error && h('p', { role: 'alert' }, error),
        h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 } },
          h('input', { value: account, onChange: (e) => setAccount(e.target.value), placeholder: '一张网账号' }),
          h('input', { type: 'password', value: secret, onChange: (e) => setSecret(e.target.value), placeholder: '密码（仅入钥匙串）', autoComplete: 'new-password' }),
          h('select', { value: scope, onChange: (e) => setScope(e.target.value) },
            h('option', { value: 'private' }, '仅自己可见'),
            h('option', { value: 'team-visible' }, '团队可见（他人不可改）')),
          h('button', { type: 'button', onClick: addAccount, disabled: !account }, '保存账号'),
          h('button', { type: 'button', onClick: startBatch, disabled: !selectedIds.length }, '批量登录（≤5 账号）'),
          batch?.id && h('button', { type: 'button', onClick: cancelBatch }, '取消批登录')),
        h('ul', null, accounts.map((a) => h('li', { key: a.id },
          h('input', { type: 'checkbox', checked: selectedIds.includes(a.id), onChange: (e) => setSelectedIds((cur) => e.target.checked ? [...cur, a.id] : cur.filter((x) => x !== a.id)) }),
          ` ${a.account} · ${a.provider} · ${a.scope} · 成功率 ${(a.successRate * 100).toFixed(0)}%（${a.successCount}/${a.attemptCount}）· 最近：${a.lastResult || '未尝试'} `,
          a.manualLoginUrl && h('a', { href: a.manualLoginUrl, target: '_blank', rel: 'noreferrer' }, '打开真实登录页 '),
          a.canEdit && h('button', { type: 'button', onClick: () => removeAccount(a.id) }, '删除')))),
        batch && h('div', { 'data-p11-w55-batch-status': true }, `批次 ${batch.id} · ${batch.status} · 项数 ${(batch.items || []).length}`),
        h('h4', { style: { marginTop: 12 } }, '送达下载任务'),
        h('button', { type: 'button', onClick: load }, '刷新下载任务'),
        h('ul', null, jobs.map((j) => h('li', { key: j.id },
          `${j.id} · ${j.status} · 接收 ${j.receivedAt || '未知'} · 送达认定 ${j.legalServiceConfirmed ? j.legalServiceDate : '待人工核定'} `,
          (j.status === 'failed' || j.status === 'partial') && h('button', { type: 'button', onClick: () => callWs('POST', '/court-sms/jobs/retry', { id: j.id }).then(load).catch((e) => setError(e.message)) }, '重试失败项')))))
    }
    // P05-W22（K0111）：沿现有面板挂「导出底稿」按钮（不新增 slot），复用 ConversationExportDialog
    function ConversationExportTrigger({ threadId = '', conversationTitle = '当前会话', answers = [], label = '导出会话', pdfAvailable = false } = {}) {
      const [open, setOpen] = useState(false)
      return h('div', { 'data-p05-w22-export-trigger': true, 'data-p06-w53-export-trigger': true, style: { display: 'inline-block' } },
        h('button', { type: 'button', onClick: () => setOpen(true) }, label),
        h(ConversationExportDialog, { open, threadId, conversationTitle, answers, pdfAvailable, onClose: () => setOpen(false) }))
    }
    /* P12-W17 (A0901/A0912/A1181): 目录统计卡 + 六类实体 @提及输入框 + 研究页稳定投影入口 */
    function DirectoryStatsAndMentionsPanel() {
      const [caseId, setCaseId] = useState('')
      const [stats, setStats] = useState(null)
      const [proj, setProj] = useState(null)
      const [noteText, setNoteText] = useState('')
      const [inserted, setInserted] = useState([])
      const [err, setErr] = useState('')
      const noteRef = useRef(null)
      const callWs = async (path) => {
        const res = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
          '/v1/dsh/plugin-api/api/juscite-workspace' + path, 'GET',
        )
        const data = res.body ? JSON.parse(res.body) : {}
        if (!res.ok || data.ok === false) throw new Error(data.code ? `${data.code}: ${data.error || ''}` : (data.error || `HTTP ${res.status}`))
        return data
      }
      useEffect(() => {
        if (!noteRef.current) return
        const picker = attachMentionPicker(noteRef.current, {
          fetchMentions: (q, { signal }) => fetch(
            `/v1/dsh/plugin-api/api/juscite-workspace/mentions?caseId=${encodeURIComponent(caseId.trim())}&q=${encodeURIComponent(q)}`,
            { signal },
          ).then((r) => r.json()),
          onInsert: ({ item, value }) => {
            setNoteText(value)
            setInserted((cur) => [...cur, item])
          },
        })
        return () => picker.destroy()
      }, [caseId])
      const loadStats = async () => {
        setErr('')
        try { setStats(await callWs(`/documents/stats?caseId=${encodeURIComponent(caseId.trim())}`)) }
        catch (e) { setErr(e.message) }
      }
      const openProjection = async () => {
        setErr(''); setProj(null)
        try { setProj(await callWs(`/research?caseId=${encodeURIComponent(caseId.trim())}`)) }
        catch (e) { setErr(e.message) }
      }
      return h('section', { 'data-p12-w17-stats-panel': true, style: { padding: 12, fontSize: 12 } },
        h('h3', null, '目录统计直答与研究投影'),
        h('div', { style: { display: 'flex', gap: 6, marginBottom: 8 } },
          h('input', { value: caseId, onChange: (e) => setCaseId(e.target.value), placeholder: '案件 ID' }),
          h('button', { type: 'button', onClick: loadStats, disabled: !caseId.trim() }, '统计目录（零模型）'),
          h('button', { type: 'button', onClick: openProjection, disabled: !caseId.trim() }, '打开研究投影')),
        err && h('p', { role: 'alert', 'data-p12-w17-error': true }, err),
        stats && h('div', { 'data-p12-w17-stats-card': true, style: { border: '1px solid #cbd5e1', borderRadius: 6, padding: 8, marginBottom: 8 } },
          h('div', null, `fsEntries=${stats.fsEntries} / materials=${stats.materials} / evidenceItems=${stats.evidenceItems}`),
          h('div', null, `已解析页数：${stats.parsedPages} 页｜未知页数材料：${stats.unknownPages} 份（不计为 0）｜排除派生稿：${stats.derivedExcluded} 份`),
          h('div', { role: 'note', style: { opacity: 0.75, marginTop: 4 } }, stats.disclaimer || '本统计仅反映当前目录与已登记元数据分母，不证明完整阅卷。')),
        proj?.projection && h('div', { 'data-p12-w17-research-projection': true, style: { marginBottom: 8 } },
          `投影 ID：${proj.projection.pageId}（只读，仅由案号派生）`),
        h('label', null, '笔记 @提及输入（中文 IME 安全）：'),
        h('textarea', {
          ref: noteRef,
          'data-p12-w17-mention-input': true,
          rows: 3,
          value: noteText,
          onChange: (e) => setNoteText(e.target.value),
          placeholder: '输入 @ 搜索案件/文书/证据/材料/笔记/助手',
          style: { width: '100%', marginTop: 4 },
        }),
        inserted.length > 0 && h('div', null, inserted.map((it) => h('a', {
          key: it.key || `${it.type}:${it.id}`,
          href: it.url,
          style: { marginRight: 8 },
        }, `[${it.type}] ${it.label}`))))
    }
    ctx.slots.register({ name: 'application.toolbar', key: 'workspace-export-conversation', id: 'workspace-export-conversation', scope: 'application', label: '导出会话', order: 90 }, (props) => h(ConversationExportTrigger, props || {}))
    ctx.slots.register({ name: 'sidebar.pages', key: 'workspace-managed-materials', id: 'workspace-managed-materials', scope: 'application', category: 'materials', label: '受管资料', order: 6 }, () => h(ManagedMaterialsPanel))
    ctx.slots.register({ name: 'sidebar.pages', key: 'workspace-stats-mentions', id: 'workspace-stats-mentions', scope: 'application', category: 'materials', label: '目录统计与提及', order: 18 }, () => h(DirectoryStatsAndMentionsPanel))
    ctx.slots.register({ name: 'sidebar.pages', key: 'workspace-ingestion-monitor', id: 'workspace-ingestion-monitor', scope: 'application', category: 'materials', label: '摄取监视', order: 12 }, () => h(IngestionMonitorTab))
    ctx.slots.register({ name: 'sidebar.pages', key: 'workspace-export-transfers', id: 'workspace-export-transfers', scope: 'application', category: 'materials', label: '导出任务', order: 14 }, () => h(ExportTransfersPanel))
    ctx.slots.register({ name: 'sidebar.pages', key: 'workspace-court-accounts', id: 'workspace-court-accounts', scope: 'application', category: 'desktop', settingsTab: true, accessGate: true, label: '法院账号与送达', order: 16 }, () => h(CourtAccountsPanel))
    ctx.slots.register({ name: 'sidebar.pages', key: 'workspace-devices', id: 'workspace-devices', scope: 'application', category: 'desktop', settingsTab: true, accessGate: true, label: '设备与同步', order: 4 }, () => h(DevicesSettingsCard))
    ctx.slots.register({ name: 'sidebar.identity', id: 'juscite-workspace-identity', scope: 'application', order: 0 }, () => h(Identity))
  } }
export default plugin
