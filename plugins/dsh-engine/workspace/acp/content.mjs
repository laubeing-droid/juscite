/**
 * Adapted from @deepseek-ai/dsh-acp 0.2.2-rc.5 (MIT, Copyright (c) 2026 DeepSeek)
 * Original path: src/content.ts
 * Changes: stripped Cordis/dsh-attachment/dsh-llm type dependencies; replaced attachment
 * store calls with runtime HTTP `POST /v1/attachments` so images never ride inline base64
 * inside turn prompts; named errors for unsupported audio/embedded-resource/MCP mount blocks.
 */

import { Buffer } from 'node:buffer'

/** Raster formats shared by ACP image blocks and the core attachment vocabulary. */
export const IMAGE_MEDIA_TYPES = Object.freeze([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
])

/** Canonical RFC 4648 base64, excluding whitespace and URL-safe aliases. */
const CANONICAL_BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/

/** Error with a stable ACP request-failure category and no raw binary payload. */
export class AcpContentError extends Error {
  /**
   * @param {string} message - safe protocol-facing detail without inline binary data.
   * @param {'invalid' | 'internal' | 'unsupported'} [kind] - request-failure category.
   * @param {ErrorOptions} [options] - optional causal chain for diagnostics.
   */
  constructor(message, kind = 'invalid', options = undefined) {
    super(message, options)
    this.name = 'AcpContentError'
    this.kind = kind
  }
}

/** Narrow a wire MIME string to the durable raster vocabulary. */
export function imageMediaType(value) {
  return IMAGE_MEDIA_TYPES.includes(value) ? value : undefined
}

/** Strictly decode one ACP inline image without accepting base64 aliases. */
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

/** Render one baseline resource link into text vocabulary. */
function resourceLinkText(block) {
  return `\n[resource_link name=${JSON.stringify(block.name ?? '')} uri=${JSON.stringify(block.uri ?? '')}]\n`
}

/**
 * Determine whether initialization may truthfully advertise inline image prompts.
 * Unknown attachment support or capability is negative (fail-closed).
 */
export async function supportsAcpImagePrompts(runtimeClient) {
  if (!runtimeClient || typeof runtimeClient.checkImageSupport !== 'function') return false
  try {
    return (await runtimeClient.checkImageSupport()) === true
  } catch {
    return false
  }
}

/**
 * Admit an ACP prompt block list into a plain runtime turn payload (`prompt` + `attachmentIds`).
 * Images are ALWAYS uploaded via `uploadAttachment` (`POST /v1/attachments`) so raw base64 is
 * NEVER stuffed into the prompt text. Audio, embedded resources, and unadapted MCP mounts fail
 * with a named `AcpContentError('...', 'unsupported')`.
 */
export async function fromAcpContent(promptBlocks, {
  threadId,
  imageEnabled = false,
  uploadAttachment,
  signal,
} = {}) {
  if (!Array.isArray(promptBlocks)) {
    throw new AcpContentError('prompt must be an array of ACP content blocks', 'invalid')
  }
  const images = []
  for (const block of promptBlocks) {
    if (!block || typeof block !== 'object') {
      throw new AcpContentError('invalid ACP prompt content block', 'invalid')
    }
    switch (block.type) {
      case 'text':
        if (typeof block.text !== 'string') {
          throw new AcpContentError('text block requires string text', 'invalid')
        }
        break
      case 'resource_link':
        break
      case 'image':
        if (!imageEnabled) {
          throw new AcpContentError('inline image prompts were not advertised by this connection', 'invalid')
        }
        images.push({
          ...decodeImage(block),
          name: typeof block.name === 'string' && block.name.trim() ? block.name.trim() : undefined,
        })
        break
      case 'audio':
        throw new AcpContentError('unsupported: audio prompt content is not supported', 'unsupported')
      case 'resource':
        throw new AcpContentError('unsupported: embedded resource prompt content is not supported', 'unsupported')
      case 'mcp_mount':
      case 'mcp_resource':
        throw new AcpContentError(`unsupported: MCP mount block "${block.type}" is not adapted`, 'unsupported')
      default:
        throw new AcpContentError(`unsupported: ACP prompt content type "${String(block.type)}"`, 'unsupported')
    }
  }

  const attachmentIds = []
  if (images.length > 0) {
    if (typeof uploadAttachment !== 'function') {
      throw new AcpContentError('no attachment uploader is configured', 'invalid')
    }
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
      if (typeof id !== 'string' || !id) {
        throw new AcpContentError('attachment upload did not return an attachment id', 'internal')
      }
      attachmentIds.push(id)
    }
    signal?.throwIfAborted()
  }

  const textParts = []
  let imgIdx = 0
  for (const block of promptBlocks) {
    if (block.type === 'text') {
      textParts.push(block.text)
    } else if (block.type === 'resource_link') {
      textParts.push(resourceLinkText(block))
    } else if (block.type === 'image') {
      const id = attachmentIds[imgIdx++]
      textParts.push(`[attachment:${id}]`)
    }
  }
  const prompt = textParts.join('')
  if (!prompt.trim() && attachmentIds.length === 0) {
    throw new AcpContentError('empty prompt', 'invalid')
  }
  return { prompt, attachmentIds }
}

/** Alias preserving dsh-acp content admission name. */
export const admitAcpPrompt = fromAcpContent

/**
 * Translate one committed runtime block/item payload to ACP wire content.
 * Unsupported output blocks stay off the automation wire.
 */
export function toAcpContent(block) {
  if (typeof block === 'string') {
    return block.length === 0 ? undefined : { type: 'text', text: block }
  }
  if (!block || typeof block !== 'object') return undefined
  if (block.type === 'text' && typeof block.text === 'string') {
    return block.text.length === 0 ? undefined : { type: 'text', text: block.text }
  }
  if (block.type === 'image' && typeof block.data === 'string' && imageMediaType(block.mimeType)) {
    return { type: 'image', data: block.data, mimeType: block.mimeType }
  }
  if (typeof block.text === 'string' && block.text.length > 0) {
    return { type: 'text', text: block.text }
  }
  return undefined
}

/** Alias preserving dsh-acp assistant block conversion name. */
export async function assistantBlockToAcp(block) {
  return toAcpContent(block)
}
