#!/usr/bin/env node
/** Real owned CLI processes with a protocol fixture; optional real independent CLI unsigned review. */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, existsSync, readdirSync } from 'node:fs'
import { join, dirname, resolve, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
const SELF = fileURLToPath(import.meta.url)
if (process.argv[2] !== '--worker') {
  const root = mkdtempSync(join(tmpdir(), 'juscite-privacy-document-'))
  let status = 1
  try {
    const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT'].filter(k => process.env[k]).map(k => [k, process.env[k]]))
    Object.assign(env, { HOME: root, USERPROFILE: root, APPDATA: join(root, 'roaming'), LOCALAPPDATA: join(root, 'local'),
      ...(process.env.JUSCITE_PROBE_ANONYMIZER_ROOT ? { JUSCITE_PROBE_ANONYMIZER_ROOT: process.env.JUSCITE_PROBE_ANONYMIZER_ROOT } : {}) })
    const child = spawnSync(process.execPath, [SELF, '--worker', root], { env, windowsHide: true, stdio: 'inherit', timeout: 300000 })
    status = child.status ?? 1
    if (child.error) console.error('worker_error=' + child.error.code)
  } finally {
    if (dirname(resolve(root)) !== resolve(tmpdir()) || !basename(root).startsWith('juscite-privacy-document-')) throw new Error('probe_root_invalid')
    rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
  process.exit(status)
}
const root = process.argv[3]
const { createPrivacyService, PRIVACY_PREFIX, PRIVACY_DOCUMENT_EXTENSIONS } = await import('../plugins/dsh-engine/workspace/privacy.js')
let passed = 0, failed = 0, enabled = true
const original = 'synthetic-private-file@example.invalid'
const check = (name, condition) => { condition ? passed++ : failed++; console.log((condition ? 'PASS ' : 'FAIL ') + name) }
const safe = value => !JSON.stringify(value).includes(original) && !['mapping', 'restoredText', 'original'].some(key => key in value)
const fixture = join(root, 'protocol-fixture-engine'), vault = join(root, 'private-fixture-vault')
mkdirSync(join(fixture, 'packages/engine/dist/cli'), { recursive: true })
writeFileSync(join(fixture, 'package.json'), '{"type":"module"}')
// An isolated protocol fixture, not a real private-vault ACL implementation.
writeFileSync(join(fixture, 'packages/engine/dist/index.js'), `import{mkdirSync,writeFileSync}from'node:fs';import{join}from'node:path';export function createLocalAnonymizerService({vaultDir}){mkdirSync(vaultDir,{recursive:true});writeFileSync(join(vaultDir,'fixture-initialized'),'synthetic');return{async close(){}}}`)
writeFileSync(join(fixture, 'packages/engine/dist/cli/lca.js'), String.raw`
import{readFileSync,writeFileSync}from'node:fs';import{createServer}from'node:http';
const args=process.argv.slice(2),arg=k=>args[args.indexOf(k)+1];
if(process.env.OPENAI_API_KEY||process.env.JUSCITE_API_KEY||process.env.JUSCITE_RUNTIME_TOKEN)throw Error('synthetic-env-secret-leak');
const original=readFileSync(arg('--in'));
if(args[0]==='restore'){
 writeFileSync(arg('--out'),'synthetic-private-file@example.invalid',{flag:'wx'});
 console.error(JSON.stringify({schemaVersion:'restore-receipt-v0',restored:1,leftover:original.toString().includes('UNKNOWN')?['UNKNOWN']:[]}));
}else if(args[0]!=='review')throw Error('synthetic-command-invalid');
else if(original.toString().startsWith('PREARRANGED-FIXTURE-DELIVERY')){
 writeFileSync(arg('--out'),Buffer.from('SYNTHETIC-SIGNED-OUTPUT-CONTRACT-FIXTURE'),{flag:'wx'});
 console.log('not human-sign evidence');
}else{
 const server=createServer((req,res)=>{res.setHeader('cache-control','no-store');res.end('synthetic unsigned review');if(req.url==='/api/shutdown'||req.url==='/api/cancel')server.close();});
 server.listen(0,'127.0.0.1',()=>console.log('review panel: http://127.0.0.1:'+server.address().port+'/'));
}
`)
const owner = () => async (path, body) => {
  if (path.includes('airplane.gate')) { if (body) enabled = body.enabled; return { enabled } }
  return { configured: true, engine: 'local' }
}
process.env.OPENAI_API_KEY = 'synthetic-do-not-pass'
process.env.JUSCITE_API_KEY = 'synthetic-do-not-pass'
process.env.JUSCITE_RUNTIME_TOKEN = 'synthetic-do-not-pass'
const create = options => createPrivacyService({ requestOwner: owner, documentReview: options ? {rulesFile:join(root,'explicit-rules.json'),...options} : options })
const service = create({ anonymizerRoot: fixture, vaultDir: vault })
const call = async (svc, action, body) => {
  const result = await svc.handle(new Request('http://127.0.0.1' + PRIVACY_PREFIX + action, { method: body === undefined ? 'GET' : 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }) }))
  return { status: result.status, data: await result.json() }
}
const submit = (svc, extension, bytes) => call(svc, 'document-submit', { fileName: 'synthetic' + extension, contentBase64: Buffer.from(bytes).toString('base64') })
async function terminal(svc, documentId, wanted = ['review_required', 'done', 'failed'], timeout = 150000) {
  const deadline = Date.now() + timeout
  let last
  while (Date.now() < deadline) {
    const result = await call(svc, 'document-status', { documentId })
    last = result.data
    if (wanted.includes(result.data.status)) return result
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  console.log('SYNTHETIC_POLL_TIMEOUT_PHASE=' + last?.phase)
  throw new Error('synthetic-poll-timeout')
}
let downloadUrl
try {
  let result = await call(service, 'state')
  check('explicit-native-configuration-and-eight-formats', result.data.documents.configured && JSON.stringify(result.data.documents.supportedExtensions) === JSON.stringify(PRIVACY_DOCUMENT_EXTENSIONS))
  const none = create()
  result = await submit(none, '.docx', 'synthetic')
  check('missing-native-config-refuses-no-guessing-root', result.status === 503 && result.data.error === 'privacy_document_not_configured')
  await none.close()
  const nonNode = create({ anonymizerRoot: fixture, vaultDir: vault, nodeExecutable: join(fixture, 'packages/engine/dist/cli/lca.js') })
  result = await submit(nonNode, '.docx', original)
  check('non-node-runner-refused-without-launching', result.status === 503 && result.data.error === 'privacy_document_node26_required')
  await nonNode.close()
  enabled = false; result = await submit(service, '.docx', original)
  check('native-original-refused-before-gate', result.data.error === 'privacy_mode_required'); enabled = true
  result = await submit(service, '.exe', original)
  check('native-unknown-format-refused', result.status === 415)
  result = await call(service, 'document-submit', { fileName: 'synthetic.docx', contentBase64: '!!==' })
  check('native-invalid-base64-refused', result.status === 400)
  for (const extension of PRIVACY_DOCUMENT_EXTENSIONS) {
    result = await submit(service, extension, original)
    check('owned-process-start' + extension, result.data.status === 'preparing' && safe(result.data))
    const documentId = result.data.documentId
    result = await terminal(service, documentId)
    check('real-child-unsigned-panel' + extension, result.data.status === 'review_required' && /^http:\/\/127\.0\.0\.1:\d+\/$/.test(result.data.reviewUrl) && safe(result.data))
    result = await call(service, 'document-collect', { documentId })
    check('unsigned-native-no-file' + extension, result.data.deliveryAvailable === false && !result.data.downloadUrl && safe(result.data))
    result = await call(service, 'document-restore', { documentId, text: 'CODE_1' })
    check('unsigned-or-irreversible-native-no-restore' + extension, result.status === 409 && safe(result.data))
    result = await call(service, 'document-cancel', { documentId })
    check('cancel-owned-process-no-delivery' + extension, result.data.status === 'cancelled' && !result.data.deliveryAvailable && safe(result.data))
  }
  result = await call(service, 'document-collect', { documentId: '../outside' })
  check('unknown-document-id-no-path-access', result.status === 404)
  result = await submit(service, '.docx', 'PREARRANGED-FIXTURE-DELIVERY')
  const doneId = result.data.documentId
  result = await terminal(service, doneId, ['done', 'failed'])
  check('prearranged-fixture-completed-NOT-human-proof', result.data.status === 'done' && result.data.deliveryAvailable)
  result = await call(service, 'document-collect', { documentId: doneId })
  downloadUrl = result.data.downloadUrl
  check('native-collect-local-download-only', /^http:\/\/127\.0\.0\.1:\d+\//.test(downloadUrl) && !result.data.contentBase64 && safe(result.data))
  const file = await fetch(downloadUrl)
  check('real-stream-sanitized-fixture-and-no-cache', await file.text() === 'SYNTHETIC-SIGNED-OUTPUT-CONTRACT-FIXTURE' && file.headers.get('cache-control') === 'no-store')
  writeFileSync(join(vault,'gateway/juscite-document-review',doneId,'sanitized.docx'),'SYNTHETIC-LATER-OWNER-PATH-REPLACEMENT')
  check('delivery-is-pinned-at-owned-child-exit',await(await fetch(downloadUrl)).text()==='SYNTHETIC-SIGNED-OUTPUT-CONTRACT-FIXTURE')
  check('download-foreign-origin-refused', (await fetch(downloadUrl, { headers: { origin: 'https://foreign.invalid' } })).status === 403)
  check('download-wrong-token-refused', (await fetch(downloadUrl + 'wrong')).status === 403)
  result = await call(service, 'document-restore', { documentId: doneId, text: 'CODE_1' })
  check('owner-CLI-text-restore-only-local-URL-counts', result.data.status === 'done' && result.data.restoredTokens === 1 && result.data.leftoverCount === 0 && safe(result.data))
  const restoredView = await fetch(result.data.restoreUrl)
  check('restored-original-only-in-private-local-view', await restoredView.text() === original && restoredView.headers.get('cache-control') === 'no-store' && restoredView.headers.get('content-type').startsWith('text/plain'))
  result = await call(service, 'document-restore', { documentId: doneId, text: 'CODE_1 UNKNOWN' })
  check('owner-CLI-text-restore-partial-is-honest', result.data.status === 'partial' && result.data.leftoverCount === 1 && result.data.error === 'unrestored_tokens' && safe(result.data))
  result = await call(service, 'document-cancel', { documentId: doneId })
  let closed = false; try { await fetch(downloadUrl, { signal: AbortSignal.timeout(1000) }) } catch { closed = true }
  check('cancel-revokes-existing-local-download', closed && result.data.status === 'cancelled')
  result=await call(service,'review-submit',{fileName:'synthetic.md',contentBase64:Buffer.from('PREARRANGED-FIXTURE-DELIVERY').toString('base64')})
  const textId=result.data.documentId;await terminal(service,textId,['done','failed'])
  result=await call(service,'document-collect',{documentId:textId})
  check('prearranged-text-fixture-preview-is-signed-only-NOT-human-proof',result.data.textPreviewAvailable===true&&result.data.sanitizedText==='SYNTHETIC-SIGNED-OUTPUT-CONTRACT-FIXTURE'&&result.data.fileName==='sanitized.txt')
  await call(service,'document-cancel',{documentId:textId})
  // Public CLI REAL unsigned Office flow, with a wholly synthetic generated DOCX.
  const external = process.env.JUSCITE_PROBE_ANONYMIZER_ROOT
  if (external) {
    const requireEngine = createRequire(join(external, 'packages/engine/package.json'))
    const JSZip = requireEngine('jszip'), zip = new JSZip()
    zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    zip.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>合成联系邮箱 ' + original + '</w:t></w:r></w:p></w:body></w:document>')
    const engineVault = join(root, 'real-private-vault')
    const real = create({ anonymizerRoot: external, vaultDir: engineVault })
    try {
      const sheet = new JSZip()
      sheet.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>')
      sheet.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
      sheet.file('xl/workbook.xml', '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Synthetic" sheetId="1" r:id="r1"/></sheets></workbook>')
      sheet.file('xl/_rels/workbook.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>')
      sheet.file('xl/worksheets/sheet1.xml', '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>' + original + '</t></is></c></row></sheetData></worksheet>')
      const { PDFDocument, StandardFonts } = requireEngine('@cantoo/pdf-lib')
      const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica)
      pdf.addPage([360, 200]).drawText('Synthetic fixture', { x: 20, y: 100, size: 16, font })
      const sharp = requireEngine('sharp')
      const png = await sharp({ create: { width: 180, height: 100, channels: 3, background: '#ffffff' } }).png().toBuffer()
      const inputs = [['.docx', await zip.generateAsync({ type: 'nodebuffer' })], ['.xlsx', await sheet.generateAsync({ type: 'nodebuffer' })], ['.pdf', await pdf.save()], ['.png', png]]
      for (const [extension, bytes] of inputs) {
        result = await submit(real, extension, bytes)
        const id = result.data.documentId
        result = await terminal(real, id)
        check('actual-independent-CLI' + extension + '-local-human-panel', result.data.status === 'review_required' && safe(result.data))
        result = await call(real, 'document-collect', { documentId: id })
        check('actual-independent-CLI' + extension + '-unsigned-refuses-file', !result.data.deliveryAvailable && !result.data.downloadUrl && safe(result.data))
        result = await call(real, 'document-cancel', { documentId: id })
        check('actual-independent-CLI' + extension + '-cancel-waits-exit', result.data.status === 'cancelled' && safe(result.data))
        check('actual-independent-CLI' + extension + '-matter-owner-marker-released', !existsSync(join(engineVault, '.locks', id + '.json')))
      }
    } finally { await real.close() }
  } else console.log('NOT_RUN actual-independent-CLI: set JUSCITE_PROBE_ANONYMIZER_ROOT explicitly')
} catch (error) { check('completed-without-unexpected-error', false); console.log('exception_name=' + error.name) }
finally { await service.close() }
check('owned-gateway-files-removed-after-close', !existsSync(join(vault, 'gateway/juscite-document-review')) || readdirSync(join(vault, 'gateway/juscite-document-review')).length === 0)
console.log('NOT_RUN actual-manual-sign-native-file-delivery; no review/sign/approval endpoint was invoked')
console.log('SCOPE fixture protocol coverage of eight formats does not establish real binary recognition/writeback quality')
console.log(`RESULT ${passed}/${passed + failed} PASS; ${failed} FAIL`)
process.exitCode = failed ? 1 : 0
