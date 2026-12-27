// Model-facing tool registrations for docs plugin (EXACT-NAME preserving schemas and descriptions).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { resolveLegalDocumentTemplateTool } from './legal-templates.js'
import { requestDocumentPreferences } from './preferences.js'
import { executePdfEncrypt } from './skill-workers.js'

const errOut = (error, fallbackCode) => ({ output: { status: 'error', error: error instanceof Error ? error.message : String(error), code: error?.code || fallbackCode }, isError: true })
const briefTimeout = args => { const v = Number(args?.timeoutMs); return Number.isFinite(v) && v > 0 ? Math.min(Math.max(Math.trunc(v), 1), 600_000) : 120_000 }

function registerDocumentSummaryTool(ctx, docSummaries) {
  const summaryFace = docSummaries ?? {}
  ctx.tools.register(defineTool({
    name: 'document_summary', policy: 'auto',
    description: 'Manage versioned AI summaries for one document. action=draft stores the summary text you produced this turn as a candidate (pass expectedSummaryRevision from the latest summary; identical content does not create a new version). action=adopt records the lawyer accepting a candidate summary by summaryId. action=restore appends a new version copying a historical summary by summaryId; the original document bytes are never modified. A summary must cite source page/paragraph anchors and never replaces the original document or verified facts; unsupported legal inferences must be marked 待核.',
    parameters: {
      action: { type: 'string', required: true, description: 'draft=存候选；adopt=律师采纳候选；restore=恢复历史版本.', enum: ['draft', 'adopt', 'restore'] },
      documentId: { type: 'string', required: true, description: '目标文书 id.' },
      content: { type: 'string', description: 'draft 必填：完整摘要文本（引用原文页段；无法支撑的法律推断标待核）。' },
      context: { type: 'string', description: '来源页段/引用锚说明（如「第2页第3段」。不存在来源页段不能显示已核事实）。' },
      summaryId: { type: 'string', description: 'adopt/restore 必填：目标摘要版本 id（先经 draft 返回列表或 /documents/summaries 读取）。' },
      expectedSummaryRevision: { type: 'integer', description: 'CAS：当前最新摘要版本号；不一致则摘要过时具名失败。' },
    },
    execute: async args => {
      if (typeof summaryFace.saveSummary !== 'function') return { output: { status: 'error', error: '文档摘要宿主面未接线（docSummaries 缺失）' }, isError: true }
      try {
        if (args.action === 'draft') {
          if (typeof args.content !== 'string' || !args.content.trim()) throw new Error('draft 需要完整摘要文本（content）')
          const r = summaryFace.saveSummary({ documentId: args.documentId, content: args.content, context: args.context, author: 'pi-turn-candidate', origin: 'candidate', expectedSummaryRevision: args.expectedSummaryRevision })
          return { output: { status: 'ok', action: 'draft', unchanged: r.unchanged, summary: r.summary, stale: r.stale, documentRevision: r.documentRevision } }
        }
        if (args.action === 'adopt') {
          const r = summaryFace.adoptSummary({ documentId: args.documentId, summaryId: args.summaryId, author: '律师采纳（Pi 工具）', expectedSummaryRevision: args.expectedSummaryRevision })
          return { output: { status: 'ok', action: 'adopt', unchanged: r.unchanged, summary: r.summary, adoptedFrom: r.adoptedFrom, stale: r.stale } }
        }
        if (args.action === 'restore') {
          const r = summaryFace.restoreSummary({ documentId: args.documentId, summaryId: args.summaryId, author: '律师恢复（Pi 工具）', expectedSummaryRevision: args.expectedSummaryRevision })
          return { output: { status: 'ok', action: 'restore', unchanged: r.unchanged, summary: r.summary, restoredFrom: r.restoredFrom, stale: r.stale } }
        }
        return { output: { status: 'error', error: `未知 action: ${args.action}` }, isError: true }
      } catch (error) { return errOut(error, 'document_summary_failed') }
    },
    presentCall: () => ({ card: 'generic', title: '文书摘要', kind: 'write' }),
  }))
}

