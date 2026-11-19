/**
 * Plain-text extraction from common binary document formats (port of the
 * original text-extractor.js, adapted to this runtime's dependency set):
 *  - pptx: raw ZIP reader + slide/note XML text (original technique, no deps);
 *  - docx: same ZIP reader over word/document.xml (replaces the optional
 *    mammoth path; paragraph breaks at </w:p>, runs concatenated);
 *  - xlsx: ZIP XML workbook/sharedStrings/sheet cell reader (replaces the
 *    optional `xlsx` package with the same header:1 row shape);
 *  - pdf: optional pdf-parse when the package is installed, else the OCR chain;
 *  - images / legacy .doc/.ppt: OCR / textutil chain (fail-soft to '').
 * Extraction failures are treated as unindexable content ({text:''}).
 */
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';

const execFileAsync = promisify(execFile);
const MIN_TEXT_BEFORE_OCR = 40;
const OCR_OUTPUT_BUFFER_BYTES = 64 * 1024 * 1024;
const OCR_TIMEOUT_MS = 120_000;

export const EXTRACTABLE_EXTENSIONS = new Set([
  '.pdf', '.docx', '.doc', '.pptx', '.ppt', '.xlsx', '.xls',
  '.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tiff', '.tif',
]);

export interface ExtractedDocument {
  text: string;
  html?: string;
}

export async function extractDocumentText(filePath: string): Promise<ExtractedDocument> {
  const extension = filePath.slice(filePath.lastIndexOf('.')).toLowerCase();
  try {
    if (extension === '.pdf') {
      const text = await extractPdfText(filePath);
      return { text };
    }
    if (extension === '.docx' || extension === '.doc') {
      const text = await extractDocxText(filePath);
      const html = extension === '.docx' ? await extractDocxHtml(filePath).catch(() => undefined) : undefined;
      return { text, html };
    }
    if (extension === '.pptx') {
      const text = await extractPptxText(filePath);
      return { text };
    }
    if (extension === '.ppt') {
      const text = await extractTextutilText(filePath);
      return { text };
    }
    if (extension === '.xlsx' || extension === '.xls') {
      const text = await extractXlsxText(filePath);
      return { text };
    }
    if (isOcrImageExtension(extension)) {
      const text = await extractOcrText(filePath);
      return { text };
    }
  } catch {
    // Extraction failures are treated as unindexable content.
  }
  return { text: '' };
}

async function extractPdfText(filePath: string): Promise<string> {
  ensurePdfDomGeometry();
  const buffer = await readFile(filePath);
  try {
    const pdfParse = await import('pdf-parse' as string) as unknown as { PDFParse?: new (opts: { data: Buffer }) => { getText(): Promise<{ text: string }>; destroy(): Promise<void> } };
    const PDFParse = pdfParse.PDFParse;
    if (PDFParse) {
      const parser = new PDFParse({ data: buffer });
      try {
        const result = await parser.getText();
        const text = normalizeExtractedText(result.text);
        if (isUsableExtractedText(text)) return text;
        const ocrText = await extractOcrText(filePath);
        return isUsableExtractedText(ocrText) ? ocrText : text;
      } finally {
        await parser.destroy();
      }
    }
  } catch {
    // pdf-parse not installed - fall through to the OCR chain.
  }
  return extractOcrText(filePath);
}

/** Length alone is not enough for PDF extraction: broken font maps often yield
 * hundreds of punctuation marks, page numbers and private-use glyphs. */
