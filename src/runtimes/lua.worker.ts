/**
 * Isolated Wasmoon Lua 5.4 Web Worker (`src/runtimes/lua.worker.ts`)
 *
 * Lazy-loads the lightweight Wasmoon (~130 KB gzipped) Lua 5.4 Wasm engine on first run,
 * mounts shared `/home/strata` files, executes Lua code cleanly off the main thread,
 * and returns any updated `/home/strata` files for persistence.
 */

import { LuaFactory } from 'wasmoon'
import luaWasmUrl from 'wasmoon/dist/glue.wasm?url'
import type { RuntimeWorkerOutbound } from './types'

interface LuaRunMessage {
  id: number
  type: 'run'
  code: string
  filename?: string
  files: Record<string, string>
}

let cachedFactory: LuaFactory | null = null

async function getFactory(): Promise<LuaFactory> {
  if (!cachedFactory) {
    cachedFactory = new LuaFactory(luaWasmUrl)
  }
  return cachedFactory
}

self.onmessage = async (event: MessageEvent<LuaRunMessage>) => {
  const msg = event.data
  if (!msg || msg.type !== 'run') return

  let stdout = ''
  let stderr = ''
  const vfs = new Map<string, string>(Object.entries(msg.files || {}))
  const modified = new Map<string, string>()

  const post = (payload: RuntimeWorkerOutbound) => self.postMessage(payload)

  try {
    post({ id: msg.id, type: 'status', engineLabel: 'Initializing Wasmoon Lua 5.4 (Wasm)...' })
    const factory = await getFactory()

    for (const [name, content] of vfs.entries()) {
      await factory.mountFile(`/home/strata/${name}`, content)
    }

    const lua = await factory.createEngine({
      injectObjects: true,
      enableProxy: false,
    })

    try {
      lua.global.set('print', (...args: unknown[]) => {
        const line = `${args.map((a) => String(a)).join('\t')}\n`
        stdout += line
        post({ id: msg.id, type: 'stdout', stdout: line })
      })

      lua.global.set('strata', {
        env: 'StrataOS Lua 5.4 (Wasmoon Wasm)',
        homeDir: '/home/strata',
        readFile: (name: string) => {
          const clean = name.replace(/^\/+home\/strata\/+/, '').replace(/^\/+/, '')
          return vfs.get(clean) ?? null
        },
        writeFile: (name: string, content: string) => {
          const clean = name.replace(/^\/+home\/strata\/+/, '').replace(/^\/+/, '')
          if (!clean || clean.includes('..') || clean.includes('/')) return false
          vfs.set(clean, String(content))
          modified.set(clean, String(content))
          return true
        },
        listFiles: () => Array.from(vfs.keys()),
      })

      await lua.doString(`
        if io and type(io.write) == 'function' then
          local _orig_write = io.write
          io.write = function(...)
            local parts = {...}
            local buf = ""
            for i = 1, #parts do buf = buf .. tostring(parts[i]) end
            if strata and strata._rawWrite then
              strata._rawWrite(buf)
            else
              print(buf)
            end
            return true
          end
        end
      `)

      const strataObj = lua.global.get('strata') as Record<string, unknown>
      if (strataObj) {
        lua.global.set('strata', {
          ...strataObj,
          _rawWrite: (chunk: string) => {
            stdout += chunk
            post({ id: msg.id, type: 'stdout', stdout: chunk })
          },
        })
      }

      await lua.doString(msg.code)

      const updatedFiles: Record<string, string> = {}
      for (const [k, v] of modified.entries()) {
        updatedFiles[k] = v
      }

      post({
        id: msg.id,
        type: 'result',
        ok: true,
        exitCode: 0,
        stdout,
        stderr,
        engineLabel: 'Wasmoon Lua 5.4 (Wasm)',
        updatedFiles,
      })
    } finally {
      lua.global.close()
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err)
    stderr += `${errMsg}\n`
    post({
      id: msg.id,
      type: 'result',
      ok: false,
      exitCode: 1,
      stdout,
      stderr,
      engineLabel: 'Wasmoon Lua 5.4 (Wasm)',
      error: errMsg,
    })
  }
}
