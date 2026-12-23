import {fork} from 'node:child_process'
import {existsSync} from 'node:fs'
import {extname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {DOMParser} from '@xmldom/xmldom'
import {unzipSync} from 'fflate'

const elements=(node,name)=>Array.from(node.getElementsByTagNameNS('*',name))
const val=(node,name)=>elements(node,name)[0]?.textContent
const field=(node,name)=>elements(node,name)[0]?.getAttribute('w:val')
function xml(archive,path){
  if(!archive[path])throw Error('office_part_missing: '+path)
  const text=new TextDecoder('utf-8',{fatal:true}).decode(archive[path])
  if(/<!DOCTYPE/i.test(text))throw Error('office_doctype_denied')
  return new DOMParser({onError:(level,message)=>{throw Error(message)}}).parseFromString(text,'application/xml')
}

export function buildSectionPaths(rows){
  const chain=[]
  return rows.map((row,i)=>{
    if(row.story!==rows[i-1]?.story)chain.length=0
    const {text}=row
    const mark=text.match(/^\s*(#{1,6})\s+(.+)/)
    const unit=text.match(/^\s*第[〇零一二三四五六七八九十百千万\d]+([编章节条])/)
    const level=row.cell?0:row.level||mark?.[1].length||(unit?'编章节条'.indexOf(unit[1])+1:0)
    if(level){
      while(chain.length&&chain.at(-1).level>=level)chain.pop()
      chain.push({level,i,name:mark?.[2]||text.trim()})
    }
    return {...row,section:chain.map(x=>x.name),headings:chain.map(x=>x.i)}
  })
}

export function chunkSection({text,charStart=0}){
  const parts=[]
  let start=0
  while(start<text.length){
    let end=Math.min(start+1536,text.length)
    if(end<text.length){
      const split=Math.max(...['。','\n','. ','；'].map(s=>text.lastIndexOf(s,end-1)))
      if(split>start+800)end=split+1
      if(/[\uD800-\uDBFF]/.test(text[end-1]))end--
    }
    parts.push({content:text.slice(start,end),start:charStart+start,end:charStart+end})
    if(end===text.length)break
    start=end-180
    if(/[\uDC00-\uDFFF]/.test(text[start]))start++
  }
  return parts
}

export function qualityOf(rows,ext){
  if(!rows.some(r=>r.text.trim()))return ext==='.pdf'?'needsOCR':'empty'
  return rows.some(r=>r.missingCachedValue)?'missingCachedValue':'readable'
}

function office(bytes,ext){
  let size=0
  const files=unzipSync(bytes,{filter:item=>{
    if(!/^(?:word\/(?:document|footnotes|endnotes|header\d+|footer\d+)|xl\/(?:workbook|_rels\/workbook\.xml|sharedStrings|worksheets\/sheet\d+))\.(?:xml|rels)$/.test(item.name))return false
    size+=item.originalSize
    if(size>48*1024*1024)throw Error('office_size_limit')
    return true
  }})
  const rows=[]
  if(ext==='.docx'){
    const story='word/document.xml'
    for(const key of [story,...Object.keys(files).filter(n=>n!==story&&n.startsWith('word/'))]){
      const doc=xml(files,key)
      for(const [i,p] of elements(doc,'p').entries()){
        const style=field(p,'pStyle')||''
        const level=Number(style.match(/^(?:heading|标题)\s*(\d)$/i)?.[1])||Number(field(p,'outlineLvl'))+1
        const text=Array.from(p.getElementsByTagName('*')).map(t=>
          t.localName==='t'?t.textContent:t.localName==='tab'?'\t':t.localName==='br'?'\n':'').join('')
        rows.push({story:key,paragraph:i,text,level,style,numberId:field(p,'numId'),numberLevel:field(p,'ilvl')})
      }
    }
  }else{
    const book=xml(files,'xl/workbook.xml')
    const rels=elements(xml(files,'xl/_rels/workbook.xml.rels'),'Relationship')
    const strings=files['xl/sharedStrings.xml']?elements(xml(files,'xl/sharedStrings.xml'),'si').map(s=>elements(s,'t').map(t=>t.textContent).join('')):[]
    for(const sheet of elements(book,'sheet')){
      const name=sheet.getAttribute('name')
      const link=rels.find(r=>r.getAttribute('Id')===sheet.getAttribute('r:id'))
      const file=link?.getAttribute('Target')
      if(!file||!/^((\/)?xl\/)?worksheets\/sheet\d+\.xml$/.test(file))throw Error('sheet_path_unavailable')
      for(const cell of elements(xml(files,'xl/'+file.replace(/^\/?xl\//,'')),'c')){
        const type=cell.getAttribute('t'),formula=val(cell,'f'),v=val(cell,'v')
        const text=type==='s'?strings[Number(v)]:type==='inlineStr'?elements(cell,'t').map(t=>t.textContent).join(''):v
        if(type==='s'&&text===undefined)throw Error('sheet_string_missing')
        const loc={story:name,sheet:name,cell:cell.getAttribute('r')}
        if(text!==undefined)rows.push({...loc,text})
        if(formula!==undefined)rows.push({...loc,formula:true,text:'='+formula,missingCachedValue:!v})
      }
    }
  }
  return rows
}

export async function extractOriginal(filename,bytes,signal){
  const ext=extname(filename).toLowerCase()
  let rows=[]
  if(!bytes.length)return {quality:'empty',chunks:[]}
  if(ext==='.docx'||ext==='.xlsx')rows=office(bytes,ext)
  else if(ext==='.pdf'){
    // PDF.js 缓存在 globalThis 的 worker 可能属于另一个版本，且其按需加载的
    // @napi-rs/canvas 原生模块在 Windows worker_threads 退出时会触发 0xC0000005；
    // 改用独立子进程 fork 隔离每次读取，兼保 globalThis 与原生崩溃隔离。
    signal?.throwIfAborted()
    const override=process.env.JUSCITE_KS_NODE
    const execPath=typeof override==='string'&&override.trim()&&existsSync(override.trim())?override.trim():process.execPath
    rows=await new Promise((resolve,reject)=>{
      let settled=false
      const child=fork(fileURLToPath(new URL('./pdf-source-worker.mjs',import.meta.url)),[],{
        execPath,
        execArgv:[],
        env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},
        stdio:['ignore','ignore','ignore','ipc'],
        serialization:'advanced',
        windowsHide:true
      })
      const finish=(fn,value)=>{if(settled)return;settled=true;signal?.removeEventListener('abort',abort);fn(value)}
      const abort=()=>{finish(reject,signal.reason);child.kill()}
      signal?.addEventListener('abort',abort,{once:true})
      child.once('message',msg=>{
        if(msg&&msg.ok)finish(resolve,msg.rows)
        else finish(reject,Error(msg?.message||'pdf_worker_failed'))
      })
      child.once('error',err=>finish(reject,err))
      child.once('exit',(code,sig)=>finish(reject,Error('pdf_worker_exited: '+(code??sig))))
      child.send(bytes,err=>{if(err)finish(reject,err)})
    })
  }else if(['.txt','.md','.markdown','.csv'].includes(ext)){
    let text,encoding='utf-8'
    try{text=new TextDecoder(encoding,{fatal:true}).decode(bytes)}
    catch(error){
      if(error.code!=='ERR_ENCODING_INVALID_ENCODED_DATA')throw error
      encoding='gb18030'
      text=new TextDecoder(encoding,{fatal:true}).decode(bytes)
    }
    let offset=0
    for(const [i,line] of text.split('\n').entries()){
      rows.push({text:line.replace(/\r$/,''),story:'body',paragraph:i,encoding,offset})
      offset+=line.length+1
    }
  }else return {quality:'unsupported',chunks:[]}
  const chunks=[],heads=new Map()
  let offset=0
  for(const [i,row] of buildSectionPaths(rows).entries()){
    const {text,headings,level,...loc}=row
    const parents=headings.filter(h=>h!==i).map(h=>heads.get(h)).filter(n=>n!==undefined)
    if(text.trim()){
      heads.set(i,chunks.length)
      for(const part of chunkSection({text,charStart:loc.offset??offset})){
        chunks.push({...loc,...part,parents,tokenCount:Math.ceil(part.content.length/3)})
      }
    }
    offset+=text.length+1
  }
  return {quality:qualityOf(rows,ext),chunks}
}
