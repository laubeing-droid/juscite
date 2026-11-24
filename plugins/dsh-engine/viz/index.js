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
 *     流程图主链+侧支）；HTML 自包含内嵌 SVG（零 CDN，M21 离线纪律）。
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
 *   render_timeline      时间线——事件按日期升序（同日按标题/原序）排布中轴
 *                        两侧；date 必须真实日历日。
 *   render_relation_graph 关系图——实体圆环均匀角距排布（按 id 排序），
 *                        关系带标签连线；实体 kind 闭集着色。
 *   render_flowchart     流程图——步骤按数组序纵向主链（start/process/
 *                        decision/end 闭集形状），decision 可带 ≤4 条命名
 *                        侧支；无任意 DAG 布局（#108 底稿具名残项）。
 *
 * 导出格式闭集：svg/html/drawio/vsdx/mmd（缺省全出）。
 *
 * 诚实边界：vsdx=Visio OPC 最小件（探针验 ZIP/OPC 结构+XML well-formed+
 * 形状计数；真 Visio/LibreOffice 打开验证=具名残项）；SVG 文本测宽=估宽
 * （无字体测量引擎，CJK≈1.0×fontSize、其余≈0.62×fontSize，具名口径）；
 * 关系图圆环不做碰撞避让；流程图不做任意 DAG 布局；壳内工件预览/浏览面
 * =壳侧残项（本包零壳改动）。
 *
 * @module @juscite/dsh-viz
 */

import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'

/** Stable Cordis plugin name; matches the profile patch row id. */
export const name = 'juscite-viz'

/** The tool registry is the only service this row needs（零 HTTP 面）. */
export const inject = ['tools']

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

const FORMATS = ['svg', 'html', 'drawio', 'vsdx', 'mmd']
const FORMAT_EXT = { svg: '.svg', html: '.html', drawio: '.drawio', vsdx: '.vsdx', mmd: '.mmd' }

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

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/** 'YYYY-MM-DD' → 规范串（严格真实日历，非法具名 400）。 */
function parseDateStrict(value, label) {
  const raw = str(value)
  const match = DATE_RE.exec(raw)
  if (match === null) throw vizError(`${label}格式非法：${raw}（应为 YYYY-MM-DD）`)
  const y = Number(match[1]); const m = Number(match[2]); const d = Number(match[3])
  const roundtrip = new Date(Date.UTC(y, m - 1, d))
  if (roundtrip.getUTCFullYear() !== y || roundtrip.getUTCMonth() !== m - 1 || roundtrip.getUTCDate() !== d) {
    throw vizError(`${label}不是真实日历日：${raw}`)
  }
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
// 无字体测量引擎：CJK（>0x2E7F，含全角标点）≈1.0×fontSize，其余≈0.62×fontSize。
// 估宽只影响画布/盒子尺寸的美观，不影响语义；同输入恒同值=确定性。

function charWidth(ch, fontSize) {
  return ch.charCodeAt(0) > 0x2e7f ? fontSize : fontSize * 0.62
}

function estWidth(text, fontSize) {
  let w = 0
  for (const ch of text) w += charWidth(ch, fontSize)
  return Math.ceil(w)
}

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
  const events = input.events
    .map((e, i) => ({ ...e, index: i }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.title < b.title ? -1 : a.title > b.title ? 1 : a.index - b.index))
  const noteFs = 13; const dateFs = 14; const titleFs = 16; const bigFs = 22
  const rowHOf = (e) => (e.note !== '' ? 78 : 56)
  const totalRowH = events.reduce((sum, e) => sum + rowHOf(e), 0)
  const cardW = Math.min(520, Math.max(320,
    Math.max(...events.map((e) => Math.max(estWidth(e.title, titleFs), estWidth(e.note, noteFs), estWidth(e.date, dateFs)))) + 28))
  const width = cardW * 2 + 120
  const height = 120 + totalRowH + 40
  const title = input.title
  const spineX = width / 2
  let y = 120
  const nodes = events.map((e, i) => {
    const cardH = rowHOf(e)
    const cy = y + cardH / 2
    const side = i % 2 === 0 ? 'right' : 'left'
    const cardX = side === 'right' ? spineX + 24 : spineX - 24 - cardW
    const node = {
      id: `t${e.index}`, x: cardX, y, w: cardW, h: cardH,
      date: e.date, title: e.title, note: e.note, cy, side,
      spineX, spineY: cy,
    }
    y += cardH
    return node
  })
  return { kind: 'timeline', title, width, height, titleFontSize: bigFs, nodes, counts: { events: nodes.length } }
}

