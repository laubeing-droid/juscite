/* Business settings remain in the existing workspace plugin. */
window.__ModuleLoader__.load({ id: '@juscite/dsh-workspace/client', factory: function (require) {
  const React = require('react'), h = React.createElement
  const { useState, useEffect } = React
  const url = '/v1/dsh/plugin-api/api/juscite-workspace/profile'
  const eventName = 'juscite:professional-profile-changed'
  const labels = { name: '姓名', role: '身份', firm: '律师事务所或单位', license: '证号', phone: '联系电话', city: '所在城市', email: '电子邮箱', wechat: '微信号' }
  const control = { font: 'inherit', color: 'var(--ds-text)', background: 'var(--ds-surface-card)', border: '1px solid var(--ds-border)', borderRadius: 6, padding: '8px 12px' }
  async function request(body) {
    const r = await window.dsGui.runtimeRequest(url, body ? 'POST' : 'GET', body ? JSON.stringify(body) : undefined)
    const value = JSON.parse(r.body)
    if (!r.ok || value.ok === false) throw new Error(value.message || value.error?.message || '资料操作未完成')
    return value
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
            h('button', { type: 'button', disabled: busy, style: control, onClick: () => setDraft(null) }, '取消')))))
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
  return { name: 'juscite-workspace-client', inject: ['slots'], apply(ctx) {
    ctx.slots.register({ name: 'sidebar.pages', key: 'juscite-workspace-profile', id: 'juscite-workspace-profile', scope: 'application', category: 'desktop', settingsTab: true, label: '我的资料', order: 0 }, () => h(Profile))
    ctx.slots.register({ name: 'sidebar.identity', id: 'juscite-workspace-identity', scope: 'application', order: 0 }, () => h(Identity))
  } }
} })
