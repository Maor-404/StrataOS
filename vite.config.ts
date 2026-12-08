import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Plugin } from 'vite'
import { defineConfig } from 'vite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const crossOriginIsolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
}

interface PagesFunctionModule {
  onRequest: (context: {
    request: Request
    env: Record<string, string | undefined>
    params: { path?: string | string[] }
  }) => Promise<Response>
}

const fnModuleCache = new Map<string, PagesFunctionModule>()

async function loadPagesFunction(relPath: string): Promise<PagesFunctionModule> {
  const cached = fnModuleCache.get(relPath)
  if (cached) return cached
  const absUrl = pathToFileURL(path.resolve(__dirname, relPath)).href
  const mod = (await import(/* @vite-ignore */ absUrl)) as PagesFunctionModule
  fnModuleCache.set(relPath, mod)
  return mod
}

async function readIncomingBody(req: IncomingMessage): Promise<Uint8Array | undefined> {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return undefined
  }
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return chunks.length > 0 ? Buffer.concat(chunks) : undefined
}

async function nodeReqToFetchRequest(req: IncomingMessage): Promise<Request> {
  const host = req.headers.host || '127.0.0.1:4173'
  const url = `http://${host}${req.url || '/'}`
  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      for (const v of value) headers.append(key, v)
    } else if (typeof value === 'string') {
      headers.set(key, value)
    }
  }
  const bodyBytes = await readIncomingBody(req)
  const body = bodyBytes ? new Uint8Array(bodyBytes) : undefined
  return new Request(url, {
    method: req.method || 'GET',
    headers,
    body,
  })
}

async function sendFetchResponseToNode(res: ServerResponse, webRes: Response): Promise<void> {
  res.statusCode = webRes.status

  const getSetCookie = (
    webRes.headers as Headers & { getSetCookie?: () => string[] }
  ).getSetCookie
  const setCookies = typeof getSetCookie === 'function' ? getSetCookie.call(webRes.headers) : []

  webRes.headers.forEach((value, key) => {
    if (key.toLowerCase() === 'set-cookie') return
    res.setHeader(key, value)
  })
  if (setCookies.length > 0) {
    res.setHeader('set-cookie', setCookies)
  }

  if (!webRes.body) {
    res.end()
    return
  }

  const nodeStream = Readable.fromWeb(webRes.body as Parameters<typeof Readable.fromWeb>[0])
  nodeStream.pipe(res)
}

function createPagesFunctionsMiddleware() {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const rawUrl = req.url ?? '/'
    const pathname = rawUrl.split('?')[0] ?? '/'

    try {
      let fnRelPath: string | null = null
      let params: { path?: string | string[] } = {}

      if (pathname.startsWith('/rootfs/')) {
        fnRelPath = 'functions/rootfs/[[path]].ts'
        params = { path: decodeURIComponent(pathname.slice('/rootfs/'.length)) }
      } else if (pathname.startsWith('/api/rootfs/')) {
        fnRelPath = 'functions/rootfs/[[path]].ts'
        params = { path: decodeURIComponent(pathname.slice('/api/rootfs/'.length)) }
      } else if (pathname === '/api/admin/login') {
        fnRelPath = 'functions/api/admin/login.ts'
      } else if (pathname === '/api/admin/callback') {
        fnRelPath = 'functions/api/admin/callback.ts'
      } else if (pathname === '/api/admin/panel') {
        fnRelPath = 'functions/api/admin/panel.ts'
      } else if (pathname === '/api/admin/config') {
        fnRelPath = 'functions/api/admin/config.ts'
      }

      if (!fnRelPath) {
        next()
        return
      }

      const fnMod = await loadPagesFunction(fnRelPath)
      const webReq = await nodeReqToFetchRequest(req)
      const webRes = await fnMod.onRequest({
        request: webReq,
        env: process.env,
        params,
      })
      await sendFetchResponseToNode(res, webRes)
    } catch (err) {
      res.statusCode = 500
      res.end(err instanceof Error ? err.message : 'Pages function error')
    }
  }
}

function pagesFunctionsPlugin(): Plugin {
  const middleware = createPagesFunctionsMiddleware()
  return {
    name: 'strataos-pages-functions-proxy',
    configureServer(server) {
      server.middlewares.use(middleware)
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware)
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), pagesFunctionsPlugin()],
  server: {
    headers: crossOriginIsolationHeaders,
  },
  preview: {
    headers: crossOriginIsolationHeaders,
  },
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    exclude: ['unkernel', '@leaningtech/cheerpx'],
  },
  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('@xterm')) {
            return 'vendor-terminal'
          }
          if (id.includes('@codemirror') || id.includes('/codemirror/') || id.includes('@lezer')) {
            return 'vendor-codemirror'
          }
          if (
            id.includes('node_modules/react') ||
            id.includes('node_modules/lucide-react') ||
            id.includes('node_modules/zustand') ||
            id.includes('node_modules/immer') ||
            id.includes('node_modules/@tanstack/react-virtual')
          ) {
            return 'vendor-ui'
          }
          return undefined
        },
      },
    },
  },
})
