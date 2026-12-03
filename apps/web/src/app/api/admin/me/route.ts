import { getServerSession, permissionsForRole, resolveAdminRole } from '@/server/auth/session'
import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

/**
 * GET /api/admin/me
 * Server-authoritative RBAC identity resolver for the Enterprise Darkroom Console.
 * Eliminates any hardcoded client-side admin wallet list.
 */
export async function GET() {
  const session = await getServerSession()
  if (!session) {
    return NextResponse.json(
      {
        ok: true,
        authenticated: false,
        address: null,
        role: null,
        permissions: permissionsForRole(null),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const role = await resolveAdminRole(session.address)
  return NextResponse.json(
    {
      ok: true,
      authenticated: true,
      address: session.address,
      role,
      permissions: permissionsForRole(role),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
