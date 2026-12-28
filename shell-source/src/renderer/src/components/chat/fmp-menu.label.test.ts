import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('model badge without configured providers', () => {
  const src = readFileSync(new URL('./fmp-menu.tsx', import.meta.url), 'utf8')
  it('shows a neutral state before any model group exists', () => {
    expect(src).toMatch(/providerMenuGroups\.length === 0 \? '未配置模型'/)
  })
})
