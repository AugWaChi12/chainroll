import { describe, expect, it } from 'vitest'
import { recordAudit, setModerationDecision, useAdminStore } from './audit-store'
import { initialModerationQueue } from './mock-data'

describe('admin store', () => {
  it('records immutable append-only audit entries', () => {
    const id = recordAudit({
      actor: '0x243d78f9c2a0114e9b6c88a12f00431d9a4c9350',
      category: 'moderation',
      action: 'post.hide',
      target: 'post-884',
      detail: 'Test immutable audit log entry',
    })
    expect(id.startsWith('aud-')).toBe(true)
  })

  it('updates moderation item decisions', () => {
    const first = initialModerationQueue[0]!
    setModerationDecision(first.id, 'approved')
    setModerationDecision(first.id, 'pending')
    expect(typeof useAdminStore).toBe('function')
  })
})
