import { ensureEnterpriseAdminTables, getSql } from '@/server/db'

export type AlertSeverity = 'P0' | 'P1' | 'P2' | 'P3'
export type AlertChannel = 'critical' | 'moderation' | 'market' | 'ops' | 'digest' | 'growth'

export type TelegramAlertPolicy = {
  enabled: boolean
  enableP0: boolean
  enableP1: boolean
  enableP2: boolean
  enableGrowth: boolean
  enableDigest: boolean
  minPrintKub: number
  quietHoursStart: number | null // 0-23 ICT (UTC+7)
  quietHoursEnd: number | null // 0-23 ICT (UTC+7)
}

export const DEFAULT_TELEGRAM_ALERT_POLICY: TelegramAlertPolicy = {
  enabled: true,
  enableP0: true,
  enableP1: true,
  enableP2: true,
  enableGrowth: true,
  enableDigest: true,
  minPrintKub: 0,
  quietHoursStart: 23,
  quietHoursEnd: 7,
}

export type TelegramButton = {
  text: string
  url: string
}

export type TelegramAlertInput = {
  severity: AlertSeverity
  channel: AlertChannel
  tag: string
  title: string
  fields: Array<{ label: string; value: string }>
  note?: string
  buttons?: TelegramButton[]
  /** Optional deduplication key; skips duplicates within `cooldownMs`. */
  cooldownKey?: string
  cooldownMs?: number
  /** Bypass policy / cooldown (used for manual test alerts). */
  force?: boolean
}

export type TelegramSendResult = {
  ok: boolean
  skippedReason?: string
  error?: string
  messageId?: number
}

const SEVERITY_BADGE: Record<AlertSeverity, string> = {
  P0: '🚨',
  P1: '⚠️',
  P2: 'ℹ️',
  P3: '📊',
}

const cooldownMap = new Map<string, number>()
const authFailBuckets = new Map<string, number[]>()
const growthTimestamps: number[] = []

const GROWTH_MAX_PER_WINDOW = 10
const GROWTH_WINDOW_MS = 10 * 60 * 1000

let cachedPolicy: { value: TelegramAlertPolicy; expiresAt: number } | null = null

