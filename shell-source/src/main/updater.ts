/**
 * GUI updater: the four `gui:update-*` channels plus the `gui:update-state`
 * event.
 *
 * ⚠ EQUIVALENCE STATUS: PARTIAL / ASSUMED.
 * The 0.2.0 artifact implemented a self-hosted HTTP updater (`updater` appears
 * 23 times, `autoUpdater` zero times) but its manifest schema and feed paths
 * could not be recovered from the bundle without guessing. This module defines
 * an explicit, documented contract and marks every assumption in the reverse
 * log. It must NOT be recorded as behaviorally equivalent until the original
 * manifest is observed on a real update feed.
 *
 * Contract (this implementation):
 *   GET  <updateBaseUrl>/latest.json
 *   -> { version: string, url: string, sha512?: string, notes?: string, force?: boolean }
 *
 * PIT #81 (RV-34): this module now speaks the ONE public contract of
 * `shared/gui-update.ts` (GuiUpdateState / GuiUpdateInfo / GuiUpdateDownload-
 * Result / GuiUpdateInstallResult) - the same types the renderer consumes via
 * `window.dsGui`. Before, the module kept a second, private `phase` contract
 * (UpdateState) that the IPC layer passed through raw; the renderer only
 * recognizes status/ok/hasUpdate, so the update page could never see or
 * download an available version (synthetic feed: updater says available,
 * renderer canDownload=false). There is no adapter layer: the four IPC
 * handlers (`gui:update-state/check/download/install`) and the
 * `gui:update-state` broadcast now carry shared-contract payloads directly.
 */
