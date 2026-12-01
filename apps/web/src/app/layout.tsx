import type { Metadata, Viewport } from 'next'
import { NextIntlClientProvider } from 'next-intl'
import Script from 'next/script'
import { getLocale, getTranslations } from 'next-intl/server'
import { Anuphan, Bricolage_Grotesque, Geist, Geist_Mono } from 'next/font/google'
import type { ReactNode } from 'react'
import { ContentShield } from '@/features/feed'
import { UiLabelsBridge } from '@/features/i18n'
import { WalletProvider } from '@/features/wallet'
import './globals.css'

// Modern pairing: Bricolage Grotesque (display) · Geist (UI) · Geist Mono (numbers, film rebates)
// Thai text falls through to Anuphan — a loopless contemporary Thai face that sits well with grotesks.
const display = Bricolage_Grotesque({ subsets: ['latin'], variable: '--ff-display' })
const sans = Geist({ subsets: ['latin'], variable: '--ff-sans' })
const mono = Geist_Mono({ subsets: ['latin'], variable: '--ff-mono' })
const thai = Anuphan({ subsets: ['thai', 'latin'], variable: '--ff-thai' })

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('meta')
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://chainroll.art'
  return {
    metadataBase: new URL(siteUrl),
    title: { default: t('title'), template: '%s · ChainRoll' },
    description: t('description'),
    openGraph: {
      siteName: 'ChainRoll',
      type: 'website',
      url: siteUrl,
    },
    twitter: {
      card: 'summary_large_image',
    },
  }
}

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f2ede4' },
    { media: '(prefers-color-scheme: dark)', color: '#0e0c0b' },
  ],
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale()
  return (
    <html
      lang={locale}
      className={`${display.variable} ${sans.variable} ${mono.variable} ${thai.variable}`}
      suppressHydrationWarning
    >
      <body className="min-h-dvh">
        <script
          dangerouslySetInnerHTML={{
            __html:
              "(function(){try{var t=localStorage.getItem('theme');if(!t){t=window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}document.documentElement.dataset.theme=t;}catch(e){}})();",
          }}
        />
        <Script id="sw-register" strategy="afterInteractive">
          {`if ('serviceWorker' in navigator) { window.addEventListener('load', function(){ navigator.serviceWorker.register('/sw.js').catch(function(){}) }) }`}
        </Script>
        {process.env.NEXT_PUBLIC_PLAUSIBLE_DOMAIN ? (
          <Script
            defer
            data-domain={process.env.NEXT_PUBLIC_PLAUSIBLE_DOMAIN}
            src={process.env.NEXT_PUBLIC_PLAUSIBLE_SRC || 'https://plausible.io/js/script.js'}
          />
        ) : null}
        <NextIntlClientProvider>
          <UiLabelsBridge>
            <WalletProvider>
              <ContentShield />
              {children}
            </WalletProvider>
          </UiLabelsBridge>
        </NextIntlClientProvider>
      </body>
    </html>
  )
}
