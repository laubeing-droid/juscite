export const DOCUMENT_ZIP_REPORT_FILENAME = 'download-report.json'

export function sanitizeArchiveFilename(filename) {
  let previousReplacement = false
  const normalized = Array.from(filename.normalize('NFC'), character => {
    const code = character.codePointAt(0) ?? 0
    const replace = character === '/' || character === '\\' || code <= 31 || (code >= 127 && code <= 159)
    if (!replace) {
      previousReplacement = false
      return character
    }
    if (previousReplacement) return ''
    previousReplacement = true
    return '_'
  }).join('').trim()
  return normalized && normalized !== '.' && normalized !== '..' ? normalized : 'document'
}

export function allocateFilename(requested, used, id) {
  const filename = sanitizeArchiveFilename(requested)
  const dot = filename.lastIndexOf('.')
  const stem = dot > 0 ? filename.slice(0, dot) : filename
  const extension = dot > 0 ? filename.slice(dot) : ''
  const suffix = id.replace(/[^a-zA-Z0-9]/g, '').slice(-8)
  let candidate = filename
  let occurrence = 1
  while (used.has(candidate.toLowerCase())) {
    candidate = stem + ' (' + suffix + (occurrence === 1 ? '' : '-' + occurrence) + ')' + extension
    occurrence += 1
  }
  used.add(candidate.toLowerCase())
  return candidate
}
