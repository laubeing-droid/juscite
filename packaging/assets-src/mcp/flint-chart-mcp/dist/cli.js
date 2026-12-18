#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { readFileSync, existsSync, statSync, realpathSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { RootsListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { registerAppTool, registerAppResource, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { CHART_UPDATE_OPS, DEPRECATED_UPDATE_OPS, INTERACTION_PRESET_TYPES, stripPrivateKeys, setTextMeasurer, validateChart as validateChart$1, DEFAULT_MAX_CANVAS_DIM, DEFAULT_MAX_DATA_ROWS, cjsAllTemplateDefs, ecAllTemplateDefs, vlAllTemplateDefs, supportedInteractionPresets, listInteractionPresets as listInteractionPresets$1, listThemePresets, THEME_PRESETS, assembleForBackend as assembleForBackend$1, withBundledBoundaries, injectCanvasFurnitureSVG, readCanvasFurniture, drawsAsTable, validateLinks, isMeasureType } from 'flint-chart';
import { join, dirname, isAbsolute, extname, resolve, basename } from 'path';
import { randomBytes } from 'crypto';
import { createServer as createServer$1 } from 'http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

var MAX_DATA_FILE_BYTES = 10 * 1024 * 1024;
function resolveDataSource(input, options = {}) {
  const data = input.data;
  if (data == null || typeof data !== "object") {
    return input;
  }
  if (Array.isArray(data.values)) {
    if (typeof data.url === "string") {
      throw new Error("input.data must provide either values or url, not both");
    }
    assertRowLimit(data.values, options.maxDataRows);
    assertRowObjects(data.values);
    return input;
  }
  if (typeof data.url !== "string" || !data.url.trim()) {
    return input;
  }
  if (isRemoteReference(data.url)) {
    throw new Error(
      "remote data.url fetching is disabled in this server; use inline data.values or a local file path"
    );
  }
  if (options.disableFileReference) {
    throw new Error(
      "local data.url file references are disabled on this server; pass the rows inline with data.values instead"
    );
  }
  const filePath = resolveTrustedDataPath(data.url, options.cwd, options.roots);
  const rows = readLocalRows(filePath, options);
  return { ...input, data: { values: rows } };
}
function isRemoteReference(rawUrl) {
  if (!/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(rawUrl.trim())) return false;
  return new URL(rawUrl).protocol !== "file:";
}
function resolveTrustedDataPath(rawUrl, cwd, roots) {
  const candidatePaths = trustedReferenceToPaths(rawUrl.trim(), cwd, roots);
  let lastError;
  for (const candidatePath of candidatePaths) {
    try {
      const stats = statSync(candidatePath);
      if (!stats.isFile()) {
        throw new Error(`data.url must point to a file: ${rawUrl}`);
      }
      return realpathSync(candidatePath);
    } catch (err) {
      lastError = err;
    }
  }
  if (lastError instanceof Error && !/no such file or directory/i.test(lastError.message)) {
    throw lastError;
  }
  const hint = isAbsolute(rawUrl.trim()) ? "" : "; pass an absolute path";
  throw new Error(
    `data.url local file not found: ${rawUrl} (looked in: ${candidatePaths.join(", ")})${hint}`
  );
}
function trustedReferenceToPaths(rawReference, cwd, roots = []) {
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(rawReference)) {
    const parsedUrl = new URL(rawReference);
    if (parsedUrl.protocol !== "file:") {
      throw new Error(
        "remote data.url fetching is disabled in this server; use inline data.values or a local file path"
      );
    }
    return [fileURLToPath(parsedUrl)];
  }
  if (cwd) return [resolve(cwd, rawReference)];
  if (isAbsolute(rawReference)) return [rawReference];
  return [.../* @__PURE__ */ new Set([...roots.map((root) => resolve(root, rawReference)), resolve(rawReference)])];
}
function readLocalRows(filePath, options) {
  const maxFileBytes = options.maxDataFileBytes ?? MAX_DATA_FILE_BYTES;
  const stats = statSync(filePath);
  if (stats.size > maxFileBytes) {
    throw new Error(
      `data file is ${stats.size} bytes, exceeding the limit of ${maxFileBytes}`
    );
  }
  const text = readFileSync(filePath, "utf8");
  const extension = extname(filePath).toLowerCase();
  let rows;
  if (extension === ".json") {
    rows = parseJsonRows(text);
  } else if (extension === ".csv") {
    rows = parseDelimitedRows(text, ",");
  } else if (extension === ".tsv") {
    rows = parseDelimitedRows(text, "	");
  } else {
    throw new Error("data.url local files must be .json, .csv, or .tsv");
  }
  assertRowLimit(rows, options.maxDataRows);
  return assertRowObjects(rows);
}
function parseJsonRows(text) {
  const parsed = JSON.parse(text);
  if (Array.isArray(parsed)) {
    return parsed;
  }
  if (parsed != null && typeof parsed === "object") {
    const objectValue = parsed;
    if (Array.isArray(objectValue.values)) return objectValue.values;
    if (Array.isArray(objectValue.data)) return objectValue.data;
    if (Array.isArray(objectValue.data?.values)) return objectValue.data.values;
  }
  throw new Error("JSON data files must contain an array of row objects");
}
function parseDelimitedRows(text, delimiter) {
  const records = parseDelimitedRecords(text, delimiter).filter(
    (record) => record.some((field) => field.trim() !== "")
  );
  if (records.length === 0) return [];
  const headers = records[0].map((header, index) => {
    const trimmedHeader = header.replace(/^\uFEFF/, "").trim();
    if (!trimmedHeader) {
      throw new Error(`data file has an empty header at column ${index + 1}`);
    }
    return trimmedHeader;
  });
  const duplicateHeaders = headers.filter(
    (header, index) => headers.indexOf(header) !== index
  );
  if (duplicateHeaders.length > 0) {
    throw new Error(`data file has duplicate headers: ${duplicateHeaders.join(", ")}`);
  }
  return records.slice(1).map((record) => {
    const row = {};
    headers.forEach((header, columnIndex) => {
      row[header] = coerceDelimitedValue(record[columnIndex] ?? "");
    });
    return row;
  });
}
function parseDelimitedRecords(text, delimiter) {
  const records = [];
  let record = [];
  let field = "";
  let inQuotes = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    const nextChar = text[index + 1];
    if (inQuotes) {
      if (char === '"' && nextChar === '"') {
        field += '"';
        index++;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      inQuotes = true;
    } else if (char === delimiter) {
      record.push(field);
      field = "";
    } else if (char === "\n") {
      record.push(field);
      records.push(record);
      record = [];
      field = "";
    } else if (char === "\r") {
      if (nextChar === "\n") index++;
      record.push(field);
      records.push(record);
      record = [];
      field = "";
    } else {
      field += char;
    }
  }
  record.push(field);
  records.push(record);
  return records;
}
function coerceDelimitedValue(value) {
  const trimmedValue = value.trim();
  if (trimmedValue === "") return null;
  const lowerValue = trimmedValue.toLowerCase();
  if (lowerValue === "true") return true;
  if (lowerValue === "false") return false;
  if (/^-?(?:\d+|\d*\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmedValue)) {
    return Number(trimmedValue);
  }
  return trimmedValue;
}
function assertRowLimit(rows, maxDataRows) {
  if (typeof maxDataRows === "number" && rows.length > maxDataRows) {
    throw new Error(
      `data has ${rows.length} rows, exceeding the limit of ${maxDataRows}`
    );
  }
}
function assertRowObjects(rows) {
  for (const [rowIndex, row] of rows.entries()) {
    if (row == null || typeof row !== "object" || Array.isArray(row)) {
      throw new Error(`data row ${rowIndex + 1} must be an object`);
    }
  }
  return rows;
}

// src/render/assemble.ts
var MAX_DATA_ROWS = DEFAULT_MAX_DATA_ROWS;
var MAX_CANVAS_DIM = DEFAULT_MAX_CANVAS_DIM;
var INPUT_CAPS = {
  maxDataRows: MAX_DATA_ROWS,
  maxCanvasDim: MAX_CANVAS_DIM
};
function resolveInput(input, options = {}) {
  if (input == null || typeof input !== "object") {
    throw new Error("input must be a ChartAssemblyInput object");
  }
  return resolveDataSource(input, { ...options, maxDataRows: MAX_DATA_ROWS });
}
function assembleForBackend(backend, input, options = {}) {
  return assembleForBackend$1(backend, resolveInput(input, options), INPUT_CAPS);
}
var DEFAULT_FONT_FAMILY = "Liberation Sans";
var CHART_FONT_FAMILY = "Arial, 'Helvetica Neue', Helvetica, 'Liberation Sans', Roboto, sans-serif";
var SANS_ALIASES = ["sans-serif", "Arial", "Helvetica", "Helvetica Neue", "Liberation Sans"];
var SANS_FONTS = [
  { file: "LiberationSans-Regular.ttf", weight: "normal" },
  { file: "LiberationSans-Bold.ttf", weight: "bold" }
];
var FALLBACK_FONTS = ["DejaVuSans.ttf", "DejaVuSans-Bold.ttf"];
var FONT_FILES = [...SANS_FONTS.map((f) => f.file), ...FALLBACK_FONTS];
var fontDirCache = null;
function getFontDir() {
  if (fontDirCache) return fontDirCache;
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i++) {
    const candidate = join(dir, "assets", "fonts");
    if (existsSync(join(candidate, FONT_FILES[0]))) {
      fontDirCache = candidate;
      return candidate;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  fontDirCache = join(process.cwd(), "assets", "fonts");
  return fontDirCache;
}
function getFontFiles() {
  const dir = getFontDir();
  return FONT_FILES.map((f) => join(dir, f)).filter((p) => existsSync(p));
}
var vegaTextMetricsInstalled = false;
async function installVegaTextMetrics(vega) {
  if (vegaTextMetricsInstalled) return;
  let napiCanvas;
  try {
    napiCanvas = await import('@napi-rs/canvas');
  } catch {
    return;
  }
  registerNapiFonts(napiCanvas);
  const ctx = napiCanvas.createCanvas(64, 64).getContext("2d");
  vega.textMetrics.width = (item, text) => {
    ctx.font = vega.font(item);
    return ctx.measureText(String(text ?? "")).width;
  };
  vegaTextMetricsInstalled = true;
}
var flintTextMeasurerInstalled = false;
async function installFlintTextMeasurer() {
  if (flintTextMeasurerInstalled) return;
  let napiCanvas;
  try {
    napiCanvas = await import('@napi-rs/canvas');
  } catch {
    return;
  }
  registerNapiFonts(napiCanvas);
  const ctx = napiCanvas.createCanvas(64, 64).getContext("2d");
  const widths = /* @__PURE__ */ new Map();
  setTextMeasurer((fontSize, font, weight, style) => {
    const css = `${style} ${weight} ${fontSize}px ${font}`;
    return (text) => {
      const key = `${css}\0${text}`;
      let width = widths.get(key);
      if (width === void 0) {
        if (widths.size >= 5e4) widths.clear();
        ctx.font = css;
        width = ctx.measureText(String(text ?? "")).width;
        widths.set(key, width);
      }
      return width;
    };
  });
  flintTextMeasurerInstalled = true;
}
var napiRegistered = false;
function registerNapiFonts(napiCanvas) {
  if (napiRegistered || !napiCanvas?.GlobalFonts) return;
  const dir = getFontDir();
  for (const alias of SANS_ALIASES) {
    for (const { file } of SANS_FONTS) {
      const fp = join(dir, file);
      if (!existsSync(fp)) continue;
      try {
        napiCanvas.GlobalFonts.registerFromPath(fp, alias);
      } catch {
      }
    }
  }
  for (const file of FALLBACK_FONTS) {
    const fp = join(dir, file);
    if (!existsSync(fp)) continue;
    try {
      napiCanvas.GlobalFonts.registerFromPath(fp, "DejaVu Sans");
    } catch {
    }
  }
  napiRegistered = true;
}
function resvgFontOption() {
  return {
    fontFiles: getFontFiles(),
    loadSystemFonts: true,
    defaultFontFamily: DEFAULT_FONT_FAMILY
  };
}

// src/render/svg.ts
async function svgToResult(svg, opts) {
  const { backend, format, scale, background, width, height } = opts;
  if (format === "svg") {
    return {
      backend,
      format,
      mimeType: "image/svg+xml",
      svg,
      width,
      height
    };
  }
  const { Resvg } = await import('@resvg/resvg-js');
  const resvg = new Resvg(svg, {
    background,
    font: resvgFontOption(),
    fitTo: scale === 1 ? { mode: "original" } : { mode: "zoom", value: scale }
  });
  const buffer = Buffer.from(resvg.render().asPng());
  return {
    backend,
    format,
    mimeType: "image/png",
    buffer,
    base64: buffer.toString("base64"),
    width,
    height
  };
}

// src/render/vegalite.ts
var DEFAULT_W = 400;
var DEFAULT_H = 320;
function readSvgDimension(svg, attr) {
  const match = svg.match(new RegExp(`<svg[^>]*\\s${attr}="([^"]+)"`, "i"));
  if (!match) return void 0;
  const value = Number.parseFloat(match[1]);
  return Number.isFinite(value) && value > 0 ? Math.round(value) : void 0;
}
async function renderVegaLite(spec, args) {
  const vega = await import('vega');
  const vegaLite = await import('vega-lite');
  await installVegaTextMetrics(vega);
  const config = {
    ...spec.config ?? {},
    font: spec.config?.font ?? CHART_FONT_FAMILY
  };
  const vlSpec = { ...spec, config };
  const compiled = vegaLite.compile(vlSpec).spec;
  const runtime = vega.parse(compiled, { background: args.background });
  const view = new vega.View(runtime, { renderer: "none", loader: withBundledBoundaries(vega.loader()) });
  view.logLevel(vega.Error);
  let svg;
  try {
    await view.runAsync();
    svg = injectCanvasFurnitureSVG(await view.toSVG(), readCanvasFurniture(spec));
  } finally {
    view.finalize();
  }
  const width = readSvgDimension(svg, "width") ?? args.width ?? DEFAULT_W;
  const height = readSvgDimension(svg, "height") ?? args.height ?? DEFAULT_H;
  return svgToResult(svg, {
    backend: "vegalite",
    format: args.format,
    scale: args.scale,
    background: args.background,
    width,
    height
  });
}

// src/render/echarts.ts
var DEFAULT_W2 = 400;
var DEFAULT_H2 = 320;
async function renderECharts(option, args) {
  const echarts = await import('echarts');
  const width = args.width || DEFAULT_W2;
  const height = args.height || DEFAULT_H2;
  const opt = { ...option, animation: false };
  if (!opt.backgroundColor) opt.backgroundColor = args.background;
  const chart = echarts.init(null, null, {
    renderer: "svg",
    ssr: true,
    width,
    height
  });
  let svg;
  try {
    chart.setOption(opt);
    svg = chart.renderToSVGString();
  } finally {
    chart.dispose();
  }
  return svgToResult(svg, {
    backend: "echarts",
    format: args.format,
    scale: args.scale,
    background: args.background,
    width,
    height
  });
}

// src/render/chartjs.ts
var DEFAULT_W3 = 400;
var DEFAULT_H3 = 320;
async function renderChartjs(config, args) {
  const napiCanvas = await import('@napi-rs/canvas');
  registerNapiFonts(napiCanvas);
  const { createCanvas } = napiCanvas;
  const chartjs = await import('chart.js/auto');
  const Chart = chartjs.default ?? chartjs.Chart ?? chartjs;
  const width = args.width || DEFAULT_W3;
  const height = args.height || DEFAULT_H3;
  const scale = args.scale > 0 ? args.scale : 1;
  const canvas = createCanvas(Math.round(width * scale), Math.round(height * scale));
  canvas.style = {};
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = args.background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const merged = {
    ...config,
    options: {
      ...config.options ?? {},
      responsive: false,
      maintainAspectRatio: false,
      animation: false,
      devicePixelRatio: scale
    }
  };
  const chart = new Chart(canvas, merged);
  let buffer;
  try {
    chart.draw();
    buffer = Buffer.from(canvas.toBuffer("image/png"));
  } finally {
    chart.destroy();
  }
  return {
    backend: "chartjs",
    format: "png",
    mimeType: "image/png",
    buffer,
    base64: buffer.toString("base64"),
    width,
    height
  };
}

// src/render/index.ts
var DEFAULT_BACKGROUND = "#ffffff";
var RENDERABLE_BACKENDS = [
  "vegalite",
  "echarts",
  "chartjs"
];
async function renderChart(input, backend, options = {}) {
  const format = options.format ?? "png";
  const scale = options.scale && options.scale > 0 ? options.scale : 1;
  const background = options.background ?? DEFAULT_BACKGROUND;
  if (backend === "chartjs" && format === "svg") {
    throw new Error(
      'the chartjs backend supports png output only (no SVG engine); request format "png"'
    );
  }
  if (!RENDERABLE_BACKENDS.includes(backend)) {
    throw new Error(
      `backend "${backend}" cannot be rendered; choose one of: ${RENDERABLE_BACKENDS.join(", ")}`
    );
  }
  await installFlintTextMeasurer();
  const { spec, warnings, width, height } = assembleForBackend(backend, input, {
    disableFileReference: options.disableFileReference,
    cwd: options.cwd,
    roots: options.roots
  });
  const w = width ?? spec?.width ?? void 0;
  const h = height ?? spec?.height ?? void 0;
  stripPrivateKeys(spec);
  let artifact;
  switch (backend) {
    case "vegalite":
      artifact = await renderVegaLite(spec, {
        format,
        scale,
        background,
        width: w,
        height: h
      });
      break;
    case "echarts":
      artifact = await renderECharts(spec, {
        format,
        scale,
        background,
        width: w ?? 400,
        height: h ?? 320
      });
      break;
    case "chartjs":
      artifact = await renderChartjs(spec, {
        scale,
        background,
        width: w ?? 400,
        height: h ?? 320
      });
      break;
  }
  return { ...artifact, warnings };
}

// src/tools/compile.ts
function compileChart(input, backend, options = {}) {
  const { spec, warnings, width, height } = assembleForBackend(backend, input, options);
  stripPrivateKeys(spec);
  return {
    backend,
    chartType: input.chart_spec.chartType,
    spec,
    warnings,
    computedSize: typeof width === "number" && typeof height === "number" ? { width, height } : void 0
  };
}
function validateChart(input, backend, options = {}) {
  const { updates, ...sources } = options;
  let resolvedInput;
  try {
    resolvedInput = resolveInput(input, sources);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      input,
      result: {
        backend,
        chartType: input?.chart_spec?.chartType ?? "(unknown)",
        valid: false,
        warnings: [],
        errors: [{ severity: "error", code: "assembly_failed", message }]
      }
    };
  }
  return { input: resolvedInput, result: validateChart$1(resolvedInput, backend, { ...INPUT_CAPS, updates }) };
}

