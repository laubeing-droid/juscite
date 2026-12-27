/**
 * Juscite viz — Host half（#115 viz 渲染插件建包；#108 可视化面施工落点）。
 *
 * 「时间线/关系图/流程图导出」功能点的模型工具面（插件整合矩阵 v3 viz 行）。
 *
 * 渲染引擎对照结论（票面落点列 1「生态有现成件=装/用不自养」对账）：
 *   - mermaid：**已在用**——壳内消息内嵌渲染面在役
 *     （shell-source/src/renderer/src/components/chat/MermaidDiagram.tsx，
 *     @streamdown/mermaid）。但 mermaid 需浏览器 DOM，Node 侧无头渲染的生态
 *     现成件只有 @mermaid-js/mermaid-cli（puppeteer+Chromium 下载）——重依赖、
 *     装机拉网、与打包 ABI 纠缠，不满足最小爆炸半径与离线纪律 → **不引入**。
 *     用其「语言面」：三图型均出 mermaid `.mmd` 文本工件，同一图可回投壳内
 *     在役 mermaid 面渲染（timeline/flowchart/graph 三指令词均在壳
 *     MermaidDiagram.tsx 指令词闭集内，probe-115 有回投核验）。
 *   - drawio/vsdx：盘查件导出形态=公开 XML 格式（mxGraphModel / Visio OPC），
 *     包内确定性写出，无渲染引擎。
 *   - SVG/HTML：包内确定性布局+序列化（布局三核：时间线中轴、关系图圆环、
 *     流程图旧主链+侧支）；显式流程拓扑使用已声明的 MIT Dagre 纯布局核心，
 *     SVG仍为唯一导出母版。HTML自包含内嵌SVG（零CDN，M21离线纪律）。
 *
 * 确定性纪律（与 calc 同款）：零时间戳/零随机数/零浮点格式化抖动——同一输入
 * 两次调用产出逐字节相同的工件与返回 JSON；工件文件名=内容寻址
 * （`<type>-<sha256(canonical input) 前 8 hex>`），同图复渲染=同路径同字节。
 *
 * 工件落盘：JUSCITE_VIZ_DIR env > $DSH_HOME/data/juscite-viz/artifacts
 * （池内 workspace 既有 env>DSH_HOME 惯例，无新机制）。票面「输出落工件目录
 * 经 ctx hub」对账：工具面本身经 ctx.tools.register（hub 唯一入口）；落盘
 * 面走池内既有目录解析惯例（G5 域存储为 JSON KvTable，不承载二进制 vsdx，
 * 不适用；G8 workingDirectory 生产态=serve-entry 进程 cwd，非工件目录语义，
 * 不适用——两者均具名于 README）。
 *
 * 三工具（全部 ctx.tools.register → EXACT-NAME → tool-allowlist → 审批门
 * 既有链；缺省 policy=on-request 过 I-3）：
 *
 *   render_timeline      时间线/期间——日期比例、缺日期编号、语义泳道；
 *                        capacity-v1先算容量，再按来源子序列写出。
 *   render_relation_graph 关系图——实体圆环均匀角距排布（按 id 排序），
 *                        关系带标签连线；实体 kind 闭集着色。
 *   render_flowchart     流程图——步骤按数组序纵向主链（start/process/
 *                        decision/end 闭集形状），decision 可带 ≤4 条命名
 *                        侧支；显式edges支持有界DAG、汇合、返回与自环。
 *
 * 导出闭集：svg/html/drawio/vsdx/mmd/pptx/trace（缺省保留前五种）。
 *
 * 诚实边界：vsdx=Visio OPC 最小件（探针验 ZIP/OPC 结构+XML well-formed+
 * 形状计数；本轮合成件已验 LibreOffice 实际导入/渲染，Visio 桌面仍待验）；SVG 文本测宽=估宽
 * （无字体测量引擎，采用保守字宽；正常浏览器另验真实字形边界）；
 * 圆环节点/标签避让不等于任意关系网无边交叉。有界DAG/回环沿Dagre。
 * #128正常P页面接
 * 本机预览/下载/重开/取消；同一SVG母版转可编辑文件，详见本包README。
 *
 * @module @juscite/dsh-viz
 */

import { createCaseGraphService } from './case-graph.js'
import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { registerVizRunner } from './upstream/litigation-charts/index.js'
import { registerTimelineJobs } from './upstream/litigation-charts/timeline-job.js'
import { findPython, launcher } from './upstream/litigation-charts/python.js'
import { stopTree } from './upstream/litigation-charts/env.js'
import { resolveScript } from './upstream/litigation-charts/run.js'
import { createRequire } from 'node:module'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { normalizeTimelineInput, layoutTimelineScene, timelinePlan } from './timeline.js'
import { sceneSvg, sceneDrawio, traceMarkdown } from './scene.js'
import { visioParts } from './visio.js'
import { registerVizClientBundleRoute } from './client-bundle-route.js'

let cachedDagre = null
function getDagre() {
  if (!cachedDagre) {
    const req = createRequire(import.meta.url)
    try { cachedDagre = req('@dagrejs/dagre') }
    catch { cachedDagre = createRequire(new URL('../../../../runtime/package.json', import.meta.url))('@dagrejs/dagre') }
  }
  return cachedDagre
}

/** Stable Cordis plugin name; matches the profile patch row id. */
export const name = 'juscite-viz'

/** Existing tool registry plus the five local P HTTP routes. */
export const inject = ['tools', 'connection', 'modelText', 'keychain']

/** Build an Error carrying the HTTP status the route wrapper should answer with. */
function vizError(message, status = 400) {
  const error = new Error(message)
  error.vizStatus = status
  return error
}

/* --------------------------------------------------------------- 校验核 ---- */

const LIMITS = {
  title: 80, // 图题
  eventTitle: 60, // 事件标题
  note: 200, // 附注
  label: 40, // 实体/关系/分支/步骤标题
  id: 40, // 实体/步骤 id
  branchLabel: 20, // 分支标签（是/否/上诉…）
  events: 100, // 时间线事件上限
  entities: 60, // 关系图实体上限
  relations: 200, // 关系上限
  steps: 60, // 流程步骤上限
  branches: 4, // 单步分支上限
}

const DEFAULT_FORMATS = ['svg', 'html', 'drawio', 'vsdx', 'mmd']
const FORMATS = [...DEFAULT_FORMATS, 'pptx', 'trace']
const FORMAT_EXT = { svg: '.svg', html: '.html', drawio: '.drawio', vsdx: '.vsdx', mmd: '.mmd', pptx: '.pptx', trace: '.trace.md' }

/** 实体 kind 闭集（着色与标签；闭集外具名 400，不猜）。 */
const ENTITY_KINDS = {
  person: '当事人',
  org: '机构',
  property: '财产',
  event: '事件',
  place: '场所',
  other: '其他',
}

/** 流程步骤 kind 闭集（形状语义）。 */
const STEP_KINDS = ['start', 'process', 'decision', 'end']

function str(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback
}

/** 有界字符串（超界具名 400；不静默截断——fail-closed）。 */
function bounded(value, cap, label) {
  const raw = str(value)
  if (raw === '') throw vizError(`${label}不能为空`)
  if (raw.length > cap) throw vizError(`${label}超长（>${cap} 字符）：${raw.length}`)
  return raw
}

function optionalBounded(value, cap, label) {
  const raw = str(value)
  if (raw === '') return ''
  if (raw.length > cap) throw vizError(`${label}超长（>${cap} 字符）：${raw.length}`)
  return raw
}

/** 闭集枚举（缺省或缺席给缺省；闭集外具名 400）。 */
function closedEnum(value, set, label, fallback) {
  if (value === undefined || value === null || value === '') return fallback
  if (!set.includes(value)) throw vizError(`${label}须为 ${set.join('|')}（收到 ${String(value)}）`)
  return value
}

/* ------------------------------------------------------------- 规范化/寻址 -- */

