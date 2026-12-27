/**
 * Reading-order reconstruction for positioned PDF text items via XY-cut column splitting.
 */
import { MAX_SPLIT_DEPTH } from './lib/shared.js';

const MIN_GUTTER_PT = 12;
const MIN_GUTTER_EM = 1.2;
const MIN_ROWS_TO_SPLIT = 4;
const MIN_ROWS_PER_COLUMN = 3;
const MAX_GUTTER_CROSSING_SHARE = 0.2;

export function orderTextItemLines(items) {
  if (!items.length) return [];
  const all = items.map((_, index) => index);
  return orderRegion(items, groupIntoRows(items, all), 0);
}

function groupIntoRows(items, indices) {
  const byBaseline = indices.slice().sort((a, b) => items[b].y - items[a].y || items[a].x - items[b].x);
  const rows = [];
  let current = [];
  let currentY = null;
  let currentH = 0;
  for (const index of byBaseline) {
    const item = items[index];
    if (currentY === null || Math.abs(item.y - currentY) > Math.max(2, currentH * 0.5)) {
      current = [];
      rows.push(current);
      currentY = item.y;
      currentH = item.h;
    }
    current.push(index);
  }
  for (const row of rows) row.sort((a, b) => items[a].x - items[b].x);
  return rows;
}

function flushBandRows(items, band, gutter, depth, ordered) {
  if (!band.length) return;
  const left = [];
  const right = [];
  for (const row of band) {
    for (const index of row) (items[index].x < gutter.start ? left : right).push(index);
  }
  for (const side of [left, right]) {
    if (!side.length) continue;
    ordered.push(...orderRegion(items, groupIntoRows(items, side), depth + 1));
  }
}

function orderRegion(items, rows, depth) {
  if (depth >= MAX_SPLIT_DEPTH || rows.length < MIN_ROWS_TO_SPLIT) return rows.slice();
  const gutter = findColumnGutter(items, rows);
  if (!gutter) return rows.slice();
  const ordered = [];
  let band = [];
  for (const row of rows) {
    if (crossesGutter(items, row, gutter)) {
      flushBandRows(items, band, gutter, depth, ordered);
      band = [];
      ordered.push(row);
    } else {
      band.push(row);
    }
  }
  flushBandRows(items, band, gutter, depth, ordered);
  return ordered;
}

function crossesGutter(items, row, gutter) {
  return row.some((index) => {
    const item = items[index];
    return item.x < gutter.end && item.x + itemWidth(item) > gutter.start;
  });
}

function itemWidth(item) {
  return Number.isFinite(item.w) ? Math.max(0, item.w) : 0;
}

function buildCoverageProfile(items, rows) {
  let minX = Infinity;
  let maxX = -Infinity;
  const heights = [];
  for (const row of rows) {
    for (const index of row) {
      const item = items[index];
      minX = Math.min(minX, item.x);
      maxX = Math.max(maxX, item.x + itemWidth(item));
      heights.push(item.h);
    }
  }
  if (!(maxX > minX)) return null;
  const span = maxX - minX;
  const bins = Math.min(2048, Math.max(1, Math.ceil(span)));
  const perPoint = bins / span;
  const rowsCovering = new Array(bins).fill(0);
  for (const row of rows) {
    const touched = new Set();
    for (const index of row) {
      const item = items[index];
      const from = Math.max(0, Math.floor((item.x - minX) * perPoint));
      const to = Math.min(bins - 1, Math.ceil((item.x + itemWidth(item) - minX) * perPoint));
      for (let bin = from; bin <= to; bin++) touched.add(bin);
    }
    for (const bin of touched) rowsCovering[bin] += 1;
  }
  return { minX, bins, perPoint, rowsCovering, heights };
}

