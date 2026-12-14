import {spawn} from 'node:child_process'
import {existsSync,lstatSync,realpathSync} from 'node:fs'
import {join,resolve,basename,isAbsolute} from 'node:path'
import {fileURLToPath} from 'node:url'

const script=fileURLToPath(new URL('./legacy_office_worker.py',import.meta.url))
const python=fileURLToPath(new URL('../../../office-runtime/python/python.exe',import.meta.url))
const error=code=>Object.assign(new Error(code),{code})
function local(path){
  return path&&isAbsolute(path)&&!/^[/\\]{2}/.test(path)&&existsSync(path)&&
    lstatSync(path).isFile()&&realpathSync(path)===resolve(path)
}
function office(){
  const win=process.platform==='win32'
  const explicit=process.env.JUSCITE_SOFFICE||process.env.JUSCITE_LIBREOFFICE
  const candidates=explicit?[explicit]:win?[process.env.ProgramFiles,process.env['ProgramFiles(x86)']]
    .filter(Boolean).map(dir=>join(dir,'LibreOffice','program','soffice.com')):['/usr/bin/soffice','/opt/libreoffice/program/soffice']
  return candidates.find(p=>local(p)&&(!win||basename(p).toLowerCase()==='soffice.com'))||null
}

// The child is owned by this invocation. Never locate or stop processes by name.
export function runConversion(data,signal,timeout=60000){
  signal.throwIfAborted()
  if(!local(python)||!local(script))throw error('unsupported')
  return new Promise((ok,fail)=>{
    const child=spawn(python,['-I','-B','-X','utf8',script,'batch'],{windowsHide:true,stdio:['pipe','pipe','ignore']})
    let output='',failure,stopping
    const abort=()=>{
      if(stopping||child.exitCode!=null||child.signalCode!=null||!child.pid)return
      failure=signal.aborted?'cancelled':'conversion_timeout'
      if(process.platform!=='win32'){child.kill('SIGTERM');return}
      stopping=new Promise(done=>{
        const killer=spawn(join(process.env.SystemRoot,'System32/taskkill.exe'),['/pid',String(child.pid),'/t','/f'],
          {windowsHide:true,stdio:'ignore',timeout:10000})
        const finish=()=>{
          if(child.exitCode===null&&child.signalCode===null)child.kill()
          done()
        }
        killer.once('error',finish)
        killer.once('close',finish)
      })
    }
    const timer=setTimeout(abort,timeout)
    signal.addEventListener('abort',abort,{once:true})
    child.on('error',()=>{failure='unsupported'})
    child.stdin.on('error',()=>{if(!failure)failure='conversion_failed'})
    child.stdout.setEncoding('utf8').on('data',part=>{output+=part;if(output.length>1000000)abort()})
    child.once('close',async code=>{
      clearTimeout(timer)
      signal.removeEventListener('abort',abort)
      await stopping
      if(signal.aborted||failure)return fail(error(signal.aborted?'cancelled':failure))
      try{
        const result=JSON.parse(output)
        if(code===0&&result.status==='ok')ok(result.result)
        else fail(error(result.error||'conversion_failed'))
      }catch{fail(error('conversion_failed'))}
    })
    child.stdin.end(JSON.stringify({...data,office:data.action==='office'?office():undefined}))
  })
}
