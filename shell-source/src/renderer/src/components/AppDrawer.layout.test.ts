import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('AppDrawer rail offset', () => {
  const src = readFileSync(new URL('./AppDrawer.tsx', import.meta.url), 'utf8')
  it('starts after the 48px rail so the rail stays clickable', () => {
    expect(src).toContain('left-[48px] z-40')
    expect(src).not.toContain('left-0 z-40')
  })
})
