#!/usr/bin/env node
/** #142 actual local Office OCR + intake job ownership. Synthetic files only. */
// @cat: 守卫
import assert from 'node:assert/strict'
import {test,after} from 'node:test'
import {spawnSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname,resolve,basename} from 'node:path'
import {fileURLToPath} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {extractIntakeDocument} from '../plugins/dsh-engine/workspace/intake-document.js'
import {createIntakeRecognitionService} from '../plugins/dsh-engine/workspace/intake.js'

const repo=fileURLToPath(new URL('..',import.meta.url)),root=mkdtempSync(join(tmpdir(),'juscite-142-document-'))
const python=join(repo,'packaging/assets-src/office-runtime/python/python.exe'),previousPython=process.env.JUSCITE_OFFICE_PYTHON
process.env.JUSCITE_OFFICE_PYTHON=python
const JSZip=createRequire(join(repo,'shell-source/package.json'))('jszip')
const text='【北京市朝阳区人民法院】原告合成林安宁，被告合成赵明远，买卖合同纠纷，定于2026年12月18日09:30开庭。标的额：12万元。'
const input=(name,bytes)=>({name,dataBase64:Buffer.from(bytes).toString('base64')})
const create=spawnSync(python,['-I','-B','-X','utf8','-c',`from PIL import Image,ImageDraw,ImageFont\nfrom pathlib import Path\np=Path(${JSON.stringify(root)})\nim=Image.new('RGB',(1300,400),'white');d=ImageDraw.Draw(im);f=ImageFont.truetype('C:/Windows/Fonts/msyh.ttc',55)\nd.multiline_text((50,40),'SYNTHETIC 12368\\n合成材料 北京市朝阳区人民法院\\n2026年12月18日 开庭',font=f,fill='black',spacing=20)\nim.save(p/'synthetic.png');im.save(p/'scanned.pdf','PDF',resolution=200)\nim.save(p/'cancel.pdf','PDF',resolution=200,save_all=True,append_images=[im]*15)`],{windowsHide:true,encoding:'utf8'})
assert.equal(create.status,0,create.stderr)
const image=readFileSync(join(root,'synthetic.png')),scan=readFileSync(join(root,'scanned.pdf'))
after(()=>{
 if(previousPython===undefined)delete process.env.JUSCITE_OFFICE_PYTHON;else process.env.JUSCITE_OFFICE_PYTHON=previousPython
 if(dirname(resolve(root))!==resolve(tmpdir())||!basename(root).startsWith('juscite-142-document-'))throw Error('probe_temp_scope_invalid')
 rmSync(root,{recursive:true,force:true})
})

