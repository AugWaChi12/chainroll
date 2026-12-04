import {
  getExplorerBaseUrl,
  getSiteBaseUrl,
  getTelegramAlertPolicy,
  notifyTelegramAsync,
  shortAddr,
  trackAdminAuthFailure,
} from '@/server/alerts/telegram'
import { getServerSession, isOnChainAdminOrCurator } from '@/server/auth/session'
import { applyDbMutation, fetchAppStateFromDb, getSql, type DbMutationPayload } from '@/server/db'
import { checkRateLimit, clientIpFromRequest } from '@/server/security/rate-limit'
import { claimedActorOf, dbMutationSchema } from '@/server/security/validate'
import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

const MAX_BODY_BYTES = 750_000 // 750 KB hard cap

export async function GET(req: Request) {
  const ip = clientIpFromRequest(req)
  const rl = checkRateLimit(`state:get:${ip}`, 90, 60_000)
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: 'Rate limit exceeded' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
    )
  }

  try {
    const data = await fetchAppStateFromDb()
    return NextResponse.json({ ok: true, dbConnected: true, ...data })
  } catch (err) {
    return NextResponse.json(
      { ok: false, dbConnected: false, error: err instanceof Error ? err.message : 'db error' },
      { status: 503 },
    )
  }
}

export async function POST(req: Request) {
  const ip = clientIpFromRequest(req)
  const rlIp = checkRateLimit(`state:post:ip:${ip}`, 45, 60_000)
  if (!rlIp.allowed) {
    return NextResponse.json(
      { ok: false, error: 'Too many requests' },
      { status: 429, headers: { 'Retry-After': String(rlIp.retryAfterSec) } },
    )
  }

  // Enforce strict payload size cap before parsing JSON
  const contentLen = Number(req.headers.get('content-length') ?? 0)
  if (Number.isFinite(contentLen) && contentLen > MAX_BODY_BYTES) {
    return NextResponse.json({ ok: false, error: 'Payload too large' }, { status: 413 })
  }

  const rawText = await req.text()
  if (rawText.length > MAX_BODY_BYTES) {
    return NextResponse.json({ ok: false, error: 'Payload too large' }, { status: 413 })
  }

  let json: unknown
  try {
    json = JSON.parse(rawText)
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 })
  }

  // Strict Zod validation on every mutation shape & field
  const parsed = dbMutationSchema.safeParse(json)
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: 'Invalid payload', issues: parsed.error.issues.slice(0, 3) },
      { status: 400 },
    )
  }
  const payload = parsed.data

  // 1. Require a cryptographically verified SIWE session for all state mutations
  const session = await getServerSession()
  if (!session) {
    return NextResponse.json(
      { ok: false, code: 'AUTH_REQUIRED', error: 'Sign-In With Ethereum session required' },
      { status: 401 },
    )
  }

  // Per-wallet rate limit
  const rlWallet = checkRateLimit(`state:post:wallet:${session.address}`, 35, 60_000)
  if (!rlWallet.allowed) {
    return NextResponse.json(
      { ok: false, error: 'Wallet rate limit exceeded' },
      { status: 429, headers: { 'Retry-After': String(rlWallet.retryAfterSec) } },
    )
  }

  // 2. Enforce strict actor ownership (prevent impersonation / IDOR)
  const claimedActor = claimedActorOf(payload)
  if (claimedActor && claimedActor !== session.address) {
    return NextResponse.json(
      { ok: false, code: 'FORBIDDEN_ACTOR', error: 'Actor address does not match signed session' },
      { status: 403 },
    )
  }

  // 3. Enforce on-chain Admin / Curator RBAC for audit mutations (append-only)
  if (payload.type === 'audit.record') {
    const allowed = await isOnChainAdminOrCurator(session.address)
    if (!allowed) {
      trackAdminAuthFailure(ip, session.address, 'POST /api/state (audit.record)')
      return NextResponse.json(
        { ok: false, code: 'FORBIDDEN_ROLE', error: 'Admin or curator on-chain role required' },
        { status: 403 },
      )
    }
  }

  // 4. Enforce DB-level ownership for roll & pre-mint clear mutations
  try {
    const sql = getSql()
    if (payload.type === 'roll.shoot' || payload.type === 'roll.develop') {
      const rows = await sql`SELECT owner FROM public.rolls WHERE id = ${payload.rollId}`
      const owner = rows[0]?.owner ? String(rows[0].owner).toLowerCase() : null
      if (owner && owner !== session.address) {
        return NextResponse.json(
          { ok: false, code: 'NOT_ROLL_OWNER', error: 'You do not own this roll' },
          { status: 403 },
        )
      }
    }

    if (payload.type === 'print.preMintClear') {
      const rows =
        await sql`SELECT shooter FROM public.posts WHERE lower(photo_hash) = ${payload.photoHash}`
      const shooter = rows[0]?.shooter ? String(rows[0].shooter).toLowerCase() : null
      if (shooter && shooter !== session.address) {
        return NextResponse.json(
          {
            ok: false,
            code: 'NOT_PHOTOGRAPHER',
            error: 'Only photographer can accept pre-mint offers',
          },
          { status: 403 },
        )
      }
    }

    if (payload.type === 'print.upsert') {
      const pr = payload.print
      const latestEvent = pr.history[0]
      const authorizedActors = new Set(
        [pr.photographer, pr.owner, latestEvent?.actor]
          .filter(Boolean)
          .map((a) => a!.toLowerCase()),
      )
      if (!authorizedActors.has(session.address)) {
        return NextResponse.json(
          {
            ok: false,
            code: 'FORBIDDEN_PRINT',
            error: 'Session not authorized for this print action',
          },
          { status: 403 },
        )
      }
    }

    await applyDbMutation(payload as DbMutationPayload)

    // Non-blocking Telegram Alert Hooks (P0/P1/P2)
    const base = getSiteBaseUrl()
    const explorer = getExplorerBaseUrl()

    if (payload.type === 'post.create') {
      const p = payload.post
      notifyTelegramAsync({
        severity: 'P2',
        channel: 'growth',
        tag: 'NEW POST',
        title: 'New Frame Published to Feed',
        fields: [
          { label: 'Post ID', value: p.id },
          { label: 'Shooter', value: shortAddr(p.shooter) },
          { label: 'Roll / Frame', value: `#${p.rollId} · Frame ${p.frame}` },
        ],
        note: p.caption || undefined,
        buttons: [{ text: '🖼 View Post', url: `${base}/p/${encodeURIComponent(p.id)}` }],
        cooldownKey: `new_post:${p.id}`,
        cooldownMs: 10 * 60 * 1000,
      })
    } else if (payload.type === 'roll.develop') {
      notifyTelegramAsync({
        severity: 'P2',
        channel: 'growth',
        tag: 'ROLL DEVELOPED',
        title: `Film Roll #${payload.rollId} Developed`,
        fields: [
          { label: 'Roll ID', value: `#${payload.rollId}` },
          { label: 'Frames', value: `${payload.frames} frames` },
          { label: 'Owner', value: shortAddr(session.address) },
        ],
        buttons: [{ text: '📊 Open Admin', url: `${base}/admin` }],
        cooldownKey: `roll_dev:${payload.rollId}`,
        cooldownMs: 60 * 60 * 1000,
      })
    } else if (payload.type === 'post.report') {
      const isPdpa = payload.reason === 'pdpa'
      notifyTelegramAsync({
        severity: isPdpa ? 'P0' : 'P1',
        channel: isPdpa ? 'critical' : 'moderation',
        tag: isPdpa ? 'PDPA REPORT' : `REPORT · ${payload.reason.toUpperCase()}`,
        title: isPdpa ? 'PDPA Takedown Request Received' : 'New Community Moderation Report',
        fields: [
          { label: 'Post ID', value: payload.postId },
          { label: 'Reason', value: payload.reason.toUpperCase() },
          { label: 'Reporter', value: shortAddr(payload.reporter) },
        ],
        note: payload.note,
        buttons: [
          { text: '🛡 Open Moderation', url: `${base}/admin/moderation` },
          { text: '🖼 View Post', url: `${base}/p/${encodeURIComponent(payload.postId)}` },
        ],
      })
    } else if (payload.type === 'audit.record' && payload.entry.category === 'contract') {
      const e = payload.entry
      const buttons = [{ text: '📜 Open Audit Log', url: `${base}/admin/audit` }]
      if (e.txHash && /^0x[a-fA-F0-9]{64}$/.test(e.txHash)) {
        buttons.unshift({ text: '🔎 View on KubScan', url: `${explorer}/tx/${e.txHash}` })
      }
      notifyTelegramAsync({
        severity: 'P0',
        channel: 'critical',
        tag: 'CONTRACT CHANGE',
        title: e.action,
        fields: [
          { label: 'Target', value: e.target },
          { label: 'Actor', value: shortAddr(e.actor) },
          ...(e.txHash ? [{ label: 'Tx Hash', value: shortAddr(e.txHash) }] : []),
        ],
        note: e.detail,
        buttons,
      })
    } else if (payload.type === 'print.upsert') {
      const pr = payload.print
      const latest = pr.history[0]
      if (
        latest &&
        (latest.kind === 'minted' ||
          latest.kind === 'bought' ||
          latest.kind === 'offer_accepted' ||
          latest.kind === 'offer_made')
      ) {
        const amountKub = latest.amountKub ?? pr.lastSaleKub ?? pr.askPriceKub ?? 0
        void getTelegramAlertPolicy()
          .then((pol) => {
            if (amountKub < pol.minPrintKub && latest.kind !== 'minted') return
            const labelMap = {
              minted: { tag: '1/1 PRINT MINTED', title: `Edition #${pr.tokenId} Minted` },
              bought: { tag: '1/1 PRINT SOLD', title: `Edition #${pr.tokenId} Sold (Buy Now)` },
              offer_accepted: {
                tag: '1/1 PRINT SOLD',
                title: `Edition #${pr.tokenId} Sold (Offer Accepted)`,
              },
              offer_made: {
                tag: '1/1 PRINT OFFER',
                title: `New Offer on Edition #${pr.tokenId}`,
              },
            } as const
            const meta =
              labelMap[latest.kind as 'minted' | 'bought' | 'offer_accepted' | 'offer_made']
            const buttons = [
              { text: '🖼 Open Edition', url: `${base}/p/${encodeURIComponent(pr.postId)}` },
            ]
            if (latest.txHash && /^0x[a-fA-F0-9]{64}$/.test(latest.txHash)) {
              buttons.unshift({
                text: '🔎 View on KubScan',
                url: `${explorer}/tx/${latest.txHash}`,
              })
            }
            notifyTelegramAsync({
              severity: 'P1',
              channel: 'market',
              tag: meta.tag,
              title: meta.title,
              fields: [
                { label: 'Token ID', value: `#${pr.tokenId} (${pr.postId})` },
                {
                  label: 'Amount',
                  value: amountKub > 0 ? `${amountKub.toFixed(4)} KUB` : 'Offers Only',
                },
                { label: 'Actor', value: shortAddr(latest.actor) },
                { label: 'Owner', value: shortAddr(pr.owner) },
              ],
              buttons,
            })
          })
          .catch(() => {})
      }
    } else if (payload.type === 'print.preMintOffer') {
      const offer = payload.offer
      void getTelegramAlertPolicy()
        .then((pol) => {
          if (offer.amountKub < pol.minPrintKub) return
          notifyTelegramAsync({
            severity: 'P1',
            channel: 'market',
            tag: 'PRE-MINT OFFER',
            title: 'Collector Pre-Mint Offer Placed',
            fields: [
              { label: 'Photo Hash', value: shortAddr(payload.photoHash) },
              { label: 'Offer', value: `${offer.amountKub.toFixed(4)} KUB` },
              { label: 'Bidder', value: shortAddr(offer.bidder) },
            ],
            buttons: [{ text: '📊 Open Admin', url: `${base}/admin` }],
          })
        })
        .catch(() => {})
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'mutation failed' },
      { status: 500 },
    )
  }
}
