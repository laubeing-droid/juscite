#!/usr/bin/env node
/** Real isolated DSH/P/Office-Python checks for #128. No competitor code or real material. */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { fileURLToPath } from 'node:url'
import { openStore } from '../runtime/dist/store/db.js'
import { EventBus } from '../runtime/dist/server/events.js'
import { ApprovalGate } from '../runtime/dist/server/approval-gate.js'
import { UserInputGate } from '../runtime/dist/server/user-input-gate.js'
import { DshPluginHost } from '../runtime/dist/host/dsh/host.js'
import { normalizeTimelineInput, layoutTimelineScene, timelinePlan } from '../plugins/dsh-engine/cases/viz/timeline.js'
import { sceneFromSvg } from '../plugins/dsh-engine/cases/viz/scene.js'
import { makeChecks, REPO_ROOT as repo } from './rig.mjs'
if (process.argv[2] !== '--worker') {
  const owned = mkdtempSync(join(tmpdir(), 'juscite-128-'))
  let status = 1
  try {
    const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]))
    Object.assign(env, { HOME: owned, USERPROFILE: owned, APPDATA: join(owned, 'roaming'), LOCALAPPDATA: join(owned, 'local'), JUSCITE_SKIP_LOCAL_ENV: '1' })
    const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--worker', owned], { env, windowsHide: true, stdio: 'inherit', timeout: 120000 })
    if (result.error) throw result.error
    status = result.status ?? 1
  } finally { assert.equal(dirname(resolve(owned)), resolve(tmpdir())); rmSync(owned, { recursive: true, force: true, maxRetries: 10 }) }
  process.exit(status)
}
const { check, finish } = makeChecks(), root = process.argv[3]
Object.assign(process.env, { JUSCITE_VIZ_DIR: join(root, 'artifacts'), DSH_HOME: root, JUSCITE_DATA_DIR: root,
  JUSCITE_OFFICE_PYTHON: join(repo, 'packaging/assets-src/office-runtime/python/python.exe') })
