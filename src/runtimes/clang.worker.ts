/**
 * Isolated Lazy-Loaded YoWASP Clang (C / C++ -> wasm32-wasi) Worker (`src/runtimes/clang.worker.ts`)
 *
 * Lazy-loads `@yowasp/clang` from jsDelivr (`Cross-Origin-Resource-Policy: cross-origin`,
 * cached by `public/sw.js`) on the first `.c` / `.cpp` execution — keeping Cloudflare Pages
 * static assets small while delivering full LLVM Clang C/C++ compilation + WASI Preview 1 execution.
 */

import type { RuntimeWorkerOutbound } from './types'

type YowaspTree = { [name: string]: YowaspTree | string | Uint8Array }

interface YowaspClangModule {
  Exit?: new (...args: unknown[]) => Error & { code: number; files?: YowaspTree }
  commands: Record<
    string,
    (
      args?: string[],
      files?: YowaspTree,
      options?: {
        stderr?: ((bytes: Uint8Array | null) => void) | null
        stdout?: ((bytes: Uint8Array | null) => void) | null
      }
    ) => Promise<YowaspTree> | YowaspTree
  >
}

interface ClangRunMessage {
  id: number
  type: 'run'
  language: 'c' | 'cpp'
  code: string
  filename?: string
  files: Record<string, string>
}

const YOWASP_CLANG_URL = 'https://cdn.jsdelivr.net/npm/@yowasp/clang@latest/gen/bundle.js'
let clangPromise: Promise<YowaspClangModule> | null = null

async function ensureClang(id: number): Promise<YowaspClangModule> {
  if (!clangPromise) {
    self.postMessage({
      id,
      type: 'status',
      engineLabel: 'Lazy-loading YoWASP Clang/LLVM Wasm compiler (cached offline)...',
    } satisfies RuntimeWorkerOutbound)

    clangPromise = import(/* @vite-ignore */ YOWASP_CLANG_URL) as Promise<YowaspClangModule>
  }
  return clangPromise
}

class WasiExitError extends Error {
  public readonly exitCode: number
  constructor(code: number) {
    super(`WASI proc_exit(${code})`)
    this.exitCode = code
  }
}

