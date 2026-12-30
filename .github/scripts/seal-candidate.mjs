// Only the receiver's public SPKI and encrypted password may enter Actions logs.
import { createHash, createPublicKey, publicEncrypt, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { createReadStream, mkdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'

const installer = resolve(process.argv[2])
const key = createPublicKey({ key: Buffer.from(process.env.RECEIVER_SPKI, 'base64'), format: 'der', type: 'spki' })
if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength < 3072) throw Error('Require RSA >= 3072')
async function digest(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}
const sha = await digest(installer)
if (sha !== process.env.TESTED_SHA256 || !/^Juscite-Setup-[\d.]+-x64\.exe$/.test(basename(installer))) throw Error('Not the tested installer')
const password = randomBytes(24).toString('hex')
const wrapped = publicEncrypt({key, oaepHash: 'sha256'}, Buffer.from(password)).toString('base64')
const archive = resolve('sealed', 'Juscite-test.7z')
mkdirSync(dirname(archive))
for (const args of [['a', '-t7z', '-mx=0', '-mhe=on', archive, basename(installer)], ['t', archive]]) {
  // Do not interpolate a password into a shell command, log argv or forward error output.
  const proc = spawnSync('7z', [...args, '-p' + password], { cwd: dirname(installer), stdio: 'ignore' })
  if (proc.status !== 0) throw Error('7-Zip failed: ' + args[0])
}
const receipt = JSON.parse(readFileSync('candidate/receipt.json'))
console.log('::notice::Internal NSIS ' + JSON.stringify({name:basename(installer), bytes:statSync(installer).size, sha256:sha,
  signature:process.env.SETUP_SIGNATURE, archive:await digest(archive), files:receipt.count, inventory:receipt.inventory}))
console.log('::notice::RSA-OAEP-SHA256 ' + wrapped)
