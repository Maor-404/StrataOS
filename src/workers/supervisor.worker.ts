/**
 * Dedicated Rust WASM Performance Supervisor & Heartbeat Watchdog Worker (`src/workers/supervisor.worker.ts`)
 *
 * Loads `crates/strata-supervisor` compiled with `+simd128`, evaluates host telemetry
 * (`SchoolSafe` | `MobileTouch` | `Desktop120Hz`), and continuously monitors VM & renderer
 * heartbeats plus JS heap pressure to prevent OOM crashes or silent worker stalls.
 */

import init, {
  evaluate_host_profile,
  is_simd128_enabled,
  SupervisorWatchdog,
} from './supervisor-pkg/strata_supervisor.js'
import supervisorWasmUrl from './supervisor-pkg/strata_supervisor_bg.wasm?url'

export type RuntimeTier = 'SchoolSafe' | 'MobileTouch' | 'Desktop120Hz'

export interface SupervisorRuntimeConfig {
  tier: RuntimeTier
  ramCapMiB: number
  opfsChunkCapMiB: number
  waylandShmPoolMiB: number
  rendererBackend: 'webgpu' | 'canvas2d'
  rootfsTarget: 'ubuntu-26.04-amd64' | 'alpine-schoolsafe'
  uncappedFps: boolean
  mobileTabbedUi: boolean
  prefetchAllowed: boolean
  simd128Active: boolean
  softwareGpuDetected: boolean
}

export interface WatchdogReport {
  status: 'Healthy' | 'ThrottlePrefetch' | 'RestartRenderer' | 'RestartVmBeforeOom'
  pressureRatio: number
  prefetchAllowed: boolean
  reason: string
}

type SupervisorInbound =
  | {
      type: 'configure'
      deviceMemoryGiB: number
      hardwareConcurrency: number
      hasWebGpu: boolean
      adapterInfo: string
      isFallbackAdapter: boolean
      hasTouch: boolean
      viewportWidth: number
      forcedTier: string
      ramOverrideMiB: number
      forceAlpine: boolean
    }
  | {
      type: 'heartbeat'
      source: 'vm' | 'renderer'
      timestampMs: number
    }
  | {
      type: 'setActive'
      vmActive: boolean
      rendererActive: boolean
    }
  | {
      type: 'heapSample'
      usedHeapMiB: number
      heapLimitMiB: number
    }

let wasmReady: Promise<void> | null = null
let watchdog: SupervisorWatchdog | null = null
let lastUsedHeapMiB = 0
let lastHeapLimitMiB = 0
let watchdogTimer: ReturnType<typeof setInterval> | null = null

async function ensureWasm(): Promise<void> {
  if (!wasmReady) {
    wasmReady = (async () => {
      await init({ module_or_path: supervisorWasmUrl })
      watchdog = new SupervisorWatchdog(1024, 8000)
    })()
  }
  await wasmReady
}

function runWatchdogTick(): void {
  if (!watchdog) return
  const json = watchdog.evaluate(performance.now(), lastUsedHeapMiB, lastHeapLimitMiB)
  const report = JSON.parse(json) as WatchdogReport
  self.postMessage({ type: 'watchdog', report })
}

self.onmessage = (event: MessageEvent<SupervisorInbound>) => {
  const msg = event.data
  void (async () => {
    await ensureWasm()
    if (!watchdog) return

    if (msg.type === 'configure') {
      const json = evaluate_host_profile(
        msg.deviceMemoryGiB,
        msg.hardwareConcurrency,
        msg.hasWebGpu,
        msg.adapterInfo,
        msg.isFallbackAdapter,
        msg.hasTouch,
        msg.viewportWidth,
        msg.forcedTier,
        msg.ramOverrideMiB,
        msg.forceAlpine
      )
      const config = JSON.parse(json) as SupervisorRuntimeConfig
      watchdog.set_ram_cap(config.ramCapMiB)

      if (watchdogTimer === null) {
        watchdogTimer = setInterval(runWatchdogTick, 1500)
      }

      self.postMessage({
        type: 'config',
        config,
        simd128: is_simd128_enabled(),
      })
      runWatchdogTick()
    } else if (msg.type === 'heartbeat') {
      if (msg.source === 'vm') {
        watchdog.record_vm_heartbeat(msg.timestampMs || performance.now())
      } else {
        watchdog.record_renderer_heartbeat(msg.timestampMs || performance.now())
      }
    } else if (msg.type === 'setActive') {
      watchdog.set_active(msg.vmActive, msg.rendererActive)
    } else if (msg.type === 'heapSample') {
      lastUsedHeapMiB = msg.usedHeapMiB
      lastHeapLimitMiB = msg.heapLimitMiB
      runWatchdogTick()
    }
  })()
}