// src/tools/chart-guide.ts
var CHART_GUIDE = {
  "Scatter Plot": {
    "note": "x + y required; `detail` carries a field (e.g. `country`) on each point without a visual channel, for tooltips and linking",
    "properties": [
      {
        "key": "opacity",
        "values": "0.1\u20131 (1)",
        "effect": "Point opacity"
      }
    ]
  },
  "Regression": {
    "note": "scatter + fit line; props `regressionMethod`, `polyOrder`",
    "properties": [
      {
        "key": "regressionMethod",
        "values": "`linear` | `log` | `exp` | `pow` | `quad` | `poly` (`linear`)",
        "effect": "Fit method"
      },
      {
        "key": "polyOrder",
        "values": "1\u20135 (3)",
        "effect": "Polynomial order (when `poly`)"
      }
    ]
  },
  "Connected Scatter Plot": {
    "note": "x + y required; `order` = connection sequence (time/index), so the line traces a trajectory and may self-cross",
    "properties": []
  },
  "Ranged Dot Plot": {
    "note": "dumbbell of two x per category",
    "properties": []
  },
  "Strip Plot": {
    "note": "jittered points; props `stepWidth`, `pointSize`, `opacity`",
    "properties": [
      {
        "key": "stepWidth",
        "values": "10\u2013100 (20)",
        "effect": "Jitter spread"
      },
      {
        "key": "pointSize",
        "values": "0\u2013150 (0=auto)",
        "effect": "Point size"
      },
      {
        "key": "opacity",
        "values": "0\u20131 (0=auto)",
        "effect": "Point opacity"
      }
    ]
  },
  "Bar Chart": {
    "note": "one discrete + one measure; prop `cornerRadius`; `detail` carries a finer field (e.g. `state` under `magnitude`) by splitting each bar into segments of its colour, for tooltips and linking",
    "properties": [
      {
        "key": "cornerRadius",
        "values": "0\u201315 (0)",
        "effect": "Round bar corners (px)"
      },
      {
        "key": "showValueLabels",
        "values": "boolean",
        "effect": "Print the numbers on the marks. Works with or without a theme: unset, it follows the house's habit (and with no house named, stays off). A house prints values by habit only where it drops the value axis for them (labels or axis, not both), and on a pie of five slices or fewer; such a house labels every segment of a stack and prints each total, or keeps the axis where a segment is too thin. validate_chart and show say when it did. Set it true where the exact values matter (they then print beside the axis), false to keep them off and the value axis on. Reported inapplicable (and ignored) where the marks are too dense to carry readable numbers, or where the template already writes its own text, so it is never a control that does nothing. On a stacked bar each segment prints its own value in the middle of the segment (at the edge it would read as the running total); segments too thin to hold a line of text go unlabelled, and a normalized stack prints each segment's share rather than its raw value, since the share is what the length shows. The printed number is rounded to roughly three significant figures \u2014 shortened to k/M as the house compacts its numbers (by default only from a million: 240,000 prints whole, 1,200,000 as 1.2M), and enough decimals that the smallest value in the series still says something \u2014 so a raw `3.14159265` lands as `3.14` and a series of `0.001` to `5000` reads at both ends. Rounding never goes so far that two marks of different size print the same number, or that a non-zero value prints as `0`; where a house asked for a coarser precision than that, the digits are raised until the labels agree with the marks. A note (annotate-text) on a mark that prints its value must not repeat the number: point with `text: \"\"` (the highlight alone) or say what the number cannot (a rank, a change, a reason)."
      }
    ],
    "guidance": [
      "Bar Chart is one series (a second category on color stacks). Stacked Bar Chart puts a second category on color, stacked (parts of a total). Grouped Bar Chart puts the second category on group, side by side (compare values); not on color."
    ]
  },
  "Grouped Bar Chart": {
    "note": "`group` = the clustering category; prop `dodge`; `detail` carries a finer field (e.g. `state` under `magnitude`) by splitting each bar into segments of its colour, for tooltips and linking",
    "properties": [
      {
        "key": "dodge",
        "values": "`auto` | `local` | `global` (`auto`)",
        "effect": "`local` compacts sparse groups per category; `global` preserves aligned group lanes; leave `auto` unless the user requests one"
      },
      {
        "key": "showValueLabels",
        "values": "boolean",
        "effect": "Print the numbers on the marks. Works with or without a theme: unset, it follows the house's habit (and with no house named, stays off). A house prints values by habit only where it drops the value axis for them (labels or axis, not both), and on a pie of five slices or fewer; such a house labels every segment of a stack and prints each total, or keeps the axis where a segment is too thin. validate_chart and show say when it did. Set it true where the exact values matter (they then print beside the axis), false to keep them off and the value axis on. Reported inapplicable (and ignored) where the marks are too dense to carry readable numbers, or where the template already writes its own text, so it is never a control that does nothing. On a stacked bar each segment prints its own value in the middle of the segment (at the edge it would read as the running total); segments too thin to hold a line of text go unlabelled, and a normalized stack prints each segment's share rather than its raw value, since the share is what the length shows. The printed number is rounded to roughly three significant figures \u2014 shortened to k/M as the house compacts its numbers (by default only from a million: 240,000 prints whole, 1,200,000 as 1.2M), and enough decimals that the smallest value in the series still says something \u2014 so a raw `3.14159265` lands as `3.14` and a series of `0.001` to `5000` reads at both ends. Rounding never goes so far that two marks of different size print the same number, or that a non-zero value prints as `0`; where a house asked for a coarser precision than that, the digits are raised until the labels agree with the marks. A note (annotate-text) on a mark that prints its value must not repeat the number: point with `text: \"\"` (the highlight alone) or say what the number cannot (a rank, a change, a reason)."
      }
    ],
    "guidance": [
      "Bar Chart is one series (a second category on color stacks). Stacked Bar Chart puts a second category on color, stacked (parts of a total). Grouped Bar Chart puts the second category on group, side by side (compare values); not on color."
    ]
  },
  "Stacked Bar Chart": {
    "note": "prop `stackMode`; `detail` carries a finer field (e.g. `state` under `magnitude`) by splitting each bar into segments of its colour, for tooltips and linking",
    "properties": [
      {
        "key": "stackMode",
        "values": "`stacked` | `normalize` | `center` | `layered` (unset)",
        "effect": "Stacking behavior; `normalize` = 100%, `center` = streamgraph"
      },
      {
        "key": "showValueLabels",
        "values": "boolean",
        "effect": "Print the numbers on the marks. Works with or without a theme: unset, it follows the house's habit (and with no house named, stays off). A house prints values by habit only where it drops the value axis for them (labels or axis, not both), and on a pie of five slices or fewer; such a house labels every segment of a stack and prints each total, or keeps the axis where a segment is too thin. validate_chart and show say when it did. Set it true where the exact values matter (they then print beside the axis), false to keep them off and the value axis on. Reported inapplicable (and ignored) where the marks are too dense to carry readable numbers, or where the template already writes its own text, so it is never a control that does nothing. On a stacked bar each segment prints its own value in the middle of the segment (at the edge it would read as the running total); segments too thin to hold a line of text go unlabelled, and a normalized stack prints each segment's share rather than its raw value, since the share is what the length shows. The printed number is rounded to roughly three significant figures \u2014 shortened to k/M as the house compacts its numbers (by default only from a million: 240,000 prints whole, 1,200,000 as 1.2M), and enough decimals that the smallest value in the series still says something \u2014 so a raw `3.14159265` lands as `3.14` and a series of `0.001` to `5000` reads at both ends. Rounding never goes so far that two marks of different size print the same number, or that a non-zero value prints as `0`; where a house asked for a coarser precision than that, the digits are raised until the labels agree with the marks. A note (annotate-text) on a mark that prints its value must not repeat the number: point with `text: \"\"` (the highlight alone) or say what the number cannot (a rank, a change, a reason)."
      }
    ],
    "guidance": [
      "Bar Chart is one series (a second category on color stacks). Stacked Bar Chart puts a second category on color, stacked (parts of a total). Grouped Bar Chart puts the second category on group, side by side (compare values); not on color."
    ]
  },
  "Pyramid Chart": {
    "note": "diverging horizontal bars",
    "properties": [
      {
        "key": "showValueLabels",
        "values": "boolean",
        "effect": "Print the numbers on the marks. Works with or without a theme: unset, it follows the house's habit (and with no house named, stays off). A house prints values by habit only where it drops the value axis for them (labels or axis, not both), and on a pie of five slices or fewer; such a house labels every segment of a stack and prints each total, or keeps the axis where a segment is too thin. validate_chart and show say when it did. Set it true where the exact values matter (they then print beside the axis), false to keep them off and the value axis on. Reported inapplicable (and ignored) where the marks are too dense to carry readable numbers, or where the template already writes its own text, so it is never a control that does nothing. On a stacked bar each segment prints its own value in the middle of the segment (at the edge it would read as the running total); segments too thin to hold a line of text go unlabelled, and a normalized stack prints each segment's share rather than its raw value, since the share is what the length shows. The printed number is rounded to roughly three significant figures \u2014 shortened to k/M as the house compacts its numbers (by default only from a million: 240,000 prints whole, 1,200,000 as 1.2M), and enough decimals that the smallest value in the series still says something \u2014 so a raw `3.14159265` lands as `3.14` and a series of `0.001` to `5000` reads at both ends. Rounding never goes so far that two marks of different size print the same number, or that a non-zero value prints as `0`; where a house asked for a coarser precision than that, the digits are raised until the labels agree with the marks. A note (annotate-text) on a mark that prints its value must not repeat the number: point with `text: \"\"` (the highlight alone) or say what the number cannot (a rank, a change, a reason)."
      }
    ]
  },
  "Lollipop Chart": {
    "note": "prop `dotSize`",
    "properties": [
      {
        "key": "dotSize",
        "values": "20\u2013300 (80)",
        "effect": "Circle size (px)"
      },
      {
        "key": "showValueLabels",
        "values": "boolean",
        "effect": "Print the numbers on the marks. Works with or without a theme: unset, it follows the house's habit (and with no house named, stays off). A house prints values by habit only where it drops the value axis for them (labels or axis, not both), and on a pie of five slices or fewer; such a house labels every segment of a stack and prints each total, or keeps the axis where a segment is too thin. validate_chart and show say when it did. Set it true where the exact values matter (they then print beside the axis), false to keep them off and the value axis on. Reported inapplicable (and ignored) where the marks are too dense to carry readable numbers, or where the template already writes its own text, so it is never a control that does nothing. On a stacked bar each segment prints its own value in the middle of the segment (at the edge it would read as the running total); segments too thin to hold a line of text go unlabelled, and a normalized stack prints each segment's share rather than its raw value, since the share is what the length shows. The printed number is rounded to roughly three significant figures \u2014 shortened to k/M as the house compacts its numbers (by default only from a million: 240,000 prints whole, 1,200,000 as 1.2M), and enough decimals that the smallest value in the series still says something \u2014 so a raw `3.14159265` lands as `3.14` and a series of `0.001` to `5000` reads at both ends. Rounding never goes so far that two marks of different size print the same number, or that a non-zero value prints as `0`; where a house asked for a coarser precision than that, the digits are raised until the labels agree with the marks. A note (annotate-text) on a mark that prints its value must not repeat the number: point with `text: \"\"` (the highlight alone) or say what the number cannot (a rank, a change, a reason)."
      }
    ]
  },
  "Waterfall Chart": {
    "note": "`color` = Type column, values `start`/`delta`/`end` only; omit it for auto sign coloring; props `cornerRadius`, `totals`",
    "properties": [
      {
        "key": "cornerRadius",
        "values": "0\u20138 (0)",
        "effect": "Round bar corners"
      },
      {
        "key": "totals",
        "values": "`auto` | `none` | `first` | `last` | `both` (`auto`)",
        "effect": "Which bars anchor to zero as totals (only when no Type column)"
      },
      {
        "key": "showTextLabels",
        "values": "boolean (false)",
        "effect": "Legacy spelling of `showValueLabels`; still accepted"
      },
      {
        "key": "showValueLabels",
        "values": "boolean",
        "effect": "Print the numbers on the marks. Works with or without a theme: unset, it follows the house's habit (and with no house named, stays off). A house prints values by habit only where it drops the value axis for them (labels or axis, not both), and on a pie of five slices or fewer; such a house labels every segment of a stack and prints each total, or keeps the axis where a segment is too thin. validate_chart and show say when it did. Set it true where the exact values matter (they then print beside the axis), false to keep them off and the value axis on. Reported inapplicable (and ignored) where the marks are too dense to carry readable numbers, or where the template already writes its own text, so it is never a control that does nothing. On a stacked bar each segment prints its own value in the middle of the segment (at the edge it would read as the running total); segments too thin to hold a line of text go unlabelled, and a normalized stack prints each segment's share rather than its raw value, since the share is what the length shows. The printed number is rounded to roughly three significant figures \u2014 shortened to k/M as the house compacts its numbers (by default only from a million: 240,000 prints whole, 1,200,000 as 1.2M), and enough decimals that the smallest value in the series still says something \u2014 so a raw `3.14159265` lands as `3.14` and a series of `0.001` to `5000` reads at both ends. Rounding never goes so far that two marks of different size print the same number, or that a non-zero value prints as `0`; where a house asked for a coarser precision than that, the digits are raised until the labels agree with the marks. A note (annotate-text) on a mark that prints its value must not repeat the number: point with `text: \"\"` (the highlight alone) or say what the number cannot (a rank, a change, a reason)."
      }
    ],
    "guidance": [
      '**Waterfall color is a special "Type" column, not a free category.** On a `"Waterfall Chart"` the `color` channel is reserved for a *type* field whose values are literally `start`, `delta`, and `end` \u2014 it drives which bars anchor to zero, not an arbitrary grouping. Do **not** bind `color` to an `Increase`/`Decrease` (or up/down, gain/loss) category: the up/down direction is already derived from the **sign** of the `y` value and colored automatically (green up / red down). For the common case, **omit `color` entirely** and let Flint infer the start/delta/end and per-bar sign coloring. To force which bars are anchored totals, use the `totals` property (`first`/`last`/`both`), not a color field. Only bind `color` when you genuinely have a `start`/`delta`/`end` type column.'
    ]
  },
  "Gantt Chart": {
    "note": "x = start, x2 = end",
    "properties": []
  },
  "Bullet Chart": {
    "note": "`goal` required (target)",
    "properties": []
  },
  "Histogram": {
    "note": "x = measure to bin; prop `binCount`",
    "properties": [
      {
        "key": "binCount",
        "values": "5\u201350 (10)",
        "effect": "Number of bins"
      }
    ]
  },
  "Boxplot": {
    "note": "category + measure; props `whiskerMethod`, `showOutliers`, `dodge`",
    "properties": [
      {
        "key": "dodge",
        "values": "`auto` | `local` | `global` (`auto`)",
        "effect": "`local` compacts sparse groups per category; `global` preserves aligned group lanes; leave `auto` unless the user requests one"
      },
      {
        "key": "whiskerMethod",
        "values": "`iqr` | `minmax` (`iqr`)",
        "effect": "Whisker rule (Tukey 1.5\xD7IQR vs min\u2013max)"
      },
      {
        "key": "showOutliers",
        "values": "boolean (true)",
        "effect": "Show outlier points (Tukey only)"
      }
    ]
  },
  "ECDF Plot": {
    "note": "x = measure; cumulative distribution (step line); prop `showPoints`",
    "properties": [
      {
        "key": "showPoints",
        "values": "boolean (false)",
        "effect": "Draw point markers on the line"
      }
    ]
  },
  "Heatmap": {
    "note": "color = the measure",
    "properties": [
      {
        "key": "showValueLabels",
        "values": "boolean",
        "effect": "Print the numbers on the marks. Works with or without a theme: unset, it follows the house's habit (and with no house named, stays off). A house prints values by habit only where it drops the value axis for them (labels or axis, not both), and on a pie of five slices or fewer; such a house labels every segment of a stack and prints each total, or keeps the axis where a segment is too thin. validate_chart and show say when it did. Set it true where the exact values matter (they then print beside the axis), false to keep them off and the value axis on. Reported inapplicable (and ignored) where the marks are too dense to carry readable numbers, or where the template already writes its own text, so it is never a control that does nothing. On a stacked bar each segment prints its own value in the middle of the segment (at the edge it would read as the running total); segments too thin to hold a line of text go unlabelled, and a normalized stack prints each segment's share rather than its raw value, since the share is what the length shows. The printed number is rounded to roughly three significant figures \u2014 shortened to k/M as the house compacts its numbers (by default only from a million: 240,000 prints whole, 1,200,000 as 1.2M), and enough decimals that the smallest value in the series still says something \u2014 so a raw `3.14159265` lands as `3.14` and a series of `0.001` to `5000` reads at both ends. Rounding never goes so far that two marks of different size print the same number, or that a non-zero value prints as `0`; where a house asked for a coarser precision than that, the digits are raised until the labels agree with the marks. A note (annotate-text) on a mark that prints its value must not repeat the number: point with `text: \"\"` (the highlight alone) or say what the number cannot (a rank, a change, a reason)."
      }
    ]
  },
  "Calendar Heatmap": {
    "note": "x = date; color = daily value (summed per day); GitHub-style week \xD7 weekday grid",
    "properties": []
  },
  "Line Chart": {
    "note": "props `interpolate`, `showPoints`",
    "properties": [
      {
        "key": "interpolate",
        "values": "`linear` | `monotone` | `step` | `step-before` | `step-after` | `basis` | `cardinal` | `catmull-rom` (`linear`)",
        "effect": "Curve shape"
      },
      {
        "key": "showPoints",
        "values": "boolean (false)",
        "effect": "Draw point markers on the line"
      }
    ]
  },
  "Sparkline": {
    "note": "x + y required; small-multiple mini trend lines, one per series (series from `color` or `detail`); props `interpolate`, `baseline`, `trendWidth`",
    "properties": [
      {
        "key": "interpolate",
        "values": "`linear` | `monotone` | `step` | `step-before` | `step-after` | `basis` | `cardinal` | `catmull-rom` (`linear`)",
        "effect": "Curve shape"
      },
      {
        "key": "baseline",
        "values": "`mean` | `zero` | `median` | `none` (`mean`)",
        "effect": "Reference line per spark row"
      },
      {
        "key": "trendWidth",
        "values": "80\u2013600 (240)",
        "effect": "Mini line-plot width (px)"
      }
    ]
  },
  "Bump Chart": {
    "note": "rank-over-time lines",
    "properties": []
  },
  "Slope Chart": {
    "note": "value change across two periods (or a few); straight segments + points, one line per category. Drawn as parallel axes on one scale: a guide at each period, the value ruler on the first and last axes (no gridlines, no frame), and with `showText` the values are read off the labels (no ruler), packed in a column beside each axis, biggest changes named first. Past the palette, colour goes to the biggest changes, drawn in front and named; the rest are grey context",
    "properties": [
      {
        "key": "showText",
        "values": "boolean (false; editorial houses turn it on)",
        "effect": "Print each line's value at both axes and drop the value ruler; labels never overlap, so a crowded column names the biggest changes and leaves the rest as unnamed context"
      },
      {
        "key": "showSeriesInLabel",
        "values": "boolean (false)",
        "effect": "Put the line's name beside its values (`Germany 44`) and drop the colour key"
      },
      {
        "key": "showPoints",
        "values": "boolean (true)",
        "effect": "Dots where the lines meet the axes; off, no dots at all (a house's end dots included)"
      }
    ]
  },
  "Area Chart": {
    "note": "props `interpolate`, `opacity`, `stackMode`",
    "properties": [
      {
        "key": "stackMode",
        "values": "`stacked` | `normalize` | `center` | `layered` (unset)",
        "effect": "Stacking behavior; `normalize` = 100%, `center` = streamgraph"
      },
      {
        "key": "interpolate",
        "values": "`linear` | `monotone` | `step` | `step-before` | `step-after` | `basis` | `cardinal` | `catmull-rom` (`linear`)",
        "effect": "Curve shape"
      },
      {
        "key": "opacity",
        "values": "0.1\u20131 (0.7)",
        "effect": "Fill opacity"
      }
    ]
  },
  "Range Area Chart": {
    "note": "x + y + y2 required; translucent band from `y` (low) to `y2` (high), value axis fits the band (not zero)",
    "properties": []
  },
  "Violin Plot": {
    "note": "x (category) + y (measure) required; mirrored KDE density per category, prop `bandwidth`; **Vega-Lite only**; a genuine `color` subgroup splits two groups or grids 3+ groups",
    "properties": []
  },
  "Streamgraph": {
    "note": "centre-stacked areas",
    "properties": []
  },
  "Density Plot": {
    "note": "props `bandwidth`, `stackMode` (series stack; `layered` overlaps them), `opacity`",
    "properties": [
      {
        "key": "stackMode",
        "values": "`normalize` | `layered` (unset = stacked)",
        "effect": "`layered` overlaps the series, translucent"
      },
      {
        "key": "opacity",
        "values": "0.1\u20131 (0.7)",
        "effect": "Layered series opacity"
      },
      {
        "key": "bandwidth",
        "values": "0.05\u20132 (0=auto)",
        "effect": "Kernel bandwidth"
      }
    ]
  },
  "Ridgeline Plot": {
    "note": "x = measure; `color` (or a discrete `y`) names the ridges, each the KDE of x on its own baseline; a measure `y` draws each series' curve instead; props `overlap`, `order`, `tailCut`, `colorBy`, `perspective` (plans unset `skew`, `tilt`, `overlap` from the ridge count so the depth takes about 40% of the plot), `skew`, `tilt`, `valueMax`, `markAt` (`true` marks the x ticks, or a list of x values; each ridge's value is dotted and labelled, joined across ridges), `opacity`, `interpolate`, `bandwidth`; named ridges share one ink unless `colorBy` asks otherwise; a numeric `color` keeps a gradient key; **Vega-Lite only**",
    "properties": [
      {
        "key": "bandwidth",
        "values": "0.05\u20132 (0=auto)",
        "effect": "Kernel bandwidth"
      },
      {
        "key": "overlap",
        "values": "0.5\u20134 (1.8)",
        "effect": "How many baselines up the tallest ridge reaches"
      },
      {
        "key": "order",
        "values": "`mean`, `reverse` (unset = as given; a quantitative series lowest at the front)",
        "effect": "Highest mean on top, or reversed"
      },
      {
        "key": "tailCut",
        "values": "0\u20130.2 (0)",
        "effect": "Trim each ridge to where its density is at least this share of its peak"
      },
      {
        "key": "colorBy",
        "values": "`series`, `x` (unset = one colour)",
        "effect": "Named ridges share one ink by default; `series` colours each ridge, `x` fills each with a ramp along x"
      },
      {
        "key": "perspective",
        "values": "boolean (false)",
        "effect": "Stand the ridges on a floor seen in perspective: `skew`, `tilt`, `overlap` left unset are planned so the depth takes about 40% of the plot's width and more of its height as ridges are added; the depth names, edge and value ticks give way (along the axis, then level, then every n-th) before they touch"
      },
      {
        "key": "skew",
        "values": "0\u20130.4 (0)",
        "effect": "Perspective: shift the back ridges left by this share of the x range"
      },
      {
        "key": "tilt",
        "values": "0\u20136 (0)",
        "effect": "Perspective: the x axis rises this many baselines across its range, labels following its edge"
      },
      {
        "key": "opacity",
        "values": "0.1\u20131 (0.5)",
        "effect": "Ridge opacity, as the Range Area Chart; solid in perspective unless set"
      },
      {
        "key": "valueMax",
        "values": "number (0 = tallest peak)",
        "effect": "Perspective: the value the full ridge height stands for, read on the back-left value axis"
      },
      {
        "key": "markAt",
        "values": "boolean | number[]",
        "effect": "Mark and label every ridge's value at the x ticks inside the range (`true`) or at these x; a dashed line joins the marks at one x across the ridges"
      }
    ]
  },
  "Marginal Plot": {
    "note": "the plot follows the axis types (measure \xD7 measure = scatter, category \xD7 measure = strip, category \xD7 category = heatmap of counts) with each axis's distribution along it (density, histogram or boxplot on a measure axis, a bar of counts on a category axis, split by `color`; density margins layer by default); props `marginal`, `stackMode`, `bandwidth`, `binCount`, `whiskerMethod`, `showOutliers`; **Vega-Lite only**",
    "properties": [
      {
        "key": "stackMode",
        "values": "`stacked` (unset = layered)",
        "effect": "Stack the density margins instead of layering them"
      },
      {
        "key": "bandwidth",
        "values": "0.05\u20132 (0=auto)",
        "effect": "Kernel bandwidth"
      },
      {
        "key": "marginal",
        "values": "`density` | `histogram` | `boxplot` (`density`)",
        "effect": "What each margin draws along a measure axis; a category axis gets a bar of counts"
      }
    ]
  },
  "Pie Chart": {
    "note": "`size` = slice value (\u2192 angle), `color` = category; props `innerRadius`, `sortSlices`",
    "properties": [
      {
        "key": "innerRadius",
        "values": "0\u2013100 (0)",
        "effect": "Donut hole size (>0 \u2192 donut)"
      },
      {
        "key": "sortSlices",
        "values": "`none` | `descending` | `ascending` (`none`)",
        "effect": "Order wedges and their legend by slice value"
      },
      {
        "key": "showValueLabels",
        "values": "boolean",
        "effect": "Print the numbers on the marks. Works with or without a theme: unset, it follows the house's habit (and with no house named, stays off). A house prints values by habit only where it drops the value axis for them (labels or axis, not both), and on a pie of five slices or fewer; such a house labels every segment of a stack and prints each total, or keeps the axis where a segment is too thin. validate_chart and show say when it did. Set it true where the exact values matter (they then print beside the axis), false to keep them off and the value axis on. Reported inapplicable (and ignored) where the marks are too dense to carry readable numbers, or where the template already writes its own text, so it is never a control that does nothing. On a stacked bar each segment prints its own value in the middle of the segment (at the edge it would read as the running total); segments too thin to hold a line of text go unlabelled, and a normalized stack prints each segment's share rather than its raw value, since the share is what the length shows. The printed number is rounded to roughly three significant figures \u2014 shortened to k/M as the house compacts its numbers (by default only from a million: 240,000 prints whole, 1,200,000 as 1.2M), and enough decimals that the smallest value in the series still says something \u2014 so a raw `3.14159265` lands as `3.14` and a series of `0.001` to `5000` reads at both ends. Rounding never goes so far that two marks of different size print the same number, or that a non-zero value prints as `0`; where a house asked for a coarser precision than that, the digits are raised until the labels agree with the marks. A note (annotate-text) on a mark that prints its value must not repeat the number: point with `text: \"\"` (the highlight alone) or say what the number cannot (a rank, a change, a reason)."
      }
    ],
    "guidance": [
      "A donut is the Donut Chart type, or a Pie Chart with chartProperties.innerRadius > 0."
    ]
  },
  "Donut Chart": {
    "note": "`size` = slice value (\u2192 angle), `color` = category; props `innerRadius`, `sortSlices`",
    "properties": [
      {
        "key": "innerRadius",
        "values": "0\u2013100 (50)",
        "effect": "Donut hole size"
      },
      {
        "key": "sortSlices",
        "values": "`none` | `descending` | `ascending` (`none`)",
        "effect": "Order wedges and their legend by slice value"
      },
      {
        "key": "showValueLabels",
        "values": "boolean",
        "effect": "Print the numbers on the marks. Works with or without a theme: unset, it follows the house's habit (and with no house named, stays off). A house prints values by habit only where it drops the value axis for them (labels or axis, not both), and on a pie of five slices or fewer; such a house labels every segment of a stack and prints each total, or keeps the axis where a segment is too thin. validate_chart and show say when it did. Set it true where the exact values matter (they then print beside the axis), false to keep them off and the value axis on. Reported inapplicable (and ignored) where the marks are too dense to carry readable numbers, or where the template already writes its own text, so it is never a control that does nothing. On a stacked bar each segment prints its own value in the middle of the segment (at the edge it would read as the running total); segments too thin to hold a line of text go unlabelled, and a normalized stack prints each segment's share rather than its raw value, since the share is what the length shows. The printed number is rounded to roughly three significant figures \u2014 shortened to k/M as the house compacts its numbers (by default only from a million: 240,000 prints whole, 1,200,000 as 1.2M), and enough decimals that the smallest value in the series still says something \u2014 so a raw `3.14159265` lands as `3.14` and a series of `0.001` to `5000` reads at both ends. Rounding never goes so far that two marks of different size print the same number, or that a non-zero value prints as `0`; where a house asked for a coarser precision than that, the digits are raised until the labels agree with the marks. A note (annotate-text) on a mark that prints its value must not repeat the number: point with `text: \"\"` (the highlight alone) or say what the number cannot (a rank, a change, a reason)."
      }
    ],
    "guidance": [
      "A Pie Chart with a hole: the same channels and properties, with `innerRadius` 50 unless set."
    ]
  },
  "Rose Chart": {
    "note": "polar bars; props `alignment`, `padAngle`, `sortSlices`",
    "properties": [
      {
        "key": "sortSlices",
        "values": "`none` | `descending` | `ascending` (`none`)",
        "effect": "Order wedges and their legend by slice value"
      },
      {
        "key": "alignment",
        "values": "`left` | `center` (`left`)",
        "effect": "Wedge alignment"
      },
      {
        "key": "padAngle",
        "values": "0\u20130.1 (0)",
        "effect": "Gap between slices"
      }
    ]
  },
  "Radar Chart": {
    "note": "props `filled`, `fillOpacity`, `strokeWidth`",
    "properties": [
      {
        "key": "filled",
        "values": "boolean (true)",
        "effect": "Fill the polygon"
      },
      {
        "key": "fillOpacity",
        "values": "0\u20130.5 (0.15)",
        "effect": "Polygon fill opacity"
      },
      {
        "key": "strokeWidth",
        "values": "0.5\u20134 (1.5)",
        "effect": "Line width"
      }
    ]
  },
  "Candlestick Chart": {
    "note": "OHLC all required",
    "properties": []
  },
  "Bar Table": {
    "note": "compact bars + value labels",
    "properties": []
  },
  "KPI Card": {
    "note": "big-number tile; prop `behindThreshold`",
    "properties": [
      {
        "key": "behindThreshold",
        "values": "0\u20131 (0.5)",
        "effect": "Value/goal ratio cutoff for color"
      }
    ]
  },
  "Table": {
    "note": "the rows as given, one column per field in row order; shape `data.values` to the rows and fields to list, name columns with `field_display_names`; numbers and dates print by `semantic_types`; receives links and `updates`, sends no selection",
    "properties": []
  },
  "Map": {
    "note": "bubble map; `text` names points beside them (placed clear of each other, the most salient first \u2014 largest by `size`, else the ends of a quantity's `color` \u2014 at most one per 36,000 px\xB2 of plot; the rest keep their tooltips); `shape` tells points apart; `order` joins the points into routes (one per `detail`, else per categorical `color`); `size` is always the dots' area, `strokeWidth` each leg's width; props `region`, `projection`, `boundaries`, `arrows`, `curve`; with routes, a dot at every stop only where `size`, `shape`, `text` or a quantity's `color` asks for one, else at each route's start",
    "properties": [
      {
        "key": "region",
        "values": "`us` | `world` | `auto` (`auto`)",
        "effect": "Geographic scope"
      },
      {
        "key": "projection",
        "values": "`mercator` | `equalEarth` | `orthographic` | `stereographic` | `conic` | `mollweide`",
        "effect": "Map projection"
      },
      {
        "key": "arrows",
        "values": "boolean (true)",
        "effect": "Arrowheads on routes (with `order`)"
      },
      {
        "key": "curve",
        "values": "`auto` | `arc` | `great-circle` | `straight` (`auto`)",
        "effect": "Route legs: arcs between stops, great circles on a globe or along a long track"
      }
    ],
    "guidance": [
      '**Maps: `boundaries`.** Leave it unset: world maps draw the World Bank\'s official boundaries, US maps the Census Bureau\'s. `"natural-earth"` draws de facto borders instead. Only when the user gives a boundary file, pass it: `{ "url": "...", "feature": "<TopoJSON object>", "ids": "iso-numeric" | "iso3" | "iso2" | "fips" | "as-is", "key": "properties.code", "attribution": "..." }` (`ids` says what the file\'s feature ids are; `as-is` matches the rows exactly).',
      "**Maps: the user's region.** Where borders are drawn differs by country, and\nsome require their own official map. Never hold the chart for it:\n- Frame what the data covers: the map already fits the rows' countries or\n  region; set `region` (or the US `level`) when the data is one country's.\n- Always draw with the default borders; never wait on an answer about them.\n- Only where the user, their audience or their data is in a country whose\n  borders the World Bank draws differently (a disputed area, a line of\n  control, a claimed territory), add one line after the chart, once per\n  conversation: e.g. \"Borders follow the World Bank's map; if this is for an\n  audience in India, send your official boundary file and I'll switch to it.\"\n- If they send a file, pass it as `boundaries`. Flint ships no per-country\n  official sets: do not invent a URL or swap in `\"natural-earth\"` for one.\n- Otherwise say nothing about borders."
    ]
  },
  "Choropleth": {
    "note": '`text` names each region at its middle where it fits (small ones on zoom); `id` = region key (see guidance); props `region` (`"world"`/`"us"`), `level` (US: `"state"`/`"county"`/`"auto"`), `projection` (world), `boundaries`',
    "properties": [
      {
        "key": "region",
        "values": "`us` | `world` | `auto` (`auto`)",
        "effect": "Geographic scope"
      },
      {
        "key": "projection",
        "values": "`mercator` | `equalEarth` | `orthographic` | `stereographic` | `conic` | `mollweide`",
        "effect": "Map projection"
      }
    ],
    "guidance": [
      '**Maps: what `id` accepts.** Flint joins the key to its own boundaries; you supply no geometry or lookup. A **world** map takes country names ("India", "DR Congo", "United Kingdom"), ISO 3166 alpha-2 / alpha-3 codes ("IN", "IND"), or ISO numeric codes (356), all in one column. A **US** map takes state names, USPS codes ("CA") or FIPS codes (6), and county FIPS (6037) with `level: "county"`. Declare the key `Country` or `State` in `semantic_types` (or set `chartProperties.region`) whenever codes could collide: "CA", "IN", "Georgia", or small numbers. A key that matches no region is not drawn. Map marks carry only `id`, `color` and `detail`: to link a map with charts keyed by a name column, encode that column as `id` (names resolve too) or put it on `detail` (e.g. `id: "map_id", detail: "country"`), which also labels the tooltip.',
      '**Maps: `boundaries`.** Leave it unset: world maps draw the World Bank\'s official boundaries, US maps the Census Bureau\'s. `"natural-earth"` draws de facto borders instead. Only when the user gives a boundary file, pass it: `{ "url": "...", "feature": "<TopoJSON object>", "ids": "iso-numeric" | "iso3" | "iso2" | "fips" | "as-is", "key": "properties.code", "attribution": "..." }` (`ids` says what the file\'s feature ids are; `as-is` matches the rows exactly).',
      "**Maps: the user's region.** Where borders are drawn differs by country, and\nsome require their own official map. Never hold the chart for it:\n- Frame what the data covers: the map already fits the rows' countries or\n  region; set `region` (or the US `level`) when the data is one country's.\n- Always draw with the default borders; never wait on an answer about them.\n- Only where the user, their audience or their data is in a country whose\n  borders the World Bank draws differently (a disputed area, a line of\n  control, a claimed territory), add one line after the chart, once per\n  conversation: e.g. \"Borders follow the World Bank's map; if this is for an\n  audience in India, send your official boundary file and I'll switch to it.\"\n- If they send a file, pass it as `boundaries`. Flint ships no per-country\n  official sets: do not invent a URL or swap in `\"natural-earth\"` for one.\n- Otherwise say nothing about borders."
    ]
  }
};
var CROSS_CUTTING_PROPERTIES = [
  {
    "key": "independentYAxis",
    "values": "boolean",
    "effect": "Faceted charts: give each panel its own y-scale."
  },
  {
    "key": "logScale_x / logScale_y",
    "values": "boolean",
    "effect": "Force a logarithmic axis."
  },
  {
    "key": "includeZero_x / includeZero_y",
    "values": "boolean",
    "effect": "Force the axis to include 0."
  },
  {
    "key": "xAxisType / yAxisType",
    "values": "temporal | nominal",
    "effect": "Force a temporal field to render as discrete bands, or the reverse."
  },
  {
    "key": "labelOverflow",
    "values": "list of wrap | skip | rotate45 | rotate90",
    "effect": 'How x category names that do not fit take their band. Leave it out (names wrap, then stand upright; sequences print round values); set only when the user asks, e.g. ["wrap","rotate90"] to label every year.'
  }
];

