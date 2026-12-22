/**
 * Diagnostics hub: the whitelist-only diagnostic bundle for issue #16 (批6-02).
 *
 * SCOPE IS A HARD WHITELIST (ticket #16, tightened by 批9-02 issue #92): the
 * exported ZIP contains exactly
 *   - app version, system type, and the last few error entries whose summary
 *     is a FIXED template (`<功能名> 在 <失败步骤> 失败（<错误码>）`) derived from
 *     the sanitized feature/step/code — the raw error text channel is GONE,
 * nothing else. Case content, client names, document fragments, full logs,
 * file paths, prompts and secrets must never enter the bundle: feature/step/
 * code pass `sanitizeErrorSummary` at the sink, and the bundle document has a
 * closed field set (asserted by probe-b6-02-diagnostics).
 *
 * BATCH 9-02 UPGRADE PATH (issue #92), named: legacy raw-text ring entries
 * (pre-#92 shape) need NO migration — the ring is in-memory only (never
 * persisted anywhere), so old-format entries die with the old process; a new
 * build starts with an empty ring and can only ever produce template entries.
 *
 * PREVIEW == SAVED (issue #92): `buildDiagnosticExport` performs ONE
 * `collect()` and feeds the same summary object into the ZIP and the IPC
 * result, so the checklist page renders exactly what diagnostic-summary.json
 * carries.
 *
 * NO NETWORK: export writes a local ZIP the user picked in a save dialog.
 * Sending it anywhere is an owner decision outside this shell.
 *
 * LEGACY `error-report.config.json` (opencode-era GitHub auto-report, empty
 * token) was removed with this ticket; there is deliberately no replacement
 * upload path.
 *
 * PROBE SEAM (same discipline as settings KEYCHAIN_OFF_ENV):
 * `JUSCITE_DIAGNOSTICS_EXPORT_DIR` - when set, the `diagnostics:export`
 * handler skips the save dialog and writes the ZIP into this directory.
 * Content is identical either way; the dialog branch stays the default.
 *
 * This module imports NO electron: version/time are injected so probes can
 * exercise the sanitizer, the hub and the ZIP writer in plain node.
 */
import { release as osRelease } from 'node:os';
import { redactSecretText } from '../shared/secret-redaction.js';
import type { DiagnosticErrorEntry, DiagnosticSummary } from '../shared/diagnostics-contract.js';

export type { DiagnosticErrorEntry, DiagnosticSummary } from '../shared/diagnostics-contract.js';

/** Ring capacity: "最近几条" - bounded by design, never the whole log. */
export const DIAGNOSTIC_RING_CAPACITY = 30;
/** Hard cap for any sanitized free-text field. */
export const DIAGNOSTIC_FIELD_CAP = 240;
const DEDUPLICATION_WINDOW_MS = 5_000;
const SAFE_FEATURES = new Set([
  'runtime', 'renderer', 'approval', 'user-input', 'interrupt',
  'notification', 'create-thread', 'send-message', 'gui-update'
]);
const SAFE_STEPS = new Set(['post-thread-turn', 'runtime-request', 'renderer-error']);
const SAFE_CODES = new Set(['runtime_request_failed', 'runtime_offline', 'unknown']);

function safeCode(raw: unknown): string {
  return typeof raw === 'string' && SAFE_CODES.has(raw) ? raw : 'unknown';
}