function registerSummaryAndBriefTools(ctx, docSummaries, briefFace) {
  registerDocumentSummaryTool(ctx, docSummaries)
  const brief = briefFace ?? {}
  ctx.tools.register(defineTool({
    name: 'brief_build', policy: 'auto',
    description: '把选定事实与争点按现有 viz-chronicle 渲染输入生成 A4 四列呈报简表（SVG，分页/红仅争点组/页脚连号/来源索引），并落档到 docs 同库 CAS；返回完整 JSON：遗漏清单、未核图转录限制、来源索引、字号/页数、claimId。超时或取消具名报错且不落档。',
    parameters: {
      caseId: { type: 'string', required: true, description: '案件编号（读 cases 已确认事实快照 facts/export）。' },
      selection: { type: 'object', additionalProperties: true, description: '可选选择：{ fids?: string[] 选定事实编号, issues?: [{fid, issue}] 争点分组 }；缺省取快照全部事实。' },
      title: { type: 'string', description: '可选简表副标题覆盖（默认取事实底稿案名）。' },
      timeoutMs: { type: 'integer', description: '构建超时毫秒（默认 120000，上限 600000）；超时具名报错且不落档。' },
    },
    execute: async (args, exec) => {
      if (typeof brief.build !== 'function') return { output: { status: 'error', error: '简表宿主面未接线（briefFace 缺失）', code: 'brief_unwired' }, isError: true }
      try { return { output: await brief.build(args ?? {}, { signal: exec?.signal, timeoutMs: briefTimeout(args) }) } }
      catch (error) { return errOut(error, 'brief_build_failed') }
    },
    presentCall: () => ({ card: 'generic', title: '生成呈报简表', kind: 'write' }),
  }))
  ctx.tools.register(defineTool({
    name: 'brief_export', policy: 'auto',
    description: '导出已生成的呈报简表：逐格式真实状态（svg/pdf/png/word），font 替换清单、遗漏清单与未核图转录限制；缺 cairosvg 时 PDF 具名 failed/unavailable 而 SVG/Word 仍可用，PNG 走 Canvas 真出；Word 为五列全文表（非四列简表，可经现 Word→PDF 另出全文 PDF，样式不同）。',
    parameters: {
      caseId: { type: 'string', description: '案件编号（与 buildId 对应）。' },
      buildId: { type: 'string', required: true, description: 'brief_build 返回的 buildId。' },
      formats: { type: 'array', items: { type: 'string', enum: ['svg', 'pdf', 'png', 'word'] }, description: '请求格式，缺省 [svg,pdf,png]。' },
      timeoutMs: { type: 'integer', description: '导出超时毫秒（默认 120000，上限 600000）；超时具名报错且不落档。' },
    },
    execute: async (args, exec) => {
      if (typeof brief.export !== 'function') return { output: { status: 'error', error: '简表宿主面未接线（briefFace 缺失）', code: 'brief_unwired' }, isError: true }
      try { return { output: await brief.export(args ?? {}, { signal: exec?.signal, timeoutMs: briefTimeout(args) }) } }
      catch (error) { return errOut(error, 'brief_export_failed') }
    },
    presentCall: () => ({ card: 'generic', title: '导出呈报简表', kind: 'write' }),
  }))
}

