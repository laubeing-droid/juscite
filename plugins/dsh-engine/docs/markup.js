// P03-W03（A0112）：对方 markup 导入与处置。
// 按记录卡 take：A115 同 pinned/core
// 无头运算仅供 Host 与 Agent；客户端主正文仍 OnlyOffice 原生 cards/对象定位
// （本文件只出 Host JSON DTO，不造第二编辑器）；不把 Docxodus rev2 ID 当
// OnlyOffice revision-ID（DTO 的 id 只在本包 decide/replies 回传内循环使用）。
// 原逻辑保留：hold 项不被连带；无法独立则整个操作不写版（任一 refusal 拒整批）；
// 不支持的单元返回具体 diagnostic，原件仍能主编辑器打开人工编辑；同名作者的
// 对方改动仍可见且不算我方批准（本服务无「我方作者」名单，默认全可见）；
// 决定事件与 new revision 绑定当前 save 事务（P03-W04 锁/信号边界一致）。
import { addCommentReplies, replyInitials } from './upstream/ooxml-redline/docx-comment-replies.js'
import { applyMarkupDecisions, MarkupDecisionError } from './upstream/ooxml-redline/markup-decisions.js'
import { commentReferences, counterpartyItems, readDocxMarkup } from './upstream/ooxml-redline/docx-markup.js'
// P03-W08（A0131）：批注写面直改 DOCX XML 所需（同 ooxml-redline 家族已用依赖，无新增）。
import { DOMParser, XMLSerializer } from '@xmldom/xmldom'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

const fail = (message, status = 400) => { const error = new Error(message); error.docsStatus = status; throw error }
const named = (message, code, status = 400) => { const error = new Error(message); error.docsStatus = status; error.code = code; error.reasonCode = code; throw error }
const DECISIONS = new Set(['accept', 'reject', 'hold'])
const REPLY_LIMIT = 4000

// ===== P03-W08（A0131 主项；A0064/A0133/A0134/A0136/A0138 服务端承接）：批注操作族
// ——ms-word-addin src/office/comments.ts 五函数（insertRationaleComments/locateComment/
// resolveComment/replyToComment/deleteAllComments）按卡转录换字节面：原 Word.run +
// Comment API → docx bytes + @xmldom/xmldom/fflate XML 直写（与 ooxml-redline 家族同款
// 依赖，无新增）。来源仓库/版本/原路径/改法登记见 PROVENANCE.md P03-W08 节。
// 回复写线程沿 P03-W03 已复制的 ooxml-redline docx-comment-replies.js（addCommentReplies，
// 含回读核验）；resolve 写 commentsExtended（w15:done），批注文本/线程零改动；
// deleteAll 仅 body 范围（原实现同此范围，不冒称全文件清理）；outcomeDto 统一
// {id,status,reason} 形状。
const MARKUP_W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const MARKUP_W14 = 'http://schemas.microsoft.com/office/word/2010/wordml'
const MARKUP_W15 = 'http://schemas.microsoft.com/office/word/2015/wordml'
const COMMENTS_PART = 'word/comments.xml'
const COMMENTS_EXTENDED_PART = 'word/commentsExtended.xml'
const COMMENTS_EX_REL = 'http://schemas.microsoft.com/office/2011/relationships/commentsExtended'
const COMMENTS_EX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml'
// Word 禁止在页眉/页脚写批注（原 insertRationaleComments skipped 计数语义：located
// 但区域不允许批注）；脚注/尾注与批注内修订同按禁批注区域计——A0131 把原
// not_found / unsupported_region 分开计数映射为 failed_target / failed_protected，
// 不冒充 not_found。
const RATIONALE_FORBIDDEN_SCOPES = new Set(['header', 'footer', 'footnote', 'endnote', 'comment'])
const RATIONALE_SCOPE_LABELS = { header: '页眉', footer: '页脚', footnote: '脚注', endnote: '尾注', comment: '批注' }
const PKG_RELS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'

const parseXmlPart = text => {
  const bail = () => { throw new Error('invalid_docx_xml') }
  return new DOMParser({ errorHandler: { warning: bail, error: bail, fatalError: bail } }).parseFromString(text, 'application/xml')
}
const serializeXmlPart = doc => new XMLSerializer().serializeToString(doc)
// 与 ooxml-redline afterThreads 同款重打包约定（固定 mtime，避免每次保存字节漂移）。
const rezipParts = parts => zipSync(parts, { mtime: new Date(1980, 0, 1) })

// 修订单元可见文字（ins→w:t、del→w:delText 连接），用于 (kind,author,text) 定位。
const revisionElementText = element => {
  const read = node => {
    const name = node.namespaceURI === MARKUP_W ? node.localName : ''
    if (name === 't' || name === 'delText') return node.textContent ?? ''
    return Array.from(node.childNodes).filter(child => child.nodeType === 1).map(read).join('')
  }
  return read(element)
}

// 在已解析的 document.xml 里定位 (kind,author,text) 唯一命中的 w:ins/w:del 单元；
// 多处=不选首项（同文重复修订不乱画），0 处=清单与原文不一致。format/move 等
// 无文字单元的修订类型如实 unsupported_kind。
function locateRevisionElement(documentDoc, kind, author, text) {
  const tag = kind === 'delete' ? 'del' : kind === 'insert' ? 'ins' : null
  if (!tag) return { doc: documentDoc, status: 'unsupported_kind', matches: [] }
  const wanted = String(text ?? '').trim()
  const matches = wanted === '' ? [] : Array.from(documentDoc.getElementsByTagNameNS(MARKUP_W, tag))
    .filter(element => (element.getAttributeNS(MARKUP_W, 'author') ?? '') === String(author ?? '')
      && revisionElementText(element).trim() === wanted)
  return { doc: documentDoc, status: matches.length === 1 ? 'found' : matches.length === 0 ? 'not_found' : 'ambiguous', matches }
}