/** 递归键排序的确定性 JSON（数组序=语义序保留）。 */
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    const keys = Object.keys(value).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`
  }
  return JSON.stringify(value) // string/number/boolean/null
}

/** 内容寻址 hash：sha256(canonical input) 前 8 hex（同图=同文件基名）。 */
function diagramHash(canonical) {
  return createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 8)
}

/** 工件目录：JUSCITE_VIZ_DIR env > $DSH_HOME/data/juscite-viz/artifacts。 */
export function resolveArtifactsDir() {
  if (typeof process.env.JUSCITE_VIZ_DIR === 'string' && process.env.JUSCITE_VIZ_DIR !== '') {
    return process.env.JUSCITE_VIZ_DIR
  }
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'data', 'juscite-viz', 'artifacts')
}

/* ------------------------------------------------------------- 文本测宽 ---- */
// 无字体测量引擎：非ASCII/宽拉丁符号按1em，其余按保守0.72em。
// 估宽只影响画布/盒子尺寸的美观，不影响语义；同输入恒同值=确定性。

function charWidth(ch, fontSize) {
  return ch.codePointAt(0) > 127 || /[MW@#%&]/.test(ch) ? fontSize : fontSize * 0.72
}

function estWidth(text, fontSize) {
  let w = 0
  for (const ch of text) w += charWidth(ch, fontSize)
  return Math.ceil(w)
}

function wrapText(text, size, width) {
  const lines = []; let line = ''
  for (const char of text) {
    if (char === '\n' || (line && estWidth(line + char, size) > width)) { lines.push(line); line = '' }
    if (char !== '\n') line += char
  }
  if (line || !lines.length) lines.push(line)
  return lines
}
const overlap = (a, b, gap = 10) => a.x + a.w + gap > b.x && b.x + b.w + gap > a.x && a.y + a.h + gap > b.y && b.y + b.h + gap > a.y

/* --------------------------------------------------------------- XML 面 ---- */

function xmlEsc(text) {
  return String(text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

function num1(v) {
  return (Math.round(v * 10) / 10).toFixed(1)
}

/* ------------------------------------------------------------- 布局三核 ---- */
// 布局核=纯函数（输入→几何），SVG/drawio/vsdx 共用同一几何；mmd 从输入直出。

const PALETTE = {
  ink: '#1F2933', muted: '#64707D', line: '#94A0AC',
  person: ['#3D6FB4', '#2B5A94'], org: ['#2E9966', '#237A50'],
  property: ['#C08A2D', '#96690F'], event: ['#7A5FB5', '#61488F'],
  place: ['#B0566E', '#8E4257'], other: ['#8A94A0', '#6E7883'],
  branchBg: '#F2F5F8',
}

/** 时间线布局：事件按 (date,title,index) 升序；中轴左右交替。 */
export function layoutTimeline(input) {
  return layoutTimelineScene(input)
}

/** Bounded circular nodes and deterministic label placement; no text is truncated. */
export function layoutRelationGraph(input) {
  const entities = [...input.entities].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const labelFs = 15; const bigFs = 22
  const nodes = entities.map((e, i) => {
    const w = Math.min(320, Math.max(96, estWidth(e.label, labelFs) + 24))
    const lines = wrapText(e.label, labelFs, w - 24)
    return { ...e, w, h: Math.max(44, lines.length * 20 + 20), lines, i }
  })
  const maxW = Math.max(...nodes.map(n => n.w)), maxH = Math.max(...nodes.map(n => n.h))
  let radius = Math.max(180, nodes.length * 14)
  const position = () => nodes.forEach(node => {
    const angle = -Math.PI / 2 + node.i * 2 * Math.PI / nodes.length
    node.cx = radius * Math.cos(angle); node.cy = radius * Math.sin(angle)
    node.x = node.cx - node.w / 2; node.y = node.cy - node.h / 2
  })
  position()
  while (nodes.some((node, i) => nodes.slice(i + 1).some(other => overlap(node, other, 24)))) { radius *= 1.08; position() }
  let width = Math.max(1040, radius * 2 + maxW + 120)
  const height = Math.max(780, radius * 2 + maxH + 180), cx = width / 2, cy = (height + 60) / 2
  for (const node of nodes) { node.cx += cx; node.cy += cy; node.x += cx; node.y += cy }
  const idToNode = new Map(nodes.map(node => [node.id, node])), occupied = [...nodes], baseWidth = width
  let railX = baseWidth + 24, railY = 110, railWidth = 0
  const edges = input.relations.map((r, i) => {
    const a = idToNode.get(r.source); const b = idToNode.get(r.target)
    const dx = b.cx - a.cx, dy = b.cy - a.cy, length = Math.hypot(dx, dy), lines = wrapText(r.label, 13, 200)
    const w = Math.max(24, ...lines.map(line => estWidth(line, 13) + 12)), h = lines.length * 18 + 8
    let box, anchorX = (a.cx + b.cx) / 2, anchorY = (a.cy + b.cy) / 2, leader = false
    if (r.label) search: for (const offset of [0, 24, -24, 48, -48, 80, -80, 120, -120, 180, -180, 260, -260]) for (const part of [.5, .35, .65, .2, .8]) {
      const px = a.cx + dx * part, py = a.cy + dy * part
      const candidate = { x: px - dy / length * offset - w / 2, y: py + dx / length * offset - h / 2, w, h }
      if (candidate.x < 20 || candidate.y < 94 || candidate.x + w > baseWidth - 20 || candidate.y + h > height - 20 || occupied.some(item => overlap(candidate, item))) continue
      box = candidate; anchorX = px; anchorY = py; leader = offset !== 0; break search
    }
    // At most 200 relations: labels that cannot fit near an edge get a local callout rail.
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

/** Legacy array chain stays compatible; explicit graph edges use the licensed pure layout core. */
export function layoutFlowchart(input) {
  if (input.edges) return layoutDirectedFlow(input)
  const titleFs = 16; const noteFs = 13; const branchFs = 13; const bigFs = 22
  const rowHOf = (s) => (s.kind === 'decision' ? 88 : s.note !== '' ? 88 : 64)
  const shapeW = Math.min(420, Math.max(220, Math.max(...input.steps.map((s) => Math.max(estWidth(s.title, titleFs), estWidth(s.note, noteFs)))) + 56))
  const laneCount = Math.max(0, ...input.steps.map((s) => s.branches.length))
  const laneW = laneCount === 0 ? 0 : Math.min(300, Math.max(150,
    Math.max(...input.steps.flatMap((s) => s.branches.map((b) => Math.max(estWidth(b.label, branchFs), estWidth(b.title, branchFs))))) + 32))
  const width = 60 + shapeW + (laneCount === 0 ? 60 : 70 + laneCount * laneW) + 60
  const height = 120 + input.steps.reduce((sum, s) => sum + rowHOf(s), 0) + 50
  const colX = 60
  const title = input.title
  let y = 120
  const nodes = input.steps.map((s, i) => {
    const h = rowHOf(s)
    const node = {
      id: s.id, title: s.title, note: s.note, kind: s.kind, i,
      x: colX, y, w: s.kind === 'decision' ? shapeW + 40 : shapeW, h,
      cx: colX + shapeW / 2, cy: y + h / 2,
    }
    y += h
    return node
  })
  const branches = []
  for (const step of nodes) {
    const src = input.steps[step.i]
    src.branches.forEach((b, k) => {
      branches.push({
        step: step.id, stepIndex: step.i, label: b.label, title: b.title, note: b.note, lane: k,
        x: colX + shapeW + 70 + k * laneW, y: step.y + (step.h - 44) / 2, w: laneW - 12, h: 44,
      })
    })
  }
  return { kind: 'flowchart', title, width, height, titleFontSize: bigFs, nodes, branches, laneCount, counts: { steps: nodes.length, branches: branches.length } }
}

function layoutDirectedFlow(input) {
  const { Graph, layout: dagreLayout } = getDagre()
  const graph = new Graph({ multigraph: true }).setGraph({ rankdir: 'TB', nodesep: 64, edgesep: 26, ranksep: 84, marginx: 60, marginy: 40 })
  const nodes = input.steps.map((step, i) => ({ ...step, i, graphId: 'step-' + i }))
  const byId = new Map(nodes.map(node => [node.id, node])), edges = input.edges.map(edge => ({ ...edge, a: byId.get(edge.source), b: byId.get(edge.target) }))
  for (const step of [...nodes]) for (const [k, branch] of step.branches.entries()) {
    const node = { ...branch, id: 'branch-' + step.i + '-' + k, graphId: 'branch-' + step.i + '-' + k, kind: 'process', i: nodes.length, isBranch: true }
    nodes.push(node); edges.push({ a: step, b: node, label: branch.label })
  }
  for (const node of nodes) {
    node.w = Math.min(380, Math.max(220, estWidth(node.title, 16) + 48))
    if (node.kind === 'decision') node.w *= 1.5
    const textWidth = node.kind === 'decision' ? node.w / 2 - 28 : node.w - 40
    node.titleLines = wrapText(node.title, 16, textWidth); node.noteLines = node.note ? wrapText(node.note, 13, textWidth) : []
    const contentHeight = node.titleLines.length * 22 + node.noteLines.length * 18
    node.h = Math.max(node.kind === 'decision' ? 120 : 64, (contentHeight + 30) * (node.kind === 'decision' ? 2 : 1))
    graph.setNode(node.graphId, { width: node.w, height: node.h })
  }
  edges.forEach((edge, i) => {
    edge.id = 'fe' + i; edge.lines = edge.label ? wrapText(edge.label, 13, 180) : []
    edge.labelWidth = edge.lines.length ? Math.max(...edge.lines.map(line => estWidth(line, 13))) + 16 : 0
    edge.labelHeight = edge.lines.length ? edge.lines.length * 18 + 8 : 0
    graph.setEdge(edge.a.graphId, edge.b.graphId, { width: edge.labelWidth, height: edge.labelHeight, labelpos: 'c' }, edge.id)
  })
  dagreLayout(graph)
  const width = Math.max(1040, graph.graph().width), height = Math.max(500, graph.graph().height + 110), offsetX = (width - graph.graph().width) / 2
  for (const node of nodes) {
    const point = graph.node(node.graphId); node.cx = point.x + offsetX; node.cy = point.y + 90
    node.x = node.cx - node.w / 2; node.y = node.cy - node.h / 2
  }
  const boundary = (node, toward) => {
    const dx = toward.x - node.cx, dy = toward.y - node.cy
    const factor = node.kind === 'decision' ? 1 / (Math.abs(dx) / (node.w / 2) + Math.abs(dy) / (node.h / 2)) : Math.min(dx ? node.w / 2 / Math.abs(dx) : Infinity, dy ? node.h / 2 / Math.abs(dy) : Infinity)
    return { x: node.cx + dx * factor, y: node.cy + dy * factor }
  }
  for (const edge of edges) {
    const output = graph.edge({ v: edge.a.graphId, w: edge.b.graphId, name: edge.id })
    edge.points = output.points.map(point => ({ x: point.x + offsetX, y: point.y + 90 }))
    edge.points[0] = boundary(edge.a, edge.points[1]); edge.points[edge.points.length - 1] = boundary(edge.b, edge.points.at(-2))
    if (edge.label) edge.labelBox = { x: output.x + offsetX - edge.labelWidth / 2, y: output.y + 90 - edge.labelHeight / 2, w: edge.labelWidth, h: edge.labelHeight }
  }
  return { kind: 'flowchart', title: input.title, titleLines: wrapText(input.title, 22, width - 120), titleFontSize: 22, width, height, nodes, branches: [], graphEdges: edges, counts: { steps: input.steps.length, branches: nodes.length - input.steps.length, edges: edges.length } }
}

/* ------------------------------------------------------------- SVG 渲染 ---- */

function svgText(x, y, text, fontSize, fill, weight = 400, anchor = 'start', group) {
  return `<text${group ? ` data-viz-group="${group}"` : ''} x="${num1(x)}" y="${num1(y)}" font-size="${fontSize}" fill="${fill}" font-weight="${weight}" text-anchor="${anchor}">${xmlEsc(text)}</text>`
}

function directedFlowSvg(layout) {
  const parts = []
  for (const edge of layout.graphEdges) {
    for (let i = 1; i < edge.points.length; i++) {
      const a = edge.points[i - 1], b = edge.points[i]
      parts.push(`<line data-edge-id="${edge.id}" x1="${num1(a.x)}" y1="${num1(a.y)}" x2="${num1(b.x)}" y2="${num1(b.y)}" stroke="${PALETTE.line}" stroke-width="1.8"/>`)
    }
    const tip = edge.points.at(-1), prior = edge.points.at(-2), length = Math.hypot(tip.x - prior.x, tip.y - prior.y), dx = (tip.x - prior.x) / length, dy = (tip.y - prior.y) / length
    parts.push(`<polygon data-arrow-id="${edge.id}" data-viz-group="fa-${edge.id}" points="${num1(tip.x)},${num1(tip.y)} ${num1(tip.x - dx * 10 - dy * 5)},${num1(tip.y - dy * 10 + dx * 5)} ${num1(tip.x - dx * 10 + dy * 5)},${num1(tip.y - dy * 10 - dx * 5)}" fill="${PALETTE.line}"/>`)
    if (edge.label) {
      const box = edge.labelBox
      parts.push(`<rect data-viz-group="fl-${edge.id}" x="${num1(box.x)}" y="${num1(box.y)}" width="${num1(box.w)}" height="${num1(box.h)}" fill="#FFFFFF"/>`)
      edge.lines.forEach((line, i) => parts.push(svgText(box.x + box.w / 2, box.y + 17 + i * 18, line, 13, PALETTE.ink, 400, 'middle', 'fl-' + edge.id)))
    }
  }
  for (const node of layout.nodes) {
    const [fill, stroke] = node.isBranch ? [PALETTE.branchBg, PALETTE.line] : node.kind === 'start' || node.kind === 'end' ? PALETTE.org : node.kind === 'decision' ? PALETTE.property : PALETTE.person
    if (node.kind === 'decision') parts.push(`<polygon data-node-id="${node.graphId}" data-viz-group="fn-${node.graphId}" points="${num1(node.cx)},${num1(node.y)} ${num1(node.x + node.w)},${num1(node.cy)} ${num1(node.cx)},${num1(node.y + node.h)} ${num1(node.x)},${num1(node.cy)}" fill="${fill}" stroke="${stroke}"/>`)
    else parts.push(`<rect data-node-id="${node.graphId}" data-viz-group="fn-${node.graphId}" x="${num1(node.x)}" y="${num1(node.y)}" width="${num1(node.w)}" height="${num1(node.h)}" rx="${node.kind === 'start' || node.kind === 'end' ? 24 : 6}" fill="${fill}" stroke="${stroke}"/>`)
    let y = node.cy - (node.titleLines.length * 22 + node.noteLines.length * 18) / 2 + 17
    for (const line of node.titleLines) { parts.push(svgText(node.cx, y, line, 16, node.isBranch ? PALETTE.ink : '#FFFFFF', 600, 'middle', 'fn-' + node.graphId)); y += 22 }
    for (const line of node.noteLines) { parts.push(svgText(node.cx, y, line, 13, node.isBranch ? PALETTE.ink : '#FFFFFF', 400, 'middle', 'fn-' + node.graphId)); y += 18 }
  }
  return parts
}

function renderSvg(layout) {
  if (layout.scene) return sceneSvg(layout)
  const parts = []
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" font-family="MiSans,'Microsoft YaHei','PingFang SC',sans-serif">`)
  parts.push(`<rect x="0" y="0" width="${layout.width}" height="${layout.height}" fill="#FFFFFF"/>`)
  for (const [index, line] of (layout.titleLines || [layout.title]).entries()) parts.push(svgText(layout.width / 2, 56 + index * 26, line, layout.titleFontSize, PALETTE.ink, 600, 'middle'))
  if (layout.graphEdges) return parts.concat(directedFlowSvg(layout), '</svg>', '').join('\n')

  if (layout.kind === 'timeline') {
    parts.push(`<line x1="${num1(layout.width / 2)}" y1="120" x2="${num1(layout.width / 2)}" y2="${num1(layout.height - 30)}" stroke="${PALETTE.line}" stroke-width="3"/>`)
    for (const node of layout.nodes) {
      const cardRight = node.x + node.w
      parts.push(`<line x1="${num1(node.spineX)}" y1="${num1(node.cy)}" x2="${num1(node.side === 'right' ? node.x : cardRight)}" y2="${num1(node.cy)}" stroke="${PALETTE.line}" stroke-width="1.5"/>`)
      parts.push(`<circle cx="${num1(node.spineX)}" cy="${num1(node.cy)}" r="7" fill="${PALETTE.person[0]}" stroke="${PALETTE.person[1]}"/>`)
      const dateY = node.y + 24; const titleY = dateY + 22; const noteY = titleY + 20
      parts.push(svgText(node.x, dateY, node.date, 14, PALETTE.person[0], 600))
      parts.push(svgText(node.x, titleY, node.title, 16, PALETTE.ink, 400))
      if (node.note !== '') parts.push(svgText(node.x, noteY, node.note, 13, PALETTE.muted, 400))
    }
  } else if (layout.kind === 'relation_graph') {
    for (const edge of layout.edges) {
      const evidence = edge.evidence?.length ? ` data-evidence-ids="${evidenceIndexes(edge)}"` : ''
      const relationId = edge.relationId ? ` data-relation-id="${xmlEsc(edge.relationId)}"` : ''
      parts.push(`<line data-edge-id="${edge.id}"${evidence}${relationId} x1="${num1(edge.a.cx)}" y1="${num1(edge.a.cy)}" x2="${num1(edge.b.cx)}" y2="${num1(edge.b.cy)}" stroke="${PALETTE.line}" stroke-width="1.6"/>`)
      if (edge.label !== '') {
        if (edge.leader) parts.push(`<line x1="${num1(edge.anchorX)}" y1="${num1(edge.anchorY)}" x2="${num1(edge.mx)}" y2="${num1(edge.my)}" stroke="${PALETTE.line}" stroke-width="0.7" stroke-dasharray="3 3"/>`)
        const box = edge.labelBox
        parts.push(`<rect data-label-id="${edge.id}" data-viz-group="rl-${edge.id}" x="${num1(box.x)}" y="${num1(box.y)}" width="${num1(box.w)}" height="${num1(box.h)}" fill="#FFFFFF" opacity="0.96"/>`)
        edge.lines.forEach((line, index) => parts.push(svgText(edge.mx, box.y + 17 + index * 18, line, 13, PALETTE.muted, 400, 'middle', 'rl-' + edge.id)))
      }
    }
    for (const node of layout.nodes) {
      const [fill, stroke] = PALETTE[node.kind]
      parts.push(`<rect data-node-id="${xmlEsc(node.id)}" data-viz-group="rn-${node.i}" x="${num1(node.x)}" y="${num1(node.y)}" width="${node.w}" height="${node.h}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="1.2"/>`)
      node.lines.forEach((line, index) => parts.push(svgText(node.cx, node.cy - (node.lines.length - 1) * 10 + 5 + index * 20, line, 15, '#FFFFFF', 600, 'middle', 'rn-' + node.i)))
    }
  } else {
    // flowchart：主链形状 + 步进箭头 + 分支侧支盒
    const arrow = (x1, y1, x2, y2) => {
      parts.push(`<line x1="${num1(x1)}" y1="${num1(y1)}" x2="${num1(x2)}" y2="${num1(y2 - 7)}" stroke="${PALETTE.line}" stroke-width="1.8"/>`)
      parts.push(`<polygon points="${num1(x2 - 5)},${num1(y2 - 8)} ${num1(x2 + 5)},${num1(y2 - 8)} ${num1(x2)},${num1(y2)}" fill="${PALETTE.line}"/>`)
    }
    for (let i = 0; i < layout.nodes.length; i++) {
      const node = layout.nodes[i]
      const [fill, stroke] = node.kind === 'start' || node.kind === 'end' ? PALETTE.org : node.kind === 'decision' ? PALETTE.property : PALETTE.person
      if (node.kind === 'decision') {
        const cx = node.cx; const cy = node.cy
        const hw = node.w / 2; const hh = node.h / 2
        parts.push(`<polygon points="${num1(cx)},${num1(cy - hh)} ${num1(cx + hw)},${num1(cy)} ${num1(cx)},${num1(cy + hh)} ${num1(cx - hw)},${num1(cy)}" fill="${fill}" stroke="${stroke}"/>`)
        parts.push(svgText(cx, cy + 5, node.title, 16, '#FFFFFF', 600, 'middle'))
      } else {
        const rx = node.kind === 'start' || node.kind === 'end' ? 24 : 6
        parts.push(`<rect x="${num1(node.x)}" y="${num1(node.y)}" width="${node.w}" height="${node.h}" rx="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="1.2"/>`)
        parts.push(svgText(node.cx, node.cy + 5, node.title, 16, '#FFFFFF', 600, 'middle'))
        if (node.note !== '') parts.push(svgText(node.cx, node.cy + 26, node.note, 13, '#FFFFFF', 400, 'middle'))
      }
      const next = layout.nodes[i + 1]
      if (next !== undefined) arrow(node.cx, node.y + node.h, next.cx, next.y)
      // 分支侧支盒 + 连接线 + 标签
      const stepBranches = layout.branches.filter((b) => b.stepIndex === node.i)
      for (const b of stepBranches) {
        const bx = b.x; const by = b.y
        parts.push(`<line x1="${num1(node.x + node.w)}" y1="${num1(node.cy)}" x2="${num1(bx)}" y2="${num1(by + 22)}" stroke="${PALETTE.line}" stroke-width="1.5"/>`)
        parts.push(svgText((node.x + node.w + bx) / 2, node.cy - 6, b.label, 13, PALETTE.muted, 600, 'middle'))
        parts.push(`<rect x="${num1(bx)}" y="${num1(by)}" width="${b.w}" height="${b.h}" rx="6" fill="${PALETTE.branchBg}" stroke="${PALETTE.line}"/>`)
        parts.push(svgText(bx + 10, by + 18, b.title, 13, PALETTE.ink, 600))
        if (b.note !== '') parts.push(svgText(bx + 10, by + 36, b.note, 12, PALETTE.muted, 400))
      }
    }
  }
  parts.push('</svg>')
  return `${parts.join('\n')}\n`
}