test('native text is exact and does not require an OCR engine or model',async()=>{
 process.env.JUSCITE_OFFICE_PYTHON=join(root,'missing-python.exe')
 try{const value=await extractIntakeDocument(input('合成短信.txt',text));assert.equal(value.sourceText,text);assert.equal(value.document.method,'text-layer');assert.equal(value.document.manualReviewRequired,true)}finally{process.env.JUSCITE_OFFICE_PYTHON=python}
})
test('existing OOXML extraction supplies human-reviewable text',async()=>{
 const zip=new JSZip();zip.file('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>合成传票12368</w:t></w:r></w:p></w:body></w:document>')
 const value=await extractIntakeDocument(input('合成传票.docx',await zip.generateAsync({type:'nodebuffer'})))
 assert.equal(value.sourceText,'合成传票12368');assert.equal(value.document.method,'text-layer')
})
test('invalid bytes and unsupported extensions are refused',async()=>{
 await assert.rejects(extractIntakeDocument({name:'x.txt',dataBase64:'not base64'}),{code:'intake_document_invalid'})
 await assert.rejects(extractIntakeDocument(input('x.exe','synthetic')),{code:'intake_document_invalid'})
})
test('missing local engine fails closed without model fallback',async()=>{
 process.env.JUSCITE_OFFICE_PYTHON=join(root,'missing-python.exe')
 try{await assert.rejects(extractIntakeDocument(input('synthetic.png',image)),{code:'intake_ocr_unavailable'})}finally{process.env.JUSCITE_OFFICE_PYTHON=python}
})
test('missing Chinese model is refused, never silently switched to English',()=>{
 const child=spawnSync(python,['-I','-B','-X','utf8',join(repo,'plugins/dsh-engine/workspace/intake-document-worker.py')],{windowsHide:true,encoding:'utf8',input:JSON.stringify({tessdata:join(root,'no-models')})})
 assert.equal(child.status,1);assert.equal(JSON.parse(child.stdout).code,'intake_ocr_language_missing')
})
for(const [name,bytes]of [['synthetic.png',image],['scanned.pdf',scan]])test('actual Chinese/English local OCR: '+name,async()=>{
 const result=await extractIntakeDocument(input(name,bytes)),normalized=result.sourceText.replace(/\s/g,'')
 assert.ok(normalized.includes('12368')&&normalized.includes('人民法院'),result.sourceText)
 assert.equal(result.document.method,'local-ocr');assert.equal(result.document.engine,'tesseract');assert.equal(result.document.local,true)
})
test('actual OCR works inside a Chinese temporary-profile path',async()=>{
 const directory=join(root,'合成中文临时目录'),oldTemp=process.env.TEMP,oldTmp=process.env.TMP;mkdirSync(directory)
 process.env.TEMP=directory;process.env.TMP=directory
 try{const result=await extractIntakeDocument(input('合成传票.png',image));assert.ok(result.sourceText.replace(/\s/g,'').includes('人民法院'))}
 finally{if(oldTemp===undefined)delete process.env.TEMP;else process.env.TEMP=oldTemp;if(oldTmp===undefined)delete process.env.TMP;else process.env.TMP=oldTmp}
})
test('intake jobs are cookie-scoped and do not call a model or create a draft',async()=>{
 const service=createIntakeRecognitionService({requestOwner:()=>{throw Error('local document must not call a model')}})
 try{
  const job=service.document(input('合成短信.txt',text),'synthetic-session-a')
  assert.throws(()=>service.status(job.id,'synthetic-session-b'),{code:'intake_job_not_found'})
  while(service.status(job.id,'synthetic-session-a').status==='running')await delay(5)
  const result=service.status(job.id,'synthetic-session-a').result
  assert.equal(result.sourceText,text);assert.equal(result.draft,undefined);assert.equal(result.document.local,true)
 }finally{await service.dispose()}
})
test('cancellation and disposal wait for the same owned job without applying a result',async()=>{
 let stopped=false
 const service=createIntakeRecognitionService({documentText:(_input,{signal})=>new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>{stopped=true;reject(signal.reason)},{once:true}))})
 const job=service.document(input('x.txt','synthetic'),'synthetic-session')
 const result=await service.cancel(job.id,'synthetic-session')
 assert.equal(stopped,true);assert.equal(result.status,'cancelled');assert.equal(result.result,undefined)
 await service.dispose();assert.throws(()=>service.status(job.id,'synthetic-session'),{code:'intake_job_not_found'})
})
test('actual local worker abort closes before temp cleanup; originals are unchanged',async()=>{
 const controller=new AbortController(),before=new Set(readdirSync(tmpdir()).filter(name=>name.startsWith('juscite-intake-ocr-')))
 const pending=extractIntakeDocument(input('cancel.pdf',readFileSync(join(root,'cancel.pdf'))),{signal:controller.signal})
 const timer=setTimeout(()=>controller.abort(),500)
 try{await assert.rejects(pending,error=>error.name==='AbortError')}finally{clearTimeout(timer)}
 assert.deepEqual(new Set(readdirSync(tmpdir()).filter(name=>name.startsWith('juscite-intake-ocr-'))),before)
 assert.deepEqual(readFileSync(join(root,'synthetic.png')),image);assert.deepEqual(readFileSync(join(root,'scanned.pdf')),scan)
})
