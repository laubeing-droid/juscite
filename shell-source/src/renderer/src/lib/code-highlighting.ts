import type { ThemeRegistration } from 'shiki'
import langBash from '@shikijs/langs/bash'
import langC from '@shikijs/langs/c'
import langCpp from '@shikijs/langs/cpp'
import langCsharp from '@shikijs/langs/csharp'
import langCss from '@shikijs/langs/css'
import langDiff from '@shikijs/langs/diff'
import langDockerfile from '@shikijs/langs/dockerfile'
import langGo from '@shikijs/langs/go'
import langHtml from '@shikijs/langs/html'
import langJava from '@shikijs/langs/java'
import langJavaScript from '@shikijs/langs/javascript'
import langJson from '@shikijs/langs/json'
import langJsonc from '@shikijs/langs/jsonc'
import langJsx from '@shikijs/langs/jsx'
import langKotlin from '@shikijs/langs/kotlin'
import langLua from '@shikijs/langs/lua'
import langMakefile from '@shikijs/langs/makefile'
import langMarkdown from '@shikijs/langs/markdown'
import langPhp from '@shikijs/langs/php'
import langPython from '@shikijs/langs/python'
import langRuby from '@shikijs/langs/ruby'
import langRust from '@shikijs/langs/rust'
import langScss from '@shikijs/langs/scss'
import langShellscript from '@shikijs/langs/shellscript'
import langSql from '@shikijs/langs/sql'
import langSwift from '@shikijs/langs/swift'
import langToml from '@shikijs/langs/toml'
import langTypescript from '@shikijs/langs/typescript'
import langTsx from '@shikijs/langs/tsx'
import langVue from '@shikijs/langs/vue'
import langXml from '@shikijs/langs/xml'
import langYaml from '@shikijs/langs/yaml'
import themeGithubLight from '@shikijs/themes/github-light'
import { createHighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'

const CODEX_CODE_THEME = {
  name: 'codex', displayName: 'Codex', type: 'dark', fg: '#ffffff', bg: '#181818',
  colors: {
    'editor.background': '#181818', 'editor.foreground': '#ffffff', 'editor.selectionBackground': '#339cff44',
    'editor.inactiveSelectionBackground': '#339cff22', 'editor.lineHighlightBackground': '#ffffff08', 'editorCursor.foreground': '#ffffff',
    'editorGutter.addedBackground': '#40c977', 'editorGutter.deletedBackground': '#fa423e', 'editorGutter.modifiedBackground': '#339cff',
    'diffEditor.insertedTextBackground': '#40c97724', 'diffEditor.removedTextBackground': '#fa423e24',
    'terminal.ansiGreen': '#40c977', 'terminal.ansiRed': '#fa423e', 'terminal.ansiBlue': '#339cff', 'terminal.ansiMagenta': '#ad7bf9'
  },
  settings: [
    { settings: { foreground: '#ffffff', background: '#181818' } },
    { scope: ['comment', 'punctuation.definition.comment', 'string.comment'], settings: { foreground: '#858585', fontStyle: 'italic' } },
    { scope: ['keyword', 'storage', 'storage.type', 'storage.modifier'], settings: { foreground: '#fa423e' } },
    { scope: ['string', 'punctuation.definition.string'], settings: { foreground: '#40c977' } },
    { scope: ['constant', 'constant.numeric', 'variable.language', 'support.constant'], settings: { foreground: '#7bbcff' } },
    { scope: ['entity.name.function', 'support.function', 'meta.function-call', 'entity.name.type', 'entity.other.inherited-class'], settings: { foreground: '#ad7bf9' } },
    { scope: ['variable.parameter', 'variable.other', 'meta.property-name', 'support.type.property-name'], settings: { foreground: '#c7c7c7' } },
    { scope: ['entity.name.tag', 'entity.other.attribute-name'], settings: { foreground: '#339cff' } },
    { scope: ['punctuation', 'meta.brace'], settings: { foreground: '#c7c7c7' } },
    { scope: ['markup.inserted', 'meta.diff.header.to-file', 'punctuation.definition.inserted'], settings: { foreground: '#40c977', background: '#173222' } },
    { scope: ['markup.deleted', 'meta.diff.header.from-file', 'punctuation.definition.deleted'], settings: { foreground: '#fa423e', background: '#351b1b' } },
    { scope: ['markup.changed', 'punctuation.definition.changed', 'meta.diff.range'], settings: { foreground: '#339cff' } }
  ]
} satisfies ThemeRegistration

const SHIKI_THEMES = { light: 'github-light', dark: 'codex' } as const
const LANGUAGE_ALIASES: Record<string, string> = { csharp: 'cs', docker: 'dockerfile', javascriptreact: 'jsx', plaintext: '', shellscript: 'shell', text: '', typescriptreact: 'tsx' }
const FILE_NAME_LANGUAGES: Record<string, string> = { dockerfile: 'dockerfile', makefile: 'makefile' }
const FILE_EXTENSION_LANGUAGES: Record<string, string> = {
  bash: 'bash', c: 'c', cc: 'cpp', cjs: 'js', cpp: 'cpp', cs: 'cs', css: 'css', diff: 'diff', go: 'go', h: 'c', hpp: 'cpp', html: 'html',
  java: 'java', js: 'js', json: 'json', jsonc: 'jsonc', jsx: 'jsx', kt: 'kotlin', kts: 'kotlin', lua: 'lua', md: 'md', mjs: 'js', patch: 'diff',
  php: 'php', py: 'python', rb: 'ruby', rs: 'rust', scss: 'scss', sh: 'shell', sql: 'sql', swift: 'swift', toml: 'toml', ts: 'ts', tsx: 'tsx', vue: 'vue', xml: 'xml', yaml: 'yaml', yml: 'yaml', zsh: 'shell'
}
const DOWNLOAD_EXTENSIONS: Record<string, string> = {
  bash: 'sh', c: 'c', cpp: 'cpp', cs: 'cs', css: 'css', diff: 'diff', dockerfile: 'dockerfile', go: 'go', html: 'html', java: 'java', js: 'js',
  json: 'json', jsx: 'jsx', md: 'md', php: 'php', py: 'py', python: 'py', rb: 'rb', rs: 'rs', rust: 'rs', sh: 'sh', shell: 'sh', sql: 'sql',
  swift: 'swift', ts: 'ts', tsx: 'tsx', txt: 'txt', typescript: 'ts', xml: 'xml', yaml: 'yml', yml: 'yml'
}
const LANG_GRAMMARS: Record<string, unknown> = {
  bash: langBash, c: langC, cpp: langCpp, cs: langCsharp, css: langCss, diff: langDiff, dockerfile: langDockerfile, go: langGo,
  html: langHtml, java: langJava, js: langJavaScript, json: langJson, jsonc: langJsonc, jsx: langJsx, kotlin: langKotlin, lua: langLua,
  makefile: langMakefile, markdown: langMarkdown, php: langPhp, python: langPython, ruby: langRuby, rust: langRust, scss: langScss,
  shell: langShellscript, sql: langSql, swift: langSwift, toml: langToml, ts: langTypescript, tsx: langTsx, vue: langVue, xml: langXml, yaml: langYaml
}

const MAX_HIGHLIGHT_CHARS = 250_000
export const MAX_HIGHLIGHT_CACHE_ENTRIES = 120

type ShikiHighlighter = Awaited<ReturnType<typeof createHighlighterCore>>
let shikiPromise: Promise<ShikiHighlighter> | null = null
const highlightCache = new Map<string, string>()
const inflightHighlights = new Map<string, Promise<string>>()

const highlightCacheKey = (code: string, language: string): string => `${normalizeCodeLanguage(language) || 'plain'}\u0000${code}`
function readHighlightCache(cacheKey: string): string | undefined {
  const cached = highlightCache.get(cacheKey)
  if (cached === undefined) return undefined
  highlightCache.delete(cacheKey); highlightCache.set(cacheKey, cached)
  return cached
}
function writeHighlightCache(cacheKey: string, html: string): void {
  highlightCache.delete(cacheKey); highlightCache.set(cacheKey, html)
  while (highlightCache.size > MAX_HIGHLIGHT_CACHE_ENTRIES) {
    const oldest = highlightCache.keys().next().value
    if (!oldest) break
    highlightCache.delete(oldest)
  }
}

export const clearHighlightCodeCache = (): void => { highlightCache.clear(); inflightHighlights.clear() }
export const highlightCodeCacheSize = (): number => highlightCache.size
export const hasCachedHighlightCode = (code: string, language: string): boolean => highlightCache.has(highlightCacheKey(code, language))

function loadShiki(): Promise<ShikiHighlighter> {
  shikiPromise ??= createHighlighterCore({ themes: [themeGithubLight, CODEX_CODE_THEME], langs: Object.values(LANG_GRAMMARS) as never[], engine: createJavaScriptRegexEngine({ forgiving: true }) })
  return shikiPromise
}

const escapeHtml = (t: string): string => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
export const renderFallbackCodeHtml = (code: string): string =>
  `<pre class="shiki shiki-themes"><code>${code.split('\n').map((l) => `<span class="line">${l ? escapeHtml(l) : ' '}</span>`).join('')}</code></pre>`

export function normalizeCodeLanguage(language: string): string { const r = language.trim().toLowerCase(); return LANGUAGE_ALIASES[r] ?? r }
export function extensionForLanguage(language: string): string { const n = normalizeCodeLanguage(language); return n ? (DOWNLOAD_EXTENSIONS[n] ?? n) : 'txt' }
export function languageFromFilePath(path: string): string {
  const fileName = path.split(/[/\\]/).filter(Boolean).pop()?.toLowerCase() ?? ''
  return FILE_NAME_LANGUAGES[fileName] ?? FILE_EXTENSION_LANGUAGES[fileName.includes('.') ? fileName.split('.').pop() ?? '' : ''] ?? ''
}

export async function highlightCodeHtml(code: string, language: string): Promise<string> {
  const normalized = normalizeCodeLanguage(language), cacheKey = highlightCacheKey(code, normalized)
  const cached = readHighlightCache(cacheKey)
  if (cached !== undefined) return cached
  const inflight = inflightHighlights.get(cacheKey)
  if (inflight) return inflight

  const task = (async () => {
    if (!normalized || !LANG_GRAMMARS[normalized] || code.length > MAX_HIGHLIGHT_CHARS) {
      const fb = renderFallbackCodeHtml(code); writeHighlightCache(cacheKey, fb); return fb
    }
    try {
      const html = (await loadShiki()).codeToHtml(code, { lang: normalized, themes: SHIKI_THEMES })
      writeHighlightCache(cacheKey, html); return html
    } catch {
      const fb = renderFallbackCodeHtml(code); writeHighlightCache(cacheKey, fb); return fb
    }
  })()

  inflightHighlights.set(cacheKey, task)
  try { return await task } finally { inflightHighlights.delete(cacheKey) }
}
