/**
 * 交付签发与报告生命周期（P02-W08：A0382 正式导出签发门 + A0392 报告生命周期）。
 *
 * 来源：DeliverySpec law-review-local（MIT；登记见 PROVENANCE.md 本包节）
 *   app/cases/report_delivery.py  → 本文件 preview/final 二态、冻结工件目录、
 *                                   manifest/来源摘要与最终登记复查（转写）
 *   app/cases/case_reports.py     → 五态状态机/_event/_payload（转写+两处缺陷修正：
 *                                   ① 客户端必传 expectedRowVersion（原 ReportAction
 *                                   没有，并发 return/approve 会双双得手）；
 *                                   ② 新批准只作废同一交付集合（set_id）的已批准前版，
 *                                   不再全案作废（原文按 case_id 清场））
 *   app/cases/report_basis.py     → basis 快照+哈希语义（转写为集合内文书 revision 摘要）
 * 不搬 FastAPI 服务/审批平台/发文代理：正式导出只写本地 ZIP 并登记，无任何邮件或
 * 远端投递通道；「未点发送」在本模块内没有可点的发送面。
 *
 * 交付集合 = 现 documents.deliverable_batch（P02-W54 已登记的批关联），不建第二主库。
 * 冻结本体（build_export_package 的冻结正文函数）由 P03-W52 追加到本文件（主审定：
 * 让路非前置）——本包先落状态机与其余部分，冻结调用点 freezeDeliveryBody() 留好，
 * P03-W52 完成后接上（该路径自测时如实标未跑）。
 *
 * @module @juscite/dsh-docs/deliveries
 */

import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { transact } from './governance.js'
import { applyDocxEdits } from './upstream/mike/docx-edit-engine.mjs'
import { extractTrackedChangeIds, readDocxParagraphTexts, resolveTrackedChange } from './upstream/mike/docx-tracked-changes.mjs'
import { executeDocsReview } from './tools.js'
import JSZip from 'jszip'

const STATUS = { DRAFT: '草稿', REVIEW: '待复核', RETURNED: '已退回', APPROVED: '已批准', VOID: '已作废' }
const OPEN_STATUSES = [STATUS.DRAFT, STATUS.REVIEW, STATUS.RETURNED]
const REVIEW_ACTIONS = ['return', 'approve', 'void']
const RENDERER_VERSION = 'docs-deliveries/1'
const MAX_SET_DOCUMENTS = 200
const MAX_DOCUMENT_BYTES = 64 * 1024 * 1024

/** 具名错误（index.js apiRoute 按 docsStatus/code 出线）。 */
function deliveryError(message, status = 400, code) {
  const error = new Error(message)
  error.docsStatus = status
  if (code) error.code = code
  return error
}

function str(value, fallback = '') {
  return typeof value === 'string' ? value : fallback
}

/** 排序键稳定序列化（report_basis basis_hash 同义：排序稳定、仅次序变化不混哈希口径）。 */
function canonicalJson(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return JSON.stringify(value) ?? 'null'
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
}

function sha256Json(value) {
  return createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex')
}

function sha256Bytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

/** 文书规则 index.js 同款 CSV 安全化（防公式注入的前缀转义）。 */
function csvSafeCell(value) {
  const text = value === undefined || value === null ? '' : String(value)
  return /^[=+\-@\t]/.test(text) ? `'` + text : text
}

function csvRow(cells) {
  return cells.map((cell) => `"${String(csvSafeCell(cell)).replaceAll('"', '""')}"`).join(',')
}

// ═══════════════════════════════════════════════════════════════════════════
// P03-W52：成套审查导出与交付冻结（A0067 服务端导出 corrected docx / A0116 redline
// 批注版 / A0381 冻结交付正文+批准字节校验 / C028 服务端导出逐项核对 / WP3.2 文献）。
// 语义来源（多来源综合优化，登记见 plugins/dsh-engine/PROVENANCE.md「docs 包 P03-W52」节）：
//   ElementCatalog contract_review redline.rs comment_text/build_comments_xml、report.rs
//   build_opinion_md、analyze.rs ReviewRisk（PolyForm-NC——只作字段/顺序边界对拍，
//   不装第二 Rust OOXML 写核；其 comment_id0/rev1000 起点与全文 find 首处缺陷不照搬：
//   批注 id 沿 review-worker 既有链，中文重复由 occurrence 明确定位、不取第一处）；
//   DeliverySpec law-review-local report_delivery.py freeze_body/verify_body/collect_source/
//   _register_delivery 原顺序（临时目录写完最后 rename；批准前逐文件字节校验；正式包
//   只拷冻结字节不重渲染；其「附件只记摘要再从 live 路径取」缺陷由本实现冻结时整目录
//   落盘修正）；红线写痕走现 mike 引擎 applyDocxEdits（docx_edit 同链，w:del/w:delText/
//   w:ins 原生修订、定位/重叠错误逐项具名），批注与意见书文本走既有 review-worker
//   （write_comments/opinion，Python 端按 code point 处理中文）。
// ═══════════════════════════════════════════════════════════════════════════

const REVIEW_RENDERER_VERSION = 'docs-review-deliveries/1'
const REVIEW_SET_KINDS = ['redline', 'clean', 'opinion']
const REVIEW_AUTHOR = 'juscite'
/** 外发副本剥离的内部部件族（P03-W09 剥离规则：内部风险/底线/台账 part 不进交付副本）。 */
const REVIEW_INTERNAL_PART_NS = new Set([
  'https://juscite.app/review/1', 'https://vaquill.ai/review/1',
  'https://juscite.app/negotiation/1', 'https://vaquill.ai/negotiation/1',
  'https://juscite.app/governance/1', 'https://vaquill.ai/governance/1',
])

function xmlEscapeValue(value) {
  return String(value)
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll('\'', '&apos;')
}

async function zipEntryNames(bytes) {
  const zip = await JSZip.loadAsync(bytes)
  return Object.keys(zip.files).filter((name) => !zip.files[name].dir)
}

/** C028「回读修订与原包未改 part 后方发布副本」：产物不得丢原包部件。 */
async function assertPartsCarried(originalBytes, productBytes, label) {
  const before = await zipEntryNames(originalBytes)
  const after = new Set(await zipEntryNames(productBytes))
  const missing = before.filter((name) => !after.has(name))
  if (missing.length) throw deliveryError(`${label}丢失原包部件（${missing.join(', ')}），副本拒绝发布`, 409, 'parts_missing')
}

/**
 * P03-W09 剥离规则的交付侧执行：内部 customXml 部件（审查快照/谈判底线/治理台账，
 * juscite+legacy Vaquill 双族）payload 置空桩——part 与关系保留（不产生悬空引用，
 * Word 不修复），内部内容不进交付副本；剥离清单进 manifest。
 */