function findColumnGutter(items, rows) {
  const profile = buildCoverageProfile(items, rows);
  if (!profile) return null;
  const { minX, bins, perPoint, rowsCovering, heights } = profile;
  const minWidth = Math.max(MIN_GUTTER_PT, median(heights) * MIN_GUTTER_EM);
  const maxCrossing = Math.floor(rows.length * MAX_GUTTER_CROSSING_SHARE + 1e-9);
  let best = null;
  let runStart = null;
  for (let bin = 0; bin <= bins; bin++) {
    if (bin < bins && rowsCovering[bin] <= maxCrossing) {
      if (runStart === null) runStart = bin;
      continue;
    }
    if (runStart !== null) {
      if (runStart > 0 && bin < bins) {
        const candidate = { start: minX + runStart / perPoint, end: minX + bin / perPoint };
        if (candidate.end - candidate.start >= minWidth && (!best || candidate.end - candidate.start > best.end - best.start)) {
          best = candidate;
        }
      }
      runStart = null;
    }
  }
  return best && isColumnGutter(items, rows, best) ? best : null;
}

function isColumnGutter(items, rows, gutter) {
  let leftRows = 0, rightRows = 0;
  let leftMin = Infinity, leftMax = -Infinity, rightMin = Infinity, rightMax = -Infinity;
  for (const row of rows) {
    let hasLeft = false, hasRight = false;
    for (const index of row) {
      const item = items[index];
      const end = item.x + itemWidth(item);
      if (item.x < gutter.start) {
        hasLeft = true;
        leftMin = Math.min(leftMin, item.x);
        leftMax = Math.max(leftMax, end);
      } else {
        hasRight = true;
        rightMin = Math.min(rightMin, item.x);
        rightMax = Math.max(rightMax, end);
      }
    }
    if (hasLeft) leftRows += 1;
    if (hasRight) rightRows += 1;
  }
  if (leftRows < MIN_ROWS_PER_COLUMN || rightRows < MIN_ROWS_PER_COLUMN) return false;
  return gutter.end - gutter.start < Math.min(leftMax - leftMin, rightMax - rightMin);
}

function median(values) {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function normalizeLayoutItems(items) {
  const clean = [];
  for (const it of items) {
    const str = it.str ?? '';
    if (!str) continue;
    const t = Array.isArray(it.transform) ? it.transform : [];
    clean.push({
      str,
      x: typeof t[4] === 'number' ? t[4] : 0,
      y: typeof t[5] === 'number' ? t[5] : 0,
      w: typeof it.width === 'number' ? it.width : 0,
      h: Math.abs(typeof t[3] === 'number' ? t[3] : 0) || (typeof it.height === 'number' ? it.height : 0) || 10,
    });
  }
  return clean;
}

function formatLayoutLine(line, lineH, marginX) {
  const charW = Math.max(1, lineH * 0.5);
  const indent = Math.min(24, Math.max(0, Math.round(((line[0]?.x ?? 0) - marginX) / charW)));
  let s = '';
  let prevEnd = null;
  for (const it of line) {
    if (prevEnd !== null) {
      const gap = it.x - prevEnd;
      if (gap > lineH * 2.5) s += ' '.repeat(Math.min(16, Math.max(4, Math.round(gap / charW))));
      else if (gap > lineH * 0.15) s += ' ';
    }
    s += it.str;
    prevEnd = it.x + it.w;
  }
  const trimmed = s.trimEnd();
  return trimmed ? ' '.repeat(indent) + trimmed : '';
}

export function layoutPageText(items) {
  const clean = normalizeLayoutItems(items);
  if (!clean.length) return '';
  const lines = orderTextItemLines(clean).map((line) => line.map((index) => clean[index]));
  const marginX = Math.min(...lines.map((line) => line[0]?.x ?? 0));
  const out = [];
  let prevY = null;
  let prevLineH = null;
  for (const line of lines) {
    const lineH = Math.max(...line.map((c) => c.h));
    if (prevY !== null && prevLineH !== null && Math.abs((line[0]?.y ?? 0) - prevY) > prevLineH * 1.7) {
      out.push('');
    }
    const formatted = formatLayoutLine(line, lineH, marginX);
    if (formatted) out.push(formatted);
    prevY = line[0]?.y ?? prevY;
    prevLineH = lineH;
  }
  return out.join('\n');
}
