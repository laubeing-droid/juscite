import React from 'react'
import {formatTime,decodeTrack,groupCues,activeCueIndex,findHits,snapshot,locateQuote,QuoteSession} from './subtitles.js'
import {materialItem} from './task-file.js'

const {createElement:h,useEffect,useRef,useState,useMemo}=React
const button=(label,onClick,disabled=false)=>h('button',{type:'button',onClick,disabled},label)
const row=(...nodes)=>h('div',{style:{display:'flex',flexWrap:'wrap',alignItems:'center',gap:7,marginBlock:8}},...nodes)
const mark=(label,value,set)=>h('label',null,h('input',{type:'checkbox',checked:value,onChange:e=>set(e.target.checked)}),label)
const field=(label,value,set,type='text')=>h('label',null,label,' ',h('input',{type,value,onChange:e=>set(e.target.value)}))
const trackId=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('')
const register=(threadId,job)=>materialItem(threadId,'select',{kind:'video',sourceId:job.id,revision:String(job.updatedAt)})

export function SubtitlePanel({job,player,seek,activeThreadId,insertApplicationDraft,quote,bound}){
  const [track,setTrack]=useState(null),[active,setActive]=useState(-1),[query,search]=useState(''),[hit,jump]=useState(-1)
  const [follow,setFollow]=useState(true),[message,report]=useState(''),[menu,setMenu]=useState(null),[group,setGroup]=useState(0)
  const list=useRef(null),session=useRef(new QuoteSession()),generation=useRef(0),loaded=useRef(null)
  const cues=track?.cues||[]
  const groups=useMemo(()=>groupCues(cues),[track])
  const hits=useMemo(()=>findHits(cues,query),[track,query])
  function close(){session.current.close();setMenu(null)}
  useEffect(()=>()=>{generation.current++;session.current.close()},[])
  useEffect(()=>{close()},[activeThreadId,job.updatedAt])
  useEffect(()=>{
    const media=player.current
    if(!media)return
    let timer
    const tick=()=>{
      const index=activeCueIndex(cues,Math.floor(media.currentTime*1000))
      setActive(index)
      if(follow&&index>=0)setGroup(groups.findIndex(r=>index<=r.last))
    }
    const hidden=()=>document.hidden||!!media.closest('[hidden],[aria-hidden="true"]')
    const visibility=()=>{
      if(!hidden()){clearTimeout(timer);timer=null}
      else timer??=setTimeout(()=>{if(hidden())media.pause()},800)
    }
    const observer=new MutationObserver(visibility)
    for(let node=media;node;node=node.parentElement)observer.observe(node,{attributes:true,attributeFilter:['hidden','aria-hidden']})
    visibility()
    media.addEventListener('timeupdate',tick)
    document.addEventListener('visibilitychange',visibility)
    return ()=>{observer.disconnect();clearTimeout(timer);media.removeEventListener('timeupdate',tick);document.removeEventListener('visibilitychange',visibility)}
  },[bound,track,follow])
  useEffect(()=>{
    if(follow&&active>=0)list.current?.querySelector('[data-index="'+active+'"]')?.scrollIntoView?.({block:'nearest'})
  },[active,follow,group])
  useEffect(()=>{
    if(!quote||!track||loaded.current===quote)return
    try{const timeMs=locateQuote(track,quote);seek(timeMs);loaded.current=quote;report('已核对引用边界')}
    catch(e){report(e.message)}
  },[track,quote])
  async function load(event){
    const file=event.target.files?.[0],run=++generation.current
    event.target.value=''
    close();setTrack(null);search('');jump(-1);setGroup(0);setActive(-1);report('');loaded.current=null
    if(!file)return
    try{
      if(file.size>8388608)throw Error('字幕超过 8 MiB')
      const bytes=await file.arrayBuffer()
      const next={mediaId:job.id,subtitleId:file.name,cues:decodeTrack(file.name,bytes),sourceRevision:await trackId(bytes)}
      if(run===generation.current)setTrack(next)
    }catch(e){if(run===generation.current)report('未载入字幕，已清除旧稿。'+e.message)}
  }
  function prepare(fn){
    close()
    try{setMenu({target:activeThreadId,ref:fn()})}catch(e){report(e.message)}
  }
  function selected(){
    const selection=window.getSelection()
    if(!selection?.rangeCount||selection.isCollapsed)throw Error('请先框选字幕文字')
    const range=selection.getRangeAt(0)
    const cursor=(node,offset)=>{
      const element=(node.nodeType===3?node.parentElement:node)?.closest('[data-cue]')
      if(!element||!list.current?.contains(element))throw Error('请只选取字幕正文')
      const partial=document.createRange()
      partial.selectNodeContents(element);partial.setEnd(node,offset)
      return {index:Number(element.dataset.cue),offset:partial.toString().length}
    }
    const a=cursor(range.startContainer,range.startOffset),b=cursor(range.endContainer,range.endOffset)
    return snapshot(track,a.index,b.index,a.offset,b.offset)
  }
  async function include(){
    try{
      const saved=await session.current.commit(menu.target,menu.ref,async(threadId,ref)=>{
        const {selection}=await register(threadId,job)
        const {locator}=await materialItem(threadId,'reference',{selectionId:selection.selectionId,timeMs:ref.start,quote:ref})
        return '【材料定位:'+locator.selectionId+'】'+(selection.relativePath||job.fileName)+' · '+ref.subtitleId+' · '+formatTime(ref.start)+'–'+formatTime(ref.end)+'\n'+ref.text
      },insertApplicationDraft)
      if(saved)setMenu(null)
    }catch(e){report(e.message)}
  }
  const current=groups[group]
  return h('details',{open:!!quote||!!track},h('summary',null,'字幕与逐句引用'),
    quote&&h('p',null,'请载入 '+quote.subtitleId+'，核对后定位。'),
    row(h('input',{type:'file',accept:'.srt,.vtt,.ass','aria-label':'加载字幕',onChange:load}),mark('自动跟读',follow,setFollow)),
    message&&h('p',{role:'status'},message),
    current&&h(React.Fragment,null,
      row(field('搜索字幕',query,value=>{search(value);jump(-1)}),button('下一处',()=>{
        const n=(hit+1)%hits.length,i=hits[n].index
        jump(n);setGroup(groups.findIndex(g=>g.last>=i));setActive(i);seek(cues[i].start)
      },!hits.length),(hit+1)+' / '+hits.length),
      row(button('上一段',()=>{setFollow(false);setGroup(group-1)},group===0),(group+1)+' / '+groups.length,
        button('下一段',()=>{setFollow(false);setGroup(group+1)},group===groups.length-1),
        button('引用整段',()=>prepare(()=>snapshot(track,current.first,current.last))),
        h('button',{onMouseDown:e=>e.preventDefault(),onClick:()=>prepare(selected)},'引用选区')),
      h('div',{ref:list,style:{maxHeight:290,overflow:'auto'}},cues.slice(current.first,current.last+1).map((cue,n)=>{
        const i=current.first+n
        return h('div',{key:i,'data-index':i,style:{background:i===active?'#437ea32a':'',padding:5}},
          button(formatTime(cue.start),()=>seek(cue.start)),' ',h('span',{'data-cue':i,style:{whiteSpace:'pre-wrap',userSelect:'text'}},cue.text),
          ' ',button('引用',()=>prepare(()=>snapshot(track,i,i))))
      })),
      menu&&h('aside',{role:'dialog','aria-label':'核对引用'},h('p',null,menu.ref.text),
        row('目标对话 '+(menu.target||'未选定'),button('插入草稿',include,!menu.target),button('关闭引用',close)))))
}


