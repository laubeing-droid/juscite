/** Child worker runner, Node 26 runtime resolver, and restore-response helper for doc-reviews.js. */
import { basename, isAbsolute, join, resolve } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { cleanChildEnv } from './helpers.js'

export async function runDocumentWorker(c) {
  if (Number(process.versions.node.split('.')[0]) < 26) throw new Error('privacy_document_node26_required')
  console.log('PRIVACY_DOCUMENT_PHASE=loading-engine')
  const entry = realpathSync(join(c.root, 'packages/engine/dist/cli/lca.js'))
  const { createLocalAnonymizerService } = await import(pathToFileURL(realpathSync(join(c.root, 'packages/engine/dist/index.js'))).href)
  console.log('PRIVACY_DOCUMENT_PHASE=securing-vault')
  const initializer = await createLocalAnonymizerService({ vaultDir: c.vault })
  await initializer.close()
  console.log('PRIVACY_DOCUMENT_PHASE=reading-file')
  let work = c.vault
  for (const part of ['gateway', 'juscite-document-review', c.id]) {
    work = join(work, part)
    mkdirSync(work, { recursive: true, mode: 0o700 })
    if (lstatSync(work).isSymbolicLink()) throw new Error('privacy_document_path_invalid')
  }
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  let bytes = Buffer.concat(chunks), rulesFile = c.rulesFile
  if (c.scopedRules) {
    const framed = JSON.parse(bytes.toString('utf8'))
    bytes = Buffer.from(framed.contentBase64, 'base64')
    rulesFile = join(work, 'effective-rules.json')
    const doc = framed.rules
    const change = { revision: 0, add: doc.rules, blacklist: { add: doc.blacklist }, whitelist: { add: doc.whitelist }, ...(doc.spreadsheetHeaderSearchRows ? { spreadsheetHeaderSearchRows: doc.spreadsheetHeaderSearchRows } : {}) }
    const child = spawn(process.execPath, [entry, 'rules', 'apply', '--rules', rulesFile], { env: process.env, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] })
    child.stdin.on('error', err => { if (err.code !== 'EPIPE') child.kill() })
    child.stdin.end(JSON.stringify(change))
    const code = await new Promise((done, reject) => { child.once('error', () => reject(new Error('privacy_rules_snapshot_invalid'))); child.once('close', done) })
    if (code !== 0) throw new Error('privacy_rules_snapshot_invalid')
  }
  writeFileSync(join(work, 'original' + c.extension), bytes, { flag: 'wx', mode: 0o600 })
  console.log('PRIVACY_DOCUMENT_PHASE=opening-review')
  process.argv = [process.execPath, entry, 'review', '--matter', c.id,
    '--in', join(work, 'original' + c.extension), '--out', join(work, 'sanitized' + c.outputExtension), '--mode', 'alias', '--rules', rulesFile,
    ...(c.strictInPlace === false ? ['--rebuild-text'] : [])]
  await import(pathToFileURL(process.argv[1]).href)
}

export function resolveDocRuntime(ctx) {
  const c = ctx.configuration, { fail } = ctx
  if (!c || !isAbsolute(c.anonymizerRoot || '') || !isAbsolute(c.vaultDir || '')) fail('privacy_document_not_configured', 503)
  if (!isAbsolute(c.rulesFile || '')) fail('privacy_rules_not_configured', 503)
  const executable = c.nodeExecutable || (Number(process.versions.node.split('.')[0]) >= 26 ? process.execPath : '')
  if (!executable || !isAbsolute(executable) || !existsSync(executable)) fail('privacy_document_node26_required', 503)
  const currentExec = resolve(executable) === resolve(process.execPath)
  if (currentExec && Number(process.versions.node.split('.')[0]) < 26) fail('privacy_document_node26_required', 503)
  if (!currentExec && !/^node(?:\.exe)?$/i.test(basename(executable))) fail('privacy_document_node26_required', 503)
  if (currentExec && process.versions.electron && process.env.ELECTRON_RUN_AS_NODE !== '1') fail('privacy_document_node26_required', 503)
  if (!currentExec && ctx.verifiedNode !== executable) {
    const version = spawnSync(executable, ['-p', 'process.versions.node'], { env: cleanChildEnv(), windowsHide: true, encoding: 'utf8', timeout: 5000 })
    if (version.status !== 0 || Number(version.stdout.trim().split('.')[0]) < 26 || !/^\d+\.\d+\.\d+$/.test(version.stdout.trim())) fail('privacy_document_node26_required', 503)
    ctx.verifiedNode = executable
  }
  if (!existsSync(join(c.anonymizerRoot, 'packages/engine/dist/cli/lca.js'))) fail('privacy_document_cli_unavailable', 503)
  return { root: resolve(c.anonymizerRoot), vault: resolve(c.vaultDir), rulesFile: resolve(c.rulesFile), executable, releaseChannel: c.releaseChannel }
}

export async function writeRestoreResponse(task, text, { textOf, fail, localView }) {
  const round = randomUUID(), input = join(task.work, 'response-' + round + '.txt'), output = join(task.work, 'restored-' + round + '.txt')
  writeFileSync(input, textOf(text), { flag: 'wx', mode: 0o600 })
  const operation = { child: null, closed: null, exited: false, code: null }
  const child = spawn(task.runtime.executable, [realpathSync(join(task.runtime.root, 'packages/engine/dist/cli/lca.js')),
    'restore', '--matter', task.id, '--in', input, '--out', output], { env: task.environment, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
  operation.child = child
  let receipt, pending = ''
  child.stderr.on('data', data => {
    pending = (pending + data.toString('utf8')).slice(-8192)
    const lines = pending.split('\n'); pending = lines.pop()
    for (const line of lines) {
      let value; try { value = JSON.parse(line) } catch { continue }
      if (value?.schemaVersion === 'restore-receipt-v0' && Number.isSafeInteger(value.restored) && value.restored >= 0 && Array.isArray(value.leftover)) {
        receipt = { restoredChars: null, restoredTokens: value.restored, leftoverCount: value.leftover.length }
      }
    }
  })
  operation.closed = new Promise(done => {
    child.once('error', () => { operation.code = -1 })
    child.once('close', code => { operation.exited = true; operation.code = code; done() })
  })
  task.restores.add(operation)
  const timer = setTimeout(() => { if (!operation.exited) child.kill('SIGKILL') }, 180000)
  try { await operation.closed } finally { clearTimeout(timer); task.restores.delete(operation) }
  if (operation.code !== 0 || task.cancelled || !receipt || !existsSync(output)) fail('privacy_document_restore_unavailable', 503)
  const view = await localView(task, output, 'restored.txt', true)
  return {
    status: receipt.leftoverCount ? 'partial' : 'done', documentId: task.id, restoreUrl: view.url,
    restoredTokens: receipt.restoredTokens, leftoverCount: receipt.leftoverCount, outputFormat: 'txt',
    ...(receipt.leftoverCount ? { error: 'unrestored_tokens' } : {}),
  }
}
