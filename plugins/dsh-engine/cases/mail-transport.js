/** Fixed stdlib worker; no model/provider credential environment or protocol logs. */
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {delimiter,dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {NamedApiError} from './index.js'
const worker=fileURLToPath(new URL('./mail-worker.py',import.meta.url))

function python(config) {
  const roots=(process.env.JUSCITE_SKILL_ROOTS||'').split(delimiter).filter(Boolean)
  for(const root of roots){
    const resources=join(root,'..'),home=join(resources,'office-runtime/python'),command=process.platform==='win32'?join(home,'python.exe'):join(home,'bin/python3')
    if(existsSync(command))return {command,prefix:[],home}
    if(existsSync(join(resources,'app.asar'))||existsSync(join(resources,'app.asar.unpacked')))throw new NamedApiError('mail_python_unavailable','随附Office Python缺失，请修复Juscite安装',503)
  }
  const command=config?.mailPython?.command||process.env.JUSCITE_OFFICE_PYTHON||process.env.JUSCITE_PYTHON
  return command?{command,prefix:config?.mailPython?.prefix||[]}:{command:process.platform==='win32'?'py':'python3',prefix:process.platform==='win32'?['-3']:[]}
}
export function mailWorker(ctx,config,input,{signal,onEvent=()=>{}}={}) {
  const selected=python(config),env={PYTHONUTF8:'1',PYTHONDONTWRITEBYTECODE:'1'}
  for(const key of ['SystemRoot','SYSTEMROOT','WINDIR','PATH','Path','TEMP','TMP','LD_LIBRARY_PATH'])if(process.env[key])env[key]=process.env[key]
  if(selected.home)env.PYTHONHOME=selected.home
  let child,buffer='',result,settled=false,timedOut=false,brokerClosed=false,workerCode
  const exited=new Promise((resolveExit)=>{workerCode=resolveExit})
  const completion=new Promise((resolveResult,reject)=>{
    const fail=(code,message,status=503)=>{if(settled)return;settled=true;reject(new NamedApiError(code,message,status))}
    try{child=spawn(selected.command,[...selected.prefix,'-I','-X','utf8','-B',worker],{cwd:dirname(worker),env,stdio:['pipe','pipe','pipe'],windowsHide:true})}catch{fail('mail_python_unavailable','邮件处理环境无法启动，请修复Juscite安装');workerCode();return}
    const stop=()=>{brokerClosed=true;child.kill()}
    const timer=setTimeout(()=>{timedOut=true;stop()},5*60*1000)
    signal?.addEventListener('abort',stop,{once:true})
    if(signal?.aborted)stop()
    const frames=[]
    let processing=Promise.resolve()
    const handle=async frame=>{
      if(frame.type==='gate'){
        let allowed=false
        if(!brokerClosed)try{
          if(typeof ctx.connection.assertOutbound!=='function')throw new Error('owner unavailable')
          const host=input.account?.[input.operation.startsWith('smtp')||input.operation==='send'?'smtp_host':'imap_host']
          if(frame.domain!==host)throw new Error('unexpected host')
          await ctx.connection.assertOutbound(frame.domain);allowed=true
        }catch{allowed=false}
        if(child.stdin.writable)child.stdin.write(JSON.stringify({allowed})+'\n')
      }else if(frame.type==='event')await onEvent(frame)
      else if(frame.type==='result')result=frame
      else throw new Error('mail worker contract invalid')
    }
    child.stdout.setEncoding('utf8')
    child.stdout.on('data',data=>{
      buffer+=data
      for(let end=buffer.indexOf('\n');end>=0;end=buffer.indexOf('\n')){frames.push(buffer.slice(0,end));buffer=buffer.slice(end+1)}
      for(const line of frames.splice(0))processing=processing.then(()=>handle(JSON.parse(line)))
      processing.catch(()=>{stop();fail('mail_worker_invalid','邮件处理回执无法读取，未确认操作完成')})
    })
    // Consume diagnostics without retaining or exposing credential-bearing server errors.
    child.stderr.resume()
    child.stdin.on('error',()=>{if(!settled&&child.exitCode===null)stop()})
    child.on('error',()=>{if(!child.pid){clearTimeout(timer);signal?.removeEventListener('abort',stop);workerCode()}fail('mail_python_unavailable','邮件处理环境无法启动，请修复Juscite安装')})
    child.on('close',async()=>{
      clearTimeout(timer);signal?.removeEventListener('abort',stop);brokerClosed=true
      try{await processing}catch{fail('mail_worker_invalid','邮件处理回执无法读取，未确认操作完成')}
      workerCode()
      if(settled)return
      settled=true
      if(signal?.aborted)return reject(new NamedApiError('mail_cancelled','邮件操作已取消',409))
      if(timedOut)return reject(new NamedApiError('mail_timeout','邮件操作超过五分钟，结果未确认',503))
      if(!result)return reject(new NamedApiError('mail_worker_incomplete','邮件处理未返回完整回执，结果未确认',503))
      resolveResult(result)
    })
    child.stdin.write(JSON.stringify(input)+'\n')
  })
  return {completion,exited,cancel:()=>{brokerClosed=true;child?.kill()},get pid(){return child?.pid}}
}
