/**
 * Pluggable text-chunking strategies — OpenContracts 机械移植。
 *
 * 来源仓库与版本：OpenContracts（20261206_克隆，MIT）
 * 原文件路径：opencontractserver/pipeline/parsers/text_chunkers.py
 * 改了什么（类型擦除范围）：
 *   - ParagraphChunker / SlidingWindowChunker / _split_long_span 逐函数对译（ESM）。
 *   - SentenceChunker 的 spaCy 后端换 Intl.Segmenter（granularity:'sentence'）。
 *     语义差异（与 spaCy 不一致处，调用方须知）：
 *     (1) spaCy 基于模型句法切分（缩写/引号内的句界处理更强），Intl.Segmenter 基于内建
 *         规则表，个别缩写（"Mr." 等）可能被误断句；
 *     (2) spaCy 的 sent.start_char/end_char 以 Unicode 码点计，Intl.Segmenter 给出的
 *         index 与本实现偏移一样以 JS UTF-16 码元计（见下方偏移口径声明）。
 *   - 注册器机制（register_chunker/get_chunker registry）对译保留。
 *
 * 偏移口径（显式映射声明）：源码 Python str 偏移以 Unicode 码点计；本实现所有
 * TextChunk 的 start/end 均以 JS 字符串的 UTF-16 码元计（与 text.slice、JS 各处
 * 索引一致）。对 BMP 外字符（如部分古字、emoji），同一文本的码点偏移与 UTF-16
 * 码元偏移数值不同——调用方在 JS 内使用这些偏移即自洽；若需与源码点口径互换，
 * 须先经 `codepointIndexToUtf16` 显式映射，不做隐式假定。
 */

import { DEFAULT_SLIDING_WINDOW_SIZE, DEFAULT_SLIDING_WINDOW_OVERLAP, MAX_WORD_BOUNDARY_SCAN_CHARS } from './shared.mjs'

/** Annotation labels used by the built-in strategies（原样）. */
export const SENTENCE_CHUNK_LABEL = 'SENTENCE'
export const PARAGRAPH_CHUNK_LABEL = 'PARAGRAPH'
export const SLIDING_WINDOW_CHUNK_LABEL = 'WINDOW'

// 常量默认值取自 shared.mjs（原 opencontractserver/constants/document_processing.py 值）

/** 把 Unicode 码点偏移映射为 JS UTF-16 码元偏移（显式映射函数，供跨口径调用方用）. */
export function codepointIndexToUtf16(text, codepointIndex) {
  let utf16Index = 0
  let remaining = codepointIndex
  while (remaining > 0 && utf16Index < text.length) {
    const codePoint = text.codePointAt(utf16Index)
    const width = codePoint > 0xffff ? 2 : 1
    utf16Index += width
    remaining -= 1
  }
  return utf16Index
}

/** A single chunk of document text with its character offsets and label. */
export class TextChunk {
  constructor(start, end, text, label) {
    this.start = start
    this.end = end
    this.text = text
    this.label = label
  }
}

const CHUNKER_REGISTRY = new Map()

/** Instantiate a chunker from a name or a {name, ...kwargs} mapping.（对译 get_chunker） */
export function getChunker(spec) {
  let name
  let kwargs
  if (typeof spec === 'string') {
    name = spec
    kwargs = {}
  } else if (spec !== null && typeof spec === 'object') {
    name = spec.name
    if (name === undefined) throw new Error("Chunker spec dict must contain a 'name' key")
    kwargs = { ...spec }
    delete kwargs.name
  } else {
    throw new Error(`Chunker spec must be a str or a mapping with 'name', got ${typeof spec}`)
  }
  const factory = CHUNKER_REGISTRY.get(name)
  if (factory === undefined) {
    throw new Error(`Unknown chunker '${name}'. Available: ${[...CHUNKER_REGISTRY.keys()].sort().join(', ')}`)
  }
  return factory(kwargs)
}

