/** Deterministic layout & SVG/MMD/Drawio/VSDX/HTML/ZIP renderers for @juscite/dsh-cases viz. */
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { layoutTimelineScene } from './timeline.js'
import { sceneSvg, sceneDrawio } from './scene.js'

let cachedDagre = null
function getDagre() {
  if (!cachedDagre) {
    const req = createRequire(import.meta.url)
    try { cachedDagre = req('@dagrejs/dagre') }
    catch { cachedDagre = createRequire(new URL('../../../../runtime/package.json', import.meta.url))('@dagrejs/dagre') }
  }
  return cachedDagre
}

export function vizError(message, status = 400) {
  const error = new Error(message)
  error.vizStatus = status
  return error
}

export const LIMITS = {
  title: 80, eventTitle: 60, note: 200, label: 40, id: 40, branchLabel: 20,
  events: 100, entities: 60, relations: 200, steps: 60, branches: 4,
}
export const DEFAULT_FORMATS = ['svg', 'html', 'drawio', 'vsdx', 'mmd']
export const FORMATS = [...DEFAULT_FORMATS, 'pptx', 'trace']
export const FORMAT_EXT = { svg: '.svg', html: '.html', drawio: '.drawio', vsdx: '.vsdx', mmd: '.mmd', pptx: '.pptx', trace: '.trace.md' }
export const ENTITY_KINDS = { person: '当事人', org: '机构', property: '财产', event: '事件', place: '场所', other: '其他' }
export const STEP_KINDS = ['start', 'process', 'decision', 'end']

export const PALETTE = {
  ink: '#1F2933', muted: '#64707D', line: '#94A0AC',
  person: ['#3D6FB4', '#2B5A94'], org: ['#2E9966', '#237A50'],
  property: ['#C08A2D', '#96690F'], event: ['#7A5FB5', '#61488F'],
  place: ['#B0566E', '#8E4257'], other: ['#8A94A0', '#6E7883'],
  branchBg: '#F2F5F8',
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export const diagramHash = (canonical) => createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 8)

export function resolveArtifactsDir() {
  if (typeof process.env.JUSCITE_VIZ_DIR === 'string' && process.env.JUSCITE_VIZ_DIR !== '') return process.env.JUSCITE_VIZ_DIR
  return join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'data', 'juscite-viz', 'artifacts')
}