async function stripInternalParts(bytes) {
  const zip = await JSZip.loadAsync(bytes)
  const stripped = []
  for (const name of Object.keys(zip.files)) {
    if (!/^customXml\/(?:item|data)\d+\.xml$/i.test(name)) continue
    const entry = zip.file(name)
    if (!entry) continue
    const text = await entry.async('string')
    const ns = /<[^<>]*?xmlns="([^"]+)"/.exec(text)?.[1] ?? ''
    if (!REVIEW_INTERNAL_PART_NS.has(ns)) continue
    zip.file(name, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><data xmlns="${ns}"/>`)
    stripped.push(name)
  }
  if (!stripped.length) return { bytes, stripped }
  return { bytes: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), stripped }
}

// ── #222 外发副本属性身份面：导出件 docProps 统一 Juscite 口吻 ──
// 源件属性面（作者 dc:creator/cp:lastModifiedBy、单位 app:Company/Manager、编辑环境
// Application 指纹）一律不随件带出，属性窗署名与修订/批注署名（REVIEW_AUTHOR=juscite）
// 同一口吻；常量字节无时间戳，冻结哈希链（sha256）可复算。与 pptx.mjs/xlsx.mjs 构建
// 器同一署名口径。
const DELIVERY_DOC_AUTHOR = 'Juscite'
const DELIVERY_CORE_PROPS_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">'
  + `<dc:creator>${DELIVERY_DOC_AUTHOR}</dc:creator><cp:lastModifiedBy>${DELIVERY_DOC_AUTHOR}</cp:lastModifiedBy></cp:coreProperties>`
const DELIVERY_APP_PROPS_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>${DELIVERY_DOC_AUTHOR}</Application><Company>${DELIVERY_DOC_AUTHOR}</Company></Properties>`
const DELIVERY_DOC_PROPS_OVERRIDES = [
  { part: 'docProps/core.xml', contentType: 'application/vnd.openxmlformats-package.core-properties+xml', relType: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties' },
  { part: 'docProps/app.xml', contentType: 'application/vnd.openxmlformats-officedocument.extended-properties+xml', relType: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties' },
]

/**
 * 外发副本属性身份面整面换新：docProps/core.xml 与 docProps/app.xml 换成 Juscite 正本，
 * 其余部件原字节保留；部件缺失时补齐正本并登记 [Content_Types].xml Override 与
 * _rels/.rels 关系（不产生悬空部件）。
 */
async function applyDeliveryDocProps(bytes) {
  const zip = await JSZip.loadAsync(bytes)
  const missing = DELIVERY_DOC_PROPS_OVERRIDES.filter((item) => !zip.file(item.part))
  zip.file('docProps/core.xml', DELIVERY_CORE_PROPS_XML)
  zip.file('docProps/app.xml', DELIVERY_APP_PROPS_XML)
  if (missing.length) {
    const types = zip.file('[Content_Types].xml')
    const rels = zip.file('_rels/.rels')
    if (types && rels) {
      let typesText = await types.async('string')
      let relsText = await rels.async('string')
      let nextRelId = 0
      for (const match of relsText.matchAll(/Id="rId(\d+)"/g)) nextRelId = Math.max(nextRelId, Number(match[1]))
      for (const item of missing) {
        if (!typesText.includes(`PartName="/${item.part}"`)) {
          typesText = typesText.replace('</Types>', `<Override PartName="/${item.part}" ContentType="${item.contentType}"/></Types>`)
        }
        if (!relsText.includes(`Target="${item.part}"`)) {
          nextRelId += 1
          relsText = relsText.replace('</Relationships>', `<Relationship Id="rId${nextRelId}" Type="${item.relType}" Target="${item.part}"/></Relationships>`)
        }
      }
      zip.file('[Content_Types].xml', typesText)
      zip.file('_rels/.rels', relsText)
    }
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

/** 意见书 .docx（最小原生 OOXML 五部件，buildTrackedDocx 同款纪律：确定性、零依赖；
 * docProps 身份面同 #222 Juscite 口吻）。 */
async function buildOpinionDocx(markdown, title) {
  const bold = (text) => `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${xmlEscapeValue(text)}</w:t></w:r>`
  const plain = (text) => `<w:r><w:t xml:space="preserve">${xmlEscapeValue(text)}</w:t></w:r>`
  const paragraphOf = (line) => {
    if (/^###\s+/.test(line)) return `<w:p><w:pPr><w:outlineLvl w:val="2"/></w:pPr>${bold(line.replace(/^###\s+/, ''))}</w:p>`
    if (/^##\s+/.test(line)) return `<w:p><w:pPr><w:outlineLvl w:val="1"/></w:pPr>${bold(line.replace(/^##\s+/, ''))}</w:p>`
    if (/^#\s+/.test(line)) return `<w:p><w:pPr><w:outlineLvl w:val="0"/></w:pPr>${bold(line.replace(/^#\s+/, ''))}</w:p>`
    if (/^---\s*$/.test(line)) return '<w:p/>'
    if (/^>\s?/.test(line)) return `<w:p><w:pPr><w:ind w:left="420"/></w:pPr>${plain(line.replace(/^>\s?/, ''))}</w:p>`
    if (/^\s*[-*]\s+/.test(line)) return `<w:p><w:pPr><w:ind w:left="420"/></w:pPr>${plain(line.replace(/^\s*[-*]\s+/, ''))}</w:p>`
    if (line.trim() === '') return '<w:p/>'
    return `<w:p>${plain(line)}</w:p>`
  }
  const body = [`<w:p><w:pPr><w:jc w:val="center"/></w:pPr>${bold(title)}</w:p>`, ...String(markdown).split(/\r?\n/).map(paragraphOf)].join('')
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
    + body + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>'
    + '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>'
  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>')
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>')
  zip.file('docProps/core.xml', DELIVERY_CORE_PROPS_XML)
  zip.file('docProps/app.xml', DELIVERY_APP_PROPS_XML)
  zip.file('word/document.xml', xml)
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

function normalizeReviewSets(raw) {
  if (raw === undefined || raw === null || raw === '') return [...REVIEW_SET_KINDS]
  const sets = Array.isArray(raw) ? raw.map(String) : [String(raw)]
  const unknown = sets.filter((kind) => !REVIEW_SET_KINDS.includes(kind))
  if (unknown.length) throw deliveryError(`成套集合只允许 ${REVIEW_SET_KINDS.join('/')}：收到 ${unknown.join('/')}`, 400)
  return [...new Set(sets)]
}

function normalizeReviewHeader(raw) {
  const header = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const pick = (key) => (typeof header[key] === 'string' ? header[key].trim().slice(0, 200) : '')
  return { contract_type: pick('contract_type'), stance: pick('stance'), strictness: pick('strictness'), summary: pick('summary'), date: pick('date') }
}

/** 所选条目规范化：find/quote 逐字原文必填；replace 缺省→仅批注；occurrence 明确定位。 */
function normalizeReviewItems(raw) {
  if (!Array.isArray(raw) || !raw.length) throw deliveryError('请给出所选审查条目（items 非空数组）', 400)
  if (raw.length > 100) throw deliveryError('所选条目一次最多 100 项（与 docx_edit 上限一致）', 400)
  return raw.map((item, index) => {
    if (!item || typeof item !== 'object') throw deliveryError(`第 ${index + 1} 项条目无效`, 400)
    const find = typeof item.find === 'string' && item.find !== '' ? item.find : (typeof item.quote === 'string' ? item.quote : '')
    if (!find.trim()) throw deliveryError(`第 ${index + 1} 项缺逐字原文（find/quote）`, 400)
    const replace = typeof item.replace === 'string' ? item.replace : (typeof item.replacement === 'string' ? item.replacement : '')
    const action = item.action === 'comment' || item.action === 'apply' ? item.action : (replace !== '' ? 'apply' : 'comment')
    const occurrence = item.occurrence === undefined || item.occurrence === null || item.occurrence === '' ? null : Number(item.occurrence)
    if (occurrence !== null && (!Number.isSafeInteger(occurrence) || occurrence < 1)) throw deliveryError(`第 ${index + 1} 项 occurrence 须为正整数`, 400)
    const asString = (value) => (typeof value === 'string' ? value : '')
    return {
      id: asString(item.id) || `item-${index + 1}`, find, replace, action, occurrence,
      reason: asString(item.reason), risk: asString(item.risk ?? item.severity), clause: asString(item.clause),
    }
  })
}

/**
 * C028 逐项核对（调用引擎/批注链前重对原文段落，坐标=引擎同款 accepted view）：
 *   0 处命中 → not-found（缺条款无锚，首版不落稿且明示）；
 *   多处命中未指明 occurrence → 具名拒绝（中文重复不取第一处，不误写）；
 *   occurrence 越界 → 具名拒绝；两所选条目同段交叠 → 整体拒绝（409）。
 * 定位后为引擎备好 context_before/context_after（第 N 处由上下文钉住，编辑只覆盖 find）。
 */
function locateReviewTargets(paragraphs, items) {
  const rows = items.map((item) => ({ ...item, status: 'located', detail: '', paraIndex: -1, start: -1, end: -1, ordinal: 0, contextBefore: '', contextAfter: '' }))
  for (const row of rows) {
    const matches = []
    paragraphs.forEach((text, paraIndex) => {
      let at = text.indexOf(row.find)
      while (at >= 0) {
        matches.push({ paraIndex, at })
        at = text.indexOf(row.find, at + 1)
      }
    })
    if (!matches.length) {
      row.status = 'not-found'
      row.detail = '原文未找到该条款（缺条款无锚：首版不落稿且明示）'
      continue
    }
    let chosen
    if (row.occurrence !== null) {
      if (row.occurrence > matches.length) {
        row.status = 'rejected'
        row.detail = `occurrence=${row.occurrence} 超出命中范围（共 ${matches.length} 处），不误写`
        continue
      }
      chosen = matches[row.occurrence - 1]
    } else if (matches.length > 1) {
      row.status = 'rejected'
      row.detail = `原文命中 ${matches.length} 处且未指明 occurrence；中文重复不取第一处，请明确定位后重导出`
      continue
    } else {
      chosen = matches[0]
    }
    row.paraIndex = chosen.paraIndex
    row.start = chosen.at
    row.end = chosen.at + row.find.length
    row.ordinal = matches.indexOf(chosen) + 1
    const paragraphText = paragraphs[chosen.paraIndex]
    row.contextBefore = paragraphText.slice(0, row.start)
    row.contextAfter = paragraphText.slice(row.end)
  }
  const located = rows.filter((row) => row.status === 'located')
  for (let i = 0; i < located.length; i += 1) {
    for (let j = i + 1; j < located.length; j += 1) {
      const a = located[i]
      const b = located[j]
      if (a.paraIndex === b.paraIndex && a.start < b.end && b.start < a.end) {
        throw deliveryError(`所选修订在第 ${a.paraIndex + 1} 段交叠（「${a.find.slice(0, 24)}…」与「${b.find.slice(0, 24)}…」）：整体拒绝，请拆分后重导出`, 409, 'review_items_overlap')
      }
    }
  }
  return rows
}

/**
 * 交付集合冻结前的来源快照（report_basis.basis_snapshot 转写：集合内每份文书
 * 的 revision/字节摘要进账；不写库、只读）。
 * 返回 { source, files, sourceHash }：source 只含批准所涉投影（哈希域），files 是
 * 按文书 id 的落盘素材（path/text 不进哈希——report_delivery._hashed_source 同款
 * 边界：restore 换目录后既有批准仍有效）。
 */
function collectSetSource(db, setId, template) {
  if (typeof setId !== 'string' || setId.trim() === '') throw deliveryError('缺少交付集合（deliverable_batch）')
  const rows = db.prepare(
    `SELECT id, title, kind, revision, artifact_role, source_of, attachment_path, content
       FROM documents WHERE deliverable_batch = ? AND deleted_at = '' ORDER BY created_at, rowid`,
  ).all(setId)
  if (rows.length === 0) throw deliveryError(`交付集合没有文书: ${setId}`, 404)
  if (rows.length > MAX_SET_DOCUMENTS) throw deliveryError(`交付集合文书数超上限（${rows.length}>${MAX_SET_DOCUMENTS}）`, 400)
  const documents = []
  const files = new Map()
  for (const row of rows) {
    const declaredFile = str(row.attachment_path) !== ''
    if (declaredFile && !existsSync(row.attachment_path)) {
      // 登记了原件但文件已丢：签发门 fail-closed（不静默降级成文本件）。
      throw deliveryError(`文书原件缺失，请补齐后再签发：《${row.title}》`, 400, 'attachment_validation_failed')
    }
    const bytes = declaredFile ? readFileSync(row.attachment_path) : Buffer.from(String(row.content ?? ''), 'utf8')
    documents.push({
      id: row.id,
      title: row.title,
      kind: row.kind ?? '',
      revision: Number(row.revision ?? 1),
      artifact_role: row.artifact_role ?? 'unknown',
      source_of: row.source_of ?? '',
      has_file: declaredFile,
      content_sha: sha256Bytes(bytes),
      bytes: bytes.length,
    })
    files.set(row.id, declaredFile ? { path: resolve(row.attachment_path) } : { text: String(row.content ?? '') })
  }
  for (const document of documents) {
    if (document.bytes > MAX_DOCUMENT_BYTES) throw deliveryError(`文书超出打包上限（${document.title}）`, 400)
  }
  const source = {
    renderer_version: RENDERER_VERSION,
    set_id: setId,
    template: { name: str(template), blocks: ['清单.csv', '说明.md'] },
    documents,
    counts: {
      documents: documents.length,
      files: documents.filter((item) => item.has_file).length,
      text_only: documents.filter((item) => !item.has_file).length,
    },
  }
  return { source, files, sourceHash: sha256Json(source) }
}

/** 当前来源摘要（审批过期检查与最终复查共用）。 */
function currentSourceHash(db, setId, template) {
  const { sourceHash } = collectSetSource(db, setId, template)
  return sourceHash
}

export function createDeliveriesService({ db, docs, docx, exportDir, now = () => new Date().toISOString() }) {
  if (!db || typeof docs?.getDocument !== 'function' || typeof exportDir !== 'function') {
    throw deliveryError('deliveries 服务需要 { db, docs, exportDir }（exports 落盘目录）', 500)
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS doc_deliveries (
      id TEXT PRIMARY KEY,
      set_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      template TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT '草稿',
      frozen_version_id TEXT,
      approved_version_id TEXT,
      content_hash TEXT NOT NULL DEFAULT '',
      source_hash TEXT NOT NULL DEFAULT '',
      basis_json TEXT NOT NULL DEFAULT '{}',
      row_version INTEGER NOT NULL DEFAULT 1,
      prepared_by TEXT NOT NULL DEFAULT '',
      reviewed_by TEXT NOT NULL DEFAULT '',
      approved_by TEXT NOT NULL DEFAULT '',
      return_reason TEXT NOT NULL DEFAULT '',
      superseded_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      submitted_at TEXT,
      approved_at TEXT,
      voided_at TEXT
    );
    CREATE TABLE IF NOT EXISTS doc_delivery_versions (
      id TEXT PRIMARY KEY,
      delivery_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      delivery_version INTEGER NOT NULL,
      template TEXT NOT NULL DEFAULT '',
      renderer_version TEXT NOT NULL DEFAULT '',
      source_json TEXT NOT NULL,
      source_hash TEXT NOT NULL,
      content_json TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      artifact_dir TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'frozen',
      frozen_by TEXT NOT NULL DEFAULT '',
      frozen_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS doc_delivery_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      delivery_id TEXT NOT NULL,
      action TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      from_status TEXT NOT NULL DEFAULT '',
      to_status TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS doc_delivery_downloads (
      id TEXT PRIMARY KEY,
      delivery_id TEXT NOT NULL,
      delivery_version INTEGER NOT NULL,
      frozen_version_id TEXT NOT NULL DEFAULT '',
      package_sha TEXT NOT NULL DEFAULT '',
      filename TEXT NOT NULL DEFAULT '',
      finalized INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `)
  // P03-W52 成套审查交付（固定 schema，施工单原文；扩展状态全在 items_json，不扩列）。
  db.exec(`
    CREATE TABLE IF NOT EXISTS docx_deliveries (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      items_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      frozen_at TEXT,
      verified_at TEXT,
      created_at TEXT,
      updated_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_docx_deliveries_document ON docx_deliveries(document_id, created_at);
  `)
  // P09-W06（A0384）：流水台账/对手方图谱成品交付登记（report_delivery 语义简化；
  // 一行 kind=ledger-graph 的 docs 成品 + artifacts 指针，产物字节落 exports/deliveries）。
  db.exec(`
    CREATE TABLE IF NOT EXISTS doc_ledger_graph_deliveries (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'ledger-graph',
      source_revision TEXT NOT NULL DEFAULT '',
      artifact_filename TEXT NOT NULL DEFAULT '',
      artifact_sha256 TEXT NOT NULL DEFAULT '',
      artifact_bytes INTEGER NOT NULL DEFAULT 0,
      document_id TEXT NOT NULL DEFAULT '',
      body_json TEXT NOT NULL DEFAULT '{}',
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
  `)

  const deliveriesRoot = () => {
    const root = resolve(join(exportDir(), 'deliveries'))
    mkdirSync(root, { recursive: true })
    return root
  }

  const getRow = (deliveryId) => {
    const row = db.prepare('SELECT * FROM doc_deliveries WHERE id = ?').get(String(deliveryId ?? ''))
    if (!row) throw deliveryError('交付不存在', 404)
    return row
  }

  const eventsOf = (deliveryId) => db.prepare(
    'SELECT action, actor, note, from_status, to_status, created_at FROM doc_delivery_events WHERE delivery_id = ? ORDER BY id',
  ).all(deliveryId).map((item) => ({
    action: item.action, actor: item.actor, note: item.note,
    from: item.from_status, to: item.to_status, created_at: item.created_at,
  }))

  const versionsOf = (deliveryId) => db.prepare(
    'SELECT id, seq, delivery_version, template, content_hash, source_hash, status, frozen_by, frozen_at FROM doc_delivery_versions WHERE delivery_id = ? ORDER BY seq',
  ).all(deliveryId)

  const setHash = (row) => {
    try {
      const basis = JSON.parse(row.basis_json || '{}')
      return { hash: row.source_hash, counts: basis.counts ?? {} }
    } catch { return { hash: row.source_hash, counts: {} } }
  }

  /** 陈旧检查（case_reports._inspect 转写）：待复核/已批准的批准依据是否仍指向当前集合。 */
  const inspectRow = (row, currentHash) => {
    const result = { stale: false }
    if (![STATUS.REVIEW, STATUS.APPROVED].includes(row.status)) return result
    if (row.source_hash && row.source_hash !== currentHash) result.stale = true
    return result
  }

  const payloadOf = (row, currentHash) => {
    const basis = setHash(row)
    const inspected = inspectRow(row, currentHash)
    return {
      id: row.id,
      setId: row.set_id,
      version: row.version,
      title: row.title,
      template: row.template,
      status: row.status,
      stale: inspected.stale,
      frozenVersionId: row.frozen_version_id,
      approvedVersionId: row.approved_version_id,
      contentHash: row.content_hash,
      sourceHash: row.source_hash,
      basis: basis,
      rowVersion: row.row_version,
      preparedBy: row.prepared_by,
      reviewedBy: row.reviewed_by,
      approvedBy: row.approved_by,
      returnReason: row.return_reason,
      supersededBy: row.superseded_by,
      createdAt: row.created_at,
      submittedAt: row.submitted_at,
      approvedAt: row.approved_at,
      voidedAt: row.voided_at,
      events: eventsOf(row.id),
      versions: versionsOf(row.id),
    }
  }

  const recordEvent = (deliveryId, { action, actor, from, to, note = '' }) => {
    db.prepare(
      'INSERT INTO doc_delivery_events(delivery_id, action, actor, note, from_status, to_status, created_at) VALUES (?,?,?,?,?,?,?)',
    ).run(deliveryId, action, actor, String(note ?? '').slice(0, 500), from, to, now())
  }

  // ── 冻结（report_delivery.freeze_body 转写：临时目录写完最后 rename，失败不留完整假象） ──

  /** 冻结调用点：把集合渲染为受控工件目录。P03-W52 将把 build_export_package 的
   * 冻结本体接进本函数（正式冻结正文）；本包先按「原始字节+清单」落盘，保持
   * 状态机端到端可用，接上后语义不变（先冻结成功才允许提交复核）。 */
  function freezeDeliveryBody(source, files, { setId, deliveryId, seq, actor, sourceHash }) {
    const directory = join(deliveriesRoot(), `${setId}--${deliveryId}-${seq}-${randomUUID().slice(0, 8)}`)
    const temporary = directory + '.writing'
    const blocks = []
    const attachments = []
    let body
    try {
      mkdirSync(temporary, { recursive: true })
      const manifestRows = [['文件名', '类型', '版本', '字节摘要', '角色', '来源引用']]
      let index = 0
      for (const document of source.documents) {
        index += 1
        const material = files.get(document.id) ?? {}
        const bytes = document.has_file ? readFileSync(material.path) : Buffer.from(String(material.text ?? ''), 'utf8')
        const name = `${String(index).padStart(3, '0')}-${safePart(document.title)}${document.has_file ? '.bin' : '.md'}`
        writeFileSync(join(temporary, name), bytes, { flag: 'wx' })
        if (document.has_file) {
          attachments.push({
            document_id: document.id, title: document.title, archive_name: name,
            size: bytes.length, sha256: sha256Bytes(bytes),
          })
        } else {
          blocks.push({
            type: 'document_text', title: document.title, archive_name: name,
            size: bytes.length, sha256: sha256Bytes(bytes),
          })
        }
        manifestRows.push([document.title, document.kind, `r${document.revision}`, document.content_sha, document.artifact_role, document.source_of || ''])
      }
      const catalog = '\ufeff' + manifestRows.map((row) => csvRow(row)).join('\r\n') + '\r\n'
      const catalogName = '001-清单.csv'
      writeFileSync(join(temporary, catalogName), catalog, { flag: 'wx' })
      blocks.unshift({ type: 'catalog_csv', title: '交付清单', archive_name: catalogName, size: Buffer.byteLength(catalog), sha256: sha256Bytes(Buffer.from(catalog, 'utf8')) })
      body = { blocks, attachments }
      writeFileSync(join(temporary, 'body.json'), JSON.stringify(body, null, 2) + '\n', { flag: 'wx' })
      renameSync(temporary, directory)
    } catch (error) {
      try { rmSync(temporary, { recursive: true, force: true }) } catch { /* 清理幂等 */ }
      throw error
    }
    const relativeDir = relativeToExportRoot(directory)
    const contentHash = sha256Json(body)
    const versionId = 'delivery-version-' + randomUUID()
    // sourceHash 用调用方传入的过滤投影哈希（与 collectSetSource/批准复查同口径，
    // 不含 path/text 等非展示字段）。
    const frozenSourceHash = sourceHash ?? sha256Json(source)
    db.prepare(
      `INSERT INTO doc_delivery_versions(id, delivery_id, seq, delivery_version, template, renderer_version,
        source_json, source_hash, content_json, content_hash, artifact_dir, status, frozen_by, frozen_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(versionId, deliveryId, seq, 0, source.template.name, source.renderer_version,
      JSON.stringify(source), frozenSourceHash, JSON.stringify(body), contentHash,
      relativeDir, 'frozen', actor, now())
    return { id: versionId, seq, artifactDir: relativeDir, contentHash, sourceHash: frozenSourceHash, source, body }
  }

  const exportRootResolved = () => resolve(exportDir())
  const relativeToExportRoot = (path) => {
    const base = exportRootResolved()
    const full = resolve(path)
    if (full !== base && !full.startsWith(base + '\\') && !full.startsWith(base + '/')) {
      throw deliveryError('冻结工件目录超出数据目录', 500)
    }
    return full.slice(base.length).replace(/^[\\/]/, '')
  }

  const resolveArtifactDir = (relative) => {
    const base = exportRootResolved()
    const path = resolve(join(base, String(relative ?? '')))
    if (path !== base && !path.startsWith(base + '\\') && !path.startsWith(base + '/')) {
      throw deliveryError('冻结正文目录超出数据目录', 409, 'artifact_dir_invalid')
    }
    return path
  }

  function safePart(name) {
    const part = String(name ?? '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim()
    return (part || '文书').slice(0, 80)
  }

  /** 校验冻结正文（report_delivery.verify_body 转写）：文件在位、字节数与摘要一致。 */
  function verifyFrozenBody(versionRow) {
    let body
    try { body = JSON.parse(versionRow.content_json) } catch { throw deliveryError('冻结正文记录损坏，请重新提交复核', 409) }
    if (sha256Json(body) !== versionRow.content_hash) throw deliveryError('冻结正文摘要不一致，请重新提交复核', 409)
    let source
    try { source = JSON.parse(versionRow.source_json) } catch { throw deliveryError('冻结来源记录损坏，请重新提交复核', 409) }
    if (sha256Json(source) !== versionRow.source_hash) throw deliveryError('冻结来源摘要不一致，请重新提交复核', 409)
    const directory = resolveArtifactDir(versionRow.artifact_dir)
    for (const entry of body.blocks) {
      const path = join(directory, entry.archive_name)
      if (!existsSync(path) || !statSync(path).isFile()) throw deliveryError(`冻结正文文件缺失：${entry.archive_name}`, 409)
      const bytes = readFileSync(path)
      if (bytes.length !== entry.size || sha256Bytes(bytes) !== entry.sha256) {
        throw deliveryError(`冻结正文文件已变化：${entry.archive_name}`, 409)
      }
    }
    for (const attachment of body.attachments) {
      const path = join(directory, attachment.archive_name)
      if (!existsSync(path)) throw deliveryError(`冻结附件缺失：${attachment.archive_name}`, 409)
      const bytes = readFileSync(path)
      if (bytes.length !== attachment.size || sha256Bytes(bytes) !== attachment.sha256) {
        throw deliveryError(`冻结附件内容已变化：${attachment.archive_name}`, 409)
      }
    }
    return { body, source, directory }
  }

  // ── 打包（report_delivery._write_package/_manifest 转写：清单进包、finalized 分明） ──

  function buildManifest({ source, finalized, delivery, version, packageFilename }) {
    return {
      generated_at: now(),
      schema_version: RENDERER_VERSION,
      renderer_version: source.renderer_version,
      finalized: Boolean(finalized),
      package_file: packageFilename,
      set: { id: source.set_id, counts: source.counts },
      template: source.template,
      documents: source.documents.map((item) => ({
        id: item.id, title: item.title, kind: item.kind, revision: item.revision,
        artifact_role: item.artifact_role, content_hash: item.content_sha, bytes: item.bytes,
        has_file: item.has_file,
      })),
      report: delivery == null ? null : {
        id: delivery.id, version: delivery.version, title: delivery.title, status: delivery.status,
        prepared_by: delivery.prepared_by, reviewed_by: delivery.reviewed_by, approved_by: delivery.approved_by,
        approved_at: delivery.approved_at, content_hash: delivery.content_hash, source_hash: delivery.source_hash,
        frozen_version_id: version?.id ?? '', frozen_seq: version?.seq ?? null,
      },
      frozen: version == null ? null : {
        version_id: version.id, seq: version.seq, content_hash: version.contentHash,
        source_hash: version.sourceHash, renderer_version: version.renderer_version, frozen_at: version.frozenAt,
      },
    }
  }

  async function writePackage(filenameStem, manifest, entries) {
    const zip = new JSZip()
    for (const entry of entries) zip.file(entry.name, entry.bytes)
    zip.file('清单.json', JSON.stringify(manifest, null, 2))
    const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    const target = join(deliveriesRoot(), filenameStem + '.zip')
    writeFileSync(target, bytes, { flag: 'wx' })
    return { path: target, sha256: sha256Bytes(bytes), bytes: bytes.length, filename: filenameStem + '.zip' }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // P03-W52：成套审查导出与交付冻结服务面（docx_deliveries：draft→frozen→approved）。
  // 快照产物引用同 docs 原件固定 revision（collectReviewSource CAS：请求 revision ≠
  // 当前 revision 具名 409，不覆新稿）；冻结临时目录写完最后 rename（写盘中断行留
  // draft，无可批准正文）；批准前逐文件字节校验（sha256，同长换字也不通过）；正式包
  // 只拷冻结字节（verify→zip 之间替换 live 原件不污染已冻结包）。
  // ═══════════════════════════════════════════════════════════════════════════

  const requireDocx = () => {
    if (!docx || typeof docx.open !== 'function') {
      throw deliveryError('成套审查导出需要 docx 服务（读取固定 revision 原件字节）', 500)
    }
  }

  const getReviewRow = (deliveryId) => {
    const row = db.prepare('SELECT * FROM docx_deliveries WHERE id = ?').get(String(deliveryId ?? ''))
    if (!row) throw deliveryError('成套审查交付不存在', 404)
    return row
  }

  const reviewPayload = (row, stale = null) => {
    let state = {}
    try { state = JSON.parse(row.items_json || '{}') } catch { /* 记录损坏由动作面具名拒绝 */ }
    return {
      id: row.id,
      documentId: row.document_id,
      documentTitle: state.documentTitle ?? '',
      revision: row.revision,
      sourceRevision: state.sourceRevision ?? row.revision,
      status: row.status,
      stale: stale ? true : state.stale === true,
      staleReason: stale?.reason ?? state.staleReason ?? null,
      sets: state.sets ?? [],
      items: state.items ?? [],
      files: state.files ?? [],
      stripped: state.stripped ?? [],
      sourceHash: state.sourceHash ?? '',
      artifactDir: state.artifactDir ?? '',
      approvedAt: state.approvedAt ?? null,
      approvedBy: state.approvedBy ?? '',
      frozenAt: row.frozen_at,
      verifiedAt: row.verified_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  /** 来源快照：现 docs 读所选材料固定 revision（引用不复制正文，不在正文旁建报告正文库）。 */
  const collectReviewSource = (input = {}) => {
    requireDocx()
    const documentId = str(input?.documentId ?? input?.document_id)
    if (documentId === '') throw deliveryError('缺少文书 id（documentId）')
    const opened = docx.open({ documentId })
    const requested = input?.revision === undefined || input?.revision === null || input?.revision === '' ? undefined : Number(input.revision)
    if (requested !== undefined && requested !== opened.revision) {
      throw deliveryError(`文书已升版（当前 r${opened.revision}，请求 r${requested}）：快照产物引用同 docs 原件固定 revision，拒绝旧版导出（保存 CAS 不覆新稿）`, 409, 'revision_conflict')
    }
    const bytes = Buffer.from(opened.contentBase64, 'base64')
    return {
      document: { id: opened.document.id, title: opened.document.title, revision: Number(opened.revision) },
      bytes,
      items: normalizeReviewItems(input?.items),
      sets: normalizeReviewSets(input?.sets),
      header: normalizeReviewHeader(input?.header),
    }
  }

  /** 批准覆盖的来源投影（哈希域；bytes/正文文本不进——report_basis._hashed_source 同款边界）。 */
  const reviewBasis = (collected) => ({
    renderer_version: REVIEW_RENDERER_VERSION,
    document: collected.document,
    content_sha: sha256Bytes(collected.bytes),
    sets: collected.sets,
    header: collected.header,
    items: collected.items,
  })

  const reviewStateOf = (row) => {
    if (row.status === 'draft') throw deliveryError('该交付仍是草稿：冻结未完成（写盘中断），没有可校验/可批准正文', 409, 'not_frozen')
    let state
    try { state = JSON.parse(row.items_json || '') } catch { state = null }
    if (!state || !Array.isArray(state.files) || !state.files.length || !state.artifactDir || !state.basis) {
      throw deliveryError('冻结记录不完整，请重新冻结', 409, 'frozen_state_invalid')
    }
    return state
  }

  /**
   * A0381 具名 stale：分别改材料（原件字节，同长换字也变哈希）、所选条目、成套集合、
   * 意见书抬头/模板任一 → 批准/标正式具名拒绝；无关未选文书/chat 改变不进哈希域不失效。
   */
  const reviewStaleReason = (state, current = {}) => {
    try {
      const opened = docx.open({ documentId: state.documentId, revision: state.sourceRevision })
      if (sha256Bytes(Buffer.from(opened.contentBase64, 'base64')) !== state.basis.content_sha) {
        return { field: '材料', code: 'stale_material', reason: `材料《${state.documentTitle}》r${state.sourceRevision} 原件字节已变化（同长换字也不通过），请重新冻结后再批准` }
      }
    } catch (error) {
      return { field: '材料', code: 'stale_material', reason: `材料原件读取失败：${error instanceof Error ? error.message : String(error)}` }
    }
    if (current.items !== undefined) {
      if (sha256Json(normalizeReviewItems(current.items)) !== sha256Json(state.basis.items)) {
        return { field: '所选条目', code: 'stale_items', reason: '所选审查条目已变化（原文引用/处置动作/次序任一不同），请重新冻结后再批准' }
      }
    }
    if (current.sets !== undefined && sha256Json(normalizeReviewSets(current.sets)) !== sha256Json(state.sets)) {
      return { field: '成套集合', code: 'stale_sets', reason: '成套集合（红线/清洁/意见书）已变化，请重新冻结后再批准' }
    }
    if (current.header !== undefined && sha256Json(normalizeReviewHeader(current.header)) !== sha256Json(state.header)) {
      return { field: '模板', code: 'stale_template', reason: '意见书抬头/模板选项已变化，请重新冻结后再批准' }
    }
    return null
  }

  /**
   * 成套导出管线（exportReviewSet 本体）：红线（现 docx_edit 引擎链）→ 仅批注（既有
   * review-worker 批注链）→ 清洁（接受本次 w:id，不吞他人未决修订）→ 意见书（worker
   * opinion 命令，build_opinion_md 字段）→ 内部部件剥离 → 回读修订与原包部件后方可发布。
   * 未落稿项（rejected/not-found/未选集合）绝不写已改。
   */
  const exportReviewProducts = async (collected, { signal } = {}) => {
    const cancelled = () => deliveryError('导出已取消（未产出任何文件）', 499, 'cancelled')
    if (signal?.aborted) throw cancelled()
    const resolved = locateReviewTargets((await readDocxParagraphTexts(collected.bytes)).map((text) => String(text ?? '')), collected.items)
    const want = (kind) => collected.sets.includes(kind)
    // ── 1) 红线版：引擎逐项具名（errors 带原因不吞；未落稿项不写已改） ──
    const engineRows = resolved.filter((row) => row.action === 'apply' && row.status === 'located')
    const wIdsOf = new Map()
    const ours = []
    let redline = collected.bytes
    if (want('redline') && engineRows.length) {
      if (signal?.aborted) throw cancelled()
      const result = await applyDocxEdits(collected.bytes, engineRows.map((row) => ({
        find: row.find, replace: row.replace,
        ...(row.contextBefore !== '' ? { context_before: row.contextBefore } : {}),
        ...(row.contextAfter !== '' ? { context_after: row.contextAfter } : {}),
      })), { author: REVIEW_AUTHOR })
      for (const error of result.errors ?? []) {
        const row = engineRows[error.index]
        if (row) { row.status = 'rejected'; row.detail = `未落稿：${error.reason}` }
      }
      for (const change of result.changes ?? []) {
        const row = engineRows[change.index]
        if (!row) continue
        row.status = 'applied'
        const wIds = (Array.isArray(change.wIds) && change.wIds.length ? change.wIds : [change.delId, change.insId]).filter(Boolean).map(String)
        wIdsOf.set(row, wIds)
        ours.push(...wIds)
      }
      redline = Buffer.from(result.bytes)
    }
    // ── 2) 仅批注项：既有 review-worker 批注链（保留既有批注/署名；重复不重写） ──
    const commentRows = want('redline') ? resolved.filter((row) => row.action === 'comment' && row.status === 'located') : []
    if (commentRows.length) {
      if (signal?.aborted) throw cancelled()
      const staging = join(deliveriesRoot(), 'review-sets')
      mkdirSync(staging, { recursive: true })
      const sourcePath = join(staging, `redline-${randomUUID().slice(0, 8)}.docx`)
      const outputPath = join(staging, `redline-commented-${randomUUID().slice(0, 8)}.docx`)
      try {
        writeFileSync(sourcePath, redline, { flag: 'wx' })
        const written = await executeDocsReview({
          operation: 'write', path: sourcePath, output_path: outputPath, author: REVIEW_AUTHOR,
          comments: commentRows.map((row) => ({
            search: row.find,
            ...(row.ordinal > 1 ? { occurrence: row.ordinal } : {}),
            ...(row.risk !== '' && ['critical', 'high', 'medium', 'low'].includes(row.risk) ? { severity: row.risk } : {}),
            comment: [row.clause !== '' && row.clause !== row.find ? `条款位置：${row.clause}` : '', row.reason !== '' ? row.reason : '请律师复核本条'].filter(Boolean).join('\n'),
          })),
        }, { signal })
        redline = readFileSync(outputPath)
        for (const appliedRow of written.applied ?? []) {
          const row = commentRows[appliedRow.index]
          if (row) row.status = 'comment-only'
        }
        for (const skippedRow of written.skipped ?? []) {
          const row = commentRows[skippedRow.index]
          if (row) { row.status = 'comment-only'; row.detail = `批注已存在（${skippedRow.reason}），不重写` }
        }
      } finally {
        try { unlinkSync(sourcePath) } catch { /* 幂等 */ }
        try { unlinkSync(outputPath) } catch { /* 幂等 */ }
      }
    }
    // ── 3) 清洁版：只接受本次 w:id（他人未决修订保持未决） ──
    let clean = redline
    if (want('clean') && want('redline') && ours.length) {
      for (const id of ours) {
        if (signal?.aborted) throw cancelled()
        const result = await resolveTrackedChange(clean, [id], 'accept')
        if (!result.found) throw deliveryError(`清洁版生成失败：本次修订 w:id=${id} 回读缺失`, 409, 'clean_accept_failed')
        clean = result.bytes
      }
    }
    // ── 4) 内部部件剥离（P03-W09 剥离规则） ──
    const redlineStripped = want('redline') ? await stripInternalParts(redline) : null
    const cleanStripped = want('clean') && want('redline') ? await stripInternalParts(clean) : null
    const stripped = [...new Set([...(redlineStripped?.stripped ?? []), ...(cleanStripped?.stripped ?? [])])]
    // ── 4.5) 属性身份面（#222）：导出件 docProps 整面 Juscite 口吻，源件外部作者
    // 署名/单位不随件带出；后续回读与字节校验均以换新后字节为准 ──
    if (redlineStripped) redlineStripped.bytes = await applyDeliveryDocProps(redlineStripped.bytes)
    if (cleanStripped) cleanStripped.bytes = await applyDeliveryDocProps(cleanStripped.bytes)
    // ── 5) 回读修订与原包未改 part 后方发布副本（C028） ──
    const wIdOf = (ids) => ids.map((row) => String(row?.w_id ?? row))
    if (redlineStripped) {
      await assertPartsCarried(collected.bytes, redlineStripped.bytes, '红线版')
      const redlineIds = new Set(wIdOf(await extractTrackedChangeIds(redlineStripped.bytes)))
      for (const id of ours) {
        if (!redlineIds.has(id)) throw deliveryError(`红线版回读缺失本次修订 w:id=${id}，副本拒绝发布`, 409, 'roundtrip_failed')
      }
    }
    if (cleanStripped) {
      await assertPartsCarried(collected.bytes, cleanStripped.bytes, '清洁版')
      const originalIds = new Set(wIdOf(await extractTrackedChangeIds(collected.bytes)))
      const cleanIds = new Set(wIdOf(await extractTrackedChangeIds(cleanStripped.bytes)))
      for (const id of ours) {
        if (cleanIds.has(id)) throw deliveryError(`清洁版未接受本次修订 w:id=${id}，副本拒绝发布`, 409, 'roundtrip_failed')
      }
      for (const id of originalIds) {
        if (ours.includes(id)) continue
        if (!cleanIds.has(id)) throw deliveryError(`他人未决修订 w:id=${id} 被吞（清洁版不吞他人未决修订），副本拒绝发布`, 409, 'pending_revision_swallowed')
      }
    }
    // ── 6) 意见书（worker opinion 命令；全部 skipped 仍入意见书） ──
    let opinion = null
    if (want('opinion')) {
      if (signal?.aborted) throw cancelled()
      const statusForOpinion = (row) => {
        if (row.status === 'applied' || row.status === 'comment-only' || row.status === 'not-found') return row.status
        if (row.status === 'located') return row.action === 'apply' ? 'skipped' : 'skipped' // 未选对应成集合：如实未落稿
        return 'skipped'
      }
      opinion = await executeDocsReview({
        operation: 'opinion', author: REVIEW_AUTHOR, header: collected.header,
        items: resolved.map((row) => ({
          clause: row.clause !== '' ? row.clause : row.find, before: row.find, after: row.replace,
          status: statusForOpinion(row), reason: row.reason !== '' ? row.reason : row.detail, risk: row.risk,
        })),
      }, { signal })
    }
    // ── 7) 产物清单（三份产物同 sourceRevision；文件名固定，写入用 wx 不覆盖） ──
    const products = []
    if (redlineStripped) products.push({ kind: 'redline', filename: '红线批注版.docx', bytes: redlineStripped.bytes })
    if (cleanStripped) products.push({ kind: 'clean', filename: '清洁版.docx', bytes: cleanStripped.bytes })
    if (opinion) {
      products.push({ kind: 'opinion', filename: '意见书.md', bytes: Buffer.from(opinion.content, 'utf8') })
      products.push({ kind: 'opinion', filename: '意见书.docx', bytes: await buildOpinionDocx(opinion.content, `《${collected.document.title}》审查意见书`) })
    }
    if (!products.length) throw deliveryError('成套集合没有可产出的产物（红线版需先于清洁版勾选）', 400)
    return {
      products, stripped, ours,
      sourceRevision: collected.document.revision,
      document: collected.document,
      items: resolved,
      opinionCounts: opinion?.counts ?? null,
    }
  }

  /** 成套导出（改法点名函数）：collectSource+管线一步直出（冻结内部走同一管线）。 */
  const exportReviewSet = async (input = {}, { signal } = {}) => {
    const collected = collectReviewSource(input)
    return exportReviewProducts(collected, { signal })
  }

  // ── 对外服务 ──

  return {
    STATUS,
    /** 集合当前来源摘要（页面/工具陈旧提示用）。 */
    currentSource(setId, template = '') {
      const { source, sourceHash } = collectSetSource(db, setId, template)
      return { hash: sourceHash, counts: source.counts, documents: source.documents.length, template: source.template.name }
    },

    listDeliveries({ setId } = {}) {
      const where = setId ? ' WHERE set_id = ?' : ''
      const rows = db.prepare(`SELECT * FROM doc_deliveries${where} ORDER BY version DESC, created_at DESC`)
        .all(...(setId ? [setId] : []))
      const payloads = rows.map((row) => {
        // 来源收集失败（如原件丢失）不炸整列表：该行标 stale（无法核实）。
        try {
          return payloadOf(row, currentSourceHash(db, row.set_id, row.template))
        } catch {
          const payload = payloadOf(row, '')
          payload.stale = true
          payload.sourceError = true
          return payload
        }
      })
      const approved = payloads.find((item) => item.status === STATUS.APPROVED && !item.stale)
      return {
        deliveries: payloads,
        deliverable: approved ? { deliveryId: approved.id, version: approved.version, approvedVersionId: approved.approvedVersionId } : null,
      }
    },

    getDelivery(deliveryId) {
      const row = getRow(deliveryId)
      // 来源收集失败（原件丢失等）不炸读取：标 stale+sourceError，签发动作另行 fail-closed。
      try {
        return payloadOf(row, currentSourceHash(db, row.set_id, row.template))
      } catch (error) {
        const payload = payloadOf(row, '')
        payload.stale = true
        payload.sourceError = true
        payload.sourceErrorReason = error instanceof Error ? error.message : String(error)
        return payload
      }
    },

    /** 新建交付（草稿 v1）。 */
    createDelivery({ setId, title = '', template = '', actor = '' } = {}) {
      collectSetSource(db, setId, template)
      const version = Number(db.prepare('SELECT COALESCE(MAX(version), 0) + 1 AS next FROM doc_deliveries WHERE set_id = ?').get(setId).next)
      const id = 'delivery-' + randomUUID()
      const timestamp = now()
      return transact(db, () => {
        db.prepare(
          `INSERT INTO doc_deliveries(id, set_id, version, title, template, status, basis_json, prepared_by, created_at, updated_at, row_version)
           VALUES (?,?,?,?,?,'草稿','{}',?,?,?,1)`,
        ).run(id, setId, version, str(title).trim() || `交付包 v${version}`, str(template), actor, timestamp, timestamp)
        recordEvent(id, { action: 'create', actor, from: '', to: STATUS.DRAFT })
        return payloadOf(getRow(id), currentSourceHash(db, setId, template))
      })
    },

    /**
     * 五态状态机（case_reports.act_on_report 转写；修正①：客户端必传 expectedRowVersion）。
     * writer 锁=BEGIN IMMEDIATE 事务 + CAS UPDATE … WHERE row_version=?（并发同旧版本仅一个成功）。
     */
    actOnDelivery(deliveryId, input = {}) {
      const { action, note = '', actor = '' } = input
      const expectedRowVersion = input.expectedRowVersion ?? input.expected_row_version
      if (!['submit', ...REVIEW_ACTIONS].includes(action)) throw deliveryError(`不支持的交付动作: ${action}`, 400)
      if (!Number.isSafeInteger(expectedRowVersion) || expectedRowVersion < 1) {
        throw deliveryError('需要 expectedRowVersion（客户端必传，防并发覆盖）', 400, 'invalid_request')
      }
      if (action === 'return' && String(note ?? '').trim() === '') throw deliveryError('退回必须填写原因', 400)
      return transact(db, () => {
        const row = getRow(deliveryId)
        if (row.row_version !== expectedRowVersion) {
          throw deliveryError('交付已被其他人处理，请刷新后重试', 409, 'revision_conflict')
        }
        const acting = str(actor)
        if (action === 'submit') {
          if (![STATUS.DRAFT, STATUS.RETURNED].includes(row.status)) {
            throw deliveryError('只有草稿或已退回的交付可以提交复核', 409)
          }
          // 先冻结后改状态：冻结失败整事务回滚，报告停留原草稿/退回态，无「待复核空壳」。
          const seq = Number(db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM doc_delivery_versions WHERE delivery_id = ?').get(deliveryId).next)
          let frozen
          try {
            const collected = collectSetSource(db, row.set_id, row.template)
            frozen = freezeDeliveryBody(collected.source, collected.files,
              { setId: row.set_id, deliveryId, seq, actor: acting, sourceHash: collected.sourceHash })
          } catch (error) {
            throw error instanceof RangeError ? deliveryError(`冻结失败：${error.message}`, 400) : error
          }
          const changed = db.prepare(
            `UPDATE doc_deliveries SET status='待复核', prepared_by=?, submitted_at=?, updated_at=?, return_reason='',
             frozen_version_id=?, content_hash=?, source_hash=?, basis_json=?, row_version=row_version+1
             WHERE id=? AND status=? AND row_version=?`,
          ).run(acting, now(), now(), frozen.id, frozen.contentHash, frozen.sourceHash,
            JSON.stringify(frozen.source.counts ?? {}), deliveryId, row.status, row.row_version)
          if (changed.changes !== 1) throw deliveryError('交付已被其他人修改，请刷新后重试', 409, 'revision_conflict')
          recordEvent(deliveryId, { action: 'submit', actor: acting, from: row.status, to: STATUS.REVIEW })
        } else if (action === 'return') {
          if (row.status !== STATUS.REVIEW) throw deliveryError('只有待复核的交付可以退回', 409)
          db.prepare(
            `UPDATE doc_deliveries SET status='已退回', reviewed_by=?, return_reason=?, updated_at=?, row_version=row_version+1 WHERE id=?`,
          ).run(acting, String(note).trim(), now(), deliveryId)
          recordEvent(deliveryId, { action: 'return', actor: acting, from: STATUS.REVIEW, to: STATUS.RETURNED, note: String(note).trim() })
        } else if (action === 'approve') {
          if (row.status !== STATUS.REVIEW) throw deliveryError('只有待复核的交付可以批准', 409)
          const versionRow = row.frozen_version_id
            ? db.prepare('SELECT * FROM doc_delivery_versions WHERE id = ?').get(row.frozen_version_id)
            : undefined
          if (!versionRow) throw deliveryError('该交付没有冻结的交付正文，请重新提交复核后再批准', 409)
          // 批准只覆盖冻结字节：再次校验冻结文件与当前集合来源，改动后旧确认不自动沿用。
          verifyFrozenBody(versionRow)
          if (currentSourceHash(db, row.set_id, row.template) !== versionRow.source_hash) {
            throw deliveryError('提交复核后集合内文书或模板已变化，请退回并要求重新提交', 409, 'source_changed')
          }
          // 修正②：新批准只作废同一交付集合的已批准前版（技术储备原型全案清场不照搬）。
          db.prepare(
            `UPDATE doc_deliveries SET status='已作废', superseded_by=?, updated_at=?, row_version=row_version+1
             WHERE set_id=? AND status='已批准' AND id<>?`,
          ).run(deliveryId, now(), row.set_id, deliveryId)
          const changed = db.prepare(
            `UPDATE doc_deliveries SET status='已批准', reviewed_by=?, approved_by=?, approved_at=?, approved_version_id=?,
             content_hash=?, source_hash=?, updated_at=?, row_version=row_version+1
             WHERE id=? AND status='待复核' AND row_version=?`,
          ).run(acting, acting, now(), versionRow.id, versionRow.content_hash, versionRow.source_hash, now(), deliveryId, row.row_version)
          if (changed.changes !== 1) throw deliveryError('交付已被其他人处理，请刷新后重试', 409, 'revision_conflict')
          recordEvent(deliveryId, { action: 'approve', actor: acting, from: STATUS.REVIEW, to: STATUS.APPROVED, note })
        } else { // void
          if (row.status === STATUS.VOID) throw deliveryError('交付已作废', 409)
          db.prepare(
            `UPDATE doc_deliveries SET status='已作废', voided_at=?, updated_at=?, row_version=row_version+1 WHERE id=?`,
          ).run(now(), now(), deliveryId)
          recordEvent(deliveryId, { action: 'void', actor: acting, from: row.status, to: STATUS.VOID, note })
        }
        // 回包来源摘要带容错：动作已成功就不因集合读面故障回滚（如原件丢失后
        // 仍须能作废/退回收尾），读不到来源按 stale+sourceError 如实标注。
        const updated = getRow(deliveryId)
        try {
          return payloadOf(updated, currentSourceHash(db, updated.set_id, updated.template))
        } catch (error) {
          const payload = payloadOf(updated, '')
          payload.stale = true
          payload.sourceError = true
          payload.sourceErrorReason = error instanceof Error ? error.message : String(error)
          return payload
        }
      })
    },

    /**
     * 交付包二态（report_delivery.build_preview_package/build_frozen_package 转写）。
     *   mode='preview'：按集合现状即时渲染，finalized=false，草稿可下载预览。
     *   mode='final'  ：只用已批准版本的冻结字节；ZIP 组装后最终登记前复查状态/批准
     *                   版本/来源摘要——期间撤回确认或改动集合则登记具名失败，无假成功。
     * 未点发送不产生任何邮件/远端投递：本模块没有任何网络出口。
     */
    async buildExportPackage(deliveryId, { mode = 'final', template = '', actor = '' } = {}) {
      if (!['preview', 'final'].includes(mode)) throw deliveryError(`不支持的导出模式: ${mode}`, 400)
      const row = getRow(deliveryId)
      const acting = str(actor)
      if (mode === 'preview') {
        const collected = collectSetSource(db, row.set_id, template || row.template)
        const source = collected.source
        const entries = []
        for (const document of source.documents) {
          const material = collected.files.get(document.id) ?? {}
          if (document.has_file) {
            entries.push({ name: `原始文书/${safePart(document.title)}.bin`, bytes: readFileSync(material.path) })
          } else {
            entries.push({ name: `文书文本/${safePart(document.title)}.md`, bytes: Buffer.from(String(material.text ?? ''), 'utf8') })
          }
        }
        const stem = `${safePart(row.title || row.set_id)}-预览-${now().replace(/[-:T]/g, '').slice(0, 14)}-${randomUUID().slice(0, 8)}`
        const manifest = buildManifest({ source, finalized: false, delivery: null, version: null, packageFilename: stem + '.zip' })
        const packageInfo = await writePackage(stem, manifest, entries)
        recordEvent(row.id, { action: 'preview_export', actor: acting, from: row.status, to: row.status, note: packageInfo.filename })
        db.prepare('INSERT INTO doc_delivery_downloads(id, delivery_id, delivery_version, frozen_version_id, package_sha, filename, finalized, created_at) VALUES (?,?,?,?,?,?,0,?)')
          .run('download-' + randomUUID(), row.id, row.version, '', packageInfo.sha256, packageInfo.filename, now())
        return { ...packageInfo, finalized: false, deliveryId: row.id, manifest }
      }
      // final：已批准 + 冻结字节 + 登记前复查。
      if (row.status !== STATUS.APPROVED) throw deliveryError('只有已批准的交付可以出正式包', 409, 'not_approved')
      if (str(template) !== '' && str(template) !== row.template) {
        throw deliveryError('已确认交付的模板不能临时更换（A 模板确认后不能换 B 模板出件）', 409, 'template_locked')
      }
      const versionRow = row.approved_version_id
        ? db.prepare('SELECT * FROM doc_delivery_versions WHERE id = ?').get(row.approved_version_id)
        : undefined
      if (!versionRow) throw deliveryError('该交付批准时没有冻结交付正文，请重新准备并提交复核后批准', 409)
      if (versionRow.status !== 'frozen') throw deliveryError('最后一次冻结未完成，不能交付，请重新提交复核', 409)
      const { body, source, directory } = verifyFrozenBody(versionRow)
      const entries = []
      for (const block of body.blocks) entries.push({ name: block.archive_name, bytes: readFileSync(join(directory, block.archive_name)) })
      for (const attachment of body.attachments) entries.push({ name: `原始文书/${attachment.title}.bin`, bytes: readFileSync(join(directory, attachment.archive_name)) })
      // 组装是异步且有真实 await 间隙：登记前在同一事务里复查状态/批准版本/来源。
      const stem = `${safePart(row.title || row.set_id)}-正式-${now().replace(/[-:T]/g, '').slice(0, 14)}-${randomUUID().slice(0, 8)}`
      const frozenInfo = { id: versionRow.id, seq: versionRow.seq, contentHash: versionRow.content_hash, sourceHash: versionRow.source_hash, renderer_version: versionRow.renderer_version, frozenAt: versionRow.frozen_at }
      const manifest = buildManifest({ source, finalized: true, delivery: getRow(deliveryId), version: frozenInfo, packageFilename: stem + '.zip' })
      const packageInfo = await writePackage(stem, manifest, entries)
      return transact(db, () => {
        const current = getRow(deliveryId)
        if (current.status !== STATUS.APPROVED || current.approved_version_id !== versionRow.id) {
          throw deliveryError('交付状态或批准版本在导出期间变化，已拒绝本次交付', 409, 'delivery_changed')
        }
        if (currentSourceHash(db, current.set_id, current.template) !== versionRow.source_hash) {
          throw deliveryError('交付依据集合在导出期间已变化，已拒绝本次交付，请重新复核并批准', 409, 'delivery_changed')
        }
        const downloadId = 'download-' + randomUUID()
        db.prepare('INSERT INTO doc_delivery_downloads(id, delivery_id, delivery_version, frozen_version_id, package_sha, filename, finalized, created_at) VALUES (?,?,?,?,?,?,1,?)')
          .run(downloadId, deliveryId, current.version, versionRow.id, packageInfo.sha256, packageInfo.filename, now())
        recordEvent(deliveryId, {
          action: 'formal_export', actor: acting, from: STATUS.APPROVED, to: STATUS.APPROVED,
          note: `版本#${versionRow.id} 正文摘要 ${versionRow.content_hash.slice(0, 16)} 包摘要 ${packageInfo.sha256.slice(0, 16)} 文件 ${packageInfo.filename}`,
        })
        // 新正式包落地后，同集合更早版本的正式包历史标记「已替代」（可下载但明确标位）。
        return { ...packageInfo, finalized: true, deliveryId, deliveryVersion: current.version, frozenVersionId: versionRow.id, manifest, downloadId }
      })
    },

    /** 下载历史：同集合旧版历史可下载并标已替代（交付已被替代或批准版本前移）。 */
    listDownloads(deliveryId) {
      const row = getRow(deliveryId)
      const rows = db.prepare('SELECT * FROM doc_delivery_downloads WHERE delivery_id = ? ORDER BY created_at DESC, id').all(row.id)
      return rows.map((item) => ({
        ...item,
        finalized: item.finalized === 1,
        superseded: item.finalized === 1 && item.frozen_version_id !== ''
          && (row.superseded_by != null || item.frozen_version_id !== row.approved_version_id),
        package_path: resolve(join(exportDir(), 'deliveries', item.filename)),
      }))
    },

    // ═════════════════════════════════════════════════════════════════════════
    // P03-W52 对外服务面：collectSource / freezeForSubmission / verifyBody /
    // buildFrozenPackage / exportReviewSet / listReviewDeliveries（actOnReport 语义
    // 已由上方 actOnDelivery 五态机承担，此处不重复实现）。
    // ═════════════════════════════════════════════════════════════════════════

    /** 预检（collect）：逐项重对原文段落出三态侧卡（would-apply/would-comment/
     * not-found/rejected）+ 批准哈希域摘要；不落任何文件。 */
    async collectSource(input = {}) {
      const collected = collectReviewSource(input)
      const resolved = locateReviewTargets(
        (await readDocxParagraphTexts(collected.bytes)).map((text) => String(text ?? '')), collected.items)
      const items = resolved.map((row) => ({
        id: row.id, clause: row.clause !== '' ? row.clause : row.find, find: row.find, replace: row.replace,
        action: row.action, occurrence: row.ordinal || row.occurrence,
        paraIndex: row.paraIndex >= 0 ? row.paraIndex : null,
        range: row.start >= 0 ? [row.start, row.end] : null,
        status: row.status === 'located' ? (row.action === 'apply' ? 'would-apply' : 'would-comment') : row.status,
        reason: row.reason !== '' ? row.reason : row.detail,
      }))
      return {
        ok: true, document: collected.document, sourceRevision: collected.document.revision,
        sets: collected.sets, header: collected.header, sourceHash: sha256Json(reviewBasis(collected)),
        items,
        counts: {
          total: items.length,
          applicable: items.filter((row) => row.status.startsWith('would-')).length,
          notFound: items.filter((row) => row.status === 'not-found').length,
          rejected: items.filter((row) => row.status === 'rejected').length,
        },
      }
    },

    /**
     * 冻结（A0381 freeze_body 顺序）：登记 draft 行 → 临时目录写全部产物 → rename
     * 完成 → 登记 frozen。任一步失败/取消：行留 draft（写盘中断仍草稿无可批准正文）、
     * 临时目录清理、无半件；先冻结成功才允许校验/批准/打包。
     */
    async freezeForSubmission(input = {}, { signal, actor = '' } = {}) {
      if (signal?.aborted) throw deliveryError('冻结已取消（未写入任何内容）', 499, 'cancelled')
      const collected = collectReviewSource(input)
      const id = 'review-delivery-' + randomUUID()
      const timestamp = now()
      transact(db, () => {
        db.prepare(
          `INSERT INTO docx_deliveries(id, document_id, revision, items_json, status, created_at, updated_at)
           VALUES (?,?,?,?,'draft',?,?)`,
        ).run(id, collected.document.id, collected.document.revision,
          JSON.stringify({
            documentId: collected.document.id, documentTitle: collected.document.title,
            sourceRevision: collected.document.revision, sets: collected.sets, header: collected.header,
            items: collected.items, staleReason: null,
          }), timestamp, timestamp)
      })
      const exported = await exportReviewProducts(collected, { signal })
      const basis = reviewBasis(collected)
      const sourceHash = sha256Json(basis)
      const directory = join(deliveriesRoot(), 'review-sets',
        `${collected.document.id}-r${collected.document.revision}-${randomUUID().slice(0, 8)}`)
      const temporary = directory + '.writing'
      try {
        mkdirSync(temporary, { recursive: true })
        const files = []
        for (const product of exported.products) {
          writeFileSync(join(temporary, product.filename), product.bytes, { flag: 'wx' })
          files.push({ filename: product.filename, kind: product.kind, size: product.bytes.length, sha256: sha256Bytes(product.bytes) })
        }
        const itemRows = exported.items.map((row) => ({
          id: row.id, clause: row.clause !== '' ? row.clause : row.find, find: row.find, replace: row.replace,
          action: row.action, status: row.status, reason: row.reason !== '' ? row.reason : row.detail, risk: row.risk,
          paraIndex: row.paraIndex >= 0 ? row.paraIndex : null, range: row.start >= 0 ? [row.start, row.end] : null,
        }))
        const manifest = {
          renderer_version: REVIEW_RENDERER_VERSION, delivery_id: id,
          document: collected.document, sourceRevision: exported.sourceRevision,
          source_hash: sourceHash, files, stripped: exported.stripped, items: itemRows,
          sets: collected.sets, header: collected.header,
          frozen_by: actor, frozen_at: now(), legal_assessment: 'not_performed',
          note: '红线/清洁为派生副本；接受建议与 Word 接受修订分别记录，不表示对方同意或合同已签',
        }
        writeFileSync(join(temporary, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
        if (signal?.aborted) throw deliveryError('冻结已取消（未写入任何内容）', 499, 'cancelled')
        renameSync(temporary, directory)
        transact(db, () => {
          const state = {
            documentId: collected.document.id, documentTitle: collected.document.title,
            sourceRevision: exported.sourceRevision, sets: collected.sets, header: collected.header,
            basis, sourceHash, files, artifactDir: relativeToExportRoot(directory), stripped: exported.stripped,
            items: itemRows, opinionCounts: exported.opinionCounts,
          }
          const changed = db.prepare(
            `UPDATE docx_deliveries SET items_json=?, status='frozen', frozen_at=?, updated_at=? WHERE id=? AND status='draft'`,
          ).run(JSON.stringify(state), now(), now(), id)
          if (changed.changes !== 1) throw deliveryError('交付状态已变化，请刷新后重试', 409, 'revision_conflict')
        })
      } catch (error) {
        try { rmSync(temporary, { recursive: true, force: true }) } catch { /* 清理幂等 */ }
        throw error
      }
      return reviewPayload(getReviewRow(id))
    },

    /**
     * 批准前逐文件字节校验（A0381 verify_body：sha256，原字节被换且长度相同也不通过）。
     * action='verify'：校验+陈旧标注（不阻断）；action='approve'：陈旧具名拒绝后绑定
     * 批准字节（approvedHashes 落 items_json——批准只认这批字节）。
     */
    async verifyBody(id, { action = 'verify', items, sets, header, actor = '' } = {}) {
      if (!['verify', 'approve'].includes(action)) throw deliveryError(`不支持的校验动作: ${action}`, 400)
      const row = getReviewRow(id)
      const state = reviewStateOf(row)
      const directory = resolveArtifactDir(state.artifactDir)
      const verified = []
      for (const file of state.files) {
        const path = join(directory, file.filename)
        if (!existsSync(path) || !statSync(path).isFile()) {
          throw deliveryError(`冻结产物缺失：${file.filename}`, 409, 'byte_verify_failed')
        }
        const bytes = readFileSync(path)
        if (bytes.length !== file.size || sha256Bytes(bytes) !== file.sha256) {
          throw deliveryError(`冻结产物字节校验不通过（原字节被换，长度相同也不通过）：${file.filename}`, 409, 'byte_verify_failed')
        }
        verified.push({ filename: file.filename, kind: file.kind, size: file.size, sha256: file.sha256 })
      }
      const stale = reviewStaleReason(state, { items, sets, header })
      // 校验通过即登记 verified_at（批准时再度核验并绑定）；同事务防与动作竞争。
      transact(db, () => {
        const changed = db.prepare(
          `UPDATE docx_deliveries SET verified_at=?, updated_at=? WHERE id=? AND status IN ('frozen','approved')`,
        ).run(now(), now(), id)
        if (changed.changes !== 1) throw deliveryError('交付状态已变化，请刷新后重试', 409, 'revision_conflict')
      })
      if (action === 'approve') {
        if (stale) throw deliveryError(`批准拒绝（${stale.field}具名陈旧）：${stale.reason}`, 409, stale.code)
        transact(db, () => {
          const changed = db.prepare(
            `UPDATE docx_deliveries SET status='approved', verified_at=?, updated_at=? WHERE id=? AND status IN ('frozen','approved')`,
          ).run(now(), now(), id)
          if (changed.changes !== 1) throw deliveryError('交付状态已变化，请刷新后重试', 409, 'revision_conflict')
          const fresh = getReviewRow(id)
          const nextState = { ...JSON.parse(fresh.items_json), approvedAt: now(), approvedBy: actor, approvedHashes: verified, staleReason: null }
          db.prepare('UPDATE docx_deliveries SET items_json=? WHERE id=?').run(JSON.stringify(nextState), id)
        })
        return reviewPayload(getReviewRow(id))
      }
      const payload = reviewPayload(getReviewRow(id), stale)
      payload.files = verified
      return payload
    },

    /**
     * 冻结包（A0381：正式导出只拷冻结字节不重渲染）：先逐文件字节校验，再只从冻结
     * 目录组包——verify 与 zip 之间替换 live 原件不污染已冻结包（本函数从不读 live
     * 路径）；包内逐文件 bytes 复核通过才登记；同名包 'wx' 不覆盖（同名冲突不产半件）。
     * mode='preview'：复核预览包（frozen 即可，finalized=false）；mode='final'：已批准。
     */
    async buildFrozenPackage(id, { mode = 'final', actor = '' } = {}) {
      if (!['preview', 'final'].includes(mode)) throw deliveryError(`不支持的打包模式: ${mode}`, 400)
      const row = getReviewRow(id)
      const state = reviewStateOf(row)
      if (mode === 'final' && row.status !== 'approved') {
        throw deliveryError('只有已批准的成套交付可以出正式包（先校验并批准）', 409, 'not_approved')
      }
      const directory = resolveArtifactDir(state.artifactDir)
      const entries = []
      for (const file of state.files) {
        const bytes = readFileSync(join(directory, file.filename))
        if (bytes.length !== file.size || sha256Bytes(bytes) !== file.sha256) {
          throw deliveryError(`冻结产物字节校验不通过：${file.filename}`, 409, 'byte_verify_failed')
        }
        entries.push({ name: file.filename, bytes })
      }
      // 批准后材料如实标注（不阻断：正式包仍是批准时冻结字节——只拷冻结不重渲染）。
      let liveStale = null
      try {
        const opened = docx.open({ documentId: state.documentId, revision: state.sourceRevision })
        if (sha256Bytes(Buffer.from(opened.contentBase64, 'base64')) !== state.basis.content_sha) {
          liveStale = `批准后材料《${state.documentTitle}》r${state.sourceRevision} 原件字节已变化；本包仍为批准时冻结字节`
        }
      } catch (error) {
        liveStale = `批准后材料原件读取失败：${error instanceof Error ? error.message : String(error)}`
      }
      const stem = `${safePart(state.documentTitle || state.documentId)}-成套审查-${mode === 'final' ? '正式' : '复核预览'}-${now().replace(/[-:T]/g, '').slice(0, 14)}-${randomUUID().slice(0, 8)}`
      const manifest = {
        renderer_version: REVIEW_RENDERER_VERSION, finalized: mode === 'final', delivery_id: id,
        document: { id: state.documentId, title: state.documentTitle }, sourceRevision: state.sourceRevision,
        source_hash: state.sourceHash,
        files: state.files.map((file) => ({ filename: file.filename, kind: file.kind, size: file.size, sha256: file.sha256 })),
        stripped: state.stripped, live_stale: liveStale, legal_assessment: 'not_performed',
        exported_by: actor, exported_at: now(),
      }
      const zip = new JSZip()
      for (const entry of entries) zip.file(entry.name, entry.bytes)
      zip.file('清单.json', JSON.stringify(manifest, null, 2))
      const packageBytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
      const target = join(deliveriesRoot(), stem + '.zip')
      try {
        writeFileSync(target, packageBytes, { flag: 'wx' })
      } catch (error) {
        if (error?.code === 'EEXIST') throw deliveryError('同名交付包已存在，不覆盖（请重试生成新包）', 409, 'same_name_conflict')
        throw error
      }
      // 组包复核：包内逐文件 bytes 与冻结记录相同，复核失败删半件。
      try {
        const reread = await JSZip.loadAsync(packageBytes)
        for (const file of state.files) {
          const entryBytes = await reread.file(file.filename).async('nodebuffer')
          if (!entryBytes || sha256Bytes(entryBytes) !== file.sha256) {
            throw deliveryError(`打包复核不通过：${file.filename}`, 409, 'package_verify_failed')
          }
        }
      } catch (error) {
        try { unlinkSync(target) } catch { /* 清理幂等 */ }
        throw error
      }
      return {
        ok: true, filename: stem + '.zip', path: target, sha256: sha256Bytes(packageBytes),
        bytes: packageBytes.length, finalized: mode === 'final', deliveryId: id,
        sourceRevision: state.sourceRevision, files: state.files,
        stale: liveStale, manifest,
      }
    },

    exportReviewSet,

    /** 成套审查交付清单（draft/frozen/approved；材料字节级陈旧如实标注，读取失败不炸列表）。 */
    listReviewDeliveries({ documentId } = {}) {
      const rows = documentId !== undefined && String(documentId) !== ''
        ? db.prepare('SELECT * FROM docx_deliveries WHERE document_id = ? ORDER BY created_at DESC, rowid').all(String(documentId))
        : db.prepare('SELECT * FROM docx_deliveries ORDER BY created_at DESC, rowid').all()
      return rows.map((row) => {
        const payload = reviewPayload(row)
        if (row.status !== 'draft') {
          try {
            const state = reviewStateOf(row)
            const opened = docx.open({ documentId: state.documentId, revision: state.sourceRevision })
            if (sha256Bytes(Buffer.from(opened.contentBase64, 'base64')) !== state.basis.content_sha) {
              payload.stale = true
              payload.staleReason = `材料《${state.documentTitle}》r${state.sourceRevision} 原件字节已变化`
            }
          } catch (error) {
            payload.stale = true
            payload.sourceError = error instanceof Error ? error.message : String(error)
          }
        }
        return payload
      })
    },

    /** P09-W06（A0384）：登记一行 ledger-graph 成品（类型=ledger-graph，附 artifacts 指针）。
     * 产物 JSON 写 docs exports/deliveries 并记 sha256；同事务在现 docs 成品列表建一条
     * kind='ledger-graph' 的 document 行（content 只存指针，不复制流水正文）。 */
    registerLedgerGraphDelivery(input = {}) {
      const title = str(input.title).trim() || '流水台账对手方图谱'
      if (title.length > 200) throw deliveryError('交付标题过长', 400)
      const sourceRevision = str(input.sourceRevision ?? input.source_revision)
      const artifacts = input.artifacts !== undefined && input.artifacts !== null ? input.artifacts : {}
      const id = 'ledger-graph-' + randomUUID()
      const timestamp = now()
      const artifact = { schema: 'juscite.ledger-graph/v1', type: 'ledger-graph', id, title, sourceRevision, created_at: timestamp, artifacts }
      const artifactBytes = Buffer.from(JSON.stringify(artifact, null, 2), 'utf8')
      const filename = id + '.json'
      const path = join(deliveriesRoot(), filename)
      writeFileSync(path, artifactBytes, { flag: 'wx' })
      const sha = sha256Bytes(artifactBytes)
      const pointer = { filename, sha256: sha, bytes: artifactBytes.length, path }
      let documentId = ''
      if (typeof docs.createDocument === 'function') {
        const created = docs.createDocument({
          title, kind: 'ledger-graph', attachment_path: path, source_of: 'ledger-graph',
          case_id: str(input.caseId ?? input.case_id),
          content: JSON.stringify({ type: 'ledger-graph', sourceRevision, artifact: { filename, sha256: sha, bytes: artifactBytes.length } }),
        })
        documentId = created?.id ?? ''
      }
      db.prepare(`INSERT INTO doc_ledger_graph_deliveries
        (id,title,type,source_revision,artifact_filename,artifact_sha256,artifact_bytes,document_id,body_json,created_by,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
        id, title, 'ledger-graph', sourceRevision, filename, sha, artifactBytes.length, documentId,
        JSON.stringify(pointer), str(input.actor), timestamp,
      )
      return {
        id, type: 'ledger-graph', title, sourceRevision, documentId,
        artifact: pointer, createdAt: timestamp, createdBy: str(input.actor),
      }
    },

    getLedgerGraphDelivery(id) {
      const row = db.prepare('SELECT * FROM doc_ledger_graph_deliveries WHERE id = ?').get(String(id ?? ''))
      if (!row) throw deliveryError('流水图谱交付不存在', 404)
      return {
        id: row.id, type: row.type, title: row.title, sourceRevision: row.source_revision,
        documentId: row.document_id, artifact: JSON.parse(row.body_json || '{}'),
        createdAt: row.created_at, createdBy: row.created_by,
      }
    },

    listLedgerGraphDeliveries() {
      return db.prepare('SELECT id FROM doc_ledger_graph_deliveries ORDER BY created_at DESC, id').all().map((row) => this.getLedgerGraphDelivery(row.id))
    },
  }
}
