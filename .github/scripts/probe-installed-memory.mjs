// Exercise the installed plugin and runtime in an isolated instance of the existing test host.
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, unlinkSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const runtime = resolve(process.argv[2], 'resources/app.asar.unpacked/juscite')
const plugins = join(runtime, 'plugins')
const memory = join(plugins, 'dsh-engine/knowledge/mem')
const manifest = JSON.parse(readFileSync(join(memory, 'package.json')))
const standalone = '@huggingface/transformers'
assert.equal(manifest.devDependencies[standalone], '4.2.0')
assert.equal(manifest.dependencies[standalone], undefined)
const omitted = [standalone, 'sharp', '@img/sharp-win32-x64']
for (const name of omitted) assert.ok(!existsSync(join(memory, 'node_modules', name)), name)
const scratch = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'mem-'))
mkdirSync(join(scratch, 'probes'))
symlinkSync(runtime, join(scratch, 'runtime'), 'junction')
symlinkSync(plugins, join(scratch, 'plugins'), 'junction')
const host = join(scratch, 'probes/absorb-rig.mjs')
copyFileSync(new URL('../../probes/absorb-rig.mjs', import.meta.url), host)
const { absorbRig } = await import(pathToFileURL(host))
let attempts = 0, offline = 0, loads = 0
registerHooks({ resolve(spec, ctx, next) {
  if (omitted.includes(spec) && ctx.parentURL?.includes('/mem/')) attempts++
  if (String(spec).endsWith('dist/core/pipeline/memory-core.js')) loads++
  return next(spec, ctx)
}})
const rig = await absorbRig({ plugins: ['knowledge'], domain: 'memory', extra: async (req, res, url) => {
  if (url.pathname !== '/v1/dsh/plugin-api/api/juscite-knowledge/embedding/dense') return false
  offline++
  for await (const _ of req) {}
  res.writeHead(503, {'content-type': 'application/json'})
  res.end(JSON.stringify({ error: 'synthetic dense offline' }))
  return true
}})
try {
  assert.equal((await rig.api('/status')).available, true)
  const content = '复验专用的页脚格式'
  const created = await rig.request('/records', {content, scope:'user', category:'preference',
    captureSource:'manual', origin:'manual', threadId:'Test'})
  assert.equal(created.status, 201)
  const turn = await rig.request('/turn/resolve', {prompt:'页脚格式', threadId:'Test', turnId:'resolve'})
  assert.equal(turn.status, 200)
  const url = '/records?id=' + encodeURIComponent(created.body.memory.id)
  assert.equal((await rig.api(url)).memory.content, content)
  await rig.reopen()
  assert.equal((await rig.api(url)).memory.content, content)
  assert.equal(attempts, 0)
  assert.ok(offline > 0 && loads > 0)
  console.log('Memory creation, resolution and remount passed', { offline, loads, attempts })
} finally {
  await rig.close()
  for (const link of ['plugins', 'runtime']) unlinkSync(join(scratch, link))
}
