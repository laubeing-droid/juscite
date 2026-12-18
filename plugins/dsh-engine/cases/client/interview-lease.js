/* P03-W14（A0455）：协作问卷独占编辑租约显示与接管。只对 exclusive 表单显示；
 * 非独占表单不渲染任何新增 UI。只读旁观者不出现写按钮（服务端亦拒写）。 */
export function createInterviewLeaseBar(React) {
const { createElement: h, useState, useEffect } = React

const bar = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, margin: '8px 0', padding: '6px 8px', border: '1px solid var(--ds-border)', borderRadius: 6 }
const btnStyle = { font: 'inherit', cursor: 'pointer' }

function InterviewLeaseBar({ api, caseId, sessionId, view }) {
  const [status, setStatus] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const principal = view?.principal || ''
  const role = view?.role || ''
  async function load() {
    if (!sessionId) return
    try {
      const value = await api('/interviews/lease-status?sessionId=' + encodeURIComponent(sessionId))
      setStatus(value)
    } catch (e) { setError(e.message) }
  }
  useEffect(() => {
    setStatus(null); setError(''); setNotice('')
    void load()
  }, [caseId, sessionId])
  useEffect(() => {
    if (!status?.exclusive || role === 'observer' || !principal) return undefined
    if (status.editorPrincipal !== principal || !status.leaseActive) return undefined
    const timer = setInterval(() => { act('heartbeat', { quiet: true }).catch(() => {}) }, 30000)
    return () => clearInterval(timer)
  }, [status?.exclusive, status?.editorPrincipal, status?.leaseActive, role, principal])
  if (!status || status.exclusive !== true) return null
  const holder = status.editorPrincipal
  const mine = Boolean(principal && holder === principal && status.leaseActive)
  const activeOther = Boolean(holder && holder !== principal && status.leaseActive)
  const observer = role === 'observer'
  async function act(kind, extra = {}) {
    setBusy(true); setError(''); setNotice('')
    try {
      const value = await api('/interviews/' + kind, { caseId, sessionId, principal, ...extra })
      if (kind === 'claim') setNotice(value.leased ? '已取得编辑租约' : '该表单非独占，继续使用版本 CAS 协作')
      if (kind === 'heartbeat') { if (!extra.quiet) setNotice('租约已续期至 ' + new Date(value.lease?.leaseUntil || 0).toLocaleTimeString()) }
      if (kind === 'checkout') setNotice(value.released ? '已退出编辑并释放租约' : '当前没有可释放的租约')
      await load()
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const claim = () => {
    if (!window.confirm('确认接管该独占问卷的编辑租约？')) return
    void act('claim')
  }
  return h('section', { 'data-interview-lease': true, 'data-lease-exclusive': 'true', style: bar, 'aria-label': '独占编辑租约' },
    h('strong', null, '独占编辑'),
    h('span', { 'data-lease-holder': holder || '' }, holder ? ('当前编辑者：' + holder + (mine ? '（本人）' : '')) : '当前无人持有租约'),
    h('span', { 'data-lease-active': String(Boolean(status.leaseActive)) },
      status.leaseActive ? ('租约有效至 ' + new Date(status.leaseUntil).toLocaleTimeString()) : (holder ? '租约已到期，可接管' : '空闲')),
    observer && h('span', { 'data-lease-readonly': true }, '只读旁观：无写权限'),
    !observer && mine && h('button', { type: 'button', 'data-lease-heartbeat': true, disabled: busy, style: btnStyle, onClick: () => act('heartbeat') }, '续约心跳'),
    !observer && mine && h('button', { type: 'button', 'data-lease-checkout': true, disabled: busy, style: btnStyle, onClick: () => act('checkout') }, '退出编辑'),
    !observer && !mine && !activeOther && h('button', { type: 'button', 'data-lease-claim': true, disabled: busy || !principal, style: btnStyle, onClick: claim }, '接管编辑'),
    !observer && activeOther && h('span', { 'data-lease-blocked': true }, '他人编辑中；待其退出或租约到期后可接管'),
    error && h('span', { role: 'alert', 'data-lease-error': true }, error),
    notice && h('span', { role: 'status', 'data-lease-notice': true }, notice))
}
return InterviewLeaseBar
}
