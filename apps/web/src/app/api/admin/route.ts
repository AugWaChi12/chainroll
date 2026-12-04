import {
  getSiteBaseUrl,
  notifyTelegramAsync,
  shortAddr,
  trackAdminAuthFailure,
} from '@/server/alerts/telegram'
import { getServerSession, permissionsForRole, resolveAdminRole } from '@/server/auth/session'
import {
  applyAdminActionInDb,
  fetchAdminDashboardFromDb,
  type AdminActionPayload,
} from '@/server/db'
import { checkRateLimit, clientIpFromRequest } from '@/server/security/rate-limit'
import { NextResponse } from 'next/server'
import { z } from 'zod'

export const dynamic = 'force-dynamic'

const evmAddr = z.string().regex(/^0x[a-fA-F0-9]{40}$/)
const hexHash = z.string().regex(/^0x[a-fA-F0-9]{64}$/)

const adminActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('moderation.decide'),
    reportId: z.string().min(1).max(64),
    postId: z.string().min(1).max(64),
    shooter: evmAddr,
    decision: z.enum(['pending', 'approved', 'hidden', 'banned']),
    note: z.string().max(240).optional(),
  }),
  z.object({
    type: z.literal('post.purgeR2'),
    reportId: z.string().min(1).max(64).optional(),
    postId: z.string().min(1).max(64),
    photoHash: hexHash,
    note: z.string().max(240).optional(),
  }),
  z.object({
    type: z.literal('post.bulkHide'),
    postIds: z.array(z.string().min(1).max(64)).min(1).max(50),
    note: z.string().max(240).optional(),
  }),
  z.object({
    type: z.literal('user.setBan'),
    address: evmAddr,
    banned: z.boolean(),
    note: z.string().max(240).optional(),
  }),
  z.object({
    type: z.literal('user.resetStreak'),
    address: evmAddr,
  }),
  z.object({
    type: z.literal('policy.updateGas'),
    policy: z.object({
      freeRollsPerDay: z.number().int().min(1).max(20),
      gaslessTxPerUser: z.number().int().min(1).max(500),
      dailyBudgetKub: z.number().finite().min(1).max(100_000),
      maxTxPerMin: z.number().int().min(1).max(120),
    }),
  }),
  z.object({
    type: z.literal('policy.toggleRateLimit'),
    address: evmAddr,
    limited: z.boolean(),
  }),
])

export async function GET(req: Request) {
  const ip = clientIpFromRequest(req)
  const rl = checkRateLimit(`admin:get:${ip}`, 60, 60_000)
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: 'Rate limit exceeded' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
    )
  }

  // Strictly require verified SIWE session from an authorized admin/auditor wallet
  const session = await getServerSession()
  if (!session) {
    return NextResponse.json(
      { ok: false, code: 'AUTH_REQUIRED', error: 'Sign-In With Ethereum session required' },
      { status: 401 },
    )
  }

  const role = await resolveAdminRole(session.address)
  const perms = permissionsForRole(role)
  if (!perms.canRead) {
    trackAdminAuthFailure(ip, session.address, 'GET /api/admin')
    return NextResponse.json(
      { ok: false, code: 'FORBIDDEN_ROLE', error: 'Admin wallet access required' },
      { status: 403 },
    )
  }

  try {
    const dashboard = await fetchAdminDashboardFromDb()
    return NextResponse.json({ ok: true, role, permissions: perms, ...dashboard })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'admin query failed' },
      { status: 503 },
    )
  }
}

