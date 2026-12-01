import { describe, expect, it } from 'vitest'
import { isAllowedSiweHost } from './validate'

describe('SIWE host allowlist (isAllowedSiweHost)', () => {
  it('allows any host when SIWE_ALLOWED_HOSTS is empty or unset', () => {
    expect(isAllowedSiweHost('localhost:3000', '')).toBe(true)
    expect(isAllowedSiweHost('chainroll.art', undefined)).toBe(true)
  })

  it('allows configured hosts and rejects spoofed hosts', () => {
    const allowlist = 'chainroll.art, www.chainroll.art'
    expect(isAllowedSiweHost('chainroll.art', allowlist)).toBe(true)
    expect(isAllowedSiweHost('WWW.CHAINROLL.ART', allowlist)).toBe(true)
    expect(isAllowedSiweHost('chainroll.art:443', allowlist)).toBe(true)
    expect(isAllowedSiweHost('chainroll.art, 10.0.0.1', allowlist)).toBe(true)
    expect(isAllowedSiweHost('evil.example.com', allowlist)).toBe(false)
    expect(isAllowedSiweHost('', allowlist)).toBe(false)
  })
})
