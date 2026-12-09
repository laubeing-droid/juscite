"use strict";
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
const fs = require("node:fs/promises");
const path = require("path");
const node_module = require("node:module");
const node_url = require("node:url");
const pdfjsLib = require("pdfjs-dist");
const documentWorkerProtocol = require("./documentWorkerProtocol-Bqp8CA2L.js");
const admissionLimits = require("./admissionLimits-MjIuzyWD.js");
require("node:path");
function _interopNamespaceDefault(e) {
  const n = Object.create(null, { [Symbol.toStringTag]: { value: "Module" } });
  if (e) {
    for (const k in e) {
      if (k !== "default") {
        const d = Object.getOwnPropertyDescriptor(e, k);
        Object.defineProperty(n, k, d.get ? d : {
          enumerable: true,
          get: () => e[k]
        });
      }
    }
  }
  n.default = e;
  return Object.freeze(n);
}
const fs__namespace = /* @__PURE__ */ _interopNamespaceDefault(fs);
const path__namespace = /* @__PURE__ */ _interopNamespaceDefault(path);
const pdfjsLib__namespace = /* @__PURE__ */ _interopNamespaceDefault(pdfjsLib);
class NodeCMapReaderFactory {
  baseUrl;
  isCompressed;
  constructor({ baseUrl, isCompressed }) {
    this.baseUrl = baseUrl;
    this.isCompressed = isCompressed;
  }
  async fetch({ name }) {
    const ext = this.isCompressed ? ".bcmap" : "";
    const fileUrl = new URL(name + ext, this.baseUrl);
    const filePath = node_url.fileURLToPath(fileUrl);
    const data = await fs__namespace.readFile(filePath);
    return { cMapData: new Uint8Array(data), compressionType: this.isCompressed ? 1 : 0 };
  }
}
let pdfCMapUrl = "";
try {
  const req = node_module.createRequire(require("url").pathToFileURL(__filename).href);
  const workerPath = req.resolve("pdfjs-dist/build/pdf.worker.mjs");
  pdfjsLib__namespace.GlobalWorkerOptions.workerSrc = node_url.pathToFileURL(workerPath).href;
  const cmapDir = path__namespace.join(path__namespace.dirname(path__namespace.dirname(workerPath)), "cmaps") + path__namespace.sep;
  pdfCMapUrl = node_url.pathToFileURL(cmapDir).href;
} catch {
  pdfjsLib__namespace.GlobalWorkerOptions.workerSrc = "";
}
const PARSE_TIMEOUT_MS = 3e4;
const MAX_PDF_CONTENT_CHARS = 5e6;
function isPasswordProtectedError(error) {
  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    return message.includes("password") || message.includes("encrypted") || message.includes("security");
  }
  return false;
}
function withTimeout(promise, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new documentWorkerProtocol.ParseError("TIMEOUT", `PDF 解析超时（${timeoutMs}ms）`));
    }, timeoutMs);
    promise.then((result) => {
      clearTimeout(timer);
      resolve(result);
    }).catch((error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}
async function parsePdf(filePath, options = {}) {
  const timeoutMs = options.timeoutMs ?? PARSE_TIMEOUT_MS;
  const maxContentChars = options.maxContentChars ?? MAX_PDF_CONTENT_CHARS;
  const maxPages = options.maxPages ?? admissionLimits.MAX_PDF_PAGES;
  console.info(`[pdfParser] 开始解析 PDF: ${path__namespace.basename(filePath)}`);
  const fileName = path__namespace.basename(filePath);
  const extension = path__namespace.extname(filePath).toLowerCase();
  let dataBuffer;
  try {
    dataBuffer = await fs__namespace.readFile(filePath);
    console.info(`[pdfParser] 文件读取成功，大小: ${dataBuffer.length} 字节`);
  } catch (error) {
    throw new documentWorkerProtocol.ParseError(
      "FILE_NOT_FOUND",
      `文件不存在: ${filePath}`,
      filePath,
      error instanceof Error ? error : void 0
    );
  }
  const parsePromise = async () => {
    console.info(
      `[pdfParser] 调用 pdfjsLib.getDocument，workerSrc=${pdfjsLib__namespace.GlobalWorkerOptions.workerSrc}`
    );
    const loadingTask = pdfjsLib__namespace.getDocument({
      data: new Uint8Array(dataBuffer),
      useSystemFonts: true,
      ...pdfCMapUrl && {
        cMapUrl: pdfCMapUrl,
        cMapPacked: true,
        CMapReaderFactory: NodeCMapReaderFactory
      }
    });
    const pdfDocument = await loadingTask.promise;
    const pageCount = pdfDocument.numPages;
    const info = {};
    try {
      const { info: rawInfo } = await pdfDocument.getMetadata();
      for (const key of [
        "Title",
        "Author",
        "Subject",
        "Creator",
        "Producer",
        "CreationDate",
        "ModDate"
      ]) {
        const val = rawInfo[key];
        if (val != null) info[key] = String(val);
      }
    } catch {
    }
    let fullText = "";
    const pageRanges = [];
    let truncated = false;
    const pagesToParse = Math.min(pageCount, Math.max(0, Math.floor(maxPages)));
    for (let pageNum = 1; pageNum <= pagesToParse; pageNum++) {
      const page = await pdfDocument.getPage(pageNum);
      const textContent = await page.getTextContent();
      let pageText = "";
      for (const item of textContent.items) {
        if ("str" in item) {
          pageText += item.str;
          if ("hasEOL" in item && item.hasEOL) pageText += "\n";
        }
      }
      const separator = pageNum < pagesToParse ? "\n\n" : "";
      if (fullText.length + pageText.length + separator.length > maxContentChars) {
        truncated = true;
        if (fullText.length === 0) {
          fullText = pageText.slice(0, maxContentChars);
          pageRanges.push({ pageNumber: pageNum, charStart: 0, charEnd: fullText.length });
        }
        page.cleanup();
        break;
      }
      const charStart = fullText.length;
      fullText += pageText;
      if (separator) fullText += separator;
      pageRanges.push({ pageNumber: pageNum, charStart, charEnd: fullText.length });
      page.cleanup();
    }
    await pdfDocument.destroy();
    const metadata = {
      type: "pdf",
      pageCount,
      info,
      pageRanges
    };
    if (truncated) {
      metadata.textTruncated = {
        maxChars: maxContentChars,
        parsedPageCount: pageRanges.length,
        pageCount
      };
      console.warn(
        `[pdfParser] 文本已达字符上界 ${maxContentChars}，仅提取前 ${pageRanges.length}/${pageCount} 页: ${filePath}`
      );
    }
    if (pageCount > pagesToParse && !truncated) {
      metadata.pageTruncated = {
        totalPages: pageCount,
        parsedPages: pagesToParse
      };
      console.warn(
        `[pdfParser] 页数已达上限 ${pagesToParse}，仅解析 ${pagesToParse}/${pageCount} 页: ${filePath}`
      );
    }
    console.info(`PDF 解析成功，页数：${pageCount}，文件：${filePath}`);
    return {
      filePath,
      fileName,
      extension,
      mimeType: documentWorkerProtocol.getMimeType(extension),
      content: fullText,
      charCount: fullText.length,
      parserType: "pdf",
      metadata,
      parsedAt: /* @__PURE__ */ new Date()
    };
  };
  try {
    return await withTimeout(parsePromise(), timeoutMs);
  } catch (error) {
    console.error(`[pdfParser] 解析失败: ${path__namespace.basename(filePath)}`, error);
    if (isPasswordProtectedError(error)) {
      throw new documentWorkerProtocol.ParseError("PASSWORD_PROTECTED", `PDF 文件被密码保护: ${filePath}`, filePath);
    }
    if (error instanceof documentWorkerProtocol.ParseError) throw error;
    throw new documentWorkerProtocol.ParseError(
      "CORRUPTED_FILE",
      `PDF 文件损坏或格式错误: ${filePath}`,
      filePath,
      error instanceof Error ? error : void 0
    );
  }
}
exports.MAX_PDF_CONTENT_CHARS = MAX_PDF_CONTENT_CHARS;
exports.parsePdf = parsePdf;
