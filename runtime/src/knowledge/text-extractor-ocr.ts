/**
 * OCR / textutil fallback chain and extracted-text normalization for knowledge/text-extractor.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const OCR_OUTPUT_BUFFER_BYTES = 64 * 1024 * 1024;
const OCR_TIMEOUT_MS = 120_000;

const PYTHON_OCR_SCRIPT = String.raw`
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

export function isOcrImageExtension(extension: string): boolean {
  return ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tiff', '.tif'].includes(extension);
}

export function normalizeExtractedText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(new RegExp(`[${String.fromCharCode(0)}\\u200B-\\u200D\\uFEFF]`, 'g'), '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function extractTextutilText(filePath: string): Promise<string> {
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

export async function extractOcrText(filePath: string): Promise<string> {
  const paddleText = await extractWithJusciteOcrAgent(filePath);
  if (paddleText) return paddleText;
  const nativeText = await extractWithTesseract(filePath);
  if (nativeText) return nativeText;
  try {
    const { stdout } = await execFileAsync(process.env.PYTHON || process.env.PYTHON3 || 'python3', ['-I', '-c', PYTHON_OCR_SCRIPT, filePath], {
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
