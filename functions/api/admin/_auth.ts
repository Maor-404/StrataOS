export interface AdminEnv {
  GITHUB_CLIENT_ID?: string
  GITHUB_CLIENT_SECRET?: string
  OWNER_GITHUB_ID?: string
  ADMIN_JWT_SECRET?: string
  ROOTFS_RELEASE_BASE_URL?: string
}

export interface AdminSessionClaims {
  typ: 'admin_session'
  sub: string
  login: string
  exp: number
}

export interface OAuthStateClaims {
  typ: 'oauth_state'
  nonce: string
  exp: number
}

export type ForcedTier = 'auto' | 'Desktop120Hz' | 'MobileTouch' | 'SchoolSafe'

export interface GodModeConfig {
  forcedTier: ForcedTier
  ramOverrideMiB: number
  rootfsMirrorUrl: string
  forceAlpineFallback: boolean
}

export const DEFAULT_ROOTFS_BASE_URL =
  'https://github.com/Maor-404/StrataOS/releases/download/rootfs-latest'

export const SESSION_COOKIE_NAME = 'strata_admin_session'
export const OAUTH_STATE_COOKIE_NAME = 'strata_oauth_state'
export const GODMODE_CFG_COOKIE_NAME = 'strata_godmode_cfg'

export const SECURITY_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, private',
  'Pragma': 'no-cache',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function base64UrlToBytes(input: string): Uint8Array | null {
  try {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4)
    const binary = atob(padded)
    const out = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i)
    }
    return out
  } catch {
    return null
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  const keyBytes = new TextEncoder().encode(secret)
  return crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  )
}

export async function signJwtToken<T extends object>(payload: T, secret: string): Promise<string> {
  const headerB64 = bytesToBase64Url(
    new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  )
  const payloadB64 = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)))
  const signingInput = `${headerB64}.${payloadB64}`
  const key = await importHmacKey(secret)
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signingInput))
  return `${signingInput}.${bytesToBase64Url(new Uint8Array(sig))}`
}

export async function verifyJwtToken<T extends { exp?: number }>(
  token: string,
  secret: string
): Promise<T | null> {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [headerB64, payloadB64, sigB64] = parts
  const sigBytes = base64UrlToBytes(sigB64)
  if (!sigBytes) return null

  try {
    const key = await importHmacKey(secret)
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes,
      new TextEncoder().encode(`${headerB64}.${payloadB64}`)
    )
    if (!valid) return null

    const payloadBytes = base64UrlToBytes(payloadB64)
    if (!payloadBytes) return null
    const parsed = JSON.parse(new TextDecoder().decode(payloadBytes)) as T
    if (typeof parsed.exp === 'number' && Math.floor(Date.now() / 1000) >= parsed.exp) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

export function parseCookies(request: Request): Record<string, string> {
  const raw = request.headers.get('Cookie') ?? ''
  const out: Record<string, string> = {}
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const k = part.slice(0, eq).trim()
    const v = part.slice(eq + 1).trim()
    if (!k) continue
    try {
      out[k] = decodeURIComponent(v)
    } catch {
      out[k] = v
    }
  }
  return out
}

export function isRequestHttps(url: URL, request: Request): boolean {
  if (url.protocol === 'https:') return true
  const fwd = (request.headers.get('X-Forwarded-Proto') ?? '').toLowerCase()
  if (fwd === 'https') return true
  return !(url.hostname === '127.0.0.1' || url.hostname === 'localhost')
}

export function buildCookieHeader(
  name: string,
  value: string,
  opts: { maxAge: number; path: string; sameSite: 'Strict' | 'Lax'; isHttps: boolean }
): string {
  const segments = [
    `${name}=${encodeURIComponent(value)}`,
    `Max-Age=${Math.floor(opts.maxAge)}`,
    `Path=${opts.path}`,
    `SameSite=${opts.sameSite}`,
    'HttpOnly',
  ]
  if (opts.isHttps) {
    segments.push('Secure')
  }
  return segments.join('; ')
}

