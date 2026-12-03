import { afterEach, describe, expect, it } from 'vitest'
import { clearSessionScope, listFamilyEntries, registerSlot } from './slot-registry'

const dispose: Array<() => void> = []
afterEach(() => { dispose.splice(0).forEach((remove) => remove()); clearSessionScope() })

describe('application pages across conversation changes', () => {
  it('keeps a business page while removing session-owned pages', () => {
    dispose.push(registerSlot('sidebar.pages', 'fixture-cases', { name: 'sidebar.pages', id: 'cases', key: 'cases', scope: 'application' }, () => null as never))
    dispose.push(registerSlot('sidebar.pages', 'fixture-session', { name: 'sidebar.pages', id: 'session', key: 'session' }, () => null as never))
    clearSessionScope()
    expect(listFamilyEntries('sidebar.pages').map((r) => r.pluginId)).toEqual(['fixture-cases'])
    clearSessionScope()
    expect(listFamilyEntries('sidebar.pages')).toHaveLength(1)
  })

  it('retains the existing default session lifetime', () => {
    dispose.push(registerSlot('conversation.session.header.actions', 'fixture-session', { name: 'conversation.session.header.actions', id: 'action' }, () => null as never))
    clearSessionScope()
    expect(listFamilyEntries('conversation.session.header.actions')).toHaveLength(0)
  })

  it('removes an application page on plugin disposal', () => {
    const remove = registerSlot('sidebar.pages', 'fixture-remove', { name: 'sidebar.pages', id: 'page', key: 'page', scope: 'application' }, () => null as never)
    dispose.push(remove)
    clearSessionScope(); remove()
    expect(listFamilyEntries('sidebar.pages')).toHaveLength(0)
  })

  it('keeps the plugin-owned sidebar identity across session changes', () => {
    dispose.push(registerSlot('sidebar.identity', 'fixture-profile', { name: 'sidebar.identity', id: 'identity', scope: 'application' }, () => null as never))
    clearSessionScope()
    expect(listFamilyEntries('sidebar.identity')).toHaveLength(1)
  })

  it('retains global toolbar controls and removes them with their plugin', () => {
    const remove = registerSlot('application.toolbar', 'fixture-notices', { name: 'application.toolbar', id: 'bell', scope: 'application' }, () => null as never)
    dispose.push(remove)
    clearSessionScope()
    expect(listFamilyEntries('application.toolbar')).toHaveLength(1)
    remove()
    expect(listFamilyEntries('application.toolbar')).toHaveLength(0)
  })
})
