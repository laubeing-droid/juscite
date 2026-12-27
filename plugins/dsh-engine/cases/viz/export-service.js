/** Input normalization, deterministic export pipeline, and minimal OOXML DOCX fallback for viz. */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeTimelineInput, timelinePlan } from './timeline.js'
import { traceMarkdown } from './scene.js'
import { visioParts } from './visio.js'
import {
  DEFAULT_FORMATS, ENTITY_KINDS, FORMAT_EXT, FORMATS, LIMITS, STEP_KINDS,
  canonicalJson, diagramHash, htmlEsc, layoutFlowchart, layoutRelationGraph, layoutTimeline,
  renderDrawio, renderMmd, renderSvg, resolveArtifactsDir, vizError,
} from './layout-render.js'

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

export function zipStore(entries) {
  const chunks = [], central = []
  let offset = 0
  for (const [name, data] of entries) {
    const nameBuf = Buffer.from(name, 'utf8'), crc = crc32(data)
    const local = Buffer.alloc(30 + nameBuf.length)
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(0, 8)
    local.writeUInt16LE(0, 10); local.writeUInt16LE(0x21, 12); local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28)
    nameBuf.copy(local, 30); chunks.push(local, Buffer.from(data))
    const cen = Buffer.alloc(46 + nameBuf.length)
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8)
    cen.writeUInt16LE(0, 10); cen.writeUInt16LE(0, 12); cen.writeUInt16LE(0x21, 14); cen.writeUInt32LE(crc, 16)
    cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(data.length, 24); cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(offset, 42)
    nameBuf.copy(cen, 46); central.push(cen); offset += local.length + data.length
  }
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(central.reduce((s, c) => s + c.length, 0), 12); eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...chunks, ...central, eocd])
}

const renderVsdx = (layout, svg) => zipStore(visioParts(layout, svg))
const renderHtml = (layout, svg, mmd) => `<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${htmlEsc(layout.title)}</title>\n<style>\n  body { font-family: MiSans,'Microsoft YaHei','PingFang SC',sans-serif; margin: 24px auto; max-width: 1200px; background: #F5F6F7; color: #1F2933; }\n  h1 { font-size: 22px; } h2 { font-size: 16px; color: #64707D; }\n  .card { background: #FFFFFF; border: 1px solid #DDE2E7; border-radius: 8px; padding: 16px; overflow-x: auto; }\n  pre { background: #F2F5F8; border-radius: 6px; padding: 12px; font-size: 13px; white-space: pre-wrap; }\n  .meta { color: #64707D; font-size: 13px; }\n</style>\n</head>\n<body>\n<h1>${htmlEsc(layout.title)}</h1>\n<p class="meta">juscite viz · ${htmlEsc(layout.kind)} · 自包含离线 HTML（内嵌 SVG，零外部资源）</p>\n<div class="card">\n${svg.trim()}\n</div>\n<h2>Mermaid 源码（可回投壳内消息渲染面）</h2>\n<pre><code>${htmlEsc(mmd)}</code></pre>\n</body>\n</html>\n`

const str = (value, fallback = '') => (typeof value === 'string' ? value.trim() : fallback)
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
function closedEnum(value, set, label, fallback) {
  if (value === undefined || value === null || value === '') return fallback
  if (!set.includes(value)) throw vizError(`${label}须为 ${set.join('|')}（收到 ${String(value)}）`)
  return value
}

export function normalizeFormats(args) {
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

export function normalizeRelationGraph(args) {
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

export function normalizeFlowchart(args) {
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
    return { id, title: bounded(s?.title, LIMITS.eventTitle, `steps[${i}].title`), note: optionalBounded(s?.note, LIMITS.note, `steps[${i}].note`), kind: closedEnum(s?.kind, STEP_KINDS, `steps[${i}].kind`, 'process'), branches }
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
  timeline: { normalize: normalizeTimelineInput, layout: layoutTimeline, mermaid: true },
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
      env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => inherited.has(k.toLowerCase()))), PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' },
    })
    let stdout = '', failure
    child.stdout.on('data', (c) => { stdout += c }); child.stderr.on('data', () => {})
    child.on('error', (e) => { failure = e }); child.stdin.on('error', (e) => { failure = e })
    child.on('close', (code) => {
      if (signal?.aborted) { reject(vizError('图件生成已取消', 409)); return }
      if (failure || code !== 0) { reject(vizError('本机可编辑导出引擎不可用，请检查Office运行环境', 503)); return }
      try {
        const result = JSON.parse(stdout)
        if (result.ok !== true) throw new Error('editable_export_failed')
        resolveResult(Buffer.from(result.contentBase64, 'base64'))
      } catch { reject(vizError('本机可编辑导出未返回有效文件', 503)) }
    })
    const pages = [], header = layout.kind === 'timeline' ? 148 : 100
    const tiled = Boolean((layout.graphEdges || layout.kind === 'relation_graph') && Math.max(layout.width, layout.height) > 5376)
    if (!tiled && layout.kind !== 'relation_graph' && layout.height > 1000) {
      let top = header
      for (const y of [...new Set(layout.nodes.map((n) => n.y))].sort((a, b) => a - b)) {
        const bottom = Math.max(...layout.nodes.filter((n) => n.y === y).map((n) => n.y + n.h))
        if (bottom - top > 740 && y > top) { pages.push({ top, bottom: y }); top = y }
      }
      pages.push({ top, bottom: layout.height })
    }
    child.stdin.end(JSON.stringify({ svg, pages, header, tiled }))
  })
}