function registerSkillAndTemplateTools(ctx, documentSkillExecute, pdfTools) {
  ctx.tools.register(defineTool({
    name: 'pdf_compress', policy: 'on-request',
    description: '压缩当前线程工作区的单份 PDF。只在节省至少 5% 时创建独立副本，不改原件。',
    parameters: { path: { type: 'string', required: true, description: '线程工作区相对 PDF 路径' } },
    execute: async (args, exec) => {
      const r = await documentSkillExecute({ kind: 'pdf', operation: 'compress', args: ['--request', JSON.stringify({ files: [{ name: args.path }] })] }, exec, pdfTools)
      return r.isError ? { ...r.output, isError: true } : r.output
    },
    presentCall: () => ({ card: 'generic', title: '压缩 PDF 副本', kind: 'write' }),
  }))
  ctx.tools.register(defineTool({
    name: 'document_skill_execute', policy: 'auto',
    description:
      'For drafting, use the existing legal document template selector before choosing template-fill or drafting from complete Markdown. ' +
      "Create or edit Word/PDF/Excel files with Juscite's local document Skill instead of bash or Office MCP. Word uses docx/from-markdown: complete Markdown in content, outputPath=.docx. PDF from an existing Word file uses pdf/from-docx: args=[\"--input\",\"report.docx\",\"--output\",\"report.pdf\"] and is rendered only by Juscite's bundled runtime/fonts, never by user-installed LibreOffice, Office, WPS, Acrobat, Preview, or system fonts. PDF/A-2b or tagged PDF uses pdf/native-export: args=[\"--input\",\"report.docx\",\"--output\",\"report.pdf\",\"--pdfa\",\"--tagged\"] and runs the machine's own LibreOffice (named unsupported when LibreOffice is absent); it never silently substitutes the bundled renderer; add \"--refresh-toc\" to refresh a stale table of contents on a temporary copy before the conversion (the source DOCX is never written). pdf/refresh-toc: args=[\"--input\",\"report.docx\",\"--output\",\"report-refreshed.docx\"] rewrites document indexes on a copy over UNO and returns the refreshed DOCX (LibreOffice required, named unsupported otherwise). New PPT/PPTX creation is intentionally unsupported here and must use the unified open-kimi-ppt Skill. content must be complete final source; never pass cache-hygiene text, previews, ellipses, omitted/truncated markers, or placeholders. docx inspect can carry artifact-details in args (a boolean flag, omitted by default) to output the real artifact inventory — hyperlink display text with its actual relationship target, per-run font/style properties, and comment/revision/numbering locations — read-only, byte-preserving; unresolved style inheritance is reported raw/unknown. Valid pairs: docx=inspect|normalize|page|replace|from-markdown|template-fill; pdf=from-docx|native-export|refresh-toc or inspect|images-to-pdf|decrypt|form-inspect|form-fill|merge|split|rotate|preview|overlay|compress using args=['--request', JSON.stringify({files:[{name:'relative.pdf'}],options:{}})]. Never send passwords. Decrypt requires user authorization from PDF tools for this file and thread. Form changes use options.changes=[{field_id,page,widget,value}]; xlsx=inspect|from-json|replace|mother-table; mother-table (viz-chronicle-master 大事记母表: args=[\"--input\",\"casefile.json\",\"--output\",\"母表.xlsx\"], ROW()-HR display-number cache written directly into OOXML without LibreOffice); pptx=inspect|replace; reference=inspect|apply; profile=profiles|apply; legacy=convert. Evidence-volume deliverables (P01-W15): pdf/bates numbers ordered source PDFs continuously (args=[\"--input\",\"sources.json\",\"--output-dir\",\"exports/bates\",\"--prefix\",\"C\",\"--digits\",\"4\",\"--start\",\"8\"]; optional --preview-only, --area, --horizontal, --vertical, --font-size; outputs stay inside exportsDir and existing same-name outputs are rejected); docx/document-list builds the grouped document-list DOCX from a material directory (args=[\"--input\",\"materials-dir\",\"--output\",\"exports/document-list.docx\"]; optional --classification/--manifest/--prepare-only; product is registered as a docs version). Do not probe with help/list or search for another PDF/PPT tool.",
    parameters: {
      kind: { type: 'string', required: true, description: 'Worker family.', enum: ['docx', 'pdf', 'xlsx', 'pptx', 'reference', 'profile', 'legacy'] },
      operation: { type: 'string', required: true, description: 'Operation must match kind. For new Word documents use docx/from-markdown; legacy/convert is only for old .doc/.xls/.ppt files.', enum: ['merge-supplement', 'cert-crop', 'images-to-pdf', 'decrypt', 'form-inspect', 'form-fill', 'merge', 'split', 'rotate', 'preview', 'overlay', 'compress', 'inspect', 'normalize', 'page', 'replace', 'from-markdown', 'from-docx', 'native-export', 'refresh-toc', 'template-fill', 'from-json', 'apply', 'profiles', 'convert', 'mother-table', 'bates', 'document-list'] },
      content: { type: 'string', description: 'Complete final inline Markdown for docx/from-markdown. Never use a preview, ellipsis, cache-hygiene/history marker, omitted/truncated note, or placeholder.' },
      outputPath: { type: 'string', description: 'Destination .docx path for inline document creation. Relative paths resolve inside the thread workspace.' },
      profile: { type: 'string', description: 'Optional Word formatting profile for inline docx/from-markdown.', enum: ['legal-default', 'academic', 'litigation'] },
      args: { type: 'array', description: 'Advanced worker arguments after the operation, e.g. ["--input","a.docx","--output","b.docx"]. Paths may be relative to the thread workspace.', items: { type: 'string' } },
    },
    execute: async (args, exec) => { const o = await documentSkillExecute(args, exec, pdfTools); return o.isError === true ? { ...o.output, isError: true } : o.output },
    presentCall: () => ({ card: 'generic', title: '文书 Skill 执行', kind: 'write' }),
  }))
  ctx.tools.register(defineTool({
    name: 'request_document_preferences', policy: 'auto',
    description: 'Request document drafting preferences from the user before generating a legal document. Given a document type (complaint, answer, agency_opinion, legal_opinion, lawyer_letter, contract, judgment) and an optional case summary, this tool presents document-type-specific Chinese preference questions and returns the user selections. Always call this tool before drafting any legal document when a document-drafting skill is active.',
    parameters: {
      documentType: { type: 'string', required: true, description: 'Type of legal document to draft. Use one of: complaint, answer, agency_opinion, legal_opinion, lawyer_letter, contract, judgment. Use "unknown" if uncertain.' },
      caseSummary: { type: 'string', description: 'Optional brief summary of the case or document context, used to personalize the prompt.' },
      representingParty: { type: 'string', description: '我方当事人（本所受托代理哪一方）。诉讼类文书未给时返回具名澄清（A0726：不从附件猜受托方）。' },
    },
    execute: async (args, exec) => { const o = await requestDocumentPreferences(args, exec); return o.isError === true ? { ...o.output, isError: true } : o.output },
    presentCall: () => ({ card: 'generic', title: '文书偏好确认', kind: 'read' }),
  }))
  ctx.tools.register(defineTool({
    name: 'resolve_legal_document_template', policy: 'auto',
    description: 'Resolve a hidden built-in legal document template by document type and case context. Use this before autonomously drafting a civil complaint or civil answer when the user has not supplied or selected a custom template. A user-uploaded or explicitly supplied custom template always has higher priority and must not be overridden. If a matching embedded template is returned, follow its structure before creating a structure from scratch.',
    parameters: {
      documentType: { type: 'string', required: true, description: 'Use complaint for 民事起诉状 and answer for 民事答辩状.', enum: ['complaint', 'answer'] },
      query: { type: 'string', required: true, description: 'Case cause and concise task context. Include the exact or likely案由, such as 民间借贷纠纷、物业服务合同纠纷.' },
      representingParty: { type: 'string', description: '我方当事人（本所受托代理哪一方）。未给时返回具名事实边界（A0726：不从附件猜受托方）。' },
    },
    execute: async args => { const o = resolveLegalDocumentTemplateTool(args); return o.isError === true ? { ...o.output, isError: true } : o.output },
    presentCall: () => ({ card: 'generic', title: '内置模板解析', kind: 'read' }),
  }))
}

