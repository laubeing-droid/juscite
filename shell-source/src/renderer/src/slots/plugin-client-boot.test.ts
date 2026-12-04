import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
