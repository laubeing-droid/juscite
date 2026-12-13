// P02-W17 · independently formatted transcript for the existing plain-text attachment channel.
const providerLabels={'local-whisper':'本机 Whisper','aliyun-funasr':'阿里百炼','xfyun-lfasr':'讯飞标准版'}
export function formatTranscriptionTimestamp(ms){
  if(!Number.isFinite(ms)||ms<0)return '时间待核'
  const seconds=Math.floor(ms/1000)
  const parts=[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60]
  return parts.slice(parts[0]?0:1).map(v=>String(v).padStart(2,'0')).join(':')
}
export function formatTranscriptionBody({segments,fullText}){
  const lines=segments.filter(s=>s.text?.trim()).map(s=>'['+formatTranscriptionTimestamp(s.startMs)+'] '+(s.speaker!=null?'说话人 '+s.speaker+'（待核） ':'')+s.text.trim())
  return lines.join('\n')||fullText?.trim()||''
}
export function transcriptDraft(name,audio){
  const body=audio.status==='error'?'转写失败，未生成文字，请核对录音后重试。':formatTranscriptionBody(audio)||'未识别出语音，可能为静音，请回听原件。'
  return name+' · '+providerLabels[audio.provider]+' · AI 生成草稿，须人工核对'+(audio.fromCache?' · 复用既有转写':'')+'\n'+body
}