/** 关系图布局：实体按 id 升序圆环均匀角距（自顶起顺时针）；无碰撞避让（具名）。 */
export function layoutRelationGraph(input) {
  const entities = [...input.entities].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const idToNode = new Map()
  const labelFs = 15; const bigFs = 22
  const nodes = entities.map((e, i) => {
    const w = Math.min(320, Math.max(96, estWidth(e.label, labelFs) + 24))
    return { id: e.id, label: e.label, kind: e.kind, w, h: 44, i }
  })
  const maxW = Math.max(...nodes.map((n) => n.w))
  const width = 1040; const height = 780
  const cx = width / 2; const cy = (height + 60) / 2 // 60=标题带
  const radius = Math.min((width - maxW) / 2 - 40, (height - 120) / 2 - 40, Math.min(width, height) / 2 - 80)
  const n = nodes.length
  for (const node of nodes) {
    const angle = -Math.PI / 2 + (node.i * 2 * Math.PI) / n
    node.cx = cx + radius * Math.cos(angle)
    node.cy = cy + radius * Math.sin(angle)
    node.x = node.cx - node.w / 2
    node.y = node.cy - node.h / 2
    idToNode.set(node.id, node)
  }
  const edges = input.relations.map((r, i) => {
    const a = idToNode.get(r.source); const b = idToNode.get(r.target)
    return { id: `r${i}`, label: r.label, kind: r.kind ?? '', a, b, mx: (a.cx + b.cx) / 2, my: (a.cy + b.cy) / 2 }
  })
  return { kind: 'relation_graph', title: input.title, width, height, titleFontSize: bigFs, nodes, edges, counts: { entities: nodes.length, relations: edges.length } }
}

