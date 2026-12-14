import {spawn} from 'node:child_process'
import {copyFileSync,existsSync,lstatSync,mkdirSync,opendirSync,realpathSync,statSync} from 'node:fs'
import {isAbsolute,basename,join,relative,sep} from 'node:path'
import {fail,skillRoot,stopTree} from './env.js'
import {findPython,launcher} from './python.js'

function inside(dir,path){
  const rel=relative(dir,path)
  return !!rel&&!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep)
}
export function localFile(root,name){
  if(typeof name!=='string'||!name||isAbsolute(name)||name.includes(':')||name.includes('\0')||
    name.split(/[\\/]/).some(p=>!p||p==='..'||p==='.'))fail('viz_path_denied',403)
  const file=join(root,name)
  if(!existsSync(file))fail('viz_file_missing',404)
  const real=realpathSync(file)
  if(!inside(root,real)||lstatSync(file).isSymbolicLink()||!statSync(real).isFile()||statSync(real).nlink>1)fail('viz_path_denied',403)
  return real
}
export function resolveScript(skill,script){
  const root=realpathSync(skillRoot(skill)),dir=join(root,skill)
  if(lstatSync(dir).isSymbolicLink()||!inside(root,realpathSync(dir)))fail('viz_skill_denied',403)
  const entry={'viz-chronicle-master':'build_xlsx','viz-fact-chronology-master':'build_page',
    'viz-trial-confrontation-master':'build_matrix','viz-timeline-master':'pipeline',
    'viz-litigation-visual-redraw':'render'}[skill]||'make'
  const name=script??('scripts/'+entry+'.py')
  if(typeof name!=='string'||!/^scripts[\\/][\w.-]+\.py$/i.test(name))fail('viz_script_denied',403)
  const file=localFile(dir,name)
  if(!/\.py$/i.test(file)||!inside(join(dir,'scripts'),file))fail('viz_script_denied',403)
  return {root,dir,file,name}
}

export function changedFiles(dir,started){
  const files=[]
  let entries=0,scanLimited=false
  function visit(folder,depth){
    const dh=opendirSync(folder)
    try{
      for(let row;(row=dh.readSync());){
        if(++entries>20000||files.length>=60){scanLimited=true;return}
        if(row.name.startsWith('.')||row.isSymbolicLink())continue
        const path=join(folder,row.name)
        if(row.isDirectory()){
          if(depth>=5)scanLimited=true
          else if(!['node_modules','__pycache__','venv'].includes(row.name))visit(path,depth+1)
        }else if(row.isFile()){
          const st=lstatSync(path)
          if(st.nlink===1&&st.mtimeMs>=started-1000)files.push(relative(dir,path).split(sep).join('/'))
        }
      }
    }finally{dh.closeSync()}
  }
  try{if(realpathSync(dir)!==dir)fail('viz_directory_changed');visit(dir,0)}
  catch{scanLimited=true}
  return {files:files.sort(),scanLimited,...(scanLimited?{warning:'scan_limited'}:{})}
}

export function prepare(input,workspace,runId,timelineDir){
  if(!isAbsolute(workspace||'')||/^[\\/]{2}/.test(workspace))fail('viz_workspace_required',403)
  if(input.cwd!==undefined||input.workspace!==undefined)fail('viz_cwd_denied',403)
  const script=resolveScript(input.skill,input.script)
  const args=input.args??[]
  if(!Array.isArray(args)||args.length>200||args.some(s=>typeof s!=='string'||s.includes('\0')||s.length>16384||
    /(?:^|=)(?:[a-z]:|[\\/])|(?:^|[\\/=])\.\.(?:[\\/]|$)/i.test(s)))fail('viz_arguments_invalid')
  if(basename(script.file).toLowerCase()==='doctor.py'&&
    (args.length!==2||args[0]!=='--for'||args[1]!=='timeline'))
    fail('viz_doctor_denied: 仅支持 --for timeline，使用随包字体，不允许联网安装',403)
  const timeout=input.timeoutSeconds??300
  if(!Number.isInteger(timeout)||timeout<5||timeout>1800)fail('viz_timeout_invalid')
  const root=realpathSync(workspace),runs=timelineDir??join(root,'viz-runs')
  if(!existsSync(runs))mkdirSync(runs)
  if(lstatSync(runs).isSymbolicLink()||realpathSync(runs)!==runs)fail('viz_cwd_denied',403)
  const cwd=join(runs,runId)
  mkdirSync(cwd)
  const argv=args.map((s,i)=>{
    if(!s.startsWith('@material:')&&!s.startsWith('@example:'))return s
    const example=s.startsWith('@example:')
    const file=localFile(example?script.dir:root,(example?'examples/':'')+s.slice(s.indexOf(':')+1))
    const box=join(cwd,'.input',String(i))
    mkdirSync(box,{recursive:true})
    const dest=join(box,basename(file))
    copyFileSync(file,dest)
    return dest
  })
  return {cwd,script,argv,timeout}
}

export async function execute(plan,record,controller){
  const {cwd,script,argv,timeout}=plan
  const {signal}=controller
  const timer=setTimeout(()=>controller.abort('timeout'),timeout*1000)
  let stopping,abort
  try{
    const {executable,env,version}=await findPython(script.root,cwd,signal)
    record.pythonVersion=version
    signal.throwIfAborted()
    const child=spawn(executable,['-I','-B','-X','utf8','-c',launcher,script.file,...argv],{
      shell:false,windowsHide:true,cwd,env,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe']})
    for(const [name,stream] of [['stdoutTail',child.stdout],['stderrTail',child.stderr]]){
      stream.setEncoding('utf8')
      stream.on('data',text=>{
        const value=record[name]+text
        record[name]=value.slice(-24000)
        if(value.length>24000)record.truncated=true
      })
    }
    record.exitCode=await new Promise((resolve,reject)=>{
      child.once('error',reject)
      child.once('close',(code,signal)=>{record.exitSignal=signal;resolve(code)})
      abort=()=>{
        stopping=stopTree(child).catch(()=>false)
        void stopping.then(ok=>{
          if(!ok){
            child.kill();child.stdout.destroy();child.stderr.destroy();child.unref();resolve(null)
          }
        })
      }
      signal.addEventListener('abort',abort,{once:true})
    })
    if(stopping)record.processTree=await stopping?'terminated':'unknown'
    signal.throwIfAborted()
    if(record.exitCode!==0)fail(/ModuleNotFoundError|ImportError|缺少.*依赖/.test(record.stderrTail+record.stdoutTail)?
      'viz_dependency_missing: 请修复安装':'viz_script_failed')
    record.status='done'
  }catch(error){
    const cancelled=signal.aborted&&signal.reason!=='timeout'
    record.status=cancelled?'cancelled':'failed'
    record.error=cancelled?'viz_cancelled':signal.aborted?'viz_timeout':error.vizStatus?error.message:'viz_process_failed'
  }finally{
    clearTimeout(timer)
    if(abort)signal.removeEventListener('abort',abort)
    Object.assign(record,changedFiles(cwd,record.started),{finished:Date.now()})
  }
}
