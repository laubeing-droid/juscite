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
  function formatBytes(sizeBytes) {
    if (sizeBytes >= 1024 * 1024) return (sizeBytes / 1024 / 1024).toFixed(1) + ' MB'
    if (sizeBytes >= 1024) return (sizeBytes / 1024).toFixed(1) + ' KB'
    return sizeBytes + ' B'
  }
  // P01-W57（K0086）：下载原件并校对原始字节——base64 经壳 IPC 文本通道，解出
  // 后 sha256 与托管副本登记值比对，不一致具名中止（不交付改字节）。
  async function downloadMaterialBytes(skillName, material) {
    const value = await skillsApi('materials/download?skill=' + encodeURIComponent(skillName) + '&id=' + encodeURIComponent(material.id) + '&format=base64')
    const bytes = Uint8Array.from(atob(value.dataBase64), character => character.charCodeAt(0))
    const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('')
    if (digest !== value.material.sha256) throw new Error('下载字节与托管副本 sha256 不一致，已中止交付')
    return { bytes, name: value.material.name }
  }
  // P01-W57（K0086）：技能详情材料区——已托管私有材料（名称/大小/时间）、预览
  // 原件、下载原件（校对原始字节）、确认移除（二次确认并提示将清衍生件）。
  // 分区说明：托管副本存技能数据根（skills-materials），与技能包资源分库存放、
  // 分清单；不入模型指令、资源检索或默认上下文；上传复制为托管副本，原文件不动。
  function SkillMaterials({ skillName }) {
    const [materials, setMaterials] = useState(null), [message, setMessage] = useState(''), [previewText, setPreviewText] = useState(null), [previewName, setPreviewName] = useState(''), [previewError, setPreviewError] = useState('')
    const load = async () => {
      const value = await skillsApi('materials?skill=' + encodeURIComponent(skillName))
      setMaterials(value.materials || [])
    }
    useEffect(() => { let alive = true; load().catch(error => { if (alive) setMessage(error.message) }); return () => { alive = false } }, [])
    const upload = async event => {
      const file = event.target.files[0]
      event.target.value = ''
      if (!file) return
      setMessage('正在上传 ' + file.name + '…')
      try {
        const buffer = new Uint8Array(await file.arrayBuffer())
        let binary = ''
        for (let offset = 0; offset < buffer.length; offset += 0x8000) binary += String.fromCharCode(...buffer.subarray(offset, offset + 0x8000))
        await skillsApi('materials', { skill: skillName, name: file.name, dataBase64: btoa(binary) })
        setMessage('')
        await load()
      } catch (error) { setMessage(error.message) }
    }
    const preview = async material => {
      setPreviewError(''); setPreviewText(null); setPreviewName(material.name)
      try {
        const { bytes } = await downloadMaterialBytes(skillName, material)
        try {
          setPreviewText(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, 4096)).slice(0, 2000))
        } catch {
          setPreviewError('二进制原件不提供文本预览，请下载原件校对原始字节')
        }
      } catch (error) { setPreviewError(error.message) }
    }
    const download = async material => {
      try {
        const { bytes, name } = await downloadMaterialBytes(skillName, material)
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
        const link = document.createElement('a')
        link.href = url
        link.download = name
        link.click()
        URL.revokeObjectURL(url)
      } catch (error) { setPreviewError(material.name + '：' + error.message) }
    }
    const remove = async material => {
      if (!window.confirm('移除托管材料「' + material.name + '」？将同时清除其衍生附件缓存（' + (material.derivedCount || 0) + ' 件）。')) return
      if (!window.confirm('再次确认移除？托管副本删除后不可恢复；你的原输入文件不受影响。')) return
      try {
        await skillsApi('materials/remove', { skill: skillName, id: material.id })
        if (previewName === material.name) { setPreviewText(null); setPreviewName('') }
        await load()
      } catch (error) { setMessage(error.message) }
    }
    return h('div', { 'data-skill-materials': skillName, style: { margin: '12px 0 4px', padding: 12, border: '1px solid var(--ds-border)', borderRadius: 6, background: 'var(--ds-surface-subtle)' } },
      h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)', margin: '0 0 8px' } }, '私有材料按技能托管在数据目录（skills-materials），与技能包资源分库存放、分清单；不进入模型指令、资源检索或默认上下文。上传会复制为托管副本，你的原文件不动。'),
      materials === null && h('p', { role: 'status', style: { fontSize: 12 } }, '正在读取托管材料…'),
      materials !== null && materials.length === 0 && h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)' } }, '该技能还没有托管材料。'),
      materials !== null && materials.map(material => h('div', { key: material.id, style: { display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0', flexWrap: 'wrap' } },
        h('span', { style: { fontSize: 13, overflowWrap: 'anywhere' } }, material.name),
        h('span', { style: { fontSize: 11, color: 'var(--ds-text-muted)' } }, formatBytes(material.sizeBytes) + ' · ' + material.createdAt + (material.derivedCount > 0 ? ' · 衍生 ' + material.derivedCount + ' 件' : '')),
        h('button', { type: 'button', style: control, onClick: () => preview(material) }, '预览'),
        h('button', { type: 'button', style: control, onClick: () => download(material) }, '下载原件'),
        h('button', { type: 'button', style: control, onClick: () => remove(material) }, '移除'))),
      h('label', { style: { display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 13, marginTop: 8 } }, '上传托管副本', h('input', { type: 'file', 'aria-label': '上传托管副本', onChange: upload })),
      message && h('p', { role: 'alert', style: { fontSize: 12 } }, message),
      previewName && (previewError
        ? h('p', { role: 'alert', style: { fontSize: 12 } }, previewName + '：' + previewError)
        : previewText !== null && h('pre', { style: { fontSize: 12, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', background: 'var(--ds-surface-card)', padding: 8, marginTop: 8 } }, previewName + ' 预览（前 2000 字符）：\n' + previewText)))
  }
  function SkillsPanel() {
    const [data, setData] = useState(null), [installed, setInstalled] = useState(null), [query, setQuery] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [showHidden, setShowHidden] = useState(false), [mode, setMode] = useState('on'), [materialsOpen, setMaterialsOpen] = useState(null)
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
        return h('div', { key: skill.id },
          h('div', { style: { borderTop: '1px solid var(--ds-border)', padding: '16px 0', display: 'flex', gap: 20, alignItems: 'start', justifyContent: 'space-between' } },
          h('div', { style: { minWidth: 0 } },
            h('strong', { style: { fontSize: 14 } }, skill.name),
            skill.hidden === true && h('span', { style: { marginLeft: 8, fontSize: 11, color: 'var(--ds-text-muted)', background: 'var(--ds-surface-subtle)', padding: '2px 8px', borderRadius: 4 } }, '已隐藏'),
            h('p', { style: { fontSize: 13, lineHeight: 1.7, color: 'var(--ds-text-muted)', margin: '6px 0', overflowWrap: 'anywhere' } }, skill.description || '此技能未提供说明。'),
            h('span', { style: { fontSize: 11, color: 'var(--ds-text-muted)' } }, skill.id),
            own && h('div', { style: { display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' } },
              h('button', { type: 'button', disabled: busy, style: control, onClick: () => { const title = window.prompt('新标题', own.title || skill.name); if (title && title.trim()) act(() => skillsApi('rename', { name: own.name, title: title.trim() })) } }, '重命名'),
              h('button', { type: 'button', disabled: busy, style: control, onClick: () => act(async () => { const value = await skillsApi('export', { name: own.name }); downloadZip(own.name, value.zip) }) }, '导出 ZIP'),
              h('button', { type: 'button', 'aria-label': '材料' + skill.name, style: control, onClick: () => setMaterialsOpen(materialsOpen === skill.id ? null : skill.id) }, materialsOpen === skill.id ? '收起材料' : '材料'),
              own.scripts && h('label', { style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 } },
                h('input', { type: 'checkbox', 'aria-label': '脚本授权' + skill.name, disabled: busy, checked: own.scriptsAuthorized === true, onChange: event => act(() => skillsApi('authorize', { name: own.name, scriptsAuthorized: event.target.checked })) }), '脚本授权'),
              hints && h('span', { style: { fontSize: 11, color: 'var(--ds-text-muted)' } }, `hooks ${hints.hooks} · 脚本 ${own.scripts?.count ?? 0} · 外链 ${hints.externalUrls}`))),
          h('label', { style: { display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0, fontSize: 13 } },
            own && h('label', { style: { display: 'flex', gap: 4, alignItems: 'center', marginRight: 8 } }, h('input', { type: 'checkbox', 'aria-label': '隐藏' + skill.name, disabled: busy, checked: skill.hidden === true, onChange: event => act(() => skillsApi('hidden', { name: own.name, hidden: event.target.checked })) }), '隐藏'),
            h('input', { type: 'checkbox', 'aria-label': '启用' + skill.name, disabled: busy, checked: skill.enabled !== false, onChange: event => act(() => api('activation', { id: skill.id, enabled: event.target.checked })) }), skill.enabled === false ? '已关闭' : '已启用')),
          own && materialsOpen === skill.id && h(SkillMaterials, { skillName: own.name }))
      }),
      data?.validationErrors?.length > 0 && h('p', { role: 'note', style: { fontSize: 12, color: 'var(--ds-text-muted)' } }, `${data.validationErrors.length} 项技能未通过原目录校验，未作为可用技能列出。`))
  }
  const control = { font: 'inherit', fontSize: 13, padding: '8px 12px', border: '1px solid var(--ds-border)', borderRadius: 6, background: 'var(--ds-surface-card)', color: 'var(--ds-text)' }
  export default { name: 'juscite-skills-client', inject: ['slots'], apply(ctx) {
    ctx.slots.register({ name: 'sidebar.pages', key: 'skills-catalog', id: 'skills-catalog', scope: 'application', category: 'knowledge', label: '本机技能', order: 40 }, () => h(SkillsPanel))
  } }
