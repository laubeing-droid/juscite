/**
 * Credential storage on top of Electron `safeStorage`.
 *
 * THIS IS THE 0.2.0 DEBT REPAID (裁定 C-4). The 0.2.0 shell had zero
 * `safeStorage` references and wrote provider API keys into
 * `juscite-settings.json` as plaintext. This module replaces that:
 *
 *   - secrets live in their own file (`<userData>/secrets.json`)
 *   - every value is `safeStorage.encryptString` output, base64 encoded
 *   - a packaged build REFUSES a plaintext fallback (loud failure, not silent)
 *   - `listKeys()` never decrypts; it only reports names
 *
 * Equivalence note: the 0.1.0 artifact (`secrets.js`) had the same shape
 * (safeStorage + `secrets.json` + plaintext-fallback rejection). We restore
 * that behavior rather than invent a new scheme.
 */
import { app, safeStorage } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const SECRETS_FILE_NAME = 'secrets.json';
const FORMAT_VERSION = 1;

interface SecretFile {
  version: number;
  /** key -> base64(safeStorage.encryptString(plaintext)) */
  entries: Record<string, string>;
}

export class SecretStoreError extends Error {
  constructor(
    readonly code: 'encryption_unavailable' | 'decrypt_failed' | 'malformed_file',
    message: string
  ) {
    super(message);
    this.name = 'SecretStoreError';
  }
}

export class SecretStore {
  readonly path: string;
  private data: SecretFile;

  constructor(userDataPath: string = app.getPath('userData')) {
    this.path = join(userDataPath, SECRETS_FILE_NAME);
    this.data = this.load();
  }

  /**
   * Packaged builds must never fall back to plaintext. In development we allow
   * the in-memory path so the shell still boots on a machine without a
   * keyring, but we never write plaintext to disk.
   */
  isAvailable(): boolean {
    try {
      return safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  status(): { available: boolean; packaged: boolean; keys: string[] } {
    return { available: this.isAvailable(), packaged: app.isPackaged, keys: this.listKeys() };
  }

  set(key: string, plaintext: string): void {
    if (!this.isAvailable()) {
      throw new SecretStoreError(
        'encryption_unavailable',
        'OS credential encryption is unavailable; refusing to store the secret'
      );
    }
    const encrypted = safeStorage.encryptString(plaintext);
    this.data.entries[key] = encrypted.toString('base64');
    this.persist();
  }

  get(key: string): string | undefined {
    const encoded = this.data.entries[key];
    if (encoded === undefined) return undefined;
    if (!this.isAvailable()) {
      throw new SecretStoreError(
        'encryption_unavailable',
        'OS credential encryption is unavailable; cannot decrypt the stored secret'
      );
    }
    try {
      return safeStorage.decryptString(Buffer.from(encoded, 'base64'));
    } catch (error) {
      throw new SecretStoreError(
        'decrypt_failed',
        `failed to decrypt secret ${key}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  has(key: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.data.entries, key);
  }

  /** Key names only. Never decrypts, so it is safe for diagnostics. */
  listKeys(): string[] {
    return Object.keys(this.data.entries).sort();
  }

  delete(key: string): boolean {
    if (!this.has(key)) return false;
    delete this.data.entries[key];
    this.persist();
    return true;
  }

  private load(): SecretFile {
    if (!existsSync(this.path)) return { version: FORMAT_VERSION, entries: {} };
    try {
      const parsed = JSON.parse(readFileSync(this.path, 'utf8')) as Partial<SecretFile>;
      if (typeof parsed !== 'object' || parsed === null || typeof parsed.entries !== 'object' || parsed.entries === null) {
        throw new SecretStoreError('malformed_file', 'secrets.json has no entries object');
      }
      return { version: parsed.version ?? FORMAT_VERSION, entries: parsed.entries };
    } catch (error) {
      if (error instanceof SecretStoreError) throw error;
      // Never silently drop a corrupt secret file: the user must see it.
      throw new SecretStoreError(
        'malformed_file',
        `secrets.json is not readable: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  private persist(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), { encoding: 'utf8', mode: 0o600 });
    renameSync(tmp, this.path);
  }
}
