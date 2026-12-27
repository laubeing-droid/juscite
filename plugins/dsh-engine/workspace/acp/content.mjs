/**
 * Adapted from @deepseek-ai/dsh-acp 0.2.2-rc.5 (MIT, Copyright (c) 2026 DeepSeek)
 * Original path: src/content.ts
 * Changes: stripped Cordis/dsh-attachment/dsh-llm type dependencies; replaced attachment
 * store calls with runtime HTTP `POST /v1/attachments` so images never ride inline base64
 * inside turn prompts; named errors for unsupported audio/embedded-resource/MCP mount blocks.
 */

import { Buffer } from 'node:buffer'

export const IMAGE_MEDIA_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const CANONICAL_BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/

export class AcpContentError extends Error {
  constructor(message, kind = 'invalid', options = undefined) {
    super(message, options)
    this.name = 'AcpContentError'
    this.kind = kind
  }
}

export function imageMediaType(value) {
  return IMAGE_MEDIA_TYPES.includes(value) ? value : undefined
}

export function decodeImage(block) {
  const mediaType = imageMediaType(block?.mimeType)
  if (mediaType === undefined) {
    throw new AcpContentError('image mimeType must be image/png, image/jpeg, image/webp, or image/gif', 'invalid')
  }
  if (typeof block?.data !== 'string' || !CANONICAL_BASE64.test(block.data)) {
    throw new AcpContentError('image data must be canonical base64', 'invalid')
  }
  const data = Buffer.from(block.data, 'base64')
  if (data.toString('base64') !== block.data) {
    throw new AcpContentError('image data must be canonical base64', 'invalid')
  }
  return { data, mediaType, dataBase64: block.data }
}

function resourceLinkText(block) {
  return `\n[resource_link name=${JSON.stringify(block.name ?? '')} uri=${JSON.stringify(block.uri ?? '')}]\n`
}

export async function supportsAcpImagePrompts(runtimeClient) {
  if (!runtimeClient || typeof runtimeClient.checkImageSupport !== 'function') return false
  try { return (await runtimeClient.checkImageSupport()) === true } catch { return false }
}

function collectValidatedImages(promptBlocks, imageEnabled) {
  const images = []
  for (const block of promptBlocks) {
    if (!block || typeof block !== 'object') throw new AcpContentError('invalid ACP prompt content block', 'invalid')
    if (block.type === 'text') {
      if (typeof block.text !== 'string') throw new AcpContentError('text block requires string text', 'invalid')
    } else if (block.type === 'resource_link') {
      continue
    } else if (block.type === 'image') {
      if (!imageEnabled) throw new AcpContentError('inline image prompts were not advertised by this connection', 'invalid')
      images.push({ ...decodeImage(block), name: typeof block.name === 'string' && block.name.trim() ? block.name.trim() : undefined })
    } else if (block.type === 'audio') {
      throw new AcpContentError('unsupported: audio prompt content is not supported', 'unsupported')
    } else if (block.type === 'resource') {
      throw new AcpContentError('unsupported: embedded resource prompt content is not supported', 'unsupported')
    } else if (block.type === 'mcp_mount' || block.type === 'mcp_resource') {
      throw new AcpContentError(`unsupported: MCP mount block "${block.type}" is not adapted`, 'unsupported')
    } else {
      throw new AcpContentError(`unsupported: ACP prompt content type "${String(block.type)}"`, 'unsupported')
    }
  }
  return images
}

async function uploadPromptImages(images, { threadId, uploadAttachment, signal }) {
  if (!images.length) return []
  if (typeof uploadAttachment !== 'function') throw new AcpContentError('no attachment uploader is configured', 'invalid')
  const attachmentIds = []
  for (let i = 0; i < images.length; i++) {
    signal?.throwIfAborted()
    const img = images[i]
    const ext = img.mediaType.split('/')[1] || 'png'
    const uploaded = await uploadAttachment({
      name: img.name || `acp-image-${i + 1}.${ext}`,
      mimeType: img.mediaType,
      dataBase64: img.dataBase64,
      threadId,
    }, signal)
    const id = uploaded?.attachment?.id ?? uploaded?.id
    if (typeof id !== 'string' || !id) throw new AcpContentError('attachment upload did not return an attachment id', 'internal')
    attachmentIds.push(id)
  }
  signal?.throwIfAborted()
  return attachmentIds
}

export async function fromAcpContent(promptBlocks, { threadId, imageEnabled = false, uploadAttachment, signal } = {}) {
  if (!Array.isArray(promptBlocks)) throw new AcpContentError('prompt must be an array of ACP content blocks', 'invalid')
  const images = collectValidatedImages(promptBlocks, imageEnabled)
  const attachmentIds = await uploadPromptImages(images, { threadId, uploadAttachment, signal })
  let imgIdx = 0
  const prompt = promptBlocks.map((b) => (
    b.type === 'text' ? b.text : b.type === 'resource_link' ? resourceLinkText(b) : b.type === 'image' ? `[attachment:${attachmentIds[imgIdx++]}]` : ''
  )).join('')
  if (!prompt.trim() && attachmentIds.length === 0) throw new AcpContentError('empty prompt', 'invalid')
  return { prompt, attachmentIds }
}

export const admitAcpPrompt = fromAcpContent

export function toAcpContent(block) {
  if (typeof block === 'string') return block.length === 0 ? undefined : { type: 'text', text: block }
  if (!block || typeof block !== 'object') return undefined
  if (block.type === 'text' && typeof block.text === 'string') {
    return block.text.length === 0 ? undefined : { type: 'text', text: block.text }
  }
  if (block.type === 'image' && typeof block.data === 'string' && imageMediaType(block.mimeType)) {
    return { type: 'image', data: block.data, mimeType: block.mimeType }
  }
  return typeof block.text === 'string' && block.text.length > 0 ? { type: 'text', text: block.text } : undefined
}

export async function assistantBlockToAcp(block) {
  return toAcpContent(block)
}
