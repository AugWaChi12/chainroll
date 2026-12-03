'use client'

import { useSyncExternalStore } from 'react'
import type {
  AdminUserRow,
  AuditCategory,
  AuditEntry,
  ModerationDecision,
  ModerationItem,
  ShotRow,
} from './mock-data'

export type AdminRole = 'SUPER_ADMIN' | 'CURATOR' | 'MODERATOR' | 'AUDITOR'

export type AdminPermissions = {
  canRead: boolean
  canModerate: boolean
  canCurate: boolean
  canManagePolicy: boolean
  canManageContracts: boolean
  canPurgeR2: boolean
  canRunOps: boolean
}

export type LiveAdminKpis = {
  shotsToday: number
  shotsTotal: number
  txFailed: number
  activeUsers: number
  uaw24h: number
  uaw7d: number
  openReports: number
  hiddenPosts: number
  printsTotal: number
  printsVolumeKub: number
  activeEscrowKub: number
  estimatedBurntKub: number
}

export type LiveGasPolicy = {
  freeRollsPerDay: number
  gaslessTxPerUser: number
  dailyBudgetKub: number
  maxTxPerMin: number
}

export type LiveSpenderRow = {
  address: string
  handle: string | null
  wallet: 'bitkub-next' | 'injected'
  txToday: number
  txTotal: number
  kubSpent: number
  kubBurnt: number
  status: 'normal' | 'flagged' | 'limited'
}

export type LiveOpsStats = {
  r2Configured: boolean
  geminiConfigured: boolean
  counts: {
    users: number
    rolls: number
    shots: number
    posts: number
    prints: number
    stagedUploads: number
    untaggedPosts: number
  }
}

type AdminState = {
  dbConnected: boolean
  loading: boolean
  role: AdminRole | null
  permissions: AdminPermissions
  kpis: LiveAdminKpis
  gasPolicy: LiveGasPolicy
  topSpenders: LiveSpenderRow[]
  ops: LiveOpsStats
  recentShots: ShotRow[]
  audit: AuditEntry[]
  moderation: ModerationItem[]
  users: AdminUserRow[]
}

const EMPTY_PERMS: AdminPermissions = {
  canRead: false,
  canModerate: false,
  canCurate: false,
  canManagePolicy: false,
  canManageContracts: false,
  canPurgeR2: false,
  canRunOps: false,
}

let state: AdminState = {
  dbConnected: false,
  loading: false,
  role: null,
  permissions: EMPTY_PERMS,
  kpis: {
    shotsToday: 0,
    shotsTotal: 0,
    txFailed: 0,
    activeUsers: 0,
    uaw24h: 0,
    uaw7d: 0,
    openReports: 0,
    hiddenPosts: 0,
    printsTotal: 0,
    printsVolumeKub: 0,
    activeEscrowKub: 0,
    estimatedBurntKub: 0,
  },
  gasPolicy: {
    freeRollsPerDay: 2,
    gaslessTxPerUser: 48,
    dailyBudgetKub: 100,
    maxTxPerMin: 5,
  },
  topSpenders: [],
  ops: {
    r2Configured: false,
    geminiConfigured: false,
    counts: {
      users: 0,
      rolls: 0,
      shots: 0,
      posts: 0,
      prints: 0,
      stagedUploads: 0,
      untaggedPosts: 0,
    },
  },
  recentShots: [],
  audit: [],
  moderation: [],
  users: [],
}

const listeners = new Set<() => void>()
let hydrated = false

type AdminApiResponse = {
  ok?: boolean
  role?: AdminRole | null
  permissions?: AdminPermissions
  kpis?: LiveAdminKpis
  gasPolicy?: LiveGasPolicy
  topSpenders?: {
    address: string
    handle: string | null
    wallet: 'bitkub-next' | 'metamask'
    txToday: number
    txTotal: number
    kubSpent: number
    kubBurnt: number
    status: 'normal' | 'flagged' | 'limited'
  }[]
  ops?: LiveOpsStats
  recentShots?: {
    id: string
    frame: string
    shooter: string
    handle: string | null
    film: string
    wallet: 'bitkub-next' | 'metamask'
    txHash: string
    status: 'confirmed' | 'pending' | 'failed'
    minutesAgo: number
  }[]
  moderation?: {
    id: string
    postId: string
    frame: string
    filmId: number
    film: string
    scene: ModerationItem['scene']
    imageUrl: string | null
    shooter: string
    handle: string | null
    caption: string
    photoHash: string
    reason: ModerationItem['reason']
    confidence: number | null
    reporter: string
    reportCount: number
    minutesAgo: number
    status: ModerationDecision
  }[]
  users?: {
    address: string
    handle: string | null
    wallet: 'bitkub-next' | 'metamask'
    rolls: number
    shots: number
    posts: number
    streak: number
    reports: number
    status: 'active' | 'banned'
    lastActiveMinutes: number
  }[]
}

