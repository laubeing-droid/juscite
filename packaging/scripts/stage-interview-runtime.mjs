import {execFileSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, existsSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {dirname, join} from 'node:path'

const packaging = dirname(dirname(fileURLToPath(import.meta.url)))
export function stageInterviewRuntime(resources) {
  mkdirSync(resources, {recursive:true})
  const scratch = mkdtempSync(join(resources, '.interview-'))
  const target = join(resources, 'interview-runtime')
  const staging = join(scratch, 'runtime')
  const old = join(scratch, 'previous')
  const args = ['-I','-B','-X','utf8']
  const opts = {windowsHide:true,timeout:300000}
  try {
    execFileSync(join(packaging,'assets-src','office-runtime','python','python.exe'), [
      ...args,join(packaging,'scripts','unpack-interview.py'),join(packaging,'assets-src','interview-runtime'),
      join(packaging,'pip-wheels','interview'),staging],opts)
    const worker = join(packaging,'..','plugins','dsh-engine','cases','interview-worker.py')
    const python = join(staging,'python.exe')
    const input = ['facts','parties','declaration'].map(definition=>JSON.stringify({
      id: definition, op:'assemble', payload:{definition,events:[]}
    })).join('\n')+'\n'
    const replies = execFileSync(python,[...args,worker,'--questionnaire'],{...opts,input,encoding:'utf8'})
      .trim().split('\n').map(line=>JSON.parse(line))
    if(replies.length!==3 || replies.some(r=>!r.ok || !r.result?.screen?.fields?.length))
      throw Error('问卷运行时自检失败 '+JSON.stringify(replies))
    const exercises=['knn','svm','rf'].map(algorithm=>{
      const samples=Array.from({length:16},(_,i)=>({label:i%2?'借款':'离婚',
        input:algorithm==='rf'?{x:i%2}:{0:'离婚协议子女抚养',1:'借款偿还本金'}[i%2]}))
      return JSON.stringify({id:algorithm,op:'classify',payload:{algorithm,samples}})
    })
    const trained=execFileSync(python,[...args,worker,'--questionnaire-ml'],
      {...opts,input:exercises.join('\n')+'\n',encoding:'utf8'}).trim().split('\n').map(line=>JSON.parse(line))
    if(trained.length!==3||trained.some(r=>!r.ok||r.result?.prediction!=='离婚'))
      throw Error('分类自检失败 '+JSON.stringify(trained))
    console.log('interview-runtime: trained',trained.map(r=>r.id))
    writeFileSync(join(staging,'available.json'),JSON.stringify({engine:'docassemble-1.10.18',checked:replies.map(r=>r.id)}))
    if(existsSync(target)) renameSync(target,old)
    try {renameSync(staging,target)}
    catch(error){if(existsSync(old))renameSync(old,target);throw error}
    console.log('interview-runtime: validated',replies.map(r=>r.id))
  } finally {
    if(!existsSync(old)||existsSync(target)) rmSync(scratch,{recursive:true,force:true,maxRetries:3})
  }
}

