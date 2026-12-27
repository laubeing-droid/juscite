import { createElement as h, useState, useRef, useEffect } from 'react'
import { box, line, button, field, select, form } from './intake-board.js'
import { createInterviewLeaseBar } from './interview-lease.js'
import { downloadBase64 } from './helpers/client-io.js'

const InterviewLeaseBar = createInterviewLeaseBar({ createElement: h, useState, useEffect })
const example = JSON.stringify([{ id: 'name', type: 'text', label: '如何称呼您？' }, { id: 'facts', type: 'list', label: '希望核对哪些事项？' }], null, 2)
/* P11-W56（A0454）题目朗读按钮：调 POST /interviews/speak（题干取自服务端已保存题目，
   答案不进题干；缓存按 sessionId+revision+题目+语言+voice 绑定，换会话拒绝）。
   MP3 直接给 HTML audio；停止/下一题不再续播；provider 失败显示具体错误。 */
function SpeakControl({ api, sessionId, questionId, revision }) {
  const [speaking, setSpeaking] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [src, setSrc] = useState('')
  const stop = () => { setSrc(''); setSpeaking(false) }
  const speak = async () => {
    setBusy(true); setError('')
    try {
      const value = await api('/interviews/speak', { sessionId, questionId, revision })
      setSrc(value.audioBase64 ? 'data:' + (value.contentType || 'audio/mpeg') + ';base64,' + value.audioBase64 : '')
      setSpeaking(Boolean(value.audioBase64))
    } catch (e) { setError(e.message); setSrc(''); setSpeaking(false) } finally { setBusy(false) }
  }
  return h('span', { 'data-interview-speak': questionId, style: { display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
    speaking ? button('停止朗读', stop, busy) : button('朗读', speak, busy),
    speaking && h('audio', { key: src, src, autoPlay: true, controls: true, style: { height: 32 }, onEnded: stop }),
    error && h('small', { role: 'alert', style: { color: '#b91c1c' } }, error))
}

function MonitorPanel({ view, act, chat, api }) {
  const readonly = view.role === 'observer' || view.state !== 'active', current = view.current, owner = view.role === 'owner'
  const save = (q = {}) => act('sessions/answer', { expectedRevision: view.revision, ...q })
  const upload = async e => {
    const files = []
    for (const file of e.target.files) {
      const bytes = new Uint8Array(await file.arrayBuffer())
      let result = ''
      for (const b of bytes) result += String.fromCharCode(b)
      files.push({ name: file.name, mime: file.type, base64: btoa(result) })
    }
    await act('upload', { files }, result => save({ value: result.files }))
  }
  return h('article', { style: box },
    line(h('h3', null, view.title), view.role, view.state, '已存版本 ' + view.revision, '进度 ' + Math.min(view.count, view.step) + ' / ' + view.count),
    h('p', null, '最近活动 ' + new Date(view.updatedAt).toLocaleString() + ' · ' + (view.stale ? '状态可能过时' : '在线伙伴 ' + view.partners)),
    view.role === 'observer' && line('只读旁观', button('申请协助', () => act('request-control', {}))),
    view.transient.map(t => h('p', { key: t.by }, '临时共享输入（未保存） · ' + JSON.stringify(t.value))),
    view.waitingFor && h('p', null, '等待 ' + view.waitingFor + ' 作答'),
    current && h('div', { key: current.id }, h('strong', null, current.label), api && h(SpeakControl, { api, sessionId: view.sessionId, questionId: current.id, revision: view.revision }),
      !readonly && !view.waitingFor && h('div', null, current.type === 'file' ? h('input', { type: 'file', multiple: true, onChange: upload }) :
        current.type === 'signature' ? '签名须前往网页端处理。' : form(q => save({ value: current.type === 'boolean' ? q.value === '1' : current.type === 'number' ? q.value === '' ? null : Number(q.value) : current.type === 'list' ? q.value.split(/[,，]/) : q.value }),
          line(current.type === 'boolean' ? select('value', [['1', '是'], ['0', '否']]) : current.type === 'choice' ? select('value', current.options.map(k => [k, k])) :
            field('value', current.type === 'list' ? '回答（多项用逗号分隔）' : '回答', ['date', 'number'].includes(current.type) ? current.type : 'text'), h('button', null, '保存本题'))),
        button('跳过', () => save({ action: 'skip' }), current.required))),
    h('h4', null, '原始回答 · 非核验事实'),
    view.questions.map(t => h('div', { key: t.id }, line(t.label, Object.hasOwn(view.answers, t.id) ? JSON.stringify(view.answers[t.id]) : '待答',
      api && h(SpeakControl, { api, sessionId: view.sessionId, questionId: t.id, revision: view.revision }),
      !readonly && Object.hasOwn(view.answers, t.id) && button('撤回', () => save({ action: 'withdraw', id: t.id }))),
      t.type === 'file' && view.answers[t.id]?.map(ref => button('下载 ' + ref.id, () => act('download', { fileId: ref.id, revision: ref.revision }, r => downloadBase64(r.base64, r.name, 'application/octet-stream', 1000)))))),
    h('details', null, h('summary', null, '回答历史与作答人'), view.history.map((item, i) => h('p', { key: i }, item.id + ' · ' + item.by + ' · ' + new Date(item.at).toLocaleString() + ' · ' + JSON.stringify(item.value)))),
    h('h4', null, '参与人与在线状态'), view.participants.map(p => h('div', { key: p.principal }, line(p.principal, p.role, p.online ? '在线' : '离线',
      owner && !readonly && p.role !== 'owner' && button('移除', () => act('participants', { action: 'remove', principal: p.principal }))))),
    owner && !readonly && h('div', null, form(q => act('participants', q), line(field('role', '角色', 'text', 'client'), field('account', '成员 ID（访客留空）'), h('button', null, '邀请参与'))),
      h('small', null, '访客用 client、observer 或表单指定角色。律师必须绑定案件成员。'),
      form(q => act('participants', { ...q, action: 'upgrade' }), line(field('principal', '临时参与人 ID'), field('account', '对应成员 ID'), h('button', null, '升级为成员身份'))),
      view.events?.map((e, i) => h('p', { key: i }, e.action + ' · ' + e.actor))),
    view.role !== 'observer' && h('div', null, h('h4', null, '聊天记录'), chat.map(m => h('p', { key: m.message_id }, m.sender_principal + ' · ' + m.scope + ' · ' + m.body,
      owner && form(q => act('complete', { action: 'verify', messageId: m.message_id, seq: m.seq, ...q }), field('decision', '律师判断'), h('button', null, '引用并核验消息')))),
      !readonly && form((q, f) => act('chat', q, () => f.reset()), line(select('scope', [['all', '全员'], ['direct', '点对点'], ...(['owner', 'lawyer'].includes(view.role) ? [['lawyers', '仅律师']] : [])]),
        field('recipient', '接收人 ID'), field('body', '消息'), h('button', null, '发言')))),
    owner && h('div', null, h('h4', null, '律师核验（与回答分开）'), form(q => act('complete', { ...q, action: 'verify' }), line(
      select('id', view.questions.map(t => [t.id, t.label])), field('decision', '独立核验意见'), h('button', null, '记录判断'))),
      view.verifications.map((r, i) => h('p', { key: i }, r.reference + ' · ' + r.decision))),
    !readonly && line(button('一次性加密暂存', () => act('stash', {})), button('可复用暂存', () => act('stash', { reusable: true })),
      owner && form(q => act('complete', { expectedRevision: view.revision, action: 'supplement', label: q.label }), field('label', '补问客户'), h('button', null, '追加必答题')),
      owner && button('确认完成', () => act('complete', { expectedRevision: view.revision })), owner && button('撤销问卷', () => act('complete', { expectedRevision: view.revision, action: 'revoke' }))))
}

function useInterviewSession({ api, caseId, sessionId, pick }) {
  const [rows, list] = useState(null), [view, show] = useState(null), [error, warn] = useState('')
  const [link, output] = useState(''), [chat, setChat] = useState([])
  const origin = rows?.publicOrigin || '', cursor = useRef(0), epoch = useRef(0)
  const query = new URLSearchParams({ caseId, sessionId })
  async function load(stamp = epoch.current) {
    const next = await api('/interviews/forms?' + query)
    if (epoch.current !== stamp) return
    list(next)
    if (!sessionId) return
    const row = await api('/interviews/monitor?' + query)
    if (epoch.current !== stamp) return
    show(row)
    if (row.state === 'active') await api('/interviews/presence', { caseId, sessionId })
    if (row.role !== 'observer') {
      const result = await api('/interviews/chat', { sessionId, caseId, after: cursor.current })
      if (epoch.current !== stamp || result.after <= cursor.current) return
      const after = cursor.current; cursor.current = result.after
      setChat(items => items.concat(result.items.filter(m => m.seq > after)))
    }
  }
  useEffect(() => {
    const stamp = ++epoch.current
    cursor.current = 0; setChat([]); show(null); list(null); warn(''); output('')
    const poll = () => load(stamp).catch(e => { if (epoch.current === stamp) { show(null); setChat([]); warn(e.message) } })
    poll()
    const timer = sessionId && setInterval(poll, 6000)
    return () => { epoch.current++; clearInterval(timer) }
  }, [sessionId, caseId])
  const makeLink = params => {
    if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(origin)) { warn('请先配置已授权 HTTPS 问卷网关，当前仅显示片段。'); output('#' + new URLSearchParams(params)); return }
    output(origin + '/share/questionnaire#' + new URLSearchParams(params))
  }
  async function act(path, q, callback) {
    const generation = epoch.current; warn('')
    try {
      const result = await api('/interviews/' + path, { caseId, sessionId, ...q })
      if (generation !== epoch.current) return
      if (result.token) makeLink({ sessionId, token: result.token })
      if (result.secret) output('#' + new URLSearchParams({ sessionId, code: result.code, secret: result.secret }))
      if (path === 'sessions') pick(result.sessionId)
      if (q.action === 'revoke') pick('')
      if (callback) await callback(result)
      if (generation === epoch.current) await load(generation)
    } catch (e) { if (generation === epoch.current) warn(e.message) }
  }
  return { rows, view, error, warn, link, output, chat, origin, makeLink, act }
}

function DefineFormDetails({ act, warn }) {
  return h('details', null, h('summary', null, '定义问卷'), form(q => {
    try { act('forms/create', { ...q, questions: JSON.parse(q.questions), allowAnonymous: !!q.allowAnonymous, expiresAt: new Date(q.expiry).getTime(), retentionHours: Number(q.hours) }) }
    catch { warn('请检查题目 JSON 格式') }
  }, line(field('title', '标题'), field('expiry', '截止时间', 'datetime-local'), field('hours', '暂存小时数', 'number', '24'), field('allowAnonymous', '允许匿名首访', 'checkbox')),
    h('p', null, '每题设置 id、label、type，支持 text、boolean、number、date、choice、list、file、signature。可指定 role、principal、sensitive、hidden、required。'),
    h('textarea', { name: 'questions', rows: 9, style: { width: '100%' }, defaultValue: example }), h('button', null, '发布问卷')))
}

export function InterviewRunner({ api, navigationTarget }) {
  const [caseId, bind] = useState(navigationTarget?.caseId || ''), [sessionId, pick] = useState(navigationTarget?.id || '')
  const { rows, view, error, warn, link, output, chat, origin, makeLink, act } = useInterviewSession({ api, caseId, sessionId, pick })
  const restore = (q, extend) => {
    const params = new URLSearchParams(q.fragment.split('#').at(-1))
    if (params.get('sessionId') !== sessionId) { warn('仅可恢复当前会话'); return }
    act('stash/' + (extend ? 'extend' : 'consume'), { code: params.get('code'), secret: params.get('secret') }, r => warn(r.expires ? '已续期' : '已恢复版本 ' + r.revision))
  }
  return h('section', { style: box }, h('h2', null, '协作问卷'),
    form(q => { bind(q.caseId); pick('') }, field('caseId', '案件 ID（可留空）', 'text', caseId), h('button', null, '切换范围')),
    h('small', null, origin || '未配置公开问卷网关'),
    error && h('p', { role: 'status' }, error),
    link && line(h('textarea', { readOnly: true, value: link, 'aria-label': '仅限本人或受邀人使用的链接' }), button('隐藏链接', () => output(''))),
    h(DefineFormDetails, { act, warn }),
    rows?.forms.map(f => h('div', { key: f.id }, line(f.title, f.id, button('开启会话', () => act('sessions', { formId: f.id })), !!f.allow_anonymous && button('生成邀请链接', () => makeLink({ formId: f.id }))))),
    h('h3', null, '会话与旁观'),
    rows?.sessions.map(s => h('div', { key: s.id }, line(s.title, s.role, s.state, 'r' + s.revision, button(s.role === 'observer' ? '只读旁观' : '继续', () => pick(s.id))))),
    sessionId && form(q => restore(q, q.extend), line(field('fragment', '暂存片段', 'password'), field('extend', '仅续期', 'checkbox'), h('button', null, '读取暂存'))),
    sessionId && h(InterviewLeaseBar, { key: sessionId, api, caseId, sessionId, view }),
    view && h(MonitorPanel, { view, act, chat, api }))
}