const charWidth = (ch, fontSize) => (ch.codePointAt(0) > 127 || /[MW@#%&]/.test(ch) ? fontSize : fontSize * 0.72)
function estWidth(text, fontSize) {
  let w = 0
  for (const ch of text) w += charWidth(ch, fontSize)
  return Math.ceil(w)
}
function wrapText(text, size, width) {
  const lines = []; let line = ''
  for (const ch of text) {
    if (ch === '\n' || (line && estWidth(line + ch, size) > width)) { lines.push(line); line = '' }
    if (ch !== '\n') line += ch
  }
  if (line || !lines.length) lines.push(line)
  return lines
}
const overlap = (a, b, gap = 10) => a.x + a.w + gap > b.x && b.x + b.w + gap > a.x && a.y + a.h + gap > b.y && b.y + b.h + gap > a.y
const xmlEsc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
const htmlEsc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const num1 = (v) => (Math.round(v * 10) / 10).toFixed(1)
export const evidenceIndexes = (edge) => (edge.evidence ?? []).map((_, index) => index).join(',')

export const layoutTimeline = (input) => layoutTimelineScene(input)

export function layoutRelationGraph(input) {
  const entities = [...input.entities].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const labelFs = 15, bigFs = 22
  const nodes = entities.map((e, i) => {
    const w = Math.min(320, Math.max(96, estWidth(e.label, labelFs) + 24))
    const lines = wrapText(e.label, labelFs, w - 24)
    return { ...e, w, h: Math.max(44, lines.length * 20 + 20), lines, i }
  })
  const maxW = Math.max(...nodes.map((n) => n.w)), maxH = Math.max(...nodes.map((n) => n.h))
  let radius = Math.max(180, nodes.length * 14)
  const position = () => nodes.forEach((n) => {
    const angle = -Math.PI / 2 + (n.i * 2 * Math.PI) / nodes.length
    n.cx = radius * Math.cos(angle); n.cy = radius * Math.sin(angle); n.x = n.cx - n.w / 2; n.y = n.cy - n.h / 2
  })
  position()
  while (nodes.some((n, i) => nodes.slice(i + 1).some((o) => overlap(n, o, 24)))) { radius *= 1.08; position() }
  let width = Math.max(1040, radius * 2 + maxW + 120)
  const height = Math.max(780, radius * 2 + maxH + 180), cx = width / 2, cy = (height + 60) / 2
  for (const n of nodes) { n.cx += cx; n.cy += cy; n.x += cx; n.y += cy }
  const idToNode = new Map(nodes.map((n) => [n.id, n])), occupied = [...nodes], baseWidth = width
  let railX = baseWidth + 24, railY = 110, railWidth = 0
  const edges = input.relations.map((r, i) => {
    const a = idToNode.get(r.source), b = idToNode.get(r.target), dx = b.cx - a.cx, dy = b.cy - a.cy, length = Math.hypot(dx, dy)
    const lines = wrapText(r.label, 13, 200), w = Math.max(24, ...lines.map((l) => estWidth(l, 13) + 12)), h = lines.length * 18 + 8
    let box, anchorX = (a.cx + b.cx) / 2, anchorY = (a.cy + b.cy) / 2, leader = false
    if (r.label) search: for (const offset of [0, 24, -24, 48, -48, 80, -80, 120, -120, 180, -180, 260, -260]) for (const part of [.5, .35, .65, .2, .8]) {
      const px = a.cx + dx * part, py = a.cy + dy * part
      const cand = { x: px - (dy / length) * offset - w / 2, y: py + (dx / length) * offset - h / 2, w, h }
      if (cand.x < 20 || cand.y < 94 || cand.x + w > baseWidth - 20 || cand.y + h > height - 20 || occupied.some((o) => overlap(cand, o))) continue
      box = cand; anchorX = px; anchorY = py; leader = offset !== 0; break search
    }
    if (r.label && !box) {
      if (railY + h > height - 30) { railX += railWidth + 24; railY = 110; railWidth = 0 }
      box = { x: railX, y: railY, w, h }; railY += h + 14; railWidth = Math.max(railWidth, w)
      width = Math.max(width, railX + w + 30); leader = true
    }
    if (box) occupied.push(box)
    return { id: `r${i}`, ...r, a, b, lines, labelBox: box, mx: box ? box.x + w / 2 : anchorX, my: box ? box.y + h / 2 : anchorY, anchorX, anchorY, leader }
  })
  return { kind: 'relation_graph', title: input.title, width, height, titleFontSize: bigFs, titleLines: wrapText(input.title, bigFs, width - 120), nodes, edges, counts: { entities: nodes.length, relations: edges.length } }
}

export function layoutFlowchart(input) {
  if (input.edges) return layoutDirectedFlow(input)
  const rowHOf = (s) => (s.kind === 'decision' || s.note !== '' ? 88 : 64)
  const shapeW = Math.min(420, Math.max(220, Math.max(...input.steps.map((s) => Math.max(estWidth(s.title, 16), estWidth(s.note, 13)))) + 56))
  const laneCount = Math.max(0, ...input.steps.map((s) => s.branches.length))
  const laneW = laneCount === 0 ? 0 : Math.min(300, Math.max(150, Math.max(...input.steps.flatMap((s) => s.branches.map((b) => Math.max(estWidth(b.label, 13), estWidth(b.title, 13))))) + 32))
  const width = 60 + shapeW + (laneCount === 0 ? 60 : 70 + laneCount * laneW) + 60
  const height = 120 + input.steps.reduce((sum, s) => sum + rowHOf(s), 0) + 50
  let y = 120
  const nodes = input.steps.map((s, i) => {
    const h = rowHOf(s)
    const node = { id: s.id, title: s.title, note: s.note, kind: s.kind, i, x: 60, y, w: s.kind === 'decision' ? shapeW + 40 : shapeW, h, cx: 60 + shapeW / 2, cy: y + h / 2 }
    y += h
    return node
  })
  const branches = nodes.flatMap((step) => input.steps[step.i].branches.map((b, k) => ({
    step: step.id, stepIndex: step.i, label: b.label, title: b.title, note: b.note, lane: k,
    x: 60 + shapeW + 70 + k * laneW, y: step.y + (step.h - 44) / 2, w: laneW - 12, h: 44,
  })))
  return { kind: 'flowchart', title: input.title, width, height, titleFontSize: 22, nodes, branches, laneCount, counts: { steps: nodes.length, branches: branches.length } }
}

function layoutDirectedFlow(input) {
  const { Graph, layout: dagreLayout } = getDagre()
  const graph = new Graph({ multigraph: true }).setGraph({ rankdir: 'TB', nodesep: 64, edgesep: 26, ranksep: 84, marginx: 60, marginy: 40 })
  const nodes = input.steps.map((step, i) => ({ ...step, i, graphId: 'step-' + i }))
  const byId = new Map(nodes.map((n) => [n.id, n])), edges = input.edges.map((e) => ({ ...e, a: byId.get(e.source), b: byId.get(e.target) }))
  for (const step of [...nodes]) for (const [k, branch] of step.branches.entries()) {
    const node = { ...branch, id: `branch-${step.i}-${k}`, graphId: `branch-${step.i}-${k}`, kind: 'process', i: nodes.length, isBranch: true }
    nodes.push(node); edges.push({ a: step, b: node, label: branch.label })
  }
  for (const n of nodes) {
    n.w = Math.min(380, Math.max(220, estWidth(n.title, 16) + 48)) * (n.kind === 'decision' ? 1.5 : 1)
    const tw = n.kind === 'decision' ? n.w / 2 - 28 : n.w - 40
    n.titleLines = wrapText(n.title, 16, tw); n.noteLines = n.note ? wrapText(n.note, 13, tw) : []
    n.h = Math.max(n.kind === 'decision' ? 120 : 64, (n.titleLines.length * 22 + n.noteLines.length * 18 + 30) * (n.kind === 'decision' ? 2 : 1))
    graph.setNode(n.graphId, { width: n.w, height: n.h })
  }
  edges.forEach((e, i) => {
    e.id = 'fe' + i; e.lines = e.label ? wrapText(e.label, 13, 180) : []
    e.labelWidth = e.lines.length ? Math.max(...e.lines.map((l) => estWidth(l, 13))) + 16 : 0
    e.labelHeight = e.lines.length ? e.lines.length * 18 + 8 : 0
    graph.setEdge(e.a.graphId, e.b.graphId, { width: e.labelWidth, height: e.labelHeight, labelpos: 'c' }, e.id)
  })
  dagreLayout(graph)
  const width = Math.max(1040, graph.graph().width), height = Math.max(500, graph.graph().height + 110), offsetX = (width - graph.graph().width) / 2
  for (const n of nodes) {
    const pt = graph.node(n.graphId); n.cx = pt.x + offsetX; n.cy = pt.y + 90; n.x = n.cx - n.w / 2; n.y = n.cy - n.h / 2
  }
  const boundary = (n, to) => {
    const dx = to.x - n.cx, dy = to.y - n.cy
    const f = n.kind === 'decision' ? 1 / (Math.abs(dx) / (n.w / 2) + Math.abs(dy) / (n.h / 2)) : Math.min(dx ? n.w / 2 / Math.abs(dx) : Infinity, dy ? n.h / 2 / Math.abs(dy) : Infinity)
    return { x: n.cx + dx * f, y: n.cy + dy * f }
  }
  for (const e of edges) {
    const out = graph.edge({ v: e.a.graphId, w: e.b.graphId, name: e.id })
    e.points = out.points.map((p) => ({ x: p.x + offsetX, y: p.y + 90 }))
    e.points[0] = boundary(e.a, e.points[1]); e.points[e.points.length - 1] = boundary(e.b, e.points.at(-2))
    if (e.label) e.labelBox = { x: out.x + offsetX - e.labelWidth / 2, y: out.y + 90 - e.labelHeight / 2, w: e.labelWidth, h: e.labelHeight }
  }
  return { kind: 'flowchart', title: input.title, titleLines: wrapText(input.title, 22, width - 120), titleFontSize: 22, width, height, nodes, branches: [], graphEdges: edges, counts: { steps: input.steps.length, branches: nodes.length - input.steps.length, edges: edges.length } }
}

const svgText = (x, y, text, fontSize, fill, weight = 400, anchor = 'start', group) =>
  `<text${group ? ` data-viz-group="${group}"` : ''} x="${num1(x)}" y="${num1(y)}" font-size="${fontSize}" fill="${fill}" font-weight="${weight}" text-anchor="${anchor}">${xmlEsc(text)}</text>`

function directedFlowSvg(layout) {
  const parts = []
  for (const e of layout.graphEdges) {
    for (let i = 1; i < e.points.length; i++) parts.push(`<line data-edge-id="${e.id}" x1="${num1(e.points[i - 1].x)}" y1="${num1(e.points[i - 1].y)}" x2="${num1(e.points[i].x)}" y2="${num1(e.points[i].y)}" stroke="${PALETTE.line}" stroke-width="1.8"/>`)
    const tip = e.points.at(-1), prior = e.points.at(-2), len = Math.hypot(tip.x - prior.x, tip.y - prior.y), dx = (tip.x - prior.x) / len, dy = (tip.y - prior.y) / len
    parts.push(`<polygon data-arrow-id="${e.id}" data-viz-group="fa-${e.id}" points="${num1(tip.x)},${num1(tip.y)} ${num1(tip.x - dx * 10 - dy * 5)},${num1(tip.y - dy * 10 + dx * 5)} ${num1(tip.x - dx * 10 + dy * 5)},${num1(tip.y - dy * 10 - dx * 5)}" fill="${PALETTE.line}"/>`)
    if (e.label) {
      const box = e.labelBox
      parts.push(`<rect data-viz-group="fl-${e.id}" x="${num1(box.x)}" y="${num1(box.y)}" width="${num1(box.w)}" height="${num1(box.h)}" fill="#FFFFFF"/>`)
      e.lines.forEach((l, i) => parts.push(svgText(box.x + box.w / 2, box.y + 17 + i * 18, l, 13, PALETTE.ink, 400, 'middle', 'fl-' + e.id)))
    }
  }
  for (const n of layout.nodes) {
    const [fill, stroke] = n.isBranch ? [PALETTE.branchBg, PALETTE.line] : n.kind === 'start' || n.kind === 'end' ? PALETTE.org : n.kind === 'decision' ? PALETTE.property : PALETTE.person
    if (n.kind === 'decision') parts.push(`<polygon data-node-id="${n.graphId}" data-viz-group="fn-${n.graphId}" points="${num1(n.cx)},${num1(n.y)} ${num1(n.x + n.w)},${num1(n.cy)} ${num1(n.cx)},${num1(n.y + n.h)} ${num1(n.x)},${num1(n.cy)}" fill="${fill}" stroke="${stroke}"/>`)
    else parts.push(`<rect data-node-id="${n.graphId}" data-viz-group="fn-${n.graphId}" x="${num1(n.x)}" y="${num1(n.y)}" width="${num1(n.w)}" height="${num1(n.h)}" rx="${n.kind === 'start' || n.kind === 'end' ? 24 : 6}" fill="${fill}" stroke="${stroke}"/>`)
    let y = n.cy - (n.titleLines.length * 22 + n.noteLines.length * 18) / 2 + 17
    for (const l of n.titleLines) { parts.push(svgText(n.cx, y, l, 16, n.isBranch ? PALETTE.ink : '#FFFFFF', 600, 'middle', 'fn-' + n.graphId)); y += 22 }
    for (const l of n.noteLines) { parts.push(svgText(n.cx, y, l, 13, n.isBranch ? PALETTE.ink : '#FFFFFF', 400, 'middle', 'fn-' + n.graphId)); y += 18 }
  }
  return parts
}

function timelineSvgParts(layout) {
  const parts = [`<line x1="${num1(layout.width / 2)}" y1="120" x2="${num1(layout.width / 2)}" y2="${num1(layout.height - 30)}" stroke="${PALETTE.line}" stroke-width="3"/>`]
  for (const n of layout.nodes) {
    parts.push(`<line x1="${num1(n.spineX)}" y1="${num1(n.cy)}" x2="${num1(n.side === 'right' ? n.x : n.x + n.w)}" y2="${num1(n.cy)}" stroke="${PALETTE.line}" stroke-width="1.5"/>`)
    parts.push(`<circle cx="${num1(n.spineX)}" cy="${num1(n.cy)}" r="7" fill="${PALETTE.person[0]}" stroke="${PALETTE.person[1]}"/>`)
    parts.push(svgText(n.x, n.y + 24, n.date, 14, PALETTE.person[0], 600), svgText(n.x, n.y + 46, n.title, 16, PALETTE.ink, 400))
    if (n.note !== '') parts.push(svgText(n.x, n.y + 66, n.note, 13, PALETTE.muted, 400))
  }
  return parts
}

function relationSvgParts(layout) {
  const parts = []
  for (const e of layout.edges) {
    const ev = e.evidence?.length ? ` data-evidence-ids="${evidenceIndexes(e)}"` : ''
    const rid = e.relationId ? ` data-relation-id="${xmlEsc(e.relationId)}"` : ''
    parts.push(`<line data-edge-id="${e.id}"${ev}${rid} x1="${num1(e.a.cx)}" y1="${num1(e.a.cy)}" x2="${num1(e.b.cx)}" y2="${num1(e.b.cy)}" stroke="${PALETTE.line}" stroke-width="1.6"/>`)
    if (e.label !== '') {
      if (e.leader) parts.push(`<line x1="${num1(e.anchorX)}" y1="${num1(e.anchorY)}" x2="${num1(e.mx)}" y2="${num1(e.my)}" stroke="${PALETTE.line}" stroke-width="0.7" stroke-dasharray="3 3"/>`)
      const b = e.labelBox
      parts.push(`<rect data-label-id="${e.id}" data-viz-group="rl-${e.id}" x="${num1(b.x)}" y="${num1(b.y)}" width="${num1(b.w)}" height="${num1(b.h)}" fill="#FFFFFF" opacity="0.96"/>`)
      e.lines.forEach((l, i) => parts.push(svgText(e.mx, b.y + 17 + i * 18, l, 13, PALETTE.muted, 400, 'middle', 'rl-' + e.id)))
    }
  }
  for (const n of layout.nodes) {
    const [fill, stroke] = PALETTE[n.kind]
    parts.push(`<rect data-node-id="${xmlEsc(n.id)}" data-viz-group="rn-${n.i}" x="${num1(n.x)}" y="${num1(n.y)}" width="${n.w}" height="${n.h}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="1.2"/>`)
    n.lines.forEach((l, i) => parts.push(svgText(n.cx, n.cy - (n.lines.length - 1) * 10 + 5 + i * 20, l, 15, '#FFFFFF', 600, 'middle', 'rn-' + n.i)))
  }
  return parts
}

function chainFlowSvgParts(layout) {
  const parts = []
  for (let i = 0; i < layout.nodes.length; i++) {
    const n = layout.nodes[i], [fill, stroke] = n.kind === 'start' || n.kind === 'end' ? PALETTE.org : n.kind === 'decision' ? PALETTE.property : PALETTE.person
    if (n.kind === 'decision') {
      const hw = n.w / 2, hh = n.h / 2
      parts.push(`<polygon points="${num1(n.cx)},${num1(n.cy - hh)} ${num1(n.cx + hw)},${num1(n.cy)} ${num1(n.cx)},${num1(n.cy + hh)} ${num1(n.cx - hw)},${num1(n.cy)}" fill="${fill}" stroke="${stroke}"/>`)
      parts.push(svgText(n.cx, n.cy + 5, n.title, 16, '#FFFFFF', 600, 'middle'))
    } else {
      parts.push(`<rect x="${num1(n.x)}" y="${num1(n.y)}" width="${n.w}" height="${n.h}" rx="${n.kind === 'start' || n.kind === 'end' ? 24 : 6}" fill="${fill}" stroke="${stroke}" stroke-width="1.2"/>`)
      parts.push(svgText(n.cx, n.cy + 5, n.title, 16, '#FFFFFF', 600, 'middle'))
      if (n.note !== '') parts.push(svgText(n.cx, n.cy + 26, n.note, 13, '#FFFFFF', 400, 'middle'))
    }
    const next = layout.nodes[i + 1]
    if (next !== undefined) {
      parts.push(`<line x1="${num1(n.cx)}" y1="${num1(n.y + n.h)}" x2="${num1(next.cx)}" y2="${num1(next.y - 7)}" stroke="${PALETTE.line}" stroke-width="1.8"/>`)
      parts.push(`<polygon points="${num1(next.cx - 5)},${num1(next.y - 8)} ${num1(next.cx + 5)},${num1(next.y - 8)} ${num1(next.cx)},${num1(next.y)}" fill="${PALETTE.line}"/>`)
    }
    for (const b of layout.branches.filter((x) => x.stepIndex === n.i)) {
      parts.push(`<line x1="${num1(n.x + n.w)}" y1="${num1(n.cy)}" x2="${num1(b.x)}" y2="${num1(b.y + 22)}" stroke="${PALETTE.line}" stroke-width="1.5"/>`)
      parts.push(svgText((n.x + n.w + b.x) / 2, n.cy - 6, b.label, 13, PALETTE.muted, 600, 'middle'))
      parts.push(`<rect x="${num1(b.x)}" y="${num1(b.y)}" width="${b.w}" height="${b.h}" rx="6" fill="${PALETTE.branchBg}" stroke="${PALETTE.line}"/>`)
      parts.push(svgText(b.x + 10, b.y + 18, b.title, 13, PALETTE.ink, 600))
      if (b.note !== '') parts.push(svgText(b.x + 10, b.y + 36, b.note, 12, PALETTE.muted, 400))
    }
  }
  return parts
}

export function renderSvg(layout) {
  if (layout.scene) return sceneSvg(layout)
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" font-family="MiSans,'Microsoft YaHei','PingFang SC',sans-serif">`,
    `<rect x="0" y="0" width="${layout.width}" height="${layout.height}" fill="#FFFFFF"/>`,
    ...(layout.titleLines || [layout.title]).map((l, i) => svgText(layout.width / 2, 56 + i * 26, l, layout.titleFontSize, PALETTE.ink, 600, 'middle')),
  ]
  const body = layout.graphEdges ? directedFlowSvg(layout)
    : layout.kind === 'timeline' ? timelineSvgParts(layout)
      : layout.kind === 'relation_graph' ? relationSvgParts(layout)
        : chainFlowSvgParts(layout)
  return [...parts, ...body, '</svg>', ''].join('\n')
}

const mmdText = (s) => String(s).replace(/"/g, `'`).replace(/\|/g, '/').replace(/\s*\n\s*/g, ' ')
const mmdTimelineText = (s) => mmdText(s).replace(/:/g, '：')

export function renderMmd(layout) {
  const lines = []
  if (layout.kind === 'timeline') {
    lines.push('timeline', `    title ${mmdTimelineText(layout.title)}`)
    for (const n of layout.nodes) lines.push(`    ${n.date} : ${mmdTimelineText(n.title)}${n.note !== '' ? ` : ${mmdTimelineText(n.note)}` : ''}`)
  } else if (layout.kind === 'relation_graph') {
    lines.push('flowchart TD')
    for (const n of layout.nodes) lines.push(`    N${n.i}["${mmdText(n.label)}（${ENTITY_KINDS[n.kind]}）"]`)
    for (const e of layout.edges) lines.push(`    N${e.a.i} ---${e.label !== '' ? `|"${mmdText(e.label)}"|` : ''}--- N${e.b.i}`)
  } else {
    lines.push('flowchart TD')
    const decl = (n) => (n.kind === 'decision' ? `S${n.i}{"${mmdText(n.title)}"}` : n.kind === 'start' || n.kind === 'end' ? `S${n.i}(["${mmdText(n.title)}"])` : `S${n.i}["${mmdText(n.title)}"]`)
    for (const n of layout.nodes) lines.push(`    ${decl(n)}`)
    if (layout.graphEdges) for (const e of layout.graphEdges) lines.push(`    S${e.a.i} -->${e.label ? `|"${mmdText(e.label)}"|` : ''} S${e.b.i}`)
    else for (let i = 0; i < layout.nodes.length - 1; i++) lines.push(`    S${i} --> S${i + 1}`)
    for (const b of layout.branches) lines.push(`    B${b.stepIndex}_${b.lane}["${mmdText(b.title)}"]`, `    S${b.stepIndex} -->|"${mmdText(b.label)}"| B${b.stepIndex}_${b.lane}`)
  }
  return `${lines.join('\n')}\n`
}

const DRAWIO_NODE_STYLE = 'rounded=1;whiteSpace=wrap;html=1;'
const DRAWIO_TEXT_STYLE = 'text;html=1;strokeColor=none;fillColor=none;align=center;verticalAlign=middle;fontSize=22;fontStyle=1'
const DRAWIO_EDGE_STYLE = 'edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;'
const drawioVertex = (id, value, x, y, w, h, style, wrapped = false) =>
  `<mxCell id="${xmlEsc(id)}" value="${xmlEsc(wrapped ? value : xmlEsc(value))}" style="${xmlEsc(style)}" vertex="1" parent="1"><mxGeometry x="${num1(x)}" y="${num1(y)}" width="${num1(w)}" height="${num1(h)}" as="geometry"/></mxCell>`
const drawioEdge = (id, value, source, target) =>
  `<mxCell id="${xmlEsc(id)}" value="${xmlEsc(xmlEsc(value))}" style="${xmlEsc(DRAWIO_EDGE_STYLE)}" edge="1" parent="1" source="${xmlEsc(source)}" target="${xmlEsc(target)}"><mxGeometry relative="1" as="geometry"/></mxCell>`

function routedDrawioEdge(id, edge, source, target, directed, extraAttrs = '') {
  const pts = edge.points || [{ x: edge.a.cx, y: edge.a.cy }, { x: edge.b.cx, y: edge.b.cy }]
  const lens = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y))
  let dist = lens.reduce((a, b) => a + b, 0) / 2, mid = pts[0]
  for (const [i, l] of lens.entries()) {
    if (dist > l) { dist -= l; continue }
    const r = l ? dist / l : 0; mid = { x: pts[i].x + (pts[i + 1].x - pts[i].x) * r, y: pts[i].y + (pts[i + 1].y - pts[i].y) * r }; break
  }
  const box = edge.labelBox, first = pts[0], last = pts.at(-1)
  const style = `edgeStyle=none;html=1;whiteSpace=wrap;fontFamily=MiSans;fontSize=13;labelBackgroundColor=#FFFFFF;labelWidth=${box?.w || 200};endArrow=${directed ? 'block' : 'none'};exitPerimeter=0;entryPerimeter=0;exitX=${(first.x - edge.a.x) / edge.a.w};exitY=${(first.y - edge.a.y) / edge.a.h};entryX=${(last.x - edge.b.x) / edge.b.w};entryY=${(last.y - edge.b.y) / edge.b.h};`
  return `<mxCell id="${id}"${extraAttrs} value="${xmlEsc(edge.lines.map(xmlEsc).join('<br>'))}" style="${style}" edge="1" parent="1" source="${xmlEsc(source)}" target="${xmlEsc(target)}"><mxGeometry relative="1" as="geometry"><Array as="points">${pts.slice(1, -1).map((p) => `<mxPoint x="${num1(p.x)}" y="${num1(p.y)}"/>`).join('')}</Array>${box ? `<mxPoint x="${num1(box.x + box.w / 2 - mid.x)}" y="${num1(box.y + box.h / 2 - mid.y)}" as="offset"/>` : ''}</mxGeometry></mxCell>`
}

