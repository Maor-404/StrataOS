/**
 * Isolated Lazy-Loaded Pyodide Python 3 Web Worker (`src/runtimes/python.worker.ts`)
 *
 * Lazy-loads Pyodide from jsDelivr (`Cross-Origin-Resource-Policy: cross-origin`,
 * cached by `public/sw.js`) ONLY on the first `.py` execution so initial OS boot stays tiny.
 */

import type { RuntimeWorkerOutbound } from './types'

interface PyodideInstance {
  FS: {
    mkdirTree(path: string): void
    writeFile(path: string, data: string | Uint8Array): void
    readFile(path: string, opts: { encoding: 'utf8' }): string
    readdir(path: string): string[]
    stat(path: string): { mode: number }
    isFile(mode: number): boolean
  }
  setStdout(opts: { batched?: (text: string) => void }): void
  setStderr(opts: { batched?: (text: string) => void }): void
  runPythonAsync(code: string): Promise<unknown>
}

interface PythonRunMessage {
  id: number
  type: 'run'
  code: string
  filename?: string
  files: Record<string, string>
}

const PYODIDE_INDEX_URL = 'https://cdn.jsdelivr.net/pyodide/v0.27.4/full/'
let pyodidePromise: Promise<PyodideInstance> | null = null

async function ensurePyodide(id: number): Promise<PyodideInstance> {
  if (!pyodidePromise) {
    self.postMessage({
      id,
      type: 'status',
      engineLabel: 'Lazy-loading Pyodide Python 3 Wasm (~11 MB, cached offline)...',
    } satisfies RuntimeWorkerOutbound)

    pyodidePromise = (async () => {
      const mod = (await import(
        /* @vite-ignore */ `${PYODIDE_INDEX_URL}pyodide.mjs`
      )) as {
        loadPyodide: (opts: { indexURL: string }) => Promise<PyodideInstance>
      }
      return mod.loadPyodide({ indexURL: PYODIDE_INDEX_URL })
    })()
  }
  return pyodidePromise
}

self.onmessage = async (event: MessageEvent<PythonRunMessage>) => {
  const msg = event.data
  if (!msg || msg.type !== 'run') return

  let stdout = ''
  let stderr = ''
  const post = (payload: RuntimeWorkerOutbound) => self.postMessage(payload)

  try {
    const pyodide = await ensurePyodide(msg.id)

    pyodide.FS.mkdirTree('/home/strata')
    const initialFiles = new Map<string, string>(Object.entries(msg.files || {}))
    for (const [name, content] of initialFiles.entries()) {
      pyodide.FS.writeFile(`/home/strata/${name}`, content)
    }

    pyodide.setStdout({
      batched: (text: string) => {
        const line = `${text}\n`
        stdout += line
        post({ id: msg.id, type: 'stdout', stdout: line })
      },
    })
    pyodide.setStderr({
      batched: (text: string) => {
        const line = `${text}\n`
        stderr += line
        post({ id: msg.id, type: 'stderr', stderr: line })
      },
    })

    await pyodide.runPythonAsync('import os\nos.makedirs("/home/strata", exist_ok=True)\nos.chdir("/home/strata")')
    await pyodide.runPythonAsync(msg.code)

    const updatedFiles: Record<string, string> = {}
    for (const name of pyodide.FS.readdir('/home/strata')) {
      if (name === '.' || name === '..') continue
      const fullPath = `/home/strata/${name}`
      try {
        const st = pyodide.FS.stat(fullPath)
        if (!pyodide.FS.isFile(st.mode)) continue
        const content = pyodide.FS.readFile(fullPath, { encoding: 'utf8' })
        if (initialFiles.get(name) !== content) {
          updatedFiles[name] = content
        }
      } catch {
        // skip binary/non-utf8 files
      }
    }

    post({
      id: msg.id,
      type: 'result',
      ok: true,
      exitCode: 0,
      stdout,
      stderr,
      engineLabel: 'Pyodide Python 3.12 (Wasm)',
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
      engineLabel: 'Pyodide Python 3.12 (Wasm)',
      error: errMsg,
    })
  }
}