export async function POST(req: Request) {
  const ip = clientIpFromRequest(req)
  const rl = checkRateLimit(`admin:post:${ip}`, 30, 60_000)
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: 'Too many requests' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
    )
  }

  const session = await getServerSession()
  if (!session) {
    return NextResponse.json(
      { ok: false, code: 'AUTH_REQUIRED', error: 'Sign-In With Ethereum session required' },
      { status: 401 },
    )
  }

  const role = await resolveAdminRole(session.address)
  const perms = permissionsForRole(role)
  if (!role) {
    trackAdminAuthFailure(ip, session.address, 'POST /api/admin')
    return NextResponse.json(
      { ok: false, code: 'FORBIDDEN_ROLE', error: 'Authorized admin role required' },
      { status: 403 },
    )
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = adminActionSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: 'Invalid admin action', issues: parsed.error.issues.slice(0, 3) },
      { status: 400 },
    )
  }

  const action = parsed.data
  // Enforce granular per-action RBAC (AUDITOR is strictly read-only)
  if (action.type === 'post.purgeR2' && !perms.canPurgeR2) {
    return NextResponse.json(
      { ok: false, code: 'FORBIDDEN_ROLE', error: 'SUPER_ADMIN role required for R2 hard purge' },
      { status: 403 },
    )
  }
  if (
    (action.type === 'policy.updateGas' || action.type === 'policy.toggleRateLimit') &&
    !perms.canManagePolicy
  ) {
    return NextResponse.json(
      { ok: false, code: 'FORBIDDEN_ROLE', error: 'SUPER_ADMIN role required for policy updates' },
      { status: 403 },
    )
  }
  if (
    (action.type === 'moderation.decide' ||
      action.type === 'post.bulkHide' ||
      action.type === 'user.setBan' ||
      action.type === 'user.resetStreak') &&
    !perms.canModerate
  ) {
    return NextResponse.json(
      { ok: false, code: 'FORBIDDEN_ROLE', error: 'Moderator or Super Admin role required' },
      { status: 403 },
    )
  }

  try {
    const result = await applyAdminActionInDb(action as AdminActionPayload, session.address)
    const base = getSiteBaseUrl()
    const actor = shortAddr(session.address)

    if (action.type === 'post.purgeR2') {
      notifyTelegramAsync({
        severity: 'P0',
        channel: 'critical',
        tag: 'PDPA R2 PURGE',
        title: 'Permanent R2 Media Purge Executed',
        fields: [
          { label: 'Post ID', value: action.postId },
          { label: 'Photo Hash', value: shortAddr(action.photoHash) },
          { label: 'Admin', value: `${actor} (${role})` },
          { label: 'R2 Deleted', value: String(Boolean(result.r2Deleted)) },
        ],
        note: action.note,
        buttons: [{ text: '📜 Open Audit Log', url: `${base}/admin/audit` }],
      })
    } else if (action.type === 'user.setBan') {
      notifyTelegramAsync({
        severity: 'P1',
        channel: 'moderation',
        tag: action.banned ? 'USER BANNED' : 'USER UNBANNED',
        title: action.banned ? 'Wallet Suspended from Platform' : 'Wallet Suspension Lifted',
        fields: [
          { label: 'Wallet', value: shortAddr(action.address) },
          { label: 'Admin', value: `${actor} (${role})` },
        ],
        note: action.note,
        buttons: [{ text: '👥 Open Users', url: `${base}/admin/users` }],
      })
    } else if (action.type === 'policy.toggleRateLimit') {
      notifyTelegramAsync({
        severity: 'P1',
        channel: 'moderation',
        tag: action.limited ? 'WALLET RATE-LIMITED' : 'RATE-LIMIT LIFTED',
        title: 'Gas / API Wallet Quota Changed',
        fields: [
          { label: 'Wallet', value: shortAddr(action.address) },
          { label: 'Admin', value: `${actor} (${role})` },
        ],
        buttons: [{ text: '⛽ Open Gas Control', url: `${base}/admin/gas` }],
      })
    } else if (action.type === 'post.bulkHide') {
      notifyTelegramAsync({
        severity: 'P1',
        channel: 'moderation',
        tag: 'BULK HIDE',
        title: `Bulk Hid ${action.postIds.length} Posts`,
        fields: [
          { label: 'Count', value: String(action.postIds.length) },
          { label: 'Admin', value: `${actor} (${role})` },
        ],
        note: action.note,
        buttons: [{ text: '🛡 Open Moderation', url: `${base}/admin/moderation` }],
      })
    } else if (action.type === 'policy.updateGas') {
      const p = action.policy
      notifyTelegramAsync({
        severity: 'P2',
        channel: 'ops',
        tag: 'GAS POLICY',
        title: 'Global Gas Quota Policy Updated',
        fields: [
          { label: 'Free Rolls/Day', value: String(p.freeRollsPerDay) },
          { label: 'Gasless Tx/User', value: String(p.gaslessTxPerUser) },
          { label: 'Daily Budget', value: `${p.dailyBudgetKub} KUB` },
          { label: 'Max Rate', value: `${p.maxTxPerMin} tx/min` },
          { label: 'Admin', value: actor },
        ],
        buttons: [{ text: '⛽ Open Gas Control', url: `${base}/admin/gas` }],
      })
    }

    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'admin action failed' },
      { status: 500 },
    )
  }
}
