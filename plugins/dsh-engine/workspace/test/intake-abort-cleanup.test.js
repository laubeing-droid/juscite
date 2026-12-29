import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanupTempDir, runOcrWorker } from '../intake-document.js'

test('#188 cleanupTempDir swallows EBUSY with retry options', async () => {
  const calls = []
  await cleanupTempDir('/tmp/fake-locked-dir', async (dir, opts) => {
    calls.push({ dir, opts })
    throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].dir, '/tmp/fake-locked-dir')
  assert.deepEqual(calls[0].opts, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 })
})

test('#188 aborted runOcrWorker preserves AbortError when finally temp-dir cleanup hits EBUSY', async () => {
  const root = mkdtempSync(join(tmpdir(), 'juscite-188-test-'))
  const prevPy = process.env.JUSCITE_OFFICE_PYTHON
  try {
    const pyDir = join(root, 'office-runtime', 'python')
    const tessDir = join(root, 'office-runtime', 'tesseract')
    mkdirSync(pyDir, { recursive: true })
    mkdirSync(tessDir, { recursive: true })
    const fakePython = join(pyDir, 'python.sh')
    writeFileSync(fakePython, '#!/bin/sh\nexec sleep 30\n', 'utf8')
    chmodSync(fakePython, 0o755)
    writeFileSync(join(tessDir, 'tesseract.exe'), 'stub', 'utf8')
    process.env.JUSCITE_OFFICE_PYTHON = fakePython

    const ac = new AbortController()
    let cleanedDir = ''
    let cleanOpts = null
    setTimeout(() => ac.abort(), 80)

    await assert.rejects(
      runOcrWorker(
        { mode: 'ocr_pages', engine: 'local', source: 'stub.pdf', pages: [1] },
        {
          signal: ac.signal,
          removeDir: async (dir, opts) => {
            cleanedDir = dir
            cleanOpts = opts
            throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
          },
        },
      ),
      (err) => err?.name === 'AbortError',
    )
    assert.ok(cleanedDir.includes('juscite-intake-ocr-'))
    assert.deepEqual(cleanOpts, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 })
    rmSync(cleanedDir, { recursive: true, force: true })
  } finally {
    if (prevPy === undefined) delete process.env.JUSCITE_OFFICE_PYTHON
    else process.env.JUSCITE_OFFICE_PYTHON = prevPy
    rmSync(root, { recursive: true, force: true })
  }
})
