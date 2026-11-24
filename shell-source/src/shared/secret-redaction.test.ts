import { describe, expect, it } from 'vitest'
import { redactSecrets, redactSecretText } from './secret-redaction'

describe('secret redaction', () => {
  it('redacts secret-like object keys recursively', () => {
    expect(redactSecrets({
      apiKey: 'sk-test',
      nested: { Authorization: 'Bearer token-value' },
      safe: 'visible'
    })).toEqual({
      apiKey: '<redacted>',
      nested: { Authorization: '<redacted>' },
      safe: 'visible'
    })
  })

  it('redacts inline bearer and token text', () => {
    expect(redactSecretText('Authorization: Bearer abc123 token=secret-value')).toBe(
      'Authorization=<redacted> token=<redacted>'
    )
  })

  it('redacts JSON-quoted credentials even when short (PIT #57)', () => {
    const out = redactSecretText('{"password":"p1","keep":"visible","token":"abcdefgh"}')
    expect(out).not.toContain('p1')
    expect(out).not.toContain('abcdefgh')
    expect(out).toContain('password=<redacted>')
    expect(out).toContain('token=<redacted>')
    expect(out).toContain('visible')
  })
})
