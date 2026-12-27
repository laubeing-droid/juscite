// Core 18 model-facing tools registered by the docs plugin (declarative, <=60L functions).
import { defineTool } from '@deepseek-ai/dsh-tools'
import { str, docsError } from '../shared/utils.js'
import { DOCUMENT_SCHEMA, RENDER_SCHEMA, TEMPLATE_SCHEMA, VERSION_SCHEMA } from './schemas.js'

const card = (title, kind = 'other') => () => ({ card: 'generic', title, kind })
const objOut = (properties) => ({ type: 'object', additionalProperties: false, properties })
const reqId = (args, msg = '缺少文书 id') => { const id = str(args?.id); if (!id) throw new Error(msg); return id }

function templateTools(docs) {
  return [
    {
      name: 'template_list',
      description: '列出 Juscite 文书模板（名称 / 类别 / 占位符 / 模板 id）。用户说「有哪些文书模板」「用民事起诉状起草」时先调用，拿到的模板 id 传给 template_render。',
      parameters: {},
      output: {
        schema: objOut({ templates: { type: 'array', required: true, items: TEMPLATE_SCHEMA }, count: { type: 'integer', required: true, description: '模板总数.' } }),
        render: (_a, v) => [{ type: 'text', text: v.count === 0 ? '当前没有文书模板。' : `共 ${v.count} 个文书模板：\n${v.templates.map((t) => `- ${t.name}（${t.kind || '未分类'}） · 占位符: ${t.placeholders.length ? t.placeholders.join('、') : '无'} · id=${t.id}`).join('\n')}` }],
      },
      execute: () => { const templates = docs.listTemplates(); return Promise.resolve({ templates, count: templates.length }) },
      presentCall: card('文书模板', 'read'),
    },
    {
      name: 'template_render',
      description: '用指定模板渲染一份文书：vars 是占位符变量对象（键为 {{占位符}} 中的名字，如 {"当事人":"张三"}）。返回渲染正文与未提供变量的 missing 列表（缺失变量会保留 {{占位符}} 原文）。用户要求起草起诉状/律师函等文书时使用；先 template_list 拿模板 id，缺失变量可追问用户后再渲染。',
      parameters: {
        template_id: { type: 'string', required: true, description: '模板 id，来自 template_list.' },
        vars: { type: 'object', additionalProperties: true, required: true, description: '占位符变量对象，键名与模板占位符一致（如 {"当事人":"张三","案由":"合同纠纷"}）.' },
        case_id: { type: 'string', description: '可选关联案件 id，便于归档.' },
      },
      output: {
        schema: objOut({ render: RENDER_SCHEMA, content: { type: 'string', required: true }, missing: { type: 'array', required: true, items: { type: 'string' } } }),
        render: (_a, v) => [{ type: 'text', text: [`已渲染「${v.render.title}」（渲染记录 id=${v.render.id}，模板 id=${v.render.template_id}）：`, '', v.content, '', v.missing.length === 0 ? '所有占位符均已填充。' : `缺失变量 ${v.missing.length} 个：${v.missing.join('、')}（正文保留 {{…}} 占位，补充后可重新渲染）`].join('\n') }],
      },
      execute: (args) => { const id = str(args?.template_id); if (!id) throw new Error('缺少模板 id'); return Promise.resolve(docs.renderTemplate(id, args?.vars ?? {}, { caseId: args?.case_id })) },
      presentCall: card('渲染文书'),
    },
    {
      name: 'doc_export',
      description: '把已渲染的文书导出成文件：format=md（默认）导出 Markdown，format=docx 导出 Word（最小 OOXML，可直接用 Word/WPS 打开）。写到 Juscite 的导出目录，文件名自动清洗并强制对应后缀。用户说「导出这份文书」「下载起诉状」「给我 Word 版」时使用；render_id 来自 template_render 的 render.id。返回导出文件的绝对路径、字节数与格式。',
      parameters: {
        render_id: { type: 'string', required: true, description: '渲染记录 id（template_render 返回的 render.id）.' },
        filename: { type: 'string', description: '可选文件名；只允许 base name（不能含路径分隔符或 ..），后缀按 format 自动补 .md / .docx.' },
        format: { type: 'string', enum: ['md', 'docx'], description: '导出格式，默认 md；docx 生成可打开的 Word 文档。' },
      },
      output: {
        schema: objOut({ path: { type: 'string', required: true }, bytes: { type: 'integer', required: true }, filename: { type: 'string', required: true }, format: { type: 'string', required: true } }),
        render: (_a, v) => [{ type: 'text', text: `已导出 ${v.format === 'docx' ? 'Word' : 'Markdown'}：${v.path}（${v.filename}，${v.bytes} 字节）` }],
      },
      execute: (args) => {
        const rid = str(args?.render_id); if (!rid) throw new Error('缺少渲染记录 id')
        const e = docs.exportRender(rid, args?.filename, args?.format)
        return Promise.resolve({ path: e.path, bytes: e.bytes, filename: e.filename, format: e.format })
      },
      presentCall: card('导出文书'),
    },
  ]
}