/* ----------------------------------------------------------- mermaid 面 ---- */

function mmdText(s) {
  return String(s).replace(/"/g, `'`).replace(/\|/g, '/').replace(/\s*\n\s*/g, ' ')
}

/** timeline 段文本额外转义半角冒号（mermaid timeline 以 : 分节，正文冒号
 * 会被误读成子事件分节）。 */
function mmdTimelineText(s) {
  return mmdText(s).replace(/:/g, '：')
}

/** mermaid DSL：timeline / flowchart TD（关系图=flowchart TD 带标签连线）。
 * 三指令词均在壳 MermaidDiagram.tsx 指令词闭集内（回投在役面）。 */
export function renderMmd(layout, input) {
  const lines = []
  if (layout.kind === 'timeline') {
    lines.push('timeline', `    title ${mmdTimelineText(layout.title)}`)
    for (const node of layout.nodes) lines.push(`    ${node.date} : ${mmdTimelineText(node.title)}${node.note !== '' ? ` : ${mmdTimelineText(node.note)}` : ''}`)
  } else if (layout.kind === 'relation_graph') {
    lines.push('flowchart TD')
    for (const node of layout.nodes) lines.push(`    N${node.i}["${mmdText(node.label)}（${ENTITY_KINDS[node.kind]}）"]`)
    for (const edge of layout.edges) lines.push(`    N${edge.a.i} ---${edge.label !== '' ? `|"${mmdText(edge.label)}"|` : ''}--- N${edge.b.i}`)
  } else {
    lines.push('flowchart TD')
    const decl = (node) => {
      if (node.kind === 'decision') return `S${node.i}{"${mmdText(node.title)}"}`
      if (node.kind === 'start' || node.kind === 'end') return `S${node.i}(["${mmdText(node.title)}"])`
      return `S${node.i}["${mmdText(node.title)}"]`
    }
    for (const node of layout.nodes) lines.push(`    ${decl(node)}`)
    if (layout.graphEdges) {
      for (const edge of layout.graphEdges) lines.push(`    S${edge.a.i} -->${edge.label ? `|"${mmdText(edge.label)}"|` : ''} S${edge.b.i}`)
    } else for (let i = 0; i < layout.nodes.length - 1; i++) lines.push(`    S${i} --> S${i + 1}`)
    for (const b of layout.branches) {
      const bid = `B${b.stepIndex}_${b.lane}`
      lines.push(`    ${bid}["${mmdText(b.title)}"]`)
      lines.push(`    S${b.stepIndex} -->|"${mmdText(b.label)}"| ${bid}`)
    }
  }
  return `${lines.join('\n')}\n`
}

/* ------------------------------------------------------------ drawio 面 ---- */
// mxGraphModel XML（公开格式）；与 SVG 共用同一几何（坐标 1:1）。
// 时间线=每事件一个文本节点（装饰轴/连接线不移植，具名口径）。

const DRAWIO_NODE_STYLE = 'rounded=1;whiteSpace=wrap;html=1;'
const DRAWIO_TEXT_STYLE = 'text;html=1;strokeColor=none;fillColor=none;align=center;verticalAlign=middle;fontSize=22;fontStyle=1'
const DRAWIO_EDGE_STYLE = 'edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;'

function drawioVertex(id, value, x, y, w, h, style, wrapped = false) {
  return `<mxCell id="${xmlEsc(id)}" value="${xmlEsc(wrapped ? value : xmlEsc(value))}" style="${xmlEsc(style)}" vertex="1" parent="1"><mxGeometry x="${num1(x)}" y="${num1(y)}" width="${num1(w)}" height="${num1(h)}" as="geometry"/></mxCell>`
}

function drawioEdge(id, value, source, target) {
  return `<mxCell id="${xmlEsc(id)}" value="${xmlEsc(xmlEsc(value))}" style="${xmlEsc(DRAWIO_EDGE_STYLE)}" edge="1" parent="1" source="${xmlEsc(source)}" target="${xmlEsc(target)}"><mxGeometry relative="1" as="geometry"/></mxCell>`
}

function routedDrawioEdge(id, edge, source, target, directed, extraAttrs = '') {
  const points = edge.points || [{ x: edge.a.cx, y: edge.a.cy }, { x: edge.b.cx, y: edge.b.cy }]
  const lengths = points.slice(1).map((point, i) => Math.hypot(point.x - points[i].x, point.y - points[i].y))
  let distance = lengths.reduce((a, b) => a + b, 0) / 2, middle = points[0]
  for (const [i, length] of lengths.entries()) {
    if (distance > length) { distance -= length; continue }
    const ratio = length ? distance / length : 0
    middle = { x: points[i].x + (points[i + 1].x - points[i].x) * ratio, y: points[i].y + (points[i + 1].y - points[i].y) * ratio }; break
  }
  const box = edge.labelBox, first = points[0], last = points.at(-1)
  const style = `edgeStyle=none;html=1;whiteSpace=wrap;fontFamily=MiSans;fontSize=13;labelBackgroundColor=#FFFFFF;labelWidth=${box?.w || 200};endArrow=${directed ? 'block' : 'none'};exitPerimeter=0;entryPerimeter=0;exitX=${(first.x - edge.a.x) / edge.a.w};exitY=${(first.y - edge.a.y) / edge.a.h};entryX=${(last.x - edge.b.x) / edge.b.w};entryY=${(last.y - edge.b.y) / edge.b.h};`
  return `<mxCell id="${id}"${extraAttrs} value="${xmlEsc(edge.lines.map(xmlEsc).join('<br>'))}" style="${style}" edge="1" parent="1" source="${xmlEsc(source)}" target="${xmlEsc(target)}"><mxGeometry relative="1" as="geometry"><Array as="points">${points.slice(1, -1).map(point => `<mxPoint x="${num1(point.x)}" y="${num1(point.y)}"/>`).join('')}</Array>${box ? `<mxPoint x="${num1(box.x + box.w / 2 - middle.x)}" y="${num1(box.y + box.h / 2 - middle.y)}" as="offset"/>` : ''}</mxGeometry></mxCell>`
}

function drawioDocument(layout, cells) {
  return [
    '<mxfile host="juscite-viz">',
    `<diagram id="D1" name="${xmlEsc(layout.title)}">`,
    `<mxGraphModel dx="800" dy="600" grid="0" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${layout.width}" pageHeight="${layout.height}" math="0" shadow="0">`,
    '<root>',
    '<mxCell id="0"/>',
    '<mxCell id="1" parent="0"/>',
    ...cells,
    '</root>',
    '</mxGraphModel>',
    '</diagram>',
    '</mxfile>',
    '',
  ].join('\n')
}

function renderDrawio(layout) {
  if (layout.scene) return sceneDrawio(layout)
  const cells = [drawioVertex('dvi-title', layout.title, layout.width / 2 - 200, 10, 400, 40, DRAWIO_TEXT_STYLE)]
  if (layout.kind === 'timeline') {
    for (const node of layout.nodes) {
      // id 全部加前缀（用户实体/步骤 id 不与保留位碰撞）。
      cells.push(drawioVertex(`tl-${node.id}`, node.note !== '' ? `${node.date} — ${node.title}：${node.note}` : `${node.date} — ${node.title}`, node.x, node.y, node.w, node.h, DRAWIO_NODE_STYLE))
    }
  } else if (layout.kind === 'relation_graph') {
    for (const node of layout.nodes) {
      const [fill, stroke] = PALETTE[node.kind]
      cells.push(drawioVertex(`n-${node.id}`, node.lines.map(xmlEsc).join('<br>'), node.x, node.y, node.w, node.h, `${DRAWIO_NODE_STYLE}fillColor=${fill};strokeColor=${stroke};fontColor=#FFFFFF;fontSize=15;fontFamily=MiSans;`, true))
    }
    for (const edge of layout.edges) {
      const evidence = edge.evidence?.length ? ` data-evidence-ids="${evidenceIndexes(edge)}"` : ''
      const relationId = edge.relationId ? ` data-relation-id="${xmlEsc(edge.relationId)}"` : ''
      cells.push(routedDrawioEdge(`e-${edge.id}`, edge, `n-${edge.a.id}`, `n-${edge.b.id}`, false, evidence + relationId))
      if (edge.leader) cells.push(`<mxCell id="callout-${edge.id}" edge="1" parent="1" style="endArrow=none;dashed=1;strokeWidth=0.7;"><mxGeometry relative="1" as="geometry"><mxPoint x="${num1(edge.anchorX)}" y="${num1(edge.anchorY)}" as="sourcePoint"/><mxPoint x="${num1(edge.mx)}" y="${num1(edge.my)}" as="targetPoint"/></mxGeometry></mxCell>`)
    }
  } else {
    if (layout.graphEdges) {
      for (const node of layout.nodes) {
        const [fill, stroke] = node.isBranch ? [PALETTE.branchBg, PALETTE.line] : node.kind === 'start' || node.kind === 'end' ? PALETTE.org : node.kind === 'decision' ? PALETTE.property : PALETTE.person
        const shape = node.kind === 'decision' ? 'rhombus;' : `rounded=1;arcSize=${node.kind === 'start' || node.kind === 'end' ? 50 : 10};`
        cells.push(drawioVertex('s-' + node.graphId, [...node.titleLines, ...node.noteLines].map(xmlEsc).join('<br>'), node.x, node.y, node.w, node.h, `${shape}html=1;whiteSpace=wrap;fontFamily=MiSans;fontSize=16;fillColor=${fill};strokeColor=${stroke};fontColor=${node.isBranch ? PALETTE.ink : '#FFFFFF'};`, true))
      }
      for (const edge of layout.graphEdges) cells.push(routedDrawioEdge(edge.id, edge, 's-' + edge.a.graphId, 's-' + edge.b.graphId, true))
      return drawioDocument(layout, cells)
    }
    for (const node of layout.nodes) {
      const [fill, stroke] = node.kind === 'start' || node.kind === 'end' ? PALETTE.org : node.kind === 'decision' ? PALETTE.property : PALETTE.person
      const style = node.kind === 'decision'
        ? `rhombus;whiteSpace=wrap;html=1;fillColor=${fill};strokeColor=${stroke};fontColor=#FFFFFF;`
        : node.kind === 'start' || node.kind === 'end'
          ? `${DRAWIO_NODE_STYLE}arcSize=50;fillColor=${fill};strokeColor=${stroke};fontColor=#FFFFFF;`
          : `${DRAWIO_NODE_STYLE}fillColor=${fill};strokeColor=${stroke};fontColor=#FFFFFF;`
      cells.push(drawioVertex(`s-${node.id}`, node.note !== '' ? `${node.title}（${node.note}）` : node.title, node.x, node.y, node.w, node.h, style))
    }
    for (let i = 0; i < layout.nodes.length - 1; i++) cells.push(drawioEdge(`se-${i}`, '', `s-${layout.nodes[i].id}`, `s-${layout.nodes[i + 1].id}`))
    for (const b of layout.branches) {
      cells.push(drawioVertex(`b-${b.stepIndex}-${b.lane}`, b.title, b.x, b.y, b.w, b.h, `${DRAWIO_NODE_STYLE}fillColor=${PALETTE.branchBg};strokeColor=${PALETTE.line};`))
      cells.push(drawioEdge(`be-${b.stepIndex}-${b.lane}`, b.label, `s-${b.step}`, `b-${b.stepIndex}-${b.lane}`))
    }
  }
  return drawioDocument(layout, cells)
}

/* --------------------------------------------------------------- vsdx 面 --- */
// Visio OPC 最小件（stored ZIP，固定时间戳=字节确定性）：[Content_Types].xml
// （首件）/ _rels/.rels / visio/document.xml / visio/pages/pages.xml +
// page1.xml(+rels)。形状=几何+Text（in 坐标=Y 向上取反）。探针验 OPC/XML/形状；
// 本轮合成件另经 LibreOffice 实际导入/渲染，范围见 README，未认证 Visio 桌面。

/** CRC32（ZIP 规范多项式 0xEDB88320）。 */
function crc32(buf) {
  let table = crc32.table
  if (table === undefined) {
    table = new Int32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[n] = c
    }
    crc32.table = table
  }
  let crc = -1
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff]
  return (crc ^ -1) >>> 0
}