const drawioDocument = (layout, cells) => [
  '<mxfile host="juscite-viz">', `<diagram id="D1" name="${xmlEsc(layout.title)}">`,
  `<mxGraphModel dx="800" dy="600" grid="0" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${layout.width}" pageHeight="${layout.height}" math="0" shadow="0">`,
  '<root>', '<mxCell id="0"/>', '<mxCell id="1" parent="0"/>', ...cells, '</root>', '</mxGraphModel>', '</diagram>', '</mxfile>', '',
].join('\n')

export function renderDrawio(layout) {
  if (layout.scene) return sceneDrawio(layout)
  const cells = [drawioVertex('dvi-title', layout.title, layout.width / 2 - 200, 10, 400, 40, DRAWIO_TEXT_STYLE)]
  if (layout.kind === 'timeline') {
    for (const n of layout.nodes) cells.push(drawioVertex(`tl-${n.id}`, n.note !== '' ? `${n.date} — ${n.title}：${n.note}` : `${n.date} — ${n.title}`, n.x, n.y, n.w, n.h, DRAWIO_NODE_STYLE))
  } else if (layout.kind === 'relation_graph') {
    for (const n of layout.nodes) {
      const [fill, stroke] = PALETTE[n.kind]
      cells.push(drawioVertex(`n-${n.id}`, n.lines.map(xmlEsc).join('<br>'), n.x, n.y, n.w, n.h, `${DRAWIO_NODE_STYLE}fillColor=${fill};strokeColor=${stroke};fontColor=#FFFFFF;fontSize=15;fontFamily=MiSans;`, true))
    }
    for (const e of layout.edges) {
      const ev = e.evidence?.length ? ` data-evidence-ids="${evidenceIndexes(e)}"` : ''
      const rid = e.relationId ? ` data-relation-id="${xmlEsc(e.relationId)}"` : ''
      cells.push(routedDrawioEdge(`e-${e.id}`, e, `n-${e.a.id}`, `n-${e.b.id}`, false, ev + rid))
      if (e.leader) cells.push(`<mxCell id="callout-${e.id}" edge="1" parent="1" style="endArrow=none;dashed=1;strokeWidth=0.7;"><mxGeometry relative="1" as="geometry"><mxPoint x="${num1(e.anchorX)}" y="${num1(e.anchorY)}" as="sourcePoint"/><mxPoint x="${num1(e.mx)}" y="${num1(e.my)}" as="targetPoint"/></mxGeometry></mxCell>`)
    }
  } else if (layout.graphEdges) {
    for (const n of layout.nodes) {
      const [fill, stroke] = n.isBranch ? [PALETTE.branchBg, PALETTE.line] : n.kind === 'start' || n.kind === 'end' ? PALETTE.org : n.kind === 'decision' ? PALETTE.property : PALETTE.person
      const shape = n.kind === 'decision' ? 'rhombus;' : `rounded=1;arcSize=${n.kind === 'start' || n.kind === 'end' ? 50 : 10};`
      cells.push(drawioVertex('s-' + n.graphId, [...n.titleLines, ...n.noteLines].map(xmlEsc).join('<br>'), n.x, n.y, n.w, n.h, `${shape}html=1;whiteSpace=wrap;fontFamily=MiSans;fontSize=16;fillColor=${fill};strokeColor=${stroke};fontColor=${n.isBranch ? PALETTE.ink : '#FFFFFF'};`, true))
    }
    for (const e of layout.graphEdges) cells.push(routedDrawioEdge(e.id, e, 's-' + e.a.graphId, 's-' + e.b.graphId, true))
  } else {
    for (const n of layout.nodes) {
      const [fill, stroke] = n.kind === 'start' || n.kind === 'end' ? PALETTE.org : n.kind === 'decision' ? PALETTE.property : PALETTE.person
      const style = n.kind === 'decision' ? `rhombus;whiteSpace=wrap;html=1;fillColor=${fill};strokeColor=${stroke};fontColor=#FFFFFF;` : `${DRAWIO_NODE_STYLE}${n.kind === 'start' || n.kind === 'end' ? 'arcSize=50;' : ''}fillColor=${fill};strokeColor=${stroke};fontColor=#FFFFFF;`
      cells.push(drawioVertex(`s-${n.id}`, n.note !== '' ? `${n.title}（${n.note}）` : n.title, n.x, n.y, n.w, n.h, style))
    }
    for (let i = 0; i < layout.nodes.length - 1; i++) cells.push(drawioEdge(`se-${i}`, '', `s-${layout.nodes[i].id}`, `s-${layout.nodes[i + 1].id}`))
    for (const b of layout.branches) {
      cells.push(drawioVertex(`b-${b.stepIndex}-${b.lane}`, b.title, b.x, b.y, b.w, b.h, `${DRAWIO_NODE_STYLE}fillColor=${PALETTE.branchBg};strokeColor=${PALETTE.line};`))
      cells.push(drawioEdge(`be-${b.stepIndex}-${b.lane}`, b.label, `s-${b.step}`, `b-${b.stepIndex}-${b.lane}`))
    }
  }
  return drawioDocument(layout, cells)
}

export { htmlEsc }
