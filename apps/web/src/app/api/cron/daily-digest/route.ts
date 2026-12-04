import { getSiteBaseUrl, sendTelegramAlert } from '@/server/alerts/telegram'
import { fetchAdminDashboardFromDb } from '@/server/db'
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
 * POST /api/cron/daily-digest
 * Triggered daily at 09:00 Asia/Bangkok (UTC+7) via VPS host cron.
 * Sends a P3 Executive Summary to Telegram with live 24h KPIs, Zurich Burnt KUB, and queue health.
 */
export async function POST(req: Request) {
  if (!isAuthorizedCron(req)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const data = await fetchAdminDashboardFromDb()
    const pendingReports = data.moderation.filter((r) => r.status === 'pending').length
    const pdpaPending = data.moderation.filter(
      (r) => r.status === 'pending' && r.reason === 'pdpa',
    ).length
    const base = getSiteBaseUrl()

    const result = await sendTelegramAlert({
      severity: 'P3',
      channel: 'digest',
      tag: 'DAILY DIGEST',
      title: 'ChainRoll 24h Executive Summary',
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
          value: `${data.kpis.estimatedBurntKub.toFixed(6)} KUB (${data.kpis.shotsToday} shots today)`,
        },
        {
          label: 'Moderation Queue',
          value:
            pendingReports > 0
              ? `${pendingReports} pending${pdpaPending > 0 ? ` (${pdpaPending} PDPA 🚨)` : ''}`
              : '0 pending (Clear)',
        },
        {
          label: 'R2 Staged / AI Untagged',
          value: `${data.ops.counts.stagedUploads} staged · ${data.ops.counts.untaggedPosts} untagged`,
        },
      ],
      buttons: [
        { text: '📊 Open Admin Overview', url: `${base}/admin` },
        ...(pendingReports > 0
          ? [{ text: `🛡 Review Queue (${pendingReports})`, url: `${base}/admin/moderation` }]
          : []),
      ],
    })

    return NextResponse.json({ ok: true, sent: result.ok, result })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'daily digest failed' },
      { status: 500 },
    )
  }
}
