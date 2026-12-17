/**
 * 表格交错引文定位（纯函数 DP 闭包，无 IO、无 Word writer 依赖）。
 *
 * 来源：juscite-doc-heuristics-261205-v0.3.24（无许可文件，未授予复制权；业主自有授权范围内取
 * 用）。原文件：`source/out/main/index.js`（打包后 bundle）内 `reviewWordTableRows` /
 * `interleaves` / `locateInterleavedReviewTableRow` / `compactReviewQuote` /
 * `wordComparable` 闭包段（约 33491–33608 行）。
 *
 * P04-W12（A0964）适配：
 * - 输入改为 {rows:[{cells:[{paragraphs:[{text,paragraphIndex}]}]}]}（行/格/段落树，
 *   row/cell→段落编号映射由 docxTrackedChanges.readDocxTableMap 提供；嵌套表由该映射
 *   标 {nested:true}，不把内表内容归错外行）。
 * - 输出唯一行的段落编号区间（first/last 为段落编号）；无匹配/多匹配/超限分别
 *   {status:'not_found'|'ambiguous'|'limit'}，绝不返回首命中伪范围。
 * - 全部上限与唯一性语义原样保留：格数>12 → limit；quote 归一化后 >4000 字符 → limit；
 *   DP 状态转移 >150000 → limit；状态集 >4096 → limit；两格以下或长度和不等 → 该行
 *   不适用；两投影（紧凑/去标点）命中多于一行 → ambiguous；引文归一化后 <12 字符不适用。
 */

/** 原compactReviewQuote：去全部空白 + 曲/直引号归一。 */
export function compactQuote(text) {
  return String(text ?? '').replace(/\s/g, '').replace(/[“”＂]/g, '"').replace(/[‘’＇]/g, "'");
}

/** 原wordComparable：紧凑化再去除常见中英标点。 */
export function looseComparable(text) {
  return compactQuote(text).replace(/[，。；：、,.;:！？!?（）()【】\[\]]/g, '');
}

/**
 * 原interleaves：列交错 DP。返回 true=可交错复原；false=不可能；undefined=超限。
 * cells: 每格归一化后的字符串数组；quote: 归一化后的引文。
 */
export function interleaves(quote, cells) {
  if (cells.length < 2 || cells.reduce((sum, cell) => sum + cell.length, 0) !== quote.length) return false;
  if (cells.length > 12 || quote.length > 4e3) return void 0;
  let states = [cells.map(() => 0)], transitions = 0;
  for (let position = 0; position < quote.length; position++) {
    const next = new Map();
    for (const state of states) for (let cell = 0; cell < cells.length; cell++) {
      if (++transitions > 15e4) return void 0;
      if (cells[cell][state[cell]] !== quote[position]) continue;
      const advanced = [...state];
      advanced[cell]++;
      next.set(advanced.join(','), advanced);
      if (next.size > 4096) return void 0;
    }
    if (!next.size) return false;
    states = [...next.values()];
  }
  return true;
}

/**
 * 在表格行集中定位唯一命中引文的行。
 * @param {{rows: Array<{cells: Array<{paragraphs: Array<{text: string, paragraphIndex: number}>}>}>}} table
 * @param {string} quote 原文引文（函数内部自行归一化）
 * @returns {{status:'not_found'|'ambiguous'|'limit', row?:{rowIndex:number, first:number, last:number}}}
 *   found 成功时不叫 status:'found' 而是带 row；唯一行才返回区间，绝不首命中。
 */
export function locateTableQuote(table, quote) {
  const rows = Array.isArray(table?.rows) ? table.rows : [];
  const compact = compactQuote(quote);
  const loose = looseComparable(quote);
  if (loose.length < 12) return { status: 'not_found' }; // 原 <12 字符不适用交错法
  const matches = new Map();
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex];
    const paragraphs = (row.cells || []).flatMap(cell => (cell.paragraphs || []).map(p => ({
      text: String(p?.text ?? ''),
      paragraphIndex: Number(p?.paragraphIndex),
    }))).filter(p => Number.isFinite(p.paragraphIndex));
    // 原语义：两投影各试一次（紧凑 / 去标点）；任一投影超限立即 limit。
    for (const [normalize, needle] of [[compactQuote, compact], [looseComparable, loose]]) {
      const cells = (row.cells || [])
        .map(cell => (cell.paragraphs || []).map(p => normalize(p?.text ?? '')).join(''))
        .filter(Boolean);
      const matched = interleaves(needle, cells);
      if (matched === void 0) return { status: 'limit' };
      if (!matched) continue;
      const indexes = paragraphs.filter(p => normalize(p.text) !== '').map(p => p.paragraphIndex);
      if (!indexes.length) continue;
      const first = indexes[0], last = indexes[indexes.length - 1];
      matches.set(`${first}:${last}`, { rowIndex, first, last });
      if (matches.size > 1) return { status: 'ambiguous' };
    }
  }
  return matches.size === 1
    ? { status: 'found', row: [...matches.values()][0] }
    : { status: 'not_found' };
}

/**
 * 唯一行序号便捷出口：唯一命中返回 rowIndex，否则 null（ambiguous/limit/not_found）。
 * 需要准确原因时用 locateTableQuote。
 */
export function uniqueRowIndex(table, quote) {
  const located = locateTableQuote(table, quote);
  return located.status === 'found' ? located.row.rowIndex : null;
}
