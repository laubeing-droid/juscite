import { useEffect, useState, type ReactElement } from 'react'
import { parseUsageResponse } from '../hooks/usage-response'
import { SectionJumpButton } from './settings-controls'
import { AgentsAdvancedCard, AgentsBaseCard, TOKEN_ECONOMY_DEFAULTS, type TokenEconomySavingsState, type TokenEconomySavingsSummary } from './settings-agents-runtime-card'
import { AgentsDiagnosticsCard, AgentsPermissionsCard, AgentsSkillsCard } from './settings-agents-diagnostics-card'
import { AgentsMcpCard } from './settings-agents-mcp-card'

const EMPTY_SAVINGS_STATE: TokenEconomySavingsState = { loading: false, loaded: false, summary: null }

function usageNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

async function loadTokenEconomySavingsSummary(): Promise<TokenEconomySavingsSummary | null> {
  if (typeof window === 'undefined' || typeof window.dsGui?.runtimeRequest !== 'function') return null
  const response = await window.dsGui.runtimeRequest('/v1/usage?group_by=thread', 'GET')
  if (!response.ok || !response.body.trim()) return null
  const parsed = parseUsageResponse<{ totals?: Record<string, unknown> }>(response.body, 'token economy usage')
  const totals = parsed.totals ?? {}
  const tokens = usageNumber(totals.token_economy_savings_tokens)
  const costUsd = usageNumber(totals.token_economy_savings_usd)
  const costCny = typeof totals.token_economy_savings_cny === 'number' && Number.isFinite(totals.token_economy_savings_cny)
    ? totals.token_economy_savings_cny
    : null
  if (tokens <= 0 && costUsd <= 0 && (costCny ?? 0) <= 0) return null
  return { tokens, costUsd, costCny }
}

function useTokenEconomySavings(enabled: boolean): TokenEconomySavingsState {
  const [state, setState] = useState<TokenEconomySavingsState>(EMPTY_SAVINGS_STATE)
  useEffect(() => {
    let cancelled = false
    if (!enabled) { setState(EMPTY_SAVINGS_STATE); return }
    setState((current) => ({ ...current, loading: true }))
    void loadTokenEconomySavingsSummary()
      .then((summary) => { if (!cancelled) setState({ loading: false, loaded: true, summary }) })
      .catch(() => { if (!cancelled) setState({ loading: false, loaded: true, summary: null }) })
    return () => { cancelled = true }
  }, [enabled])
  return state
}

export function AgentsSettingsSection({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { t, juscite, updateJuscite, scrollToAgentSection } = ctx
  const tokenEconomy = {
    ...TOKEN_ECONOMY_DEFAULTS,
    ...(juscite.tokenEconomy ?? {}),
    enabled: juscite.tokenEconomy?.enabled ?? juscite.tokenEconomyMode ?? false,
    historyHygiene: { ...TOKEN_ECONOMY_DEFAULTS.historyHygiene, ...(juscite.tokenEconomy?.historyHygiene ?? {}) }
  }
  const savingsState = useTokenEconomySavings(tokenEconomy.enabled)
  const updateTokenEconomy = (patch: Record<string, unknown>): void => {
    const enabled = typeof patch.enabled === 'boolean' ? patch.enabled : tokenEconomy.enabled
    updateJuscite({ tokenEconomyMode: enabled, tokenEconomy: { ...tokenEconomy, ...patch, enabled } })
  }

  return (
    <>
      {!ctx.gatewayPanel ? (
        <>
          <div className="mb-6 flex flex-wrap gap-2">
            <SectionJumpButton label={t('agentsQuickBase')} onClick={() => scrollToAgentSection('agents')} />
            <SectionJumpButton label={t('agentsQuickSkill')} onClick={() => scrollToAgentSection('skill')} />
            <SectionJumpButton label={t('agentsQuickMcp')} onClick={() => scrollToAgentSection('mcp')} />
            <SectionJumpButton label={t('agentsQuickPermissions')} onClick={() => scrollToAgentSection('permissions')} />
          </div>
          <AgentsBaseCard ctx={ctx} tokenEconomy={tokenEconomy} tokenEconomySavingsState={savingsState} updateTokenEconomy={updateTokenEconomy} />
          <AgentsAdvancedCard ctx={ctx} />
          <AgentsDiagnosticsCard ctx={ctx} />
        </>
      ) : null}
      {!ctx.gatewayPanel || ctx.gatewayPanel === 'skills' ? <AgentsSkillsCard ctx={ctx} /> : null}
      {!ctx.gatewayPanel || ctx.gatewayPanel === 'mcp' ? <AgentsMcpCard ctx={ctx} /> : null}
      {!ctx.gatewayPanel ? <AgentsPermissionsCard ctx={ctx} /> : null}
    </>
  )
}
