import {
  getSiteBaseUrl,
  getTelegramAlertPolicy,
  getTelegramConfig,
  normalizeTelegramPolicy,
  notifyTelegramAsync,
  saveTelegramAlertPolicy,
  sendTelegramAlert,
  sendTestTelegramAlert,
  shortAddr,
  trackAdminAuthFailure,
} from '@/server/alerts/telegram'
import { getServerSession, permissionsForRole, resolveAdminRole } from '@/server/auth/session'
import {
  deleteStagedUpload,
  fetchAdminDashboardFromDb,
  fetchExpiredStagedUploads,
  getRollMetaFromDbOrChain,
  getSql,
  saveSyncedShotKey,
  verifyPhotoHashOrigin,
} from '@/server/db'
import { checkRateLimit, clientIpFromRequest } from '@/server/security/rate-limit'
import { getR2Config, signR2PresignedUrl } from '@/server/storage/r2'
import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

/**
 * GET /api/admin/ops
 * Returns live operational config (Telegram alerting connection status + policy).
 */
export async function GET(req: Request) {
  const ip = clientIpFromRequest(req)
  const rl = checkRateLimit(`admin:ops:get:${ip}`, 60, 60_000)
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: 'Rate limit exceeded' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
    )
  }

  const session = await getServerSession()
  if (!session) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }
  const role = await resolveAdminRole(session.address)
  if (!permissionsForRole(role).canRead) {
    trackAdminAuthFailure(ip, session.address, 'GET /api/admin/ops')
    return NextResponse.json({ ok: false, error: 'Admin access required' }, { status: 403 })
  }

  const cfg = getTelegramConfig()
  const policy = await getTelegramAlertPolicy()
  return NextResponse.json({
    ok: true,
    telegram: {
      configured: cfg.configured,
      mode: cfg.mode,
      policy,
    },
  })
}

/**
 * POST /api/admin/ops
 * Admin-authenticated infrastructure actions:
 *   - default / `r2.cleanup`: trigger R2 staged uploads cleanup & rescue
 *   - `telegram.test`: send immediate test ping to configured Telegram bot
 *   - `telegram.digest`: send P3 Daily Executive Summary immediately
 *   - `telegram.policy`: update persistent Telegram alert policy in PostgreSQL (SUPER_ADMIN only)
 */
