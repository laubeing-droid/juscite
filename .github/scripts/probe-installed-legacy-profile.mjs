// Native installed-product test with the bundled registration order of 6f7aed19.
// This covers profile migration only. It does not stand in for an older installer.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { withCandidatePage } from '../../probes/candidate-product-rig.mjs'

const appDir = resolve(process.argv[2])
const out = resolve(process.env.JUSCITE_CANDIDATE_OUTPUT_ROOT || 'probes/out')
mkdirSync(out, { recursive: true })
const root = mkdtempSync(join(out, 'candidate-product-'))
const dir = join(root, 'runtime/dsh-plugins')
const installed = join(appDir, 'resources/app.asar.unpacked/juscite/plugins/dsh-engine')
const manifest = join(dir, 'plugins.json')
const names = ['workspace', 'skills', 'docs', 'flow', 'legal', 'schedule-links', 'cases',
  'data-provider', 'knowledge', 'calc', 'butler', 'viz', 'patent', 'memory']
const plugins = names.map(bundledSource => {
  const source = join(installed, bundledSource)
  return { source, bundledSource, installedSource: source, ...(bundledSource === 'calc' ? { config: { dbPath: join(root, 'calc.db') } } : {}) }
})
const before = JSON.stringify({ version: 1, plugins }, null, 2) + '\n'
mkdirSync(dir, { recursive: true })
writeFileSync(manifest, before, { flag: 'wx' })
await withCandidatePage(appDir, async () => {
  const rows = JSON.parse(readFileSync(manifest, 'utf8')).plugins
  const current = JSON.parse(readFileSync(join(installed, 'plugins.json'), 'utf8')).plugins
  assert.equal(current.length, 9)
  assert.deepEqual(rows.filter(r => r.bundledSource).map(r => r.bundledSource), current.map(r => r.source))
  assert.equal(rows.find(r => r.bundledSource === 'legal').config.calc.dbPath, join(root, 'calc.db'))
  assert.equal(readFileSync(join(root, 'calc.db')).subarray(0, 15).toString(), 'SQLite format 3')
  const backups = readdirSync(dir).filter(n => n.startsWith('plugins.json.before-domain-merge-'))
  assert.equal(backups.length, 1)
  assert.equal(readFileSync(join(dir, backups[0]), 'utf8'), before)
}, root)
console.log('PASS installed native migration of 14 managed plugins to 9 with original profile preserved')
