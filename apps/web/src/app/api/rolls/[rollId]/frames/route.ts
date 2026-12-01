import {
  fetchStagedUpload,
  fetchStagedUploadsForRoll,
  fetchSyncedShotsForRoll,
  getRollMetaFromDbOrChain,
  saveStagedUpload,
  saveSyncedShotKey,
  verifyPhotoHashOrigin,
} from '@/server/db'
import { checkRateLimit, clientIpFromRequest } from '@/server/security/rate-limit'
import { getR2Config, privateOriginalKey, signR2PresignedUrl } from '@/server/storage/r2'
import { NextResponse } from 'next/server'
import { keccak256 } from 'viem'

export const dynamic = 'force-dynamic'

const MAX_FRAME_BYTES = 650_000
const HASH_RE = /^0x[0-9a-fA-F]{64}$/
const ALLOWED_MIME = new Set(['image/webp', 'image/jpeg'])

function parseRollId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null
  const n = Number(raw)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

/**
 * GET /api/rolls/[rollId]/frames
 * Returns cloud-synced frames for this roll immediately (zero SIWE friction).
 * Auto-heals any pre-staged R2 uploads for this roll that have since been confirmed on KUB Chain.
 */
export async function GET(req: Request, context: { params: Promise<{ rollId: string }> }) {
  const ip = clientIpFromRequest(req)
  const rl = checkRateLimit(`roll-frames:get:${ip}`, 90, 60_000)
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: 'Rate limit exceeded' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
    )
  }

  const { rollId: rawRollId } = await context.params
  const rollId = parseRollId(rawRollId)
  if (!rollId) {
    return NextResponse.json({ ok: false, error: 'Invalid roll id' }, { status: 400 })
  }

  try {
    // Auto-heal: promote any pre-staged uploads for this roll whose tx confirmed on KUB Chain
    const staged = await fetchStagedUploadsForRoll(rollId)
    if (staged.length > 0) {
      const rollMeta = await getRollMetaFromDbOrChain(rollId)
      if (rollMeta) {
        await Promise.all(
          staged.map(async (item) => {
            const origin = await verifyPhotoHashOrigin({
              photoHash: item.photoHash,
              expectedRollId: rollId,
              rpcRetries: 1,
            })
            if (origin.ok && origin.frame) {
              await saveSyncedShotKey({
                rollId,
                owner: rollMeta.owner,
                filmId: rollMeta.filmId,
                frames: rollMeta.frames,
                frame: origin.frame,
                photoHash: item.photoHash,
                r2PrivateKey: item.r2PrivateKey,
              })
            }
          }),
        )
      }
    }

    const shots = await fetchSyncedShotsForRoll(rollId)
    return NextResponse.json(
      {
        ok: true,
        frames: shots.map((s) => ({
          frame: s.frame,
          photoHash: s.photoHash,
          txHash: s.txHash,
          createdAt: s.createdAt,
          url: `/api/rolls/${rollId}/frames/${s.photoHash}`,
        })),
      },
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to load frames' },
      { status: 500 },
    )
  }
}

/**
 * POST /api/rolls/[rollId]/frames
 * Zero-SIWE automatic cloud backup to Cloudflare R2 private bucket (`chainroll-private`).
 *
 * Modes:
 *   - `prestage=1`: Upload immediately when shutter fires (before wallet signing).
 *     Verified by `keccak256(bytes) === photoHash` + valid `rollId`.
 *     Recorded in `public.staged_uploads`; promoted on tx confirmation or purged at midnight if unused.
 *   - `bindOnly=1`: Zero-byte promotion after on-chain tx succeeds when already pre-staged.
 *   - Default: Full verify + upload (uses authoritative on-chain `frame` to prevent client frame drift 403s).
 */
