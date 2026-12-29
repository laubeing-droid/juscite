import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { bootPluginClientBundles, resetClientSession, type SlotsBootDebug } from './plugin-client-boot'
import { SLOT_KEYS, listFamilyEntries, removeSlotEntry } from './slot-registry'

const runtimeRequest = vi.hoisted(() => vi.fn())
vi.mock('../agent/runtime-client', () => ({ rendererRuntimeClient: { runtimeRequest } }))

beforeEach(() => {
  vi.stubGlobal('window', {})
  vi.useFakeTimers()
  vi.setSystemTime(0)
  runtimeRequest.mockReset()
})
afterEach(() => {
  resetClientSession()
  for (const key of SLOT_KEYS) for (const entry of listFamilyEntries(key)) removeSlotEntry(entry.entryId)
  vi.useRealTimers(); vi.unstubAllGlobals()
})
const face = (body: unknown) => ({ ok: true, status: 200, body: JSON.stringify(body) })

describe('client adoption while the real plugin owner is still starting', () => {
  it('adopts the final snapshot after a valid 25-second startup instead of the partial one', async () => {
    runtimeRequest.mockImplementation(async () => face(Date.now() < 25_000
      ? { phase: 'mounting', bundles: [{ plugin: 'partial', error: 'not-final' }] }
      : { phase: 'final', bundles: [{ plugin: 'final-row', error: 'synthetic-row-error' }] }))
    const boot = bootPluginClientBundles()
    await vi.advanceTimersByTimeAsync(26_000)
    const result = await boot
    expect(result.status).toBe('done')
    expect(result.bundles).toBe(1)
    expect(result.failed).toEqual([{ plugin: 'final-row', error: 'synthetic-row-error' }])
  })

  it('remains pending at 25 seconds but names a mounting timeout at the bounded whole-pool limit', async () => {
    runtimeRequest.mockResolvedValue(face({ phase: 'mounting', bundles: [] }))
    const boot = bootPluginClientBundles()
    await vi.advanceTimersByTimeAsync(25_000)
    expect((window as unknown as { __JUSCITE_SLOTS_DEBUG__: SlotsBootDebug }).__JUSCITE_SLOTS_DEBUG__.status).toBe('running')
    await vi.advanceTimersByTimeAsync(70_000)
    expect((await boot).failed).toEqual([{ plugin: '<boot>', error: expect.stringContaining('phase=mounting') }])
  })

  it('recovers when a reconnecting runtime becomes available after 25 seconds', async () => {
    runtimeRequest.mockImplementation(async () => Date.now() < 25_000
      ? { ok: false, status: 503, body: '' }
      : face({ phase: 'final', bundles: [] }))
    const boot = bootPluginClientBundles()
    await vi.advanceTimersByTimeAsync(26_000)
    expect(await boot).toMatchObject({ status: 'done', bundles: 0, failed: [] })
  })
})

