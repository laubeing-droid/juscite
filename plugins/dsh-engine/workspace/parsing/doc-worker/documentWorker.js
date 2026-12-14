// doc-worker文档worker-Node接线实证/documentWorker.js · P02-W17 DOCX 脚注在子进程读取。
"use strict";
const path = require("node:path");
const documentWorkerProtocol = require("./chunks/documentWorkerProtocol-Bqp8CA2L.js");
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
const EXTENSION_PARSERS = {
  ".txt": (filePath) => Promise.resolve().then(() => require("./chunks/txtParser-BBWjpDkb.js")).then(({ parseTxt }) => parseTxt(filePath)),
  ".md": (filePath) => Promise.resolve().then(() => require("./chunks/markdownParser-dH2r3mKR.js")).then(({ parseMarkdown }) => parseMarkdown(filePath)),
  // csv 是纯文本：与 .txt 同一解析器（编码检测 + 行级锚点），不进 Excel 结构化管线
  ".csv": (filePath) => Promise.resolve().then(() => require("./chunks/txtParser-BBWjpDkb.js")).then(({ parseTxt }) => parseTxt(filePath)),
  ".xls": (filePath) => Promise.resolve().then(() => require("./chunks/excelParser-BlTSvjVB.js")).then(({ parseExcel }) => parseExcel(filePath)),
  ".xlsx": (filePath) => Promise.resolve().then(() => require("./chunks/excelParser-BlTSvjVB.js")).then(({ parseExcel }) => parseExcel(filePath)),
  ".doc": (filePath) => Promise.resolve().then(() => require("./chunks/wordParser-By61taq1.js")).then(({ parseWord }) => parseWord(filePath)),
  ".docx": (filePath) => Promise.resolve().then(() => require("./chunks/wordParser-By61taq1.js")).then(({ parseWord }) => parseWord(filePath)),
  // PDF 的守卫必须大于客户端预算（PDF 300s），否则大文件会在进程内先被误判为超时；
  // 字符上界同理必须在子进程内生效：超限文本根本不会跨越进程边界
  ".pdf": (filePath, options) => Promise.resolve().then(() => require("./chunks/pdfParser-DpqEQTGZ.js")).then(
    ({ parsePdf }) => parsePdf(filePath, {
      timeoutMs: documentWorkerProtocol.DOCUMENT_WORKER_GUARD_TIMEOUT_MS,
      maxContentChars: options.maxPdfContentChars
    })
  )
};
const SUPPORTED_EXTENSIONS_TEXT = documentWorkerProtocol.PARSE_EXTENSIONS.join(" / ");
class DocumentWorkerServer {
  constructor(options = {}) {
    this.options = options;
  }
  options;
  /**
   * 解析单个文件。
   * @throws ParseError 文件不存在 / 类型不在本进程职责内 / 读取或解析失败
   */
  async parse(filePath) {
    const doc=await this.parseDocument(filePath);
    if(doc.extension==='.docx'){
      const {docxFootnotes}=await import('../../extract.mjs');
      doc.metadata.footnotes=docxFootnotes(await require('node:fs/promises').readFile(filePath));
    }
    return documentWorkerProtocol.toDocumentWorkerPayload(doc);
  }
  /**
   * 逐页抽取文本（OCR 前判断文本质量用）。
   * 与 pdfPageExtractor 一样不抛错：失败码放在结果的 error 字段里。
   * 模块按需加载：pdf 通道启动时不该顺手把 pdfjs 读进来（首次抽取时才付这份钱）。
   */
  async extractPages(filePath) {
    const { extractPdfPages } = await Promise.resolve().then(() => require("./chunks/pdfPageExtractor-Rl3R9sm6.js"));
    return extractPdfPages(filePath, { timeoutMs: documentWorkerProtocol.DOCUMENT_WORKER_GUARD_TIMEOUT_MS });
  }
  /** 逐页抽取文本 + 版面坐标（版面分析路径用） */
  async extractPagesWithItems(filePath) {
    const { extractPdfPagesWithItems } = await Promise.resolve().then(() => require("./chunks/pdfPageExtractor-Rl3R9sm6.js"));
    return extractPdfPagesWithItems(filePath, { timeoutMs: documentWorkerProtocol.DOCUMENT_WORKER_GUARD_TIMEOUT_MS });
  }
  async parseDocument(filePath) {
    if (/\.(?:epub|pptx|html?)$/i.test(filePath)) {
      const { parseB1Buffer } = await import('./source-esm/main/file-parser/b1/index.shared.js');
      const result = parseB1Buffer(await require('node:fs/promises').readFile(filePath), path.basename(filePath));
      return { filePath, fileName: path.basename(filePath), extension: path.extname(filePath).toLowerCase(),
        parserType: result.format, mimeType: result.mimeType, content: result.content,
        charCount: result.charCount, metadata: { ...result.metadata, blocks: result.blocks, warnings: result.warnings },
        parsedAt: new Date() };
    }
    if (documentWorkerProtocol.classifyRequestPath(filePath) === null) {
      throw new documentWorkerProtocol.ParseError(
        "UNSUPPORTED_TYPE",
        `documentWorker 只处理 ${SUPPORTED_EXTENSIONS_TEXT}: ${filePath}`,
        filePath
      );
    }
    const parser = EXTENSION_PARSERS[path__namespace.extname(filePath).toLowerCase()];
    if (!parser) {
      throw new documentWorkerProtocol.ParseError(
        "UNSUPPORTED_TYPE",
        `documentWorker 缺少该扩展名的解析器: ${filePath}`,
        filePath
      );
    }
    return parser(filePath, this.options);
  }
}
const port = { on: (_name, listener) => process.on('message', data => listener({ data })), postMessage: value => process.send(value) };
const server = new DocumentWorkerServer();
port.on('message', event => { void handleRequest(event.data); });
async function handleRequest(request) {
  try {
    const result = await dispatch(request);
    const response = { id: request.id, ok: true, result };
    port.postMessage(response);
  } catch (error) {
    const response = {
      id: request.id,
      ok: false,
      error: toErrorPayload(error)
    };
    port.postMessage(response);
  }
}
async function dispatch(request) {
  switch (request.type) {
    case "tabular": {
      const { workbookView } = await import("../../tabular-digest.js");
      return { kind: "tabular", payload: workbookView(require("xlsx"), request.params.filePath, request.params.filename) };
    }
    case "parse":
      return { kind: "document", payload: await server.parse(request.params.filePath) };
    case "extractPages":
      return { kind: "pageText", payload: await server.extractPages(request.params.filePath) };
    case "extractPagesWithItems":
      return {
        kind: "pageItems",
        payload: await server.extractPagesWithItems(request.params.filePath)
      };
    default: {
      const unknownType = request.type ?? "undefined";
      throw new documentWorkerProtocol.ParseError("UNSUPPORTED_TYPE", `未知的文档解析请求类型: ${unknownType}`);
    }
  }
}
function toErrorPayload(error) {
  const withCode = error;
  return {
    code: withCode.code ?? "UNKNOWN_ERROR",
    message: error instanceof Error ? error.message : String(error)
  };
}
