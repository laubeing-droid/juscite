import type { ThemeRegistration } from 'shiki'
// 精简面（前端瘦身 §3.4）：不再 import('shiki') 全语言主入口（200+ 语种全进安装包），
// 只引本产品实际会出现的语种（见下方 LANG_GRAMMARS，与 FILE_EXTENSION_LANGUAGES 同表）；
// 引擎用 JavaScript 正则（forgiving），wasm 608KB 随之出包。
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
  name: 'codex',
  displayName: 'Codex',
  type: 'dark',
  fg: '#ffffff',
  bg: '#181818',
  colors: {
    'editor.background': '#181818',
    'editor.foreground': '#ffffff',
    'editor.selectionBackground': '#339cff44',
    'editor.inactiveSelectionBackground': '#339cff22',
    'editor.lineHighlightBackground': '#ffffff08',
    'editorCursor.foreground': '#ffffff',
    'editorGutter.addedBackground': '#40c977',
    'editorGutter.deletedBackground': '#fa423e',
    'editorGutter.modifiedBackground': '#339cff',
    'diffEditor.insertedTextBackground': '#40c97724',
    'diffEditor.removedTextBackground': '#fa423e24',
    'terminal.ansiGreen': '#40c977',
    'terminal.ansiRed': '#fa423e',
    'terminal.ansiBlue': '#339cff',
    'terminal.ansiMagenta': '#ad7bf9'
  },
  settings: [
    {
      settings: {
        foreground: '#ffffff',
        background: '#181818'
      }
    },
    {
      scope: ['comment', 'punctuation.definition.comment', 'string.comment'],
      settings: {
        foreground: '#858585',
        fontStyle: 'italic'
      }
    },
    {
      scope: ['keyword', 'storage', 'storage.type', 'storage.modifier'],
      settings: {
        foreground: '#fa423e'
      }
    },
    {
      scope: ['string', 'punctuation.definition.string'],
      settings: {
        foreground: '#40c977'
      }
    },
    {
      scope: ['constant', 'constant.numeric', 'variable.language', 'support.constant'],
      settings: {
        foreground: '#7bbcff'
      }
    },
    {
      scope: [
        'entity.name.function',
        'support.function',
        'meta.function-call',
        'entity.name.type',
        'entity.other.inherited-class'
      ],
      settings: {
        foreground: '#ad7bf9'
      }
    },
    {
      scope: ['variable.parameter', 'variable.other', 'meta.property-name', 'support.type.property-name'],
      settings: {
        foreground: '#c7c7c7'
      }
    },
    {
      scope: ['entity.name.tag', 'entity.other.attribute-name'],
      settings: {
        foreground: '#339cff'
      }
    },
    {
      scope: ['punctuation', 'meta.brace'],
      settings: {
        foreground: '#c7c7c7'
      }
    },
    {
      scope: ['markup.inserted', 'meta.diff.header.to-file', 'punctuation.definition.inserted'],
      settings: {
        foreground: '#40c977',
        background: '#173222'
      }
    },
    {
      scope: ['markup.deleted', 'meta.diff.header.from-file', 'punctuation.definition.deleted'],
      settings: {
        foreground: '#fa423e',
        background: '#351b1b'
      }
    },
    {
      scope: ['markup.changed', 'punctuation.definition.changed', 'meta.diff.range'],
      settings: {
        foreground: '#339cff'
      }
    }
  ]
} satisfies ThemeRegistration

const SHIKI_THEMES = {
  light: 'github-light',
  dark: 'codex'
} as const

const LANGUAGE_ALIASES: Record<string, string> = {
  csharp: 'cs',
  docker: 'dockerfile',
  javascriptreact: 'jsx',
  plaintext: '',
  shellscript: 'shell',
  text: '',
  typescriptreact: 'tsx'
}

const FILE_EXTENSION_LANGUAGES: Record<string, string> = {
  bash: 'bash',
  c: 'c',
  cc: 'cpp',
  cjs: 'js',
  cpp: 'cpp',
  cs: 'cs',
  css: 'css',
  diff: 'diff',
  go: 'go',
  h: 'c',
  hpp: 'cpp',
  html: 'html',
  java: 'java',
  js: 'js',
  json: 'json',
  jsonc: 'jsonc',
  jsx: 'jsx',
  kt: 'kotlin',
  kts: 'kotlin',
  lua: 'lua',
  md: 'md',
  mjs: 'js',
  patch: 'diff',
  php: 'php',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  scss: 'scss',
  sh: 'shell',
  sql: 'sql',
  swift: 'swift',
  toml: 'toml',
  ts: 'ts',
  tsx: 'tsx',
  vue: 'vue',
  xml: 'xml',
  yaml: 'yaml',
  yml: 'yaml',
  zsh: 'shell'
}

const FILE_NAME_LANGUAGES: Record<string, string> = {
  dockerfile: 'dockerfile',
  makefile: 'makefile'
}

const DOWNLOAD_EXTENSIONS: Record<string, string> = {
  bash: 'sh',
  c: 'c',
  cpp: 'cpp',
  cs: 'cs',
  css: 'css',
  diff: 'diff',
  dockerfile: 'dockerfile',
  go: 'go',
  html: 'html',
  java: 'java',
  js: 'js',
  json: 'json',
  jsx: 'jsx',
  md: 'md',
  php: 'php',
  py: 'py',
  python: 'py',
  rb: 'rb',
  rs: 'rs',
  rust: 'rs',
  sh: 'sh',
  shell: 'sh',
  sql: 'sql',
  swift: 'swift',
  ts: 'ts',
  tsx: 'tsx',
  txt: 'txt',
  typescript: 'ts',
  xml: 'xml',
  yaml: 'yml',
  yml: 'yml'
}

