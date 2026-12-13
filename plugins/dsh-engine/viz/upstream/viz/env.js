import {delimiter,isAbsolute,join} from 'node:path'
import {existsSync} from 'node:fs'
import {spawn} from 'node:child_process'

export const skills=['viz-chronicle-master','viz-fact-chronology-master','viz-legal-chart-master','viz-legal-courseware-master',
  'viz-legal-relation-master','viz-litigation-visual-redraw','viz-timeline-master','viz-trial-confrontation-master']
export function fail(message,vizStatus=400){throw Object.assign(Error(message),{vizStatus})}
export function roots(){
  return (process.env.JUSCITE_SKILL_ROOTS||'').split(delimiter).filter(p=>isAbsolute(p)&&!/^[/\\]{2}/.test(p))
}
export function skillRoot(skill){
  if(!skills.includes(skill))fail('viz_skill_denied',403)
  const root=roots().find(dir=>existsSync(join(dir,skill,'SKILL.md')))
  if(!root)fail('viz_skill_not_installed: '+skill,503)
  return root
}
export function environment(cwd){
  const env={PYTHONDONTWRITEBYTECODE:'1',PYTHONUTF8:'1',PYTHONIOENCODING:'utf-8',TEMP:cwd,TMP:cwd,TMPDIR:cwd}
  for(const key of ['SystemRoot','WINDIR','LANG'])if(process.env[key])env[key]=process.env[key]
  env.PATH=(process.env.PATH||'').split(delimiter).filter(p=>isAbsolute(p)&&!/^[/\\]{2}/.test(p)).join(delimiter)
  return env
}
export async function stopTree(child){
  if(!child.pid)return false
  if(process.platform!=='win32'){
    try{process.kill(-child.pid,'SIGKILL');return true}catch{return false}
  }
  if(!process.env.SystemRoot)return false
  return new Promise(resolve=>{
    const stop=spawn(join(process.env.SystemRoot,'System32','taskkill.exe'),['/pid',String(child.pid),'/T','/F'],
      {shell:false,windowsHide:true,stdio:'ignore',timeout:6000,env:{SystemRoot:process.env.SystemRoot}})
    stop.once('error',()=>resolve(false))
    stop.once('close',code=>resolve(code===0))
  })
}
