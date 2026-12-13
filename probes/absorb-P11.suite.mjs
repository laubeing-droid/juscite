/** P11 组吸收套件：每个施工包一段，按登记顺序跑；整组跑法 node probes/absorb-run.mjs P11。 */
import { section } from './absorb-suite.mjs';
// 各施工包在文件末尾追加一段：section('<包号>', '<标题>', async () => { ... });

section('P11-W04', '同案原件复制、比较、提案及逐项 ZIP', async () => {
  const { default: assert } = await import('node:assert/strict')
  const { createRequire } = await import('node:module')
  const { join } = await import('node:path')
  const { readFile, readdir, unlink, writeFile } = await import('node:fs/promises')
  const { randomBytes } = await import('node:crypto')
  const { once } = await import('node:events')
  const { createHttpServer } = await import('../runtime/dist/server/http-server.js')
  const { EventBus } = await import('../runtime/dist/server/events.js')
  const { ApprovalGate } = await import('../runtime/dist/server/approval-gate.js')
  const { UserInputGate } = await import('../runtime/dist/server/user-input-gate.js')
  const { saveDocumentZip } = await import('../shell-source/src/main/document-zip.ts')
  const { DatabaseSync } = await import('node:sqlite')
  const { absorbRig } = await import('./absorb-rig.mjs')
  const rig = await absorbRig({ prefix: 'abs-p11-w04-', plugins: ['cases', 'docs'], domain: 'docs', toolOwner: 'juscite.bridge.juscite-docs' })
  let nativeHttp
  try {
    const JSZip = createRequire(join(rig.repo, 'plugins/dsh-engine/docs/package.json'))('jszip')
    const caseInput = { party: '合成委托人', case_status: 'draft', case_type: 'civil_first', our_role: '原告', amount_cents: 0 }
    const caseId = (await rig.api('/workbench/save', { ...caseInput, title: '合成甲案' }, 'cases')).case.id
    const otherCaseId = (await rig.api('/workbench/save', { ...caseInput, title: '合成乙案' }, 'cases')).case.id
    const fixture = await readFile(join(rig.repo, 'probes/fixtures/w12-lo/rev1-src.docx'))
    const baseZip = await JSZip.loadAsync(fixture)
    const doc = await baseZip.file('word/document.xml').async('string')
    baseZip.file('word/document.xml', doc.replace('<w:body>', '<w:body><w:p><w:r><w:t>合成新增比较段落</w:t></w:r></w:p>'))
    const altered = await baseZip.generateAsync({ type: 'nodebuffer' })
    const importDoc = async (bytes, matter, filename = '合成同名.docx') => (await rig.api('/docx/import', {
      filename, caseId: matter, contentBase64: bytes.toString('base64'),
    })).document
    const source = await importDoc(fixture, caseId)
    const other = await importDoc(altered, caseId)
    const foreign = await importDoc(altered, otherCaseId, '秘密异案名称.docx')
    const removed = await importDoc(fixture, caseId, '已回收合成件.docx')
    await rig.api('/documents/delete', { id: removed.id })
    const pdf = Buffer.from('%PDF-1.4\n% synthetic rendition\n%%EOF\n')
    const pdfPath = join(rig.root, 'docx', 'rendition.pdf')
    await writeFile(pdfPath, pdf)
    const db = new DatabaseSync(join(rig.root, 'docs.db'))
    db.prepare("INSERT INTO doc_renditions(document_id,revision,kind,pdf_path,status,error,engine,created_at) VALUES(?,1,'pdf',?,'ok','','fixture','2026-12-13')").run(source.id, pdfPath)
    db.close()

    const copy = await rig.api('/docx/copy', { caseId, documentId: source.id, revision: 1, count: 2 })
    assert.equal(copy.created.length, 2)
    assert.equal(new Set(copy.created.map(row => row.document_id)).size, 2)
    for (const row of copy.created) {
      const opened = await rig.api('/docx/open?documentId=' + row.document_id)
      assert.deepEqual(Buffer.from(opened.contentBase64, 'base64'), fixture)
      const rendition = await fetch(rig.base + '/v1/dsh/plugin-api/api/juscite-docs/documents/renditions?documentId=' + row.document_id + '&revision=1&kind=pdf&download=1')
      assert.equal(rendition.status, 200)
      assert.match(rendition.headers.get('content-type'), /^application\/pdf/)
      assert.deepEqual(Buffer.from(await rendition.arrayBuffer()), pdf)
      assert.equal(row.renditions[0].status, 'copied')
    }
    assert.equal((await rig.request('/docx/copy', { caseId, documentId: source.id, count: 21 })).status, 400)
    assert.equal((await rig.request('/docx/copy', { caseId, documentId: foreign.id })).status, 403)
    assert.equal((await rig.request('/docx/copy', { caseId, documentId: removed.id })).status, 403)

    const versionsUrl = '/documents/versions?id=' + source.id
    const versions = await rig.api(versionsUrl)
    const compare = { caseId, left: { id: source.id, revision: 1 }, right: { id: other.id, revision: 1 }, limit: 1 }
    const page = await rig.api('/docx/compare-page', compare)
    assert.ok(page.total > 0)
    const rows = [...page.outcomes]
    let cursor = page.nextCursor
    while (cursor !== null) {
      const next = await rig.api('/docx/compare-page', { ...compare, cursor })
      assert.equal(next.total, page.total)
      rows.push(...next.outcomes)
      cursor = next.nextCursor
    }
    assert.equal(rows.length, page.total)
    assert.deepEqual(await rig.api(versionsUrl), versions)

    const replacement = { caseId, documentId: source.id, expectedRevision: 1, contentBase64: altered.toString('base64') }
    assert.equal((await rig.api('/docx/replace-original', replacement)).revision, 2)
    const reopened = await rig.api('/docx/open?documentId=' + source.id + '&revision=2')
    assert.deepEqual(Buffer.from(reopened.contentBase64, 'base64'), altered)
    assert.deepEqual(Buffer.from((await rig.api('/docx/open?documentId=' + source.id + '&revision=1')).contentBase64, 'base64'), fixture)
    assert.equal((await rig.request('/docx/replace-original', replacement)).status, 409)

    const structuralZip = new JSZip()
    const wordNamespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
    const packageRels = 'http://schemas.openxmlformats.org/package/2006/relationships'
    const documentRels = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
    const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    const relationship = (id, kind, target) => `<Relationship Id="${id}" Type="${documentRels + kind}" Target="${target}"/>`
    structuralZip.file('[Content_Types].xml', xml + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      [['document', 'document.main'], ['styles', 'styles'], ['settings', 'settings']]
        .map(([name, kind]) => `<Override PartName="/word/${name}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml"/>`).join('') + '</Types>')
    structuralZip.file('_rels/.rels', xml + `<Relationships xmlns="${packageRels}">${relationship('rId1', 'officeDocument', 'word/document.xml')}</Relationships>`)
    structuralZip.file('word/_rels/document.xml.rels', xml + `<Relationships xmlns="${packageRels}">${relationship('rId1', 'styles', 'styles.xml')}${relationship('rId2', 'settings', 'settings.xml')}</Relationships>`)
    structuralZip.file('word/document.xml', xml + `<w:document xmlns:w="${wordNamespace}"><w:body><w:p><w:r><w:t>合成条款甲。</w:t></w:r></w:p><w:p><w:r><w:t>合成条款乙。</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`)
    structuralZip.file('word/styles.xml', xml + `<w:styles xmlns:w="${wordNamespace}"><w:docDefaults><w:rPrDefault><w:rPr/></w:rPrDefault><w:pPrDefault><w:pPr/></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`)
    structuralZip.file('word/settings.xml', xml + `<w:settings xmlns:w="${wordNamespace}"/>`)
    const structuralBytes = await structuralZip.generateAsync({ type: 'nodebuffer' })
    const proposalDoc = await importDoc(structuralBytes, caseId, '合成提案.docx')
    const targetAt = async revision => (await rig.api('/structural-targets', { documentId: proposalDoc.id, revision, kind: 'paragraph_insert' })).targets[0].target_handle
    const prepare = async baseRevision => {
      const response = await rig.tool('document_prepare', { caseId, documentId: proposalDoc.id, baseRevision, kind: 'paragraph_insert',
        author: '合成律师', reason: '核对新增段落', engineRequest: { target_handle: await targetAt(baseRevision), position: 'after', text: '合成提案追加段落。' } })
      return (response.output ?? response).proposal
    }
    const prepared = await prepare(1)
    assert.equal(prepared.status, 'prepared')
    assert.equal((await rig.api('/docx/open?documentId=' + proposalDoc.id)).revision, 1)
    const applied = await rig.tool('document_apply', { caseId, proposalId: prepared.id, expectedRevision: 1 })
    assert.equal((applied.output ?? applied).revision, 2)
    const stale = await prepare(2)
    await rig.api('/docx/save', { documentId: proposalDoc.id, expectedRevision: 2, contentBase64: fixture.toString('base64') })
    await assert.rejects(rig.tool('document_apply', { caseId, proposalId: stale.id, expectedRevision: 2 }), error => error.docsStatus === 409)
    assert.equal((await rig.api('/docx/open?documentId=' + proposalDoc.id)).revision, 3)

    const documentIds = [{ id: source.id, revision: 1 }, { id: other.id, revision: 1 }, { id: foreign.id, revision: 1 },
      { id: other.id, revision: 999 }]
    const zipInput = { caseId, documentIds, mode: 'partial', requestIndex: 'deterministic-1' }
    const [packed, repeat] = await Promise.all([rig.api('/zip', zipInput), rig.api('/zip', zipInput)])
    assert.equal(packed.downloadId, repeat.downloadId)
    assert.equal(packed.manifest.included.length, 2)
    assert.equal(packed.manifest.denied.length, 1)
    assert.equal(packed.manifest.failed.length, 1)
    assert.doesNotMatch(JSON.stringify(packed.manifest), /秘密异案名称/)
    assert.notEqual(...packed.manifest.included.map(row => row.filename))
    assert.equal(packed.path, undefined)
    assert.equal((await rig.request('/zip', { ...zipInput, mode: 'atomic' })).status, 409)
    const downloadPath = '/api/juscite-docs/zip/download?' + new URLSearchParams({ caseId, id: packed.downloadId })
    const bus = new EventBus(rig.store)
    const token = process.env.JUSCITE_RUNTIME_TOKEN
    nativeHttp = createHttpServer({
      config: { host: '127.0.0.1', port: 0, dataDir: rig.root, insecure: false, token, approvalPolicy: 'auto', startedAt: new Date() },
      store: rig.store, bus, turns: {}, servedModel: 'synthetic-p11', gate: new ApprovalGate(rig.store, bus), userInputGate: new UserInputGate(),
      dshPluginApi: {
        connectionResolve: path => rig.host.connectionFetchResolve(path),
        requestRejection: headers => rig.host.connectionRequestRejection(headers),
        webServerResolve: (method, path) => rig.host.webServerResolve(method, path),
      },
    })
    nativeHttp.listen(0, '127.0.0.1')
    await once(nativeHttp, 'listening')
    const downloadUrl = 'http://127.0.0.1:' + nativeHttp.address().port + '/v1/dsh/plugin-api' + downloadPath
    const headers = { authorization: 'Bearer ' + token }
    const head = await fetch(downloadUrl, { method: 'HEAD', headers })
    assert.equal(head.status, 200)
    assert.equal((await head.arrayBuffer()).byteLength, 0)
    const download = await fetch(downloadUrl, { headers })
    assert.equal(download.status, 200)
    assert.equal(download.headers.get('transfer-encoding'), 'chunked')
    assert.match(download.headers.get('content-disposition'), /^attachment/)
    const archive = await JSZip.loadAsync(await download.arrayBuffer())
    assert.deepEqual(await archive.file(packed.manifest.included[0].filename).async('nodebuffer'), fixture)
    assert.deepEqual(await archive.file(packed.manifest.included[1].filename).async('nodebuffer'), altered)
    assert.deepEqual(JSON.parse(await archive.file('download-report.json').async('string')), packed.manifest)
    const direct = rig.host.connectionFetchResolve('/api/juscite-docs/zip/download')
    const deniedSession = await direct.fetch(new Request(rig.base + downloadPath, { headers: { cookie: 'session=other-synthetic' } }))
    assert.equal(deniedSession.status, 404)
    const atomic = await rig.api('/zip', { ...zipInput, mode: 'atomic', requestIndex: 'deterministic-2' })
    assert.equal(atomic.ok, false)
    assert.equal(atomic.path, undefined)
    assert.deepEqual(atomic.manifest.included, [])
    const targetFile = join(rig.root, 'saved-synthetic.zip')
    assert.equal((await saveDocumentZip(async () => targetFile, signal => fetch(downloadUrl, { headers, signal }), new AbortController().signal)).ok, true)
    assert.deepEqual(Object.keys((await JSZip.loadAsync(await readFile(targetFile))).files), Object.keys(archive.files))
    assert.deepEqual(await saveDocumentZip(async () => undefined, () => assert.fail('取消另存不得发请求'), new AbortController().signal),
      { ok: false, canceled: true })

    const bigZip = await JSZip.loadAsync(fixture)
    bigZip.file('word/media/synthetic.bin', randomBytes(10 * 1024 * 1024))
    const types = await bigZip.file('[Content_Types].xml').async('string')
    bigZip.file('[Content_Types].xml', types.replace('</Types>', '<Default Extension="bin" ContentType="application/octet-stream"/></Types>'))
    const big = await importDoc(await bigZip.generateAsync({ type: 'nodebuffer' }), caseId, '合成大件.docx')
    const route = rig.host.connectionFetchResolve('/api/juscite-docs/zip')
    const controller = new AbortController()
    const packing = route.fetch(new Request(rig.base + '/v1/dsh/plugin-api/api/juscite-docs/zip', { method: 'POST', signal: controller.signal,
      body: JSON.stringify({ caseId, documentIds: [{ id: big.id, revision: 1 }], mode: 'partial', requestIndex: 'cancel-mid-stream' }),
    }))
    const outputDir = join(rig.root, 'exports')
    const zipArtifacts = async () => (await readdir(outputDir)).filter(name => /^documents-.*\.zip(?:\.partial)?$/.test(name)).sort()
    const originalArchives = await zipArtifacts()
    let sawTemporary = false
    for (let attempt = 0; attempt < 250; attempt += 1) {
      sawTemporary = (await readdir(outputDir)).some(name => name.endsWith('.partial'))
      if (sawTemporary) break
      await new Promise(done => setTimeout(done, 4))
    }
    controller.abort()
    await packing
    assert.ok(sawTemporary, '取消前观察到真实临时包')
    assert.deepEqual(await zipArtifacts(), originalArchives, '取消不留半包或成品')
    await unlink(big.attachment_path)
    const missingLarge = await rig.api('/zip', { caseId, documentIds: [{ id: big.id, revision: 1 }, { id: other.id, revision: 1 }],
      mode: 'partial', requestIndex: 'missing-large-source' })
    assert.equal(missingLarge.manifest.failed[0].document_id, big.id)
    assert.equal(missingLarge.manifest.included[0].document_id, other.id)
  } finally {
    if (nativeHttp) { nativeHttp.closeAllConnections(); await new Promise(resolve => nativeHttp.close(resolve)) }
    await rig.close()
  }
})

