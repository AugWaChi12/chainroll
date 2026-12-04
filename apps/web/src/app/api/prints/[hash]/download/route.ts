import { getServerSession } from '@/server/auth/session'
import { getSql } from '@/server/db'
import { checkRateLimit, clientIpFromRequest } from '@/server/security/rate-limit'
import { getR2Config, privateOriginalKey, signR2PresignedUrl } from '@/server/storage/r2'
import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

/**
 * Streams the clean, unwatermarked original master file directly from `chainroll-private`
 * ONLY if the caller's verified SIWE session is the rightful owner
 * (current 1/1 Print NFT owner if minted, or original photographer if unminted).
 */
export async function GET(req: Request, context: { params: Promise<{ hash: string }> }) {
  const ip = clientIpFromRequest(req)
  const rl = checkRateLimit(`download:${ip}`, 20, 60_000)
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: 'Rate limit exceeded' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
    )
  }

  const session = await getServerSession()
  if (!session) {
    return NextResponse.json({ ok: false, error: 'SIWE session required' }, { status: 401 })
  }

  const { hash } = await context.params
  const normHash = hash.toLowerCase()
  if (!/^0x[0-9a-f]{64}$/.test(normHash)) {
    return NextResponse.json({ ok: false, error: 'Invalid photoHash' }, { status: 400 })
  }

  const r2 = getR2Config()
  if (!r2) {
    return NextResponse.json({ ok: false, r2Enabled: false }, { status: 503 })
  }

  const sql = getSql()
  const [printRow] = await sql`
    SELECT owner FROM public.prints WHERE lower(photo_hash) = ${normHash} LIMIT 1
  `
  if (printRow?.owner) {
    if (String(printRow.owner).toLowerCase() !== session.address) {
      return NextResponse.json(
        { ok: false, error: 'Only the current 1/1 Print NFT owner can download the master file' },
        { status: 403 },
      )
    }
  } else {
    const [postRow] = await sql`
      SELECT shooter FROM public.posts WHERE lower(photo_hash) = ${normHash} LIMIT 1
    `
    if (postRow?.shooter) {
      if (String(postRow.shooter).toLowerCase() !== session.address) {
        return NextResponse.json(
          { ok: false, error: 'Only the photographer can download this frame' },
          { status: 403 },
        )
      }
    } else {
      const [shotOwnerRow] = await sql`
        SELECT r.owner
        FROM public.shots s
        JOIN public.rolls r ON r.id = s.roll_id
        WHERE lower(s.photo_hash) = ${normHash}
        LIMIT 1
      `
      if (!shotOwnerRow || String(shotOwnerRow.owner).toLowerCase() !== session.address) {
        return NextResponse.json(
          { ok: false, error: 'Only the frame owner can download the original file' },
          { status: 403 },
        )
      }
    }
  }

  // Candidate keys in `chainroll-private`:
  // 1) `originals/{hash}.webp` uploaded during publish
  // 2) `shots.r2_private_key` (clean untouched master uploaded directly from the camera / pre-stage)
  const candidateKeys: string[] = [privateOriginalKey(normHash)]
  try {
    const [shotRow] = await sql`
      SELECT r2_private_key
      FROM public.shots
      WHERE lower(photo_hash) = ${normHash} AND r2_private_key IS NOT NULL
      LIMIT 1
    `
    const altKey = shotRow?.r2_private_key ? String(shotRow.r2_private_key).trim() : ''
    if (altKey && !candidateKeys.includes(altKey)) {
      candidateKeys.push(altKey)
    }
  } catch {
    // column may not exist on older schema; proceed with primary key
  }

  for (const key of candidateKeys) {
    const signedUrl = signR2PresignedUrl({
      config: r2,
      method: 'GET',
      bucket: r2.privateBucket,
      key,
      expiresInSec: 60,
    })
    try {
      const upstream = await fetch(signedUrl, { cache: 'no-store' })
      if (!upstream.ok) continue
      const buf = Buffer.from(await upstream.arrayBuffer())
      if (buf.byteLength === 0) continue

      const ct = upstream.headers.get('content-type') || 'image/webp'
      const ext = ct.includes('jpeg') || ct.includes('jpg') ? 'jpg' : 'webp'
      const shortHash = normHash.slice(2, 10)

      return new NextResponse(buf, {
        status: 200,
        headers: {
          'Content-Type': ct,
          'Content-Length': String(buf.byteLength),
          'Content-Disposition': `attachment; filename="chainroll-original-${shortHash}.${ext}"`,
          'Cache-Control': 'private, no-store',
          'X-ChainRoll-Master': 'clean',
        },
      })
    } catch {
      // try next candidate key
    }
  }

  return NextResponse.json(
    { ok: false, error: 'Clean original master not found in private vault' },
    { status: 404 },
  )
}
