import {
  buildCookieHeader,
  GODMODE_CFG_COOKIE_NAME,
  isRequestHttps,
  readVerifiedGodModeConfig,
  requireOwnerSession,
  sanitizeGodModeConfig,
  SECURITY_HEADERS,
  SESSION_COOKIE_NAME,
  signJwtToken,
  type AdminEnv,
} from './_auth.ts'

interface AdminContext {
  request: Request
  env: AdminEnv
}

export async function onRequest(context: AdminContext): Promise<Response> {
  const { request, env } = context
  const auth = await requireOwnerSession(request, env)
  if (!auth.ok) {
    return auth.response
  }

  const url = new URL(request.url)
  const https = isRequestHttps(url, request)

  if (request.method === 'GET') {
    const config = await readVerifiedGodModeConfig(request, env)
    return new Response(
      JSON.stringify({
        ok: true,
        owner: {
          id: auth.claims.sub,
          login: auth.claims.login,
        },
        config,
      }),
      {
        status: 200,
        headers: {
          ...SECURITY_HEADERS,
          'Content-Type': 'application/json; charset=utf-8',
        },
      }
    )
  }

  if (request.method === 'POST') {
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return new Response(JSON.stringify({ error: 'Invalid JSON payload' }), {
        status: 400,
        headers: {
          ...SECURITY_HEADERS,
          'Content-Type': 'application/json; charset=utf-8',
        },
      })
    }

    const config = sanitizeGodModeConfig(body, env)
    const secret = env.ADMIN_JWT_SECRET?.trim() ?? ''
    const signedCfg = await signJwtToken(
      {
        ...config,
        sub: auth.claims.sub,
        exp: Math.floor(Date.now() / 1000) + 86400,
      },
      secret
    )

    const headers = new Headers({
      ...SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
    })
    headers.append(
      'Set-Cookie',
      buildCookieHeader(GODMODE_CFG_COOKIE_NAME, signedCfg, {
        maxAge: 86400,
        path: '/',
        sameSite: 'Strict',
        isHttps: https,
      })
    )

    return new Response(
      JSON.stringify({
        ok: true,
        owner: {
          id: auth.claims.sub,
          login: auth.claims.login,
        },
        config,
      }),
      { status: 200, headers }
    )
  }

  if (request.method === 'DELETE') {
    const headers = new Headers({
      ...SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
    })
    headers.append(
      'Set-Cookie',
      buildCookieHeader(SESSION_COOKIE_NAME, '', {
        maxAge: 0,
        path: '/',
        sameSite: 'Strict',
        isHttps: https,
      })
    )
    headers.append(
      'Set-Cookie',
      buildCookieHeader(GODMODE_CFG_COOKIE_NAME, '', {
        maxAge: 0,
        path: '/',
        sameSite: 'Strict',
        isHttps: https,
      })
    )
    return new Response(JSON.stringify({ ok: true, signedOut: true }), { status: 200, headers })
  }

  return new Response('Method Not Allowed', {
    status: 405,
    headers: {
      ...SECURITY_HEADERS,
      Allow: 'GET, POST, DELETE',
    },
  })
}
