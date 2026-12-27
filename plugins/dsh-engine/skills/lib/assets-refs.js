/**
 * Asset link extraction, containment resolution, DOCX validation, and installation (P01-W57 / P02-W56).
 */
import { lstatSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, resolve, sep } from 'node:path'
import { readZipEntries } from '../zip.mjs'
import { DOCX_ASSET_SUFFIX, FENCED_CODE_BLOCK_PATTERN, HTML_COMMENT_PATTERN, errorMessage } from './constants.js'

function stripCommentsAndFencesInternal(text) {
  return String(text ?? '')
    .replace(HTML_COMMENT_PATTERN, '')
    .replace(FENCED_CODE_BLOCK_PATTERN, '')
}

function scanAngleDestination(text, start) {
  let cursor = start + 1
  while (cursor < text.length) {
    if (text[cursor] === '>' && text[cursor - 1] !== '\\') {
      return { destination: text.slice(start + 1, cursor), next: cursor + 1 }
    }
    cursor += 1
  }
  return null
}

function scanBareDestination(text, start) {
  let cursor = start
  let nesting = 0
  let escaped = false
  while (cursor < text.length) {
    const character = text[cursor]
    if (escaped) escaped = false
    else if (character === '\\') escaped = true
    else if (character === '(') nesting += 1
    else if (character === ')') {
      if (nesting === 0) return { destination: text.slice(start, cursor), next: cursor + 1 }
      nesting -= 1
    } else if ((character === ' ' || character === '\t' || character === '\n') && nesting === 0) {
      return { destination: text.slice(start, cursor), next: cursor + 1 }
    }
    cursor += 1
  }
  return null
}

/**
 * mike workflow_validation.py:15-64 `_markdown_link_destinations` 整段转写（ESM 生成器）。
 */
export function* markdownLinkDestinations(text) {
  let position = 0
  while (true) {
    const opening = text.indexOf('](', position)
    if (opening === -1) return
    let cursor = opening + 2
    while (cursor < text.length && (text[cursor] === ' ' || text[cursor] === '\t')) cursor += 1
    const match = cursor < text.length && text[cursor] === '<'
      ? scanAngleDestination(text, cursor)
      : scanBareDestination(text, cursor)
    if (match) {
      yield match.destination
      position = match.next
    } else {
      position = opening + 2
    }
  }
}

/** mike `_normalize_docx_reference` 的 unquote 同语义解码。 */
function percentDecode(value) {
  if (!value.includes('%')) return value
  const bytes = []
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === '%' && /^[0-9A-Fa-f]{2}$/.test(value.slice(index + 1, index + 3))) {
      bytes.push(Number.parseInt(value.slice(index + 1, index + 3), 16))
      index += 2
    } else {
      for (const byte of Buffer.from(value[index], 'utf8')) bytes.push(byte)
    }
  }
  return Buffer.from(bytes).toString('utf8')
}

