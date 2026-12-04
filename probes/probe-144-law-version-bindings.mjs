#!/usr/bin/env node
// @cat: 守卫
/** Recheck every Calc document/version/paragraph binding against an explicit real mirror. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const repo = fileURLToPath(new URL('..', import.meta.url)), args = process.argv.slice(2)
const option = name => { assert.ok(args.includes(name), name + ' required'); return resolve(args[args.indexOf(name) + 1]) }
const dist = option('--runtime-dir'), mirror = option('--mirror-root')
if (!args.includes('--worker')) {
  mkdirSync(join(repo, 'probes/out'), { recursive: true }); const root = mkdtempSync(join(repo, 'probes/out/p144-bindings-'))
  for (const part of ['home/AppData/Roaming', 'home/AppData/Local', 'tmp', 'dsh']) mkdirSync(join(root, part), { recursive: true })
  const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]))
  Object.assign(env, { HOME: join(root, 'home'), USERPROFILE: join(root, 'home'), APPDATA: join(root, 'home/AppData/Roaming'), LOCALAPPDATA: join(root, 'home/AppData/Local'), TEMP: join(root, 'tmp'), TMP: join(root, 'tmp'), DSH_HOME: join(root, 'dsh'), JUSCITE_SKIP_LOCAL_ENV: '1' })
  console.log('ARTIFACTS=' + root)
  const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--worker', root, '--runtime-dir', dist, '--mirror-root', mirror], { cwd: root, env, stdio: 'inherit', windowsHide: true, timeout: 180000 })
  if (child.error) throw child.error
  process.exitCode = child.status ?? 1
} else {
  const root = args[args.indexOf('--worker') + 1], imp = name => import(pathToFileURL(join(dist, name + '.js')).href)
  const [{ Router }, { mountLawLibraryModule }] = await Promise.all(['server/router', 'modules/law-library'].map(imp))
  const router = new Router(); mountLawLibraryModule(router, { dbPath: join(root, 'laws.db'), mirrorRoot: mirror })
  const sources = JSON.parse(readFileSync(join(repo, 'plugins/dsh-engine/calc/sources.json'), 'utf8')), results = []
  const call = async path => { const url = new URL(path, 'http://127.0.0.1'), route = router.resolve('GET', url.pathname); assert.ok(route && route !== 'method_mismatch'); return route.handler({}, { params: route.params, query: url.searchParams }) }
  for (const [title, item] of Object.entries(sources.local_articles)) {
    try {
      const codes = title === '诉讼费用交纳办法' ? [...sources.court_fee.local_article_codes['13'], ...sources.court_fee.local_article_codes['14']] : Object.values(item.articles).flat()
      const path = '/v1/juscite.law.library/documents/' + encodeURIComponent(item.document_code)
      const metadata = await call(path), value = await call(path + '/articles?' + new URLSearchParams({ codes: codes.join(','), limit: '50' }))
      assert.equal(metadata.BT, title); assert.equal(metadata.GBRQ, item.promulgated_on); assert.equal(metadata.SXRQ, item.effective_on)
      assert.equal(value.WJBS, item.document_code); assert.equal(value.articles.length, codes.length); assert.deepEqual(value.missing, []); assert.equal(value.capped, false)
      assert.deepEqual(new Set(value.articles.map(row => row.contentCode)), new Set(codes))
      for (const heading of Object.keys(item.articles)) assert.ok(value.articles.some(row => row.text.startsWith(heading) || heading === '税率表一' && row.text.startsWith('个人所得税税率表一')), heading)
      results.push({ title, status: 'PASS', document: item.document_code, codes: codes.length }); console.log('PASS ' + title + ' (' + codes.length + ')')
    } catch (error) { results.push({ title, status: 'FAIL', error: error.message }); console.log('FAIL ' + title + ': ' + error.message) }
  }
  const passed = results.filter(row => row.status === 'PASS').length
  writeFileSync(join(root, 'results.json'), JSON.stringify({ mirror, dist, passed, total: results.length, results }, null, 2))
  console.log('PROBE-144-LAW-VERSION-BINDINGS ' + passed + '/' + results.length + ' PASS'); process.exitCode = passed === results.length && results.length === 14 ? 0 : 1
}
