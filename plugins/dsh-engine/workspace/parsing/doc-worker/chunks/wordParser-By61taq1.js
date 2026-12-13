// doc-worker v1.3.7 chunks/wordParser-By61taq1.js · P02-W17 retain word-extractor legacy footnotes in metadata.
"use strict";
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
const module$1 = require("module");
const path = require("path");
const mammoth = require("mammoth");
const documentWorkerProtocol = require("./documentWorkerProtocol-Bqp8CA2L.js");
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
const path__namespace = /* @__PURE__ */ _interopNamespaceDefault(path);
const mammoth__namespace = /* @__PURE__ */ _interopNamespaceDefault(mammoth);
const _require = module$1.createRequire(require("url").pathToFileURL(__filename).href);
async function parseWord(filePath) {
  const fileName = path__namespace.basename(filePath);
  const extension = path__namespace.extname(filePath).toLowerCase();
  if (extension === ".doc") {
    return parseDocLegacy(filePath, fileName, extension);
  }
  let plainResult;
  try {
    plainResult = await mammoth__namespace.extractRawText({ path: filePath });
  } catch (error) {
    if (error instanceof Error && error.message.includes("ENOENT")) {
      throw new documentWorkerProtocol.ParseError("FILE_NOT_FOUND", `文件不存在: ${filePath}`, filePath);
    }
    throw new documentWorkerProtocol.ParseError(
      "CORRUPTED_FILE",
      `Word 文件损坏或格式错误: ${filePath}`,
      filePath,
      error instanceof Error ? error : void 0
    );
  }
  return buildParsedDocument(filePath, fileName, extension, plainResult.value);
}
async function parseDocLegacy(filePath, fileName, extension) {
  let content, footnotes;
  try {
    const WordExtractor = _require("word-extractor");
    const extractor = new WordExtractor();
    const extracted = await extractor.extract(filePath);
    content = extracted.getBody();
    footnotes = extracted.getFootnotes().split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  } catch (error) {
    if (error instanceof Error && error.message.includes("ENOENT")) {
      throw new documentWorkerProtocol.ParseError("FILE_NOT_FOUND", `文件不存在: ${filePath}`, filePath);
    }
    throw new documentWorkerProtocol.ParseError(
      "CORRUPTED_FILE",
      `.doc 文件损坏或格式错误: ${filePath}`,
      filePath,
      error instanceof Error ? error : void 0
    );
  }
  const parsed = buildParsedDocument(filePath, fileName, extension, content);
  parsed.metadata.footnotes = footnotes;
  return parsed;
}
function buildParsedDocument(filePath, fileName, extension, content) {
  const paragraphs = [];
  const lines = content.split("\n");
  let charPosition = 0;
  let paragraphIndex = 0;
  for (const line of lines) {
    const trimmedLine = line.trim();
    if (trimmedLine.length > 0) {
      const lineStart = content.indexOf(trimmedLine, charPosition);
      const lineEnd = lineStart + trimmedLine.length;
      paragraphs.push({
        index: paragraphIndex,
        text: trimmedLine,
        charStart: lineStart,
        charEnd: lineEnd
      });
      paragraphIndex++;
      charPosition = lineEnd + 1;
    }
  }
  const metadata = {
    type: "word",
    paragraphCount: paragraphs.length,
    paragraphs
  };
  console.info(`Word 解析成功，段落数：${paragraphs.length}，文件：${filePath}`);
  return {
    filePath,
    fileName,
    extension,
    mimeType: documentWorkerProtocol.getMimeType(extension),
    content,
    charCount: content.length,
    parserType: "word",
    metadata,
    parsedAt: /* @__PURE__ */ new Date()
  };
}
exports.parseWord = parseWord;
