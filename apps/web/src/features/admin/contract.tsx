'use client'

import {
  activeChain,
  chainRollContract,
  chainRollPrintsContract,
  classifyTxError,
  isBusy,
  txReducer,
  useWallet,
  wagmiConfig,
} from '@/features/wallet'
import { chainRollAbi, chainRollPrintsAbi } from '@chainroll/contracts'
import {
  Badge,
  Button,
  Input,
  KPIGrid,
  KPIStat,
  PageHeader,
  RebateLabel,
  TxHash,
  cn,
} from '@chainroll/ui'
import {
  Check,
  Coins,
  Link2,
  Lock,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  UserX,
} from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useReducer, useState } from 'react'
import {
  formatEther,
  isAddress,
  keccak256,
  stringToHex,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem'
import { useBalance, useReadContracts } from 'wagmi'
import { waitForTransactionReceipt, writeContract } from 'wagmi/actions'
import { recordAudit, useAdminStore } from './audit-store'

const DEFAULT_ADMIN_ROLE: Hex = '0x0000000000000000000000000000000000000000000000000000000000000000'
const CURATOR_ROLE: Hex = keccak256(stringToHex('CURATOR_ROLE'))
const CONFIRM_WORD = 'ChainRoll'

export function AdminContract() {
  const t = useTranslations('admin.contract')
  const { address } = useWallet()
  const { permissions } = useAdminStore()

  const [tab, setTab] = useState<'camera' | 'prints'>('camera')

  // ChainRoll.sol inputs
  const [delayMinutes, setDelayMinutes] = useState<string>('60')
  const [dailyLimitInput, setDailyLimitInput] = useState<string>('2')
  const [routerInput, setRouterInput] = useState<string>('')
  const [roleTarget, setRoleTarget] = useState<string>('')
  const [confirmName, setConfirmName] = useState<string>('')

  // ChainRollPrints.sol inputs
  const [baseUriInput, setBaseUriInput] = useState<string>(
    'https://chainroll.art/api/prints/metadata/',
  )
  const [feeRecipientInput, setFeeRecipientInput] = useState<string>('')
  const [feeBpsInput, setFeeBpsInput] = useState<string>('250')
  const [confirmPrintsName, setConfirmPrintsName] = useState<string>('')

  const [tx, dispatch] = useReducer(txReducer, { status: 'idle' })

  const state = useReadContracts({
    contracts: [
      {
        address: chainRollContract!,
        abi: chainRollAbi,
        chainId: activeChain.id,
        functionName: 'paused',
      },
      {
        address: chainRollContract!,
        abi: chainRollAbi,
        chainId: activeChain.id,
        functionName: 'nextRollId',
      },
      {
        address: chainRollContract!,
        abi: chainRollAbi,
        chainId: activeChain.id,
        functionName: 'developDelay',
      },
      {
        address: chainRollContract!,
        abi: chainRollAbi,
        chainId: activeChain.id,
        functionName: 'dailyRollLimit',
      },
      {
        address: chainRollContract!,
        abi: chainRollAbi,
        chainId: activeChain.id,
        functionName: 'sdkCallHelperRouter',
      },
      {
        address: chainRollContract!,
        abi: chainRollAbi,
        chainId: activeChain.id,
        functionName: 'hasRole',
        args: [DEFAULT_ADMIN_ROLE, address ?? zeroAddress],
      },
      {
        address: chainRollContract!,
        abi: chainRollAbi,
        chainId: activeChain.id,
        functionName: 'hasRole',
        args: [CURATOR_ROLE, address ?? zeroAddress],
      },
    ],
    query: { enabled: Boolean(chainRollContract) },
  })

  const printsState = useReadContracts({
    contracts: [
      {
        address: chainRollPrintsContract!,
        abi: chainRollPrintsAbi,
        chainId: activeChain.id,
        functionName: 'paused',
      },
      {
        address: chainRollPrintsContract!,
        abi: chainRollPrintsAbi,
        chainId: activeChain.id,
        functionName: 'nextTokenId',
      },
      {
        address: chainRollPrintsContract!,
        abi: chainRollPrintsAbi,
        chainId: activeChain.id,
        functionName: 'protocolFeeBps',
      },
      {
        address: chainRollPrintsContract!,
        abi: chainRollPrintsAbi,
        chainId: activeChain.id,
        functionName: 'feeRecipient',
      },
      {
        address: chainRollPrintsContract!,
        abi: chainRollPrintsAbi,
        chainId: activeChain.id,
        functionName: 'baseTokenURI',
      },
      {
        address: chainRollPrintsContract!,
        abi: chainRollPrintsAbi,
        chainId: activeChain.id,
        functionName: 'hasRole',
        args: [DEFAULT_ADMIN_ROLE, address ?? zeroAddress],
      },
    ],
    query: { enabled: Boolean(chainRollPrintsContract) },
  })

  const printsEscrowBalance = useBalance({
    address: chainRollPrintsContract ?? undefined,
    chainId: activeChain.id,
    query: { enabled: Boolean(chainRollPrintsContract) },
  })

  const isPaused = Boolean(state.data?.[0]?.result)
  const nextRollId = Number(state.data?.[1]?.result ?? 1n)
  const developDelaySec = Number(state.data?.[2]?.result ?? 3600n)
  const dailyRollLimit = Number(state.data?.[3]?.result ?? 2)
  const routerAddr = (state.data?.[4]?.result as Address | undefined) ?? zeroAddress
  const isAdmin = Boolean(address && state.data?.[5]?.result)
  const isCurator = Boolean(address && state.data?.[6]?.result)

  const printsPaused = Boolean(printsState.data?.[0]?.result)
  const nextTokenId = Number(printsState.data?.[1]?.result ?? 1n)
  const protocolFeeBps = Number(printsState.data?.[2]?.result ?? 250n)
  const feeRecipient = (printsState.data?.[3]?.result as Address | undefined) ?? zeroAddress
  const currentBaseUri = String(printsState.data?.[4]?.result ?? '')
  const isPrintsAdmin = Boolean(address && printsState.data?.[5]?.result)
  const escrowKub = printsEscrowBalance.data
    ? Number(formatEther(printsEscrowBalance.data.value)).toFixed(4)
    : '0.0000'

  const runContractWrite = async (
    targetLabel: string,
    actionName: string,
    detail: string,
    call: () => Promise<Hex>,
  ) => {
    if (!address || !permissions.canManageContracts) return
    dispatch({ type: 'reset' })
    try {
      dispatch({ type: 'sign' })
      const hash = await call()
      dispatch({ type: 'submitted', hash })
      const receipt = await waitForTransactionReceipt(wagmiConfig, {
        hash,
        chainId: activeChain.id,
      })
      if (receipt.status !== 'success') throw new Error('transaction reverted')
      dispatch({ type: 'mined', hash })
      recordAudit({
        actor: address,
        category: 'contract',
        action: actionName,
        target: targetLabel,
        detail,
        txHash: hash,
      })
      await Promise.all([state.refetch(), printsState.refetch(), printsEscrowBalance.refetch()])
    } catch (err) {
      dispatch({ type: 'error', ...classifyTxError(err) })
    }
  }

  // ── ChainRoll.sol writes ──
  const setDelaySecondsOnChain = (sec: number) => {
    const contract = chainRollContract
    const account = address
    if (!contract || !account) return
    const clamped = Math.max(0, Math.round(sec))
    void runContractWrite(
      `ChainRoll (${contract.slice(0, 6)}…${contract.slice(-4)})`,
      'contract.set_delay',
      `developDelay=${clamped}s`,
      () =>
        writeContract(wagmiConfig, {
          address: contract,
          abi: chainRollAbi,
          chainId: activeChain.id,
          account,
          functionName: 'setDevelopDelay',
          args: [BigInt(clamped)],
        }),
    )
  }

  const updateDailyLimit = () => {
    const contract = chainRollContract
    const account = address
    if (!contract || !account) return
    const clamped = Math.max(1, Math.min(20, Math.round(Number(dailyLimitInput) || 2)))
    void runContractWrite(
      `ChainRoll (${contract.slice(0, 6)}…${contract.slice(-4)})`,
      'contract.set_daily_limit',
      `dailyRollLimit=${clamped}`,
      () =>
        writeContract(wagmiConfig, {
          address: contract,
          abi: chainRollAbi,
          chainId: activeChain.id,
          account,
          functionName: 'setDailyRollLimit',
          args: [clamped],
        }),
    )
  }

  const updateRouter = () => {
    const contract = chainRollContract
    const account = address
    if (!contract || !account || !isAddress(routerInput)) return
    void runContractWrite(
      `ChainRoll (${contract.slice(0, 6)}…${contract.slice(-4)})`,
      'contract.set_router',
      `sdkCallHelperRouter=${routerInput}`,
      () =>
        writeContract(wagmiConfig, {
          address: contract,
          abi: chainRollAbi,
          chainId: activeChain.id,
          account,
          functionName: 'setSdkCallHelperRouter',
          args: [routerInput],
        }),
    )
  }

  const changeCuratorRole = (grant: boolean) => {
    const contract = chainRollContract
    const account = address
    if (!contract || !account || !isAddress(roleTarget)) return
    void runContractWrite(
      `ChainRoll (${contract.slice(0, 6)}…${contract.slice(-4)})`,
      grant ? 'contract.grant_curator' : 'contract.revoke_curator',
      `CURATOR_ROLE ${grant ? 'granted to' : 'revoked from'} ${roleTarget}`,
      () =>
        writeContract(wagmiConfig, {
          address: contract,
          abi: chainRollAbi,
          chainId: activeChain.id,
          account,
          functionName: grant ? 'grantRole' : 'revokeRole',
          args: [CURATOR_ROLE, roleTarget],
        }),
    )
  }

  const togglePause = () => {
    const contract = chainRollContract
    const account = address
    if (!contract || !account || confirmName !== CONFIRM_WORD) return
    const nextPause = !isPaused
    setConfirmName('')
    void runContractWrite(
      `ChainRoll (${contract.slice(0, 6)}…${contract.slice(-4)})`,
      nextPause ? 'contract.pause' : 'contract.unpause',
      nextPause ? 'Emergency pause triggered' : 'Contract unpaused',
      () =>
        writeContract(wagmiConfig, {
          address: contract,
          abi: chainRollAbi,
          chainId: activeChain.id,
          account,
          functionName: nextPause ? 'pause' : 'unpause',
        }),
    )
  }

  // ── ChainRollPrints.sol writes ──
  const updatePrintsBaseUri = () => {
    const contract = chainRollPrintsContract
    const account = address
    if (!contract || !account || !baseUriInput.trim()) return
    const uri = baseUriInput.trim()
    void runContractWrite(
      `ChainRollPrints (${contract.slice(0, 6)}…${contract.slice(-4)})`,
      'prints.set_base_uri',
      `baseTokenURI=${uri}`,
      () =>
        writeContract(wagmiConfig, {
          address: contract,
          abi: chainRollPrintsAbi,
          chainId: activeChain.id,
          account,
          functionName: 'setBaseURI',
          args: [uri],
        }),
    )
  }

  const updatePrintsFee = () => {
    const contract = chainRollPrintsContract
    const account = address
    if (!contract || !account) return
    const recipient = isAddress(feeRecipientInput) ? feeRecipientInput : feeRecipient
    const bps = Math.max(0, Math.min(500, Math.round(Number(feeBpsInput) || 0)))
    if (!isAddress(recipient) || recipient === zeroAddress) return
    void runContractWrite(
      `ChainRollPrints (${contract.slice(0, 6)}…${contract.slice(-4)})`,
      'prints.set_protocol_fee',
      `recipient=${recipient} · feeBps=${bps} (${(bps / 100).toFixed(2)}%)`,
      () =>
        writeContract(wagmiConfig, {
          address: contract,
          abi: chainRollPrintsAbi,
          chainId: activeChain.id,
          account,
          functionName: 'setProtocolFee',
          args: [recipient, BigInt(bps)],
        }),
    )
  }

  const togglePrintsPause = () => {
    const contract = chainRollPrintsContract
    const account = address
    if (!contract || !account || confirmPrintsName !== CONFIRM_WORD) return
    const nextPause = !printsPaused
    setConfirmPrintsName('')
    void runContractWrite(
      `ChainRollPrints (${contract.slice(0, 6)}…${contract.slice(-4)})`,
      nextPause ? 'prints.pause' : 'prints.unpause',
      nextPause ? 'Emergency pause triggered on ChainRollPrints' : 'ChainRollPrints unpaused',
      () =>
        writeContract(wagmiConfig, {
          address: contract,
          abi: chainRollPrintsAbi,
          chainId: activeChain.id,
          account,
          functionName: nextPause ? 'pause' : 'unpause',
        }),
    )
  }

  const explorerAddressUrl = activeChain.blockExplorers?.default.url
    ? `${activeChain.blockExplorers.default.url}/address/`
    : undefined
  const explorerTxBaseUrl = activeChain.blockExplorers?.default.url
    ? `${activeChain.blockExplorers.default.url}/tx/`
    : undefined

  const canWrite = Boolean(address && permissions.canManageContracts && !isBusy(tx))

  return (
    <>
      <PageHeader
        eyebrow={t('eyebrow')}
        title={t('title')}
        description={t('description')}
        actions={
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void Promise.all([state.refetch(), printsState.refetch()])}
          >
            <RefreshCw />
            {t('refresh')}
          </Button>
        }
      >
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => setTab('camera')}
            className={cn(
              'rounded-xs border px-3 py-1.5 font-mono text-xs transition-colors',
              tab === 'camera'
                ? 'border-frame bg-frame/15 text-frame'
                : 'border-border bg-bg-raised text-fg-muted hover:text-fg',
            )}
          >
            01 · ChainRoll.sol (Camera Registry)
          </button>
          <button
            type="button"
            onClick={() => setTab('prints')}
            className={cn(
              'rounded-xs border px-3 py-1.5 font-mono text-xs transition-colors',
              tab === 'prints'
                ? 'border-frame bg-frame/15 text-frame'
                : 'border-border bg-bg-raised text-fg-muted hover:text-fg',
            )}
          >
            02 · ChainRollPrints.sol (1/1 NFT & Escrow)
          </button>
        </div>
      </PageHeader>

      <div className="flex flex-col gap-6 px-4 py-6 md:px-8">
        {tx.status === 'confirmed' && (
          <div className="flex items-center justify-between border border-success/40 bg-bg-raised px-4 py-2.5 text-xs text-success">
            <span>{t('txConfirmed')}</span>
            <TxHash hash={tx.hash} explorerUrl={explorerTxBaseUrl} />
          </div>
        )}
        {tx.status === 'failed' && (
          <p className="border border-danger/40 bg-bg-raised px-4 py-2.5 text-xs text-danger">
            {t(`errors.${tx.code}`)}
          </p>
        )}

        {tab === 'camera' ? (
          <>
            <KPIGrid>
              <KPIStat
                label={t('kpi.status')}
                value={isPaused ? t('status.paused') : t('status.live')}
                hint={`${activeChain.name} (${activeChain.id})`}
                tone={isPaused ? 'danger' : 'default'}
              />
              <KPIStat
                label={t('kpi.totalRolls')}
                value={String(Math.max(0, nextRollId - 1))}
                hint={`dailyRollLimit = ${dailyRollLimit}/day`}
              />
              <KPIStat
                label={t('kpi.developDelay')}
                value={`${Math.round(developDelaySec / 60)} min`}
                hint={`${developDelaySec}s on-chain`}
              />
              <KPIStat
                label={t('kpi.yourRoles')}
                value={
                  !address
                    ? t('roles.disconnected')
                    : isAdmin
                      ? 'ADMIN + CURATOR'
                      : isCurator
                        ? 'CURATOR'
                        : t('roles.viewer')
                }
                hint={address ? `${address.slice(0, 6)}…${address.slice(-4)}` : t('connectHint')}
              />
            </KPIGrid>

            <section className="grid gap-6 lg:grid-cols-12">
              <div className="flex flex-col gap-4 border border-border bg-bg-raised p-4 md:p-5 lg:col-span-6">
                <div className="flex items-center justify-between border-b border-border pb-3">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="size-4 text-frame" />
                    <h2 className="text-sm font-semibold">{t('deploymentTitle')}</h2>
                  </div>
                  <Badge tone={isPaused ? 'danger' : 'success'} dot>
                    {isPaused ? t('status.paused') : t('status.live')}
                  </Badge>
                </div>

                <dl className="flex flex-col divide-y divide-border text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <dt className="text-fg-muted">{t('fields.address')}</dt>
                    <dd>
                      {chainRollContract ? (
                        <TxHash hash={chainRollContract} explorerUrl={explorerAddressUrl} />
                      ) : (
                        <span className="font-mono text-fg-subtle">—</span>
                      )}
                    </dd>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <dt className="text-fg-muted">{t('fields.network')}</dt>
                    <dd className="font-mono text-fg">
                      {activeChain.name} · Chain ID {activeChain.id}
                    </dd>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <dt className="text-fg-muted">dailyRollLimit</dt>
                    <dd className="font-mono text-fg">{dailyRollLimit} rolls / Bangkok day</dd>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <dt className="text-fg-muted">{t('fields.router')}</dt>
                    <dd>
                      <TxHash hash={routerAddr} explorerUrl={explorerAddressUrl} />
                    </dd>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <dt className="text-fg-muted">DEFAULT_ADMIN_ROLE</dt>
                    <dd className="flex items-center gap-2">
                      <RebateLabel>0x00…00</RebateLabel>
                      <Badge tone={isAdmin ? 'success' : 'neutral'}>
                        {isAdmin ? t('roles.granted') : t('roles.none')}
                      </Badge>
                    </dd>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <dt className="text-fg-muted">CURATOR_ROLE</dt>
                    <dd className="flex items-center gap-2">
                      <TxHash hash={CURATOR_ROLE} />
                      <Badge tone={isCurator ? 'success' : 'neutral'}>
                        {isCurator ? t('roles.granted') : t('roles.none')}
                      </Badge>
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="flex flex-col gap-4 border border-border bg-bg-raised p-4 md:p-5 lg:col-span-6">
                <h2 className="border-b border-border pb-3 text-sm font-semibold">
                  {t('paramsTitle')}
                </h2>

                <div className="flex flex-col gap-2">
                  <div className="flex items-end gap-2">
                    <div className="flex-1">
                      <Input
                        label={t('fields.setDelay')}
                        type="number"
                        min={0}
                        max={1440}
                        step={0.25}
                        value={delayMinutes}
                        onChange={(e) => setDelayMinutes(e.target.value)}
                        trailing="min"
                      />
                    </div>
                    <Button
                      variant="secondary"
                      disabled={!canWrite || !chainRollContract}
                      onClick={() => setDelaySecondsOnChain(Math.round(Number(delayMinutes) * 60))}
                    >
                      <Check />
                      {t('actions.saveDelay')}
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-2xs">
                    <span className="text-fg-subtle">Presets:</span>
                    {(
                      [
                        [15, '15s'],
                        [60, '1m'],
                        [300, '5m'],
                        [900, '15m'],
                        [3600, '60m'],
                      ] as const
                    ).map(([sec, label]) => (
                      <button
                        key={sec}
                        type="button"
                        disabled={!canWrite || !chainRollContract}
                        onClick={() => {
                          setDelayMinutes(String(Number((sec / 60).toFixed(2))))
                          setDelaySecondsOnChain(sec)
                        }}
                        className={
                          developDelaySec === sec
                            ? 'rounded-xs border border-frame bg-frame/15 px-2 py-1 text-frame'
                            : 'rounded-xs border border-border bg-bg px-2 py-1 text-fg-muted hover:border-frame hover:text-fg disabled:opacity-40'
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* On-chain dailyRollLimit */}
                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <Input
                      label="Daily roll limit (setDailyRollLimit)"
                      type="number"
                      min={1}
                      max={20}
                      value={dailyLimitInput}
                      onChange={(e) => setDailyLimitInput(e.target.value)}
                      trailing="rolls/day"
                    />
                  </div>
                  <Button
                    variant="secondary"
                    disabled={!canWrite || !chainRollContract}
                    onClick={updateDailyLimit}
                  >
                    <Check />
                    Update Limit
                  </Button>
                </div>

                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <Input
                      label={t('fields.setRouter')}
                      placeholder={routerAddr}
                      value={routerInput}
                      onChange={(e) => setRouterInput(e.target.value)}
                    />
                  </div>
                  <Button
                    variant="secondary"
                    disabled={!canWrite || !chainRollContract || !isAddress(routerInput)}
                    onClick={updateRouter}
                  >
                    <Check />
                    {t('actions.saveRouter')}
                  </Button>
                </div>

                <div className="flex flex-col gap-2 border-t border-border pt-3">
                  <Input
                    label={t('fields.curatorTarget')}
                    placeholder="0x…"
                    value={roleTarget}
                    onChange={(e) => setRoleTarget(e.target.value)}
                  />
                  <div className="flex gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!canWrite || !chainRollContract || !isAddress(roleTarget)}
                      onClick={() => changeCuratorRole(true)}
                    >
                      <UserPlus />
                      {t('actions.grantCurator')}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!canWrite || !chainRollContract || !isAddress(roleTarget)}
                      onClick={() => changeCuratorRole(false)}
                    >
                      <UserX />
                      {t('actions.revokeCurator')}
                    </Button>
                  </div>
                </div>
              </div>
            </section>

            {/* Emergency Pause / Unpause */}
            <section className="flex flex-col gap-4 border border-danger/40 bg-bg-raised p-4 shadow-[inset_2px_0_0_var(--danger)] md:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2">
                    <Lock className="size-4 text-danger" />
                    <h2 className="text-sm font-semibold text-fg">{t('pauseZone.title')}</h2>
                  </div>
                  <p className="text-xs text-fg-muted">{t('pauseZone.body')}</p>
                </div>
                <Badge tone={isPaused ? 'danger' : 'neutral'}>
                  {isPaused ? t('status.paused') : t('status.live')}
                </Badge>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-full max-w-xs">
                  <Input
                    label={t('pauseZone.confirmLabel', { word: CONFIRM_WORD })}
                    placeholder={CONFIRM_WORD}
                    value={confirmName}
                    onChange={(e) => setConfirmName(e.target.value)}
                  />
                </div>
                <Button
                  variant={isPaused ? 'primary' : 'danger'}
                  disabled={!canWrite || !chainRollContract || confirmName !== CONFIRM_WORD}
                  onClick={togglePause}
                >
                  {isPaused ? <Play /> : <Pause />}
                  {isPaused ? t('pauseZone.unpauseBtn') : t('pauseZone.pauseBtn')}
                </Button>
              </div>
            </section>
          </>
        ) : (
          /* ═══ TAB 2: ChainRollPrints.sol (1/1 Print NFT & Escrow) ═══ */
          <>
            <KPIGrid>
              <KPIStat
                label="ChainRollPrints State"
                value={printsPaused ? t('status.paused') : t('status.live')}
                hint={`${activeChain.name} (${activeChain.id})`}
                tone={printsPaused ? 'danger' : 'default'}
              />
              <KPIStat
                label="1/1 Prints Minted"
                value={String(Math.max(0, nextTokenId - 1))}
                hint={`nextTokenId = ${nextTokenId}`}
              />
              <KPIStat
                label="Protocol Fee"
                value={`${(protocolFeeBps / 100).toFixed(2)}%`}
                hint={`${protocolFeeBps} bps (max 500 bps) · 5% creator royalty`}
              />
              <KPIStat
                label="Escrow Vault Balance"
                value={`${escrowKub} KUB`}
                hint="Live locked offers & pull-withdrawals"
              />
            </KPIGrid>

            <section className="grid gap-6 lg:grid-cols-12">
              <div className="flex flex-col gap-4 border border-border bg-bg-raised p-4 md:p-5 lg:col-span-6">
                <div className="flex items-center justify-between border-b border-border pb-3">
                  <div className="flex items-center gap-2">
                    <Coins className="size-4 text-frame" />
                    <h2 className="text-sm font-semibold">ChainRollPrints On-Chain Config</h2>
                  </div>
                  <Badge tone={printsPaused ? 'danger' : 'success'} dot>
                    {printsPaused ? t('status.paused') : t('status.live')}
                  </Badge>
                </div>

                <dl className="flex flex-col divide-y divide-border text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <dt className="text-fg-muted">Contract Address</dt>
                    <dd>
                      {chainRollPrintsContract ? (
                        <TxHash hash={chainRollPrintsContract} explorerUrl={explorerAddressUrl} />
                      ) : (
                        <span className="font-mono text-fg-subtle">—</span>
                      )}
                    </dd>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <dt className="text-fg-muted">Fee Recipient</dt>
                    <dd>
                      <TxHash hash={feeRecipient} explorerUrl={explorerAddressUrl} />
                    </dd>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <dt className="text-fg-muted">Current baseTokenURI</dt>
                    <dd className="max-w-xs truncate font-mono text-fg">
                      {currentBaseUri || '(empty)'}
                    </dd>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <dt className="text-fg-muted">DEFAULT_ADMIN_ROLE</dt>
                    <dd>
                      <Badge tone={isPrintsAdmin ? 'success' : 'neutral'}>
                        {isPrintsAdmin ? t('roles.granted') : t('roles.none')}
                      </Badge>
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="flex flex-col gap-4 border border-border bg-bg-raised p-4 md:p-5 lg:col-span-6">
                <h2 className="border-b border-border pb-3 text-sm font-semibold">
                  ERC-721 Metadata & Marketplace Fee Controls
                </h2>

                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <Input
                      label="ERC-721 baseTokenURI (setBaseURI)"
                      placeholder="https://chainroll.art/api/prints/metadata/"
                      value={baseUriInput}
                      onChange={(e) => setBaseUriInput(e.target.value)}
                    />
                  </div>
                  <Button
                    variant="secondary"
                    disabled={!canWrite || !chainRollPrintsContract || !baseUriInput.trim()}
                    onClick={updatePrintsBaseUri}
                  >
                    <Link2 />
                    Set URI
                  </Button>
                </div>

                <div className="flex flex-col gap-3 border-t border-border pt-3">
                  <Input
                    label="Protocol Fee Recipient (setProtocolFee)"
                    placeholder={feeRecipient}
                    value={feeRecipientInput}
                    onChange={(e) => setFeeRecipientInput(e.target.value)}
                  />
                  <div className="flex items-end gap-2">
                    <div className="flex-1">
                      <Input
                        label="Protocol Fee (basis points, 250 = 2.5%, max 500)"
                        type="number"
                        min={0}
                        max={500}
                        value={feeBpsInput}
                        onChange={(e) => setFeeBpsInput(e.target.value)}
                        trailing="bps"
                      />
                    </div>
                    <Button
                      variant="secondary"
                      disabled={!canWrite || !chainRollPrintsContract}
                      onClick={updatePrintsFee}
                    >
                      <Check />
                      Update Fee
                    </Button>
                  </div>
                </div>
              </div>
            </section>

            {/* Emergency Pause for ChainRollPrints */}
            <section className="flex flex-col gap-4 border border-danger/40 bg-bg-raised p-4 shadow-[inset_2px_0_0_var(--danger)] md:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2">
                    <Lock className="size-4 text-danger" />
                    <h2 className="text-sm font-semibold text-fg">
                      Emergency Pause — ChainRollPrints Marketplace
                    </h2>
                  </div>
                  <p className="text-xs text-fg-muted">
                    Pauses minting, instant buys, transfers, and new offers. Collectors can still
                    withdraw pending refunds safely.
                  </p>
                </div>
                <Badge tone={printsPaused ? 'danger' : 'neutral'}>
                  {printsPaused ? t('status.paused') : t('status.live')}
                </Badge>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-full max-w-xs">
                  <Input
                    label={t('pauseZone.confirmLabel', { word: CONFIRM_WORD })}
                    placeholder={CONFIRM_WORD}
                    value={confirmPrintsName}
                    onChange={(e) => setConfirmPrintsName(e.target.value)}
                  />
                </div>
                <Button
                  variant={printsPaused ? 'primary' : 'danger'}
                  disabled={
                    !canWrite || !chainRollPrintsContract || confirmPrintsName !== CONFIRM_WORD
                  }
                  onClick={togglePrintsPause}
                >
                  {printsPaused ? <Play /> : <Pause />}
                  {printsPaused ? t('pauseZone.unpauseBtn') : t('pauseZone.pauseBtn')}
                </Button>
              </div>
            </section>
          </>
        )}
      </div>
    </>
  )
}
