"use strict";
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
const fs = require("fs/promises");
const path = require("path");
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
const fs__namespace = /* @__PURE__ */ _interopNamespaceDefault(fs);
const path__namespace = /* @__PURE__ */ _interopNamespaceDefault(path);
const HEADING_REGEX = /^(#{1,6})\s+(.+)$/;
async function parseMarkdown(filePath) {
  try {
    await fs__namespace.access(filePath);
  } catch {
    throw new documentWorkerProtocol.ParseError("FILE_NOT_FOUND", `文件不存在: ${filePath}`, filePath);
  }
  let content;
  try {
    const buffer = await fs__namespace.readFile(filePath);
    content = buffer.toString("utf-8");
  } catch (error) {
    throw new documentWorkerProtocol.ParseError(
      "CORRUPTED_FILE",
      `无法读取文件: ${filePath}`,
      filePath,
      error instanceof Error ? error : void 0
    );
  }
  const fileName = path__namespace.basename(filePath);
  const extension = path__namespace.extname(filePath).toLowerCase();
  const lines = content.split("\n");
  const lineCount = lines.length;
  const headings = [];
  const lineRanges = [];
  let charPosition = 0;
  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i];
    const lineStart = charPosition;
    const lineEnd = charPosition + lineText.length;
    lineRanges.push({
      lineIndex: i,
      charStart: lineStart,
      charEnd: lineEnd
    });
    const match = lineText.match(HEADING_REGEX);
    if (match) {
      const level = match[1].length;
      const text = match[2].trim();
      headings.push({
        level,
        text,
        lineIndex: i,
        charStart: lineStart,
        charEnd: lineEnd
      });
    }
    charPosition = lineEnd + 1;
  }
  const metadata = {
    type: "markdown",
    lineCount,
    headings,
    lineRanges
  };
  return {
    filePath,
    fileName,
    extension,
    mimeType: documentWorkerProtocol.getMimeType(extension),
    content,
    charCount: content.length,
    parserType: "markdown",
    metadata,
    parsedAt: /* @__PURE__ */ new Date()
  };
}
exports.parseMarkdown = parseMarkdown;
