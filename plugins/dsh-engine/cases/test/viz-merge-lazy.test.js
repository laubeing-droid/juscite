import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'

const CASES_DIR = resolve(fileURLToPath(new URL('..', import.meta.url)))
const REPO_ROOT = resolve(CASES_DIR, '..', '..', '..')
const DIST_DIR = join(REPO_ROOT, 'runtime', 'dist')

const EXPECTED_VIZ_TOOLS = [
  'render_timeline', 'render_relation_graph', 'render_flowchart',
  'get_case_visualization', 'propose_case_visual_update',
  'viz_run', 'viz_status', 'viz_check',
].sort()

const EXPECTED_VIZ_ROUTES = [
  'artifact GET,HEAD', 'artifacts GET,HEAD', 'backup-scope GET,HEAD', 'cancel POST',
  'case-graph/export POST', 'case-graph/get POST', 'case-graph/proposals POST',
  'case-graph/resolve POST', 'case-graph/restore POST', 'case-graph/save POST',
  'charts POST', 'client-bundle GET,HEAD',
  'courseware/artifact GET,HEAD', 'courseware/command POST',
  'courseware/start POST', 'courseware/status GET,HEAD,POST',
  'factboard/runs GET,HEAD', 'factboard/save POST', 'render POST',
  'viz-run/artifact GET', 'viz-run/cancel POST', 'viz-run/start POST', 'viz-run/status GET',
  'viz-timeline/artifact GET,POST', 'viz-timeline/command POST',
  'viz-timeline/start POST', 'viz-timeline/status GET,POST',
].sort()

async function createCasesHostFixture() {
  const imp = (rel) => import(pathToFileURL(join(DIST_DIR, rel)).href)
  const { openStore } = await imp('store/db.js')
  const { EventBus } = await imp('server/events.js')
  const { ApprovalGate } = await imp('server/approval-gate.js')
  const { UserInputGate } = await imp('server/user-input-gate.js')
  const { DshPluginHost } = await imp('host/dsh/host.js')

  const root = mkdtempSync(join(tmpdir(), 'juscite-viz-merge-'))
  const envKeys = ['DSH_HOME', 'JUSCITE_DATA_DIR', 'JUSCITE_CASES_DB', 'JUSCITE_VIZ_DIR']
  const saved = new Map(envKeys.map((k) => [k, process.env[k]]))
  process.env.DSH_HOME = join(root, 'dsh')
  process.env.JUSCITE_DATA_DIR = join(root, 'data')
  process.env.JUSCITE_CASES_DB = join(root, 'cases.db')
  process.env.JUSCITE_VIZ_DIR = join(root, 'viz-artifacts')

  const store = openStore(join(root, 'host'))
  const bus = new EventBus(store)
  const host = new DshPluginHost({
    dataDir: join(root, 'host'), store, bus,
    gate: new ApprovalGate(store, bus, { timeoutMs: 30_000 }),
    userInputGate: new UserInputGate(), approvalPolicy: 'auto',
  })
  const cleanup = async () => {
    await host.disposeAllAsync()
    assert.equal(host.moduleHost().toolsOf('juscite.bridge.juscite-cases').length, 0)
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
    rmSync(root, { recursive: true, force: true })
  }
  return { root, store, host, cleanup }
}

async function verifyLazyBundleAndBackupRoutes(host, root) {
  const bundleRoute = host.connectionFetchResolve('/api/juscite-viz/client-bundle')
  assert.ok(bundleRoute)
  const getRes = await bundleRoute.fetch(new Request('http://127.0.0.1/api/juscite-viz/client-bundle', { method: 'GET' }))
  assert.equal(getRes.status, 200)
  assert.equal(getRes.headers.get('content-type'), 'text/javascript; charset=utf-8')
  const bundleBody = await getRes.text()
  assert.ok(bundleBody.startsWith('window.__ModuleLoader__.load({id:"@juscite/dsh-cases/viz-client"'))
  assert.ok(bundleBody.length > 8_000_000)

  const headRes = await bundleRoute.fetch(new Request('http://127.0.0.1/api/juscite-viz/client-bundle', { method: 'HEAD' }))
  assert.equal(headRes.status, 200)
  assert.equal(await headRes.text(), '')

  const backupRoute = host.connectionFetchResolve('/api/juscite-viz/backup-scope')
  const backupJson = await (await backupRoute.fetch(new Request('http://127.0.0.1/api/juscite-viz/backup-scope'))).json()
  assert.equal(backupJson.ok, true)
  assert.equal(backupJson.artifactsDir, join(root, 'viz-artifacts'))

  const badArtifact = await host.connectionFetchResolve('/api/juscite-viz/artifact').fetch(
    new Request('http://127.0.0.1/api/juscite-viz/artifact?file=..%2Fsecret'),
  )
  assert.equal(badArtifact.status, 400)
}