// src/tools/list.ts
var REGISTRY = {
  vegalite: vlAllTemplateDefs,
  echarts: ecAllTemplateDefs,
  chartjs: cjsAllTemplateDefs
};
function listChartTypes(backend, chartType) {
  if (chartType) {
    const on = backend ?? "vegalite";
    const defs = REGISTRY[on] ?? [];
    const loose = (name) => name.toLowerCase().replace(/\s+(chart|map|plot)$/, "").trim();
    const near = defs.filter((d) => loose(d.chart) === loose(chartType));
    const def = defs.find((d) => d.chart === chartType) ?? (near.length === 1 ? near[0] : void 0);
    if (!def) {
      throw new Error(`Unknown chart type "${chartType}" for ${on}. Chart types: ${defs.map((d) => d.chart).sort().join(", ")}.`);
    }
    const guide = on === "vegalite" ? CHART_GUIDE[def.chart] : void 0;
    return {
      chartType: def.chart,
      channels: def.channels ?? [],
      ...guide?.note ? { note: guide.note } : {},
      ...guide?.guidance ? { guidance: guide.guidance } : {},
      properties: guide?.properties ?? [],
      crossCutting: CROSS_CUTTING_PROPERTIES,
      interactions: supportedInteractionPresets(def.interactionSupport)
    };
  }
  const backends = backend ? [backend] : Object.keys(REGISTRY);
  return backends.map((b) => {
    const defs = REGISTRY[b] ?? [];
    const chartTypes = defs.map((d) => ({
      chartType: d.chart,
      channels: d.channels ?? [],
      ...b === "vegalite" && CHART_GUIDE[d.chart] ? { note: CHART_GUIDE[d.chart].note } : {}
    })).sort((a, b2) => a.chartType.localeCompare(b2.chartType));
    return { backend: b, count: chartTypes.length, chartTypes };
  });
}
function listThemes(id) {
  if (!id) return { themes: listThemePresets() };
  const preset = THEME_PRESETS[id];
  if (!preset) {
    throw new Error(
      `Unknown theme \`${id}\`. Flint ships: ${Object.keys(THEME_PRESETS).join(", ")}.`
    );
  }
  const { spec: _spec, icon: _icon, ...rest } = preset;
  return rest;
}
function listInteractionPresets(filter = {}) {
  let presets = listInteractionPresets$1();
  if (filter.chartType !== void 0) {
    const def = vlAllTemplateDefs.find((d) => d.chart === filter.chartType);
    if (!def) {
      throw new Error(
        `Unknown Vega-Lite chart type \`${filter.chartType}\`. Call list_chart_types for the registered names.`
      );
    }
    const supported = new Set(supportedInteractionPresets(def.interactionSupport));
    presets = presets.filter((preset) => supported.has(preset.type));
  }
  if (filter.type !== void 0) {
    const one = presets.find((preset) => preset.type === filter.type);
    if (!one) {
      throw new Error(
        `Unknown interaction preset \`${filter.type}\`. Flint ships: ${presets.map((preset) => preset.type).join(", ")}.`
      );
    }
    presets = [one];
  }
  return { presets };
}
var SUPPORTED_BACKENDS = ["vegalite", "echarts", "chartjs"];
function makeDataSchema(disableFileReference = false) {
  return z.object({
    values: z.array(z.record(z.string(), z.any())).optional().describe(
      disableFileReference ? "Inline data rows (array of row objects), like Vega-Lite data.values. REQUIRED on this server: the only supported way to provide data." : "Inline data rows (array of row objects), like Vega-Lite data.values."
    ),
    url: z.string().optional().describe(
      disableFileReference ? "DISABLED on this server \u2014 do NOT set. This server cannot read local files; provide the rows inline via `values` instead. Remote URLs are never fetched." : "Local JSON/CSV/TSV file path (relative paths resolve against the working directory; file:// URLs allowed). Remote URLs are not fetched."
    )
  }).describe(
    disableFileReference ? "Data source. Provide rows inline via `values`. Local file `url` references are disabled on this server." : "Data source. Provide inline `values`, or a local file `url`."
  );
}
makeDataSchema(false);
var chartSpecSchema = z.object({
  chartType: z.string().describe('Chart template name, e.g. "Bar Chart", "Scatter Plot", "Heatmap".'),
  title: z.string().optional().describe(
    "Headline: what this chart says, in words. Strongly recommended \u2014 many design languages drop axis titles and rely on the headline to name the measure, so a chart without one reads as unlabelled numbers."
  ),
  subtitle: z.string().optional().describe('Deck: what is measured, of whom, when, and in what units. E.g. "US population by age and sex, 2020, millions".'),
  label: z.string().optional().describe('A short line above the headline: a figure label ("Figure 2") or a kicker. Only when the chart sits in a numbered sequence or under a section name.'),
  source: z.union([z.string(), z.object({ text: z.string(), href: z.string().optional() })]).optional().describe(
    `Optional. Where the data comes from, drawn as the chart's source line in the theme's style ("Source: \u2026"). Give it only when the user names the source or asks for one, or the data states it; never invent one. A string, or { text, href } to link it.`
  ),
  chrome: z.union([z.literal(false), z.object({ header: z.boolean().optional(), footer: z.boolean().optional(), logos: z.boolean().optional() })]).optional().describe(
    "Optional. Chrome is the house decoration the theme draws around the chart (header rules, tabs, wordmarks, logos, the footer rule and house credit), not the data or the chart's own title, label and source. Omit to follow the theme. false drops it all; or turn off parts: { logos: false } (every house logo), { header: false } (rules, tabs, wordmarks and logos above or beside the title), { footer: false } (the closing rule and the house credit; a given source still prints). Use only when the user asks to remove them."
  ),
  encodings: z.record(z.string(), z.any()).describe(
    'Channel \u2192 encoding map, e.g. { x: { field: "region" }, y: { field: "revenue" } }. A bare string is shorthand for { field: "..." }. On x or y, `axis: false` hides the axis and `labels: false` its tick labels.'
  ),
  baseSize: z.object({ width: z.number(), height: z.number() }).optional().describe(
    "Target canvas size in px (default 400\xD7320). Flint's layout model stretches around this base up to the ceiling. Set it to suit where the chart is shown when you know; when omitted the MCP card starts at 300\xD7300, grows up to 1.5\xD7 for dense data, and fits the host's width."
  ),
  canvasSize: z.object({ width: z.number(), height: z.number() }).optional().describe(
    "Optional hard ceiling in px. Caps how far the chart may stretch beyond baseSize. When omitted, the cap is baseSize \xD7 the maxStretch option (default 2\xD7)."
  ),
  chartProperties: z.record(z.string(), z.any()).optional().describe("Template-specific properties (e.g. bar corner radius, show labels).")
}).describe("What to draw.");
function buildAssemblyInputShape(disableFileReference = false) {
  return {
    data: makeDataSchema(disableFileReference).meta({ id: "ChartData" }),
    semantic_types: z.record(z.string(), z.any()).optional().describe(
      'Field name \u2192 semantic type, e.g. { revenue: "Quantity", country: "Country" }. A value may instead be an annotation object when the type alone understates what you know, e.g. { rating: { semanticType: "Score", intrinsicDomain: [1, 5] } } \u2014 see get_flint_skill with skill "chart", section "Semantic types".'
    ).meta({ id: "SemanticTypes" }),
    chart_spec: chartSpecSchema.meta({ id: "ChartSpec" }),
    theme_spec: z.union([z.string(), z.record(z.string(), z.any())]).optional().describe(
      'Visual theme for Vega-Lite. Prefer a preset id from list_themes (e.g. "economist"). To customize it, pass an object with `extends` plus a small set of overrides. Full guide: https://microsoft.github.io/flint-chart/#/documentation/theme-spec'
    ),
    interaction_spec: z.object({
      interactions: z.array(
        z.object({
          type: z.enum(INTERACTION_PRESET_TYPES).describe("The preset that makes this interaction; also its default id."),
          id: z.string().optional().describe("Names the interaction when one chart uses the same preset twice."),
          options: z.record(z.string(), z.any()).optional().describe('The preset\'s own options, including its `reset` gesture list ("click-none", "double-click", "escape").')
        })
      ).describe("One entry per behaviour: a gesture the user named, or a question their goal asks of the chart. Take the presets and their options from list_interaction_presets with the chosen chartType."),
      assistedTargeting: z.union([z.boolean(), z.record(z.string(), z.any())]).optional(),
      keyboardTargeting: z.boolean().optional()
    }).optional().describe(
      'How the chart behaves on screen (Vega-Lite only). Lists interaction presets by type with their options nested under `options`. An entry the chart type cannot honour is dropped with a warning and the chart still renders; validate_chart reports the same warnings. Call get_flint_skill with skill "interaction", section "Add interactions", before you write one.'
    ).meta({ id: "InteractionSpec" }),
    options: z.record(z.string(), z.any()).optional().describe("Assembler options (e.g. { addTooltips: true } and layout tuning).").meta({ id: "AssemblerOptions" }),
    field_display_names: z.record(z.string(), z.string()).optional().describe("Field name \u2192 display label, used for axis titles and legend headers.").meta({ id: "FieldDisplayNames" })
  };
}
buildAssemblyInputShape(false);
var viewShape = {
  view: z.enum(["chart", "table"]).optional().describe('Open the chart as its table of the rows it draws ("table"), or as the chart ("chart", the default). The reader can switch between the two; to draw a table without a chart, use chartType "Table" instead.').meta({ id: "ChartView" })
};
var updatesShape = {
  updates: z.array(
    z.object({
      id: z.string().describe("The layer this update holds. A later call with the same id replaces it."),
      ops: z.array(
        z.object({
          op: z.enum([...CHART_UPDATE_OPS, ...Object.keys(DEPRECATED_UPDATE_OPS)]).describe("The op. set-annotation is deprecated, still read until 2.0: it means annotate-text. Write annotate-text.")
        }).passthrough().describe(
          `One ChartUpdate op, by op: set-style { targets: UpdateTarget[], value: { state?, emphasis?: "light" | "strong" | "exclusive" (how far the rest recede when state is "emphasized"; default "light"), opacity?, visible?, fill?, stroke? } }; annotate-text { target: UpdateTarget, value: { text, anchor?: 'segment' | 'point', highlight?: 'none' | 'light' | 'strong' | 'exclusive' } | null }: words beside one mark, never a card (draw a card or callout with set-overlay or set-freeform-overlay). The chart may already print the mark's value (showValueLabels, or a theme that labels by habit, which you may not have chosen): never put the bare value in the text; text "" draws the highlight alone; annotate-region { name, value: { x?: [lo, hi] | categories, y?: [lo, hi] | categories, text?, color?, opacity?, layer?: 'under' | 'over', placement? } | null }; annotate-reference { name, value: { y?: value, x?: value, text?, style?: 'dashed' | 'solid', color? } | null }: a line at one value, its text in a gutter past the plot; annotate-enclosure { name, value: { targets: UpdateTarget[], text?, shape?: 'hull' | 'rect' | 'ellipse' | 'circle', connect?: 'auto' | 'all' | 'none', color? } | null }; set-viewport { axes: 'x' | 'y' | 'xy', value: { x?: [lo, hi], y?: [lo, hi] } }; set-order { scope: 'category', field, values }; set-overlay { name, value: { mark, data: { values }, encodings: { x?, y?, x2?, y2? }, role, style? } | null }; set-freeform-overlay { name, value: { coordinateSpace: 'plot' | 'renderer', body } | null }; set-data { source: 'main', value: { rows } }. UpdateTarget is { select: { key: { field: value } } } for marks with those values, or, in set-style and an enclosure's targets, { select: { where: { field: { in: [...] } | { range: [low, high] } } } } for a set: a period, a band, several categories.`
        )
      ).describe("The ops of this layer, applied in order.")
    })
  ).optional().describe(
    'ChartUpdate layers the chart shows at open: state, where interaction_spec is behaviour. Call get_flint_skill with skill "interaction", section "Update the chart", before you write one. To change them, pass the chart again with new layers to show.'
  ).meta({ id: "ChartUpdates" })
};
function toAssemblyInput(args) {
  return {
    data: args.data,
    semantic_types: args.semantic_types,
    chart_spec: args.chart_spec,
    theme_spec: args.theme_spec,
    interaction_spec: args.interaction_spec,
    options: args.options,
    field_display_names: args.field_display_names
  };
}
function referencedShape(shape, where) {
  return Object.fromEntries(Object.entries(shape).map(([key, schema]) => {
    const loose = z.any().describe(`As \`${where}.${key}\` on the show tool.`);
    return [key, schema.isOptional() ? loose.optional() : loose.refine((value) => value !== void 0, { message: "Required" })];
  }));
}
function checkArgs(shape, args) {
  const parsed = z.object(shape).safeParse(args);
  if (parsed.success) return parsed.data;
  const problems = parsed.error.issues.map((issue) => `${issue.path.join(".") || "(arguments)"}: ${issue.message}`);
  throw new Error(`Invalid arguments: ${problems.join("; ")}.`);
}
var VERSION = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8")
).version;

