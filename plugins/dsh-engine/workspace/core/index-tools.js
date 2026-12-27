import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { relative, sep } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { extractFileDetailed, revisionKey } from '../extract.mjs'
import { readMaterialSegment } from '../materials.js'
import { loopback } from '../research.js'
import { createResearchLog, appendLogSection, replyToAnnotation, readLog } from '../research-log.js'
import { WORKSPACE_SUBDIRS, LIMITS, str, workspaceError, readWorkspacePath, readCaseRow, resolveWorkspaceTarget, resolveInside, ensureWorkspaceDirs, ensurePortableMetadata, caseAutofill, redactCaseDocx } from './ws-paths.js'
import { walk, readTextFile, searchWorkspace, readResearch, saveResearch, recordMaterialState, FILE_SCHEMA, MATCH_SCHEMA, RESEARCH_SCHEMA } from './ws-files.js'
import { ownershipCheck } from './index-services.js'

const EXTRACT_OUTPUT_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    path: { type: 'string', required: true, description: '相对路径.' }, kind: { type: 'string', required: true, description: 'pdf / docx / doc / xlsx / text.' },
    bytes: { type: 'integer', required: true }, chars: { type: 'integer', required: true, description: '抽取正文的字符数（截断前）.' },
    page_count: { type: 'integer', required: true, description: 'PDF 页数；非 PDF 为 0.' }, quality: { type: 'object', additionalProperties: true },
    total_chars: { type: 'integer' }, total_chars_exact: { type: 'boolean' }, notice: { type: 'string' }, next_page: { type: 'integer' },
    covered_pages: { type: 'array', items: { type: 'integer' } },
    page_texts: { type: 'array', required: true, description: '逐页文本（PDF 1..N，含空页页码）.', items: { type: 'object', additionalProperties: false, properties: { page: { type: 'integer', required: true }, text: { type: 'string', required: true } } } },
    sheets: { type: 'array', required: true, description: '工作表（工作簿名/行列表/单元格坐标，可回查）.', items: { type: 'object', additionalProperties: true, properties: { name: { type: 'string', required: true } } } },
    footnotes: { type: 'array', required: true, items: { type: 'string' }, description: 'DOCX 脚注文本.' },
    coverage: { type: 'array', required: true, description: '逐页来源标注：text-layer / ocr / missing.', items: { type: 'object', additionalProperties: false, properties: { page: { type: 'integer', required: true }, source: { type: 'string', required: true } } } },
    encoding: { type: 'string', required: true, description: '文本文件的编码（utf-8 / gb18030）；非文本为空.' },
    needs_ocr: { type: 'boolean', required: true, description: '有无文本层且缺 OCR 引擎的页存在为 true.' },
    truncated: { type: 'boolean', required: true, description: 'text 投影是否因 max_chars 被截断（pages 不截断）.' },
    extractor_version: { type: 'string', required: true, description: '解析器版本标注.' },
    text: { type: 'string', required: true, description: '抽取到的纯文本（可能截断）.' },
    document_ref: { type: 'object', additionalProperties: true, description: '稳定材料引用（materialId/revision/coverage/relocated?）.' },
  },
}

