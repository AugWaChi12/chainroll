'use client'

import { Button, cn } from '@chainroll/ui'
import { CheckCircle2, RotateCcw, ShieldAlert, Sparkles } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import {
  SWARM_AGENTS,
  qaBoxTone,
  resolveSwarmPhase,
  type SwarmPhase,
  type SwarmStateInput,
} from './swarm-state'

function AgentCursor({
  label,
  color,
  x,
  y,
  animClass,
  moving,
  alignRight,
}: {
  label: string
  color: string
  x: number
  y: number
  animClass: string
  moving: boolean
  alignRight?: boolean
}) {
  return (
    <div
      className={cn(
        'pointer-events-none absolute z-20 transition-[left,top,opacity] duration-500 ease-out select-none',
        moving && animClass,
      )}
      style={{ left: `${x}%`, top: `${y}%` }}
    >
      <div
        className={cn('flex items-start gap-1', alignRight && '-translate-x-full flex-row-reverse')}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          className={cn(
            'mt-0.5 shrink-0 drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]',
            alignRight && '-scale-x-100',
          )}
          aria-hidden
        >
          <path
            d="M1.5 1.5L13.5 6.4L8.1 8.3L6.2 13.7L1.5 1.5Z"
            fill={color}
            stroke="#ffffff"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </svg>
        <span
          className="rounded-full px-2 py-0.5 font-mono text-[9.5px] leading-tight font-semibold tracking-tight whitespace-nowrap text-white shadow-[0_2px_8px_rgba(0,0,0,0.45)] sm:text-[10px]"
          style={{ backgroundColor: color }}
        >
          {label}
        </span>
      </div>
    </div>
  )
}

function PixelRulers() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden select-none"
    >
      {/* Top ruler ticks */}
      <div
        className="absolute inset-x-0 top-0 h-3 border-b border-white/15 bg-black/25"
        style={{
          backgroundImage:
            'repeating-linear-gradient(to right, rgba(255,255,255,0.32) 0 1px, transparent 1px 12px)',
        }}
      />
      {/* Left ruler ticks */}
      <div
        className="absolute inset-y-0 left-0 w-3 border-r border-white/15 bg-black/25"
        style={{
          backgroundImage:
            'repeating-linear-gradient(to bottom, rgba(255,255,255,0.32) 0 1px, transparent 1px 12px)',
        }}
      />
      {/* Subtle horizontal cyan guide line */}
      <div className="absolute inset-x-3 top-1/2 h-px bg-cyan-400/20" />
    </div>
  )
}

function QaBoundingBox({ phase, callout }: { phase: SwarmPhase; callout: string }) {
  const tone = qaBoxTone(phase)
  const isDanger = tone === 'danger'
  const isSuccess = tone === 'success'
  const borderColor = isDanger ? 'border-danger' : isSuccess ? 'border-success' : 'border-frame/85'
  const handleBg = isDanger ? 'bg-danger' : isSuccess ? 'bg-success' : 'bg-frame'
  const pillBg = isDanger
    ? 'bg-danger text-white'
    : isSuccess
      ? 'bg-success text-[#07150d]'
      : 'bg-[#181614]/90 text-frame border border-frame/60'

  return (
    <div
      aria-hidden
      className={cn(
        'pointer-events-none absolute top-[24%] left-[20%] z-10 h-[44%] w-[60%] border transition-all duration-500 select-none',
        phase === 'scanning' || phase === 'showcase-loop' || phase === 'developing'
          ? 'border-dashed'
          : 'border-solid',
        borderColor,
        isDanger && 'bg-danger/10 shadow-[0_0_24px_rgba(239,68,68,0.28)]',
        isSuccess && 'bg-success/8 shadow-[0_0_24px_rgba(16,185,129,0.22)]',
      )}
    >
      {/* 4 Figma-style corner handles */}
      <span className={cn('absolute -top-1 -left-1 size-2 border border-white', handleBg)} />
      <span className={cn('absolute -top-1 -right-1 size-2 border border-white', handleBg)} />
      <span className={cn('absolute -bottom-1 -left-1 size-2 border border-white', handleBg)} />
      <span className={cn('absolute -bottom-1 -right-1 size-2 border border-white', handleBg)} />

      {/* Floating QA Callout Pill */}
      <div
        className={cn(
          'absolute -top-3 left-1/2 -translate-x-1/2 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide whitespace-nowrap shadow-md',
          pillBg,
        )}
      >
        {callout}
      </div>
    </div>
  )
}

