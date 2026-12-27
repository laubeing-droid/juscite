import React from 'react'
import { control, docsApi, downloadMaterialBytes, formatBytes, skillsApi, triggerBlobDownload } from './client-api.js'

const h = React.createElement
const { useEffect, useState } = React

function renderField(title, value, change, multi = false, disabled = false) {
  return h('label', { style: { display: 'grid', gap: 4 } }, title, h(multi ? 'textarea' : 'input', {
    value: value || '', rows: multi ? 5 : undefined, disabled, onChange: (e) => change(e.target.value), style: control,
  }))
}

async function uploadMaterialFile(file, skillName) {
  const buffer = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let offset = 0; offset < buffer.length; offset += 0x8000) binary += String.fromCharCode(...buffer.subarray(offset, offset + 0x8000))
  await skillsApi('materials', { skill: skillName, name: file.name, dataBase64: btoa(binary) })
}

function MaterialRow({ material, onPreview, onDownload, onRemove }) {
  return h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0', flexWrap: 'wrap' } },
    h('span', { style: { fontSize: 13, overflowWrap: 'anywhere' } }, material.name),
    h('span', { style: { fontSize: 11, color: 'var(--ds-text-muted)' } }, formatBytes(material.sizeBytes) + ' · ' + material.createdAt + (material.derivedCount > 0 ? ' · 衍生 ' + material.derivedCount + ' 件' : '')),
    h('button', { type: 'button', style: control, onClick: () => onPreview(material) }, '预览'),
    h('button', { type: 'button', style: control, onClick: () => onDownload(material) }, '下载原件'),
    h('button', { type: 'button', style: control, onClick: () => onRemove(material) }, '移除'))
}

