const fs = require('node:fs')
const path = require('node:path')
const compile = require('mjml')
const names = {
  comment_notification:'文书有新评论', document_fully_signed:'文书签署已完成', document_instance_share:'收到文书共享邀请',
  document_mail:'文书邮件', document_reminder:'文书处理提醒', document_state_update:'文书状态更新',
  email_verification:'验证邮箱', invite:'组织邀请', join:'加入组织', notification:'通知',
  organisation_delete_code:'组织删除确认码', password_reset:'重置密码', password_set:'设置密码',
  pending_approval:'文书待审批', signature_completed:'签署完成', signature_request:'文书待签署',
  waiting_list_join:'候补名单登记', welcome_email:'欢迎使用'
}
const templates = {}
for (const [id,title] of Object.entries(names)) {
  const original=fs.readFileSync(path.join(__dirname,'source',id+'.mjml.eex'),'utf8')
  const fields=[...new Set(Array.from(original.matchAll(/@([a-z_]+)/g),m=>m[1]).filter(k=>k!=='response-schema'))]
  const url=fields.find(key=>key.endsWith('_url'))
  const values=fields.filter(k=>k!==url)
  // Preserve the original layout, replace EEx, remote images, branding and fixed validity periods.
  const frame = original.match(/<mj-column(?:\s[^>]*)?>/)?.[0] || '<mj-column>'
  const source = '<mjml><mj-body background-color="#f4f4f4"><mj-section background-color="#ffffff" padding="32px 20px">'+frame+
    '<mj-text font-size="22px" font-weight="bold">'+title+'</mj-text>'+
    '<mj-text font-size="16px" line-height="26px">{{body}}</mj-text>'+
    (url?'<mj-button background-color="#174d55" href="{{url}}">查看详情</mj-button>':'')+
    '</mj-column></mj-section></mj-body></mjml>'
  const result = compile(source,{validationLevel:'strict',fonts:{}})
  templates[id]={title,fields:values,url,revision:1,html:result.html}
}
fs.writeFileSync(path.join(__dirname,'compiled.json'),JSON.stringify(templates,null,2)+'\n')