/** 确定性 stored-ZIP 写出（固定 DOS 时间 1980-01-01；条目序=调用序）。 */
export function zipStore(entries) {
  const chunks = []
  const central = []
  let offset = 0
  for (const [name, data] of entries) {
    const nameBuf = Buffer.from(name, 'utf8')
    const crc = crc32(data)
    const local = Buffer.alloc(30 + nameBuf.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4) // version needed
    local.writeUInt16LE(0x0800, 6) // UTF-8 flag
    local.writeUInt16LE(0, 8) // stored
    local.writeUInt16LE(0, 10); local.writeUInt16LE(0x21, 12) // 1980-01-01
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    nameBuf.copy(local, 30)
    chunks.push(local, Buffer.from(data))
    const cen = Buffer.alloc(46 + nameBuf.length)
    cen.writeUInt32LE(0x02014b50, 0)
    cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6)
    cen.writeUInt16LE(0x0800, 8)
    cen.writeUInt16LE(0, 10)
    cen.writeUInt16LE(0, 12); cen.writeUInt16LE(0x21, 14)
    cen.writeUInt32LE(crc, 16)
    cen.writeUInt32LE(data.length, 20)
    cen.writeUInt32LE(data.length, 24)
    cen.writeUInt16LE(nameBuf.length, 28)
    cen.writeUInt32LE(offset, 42)
    nameBuf.copy(cen, 46)
    central.push(cen)
    offset += local.length + data.length
  }
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(central.reduce((s, c) => s + c.length, 0), 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...chunks, ...central, eocd])
}

function renderVsdx(layout, svg) {
  return zipStore(visioParts(layout, svg))
}

/* --------------------------------------------------------------- HTML 面 --- */
// 自包含文档：内嵌 SVG + mermaid 源码块；零 CDN/零网络（M21 离线纪律）。