export async function requireOwnerSession(
  request: Request,
  env: AdminEnv
): Promise<{ ok: true; claims: AdminSessionClaims } | { ok: false; response: Response }> {
  const secret = env.ADMIN_JWT_SECRET?.trim() ?? ''
  const ownerId = env.OWNER_GITHUB_ID?.trim() ?? ''

  if (secret.length < 16 || !ownerId) {
    return {
      ok: false,
      response: new Response(
        'StrataOS Admin Gate is locked: missing ADMIN_JWT_SECRET or OWNER_GITHUB_ID environment configuration.',
        {
          status: 503,
          headers: {
            ...SECURITY_HEADERS,
            'Content-Type': 'text/plain; charset=utf-8',
          },
        }
      ),
    }
  }

  const cookies = parseCookies(request)
  const token = cookies[SESSION_COOKIE_NAME]
  if (!token) {
    return {
      ok: false,
      response: new Response('401 Unauthorized — Authenticated GitHub owner session required.', {
        status: 401,
        headers: {
          ...SECURITY_HEADERS,
          'Content-Type': 'text/plain; charset=utf-8',
        },
      }),
    }
  }

  const claims = await verifyJwtToken<AdminSessionClaims>(token, secret)
  if (!claims || claims.typ !== 'admin_session') {
    return {
      ok: false,
      response: new Response('401 Unauthorized — Invalid or expired admin session token.', {
        status: 401,
        headers: {
          ...SECURITY_HEADERS,
          'Content-Type': 'text/plain; charset=utf-8',
        },
      }),
    }
  }

  // Strict exact numeric GitHub user ID enforcement
  if (String(claims.sub).trim() !== ownerId) {
    return {
      ok: false,
      response: new Response('403 Forbidden — GitHub ID does not match OWNER_GITHUB_ID.', {
        status: 403,
        headers: {
          ...SECURITY_HEADERS,
          'Content-Type': 'text/plain; charset=utf-8',
        },
      }),
    }
  }

  return { ok: true, claims }
}

export function getDefaultGodModeConfig(env: AdminEnv): GodModeConfig {
  return {
    forcedTier: 'auto',
    ramOverrideMiB: 0,
    rootfsMirrorUrl: env.ROOTFS_RELEASE_BASE_URL?.trim() || DEFAULT_ROOTFS_BASE_URL,
    forceAlpineFallback: false,
  }
}

export function sanitizeGodModeConfig(raw: unknown, env: AdminEnv): GodModeConfig {
  const base = getDefaultGodModeConfig(env)
  if (!raw || typeof raw !== 'object') return base
  const obj = raw as Record<string, unknown>

  let forcedTier: ForcedTier = base.forcedTier
  if (
    obj.forcedTier === 'auto' ||
    obj.forcedTier === 'Desktop120Hz' ||
    obj.forcedTier === 'MobileTouch' ||
    obj.forcedTier === 'SchoolSafe'
  ) {
    forcedTier = obj.forcedTier
  }

  let ramOverrideMiB = 0
  if (typeof obj.ramOverrideMiB === 'number' && Number.isFinite(obj.ramOverrideMiB)) {
    const rounded = Math.round(obj.ramOverrideMiB)
    if (rounded >= 256 && rounded <= 4096) {
      ramOverrideMiB = rounded
    }
  }

  let rootfsMirrorUrl = base.rootfsMirrorUrl
  if (typeof obj.rootfsMirrorUrl === 'string' && obj.rootfsMirrorUrl.trim()) {
    try {
      const parsed = new URL(obj.rootfsMirrorUrl.trim())
      if (parsed.protocol === 'https:') {
        rootfsMirrorUrl = parsed.toString().replace(/\/+$/, '')
      }
    } catch {
      // keep default mirror URL
    }
  }

  const forceAlpineFallback = Boolean(obj.forceAlpineFallback)

  return {
    forcedTier,
    ramOverrideMiB,
    rootfsMirrorUrl,
    forceAlpineFallback,
  }
}

export async function readVerifiedGodModeConfig(
  request: Request,
  env: AdminEnv
): Promise<GodModeConfig> {
  const defaults = getDefaultGodModeConfig(env)
  const secret = env.ADMIN_JWT_SECRET?.trim() ?? ''
  if (secret.length < 16) return defaults

  const auth = await requireOwnerSession(request, env)
  if (!auth.ok) return defaults

  const cookies = parseCookies(request)
  const token = cookies[GODMODE_CFG_COOKIE_NAME]
  if (!token) return defaults

  const parsed = await verifyJwtToken<GodModeConfig & { exp?: number; sub?: string }>(token, secret)
  if (!parsed || String(parsed.sub ?? '') !== String(env.OWNER_GITHUB_ID ?? '').trim()) {
    return defaults
  }
  return sanitizeGodModeConfig(parsed, env)
}