export function SkillMaterials({ skillName }) {
  const [materials, setMaterials] = useState(null), [message, setMessage] = useState('')
  const [previewText, setPreviewText] = useState(null), [previewName, setPreviewName] = useState(''), [previewError, setPreviewError] = useState('')
  const load = async () => setMaterials((await skillsApi('materials?skill=' + encodeURIComponent(skillName))).materials || [])
  useEffect(() => { let alive = true; load().catch((e) => { if (alive) setMessage(e.message) }); return () => { alive = false } }, [])
  const upload = async (event) => {
    const file = event.target.files[0]; event.target.value = ''
    if (!file) return
    setMessage('正在上传 ' + file.name + '…')
    try { await uploadMaterialFile(file, skillName); setMessage(''); await load() } catch (e) { setMessage(e.message) }
  }
  const preview = async (material) => {
    setPreviewError(''); setPreviewText(null); setPreviewName(material.name)
    try {
      const { bytes } = await downloadMaterialBytes(skillName, material)
      try { setPreviewText(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, 4096)).slice(0, 2000)) }
      catch { setPreviewError('二进制原件不提供文本预览，请下载原件校对原始字节') }
    } catch (e) { setPreviewError(e.message) }
  }
  const download = async (material) => {
    try { const { bytes, name } = await downloadMaterialBytes(skillName, material); triggerBlobDownload(bytes, name, 'application/octet-stream') }
    catch (e) { setPreviewError(material.name + '：' + e.message) }
  }
  const remove = async (material) => {
    if (!window.confirm('移除托管材料「' + material.name + '」？将同时清除其衍生附件缓存（' + (material.derivedCount || 0) + ' 件）。')) return
    if (!window.confirm('再次确认移除？托管副本删除后不可恢复；你的原输入文件不受影响。')) return
    try {
      await skillsApi('materials/remove', { skill: skillName, id: material.id })
      if (previewName === material.name) { setPreviewText(null); setPreviewName('') }
      await load()
    } catch (e) { setMessage(e.message) }
  }
  return h('div', { 'data-skill-materials': skillName, style: { margin: '12px 0 4px', padding: 12, border: '1px solid var(--ds-border)', borderRadius: 6, background: 'var(--ds-surface-subtle)' } },
    h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)', margin: '0 0 8px' } }, '私有材料按技能托管在数据目录（skills-materials），与技能包资源分库存放、分清单；不进入模型指令、资源检索或默认上下文。上传会复制为托管副本，你的原文件不动。'),
    materials === null && h('p', { role: 'status', style: { fontSize: 12 } }, '正在读取托管材料…'),
    materials !== null && materials.length === 0 && h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)' } }, '该技能还没有托管材料。'),
    materials !== null && materials.map((material) => h(MaterialRow, { key: material.id, material, onPreview: preview, onDownload: download, onRemove: remove })),
    h('label', { style: { display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 13, marginTop: 8 } }, '上传托管副本', h('input', { type: 'file', 'aria-label': '上传托管副本', onChange: upload })),
    message && h('p', { role: 'alert', style: { fontSize: 12 } }, message),
    previewName && (previewError
      ? h('p', { role: 'alert', style: { fontSize: 12 } }, previewName + '：' + previewError)
      : previewText !== null && h('pre', { style: { fontSize: 12, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', background: 'var(--ds-surface-card)', padding: 8, marginTop: 8 } }, previewName + ' 预览（前 2000 字符）：\n' + previewText)))
}

function parseMethodConfig(meta) {
  try {
    const config = JSON.parse(meta)
    if (!config || typeof config !== 'object' || Array.isArray(config)) return null
    if (['tools', 'steps', 'requiredConnectors', 'templateIds'].some((k) => config[k] !== undefined && !Array.isArray(config[k]))) return null
    if (config.steps?.some((step) => !step)) return null
    return config
  } catch { return null }
}

function PersonasEditor({ people, person, setPerson, updatePerson, button }) {
  return h('details', null, h('summary', null, '伙伴人格 · ' + (people.find((p) => p.default)?.name || '')),
    ...people.map((p) => button(p.name + ' v' + p.revision, () => setPerson(p))),
    button('新建人格', () => setPerson({})), button('恢复内置', () => updatePerson('restore-builtin')),
    person && h('div', null,
      ...Object.entries({ name: '姓名', avatar: '头像符号', instructions: '指令' }).map(([key, label]) => renderField(label, person[key], (v) => setPerson({ ...person, [key]: v }), key === 'instructions')),
      button('保存人格', () => updatePerson('save')),
      person.id && button('设为默认', () => updatePerson('set-default')),
      person.id && !person.builtin && button('停用并隐藏', () => updatePerson('disable')),
      person.id && !person.builtin && button('删除人格', () => updatePerson('delete'))))
}

function MethodTypedFields({ edit, setEdit, config, patch, stepEdit, rows, docQuery, setDocQuery, documents, setDocuments, button }) {
  return h('div', null,
    edit.assetType === 'agent' && h('div', null,
      h('select', { style: control, 'aria-label': '范围', value: config.scope || 'global', onChange: (e) => patch({ scope: e.target.value }) }, h('option', { value: 'global' }, '全局'), h('option', { value: 'corpus' }, '指定资料库')),
      config.scope === 'corpus' && renderField('资料库编号', config.scopeId, (v) => patch({ scopeId: v })),
      renderField('工具白名单（英文逗号分隔）', (config.tools || []).join(','), (v) => patch({ tools: v.split(',').filter(Boolean) })),
      renderField('偏好模型', config.preferredLlm, (v) => patch({ preferredLlm: v })),
      h('details', null, h('summary', null, '默认文档角色 · 升版后须重新选择并保存'),
        (edit.bindDocuments ?? edit.documentBindings ?? []).map((b) => h('p', { key: b.documentId }, b.documentId + ' · 文档 v' + b.documentRevision + ' · 角色 ' + (b.roleRevision ? 'v' + b.roleRevision : '待确认'))),
        renderField('文档标题', docQuery, setDocQuery), button('查找文档', async () => setDocuments((await docsApi('documents?query=' + encodeURIComponent(docQuery))).documents)),
        button('解除全部绑定', () => setEdit({ ...edit, bindDocuments: [] })),
        ...documents.map((r) => h('label', { key: r.id }, h('input', {
          type: 'checkbox', checked: edit.bindDocuments?.some((b) => b.documentId === r.id) || false,
          onChange: (e) => {
            const next = (edit.bindDocuments || []).filter((b) => b.documentId !== r.id)
            if (e.target.checked) next.push({ documentId: r.id, documentRevision: r.revision, caseId: r.case_id })
            setEdit({ ...edit, bindDocuments: next })
          },
        }), r.title + ' · ' + r.id + ' v' + r.revision)),
        edit.bindDocuments && h('p', null, '本次保存将仅绑定以上勾选文档。'))),
    edit.assetType === 'skill' && h('label', null, '用途 ', h('select', { style: control, value: config.type || 'skill', onChange: (e) => patch({ type: e.target.value }) },
      h('option', { value: 'skill' }, '通用技能'), h('option', { value: 'prompt' }, '提示词'), h('option', { value: 'transcript_correction' }, '转写纠词提示词')),
      config.type === 'transcript_correction' && h('span', null, '在配置的 replacementRules 列表填写 find、replace、caseSensitive')),
    edit.assetType === 'workflow' && h('div', null, ...(config.steps || []).map((step, i) => h('div', { key: i }, '步骤 ' + (i + 1),
      h('select', { style: control, value: step.assetId, onChange: (e) => stepEdit(i, { assetId: e.target.value }) }, h('option', { value: '' }, '选择启用代理'), ...rows.filter((r) => r.enabled && r.assetType === 'agent').map((r) => h('option', { key: r.assetId, value: r.assetId }, r.title + ' · ' + r.assetId))),
      renderField('指令', step.instructions, (v) => stepEdit(i, { instructions: v })), button('移除步骤', () => patch({ steps: config.steps.filter((s, n) => n !== i) })))),
      button('新增步骤', () => patch({ steps: [...(config.steps || []), { assetId: '' }] }))))
}

function MethodReadOnlyDetails({ edit, rows, config, jurisdiction, setJurisdiction, refresh, setNotice, button }) {
  return h('div', null, rows.find((r) => r.assetId === edit.assetId)?.source,
    config?.method && h('div', null, config.method.gap, ...config.unverifiedLegal.map((v) => h('p', { key: v }, v))),
    config?.preset && h('p', null, '步骤上限：' + (Number.isInteger(config.preset.steps) ? config.preset.steps : '未设置')),
    config?.expert && h('p', null, '已装：' + config.availableSkills.join('、') + ' · 缺少：' + config.missingSkills.join('、')),
    config?.installName && h('div', null, renderField('本次任务法域', jurisdiction, setJurisdiction),
      button('安装内容包', async () => { await skillsApi('install', { builtinId: edit.assetId }); await refresh(); setNotice('已安装 ' + config.installName) })),
    ...(config?.references || []).map((ref) => h('details', { key: ref.name }, h('summary', null, ref.name), h('pre', { style: { whiteSpace: 'pre-wrap' } }, ref.text))))
}

function MethodEditorFieldset(props) {
  const { edit, setEdit, busy, rows, config, meta, setMeta, patch, stepEdit, files, setFiles, stages, selected, setSelected, stageList, original, refs, setRefs, jurisdiction, setJurisdiction, docQuery, setDocQuery, documents, setDocuments, sessionId, drafts, setDrafts, save, insertApplicationDraft, setToken, setNotice, refresh, act, button } = props
  const copyToPersonal = () => {
    const { availability, packId, packVersion, packSource, packMembers, ...personal } = config
    setMeta(JSON.stringify(personal, null, 2)); setEdit({ ...edit, assetId: '', expectedRevision: undefined, readOnly: false })
  }
  const uploadStageDocx = (event) => act(async () => {
    const file = event.target.files[0]; if (!file) return
    let binary = ''; for (const b of new Uint8Array(await file.arrayBuffer())) binary += String.fromCharCode(b)
    await docsApi('templates/stage', { session_id: sessionId, filename: file.name, contentBase64: btoa(binary) }); setSelected([]); await stageList()
  })
  return h('fieldset', { disabled: busy, style: { display: 'grid', gap: 8, marginTop: 12 } },
    h('legend', null, edit.assetType + ' · ' + (edit.expectedRevision ? 'v' + edit.expectedRevision : '草稿')),
    renderField('稳定编号', edit.assetId, (v) => setEdit({ ...edit, assetId: v }), false, !!edit.expectedRevision),
    renderField('标题', edit.title, (v) => setEdit({ ...edit, title: v }), false, edit.readOnly || edit.retry),
    edit.readOnly && h(MethodReadOnlyDetails, { edit, rows, config, jurisdiction, setJurisdiction, refresh, setNotice, button }),
    renderField('正文', edit.body, (v) => setEdit({ ...edit, body: v }), true, edit.readOnly || edit.retry),
    !edit.readOnly && !edit.retry && config && h(MethodTypedFields, { edit, setEdit, config, patch, stepEdit, rows, docQuery, setDocQuery, documents, setDocuments, button }),
    config?.requiredConnectors?.length > 0 && h('p', null, '未核实连接器 ' + config.requiredConnectors.join('、')),
    config?.templateIds?.map((id) => h('span', { key: id }, button('从模板生成副本 ' + id, async () => {
      const result = await skillsApi('assets/instantiate-template', { assetId: edit.assetId, templateId: id, packId: config.packId })
      setNotice('已生成独立副本 ' + result.render.id + (result.missing.length ? '，待补 ' + result.missing.join('、') : ''))
    }))),
    renderField('配置 JSON · steps 引用 assetId，tools 仅声明，practiceAreaIds 为领域编号', meta, setMeta, true, edit.readOnly || edit.retry),
    h('details', null, h('summary', null, '预览差异'), h('pre', { style: { whiteSpace: 'pre-wrap' } }, '原稿\n' + original + '\n草稿\n' + edit.body + '\n附档变更\n' + files)),
    renderField('待引用的材料编号', refs, setRefs),
    edit.readOnly ? button('复制到个人草稿', copyToPersonal) : sessionId && !edit.retry && h('div', null,
      renderField('会话附档变更 JSON · path 为 references/文件.md，填写 content 或 remove', files, setFiles, true),
      h('label', null, '暂存 DOCX 模板 ', h('input', { type: 'file', accept: '.docx', onChange: uploadStageDocx })), button('刷新暂存', stageList),
      ...stages.filter((r) => r.status !== 'committed').map((r) => h('label', { key: r.id }, h('input', { type: 'checkbox', checked: selected.includes(r.id), onChange: (e) => setSelected(e.target.checked ? [...selected, r.id] : selected.filter((id) => id !== r.id)) }), (r.file_name || r.filename) + ' ' + r.status))),
    h('div', null,
      !edit.readOnly && !edit.retry && sessionId && button('暂存本会话', () => setDrafts([...drafts.filter((d) => d.edit.draftId !== edit.draftId), { edit, meta, files, selected, original }])),
      !edit.readOnly && !edit.retry && button('保存方法', () => save(false), files !== '[]' || selected.length > 0),
      !edit.readOnly && sessionId && button(edit.retry ? '重试未采纳模板' : '采纳会话草稿', () => save(true)),
      edit.expectedRevision && config?.plaintextReviewed !== false && insertApplicationDraft && button('只填入对话框', async () => {
        const result = await skillsApi('assets/prepare-role-turn', { assetId: edit.assetId, jurisdiction })
        insertApplicationDraft((config?.builtin ? result.instructions : '$' + result.assetId) + (refs.trim() ? '\n材料引用 ' + refs.trim() : ''))
      }),
      edit.expectedRevision && !edit.readOnly && button('移入回收站', async () => {
        if (!window.confirm('删除 ' + edit.assetId + '？')) return
        setToken((await skillsApi('assets/delete', edit)).token); setEdit(null); await refresh()
      }), button('关闭草稿', () => setEdit(null))))
}

function MethodFilterBar({ people, person, setPerson, updatePerson, inventory, filter, setFilter, family, setFamily, type, setType, pack, setPack, packs, area, setArea, counts, token, setToken, open, setEdit, refresh, button }) {
  return h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBlock: 12 } },
    h(PersonasEditor, { people, person, setPerson, updatePerson, button }),
    inventory && h('span', null, '预置代理 ' + inventory.agents + '（阶段限定 ' + inventory.hidden + '） · SKILL.md 文件 ' + inventory.files + ' · 目录载入 ' + inventory.loaded + ' · 重复 ' + inventory.duplicate + ' · 不可用 ' + inventory.unavailable),
    renderField('搜索方法', filter, setFilter),
    h('select', { style: control, value: family, 'aria-label': '预置来源', onChange: (e) => { setFamily(e.target.value); setPack(''); setEdit(null) } },
      ...Object.entries({ '': '按方法类型', agents: '预置代理', experts: '法律专家', criminal: '刑辩模板', content: '法律内容包', knowledge: '知识 OS', office: '办公方法', encrypted: '加密元数据', reviewed: '已读参考', workflow_std: 'WORKFLOW_STD 参考' }).map(([k, v]) => h('option', { key: k, value: k }, v))),
    h('select', { style: control, value: type, 'aria-label': '方法类型', onChange: (e) => { setFamily(''); setType(e.target.value) } },
      ...Object.entries({ skill: '技能与提示词', agent: '代理', workflow: '工作流', playbook: '办案剧本' }).map(([k, v]) => h('option', { key: k, value: k }, v))),
    h('select', { style: control, 'aria-label': '工作流包', value: pack, onChange: (e) => { setPack(e.target.value); setType('workflow'); setEdit(null) } },
      h('option', { value: '' }, '全部包'), ...packs.map((id) => h('option', { key: id, value: id }, id))),
    button('新建方法', () => open()),
    token && button('恢复上次删除', async () => { await skillsApi('restore', { token }); setToken(''); await refresh() }),
    h('select', { style: control, value: area, 'aria-label': '执业领域', onChange: (e) => setArea(e.target.value) },
      h('option', { value: '' }, '全部领域'), ...(counts?.matchedAreas || []).map((a) => h('option', { key: a.id, value: a.id }, a.id + ' · ' + a.count))))
}