describe('real client boot resource lifetimes', () => {
  const entries = () => SLOT_KEYS.flatMap(key => listFamilyEntries(key).map(entry => entry.decl.id))
  const loadBundle = async (id: string, apply: string) => {
    // Only the browser's blob-script delivery is doubled. Boot, module materialization,
    // client context, registry, and both disposer paths remain their real implementations.
    vi.stubGlobal('document', {
      createElement: () => ({ dataset: {} }),
      head: { appendChild: (script: { src: string; onload: () => void; onerror: (error: unknown) => void }) => {
        void fetch(script.src).then(reply => reply.text()).then(code => {
          new Function('window', code)(window)
          script.onload()
        }).catch(error => script.onerror(error))
      } }
    })
    runtimeRequest.mockResolvedValue(face({ phase: 'final', bundles: [{
      plugin: id, error: null, code: `window.__ModuleLoader__.load({id:${JSON.stringify(id)},factory(require){
        const React=require('react'); return {name:${JSON.stringify(id)},apply(ctx){
          const component=()=>React.createElement('span'); ${apply}
        }};
      }});`
    }] }))
    return bootPluginClientBundles()
  }

  it('keeps application pages, identity and toolbar across thread resets while disposing session resources once', async () => {
    const effects: string[] = []
    Object.assign(window, { effects })
    const result = await loadBundle('lifetime-success', `
      ctx.slots.register({name:'sidebar.pages',scope:'application',key:'profile',id:'profile'},component);
      ctx.slots.register({name:'sidebar.identity',scope:'application',id:'identity'},component);
      ctx.slots.register({name:'application.toolbar',scope:'application',id:'toolbar'},component);
      ctx.effect(()=>ctx.slots.register({name:'sidebar.pages',scope:'application',key:'wrapped-profile',id:'wrapped-profile'},component));
      ctx.effect(()=>ctx.slots.register({name:'sidebar.identity',scope:'application',id:'wrapped-identity'},component));
      ctx.effect(()=>ctx.slots.register({name:'application.toolbar',scope:'application',id:'wrapped-toolbar'},component));
      ctx.slots.register({name:'sidebar.pages',scope:'session',key:'session-page',id:'session-page'},component);
      ctx.slots.register({name:'conversation.session.header.actions',id:'session-action'},component);
      ctx.effect(()=>()=>window.effects.push('first'));
      ctx.effect(()=>()=>window.effects.push('last'));
      ctx.effect(()=>()=>window.effects.push('application'), 'application-style', 'application');
    `)
    expect(result).toMatchObject({ applied: ['lifetime-success'], failed: [] })
    expect(entries().sort()).toEqual(['identity','profile','session-action','session-page','toolbar','wrapped-identity','wrapped-profile','wrapped-toolbar'])
    resetClientSession()
    expect(entries().sort()).toEqual(['identity','profile','toolbar','wrapped-identity','wrapped-profile','wrapped-toolbar'])
    expect(effects).toEqual(['last','first'])
    resetClientSession()
    expect(entries().sort()).toEqual(['identity','profile','toolbar','wrapped-identity','wrapped-profile','wrapped-toolbar'])
    expect(effects).toEqual(['last','first'])
  })

  it('rolls back every application and session resource in reverse order when apply fails', async () => {
    const effects: Array<{ label: string; slots: string[] }> = []
    Object.assign(window, { capture: (label: string) => effects.push({ label, slots: entries().sort() }) })
    const result = await loadBundle('lifetime-failure', `
      ctx.slots.register({name:'sidebar.pages',scope:'application',key:'failed-page',id:'failed-page'},component);
      ctx.effect(()=>()=>window.capture('first'), 'application-effect', 'application');
      ctx.slots.register({name:'sidebar.identity',scope:'application',id:'failed-identity'},component);
      ctx.slots.register({name:'conversation.session.header.actions',id:'failed-session'},component);
      ctx.slots.register({name:'application.toolbar',scope:'application',id:'failed-toolbar'},component);
      ctx.effect(()=>()=>window.capture('last'));
      throw new Error('synthetic apply failure');
    `)
    expect(result.applied).toEqual([])
    expect(result.failed).toEqual([{ plugin: 'lifetime-failure', error: 'synthetic apply failure' }])
    expect(effects).toEqual([
      { label: 'last', slots: ['failed-identity','failed-page','failed-session','failed-toolbar'] },
      { label: 'first', slots: ['failed-page'] }
    ])
    expect(entries()).toEqual([])
    resetClientSession()
    expect(effects).toHaveLength(2)
  })
})

// #211 防复发：插件客户端池空包竞态——整池 90s 预算具名放弃后不得「会话内零再
// 采纳」。票面：host 串行挂载 45~155s 波动 + watchdog 重启重置挂载链，挂载完成
// 晚于预算时渲染层具名放弃且不再重试（不可达遍侧栏「法律计算器」入口永不出现，
// 业务流 E 无法进入计算器）。修复：放弃行照旧记账，后台再采纳链在 face 回答
// phase=final 时照常采纳整池——入口出现不依赖挂载时长竞态。
describe('client re-adoption after the boot budget names the abandon (#211)', () => {
  const entries = () => SLOT_KEYS.flatMap(key => listFamilyEntries(key).map(entry => entry.decl.id))

  // 同款真链翻倍面：blob 送达同步化（Blob/URL/document 桩，P04-W14 同形），
  // boot、模块物化、client ctx、registry 全走真实现。
  const stubSyncBlobDelivery = (): void => {
    const blobs = new Map<string, string>()
    let blobSeq = 0
    vi.stubGlobal('Blob', class { code: string; constructor(parts: BlobPart[]) { this.code = String(parts[0]) } })
    vi.stubGlobal('URL', {
      createObjectURL: (blob: { code: string }) => {
        const key = `blob:readopt-${blobSeq++}`
        blobs.set(key, blob.code)
        return key
      },
      revokeObjectURL: (key: string) => { blobs.delete(key) }
    })
    vi.stubGlobal('document', {
      createElement: () => ({ dataset: {} }),
      head: { appendChild: (script: { src: string; onload: () => void; onerror: (error: unknown) => void }) => {
        const code = blobs.get(script.src)
        if (code === undefined) { script.onerror(new Error('synthetic blob missing')); return }
        new Function('window', code)(window)
        script.onload()
      } }
    })
  }

  it('re-adopts the whole pool once the face settles final, surviving a watchdog-unreachable window', async () => {
    stubSyncBlobDelivery()
    let phase: 'mounting' | 'down' | 'final' = 'mounting'
    runtimeRequest.mockImplementation(async () => {
      if (phase === 'mounting') return face({ phase: 'mounting', bundles: [] })
      if (phase === 'down') return { ok: false, status: 503, body: '' }
      return face({ phase: 'final', bundles: [{
        plugin: 'readopt-calc', error: null,
        code: `window.__ModuleLoader__.load({id:'readopt-calc',factory(require){
          const React=require('react'); return {name:'readopt-calc',apply(ctx){
            const component=()=>React.createElement('span');
            ctx.slots.register({name:'sidebar.pages',scope:'application',key:'law-calculator',id:'readopt-calc'},component);
          }};
        }});`
      }] })
    })

    // 阶段1：face 恒 mounting → 90s 预算具名放弃（诊断行语义不变）、零采纳。
    const boot = bootPluginClientBundles()
    await vi.advanceTimersByTimeAsync(95_000)
    const abandoned = await boot
    expect(abandoned.failed).toEqual([{ plugin: '<boot>', error: expect.stringContaining('phase=mounting') }])
    expect(entries()).toEqual([])

    // 阶段2：watchdog 重启窗口 face 不可达 → 再采纳链继续等、不终局（run3 面）。
    phase = 'down'
    await vi.advanceTimersByTimeAsync(20_000)
    expect(entries()).toEqual([])

    // 阶段3：gen2 挂载完成 phase=final → 链自动采纳：放弃行清除、入口槽位登记。
    phase = 'final'
    await vi.advanceTimersByTimeAsync(10_000)
    const debug = (window as unknown as { __JUSCITE_SLOTS_DEBUG__: SlotsBootDebug }).__JUSCITE_SLOTS_DEBUG__
    expect(debug.applied).toEqual(['readopt-calc'])
    expect(debug.failed).toEqual([])
    expect(debug.bundles).toBe(1)
    expect(entries().filter(id => id === 'readopt-calc')).toHaveLength(1)
  })
})