import { app, net, shell } from 'electron';
import { createHash } from 'node:crypto';
import { createWriteStream, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import type { WriteStream } from 'node:fs';
import { join } from 'node:path';
import type {
  GuiUpdateChannel,
  GuiUpdateDownloadResult,
  GuiUpdateFailureCode,
  GuiUpdateInfo,
  GuiUpdateInstallResult,
  GuiUpdateProgress,
  GuiUpdateState
} from '../shared/gui-update.js';

/** Feed manifest schema (see EQUIVALENCE STATUS above). */
export type UpdateManifest = {
  version: string;
  url: string;
  sha512?: string;
  notes?: string;
  force?: boolean;
};

interface NameFailure {
  message: string;
  code: GuiUpdateFailureCode;
}

export class Updater {
  private state: GuiUpdateState;
  private downloadController: AbortController | null = null;
  /** Progress rate sample for GuiUpdateProgress.delta / bytesPerSecond. */
  private lastSample: { transferred: number; at: number } | null = null;

  constructor(
    private readonly options: {
      baseUrl(): string;
      /** Directory for downloaded installers. */
      stagingDir: string;
      /** Release channel reported in GuiUpdateInfo (the feed itself is single). */
      channel(): GuiUpdateChannel;
      broadcast(state: GuiUpdateState): void;
      log(message: string): void;
    }
  ) {
    this.state = { status: 'idle' };
  }

  getState(): GuiUpdateState {
    return this.state;
  }

  private setState(state: GuiUpdateState): GuiUpdateState {
    this.state = state;
    this.options.broadcast(state);
    return state;
  }

  private errorState(failure: NameFailure): GuiUpdateState {
    return { status: 'error', message: failure.message, code: failure.code };
  }

  private okInfo(hasUpdate: boolean, manifest: UpdateManifest, downloaded = false): Extract<GuiUpdateInfo, { ok: true }> {
    return {
      ok: true,
      currentVersion: app.getVersion(),
      latestVersion: manifest.version,
      hasUpdate,
      releaseUrl: manifest.url,
      channel: this.options.channel(),
      ...(downloaded ? { downloaded: true } : {})
    };
  }

  private failureInfo(message: string, code: GuiUpdateFailureCode): GuiUpdateInfo {
    return { ok: false, currentVersion: app.getVersion(), message, code };
  }

  private failedResult(failure: NameFailure): GuiUpdateDownloadResult {
    return { ok: false, currentVersion: app.getVersion(), message: failure.message, code: failure.code };
  }

  async check(): Promise<GuiUpdateInfo> {
    const base = this.options.baseUrl().trim();
    if (!base) {
      const failure = { message: 'update feed is not configured', code: 'not_configured' as const };
      this.setState(this.errorState(failure));
      return this.failureInfo(failure.message, failure.code);
    }
    this.setState({ status: 'checking' });
    try {
      const res = await net.fetch(`${base.replace(/\/+$/, '')}/latest.json`, { method: 'GET' });
      if (!res.ok) {
        const failure = { message: `feed answered HTTP ${res.status}`, code: 'unknown' as const };
        this.setState(this.errorState(failure));
        return this.failureInfo(failure.message, failure.code);
      }
      const manifest = (await res.json()) as UpdateManifest;
      if (!manifest?.version || !manifest?.url) {
        const failure = { message: 'feed manifest is missing version or url', code: 'unknown' as const };
        this.setState(this.errorState(failure));
        return this.failureInfo(failure.message, failure.code);
      }
      const newer = compareVersions(manifest.version, app.getVersion()) > 0;
      if (newer) {
        const info = this.okInfo(true, manifest);
        this.setState({ status: 'available', info });
        return info;
      }
      const info = this.okInfo(false, manifest);
      this.setState({ status: 'not_available', info });
      return info;
    } catch (error) {
      const failure = {
        message: `update check failed: ${error instanceof Error ? error.message : String(error)}`,
        code: 'unknown' as const
      };
      this.setState(this.errorState(failure));
      return this.failureInfo(failure.message, failure.code);
    }
  }

  async download(): Promise<GuiUpdateDownloadResult> {
    const base = this.options.baseUrl().trim();
    if (!base) {
      const failure = { message: 'update feed is not configured', code: 'not_configured' as const };
      this.setState(this.errorState(failure));
      return this.failedResult(failure);
    }
    const fetched = await this.fetchManifest(base);
    if (!fetched.manifest) return this.failedResult(fetched.failure);
    const manifest = fetched.manifest;

    mkdirSync(this.options.stagingDir, { recursive: true });
    const target = join(this.options.stagingDir, `Juscite-${manifest.version}-setup.exe`);
    this.downloadController = new AbortController();
    this.lastSample = null;
    this.setState({
      status: 'downloading',
      progress: { total: 0, delta: 0, transferred: 0, percent: 0, bytesPerSecond: 0 }
    });

    let stream: WriteStream | null = null;
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    try {
      const res = await net.fetch(manifest.url, { method: 'GET', signal: this.downloadController.signal });
      if (!res.ok || !res.body) {
        return this.failedResult(this.setFailure({
          message: `download answered HTTP ${res.status}`,
          code: 'download_failed'
        }));
      }
      const total = Number(res.headers.get('content-length') ?? '') || null;
      stream = createWriteStream(target);
      // PIT #58 (RV-11): createWriteStream surfaces open/write/end failures on
      // its ASYNC 'error' event, which is not reachable by this function's
      // try/catch. Without a listener the event escapes as an uncaught
      // exception and kills the whole main process (synthetic EISDIR:
      // unhandledStreamError=true, caughtByDownload=false). With one, the
      // failure rejects into the catch below, stops the pump, tears the pipe
      // down and removes the half-written installer.
      let streamError: Error | null = null;
      let streamFailed = false;
      const streamFailure = new Promise<never>((_, reject) => {
        stream!.on('error', (err: Error) => {
          streamFailed = true;
          streamError = err;
          reject(err instanceof Error ? err : new Error(String(err)));
        });
      });
      reader = res.body.getReader();
      // PIT #85 (RV-38): a cancel must also break a drain wait parked below -
      // without this race the pump would hang forever on a sink that never
      // drains again after the abort (ticket-named risk).
      const abortFailure = new Promise<never>((_, reject) => {
        this.downloadController!.signal.addEventListener('abort', () => {
          reject(Object.assign(new Error('download canceled'), { name: 'AbortError' }));
        }, { once: true });
      });
      let received = 0;
      const pump = (async () => {
        for (;;) {
          // a stream failure while the network stalls lands here on the next chunk
          if (streamFailed) throw streamError ?? new Error('installer stream failed');
          const { done, value } = await reader!.read();
          if (done) return;
          if (!stream!.write(Buffer.from(value))) {
            // PIT #85 (RV-38): honor the WriteStream backpressure signal - the
            // original loop ignored write()===false and let the pending-write
            // queue grow with the whole installer (synthetic slow sink: peak
            // writableLength = full payload, 256x the drained control). Park
            // until the sink drains; a stream error (#58) or a cancel breaks
            // the wait instead of leaving it parked forever.
            await Promise.race([
              new Promise<void>((resolve) => stream!.once('drain', resolve)),
              streamFailure,
              abortFailure
            ]);
          }
          received += value.byteLength;
          const now = Date.now();
          const dt = this.lastSample ? Math.max(now - this.lastSample.at, 1) / 1000 : 0.001;
          const delta = received - (this.lastSample?.transferred ?? 0);
          this.setState({
            status: 'downloading',
            info: this.okInfo(true, manifest),
            progress: {
              total: total ?? 0,
              delta,
              transferred: received,
              percent: total ? Math.min(100, (received / total) * 100) : 0,
              bytesPerSecond: Math.max(delta / dt, 0)
            }
          });
          this.lastSample = { transferred: received, at: now };
        }
      })();
      await Promise.race([
        streamFailure,
        pump.then(() => new Promise<void>((resolve) => stream!.end(resolve)))
      ]);

      if (manifest.sha512) {
        const actual = createHash('sha512').update(readFileSync(target)).digest('hex');
        if (actual.toLowerCase() !== manifest.sha512.toLowerCase()) {
          // throw (not return) so the catch tears down and removes the corrupt payload
          throw new Error('downloaded installer failed its sha512 check');
        }
      }
      writeFileSync(
        join(this.options.stagingDir, 'last-manifest.json'),
        JSON.stringify({ ...manifest, downloadedAt: new Date().toISOString() }, null, 2),
        'utf8'
      );
      this.setState({ status: 'downloaded', info: this.okInfo(true, manifest, true) });
      return { ok: true, paths: [target] };
    } catch (error) {
      // PIT #58 (RV-11) teardown: cancel the reader (frees a pump parked on a
      // stalled body), destroy the stream (releases the fd) and remove the
      // half-written installer so no corrupt payload is ever staged. Best
      // effort with named logs - a directory at the target path must survive.
      void reader?.cancel().catch((cancelError: unknown) => {
        this.options.log(`download: reader cancel skipped: ${cancelError instanceof Error ? cancelError.message : String(cancelError)}`);
      });
      stream?.destroy();
      try {
        unlinkSync(target);
      } catch (cleanupError) {
        this.options.log(`download: partial installer cleanup skipped: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`);
      }
      if (this.downloadController?.signal.aborted) {
        // cancel: back to available with the same release info (pre-#81 semantic)
        this.setState({ status: 'available', info: this.okInfo(true, manifest) });
        return { ok: false, currentVersion: app.getVersion(), message: 'download canceled', code: 'download_failed' };
      }
      return this.failedResult(this.setFailure({
        message: `download failed: ${error instanceof Error ? error.message : String(error)}`,
        code: 'download_failed'
      }));
    } finally {
      this.downloadController = null;
    }
  }

  /**
   * Install: hand the staged installer to the OS and quit. We do not run the
   * installer ourselves (an installer that needs elevation must own its prompt).
   */
  async install(): Promise<GuiUpdateInstallResult> {
    const manifest = this.readStagedManifest();
    if (!manifest) {
      return this.installResult(this.setFailure({ message: 'no downloaded installer is staged', code: 'install_failed' }));
    }
    this.setState({ status: 'installing', info: this.okInfo(true, manifest, true) });
    const target = join(this.options.stagingDir, `Juscite-${manifest.version}-setup.exe`);
    const failure = await shell.openPath(target);
    if (failure) {
      return this.installResult(this.setFailure({
        message: `could not launch the installer: ${failure}`,
        code: 'install_failed'
      }));
    }
    setTimeout(() => app.quit(), 750);
    return { ok: true };
  }

  cancel(): void {
    this.downloadController?.abort();
  }

  private setFailure(failure: NameFailure): NameFailure {
    this.setState(this.errorState(failure));
    return failure;
  }

  private installResult(failure: NameFailure): GuiUpdateInstallResult {
    return { ok: false, currentVersion: app.getVersion(), message: failure.message, code: failure.code };
  }

  private async fetchManifest(base: string): Promise<{ manifest: UpdateManifest; failure: null } | { manifest: null; failure: NameFailure }> {
    try {
      const res = await net.fetch(`${base.replace(/\/+$/, '')}/latest.json`, { method: 'GET' });
      if (!res.ok) {
        return { manifest: null, failure: this.setFailure({ message: `feed answered HTTP ${res.status}`, code: 'download_failed' }) };
      }
      const manifest = (await res.json()) as UpdateManifest;
      if (!manifest?.version || !manifest?.url) {
        return { manifest: null, failure: this.setFailure({ message: 'feed manifest is missing version or url', code: 'download_failed' }) };
      }
      return { manifest, failure: null };
    } catch (error) {
      return {
        manifest: null,
        failure: this.setFailure({
          message: `update feed unreachable: ${error instanceof Error ? error.message : String(error)}`,
          code: 'download_failed'
        })
      };
    }
  }

  private readStagedManifest(): UpdateManifest | null {
    try {
      return JSON.parse(readFileSync(join(this.options.stagingDir, 'last-manifest.json'), 'utf8')) as UpdateManifest;
    } catch {
      return null;
    }
  }
}

/** Semver-ish comparison on the numeric release triple; pre-release sorts lower. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string): { parts: number[]; pre: string } => {
    const [core = '', pre = ''] = v.trim().replace(/^v/i, '').split('-', 2);
    return { parts: core.split('.').map((n) => Number.parseInt(n, 10) || 0), pre };
  };
  const left = parse(a);
  const right = parse(b);
  for (let i = 0; i < 3; i += 1) {
    const diff = (left.parts[i] ?? 0) - (right.parts[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  if (left.pre === right.pre) return 0;
  if (!left.pre) return 1;
  if (!right.pre) return -1;
  return left.pre > right.pre ? 1 : -1;
}
