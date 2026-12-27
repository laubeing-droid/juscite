export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

export const base64ToBytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0))

export function downloadBlob(content, filename, type, revokeMs = 30000) {
  const el = globalThis.document.createElement('a')
  el.href = URL.createObjectURL(new Blob([content], type ? { type } : undefined))
  try { el.download = filename; el.click() } finally { setTimeout(() => URL.revokeObjectURL(el.href), revokeMs) }
}

export function downloadBase64(b64, filename, type, revokeMs = 30000) {
  downloadBlob(base64ToBytes(b64), filename, type, revokeMs)
}

export async function pluginRequest(pluginPath, body, opts = {}) {
  const { fallback = '操作未完成', parseError = fallback, requireOk = false, checkOkFalse = false } = opts
  const req = window.jusciteRuntimeRequest || window.dsGui.runtimeRequest
  const res = await req('/v1/dsh/plugin-api/api/juscite-' + pluginPath, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
  let data
  try { data = JSON.parse(res.body || '{}') } catch { throw new Error(parseError) }
  if (!res.ok || (requireOk && !data.ok) || (checkOkFalse && data.ok === false)) {
    throw new Error(typeof data.error === 'string' ? data.error : data.error?.message || data.message || data.code || fallback)
  }
  return data
}

export function readFileBase64(file, maxBytes, maxErr = '请选择有效文件', readErr, requireNonEmpty = false) {
  if (!file || (requireNonEmpty && !file.size) || file.size > maxBytes) throw Error(maxErr)
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(readErr ? Error(readErr) : reader.error)
    reader.onload = () => resolve(reader.result.split(',')[1])
    reader.readAsDataURL(file)
  })
}

export const toggleItem = (list, id) => list.includes(id) ? list.filter(x => x !== id) : [...list, id]

export function moveItem(list, from, to) {
  const next = list.slice()
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}
