"use strict";
const path = require("node:path");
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
const path__namespace = /* @__PURE__ */ _interopNamespaceDefault(path);
class ParseError extends Error {
  constructor(code, message, filePath, originalError) {
    super(message);
    this.code = code;
    this.filePath = filePath;
    this.originalError = originalError;
    this.name = "ParseError";
  }
  code;
  filePath;
  originalError;
}
const EXTENSION_PARSER_TYPES = Object.freeze({
  ".pdf": "pdf",
  ".doc": "word",
  ".docx": "word",
  ".xls": "excel",
  ".xlsx": "excel",
  ".txt": "txt",
  // csv 是带分隔符的纯文本：走 txt 解析器（编码检测 + 行级锚点），不启用 Excel 结构化管线
  ".csv": "txt",
  ".md": "markdown"
});
const SUPPORTED_EXTENSIONS = new Set(
  Object.keys(EXTENSION_PARSER_TYPES)
);
const MIME_TYPE_MAP = /* @__PURE__ */ new Map([
  [".pdf", "application/pdf"],
  [".doc", "application/msword"],
  [".docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  [".xls", "application/vnd.ms-excel"],
  [".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  [".txt", "text/plain"],
  [".csv", "text/csv"],
  [".md", "text/markdown"]
]);
function getMimeType(extension) {
  const ext = extension.toLowerCase();
  return MIME_TYPE_MAP.get(ext) ?? "application/octet-stream";
}
function isSupportedExtension(extension) {
  return SUPPORTED_EXTENSIONS.has(extension.toLowerCase());
}
function getFileType(fileName) {
  return EXTENSION_PARSER_TYPES[path__namespace.extname(fileName).toLowerCase()] ?? null;
}
const DOCUMENT_WORKER_SERVICE_NAME = "document-worker";
const DOCUMENT_WORKER_GUARD_TIMEOUT_MS = 6e5;
const DEFAULT_PARSE_TIMEOUT_MS = 6e4;
const DEFAULT_WORD_TIMEOUT_MS = 12e4;
const DEFAULT_SHEET_TIMEOUT_MS = 18e4;
const DEFAULT_PDF_TIMEOUT_MS = 3e5;
const PARSE_EXTENSION_CLASSES = Object.freeze({
  ".txt": "text",
  ".csv": "text",
  ".md": "text",
  ".xls": "sheet",
  ".xlsx": "sheet",
  ".doc": "word",
  ".docx": "word",
  ".pdf": "pdf"
});
const PARSE_EXTENSIONS = Object.freeze(
  Object.keys(PARSE_EXTENSION_CLASSES)
);
function classifyRequestPath(filePath) {
  const extension = path__namespace.extname(filePath).toLowerCase();
  return Object.prototype.hasOwnProperty.call(PARSE_EXTENSION_CLASSES, extension) ? PARSE_EXTENSION_CLASSES[extension] : null;
}
function toDocumentWorkerPayload(doc) {
  return { ...doc, parsedAt: doc.parsedAt.getTime() };
}
function fromDocumentWorkerPayload(payload) {
  return { ...payload, parsedAt: new Date(payload.parsedAt) };
}
const KNOWN_PARSE_ERROR_CODES = {
  FILE_NOT_FOUND: true,
  UNSUPPORTED_TYPE: true,
  PASSWORD_PROTECTED: true,
  CORRUPTED_FILE: true,
  TIMEOUT: true,
  OUT_OF_MEMORY: true,
  UNKNOWN_ERROR: true,
  WORKER_UNAVAILABLE: true
};
function toParseErrorCode(code) {
  return Object.prototype.hasOwnProperty.call(KNOWN_PARSE_ERROR_CODES, code) ? code : "UNKNOWN_ERROR";
}
exports.DEFAULT_PARSE_TIMEOUT_MS = DEFAULT_PARSE_TIMEOUT_MS;
exports.DEFAULT_PDF_TIMEOUT_MS = DEFAULT_PDF_TIMEOUT_MS;
exports.DEFAULT_SHEET_TIMEOUT_MS = DEFAULT_SHEET_TIMEOUT_MS;
exports.DEFAULT_WORD_TIMEOUT_MS = DEFAULT_WORD_TIMEOUT_MS;
exports.DOCUMENT_WORKER_GUARD_TIMEOUT_MS = DOCUMENT_WORKER_GUARD_TIMEOUT_MS;
exports.DOCUMENT_WORKER_SERVICE_NAME = DOCUMENT_WORKER_SERVICE_NAME;
exports.PARSE_EXTENSIONS = PARSE_EXTENSIONS;
exports.ParseError = ParseError;
exports.classifyRequestPath = classifyRequestPath;
exports.fromDocumentWorkerPayload = fromDocumentWorkerPayload;
exports.getFileType = getFileType;
exports.getMimeType = getMimeType;
exports.isSupportedExtension = isSupportedExtension;
exports.toDocumentWorkerPayload = toDocumentWorkerPayload;
exports.toParseErrorCode = toParseErrorCode;