function executeWasiPreview1(
  wasmBytes: Uint8Array,
  vfs: Map<string, Uint8Array>,
  modifiedPaths: Set<string>,
  onStdout: (chunk: string) => void,
  onStderr: (chunk: string) => void
): Promise<number> {
  return (async () => {
    const encoder = new TextEncoder()
    const decoder = new TextDecoder()

    const preopenDir = '/home/strata'
    const openFds = new Map<
      number,
      {
        path: string
        isDir: boolean
        cursor: number
        data: Uint8Array
        writable: boolean
      }
    >()
    openFds.set(3, {
      path: preopenDir,
      isDir: true,
      cursor: 0,
      data: new Uint8Array(0),
      writable: false,
    })
    let nextFd = 4

    let instanceMemory: WebAssembly.Memory | null = null
    const memView = () => {
      if (!instanceMemory) throw new Error('WASI memory not initialized')
      return new DataView(instanceMemory.buffer)
    }
    const memU8 = () => {
      if (!instanceMemory) throw new Error('WASI memory not initialized')
      return new Uint8Array(instanceMemory.buffer)
    }

    const resolveGuestPath = (raw: string): string => {
      const cleaned = raw.replace(/^\/+/, '')
      if (cleaned.startsWith('home/strata/')) {
        return `/${cleaned}`
      }
      if (cleaned === 'home/strata') {
        return '/home/strata'
      }
      return `/home/strata/${cleaned}`
    }

    const wasiImports: Record<string, (...args: number[]) => number> = {
      args_sizes_get: (argcPtr: number, argvBufSizePtr: number) => {
        const dv = memView()
        dv.setUint32(argcPtr, 1, true)
        dv.setUint32(argvBufSizePtr, 10, true)
        return 0
      },
      args_get: (argvPtr: number, argvBufPtr: number) => {
        const dv = memView()
        const u8 = memU8()
        dv.setUint32(argvPtr, argvBufPtr, true)
        u8.set(encoder.encode('program\0'), argvBufPtr)
        return 0
      },
      environ_sizes_get: (countPtr: number, bufSizePtr: number) => {
        const dv = memView()
        const envBytes = encoder.encode('HOME=/home/strata\0')
        dv.setUint32(countPtr, 1, true)
        dv.setUint32(bufSizePtr, envBytes.byteLength, true)
        return 0
      },
      environ_get: (environPtr: number, environBufPtr: number) => {
        const dv = memView()
        const u8 = memU8()
        const envBytes = encoder.encode('HOME=/home/strata\0')
        dv.setUint32(environPtr, environBufPtr, true)
        u8.set(envBytes, environBufPtr)
        return 0
      },
      clock_time_get: (_clockId: number, _precision: number, timePtr: number) => {
        const dv = memView()
        const ns = BigInt(Math.round(Date.now() * 1_000_000))
        dv.setBigUint64(timePtr, ns, true)
        return 0
      },
      random_get: (bufPtr: number, bufLen: number) => {
        const u8 = memU8()
        crypto.getRandomValues(u8.subarray(bufPtr, bufPtr + bufLen))
        return 0
      },
      fd_prestat_get: (fd: number, bufPtr: number) => {
        const entry = openFds.get(fd)
        if (!entry || !entry.isDir) return 8 // EBADF
        const dv = memView()
        const nameBytes = encoder.encode(entry.path)
        dv.setUint8(bufPtr, 0) // __WASI_PREOPENTYPE_DIR
        dv.setUint32(bufPtr + 4, nameBytes.byteLength, true)
        return 0
      },
      fd_prestat_dir_name: (fd: number, pathPtr: number, pathLen: number) => {
        const entry = openFds.get(fd)
        if (!entry || !entry.isDir) return 8
        const u8 = memU8()
        const nameBytes = encoder.encode(entry.path)
        u8.set(nameBytes.subarray(0, pathLen), pathPtr)
        return 0
      },
      fd_fdstat_get: (fd: number, statPtr: number) => {
        const dv = memView()
        const entry = openFds.get(fd)
        if (fd <= 2) {
          dv.setUint8(statPtr, 2) // CHARACTER_DEVICE
          dv.setUint16(statPtr + 2, 0, true)
          dv.setBigUint64(statPtr + 8, BigInt(0xffffffff), true)
          dv.setBigUint64(statPtr + 16, BigInt(0), true)
          return 0
        }
        if (!entry) return 8
        dv.setUint8(statPtr, entry.isDir ? 3 : 4)
        dv.setUint16(statPtr + 2, 0, true)
        dv.setBigUint64(statPtr + 8, BigInt(0xffffffff), true)
        dv.setBigUint64(statPtr + 16, BigInt(0xffffffff), true)
        return 0
      },
      fd_fdstat_set_flags: () => 0,
      fd_seek: (fd: number, offsetLo: number, offsetHi: number, whence: number, newOffsetPtr: number) => {
        const entry = openFds.get(fd)
        if (!entry) return 8
        const off = Number(BigInt(offsetLo >>> 0) | (BigInt(offsetHi | 0) << 32n))
        let next = entry.cursor
        if (whence === 0) next = off
        else if (whence === 1) next = entry.cursor + off
        else if (whence === 2) next = entry.data.byteLength + off
        entry.cursor = Math.max(0, next)
        memView().setBigUint64(newOffsetPtr, BigInt(entry.cursor), true)
        return 0
      },
      fd_tell: (fd: number, offsetPtr: number) => {
        const entry = openFds.get(fd)
        if (!entry) return 8
        memView().setBigUint64(offsetPtr, BigInt(entry.cursor), true)
        return 0
      },
      fd_write: (fd: number, iovsPtr: number, iovsLen: number, nwrittenPtr: number) => {
        const dv = memView()
        const u8 = memU8()
        let total = 0
        const chunks: Uint8Array[] = []
        for (let i = 0; i < iovsLen; i++) {
          const ptr = dv.getUint32(iovsPtr + i * 8, true)
          const len = dv.getUint32(iovsPtr + i * 8 + 4, true)
          if (len > 0) {
            chunks.push(u8.slice(ptr, ptr + len))
            total += len
          }
        }
        const merged = new Uint8Array(total)
        let off = 0
        for (const c of chunks) {
          merged.set(c, off)
          off += c.byteLength
        }

        if (fd === 1) {
          onStdout(decoder.decode(merged))
        } else if (fd === 2) {
          onStderr(decoder.decode(merged))
        } else {
          const entry = openFds.get(fd)
          if (!entry || !entry.writable) return 8
          const nextSize = Math.max(entry.data.byteLength, entry.cursor + merged.byteLength)
          if (nextSize > entry.data.byteLength) {
            const grown = new Uint8Array(nextSize)
            grown.set(entry.data)
            entry.data = grown
          }
          entry.data.set(merged, entry.cursor)
          entry.cursor += merged.byteLength
          vfs.set(entry.path, entry.data)
          modifiedPaths.add(entry.path)
        }
        dv.setUint32(nwrittenPtr, total, true)
        return 0
      },
      fd_read: (fd: number, iovsPtr: number, iovsLen: number, nreadPtr: number) => {
        const entry = openFds.get(fd)
        const dv = memView()
        const u8 = memU8()
        if (!entry) {
          dv.setUint32(nreadPtr, 0, true)
          return fd <= 2 ? 0 : 8
        }
        let totalRead = 0
        for (let i = 0; i < iovsLen; i++) {
          const ptr = dv.getUint32(iovsPtr + i * 8, true)
          const len = dv.getUint32(iovsPtr + i * 8 + 4, true)
          const avail = Math.max(0, entry.data.byteLength - entry.cursor)
          const copyLen = Math.min(len, avail)
          if (copyLen > 0) {
            u8.set(entry.data.subarray(entry.cursor, entry.cursor + copyLen), ptr)
            entry.cursor += copyLen
            totalRead += copyLen
          }
        }
        dv.setUint32(nreadPtr, totalRead, true)
        return 0
      },
      fd_close: (fd: number) => {
        if (fd > 3) openFds.delete(fd)
        return 0
      },
      path_open: (
        dirFd: number,
        _dirflags: number,
        pathPtr: number,
        pathLen: number,
        oflags: number,
        _rightsBaseLo: number,
        _rightsBaseHi: number,
        _rightsInhLo: number,
        _rightsInhHi: number,
        fdflags: number,
        openedFdPtr: number
      ) => {
        const baseEntry = openFds.get(dirFd)
        if (!baseEntry || !baseEntry.isDir) return 8
        const rel = decoder.decode(memU8().subarray(pathPtr, pathPtr + pathLen))
        const fullPath = resolveGuestPath(rel)
        const creat = (oflags & 1) !== 0
        const trunc = (oflags & 8) !== 0
        const append = (fdflags & 1) !== 0

        let existing = vfs.get(fullPath)
        if (!existing && !creat) return 44 // ENOENT
        if (!existing || trunc) {
          existing = new Uint8Array(0)
          vfs.set(fullPath, existing)
          modifiedPaths.add(fullPath)
        }
        const fd = nextFd++
        openFds.set(fd, {
          path: fullPath,
          isDir: false,
          cursor: append ? existing.byteLength : 0,
          data: existing,
          writable: true,
        })
        memView().setUint32(openedFdPtr, fd, true)
        return 0
      },
      path_filestat_get: (dirFd: number, _flags: number, pathPtr: number, pathLen: number, bufPtr: number) => {
        const baseEntry = openFds.get(dirFd)
        if (!baseEntry) return 8
        const rel = decoder.decode(memU8().subarray(pathPtr, pathPtr + pathLen))
        const fullPath = resolveGuestPath(rel)
        const existing = vfs.get(fullPath)
        if (!existing) return 44
        const dv = memView()
        dv.setUint8(bufPtr + 16, 4) // REGULAR_FILE
        dv.setBigUint64(bufPtr + 32, BigInt(existing.byteLength), true)
        return 0
      },
      fd_filestat_get: (fd: number, bufPtr: number) => {
        const entry = openFds.get(fd)
        if (!entry) return 8
        const dv = memView()
        dv.setUint8(bufPtr + 16, entry.isDir ? 3 : 4)
        dv.setBigUint64(bufPtr + 32, BigInt(entry.data.byteLength), true)
        return 0
      },
      proc_exit: (code: number) => {
        throw new WasiExitError(code | 0)
      },
      sched_yield: () => 0,
    }

    const copied = new Uint8Array(wasmBytes)
    const module = await WebAssembly.compile(copied.buffer)
    const instance = await WebAssembly.instantiate(module, {
      wasi_snapshot_preview1: wasiImports as unknown as WebAssembly.ModuleImports,
    })
    instanceMemory = (instance.exports.memory as WebAssembly.Memory) ?? null
    const startFn = instance.exports._start as (() => void) | undefined
    if (typeof startFn !== 'function') {
      throw new Error('Compiled binary missing WASI _start entry point')
    }
    try {
      startFn()
      return 0
    } catch (err) {
      if (err instanceof WasiExitError) {
        return err.exitCode
      }
      throw err
    }
  })()
}

