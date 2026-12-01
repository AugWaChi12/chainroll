// Playwright E2E smoke spec for production domain (chainroll.art).
// Requires @playwright/test installed and PLAYWRIGHT_BASE_URL env.
// For zero-dependency smoke testing, run: pnpm smoke:prod
import { test, expect } from '@playwright/test'

test('OG share card renders for a published post', async ({ request }) => {
  const feedRes = await request.get('/api/feed?limit=1')
  expect(feedRes.status()).toBe(200)
  const feed = (await feedRes.json()) as { ok?: boolean; items?: { id: string }[] }
  const postId = feed.items?.[0]?.id
  expect(postId).toBeTruthy()

  const pageRes = await request.get(`/p/${postId}`)
  expect(pageRes.status()).toBe(200)
  const html = await pageRes.text()
  const match =
    html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ??
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i)
  const ogUrl = match?.[1]
  expect(ogUrl).toBeTruthy()

  const ogRes = await request.get(ogUrl!)
  expect(ogRes.status()).toBe(200)
  expect(ogRes.headers()['content-type']).toContain('image/')
})

test('verify page loads', async ({ page }) => {
  await page.goto('/verify')
  await expect(page).toHaveTitle(/ChainRoll/i)
})

test('PWA manifest and service worker are valid', async ({ request }) => {
  const manifestRes = await request.get('/manifest.webmanifest')
  expect(manifestRes.status()).toBe(200)
  const manifest = (await manifestRes.json()) as { icons?: { purpose?: string }[] }
  expect(manifest.icons?.some((i) => i.purpose === 'maskable')).toBe(true)

  const swRes = await request.get('/sw.js')
  expect(swRes.status()).toBe(200)
})
