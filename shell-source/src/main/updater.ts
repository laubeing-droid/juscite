/**
 * GUI updater: the four `gui:update-*` channels plus the `gui:update-state` event.
 * Speaks the shared `GuiUpdate*` contract directly.
 */
import { app, net, shell } from 'electron';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import type { WriteStream } from 'node:fs';
import { join } from 'node:path';
import type {
  GuiUpdateChannel,
  GuiUpdateDownloadResult,
  GuiUpdateFailureCode,
  GuiUpdateInfo,
  GuiUpdateInstallResult,
  GuiUpdateState
} from '../shared/gui-update.js';
import { redactSecretText } from '../shared/secret-redaction.js';
import { errorMessage } from './main-utils.js';
import {
  classifyUpdateFailure,
  compareVersions,
  fetchValidatedManifest,
  getLastStatus,
  pumpInstallerToFile,
  recordLastStatus,
  UNSUPPORTED_PLATFORM_FAILURE,
  type NameFailure,
  type UpdateFailureCause,
  type UpdateLastStatus,
  type UpdateManifest
} from './updater-policy.js';

export { classifyUpdateFailure, compareVersions, getLastStatus, type UpdateFailureCause, type UpdateLastStatus, type UpdateManifest } from './updater-policy.js';

export class Updater {
  private state: GuiUpdateState = { status: 'idle' };
  private downloadController: AbortController | null = null;

  constructor(
    private readonly options: {
      baseUrl(): string;
      stagingDir: string;
      channel(): GuiUpdateChannel;
      broadcast(state: GuiUpdateState): void;
      log(message: string): void;
    }
  ) {}

  getState(): GuiUpdateState & { lastStatus: UpdateLastStatus | null } {
    return { ...this.state, lastStatus: getLastStatus() };
  }

  private setState(state: GuiUpdateState): GuiUpdateState {
    this.state = state;
    this.options.broadcast(state);
    return state;
  }

