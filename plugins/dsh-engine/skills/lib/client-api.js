export const control = {
  font: 'inherit',
  fontSize: 13,
  padding: '8px 12px',
  border: '1px solid var(--ds-border)',
  borderRadius: 6,
  background: 'var(--ds-surface-card)',
  color: 'var(--ds-text)',
}

export const DISTILL_REASON_LABELS = {
  distill_disabled: '本机蒸馏默认关闭',
  task_in_progress: '已有蒸馏任务在途（单任务互斥）',
  model_unavailable: '本机模型不可用（不降级转云）',
  task_incomplete: '任务结构不完整',
  schema_invalid: '候选 schema 不合法',
  classification_invalid: '分类 scope 非法',
  content_too_long: '内容长度超出上限',
  too_many_atoms: '原子条目过多',
  secret_detected: '检测到密钥/令牌，已拒绝',
  pii_detected: '检测到手机号/身份证号，已拒绝',
  source_exact_overlap: '与源文本高度重合，疑似照抄',
  source_version_stale: '源版本已变化，候选已过期（不可采纳）',
  stale_cannot_adopt: '候选已过期（stale），不可采纳',
  v1_review_only_cannot_adopt: 'v1 atoms 仅供审阅，不自动安装',
  tool_induction_blocked: '检测到工具诱导指令，已阻断',
}

async function runtimeCall(prefix, path, body, fallbackError, preferErrorField) {
  const req = window.jusciteRuntimeRequest || window.dsGui.runtimeRequest
  const reply = await req(prefix + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
  const value = JSON.parse(reply.body)
  if (!reply.ok) {
    const msg = preferErrorField ? (value.error || value.message) : (value.message || value.error?.message)
    throw new Error(msg || fallbackError)
  }
  return value
}

export const api = (path, body) => runtimeCall('/v1/dsh/plugin-api/api/juscite-skills-catalog/', path, body, '技能操作未完成', false)
export const skillsApi = (path, body) => runtimeCall('/v1/dsh/plugin-api/api/juscite-skills/', path, body, '技能操作未完成', true)
export const docsApi = (path, body) => runtimeCall('/v1/dsh/plugin-api/api/juscite-docs/', path, body, '文书操作未完成', true)

export function triggerBlobDownload(bytes, filename, mimeType) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

export function downloadZip(skillName, base64) {
  const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
  triggerBlobDownload(bytes, skillName + '.zip', 'application/zip')
}

export function formatBytes(sizeBytes) {
  if (sizeBytes >= 1024 * 1024) return (sizeBytes / 1024 / 1024).toFixed(1) + ' MB'
  if (sizeBytes >= 1024) return (sizeBytes / 1024).toFixed(1) + ' KB'
  return sizeBytes + ' B'
}

export async function downloadMaterialBytes(skillName, material) {
  const value = await skillsApi('materials/download?skill=' + encodeURIComponent(skillName) + '&id=' + encodeURIComponent(material.id) + '&format=base64')
  const bytes = Uint8Array.from(atob(value.dataBase64), (character) => character.charCodeAt(0))
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('')
  if (digest !== value.material.sha256) throw new Error('下载字节与托管副本 sha256 不一致，已中止交付')
  return { bytes, name: value.material.name }
}
