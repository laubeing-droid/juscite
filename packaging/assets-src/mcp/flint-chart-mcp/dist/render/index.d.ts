import { ChartWarning, ChartAssemblyInput, AssembleResult } from 'flint-chart';
export { stripPrivateKeys } from 'flint-chart';

/** Rendering backends that can produce an artifact. */
type RenderBackend = 'vegalite' | 'echarts' | 'chartjs';
/** Output artifact format. */
type RenderFormat = 'png' | 'svg';
interface RenderOptions {
    /** Output format. `chartjs` supports `png` only. Default: `png`. */
    format?: RenderFormat;
    /**
     * Device scale applied to the PNG raster (1 = design size, 2 = retina).
     * Ignored for `svg` output. Default: `1`.
     */
    scale?: number;
    /** Background color for the artifact. Default: `#ffffff`. */
    background?: string;
    /** When true, reject local `data.url` file references (inline rows only). */
    disableFileReference?: boolean;
    /** Base directory for resolving relative `data.url` paths. Defaults to cwd. */
    cwd?: string;
    /** Client project folders, tried in order for a relative `data.url`. */
    roots?: readonly string[];
}
/** A rendered artifact plus the assembly warnings that produced it. */
interface RenderResult {
    backend: RenderBackend;
    format: RenderFormat;
    /** MIME type: `image/png` or `image/svg+xml`. */
    mimeType: string;
    /** Raw PNG bytes (present when `format === 'png'`). */
    buffer?: Buffer;
    /** base64-encoded PNG (present when `format === 'png'`). */
    base64?: string;
    /** SVG markup (present when `format === 'svg'`). */
    svg?: string;
    /** Logical artifact width in CSS pixels (before `scale`). */
    width: number;
    /** Logical artifact height in CSS pixels (before `scale`). */
    height: number;
    /** Warnings emitted by the Flint assembler for this spec. */
    warnings: ChartWarning[];
}

/** Maximum local data file size accepted by the MCP server. */
declare const MAX_DATA_FILE_BYTES: number;
interface DataSourceOptions {
    /**
     * When true, local `data.url` file references are rejected; only inline
     * `data.values` are accepted. By default the server trusts the host and reads
     * any local file the agent references.
     */
    disableFileReference?: boolean;
    /** File-size guard for local data references. */
    maxDataFileBytes?: number;
    /** Row-count guard after loading inline or referenced data. */
    maxDataRows?: number;
    /**
     * Base directory for resolving relative `data.url` paths. Defaults to the
     * current working directory. The CLI passes the input file's directory so a
     * hand-edited `chart.json` can reference `./data.csv` next to it.
     */
    cwd?: string;
    /** Client project folders, tried in order for a relative path before the working directory. */
    roots?: readonly string[];
}
/**
 * Resolve an input data reference for local MCP rendering.
 *
 * Inline rows pass through unchanged. Remote URLs stay blocked. Local
 * `data.url` references are read into inline rows unless
 * {@link DataSourceOptions.disableFileReference} is set, in which case they are
 * rejected. By default the server trusts the host: any local file the agent can
 * name is read (relative paths resolve against the working directory), since the
 * host already governs the agent's file access.
 */
declare function resolveDataSource(input: ChartAssemblyInput, options?: DataSourceOptions): ChartAssemblyInput;

/** Maximum number of inline data rows accepted (DoS guard). */
declare const MAX_DATA_ROWS = 100000;
/** Maximum canvas dimension in pixels the host will honor (DoS guard). */
declare const MAX_CANVAS_DIM = 4000;
/**
 * Validate caller-supplied input before it reaches an assembler. Inline rows
 * pass through directly. Local `data.url` references are read unless
 * `disableFileReference` is set; remote URLs stay blocked.
 */
declare function validateInput(input: ChartAssemblyInput, options?: DataSourceOptions): void;
/**
 * Resolve `data.url`, then assemble a Flint spec for one backend and split out
 * Flint's private metadata (`_warnings`, `_width`, `_height`). The returned
 * `spec` is left untouched so callers can choose to expose or strip the
 * private keys.
 */
declare function assembleForBackend(backend: RenderBackend, input: ChartAssemblyInput, options?: DataSourceOptions): AssembleResult;

/** Backends whose render path is implemented in this server. */
declare const RENDERABLE_BACKENDS: readonly RenderBackend[];
/**
 * Compile a {@link ChartAssemblyInput} for `backend` and render it to a PNG or
 * SVG artifact entirely in-process. Returns the artifact bytes/markup plus the
 * Flint assembler warnings.
 */
declare function renderChart(input: ChartAssemblyInput, backend: RenderBackend, options?: RenderOptions): Promise<RenderResult>;

export { type DataSourceOptions, MAX_CANVAS_DIM, MAX_DATA_FILE_BYTES, MAX_DATA_ROWS, RENDERABLE_BACKENDS, type RenderBackend, type RenderFormat, type RenderOptions, type RenderResult, assembleForBackend, renderChart, resolveDataSource, validateInput };
