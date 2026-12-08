/**
 * StrataOS PWA Service Worker & GitHub Releases Rate-Limit Shield (`public/sw.js`)
 *
 * - Preserves Cross-Origin-Opener-Policy: same-origin & Cross-Origin-Embedder-Policy: require-corp
 *   on same-origin documents/assets so SharedArrayBuffer (`crossOriginIsolated`) never breaks.
 * - Caches immutable `/rootfs/` & `/api/rootfs/` HTTP `Range` chunks locally in Cache API
 *   so repeat boots and concurrent users avoid GitHub Releases HTTP 429 rate limits.
 * - Caches static shell assets + lazy CDN Wasm runtimes (`cdn.jsdelivr.net`) for offline use.
 * - Strictly bypasses `/api/admin/*` OAuth/session endpoints.
 */

const SHELL_CACHE = 'strataos-shell-v2';
const ROOTFS_RANGE_CACHE = 'strataos-rootfs-ranges-v1';
const RUNTIME_CDN_CACHE = 'strataos-wasm-cdn-v1';

const PRECACHE_URLS = [
  '/',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/registry/index.json',
];

function cloneWithIsolationHeaders(response, isSameOrigin) {
  if (!response || response.type === 'opaque' || response.status === 0) {
    return response;
  }
  const headers = new Headers(response.headers);
  if (isSameOrigin) {
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
    if (!headers.has('Cross-Origin-Resource-Policy')) {
      headers.set('Cross-Origin-Resource-Policy', 'same-origin');
    }
  } else if (!headers.has('Cross-Origin-Resource-Policy')) {
    headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map((u) =>
            fetch(u, { cache: 'no-cache' })
              .then((res) => (res.ok ? cache.put(u, res) : null))
              .catch(() => null)
          )
        )
      )
      .finally(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  const keep = new Set([SHELL_CACHE, ROOTFS_RANGE_CACHE, RUNTIME_CDN_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names.filter((name) => !keep.has(name)).map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
  );
});

async function handleRootfsRequest(request, url) {
  if (request.method !== 'GET') {
    return fetch(request);
  }

  const rangeHeader = request.headers.get('Range');
  const cacheKeyUrl = rangeHeader
    ? `https://strata-rootfs.local${url.pathname}?range=${encodeURIComponent(rangeHeader)}`
    : `https://strata-rootfs.local${url.pathname}?full=1`;
  const cacheKey = new Request(cacheKeyUrl, { method: 'GET' });
  const cache = await caches.open(ROOTFS_RANGE_CACHE);

  const cached = await cache.match(cacheKey);
  if (cached) {
    return cloneWithIsolationHeaders(cached, true);
  }

  const upstream = await fetch(request);
  if (upstream.status === 206 || upstream.status === 200) {
    const wrapped = cloneWithIsolationHeaders(upstream.clone(), true);
    const hdrs = new Headers(wrapped.headers);
    hdrs.set('Cache-Control', 'public, max-age=86400, immutable');
    const storable = new Response(wrapped.body, {
      status: wrapped.status,
      statusText: wrapped.statusText,
      headers: hdrs,
    });
    await cache.put(cacheKey, storable.clone()).catch(() => {});
    return storable;
  }

  return cloneWithIsolationHeaders(upstream, true);
}

async function handleCacheFirst(request, cacheName, isSameOrigin) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) {
    return cloneWithIsolationHeaders(cached, isSameOrigin);
  }

  const res = await fetch(request);
  if (res.ok && res.status === 200) {
    await cache.put(request, res.clone()).catch(() => {});
  }
  return cloneWithIsolationHeaders(res, isSameOrigin);
}

async function handleNetworkFirst(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const res = await fetch(request);
    if (res.ok && res.status === 200) {
      await cache.put(request, res.clone()).catch(() => {});
    }
    return cloneWithIsolationHeaders(res, true);
  } catch {
    const fallback = (await cache.match(request)) || (await cache.match('/'));
    if (fallback) {
      return cloneWithIsolationHeaders(fallback, true);
    }
    return new Response('Offline — StrataOS shell asset unavailable.', {
      status: 503,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
      },
    });
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Never intercept Admin OAuth / God-Mode APIs or non-GET/HEAD requests
  if (url.origin === self.location.origin && url.pathname.startsWith('/api/admin')) {
    return;
  }
  if (request.method !== 'GET') {
    return;
  }

  // Immutable rootfs chunk & .ext2/.ext2.gz range shield
  if (
    url.origin === self.location.origin &&
    (url.pathname.startsWith('/rootfs/') || url.pathname.startsWith('/api/rootfs/'))
  ) {
    event.respondWith(handleRootfsRequest(request, url));
    return;
  }

  // Lazy-loaded Pyodide & YoWASP Clang CDN assets (preserve cross-origin CORP)
  if (url.hostname === 'cdn.jsdelivr.net') {
    event.respondWith(handleCacheFirst(request, RUNTIME_CDN_CACHE, false));
    return;
  }

  if (url.origin !== self.location.origin) {
    return;
  }

  // Navigation requests: network-first with COOP/COEP header guarantee
  if (request.mode === 'navigate') {
    event.respondWith(handleNetworkFirst(request));
    return;
  }

  // Fingerprinted static assets & WASM blobs: cache-first
  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/kernel/') ||
    url.pathname.endsWith('.wasm') ||
    url.pathname.endsWith('.svg') ||
    url.pathname === '/manifest.webmanifest'
  ) {
    event.respondWith(handleCacheFirst(request, SHELL_CACHE, true));
    return;
  }

  event.respondWith(handleNetworkFirst(request));
});