export function resolveAssetReference(link, skillsRoot) {
  const raw = String(link ?? '')
  const reference = percentDecode(raw).trim().replace(/\\([\\()`])/g, '$1')
  if (reference === '') return { unresolved: true, reason: `链接目标为空：${JSON.stringify(raw)}` }
  const parts = reference.split('/').filter((part) => part !== '' && part !== '.')
  if (parts.some((part) => part === '..')) return { unresolved: true, reason: `路径越界（拒 ..）：${reference}` }
  if (parts.length === 0) return { unresolved: true, reason: `链接目标无效：${reference}` }
  let cursor
  try {
    cursor = resolve(skillsRoot)
  } catch {
    return { unresolved: true, reason: `技能根无效：${JSON.stringify(String(skillsRoot))}` }
  }
  for (const part of parts) {
    if (/^[A-Za-z]:$/.test(part)) return { unresolved: true, reason: `路径越界（盘符绝对路径拒）：${reference}` }
    const next = resolve(cursor, part)
    if (!next.startsWith(cursor + sep)) return { unresolved: true, reason: `路径越界（技能根外拒）：${reference}` }
    cursor = next
    let stats
    try { stats = lstatSync(cursor) } catch { return { unresolved: true, reason: `文件不存在：${reference}` } }
    if (stats.isSymbolicLink()) return { unresolved: true, reason: `符号链接拒：${reference}` }
  }
  return { ok: true, absolute: cursor, reference }
}

export function assetReferenceReport(markdown, skillsRoot) {
  const searchable = stripCommentsAndFencesInternal(markdown)
  const references = []
  const unresolved = []
  for (const destination of markdownLinkDestinations(searchable)) {
    const result = resolveAssetReference(destination, skillsRoot)
    references.push({ link: destination, ...result })
    if (result.unresolved === true) unresolved.push({ link: destination, reason: result.reason })
  }
  return { references, unresolved }
}

export function resolveAssetPath(skillRoot, reference, sharedAssetRoots = []) {
  const roots = [skillRoot, ...sharedAssetRoots]
    .map((root) => (typeof root === 'string' ? root.trim() : ''))
    .filter((root) => root !== '')
  if (roots.length === 0) return { unresolved: true, reason: `资产解析根无效：${JSON.stringify(String(skillRoot))}` }
  const reasons = []
  for (const [index, root] of roots.entries()) {
    const found = resolveAssetReference(reference, root)
    if (found.ok === true) return { ...found, location: index === 0 ? 'package' : 'shared-assets' }
    reasons.push(found.reason)
  }
  return { unresolved: true, reason: reasons.join('；') }
}

export function checkReferences(markdown, members) {
  const paths = members instanceof Set ? members : new Set([...(members ?? [])].map(String))
  const references = []
  const unresolved = []
  for (const destination of markdownLinkDestinations(stripCommentsAndFencesInternal(markdown))) {
    const reference = percentDecode(String(destination)).trim().replace(/\\([\\()`])/g, '$1')
    if (paths.has(reference)) {
      references.push({ link: destination, reference, ok: true })
      continue
    }
    const name = basename(reference) || reference
    const reason = /(^|\/)\.\.(\/|$)/.test(reference) ? `路径越界（拒 ..）：${name}` : `文件不在包内：${name}`
    unresolved.push({ link: destination, reference, file: name, reason })
    references.push({ link: destination, reference, unresolved: true, reason })
  }
  return { references, unresolved }
}

export function validateDocxTemplate(relative, data) {
  if (!Buffer.isBuffer(data) || data.length === 0) throw new Error(`DOCX 模板资产为空：${relative}`)
  let names
  try {
    names = readZipEntries(data).map((entry) => entry.name)
  } catch (error) {
    throw new Error(`DOCX 模板资产不是可读取的 ZIP 包：${relative}（${errorMessage(error)}）`)
  }
  if (!names.includes('word/document.xml')) throw new Error(`DOCX 模板资产缺少 word/document.xml：${relative}`)
  return names
}

export function validateSkillPackage(files) {
  if (!Array.isArray(files) || files.length === 0) throw new Error('技能包文件清单为空')
  const docx = []
  for (const file of files) {
    if (!DOCX_ASSET_SUFFIX.test(String(file.relative))) continue
    docx.push({ relative: String(file.relative), members: validateDocxTemplate(file.relative, file.data) })
  }
  const entry = files.find((file) => file.relative === 'SKILL.md')
  const report = entry
    ? checkReferences(entry.data.toString('utf8'), new Set(files.map((file) => String(file.relative))))
    : { references: [], unresolved: [] }
  return { docx, references: report.references, unresolved: report.unresolved }
}

export function installAssets(targetRoot, files) {
  const resolvedRoot = resolve(targetRoot)
  const written = []
  for (const file of files) {
    const destination = resolve(resolvedRoot, file.relative)
    if (!destination.startsWith(resolvedRoot + sep) && destination !== resolvedRoot) {
      throw new Error(`技能文件路径不安全：${file.relative}`)
    }
    mkdirSync(dirname(destination), { recursive: true })
    writeFileSync(destination, file.data)
    written.push(String(file.relative))
  }
  return written
}
