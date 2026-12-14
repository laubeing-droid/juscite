import { randomUUID } from 'node:crypto'

const tables = {
  facts: 'fact_to_prove', links: 'fact_evidence_links', examBatches: 'cross_exam_batches',
  assignments: 'cross_exam_assignments', units: 'cross_exam_units'
}
function requireValue(ok, message = '输入不完整或格式错误', status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status, code: status === 409 ? 'exam_conflict' : status === 404 ? 'exam_not_found' : 'exam_invalid' })
}
function cas(row, expected) {
  requireValue(row.revision === expected, '记录已变化，请刷新后核对', 409)
}
function text(value, required = false, limit = 16000) {
  requireValue(typeof value === 'string' && value.length <= limit && (!required || value.trim()), '请核对文本内容及长度')
  return value.trim()
}
function choice(value, options) {
  requireValue(options.includes(value), '选项不在允许范围内')
  return value
}
function pageNo(value) {
  requireValue(Number.isSafeInteger(value) && value >= 1, '原件页码应为正整数')
  return value
}
function selection(rows, refs, all = false) {
  requireValue(Array.isArray(refs) && refs.length && new Set(refs.map(r => r?.id)).size === refs.length, '请选择不重复的记录')
  const byId = new Map(rows.map(row => [row.id, row]))
  if (all) requireValue(rows.length === refs.length, '排序范围已变化，请刷新', 409)
  return refs.map(ref => {
    const row = byId.get(ref?.id)
    requireValue(row, '记录不在当前范围内', 404)
    cas(row, ref.expectedRevision)
    return row
  })
}
const traits = ['authenticity', 'legality', 'relevance']
const pending = { verification: 'pending', authenticity: null, legality: null, relevance: null }

