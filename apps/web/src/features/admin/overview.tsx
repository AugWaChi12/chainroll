'use client'

import { activeChain, useWallet } from '@/features/wallet'
import {
  Badge,
  Button,
  DataTable,
  KPIGrid,
  KPIStat,
  PageHeader,
  TxHash,
  cn,
  truncateHash,
  type ColumnDef,
} from '@chainroll/ui'
import { Download, Flame, Loader2, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import { useEffect, useMemo, useState } from 'react'
import { bulkHidePosts, downloadCsv, refreshAdminDashboard, useAdminStore } from './audit-store'
import type { ShotRow } from './mock-data'

const STATUS_TONE = { confirmed: 'success', pending: 'warning', failed: 'danger' } as const

export function AdminOverview() {
  const t = useTranslations('admin.overview')
  const format = useFormatter()
  const { address } = useWallet()
  const { kpis, ops, recentShots, moderation, loading, permissions, role } = useAdminStore()
  const openReports = moderation.filter((m) => m.status === 'pending').length
  const n = (v: number) => format.number(v)
  const explorerUrl = activeChain.blockExplorers?.default.url ?? 'https://testnet.kubscan.com'

  const [visualStats, setVisualStats] = useState<{
    geminiConfigured: boolean
    totalPosts: number
    aiTaggedPosts: number
    untaggedPosts: number
  } | null>(null)
  const [reindexing, setReindexing] = useState(false)
  const [reindexNote, setReindexNote] = useState<string | null>(null)

  const parseVisualStats = (data: {
    ok?: boolean
    geminiConfigured?: boolean
    totalPosts?: number
    aiTaggedPosts?: number
    untaggedPosts?: number
  }) => {
    if (!data.ok) return null
    return {
      geminiConfigured: Boolean(data.geminiConfigured),
      totalPosts: Number(data.totalPosts ?? 0),
      aiTaggedPosts: Number(data.aiTaggedPosts ?? 0),
      untaggedPosts: Number(data.untaggedPosts ?? 0),
    }
  }

  useEffect(() => {
    let alive = true
    void window
      .fetch('/api/admin/reindex-visual', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!alive || !data) return
        const next = parseVisualStats(data)
        if (next) setVisualStats(next)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  const handleReindexVisual = async () => {
    setReindexing(true)
    setReindexNote(null)
    try {
      const res = await window.fetch('/api/admin/reindex-visual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 25 }),
      })
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean
        geminiConfigured?: boolean
        processed?: number
        tagged?: number
        skipped?: number
        error?: string
      } | null
      if (!res.ok || !data?.ok) {
        setReindexNote(data?.error ?? `HTTP ${res.status}`)
      } else if (!data.geminiConfigured) {
        setReindexNote(t('aiIndex.noKeyNote'))
      } else {
        setReindexNote(
          t('aiIndex.doneNote', {
            tagged: data.tagged ?? 0,
            processed: data.processed ?? 0,
          }),
        )
      }
      const statsRes = await window.fetch('/api/admin/reindex-visual', { cache: 'no-store' })
      if (statsRes.ok) {
        const next = parseVisualStats(await statsRes.json())
        if (next) setVisualStats(next)
      }
    } finally {
      setReindexing(false)
    }
  }

  const columns = useMemo<ColumnDef<ShotRow, unknown>[]>(
    () => [
      {
        accessorKey: 'frame',
        header: t('cols.frame'),
        size: 72,
        cell: ({ getValue }) => (
          <span className="font-mono text-2xs text-frame">{String(getValue())}</span>
        ),
      },
      {
        id: 'shooter',
        accessorFn: (r) => `${r.handle ?? ''} ${r.shooter}`,
        header: t('cols.shooter'),
        cell: ({ row }) => (
          <div className="flex flex-col leading-tight">
            <span className="text-sm">{row.original.handle ?? '—'}</span>
            <span className="font-mono text-2xs text-fg-subtle">
              {truncateHash(row.original.shooter)}
            </span>
          </div>
        ),
      },
      {
        accessorKey: 'film',
        header: t('cols.film'),
        cell: ({ getValue }) => <Badge>{String(getValue())}</Badge>,
      },
      {
        accessorKey: 'wallet',
        header: t('cols.wallet'),
        cell: ({ getValue }) => (
          <span className="text-xs text-fg-muted">
            {getValue() === 'bitkub-next' ? 'KUB Wallet' : 'Web3 Wallet'}
          </span>
        ),
      },
      {
        accessorKey: 'txHash',
        header: t('cols.tx'),
        cell: ({ getValue }) => {
          const h = String(getValue())
          return <TxHash hash={h} explorerUrl={`${explorerUrl}/tx/`} />
        },
      },
      {
        accessorKey: 'status',
        header: t('cols.status'),
        cell: ({ getValue }) => {
          const s = getValue() as ShotRow['status']
          return (
            <Badge tone={STATUS_TONE[s]} dot>
              {t(`status.${s}`)}
            </Badge>
          )
        },
      },
      {
        accessorKey: 'minutesAgo',
        header: t('cols.time'),
        cell: ({ getValue }) => (
          <span className="font-mono text-2xs text-fg-subtle tabular">
            {format.relativeTime(new Date(Date.now() - Number(getValue()) * 60_000))}
          </span>
        ),
      },
    ],
    [t, format, explorerUrl],
  )

  return (
    <>
      <PageHeader
        eyebrow={t('eyebrow')}
        title={t('title')}
        description={t('description')}
        actions={
          <>
            {role && (
              <Badge tone="info" dot>
                {role}
              </Badge>
            )}
            <Button
              variant="ghost"
              size="sm"
              disabled={loading}
              onClick={() => void refreshAdminDashboard()}
            >
              <RefreshCw className={cn(loading && 'animate-spin')} />
              {t('refresh')}
            </Button>
            <Button
              size="sm"
              onClick={() =>
                downloadCsv(
                  'chainroll-recent-shots.csv',
                  [
                    'id',
                    'frame',
                    'shooter',
                    'handle',
                    'film',
                    'wallet',
                    'txHash',
                    'status',
                    'minutesAgo',
                  ],
                  recentShots.map((r) => [
                    r.id,
                    r.frame,
                    r.shooter,
                    r.handle,
                    r.film,
                    r.wallet,
                    r.txHash,
                    r.status,
                    r.minutesAgo,
                  ]),
                )
              }
            >
              <Download />
              {t('export')}
            </Button>
          </>
        }
      />

      <div className="flex flex-col gap-6 px-4 py-6 md:px-8">
        {/* Live System Health Telemetry Strip */}
        <div className="flex flex-wrap items-center gap-3 border border-border bg-bg-raised px-4 py-2.5 font-mono text-2xs">
          <span className="inline-flex items-center gap-1.5 text-fg-subtle">
            <ShieldCheck className="size-3.5 text-success" />
            TELEMETRY
          </span>
          <Badge tone="success" dot>
            PostgreSQL · {n(ops.counts.posts)} posts / {n(ops.counts.rolls)} rolls
          </Badge>
          <Badge tone={ops.r2Configured ? 'success' : 'warning'} dot>
            R2 · {ops.r2Configured ? 'Connected' : 'Local'} ({n(ops.counts.stagedUploads)} staged)
          </Badge>
          <Badge tone={ops.geminiConfigured ? 'success' : 'warning'} dot>
            Gemini AI · {ops.geminiConfigured ? 'Live' : 'Baseline'}
          </Badge>
          <span className="ml-auto inline-flex items-center gap-1 text-frame">
            <Flame className="size-3.5" />
            Est. Burnt: {kpis.estimatedBurntKub.toFixed(6)} KUB
          </span>
        </div>

        {/* Executive KPI Grid — 100% Live DB Metrics */}
        <KPIGrid>
          <KPIStat
            label={t('kpi.shots')}
            value={n(kpis.shotsToday)}
            hint={`${n(kpis.shotsTotal)} total on-chain`}
          />
          <KPIStat
            label={t('kpi.activeUsers')}
            value={n(kpis.activeUsers)}
            hint={`UAW 24h: ${n(kpis.uaw24h)} · 7d: ${n(kpis.uaw7d)}`}
          />
          <KPIStat
            label="1/1 Prints & Escrow"
            value={`${kpis.printsVolumeKub.toFixed(2)} KUB`}
            hint={`${n(kpis.printsTotal)} minted · ${kpis.activeEscrowKub.toFixed(2)} KUB escrow`}
          />
          <KPIStat
            label={t('kpi.openReports')}
            value={n(openReports)}
            hint={`${n(kpis.hiddenPosts)} hidden · ${n(kpis.txFailed)} failed tx`}
            tone={openReports > 0 ? 'danger' : 'default'}
          />
        </KPIGrid>

        {/* AI Visual Search Index Panel */}
        <section className="flex flex-wrap items-center justify-between gap-4 border border-border bg-bg-raised px-4 py-3.5">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-frame" aria-hidden />
              <span className="text-sm font-medium">{t('aiIndex.title')}</span>
              {visualStats && (
                <Badge tone={visualStats.geminiConfigured ? 'success' : 'warning'} dot>
                  {visualStats.geminiConfigured ? t('aiIndex.active') : t('aiIndex.baseline')}
                </Badge>
              )}
            </div>
            <p className="font-mono text-xs text-fg-muted">
              {visualStats
                ? t('aiIndex.stats', {
                    tagged: visualStats.aiTaggedPosts,
                    total: visualStats.totalPosts,
                    pending: visualStats.untaggedPosts,
                  })
                : t('aiIndex.loading')}
            </p>
            {reindexNote && <p className="font-mono text-2xs text-frame">{reindexNote}</p>}
          </div>
          {permissions.canRunOps && (
            <Button
              variant="secondary"
              size="sm"
              disabled={reindexing}
              onClick={() => void handleReindexVisual()}
            >
              {reindexing ? <Loader2 className="animate-spin" /> : <Sparkles />}
              {reindexing ? t('aiIndex.indexing') : t('aiIndex.action')}
            </Button>
          )}
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="text-md font-medium">{t('recent')}</h2>
          <DataTable
            columns={columns}
            data={recentShots}
            getRowId={(r) => r.id}
            selectable={permissions.canModerate}
            pageSize={12}
            bulkActions={
              permissions.canModerate
                ? (selectedRows) => (
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => {
                        if (!address) return
                        bulkHidePosts(
                          selectedRows.map((r) => r.id),
                          address,
                        )
                      }}
                    >
                      {t('bulkHide')} ({selectedRows.length})
                    </Button>
                  )
                : undefined
            }
          />
        </section>
      </div>
    </>
  )
}