export async function POST(req: Request, context: { params: Promise<{ rollId: string }> }) {
  const ip = clientIpFromRequest(req)
  const rl = checkRateLimit(`roll-frames:post:${ip}`, 90, 60_000)
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: 'Rate limit exceeded' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
    )
  }

  const r2 = getR2Config()
  if (!r2) {
    return NextResponse.json(
      { ok: false, r2Enabled: false, error: 'R2 storage not configured' },
      { status: 503 },
    )
  }

  const { rollId: rawRollId } = await context.params
  const rollId = parseRollId(rawRollId)
  if (!rollId) {
    return NextResponse.json({ ok: false, error: 'Invalid roll id' }, { status: 400 })
  }

  const rollMeta = await getRollMetaFromDbOrChain(rollId)
  if (!rollMeta) {
    return NextResponse.json({ ok: false, error: 'Roll not found' }, { status: 404 })
  }

  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid multipart form data' }, { status: 400 })
  }

  const prestage = String(form.get('prestage') ?? '') === '1'
  const bindOnly = String(form.get('bindOnly') ?? '') === '1'
  const file = form.get('file')
  const frameNum = Number(form.get('frame'))
  const photoHash = String(form.get('photoHash') ?? '')
    .trim()
    .toLowerCase()
  const txHashRaw = String(form.get('txHash') ?? '').trim()
  const txHash = HASH_RE.test(txHashRaw) ? txHashRaw.toLowerCase() : null

  if (!HASH_RE.test(photoHash)) {
    return NextResponse.json({ ok: false, error: 'Invalid photoHash' }, { status: 400 })
  }

  const key = privateOriginalKey(photoHash)

  // Fast path: bind an already pre-staged R2 object to its confirmed on-chain shot (0-byte request)
  if (bindOnly) {
    const originCheck = await verifyPhotoHashOrigin({
      photoHash,
      expectedRollId: rollId,
      rpcRetries: 3,
    })
    if (!originCheck.ok || !originCheck.frame) {
      return NextResponse.json(
        { ok: false, error: 'photoHash is not recorded for this roll on-chain yet' },
        { status: 403 },
      )
    }

    const staged = await fetchStagedUpload(photoHash)
    let existsInR2 = Boolean(staged)
    if (!existsInR2) {
      const headUrl = signR2PresignedUrl({
        config: r2,
        method: 'HEAD',
        bucket: r2.privateBucket,
        key,
        expiresInSec: 60,
      })
      const headRes = await fetch(headUrl, { method: 'HEAD' }).catch(() => null)
      existsInR2 = Boolean(headRes?.ok)
    }

    if (!existsInR2) {
      return NextResponse.json(
        { ok: false, code: 'NOT_STAGED', error: 'Frame not pre-staged in R2' },
        { status: 404 },
      )
    }

    await saveSyncedShotKey({
      rollId,
      owner: rollMeta.owner,
      filmId: rollMeta.filmId,
      frames: rollMeta.frames,
      frame: originCheck.frame,
      photoHash,
      txHash,
      r2PrivateKey: staged?.r2PrivateKey ?? key,
    })

    return NextResponse.json({
      ok: true,
      bound: true,
      frame: originCheck.frame,
      url: `/api/rolls/${rollId}/frames/${photoHash}`,
    })
  }

  if (!(file instanceof Blob)) {
    return NextResponse.json({ ok: false, error: 'Missing image file' }, { status: 400 })
  }
  if (!Number.isInteger(frameNum) || frameNum < 1 || frameNum > 72) {
    return NextResponse.json({ ok: false, error: 'Invalid frame number' }, { status: 400 })
  }
  if (file.size === 0 || file.size > MAX_FRAME_BYTES) {
    return NextResponse.json({ ok: false, error: 'File size out of bounds' }, { status: 413 })
  }

  const bytes = new Uint8Array(await file.arrayBuffer())
  // 1) Cryptographic integrity check: uploaded bytes MUST hash to photoHash
  const computedHash = keccak256(bytes).toLowerCase()
  if (computedHash !== photoHash) {
    return NextResponse.json(
      { ok: false, error: 'Image digest does not match photoHash' },
      { status: 400 },
    )
  }

  // 2) Pre-stage mode: store directly in R2 + staged_uploads before tx signs.
  //    Unconfirmed staged files are automatically cleaned up at midnight (00:00 Asia/Bangkok).
  if (prestage) {
    const contentType = ALLOWED_MIME.has(file.type) ? file.type : 'image/webp'
    const putUrl = signR2PresignedUrl({
      config: r2,
      method: 'PUT',
      bucket: r2.privateBucket,
      key,
      expiresInSec: 120,
      contentType,
    })

    try {
      const putRes = await fetch(putUrl, {
        method: 'PUT',
        headers: { 'Content-Type': contentType },
        body: bytes,
      })
      if (!putRes.ok) {
        return NextResponse.json(
          { ok: false, error: `R2 pre-stage failed (${putRes.status})` },
          { status: 502 },
        )
      }

      // If tx already landed on-chain, promote immediately; otherwise keep in staged_uploads
      const originCheck = await verifyPhotoHashOrigin({
        photoHash,
        expectedRollId: rollId,
        rpcRetries: 1,
      })
      if (originCheck.ok && originCheck.frame) {
        await saveSyncedShotKey({
          rollId,
          owner: rollMeta.owner,
          filmId: rollMeta.filmId,
          frames: rollMeta.frames,
          frame: originCheck.frame,
          photoHash,
          txHash,
          r2PrivateKey: key,
        })
        return NextResponse.json({
          ok: true,
          staged: false,
          frame: originCheck.frame,
          url: `/api/rolls/${rollId}/frames/${photoHash}`,
        })
      }

      await saveStagedUpload({ photoHash, rollId, r2PrivateKey: key })
      return NextResponse.json({
        ok: true,
        staged: true,
        url: `/api/rolls/${rollId}/frames/${photoHash}`,
      })
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: err instanceof Error ? err.message : 'Frame pre-stage failed' },
        { status: 500 },
      )
    }
  }

  // 3) Confirmed upload mode: verify on-chain origin by (photoHash, rollId) and use authoritative on-chain frame
  const originCheck = await verifyPhotoHashOrigin({
    photoHash,
    expectedRollId: rollId,
    rpcRetries: 3,
  })
  if (!originCheck.ok) {
    return NextResponse.json(
      { ok: false, error: 'photoHash is not recorded for this roll on-chain' },
      { status: 403 },
    )
  }

  const authoritativeFrame = originCheck.frame ?? frameNum
  const existingStaged = await fetchStagedUpload(photoHash)
  const contentType = ALLOWED_MIME.has(file.type) ? file.type : 'image/webp'

  try {
    if (!existingStaged) {
      const putUrl = signR2PresignedUrl({
        config: r2,
        method: 'PUT',
        bucket: r2.privateBucket,
        key,
        expiresInSec: 120,
        contentType,
      })
      const putRes = await fetch(putUrl, {
        method: 'PUT',
        headers: { 'Content-Type': contentType },
        body: bytes,
      })
      if (!putRes.ok) {
        return NextResponse.json(
          { ok: false, error: `R2 upload failed (${putRes.status})` },
          { status: 502 },
        )
      }
    }

    await saveSyncedShotKey({
      rollId,
      owner: rollMeta.owner,
      filmId: rollMeta.filmId,
      frames: rollMeta.frames,
      frame: authoritativeFrame,
      photoHash,
      txHash,
      r2PrivateKey: existingStaged?.r2PrivateKey ?? key,
    })

    return NextResponse.json({
      ok: true,
      frame: authoritativeFrame,
      url: `/api/rolls/${rollId}/frames/${photoHash}`,
    })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Frame sync failed' },
      { status: 500 },
    )
  }
}
