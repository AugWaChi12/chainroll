'use client'

import { Badge, Button, KPIGrid, KPIStat, PageHeader } from '@chainroll/ui'
import {
  Check,
  Database,
  HardDrive,
  Loader2,
  RefreshCw,
  ServerCog,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { useFormatter } from 'next-intl'
import { useEffect, useState } from 'react'
import { refreshAdminDashboard, useAdminStore } from './audit-store'

export function AdminOps() {
  const format = useFormatter()
  const { ops, loading, permissions } = useAdminStore()
  const n = (v: number) => format.number(v)

  const [cleaning, setCleaning] = useState(false)
  const [cleanupResult, setCleanupResult] = useState<{
    ok: boolean
    checked?: number
    rescued?: number
    deleted?: number
    failed?: number
    error?: string
  } | null>(null)

  const [reindexing, setReindexing] = useState(false)
  const [reindexNote, setReindexNote] = useState<string | null>(null)
  const [visualStats, setVisualStats] = useState<{
    geminiConfigured: boolean
    totalPosts: number
    aiTaggedPosts: number
    untaggedPosts: number
  } | null>(null)

  useEffect(() => {
    let alive = true
    void window
      .fetch('/api/admin/reindex-visual', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!alive || !data?.ok) return
        setVisualStats({
          geminiConfigured: Boolean(data.geminiConfigured),
          totalPosts: Number(data.totalPosts ?? 0),
          aiTaggedPosts: Number(data.aiTaggedPosts ?? 0),
          untaggedPosts: Number(data.untaggedPosts ?? 0),
        })
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  const runStagedCleanup = async (minAgeMinutes = 30) => {
    if (!permissions.canRunOps) return
    setCleaning(true)
    setCleanupResult(null)
    try {
      const res = await window.fetch('/api/admin/ops', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ minAgeMinutes }),
      })
      const data = (await res.json().catch(() => null)) as typeof cleanupResult
      setCleanupResult(data ?? { ok: false, error: `HTTP ${res.status}` })
      void refreshAdminDashboard()
    } finally {
      setCleaning(false)
    }
  }

  const runAiReindex = async () => {
    if (!permissions.canRunOps) return
    setReindexing(true)
    setReindexNote(null)
    try {
      const res = await window.fetch('/api/admin/reindex-visual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 30 }),
      })
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean
        geminiConfigured?: boolean
        processed?: number
        tagged?: number
        error?: string
      } | null
      if (!res.ok || !data?.ok) {
        setReindexNote(data?.error ?? `HTTP ${res.status}`)
      } else if (!data.geminiConfigured) {
        setReindexNote('GEMINI_API_KEY is not configured on this server.')
      } else {
        setReindexNote(
          `Tagged ${data.tagged ?? 0} of ${data.processed ?? 0} posts with Gemini Vision.`,
        )
      }
      const statsRes = await window.fetch('/api/admin/reindex-visual', { cache: 'no-store' })
      if (statsRes.ok) {
        const s = await statsRes.json()
        if (s?.ok) {
          setVisualStats({
            geminiConfigured: Boolean(s.geminiConfigured),
            totalPosts: Number(s.totalPosts ?? 0),
            aiTaggedPosts: Number(s.aiTaggedPosts ?? 0),
            untaggedPosts: Number(s.untaggedPosts ?? 0),
          })
        }
      }
      void refreshAdminDashboard()
    } finally {
      setReindexing(false)
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="07 · Infra & Storage Ops"
        title="Infrastructure, R2 Storage & AI Operations"
        description="Monitor PostgreSQL table health, rescue or purge abandoned Cloudflare R2 pre-staged frames, and run Gemini Vision visual indexing."
        actions={
          <Button
            variant="ghost"
            size="sm"
            disabled={loading}
            onClick={() => void refreshAdminDashboard()}
          >
            <RefreshCw />
            Refresh Telemetry
          </Button>
        }
      />

      <div className="flex flex-col gap-6 px-4 py-6 md:px-8">
        <KPIGrid>
          <KPIStat
            label="PostgreSQL Rows"
            value={n(ops.counts.shots + ops.counts.posts + ops.counts.rolls)}
            hint={`${n(ops.counts.users)} users · ${n(ops.counts.prints)} prints`}
          />
          <KPIStat
            label="R2 Staged Queue"
            value={n(ops.counts.stagedUploads)}
            hint={ops.r2Configured ? 'Cloudflare R2 Connected' : 'R2 Not Configured'}
            tone={ops.counts.stagedUploads > 20 ? 'danger' : 'default'}
          />
          <KPIStat
            label="AI Untagged Posts"
            value={n(visualStats?.untaggedPosts ?? ops.counts.untaggedPosts)}
            hint={ops.geminiConfigured ? 'Gemini Vision Active' : 'Baseline Tags Only'}
          />
          <KPIStat
            label="Total Rolls / Shots"
            value={`${n(ops.counts.rolls)} / ${n(ops.counts.shots)}`}
            hint={`${n(ops.counts.posts)} published on feed`}
          />
        </KPIGrid>

        <div className="grid gap-6 lg:grid-cols-2">
          {/* Cloudflare R2 Staged Uploads Cleanup & Rescue */}
          <section className="flex flex-col gap-4 border border-border bg-bg-raised p-5">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <HardDrive className="size-4 text-frame" />
                <h2 className="text-sm font-semibold">Cloudflare R2 Pre-Stage Sweeper</h2>
              </div>
              <Badge tone={ops.r2Configured ? 'success' : 'warning'} dot>
                {ops.r2Configured ? 'R2 Live' : 'Offline'}
              </Badge>
            </div>
            <p className="text-xs leading-relaxed text-fg-muted">
              Inspects pre-staged uploads older than 30 minutes: confirmed KUB Chain frames are
              automatically rescued into <code className="text-fg">public.shots</code>, while
              abandoned/unconfirmed objects are permanently deleted from R2 to save storage.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={cleaning || !permissions.canRunOps || !ops.r2Configured}
                onClick={() => void runStagedCleanup(30)}
              >
                {cleaning ? <Loader2 className="animate-spin" /> : <Trash2 />}
                {cleaning ? 'Sweeping R2…' : 'Run Staged Cleanup (>30m)'}
              </Button>
            </div>
            {cleanupResult && (
              <div className="border border-border bg-bg px-3 py-2 font-mono text-2xs">
                {cleanupResult.ok ? (
                  <span className="inline-flex items-center gap-1.5 text-success">
                    <Check className="size-3.5" />
                    Checked {cleanupResult.checked} · Rescued {cleanupResult.rescued} · Deleted{' '}
                    {cleanupResult.deleted} · Failed {cleanupResult.failed}
                  </span>
                ) : (
                  <span className="text-danger">{cleanupResult.error ?? 'Cleanup failed'}</span>
                )}
              </div>
            )}
          </section>

          {/* Gemini Vision Visual Search Operations */}
          <section className="flex flex-col gap-4 border border-border bg-bg-raised p-5">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <Sparkles className="size-4 text-frame" />
                <h2 className="text-sm font-semibold">Gemini Vision Indexer & 18+ Safety</h2>
              </div>
              <Badge tone={ops.geminiConfigured ? 'success' : 'warning'} dot>
                {ops.geminiConfigured ? 'Gemini Flash-Lite' : 'Baseline'}
              </Badge>
            </div>
            <p className="text-xs leading-relaxed text-fg-muted">
              Ultra-low-token (~180 tokens/photo) bilingual TH/EN visual keyword indexing, 18+
              auto-hide, and screen re-photography (Moiré) detection for untagged feed posts.
            </p>
            <div className="font-mono text-xs text-fg">
              Indexed: {n(visualStats?.aiTaggedPosts ?? 0)} /{' '}
              {n(visualStats?.totalPosts ?? ops.counts.posts)} · Pending:{' '}
              {n(visualStats?.untaggedPosts ?? ops.counts.untaggedPosts)}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={reindexing || !permissions.canRunOps}
                onClick={() => void runAiReindex()}
              >
                {reindexing ? <Loader2 className="animate-spin" /> : <Sparkles />}
                {reindexing ? 'Indexing…' : 'Re-index Untagged Posts (Batch 30)'}
              </Button>
            </div>
            {reindexNote && (
              <p className="border border-border bg-bg px-3 py-2 font-mono text-2xs text-frame">
                {reindexNote}
              </p>
            )}
          </section>
        </div>

        {/* PostgreSQL Table Inventory */}
        <section className="flex flex-col gap-3 border border-border bg-bg-raised p-5">
          <div className="flex items-center gap-2 border-b border-border pb-3">
            <Database className="size-4 text-frame" />
            <h2 className="text-sm font-semibold">PostgreSQL 17 Table Inventory</h2>
            <span className="ml-auto inline-flex items-center gap-1 font-mono text-2xs text-fg-subtle">
              <ServerCog className="size-3.5" />
              Append-Only Audit Active
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {(
              [
                ['public.users', ops.counts.users],
                ['public.rolls', ops.counts.rolls],
                ['public.shots', ops.counts.shots],
                ['public.posts', ops.counts.posts],
                ['public.prints', ops.counts.prints],
                ['public.staged_uploads', ops.counts.stagedUploads],
              ] as const
            ).map(([table, count]) => (
              <div key={table} className="border border-border bg-bg p-3">
                <span className="block font-mono text-[10px] text-fg-subtle">{table}</span>
                <span className="mt-1 block font-mono text-lg font-medium tabular">{n(count)}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  )
}