export async function renderAndExport(type, args, signal) {
  const spec = RENDERERS[type]
  if (!Object.hasOwn(RENDERERS, type)) throw vizError(`未知图型：${type}（闭集：${Object.keys(RENDERERS).join('/')}）`, 404)
  const formats = normalizeFormats(args), normalized = spec.normalize(args)
  const hash = diagramHash(canonicalJson({ type, ...normalized, ...(args.projection ? { master: args } : {}) }))
  if (type === 'timeline' && args?.action === 'plan') {
    return { diagram: type, title: normalized.title, hash, dir: resolveArtifactsDir(), counts: { events: normalized.events.length, periods: normalized.spans.length }, formats: [], files: [], mermaid: '', plan: { ...(normalized.projection?.included === 0 ? { capacities: [], mode: 'numbered' } : timelinePlan(normalized)), projection: normalized.projection } }
  }
  const layout = spec.layout(normalized), mmd = renderMmd(layout, normalized), svg = renderSvg(layout)
  const contents = { svg, html: renderHtml(layout, svg, mmd), drawio: renderDrawio(layout), mmd, vsdx: renderVsdx(layout, svg), pptx: formats.includes('pptx') ? await editablePptx(svg, signal, layout) : undefined, trace: traceMarkdown(layout) }
  if (normalized.projection) {
    const meta = layout.trace.map(({ sourceVersion, pageSpan, screening, sourceFactType, analysisSource }) => ({ sourceVersion, pageSpan, screening, sourceFactType, analysisSource }))
    contents.trace += '\n\n### 来源版本、页段、筛查及分析依据（与表格同序）\n' + meta.map((r) => '    ' + JSON.stringify(r)).join('\n')
  }
  const dir = resolveArtifactsDir()
  await mkdir(dir, { recursive: true })
  const files = []
  for (const format of formats) {
    if (signal?.aborted) throw vizError('图件生成已取消', 409)
    const path = join(dir, `${type}-${hash}${FORMAT_EXT[format]}`)
    const buf = typeof contents[format] === 'string' ? Buffer.from(contents[format], 'utf8') : contents[format]
    await writeFile(path, buf); files.push({ format, path, bytes: buf.length })
  }
  const result = { diagram: type, title: layout.title, hash, dir, counts: layout.counts, formats, files, mermaid: mmd }
  if (normalized.projection) result.projection = normalized.projection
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
  return {
    run,
    cancel(id) { const cur = pending.get(id); if (!cur) throw vizError('图件请求已结束或不存在', 404); cur.controller.abort(); return cur.operation.catch(() => ({ ok: true, cancelled: true })) },
    async close() { closed = true; const cur = [...pending.values()]; cur.forEach((r) => r.controller.abort()); await Promise.allSettled(cur.map((r) => r.operation)) },
  }
}

export function minimalDocxFromMarkdown(markdown) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const para = (text, bold = false, size = 0) => {
    const rPr = bold || size ? `<w:rPr>${bold ? '<w:b/>' : ''}${size ? `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>` : ''}</w:rPr>` : ''
    return `<w:p><w:r>${rPr}<w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`
  }
  const body = []
  for (const raw of String(markdown).replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const h = /^(#{1,6})\s+(.*)$/.exec(line)
    if (h) body.push(para(h[2], true, Math.max(24, 44 - h[1].length * 4)))
    else if (/^[-*+]\s+/.test(line)) body.push(para('• ' + line.replace(/^[-*+]\s+/, '')))
    else if (/^>\s?/.test(line)) body.push(para(line.replace(/^>\s?/, '')))
    else body.push(para(line))
  }
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
  const documentXml = `${head}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`
  const contentTypes = `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`
  const rels = `${head}<Relationships xmlns="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`
  return zipStore([['[Content_Types].xml', Buffer.from(contentTypes, 'utf8')], ['_rels/.rels', Buffer.from(rels, 'utf8')], ['word/document.xml', Buffer.from(documentXml, 'utf8')]])
}