export function Methods({ sessionId, insertApplicationDraft, refresh, state, showHidden }) {
  const [family, setFamily] = useState(''), [filter, setFilter] = useState(''), [inventory, setInventory] = useState(null)
  const [people, setPeople] = useState([]), [person, setPerson] = useState(null), [jurisdiction, setJurisdiction] = useState('')
  const [rows, setRows] = useState([]), [type, setType] = useState('skill'), [edit, setEdit] = useState(null)
  const [meta, setMeta] = useState('{}'), [files, setFiles] = useState('[]'), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const [stages, setStages] = useState([]), [selected, setSelected] = useState([]), [area, setArea] = useState(''), [counts, setCounts] = useState(null)
  const [docQuery, setDocQuery] = useState(''), [documents, setDocuments] = useState([])
  const [token, setToken] = useState(''), [original, setOriginal] = useState(''), [refs, setRefs] = useState('')
  const [drafts, setDrafts] = useState([]), [pack, setPack] = useState(''), [packPath, setPackPath] = useState('')
  const packs = [...new Set(rows.map((r) => r.packId).filter(Boolean))], config = parseMethodConfig(meta)
  const patch = (change) => setMeta(JSON.stringify({ ...config, ...change }, null, 2))
  const stepEdit = (i, change) => patch({ steps: config.steps.map((s, n) => (n === i ? { ...s, ...change } : s)) })
  useEffect(() => {
    let live = true
    Promise.all([skillsApi('assets'), skillsApi('personas'), skillsApi('method-counts?areas=' + encodeURIComponent(area))]).then(([r, p, c]) => {
      if (live) { setInventory(r.inventory); setPeople(p.personas); setRows(r.assets); setCounts(c) }
    }).catch((e) => { if (live) setNotice(e.message) })
    return () => { live = false }
  }, [state, area])
  const act = async (work) => { setBusy(true); setNotice(''); try { await work() } catch (e) { setNotice(e.message) } finally { setBusy(false) } }
  const button = (text, work, disabled = false) => h('button', { type: 'button', style: control, disabled: busy || disabled, onClick: () => act(work) }, text)
  const stageList = async () => setStages((await docsApi('templates/stage?session_id=' + encodeURIComponent(sessionId))).items)
  const updatePerson = async (action) => {
    const target = action === 'restore-builtin' ? people.find((p) => p.builtin) : person
    const result = await skillsApi('personas', { ...target, expectedRevision: target?.revision, action })
    setPeople(result.personas); setPerson(null)
  }
  const open = async (row) => {
    const asset = row ? (await skillsApi('assets?id=' + encodeURIComponent(row.assetId) + (pack ? '&pack=' + encodeURIComponent(pack) : ''))).asset : { assetType: type, body: '' }
    const { assetId, assetType, title, body, revision, readOnly, enabled, hidden, source, description, workshop, updatedAt, installedAt, documentBindings, ...details } = asset
    if (!row && type === 'workflow') details.steps = [{ assetId: rows.find((r) => r.enabled && r.assetType === 'agent')?.assetId || '' }]
    setOriginal(body || ''); setRefs(''); setDocuments([]); setDocQuery('')
    if (!row) details.practiceAreaIds = []
    setMeta(JSON.stringify(details, null, 2)); setFiles('[]'); setSelected([]); setStages([])
    setEdit({ assetId, assetType, title, body, documentBindings, expectedRevision: revision, readOnly, draftId: crypto.randomUUID() })
    if (sessionId) await stageList()
  }
  const save = async (adopt) => {
    if (!config) throw new Error('请检查配置 JSON 中的列表及步骤')
    const input = { ...config, ...edit, ...(adopt ? { files: JSON.parse(files), stageIds: selected, sessionId } : {}) }
    const out = await skillsApi('assets/' + (adopt ? 'adopt-workshop-draft' : edit.expectedRevision ? 'update' : 'create'), input)
    if (out.partial) { setNotice('方法和 ' + out.adopted.length + ' 项模板已采纳，模板待重试 ' + out.retry.map((r) => r.id + ' ' + r.reason).join('、')); setEdit({ ...edit, expectedRevision: out.asset.revision, retry: true }) }
    else { setDrafts(drafts.filter((d) => d.edit.draftId !== edit.draftId)); setEdit(null); setNotice('已保存 ' + out.asset.assetId + ' · v' + out.asset.revision) }
    await refresh()
  }
  const visibleRows = rows.filter((r) => (!pack || r.packId === pack) && (family ? r.family === family : r.assetType === type) && [r.title, r.assetId, r.description].join(' ').toLowerCase().includes(filter.toLowerCase()) && (!r.hidden || showHidden) && (!area || r.practiceAreaIds?.includes(area)))
  return h('details', { style: { marginBlock: 16, padding: 12, border: '1px solid var(--ds-border)', borderRadius: 8 } },
    h('summary', null, '方法工坊 · 本机可用 ' + (counts?.totalCount ?? '…') + ' · 未归类 ' + (counts?.unclassified ?? '…')),
    h(MethodFilterBar, { people, person, setPerson, updatePerson, inventory, filter, setFilter, family, setFamily, type, setType, pack, setPack, packs, area, setArea, counts, token, setToken, open, setEdit, refresh, button }),
    h('details', null, h('summary', null, '导入本机工作流包'), renderField('本机 -pack 目录', packPath, setPackPath),
      button('确认导入', async () => { const result = await skillsApi('assets/create', { packPath }); await refresh(); setPack(result.packId); setType('workflow'); setPackPath('') }, !packPath)),
    counts?.partial?.length > 0 && h('p', null, '目录有未读取项目 ' + counts.partial.join('、')),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: 180, overflow: 'auto' } },
      ...visibleRows.map((r) => h('span', { key: r.assetId }, button(r.title + ' · ' + r.assetId + ' v' + r.revision + (r.enabled ? '' : '（停用）'), () => open(r))))),
    area && h('p', null, '匹配 ' + (counts?.matchedCount || 0) + ' 项 ', ...(counts?.sampleMethods || []).map((r) => h('span', { key: r.assetId }, button(r.title, () => open(r))))),
    drafts.length > 0 && h('div', { style: { color: 'var(--ds-text-muted)' } }, '本会话未采纳 ', ...drafts.map((d) => h('span', { key: d.edit.draftId }, button(d.edit.title || d.edit.assetId, async () => { setEdit(d.edit); setMeta(d.meta); setFiles(d.files); setSelected(d.selected); setOriginal(d.original); await stageList() })))),
    notice && h('p', { role: 'status' }, notice),
    edit && h(MethodEditorFieldset, { edit, setEdit, busy, rows, config, meta, setMeta, patch, stepEdit, files, setFiles, stages, selected, setSelected, stageList, original, refs, setRefs, jurisdiction, setJurisdiction, docQuery, setDocQuery, documents, setDocuments, sessionId, drafts, setDrafts, save, insertApplicationDraft, setToken, setNotice, refresh, act, button }))
}