function registerFileAndSearchTools(ctx, { materialsStore }) {
  ctx.tools.register(defineTool({
    name: 'case_files_list',
    description: '列出某个案件案卷目录里的文件（支持子目录，最多 500 条，跳过 node_modules/.git）。用户问「这个案子有哪些材料」「案卷目录里有什么」时使用；拿到 path 再用 case_file_read 读正文。原件只读。',
    parameters: { case_id: { type: 'string', required: true, description: '案件 id.' }, subpath: { type: 'string', description: '只看某个子目录（相对案卷目录）.' }, limit: { type: 'integer', description: '条数上限，默认 200，最大 500.' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { root: { type: 'string', required: true, description: '案卷目录绝对路径.' }, count: { type: 'integer', required: true }, entries: { type: 'array', required: true, items: FILE_SCHEMA } } },
      render: (_args, v) => [{ type: 'text', text: v.count === 0 ? `案卷目录是空的：${v.root}` : `案卷目录 ${v.root} 下 ${v.count} 项：\n` + v.entries.map(e => `- ${e.is_dir ? '[目录] ' : ''}${e.path}${e.is_dir ? '' : `（${e.size} B）`}`).join('\n') }],
    },
    async execute(args) {
      await ownershipCheck(str(args?.case_id), args)
      const found = readWorkspacePath(str(args?.case_id)), start = resolveInside(found.root, args?.subpath)
      if (!existsSync(start)) throw workspaceError(`子目录不存在: ${args?.subpath}`, 404)
      const entries = await walk(found.root, start, { limit: Math.min(Math.max(Number(args?.limit) || 200, 1), LIMITS.files), depth: LIMITS.depth })
      return { root: found.root, count: entries.length, entries }
    },
    presentCall: () => ({ card: 'generic', title: '案卷文件', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'case_file_read',
    description: '读取案卷目录里一个文本文件的正文（默认 256 KB 上限，二进制会拒绝）。文件 path 来自 case_files_list；只能读该案卷目录内的文件。原件只读。',
    parameters: { case_id: { type: 'string', required: true, description: '案件 id.' }, path: { type: 'string', required: true, description: '相对案卷目录的文件路径.' }, offset: { type: 'integer', description: '起始字节偏移，默认 0（分段续读）.' }, max_bytes: { type: 'integer', description: '读取字节上限，默认 262144，最大 1048576.' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { path: { type: 'string', required: true }, bytes: { type: 'integer', required: true }, preview_bytes: { type: 'integer', required: true }, truncated: { type: 'boolean', required: true }, text: { type: 'string', required: true }, offset: { type: 'integer' }, next_offset: { type: 'integer' }, has_more: { type: 'boolean' }, document_ref: { type: 'object', additionalProperties: true } } },
      render: (_args, v) => [{ type: 'text', text: `# ${v.path}（${v.bytes} 字节${v.truncated ? '，已截断' : ''}）\n\n${v.text}` }],
    },
    async execute(args) {
      await ownershipCheck(str(args?.case_id), args)
      const caseId = str(args?.case_id), found = readWorkspacePath(caseId), target = resolveInside(found.root, args?.path)
      if (!existsSync(target)) throw workspaceError(`文件不存在: ${args?.path}`, 404)
      const relPath = relative(found.root, target).split(sep).join('/')
      const hasOffset = args?.offset !== undefined && args?.offset !== null && args?.offset !== ''
      const rawMax = args?.max_bytes !== undefined && args?.max_bytes !== null && args?.max_bytes !== '' ? Number(args.max_bytes) : null
      if (hasOffset || (rawMax !== null && rawMax < 1024)) {
        const seg = await readMaterialSegment(found.root, relPath, hasOffset ? Number(args.offset) : 0, rawMax ?? LIMITS.readBytes)
        return { path: seg.path, bytes: seg.bytes, preview_bytes: seg.preview_bytes, truncated: seg.truncated, text: seg.text, offset: seg.offset, next_offset: seg.next_offset, has_more: seg.has_more, document_ref: materialsStore.documentRefFor(caseId, relPath, { coverage: seg.has_more ? 'partial' : 'full' }) }
      }
      const res = await readTextFile(found.root, target, args?.max_bytes)
      return { ...res, offset: 0, next_offset: res.preview_bytes, has_more: res.truncated, document_ref: materialsStore.documentRefFor(caseId, relPath, { coverage: res.truncated ? 'partial' : 'full' }) }
    },
    presentCall: () => ({ card: 'generic', title: '读取材料', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'workspace_search',
    description: '在案卷目录里按关键词检索（文件名 + 文本内容，最多 50 条命中 / 400 个文件）。用户问「材料里哪里提到过……」「找一下合同里的违约金」时使用；返回相对路径、行号与摘要。',
    parameters: { case_id: { type: 'string', required: true, description: '案件 id.' }, query: { type: 'string', required: true, description: '关键词（大小写不敏感）.' }, limit: { type: 'integer', description: '命中上限，默认 20，最大 50.' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { query: { type: 'string', required: true }, scanned: { type: 'integer', required: true, description: '扫描的文件数.' }, matches: { type: 'array', required: true, items: MATCH_SCHEMA } } },
      render: (_args, v) => [{ type: 'text', text: v.matches.length === 0 ? `案卷目录里没有命中「${v.query}」（扫描 ${v.scanned} 个文件）。` : `命中 ${v.matches.length} 处（扫描 ${v.scanned} 个文件）：\n` + v.matches.map(m => `- ${m.path}${m.line === 0 ? '' : `:${m.line}`}：${m.preview}`).join('\n') }],
    },
    async execute(args) { await ownershipCheck(str(args?.case_id), args); return searchWorkspace(readWorkspacePath(str(args?.case_id)).root, args?.query, args?.limit) },
    presentCall: () => ({ card: 'generic', title: '材料检索', kind: 'search' }),
  }))
}

async function executeExtractTool(materialsStore, args, exec) {
  await ownershipCheck(str(args?.case_id), args)
  const caseId = str(args?.case_id), found = readWorkspacePath(caseId), target = resolveInside(found.root, args?.path)
  if (!existsSync(target)) throw workspaceError(`文件不存在: ${args?.path}`, 404)
  if ((await stat(target)).isDirectory()) throw workspaceError('目标是目录，不是文件', 400)
  const buffer = await readFile(target), materialPath = relative(found.root, target).split(sep).join('/'), bufferRevision = revisionKey(buffer)
  await recordMaterialState(materialPath, bufferRevision, 'processing')
  let extracted
  try { extracted = await extractFileDetailed(buffer, target, { signal: exec?.signal, startPage: args.start_page, endPage: args.end_page }) }
  catch (error) { await recordMaterialState(materialPath, bufferRevision, 'failed', { error: error instanceof Error ? error.message : String(error) }); throw workspaceError(error instanceof Error ? error.message : String(error), 400) }
  const status = extracted.needs_ocr === true ? 'needs_ocr' : extracted.quality.status === 'no_readable_text' ? 'failed' : extracted.truncated || extracted.total_chars_exact === false ? 'partial' : 'ready'
  await recordMaterialState(materialPath, extracted.revision, status, { extractorVersion: extracted.extractorVersion, quality: extracted.quality, ...(status === 'needs_ocr' ? { error: '存在无文本层且缺 OCR 引擎的页' } : {}) })
  const limit = Math.min(Math.max(Number(args?.max_chars) || 120000, 1000), 400000), truncated = extracted.truncated || extracted.text.length > limit
  return {
    path: materialPath, kind: extracted.kind, bytes: extracted.bytes, chars: extracted.text.length, page_count: extracted.page_count ?? extracted.pages?.length ?? 0,
    quality: extracted.quality, total_chars: extracted.total_chars ?? extracted.text.length, total_chars_exact: extracted.total_chars_exact ?? true, covered_pages: extracted.covered_pages ?? [],
    ...(extracted.next_page && { next_page: extracted.next_page }), ...(truncated && { notice: extracted.notice ?? '[文本超出提取上限，已截断]' }),
    page_texts: extracted.pages ?? [], sheets: extracted.sheets ?? [], footnotes: extracted.footnotes ?? [], coverage: extracted.coverage ?? [],
    encoding: extracted.encoding ?? '', needs_ocr: extracted.needs_ocr === true, truncated, extractor_version: extracted.extractorVersion,
    text: truncated ? extracted.text.slice(0, limit) : extracted.text,
    document_ref: materialsStore.documentRefFor(caseId, materialPath, { coverage: (truncated || extracted.needs_ocr === true || (extracted.coverage ?? []).some(c => c.source === 'missing')) ? 'partial' : 'full', revision: extracted.revision }),
  }
}

function registerCaseMutateTools(ctx, { materialJobs }) {
  ctx.tools.register(defineTool({
    name: 'case_file_redact',
    description: '对案卷里的一份 docx 做「归一化 + 脱敏」：把每个段落里的跨 run 文本拼起来，用脱敏库里启用的规则替换，结果写到案卷 outputs/ 下的新文件（原文件不动）。用户说「把这份合同脱敏一份」「给起诉状去个人信息」时使用；命中规则与条数会一并返回，便于核对。',
    parameters: { case_id: { type: 'string', required: true, description: '案件 id.' }, path: { type: 'string', required: true, description: '相对案卷目录的 .docx 路径.' }, output: { type: 'string', description: '输出文件名（相对 outputs/，默认 <原名>.redacted.docx）.' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { source: { type: 'string', required: true }, output: { type: 'string', required: true }, bytes: { type: 'integer', required: true }, paragraphs: { type: 'integer', required: true }, changed: { type: 'integer', required: true }, hits: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: { rule: { type: 'string', required: true }, count: { type: 'integer', required: true } } } } } },
      render: (_args, v) => [{ type: 'text', text: `已脱敏：${v.source} → ${v.output}（${v.paragraphs} 段、改写 ${v.changed} 段、命中 ${v.hits.reduce((s, h) => s + h.count, 0)} 处${v.hits.length === 0 ? '' : `：${v.hits.map(h => `${h.rule}×${h.count}`).join('、')}`}）` }],
    },
    async execute(args) { await ownershipCheck(str(args?.case_id), args); return redactCaseDocx(readWorkspacePath(args?.case_id), args?.path, args?.output) },
    presentCall: () => ({ card: 'generic', title: 'docx 脱敏', kind: 'other' }),
  }))
  ctx.tools.register(defineTool({
    name: 'case_autofill',
    description: '从案卷材料里自动抽取案件字段并回填案件：案号、法院（写入 subtitle）、原告/申请人（party）、标的额/价款（amount）、案由（case_type）。默认**只填空字段**，不覆盖已有值；overwrite=true 才覆盖。用户说「按这份起诉状把案件信息补全」时使用；抽取是规则启发式，回填后应让用户核对。',
    parameters: { case_id: { type: 'string', required: true, description: '案件 id.' }, path: { type: 'string', required: true, description: '相对案卷目录的材料路径（pdf/docx/txt 均可）.' }, overwrite: { type: 'boolean', description: 'true = 覆盖已有字段（默认只填空）. ' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { case_id: { type: 'string', required: true }, extracted: { type: 'object', additionalProperties: true, required: true }, updated: { type: 'array', required: true, items: { type: 'string' } }, skipped: { type: 'array', required: true, items: { type: 'string' } } } },
      render: (_args, v) => [{ type: 'text', text: `抽取字段：${Object.entries(v.extracted).map(([k, e]) => `${k}=${e}`).join('；') || '（无）'}\n回填 ${v.updated.length} 项${v.updated.length === 0 ? '' : `：${v.updated.join('、')}`}；跳过 ${v.skipped.length} 项${v.skipped.length === 0 ? '' : `：${v.skipped.join('、')}`}` }],
    },
    async execute(args) {
      await ownershipCheck(str(args?.case_id), args)
      const r = await caseAutofill(readWorkspacePath(args?.case_id), args?.path, { overwrite: args?.overwrite === true })
      return { case_id: r.caseId, extracted: r.extracted, updated: r.updated, skipped: r.skipped }
    },
    presentCall: () => ({ card: 'generic', title: '自动回填', kind: 'other' }),
  }))
  ctx.tools.register(defineTool({
    name: 'case_material_jobs',
    description: '查询当前案件的材料解析作业状态与失败明细（作业按案串行、逐件落盘；加密件被拦在识别之前，locked/unsupported/busy/错误各具名）。用户问「材料解析到哪了」「哪些材料失败了」时使用。',
    parameters: { case_id: { type: 'string', required: true, description: '案件 id.' } },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, v) => [{ type: 'text', text: v.jobs.length === 0 ? `案件 ${v.caseId} 还没有材料作业。` : `案件 ${v.caseId} 共 ${v.jobs.length} 个作业：\n` + v.jobs.map(j => `- ${j.id} · ${j.status} · 第 ${j.attempt} 轮 · 成功${j.counts.done ?? 0}/部分${j.counts.partial ?? 0}/拒绝${j.counts.rejected ?? 0}/失败${j.counts.failed ?? 0}` + ([...j.failed.map(r => `失败 ${r.name}（${r.code}：${r.message}）`), ...j.rejected.map(r => `拒绝 ${r.name}（${r.message}）`)].length ? `\n  ${[...j.failed.map(r => `失败 ${r.name}（${r.code}：${r.message}）`), ...j.rejected.map(r => `拒绝 ${r.name}（${r.message}）`)].join('\n  ')}` : '')).join('\n') }],
    },
    async execute(args) {
      await ownershipCheck(str(args?.case_id), args)
      const caseId = str(args?.case_id)
      if (caseId === '') throw workspaceError('缺少案件 id', 400)
      return { caseId, jobs: materialJobs.list(caseId).jobs.map(j => ({ id: j.id, status: j.status, attempt: j.attempt, generation: j.generation, counts: j.counts, message: j.message ?? '', failed: j.items.filter(i => i.status === 'failed').map(i => ({ name: i.name, code: i.error?.code ?? '', message: i.error?.message ?? '' })), rejected: j.items.filter(i => i.status === 'rejected').map(i => ({ name: i.name, message: i.error?.message ?? '' })) })) }
    },
    presentCall: () => ({ card: 'generic', title: '材料作业状态', kind: 'read' }),
  }))
}

