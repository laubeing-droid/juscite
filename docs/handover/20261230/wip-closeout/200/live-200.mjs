import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { resolve, join } from 'node:path'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
const { sendRuntimeHttpRequest } = await import(resolve(process.argv[2], 'main/runtime-http.js'))
const { fixture } = await import(resolve('.github/scripts/probe-installed-lawyer.mjs'))
const root = mkdtempSync(join(tmpdir(),'jc200-'))
const runtime = spawn(process.execPath, ['runtime/dist/cli/serve-entry.js', '--host', '127.0.0.1', '--port', '0', '--insecure', '--data-dir', join(root,'data')], {
 env: { PATH: process.env.PATH, HOME: root, APPDATA: root, LOCALAPPDATA: root, USERPROFILE: root, JUSCITE_SKIP_LOCAL_ENV: '1' },
 stdio:['ignore','pipe','pipe']
})
const closed = once(runtime, 'close')
try {
 let text = ''
 for (const f of [runtime.stdout,runtime.stderr]) f.on('data', b => text += b.toString())
 const until = Date.now()+180000
 while(!text.includes('dsh plugins ready: phase=final') && Date.now() < until && runtime.exitCode === null) await wait(200)
 assert.ok(text.includes('dsh plugins ready: phase=final'))
 const port = JSON.parse(/JUSCITE_READY (\{[^\n]*\})/.exec(text)[1]).port
 const send = (route, body) => sendRuntimeHttpRequest({port, path:'/v1/dsh/plugin-api/api/juscite-workspace/intake/'+route, method:body?'POST':'GET', body,authHeaders:{},onAccessCookie(){}})
 const docs = new Set()
 for(let n=1;n<=3;n++){
   const bytes = await fixture()
   const start = await send('document-text',JSON.stringify({name:'合成合同'+n+'.docx', dataBase64:bytes.toString('base64')}))
   assert.equal(start.status,200)
   let {job}=JSON.parse(start.body)
   docs.add(job.id)
   const end=Date.now()+60000
   while(job.status==='running' && Date.now()<end){
     await wait(100)
     const result=await send('jobs?id='+encodeURIComponent(job.id))
     assert.equal(result.status,200)
     job=JSON.parse(result.body).job
   }
   assert.equal(job.status,'completed')
   assert.ok(job.result.note.includes('已读取文档文字层'))
   assert.ok(job.result.sourceText.includes('100元') && job.result.sourceText.includes('六月一日'))
   console.log('DOCX',n,start.status,job.status,'body+table OK')
 }
 assert.equal(docs.size,3)
 const cap=Math.ceil(20*1024*1024/3)*4+4096
 for(let n=1;n<=3;n++){
   const r=await send('document-text','A'.repeat(cap+1))
   assert.equal(r.status,413)
   assert.equal(JSON.parse(r.body).code,'body_too_large')
   console.log('over', n, cap+1, r.status, 'body_too_large')
 }
} finally { if (runtime.exitCode===null) runtime.kill(); await closed }