// ==== #214（P1）@juscite/dsh-anonymizer-bundle client 每次启动桥接失败 ====
// 票面：每次启动 slots failed=1（bridge_unknown_module: '@juscite/dsh-anonymizer-bundle'
// was never load()ed），错误横幅常驻、「重载插件」重放同一字节永不可恢复（基线 3/3 遍一致）。
// 根因：bundle 正本 client/client.js 曾是 `export {}` 占位——经典 blob script 注入后零注册
// （registered 差集空 → moduleId 回退 row.plugin → materializeModule 具名拒绝；票面猜测的
// load()/注册时序不匹配不成立，根本没有 load() 调用）。修复后正本为自注册真半端。
// 本用例把 canonical 正本字节（host 经 exports["./client"] 原样送达的面）喂进真 boot 链：
// 仅 blob 派发倍增，ModuleLoader 注册/物化/ctx/registry 全真（同生产半端）。
describe('#214 shipped anonymizer client asset mounts through the real boot wire', () => {
  it('applies the shipped anonymizer client asset instead of failing bridge_unknown_module', async () => {
    const code = readFileSync(fileURLToPath(new URL(
      '../../../../../packaging/assets-src/anonymizer-runtime/dsh-bundle/client/client.js', import.meta.url)), 'utf8')
    vi.stubGlobal('document', {
      createElement: () => ({ dataset: {} }),
      head: { appendChild: (script: { src: string; onload: () => void; onerror: (error: unknown) => void }) => {
        void fetch(script.src).then(reply => reply.text()).then(body => {
          new Function('window', body)(window)
          script.onload()
        }).catch(error => script.onerror(error))
      } }
    })
    runtimeRequest.mockResolvedValue(face({ phase: 'final', bundles: [
      { plugin: '@juscite/dsh-anonymizer-bundle', platform: 'web', code, error: null }
    ] }))
    const result = await bootPluginClientBundles()
    expect(result.failed).toEqual([])
    expect(result.applied).toEqual(['@juscite/dsh-anonymizer-bundle/client'])
  })
})

describe('#212 plugin boot duration metrics and status subscription', () => {
  it('records startedAt, fetchMs, adoptMs, totalMs on __JUSCITE_SLOTS_DEBUG__ and logs settled metrics', async () => {
    vi.setSystemTime(1_000)
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    runtimeRequest.mockImplementation(async () => face(Date.now() < 4_000
      ? { phase: 'mounting', bundles: [] }
      : { phase: 'final', bundles: [] }))

    const boot = bootPluginClientBundles()
    expect((window as unknown as { __JUSCITE_SLOTS_DEBUG__: SlotsBootDebug }).__JUSCITE_SLOTS_DEBUG__.status).toBe('running')
    await vi.advanceTimersByTimeAsync(4_500)
    const result = await boot

    expect(result.status).toBe('done')
    expect(result.startedAt).toBe(1_000)
    expect(typeof result.fetchMs).toBe('number')
    expect(result.fetchMs).toBeGreaterThanOrEqual(3_000)
    expect(typeof result.adoptMs).toBe('number')
    expect(result.adoptMs).toBeGreaterThanOrEqual(0)
    expect(typeof result.totalMs).toBe('number')
    expect(result.totalMs).toBeGreaterThanOrEqual(result.fetchMs!)
    expect(infoSpy).toHaveBeenCalledWith(
      '[plugin-client-boot] settled',
      expect.objectContaining({
        status: 'done',
        startedAt: 1_000,
        fetchMs: result.fetchMs,
        adoptMs: result.adoptMs,
        totalMs: result.totalMs
      })
    )
    infoSpy.mockRestore()
  })
})