export function refreshAdminDashboard(): Promise<void> {
  if (typeof window === 'undefined' || typeof window.fetch !== 'function') {
    return Promise.resolve()
  }
  state = { ...state, loading: true }
  emit()

  return Promise.all([
    window
      .fetch('/api/admin', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<AdminApiResponse>) : null))
      .catch(() => null),
    window
      .fetch('/api/state', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ ok?: boolean; audit?: AuditEntry[] }>) : null))
      .catch(() => null),
  ]).then(([adminData, stateData]) => {
    let nextState = { ...state, loading: false }

    if (adminData?.ok) {
      nextState = {
        ...nextState,
        dbConnected: true,
        role: adminData.role ?? nextState.role,
        permissions: adminData.permissions ?? nextState.permissions,
        kpis: adminData.kpis ?? nextState.kpis,
        gasPolicy: adminData.gasPolicy ?? nextState.gasPolicy,
        topSpenders: Array.isArray(adminData.topSpenders)
          ? adminData.topSpenders.map((s) => ({
              ...s,
              wallet: s.wallet === 'bitkub-next' ? 'bitkub-next' : 'injected',
            }))
          : nextState.topSpenders,
        ops: adminData.ops ?? nextState.ops,
        recentShots: Array.isArray(adminData.recentShots)
          ? adminData.recentShots.map((r) => ({
              ...r,
              wallet: r.wallet === 'bitkub-next' ? 'bitkub-next' : 'injected',
            }))
          : nextState.recentShots,
        moderation: Array.isArray(adminData.moderation)
          ? adminData.moderation.map((m) => ({
              ...m,
              source: m.confidence !== null ? 'ai' : 'report',
            }))
          : nextState.moderation,
        users: Array.isArray(adminData.users)
          ? adminData.users.map((u) => ({
              address: u.address,
              handle: u.handle,
              wallet: u.wallet === 'bitkub-next' ? 'bitkub-next' : 'injected',
              rolls: u.rolls,
              shots: u.shots,
              posts: u.posts,
              streak: u.streak,
              reports: u.reports,
              status: u.status,
              joinedDaysAgo: Math.max(1, Math.round(u.lastActiveMinutes / 1440)),
            }))
          : nextState.users,
      }
    }

    if (stateData?.ok && Array.isArray(stateData.audit)) {
      nextState = { ...nextState, audit: stateData.audit }
    }

    state = nextState
    emit()
  })
}

function hydrateOnce() {
  if (hydrated || typeof window === 'undefined' || typeof window.fetch !== 'function') return
  hydrated = true
  void refreshAdminDashboard()
}

