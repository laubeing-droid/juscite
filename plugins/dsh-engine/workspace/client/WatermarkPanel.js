import React,{useState} from 'react'
const h=React.createElement
const labels={form:'表单对象（可能包含正文）',artifact:'明确标记的水印块',image:'独立图像',scan:'扫描图像 · 仅处理框内像素'}
const picture=(bytes,label)=>h('figure',null,h('figcaption',null,label),
  h('img',{src:'data:image/jpeg;base64,'+bytes,alt:label,style:{width:'100%',maxHeight:480,objectFit:'contain'}}))
const button=(label,onClick,disabled=false)=>h('button',{type:'button',onClick,disabled},label)
const errors={material_version_changed:'原件已变化，旧结果已失效',material_locked:'请先解锁原件',
  material_cancelled:'操作已取消，原件保留',material_watermark_unavailable:'水印组件未安装',
  material_watermark_invalid:'无法读取文件，请核对模板和选区',material_preview_required:'选择已变化，请重新预览',
  material_stream_invalid:'PDF 结构异常，未修改',material_too_large:'请先拆分超过 20 MiB 的 PDF'}

export function WatermarkPanel({item,call,refresh,download}){
  const [data,setData]=useState(),[preview,setPreview]=useState(),[page,setPage]=useState(1)
  const [choices,setChoices]=useState([]),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
  const request=(action,fields)=>call('/materials/jobs/watermark',{action,batchId:item.batchId,
    itemId:item.itemId,sourceRevision:item.version,...fields})
  function select(id,patch){
    setPreview();setNotice('')
    setChoices(rows=>patch?rows.some(r=>r.id===id)?rows.map(r=>r.id===id?{...r,...patch}:r):[...rows,{id,...patch}]:rows.filter(r=>r.id!==id))
  }
  async function run(action){
    setBusy(true);setNotice('')
    if(action==='probe'){setData();setChoices([]);setPreview()}
    try{
      const value=await request(action,{page,selection:action==='probe'?undefined:choices,previewId:preview?.previewId,confirm:action==='strip'})
      if(action==='probe')setData(value)
      else if(action==='preview')setPreview(value)
      else{setPreview();setChoices([]);await refresh();setNotice('已另存派生文件，原件保持不变。')}
    }catch(e){setPreview();setNotice(errors[e.code]||e.code||'未能完成，请核对原件')}
    finally{setBusy(false)}
  }
  function candidate(row){
    const choice=choices.find(r=>r.id===row.id)
    const roi=choice?.roi||[]
    return h('div',{key:row.id},
      h('label',null,h('input',{type:'checkbox',checked:!!choice,onChange:e=>select(row.id,e.target.checked?{method:'color'}:null)}),
        labels[row.kind],' · ',row.name,' #',row.xref,' · 引用页 ',row.pages.join('、'),
        row.transform&&' · 变换 '+row.transform.map(v=>Number(v.toFixed(2))).join(', ')+' · 不透明度 '+row.opacity),
      choice&&row.kind==='scan'&&h('div',null,
        h('p',null,'按原图像素指定区域，左上角为原点。原图 ',row.width,' × ',row.height,'，不得圈入印章或正文。'),
        ['左','上','宽','高'].map((label,k)=>h('label',{key:label},label,
          h('input',{type:'number',min:k<2?0:1,style:{width:78},value:roi[k]??'',onChange:e=>{
            const rect=roi.slice();rect[k]=e.target.valueAsNumber;select(row.id,{roi:rect})
          }}))),
        h('select',{'aria-label':'像素处理',value:choice.method,onChange:e=>select(row.id,{method:e.target.value,template:null,confirmedTemplate:false})},
          h('option',{value:'color'},'淡彩色块'),h('option',{value:'multiply'},'正片叠底')),
        choice.method==='multiply'&&h('div',null,
          h('label',null,'与区域等大的空白水印 PNG',h('input',{type:'file',accept:'image/png',onChange:e=>{
            const file=e.target.files[0]
            select(row.id,{template:null,confirmedTemplate:false})
            if(!file)return
            if(file.size>1024*1024){setNotice('请使用 1 MiB 以内的 PNG');return}
            const reader=new FileReader()
            reader.onload=()=>select(row.id,{template:String(reader.result).split(',')[1]})
            reader.onerror=()=>setNotice('无法读取模板')
            reader.readAsDataURL(file)
          }})),h('label',null,h('input',{type:'checkbox',checked:!!choice.confirmedTemplate,disabled:!choice.template,
            onChange:e=>select(row.id,{confirmedTemplate:e.target.checked})}),'已确认模板来源与位置'))))
  }
  return h('details',null,h('summary',null,'检查 PDF 水印与净化副本'),
    h('p',null,'重复图像不一定是水印。请逐页核对印章、签字和案号。仅改变副本中本页选中的显示内容，不用于保密涂销。'),
    h('fieldset',{disabled:busy},
      h('label',null,'原件页码',h('input',{type:'number',min:1,max:data?.pages,value:page,onChange:e=>{
        setPage(e.target.valueAsNumber||1);setChoices([]);setData();setPreview()
      }})),button('检测并查看原页',()=>run('probe')),
      data&&h('div',null,h('p',null,'第 ',data.page,' / ',data.pages,' 页'),
        h('div',{style:{display:'flex'}},picture(data.original,'原页'),preview?.preview&&picture(preview.preview,'净化预览')),
        data.candidates.filter(r=>r.page===page).map(candidate),
        !data.candidates.some(r=>r.page===page)&&h('p',null,'未找到可单独处理的对象。原件仍可阅读或识别。'),
        button('预览所选对象',()=>run('preview'),!choices.length),
        preview&&h('p',null,'将处理 ',preview.processed.length,' 项，保留 ',preview.kept.length,' 项，无法分离 ',preview.unsupported.length,' 项。',
          preview.unsupported.length>0&&'未处理区域保留原图，可继续阅读或 OCR。'),
        preview?.previewId&&button('已核对预览，另存副本',()=>run('strip')))),
    busy&&button('取消处理',()=>request('cancel').catch(e=>setNotice(e.code||'取消失败'))),
    notice&&h('p',{role:'status'},notice),
    item.watermarks?.map(w=>h('div',{key:w.id},'第 ',w.page,' 页 · ',new Date(w.createdAt).toLocaleString(),
      button('下载净化副本',()=>download(w.id)),
      h('details',null,h('summary',null,'查看处理记录'),h('pre',{style:{whiteSpace:'pre-wrap'}},JSON.stringify(w,null,2))))))
}
