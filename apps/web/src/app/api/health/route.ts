import { isTelegramConfigured } from '@/server/alerts/telegram'
import { getSql } from '@/server/db'
import { getR2Config } from '@/server/storage/r2'
import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

const startedAt = Date.now()

/**
 * GET /api/health
 * Lightweight public liveness & readiness endpoint for VPS Watchdog + Docker healthcheck.
 * Never returns secrets or internal credentials.
 */
export async function GET() {
  const t0 = Date.now()
  try {
    const sql = getSql()
    await sql`SELECT 1 AS ok`
    const dbLatencyMs = Date.now() - t0
    return NextResponse.json(
      {
        ok: true,
        db: 'up',
        dbLatencyMs,
        r2Configured: Boolean(getR2Config()),
        telegramConfigured: isTelegramConfigured(),
        uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
        timestamp: new Date().toISOString(),
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        db: 'down',
        error: err instanceof Error ? err.message : 'db unreachable',
        timestamp: new Date().toISOString(),
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}
