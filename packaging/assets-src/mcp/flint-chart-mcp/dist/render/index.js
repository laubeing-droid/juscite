#!/usr/bin/env node
import { DEFAULT_MAX_CANVAS_DIM, DEFAULT_MAX_DATA_ROWS, validateChartInput, assembleForBackend as assembleForBackend$1, stripPrivateKeys, setTextMeasurer, withBundledBoundaries, injectCanvasFurnitureSVG, readCanvasFurniture } from 'flint-chart';
export { stripPrivateKeys } from 'flint-chart';
import { statSync, realpathSync, readFileSync, existsSync } from 'fs';
import { isAbsolute, resolve, extname, join, dirname } from 'path';
import { fileURLToPath } from 'url';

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
function validateInput(input, options = {}) {
  validateChartInput(resolveInput(input, options), void 0, INPUT_CAPS);
}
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

export { MAX_CANVAS_DIM, MAX_DATA_FILE_BYTES, MAX_DATA_ROWS, RENDERABLE_BACKENDS, assembleForBackend, renderChart, resolveDataSource, validateInput };
//# sourceMappingURL=index.js.map
//# sourceMappingURL=index.js.map