export type ComposerFileReference = {
  path: string
  relativePath: string
  name: string
}

/** 六类有权实体来源（P12-W23）：文件之外的可 @ 候选，kind+id 稳定定位。 */
export type ComposerMentionKind = 'file' | 'agent' | 'library' | 'document' | 'annotation' | 'user'

export type ComposerMentionSource = {
  kind: ComposerMentionKind
  id: string
  label: string
  revision?: string
  /** 跨库同标题时的上下文说明（如来源库标题）。 */
  context?: string
}

export type ComposerFileMention = {
  start: number
  end: number
  query: string
  quoted: boolean
  /** @ 后含 '#' 时的实体类目前缀（如 `@document#合同` → 'document'）；纯文件查询时缺省。 */
  entityCategory?: string
}

export type ComposerFileContextEntry = {
  relativePath: string
  content: string
  truncated?: boolean
}

const FILE_MENTION_BOUNDARY = /(^|[\s([{，。；：、])@([^\s@"']*)$/u
const QUOTED_FILE_MENTION_BOUNDARY = /(^|[\s([{，。；：、])@"([^"\n\r]*)$/u
const TOKEN_SPECIAL_CHARS = /[\s"']/u

function normalizeSlashes(value: string): string {
  return value.trim().replaceAll('\\', '/').replace(/\/+/g, '/')
}

function trimTrailingSlash(value: string): string {
  return normalizeSlashes(value).replace(/\/+$/g, '')
}

function normalizeForCompare(value: string): string {
  return trimTrailingSlash(value).toLowerCase()
}

export function relativeWorkspacePath(path: string, workspaceRoot: string): string {
  const normalizedPath = normalizeSlashes(path)
  const normalizedRoot = trimTrailingSlash(workspaceRoot)
  const comparablePath = normalizeForCompare(normalizedPath)
  const comparableRoot = normalizeForCompare(normalizedRoot)
  if (comparableRoot && comparablePath === comparableRoot) return ''
  if (comparableRoot && comparablePath.startsWith(`${comparableRoot}/`)) {
    return normalizedPath.slice(normalizedRoot.length + 1)
  }
  return normalizedPath
}

export function composerFileReferenceKey(reference: Pick<ComposerFileReference, 'relativePath'>): string {
  return normalizeForCompare(reference.relativePath)
}

export function formatComposerFileMentionToken(relativePath: string): string {
  const path = normalizeSlashes(relativePath)
  if (!TOKEN_SPECIAL_CHARS.test(path)) return `@${path}`
  return `@"${path.replaceAll('"', '\\"')}"`
}

export function getFileMentionAtCursor(input: string, cursor: number): ComposerFileMention | null {
  const boundedCursor = Math.max(0, Math.min(cursor, input.length))
  const beforeCursor = input.slice(0, boundedCursor)
  const quoted = QUOTED_FILE_MENTION_BOUNDARY.exec(beforeCursor)
  if (quoted) {
    const query = quoted[2] ?? ''
    const start = boundedCursor - query.length - 2
    return { start, end: boundedCursor, query, quoted: true }
  }

  const plain = FILE_MENTION_BOUNDARY.exec(beforeCursor)
  if (!plain) return null
  const query = plain[2] ?? ''
  const start = boundedCursor - query.length - 1
  const hashIndex = query.indexOf('#')
  if (hashIndex >= 0) {
    const category = query.slice(0, hashIndex).trim()
    return { start, end: boundedCursor, query, quoted: false, entityCategory: category || undefined }
  }
  return { start, end: boundedCursor, query, quoted: false }
}

export function replaceFileMentionInInput(
  input: string,
  mention: ComposerFileMention,
  reference: Pick<ComposerFileReference, 'relativePath'>
): { input: string; cursor: number } {
  const token = formatComposerFileMentionToken(reference.relativePath)
  const replacement = `${token}${input[mention.end] && /\s/u.test(input[mention.end] ?? '') ? '' : ' '}`
  const nextInput = `${input.slice(0, mention.start)}${replacement}${input.slice(mention.end)}`
  return {
    input: nextInput,
    cursor: mention.start + replacement.length
  }
}

export function removeComposerFileMentionToken(input: string, relativePath: string): string {
  const normalized = normalizeSlashes(relativePath)
  const tokens = [
    formatComposerFileMentionToken(normalized),
    `@${normalized}`
  ]
  let next = input
  for (const token of tokens) {
    const index = next.indexOf(token)
    if (index < 0) continue
    const before = next.slice(0, index).replace(/[ \t]+$/u, '')
    const after = next.slice(index + token.length).replace(/^[ \t]+/u, '')
    next = `${before}${before && after ? ' ' : ''}${after}`
    break
  }
  return next
}

export function mergeComposerFileReferences(
  current: ComposerFileReference[],
  nextReference: ComposerFileReference
): ComposerFileReference[] {
  const key = composerFileReferenceKey(nextReference)
  const existing = current.findIndex((reference) => composerFileReferenceKey(reference) === key)
  if (existing < 0) return [...current, nextReference]
  return current.map((reference, index) => index === existing ? nextReference : reference)
}

/** 实体引用键：kind+id 稳定去重（P12-W23）。 */
export function composerMentionSourceKey(source: Pick<ComposerMentionSource, 'kind' | 'id'>): string {
  return `${source.kind}:${source.id}`
}

function composerReferenceKey(reference: ComposerFileReference | ComposerMentionSource): string {
  if ('relativePath' in reference) return `file:${composerFileReferenceKey(reference)}`
  return composerMentionSourceKey(reference)
}

/** 混合文件/实体数组按 kind+id 去重合并；等键时原地替换。 */
export function mergeComposerReferences(
  current: Array<ComposerFileReference | ComposerMentionSource>,
  nextReference: ComposerFileReference | ComposerMentionSource
): Array<ComposerFileReference | ComposerMentionSource> {
  const key = composerReferenceKey(nextReference)
  const existing = current.findIndex((reference) => composerReferenceKey(reference) === key)
  if (existing < 0) return [...current, nextReference]
  return current.map((reference, index) => index === existing ? nextReference : reference)
}

/** 实体候选过滤：'#类目' 前缀直接限定类目，其余按 label/id/context 近名打分。 */
export function filterComposerMentionSources(
  sources: ComposerMentionSource[],
  query: string,
  selected: Array<ComposerFileReference | ComposerMentionSource> = [],
  limit = 20
): ComposerMentionSource[] {
  const { category, text } = splitComposerMentionQuery(query)
  const normalizedQuery = text.trim().toLowerCase()
  const selectedKeys = new Set(selected.map(composerReferenceKey))
  return sources
    .filter((source) => !category || source.kind === category)
    .map((source) => ({ source, score: scoreMentionSource(source, normalizedQuery) }))
    .filter((entry) => entry.score > 0 && !selectedKeys.has(composerMentionSourceKey(entry.source)))
    .sort((left, right) =>
      right.score - left.score ||
      left.source.label.length - right.source.label.length ||
      left.source.label.localeCompare(right.source.label)
    )
    .slice(0, limit)
    .map((entry) => entry.source)
}

/** `@类目#文本` → { category, text }；无 '#' 时类目为空。 */
export function splitComposerMentionQuery(query: string): { category?: string; text: string } {
  const hashIndex = query.indexOf('#')
  if (hashIndex < 0) return { text: query }
  const category = query.slice(0, hashIndex).trim()
  return { category: category || undefined, text: query.slice(hashIndex + 1) }
}

function scoreMentionSource(source: ComposerMentionSource, query: string): number {
  if (!query) return 1
  const label = source.label.toLowerCase()
  const id = source.id.toLowerCase()
  if (label === query) return 100
  if (label.startsWith(query)) return 80
  if (label.includes(query)) return 60
  if (id.includes(query)) return 40
  if (source.context?.toLowerCase().includes(query)) return 20
  return 0
}

const ENTITY_LINK_PROTOCOL = 'entity://'

/** 实体引用的 Markdown 展示链接：[label](entity://kind/id)；revision 走 ?rev= 保留 stable id。 */
export function formatComposerEntityMentionMarkdown(source: ComposerMentionSource): string {
  const href = formatComposerEntityHref(source)
  return `[${source.label}](${href})`
}

export function formatComposerEntityHref(source: Pick<ComposerMentionSource, 'kind' | 'id' | 'revision'>): string {
  // encodeURIComponent 保留 ()，而括号会提前截断 Markdown 链接目的，故显式转义。
  const encode = (value: string): string => encodeURIComponent(value).replace(/[()]/g, (char) => char === '(' ? '%28' : '%29')
  const href = `${ENTITY_LINK_PROTOCOL}${source.kind}/${encode(source.id)}`
  return source.revision ? `${href}?rev=${encode(source.revision)}` : href
}

/** 解析 entity:// 展示链接（markdown-it normalize 后的 href 也可反解）；非实体链接返回 null。 */
export function parseComposerEntityHref(href: string): { kind: ComposerMentionKind; id: string; revision?: string } | null {
  if (!href.startsWith(ENTITY_LINK_PROTOCOL)) return null
  const rest = href.slice(ENTITY_LINK_PROTOCOL.length)
  const [path, queryString] = rest.split('?', 2)
  const slashIndex = path.indexOf('/')
  if (slashIndex <= 0) return null
  const kind = decodeURIComponent(path.slice(0, slashIndex)) as ComposerMentionKind
  const id = decodeURIComponent(path.slice(slashIndex + 1))
  if (!id) return null
  let revision: string | undefined
  if (queryString) {
    for (const pair of queryString.split('&')) {
      const [key, value] = pair.split('=', 2)
      if (key === 'rev' && value !== undefined) revision = decodeURIComponent(value)
    }
  }
  return { kind, id, revision }
}

function scoreFileSuggestion(reference: ComposerFileReference, query: string): number {
  const normalizedQuery = normalizeSlashes(query).toLowerCase()
  if (!normalizedQuery) return 1
  const name = reference.name.toLowerCase()
  const relativePath = normalizeSlashes(reference.relativePath).toLowerCase()
  if (name === normalizedQuery) return 100
  if (relativePath === normalizedQuery) return 95
  if (name.startsWith(normalizedQuery)) return 80
  if (relativePath.startsWith(normalizedQuery)) return 70
  if (relativePath.includes(`/${normalizedQuery}`)) return 55
  if (name.includes(normalizedQuery)) return 40
  if (relativePath.includes(normalizedQuery)) return 25
  const queryParts = normalizedQuery.split(/[/\s._-]+/u).filter(Boolean)
  if (queryParts.length > 1 && queryParts.every((part) => relativePath.includes(part))) return 15
  return 0
}

export function filterWorkspaceFileMentionSuggestions(
  files: ComposerFileReference[],
  query: string,
  selected: ComposerFileReference[] = [],
  limit = 20
): ComposerFileReference[] {
  const selectedKeys = new Set(selected.map(composerFileReferenceKey))
  return files
    .map((file) => ({ file, score: scoreFileSuggestion(file, query) }))
    .filter((entry) => entry.score > 0 && !selectedKeys.has(composerFileReferenceKey(entry.file)))
    .sort((left, right) =>
      right.score - left.score ||
      left.file.relativePath.length - right.file.relativePath.length ||
      left.file.relativePath.localeCompare(right.file.relativePath)
    )
    .slice(0, limit)
    .map((entry) => entry.file)
}

function escapeFileContextAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

export function buildComposerFileContextPrompt(
  userPrompt: string,
  files: ComposerFileContextEntry[]
): string {
  if (files.length === 0) return userPrompt
  const fileBlocks = files.map((file) => {
    const truncated = file.truncated ? ' truncated="true"' : ''
    return [
      `<workspace_file path="${escapeFileContextAttribute(file.relativePath)}"${truncated}>`,
      file.content,
      '</workspace_file>'
    ].join('\n')
  })

  return [
    'The user referenced these workspace files. Use them as context for the request.',
    '',
    ...fileBlocks,
    '',
    'User request:',
    userPrompt.trim() || 'Please review the referenced workspace file(s).'
  ].join('\n')
}
