import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import { randomUUID } from 'node:crypto'
import { NamedApiError } from './catalog.js'

const builtin = { id:'builtin', name:'法律助手', avatar:'⚖', instructions:'区分原文、假设和待核事项。', builtin:true, revision:1, default:true, hidden:false }

export function createPersonasService({dataDir}) {
  const root = dataDir && isAbsolute(dataDir) && join(dataDir,'skills','personas')
  function list() {
    const rows = new Map([[builtin.id,builtin]])
    if(root && existsSync(root)) for(const file of readdirSync(root).filter(f=>f.endsWith('.json'))) {
      const row=JSON.parse(readFileSync(join(root,file),'utf8'))
      rows.set(row.id,row)
    }
    return [...rows.values()].filter(r=>!r.hidden)
  }
  function put(row) {
    mkdirSync(root,{recursive:true})
    const path=join(root,row.id+'.json'), temp=path+'.'+randomUUID()+'.tmp'
    writeFileSync(temp,JSON.stringify(row),{mode:0o600})
    renameSync(temp,path)
  }
  function save(input) {
    if(!root)throw new NamedApiError('persona_root_missing','未取得工作台数据根',503)
    const rows=list(), action=input.action||'save'
    const old=rows.find(r=>r.id===(action==='restore-builtin'?'builtin':input.id))
    if((input.id||action!=='save')&&(!old||input.expectedRevision!==old.revision))
      throw new NamedApiError('persona_revision_conflict','人格版本已改变，请刷新',409)
    const hidden=['delete','disable'].includes(action)
    const row=action==='restore-builtin'?{...builtin}:{...(old||{id:randomUUID(),builtin:false,default:false,hidden:false})}
    if(action==='save') {
      for(const key of ['name','avatar','instructions'])row[key]=String(input[key]??row[key]??'').trim()
      if(!row.name)throw new NamedApiError('persona_name_required','请输入名称',400)
    } else if(hidden&&!row.builtin)row.hidden=true
    else if(!['set-default','restore-builtin'].includes(action))throw new NamedApiError('persona_invalid','不支持此操作',400)
    row.revision=(old?.revision||0)+1
    if(action==='set-default'||action==='restore-builtin'||hidden&&row.default) {
      row.default=!hidden
      for(const other of rows)if(other.id!==row.id&&other.default!==(hidden&&other.builtin))
        put({...other,default:hidden&&other.builtin,revision:other.revision+1})
    }
    put(row)
    return list()
  }
  return {list,save,current:()=>list().find(r=>r.default)||builtin}
}

export function mountPersonasFace({apiRoute,json},service) {
  apiRoute('/personas',['GET','HEAD','POST'],async request=>json({personas:request.method==='POST'?service.save(await request.json()):service.list()}))
  for(const action of ['set-default','restore-builtin'])apiRoute('/personas/'+action,['POST'],async request=>json({personas:service.save({...await request.json(),action})}))
}