  private setFailure(failure: NameFailure): NameFailure {
    this.setState({ status: 'error', message: failure.message, code: failure.code });
    return failure;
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

  private failureInfo(message: string, code: GuiUpdateFailureCode, candidateCause?: UpdateFailureCause): GuiUpdateInfo {
    const info: GuiUpdateInfo = { ok: false, currentVersion: app.getVersion(), message, code };
    if (candidateCause) (info as { candidateCause?: UpdateFailureCause }).candidateCause = candidateCause;
    return info;
  }

  private failedOutcome(failure: NameFailure): { ok: false; currentVersion: string; message: string; code: GuiUpdateFailureCode } {
    return { ok: false, currentVersion: app.getVersion(), message: failure.message, code: failure.code };
  }

  private static platformGateFailure(): NameFailure | null {
    return process.platform === 'win32' && process.arch === 'x64' ? null : UNSUPPORTED_PLATFORM_FAILURE;
  }

  async check(): Promise<GuiUpdateInfo> {
    const platformFailure = Updater.platformGateFailure();
    if (platformFailure) {
      const failure = this.setFailure(platformFailure);
      recordLastStatus({ result: 'error', policyReason: 'unsupported_platform' });
      return this.failureInfo(failure.message, failure.code);
    }
    const base = this.options.baseUrl().trim();
    if (!base) {
      const failure = this.setFailure({ message: 'update feed is not configured', code: 'not_configured' });
      recordLastStatus({ result: 'not_configured' });
      return this.failureInfo(failure.message, failure.code);
    }
    this.setState({ status: 'checking' });
    try {
      const outcome = await fetchValidatedManifest(base, 'unknown');
      if (!outcome.ok) {
        this.setFailure(outcome.failure);
        if (outcome.logMessage) this.options.log(redactSecretText(outcome.logMessage));
        recordLastStatus({ result: 'error', ...(outcome.candidateCause ? { candidateCause: outcome.candidateCause } : {}) });
        return this.failureInfo(outcome.failure.message, outcome.failure.code, outcome.candidateCause);
      }
      const { manifest, policyResult, securityUpdateRequired } = outcome;
      const newer = compareVersions(manifest.version, app.getVersion()) > 0;
      recordLastStatus({
        result: newer ? 'available' : 'not_available',
        securityUpdateRequired,
        policyReason: policyResult.accepted === false || policyResult.block === true ? policyResult.reason : undefined
      });
      const info = this.okInfo(newer, manifest);
      this.setState({ status: newer ? 'available' : 'not_available', info });
      return info;
    } catch (error) {
      const cause = classifyUpdateFailure(error);
      const prefix = cause === 'timeout' ? 'update_manifest_timeout: update check failed' : 'update check failed';
      const failure = this.setFailure({ message: `${prefix}: ${errorMessage(error)}`, code: 'unknown' });
      this.options.log(redactSecretText(`${failure.message} (candidateCause=${cause})`));
      recordLastStatus({ result: 'error', candidateCause: cause });
      return this.failureInfo(failure.message, failure.code, cause);
    }
  }

  async download(): Promise<GuiUpdateDownloadResult> {
    const platformFailure = Updater.platformGateFailure();
    if (platformFailure) return this.failedOutcome(this.setFailure(platformFailure));
    const base = this.options.baseUrl().trim();
    if (!base) return this.failedOutcome(this.setFailure({ message: 'update feed is not configured', code: 'not_configured' }));
    const fetched = await this.fetchManifestForDownload(base);
    if (!fetched.manifest) return this.failedOutcome(fetched.failure);
    return this.downloadInstaller(fetched.manifest);
  }

  private async downloadInstaller(manifest: UpdateManifest): Promise<GuiUpdateDownloadResult> {
    mkdirSync(this.options.stagingDir, { recursive: true });
    const target = join(this.options.stagingDir, `Juscite-${manifest.version}-setup.exe`);
    this.downloadController = new AbortController();
    this.setState({ status: 'downloading', progress: { total: 0, delta: 0, transferred: 0, percent: 0, bytesPerSecond: 0 } });
    const refs: { stream: WriteStream | null; reader: ReadableStreamDefaultReader<Uint8Array> | null } = { stream: null, reader: null };
    try {
      const res = await net.fetch(manifest.url, { method: 'GET', signal: this.downloadController.signal });
      if (!res.ok || !res.body) {
        return this.failedOutcome(this.setFailure({ message: `download answered HTTP ${res.status}`, code: 'download_failed' }));
      }
      const total = Number(res.headers.get('content-length') ?? '') || null;
      await pumpInstallerToFile(res.body, target, total, this.downloadController.signal, (progress) => {
        this.setState({ status: 'downloading', info: this.okInfo(true, manifest), progress });
      }, refs);
      if (manifest.sha512) {
        const actual = createHash('sha512').update(readFileSync(target)).digest('hex');
        if (actual.toLowerCase() !== manifest.sha512.toLowerCase()) throw new Error('downloaded installer failed its sha512 check');
      }
      writeFileSync(join(this.options.stagingDir, 'last-manifest.json'), JSON.stringify({ ...manifest, downloadedAt: new Date().toISOString() }, null, 2), 'utf8');
      this.setState({ status: 'downloaded', info: this.okInfo(true, manifest, true) });
      return { ok: true, paths: [target] };
    } catch (error) {
      return this.handleDownloadFailure(error, manifest, target, refs);
    } finally {
      this.downloadController = null;
    }
  }

  private handleDownloadFailure(
    error: unknown,
    manifest: UpdateManifest,
    target: string,
    refs: { stream: WriteStream | null; reader: ReadableStreamDefaultReader<Uint8Array> | null }
  ): GuiUpdateDownloadResult {
    void refs.reader?.cancel().catch((err: unknown) => this.options.log(`download: reader cancel skipped: ${errorMessage(err)}`));
    refs.stream?.destroy();
    try { unlinkSync(target); }
    catch (err) { this.options.log(`download: partial installer cleanup skipped: ${errorMessage(err)}`); }
    if (this.downloadController?.signal.aborted) {
      this.setState({ status: 'available', info: this.okInfo(true, manifest) });
      return { ok: false, currentVersion: app.getVersion(), message: 'download canceled', code: 'download_failed' };
    }
    return this.failedOutcome(this.setFailure({ message: `download failed: ${errorMessage(error)}`, code: 'download_failed' }));
  }

  async install(): Promise<GuiUpdateInstallResult> {
    const manifest = this.readStagedManifest();
    if (!manifest) return this.failedOutcome(this.setFailure({ message: 'no downloaded installer is staged', code: 'install_failed' }));
    this.setState({ status: 'installing', info: this.okInfo(true, manifest, true) });
    const target = join(this.options.stagingDir, `Juscite-${manifest.version}-setup.exe`);
    const failure = await shell.openPath(target);
    if (failure) return this.failedOutcome(this.setFailure({ message: `could not launch the installer: ${failure}`, code: 'install_failed' }));
    setTimeout(() => app.quit(), 750);
    return { ok: true };
  }

  cancel(): void {
    this.downloadController?.abort();
  }

  private async fetchManifestForDownload(base: string): Promise<{ manifest: UpdateManifest; failure: null } | { manifest: null; failure: NameFailure }> {
    try {
      const outcome = await fetchValidatedManifest(base, 'download_failed');
      if (!outcome.ok) return { manifest: null, failure: this.setFailure(outcome.failure) };
      if (compareVersions(outcome.manifest.version, app.getVersion()) <= 0) {
        return { manifest: null, failure: this.setFailure({ message: 'update version is not newer than the installed version', code: 'download_failed' }) };
      }
      if (outcome.policyResult.accepted === false || outcome.policyResult.block === true) {
        this.options.log(redactSecretText(`update manifest policy: ${outcome.policyResult.reason}`));
      }
      return { manifest: outcome.manifest, failure: null };
    } catch (error) {
      const cause = classifyUpdateFailure(error);
      const prefix = cause === 'timeout' ? 'update_manifest_timeout: update feed unreachable' : 'update feed unreachable';
      return { manifest: null, failure: this.setFailure({ message: `${prefix}: ${errorMessage(error)}`, code: 'download_failed' }) };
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