function registerCaseActionTools(ctx, env) {
  ctx.tools.register(defineTool({
    name: 'case_file_extract',
    description: '把案卷目录里的一份材料抽成可回查的原文：支持 PDF / DOCX / XLSX / DOC / TXT / MD / CSV 等，自动识别 UTF-8 与 GBK。返回逐页文本（page 引用真实页号）、工作表（按名/坐标回查）、脚注与解析覆盖标注；用户说「读一下这份起诉状 PDF」「看看这份合同写了什么」「第几页写了什么」时使用；扫描页没有 OCR 引擎时coverage 会如实标注 missing，此时应告诉用户需要 OCR 或手工录入，**不要编造内容**。',
    parameters: { case_id: { type: 'string', required: true, description: '案件 id.' }, path: { type: 'string', required: true, description: '相对案卷目录的文件路径（来自 case_files_list）.' }, max_chars: { type: 'integer', description: '返回正文 text 投影的字符上限，默认 120000，最大 400000；pages 原样保留.' }, start_page: { type: 'integer', description: '从指定 PDF 页（1 起）继续读取。' }, end_page: { type: 'integer', description: '读到指定 PDF 页（含）。' } },
    output: {
      schema: EXTRACT_OUTPUT_SCHEMA,
      render: (_args, v) => [{ type: 'text', text: v.quality?.status === 'no_readable_text' ? '没有可读正文，请核对原件或使用本机 OCR。' : v.needs_ocr ? `${v.path} 有无文本层的页（coverage 标 missing），缺少可用的本机 OCR 引擎；请提示用户需要 OCR 或手工录入，不要编造内容。` : `# ${v.path}（${v.kind}${v.page_count > 0 ? ` · ${v.page_count} 页` : ''} · ${v.chars} 字${v.encoding === '' ? '' : ` · ${v.encoding}`}${v.truncated ? ' · text 已截断' : ''}）\n${v.quality?.warning ?? ''}\n${v.notice ?? ''}\n${v.text}` }],
    },
    execute: (args, exec) => executeExtractTool(env.materialsStore, args, exec),
    presentCall: () => ({ card: 'generic', title: '解析材料', kind: 'read' }),
  }))
  ctx.tools.register(defineTool({
    name: 'case_workspace_init',
    description: '初始化案件的案卷目录结构：在案件的 workspace_path 下建 documents / evidence / notes / outputs 四个子目录（已存在则跳过，可重复调用）。用户说「给这个案子建案卷目录」「整理材料目录」时使用；案件没有 workspace_path 时会返回错误，需先用 case_update 设置。',
    parameters: { case_id: { type: 'string', required: true, description: '案件 id.' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { root: { type: 'string', required: true, description: '案卷目录绝对路径.' }, created: { type: 'array', required: true, items: { type: 'string' }, description: '本次新建的子目录.' }, existing: { type: 'array', required: true, items: { type: 'string' }, description: '原本已存在的子目录.' }, metadataFiles: { type: 'array', required: true, items: { type: 'string' }, description: '本次首次生成的便携元数据文件（case.yaml/AGENTS.md；已有文件不覆盖）.' } } },
      render: (_args, v) => [{ type: 'text', text: `案卷目录：${v.root}\n- 已存在：${v.existing.length === 0 ? '（无）' : v.existing.join('、')}\n- 本次新建：${v.created.length === 0 ? '（无）' : v.created.join('、')}` + (Array.isArray(v.metadataFiles) && v.metadataFiles.length ? `\n- 便携元数据：${v.metadataFiles.join('、')}（已存在的不覆盖）` : '') }],
    },
    async execute(args) {
      await ownershipCheck(str(args?.case_id), args)
      const found = resolveWorkspaceTarget(args?.case_id), created = await ensureWorkspaceDirs(found.root)
      return { root: found.root, created, existing: WORKSPACE_SUBDIRS.filter(n => !created.includes(n)), metadataFiles: await ensurePortableMetadata(found.root, readCaseRow(args?.case_id)) }
    },
    presentCall: () => ({ card: 'generic', title: '初始化案卷目录', kind: 'other' }),
  }))
  registerCaseMutateTools(ctx, env)
}