function htmlEsc(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function renderHtml(layout, svg, mmd) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${htmlEsc(layout.title)}</title>
<style>
  body { font-family: MiSans,'Microsoft YaHei','PingFang SC',sans-serif; margin: 24px auto; max-width: 1200px; background: #F5F6F7; color: #1F2933; }
  h1 { font-size: 22px; } h2 { font-size: 16px; color: #64707D; }
  .card { background: #FFFFFF; border: 1px solid #DDE2E7; border-radius: 8px; padding: 16px; overflow-x: auto; }
  pre { background: #F2F5F8; border-radius: 6px; padding: 12px; font-size: 13px; white-space: pre-wrap; }
  .meta { color: #64707D; font-size: 13px; }
</style>
</head>
<body>
<h1>${htmlEsc(layout.title)}</h1>
<p class="meta">juscite viz · ${htmlEsc(layout.kind)} · 自包含离线 HTML（内嵌 SVG，零外部资源）</p>
<div class="card">
${svg.trim()}
</div>
<h2>Mermaid 源码（可回投壳内消息渲染面）</h2>
<pre><code>${htmlEsc(mmd)}</code></pre>
</body>
</html>
`
}

/* ------------------------------------------------------------- 入参三核 ---- */

function normalizeFormats(args) {
  const raw = args?.formats
  if (raw === undefined || raw === null) return [...DEFAULT_FORMATS]
  if (!Array.isArray(raw) || raw.length === 0) throw vizError('formats 必须是非空数组（闭集：' + FORMATS.join('/') + '）')
  const seen = new Set()
  for (const f of raw) {
    if (!FORMATS.includes(f)) throw vizError(`未知导出格式：${String(f)}（闭集：${FORMATS.join('/')}）`)
    if (seen.has(f)) throw vizError(`formats 重复：${String(f)}`)
    seen.add(f)
  }
  return FORMATS.filter((f) => seen.has(f))
}

function normalizeTimeline(args) {
  return normalizeTimelineInput(args)
}

// P09-W06：关系扩展字段白名单（显式点名，未知键一律丢弃；缺省不发射，旧输入形状不变）。
const RELATION_TEXT_FIELDS = [
  ['relationId', 120], ['type', 80], ['direction', 20], ['basis', 80], ['status', 40],
  ['documentId', 200], ['locator', 200], ['currency', 12], ['sourceRevision', 40],
]
const RELATION_ID_LIST_FIELDS = [['sourceIds', 40, 120], ['annotationIds', 40, 120], ['transactionIds', 200, 120]]
const EVIDENCE_FIELDS = { documentId: 200, locator: 200, quote: 2000 }

function relationExtras(r, i) {
  const extra = {}
  for (const [key, cap] of RELATION_TEXT_FIELDS) {
    if (r?.[key] === undefined || r?.[key] === null) continue
    const value = optionalBounded(r[key], cap, `relations[${i}].${key}`)
    if (value !== '') extra[key] = value
  }
  for (const [key, cap, itemCap] of RELATION_ID_LIST_FIELDS) {
    const raw = r?.[key]
    if (raw === undefined || raw === null) continue
    if (!Array.isArray(raw)) throw vizError(`relations[${i}].${key} 必须是数组`)
    if (raw.length > cap) throw vizError(`relations[${i}].${key} 最多 ${cap} 项`)
    extra[key] = raw.map((item, k) => bounded(item, itemCap, `relations[${i}].${key}[${k}]`))
  }
  if (r?.count !== undefined && r?.count !== null) {
    if (!Number.isSafeInteger(r.count) || r.count < 0) throw vizError(`relations[${i}].count 须为非负整数`)
    extra.count = r.count
  }
  if (r?.evidence !== undefined && r?.evidence !== null) {
    if (!Array.isArray(r.evidence)) throw vizError(`relations[${i}].evidence 必须是数组（{documentId,locator,quote}）`)
    if (r.evidence.length > 50) throw vizError(`relations[${i}].evidence 最多 50 项`)
    extra.evidence = r.evidence.map((item, k) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw vizError(`relations[${i}].evidence[${k}] 须为对象`)
      const out = {}
      for (const [field, cap] of Object.entries(EVIDENCE_FIELDS)) {
        if (item[field] === undefined || item[field] === null) continue
        const value = optionalBounded(item[field], cap, `relations[${i}].evidence[${k}].${field}`)
        if (field === 'documentId' && value === '') throw vizError(`relations[${i}].evidence[${k}].documentId 不能为空`)
        out[field] = value
      }
      if (out.documentId === undefined && out.locator === undefined) throw vizError(`relations[${i}].evidence[${k}] 缺少 documentId/locator`)
      return out
    })
  }
  return extra
}

/** Evidence index list rendered into SVG/drawio data-evidence-ids for click-back. */
function evidenceIndexes(edge) {
  return (edge.evidence ?? []).map((_, index) => index).join(',')
}

function normalizeRelationGraph(args) {
  const title = optionalBounded(args?.title, LIMITS.title, 'title')
  const entities = args?.entities
  if (!Array.isArray(entities) || entities.length === 0) throw vizError('entities 必须是非空数组（{id,label,kind?}）')
  if (entities.length > LIMITS.entities) throw vizError(`关系图一次最多 ${LIMITS.entities} 个实体（收到 ${entities.length}）`)
  const seen = new Set()
  const normalizedEntities = entities.map((e, i) => {
    const id = bounded(e?.id, LIMITS.id, `entities[${i}].id`)
    if (seen.has(id)) throw vizError(`实体 id 重复：${id}`)
    seen.add(id)
    return { id, label: bounded(e?.label, LIMITS.label, `entities[${i}].label`), kind: closedEnum(e?.kind, Object.keys(ENTITY_KINDS), `entities[${i}].kind`, 'other') }
  })
  const relations = args?.relations
  if (relations !== undefined && relations !== null && !Array.isArray(relations)) throw vizError('relations 必须是数组（{source,target,label?}）')
  const normalizedRelations = (relations ?? []).map((r, i) => {
    const source = bounded(r?.source, LIMITS.id, `relations[${i}].source`)
    const target = bounded(r?.target, LIMITS.id, `relations[${i}].target`)
    if (source === target) throw vizError(`relations[${i}] 自环（source===target=${source}）`)
    if (!seen.has(source)) throw vizError(`relations[${i}].source 引用未知实体：${source}`)
    if (!seen.has(target)) throw vizError(`relations[${i}].target 引用未知实体：${target}`)
    return { source, target, label: optionalBounded(r?.label, LIMITS.label, `relations[${i}].label`), ...relationExtras(r, i) }
  })
  if (normalizedRelations.length > LIMITS.relations) throw vizError(`关系一次最多 ${LIMITS.relations} 条（收到 ${normalizedRelations.length}）`)
  return { title: title === '' ? '关系图' : title, entities: normalizedEntities, relations: normalizedRelations }
}

function normalizeFlowchart(args) {
  const title = optionalBounded(args?.title, LIMITS.title, 'title')
  const steps = args?.steps
  if (!Array.isArray(steps) || steps.length === 0) throw vizError('steps 必须是非空数组（{id,title,note?,kind?,branches?}）')
  if (steps.length > LIMITS.steps) throw vizError(`流程一次最多 ${LIMITS.steps} 步（收到 ${steps.length}）`)
  const seen = new Set()
  const normalized = steps.map((s, i) => {
    const id = bounded(s?.id, LIMITS.id, `steps[${i}].id`)
    if (seen.has(id)) throw vizError(`步骤 id 重复：${id}`)
    seen.add(id)
    const branchesRaw = s?.branches
    if (branchesRaw !== undefined && branchesRaw !== null && !Array.isArray(branchesRaw)) throw vizError(`steps[${i}].branches 必须是数组`)
    const branches = (branchesRaw ?? []).map((b, k) => ({
      label: bounded(b?.label, LIMITS.branchLabel, `steps[${i}].branches[${k}].label`),
      title: bounded(b?.title, LIMITS.eventTitle, `steps[${i}].branches[${k}].title`),
      note: optionalBounded(b?.note, LIMITS.note, `steps[${i}].branches[${k}].note`),
    }))
    if (branches.length > LIMITS.branches) throw vizError(`steps[${i}] 分支最多 ${LIMITS.branches} 条（收到 ${branches.length}）`)
    return {
      id,
      title: bounded(s?.title, LIMITS.eventTitle, `steps[${i}].title`),
      note: optionalBounded(s?.note, LIMITS.note, `steps[${i}].note`),
      kind: closedEnum(s?.kind, STEP_KINDS, `steps[${i}].kind`, 'process'),
      branches,
    }
  })
  let edges
  if (args?.edges !== undefined) {
    if (!Array.isArray(args.edges)) throw vizError('edges 必须是数组（{source,target,label?}）')
    if (args.edges.length > LIMITS.relations) throw vizError(`流程连接一次最多 ${LIMITS.relations} 条`)
    edges = args.edges.map((edge, i) => {
      const source = bounded(edge?.source, LIMITS.id, `edges[${i}].source`), target = bounded(edge?.target, LIMITS.id, `edges[${i}].target`)
      if (!seen.has(source) || !seen.has(target)) throw vizError(`edges[${i}] 引用未知步骤`)
      return { source, target, label: optionalBounded(edge?.label, LIMITS.label, `edges[${i}].label`) }
    })
  }
  return { title: title === '' ? '流程图' : title, steps: normalized, ...(edges ? { edges } : {}) }
}

const RENDERERS = {
  timeline: { normalize: normalizeTimeline, layout: layoutTimeline, mermaid: true },
  relation_graph: { normalize: normalizeRelationGraph, layout: layoutRelationGraph, mermaid: true },
  flowchart: { normalize: normalizeFlowchart, layout: layoutFlowchart, mermaid: true },
}

function editablePptx(svg, signal, layout) {
  let command = process.env.JUSCITE_OFFICE_PYTHON
  if (!command) for (const root of (process.env.JUSCITE_SKILL_ROOTS || '').split(delimiter).filter(Boolean)) {
    const bundled = join(root, '..', 'office-runtime', 'python', 'python.exe')
    if (existsSync(bundled)) { command = bundled; break }
  }
  if (!command && process.argv[1]?.includes('app.asar.unpacked')) throw vizError('随包Office Python缺失，请修复安装', 503)
  command ||= process.platform === 'win32' ? 'py' : 'python3'
  const inherited = new Set(['path', 'systemroot', 'windir', 'temp', 'tmp', 'pathext', 'localappdata', 'programfiles', 'programfiles(x86)'])
  return new Promise((resolveResult, reject) => {
    const child = spawn(command, [...(/(?:^|[\\/])py(?:\.exe)?$/i.test(command) ? ['-3'] : []), '-I', '-B', '-X', 'utf8', fileURLToPath(new URL('./editable-worker.py', import.meta.url))], {
      windowsHide: true, signal, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => inherited.has(key.toLowerCase()))), PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' },
    })
    let stdout = '', failure
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', () => {})
    child.on('error', error => { failure = error })
    child.stdin.on('error', error => { failure = error })
    child.on('close', code => {
      if (signal?.aborted) { reject(vizError('图件生成已取消', 409)); return }
      if (failure || code !== 0) { reject(vizError('本机可编辑导出引擎不可用，请检查Office运行环境', 503)); return }
      try {
        const result = JSON.parse(stdout)
        if (result.ok !== true) throw new Error('editable_export_failed')
        resolveResult(Buffer.from(result.contentBase64, 'base64'))
      } catch { reject(vizError('本机可编辑导出未返回有效文件', 503)) }
    })
    // Page cuts preserve complete rows and the SVG geometry/font size.
    const pages = [], header = layout.kind === 'timeline' ? 148 : 100
    const tiled = Boolean((layout.graphEdges || layout.kind === 'relation_graph') && Math.max(layout.width, layout.height) > 5376)
    if (!tiled && layout.kind !== 'relation_graph' && layout.height > 1000) {
      let top = header
      const rows = [...new Set(layout.nodes.map(node => node.y))].sort((a, b) => a - b)
      for (const y of rows) {
        const bottom = Math.max(...layout.nodes.filter(node => node.y === y).map(node => node.y + node.h))
        if (bottom - top > 740 && y > top) { pages.push({ top, bottom: y }); top = y }
      }
      pages.push({ top, bottom: layout.height })
    }
    child.stdin.end(JSON.stringify({ svg, pages, header, tiled }))
  })
}

/** 共用渲染/落盘核：校验 → 布局 → 五面写出 → 内容寻址文件名。 */
export async function renderAndExport(type, args, signal) {
  const spec = RENDERERS[type]
  if (!Object.hasOwn(RENDERERS, type)) throw vizError(`未知图型：${type}（闭集：${Object.keys(RENDERERS).join('/')}）`, 404)
  const formats = normalizeFormats(args)
  const normalized = spec.normalize(args)
  const hash = diagramHash(canonicalJson({ type, ...normalized, ...(args.projection?{master:args}:{}) }))
  if (type === 'timeline' && args?.action === 'plan') return { diagram: type, title: normalized.title, hash, dir: resolveArtifactsDir(),
    counts: { events: normalized.events.length, periods: normalized.spans.length }, formats: [], files: [], mermaid: '', plan: {...(normalized.projection?.included===0?{capacities:[],mode:'numbered'}:timelinePlan(normalized)),projection:normalized.projection} }
  const layout = spec.layout(normalized)
  const mmd = renderMmd(layout, normalized)
  const svg = renderSvg(layout)
  const html = renderHtml(layout, svg, mmd)
  const drawio = renderDrawio(layout)
  const vsdx = renderVsdx(layout, svg)
  const pptx = formats.includes('pptx') ? await editablePptx(svg, signal, layout) : undefined
  const contents = { svg, html, drawio, mmd, vsdx, pptx, trace: traceMarkdown(layout) }
  if(normalized.projection){
    const meta=layout.trace.map(({sourceVersion,pageSpan,screening,sourceFactType,analysisSource})=>({sourceVersion,pageSpan,screening,sourceFactType,analysisSource}))
    contents.trace+='\n\n### 来源版本、页段、筛查及分析依据（与表格同序）\n'+meta.map(row=>'    '+JSON.stringify(row)).join('\n')
  }
  const dir = resolveArtifactsDir()
  await mkdir(dir, { recursive: true })
  const files = []
  for (const format of formats) {
    if (signal?.aborted) throw vizError('图件生成已取消', 409)
    const path = join(dir, `${type}-${hash}${FORMAT_EXT[format]}`)
    const content = contents[format]
    const buf = typeof content === 'string' ? Buffer.from(content, 'utf8') : content
    await writeFile(path, buf)
    files.push({ format, path, bytes: buf.length })
  }
  const result = {
    diagram: type,
    title: layout.title,
    hash,
    dir,
    counts: layout.counts,
    formats,
    files,
    mermaid: mmd,
  }
  if(normalized.projection)result.projection=normalized.projection
  if (layout.capacities) Object.assign(result, { mode: layout.mode, capacities: layout.capacities, warnings: layout.warnings })
  await writeFile(join(dir, `${type}-${hash}.input.json`), canonicalJson({ type, input: args, result }) + '\n', 'utf8')
  return result
}

export function createVizService() {
  const pending = new Map(); let sequence = 0, closed = false
  const run = (type, args, requestId = 'tool-' + ++sequence) => {
    if (closed) throw vizError('图件服务已关闭', 503)
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(requestId)) throw vizError('图件请求编号无效')
    if (pending.has(requestId)) throw vizError('同一图件请求仍在处理', 409)
    const controller = new AbortController()
    const operation = renderAndExport(type, args, controller.signal).finally(() => pending.delete(requestId))
    pending.set(requestId, { controller, operation }); return operation
  }
  return { run,
    cancel(id) { const current = pending.get(id); if (!current) throw vizError('图件请求已结束或不存在', 404); current.controller.abort(); return current.operation.catch(() => ({ ok: true, cancelled: true })) },
    async close() { closed = true; const current = [...pending.values()]; current.forEach(row => row.controller.abort()); await Promise.allSettled(current.map(row => row.operation)) },
  }
}

/* ------------------------------------------------------- P13-W179 课件画布 -- */
/* 四个叶子：/start 建 job、/command 白名单闭集（open/save/compose/export）经现 vizRunner 通道跑
 * studio.py --request 模式（随包解释器、无端口/无监听）、/status、/artifact（jobId+文件名白名单）。
 * 输入/项目 ID/输出全部限定在 resolveArtifactsDir()/courseware/<jobId>/ 内；DOCX 目标格式走现
 * docs 真正 DOCX 通道（/write/export from-markdown），CSV 仍标 CSV 不冒 DOC。 */
const COURSEWARE_COMMANDS = new Set(['open', 'save', 'compose', 'export'])
const COURSEWARE_ARTIFACT = /^(?:exports\/)?[^\\/:*?"<>|\u0000-\u001f]{1,120}\.(pptx|docx|csv|svg)$/i
const COURSEWARE_MIME = {
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  csv: 'text/csv;charset=utf-8', svg: 'image/svg+xml',
}
function coursewareJobId(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)) throw vizError('未找到该课件作业', 404)
  return value.toLowerCase()
}
function safeCoursewareName(name) {
  if (typeof name !== 'string' || name.includes('..') || !/^[^\\/:*?"<>|\u0000-\u001f]{1,120}\.(pptx|docx|csv)$/i.test(name)) throw vizError('课件产物文件名无效', 502)
  return name
}
function buildCoursewareRequest(command, body) {
  if (!COURSEWARE_COMMANDS.has(command)) throw vizError('课件命令不在白名单（只收 open/save/compose/export）', 400)
  if (command === 'open') return { command }
  if (command === 'save') {
    if (!body.deck || typeof body.deck !== 'object' || Array.isArray(body.deck)) throw vizError('save 需要 deck 对象', 400)
    if (body.base !== undefined && typeof body.base !== 'string') throw vizError('base 要是版本字符串', 400)
    return { command, deck: body.deck, base: body.base ?? '' }
  }
  if (command === 'compose') {
    const out = { command }
    if (Array.isArray(body.ids)) {
      if (body.ids.length > 200 || body.ids.some((v) => typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(v))) throw vizError('ids 要是页 id 列表', 400)
      out.ids = body.ids
    } else if (body.id !== undefined) {
      if (typeof body.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(body.id)) throw vizError('页 id 无效', 400)
      out.id = body.id
    } else {
      const index = body.index ?? body.slide ?? 0
      if (!Number.isSafeInteger(index) || index < 0 || index > 10000) throw vizError('页号无效', 400)
      out.index = index
    }
    return out
  }
  if (typeof body.format !== 'string') throw vizError('export 需要 format（pptx/docx/csv）', 400)
  const out = { command, format: body.format }
  if (body.page !== undefined) {
    if (!Number.isSafeInteger(body.page) || body.page < 0 || body.page > 10000) throw vizError('页号无效', 400)
    out.page = body.page
  }
  if (body.animate !== undefined) out.animate = body.animate !== false
  return out
}

/** 最小真 OOXML DOCX（stored ZIP，word/document.xml 段落）：仅在 docs 技能根于本进程
 * 不可解析时兜底（仍为 .docx 真 DOCX，不是 HTML 伪 .doc）；响应以 engine 如实标注来源。 */
function minimalDocxFromMarkdown(markdown) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const para = (text, bold = false, size = 0) => {
    const rPr = bold || size ? `<w:rPr>${bold ? '<w:b/>' : ''}${size ? `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>` : ''}</w:rPr>` : ''
    return `<w:p><w:r>${rPr}<w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`
  }
  const body = []
  for (const raw of String(markdown).replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) { body.push(para(heading[2], true, Math.max(24, 44 - heading[1].length * 4))); continue }
    if (/^[-*+]\s+/.test(line)) { body.push(para('• ' + line.replace(/^[-*+]\s+/, ''))); continue }
    if (/^>\s?/.test(line)) { body.push(para(line.replace(/^>\s?/, ''))); continue }
    body.push(para(line))
  }
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
  const documentXml = head + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body.join('')
    + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>'
  const contentTypes = head + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
  const rels = head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
  return zipStore([['[Content_Types].xml', Buffer.from(contentTypes, 'utf8')], ['_rels/.rels', Buffer.from(rels, 'utf8')], ['word/document.xml', Buffer.from(documentXml, 'utf8')]])
}

/* ------------------------------------------------------------- 模块四件套 -- */

/**
 * Register the viz plugin tool face（模型工具三件；零 HTTP 面）.
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 */
export function mountViz(ctx, _config) {
  const service = createVizService()
  ctx.effect(() => () => service.close())
  const mime = { svg: 'image/svg+xml', html: 'text/html;charset=utf-8', drawio: 'application/xml', vsdx: 'application/vnd.ms-visio.drawing', mmd: 'text/plain;charset=utf-8', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', md: 'text/markdown;charset=utf-8', json: 'application/json;charset=utf-8' }
  const route = (suffix, methods, handle) => ctx.effect(() => ctx.connection.fetch.register({ path: '/api/juscite-viz/' + suffix, methods, requestBody: 'buffered', async fetch(request) {
    try { const value = await handle(request); return value instanceof Response ? value : Response.json(value) }
    catch (error) { return Response.json({ ok: false, message: error.message }, { status: error.vizStatus || 503 }) }
  } }))
  registerVizClientBundleRoute(route)
  const vizRunner=registerVizRunner(ctx,{route,defineTool,chartDir:join(resolveArtifactsDir(),'chart-directory')})
  registerTimelineJobs(ctx,route,vizRunner,join(resolveArtifactsDir(),'viz-timeline'))
  /* P13-W182 案件看板：运行目录解析与 vizRunner（run.js prepare）同走工作区 viz-runs/<runId>，不另写一套。 */
  const factboardRunDir=(workspace,runId)=>{
    if(typeof runId!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(runId))throw vizError('未找到该次运行',404)
    const dir=join(workspace,'viz-runs',runId)
    if(!existsSync(dir))throw vizError('未找到该次运行',404)
    return dir
  }
  route('factboard/runs',['GET','HEAD'],async request=>{
    const input=Object.fromEntries(new URL(request.url).searchParams)
    const {workspace}=await vizRunner.scope(input.threadId,request)
    const root=join(workspace,'viz-runs')
    const runs=[]
    if(existsSync(root)){
      for(const row of await readdir(root,{withFileTypes:true})){
        if(!row.isDirectory()||row.isSymbolicLink())continue
        const dir=join(root,row.name)
        let html
        try{ html=(await readdir(dir)).find(name=>name.endsWith('.案件看板.html')) }catch{ continue }
        if(!html)continue
        const title=html.slice(0,-'.案件看板.html'.length), base=title+'.base.json'
        const baseMtime=existsSync(join(dir,base))?Math.round((await stat(join(dir,base))).mtimeMs):0
        runs.push({runId:row.name,title,html,base:baseMtime?base:'',baseMtime,generated:Math.round((await stat(join(dir,html))).mtimeMs)})
      }
    }
    runs.sort((a,b)=>b.generated-a.generated)
    return {ok:true,runs}
  })
  route('factboard/save',['POST'],async request=>{
    const body=await request.json()
    const {workspace}=await vizRunner.scope(body.threadId,request)
    const dir=factboardRunDir(workspace,body.runId)
    if(typeof body.name!=='string'||/[\\/]/.test(body.name)||body.name.includes('..')||
      !/\.(?:json|svg|png|csv|html|docx|txt)$/i.test(body.name))throw vizError('文件名无效',400)
    if(typeof body.text!=='string'||Buffer.byteLength(body.text,'utf8')>8*1024*1024)throw vizError('内容超过 8 MB',413)
    const target=join(dir,body.name)
    if(body.name.toLowerCase().endsWith('.base.json')){
      let parsed
      try{ parsed=JSON.parse(body.text) }catch{ throw vizError('底稿必须是 JSON 文本',400) }
      if(parsed?.schema!=='v8-base/1')throw vizError('底稿 schema 必须是 v8-base/1',400)
      if(existsSync(target)&&Number(body.baseMtime)!==Math.round((await stat(target)).mtimeMs))
        throw vizError('底稿已被重新生成',409)
    }
    const tmp=join(dir,'.factboard-'+randomUUID()+'.tmp')
    await writeFile(tmp,body.text,'utf8')
    try{ await rename(tmp,target) }
    catch(error){ await rm(tmp,{force:true}); throw error }
    return {ok:true,name:body.name,bytes:Buffer.byteLength(body.text,'utf8'),baseMtime:Math.round((await stat(target)).mtimeMs)}
  })
  /* P13-W179 课件画布四叶子（job 目录 = resolveArtifactsDir()/courseware/<jobId>/） */
  const coursewareRoot = () => join(resolveArtifactsDir(), 'courseware')
  const coursewareJobs = new Map()
  const coursewareJob = (jobId) => {
    const dir = join(coursewareRoot(), jobId)
    let job = coursewareJobs.get(jobId)
    if (!job) {
      if (!existsSync(dir)) throw vizError('未找到该课件作业', 404)
      job = { dir, running: null, last: null, createdAt: 0 }
      coursewareJobs.set(jobId, job)
    }
    if (!existsSync(dir)) throw vizError('未找到该课件作业', 404)
    return job
  }
  async function cleanupCoursewareTemp(dir) {
    for (const [folder, pattern] of [[join(dir, 'exports'), /^(?:\.tmp-|.*\.viz-new)$/], [dir, /^(?:viz7-|\.courseware-)/]]) {
      try {
        for (const row of await readdir(folder, { withFileTypes: true })) {
          if (pattern.test(row.name)) await rm(join(folder, row.name), { recursive: true, force: true })
        }
      } catch {}
    }
  }
  async function runCoursewarePython(job, payload, signal, controller) {
    const dir = job.dir
    await cleanupCoursewareTemp(dir)
    let script
    try { script = resolveScript('viz-legal-courseware-master', 'scripts/studio.py') }
    catch (error) { throw vizError(error.message || '课件技能未安装', error.vizStatus || 503) }
    const token = randomUUID()
    const reqPath = join(dir, '.courseware-req-' + token + '.json')
    const respPath = join(dir, '.courseware-resp-' + token + '.json')
    await writeFile(reqPath, JSON.stringify({ ...payload, dir }), 'utf8')
    const forward = () => controller.abort()
    if (signal) { if (signal.aborted) controller.abort(); else signal.addEventListener('abort', forward, { once: true }) }
    try {
      const py = await findPython(script.root, dir, controller.signal)
      controller.signal.throwIfAborted()
      const child = spawn(py.executable, ['-I', '-B', '-X', 'utf8', '-c', launcher, script.file, '--request', reqPath, '--response', respPath], {
        shell: false, windowsHide: true, cwd: dir, env: py.env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
      })
      job.running.child = child
      let stderr = ''
      child.stderr.setEncoding('utf8'); child.stderr.on('data', (text) => { stderr = (stderr + text).slice(-4000) })
      child.stdout.setEncoding('utf8'); child.stdout.on('data', () => {})
      let stopping = null
      const abort = () => { if (!stopping) stopping = stopTree(child).catch(() => false) }
      if (controller.signal.aborted) abort(); else controller.signal.addEventListener('abort', abort, { once: true })
      const exitCode = await new Promise((resolve, reject) => {
        child.once('error', reject)
        child.once('close', (code) => resolve(code))
      })
      controller.signal.removeEventListener('abort', abort)
      if (controller.signal.aborted) return { ok: false, cancelled: true, status: 'cancelled', exitCode: null }
      let response = null, respRaw = ''
      try { respRaw = await readFile(respPath, 'utf8'); response = JSON.parse(respRaw) } catch {}
      if (!response || typeof response !== 'object') {
        return { ok: false, status: 'error', exitCode, error: '课件命令没有写出有效响应（exit ' + exitCode + '）' + (stderr ? '：' + stderr.trim().slice(-300) : '') + (respRaw ? '；响应：' + respRaw.slice(0, 300) : '') }
      }
      if (exitCode !== 0 && response.ok !== false) response.ok = false
      response.exitCode = exitCode
      return response
    } catch (error) {
      if (controller.signal.aborted || error?.name === 'AbortError') return { ok: false, cancelled: true, status: 'cancelled', exitCode: null }
      throw error
    } finally {
      if (signal) signal.removeEventListener('abort', forward)
      await rm(reqPath, { force: true }); await rm(respPath, { force: true }); await rm(respPath + '.viz-new', { force: true })
      await cleanupCoursewareTemp(dir)
      job.running = null
    }
  }
  async function finishCoursewareDocx(dir, result, requestHeaders, signal) {
    const markdown = typeof result.markdown === 'string' ? result.markdown : ''
    if (!markdown.trim()) throw vizError('DOCX 导出内容为空', 502)
    const url = new URL('/v1/dsh/plugin-api/api/juscite-docs/write/export', process.env.JUSCITE_RUNTIME_URL)
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw vizError('DOCX 通道只能回查本机', 503)
    const headers = new Headers(ctx.connection.requestHeaders?.() ?? requestHeaders)
    if (process.env.JUSCITE_RUNTIME_TOKEN) headers.set('authorization', 'Bearer ' + process.env.JUSCITE_RUNTIME_TOKEN)
    headers.set('content-type', 'application/json')
    let res = null, value = null
    try { res = await fetch(url, { method: 'POST', body: JSON.stringify({ content: markdown, format: 'docx' }), headers, redirect: 'error', signal }) }
    catch (error) { res = null; value = null }
    if (res) value = await res.json().catch(() => null)
    let bytes = null, engine = ''
    if (res && res.ok && value && value.ok === true && typeof value.contentBase64 === 'string') {
      bytes = Buffer.from(value.contentBase64, 'base64')
      if (bytes.length < 2 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw vizError('DOCX 导出通道返回的不是 OOXML ZIP', 502)
      engine = 'docs-write-export'
    } else {
      // docs 技能根在本进程不可解析（例如同进程更早的探针调用过 docs /environment 且未注入技能根而缓存为空）
      // 时兜底：仍产真 OOXML DOCX（.docx），engine 如实标注 builtin-ooxml；不产 HTML 伪 .doc。
      bytes = minimalDocxFromMarkdown(markdown)
      engine = 'builtin-ooxml'
    }
    const filename = safeCoursewareName(result.filename || '课件.docx')
    if (!filename.toLowerCase().endsWith('.docx')) throw vizError('DOCX 文件名无效', 400)
    const exportsDir = join(dir, 'exports')
    await mkdir(exportsDir, { recursive: true })
    const tmp = join(exportsDir, '.tmp-' + randomUUID() + '.docx')
    await writeFile(tmp, bytes)
    try { await rename(tmp, join(exportsDir, filename)) } catch (error) { await rm(tmp, { force: true }); throw error }
    const st = await stat(join(exportsDir, filename))
    return { ok: true, status: 'ok', format: 'docx', filename, bytes: st.size, engine, slides: result.slides ?? null, rows: result.rows ?? null, total_yuan: result.total_yuan ?? null, total_cents: result.total_cents ?? null, mime: COURSEWARE_MIME.docx }
  }
  route('courseware/start', ['POST'], async request => {
    const body = (await request.json()) ?? {}
    const jobId = randomUUID()
    const dir = join(coursewareRoot(), jobId)
    await mkdir(join(dir, 'assets'), { recursive: true })
    const project = body.project ?? body.deck
    if (project !== undefined) {
      if (!project || typeof project !== 'object' || Array.isArray(project)) throw vizError('项目 JSON 要是对象', 400)
      if (!Array.isArray(project.slides) || project.slides.length < 1 || project.slides.some((s) => !s || typeof s !== 'object' || typeof s.id !== 'string' || !Array.isArray(s.modules)))
        throw vizError('项目 JSON 缺少 slides（至少一页，每页含 id 与 modules）', 400)
      await writeFile(join(dir, 'deck.json'), JSON.stringify(project), 'utf8')
    } else {
      const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 80) : '未命名课件'
      await writeFile(join(dir, 'deck.json'), JSON.stringify({ schema: 'juscite-viz/deck@2', title, style: '奇川风', slides: [{ id: 's1', modules: [] }] }), 'utf8')
    }
    if (body.assets !== undefined) {
      if (!body.assets || typeof body.assets !== 'object' || Array.isArray(body.assets)) throw vizError('assets 要是文件名→文本的表', 400)
      for (const [name, value] of Object.entries(body.assets)) {
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,60}\.(svg|json)$/i.test(name) || name.includes('..')) throw vizError('素材文件名无效', 400)
        if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > 4 * 1024 * 1024) throw vizError('素材内容无效', 400)
        await writeFile(join(dir, 'assets', name), value, 'utf8')
      }
    }
    coursewareJobs.set(jobId, { dir, running: null, last: null, createdAt: Date.now() })
    return { ok: true, jobId }
  })
  route('courseware/command', ['POST'], async request => {
    const body = (await request.json()) ?? {}
    const jobId = coursewareJobId(body.jobId)
    const job = coursewareJob(jobId)
    const command = body.command
    if (!COURSEWARE_COMMANDS.has(command)) throw vizError('课件命令不在白名单（只收 open/save/compose/export）', 400)
    if (job.running) throw vizError('该课件作业有命令正在执行', 409)
    const payload = buildCoursewareRequest(command, body)
    const controller = new AbortController()
    job.running = { command, controller, since: Date.now(), child: null }
    let result
    try { result = await runCoursewarePython(job, payload, request.signal, controller) }
    catch (error) { job.running = null; throw error }
    job.last = { command, ok: result.ok !== false, exitCode: result.exitCode ?? null, status: result.status ?? null, at: Date.now() }
    if (result.cancelled) return { ok: false, cancelled: true, status: 'cancelled', error: '已取消导出' }
    if (result.ok === false) {
      if (result.status === 'conflict') return { ok: false, conflict: true, status: 'conflict', deck: result.deck, mtime: result.mtime }
      if (result.status === 'unsupported' || result.exitCode === 3) throw vizError(String(result.error || '不支持的课件命令'), 400)
      throw vizError(String(result.error || '课件命令失败'), 422)
    }
    if (payload.command === 'export' && payload.format === 'docx') return finishCoursewareDocx(job.dir, result, request.headers, request.signal)
    if (payload.command === 'export' && result.filename) {
      const filename = safeCoursewareName(result.filename)
      const path = join(job.dir, 'exports', filename)
      if (!existsSync(path)) throw vizError('课件导出未产出文件', 502)
      result.filename = filename
      result.bytes = (await stat(path)).size
    }
    return result
  })
  route('courseware/status', ['GET', 'HEAD', 'POST'], async request => {
    if (request.method === 'POST') {
      const body = (await request.json()) ?? {}
      const jobId = coursewareJobId(body.jobId)
      const job = coursewareJob(jobId)
      if (body.cancel === true) {
        const running = job.running
        if (!running) return { ok: true, jobId, cancelled: false, running: null }
        running.controller.abort()
        return { ok: true, jobId, cancelled: true, running: running.command }
      }
      throw vizError('status 的 POST 只接收 cancel:true', 400)
    }
    const input = Object.fromEntries(new URL(request.url).searchParams)
    const jobId = coursewareJobId(input.jobId)
    const job = coursewareJob(jobId)
    return { ok: true, jobId, running: job.running ? { command: job.running.command, since: job.running.since } : null, last: job.last }
  })
  route('courseware/artifact', ['GET', 'HEAD'], async request => {
    const q = new URL(request.url).searchParams
    const jobId = coursewareJobId(q.get('jobId'))
    const job = coursewareJob(jobId)
    const raw = q.get('name') || ''
    if (typeof raw !== 'string' || raw.includes('..') || !COURSEWARE_ARTIFACT.test(raw)) throw vizError('课件产物文件名无效', 400)
    const name = raw.startsWith('exports/') ? raw : 'exports/' + raw
    const path = join(job.dir, name)
    if (!existsSync(path)) throw vizError('未找到课件产物', 404)
    const st = await stat(path)
    if (!st.isFile()) throw vizError('课件产物无效', 400)
    if (st.size > 60 * 1024 * 1024) throw vizError('课件产物过大', 413)
    const ext = name.split('.').at(-1).toLowerCase()
    const mime = COURSEWARE_MIME[ext] || 'application/octet-stream'
    return { ok: true, filename: basename(name), bytes: st.size, mime, contentBase64: (await readFile(path)).toString('base64') }
  })
  const graph=createCaseGraphService(join(resolveArtifactsDir(),'case-graphs'))
  async function graphRequest(action,input,requestHeaders,signal,threadId){
    const read=async path=>{
      const url=new URL(path,process.env.JUSCITE_RUNTIME_URL)
      if(url.protocol!=='http:'||url.hostname!=='127.0.0.1')throw vizError('图件只能回查本机业务来源',403)
      const headers=new Headers(ctx.connection.requestHeaders?.()??requestHeaders)
      if(process.env.JUSCITE_RUNTIME_TOKEN)headers.set('authorization','Bearer '+process.env.JUSCITE_RUNTIME_TOKEN)
      const response=await fetch(url,{headers,signal,redirect:'error'})
      if(!response.ok)throw vizError('案件或来源不可用',response.status)
      return response.json()
    }
    if(!input?.caseId)throw vizError('请先选定案件')
    if(threadId){
      const thread=await read('/v1/threads/'+encodeURIComponent(threadId))
      if(thread.caseId!==input.caseId)throw vizError('当前会话未绑定此案件',403)
    }
    const owner=await read('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?id='+encodeURIComponent(input.caseId))
    if(owner.case?.id!==input.caseId)throw vizError('案件归属不匹配',403)
    const documents=new Map()
    const lookup=async ref=>{
      if(!documents.has(ref.document_id)){
        try{
          const {document}=await read('/v1/dsh/plugin-api/api/juscite-docs/documents/get?id='+encodeURIComponent(ref.document_id))
          documents.set(ref.document_id,document?.case_id===input.caseId&&document.id===ref.document_id?document:null)
        }catch(e){signal?.throwIfAborted();documents.set(ref.document_id,e.vizStatus===404?null:undefined)}
      }
      return documents.get(ref.document_id)
    }
    const result=await graph(action,input,async rows=>{
      for(const row of rows)for(const ref of row.source_refs){
        if(!await lookup(ref))throw vizError('材料不在本案或无法验证',403)
      }
    })
    if(!result.workspace)return result
    const graphData=result.workspace.graph
    const facts=graphData.nodes.filter(row=>row.fact_ref)
    let sheet
    if(facts.length){
      try{
        const current=await read('/v1/dsh/plugin-api/api/juscite-cases/facts/sheet?caseId='+encodeURIComponent(input.caseId))
        if(current.caseId===input.caseId&&Number.isSafeInteger(current.revision)&&current.revision>0&&Array.isArray(current.payload?.facts))sheet=current
      }catch(e){signal?.throwIfAborted();sheet=null}
    }
    const factLinks=facts.map(row=>({entity:row.id,fid:row.fact_ref,basisRevision:row.basisRevision,revision:sheet?.revision,
      status:!sheet?'UNKNOWN':sheet.revision===row.basisRevision&&sheet.payload.facts.some(f=>f?.fid===row.fact_ref&&!f.deleted)?'current':'stale'}))
    const anchors=[]
    for(const row of [...graphData.nodes,...graphData.edges,...graphData.datasets]){
      for(const ref of row.source_refs){
        const doc=await lookup(ref)
        const page=/^(?:第)?(\d+)(?:页)?$/.exec(ref.locator??'')
        const content=page&&doc?.content?.split('\f')[Number(page[1])-1]
        const status=doc===null?'missing':doc&&ref.revision&&doc.revision!==ref.revision?'stale':doc&&(!ref.revision||ref.revision===doc.revision)&&content&&ref.quote&&content.includes(ref.quote)?'located':'unknown'
        anchors.push({entity:row.id,ref,status,revision:doc?.revision})
      }
    }
    return {...result,anchors,factLinks}
  }
  for(const action of ['get','save','proposals','resolve','restore','export']){
    route('case-graph/'+action,['POST'],async request=>{
      const body=await request.json()
      return graphRequest(action==='proposals'&&body.patch?'propose':action,body,request.headers,request.signal)
    })
  }
  for(const [name,action] of [['get_case_visualization','get'],['propose_case_visual_update','propose']]){
    ctx.tools.register(defineTool({
      name,description:action==='get'?'读取当前会话绑定案件的图、版本和来源定位状态。':'提交当前案件图变更建议，等待律师逐项审阅。不能直接应用。',
      parameters:{caseId:{type:'string',required:true},...(action==='propose'?{
        workspaceId:{type:'string',required:true},expectedRevision:{type:'number',required:true},
        patch:{type:'object',required:true,additionalProperties:true,description:'base_revision、summary 和节点、边、数据集、视图的 upsert_* / remove_*_ids 八个数组。'}
      }:{})},
      execute(args,exec){
        if(!exec?.threadId)throw vizError('缺少绑定案件的会话',403)
        return graphRequest(action,args,undefined,exec.signal,exec.threadId)
      }
    }))
  }
  route('render', ['POST'], async request => {
    const value = await request.json()
    if(value.type==='relation_graph'&&value.previewOnly===true)
      return {svg:renderSvg(layoutRelationGraph(normalizeRelationGraph(value.args)))}
    return service.run(value.type, value.args, value.requestId)
  })
  route('cancel', ['POST'], async request => service.cancel((await request.json()).requestId))
  route('backup-scope', ['GET', 'HEAD'], () => ({ ok: true, artifactsDir: resolveArtifactsDir() }))
  route('artifacts', ['GET', 'HEAD'], async () => {
    const directory = resolveArtifactsDir()
    if (!existsSync(directory)) return { ok: true, items: [] }
    const files = (await readdir(directory)).filter(name => /^(timeline|relation_graph|flowchart)-[a-f0-9]{8}\.input\.json$/.test(name)).sort()
    const items = []
    for (const file of files) { const saved = JSON.parse(await readFile(join(directory, file), 'utf8')); items.push({ file, type: saved.type, title: saved.result.title, hash: saved.result.hash, formats: saved.result.formats }) }
    return { ok: true, items }
  })
  route('artifact', ['GET', 'HEAD'], async request => {
    const file = new URL(request.url).searchParams.get('file')
    if (!/^(timeline|relation_graph|flowchart)-[a-f0-9]{8}\.(svg|html|drawio|vsdx|mmd|pptx|trace\.md|input\.json)$/.test(file || '')) throw vizError('图件文件名无效')
    const path = join(resolveArtifactsDir(), file)
    if (!existsSync(path)) throw vizError('未找到图件文件', 404)
    if (new URL(request.url).searchParams.get('encoding') === 'base64') return { ok: true, filename: file, contentBase64: (await readFile(path)).toString('base64'), mime: mime[file.split('.').at(-1)] || 'application/octet-stream' }
    return new Response(await readFile(path), { headers: { 'content-type': mime[file.split('.').at(-1)] || 'application/octet-stream',
      'content-disposition': 'attachment; filename="' + basename(file) + '"', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" } })
  })
  ctx.tools.register(defineTool({
    name: 'render_timeline',
    description:
      '本机时间线与期间图（确定性）：按数据选择日期比例轴、缺日期编号轴或比例期间条；支持已核身份泳道、来源五列表及七格式可编辑导出。'
      + '新材料用capacity-v1先plan计算容量，再从sources摘录原文render；标题与附注只许按原顺序删减，交付主轴只收声明为occurred的事项，事实与法律仍须人工复核。旧调用保留精确日期必填与缺省五格式；'
      + '同输入两次调用产出逐字节相同工件；工件落工件目录（JUSCITE_VIZ_DIR 或 DSH_HOME/data/juscite-viz/artifacts）。',
    parameters: {
      title: { type: 'string', description: `图题（可选，≤${LIMITS.title} 字符；缺省「时间线」）。` },
      action: { type: 'string', description: 'plan=先算几何和容量，不写文件；render=按容量写出。默认render。' },
      protocol: { type: 'string', description: 'capacity-v1启用先算后写、来源子序列与已发生事实守卫；原日期事件调用保持兼容。' },
      spans: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '期间数组{id,start,end,endConvention:inclusive|exclusive,title,note?,lane?,src_sids?,factualState}，与events共计不超过100项。有期间自动选比例条。' },
      lanes: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '1至2条语义泳道{id,label,confirmed:true}。身份必须核实；横带只作自动几何错开。' },
      sources: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '原文来源{sid,document,locator,quote,medium:text|image}。capacity-v1交付事项以src_sids引用；标题与附注只能删减原文、不可换字或重排。' },
      events: {
        type: 'array', description: `时点数组{ id?,date:'YYYY-MM-DD',title,note?,lane?,src_sids?,factualState:occurred|alleged|planned|unreviewed }。capacity-v1允许缺日期并自动改编号轴；日期完整自动比例轴。`,
        items: { type: 'object', additionalProperties: true },
      },
      formats: { type: 'array', description: `导出格式闭集${FORMATS.join('/')}；缺省${DEFAULT_FORMATS.join('/')}。` },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          diagram: { type: 'string', required: true, description: '恒 "timeline"。' },
          title: { type: 'string', required: true, description: '图题。' },
          hash: { type: 'string', required: true, description: '内容寻址 hash 前 8 hex（同图=同文件基名）。' },
          dir: { type: 'string', required: true, description: '工件目录绝对路径。' },
          counts: { type: 'object', required: true, additionalProperties: true, description: '节点计数。' },
          formats: { type: 'array', required: true, items: { type: 'string' }, description: '实际导出格式。' },
          files: { type: 'array', required: true, items: { type: 'object', additionalProperties: true }, description: '工件清单 {format,path,bytes}。' },
          mermaid: { type: 'string', required: true, description: 'mermaid DSL 全文（回投壳内在役 mermaid 渲染面）。' },
          plan: { type: 'object', additionalProperties: true, description: 'plan阶段的几何与容量回执，此时没有工件。' },
          mode: { type: 'string', description: '数据决定的dated/numbered/periods形态。' },
          capacities: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '逐项几何和容量。' },
          warnings: { type: 'array', items: { type: 'string' }, description: '未核事实/缺来源/读图转写等明确提示。' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.plan ? `时间线「${value.title}」版面已计算，按逐项容量选取原文后再render。此时未写出图件。` : `时间线「${value.title}」已生成：${value.counts.events} 个时点、${value.counts.periods || 0} 个期间，${value.formats.join('/')} →\n${value.files.map((f) => `- ${f.path} (${f.bytes} B)`).join('\n')}`,
      }],
    },
    execute(args) {
      return service.run('timeline', args)
    },
    presentCall: () => ({ card: 'generic', title: '时间线渲染', kind: 'write' }),
  }))

  ctx.tools.register(defineTool({
    name: 'render_relation_graph',
    description:
      '关系图渲染与导出（确定性）：实体圆环均匀角距排布（按 id 排序自顶顺时针），关系=带标签连线，实体按 kind 闭集着色（person当事人/org机构/property财产/event事件/place场所/other其他），'
      + '导出 svg/html/drawio/vsdx/mmd 五格式（mmd=mermaid flowchart DSL，可回投会话内 mermaid 渲染面）。当事人-担保-合同-股权等法律关系梳理时使用。'
      + '关系 source/target 必须引用在册实体；自环拒绝。同输入两次调用产出逐字节相同工件。',
    parameters: {
      title: { type: 'string', description: `图题（可选，≤${LIMITS.title} 字符；缺省「关系图」）。` },
      entities: {
        type: 'array', required: true, description: `实体数组（1..${LIMITS.entities}）：{ id: ≤${LIMITS.id} 字符且唯一, label: ≤${LIMITS.label} 字符, kind?: 闭集（缺省 other）}。`,
        items: { type: 'object', additionalProperties: true },
      },
      relations: {
        type: 'array', description: `关系数组（0..${LIMITS.relations}）：{ source, target, label?: ≤${LIMITS.label} 字符 }；source/target 须为在册实体 id，自环拒绝。`,
        items: { type: 'object', additionalProperties: true },
      },
      formats: { type: 'array', description: `导出格式闭集${FORMATS.join('/')}；缺省${DEFAULT_FORMATS.join('/')}。` },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          diagram: { type: 'string', required: true, description: '恒 "relation_graph"。' },
          title: { type: 'string', required: true, description: '图题。' },
          hash: { type: 'string', required: true, description: '内容寻址 hash 前 8 hex。' },
          dir: { type: 'string', required: true, description: '工件目录绝对路径。' },
          counts: { type: 'object', required: true, additionalProperties: true, description: 'entities/relations 计数。' },
          formats: { type: 'array', required: true, items: { type: 'string' }, description: '实际导出格式。' },
          files: { type: 'array', required: true, items: { type: 'object', additionalProperties: true }, description: '工件清单 {format,path,bytes}。' },
          mermaid: { type: 'string', required: true, description: 'mermaid DSL 全文。' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `关系图「${value.title}」已生成：${value.counts.entities} 实体/${value.counts.relations} 关系，${value.formats.join('/')} →\n${value.files.map((f) => `- ${f.path} (${f.bytes} B)`).join('\n')}`,
      }],
    },
    execute(args) {
      return service.run('relation_graph', args)
    },
    presentCall: () => ({ card: 'generic', title: '关系图渲染', kind: 'write' }),
  }))

  ctx.tools.register(defineTool({
    name: 'render_flowchart',
    description:
      '流程图渲染与导出（确定性）：步骤按数组序纵向主链（kind 闭集 start起点/process过程/decision判断/end终点，形状随 kind），decision 可带 ≤4 条命名侧支（label+title），'
      + '导出 svg/html/drawio/vsdx/mmd 五格式（mmd=mermaid flowchart TD DSL，可回投会话内 mermaid 渲染面）。诉讼流程（起诉→受理→举证→判决→上诉/执行）、合同履行流程等梳理时使用。'
      + '可用 edges 显式连接在册步骤，支持分叉、汇合、返回边和自环；不传 edges 时保留数组主链与命名终点侧支。最多60步、200条显式连接。同输入两次调用产出逐字节相同工件。',
    parameters: {
      title: { type: 'string', description: `图题（可选，≤${LIMITS.title} 字符；缺省「流程图」）。` },
      steps: {
        type: 'array', required: true, description: `步骤数组（1..${LIMITS.steps}；不传edges时按数组序连箭头）：{ id: ≤${LIMITS.id} 字符且唯一, title: ≤${LIMITS.eventTitle} 字符, note?: ≤${LIMITS.note} 字符, kind?: start|process|decision|end（缺省 process）, branches?: [{label: ≤${LIMITS.branchLabel} 字符, title, note?}]（≤${LIMITS.branches} 条）}。`,
        items: { type: 'object', additionalProperties: true },
      },
      edges: { type: 'array', description: '可选显式连接（0..200）：{source,target,label?}；端点须为在册步骤id，支持DAG、返回边、自环与平行连接。提供后不自动增加数组主链；旧branches仍为命名终点。', items: { type: 'object', additionalProperties: true } },
      formats: { type: 'array', description: `导出格式闭集${FORMATS.join('/')}；缺省${DEFAULT_FORMATS.join('/')}。` },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          diagram: { type: 'string', required: true, description: '恒 "flowchart"。' },
          title: { type: 'string', required: true, description: '图题。' },
          hash: { type: 'string', required: true, description: '内容寻址 hash 前 8 hex。' },
          dir: { type: 'string', required: true, description: '工件目录绝对路径。' },
          counts: { type: 'object', required: true, additionalProperties: true, description: 'steps/branches 计数。' },
          formats: { type: 'array', required: true, items: { type: 'string' }, description: '实际导出格式。' },
          files: { type: 'array', required: true, items: { type: 'object', additionalProperties: true }, description: '工件清单 {format,path,bytes}。' },
          mermaid: { type: 'string', required: true, description: 'mermaid DSL 全文。' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `流程图「${value.title}」已生成：${value.counts.steps} 步/${value.counts.branches} 侧支，${value.formats.join('/')} →\n${value.files.map((f) => `- ${f.path} (${f.bytes} B)`).join('\n')}`,
      }],
    },
    execute(args) {
      return service.run('flowchart', args)
    },
    presentCall: () => ({ card: 'generic', title: '流程图渲染', kind: 'write' }),
  }))
}

export const apply = mountViz