export async function POST(req: Request) {
  const ip = clientIpFromRequest(req)
  const rl = checkRateLimit(`admin:ops:${ip}`, 15, 60_000)
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: 'Rate limit exceeded' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
    )
  }

  const session = await getServerSession()
  if (!session) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }
  const role = await resolveAdminRole(session.address)
  const perms = permissionsForRole(role)
  if (!perms.canRunOps) {
    trackAdminAuthFailure(ip, session.address, 'POST /api/admin/ops')
    return NextResponse.json(
      { ok: false, error: 'SUPER_ADMIN or CURATOR role required' },
      { status: 403 },
    )
  }

  let body: Record<string, unknown> = {}
  try {
    const raw = await req.text()
    if (raw.trim()) {
      body = (JSON.parse(raw) as Record<string, unknown>) ?? {}
    }
  } catch {
    body = {}
  }

  const action = typeof body.action === 'string' ? body.action : 'r2.cleanup'

  if (action === 'telegram.test') {
    const res = await sendTestTelegramAlert(session.address)
    return NextResponse.json(res, { status: res.ok ? 200 : 502 })
  }

  if (action === 'telegram.policy') {
    if (!perms.canManagePolicy) {
      return NextResponse.json(
        { ok: false, error: 'SUPER_ADMIN role required to edit alert policies' },
        { status: 403 },
      )
    }
    try {
      const normalized = normalizeTelegramPolicy(body.policy)
      const saved = await saveTelegramAlertPolicy(normalized, session.address)
      return NextResponse.json({ ok: true, policy: saved })
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: err instanceof Error ? err.message : 'Failed to save alert policy' },
        { status: 500 },
      )
    }
  }

  if (action === 'telegram.digest') {
    try {
      const data = await fetchAdminDashboardFromDb()
      const pendingReports = data.moderation.filter((r) => r.status === 'pending').length
      const pdpaPending = data.moderation.filter(
        (r) => r.status === 'pending' && r.reason === 'pdpa',
      ).length
      const base = getSiteBaseUrl()
      const res = await sendTelegramAlert({
        severity: 'P3',
        channel: 'digest',
        tag: 'ON-DEMAND DIGEST',
        title: 'ChainRoll Live Executive Summary',
        fields: [
          {
            label: 'Active Users (24h / 7d)',
            value: `${data.kpis.uaw24h} / ${data.kpis.uaw7d} wallets`,
          },
          {
            label: 'Rolls / Shots Confirmed',
            value: `${data.ops.counts.rolls} rolls · ${data.ops.counts.shots} shots`,
          },
          {
            label: 'Feed Posts / Prints',
            value: `${data.ops.counts.posts} posts · ${data.kpis.printsTotal} prints`,
          },
          {
            label: 'Print Volume / Escrow',
            value: `${data.kpis.printsVolumeKub.toFixed(2)} KUB vol · ${data.kpis.activeEscrowKub.toFixed(2)} KUB escrow`,
          },
          {
            label: 'Zurich EIP-1559 Burnt',
            value: `${data.kpis.estimatedBurntKub.toFixed(6)} KUB`,
          },
          {
            label: 'Moderation Queue',
            value:
              pendingReports > 0
                ? `${pendingReports} pending${pdpaPending > 0 ? ` (${pdpaPending} PDPA)` : ''}`
                : '0 pending (Clear)',
          },
          { label: 'Triggered By', value: shortAddr(session.address) },
        ],
        buttons: [{ text: '📊 Open Admin Overview', url: `${base}/admin` }],
        force: true,
      })
      return NextResponse.json(res, { status: res.ok ? 200 : 502 })
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: err instanceof Error ? err.message : 'Digest failed' },
        { status: 500 },
      )
    }
  }

  // Default action: r2.cleanup
  const r2 = getR2Config()
  if (!r2) {
    return NextResponse.json(
      { ok: false, r2Enabled: false, error: 'R2 storage not configured' },
      { status: 503 },
    )
  }

  let minAgeMinutes = 30
  if (typeof body.minAgeMinutes === 'number' && Number.isFinite(body.minAgeMinutes)) {
    minAgeMinutes = Math.max(0, Math.min(1440, Math.floor(body.minAgeMinutes)))
  }

  let checked = 0
  let rescued = 0
  let deleted = 0
  let failed = 0

  try {
    const expired = await fetchExpiredStagedUploads(minAgeMinutes, 100)
    const rollMetaCache = new Map<number, Awaited<ReturnType<typeof getRollMetaFromDbOrChain>>>()

    for (const item of expired) {
      checked += 1
      try {
        const origin = await verifyPhotoHashOrigin({
          photoHash: item.photoHash,
          expectedRollId: item.rollId,
          rpcRetries: 1,
        })
        if (origin.ok && origin.frame) {
          let meta = rollMetaCache.get(item.rollId)
          if (meta === undefined) {
            meta = await getRollMetaFromDbOrChain(item.rollId)
            rollMetaCache.set(item.rollId, meta)
          }
          if (meta) {
            await saveSyncedShotKey({
              rollId: item.rollId,
              owner: meta.owner,
              filmId: meta.filmId,
              frames: meta.frames,
              frame: origin.frame,
              photoHash: item.photoHash,
              r2PrivateKey: item.r2PrivateKey,
            })
            rescued += 1
            continue
          }
        }

        const delUrl = signR2PresignedUrl({
          config: r2,
          method: 'DELETE',
          bucket: r2.privateBucket,
          key: item.r2PrivateKey,
          expiresInSec: 60,
        })
        const delRes = await fetch(delUrl, { method: 'DELETE' })
        if (delRes.ok || delRes.status === 204 || delRes.status === 404) {
          await deleteStagedUpload(item.photoHash)
          deleted += 1
        } else {
          failed += 1
        }
      } catch {
        failed += 1
      }
    }

    const sql = getSql()
    const auditId = `aud-ops-${Date.now()}`
    await sql`
      INSERT INTO public.admin_log (id, actor, category, action, target, detail)
      VALUES (
        ${auditId},
        ${session.address.toLowerCase()},
        'ops',
        'r2.cleanup_staged',
        'R2 Staged Uploads',
        ${`minAge=${minAgeMinutes}m · checked=${checked} · rescued=${rescued} · deleted=${deleted} · failed=${failed}`}
      )
      ON CONFLICT (id) DO NOTHING
    `

    const base = getSiteBaseUrl()
    notifyTelegramAsync({
      severity: 'P2',
      channel: 'ops',
      tag: 'R2 SWEEP',
      title: 'Manual R2 Pre-Stage Sweep Finished',
      fields: [
        { label: 'Checked', value: String(checked) },
        { label: 'Rescued / Deleted / Failed', value: `${rescued} / ${deleted} / ${failed}` },
        { label: 'Min Age', value: `${minAgeMinutes} min` },
        { label: 'Admin', value: shortAddr(session.address) },
      ],
      buttons: [{ text: '⚙️ Open Infra Ops', url: `${base}/admin/ops` }],
    })

    return NextResponse.json({
      ok: true,
      minAgeMinutes,
      checked,
      rescued,
      deleted,
      failed,
    })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Ops cleanup failed' },
      { status: 500 },
    )
  }
}