async function verifyVizToolsExport(host, store) {
  store.createThread({ id: 't_viz_1', title: 'viz', status: 'idle', mode: 'agent' })
  store.createTurn({ id: 'turn_viz_1', thread_id: 't_viz_1', status: 'running' })
  let callSeq = 0
  const runTool = (name, args) => host.moduleHost().toolsOf('juscite.bridge.juscite-cases')
    .find((t) => t.name === name)
    .run(args, { threadId: 't_viz_1', turnId: 'turn_viz_1', mode: 'agent', callId: `c_${++callSeq}` })

  const tl = await runTool('render_timeline', {
    title: '合成履约时间线',
    events: [{ date: '2026-01-01', title: '签约' }, { date: '2026-01-10', title: '交付' }],
    formats: ['svg', 'html', 'drawio', 'vsdx', 'mmd'],
  })
  assert.equal(tl.diagram, 'timeline')
  assert.equal(tl.files.length, 5)
  assert.ok(tl.mermaid.startsWith('timeline'))

  const rel = await runTool('render_relation_graph', {
    title: '合成当事人关系',
    entities: [{ id: 'a', label: '甲公司', kind: 'org' }, { id: 'b', label: '乙自然人', kind: 'person' }],
    relations: [{ source: 'a', target: 'b', label: '担保' }],
    formats: ['svg', 'mmd'],
  })
  assert.equal(rel.diagram, 'relation_graph')
  assert.equal(rel.counts.entities, 2)
  assert.equal(rel.counts.relations, 1)

  const flow = await runTool('render_flowchart', {
    title: '合成显式DAG流程',
    steps: [{ id: 's1', title: '受理', kind: 'start' }, { id: 's2', title: '复核', kind: 'decision' }, { id: 's3', title: '归档', kind: 'end' }],
    edges: [{ source: 's1', target: 's2', label: '初审' }, { source: 's2', target: 's3', label: '通过' }, { source: 's2', target: 's1', label: '退回补正' }],
    formats: ['svg', 'drawio', 'mmd'],
  })
  assert.equal(flow.diagram, 'flowchart')
  assert.equal(flow.counts.edges, 3)
  assert.ok(flow.mermaid.includes('退回补正'))
}

test('viz directory is removed (no empty shell) and lazy bundle invariants hold', () => {
  assert.equal(existsSync(join(REPO_ROOT, 'plugins', 'dsh-engine', 'viz')), false)
  const wrapperBytes = statSync(join(CASES_DIR, 'client', 'viz-lazy-page.js')).size
  assert.ok(wrapperBytes > 0 && wrapperBytes < 5120, `viz-lazy-page.js must be <5KB, got ${wrapperBytes}`)

  const casesBundle = readFileSync(join(CASES_DIR, 'client', 'cases-client.js'), 'utf8')
  assert.ok(casesBundle.includes('case-visualization'), 'cases-client.js registers case-visualization slot')
  assert.ok(casesBundle.includes('/api/juscite-viz/client-bundle'), 'cases-client.js fetches lazy bundle route')
  assert.equal(/leaflet\.markercluster|@xyflow\/react|echarts\/lib/i.test(casesBundle), false)

  const vizBundle = readFileSync(join(CASES_DIR, 'viz', 'client.js'), 'utf8')
  assert.ok(vizBundle.startsWith('window.__ModuleLoader__.load({id:"@juscite/dsh-cases/viz-client"'))
})

test('cases mounts all 27 /api/juscite-viz/* routes, 8 viz tools, lazy client-bundle route, and deterministic exports', async () => {
  const { root, store, host, cleanup } = await createCasesHostFixture()
  try {
    const report = await host.mountPackage(CASES_DIR)
    assert.equal(report[0]?.status, 'started')

    const routes = host.connectionFetchRoutesList()
      .filter((r) => r.path.startsWith('/api/juscite-viz/'))
      .map((r) => `${r.path.slice('/api/juscite-viz/'.length)} ${r.methods.join(',')}`)
      .sort()
    assert.deepEqual(routes, EXPECTED_VIZ_ROUTES)

    const tools = host.moduleHost().toolsOf('juscite.bridge.juscite-cases')
      .map((t) => t.name)
      .filter((n) => EXPECTED_VIZ_TOOLS.includes(n))
      .sort()
    assert.deepEqual(tools, EXPECTED_VIZ_TOOLS)

    await verifyLazyBundleAndBackupRoutes(host, root)
    await verifyVizToolsExport(host, store)
  } finally {
    await cleanup()
  }
})
