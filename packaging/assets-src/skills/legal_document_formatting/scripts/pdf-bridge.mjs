import {spawn} from 'node:child_process'
import {isAbsolute,dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {mkdtemp,writeFile,readFile,rm,stat,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
const scripts=dirname(fileURLToPath(import.meta.url))
const python=join(scripts,'../../../office-runtime/python/python.exe')
const fail=code=>Object.assign(new Error(code),{code})
// Archive tools are local administrator configuration only. Neither executables
// nor arguments are accepted from the document, the request or the model.
async function archive(dir,signal){
 const local=path=>typeof path==='string'&&isAbsolute(path)&&!path.startsWith('\\\\')&&!path.startsWith('//')
 const file=async path=>local(path)&&(await stat(path).catch(()=>null))?.isFile()
 const {JUSCITE_PDF_GS:gs,JUSCITE_PDF_ICC:icc,JUSCITE_PDF_JAVA:java,JUSCITE_VERAPDF_HOME:home}=process.env
 if(!await file(java)||!local(home)||!await readdir(join(home,'bin')).then(list=>list.some(s=>s.endsWith('.jar')),()=>false))
   throw fail('PDF_ARCHIVE_VALIDATOR_UNAVAILABLE')
 if(!await file(gs))throw fail('PDF_ARCHIVE_GS_UNAVAILABLE')
 if(!await file(icc)||(await stat(icc)).size>8*1024*1024)throw fail('PDF_ARCHIVE_ICC_UNAVAILABLE')
 const profile=await readFile(icc,{signal})
 if(profile.length<128||profile.toString('ascii',36,40)!=='acsp'||profile.toString('ascii',16,20)!=='RGB ')
   throw fail('PDF_ARCHIVE_ICC_INVALID')
 await writeFile(join(dir,'profile.icc'),profile,{flag:'wx',signal})
 await writeFile(join(dir,'intent.ps'),[
   '%!PS',
   '[/_objdef {profile} /type /stream /OBJ pdfmark',
   '[{profile} << /N 3 >> /PUT pdfmark',
   '[{profile} (profile.icc) (r) file /PUT pdfmark',
   '[/_objdef {intent} /type /dict /OBJ pdfmark',
   '[{intent} << /Type /OutputIntent /S /GTS_PDFA1 /DestOutputProfile {profile} /OutputConditionIdentifier (Custom RGB) >> /PUT pdfmark',
   '[{Catalog} << /OutputIntents [ {intent} ] >> /PUT pdfmark',''
 ].join('\n'),{flag:'wx',signal})
 const env={TEMP:dir,TMP:dir,HOME:dir,USERPROFILE:dir}
 if(process.env.SystemRoot)env.SystemRoot=process.env.SystemRoot
 const exec=(program,args,code)=>new Promise((resolve,reject)=>{
   signal.throwIfAborted()
   const child=spawn(program,args,{cwd:dir,env,windowsHide:true,stdio:['ignore','pipe','ignore']})
   let failure='',size=0
   const chunks=[]
   const stop=()=>{failure=signal.reason?.name==='TimeoutError'?'PDF_TIMEOUT':'PDF_CANCELLED';child.kill()}
   signal.addEventListener('abort',stop,{once:true})
   child.on('error',()=>{failure=code})
   child.stdout.on('data',chunk=>{
     size+=chunk.length
     if(size>4*1024*1024){failure=code;child.kill()}
     else chunks.push(chunk)
   })
   child.on('close',status=>{
     signal.removeEventListener('abort',stop)
     if(failure||status!==0)reject(fail(failure||code))
     else resolve(Buffer.concat(chunks).toString('utf8'))
   })
 })
 await exec(python,['-I','-B','-X','utf8',join(scripts,'pdf_worker.py'),'archive-ready',
   '--input','0.bin','--output','printable.pdf'],'PDF_ARCHIVE_CONVERSION_FAILED')
 await exec(gs,['-q','-dSAFER','--permit-file-read=profile.icc','-dBATCH','-dNOPAUSE','-dPDFSTOPONERROR',
   '-dPDFA=2','-dPDFACompatibilityPolicy=2','-sDEVICE=pdfwrite','-sColorConversionStrategy=RGB','-dAutoRotatePages=/None',
   '-dPreserveAnnots=true','-sOutputFile=archive.pdf','intent.ps','printable.pdf'],'PDF_ARCHIVE_CONVERSION_FAILED')
 const output=join(dir,'archive.pdf')
 if(!await file(output)||(await stat(output)).size>64*1024*1024)throw fail('PDF_ARCHIVE_CONVERSION_FAILED')
 const report=await exec(java,['-Djava.awt.headless=true','-Dfile.encoding=UTF-8','-Duser.home='+dir,'-Djava.io.tmpdir='+dir,
   '-Dapp.home='+dir,'-Dapp.repo='+join(home,'bin'),'-Dbasedir='+dir,'-Xmx512m','-cp',join(home,'bin','*'),
   'org.verapdf.apps.GreenfieldCliWrapper','--flavour','2b','--format','xml','archive.pdf'],'PDF_ARCHIVE_VALIDATION_FAILED')
 return {report}
}

export async function runPdf(operation,files,params={},signal){
 if(!['archive','form-apply','watermark','seal','merge-docx','merge-supplement','cert-crop','decrypt','inspect','images-to-pdf','form-fill','form-inspect','merge','split','rotate','preview','overlay','compress'].includes(operation))throw fail('PDF_INVALID_ARGUMENT')
 if(!Array.isArray(files)||!files.length||files.length>100||files.reduce((n,f)=>n+f.bytes.length,0)>64*1024*1024)throw fail('PDF_INPUT_INVALID')
 if(params.passwords!==undefined&&(!Array.isArray(params.passwords)||params.passwords.length>32||params.passwords.some(p=>typeof p!=='string'||p.length>512)))throw fail('PDF_INPUT_INVALID')
 signal?.throwIfAborted()
 const dir=await mkdtemp(join(tmpdir(),'juscite-pdf-'))
 try{
  const args=['-I','-B','-X','utf8',join(scripts,operation==='merge-docx'?'docx_worker.py':'pdf_worker.py'),operation]
  for(const [i,file] of files.entries()){
   const source=join(dir,i+'.bin')
   await writeFile(source,file.bytes,{flag:'wx',signal})
   args.push('--input',source)
  }
  if(operation==='archive'){
   if(files.length!==1)throw fail('PDF_INVALID_ARGUMENT')
   signal=AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(60000)])
   params=await archive(dir,signal)
  }
  const target=join(dir,operation==='archive'?'archive.pdf':operation==='merge-docx'?'derived.docx':'derived.pdf')
  const hasOutput=!['inspect','form-inspect','preview'].includes(operation)
  if(operation!=='archive'&&(operation==='preview'||hasOutput))args.push('--output',target)
  const input=JSON.stringify({...params,names:files.map(f=>f.name)})
  signal?.throwIfAborted()
  const info=await new Promise((resolve,reject)=>{
   const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>['systemroot','windir','path','pathext','comspec'].includes(name.toLowerCase())))
   Object.assign(env,{TMP:dir,TEMP:dir,USERPROFILE:dir,HOME:dir})
   const child=spawn(python,args,{windowsHide:true,cwd:dir,env,stdio:['pipe','pipe','ignore']})
   let output='',failure
   const stop=()=>{failure=signal.reason?.name==='TimeoutError'?'PDF_TIMEOUT':'PDF_CANCELLED';child.kill()}
   const timeout=setTimeout(()=>{failure='PDF_TIMEOUT';child.kill()},60000)
   signal?.addEventListener('abort',stop,{once:true})
   child.on('error',()=>{failure='PDF_ENGINE_UNAVAILABLE'})
   child.stdin.on('error',()=>{failure??='PDF_ENGINE_UNAVAILABLE'})
   child.stdout.setEncoding('utf8')
   child.stdout.on('data',chunk=>{
    output+=chunk
    if(output.length>16*1024*1024){failure='PDF_RESULT_TOO_LARGE';child.kill()}
   })
   child.on('close',code=>{
    clearTimeout(timeout)
    signal?.removeEventListener('abort',stop)
    if(failure)return reject(fail(failure))
    let value
    try{value=JSON.parse(output)}catch{return reject(fail('PDF_ENGINE_UNAVAILABLE'))}
    if(code!==0||!(operation==='merge-docx'?value.status==='ok':value.ok))return reject(fail(value.error?.code||(operation==='merge-docx'?'DOCX_MERGE_FAILED':'PDF_PROCESS_FAILED')))
    resolve(value)
   })
   child.stdin.end(operation==='merge-docx'?'':input)
  })
  signal?.throwIfAborted()
  return {info,bytes:hasOutput?await readFile(target,{signal}):undefined}
 }finally{await rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100})}
}
