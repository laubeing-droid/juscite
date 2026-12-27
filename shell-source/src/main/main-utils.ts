/** Pure-Node shared primitives & SSOT constants for shell-source/src/main/. */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export const SETTINGS_FILE_NAME = 'juscite-settings.json';
export const LOOPBACK_HOST = '127.0.0.1';
export const DEFAULT_HTTP_TIMEOUT_MS = 15_000;
export const DEFAULT_STOP_TIMEOUT_MS = 10_000;

export const PLUGIN_API_PREFIX = '/v1/dsh/plugin-api';
export const WORKSPACE_API_PREFIX = `${PLUGIN_API_PREFIX}/api/juscite-workspace`;
export const DOCS_API_PREFIX = `${PLUGIN_API_PREFIX}/api/juscite-docs`;
export const SKILLS_API_PREFIX = `${PLUGIN_API_PREFIX}/api/juscite-skills`;
export const SCHEDULE_API_PREFIX = `${PLUGIN_API_PREFIX}/api/juscite-schedule-links`;

export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function expandHome(input: string): string {
  const trimmed = input.trim();
  if (trimmed === '~') return homedir();
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) return join(homedir(), trimmed.slice(2));
  return trimmed;
}

export function safeJsonParse(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text);
    return isPlainRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function writeFileAtomic(
  filePath: string,
  content: string,
  options?: { mode?: number; uniqueTmp?: boolean }
): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = options?.uniqueTmp ? `${filePath}.${randomUUID()}.tmp` : `${filePath}.tmp`;
  try {
    writeFileSync(tmp, content, options?.mode !== undefined ? { encoding: 'utf8', mode: options.mode } : 'utf8');
    renameSync(tmp, filePath);
  } catch (error) {
    if (options?.uniqueTmp) rmSync(tmp, { force: true });
    throw error;
  }
}

/**
 * Load a non-TS upstream CJS primitive from compiled `out/main/upstream/...`
 * or fallback source tree `src/main/upstream/...`; throws loudly if missing.
 */
export function resolveUpstreamCjs<T>(baseDir: string, segments: readonly string[], label: string): T {
  const localRequire = createRequire(join(baseDir, 'upstream-loader.cjs'));
  const candidates = [
    join(baseDir, 'upstream', ...segments),
    join(baseDir, '..', 'upstream', ...segments),
    resolve(baseDir, '..', '..', 'src', 'main', 'upstream', ...segments),
    resolve(baseDir, '..', '..', '..', 'src', 'main', 'upstream', ...segments)
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return localRequire(candidate) as T;
  }
  throw new Error(`${label}缺失（${segments[segments.length - 1]} 不在已知路径：${candidates.join(' ; ')}）`);
}
