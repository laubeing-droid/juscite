export async function processImageWithOcr(path, client, options) {
  try {
    if (typeof client.recognize === 'function') return await client.recognize(path, { timeoutMs: options.ocrParserOptions?.timeoutMs })
    // Preserve the upstream inference-client contract for its original tests and existing callers.
    const result = await client.recognizeImage(path, options.ocrParserOptions)
    return { ocrStatus: 'completed', contentBlocks: [{ content: result.text }], ...(result.positionedLines ? { positionedLines: result.positionedLines } : {}) }
  }
  catch (error) { return { ocrStatus: 'failed', ocrError: error.message === 'OCR_TIMEOUT' ? 'OCR_TIMEOUT' : 'OCR_FAILED', contentBlocks: [] } }
}