function registerEvidenceAndTaskTools(ctx, { researchService, materialJobs }, runHeaders) {
  const durable = researchService.durable
  for (const [name, description, parameters] of [
    ['workspace_research_run', '分阶段深研，默认单代理，明确指定 strict 才进入严格模式。', { query: { type: 'string', required: true }, mode: { type: 'string' }, documentIds: { type: 'array', items: { type: 'string' } } }],
    ['workspace_translate', '逐段翻译为待核预览，须人工保存。', { targetLang: { type: 'string', required: true }, model: { type: 'string', required: true }, segments: { type: 'array', items: { type: 'string' }, required: true }, glossary: { type: 'string' } }],
  ]) ctx.tools.register(defineTool({ name, description, parameters: { ...parameters, caseId: { type: 'string' }, taskId: { type: 'string' } }, output: { schema: { type: 'object', additionalProperties: true } }, execute: (args, exec) => durable.start({ ...args, mode: name === 'workspace_translate' ? 'translate' : args.mode === 'strict' ? 'strict' : 'single' }, runHeaders(), exec?.signal, name), presentCall: () => ({ card: 'generic', title: description, kind: 'other' }) }))
  const casesLoopback = (path, body, exec) => loopback('/v1/dsh/plugin-api' + path, { method: body === undefined ? 'GET' : 'POST', ...(body === undefined ? {} : { body }), requestHeaders: runHeaders(), signal: exec?.signal })
  ctx.tools.register(defineTool({ name: 'evidence_list', description: '列出案件证据材料（卷宗）清单与版本。这是进入页卡阅读前的入口：先用它拿材料 ID，再调用 evidence_read。卷内页卡数量以 materials/pages 实读为准。', parameters: { caseId: { type: 'string', required: true } }, async execute(args, exec) { await ownershipCheck(str(args?.caseId), args); const r = await casesLoopback('/api/juscite-cases/evidence-lists', { caseId: str(args?.caseId), action: 'read' }, exec); return { caseId: str(args?.caseId), materials: r.materials ?? [], lists: r.lists ?? [] } }, presentCall: () => ({ card: 'generic', title: '证据材料清单', kind: 'read' }) }))
  ctx.tools.register(defineTool({ name: 'evidence_search', description: '按关键词检索已授权案件的证据材料与页卡（人名、文书名、交易关键词）。返回命中定位线索；检索命中只代表定位线索，不等于已经覆盖阅读，不据此称全文已读。', parameters: { query: { type: 'string', required: true } }, async execute(args, exec) { const q = str(args?.query), r = await casesLoopback('/api/juscite-cases/evidence/search?q=' + encodeURIComponent(q), undefined, exec); return { query: q, hits: r.hits ?? [], count: r.count ?? 0, note: '命中=定位线索；覆盖阅读须用 evidence_read/evidence_pages 逐页读完' } }, presentCall: () => ({ card: 'generic', title: '证据检索', kind: 'read' }) }))
  for (const [name, description] of [
    ['evidence_read', '按材料 ID 读取页卡正文与视觉/OCR 摘录（默认起始页，带上下文可扩）。这是办案分析的关键工具：必须基于返回的页卡内容，而不是只凭文件名或目录标题；不得以抽样代替覆盖阅读。'],
    ['evidence_pages', '按材料 ID 连续页范围读取页卡（page_start/page_end，含末页与失败页状态）。完整阅读用连续范围或分批连续调用；输出带 partial/缺页清单与源 revision。'],
  ]) ctx.tools.register(defineTool({ name, description, parameters: { caseId: { type: 'string', required: true }, volume_id: { type: 'string', required: true }, material_uid: { type: 'string' }, page_start: { type: 'number' }, page_end: { type: 'number' }, context_pages: { type: 'number' } }, async execute(args, exec) { await ownershipCheck(str(args?.caseId), args); return casesLoopback('/api/juscite-cases/materials/pages', { caseId: str(args?.caseId), volumeId: str(args?.volume_id), material_uid: str(args?.material_uid), page_start: args?.page_start, page_end: args?.page_end, context_pages: args?.context_pages }, exec) }, presentCall: () => ({ card: 'generic', title: name === 'evidence_read' ? '页卡阅读' : '连续页阅读', kind: 'read' }) }))
  ctx.tools.register(defineTool({ name: 'task_get', description: '按任务 ID 读取单个材料整理（解析/识别）任务的详细进度快照。任务 ID 来自材料作业；只读监控，不会暂停或修改任务。', parameters: { taskId: { type: 'string', required: true } }, async execute(args) { const taskId = str(args?.taskId), { job } = materialJobs.status(taskId); await ownershipCheck(str(job?.caseId), args); return { taskId, job: { id: job.id, caseId: job.caseId, status: job.status, attempt: job.attempt, counts: job.counts ?? null, message: job.message ?? '', failed: (job.items ?? []).filter(i => i.status === 'failed').map(i => ({ name: i.name, code: i.error?.code ?? '', message: i.error?.message ?? '' })), rejected: (job.items ?? []).filter(i => i.status === 'rejected').map(i => ({ name: i.name, message: i.error?.message ?? '' })) } } }, presentCall: () => ({ card: 'generic', title: '材料整理任务进度', kind: 'read' }) }))
}