async function runPdfOutline(args, exec, documentSkillExecute, pdfTools) {
  const input = typeof args?.input === 'string' ? args.input.trim() : ''
  if (!input) return { output: { status: 'error', code: 'pdf_outline_input_required', error: '缺少 input（PDF 路径）' }, isError: true }
  let scratch = ''
  try {
    const workerArgs = ['--input', input], structure = args?.structure
    if (structure !== undefined && structure !== null && structure !== '') {
      if (typeof structure === 'string') workerArgs.push('--structure', structure)
      else {
        scratch = mkdtempSync(join(tmpdir(), 'juscite-pdf-outline-'))
        const p = join(scratch, 'structure.json'); writeFileSync(p, JSON.stringify(structure), 'utf8')
        workerArgs.push('--structure', p)
      }
    }
    const explicitOutput = typeof args?.output === 'string' && args.output.trim() ? args.output.trim() : ''
    if (!scratch) scratch = mkdtempSync(join(tmpdir(), 'juscite-pdf-outline-'))
    workerArgs.push('--output', explicitOutput || join(scratch, 'outline.json'))
    if (Number.isFinite(Number(args?.fuzzy_match_threshold))) workerArgs.push('--fuzzy-threshold', String(Number(args.fuzzy_match_threshold)))
    if (Number.isSafeInteger(Number(args?.max_entries)) && Number(args.max_entries) > 0) workerArgs.push('--max-entries', String(Number(args.max_entries)))
    if (Number.isSafeInteger(Number(args?.max_depth)) && Number(args.max_depth) > 0) workerArgs.push('--max-depth', String(Number(args.max_depth)))
    const outcome = await documentSkillExecute({ kind: 'pdf', operation: 'outline', args: workerArgs }, exec, pdfTools)
    return outcome?.isError === true ? { output: { ...outcome.output, isError: true } } : { output: outcome?.output ?? {} }
  } catch (error) { return errOut(error, 'pdf_outline_failed') }
  finally { if (scratch) { try { rmSync(scratch, { recursive: true, force: true }) } catch {} } }
}