self.onmessage = async (event: MessageEvent<ClangRunMessage>) => {
  const msg = event.data
  if (!msg || msg.type !== 'run') return

  let stdout = ''
  let stderr = ''
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  const post = (payload: RuntimeWorkerOutbound) => self.postMessage(payload)

  try {
    const clangMod = await ensureClang(msg.id)
    const isCpp = msg.language === 'cpp'
    const sourceFile = isCpp ? 'main.cpp' : 'main.c'
    const compilerTool = isCpp ? 'clang++' : 'clang'

    const inputTree: YowaspTree = {
      [sourceFile]: msg.code,
    }
    const homeTree: YowaspTree = {}
    for (const [k, v] of Object.entries(msg.files || {})) {
      inputTree[k] = v
      homeTree[k] = v
    }
    inputTree.home = { strata: homeTree }

    const compileArgs = isCpp
      ? [sourceFile, '--target=wasm32-wasi', '-O2', '-fno-exceptions', '-o', 'out.wasm']
      : [sourceFile, '--target=wasm32-wasi', '-O2', '-o', 'out.wasm']

    post({ id: msg.id, type: 'status', engineLabel: `Compiling ${sourceFile} via YoWASP ${compilerTool}...` })

    let compileOut: YowaspTree | undefined
    try {
      compileOut = await clangMod.commands[compilerTool](compileArgs, inputTree, {
        stderr: (chunk) => {
          if (chunk) {
            const text = decoder.decode(chunk)
            stderr += text
            post({ id: msg.id, type: 'stderr', stderr: text })
          }
        },
        stdout: (chunk) => {
          if (chunk) {
            const text = decoder.decode(chunk)
            stdout += text
            post({ id: msg.id, type: 'stdout', stdout: text })
          }
        },
      })
    } catch (err) {
      const code =
        typeof (err as { code?: number }).code === 'number'
          ? (err as { code: number }).code
          : 1
      post({
        id: msg.id,
        type: 'result',
        ok: false,
        exitCode: code,
        stdout,
        stderr: stderr || (err instanceof Error ? err.message : String(err)),
        engineLabel: `YoWASP Clang (${compilerTool})`,
      })
      return
    }

    const wasmOut = compileOut?.['out.wasm']
    if (!(wasmOut instanceof Uint8Array)) {
      const errMsg = 'Clang finished without producing out.wasm'
      stderr += `${errMsg}\n`
      post({
        id: msg.id,
        type: 'result',
        ok: false,
        exitCode: 1,
        stdout,
        stderr,
        engineLabel: `YoWASP Clang (${compilerTool})`,
      })
      return
    }

    const vfs = new Map<string, Uint8Array>()
    for (const [k, v] of Object.entries(msg.files || {})) {
      vfs.set(`/home/strata/${k}`, encoder.encode(v))
    }
    const modifiedPaths = new Set<string>()

    post({ id: msg.id, type: 'status', engineLabel: 'Running compiled wasm32-wasi binary...' })

    const exitCode = await executeWasiPreview1(
      wasmOut,
      vfs,
      modifiedPaths,
      (chunk) => {
        stdout += chunk
        post({ id: msg.id, type: 'stdout', stdout: chunk })
      },
      (chunk) => {
        stderr += chunk
        post({ id: msg.id, type: 'stderr', stderr: chunk })
      }
    )

    const updatedFiles: Record<string, string> = {}
    for (const fullPath of modifiedPaths) {
      const bytes = vfs.get(fullPath)
      if (!bytes) continue
      const rel = fullPath.replace(/^\/+home\/strata\/+/, '')
      if (rel && !rel.includes('/')) {
        updatedFiles[rel] = decoder.decode(bytes)
      }
    }

    post({
      id: msg.id,
      type: 'result',
      ok: exitCode === 0,
      exitCode,
      stdout,
      stderr,
      engineLabel: `YoWASP ${compilerTool} + WASI`,
      updatedFiles,
    })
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
      engineLabel: 'YoWASP Clang (WASI)',
      error: errMsg,
    })
  }
}
