"use strict";
function columnIndexToName(index) {
  if (!Number.isInteger(index) || index < 0) {
    throw new Error(`Invalid zero-based column index: ${index}`);
  }
  let value = index + 1;
  let name = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }
  return name;
}
function formatCellAddress(rowIndex, colIndex) {
  if (!Number.isInteger(rowIndex) || rowIndex < 0) {
    throw new Error(`Invalid zero-based row index: ${rowIndex}`);
  }
  return `${columnIndexToName(colIndex)}${rowIndex + 1}`;
}
function formatCellRange(range) {
  const start = formatCellAddress(range.rowStart, range.colStart);
  const end = formatCellAddress(range.rowEnd, range.colEnd);
  return start === end ? start : `${start}:${end}`;
}
const SUMMARY_PATTERN = /^(合\s*计|小\s*计|总\s*计|合计数|总计数)[:：\s]*/u;
const NOTE_PATTERN = /^(备注|说明|注|附注|提示|导出时间|生成时间|制表|单位)[:：\s]/u;
const DATE_PATTERN = /^\d{4}[-/.年]\d{1,2}([-/.月]\d{1,2}日?)?$/u;
const NUMBER_PATTERN = /^[-+]?\d{1,3}(,\d{3})*(\.\d+)?$|^[-+]?\d+(\.\d+)?$/u;
function normalizeCell$1(cell) {
  return String(cell ?? "").trim();
}
function normalizeRow(row) {
  return row.map(normalizeCell$1);
}
function nonEmptyCells(row) {
  return row.map(normalizeCell$1).filter(Boolean);
}
function joinedRowText(row) {
  return nonEmptyCells(row).join(" ");
}
function hasText$1(cell) {
  return /[\p{Script=Han}A-Za-z]/u.test(cell);
}
function isNumericLike(cell) {
  const value = cell.replace(/[¥￥元,%％\s]/g, "");
  return NUMBER_PATTERN.test(value);
}
function isDateLike$1(cell) {
  return DATE_PATTERN.test(cell) || !Number.isNaN(Date.parse(cell)) && /\d/.test(cell);
}
function isBlankRow(row) {
  return nonEmptyCells(row).length === 0;
}
function isSingleCellTextRow(row) {
  const cells = nonEmptyCells(row);
  return cells.length === 1 && hasText$1(cells[0]);
}
function isNoteRow(row) {
  const text = joinedRowText(row);
  if (!text) return false;
  if (NOTE_PATTERN.test(text)) return true;
  return isSingleCellTextRow(row) && text.length >= 12;
}
function isSummaryRow(row) {
  const cells = nonEmptyCells(row);
  if (cells.length === 0) return false;
  return cells.some((cell) => SUMMARY_PATTERN.test(cell));
}
function scoreHeaderCandidate(row, nextRows) {
  const cells = normalizeRow(row);
  const filled = nonEmptyCells(cells);
  if (filled.length < 2) return 0;
  if (isSummaryRow(cells) || isNoteRow(cells)) return 0;
  const textCells = filled.filter(hasText$1).length;
  const numericCells = filled.filter(isNumericLike).length;
  const uniqueCount = new Set(filled.map((cell) => cell.toLowerCase())).size;
  const nextDataRows = nextRows.filter((nextRow) => {
    const nextFilled = nonEmptyCells(nextRow);
    if (nextFilled.length < Math.min(2, filled.length)) return false;
    if (isSummaryRow(nextRow) || isNoteRow(nextRow)) return false;
    return nextFilled.some((cell) => isNumericLike(cell) || isDateLike$1(cell));
  }).length;
  let score = 0;
  score += textCells * 2;
  score += uniqueCount >= filled.length ? 2 : 0;
  score += numericCells === 0 ? 2 : -2;
  score += nextDataRows * 2;
  score += filled.length >= 3 ? 1 : 0;
  return score;
}
function findHeaderRowIndex(rows) {
  const searchLimit = Math.min(rows.length, 20);
  let bestIndex = null;
  let bestScore = 0;
  for (let index = 0; index < searchLimit; index += 1) {
    const row = normalizeRow(rows[index] ?? []);
    const score = scoreHeaderCandidate(row, rows.slice(index + 1, index + 6).map(normalizeRow));
    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  }
  return bestIndex !== null && bestScore >= 7 ? bestIndex : null;
}
function buildFallbackText(row) {
  const text = nonEmptyCells(row).join(" | ");
  return text || null;
}
function buildSemanticRowText(headers, row) {
  const parts = normalizeRow(row).map((cell, index) => {
    if (!cell) return null;
    const header = headers[index]?.trim();
    return header ? `${header}: ${cell}` : cell;
  }).filter((part) => Boolean(part));
  return parts.length > 0 ? parts.join("；") : null;
}
function classifyStructuredRow(row, rowIndex, headerRowIndex) {
  if (isBlankRow(row)) return "blank";
  if (rowIndex < headerRowIndex) return isNoteRow(row) ? "description" : "title";
  if (rowIndex === headerRowIndex) return "header";
  if (isSummaryRow(row)) return "summary";
  if (isNoteRow(row)) return "note";
  return "data";
}
function classifyFallbackRow(row) {
  if (isBlankRow(row)) return "blank";
  if (isSummaryRow(row)) return "summary";
  if (isNoteRow(row)) return "note";
  return "data";
}
function inferSheetTable(rows) {
  const normalizedRows = rows.map(normalizeRow);
  const headerRowIndex = findHeaderRowIndex(normalizedRows);
  if (headerRowIndex === null) {
    return {
      mode: "fallback",
      headerRowIndex: null,
      headers: [],
      reason: "未识别到可靠表头",
      rows: normalizedRows.map((row, rowIndex) => ({
        rowIndex,
        role: classifyFallbackRow(row),
        cells: row,
        semanticText: buildFallbackText(row)
      }))
    };
  }
  const headers = normalizedRows[headerRowIndex];
  return {
    mode: "structured",
    headerRowIndex,
    headers,
    rows: normalizedRows.map((row, rowIndex) => {
      const role = classifyStructuredRow(row, rowIndex, headerRowIndex);
      return {
        rowIndex,
        role,
        cells: row,
        semanticText: role === "data" ? buildSemanticRowText(headers, row) : buildFallbackText(row)
      };
    })
  };
}
const HEADER_PATTERNS = {
  date: /(日期|时间|发生日|交易日|付款日|收款日|date|time)/iu,
  amount: /(金额|收入|支出|借方|贷方|收款|付款|转账|余额|费用|价款|本金|利息|总额|amount|debit|credit|balance|fee|price)/iu,
  party: /(对方|户名|名称|主体|当事人|客户|供应商|收款人|付款人|单位|公司|姓名|参与方|party|name|counterparty)/iu,
  description: /(摘要|备注|说明|用途|事由|事件|内容|描述|依据|类型|summary|description|memo|remark|event)/iu,
  evidenceName: /(证据名称|材料名称|文件名称|附件名称|凭证名称|证据|材料|文件|附件|evidence)/iu,
  evidencePurpose: /(证明目的|证明对象|证明内容|待证事实|purpose)/iu,
  identifier: /(编号|序号|页码|案号|单号|流水号|凭证号|账号|卡号|id|no\.?|number|code)/iu
};
const DATE_VALUE_PATTERN = /^(\d{4}[-/.年]\d{1,2}([-/.月]\d{1,2}日?)?|\d{8})$/u;
const AMOUNT_VALUE_PATTERN = /^[-+]?[¥￥]?\d{1,3}(,\d{3})*(\.\d+)?(元|万元|%|％)?$|^[-+]?[¥￥]?\d+(\.\d+)?(元|万元|%|％)?$/u;
const IDENTIFIER_VALUE_PATTERN = /^[A-Za-z0-9_\-./（）()第号页]{1,32}$/u;
function normalizeCell(value) {
  return String(value ?? "").trim();
}
function confidence(value) {
  return Math.max(0, Math.min(1, Number(value.toFixed(2))));
}
function rate(count, total) {
  return total <= 0 ? 0 : count / total;
}
function isAmountLike(value) {
  return AMOUNT_VALUE_PATTERN.test(value.replace(/[\s,]/g, ""));
}
function isDateLike(value) {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (DATE_VALUE_PATTERN.test(trimmed)) return true;
  return /\d/.test(trimmed) && /[-/.年月日]/u.test(trimmed) && !Number.isNaN(Date.parse(trimmed));
}
function isIdentifierLike(value) {
  return IDENTIFIER_VALUE_PATTERN.test(value.trim());
}
function hasText(value) {
  return /[\p{Script=Han}A-Za-z]/u.test(value);
}
function capability(status, reason) {
  return { status, reason };
}
function unavailableCapabilities(reason) {
  return {
    amountAggregation: capability("unavailable", reason),
    dateFiltering: capability("unavailable", reason),
    partyGrouping: capability("unavailable", reason),
    evidenceCandidateExtraction: capability("unavailable", reason),
    timelineCandidateExtraction: capability("unavailable", reason)
  };
}
function chooseSemanticType(input) {
  const { header, amountRate, dateRate, identifierRate, textRate } = input;
  if (HEADER_PATTERNS.evidencePurpose.test(header))
    return { semanticType: "evidencePurpose", confidence: 0.9, reasons: ["表头匹配证明目的"] };
  if (HEADER_PATTERNS.evidenceName.test(header))
    return { semanticType: "evidenceName", confidence: 0.9, reasons: ["表头匹配证据/材料名称"] };
  if (HEADER_PATTERNS.date.test(header))
    return {
      semanticType: "date",
      confidence: dateRate >= 0.5 ? 0.85 : 0.55,
      reasons: [dateRate >= 0.5 ? "表头匹配日期且样本可解析" : "表头像日期但样本解析率不足"]
    };
  if (HEADER_PATTERNS.amount.test(header))
    return {
      semanticType: "amount",
      confidence: amountRate >= 0.5 ? 0.85 : 0.55,
      reasons: [amountRate >= 0.5 ? "表头匹配金额且样本可解析" : "表头像金额但样本解析率不足"]
    };
  if (HEADER_PATTERNS.party.test(header) && textRate >= 0.4)
    return { semanticType: "party", confidence: 0.8, reasons: ["表头匹配主体/名称"] };
  if (HEADER_PATTERNS.description.test(header) && textRate >= 0.3)
    return { semanticType: "description", confidence: 0.75, reasons: ["表头匹配描述/摘要"] };
  if (HEADER_PATTERNS.identifier.test(header) || identifierRate >= 0.8 && amountRate < 0.5)
    return { semanticType: "identifier", confidence: 0.7, reasons: ["表头或样本匹配编号/页码"] };
  if (dateRate >= 0.85)
    return {
      semanticType: "date",
      confidence: 0.6,
      reasons: ["样本主要为日期，但表头缺少日期语义"]
    };
  if (amountRate >= 0.85 && textRate < 0.2)
    return {
      semanticType: "unknown",
      confidence: 0.45,
      reasons: ["样本主要为数值，但表头缺少金额语义"]
    };
  if (textRate >= 0.5)
    return { semanticType: "description", confidence: 0.45, reasons: ["样本主要为文本"] };
  return { semanticType: "unknown", confidence: 0.2, reasons: ["缺少稳定语义线索"] };
}
function buildColumnProfiles(headers, dataRows) {
  const columnCount = Math.max(headers.length, ...dataRows.map((row) => row.length), 0);
  return Array.from({ length: columnCount }, (_, index) => {
    const header = normalizeCell(headers[index] || `列${index + 1}`);
    const values = dataRows.map((row) => normalizeCell(row[index])).filter(Boolean);
    const nonEmptyRate = confidence(rate(values.length, Math.max(dataRows.length, 1)));
    const amountRate = rate(values.filter(isAmountLike).length, values.length);
    const dateRate = rate(values.filter(isDateLike).length, values.length);
    const identifierRate = rate(values.filter(isIdentifierLike).length, values.length);
    const textRate = rate(values.filter(hasText).length, values.length);
    const semantic = chooseSemanticType({ header, amountRate, dateRate, identifierRate, textRate });
    const parseRate = semantic.semanticType === "amount" ? amountRate : semantic.semanticType === "date" ? dateRate : semantic.semanticType === "identifier" ? identifierRate : nonEmptyRate;
    return {
      index,
      header,
      semanticType: semantic.semanticType,
      confidence: confidence(semantic.confidence * Math.max(nonEmptyRate, 0.5)),
      nonEmptyRate,
      parseSuccessRate: confidence(parseRate),
      sampleValues: values.slice(0, 3),
      reasons: semantic.reasons
    };
  });
}
function columnsOf(columns, type) {
  return columns.filter((column) => column.semanticType === type && column.confidence >= 0.4);
}
function hasColumn(columns, type) {
  return columnsOf(columns, type).length > 0;
}
function sampleDowngrade(value, sampled) {
  if (!sampled || value.status === "unavailable") return value;
  return capability("cautious", `${value.reason}；当前仅基于截断样本，需谨慎使用`);
}
function buildCapabilities(columns, sampled, structured) {
  if (!structured) return unavailableCapabilities("未识别可靠表头，结构化能力不可用");
  const amountColumns = columnsOf(columns, "amount");
  const dateColumns = columnsOf(columns, "date");
  const partyColumns = columnsOf(columns, "party");
  const descriptionColumns = columnsOf(columns, "description");
  const evidenceNameColumns = columnsOf(columns, "evidenceName");
  const evidencePurposeColumns = columnsOf(columns, "evidencePurpose");
  const matrix = {
    amountAggregation: amountColumns.length === 0 ? capability("unavailable", "未识别可靠金额列") : amountColumns.length === 1 ? capability(
      "available",
      `识别到金额列「${amountColumns[0].header}」，仅表示后续受控工具可考虑使用`
    ) : capability(
      "cautious",
      `识别到多个金额列：${amountColumns.map((column) => column.header).join("、")}，需确认统计口径`
    ),
    dateFiltering: dateColumns.length > 0 ? capability("available", `识别到日期列「${dateColumns[0].header}」`) : capability("unavailable", "未识别可靠日期列"),
    partyGrouping: partyColumns.length > 0 ? capability("available", `识别到主体列「${partyColumns[0].header}」`) : capability("unavailable", "未识别可靠主体/名称列"),
    evidenceCandidateExtraction: evidenceNameColumns.length > 0 && evidencePurposeColumns.length > 0 ? capability("available", "识别到证据名称与证明目的列，可作为证据候选来源") : evidenceNameColumns.length > 0 ? capability("cautious", "识别到证据/材料名称列，但证明目的列不足") : capability("unavailable", "未识别证据目录关键列"),
    timelineCandidateExtraction: dateColumns.length > 0 && descriptionColumns.length > 0 ? capability("available", "识别到日期列与事件/描述列，可作为时间线候选来源") : dateColumns.length > 0 ? capability("cautious", "识别到日期列，但事件/描述列不足") : capability("unavailable", "未识别时间线关键日期列")
  };
  return {
    amountAggregation: sampleDowngrade(matrix.amountAggregation, sampled),
    dateFiltering: sampleDowngrade(matrix.dateFiltering, sampled),
    partyGrouping: sampleDowngrade(matrix.partyGrouping, sampled),
    evidenceCandidateExtraction: sampleDowngrade(matrix.evidenceCandidateExtraction, sampled),
    timelineCandidateExtraction: sampleDowngrade(matrix.timelineCandidateExtraction, sampled)
  };
}
function buildSummary(profile) {
  const types = Array.from(
    new Set(
      profile.columns.filter((column) => column.semanticType !== "unknown" && column.confidence >= 0.5).map((column) => column.semanticType)
    )
  );
  const capabilities = Object.entries(profile.capabilities).filter(([, item]) => item.status !== "unavailable").map(([name, item]) => `${name}:${item.status}`);
  return [
    `表格画像：${profile.mode === "structured" ? "结构化表" : "低置信表"}，${profile.columns.length} 列，${profile.dataRowCount} 行数据`,
    types.length > 0 ? `识别列类型：${types.join("、")}` : "未识别稳定列类型",
    capabilities.length > 0 ? `能力边界：${capabilities.join("、")}` : "结构化能力不可用",
    profile.risks.length > 0 ? `风险：${profile.risks.slice(0, 2).join("；")}` : null
  ].filter((part) => Boolean(part)).join("；");
}
function profileSpreadsheetTable(input) {
  const inference = input.inference ?? inferSheetTable(input.rows);
  const dataRows = inference.rows.filter((row) => row.role === "data").map((row) => row.cells);
  const headers = inference.headers.length > 0 ? inference.headers : Array.from(
    { length: Math.max(...input.rows.map((row) => row.length), 0) },
    (_, index) => `列${index + 1}`
  );
  const columns = buildColumnProfiles(headers, dataRows);
  const sampled = Boolean(
    input.rowsTruncated || input.processingMode === "lightweight" || input.hasMerges
  );
  const amountColumnCount = columnsOf(columns, "amount").length;
  const risks = [
    ...inference.mode === "fallback" ? ["未识别可靠表头"] : [],
    ...input.rowsTruncated ? ["Sheet 行数据已截断，画像仅基于样本"] : [],
    ...input.processingMode === "lightweight" ? ["Sheet 处于轻量处理模式"] : [],
    ...input.hasMerges ? ["检测到合并单元格，可能存在多级表头或复杂结构"] : [],
    ...amountColumnCount > 1 ? ["存在多个金额候选列，统计口径需要用户确认"] : []
  ];
  const profileBase = {
    mode: inference.mode,
    headerRowIndex: inference.headerRowIndex,
    dataRowCount: dataRows.length,
    sampledRowCount: input.rows.length,
    structureConfidence: inference.mode === "structured" ? confidence(
      0.6 + Math.min(columns.filter((column) => column.confidence >= 0.5).length, 4) * 0.08 - risks.length * 0.05
    ) : 0.2,
    columns,
    capabilities: buildCapabilities(columns, sampled, inference.mode === "structured"),
    risks
  };
  return { ...profileBase, summary: buildSummary(profileBase) };
}
function isFinancialTableProfile(profile) {
  const isEvidenceCatalog = hasColumn(profile.columns, "evidenceName") || hasColumn(profile.columns, "evidencePurpose");
  return !isEvidenceCatalog && hasColumn(profile.columns, "amount") && (hasColumn(profile.columns, "date") || hasColumn(profile.columns, "party") || hasColumn(profile.columns, "description"));
}
exports.formatCellRange = formatCellRange;
exports.inferSheetTable = inferSheetTable;
exports.isFinancialTableProfile = isFinancialTableProfile;
exports.profileSpreadsheetTable = profileSpreadsheetTable;
