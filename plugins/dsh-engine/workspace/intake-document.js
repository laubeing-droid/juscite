/** #142 local document-to-text; reuse workspace extraction and the Office OCR router. */
import {spawn} from 'node:child_process'
import {existsSync,readFileSync} from 'node:fs'
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises'
import {tmpdir,homedir} from 'node:os'
import {locks} from 'node:worker_threads'
import {dirname,extname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {tabularView,summarizeTabularText,isSpreadsheetFilename,EXTRACTABLE_EXTENSIONS,MAX_EXTRACT_BYTES,extractFile,extractFileDetailed} from './extract.mjs'
import {probeEncryption} from './material-jobs.js'

export const INTAKE_DOCUMENT_EXTENSIONS=[...EXTRACTABLE_EXTENSIONS,'.doc','.png','.jpg','.jpeg','.webp','.bmp','.tif','.tiff']
const worker=fileURLToPath(new URL('./intake-document-worker.py',import.meta.url))
const failure=(code,message,status=400)=>Object.assign(new Error(message),{code,status})

export function officeRuntime() {
 const supplied=process.env.JUSCITE_OFFICE_PYTHON
 if(supplied){const root=dirname(dirname(supplied));return{python:supplied,office:root,document:join(dirname(root),'document')}}
 for(let directory=dirname(worker);;directory=dirname(directory)){
  const office=join(directory,'office-runtime'),python=join(office,'python','python.exe')
  if(existsSync(python))return{python,office,document:join(directory,'document')}
  if(directory===dirname(directory))break
 }
 // 非 bundled 挂载（探针 rig/开发）走宿主 staging 拷贝，import.meta.url 相对锚失效：
 // 从数据目录向上找源码检出的 staged Office resources（与打包 assets 同源）。
 const dataDir=process.env.JUSCITE_DATA_DIR
 if(dataDir)for(let directory=dataDir;;directory=dirname(directory)){
  const assets=join(directory,'packaging','assets-src'),python=join(assets,'office-runtime','python','python.exe')
  if(existsSync(python))return{python,office:join(assets,'office-runtime'),document:join(assets,'document')}
  if(directory===dirname(directory))break
 }
 // Source checkout uses the same staged Office resources as packaging.
 const assets=fileURLToPath(new URL('../../../packaging/assets-src/',import.meta.url))
 return{python:join(assets,'office-runtime','python','python.exe'),office:join(assets,'office-runtime'),document:join(assets,'document')}
}

/** Spawn the bundled OCR worker once; request may carry pages (原页号数组) for PDF page-level routing. */
const contractModes=new Set(['validate_review_answer','parse_answerability','validate_grounding','build_collaboration'])
export function paddleAssets(){
 const home=process.env.JUSCITE_LAYOUT_HOME
 const root=process.env.JUSCITE_PADDLEOCR_MODEL_ROOT||join(homedir(),'.paddlex','official_models')
 const python=home&&join(home,'venv','Scripts','python.exe')
 const packages=process.env.JUSCITE_OCR_V6_PACKAGES
 if(!python||!existsSync(python))return
 const site=packages||join(home,'venv','Lib','site-packages')
 for(const [task,kind] of [['text_detection','det'],['text_recognition','rec']]){
  const list=join(site,'paddlex','modules',task,'model_list.py')
  if(!existsSync(list)||!readFileSync(list,'utf8').includes('PP-OCRv6_medium_'+kind))return
 }
 if(['det','rec'].every(kind=>existsSync(join(root,'PP-OCRv6_medium_'+kind,'inference.pdiparams'))))return {python,root,packages}
}

export async function runOcrWorker(request,{signal,onPage}={}){
 const streaming=request.mode==='ocr_pages'
 const inspecting=request.mode==='intake_probe'
 const layoutMode=request.mode==='document_layout'||request.layout==='docling'
 const networkMode=request.network_mode===undefined?'offline':request.network_mode
 if(!['offline','loopback'].includes(networkMode))throw failure('network_mode_invalid','仅允许预定义的 offline 或 loopback 网络模式',400)
 signal?.throwIfAborted()
 const runtime=officeRuntime(),executable=join(runtime.office,'tesseract','tesseract.exe')
 const citation=request.mode==='citation_extract'
 const render=request.mode==='document_page'
 if(layoutMode&&!existsSync(runtime.python))throw failure('layout_python_missing','布局解析所需的随包 Office Python 未安装',503)
 const contract=contractModes.has(request.mode)
 if(render&&!existsSync(runtime.python))throw failure('document_page_unavailable','选页渲染需要随包 Office Python',503)
 if(contract&&!existsSync(runtime.python))throw failure('review_python_missing','材料问答所需的 Office Python 未安装',503)
 if(citation&&!existsSync(runtime.python))throw failure('citation_python_missing','引文解析所需的 Office Python 未安装',503)
 if(request.mode==='law-review'&&!existsSync(runtime.python))throw failure('review_python_missing','本机规则审阅 Python 未安装',503)
 const electronic=['profile','rows','search'].includes(request.mode)
 if(electronic&&!existsSync(runtime.python))throw failure('electronic_python_missing','电子表格读取所需的随包 Python 未安装',503)
 if(request.mode==='watermark'&&!existsSync(runtime.python))throw failure('material_watermark_unavailable','水印处理组件未装配',503)
 if(!streaming&&!inspecting&&!render&&!contract&&!citation&&!electronic&&!layoutMode&&request.mode!=='watermark'&&request.mode!=='law-review'&&(!existsSync(runtime.python)||!existsSync(executable)))throw failure('intake_ocr_unavailable','随包本机OCR引擎缺失，请修复安装；未调用联网模型',503)
 const directory=await mkdtemp(join(tmpdir(),'juscite-intake-ocr-'))
 try{
  const paddle=streaming&&request.engine==='pp-ocrv6'
  const assets=paddle&&paddleAssets()
  if(paddle&&!assets)throw failure('ocr_v6_unavailable','本机未安装 PP-OCRv6 模型及运行环境',503)
  if(streaming&&request.engine==='local'&&!existsSync(executable))throw failure('intake_ocr_unavailable','本机 OCR 组件未安装',503)
  const allowed=new Set(['systemroot','windir','path','pathext','comspec'])
  const environment={...Object.fromEntries(Object.entries(process.env).filter(([key])=>allowed.has(key.toLowerCase()))),TEMP:directory,TMP:directory,PYTHONDONTWRITEBYTECODE:'1',PYTHONIOENCODING:'utf-8'}
  if(paddle)Object.assign(environment,{JUSCITE_OCR_V6_PACKAGES:assets.packages,USERPROFILE:directory,LOCALAPPDATA:directory,APPDATA:directory,JUSCITE_PADDLEOCR_MODEL_ROOT:assets.root,PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK:'True',
    PADDLE_PDX_CACHE_HOME:directory,PADDLE_HOME:directory,HF_HUB_OFFLINE:'1',FLAGS_allocator_strategy:'auto_growth',OMP_NUM_THREADS:'1'})
  const run=()=>new Promise((resolve,reject)=>{
   const workerArgs=['-I','-B','-X','utf8',worker,...(layoutMode?['--layout','docling']:[])]
   const child=spawn(paddle?assets.python:runtime.python,workerArgs,{stdio:['pipe','pipe','pipe'],windowsHide:true,env:environment,cwd:directory})
   let stdout='',stderrTail='',startError,stopping,timedOut=false
   child.stderr.setEncoding('utf8')
   child.stderr.on('data',chunk=>{stderrTail=(stderrTail+chunk).slice(-4096)})
   const stop=()=>{
    if(child.exitCode!==null||child.signalCode!==null)return
    if(stopping)return
    // The pure contract worker never forks. Terminate it immediately, without waiting for taskkill startup.
    if(contract||render){child.kill('SIGKILL');stopping=Promise.resolve();return}
    if(process.platform==='win32'&&child.pid)stopping=new Promise(done=>{
     const killer=spawn(join(process.env.SystemRoot||'C:/Windows','System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})
     killer.on('error',error=>{startError=error;child.kill('SIGKILL');done()});killer.on('close',()=>done())
    })
    else{child.kill('SIGKILL');stopping=Promise.resolve()}
   }
   const timeout=setTimeout(()=>{timedOut=true;stop()},layoutMode?20000:streaming?600000:90000)
   signal?.addEventListener('abort',stop,{once:true})
   child.on('error',error=>{startError=error})
   const limit=streaming||inspecting?32*1024*1024:2*1024*1024
   let summary
   child.stdout.setEncoding('utf8')
   child.stdout.on('data',chunk=>{
    if(stopping||signal?.aborted)return
    stdout+=chunk
    if(stdout.length>limit){startError=failure('intake_split_required','输出过大，请缩小范围后分批处理',413);stop();return}
    if(!streaming)return
    let end
    try{
     while((end=stdout.indexOf('\n'))!==-1&&!signal?.aborted){
      const row=JSON.parse(stdout.slice(0,end));stdout=stdout.slice(end+1)
      if('ok' in row)summary=row
      else onPage?.(row)
     }
    }catch(error){startError=error;stop()}
   })
   child.on('close',async code=>{
    clearTimeout(timeout);signal?.removeEventListener('abort',stop)
    if(stopping)await stopping
    if(signal?.aborted){reject(signal.reason);return}
    if(contract&&(timedOut||startError||stdout.length>2*1024*1024||!stdout)){
     reject(failure(timedOut?'review_contract_timeout':'review_worker_failed',timedOut?'引用契约校验超时':'引用契约进程启动失败或输出异常',timedOut?504:502));return
    }
    if(timedOut){reject(failure('intake_ocr_timeout','本机OCR超时，请拆分文档后重试；原文未替换',504));return}
    if(startError?.status){reject(startError);return}
    if(startError){reject(failure('intake_ocr_unavailable','随包本机OCR运行环境无法启动，请修复安装',503));return}
    let result
    const tail=stderrTail.trim()?`（${stderrTail.trim().slice(-240)}）`:''
    try{result=streaming&&summary?summary:JSON.parse(stdout)}catch{if(contract){reject(failure('review_worker_failed','引用契约进程输出异常'+tail,502));return}reject(failure('intake_ocr_failed','本机OCR未正常完成（坏输出或异常退出），请核对文档或缩小文件后重试'+tail,502));return}
    if(code!==0||!result.ok){reject(failure(result.code||'intake_ocr_failed',(result.message||'本机OCR未完成，原文未替换')+tail,422));return}
    resolve(result)
   })
   child.stdin.on('error',error=>{if(error.code!=='EPIPE')startError=error})
   child.stdin.end(JSON.stringify({...request,network_mode:networkMode,documentRoot:runtime.document,executable,tessdata:join(runtime.office,'tesseract','tessdata'),...(citation?{eyeCiteRoot:join(runtime.office,'addons','eyecite','py311-site')}: {})}))
   if(signal?.aborted)stop()
  })
  const value=await (paddle?locks.request('juscite:ppstructure:gpu0',{signal},run):run())
  if(render)value.image=await readFile(join(directory,'page.png'),'base64')
  return value
 }finally{await rm(directory,{recursive:true,force:true})}
}

/** K0080：PDF 无文本层页 → 本机 OCR（worker 按 pages 原页号逐页识别，回原页号合并）。
 * P01-W03：导出给 material-jobs ocrRunner（现本机 OCR 链，逐页信号已收）。 */
export async function extractDocumentCitations(input,{signal}={}){
 const {text,texts,jurisdiction}=input??{}
 const parts=Array.isArray(texts)?texts:[text]
 if(!['US','EU','CN'].includes(jurisdiction)||parts.length>10000||parts.some(value=>typeof value!=='string')||
  parts.reduce((length,value)=>length+value.length,0)>100000)throw failure('citation_input_invalid','请指定法域及十万字以内的本地文本')
 signal?.throwIfAborted()
 return runOcrWorker({mode:'citation_extract',jurisdiction,...(Array.isArray(texts)?{texts}:{text})},{signal})
}

/** #207：document-text 自动路径整册识别分批调度。runOcrWorker 非 streaming 档 90s 硬超时
 * （intake-document.js:100）对整册一次性路由无自适应——基线实测 ≈6.6s/页（probes/out/
 * baseline-20261226/blind-4 S2b：3 页对照件 19.8s，百页件 91.078s 终态 intake_ocr_timeout，
 * ≥约 15 页必超），90s ÷ 6.6s ≈ 13.6 页 ⇒ 每批 8 页（约 53s，留引擎冷启动余量）。
 * 整册改为逐批 spawn（每批独立享有 90s 硬超时），pages_detail 按原页号顺序合并。 */
export const OCR_PAGE_BATCH=8
export function ocrPageBatches(pageNumbers){
 return Array.from({length:Math.ceil(pageNumbers.length/OCR_PAGE_BATCH)},(_,index)=>pageNumbers.slice(index*OCR_PAGE_BATCH,(index+1)*OCR_PAGE_BATCH))
}
export function pdfPageRecognizer(bytes,{signal,renderScale}={}){
 return async (pageNumbers,abortSignal,pdfMode)=>{
  const runtime=officeRuntime(),executable=join(runtime.office,'tesseract','tesseract.exe')
  if(!existsSync(runtime.python)||!existsSync(executable))throw failure('intake_ocr_unavailable','随包本机OCR引擎缺失，请修复安装；未调用联网模型',503)
  const directory=await mkdtemp(join(tmpdir(),'juscite-intake-ocr-'))
  try{
   const source=join(directory,'source.pdf')
   await writeFile(source,bytes,{mode:0o600})
   const aborted=abortSignal??signal
   // #207 分批调度：每批独立 spawn；任一批失败即整体拒绝，与整册一次性语义一致
   //（extract.mjs:308 catch 后按页具名落账，本函数不改该契约）。
   const detail=[]
   for(const batch of ocrPageBatches(pageNumbers)){
    const result=await runOcrWorker({source,pages:batch,pdfMode,renderScale},{signal:aborted})
    detail.push(...result.pages_detail??(Array.isArray(result.pages)?result.pages:[]))
   }
   return detail
  }finally{await rm(directory,{recursive:true,force:true})}
 }
}

export {summarizeTabularText,isSpreadsheetFilename}

export async function probeIntakeDocuments(inputs,{signal}={}) {
 return Promise.all(inputs.map(async input=>{
  try {
   const result=await extractIntakeDocument(input,{signal,stage:'local'})
   return {name:input.name,pages:result.document.pages,textable:!!result.sourceText.trim()}
  } catch(error) {
   signal?.throwIfAborted()
   return {name:input?.name,pages:0,textable:false,error:error.code??'intake_probe_failed'}
  }
 }))
}

export async function extractIntakeDocument(input,options={},layoutOption) {
 const {original}=options
 const preview={ready:false,reason:'preview_pending'}
 try{
  const result=await extractIntakeBody(input,options)
  if(!result?.document||options.stage)return result
  const withLayout=await attachOptionalLayout(result,options,layoutOption??options.layout)
  return {...withLayout,phase:'parsed',originalSaved:Buffer.isBuffer(original),preview}
 }catch(error){
  if(Buffer.isBuffer(original))Object.assign(error,{phase:'saved',originalSaved:true,preview})
  throw error
 }
}

/* P12-W14/U0243：可选 Docling 布局适配（文字层之后、OCR 之前，不阻断）。
 * 只有 layout.enabled===true 才尝试；依赖 docling-core 缺失、超 20 秒或被取消都
 * 忽略该参数并保留现文字层结果，另以 layout 元信息提示无结构定位，不覆盖原件。 */
export const LAYOUT_TIMEOUT_MS = 20000

const layoutPageOf = prov => {
 const first=Array.isArray(prov)?prov.find(row=>row&&Number.isFinite(Number(row.page_no))):null
 const page=first?Number(first.page_no):null
 return {page,pageLevel:page===null,sourceRange:first?{page,bbox:first.bbox??null}:{page:null,bbox:null}}
}
const layoutTextOf = cell => {
 if(cell===null||cell===undefined)return ''
 if(typeof cell==='string')return cell
 if(typeof cell==='number'||typeof cell==='boolean')return String(cell)
 if(typeof cell.text==='string')return cell.text
 if(typeof cell.value==='string')return cell.value
 return ''
}

/** Docling 布局 JSON → 结构块候选（表行带列名、键值/脚注带页与来源范围、图片不生成文字事实）。
 * 表头支持合并跨列与二级表头；空值保留空串；复选框文本原样保留；嵌套表递归归列；
 * 无 prov 页码的块标 pageLevel=true（页级、非稳定位标）。 */
export function mapLayoutDocument(layoutJson){
 if(!layoutJson||typeof layoutJson!=='object')return []
 const blocks=[]
 const add=(block)=>blocks.push({order:blocks.length,...block})
 const texts=Array.isArray(layoutJson.texts)?layoutJson.texts:[]
 for(const item of texts){
  if(!item||typeof item!=='object')continue
  const label=String(item.label??'text')
  const text=String(item.text??item.orig??'')
  if(text==='')continue
  add({type:label==='paragraph'?'text':label,text,...layoutPageOf(item.prov),...(label==='footnote'?{footnote:true}:{})})
 }
 const tables=Array.isArray(layoutJson.tables)?layoutJson.tables:[]
 for(const table of tables){
  const data=table?.data??{}
  const cells=Array.isArray(data.table_cells)?data.table_cells:[]
  const numCols=Math.max(Number(data.num_cols)||0,...cells.map(c=>Number(c.col_idx||0)+Math.max(1,Number(c.col_span||1))))
  const numRows=Math.max(Number(data.num_rows)||0,...cells.map(c=>Number(c.row_idx||0)+Math.max(1,Number(c.row_span||1))))
  const cellAt=new Map()
  for(const cell of cells){
   const r=Number(cell.row_idx||0),c=Number(cell.col_idx||0)
   const rs=Math.max(1,Number(cell.row_span||1)),cs=Math.max(1,Number(cell.col_span||1))
   cellAt.set(r+':'+c,{...cell,row_span:rs,col_span:cs})
  }
  const rowHas=row=>[...cellAt.keys()].some(key=>key.startsWith(row+':'))
  const spans= [...cellAt.entries()].filter(([key])=>key.startsWith('0:')).some(([,cell])=>cell.col_span>1)
  const headerRows=numRows===0?0:(spans&&numRows>1&&rowHas(1)?2:1)
  const columns=[]
  for(let col=0;col<numCols;col++){
   let name=''
   let topText=''
   for(let row=0;row<headerRows;row++){
    const hit=[...cellAt.entries()].find(([key,cell])=>{const r=Number(key.split(':')[0]),c=Number(key.split(':')[1]);return r===row&&c<=col&&col<c+cell.col_span})
    const value=hit?layoutTextOf(hit[1]):''
    if(row===0)topText=value
    if(headerRows===1)name=value
    else if(row===1&&value)name=topText?topText+'/'+value:value
   }
   if(!name)name=topText||('列'+(col+1))
   const base=name
   let suffix=2
   while(columns.includes(name))name=base+'#'+(suffix++)
   columns.push(name)
  }
  const nestedOf=cell=>{
   if(!cell||typeof cell!=='object')return undefined
   if(cell.data&&Array.isArray(cell.data.table_cells)){
    const sub=mapLayoutDocument({tables:[{data:cell.data,prov:[]}]})[0]
    return sub?{nestedTable:{columns:sub.columns,rows:sub.rows}}:undefined
   }
   if(Array.isArray(cell.children))return cell.children.map(child=>layoutTextOf(child))
   return undefined
  }
  const rows=[]
  for(let row=headerRows;row<numRows;row++){
   const record={}
   for(let col=0;col<numCols;col++){
    const cell=cellAt.get(row+':'+col)
    record[columns[col]]=cell?nestedOf(cell)??layoutTextOf(cell):''
   }
   rows.push(record)
  }
  add({type:'table',columns,rows,...layoutPageOf(table.prov),...((table.caption)?{caption:String(table.caption)}:{})})
 }
 const kvs=[...(Array.isArray(layoutJson.key_value_items)?layoutJson.key_value_items:[]),...(Array.isArray(layoutJson.form_items)?layoutJson.form_items:[])]
 for(const item of kvs){
  if(!item||typeof item!=='object')continue
  const key=String(item.label??item.key??item.name??'')
  const value=layoutTextOf(item.value??item.text??'')
  if(key===''&&value==='')continue
  add({type:'key_value',key,value,...layoutPageOf(item.prov)})
 }
 const pictures=Array.isArray(layoutJson.pictures)?layoutJson.pictures:[]
 for(const picture of pictures){
  if(!picture||typeof picture!=='object')continue
  add({type:'picture',label:String(picture.label??'picture'),text:null,note:'图片不自动生成文字事实；图内文字需 OCR 识别',...layoutPageOf(picture.prov)})
 }
 return blocks
}

export async function extractOptionalLayout(options={},layout){
 if(layout?.enabled!==true)return {status:'disabled',structureBlocks:[]}
 const signal=options?.signal
 if(signal?.aborted)return {status:'cancelled',notice:'布局解析已取消：保留现文字层，无结构定位',structureBlocks:[]}
 const controller=new AbortController()
 const onAbort=()=>controller.abort()
 signal?.addEventListener('abort',onAbort,{once:true})
 const timer=setTimeout(()=>controller.abort(),LAYOUT_TIMEOUT_MS)
 try{
  const request={mode:'document_layout',layout:'docling',...(layout.layoutJson!==undefined?{layoutJson:layout.layoutJson}:{})}
  const response=await runOcrWorker(request,{signal:AbortSignal.any([controller.signal,...(signal?[signal]:[])])})
  if(response?.layout==='unavailable')
   return {status:'unavailable',notice:'本机未安装 docling-core：保留现文字层，无结构定位',structureBlocks:[]}
  const blocks=Array.isArray(response?.structureBlocks)?response.structureBlocks:(layout.layoutJson!==undefined?mapLayoutDocument(layout.layoutJson):[])
  return {status:'ready',structureBlocks:blocks}
 }catch(error){
  if(signal?.aborted)return {status:'cancelled',notice:'布局解析已取消：保留现文字层，无结构定位',structureBlocks:[]}
  if(controller.signal.aborted)return {status:'timeout',notice:'布局解析超过 20 秒：保留现文字层，无结构定位',structureBlocks:[]}
  return {status:'unavailable',notice:'布局解析不可用：保留现文字层，无结构定位',structureBlocks:[]}
 }finally{clearTimeout(timer);signal?.removeEventListener('abort',onAbort)}
}

async function attachOptionalLayout(result,options,layout){
 if(layout?.enabled!==true)return result
 const value=await extractOptionalLayout(options,layout)
 if(value.status==='ready')return {...result,layout:{engine:'docling',status:'ready'},structureBlocks:value.structureBlocks}
 return {...result,layout:{engine:'docling',status:value.status,notice:value.notice}}
}

async function extractIntakeBody(input,{signal,mode,stage,model,config,original,renderScale}={}) {
 if(stage!==undefined&&!['local','model'].includes(stage))throw failure('intake_stage_invalid','抽取阶段无效')
 if(stage==='model'){
  signal?.throwIfAborted()
  if(typeof model!=='function'||!input?.text?.trim()||Buffer.byteLength(input.text)>MAX_EXTRACT_BYTES)throw failure('material_model_unavailable','材料模型或页文不可用')
  return model({...input,signal})
 }
 if(!stage&&mode==='law-review')return (await runOcrWorker({...input,mode},{signal})).output
 if(!stage&&contractModes.has(mode??input?.mode)){
  signal?.throwIfAborted()
  const response=await runOcrWorker({...input.payload,mode:mode??input.mode},{signal})
  return {ok:true,contract:response.result}
 }
 if(!Buffer.isBuffer(original)&&(!input||typeof input.name!=='string'||typeof input.dataBase64!=='string'||!input.dataBase64.length||input.dataBase64.length>Math.ceil(MAX_EXTRACT_BYTES/3)*4||input.dataBase64.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(input.dataBase64)))throw failure('intake_document_invalid','请选择20MiB以内的本机文档或图片')
 const extension=extname(input.name).toLowerCase(),bytes=original??Buffer.from(input.dataBase64,'base64')
 if(!INTAKE_DOCUMENT_EXTENSIONS.includes(extension)||!bytes.length||bytes.length>MAX_EXTRACT_BYTES)throw failure('intake_document_invalid','文档类型不支持、为空或超过20MiB')
 signal?.throwIfAborted()
 // A0596：入口先消费 material-jobs 的加密状态——locked/unsupported 直接具名拒绝该件
 //（错误对象带 state 字段），none/unknown/error 才继续（error 交给真实解析给具名结果）
 const encryption=await probeEncryption(bytes,extension)
 if(encryption.state==='locked'||encryption.state==='unsupported'){
  throw Object.assign(failure(encryption.state==='locked'?'intake_encryption_locked':'intake_encryption_unsupported',
   encryption.state==='locked'?'材料已加密（'+(encryption.reason??'locked')+'），请先解锁原件或提供可读副本；未进入解析与识别，未调用联网模型'
    :'材料加密格式不受支持（'+(encryption.reason??'unsupported')+'），未进入解析与识别',422),{state:encryption.state,reason:encryption.reason??''})
 }
 if(stage==='local'){
  if(!EXTRACTABLE_EXTENSIONS.includes(extension)&&extension!=='.doc')return {sourceText:'',document:{pages:1}}
  if(isSpreadsheetFilename(input.name)&&config?.enrichers?.includes('table')){
   const table=await tabularView(bytes,input.name,signal)
   return {sourceText:table.rows?table.digest:'',table,document:{pages:1,truncated:false,summaryOnly:true}}
  }
  const parsed=await extractFile(bytes,input.name,{...config,signal})
  signal?.throwIfAborted()
  if(parsed.available===false)throw failure(parsed.reason,'解析组件不可用')
  const pages=Array.isArray(parsed.pages)?parsed.pages:[]
  return {sourceText:parsed.text,pageTexts:pages,document:{pages:pages.length||Number(parsed.pages)||1,truncated:parsed.truncated===true,
   quality:parsed.quality,coverage:parsed.coverage,riskPages:parsed.riskPages,needs_ocr:parsed.needs_ocr,
   pageStructure:pageStructureOf(pages)}}
 }
 if(EXTRACTABLE_EXTENSIONS.includes(extension)||extension==='.doc'){
  // K0066/K0080：统一走 extractFileDetailed（.doc 走 worker 的 word-extractor，不再走
  // extractFile 的拒绝分支；PDF 逐页文本层 + 无文本页转本机 OCR 按原页号合并；
  // needs_ocr 逐页覆盖，有任一文字页不再整体跳过）。
  const pdfMode=input.pdfMode??config?.options?.pdfMode??'auto'
  const detailed=await extractFileDetailed(bytes,input.name,{signal,pdfMode,recognizePages:extension==='.pdf'&&config?.options?.ocr!==false?pdfPageRecognizer(bytes,{signal,renderScale}):undefined})
  signal?.throwIfAborted()
  const pageTexts=Array.isArray(detailed.pages)?detailed.pages:[]
  const fullText=detailed.text
  if(fullText.length>100000)throw failure('intake_document_text_too_long','提取文字超过10万字，请拆分文档后重试')
  if(detailed.quality.status==='no_readable_text'){
   const reason=detailed.coverage.find(row=>row.error)?.error
   throw Object.assign(failure(reason??'no_readable_text','没有可读正文，请核对原件或识别设置',422),
    {quality:detailed.quality,coverage:detailed.coverage,needs_ocr:detailed.needs_ocr})
  }
  if(fullText.trim()){
   const ocrPages=detailed.coverage?.filter(row=>row.source==='ocr').length??0
   return{sourceText:fullText,document:{name:input.name,kind:detailed.kind,truncated:detailed.truncated===true,method:ocrPages>0?'text-layer+local-ocr':'text-layer',pages:pageTexts.length||detailed.pages,coverage:detailed.coverage,
    pageStructure:pageStructureOf(pageTexts),
    quality:detailed.quality,riskPages:detailed.riskPages,needs_ocr:detailed.needs_ocr,covered_pages:detailed.covered_pages,
    ...(pdfMode==='local'&&{candidates:pageTexts.filter(p=>p.candidates).map(p=>({page:p.page,...p.candidates}))}),
    perPage:(detailed.coverage??[]).map(row=>({page:row.page,kind:row.source==='ocr'?'ocr':row.source==='missing'?'needs-ocr':'text'})),local:true,manualReviewRequired:true}}
  }
  if(!detailed.needs_ocr)throw failure('intake_document_empty','文档没有可读取的文字，请核对源文件')
  // 全部页都无文字且本机 OCR（recognizePages）已尝试未识别出：如实报空，不再补造文字
  throw failure('intake_document_empty','文档没有可读取的文字（扫描页本机OCR未识别出内容），请核对清晰度后重试')
 }
 if(config?.options?.ocr===false)throw failure('intake_ocr_disabled','已关闭本机OCR')
 const value=await recognizeImageDocument(bytes,{signal},extension)
 return{sourceText:value.text,document:{name:input.name,kind:extension.slice(1),method:'local-ocr',engine:value.engine,pages:value.pages,
  pageStructure:pageStructureOf(value.pages_payload??value.pages_structure??[]),
  perPage:[{page:1,kind:'ocr'}],local:true,manualReviewRequired:true}}
}

/** P07-W14（A0385）：页级结构透传——页尺寸/旋转 + 行矩形（数字 PDF 的 textContent 映射输入；不落屏幕像素）。 */
function pageStructureOf(pages){
 return (Array.isArray(pages)?pages:[]).map(page=>{
  const lines=Array.isArray(page?.lines)?page.lines:[]
  const rect=lines.find(line=>line&&line.rect)?.rect
  return {page:Number(page?.page)||1,width:rect?.pageWidth??null,height:rect?.pageHeight??null,rotation:rect?.rotation??0,
   blocks:lines.map(line=>({type:'line',text:line.text,rect:line.rect??null}))}
 })
}

/** P01-W03：整件图片识别（runOcrWorker 现链原样封装），material-jobs ocrRunner 的图片分支复用。 */
export async function recognizeImageDocument(bytes,{signal}={},extension='.png'){
 const runtime=officeRuntime(),executable=join(runtime.office,'tesseract','tesseract.exe')
 if(!existsSync(runtime.python)||!existsSync(executable))throw failure('intake_ocr_unavailable','随包本机OCR引擎缺失，请修复安装；未调用联网模型',503)
 const directory=await mkdtemp(join(tmpdir(),'juscite-intake-ocr-'))
 try{
  const source=join(directory,'source'+extension)
  await writeFile(source,bytes,{mode:0o600})
  return await runOcrWorker({source},{signal})
 }finally{await rm(directory,{recursive:true,force:true})}
}

/** 仅读本地选件。已确认的文字页和需人工复核的图层分别记账。 */
export async function probeFiles(inputs,{signal,waived=[]}={}) {
 const sources=[], skipped=new Set(waived), seen=new Set()
 const result={sources,read:0,unread:0,waived:0,visualPages:0}
 for(const {name,sourceId,load} of inputs){
  if(seen.has(sourceId))continue
  seen.add(sourceId)
  if(signal?.aborted){result.cancelled=true;break}
  const source={name,sourceId,pages:[],readStatus:'unread'}
  sources.push(source)
  let dir
  try{
   const bytes=await load()
   const ext=extname(name).toLowerCase()
   if(!INTAKE_DOCUMENT_EXTENSIONS.includes(ext)||!bytes.length)throw failure('intake_document_invalid','类型不支持或为空')
   if(bytes.length>MAX_EXTRACT_BYTES)throw failure('intake_split_required','单件超过 20MiB，请拆分')
   dir=await mkdtemp(join(tmpdir(),'juscite-probe-file-'))
   const options={mode:'intake_probe',source:join(dir,'source'+ext),waived:skipped.has(sourceId)}
   if(ext==='.doc')options.docReader=join(officeRuntime().document,'..','skills','viz-timeline-master','scripts','read_doc.py')
   else if(ext!=='.pdf'&&EXTRACTABLE_EXTENSIONS.includes(ext)){
    const parsed=await extractIntakeDocument({name},{signal,stage:'local',original:bytes})
    if(parsed.document.truncated||parsed.sourceText.length>100000)throw failure('intake_split_required','文字超限，请拆分')
    options.text=parsed.sourceText
   }
   await writeFile(options.source,bytes,{mode:0o600,signal})
   const {pages,visualPages}=await runOcrWorker(options,{signal})
   source.pages=pages
   source.readStatus=options.waived?'waived':visualPages?'unread':'read'
   result.visualPages+=visualPages
  }catch(error){
   source.error=signal?.aborted?'intake_cancelled':error.code||'intake_probe_failed'
   if(signal?.aborted)result.cancelled=true
  }finally{if(dir)await rm(dir,{recursive:true,force:true})}
  result[source.readStatus]++
 }
 return result
}
