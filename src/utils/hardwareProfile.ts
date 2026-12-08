/**
 * School-PC & Mobile Hardware Capabilities Profile (`src/utils/hardwareProfile.ts`)
 *
 * - Reads `navigator.deviceMemory` (and `performance.memory`) to compute a safe dynamic RAM cap
 *   so low-memory Chromebooks, school PCs, and mobile phones never OOM-crash the browser tab.
 * - Detects WebGPU hardware vs. `SwiftShader`/`llvmpipe`/fallback software adapters and
 *   automatically falls back to Canvas 2D when no real GPU adapter is available.
 * - Tracks live network connectivity & downlink telemetry (`navigator.connection`).
 */

export interface MemoryBudgetProfile {
  deviceMemoryGiB: number
  ramCapMiB: number
  opfsChunkCapMiB: number
  waylandShmPoolBytes: number
  lowMemoryDevice: boolean
  usedJsHeapMiB: number | null
}

interface NavigatorExtended extends Omit<Navigator, 'gpu' | 'connection'> {
  deviceMemory?: number
  connection?: {
    effectiveType?: string
    downlink?: number
    rtt?: number
    saveData?: boolean
    addEventListener?: (type: string, listener: () => void) => void
    removeEventListener?: (type: string, listener: () => void) => void
  }
  gpu?: {
    requestAdapter?: (options?: {
      powerPreference?: string
    }) => Promise<{
      isFallbackAdapter?: boolean
      info?: {
        vendor?: string
        architecture?: string
        description?: string
        device?: string
        isFallbackAdapter?: boolean
      }
    } | null>
  }
}

interface PerformanceWithMemory extends Performance {
  memory?: {
    usedJSHeapSize: number
    totalJSHeapSize: number
    jsHeapSizeLimit: number
  }
}

export function getMemoryBudgetProfile(): MemoryBudgetProfile {
  const nav = (typeof navigator !== 'undefined' ? navigator : {}) as NavigatorExtended
  const perf = (typeof performance !== 'undefined' ? performance : {}) as PerformanceWithMemory

  // Default conservative 4 GiB when browser omits navigator.deviceMemory
  const rawDeviceGiB =
    typeof nav.deviceMemory === 'number' && nav.deviceMemory > 0
      ? nav.deviceMemory
      : 4

  let ramCapMiB: number
  let opfsChunkCapMiB: number
  let waylandShmPoolBytes: number

  if (rawDeviceGiB <= 2) {
    // Low-end Chromebook / budget phone: strict 256 MiB VM cap
    ramCapMiB = 256
    opfsChunkCapMiB = 48
    waylandShmPoolBytes = 8 * 1024 * 1024
  } else if (rawDeviceGiB <= 4) {
    // Typical school PC / 4 GB laptop: 512 MiB cap
    ramCapMiB = 512
    opfsChunkCapMiB = 96
    waylandShmPoolBytes = 16 * 1024 * 1024
  } else if (rawDeviceGiB <= 8) {
    ramCapMiB = 1024
    opfsChunkCapMiB = 192
    waylandShmPoolBytes = 24 * 1024 * 1024
  } else {
    ramCapMiB = 1536
    opfsChunkCapMiB = 320
    waylandShmPoolBytes = 32 * 1024 * 1024
  }

  const usedJsHeapMiB =
    typeof perf.memory?.usedJSHeapSize === 'number'
      ? Math.round(perf.memory.usedJSHeapSize / (1024 * 1024))
      : null

  return {
    deviceMemoryGiB: rawDeviceGiB,
    ramCapMiB,
    opfsChunkCapMiB,
    waylandShmPoolBytes,
    lowMemoryDevice: rawDeviceGiB <= 4,
    usedJsHeapMiB,
  }
}

export interface NetworkTelemetry {
  online: boolean
  effectiveType: string
  downlinkMbps: number | null
  rttMs: number | null
}

export function getNetworkTelemetry(): NetworkTelemetry {
  if (typeof navigator === 'undefined') {
    return { online: true, effectiveType: '4g', downlinkMbps: null, rttMs: null }
  }
  const nav = navigator as NavigatorExtended
  const conn = nav.connection
  return {
    online: nav.onLine !== false,
    effectiveType: conn?.effectiveType ? conn.effectiveType.toUpperCase() : 'ONLINE',
    downlinkMbps: typeof conn?.downlink === 'number' ? conn.downlink : null,
    rttMs: typeof conn?.rtt === 'number' ? conn.rtt : null,
  }
}

export interface RendererProbeResult {
  mode: 'WebGPU' | 'Canvas 2D'
  adapterLabel: string
  isFallbackSoftware: boolean
}

export async function probeRendererCapability(): Promise<RendererProbeResult> {
  if (typeof navigator === 'undefined') {
    return {
      mode: 'Canvas 2D',
      adapterLabel: 'Canvas 2D (SSR)',
      isFallbackSoftware: false,
    }
  }
  const nav = navigator as NavigatorExtended
  if (!nav.gpu?.requestAdapter) {
    return {
      mode: 'Canvas 2D',
      adapterLabel: 'Canvas 2D (No WebGPU API)',
      isFallbackSoftware: false,
    }
  }

  try {
    const adapter = await nav.gpu.requestAdapter({
      powerPreference: 'high-performance',
    })
    if (!adapter) {
      return {
        mode: 'Canvas 2D',
        adapterLabel: 'Canvas 2D (No GPU Adapter)',
        isFallbackSoftware: false,
      }
    }

    const desc = [
      adapter.info?.description,
      adapter.info?.vendor,
      adapter.info?.architecture,
      adapter.info?.device,
    ]
      .filter(Boolean)
      .join(' ')

    const lower = desc.toLowerCase()
    const isSoftware =
      Boolean(adapter.isFallbackAdapter) ||
      Boolean(adapter.info?.isFallbackAdapter) ||
      lower.includes('swiftshader') ||
      lower.includes('llvmpipe') ||
      lower.includes('software') ||
      lower.includes('microsoft basic render')

    if (isSoftware) {
      return {
        mode: 'Canvas 2D',
        adapterLabel: 'Canvas 2D (SwiftShader Fallback Guard)',
        isFallbackSoftware: true,
      }
    }

    return {
      mode: 'WebGPU',
      adapterLabel: desc || 'WebGPU Hardware Adapter',
      isFallbackSoftware: false,
    }
  } catch {
    return {
      mode: 'Canvas 2D',
      adapterLabel: 'Canvas 2D (Fallback)',
      isFallbackSoftware: false,
    }
  }
}