// src/board-layout.ts
var ROW_UNITS = 12;
var WIDE_TYPES = /* @__PURE__ */ new Set([
  "Line Chart",
  "Area Chart",
  "Streamgraph",
  "Range Area Chart",
  "Bump Chart",
  "Candlestick Chart",
  "Calendar Heatmap",
  "Gantt Chart",
  "Map",
  "Choropleth"
]);
var HEIGHT_RANK = { compact: 0, standard: 1, tall: 2 };
var isKpi = (chartType) => chartType === "KPI Card";
function boardColumns(charts, columns) {
  if (columns) return Math.max(1, Math.min(4, Math.round(columns)));
  return charts.filter((chart) => !isKpi(chart.chartType)).length >= 2 ? 2 : 1;
}
function chartSpan(chart, columns) {
  const asked = chart.layout?.span ?? (WIDE_TYPES.has(chart.chartType) ? columns : 1);
  return Math.max(1, Math.min(columns, Math.round(asked)));
}
function boardRows(charts, asked, width) {
  const columns = asked ;
  const tilesPerRow = 4 ;
  const narrow = columns === 1;
  const rows = [];
  let index = 0;
  while (index < charts.length) {
    const chart = charts[index];
    if (isKpi(chart.chartType)) {
      const run = [];
      while (index < charts.length && isKpi(charts[index].chartType)) run.push(charts[index++]);
      const perRow = Math.ceil(run.length / Math.ceil(run.length / tilesPerRow));
      for (let start = 0; start < run.length; start += perRow) {
        const group = run.slice(start, start + perRow);
        rows.push({
          kpi: true,
          height: tallest(group, "compact"),
          charts: group.map((tile) => ({ id: tile.id, kpi: true, units: ROW_UNITS / group.length }))
        });
      }
      continue;
    }
    const row = [];
    let used = 0;
    while (index < charts.length && !isKpi(charts[index].chartType)) {
      const span = narrow ? columns : chartSpan(charts[index], columns);
      if (row.length > 0 && used + span > columns) break;
      row.push({ chart: charts[index], span });
      used += span;
      index += 1;
      if (used >= columns) break;
    }
    const units = row.map(({ span }) => Math.round(ROW_UNITS * span / used));
    units[units.length - 1] += ROW_UNITS - units.reduce((sum, unit) => sum + unit, 0);
    const lone = row.length === 1 && WIDE_TYPES.has(row[0].chart.chartType) && !row[0].chart.layout?.height;
    rows.push({
      kpi: false,
      height: lone ? "tall" : tallest(row.map(({ chart: entry }) => entry), "standard"),
      charts: row.map(({ chart: entry }, at) => ({ id: entry.id, kpi: false, units: units[at] }))
    });
  }
  return rows;
}
function tallest(charts, fallback) {
  return charts.map((chart) => chart.layout?.height ?? fallback).reduce((best, height) => HEIGHT_RANK[height] > HEIGHT_RANK[best] ? height : best, charts.length ? "compact" : fallback);
}
var WIDTH_WORDS = { 12: "full width", 9: "three quarters", 8: "two thirds", 6: "half", 4: "a third", 3: "a quarter" };
function layoutLines(rows) {
  return rows.map((row, at) => {
    const cells = row.charts.map((chart) => `${chart.id} (${WIDTH_WORDS[chart.units] ?? `${chart.units}/12`})`).join(", ");
    return `- row ${at + 1}${row.kpi ? ", KPI tiles" : ""} (${row.height}): ${cells}`;
  });
}
var GRID_ROW = 20;
var overlaps = (a, b) => a.id !== b.id && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
function gridItemFor(items, chart) {
  const bottom = items.reduce((max, item) => Math.max(max, item.y + item.h), 0);
  const kpi = isKpi(chart.chartType);
  const w = kpi ? 3 : (chart.layout?.span ?? (WIDE_TYPES.has(chart.chartType) ? 2 : 1)) >= 2 ? ROW_UNITS : ROW_UNITS / 2;
  const h = kpi ? 8 : chart.layout?.height === "tall" ? 24 : chart.layout?.height === "compact" ? 10 : 17;
  return { id: chart.id, x: 0, y: bottom, w, h };
}
function gridProblem(items, ids) {
  const placed = new Set(items.map((item) => item.id));
  if (placed.size !== items.length) return "a chart is placed twice";
  const missing = ids.filter((id) => !placed.has(id));
  if (missing.length > 0) return `no place for ${missing.join(", ")}`;
  const unknown = items.filter((item) => !ids.includes(item.id)).map((item) => item.id);
  if (unknown.length > 0) return `no chart ${unknown.join(", ")} on the board`;
  const bad = items.find((item) => ![item.x, item.y, item.w, item.h].every(Number.isInteger) || item.x < 0 || item.y < 0 || item.w < 1 || item.h < 1 || item.x + item.w > ROW_UNITS);
  if (bad) return `${bad.id} lies outside the ${ROW_UNITS} columns`;
  const clash = items.find((item) => items.some((other) => overlaps(item, other)));
  return clash ? `${clash.id} overlaps another chart` : void 0;
}
function gridLines(items) {
  return [...items].sort((a, b) => a.y - b.y || a.x - b.x).map((item) => `- ${item.id}: columns ${item.x + 1}\u2013${item.x + item.w}, rows ${item.y + 1}\u2013${item.y + item.h} (${WIDTH_WORDS[item.w] ?? `${item.w}/12`}, ${item.h * GRID_ROW}px tall)`);
}