const MAX_HIGHLIGHT_CHARS = 250_000
export const MAX_HIGHLIGHT_CACHE_ENTRIES = 120

// 语种→语法注册表：键＝normalizeCodeLanguage 的输出值。表外语种走纯文本兜底（行为
// 与旧版超长兜底一致，如实不假成功）。
const LANG_GRAMMARS: Record<string, unknown> = {
  bash: langBash,
  c: langC,
  cpp: langCpp,
  cs: langCsharp,
  css: langCss,
  diff: langDiff,
  dockerfile: langDockerfile,
  go: langGo,
  html: langHtml,
  java: langJava,
  js: langJavaScript,
  json: langJson,
  jsonc: langJsonc,
  jsx: langJsx,
  kotlin: langKotlin,
  lua: langLua,
  makefile: langMakefile,
  markdown: langMarkdown,
  php: langPhp,
  python: langPython,
  ruby: langRuby,
  rust: langRust,
  scss: langScss,
  shell: langShellscript,
  sql: langSql,
  swift: langSwift,
  toml: langToml,
  ts: langTypescript,
  tsx: langTsx,
  vue: langVue,
  xml: langXml,
  yaml: langYaml
}

type ShikiHighlighter = Awaited<ReturnType<typeof createHighlighterCore>>
let shikiPromise: Promise<ShikiHighlighter> | null = null
const highlightCache = new Map<string, string>()
const inflightHighlights = new Map<string, Promise<string>>()

function highlightCacheKey(code: string, language: string): string {
  const normalized = normalizeCodeLanguage(language)
  return `${normalized || 'plain'}\u0000${code}`
}

function readHighlightCache(cacheKey: string): string | undefined {
  const cached = highlightCache.get(cacheKey)
  if (cached === undefined) return undefined
  highlightCache.delete(cacheKey)
  highlightCache.set(cacheKey, cached)
  return cached
}

function writeHighlightCache(cacheKey: string, html: string): void {
  highlightCache.delete(cacheKey)
  highlightCache.set(cacheKey, html)
  while (highlightCache.size > MAX_HIGHLIGHT_CACHE_ENTRIES) {
    const oldestKey = highlightCache.keys().next().value
    if (!oldestKey) break
    highlightCache.delete(oldestKey)
  }
}

export function clearHighlightCodeCache(): void {
  highlightCache.clear()
  inflightHighlights.clear()
}

export function highlightCodeCacheSize(): number {
  return highlightCache.size
}

export function hasCachedHighlightCode(code: string, language: string): boolean {
  return highlightCache.has(highlightCacheKey(code, language))
}

function loadShiki(): Promise<ShikiHighlighter> {
  shikiPromise ??= createHighlighterCore({
    themes: [themeGithubLight, CODEX_CODE_THEME],
    langs: Object.values(LANG_GRAMMARS) as never[],
    engine: createJavaScriptRegexEngine({ forgiving: true })
  })
  return shikiPromise
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function renderFallbackCodeHtml(code: string): string {
  const lines = code.split('\n')
  return `<pre class="shiki shiki-themes"><code>${lines
    .map((line) => `<span class="line">${line ? escapeHtml(line) : ' '}</span>`)
    .join('')}</code></pre>`
}

export function normalizeCodeLanguage(language: string): string {
  const raw = language.trim().toLowerCase()
  return LANGUAGE_ALIASES[raw] ?? raw
}

export function extensionForLanguage(language: string): string {
  const normalized = normalizeCodeLanguage(language)
  if (!normalized) return 'txt'
  return DOWNLOAD_EXTENSIONS[normalized] ?? normalized
}

export function languageFromFilePath(path: string): string {
  const fileName = path.split(/[/\\]/).filter(Boolean).pop()?.toLowerCase() ?? ''
  const byName = FILE_NAME_LANGUAGES[fileName]
  if (byName) return byName

  const extension = fileName.includes('.') ? fileName.split('.').pop() ?? '' : ''
  return FILE_EXTENSION_LANGUAGES[extension] ?? ''
}

export async function highlightCodeHtml(code: string, language: string): Promise<string> {
  const normalized = normalizeCodeLanguage(language)
  const cacheKey = highlightCacheKey(code, normalized)
  const cached = readHighlightCache(cacheKey)
  if (cached !== undefined) return cached

  const inflight = inflightHighlights.get(cacheKey)
  if (inflight) return inflight

  const task = (async () => {
    // 表外语种直接纯文本兜底（不再全量加载语法），超长代码照旧兜底
    if (!normalized || !LANG_GRAMMARS[normalized] || code.length > MAX_HIGHLIGHT_CHARS) {
      const fallback = renderFallbackCodeHtml(code)
      writeHighlightCache(cacheKey, fallback)
      return fallback
    }

    try {
      const highlighter = await loadShiki()
      const html = highlighter.codeToHtml(code, {
        lang: normalized,
        themes: SHIKI_THEMES
      })
      writeHighlightCache(cacheKey, html)
      return html
    } catch {
      const fallback = renderFallbackCodeHtml(code)
      writeHighlightCache(cacheKey, fallback)
      return fallback
    }
  })()

  inflightHighlights.set(cacheKey, task)
  try {
    return await task
  } finally {
    inflightHighlights.delete(cacheKey)
  }
}