export function LedgerPanel({job,activeThreadId,api,saveBlob,seek}){
  const [state,set]=useState({}),[busy,block]=useState(false),[notice,report]=useState('')
  const [model,choose]=useState(''),[consent,agree]=useState(false),[grid,layout]=useState(4)
  const [frame,show]=useState(null),[at,time]=useState(''),[index,page]=useState(0),[name,label]=useState('')
  const [text,edit]=useState(''),[point,note]=useState(''),[sheet,tab]=useState(0),[offset,scroll]=useState(0)
  const previews=useRef({}),epoch=useRef(0)
  const {data,snapshotId,currentSnapshotId=null,stale,sheets}=state
  const locked=busy||stale||snapshotId!==currentSnapshotId
  const id=job.id,base={id,attempt:job.attempts.at(-1)?.number,revision:String(job.updatedAt),baseSnapshotId:currentSnapshotId}
  const message=data?.messages[index]
  useEffect(()=>{edit(message?.text||'');label(data?.speakers[message?.side]?.name||'')},[message])
  useEffect(()=>{agree(false)},[activeThreadId,model])
  const get=version=>api('ledger/state?id='+id+(version?'&snapshotId='+encodeURIComponent(version):''))
  async function run(action,update=true){
    const ticket=++epoch.current
    block(true);report('')
    try{
      const value=await action()
      if(update&&ticket===epoch.current){set(value);show(null);scroll(0);page(i=>Math.max(0,Math.min(i,(value.data?.messages.length||1)-1)))}
    }catch(error){
      if(ticket===epoch.current){
        report(error.message)
        try{const current=await get();if(ticket===epoch.current)set(current)}catch(readError){report(error.message+' · '+readError.message)}
      }
    }finally{if(ticket===epoch.current)block(false)}
  }
  useEffect(()=>{previews.current={};run(()=>get());return ()=>{epoch.current++}},[id,job.updatedAt])
  const change=op=>run(()=>api('ledger/snapshot',{...base,ops:[op]}))
  const amend=(type,fields)=>change({type,id:message.id,...fields})
  const organize=resume=>run(async()=>{
    await register(activeThreadId,job)
    return api('ledger/organize',{...base,useModel:true,threadId:activeThreadId,model,consent,resume})
  })
  const download=format=>run(async()=>{
    const value=await api('ledger/export',{...base,screenSelectionRevision:data.screenSelectionRevision,grid,format,preview:previews.current})
    const files=value.files.map(f=>({...f,bytes:Uint8Array.from(atob(f.contentBase64),c=>c.charCodeAt(0))}))
    for(const f of files)saveBlob(f.bytes,f.name,f.name.endsWith('.pdf')?'application/pdf':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    report('已交给浏览器保存，请核实下载结果')
  },false)
  const canRun=!locked&&data?.visual&&activeThreadId&&model&&consent
  const rows=sheets?.[sheet]?.rows
  return h('details',null,h('summary',null,'录屏台账 · '+(state.status||'读取中')),
    row(button('读取底稿',()=>run(()=>api('ledger/organize',base)),busy),button('刷新当前版本',()=>run(()=>get()),busy),
      state.history?.length>0&&h('select',{value:snapshotId,disabled:busy,onChange:e=>run(()=>get(e.target.value))},state.history.map(v=>h('option',{key:v.id,value:v.id},v.created_at+' · '+v.kind+(v.id===currentSnapshotId?'（当前）':''))))),
    h('output',{role:'status'},notice),
    data&&h(React.Fragment,null,
      h('p',null,(stale?'源任务已变更，请重新读取底稿。':snapshotId!==currentSnapshotId?'历史版本只读。':'')+(data.visual?'整理为候选，需核对原件。':'缺少视觉结构，仅显示原始识别和人工修订。')+'录屏侧不代表身份，录屏时间不代表聊天时间。'),
      row(field('模型 ID',model,choose),mark('同意向当前案件对话所选模型发送底稿原行和上下文，生成新版本',consent,agree)),
      row(button('重新整理',()=>organize(false),!canRun),button('续接已完成的 '+state.completedChunks+' 块',()=>organize(true),!canRun||!state.canResume),
        button('暂停整理',()=>api('ledger/pause',{id}).then(()=>report('已请求暂停')).catch(e=>report(e.message)),!busy&&state.status!=='running')),
      row(h('select',{value:index,onChange:e=>page(+e.target.value)},data.messages.map((m,i)=>h('option',{key:m.id,value:i},(i+1)+' · '+m.side+' · '+m.text.slice(0,30)))),
        button('补录新消息',()=>change({type:'add',id:message?.id,text}),locked||!text.trim())),
      h('textarea',{value:text,onChange:e=>edit(e.target.value),'aria-label':'消息正文',style:{width:'100%'}}),
      message&&h(React.Fragment,null,
        row(message.sourceRowIds.join('、')||'人工补录，无原行',message.start!==null&&button(formatTime(message.start),()=>seek(message.start)),
          button('修改',()=>amend('edit',{text}),locked),button('上移',()=>{amend('move',{position:index-1})},locked||index===0),
          button('下移',()=>amend('move',{position:index+1}),locked||index===data.messages.length-1),
          button('删除消息',()=>amend('delete'),locked),message.kind==='attachment'&&button(message.excluded?'恢复附件':'排除附件',()=>amend('exclude'),locked)),
        row(field(message.side+' 人工指定',name,label),button('确认说话人',()=>change({type:'speaker',side:message.side,name}),locked||!name.trim())),
        row(field('要点',point,note),button('引用当前原行',()=>change({type:'point',text:point,refs:[message.id]}),locked||!point.trim()||message.excluded||!message.sourceRowIds.length))),
      row(...sheets.map((s,i)=>button(s.name,()=>{tab(i);scroll(0)},i===sheet))),
      h('div',{style:{overflow:'auto',maxHeight:360}},h('table',null,h('tbody',null,[rows[0],...rows.slice(1+offset,101+offset)].map((r,i)=>h('tr',{key:i},r.map((v,j)=>h(i?'td':'th',{key:j,style:{whiteSpace:'pre-wrap',minWidth:84}},v))))))),
      row(button('上页',()=>scroll(offset-100),offset===0),(rows.length>1?offset+1:0)+' / '+(rows.length-1),button('下页',()=>scroll(offset+100),offset+101>=rows.length)),
      h('details',null,h('summary',null,'候选画面 · '+data.screens.filter(s=>s.included).length+' 已选'),
        h('div',{style:{maxHeight:260,overflow:'auto'}},data.screens.map(s=>h('div',{key:s.id},
          button(s.included?'移除':'恢复',()=>change({type:'screen',id:s.id,included:!s.included}),locked),
          button(formatTime(s.timeMs)+(s.extra?' 补拍':' 原尺寸'),()=>run(async()=>{
            const value=await api('ledger/frame',{...base,screenId:s.id})
            previews.current[s.id]=value.revision;show(value)
          },false),locked)))),
        row(field('补拍毫秒',at,time,'number'),button('补拍',()=>change({type:'extra',timeMs:Number(at)}),locked||!at)),
        frame&&h('div',{style:{overflow:'auto',maxHeight:500}},h('img',{src:'data:image/jpeg;base64,'+frame.image,alt:formatTime(frame.timeMs),style:{maxWidth:'none'}}))),
      row(h('select',{'aria-label':'每页画面数',value:grid,onChange:e=>layout(+e.target.value)},[1,2,4,6,9].map(n=>h('option',{key:n,value:n},n+' 图 / 页'))),
        button('导出六表 XLSX',()=>download('xlsx'),locked),button('导出原件 PDF',()=>download('pdf'),locked),button('一起生成',()=>download('both'),locked),
        button('删除台账与历史',()=>{if(window.confirm('仅删除本台账及历史版本，保留原视频和缓存，释放量未知。'))run(async()=>{await api('ledger/delete',{...base,confirm:true});return get()})},busy||snapshotId!==currentSnapshotId))))
}

