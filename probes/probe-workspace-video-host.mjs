/** Real workspace registration and M21 bridge; synthetic local state, no cloud call. */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ensureAbiCompatibleNode } from './rig.mjs'
ensureAbiCompatibleNode()
const repo = resolve(import.meta.dirname, '..'), root = mkdtempSync(join(tmpdir(), 'juscite-video-host-'))
Object.assign(process.env, { DSH_HOME: join(root, 'dsh'), JUSCITE_DATA_DIR: join(root, 'data'),
  JUSCITE_CASES_DB: join(root, 'cases.db'), JUSCITE_SKILL_ROOTS: join(repo, 'packaging/assets-src/skills'), JUSCITE_USER_SKILL_ROOT: join(root, 'skills') })
const imp = name => import(pathToFileURL(join(repo, 'runtime/dist', name)).href)
const { openStore } = await imp('store/db.js'), { EventBus } = await imp('server/events.js')
const { ApprovalGate } = await imp('server/approval-gate.js'), { UserInputGate } = await imp('server/user-input-gate.js')
const { DshPluginHost } = await imp('host/dsh/host.js'), { AirplaneGateStore } = await imp('modules/airplane-gate.js')
const store = openStore(process.env.JUSCITE_DATA_DIR), bus = new EventBus(store), outbound = new AirplaneGateStore(join(root, 'airplane.db'))
const host = new DshPluginHost({ dataDir: process.env.JUSCITE_DATA_DIR, store, bus, gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto', assertOutbound: domain => outbound.assertOutboundAllowed(domain) })
const checks = [], check = (name, value) => { assert.ok(value, name); checks.push(name) }
const get = async path => {
  const route = host.connectionFetchResolve(path); assert.ok(route, path)
  const response = await route.fetch(new Request('http://127.0.0.1' + path)); return { status: response.status, value: await response.json() }
}
try {
  const mounted = await host.mountPackage(join(repo, 'plugins/dsh-engine/workspace'))
  check('现workspace真实挂载', mounted[0]?.status === 'started' || (console.error(mounted), false))
  const tools = host.moduleHost().toolsOf('juscite.bridge.juscite-workspace').map(tool => tool.name)
  check('原资料工具与三个视频工具共存', tools.includes('case_files_list') && ['jobs', 'status', 'cancel'].every(action => tools.includes('workspace_video_' + action)))
  const environment = await get('/api/juscite-workspace/video/environment')
  check('本机ffmpeg/OCR/ASR配置可见，云连接经现拥有者', environment.status === 200 && ['ffmpeg', 'ocr', 'asr'].every(key => environment.value[key].status === 'available') && environment.value.cloud.status === 'owner-connected')
  check('配置不返回凭据', !JSON.stringify(environment.value).includes('transcriptionCredentials'))
  check('初始任务与真实工作区隔离', (await get('/api/juscite-workspace/video/jobs')).value.jobs.length === 0)
  check('组合客户端入口出线', host.clientBundles().some(row => row.plugin === '@juscite/dsh-workspace' && row.file === join(repo, 'plugins/dsh-engine/workspace/client/index.js')))
  const probe = join(root, 'probe-plugin'); mkdirSync(probe)
  writeFileSync(join(probe, 'package.json'), JSON.stringify({ name: '@juscite/probe-outbound', version: '0.0.0', type: 'module', main: 'index.js', exports: { '.': './index.js', './cordis.patch.yml': './cordis.patch.yml' }, dsh: { channel: 'public', bundle: { patch: './cordis.patch.yml' } } }))
  writeFileSync(join(probe, 'cordis.patch.yml'), "- insert:\n    - id: probe-outbound\n      name: '@juscite/probe-outbound'\n")
  writeFileSync(join(probe, 'index.js'), `export const name='probe-outbound'; export const inject=['connection'];
    export function apply(ctx){ctx.effect(()=>ctx.connection.fetch.register({path:'/api/probe-outbound',methods:['GET'],fetch(){
      try {ctx.connection.assertOutbound('synthetic.invalid');return Response.json({allowed:true})}
      catch(error){return Response.json({allowed:false,error:error.code},{status:error.code==='policy_blocked'?403:500})}
    }}))}`)
  check('无工具作用域的实际DSH回调挂载', (await host.mountPackage(probe))[0]?.status === 'started')
  check('实际M21在线允许', (await get('/api/probe-outbound')).value.allowed === true)
  outbound.set({ enabled: true, reason: 'synthetic probe' })
  const denied = await get('/api/probe-outbound')
  if (denied.value.allowed !== false || denied.value.error !== 'policy_blocked') console.error(denied)
  check('实际M21离线拒绝异步插件出站', denied.status === 403 && denied.value.allowed === false && denied.value.error === 'policy_blocked')
  const result = { status: 'pass', checks, root, cloudRequests: 0 }
  writeFileSync(join(root, 'result.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result, null, 2))
} finally { await host.disposeAllAsync(); outbound.close() }
