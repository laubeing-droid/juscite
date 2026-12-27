import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir() },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (s: string) => Buffer.from(s, 'utf8'),
    decryptString: (b: Buffer) => b.toString('utf8')
  }
}))

import { defaultSettings } from '../src/main/settings-defaults'
import { SETTINGS_FILE_NAME, SettingsStore } from '../src/main/settings'

const tempDirs: string[] = []

function makeTempUserData(): string {
  const dir = mkdtempSync(join(tmpdir(), 'juscite-settings-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('BUG-03 regression: main settings provider.providers normalization', () => {
  it('initializes defaultSettings().provider.providers as an empty array', () => {
    const defaults = defaultSettings()
    expect(Array.isArray(defaults.provider['providers'])).toBe(true)
    expect(defaults.provider['providers']).toEqual([])
  })

  it('returns an array for provider.providers on a fresh profile cold start', () => {
    const store = new SettingsStore(makeTempUserData())
    const current = store.get()
    const snapshot = store.rendererSnapshot()
    expect(Array.isArray(current.provider['providers'])).toBe(true)
    expect(Array.isArray(snapshot.provider['providers'])).toBe(true)
    expect((snapshot.provider['providers'] as unknown[]).flatMap((x) => [x])).toEqual([])
  })

  it.each([
    ['empty provider object', { version: 1, provider: {} }],
    ['missing provider key', { version: 1 }],
    ['non-array provider.providers', { version: 1, provider: { providers: null } }]
  ])('normalizes hydrated settings when persisted file has %s', (_label, persisted) => {
    const dir = makeTempUserData()
    writeFileSync(join(dir, SETTINGS_FILE_NAME), JSON.stringify(persisted, null, 2), 'utf8')
    const store = new SettingsStore(dir)
    const snapshot = store.rendererSnapshot()
    expect(Array.isArray(snapshot.provider['providers'])).toBe(true)
    expect(snapshot.provider['providers']).toEqual([])
  })

  it('keeps provider.providers as an array across patch calls without providers', () => {
    const store = new SettingsStore(makeTempUserData())
    const patched = store.patch({ provider: { baseUrl: 'https://example.invalid/v1' } })
    expect(Array.isArray(patched.provider['providers'])).toBe(true)
    expect(patched.provider['baseUrl']).toBe('https://example.invalid/v1')
  })
})
