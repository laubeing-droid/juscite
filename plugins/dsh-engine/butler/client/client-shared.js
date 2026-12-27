/** Shared client helpers and SSOT label maps for @juscite/dsh-butler/client. */
import React from 'react'

export const h = React.createElement
export const BUTLER_API_BASE = '/v1/dsh/plugin-api/api/juscite-butler'

export const NOTICE_LABELS = {
  todo: '待办', deadline: '期限', hearing: '开庭', intake: '材料', lead: '案源', advance: '垫付款', mail: '邮件',
  doc_share: '文书分享', comment: '评论', review_pending: '待复核', status_change: '状态改变', batch_done: '批次完成', batch_failed: '批次失败', renewal_brief: '续期简报',
}
export const NOTICE_SYMBOLS = {
  todo: '待', deadline: '期', hearing: '庭', intake: '材', lead: '源', advance: '垫', mail: '邮',
  doc_share: '享', comment: '评', review_pending: '核', status_change: '变', batch_done: '成', batch_failed: '败', renewal_brief: '续',
}

export const button = (text, onClick, extra = {}) => h('button', { type: 'button', className: 'juscite-notice-button', onClick, ...extra }, text)

export async function butlerRequest(path, body, { external = false, authMsg = '请先登录账户与安全，然后重试', fallbackMsg = '操作未完成，请重试', parseMsg = '服务响应暂不可读，请刷新重试', preferDsGui = false } = {}) {
  const call = preferDsGui ? (window.dsGui?.runtimeRequest || window.jusciteRuntimeRequest) : (window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest)
  if (typeof call !== 'function') throw new Error('界面运行通道暂不可用')
  const response = await call(external ? path : BUTLER_API_BASE + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
  let value
  try { value = JSON.parse(response.body || '{}') } catch { throw new Error(parseMsg) }
  if (!response.ok) {
    const msg = typeof value.error === 'string' ? value.error : value.message || value.error?.message || fallbackMsg
    throw new Error(response.status === 401 ? authMsg : msg)
  }
  return value
}
