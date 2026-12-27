import React from 'react'
import { h, useState, useEffect, useRef, useCallback, Fragment, API_ROOT, WS_ROOT, apiRequest, wsRequest, control, cardBox } from '../ws-parts/api.js'
export const { useMemo, Suspense } = React
export { h, useState, useEffect, useRef, useCallback, Fragment, API_ROOT, WS_ROOT, apiRequest, wsRequest, control, cardBox }
export const row = { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBlock: 8 }
export const line = (...c) => h('div', { style: row }, ...c)
export const btn = (label, onClick, disabled = false, extra) => h('button', { type: 'button', onClick, disabled, ...extra }, label)
export const field = (label, value, onChange, type = 'text', extra) => h('label', null, label, ' ', h('input', { type, value, onChange: e => onChange(e.target.value), ...extra }))
export const check = (label, checked, onChange, extra) => h('label', null, h('input', { type: 'checkbox', checked, onChange: e => onChange(e.target.checked), ...extra }), label)
export const b64ToBytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0))
export const saveBlob = (bytes, name, type, delay = 2000) => {
  const a = document.createElement('a'), href = URL.createObjectURL(new Blob(Array.isArray(bytes) ? bytes : [bytes], type ? { type } : undefined))
  a.href = href; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(href), delay)
}
