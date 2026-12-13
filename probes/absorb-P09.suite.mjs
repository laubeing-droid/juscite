/** P09 组吸收套件：每个施工包一段，按登记顺序跑；整组跑法 node probes/absorb-run.mjs P09。 */
import { section } from './absorb-suite.mjs';
// 各施工包在文件末尾追加一段：section('<包号>', '<标题>', async () => { ... });

section('P09-W04','案件图 · 提案、版本与五视图',async()=>{
  const {default:assert}=await import('node:assert/strict')
  const {absorbRig}=await import('./absorb-rig.mjs')
  const {createCaseGraphService}=await import('../plugins/dsh-engine/viz/case-graph.js')
  const {NODE_KINDS,EDGE_KINDS,VIEW_KINDS}=await import('../plugins/dsh-engine/viz/upstream/case-ref/types.ts')
  const {join}=await import('node:path')
  const {readFileSync,existsSync,readdirSync}=await import('node:fs')
  const {createRequire}=await import('node:module')
  const caseId='case-v04',ref={document_id:'synthetic-v04',filename:'合成判决',locator:'1',revision:1,quote:'原审认为甲已付款'}
  const doc={id:ref.document_id,title:ref.filename,revision:1,case_id:caseId,content:ref.quote+'。本院不予采信。'}
  const nodes=NODE_KINDS.map((kind,i)=>({kind,id:'n'+i,label:i===1?'原审认为甲已付款':i===7?'本院不予采信':i===0||i===10?'同名':'节点'+i,
    status:i===1?'disputed':'unknown',source_refs:[ref],provenance:'user',importance:['critical','normal','context'][i%3]}))
  Object.assign(nodes[1],{fact_ref:'FID-SYN-1',basisRevision:1,date_label:'约春季',source_refs:[ref,{...ref,quote:'本院不予采信'}]})
  nodes[0].locked_fields=['label'];nodes[8].amount=-20
  const edges=EDGE_KINDS.map((kind,i)=>({kind,id:'e'+i,source:'n7',target:'n3',status:'disputed',source_refs:[ref],provenance:'user'}))
  edges[0].locked_fields=['status']
  const dataset={id:'d',title:'合成金额',columns:[{key:'who',label:'人',type:'text'},{key:'when',label:'期',type:'text'},{key:'value',label:'金额',type:'number'}],
    rows:[{who:'同名',when:'甲',value:-20},{who:'同名',when:'乙',value:null},{who:'丙',when:'丙',value:12}],source_refs:[ref]}
  const views=VIEW_KINDS.map(kind=>({kind,id:kind,title:'图-'+kind,config:{},...(['bar','line','heatmap','bar_table'].includes(kind)?{dataset_id:'d'}:{})}))
  const graph={case_id:caseId,title:'合成案件板',schema_version:1,summary:'',nodes,edges,datasets:[dataset],views}
  const patch=(rev,changes)=>({base_revision:rev,summary:'合成变更',upsert_nodes:[],upsert_edges:[],upsert_datasets:[],upsert_views:[],
    remove_node_ids:[],remove_edge_ids:[],remove_dataset_ids:[],remove_view_ids:[],...changes})
  let modelText,resolveCount=0
  const priorDir=process.env.JUSCITE_VIZ_DIR
  delete process.env.JUSCITE_VIZ_DIR
  const rig=await absorbRig({plugins:['viz'],domain:'viz',extra:async(req,res,url)=>{
    const p=url.pathname
    if(p.endsWith('/case-graph/resolve'))resolveCount++
    const send=data=>{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(data));return true}
    if(p.endsWith('/workbench/case'))return send({case:{id:caseId}})
    if(p.endsWith('/documents/get'))return send({document:doc})
    if(p==='/v1/threads'||p==='/v1/threads/visual')return send({id:'visual',caseId})
    if(p==='/v1/threads/visual/turns')return send({id:'assistant'})
    if(p==='/v1/threads/visual/turns/assistant')return send({id:'assistant',threadId:'visual',status:'completed',items:[{kind:'assistant_text',text:modelText}]})
    return false
  }})
  let browser
  try{
    const path='/case-graph/'
    const get=()=>rig.api(path+'get',{caseId})
    const first=(await get()).workspace
    const binding={caseId,workspaceId:first.id,expectedRevision:1}
    const saved=await Promise.all([1,2].map(()=>rig.request(path+'save',{...binding,graph})))
    assert.deepEqual(saved.map(s=>s.status).sort(),[200,409])
    assert.equal((await get()).workspace.revision,2)
    assert.equal((await rig.request(path+'save',{...binding,expectedRevision:2,graph:{...graph,case_id:'other'}})).status,400)
    assert.equal((await rig.request(path+'get',{caseId:'foreign'})).status,403)
    const store=createCaseGraphService(join(rig.root,'graph-history'))
    const base={caseId,workspaceId:(await store('get',{caseId})).workspace.id,expectedRevision:1}
    const latest=await store('save',{...base,graph})
    base.expectedRevision=2
    const propose=async changes=>(await store('propose',{...base,patch:patch(2,changes)})).proposals.at(-1)
    const accept=async (proposal,acceptedPatch=proposal.patch,extra={})=>store('resolve',{...base,proposalId:proposal.id,action:'accept',acceptedPatch,...extra})
    await assert.rejects(store('propose',{...base,patch:patch(1,{remove_node_ids:['n2']})}),/revision_conflict/)
    await assert.rejects(store('save',{...base,workspaceId:'wrong',graph}),/工作区/)
    await assert.rejects(store('save',{...base,graph:{...graph,nodes:[{...nodes[1],kind:'issue'}]}}),/底稿/)
    for(const target of ['n0','n7'])await assert.rejects(accept(await propose({remove_node_ids:[target]})),/锁定/)
    const add={...nodes[2],id:'new'}
    const edge={...edges[2],id:'next',source:add.id}
    const dependency=await propose({upsert_nodes:[add],upsert_edges:[edge]})
    await assert.rejects(accept(dependency,patch(2,{upsert_edges:[edge]})),/依赖/)
    await assert.rejects(accept(dependency,patch(2,{})),/勾选/)
    await assert.rejects(accept(dependency,patch(2,{upsert_nodes:[{...add,label:'篡改'}]})),/子集/)
    await assert.rejects(accept(dependency,dependency.patch,{proposalId:'other'}),/提案/)
    const amount={...nodes[8],amount:-31}
    const proposal=await propose({upsert_nodes:[amount,{...nodes[2],source_refs:[]}]})
    assert.deepEqual((await store('get',{caseId})).workspace,latest.workspace)
    const resolved=await accept(proposal,patch(2,{upsert_nodes:[amount]}))
    assert.equal(resolved.workspace.graph.nodes[8].amount,-31)
    assert.deepEqual(resolved.workspace.graph.nodes[2],nodes[2])
    assert.equal(resolved.proposals.at(-1).rejected.upsert_nodes.length,1)
    const restored=await store('restore',{...base,expectedRevision:3,revision:2})
    assert.equal(restored.workspace.revision,4)
    assert.equal(restored.workspace.graph.nodes[8].amount,-20)
    assert.equal(restored.workspace.graph.nodes[1].fact_ref,'FID-SYN-1')
    for(let i=0;i<122;i++){
      const current=(await store('get',{caseId})).workspace
      const next=await store('save',{...base,expectedRevision:current.revision,graph:i<101?{...graph,title:String(i)}:current.graph,layout:{x:i}})
      if(i===121){
        assert.equal(next.history.filter(r=>r.kind==='layout').length,20)
        assert.equal(next.history.filter(r=>r.kind==='semantic').length,100)
      }
    }
    await rig.host.disposeAllAsync()
    assert.ok(!rig.host.connectionFetchResolve('/api/juscite-viz/case-graph/get'))
    await rig.reopen()
    assert.equal((await get()).workspace.revision,2)
    assert.equal((await get()).anchors[0].status,'located')
    const repo=process.env.JUSCITE_BUILD_REPO||rig.repo
    const shell=join(repo,'shell-source')
    const {build}=createRequire(join(shell,'package.json'))('esbuild')
    const {chromium}=createRequire(join(repo,'../.tools/package.json'))('playwright-core')
    const cache=join(process.env.LOCALAPPDATA,'ms-playwright')
    const executablePath=existsSync(chromium.executablePath())?undefined:readdirSync(cache).filter(s=>s.startsWith('chromium_headless_shell-')).sort().reverse()
      .map(s=>join(cache,s,'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync)
    browser=await chromium.launch({headless:true,executablePath})
    const page=await browser.newPage({viewport:{width:1550,height:900},acceptDownloads:true})
    const errors=[]
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
    await page.exposeFunction('graphTransport',async(path,method,body)=>{
      if(!path.startsWith('/v1/'))throw Error('不允许外部目标')
      const response=await fetch(rig.base+path,{method,body,headers:{'content-type':'application/json'}})
      return {body:await response.text(),ok:response.ok}
    })
    const harness=await build({stdin:{resolveDir:shell,contents:"import React from 'react';import * as dom from 'react-dom';import * as jsx from 'react/jsx-runtime';import {createRoot} from 'react-dom/client';window.jusciteRuntimeRequest=window.graphTransport;window.__ModuleLoader__={load:({factory})=>factory(id=>({react:React,'react-dom':dom,'react/jsx-runtime':jsx})[id]).apply({effect:fn=>fn(),slots:{register:(d,page)=>{if(d.id==='case-visualization')createRoot(document.getElementById('root')).render(React.createElement(page,{navigationTarget:{caseId:'case-v04'}}))}}})}"},bundle:true,platform:'browser',write:false})
    const client=readFileSync(join(rig.repo,'plugins/dsh-engine/viz/client.js'),'utf8')
    assert.equal(client.split('window.__ModuleLoader__.load(').length,2)
    await page.setContent('<div id="root" style="height:850px"></div>')
    await page.addScriptTag({content:harness.outputFiles[0].text})
    await page.addScriptTag({content:client})
    page.setDefaultTimeout(10000)
    const button=name=>page.getByRole('button',{name,exact:true})
    const open=async kind=>{
      await page.locator('nav button').filter({hasText:'图-'+kind}).first().click()
      await page.locator('main[data-view="'+kind+'"] [data-visual-export-root]').waitFor()
    }
    await page.getByRole('heading',{name:graph.title}).waitFor()
    assert.equal(resolveCount,0)
    await open('timeline')
    await page.locator('main').getByText(nodes[1].label,{exact:true}).click()
    await button('打开材料 合成判决').first().click()
    await page.getByRole('dialog').getByText(/本院不予采信/).waitFor()
    await button('关闭原文').click()
    for(const kind of ['relationship','evidence_matrix','bar','bar_table'])await open(kind)
    assert.match(await page.locator('main').innerText(),/未知/)
    assert.match(await page.locator('main').innerText(),/-20/)
    assert.equal((await get()).workspace.revision,2)
    const submit=async text=>{
      modelText=text
      await button('让 AI 调整').click()
      await page.getByLabel('AI 修改要求',{exact:true}).fill('合成调整')
      await button('生成待审提案').click()
    }
    await submit(JSON.stringify(patch(2,{upsert_nodes:[amount,{...nodes[2],status:'our_claim'}]})))
    const review=page.getByLabel('AI 变更审查',{exact:true})
    await review.waitFor()
    assert.equal(resolveCount,0)
    assert.ok(await button('应用 0 项变更').isDisabled())
    assert.match(await review.innerText(),/-31/)
    await review.getByRole('checkbox').first().check()
    await button('应用 1 项变更').click()
    await page.getByText(/工作台，修订 3/).waitFor()
    assert.equal(resolveCount,1)
    assert.equal((await get()).workspace.graph.nodes[8].amount,-31)
    await submit(JSON.stringify(patch(3,{upsert_nodes:[add],upsert_edges:[edge]})))
    await review.waitFor()
    await review.getByRole('checkbox').last().check()
    await review.getByRole('alert').waitFor()
    assert.ok(await button('应用 1 项变更').isDisabled())
    await button('拒绝本次建议').click()
    await review.waitFor({state:'detached'})
    assert.equal((await get()).proposals.at(-1).status,'rejected')
    await submit('bad json')
    await page.getByText(/提案未生成，案件图未变更/).waitFor()
    assert.equal((await get()).workspace.revision,3)
    const download=async name=>{
      await button('导出').click()
      const [download]=await Promise.all([page.waitForEvent('download',{timeout:45000}),page.getByRole('menuitem',{name}).click()])
      return readFileSync(await download.path())
    }
    const png=await download('当前视图 PNG')
    assert.equal(png.subarray(1,4).toString(),'PNG')
    const pdf=await download('全部视图 PDF')
    assert.equal(pdf.subarray(0,5).toString(),'%PDF-')
    assert.equal(JSON.parse((await download('结构数据 JSON')).toString()).revision,3)
    const md=(await download('复核稿 Markdown')).toString()
    assert.match(md,/来源索引/);assert.match(md,/FID-SYN-1/);assert.doesNotMatch(md,/可再审/)
    await open('timeline')
    await page.locator('main').getByText(nodes[1].label,{exact:true}).click()
    const editor=page.getByLabel('节点标题',{exact:true})
    await editor.fill('合成编辑节点')
    await button('撤销').click()
    assert.equal(await editor.inputValue(),nodes[1].label)
    await button('重做').click()
    assert.equal(await editor.inputValue(),'合成编辑节点')
    await button('保存修改').click()
    await page.getByText(/工作台，修订 4/).waitFor()
    assert.equal((await get()).workspace.graph.nodes[1].label,'合成编辑节点')
    await open('relationship')
    const rect=await page.locator('.react-flow__node').first().boundingBox()
    await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2)
    await page.mouse.down()
    await page.mouse.move(rect.x+rect.width/2+30,rect.y+rect.height/2+30,{steps:10})
    await page.mouse.up()
    await page.getByText(/工作台，修订 5/).waitFor()
    assert.ok(Object.keys((await get()).workspace.layout.positions_by_view.relationship).length)
    assert.deepEqual(errors,[])
    console.log('V04 版本与锁、人审、五视图、来源、PNG/PDF/JSON/MD',png.length,pdf.length)
  }finally{
    if(browser)await browser.close()
    await rig.close()
    if(priorDir===undefined)delete process.env.JUSCITE_VIZ_DIR
    else process.env.JUSCITE_VIZ_DIR=priorDir
  }
})
