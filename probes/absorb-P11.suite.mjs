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

section('P11-W02','PDF 受控派生、表单、叠印与合卷',async()=>{
 const {absorbRig}=await import('./absorb-rig.mjs')
 const {default:assert}=await import('node:assert/strict')
 const {createHash,randomUUID}=await import('node:crypto')
 const {spawnSync}=await import('node:child_process')
 const {readFileSync,writeFileSync,existsSync}=await import('node:fs')
 const {join}=await import('node:path')
 const {setTimeout:wait}=await import('node:timers/promises')
 const {watermarkPages}=await import('../plugins/dsh-engine/docs/pdf.js')
 const {officeRuntime}=await import('../plugins/dsh-engine/workspace/intake-document.js')
 const digest=b=>createHash('sha256').update(b).digest('hex')
 let root,picture,att
 const rig=await absorbRig({plugins:['cases','docs','workspace'],domain:'docs',extra(req,res,url){
   if(url.pathname==='/v1/threads/assembly'){
     res.end(JSON.stringify({id:'assembly',workspace:root}));return true
   }
   if(att&&url.pathname==='/v1/attachments/'+att.id+'/content'&&url.searchParams.get('thread_id')==='assembly'){
     res.end(JSON.stringify({attachment:att,dataBase64:picture}));return true
   }
   return false
 }})
 try{
   root=rig.root
   const repo=process.env.JUSCITE_BUILD_REPO||rig.repo
   const scripts=join(repo,'packaging/assets-src/skills/legal_document_formatting/scripts')
   const py=officeRuntime().python
   const python=src=>{
     const result=spawnSync(py,['-I','-B','-X','utf8','-c','import sys,os,io,json\nfrom pathlib import Path\nfrom pypdf import PdfReader,PdfWriter\nos.chdir(sys.argv[1])\n'+src,root,scripts],
       {windowsHide:true,encoding:'utf8',timeout:60000})
     assert.equal(result.status,0,result.stderr+result.stdout.slice(-300));return result.stdout
   }
   python(`from PIL import Image, ImageDraw
from reportlab.pdfgen.canvas import Canvas
from pypdf.generic import NameObject as N, DictionaryObject as D, NumberObject as Num, TextStringObject as T, RectangleObject
from docx import Document
for i in range(5):
 im=Image.new("RGB",(360,270),"white")
 ImageDraw.Draw(im).rectangle((20,20,290,180),fill=(120,40,i*30))
 im.save("image%d.png"%i)
for name,total in [("short",2),("book",30),("stamp",1)]:
 c=Canvas(name+".pdf")
 for j in range(total):
  c.drawString(65,620,name+" "+str(j+1))
  if name=="book" and j in (0,4):
   c.bookmarkPage("d"+str(j));c.addOutlineEntry("o"+str(j),"d"+str(j),level=int(j>0))
  if j==0 and name!="stamp":c.linkURL("https://example.invalid/",(20,20,220,42))
  if name=="book" and j==1:c.setPageSize((480,720))
  c.showPage()
 c.save()
for name,secret in [("secret","fixture-secret"),("empty","")]:
 w=PdfWriter(clone_from=PdfReader("short.pdf"));w.encrypt(secret,algorithm="AES-256");w.write(name+".pdf")
c=Canvas("form.pdf")
c.drawString(10,790,"ORIGINAL")
c.linkURL("https://example.invalid/",(10,750,100,760))
form=c.acroForm
form.textfield(name="initial",value="abc",x=20,y=650,fontSize=11)
form.textfield(name="empty",fieldFlags="multiline",x=20,y=520,width=275,height=80,fontSize=12)
form.checkbox(name="checked",x=30,y=465)
form.choice(name="select",value="A",options=["A","B"],x=30,y=410)
form.radio(name="pick",value="Left",selected=True,x=30,y=345)
form.radio(name="pick",value="Right",selected=False,x=85,y=345)
c.showPage();c.save()
w=PdfWriter(clone_from=PdfReader("form.pdf"))
sig=D({N("/FT"):N("/Sig"),N("/Type"):N("/Annot"),N("/Subtype"):N("/Widget"),N("/Rect"):RectangleObject([50,180,180,310]),N("/T"):T("seal"),N("/F"):Num(4)})
ref=w._add_object(sig);w.pages[0]["/Annots"].append(ref);w.root_object["/AcroForm"]["/Fields"].append(ref)
w.write("fillable.pdf")
sig[N("/V")]=D({N("/Type"):N("/Sig"),N("/Contents"):T("SYNTHETIC")})
w.write("signed.pdf")
for label in ("one","two"):
 doc=Document();doc.sections[0].header.paragraphs[0].text="Header "+label
 doc.add_paragraph("合成材料 "+label)
 doc.add_table(1,1).cell(0,0).text="Table "+label
 doc.save(label+".docx")
Path("bad.pdf").write_bytes(b"not a PDF")
c=Canvas("dense.pdf",pageCompression=0)
for k in range(42):
 for i in range(340):c.drawString(40,600,"Synthetic text repeated in a compressed PDF fixture")
 c.showPage()
c.save()
w=PdfWriter(clone_from=PdfReader("short.pdf"));w.add_attachment("random.dat",os.urandom(1200000));w.write("dense-random.pdf")`)
   const worker=(op,names,options={},ok=true)=>{
     const dest=join(root,randomUUID()+'.pdf')
     const args=['-I','-B','-X','utf8',join(scripts,'pdf_worker.py'),op,...names.flatMap(name=>['--input',join(root,name)])]
     if(op!=='inspect')args.push('--output',dest)
     const run=spawnSync(py,args,{input:JSON.stringify(options),encoding:'utf8',timeout:60000,windowsHide:true})
     assert.equal(run.status,ok?0:1,op+' '+run.stderr+' '+run.stdout.slice(0,170))
     const info=JSON.parse(run.stdout)
     assert.equal(info.ok,ok)
     if(op!=='inspect'&&ok)assert.ok(existsSync(dest))
     if(!ok)assert.ok(!existsSync(dest))
     return info
   }
   for(const [op,names,options] of [
     ['inspect',['book.pdf']],['decrypt',['secret.pdf'],{passwords:['fixture-secret']}],['compress',['dense.pdf']],
     ['images-to-pdf',['image0.png','image1.png']],['merge',['book.pdf','short.pdf']],
     ['overlay',['short.pdf'],{boxes:[{page:1,text:'合成标记',rect:[50,50,160,50]}]}]
   ]){
     worker(op,names,options)
     worker(op,['bad.pdf'],{},false)
   }
   const no=worker('decrypt',['secret.pdf'],{passwords:['wrong']},false)
   assert.equal(no.error.code,'PASSWORD_REQUIRED')
   python(`sys.path.insert(0,sys.argv[2])
import pdf_worker as pdf
from unittest.mock import patch
from argparse import Namespace
with patch.object(PdfWriter,"compress_identical_objects",side_effect=ValueError("simulated")):
 x=pdf.process_pdf(Namespace(input=["dense.pdf"],command="compress",output="fallback.pdf"),{})
 assert x["status"]=="failed_use_original" and Path("fallback.pdf").read_bytes()==Path("dense.pdf").read_bytes()
import legacy_office_worker as legacy,contextlib
Path('stub.doc').write_bytes(b"synthetic")
with patch.object(legacy,"candidates",return_value=[]), contextlib.redirect_stdout(io.StringIO()) as buf:
 try: legacy.cmd_convert(Namespace(input="stub.doc",output="unused.docx"))
 except SystemExit: pass
 assert json.loads(buf.getvalue())['status']=='unsupported' and not Path('unused.docx').exists()`)
   console.log('direct six worker operations, six invalid, failed compression fallback PASS')

   const raw=name=>readFileSync(join(root,name))
   const file=name=>({name,content:raw(name).toString('base64')})
   const keep=(name,r)=>writeFileSync(join(root,name),Buffer.from(r.content,'base64'))
   const tools=(op,files,options={})=>rig.api('/pdf-tools/'+op,{requestId:randomUUID(),files,options})
   const call=(op,data)=>rig.api('/pdf/'+op,{requestId:randomUUID(),...data})
   const rejected=async(op,data,code)=>{
     const r=await rig.request('/pdf/'+op,{requestId:randomUUID(),...data})
     assert.ok(r.status>=400,code);assert.match(JSON.stringify(r.body),new RegExp(code))
     assert.ok(!JSON.stringify(r.body).includes('fixture-secret'))
   }
   const form=file('fillable.pdf'),before=digest(raw(form.name))
   const read=file=>call('acroform',{mode:'extract',file})
   const fields=await read(form),field=(name,option)=>fields.fields.find(f=>f.name===name&&(!option||f.options.includes(option)))
   assert.equal(field('initial').default,'abc')
   assert.equal(field('initial').filled,true)
   assert.equal(field('empty').filled,false)
   assert.equal(field('empty').fontSize,12)
   assert.equal(field('pick').widgets.length,2)
   assert.ok(field('seal').rect.length===4&&field('seal').type==='signature')
   assert.equal(fields.fields.length,7)
   const changes=[['initial','文本'],['empty','中文第一行\n第二行'],['checked','Yes'],['select','B'],['pick','Right']].map(([name,value])=>({...field(name,name==='pick'?value:null),value}))
   picture=file('image0.png').content
   const hash=digest(raw('image0.png'))
   att={id:'att_'+hash.slice(0,24),hash,name:'sign.png',threadIds:['assembly']}
   const signature={...field('seal'),confirmed:true,file:{attachmentId:att.id,revision:hash,threadId:'assembly'}}
   const fill={mode:'fill',file:form,expected_revision:fields.sha256,values:changes,signatures:[signature]}
   await rejected('acroform',{...fill,expected_revision:'bad'},'PDF_SOURCE_CHANGED')
   await rejected('acroform',{...fill,signatures:[{...signature,confirmed:false}]},'PDF_SIGNATURE_CONFIRM_REQUIRED')
   await rejected('acroform',{...fill,signatures:[{...signature,file:{...signature.file,revision:'fake'}}]},'PDF_SOURCE_CHANGED')
   await rejected('acroform',{...fill,file:file('signed.pdf'),expected_revision:digest(raw('signed.pdf'))},'PDF_SIGNATURE_CONFIRM_REQUIRED')
   const copied=await call('acroform',fill)
   assert.equal(copied.filename,'fillable.filled.pdf')
   assert.equal(copied.imageSignatures,1)
   keep('editable.pdf',copied)
   const reread=(await read(file('editable.pdf'))).fields
   assert.equal(reread.find(f=>f.name==='empty').value,changes[1].value)
   assert.equal(reread.find(f=>f.name==='seal').imageSignature,true)
   keep('flat.pdf',await call('acroform',{...fill,flatten:true}))
   assert.equal(digest(raw(form.name)),before)
   python(`p=PdfReader("flat.pdf");page=p.pages[0]
assert not p.get_fields()
assert [a.get_object()["/Subtype"] for a in page["/Annots"]]==["/Link"]
t=page.extract_text()
assert "中文第一行" in t and "第二行" in t and "ORIGINAL" in t,t
import pypdfium2 as pdf
with pdf.PdfDocument("flat.pdf") as doc:
 img=doc[0].render(scale=1).to_pil().convert("RGB")
 assert img.getpixel((100,img.height-250))[0]<200`)
   console.log('forms, editable and flattened Chinese with signature image PASS')
   const one=file('short.pdf'),book=file('book.pdf'),secret=file('secret.pdf')
   const broken=await tools('compress',[file('bad.pdf')])
   assert.equal(broken.status,'failed_use_original');assert.ok(!broken.content&&!broken.fid)
   const fallback=await tools('compress',[one])
   assert.equal(fallback.status,'skipped_small');assert.ok(!fallback.content)
   assert.equal((await tools('compress',[file('dense-random.pdf')])).status,'no_gain')
   const compressed=await tools('compress',[file('dense.pdf')])
   assert.equal(compressed.status,'compressed')
   assert.ok(compressed.bytes_after<=compressed.bytes_before*0.95)
   const id='assembly'
   rig.store.createThread({id,title:'合成',mode:'agent',status:'idle'})
   rig.store.createTurn({id:id+'-turn',thread_id:id,status:'running'})
   const invoke=(name,args)=>rig.host.moduleHost().toolsOf('juscite.bridge.juscite-docs').find(t=>t.name===name).run(args,
     {mode:'agent',threadId:id,turnId:id+'-turn',callId:randomUUID(),workspace:root})
   for(const op of ['inspect','compress']){
     const result=await invoke('document_skill_execute',{kind:'pdf',operation:op,args:['--request',JSON.stringify({files:[{name:'short.pdf'}]})]})
     assert.equal(result.page_count,2)
   }
   assert.equal((await invoke('pdf_compress',{path:'dense.pdf'})).status,'compressed')
   console.log('compress status and on-request tool PASS')
   const ordered={items:[one,book,file('bad.pdf'),secret],order:[1,0,3,2],passwords:['fixture-secret'],overlay:{file:file('stamp.pdf'),pages:'2-3'}}
   const result=await call('assemble',ordered)
   assert.equal(result.status,'partial');assert.equal(result.results.at(-1).status,'failed')
   assert.equal(result.page_count,result.tocPages+34)
   assert.deepEqual(result.entries.map(r=>r.title),['book.pdf','short.pdf','secret.pdf'])
   assert.ok(result.entries.every(e=>e.start===e.printed_page&&e.start_page===e.start))
   assert.deepEqual(watermarkPages('odd',5),[1,3,5]);assert.deepEqual(watermarkPages('even',5),[2,4])
   assert.deepEqual(watermarkPages('first,last',6),[1,6])
   await rejected('assemble',{items:[one],overlay:{file:file('stamp.pdf'),pages:'1-9'}},'PDF_RANGE_INVALID')
   await rejected('assemble',{items:[secret],passwords:['wrong']},'PASSWORD_REQUIRED')
   {
     const {pathToFileURL}=await import('node:url')
     const {mkdirSync}=await import('node:fs')
     const home=join(root,'archive-fixture'),stage=join(home,'bin')
     mkdirSync(stage,{recursive:true})
     const paths={JUSCITE_PDF_GS:join(stage,'gs.exe'),JUSCITE_PDF_JAVA:join(stage,'java.exe'),JUSCITE_VERAPDF_HOME:home,JUSCITE_PDF_ICC:join(home,'color.icc')}
     const prior=new Map(Object.keys(paths).map(k=>[k,process.env[k]]))
     try{
       delete process.env.JUSCITE_PDF_JAVA
       const unsupported=await rig.request('/pdf/assemble',{items:[one],pdfa:true,requestId:randomUUID()})
       assert.equal(unsupported.status,422)
       assert.equal(unsupported.body.status,'unsupported')
       assert.equal(unsupported.body.error,'PDF_ARCHIVE_VALIDATOR_UNAVAILABLE')
       assert.ok(!unsupported.body.content&&!unsupported.body.fid)
       await rejected('assemble',{items:[one],pdfa:true,outputPassword:'fixture-secret'},'PDF_ARCHIVE_ENCRYPTION_CONFLICT')
       // CLI protocol doubles only. Never launch an installed converter in the probe.
       const script=join(home,'check.mjs')
       const bridge=readFileSync(join(scripts,'pdf-bridge.mjs'),'utf8')
         .replace("import {spawn} from 'node:child_process'","import {spawn as real} from 'node:child_process'")
         .replace(/^const scripts=.*$/m,'const scripts='+JSON.stringify(scripts))
         .replace(/^const python=.*$/m,'const python='+JSON.stringify(py))
       writeFileSync(script,bridge+`
         import assert from 'node:assert/strict'
         export let scenario='ok',scratch='',commands=[]
         export function choose(value){scenario=value}
         function spawn(program,args,options){
           if(program===python)return real(program,args,options)
           assert.equal(options.windowsHide,true)
           assert.equal(options.env.JUSCITE_PDF_JAVA,undefined)
           assert.ok(!JSON.stringify(args).includes('fixture-secret'))
           scratch=options.cwd
           const gs=program===process.env.JUSCITE_PDF_GS
           assert.equal(program,gs?process.env.JUSCITE_PDF_GS:process.env.JUSCITE_PDF_JAVA)
           if(gs)assert.ok(args.includes('-dSAFER')&&args.includes('-dPDFA=2')&&args.includes('-dPDFACompatibilityPolicy=2'))
           else assert.deepEqual(args.slice(-6),['org.verapdf.apps.GreenfieldCliWrapper','--flavour','2b','--format','xml','archive.pdf'])
           commands.push(gs?'GS':'veraPDF')
           const substitute="require('fs').copyFileSync("+JSON.stringify(process.env.JUSCITE_VERAPDF_HOME+'/short.pdf')+",'archive.pdf')"
           const code=gs?(scenario==='substitute'?substitute:scenario==='hang'?'setTimeout(()=>{},15000)':scenario==='gsfail'?'process.exit(1)':"require('fs').copyFileSync('printable.pdf','archive.pdf')"):
             "const size=require('fs').statSync('archive.pdf').size;console.log("+JSON.stringify(report())+".replace('BYTES',size))"
           return real(process.execPath,['-e',code],options)
         }
         function report(){
           const xml='<report><jobs><job><item size="BYTES"><name>archive.pdf</name></item><validationReport profileName="PDF/A-2b validation profile" isCompliant="true"><details failedRules="0" failedChecks="0" passedChecks="8"/></validationReport></job></jobs><batchSummary totalJobs="1" failedToParse="0" encrypted="0" outOfMemory="0" veraExceptions="0"><validationReports compliant="1" nonCompliant="0" failedJobs="0">1</validationReports></batchSummary></report>'
           return scenario==='bad'?xml.replace('true','false'):scenario==='wrong'?xml.replace('2b','1b'):scenario==='error'?xml.replace('failedJobs="0"','failedJobs="1"'):scenario==='malformed'?'invalid':xml
         }
       `)
       const cli=await import(pathToFileURL(script).href)
       for(const path of [paths.JUSCITE_PDF_GS,paths.JUSCITE_PDF_JAVA,join(stage,'stub.jar')])writeFileSync(path,'not executable')
       const profile=Buffer.alloc(128)
       profile.write('RGB ',16);profile.write('acsp',36)
       writeFileSync(paths.JUSCITE_PDF_ICC,profile)
       const bytes=Buffer.from(result.content,'base64'),same=digest(bytes)
       const archive=signal=>cli.runPdf('archive',[{name:'merged.pdf',bytes}],{},signal)
       Object.assign(process.env,paths)
       delete process.env.JUSCITE_PDF_GS
       await assert.rejects(archive(),/PDF_ARCHIVE_GS_UNAVAILABLE/)
       Object.assign(process.env,paths)
       delete process.env.JUSCITE_PDF_ICC
       await assert.rejects(archive(),/PDF_ARCHIVE_ICC_UNAVAILABLE/)
       Object.assign(process.env,paths)
       writeFileSync(join(home,'short.pdf'),raw('short.pdf'))
       const candidate=await archive()
       assert.equal(candidate.info.pdfa,'PDF/A-2b')
       assert.equal(candidate.info.page_count,result.page_count)
       assert.deepEqual(cli.commands,['GS','veraPDF'])
       cli.choose('substitute')
       await assert.rejects(archive(),/PDF_ARCHIVE_CONTENT_CHANGED/)
       assert.ok(!existsSync(cli.scratch))
       for(const scenario of ['bad','wrong','error','malformed','gsfail']){
         cli.choose(scenario)
         await assert.rejects(archive(),scenario==='gsfail'?/PDF_ARCHIVE_CONVERSION_FAILED/:/PDF_ARCHIVE_VALIDATION_FAILED/)
         assert.ok(!existsSync(cli.scratch))
       }
       cli.choose('hang')
       const ctrl=new AbortController(),count=cli.commands.length
       const check=assert.rejects(archive(ctrl.signal),/PDF_CANCELLED/)
       for(let n=0;n<500&&cli.commands.length===count;n++)await wait(10)
       ctrl.abort();await check
       assert.equal(cli.commands.length,count+1)
       assert.ok(!existsSync(cli.scratch))
       assert.equal(digest(bytes),same)
       console.log('PASS PDF/A missing dependencies, simulated CLI protocol, XML veto and cancel (real compliance NOT_RUN)')
     }finally{
       for(const [key,value] of prior)if(value===undefined)delete process.env[key];else process.env[key]=value
     }
   }
   if(process.env.JUSCITE_PROBE_REAL_PDFA==='1'){
     const args={items:[file('short.pdf'),file('book.pdf')],overlay:{file:file('stamp.pdf'),pages:'2-3'}}
     const archival=await call('assemble',{...args,pdfa:true})
     assert.equal(archival.pdfa,'PDF/A-2b')
     assert.equal(archival.page_count,33)
     keep('archive-verified.pdf',archival)
     console.log('PASS real /pdf/assemble with GS and veraPDF, PDF/A-2b, 33 pages')
   }
   keep('joined.pdf',result)
   const sealed=await call('assemble',{items:[one],outputPassword:'fixture-secret'})
   assert.equal(sealed.resultEncrypted,true)
   assert.ok(!JSON.stringify(sealed).includes('fixture-secret'))
   keep('sealed.pdf',sealed)
   python(`r=PdfReader("joined.pdf")
assert len(r.pages)==35
assert [r.get_destination_page_number(o) for o in r.outline if not isinstance(o,list)]==[1,31,33]
assert r.get_destination_page_number(r.outline[1][1][0])==5
assert r.pages[1]["/Annots"][0].get_object()["/Subtype"]=="/Link"
assert float(r.pages[3].mediabox.width)==480
assert [i for i,p in enumerate(r.pages,1) if "stamp 1" in p.extract_text()]==[2,3]
p=PdfReader("sealed.pdf")
assert p.is_encrypted and p.decrypt("fixture-secret")`)
   console.log('mixed items, nested outlines, links, page boxes, watermark and encryption PASS')

   const lo=join(process.env.ProgramFiles||'C:/Program Files','LibreOffice/program/soffice.com')
   const inputs=[file('one.docx'),file('two.docx')]
   const word=await call('assemble',{items:inputs,order:[1,0],output:'docx'})
   keep('composed.docx',word)
   python(`from docx import Document
d=Document("composed.docx")
assert [p.text for p in d.paragraphs if p.text]==["合成材料 two","合成材料 one"]
assert [t.cell(0,0).text for t in d.tables]==["Table two","Table one"]`)
   const imported=await rig.api('/docx/import',{filename:'one.docx',contentBase64:inputs[0].content})
   const ref={documentId:imported.document.id,revision:imported.revision}
   await rejected('assemble',{items:[{...ref,revision:ref.revision+1}]},'PDF_SOURCE_CHANGED')
   const partial=await call('assemble',{items:[{...ref,revision:ref.revision+1},one]})
   assert.equal(partial.results[0].error,'PDF_SOURCE_CHANGED')
   if(existsSync(lo)){
     const old=join(repo,'probes/fixtures/w12-lo/rev2-source.doc')
     const original=readFileSync(old)
     const legacy=await rig.api('/docx/import',{filename:'合成.doc',contentBase64:original.toString('base64')})
     assert.ok(legacy.converted&&legacy.source_kind==='doc')
     assert.deepEqual(readFileSync(legacy.source_path),original)
     const preview=await call('assemble',{items:[ref],includeToc:false,derivative:true})
     assert.equal(preview.page_count,1)
     const mix=await call('assemble',{items:[ref,inputs[1],one,secret],order:[1,2,0,3],passwords:['fixture-secret'],overlay:{file:file('stamp.pdf'),pages:'2-3'}})
     assert.equal(mix.status,'done')
     assert.equal(mix.page_count,mix.tocPages+6)
     keep('office.pdf',mix)
     python(`r=PdfReader("office.pdf")
assert len(r.pages)==7
p=[x.extract_text() for x in r.pages]
assert "合成材料" in p[1] and "two" in p[1] and "Table" in p[1] and "Header" in p[1],p[1]
assert "one" in p[4]
assert [i+1 for i,t in enumerate(p) if "stamp 1" in t]==[2,3]`)
     assert.equal((await rig.api('/docx/open?'+new URLSearchParams(ref))).contentBase64,inputs[0].content)
     console.log('legacy DOC, DOCX revision and native Chinese preview, overlay PASS')
   }else console.log('NOT_RUN real LibreOffice unavailable')
   const {id:caseId}=await rig.api('/cases',{title:'合成材料卷'},'cases')
   const items=[]
   for(const name of ['short.pdf','book.pdf','secret.pdf',...Array.from({length:5},(_,i)=>'image'+i+'.png'),'bad.pdf']){
     const evidence=await rig.api('/evidence',{caseId,name,fromPath:join(root,name)},'cases')
     items.push({materialFid:evidence.id,revision:evidence.sha256})
   }
   const volume=(input)=>rig.api('/materials/volume',{caseId,...input},'cases')
   const data={items:items.slice(0,-1),passwords:['fixture-secret'],title:'测试卷'}
   const requestId=randomUUID()
   const stop=volume({...data,requestId})
   for(let n=0;n<100;n++){
     if((await volume({action:'status',requestId})).status==='merging')break
     await wait(20)
   }
   assert.equal((await rig.request('/materials/volume',{...data,caseId},'cases')).status,409)
   await volume({action:'cancel',requestId})
   assert.equal((await stop).status,'cancelled')
   assert.equal((await volume({action:'list'})).volumes.length,0)
   const complete=await volume(data)
   assert.equal(complete.entries.length,8)
   assert.equal(complete.page_count,complete.tocPages+39)
   assert.ok(complete.entries.every(row=>row.start===row.printed_page&&row.start===row.start_page))
   const more=await volume({...data,items:[items[0],items.at(-1)]})
   assert.equal(more.status,'partial')
   assert.equal(more.results[1].status,'failed')
   await rig.reopen()
   assert.equal((await volume({action:'read',id:complete.id})).content,complete.content)
   const page=await volume({action:'page',id:complete.id,page:complete.entries[0].printed_page})
   assert.equal(Buffer.from(page.image,'base64').subarray(1,4).toString(),'PNG')
   console.log('case 3 PDF+5 images, partial, cancel/lock and reopening PASS')
 }finally{await rig.close()}
})

