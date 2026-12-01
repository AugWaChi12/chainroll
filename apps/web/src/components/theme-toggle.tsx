'use client'

import { cn } from '@chainroll/ui'
import { Moon, Sun } from 'lucide-react'
import { useEffect, useState } from 'react'

export function ThemeToggle({ className = '' }: { className?: string }) {
  const [theme, setTheme] = useState<'light' | 'dark' | null>(null)

  useEffect(() => {
    const attr = document.documentElement.dataset.theme
    const stored = localStorage.getItem('theme')
    const initial: 'light' | 'dark' =
      attr === 'dark' || attr === 'light'
        ? attr
        : stored === 'dark' || stored === 'light'
          ? stored
          : window.matchMedia('(prefers-color-scheme: dark)').matches
            ? 'dark'
            : 'light'
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sync client-only theme after hydration
    setTheme(initial)
  }, [])

  const toggle = () => {
    const next = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    document.documentElement.dataset.theme = next
    try {
      localStorage.setItem('theme', next)
    } catch {
      /* ignore storage errors */
    }
  }

  return (
    <button
      type="button"
      aria-label="Toggle theme"
      title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      onClick={toggle}
      className={cn(
        'inline-flex size-8 items-center justify-center rounded-sm border border-border bg-bg-raised text-fg-muted transition-colors hover:border-border-strong hover:text-fg',
        className,
      )}
    >
      {theme === 'dark' ? (
        <Sun className="size-3.5 text-frame" aria-hidden />
      ) : (
        <Moon className="size-3.5" aria-hidden />
      )}
    </button>
  )
}
