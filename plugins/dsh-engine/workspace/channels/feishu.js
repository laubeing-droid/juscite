const domain = lark => lark ? 'larksuite.com' : 'feishu.cn'
const baseOf = secret => 'https://open.' + domain(secret.lark) + '/open-apis/'
const registerCall = (call, lark, fields, signal) => call('https://accounts.' + domain(lark) + '/oauth/v1/app/registration', {
  method: 'POST', body: new URLSearchParams(fields), signal,
}, true)

function required(v) {
  if (typeof v !== 'string' || !v.trim()) throw Error('channel_protocol_error')
  return v
}

async function feishuAuth(call, secret, signal) {
  const value = await call(baseOf(secret) + 'auth/v3/tenant_access_token/internal', {
    method: 'POST', json: { app_id: secret.appId, app_secret: secret.appSecret }, signal,
  })
  if (value.code !== 0) throw Error('channel_auth_failed')
  return { Authorization: 'Bearer ' + required(value.tenant_access_token) }
}

async function feishuBegin(call, input, signal) {
  const lark = input.isLark === true
  const q = await registerCall(call, false, { action: 'begin', archetype: 'PersonalAgent', auth_method: 'client_secret', request_user_info: 'open_id tenant_brand' }, signal)
  return {
    url: 'https://open.' + domain(lark) + '/page/cli?user_code=' + encodeURIComponent(required(q.user_code)),
    code: required(q.device_code), userCode: q.user_code, interval: q.interval, expireIn: q.expire_in ?? q.expires_in, lark, pollLark: false,
  }
}

async function feishuPoll(call, job, signal) {
  const data = await registerCall(call, job.pollLark, { action: 'poll', device_code: job.code }, signal)
  if (data.user_info?.tenant_brand === 'lark') job.pollLark = true
  if (data.error === 'authorization_pending') return null
  if (data.error === 'slow_down') { job.interval = Math.min(60, job.interval + 5); return null }
  if (['expired_token', 'invalid_grant'].includes(data.error)) throw Error('channel_expired')
  if (data.error) throw Error('channel_registration_denied')
  if (!data.client_id && !data.client_secret) return null
  return { appId: required(data.client_id), appSecret: required(data.client_secret), lark: job.pollLark || job.lark }
}

async function feishuReceive(call, secret, peer, signal, cursor) {
  const headers = await feishuAuth(call, secret, signal)
  const params = new URLSearchParams({ container_id_type: 'chat', container_id: peer, sort_type: 'ByCreateTimeDesc', page_size: '50' })
  if (cursor) params.set('page_token', cursor)
  const { code, data } = await call(baseOf(secret) + 'im/v1/messages?' + params, { headers, signal })
  if (code !== 0 || !Array.isArray(data?.items)) throw Error('channel_receive_failed')
  const events = []
  for (const row of data.items) {
    if (row.chat_id !== peer || row.deleted || row.sender?.sender_type !== 'user' || !row.sender.id || !row.message_id) continue
    let content
    try { content = JSON.parse(row.body?.content || '{}') } catch { continue }
    events.push({ id: row.message_id, author: row.sender.id, replyTo: row.parent_id, text: content.text, file: content.file_name, kind: row.msg_type })
  }
  return { events, cursor: data.has_more ? required(data.page_token) : '' }
}

async function feishuSend(call, secret, peer, item, signal, recheck) {
  const headers = await feishuAuth(call, secret, signal)
  let key
  if (item.bytes) {
    if (item.bytes.length > 30 * 1024 * 1024) throw Error('channel_feishu_file_limit')
    const body = new FormData()
    body.set('file_type', 'stream'); body.set('file_name', item.title); body.set('file', new Blob([item.bytes]), item.title)
    await recheck()
    const upload = await call(baseOf(secret) + 'im/v1/files', { method: 'POST', headers, body, signal })
    if (upload.code !== 0) throw Error('channel_upload_failed')
    key = required(upload.data?.file_key)
  }
  await recheck()
  const result = await call(baseOf(secret) + 'im/v1/messages?receive_id_type=chat_id', {
    method: 'POST', headers, signal,
    json: { receive_id: peer, msg_type: key ? 'file' : 'text', content: JSON.stringify(key ? { file_key: key } : { text: item.text }), uuid: item.deliveryId },
  })
  if (result.code !== 0) throw Error('channel_send_failed')
  return required(result.data?.message_id)
}

export function createFeishuAdapter(call) {
  return {
    begin: (input, signal) => feishuBegin(call, input, signal),
    poll: (job, signal) => feishuPoll(call, job, signal),
    receive: (secret, peer, signal, cursor) => feishuReceive(call, secret, peer, signal, cursor),
    send: (secret, peer, item, signal, recheck) => feishuSend(call, secret, peer, item, signal, recheck),
  }
}