const store = openStore(join(root, 'host')), bus = new EventBus(store)
const host = new DshPluginHost({ dataDir: root, store, bus, gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto' })
const spawned = [], originalSpawn = childProcess.spawn
childProcess.spawn = function (...args) { const child = originalSpawn.apply(this, args); spawned.push(child); child.stderr?.on('data', chunk => process.stderr.write(chunk)); return child }; syncBuiltinESMExports()
let serial = 0
const sources = [{ sid: 's1', document: '合成合同与回执', locator: '第1页第2段', quote: '双方签订合同，交付设备，支付款项，合同履行期间。', medium: 'text' }]
const input = { title: '合成履约过程', protocol: 'capacity-v1', sources, events: [
  { id: 'e1', date: '2026-01-01', title: '签订合同', src_sids: ['s1'], factualState: 'occurred' },
  { id: 'e2', date: '2026-01-02', title: '交付设备', src_sids: ['s1'], factualState: 'occurred' },
  { id: 'e3', date: '2026-01-11', title: '支付款项', src_sids: ['s1'], factualState: 'occurred' },
] }
const run = async (name, args) => {
  const id = 'viz128-' + ++serial
  store.createThread({ id, title: id, status: 'idle', mode: 'agent' }); store.createTurn({ id: 'turn-' + id, thread_id: id, status: 'running' })
  return host.moduleHost().toolsOf('juscite.bridge.juscite-cases').find(row => row.name === name).run(args, { threadId: id, turnId: 'turn-' + id, mode: 'agent', callId: 'call-' + id })
}
const call = async (path, body) => {
  const url = new URL('http://127.0.0.1/api/juscite-viz/' + path), route = host.connectionFetchResolve(url.pathname)
  assert.ok(route, path)
  return route.fetch(new Request(url, { method: body === undefined ? 'GET' : 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) }))
}
try {
  const report = await host.mountPackage(join(repo, 'plugins/dsh-engine/cases'))
  check('mount', 'actual P package stages and mounts with the declared local dependencies', report.every(row => row.status === 'started'))
  const routes=host.connectionFetchRoutesList().filter(r=>r.path.startsWith('/api/juscite-viz/')).map(r=>r.path+' '+r.methods.join(',')).sort()
  const expectedTools=['render_timeline','render_relation_graph','render_flowchart','get_case_visualization','propose_case_visual_update','viz_run','viz_status','viz_check'].sort()
  const tools=host.moduleHost().toolsOf('juscite.bridge.juscite-cases').map(t=>t.name).filter(n=>expectedTools.includes(n)).sort()
  check('five-G2', 'all 27 /api/juscite-viz/* routes (incl. lazy client-bundle) and 8 exact viz tools on cases',
    JSON.stringify(routes)===JSON.stringify(['artifact GET,HEAD','artifacts GET,HEAD','backup-scope GET,HEAD','cancel POST','client-bundle GET,HEAD','render POST',
    'case-graph/get POST','case-graph/save POST','case-graph/proposals POST','case-graph/resolve POST','case-graph/restore POST','case-graph/export POST',
    'courseware/artifact GET,HEAD','courseware/command POST','courseware/start POST','courseware/status GET,HEAD,POST',
    'factboard/runs GET,HEAD','factboard/save POST',
    'viz-run/start POST','viz-run/cancel POST','viz-run/status GET','viz-run/artifact GET','viz-timeline/start POST','viz-timeline/command POST','viz-timeline/status GET,POST','viz-timeline/artifact GET,POST','charts POST'].sort().map(s=>'/api/juscite-viz/'+s)) &&
    JSON.stringify(tools)===JSON.stringify(expectedTools), JSON.stringify({routes,tools}))
  const normalized = normalizeTimelineInput(input), layout = layoutTimelineScene(normalized), points = layout.scene.filter(row => row.tag === 'circle').map(row => row.cx)
  check('date-proportion', 'axis spacing preserves the actual one-to-nine day interval ratio', Math.abs((points[2] - points[1]) / (points[1] - points[0]) - 9) < 1e-8)
  const plan = await run('render_timeline', { ...input, action: 'plan' })
  check('plan-no-files', 'first pass returns concrete per-item capacity and creates no artifacts', plan.plan.capacities.length === 3 && plan.files.length === 0 && !readdirSync(root).includes('artifacts'))
  check('capacity-same-geometry', 'plan and final input share the same slot geometry', JSON.stringify(plan.plan.capacities.map(row => row.geometry)) === JSON.stringify(layout.capacities.map(row => row.geometry)))
  const sparse = structuredClone(input); delete sparse.events[1].date
  check('numbered-auto', 'incomplete dates automatically choose a numbered axis without invented dates', layoutTimelineScene(normalizeTimelineInput(sparse)).mode === 'numbered')
  const nonoverlap = boxes => boxes.every((a, i) => boxes.slice(i + 1).every(b => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y))
  const numbered = { ...sparse, events: Array.from({ length: 12 }, (_, index) => ({ ...sparse.events[1], id: 'numbered-' + index })) }
  check('numbered-cards-fit', 'twelve undated cards remain fully inside the canvas without overlap', nonoverlap(layoutTimelineScene(normalizeTimelineInput(numbered)).nodes))
  const periods = { ...input, events: [input.events[1]], spans: [{ id: 'p1', start: '2026-01-01', end: '2026-01-11', endConvention: 'exclusive', title: '合同履行期间', src_sids: ['s1'], factualState: 'occurred' },
    { id: 'p2', start: '2026-01-02', end: '2026-01-07', endConvention: 'exclusive', title: '履行期间', src_sids: ['s1'], factualState: 'occurred' }] }
  const periodLayout = layoutTimelineScene(normalizeTimelineInput(periods)), bars = periodLayout.scene.filter(row => row.tag === 'rect' && row.fill === '#52525B')
  check('period-proportion', 'period lengths and overlapping positions preserve their declared date arithmetic', periodLayout.mode === 'periods' && Math.abs(bars[0].width / bars[1].width - 2) < 1e-8 && bars[1].x > bars[0].x && periodLayout.scene.some(row => row.tag === 'line' && row.dash))
  check('period-point-rows', 'period captions and point cards occupy separate complete rows', nonoverlap(periodLayout.nodes))
  const dual = structuredClone(input); dual.lanes = [{ id: 'a', label: '原告（已核身份）', confirmed: true }, { id: 'b', label: '被告（已核身份）', confirmed: true }]; dual.events[0].lane = 'a'; dual.events[1].lane = 'b'; dual.events[2].lane = 'a'
  const dualLayout = layoutTimelineScene(normalizeTimelineInput(dual))
  check('semantic-lanes', 'confirmed party lanes remain semantically ordered while collision bands stay geometric', dualLayout.nodes.find(row => row.id === 'e2').y > dualLayout.nodes.find(row => row.id === 'e1').y && dualLayout.counts.lanes === 2)
  const crowded = { ...input, events: Array.from({ length: 30 }, (_, index) => ({ ...input.events[0], id: 'crowded-' + index })) }, crowdedLayout = layoutTimelineScene(normalizeTimelineInput(crowded))
  const boxes = crowdedLayout.nodes
  check('collision-bands', 'dense same-date cards never overlap or lose an item', boxes.length === 30 && boxes.every((a, i) => boxes.slice(i + 1).every(b => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y)))
  assert.throws(() => normalizeTimelineInput({ ...input, events: [{ ...input.events[0], title: '伪造事实' }] }), /子序列/)
  check('fidelity-rejects', 'word replacement cannot pass the source-subsequence guard', true)
  assert.throws(() => layoutTimelineScene(normalizeTimelineInput({ ...input, sources: [{ ...sources[0], quote: '同'.repeat(100) }], events: [{ ...input.events[0], title: '同'.repeat(27) }] })), /超过本轮容量/)
  check('capacity-rejects', 'final text exceeding the first-pass capacity is refused', true)
  assert.throws(() => normalizeTimelineInput({ ...dual, lanes: [{ ...dual.lanes[0], confirmed: false }] }), /泳道身份/)
  check('unconfirmed-role-rejects', 'uncertain legal identities cannot become lane labels', true)
  const formats = ['svg', 'html', 'drawio', 'vsdx', 'mmd', 'pptx', 'trace']
  const first = await run('render_timeline', { ...input, formats }), bytes = first.files.map(file => readFileSync(file.path))
  const second = await run('render_timeline', { ...input, formats })
  check('seven-formats', 'seven real artifacts are generated through the same P tool', first.files.length === 7 && first.formats.join() === formats.join())
  check('byte-determinism', 'repeated actual Office-Python exports and all result JSON are byte-identical', JSON.stringify(first) === JSON.stringify(second) && second.files.every((file, index) => readFileSync(file.path).equals(bytes[index])))
  const svg = readFileSync(first.files.find(file => file.format === 'svg').path, 'utf8'), primitives = sceneFromSvg(svg)
  const pptx = first.files.find(file => file.format === 'pptx').path, vsdx = first.files.find(file => file.format === 'vsdx').path
  const verify = spawnSync(process.env.JUSCITE_OFFICE_PYTHON, ['-I', '-B', '-X', 'utf8', '-c', 'import sys,zipfile,xml.etree.ElementTree as E;from pptx import Presentation;p=Presentation(sys.argv[1]);assert len(p.slides)==1;assert len(p.slides[0].shapes)==int(sys.argv[3]);assert all(r.font.name=="MiSans" for s in p.slides[0].shapes if s.has_text_frame for q in s.text_frame.paragraphs for r in q.runs);z=zipfile.ZipFile(sys.argv[2]);a=E.fromstring(z.read("visio/pages/page1.xml"));n={"v":"http://schemas.microsoft.com/office/visio/2012/main"};assert len(a.findall("v:Shapes/v:Shape",n))==int(sys.argv[3]);assert "visio/_rels/document.xml.rels" in z.namelist();[E.fromstring(z.read(f)) for f in z.namelist() if f.endswith(".xml") or f.endswith(".rels")]', pptx, vsdx, String(primitives.length)], { encoding: 'utf8', windowsHide: true })
  check('editable-master-roundtrip', 'bundled python-pptx reopens every editable SVG primitive; Visio parts preserve count and namespaces', verify.status === 0, verify.stderr)
  const trace = readFileSync(first.files.find(file => file.format === 'trace').path, 'utf8')
  check('five-column-source-index', 'source artifact contains all five provenance columns and original quotation', trace.includes('| 图上编号 | 卡片文字 | 出自材料 | 定位 | 原文摘录 |') && trace.includes(sources[0].quote) && trace.includes('e3'))
  const image = structuredClone(input); image.sources[0].medium = 'image'
  check('image-uncertainty', 'transcribed images carry an explicit human comparison warning', layoutTimelineScene(normalizeTimelineInput(image)).warnings.some(value => value.includes('读图')))
  const remote = await call('artifact?file=' + encodeURIComponent(first.files.find(file => file.format === 'pptx').path.split(/[\\/]/).at(-1)) + '&encoding=base64')
  check('binary-IPC-projection', 'P binary download projects a byte-exact base64 envelope for the native text transport', Buffer.from((await remote.json()).contentBase64, 'base64').equals(readFileSync(pptx)))
  const catalog = await (await call('artifacts')).json()
  check('saved-input-reopen', 'saved artifacts retain one deterministic editable input without a parallel database', catalog.items.length === 1 && catalog.items[0].hash === first.hash)
  check('path-boundary', 'artifact read refuses path traversal at its HTTP boundary', (await call('artifact?file=..%2Fsecret')).status === 400)
  const dense = await run('render_timeline', { ...crowded, formats: ['pptx'] }), denseBytes = readFileSync(dense.files[0].path)
  const denseRead = spawnSync(process.env.JUSCITE_OFFICE_PYTHON, ['-I', '-B', '-X', 'utf8', '-c', 'import sys;from pptx import Presentation;p=Presentation(sys.argv[1]);runs=[r for s in p.slides for q in s.shapes if q.has_text_frame for t in q.text_frame.paragraphs for r in t.runs];assert len(p.slides)>1;assert sum(r.text=="签订合同" for r in runs)==30;assert min(r.font.size.pt for r in runs)>=8;assert all(r.font.name=="MiSans" for r in runs);print("slides="+str(len(p.slides)))', dense.files[0].path], { encoding: 'utf8', windowsHide: true })
  check('dense-pptx-readable-pages', 'actual bundled Office Python reopens every one of thirty complete cards at readable original font size', denseRead.status === 0, denseRead.stdout + denseRead.stderr)
  const denseAgain = await run('render_timeline', { ...crowded, formats: ['pptx'] })
  check('dense-pptx-repeatable', 'pagination preserves byte determinism on a second actual export', denseBytes.equals(readFileSync(denseAgain.files[0].path)))
  const cancelling = call('render', { requestId: 'cancel-fixture', type: 'timeline', args: { ...input, title: '取消图', formats: ['pptx'] } })
  await new Promise(done => setTimeout(done, 10))
  const cancelled = await call('cancel', { requestId: 'cancel-fixture' }); await cancelling
  check('cancel-owned-worker', 'cancellation waits until the actual owned Office child has exited', cancelled.ok && spawned.length >= 3 && spawned.every(child => child.exitCode !== null || child.signalCode !== null))
  const svgOf=value=>readFileSync(value.files.find(file=>file.format==='svg').path,'utf8')
  const bounds=primitive=>{const a=primitive.attrs;if(primitive.tag==='polygon'){const points=a.points.split(' ').map(point=>point.split(',').map(Number));return{x:Math.min(...points.map(p=>p[0])),y:Math.min(...points.map(p=>p[1])),w:Math.max(...points.map(p=>p[0]))-Math.min(...points.map(p=>p[0])),h:Math.max(...points.map(p=>p[1]))-Math.min(...points.map(p=>p[1]))}}return{x:Number(a.x),y:Number(a.y),w:Number(a.width),h:Number(a.height)}}
  const circle={title:'合成长关系圆环',entities:Array.from({length:60},(_,i)=>({id:'n'+i,label:('实体'+String(i).padStart(2,'0')+'W').padEnd(40,'合'),kind:'person'})),relations:Array.from({length:200},(_,i)=>({source:'n'+i%60,target:'n'+(i*7+13)%60,label:('关系'+i).padEnd(40,'述')})),formats:['svg','html','drawio','vsdx','mmd']}
  const circleResult=await run('render_relation_graph',circle),circleSvg=svgOf(circleResult),circleScene=sceneFromSvg(circleSvg),nodeBoxes=circleScene.filter(row=>row.attrs['data-node-id']).map(bounds),labelBoxes=circleScene.filter(row=>row.attrs['data-label-id']).map(bounds)
  check('relation-max-bound-labels','all60 nodes and200 full relation labels remain represented at the existing bounds',nodeBoxes.length===60&&labelBoxes.length===200&&circleResult.counts.entities===60&&circleResult.counts.relations===200)
  check('relation-box-collisions','long circular node and relation label boxes are disjoint',nonoverlap([...nodeBoxes,...labelBoxes]))
  const size=circleSvg.match(/viewBox="0 0 ([^ ]+) ([^"]+)"/).slice(1).map(Number)
  check('relation-labels-inside-canvas','labels are retained inside the expanded local canvas, including callout rails', [...nodeBoxes,...labelBoxes].every(box=>box.x>=0&&box.y>=94&&box.x+box.w<=size[0]+.2&&box.y+box.h<=size[1]+.2))
  const allText=circleScene.filter(row=>row.tag==='text').map(row=>row.text).join('')
  check('relation-no-label-truncation','all input entity and relation labels survive full multiline SVG text',circle.entities.every(row=>allText.includes(row.label))&&circle.relations.every(row=>allText.includes(row.label)))
  const circleBytes=circleResult.files.map(file=>readFileSync(file.path)),circleAgain=await run('render_relation_graph',circle)
  check('relation-five-format-determinism','max-bound circle preserves original five-format byte determinism',JSON.stringify(circleAgain)===JSON.stringify(circleResult)&&circleAgain.files.every((file,i)=>readFileSync(file.path).equals(circleBytes[i])))
  const tiled=await run('render_relation_graph',{...circle,formats:['pptx']}),tiledExpected=join(root,'tiled-texts.json');writeFileSync(tiledExpected,JSON.stringify(circleScene.filter(row=>row.tag==='text'&&row.attrs['data-viz-group']).map(row=>row.text)))
  const tiledRead=spawnSync(process.env.JUSCITE_OFFICE_PYTHON,['-I','-B','-X','utf8','-c','import sys,json,collections;from pptx import Presentation;p=Presentation(sys.argv[1]);expected=collections.Counter(json.load(open(sys.argv[2],encoding="utf-8")));runs=[r for s in p.slides for q in s.shapes if q.has_text_frame for t in q.text_frame.paragraphs for r in t.runs];actual=collections.Counter(r.text for r in runs);assert len(p.slides)>1;assert all(actual[k]==n for k,n in expected.items());assert min(r.font.size.pt for r in runs)>=9;assert all(r.font.name=="MiSans" for r in runs);assert p.slide_width<5376*9525;assert p.slide_height<5376*9525;print("tiles="+str(len(p.slides)))',tiled.files[0].path,tiledExpected],{encoding:'utf8',windowsHide:true})
  check('large-relation-readable-editable-tiles','max-bound diagram pages preserve every grouped line once at readable original size, instead of shrinking the whole graph',tiledRead.status===0,tiledRead.stdout+tiledRead.stderr)
  const tileBytes=readFileSync(tiled.files[0].path),tiledAgain=await run('render_relation_graph',{...circle,formats:['pptx']});check('large-relation-tile-determinism','editable viewport pagination is byte-repeatable',tileBytes.equals(readFileSync(tiledAgain.files[0].path)))
  const graph={title:'合成分叉与汇合',steps:[{id:'a',title:'开始',kind:'start'},{id:'b',title:'甲路审查',kind:'process'},{id:'c',title:'乙路审查',kind:'decision'},{id:'d',title:'合并后交付',kind:'end'}],edges:[{source:'a',target:'b',label:'甲路'},{source:'a',target:'c',label:'乙路'},{source:'b',target:'d',label:'通过甲路'},{source:'c',target:'d',label:'通过乙路'}],formats:['svg','html','drawio','vsdx','mmd','pptx']}
  const dag=await run('render_flowchart',graph),dagSvg=svgOf(dag),dagScene=sceneFromSvg(dagSvg),dagNodes=dagScene.filter(row=>row.attrs['data-node-id']),dagDrawio=readFileSync(dag.files.find(row=>row.format==='drawio').path,'utf8')
  check('explicit-DAG-topology','DAG has4 real nodes,4 original directed edges and no invented array chain',dagNodes.length===4&&dag.counts.edges===4&&(dagSvg.match(/data-arrow-id=/g)||[]).length===4&&!dag.mermaid.includes('S1 --> S2'))
  check('explicit-DAG-nonoverlap','fork and merge nodes occupy disjoint finite boxes',nonoverlap(dagNodes.map(bounds))&&!/NaN|Infinity/.test(dagSvg))
  check('editable-DAG-connections','drawio retains every graph connection with actual endpoints and routed waypoints',(dagDrawio.match(/edge="1"/g)||[]).length===4&&dagDrawio.includes('source="s-step-0"')&&dagDrawio.includes('target="s-step-3"')&&dagDrawio.includes('<Array as="points">'))
  const dagVerify=spawnSync(process.env.JUSCITE_OFFICE_PYTHON,['-I','-B','-X','utf8','-c','import sys,zipfile,xml.etree.ElementTree as E;from pptx import Presentation;p=Presentation(sys.argv[1]);assert sum(len(s.shapes) for s in p.slides)==int(sys.argv[3]);z=zipfile.ZipFile(sys.argv[2]);r=E.fromstring(z.read("visio/pages/page1.xml"));assert len(r.find("{http://schemas.microsoft.com/office/visio/2012/main}Shapes"))==int(sys.argv[3])',dag.files.find(row=>row.format==='pptx').path,dag.files.find(row=>row.format==='vsdx').path,String(dagScene.length)],{encoding:'utf8',windowsHide:true})
  check('DAG-editable-master-roundtrip','actual bundled PPTX and Visio re-read all master primitives including arrows and labels',dagVerify.status===0,dagVerify.stderr)
  const dagBytes=dag.files.map(file=>readFileSync(file.path)),dagAgain=await run('render_flowchart',graph)
  check('DAG-six-format-determinism','pure layout and actual Office export repeat byte-for-byte',JSON.stringify(dag)===JSON.stringify(dagAgain)&&dagAgain.files.every((file,i)=>readFileSync(file.path).equals(dagBytes[i])))
  const cycle=await run('render_flowchart',{...graph,title:'返回与重试',edges:[...graph.edges,{source:'d',target:'a',label:'重新办理'},{source:'b',target:'b',label:'本步重试'},{source:'a',target:'b',label:'补充说明'}],formats:['svg','drawio','mmd']}),cycleSvg=svgOf(cycle)
  check('cycles-self-parallel-edges','return edges, self loops and parallel connections keep original arrow direction and labels',cycle.counts.edges===7&&(cycleSvg.match(/data-arrow-id=/g)||[]).length===7&&!/NaN|Infinity/.test(cycleSvg)&&cycle.mermaid.includes('S3 -->|"重新办理"| S0')&&cycle.mermaid.includes('S1 -->|"本步重试"| S1'))
  const disconnected=await run('render_flowchart',{...graph,title:'未登记连接的独立步骤',edges:[],formats:['svg','mmd']})
  check('empty-explicit-edges','an explicit empty graph never invents dependencies between steps',disconnected.counts.edges===0&&!disconnected.mermaid.includes('-->'))
  const boundedFlow={title:'60步200连接有界回环',steps:Array.from({length:60},(_,i)=>({id:'s'+i,title:'合成步骤'+i,kind:i===20?'decision':'process',note:i===20?'合成最大附注'.padEnd(200,'注'):''})),edges:[...Array.from({length:199},(_,i)=>({source:'s'+i%59,target:'s'+(i%59+1),label:'合成连接'+i})),{source:'s59',target:'s0',label:'回到起点'}],formats:['svg','pptx']}
  const boundedResult=await run('render_flowchart',boundedFlow),boundedSvg=svgOf(boundedResult),boundedScene=sceneFromSvg(boundedSvg)
  check('flow-existing-max-bounds','all60 steps and200 directed connections including the cycle keep finite nonoverlapping nodes',boundedResult.counts.steps===60&&boundedResult.counts.edges===200&&(boundedSvg.match(/data-arrow-id=/g)||[]).length===200&&!/NaN|Infinity/.test(boundedSvg)&&nonoverlap(boundedScene.filter(row=>row.attrs['data-node-id']).map(bounds)))
  const boundedRead=spawnSync(process.env.JUSCITE_OFFICE_PYTHON,['-I','-B','-X','utf8','-c','import sys;from pptx import Presentation;p=Presentation(sys.argv[1]);texts=[r.text for s in p.slides for q in s.shapes if q.has_text_frame for t in q.text_frame.paragraphs for r in t.runs];assert len(p.slides)>1;assert all(texts.count("合成步骤"+str(i))==1 for i in range(60));assert all(q.left>=-9525 and q.top>=-9525 and q.left+q.width<=p.slide_width+9525 and q.top+q.height<=p.slide_height+9525 for s in p.slides for q in s.shapes);assert all(r.font.size.pt>=9 for s in p.slides for q in s.shapes if q.has_text_frame for t in q.text_frame.paragraphs for r in t.runs);print("bounded-tiles="+str(len(p.slides)))',boundedResult.files.find(row=>row.format==='pptx').path],{encoding:'utf8',windowsHide:true})
  check('flow-max-editable-pages','actual bundled Office reopens every bounded graph step exactly once at readable original size',boundedRead.status===0,boundedRead.stdout+boundedRead.stderr)
  for(const [name,edges]of [['foreign',[{source:'missing',target:'a'}]],['overflow',Array.from({length:201},()=>({source:'a',target:'b'}))],['bad-container',{}]]){const response=await call('render',{requestId:'bad-'+name,type:'flowchart',args:{...graph,edges,formats:['svg']}});check('graph-boundary-'+name,'malformed or out-of-bound graphs are refused by the actual public P boundary',response.status===400)}
  const literal=await run('render_relation_graph',{title:'字面值',entities:[{id:'a',label:'<script>literal</script>'},{id:'b',label:'B'}],relations:[{source:'a',target:'b',label:'<img src=x onerror=alert(1)>'}],formats:['svg','drawio']})
  check('literal-labels-stay-text','SVG and editable HTML labels retain literal markup as text, not active tags',svgOf(literal).includes('&lt;script&gt;')&&readFileSync(literal.files.find(row=>row.format==='drawio').path,'utf8').includes('&amp;lt;script&amp;gt;')&&readFileSync(literal.files.find(row=>row.format==='drawio').path,'utf8').includes('&amp;lt;img'))
  const oldLiteral=await run('render_flowchart',{steps:[{id:'a',title:'<script>literal</script>',branches:[{label:'<b>literal</b>',title:'终点'}]}],formats:['drawio']})
  check('legacy-labels-stay-text','legacy chain vertices and branch labels use the same literal-text boundary',readFileSync(oldLiteral.files[0].path,'utf8').includes('&amp;lt;script&amp;gt;')&&readFileSync(oldLiteral.files[0].path,'utf8').includes('&amp;lt;b&amp;gt;'))
  console.log('NOT_RUN actual Visio/LibreOffice/PowerPoint desktop open, installed candidate, or legal-factual correctness')
} finally {
  await host.disposeAllAsync(); childProcess.spawn = originalSpawn; syncBuiltinESMExports()
}
process.exitCode = finish('PROBE-128-VIZ-EXPANSION')