// EvidenceStore owns the surrounding BEGIN IMMEDIATE and the case access check.
export function createEvidenceExam({ db, readItem }) {
  for (const table of Object.values(tables)) db.exec(
    'CREATE TABLE IF NOT EXISTS '+table+' (id TEXT PRIMARY KEY,case_id TEXT NOT NULL,revision INTEGER NOT NULL,sort INTEGER NOT NULL,data TEXT NOT NULL,retired INTEGER NOT NULL DEFAULT 0);'+
    'CREATE INDEX IF NOT EXISTS '+table+'_scope ON '+table+'(case_id,retired,sort)')
  db.exec('CREATE TABLE IF NOT EXISTS cross_exam_exports(id TEXT PRIMARY KEY,case_id TEXT NOT NULL,body TEXT NOT NULL)')

  function list(caseId) {
    requireValue(typeof caseId === 'string' && !!caseId.trim(), '缺少案件')
    return Object.fromEntries(Object.entries(tables).map(([key,table]) => [key,
      db.prepare('SELECT data FROM '+table+' WHERE case_id=? AND retired=0 ORDER BY sort,id').all(caseId).map(r=>JSON.parse(r.data))]))
  }

  function dispatch(input) {
    const { caseId, op, action, expectedRevision } = input
    const state = list(caseId)
    const { facts, links, examBatches, assignments, units } = state
    function find(rows,id) {
      const row=rows.find(r=>r.id===id)
      requireValue(row,'记录不存在或不属于本案',404)
      return row
    }
    function item(id,revision) {
      requireValue(typeof id==='string' && id)
      const row=readItem(caseId,id)
      requireValue(row?.case_id===caseId && row.id===id,'证据不属于本案',404)
      if (revision!==undefined) cas(row,revision)
      return row
    }
    function create(key,data,sort) {
      const rows=state[key]
      const row={...data,id:randomUUID(),caseId,revision:1,sort:sort??rows.length+1}
      db.prepare('INSERT INTO '+tables[key]+' (id,case_id,revision,sort,data) VALUES (?,?,?,?,?)')
        .run(row.id,caseId,1,row.sort,JSON.stringify(row))
      rows.push(row)
      return row
    }
    function write(key,row,patch,retire=false) {
      const next={...row,...patch,revision:row.revision+1}
      const result=db.prepare('UPDATE '+tables[key]+' SET revision=?,sort=?,data=?,retired=? WHERE id=? AND case_id=? AND revision=? AND retired=0')
        .run(next.revision,next.sort,JSON.stringify(next),Number(retire),row.id,caseId,row.revision)
      requireValue(result.changes===1,'记录已变化',409)
      if(retire)state[key].splice(state[key].indexOf(row),1)
      else Object.assign(row,next)
      return row
    }
    const retire=(key,row)=>write(key,row,{},true)
    function reorder(key,rows) {
      rows.forEach((r,i)=>{if(r.sort!==i+1)write(key,r,{sort:i+1})})
      return {ordered:rows}
    }
    if(op==='facts'){
      if(action==='export'){
        const selected=selection(facts,input.rows).sort((a,b)=>a.sort-b.sort)
        const kind=choice(input.kind,['worksheet','gaps','catalog'])
        const picked=kind==='catalog'?selection(links.filter(l=>selected.some(f=>f.id===l.factId)),input.links):links
        const rows=selected.flatMap(f=>{
          const related=picked.filter(l=>l.factId===f.id).sort((a,b)=>a.sort-b.sort)
          const common={factId:f.id,basisRevision:f.revision,title:f.title}
          if(kind==='catalog'){
            requireValue(related.length,'每个对外待证点都要单独选择证据')
            return related.map(l=>{
              item(l.evidenceId,l.evidenceRevision)
              return {...common,name:l.name,fid:l.fid,evidenceId:l.evidenceId,evidenceRevision:l.evidenceRevision,page:l.page,role:l.role,proofDescription:l.proofDescription}
            })
          }
          const basis={...common,kind:f.kind,status:f.status,description:f.description,element:f.element,claim:f.claim,
            defense:f.defense,legalBasis:f.legalBasis,assessment:f.assessment}
          if(!related.length)return [{...basis,gap:'缺少关联证据'}]
          return related.map(l=>{
            const current=item(l.evidenceId)
            const gap=current.revision!==l.evidenceRevision?'来源已更新，回查所引版本':l.proofDescription?'待核原件与证明范围':'缺少证明关系说明'
            return {...basis,name:l.name,evidenceId:l.evidenceId,evidenceRevision:l.evidenceRevision,fid:l.fid,
              page:l.page,role:l.role,proofDescription:l.proofDescription,gap}
          })
        })
        return {rows,caseId,kind}
      }
      if(action==='reorder')return reorder('facts',selection(facts,input.rows,true))
      const existing=action==='create'?null:find(facts,input.id)
      if(existing)cas(existing,expectedRevision)
      if(action==='delete'){
        for(const link of links.filter(r=>r.factId===existing.id))retire('links',link)
        retire('facts',existing)
        reorder('facts',facts)
        return {deleted:existing.id}
      }
      choice(action,['create','update'])
      const fields={...existing,...input}
      const data={title:text(fields.title,true,500),kind:choice(fields.kind,['material','statement','finding','counsel']),
        description:text(fields.description??''),legalBasis:text(fields.legalBasis??''),status:choice(fields.status??'pending',['pending','disputed'])}
      for(const key of ['element','claim','defense','assessment'])data[key]=text(fields[key]??'')
      return {fact:existing?write('facts',existing,data):create('facts',data)}
    }
    if(op==='links'){
      const fact=find(facts,input.factId)
      const siblings=links.filter(r=>r.factId===fact.id)
      const touch=()=>write('facts',fact,{})
      if(action==='reorder'){
        const order=selection(siblings,input.rows,true)
        touch()
        return reorder('links',order)
      }
      if(action==='create'){
        cas(fact,expectedRevision)
        const row=item(input.evidenceId)
        cas(row,input.evidenceRevision)
        requireValue(!siblings.some(l=>l.evidenceId===row.id && l.evidenceRevision===row.revision),'此版本已关联，请编辑关系',409)
        const data={factId:fact.id,name:row.name,evidenceId:row.id,fid:row.fid,evidenceRevision:row.revision,page:pageNo(input.page??1),
          role:choice(input.role,['support','against']),proofDescription:text(input.proofDescription??'')}
        touch()
        return {link:create('links',data,siblings.length+1)}
      }
      const link=find(siblings,input.id)
      cas(link,expectedRevision)
      if(action==='delete'){
        retire('links',link)
        reorder('links',siblings.filter(l=>l!==link))
        touch()
        return {deleted:link.id}
      }
      choice(action,['update'])
      const data={...link,...input}
      const saved=write('links',link,{role:choice(data.role,['support','against']),proofDescription:text(data.proofDescription),page:pageNo(data.page)})
      touch()
      return {link:saved}
    }
    choice(op,['cross-exam','units'])
    if(op==='cross-exam'&&action==='create'){
      const type=choice(input.type??'cross_exam',['cross_exam','opponent_prosecution'])
      return {batch:create('examBatches',{name:text(input.name,true,300),type,unitIds:[],snapshots:[]})}
    }
    const batch=find(examBatches,input.batchId)
    cas(batch,expectedRevision)
    const assigned=()=>assignments.filter(a=>a.batchId===batch.id).sort((a,b)=>a.sort-b.sort)
    const ordered=()=>units.filter(u=>u.batchId===batch.id).sort((a,b)=>a.sort-b.sort)
    function finish(data={},order=ordered()) {
      reorder('units',order)
      write('examBatches',batch,{unitIds:order.map(u=>u.id)})
      return {batch,...data}
    }
    if(op==='cross-exam'){
      if(action==='assign'){
        const row=item(input.evidenceId)
        cas(row,input.evidenceRevision)
        requireValue(row.party==='opposing','只能指派对方证据')
        requireValue(!assignments.some(r=>r.evidenceId===row.id),'该证据已指派，请先取消原指派',409)
        const purposes=input.purposes??[input.purpose]
        requireValue(Array.isArray(purposes)&&purposes.length>0&&purposes.length<=100,'请填写证明目的')
        const distinct=[...new Set(purposes.map(p=>text(p,true,2000)))]
        const assignment=create('assignments',{batchId:batch.id,evidenceId:row.id,evidenceRevision:row.revision,fid:row.fid,
          name:row.name,originalNumber:text(input.originalNumber,true,160),purpose:distinct.join('；'),purposes:distinct,page:pageNo(input.page??1)},assigned().length+1)
        return finish({assignment})
      }
      if(action==='unassign'){
        const assignment=find(assigned(),input.id)
        const involved=ordered().filter(u=>u.entries.some(e=>e.assignmentId===assignment.id))
        requireValue(!involved.some(u=>u.entries.length>1),'请先拆分含多条目的合并单元，再取消指派',409)
        for(const unit of involved)retire('units',unit)
        retire('assignments',assignment)
        reorder('assignments',assigned())
        return finish({unassigned:assignment.id})
      }
      if(action==='merge'){
        const sources=selection(examBatches,input.sources)
        requireValue(sources.every(r=>r!==batch&&r.type===batch.type),'只可合并同案同类的不同质证批次')
        let a=assigned().length,n=ordered().length
        const snapshots=batch.snapshots.slice()
        for(const source of sources){
          for(const row of assignments.filter(x=>x.batchId===source.id))write('assignments',row,{batchId:batch.id,sort:++a})
          for(const row of units.filter(x=>x.batchId===source.id))write('units',row,{batchId:batch.id,sort:++n})
          snapshots.push(...source.snapshots)
          retire('examBatches',source)
        }
        batch.snapshots=snapshots
        reorder('examBatches',examBatches)
        return finish()
      }
      if(action==='snapshot'){
        const rows=input.rows?selection(ordered(),input.rows).sort((a,b)=>a.sort-b.sort):ordered()
        requireValue(rows.length,'没有选中质证单元')
        const meta={id:randomUUID(),batchId:batch.id,name:batch.name,createdAt:new Date().toISOString(),revision:batch.revision,count:rows.length}
        db.prepare('INSERT INTO cross_exam_exports(id,case_id,body) VALUES(?,?,?)').run(meta.id,caseId,JSON.stringify({...meta,caseId,units:rows}))
        batch.snapshots=[...batch.snapshots,meta]
        return finish({snapshot:meta})
      }
      if(action==='export'){
        find(batch.snapshots,input.id)
        const snapshot=db.prepare('SELECT body FROM cross_exam_exports WHERE id=? AND case_id=?').get(input.id,caseId)
        requireValue(snapshot,'未找到冻结快照',404)
        return {snapshot:JSON.parse(snapshot.body)}
      }
      requireValue(false,'不支持的质证批次操作')
    }

    const byAssignment=id=>find(assigned(),id)
    function unitFrom(entries,sort,sourceUnitIds=[],fields={}) {
      const first=entries[0]
      return create('units',{batchId:batch.id,evidenceId:first.evidenceId,evidenceRevision:first.evidenceRevision,
        fid:first.fid,page:first.page,purpose:entries.map(e=>e.purpose).join('；'),entries,sourceUnitIds,
        opinionText:'',referenceEvidenceIds:[],references:[],...pending,...fields},sort)
    }
    function add(assignment,purpose,init) {
      const row=item(assignment.evidenceId,assignment.evidenceRevision)
      requireValue(row.party==='opposing','原证据当前不是对方证据')
      const same=ordered().find(unit=>unit.entries.some(e=>e.assignmentId===assignment.id &&
        (e.purpose===purpose||init&&e.initialPurpose===purpose)))
      if(same){
        requireValue(init,'此证明目的已建单元',409)
        return null
      }
      const entry={assignmentId:assignment.id,evidenceId:row.id,evidenceRevision:row.revision,fid:assignment.fid,page:assignment.page,
        name:assignment.name,originalNumber:assignment.originalNumber,purpose,initialPurpose:purpose}
      return unitFrom([entry],ordered().length+1)
    }
    if(action==='init'){
      const added=[]
      for(const a of assigned())for(const purpose of a.purposes){
        const created=add(a,purpose,true)
        if(created)added.push(created)
      }
      return added.length?finish({added}):{batch,added}
    }
    if(action==='create')return finish({unit:add(byAssignment(input.assignmentId),text(input.purpose,true,2000),false)})
    const all=ordered()
    if(action==='reorder')return finish({},selection(all,input.rows,true))
    const selected=selection(all,input.rows??[{id:input.id,expectedRevision:input.unitRevision}])
    if(action==='delete'){
      for(const unit of selected)retire('units',unit)
      return finish({deleted:selected.map(u=>u.id)})
    }
    if(action==='merge'){
      requireValue(selected.length>=2,'请至少选择两个单元')
      const sources=selected.sort((a,b)=>a.sort-b.sort)
      const refs=new Map()
      for(const u of sources)for(const ref of u.references){
        const prior=refs.get(ref.evidenceId)
        requireValue(!prior||ref.evidenceRevision===prior.evidenceRevision,'引用存在不同版本，请先核对',409)
        refs.set(ref.evidenceId,ref)
      }
      const entries=sources.flatMap(u=>u.entries.map(e=>({...e,sourceUnitId:u.id})))
      const first=sources[0].sort
      for(const u of sources)retire('units',u)
      const unit=unitFrom(entries,first,sources.map(u=>u.id),{opinionText:sources.map(u=>u.opinionText).filter(Boolean).join('\n\n'),
        references:[...refs.values()],referenceEvidenceIds:[...refs.keys()]})
      return finish({unit},[...all.filter(u=>u.sort<first),unit,...all.filter(u=>u.sort>first&&!sources.includes(u))])
    }
    if(action==='split'){
      requireValue(selected.length===1)
      const unit=selected[0]
      let entries=unit.entries
      if(entries.length===1){
        requireValue(Array.isArray(input.purposes)&&input.purposes.length>=2&&input.purposes.length<=100,'请提供至少两个不同目的')
        const purposes=input.purposes.map(p=>text(p,true,2000))
        requireValue(new Set(purposes).size===purposes.length&&!all.some(u=>u!==unit&&u.entries.some(e=>e.assignmentId===entries[0].assignmentId&&purposes.includes(e.purpose))),'请勿重复证明目的')
        entries=purposes.map(purpose=>({...entries[0],purpose}))
      }
      retire('units',unit)
      const children=entries.map((e,i)=>{
        const prior=e.sourceUnitId&&db.prepare('SELECT data FROM cross_exam_units WHERE id=? AND case_id=? AND retired=1').get(e.sourceUnitId,caseId)
        const from=prior&&!unit.editedAfterMerge?JSON.parse(prior.data):unit
        const fields={opinionText:from.opinionText,references:from.references,referenceEvidenceIds:from.referenceEvidenceIds}
        for(const key of traits)fields[key]=from[key]
        const {sourceUnitId,...entry}=e
        return unitFrom([entry],unit.sort+i,[unit.id,...(sourceUnitId?[sourceUnitId]:[])],fields)
      })
      all.splice(unit.sort-1,1,...children)
      return finish({children},all)
    }
    if(action==='verify'){
      for(const u of selected){
        requireValue(u.opinionText,'请先填写质证意见')
        for(const evidence of [...u.entries,...u.references])item(evidence.evidenceId,evidence.evidenceRevision)
        write('units',u,{verification:'verified'})
      }
      return finish({updated:selected})
    }
    choice(action,['update','batch-update'])
    if(action==='update')requireValue(selected.length===1)
    else requireValue(Array.isArray(input.rows))
    for(const [i,unit] of selected.entries()){
      const changes=action==='batch-update'?input.rows[i]:input
      const fields={}
      if('opinionText' in changes)fields.opinionText=text(changes.opinionText)
      for(const key of traits)if(key in changes)fields[key]=changes[key]===null?null:text(changes[key],false,3000)||null
      if('referenceEvidenceIds' in changes){
        requireValue(Array.isArray(changes.referenceEvidenceIds))
        fields.referenceEvidenceIds=[...new Set(changes.referenceEvidenceIds)]
        fields.references=fields.referenceEvidenceIds.map(id=>{
          const row=item(id)
          const revision=changes.referenceRevisions?.[id]
          if(revision!==undefined)cas(row,revision)
          return {evidenceId:id,evidenceRevision:row.revision,fid:row.fid,name:row.name}
        })
      }
      requireValue(Object.keys(fields).length,'缺少要修改的意见或引用')
      write('units',unit,{...fields,verification:'pending',editedAfterMerge:unit.entries.length>1})
    }
    return finish({updated:selected})
  }
  return {dispatch,list}
}
