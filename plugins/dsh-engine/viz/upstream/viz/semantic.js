import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {compile} from './pi-schema/validator.js'
import {skillRoot} from './env.js'
const skill='viz-litigation-visual-redraw'
const fields=['nodes','events','spans','edges','points','columns','rows']

// Preserve evidence metadata as a sidecar. Do not coerce fields or mutate the input.
export function checkMap(map){
  const schema=JSON.parse(readFileSync(join(skillRoot(skill),skill,'schemas/semantic-map.schema.json'),'utf8'))
  const types=schema.$defs
  const meta={source:{type:'string'},src_sids:{type:'array',items:{type:'string'},minItems:1},factualState:{type:'string'}}
  for(const type of Object.values(types))if(type.properties)Object.assign(type.properties,meta)
  Object.assign(schema.properties,{...meta,sources:{type:'array',items:{type:'object',required:['sid','quote'],
    properties:{sid:{type:'string',minLength:1},quote:{type:'string',minLength:1}}}}})
  const check=compile(schema)
  if(!check.check(map))return check.errors(map).map(e=>JSON.stringify(e))
  const errors=[]
  const sources=new Map()
  for(const {sid,quote} of map.sources??[]){
    if(sources.has(sid))errors.push('来源编号重复 '+sid)
    sources.set(sid,quote)
  }
  function verify(row,path,values){
    let original=row.source
    if(row.src_sids){
      for(const sid of row.src_sids)if(!sources.has(sid))errors.push(path+' 未找到来源 '+sid)
      original=row.src_sids.map(id=>sources.get(id)).join('\n')
    }
    if(original===undefined)return
    for(const value of values){
      if(!value)continue
      let index=0
      const chars=[...value]
      for(const c of original)if(chars[index]===c)index++
      if(chars.length!==index)errors.push(path+' 文字与原件不符，只允许删减，不能换字、调序或补字')
    }
  }
  verify(map,'title_text',[map.title_text])
  const ids={}
  for(const field of fields){
    ids[field]=new Set()
    const rows=map[field]??[]

    for(const [i,row] of rows.entries()){
      const path=field+'['+i+']'
      if(!row||typeof row!=='object'||Array.isArray(row)){errors.push(path+' 需要对象');continue}
      if(row.id!==undefined){
        if(typeof row.id!=='string'||!/^[\p{L}\p{N}_.:-]+$/u.test(row.id)||ids[field].has(row.id))errors.push(path+' 编号重复或无效')
        ids[field].add(row.id)
      }
      if(field==='points'&&(!row.label_text||!row.date||typeof row.label_text!=='string'||typeof row.date!=='string')){
        errors.push(path+' 请填写标签和日期');continue
      }
      if(field==='points'&&(row.src_sids!==undefined&&!Array.isArray(row.src_sids)||row.source!==undefined&&typeof row.source!=='string')){errors.push(path+' 来源格式无效');continue}
      if(field==='edges'&&(!ids.nodes.has(row.from)||!ids.nodes.has(row.to)))errors.push(path+' 引用不存在的节点')
      if(field==='rows'&&(Object.keys(row.cells).length!==2||[...ids.columns].some(id=>!Object.hasOwn(row.cells,id)||!row.cells[id].trim())))errors.push(path+' 需要与两列 id 完全对应的非空值')
      const values=field==='points'?[row.label_text,row.date]:[row.title,row.text,row.note,row.label_text,row.label,row.date_text,row.dimension,...row.lines??[],...Object.values(row.cells??{})]
      verify(row,path,values)
    }
  }
  if(map.provenance?.uncertainties!==undefined&&!Array.isArray(map.provenance.uncertainties))errors.push('uncertainties 应为列表')
  return errors
}
