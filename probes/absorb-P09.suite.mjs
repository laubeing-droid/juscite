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

section('P09-W50','图表目录、Mermaid 与地理标注',async()=>{
  const {default:assert}=await import('node:assert/strict')
  const {absorbRig}=await import('./absorb-rig.mjs')
  const {join}=await import('node:path')
  const {readFileSync,existsSync,readdirSync,writeFileSync}=await import('node:fs')
  const {createRequire}=await import('node:module')
  const {spawnSync}=await import('node:child_process')
  const {geocode}=await import('../plugins/dsh-engine/viz/geo.js')
  let rig,browser,allowed=true
  const prior=process.env.JUSCITE_VIZ_DIR
  delete process.env.JUSCITE_VIZ_DIR
  const saved=process.env.JUSCITE_SKILL_ROOTS
  const credential=new Map()
  rig=await absorbRig({plugins:['viz'],domain:'viz',prefix:'charts-',assertOutbound(){throw Error('offline')},
    keychain:{get:async k=>credential.get(k),set:async(k,v)=>credential.set(k,v),delete:async k=>credential.delete(k)},
    extra:async(req,res,url)=>{
      const value=url.pathname.endsWith('/access/authorize')?{ok:allowed,authenticated:true,localOwner:true,principalId:'synthetic'}:
        url.pathname==='/v1/runtime/info'?{sandboxMode:'danger-full-access'}:
        url.pathname.startsWith('/v1/threads/')?{id:url.pathname.split('/').at(-1),workspace:rig.root}:null
      if(!value)return false
      res.end(JSON.stringify(value));return true
    }})
  try{
    const repo=process.env.JUSCITE_BUILD_REPO||rig.repo
    const skills=join(repo,'packaging/assets-src/skills')
    process.env.JUSCITE_SKILL_ROOTS=skills
    const files=join(skills,'viz-legal-chart-master/examples')
    const example=type=>JSON.parse(readFileSync(join(files,readdirSync(files).find(f=>f.startsWith(type+'-'))),'utf8'))
    const threadId='synthetic-50',call=(action,input={})=>rig.api('/charts',{threadId,action,...input})
    const error=async(action,input,status=400)=>{
      const r=await rig.request('/charts',{threadId,action,...input});assert.equal(r.status,status,JSON.stringify(r.body));return r.body.message
    }
    const {charts}=await call('catalog')
    assert.equal(Object.keys(charts).length,17)
    assert.match(await error('validate',{spec:{chart:'unknown'}}),/unsupported/)
    assert.match(await error('validate',{spec:{...example('bar'),n:'10'}}),/chart_schema_invalid.*n/)
    const start=async(chartSpec,more={})=>(await rig.api('/viz/start',{threadId,chartSpec,confirmed:true,...more})).runId
    const fetchFile=async(id,name)=>Buffer.from((await rig.api('/viz/artifact?encoding=base64&threadId='+threadId+'&runId='+id+'&name='+name)).contentBase64,'base64')
    async function run(spec,expected='done'){
      const id=await start(spec)
      for(let count=0;count<450;count++){
        await new Promise(resolve=>setTimeout(resolve,100))
        const record=await rig.api('/viz/status?threadId='+threadId+'&runId='+id)
        if(record.status==='running')continue
        assert.equal(record.status,expected,JSON.stringify(record))
        if(expected==='done'){
          assert.ok(record.guards.elements>0&&record.guards.width>0&&record.guards.height>0)
          assert.deepEqual(record.guards.problems,[])
          assert.ok(Array.isArray(record.guards.warnings))
          assert.match((await fetchFile(id,'chart.svg')).toString(),/<svg[\s>]/)
          assert.equal((await fetchFile(id,'chart.pptx')).toString('ascii',0,2),'PK')
          assert.deepEqual(JSON.parse((await fetchFile(id,'spec.json')).toString()),spec)
        }
        return record
      }
      throw Error('chart_probe_timeout')
    }
    const results={}
    for(const id of Object.keys(charts)){
      const spec=example(id)
      assert.equal((await call('validate',{spec})).chart,id)
      const record=await run(spec)
      results[id]=record.runId
      console.log('CHART',id,record.status,record.guards.elements,JSON.stringify(record.guards.warnings))
    }
    const python=join(repo,'packaging/assets-src/office-runtime/python/python.exe')
    const verify=spawnSync(python,['-I','-B','-X','utf8','-c',[
      'import json,sys,xml.etree.ElementTree as ET','from pathlib import Path','from pptx import Presentation',
      'for chart,run in json.loads(sys.argv[1]).items():',
      ' p=Path(sys.argv[2])/run',
      ' assert ET.parse(p/"chart.svg").getroot().tag.endswith("svg")',
      ' slides=Presentation(p/"chart.pptx").slides',
      ' assert len(slides) and any(s.has_text_frame and s.text for s in slides[0].shapes), chart'
    ].join('\n'),JSON.stringify(results),join(rig.root,'viz-runs')],{windowsHide:true,encoding:'utf8'})
    assert.equal(verify.status,0,verify.stderr)
    const spec={chart:'bar',title:'增长60%',scope:'合成',source:'材料甲',unit:'件',n:26,data:{items:[{id:'x',label:'甲',value:10},{id:'y',label:'乙',value:16}]}}
    assert.match((await run({...spec,title:'增长9876%'},'failed')).stderrTail,/9876/)
    assert.match(JSON.stringify((await run(spec)).guards.warnings),/时序语义待核/)
    const ds=example('dataset')
    ds.title='合成逐件统计'
    delete ds.emphasis
    ds.dataset.rows[1]['编号']=ds.dataset.rows[0]['编号']
    const {trace,duplicates}= (await run(ds)).guards
    assert.equal(duplicates.length,1)
    assert.ok(trace.dropped.length&&Object.values(trace.cells).some(c=>c.refs?.length))
    ds.dataset.rows=[ds.dataset.rows[0]]
    await run(ds)
    ds.dataset.rows=[{'编号':'合成无类目'}]
    assert.match((await run(ds,'failed')).stderrTail,/没有|不剩|为空/)
    for(const value of [-5,0]){
      const interval=example('interval')
      interval.title='合成区间'
      for(const item of interval.data.items)Object.assign(item,{from:value,mid:0,to:value===0?0:5})
      await run(interval)
    }
    const db=example('dumbbell')
    db.title='合成对照'
    db.data.items[0].to=125
    await run(db)
    const runId=await start(spec)
    assert.equal((await rig.api('/viz/cancel',{threadId,runId})).status,'cancelled')
    assert.equal((await rig.request('/viz/status?threadId=other&runId='+runId)).status,404)
    await rig.reopen()
    const latest=await call('open',{kind:'catalog'})
    assert.equal(latest.result.spec.chart,'dumbbell')
    assert.ok((await fetchFile(latest.result.record.runId,'chart.svg')).length)
    allowed=false
    await error('open',{kind:'catalog'},403)
    allowed=true


    const verifyMore=spawnSync(python,['-I','-B','-X','utf8','-c',[
      'import os,sys,math,json,types,xml.etree.ElementTree as E',
      'from pathlib import Path',
      'sys.path.insert(0,sys.argv[1]);import make,render',
      'root=Path(sys.argv[2]);runs=json.loads(sys.argv[3])',
      'def tags(kind,role): return [x for x in E.parse(root/runs[kind]/"chart.svg").iter() if x.get("data-role")==role]',
      'assert any(float(a.get("data-value"))==0 for a in tags("bar","axis"))',
      'ratios=[float(a.get("data-r"))**2/float(a.get("data-value")) for a in tags("rose","sector") if float(a.get("data-value"))>0]',
      'assert len(ratios)>=3 and math.isclose(max(ratios),min(ratios),rel_tol=.01)',
      'os.chdir(root/runs["bar"]);svg,rep=make.build("spec.json")',
      'args=types.SimpleNamespace(fonts="safe",profile=None)',
      'def fail(*args): raise OSError("synthetic_png")',
      'render.svg_to_png=fail',
      'files,failed,notes=make.publish(svg,rep,"optional",{"svg","pptx","png"},args)',
      'assert len(files)==2 and not failed and "synthetic_png" in str(notes) and not Path("optional.png").exists()',
      'old=Path("optional.svg");old.write_text("original")',
      'replace=os.replace',
      'def stop(a,b):',
      ' if str(b).endswith(".pptx"): raise OSError("synthetic_second_file")',
      ' return replace(a,b)',
      'os.replace=stop',
      'try: make.publish(svg,rep,"optional",{"svg","pptx"},args)',
      'except OSError as e: assert "synthetic_second_file" in str(e)',
      'else: raise AssertionError("rollback was not exercised")',
      'assert old.read_text()=="original"',
      'try: make.publish(svg,rep,"../outside",{"svg"},args)',
      'except OSError: pass',
      'else: raise AssertionError("outside")',
      'print("baseline area optional PNG rollback path PASS")'
    ].join('\n'),join(skills,'viz-legal-chart-master/scripts'),join(rig.root,'viz-runs'),JSON.stringify(results)],
    {windowsHide:true,encoding:'utf8',cwd:rig.root})
    assert.equal(verifyMore.status,0,verifyMore.stderr)
    console.log(verifyMore.stdout)
    const {execute,prepare}=await import('../plugins/dsh-engine/viz/upstream/viz/run.js')
    const plan=prepare({skill:'viz-legal-chart-master',args:['--check']},rig.root,crypto.randomUUID())
    const record={started:Date.now(),stdoutTail:'',stderrTail:''}
    await execute({...plan,timeout:0.001},record,new AbortController())
    assert.equal(record.error,'viz_timeout')
    assert.equal(record.status,'failed')

    const pin={name:'A',source:'manual',document:'A',quote:'原文',band:'country',lat:30,lng:179}
    const rows=[pin,{...pin,name:'B'},{...pin,name:'C',document:'B',lng:-179},
      {...pin,band:'state',name:'State',document:'S'},{...pin,band:'city',name:'City',document:'C'},
      {...pin,source:'confirmed',name:'missing',lat:null,lng:null}]


    const {createServer}=await import('node:http')
    const hits=[]
    const server=createServer((req,res)=>{
      const url=new URL(req.url,'http://127.0.0.1')
      hits.push({path:url.pathname,query:Object.fromEntries(url.searchParams),key:req.headers['subscription-key']})
      const name=url.searchParams.get('address')??url.searchParams.get('query')
      if(name==='abort')return
      if(name==='missing'){res.writeHead(503);res.end();return}
      const google=url.pathname.endsWith('/json')
      res.end(JSON.stringify(google?(name==='fallback'?{status:'ZERO_RESULTS'}:{status:'OK',results:[{
        formatted_address:'A1',geometry:{location:{lat:43,lng:-120}}}]}):{features:[{geometry:{coordinates:[123,-21]},
        properties:{address:{formattedAddress:'B2'}}}]}))
    })
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    try{
      const services={getSecret:async provider=>provider+'-fake',assertOutbound:domain=>{
        assert.ok(['maps.googleapis.com','atlas.microsoft.com'].includes(domain))
      },fetchImpl:(url,opts)=>fetch('http://127.0.0.1:'+server.address().port+url.pathname+url.search,opts),
        recheck:async()=>{},signal:new AbortController().signal}
      const input={confirmed:true,pins:[pin,...['google','fallback','missing'].map(name=>({...rows.at(-1),name}))]}
      const r=await geocode(input,services)
      assert.equal(r.requests,5);assert.equal(r.success,2);assert.equal(r.unencoded,1)
      assert.deepEqual(r.pins.map(p=>[p.canonical_name,p.lat,p.lng]),[['A',30,179],['A1',43,-120],['B2',-21,123],['missing',null,null]])
      assert.equal(hits.length,5)
      assert.deepEqual(hits[0].query,{address:'google',key:'google-fake'})
      assert.deepEqual(hits[2].query,{query:'fallback','api-version':'2023-06-01'})
      assert.equal(hits[2].key,'azure-fake')
      assert.equal(JSON.stringify(r).includes('fake'),false)
      const other=await geocode({...input,provider:'azure'},services)
      assert.equal(other.pins[1].canonical_name,'B2')
      assert.equal(other.requests,4)
      const controller=new AbortController()
      const op=geocode({confirmed:true,pins:[pin,{...rows.at(-1),name:'abort'}]},{...services,signal:controller.signal})
      setTimeout(()=>controller.abort(),70)
      const cancelled=await op
      assert.ok(cancelled.cancelled&&cancelled.pins[0].geocoded)
    }finally{server.closeAllConnections();server.close()}
    assert.match(await error('geo',{pins:rows,tile:'https://untrusted.invalid/{z}/{x}/{y}'}),/tile_denied/)
    assert.match(await error('geo',{pins:[{...pin,source:'guessed'}]}),/invalid_source/)
    assert.match(await error('mermaid-failfix',{origin:'X',source:'unknown'}),/unsupported/)
    assert.match(await error('mermaid-failfix',{origin:'X',source:'venn-beta\nset A: 1\nset B: 2'}),/intersection_required/)
    assert.match(await error('mermaid-failfix',{origin:'X',source:'venn-beta\nset A: 4\nset B: 7\nset C: 1\nunion A,B: 3'}),/intersection_required/)
    await call('credential',{provider:'google',secret:'test-only'})
    assert.ok([...credential.values()].includes('test-only'))
    await call('credential',{provider:'google',secret:''})
    assert.equal(credential.size,0)
    const offlineResult=await call('geo',{pins:rows})
    assert.equal(offlineResult.requests,0);assert.equal(offlineResult.unencoded,1)
    const unavailable=await call('geo',{pins:rows,confirmed:true})
    assert.equal(unavailable.requests,0)
    assert.equal(unavailable.pins[0].lat,30)
    assert.equal(unavailable.pins.at(-1).lat,null)
    await rig.reopen()
    assert.equal((await call('open',{kind:'geo'})).result.pins.length,rows.length)
    assert.equal((await call('open',{kind:'geo',threadId:'other'})).result,null)
    console.log('GEO HTTP fallback, cancellation, credentials, offline, reopen PASS')


    const shell=join(repo,'shell-source')
    const {build}=createRequire(join(shell,'package.json'))('esbuild')
    const {chromium}=createRequire(join(repo,'../.tools/package.json'))('playwright-core')
    const cache=join(process.env.LOCALAPPDATA,'ms-playwright')
    const executablePath=existsSync(chromium.executablePath())?undefined:readdirSync(cache).filter(s=>s.startsWith('chromium_headless_shell-')).sort().reverse()
      .map(s=>join(cache,s,'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync)
    browser=await chromium.launch({headless:true,executablePath})
    const page=await browser.newPage({acceptDownloads:true,reducedMotion:'reduce'})
    page.setDefaultTimeout(9000)
    const errors=[],external=[]
    page.on('pageerror',e=>{console.log('PAGE',e.message.slice(0,240));errors.push(e.message)})
    await page.route(/^https?:/,route=>{external.push(route.request().url());return route.abort()})
    await page.exposeFunction('chartTransport',async(path,method,body)=>{
      assert.ok(path.startsWith('/v1/dsh/plugin-api/api/juscite-viz/'))
      const response=await fetch(rig.base+path,{method,body,headers:{'content-type':'application/json'}})
      return {body:await response.text(),ok:response.ok}
    })
    const harness=await build({stdin:{resolveDir:shell,contents:[
      "import React from 'react';import * as dom from 'react-dom';import * as jsx from 'react/jsx-runtime';import {createRoot} from 'react-dom/client';",
      "import {renderMermaid} from './src/renderer/src/components/chat/MermaidDiagram.tsx';",
      "window.jusciteRuntimeRequest=window.chartTransport;window.calls=0;",
      "const renderer={render:(source,id)=>{window.calls++;return renderMermaid(source,'light',id)}};",
      "window.__ModuleLoader__={load:({factory})=>factory(id=>({react:React,'react-dom':dom,'react/jsx-runtime':jsx,'juscite/mermaid':renderer})[id]).apply({effect:fn=>fn(),slots:{register:(d,page)=>{if(d.id==='case-visualization')createRoot(document.getElementById('root')).render(React.createElement(page,{activeThreadId:'synthetic-50'}))}}})}"
    ].join('\n')},bundle:true,jsx:'automatic',platform:'browser',write:false,define:{'process.env.NODE_ENV':'"production"'}})
    await page.route(rig.base+'/chart-probe',route=>route.fulfill({contentType:'text/html',body:'<div id="root"></div>'}))
    await page.goto(rig.base+'/chart-probe')
    await page.addScriptTag({content:harness.outputFiles[0].text})
    await page.addScriptTag({content:readFileSync(join(repo,'plugins/dsh-engine/viz/client.js'),'utf8')})
    const ui=page.locator('.jv-directory'),button=name=>ui.getByRole('button',{name,exact:true})
    const click=async name=>button(name).click()
    await click('Mermaid 图')
    const text=ui.getByLabel('Mermaid 源文')
    await ui.getByLabel('来源说明').fill('合成卷宗甲')
    const svg=ui.getByAltText('当前图件')
    const render=async source=>{
      await text.fill(source)
      assert.equal(await svg.count(),0)
      await click('渲染并保存')
      await ui.locator('img,[role=alert]').first().waitFor()
      assert.equal(await ui.locator('[role=alert]').first().textContent({timeout:100}).catch(()=>''),'',source+'\n'+(await ui.innerText()).slice(0,320))
      assert.ok(await svg.evaluate(async el=>{await el.decode();return el.naturalWidth>0}))
      assert.equal(await text.inputValue(),source)
    }
    for(const source of ['flowchart LR\n A[甲123] --> B[乙]','graph TD\n A-->B','LR\n subgraph 中文标签（合成）\n A-->B\n end','TD\n A-->B',
      'sequenceDiagram\n A->>B: Pay 123','classDiagram\n class Account','gantt\n dateFormat YYYY-MM-DD\n section Test\n Task :2026-01-01, 2d',
      'pie\n "A" : 4\n "B" : 6','radar-beta\n axis a, b, c\n curve x{1,2,3}','sankey-beta\n\nA,B,4\nB,C,4',
      'mindmap\n root\n  A\n  B','venn-beta\n set A: 10\n set B: 8\n union A,B: 3']){
      await render(source)
      const calls=await page.evaluate(()=>window.calls)
      await click('渲染并保存')
      await page.waitForFunction(()=>!document.querySelector('.jv-directory textarea').disabled)
      assert.equal(await page.evaluate(()=>window.calls),calls)
      const result=JSON.parse(await ui.locator('details pre').textContent())
      if(source.startsWith('flowchart')){assert.ok(!result.repaired);assert.match(result.svg,/甲123/)}
      if(/^(LR|TD)\n/.test(source))assert.equal(result.repaired,true)
      const [download]=await Promise.all([page.waitForEvent('download'),click('下载 SVG')])
      const bytes=readFileSync(await download.path(),'utf8')
      assert.match(bytes,/<svg\b/)
      assert.match(bytes,/<(?:path|rect|circle|text|line|polygon)\b/)
      await text.fill('unsupported')
      assert.ok(await button('渲染并保存').isDisabled())
      await click('重开 Mermaid 图')
      await svg.waitFor()
      assert.equal(await text.inputValue(),source)
      console.log('MERMAID',source.split('\n')[0],bytes.length)
    }
    await text.fill('flowchart LR\n A-->|bad')
    await click('渲染并保存')
    await ui.locator('[role=alert]').waitFor()
    assert.match(await ui.locator('[role=alert]').textContent(),/line\s+\d+/i)
    assert.equal(await svg.count(),0)
    await render('flowchart LR\n A-->B')
    await click('地理标注图')
    await ui.getByLabel(/标注表 JSON/).fill(JSON.stringify(rows))
    await click('离线保存地图')
    await ui.locator('.jv-bubble').first().waitFor()
    assert.match(await ui.innerText(),/3 条标注 · 2 份文书/)
    await click('省州');await ui.getByText(/省州 · 1 条标注/).waitFor()
    await click('城市');await ui.getByText(/城市 · 1 条标注/).waitFor()
    await button('City · C').press('Enter')
    assert.match(await ui.locator('blockquote').innerText(),/原文/)
    const [download]=await Promise.all([page.waitForEvent('download'),click('下载离线地图 HTML')])
    const offline=await browser.newPage()
    await offline.context().setOffline(true)
    await offline.setContent(readFileSync(await download.path(),'utf8'))
    await offline.getByText('放大').click()
    assert.equal(await offline.locator('svg').evaluate(el=>el.style.width),'200%')
    await offline.locator('a').first().press('Enter')
    assert.match(await offline.locator('li').first().innerText(),/原文/)
    await offline.close()
    await ui.getByLabel(/标注表 JSON/).fill(JSON.stringify(rows.filter(r=>r.band==='city')))
    await click('离线保存地图')
    await ui.getByText(/城市 · 1 条标注/).waitFor()
    for(let i=0;i<7;i++)await ui.locator('.leaflet-control-zoom-out').click()
    await ui.getByText(/层没有数据/).waitFor()
    await click('图表目录')
    await button('重开最近图表').waitFor()
    assert.equal(await ui.locator('select option').count(),17)
    await click('重开最近图表')
    await svg.waitFor()
    await ui.locator('input[type=checkbox]').check()
    await click('校验并出图')
    await ui.getByText('任务状态 · done').waitFor()
    assert.deepEqual(errors,[])
    assert.deepEqual(external,[])


    console.log('P09-W50 directory, Mermaid and offline map UI PASS')
  }finally{
    if(browser)await browser.close()
    await rig.close()
    if(saved===undefined)delete process.env.JUSCITE_SKILL_ROOTS
    else process.env.JUSCITE_SKILL_ROOTS=saved
    if(prior===undefined)delete process.env.JUSCITE_VIZ_DIR
    else process.env.JUSCITE_VIZ_DIR=prior
  }
})