/**
 * Sentence-level chunker backed by Intl.Segmenter（源为 spaCy；差异见文件头）.
 * Preserves the trim/whitespace-skip behaviour so spans stay aligned with the
 * paragraph chunker's hygiene rules.
 */
CHUNKER_REGISTRY.set('sentence', ({ } = {}) => ({
  name: 'sentence',
  label: SENTENCE_CHUNK_LABEL,
  * chunk(text) {
    if (!text) return
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' })
    for (const segment of segmenter.segment(text)) {
      const sentenceText = segment.segment
      // Skip whitespace-only sentences from segmentation.
      if (!sentenceText.trim()) continue
      // Trim leading/trailing whitespace for span hygiene, matching
      // ParagraphChunker behaviour so downstream annotation offsets align.
      const startChar = segment.index + (sentenceText.length - sentenceText.replace(/^\s+/, '').length)
      const endChar = segment.index + sentenceText.length - (sentenceText.length - sentenceText.replace(/\s+$/, '').length)
      const trimmed = text.slice(startChar, endChar)
      if (!trimmed) continue
      yield new TextChunk(startChar, endChar, trimmed, SENTENCE_CHUNK_LABEL)
    }
  },
}))

// Pre-compiled pattern for paragraph chunking. A paragraph boundary is one
// or more blank lines (optionally containing whitespace). Matching the
// separator rather than splitting lets us keep accurate character offsets
// even when the separator width varies.
const PARAGRAPH_SEPARATOR_RE = /\n[ \t]*(?:\n[ \t]*)+/g

