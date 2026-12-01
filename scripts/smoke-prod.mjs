#!/usr/bin/env node
/**
 * Zero-dependency production smoke check for ChainRoll.
 * Usage: node scripts/smoke-prod.mjs [https://chainroll.art]
 */
const base = (process.argv[2] || 'https://chainroll.art').replace(/\/+$/, '')

async function check(name, path, validate) {
  const url = path.startsWith('http') ? path : `${base}${path}`
  const res = await fetch(url, { redirect: 'follow' })
  await validate(res)
  console.log(`✓ ${name} (${res.status})`)
}

async function main() {
  let firstPostId = null

  await check('Landing page /', '/', async (res) => {
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const csp = res.headers.get('content-security-policy')
    const xfo = res.headers.get('x-frame-options')
    if (xfo && xfo.includes(',')) throw new Error(`Conflicting X-Frame-Options: ${xfo}`)
    if (!csp) console.warn('  ! Note: CSP header not present on live server yet')
  })

  await check('Verify page /verify', '/verify', async (res) => {
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
  })

  await check('Darkroom page /darkroom', '/darkroom', async (res) => {
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
  })

  await check('PWA manifest /manifest.webmanifest', '/manifest.webmanifest', async (res) => {
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    if (!data.name) throw new Error('Manifest missing name')
  })

  await check('API /api/feed', '/api/feed?limit=1', async (res) => {
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    if (!data.ok || !Array.isArray(data.items)) throw new Error('Invalid /api/feed response')
    firstPostId = data.items[0]?.id ?? null
  })

  if (firstPostId) {
    let ogImageUrl = null
    await check(`Post page /p/${firstPostId}`, `/p/${firstPostId}`, async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const html = await res.text()
      const match =
        html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ??
        html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i)
      ogImageUrl = match?.[1] ?? null
      if (!ogImageUrl) throw new Error('Missing og:image meta tag on post page')
    })

    if (ogImageUrl) {
      await check(`OG image ${ogImageUrl}`, ogImageUrl, async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const ct = res.headers.get('content-type') || ''
        if (!ct.startsWith('image/')) throw new Error(`Unexpected content-type: ${ct}`)
      })
    }
  }

  console.log(`\nAll smoke checks passed against ${base}`)
}

main().catch((err) => {
  console.error(`\n✗ Smoke check failed:`, err.message)
  process.exit(1)
})