function documentCrudTools({ docs, visibleDocuments, readCaseDocument, updateGoverned }) {
  return [
    {
      name: 'document_list',
      description: '列出 Juscite 文书库（已有文书，不是模板）：可按关键词在标题/正文里筛选，也可按关联案件筛选。用户说「我的文书」「找一下那份起诉状」时使用；拿到 id 后再用 document_get 看正文。',
      parameters: { query: { type: 'string' }, case_id: { type: 'string' }, limit: { type: 'integer' } },
      output: {
        schema: objOut({ documents: { type: 'array', required: true, items: DOCUMENT_SCHEMA }, count: { type: 'integer', required: true } }),
        render: (_a, v) => [{ type: 'text', text: v.count === 0 ? '文书库里没有匹配的文书。' : `共 ${v.count} 份：\n${v.documents.map((d) => `- ${d.title}（${d.kind || '未分类'}${d.case_id ? ` · 案件 ${d.case_id}` : ''} · ${d.source === 'render' ? '渲染入库' : '手写'} · id=${d.id}`).join('\n')}` }],
      },
      execute: async (args, exec) => { const documents = await visibleDocuments(args ?? {}, exec?.signal); return { documents, count: documents.length } },
      presentCall: card('文书库', 'read'),
    },
    {
      name: 'document_get',
      description: '读取文书库里一份文书的完整正文与元信息。用户说「打开那份文书」「把起诉状全文给我」时使用；id 来自 document_list。',
      parameters: { id: { type: 'string', required: true, description: '文书 id，来自 document_list.' } },
      output: { schema: objOut({ document: DOCUMENT_SCHEMA }), render: (_a, v) => [{ type: 'text', text: `# ${v.document.title}\n\n${v.document.content}` }] },
      execute: async (args, exec) => ({ document: await readCaseDocument(reqId(args), [args.caseId, args.case_id], exec?.signal) }),
      presentCall: card('读取文书', 'read'),
    },
    {
      name: 'document_create',
      description: '在文书库里新建一份文书（手写/粘贴正文，或登记一个已有附件）。标题必填。用户说「把这份内容存进文书库」「记一份新文书」时使用。',
      parameters: { title: { type: 'string', required: true }, content: { type: 'string' }, kind: { type: 'string' }, case_id: { type: 'string' }, attachment_path: { type: 'string' } },
      output: { schema: objOut({ document: DOCUMENT_SCHEMA }), render: (_a, v) => [{ type: 'text', text: `已入库：${v.document.title}（id=${v.document.id}）` }] },
      execute: (args) => Promise.resolve({ document: docs.createDocument(args ?? {}) }),
      presentCall: card('新建文书'),
    },
    {
      name: 'document_update',
      description: '修改文书库里一份文书的标题/正文/类别/关联案件/附件路径；只改传入的字段。',
      parameters: { id: { type: 'string', required: true }, title: { type: 'string' }, content: { type: 'string' }, kind: { type: 'string' }, case_id: { type: 'string' }, attachment_path: { type: 'string' } },
      output: { schema: objOut({ document: DOCUMENT_SCHEMA }), render: (_a, v) => [{ type: 'text', text: `已更新：${v.document.title}（id=${v.document.id}）` }] },
      execute: (args) => { const id = reqId(args); const { id: _i, ...patch } = args ?? {}; return updateGoverned(id, patch).then((document) => ({ document })) },
      presentCall: card('修改文书'),
    },
    {
      name: 'document_delete',
      description: '把一份文书移入回收站（软删除，可恢复；彻底删除用 document_purge）。删除前应向用户确认。',
      parameters: { id: { type: 'string', required: true } },
      output: { schema: objOut({ ok: { type: 'boolean', required: true }, id: { type: 'string', required: true } }), render: (_a, v) => [{ type: 'text', text: `已删除文书 ${v.id}` }] },
      execute: (args) => Promise.resolve(docs.deleteDocument(reqId(args))),
      presentCall: card('删除文书'),
    },
    {
      name: 'document_save_render',
      description: '把一次渲染结果（template_render 返回的 render.id）存进文书库，保留来源渲染 id。用户说「这份渲染好的文书存起来」时使用。',
      parameters: { render_id: { type: 'string', required: true }, title: { type: 'string' } },
      output: { schema: objOut({ document: DOCUMENT_SCHEMA }), render: (_a, v) => [{ type: 'text', text: `已入库：${v.document.title}（id=${v.document.id}，来源渲染 ${v.document.render_id}）` }] },
      execute: (args) => { const rid = str(args?.render_id); if (!rid) throw new Error('缺少渲染记录 id'); return Promise.resolve({ document: docs.documentFromRender(rid, args?.title) }) },
      presentCall: card('渲染结果入库'),
    },
  ]
}

