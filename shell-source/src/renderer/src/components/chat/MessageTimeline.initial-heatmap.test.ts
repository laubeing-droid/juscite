import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it } from 'vitest'
import i18n from '../../i18n'
import { useChatStore } from '../../store/chat-store'
import { MessageTimeline } from './MessageTimeline'
import { MessageTimelineEmptyHero } from './message-timeline-empty'

function renderHero(options: {
  route?: 'chat' | 'claw'
  ready?: boolean
  showRuntimeWake?: boolean
  idle?: boolean
  hasWorkspace?: boolean
  runtimeError?: string | null
} = {}): string {
  return renderToStaticMarkup(
    createElement(MessageTimelineEmptyHero, {
      route: options.route ?? 'chat',
      ready: options.ready ?? true,
      showRuntimeWake: options.showRuntimeWake ?? false,
      idle: options.idle ?? false,
      hasWorkspace: options.hasWorkspace ?? true,
      runtimeError: options.runtimeError ?? null,
      activeClawChannel: null,
      onPickWorkspace: () => undefined,
      onRetry: () => undefined,
      onOpenSettings: () => undefined,
      onSelectSuggestion: () => undefined
    })
  )
}

describe('MessageTimeline empty hero routing', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('does not show the usage heatmap for initial chat states', () => {
    const html = renderHero()

    expect(html).not.toContain('Juscite usage')
    expect(html).not.toContain('ds-initial-usage-heatmap')
  })

  it('keeps offline, missing-workspace, and Claw empty states intact', () => {
    const offlineHtml = renderHero({ ready: false, showRuntimeWake: true })
    expect(offlineHtml).toContain('Juscite is waking the local agent')
    expect(renderHero({ hasWorkspace: false })).toContain('Choose working directory')
    const clawHtml = renderHero({ route: 'claw' })
    expect(clawHtml).toContain('Start a conversation with this assistant')
    expect(clawHtml).toContain('ds-claw-empty-whale-logo')
    expect(clawHtml).toContain('ds-work-logo')
    expect(clawHtml).not.toContain('Juscite usage')
  })

  it('shows the runtime error in the offline hero when one is available', () => {
    const html = renderHero({
      ready: false,
      showRuntimeWake: true,
      runtimeError: 'The runtime port is already in use.'
    })

    expect(html).toContain('The runtime port is already in use.')
  })

  it('does not show the runtime wake hero during quiet background startup', () => {
    const html = renderHero({ ready: false, showRuntimeWake: false })

    expect(html).not.toContain('Juscite is waking the local agent')
  })

  // #195 防复发：未配 Key 关闭首配向导后 runtimeConnection 停在 'idle'（boot
  // 对 needsInitialSetup 不调度探针）——空态必须有「重试连接/打开设置」恢复
  // 入口，且 idle 文案说人话（不是「正在唤醒」的转圈假启动）。
  describe('#195 idle no-key recovery entry', () => {
    function renderTimeline(runtimeConnection: 'idle' | 'ready' | 'checking'): string {
      useChatStore.setState({
        route: 'chat',
        workspaceRoot: '/tmp/project',
        threads: [],
        clawChannels: [],
        activeClawChannelId: '',
        busy: false,
        currentTurnUserId: null,
        turnStartedAtByUserId: {},
        turnDurationByUserId: {},
        turnReasoningFirstAtByUserId: {},
        turnReasoningLastAtByUserId: {},
        composerModel: '',
        composerModelGroups: []
      })
      return renderToStaticMarkup(
        createElement(MessageTimeline, {
          blocks: [],
          liveReasoning: '',
          live: '',
          activeThreadId: null,
          runtimeConnection,
          runtimeError: null,
          onRetryConnection: () => undefined,
          onOpenSettings: () => undefined
        })
      )
    }

    it('shows the wake hero with retry/settings entries in the idle no-key workbench', () => {
      const html = renderTimeline('idle')

      expect(html).toContain(i18n.t('common:runtimeIdleHeroTitle'))
      expect(html).toContain(i18n.t('common:retryConnection'))
      expect(html).toContain(i18n.t('common:openSettings'))
      // idle 不是启动中：不带 checking 的「正在唤醒」假启动文案。
      expect(html).not.toContain(i18n.t('common:runtimeOfflineHeroTitle'))
    })

    it('keeps the idle hero free of the spinning startup face and speaks plain idle copy', () => {
      const html = renderHero({ ready: false, showRuntimeWake: true, idle: true })

      expect(html).toContain(i18n.t('common:runtimeIdleHeroTitle'))
      expect(html).toContain(i18n.t('common:runtimeIdleHeroSub'))
      expect(html).toContain(i18n.t('common:retryConnection'))
      expect(html).toContain(i18n.t('common:openSettings'))
      expect(html).not.toContain(i18n.t('common:runtimeOfflineHeroTitle'))
      expect(html).not.toContain('animate-spin')
    })

    it('does not regress the checking face to the idle copy', () => {
      const html = renderHero({ ready: false, showRuntimeWake: true, idle: false })

      expect(html).toContain(i18n.t('common:runtimeOfflineHeroTitle'))
      expect(html).toContain('animate-spin')
      expect(html).not.toContain(i18n.t('common:runtimeIdleHeroTitle'))
    })

    it('keeps the connected workbench free of the wake hero', () => {
      const html = renderTimeline('ready')

      expect(html).not.toContain(i18n.t('common:runtimeIdleHeroTitle'))
      expect(html).not.toContain(i18n.t('common:retryConnection'))
    })
  })
})