// 现有批注数字 id 上界：comments.xml 的 w:comment/@w:id 与全部 word/*.xml 的
// commentReference/commentRangeStart/@w:id 取最大（新 id 必须不撞）。
function maxCommentId(bytes) {
  const parts = unzipSync(bytes)
  const ids = []
  for (const [name, content] of Object.entries(parts)) {
    if (!name.startsWith('word/') || !name.endsWith('.xml')) continue
    let doc
    try { doc = parseXmlPart(strFromU8(content)) } catch { continue }
    if (name === COMMENTS_PART) for (const node of Array.from(doc.getElementsByTagNameNS(MARKUP_W, 'comment'))) ids.push(Number(node.getAttributeNS(MARKUP_W, 'id') ?? NaN))
    for (const tag of ['commentReference', 'commentRangeStart', 'commentRangeEnd'])
      for (const node of Array.from(doc.getElementsByTagNameNS(MARKUP_W, tag))) ids.push(Number(node.getAttributeNS(MARKUP_W, 'id') ?? NaN))
  }
  return ids.reduce((best, id) => Number.isSafeInteger(id) && id > best ? id : best, 0)
}

// comments.xml 缺失时按 Word 形态补建部件（relationship + Content_Types override）。
function ensureCommentsPart(parts) {
  if (parts[COMMENTS_PART]) return
  parts[COMMENTS_PART] = strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="' + MARKUP_W + '"/>')
  const relsKey = 'word/_rels/document.xml.rels'
  const fallbackRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="' + PKG_RELS_NS + '"/>'
  const relsDoc = parseXmlPart(strFromU8(parts[relsKey] ?? strToU8(fallbackRels)))
  const used = new Set(Array.from(relsDoc.getElementsByTagNameNS(PKG_RELS_NS, 'Relationship')).map(node => node.getAttribute('Id') ?? ''))
  let relId = 'rIdJusciteComments1'
  for (let n = 1; used.has(relId); n++) relId = 'rIdJusciteComments' + (n + 1)
  const rel = relsDoc.createElementNS(PKG_RELS_NS, 'Relationship')
  rel.setAttribute('Id', relId)
  rel.setAttribute('Type', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments')
  rel.setAttribute('Target', 'comments.xml')
  relsDoc.documentElement.appendChild(rel)
  parts[relsKey] = strToU8(serializeXmlPart(relsDoc))
  const typesKey = '[Content_Types].xml'
  if (parts[typesKey]) {
    const typesDoc = parseXmlPart(strFromU8(parts[typesKey]))
    const override = typesDoc.createElement('Override')
    override.setAttribute('PartName', '/' + COMMENTS_PART)
    override.setAttribute('ContentType', 'application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml')
    typesDoc.documentElement.appendChild(override)
    parts[typesKey] = strToU8(serializeXmlPart(typesDoc))
  }
}

// commentsExtended 缺失时按 Word 形态补建部件（w15 根 + relationship + override）。
function ensureCommentsExtendedPart(parts) {
  if (parts[COMMENTS_EXTENDED_PART]) return
  parts[COMMENTS_EXTENDED_PART] = strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w15:commentsEx xmlns:w15="' + MARKUP_W15 + '"/>')
  const relsKey = 'word/_rels/document.xml.rels'
  const fallbackRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="' + PKG_RELS_NS + '"/>'
  const relsDoc = parseXmlPart(strFromU8(parts[relsKey] ?? strToU8(fallbackRels)))
  const used = new Set(Array.from(relsDoc.getElementsByTagNameNS(PKG_RELS_NS, 'Relationship')).map(node => node.getAttribute('Id') ?? ''))
  let relId = 'rIdJusciteCommentsEx1'
  for (let n = 1; used.has(relId); n++) relId = 'rIdJusciteCommentsEx' + (n + 1)
  const rel = relsDoc.createElementNS(PKG_RELS_NS, 'Relationship')
  rel.setAttribute('Id', relId)
  rel.setAttribute('Type', COMMENTS_EX_REL)
  rel.setAttribute('Target', 'commentsExtended.xml')
  relsDoc.documentElement.appendChild(rel)
  parts[relsKey] = strToU8(serializeXmlPart(relsDoc))
  const typesKey = '[Content_Types].xml'
  if (parts[typesKey]) {
    const typesDoc = parseXmlPart(strFromU8(parts[typesKey]))
    const override = typesDoc.createElement('Override')
    override.setAttribute('PartName', '/' + COMMENTS_EXTENDED_PART)
    override.setAttribute('ContentType', COMMENTS_EX_TYPE)
    typesDoc.documentElement.appendChild(override)
    parts[typesKey] = strToU8(serializeXmlPart(typesDoc))
  }
}

// 批注首段的 w14:paraId（commentsExtended 的映射键）；缺键具名拒绝（不猜映射）。
function commentParaId(parts, commentId) {
  const commentsDoc = parseXmlPart(strFromU8(parts[COMMENTS_PART] ?? (() => { throw new Error('该文档没有批注部件') })()))
  const entry = Array.from(commentsDoc.getElementsByTagNameNS(MARKUP_W, 'comment'))
    .find(node => (node.getAttributeNS(MARKUP_W, 'id') ?? '') === String(commentId))
  if (!entry) throw new Error('该批注已不在 comments.xml 中')
  const firstParagraph = Array.from(entry.getElementsByTagNameNS(MARKUP_W, 'p'))[0]
  const paraId = firstParagraph ? (firstParagraph.getAttributeNS(MARKUP_W14, 'paraId') ?? '') : ''
  if (!paraId) throw new Error('该批注缺少段落标识（w14:paraId），无法写解决状态：请在 Word 中人工处理')
  return paraId
}

// 把理由写进 native 批注（rationale 不混正文）：commentRangeStart/End + commentReference
// 包住目标修订单元，comments.xml 追加条目。定位失败/多处同文具名抛出，由调用方
// 记为该 item 的 failed_target（其余继续）。
function insertRationaleComment({ bytes, target, commentId, author, initials, date, rationale }) {
  const parts = unzipSync(bytes)
  const documentDoc = parseXmlPart(strFromU8(parts['word/document.xml'] ?? (() => { throw new Error('invalid_docx_package') })()))
  const { status, matches } = locateRevisionElement(documentDoc, target.kind, target.author, target.text)
  if (status === 'unsupported_kind') throw new Error('该修订类型不承载可锚定文字单元（格式/属性类），理由无法落批注')
  if (status === 'not_found') throw new Error('未能定位目标修订单元：清单与原文已不一致，请刷新后重试')
  if (status === 'ambiguous') throw new Error('同文修订出现 ' + matches.length + ' 处，未唯一定位（不选首项）')
  const element = matches[0]
  const start = documentDoc.createElementNS(MARKUP_W, 'w:commentRangeStart')
  start.setAttributeNS(MARKUP_W, 'w:id', String(commentId))
  element.parentNode.insertBefore(start, element)
  const end = documentDoc.createElementNS(MARKUP_W, 'w:commentRangeEnd')
  end.setAttributeNS(MARKUP_W, 'w:id', String(commentId))
  element.parentNode.insertBefore(end, element.nextSibling)
  const referenceRun = documentDoc.createElementNS(MARKUP_W, 'w:r')
  const reference = documentDoc.createElementNS(MARKUP_W, 'w:commentReference')
  reference.setAttributeNS(MARKUP_W, 'w:id', String(commentId))
  referenceRun.appendChild(reference)
  element.parentNode.insertBefore(referenceRun, end.nextSibling)
  ensureCommentsPart(parts)
  const commentsDoc = parseXmlPart(strFromU8(parts[COMMENTS_PART]))
  const entry = commentsDoc.createElementNS(MARKUP_W, 'w:comment')
  entry.setAttributeNS(MARKUP_W, 'w:id', String(commentId))
  entry.setAttributeNS(MARKUP_W, 'w:author', String(author))
  entry.setAttributeNS(MARKUP_W, 'w:date', String(date))
  entry.setAttributeNS(MARKUP_W, 'w:initials', String(initials))
  const paragraph = commentsDoc.createElementNS(MARKUP_W, 'w:p')
  const run = commentsDoc.createElementNS(MARKUP_W, 'w:r')
  const textNode = commentsDoc.createElementNS(MARKUP_W, 'w:t')
  textNode.appendChild(commentsDoc.createTextNode(rationale))
  run.appendChild(textNode)
  paragraph.appendChild(run)
  entry.appendChild(paragraph)
  commentsDoc.documentElement.appendChild(entry)
  parts[COMMENTS_PART] = strToU8(serializeXmlPart(commentsDoc))
  parts['word/document.xml'] = strToU8(serializeXmlPart(documentDoc))
  return rezipParts(parts)
}

// resolve 写 commentsExtended（w15:done="1"）；重开=移除 done 属性。
function setCommentResolved({ bytes, commentId, resolved }) {
  const parts = unzipSync(bytes)
  const paraId = commentParaId(parts, commentId)
  ensureCommentsExtendedPart(parts)
  const exDoc = parseXmlPart(strFromU8(parts[COMMENTS_EXTENDED_PART]))
  let ex = Array.from(exDoc.getElementsByTagNameNS(MARKUP_W15, 'commentEx'))
    .find(node => (node.getAttributeNS(MARKUP_W15, 'paraId') ?? '') === paraId)
  if (!ex) {
    ex = exDoc.createElementNS(MARKUP_W15, 'w15:commentEx')
    ex.setAttributeNS(MARKUP_W15, 'w15:paraId', paraId)
    exDoc.documentElement.appendChild(ex)
  }
  if (resolved) ex.setAttributeNS(MARKUP_W15, 'w15:done', '1')
  else ex.removeAttributeNS(MARKUP_W15, 'done')
  parts[COMMENTS_EXTENDED_PART] = strToU8(serializeXmlPart(exDoc))
  return { bytes: rezipParts(parts), paraId }
}

// resolve 后的文件级核验：该 paraId 的 w15:done 状态与期望一致（不依赖读取引擎
// 对 commentsExtended 的解释口径——docxodus 13 getComments 实查不外露 resolved）。
function resolvedStateOf(bytes, paraId) {
  const parts = unzipSync(bytes)
  const part = parts[COMMENTS_EXTENDED_PART]
  if (!part) return null
  const exDoc = parseXmlPart(strFromU8(part))
  const ex = Array.from(exDoc.getElementsByTagNameNS(MARKUP_W15, 'commentEx'))
    .find(node => (node.getAttributeNS(MARKUP_W15, 'paraId') ?? '') === paraId)
  if (!ex) return null
  return (ex.getAttributeNS(MARKUP_W15, 'done') ?? '') === '1'
}

// 批注的文件级已解决状态（commentsExtended w15:done）：引擎读面不外露 resolved
// （docxodus 13 实查），replyOne 用文件真值拒绝已解决线程，不在已解决线程上写回复。
function commentDoneFlag(bytes, commentId) {
  const parts = unzipSync(bytes)
  if (!parts[COMMENTS_EXTENDED_PART] || !parts[COMMENTS_PART]) return false
  let paraId
  try { paraId = commentParaId(parts, commentId) } catch { return false }
  const exDoc = parseXmlPart(strFromU8(parts[COMMENTS_EXTENDED_PART]))
  const ex = Array.from(exDoc.getElementsByTagNameNS(MARKUP_W15, 'commentEx'))
    .find(node => (node.getAttributeNS(MARKUP_W15, 'paraId') ?? '') === paraId)
  return Boolean(ex) && (ex.getAttributeNS(MARKUP_W15, 'done') ?? '') === '1'
}

// 文档级保护检测（settings.xml w:documentProtection）：A0064「保护失败显示保护
// 原因不记 not_found」的服务端镜像；未保护返回 null。
function documentProtectionOf(bytes) {
  const parts = unzipSync(bytes)
  const settings = parts['word/settings.xml']
  if (!settings) return null
  let doc
  try { doc = parseXmlPart(strFromU8(settings)) } catch { return null }
  const node = Array.from(doc.getElementsByTagNameNS(MARKUP_W, 'documentProtection'))[0]
  if (!node) return null
  const edit = node.getAttributeNS(MARKUP_W, 'edit') ?? ''
  if (!edit || edit === 'none') return null
  const labels = { readOnly: '只读', forms: '仅表单', comments: '仅批注', trackedChanges: '仅修订' }
  return { kind: 'protected', reason: '文书已设置保护：' + (labels[edit] || edit) }
}

// 全删正文批注副本：只摘 word/document.xml 的批注标记（scope=body，原实现同此
// 范围）；摘完回读核验正文部件无残留（clean=false 时不冒称清干净），仍被页眉/
// 脚注引用的 comments.xml 条目保留。
function deleteBodyCommentCopies(bytes) {
  const parts = unzipSync(bytes)
  const documentDoc = parseXmlPart(strFromU8(parts['word/document.xml'] ?? (() => { throw new Error('invalid_docx_package') })()))
  const collectIds = tag => Array.from(documentDoc.getElementsByTagNameNS(MARKUP_W, tag))
    .map(node => node.getAttributeNS(MARKUP_W, 'id') ?? '').filter(id => /^\d+$/.test(id))
  const removed = [...new Set([...collectIds('commentRangeStart'), ...collectIds('commentRangeEnd'), ...collectIds('commentReference')])]
  if (!removed.length) return { bytes, removed: [], clean: true, leftover: [] }
  // xmldom 0.8 的 LiveNodeList 无 Symbol.iterator（Array.from 按 array-like 可转），
  // 统一 Array.from，不用展开。
  for (const tag of ['commentRangeStart', 'commentRangeEnd'])
    for (const node of Array.from(documentDoc.getElementsByTagNameNS(MARKUP_W, tag)))
      if (removed.includes(node.getAttributeNS(MARKUP_W, 'id') ?? '')) node.parentNode.removeChild(node)
  for (const node of Array.from(documentDoc.getElementsByTagNameNS(MARKUP_W, 'commentReference'))) {
    if (!removed.includes(node.getAttributeNS(MARKUP_W, 'id') ?? '')) continue
    const run = node.parentNode
    run.removeChild(node)
    if (!Array.from(run.childNodes).some(child => child.nodeType === 1)) run.parentNode?.removeChild(run)
  }
  const documentText = serializeXmlPart(documentDoc)
  parts['word/document.xml'] = strToU8(documentText)
  const stillReferenced = new Set(commentReferences(rezipParts(parts)))
  if (parts[COMMENTS_PART]) {
    const commentsDoc = parseXmlPart(strFromU8(parts[COMMENTS_PART]))
    const droppedParaIds = new Set()
    for (const node of Array.from(commentsDoc.getElementsByTagNameNS(MARKUP_W, 'comment'))) {
      const id = node.getAttributeNS(MARKUP_W, 'id') ?? ''
      if (removed.includes(id) && !stillReferenced.has(Number(id))) {
        const firstParagraph = Array.from(node.getElementsByTagNameNS(MARKUP_W, 'p'))[0]
        const paraId = firstParagraph ? (firstParagraph.getAttributeNS(MARKUP_W14, 'paraId') ?? '') : ''
        if (paraId) droppedParaIds.add(paraId)
        node.parentNode.removeChild(node)
      }
    }
    parts[COMMENTS_PART] = strToU8(serializeXmlPart(commentsDoc))
    if (droppedParaIds.size && parts[COMMENTS_EXTENDED_PART]) {
      const exDoc = parseXmlPart(strFromU8(parts[COMMENTS_EXTENDED_PART]))
      for (const node of Array.from(exDoc.getElementsByTagNameNS(MARKUP_W15, 'commentEx')))
        if (droppedParaIds.has(node.getAttributeNS(MARKUP_W15, 'paraId') ?? '')) node.parentNode.removeChild(node)
      parts[COMMENTS_EXTENDED_PART] = strToU8(serializeXmlPart(exDoc))
    }
  }
  const leftover = removed.filter(id => collectIds('commentRangeStart').includes(id)
    || collectIds('commentRangeEnd').includes(id) || collectIds('commentReference').includes(id))
  return { bytes: rezipParts(parts), removed, clean: leftover.length === 0, leftover }
}

export function createMarkupService({ db, docs, docx }) {
  const documentOf = id => {
    const value = docs.getDocument(String(id || ''))
    if (value.deleted_at) fail('文书在回收站，请先恢复', 409)
    return value
  }
  const bytesOf = (document, revision) => {
    const opened = docx.open({ documentId: document.id, ...(revision === undefined || revision === null || revision === '' ? {} : { revision: Number(revision) }) })
    return Buffer.from(opened.contentBase64, 'base64')
  }
  const revisionDto = (documentId, revision, markup, items) => ({
    documentId, revision,
    revisions: markup.revisions.map(row => ({ id: row.id, kind: row.kind, family: row.family, author: row.author,
      date: row.date, text: row.text, scope: row.scope, locations: row.locations, status: row.status,
      diagnostic: row.diagnostic, findings: row.findings })),
    comments: markup.comments.map(row => ({ id: row.id, author: row.author, initials: row.initials, date: row.date,
      text: row.text, parent: row.parent, resolved: row.resolved, quote: row.quote, paragraph: row.paragraph,
      label: row.label, scope: row.scope, detached: row.detached, findings: row.findings })),
    authors: markup.authors,
    counterparty: items,
    // Docxodus rev2 ID 只在本包 decide/replies 间循环使用；客户端定位仍走
    // OnlyOffice 原生对象（DTO 不冒充 OnlyOffice revision-ID）。
    idNamespace: 'docxodus-rev2（仅供 markup-decide/markup-replies 与侧栏卡循环使用；不是 OnlyOffice revision-ID）',
  })

  // list({documentId, revision})：对方修订/批注真实 kind/family/位置（读面，零存储）。
  const list = async input => {
    const document = documentOf(input?.documentId)
    const revision = input?.revision === undefined || input?.revision === null || input?.revision === '' ? document.revision : Number(input.revision)
    let bytes
    try { bytes = bytesOf(document, revision) }
    catch (error) { throw error }
    const markup = await readDocxMarkup(bytes)
    // 按作者筛选只是显示：无我方名单=全部改动可见；模型 triage 另行（此处无模型）。
    const items = counterpartyItems({ name: document.title, sha256: '' }, markup, Array.isArray(input?.ourAuthors) ? input.ourAuthors : [])
    return { ok: true, ...revisionDto(document.id, revision, markup, items) }
  }

  // decisions({documentId, baseRevision, items}, exec)：decideInOrder 在 baseRevision
  // 原件 bytes 上预演——hold 项不被连带，无法独立则整个操作不写版；通过后走
  // docx.save 同库提交（决定事件与 new revision 绑定同一次保存）；exec.signal 取消
  // 在入事务前检查（取消后不写版）。
  const decisions = async (input, exec = {}) => {
    const document = documentOf(input?.documentId)
    const baseRevision = input?.baseRevision === undefined || input?.baseRevision === null ? document.revision : Number(input.baseRevision)
    if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) named('决定需要有效基准版本（baseRevision）', 'invalid_base_revision')
    if (baseRevision !== document.revision) named('基准版本已过期：请刷新 markup 清单后重新决定', 'base_changed', 409)
    const decisionsMap = new Map()
    const hasReplies = Array.isArray(input?.replies) && input.replies.length > 0
    if ((!Array.isArray(input?.items) || !input.items.length) && !hasReplies) named('请提供逐条决定（items）', 'invalid_decisions')
    for (const row of input.items) {
      const id = row && typeof row === 'object' ? row.id : undefined
      const decision = row && typeof row === 'object' ? row.decision : undefined
      if (typeof id !== 'string' || !id || decisionsMap.has(id) || typeof decision !== 'string' || !DECISIONS.has(decision))
        named('每条决定需要 markup 清单里的 id 与 accept/reject/hold', 'invalid_decisions')
      decisionsMap.set(id, decision)
    }
    const decided = [...decisionsMap.values()].some(decision => decision !== 'hold')
    if (!decided && !(Array.isArray(input?.replies) && input.replies.length))
      named('至少接受或拒绝一处修订，或给出回复；hold 项保持原样', 'nothing_decided', 422)
    const bytes = bytesOf(document, baseRevision)
    let markup
    try { markup = await readDocxMarkup(bytes) }
    catch { named('对方修订与批注无法读取：请在 Word/主编辑器中打开人工处理', 'markup_unreadable', 422) }
    // 回复目标核验（closedThread 转录）：根评论、未 resolved、未 detached。
    for (const reply of Array.isArray(input?.replies) ? input.replies : []) {
      const root = markup.comments.find(comment => comment.id === Number(reply?.thread))
      if (!root) named('该评论已不在文档中：请刷新清单后重试', 'thread_not_found', 409)
      if (root.parent !== null) named('请回复开启该线程的根评论', 'thread_not_root', 409)
      if (root.resolved) named('该线程已解决，不再接受回复；请在 Word 中重新打开后答复', 'thread_resolved', 409)
      if (root.detached) named('该评论锚定文本已不在文档中，不再接受回复', 'thread_detached', 409)
    }
    // 预演：任一 refusal 拒整批（原语义：任何 refusal refuses the whole set）。
    let applied = { bytes, outcomes: markup.revisions.map(({ id }) => ({ id, decision: 'hold', outcome: 'held' })) }
    if (decided) try {
      applied = await applyMarkupDecisions(bytes, decisionsMap)
    } catch (error) {
      if (error instanceof MarkupDecisionError)
        named(error.message, error.code, 409)
      named('决定无法应用：未写入任何内容；请刷新清单后重试，或在 Word 中人工处理', 'decision_failed', 409)
    }
    // 决定移除评论锚 → 该线程的回复不得错回附近（anchor_removed 具名拒）。
    const placed = decided && input.replies?.length ? commentReferences(applied.bytes) : undefined
    const removed = placed && input.replies?.find(reply => !placed.has(Number(reply.thread)))
    if (removed) named('你的决定移除了该评论锚定的文本，回复无法保存：保留该修订或去掉这条回复', 'anchor_removed', 422)
    let replied = { bytes: applied.bytes, added: [] }
    const actor = String(input?.by ?? '用户').trim() || '用户'
    if (Array.isArray(input?.replies) && input.replies.length) try {
      replied = await addCommentReplies(applied.bytes, input.replies.map(reply => ({ thread: Number(reply.thread), text: String(reply.text ?? '') })),
        { author: actor, initials: replyInitials(actor), date: new Date().toISOString() })
    } catch (error) {
      if (error && typeof error.code === 'string' && ['thread_not_found', 'thread_not_root', 'empty_reply', 'unattributed_reply', 'reply_failed', 'reply_not_threaded'].includes(error.code))
        named(error.message, error.code, error.code === 'empty_reply' || error.code === 'unattributed_reply' ? 422 : 409)
      named('回复无法写入：未写入任何内容；请刷新清单后重试', 'reply_failed', 409)
    }
    if (exec?.signal?.aborted) named('markup 决定已取消（未写入任何内容）', 'cancelled', 499)
    // 决定事件与 new revision 绑定：一次 docx.save 提交（保存失败则事件与版本均不变）。
    const rows = applied.outcomes.map(({ id, decision, outcome }) => {
      const found = markup.revisions.find(revision => revision.id === id) ?? {}
      return { id, kind: found.kind ?? '', family: found.family ?? '', author: found.author ?? '', date: found.date ?? null, decision, outcome }
    })
    const count = (decision, outcome = 'applied') => rows.filter(row => row.decision === decision && row.outcome === outcome).length
    const counts = { accepted: count('accept'), rejected: count('reject'), held: count('hold', 'held'), consumed: rows.filter(row => row.outcome === 'consumed').length }
    const saved = docx.save({ documentId: document.id, expectedRevision: baseRevision,
      contentBase64: Buffer.from(replied.bytes).toString('base64'), note: '对方修订处置',
      changes: rows.filter(row => row.decision !== 'hold' && row.outcome === 'applied').map(row => ({
        before: '', after: row.id, author: row.author || actor, status: row.decision === 'accept' ? 'accepted' : 'rejected',
        changeIds: [row.id], reason: `markup ${row.kind}/${row.family} → ${row.decision}（${row.outcome}）` })) })
    return { ok: true, document: saved.document, revision: saved.revision, counts, decisions: rows,
      replies: replied.added, label: `Tracked changes decided: ${counts.accepted} accepted, ${counts.rejected} rejected, ${counts.held} left tracked`
        + (counts.consumed ? `, ${counts.consumed} resolved with another change` : '') + (replied.added.length ? `; ${replied.added.length} replies added` : '') }
  }

  // replies({documentId, baseRevision, replies})：纯回复（不动修订）——同一
  // save 入口提交；docx-comment-replies.js 已含回读核验（同线程/字面保留）。
  const replies = async input => {
    if (!Array.isArray(input?.replies) || !input.replies.length) named('请提供至少一条回复（thread+text）', 'invalid_replies')
    return decisions({ ...input, items: [], mode: 'replies-only' }, {})
  }

  // ===== P03-W08：批注操作族六方法（同文件追加，不改 P03-W03 已有行）。
  // 基准版本守卫（P03-W03 decisions 同款语义）：无效/过期具名 409——整批操作
  // 在过期 baseRevision 上全部拒绝，不部分应用。
  const baseRevisionOf = input => {
    const document = documentOf(input?.documentId)
    const baseRevision = input?.baseRevision === undefined || input?.baseRevision === null ? document.revision : Number(input.baseRevision)
    if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) named('操作需要有效基准版本（baseRevision）', 'invalid_base_revision')
    if (baseRevision !== document.revision) named('基准版本已过期：请刷新 markup 清单后重新操作', 'base_changed', 409)
    return { document, baseRevision }
  }
  const actorOf = input => String(input?.by ?? '用户').trim() || '用户'
  const nowIso = () => new Date().toISOString()

  // outcomeDto：三分类结果统一 {id,status,reason} 形状（A0131：inserted/
  // failed_target/failed_protected 分别对应原 inserted/not_found/unsupported_region）。
  const outcomeDto = (id, status, reason = '') => ({ id: String(id ?? ''), status, reason: String(reason ?? '') })

  // addRationale({documentId, baseRevision, items:[{changeId,rationale}]})：逐张修订卡
  // 在 native 批注里写理由（rationale 只进 comments.xml，不混正文）。一项失败其余
  // 继续；结果三分类：inserted / failed_target（目标不存在、同文多处、类型不承载
  // 文字单元）/ failed_protected（页眉/页脚/脚注等禁批注区域，或文档保护）。至少
  // 一条写入才经 docx.save 出新版本（CAS），全部失败不写版。
  const addRationale = async (input, exec = {}) => {
    const { document, baseRevision } = baseRevisionOf(input)
    const items = Array.isArray(input?.items) ? input.items : []
    if (!items.length) named('请提供逐条理由（items）', 'invalid_rationale')
    const actor = actorOf(input), date = nowIso(), initials = replyInitials(actor)
    const bytes = bytesOf(document, baseRevision)
    const protection = documentProtectionOf(bytes)
    if (protection) named(protection.reason + '：未写入任何内容', 'document_protected', 423)
    let markup
    try { markup = await readDocxMarkup(bytes) }
    catch { named('对方修订与批注无法读取：请在 Word/主编辑器中打开人工处理', 'markup_unreadable', 422) }
    const outcomes = [], commentsAdded = []
    let working = bytes
    for (const item of items) {
      const changeId = item && typeof item === 'object' ? item.changeId : undefined
      const rationale = item && typeof item === 'object' ? String(item.rationale ?? '').trim() : ''
      if (typeof changeId !== 'string' || !changeId || !rationale) {
        outcomes.push(outcomeDto(changeId ?? '', 'failed_target', '每条理由需要 markup 清单里的修订 id 与非空 rationale'))
        continue
      }
      const revision = markup.revisions.find(row => row.id === changeId)
      if (!revision) {
        outcomes.push(outcomeDto(changeId, 'failed_target', '目标修订不存在（可能已被接受/拒绝或清单过期）'))
        continue
      }
      if (RATIONALE_FORBIDDEN_SCOPES.has(revision.scope)) {
        outcomes.push(outcomeDto(changeId, 'failed_protected', '目标在' + (RATIONALE_SCOPE_LABELS[revision.scope] || revision.scope) + '，Word 不允许在该区域写批注'))
        continue
      }
      try {
        const commentId = maxCommentId(working) + 1
        working = insertRationaleComment({ bytes: working, target: { kind: revision.kind, author: revision.author, text: revision.text },
          commentId, author: actor, initials, date, rationale })
        outcomes.push(outcomeDto(changeId, 'inserted', ''))
        commentsAdded.push({ changeId, commentId })
      } catch (error) {
        outcomes.push(outcomeDto(changeId, 'failed_target', String((error && error.message) || error || '理由批注写入失败')))
      }
    }
    if (exec?.signal?.aborted) named('理由批注已取消（未写入任何内容）', 'cancelled', 499)
    const inserted = outcomes.filter(row => row.status === 'inserted').length
    const failedTarget = outcomes.filter(row => row.status === 'failed_target').length
    const failedProtected = outcomes.filter(row => row.status === 'failed_protected').length
    if (!inserted) return { ok: true, inserted: 0, failedTarget, failedProtected, outcomes, comments: commentsAdded, revision: baseRevision }
    const saved = docx.save({ documentId: document.id, expectedRevision: baseRevision,
      contentBase64: Buffer.from(working).toString('base64'), note: '审查理由批注',
      changes: commentsAdded.map(row => ({ before: '', after: row.changeId, author: actor, status: 'commented',
        changeIds: [row.changeId], reason: '修订卡理由批注 #' + row.commentId + '（rationale 不混正文）' })) })
    return { ok: true, document: saved.document, revision: saved.revision, inserted, failedTarget, failedProtected, outcomes, comments: commentsAdded }
  }

  // locate({documentId, commentId})：按稳定 ID（native w:id）定位批注——返回该行的
  // 段落/引文/位置信息供客户端跳转（markup 清单读面，零存储）；gone 具名 404。
  const locate = async input => {
    const document = documentOf(input?.documentId)
    const bytes = bytesOf(document, input?.revision)
    let markup
    try { markup = await readDocxMarkup(bytes) }
    catch { named('对方修订与批注无法读取：请在 Word/主编辑器中打开人工处理', 'markup_unreadable', 422) }
    const comment = markup.comments.find(row => String(row.id) === String(input?.commentId ?? ''))
    if (!comment) named('该评论已不在文档中：请刷新清单后重试', 'comment_not_found', 404)
    return { ok: true, revision: input?.revision === undefined || input?.revision === null || input?.revision === '' ? document.revision : Number(input.revision), comment }
  }

  // resolveOne({documentId, baseRevision, commentId, resolved})：只动指定 ID——写
  // commentsExtended 的 w15:done（批注文本/线程零改动），文件级核验后经 docx.save
  // 出新版本；gone 具名 404，缺 paraId 具名 422（不猜映射）。
  const resolveOne = async (input, exec = {}) => {
    const { document, baseRevision } = baseRevisionOf(input)
    const resolved = input?.resolved === undefined ? true : Boolean(input.resolved)
    const bytes = bytesOf(document, baseRevision)
    let markup
    try { markup = await readDocxMarkup(bytes) }
    catch { named('对方修订与批注无法读取：请在 Word/主编辑器中打开人工处理', 'markup_unreadable', 422) }
    const root = markup.comments.find(row => String(row.id) === String(input?.commentId ?? ''))
    if (!root) named('该评论已不在文档中：请刷新清单后重试', 'comment_not_found', 404)
    let next
    try { next = setCommentResolved({ bytes, commentId: root.id, resolved }) }
    catch (error) { named(String((error && error.message) || error || '解决状态写入失败'), 'resolve_failed', 422) }
    if (resolvedStateOf(next.bytes, next.paraId) !== resolved) named('解决状态未能写入：未保存任何内容', 'resolve_failed', 409)
    if (exec?.signal?.aborted) named('批注解决已取消（未写入任何内容）', 'cancelled', 499)
    const saved = docx.save({ documentId: document.id, expectedRevision: baseRevision,
      contentBase64: Buffer.from(next.bytes).toString('base64'), note: resolved ? '批注标记解决' : '批注重新打开',
      changes: [{ before: '', after: String(root.id), author: actorOf(input), status: 'saved',
        changeIds: [String(root.id)], reason: (resolved ? '解决' : '重开') + '批注 #' + root.id } ] })
    return { ok: true, document: saved.document, revision: saved.revision, id: String(root.id), status: resolved ? 'resolved' : 'reopened', reason: '' }
  }

  // replyOne({documentId, baseRevision, commentId, text, by})：只给指定 ID（线程根）
  // 回复——走 P03-W03 已复制的 addCommentReplies 闭包（含回读核验）；目标问题以
  // {id,status:'failed_target',reason} 返回（不抛），落盘经 docx.save CAS 出新版本。
  const replyOne = async (input, exec = {}) => {
    const { document, baseRevision } = baseRevisionOf(input)
    const text = String(input?.text ?? '').trim()
    const wantedId = String(input?.commentId ?? '')
    if (!text) return { ok: true, id: wantedId, status: 'failed_target', reason: '回复内容为空' }
    const bytes = bytesOf(document, baseRevision)
    let markup
    try { markup = await readDocxMarkup(bytes) }
    catch { return { ok: true, id: wantedId, status: 'failed_target', reason: '对方修订与批注无法读取：请在 Word/主编辑器中打开人工处理' } }
    const root = markup.comments.find(row => String(row.id) === wantedId)
    if (!root) return { ok: true, id: wantedId, status: 'failed_target', reason: '该评论已不在文档中：请刷新清单后重试' }
    if (root.parent !== null) return { ok: true, id: root.id, status: 'failed_target', reason: '请回复开启该线程的根评论' }
    // 引擎读面不外露 resolved（docxodus 13 实查）——已解决判定用文件真值（w15:done）。
    if (root.resolved === true || commentDoneFlag(bytes, root.id)) return { ok: true, id: root.id, status: 'failed_target', reason: '该线程已解决，不再接受回复' }
    if (root.detached) return { ok: true, id: root.id, status: 'failed_target', reason: '该评论锚定文本已不在文档中，不再接受回复' }
    const actor = actorOf(input)
    let replied
    try {
      replied = await addCommentReplies(bytes, [{ thread: root.id, text }], { author: actor, initials: replyInitials(actor), date: nowIso() })
    } catch (error) {
      return { ok: true, id: root.id, status: 'failed_target', reason: String((error && error.message) || error || '回复无法写入') }
    }
    if (exec?.signal?.aborted) named('批注回复已取消（未写入任何内容）', 'cancelled', 499)
    const added = replied.added[0]
    const saved = docx.save({ documentId: document.id, expectedRevision: baseRevision,
      contentBase64: Buffer.from(replied.bytes).toString('base64'), note: '批注回复',
      changes: [{ before: '', after: String(added.id), author: actor, status: 'replied',
        changeIds: [String(root.id)], reason: '回复批注 #' + root.id + ' → #' + added.id } ] })
    return { ok: true, document: saved.document, revision: saved.revision, id: String(added.id), status: 'inserted', reason: '', thread: String(root.id) }
  }

  // deleteAll({documentId, baseRevision, scope:'body'})：清正文评论副本后经 docx.save
  // 出新版本而原件不变（旧版本字节仍在）。仅 body 范围（原实现同此范围，不冒称
  // 全文件清理）；回读核验有残留时 clean=false 如实返回，不冒称清干净。
  const deleteAll = async (input, exec = {}) => {
    const { document, baseRevision } = baseRevisionOf(input)
    const scope = input?.scope === undefined ? 'body' : String(input.scope)
    if (scope !== 'body') named('全删批注仅支持正文范围（scope=body）：页眉/脚注批注不在本入口清理', 'scope_unsupported', 422)
    const bytes = bytesOf(document, baseRevision)
    const outcome = deleteBodyCommentCopies(bytes)
    if (exec?.signal?.aborted) named('全删批注已取消（未写入任何内容）', 'cancelled', 499)
    if (!outcome.removed.length) return { ok: true, scope, removed: 0, clean: true, leftover: [], revision: baseRevision, document }
    const saved = docx.save({ documentId: document.id, expectedRevision: baseRevision,
      contentBase64: Buffer.from(outcome.bytes).toString('base64'), note: '清除正文批注副本',
      changes: [{ before: '', after: '', author: actorOf(input), status: 'saved',
        changeIds: outcome.removed, reason: '全删正文批注 ' + outcome.removed.length + ' 条（scope=body）' } ] })
    return { ok: true, scope, removed: outcome.removed.length, clean: outcome.clean, leftover: outcome.leftover,
      document: saved.document, revision: saved.revision }
  }

  return { list, decisions, replies, revisionDto, addRationale, locate, resolveOne, replyOne, deleteAll, outcomeDto }
}
