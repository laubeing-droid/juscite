// One safe renderer for the editor preview, HTML download and outgoing MIME body.
export const blocks={Heading:'标题',Text:'正文',Button:'按钮',Image:'图片',Avatar:'头像',Container:'容器',ColumnsContainer:'双列',Divider:'分隔线',Spacer:'空行',Html:'格式文本'}
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const check=value=>{if(!value)throw Error('模板结构、链接或内嵌图无效')}
export function renderLayout(document){
  check(document?.root?.type==='EmailLayout'&&JSON.stringify(document).length<=3*1024*1024)
  const seen=new Set(),texts=[]
  function list(ids,depth){
    check(Array.isArray(ids)&&depth<=10)
    return ids.map(id=>{
      check(!['__proto__','constructor','prototype'].includes(id)&&typeof id==='string'&&/^[\w-]{1,90}$/.test(id)&&!seen.has(id)&&seen.size<300&&Object.hasOwn(document,id))
      seen.add(id)
      const {type,data:d}=document[id]
      check(id==='root'?type==='EmailLayout':Object.hasOwn(blocks,type))
      check(d&&typeof d==='object'&&!Array.isArray(d)&&(id==='root'||d.props&&typeof d.props==='object'&&!Array.isArray(d.props)))
      const p=d.props||{},color=d.color||'#243648',bg=d.background||'#ffffff',align=d.align||'left'
      check(/^#[a-f0-9]{6}$/i.test(color)&&/^#[a-f0-9]{6}$/i.test(bg)&&['left','center','right'].includes(align))
      check([p.alt,p.text,p.url].every(s=>s===undefined||typeof s==='string'))
      const text=String(p.text||p.alt||'')
      const label=esc(text).replace(/\n/g,'<br>')
      const next=a=>list(a,depth+1)
      let body
      if(type==='EmailLayout')body=next(d.childrenIds)
      else if(type==='Container')body=next(p.childrenIds)
      else if(type==='ColumnsContainer'){
        check(Array.isArray(p.columns)&&[2,3].includes(p.columns.length))
        body='<table role="presentation" width="100%"><tr>'+p.columns.map(c=>'<td valign="top" width="'+Math.floor(100/p.columns.length)+'%">'+next(c.childrenIds)+'</td>').join('')+'</tr></table>'
      }else if(type==='Button'){
        check(/^https:\/\/[^/\s@?#]+(?:\/[^\s]*)?$/.test(p.url)&&!new URL(p.url).username&&!new URL(p.url).password)
        body='<a style="display:inline-block;padding:10px 16px;color:#fff;background:#145b61;border-radius:5px" href="'+esc(p.url)+'">'+label+'</a>'
        texts.push(text+' '+p.url)
      }else if(type==='Image'||type==='Avatar'){
        check(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(p.url))
        body='<img style="max-width:100%;height:auto" width="'+(type==='Avatar'?48:240)+'" src="'+esc(p.url)+'" alt="'+esc(text)+'">'
        texts.push(text)
      }else if(type==='Divider')body='<hr>'
      else if(type==='Spacer')body='<div style="height:20px"></div>'
      else{
        texts.push(text)
        body=type==='Heading'?'<h2>'+label+'</h2>':type==='Html'?label.replace(/&lt;(\/?(?:strong|em|b|i|u|p|br))&gt;/gi,'<$1>'):label
      }
      return '<div style="padding:8px;color:'+color+';background:'+bg+';text-align:'+align+'">'+body+'</div>'
    }).join('')
  }
  const html='<!doctype html><html><head><meta charset="utf-8"></head><body style="max-width:640px;margin:auto;font-family:sans-serif">'+list(['root'],0)+'</body></html>'
  check(seen.size===Object.keys(document).length)
  return {html,text:texts.join('\n')}
}
export function mountMailLayouts(comms,NamedApiError){
  const {db,access}=comms
  db.exec('CREATE TABLE IF NOT EXISTS mail_layouts(case_id TEXT,id TEXT,revision INTEGER,title TEXT,document_json TEXT,html TEXT,text TEXT,author TEXT,deleted INTEGER,created INTEGER,PRIMARY KEY(case_id,id,revision))')
  const latest=db.prepare('SELECT * FROM mail_layouts WHERE case_id=? AND id=? ORDER BY revision DESC LIMIT 1')
  const fail=(message,status=422)=>{throw new NamedApiError('mail_layout',message,status)}
  const read=(scope,id,revision)=>{
    if(typeof id!=='string')fail('请选模板')
    const current=latest.get(scope,id)
    if(!current||current.deleted)fail('本案模板不存在',404)
    const entry=revision?db.prepare('SELECT * FROM mail_layouts WHERE case_id=? AND id=? AND revision=?').get(scope,id,revision):current
    if(!entry||entry.deleted)fail('模板版本不存在',404)
    return entry
  }
  return {read,async dispatch(q,actor,signal){
    const {action,caseId}=q
    const write=['save','delete'].includes(action)
    await access.must(caseId,write?'edit':'view')
    if(action==='list')return {items:db.prepare('SELECT id,title,revision,created FROM mail_layouts m WHERE case_id=? AND deleted=0 AND revision=(SELECT MAX(revision) FROM mail_layouts WHERE case_id=m.case_id AND id=m.id) ORDER BY created DESC,id').all(caseId)}
    if(action==='read'){
      const row=read(caseId,q.id,q.revision)
      return {id:row.id,title:row.title,revision:row.revision,documentJson:JSON.parse(row.document_json),text:row.text,html:row.html,
        versions:db.prepare('SELECT revision,created FROM mail_layouts WHERE case_id=? AND id=? ORDER BY revision DESC').all(caseId,q.id)}
    }
    if(!write||!q.id&&action==='delete')fail('模板操作无效')
    const id=q.id||globalThis.crypto.randomUUID()
    await comms.recheck(actor,caseId,'edit',signal)
    const before=q.id?read(caseId,id):null
    if((before?.revision??0)!==q.expectedRevision)fail('模板已更新，请重新读取',409)
    const revision=q.expectedRevision+1,deleted=action==='delete'
    const {title,documentJson}=q
    if(!deleted&&(!title?.trim()||title.length>200))fail('请填写模板名')
    let rendered
    try{rendered=deleted?{html:'',text:''}:renderLayout(documentJson)}
    catch{fail('请检查模板结构、按钮网址和内嵌图片')}
    if(!deleted&&!rendered.text.trim())fail('请填写正文或图片说明')
    db.prepare('INSERT INTO mail_layouts VALUES(?,?,?,?,?,?,?,?,?,?)').run(caseId,id,revision,deleted?before.title:title,deleted?'{}':JSON.stringify(documentJson),rendered.html,rendered.text,actor.principalId,Number(deleted),Date.now())
    return {id,revision}
  }}
}
