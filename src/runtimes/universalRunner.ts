/**
 * Universal Zero-Backend Wasm Language Runner (`src/runtimes/universalRunner.ts`)
 *
 * Executes Python 3 (Pyodide), C/C++ (YoWASP Clang + WASI), and Lua 5.4 (Wasmoon)
 * inside dedicated, lazy-loaded Web Workers sharing `/home/strata` over OPFS.
 * Enforces a hard 10-second infinite-loop kill switch (`worker.terminate()`).
 */

import { readSharedHomeSnapshot, writeSharedHomeFiles } from './opfsHomeBridge'
import type {
  RuntimeExecRequest,
  RuntimeExecResult,
  RuntimeLanguage,
  RuntimeWorkerOutbound,
} from './types'

type WorkerSlotKey = 'python' | 'clang' | 'lua'

const DEFAULT_WATCHDOG_MS = 10_000

function getWorkerKey(lang: RuntimeLanguage): WorkerSlotKey {
  if (lang === 'python') return 'python'
  if (lang === 'lua') return 'lua'
  return 'clang'
}

class UniversalLanguageRunner {
  private workers = new Map<WorkerSlotKey, Worker>()
  private nextRunId = 1
  private activeAbort: (() => void) | null = null

  private createWorkerForKey(key: WorkerSlotKey): Worker {
    if (key === 'lua') {
      return new Worker(new URL('./lua.worker.ts', import.meta.url), {
        type: 'module',
        name: 'strata-runtime-lua',
      })
    }
    if (key === 'python') {
      return new Worker(new URL('./python.worker.ts', import.meta.url), {
        type: 'module',
        name: 'strata-runtime-python',
      })
    }
    return new Worker(new URL('./clang.worker.ts', import.meta.url), {
      type: 'module',
      name: 'strata-runtime-clang',
    })
  }

  private getOrCreateWorker(key: WorkerSlotKey): Worker {
    const existing = this.workers.get(key)
    if (existing) return existing
    const worker = this.createWorkerForKey(key)
    this.workers.set(key, worker)
    return worker
  }

  public terminateWorker(key: WorkerSlotKey): void {
    const existing = this.workers.get(key)
    if (existing) {
      existing.terminate()
      this.workers.delete(key)
    }
  }

  public killActiveRun(): void {
    this.activeAbort?.()
    this.activeAbort = null
  }

  public async execute(
    req: RuntimeExecRequest,
    onChunk?: (stream: 'stdout' | 'stderr' | 'status', text: string) => void
  ): Promise<RuntimeExecResult> {
    const key = getWorkerKey(req.language)
    const runId = this.nextRunId++
    const timeoutMs =
      typeof req.timeoutMs === 'number' && req.timeoutMs >= 500
        ? req.timeoutMs
        : DEFAULT_WATCHDOG_MS

    const startedAt = performance.now()
    const filesSnapshot = await readSharedHomeSnapshot()
    const worker = this.getOrCreateWorker(key)

    return new Promise<RuntimeExecResult>((resolve) => {
      let settled = false
      let partialStdout = ''
      let partialStderr = ''
      let lastEngineLabel = `${req.language} Wasm`

      const cleanup = () => {
        clearTimeout(killTimer)
        worker.removeEventListener('message', onMessage)
        worker.removeEventListener('error', onError)
        if (this.activeAbort === killNow) {
          this.activeAbort = null
        }
      }

      const killNow = () => {
        if (settled) return
        settled = true
        cleanup()
        this.terminateWorker(key)
        const secLabel = (timeoutMs / 1000).toFixed(1)
        const killNotice = `\n[watchdog] Killed: ${req.language} execution exceeded ${secLabel}s infinite-loop limit (worker terminated).\n`
        onChunk?.('stderr', killNotice)
        resolve({
          ok: false,
          language: req.language,
          exitCode: 124,
          stdout: partialStdout,
          stderr: `${partialStderr}${killNotice}`,
          durationMs: Math.round(performance.now() - startedAt),
          timedOut: true,
          engineLabel: lastEngineLabel,
          filesUpdated: [],
        })
      }

      this.activeAbort = killNow
      const killTimer = setTimeout(killNow, timeoutMs)

      const onMessage = (event: MessageEvent<RuntimeWorkerOutbound>) => {
        const msg = event.data
        if (!msg || msg.id !== runId || settled) return

        if (msg.type === 'status' && msg.engineLabel) {
          lastEngineLabel = msg.engineLabel
          onChunk?.('status', msg.engineLabel)
          return
        }
        if (msg.type === 'stdout' && msg.stdout) {
          partialStdout += msg.stdout
          onChunk?.('stdout', msg.stdout)
          return
        }
        if (msg.type === 'stderr' && msg.stderr) {
          partialStderr += msg.stderr
          onChunk?.('stderr', msg.stderr)
          return
        }

        if (msg.type === 'result') {
          settled = true
          cleanup()
          const updatedMap = msg.updatedFiles ?? {}
          void writeSharedHomeFiles(updatedMap).then((filesUpdated) => {
            resolve({
              ok: Boolean(msg.ok),
              language: req.language,
              exitCode: typeof msg.exitCode === 'number' ? msg.exitCode : msg.ok ? 0 : 1,
              stdout: msg.stdout ?? partialStdout,
              stderr: msg.stderr ?? partialStderr,
              durationMs: Math.round(performance.now() - startedAt),
              timedOut: false,
              engineLabel: msg.engineLabel || lastEngineLabel,
              filesUpdated,
            })
          })
        }
      }

      const onError = (err: ErrorEvent) => {
        if (settled) return
        settled = true
        cleanup()
        this.terminateWorker(key)
        const msg = err.message || `${req.language} worker crashed`
        resolve({
          ok: false,
          language: req.language,
          exitCode: 1,
          stdout: partialStdout,
          stderr: `${partialStderr}\n${msg}`,
          durationMs: Math.round(performance.now() - startedAt),
          timedOut: false,
          engineLabel: lastEngineLabel,
          filesUpdated: [],
        })
      }

      worker.addEventListener('message', onMessage)
      worker.addEventListener('error', onError)

      worker.postMessage({
        id: runId,
        type: 'run',
        language: req.language,
        code: req.code,
        filename: req.filename,
        files: filesSnapshot,
      })
    })
  }
}

export const universalRunner = new UniversalLanguageRunner()
