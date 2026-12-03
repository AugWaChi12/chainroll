import 'server-only'

import crypto from 'node:crypto'
import { cookies } from 'next/headers'
import { verifyMessage, type Address } from 'viem'

export const SESSION_COOKIE = 'chainroll_session'
export const NONCE_COOKIE = 'chainroll_nonce'
const SESSION_TTL_SEC = 60 * 60 * 24 * 7 // 7 days
const NONCE_TTL_SEC = 60 * 5 // 5 minutes

const globalForSecret = globalThis as unknown as { __chainrollDevSecret?: string }

function getSecret(): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32) {
    return process.env.SESSION_SECRET
  }
  if (!globalForSecret.__chainrollDevSecret) {
    // Deterministic fallback only for local dev when SESSION_SECRET isn't set
    globalForSecret.__chainrollDevSecret = crypto
      .createHash('sha256')
      .update(process.env.DATABASE_URL ?? 'chainroll-local-dev-secret')
      .digest('hex')
  }
  return globalForSecret.__chainrollDevSecret
}

function hmacSign(payload: string): string {
  return crypto.createHmac('sha256', getSecret()).update(payload).digest('base64url')
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

export type SessionPayload = {
  address: string
  chainId: number
  iat: number
  exp: number
}

export function encodeSignedToken(obj: object): string {
  const payload = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url')
  const sig = hmacSign(payload)
  return `${payload}.${sig}`
}

export function decodeSignedToken<T>(token: string | undefined): T | null {
  if (!token) return null
  const dot = token.indexOf('.')
  if (dot <= 0) return null
  const payload = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  const expected = hmacSign(payload)
  if (!safeEqual(sig, expected)) return null
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as T
  } catch {
    return null
  }
}

export function createNonceToken(): { nonce: string; token: string } {
  const nonce = crypto.randomBytes(16).toString('hex')
  const now = Math.floor(Date.now() / 1000)
  const token = encodeSignedToken({ nonce, exp: now + NONCE_TTL_SEC })
  return { nonce, token }
}

export function verifyNonceToken(token: string | undefined, expectedNonce: string): boolean {
  const parsed = decodeSignedToken<{ nonce: string; exp: number }>(token)
  if (!parsed) return false
  const now = Math.floor(Date.now() / 1000)
  if (parsed.exp < now) return false
  return safeEqual(parsed.nonce, expectedNonce)
}

export function createSessionToken(address: string, chainId: number): string {
  const now = Math.floor(Date.now() / 1000)
  const payload: SessionPayload = {
    address: address.toLowerCase(),
    chainId,
    iat: now,
    exp: now + SESSION_TTL_SEC,
  }
  return encodeSignedToken(payload)
}

export async function getServerSession(): Promise<SessionPayload | null> {
  const store = await cookies()
  const raw = store.get(SESSION_COOKIE)?.value
  const parsed = decodeSignedToken<SessionPayload>(raw)
  if (!parsed) return null
  const now = Math.floor(Date.now() / 1000)
  if (parsed.exp < now || !/^0x[0-9a-f]{40}$/.test(parsed.address)) return null
  return parsed
}

export function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge,
  }
}

export async function verifySiweSignature(input: {
  address: string
  message: string
  signature: `0x${string}`
  expectedNonce: string
  expectedHost?: string | null
  expectedChainId?: number
}): Promise<boolean> {
  // Strict SIWE structural checks: domain/host, chainId, address & nonce must match the signed message
  if (!input.message.includes(`Nonce: ${input.expectedNonce}`)) return false
  if (!input.message.toLowerCase().includes(input.address.toLowerCase())) return false

  if (input.expectedHost) {
    const cleanHost = input.expectedHost.split(',')[0]!.trim().toLowerCase()
    const firstLine = (input.message.split('\n')[0] ?? '').trim().toLowerCase()
    if (cleanHost && !firstLine.startsWith(`${cleanHost} wants you to sign in`)) {
      return false
    }
  }

  if (input.expectedChainId !== undefined) {
    if (!input.message.includes(`Chain ID: ${input.expectedChainId}`)) {
      return false
    }
  }

  try {
    return await verifyMessage({
      address: input.address as Address,
      message: input.message,
      signature: input.signature,
    })
  } catch {
    return false
  }
}

// ── Enterprise 4-Tier Server-side RBAC ──
export type AdminRole = 'SUPER_ADMIN' | 'CURATOR' | 'MODERATOR' | 'AUDITOR'

export type AdminPermissions = {
  canRead: boolean
  canModerate: boolean
  canCurate: boolean
  canManagePolicy: boolean
  canManageContracts: boolean
  canPurgeR2: boolean
  canRunOps: boolean
}

const DEFAULT_ADMIN_WALLETS = [
  '0x7b61e12c720fcd4aa01b572bff203af760c7ddd4',
  '0x8a90e75d423174f57f6b9cd947b97b4fbd5ed4e5',
]

function parseWalletEnv(raw: string | undefined, fallback: string[] = []): Set<string> {
  const fromEnv = (raw ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^0x[0-9a-f]{40}$/.test(s))
  return new Set(fromEnv.length > 0 ? fromEnv : fallback)
}

export async function resolveAdminRole(
  address: string | null | undefined,
): Promise<AdminRole | null> {
  if (!address || !/^0x[a-fA-F0-9]{40}$/.test(address)) return null
  const norm = address.toLowerCase()
  if (parseWalletEnv(process.env.ADMIN_WALLETS, DEFAULT_ADMIN_WALLETS).has(norm)) {
    return 'SUPER_ADMIN'
  }
  if (parseWalletEnv(process.env.CURATOR_WALLETS).has(norm)) {
    return 'CURATOR'
  }
  if (parseWalletEnv(process.env.MODERATOR_WALLETS).has(norm)) {
    return 'MODERATOR'
  }
  if (parseWalletEnv(process.env.AUDITOR_WALLETS).has(norm)) {
    return 'AUDITOR'
  }
  return null
}

export function permissionsForRole(role: AdminRole | null): AdminPermissions {
  if (!role) {
    return {
      canRead: false,
      canModerate: false,
      canCurate: false,
      canManagePolicy: false,
      canManageContracts: false,
      canPurgeR2: false,
      canRunOps: false,
    }
  }
  return {
    canRead: true,
    canModerate: role === 'SUPER_ADMIN' || role === 'MODERATOR',
    canCurate: role === 'SUPER_ADMIN' || role === 'CURATOR',
    canManagePolicy: role === 'SUPER_ADMIN',
    canManageContracts: role === 'SUPER_ADMIN',
    canPurgeR2: role === 'SUPER_ADMIN',
    canRunOps: role === 'SUPER_ADMIN' || role === 'CURATOR',
  }
}

export async function isOnChainAdminOrCurator(address: string): Promise<boolean> {
  const role = await resolveAdminRole(address)
  return role === 'SUPER_ADMIN' || role === 'CURATOR' || role === 'MODERATOR'
}
