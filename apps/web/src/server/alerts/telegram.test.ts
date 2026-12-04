import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/server/db', () => ({
  ensureEnterpriseAdminTables: async () => {},
  getSql: () => {
    throw new Error('no db in unit test')
  },
}))

import {
  DEFAULT_TELEGRAM_ALERT_POLICY,
  checkCooldown,
  checkGrowthRateLimit,
  escapeTelegramHtml,
  formatTelegramMessageHtml,
  isInQuietHours,
  normalizeTelegramPolicy,
  resetAlertCachesForTests,
  shouldAllowAlertByPolicy,
  shortAddr,
} from './telegram'

describe('telegram alerting engine', () => {
  afterEach(() => {
    resetAlertCachesForTests()
  })

  it('escapes HTML special characters safely', () => {
    expect(escapeTelegramHtml('<script>&"test"</script>')).toBe(
      '&lt;script&gt;&amp;"test"&lt;/script&gt;',
    )
  })

  it('shortens EVM addresses consistently', () => {
    expect(shortAddr('0x7B61E12C720FcD4aa01B572bff203af760c7DDd4')).toBe('0x7B61…DDd4')
    expect(shortAddr('short')).toBe('short')
  })

  it('evaluates Bangkok ICT quiet hours including midnight wrap-around', () => {
    const policy = { ...DEFAULT_TELEGRAM_ALERT_POLICY, quietHoursStart: 23, quietHoursEnd: 7 }
    // 16:30 UTC = 23:30 ICT (inside quiet hours)
    expect(isInQuietHours(policy, new Date('2026-12-04T16:30:00Z'))).toBe(true)
    // 23:00 UTC = 06:00 ICT (inside quiet hours)
    expect(isInQuietHours(policy, new Date('2026-12-04T23:00:00Z'))).toBe(true)
    // 03:00 UTC = 10:00 ICT (outside quiet hours)
    expect(isInQuietHours(policy, new Date('2026-12-04T03:00:00Z'))).toBe(false)
  })

  it('enforces severity policy switches cleanly', () => {
    const disabledAll = { ...DEFAULT_TELEGRAM_ALERT_POLICY, enabled: false }
    expect(shouldAllowAlertByPolicy('P0', disabledAll)).toBe(false)

    const onlyP0 = {
      ...DEFAULT_TELEGRAM_ALERT_POLICY,
      enableP0: true,
      enableP1: false,
      enableP2: false,
      enableDigest: false,
    }
    expect(shouldAllowAlertByPolicy('P0', onlyP0)).toBe(true)
    expect(shouldAllowAlertByPolicy('P1', onlyP0)).toBe(false)
    expect(shouldAllowAlertByPolicy('P2', onlyP0)).toBe(false)
    expect(shouldAllowAlertByPolicy('P3', onlyP0)).toBe(false)
  })

  it('deduplicates repeated alerts within cooldown window', () => {
    expect(checkCooldown('gas:low', 60_000)).toBe(true)
    expect(checkCooldown('gas:low', 60_000)).toBe(false)
    expect(checkCooldown('other:key', 60_000)).toBe(true)
  })

  it('formats structured HTML message with ICT timestamp', () => {
    const html = formatTelegramMessageHtml(
      {
        severity: 'P0',
        channel: 'critical',
        tag: 'PDPA REPORT',
        title: 'PDPA Takedown Request',
        fields: [
          { label: 'Post ID', value: 'p-7b654ead' },
          { label: 'Reporter', value: '0x8A90…d4e5' },
        ],
        note: 'Remove <face>',
      },
      new Date('2026-12-04T03:30:00Z'),
    )
    expect(html).toContain('🚨 <b>[P0 · PDPA REPORT]</b> PDPA Takedown Request')
    expect(html).toContain('<b>Post ID:</b> <code>p-7b654ead</code>')
    expect(html).toContain('Remove &lt;face&gt;')
    expect(html).toContain('2026-12-04 10:30:00 ICT')
  })

  it('normalizes malformed alert policy input safely', () => {
    const normalized = normalizeTelegramPolicy({
      enabled: false,
      minPrintKub: -5,
      quietHoursStart: 99,
      quietHoursEnd: null,
    })
    expect(normalized.enabled).toBe(false)
    expect(normalized.minPrintKub).toBe(0)
    expect(normalized.quietHoursStart).toBe(23)
    expect(normalized.quietHoursEnd).toBeNull()
  })

  it('controls growth signals independently and caps burst at 10 per 10 minutes', () => {
    const growthOff = { ...DEFAULT_TELEGRAM_ALERT_POLICY, enableGrowth: false }
    expect(shouldAllowAlertByPolicy('P2', growthOff, 'growth')).toBe(false)
    expect(shouldAllowAlertByPolicy('P2', growthOff, 'ops')).toBe(true)

    const baseTime = 1_700_000_000_000
    for (let i = 0; i < 10; i++) {
      expect(checkGrowthRateLimit(baseTime + i * 1000)).toBe(true)
    }
    // 11th event inside 10-minute window is dropped cleanly
    expect(checkGrowthRateLimit(baseTime + 30_000)).toBe(false)
    // After 10 minutes + 1s, window slides and allows again
    expect(checkGrowthRateLimit(baseTime + 10 * 60 * 1000 + 1000)).toBe(true)
  })
})
