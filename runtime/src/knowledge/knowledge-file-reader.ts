/**
 * Model-consumable text reading from managed KB files (port of the original
 * knowledge-file-reader.js): binary office/PDF/image formats go through the
 * extraction pipeline; pathological minified lines are split so line-based
 * paging also bounds bytes.
 */
import type { FileKnowledgeStore } from './knowledge-store.js';

/** Same extracted-document shape the original carried (regex form). */
const EXTRACTED_DOCUMENT_RE = /\.(?:pdf|docx?|pptx?|xlsx?|png|jpe?g|webp|bmp|tiff?)$/i;

export interface ReadKnowledgeFileResult {
  path: string;
  content: string;
  encoding: 'utf8';
  extractionMethod: 'document-text' | 'utf8-read';
}

export async function readKnowledgeFileText(store: FileKnowledgeStore, filePath: string): Promise<ReadKnowledgeFileResult> {
  if (EXTRACTED_DOCUMENT_RE.test(filePath)) {
    const extracted = await store.extractText(filePath);
    const content = extracted.text ?? '';
    if (!content.trim()) {
      throw new Error(`no extractable text found in ${filePath}`);
    }
    return { path: extracted.path, content, encoding: 'utf8', extractionMethod: 'document-text' };
  }
  const result = await store.readFile(filePath, 'utf8');
  if (result.encoding !== 'utf8') {
    throw new Error(`expected UTF-8 text for ${filePath}, received ${result.encoding}`);
  }
  return { path: result.path, content: result.content, encoding: 'utf8', extractionMethod: 'utf8-read' };
}

const MODEL_LINE_MAX_CHARS = 240;

export function modelKnowledgeTextLines(content: string): string[] {
  return content.split('\n').flatMap((line) => {
    if (line.length <= MODEL_LINE_MAX_CHARS) return [line];
    const chunks: string[] = [];
    for (let offset = 0; offset < line.length; offset += MODEL_LINE_MAX_CHARS) {
      chunks.push(line.slice(offset, offset + MODEL_LINE_MAX_CHARS));
    }
    return chunks;
  });
}
