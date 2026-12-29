import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { resolveComposerDisplayModel, buildProviderMenuGroups } from './components/chat/fmp-placement'
import { AppDrawer } from './components/AppDrawer'
import { ModelSettingsSection } from './components/settings-section-model'
import { ChangeInspector } from './components/ChangeInspector'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: () => undefined }
}))

vi.mock('./store/chat-store', () => ({
  useChatStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({ inspectorSelectedId: null, selectInspectorItem: vi.fn(), workspaceRoot: '' })
}))

describe('#215 cold-boot flatMap defensive guards', () => {
  it('handles undefined/malformed composerModelGroups and pick lists without throwing flatMap TypeError', () => {
    expect(() => resolveComposerDisplayModel('auto', undefined as unknown as string[], undefined as unknown as [])).not.toThrow()
    expect(() => resolveComposerDisplayModel('auto', [], [{ providerId: 'p1', label: 'P1', modelIds: undefined as unknown as string[] }])).not.toThrow()
    expect(resolveComposerDisplayModel('auto', [], undefined as unknown as [])).toBe('auto')

    const built = buildProviderMenuGroups(
      [{ providerId: 'p1', label: 'P1', modelIds: undefined as unknown as string[] }] as never,
      undefined as unknown as string[],
      'fallback'
    )
    expect(Array.isArray(built)).toBe(true)
  })

  it('renders AppDrawer safely when entries payload is undefined or non-array', () => {
    const html = renderToStaticMarkup(createElement(AppDrawer, {
      open: true,
      entries: undefined as unknown as [],
      onClose: vi.fn(),
      pluginBootStatus: 'done'
    }))
    expect(html).toContain('data-u6-app-drawer="true"')
  })

  it('renders ModelSettingsSection safely when form.provider.providers is undefined', () => {
    const html = renderToStaticMarkup(createElement(ModelSettingsSection, {
      ctx: {
        form: { provider: { providers: undefined }, agents: { juscite: { model: '', providerId: '' } } },
        juscite: { model: '', providerId: '', baseUrl: '', apiKey: '' },
        showApiKey: false,
        setShowApiKey: vi.fn(),
        onSave: vi.fn(),
        update: vi.fn()
      }
    }))
    expect(html).toContain('data-model-gateway-models')
  })

  it('renders ChangeInspector safely when blocks is undefined', () => {
    const html = renderToStaticMarkup(createElement(ChangeInspector, {
      blocks: undefined as unknown as [],
      onCollapse: vi.fn()
    }))
    expect(html).toContain('rightPanelCollapse')
  })
})