section('P11-W03','案卷材料批转、归档展开与有序回退',async()=>{
  const {absorbRig}=await import('./absorb-rig.mjs')
  const {default:assert}=await import('node:assert/strict')
  const {createRequire}=await import('node:module')
  const {Socket}=await import('node:net')
  const {join,dirname,resolve}=await import('node:path')
  const {readFileSync,readdirSync,existsSync,writeFileSync,mkdirSync}=await import('node:fs')
  const {spawnSync}=await import('node:child_process')
  const {randomUUID,createHash}=await import('node:crypto')
  const {DatabaseSync}=await import('node:sqlite')
  const {fileURLToPath,pathToFileURL}=await import('node:url')
  const base=resolve(dirname(fileURLToPath(import.meta.url)),'..')
  const assets=join(base,'packaging/assets-src')
  const py=join(assets,'office-runtime/python/python.exe')
  const scripts=join(assets,'skills/legal_document_formatting/scripts')
  const realOffice=process.env.JUSCITE_SOFFICE||join(process.env.ProgramFiles,'LibreOffice/program/soffice.com')
  assert.ok(existsSync(realOffice)&&/soffice\.com$/i.test(realOffice))
  const {getGlobalDispatcher,setGlobalDispatcher,MockAgent}=createRequire(join(process.env.JUSCITE_BUILD_REPO||base,'shell-source/package.json'))('undici')
  const connect=Socket.prototype.connect,original=globalThis.fetch,dispatcher=getGlobalDispatcher(),mock=new MockAgent()
  const old=new Map(['JUSCITE_GOTENBERG_URL','JUSCITE_SOFFICE','JUSCITE_LIBREOFFICE','JUSCITE_OFFICE_PYTHON','JUSCITE_CASES_DB','JUSCITE_TEAM_MODE','PATH','ProgramFiles','ProgramFiles(x86)','LOCALAPPDATA'].map(k=>[k,process.env[k]]))
  const secrets=new Map(),keychain={get:async k=>secrets.get(k),has:async k=>secrets.has(k),set:async(k,v)=>secrets.set(k,v),delete:async k=>secrets.delete(k)}
  const sha=b=>createHash('sha256').update(b).digest('hex')
  let rig,caseId,other,forbid=false,network='off',decisions=[],requests=[],revoked=false,legacyDb,baseTemp,expected,mockPdf,privacyChanged=false
  const send=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body));return true}
  async function extra(req,res,u){
    if(u.pathname.startsWith('/mock/')){
      const chunks=[]
      for await(const chunk of req)chunks.push(chunk)
      const bytes=Buffer.concat(chunks),name=u.pathname.slice(6)
      const path=name.slice(name.indexOf('/'))
      requests.push({name,path,authorized:!!req.headers.authorization,verified:!!expected&&bytes.includes(expected)})
      if(network==='hold')return true
      if(network==='redirect'){res.writeHead(307,{location:'https://forbidden.invalid/'});res.end();return true}
      if(network==='overload')return send(res,507,{})
      if(network==='bad-key')return send(res,401,{message:'secret-untrusted'})
      if(network==='chain'&&name.startsWith('synthetic.invalid/'))return send(res,429,{})
      if(network==='chain'&&path==='/v2/jobs')return send(res,408,{})
      if(path==='/v2/jobs')return send(res,200,{data:{id:'job-demo',tasks:[{name:'import-1',result:{form:{url:'https://upload.cloudconvert.com/start',parameters:{}}}}]}})
      if(path==='/start')return send(res,200,{})
      if(path==='/v2/jobs/job-demo')return send(res,200,{data:{tasks:[{operation:'export/url',result:{files:[{url:'https://download.cloudconvert.com/result'}]}}]}})
      if(path.endsWith('/to/pdf'))return send(res,200,{Files:[{FileData:mockPdf.toString('base64')}]})
      if(['/result','/forms/libreoffice/convert'].includes(path)){
        res.writeHead(200,{'Content-Type':'application/pdf'})
        res.end(network==='invalid'?'%PDF-invalid':mockPdf)
        return true
      }
      return send(res,404,{})
    }
    if(u.pathname==='/v1/threads/bound')return send(res,200,{id:'bound',caseId,turns:[{id:'active',status:'running'}]})
    if(u.pathname==='/v1/threads/other')return send(res,200,{id:'other',caseId:other})
    if(privacyChanged&&u.pathname.endsWith('/privacy/preflight'))return send(res,200,{ok:true,ready:true})
    if(revoked&&u.pathname.endsWith('/access/check'))return send(res,403,{allowed:false})
    return false
  }
  try{
    process.env.JUSCITE_GOTENBERG_URL='https://synthetic.invalid'
    process.env.JUSCITE_SOFFICE=realOffice
    process.env.JUSCITE_OFFICE_PYTHON=py
    delete process.env.JUSCITE_TEAM_MODE
    mock.disableNetConnect();setGlobalDispatcher(mock)
    Socket.prototype.connect=function(...args){
      const arg=Array.isArray(args[0])?args[0][0]:args[0]
      if(!rig||arg?.host!=='127.0.0.1'||String(arg.port)!==new URL(rig.base).port)throw Error('L03 offline')
      return connect.apply(this,args)
    }
    globalThis.fetch=async(url,opts={})=>{
      const u=new URL(url.url||url)
      if(rig&&u.origin===rig.base)return original(url,{...opts,dispatcher,redirect:'error'})
      if(rig&&opts.redirect==='manual'&&u.protocol==='https:'&&['synthetic.invalid','api.cloudconvert.com','upload.cloudconvert.com','sync.api.cloudconvert.com','download.cloudconvert.com','v2.convertapi.com'].includes(u.hostname)){
        const response=await original(rig.base+'/mock/'+u.host+u.pathname,{...opts,dispatcher})
        if(network==='timeout'&&u.hostname==='synthetic.invalid'){await response.body.cancel();throw Object.assign(Error('timeout'),{cause:{code:'ETIMEDOUT'}})}
        return response
      }
      throw Error('L03 offline')
    }
    rig=await absorbRig({prefix:'l03-',domain:'workspace',plugins:['cases','docs','workspace'],extra,keychain,
      assertOutbound:hostname=>{decisions.push(hostname);if(forbid)throw Error('offline')}})
    const create=async title=>(await rig.api('/workbench/save',{title,party:'合成客户',our_role:'原告代理人',case_type:'civil_first',case_status:'draft',opened_on:'2026-12-01',closed_on:'',amount_cents:0,agency_fee_cents:''},'cases')).case.id
    caseId=await create('批转甲')
    other=await create('批转乙')
    const wait=ms=>new Promise(ok=>setTimeout(ok,ms))
    const api=async(path,body,status=200,domain='workspace')=>{
      const r=await rig.request(path,body,domain)
      assert.equal(r.status,status,path+' '+JSON.stringify(r.body).slice(0,250))
      return r.body
    }
    const callWorker=(code,args=[],input)=>{const r=spawnSync(py,['-I','-B','-X','utf8','-c',code,...args],{input,encoding:'utf8',timeout:280000,windowsHide:true})
      assert.equal(r.status,0,String(r.error||r.stderr));return r.stdout.trim()}
    const root=join(rig.root,'synthetic-docs')
    callWorker("from pathlib import Path\nimport sys, io, subprocess, zipfile\nfrom docx import Document\nfrom openpyxl import Workbook\nfrom pptx import Presentation\nfrom PIL import Image\nfrom pypdf import PdfWriter\nfrom tempfile import TemporaryDirectory\nout=Path(sys.argv[1])\nlo=Path(sys.argv[2])\nassert lo.name.lower()=='soffice.com'\nout.mkdir(exist_ok=True,parents=True)\ndoc=Document()\ndoc.add_paragraph('合成合同')\ntable=doc.add_table(rows=2,cols=2,style='Table Grid')\ntable.cell(0,0).text='合成表格'\ntable.cell(1,1).text='合成末格'\ndoc.add_paragraph('末尾')\ndoc.save(out/'sample.docx')\nbook=Workbook()\nbook.active.cell(1,1,'合成财务')\nbook.save(out/'sample.xlsx')\nslides=Presentation()\nslides.slides.add_slide(slides.slide_layouts[0]).shapes.title.text='合成提纲'\nslides.save(out/'sample.pptx')\nfor src,target in [('docx','doc'),('docx','odt'),('xlsx','xls'),('pptx','ppt')]:\n with TemporaryDirectory(dir=out) as profile:\n  subprocess.run([str(lo),'--headless','--nologo','--nodefault','--norestore','--invisible','-env:UserInstallation='+Path(profile).as_uri(),'--convert-to',target,'--outdir',str(out),str(out/('sample.'+src))],stdin=subprocess.DEVNULL,capture_output=True,creationflags=subprocess.CREATE_NO_WINDOW,check=True,timeout=60)\n assert (out/('sample.'+target)).stat().st_size>0\nfor kind in ('png','webp'):\n Image.new('RGB',(80,64),'#317258').save(out/('sample.'+kind))\npdf=PdfWriter()\npdf.add_blank_page(470,640)\npdf.write(str(out/'sample.pdf'))\nfor file,paths in [('safe',['a/合同.pdf','b/合同.pdf']),('bad',['a/合同.pdf','../x.pdf'])]:\n with zipfile.ZipFile(out/(file+'.zip'),'w') as z:\n  for path in paths:\n   z.write(out/'sample.pdf',path)\nprint('synthetic Office documents, images and archives created')\n# Independent test data from the RAR 5 public format specification, STORE method only.\nfrom cryptography.hazmat.primitives.ciphers import Cipher,algorithms,modes\nimport hashlib,zlib,struct\ndef vint(n):return bytes([n]) if n<128 else bytes([128+n%128])+vint(n//128)\ndef crc(b):return struct.pack('<I',zlib.crc32(b))\ndef header(b):\n b=vint(len(b))+b\n return crc(b)+b\ndef packet(kind,pwd):\n raw=(out/'sample.png').read_bytes()\n name='folder/图.png'.encode()\n extra=b''\n data=raw\n if pwd:\n  salt,iv=b'S'*16,b'I'*16\n  key=hashlib.pbkdf2_hmac('sha256',pwd,salt,1<<15,32)\n  enc=Cipher(algorithms.AES(key),modes.CBC(iv)).encryptor()\n  data=enc.update(raw.ljust((len(raw)+15)//16*16,b'\\0'))+enc.finalize()\n  extra=bytes([36,1,0,0,15])+salt+iv\n head=bytes([2,3,len(extra)]) if extra else bytes([2,2])\n info=b'\\x04'+vint(len(raw))+b'\\x20'+crc(raw)+b'\\x00\\x00'+vint(len(name))+name+extra\n (out/kind).write_bytes(b'Rar!\\x1a\\x07\\x01\\x00'+header(bytes([1,0,0]))+header(head+vint(len(data))+info)+data+header(bytes([5,0,0])))\npacket('simple.rar',None)\npacket('locked.rar',b'test-pwd')\n",[root,realOffice])
    const sample=kind=>readFileSync(join(root,'sample.'+kind))
    const ownerTarget='registry:'+caseId
    const prefs={caseId,storage:'registry'}
    const start=(fids,target='auto',extra={},status=200)=>api('/material-jobs/start',{...prefs,target,fids,...extra},status)
    const status=(id,extra={},code)=>api('/material-jobs/status?'+new URLSearchParams({...prefs,id,...extra}),undefined,code)
    const health=()=>api('/material-jobs/health')
    const cancel=id=>api('/material-jobs/convert-cancel',{...prefs,id})
    const download=async (j,item=j.bundle)=>Buffer.from((await status(j.id,{outputFid:item.outputFid})).base64,'base64')
    const until=async(fn,timeout=210000)=>{
      const start=Date.now()
      while(Date.now()-start<timeout){const x=await fn();if(x)return x;await wait(130)}
      throw Error('timeout: '+fn)
    }
    const finish=async (id,scope)=>until(async()=>{
      const {job}=await status(id,scope)
      if(['queued','running'].includes(job.status)){assert.ok(job.progress<=99&&!job.bundle);return}
      return job
    })
    const upload=async(name,content,target=ownerTarget)=>{
      const {uploadId,batchId}=await api('/uploads/start',{fileName:name,totalSize:content.length,chunkSize:1048576,totalChunks:1,target,mtime:0})
      await api('/uploads/part',{uploadId,target,index:0,dataBase64:content.toString('base64')})
      await api('/uploads/complete',{uploadId,target})
      return {fid:uploadId,batchId}
    }
    const safe=await upload('归档.zip',readFileSync(join(root,'safe.zip')))
    const mRoot=join(process.env.JUSCITE_DATA_DIR,'material-jobs')
    const manifest=join(mRoot,safe.batchId,'manifest.json')
    const first=JSON.parse(readFileSync(manifest))
    const synthetic=async(info={})=>{
      const b={...first,batchId:randomUUID(),items:[],...info}
      const dir=join(mRoot,b.batchId)
      mkdirSync(dir)
      return (name,buf)=>{
        const itemId=randomUUID(),version=sha(buf)
        const file=join(dir,itemId+'.bin')
        writeFileSync(file,buf)
        b.items.push({itemId,materialId:itemId,fileName:name,originalSaved:true,version,sourceRevision:version,status:'saved',size:buf.length})
        writeFileSync(join(dir,'manifest.json'),JSON.stringify(b))
        return itemId
      }
    }
    const add=await synthetic()
    const png=add('甲.png',sample('png'))
    const locked=add('加密.rar',readFileSync(join(root,'locked.rar')))

    const runJob=async(...args)=>finish((await start(...args)).job.id,args[2]?.storage?{storage:args[2].storage}:{})
    const simple=add('普通.rar',readFileSync(join(root,'simple.rar')))
    const bad=add('恶意.zip',readFileSync(join(root,'bad.zip')))
    const archive=await runJob([safe.fid,bad,locked,simple])
    const [good,evil,encrypted,rar]=archive.items
    assert.deepEqual(good.children.map(c=>c.outputName),['a/合同.pdf','b/合同.pdf'])
    assert.equal(new Set(good.children.map(c=>c.outputFid)).size,2)
    assert.equal(evil.error,'unsafe_archive')
    assert.equal(encrypted.error,'needs_password')
    assert.ok(!encrypted.children&&!evil.children&&!existsSync(join(root,'x.pdf')))
    assert.equal(rar.children[0].name,'folder/图.png')
    assert.equal(archive.bundle.count,3)
    const ok=await runJob([locked],'auto',{retry:archive.id,passwords:{[locked]:'test-pwd'}})
    const wrong=await runJob([locked],'auto',{passwords:{[locked]:'wrong'}})
    assert.equal(wrong.status,'failed')
    assert.ok(!wrong.bundle)
    assert.ok(!JSON.stringify(ok).includes('test-pwd'))
    assert.deepEqual(await download(ok,ok.items[0].children[0]),sample('png'))
    await start([locked],'auto',{versions:{[locked]:'x'}},409)
    await start([safe.fid],'auto',{caseId:other},404)
    await start([safe.fid],'auto',{threadId:'other'},403)
    await start([safe.fid],'auto',{caseId:'case_made_up'},403)
    const inbox=await upload('未绑定.zip',readFileSync(join(root,'safe.zip')),'intake')
    await start([inbox.fid],'auto',{storage:'legacy',caseId:'intake'},403)
    process.env.JUSCITE_TEAM_MODE='1'
    try{
      await api('/material-jobs/health',undefined,403)
      await start([safe.fid],'auto',{},403)
    }finally{delete process.env.JUSCITE_TEAM_MODE}
    const acc=await synthetic({owner:'other-user'})
    await start([acc('假.png',sample('png'))],'auto',{},404)
    revoked=true
    await status(ok.id,{outputFid:ok.bundle.outputFid},403)
    revoked=false
    legacyDb=join(rig.root,'legacy.db')
    process.env.JUSCITE_CASES_DB=legacyDb
    const oldDb=new DatabaseSync(legacyDb)
    try{
      oldDb.exec('CREATE TABLE cases(id TEXT PRIMARY KEY, workspace_path TEXT, title TEXT, deleted_at TEXT)')
      oldDb.prepare('INSERT INTO cases VALUES (?, ?, ?, NULL)').run(caseId,root,'同名')
    }finally{oldDb.close()}
    await start([safe.fid],'auto',{storage:'legacy'},404)
    const legacy=await upload('旧.zip',readFileSync(join(root,'safe.zip')),caseId)
    await start([legacy.fid],'auto',{},404)
    const legacyJob=await runJob([legacy.fid],'extract',{storage:'legacy'})
    assert.equal(legacyJob.status,'completed')
    const decl=rig.host.moduleHost().toolsOf('juscite.bridge.juscite-workspace').find(t=>t.name==='material_convert')
    rig.store.createThread({id:'bound',title:'合成测试',status:'idle',mode:'agent',case_id:caseId})
    rig.store.createTurn({id:'active',thread_id:'bound',status:'running'})
    const result=await decl.run({case_id:caseId,fids:[png],target:'png'},{threadId:'bound',turnId:'active',callId:'go',mode:'agent',signal:new AbortController().signal})
    assert.equal(result.status,'completed')
    console.log('archive / RAR / isolation / tool ok')

    const authPdf=join(root,'locked.pdf')
    callWorker("from pypdf import PdfWriter;import sys;w=PdfWriter();w.add_blank_page(460,660);w.encrypt('demo');w.write(sys.argv[1])",[authPdf])
    const secured=await upload('加密.pdf',readFileSync(authPdf))
    const wrapped=await runJob([secured.fid])
    assert.equal(wrapped.items[0].error,'pdf_unlock_required')
    assert.ok(!wrapped.bundle)
    const source={batchId:secured.batchId,itemId:secured.fid,sourceRevision:sha(readFileSync(authPdf))}
    const decrypt=()=>api('/materials/jobs/pdf-decrypt',{requestId:randomUUID(),files:[{...source,sourceRevision:'bad'},source],passwords:['demo']})
    revoked=true
    const rejected=await decrypt()
    revoked=false
    assert.equal(rejected.unlocked,0)
    const unlocked=await decrypt()
    console.log('registry PDF handoff',unlocked.results.map(r=>r.status+':'+(r.error||'')))
    assert.equal(unlocked.unlocked,1)
    assert.equal(unlocked.results[0].error,'material_version_changed')
    assert.equal(unlocked.pendingOcr,1)
    assert.equal((await runJob([unlocked.results[1].fid])).status,'completed')
    assert.deepEqual(readFileSync(join(mRoot,source.batchId,secured.fid+'.bin')),readFileSync(authPdf))

    const docs=(data,code)=>api('/convert',data,code,'docs')
    mockPdf=sample('pdf')
    const d=(await api('/docx/import',{filename:'合同.docx',contentBase64:sample('docx').toString('base64'),caseId},200,'docs')).document
    expected=readFileSync(d.attachment_path)
    const canonical={caseId,documentId:d.id,revision:d.revision,target:'pdf',requestId:randomUUID()}
    const pdfOk=result=>{
      assert.equal(result.status,'completed',JSON.stringify(result.attempts))
      const pdf=join(root,randomUUID()+'.pdf')
      writeFileSync(pdf,Buffer.from(result.base64,'base64'))
      callWorker("from pypdf import PdfReader;import sys;assert len(PdfReader(sys.argv[1]).pages)>0",[pdf])
    }
    const localPdf=await docs(canonical)
    pdfOk(localPdf)
    assert.equal(localPdf.sha,sha(expected))
    assert.equal(localPdf.sourceRevision,d.revision)
    assert.equal(localPdf.attempts.length,1)
    assert.equal(requests.length,0)
    await docs({...canonical,revision:'changed'},409)
    console.log('local DOCX → PDF')
    const materialInputs={}
    for(const k of ['doc','odt','docx','pdf','txt','md']){
      const bytes=['txt','md'].includes(k)?Buffer.from('合成'):sample(k)
      const materialId=add('合成.'+k,bytes)
      const batchId=readdirSync(mRoot).find(b=>existsSync(join(mRoot,b,materialId+'.bin')))
      const ref={materialId,batchId,revision:sha(bytes),requestId:randomUUID(),caseId,target:'pdf'}
      materialInputs[k]=ref
      const converted=await docs({...ref,action:'ingest'})
      assert.equal(converted.sha,sha(bytes))
      if(k==='doc'||k==='odt')pdfOk(converted)
      else{assert.equal(converted.status,'unchanged');assert.deepEqual(converted.attempts,[])}
    }
    assert.equal(requests.length,0)
    console.log('local DOC ODT → PDF, unchanged DOCX PDF TXT MD')
    const missing=async fn=>{
      const keys=['JUSCITE_SOFFICE','JUSCITE_LIBREOFFICE','PATH','ProgramFiles','ProgramFiles(x86)','LOCALAPPDATA']
      const saved=keys.map(k=>process.env[k])
      for(const k of keys)process.env[k]=k==='PATH'?'':join(root,'unavailable')
      try{await fn()}finally{keys.forEach((k,i)=>{if(saved[i]===undefined)delete process.env[k];else process.env[k]=saved[i]})}
    }
    await missing(async()=>{
      const off=await docs(canonical)
      assert.equal(off.attempts[0].error,'unsupported')
      assert.ok(!off.ticket)
      const cloud=['gotenberg','cloudconvert','convertapi']
      for(const backend of cloud){
        const credential=backend==='gotenberg'?'user:mock-secret':'mock-secret'
        const res=await docs({action:'configure',backend,credential})
        assert.ok(res.configured.includes(backend),JSON.stringify(res))
        assert.ok(!JSON.stringify(res).includes('mock-secret'))
      }
      const review=async (input=canonical,selected=cloud)=>{
        const pre=await docs(input)
        assert.equal(pre.status,'failed')
        assert.ok(pre.ticket)
        const preview=await docs({...input,action:'review',cloud:selected,ticket:pre.ticket})
        assert.deepEqual(Buffer.from(preview.original,'base64'),expected)
        assert.equal(preview.automaticCloudSend,false)
        return {...input,ticket:preview.ticket,cloud:selected,allowCloud:true,confirmed:true}
      }
      network='chain'
      const ready=await review()
      assert.equal(requests.length,0)
      const result=await docs(ready)
      console.log(result.attempts)
      pdfOk(result)
      assert.deepEqual(result.attempts.map(a=>a.backend),['native-lo',...cloud])
      assert.deepEqual(result.attempts.slice(1).map(a=>a.status),[429,408,200])
      assert.ok(requests[0].verified&&requests[2].verified)
      await docs(ready,409)

      for(const [mode,reason] of [['invalid','invalid_pdf'],['bad-key','authentication_failed'],['redirect','provider_error']]){
        network=mode;requests=[]
        const bad=await docs(await review())
        assert.equal(bad.status,'failed')
        assert.equal(bad.attempts[1].error,reason)
        assert.equal(bad.attempts[1].classification,'final')
        assert.equal(requests.length,1)
        assert.doesNotMatch(JSON.stringify(bad),/mock-secret|secret-untrusted/)
      }
      network='timeout';requests=[]
      const afterTimeout=await docs(await review())
      assert.equal(afterTimeout.attempts[1].error,'timeout')
      assert.equal(afterTimeout.attempts[2].backend,'cloudconvert')
      assert.equal(requests.length,5)
      assert.ok(requests[2].verified&&!requests[2].authorized&&!requests[4].authorized)
      pdfOk(afterTimeout)
      network='hold';requests=[]
      const approved=await review()
      const pending=docs(approved)
      await until(()=>requests.length)
      await docs({...canonical,action:'cancel'})
      assert.equal((await pending).status,'cancelled')
      assert.equal(requests.length,1)
      network='ok';requests=[]
      const edited=await review()
      await docs({...edited,cloud:[...cloud].reverse()},409)
      await docs({...await review(),confirmed:false},409)
      forbid=true
      const refused=await docs(await review())
      forbid=false
      assert.equal(refused.attempts.at(-1).error,'outbound_denied')
      assert.equal(refused.attempts.length,2)
      const policy=await review()
      privacyChanged=true
      try{
        const refusal=await docs(policy)
        assert.equal(refusal.attempts.length,2)
        assert.equal(refusal.attempts[1].error,'privacy_unavailable')
      }finally{privacyChanged=false}
      assert.equal(requests.length,0)
      network='overload'
      const busy=await docs(await review(canonical,['gotenberg']))
      assert.equal(busy.attempts[1].classification,'transient')
      assert.equal(busy.attempts[1].status,507)
      requests=[]
      network='ok'
      const stale=await review()
      await docs({action:'configure',backend:'gotenberg',credential:''})
      await docs(stale,409)
      assert.equal(requests.length,0)
      assert.deepEqual(readFileSync(d.attachment_path),expected)
      console.log('cloud: nonPDF/auth/redirect final, timeout, cancellation, permission, one-shot, canonical ok')
    })

    const {createConversionJobs}=await import('../plugins/dsh-engine/workspace/conversion-jobs.js')
    const direct=join(rig.root,'queue-full')
    const scope={owner:'local_single_user',caseId,target:ownerTarget}
    const configs={dataDir:direct,batches:{
      conversionSources:(t,o,ids)=>ids.map(fid=>({name:'合成.png',fid,size:sample('png').length,sourceRevision:sha(sample('png'))})),
      conversionFile:async()=>{throw Error('queued process should not begin')}
    },authorize:async()=>{}}
    const service=createConversionJobs(configs)
    const addJob=()=>service.start({target:'pdf',fids:[randomUUID()]},scope)
    const childApi=await import('node:child_process')
    const spawnReal=childApi.ChildProcess.prototype.spawn
    let queueWorkers=0
    childApi.ChildProcess.prototype.spawn=function(opts){
      if(opts.args?.includes(join(scripts,'legacy_office_worker.py')))queueWorkers++
      return spawnReal.call(this,opts)
    }
    let queued
    try{
    const scheduled=Array.from({length:34},addJob)
    assert.deepEqual(service.health(),{active:2,queued:32,maxActive:2,maxQueued:32})
    assert.throws(addJob,{code:'queue_full',status:429})
    queued=scheduled.at(-1)
    await service.dispatch('cancel',{id:queued.job.id},scope,new AbortController().signal)
    assert.equal(queued.job.status,'cancelled')
    assert.equal(service.health().queued,31)
    await service.close()
    assert.equal(service.health().active+service.health().queued,0)
    assert.ok(scheduled.every(task=>task.job.status==='cancelled'))
    assert.equal(queueWorkers,0)
    }finally{childApi.ChildProcess.prototype.spawn=spawnReal;await service.close()}
    const interrupted=join(direct,'conversion-jobs',queued.job.id,'job.json')
    const stale=JSON.parse(readFileSync(interrupted))
    stale.status='running';stale.cancelRequested=false;stale.items[0].status='running'
    writeFileSync(interrupted,JSON.stringify(stale))
    const restarted=createConversionJobs(configs)
    const recovered=await restarted.dispatch('status',{id:queued.job.id},scope,new AbortController().signal)
    assert.equal(recovered.job.error,'interrupted')
    assert.equal(recovered.job.status,'cancelled')
    await restarted.close()
    const command=join(scripts,'legacy_office_worker.py')
    const cli=(name)=>spawnSync(py,['-I','-B','-X','utf8',command,'convert','--input',join(root,'sample.doc'),'--output',join(root,name+'.docx'),
      '--profile-dir',join(root,'profile-'+name),'--output-name',name+'.docx'],{encoding:'utf8',windowsHide:true,timeout:95000})
    const goodCli=cli('one')
    assert.equal(goodCli.status,0,goodCli.stderr)
    assert.ok(existsSync(join(root,'one.docx')))
    await missing(async()=>{
      const oldPy=process.env.JUSCITE_OFFICE_PYTHON
      try{
        delete process.env.JUSCITE_OFFICE_PYTHON
        const absent=cli('absent')
        assert.equal(JSON.parse(absent.stdout).status,'unsupported')
        assert.ok(!existsSync(join(root,'absent.docx')))
      }finally{process.env.JUSCITE_OFFICE_PYTHON=oldPy}
      const unsupported=await runJob([materialInputs.doc.materialId],'docx')
      assert.equal(unsupported.items[0].error,'unsupported')
      assert.ok(!unsupported.bundle&&!unsupported.items[0].outputFid)
    })
    const {runConversion}=await import(pathToFileURL(join(scripts,'convert-bridge.mjs')))
    await assert.rejects(runConversion({action:'office',work:root,target:'docx',
      items:[{id:'timeout',source:join(root,'sample.doc'),output:join(root,'timeout.docx')}]},new AbortController().signal,75),
      {code:'conversion_timeout'})
    assert.ok(!existsSync(join(root,'timeout.docx')))
    console.log('queue 2/32 + 429, cancel, restart, timeout, no soffice, direct CLI ok')

    const runTmp=join(rig.root,'cancel-profiles')
    mkdirSync(runTmp)
    const beforeTmp=[process.env.TMP,process.env.TEMP]
    const {ChildProcess}=await import('node:child_process')
    const nativeSpawn=ChildProcess.prototype.spawn
    const observed=[]
    ChildProcess.prototype.spawn=function(opts){
      const child=nativeSpawn.call(this,opts)
      if(opts.args?.includes(command)||/taskkill\.exe$/i.test(opts.file)){
        observed.push({child:this,argv:opts.args,hidden:opts.windowsHide})
      }
      return child
    }
    const wave=Array.from({length:16},(_,i)=>add('停止'+i+'.doc',sample('doc')))
    let killed
    try{
      process.env.TMP=process.env.TEMP=runTmp
      const {job:j}=await start([png,...wave])
      await until(()=>{
        for(const name of readdirSync(runTmp)){
          if(!name.startsWith('juscite-conversion-'))continue
          const dir=join(runTmp,name)
          if(readdirSync(dir).some(n=>n.startsWith('lo-')&&existsSync(join(dir,n,'profile','.lock'))))return true
        }
      },30000)
      const active=await status(j.id)
      assert.equal(active.job.items[0].status,'completed')
      assert.equal(active.job.status,'running')
      assert.ok(active.job.progress<100)
      killed=(await cancel(j.id)).job
      const stop=observed.find(row=>row.argv.includes('/t')&&row.argv.includes('/f'))
      assert.ok(stop&&stop.hidden&&stop.child.exitCode===0)
      const owned=observed.find(row=>row.child.pid===Number(stop.argv[stop.argv.indexOf('/pid')+1]))
      assert.ok(owned?.hidden&&owned.child.exitCode!==null)
      assert.deepEqual(readdirSync(runTmp).filter(name=>name.startsWith('juscite-conversion-')),[])
      assert.equal(killed.status,'cancelled')
      assert.ok(!killed.bundle&&killed.items.slice(1).every(x=>x.status==='cancelled'&&!x.outputFid))
      assert.deepEqual(await download(killed,killed.items[0]),sample('png'))
      assert.equal((await health()).active,0)
      console.log('owned LO profile lock -> tree stop /T /F exit 0, no temp, completed sibling preserved')
    }finally{
      ChildProcess.prototype.spawn=nativeSpawn
      for(const [i,key] of ['TMP','TEMP'].entries()){if(beforeTmp[i]===undefined)delete process.env[key];else process.env[key]=beforeTmp[i]}
    }
    const resumed=await runJob([wave[0]],'auto',{retry:killed.id})
    assert.equal(resumed.status,'completed')
    assert.ok(resumed.generation>killed.generation)
    assert.equal((await status(killed.id)).job.status,'cancelled')

    const checkOutput=(buf,kind,count)=>{
      const name=join(root,randomUUID()+'.zip')
      writeFileSync(name,buf)
      callWorker(`from io import BytesIO
import zipfile,sys
from docx import Document
from openpyxl import load_workbook
from pptx import Presentation
from pypdf import PdfReader
from PIL import Image
with zipfile.ZipFile(sys.argv[1]) as z:
 assert z.testzip() is None and len(set(z.namelist()))==int(sys.argv[3])
 for file in z.namelist():
  src=BytesIO(z.read(file))
  k=sys.argv[2]
  assert file.endswith('.'+k)
  if k=='docx':
   doc=Document(src)
   assert doc.paragraphs[0].text=='合成合同' and doc.tables[0].cell(0,0).text=='合成表格' and doc.tables[0].cell(1,1).text=='合成末格' and doc.paragraphs[-1].text=='末尾'
  elif k=='xlsx':
   assert load_workbook(src).active.cell(1,1).value=='合成财务'
  elif k=='pptx':
   assert Presentation(src).slides[0].shapes.title.text=='合成提纲'
  elif k=='pdf':
   assert len(PdfReader(src).pages)>0
  else:
   im=Image.open(src)
   assert im.format==k.upper() and im.size==(80,64)
   im.verify()`,[name,kind,String(count)])
    }
    const officeIds={}
    for(const [kind,modern] of [['doc','docx'],['xls','xlsx'],['ppt','pptx']]){
      const fids=Array.from({length:26},(_,i)=>add('合成.'+kind,i===4?Buffer.from('bad'):sample(kind)))
      officeIds[kind]=fids[0]
      const {job:j}=await start(fids,modern)
      assert.equal((await start([fids[25]],modern,{},409)).error,'material_busy')
      const job=await finish(j.id)
      console.log(kind,job.status,job.groups.map(a=>a.length),job.items[4].error,job.bundle?.count,job.items[0].error)
      assert.equal(job.status,'partial')
      assert.deepEqual(job.groups,[fids.slice(0,25),[fids[25]]])
      assert.equal(job.progress,100)
      assert.equal(job.bundle.count,25)
      for(const [i,item] of job.items.entries()){
        assert.equal(item.fid,fids[i])
        assert.equal(item.status,i===4?'failed':'completed')
        assert.equal(item.sourceRevision,sha(i===4?Buffer.from('bad'):sample(kind)))
        if(i===4){assert.ok(item.error&&!item.outputFid);continue}
        assert.equal(item.group,1+Math.floor(i/25))
        assert.match(item.outputName,/^合成/)
      }
      checkOutput(await download(job),modern,25)
    }
    const done=async(...args)=>finish((await start(...args)).job.id)
    for(const [kind,to] of [['png','webp'],['webp','png']]){
      const ids=[1,2].map(i=>add(i+'.'+kind,sample(kind)))
      checkOutput(await download(await done(ids,to)),to,2)
    }
    checkOutput(await download(await done([officeIds.doc,png],'pdf')),'pdf',2)
    console.log('images + mixed PDF ok')

  async function lifecycle(rig){
   const {createRequire}=await import('node:module'),{readdirSync,existsSync}=await import('node:fs')
   const repo=process.env.JUSCITE_BUILD_REPO||rig.repo
   const {chromium}=createRequire(import.meta.url)('playwright-core')
   const cache=join(process.env.LOCALAPPDATA,'ms-playwright')
   const executablePath=existsSync(chromium.executablePath())?undefined:readdirSync(cache).filter(s=>s.startsWith('chromium_headless_shell-')).sort().reverse()
     .map(s=>join(cache,s,'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync)
   const shell=join(repo,'shell-source')
   const {build}=createRequire(join(shell,'package.json'))('esbuild')
   const code=await build({stdin:{resolveDir:join(shell,'src/renderer/src'),loader:'tsx',contents:`
     import React from 'react'
     import {createRoot} from 'react-dom/client'
     import {bootPluginClientBundles} from './slots/plugin-client-boot'
     import {materializeModule} from './slots/dsh-module-loader'
     import {listFamilyEntries} from './slots/slot-registry'
     window.inspectWorkspace=()=>{
       const plugin=materializeModule('@juscite/dsh-workspace/client')
       const handles=[]
       const count=()=>document.querySelectorAll('style[data-plugin="@juscite/dsh-workspace/client"]').length
       const initial=count(),ids=listFamilyEntries('sidebar.pages').map(s=>s.decl.id)
       plugin.apply({slots:{register:()=>()=>{}},effect:fn=>{const stop=fn();if(stop)handles.push(stop)}})
       const added=count()
       handles.reverse().forEach(fn=>fn())
       return {initial,added,final:count(),ids}
     }
     import {SlotOutlet} from './slots/SlotOutlet'
     import './i18n'
     window.dsGui={runtimeRequest:async(path,method,body)=>{
       const r=await fetch(path,{method,body,headers:body?{'content-type':'application/json'}:{}})
       return {ok:r.ok,status:r.status,body:await r.text()}
     }}
     const root=createRoot(document.querySelector('main'))
     window.mount=k=>root.render(<SlotOutlet key={k} slot="sidebar.pages" keyedValue={k} ownerProps={{mode:"access",navigationTarget:["case-intake","docs-writing"].includes(k)?window.nav:undefined}}/>)
     window.boot=bootPluginClientBundles()
   `},bundle:true,platform:'browser',write:false,jsx:'automatic',alias:{'@shared':join(shell,'src/shared')},logLevel:'error'})
   const browser=await chromium.launch({headless:true,executablePath,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']})
   try{
     const page=await browser.newPage()
     page.setDefaultTimeout(12000)
     const errors=[]
     page.on('pageerror',e=>errors.push(e.message))
     // Load knowledge's shipped client directly. Do not spawn the optional KS service.
     const knowledge=join(repo,'plugins/dsh-engine/knowledge')
     const manifest=JSON.parse(readFileSync(join(knowledge,'package.json'),'utf8'))
     let concat=true
     const bundles=()=>{
       if(concat){
         const dir=join(rig.repo,'plugins/dsh-engine/workspace/client')
         return [{plugin:'@juscite/dsh-workspace',code:['workspace-client.js','video-client.js'].map(f=>readFileSync(join(dir,f),'utf8')).join('\n')}]
       }
       const rows=rig.host.clientBundles().filter(b=>/dsh-(workspace|docs|cases)$/.test(b.plugin))
       if(rows.length)rows.push({plugin:manifest.name,file:join(knowledge,manifest.exports['./client'])})
       return rows.map(b=>({plugin:b.plugin,platform:b.platform,code:readFileSync(b.file,'utf8')}))
     }
     await page.route('**/*',async r=>{
       const url=new URL(r.request().url())
       if(url.origin!==rig.base)return r.abort()
       if(url.pathname==='/')return r.fulfill({contentType:'text/html',body:'<main></main>'})
       if(url.pathname==='/v1/dsh/client-bundles')return r.fulfill({json:{bundles:bundles()}})
       return r.continue()
     })
     const mount=k=>page.evaluate(k=>window.mount(k),k)
     const launch=async expected=>{
       const entries=bundles()
       assert.equal(entries.length,expected)
       for(const row of entries)assert.equal(row.code.split('window.__ModuleLoader__.load(').length,2,row.plugin)
       await page.goto(rig.base)
       await page.addScriptTag({content:code.outputFiles[0].text})
       const boot=await page.evaluate(()=>window.boot)
       console.log('BOOT',boot.failed,boot.applied)
       assert.deepEqual(boot.failed,[])
       assert.equal(new Set(boot.applied).size,expected)
       if(expected===0)assert.equal(boot.snapshot['sidebar.pages'],0)
       return boot.snapshot
     }
     const legacy=async()=>{
       for(const [id,label] of [['docs-writing','文书起草'],['juscite-knowledge','知识库'],['workspace-video','视频提取']]){
         await mount(id)
         await page.getByText(label,{exact:true}).first().waitFor()
         console.log('UI OPEN',id)
       }
     }
     await page.goto(rig.base)
     await page.addScriptTag({content:code.outputFiles[0].text})
     const broken=await page.evaluate(()=>window.boot)
     assert.equal(broken.failed.length,1)
     assert.match(JSON.stringify(broken.failed),/workspace/)
     console.log('raw concat rejected',JSON.stringify(broken.failed).slice(0,220))
     concat=false
     errors.length=0
     const snapshot=await launch(4)
     const inspected=await page.evaluate(()=>window.inspectWorkspace())
     assert.deepEqual([inspected.initial,inspected.added,inspected.final],[1,2,1])
     for(const id of ['workspace-video','juscite-legal-research','workspace-quote','workspace-task-file','workspace-electronic','workspace-privacy','finance-sort','workspace-reports','workspace-compliance','case-intake','workspace-sessions','workspace-branches','workspace-home','workspace-backup','workspace-connectors','workspace-integrations','juscite-workspace-profile'])
       assert.equal(inspected.ids.filter(x=>x===id).length,1,id)
     console.log('17 workspace pages and CSS removal ok')
     await legacy()
     console.log('slots',snapshot)
     assert.ok(snapshot['sidebar.pages']>=9)
     await page.evaluate(({caseId,batchId})=>{
       localStorage.setItem('juscite:intake-uploads:batches',JSON.stringify([batchId]))
       window.nav={caseId}
     },{caseId,batchId:safe.batchId})
     await mount('docs-writing')
     await page.locator('.jd-document-picker select').first().selectOption(d.id)
     await page.locator('.jd-document-picker').getByRole('button',{name:'打开',exact:true}).click()
     const conversion=page.getByRole('region',{name:'文书转换'})
     await conversion.getByRole('button',{name:'本机转 PDF'}).click()
     await conversion.getByRole('button',{name:'下载转换 PDF'}).waitFor({timeout:65000})
     console.log('UI DOCX local PDF ok')
     await mount('case-intake')
     const panel=page.getByRole('region',{name:'批量转换'})
     await panel.getByRole('checkbox',{name:/归档.zip/}).check()
     await panel.getByRole('combobox').selectOption('extract')
     const [started]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/material-jobs/start')),panel.getByRole('button',{name:'开始批量转换'}).click()])
     const startedId=(await started.json()).job.id
     const latest=panel.locator('details').filter({hasText:startedId.slice(0,8)})
     await latest.getByRole('button',{name:'下载 ZIP · 2 件'}).waitFor({timeout:60000})
     assert.match(await latest.innerText(),/a\/合同.pdf/)
     assert.match(await latest.innerText(),/b\/合同.pdf/)
     const [bundle]=await Promise.all([page.waitForEvent('download'),latest.getByRole('button',{name:'下载 ZIP · 2 件'}).click()])
     assert.equal(readFileSync(await bundle.path()).subarray(0,2).toString(),'PK')
     console.log('UI conversion ZIP ok')
     await page.goto('about:blank')
     await rig.host.disposeAllAsync()
     await launch(0)
     await rig.reopen()
     assert.deepEqual(await launch(4),snapshot)
     await legacy()
     assert.deepEqual(errors,[])
   }finally{await browser.close()}
 }
 await lifecycle(rig)
    assert.equal((await status(killed.id)).job.status,'cancelled')
    assert.deepEqual(await download(killed,killed.items[0]),sample('png'))
    const idle=await health()
    assert.equal(idle.active+idle.queued,0)
  }finally{
    try{await rig?.close()}finally{
      Socket.prototype.connect=connect;globalThis.fetch=original;setGlobalDispatcher(dispatcher);await mock.close()
      for(const [k,v] of old){if(v===undefined)delete process.env[k];else process.env[k]=v}
    }
  }
})
