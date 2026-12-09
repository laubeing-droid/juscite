/**
 * CSV 解析（纯函数）：编码探测 → 分隔符识别 → RFC4180 记录切分 → 行块输出。
 *
 * 口径：
 * - 编码：BOM → UTF-8 严格解码 → GB18030 回退（回退成功追加 ENCODING_FALLBACK）；
 * - 分隔符：在引号外的前 5 个物理行内统计 `,` `;` `\t` `|`，取出现最多者；
 * - 引号：字段以 `"` 开头时进入引号态，`""` 表示转义引号，引号内允许换行；
 * - 表头：首行全部非空、与次行列数一致、且并非全为数字时判定为表头；
 * - 输出：表头一行 + 每个数据行一个 `table_row` 块，anchor.rowNumber 为 1 基记录号；
 * - 单行超长/总量超限由构建器统一截断并追加 TRUNCATED。
 */
import { B1DocumentBuilder, B1ParseError, B1_DEFAULT_MAX_CHARS } from './types.shared.js';
import { decodeTextBuffer } from './textDecode.shared.js';
export const CSV_MIME_TYPE = 'text/csv';
/** 在引号外统计候选分隔符，选出前 5 个物理行中出现最多的一个 */
export function detectCsvDelimiter(text) {
    const candidates = [',', ';', '\t', '|'];
    const counts = new Map(candidates.map((item) => [item, 0]));
    let inQuotes = false;
    let physicalLines = 0;
    for (let index = 0; index < text.length && physicalLines < 5; index += 1) {
        const char = text[index];
        if (char === '"') {
            inQuotes = !inQuotes;
            continue;
        }
        if (inQuotes)
            continue;
        if (char === '\n') {
            physicalLines += 1;
            continue;
        }
        if (counts.has(char)) {
            const key = char;
            counts.set(key, (counts.get(key) ?? 0) + 1);
        }
    }
    let selected = ',';
    let max = 0;
    for (const candidate of candidates) {
        const count = counts.get(candidate) ?? 0;
        if (count > max) {
            max = count;
            selected = candidate;
        }
    }
    return selected;
}
/** RFC4180 风格记录切分（支持引号内换行与 `""` 转义） */
export function parseCsvRecords(text, delimiter) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    let index = 0;
    while (index < text.length) {
        const char = text[index];
        if (inQuotes) {
            if (char === '"') {
                if (text[index + 1] === '"') {
                    field += '"';
                    index += 2;
                    continue;
                }
                inQuotes = false;
                index += 1;
                continue;
            }
            field += char;
            index += 1;
            continue;
        }
        if (char === '"' && field.length === 0) {
            inQuotes = true;
            index += 1;
            continue;
        }
        if (char === delimiter) {
            row.push(field);
            field = '';
            index += 1;
            continue;
        }
        if (char === '\r' || char === '\n') {
            row.push(field);
            rows.push(row);
            row = [];
            field = '';
            index += char === '\r' && text[index + 1] === '\n' ? 2 : 1;
            continue;
        }
        field += char;
        index += 1;
    }
    if (field.length > 0 || row.length > 0) {
        row.push(field);
        rows.push(row);
    }
    return rows;
}
/** 首行是否像表头 */
export function looksLikeCsvHeader(rows) {
    if (rows.length === 0)
        return false;
    const first = rows[0].map((cell) => cell.trim());
    if (first.length === 0 || first.some((cell) => cell.length === 0))
        return false;
    if (rows.length >= 2 && rows[1].length !== rows[0].length)
        return false;
    const numericCells = first.filter((cell) => Number.isFinite(Number(cell))).length;
    return numericCells < first.length;
}
export function parseCsvBuffer(buffer, fileName = '', maxChars = B1_DEFAULT_MAX_CHARS) {
    if (buffer.length === 0) {
        throw new B1ParseError('EMPTY_FILE', 'CSV 文件为空', fileName);
    }
    const decoded = decodeTextBuffer(buffer);
    if (!decoded.text.trim()) {
        throw new B1ParseError('EMPTY_CONTENT', 'CSV 文件没有可导入的内容', fileName);
    }
    const delimiter = detectCsvDelimiter(decoded.text);
    const records = parseCsvRecords(decoded.text, delimiter).filter((row) => row.some((cell) => cell.trim().length > 0));
    if (records.length === 0) {
        throw new B1ParseError('EMPTY_CONTENT', 'CSV 文件没有可导入的内容', fileName);
    }
    const hasHeader = looksLikeCsvHeader(records);
    const headerRow = hasHeader ? records[0] : null;
    const dataRows = hasHeader ? records.slice(1) : records;
    if (dataRows.length === 0) {
        throw new B1ParseError('EMPTY_CONTENT', 'CSV 只有表头，没有数据行', fileName);
    }
    const columnCount = Math.max(...records.map((row) => row.length));
    const builder = new B1DocumentBuilder('csv', CSV_MIME_TYPE, maxChars);
    if (headerRow) {
        builder.addBlock('line', headerRow.join('\t'), { rowNumber: 1 });
    }
    for (let index = 0; index < dataRows.length; index += 1) {
        const rowNumber = (hasHeader ? 2 : 1) + index;
        const line = normalizeCells(dataRows[index]);
        const keepGoing = builder.addBlock('table_row', line, { rowNumber });
        if (!keepGoing)
            break;
    }
    if (decoded.fallbackUsed) {
        builder.addWarning('ENCODING_FALLBACK', `文件不是有效 UTF-8，已按 ${decoded.encoding} 解码；如出现乱码请转存为 UTF-8 后重试`);
    }
    return builder.build({
        encoding: decoded.encoding,
        fallbackEncoding: decoded.fallbackUsed,
        delimiter,
        rowCount: dataRows.length,
        columnCount,
        hasHeader,
        headers: headerRow
    });
}
function normalizeCells(cells) {
    return cells
        .map((cell) => cell.replace(/\r?\n/g, ' ').replace(/\t/g, ' ').trim())
        .join('\t');
}
