import React from 'react'

export const h = React.createElement
export const { useState, useEffect, useRef, useCallback, Fragment } = React
export const API_ROOT = '/v1/dsh/plugin-api/api/'
export const WS_ROOT = API_ROOT + 'juscite-workspace'
export const PROFILE_EVENT = 'juscite:professional-profile-changed'
export const ACCESS_EXPIRED_EVENT = 'juscite:access-expired'

export const control = {
  font: 'inherit', color: 'var(--ds-text)', background: 'var(--ds-surface-card)',
  border: '1px solid var(--ds-border)', borderRadius: 6, padding: '8px 12px',
}

export const cardBox = {
  marginTop: 24, padding: 20, border: '1px solid var(--ds-border)', borderRadius: 8,
}

export const accessErrors = {
  access_credentials_invalid: '用户名、密码或验证资料不正确。',
  access_login_required: '未登录或会话已过期，请重新登录。',
  access_step_up_required: '此操作需要重新验证身份。',
  access_totp_required: '请输入有效动态验证码；刚使用过的码须等下一时段。',
  access_totp_invalid: '动态验证码不正确或已使用，请核对时间后重试。',
  access_keychain_unavailable: '系统凭据保管不可用，请先修复本机密文存储。',
  access_password_invalid: '密码至少8位，两次输入须一致。',
  access_questions_required: '请先设置三组密保问题。',
  access_recovery_disabled: '未开启在线找回。请使用已保存的账户维护方案。',
  access_recovery_challenge_invalid: '找回请求已失效，请重新获取问题。',
  access_totp_not_enabled: '请先绑定动态验证码再选择此策略。',
  access_rate_limited: '验证失败次数过多，请稍后重试。',
  access_state_invalid: '访问保护资料不可用，已拒绝访问。请从有效备份或账户维护记录排查。',
  access_sms_required: '请输入短信验证码完成登录。',
  access_sms_unavailable: '短信通道未配置，请使用动态验证码或密保问题。',
  access_otp_invalid: '验证码不正确或已使用。',
  access_otp_expired: '验证码已过期，请重新获取。',
  access_otp_resend_too_early: '发送过于频繁，请稍后再试。',
  access_sms_phone_invalid: '手机号码格式不正确，请检查后重试。',
  access_sms_phone_mismatch: '手机号码与发送挑战时不一致，请重新获取验证码。',
  access_sms_send_failed: '短信发送未完成，请稍后重试。',
}

export const accessServiceUnavailableCodes = [
  'access_service_closed', 'access_storage_unavailable', 'access_keychain_unavailable',
]

export async function apiRequest(url, body, fallback = '操作未完成') {
  const bridge = window.jusciteRuntimeRequest || window.dsGui.runtimeRequest
  const r = await bridge(url, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
  let value
  try { value = JSON.parse(r.body || '{}') } catch { value = {} }
  if (!r.ok || value.ok === false) {
    const fallbackMsg = typeof fallback === 'function' ? fallback(value, r) : fallback
    const msg = value.message || value.error?.message || (typeof value.error === 'string' && value.error) || fallbackMsg
    throw Object.assign(new Error(msg), {
      code: value.code || value.error,
      status: r.status,
      payload: value,
      references: value.references || null,
      partial: value.partial || null,
    })
  }
  return value
}

export const homeRequest = (path, body) =>
  apiRequest(API_ROOT + path, body, (v, r) => '业务操作未完成（' + (v.error?.code || v.error || r.status) + '）')

export const wsRequest = (path, body, fallback = '操作未完成') =>
  apiRequest(WS_ROOT + path, body, fallback)

export async function accessApi(action, body) {
  const r = await window.dsGui.runtimeRequest(
    WS_ROOT + '/access/' + action,
    body === undefined ? 'GET' : 'POST',
    body === undefined ? undefined : JSON.stringify(body),
  )
  const value = JSON.parse(r.body)
  if (!r.ok || value.ok === false) {
    const msg = accessErrors[value.error] || value.message || '操作未完成（' + (value.error || r.status) + '），请核对输入或稍后重试。'
    const error = Object.assign(new Error(msg), { code: value.error, status: r.status })
    if (value.error === 'access_login_required') {
      window.dispatchEvent(new CustomEvent(ACCESS_EXPIRED_EVENT, { detail: { message: error.message } }))
    }
    throw error
  }
  return value
}

export function installAccessExpiredListener(onExpired) {
  const listener = event => onExpired(event.detail?.message || accessErrors.access_login_required)
  window.addEventListener(ACCESS_EXPIRED_EVENT, listener)
  return () => window.removeEventListener(ACCESS_EXPIRED_EVENT, listener)
}

export const safeJson = value => { try { return JSON.stringify(value) } catch { return String(value) } }

export const fmtMoney = value => value === undefined || value === null ? '—' : String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