function documentVersionTools(docs) {
  return [
    {
      name: 'document_attachment',
      description: '读取文书附件的文本预览（最多 256 KB，超出会标 truncated）。用户说「附件里写了什么」时使用；只能读文书 attachment_path 指向的那一个文件。',
      parameters: { id: { type: 'string', required: true }, max_bytes: { type: 'integer' } },
      output: {
        schema: objOut({ path: { type: 'string', required: true }, bytes: { type: 'integer', required: true }, preview_bytes: { type: 'integer', required: true }, truncated: { type: 'boolean', required: true }, text: { type: 'string', required: true } }),
        render: (_a, v) => [{ type: 'text', text: `附件 ${v.path}（${v.bytes} 字节${v.truncated ? '，已截断' : ''}）：\n\n${v.text}` }],
      },
      execute: (args) => { const a = docs.documentAttachment(reqId(args), { maxBytes: args?.max_bytes }); return Promise.resolve({ path: a.path, bytes: a.bytes, preview_bytes: a.preview_bytes, truncated: a.truncated, text: a.text }) },
      presentCall: card('读取附件', 'read'),
    },
    {
      name: 'document_versions',
      description: '列出一份文书的版本历史（每次改标题/正文/类别都会留一版）。用户问「之前的版本」「改回上一稿」时使用；拿到版本 id 后可用 document_restore_version 恢复。',
      parameters: { id: { type: 'string', required: true }, limit: { type: 'integer' } },
      output: {
        schema: objOut({ document: DOCUMENT_SCHEMA, versions: { type: 'array', required: true, items: VERSION_SCHEMA } }),
        render: (_a, v) => [{ type: 'text', text: v.versions.length === 0 ? `「${v.document.title}」还没有历史版本（只改过附件不算新版本）。` : `「${v.document.title}」共 ${v.versions.length} 个历史版本：\n${v.versions.map((ver) => `- r${ver.revision}（${ver.created_at.slice(0, 16).replace('T', ' ')} · ${ver.note || 'edit'} · id=${ver.id}）`).join('\n')}` }],
      },
      execute: (args) => {
        const id = reqId(args), document = docs.getDocument(id)
        const versions = docs.listVersions(id, { limit: args?.limit }).map((v) => ({ ...v, version_id: v.id, id: `${v.id}@r${document.revision}` }))
        return Promise.resolve({ document, versions })
      },
      presentCall: card('文书版本', 'read'),
    },
    {
      name: 'document_restore_version',
      description: '把某个历史版本恢复成当前正文（恢复前的状态也会存成新版本，可再撤回）。用户说「回到上一版」「用 r2 那稿」时使用；版本 id 来自 document_versions。',
      parameters: { id: { type: 'string', required: true }, version_id: { type: 'string', required: true }, expected_revision: { type: 'integer' } },
      output: { schema: objOut({ document: DOCUMENT_SCHEMA }), render: (_a, v) => [{ type: 'text', text: `已恢复：${v.document.title}（现在 r${v.document.revision}）` }] },
      execute: (args) => {
        const id = reqId(args), key = str(args.version_id), sel = /^([^@]+)@r([1-9]\d*)$/.exec(key)
        const expected = sel ? Number(sel[2]) : args.expected_revision
        if (!Number.isSafeInteger(expected) || expected < 1 || (args.expected_revision !== undefined && expected !== args.expected_revision)) throw docsError('恢复凭据缺失或版本不一致，请重新列出版本', 409)
        return Promise.resolve({ document: docs.restoreVersion(id, sel?.[1] ?? key, expected) })
      },
      presentCall: card('恢复版本'),
    },
  ]
}

