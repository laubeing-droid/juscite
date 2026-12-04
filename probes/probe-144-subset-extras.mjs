#!/usr/bin/env node
// @cat: 守卫
/** Existing exporter CLI, tiny synthetic release; no product/build/real data roots. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const repo = fileURLToPath(new URL('..', import.meta.url)); mkdirSync(join(repo, 'probes/out'), { recursive: true })
const root = mkdtempSync(join(repo, 'probes/out/p144-subset-extras-')), release = join(root, 'release'); mkdirSync(release)
for (const part of ['home/AppData/Roaming', 'home/AppData/Local', 'tmp']) mkdirSync(join(root, part), { recursive: true })
const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]))
Object.assign(env, { HOME: join(root, 'home'), USERPROFILE: join(root, 'home'), APPDATA: join(root, 'home/AppData/Roaming'), LOCALAPPDATA: join(root, 'home/AppData/Local'), TEMP: join(root, 'tmp'), TMP: join(root, 'tmp'), DSH_HOME: join(root, 'dsh') })
console.log('ARTIFACTS=' + root)
const sha = value => createHash('sha256').update(value).digest('hex'), id = digit => '1.2.156.3005.6-' + digit.repeat(31)
const core = id('1'), extra = id('2'), excluded = id('3')
const coreRow = core + ',0100,合成核心\r\n', extraRow = extra + ',1300,"合成额外,标题\r\n保持原行"\r\n', excludedRow = excluded + ',1300,合成同分类但未授权\r\n'
const docHeader = '\ufeffWJBS,FLFGDZWJFLDM,BT\r\n', contentHeader = '\ufeffDE_01001,DE_02001,DE_02002\r\n'
const contentRows = [core, extra, excluded].map((value, index) => value.split('-').at(-1) + ',00000000000' + (index + 1) + '000000,合成条文' + index + '\r\n')
const raw = { 'legal_documents.csv': Buffer.from(docHeader + coreRow + extraRow + excludedRow), 'legal_contents.csv': Buffer.from(contentHeader + contentRows.join('')),
  'legal_relations.csv': Buffer.from('a,b\r\n'), 'legal_sources.csv': Buffer.from('a,b\r\n') }
for (const [name, bytes] of Object.entries(raw)) writeFileSync(join(release, name), bytes)
const zip = spawnSync('py', ['-3', '-c', 'import zipfile,pathlib,sys; p=pathlib.Path(sys.argv[1]); [(lambda n: (lambda z: (z.write(p/n,n),z.close()))(zipfile.ZipFile(p/(n+".zip"),"w",zipfile.ZIP_DEFLATED)))(n) for n in ["legal_documents.csv","legal_contents.csv"]]', release], { env, cwd: root, encoding: 'utf8', windowsHide: true, timeout: 10000 })
assert.equal(zip.status, 0, zip.stderr)
const sourceSums = Object.entries(raw).map(([name, bytes]) => sha(bytes) + '  ' + name).join('\n') + '\n'; writeFileSync(join(release, 'SHA256SUMS'), sourceSums)
const manifest = { dataset: { source_sha256sums_sha256: sha(sourceSums), tree_sha256: 'synthetic-tree', schema_version: 'synthetic' }, release: { tag: 'synthetic-release', commit_sha: 'synthetic-commit' }, files: Object.entries(raw).map(([name, bytes]) => {
  const asset = name.startsWith('legal_documents') || name.startsWith('legal_contents') ? name + '.zip' : name
  return { source_name: name, asset_name: asset, raw_sha256: sha(bytes), asset_sha256: sha(readFileSync(join(release, asset))) }
}) }
writeFileSync(join(release, 'LICENSE'), 'SYNTHETIC license fixture only\n')
const refreshRelease = () => {
  writeFileSync(join(release, 'dataset-manifest.json'), JSON.stringify(manifest))
  writeFileSync(join(release, 'release-SHA256SUMS'), ['dataset-manifest.json', 'SHA256SUMS', 'legal_documents.csv.zip', 'legal_contents.csv.zip', 'legal_relations.csv', 'legal_sources.csv', 'LICENSE'].map(name => sha(readFileSync(join(release, name))) + '  ' + name).join('\n') + '\n')
}
refreshRelease()
const whitelist = join(root, 'extra-wjbs.json'); writeFileSync(whitelist, JSON.stringify({ ids: [extra], basis: '合成测试：仅本件，不扩大1300分类' }))
const run = (out, list) => spawnSync(process.execPath, [join(repo, 'tools/laws-subset-export.mjs'), '--release-dir', release, '--out', join(root, out), ...(list ? ['--extra-wjbs', list] : [])], { env, cwd: root, encoding: 'utf8', windowsHide: true, timeout: 15000 })
const results = [], check = (id, work) => { try { work(); results.push({ id, status: 'PASS' }); console.log('PASS ' + id) } catch (error) { results.push({ id, status: 'FAIL', error: error.message }); console.log('FAIL ' + id + ': ' + error.message) } }
const normal = run('default'), added = run('extra', whitelist)
writeFileSync(join(root, 'default.log'), normal.stdout + normal.stderr); writeFileSync(join(root, 'extra.log'), added.stdout + added.stderr)
check('original-core-filter-unchanged', () => { assert.equal(normal.status, 0, normal.stderr); assert.deepEqual(readFileSync(join(root, 'default/law-data-subset/legal_documents.csv')), Buffer.from(docHeader + coreRow)) })
check('one-extra-keeps-original-document-bytes', () => { assert.equal(added.status, 0, added.stderr); assert.deepEqual(readFileSync(join(root, 'extra/law-data-subset/legal_documents.csv')), Buffer.from(docHeader + coreRow + extraRow)) })
check('contents-follow-exact-both-id-shapes', () => assert.deepEqual(readFileSync(join(root, 'extra/law-data-subset/legal_contents.csv')), Buffer.from(contentHeader + contentRows[0] + contentRows[1])))
check('manifest-records-extra-source-not-category-widening', () => { const value = JSON.parse(readFileSync(join(root, 'extra/law-data-subset-manifest.json'))); assert.deepEqual(value.filter.FLFGDZWJFLDM, ['0000', '0100', '0200', '0300', '0400', '0600', '1100']); assert.deepEqual(value.filter.extra_wjbs, [extra]); assert.equal(value.filter.extra_wjbs_source.raw_sha256, sha(raw['legal_documents.csv'])); assert.equal(value.source_release.commit_sha, 'synthetic-commit') })
check('source-license-preserved', () => { assert.equal(readFileSync(join(root, 'extra/LCCC-LICENSE'), 'utf8'), 'SYNTHETIC license fixture only\n'); assert.equal(JSON.parse(readFileSync(join(root, 'extra/law-data-subset-manifest.json'))).source_release.license.sha256, sha('SYNTHETIC license fixture only\n')) })
writeFileSync(join(root, 'missing.json'), JSON.stringify({ ids: [id('4')], basis: '合成未知项' })); const missing = run('missing', join(root, 'missing.json'))
check('unknown-extra-refused-before-valid-output', () => { assert.notEqual(missing.status, 0); assert.match(missing.stderr, /额外白名单未在同一发布件命中/); assert.equal(existsSync(join(root, 'missing/law-data-subset-manifest.json')), false) })
manifest.files[0].raw_sha256 = '0'.repeat(64); refreshRelease(); const tampered = run('tampered')
check('source-sums-disagreement-named-rejection', () => { assert.notEqual(tampered.status, 0); assert.match(tampered.stderr, /第三层 source SHA256SUMS/); assert.equal(existsSync(join(root, 'tampered/law-data-subset-manifest.json')), false) })
writeFileSync(join(root, 'results.json'), JSON.stringify({ passed: results.filter(row => row.status === 'PASS').length, total: 7, results }, null, 2))
console.log('PROBE-144-SUBSET-EXTRAS ' + results.filter(row => row.status === 'PASS').length + '/7 PASS'); process.exitCode = results.every(row => row.status === 'PASS') ? 0 : 1