function registerRedactAndPdfTools(ctx, documentSkillExecute, pdfTools, redactTools) {
  const redactFace = redactTools ?? {}
  const redactParams = (withExpected) => ({
    docId: { type: 'string', required: true, description: '源文书 id.' },
    revision: { type: 'integer', required: true, description: withExpected ? '源文书版本号.' : '源文书版本号；与当前版本不一致返回 409.' },
    ...(withExpected ? { expectedRevision: { type: 'integer', description: '期望的源版本（并发版本变化返回 409）.' } } : {}),
    values: { type: 'array', required: true, items: { type: 'string' }, description: '待删除敏感值列表（最长优先处理；不静默丢弃长值）.' },
    mode: { type: 'string', enum: ['true-delete', 'blackbar'], description: 'true-delete=真删除（默认）；blackbar=黑条替换.' },
    metadataScrub: { type: 'boolean', description: '清除批注/文档属性/个人信息（默认 true）.' },
    selection: { type: 'object', additionalProperties: true, description: '可选：只处理冻结选区 {part,start,end,text}.' },
  })
  ctx.tools.register(defineTool({
    name: 'docx_redact_preview', policy: 'auto', parameters: redactParams(false),
    description: '预览文书脱敏副本：按部件统计指定敏感值出现次数、覆盖范围与残留/阻断项；只读不写库、不改原件、不升版本。',
    execute: async (args, exec) => {
      if (typeof redactFace.preview !== 'function') return { output: { status: 'error', code: 'redact_unwired', error: '脱敏宿主面未接线' }, isError: true }
      try { return exec?.signal?.aborted ? { output: { status: 'cancelled', code: 'redact_cancelled' }, isError: true } : { output: await redactFace.preview(args ?? {}) } }
      catch (error) { return errOut(error, 'redact_preview_failed') }
    },
    presentCall: () => ({ card: 'generic', title: '脱敏副本预览', kind: 'read' }),
  }))
  ctx.tools.register(defineTool({
    name: 'docx_redact_apply', policy: 'auto', parameters: redactParams(true),
    description: '在源文书的独立派生副本上执行真删除脱敏并复扫交付：零残留才登记新副本并返回下载；残留或未处置修订阻断且不新增版本；源件字节不变、副本不可还原。',
    execute: async (args, exec) => {
      if (typeof redactFace.apply !== 'function') return { output: { status: 'error', code: 'redact_unwired', error: '脱敏宿主面未接线' }, isError: true }
      try { return exec?.signal?.aborted ? { output: { status: 'cancelled', code: 'redact_cancelled' }, isError: true } : { output: await redactFace.apply(args ?? {}) } }
      catch (error) { return errOut(error, 'redact_apply_failed') }
    },
    presentCall: () => ({ card: 'generic', title: '生成脱敏副本', kind: 'write' }),
  }))
  ctx.tools.register(defineTool({
    name: 'pdf_outline', policy: 'auto',
    description: '读取 PDF 书签大纲并匹配页面文字 token：返回原书签层级、标题候选、匹配 token 的页码/坐标/置信度；未匹配条目标 unresolved（不造坐标）。只读，不改原件，不接受密码。',
    parameters: {
      input: { type: 'string', required: true, description: 'PDF 路径（线程工作区相对或绝对）.' },
      structure: { type: 'string', description: '可选：页面 token 结构 JSON 文件路径（{pages:[{page,tokens|words}]}）；缺省用 PDF 文本层.' },
      output: { type: 'string', description: '可选：输出 JSON 文件路径；缺省仅在工具回执返回.' },
      fuzzy_match_threshold: { type: 'number', description: '可选：标题模糊匹配阈值（0-1，默认 0.82）.' },
      max_entries: { type: 'integer', description: '可选：最大大纲条目数（默认 500）.' },
      max_depth: { type: 'integer', description: '可选：最大大纲层级（默认 6）.' },
    },
    execute: (args, exec) => runPdfOutline(args, exec, documentSkillExecute, pdfTools),
    presentCall: () => ({ card: 'generic', title: 'PDF 大纲摄取', kind: 'read' }),
  }))
  ctx.tools.register(defineTool({
    name: 'pdf_encrypt', policy: 'on-request',
    description: '将 PDF 加密导出为独立 AES-256 副本（不覆盖原件）。口令仅通过进程 stdin 传入，不写入命令行参数、日志或工具返回值；支持显式 PDF/A 拒收。',
    parameters: {
      input: { type: 'string', required: true, description: '源 PDF 路径.' },
      output: { type: 'string', required: true, description: '目标加密 PDF 独立输出路径.' },
      password: { type: 'string', description: '可选：用户口令；不传时由 Node crypto 随机生成（仅内部使用，绝不回显）. ' },
      owner_password: { type: 'string', description: '可选：所有者口令；缺省使用独立安全随机口令.' },
      permissions: { type: 'object', additionalProperties: true, description: '可选：{print, modify, copy, annotate}.' },
      pdfa: { type: 'boolean', description: '可选：目标是否为 PDF/A（为 true 时明确拒绝加密）. ' },
    },
    execute: (args, exec) => executePdfEncrypt(args, exec),
    presentCall: () => ({ card: 'generic', title: 'PDF AES-256 加密导出', kind: 'write' }),
  }))
}

export function registerDocTools(ctx, documentSkillExecute, pdfTools, docSummaries, briefFace, redactTools) {
  registerSummaryAndBriefTools(ctx, docSummaries, briefFace)
  registerSkillAndTemplateTools(ctx, documentSkillExecute, pdfTools)
  registerRedactAndPdfTools(ctx, documentSkillExecute, pdfTools, redactTools)
}
