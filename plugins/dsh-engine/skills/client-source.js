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
  function Methods({sessionId,insertApplicationDraft,refresh,state,showHidden}) {
    const [family,setFamily]=useState(''),[filter,setFilter]=useState(''),[inventory,setInventory]=useState(null)
    const [people,setPeople]=useState([]),[person,setPerson]=useState(null),[jurisdiction,setJurisdiction]=useState('')
    const updatePerson=async action=>{
      const target=action==='restore-builtin'?people.find(p=>p.builtin):person
      const result=await skillsApi('personas',{...target,expectedRevision:target?.revision,action})
      setPeople(result.personas);setPerson(null)
    }
    const [rows,setRows]=useState([]),[type,setType]=useState('skill'),[edit,setEdit]=useState(null)
    const [meta,setMeta]=useState('{}'),[files,setFiles]=useState('[]'),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
    const [stages,setStages]=useState([]),[selected,setSelected]=useState([]),[area,setArea]=useState(''),[counts,setCounts]=useState(null)
    const [docQuery,setDocQuery]=useState(''),[documents,setDocuments]=useState([])
    const [token,setToken]=useState(''),[original,setOriginal]=useState(''),[refs,setRefs]=useState('')
    const [drafts,setDrafts]=useState([]),[pack,setPack]=useState(''),[packPath,setPackPath]=useState('')
    const packs=[...new Set(rows.map(r=>r.packId).filter(Boolean))]
    let config
    try{config=JSON.parse(meta)}catch{config=null}
    if(!config||typeof config!=='object'||Array.isArray(config)||['tools','steps','requiredConnectors','templateIds'].some(k=>config[k]!==undefined&&!Array.isArray(config[k]))||config.steps?.some(step=>!step))config=null
    const patch=change=>setMeta(JSON.stringify({...config,...change},null,2))
    const stepEdit=(i,change)=>patch({steps:config.steps.map((s,n)=>n===i?{...s,...change}:s)})
    useEffect(()=>{
      let live=true
      Promise.all([skillsApi('assets'),skillsApi('personas'),skillsApi('method-counts?areas='+encodeURIComponent(area))]).then(([r,p,c])=>{
        if(live){setInventory(r.inventory);setPeople(p.personas);setRows(r.assets);setCounts(c)}
      }).catch(e=>{if(live)setNotice(e.message)})
      return ()=>{live=false}
    },[state,area])
    const act=async work=>{setBusy(true);setNotice('');try{await work()}catch(e){setNotice(e.message)}finally{setBusy(false)}}
    const button=(text,work,disabled=false)=>h('button',{type:'button',style:control,disabled:busy||disabled,onClick:()=>act(work)},text)
    const field=(title,value,change,multi=false,disabled=false)=>h('label',{style:{display:'grid',gap:4}},title,h(multi?'textarea':'input',{value:value||'',rows:multi?5:undefined,disabled,onChange:e=>change(e.target.value),style:control}))
    const stageList=async()=>setStages((await docsApi('templates/stage?session_id='+encodeURIComponent(sessionId))).items)
    const open=async row=>{
      const asset=row?(await skillsApi('assets?id='+encodeURIComponent(row.assetId)+(pack?'&pack='+encodeURIComponent(pack):''))).asset:{assetType:type,body:''}
      const {assetId,assetType,title,body,revision,readOnly,enabled,hidden,source,description,workshop,updatedAt,installedAt,documentBindings,...details}=asset
      if(!row&&type==='workflow')details.steps=[{assetId:rows.find(r=>r.enabled&&r.assetType==='agent')?.assetId||''}]
      setOriginal(body||'');setRefs('');setDocuments([]);setDocQuery('')
      if(!row)details.practiceAreaIds=[];setMeta(JSON.stringify(details,null,2));setFiles('[]');setSelected([]);setStages([])
      setEdit({assetId,assetType,title,body,documentBindings,expectedRevision:revision,readOnly,draftId:crypto.randomUUID()})
      if(sessionId)await stageList()
    }
    const save=async adopt=>{
      if(!config)throw new Error('请检查配置 JSON 中的列表及步骤')
      const input={...config,...edit}
      if(adopt)Object.assign(input,{files:JSON.parse(files),stageIds:selected,sessionId})
      const out=await skillsApi('assets/'+(adopt?'adopt-workshop-draft':edit.expectedRevision?'update':'create'),input)
      if(out.partial){
        setNotice('方法和 '+out.adopted.length+' 项模板已采纳，模板待重试 '+out.retry.map(r=>r.id+' '+r.reason).join('、'))
        setEdit({...edit,expectedRevision:out.asset.revision,retry:true})
      }else{setDrafts(drafts.filter(d=>d.edit.draftId!==edit.draftId));setEdit(null);setNotice('已保存 '+out.asset.assetId+' · v'+out.asset.revision)}
      await refresh()
    }
    return h('details',{style:{marginBlock:16,padding:12,border:'1px solid var(--ds-border)',borderRadius:8}},
      h('summary',null,'方法工坊 · 本机可用 '+(counts?.totalCount??'…')+' · 未归类 '+(counts?.unclassified??'…')),
      h('div',{style:{display:'flex',gap:8,flexWrap:'wrap',marginBlock:12}},
        h('details',null,h('summary',null,'伙伴人格 · '+(people.find(p=>p.default)?.name||'')),
          ...people.map(p=>button(p.name+' v'+p.revision,()=>setPerson(p))),
          button('新建人格',()=>setPerson({})),button('恢复内置',()=>updatePerson('restore-builtin')),
          person&&h('div',null,...Object.entries({name:'姓名',avatar:'头像符号',instructions:'指令'}).map(([key,label])=>field(label,person[key],v=>setPerson({...person,[key]:v}),key==='instructions')),
            button('保存人格',()=>updatePerson('save')),person.id&&button('设为默认',()=>updatePerson('set-default')),person.id&&!person.builtin&&button('停用并隐藏',()=>updatePerson('disable')),person.id&&!person.builtin&&button('删除人格',()=>updatePerson('delete')))),
        inventory&&h('span',null,'预置代理 '+inventory.agents+'（阶段限定 '+inventory.hidden+'） · SKILL.md 文件 '+inventory.files+' · 目录载入 '+inventory.loaded+' · 重复 '+inventory.duplicate+' · 不可用 '+inventory.unavailable),
        field('搜索方法',filter,setFilter),
        h('select',{style:control,value:family,'aria-label':'预置来源',onChange:e=>{setFamily(e.target.value);setPack('');setEdit(null)}},
          ...Object.entries({'':'按方法类型',agents:'预置代理',experts:'法律专家',criminal:'刑辩模板',content:'法律内容包',knowledge:'知识 OS',office:'办公方法',encrypted:'加密元数据',reviewed:'已读参考',workflow_std:'WORKFLOW_STD 参考'}).map(([k,v])=>h('option',{key:k,value:k},v))),
        h('select',{style:control,value:type,'aria-label':'方法类型',onChange:e=>{setFamily('');setType(e.target.value)}},...Object.entries({skill:'技能与提示词',agent:'代理',workflow:'工作流',playbook:'办案剧本'}).map(([k,v])=>h('option',{key:k,value:k},v))),
        h('select',{style:control,'aria-label':'工作流包',value:pack,onChange:e=>{setPack(e.target.value);setType('workflow');setEdit(null)}},h('option',{value:''},'全部包'),...packs.map(id=>h('option',{key:id,value:id},id))),
        button('新建方法',()=>open()),token&&button('恢复上次删除',async()=>{await skillsApi('restore',{token});setToken('');await refresh()}),
        h('select',{style:control,value:area,'aria-label':'执业领域',onChange:e=>setArea(e.target.value)},h('option',{value:''},'全部领域'),...(counts?.matchedAreas||[]).map(a=>h('option',{key:a.id,value:a.id},a.id+' · '+a.count)))),
      h('details',null,h('summary',null,'导入本机工作流包'),field('本机 -pack 目录',packPath,setPackPath),
        button('确认导入',async()=>{const result=await skillsApi('assets/create',{packPath});await refresh();setPack(result.packId);setType('workflow');setPackPath('')},!packPath)),
      counts?.partial?.length>0&&h('p',null,'目录有未读取项目 '+counts.partial.join('、')),
      h('div',{style:{display:'flex',flexWrap:'wrap',gap:6,maxHeight:180,overflow:'auto'}},
        ...rows.filter(r=>(!pack||r.packId===pack)&&(family?r.family===family:r.assetType===type)&&[r.title,r.assetId,r.description].join(' ').toLowerCase().includes(filter.toLowerCase())&&(!r.hidden||showHidden)&&(!area||r.practiceAreaIds?.includes(area))).map(r=>h('span',{key:r.assetId},button(r.title+' · '+r.assetId+' v'+r.revision+(r.enabled?'':'（停用）'),()=>open(r))))),
      area&&h('p',null,'匹配 '+(counts?.matchedCount||0)+' 项 ',...(counts?.sampleMethods||[]).map(r=>h('span',{key:r.assetId},button(r.title,()=>open(r))))),
      drafts.length>0&&h('div',{style:{color:'var(--ds-text-muted)'}},'本会话未采纳 ',...drafts.map(d=>h('span',{key:d.edit.draftId},button(d.edit.title||d.edit.assetId,async()=>{
        setEdit(d.edit);setMeta(d.meta);setFiles(d.files);setSelected(d.selected);setOriginal(d.original);await stageList()
      })))),
      notice&&h('p',{role:'status'},notice),
      edit&&h('fieldset',{disabled:busy,style:{display:'grid',gap:8,marginTop:12}},h('legend',null,edit.assetType+' · '+(edit.expectedRevision?'v'+edit.expectedRevision:'草稿')),
        field('稳定编号',edit.assetId,v=>setEdit({...edit,assetId:v}),false,!!edit.expectedRevision),
        field('标题',edit.title,v=>setEdit({...edit,title:v}),false,edit.readOnly||edit.retry),
        edit.readOnly&&h('div',null,rows.find(r=>r.assetId===edit.assetId)?.source,
          config?.method&&h('div',null,config.method.gap,...config.unverifiedLegal.map(v=>h('p',{key:v},v))),
          config?.preset&&h('p',null,'步骤上限：'+(Number.isInteger(config.preset.steps)?config.preset.steps:'未设置')),
          config?.expert&&h('p',null,'已装：'+config.availableSkills.join('、')+' · 缺少：'+config.missingSkills.join('、')),
          config?.installName&&h('div',null,field('本次任务法域',jurisdiction,setJurisdiction),button('安装内容包',async()=>{await skillsApi('install',{builtinId:edit.assetId});await refresh();setNotice('已安装 '+config.installName)})),
          ...(config?.references||[]).map(ref=>h('details',{key:ref.name},h('summary',null,ref.name),h('pre',{style:{whiteSpace:'pre-wrap'}},ref.text)))),
        field('正文',edit.body,v=>setEdit({...edit,body:v}),true,edit.readOnly||edit.retry),
        !edit.readOnly&&!edit.retry&&config&&h('div',null,
          edit.assetType==='agent'&&h('div',null,
            h('select',{style:control,'aria-label':'范围',value:config.scope||'global',onChange:e=>patch({scope:e.target.value})},h('option',{value:'global'},'全局'),h('option',{value:'corpus'},'指定资料库')),
            config.scope==='corpus'&&field('资料库编号',config.scopeId,v=>patch({scopeId:v})),
            field('工具白名单（英文逗号分隔）',(config.tools||[]).join(','),v=>patch({tools:v.split(',').filter(Boolean)})),
            field('偏好模型',config.preferredLlm,v=>patch({preferredLlm:v})),
            h('details',null,h('summary',null,'默认文档角色 · 升版后须重新选择并保存'),
              (edit.bindDocuments??edit.documentBindings??[]).map(b=>h('p',{key:b.documentId},b.documentId+' · 文档 v'+b.documentRevision+' · 角色 '+(b.roleRevision?'v'+b.roleRevision:'待确认'))),
              field('文档标题',docQuery,setDocQuery),button('查找文档',async()=>setDocuments((await docsApi('documents?query='+encodeURIComponent(docQuery))).documents)),
              button('解除全部绑定',()=>setEdit({...edit,bindDocuments:[]})),
              ...documents.map(r=>h('label',{key:r.id},h('input',{type:'checkbox',checked:edit.bindDocuments?.some(b=>b.documentId===r.id)||false,
                onChange:e=>{const next=(edit.bindDocuments||[]).filter(b=>b.documentId!==r.id)
                  if(e.target.checked)next.push({documentId:r.id,documentRevision:r.revision,caseId:r.case_id})
                  setEdit({...edit,bindDocuments:next})
                }}),r.title+' · '+r.id+' v'+r.revision)),
              edit.bindDocuments&&h('p',null,'本次保存将仅绑定以上勾选文档。'))),
          edit.assetType==='skill'&&h('label',null,'用途 ',h('select',{style:control,value:config.type||'skill',onChange:e=>patch({type:e.target.value})},
            h('option',{value:'skill'},'通用技能'),h('option',{value:'prompt'},'提示词'),h('option',{value:'transcript_correction'},'转写纠词提示词')),
            config.type==='transcript_correction'&&h('span',null,'在配置的 replacementRules 列表填写 find、replace、caseSensitive')),
          edit.assetType==='workflow'&&h('div',null,...(config.steps||[]).map((step,i)=>h('div',{key:i},'步骤 '+(i+1),
            h('select',{style:control,value:step.assetId,onChange:e=>stepEdit(i,{assetId:e.target.value})},h('option',{value:''},'选择启用代理'),...rows.filter(r=>r.enabled&&r.assetType==='agent').map(r=>h('option',{key:r.assetId,value:r.assetId},r.title+' · '+r.assetId))),
            field('指令',step.instructions,v=>stepEdit(i,{instructions:v})),button('移除步骤',()=>patch({steps:config.steps.filter((s,n)=>n!==i)})))),
            button('新增步骤',()=>patch({steps:[...(config.steps||[]),{assetId:''}]})))),
        config?.requiredConnectors?.length>0&&h('p',null,'未核实连接器 '+config.requiredConnectors.join('、')),
        config?.templateIds?.map(id=>h('span',{key:id},button('从模板生成副本 '+id,async()=>{
          const result=await skillsApi('assets/instantiate-template',{assetId:edit.assetId,templateId:id,packId:config.packId})
          setNotice('已生成独立副本 '+result.render.id+(result.missing.length?'，待补 '+result.missing.join('、'):''))
        }))),
        field('配置 JSON · steps 引用 assetId，tools 仅声明，practiceAreaIds 为领域编号',meta,setMeta,true,edit.readOnly||edit.retry),
        h('details',null,h('summary',null,'预览差异'),h('pre',{style:{whiteSpace:'pre-wrap'}},'原稿\n'+original+'\n草稿\n'+edit.body+'\n附档变更\n'+files)),
        field('待引用的材料编号',refs,setRefs),
        edit.readOnly?button('复制到个人草稿',()=>{
          const {availability,packId,packVersion,packSource,packMembers,...personal}=config
          setMeta(JSON.stringify(personal,null,2));setEdit({...edit,assetId:'',expectedRevision:undefined,readOnly:false})
        }):
          sessionId&&!edit.retry&&h('div',null,
            field('会话附档变更 JSON · path 为 references/文件.md，填写 content 或 remove',files,setFiles,true),
            h('label',null,'暂存 DOCX 模板 ',h('input',{type:'file',accept:'.docx',onChange:event=>act(async()=>{
              const file=event.target.files[0];if(!file)return
              let binary='';for(const b of new Uint8Array(await file.arrayBuffer()))binary+=String.fromCharCode(b)
              await docsApi('templates/stage',{session_id:sessionId,filename:file.name,contentBase64:btoa(binary)});setSelected([]);await stageList()
            })})),button('刷新暂存',stageList),...stages.filter(r=>r.status!=='committed').map(r=>h('label',{key:r.id},h('input',{type:'checkbox',checked:selected.includes(r.id),onChange:e=>setSelected(e.target.checked?[...selected,r.id]:selected.filter(id=>id!==r.id))}),(r.file_name||r.filename)+' '+r.status))),
        h('div',null,
          !edit.readOnly&&!edit.retry&&sessionId&&button('暂存本会话',()=>setDrafts([...drafts.filter(d=>d.edit.draftId!==edit.draftId),{edit,meta,files,selected,original}])),
          !edit.readOnly&&!edit.retry&&button('保存方法',()=>save(false),files!=='[]'||selected.length>0),
          !edit.readOnly&&sessionId&&button(edit.retry?'重试未采纳模板':'采纳会话草稿',()=>save(true)),
          edit.expectedRevision&&config?.plaintextReviewed!==false&&insertApplicationDraft&&button('只填入对话框',async()=>{
            const result=await skillsApi('assets/prepare-role-turn',{assetId:edit.assetId,jurisdiction})
            insertApplicationDraft((config?.builtin?result.instructions:'$'+result.assetId)+(refs.trim()?'\n材料引用 '+refs.trim():''))
          }),
          edit.expectedRevision&&!edit.readOnly&&button('移入回收站',async()=>{
            if(!window.confirm('删除 '+edit.assetId+'？'))return
            setToken((await skillsApi('assets/delete',edit)).token);setEdit(null);await refresh()
          }),button('关闭草稿',()=>setEdit(null)))))
  }
  // P13-W45（U0026/C097/A0917）：本机目录导入区——壳原生选件通道只回路径，
  // 『预览』走 /preview 离线显示名称/版本/文件清单/风险（不触安装、不产生安装
  // 记录），『开始安装』走 /install-jobs/start 拿 jobId 后每 2 秒轮询阶段至终态。
  function LocalInstallPanel({ refresh }) {
    const [path, setPath] = useState(''), [preview, setPreview] = useState(null), [job, setJob] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const act = async work => { setBusy(true); setError(''); try { await work() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const pick = () => act(async () => {
      const bridge = window.dsGui
      if (!bridge || typeof bridge.pickSkillInstallSource !== 'function') throw new Error('当前壳不支持选择技能包，请直接输入本机路径')
      const result = await bridge.pickSkillInstallSource()
      if (!result || result.canceled || !result.path) return
      setPath(result.path); setPreview(null); setJob(null)
    })
    const runPreview = () => act(async () => { setPreview(await skillsApi('preview', { path })); setJob(null) })
    const startInstall = () => act(async () => {
      const started = await skillsApi('install-jobs/start', { sourcePath: path })
      setPreview(null)
      setJob({ jobId: started.jobId, status: started.status, stages: [], error: null, installed: null })
    })
    useEffect(() => {
      if (!job?.jobId) return
      let alive = true
      const timer = setInterval(async () => {
        try {
          const value = await skillsApi('install-jobs/status', { jobId: job.jobId })
          if (!alive || !value.job) return
          setJob(value.job)
          if (['completed', 'failed', 'interrupted'].includes(value.job.status)) {
            clearInterval(timer)
            if (value.job.status === 'completed') await refresh()
          }
        } catch (e) { if (alive) setError('轮询失败：' + e.message) }
      }, 2000)
      return () => { alive = false; clearInterval(timer) }
    }, [job?.jobId])
    const stageText = job ? [job.status, ...(job.stages || [])].filter((value, index, all) => all.indexOf(value) === index).join(' → ') : ''
    return h('details', { 'data-skills-local-import': '', style: { marginBlock: 12 } },
      h('summary', null, '本机目录导入（预览 → 异步安装）'),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBlock: 8 } },
        h('input', { 'aria-label': '技能包路径', placeholder: '本机技能目录或 .zip 绝对路径', value: path, disabled: busy, onChange: e => setPath(e.target.value), style: { ...control, flex: 1, minWidth: 220 } }),
        h('button', { type: 'button', disabled: busy, style: control, onClick: pick }, '选择目录/ZIP'),
        h('button', { type: 'button', disabled: busy || !path, style: control, onClick: runPreview }, '预览'),
        h('button', { type: 'button', disabled: busy || !path, style: control, onClick: startInstall }, '开始安装')),
      preview && h('div', { 'data-skills-preview': '', style: { fontSize: 12, background: 'var(--ds-surface-subtle)', padding: 8, borderRadius: 6 } },
        h('p', { style: { margin: '0 0 4px' } }, '名称 ' + (preview.title || preview.name) + ' · 版本 ' + (preview.version || '?') + ' · 文件 ' + preview.fileCount + ' 个 · 渠道声明 ' + (preview.channelDeclared ? '有' : '无') + (preview.shadowsInstalled ? ' · 同名已装（装上即覆盖）' : '')),
        h('p', { style: { margin: '0 0 4px', color: 'var(--ds-text-muted)' } }, '风险：hooks ' + preview.risks.riskHints.hooks + ' · 脚本 ' + preview.risks.scripts.count + ' · 可执行 ' + preview.risks.riskHints.executables + ' · 外链 ' + preview.risks.riskHints.externalUrls),
        h('details', null, h('summary', null, '文件清单（前 20 项）'), ...(preview.files || []).slice(0, 20).map(file => h('div', { key: file.relative }, file.relative + (file.isScript ? '（脚本）' : ''))))),
      job && h('p', { 'data-skills-install-job': '', role: 'status', style: { fontSize: 12 } },
        '安装作业 ' + job.jobId.slice(0, 8) + '：' + stageText + (job.error ? ' · ' + job.error : '') + (job.installed ? ' · 已装 ' + job.installed.skillName : '')),
      error && h('p', { role: 'alert', style: { fontSize: 12 } }, error))
  }
  // P13-W45（U0107/K0451）：资产区——已导入工作流包带 owner/read/edit 徽标与
  // jurisdiction 标签；read=只读共享项可执行、可另存副本（-copy），不可改原资产。
  function ImportedAssetsPanel({ insertApplicationDraft }) {
    const [rows, setRows] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const load = async () => setRows((await skillsApi('assets/list')).assets || [])
    useEffect(() => { let alive = true; load().catch(e => { if (alive) setError(e.message) }); return () => { alive = false } }, [])
    const act = async work => { setBusy(true); setError(''); try { await work(); await load() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const run = row => act(async () => {
      const result = await skillsApi('assets/prepare-role-turn', { assetId: row.assetId, jurisdiction: (row.jurisdictions || [])[0] || '' })
      if (insertApplicationDraft) insertApplicationDraft(result.instructions)
      setNotice('已按 ' + row.assetId + ' v' + row.revision + ' 生成执行指令')
    })
    const copy = row => act(async () => {
      const result = await skillsApi('assets/copy', { assetId: row.assetId })
      setNotice('已另存副本 ' + result.assetId + '（原资产未改动）')
    })
    return h('details', { 'data-skills-imported-assets': '', style: { marginBlock: 12 } },
      h('summary', null, '资产区 · 已导入工作流包 ' + (rows ? rows.length : '…')),
      notice && h('p', { role: 'status', style: { fontSize: 12 } }, notice),
      error && h('p', { role: 'alert', style: { fontSize: 12 } }, error),
      rows !== null && rows.length === 0 && h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)' } }, '还没有导入的工作流包。'),
      (rows || []).map(row => h('div', { key: row.assetId, style: { borderTop: '1px solid var(--ds-border)', padding: '8px 0', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
        h('strong', { style: { fontSize: 13 } }, row.title),
        h('span', { style: { fontSize: 11, color: 'var(--ds-text-muted)' } }, row.assetId + ' · ' + row.packId),
        h('span', { style: { fontSize: 11, background: 'var(--ds-surface-subtle)', padding: '2px 6px', borderRadius: 4 } }, 'owner ' + (row.owner || 'read/edit')),
        h('span', { style: { fontSize: 11, background: row.readOnly ? 'var(--ds-surface-subtle)' : 'transparent', padding: '2px 6px', borderRadius: 4 } }, row.readOnly ? 'read 只读共享' : '可编辑'),
        ...(row.jurisdictions || []).map(tag => h('span', { key: tag, 'data-jurisdiction': tag, style: { fontSize: 11, border: '1px solid var(--ds-border)', padding: '1px 6px', borderRadius: 4 } }, 'jurisdiction ' + tag)),
        h('span', { style: { flex: 1 } }),
        h('button', { type: 'button', disabled: busy, style: control, onClick: () => run(row) }, '执行'),
        h('button', { type: 'button', disabled: busy, style: control, onClick: () => copy(row) }, '另存副本'),
        row.readOnly && h('span', { style: { fontSize: 11, color: 'var(--ds-text-muted)' } }, '只读共享：可执行/另存副本，不可改原资产'))))
  }
  function SkillsPanel({insertApplicationDraft,activeThreadId}={}) {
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
      h(Methods,{key:activeThreadId,sessionId:activeThreadId,insertApplicationDraft,refresh:load,state:installed,showHidden}),
      h(WorkflowSharesAndPacksPanel,{skills:data?.skills || []}),
      h(ImportedAssetsPanel,{insertApplicationDraft}),
      h(LocalInstallPanel,{refresh:load}),
      h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'center' } }, h('div', null, h('h2', { style: { fontSize: 18, margin: '0 0 8px' } }, '本机技能'), h('p', { style: { fontSize: 13, color: 'var(--ds-text-muted)', margin: 0 } }, '启停沿同一技能目录生效。关闭后不会自动注入，也不能由加载工具重新启用。')),
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0 } },
          h('label', { style: { display: 'flex', gap: 4, alignItems: 'center', fontSize: 13 } }, '注入模式',
            h('select', { 'aria-label': '注入模式', value: mode, disabled: busy, onChange: event => { const next = event.target.value; setMode(next); act(() => api('activation', { mode: next })) }, style: control },
              h('option', { value: 'on' }, 'on'), h('option', { value: 'dry' }, 'dry'), h('option', { value: 'off' }, 'off'))),
          h('label', { style: { display: 'flex', gap: 4, alignItems: 'center', fontSize: 13 } }, h('input', { type: 'checkbox', 'aria-label': '查看隐藏', disabled: busy, checked: showHidden, onChange: event => setShowHidden(event.target.checked) }), '查看隐藏'),
          h('button', { type: 'button', disabled: busy, onClick: () => act(() => api('refresh', {})), style: control }, '刷新技能'))),
      h(DistillWizard, { onAdopted: load }),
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
              h('button', { type: 'button', 'data-insert-skill-ref': skill.id, disabled: busy || typeof insertApplicationDraft !== 'function', style: control, onClick: () => {
                insertApplicationDraft('$' + skill.id)
              } }, '插入引用'),
              h('button', { type: 'button', disabled: busy, style: control, onClick: () => { const title = window.prompt('新标题', own.title || skill.name); if (title && title.trim()) act(() => skillsApi('rename', { name: own.name, title: title.trim() })) } }, '重命名'),
              h('button', { type: 'button', disabled: busy, style: control, onClick: () => act(async () => { const value = await skillsApi('export', { name: own.name }); downloadZip(own.name, value.zip) }) }, '导出 ZIP'),
              h('button', { type: 'button', 'aria-label': '材料' + skill.name, style: control, onClick: () => setMaterialsOpen(materialsOpen === skill.id ? null : skill.id) }, materialsOpen === skill.id ? '收起材料' : '材料'),
              own.scripts && h('label', { style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 } },
                h('input', { type: 'checkbox', 'aria-label': '脚本授权' + skill.name, disabled: busy, checked: own.scriptsAuthorized === true, onChange: event => act(() => skillsApi('authorize', { name: own.name, scriptsAuthorized: event.target.checked })) }), '脚本授权'),
              hints && h('span', { style: { fontSize: 11, color: 'var(--ds-text-muted)' } }, `hooks ${hints.hooks} · 脚本 ${own.scripts?.count ?? 0} · 外链 ${hints.externalUrls}`))),
          h('label', { style: { display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0, fontSize: 13 } },
            own && h('label', { style: { display: 'flex', gap: 4, alignItems: 'center', marginRight: 8 } }, h('input', { type: 'checkbox', 'aria-label': '隐藏' + skill.name, disabled: busy, checked: skill.hidden === true, onChange: event => act(() => skillsApi('hidden', { name: own.name, hidden: event.target.checked })) }), '隐藏'),
            h('input', { type: 'checkbox', 'aria-label': '启用' + skill.name, disabled: busy, checked: skill.enabled !== false, onChange: event => act(() => api('activation', { id: skill.id, enabled: event.target.checked })) }), skill.enabled === false ? '已关闭' : '已启用')),
          own && materialsOpen === skill.id && h(SkillMaterials, { skillName: own.name }),
          h(RunsTelemetryRow, { catalogId: skill.id }))
      }),
      data?.validationErrors?.length > 0 && h('p', { role: 'note', style: { fontSize: 12, color: 'var(--ds-text-muted)' } }, `${data.validationErrors.length} 项技能未通过原目录校验，未作为可用技能列出。`))
  }
  function WorkflowSharesAndPacksPanel({ skills = [] }) {
    const [workflowId, setWorkflowId] = useState('')
    const [email, setEmail] = useState('')
    const [allowEdit, setAllowEdit] = useState(false)
    const [sharesData, setSharesData] = useState(null)
    const [packs, setPacks] = useState([])
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)
    const loadPacks = async () => {
      try {
        const res = await skillsApi('packs')
        setPacks(res.packs || [])
      } catch (e) { setNotice(e.message) }
    }
    useEffect(() => { loadPacks() }, [])
    const run = async fn => { setBusy(true); setNotice(''); try { await fn() } catch (e) { setNotice(e.message) } finally { setBusy(false) } }
    const loadShares = () => run(async () => {
      if (!workflowId.trim()) return
      setSharesData(await skillsApi('shares/read?workflowId=' + encodeURIComponent(workflowId.trim())))
    })
    const upsert = () => run(async () => {
      const res = await skillsApi('shares/upsert', { workflowId: workflowId.trim(), email: email.trim(), allowEdit })
      setNotice('已登记本地分享 ACL（未发送邮件；在线 allow_edit：' + (res.onlineAllowEdit?.code || 'shared_delivery_unavailable') + '）')
      await loadShares()
    })
    const copyZip = () => run(async () => {
      const res = await skillsApi('shares/copy', { workflowId: workflowId.trim(), email: email.trim() || undefined })
      setNotice(res.deliveryNote || '已生成独立副本（未强制远端只读，未发送邮件）')
    })
    return h('div', { 'data-workflow-shares-packs': '', style: { margin: '16px 0', padding: 14, border: '1px solid var(--ds-border)', borderRadius: 6, background: 'var(--ds-surface-subtle)' } },
      h('h3', { style: { fontSize: 15, margin: '0 0 8px' } }, '工作流分享 ACL 与方法 Pack 目录'),
      h('p', { style: { fontSize: 12, color: 'var(--ds-text-muted)', margin: '0 0 8px' } }, '在线 allow_edit 当前不可用（shared_delivery_unavailable：当前本地单账户无收件人认证与共同服务端读面）。副本传递请使用独立 ZIP 导出或邮件草稿。'),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 } },
        h('input', { 'aria-label': '工作流 ID', placeholder: '工作流 ID', value: workflowId, onChange: e => setWorkflowId(e.target.value), style: control }),
        h('input', { 'aria-label': '分享邮箱', placeholder: '邮箱', value: email, onChange: e => setEmail(e.target.value), style: control }),
        h('label', { style: { display: 'flex', gap: 4, alignItems: 'center', fontSize: 12 } },
          h('input', { type: 'checkbox', checked: allowEdit, onChange: e => setAllowEdit(e.target.checked) }), 'allow_edit（仅 ACL 记录）'),
        h('button', { type: 'button', disabled: busy, style: control, onClick: loadShares }, '查看分享'),
        h('button', { type: 'button', disabled: busy || !workflowId || !email, style: control, onClick: upsert }, '保存 ACL'),
        h('button', { type: 'button', disabled: busy || !workflowId, style: control, onClick: copyZip }, '发独立副本')),
      notice && h('p', { role: 'status', style: { fontSize: 12 } }, notice),
      sharesData && h('div', { style: { fontSize: 12, marginTop: 8 } },
        h('p', { style: { margin: '4px 0' } }, '当前角色：' + sharesData.role + (sharesData.isSystem ? ' · 系统内置件只读' : '')),
        (sharesData.shares || []).map(s => h('div', { key: s.email_normalized, style: { display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0' } },
          h('span', null, s.email_normalized + ' · ' + (s.allow_edit ? 'editor' : 'reader') + (s.is_system ? ' · system' : '') + ' · rev ' + s.revision)))),
      h('details', { style: { marginTop: 10 } },
        h('summary', { style: { fontSize: 13, cursor: 'pointer' } }, '工作流方法 Pack（共 ' + packs.length + ' 份，可选资产）'),
        packs.map(p => h('div', { key: p.packPath, style: { borderTop: '1px solid var(--ds-border)', padding: '6px 0', fontSize: 12 } },
          h('strong', null, p.title || p.id), ' · ' + p.category + ' · ' + (p.originKind === 'local_modified' ? '个人修改' : '技术储备'),
          !p.runnable && h('span', { style: { marginLeft: 8, color: 'var(--ds-danger, #c00)' } }, '缺成员不可运行：' + (p.missingMembers || []).join(', ')),
          h('div', { style: { color: 'var(--ds-text-muted)' } }, p.sourcePath + ' · ' + p.connectorWarning)))))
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
  // P05-W20（A0588/A1296）：六助手方法与 14 个 DocRef 变体选择器——点选只向受控输入框写入 `$<catalogId> 方法名`，
  // 不自动发送、不启动模型、不另起多代理；切回「普通问答」清空当前方法，不串角色规则。
  const ROLE_METHODS = [
    { catalogId: 'legal-case-analysis', label: '主助手分析', role: 'primary' },
    { catalogId: 'document_drafting', label: '文书起草', role: 'draft' },
    { catalogId: 'evidence_evaluation', label: '证据梳理', role: 'evidence' },
    { catalogId: 'case_retrieval', label: '判例检索', role: 'precedent' },
    { catalogId: 'legal_research', label: '法规研究', role: 'statute' },
    { catalogId: 'legal_time_management', label: '日程期限', role: 'schedule' },
  ]
  const DOC_WORKER_VARIANTS = [
    { id: 'case-context-overview', catalogId: 'legal-case-analysis', label: '案件全貌概览' },
    { id: 'case-summary', catalogId: 'legal-case-analysis', label: '案情摘要' },
    { id: 'complaint-draft', catalogId: 'document_drafting', label: '起诉状草稿（含借贷）' },
    { id: 'contract-review-opinion', catalogId: 'contract_risk_review', label: '合同审查意见书' },
    { id: 'defense-draft', catalogId: 'document_drafting', label: '答辩状草稿' },
    { id: 'due-diligence-report', catalogId: 'due_diligence', label: '尽职调查报告' },
    { id: 'lawyer-letter', catalogId: 'document_drafting', label: '律师函' },
    { id: 'legal-document-formatting', catalogId: 'document_drafting', label: '文书排版规范' },
    { id: 'legal-risk-alert', catalogId: 'legal_risk_assessment', label: '法律风险提示函' },
    { id: 'missing-materials', catalogId: 'evidence_evaluation', label: '缺失材料清单' },
    { id: 'representation-outline', catalogId: 'document_drafting', label: '代理意见提纲' },
    { id: 'timeline', catalogId: 'fact_extraction', label: '案件时间线' },
    { id: 'trial-outline', catalogId: 'litigation-prep', label: '庭审提纲' },
    { id: 'trial-wakeup', catalogId: 'litigation-prep', label: '庭前唤醒底稿' },
  ]
  function registerMethodPicker({ input = '', setInput, onActiveMethodChange } = {}) {
    const [activeMethod, setActiveMethod] = useState(null)
    const select = (item) => {
      const token = '$' + item.catalogId + ' ' + item.label
      if (typeof setInput === 'function') {
        setInput((prev) => {
          const base = typeof prev === 'string' ? prev : String(input || '')
          return base.trim() ? token + '\n' + base : token
        })
      }
      setActiveMethod(item)
      onActiveMethodChange?.(item)
    }
    const resetNormal = () => {
      setActiveMethod(null)
      onActiveMethodChange?.(null)
    }
    return h('section', { 'data-p05-w20-method-picker': '1', style: { padding: 12, border: '1px solid var(--ds-border)', borderRadius: 6, marginBlock: 8 } },
      h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
        h('strong', null, '方法与技能变体选择（只填草稿，不自动发送）'),
        activeMethod
          ? h('span', { 'data-active-method': activeMethod.catalogId, role: 'status' }, '当前方法：' + activeMethod.label)
          : h('span', { 'data-active-method': 'normal', role: 'status' }, '当前方法：普通问答'),
        activeMethod && h('button', { type: 'button', style: control, onClick: resetNormal }, '切回普通问答')),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 } },
        ROLE_METHODS.map((m) => h('button', { key: m.catalogId, type: 'button', style: control, 'data-role-method': m.catalogId, onClick: () => select(m) }, m.label))),
      h('details', { style: { marginTop: 8 } },
        h('summary', null, '14 个工作稿与模板变体（DocRef references/doc-practice）'),
        h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 } },
          DOC_WORKER_VARIANTS.map((v) => h('button', { key: v.id, type: 'button', style: control, 'data-doc_worker-variant': v.id, onClick: () => select(v) }, v.label)))))
  }
  // ── P12-W06（C007 / A1290 / A0981）：本机蒸馏草稿向导（默认关）与 method_runs 遥测折叠 ──
  const DISTILL_REASON_LABELS = {
    distill_disabled: '本机蒸馏默认关闭',
    task_in_progress: '已有蒸馏任务在途（单任务互斥）',
    model_unavailable: '本机模型不可用（不降级转云）',
    task_incomplete: '任务结构不完整',
    schema_invalid: '候选 schema 不合法',
    classification_invalid: '分类 scope 非法',
    content_too_long: '内容长度超出上限',
    too_many_atoms: '原子条目过多',
    secret_detected: '检测到密钥/令牌，已拒绝',
    pii_detected: '检测到手机号/身份证号，已拒绝',
    source_exact_overlap: '与源文本高度重合，疑似照抄',
    source_version_stale: '源版本已变化，候选已过期（不可采纳）',
    stale_cannot_adopt: '候选已过期（stale），不可采纳',
    v1_review_only_cannot_adopt: 'v1 atoms 仅供审阅，不自动安装',
    tool_induction_blocked: '检测到工具诱导指令，已阻断',
  }
  function DistillWizard({ onAdopted } = {}) {
    const [status, setStatus] = useState(null), [open, setOpen] = useState(false), [step, setStep] = useState(1)
    const [sourceText, setSourceText] = useState(''), [namesText, setNamesText] = useState('')
    const [preview, setPreview] = useState(null), [drafts, setDrafts] = useState([]), [msg, setMsg] = useState('')
    useEffect(() => {
      let alive = true
      skillsApi('distill/status').then(s => { if (alive) setStatus(s) }).catch(() => {})
      return () => { alive = false }
    }, [])
    if (!status?.enabled) return null
    const refreshDrafts = async () => setDrafts((await skillsApi('distill/list')).drafts || [])
    const doPreview = async () => {
      const p = await skillsApi('distill/preview', { projectionTexts: [sourceText], names: namesText.split(/[,，]/).map(s => s.trim()).filter(Boolean) })
      setPreview(p); setStep(2)
    }
    const doStart = async () => {
      setStep(3); setMsg('正在本机蒸馏…')
      const r = await skillsApi('distill/start', { sourceRefs: ['manual-selection'], projectionTexts: [sourceText], names: namesText.split(/[,，]/).map(s => s.trim()).filter(Boolean) })
      setMsg(r.ok ? '已生成草稿，请人工审阅后再采纳' : (DISTILL_REASON_LABELS[r.reason] || r.reason || '蒸馏失败'))
      await refreshDrafts()
    }
    return h('div', { 'data-p12-w06-distill': '1', style: { marginBlock: 12, padding: 12, border: '1px solid var(--ds-border)', borderRadius: 6 } },
      h('button', { type: 'button', style: control, onClick: () => { setOpen(!open); if (!open) refreshDrafts().catch(() => {}) } }, '提炼方法草稿'),
      open && h('div', { style: { marginTop: 8, display: 'grid', gap: 8 } },
        step === 1 && h('div', { style: { display: 'grid', gap: 6 } },
          h('textarea', { 'aria-label': '已复核会话片段', rows: 4, value: sourceText, onChange: e => setSourceText(e.target.value), placeholder: '粘贴已复核会话片段或本机指引' }),
          h('input', { 'aria-label': '待映射人名', value: namesText, onChange: e => setNamesText(e.target.value), placeholder: '待区分姓名（逗号分隔）' }),
          h('button', { type: 'button', style: control, onClick: doPreview }, '预览脱敏投影')),
        step === 2 && preview && h('div', { style: { display: 'grid', gap: 6 } },
          h('pre', { style: { whiteSpace: 'pre-wrap', background: 'var(--ds-surface-subtle)', padding: 8 } }, (preview.projected || []).join('\n---\n')),
          h('button', { type: 'button', style: control, onClick: doStart }, '开始本机蒸馏')),
        msg && h('p', { role: 'status' }, msg),
        drafts.map(d => h('div', { key: d.id, 'data-draft-status': d.status, style: { borderTop: '1px solid var(--ds-border)', paddingTop: 6, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
          d.status === 'stale' && h('span', { 'data-stale-badge': '1', style: { color: '#c00', fontWeight: 'bold' } }, '● 已过期'),
          h('span', null, d.id + ' · ' + d.status + (d.rejectReason ? ' · ' + (DISTILL_REASON_LABELS[d.rejectReason] || d.rejectReason) : '')),
          d.status === 'draft' && !d.reviewOnly && h('button', { type: 'button', style: control, onClick: async () => { await skillsApi('distill/adopt', { draftId: d.id }); await refreshDrafts(); onAdopted?.() } }, '采纳为技能')))))
  }
  function RunsTelemetryRow({ catalogId }) {
    const [open, setOpen] = useState(false), [pf, setPf] = useState(null), [runs, setRuns] = useState([])
    const load = async () => {
      const [p, l] = await Promise.all([skillsApi('runs/preflight', { catalogId }), skillsApi('runs/list?catalogId=' + encodeURIComponent(catalogId) + '&limit=10')])
      setPf(p); setRuns(l.runs || [])
    }
    return h('details', { 'data-p12-w06-runs': catalogId, style: { marginTop: 6, fontSize: 12 }, onToggle: e => { if (e.target.open && !open) { setOpen(true); load().catch(() => {}) } } },
      h('summary', null, '运行/变体/最近记录'),
      pf && h('div', null, '预检：' + (pf.ok ? '就绪' : pf.missing.map(m => m.detail).join('；'))),
      runs.map(r => h('div', { key: r.runId, style: { display: 'flex', gap: 8, alignItems: 'center', padding: '2px 0' } },
        h('span', null, r.runId + ' · ' + r.status + ' · ' + r.reviewStatus + (r.artifactDocIds?.length ? ' · 产物 ' + r.artifactDocIds.join(',') : '')),
        h('button', { type: 'button', style: control, title: '重新生成将创建新运行，不覆盖人工修改稿', onClick: () => skillsApi('runs/regenerate', { parentRunId: r.runId }).then(load).catch(() => {}) }, '重新生成'))))
  }
  export default { name: 'juscite-skills-client', inject: ['slots'], registerMethodPicker, ROLE_METHODS, DOC_WORKER_VARIANTS, DistillWizard, RunsTelemetryRow, DISTILL_REASON_LABELS, apply(ctx) {
    ctx.slots.register({ name: 'sidebar.pages', key: 'skills-catalog', id: 'skills-catalog', scope: 'application', category: 'knowledge', label: '本机技能', order: 40 }, props => h(SkillsPanel,props))
    // P02-W56（A0630）：快捷动作面板新挂载点（独立 sidebar 页；owner props 含
    // 宿主 onAskAgent——同一 factory 打回原 client.js，不加第二 React/新加载器）。
    ctx.slots.register({ name: 'sidebar.pages', key: 'skills-quick-actions', id: 'skills-quick-actions', scope: 'application', category: 'knowledge', label: '快捷动作', order: 41 }, props => h(QuickActionsPanel, props))
  } }