function syncAuditToDb(payload: unknown) {
  if (typeof window === 'undefined' || typeof window.fetch !== 'function') return
  void window
    .fetch('/api/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    .catch(() => {})
}

async function syncAdminActionToDb(
  payload: unknown,
): Promise<{ ok: boolean; r2Deleted?: boolean }> {
  if (typeof window === 'undefined' || typeof window.fetch !== 'function') {
    return { ok: false }
  }
  try {
    const res = await window.fetch('/api/admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean
      r2Deleted?: boolean
    } | null
    return { ok: Boolean(res.ok && data?.ok), r2Deleted: data?.r2Deleted }
  } catch {
    return { ok: false }
  }
}

function emit() {
  for (const fn of listeners) fn()
}

function subscribe(listener: () => void) {
  hydrateOnce()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot() {
  return state
}

export function useAdminStore() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * Append-only immutable audit logger. Entries can never be deleted — reversals record
 * a compensating event instead (Enterprise compliance).
 */
export function recordAudit(entry: {
  actor: string
  category: AuditCategory
  action: string
  target: string
  detail: string
  txHash?: string
}): string {
  const id = `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const next: AuditEntry = {
    id,
    actor: entry.actor,
    category: entry.category,
    action: entry.action,
    target: entry.target,
    detail: entry.detail,
    txHash: entry.txHash,
    minutesAgo: 0,
  }
  state = { ...state, audit: [next, ...state.audit] }
  emit()
  syncAuditToDb({ type: 'audit.record', entry: next })
  return id
}

export function setModerationDecision(id: string, status: ModerationDecision, note?: string) {
  const target = state.moderation.find((m) => m.id === id)
  const nextModeration = state.moderation.map((m) => (m.id === id ? { ...m, status } : m))
  const openReports = nextModeration.filter((m) => m.status === 'pending').length

  state = {
    ...state,
    moderation: nextModeration,
    kpis: { ...state.kpis, openReports },
    users:
      status === 'banned' && target
        ? state.users.map((u) =>
            u.address.toLowerCase() === target.shooter.toLowerCase()
              ? { ...u, status: 'banned' }
              : u,
          )
        : state.users,
  }
  emit()

  if (target) {
    void syncAdminActionToDb({
      type: 'moderation.decide',
      reportId: target.id,
      postId: target.postId,
      shooter: target.shooter,
      decision: status,
      note,
    })
  }
}

export async function purgePostFromR2(
  item: ModerationItem,
  note?: string,
): Promise<{ ok: boolean; r2Deleted?: boolean }> {
  const res = await syncAdminActionToDb({
    type: 'post.purgeR2',
    reportId: item.id,
    postId: item.postId,
    photoHash: item.photoHash,
    note,
  })
  if (res.ok) {
    const nextModeration = state.moderation.map((m) =>
      m.id === item.id ? { ...m, status: 'hidden' as const, imageUrl: null } : m,
    )
    state = {
      ...state,
      moderation: nextModeration,
      kpis: {
        ...state.kpis,
        openReports: nextModeration.filter((m) => m.status === 'pending').length,
        hiddenPosts: state.kpis.hiddenPosts + 1,
      },
    }
    emit()
    void refreshAdminDashboard()
  }
  return res
}

export function bulkHidePosts(postIds: string[], actor: string) {
  if (postIds.length === 0) return
  const idSet = new Set(postIds)
  state = {
    ...state,
    recentShots: state.recentShots.map((r) => (idSet.has(r.id) ? { ...r, status: 'failed' } : r)),
    kpis: { ...state.kpis, hiddenPosts: state.kpis.hiddenPosts + postIds.length },
  }
  emit()

  void syncAdminActionToDb({
    type: 'post.bulkHide',
    postIds,
  })
  recordAudit({
    actor,
    category: 'moderation',
    action: 'post.bulk_hide',
    target: `${postIds.length} posts`,
    detail: postIds.join(', '),
  })
}

export function setAdminUserBan(address: string, banned: boolean, note?: string) {
  const norm = address.toLowerCase()
  state = {
    ...state,
    users: state.users.map((u) =>
      u.address.toLowerCase() === norm ? { ...u, status: banned ? 'banned' : 'active' } : u,
    ),
  }
  emit()
  void syncAdminActionToDb({
    type: 'user.setBan',
    address: norm,
    banned,
    note,
  })
}

export function resetAdminUserStreak(address: string) {
  const norm = address.toLowerCase()
  state = {
    ...state,
    users: state.users.map((u) => (u.address.toLowerCase() === norm ? { ...u, streak: 0 } : u)),
  }
  emit()
  void syncAdminActionToDb({
    type: 'user.resetStreak',
    address: norm,
  })
}

export async function saveGasPolicy(policy: LiveGasPolicy): Promise<boolean> {
  const res = await syncAdminActionToDb({
    type: 'policy.updateGas',
    policy,
  })
  if (res.ok) {
    state = { ...state, gasPolicy: policy }
    emit()
    void refreshAdminDashboard()
  }
  return res.ok
}

export async function toggleSpenderRateLimit(address: string, limited: boolean): Promise<boolean> {
  const norm = address.toLowerCase()
  const res = await syncAdminActionToDb({
    type: 'policy.toggleRateLimit',
    address: norm,
    limited,
  })
  if (res.ok) {
    state = {
      ...state,
      topSpenders: state.topSpenders.map((s) =>
        s.address.toLowerCase() === norm ? { ...s, status: limited ? 'limited' : 'normal' } : s,
      ),
    }
    emit()
    void refreshAdminDashboard()
  }
  return res.ok
}

export function downloadCsv(
  filename: string,
  headers: string[],
  rows: (string | number | null | undefined)[][],
) {
  const esc = (v: string | number | null | undefined) => {
    const s = v === null || v === undefined ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const csv = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n')
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}
