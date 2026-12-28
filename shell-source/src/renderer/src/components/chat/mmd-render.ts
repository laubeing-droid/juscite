import type { MermaidConfig } from '@streamdown/mermaid'
import { uiFontStack } from '../../lib/platform-fonts'

const MIN_DIAGRAM_WIDTH = 240
const MAX_DIAGRAM_WIDTH = 2400
const DEFAULT_FONT_SIZE = 15
const MIN_FONT_SIZE = 12
const LIGHT_TEXT_WEIGHT = 40
const HEAVY_TEXT_WEIGHT = 520
const MERMAID_SVG_CACHE_MAX = 24

const MERMAID_DIRECTIVE_WORDS =
  /\b(?:flowchart|graph|sequenceDiagram|classDiagram|classDiagram-v2|stateDiagram|stateDiagram-v2|erDiagram|journey|gantt|pie|quadrantChart|requirementDiagram|gitGraph|mindmap|timeline|zenuml|sankey-beta|xychart-beta|block-beta|packet-beta|kanban|architecture-beta|subgraph|end|direction|LR|RL|TB|BT|TD|click|linkStyle|style|classDef|accTitle|accDescr)\b/g
const VIEWBOX_REGEX = /<svg\b[^>]*\bviewBox=(['"])([^'"]+)\1/i
const FOREIGN_OBJECT_REGEX = /<foreignObject\b([^>]*)>/g

export type DiagramTheme = 'light' | 'dark'
export type MermaidRenderResult = { svg: string; width: number }

let mermaidRenderQueue: Promise<void> = Promise.resolve()
const mermaidSvgCache = new Map<string, MermaidRenderResult>()

function mermaidCacheKey(source: string, theme: DiagramTheme): string {
  return `${theme}:${source}`
}

export function getCachedMermaid(source: string, theme: DiagramTheme): MermaidRenderResult | undefined {
  return mermaidSvgCache.get(mermaidCacheKey(source, theme))
}

export function cacheMermaidResult(source: string, theme: DiagramTheme, result: MermaidRenderResult): void {
  mermaidSvgCache.set(mermaidCacheKey(source, theme), result)
  if (mermaidSvgCache.size > MERMAID_SVG_CACHE_MAX) {
    const oldestKey = mermaidSvgCache.keys().next().value
    if (oldestKey !== undefined) mermaidSvgCache.delete(oldestKey)
  }
}

function enqueueMermaidRender<T>(job: () => Promise<T>): Promise<T> {
  const result = mermaidRenderQueue.then(job, job)
  mermaidRenderQueue = result.then(
    () => undefined,
    () => undefined
  )
  return result
}

export function diagramWidthFromSvg(svg: string): number {
  const viewBox = svg.match(VIEWBOX_REGEX)?.[2]?.trim().split(/[\s,]+/).map(Number)
  const width = viewBox?.length === 4 ? viewBox[2] : Number.NaN
  if (!Number.isFinite(width) || width <= 0) return MIN_DIAGRAM_WIDTH
  return Math.max(MIN_DIAGRAM_WIDTH, Math.min(MAX_DIAGRAM_WIDTH, width))
}

export function ensureMermaidLabelVisibility(svg: string): string {
  return svg.replace(FOREIGN_OBJECT_REGEX, (tag, attributes: string) => {
    if (/\boverflow\s*=/.test(attributes)) {
      return tag.replace(/\boverflow\s*=\s*(['"])[^'"]*\1/, 'overflow="visible"')
    }
    return `<foreignObject overflow="visible"${attributes}>`
  })
}

export function expandSvgViewBox(svg: string): string {
  const match = svg.match(VIEWBOX_REGEX)
  if (!match) return svg
  const numbers = match[2].trim().split(/[\s,]+/).map(Number)
  if (numbers.length !== 4 || !numbers.every(Number.isFinite) || numbers[2] <= 0 || numbers[3] <= 0) {
    return svg
  }
  const [x, y, width, height] = numbers
  const padX = Math.max(20, Math.round(width * 0.05))
  const padY = Math.max(20, Math.round(height * 0.05))
  const value = `${x - padX} ${y - padY} ${width + padX * 2} ${height + padY * 2}`
  return svg.replace(`${match[1]}${match[2]}${match[1]}`, `${match[1]}${value}${match[1]}`)
}

export function estimateLabelChars(source: string): number {
  const text = source
    .replace(/^\s*---[\s\S]*?---\s*/u, '')
    .replace(/%%[^\n]*/g, ' ')
    .replace(MERMAID_DIRECTIVE_WORDS, ' ')
    .replace(/\[|\]/g, ' ')
    .replace(/[{}()<>|:;#~"'`&!+*\\=\-,.]/g, ' ')
    .replace(/\s+/g, '')
  let weight = 0
  for (const ch of text) {
    if (/[⺀-鿿豈-﫿]/u.test(ch)) weight += 1
    else if (/[a-zA-Z0-9]/.test(ch)) weight += 0.5
    else weight += 0.2
  }
  return weight
}

export function adaptiveFontSize(source: string): number {
  const weight = estimateLabelChars(source)
  if (weight <= LIGHT_TEXT_WEIGHT) return DEFAULT_FONT_SIZE
  if (weight >= HEAVY_TEXT_WEIGHT) return MIN_FONT_SIZE
  const t = (weight - LIGHT_TEXT_WEIGHT) / (HEAVY_TEXT_WEIGHT - LIGHT_TEXT_WEIGHT)
  return Math.round((DEFAULT_FONT_SIZE - (DEFAULT_FONT_SIZE - MIN_FONT_SIZE) * t) * 10) / 10
}

function repairMermaidSource(source: string): string {
  const lines = source.split('\n')
  let firstIdx = 0
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim()
    if (trimmed === '' || trimmed.startsWith('---') || trimmed.startsWith('%%') || trimmed.startsWith('//')) continue
    firstIdx = i
    break
  }
  const first = lines[firstIdx]?.trim() ?? ''
  if (/^(?:TD|LR|TB|BT|RL)$/.test(first)) lines[firstIdx] = `flowchart ${first}`

  const repaired = lines
    .map((line) => {
      const match = line.match(/^(\s*subgraph\s+)(.+?)(\s*)$/)
      if (!match) return line
      const [, prefix, rawLabel, suffix] = match
      const label = rawLabel.trim()
      if (/^[A-Za-z0-9_-]+$/.test(label) || /^[["']/.test(label) || /[\]"']$/.test(label)) return line
      const safeId = label.replace(/[^\w一-龥]/g, '_').replace(/^_+|_+$/g, '') || 's'
      return `${prefix}${safeId}["${label}"]${suffix}`
    })
    .join('\n')
  return repaired === source ? source : repaired
}

function mermaidThemeVariables(dark: boolean, fontSize: number): Record<string, string> {
  if (dark) {
    return {
      background: '#17181c',
      primaryColor: '#24262b',
      primaryTextColor: '#f5f5f7',
      primaryBorderColor: '#555a65',
      secondaryColor: '#1e2938',
      tertiaryColor: '#202226',
      lineColor: '#8993a4',
      textColor: '#f5f5f7',
      edgeLabelBackground: '#17181c',
      clusterBkg: '#202226',
      clusterBorder: '#454a54',
      fontSize: `${fontSize}px`
    }
  }
  return {
    background: '#ffffff',
    primaryColor: '#f7f9fc',
    primaryTextColor: '#1d1d1f',
    primaryBorderColor: '#c8d0dc',
    secondaryColor: '#edf4ff',
    tertiaryColor: '#f7f8fa',
    lineColor: '#778397',
    textColor: '#1d1d1f',
    edgeLabelBackground: '#ffffff',
    clusterBkg: '#f7f8fa',
    clusterBorder: '#d8dde6',
    fontSize: `${fontSize}px`
  }
}

function mermaidConfig(theme: DiagramTheme, fontSize: number = DEFAULT_FONT_SIZE): MermaidConfig {
  const spacing = fontSize / DEFAULT_FONT_SIZE
  return {
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme: 'base',
    fontFamily: uiFontStack(),
    themeVariables: mermaidThemeVariables(theme === 'dark', fontSize),
    flowchart: {
      curve: 'linear',
      htmlLabels: true,
      nodeSpacing: Math.round(42 * spacing),
      rankSpacing: Math.round(54 * spacing),
      useMaxWidth: false
    },
    sequence: {
      useMaxWidth: false,
      actorMargin: 64,
      messageMargin: 42,
      diagramMarginX: 24,
      diagramMarginY: 24
    }
  }
}

export async function renderMermaid(
  source: string,
  theme: DiagramTheme,
  id: string
): Promise<{ svg: string; width: number; repaired?: boolean }> {
  return enqueueMermaidRender(async () => {
    const { createMermaidPlugin } = await import('@streamdown/mermaid')
    const plugin = createMermaidPlugin({ config: mermaidConfig(theme, adaptiveFontSize(source)) })
    try {
      const result = await plugin.getMermaid().render(id, source)
      const svg = expandSvgViewBox(ensureMermaidLabelVisibility(result.svg))
      return { svg, width: diagramWidthFromSvg(svg) }
    } catch (originalError) {
      const repaired = repairMermaidSource(source)
      if (repaired !== source) {
        const result = await plugin.getMermaid().render(`${id}-r`, repaired).catch(() => {
          throw originalError
        })
        const svg = expandSvgViewBox(ensureMermaidLabelVisibility(result.svg))
        return { svg, width: diagramWidthFromSvg(svg), repaired: true }
      }
      throw originalError
    }
  })
}

export function downloadSvg(svg: string): void {
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'Juscite-flowchart.svg'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}