// src/board.ts
var TITLE_CHARS_PER_UNIT = 7.5;
var layoutShape = z.object({
  span: z.number().int().min(1).max(4).optional().describe("Board columns the chart spans. Default: the full row for time series, maps and Gantt charts, else one column."),
  height: z.enum(["compact", "standard", "tall"]).optional().describe("compact (~130px) for KPI tiles and sparklines, standard (~280px, the default), tall (~420px) for a lead chart, a map, or many categories. A row takes its tallest chart's height.")
}).describe("Where the chart sits on the board. KPI Cards that follow each other share a row of up to four.");
function boardFieldsShape(themeShape) {
  return {
    title: z.string().optional().describe('The headline: what the board shows or is for, in words, e.g. "Sales recovered in Q3, led by Europe". The card draws it largest; every board needs one.'),
    subtitle: z.string().optional().describe('The deck: the data, its scope and period, e.g. "Monthly revenue by region and product, Jan\u2013Sep 2025, $m".'),
    source: z.string().optional().describe('The footer: where the data comes from and when, e.g. "Source: company ledger, as of 30 Sep 2025".'),
    theme_spec: themeShape.describe("The theme of every chart that does not set its own; the card takes its fonts and colours. Prefer setting it here, once, over per chart."),
    colors: z.record(z.string(), z.record(z.string(), z.string())).optional().describe('Colours bound to values, per field: { "Category": { "Jewelry": "#c0392b" } }. Every chart that colours by the field takes them (its own colors win); values left out take the palette. For one colour per value across the board, and across later turns: pass the same map again.'),
    columns: z.number().int().min(1).max(4).optional().describe("Board columns. Default: 2 once the board holds two charts that are not KPI tiles, else 1.")
  };
}
function boardChartShape(assemblyInputShape2) {
  return z.object({
    id: z.string().describe("Names the chart on the board; link_spec, grid and the report use it."),
    ...assemblyInputShape2,
    // The chart's own schema, not a re-described copy: zod would write a copy out in full again.
    ...updatesShape,
    layout: layoutShape.optional(),
    ...viewShape
  });
}
var linkSpecShape = z.object({
  fields: z.array(z.string()).describe(
    'The fields the charts connect on (e.g. ["country", "region"]). A selection is about the fields its interaction selects by: a clicked mark all of them it carries, a group focus its group field, a brush its axis field. Every other chart emphasizes its marks that match on each of those fields it carries. A chart joins a field only if its marks carry it: encode it, on detail if nothing else shows it.'
  ),
  charts: z.record(z.string(), z.object({ send: z.boolean().optional(), receive: z.boolean().optional() })).optional().describe("Per chart id: send: false keeps its selections to itself; receive: false keeps it as drawn, as an overview does.")
}).describe("How the charts on the board connect: by the fields they share. One selection holds at a time; a new one replaces the last.");
function chartFindings(updates, result) {
  const ops = (result.updates ?? []).flatMap((check) => check.ops);
  const failed = ops.filter((op) => !op.ok).length;
  const lines = [];
  if (failed > 0) {
    lines.push(`${failed} of ${ops.length} update ops do not apply; the chart draws without them. Fix each one, or tell the user what is missing.`);
  } else if ((updates?.length ?? 0) > 0) {
    lines.push(`All ${ops.length} update ops apply.`);
  }
  lines.push(...result.warnings.map((warning) => warning.message));
  return lines;
}
function withBoardTheme(input, board) {
  return input.theme_spec !== void 0 || board.theme_spec === void 0 ? input : { ...input, theme_spec: board.theme_spec };
}
function withBoardColors(input, board) {
  if (!board.colors) return input;
  const types = { ...input.semantic_types ?? {} };
  let changed = false;
  const encoded = new Set(Object.values(input.chart_spec.encodings ?? {}).flatMap((value) => [value].flat()).map((value) => typeof value === "string" ? value : value?.field));
  for (const [field, colors] of Object.entries(board.colors)) {
    if (!encoded.has(field)) continue;
    const current = types[field];
    const annotation = typeof current === "string" ? { semanticType: current } : { ...current ?? {} };
    annotation.colors = { ...colors, ...annotation.colors ?? {} };
    types[field] = annotation;
    changed = true;
  }
  return changed ? { ...input, semantic_types: types } : input;
}
async function prepareChart(args, validate, board) {
  const { id, updates, layout, view, fromFile: keptFromFile, ...rest } = args;
  const own = withBoardColors(toAssemblyInput(rest), board);
  const fromFile = typeof own.data?.url === "string" || keptFromFile === true;
  const { result, input } = await validate(withBoardTheme(own, board), updates);
  if (!result.valid) {
    const errors = result.errors.map((e) => e.message).join("; ");
    return { errors, outcome: { id, drawn: false, findings: [`\u2717 not drawn: ${errors}`] } };
  }
  const opensAsTable = view === "table" && !drawsAsTable(input.chart_spec.chartType);
  const stored = { ...input, theme_spec: own.theme_spec };
  return {
    chart: {
      id,
      input: stored,
      ...updates ? { updates } : {},
      ...layout ? { layout } : {},
      ...opensAsTable ? { view } : {},
      ...fromFile ? { fromFile: true } : {}
    },
    outcome: { id, drawn: true, findings: chartFindings(updates, result) }
  };
}
function relink(board) {
  board.linked = board.link_spec ? validateLinks(Object.fromEntries(board.charts.map((chart) => [chart.id, chart.input])), board.link_spec) : void 0;
}
function layoutCharts(board) {
  return board.charts.map((chart) => ({ id: chart.id, chartType: chart.input.chart_spec.chartType, layout: chart.layout }));
}
function fitGrid(board) {
  if (!board.grid) return void 0;
  const ids = new Set(board.charts.map((chart) => chart.id));
  let grid = board.grid.filter((item) => ids.has(item.id));
  for (const chart of board.charts) {
    if (!grid.some((item) => item.id === chart.id)) {
      grid = [...grid, gridItemFor(grid, { id: chart.id, chartType: chart.input.chart_spec.chartType, layout: chart.layout })];
    }
  }
  const problem = gridProblem(grid, board.charts.map((chart) => chart.id));
  if (problem) {
    board.grid = void 0;
    return `The grid was dropped for the rows: ${problem}.`;
  }
  board.grid = grid;
  return void 0;
}
var ROW_MARKS = /* @__PURE__ */ new Set(["Bar Chart", "Stacked Bar Chart", "Grouped Bar Chart", "Bar Table", "Lollipop Chart", "Pie Chart", "Heatmap"]);
function stackedRepeats(input) {
  const { chartType, encodings = {} } = input.chart_spec;
  if (!ROW_MARKS.has(chartType)) return void 0;
  const fieldOf = (value) => typeof value === "string" ? value : value?.field;
  const aggregated = Object.values(encodings).some((value) => typeof value === "object" && value !== null && "aggregate" in value);
  if (aggregated) return void 0;
  const rows = input.data.values ?? [];
  const fields = [...new Set(Object.values(encodings).map(fieldOf).filter((field) => !!field))];
  const typeOf = (field) => {
    const annotation = input.semantic_types?.[field];
    return typeof annotation === "string" ? annotation : annotation?.semanticType;
  };
  const heatColor = chartType === "Heatmap" ? fieldOf(encodings.color) : void 0;
  const typed = heatColor ? [heatColor] : fields.filter((field) => isMeasureType(typeOf(field) ?? ""));
  const categories = typed.length === 1 ? fields.filter((field) => field !== typed[0]) : fields.filter((field) => rows.some((row) => typeof row?.[field] === "string"));
  const measure = typed.length === 1 ? typed[0] : fields.find((field) => !categories.includes(field) && rows.some((row) => typeof row?.[field] === "number"));
  if (categories.length === 0 || !measure) return void 0;
  const keys = new Set(rows.map((row) => JSON.stringify(categories.map((field) => row?.[field]))));
  if (keys.size === rows.length) return void 0;
  const channel = Object.entries(encodings).find(([, value]) => fieldOf(value) === measure)?.[0] ?? "x";
  return `draws ${rows.length} rows as ${keys.size} ${categories.join(" \xD7 ")} groups, so each mark is a stack of slices, one per row: sum the rows first, or set encodings.${channel}.aggregate to "sum".`;
}
function boardReview(board) {
  const fix = [];
  const notes = [];
  if (!board.title) notes.push("No board title: set title to what the board shows or is for, in words.");
  if (board.title && board.title.length > 90) notes.push("The board title is long; keep it to one line and move the detail to subtitle.");
  const kpis = board.charts.filter((chart) => isKpi(chart.input.chart_spec.chartType)).length;
  const dashboard = kpis > 0 || board.charts.length >= 3;
  if (dashboard && !board.subtitle) notes.push("No subtitle: say the data, its scope, period and units.");
  const untitled = board.charts.filter((chart) => !isKpi(chart.input.chart_spec.chartType) && !chart.input.chart_spec.title).map((chart) => chart.id);
  if (dashboard && untitled.length > 0) notes.push(`No title on ${untitled.join(", ")}: each chart draws its title as its heading; name what the chart shows.`);
  const charts = layoutCharts(board);
  const units = new Map(boardRows(charts, boardColumns(charts, board.columns)).flatMap((row) => row.charts.map((cell) => [cell.id, cell.units])));
  const long = board.charts.flatMap((chart) => {
    const title = chart.input.chart_spec.title;
    const limit = Math.round((units.get(chart.id) ?? ROW_UNITS) * TITLE_CHARS_PER_UNIT);
    return title && title.length > limit ? [`${chart.id} (${title.length} characters, about ${limit} fit)`] : [];
  });
  if (long.length > 0) notes.push(`Chart titles that wrap at their width: ${long.join(", ")}; shorten each to one line and move detail to its subtitle.`);
  for (const chart of board.charts) {
    const stacked = stackedRepeats(chart.input);
    if (stacked) fix.push(`${chart.id} ${stacked}`);
  }
  const sized = board.charts.filter((chart) => chart.input.chart_spec.baseSize || chart.input.chart_spec.canvasSize).map((chart) => chart.id);
  if (sized.length > 0) notes.push(`${sized.join(", ")} set baseSize or canvasSize: on a board each chart takes its cell's size, set by layout.span and layout.height, so these are not used.`);
  if (kpis > 5) notes.push(`${kpis} KPI tiles: unless the user asked for them, keep the three to five numbers the reader acts on.`);
  if (board.charts.length - kpis > 6) notes.push(`${board.charts.length - kpis} charts: unless the user asked for them, a board reads best with up to six.`);
  const themes = new Set(board.charts.map((chart) => JSON.stringify(chart.input.theme_spec ?? null)).filter((theme) => theme !== "null"));
  if (themes.size > 1 || themes.size === 1 && board.theme_spec !== void 0) {
    notes.push("Charts set their own themes; set theme_spec once on the board and drop it from the charts so the board reads as one piece.");
  }
  return { fix, noted: notes };
}
var RESULT_COPY_LIMIT = 4096;
function fitsInResult(board) {
  if (board.charts.some((chart) => chart.fromFile)) return false;
  return Buffer.byteLength(JSON.stringify(board), "utf8") <= RESULT_COPY_LIMIT;
}
function boardSnapshot(board) {
  return {
    ...board,
    charts: board.charts.map((chart) => ({ ...chart })),
    ...board.link_spec ? { link_spec: { ...board.link_spec } } : {},
    ...board.linked ? { linked: { ...board.linked } } : {},
    ...board.grid ? { grid: board.grid.map((item) => ({ ...item })) } : {}
  };
}
async function assembleBoard(spec, kind, validate) {
  const board = {
    id: `${kind}-${randomBytes(8).toString("hex")}`,
    kind,
    ...spec.title !== void 0 ? { title: spec.title } : {},
    ...spec.subtitle !== void 0 ? { subtitle: spec.subtitle } : {},
    ...spec.source !== void 0 ? { source: spec.source } : {},
    ...spec.theme_spec !== void 0 ? { theme_spec: spec.theme_spec } : {},
    ...spec.colors !== void 0 ? { colors: spec.colors } : {},
    ...spec.columns !== void 0 ? { columns: spec.columns } : {},
    ...spec.grid ? { grid: spec.grid } : {},
    charts: []
  };
  const outcomes = [];
  for (const chartArgs of spec.charts) {
    const { chart, outcome } = await prepareChart(chartArgs, validate, board);
    outcomes.push(outcome);
    if (chart) board.charts.push(chart);
  }
  if (spec.link_spec) board.link_spec = spec.link_spec;
  relink(board);
  const notes = [fitGrid(board)].filter((note) => note !== void 0);
  return { board, outcomes, notes };
}
var gridShape = z.array(z.object({ id: z.string(), x: z.number(), y: z.number(), w: z.number(), h: z.number() })).describe("Where each chart sits on a 12-column grid, as the reader arranged it on a card; the card's context gives it. Leave it out for rows.");

