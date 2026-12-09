"use strict";
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
const fs = require("node:fs/promises");
const path = require("node:path");
const node_module = require("node:module");
const node_url = require("node:url");
const pdfjsLib = require("pdfjs-dist");
const admissionLimits = require("./admissionLimits-MjIuzyWD.js");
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
function choosePdfPagePlan(totalPages, maxPages = admissionLimits.MAX_PDF_PAGES) {
  const safeTotal = Number.isFinite(totalPages) ? Math.max(0, Math.floor(totalPages)) : 0;
  const safeMax = Number.isFinite(maxPages) ? Math.max(0, Math.floor(maxPages)) : admissionLimits.MAX_PDF_PAGES;
  const processPages = Math.min(safeTotal, safeMax);
  return {
    totalPages: safeTotal,
    maxPages: safeMax,
    processPages,
    truncated: safeTotal > processPages
  };
}
const MAX_PAGE_CHARS = 1e5;
const MAX_TOTAL_CHARS = 5e6;
const MAX_PAGE_ITEMS = 2e4;
const MAX_TOTAL_ITEMS = 1e5;
const DEFAULT_PDF_EXTRACT_CAPS = {
  maxPageChars: MAX_PAGE_CHARS,
  maxTotalChars: MAX_TOTAL_CHARS,
  maxPageItems: MAX_PAGE_ITEMS,
  maxTotalItems: MAX_TOTAL_ITEMS,
  maxPages: admissionLimits.MAX_PDF_PAGES
};
function sliceChars(text, limit) {
  if (text.length <= limit) return text;
  let end = Math.max(0, limit);
  if (end > 0) {
    const lastCode = text.charCodeAt(end - 1);
    if (lastCode >= 55296 && lastCode <= 56319) end -= 1;
  }
  return text.slice(0, end);
}
function createPdfExtractBudget(overrides = {}) {
  const caps = { ...DEFAULT_PDF_EXTRACT_CAPS, ...overrides };
  const textPages = [];
  const itemPages = [];
  let pageLimit;
  let charCursor = 0;
  let charsUsed = 0;
  let itemsUsed = 0;
  let pageCharLeft = 0;
  let textPageNumber = 0;
  return {
    caps,
    nextText(pageNumber, text) {
      const charStart = charCursor;
      const pageBudget = Math.max(0, Math.min(caps.maxPageChars, caps.maxTotalChars - charsUsed));
      const kept = sliceChars(text, pageBudget);
      if (kept.length < text.length) textPages.push(pageNumber);
      charsUsed += kept.length;
      charCursor = charStart + kept.length;
      pageCharLeft = pageBudget - kept.length;
      textPageNumber = pageNumber;
      return { text: kept, charStart, charEnd: charCursor };
    },
    nextItems(pageNumber, items) {
      if (items.length === 0) return items;
      const charLeft = pageNumber === textPageNumber ? pageCharLeft : 0;
      const pageItemLimit = Math.max(0, Math.min(caps.maxPageItems, caps.maxTotalItems - itemsUsed));
      const kept = [];
      let keptChars = 0;
      for (const item of items) {
        if (kept.length >= pageItemLimit) break;
        if (keptChars + item.str.length > charLeft) break;
        kept.push(item);
        keptChars += item.str.length;
      }
      if (kept.length < items.length) itemPages.push(pageNumber);
      itemsUsed += kept.length;
      charsUsed += keptChars;
      pageCharLeft -= keptChars;
      return kept;
    },
    notePageLimit(limit) {
      pageLimit = limit;
    },
    toTruncation() {
      if (textPages.length === 0 && itemPages.length === 0 && !pageLimit) return void 0;
      return { caps, textPages, itemPages, ...pageLimit ? { pageLimit } : {} };
    }
  };
}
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
const PDF_EXTRACT_TIMEOUT_MS = 3e4;
function truncationFields(budget, filePath) {
  const truncation = budget.toTruncation();
  if (!truncation) return {};
  console.warn(
    `PDF 逐页抽取回包触达预算，已截断: ${path__namespace.basename(filePath)}`,
    `文本 ${truncation.textPages.length} 页 / 版面项 ${truncation.itemPages.length} 页`,
    truncation.caps
  );
  return { truncation };
}
function withTimeout(promise, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`PDF 提取超时（${timeoutMs}ms）`));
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
function isPasswordProtectedError(error) {
  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    return message.includes("password") || message.includes("encrypted") || message.includes("security");
  }
  return false;
}
const CORRUPTED_PDF_ERROR_NAMES = /* @__PURE__ */ new Set([
  "InvalidPDFException",
  "MissingDataException",
  "FormatError"
]);
function isCorruptedPdfError(error) {
  if (!(error instanceof Error)) return false;
  return CORRUPTED_PDF_ERROR_NAMES.has(error.name) || error.message.toLowerCase().includes("invalid pdf");
}
async function extractPdfPages(filePath, options = {}) {
  const timeoutMs = options.timeoutMs ?? PDF_EXTRACT_TIMEOUT_MS;
  let dataBuffer;
  try {
    dataBuffer = await fs__namespace.readFile(filePath);
  } catch {
    return {
      pages: [],
      pageCount: 0,
      error: "CORRUPTED_FILE"
    };
  }
  try {
    const extractPromise = async () => {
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
      const pages = [];
      const budget = createPdfExtractBudget(options.caps);
      const plan = choosePdfPagePlan(pageCount, budget.caps.maxPages);
      if (plan.truncated) {
        budget.notePageLimit({ totalPages: plan.totalPages, extractedPages: plan.processPages });
      }
      for (let pageNum = 1; pageNum <= plan.processPages; pageNum++) {
        const page = await pdfDocument.getPage(pageNum);
        const textContent = await page.getTextContent();
        let pageText = "";
        for (const item of textContent.items) {
          if ("str" in item) {
            pageText += item.str;
            if ("hasEOL" in item && item.hasEOL) {
              pageText += "\n";
            }
          }
        }
        pages.push({ pageNumber: pageNum, ...budget.nextText(pageNum, pageText) });
      }
      return { pages, pageCount, ...truncationFields(budget, filePath) };
    };
    return await withTimeout(extractPromise(), timeoutMs);
  } catch (error) {
    if (isPasswordProtectedError(error)) {
      return {
        pages: [],
        pageCount: 0,
        error: "PASSWORD_PROTECTED"
      };
    }
    if (error instanceof Error && error.message.includes("超时")) {
      return {
        pages: [],
        pageCount: 0,
        error: "TIMEOUT"
      };
    }
    if (isCorruptedPdfError(error)) {
      return {
        pages: [],
        pageCount: 0,
        error: "CORRUPTED_FILE"
      };
    }
    console.error(`PDF 逐页提取失败: ${path__namespace.basename(filePath)}`, error);
    return {
      pages: [],
      pageCount: 0,
      error: "UNKNOWN_ERROR"
    };
  }
}
function extractTextItemInfo(item) {
  if (!("str" in item) || !("transform" in item)) return null;
  const i = item;
  if (!Array.isArray(i.transform) || i.transform.length < 6) return null;
  return {
    str: i.str,
    x: i.transform[4] ?? 0,
    y: i.transform[5] ?? 0,
    width: i.width ?? 0,
    height: i.height ?? 0,
    hasEOL: i.hasEOL ?? false
  };
}
async function extractPdfPagesWithItems(filePath, options = {}) {
  const timeoutMs = options.timeoutMs ?? PDF_EXTRACT_TIMEOUT_MS;
  let dataBuffer;
  try {
    dataBuffer = await fs__namespace.readFile(filePath);
  } catch {
    return { pages: [], pageCount: 0, error: "CORRUPTED_FILE" };
  }
  try {
    const extractPromise = async () => {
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
      const pages = [];
      const budget = createPdfExtractBudget(options.caps);
      const plan = choosePdfPagePlan(pageCount, budget.caps.maxPages);
      if (plan.truncated) {
        budget.notePageLimit({ totalPages: plan.totalPages, extractedPages: plan.processPages });
      }
      for (let pageNum = 1; pageNum <= plan.processPages; pageNum++) {
        const page = await pdfDocument.getPage(pageNum);
        const viewport = page.getViewport({ scale: 1 });
        const textContent = await page.getTextContent();
        let pageText = "";
        const items = [];
        for (const rawItem of textContent.items) {
          if ("str" in rawItem) {
            pageText += rawItem.str;
            if ("hasEOL" in rawItem && rawItem.hasEOL) {
              pageText += "\n";
            }
            const info = extractTextItemInfo(rawItem);
            if (info) items.push(info);
          }
        }
        const slice = budget.nextText(pageNum, pageText);
        pages.push({
          pageNumber: pageNum,
          ...slice,
          // 版面项与页文本共用同一份页级字符预算，且整份文档另有总额（见 pdfExtractBudget）
          items: budget.nextItems(pageNum, items),
          dimensions: { width: viewport.width, height: viewport.height }
        });
      }
      return { pages, pageCount, ...truncationFields(budget, filePath) };
    };
    return await withTimeout(extractPromise(), timeoutMs);
  } catch (error) {
    if (isPasswordProtectedError(error)) {
      return { pages: [], pageCount: 0, error: "PASSWORD_PROTECTED" };
    }
    if (error instanceof Error && error.message.includes("超时")) {
      return { pages: [], pageCount: 0, error: "TIMEOUT" };
    }
    if (isCorruptedPdfError(error)) {
      return { pages: [], pageCount: 0, error: "CORRUPTED_FILE" };
    }
    console.error(`PDF 逐页提取（含版面信息）失败: ${path__namespace.basename(filePath)}`, error);
    return { pages: [], pageCount: 0, error: "UNKNOWN_ERROR" };
  }
}
exports.extractPdfPages = extractPdfPages;
exports.extractPdfPagesWithItems = extractPdfPagesWithItems;
