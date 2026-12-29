// P03-W52：成套审查导出（红线/批注/清洁/意见书）纯辅助与管线。
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import JSZip from 'jszip'
import { applyDocxEdits } from '../upstream/mike/docx-edit-engine.mjs'
import { extractTrackedChangeIds, readDocxParagraphTexts, resolveTrackedChange } from '../upstream/mike/docx-tracked-changes.mjs'
import { executeDocsReview } from '../tools.js'
import { DEFAULT_DOC_AUTHOR, DEFAULT_REVIEW_AUTHOR } from '../shared/constants.js'
import { docsError, xmlEscape } from '../shared/utils.js'

export const REVIEW_RENDERER_VERSION = 'docs-review-deliveries/1'
export const REVIEW_SET_KINDS = ['redline', 'clean', 'opinion']
export const REVIEW_AUTHOR = DEFAULT_REVIEW_AUTHOR
const REVIEW_INTERNAL_PART_NS = new Set([
  'https://juscite.app/review/1', 'https://vaquill.ai/review/1',
  'https://juscite.app/negotiation/1', 'https://vaquill.ai/negotiation/1',
  'https://juscite.app/governance/1', 'https://vaquill.ai/governance/1',
])
const DELIVERY_CORE_PROPS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>${DEFAULT_DOC_AUTHOR}</dc:creator><cp:lastModifiedBy>${DEFAULT_DOC_AUTHOR}</cp:lastModifiedBy></cp:coreProperties>`
const DELIVERY_APP_PROPS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>${DEFAULT_DOC_AUTHOR}</Application><Company>${DEFAULT_DOC_AUTHOR}</Company></Properties>`
const DELIVERY_DOC_PROPS_OVERRIDES = [
  { part: 'docProps/core.xml', contentType: 'application/vnd.openxmlformats-package.core-properties+xml', relType: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties' },
  { part: 'docProps/app.xml', contentType: 'application/vnd.openxmlformats-officedocument.extended-properties+xml', relType: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties' },
]

const deliveryError = (message, status = 400, code = '') => docsError(message, status, code)

async function zipEntryNames(bytes) {
  const zip = await JSZip.loadAsync(bytes)
  return Object.keys(zip.files).filter(n => !zip.files[n].dir)
}

export async function assertPartsCarried(originalBytes, productBytes, label) {
  const before = await zipEntryNames(originalBytes), after = new Set(await zipEntryNames(productBytes))
  const missing = before.filter(n => !after.has(n))
  if (missing.length) throw deliveryError(`${label}丢失原包部件（${missing.join(', ')}），副本拒绝发布`, 409, 'parts_missing')
}

export async function stripInternalParts(bytes) {
  const zip = await JSZip.loadAsync(bytes), stripped = []
  for (const name of Object.keys(zip.files)) {
    if (!/^customXml\/(?:item|data)\d+\.xml$/i.test(name)) continue
    const entry = zip.file(name)
    if (!entry) continue
    const ns = /<[^<>]*?xmlns="([^"]+)"/.exec(await entry.async('string'))?.[1] ?? ''
    if (!REVIEW_INTERNAL_PART_NS.has(ns)) continue
    zip.file(name, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><data xmlns="${ns}"/>`)
    stripped.push(name)
  }
  return stripped.length ? { bytes: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), stripped } : { bytes, stripped }
}

export async function applyDeliveryDocProps(bytes) {
  const zip = await JSZip.loadAsync(bytes)
  const missing = DELIVERY_DOC_PROPS_OVERRIDES.filter(i => !zip.file(i.part))
  zip.file('docProps/core.xml', DELIVERY_CORE_PROPS_XML)
  zip.file('docProps/app.xml', DELIVERY_APP_PROPS_XML)
  if (missing.length) {
    const types = zip.file('[Content_Types].xml'), rels = zip.file('_rels/.rels')
    if (types && rels) {
      let typesText = await types.async('string'), relsText = await rels.async('string'), nextRelId = 0
      for (const m of relsText.matchAll(/Id="rId(\d+)"/g)) nextRelId = Math.max(nextRelId, Number(m[1]))
      for (const item of missing) {
        if (!typesText.includes(`PartName="/${item.part}"`)) typesText = typesText.replace('</Types>', `<Override PartName="/${item.part}" ContentType="${item.contentType}"/></Types>`)
        if (!relsText.includes(`Target="${item.part}"`)) { nextRelId += 1; relsText = relsText.replace('</Relationships>', `<Relationship Id="rId${nextRelId}" Type="${item.relType}" Target="${item.part}"/></Relationships>`) }
      }
      zip.file('[Content_Types].xml', typesText); zip.file('_rels/.rels', relsText)
    }
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

export async function buildOpinionDocx(markdown, title) {
  const bold = t => `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${xmlEscape(t)}</w:t></w:r>`
  const plain = t => `<w:r><w:t xml:space="preserve">${xmlEscape(t)}</w:t></w:r>`
  const para = line => {
    if (/^###\s+/.test(line)) return `<w:p><w:pPr><w:outlineLvl w:val="2"/></w:pPr>${bold(line.replace(/^###\s+/, ''))}</w:p>`
    if (/^##\s+/.test(line)) return `<w:p><w:pPr><w:outlineLvl w:val="1"/></w:pPr>${bold(line.replace(/^##\s+/, ''))}</w:p>`
    if (/^#\s+/.test(line)) return `<w:p><w:pPr><w:outlineLvl w:val="0"/></w:pPr>${bold(line.replace(/^#\s+/, ''))}</w:p>`
    if (/^---\s*$/.test(line) || !line.trim()) return '<w:p/>'
    if (/^>\s?/.test(line)) return `<w:p><w:pPr><w:ind w:left="420"/></w:pPr>${plain(line.replace(/^>\s?/, ''))}</w:p>`
    if (/^\s*[-*]\s+/.test(line)) return `<w:p><w:pPr><w:ind w:left="420"/></w:pPr>${plain(line.replace(/^\s*[-*]\s+/, ''))}</w:p>`
    return `<w:p>${plain(line)}</w:p>`
  }
  const body = [`<w:p><w:pPr><w:jc w:val="center"/></w:pPr>${bold(title)}</w:p>`, ...String(markdown).split(/\r?\n/).map(para)].join('')
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`
  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>')
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>')
  zip.file('docProps/core.xml', DELIVERY_CORE_PROPS_XML); zip.file('docProps/app.xml', DELIVERY_APP_PROPS_XML); zip.file('word/document.xml', xml)
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

export function normalizeReviewSets(raw) {
  if (raw === undefined || raw === null || raw === '') return [...REVIEW_SET_KINDS]
  const sets = Array.isArray(raw) ? raw.map(String) : [String(raw)]
  const unknown = sets.filter(k => !REVIEW_SET_KINDS.includes(k))
  if (unknown.length) throw deliveryError(`成套集合只允许 ${REVIEW_SET_KINDS.join('/')}：收到 ${unknown.join('/')}`, 400)
  return [...new Set(sets)]
}

export function normalizeReviewHeader(raw) {
  const h = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const pick = k => (typeof h[k] === 'string' ? h[k].trim().slice(0, 200) : '')
  return { contract_type: pick('contract_type'), stance: pick('stance'), strictness: pick('strictness'), summary: pick('summary'), date: pick('date') }
}

export function normalizeReviewItems(raw) {
  if (!Array.isArray(raw) || !raw.length) throw deliveryError('请给出所选审查条目（items 非空数组）', 400)
  if (raw.length > 100) throw deliveryError('所选条目一次最多 100 项（与 docx_edit 上限一致）', 400)
  return raw.map((item, i) => {
    if (!item || typeof item !== 'object') throw deliveryError(`第 ${i + 1} 项条目无效`, 400)
    const find = typeof item.find === 'string' && item.find !== '' ? item.find : (typeof item.quote === 'string' ? item.quote : '')
    if (!find.trim()) throw deliveryError(`第 ${i + 1} 项缺逐字原文（find/quote）`, 400)
    const replace = typeof item.replace === 'string' ? item.replace : (typeof item.replacement === 'string' ? item.replacement : '')
    const action = item.action === 'comment' || item.action === 'apply' ? item.action : (replace !== '' ? 'apply' : 'comment')
    const occ = item.occurrence === undefined || item.occurrence === null || item.occurrence === '' ? null : Number(item.occurrence)
    if (occ !== null && (!Number.isSafeInteger(occ) || occ < 1)) throw deliveryError(`第 ${i + 1} 项 occurrence 须为正整数`, 400)
    const asS = v => (typeof v === 'string' ? v : '')
    return { id: asS(item.id) || `item-${i + 1}`, find, replace, action, occurrence: occ, reason: asS(item.reason), risk: asS(item.risk ?? item.severity), clause: asS(item.clause) }
  })
}

export function locateReviewTargets(paragraphs, items) {
  const rows = items.map(i => ({ ...i, status: 'located', detail: '', paraIndex: -1, start: -1, end: -1, ordinal: 0, contextBefore: '', contextAfter: '' }))
  for (const row of rows) {
    const matches = []
    paragraphs.forEach((text, paraIndex) => {
      for (let at = text.indexOf(row.find); at >= 0; at = text.indexOf(row.find, at + 1)) matches.push({ paraIndex, at })
    })
    if (!matches.length) { row.status = 'not-found'; row.detail = '原文未找到该条款（缺条款无锚：首版不落稿且明示）'; continue }
    let chosen
    if (row.occurrence !== null) {
      if (row.occurrence > matches.length) { row.status = 'rejected'; row.detail = `occurrence=${row.occurrence} 超出命中范围（共 ${matches.length} 处），不误写`; continue }
      chosen = matches[row.occurrence - 1]
    } else if (matches.length > 1) {
      row.status = 'rejected'; row.detail = `原文命中 ${matches.length} 处且未指明 occurrence；中文重复不取第一处，请明确定位后重导出`; continue
    } else chosen = matches[0]
    row.paraIndex = chosen.paraIndex; row.start = chosen.at; row.end = chosen.at + row.find.length; row.ordinal = matches.indexOf(chosen) + 1
    row.contextBefore = paragraphs[chosen.paraIndex].slice(0, row.start); row.contextAfter = paragraphs[chosen.paraIndex].slice(row.end)
  }
  const located = rows.filter(r => r.status === 'located')
  for (let i = 0; i < located.length; i++) for (let j = i + 1; j < located.length; j++) {
    const a = located[i], b = located[j]
    if (a.paraIndex === b.paraIndex && a.start < b.end && b.start < a.end) {
      throw deliveryError(`所选修订在第 ${a.paraIndex + 1} 段交叠（「${a.find.slice(0, 24)}…」与「${b.find.slice(0, 24)}…」）：整体拒绝，请拆分后重导出`, 409, 'review_items_overlap')
    }
  }
  return rows
}

async function applyReviewComments(redline, commentRows, deliveriesRoot, signal) {
  const staging = join(deliveriesRoot(), 'review-sets')
  mkdirSync(staging, { recursive: true })
  const sourcePath = join(staging, `redline-${randomUUID().slice(0, 8)}.docx`)
  const outputPath = join(staging, `redline-commented-${randomUUID().slice(0, 8)}.docx`)
  try {
    writeFileSync(sourcePath, redline, { flag: 'wx' })
    const written = await executeDocsReview({
      operation: 'write', path: sourcePath, output_path: outputPath, author: REVIEW_AUTHOR,
      comments: commentRows.map(r => ({
        search: r.find, ...(r.ordinal > 1 ? { occurrence: r.ordinal } : {}),
        ...(r.risk && ['critical', 'high', 'medium', 'low'].includes(r.risk) ? { severity: r.risk } : {}),
        comment: [r.clause && r.clause !== r.find ? `条款位置：${r.clause}` : '', r.reason || '请律师复核本条'].filter(Boolean).join('\n'),
      })),
    }, { signal })
    for (const a of written.applied ?? []) if (commentRows[a.index]) commentRows[a.index].status = 'comment-only'
    for (const s of written.skipped ?? []) if (commentRows[s.index]) { commentRows[s.index].status = 'comment-only'; commentRows[s.index].detail = `批注已存在（${s.reason}），不重写` }
    return readFileSync(outputPath)
  } finally {
    try { unlinkSync(sourcePath) } catch {}
    try { unlinkSync(outputPath) } catch {}
  }
}

async function verifyProductRoundtrip(originalBytes, redlineStripped, cleanStripped, ours) {
  const wIdOf = ids => ids.map(r => String(r?.w_id ?? r))
  if (redlineStripped) {
    await assertPartsCarried(originalBytes, redlineStripped.bytes, '红线版')
    const redlineIds = new Set(wIdOf(await extractTrackedChangeIds(redlineStripped.bytes)))
    for (const id of ours) if (!redlineIds.has(id)) throw deliveryError(`红线版回读缺失本次修订 w:id=${id}，副本拒绝发布`, 409, 'roundtrip_failed')
  }
  if (cleanStripped) {
    await assertPartsCarried(originalBytes, cleanStripped.bytes, '清洁版')
    const originalIds = new Set(wIdOf(await extractTrackedChangeIds(originalBytes)))
    const cleanIds = new Set(wIdOf(await extractTrackedChangeIds(cleanStripped.bytes)))
    for (const id of ours) if (cleanIds.has(id)) throw deliveryError(`清洁版未接受本次修订 w:id=${id}，副本拒绝发布`, 409, 'roundtrip_failed')
    for (const id of originalIds) if (!ours.includes(id) && !cleanIds.has(id)) throw deliveryError(`他人未决修订 w:id=${id} 被吞（清洁版不吞他人未决修订），副本拒绝发布`, 409, 'pending_revision_swallowed')
  }
}

export async function exportReviewProducts(collected, deliveriesRoot, { signal } = {}) {
  const cancelled = () => deliveryError('导出已取消（未产出任何文件）', 499, 'cancelled')
  if (signal?.aborted) throw cancelled()
  const resolved = locateReviewTargets((await readDocxParagraphTexts(collected.bytes)).map(t => String(t ?? '')), collected.items)
  const want = k => collected.sets.includes(k), engineRows = resolved.filter(r => r.action === 'apply' && r.status === 'located'), ours = []
  let redline = collected.bytes
  if (want('redline') && engineRows.length) {
    if (signal?.aborted) throw cancelled()
    const res = await applyDocxEdits(collected.bytes, engineRows.map(r => ({ find: r.find, replace: r.replace, ...(r.contextBefore ? { context_before: r.contextBefore } : {}), ...(r.contextAfter ? { context_after: r.contextAfter } : {}) })), { author: REVIEW_AUTHOR })
    for (const e of res.errors ?? []) if (engineRows[e.index]) { engineRows[e.index].status = 'rejected'; engineRows[e.index].detail = `未落稿：${e.reason}` }
    for (const c of res.changes ?? []) {
      const row = engineRows[c.index]
      if (!row) continue
      row.status = 'applied'
      ours.push(...(Array.isArray(c.wIds) && c.wIds.length ? c.wIds : [c.delId, c.insId]).filter(Boolean).map(String))
    }
    redline = Buffer.from(res.bytes)
  }
  const commentRows = want('redline') ? resolved.filter(r => r.action === 'comment' && r.status === 'located') : []
  if (commentRows.length) { if (signal?.aborted) throw cancelled(); redline = await applyReviewComments(redline, commentRows, deliveriesRoot, signal) }
  let clean = redline
  if (want('clean') && want('redline') && ours.length) {
    for (const id of ours) {
      if (signal?.aborted) throw cancelled()
      const res = await resolveTrackedChange(clean, [id], 'accept')
      if (!res.found) throw deliveryError(`清洁版生成失败：本次修订 w:id=${id} 回读缺失`, 409, 'clean_accept_failed')
      clean = res.bytes
    }
  }
  const redlineStripped = want('redline') ? await stripInternalParts(redline) : null
  const cleanStripped = want('clean') && want('redline') ? await stripInternalParts(clean) : null
  const stripped = [...new Set([...(redlineStripped?.stripped ?? []), ...(cleanStripped?.stripped ?? [])])]
  if (redlineStripped) redlineStripped.bytes = await applyDeliveryDocProps(redlineStripped.bytes)
  if (cleanStripped) cleanStripped.bytes = await applyDeliveryDocProps(cleanStripped.bytes)
  await verifyProductRoundtrip(collected.bytes, redlineStripped, cleanStripped, ours)
  let opinion = null
  if (want('opinion')) {
    if (signal?.aborted) throw cancelled()
    opinion = await executeDocsReview({
      operation: 'opinion', author: REVIEW_AUTHOR, header: collected.header,
      items: resolved.map(r => ({ clause: r.clause || r.find, before: r.find, after: r.replace, status: ['applied', 'comment-only', 'not-found'].includes(r.status) ? r.status : 'skipped', reason: r.reason || r.detail, risk: r.risk })),
    }, { signal })
  }
  const products = []
  if (redlineStripped) products.push({ kind: 'redline', filename: '红线批注版.docx', bytes: redlineStripped.bytes })
  if (cleanStripped) products.push({ kind: 'clean', filename: '清洁版.docx', bytes: cleanStripped.bytes })
  if (opinion) {
    products.push({ kind: 'opinion', filename: '意见书.md', bytes: Buffer.from(opinion.content, 'utf8') })
    products.push({ kind: 'opinion', filename: '意见书.docx', bytes: await buildOpinionDocx(opinion.content, `《${collected.document.title}》审查意见书`) })
  }
  if (!products.length) throw deliveryError('成套集合没有可产出的产物（红线版需先于清洁版勾选）', 400)
  return { products, stripped, ours, sourceRevision: collected.document.revision, document: collected.document, items: resolved, opinionCounts: opinion?.counts ?? null }
}
