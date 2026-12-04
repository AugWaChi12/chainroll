import { describe, expect, it } from 'vitest'
import { SWARM_AGENTS, qaBoxTone, resolveSwarmPhase } from './swarm-state'

describe('verification swarm canvas state machine', () => {
  it('keeps all 5 lab agents strictly inside mobile safe-zone coordinates', () => {
    expect(SWARM_AGENTS).toHaveLength(5)
    for (const a of SWARM_AGENTS) {
      expect(a.baseX).toBeGreaterThanOrEqual(12)
      expect(a.baseX).toBeLessThanOrEqual(84)
      expect(a.baseY).toBeGreaterThanOrEqual(14)
      expect(a.baseY).toBeLessThanOrEqual(82)
      expect(a.settledX).toBeGreaterThanOrEqual(12)
      expect(a.settledX).toBeLessThanOrEqual(84)
      expect(a.settledY).toBeGreaterThanOrEqual(14)
      expect(a.settledY).toBeLessThanOrEqual(82)
    }
  })

  it('resolves showcase mode cleanly', () => {
    expect(resolveSwarmPhase({ mode: 'showcase' })).toBe('showcase-loop')
  })

  it('resolves verify mode transitions honestly (pass vs mismatch)', () => {
    expect(resolveSwarmPhase({ mode: 'verify', checking: false, verified: null })).toBe('idle')
    expect(resolveSwarmPhase({ mode: 'verify', checking: true, verified: null })).toBe('scanning')
    expect(resolveSwarmPhase({ mode: 'verify', checking: false, verified: true })).toBe('verified')
    expect(resolveSwarmPhase({ mode: 'verify', checking: false, verified: false })).toBe('mismatch')

    expect(qaBoxTone('verified')).toBe('success')
    expect(qaBoxTone('mismatch')).toBe('danger')
    expect(qaBoxTone('scanning')).toBe('neutral')
  })

  it('resolves darkroom mode transitions including wallet rejection safely', () => {
    expect(resolveSwarmPhase({ mode: 'darkroom', txStage: null, inTank: false })).toBe('idle')
    expect(
      resolveSwarmPhase({
        mode: 'darkroom',
        confirmingProgress: { done: 1, total: 3 },
        txStage: 'signing',
      }),
    ).toBe('auto-confirming')
    expect(resolveSwarmPhase({ mode: 'darkroom', txStage: 'mining' })).toBe('developing')
    expect(resolveSwarmPhase({ mode: 'darkroom', inTank: true })).toBe('developing')
    expect(resolveSwarmPhase({ mode: 'darkroom', txStage: 'confirmed' })).toBe('verified')
    expect(resolveSwarmPhase({ mode: 'darkroom', txStage: 'failed' })).toBe('rejected')
    expect(qaBoxTone('rejected')).toBe('danger')
  })
})
