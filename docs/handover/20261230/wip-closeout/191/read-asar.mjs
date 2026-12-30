// Run from the isolated shell build root. Arguments are @electron/asar and the test ASAR.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const { extractFile } = await import(pathToFileURL(resolve(process.argv[2], 'lib/asar.js')))
const { parseAsarHeaderFiles, verifyAsarShellDeps, buildUnpackGlob } =
  await import(pathToFileURL(resolve('packaging/scripts/stage-shell-deps.mjs')))
const receipt = JSON.parse(readFileSync(new URL('./receipt.json', import.meta.url)))
const asar = resolve(process.argv[3])
const { staged, natives } = receipt.stage
const globs = ['b9x-repack', 'repack-lite'].map(name =>
  readFileSync('packaging/scripts/' + name + '.mjs', 'utf8').match(/const UNPACK_GLOB = '([^']+)'/)[1])
assert.equal(globs[0], globs[1])
assert.equal(buildUnpackGlob(globs[0], natives), globs[0])
verifyAsarShellDeps(asar, staged, natives)
const files = parseAsarHeaderFiles(asar)
const symbols = [...files.keys()].filter(p => /\.pdb$/i.test(p))
assert.equal(symbols.length, 0)
const native = [...files.keys()].filter(p => p.endsWith('.node'))
assert.ok(native.length > 0)
for (const p of native) {
  assert.ok(p.startsWith('node_modules/node-pty/prebuilds/win32-x64/') && files.get(p).unpacked)
  assert.deepEqual(extractFile(asar, p), readFileSync('shell-source/' + p))
}
console.log('ASAR shell only, pdb', symbols.length, 'native', native.length, native.join(', '))
for (const pkg of staged) {
  const { file, license, version, sha256 } = receipt.shell[pkg]
  const dir = 'node_modules/' + pkg + '/'
  const name = dir + file
  const bytes = extractFile(asar, name)
  const meta = JSON.parse(extractFile(asar, dir + 'package.json'))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256)
  assert.deepEqual(bytes, readFileSync('shell-source/' + name))
  assert.equal(meta.version, version)
  assert.equal(meta.license, license)
  console.log(files.get(name).unpacked ? 'unpacked' : 'packed', name, version, license, sha256)
}