export function isUsableExtractedText(text: string): boolean {
  const compact = text.replace(/\s+/g, '');
  if (compact.length < MIN_TEXT_BEFORE_OCR) return false;
  const privateOrReplacement = compact.match(/[\uE000-\uF8FF\uFFFD]/g)?.length ?? 0;
  if (privateOrReplacement > Math.max(2, compact.length * 0.02)) return false;
  const semantic = compact.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  if (semantic < 20 || semantic / compact.length < 0.35) return false;
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  if (lines.length >= 4) {
    const informativeLines = lines.filter((line) => ((line.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 2)).length;
    if (informativeLines / lines.length < 0.5) return false;
  }
  return true;
}

async function extractDocxText(filePath: string): Promise<string> {
  if (filePath.toLowerCase().endsWith('.doc')) {
    const converted = await extractTextutilText(filePath);
    if (converted) return converted;
  }
  const buffer = await readFile(filePath);
  const text = extractWordprocessingText(buffer);
  return normalizeExtractedText(text);
}

/** word/document.xml -> paragraphs (one per <w:p>), runs concatenated. */
function extractWordprocessingText(buffer: Buffer): string {
  const entries = readZipEntries(buffer);
  const document = entries.find((entry) => entry.name === 'word/document.xml')
    ?? entries.find((entry) => /^word\/document\d*\.xml$/i.test(entry.name));
  if (!document) return '';
  const xml = document.data.toString('utf8');
  const paragraphs: string[] = [];
  const paragraphRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>|<w:p\b[^>]*\/>/g;
  let match: RegExpExecArray | null;
  while ((match = paragraphRe.exec(xml)) !== null) {
    const body = match[1] ?? '';
    const runs: string[] = [];
    const textRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
    let textMatch: RegExpExecArray | null;
    while ((textMatch = textRe.exec(body)) !== null) runs.push(decodeXmlText(textMatch[1] ?? ''));
    const line = runs.join('').trim();
    if (line) paragraphs.push(line);
  }
  return paragraphs.join('\n');
}

export async function extractDocxHtml(filePath: string): Promise<string> {
  // Optional rich-HTML face (original: mammoth convertToHtml). When the
  // package is absent the endpoint answers html:undefined - the plain text
  // face above is the contract carrier.
  try {
    const mammothModule = (await import('mammoth' as string)) as { default?: { convertToHtml(opts: { buffer: Buffer }, cfg?: unknown): Promise<{ value: string }> } };
    const mammoth = mammothModule.default;
    if (!mammoth) return '';
    const buffer = await readFile(filePath);
    const result = await mammoth.convertToHtml({ buffer }, {
      styleMap: [
        "p[style-name='Title'] => h1:fresh",
        "p[style-name='Subtitle'] => h2:fresh",
        "p[style-name='Heading 1'] => h1:fresh",
        "p[style-name='Heading 2'] => h2:fresh",
        "p[style-name='Heading 3'] => h3:fresh",
        "p[style-name='Heading 4'] => h4:fresh",
        "r[style-name='Strong'] => strong",
        "r[style-name='Emphasis'] => em",
      ],
    });
    return result.value || '';
  } catch {
    return '';
  }
}

async function extractPptxText(filePath: string): Promise<string> {
  const buffer = await readFile(filePath);
  const entries = readZipEntries(buffer);
  const slideEntries = entries
    .filter((entry) => /^ppt\/slides\/slide\d+\.xml$/i.test(entry.name))
    .sort((a, b) => naturalNameCompare(a.name, b.name));
  const noteEntries = entries
    .filter((entry) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/i.test(entry.name))
    .sort((a, b) => naturalNameCompare(a.name, b.name));
  const lines: string[] = [];
  for (const entry of [...slideEntries, ...noteEntries]) {
    const text = extractOfficeXmlText(entry.data.toString('utf8'));
    if (text) lines.push(text);
  }
  return normalizeExtractedText(lines.join('\n\n'));
}

/** xlsx/xls -> one line per non-empty row (header:1 row shape of the original
 * sheet_to_json call). Legacy .xls (OLE compound) is not a ZIP: fail-soft ''. */
async function extractXlsxText(filePath: string): Promise<string> {
  const buffer = await readFile(filePath);
  const entries = readZipEntries(buffer);
  if (entries.length === 0) return '';
  const sharedStrings = parseSharedStrings(entries);
  const workbookEntry = entries.find((entry) => entry.name === 'xl/workbook.xml');
  if (!workbookEntry) return '';
  const workbookXml = workbookEntry.data.toString('utf8');
  const relsEntry = entries.find((entry) => entry.name === 'xl/_rels/workbook.xml.rels');
  const relTargets = new Map<string, string>();
  if (relsEntry) {
    const relsXml = relsEntry.data.toString('utf8');
    for (const match of relsXml.matchAll(/<Relationship\b[^>]*\bId="([^"]+)"[^>]*\bTarget="([^"]+)"[^>]*\/?>/g)) {
      const target = match[2]!.replace(/^\/?xl\//, '').replace(/^\//, '');
      relTargets.set(match[1]!, target.startsWith('xl/') ? target.slice(3) : target);
    }
  }
  const lines: string[] = [];
  const sheetMatches = [...workbookXml.matchAll(/<sheet\b[^>]*\br:id="([^"]+)"[^>]*\/?>/g)];
  const sheetNames = [...workbookXml.matchAll(/<sheet\b[^>]*\bname="([^"]*)"[^>]*\/?>/g)].map((m) => m[1] ?? '');
  for (let index = 0; index < sheetMatches.length; index++) {
    const relId = sheetMatches[index]![1]!;
    const target = relTargets.get(relId);
    const sheetEntry = target
      ? entries.find((entry) => entry.name === `xl/${target}` || entry.name === target)
      : entries.find((entry) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(entry.name));
    if (!sheetEntry) continue;
    const rows = parseSheetRows(sheetEntry.data.toString('utf8'), sharedStrings);
    for (const row of rows) {
      const cells = row.filter((cell) => cell !== undefined && cell !== null && String(cell).length > 0);
      if (cells.length > 0) lines.push(cells.join(' '));
    }
    void sheetNames;
  }
  return normalizeExtractedText(lines.join('\n'));
}

function parseSharedStrings(entries: ZipEntry[]): string[] {
  const entry = entries.find((e) => e.name === 'xl/sharedStrings.xml');
  if (!entry) return [];
  const xml = entry.data.toString('utf8');
  const strings: string[] = [];
  for (const si of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
    const body = si[1] ?? '';
    const parts: string[] = [];
    for (const t of body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) parts.push(decodeXmlText(t[1] ?? ''));
    strings.push(parts.join(''));
  }
  return strings;
}

function parseSheetRows(xml: string, sharedStrings: string[]): (string | number)[][] {
  const rows: (string | number)[][] = [];
  for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const rowXml = rowMatch[1] ?? '';
    const cells: (string | number)[] = [];
    let expectedColumn = 0;
    for (const cellMatch of rowXml.matchAll(/<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cellMatch[1] ?? '';
      const body = cellMatch[2] ?? '';
      const refMatch = /\br="([A-Z]+)\d+"/.exec(attrs);
      const column = refMatch ? columnLettersToIndex(refMatch[1]!) : expectedColumn;
      expectedColumn = column + 1;
      const type = /\bt="(\w+)"/.exec(attrs)?.[1];
      let value: string | number | undefined;
      if (type === 's') {
        const idx = Number.parseInt(/<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? '', 10);
        value = Number.isFinite(idx) ? sharedStrings[idx] : undefined;
      } else if (type === 'inlineStr') {
        const parts: string[] = [];
        for (const t of body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) parts.push(decodeXmlText(t[1] ?? ''));
        value = parts.join('');
      } else {
        const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
        if (raw === undefined) value = undefined;
        else if (type === 'b') value = raw === '1' ? 'TRUE' : 'FALSE';
        else if (type === 'str') value = decodeXmlText(raw);
        else {
          const num = Number(raw);
          value = Number.isFinite(num) && raw.trim() !== '' ? num : decodeXmlText(raw);
        }
      }
      if (value !== undefined && value !== null && String(value).length > 0) cells[column] = value;
    }
    // dense row: fill gaps so column alignment survives empty leading cells
    const dense: (string | number)[] = [];
    for (let i = 0; i < cells.length; i++) dense.push(cells[i] ?? '');
    while (dense.length > 0 && dense.at(-1) === '') dense.pop();
    rows.push(dense);
  }
  return rows;
}

function columnLettersToIndex(letters: string): number {
  let index = 0;
  for (const ch of letters) index = index * 26 + (ch.charCodeAt(0) - 64);
  return Math.max(0, index - 1);
}

async function extractTextutilText(filePath: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('textutil', ['-convert', 'txt', '-stdout', filePath], {
      maxBuffer: OCR_OUTPUT_BUFFER_BYTES,
      windowsHide: true,
    });
    return normalizeExtractedText(stdout);
  } catch {
    return '';
  }
}

// ── ZIP reading (original readZipEntries, module-local) ──────────

interface ZipEntry {
  name: string;
  data: Buffer;
}

function readZipEntries(buffer: Buffer): ZipEntry[] {
  const eocdOffset = findEndOfCentralDirectory(buffer);
  if (eocdOffset < 0) return [];
  const entryCount = buffer.readUInt16LE(eocdOffset + 10);
  let offset = buffer.readUInt32LE(eocdOffset + 16);
  const entries: ZipEntry[] = [];
  for (let i = 0; i < entryCount; i += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const fileNameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const nameStart = offset + 46;
    const name = buffer.subarray(nameStart, nameStart + fileNameLength).toString('utf8');
    const data = readZipEntryData(buffer, localHeaderOffset, compressedSize, method);
    if (data) entries.push({ name, data });
    offset = nameStart + fileNameLength + extraLength + commentLength;
  }
  return entries;
}

function readZipEntryData(buffer: Buffer, localHeaderOffset: number, compressedSize: number, method: number): Buffer | null {
  if (localHeaderOffset + 30 > buffer.length || buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) return null;
  const fileNameLength = buffer.readUInt16LE(localHeaderOffset + 26);
  const extraLength = buffer.readUInt16LE(localHeaderOffset + 28);
  const dataStart = localHeaderOffset + 30 + fileNameLength + extraLength;
  const dataEnd = dataStart + compressedSize;
  if (dataEnd > buffer.length) return null;
  const compressed = buffer.subarray(dataStart, dataEnd);
  if (method === 0) return Buffer.from(compressed);
  if (method === 8) return inflateRawSync(compressed);
  return null;
}

function findEndOfCentralDirectory(buffer: Buffer): number {
  const minOffset = Math.max(0, buffer.length - 65557);
  for (let offset = buffer.length - 22; offset >= minOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  return -1;
}

function extractOfficeXmlText(xml: string): string {
  const values: string[] = [];
  const textRegex = /<(?:a:)?t\b[^>]*>([\s\S]*?)<\/(?:a:)?t>/g;
  for (const match of xml.matchAll(textRegex)) {
    const value = decodeXmlText(match[1] ?? '').trim();
    if (value) values.push(value);
  }
  return values.join('\n');
}

function decodeXmlText(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function naturalNameCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

// ── OCR chain (best-effort, fail-soft) ──────────

async function extractOcrText(filePath: string): Promise<string> {
  const paddleText = await extractWithJusciteOcrAgent(filePath);
  if (paddleText) return paddleText;
  const nativeText = await extractWithTesseract(filePath);
  if (nativeText) return nativeText;
  const script = String.raw`
import json
import os
import sys

path = sys.argv[1]
lang = os.environ.get("JUSCITE_OCR_LANG", "chi_sim+eng")
texts = []

def ocr_image(image):
    import pytesseract
    try:
        return pytesseract.image_to_string(image, lang=lang)
    except Exception:
        return pytesseract.image_to_string(image, lang="eng")

try:
    suffix = os.path.splitext(path)[1].lower()
    if suffix == ".pdf":
        import pypdfium2 as pdfium
        doc = pdfium.PdfDocument(path)
        try:
            for page in doc:
                try:
                    from PIL import Image
                    image = page.render(scale=2).to_pil()
                    text = ocr_image(image)
                finally:
                    image = None
                if text.strip():
                    texts.append(text)
        finally:
            doc.close()
    else:
        from PIL import Image
        with Image.open(path) as image:
            texts.append(ocr_image(image))
    print(json.dumps({"ok": True, "text": "\n\n".join(texts)}, ensure_ascii=False))
except Exception as exc:
    print(json.dumps({"ok": False, "error": str(exc)}))
`;
  try {
    const { stdout } = await execFileAsync(process.env.PYTHON || process.env.PYTHON3 || 'python3', ['-I', '-c', script, filePath], {
      maxBuffer: OCR_OUTPUT_BUFFER_BYTES,
      timeout: OCR_TIMEOUT_MS,
      windowsHide: true,
    });
    const parsed = JSON.parse(stdout.trim() || '{}') as { ok?: boolean; text?: string };
    return parsed.ok && parsed.text ? normalizeExtractedText(parsed.text) : '';
  } catch {
    return '';
  }
}

async function extractWithJusciteOcrAgent(filePath: string): Promise<string> {
  const agentPath = process.env.JUSCITE_OCR_AGENT_PATH?.trim();
  if (!agentPath) return '';
  const pythonCandidates = [
    process.env.JUSCITE_OCR_PYTHON,
    process.env.JUSCITE_PYTHON,
    process.env.PYTHON,
    process.env.PYTHON3,
    'python3',
  ].filter((candidate, index, all) => Boolean(candidate?.trim()) && all.indexOf(candidate) === index);
  for (const python of pythonCandidates) {
    try {
      const { stdout } = await execFileAsync(python!, [agentPath, 'scan', filePath, 'fast_local_ocr'], {
        maxBuffer: OCR_OUTPUT_BUFFER_BYTES,
        timeout: OCR_TIMEOUT_MS,
        env: process.env,
        windowsHide: true,
      });
      const parsed = parseOcrAgentResult(stdout);
      if (parsed?.success === true && typeof parsed.text === 'string') {
        const text = normalizeExtractedText(parsed.text);
        if (text) return text;
      }
    } catch {
      // Try another Python runtime, then fall back to the native Tesseract path.
    }
  }
  return '';
}

function parseOcrAgentResult(stdout: string): { success?: boolean; text?: string } | null {
  const jsonStart = stdout.lastIndexOf('\n{');
  const jsonText = (jsonStart >= 0 ? stdout.slice(jsonStart + 1) : stdout.slice(stdout.indexOf('{'))).trim();
  if (!jsonText.startsWith('{')) return null;
  try {
    return JSON.parse(jsonText) as { success?: boolean; text?: string };
  } catch {
    return null;
  }
}

async function extractWithTesseract(filePath: string): Promise<string> {
  const command = process.env.JUSCITE_TESSERACT_CMD || 'tesseract';
  const requestedLanguage = process.env.JUSCITE_OCR_LANG || 'chi_sim+eng';
  for (const language of [...new Set([requestedLanguage, 'eng'])]) {
    try {
      const { stdout } = await execFileAsync(command, [filePath, 'stdout', '-l', language!], {
        maxBuffer: OCR_OUTPUT_BUFFER_BYTES,
        timeout: OCR_TIMEOUT_MS,
        env: process.env,
        windowsHide: true,
      });
      const text = normalizeExtractedText(stdout);
      if (text) return text;
    } catch {
      // Try the English fallback, then the Python/Pillow route.
    }
  }
  return '';
}

function isOcrImageExtension(extension: string): boolean {
  return ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tiff', '.tif'].includes(extension);
}

function normalizeExtractedText(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(new RegExp(`[${String.fromCharCode(0)}\\u200B-\\u200D\\uFEFF]`, 'g'), '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Best-effort pdfjs geometry globals (original pdf-dom-geometry.js): only
 * needed when pdf-parse IS installed; the require failure is caught by the
 * caller's try/catch and never blocks the OCR chain. */
function ensurePdfDomGeometry(): void {
  try {
    const target = globalThis as Record<string, unknown>;
    const names = ['DOMMatrix', 'DOMPoint', 'DOMRect'];
    if (names.every((name) => typeof target[name] === 'function')) return;
    const requireFromHere = createRequire(import.meta.url);
    const geometry = requireFromHere('@napi-rs/canvas/geometry.js') as Record<string, unknown>;
    for (const name of names) {
      if (typeof target[name] === 'function') continue;
      const implementation = geometry[name];
      if (typeof implementation !== 'function') continue;
      Object.defineProperty(target, name, { value: implementation, configurable: true, writable: true });
    }
  } catch {
    // @napi-rs/canvas absent: pdf-parse (if present) usually still extracts text.
  }
}
