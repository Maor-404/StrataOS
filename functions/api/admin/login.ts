import {
  buildCookieHeader,
  isRequestHttps,
  OAUTH_STATE_COOKIE_NAME,
  SECURITY_HEADERS,
  signJwtToken,
  type AdminEnv,
  type OAuthStateClaims,
} from './_auth.ts'

interface AdminContext {
  request: Request
  env: AdminEnv
}

function randomHexNonce(bytesLen = 24): string {
  const bytes = new Uint8Array(bytesLen)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function onRequest(context: AdminContext): Promise<Response> {
  const { request, env } = context
  const clientId = env.GITHUB_CLIENT_ID?.trim() ?? ''
  const ownerId = env.OWNER_GITHUB_ID?.trim() ?? ''
  const secret = env.ADMIN_JWT_SECRET?.trim() ?? ''

  if (!clientId || !ownerId || secret.length < 16) {
    return new Response(
      'StrataOS Admin OAuth is disabled: set GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, OWNER_GITHUB_ID, and ADMIN_JWT_SECRET (16+ chars) in Cloudflare Pages environment variables.',
      {
        status: 503,
        headers: {
          ...SECURITY_HEADERS,
          'Content-Type': 'text/plain; charset=utf-8',
        },
      }
    )
  }

  const url = new URL(request.url)
  const nonce = randomHexNonce(24)
  const exp = Math.floor(Date.now() / 1000) + 600
  const stateToken = await signJwtToken<OAuthStateClaims>(
    { typ: 'oauth_state', nonce, exp },
    secret
  )

  const redirectUri = `${url.origin}/api/admin/callback`
  const authorizeUrl = new URL('https://github.com/login/oauth/authorize')
  authorizeUrl.searchParams.set('client_id', clientId)
  authorizeUrl.searchParams.set('redirect_uri', redirectUri)
  authorizeUrl.searchParams.set('scope', 'read:user')
  authorizeUrl.searchParams.set('state', nonce)

  const headers = new Headers({
    ...SECURITY_HEADERS,
    Location: authorizeUrl.toString(),
  })
  headers.append(
    'Set-Cookie',
    buildCookieHeader(OAUTH_STATE_COOKIE_NAME, stateToken, {
      maxAge: 600,
      path: '/api/admin/callback',
      sameSite: 'Lax',
      isHttps: isRequestHttps(url, request),
    })
  )

  return new Response(null, { status: 302, headers })
}