function registerResearchAndEvidenceTools(ctx, env) {
  const { researchService } = env, runHeaders = () => new Headers(ctx.connection.requestHeaders?.() ?? {})
  ctx.tools.register(defineTool({
    name: 'case_research_get', description: '读取某个案件的研究记录（主题、研究要点、候选法源/判例列表）。用户说「之前关于这个案子的检索笔记」时使用。',
    parameters: { case_id: { type: 'string', required: true, description: '案件 id.' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { record: RESEARCH_SCHEMA } },
      render: (_args, v) => [{ type: 'text', text: v.record.updated_at === '' ? '还没有研究记录。' : `# ${v.record.topic || '（未命名主题）'}\n\n${v.record.notes}` + (v.record.candidates.length === 0 ? '' : `\n\n候选：\n${v.record.candidates.map(e => `- ${e}`).join('\n')}`) }],
    },
    async execute(args) {
      await ownershipCheck(str(args?.case_id), args)
      if (args?.log_op === 'read' && args?.log_path) return { record: await readResearch(args?.case_id), log: await readLog(readWorkspacePath(args?.case_id).root, args.log_path) }
      return { record: await readResearch(args?.case_id) }
    },
    presentCall: () => ({ card: 'generic', title: '研究记录', kind: 'read' }),
  }))
  ctx.tools.register(defineTool({
    name: 'case_research_save', description: '保存/更新某个案件的研究记录（只传要改的字段：topic / notes / candidates 数组）。用户说「把这段检索结论记到这个案子上」「记下候选法条」时使用；candidates 传空数组表示清空。',
    parameters: { case_id: { type: 'string', required: true, description: '案件 id.' }, topic: { type: 'string', description: '研究主题.' }, notes: { type: 'string', description: '研究要点（Markdown）.' }, candidates: { type: 'array', description: '候选项列表（整体替换）.', items: { type: 'string' } } },
    output: { schema: { type: 'object', additionalProperties: false, properties: { record: RESEARCH_SCHEMA } }, render: (_args, v) => [{ type: 'text', text: `已保存研究记录：${v.record.topic || '（未命名）'} · 候选 ${v.record.candidates.length} 条` }] },
    async execute(args) {
      await ownershipCheck(str(args?.case_id), args)
      if (str(args?.case_id) === '') throw workspaceError('缺少案件 id', 400)
      if (args?.log_op) {
        const { root } = readWorkspacePath(args.case_id)
        if (args.log_op === 'create') { const created = await createResearchLog(root, args.case_id, args.task_id || args.log_id || 'task', args); return { record: await saveResearch(args.case_id, { log_meta: created }), log: created } }
        if (args.log_op === 'append') return { record: await readResearch(args.case_id), log: await appendLogSection(root, args.log_path, args) }
        if (args.log_op === 'reply') return { record: await readResearch(args.case_id), log: await replyToAnnotation(root, args.log_path, args) }
      }
      return { record: await saveResearch(args.case_id, args ?? {}) }
    },
    presentCall: () => ({ card: 'generic', title: '保存研究记录', kind: 'other' }),
  }))
  ctx.tools.register(defineTool({
    name: 'research_run', description: '发起法规深研：在真实模型回合上执行检索/精读/审稿并产出 Markdown 研究报告（写入 docs 文书）。mode 默认普通单代理；strict 为严格分阶段核验。scope 四开关（本案材料/本地法库/外网/法域）独立生效；案例判例检索能力以 MCP 中心就绪门真实结果为准，判例不可用不补造案号。',
    parameters: { case_id: { type: 'string' }, request: { type: 'string', required: true }, mode: { type: 'string' }, scope: { type: 'object', additionalProperties: true }, requiredSkillIds: { type: 'array', items: { type: 'string' } }, manifest: { type: 'object', additionalProperties: true }, fallback_model_id: { type: 'string' } },
    output: { schema: { type: 'object', additionalProperties: true } },
    execute: (args, exec) => researchService.startResearchRun({ requiredSkillIds: args.requiredSkillIds, manifest: args.manifest, signal: exec?.signal, requestHeaders: runHeaders(), caseId: str(args?.case_id), request: str(args?.request), mode: args?.mode, scope: args?.scope, fallbackModelId: str(args?.fallback_model_id) }),
    presentCall: () => ({ card: 'generic', title: '发起法规深研', kind: 'other' }),
  }))
  ctx.tools.register(defineTool({
    name: 'research_status', description: '查询法规深研 run 的真实状态（含质量门三态与未核缺口；按 runId 读真状态，不靠内存终态）。',
    parameters: { run_id: { type: 'string', required: true } }, output: { schema: { type: 'object', additionalProperties: true } },
    async execute(args, exec) {
      const run = researchService.getResearchRun(str(args?.run_id))
      if (run.manifest || run.mode === 'material-question') {
        const scope = await env.materials.scope(exec.threadId, runHeaders(), exec.signal, exec.turnId)
        if (scope.caseId !== run.caseId || (run.materialThreadId && scope.threadId !== run.materialThreadId)) throw workspaceError('document_scope_denied', 403)
      }
      return run
    },
    presentCall: () => ({ card: 'generic', title: '法规深研状态', kind: 'read' }),
  }))
  ctx.tools.register(defineTool({
    name: 'research_stop', description: '停止法规深研 run：真实终结后台模型回合（interrupt），不是只断开事件流。',
    parameters: { run_id: { type: 'string', required: true } }, output: { schema: { type: 'object', additionalProperties: true } },
    execute: args => researchService.stopResearchRun(str(args?.run_id)), presentCall: () => ({ card: 'generic', title: '停止法规深研', kind: 'other' }),
  }))
  registerEvidenceAndTaskTools(ctx, env, runHeaders)
}

export function registerCoreWorkspaceTools(ctx, env) {
  registerFileAndSearchTools(ctx, env)
  registerCaseActionTools(ctx, env)
  registerResearchAndEvidenceTools(ctx, env)
}
