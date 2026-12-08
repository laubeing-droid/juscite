import React from 'react'
  const h = React.createElement, { useEffect, useState } = React
  async function api(path, body) {
    const reply = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-skills-catalog/' + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(reply.body)
    if (!reply.ok) throw new Error(value.message || value.error?.message || '技能操作未完成')
    return value
  }
  // P12-W01：skills 管理面（/api/juscite-skills/*）——检视/脚本授权/隐藏/
  // 重命名/导出走这一面；与上面 catalog 面分路，错误信封形状不同（{error}）。
  async function skillsApi(path, body) {
    const reply = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-skills/' + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(reply.body)
    if (!reply.ok) throw new Error(value.error || value.message || '技能操作未完成')
    return value
  }
  // P12-W01（K0085）：导出 ZIP 落盘——base64 → Blob → 浏览器保存对话框选路径。
  function downloadZip(skillName, base64) {
    const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0))
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }))
    const link = document.createElement('a')
    link.href = url
    link.download = skillName + '.zip'
    link.click()
    URL.revokeObjectURL(url)
  }
  function SkillsPanel() {
    const [data, setData] = useState(null), [installed, setInstalled] = useState(null), [query, setQuery] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [showHidden, setShowHidden] = useState(false), [mode, setMode] = useState('on')
    const load = async () => {
      const [list, state] = await Promise.all([api('list'), skillsApi('state')])
      setData(list)
      setInstalled(state)
    }
    useEffect(() => { let alive = true; load().catch(error => { if (alive) setError(error.message) }); return () => { alive = false } }, [])
    const act = async work => { setBusy(true); setError(''); try { await work(); await load() } catch (error) { setError(error.message) } finally { setBusy(false) } }
    const installOf = skill => (installed?.skills || []).find(entry => entry.name === skill.name || entry.name === skill.id)
    // A0044：默认列表不出现已隐藏技能；「查看隐藏」开关切换 hidden 过滤。
    const skills = (data?.skills || []).filter(skill => [skill.name, skill.id, skill.description].some(value => String(value || '').toLowerCase().includes(query.toLowerCase())))
      .filter(skill => showHidden || skill.hidden !== true)
    return h('section', { 'data-skills-panel': '', style: { font: 'inherit', color: 'var(--ds-text)', maxWidth: 960, margin: 'auto', padding: 24 } },
      h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'center' } }, h('div', null, h('h2', { style: { fontSize: 18, margin: '0 0 8px' } }, '本机技能'), h('p', { style: { fontSize: 13, color: 'var(--ds-text-muted)', margin: 0 } }, '启停沿同一技能目录生效。关闭后不会自动注入，也不能由加载工具重新启用。')),
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0 } },
          h('label', { style: { display: 'flex', gap: 4, alignItems: 'center', fontSize: 13 } }, '注入模式',
            h('select', { 'aria-label': '注入模式', value: mode, disabled: busy, onChange: event => { const next = event.target.value; setMode(next); act(() => api('activation', { mode: next })) }, style: control },
              h('option', { value: 'on' }, 'on'), h('option', { value: 'dry' }, 'dry'), h('option', { value: 'off' }, 'off'))),
          h('label', { style: { display: 'flex', gap: 4, alignItems: 'center', fontSize: 13 } }, h('input', { type: 'checkbox', 'aria-label': '查看隐藏', disabled: busy, checked: showHidden, onChange: event => setShowHidden(event.target.checked) }), '查看隐藏'),
          h('button', { type: 'button', disabled: busy, onClick: () => act(() => api('refresh', {})), style: control }, '刷新技能'))),
      error && h('p', { role: 'alert', style: { background: 'var(--ds-surface-subtle)', padding: 12 } }, error),
      h('label', { style: { display: 'block', margin: '20px 0 8px', fontSize: 13 } }, '搜索技能', h('input', { 'aria-label': '搜索技能', value: query, onChange: event => setQuery(event.target.value), style: { ...control, width: '100%', boxSizing: 'border-box', marginTop: 8 } })),
      // A0943：外部候选只作参考，安装一律走本机导入。
      h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)', margin: '0 0 16px' } }, '外部候选技能只作参考，安装一律走本机导入。'),
      data ? h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)' } }, `共 ${data.skills.length} 项，已启用 ${data.skills.filter(skill => skill.enabled !== false).length} 项`) : !error && h('p', { role: 'status' }, '正在读取本机技能…'),
      data && !skills.length && h('p', { style: { padding: '24px 0', color: 'var(--ds-text-muted)' } }, data.skills.length ? '没有匹配的技能。' : '尚未发现技能。技能包的安装与导入使用现有插件管理入口。'),
      skills.map(skill => {
        const own = installOf(skill)
        const hints = own?.riskHints
        return h('div', { key: skill.id, style: { borderTop: '1px solid var(--ds-border)', padding: '16px 0', display: 'flex', gap: 20, alignItems: 'start', justifyContent: 'space-between' } },
          h('div', { style: { minWidth: 0 } },
            h('strong', { style: { fontSize: 14 } }, skill.name),
            skill.hidden === true && h('span', { style: { marginLeft: 8, fontSize: 11, color: 'var(--ds-text-muted)', background: 'var(--ds-surface-subtle)', padding: '2px 8px', borderRadius: 4 } }, '已隐藏'),
            h('p', { style: { fontSize: 13, lineHeight: 1.7, color: 'var(--ds-text-muted)', margin: '6px 0', overflowWrap: 'anywhere' } }, skill.description || '此技能未提供说明。'),
            h('span', { style: { fontSize: 11, color: 'var(--ds-text-muted)' } }, skill.id),
            own && h('div', { style: { display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' } },
              h('button', { type: 'button', disabled: busy, style: control, onClick: () => { const title = window.prompt('新标题', own.title || skill.name); if (title && title.trim()) act(() => skillsApi('rename', { name: own.name, title: title.trim() })) } }, '重命名'),
              h('button', { type: 'button', disabled: busy, style: control, onClick: () => act(async () => { const value = await skillsApi('export', { name: own.name }); downloadZip(own.name, value.zip) }) }, '导出 ZIP'),
              own.scripts && h('label', { style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 } },
                h('input', { type: 'checkbox', 'aria-label': '脚本授权' + skill.name, disabled: busy, checked: own.scriptsAuthorized === true, onChange: event => act(() => skillsApi('authorize', { name: own.name, scriptsAuthorized: event.target.checked })) }), '脚本授权'),
              hints && h('span', { style: { fontSize: 11, color: 'var(--ds-text-muted)' } }, `hooks ${hints.hooks} · 脚本 ${own.scripts?.count ?? 0} · 外链 ${hints.externalUrls}`))),
          h('label', { style: { display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0, fontSize: 13 } },
            own && h('label', { style: { display: 'flex', gap: 4, alignItems: 'center', marginRight: 8 } }, h('input', { type: 'checkbox', 'aria-label': '隐藏' + skill.name, disabled: busy, checked: skill.hidden === true, onChange: event => act(() => skillsApi('hidden', { name: own.name, hidden: event.target.checked })) }), '隐藏'),
            h('input', { type: 'checkbox', 'aria-label': '启用' + skill.name, disabled: busy, checked: skill.enabled !== false, onChange: event => act(() => api('activation', { id: skill.id, enabled: event.target.checked })) }), skill.enabled === false ? '已关闭' : '已启用'))
      }),
      data?.validationErrors?.length > 0 && h('p', { role: 'note', style: { fontSize: 12, color: 'var(--ds-text-muted)' } }, `${data.validationErrors.length} 项技能未通过原目录校验，未作为可用技能列出。`))
  }
  const control = { font: 'inherit', fontSize: 13, padding: '8px 12px', border: '1px solid var(--ds-border)', borderRadius: 6, background: 'var(--ds-surface-card)', color: 'var(--ds-text)' }
  export default { name: 'juscite-skills-client', inject: ['slots'], apply(ctx) {
    ctx.slots.register({ name: 'sidebar.pages', key: 'skills-catalog', id: 'skills-catalog', scope: 'application', category: 'knowledge', label: '本机技能', order: 40 }, () => h(SkillsPanel))
  } }
