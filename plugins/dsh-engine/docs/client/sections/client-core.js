import React from 'react'
import { DOCS_API_PREFIX, DOCX_MIME, XLSX_MIME } from '../../shared/constants.js'
import { escapeHtml } from '../../shared/utils.js'

export const h = React.createElement
export const MIME = DOCX_MIME
export const API = `/v1/dsh/plugin-api${DOCS_API_PREFIX}/`
export { escapeHtml }

async function runtimeJsonRequest(prefix, action, body, fallbackError) {
  const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
    prefix + action,
    body === undefined ? 'GET' : 'POST',
    body === undefined ? undefined : JSON.stringify(body),
  )
  const value = JSON.parse(response.body)
  if (!response.ok || value.ok === false) throw new Error(value.message || value.error || fallbackError)
  return value
}

export const api = (action, body) => runtimeJsonRequest(API, action, body, '文书操作未完成')
export const apiCases = (action, body) => runtimeJsonRequest('/v1/dsh/plugin-api/api/juscite-cases/', action, body, '案件操作未完成')
export const apiButler = (action, body) => runtimeJsonRequest('/v1/dsh/plugin-api/api/juscite-butler/', action, body, '事项操作未完成')

const docxBytesCache = new Map()
const docxBytesInFlight = new Map()
const docxCacheKey = (documentId, revision) => `${documentId}:${revision ?? 'latest'}`

export function invalidateDocxBytesCache(documentId) {
  if (documentId == null) { docxBytesCache.clear(); docxBytesInFlight.clear(); return }
  const prefix = documentId + ':'
  for (const key of [...docxBytesCache.keys()]) if (key.startsWith(prefix)) docxBytesCache.delete(key)
  for (const key of [...docxBytesInFlight.keys()]) if (key.startsWith(prefix)) docxBytesInFlight.delete(key)
}

export function fetchDocxOpen(documentId, revision, fetcher = api, clientRequestId) {
  const hasRevision = revision !== undefined && revision !== null
  const key = docxCacheKey(documentId, hasRevision ? revision : 'latest')
  if (hasRevision && docxBytesCache.has(key)) return Promise.resolve(docxBytesCache.get(key))
  if (docxBytesInFlight.has(key)) return docxBytesInFlight.get(key)
  const query = 'docx/open?documentId=' + encodeURIComponent(documentId) + (hasRevision ? '&revision=' + encodeURIComponent(revision) : '')
  const path = clientRequestId ? query + '&clientRequestId=' + encodeURIComponent(clientRequestId) : query
  const pending = Promise.resolve().then(() => fetcher(path)).then((result) => {
    const resolvedRev = result?.revision ?? result?.document?.revision
    if (resolvedRev !== undefined && resolvedRev !== null) docxBytesCache.set(docxCacheKey(documentId, resolvedRev), result)
    return result
  }).finally(() => { docxBytesInFlight.delete(key) })
  docxBytesInFlight.set(key, pending)
  return pending
}

export const fromBase64 = (text) => Uint8Array.from(atob(text), (value) => value.charCodeAt(0))
export function toBase64(bytes) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return btoa(text)
}

export const OFFICE_MIMES = {
  docx: DOCX_MIME,
  xlsx: XLSX_MIME,
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}
export const OFFICE_LABELS = { docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint' }
export function officeKindOf(name) {
  const m = String(name || '').toLowerCase().match(/\.(docx|xlsx|pptx)$/)
  return m ? m[1] : 'docx'
}
export function officeFileTypeOf(kind) {
  return kind === 'xlsx' ? 'cell' : kind === 'pptx' ? 'slide' : 'word'
}
export function zipMagicOk(bytes) {
  return Boolean(bytes && bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4)
}

export function verifyFrozenLocator(snapshot, current, live) {
  if (!snapshot) return '缺少冻结选区快照'
  if (current && snapshot.documentId && current.id && snapshot.documentId !== current.id) return '文书已切换'
  if (current && snapshot.revision != null && current.revision != null && Number(snapshot.revision) !== Number(current.revision)) return '文书已升版（冻结 r' + snapshot.revision + '，当前 r' + current.revision + '）'
  if (!live) return '当前编辑器不可用，无法回跳确认'
  const loc = snapshot.locator || {}
  if (loc.type === 'xlsx') return (live.sheet !== loc.sheet || live.range !== loc.range) ? '表格选区已变化' : null
  if (loc.type === 'pptx') return (String(live.slide) !== String(loc.slide) || String(live.object || '') !== String(loc.object || '') || String(live.text || '') !== String(loc.text || '')) ? '幻灯片选区已变化' : null
  return (live.text !== snapshot.text || live.anchor !== snapshot.anchor) ? 'Word 选区已变化' : null
}

export function buildChatAttachment(snapshot, message) {
  if (!snapshot || !snapshot.locator) throw new Error('缺少冻结选区 locator')
  const { locator } = snapshot
  const label = locator.type === 'xlsx' ? ('Excel ' + locator.sheet + '!' + locator.range)
    : locator.type === 'pptx' ? ('PPTX 第' + locator.slide + '页 ' + (locator.object || '') + ' ' + (locator.text || '')).trim()
    : ('Word ' + (snapshot.text || '').slice(0, 80))
  const lines = [
    '【选区引用】' + label,
    '文书 ' + (snapshot.documentId ?? locator.documentId ?? '未记录') + '@r' + (snapshot.revision ?? locator.sourceRevision ?? '?'),
    'locator ' + JSON.stringify(locator),
    message ? ('要求：' + message) : '',
  ].filter(Boolean)
  return { documentId: snapshot.documentId ?? locator.documentId ?? null, revision: snapshot.revision ?? locator.sourceRevision ?? null, locator, text: lines.join('\n') }
}

export const PPTX_METHOD_GUIDE = [
  'PPTX 方法（本机流程）',
  '1. 新建演示文稿：统一走 open-kimi-ppt 技能（可编辑 PPTD 项目 → 统一 runner 导出），不要在 document_skill_execute 里新建 PPTX。',
  '2. 已有 PPTX 读取/简单替换：用 document_skill_execute kind="pptx" operation="inspect" / "replace"；应用内打开编辑用文书页 OnlyOffice slide 编辑器（保存前校验容器与 revision）。',
  '3. 页序与缩略图：按 ppt/presentation.xml 的 sldIdLst 及 rels 真实关系顺序（不按 slide1/slide10 文件名顺序），隐藏页单独标明，备注按对应 slide 关联。',
  '4. 模板保留：母版/版式/图表/备注保持原对象；需要简洁法律图示时先由 viz 生成图件再入稿，不另装第二套 PPTX 工具链。',
  '5. 检查：逐页看真实渲染的文字遮挡/截断/占位，有问题只改受影响页并同版本报告；没有发现问题不人为改一处刷检查；原文引用保来源，文字与渲染分别验。',
].join('\n')
