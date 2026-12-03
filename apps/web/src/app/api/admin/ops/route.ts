import { getServerSession, permissionsForRole, resolveAdminRole } from '@/server/auth/session'
import {
  deleteStagedUpload,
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
 * POST /api/admin/ops
 * Admin-authenticated infrastructure actions (currently: trigger R2 staged uploads cleanup & rescue).
 */
export async function POST(req: Request) {
  const ip = clientIpFromRequest(req)
  const rl = checkRateLimit(`admin:ops:${ip}`, 10, 60_000)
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
  if (!permissionsForRole(role).canRunOps) {
    return NextResponse.json(
      { ok: false, error: 'SUPER_ADMIN or CURATOR role required' },
      { status: 403 },
    )
  }

  const r2 = getR2Config()
  if (!r2) {
    return NextResponse.json(
      { ok: false, r2Enabled: false, error: 'R2 storage not configured' },
      { status: 503 },
    )
  }

  let minAgeMinutes = 30
  try {
    const body = (await req.json()) as { minAgeMinutes?: number }
    if (typeof body.minAgeMinutes === 'number' && Number.isFinite(body.minAgeMinutes)) {
      minAgeMinutes = Math.max(0, Math.min(1440, Math.floor(body.minAgeMinutes)))
    }
  } catch {
    // default 30 min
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