/** Chinese court-style case numbers: （2024）京01民终1234号 / (2025)最高法民申12号 */
const CASE_NUMBER_PATTERN = /[（(]\s*\d{2,4}\s*[）)][\u4e00-\u9fa50-9]{1,20}号?/g;
/** Windows drive / UNC paths and common unix absolute paths (spaced dirs included). */
const PATH_PATTERN = /(?:[A-Za-z]:[\\/](?:[^"'，。；;：]*[\\/])*[^\s"'，。；;：]*|\\\\(?:[^"'，。；;：]*[\\/])*[^\s"'，。；;：]*|\/(?:usr|home|Users|tmp|var|etc|opt|root|mnt|data)\/[^\s"'，。；;：]+)/g;
/** Bare key-shaped tokens: hex/base64-ish runs long enough to be secrets. */
const BARE_TOKEN_PATTERN = /[A-Za-z0-9_+/=-]{28,}/g;

/**
 * PIT #57 (RV-10): percent-encoded fragments (a URL-encoded client path in a
 * failing request line, encoded credentials) must not survive verbatim - the
 * closed pattern set below cannot match %XX bytes. Decode whitespace-delimited
 * tokens while valid percent-encoding remains; a token that still carries
 * percent-sequences but cannot be decoded (malformed) is replaced wholesale -
 * over-redaction is fine (fail-closed, same posture as the pattern passes).
 */
function decodeEncodedFragments(text: string): string {
  return text
    .split(/(\s+)/)
    .map((token) => {
      if (!/%[0-9A-Fa-f]{2}/.test(token)) return token;
      let current = token;
      for (let round = 0; round < 5; round += 1) {
        try {
          const next = decodeURIComponent(current);
          if (next === current) break;
          current = next;
        } catch {
          return '<encoded>';
        }
      }
      return current;
    })
    .join('');
}

/**
 * Sanitize one free-text field for the bundle. Over-redaction is fine
 * (fail-closed): a lost fragment never harms anyone, a leaked case number
 * or key does. PIT #57: percent-encoded fragments decode first (malformed
 * encodings are dropped wholesale); then labeled secrets (`token=…`,
 * `Bearer …`, JSON `"password":"…"` via the shared redactor); then case
 * numbers, paths and bare long tokens.
 */
export function sanitizeErrorSummary(text: string): string {
  let out = String(text ?? '');
  out = decodeEncodedFragments(out);
  out = redactSecretText(out);
  out = out.replace(CASE_NUMBER_PATTERN, '<case-number>');
  out = out.replace(PATH_PATTERN, '<path>');
  out = out.replace(BARE_TOKEN_PATTERN, '<redacted-token>');
  out = out.replace(/\s+/g, ' ').trim();
  if (out.length > DIAGNOSTIC_FIELD_CAP) out = `${out.slice(0, DIAGNOSTIC_FIELD_CAP)}…`;
  return out;
}

export interface DiagnosticsHubOptions {
  getAppVersion: () => string;
  productName: string;
  locale?: () => string;
  now?: () => Date;
}

export class DiagnosticsHub {
  private readonly ring: DiagnosticErrorEntry[] = [];
  private readonly getAppVersion: () => string;
  private readonly productName: string;
  private readonly locale: () => string;
  private readonly now: () => Date;

  constructor(options: DiagnosticsHubOptions) {
    this.getAppVersion = options.getAppVersion;
    this.productName = options.productName;
    this.locale = options.locale ?? (() => process.env.LANG || process.env.LC_ALL || '');
    this.now = options.now ?? (() => new Date());
  }

  /**
   * Only stable labels enter the ring. A fixed template uses those labels
   * without admitting renderer text, route parameters, or exception bodies.
   */
  record(entry: { feature?: unknown; step?: unknown; code?: unknown }): void {
    const feature = typeof entry.feature === 'string' && SAFE_FEATURES.has(entry.feature) ? entry.feature : 'unknown';
    const step = typeof entry.step === 'string' && SAFE_STEPS.has(entry.step) ? entry.step : 'unknown';
    const code = safeCode(entry.code);
    const now = this.now();
    const match = this.ring.find(item => {
      const elapsed = now.getTime() - Date.parse(item.ts);
      return elapsed >= 0 && elapsed < DEDUPLICATION_WINDOW_MS &&
        item.feature === feature && item.step === step && item.code === code;
    });
    if (match) {
      match.occurrenceCount++;
      return;
    }
    const item: DiagnosticErrorEntry = {
      ts: now.toISOString(),
      occurrenceCount: 1,
      feature,
      step,
      code,
      summary: `${feature} 在 ${step} 失败（${code}）`
    };
    this.ring.push(item);
    if (this.ring.length > DIAGNOSTIC_RING_CAPACITY) this.ring.shift();
  }

  /** Immutable whitelist snapshot for the checklist page and the ZIP. */
  collect(health: DiagnosticSummary['health'] = {
    api: { status: 'not_checked', elapsedMs: 0 },
    workspaceDb: { status: 'not_checked', elapsedMs: 0 }
  }): DiagnosticSummary {
    return {
      generatedAt: this.now().toISOString(),
      app: { version: this.getAppVersion(), productName: this.productName },
      system: {
        platform: process.platform,
        release: osRelease(),
        arch: process.arch,
        locale: this.locale()
      },
      errors: this.ring.map((e) => ({ ...e })),
      health
    };
  }
}

// ---- minimal STORE-only ZIP writer (no npm dependency, deterministic) ----

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = ((CRC32_TABLE[(c ^ (buf[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8)) >>> 0;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date: Date): { time: number; date: number } {
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  };
}

export interface ZipEntry {
  name: string;
  data: Buffer;
}

/**
 * Build a ZIP archive (method 0 = STORE, entries appear verbatim so a raw
 * byte scan equals a per-file scan). Enough for Explorer/Expand-Archive to
 * open; compression is irrelevant for a few KB of text.
 */
export function buildStoreZip(entries: ZipEntry[], when: Date = new Date()): Buffer {
  const { time, date } = dosDateTime(when);
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 name flag
    local.writeUInt16LE(0, 8); // STORE
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    name.copy(local, 30);
    locals.push(local, entry.data);

    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(entry.data.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    name.copy(central, 46);
    centrals.push(central);
    offset += local.length + entry.data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

/** The exact file set a diagnostic ZIP carries (closed, whitelist-scoped). */
export function bundleFiles(summary: DiagnosticSummary): ZipEntry[] {
  const readme = [
    'Juscite 诊断包（白名单口径，issue #16/#92）',
    '',
    '本包只包含：应用版本、系统类型、本机 API 和工作区数据库的健康摘要、最近几条固定格式错误说明。',
    '错误说明为固定模板，不携带任何原始报错文本。',
    '本包不包含：案件内容、客户姓名、文书片段、完整日志、文件路径、提示词、密钥。',
    '是否发送、发送给谁由用户自行决定；本应用不会自动上传任何内容。',
    '',
    `生成时间：${summary.generatedAt}`
  ].join('\r\n');
  return [
    { name: 'diagnostic-summary.json', data: Buffer.from(JSON.stringify(summary, null, 2), 'utf8') },
    { name: 'README.txt', data: Buffer.from(readme, 'utf8') }
  ];
}

/** ZIP file name for an export moment: juscite-diagnostics-20261121-153000.zip */
export function bundleFileName(at: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return (
    `juscite-diagnostics-${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}` +
    `-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}.zip`
  );
}

/** TXT file name sharing the exact naming convention of `bundleFileName`. */
export function textBundleFileName(at: Date): string {
  return bundleFileName(at).replace(/\.zip$/i, '.txt');
}

/** Render a whitelist DiagnosticSummary as deterministic plain-text key-value lines. */
export function formatDiagnosticSummaryText(summary: DiagnosticSummary): string {
  const lines = [
    'Juscite 诊断摘要（白名单口径，离线导出）',
    `generatedAt: ${summary.generatedAt}`,
    `app.productName: ${summary.app.productName}`,
    `app.version: ${summary.app.version}`,
    `system.platform: ${summary.system.platform}`,
    `system.release: ${summary.system.release}`,
    `system.arch: ${summary.system.arch}`,
    `system.locale: ${summary.system.locale}`,
    `health.api.status: ${summary.health.api.status}`,
    `health.api.elapsedMs: ${summary.health.api.elapsedMs}`,
    ...(summary.health.api.errorCode ? [`health.api.errorCode: ${summary.health.api.errorCode}`] : []),
    `health.workspaceDb.status: ${summary.health.workspaceDb.status}`,
    `health.workspaceDb.elapsedMs: ${summary.health.workspaceDb.elapsedMs}`,
    ...(summary.health.workspaceDb.errorCode ? [`health.workspaceDb.errorCode: ${summary.health.workspaceDb.errorCode}`] : []),
    `errors.count: ${summary.errors.length}`,
  ];
  summary.errors.forEach((entry, index) => {
    lines.push(
      `errors[${index}].ts: ${entry.ts}`,
      `errors[${index}].occurrenceCount: ${entry.occurrenceCount}`,
      `errors[${index}].feature: ${entry.feature}`,
      `errors[${index}].step: ${entry.step}`,
      `errors[${index}].code: ${entry.code}`,
      `errors[${index}].summary: ${entry.summary}`
    );
  });
  return lines.join('\r\n') + '\r\n';
}

/** Result of one export build: the ZIP bytes, the exact summary inside it, and the file name. */
export interface DiagnosticExportBundle {
  zip: Buffer;
  summary: DiagnosticSummary;
  fileName: string;
}

/**
 * 批9-02（issue #92）预览=保存同源：ONE collect() feeds both the ZIP and the
 * returned summary, so the checklist page (which renders the returned object
 * after a save) shows exactly what diagnostic-summary.json carries — same
 * source, same snapshot. No second collection can slip in between.
 */
export function buildDiagnosticExport(
  hub: DiagnosticsHub,
  at: Date = new Date(),
  health?: DiagnosticSummary['health']
): DiagnosticExportBundle {
  const summary = hub.collect(health);
  return { zip: buildStoreZip(bundleFiles(summary)), summary, fileName: bundleFileName(at) };
}
