import React from 'react'
import {transcriptDraft,formatTranscriptionTimestamp} from '../video/aiSendMessageAudio.shared.js'
const {createElement:h,useState,useEffect}=React
const providers={'aliyun-funasr':'阿里百炼','xfyun-lfasr':'讯飞标准版',vision:'视觉服务'}
const secretFields={'aliyun-funasr':['apiKey'],'xfyun-lfasr':['appId','apiSecret'],vision:['apiKey']}
export function MediaSettings({api,setProvider,disabled}){
  const [config,setConfig]=useState(null),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
  useEffect(()=>{
    let active=true
    api('transcription/status').then(value=>{
      if(active){setConfig(value);setProvider(value.provider)}
    },error=>{if(active)setNotice(error.message)})
    return ()=>{active=false}
  },[])
  async function change(action,input){
    setBusy(true);setNotice('')
    try{
      if(action==='vision/test'){
        const result=await api(action,{allowExternal:input?.allowExternal===true})
        setNotice(result.status==='accepted'?'测试图通过':'测试未通过，保留文字识别')
      }else{
        const value=await api('transcription/'+action,input)
        setConfig(value);setNotice(value.unavailable?'凭据桥不可用':'已更新本机配置')
      }
    }catch(error){setNotice(error.message)}
    finally{setBusy(false)}
  }
  return h('details',null,h('summary',null,'转写凭据和视觉测试'),
    h('p',null,'仅存入本机密钥库。留空的字段保持原值，清除会移除该服务全部凭据。'),
    Object.keys(providers).map(provider=>h('form',{key:provider,autoComplete:'off',onSubmit:e=>{
      e.preventDefault()
      const form=e.currentTarget,fields=Object.fromEntries([...new FormData(form)].filter(([,value])=>value.trim()))
      form.reset()
      void change('saveCredential',{provider,...fields})
    }},h('fieldset',{disabled:busy||disabled},h('legend',null,providers[provider],' · ',config?.unavailable?'状态未知':config?.configured?.[provider]?'已配置 ••••':'未配置'),
      secretFields[provider].map(name=>h('label',{key:name},({apiKey:'密钥',appId:'应用编号',apiSecret:'签名密钥'})[name],h('input',{type:'password',name,autoComplete:'new-password'}))),
      h('button',{type:'submit'},'保存填写项'),h('button',{type:'button',onClick:()=>change('clearCredential',{provider})},'清除')))),
    h('button',{type:'button',disabled:busy||disabled,onClick:()=>change('vision/test')},'用合成小图测试本机视觉'),
    h('button',{type:'button',disabled:busy||disabled,onClick:()=>change('vision/test',{allowExternal:true})},'授权向配置的视觉端点发送一张合成测试图'),
    notice&&h('p',{role:'status'},notice))
}

export function MediaDraft({job,digest,activeThreadId,attachTranscript,seek,imageUrl}){
  const [box,setBox]=useState(null)
  const [ids,setIds]=useState([]),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
  const audio=digest?.audio
  if(job.kind==='image'&&digest?.original)return h('div',null,
    h('h3',null,'图像原文与字框'),h('p',null,'原图尺寸 ',digest.original.frameSize.width,' × ',digest.original.frameSize.height),
    imageUrl&&h('svg',{viewBox:'0 0 '+digest.original.frameSize.width+' '+digest.original.frameSize.height,width:'100%',role:'img','aria-label':'单图原件与当前文字位置'},
      h('image',{href:imageUrl,...digest.original.frameSize}),box&&h('rect',{...box,fill:'#ffce0040',stroke:'#ca5717',strokeWidth:2})),
    digest.original.positionedLines.map((r,i)=>h('p',{key:i},h('button',{disabled:!imageUrl,onClick:()=>setBox(r.box)},r.text),' · ',Object.values(r.box).map(Math.round).join(', '))),
    h('p',null,'结构候选 · ',digest.structure.scene||digest.structure.reason||'未启用','，不推定人物身份或发言方向'),
    digest.structure.scene&&h('pre',null,JSON.stringify({blocks:digest.structure.blocks,bubbles:digest.structure.bubbles},null,2)))
  if(!audio?.segments?.length)return null
  async function attach(){
    setBusy(true)
    try{
      if(!activeThreadId||!attachTranscript)throw Error('请先打开目标工作对话')
      const selected=audio.segments.filter((_,i)=>ids.includes(i))
      const draft=transcriptDraft(job.fileName,{...audio,segments:selected})
      await attachTranscript(activeThreadId,job.id,ids,draft)
      setMessage('已附入草稿，尚未发送');setIds([])
    }catch(error){setMessage(error.message)}
    finally{setBusy(false)}
  }
  return h('details',null,h('summary',null,'选择转写片段附入当前会话'),
    h('p',null,'AI 生成草稿，须人工核对。只附入所选文字，不发送原音频。'),
    audio.segments.map((r,i)=>h('div',{key:i},h('label',null,h('input',{type:'checkbox',disabled:busy,checked:ids.includes(i),
      onChange:e=>setIds(e.target.checked?[...ids,i]:ids.filter(id=>id!==i))}),r.text),
      h('button',{onClick:()=>seek(r.startMs)},formatTranscriptionTimestamp(r.startMs)))),
    h('button',{disabled:busy||!ids.length,onClick:attach},'附入当前会话'),message&&h('p',{role:'status'},message))
}

