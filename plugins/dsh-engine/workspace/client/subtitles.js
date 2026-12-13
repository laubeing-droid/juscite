const clock=value=>{
  const m=/^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/.exec(value)
  if(!m||+m[2]>=60||+m[3]>=60)throw Error('字幕时间无效')
  return ((Number(m[1]||0)*60+Number(m[2]))*60+Number(m[3]))*1000+Number(m[4].padEnd(3,'0'))
}
export function formatTime(ms){
  const sec=Math.floor(ms/1000)
  return [Math.floor(sec/3600),Math.floor(sec/60)%60,sec%60].map(n=>String(n).padStart(2,'0')).join(':')+'.'+String(ms%1000).padStart(3,'0')
}
export function normalizeCues(cues){
  if(!cues.length||cues.length>20000)throw Error('字幕为空或超过 20000 句')
  return cues.map(({start,end,text},index)=>{
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||!text.trim())throw Error('第 '+(index+1)+' 句字幕无效')
    return {start,end,text:text.trim()}
  }).sort((a,b)=>a.start-b.start)
}
export function decodeTrack(name,bytes){
  if(bytes.byteLength>8*1024*1024)throw Error('字幕超过 8 MiB')
  let data
  try{data=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
  catch{data=new TextDecoder('gbk',{fatal:true}).decode(bytes)}
  const lines=data.replace(/\r\n?/g,'\n').trim().split('\n'),cues=[]
  if(/\.ass$/i.test(name)){
    let fields=['layer','start','end','style','name','marginl','marginr','marginv','effect','text'],events=false
    for(const line of lines){
      if(line.startsWith('['))events=/^\[Events\]/i.test(line)
      if(events&&/^Format:/i.test(line))fields=line.slice(7).toLowerCase().split(',').map(s=>s.trim())
      if(!/^Dialogue:/i.test(line))continue
      const parts=line.slice(9).split(',')
      if(fields.at(-1)!=='text'||parts.length<fields.length)throw Error('ASS 字段不完整')
      cues.push({start:clock(parts[fields.indexOf('start')].trim()),end:clock(parts[fields.indexOf('end')].trim()),
        text:parts.slice(fields.length-1).join(',').replace(/\{\\[^}]*\}/g,'').replace(/\\[nN]/g,'\n')})
    }
  }else if(/\.(vtt|srt)$/i.test(name)){
    for(let i=0;i<lines.length;){
      const line=lines[i++].trim()
      if(!line||/^WEBVTT\b/.test(line))continue
      if(/^(NOTE|STYLE|REGION)\b/.test(line)){while(i<lines.length&&lines[i].trim())i++;continue}
      const timing=line.includes('-->')?line:lines[i++]?.trim()
      const m=/^(\S+)\s*-->\s*(\S+)/.exec(timing||'')
      if(!m)throw Error('字幕缺少时间区间')
      const body=[]
      while(i<lines.length&&lines[i].trim())body.push(lines[i++])
      cues.push({start:clock(m[1]),end:clock(m[2]),text:body.join('\n').replace(/<\/?(?:b|i|u|c|v|lang|ruby|rt)(?=[. >])[^>]*>/gi,'')})
    }
  }else throw Error('请选择 SRT、VTT 或 ASS 字幕')
  return normalizeCues(cues)
}
export function groupCues(cues){
  const groups=[]
  for(let i=0;i<cues.length;i++){
    if(!i||i-groups.at(-1).first>=30||cues[i].start-cues[i-1].end>3000)groups.push({first:i,last:i})
    groups.at(-1).last=i
  }
  return groups
}
export function activeCueIndex(cues,ms){
  let lo=0,hi=cues.length
  while(lo<hi){const m=(lo+hi)>>1;if(cues[m].start<=ms)lo=m+1;else hi=m}
  while(lo-->0)if(cues[lo].end>ms)return lo
  return -1
}
export function findHits(cues,query){
  if(!query.trim())return []
  const hits=[]
  for(const [index,c] of cues.entries()){
    let at=0
    const value=c.text.toLowerCase(),needle=query.toLowerCase()
    while((at=value.indexOf(needle,at))!==-1){hits.push({index,at});at+=needle.length}
  }
  return hits
}
export function snapshot(track,first,last,from=0,to=track.cues[last]?.text.length){
  const rows=track.cues.slice(first,last+1)
  if(!rows.length||from<0||to>rows.at(-1).text.length||first===last&&to<=from)throw Error('请选择字幕正文')
  if(/[\uDC00-\uDFFF]/.test(rows[0].text[from]||''))from--
  if(/[\uDC00-\uDFFF]/.test(rows.at(-1).text[to]||''))to++
  const text=rows.map((row,i)=>row.text.slice(i===0?from:0,i===rows.length-1?to:undefined)).join('\n')
  if(!text.trim()||text.length>20000)throw Error('请选择 1–20000 字的原文')
  return Object.freeze({mediaId:track.mediaId,subtitleId:track.subtitleId,sourceRevision:track.sourceRevision,
    first,last,from,to,text,start:rows[0].start,end:Math.max(...rows.map(r=>r.end))})
}
export function locateQuote(track,quote){
  if(track.mediaId!==quote.mediaId||track.subtitleId!==quote.subtitleId)throw Error('媒体或字幕不匹配')
  if(track.sourceRevision===quote.sourceRevision){
    const exact=snapshot(track,quote.first,quote.last,quote.from,quote.to)
    if(exact.text!==quote.text||exact.start!==quote.start||exact.end!==quote.end)throw Error('引用边界不一致')
    return exact.start
  }
  const joined=track.cues.map(c=>c.text).join('\n')
  let pos=joined.indexOf(quote.text)
  if(pos<0||pos!==joined.lastIndexOf(quote.text))throw Error('原文已缺失或多次出现，不能唯一定位')
  for(const cue of track.cues){
    if(pos<cue.text.length)return cue.start
    pos-=cue.text.length+1
  }
  throw Error('找不到原句')
}
export class QuoteSession{
  close(){this.pending=null}
  async commit(target,quote,capture,insert){
    if(!target||!insert)throw Error('请先选择已关联案件的对话')
    const pending={target,quote}
    this.pending=pending
    const receipt=await capture(target,quote)
    if(this.pending!==pending)return false
    this.close()
    if(insert(receipt,target)!==true)throw Error('对话已切换，未写入草稿')
    return true
  }
}
