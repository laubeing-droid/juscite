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
  // P02-W56（A0630）：现 docs 文档列表选择器数据面（需材料动作拿稳定文档
  // ID/revision 用；与 docs 客户端同一 API 基路径，不自建第二文档面）。
  async function docsApi(path, body) {
    const reply = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-docs/' + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(reply.body)
    if (!reply.ok) throw new Error(value.error || value.message || '文书操作未完成')
    return value
  }
  // P02-W56（A0630）：快捷动作启停/排序面板——列表由服务端按现 catalog 过滤
  // （绑定技能已卸载/停用的动作不回视图，旧动作不能绕过重新注入）；启停/排序/
  // 改名走 quick-actions 偏好面；启动把「明确选 Skill + 用户输入」交 onAskAgent
  // owner prop 发既有对话（docs 页同款 owner prop，不另起对话面/第二加载器）。
  function QuickActionsPanel({ onAskAgent } = {}) {
    const [actions, setActions] = useState(null), [skills, setSkills] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const [newSkill, setNewSkill] = useState(''), [newTitle, setNewTitle] = useState(''), [newPrompt, setNewPrompt] = useState(''), [newNeedsMaterial, setNewNeedsMaterial] = useState(false)
    const [picking, setPicking] = useState(null), [docQuery, setDocQuery] = useState(''), [docs, setDocs] = useState(null)
    const load = async () => {
      const [list, catalogList] = await Promise.all([skillsApi('quick-actions?surface=app'), api('list')])
      setActions(list.actions || [])
      setSkills((catalogList.skills || []).filter(skill => skill.enabled !== false))
    }
    useEffect(() => { let alive = true; load().catch(error => { if (alive) setError(error.message) }); return () => { alive = false } }, [])
    const act = async work => { setBusy(true); setError(''); try { await work(); await load() } catch (error) { setError(error.message) } finally { setBusy(false) } }
    const create = () => act(async () => {
      if (!newSkill) throw new Error('请选择要绑定的技能')
      await skillsApi('quick-actions', { skillId: newSkill, ...(newTitle.trim() ? { title: newTitle.trim() } : {}), prompt: newPrompt, needsMaterial: newNeedsMaterial, order: (actions || []).length })
      setNewTitle(''); setNewPrompt(''); setNewNeedsMaterial(false)
    })
    const patch = (id, fields) => act(() => skillsApi('quick-actions/update', { id, ...fields }))
    const move = (action, direction) => act(async () => {
      const at = actions.findIndex(item => item.id === action.id)
      const neighbor = actions[at + direction]
      if (!neighbor) return
      await skillsApi('quick-actions/update', { id: action.id, order: neighbor.order })
      await skillsApi('quick-actions/update', { id: neighbor.id, order: action.order })
    })
    const rename = action => { const title = window.prompt('新名称', action.title); if (title && title.trim()) patch(action.id, { title: title.trim() }) }
    const run = async action => {
      if (!onAskAgent) throw new Error('当前工作台尚未接入对话')
      if (!action.needsMaterial) { await onAskAgent('@' + action.skillId + ' ' + action.prompt); return }
      // 需材料动作：先经现 docs 文档列表选择器拿稳定文档 ID/revision，再发既有对话。
      setDocQuery(''); setDocs(null); setPicking(action)
    }
    const searchDocs = async () => { const value = await docsApi('documents?query=' + encodeURIComponent(docQuery)); setDocs(value.documents || []) }
    const launchWith = async doc => {
      const action = picking
      if (!action || !onAskAgent) return
      setPicking(null)
      await onAskAgent('@' + action.skillId + ' 处理文档 ' + doc.title + '（document_id=' + doc.id + '，revision=' + doc.revision + '）\n' + action.prompt)
    }
    return h('section', { 'data-quick-actions-panel': '', style: { font: 'inherit', color: 'var(--ds-text)', maxWidth: 960, margin: 'auto', padding: 24 } },
      h('h2', { style: { fontSize: 18, margin: '0 0 8px' } }, '快捷动作'),
      h('p', { style: { fontSize: 13, color: 'var(--ds-text-muted)', margin: '0 0 16px' } }, '一键启动已装技能。绑定的技能卸载或停用后动作自动隐藏；停用的动作不消失，可再启用。'),
      error && h('p', { role: 'alert', style: { background: 'var(--ds-surface-subtle)', padding: 12 } }, error),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '0 0 16px' } },
        h('select', { 'aria-label': '选择技能', value: newSkill, disabled: busy, onChange: event => setNewSkill(event.target.value), style: control },
          h('option', { value: '' }, '选择技能…'),
          (skills || []).map(skill => h('option', { key: skill.id, value: skill.id }, skill.name))),
        h('input', { 'aria-label': '动作名称', placeholder: '动作名称（缺省用技能名）', value: newTitle, disabled: busy, onChange: event => setNewTitle(event.target.value), style: control }),
        h('input', { 'aria-label': '提示词', placeholder: '提示词', value: newPrompt, disabled: busy, onChange: event => setNewPrompt(event.target.value), style: { ...control, flex: 1, minWidth: 160 } }),
        h('label', { style: { display: 'flex', gap: 4, alignItems: 'center', fontSize: 13 } }, h('input', { type: 'checkbox', 'aria-label': '需材料', disabled: busy, checked: newNeedsMaterial, onChange: event => setNewNeedsMaterial(event.target.checked) }), '需材料'),
        h('button', { type: 'button', disabled: busy, onClick: create, style: control }, '新建动作')),
      actions === null && h('p', { role: 'status' }, '正在读取快捷动作…'),
      actions !== null && actions.length === 0 && h('p', { style: { padding: '16px 0', color: 'var(--ds-text-muted)' } }, '还没有快捷动作。'),
      (actions || []).map((action, index) => h('div', { key: action.id, style: { borderTop: '1px solid var(--ds-border)', padding: '12px 0', display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' } },
        h('div', { style: { minWidth: 0 } },
          h('strong', { style: { fontSize: 14 } }, action.title),
          h('span', { style: { fontSize: 11, color: 'var(--ds-text-muted)', marginLeft: 8 } }, '@' + action.skillId + (action.needsMaterial ? ' · 需材料' : '')),
          action.prompt && h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)', margin: '4px 0 0', overflowWrap: 'anywhere' } }, action.prompt)),
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0 } },
          h('button', { type: 'button', 'aria-label': '启动' + action.title, disabled: busy, style: control, onClick: () => run(action) }, '启动'),
          h('button', { type: 'button', 'aria-label': '上移' + action.title, disabled: busy || index === 0, style: control, onClick: () => move(action, -1) }, '↑'),
          h('button', { type: 'button', 'aria-label': '下移' + action.title, disabled: busy || index === actions.length - 1, style: control, onClick: () => move(action, 1) }, '↓'),
          h('button', { type: 'button', disabled: busy, style: control, onClick: () => rename(action) }, '改名'),
          h('label', { style: { display: 'flex', gap: 4, alignItems: 'center', fontSize: 13 } },
            h('input', { type: 'checkbox', 'aria-label': '启用' + action.title, disabled: busy, checked: action.enabled !== false, onChange: event => patch(action.id, { enabled: event.target.checked }) }), action.enabled === false ? '已停用' : '已启用'),
          h('button', { type: 'button', disabled: busy, style: control, onClick: () => { if (window.confirm('删除快捷动作「' + action.title + '」？')) act(() => skillsApi('quick-actions/delete', { id: action.id })) } }, '删除')))),
      picking && h('div', { role: 'dialog', 'aria-label': '选择材料文档', style: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50 } },
        h('div', { style: { background: 'var(--ds-surface-card)', border: '1px solid var(--ds-border)', borderRadius: 8, padding: 20, maxWidth: 560, width: '90%', maxHeight: '70vh', overflow: 'auto' } },
          h('h3', { style: { fontSize: 15, margin: '0 0 8px' } }, '为「' + picking.title + '」选择材料文档'),
          h('div', { style: { display: 'flex', gap: 8, margin: '0 0 12px' } },
            h('input', { 'aria-label': '搜索文档', value: docQuery, onChange: event => setDocQuery(event.target.value), style: { ...control, flex: 1 } }),
            h('button', { type: 'button', onClick: searchDocs, style: control }, '搜索')),
          docs === null && h('p', { role: 'status', style: { fontSize: 13 } }, '输入关键词搜索现文书库…'),
          docs !== null && docs.length === 0 && h('p', { style: { fontSize: 13, color: 'var(--ds-text-muted)' } }, '没有匹配的文档。'),
          (docs || []).map(doc => h('div', { key: doc.id, style: { display: 'flex', justifyContent: 'space-between', gap: 8, padding: '6px 0', borderTop: '1px solid var(--ds-border)' } },
            h('span', { style: { fontSize: 13, overflowWrap: 'anywhere' } }, doc.title + '（rev ' + doc.revision + '）'),
            h('button', { type: 'button', style: control, onClick: () => launchWith(doc) }, '选择并启动'))),
          h('div', { style: { marginTop: 12 } }, h('button', { type: 'button', style: control, onClick: () => setPicking(null) }, '取消')))))
  }
  export default { name: 'juscite-skills-client', inject: ['slots'], apply(ctx) {
    ctx.slots.register({ name: 'sidebar.pages', key: 'skills-catalog', id: 'skills-catalog', scope: 'application', category: 'knowledge', label: '本机技能', order: 40 }, () => h(SkillsPanel))
    // P02-W56（A0630）：快捷动作面板新挂载点（独立 sidebar 页；owner props 含
    // 宿主 onAskAgent——同一 factory 打回原 client.js，不加第二 React/新加载器）。
    ctx.slots.register({ name: 'sidebar.pages', key: 'skills-quick-actions', id: 'skills-quick-actions', scope: 'application', category: 'knowledge', label: '快捷动作', order: 41 }, props => h(QuickActionsPanel, props))
  } }