/** 流程图布局：数组序纵向主链；分支=该步右侧命名侧支盒（≤4），无任意 DAG（具名）。 */
export function layoutFlowchart(input) {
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

/* ------------------------------------------------------------- SVG 渲染 ---- */

function svgText(x, y, text, fontSize, fill, weight = 400, anchor = 'start') {
  return `<text x="${num1(x)}" y="${num1(y)}" font-size="${fontSize}" fill="${fill}" font-weight="${weight}" text-anchor="${anchor}">${xmlEsc(text)}</text>`
}

function renderSvg(layout) {
  const parts = []
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" font-family="'Microsoft YaHei','PingFang SC','Noto Sans CJK SC',sans-serif">`)
  parts.push(`<rect x="0" y="0" width="${layout.width}" height="${layout.height}" fill="#FFFFFF"/>`)
  parts.push(svgText(layout.width / 2, 56, layout.title, layout.titleFontSize, PALETTE.ink, 600, 'middle'))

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
      parts.push(`<line x1="${num1(edge.a.cx)}" y1="${num1(edge.a.cy)}" x2="${num1(edge.b.cx)}" y2="${num1(edge.b.cy)}" stroke="${PALETTE.line}" stroke-width="1.6"/>`)
      if (edge.label !== '') {
        const lw = estWidth(edge.label, 13) + 10
        parts.push(`<rect x="${num1(edge.mx - lw / 2)}" y="${num1(edge.my - 10)}" width="${lw}" height="19" fill="#FFFFFF" opacity="0.92"/>`)
        parts.push(svgText(edge.mx, edge.my + 4, edge.label, 13, PALETTE.muted, 400, 'middle'))
      }
    }
    for (const node of layout.nodes) {
      const [fill, stroke] = PALETTE[node.kind]
      parts.push(`<rect x="${num1(node.x)}" y="${num1(node.y)}" width="${node.w}" height="${node.h}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="1.2"/>`)
      parts.push(svgText(node.cx, node.cy + 5, node.label, 15, '#FFFFFF', 600, 'middle'))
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
    for (let i = 0; i < layout.nodes.length - 1; i++) lines.push(`    S${i} --> S${i + 1}`)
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

function drawioVertex(id, value, x, y, w, h, style) {
  return `<mxCell id="${xmlEsc(id)}" value="${xmlEsc(value)}" style="${xmlEsc(style)}" vertex="1" parent="1"><mxGeometry x="${num1(x)}" y="${num1(y)}" width="${num1(w)}" height="${num1(h)}" as="geometry"/></mxCell>`
}

function drawioEdge(id, value, source, target) {
  return `<mxCell id="${xmlEsc(id)}" value="${xmlEsc(value)}" style="${xmlEsc(DRAWIO_EDGE_STYLE)}" edge="1" parent="1" source="${xmlEsc(source)}" target="${xmlEsc(target)}"><mxGeometry relative="1" as="geometry"/></mxCell>`
}

function drawioDocument(layout, cells) {
  return [
    '<mxfile host="juscite-viz">',
    `<diagram id="D1" name="${xmlEsc(layout.title)}">`,
    '<mxGraphModel dx="800" dy="600" grid="0" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="1100" pageHeight="850" math="0" shadow="0">',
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
  const cells = [drawioVertex('dvi-title', layout.title, layout.width / 2 - 200, 10, 400, 40, DRAWIO_TEXT_STYLE)]
  if (layout.kind === 'timeline') {
    for (const node of layout.nodes) {
      // id 全部加前缀（用户实体/步骤 id 不与保留位碰撞）。
      cells.push(drawioVertex(`tl-${node.id}`, node.note !== '' ? `${node.date} — ${node.title}：${node.note}` : `${node.date} — ${node.title}`, node.x, node.y, node.w, node.h, DRAWIO_NODE_STYLE))
    }
  } else if (layout.kind === 'relation_graph') {
    for (const node of layout.nodes) {
      const [fill, stroke] = PALETTE[node.kind]
      cells.push(drawioVertex(`n-${node.id}`, node.label, node.x, node.y, node.w, node.h, `${DRAWIO_NODE_STYLE}fillColor=${fill};strokeColor=${stroke};fontColor=#FFFFFF;`))
    }
    for (const edge of layout.edges) cells.push(drawioEdge(`e-${edge.id}`, edge.label, `n-${edge.a.id}`, `n-${edge.b.id}`))
  } else {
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
// page1.xml(+rels)。形状=几何+Text（in 坐标=Y 向上取反）。真 Visio/LibreOffice
// 打开验证=具名残项（探针只验 OPC 结构+XML well-formed+形状计数）。

const VSDX_NS = 'http://schemas.microsoft.com/office/visio/2012/main+xml'
const RELS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const CT_NS = 'http://schemas.openxmlformats.org/package/2006/content-types'
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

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
    local.writeUInt16LE(0, 10); local.writeUInt16LE(0, 12) // 1980-01-01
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
    cen.writeUInt16LE(0, 12); cen.writeUInt16LE(0, 14)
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

/** px（SVG 画布坐标）→ in（Visio 坐标，Y 向上）。 */
function inchY(y, pageHeightIn) {
  return pageHeightIn - y / 96
}

function rectGeomCells(x, y, w, h, pageH) {
  const pinX = x / 96 + w / 96 / 2
  const pinY = inchY(y, pageH) - h / 96 / 2
  return `<Cell N="PinX" V="${num1(pinX)}"/><Cell N="PinY" V="${num1(pinY)}"/>` +
    `<Cell N="Width" V="${num1(w / 96)}"/><Cell N="Height" V="${num1(h / 96)}"/>` +
    `<Cell N="LocPinX" V="${num1(w / 96 / 2)}" F="Width*0.5"/><Cell N="LocPinY" V="${num1(h / 96 / 2)}" F="Height*0.5"/>` +
    '<Cell N="Angle" V="0"/>'
}

function vsdxPartsWith(layout) {
  const pageWIn = Math.ceil(layout.width / 96 / 0.5) * 0.5 + 0.5
  const pageHIn = Math.ceil(layout.height / 96 / 0.5) * 0.5 + 0.5
  const shapes = []
  // 节点（矩形/菱形几何）先于连线；ID 从 1 顺序分配。
  const rectOf = (node) => ({ x: node.x, y: node.y, w: node.w, h: node.h })
  if (layout.kind === 'timeline') {
    for (const node of layout.nodes) {
      shapes.push({ geom: rectOf(node), text: `${node.date} — ${node.title}${node.note !== '' ? `：${node.note}` : ''}`, diamond: false })
    }
  } else if (layout.kind === 'relation_graph') {
    for (const node of layout.nodes) shapes.push({ geom: rectOf(node), text: node.label, diamond: false })
  } else {
    for (const node of layout.nodes) shapes.push({ geom: rectOf(node), text: node.title, diamond: node.kind === 'decision' })
    for (const b of layout.branches) shapes.push({ geom: { x: b.x, y: b.y, w: b.w, h: b.h }, text: `${b.label}：${b.title}`, diamond: false })
  }
  const lines = []
  if (layout.kind === 'relation_graph') {
    for (const edge of layout.edges) {
      lines.push({
        x1: edge.a.cx, y1: edge.a.cy, x2: edge.b.cx, y2: edge.b.cy,
        text: edge.label,
      })
    }
  } else if (layout.kind === 'flowchart') {
    for (let i = 0; i < layout.nodes.length - 1; i++) {
      const a = layout.nodes[i]; const b = layout.nodes[i + 1]
      lines.push({ x1: a.cx, y1: a.y + a.h, x2: b.cx, y2: b.y, text: '' })
    }
    for (const br of layout.branches) {
      const step = layout.nodes[br.stepIndex]
      lines.push({ x1: step.x + step.w, y1: step.cy, x2: br.x, y2: br.y + 22, text: br.label })
    }
  }
  const shapeXml = []
  let sid = 1
  for (const s of shapes) {
    const cells = rectGeomCells(s.geom.x, s.geom.y, s.geom.w, s.geom.h, pageHIn)
    let geomSection
    if (s.diamond) {
      geomSection = '<Section N="Geometry" IX="0"><Cell N="NoFill" V="0"/><Cell N="NoLine" V="0"/>' +
        '<Row T="RelMoveTo" IX="1"><Cell N="X" V="0.5"/><Cell N="Y" V="0"/></Row>' +
        '<Row T="RelLineTo" IX="2"><Cell N="X" V="1"/><Cell N="Y" V="0.5"/></Row>' +
        '<Row T="RelLineTo" IX="3"><Cell N="X" V="0.5"/><Cell N="Y" V="1"/></Row>' +
        '<Row T="RelLineTo" IX="4"><Cell N="X" V="0"/><Cell N="Y" V="0.5"/></Row>' +
        '<Row T="RelLineTo" IX="5"><Cell N="X" V="0.5"/><Cell N="Y" V="0"/></Row></Section>'
    } else {
      geomSection = '<Section N="Geometry" IX="0"><Cell N="NoFill" V="0"/><Cell N="NoLine" V="0"/>' +
        '<Row T="RelMoveTo" IX="1"><Cell N="X" V="0"/><Cell N="Y" V="0"/></Row>' +
        '<Row T="RelLineTo" IX="2"><Cell N="X" V="1"/><Cell N="Y" V="0"/></Row>' +
        '<Row T="RelLineTo" IX="3"><Cell N="X" V="1"/><Cell N="Y" V="1"/></Row>' +
        '<Row T="RelLineTo" IX="4"><Cell N="X" V="0"/><Cell N="Y" V="1"/></Row>' +
        '<Row T="RelLineTo" IX="5"><Cell N="X" V="0"/><Cell N="Y" V="0"/></Row></Section>'
    }
    shapeXml.push(`<Shape ID="${sid}" Type="Shape" LineStyle="0" FillStyle="0" TextStyle="0">${cells}${geomSection}<Text>${xmlEsc(s.text)}</Text></Shape>`)
    sid += 1
  }
  for (const line of lines) {
    // 1-D 连线形状：BeginX/EndX 锚点 + MoveTo/LineTo 几何（局部坐标）。
    // EndY = inchY(y2) = beginY + (y1−y2)/96（inchY 随 SVG y 递减）。
    const len = Math.max(Math.abs(line.x2 - line.x1), 0.01) / 96
    const hIn = Math.max(Math.abs(line.y2 - line.y1), 0.01) / 96
    const beginX = Math.min(line.x1, line.x2) / 96
    const beginY = inchY(Math.max(line.y1, line.y2), pageHIn)
    const endY = beginY + (line.y1 - line.y2) / 96
    const cells = `<Cell N="BeginX" V="${num1(beginX)}"/><Cell N="BeginY" V="${num1(beginY)}"/>` +
      `<Cell N="EndX" V="${num1(beginX + len)}"/><Cell N="EndY" V="${num1(endY)}"/>` +
      `<Cell N="PinX" V="${num1(beginX + len / 2)}"/><Cell N="PinY" V="${num1(beginY + (endY - beginY) / 2)}"/>` +
      `<Cell N="Width" V="${num1(len)}"/><Cell N="Height" V="${num1(hIn)}"/>` +
      `<Cell N="LocPinX" V="${num1(len / 2)}" F="Width*0.5"/><Cell N="LocPinY" V="${num1(hIn / 2)}" F="Height*0.5"/>` +
      '<Cell N="Angle" V="0"/>'
    const flip = line.y1 < line.y2 ? '<Cell N="FlipY" V="1"/>' : ''
    shapeXml.push(`<Shape ID="${sid}" Type="Shape" LineStyle="0" FillStyle="0" TextStyle="0">${cells}${flip}` +
      '<Section N="Geometry" IX="0"><Cell N="NoFill" V="1"/><Cell N="NoLine" V="0"/>' +
      '<Row T="RelMoveTo" IX="1"><Cell N="X" V="0"/><Cell N="Y" V="0"/></Row>' +
      '<Row T="RelLineTo" IX="2"><Cell N="X" V="1"/><Cell N="Y" V="1"/></Row></Section>' +
      (line.text !== '' ? `<Text>${xmlEsc(line.text)}</Text>` : '') +
      '</Shape>')
    sid += 1
  }
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n` +
    `<Types xmlns="${CT_NS}">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/visio/document.xml" ContentType="application/vnd.ms-visio.drawing.main+xml"/>' +
    '<Override PartName="/visio/pages/pages.xml" ContentType="application/vnd.ms-visio.pages+xml"/>' +
    '<Override PartName="/visio/pages/page1.xml" ContentType="application/vnd.ms-visio.page+xml"/>' +
    '</Types>'
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n` +
    `<Relationships xmlns="${RELS_NS}">` +
    '<Relationship Id="rId1" Type="http://schemas.microsoft.com/visio/2010/relationships/document" Target="visio/document.xml"/>' +
    '</Relationships>'
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n` +
    `<VisioDocument xmlns="${VSDX_NS}" xmlns:r="${R_NS}" xml:space="preserve">` +
    '<DocumentSettings TopPage="0"/>' +
    '</VisioDocument>'
  const pagesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n` +
    `<Pages xmlns="${VSDX_NS}" xmlns:r="${R_NS}" xml:space="preserve">` +
    `<Page ID="0" NameU="Page-1" Name="${xmlEsc(layout.title)}">` +
    '<PageSheet LineStyle="0" FillStyle="0" TextStyle="0">' +
    `<Cell N="PageWidth" V="${num1(pageWIn)}"/><Cell N="PageHeight" V="${num1(pageHIn)}"/>` +
    '</PageSheet>' +
    '<Rel r:id="rId1"/>' +
    '</Page></Pages>'
  const pagesRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n` +
    `<Relationships xmlns="${RELS_NS}">` +
    '<Relationship Id="rId1" Type="http://schemas.microsoft.com/visio/2010/relationships/page" Target="page1.xml"/>' +
    '</Relationships>'
  const page1Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n` +
    `<PageContents xmlns="${VSDX_NS}" xmlns:r="${R_NS}" xml:space="preserve">` +
    `<Shapes>${shapeXml.join('')}</Shapes>` +
    '</PageContents>'
  return [
    ['[Content_Types].xml', Buffer.from(contentTypes, 'utf8')],
    ['_rels/.rels', Buffer.from(rootRels, 'utf8')],
    ['visio/document.xml', Buffer.from(documentXml, 'utf8')],
    ['visio/pages/_rels/pages.xml.rels', Buffer.from(pagesRels, 'utf8')],
    ['visio/pages/pages.xml', Buffer.from(pagesXml, 'utf8')],
    ['visio/pages/page1.xml', Buffer.from(page1Xml, 'utf8')],
  ]
}

function renderVsdx(layout) {
  return zipStore(vsdxPartsWith(layout))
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
  body { font-family: 'Microsoft YaHei','PingFang SC','Noto Sans CJK SC',sans-serif; margin: 24px auto; max-width: 1200px; background: #F5F6F7; color: #1F2933; }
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
  if (raw === undefined || raw === null) return [...FORMATS]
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
  const title = optionalBounded(args?.title, LIMITS.title, 'title')
  const events = args?.events
  if (!Array.isArray(events) || events.length === 0) throw vizError('events 必须是非空数组（{date,title,note?}）')
  if (events.length > LIMITS.events) throw vizError(`时间线一次最多 ${LIMITS.events} 个事件（收到 ${events.length}）`)
  const normalized = events.map((e, i) => ({
    date: parseDateStrict(e?.date, `events[${i}].date`),
    title: bounded(e?.title, LIMITS.eventTitle, `events[${i}].title`),
    note: optionalBounded(e?.note, LIMITS.note, `events[${i}].note`),
  }))
  return { title: title === '' ? '时间线' : title, events: normalized }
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
    return { source, target, label: optionalBounded(r?.label, LIMITS.label, `relations[${i}].label`) }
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
  return { title: title === '' ? '流程图' : title, steps: normalized }
}

const RENDERERS = {
  timeline: { normalize: normalizeTimeline, layout: layoutTimeline, mermaid: true },
  relation_graph: { normalize: normalizeRelationGraph, layout: layoutRelationGraph, mermaid: true },
  flowchart: { normalize: normalizeFlowchart, layout: layoutFlowchart, mermaid: true },
}

/** 共用渲染/落盘核：校验 → 布局 → 五面写出 → 内容寻址文件名。 */
async function renderAndExport(type, args) {
  const spec = RENDERERS[type]
  if (spec === undefined) throw vizError(`未知图型：${type}（闭集：${Object.keys(RENDERERS).join('/')}）`, 404)
  const formats = normalizeFormats(args)
  const normalized = spec.normalize(args)
  const hash = diagramHash(canonicalJson({ type, ...normalized }))
  const layout = spec.layout(normalized)
  const mmd = renderMmd(layout, normalized)
  const svg = renderSvg(layout)
  const html = renderHtml(layout, svg, mmd)
  const drawio = renderDrawio(layout)
  const vsdx = renderVsdx(layout)
  const contents = { svg, html, drawio, mmd, vsdx }
  const dir = resolveArtifactsDir()
  await mkdir(dir, { recursive: true })
  const files = []
  for (const format of formats) {
    const path = join(dir, `${type}-${hash}${FORMAT_EXT[format]}`)
    const content = contents[format]
    const buf = typeof content === 'string' ? Buffer.from(content, 'utf8') : content
    await writeFile(path, buf)
    files.push({ format, path, bytes: buf.length })
  }
  return {
    diagram: type,
    title: layout.title,
    hash,
    dir,
    counts: layout.counts,
    formats,
    files,
    mermaid: mmd,
  }
}

/* ------------------------------------------------------------- 模块四件套 -- */

/**
 * Register the viz plugin tool face（模型工具三件；零 HTTP 面）.
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 */
export function apply(ctx) {
  ctx.tools.register(defineTool({
    name: 'render_timeline',
    description:
      '时间线渲染与导出（确定性）：事件按日期升序排布中轴两侧，导出 svg（矢量图）/html（自包含离线页）/drawio（mxGraph XML，draw.io 可开）/vsdx（Visio OPC）/mmd（mermaid DSL，可回投会话内 mermaid 渲染面）。'
      + '合同签订-履行-违约-催告-起诉-开庭-判决等办案时间线、程序经过梳理时使用。date 必须真实日历日（YYYY-MM-DD）；'
      + '同输入两次调用产出逐字节相同工件；工件落工件目录（JUSCITE_VIZ_DIR 或 DSH_HOME/data/juscite-viz/artifacts）。',
    parameters: {
      title: { type: 'string', description: `图题（可选，≤${LIMITS.title} 字符；缺省「时间线」）。` },
      events: {
        type: 'array', required: true, description: `事件数组（1..${LIMITS.events}）：{ date: 'YYYY-MM-DD', title: ≤${LIMITS.eventTitle} 字符, note?: ≤${LIMITS.note} 字符 }。输出按日期升序（同日按标题、原序）。`,
        items: { type: 'object', additionalProperties: true },
      },
      formats: { type: 'array', description: `导出格式闭集子集（缺省全出：${FORMATS.join('/')}）。` },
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
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `时间线「${value.title}」已生成：${value.counts.events} 个事件，${value.formats.join('/')} →\n${value.files.map((f) => `- ${f.path} (${f.bytes} B)`).join('\n')}`,
      }],
    },
    execute(args) {
      return renderAndExport('timeline', args)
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
      formats: { type: 'array', description: `导出格式闭集子集（缺省全出：${FORMATS.join('/')}）。` },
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
      return renderAndExport('relation_graph', args)
    },
    presentCall: () => ({ card: 'generic', title: '关系图渲染', kind: 'write' }),
  }))

  ctx.tools.register(defineTool({
    name: 'render_flowchart',
    description:
      '流程图渲染与导出（确定性）：步骤按数组序纵向主链（kind 闭集 start起点/process过程/decision判断/end终点，形状随 kind），decision 可带 ≤4 条命名侧支（label+title），'
      + '导出 svg/html/drawio/vsdx/mmd 五格式（mmd=mermaid flowchart TD DSL，可回投会话内 mermaid 渲染面）。诉讼流程（起诉→受理→举证→判决→上诉/执行）、合同履行流程等梳理时使用。'
      + '任意 DAG 布局未施工（侧支为命名终点，不回接主链——具名边界）。同输入两次调用产出逐字节相同工件。',
    parameters: {
      title: { type: 'string', description: `图题（可选，≤${LIMITS.title} 字符；缺省「流程图」）。` },
      steps: {
        type: 'array', required: true, description: `步骤数组（1..${LIMITS.steps}，按数组序连箭头）：{ id: ≤${LIMITS.id} 字符且唯一, title: ≤${LIMITS.eventTitle} 字符, note?: ≤${LIMITS.note} 字符, kind?: start|process|decision|end（缺省 process）, branches?: [{label: ≤${LIMITS.branchLabel} 字符, title, note?}]（≤${LIMITS.branches} 条）}。`,
        items: { type: 'object', additionalProperties: true },
      },
      formats: { type: 'array', description: `导出格式闭集子集（缺省全出：${FORMATS.join('/')}）。` },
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
      return renderAndExport('flowchart', args)
    },
    presentCall: () => ({ card: 'generic', title: '流程图渲染', kind: 'write' }),
  }))
}
