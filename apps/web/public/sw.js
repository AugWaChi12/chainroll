/* eslint-disable no-undef */
const CACHE = 'chainroll-v2'
const OFFLINE_URL = '/offline.html'
const PRECACHE = [OFFLINE_URL, '/brand/chainroll-logo-512.png']

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return
  const url = new URL(event.request.url)
  // Never cache dynamic API routes or Next.js RSC data requests
  if (url.pathname.startsWith('/api/') || event.request.headers.get('RSC') === '1') {
    return
  }
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (
          res.ok &&
          (url.pathname.startsWith('/_next/static/') ||
            url.pathname.startsWith('/brand/') ||
            url.pathname.startsWith('/samples/'))
        ) {
          const copy = res.clone()
          caches
            .open(CACHE)
            .then((cache) => cache.put(event.request, copy))
            .catch(() => {})
        }
        return res
      })
      .catch(() =>
        caches.match(event.request).then((cached) => cached || caches.match(OFFLINE_URL)),
      ),
  )
})
