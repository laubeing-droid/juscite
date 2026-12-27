/** Updater manifest types, failure classification, policy bridge loading, and stream pumping. */
import { app, net } from 'electron';
import { createWriteStream } from 'node:fs';
import type { WriteStream } from 'node:fs';
import semver from 'semver';
import type { GuiUpdateFailureCode, GuiUpdateProgress } from '../shared/gui-update.js';
import { errorMessage, resolveUpstreamCjs } from './main-utils.js';

export type UpdateManifest = {
  version: string;
  url: string;
  target?: string;
  sha512?: string;
  notes?: string;
  force?: boolean;
  /** P13-W36 (A1080): Windows force-update policy field (strict version match + verified origin). */
  force_update?: boolean;
};

export interface NameFailure {
  message: string;
  code: GuiUpdateFailureCode;
}

export type UpdateFailureCause = 'disk_full' | 'tls' | 'proxy' | 'not_found' | 'timeout' | 'unknown';

export type UpdateLastStatus = {
  checkedAt: string;
  result: 'available' | 'not_available' | 'error' | 'not_configured';
  candidateCause?: UpdateFailureCause;
  securityUpdateRequired?: boolean;
  policyReason?: string;
};

export type UpdaterPolicyModule = {
  appendUpdateManifestCacheBuster(url: string, now?: () => number): string;
  createUpdateManifestRequestOptions(options?: Partial<RequestInit>): RequestInit;
  readForceUpdatePolicy(payload: unknown, latestVersion: unknown): boolean;
};

export type ManifestPolicyResult = {
  accepted?: boolean;
  block: boolean;
  reason: string;
  disabledCapabilities: string[];
};

export type ManifestPolicyModule = {
  compareSemver(a: string, b: string): number;
  validateDesktopManifest(
    manifest: unknown,
    environment: string,
    options?: { signatureVerified?: boolean; currentBridgeVersion?: string }
  ): ManifestPolicyResult;
  resolveManifest(
    manifest: unknown,
    environment: string,
    options?: { signatureVerified?: boolean; currentBridgeVersion?: string }
  ): Promise<ManifestPolicyResult & { manifest: unknown }>;
};

export const UPDATER_MANIFEST_ENVIRONMENT = 'production';
export const UNSUPPORTED_PLATFORM_FAILURE: NameFailure = {
  message: '当前发布仅 Windows x64，请手动下载完整安装包',
  code: 'unsupported_platform'
};

let lastStatus: UpdateLastStatus | null = null;

export function getLastStatus(): UpdateLastStatus | null {
  return lastStatus;
}

export function recordLastStatus(patch: Omit<UpdateLastStatus, 'checkedAt'>): void {
  lastStatus = { checkedAt: new Date().toISOString(), ...patch };
}

/** P13-W36 (K0017): classify update error into a candidate failure cause. */
export function classifyUpdateFailure(error: unknown): UpdateFailureCause {
  const candidate = (error ?? {}) as { code?: unknown; name?: unknown; message?: unknown };
  const code = typeof candidate.code === 'string' ? candidate.code : '';
  const name = typeof candidate.name === 'string' ? candidate.name : '';
  const message = typeof candidate.message === 'string' ? candidate.message : errorMessage(error ?? '');
  if (code === 'ENOSPC' || /\bENOSPC\b/.test(message)) return 'disk_full';
  if (code.startsWith('ERR_TLS') || code.startsWith('CERT_') || /ERR_TLS|CERT_/.test(message)) return 'tls';
  if (code === 'ENOTFOUND' || /\bENOTFOUND\b/.test(message) || /\b404\b/.test(message)) return 'not_found';
  if (code === 'ETIMEDOUT' || /\bETIMEDOUT\b/.test(message) || name === 'AbortError' || name === 'TimeoutError') return 'timeout';
  if (code === 'ECONNREFUSED' || code === 'EAI_AGAIN' || /\bECONNREFUSED\b|\bEAI_AGAIN\b/.test(message)) return 'proxy';
  return 'unknown';
}

export function resolveWindowBridgeModule<T>(fileName: string): T {
  return resolveUpstreamCjs<T>(__dirname, ['window-lifecycle', 'bridge', fileName], '更新策略原语');
}

export function compareVersions(a: string, b: string): number {
  const av = typeof a === 'string' && semver.valid(a.trim().replace(/^v/i, ''));
  const bv = typeof b === 'string' && semver.valid(b.trim().replace(/^v/i, ''));
  if (!av || !bv) throw new Error(`update_version_invalid: ${!av ? a : b}`);
  return semver.compare(av, bv);
}

