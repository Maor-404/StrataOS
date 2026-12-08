import {
  buildCookieHeader,
  isRequestHttps,
  OAUTH_STATE_COOKIE_NAME,
  parseCookies,
  SECURITY_HEADERS,
  SESSION_COOKIE_NAME,
  signJwtToken,
  verifyJwtToken,
  type AdminEnv,
  type AdminSessionClaims,
  type OAuthStateClaims,
} from './_auth.ts'

interface AdminContext {
  request: Request
  env: AdminEnv
}

export async function onRequest(context: AdminContext): Promise<Response> {
  const { request, env } = context
  const clientId = env.GITHUB_CLIENT_ID?.trim() ?? ''
  const clientSecret = env.GITHUB_CLIENT_SECRET?.trim() ?? ''
  const ownerId = env.OWNER_GITHUB_ID?.trim() ?? ''
  const jwtSecret = env.ADMIN_JWT_SECRET?.trim() ?? ''

  if (!clientId || !clientSecret || !ownerId || jwtSecret.length < 16) {
    return new Response('Admin OAuth server secrets not configured.', {
      status: 503,
      headers: {
        ...SECURITY_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
      },
    })
  }

  const url = new URL(request.url)
  const code = url.searchParams.get('code')?.trim() ?? ''
  const stateParam = url.searchParams.get('state')?.trim() ?? ''
  if (!code || !stateParam) {
    return new Response('403 Forbidden — Missing OAuth code or CSRF state.', {
      status: 403,
      headers: {
        ...SECURITY_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
      },
    })
  }

  const cookies = parseCookies(request)
  const stateCookie = cookies[OAUTH_STATE_COOKIE_NAME]
  const verifiedState = stateCookie
    ? await verifyJwtToken<OAuthStateClaims>(stateCookie, jwtSecret)
    : null

  if (!verifiedState || verifiedState.typ !== 'oauth_state' || verifiedState.nonce !== stateParam) {
    return new Response('403 Forbidden — Invalid or expired OAuth CSRF state cookie.', {
      status: 403,
      headers: {
        ...SECURITY_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
      },
    })
  }

  // Exchange authorization code with GitHub OAuth
  let accessToken = ''
  try {
    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': 'StrataOS-Admin-OAuth/1.0',
      },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: `${url.origin}/api/admin/callback`,
      }),
    })
    if (!tokenRes.ok) {
      return new Response(`403 Forbidden — GitHub token exchange failed (${tokenRes.status}).`, {
        status: 403,
        headers: {
          ...SECURITY_HEADERS,
          'Content-Type': 'text/plain; charset=utf-8',
        },
      })
    }
    const tokenJson = (await tokenRes.json()) as { access_token?: string }
    accessToken = tokenJson.access_token ?? ''
  } catch {
    return new Response('502 Bad Gateway — Unable to reach GitHub OAuth endpoint.', {
      status: 502,
      headers: {
        ...SECURITY_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
      },
    })
  }

  if (!accessToken) {
    return new Response('403 Forbidden — GitHub returned empty access token.', {
      status: 403,
      headers: {
        ...SECURITY_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
      },
    })
  }

  // Fetch authenticated GitHub profile & enforce exact numeric OWNER_GITHUB_ID check
  let ghUser: { id?: number | string; login?: string } | null = null
  try {
    const userRes = await fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'StrataOS-Admin-OAuth/1.0',
      },
    })
    if (!userRes.ok) {
      return new Response(`403 Forbidden — GitHub user lookup failed (${userRes.status}).`, {
        status: 403,
        headers: {
          ...SECURITY_HEADERS,
          'Content-Type': 'text/plain; charset=utf-8',
        },
      })
    }
    ghUser = (await userRes.json()) as { id?: number | string; login?: string }
  } catch {
    return new Response('502 Bad Gateway — Unable to fetch GitHub user profile.', {
      status: 502,
      headers: {
        ...SECURITY_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
      },
    })
  }

  if (!ghUser || ghUser.id === undefined || String(ghUser.id).trim() !== ownerId) {
    return new Response(
      '403 Forbidden — GitHub account is not authorized for StrataOS Owner access.',
      {
        status: 403,
        headers: {
          ...SECURITY_HEADERS,
          'Content-Type': 'text/plain; charset=utf-8',
        },
      }
    )
  }

  const nowSec = Math.floor(Date.now() / 1000)
  const sessionToken = await signJwtToken<AdminSessionClaims>(
    {
      typ: 'admin_session',
      sub: String(ghUser.id).trim(),
      login: String(ghUser.login ?? 'owner'),
      exp: nowSec + 28800,
    },
    jwtSecret
  )

  const https = isRequestHttps(url, request)
  const headers = new Headers({
    ...SECURITY_HEADERS,
    Location: '/api/admin/panel',
  })
  headers.append(
    'Set-Cookie',
    buildCookieHeader(SESSION_COOKIE_NAME, sessionToken, {
      maxAge: 28800,
      path: '/',
      sameSite: 'Strict',
      isHttps: https,
    })
  )
  headers.append(
    'Set-Cookie',
    buildCookieHeader(OAUTH_STATE_COOKIE_NAME, '', {
      maxAge: 0,
      path: '/api/admin/callback',
      sameSite: 'Lax',
      isHttps: https,
    })
  )

  return new Response(null, { status: 302, headers })
}