// src/report.ts
function shownText(board) {
  return `The ${board.kind === "chart" ? "chart" : "board"} is on screen in a new card. What the reader does on it reaches you with their next message. To change it, change the spec and call show again: a new card shows it, and earlier cards stay as they were.`;
}
var TO_FIX = "Nothing is on screen: fix what this report lists, then call show with the whole spec.";
var CLEAN = "Nothing to fix: call show with this spec.";
var HELD = "Not drawn yet: fix what this report lists, then call show again with the whole spec.";
var FIX_HEAD = "Fix before it draws:";
var NOTED_HEAD = "Noted (the card draws with these; change nothing now unless the user asks, and mention what matters in your reply):";
function reportBody(board, outcomes, notes = []) {
  if (board.kind === "chart") {
    const findings = outcomes.flatMap((outcome) => outcome.findings);
    return {
      fix: findings.filter(isError).map(bullet),
      noted: [...notes, ...findings.filter((finding) => !isError(finding))].map(bullet)
    };
  }
  return boardBody(board, outcomes, notes);
}
function viewReport(board, outcomes, notes = [], shown = false) {
  const { fix, noted } = reportBody(board, outcomes, notes);
  const next = shown === "shown" ? shownText(board) : shown === "held" ? HELD : fix.length > 0 ? TO_FIX : CLEAN;
  const sections = [
    ...fix.length > 0 ? [FIX_HEAD, ...fix] : [],
    ...noted.length > 0 ? [NOTED_HEAD, ...noted] : []
  ];
  if (board.kind === "chart") return [next, ...sections].join("\n");
  const head = `Board${board.title ? ` "${board.title}"` : ""}: ${board.charts.length} chart${board.charts.length === 1 ? "" : "s"} (${board.charts.map((chart) => chart.id).join(", ") || "none"}).`;
  return [head, next, ...board.charts.length > 0 ? [layoutLine(board)] : [], ...sections.length > 0 ? ["", ...sections] : []].join("\n");
}
function isError(finding) {
  return finding.startsWith("\u2717");
}
function grouped(outcomes, keep) {
  const charts = /* @__PURE__ */ new Map();
  for (const outcome of outcomes) {
    for (const finding of outcome.findings.filter(keep)) charts.set(finding, [...charts.get(finding) ?? [], outcome.id]);
  }
  const groups = /* @__PURE__ */ new Map();
  for (const [finding, ids] of charts) groups.set(ids.join(", "), [...groups.get(ids.join(", ")) ?? [], finding]);
  return [...groups].flatMap(([ids, findings]) => [`${ids}:`, ...findings.map(bullet)]);
}
function boardBody(board, outcomes, notes) {
  const links = linkFindings(board);
  const review = boardReview(board);
  const fields = board.link_spec?.fields.join(", ");
  return {
    fix: [
      ...grouped(outcomes, isError),
      ...links.fix.length > 0 ? [`Links (${fields}):`, ...links.fix.map(bullet)] : [],
      ...review.fix.length > 0 ? ["Review:", ...review.fix.map(bullet)] : []
    ],
    noted: [
      ...notes.map(bullet),
      ...grouped(outcomes, (finding) => !isError(finding)),
      ...links.noted.length > 0 ? [`Link notes (${fields}); change nothing unless the user asked for that connection:`, ...links.noted.map(bullet)] : [],
      ...review.noted.length > 0 ? ["Review:", ...review.noted.map(bullet)] : []
    ]
  };
}
function bullet(text) {
  return `- ${text}`;
}
function layoutLine(board) {
  if (board.grid) return `Layout: the reader's grid; keep passing it, or leave it out for rows. ${gridLines(board.grid).map(unbullet).join("; ")}.`;
  const charts = board.charts.map((chart) => ({ id: chart.id, chartType: chart.input.chart_spec.chartType, layout: chart.layout }));
  return `Layout: ${layoutLines(boardRows(charts, boardColumns(charts, board.columns))).map(unbullet).join("; ")}.`;
}
function unbullet(line) {
  return line.replace(/^- /, "");
}
function isUnlinked(link) {
  return link.sends.length === 0 && link.receives.length === 0;
}
function linkFindings(board) {
  const fix = [];
  const noted = [];
  if (!board.link_spec || !board.linked) return { fix, noted };
  const roles = board.link_spec.charts ?? {};
  const types = new Map(board.charts.map((chart) => [chart.id, chart.input.chart_spec.chartType]));
  for (const [id, link] of Object.entries(board.linked)) {
    if (roles[id]?.send === false && roles[id]?.receive === false) continue;
    if (isUnlinked(link)) {
      const fixable = link.notes.some((note) => note.includes("its marks do not carry") || note.startsWith('no chart "'));
      if (fixable) fix.push(`\u2717 ${id}: not linked; ${link.notes.join("; ")}`);
      else if (!isKpi(types.get(id) ?? "")) noted.push(`${id}: not linked; ${link.notes.join("; ")}`);
    } else if (link.notes.length > 0) {
      noted.push(`${id}: ${link.notes.join("; ")}`);
    }
  }
  for (const field of board.link_spec.fields) {
    const carriers = board.charts.map((chart) => chart.id).filter((id) => board.linked[id] && !board.linked[id].notes.some((note) => note.startsWith(`leaves out ${field}:`)));
    if (carriers.length < 2 && !fix.some((line) => line.includes(`its marks do not carry ${field};`))) {
      fix.push(`\u2717 ${field} joins nothing: ${carriers.length === 0 ? "no chart carries it" : `only ${carriers[0]} carries it`}; drop it from link_spec.fields, or encode it on another chart.`);
    }
  }
  return { fix, noted };
}