export type ManifestFetchOutcome =
  | {
      ok: true;
      manifest: UpdateManifest;
      signatureVerified: boolean;
      policyResult: ManifestPolicyResult;
      securityUpdateRequired: boolean;
    }
  | {
      ok: false;
      failure: NameFailure;
      candidateCause?: UpdateFailureCause;
      logMessage?: string;
    };

/** Shared no-store manifest fetch + origin signature + desktop manifest policy validation. */
export async function fetchValidatedManifest(
  base: string,
  failureCode: GuiUpdateFailureCode
): Promise<ManifestFetchOutcome> {
  const manifestUrl = `${base.replace(/\/+$/, '')}/latest.json`;
  const policy = resolveWindowBridgeModule<UpdaterPolicyModule>('updater-policy.cjs');
  const res = await net.fetch(
    policy.appendUpdateManifestCacheBuster(manifestUrl),
    policy.createUpdateManifestRequestOptions({ method: 'GET', signal: AbortSignal.timeout(8_000) })
  );
  const requestOrigin = new URL(manifestUrl).origin;
  const responseUrl = typeof res.url === 'string' && res.url ? res.url : '';
  const signatureVerified = responseUrl !== '' && new URL(responseUrl).origin === requestOrigin;
  if (!res.ok) {
    const message = `feed answered HTTP ${res.status}`;
    const candidateCause = classifyUpdateFailure({ message });
    return { ok: false, failure: { message, code: failureCode }, candidateCause, logMessage: `${message} (candidateCause=${candidateCause})` };
  }
  const manifest = (await res.json()) as UpdateManifest;
  if (!manifest?.version || !manifest?.url) {
    return { ok: false, failure: { message: 'feed manifest is missing version or url', code: failureCode } };
  }
  if (manifest.target !== undefined && manifest.target !== 'windows-x64') {
    return { ok: false, failure: UNSUPPORTED_PLATFORM_FAILURE };
  }
  const manifestPolicy = resolveWindowBridgeModule<ManifestPolicyModule>('manifest-policy.cjs');
  const policyResult = manifestPolicy.validateDesktopManifest(manifest, UPDATER_MANIFEST_ENVIRONMENT, {
    signatureVerified,
    currentBridgeVersion: app.getVersion()
  });
  const securityUpdateRequired = signatureVerified && policy.readForceUpdatePolicy(manifest, app.getVersion());
  return { ok: true, manifest, signatureVerified, policyResult, securityUpdateRequired };
}

/** Pump a ReadableStream into a file WriteStream with backpressure, error, and abort handling. */
export async function pumpInstallerToFile(
  body: ReadableStream<Uint8Array>,
  target: string,
  total: number | null,
  signal: AbortSignal,
  onProgress: (progress: GuiUpdateProgress) => void,
  refs: { stream: WriteStream | null; reader: ReadableStreamDefaultReader<Uint8Array> | null }
): Promise<void> {
  const stream = createWriteStream(target);
  refs.stream = stream;
  let streamError: Error | null = null;
  let streamFailed = false;
  const streamFailure = new Promise<never>((_, reject) => {
    stream.on('error', (err: Error) => {
      streamFailed = true;
      streamError = err;
      reject(err instanceof Error ? err : new Error(String(err)));
    });
  });
  const abortFailure = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(Object.assign(new Error('download canceled'), { name: 'AbortError' })), { once: true });
  });
  const reader = body.getReader();
  refs.reader = reader;
  let received = 0;
  let lastSample: { transferred: number; at: number } | null = null;
  const pump = (async () => {
    for (;;) {
      if (streamFailed) throw streamError ?? new Error('installer stream failed');
      const { done, value } = await reader.read();
      if (done) return;
      if (!stream.write(Buffer.from(value))) {
        await Promise.race([new Promise<void>((resolve) => stream.once('drain', resolve)), streamFailure, abortFailure]);
      }
      received += value.byteLength;
      const now = Date.now();
      const dt = lastSample ? Math.max(now - lastSample.at, 1) / 1000 : 0.001;
      const delta = received - (lastSample?.transferred ?? 0);
      onProgress({
        total: total ?? 0,
        delta,
        transferred: received,
        percent: total ? Math.min(100, (received / total) * 100) : 0,
        bytesPerSecond: Math.max(delta / dt, 0)
      });
      lastSample = { transferred: received, at: now };
    }
  })();
  await Promise.race([streamFailure, pump.then(() => new Promise<void>((resolve) => stream.end(resolve)))]);
}
