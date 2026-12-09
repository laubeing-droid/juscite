"use strict";
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
const module$1 = require("module");
const path = require("path");
const documentWorkerProtocol = require("./documentWorkerProtocol-Bqp8CA2L.js");
const tableProfiler = require("./tableProfiler-Bi0dBV9T.js");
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
const _require = module$1.createRequire(require("url").pathToFileURL(__filename).href);
const MAX_CELL_METADATA = 5e3;
const STANDARD_ROW_BLOCK_LIMIT = 1e3;
const LIGHTWEIGHT_ROW_BLOCK_LIMIT = 100;
const LIGHTWEIGHT_CSV_ROW_LIMIT = 100;
const LARGE_SHEET_ROW_THRESHOLD = 1e4;
const LARGE_SHEET_CELL_THRESHOLD = 5e4;
function isComplexSheet(worksheet) {
  const merges = worksheet["!merges"];
  return Array.isArray(merges) && merges.length > 0;
}
function formatCsvCell(value) {
  const text = String(value ?? "");
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
function rowsToCsvText(rows) {
  return rows.map((row) => row.map(formatCsvCell).join(",")).join("\n");
}
function isNonEmptyRow(row) {
  return row.some((value) => String(value ?? "").trim().length > 0);
}
function collectLargeSheetCsvRows(worksheet, range, XLSX) {
  const rows = [];
  const windowSize = LIGHTWEIGHT_CSV_ROW_LIMIT;
  for (let rowStart = range.s.r; rowStart <= range.e.r && rows.length < LIGHTWEIGHT_CSV_ROW_LIMIT; rowStart += windowSize) {
    const rowEnd = Math.min(range.e.r, rowStart + windowSize - 1);
    const windowRows = XLSX.utils.sheet_to_json(worksheet, {
      header: 1,
      raw: false,
      defval: "",
      range: {
        s: { r: rowStart, c: range.s.c },
        e: { r: rowEnd, c: range.e.c }
      }
    });
    rows.push(...windowRows.filter(isNonEmptyRow).slice(0, LIGHTWEIGHT_CSV_ROW_LIMIT - rows.length));
  }
  return rows;
}
function buildCsvText(worksheet, range, isLargeSheet, XLSX) {
  const options = {
    blankrows: false,
    skipHidden: true
  };
  if (isLargeSheet && range) {
    return rowsToCsvText(collectLargeSheetCsvRows(worksheet, range, XLSX));
  }
  return XLSX.utils.sheet_to_csv(worksheet, options);
}
function isFormulaCell(cell) {
  return typeof cell === "object" && cell !== null && typeof cell.f === "string";
}
function extractSheetCells(worksheet, range, XLSX) {
  const totalCells = (range.e.r - range.s.r + 1) * (range.e.c - range.s.c + 1);
  if (totalCells > MAX_CELL_METADATA) return void 0;
  const cells = [];
  for (let rowIndex = range.s.r; rowIndex <= range.e.r; rowIndex += 1) {
    for (let colIndex = range.s.c; colIndex <= range.e.c; colIndex += 1) {
      const address = XLSX.utils.encode_cell({ r: rowIndex, c: colIndex });
      const cell = worksheet[address];
      if (!cell) continue;
      const displayText = String(cell.w ?? cell.v ?? "");
      if (!displayText) continue;
      cells.push({
        address,
        rowIndex,
        colIndex,
        rawValue: cell.v,
        displayText,
        ...isFormulaCell(cell) && { formula: cell.f }
      });
    }
  }
  return cells;
}
async function parseExcel(filePath) {
  const fileName = path__namespace.basename(filePath);
  const extension = path__namespace.extname(filePath).toLowerCase();
  let XLSX;
  try {
    XLSX = _require("xlsx");
  } catch {
    throw new documentWorkerProtocol.ParseError("UNKNOWN_ERROR", "xlsx 模块加载失败", filePath);
  }
  let workbook;
  try {
    workbook = XLSX.readFile(filePath, { type: "file", cellText: true, cellDates: true });
  } catch (error) {
    if (error instanceof Error && error.message.includes("ENOENT")) {
      throw new documentWorkerProtocol.ParseError("FILE_NOT_FOUND", `文件不存在: ${filePath}`, filePath);
    }
    throw new documentWorkerProtocol.ParseError(
      "CORRUPTED_FILE",
      `Excel 文件损坏或格式错误: ${filePath}`,
      filePath,
      error instanceof Error ? error : void 0
    );
  }
  const contentParts = [];
  const sheetInfos = [];
  let charCursor = 0;
  for (const sheetName of workbook.SheetNames) {
    const worksheet = workbook.Sheets[sheetName];
    let rows = [];
    const ref = worksheet["!ref"];
    let rowCount = 0;
    let colCount = 0;
    let range;
    if (ref) {
      range = XLSX.utils.decode_range(ref);
      rowCount = range.e.r - range.s.r + 1;
      colCount = range.e.c - range.s.c + 1;
    }
    const totalCells = rowCount * colCount;
    const isLargeSheet = rowCount > LARGE_SHEET_ROW_THRESHOLD || totalCells > LARGE_SHEET_CELL_THRESHOLD;
    const complexSheet = isComplexSheet(worksheet);
    const csvText = buildCsvText(worksheet, range, isLargeSheet, XLSX);
    const trimmed = csvText.trim();
    if (!trimmed) continue;
    const sheetBlock = `[Sheet: ${sheetName}]
${trimmed}
`;
    const charStart = charCursor;
    const charEnd = charStart + sheetBlock.length;
    const rowBlockLimit = isLargeSheet ? LIGHTWEIGHT_ROW_BLOCK_LIMIT : STANDARD_ROW_BLOCK_LIMIT;
    if (range) {
      rows = XLSX.utils.sheet_to_json(worksheet, {
        header: 1,
        raw: false,
        defval: "",
        range: {
          s: range.s,
          e: {
            r: Math.min(range.e.r, range.s.r + rowBlockLimit - 1),
            c: range.e.c
          }
        }
      });
    }
    const sheetRange = range ? tableProfiler.formatCellRange({
      rowStart: range.s.r,
      rowEnd: range.e.r,
      colStart: range.s.c,
      colEnd: range.e.c
    }) : void 0;
    const merges = worksheet["!merges"]?.map(
      (merge) => tableProfiler.formatCellRange({
        rowStart: merge.s.r,
        rowEnd: merge.e.r,
        colStart: merge.s.c,
        colEnd: merge.e.c
      })
    );
    const cells = range ? extractSheetCells(worksheet, range, XLSX) : void 0;
    const rowsTruncated = rowCount > rowBlockLimit;
    const processingMode = isLargeSheet ? "lightweight" : "standard";
    const tableProfile = tableProfiler.profileSpreadsheetTable({
      rows,
      processingMode,
      rowsTruncated,
      hasMerges: complexSheet
    });
    const degradationReasons = [
      ...isLargeSheet ? [`Sheet 行列规模较大（${rowCount} 行，${colCount} 列），仅保留基础定位信息`] : [],
      ...complexSheet ? ["检测到合并单元格或复杂表头，结构化计算能力保持关闭"] : []
    ];
    const degradationReason = degradationReasons.length > 0 ? degradationReasons.join("；") : void 0;
    contentParts.push(sheetBlock);
    sheetInfos.push({
      name: sheetName,
      range: sheetRange,
      rowCount,
      colCount,
      rowStart: range?.s.r,
      colStart: range?.s.c,
      rows,
      indexedRowLimit: rowBlockLimit,
      rowsTruncated,
      merges,
      cells,
      tableProfile,
      processingMode,
      ...degradationReason && { degradationReason },
      capabilities: tableProfile.capabilities,
      charStart,
      charEnd
    });
    charCursor = charEnd + 1;
  }
  const content = contentParts.join("\n");
  const hasLightweightSheet = sheetInfos.some((sheet) => sheet.processingMode === "lightweight");
  const metadata = {
    type: "excel",
    sheetCount: sheetInfos.length,
    processingMode: hasLightweightSheet ? "lightweight" : "standard",
    indexedRowLimit: hasLightweightSheet ? LIGHTWEIGHT_ROW_BLOCK_LIMIT : STANDARD_ROW_BLOCK_LIMIT,
    rowsTruncated: sheetInfos.some((sheet) => sheet.rowsTruncated),
    ...sheetInfos.some((sheet) => sheet.degradationReason) && {
      degradationReason: sheetInfos.map((sheet) => sheet.degradationReason).filter((reason) => Boolean(reason)).join("；")
    },
    sheets: sheetInfos
  };
  console.info(`Excel 解析成功，Sheet 数: ${sheetInfos.length}，文件: ${filePath}`);
  return {
    filePath,
    fileName,
    extension,
    mimeType: documentWorkerProtocol.getMimeType(extension),
    content,
    charCount: content.length,
    parserType: "excel",
    metadata,
    parsedAt: /* @__PURE__ */ new Date()
  };
}
exports.parseExcel = parseExcel;
