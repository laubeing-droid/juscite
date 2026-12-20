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
import { createWriteStream, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import type { WriteStream } from 'node:fs';
import { join, resolve } from 'node:path';
import semver from 'semver';
import type {
  GuiUpdateChannel,
  GuiUpdateDownloadResult,
  GuiUpdateFailureCode,
  GuiUpdateInfo,
  GuiUpdateInstallResult,
  GuiUpdateProgress,
  GuiUpdateState
} from '../shared/gui-update.js';
import { redactSecretText } from '../shared/secret-redaction.js';

/** Feed manifest schema (see EQUIVALENCE STATUS above). */
export type UpdateManifest = {
  version: string;
  url: string;
  target?: string;
  sha512?: string;
  notes?: string;
  force?: boolean;
  /** P13-W36 (A1080)：Windows 强更策略字段——仅当与当前版本严格相等且验签受信时生效。 */
  force_update?: boolean;
};

interface NameFailure {
  message: string;
  code: GuiUpdateFailureCode;
}

/** P13-W36 (K0017)：更新失败候选原因——只按 error.code/message 分类，是候选原因不当因果断言。 */
export type UpdateFailureCause = 'disk_full' | 'tls' | 'proxy' | 'not_found' | 'timeout' | 'unknown';

/** P13-W36 (K0103)：上次检查状态（内存态，重启即清），供设置页打开时回显。 */
export type UpdateLastStatus = {
  checkedAt: string;
  result: 'available' | 'not_available' | 'error' | 'not_configured';
  candidateCause?: UpdateFailureCause;
  /** 仅当验签受信且强更判定命中（manifest 版本与当前严格相等 + force_update）时为 true。 */
  securityUpdateRequired?: boolean;
  /** 受信策略的非 ok 结论原因码（如 unsupported／强制安全更新），只记原因不记原文。 */
  policyReason?: string;
};

let lastStatus: UpdateLastStatus | null = null;

/** P13-W36 (K0103)：getStatus 语义——设置页回显上次检查时间/结果/归因。 */
export function getLastStatus(): UpdateLastStatus | null {
  return lastStatus;
}

/**
 * P13-W36 (K0017)：失败归因规则表——error.code 为 ENOSPC→'disk_full'、ERR_TLS 前缀／
 * CERT_ 前缀→'tls'、404/ENOTFOUND→'not_found'、ETIMEDOUT/AbortError→'timeout'、
 * ECONNREFUSED/EAI_AGAIN→'proxy'，其余 'unknown'（message 作同族兜底，按同序判定）。
 */
export function classifyUpdateFailure(error: unknown): UpdateFailureCause {
  const candidate = (error ?? {}) as { code?: unknown; name?: unknown; message?: unknown };
  const code = typeof candidate.code === 'string' ? candidate.code : '';
  const name = typeof candidate.name === 'string' ? candidate.name : '';
  const message = typeof candidate.message === 'string'
    ? candidate.message
    : error instanceof Error ? error.message : String(error ?? '');
  if (code === 'ENOSPC' || /\bENOSPC\b/.test(message)) return 'disk_full';
  if (code.startsWith('ERR_TLS') || code.startsWith('CERT_') || /ERR_TLS|CERT_/.test(message)) return 'tls';
  if (code === 'ENOTFOUND' || /\bENOTFOUND\b/.test(message) || /\b404\b/.test(message)) return 'not_found';
  if (code === 'ETIMEDOUT' || /\bETIMEDOUT\b/.test(message) || name === 'AbortError' || name === 'TimeoutError') return 'timeout';
  if (code === 'ECONNREFUSED' || code === 'EAI_AGAIN' || /\bECONNREFUSED\b|\bEAI_AGAIN\b/.test(message)) return 'proxy';
  return 'unknown';
}

/** P13-W36 (A1066)：validateDesktopManifest 的 environment 位（test 联调分支已按施工单删除，恒为生产语义）。 */
const UPDATER_MANIFEST_ENVIRONMENT = 'production';

/** P13-W36：updater-policy.cjs（no-store 请求选项/防缓存/强更判定纯函数）的载入形状。 */
type UpdaterPolicyModule = {
  appendUpdateManifestCacheBuster(url: string, now?: () => number): string;
  createUpdateManifestRequestOptions(options?: Partial<RequestInit>): RequestInit;
  readForceUpdatePolicy(payload: unknown, latestVersion: unknown): boolean;
};

/** P13-W36：manifest-policy.cjs（desktop-manifest 校验）的载入形状。 */
type ManifestPolicyResult = {
  accepted?: boolean;
  block: boolean;
  reason: string;
  disabledCapabilities: string[];
};

type ManifestPolicyModule = {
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

/**
 * P13-W36：定位desktop-helpers bridge 策略模块（cjs 为原码资产不进 tsc 编译面，按 printing.cjs 同款
 * createRequire 两级候选加载：编译产物同级 out/main/upstream/desktop-helpers/bridge/ → 源码树
 * src/main/upstream/desktop-helpers/bridge/）。找不到时具名抛错，不静默降级。
 */
function resolvedesktop-helpersBridgeModule<T>(fileName: string): T {
  const { createRequire } = require('node:module') as typeof import('node:module');
  const localRequire = createRequire(__filename);
  const candidates = [
    join(__dirname, 'upstream', 'desktop-helpers', 'bridge', fileName),
    resolve(__dirname, '..', '..', 'src', 'main', 'upstream', 'desktop-helpers', 'bridge', fileName)
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return localRequire(candidate) as T;
  }
  throw new Error(`更新策略原语缺失（${fileName} 不在已知路径：${candidates.join(' ; ')}）`);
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

  /** P13-W36 (K0103)：gui:update-state 载荷随 getState() 透传 lastStatus，设置页打开时回显。 */
  getState(): GuiUpdateState & { lastStatus: UpdateLastStatus | null } {
    return { ...this.state, lastStatus };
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

  private failureInfo(message: string, code: GuiUpdateFailureCode, candidateCause?: UpdateFailureCause): GuiUpdateInfo {
    const info: GuiUpdateInfo = { ok: false, currentVersion: app.getVersion(), message, code };
    if (candidateCause) (info as { candidateCause?: UpdateFailureCause }).candidateCause = candidateCause;
    return info;
  }

  /** P13-W36 (K0103)：模块级 lastStatus 记录 { checkedAt, result, candidateCause, ... }，供设置页回显。 */
  private recordLastStatus(patch: Omit<UpdateLastStatus, 'checkedAt'>): void {
    lastStatus = { checkedAt: new Date().toISOString(), ...patch };
  }

  private failedResult(failure: NameFailure): GuiUpdateDownloadResult {
    return { ok: false, currentVersion: app.getVersion(), message: failure.message, code: failure.code };
  }

  /**
   * P13-W54（U0043）：平台门——当前发布仅 Windows x64；非 win32-x64 的
   * check/download 具名 unsupported，不误推 exe（不预建 macOS Legacy/
   * 不映射 frontier=Legacy）。null = 本平台可继续。
   */
  private static platformGateFailure(): NameFailure | null {
    return process.platform === 'win32' && process.arch === 'x64'
      ? null
      : { message: '当前发布仅 Windows x64，请手动下载完整安装包', code: 'unsupported_platform' as const };
  }

  async check(): Promise<GuiUpdateInfo> {
    const platformFailure = Updater.platformGateFailure();
    if (platformFailure) {
      const failure = this.setFailure(platformFailure);
      this.recordLastStatus({ result: 'error', policyReason: 'unsupported_platform' });
      return this.failureInfo(failure.message, failure.code);
    }
    const base = this.options.baseUrl().trim();
    if (!base) {
      const failure = { message: 'update feed is not configured', code: 'not_configured' as const };
      this.setState(this.errorState(failure));
      this.recordLastStatus({ result: 'not_configured' });
      return this.failureInfo(failure.message, failure.code);
    }
    this.setState({ status: 'checking' });
    try {
      // P13-W36 (A1080)：更新请求带 no-store 请求选项 + 时间戳防缓存参数，代理不缓存 latest.json。
      const manifestUrl = `${base.replace(/\/+$/, '')}/latest.json`;
      const policy = resolvedesktop-helpersBridgeModule<UpdaterPolicyModule>('updater-policy.cjs');
      const res = await net.fetch(
        policy.appendUpdateManifestCacheBuster(manifestUrl),
        policy.createUpdateManifestRequestOptions({ method: 'GET', signal: AbortSignal.timeout(8_000) })
      );
      // P13-W36 (A1066)：signatureVerified 仅当 manifest 来自现受信 feed（latest.json 域名匹配，
      // 响应跨 origin 重定向即不可信）才为 true，否则 false。
      const requestOrigin = new URL(manifestUrl).origin;
      const responseUrl = typeof res.url === 'string' && res.url ? res.url : '';
      const signatureVerified = responseUrl !== '' && new URL(responseUrl).origin === requestOrigin;
      if (!res.ok) {
        const message = `feed answered HTTP ${res.status}`;
        const candidateCause = classifyUpdateFailure({ message });
        const failure = { message, code: 'unknown' as const };
        this.setState(this.errorState(failure));
        // P13-W36 (K0017)：message 原文先经现 secret-redaction sink 再落日志；诊断只带 cause 代码。
        this.options.log(redactSecretText(`${message} (candidateCause=${candidateCause})`));
        this.recordLastStatus({ result: 'error', candidateCause });
        return this.failureInfo(failure.message, failure.code, candidateCause);
      }
      const manifest = (await res.json()) as UpdateManifest;
      if (!manifest?.version || !manifest?.url) {
        const failure = { message: 'feed manifest is missing version or url', code: 'unknown' as const };
        this.setState(this.errorState(failure));
        this.recordLastStatus({ result: 'error' });
        return this.failureInfo(failure.message, failure.code);
      }
      if (manifest.target !== undefined && manifest.target !== 'windows-x64') {
        const failure = this.setFailure({ message: '当前发布仅 Windows x64，请手动下载完整安装包', code: 'unsupported_platform' });
        this.recordLastStatus({ result: 'error' });
        return this.failureInfo(failure.message, failure.code);
      }
      // P13-W36 (A1066)：可信更新流程显式传 signatureVerified；unsupported 按『无有效策略』处理，
      // 一切本地功能照常——校验结论只进 lastStatus/诊断，不改检查流。
      const manifestPolicy = resolvedesktop-helpersBridgeModule<ManifestPolicyModule>('manifest-policy.cjs');
      const policyResult = manifestPolicy.validateDesktopManifest(manifest, UPDATER_MANIFEST_ENVIRONMENT, {
        signatureVerified,
        currentBridgeVersion: app.getVersion()
      });
      // P13-W36 (A0808/A1080)：双线分流——严格更高版本走普通更新线；force 仅在 manifest 版本与
      // 当前版本严格相等时置 securityUpdateRequired，且只在验签受信路径生效。
      const securityUpdateRequired = signatureVerified && policy.readForceUpdatePolicy(manifest, app.getVersion());
      const newer = compareVersions(manifest.version, app.getVersion()) > 0;
      this.recordLastStatus({
        result: newer ? 'available' : 'not_available',
        securityUpdateRequired,
        policyReason: policyResult.accepted === false || policyResult.block === true ? policyResult.reason : undefined
      });
      if (newer) {
        const info = this.okInfo(true, manifest);
        this.setState({ status: 'available', info });
        return info;
      }
      const info = this.okInfo(false, manifest);
      this.setState({ status: 'not_available', info });
      return info;
    } catch (error) {
      const cause = classifyUpdateFailure(error);
      // P13-W54（U0043）：清单请求超时具名 update_manifest_timeout（保留现
      // 'update check failed' 字样供既有诊断面识别），返回 ok:false 不抛栈。
      const failure = {
        message: cause === 'timeout'
          ? `update_manifest_timeout: update check failed: ${error instanceof Error ? error.message : String(error)}`
          : `update check failed: ${error instanceof Error ? error.message : String(error)}`,
        code: 'unknown' as const
      };
      this.setState(this.errorState(failure));
      this.options.log(redactSecretText(`${failure.message} (candidateCause=${cause})`));
      this.recordLastStatus({ result: 'error', candidateCause: cause });
      return this.failureInfo(failure.message, failure.code, cause);
    }
  }

  async download(): Promise<GuiUpdateDownloadResult> {
    const platformFailure = Updater.platformGateFailure();
    if (platformFailure) return this.failedResult(this.setFailure(platformFailure));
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
      // P13-W36 (A1080)：与 check() 同款 no-store 请求选项 + 时间戳防缓存参数。
      const manifestUrl = `${base.replace(/\/+$/, '')}/latest.json`;
      const policy = resolvedesktop-helpersBridgeModule<UpdaterPolicyModule>('updater-policy.cjs');
      const res = await net.fetch(
        policy.appendUpdateManifestCacheBuster(manifestUrl),
        policy.createUpdateManifestRequestOptions({ method: 'GET', signal: AbortSignal.timeout(8_000) })
      );
      // P13-W36 (A1066)：signatureVerified 仅当 manifest 来自现受信 feed（域名匹配）才为 true。
      const requestOrigin = new URL(manifestUrl).origin;
      const responseUrl = typeof res.url === 'string' && res.url ? res.url : '';
      const signatureVerified = responseUrl !== '' && new URL(responseUrl).origin === requestOrigin;
      if (!res.ok) {
        return { manifest: null, failure: this.setFailure({ message: `feed answered HTTP ${res.status}`, code: 'download_failed' }) };
      }
      const manifest = (await res.json()) as UpdateManifest;
      if (!manifest?.version || !manifest?.url) {
        return { manifest: null, failure: this.setFailure({ message: 'feed manifest is missing version or url', code: 'download_failed' }) };
      }
      if (manifest.target !== undefined && manifest.target !== 'windows-x64') {
        return { manifest: null, failure: this.setFailure({ message: '当前发布仅 Windows x64，请手动下载完整安装包', code: 'unsupported_platform' }) };
      }
      if (compareVersions(manifest.version, app.getVersion()) <= 0) {
        return { manifest: null, failure: this.setFailure({ message: 'update version is not newer than the installed version', code: 'download_failed' }) };
      }
      // P13-W36 (A1066)：可信更新流程显式传 signatureVerified；unsupported/阻断按『无有效策略』
      // 处理——下载流照常，只把原因（不带原文）经脱敏落诊断日志。
      const policyResult = resolvedesktop-helpersBridgeModule<ManifestPolicyModule>('manifest-policy.cjs')
        .validateDesktopManifest(manifest, UPDATER_MANIFEST_ENVIRONMENT, { signatureVerified, currentBridgeVersion: app.getVersion() });
      if (policyResult.accepted === false || policyResult.block === true) {
        this.options.log(redactSecretText(`update manifest policy: ${policyResult.reason}`));
      }
      return { manifest, failure: null };
    } catch (error) {
      const cause = classifyUpdateFailure(error);
      const detail = error instanceof Error ? error.message : String(error);
      return {
        manifest: null,
        // P13-W54（U0043）：断流/超时具名 update_manifest_timeout，不抛栈。
        failure: this.setFailure({
          message: cause === 'timeout'
            ? `update_manifest_timeout: update feed unreachable: ${detail}`
            : `update feed unreachable: ${detail}`,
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

export function compareVersions(a: string, b: string): number {
  const av = typeof a === 'string' && semver.valid(a.trim().replace(/^v/i, ''));
  const bv = typeof b === 'string' && semver.valid(b.trim().replace(/^v/i, ''));
  if (!av || !bv) throw new Error(`update_version_invalid: ${!av ? a : b}`);
  return semver.compare(av, bv);
}