// Targeted allowlist of format characters (Unicode category Cf) — NOT
// the whole General Punctuation block. Typographic characters with
// content meaning (en dash, em dash, thin space, …) must not be
// stripped. A paragraph composed only of these characters has no
// embeddable content and must be dropped — otherwise the embedding
// service tokenises it down to an empty input and computes
// mean-of-empty, which returns NaN and aborts ingest.
const INVISIBLE_CHARS_RE = /[\u00ad\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g

/**
 * Paragraph-level chunker that splits on blank-line boundaries.（对译原样）
 * Parameters: min_chars（默认 1）、max_chars（超长段落按空白再切，无 overlap）.
 */
CHUNKER_REGISTRY.set('paragraph', ({ minChars = 1, maxChars = null } = {}) => {
  if (minChars < 0) throw new Error(`min_chars must be >= 0, got ${minChars}`)
  if (maxChars !== null && maxChars <= 0) throw new Error(`max_chars must be > 0 when set, got ${maxChars}`)
  return {
    name: 'paragraph',
    label: PARAGRAPH_CHUNK_LABEL,
    * chunk(text) {
      if (!text) return

      // Walk the separator matches so we can reconstruct each paragraph's
      // span from the offsets between separators.
      PARAGRAPH_SEPARATOR_RE.lastIndex = 0
      let cursor = 0
      const rawSpans = []
      for (const match of text.matchAll(PARAGRAPH_SEPARATOR_RE)) {
        const [sepStart, sepEnd] = match.index !== undefined ? [match.index, match.index + match[0].length] : [0, 0]
        if (sepStart > cursor) rawSpans.push([cursor, sepStart])
        cursor = sepEnd
      }
      if (cursor < text.length) rawSpans.push([cursor, text.length])

      for (const [start, end] of rawSpans) {
        const paragraph = text.slice(start, end)
        // Trim surrounding whitespace on a per-paragraph basis so we do
        // not count leading/trailing newlines toward min_chars.
        const trimmedStart = start + (paragraph.length - paragraph.replace(/^\s+/, '').length)
        const trimmedEnd = end - (paragraph.length - paragraph.replace(/\s+$/, '').length)
        if (trimmedEnd <= trimmedStart) continue
        const trimmedText = text.slice(trimmedStart, trimmedEnd)
        // Drop invisible-only paragraphs (zero-width spaces, BOM, etc.).
        const stripped = trimmedText.replace(INVISIBLE_CHARS_RE, '').trim()
        if (stripped.length < minChars) continue

        if (maxChars === null || trimmedText.length <= maxChars) {
          yield new TextChunk(trimmedStart, trimmedEnd, trimmedText, PARAGRAPH_CHUNK_LABEL)
          continue
        }

        // Paragraph is longer than max_chars: split at whitespace to keep
        // tokens intact. Sub-chunks inherit the paragraph label.
        yield* splitLongSpan({
          text,
          start: trimmedStart,
          end: trimmedEnd,
          windowSize: maxChars,
          overlap: 0,
          label: PARAGRAPH_CHUNK_LABEL,
          respectWordBoundaries: true,
        })
      }
    },
  }
})

/**
 * Fixed-width sliding-window chunker with configurable overlap.（对译原样）
 * Parameters: windowSize（默认 1000）、overlap（默认 200，必须 < windowSize）、
 * respectWordBoundaries（默认 true：向前吸附到下一个空白）.
 */
CHUNKER_REGISTRY.set('sliding_window', ({
  windowSize = DEFAULT_SLIDING_WINDOW_SIZE,
  overlap = DEFAULT_SLIDING_WINDOW_OVERLAP,
  respectWordBoundaries = true,
} = {}) => {
  if (windowSize <= 0) throw new Error(`window_size must be > 0, got ${windowSize}`)
  if (overlap < 0) throw new Error(`overlap must be >= 0, got ${overlap}`)
  if (overlap >= windowSize) {
    throw new Error(`overlap (${overlap}) must be < window_size (${windowSize}) to avoid infinite loops`)
  }
  return {
    name: 'sliding_window',
    label: SLIDING_WINDOW_CHUNK_LABEL,
    * chunk(text) {
      if (!text) return
      yield* splitLongSpan({
        text,
        start: 0,
        end: text.length,
        windowSize,
        overlap,
        label: SLIDING_WINDOW_CHUNK_LABEL,
        respectWordBoundaries,
      })
    },
  }
})

/**
 * Emit sliding-window chunks covering text[start:end].（对译 `_split_long_span` 原样）
 * Shared by the sliding-window chunker and paragraph oversize fallback.
 */
function* splitLongSpan({ text, start, end, windowSize, overlap, label, respectWordBoundaries }) {
  if (windowSize <= overlap) {
    throw new Error(`window_size (${windowSize}) must exceed overlap (${overlap})`)
  }

  let cursor = start
  while (cursor < end) {
    let windowEnd = Math.min(cursor + windowSize, end)

    if (respectWordBoundaries && windowEnd < end) {
      // Walk forward to the next whitespace so we don't cut a word.
      // Cap the scan so a pathological no-whitespace input can't turn
      // this into O(n²) over the span.
      let extended = windowEnd
      const scanLimit = Math.min(end, windowEnd + MAX_WORD_BOUNDARY_SCAN_CHARS)
      while (extended < scanLimit && !/\s/.test(text[extended])) extended += 1
      windowEnd = extended
    }

    // Trim trailing whitespace on the emitted chunk for cleaner spans.
    let trimmedEnd = windowEnd
    while (trimmedEnd > cursor && /\s/.test(text[trimmedEnd - 1])) trimmedEnd -= 1
    // And trim leading whitespace so overlap-introduced leading whitespace
    // doesn't shift offsets inside the chunk.
    let trimmedStart = cursor
    while (trimmedStart < trimmedEnd && /\s/.test(text[trimmedStart])) trimmedStart += 1

    if (trimmedEnd > trimmedStart) {
      yield new TextChunk(trimmedStart, trimmedEnd, text.slice(trimmedStart, trimmedEnd), label)
    }

    if (windowEnd >= end) break
    // Advance from the snapped window end so word-boundary extension does not
    // silently grow the overlap between neighbouring chunks. max() guards the
    // pathological huge-word case: still make at least one char of progress.
    cursor = Math.max(cursor + 1, windowEnd - overlap)
  }
}
