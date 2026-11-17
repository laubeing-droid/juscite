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
 * State machine: idle -> checking -> available -> downloading -> downloaded
 *                -> installing -> idle (or failed)
 */
import { app, net, shell } from 'electron';
import { createHash } from 'node:crypto';
import { createWriteStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type UpdatePhase = 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'installing' | 'failed';

export interface UpdateManifest {
  version: string;
  url: string;
  sha512?: string;
  notes?: string;
  force?: boolean;
}

export interface UpdateState {
  phase: UpdatePhase;
  currentVersion: string;
  availableVersion?: string;
  progress?: { receivedBytes: number; totalBytes: number | null };
  error?: string;
  checkedAt?: string;
}

export class Updater {
  private state: UpdateState;
  private downloadController: AbortController | null = null;

  constructor(
    private readonly options: {
      baseUrl(): string;
      /** Directory for downloaded installers. */
      stagingDir: string;
      broadcast(state: UpdateState): void;
      log(message: string): void;
    }
  ) {
    this.state = { phase: 'idle', currentVersion: app.getVersion() };
  }

  getState(): UpdateState {
    return this.state;
  }

  private setState(patch: Partial<UpdateState>): UpdateState {
    this.state = { ...this.state, ...patch };
    this.options.broadcast(this.state);
    return this.state;
  }

  async check(): Promise<UpdateState> {
    const base = this.options.baseUrl().trim();
    if (!base) {
      return this.setState({ phase: 'failed', error: 'update feed is not configured' });
    }
    this.setState({ phase: 'checking', error: undefined, checkedAt: new Date().toISOString() });
    try {
      const res = await net.fetch(`${base.replace(/\/+$/, '')}/latest.json`, { method: 'GET' });
      if (!res.ok) {
        return this.setState({ phase: 'failed', error: `feed answered HTTP ${res.status}` });
      }
      const manifest = (await res.json()) as UpdateManifest;
      if (!manifest?.version || !manifest?.url) {
        return this.setState({ phase: 'failed', error: 'feed manifest is missing version or url' });
      }
      const current = app.getVersion();
      const newer = compareVersions(manifest.version, current) > 0;
      return this.setState(
        newer
          ? { phase: 'available', availableVersion: manifest.version }
          : { phase: 'idle', availableVersion: manifest.version }
      );
    } catch (error) {
      return this.setState({
        phase: 'failed',
        error: `update check failed: ${error instanceof Error ? error.message : String(error)}`
      });
    }
  }

  async download(): Promise<UpdateState> {
    const base = this.options.baseUrl().trim();
    if (!base) return this.setState({ phase: 'failed', error: 'update feed is not configured' });
    const manifest = await this.fetchManifest(base);
    if (!manifest) return this.state;

    mkdirSync(this.options.stagingDir, { recursive: true });
    const target = join(this.options.stagingDir, `Juscite-${manifest.version}-setup.exe`);
    this.downloadController = new AbortController();
    this.setState({ phase: 'downloading', progress: { receivedBytes: 0, totalBytes: null } });

    try {
      const res = await net.fetch(manifest.url, { method: 'GET', signal: this.downloadController.signal });
      if (!res.ok || !res.body) {
        return this.setState({ phase: 'failed', error: `download answered HTTP ${res.status}` });
      }
      const total = Number(res.headers.get('content-length') ?? '') || null;
      const stream = createWriteStream(target);
      const reader = res.body.getReader();
      let received = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        stream.write(Buffer.from(value));
        received += value.byteLength;
        this.setState({ progress: { receivedBytes: received, totalBytes: total } });
      }
      await new Promise<void>((resolve) => stream.end(resolve));

      if (manifest.sha512) {
        const actual = createHash('sha512').update(readFileSync(target)).digest('hex');
        if (actual.toLowerCase() !== manifest.sha512.toLowerCase()) {
          return this.setState({ phase: 'failed', error: 'downloaded installer failed its sha512 check' });
        }
      }
      writeFileSync(
        join(this.options.stagingDir, 'last-manifest.json'),
        JSON.stringify({ ...manifest, downloadedAt: new Date().toISOString() }, null, 2),
        'utf8'
      );
      return this.setState({ phase: 'downloaded', availableVersion: manifest.version });
    } catch (error) {
      if (this.downloadController?.signal.aborted) {
        return this.setState({ phase: 'available' });
      }
      return this.setState({
        phase: 'failed',
        error: `download failed: ${error instanceof Error ? error.message : String(error)}`
      });
    } finally {
      this.downloadController = null;
    }
  }

  /**
   * Install: hand the staged installer to the OS and quit. We do not run the
   * installer ourselves (an installer that needs elevation must own its prompt).
   */
  async install(): Promise<UpdateState> {
    const manifest = this.readStagedManifest();
    if (!manifest) return this.setState({ phase: 'failed', error: 'no downloaded installer is staged' });
    const target = join(this.options.stagingDir, `Juscite-${manifest.version}-setup.exe`);
    this.setState({ phase: 'installing' });
    const failure = await shell.openPath(target);
    if (failure) {
      return this.setState({ phase: 'failed', error: `could not launch the installer: ${failure}` });
    }
    setTimeout(() => app.quit(), 750);
    return this.state;
  }

  cancel(): void {
    this.downloadController?.abort();
  }

  private async fetchManifest(base: string): Promise<UpdateManifest | null> {
    try {
      const res = await net.fetch(`${base.replace(/\/+$/, '')}/latest.json`, { method: 'GET' });
      if (!res.ok) {
        this.setState({ phase: 'failed', error: `feed answered HTTP ${res.status}` });
        return null;
      }
      return (await res.json()) as UpdateManifest;
    } catch (error) {
      this.setState({
        phase: 'failed',
        error: `update feed unreachable: ${error instanceof Error ? error.message : String(error)}`
      });
      return null;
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
