window.__ModuleLoader__.load({ id: '@juscite/dsh-skills/client', factory: function(require) {
  const React = require('react'), h = React.createElement, { useEffect, useState } = React
  async function api(path, body) {
    const reply = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-skills-catalog/' + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(reply.body)
    if (!reply.ok) throw new Error(value.message || value.error?.message || '技能操作未完成')
    return value
  }
  function SkillsPanel() {
    const [data, setData] = useState(null), [query, setQuery] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
    useEffect(() => { let alive = true; api('list').then(value => { if (alive) setData(value) }).catch(error => { if (alive) setError(error.message) }); return () => { alive = false } }, [])
    const act = async work => { setBusy(true); setError(''); try { setData(await work()) } catch (error) { setError(error.message) } finally { setBusy(false) } }
    const skills = (data?.skills || []).filter(skill => [skill.name, skill.id, skill.description].some(value => String(value || '').toLowerCase().includes(query.toLowerCase())))
    return h('section', { 'data-skills-panel': '', style: { font: 'inherit', color: 'var(--ds-text)', maxWidth: 960, margin: 'auto', padding: 24 } },
      h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'center' } }, h('div', null, h('h2', { style: { fontSize: 18, margin: '0 0 8px' } }, '本机技能'), h('p', { style: { fontSize: 13, color: 'var(--ds-text-muted)', margin: 0 } }, '启停沿同一技能目录生效。关闭后不会自动注入，也不能由加载工具重新启用。')), h('button', { type: 'button', disabled: busy, onClick: () => act(() => api('refresh', {})), style: control }, '刷新技能')),
      error && h('p', { role: 'alert', style: { background: 'var(--ds-surface-subtle)', padding: 12 } }, error),
      h('label', { style: { display: 'block', margin: '20px 0', fontSize: 13 } }, '搜索技能', h('input', { 'aria-label': '搜索技能', value: query, onChange: event => setQuery(event.target.value), style: { ...control, width: '100%', boxSizing: 'border-box', marginTop: 8 } })),
      data ? h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)' } }, `共 ${data.skills.length} 项，已启用 ${data.skills.filter(skill => skill.enabled !== false).length} 项`) : !error && h('p', { role: 'status' }, '正在读取本机技能…'),
      data && !skills.length && h('p', { style: { padding: '24px 0', color: 'var(--ds-text-muted)' } }, data.skills.length ? '没有匹配的技能。' : '尚未发现技能。技能包的安装与导入使用现有插件管理入口。'),
      skills.map(skill => h('div', { key: skill.id, style: { borderTop: '1px solid var(--ds-border)', padding: '16px 0', display: 'flex', gap: 20, alignItems: 'start', justifyContent: 'space-between' } }, h('div', { style: { minWidth: 0 } }, h('strong', { style: { fontSize: 14 } }, skill.name), h('p', { style: { fontSize: 13, lineHeight: 1.7, color: 'var(--ds-text-muted)', margin: '6px 0', overflowWrap: 'anywhere' } }, skill.description || '此技能未提供说明。'), h('span', { style: { fontSize: 11, color: 'var(--ds-text-muted)' } }, skill.id)), h('label', { style: { display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0, fontSize: 13 } }, h('input', { type: 'checkbox', 'aria-label': '启用' + skill.name, disabled: busy, checked: skill.enabled !== false, onChange: event => act(() => api('activation', { id: skill.id, enabled: event.target.checked })) }), skill.enabled === false ? '已关闭' : '已启用'))),
      data?.validationErrors?.length > 0 && h('p', { role: 'note', style: { fontSize: 12, color: 'var(--ds-text-muted)' } }, `${data.validationErrors.length} 项技能未通过原目录校验，未作为可用技能列出。`))
  }
  const control = { font: 'inherit', fontSize: 13, padding: '8px 12px', border: '1px solid var(--ds-border)', borderRadius: 6, background: 'var(--ds-surface-card)', color: 'var(--ds-text)' }
  return { name: 'juscite-skills-client', inject: ['slots'], apply(ctx) {
    ctx.slots.register({ name: 'sidebar.pages', key: 'skills-catalog', id: 'skills-catalog', scope: 'application', category: 'knowledge', label: '本机技能', order: 40 }, () => h(SkillsPanel))
  } }
} })
