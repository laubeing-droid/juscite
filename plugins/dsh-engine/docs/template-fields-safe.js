/**
 * 模板参数安全清洗与单遍字面量渲染（P13-W155 / U0356）。
 *
 * 向量来源语义：response-schema ExUnit test 树三类边界向量（引号/控制字符姓名、缺签名图、含 read('/etc/passwd') 输入）。
 * 纪律：
 *   1. 纯字符串处理，绝不 eval、不解析模板函数、不触达文件系统。
 *   2. 剥离 NUL 与 C0 控制字符（保留常见换行/制表符），保留单双引号与字面量内容。
 *   3. 缺失签名图（signature_exists === false）时清空 signature_image（不写入本地绝对路径），
 *      显式返回 signatureStatus: 'unsigned' 与 missingSignatureImage: true，绝不伪造已签状态。
 */

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g
const PLACEHOLDER_RE = /\{\{\s*([^{}]+?)\s*\}\}/g

export function sanitizeTemplateValue(value) {
  if (value === null || value === undefined) return ''
  return String(value).replace(CONTROL_CHARS_RE, '')
}

export function sanitizeTemplateInputs(raw = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const values = {}
  for (const [key, val] of Object.entries(src)) {
    if (key === 'signature_exists') continue
    if (typeof val === 'boolean' || typeof val === 'number') {
      values[key] = String(val)
    } else {
      values[key] = sanitizeTemplateValue(val)
    }
  }

  let signatureStatus = 'none'
  let missingSignatureImage = false
  const hasSigPath = typeof src.signature_image === 'string' && src.signature_image.trim() !== ''
  if (src.signature_exists === false) {
    values.signature_image = ''
    signatureStatus = 'unsigned'
    missingSignatureImage = true
  } else if (hasSigPath && src.signature_exists === true) {
    signatureStatus = 'signed_with_image'
  } else if (hasSigPath) {
    // 未确认签名图存在时，不凭路径字符串伪造已签状态
    signatureStatus = 'unsigned'
  }

  return {
    values,
    signatureStatus,
    missingSignatureImage,
  }
}

export function renderTemplateTextSafe(template, values = {}) {
  const text = String(template ?? '')
  const map = values && typeof values === 'object' ? values : {}
  return text.replace(PLACEHOLDER_RE, (match, rawKey) => {
    const key = String(rawKey).trim()
    if (Object.prototype.hasOwnProperty.call(map, key) && map[key] !== undefined && map[key] !== null) {
      return sanitizeTemplateValue(map[key])
    }
    return match
  })
}
