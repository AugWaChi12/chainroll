import { getSiteBaseUrl, notifyTelegramAsync } from '@/server/alerts/telegram'
import {
  deleteStagedUpload,
  fetchExpiredStagedUploads,
  getRollMetaFromDbOrChain,
  saveSyncedShotKey,
  verifyPhotoHashOrigin,
} from '@/server/db'
import { getR2Config, signR2PresignedUrl } from '@/server/storage/r2'
import crypto from 'node:crypto'
import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

function isAuthorizedCron(req: Request): boolean {
  const expected = (process.env.CRON_SECRET || process.env.SESSION_SECRET || '').trim()
  if (expected.length < 16) return false
  const header = req.headers.get('authorization') ?? ''
  if (!header.startsWith('Bearer ')) return false
  const token = header.slice('Bearer '.length).trim()
  return Boolean(token) && safeEqual(token, expected)
}

/**
 * POST /api/cron/cleanup-staged
 * Scheduled at 00:00 Asia/Bangkok (UTC+7).
 * Inspects pre-staged R2 uploads older than `minAgeMinutes` (default 30 min):
 *   - If confirmed on KUB Chain (user signed & closed tab) → rescues & promotes into `public.shots`.
 *   - If unconfirmed / abandoned → deletes the object from R2 and removes from `public.staged_uploads`.
 */
export async function POST(req: Request) {
  if (!isAuthorizedCron(req)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }

  const r2 = getR2Config()
  if (!r2) {
    return NextResponse.json(
      { ok: false, r2Enabled: false, error: 'R2 storage not configured' },
      { status: 503 },
    )
  }

  const url = new URL(req.url)
  const rawMinAge = Number(url.searchParams.get('minAgeMinutes') ?? 30)
  const minAgeMinutes = Number.isFinite(rawMinAge) ? Math.max(0, Math.min(1440, rawMinAge)) : 30

  let checked = 0
  let rescued = 0
  let deleted = 0
  let failed = 0

  try {
    const expired = await fetchExpiredStagedUploads(minAgeMinutes, 200)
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

        // Not confirmed on-chain: delete unused photo from R2 private bucket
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

    if (rescued > 0 || deleted > 0 || failed > 0) {
      const base = getSiteBaseUrl()
      notifyTelegramAsync({
        severity: failed > 0 ? 'P1' : 'P2',
        channel: 'ops',
        tag: 'CRON R2 SWEEP',
        title: 'Scheduled R2 Pre-Stage Cleanup Report',
        fields: [
          { label: 'Checked', value: String(checked) },
          { label: 'Rescued / Deleted / Failed', value: `${rescued} / ${deleted} / ${failed}` },
          { label: 'Min Age', value: `${minAgeMinutes} min` },
        ],
        buttons: [{ text: '⚙️ Open Infra Ops', url: `${base}/admin/ops` }],
      })
    }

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
      { ok: false, error: err instanceof Error ? err.message : 'Cleanup failed' },
      { status: 500 },
    )
  }
}
