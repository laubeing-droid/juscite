/** Case-graph routes/tools, artifact routes, and 3 diagram render tools for viz. */
import { existsSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { createCaseGraphService } from './case-graph.js'
import { DEFAULT_FORMATS, FORMATS, LIMITS, layoutRelationGraph, renderSvg, resolveArtifactsDir, vizError } from './layout-render.js'
import { normalizeRelationGraph } from './export-service.js'

const ARTIFACT_MIME = {
  svg: 'image/svg+xml', html: 'text/html;charset=utf-8', drawio: 'application/xml',
  vsdx: 'application/vnd.ms-visio.drawing', mmd: 'text/plain;charset=utf-8',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  md: 'text/markdown;charset=utf-8', json: 'application/json;charset=utf-8',
}

const BASE_OUTPUT_PROPS = {
  title: { type: 'string', required: true, description: '图题。' },
  hash: { type: 'string', required: true, description: '内容寻址 hash 前 8 hex。' },
  dir: { type: 'string', required: true, description: '工件目录绝对路径。' },
  counts: { type: 'object', required: true, additionalProperties: true, description: '节点计数。' },
  formats: { type: 'array', required: true, items: { type: 'string' }, description: '实际导出格式。' },
  files: { type: 'array', required: true, items: { type: 'object', additionalProperties: true }, description: '工件清单 {format,path,bytes}。' },
  mermaid: { type: 'string', required: true, description: 'mermaid DSL 全文。' },
}

async function localRead(ctx, path, requestHeaders, signal) {
  const url = new URL(path, process.env.JUSCITE_RUNTIME_URL)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw vizError('图件只能回查本机业务来源', 403)
  const headers = new Headers(ctx.connection.requestHeaders?.() ?? requestHeaders)
  if (process.env.JUSCITE_RUNTIME_TOKEN) headers.set('authorization', 'Bearer ' + process.env.JUSCITE_RUNTIME_TOKEN)
  const response = await fetch(url, { headers, signal, redirect: 'error' })
  if (!response.ok) throw vizError('案件或来源不可用', response.status)
  return response.json()
}

async function resolveGraphAnchors(graphData, input, read, lookup, signal) {
  const facts = graphData.nodes.filter((r) => r.fact_ref)
  let sheet
  if (facts.length) {
    try {
      const cur = await read('/v1/dsh/plugin-api/api/juscite-cases/facts/sheet?caseId=' + encodeURIComponent(input.caseId))
      if (cur.caseId === input.caseId && Number.isSafeInteger(cur.revision) && cur.revision > 0 && Array.isArray(cur.payload?.facts)) sheet = cur
    } catch { signal?.throwIfAborted(); sheet = null }
  }
  const factLinks = facts.map((r) => ({
    entity: r.id, fid: r.fact_ref, basisRevision: r.basisRevision, revision: sheet?.revision,
    status: !sheet ? 'UNKNOWN' : sheet.revision === r.basisRevision && sheet.payload.facts.some((f) => f?.fid === r.fact_ref && !f.deleted) ? 'current' : 'stale',
  }))
  const anchors = []
  for (const row of [...graphData.nodes, ...graphData.edges, ...graphData.datasets]) {
    for (const ref of row.source_refs) {
      const doc = await lookup(ref)
      const page = /^(?:第)?(\d+)(?:页)?$/.exec(ref.locator ?? '')
      const content = page && doc?.content?.split('\f')[Number(page[1]) - 1]
      const status = doc === null ? 'missing' : doc && ref.revision && doc.revision !== ref.revision ? 'stale' : doc && (!ref.revision || ref.revision === doc.revision) && content && ref.quote && content.includes(ref.quote) ? 'located' : 'unknown'
      anchors.push({ entity: row.id, ref, status, revision: doc?.revision })
    }
  }
  return { anchors, factLinks }
}

async function runGraphRequest(ctx, graph, action, input, requestHeaders, signal, threadId) {
  const read = (p) => localRead(ctx, p, requestHeaders, signal)
  if (!input?.caseId) throw vizError('请先选定案件')
  if (threadId && (await read('/v1/threads/' + encodeURIComponent(threadId))).caseId !== input.caseId) throw vizError('当前会话未绑定此案件', 403)
  if ((await read('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?id=' + encodeURIComponent(input.caseId))).case?.id !== input.caseId) throw vizError('案件归属不匹配', 403)
  const docs = new Map()
  const lookup = async (ref) => {
    if (!docs.has(ref.document_id)) {
      try {
        const { document } = await read('/v1/dsh/plugin-api/api/juscite-docs/documents/get?id=' + encodeURIComponent(ref.document_id))
        docs.set(ref.document_id, document?.case_id === input.caseId && document.id === ref.document_id ? document : null)
      } catch (e) { signal?.throwIfAborted(); docs.set(ref.document_id, e.vizStatus === 404 ? null : undefined) }
    }
    return docs.get(ref.document_id)
  }
  const result = await graph(action, input, async (rows) => {
    for (const row of rows) for (const ref of row.source_refs) if (!await lookup(ref)) throw vizError('材料不在本案或无法验证', 403)
  })
  if (!result.workspace) return result
  return { ...result, ...await resolveGraphAnchors(result.workspace.graph, input, read, lookup, signal) }
}

export function mountCaseGraphAndArtifacts(ctx, route, service) {
  const graph = createCaseGraphService(join(resolveArtifactsDir(), 'case-graphs'))
  for (const action of ['get', 'save', 'proposals', 'resolve', 'restore', 'export']) {
    route('case-graph/' + action, ['POST'], async (req) => {
      const body = await req.json()
      return runGraphRequest(ctx, graph, action === 'proposals' && body.patch ? 'propose' : action, body, req.headers, req.signal)
    })
  }
  for (const [toolName, action] of [['get_case_visualization', 'get'], ['propose_case_visual_update', 'propose']]) {
    ctx.tools.register(defineTool({
      name: toolName,
      description: action === 'get' ? '读取当前会话绑定案件的图、版本和来源定位状态。' : '提交当前案件图变更建议，等待律师逐项审阅。不能直接应用。',
      parameters: { caseId: { type: 'string', required: true }, ...(action === 'propose' ? { workspaceId: { type: 'string', required: true }, expectedRevision: { type: 'number', required: true }, patch: { type: 'object', required: true, additionalProperties: true, description: 'base_revision、summary 和节点、边、数据集、视图的 upsert_* / remove_*_ids 八个数组。' } } : {}) },
      execute(args, exec) {
        if (!exec?.threadId) throw vizError('缺少绑定案件的会话', 403)
        return runGraphRequest(ctx, graph, action, args, undefined, exec.signal, exec.threadId)
      },
    }))
  }
  route('render', ['POST'], async (req) => {
    const v = await req.json()
    if (v.type === 'relation_graph' && v.previewOnly === true) return { svg: renderSvg(layoutRelationGraph(normalizeRelationGraph(v.args))) }
    return service.run(v.type, v.args, v.requestId)
  })
  route('cancel', ['POST'], async (req) => service.cancel((await req.json()).requestId))
  route('backup-scope', ['GET', 'HEAD'], () => ({ ok: true, artifactsDir: resolveArtifactsDir() }))
  route('artifacts', ['GET', 'HEAD'], async () => {
    const dir = resolveArtifactsDir()
    if (!existsSync(dir)) return { ok: true, items: [] }
    const files = (await readdir(dir)).filter((n) => /^(timeline|relation_graph|flowchart)-[a-f0-9]{8}\.input\.json$/.test(n)).sort()
    const items = []
    for (const file of files) { const s = JSON.parse(await readFile(join(dir, file), 'utf8')); items.push({ file, type: s.type, title: s.result.title, hash: s.result.hash, formats: s.result.formats }) }
    return { ok: true, items }
  })
  route('artifact', ['GET', 'HEAD'], async (req) => {
    const q = new URL(req.url).searchParams, file = q.get('file')
    if (!/^(timeline|relation_graph|flowchart)-[a-f0-9]{8}\.(svg|html|drawio|vsdx|mmd|pptx|trace\.md|input\.json)$/.test(file || '')) throw vizError('图件文件名无效')
    const path = join(resolveArtifactsDir(), file)
    if (!existsSync(path)) throw vizError('未找到图件文件', 404)
    const contentType = ARTIFACT_MIME[file.split('.').at(-1)] || 'application/octet-stream'
    if (q.get('encoding') === 'base64') return { ok: true, filename: file, contentBase64: (await readFile(path)).toString('base64'), mime: contentType }
    return new Response(await readFile(path), { headers: { 'content-type': contentType, 'content-disposition': 'attachment; filename="' + basename(file) + '"', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" } })
  })
}

export function mountVizRenderTools(ctx, service) {
  ctx.tools.register(defineTool({
    name: 'render_timeline',
    description: '本机时间线与期间图（确定性）：按数据选择日期比例轴、缺日期编号轴或比例期间条；支持已核身份泳道、来源五列表及七格式可编辑导出。新材料用capacity-v1先plan计算容量，再从sources摘录原文render；同输入两次调用产出逐字节相同工件。',
    parameters: {
      title: { type: 'string', description: `图题（可选，≤${LIMITS.title} 字符；缺省「时间线」）。` },
      action: { type: 'string', description: 'plan=先算几何和容量，不写文件；render=按容量写出。默认render。' },
      protocol: { type: 'string', description: 'capacity-v1启用先算后写、来源子序列与已发生事实守卫；原日期事件调用保持兼容。' },
      spans: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '期间数组，与events共计不超过100项。' },
      lanes: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '1至2条语义泳道{id,label,confirmed:true}。' },
      sources: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '原文来源{sid,document,locator,quote,medium:text|image}。' },
      events: { type: 'array', description: '时点数组{ id?,date,title,note?,lane?,src_sids?,factualState }。', items: { type: 'object', additionalProperties: true } },
      formats: { type: 'array', description: `导出格式闭集${FORMATS.join('/')}；缺省${DEFAULT_FORMATS.join('/')}。` },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { diagram: { type: 'string', required: true, description: '恒 "timeline"。' }, ...BASE_OUTPUT_PROPS, plan: { type: 'object', additionalProperties: true, description: 'plan阶段的几何与容量回执。' }, mode: { type: 'string', description: 'dated/numbered/periods形态。' }, capacities: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '逐项几何和容量。' }, warnings: { type: 'array', items: { type: 'string' }, description: '明确提示。' } } },
      render: (_a, v) => [{ type: 'text', text: v.plan ? `时间线「${v.title}」版面已计算，按逐项容量选取原文后再render。此时未写出图件。` : `时间线「${v.title}」已生成：${v.counts.events} 个时点、${v.counts.periods || 0} 个期间，${v.formats.join('/')} →\n${v.files.map((f) => `- ${f.path} (${f.bytes} B)`).join('\n')}` }],
    },
    execute: (args) => service.run('timeline', args),
    presentCall: () => ({ card: 'generic', title: '时间线渲染', kind: 'write' }),
  }))

  ctx.tools.register(defineTool({
    name: 'render_relation_graph',
    description: '关系图渲染与导出（确定性）：实体圆环均匀角距排布，关系=带标签连线，导出 svg/html/drawio/vsdx/mmd 五格式。同输入两次调用产出逐字节相同工件。',
    parameters: {
      title: { type: 'string', description: `图题（可选，≤${LIMITS.title} 字符；缺省「关系图」）。` },
      entities: { type: 'array', required: true, description: `实体数组（1..${LIMITS.entities}）。`, items: { type: 'object', additionalProperties: true } },
      relations: { type: 'array', description: `关系数组（0..${LIMITS.relations}）。`, items: { type: 'object', additionalProperties: true } },
      formats: { type: 'array', description: `导出格式闭集${FORMATS.join('/')}；缺省${DEFAULT_FORMATS.join('/')}。` },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { diagram: { type: 'string', required: true, description: '恒 "relation_graph"。' }, ...BASE_OUTPUT_PROPS } },
      render: (_a, v) => [{ type: 'text', text: `关系图「${v.title}」已生成：${v.counts.entities} 实体/${v.counts.relations} 关系，${v.formats.join('/')} →\n${v.files.map((f) => `- ${f.path} (${f.bytes} B)`).join('\n')}` }],
    },
    execute: (args) => service.run('relation_graph', args),
    presentCall: () => ({ card: 'generic', title: '关系图渲染', kind: 'write' }),
  }))

  ctx.tools.register(defineTool({
    name: 'render_flowchart',
    description: '流程图渲染与导出（确定性）：步骤按数组序纵向主链或显式 edges DAG，导出 svg/html/drawio/vsdx/mmd 五格式。同输入两次调用产出逐字节相同工件。',
    parameters: {
      title: { type: 'string', description: `图题（可选，≤${LIMITS.title} 字符；缺省「流程图」）。` },
      steps: { type: 'array', required: true, description: `步骤数组（1..${LIMITS.steps}）。`, items: { type: 'object', additionalProperties: true } },
      edges: { type: 'array', description: '可选显式连接（0..200）。', items: { type: 'object', additionalProperties: true } },
      formats: { type: 'array', description: `导出格式闭集${FORMATS.join('/')}；缺省${DEFAULT_FORMATS.join('/')}。` },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { diagram: { type: 'string', required: true, description: '恒 "flowchart"。' }, ...BASE_OUTPUT_PROPS } },
      render: (_a, v) => [{ type: 'text', text: `流程图「${v.title}」已生成：${v.counts.steps} 步/${v.counts.branches} 侧支，${v.formats.join('/')} →\n${v.files.map((f) => `- ${f.path} (${f.bytes} B)`).join('\n')}` }],
    },
    execute: (args) => service.run('flowchart', args),
    presentCall: () => ({ card: 'generic', title: '流程图渲染', kind: 'write' }),
  }))
}