section('P11-W53','逐次批准的开发命令、独立浏览器与 viz 唯一运行器',async()=>{
  const {default:assert}=await import('node:assert/strict')
  const {createRequire}=await import('node:module')
  const {Socket}=await import('node:net')
  const {getGlobalDispatcher,setGlobalDispatcher,MockAgent}=createRequire(new URL('../shell-source/package.json',import.meta.url))('undici')
  const JSZip=createRequire(new URL('../runtime/package.json',import.meta.url))('jszip')
  const {readFileSync,writeFileSync,mkdirSync,existsSync,symlinkSync,unlinkSync,utimesSync,realpathSync}=await import('node:fs')
  const {join,delimiter}=await import('node:path')
  const {randomUUID}=await import('node:crypto')
  const {setTimeout:wait}=await import('node:timers/promises')
  const connect=Socket.prototype.connect,original=globalThis.fetch,dispatcher=getGlobalDispatcher(),mock=new MockAgent()
  const old=new Map(['JUSCITE_SKILL_ROOTS','LOCAL_FAKE_SECRET','JUSCITE_OFFICE_PYTHON'].map(k=>[k,process.env[k]]))
  let rig,workspace,actor='owner',sandboxMode='danger-full-access'
  function guard(...args){
    const a=Array.isArray(args[0])?args[0][0]:args[0]
    if(!rig||a?.host!=='127.0.0.1'||String(a.port)!==new URL(rig.base).port)throw Error('L53 blocked')
    return connect.apply(this,args)
  }
  async function until(fn,ms=30000){
    const stop=Date.now()+ms
    while(!await fn()){if(Date.now()>stop)throw Error('L53 wait timeout '+String(fn).slice(0,100));await wait(30)}
  }
  try{
    mock.disableNetConnect();setGlobalDispatcher(mock);Socket.prototype.connect=guard
    globalThis.fetch=(url,init)=>{
      if(!rig||new URL(url.url||url).origin!==rig.base)throw Error('L53 blocked')
      return original(url,{...init,dispatcher,redirect:'error'})
    }
    assert.equal(getGlobalDispatcher(),mock)
    assert.throws(()=>globalThis.fetch('https://synthetic.invalid'),/blocked/)
    assert.throws(()=>guard({host:'192.0.2.1',port:1}),/blocked/)
    console.log('L53 pre-mount isolation verified')
    const {absorbRig}=await import('./absorb-rig.mjs')
    const {run,decodeOutput,killTree}=await import('../runtime/dist/tools/local-command.js')
    const {createPiToolCatalog}=await import('../runtime/dist/tools/pi-tool-catalog.js')
    const {toolPolicyFace}=await import('../runtime/dist/server/tool-allowlist.js')
    const {EventBus}=await import('../runtime/dist/server/events.js')
    const {ApprovalGate}=await import('../runtime/dist/server/approval-gate.js')
    const {resolveScript,changedFiles}=await import('../plugins/dsh-engine/viz/upstream/viz/run.js')
    const reply=(res,value)=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(value));return true}
    const frames=[]
    rig=await absorbRig({plugins:['viz'],domain:'viz',assertOutbound:host=>assert.equal(host,'127.0.0.1'),
      async extra(_req,res,url){
        if(url.pathname==='/v1/runtime/tool-updates'){
          const chunks=[]
          for await (const chunk of _req)chunks.push(chunk)
          frames.push(JSON.parse(Buffer.concat(chunks)))
          return reply(res,{ok:true})
        }
        if(url.pathname==='/v1/runtime/info')return reply(res,{sandboxMode})
        if(url.pathname.endsWith('/access/authorize'))return reply(res,{ok:true,authenticated:true,enabled:true,principalId:actor,localOwner:actor==='owner'})
        if(url.pathname.startsWith('/v1/threads/')){
          const id=url.pathname.split('/').at(-1)
          return reply(res,{id,workspace,turns:[{id:'turn-'+id,threadId:id,status:'running'}]})
        }
        return false
      }})
    workspace=join(rig.root,'中文 工作区')
    process.env.JUSCITE_SKILL_ROOTS=[join(rig.repo,'packaging/assets-src/skills'),old.get('JUSCITE_SKILL_ROOTS')].filter(Boolean).join(delimiter)
    mkdirSync(workspace)
    const threadId='synthetic',turnId='turn-'+threadId
    for(const id of [threadId,'second']){
      rig.store.createThread({id,title:id,status:'idle',mode:'agent',workspace})
      rig.store.createTurn({id:'turn-'+id,thread_id:id,status:'running'})
    }
    process.env.LOCAL_FAKE_SECRET='do-not-pass'
    const ctx={workspace,sandboxMode}
    const node=(src,...argv)=>[process.execPath,'--permission','-e',src,...argv]
    const gbk=await run({argv:node('process.stdout.write(Buffer.from([214,208,206,196]))')},ctx)
    assert.equal(gbk.exitCode,0)
    assert.equal(gbk.stdout,'中文')
    const literal='a "引号"| $中文'
    const utf=await run({argv:node("console.log(process.argv[1],process.env.LOCAL_FAKE_SECRET,process.stdin.read());process.exitCode=7",literal)},ctx)
    assert.ok(utf.stdout.includes(literal)&&utf.stdout.includes('undefined')&&!utf.stdout.includes('do-not-pass'))
    assert.equal(utf.exitCode,7)
    const tail=await run({argv:node("console.log('x'.repeat(50000)+'末尾')")},ctx)
    assert.ok(tail.truncated&&tail.stdout.endsWith('末尾\n')&&Buffer.byteLength(tail.stdout)<=32768)
    const outside=join(rig.root,'elsewhere')
    mkdirSync(outside)
    symlinkSync(outside,join(workspace,'jump'),'junction')
    for(const cwd of ['..','jump'])await assert.rejects(run({argv:node(''),cwd},ctx),/local_cwd_denied/)
    await assert.rejects(run({argv:node('')},{workspace}),/sandbox_unavailable/)
    assert.equal(await killTree({}),false)
    if(process.platform==='win32'){
      const cp=(await import('node:child_process')).default,{syncBuiltinESMExports:sync}=await import('node:module')
      const spawn=cp.spawn
      let single
      try{
        cp.spawn=(bin,args,opts)=>{
          if(bin.endsWith('taskkill.exe'))return spawn(process.execPath,['--permission','-e','process.exit(1)'],opts)
          const child=spawn(bin,args,opts)
          if(bin===process.execPath)single=child
          return child
        }
        sync()
        const result=await run({argv:node('setInterval(()=>{},1000)'),timeoutMs:300},ctx)
        assert.equal(result.processTree,'unknown')
        assert.ok(single)
        await until(()=>single.exitCode!==null||single.signalCode!==null,3000)
      }finally{cp.spawn=spawn;sync()}
    }
    assert.equal(toolPolicyFace('local_run','auto'),'approval-gate')
    assert.equal(toolPolicyFace('local_run','never'),'denied')
    const bus=new EventBus(rig.store),gate=new ApprovalGate(rig.store,bus,{timeoutMs:15000})
    rig.host.opts.gate=gate
    const catalog=createPiToolCatalog({gate,bus,store:rig.store,approvalPolicy:'auto',sandboxMode,officeFallback:{isEligible:()=>false},dshToolCatalogRecords:()=>[]})
    const turn=new AbortController()
    const target={threadId,turnId,workspace,mode:'agent',signal:turn.signal}
    const local=(await catalog.liveDirectory(target)).find(t=>t.name==='local_run')
    assert.ok(local)
    assert.ok(!(await catalog.liveDirectory({...target,discovery:{allows:()=>false,loadedOwners:new Set()}})).some(t=>t.name==='local_run'))
    async function decide(g,call,decision){
      await until(()=>g.pendingEntriesOfTurn(turnId).some(a=>a.callId===call))
      const entry=g.pendingEntriesOfTurn(turnId).find(a=>a.callId===call)
      assert.ok(entry.summary.includes(entry.toolName))
      assert.equal(g.decide(entry.id,decision),true)
    }
    gate.grantScope('local_run','session',threadId)
    const denied=local.execute('deny',{argv:node("console.log('not run')")})
    await decide(gate,'deny','deny')
    assert.equal((await denied).isError,true)
    const yes=local.execute('approve',{argv:node("console.log('approved')")})
    await decide(gate,'approve','allow')
    assert.match((await yes).content,/approved/)
    assert.equal(frames.at(-1)?.callId,'approve')
    const alive=pid=>{try{process.kill(pid,0);return true}catch(e){if(e.code==='ESRCH')return false;throw e}}
    const tree=name=>[process.execPath,'--permission','--allow-child-process','--allow-fs-write=*','-e',
      "const c=require('child_process').spawn(process.execPath,['--permission','-e','setInterval(()=>{},1000)'],{windowsHide:true,stdio:'ignore'});require('fs').writeFileSync(process.argv[1],String(c.pid));setInterval(()=>{},1000)",name]
    const timeout=await run({argv:tree('timeout.pid'),timeoutMs:1600},ctx)
    assert.equal(timeout.reason,'timeout')
    assert.equal(timeout.processTree,'terminated')
    await until(()=>!alive(+readFileSync(join(workspace,'timeout.pid'))))
    const cancelled=local.execute('cancel',{argv:tree('cancel.pid')},new AbortController().signal)
    await decide(gate,'cancel','allow')
    await until(()=>existsSync(join(workspace,'cancel.pid')))
    turn.abort()
    assert.equal((await cancelled).isError,true)
    await until(()=>!alive(+readFileSync(join(workspace,'cancel.pid'))))
    console.log('L53 local command approvals, decoding, timeout and cancellation passed')
    const webOrigin=rig.base
    const build=createRequire(new URL('../shell-source/package.json',import.meta.url))('esbuild')
    const body=build.buildSync({stdin:{contents:
      "import React from 'react';import {createRoot} from 'react-dom/client';const e=React.createElement;"+
      "function App(){const [v,set]=React.useState('');return e('section',null,e('input',{id:'react',value:v,onChange:x=>set(x.target.value)}),e('p',null,'受控值'+v))}"+
      "createRoot(document.querySelector('#app')).render(e(App))",resolveDir:join(rig.repo,'shell-source')},
      write:false,bundle:true,minify:true,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text
    const page='<!doctype html><meta charset="utf-8"><div id="app"></div><button id="toggle" onclick="this.parentNode.insertBefore(document.querySelector(\'#later\'),this)">重排</button>'+
      '<button id="later" onclick="this.innerText=\'误点\'">后项</button><select id="box" aria-label="box" onchange="document.querySelector(\'#result\').textContent=this.value"><option>A</option><option>B</option></select><output id="result"></output>'+
      '<input type="password" value="must-hide"><input type="hidden" value="private-credential"><button>提交</button>'+
      '<iframe src="/frame"></iframe><div>'+('中文'.repeat(6100))+'</div>'+Array.from({length:214},(_,i)=>'<button>'+i+'</button>').join('')+
      '<div style="height:1500px"></div><script>'+body+'</script>'
    const browserNetwork={fetch:async(url,{method})=>{
      assert.equal(new URL(url).origin,webOrigin)
      assert.equal(method,'GET')
      const p=new URL(url).pathname
      const fixture=p==='/seed'?'<script>localStorage.setItem("synthetic","grant-A")</script>':
        p==='/restricted'?'<script>document.write(localStorage.getItem("synthetic")==="grant-A"?"fixture-authorized":"fixture-denied")</script>':
        p==='/frame'?'<button id="frame">frame</button>':page
      return new Response(fixture,{headers:{'content-type':'text/html; charset=utf-8'}})
    }}
    const mounted=await rig.host.mountPackage(join(rig.repo,'plugins/dsh-engine/workspace'),{config:{browserNetwork}})
    assert.equal(mounted[0].status,'started',JSON.stringify(mounted[0]))
    const controls=(action,id=threadId)=>rig.api('/browser',{threadId:id,action,backend:'cdp',persistent:true,origins:[webOrigin]},'workspace')
    let seq=0
    function tool(name,input,id=threadId){
      const module='juscite.bridge.juscite-'+(name.startsWith('viz_')?'viz':'workspace')
      const decl=rig.host.moduleHost().toolsOf(module).find(t=>t.name===name)
      assert.ok(decl)
      const callId='L53-'+(++seq)
      return decl.run(input,{threadId:id,workspace,turnId:'turn-'+id,callId,mode:'agent',signal:new AbortController().signal})
    }
    async function browser(action,input={},id=threadId){
      const returned=await tool('browser_action',{action,...input},id)
      return JSON.parse(returned.content[0].text)
    }
    async function act(action,input={}){
      const result=tool('browser_act',{action,...input})
      await decide(gate,'L53-'+seq,'allow')
      return JSON.parse((await result).content[0].text)
    }
    assert.equal((await tool('browser_status',{})).available,false)
    await controls('bind')
    assert.equal((await tool('browser_status',{})).available,false)
    await assert.rejects(browser('navigate',{url:'https://synthetic.invalid'}),/origin_denied/)
    const navigate=(path,id)=>browser('navigate',{url:webOrigin+path},id)
    await navigate('/demo')
    let shot
    await until(async()=>{shot=await browser('snapshot',{limit:2048});return shot.elements.some(e=>e.label==='react')})
    const ref=(shot,label)=>{
      const hit=shot.elements.find(e=>e.label===label)
      assert.ok(hit,label+':'+shot.elements.slice(0,7).map(e=>e.label))
      return hit.ref
    }
    assert.ok(shot.total>12000&&shot.truncated&&shot.elements.length>200)
    let text=shot.text,cursor=shot.next
    while(cursor!==null){
      const next=await browser('snapshot',{offset:cursor,limit:2048})
      assert.equal(next.offset,cursor)
      cursor=next.next;text+=next.text
    }
    assert.equal(text.length,shot.total)
    assert.doesNotMatch(text+JSON.stringify(shot),/must-hide|private-credential/)
    const frame=shot.frames.find(f=>f.frameId!==shot.top)
    assert.ok(frame)
    await assert.rejects(act('click',{ref:ref(shot,'后项'),frameId:frame.frameId}),/stale/)
    await assert.rejects(act('click',{ref:ref(shot,'提交')}),/manual_required/)
    await act('type',{ref:ref(shot,'react'),value:'合成测试'})
    await act('select',{ref:ref(shot,'box'),value:'B'})
    await act('key',{value:'ArrowLeft'})
    await assert.rejects(act('key',{value:'NotAKey'}),/key_unknown/)
    assert.ok((await act('scroll',{value:'240'})).scrollY>0)
    const after=await browser('snapshot')
    assert.match(after.text,/受控值合成测试/)
    assert.match(after.text,/B/)
    await act('click',{ref:ref(after,'重排')})
    await assert.rejects(act('click',{ref:ref(after,'后项')}),/stale/)
    assert.doesNotMatch((await browser('snapshot')).text,/误点/)
    await navigate('/seed')
    await assert.rejects(act('click',{ref:ref(after,'后项')}),/stale/)
    await act('back');assert.match((await browser('snapshot')).text,/后项/)
    await controls('release')
    await assert.rejects(browser('snapshot'),/not_bound/)
    await controls('bind')
    await navigate('/restricted')
    assert.match((await browser('snapshot')).text,/fixture-authorized/)
    await controls('release')
    await controls('bind','second')
    await navigate('/restricted','second')
    assert.match((await browser('snapshot',{},'second')).text,/fixture-denied/)
    await controls('release','second')
    console.log('L53 CDP restricted page, session isolation, React, navigation, stale references and pagination passed')
    const {registerBrowserTool}=await import('../plugins/dsh-engine/workspace/browser.js')
    const tools=new Map(),cleanup=[]
    let bind
    registerBrowserTool({effect:fn=>cleanup.push(fn()),connection:{requestHeaders:()=>({}),assertOutbound:host=>assert.equal(host,'127.0.0.1')},
      tools:{register:decl=>tools.set(decl.name,decl)}},{dataDir:join(rig.root,'identity'),apiRoute:(_,__,fn)=>{bind=fn},
      access:{authorizeRequest:async()=>({ok:true,authenticated:true,principalId:actor})},
      team:{config:()=>null},defineTool:d=>d,json:v=>v,network:browserNetwork})
    const manage=action=>bind(new Request(rig.base+'/browser',{method:'POST',body:JSON.stringify({threadId,action,persistent:true,origins:[webOrigin]})}))
    const runPage=async(action,path='')=>JSON.parse((await tools.get('browser_action').execute({action,url:webOrigin+path},
      {threadId,turnId,signal:new AbortController().signal})).content[0].text)
    try{
      await manage('bind')
      await runPage('navigate','/seed')
      actor='another'
      await assert.rejects(runPage('snapshot'),/not_bound/)
      await manage('bind')
      await runPage('navigate','/restricted')
      assert.match((await runPage('snapshot')).text,/fixture-denied/)
      await manage('release')
      actor='owner'
      await manage('release')
    }finally{for(const close of cleanup)await close()}
    const selected='viz-legal-chart-master'
    const api=(path,body)=>rig.api('/viz/'+path,body)
    for(const skill of (await import('../plugins/dsh-engine/viz/upstream/viz/env.js')).skills){
      if(skill!=='viz-legal-courseware-master')assert.ok(existsSync(resolveScript(skill).file))
    }
    const post=b=>rig.request('/viz/start',{threadId,skill:selected,confirmed:true,args:[],...b})
    const begin=async(skill,script,args,more={})=>{
      const value=await api('start',{threadId,confirmed:true,skill,script:'scripts/'+script,args,...more})
      assert.ok(value.runId)
      return value.runId
    }
    const status=id=>api('status?'+new URLSearchParams({threadId,runId:id}))
    const finish=async id=>{
      let job
      await until(async()=>{job=await status(id);return job.status!=='running'},180000)
      return job
    }
    const download=async(id,name)=>{
      const params=new URLSearchParams({threadId,runId:id,name})
      const res=await fetch(rig.base+'/v1/dsh/plugin-api/api/juscite-viz/viz/artifact?'+params)
      assert.equal(res.status,200,name)
      const bytes=Buffer.from(await res.arrayBuffer())
      const json=await api('artifact?encoding=base64&'+params)
      assert.deepEqual(Buffer.from(json.contentBase64,'base64'),bytes)
      return bytes
    }
    assert.equal((await post({confirmed:false})).status,403)
    assert.equal((await post({cwd:'..'})).status,403)
    assert.equal((await post({args:['../escape']})).status,400)
    assert.match((await post({skill:'viz-legal-courseware-master'})).body.message,/not_installed/)
    assert.equal((await post({skill:'viz-guide'})).status,403)
    for(const script of ['../scripts/make.py','scripts/../../viz-chronicle-master/scripts/build_brief.py','scripts/build.js'])
      assert.throws(()=>resolveScript(selected,script),/denied/)
    sandboxMode='workspace-write'
    assert.equal((await post({})).status,403)
    sandboxMode='danger-full-access'
    const doc=new JSZip()
    const word='http://schemas.openxmlformats.org/wordprocessingml/2006/main'
    doc.file('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    const rel=(name,type)=>'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="'+name+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/'+type+'"/></Relationships>'
    doc.file('_rels/.rels',rel('word/document.xml','officeDocument'))
    doc.file('word/_rels/document.xml.rels',rel('styles.xml','styles'))
    doc.file('word/document.xml','<w:document xmlns:w="'+word+'"><w:body><w:p><w:r><w:rPr><w:rFonts w:ascii="Calibri"/></w:rPr><w:t>合成大事记</w:t></w:r></w:p></w:body></w:document>')
    doc.file('word/styles.xml','<w:styles xmlns:w="'+word+'"><w:docDefaults><w:rPrDefault/><w:pPrDefault/></w:docDefaults></w:styles>')
    writeFileSync(join(workspace,'输入.docx'),await doc.generateAsync({type:'nodebuffer'}))
    for(const [skill,script,args,names] of [
      [selected,'make.py',['@example:bar-filings.json','-o','图表'],['图表.svg','图表.pptx']],
      ['viz-trial-confrontation-master','build_matrix.py',['@example:matrix-input.json','矩阵.xlsx'],['矩阵.xlsx']],
      ['viz-fact-chronology-master','build_page.py',['@example:lending.base.json','-o','事实.html'],['事实.html']],
      ['viz-chronicle-master','postprocess_docx.py',['@material:输入.docx','输出.docx'],['输出.docx']]]){
      const id=await begin(skill,script,args)
      assert.equal((await post({runId:id})).status,409)
      const result=await finish(id)
      assert.equal(result.status,'done',JSON.stringify(result).slice(-800))
      assert.equal(result.exitCode,0)
      assert.equal(result.scanLimited,false)
      for(const name of names){
        assert.ok(result.files.includes(name))
        const bytes=await download(id,name)
        if(name.endsWith('.svg'))assert.match(bytes.toString(),/<svg/)
        else if(name.endsWith('.html'))assert.match(bytes.toString(),/<html/i)
        else{
          const zip=await JSZip.loadAsync(bytes,{checkCRC32:true})
          const entry={pptx:'ppt/presentation.xml',xlsx:'xl/workbook.xml',docx:'word/document.xml'}[name.split('.').at(-1)]
          assert.match(await zip.file(entry).async('string'),/</)
        }
      }
      assert.equal((await rig.request('/viz/status?threadId=second&runId='+id)).status,404)
      actor='another'
      assert.equal((await rig.request('/viz/status?threadId='+threadId+'&runId='+id)).status,403)
      actor='owner'
      console.log('L53 authenticated viz outputs',names)
    }

    const fixtures=join(rig.root,'fixtures'),skillDir=join(fixtures,selected),scripts=join(skillDir,'scripts')
    mkdirSync(skillDir,{recursive:true})
    writeFileSync(join(skillDir,'SKILL.md'),'synthetic')
    process.env.JUSCITE_SKILL_ROOTS=fixtures+delimiter+process.env.JUSCITE_SKILL_ROOTS
    writeFileSync(join(workspace,'test.py'),'raise AssertionError()')
    symlinkSync(workspace,scripts,'junction')
    assert.throws(()=>resolveScript(selected,'scripts/test.py'),/denied/)
    unlinkSync(scripts)
    mkdirSync(scripts)
    writeFileSync(join(scripts,'test.py'),[
      'import sys, os, subprocess, time',
      'from pathlib import Path',
      'arg=sys.argv[1]',
      'assert not os.getenv("LOCAL_FAKE_SECRET")',
      'print(arg,flush=True)',
      'Path("done.txt").write_text(arg,encoding="utf8")',
      'import base64',
      'Path("pixel.png").write_bytes(base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="))',
      'if arg=="missing": import missing_fixture_53',
      'if arg=="bad": sys.exit(7)',
      'if arg=="sleep":',
      '    child=subprocess.Popen([sys.executable,"-I","-c","import time;time.sleep(45)"],creationflags=subprocess.CREATE_NO_WINDOW)',
      '    Path("child.pid").write_text(str(child.pid))',
      '    time.sleep(45)'
    ].join('\n'))
    const params53={skill:selected,script:'scripts/test.py',args:[literal]}
    for(const timeoutSeconds of [4,1801])assert.equal((await post({...params53,timeoutSeconds})).status,400)
    const approved=tool('viz_run',params53)
    await decide(gate,'L53-'+seq,'allow')
    const answer=await approved
    assert.equal(answer.status,'done',JSON.stringify(answer))
    assert.equal(answer.stdoutTail.trim(),literal)
    const pixel=await download(answer.runId,'pixel.png')
    assert.equal(pixel.readUInt32BE(16),1)
    assert.equal(pixel.readUInt32BE(20),1)
    assert.deepEqual([...(await import('node:zlib')).inflateSync(pixel.subarray(41,52))],[1,0,255])
    assert.equal((await tool('viz_status',{runId:answer.runId})).status,'done')
    for(const arg of ['missing','bad']){
      const id=await begin(selected,'test.py',[arg]),result=await finish(id)
      assert.equal(result.status,'failed')
      assert.match(result.error,arg==='missing'?/dependency_missing/:/script_failed/)
      assert.equal((await download(id,'done.txt')).toString(),arg)
    }
    const check=join(workspace,'scan')
    mkdirSync(join(check,'a/b/c/d/e/f'),{recursive:true})
    writeFileSync(join(check,'old'),'old')
    utimesSync(join(check,'old'),1,1)
    assert.deepEqual(changedFiles(check,Date.now()).files,[])
    writeFileSync(join(check,'old'),'overwritten')
    writeFileSync(join(workspace,'unrelated.tmp'),'outside')
    assert.deepEqual(changedFiles(check,Date.now()).files,['old'])
    assert.equal(changedFiles(check,Date.now()).warning,'scan_limited')
    const fsBuiltin=(await import('node:fs')).default,{syncBuiltinESMExports}=await import('node:module')
    const open=fsBuiltin.opendirSync
    let entries=0
    try{
      fsBuiltin.opendirSync=dir=>dir===check?{readSync:()=>++entries<=20002?{name:'.hidden'}:null,closeSync:()=>{}}:open(dir)
      syncBuiltinESMExports()
      assert.equal(changedFiles(check,Date.now()).warning,'scan_limited')
      assert.equal(entries,20001)
    }finally{fsBuiltin.opendirSync=open;syncBuiltinESMExports()}
    const before=Date.now()
    for(let i=0;i<65;i++)writeFileSync(join(check,'x'+i),'')
    assert.equal(changedFiles(check,before).files.length,60)
    for(const method of ['timeout','cancel','dispose']){
      const id=await begin(selected,'test.py',['sleep'],{timeoutSeconds:method==='timeout'?5:30})
      const file=join(workspace,'viz-runs',id,'child.pid')
      await until(()=>existsSync(file)&&Number(readFileSync(file,'utf8'))>0,8000)
      const pid=Number(readFileSync(file,'utf8'))
      assert.ok(alive(pid))
      if(method==='dispose'){
        await rig.host.disposeAllAsync()
        assert.ok(!rig.host.connectionFetchResolve('/api/juscite-viz/viz/start'))
      }else{
        if(method==='cancel')await api('cancel',{threadId,runId:id})
        const record=await finish(id)
        assert.equal(record.error,method==='timeout'?'viz_timeout':'viz_cancelled')
        assert.equal(record.processTree,'terminated')
      }
      await until(()=>!alive(pid),4000)
    }
    console.log('L53 viz task scope, argv, failed artifacts, scan limits, process tree and release passed')


  }finally{
    try{await rig?.close()}
    finally{
      for(const [name,value] of old)if(value===undefined)delete process.env[name];else process.env[name]=value
      globalThis.fetch=original;Socket.prototype.connect=connect;setGlobalDispatcher(dispatcher);await mock.close()
      assert.equal(getGlobalDispatcher(),dispatcher)
      assert.equal(globalThis.fetch,original)
      assert.equal(Socket.prototype.connect,connect)
      console.log('L53 restored')
    }
  }
})

section('P11-W01','视频转写授权、恢复与单帧核查',async()=>{
  const {default:assert}=await import('node:assert/strict')
  const {createRequire}=await import('node:module')
  const {Socket}=await import('node:net')
  const {getGlobalDispatcher,setGlobalDispatcher,MockAgent}=createRequire(new URL('../shell-source/package.json',import.meta.url))('undici')
  const {readFileSync,writeFileSync,mkdirSync,statSync,existsSync,renameSync}=await import('node:fs')
  const {join}=await import('node:path')
  const connect=Socket.prototype.connect,fetchOld=globalThis.fetch,dispatcher=getGlobalDispatcher(),mock=new MockAgent()
  let rig,service
  const old=new Map(['JUSCITE_OFFICE_PYTHON'].map(k=>[k,process.env[k]]))
  function guard(...args){
    const a=Array.isArray(args[0])?args[0][0]:args[0]
    if(!rig||a?.host!=='127.0.0.1'||String(a.port)!==new URL(rig.base).port)throw Error('V01 blocked')
    return connect.apply(this,args)
  }
  try{
    mock.disableNetConnect()
    setGlobalDispatcher(mock)
    Socket.prototype.connect=guard
    globalThis.fetch=(url,init)=>{
      if(!rig||new URL(url.url||url).origin!==rig.base)throw Error('V01 blocked')
      return fetchOld(url,{...init,dispatcher,redirect:'error'})
    }
    assert.equal(getGlobalDispatcher(),mock)
    assert.throws(()=>globalThis.fetch('https://synthetic.invalid'),/blocked/)
    assert.throws(()=>guard({host:'192.0.2.1',port:1}),/blocked/)
    console.log('V01 pre-mount isolated')
    const {absorbRig}=await import('./absorb-rig.mjs')
    const {registerVideo,VIDEO_PREFIX}=await import('../plugins/dsh-engine/workspace/video.js')
    const {withVideoContext}=await import('../plugins/dsh-engine/workspace/video/context.js')
    const {transcriptionService}=await import('../plugins/dsh-engine/workspace/video/adapters.js')
    const {setTimeout:pause}=await import('node:timers/promises')
    const {readdirSync,copyFileSync}=await import('node:fs')
    const {execFileSync}=await import('node:child_process')
    const values=new Map(),token='abc-test-alone-synthetic'
    let reads=0,allow=true,mode='good',uploads=0,submitted=0,polls=0,xf=0
    const keychain={set:(k,v)=>values.set(k,v),get:k=>{reads++;return values.get(k)},delete:k=>values.delete(k),has:k=>values.has(k)}
    const post=[],visited=[]
    rig=await absorbRig({plugins:['workspace'],domain:'workspace',keychain,
      assertOutbound(){throw Error('V01 outside guard')},
      async extra(req,res,url){
        if(!url.pathname.startsWith('/v01/'))return false
        const rows=[]
        for await(const part of req)rows.push(part)
        const path=url.pathname.slice(4),body=Buffer.concat(rows)
        const send=value=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));return true}
        if(path.endsWith('/uploads'))return send({data:{upload_host:'https://oss.aliyuncs.com/mock',upload_dir:'test',policy:'policy',signature:'signature',oss_access_key_id:'oss-key'}})
        if(path==='/mock'){uploads++;return send({size:body.length})}
        if(path.endsWith('/transcription')){
          post.push(JSON.parse(body));submitted++
          if(mode==='timeout'||mode==='cancel')return true
          return send({output:{task_id:'task-'+submitted}})
        }
        if(path.includes('/tasks/')){
          polls++
          if(mode==='poll-timeout')return true
          if(mode==='middle'&&path.endsWith('-2'))return send({output:{task_status:'FAILED'}})
          return send({output:{task_status:'SUCCEEDED',results:[{transcription_url:'https://oss.aliyuncs.com/transcript'}]}})
        }
        if(path==='/transcript')return send({transcripts:[{text:'合成',sentences:[{text:mode==='echo'?token:'合成',begin_time:0,end_time:300,speaker_id:1}]}]})
        if(path.endsWith('/upload')){xf++;return send({code:'000000',content:{orderId:'xf-synthetic'}})}
        if(path.endsWith('/getResult'))return send({code:'000000',content:{orderInfo:{orderId:'xf-synthetic',status:4},orderResult:JSON.stringify({lattice:[{json_1best:JSON.stringify({st:{bg:'0',ed:'400',rt:[{ws:[{cw:[{w:'合成'}]}]}]}})}]})}})
        res.statusCode=400;return send({})
      }})
    const api=(p,b)=>rig.api('/video/'+p,b),request=(p,b)=>rig.request('/video/'+p,b)
    const ali='aliyun-funasr',xun='xfyun-lfasr'
    assert.equal((await request('credentials',{provider:ali,key:'wrong',value:token})).status,400)
    await api('credentials',{provider:ali,key:'apiKey',value:token})
    const before=reads
    assert.deepEqual(await api('credentials/status'),{ok:true,[ali]:true,[xun]:false})
    assert.equal(reads,before)
    assert.equal((await request('credentials/probe',{provider:ali})).status,403)
    const routes=new Map()
    const fetchExternal=async(url,init)=>{
      const target=new URL(url)
      assert.ok(['raasr.xfyun.cn','dashscope.aliyuncs.com','oss.aliyuncs.com'].includes(target.hostname))
      visited.push(target.pathname)
      return fetch(rig.base+'/v01'+target.pathname,init)
    }
    const dataDir=join(rig.root,'synthetic')
    const options={dataDir,access:{authorizeRequest:async()=>({ok:allow,authenticated:true,localOwner:true})},
      authorizeExternal:async()=>{if(!allow)throw Error('denied')},fetchExternal,video:{asrRequestTimeoutMs:1300}}
    service=registerVideo({keychain,effect(fn){fn()},connection:{fetch:{register(route){routes.set(route.path,route)}}}},options)
    async function call(path,value,method='POST',status=200){
      const route=routes.get(VIDEO_PREFIX+path)
      assert.ok(route.methods.includes(method))
      const response=await route.fetch(new Request('http://127.0.0.1'+VIDEO_PREFIX+path,{method,body:JSON.stringify(value)}))
      const result=await response.json()
      assert.equal(response.status,status,JSON.stringify(result))
      assert.ok(!JSON.stringify(result).includes(token.slice(0,8)))
      return result
    }
    allow=false;await call('credentials/clear',{provider:ali},'POST',403);allow=true
    await call('credentials',{provider:ali,key:'apiKey',value:token})
    assert.equal((await call('credentials/probe',{provider:ali,allowExternal:true})).credentialVerified,true)
    for(const key of ['appId','apiSecret'])await call('credentials',{provider:xun,key,value:'unit-'+key+'-only'})
    assert.equal((await call('credentials/probe',{provider:xun,allowExternal:true})).reachable,null)
    const {version}=await call('transcription/setProvider',{provider:ali})
    const wav=join(dataDir,'clip.wav')
    const audio=Buffer.alloc(32000*602+44)
    audio.write('RIFF');audio.writeUInt32LE(audio.length-8,4);audio.write('WAVEfmt ',8);audio.writeUInt32LE(16,16)
    audio.writeUInt16LE(1,20);audio.writeUInt16LE(1,22);audio.writeUInt32LE(16000,24);audio.writeUInt32LE(32000,28)
    audio.writeUInt16LE(2,32);audio.writeUInt16LE(16,34);audio.write('data',36);audio.writeUInt32LE(audio.length-44,40)
    audio[44]=1;audio[44+9600000]=2
    writeFileSync(wav,audio)
    let snapshot
    const runParts=()=>withVideoContext({...options,config:options.video,asrProvider:ali,version,isVideo:true,allowExternal:true,
      credentials:{apiKey:token},onAudioProgress(segments,gaps){snapshot=structuredClone({segments,gaps})}},
      ()=>transcriptionService.transcribeForChat({fileName:'clip.wav',filePath:wav,fileSizeBytes:audio.length,durationMs:602000,signal:new AbortController().signal}))
    mode='middle'
    const first=await runParts()
    assert.equal(first.status,'done',JSON.stringify({first,snapshot,visited}))
    assert.deepEqual(snapshot.segments.map(s=>s.startMs),[0,600000])
    assert.equal(snapshot.gaps[0].startMs,300000)
    assert.equal(submitted,3);assert.equal(uploads,3)
    assert.ok(post.every(p=>p.parameters.diarization_enabled===true&&p.parameters.special_word_filter.system_default_filter===false))
    mode='good'
    assert.deepEqual((await runParts()).result.segments.map(s=>s.startMs),[0,300000,600000])
    assert.equal(submitted,3)
    assert.equal((await runParts()).fromCache,true)
    console.log('V01 partial, retry, cache OK')
    const waitFor=async(predicate,limit=120000)=>{
      const start=Date.now()
      while(!predicate()){
        if(Date.now()-start>limit)throw Error('V01 synthetic wait timeout')
        await pause(35)
      }
    }
    const settle=async id=>{
      await waitFor(()=>!['pending','running'].includes(service.status(id).job.status))
      return service.status(id).job
    }
    const startAudio=async(asrProvider,filePath,opts={})=>(await call('start',{kind:'audio',asrProvider,filePath,allowExternal:true,...opts})).job.id
    const clip=join(dataDir,'short.wav')
    function distinct(n){
      const b=Buffer.from(audio.subarray(0,32044))
      b.writeUInt32LE(b.length-8,4);b.writeUInt32LE(32000,40);b[44]=n
      writeFileSync(clip,b)
    }
    distinct(8)
    assert.equal((await call('start',{kind:'audio',filePath:clip,asrProvider:ali},'POST',403)).error,'video_external_not_authorized')
    mode='timeout'
    const stuck=await startAudio(ali,clip)
    assert.equal((await call('start',{kind:'audio',filePath:clip},'POST',409)).error,'video_worker_busy')
    assert.equal((await settle(stuck)).error,'video_asr_timeout')
    const billed=submitted
    await call('retry',{id:stuck})
    assert.equal((await settle(stuck)).error,'video_asr_submission_unknown')
    assert.equal(submitted,billed)
    distinct(9);mode='poll-timeout'
    const delayed=await startAudio(ali,clip)
    assert.equal((await settle(delayed)).error,'video_asr_timeout')
    mode='good'
    await call('retry',{id:delayed})
    assert.equal((await settle(delayed)).status,'completed')
    assert.equal(submitted,billed+1)
    distinct(10);mode='cancel'
    const cancel=await startAudio(ali,clip)
    await waitFor(()=>submitted===billed+2)
    assert.equal((await call('cancel',{id:cancel})).job.status,'cancelled')
    assert.equal(existsSync(join(dataDir,'video','jobs',cancel,'audio-progress.json')),false)
    await call('retry',{id:cancel})
    assert.equal((await settle(cancel)).error,'video_asr_submission_unknown')
    assert.equal(submitted,billed+2)
    mode='echo';distinct(11)
    assert.equal((await settle(await startAudio(ali,clip))).status,'failed')
    await call('transcription/setProvider',{provider:xun})
    mode='good'
    assert.equal((await settle(await startAudio(xun,clip))).status,'completed')
    assert.equal(xf,1)
    assert.equal((await call('credentials/probe',{provider:xun,allowExternal:true})).reachable,true)
    assert.equal((await call('credentials/clear',{provider:xun,key:'appId'}))[xun],false)
    assert.equal((await call('credentials/clear',{provider:ali}))[ali],false)
    const scan=()=>{
      for(const entry of readdirSync(join(dataDir,'video'),{recursive:true})){
        if(!/\.(json|md|order|log)$/.test(entry))continue
        const text=readFileSync(join(dataDir,'video',entry),'utf8')
        for(const secret of [token,'unit-appId-only','unit-apiSecret-only']){
          assert.ok(!text.includes(secret.slice(0,8)),entry)
          assert.ok(!text.includes(secret),entry)
        }
        if(entry.endsWith('job.json'))assert.ok(!text.includes('credentials'))
      }
    }
    scan()
    console.log('V01 timeouts cancellation busy xfyun clear leak OK')
    const {resolveVideoEnvironment}=await import('../plugins/dsh-engine/workspace/video/context.js')
    const {officeRuntime}=await import('../plugins/dsh-engine/workspace/intake-document.js')
    const {createCanvas}=await import('../plugins/dsh-engine/workspace/video/canvas.js')
    const {office,python}=officeRuntime(),env=resolveVideoEnvironment()
    assert.equal(env.asr.status,'available')
    const ff=(...args)=>execFileSync(env.ffmpegPath,['-hide_banner','-loglevel','error','-y',...args],{windowsHide:true,stdio:'pipe'})
    const left=join(dataDir,'left.wav'),right=join(dataDir,'right.wav'),stereo=join(dataDir,'two-speakers.wav')
    execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; "+
      "$s.SetOutputToWaveFile($env:V01_A);$s.Speak('The synthetic meeting starts on Friday. The room is ready.');"+
      "$s.SetOutputToWaveFile($env:V01_B);$s.Rate=-2;$s.Speak('I confirm the time is nine o clock. This is a test.');$s.Dispose()"],
      {windowsHide:true,stdio:'pipe',env:{...process.env,V01_A:left,V01_B:right}})
    ff('-i',left,'-i',right,'-filter_complex','[0:a]aresample=16000,apad=whole_dur=300[a];[1:a]aresample=16000,adelay=30000,apad=whole_dur=300[b];[a][b]join=inputs=2:channel_layout=stereo:map=0.0-FL|1.0-FR','-t','300','-c:a','pcm_s16le',stereo)
    const local='local-whisper'
    await call('transcription/setProvider',{provider:local})
    const beforeLocal=visited.length
    assert.equal((await call('start',{kind:'audio',asrProvider:local,filePath:clip,stereoSpeakers:true},'POST',400)).error,'video_stereo_invalid')
    const dual=await startAudio(local,stereo,{stereoSpeakers:true,allowExternal:false})
    const complete=await settle(dual)
    assert.equal(complete.status,'completed',JSON.stringify(complete))
    const read=(id,key)=>JSON.parse(readFileSync(service.artifact(id,key).path,'utf8'))
    const body=read(dual,'digest')
    assert.deepEqual([...new Set(body.audio.segments.map(x=>x.speaker))],['A（左声道）','B（右声道）'])
    assert.match(body.archiveMarkdown,/说话人 A/)
    assert.match(body.archiveMarkdown,/说话人 B/)
    const stamp=statSync(service.artifact(dual,'digest').path).mtimeMs
    const {job:again}=await call('retry',{id:dual})
    assert.equal(again.attempts.length,1)
    assert.equal(statSync(service.artifact(dual,'digest').path).mtimeMs,stamp)
    assert.equal(visited.length,beforeLocal)
    console.log('V01 300 seconds stereo transcription channel cues, repeat no inference OK')
    const canvas=createCanvas(800,480),draw=canvas.getContext('2d')
    draw.fillStyle='#fff';draw.fillRect(0,0,800,480);draw.fillStyle='#111';draw.font='bold 35px "Microsoft YaHei"'
    draw.fillText('合成视频会议测试',50,90);draw.fillText('2026年12月06日 09:00',50,160)
    const png=join(dataDir,'frame.png'),jpeg=join(dataDir,'frame.jpg'),source=join(dataDir,'video.mp4')
    writeFileSync(png,canvas.toBuffer('image/png'))
    ff('-i',png,'-frames:v','1',jpeg)
    ff('-loop','1','-i',png,'-i',left,'-t','3','-r','10','-c:v','mpeg4','-q:v','3','-c:a','aac',source)
    await call('credentials',{provider:ali,key:'apiKey',value:token})
    await call('transcription/setProvider',{provider:ali})
    assert.equal((await call('start',{filePath:source,asrProvider:ali,version,allowExternal:true},'POST',409)).error,'media_configuration')
    const rotated=await call('transcription/status',undefined,'GET')
    await call('transcription/saveCredential',{provider:ali,apiKey:token})
    assert.equal((await call('start',{filePath:source,asrProvider:ali,version:rotated.version,allowExternal:true},'POST',409)).error,'media_configuration')
    mode='timeout'
    const videoId=(await call('start',{filePath:source,asrProvider:ali,allowExternal:true})).job.id
    const task=await settle(videoId)
    assert.equal(task.status,'partial',JSON.stringify(task))
    assert.equal(task.error,'video_asr_timeout',JSON.stringify(task))
    assert.equal(task.counts.ocrFailures,0)
    assert.ok(read(videoId,'digest').ledger.gaps.some(g=>g.reason==='video_asr_timeout'))
    const representative=read(videoId,'candidates').candidates.find(c=>c.kind!=='audio_text')
    const frame={id:videoId,timeMs:representative.source.representativeTimeMs,engine:'general'}
    await call('detect',{...frame,timeMs:1},'POST',400)
    await call('detect',{...frame,engine:'unknown'},'POST',400)
    const envResult=await api('environment')
    assert.equal(envResult.forensics.status,'configured')
    for(const engine of ['general','community','community']){
      const score=await call('detect',{...frame,engine})
      assert.equal(score.status,'completed',JSON.stringify(score))
      assert.ok(score.synthetic_score>=0&&score.synthetic_score<=1)
      assert.equal(score.score_calibrated,false)
      assert.equal(score.interpretation,'uncalibrated_model_score_not_authenticity_probability')
      assert.ok(score.model&&score.version&&score.band&&score.sampling&&score.unanalysed)
    }
    const detector=join(rig.repo,'plugins/dsh-engine/workspace/video/forensics')
    const modelDir=join(office,'forensics','aigc'),isolated=join(dataDir,'missing','office-runtime','forensics','aigc')
    mkdirSync(isolated,{recursive:true})
    const checked=execFileSync(python,['-I','-B','-X','utf8','-c',[
      'import sys,json,base64,shutil','from pathlib import Path',
      'sys.path[:0]=[sys.argv[1],sys.argv[2],sys.argv[3]]',
      'from detector import detect_frame',
      'root,target=map(Path,sys.argv[4:6])',
      'cache={}',
      'for p in sys.argv[6:]:',
      '    request=dict(engine="community",image_base64=base64.b64encode(Path(p).read_bytes()))',
      '    assert detect_frame(root,request,cache)["score_calibrated"] is False',
      '    assert len(cache)==1',
      'path=target/"manifest.json"',
      'path.write_bytes((root/path.name).read_bytes()+b" ")',
      'def reject():',
      '    try: detect_frame(target,request,cache)',
      '    except ValueError as e: assert str(e)=="model_digest_mismatch"',
      '    else: raise AssertionError("accepted altered weights")',
      'reject()',
      'shutil.copyfile(root/path.name,path)',
      'folder=target/"community"; folder.mkdir()',
      'for name in ["preprocessor_config.json","config.json"]:shutil.copyfile(root/folder.name/name,folder/name)',
      'for i in range(3):(folder/("model.onnx.0"+str(i))).write_bytes(b"x")',
      'reject()',
      'import io,runpy,contextlib',
      'sys.stdin=io.StringIO(json.dumps(dict(id=1,engine="community",image_base64=request["image_base64"].decode()))+"\\n")',
      'sys.executable=str(target.parents[1]/"python"/"python.exe")',
      'sys.argv=[str(Path(sys.argv[1]).parent/"video-worker.py"),"detect-frame"]',
      'stream=io.StringIO()',
      'try:',
      '    with contextlib.redirect_stdout(stream):runpy.run_path(sys.argv[0],run_name="__main__")',
      'except SystemExit as e: assert e.code==0',
      'result=json.loads(stream.getvalue())["result"]',
      'assert result==dict(status="unavailable",reason="AI 检测权重完整性校验失败")',
      'print("ok")'
    ].join('\n'),detector,join(office,'forensics'),join(rig.repo,'packaging/out/app-dir/resources/watermark/py311-site'),modelDir,isolated,png,jpeg],
      {windowsHide:true,stdio:'pipe',encoding:'utf8'})
    assert.equal(checked.trim(),'ok')
    const fakePython=join(dataDir,'missing','office-runtime','python','python.exe')
    mkdirSync(join(dataDir,'missing','office-runtime','python'),{recursive:true})
    copyFileSync(python,fakePython)
    process.env.JUSCITE_OFFICE_PYTHON=fakePython
    assert.deepEqual(service.environment().forensics.engines,{general:false,community:true})
    renameSync(isolated,isolated+'-removed')
    assert.equal(service.environment().forensics.status,'not_configured')
    const unavailable=await call('detect',frame)
    assert.equal(unavailable.status,'unavailable')
    assert.ok(!Object.hasOwn(unavailable,'synthetic_score'))
    process.env.JUSCITE_OFFICE_PYTHON=python
    scan()
    console.log('V01 synthetic video real extraction, timeout, gap, frames, tamper, missing OK')
    const {spawn}=await import('node:child_process')
    const {once}=await import('node:events')
    const {createVideoService}=await import('../plugins/dsh-engine/workspace/video.js')
    const crashDir=join(rig.root,'recovery')
    const crash=spawn(process.execPath,['--input-type=module','-e',[
      "import {Socket} from 'node:net';import assert from 'node:assert/strict'",
      "Socket.prototype.connect=globalThis.fetch=()=>{throw Error('offline')}",
      "assert.throws(()=>fetch('https://synthetic.invalid'),/offline/);assert.throws(()=>new Socket().connect(),/offline/)",
      "const {createVideoService}=await import("+JSON.stringify(new URL('../plugins/dsh-engine/workspace/video.js',import.meta.url).href)+")",
      "const svc=createVideoService({dataDir:process.argv[1],authorizeExternal:async()=>true,",
      "media:{snapshot:async()=>({version:'synthetic',credentials:{appId:'test-user',apiSecret:'test-key'}})},",
      "async fetchExternal(url){",
      "if(new URL(url).pathname.endsWith('/upload'))return Response.json({code:'000000',content:{orderId:'xf-synthetic'}})",
      "process.stdout.write('pending\\n');await new Promise(()=>{})}})",
      "setInterval(()=>{},1000)",
      "await svc.start({kind:'audio',filePath:process.argv[2],asrProvider:'xfyun-lfasr',allowExternal:true})"
    ].join('\n'),crashDir,clip],{windowsHide:true,stdio:['ignore','pipe','pipe']})
    const ended=once(crash,'close')
    let ready='',errors=''
    crash.stdout.on('data',b=>ready+=b)
    crash.stderr.on('data',b=>errors+=b)
    try{
      await waitFor(()=>ready.includes('pending')||crash.exitCode!==null,20000)
      assert.ok(ready.includes('pending'),errors.slice(-240))
    }finally{if(crash.exitCode===null)crash.kill();await ended}
    const recovered=createVideoService({...options,dataDir:crashDir,media:{snapshot:async()=>({version:'synthetic',credentials:{appId:'test-user',apiSecret:'test-key'}})}})
    try{
      const [item]=recovered.list().jobs
      assert.equal(item.status,'interrupted')
      assert.equal(item.attempts[0].status,'interrupted')
      const count=xf
      await recovered.retry(item.id)
      await waitFor(()=>recovered.status(item.id).job.status!=='running')
      const final=recovered.status(item.id).job
      assert.equal(final.status,'completed',JSON.stringify(final))
      assert.equal(final.attempts.length,2)
      assert.equal(xf,count)
    }finally{await recovered.close()}
    await rig.reopen()
    assert.equal((await api('environment')).forensics.status,'configured')
    const interfaceCode=readFileSync(join(rig.repo,'plugins/dsh-engine/workspace/client/index.js'),'utf8')
    assert.ok(interfaceCode.includes('workspace-video'))
    assert.ok(!interfaceCode.includes(token))
    console.log('V01 interrupted process, recovered same order without second upload OK')

  }finally{
    try{await service?.close(); await rig?.close()}
    finally{
      for(const [name,value] of old)if(value===undefined)delete process.env[name];else process.env[name]=value
      globalThis.fetch=fetchOld;Socket.prototype.connect=connect;setGlobalDispatcher(dispatcher);await mock.close()
      assert.equal(getGlobalDispatcher(),dispatcher)
      assert.equal(globalThis.fetch,fetchOld)
      assert.equal(Socket.prototype.connect,connect)
      console.log('V01 restored')
    }
  }
})
