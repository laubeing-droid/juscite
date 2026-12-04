import { describe, expect, it } from 'vitest'
import { LEGAL_PUBLICATION, hasCurrentLegalConsent, needsLegalConsent, type LegalPublication } from './legal-documents'
import type { LegalConsent } from './app-settings-types'

const approved: LegalPublication = { status: 'approved', version: 'synthetic-approved-1', sections: [{ title: '合成协议', body: '仅用于机制测试，不是经批准的法律文本。', kind: 'normal' }], disclaimerSections: [{ title: '合成免责', body: '仅为机制测试文字。', kind: 'normal' }], privacyText: '合成隐私文字' }
const accepted: LegalConsent = { version: approved.version, acceptedAt: '2026-12-04T00:00:00.000Z', kind: 'accepted' }
describe('conditional formal consent', () => {
  it('keeps the actual publication a draft without formal consent prompting', () => {
    expect(LEGAL_PUBLICATION.status).toBe('draft')
    expect(needsLegalConsent(LEGAL_PUBLICATION, null)).toBe(false)
    expect(hasCurrentLegalConsent(LEGAL_PUBLICATION, accepted)).toBe(false)
  })
  it('requests consent for a synthetic approved first start', () => expect(needsLegalConsent(approved, null)).toBe(true))
  it('does not repeat a matching explicit acceptance', () => expect(needsLegalConsent(approved, accepted)).toBe(false))
  it('does not promote a same-version draft reading to acceptance', () => expect(needsLegalConsent(approved, { ...accepted, kind: 'draft-read' })).toBe(true))
  it('requires explicit acceptance of a new version without mutating the old record', () => {
    expect(needsLegalConsent({ ...approved, version: 'synthetic-approved-2' }, accepted)).toBe(true)
    expect(accepted.version).toBe('synthetic-approved-1')
  })
  it('does not transfer acceptance across different publication versions', () => expect(hasCurrentLegalConsent(approved, { ...accepted, version: 'other' })).toBe(false))
})
