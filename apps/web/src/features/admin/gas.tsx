'use client'

import {
  Badge,
  Button,
  DataTable,
  Input,
  KPIGrid,
  KPIStat,
  PageHeader,
  truncateHash,
  type ColumnDef,
} from '@chainroll/ui'
import { Check, Download, Flame, Fuel, Loader2, ShieldBan } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import { useMemo, useState } from 'react'
import {
  downloadCsv,
  saveGasPolicy,
  toggleSpenderRateLimit,
  useAdminStore,
  type LiveGasPolicy,
  type LiveSpenderRow,
} from './audit-store'

const STATUS_TONE = {
  normal: 'success',
  flagged: 'warning',
  limited: 'danger',
} as const

export function AdminGas() {
  const t = useTranslations('admin.gas')
  const format = useFormatter()
  const { gasPolicy, topSpenders, kpis, permissions } = useAdminStore()

  const [draft, setDraft] = useState<Partial<LiveGasPolicy>>({})
  const [saving, setSaving] = useState(false)
  const [savedToast, setSavedToast] = useState(false)
  const [togglingAddr, setTogglingAddr] = useState<string | null>(null)

  const freeRollsPerDay = draft.freeRollsPerDay ?? gasPolicy.freeRollsPerDay
  const gaslessTxPerUser = draft.gaslessTxPerUser ?? gasPolicy.gaslessTxPerUser
  const dailyBudgetKub = draft.dailyBudgetKub ?? gasPolicy.dailyBudgetKub
  const maxTxPerMin = draft.maxTxPerMin ?? gasPolicy.maxTxPerMin

  const totalKubGas = useMemo(
    () => topSpenders.reduce((sum, s) => sum + s.kubSpent, 0),
    [topSpenders],
  )
  const flaggedCount = useMemo(
    () => topSpenders.filter((s) => s.status !== 'normal').length,
    [topSpenders],
  )

  const handleSavePolicy = async () => {
    if (!permissions.canManagePolicy) return
    setSaving(true)
    try {
      const ok = await saveGasPolicy({
        freeRollsPerDay,
        gaslessTxPerUser,
        dailyBudgetKub,
        maxTxPerMin,
      })
      if (ok) {
        setDraft({})
        setSavedToast(true)
        window.setTimeout(() => setSavedToast(false), 3000)
      }
    } finally {
      setSaving(false)
    }
  }

  const handleToggleRateLimit = async (row: LiveSpenderRow) => {
    if (!permissions.canManagePolicy) return
    setTogglingAddr(row.address)
    try {
      await toggleSpenderRateLimit(row.address, row.status !== 'limited')
    } finally {
      setTogglingAddr(null)
    }
  }

  const exportGasTankReport = () => {
    downloadCsv(
      `chainroll-kub-gas-tank-report-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'address',
        'handle',
        'wallet',
        'tx_24h',
        'tx_total',
        'est_gas_kub',
        'est_burnt_kub_eip1559',
        'status',
      ],
      topSpenders.map((s) => [
        s.address,
        s.handle ?? '',
        s.wallet,
        s.txToday,
        s.txTotal,
        s.kubSpent.toFixed(6),
        s.kubBurnt.toFixed(6),
        s.status,
      ]),
    )
  }

  const columns = useMemo<ColumnDef<LiveSpenderRow, unknown>[]>(
    () => [
      {
        id: 'account',
        accessorFn: (r) => `${r.handle ?? ''} ${r.address}`,
        header: t('cols.account'),
        cell: ({ row }) => (
          <div className="flex flex-col leading-tight">
            <span className="text-sm font-medium">{row.original.handle ?? '—'}</span>
            <span className="font-mono text-2xs text-fg-subtle">
              {truncateHash(row.original.address)}
            </span>
          </div>
        ),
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
        accessorKey: 'txToday',
        header: t('cols.txToday'),
        cell: ({ getValue }) => (
          <span className="font-mono text-xs tabular">{format.number(Number(getValue()))}</span>
        ),
      },
      {
        accessorKey: 'txTotal',
        header: 'Total Txs',
        cell: ({ getValue }) => (
          <span className="font-mono text-xs tabular text-fg-muted">
            {format.number(Number(getValue()))}
          </span>
        ),
      },
      {
        accessorKey: 'kubSpent',
        header: t('cols.kubSpent'),
        cell: ({ row }) => (
          <div className="flex flex-col font-mono text-xs tabular">
            <span>{row.original.kubSpent.toFixed(5)} KUB</span>
            <span className="text-2xs text-frame">🔥 {row.original.kubBurnt.toFixed(6)} burnt</span>
          </div>
        ),
      },
      {
        accessorKey: 'status',
        header: t('cols.status'),
        cell: ({ getValue }) => {
          const s = getValue() as LiveSpenderRow['status']
          return (
            <Badge tone={STATUS_TONE[s]} dot>
              {t(`status.${s}`)}
            </Badge>
          )
        },
      },
      ...(permissions.canManagePolicy
        ? [
            {
              id: 'actions',
              header: '',
              cell: ({ row }: { row: { original: LiveSpenderRow } }) => {
                const limited = row.original.status === 'limited'
                return (
                  <Button
                    size="sm"
                    variant={limited ? 'secondary' : 'danger'}
                    disabled={togglingAddr === row.original.address}
                    onClick={() => void handleToggleRateLimit(row.original)}
                  >
                    <ShieldBan />
                    {limited ? t('actions.unlimit') : t('actions.limit')}
                  </Button>
                )
              },
            },
          ]
        : []),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- actions capture live store state
    [t, format, permissions.canManagePolicy, togglingAddr],
  )

  return (
    <>
      <PageHeader
        eyebrow={t('eyebrow')}
        title={t('title')}
        description={t('description')}
        actions={
          <Button size="sm" variant="secondary" onClick={exportGasTankReport}>
            <Download />
            KUB Gas Tank Report (CSV)
          </Button>
        }
      />

      <div className="flex flex-col gap-6 px-4 py-6 md:px-8">
        <KPIGrid>
          <KPIStat
            label="Total Est. Gas Used"
            value={`${totalKubGas.toFixed(4)} KUB`}
            hint={`${format.number(kpis.shotsTotal)} confirmed shots`}
          />
          <KPIStat
            label="Zurich EIP-1559 Burnt"
            value={`${kpis.estimatedBurntKub.toFixed(6)} KUB`}
            hint="15% base fee permanently burnt"
          />
          <KPIStat label={t('kpi.avgShotGas')} value="0.00165 KUB" hint="~54,947 gas @ 30 Gbit" />
          <KPIStat
            label={t('kpi.flaggedAccounts')}
            value={String(flaggedCount)}
            hint={t('kpi.thresholdHint', { rate: maxTxPerMin })}
            tone={flaggedCount > 0 ? 'danger' : 'default'}
          />
        </KPIGrid>

        {/* Quota Policy Control Form — Persisted in PostgreSQL public.system_policies */}
        <section className="flex flex-col gap-4 border border-border bg-bg-raised p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-medium">{t('policyTitle')}</h2>
              <p className="text-xs text-fg-muted">{t('policySubtitle')}</p>
            </div>
            <div className="flex items-center gap-2">
              {savedToast && (
                <Badge tone="success" dot>
                  <Check className="size-3" /> {t('policySaved')}
                </Badge>
              )}
              <Badge tone="info">PostgreSQL Persistent</Badge>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="flex flex-col gap-1.5 text-xs text-fg-muted">
              {t('fields.freeRolls')}
              <Input
                type="number"
                min={1}
                max={20}
                disabled={!permissions.canManagePolicy}
                value={freeRollsPerDay}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, freeRollsPerDay: Math.max(1, Number(e.target.value)) }))
                }
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs text-fg-muted">
              {t('fields.gaslessQuota')}
              <Input
                type="number"
                min={1}
                max={500}
                disabled={!permissions.canManagePolicy}
                value={gaslessTxPerUser}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, gaslessTxPerUser: Math.max(1, Number(e.target.value)) }))
                }
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs text-fg-muted">
              {t('fields.dailyBudget')} (KUB)
              <Input
                type="number"
                min={1}
                max={100000}
                disabled={!permissions.canManagePolicy}
                value={dailyBudgetKub}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, dailyBudgetKub: Math.max(1, Number(e.target.value)) }))
                }
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs text-fg-muted">
              {t('fields.botThreshold')} (tx/min)
              <Input
                type="number"
                min={1}
                max={120}
                disabled={!permissions.canManagePolicy}
                value={maxTxPerMin}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, maxTxPerMin: Math.max(1, Number(e.target.value)) }))
                }
              />
            </label>
          </div>

          {permissions.canManagePolicy && (
            <div className="flex items-center justify-between border-t border-border pt-3">
              <span className="inline-flex items-center gap-1.5 font-mono text-2xs text-fg-subtle">
                <Flame className="size-3.5 text-frame" />
                Every update writes an immutable audit log entry
              </span>
              <Button
                variant="primary"
                size="sm"
                disabled={saving}
                onClick={() => void handleSavePolicy()}
              >
                {saving ? <Loader2 className="animate-spin" /> : <Fuel />}
                {t('savePolicy')}
              </Button>
            </div>
          )}
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="text-md font-medium">{t('spendersTitle')}</h2>
          <DataTable
            columns={columns}
            data={topSpenders}
            getRowId={(r) => r.address}
            pageSize={10}
          />
        </section>
      </div>
    </>
  )
}
