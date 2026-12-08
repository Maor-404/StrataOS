/**
 * Main-Thread Bridge for Rust WASM Supervisor Worker (`src/workers/supervisorClient.ts`)
 *
 * Probes hardware telemetry (`deviceMemory`, `hardwareConcurrency`, WebGPU adapter,
 * SwiftShader fallback detection, touch & viewport width), applies any authenticated
 * owner God-Mode overrides synced via `/api/admin/panel`, feeds `useOsStore`,
 * and dispatches VM/Renderer recovery actions on Watchdog stall/pressure alerts.
 */

import { useOsStore } from '../state/osStore'
import { probeRendererCapability } from '../utils/hardwareProfile'
import type { SupervisorRuntimeConfig, WatchdogReport } from './supervisor.worker'

export interface GodModeLocalConfig {
  forcedTier?: 'auto' | 'Desktop120Hz' | 'MobileTouch' | 'SchoolSafe'
  ramOverrideMiB?: number
  rootfsMirrorUrl?: string
  forceAlpineFallback?: boolean
}

const GODMODE_STORAGE_KEY = 'strataos:godmode:v1'

function readGodModeOverride(): GodModeLocalConfig {
  if (typeof localStorage === 'undefined') return {}
  try {
    const raw = localStorage.getItem(GODMODE_STORAGE_KEY)
    if (!raw) return {}
    return JSON.parse(raw) as GodModeLocalConfig
  } catch {
    return {}
  }
}

class SupervisorClient {
  private worker: Worker | null = null
  private started = false
  private heapTimer: ReturnType<typeof setInterval> | null = null
  private resizeHandler: (() => void) | null = null
  private currentConfig: SupervisorRuntimeConfig | null = null
  private configListeners = new Set<(cfg: SupervisorRuntimeConfig) => void>()
  private recoveryListeners = new Set<
    (action: 'RestartRenderer' | 'RestartVmBeforeOom', reason: string) => void
  >()

  public start(): void {
    if (this.started || typeof window === 'undefined') return
    this.started = true

    const worker = new Worker(new URL('./supervisor.worker.ts', import.meta.url), {
      type: 'module',
      name: 'strata-supervisor-worker',
    })
    this.worker = worker

    worker.onmessage = (event: MessageEvent) => {
      const msg = event.data as {
        type?: string
        config?: SupervisorRuntimeConfig
        report?: WatchdogReport
      }
      if (msg.type === 'config' && msg.config) {
        const cfg = msg.config
        this.currentConfig = cfg
        useOsStore.getState().setSupervisorState({
          runtimeTier: cfg.tier,
          ramCapMiB: cfg.ramCapMiB,
          opfsChunkCapMiB: cfg.opfsChunkCapMiB,
          waylandShmPoolMiB: cfg.waylandShmPoolMiB,
          rootfsTarget: cfg.rootfsTarget,
          uncappedFps: cfg.uncappedFps,
          prefetchAllowed: cfg.prefetchAllowed,
          simd128Active: cfg.simd128Active,
        })
        for (const cb of this.configListeners) cb(cfg)
      } else if (msg.type === 'watchdog' && msg.report) {
        const report = msg.report
        useOsStore.getState().setSupervisorState({
          watchdogStatus: report.status,
          prefetchAllowed:
            report.prefetchAllowed && (this.currentConfig?.prefetchAllowed ?? true),
        })
        if (
          report.status === 'RestartRenderer' ||
          report.status === 'RestartVmBeforeOom'
        ) {
          for (const cb of this.recoveryListeners) {
            cb(report.status, report.reason)
          }
        }
      }
    }

    void this.reconfigure()

    this.heapTimer = setInterval(() => {
      const perf = performance as Performance & {
        memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number }
      }
      if (perf.memory) {
        this.worker?.postMessage({
          type: 'heapSample',
          usedHeapMiB: Math.round(perf.memory.usedJSHeapSize / 1048576),
          heapLimitMiB: Math.round(perf.memory.jsHeapSizeLimit / 1048576),
        })
      }
    }, 2000)

    this.resizeHandler = () => {
      void this.reconfigure()
    }
    window.addEventListener('resize', this.resizeHandler)
  }

  public async reconfigure(): Promise<void> {
    if (!this.worker) return
    const nav = navigator as Navigator & { deviceMemory?: number }
    const deviceMemoryGiB =
      typeof nav.deviceMemory === 'number' && nav.deviceMemory > 0 ? nav.deviceMemory : 8
    const hardwareConcurrency = nav.hardwareConcurrency || 4
    const hasTouch =
      window.matchMedia?.('(pointer: coarse)').matches === true ||
      navigator.maxTouchPoints > 0
    const viewportWidth = window.innerWidth || 1280
    const probe = await probeRendererCapability()
    const godMode = readGodModeOverride()

    this.worker.postMessage({
      type: 'configure',
      deviceMemoryGiB,
      hardwareConcurrency,
      hasWebGpu: typeof (navigator as Navigator & { gpu?: unknown }).gpu !== 'undefined',
      adapterInfo: probe.adapterLabel,
      isFallbackAdapter: probe.isFallbackSoftware,
      hasTouch,
      viewportWidth,
      forcedTier: godMode.forcedTier && godMode.forcedTier !== 'auto' ? godMode.forcedTier : '',
      ramOverrideMiB: godMode.ramOverrideMiB ?? 0,
      forceAlpine: Boolean(godMode.forceAlpineFallback),
    })
  }

  public recordHeartbeat(source: 'vm' | 'renderer'): void {
    this.worker?.postMessage({
      type: 'heartbeat',
      source,
      timestampMs: performance.now(),
    })
  }

  public setActiveWorkers(vmActive: boolean, rendererActive: boolean): void {
    this.worker?.postMessage({
      type: 'setActive',
      vmActive,
      rendererActive,
    })
  }

  public getConfig(): SupervisorRuntimeConfig | null {
    return this.currentConfig
  }

  public onConfig(cb: (cfg: SupervisorRuntimeConfig) => void): () => void {
    this.configListeners.add(cb)
    if (this.currentConfig) cb(this.currentConfig)
    return () => this.configListeners.delete(cb)
  }

  public onRecoveryAction(
    cb: (action: 'RestartRenderer' | 'RestartVmBeforeOom', reason: string) => void
  ): () => void {
    this.recoveryListeners.add(cb)
    return () => this.recoveryListeners.delete(cb)
  }

  public dispose(): void {
    if (this.heapTimer) {
      clearInterval(this.heapTimer)
      this.heapTimer = null
    }
    if (this.resizeHandler) {
      window.removeEventListener('resize', this.resizeHandler)
      this.resizeHandler = null
    }
    this.worker?.terminate()
    this.worker = null
    this.started = false
  }
}

export const supervisorClient = new SupervisorClient()
