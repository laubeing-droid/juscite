import {DatabaseSync} from 'node:sqlite'
import {lstatSync,realpathSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'

// Mirrors cases/registry.js resolveRegistryPaths. The caller must authorize this
// thread and case first. Never fall through to a similarly named legacy file.
export function readRegistryWorkspace(caseId){
  const denied=()=>{throw Object.assign(new Error('browser_registry_unavailable'),{workspaceStatus:403})}
  if(typeof caseId!=='string'||!/^[a-zA-Z0-9][\w-]{0,63}$/.test(caseId))denied()
  const env=process.env
  const explicit=env.JUSCITE_CASES_REGISTRY_DB?.trim()
  const pair=explicit&&env.JUSCITE_CLIENTS_BOOK_DB?.trim()
  if(!pair&&!env.JUSCITE_DATA_DIR?.trim())denied()
  const base=pair?dirname(explicit):join(env.JUSCITE_DATA_DIR.trim(),'modules')
  const filename=explicit||join(base,'juscite.cases.registry.db')
  const directory=env.JUSCITE_CASES_REGISTRY_ROOT?.trim()||join(base,'juscite.cases.registry','cases')
  const db=new DatabaseSync(filename,{readOnly:true})
  try{
    const row=db.prepare("SELECT id,title FROM cases WHERE id=? AND deleted_at=''").get(caseId)
    if(!row||row.id!==caseId)denied()
    const root=resolve(realpathSync(directory),caseId)
    const stat=lstatSync(root)
    if(stat.isSymbolicLink()||!stat.isDirectory()||realpathSync(root)!==root)denied()
    return {root,caseId,title:row.title}
  }finally{db.close()}
}