function documentTrashTools(docs) {
  return [
    {
      name: 'document_trash_list',
      description: '列出回收站里的文书（已软删除、可恢复或彻底删除）。',
      parameters: { query: { type: 'string' }, limit: { type: 'integer' } },
      output: {
        schema: objOut({ documents: { type: 'array', required: true, items: DOCUMENT_SCHEMA }, count: { type: 'integer', required: true } }),
        render: (_a, v) => [{ type: 'text', text: v.count === 0 ? '回收站是空的。' : `回收站 ${v.count} 份：\n${v.documents.map((d) => `- ${d.title}（删除于 ${d.deleted_at.slice(0, 16).replace('T', ' ')} · id=${d.id}）`).join('\n')}` }],
      },
      execute: (args) => { const documents = docs.listDocuments({ ...args, trashed: true }); return Promise.resolve({ documents, count: documents.length }) },
      presentCall: card('回收站', 'read'),
    },
    {
      name: 'document_restore_trash',
      description: '把回收站里的文书恢复回文书库。用户说「把刚删的那份找回来」时使用。',
      parameters: { id: { type: 'string', required: true } },
      output: { schema: objOut({ document: DOCUMENT_SCHEMA }), render: (_a, v) => [{ type: 'text', text: `已恢复：${v.document.title}（id=${v.document.id}）` }] },
      execute: (args) => Promise.resolve({ document: docs.restoreDocument(reqId(args)) }),
      presentCall: card('恢复文书'),
    },
    {
      name: 'document_purge',
      description: '把文书从回收站彻底删除（连同全部历史版本，不可恢复）。只能在文书已进回收站后使用；调用前必须向用户确认。',
      parameters: { id: { type: 'string', required: true } },
      output: { schema: objOut({ ok: { type: 'boolean', required: true }, id: { type: 'string', required: true }, purged: { type: 'boolean', required: true } }), render: (_a, v) => [{ type: 'text', text: `已彻底删除文书 ${v.id}` }] },
      execute: (args) => { const id = reqId(args); if (docs.getDocument(id, { includeDeleted: true }).deleted_at === '') throw new Error('文书还在文书库，先 document_delete 移入回收站'); return Promise.resolve(docs.purgeDocument(id)) },
      presentCall: card('彻底删除'),
    },
  ]
}

const documentLifecycleTools = (docs) => [...documentVersionTools(docs), ...documentTrashTools(docs)]