// src/server.ts
var AGENT_SKILL_RESOURCE_URI = "flint://agent-skill";
var THEME_SKILL_RESOURCE_URI = "flint://theme-skill";
var INTERACTION_SKILL_RESOURCE_URI = "flint://interaction-skill";
var BOARD_SKILL_RESOURCE_URI = "flint://board-skill";
var APP_SKILL_RESOURCE_URI = "flint://app-skill";
var AGENT_SKILL_ASSET = new URL("../assets/flint-chart-author.SKILL.md", import.meta.url);
var THEME_SKILL_ASSET = new URL("../assets/flint-theme-author.SKILL.md", import.meta.url);
var INTERACTION_SKILL_ASSET = new URL("../assets/flint-interaction-author.SKILL.md", import.meta.url);
var BOARD_SKILL_ASSET = new URL("../assets/flint-board-author.SKILL.md", import.meta.url);
var APP_SKILL_ASSET = new URL("../assets/flint-app-author.SKILL.md", import.meta.url);
var VIEW_RESOURCE_URI = "ui://flint-chart/view.html";
var VIEW_ASSET = new URL("../assets/flint-app.html", import.meta.url);
var VIEW_PLACEHOLDER = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Flint Chart</title></head><body style="font-family:Arial,sans-serif;color:#6b6b6b;padding:24px">Flint chart view UI is not built. Run <code>npm run build:ui</code> in packages/flint-mcp to generate it.</body></html>`;
var SKILL_ASSETS = {
  chart: AGENT_SKILL_ASSET,
  theme: THEME_SKILL_ASSET,
  interaction: INTERACTION_SKILL_ASSET,
  board: BOARD_SKILL_ASSET,
  app: APP_SKILL_ASSET
};
var SKILL_NAMES = Object.keys(SKILL_ASSETS);
function readSkill(name) {
  return readFileSync(SKILL_ASSETS[name], "utf8");
}
var readAgentSkill = () => readSkill("chart");
var readThemeSkill = () => readSkill("theme");
var readInteractionSkill = () => readSkill("interaction");
function skillSections(text) {
  const sections = [];
  let fenced = false;
  let offset = 0;
  for (const line of text.split("\n")) {
    if (line.startsWith("```")) fenced = !fenced;
    else if (!fenced && /^#{2,3} /.test(line)) {
      const level = line.startsWith("### ") ? 3 : 2;
      sections.push({ heading: line.slice(level + 1).trim(), level, start: offset });
    }
    offset += line.length + 1;
  }
  return sections;
}
function headingKey(heading) {
  return heading.replace(/^#+\s*/, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
function skillSection(text, heading) {
  const sections = skillSections(text);
  const wanted = headingKey(heading);
  const only = (test) => {
    const found = sections.flatMap((section, at) => test(headingKey(section.heading)) ? [at] : []);
    return found.length === 1 ? found[0] : -1;
  };
  let index = sections.findIndex((section) => headingKey(section.heading) === wanted);
  if (index < 0 && wanted) index = only((key) => `${key} `.startsWith(`${wanted} `));
  if (index < 0 && wanted) {
    const words = wanted.split(" ");
    index = only((key) => words.every((word) => key.split(" ").includes(word)));
  }
  if (index < 0) {
    throw new Error(
      `No section "${heading}". Sections: ${sections.map((section) => `"${section.heading}"`).join(", ")}.`
    );
  }
  const { level, start } = sections[index];
  const end = sections.slice(index + 1).find((section) => section.level <= level)?.start ?? text.length;
  return text.slice(start, end).trimEnd() + "\n";
}
function readViewHtml() {
  try {
    return readFileSync(VIEW_ASSET, "utf8");
  } catch {
    return VIEW_PLACEHOLDER;
  }
}
function jsonResult(value) {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}
function toStructured(value) {
  return JSON.parse(JSON.stringify(value));
}
function errorResult(err) {
  const message = err instanceof Error ? err.message : String(err);
  return { content: [{ type: "text", text: `Error: ${message}` }], isError: true };
}
function dataAccessNote(options) {
  if (options.disableFileReference) {
    return " Local data: this server CANNOT read local files \u2014 do NOT set data.url. Provide every dataset inline via data.values (an array of row objects). Remote URLs are not fetched.";
  }
  return " Local data: reference a local CSV/TSV/JSON file by path in data.url (a relative path is looked up in the client's project folders, then the server's working directory; an absolute path always works) or pass rows inline via data.values. For data you download or generate, create a folder in the current project (e.g. ./flint-data) and reference files from it. Remote URLs are not fetched.";
}
function resolveBackends(options = {}) {
  const requested = options.enabledBackends?.length ? options.enabledBackends : [...SUPPORTED_BACKENDS];
  const enabled = requested.filter(
    (b) => SUPPORTED_BACKENDS.includes(b)
  );
  if (enabled.length === 0) {
    throw new Error(
      `no valid backends enabled; choose from: ${SUPPORTED_BACKENDS.join(", ")}`
    );
  }
  return enabled;
}
function createServer(options = {}) {
  const backends = resolveBackends(options);
  const dataSourceOptions = {
    disableFileReference: options.disableFileReference
  };
  const assemblyInputShape2 = buildAssemblyInputShape(options.disableFileReference);
  const backendEnum = z.enum(backends).describe(`Rendering backend. One of: ${backends.join(", ")}.`);
  const server = new McpServer(
    { name: "flint-chart-mcp", version: VERSION },
    {
      instructions: 'Flint compiles one semantic chart spec (ChartAssemblyInput) into Vega-Lite, ECharts, Chart.js or Plotly. Before your first chart, call get_flint_skill with skill "chart" once and keep it for the conversation. By DEFAULT, show a chart whenever the host supports MCP App UIs, with the lightest view that answers: one question is one chart, passed to show as chart; the card draws it live with an editing panel, and its report says what to fix. An open question ("how did X do", "what does this data say", "tell me something interesting") gets the one chart that answers it best, or two side by side only when it has two halves; name in your reply what else you could show, and draw it when the user asks. One view split by a category (a panel per region, same measure) is still one chart, with column or row encodings. A board is for when the user asks for one: a dashboard, an overview, KPI tiles, linked views, or several charts named in one turn: load skill "board", then call show with it. show checks the spec itself: no need to validate first; when it returns fixes, nothing was drawn, so fix and call show again. The server keeps nothing between calls: to change a chart, change its spec and call show again. list_chart_types lists the chart types; pass chartType for one type\'s guidance, properties and presets. The editing panel is not interactivity: when the user asks for behaviour on a chart (hover, click, brush, zoom, filter) or for marks on it (notes, emphasis, a reference line), load skill "interaction". Load skill "theme" to create or substantially customize a ThemeSpec (list_themes for presets), and skill "app" only when the user asks for code. Use render_chart for a static PNG/SVG only when the host has no App UI or the user wants an image, and compile_chart for backend JSON. Pass `section` with a heading to get only part of a skill.' + dataAccessNote(options)
    }
  );
  let roots;
  server.server.setNotificationHandler(RootsListChangedNotificationSchema, async () => {
    roots = void 0;
  });
  const clientRoots = () => {
    if (options.disableFileReference || !server.server.getClientCapabilities()?.roots) return Promise.resolve([]);
    roots ??= server.server.listRoots().then((result) => result.roots.filter((root) => root.uri.startsWith("file:")).map((root) => fileURLToPath(root.uri))).catch(() => []);
    return roots;
  };
  server.registerTool(
    "render_chart",
    {
      title: "Render chart",
      description: "Compile a Flint chart spec for a backend and render it to a STATIC image (PNG) or vector (SVG), returned inline. Rendering is local/in-process. The chartjs backend supports PNG only. Prefer show instead when the host supports MCP App UIs; use render_chart for a static artifact or when no App UI is available.",
      inputSchema: {
        ...referencedShape(assemblyInputShape2, "chart"),
        backend: backendEnum,
        format: z.enum(["png", "svg"]).optional().describe("Output format. Default: png. chartjs supports png only."),
        scale: z.number().min(0.5).max(4).optional().describe("Device scale for PNG raster (1 = design size, 2 = retina). Default: 1."),
        background: z.string().optional().describe("Background color (CSS color). Default: #ffffff.")
      }
    },
    async (args) => {
      try {
        const input = toAssemblyInput({ ...args, ...checkArgs(assemblyInputShape2, args) });
        const res = await renderChart(input, args.backend, {
          format: args.format,
          scale: args.scale,
          background: args.background,
          disableFileReference: dataSourceOptions.disableFileReference,
          roots: await clientRoots()
        });
        const note = `${res.backend} \xB7 ${res.format} \xB7 ${res.width}\xD7${res.height}px` + (res.warnings.length ? ` \xB7 ${res.warnings.length} warning(s)` : "");
        if (res.format === "svg") {
          return {
            content: [
              { type: "text", text: res.svg },
              { type: "text", text: note }
            ]
          };
        }
        return {
          content: [
            { type: "image", data: res.base64, mimeType: res.mimeType },
            { type: "text", text: note }
          ]
        };
      } catch (err) {
        return errorResult(err);
      }
    }
  );
  server.registerTool(
    "compile_chart",
    {
      title: "Compile chart spec",
      description: "Compile a Flint chart spec to a backend-native spec object (Vega-Lite / ECharts / Chart.js) without rendering. Returns the spec JSON, assembly warnings, and the computed layout size.",
      inputSchema: { ...referencedShape(assemblyInputShape2, "chart"), backend: backendEnum }
    },
    async (args) => {
      try {
        const input = toAssemblyInput({ ...args, ...checkArgs(assemblyInputShape2, args) });
        await installFlintTextMeasurer();
        return jsonResult(compileChart(input, args.backend, { ...dataSourceOptions, roots: await clientRoots() }));
      } catch (err) {
        return errorResult(err);
      }
    }
  );
  server.registerTool(
    "validate_chart",
    {
      title: "Validate chart spec",
      description: 'Validate a Flint chart spec for a backend without rendering. Every backend returns the validation result as JSON (also in structuredContent). For vegalite, a second block follows: the report of what to act on (errors, warnings, interaction_spec entries the chart drops, and update ops that will not apply, \u2717), the same report show returns; "Nothing to fix" when it is clean. For a host with no card UI; with a card, call show directly, which runs the same check. Nothing is kept between calls.',
      inputSchema: { ...referencedShape({ ...assemblyInputShape2, ...updatesShape }, "chart"), backend: backendEnum }
    },
    async (args) => {
      try {
        args = { ...args, ...checkArgs({ ...assemblyInputShape2, ...updatesShape }, args) };
        const { result } = validateChart(toAssemblyInput(args), args.backend, {
          ...dataSourceOptions,
          roots: await clientRoots(),
          updates: args.updates
        });
        if (args.backend !== "vegalite") return { ...jsonResult(result), structuredContent: toStructured(result) };
        const findings = result.valid ? chartFindings(args.updates, result) : result.errors.map((error) => `\u2717 ${error.message}`);
        const chart = { id: "chart", kind: "chart", charts: [] };
        return {
          content: [
            ...jsonResult(result).content,
            { type: "text", text: viewReport(chart, [{ id: "chart", drawn: result.valid, findings }]) }
          ],
          structuredContent: toStructured(result)
        };
      } catch (err) {
        return errorResult(err);
      }
    }
  );
  server.registerTool(
    "list_chart_types",
    {
      title: "List chart types",
      description: "The chart types, each with its channels and a one-line note on what it is for, for a backend (or all). Pass `chartType` for one type in full: its guidance (map keys, which bar chart), its chartProperties with values, defaults and effects, and the interaction presets it supports in interaction_spec (Vega-Lite).",
      inputSchema: {
        backend: backendEnum.optional(),
        chartType: z.string().optional().describe("One chart type name, for its guidance, properties and presets.")
      }
    },
    async (args) => {
      try {
        return jsonResult(listChartTypes(args?.backend, args?.chartType));
      } catch (err) {
        return errorResult(err);
      }
    }
  );
  server.registerTool(
    "list_interaction_presets",
    {
      title: "List interaction presets",
      description: 'List the interaction presets for interaction_spec: what the reader does, what each needs from the chart, its reset gestures, and every option it accepts under `options`. Pass `chartType` for the presets a Vega-Lite chart type supports, or `type` for one preset. Which presets answer a request and how they combine is in get_flint_skill with skill "interaction", section "Add interactions".',
      inputSchema: {
        chartType: z.string().optional().describe("A Vega-Lite chart type name from list_chart_types."),
        type: z.string().optional().describe("One preset type, for its options alone.")
      }
    },
    async (args) => {
      try {
        return jsonResult(listInteractionPresets({ chartType: args?.chartType, type: args?.type }));
      } catch (err) {
        return errorResult(err);
      }
    }
  );
  server.registerTool(
    "get_flint_skill",
    {
      title: "Get Flint skill",
      description: "Return a bundled Flint skill as markdown. Read it once before you write the matching spec: `chart` for a ChartAssemblyInput, `theme` for a ThemeSpec, `interaction` for an interaction_spec or ChartUpdate layers (updates), `board` for a board spec, `app` for code that uses flint-chart in an application. Pass `section` with a heading to get only that part; an unknown section lists the headings. The same text is served as the flint://agent-skill, flint://theme-skill, flint://interaction-skill, flint://board-skill and flint://app-skill resources.",
      inputSchema: {
        skill: z.enum(SKILL_NAMES).describe("Which skill: chart, theme, interaction, board, or app."),
        section: z.string().optional().describe('One heading of the skill, e.g. "Update the chart" or "Muted annotations".')
      },
      annotations: { readOnlyHint: true }
    },
    async (args) => {
      try {
        const text = readSkill(args.skill);
        return { content: [{ type: "text", text: args.section ? skillSection(text, args.section) : text }] };
      } catch (err) {
        return errorResult(err);
      }
    }
  );
  server.registerTool(
    "list_themes",
    {
      title: "List themes",
      description: 'List Flint visual theme presets for `theme_spec` (for example, `theme_spec: "economist"`). Pass an `id` for preset-specific authoring guidance. To customize a preset, use an object with `extends` and a small set of overrides.',
      inputSchema: {
        id: z.string().optional()
      }
    },
    async (args) => {
      try {
        return jsonResult(listThemes(args?.id));
      } catch (err) {
        return errorResult(err);
      }
    }
  );
  const boardChart = boardChartShape(assemblyInputShape2);
  const boardFields = boardFieldsShape(assemblyInputShape2.theme_spec);
  const chartSpec = z.object({ ...assemblyInputShape2, ...updatesShape, ...viewShape }).describe("One chart: a ChartAssemblyInput with its update layers.");
  const boardSpec = z.object({
    ...boardFields,
    charts: z.array(boardChart).describe("The charts, in reading order: KPI tiles first, then the lead chart, then the charts that explain it."),
    link_spec: linkSpecShape.optional(),
    grid: gridShape.optional()
  }).describe("A board of several charts under one headline: a dashboard, a comparison, an overview with its detail.");
  const validateBoardChart = async (input, updates) => validateChart(input, "vegalite", { ...dataSourceOptions, roots: await clientRoots(), updates });
  const assemble = (args) => {
    if (args.chart === void 0 === (args.board === void 0)) throw new Error("Pass one of chart or board.");
    return args.chart !== void 0 ? assembleBoard({ charts: [{ ...args.chart, id: "chart" }] }, "chart", validateBoardChart) : assembleBoard(args.board, "board", validateBoardChart);
  };
  server.registerTool(
    "validate_board",
    {
      title: "Validate board",
      description: 'Check a board of several Flint charts without drawing it, for a host with no card UI or a static image; with a card, call show directly, which runs the same check. The report gives the layout in one line, what to fix before it draws, and what it would draw with. Before the first board, call get_flint_skill with skill "board".',
      inputSchema: referencedShape(boardSpec.shape, "board")
    },
    async (args) => {
      try {
        args = checkArgs(boardSpec.shape, args);
        const { board, outcomes, notes } = await assemble({ board: args });
        return { content: [{ type: "text", text: viewReport(board, outcomes, notes) }] };
      } catch (err) {
        return errorResult(err);
      }
    }
  );
  registerAppTool(
    server,
    "show",
    {
      title: "Show chart or board",
      description: "Put a chart or a board on screen: pass the full spec as chart or as board; there is no need to validate first. show checks the spec: one with errors, or with something it must not be drawn with (rows drawn as slices, a link that joins nothing), draws nothing and returns what to fix, so call show again with the fixed spec. Otherwise the card draws it live with an editing panel, and the result notes what it drew with; change nothing for those unless the user asks. Nothing is kept: to change what is on screen, change the spec and call show again; a new card shows it and earlier cards stay as they were.",
      inputSchema: {
        chart: chartSpec.optional(),
        board: boardSpec.optional()
      },
      _meta: { ui: { resourceUri: VIEW_RESOURCE_URI } }
    },
    async (args) => {
      try {
        const { board, outcomes, notes } = await assemble(args);
        const failed = outcomes.filter((outcome) => !outcome.drawn);
        if (failed.length > 0) {
          const text = `Nothing was drawn: ${failed.map((outcome) => `${outcome.id} ${outcome.findings.join("; ")}`).join("; ")}. Fix the spec and call show again.`;
          return { content: [{ type: "text", text }], _meta: { flint: { error: text } }, isError: true };
        }
        if (reportBody(board, outcomes, notes).fix.length > 0) {
          const text = viewReport(board, outcomes, notes, "held");
          return { content: [{ type: "text", text }], _meta: { flint: { held: HELD } }, isError: true };
        }
        const snapshot = boardSnapshot(board);
        return {
          content: [{ type: "text", text: viewReport(board, outcomes, notes, "shown") }],
          // A small board also rides in structuredContent, which a host keeps when it draws the card again.
          ...fitsInResult(snapshot) ? { structuredContent: { flint: { board: snapshot } } } : {},
          _meta: { flint: { board: snapshot } }
        };
      } catch (err) {
        return errorResult(err);
      }
    }
  );
  registerAppResource(
    server,
    "view",
    VIEW_RESOURCE_URI,
    { mimeType: RESOURCE_MIME_TYPE },
    async () => ({
      contents: [
        {
          uri: VIEW_RESOURCE_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: readViewHtml(),
          // Maps fetch their named boundaries from Flint's site: the view carries none of them.
          _meta: { ui: { permissions: { clipboardWrite: {} }, csp: { connectDomains: ["https://microsoft.github.io"] } } }
        }
      ]
    })
  );
  server.registerResource(
    "chart-types",
    "flint://chart-types",
    {
      title: "Flint chart types",
      description: "Catalog of chart types and channels across all enabled backends.",
      mimeType: "application/json"
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(listChartTypes(), null, 2)
        }
      ]
    })
  );
  server.registerResource(
    "agent-skill",
    AGENT_SKILL_RESOURCE_URI,
    {
      title: "Flint chart-author skill",
      description: "Bundled Flint authoring instructions for generating ChartAssemblyInput specs.",
      mimeType: "text/markdown",
      annotations: { audience: ["assistant"], priority: 1 }
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "text/markdown",
          text: readAgentSkill()
        }
      ]
    })
  );
  server.registerPrompt(
    "author_flint_chart",
    {
      title: "Author a Flint chart",
      description: "Load the Flint chart-author skill before generating, validating, compiling, or rendering Flint charts."
    },
    async () => ({
      description: "Use the bundled Flint chart-author skill to produce valid Flint specs.",
      messages: [
        {
          role: "user",
          content: {
            type: "resource",
            resource: {
              uri: AGENT_SKILL_RESOURCE_URI,
              mimeType: "text/markdown",
              text: readAgentSkill()
            }
          }
        },
        {
          role: "user",
          content: {
            type: "text",
            text: "Use these Flint instructions when creating chart specs. Generate ChartAssemblyInput inputs with chart_spec and semantic_types, validate before rendering when tools are available, and call the Flint MCP tools only after the spec follows the authoring contract."
          }
        }
      ]
    })
  );
  server.registerResource(
    "theme-skill",
    THEME_SKILL_RESOURCE_URI,
    {
      title: "Flint theme-author skill",
      description: "Bundled instructions for creating valid reusable Flint ThemeSpecs.",
      mimeType: "text/markdown",
      annotations: { audience: ["assistant"], priority: 1 }
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "text/markdown",
          text: readThemeSkill()
        }
      ]
    })
  );
  server.registerPrompt(
    "author_flint_theme",
    {
      title: "Author a Flint theme",
      description: "Load the Flint theme-author skill before creating, translating, refining, reviewing, or validating a ThemeSpec."
    },
    async () => ({
      description: "Use the bundled Flint theme-author skill to produce a valid ThemeSpec.",
      messages: [
        {
          role: "user",
          content: {
            type: "resource",
            resource: {
              uri: THEME_SKILL_RESOURCE_URI,
              mimeType: "text/markdown",
              text: readThemeSkill()
            }
          }
        },
        {
          role: "user",
          content: {
            type: "text",
            text: "Use these Flint instructions when creating or reviewing a ThemeSpec. Use list_themes when preset discovery or preset-specific guidance is needed. Return the bare reusable ThemeSpec and do not change chart semantics."
          }
        }
      ]
    })
  );
  server.registerResource(
    "interaction-skill",
    INTERACTION_SKILL_RESOURCE_URI,
    {
      title: "Flint interaction-author skill",
      description: "Bundled instructions for behaviour and state on a chart: when to add interactions, presets as one valid interaction_spec, and the ChartUpdate layers (updates) an agent leaves on a chart.",
      mimeType: "text/markdown",
      annotations: { audience: ["assistant"], priority: 1 }
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "text/markdown",
          text: readInteractionSkill()
        }
      ]
    })
  );
  server.registerResource(
    "board-skill",
    BOARD_SKILL_RESOURCE_URI,
    {
      title: "Flint board-author skill",
      description: "Bundled instructions for a board of several charts in one card: the headline, which charts, their layout, links between them, and refining the board from its report.",
      mimeType: "text/markdown",
      annotations: { audience: ["assistant"], priority: 1 }
    },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: "text/markdown", text: readSkill("board") }]
    })
  );
  server.registerResource(
    "app-skill",
    APP_SKILL_RESOURCE_URI,
    {
      title: "Flint app-author skill",
      description: "Bundled instructions for code that uses flint-chart: install, compile, mount with interactions, read the chart, apply updates, link charts, and bespoke interactions.",
      mimeType: "text/markdown",
      annotations: { audience: ["assistant"], priority: 1 }
    },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: "text/markdown", text: readSkill("app") }]
    })
  );
  server.registerPrompt(
    "author_flint_interaction",
    {
      title: "Author Flint interactions",
      description: "Load the Flint interaction-author skill before adding behaviour to a chart, or marks and emphasis (updates) on it."
    },
    async () => ({
      description: "Use the bundled Flint interaction-author skill to produce a valid interaction_spec or ChartUpdate.",
      messages: [
        {
          role: "user",
          content: {
            type: "resource",
            resource: {
              uri: INTERACTION_SKILL_RESOURCE_URI,
              mimeType: "text/markdown",
              text: readInteractionSkill()
            }
          }
        },
        {
          role: "user",
          content: {
            type: "text",
            text: "Use these Flint instructions for behaviour on a chart. For presets, use list_interaction_presets with chartType to confirm the ones the chart type supports, and return the bare interaction_spec without changing the chart spec. For a chart on screen, return one ChartUpdate."
          }
        }
      ]
    })
  );
  return server;
}
var DEFAULT_MCP_PATH = "/mcp";
var DEFAULT_MAX_BODY_BYTES = 32 * 1024 * 1024;
var BodyTooLargeError = class extends Error {
};
function readJsonBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new BodyTooLargeError());
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) {
        resolve(void 0);
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new SyntaxError("invalid JSON request body"));
      }
    });
    req.on("error", reject);
  });
}
function sendJsonError(res, status, message) {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    error: { code: status === 400 ? -32700 : -32600, message },
    id: null
  });
  res.writeHead(status, { "content-type": "application/json" });
  res.end(body);
}
function createMcpRequestListener(options = {}) {
  const path = options.path ?? DEFAULT_MCP_PATH;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const backends = resolveBackends(options);
  const serverOptions = {
    enabledBackends: options.enabledBackends,
    // The HTTP transport is remote: local files belong to the server, not the
    // user. Block local file references by default (secure-by-default); pass
    // disableFileReference:false explicitly to opt back in.
    disableFileReference: options.disableFileReference ?? true
  };
  const rebindingProtection = (options.allowedHosts?.length ?? 0) > 0 || (options.allowedOrigins?.length ?? 0) > 0;
  return (req, res) => {
    void handle(req, res).catch((err) => {
      if (!res.headersSent) {
        sendJsonError(res, 500, err instanceof Error ? err.message : "internal error");
      } else {
        res.end();
      }
    });
  };
  async function handle(req, res) {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    if (req.method === "GET" && (url.pathname === "/health" || url.pathname === "/")) {
      res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          name: "flint-chart-mcp",
          version: VERSION,
          status: "ok",
          transport: "http",
          backends
        })
      );
      return;
    }
    if (url.pathname !== path) {
      sendJsonError(res, 404, `not found; MCP endpoint is ${path}`);
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405, { allow: "POST", "content-type": "application/json" }).end(
        JSON.stringify({
          jsonrpc: "2.0",
          error: { code: -32600, message: "method not allowed; use POST for the MCP endpoint" },
          id: null
        })
      );
      return;
    }
    let body;
    try {
      body = await readJsonBody(req, maxBodyBytes);
    } catch (err) {
      if (err instanceof BodyTooLargeError) {
        sendJsonError(res, 413, `request body exceeds ${maxBodyBytes} bytes`);
      } else {
        sendJsonError(res, 400, "invalid JSON request body");
      }
      return;
    }
    const server = createServer(serverOptions);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: void 0,
      enableJsonResponse: true,
      ...rebindingProtection ? {
        enableDnsRebindingProtection: true,
        allowedHosts: options.allowedHosts,
        allowedOrigins: options.allowedOrigins
      } : {}
    });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  }
}
function startHttpServer(options = {}) {
  const port = options.port ?? 8080;
  const host = options.host ?? "0.0.0.0";
  const path = options.path ?? DEFAULT_MCP_PATH;
  const httpServer = createServer$1(createMcpRequestListener(options));
  return new Promise((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(port, host, () => {
      httpServer.removeListener("error", reject);
      const address = httpServer.address();
      const boundPort = typeof address === "object" && address ? address.port : port;
      resolve({
        server: httpServer,
        port: boundPort,
        url: `http://${host}:${boundPort}${path}`,
        close: () => new Promise(
          (res, rej) => httpServer.close((err) => err ? rej(err) : res())
        )
      });
    });
  });
}
var COMPILE_HELP = `flint-chart ${VERSION}

Compile a saved Flint ChartAssemblyInput JSON to SVG or PNG, entirely in-process.

Usage:
  flint-chart compile <input> [options]
  flint-chart <input> [options]              (shorthand, same as compile)

Arguments:
  <input>                 Path to JSON file containing ChartAssemblyInput, or "-" for stdin.

Options:
  --backend <id>          Rendering backend: ${SUPPORTED_BACKENDS.join(", ")}. Default: vegalite.
  --format <png|svg>      Output format. Default: svg (vegalite/echarts) or png (chartjs).
  --output <path>, -o <path>
                          Output file. Default: <input>.<format> next to input (chart.json \u2192 chart.svg).
                          Use "-" for stdout. Defaults to stdout when input is stdin and no output given.
  --scale <n>             Device scale for PNG (0.5\u20134). Default: 1.
  --background <color>    Background color. Default: #ffffff.
  -h, --help              Print this help and exit.
  -v, --version           Print version and exit.

Note:
  Relative data.url paths in the input resolve against the input file's
  directory, or against the current working directory when reading from stdin.

Examples:
  flint-chart compile chart.json --format svg
  flint-chart compile chart.json --backend echarts --format png --output chart.png
  cat chart.json | flint-chart compile - --format svg > chart.svg
  flint-chart chart.json --format svg --output chart.svg
`;
var CompileError = class extends Error {
  constructor(message, exitCode = 2) {
    super(message);
    this.exitCode = exitCode;
  }
  exitCode;
};
function parseCompileArgs(argv) {
  let input;
  let backend;
  let format;
  let output;
  let scale;
  let background;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      return { kind: "help" };
    } else if (arg === "-v" || arg === "--version") {
      return { kind: "version" };
    } else if (arg === "--backend") {
      backend = argv[++i];
      if (!backend) throw new CompileError("Missing value for --backend");
    } else if (arg.startsWith("--backend=")) {
      backend = arg.slice("--backend=".length);
    } else if (arg === "--format") {
      format = argv[++i];
      if (!format) throw new CompileError("Missing value for --format");
    } else if (arg.startsWith("--format=")) {
      format = arg.slice("--format=".length);
    } else if (arg === "--output" || arg === "-o") {
      output = argv[++i];
      if (!output) throw new CompileError("Missing value for --output");
    } else if (arg.startsWith("--output=")) {
      output = arg.slice("--output=".length);
    } else if (arg.startsWith("-o") && arg.length > 2 && !arg.startsWith("-output")) {
      output = arg.slice(2);
    } else if (arg === "--scale") {
      const raw = argv[++i];
      scale = Number(raw);
      if (!Number.isFinite(scale)) throw new CompileError(`Invalid --scale value: ${raw}`);
    } else if (arg.startsWith("--scale=")) {
      scale = Number(arg.slice("--scale=".length));
      if (!Number.isFinite(scale)) throw new CompileError(`Invalid --scale value: ${arg.slice("--scale=".length)}`);
    } else if (arg === "--background") {
      background = argv[++i];
      if (!background) throw new CompileError("Missing value for --background");
    } else if (arg.startsWith("--background=")) {
      background = arg.slice("--background=".length);
    } else if (arg === "-") {
      if (input) throw new CompileError(`Unexpected argument: ${arg} (input already set to "${input}")`);
      input = arg;
    } else if (arg.startsWith("-")) {
      throw new CompileError(`Unknown compile option: ${arg}
Run "flint-chart --help" for usage.`);
    } else {
      if (input) throw new CompileError(`Unexpected argument: ${arg} (input already set to "${input}")`);
      input = arg;
    }
  }
  if (!input) throw new CompileError('Missing <input> argument.\nRun "flint-chart --help" for usage.');
  const resolvedBackend = backend ?? "vegalite";
  if (!SUPPORTED_BACKENDS.includes(resolvedBackend)) {
    throw new CompileError(`Unsupported backend "${resolvedBackend}". Choose one of: ${SUPPORTED_BACKENDS.join(", ")}`);
  }
  let resolvedFormat;
  if (format) {
    const f = format.toLowerCase();
    if (f !== "png" && f !== "svg") throw new CompileError(`Unsupported format "${format}". Use "png" or "svg".`);
    resolvedFormat = f;
  } else {
    resolvedFormat = resolvedBackend === "chartjs" ? "png" : "svg";
  }
  if (resolvedBackend === "chartjs" && resolvedFormat === "svg") {
    throw new CompileError('the chartjs backend supports png output only (no SVG engine); request format "png"');
  }
  if (scale !== void 0 && (!Number.isFinite(scale) || scale < 0.5 || scale > 4)) {
    throw new CompileError(`Invalid --scale ${scale}: must be between 0.5 and 4`);
  }
  return {
    kind: "run",
    options: { input, backend: resolvedBackend, format: resolvedFormat, output, scale, background }
  };
}
var defaultCompileIo = {
  readStdin: () => readFileSync(0, "utf8"),
  stdout: (data) => process.stdout.write(data),
  stderr: (line) => process.stderr.write(line)
};
function readInputJson(inputPath, io) {
  let raw;
  let cwd;
  if (inputPath === "-") {
    try {
      raw = io.readStdin();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new CompileError(`Failed to read stdin: ${msg}`, 1);
    }
  } else {
    const abs = resolve(inputPath);
    try {
      raw = readFileSync(abs, "utf8");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new CompileError(`Failed to read input file "${inputPath}": ${msg}`, 1);
    }
    cwd = dirname(abs);
  }
  try {
    return { json: JSON.parse(raw), cwd };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new CompileError(`Invalid JSON in "${inputPath}": ${msg}`, 1);
  }
}
function resolveOutputPath(input, explicitOutput, format) {
  if (explicitOutput) {
    if (explicitOutput === "-") return void 0;
    return resolve(explicitOutput);
  }
  if (input === "-") return void 0;
  const absInput = resolve(input);
  const dir = dirname(absInput);
  const base = basename(absInput, extname(absInput));
  const outBase = base || "chart";
  return resolve(dir, `${outBase}.${format}`);
}
async function runCompile(argv, io = defaultCompileIo) {
  let parsed;
  try {
    parsed = parseCompileArgs(argv);
  } catch (err) {
    if (err instanceof CompileError) {
      io.stderr(`${err.message}
`);
      return err.exitCode;
    }
    throw err;
  }
  if (parsed.kind === "help") {
    io.stdout(COMPILE_HELP);
    return 0;
  }
  if (parsed.kind === "version") {
    io.stdout(`${VERSION}
`);
    return 0;
  }
  const opts = parsed.options;
  let json;
  let cwd;
  try {
    ({ json, cwd } = readInputJson(opts.input, io));
  } catch (err) {
    if (err instanceof CompileError) {
      io.stderr(`${err.message}
`);
      return err.exitCode;
    }
    throw err;
  }
  const input = json;
  if (input == null || typeof input !== "object" || !("chart_spec" in input) || !("data" in input)) {
    io.stderr(
      'Input JSON must be a ChartAssemblyInput with at least { data, chart_spec }.\nExample: { "data": { "values": [...] }, "chart_spec": { "chartType": "Bar Chart", "encodings": { "x": { "field": "a" }, "y": { "field": "b" } } } }\n'
    );
    return 2;
  }
  let result;
  try {
    result = await renderChart(input, opts.backend, {
      format: opts.format,
      scale: opts.scale,
      background: opts.background,
      cwd
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`Compile failed: ${msg}
`);
    return 1;
  }
  for (const w of result.warnings) io.stderr(`warning [${w.code}]: ${w.message}
`);
  const outPath = resolveOutputPath(opts.input, opts.output, opts.format);
  try {
    if (result.format === "svg") {
      const svg = result.svg ?? "";
      if (outPath) {
        writeFileSync(outPath, svg, "utf8");
        io.stderr(`Wrote ${result.backend} \xB7 ${result.format} \xB7 ${result.width}\xD7${result.height}px \u2192 ${outPath}
`);
      } else {
        io.stdout(svg);
      }
    } else {
      const buffer = result.buffer;
      if (outPath) {
        writeFileSync(outPath, buffer);
        io.stderr(`Wrote ${result.backend} \xB7 ${result.format} \xB7 ${result.width}\xD7${result.height}px \u2192 ${outPath}
`);
      } else {
        io.stdout(buffer);
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`Failed to write output: ${msg}
`);
    return 1;
  }
  return 0;
}

// src/cli.ts
var HELP = `flint-chart-mcp ${VERSION}

MCP server that compiles and renders Flint chart specs to Vega-Lite, ECharts,
or Chart.js artifacts (PNG/SVG), entirely in-process.

Usage:
  flint-chart-mcp [options]   Start the MCP server (stdio by default)

Options:
  --transport <stdio|http>  Transport to use. Default: stdio.
  --port <n>              HTTP port (http transport only). Default: 8080.
                          Overridden by the PORT or FLINT_MCP_PORT env var.
  --host <addr>           HTTP bind address (http transport only).
                          Default: 0.0.0.0. Override with FLINT_MCP_HOST.
  --path <path>           HTTP endpoint path (http transport only).
                          Default: ${DEFAULT_MCP_PATH}.
  --allowed-hosts <list>  Comma-separated Host header allowlist enabling
                          DNS-rebinding protection (http transport only).
  --allowed-origins <list> Comma-separated Origin header allowlist enabling
                           DNS-rebinding protection (http transport only).
  --backends <list>       Comma-separated backends to expose
                          (subset of: ${SUPPORTED_BACKENDS.join(", ")}).
                          Overridden by the FLINT_MCP_BACKENDS env var if set.
  --disable-file-reference
                          Reject local data.url file references and accept only
                          inline data.values. By default any local file the agent
                          references can be read (relative paths resolve against
                          the working directory). Also enabled by the
                          FLINT_MCP_DISABLE_FILE_REFERENCE env var. Recommended
                          (and a sensible default) for the http transport.
  --data-roots <list>     Deprecated and ignored. Local files are readable by default.
  --data-root <dir>       Deprecated and ignored. Local files are readable by default.
  -v, --version           Print version and exit.
  -h, --help              Print this help and exit.

Tools:
  validate_chart, validate_board, show, render_chart, compile_chart,
  list_chart_types, list_interaction_presets, list_themes, get_flint_skill

Resources:
  flint://agent-skill, flint://theme-skill, flint://interaction-skill,
  flint://board-skill, flint://app-skill, flint://chart-types, ui://flint-chart/view.html

Prompts:
  author_flint_chart, author_flint_theme, author_flint_interaction

Example MCP client config:
  { "command": "npx", "args": ["-y", "flint-chart-mcp"] }

Local file compile (no agent needed):
  flint-chart compile chart.json --format svg   (via the separate "flint-chart" binary)
  See "flint-chart --help" for compile options.
`;
function parseBackends(raw) {
  if (!raw) return void 0;
  const list = raw.split(",").map((s) => s.trim()).filter(Boolean);
  return list.length ? list : void 0;
}
function parseList(raw) {
  if (!raw) return void 0;
  const list = raw.split(",").map((s) => s.trim()).filter(Boolean);
  return list.length ? list : void 0;
}
function parseBoolEnv(raw) {
  if (raw == null) return void 0;
  const value = raw.trim().toLowerCase();
  if (value === "") return void 0;
  return value !== "0" && value !== "false" && value !== "no";
}
function parseArgs(argv) {
  const out = {
    transport: "stdio",
    disableFileReference: false,
    disableFileReferenceSet: false,
    usedDeprecatedDataRoots: false
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "-h":
      case "--help":
        process.stdout.write(HELP);
        process.exit(0);
        break;
      case "-v":
      case "--version":
        process.stdout.write(`${VERSION}
`);
        process.exit(0);
        break;
      case "--transport":
        out.transport = argv[++i] ?? "stdio";
        break;
      case "--port":
        out.port = Number(argv[++i]);
        break;
      case "--host":
        out.host = argv[++i];
        break;
      case "--path":
        out.path = argv[++i];
        break;
      case "--allowed-hosts":
        out.allowedHosts = parseList(argv[++i]);
        break;
      case "--allowed-origins":
        out.allowedOrigins = parseList(argv[++i]);
        break;
      case "--backends":
        out.backends = parseBackends(argv[++i]);
        break;
      case "--disable-file-reference":
        out.disableFileReference = true;
        out.disableFileReferenceSet = true;
        break;
      case "--data-roots":
      case "--data-root":
        i++;
        out.usedDeprecatedDataRoots = true;
        break;
      default:
        if (arg.startsWith("--transport=")) out.transport = arg.slice("--transport=".length);
        else if (arg.startsWith("--port=")) out.port = Number(arg.slice("--port=".length));
        else if (arg.startsWith("--host=")) out.host = arg.slice("--host=".length);
        else if (arg.startsWith("--path=")) out.path = arg.slice("--path=".length);
        else if (arg.startsWith("--allowed-hosts=")) out.allowedHosts = parseList(arg.slice("--allowed-hosts=".length));
        else if (arg.startsWith("--allowed-origins=")) out.allowedOrigins = parseList(arg.slice("--allowed-origins=".length));
        else if (arg.startsWith("--backends=")) out.backends = parseBackends(arg.slice("--backends=".length));
        else if (arg.startsWith("--data-roots=") || arg.startsWith("--data-root=")) out.usedDeprecatedDataRoots = true;
        else {
          process.stderr.write(`Unknown argument: ${arg}
`);
          process.exit(2);
        }
    }
  }
  return out;
}
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const transport = (process.env.FLINT_MCP_TRANSPORT?.trim() || args.transport).toLowerCase();
  if (transport !== "stdio" && transport !== "http") {
    process.stderr.write(`Unsupported transport "${transport}". Use "stdio" or "http".
`);
    process.exit(2);
  }
  const enabledBackends = parseBackends(process.env.FLINT_MCP_BACKENDS) ?? args.backends;
  const envDisable = parseBoolEnv(process.env.FLINT_MCP_DISABLE_FILE_REFERENCE);
  const disableFileReference = envDisable ?? (args.disableFileReferenceSet ? args.disableFileReference : transport === "http");
  if (args.usedDeprecatedDataRoots || process.env.FLINT_MCP_DATA_ROOTS?.trim()) {
    process.stderr.write(
      "flint-chart-mcp: --data-roots / --data-root (and FLINT_MCP_DATA_ROOTS) are deprecated and have NO effect. Local data.url files are now readable by default, so you can safely REMOVE these flags and local-file charts keep working. (Only add --disable-file-reference if you instead want to BLOCK local file reads.)\n"
    );
  }
  const resolved = resolveBackends({ enabledBackends });
  const dataMode = disableFileReference ? "local file references disabled" : "local files readable on request";
  if (transport === "http") {
    const portEnv = process.env.PORT?.trim() || process.env.FLINT_MCP_PORT?.trim();
    const port = Number(portEnv || args.port || 8080);
    if (!Number.isFinite(port) || port <= 0) {
      process.stderr.write(`Invalid http port: ${port}
`);
      process.exit(2);
    }
    const host = process.env.FLINT_MCP_HOST?.trim() || args.host || "0.0.0.0";
    const running = await startHttpServer({
      enabledBackends,
      disableFileReference,
      port,
      host,
      path: args.path,
      allowedHosts: args.allowedHosts,
      allowedOrigins: args.allowedOrigins
    });
    process.stderr.write(`flint-chart-mcp ${VERSION} listening on ${running.url} (backends: ${resolved.join(", ")}; ${dataMode})
`);
    const shutdown = () => {
      void running.close().finally(() => process.exit(0));
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
    return;
  }
  const server = createServer({ enabledBackends, disableFileReference });
  const stdio = new StdioServerTransport();
  await server.connect(stdio);
  process.stderr.write(`flint-chart-mcp ${VERSION} ready on stdio (backends: ${resolved.join(", ")}; ${dataMode})
`);
}
main().catch((err) => {
  process.stderr.write(`flint-chart-mcp failed to start: ${err?.stack ?? err}
`);
  process.exit(1);
});

export { runCompile };
//# sourceMappingURL=cli.js.map
//# sourceMappingURL=cli.js.map