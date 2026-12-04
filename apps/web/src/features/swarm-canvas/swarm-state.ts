export type SwarmAgentId = 'kubHash' | 'opticsCheck' | 'filmLab' | 'vaultSync' | 'qaCheck'

export type SwarmAgentSpec = {
  id: SwarmAgentId
  color: string
  /** Safe-zone percentage coordinates (guaranteed inside 12%..84% X, 14%..82% Y). */
  baseX: number
  baseY: number
  settledX: number
  settledY: number
  animClass: string
  /** Flip badge to the left of the arrow on right-side cursors so labels never clip off-screen. */
  alignRight?: boolean
}

export const SWARM_AGENTS: readonly SwarmAgentSpec[] = [
  {
    id: 'kubHash',
    color: '#F59E0B',
    baseX: 16,
    baseY: 20,
    settledX: 14,
    settledY: 16,
    animClass: 'cr-swarm-a',
  },
  {
    id: 'opticsCheck',
    color: '#06B6D4',
    baseX: 78,
    baseY: 22,
    settledX: 82,
    settledY: 18,
    animClass: 'cr-swarm-b',
    alignRight: true,
  },
  {
    id: 'filmLab',
    color: '#A855F7',
    baseX: 18,
    baseY: 74,
    settledX: 14,
    settledY: 78,
    animClass: 'cr-swarm-c',
  },
  {
    id: 'vaultSync',
    color: '#10B981',
    baseX: 76,
    baseY: 76,
    settledX: 82,
    settledY: 78,
    animClass: 'cr-swarm-d',
    alignRight: true,
  },
  {
    id: 'qaCheck',
    color: '#EF4444',
    baseX: 56,
    baseY: 54,
    settledX: 62,
    settledY: 58,
    animClass: 'cr-swarm-qa',
  },
] as const

export type SwarmPhase =
  | 'idle'
  | 'showcase-loop'
  | 'scanning'
  | 'auto-confirming'
  | 'developing'
  | 'verified'
  | 'mismatch'
  | 'rejected'

export type SwarmStateInput =
  | {
      mode: 'showcase'
    }
  | {
      mode: 'verify'
      checking: boolean
      verified: boolean | null
    }
  | {
      mode: 'darkroom'
      confirmingProgress?: { done: number; total: number } | null
      txStage?: 'signing' | 'mining' | 'confirmed' | 'failed' | null
      inTank?: boolean
    }

export function resolveSwarmPhase(input: SwarmStateInput): SwarmPhase {
  if (input.mode === 'showcase') {
    return 'showcase-loop'
  }
  if (input.mode === 'verify') {
    if (input.checking) return 'scanning'
    if (input.verified === true) return 'verified'
    if (input.verified === false) return 'mismatch'
    return 'idle'
  }
  // mode === 'darkroom'
  if (input.txStage === 'failed') return 'rejected'
  if (input.confirmingProgress && input.confirmingProgress.total > 0) {
    return 'auto-confirming'
  }
  if (input.txStage === 'confirmed') return 'verified'
  if (input.txStage === 'signing' || input.txStage === 'mining' || input.inTank) {
    return 'developing'
  }
  return 'idle'
}

export function qaBoxTone(phase: SwarmPhase): 'danger' | 'success' | 'neutral' {
  if (phase === 'mismatch' || phase === 'rejected') return 'danger'
  if (phase === 'verified') return 'success'
  return 'neutral'
}