function legalAnalysisTools(docs) {
  return [
    {
      name: 'learn_template',
      description: '模板学习（D08 救活）：把一份 .docx 旧文书确定性解析成文书模板入库（doc_templates，template_list 可见、template_render 可按骨架出稿）。「标签：值」短标签行抽取为 {{占位符}}，标题/编号段落保留为骨架；结构解析是纯状态机（同一文书两次学习逐字节同模板），禁凭感觉改写正文。path 必须是可读的 .docx 绝对路径。',
      parameters: { path: { type: 'string', required: true }, name: { type: 'string', required: true }, kind: { type: 'string' } },
      output: {
        schema: objOut({ template: TEMPLATE_SCHEMA, source_path: { type: 'string', required: true }, paragraphs: { type: 'integer', required: true }, structure: { type: 'object', additionalProperties: false, required: true, properties: { heading: { type: 'integer', required: true }, field: { type: 'integer', required: true }, text: { type: 'integer', required: true }, item: { type: 'integer', required: true } } } }),
        render: (_a, v) => [{ type: 'text', text: `已学成模板「${v.template.name}」（id=${v.template.id}，占位符 ${v.template.placeholders.length} 个：${v.template.placeholders.join('、')}；段落 结构=${v.paragraphs}：标题 ${v.structure.heading}/字段 ${v.structure.field}/编号 ${v.structure.item}/正文 ${v.structure.text}）` }],
      },
      execute: (args) => Promise.resolve(docs.learnFromDocx(args?.path, { name: args?.name, kind: args?.kind })),
      presentCall: card('模板学习'),
    },
    {
      name: 'contract_review',
      description: '合同审查 runner：对合同文本跑确定性检查清单（规则闭集，非大模型判断）——必备条款族缺失、大小写金额数值不一致、固定风险词典命中，逐条给 rule/severity/行号/摘录。text 直接给合同全文，或 path 给 utf8 文本文件绝对路径。',
      parameters: { text: { type: 'string' }, path: { type: 'string' } },
      output: {
        schema: objOut({ contract: { type: 'object', additionalProperties: false, required: true, properties: { findings: { type: 'array', required: true, items: objOut({ rule: { type: 'string', required: true }, severity: { type: 'string', required: true }, line: { type: 'integer', required: true }, message: { type: 'string', required: true }, excerpt: { type: 'string', required: true } }) }, counts: { type: 'object', additionalProperties: false, required: true, properties: { critical: { type: 'integer', required: true }, high: { type: 'integer', required: true }, medium: { type: 'integer', required: true }, low: { type: 'integer', required: true } } }, lines: { type: 'integer', required: true }, ok: { type: 'boolean', required: true } } } }),
        render: (_a, v) => { const r = v.contract; const head = r.ok ? `审查完成：${r.lines} 行，未命中任何检查项。` : `审查完成：${r.lines} 行，命中 ${r.findings.length} 项（critical ${r.counts.critical}/high ${r.counts.high}/medium ${r.counts.medium}/low ${r.counts.low}）：`; return [{ type: 'text', text: [head, ...r.findings.map((f) => `- [${f.severity}] ${f.rule}（行 ${f.line}）：${f.message}`)].join('\n') }] },
      },
      execute: (args) => Promise.resolve(docs.contractReview({ text: args?.text, path: args?.path })),
      presentCall: card('合同审查', 'read'),
    },
    {
      name: 'evidence_list',
      description: '证据清单生成：按证据条目确定性生成带序号的《证据清单》表格，同一输入两次生成逐字节一致。items 逐项给证据名称（必填）与来源/证明内容/页码（可选）。',
      parameters: {
        case_name: { type: 'string', required: true },
        items: { type: 'array', required: true, items: objOut({ name: { type: 'string', required: true }, source: { type: 'string' }, purpose: { type: 'string' }, pages: { type: 'string' }, original_status: { type: 'string' }, elements: { type: 'string' }, review_note: { type: 'string' }, group: { type: 'string' }, authenticity: { type: 'string' }, legality: { type: 'string' }, relevance: { type: 'string' }, probative_strength: { type: 'string' } }) },
        options: { type: 'object', additionalProperties: false, properties: { depth: { type: 'string', enum: ['quick', 'standard', 'deep'] }, grouped: { type: 'boolean' }, variant: { type: 'string', enum: ['list', 'catalog'] }, template_id: { type: 'string' }, party: { type: 'string' }, case_number: { type: 'string' }, cause: { type: 'string' }, deadline: { type: 'string' }, submission_date: { type: 'string' }, signatory: { type: 'string' } } },
      },
      output: {
        schema: objOut({ case_name: { type: 'string', required: true }, count: { type: 'integer', required: true }, content: { type: 'string', required: true }, missing: { type: 'array', items: { type: 'string' } } }),
        render: (_a, v) => [{ type: 'text', text: `已生成《证据清单》（${v.case_name}，共 ${v.count} 份证据）：\n\n${v.content}` }],
      },
      execute: (args) => Promise.resolve(docs.evidenceList(args?.case_name, args?.items, args?.options)),
      presentCall: card('证据清单'),
    },
  ]
}

export function registerCoreTools(ctx, deps) {
  const all = [
    ...templateTools(deps.docs),
    ...documentCrudTools(deps),
    ...documentLifecycleTools(deps.docs),
    ...legalAnalysisTools(deps.docs),
  ]
  for (const spec of all) ctx.tools.register(defineTool(spec))
}
