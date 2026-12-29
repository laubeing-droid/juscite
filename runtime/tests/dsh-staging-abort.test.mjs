import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { copyDirRecursive } from '../dist/host/dsh/staging.js'

test('shutdown during enumeration prevents new plugin files from being staged', async t => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-stop-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const src = join(root, 'src'), dest = join(root, 'dest')
  mkdirSync(src)
  mkdirSync(dest)
  writeFileSync(join(src, 'index.js'), 'export const name = "staging-test"')
  const controller = new AbortController()
  const pending = copyDirRecursive(src, dest, true, controller.signal)
  controller.abort()
  await assert.rejects(pending, error => error === controller.signal.reason)
  assert.deepEqual(readdirSync(dest), [])
  await copyDirRecursive(src, dest)
  assert.deepEqual(readdirSync(dest), ['index.js'])
})