export function escapeTelegramHtml(input: string): string {
  return input.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function shortAddr(addr: string): string {
  const s = addr.trim()
  if (s.length <= 12) return s
  return `${s.slice(0, 6)}…${s.slice(-4)}`
}

export function formatBangkokTime(date = new Date()): string {
  const ict = new Date(date.getTime() + 7 * 60 * 60 * 1000)
  const iso = ict.toISOString()
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)} ICT`
}

export function getBangkokHour(date = new Date()): number {
  return (date.getUTCHours() + 7) % 24
}

export function isInQuietHours(policy: TelegramAlertPolicy, date = new Date()): boolean {
  const start = policy.quietHoursStart
  const end = policy.quietHoursEnd
  if (start === null || end === null) return false
  if (start === end) return false
  const hour = getBangkokHour(date)
  if (start < end) {
    return hour >= start && hour < end
  }
  // Wrap midnight (e.g. 23 -> 7)
  return hour >= start || hour < end
}

export function getSiteBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || 'https://chainroll.art').replace(/\/+$/, '')
}

export function getExplorerBaseUrl(): string {
  const chain = (process.env.NEXT_PUBLIC_CHAIN || 'testnet').toLowerCase()
  return chain === 'mainnet' ? 'https://www.kubscan.com' : 'https://testnet.kubscan.com'
}

export function getTelegramConfig() {
  const botToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim()
  const chatId = (process.env.TELEGRAM_CHAT_ID || '').trim()

  const parseThread = (raw?: string): number | undefined => {
    if (!raw) return undefined
    const n = Number(raw.trim())
    return Number.isInteger(n) && n > 0 ? n : undefined
  }

  const threads: Partial<Record<AlertChannel, number>> = {
    critical: parseThread(process.env.TELEGRAM_THREAD_CRITICAL),
    moderation: parseThread(process.env.TELEGRAM_THREAD_MODERATION),
    market: parseThread(process.env.TELEGRAM_THREAD_MARKET),
    ops: parseThread(process.env.TELEGRAM_THREAD_OPS),
    digest: parseThread(process.env.TELEGRAM_THREAD_DIGEST),
    growth: parseThread(process.env.TELEGRAM_THREAD_GROWTH),
  }

  const hasTopics = Object.values(threads).some((v) => typeof v === 'number')
  return {
    configured: Boolean(botToken && chatId),
    botToken,
    chatId,
    threads,
    mode: hasTopics ? ('topics' as const) : ('direct' as const),
  }
}

export function isTelegramConfigured(): boolean {
  return getTelegramConfig().configured
}

export function invalidateTelegramPolicyCache(): void {
  cachedPolicy = null
}

export function normalizeTelegramPolicy(raw: unknown): TelegramAlertPolicy {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_TELEGRAM_ALERT_POLICY }
  const r = raw as Record<string, unknown>
  const numOrNull = (v: unknown, fallback: number | null): number | null => {
    if (v === null) return null
    if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 23) return v
    return fallback
  }
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : DEFAULT_TELEGRAM_ALERT_POLICY.enabled,
    enableP0: typeof r.enableP0 === 'boolean' ? r.enableP0 : DEFAULT_TELEGRAM_ALERT_POLICY.enableP0,
    enableP1: typeof r.enableP1 === 'boolean' ? r.enableP1 : DEFAULT_TELEGRAM_ALERT_POLICY.enableP1,
    enableP2: typeof r.enableP2 === 'boolean' ? r.enableP2 : DEFAULT_TELEGRAM_ALERT_POLICY.enableP2,
    enableGrowth:
      typeof r.enableGrowth === 'boolean'
        ? r.enableGrowth
        : DEFAULT_TELEGRAM_ALERT_POLICY.enableGrowth,
    enableDigest:
      typeof r.enableDigest === 'boolean'
        ? r.enableDigest
        : DEFAULT_TELEGRAM_ALERT_POLICY.enableDigest,
    minPrintKub:
      typeof r.minPrintKub === 'number' && Number.isFinite(r.minPrintKub) && r.minPrintKub >= 0
        ? Math.min(1_000_000, r.minPrintKub)
        : DEFAULT_TELEGRAM_ALERT_POLICY.minPrintKub,
    quietHoursStart: numOrNull(r.quietHoursStart, DEFAULT_TELEGRAM_ALERT_POLICY.quietHoursStart),
    quietHoursEnd: numOrNull(r.quietHoursEnd, DEFAULT_TELEGRAM_ALERT_POLICY.quietHoursEnd),
  }
}

export async function getTelegramAlertPolicy(): Promise<TelegramAlertPolicy> {
  const now = Date.now()
  if (cachedPolicy && cachedPolicy.expiresAt > now) {
    return cachedPolicy.value
  }
  try {
    const sql = getSql()
    await ensureEnterpriseAdminTables(sql)
    const rows = await sql`
      SELECT value_json
      FROM public.system_policies
      WHERE key = 'telegram_alert_policy'
      LIMIT 1
    `
    const policy = normalizeTelegramPolicy(rows[0]?.value_json)
    cachedPolicy = { value: policy, expiresAt: now + 60_000 }
    return policy
  } catch {
    return { ...DEFAULT_TELEGRAM_ALERT_POLICY }
  }
}

export async function saveTelegramAlertPolicy(
  policy: TelegramAlertPolicy,
  actorAddress: string,
): Promise<TelegramAlertPolicy> {
  const normalized = normalizeTelegramPolicy(policy)
  const actor = actorAddress.toLowerCase()
  const sql = getSql()
  await ensureEnterpriseAdminTables(sql)
  await sql`
    INSERT INTO public.system_policies (key, value_json, updated_by, updated_at)
    VALUES ('telegram_alert_policy', ${sql.json(normalized)}, ${actor}, now())
    ON CONFLICT (key) DO UPDATE
    SET value_json = EXCLUDED.value_json,
        updated_by = EXCLUDED.updated_by,
        updated_at = now()
  `
  const auditId = `aud-tg-${Date.now()}`
  await sql`
    INSERT INTO public.admin_log (id, actor, category, action, target, detail)
    VALUES (
      ${auditId},
      ${actor},
      'ops',
      'alerts.policy_update',
      'Telegram Alerting',
      ${`enabled=${normalized.enabled} · P0=${normalized.enableP0} · P1=${normalized.enableP1} · P2=${normalized.enableP2} · growth=${normalized.enableGrowth} · digest=${normalized.enableDigest} · minPrint=${normalized.minPrintKub} KUB`}
    )
    ON CONFLICT (id) DO NOTHING
  `
  cachedPolicy = { value: normalized, expiresAt: Date.now() + 60_000 }
  return normalized
}

export function formatTelegramMessageHtml(input: TelegramAlertInput, now = new Date()): string {
  const badge = SEVERITY_BADGE[input.severity]
  const lines: string[] = [
    `${badge} <b>[${escapeTelegramHtml(input.severity)} · ${escapeTelegramHtml(input.tag)}]</b> ${escapeTelegramHtml(input.title)}`,
    '────────────────────',
  ]

  for (const field of input.fields) {
    if (!field.value) continue
    lines.push(
      `<b>${escapeTelegramHtml(field.label)}:</b> <code>${escapeTelegramHtml(field.value)}</code>`,
    )
  }

  if (input.note && input.note.trim()) {
    const trimmed = input.note.trim().slice(0, 320)
    lines.push(`<b>Note:</b> ${escapeTelegramHtml(trimmed)}`)
  }

  lines.push(`<b>Time:</b> <code>${formatBangkokTime(now)}</code>`)
  return lines.join('\n')
}

export function shouldAllowAlertByPolicy(
  severity: AlertSeverity,
  policy: TelegramAlertPolicy,
  channel?: AlertChannel,
): boolean {
  if (!policy.enabled) return false
  if (channel === 'growth') return policy.enableGrowth
  if (severity === 'P0') return policy.enableP0
  if (severity === 'P1') return policy.enableP1
  if (severity === 'P2') return policy.enableP2
  return policy.enableDigest
}

/**
 * Sliding-window anti-flood cap for Growth / User Activity signals (max 10 per 10 minutes).
 */
export function checkGrowthRateLimit(now = Date.now()): boolean {
  while (growthTimestamps.length > 0 && now - growthTimestamps[0]! >= GROWTH_WINDOW_MS) {
    growthTimestamps.shift()
  }
  if (growthTimestamps.length >= GROWTH_MAX_PER_WINDOW) {
    return false
  }
  growthTimestamps.push(now)
  return true
}

export function checkCooldown(key: string | undefined, cooldownMs: number | undefined): boolean {
  if (!key || !cooldownMs || cooldownMs <= 0) return true
  const now = Date.now()
  const expiresAt = cooldownMap.get(key)
  if (expiresAt && expiresAt > now) {
    return false
  }
  cooldownMap.set(key, now + cooldownMs)
  if (cooldownMap.size > 500) {
    for (const [k, exp] of cooldownMap.entries()) {
      if (exp <= now) cooldownMap.delete(k)
    }
  }
  return true
}

export async function sendTelegramAlert(input: TelegramAlertInput): Promise<TelegramSendResult> {
  const cfg = getTelegramConfig()
  if (!cfg.configured) {
    return { ok: false, skippedReason: 'not_configured' }
  }

  const now = new Date()
  let silent = input.severity === 'P2' || input.severity === 'P3'

  if (!input.force) {
    const policy = await getTelegramAlertPolicy()
    if (!shouldAllowAlertByPolicy(input.severity, policy, input.channel)) {
      return { ok: false, skippedReason: 'disabled_by_policy' }
    }
    if (input.channel === 'growth' && !checkGrowthRateLimit(now.getTime())) {
      return { ok: false, skippedReason: 'growth_rate_limited' }
    }
    if (!checkCooldown(input.cooldownKey, input.cooldownMs)) {
      return { ok: false, skippedReason: 'cooldown' }
    }
    // P0 ALWAYS rings loudly; P1 softens to silent during quiet hours
    if (input.severity === 'P1' && isInQuietHours(policy, now)) {
      silent = true
    }
  }

  const text = formatTelegramMessageHtml(input, now)
  const threadId = cfg.threads[input.channel]
  const body: Record<string, unknown> = {
    chat_id: cfg.chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    disable_notification: silent,
  }
  if (threadId) {
    body.message_thread_id = threadId
  }
  if (input.buttons && input.buttons.length > 0) {
    body.reply_markup = {
      inline_keyboard: [
        input.buttons.slice(0, 3).map((b) => ({
          text: b.text,
          url: b.url,
        })),
      ],
    }
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${cfg.botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(4000),
    })
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean
      description?: string
      result?: { message_id?: number }
    } | null
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        error: data?.description || `HTTP ${res.status}`,
      }
    }
    return { ok: true, messageId: data.result?.message_id }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'telegram request failed',
    }
  }
}

/**
 * Non-blocking fire-and-forget helper so HTTP mutations never wait on Telegram API latency.
 */
export function notifyTelegramAsync(input: TelegramAlertInput): void {
  void sendTelegramAlert(input).catch(() => {})
}

/**
 * Tracks repeated unauthorized (403) admin requests per IP and fires a P0 alert
 * once 5+ denied requests occur within a 5-minute rolling window (15-min cooldown).
 */
export function trackAdminAuthFailure(ip: string, wallet: string | null, endpoint: string): void {
  const now = Date.now()
  const windowMs = 5 * 60 * 1000
  const key = ip || 'unknown'
  const recent = (authFailBuckets.get(key) ?? []).filter((ts) => now - ts < windowMs)
  recent.push(now)
  authFailBuckets.set(key, recent)

  if (authFailBuckets.size > 500) {
    for (const [k, list] of authFailBuckets.entries()) {
      if (list.every((ts) => now - ts >= windowMs)) authFailBuckets.delete(k)
    }
  }

  if (recent.length >= 5) {
    const base = getSiteBaseUrl()
    notifyTelegramAsync({
      severity: 'P0',
      channel: 'critical',
      tag: 'ADMIN RBAC SPIKE',
      title: 'Repeated Unauthorized Admin Access',
      fields: [
        { label: 'Source IP', value: key },
        { label: 'Wallet', value: wallet ? shortAddr(wallet) : 'unauthenticated' },
        { label: 'Endpoint', value: endpoint },
        { label: 'Attempts (5m)', value: String(recent.length) },
      ],
      buttons: [{ text: '📜 Open Audit Log', url: `${base}/admin/audit` }],
      cooldownKey: `rbac_spike:${key}`,
      cooldownMs: 15 * 60 * 1000,
    })
  }
}

export async function sendTestTelegramAlert(actorAddress: string): Promise<TelegramSendResult> {
  const cfg = getTelegramConfig()
  const base = getSiteBaseUrl()
  return sendTelegramAlert({
    severity: 'P2',
    channel: 'ops',
    tag: 'TEST PING',
    title: 'ChainRoll Alert Channel Operational',
    fields: [
      { label: 'Triggered By', value: shortAddr(actorAddress) },
      { label: 'Routing Mode', value: cfg.mode === 'topics' ? 'Group Topics' : 'Direct DM' },
      { label: 'Host', value: base },
    ],
    buttons: [{ text: '⚙️ Open Infra Ops', url: `${base}/admin/ops` }],
    force: true,
  })
}

export function resetAlertCachesForTests(): void {
  cooldownMap.clear()
  authFailBuckets.clear()
  growthTimestamps.length = 0
  cachedPolicy = null
}
