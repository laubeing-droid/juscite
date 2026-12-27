/** Secret field indexing, safeStorage decryption, and mask reconciliation for SettingsStore. */
import { safeStorage } from 'electron';
import { errorMessage, isPlainRecord } from './main-utils.js';
import type { ShellSettings } from './settings-defaults.js';

export const ENC_PREFIX = 'enc:';
export const PLAINTEXT_AT_REST_REFUSED = 'settings_plaintext_at_rest_refused';
export const SECRET_MASK = '__JUSCITE_SECRET_REDACTED__';
export const SECRET_MASK_PREFIX = '__JUSCITE_SECRET_';
export const KEYCHAIN_OFF_ENV = 'JUSCITE_KEYCHAIN_OFF';

export interface SecretFieldRef {
  readonly name: string;
  read(): string;
  write(value: string): void;
}

/** Every `apiKey` field the shell persists, on the given document. */
export function secretFieldsOf(doc: ShellSettings): SecretFieldRef[] {
  const fields: SecretFieldRef[] = [];
  const push = (name: string, obj: unknown, key: string): void => {
    if (!obj || typeof obj !== 'object') return;
    const rec = obj as Record<string, unknown>;
    fields.push({
      name,
      read: () => (typeof rec[key] === 'string' ? (rec[key] as string) : ''),
      write: (v: string) => { rec[key] = v; }
    });
  };
  push('agents.juscite.apiKey', doc.agents?.juscite, 'apiKey');
  push('provider.apiKey', doc.provider, 'apiKey');
  const providers = (doc.provider as { providers?: unknown } | undefined)?.providers;
  if (Array.isArray(providers)) {
    providers.forEach((row, index) => push(`provider.providers[${index}].apiKey`, row, 'apiKey'));
  }
  push('write.inlineCompletion.apiKey', (doc.write as { inlineCompletion?: unknown } | undefined)?.inlineCompletion, 'apiKey');
  return fields;
}

export function isKeychainUsable(): boolean {
  if (process.env[KEYCHAIN_OFF_ENV] === '1') return false;
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

export function decryptCandidateSecrets(
  candidate: ShellSettings,
  usable: boolean,
  log: (message: string) => void
): { decrypted: number; legacyPlaintext: number; failed: boolean } {
  let decrypted = 0;
  let legacyPlaintext = 0;
  let failed = false;
  for (const field of secretFieldsOf(candidate)) {
    const value = field.read();
    if (!value) continue;
    if (!value.startsWith(ENC_PREFIX)) {
      legacyPlaintext += 1;
      continue;
    }
    if (!usable) {
      failed = true;
      log(`keychain: ${field.name} is encrypted but the OS keyring is unavailable; opaque enc field kept (fail-closed, retryable once the keyring returns)`);
      continue;
    }
    try {
      field.write(safeStorage.decryptString(Buffer.from(value.slice(ENC_PREFIX.length), 'base64')));
      decrypted += 1;
    } catch (error) {
      failed = true;
      log(`keychain: decrypt FAILED for ${field.name}; opaque enc field kept (${errorMessage(error)})`);
    }
  }
  return { decrypted, legacyPlaintext, failed };
}

export function reconcileSecretMasks(
  prev: ShellSettings,
  next: ShellSettings,
  partial: Record<string, unknown>
): void {
  const previous = new Map(secretFieldsOf(prev).map((field) => [field.name, field.read()]));
  const oldRows = prev.provider.providers;
  const nextRows = next.provider.providers;
  for (const field of secretFieldsOf(next)) {
    if (field.read() !== SECRET_MASK) continue;
    const providerIndex = /^provider\.providers\[(\d+)\]\.apiKey$/.exec(field.name);
    if (!providerIndex) {
      if (!previous.has(field.name)) throw new Error('settings_secret_mask_source_missing');
      field.write(previous.get(field.name)!);
      continue;
    }
    const row = Array.isArray(nextRows) ? nextRows[Number(providerIndex[1])] as Record<string, unknown> | undefined : undefined;
    const id = row?.id;
    const matchById = (rows: unknown) => (Array.isArray(rows) ? rows.filter((c) => isPlainRecord(c) && c.id === id) : []);
    const matches = typeof id === 'string' && id.length > 0 ? matchById(oldRows) : [];
    if (matches.length !== 1 || matchById(nextRows).length !== 1) throw new Error('settings_secret_mask_source_missing');
    const value = (matches[0] as Record<string, unknown>).apiKey;
    field.write(typeof value === 'string' ? value : '');
  }
  syncProviderSwitchCredentials(prev, next, partial, nextRows);
  if (JSON.stringify(next).includes(SECRET_MASK_PREFIX)) throw new Error('settings_secret_mask_invalid');
}

function syncProviderSwitchCredentials(
  prev: ShellSettings,
  next: ShellSettings,
  partial: Record<string, unknown>,
  nextRows: unknown
): void {
  if (next.agents.juscite.providerId === prev.agents.juscite.providerId) return;
  const incomingKey = (partial.agents as { juscite?: { apiKey?: unknown } } | undefined)?.juscite?.apiKey;
  if (incomingKey !== undefined && incomingKey !== SECRET_MASK && incomingKey !== prev.agents.juscite.apiKey) return;
  const profiles = Array.isArray(nextRows)
    ? nextRows.filter((row) => isPlainRecord(row) && row.id === next.agents.juscite.providerId)
    : [];
  const profile = profiles.length === 1 ? (profiles[0] as Record<string, unknown>) : undefined;
  next.agents.juscite.apiKey = typeof profile?.apiKey === 'string' ? profile.apiKey : '';
  next.agents.juscite.baseUrl = typeof profile?.baseUrl === 'string' ? profile.baseUrl : '';
  next.agents.juscite.endpointFormat = typeof profile?.endpointFormat === 'string' ? profile.endpointFormat : 'chat_completions';
}
