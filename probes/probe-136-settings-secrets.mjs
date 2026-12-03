#!/usr/bin/env node
/** Fresh shell node compilation, synthetic userData, mock safeStorage. No real profile/keyring. */
import assert from 'node:assert/strict'
import Module, { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('..', import.meta.url))
const shell = join(repo, 'shell-source')
const root = mkdtempSync(join(tmpdir(), 'juscite-136-settings-'))
let count = 0, failed = false
const check = (name, assertion) => { assertion(); count++; console.log('PASS ' + name) }
const ok = value => assert.ok(value)
try {
  const build = spawnSync(process.execPath, [join(shell, 'node_modules/typescript/bin/tsc'), '-p', join(shell, 'tsconfig.node.json'), '--outDir', join(root, 'compiled')], {
    cwd: shell, encoding: 'utf8', timeout: 120_000, windowsHide: true,
  })
  check('fresh shell node TypeScript compilation', () => ok(build.status === 0))
  const originalLoad = Module._load
  let exports
  try {
    Module._load = function (name, parent, isMain) {
      if (name === 'electron') return {
        app: { getPath() { throw new Error('synthetic explicit userData required') } },
        safeStorage: {
          isEncryptionAvailable: () => true,
          encryptString: value => Buffer.from('synthetic-safeStorage:' + value),
          decryptString: bytes => bytes.toString().slice('synthetic-safeStorage:'.length),
        },
      }
      return originalLoad.call(this, name, parent, isMain)
    }
    exports = createRequire(import.meta.url)(join(root, 'compiled/main/settings.js'))
  } finally { Module._load = originalLoad }
  const { SettingsStore, SECRET_MASK, secretFieldsOf } = exports
  const keys = ['runtime', 'provider', 'provider-a', 'provider-b', 'inline'].map(name => 'synthetic-secret-' + name + '-136')
  const logs = []
  const store = new SettingsStore(join(root, 'user-data'), line => logs.push(line))
  store.prepareSecrets()
  store.patch({ agents: { juscite: { apiKey: keys[0] } }, provider: { apiKey: keys[1], providers: [
    { id: 'provider-a', apiKey: keys[2], label: 'Synthetic A' },
    { id: 'provider-b', apiKey: keys[3], label: 'Synthetic B' },
    { id: 'provider-empty', apiKey: '' },
  ] }, write: { inlineCompletion: { apiKey: keys[4] } } })
  const snapshot = store.rendererSnapshot()
  const publicBytes = JSON.stringify(snapshot)
  check('all closed-set apiKey fields masked, including empty credentials', () => ok(secretFieldsOf(snapshot).length === 6 && secretFieldsOf(snapshot).every(field => field.read() === SECRET_MASK)))
  check('renderer projection contains no original synthetic credential', () => ok(keys.every(key => !publicBytes.includes(key))))
  check('non-secret configured metadata distinguishes empty provider', () => ok(snapshot.credentialsRedacted && Object.keys(snapshot.credentialStatus).length === 6 && snapshot.credentialStatus['provider.providers[2].apiKey'].configured === false && snapshot.credentialStatus['agents.juscite.apiKey'].configured === true))
  snapshot.theme = 'dark'
  snapshot.provider.providers.reverse()
  store.patch(snapshot)
  check('whole projected form can update theme without losing runtime/inline keys', () => ok(store.get().theme === 'dark' && store.runtime().apiKey === keys[0] && store.get().write.inlineCompletion.apiKey === keys[4]))
  const rows = store.get().provider.providers
  check('provider reorder preserves keys by stable id, never array index', () => ok(rows[0].id === 'provider-empty' && rows[0].apiKey === '' && rows[1].id === 'provider-b' && rows[1].apiKey === keys[3] && rows[2].id === 'provider-a' && rows[2].apiKey === keys[2]))
  check('patch does not mutate caller projection', () => ok(secretFieldsOf(snapshot).every(field => field.read() === SECRET_MASK)))
  const file = readFileSync(store.path, 'utf8')
  check('projection metadata and masks never persist', () => ok(!file.includes('credentialsRedacted') && !file.includes('credentialStatus') && !file.includes(SECRET_MASK)))
  check('existing safeStorage write path is used; no raw key reaches persisted JSON', () => ok(keys.every(key => !file.includes(key)) && JSON.parse(file).agents.juscite.apiKey.startsWith('enc:')))
  check('internal runtime face retains actual key rather than mask', () => ok(store.runtime().apiKey === keys[0] && !JSON.stringify(store.get()).includes(SECRET_MASK)))
  const revealed = store.rendererSnapshot(true)
  check('explicit reveal returns original values and clear metadata state', () => ok(!revealed.credentialsRedacted && revealed.agents.juscite.apiKey === keys[0] && revealed.provider.providers.find(row => row.id === 'provider-a').apiKey === keys[2] && Object.values(revealed.credentialStatus).every(value => !value.redacted)))
  revealed.agents.juscite.apiKey = 'changed-only-in-detached-copy'
  revealed.provider.providers[0].label = 'copy-only'
  check('revealed snapshot is deeply detached from SettingsStore', () => ok(store.runtime().apiKey === keys[0] && store.get().provider.providers[0].label !== 'copy-only'))
  const before = JSON.stringify(store.get()), beforeDisk = readFileSync(store.path, 'utf8')
  for (const [name, patch] of [
    ['unknown provider id', { provider: { providers: [{ id: 'new-provider', apiKey: SECRET_MASK }] } }],
    ['missing provider id', { provider: { providers: [{ apiKey: SECRET_MASK }] } }],
    ['duplicate provider id', { provider: { providers: [{ id: 'provider-a', apiKey: SECRET_MASK }, { id: 'provider-a', apiKey: SECRET_MASK }] } }],
    ['unknown sentinel variant', { agents: { juscite: { apiKey: '__JUSCITE_SECRET_UNKNOWN__' } } }],
    ['sentinel outside closed set', { unrelated: { apiKey: SECRET_MASK } }],
  ]) {
    let rejected = false
    try { store.patch(patch) } catch (error) { rejected = /^settings_secret_mask_/.test(error.message) }
    check(name + ' rejected atomically', () => ok(rejected && JSON.stringify(store.get()) === before && readFileSync(store.path, 'utf8') === beforeDisk))
  }
  const publicOnly = store.rendererSnapshot()
  publicOnly.provider.providers = publicOnly.provider.providers.filter(row => row.id !== 'provider-b')
  store.patch(publicOnly)
  check('deleting one provider never reassigns its key to remaining rows', () => ok(store.get().provider.providers.length === 2 && store.get().provider.providers.find(row => row.id === 'provider-a').apiKey === keys[2] && !JSON.stringify(store.get().provider.providers).includes(keys[3])))
  store.patch({ provider: { providers: [{ id: 'provider-a', apiKey: '' }, { id: 'provider-new', apiKey: 'synthetic-explicit-new-key-136' }] } })
  check('explicit empty key clears, explicit new key creates only its own provider credential', () => ok(store.get().provider.providers[0].apiKey === '' && store.get().provider.providers[1].apiKey === 'synthetic-explicit-new-key-136'))
  store.patch({ agents: { juscite: { apiKey: '' } }, provider: { apiKey: '' }, write: { inlineCompletion: { apiKey: '' } } })
  const cleared = store.rendererSnapshot()
  check('explicit empty single credentials truly clear configuration metadata', () => ok(store.runtime().apiKey === '' && store.get().provider.apiKey === '' && store.get().write.inlineCompletion.apiKey === '' && !cleared.credentialStatus['agents.juscite.apiKey'].configured && !cleared.credentialStatus['provider.apiKey'].configured && !cleared.credentialStatus['write.inlineCompletion.apiKey'].configured))
  store.patch({ credentialsRedacted: true, credentialStatus: { forged: { configured: true } }, unrelated: { ordinary: 'public-value' } })
  check('forged projection metadata ignored; ordinary fields outside secret set keep existing behavior', () => ok(store.get().unrelated.ordinary === 'public-value' && !Object.hasOwn(store.get(), 'credentialStatus') && !Object.hasOwn(store.get(), 'credentialsRedacted')))
  const reopened = new SettingsStore(join(root, 'user-data'))
  reopened.prepareSecrets()
  check('save and reopen retain explicit key/clear semantics via existing secret codec', () => ok(reopened.get().provider.providers[0].apiKey === '' && reopened.get().provider.providers[1].apiKey === 'synthetic-explicit-new-key-136' && reopened.runtime().apiKey === ''))
  check('logs contain neither plaintext keys nor sentinel', () => ok(keys.every(key => !logs.join('\n').includes(key)) && !logs.join('\n').includes(SECRET_MASK)))
  const switching = new SettingsStore(join(root, 'provider-switch'))
  switching.prepareSecrets()
  switching.patch({ provider: { providers: [{ id: 'a', apiKey: 'synthetic-A', baseUrl: 'https://a.invalid/v1', endpointFormat: 'responses' }, { id: 'b', apiKey: 'synthetic-B', baseUrl: 'https://b.invalid/v1', endpointFormat: 'messages' }, { id: 'empty', apiKey: '', baseUrl: 'https://empty.invalid/v1' }] }, agents: { juscite: { providerId: 'a' } } })
  const swap = switching.rendererSnapshot(); swap.agents.juscite.providerId = 'b'; switching.patch(swap)
  check('switching a masked provider binds its own credential and endpoint atomically', () => ok(switching.runtime().apiKey === 'synthetic-B' && switching.runtime().baseUrl === 'https://b.invalid/v1' && switching.runtime().endpointFormat === 'messages'))
  const empty = switching.rendererSnapshot(); empty.agents.juscite.providerId = 'empty'; switching.patch(empty)
  check('switching to an unconfigured provider clears the old runtime credential', () => ok(switching.runtime().apiKey === '' && switching.runtime().baseUrl === 'https://empty.invalid/v1'))
} catch (error) {
  failed = true
  console.error('FAIL ' + error.name + ' at ' + error.stack?.split('\n').find(line => line.includes('probe-136-settings-secrets.mjs:'))?.trim())
} finally {
  if (dirname(resolve(root)) !== resolve(tmpdir()) || !basename(root).startsWith('juscite-136-settings-')) throw new Error('probe_root_invalid')
  rmSync(root, { recursive: true, force: true, maxRetries: 5 })
  console.log('CLEANUP: synthetic profile and temporary compilation removed')
}
console.log(`probe-136-settings-secrets: ${count} PASS; ${failed ? 1 : 0} FAILED; OS safeStorage/IPC integration NOT_RUN`)
process.exit(failed ? 1 : 0)