export type VerificationSwarmCanvasProps = {
  state: SwarmStateInput
  /** True when rendering directly over an existing 35mm preview (e.g., Landing Hero). */
  overlayOnly?: boolean
  /** Externally pause animations (e.g., while user drags the Hero split slider). */
  paused?: boolean
  /** Optional image preview URL (for /verify dropped file or verified photo). */
  imageUrl?: string | null
  /** Optional short rebate label (e.g., `▸ 07A · KUB 400`). */
  rebateLabel?: string
  /** Optional hash displayed on 35mm negative skeleton when no image is available. */
  hashPreview?: string | null
  /** Optional confirming progress note for Darkroom auto-confirming frames. */
  progressNote?: string | null
  /** Optional replay callback in /verify mode. */
  onReplay?: () => void
  className?: string
}

export function VerificationSwarmCanvas({
  state,
  overlayOnly = false,
  paused = false,
  imageUrl,
  rebateLabel,
  hashPreview,
  progressNote,
  onReplay,
  className,
}: VerificationSwarmCanvasProps) {
  const t = useTranslations('swarm')
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [inView, setInView] = useState(true)
  const [showcaseStep, setShowcaseStep] = useState<'inspect' | 'verified'>('inspect')

  const phase = resolveSwarmPhase(state)

  // Pause CSS animations automatically whenever scrolled outside the viewport (0% idle CPU)
  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const obs = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry) setInView(entry.isIntersecting)
      },
      { threshold: 0.1 },
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  // Gentle deterministic 2-beat storytelling cycle in Showcase mode (Inspect -> Verified -> repeat)
  useEffect(() => {
    if (phase !== 'showcase-loop' || paused || !inView) return
    const id = window.setInterval(() => {
      setShowcaseStep((cur) => (cur === 'inspect' ? 'verified' : 'inspect'))
    }, 4500)
    return () => window.clearInterval(id)
  }, [phase, paused, inView])

  const effectivePhase: SwarmPhase =
    phase === 'showcase-loop' ? (showcaseStep === 'verified' ? 'verified' : 'scanning') : phase

  const isMoving =
    !paused &&
    inView &&
    (effectivePhase === 'scanning' ||
      effectivePhase === 'auto-confirming' ||
      effectivePhase === 'developing')

  const qaColor =
    effectivePhase === 'verified'
      ? '#10B981'
      : effectivePhase === 'mismatch' || effectivePhase === 'rejected'
        ? '#EF4444'
        : '#EF4444'

  const calloutText = (() => {
    switch (effectivePhase) {
      case 'scanning':
        return t('callout.checking')
      case 'auto-confirming':
        return progressNote || t('callout.autoConfirming')
      case 'developing':
        return t('callout.developing')
      case 'verified':
        return t('callout.verified')
      case 'mismatch':
        return t('callout.mismatch')
      case 'rejected':
        return t('callout.rejected')
      default:
        return t('callout.ready')
    }
  })()

  const statusPillText = (() => {
    if (phase === 'showcase-loop') {
      return showcaseStep === 'verified' ? t('badge.liveDemoVerified') : t('badge.liveDemoChecking')
    }
    if (effectivePhase === 'verified') return t('badge.verified')
    if (effectivePhase === 'mismatch') return t('badge.mismatch')
    if (effectivePhase === 'rejected') return t('badge.rejected')
    if (effectivePhase === 'auto-confirming') return t('badge.autoConfirming')
    if (effectivePhase === 'developing') return t('badge.developing')
    if (effectivePhase === 'scanning') return t('badge.checking')
    return t('badge.standby')
  })()

  const swarmOverlay = (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute inset-0 overflow-hidden select-none',
        (paused || !inView) && 'cr-swarm-paused',
        className,
      )}
    >
      <PixelRulers />

      {/* Top-left floating studio pill (matches Figma-canvas aesthetic) */}
      <div className="absolute top-4 left-4 z-20 flex flex-col items-start gap-1">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#12100f]/85 px-2.5 py-0.5 font-mono text-[10px] font-medium text-white backdrop-blur-xs">
          <Sparkles className="size-2.5 text-frame" />
          {rebateLabel || t('title')}
        </span>
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[9.5px] font-semibold tracking-wide backdrop-blur-xs',
            effectivePhase === 'verified'
              ? 'bg-success/90 text-[#07150d]'
              : effectivePhase === 'mismatch' || effectivePhase === 'rejected'
                ? 'bg-danger/95 text-white'
                : 'bg-danger/85 text-white',
          )}
        >
          <span>•</span>
          {statusPillText}
        </span>
      </div>

      {/* Horizontal light-table scan bar while actively scanning/developing */}
      {isMoving && (
        <div className="cr-swarm-scan absolute inset-x-3 top-0 z-10 h-16 bg-gradient-to-b from-transparent via-frame/20 to-transparent" />
      )}

      {/* QA-Check Bounding Box */}
      {effectivePhase !== 'idle' && <QaBoundingBox phase={effectivePhase} callout={calloutText} />}

      {/* 5 Multiplayer Lab Instrument Cursors */}
      {SWARM_AGENTS.map((agent) => {
        const isQa = agent.id === 'qaCheck'
        const settled =
          effectivePhase === 'verified' ||
          effectivePhase === 'mismatch' ||
          effectivePhase === 'rejected'
        return (
          <AgentCursor
            key={agent.id}
            label={t(`agents.${agent.id}`)}
            color={isQa ? qaColor : agent.color}
            x={settled ? agent.settledX : agent.baseX}
            y={settled ? agent.settledY : agent.baseY}
            animClass={agent.animClass}
            moving={isMoving}
            alignRight={agent.alignRight}
          />
        )
      })}
    </div>
  )

  if (overlayOnly) {
    return swarmOverlay
  }

  // Full self-contained Light Table Card (used in /verify and /darkroom/[roll])
  return (
    <section
      aria-label={t('title')}
      className={cn(
        'overflow-hidden rounded-sm border border-border-strong bg-bg-raised',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-bg-sunken/70 px-3.5 py-2">
        <div className="flex items-center gap-2 font-mono text-2xs">
          {effectivePhase === 'verified' ? (
            <CheckCircle2 className="size-3.5 text-success" />
          ) : effectivePhase === 'mismatch' || effectivePhase === 'rejected' ? (
            <ShieldAlert className="size-3.5 text-danger" />
          ) : (
            <Sparkles className="size-3.5 text-frame" />
          )}
          <span className="font-medium text-fg">{t('labHeader')}</span>
          <span className="hidden text-fg-subtle sm:inline">· {calloutText}</span>
        </div>
        {onReplay && effectivePhase !== 'scanning' && effectivePhase !== 'idle' && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onReplay}
            className="h-7 px-2 font-mono text-2xs"
          >
            <RotateCcw className="size-3" />
            {t('replay')}
          </Button>
        )}
      </div>

      {/* Light-table inspection viewport */}
      <div className="relative flex min-h-[220px] w-full items-center justify-center overflow-hidden bg-[#0e0c0b] sm:min-h-[260px]">
        {/* Subtle studio grid */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-20"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(255,255,255,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.08) 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}
        />

        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl}
            alt={rebateLabel || t('title')}
            className="relative z-0 max-h-[260px] w-auto max-w-[78%] object-contain py-6 opacity-90"
          />
        ) : (
          /* 35mm Negative Film Frame Skeleton (when verifying by raw hash or developing in darkroom) */
          <div className="relative z-0 flex w-[70%] max-w-[300px] flex-col gap-2 border border-white/15 bg-black/75 p-4 font-mono text-[10px] text-[#c7beb4]">
            <div className="flex items-center justify-between tracking-widest text-frame">
              <span>{rebateLabel || '▸ 35MM · KUB CHAIN'}</span>
              <span>ISO 400</span>
            </div>
            <div className="flex h-24 items-center justify-center border border-dashed border-white/15 bg-[#151210] px-3 text-center">
              <span className="break-all text-[10px] text-white/75">
                {hashPreview
                  ? `${hashPreview.slice(0, 18)}…${hashPreview.slice(-12)}`
                  : progressNote || t('negativePlaceholder')}
              </span>
            </div>
            <div className="flex items-center justify-between text-[9px] text-white/45">
              <span>KECCAK-256</span>
              <span>ZERO EXIF · RAW</span>
            </div>
          </div>
        )}

        {swarmOverlay}
      </div>
    </section>
  )
}
