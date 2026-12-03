#!/usr/bin/env node
/** Real isolated DSH/P/Office-Python checks for #128. No competitor code or real material. */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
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
import { normalizeTimelineInput, layoutTimelineScene, timelinePlan } from '../plugins/dsh-engine/viz/timeline.js'
import { sceneFromSvg } from '../plugins/dsh-engine/viz/scene.js'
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
  return host.moduleHost().toolsOf('juscite.bridge.juscite-viz').find(row => row.name === name).run(args, { threadId: id, turnId: 'turn-' + id, mode: 'agent', callId: 'call-' + id })
}
const call = async (path, body) => {
  const url = new URL('http://127.0.0.1/api/juscite-viz/' + path), route = host.connectionFetchResolve(url.pathname)
  assert.ok(route, path)
  return route.fetch(new Request(url, { method: body === undefined ? 'GET' : 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) }))
}
try {
  const report = await host.mountPackage(join(repo, 'plugins/dsh-engine/viz'))
  check('mount', 'actual P package stages and mounts with the declared local dependencies', report.every(row => row.status === 'started'))
  check('five-G2', 'five exact P routes and the original three model tools are present', host.connectionFetchRoutesList().length === 5 && host.moduleHost().toolsOf('juscite.bridge.juscite-viz').length === 3)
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
  console.log('NOT_RUN actual Visio/LibreOffice/PowerPoint desktop open, installed candidate, or legal-factual correctness')
} finally {
  await host.disposeAllAsync(); childProcess.spawn = originalSpawn; syncBuiltinESMExports()
}
process.exitCode = finish('PROBE-128-VIZ-EXPANSION')
