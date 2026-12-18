#!/usr/bin/env node
import { resolve, dirname, basename, extname, join, isAbsolute } from 'path';
import { fileURLToPath } from 'url';
import { readFileSync, writeFileSync, existsSync, statSync, realpathSync } from 'fs';
import { z } from 'zod';
import { CHART_UPDATE_OPS, DEPRECATED_UPDATE_OPS, INTERACTION_PRESET_TYPES, stripPrivateKeys, setTextMeasurer, assembleForBackend as assembleForBackend$1, DEFAULT_MAX_CANVAS_DIM, DEFAULT_MAX_DATA_ROWS, withBundledBoundaries, injectCanvasFurnitureSVG, readCanvasFurniture } from 'flint-chart';

var VERSION = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8")
).version;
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
({
  view: z.enum(["chart", "table"]).optional().describe('Open the chart as its table of the rows it draws ("table"), or as the chart ("chart", the default). The reader can switch between the two; to draw a table without a chart, use chartType "Table" instead.').meta({ id: "ChartView" })
});
({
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
});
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

// src/compile.ts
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

// src/flint-chart.ts
async function main() {
  const raw = process.argv.slice(2);
  if (raw.length === 0 || raw[0] === "-h" || raw[0] === "--help" || raw[0] === "-v" || raw[0] === "--version") {
    const code2 = await runCompile(raw);
    process.exit(code2);
  }
  const argv = raw[0] === "compile" ? raw.slice(1) : raw;
  const code = await runCompile(argv);
  process.exit(code);
}
var isEntry = process.argv[1] !== void 0 && (() => {
  try {
    return resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isEntry) {
  main().catch((err) => {
    process.stderr.write(`flint-chart failed: ${err?.stack ?? err}
`);
    process.exit(1);
  });
}
//# sourceMappingURL=flint-chart.js.map
//# sourceMappingURL=flint-chart.js.map