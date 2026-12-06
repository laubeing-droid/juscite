import { describe, expect, it } from 'vitest'
import { UI_FONT_SCALES, normalizeUiFontScale, normalizeAppSettings, type AppSettingsV1 } from './app-settings'
import { coerceRendererSettings } from '../renderer/src/components/settings-utils'
import { LEGAL_DOCUMENT_STATUS, LEGAL_DOCUMENT_VERSION } from './legal-documents'

describe('settings center persisted choices', () => {
  for (const scale of UI_FONT_SCALES) it(`preserves ${scale} percent through shared and renderer readers`, () => {
    const raw = { uiFontScale: scale } as AppSettingsV1
    expect(normalizeAppSettings(raw).uiFontScale).toBe(scale)
    expect(coerceRendererSettings(normalizeAppSettings(raw)).uiFontScale).toBe(scale)
  })
  it('retains the three previously persisted sizes', () => {
    for (const scale of ['small', 'medium', 'large']) expect(normalizeUiFontScale(scale)).toBe(scale)
  })
  it('uses the specified default for a missing or invalid scale', () => {
    for (const value of [undefined, '900', '', 140]) expect(normalizeUiFontScale(value)).toBe('100')
  })
  it('preserves classic and defaults to the real modern renderer', () => {
    expect(normalizeAppSettings({ documentLayoutEngine: 'classic' } as AppSettingsV1).documentLayoutEngine).toBe('classic')
    expect(coerceRendererSettings(normalizeAppSettings({} as AppSettingsV1)).documentLayoutEngine).toBe('modern')
  })
  it('does not manufacture legal consent for an existing profile', () => {
    expect(normalizeAppSettings({} as AppSettingsV1).legalConsent).toBe(null)
    expect(LEGAL_DOCUMENT_STATUS).toBe('approved')
  })
  it('keeps the actual version/time/kind of a manual draft reading', () => {
    const legalConsent = { version: LEGAL_DOCUMENT_VERSION, acceptedAt: '2026-12-04T00:00:00.000Z', kind: 'draft-read' as const }
    expect(coerceRendererSettings(normalizeAppSettings({ legalConsent } as AppSettingsV1)).legalConsent).toEqual(legalConsent)
    expect(normalizeAppSettings({ legalConsent: { ...legalConsent, acceptedAt: 'not-a-date' } } as AppSettingsV1).legalConsent).toBe(null)
  })
  it('keeps native audit status visible to renderer but excludes it from persisted normalization', () => {
    const nativeAudit = { recorded: false, code: 'audit_unavailable' }
    expect(coerceRendererSettings({ nativeAudit } as AppSettingsV1).nativeAudit).toEqual(nativeAudit)
    expect(normalizeAppSettings({ nativeAudit } as AppSettingsV1)).not.toHaveProperty('nativeAudit')
  })
})
