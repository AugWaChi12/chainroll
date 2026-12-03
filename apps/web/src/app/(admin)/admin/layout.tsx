import { AdminShell } from '@/features/admin'
import { getServerSession, permissionsForRole, resolveAdminRole } from '@/server/auth/session'
import type { Metadata } from 'next'
import type { ReactNode } from 'react'

export const metadata: Metadata = {
  title: 'Darkroom Console',
  robots: { index: false, follow: false },
}

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const session = await getServerSession()
  const initialRole = session ? await resolveAdminRole(session.address) : null
  const initialPermissions = permissionsForRole(initialRole)

  return (
    <AdminShell
      initialRole={initialRole}
      initialPermissions={initialPermissions}
      initialSessionAddress={session?.address ?? null}
    >
      {children}
    </AdminShell>
  )
}
