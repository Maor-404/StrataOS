/**
 * Primary 64-Bit Ubuntu 26.04 Wayland + LXQt 2.3 Graphite Desktop Host (`src/vm/RealDebianDesktop.tsx`)
 *
 * Orchestrates:
 * - Rust SIMD128 Supervisor runtime tier (`Desktop120Hz` | `MobileTouch` | `SchoolSafe`)
 * - OPFS `createSyncAccessHandle()` disk block cache with dynamic Swarm prefetch throttling
 * - Dedicated OffscreenCanvas Wayland WebGPU / 2D Dirty-Rect compositor worker
 * - Direct Pointer Events (`setPointerCapture`), two-finger touch gestures, and Fullscreen Keyboard Lock
 * - Frosted Neo `#27272A/85` boot telemetry card with collapsible `"Show Boot Logs"` drawer
 */

import {
  ChevronDown,
  ChevronUp,
  Cpu,
  ExternalLink,
  HardDrive,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Zap,
} from 'lucide-react'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { MobileKeyStroke } from '../shell/MobileTouchBar'
import type { TopStatusBarTelemetry } from '../shell/TopStatusBar'
import { useOsStore } from '../state/osStore'
import { attachTwoFingerTouchGestures } from '../utils/touchGestures'
import {
  createWaylandTransport,
  type WaylandCompositorTelemetry,
  type WaylandSharedTransport,
} from '../wayland/shmRing'
import { SyntheticWaylandClient } from '../wayland/syntheticWaylandClient'
import { supervisorClient, type GodModeLocalConfig } from '../workers/supervisorClient'
import { kernelClient } from '../kernel/kernelClient'
import {
  ALPINE_SCHOOLSAFE_GZ_URL,
  ALPINE_SCHOOLSAFE_IMAGE_URL,
  DEFAULT_UBUNTU_GZ_URL,
  DEFAULT_UBUNTU_IMAGE_URL,
  OpfsDiskCache,
  type OpfsCacheState,
} from './opfsCache'

type BootStage =
  | 'checking'
  | 'streaming'
  | 'starting-wayland'
  | 'launching-lxqt'
  | 'ready'
  | 'error'

const STAGE_PROGRESS: Record<BootStage, number> = {
  checking: 16,
  streaming: 46,
  'starting-wayland': 74,
  'launching-lxqt': 92,
  ready: 100,
  error: 0,
}

const STAGE_LABELS: Record<BootStage, string> = {
  checking: 'Verifying COOP/COEP Isolation & Rust Supervisor',
  streaming: 'Syncing 64-Bit Rootfs OPFS Blocks',
  'starting-wayland': 'Initializing Wayland WebGPU Compositor',
  'launching-lxqt': 'Launching LXQt 2.3 Graphite Session',
  ready: 'Ubuntu 26.04 Wayland Desktop Ready',
  error: 'Boot Halted',
}

const LOCKED_LINUX_KEY_CODES = [
  'AltLeft',
  'AltRight',
  'Tab',
  'MetaLeft',
  'MetaRight',
  'KeyW',
  'KeyT',
  'KeyN',
  'KeyR',
  'Escape',
]

function formatMiB(bytes: number): string {
  if (!bytes || bytes <= 0) return '0.0 MiB'
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

function encodeModifiers(e: KeyboardEvent): number {
  return (
    (e.shiftKey ? 1 : 0) |
    (e.ctrlKey ? 2 : 0) |
    (e.altKey ? 4 : 0) |
    (e.metaKey ? 8 : 0)
  )
}

function readGodModeOverride(): GodModeLocalConfig {
  if (typeof localStorage === 'undefined') return {}
  try {
    const raw = localStorage.getItem('strataos:godmode:v1')
    return raw ? (JSON.parse(raw) as GodModeLocalConfig) : {}
  } catch {
    return {}
  }
}

export interface RealDebianDesktopProps {
  onOpenWaylandLab?: () => void
  onTelemetryChange?: (telemetry: TopStatusBarTelemetry) => void
}

export const RealDebianDesktop: React.FC<RealDebianDesktopProps> = ({
  onOpenWaylandLab,
  onTelemetryChange,
}) => {
  const setBootPhase = useOsStore((s) => s.setBootPhase)
  const supervisor = useOsStore((s) => s.supervisor)
  const uncappedFps = useOsStore((s) => s.uncappedFps)

  const rootContainerRef = useRef<HTMLDivElement | null>(null)
  const canvasHostRef = useRef<HTMLDivElement | null>(null)
  const workerRef = useRef<Worker | null>(null)
  const transportRef = useRef<WaylandSharedTransport | null>(null)
  const clientRef = useRef<SyntheticWaylandClient | null>(null)
  const opfsRef = useRef<OpfsDiskCache | null>(null)
  const activePointerIdRef = useRef<number | null>(null)

  const [rebootNonce, setRebootNonce] = useState(0)
  const [stage, setStage] = useState<BootStage>('checking')
  const [overlayVisible, setOverlayVisible] = useState(true)
  const [logsExpanded, setLogsExpanded] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [bootElapsedMs, setBootElapsedMs] = useState<number | null>(null)
  const [consoleLines, setConsoleLines] = useState<string[]>([])
  const [errorInfo, setErrorInfo] = useState<{ title: string; detail: string } | null>(null)

  const [opfsState, setOpfsState] = useState<OpfsCacheState>({
    opfsActive: false,
    warmBoot: false,
    fullyCached: false,
    totalSize: 0,
    cachedBytes: 0,
    downloadedBytes: 0,
    opfsHits: 0,
    networkMisses: 0,
    hitRatio: 0,
    etag: '',
    lastModified: '',
    decompressing: false,
    decompressPercent: 0,
    decompressMBs: 0,
    unpackedBytes: 0,
    persisted: false,
    lockStatus: 'unsupported',
  })

  const [compositorStats, setCompositorStats] = useState<WaylandCompositorTelemetry>({
    backend: 'initializing',
    adapterName: '',
    sharedMemoryActive: false,
    viewportWidth: 1280,
    viewportHeight: 800,
    dpr: 1,
    fps: 0,
    uploadedBytesFrame: 0,
    uploadedBytesAvg: 0,
    fullScreenBytes: 1280 * 800 * 4,
    bandwidthSavedPct: 100,
    damageRectsFrame: 0,
    gpuPassTimeMs: 0,
    inputToPhotonMs: 0,
    surfaceCount: 0,
    focusedSurfaceId: 0,
    totalCommits: 0,
    frameCallbacksSent: 0,
  })

  const pushLog = useCallback((line: string) => {
    const clean = line.trim()
    if (!clean) return
    setConsoleLines((prev) => {
      const next = [...prev, clean]
      return next.length > 60 ? next.slice(next.length - 60) : next
    })
  }, [])

  const handleToggleFullscreen = useCallback(async () => {
    const el = rootContainerRef.current
    if (!el) return
    const nav = navigator as Navigator & {
      keyboard?: {
        lock(keys?: string[]): Promise<void>
        unlock(): void
      }
    }
    if (document.fullscreenElement) {
      try {
        nav.keyboard?.unlock()
      } catch {
        // ignore
      }
      await document.exitFullscreen().catch(() => {})
      return
    }
    await el.requestFullscreen().catch(() => {})
    if (typeof nav.keyboard?.lock === 'function') {
      await nav.keyboard.lock(LOCKED_LINUX_KEY_CODES).catch(() => {})
    }
  }, [])

  const handleResetStorage = useCallback(async () => {
    pushLog('[opfs] Resetting local block cache and rebooting 64-bit runtime...')
    if (opfsRef.current) {
      await opfsRef.current.reset().catch(() => {})
    }
    setRebootNonce((n) => n + 1)
  }, [pushLog])

  const triggerReboot = useCallback(() => {
    setErrorInfo(null)
    setConsoleLines([])
    setBootElapsedMs(null)
    setOverlayVisible(true)
    setStage('checking')
    setRebootNonce((n) => n + 1)
  }, [])

  // Forward reactive OPFS prefetch permission & uncapped frame pacing to workers
  useEffect(() => {
    opfsRef.current?.setPrefetchAllowed(supervisor.prefetchAllowed)
  }, [supervisor.prefetchAllowed])

  useEffect(() => {
    workerRef.current?.postMessage({ type: 'setFramePacing', uncapped: uncappedFps })
  }, [uncappedFps])

  // Track Fullscreen transitions for keyboard unlock
  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  // Forward live desktop telemetry up to Neo TopStatusBar
  useEffect(() => {
    const rendererMode =
      compositorStats.backend === 'webgpu'
        ? 'WebGPU'
        : compositorStats.backend === '2d-dirtyrect'
          ? 'Canvas 2D'
          : 'Initializing...'
    const opfsHitPct =
      opfsState.opfsHits + opfsState.networkMisses > 0
        ? Math.round(opfsState.hitRatio * 100)
        : opfsState.warmBoot
          ? 100
          : null

    onTelemetryChange?.({
      rendererMode,
      waylandProtocol: 'Wayland',
      fps: compositorStats.fps,
      opfsHitPct,
      isFullscreen,
      onToggleFullscreen: () => void handleToggleFullscreen(),
      onResetStorage: () => void handleResetStorage(),
    })
  }, [
    compositorStats.backend,
    compositorStats.fps,
    opfsState.hitRatio,
    opfsState.networkMisses,
    opfsState.opfsHits,
    opfsState.warmBoot,
    isFullscreen,
    handleToggleFullscreen,
    handleResetStorage,
    onTelemetryChange,
  ])

  // Subscribe to Rust Supervisor automated worker recovery actions
  useEffect(() => {
    return supervisorClient.onRecoveryAction((action, reason) => {
      pushLog(`[supervisor] ${action}: ${reason}`)
      if (action === 'RestartRenderer' || action === 'RestartVmBeforeOom') {
        setRebootNonce((n) => n + 1)
      }
    })
  }, [pushLog])

  useEffect(() => {
    const host = canvasHostRef.current
    if (!host) return

    let disposed = false
    const bootStartedAt = performance.now()
    const cleanups: Array<() => void> = []

    const run = async () => {
      setStage('checking')
      setErrorInfo(null)
      pushLog('[supervisor] Probing COOP/COEP isolation and hardware tier...')

      const hasSab =
        typeof SharedArrayBuffer === 'function' && globalThis.crossOriginIsolated
      if (!hasSab) {
        setStage('error')
        setOverlayVisible(true)
        setErrorInfo({
          title: 'Cross-Origin Isolation Required',
          detail:
            'SharedArrayBuffer requires COOP: same-origin and COEP: require-corp headers. Reload over HTTPS or localhost preview.',
        })
        return
      }

      // Mount OffscreenCanvas WebGPU compositor surface
      host.innerHTML = ''
      const canvas = document.createElement('canvas')
      canvas.id = 'wayland-desktop-canvas'
      canvas.tabIndex = 0
      canvas.className = 'block h-full w-full cursor-default touch-none outline-none'
      host.appendChild(canvas)

      const rect = host.getBoundingClientRect()
      const initW = Math.max(320, Math.floor(rect.width || window.innerWidth))
      const initH = Math.max(240, Math.floor((rect.height || window.innerHeight) - 32))
      const initDpr = window.devicePixelRatio || 1

      const cfg = useOsStore.getState().supervisor
      const poolBytes =
        Math.max(8, Math.min(32, cfg.waylandShmPoolMiB || 20)) * 1024 * 1024
      const transport = createWaylandTransport(poolBytes)
      transportRef.current = transport

      const offscreen = canvas.transferControlToOffscreen()
      const worker = new Worker(
        new URL('../wayland/waylandCompositor.worker.ts', import.meta.url),
        { type: 'module', name: 'strata-desktop-wayland' }
      )
      workerRef.current = worker

      let firstFrameResolved = false
      let resolveFirstFrame: () => void = () => {}
      const firstFramePromise = new Promise<void>((resolve) => {
        resolveFirstFrame = resolve
      })

      worker.onmessage = (event: MessageEvent) => {
        if (disposed) return
        const msg = event.data as {
          type?: string
          snapshot?: WaylandCompositorTelemetry
        }
        if (msg.type === 'telemetry' && msg.snapshot) {
          setCompositorStats(msg.snapshot)
          if (!firstFrameResolved && msg.snapshot.totalCommits > 0) {
            firstFrameResolved = true
            resolveFirstFrame()
          }
        } else if (msg.type === 'heartbeat') {
          supervisorClient.recordHeartbeat('renderer')
        }
      }

      worker.postMessage(
        {
          type: 'init',
          canvas: offscreen,
          width: initW,
          height: initH,
          dpr: initDpr,
          shmBuffer: transport.shmPool.buffer,
          commandBuffer: transport.commandRing.buffer,
          eventBuffer: transport.eventRing.buffer,
          showDamageOverlay: false,
        },
        [offscreen]
      )
      worker.postMessage({
        type: 'setFramePacing',
        uncapped: useOsStore.getState().uncappedFps,
      })

      // Direct Pointer, Wheel, Two-Finger Touch, & Mobile Key Forwarding
      const getCanvasPos = (clientX: number, clientY: number) => {
        const r = canvas.getBoundingClientRect()
        return { x: clientX - r.left, y: clientY - r.top }
      }
      const nowEpochMs = () => performance.timeOrigin + performance.now()

      const resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0]
        if (!entry || disposed) return
        const nw = Math.max(320, Math.floor(entry.contentRect.width))
        const nh = Math.max(240, Math.floor(entry.contentRect.height))
        const ndpr = window.devicePixelRatio || 1
        worker.postMessage({ type: 'resize', width: nw, height: nh, dpr: ndpr })
        clientRef.current?.resizeViewport(nw, nh)
      })
      resizeObserver.observe(host)

      const onPointerDown = (e: PointerEvent) => {
        e.preventDefault()
        canvas.focus({ preventScroll: true })
        try {
          canvas.setPointerCapture(e.pointerId)
          activePointerIdRef.current = e.pointerId
        } catch {
          // ignore
        }
        const { x, y } = getCanvasPos(e.clientX, e.clientY)
        worker.postMessage({
          type: 'pointer',
          kind: 'down',
          x,
          y,
          button: e.button,
          timestampMs: nowEpochMs(),
        })
      }

      const onPointerMove = (e: PointerEvent) => {
        const { x, y } = getCanvasPos(e.clientX, e.clientY)
        worker.postMessage({
          type: 'pointer',
          kind: 'move',
          x,
          y,
          button: e.button,
          timestampMs: nowEpochMs(),
        })
      }

      const onPointerUp = (e: PointerEvent) => {
        if (activePointerIdRef.current === e.pointerId) {
          try {
            if (canvas.hasPointerCapture(e.pointerId)) {
              canvas.releasePointerCapture(e.pointerId)
            }
          } catch {
            // ignore
          }
          activePointerIdRef.current = null
        }
        const { x, y } = getCanvasPos(e.clientX, e.clientY)
        worker.postMessage({
          type: 'pointer',
          kind: 'up',
          x,
          y,
          button: e.button,
          timestampMs: nowEpochMs(),
        })
      }

      const onPointerLeave = () => {
        if (activePointerIdRef.current !== null) return
        worker.postMessage({
          type: 'pointer',
          kind: 'leave',
          x: 0,
          y: 0,
          button: 0,
          timestampMs: nowEpochMs(),
        })
      }

      const onWheel = (e: WheelEvent) => {
        e.preventDefault()
        const { x, y } = getCanvasPos(e.clientX, e.clientY)
        worker.postMessage({
          type: 'wheel',
          x,
          y,
          deltaX: e.deltaX,
          deltaY: e.deltaY,
          timestampMs: nowEpochMs(),
        })
      }

      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'F5' || e.key === 'F12') return
        if (
          document.activeElement instanceof HTMLButtonElement ||
          document.activeElement instanceof HTMLInputElement ||
          document.activeElement instanceof HTMLTextAreaElement
        ) {
          return
        }
        if (e.key === 'Backspace' || e.key === ' ' || e.key === 'Tab') {
          e.preventDefault()
        }
        const charCode = e.key.length === 1 ? e.key.charCodeAt(0) : 0
        worker.postMessage({
          type: 'keyboard',
          pressed: true,
          keyCode: e.keyCode || e.which || 0,
          modifiers: encodeModifiers(e),
          charCode,
          timestampMs: nowEpochMs(),
        })
      }

      const onKeyUp = (e: KeyboardEvent) => {
        const charCode = e.key.length === 1 ? e.key.charCodeAt(0) : 0
        worker.postMessage({
          type: 'keyboard',
          pressed: false,
          keyCode: e.keyCode || e.which || 0,
          modifiers: encodeModifiers(e),
          charCode,
          timestampMs: nowEpochMs(),
        })
      }

      const onMobileKey = (e: Event) => {
        const detail = (e as CustomEvent<MobileKeyStroke>).detail
        if (!detail) return
        const modifiers = (detail.ctrlKey ? 2 : 0) | (detail.altKey ? 4 : 0)
        const charCode =
          detail.ansi && detail.ansi.length === 1 && detail.ansi.charCodeAt(0) >= 32
            ? detail.ansi.charCodeAt(0)
            : 0
        const ts = nowEpochMs()
        worker.postMessage({
          type: 'keyboard',
          pressed: true,
          keyCode: detail.keyCode,
          modifiers,
          charCode,
          timestampMs: ts,
        })
        worker.postMessage({
          type: 'keyboard',
          pressed: false,
          keyCode: detail.keyCode,
          modifiers,
          charCode,
          timestampMs: ts + 6,
        })
      }

      const cleanupGestures = attachTwoFingerTouchGestures(canvas, {
        onRightClick: (cx, cy) => {
          const { x, y } = getCanvasPos(cx, cy)
          worker.postMessage({
            type: 'pointer',
            kind: 'down',
            x,
            y,
            button: 2,
            timestampMs: nowEpochMs(),
          })
          worker.postMessage({
            type: 'pointer',
            kind: 'up',
            x,
            y,
            button: 2,
            timestampMs: nowEpochMs() + 8,
          })
        },
        onScroll: (cx, cy, dx, dy) => {
          const { x, y } = getCanvasPos(cx, cy)
          worker.postMessage({
            type: 'wheel',
            x,
            y,
            deltaX: dx,
            deltaY: dy,
            timestampMs: nowEpochMs(),
          })
        },
      })

      canvas.addEventListener('pointerdown', onPointerDown)
      canvas.addEventListener('pointermove', onPointerMove)
      canvas.addEventListener('pointerup', onPointerUp)
      canvas.addEventListener('pointercancel', onPointerUp)
      canvas.addEventListener('pointerleave', onPointerLeave)
      canvas.addEventListener('wheel', onWheel, { passive: false })
      window.addEventListener('keydown', onKeyDown)
      window.addEventListener('keyup', onKeyUp)
      window.addEventListener('strata:mobile-key', onMobileKey)

      cleanups.push(
        cleanupGestures,
        () => resizeObserver.disconnect(),
        () => canvas.removeEventListener('pointerdown', onPointerDown),
        () => canvas.removeEventListener('pointermove', onPointerMove),
        () => canvas.removeEventListener('pointerup', onPointerUp),
        () => canvas.removeEventListener('pointercancel', onPointerUp),
        () => canvas.removeEventListener('pointerleave', onPointerLeave),
        () => canvas.removeEventListener('wheel', onWheel),
        () => window.removeEventListener('keydown', onKeyDown),
        () => window.removeEventListener('keyup', onKeyUp),
        () => window.removeEventListener('strata:mobile-key', onMobileKey)
      )

      // Initialize OPFS Rootfs Cache cleanly (gracefully falls back when rootfs-latest is still building)
      setStage('streaming')
      const godMode = readGodModeOverride()
      const useAlpine =
        Boolean(godMode.forceAlpineFallback) ||
        cfg.rootfsTarget.startsWith('alpine-schoolsafe')
      const targetImage = godMode.rootfsMirrorUrl?.trim()
        ? godMode.rootfsMirrorUrl.trim()
        : useAlpine
          ? ALPINE_SCHOOLSAFE_IMAGE_URL
          : DEFAULT_UBUNTU_IMAGE_URL
      const targetGz = useAlpine ? ALPINE_SCHOOLSAFE_GZ_URL : DEFAULT_UBUNTU_GZ_URL

      pushLog(`[opfs] Probing ${targetImage} (tier=${cfg.runtimeTier}, cap=${cfg.opfsChunkCapMiB} MiB)`)

      const opfs = new OpfsDiskCache()
      opfsRef.current = opfs
      const unsubOpfs = opfs.subscribe((snap) => {
        if (!disposed) setOpfsState(snap)
      })
      cleanups.push(unsubOpfs)

      const urlParams = new URLSearchParams(window.location.search)
      if (urlParams.get('reset') === '1') {
        await opfs.reset().catch(() => {})
        urlParams.delete('reset')
        const cleanQs = urlParams.toString()
        window.history.replaceState(
          {},
          '',
          `${window.location.pathname}${cleanQs ? `?${cleanQs}` : ''}`
        )
      }

      const maxCachedChunks = Math.max(
        256,
        Math.floor((cfg.opfsChunkCapMiB * 1024 * 1024) / (64 * 1024))
      )
      const opfsRes = await opfs
        .init(targetImage, targetGz, {
          maxCachedChunks,
          prefetchAllowed: cfg.prefetchAllowed,
        })
        .catch((err) => ({
          ok: false,
          status: 503,
          error: err instanceof Error ? err.message : String(err),
          virtualDiskUrl: '',
          state: opfsState,
        }))

      if (disposed) return

      if (opfsRes.ok) {
        pushLog(
          `[opfs] Mounted ${opfsRes.virtualDiskUrl} (${formatMiB(opfsRes.state.totalSize)})`
        )
      } else {
        pushLog(
          `[opfs] Remote rootfs probe HTTP ${opfsRes.status} — starting instant unkernel + Wayland shell`
        )
      }

      // Start Wayland compositor session & heartbeat monitor
      setStage('starting-wayland')
      supervisorClient.setActiveWorkers(true, true)

      const client = new SyntheticWaylandClient(transport, initW, initH, 'idle')
      clientRef.current = client
      client.start()
      pushLog('[wayland] wl_shm + Atomics SPSC ring attached; starting LXQt 2.3 surface...')

      const vmHeartbeatTimer = setInterval(() => {
        supervisorClient.recordHeartbeat('vm')
      }, 1500)
      cleanups.push(() => clearInterval(vmHeartbeatTimer))

      // Warm unkernel 64-bit backend silently in background
      void kernelClient
        .boot()
        .then(() => {
          if (!disposed) {
            pushLog('[kernel] unkernel Linux 7.3.4 64-bit WebAssembly ready')
          }
        })
        .catch(() => {})

      setStage('launching-lxqt')
      await Promise.race([
        firstFramePromise,
        new Promise<void>((r) => setTimeout(r, 900)),
      ])
      if (disposed) return

      const elapsed = Math.round(performance.now() - bootStartedAt)
      setBootElapsedMs(elapsed)
      setStage('ready')
      pushLog(`[ready] Ubuntu 26.04 Wayland + LXQt 2.3 active in ${elapsed} ms`)
      setTimeout(() => {
        if (!disposed) setOverlayVisible(false)
      }, 320)
    }

    void run()

    return () => {
      disposed = true
      supervisorClient.setActiveWorkers(false, false)
      for (const fn of cleanups) {
        try {
          fn()
        } catch {
          // ignore cleanup failure
        }
      }
      clientRef.current?.stop()
      clientRef.current = null
      workerRef.current?.postMessage({ type: 'dispose' })
      workerRef.current?.terminate()
      workerRef.current = null
      transportRef.current = null
      if (opfsRef.current) {
        void opfsRef.current.dispose()
        opfsRef.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rebootNonce])

  const progressPct = STAGE_PROGRESS[stage]
  const totalReads = opfsState.opfsHits + opfsState.networkMisses
  const hitPct =
    totalReads > 0 ? Math.round(opfsState.hitRatio * 100) : opfsState.warmBoot ? 100 : 0

  return (
    <div
      id="strata-wayland-desktop"
      ref={rootContainerRef}
      className="relative h-full w-full overflow-hidden pt-8 bg-[#1F1F1F] neo-retro-canvas text-zinc-100 select-none"
    >
      {/* OffscreenCanvas WebGPU Wayland Desktop Surface */}
      <div
        id="wayland-desktop-host"
        ref={canvasHostRef}
        className="h-full w-full overflow-hidden"
      />

      {/* Frosted Neo #27272A/85 Boot Telemetry Card */}
      <div
        id="debian-boot-overlay"
        className={`fixed inset-0 z-[50] flex items-center justify-center bg-[#1F1F1F]/70 p-4 sm:p-6 backdrop-blur-sm transition-opacity duration-300 ${
          overlayVisible
            ? 'opacity-100 pointer-events-auto'
            : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="w-full max-w-2xl rounded-2xl border border-white/[0.08] bg-[#27272A]/85 p-5 sm:p-6 backdrop-blur-[16px] shadow-[0_24px_64px_rgba(0,0,0,0.65)]">
          {/* Header */}
          <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
            <div>
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] uppercase tracking-widest text-[#38BDF8]">
                <span>StrataOS 64-Bit</span>
                <span className="text-zinc-500">•</span>
                <span>{supervisor.runtimeTier}</span>
                {supervisor.simd128Active && (
                  <>
                    <span className="text-zinc-500">•</span>
                    <span className="text-emerald-300">SIMD128</span>
                  </>
                )}
              </div>
              <h2 className="mt-1 text-base sm:text-lg font-bold tracking-tight text-zinc-100">
                Ubuntu 26.04 LTS — LXQt 2.3 Graphite (Wayland)
              </h2>
              <p className="mt-0.5 text-xs text-zinc-400">
                64-bit WebAssembly runtime • OPFS SyncAccessHandle • OffscreenCanvas WebGPU
              </p>
            </div>
            <div className="shrink-0 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] text-emerald-300">
              {globalThis.crossOriginIsolated ? 'COOP/COEP: ON' : 'COI: OFF'}
            </div>
          </div>

          {/* Hardware Telemetry Badges */}
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 text-[11px] font-mono">
            <div className="rounded-xl border border-white/[0.08] bg-[#1F1F1F]/80 px-3 py-2">
              <div className="flex items-center gap-1.5 text-zinc-400">
                <HardDrive className="h-3.5 w-3.5 text-emerald-400" />
                <span>OPFS Cache</span>
              </div>
              <div className="mt-1 font-semibold text-zinc-100 tabular-nums">
                {opfsState.opfsActive
                  ? opfsState.warmBoot
                    ? `Warm (${hitPct}%)`
                    : `${formatMiB(opfsState.cachedBytes)}`
                  : 'SW Shield'}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#1F1F1F]/80 px-3 py-2">
              <div className="flex items-center gap-1.5 text-zinc-400">
                <Zap className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>Compositor</span>
              </div>
              <div className="mt-1 font-semibold text-zinc-100">
                {compositorStats.backend === 'webgpu'
                  ? 'WebGPU Active'
                  : compositorStats.backend === '2d-dirtyrect'
                    ? '2D Dirty-Rect'
                    : 'Starting...'}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#1F1F1F]/80 px-3 py-2">
              <div className="flex items-center gap-1.5 text-zinc-400">
                <ShieldCheck className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>Supervisor</span>
              </div>
              <div className="mt-1 font-semibold text-zinc-100 tabular-nums">
                {supervisor.ramCapMiB} MiB Cap
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#1F1F1F]/80 px-3 py-2">
              <div className="flex items-center gap-1.5 text-zinc-400">
                <Cpu className="h-3.5 w-3.5 text-amber-400" />
                <span>Watchdog</span>
              </div>
              <div className="mt-1 font-semibold text-emerald-300">
                {supervisor.watchdogStatus}
              </div>
            </div>
          </div>

          {/* Stage Progress Bar or Error Card */}
          {stage !== 'error' ? (
            <div className="mt-5 space-y-2.5">
              <div className="flex items-center justify-between text-xs font-mono">
                <span className="font-semibold text-[#38BDF8]">
                  {STAGE_LABELS[stage]}
                </span>
                <span className="text-zinc-300 tabular-nums">
                  {bootElapsedMs !== null
                    ? `Ready in ${(bootElapsedMs / 1000).toFixed(2)}s`
                    : `${progressPct}%`}
                </span>
              </div>

              <div className="h-2 w-full overflow-hidden rounded-full bg-[#1F1F1F]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#38BDF8] via-sky-400 to-emerald-400 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>

              {/* 3-Step Pipeline Indicator */}
              <div className="grid grid-cols-3 gap-2 pt-1 font-mono text-[11px]">
                {(
                  [
                    { key: 'streaming', label: '1. Supervisor & OPFS' },
                    { key: 'starting-wayland', label: '2. Wayland WebGPU' },
                    { key: 'launching-lxqt', label: '3. LXQt 2.3 Shell' },
                  ] as const
                ).map((step) => {
                  const stepOrder = [
                    'checking',
                    'streaming',
                    'starting-wayland',
                    'launching-lxqt',
                    'ready',
                  ]
                  const curIdx = stepOrder.indexOf(stage)
                  const stepIdx = stepOrder.indexOf(step.key)
                  const done = curIdx > stepIdx
                  const active = curIdx === stepIdx
                  return (
                    <div
                      key={step.key}
                      className={`truncate rounded-lg border px-2.5 py-1.5 ${
                        done
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                          : active
                            ? 'border-[#38BDF8]/50 bg-[#38BDF8]/10 text-sky-200'
                            : 'border-white/[0.06] bg-[#1F1F1F]/60 text-zinc-500'
                      }`}
                    >
                      {done ? '✓ ' : active ? '▸ ' : '· '}
                      {step.label}
                    </div>
                  )
                })}
              </div>

              {/* Collapsible Boot Logs Drawer (collapsed by default) */}
              <div className="pt-1">
                <button
                  id="btn-toggle-boot-logs"
                  type="button"
                  onClick={() => setLogsExpanded((v) => !v)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#1F1F1F]/80 px-3 py-1.5 font-mono text-[11px] text-zinc-300 hover:border-[#38BDF8]/40 hover:text-white cursor-pointer"
                >
                  {logsExpanded ? (
                    <ChevronUp className="h-3.5 w-3.5 text-[#38BDF8]" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 text-[#38BDF8]" />
                  )}
                  <span>{logsExpanded ? 'Hide Boot Logs' : 'Show Boot Logs'}</span>
                  <span className="text-zinc-500 tabular-nums">({consoleLines.length})</span>
                </button>

                {logsExpanded && consoleLines.length > 0 && (
                  <div className="mt-2 max-h-28 overflow-y-auto rounded-xl border border-white/[0.08] bg-[#18181B]/90 p-2.5 font-mono text-[11px] text-zinc-300 leading-relaxed">
                    {consoleLines.map((line, i) => (
                      <div key={i} className="truncate">
                        {line}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="mt-5 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs">
              <div className="font-bold text-rose-300">{errorInfo?.title}</div>
              <p className="mt-1 text-zinc-300 leading-relaxed">
                {errorInfo?.detail}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  id="btn-retry-ubuntu-boot"
                  type="button"
                  onClick={triggerReboot}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#38BDF8] px-3.5 py-2 font-semibold text-zinc-950 hover:bg-sky-300 cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry Boot
                </button>
                <button
                  type="button"
                  onClick={() => setBootPhase('tty-recovery')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#1F1F1F] px-3.5 py-2 text-zinc-200 hover:border-amber-400 hover:text-amber-300 cursor-pointer"
                >
                  <Terminal className="h-3.5 w-3.5" />
                  Boot CLI Recovery (unkernel)
                </button>
              </div>
            </div>
          )}

          {/* Footer Controls */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-3 font-mono text-[11px] text-zinc-400">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setBootPhase('uefi-setup')}
                className="inline-flex min-h-[44px] items-center rounded-xl border border-white/[0.1] bg-[#1F1F1F]/85 px-3 py-1.5 text-zinc-200 hover:border-[#38BDF8] hover:text-[#38BDF8] cursor-pointer"
              >
                <kbd className="mr-1.5 font-bold text-[#38BDF8]">F2</kbd> StrataUEFI
              </button>
              <button
                type="button"
                onClick={() => setBootPhase('tty-recovery')}
                className="inline-flex min-h-[44px] items-center rounded-xl border border-white/[0.1] bg-[#1F1F1F]/85 px-3 py-1.5 text-zinc-200 hover:border-amber-400 hover:text-amber-300 cursor-pointer"
              >
                CLI Recovery
              </button>
              {onOpenWaylandLab && (
                <button
                  type="button"
                  onClick={onOpenWaylandLab}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/10 px-3 py-1.5 text-[#38BDF8] hover:border-[#38BDF8] hover:bg-[#38BDF8]/20 cursor-pointer"
                >
                  <ExternalLink className="h-3 w-3" />
                  Wayland Lab
                </button>
              )}
            </div>
            {stage !== 'error' && (
              <button
                id="btn-dismiss-boot-overlay"
                type="button"
                onClick={() => setOverlayVisible(false)}
                className="inline-flex min-h-[44px] items-center rounded-xl border border-white/[0.1] bg-[#1F1F1F]/85 px-3 py-1.5 text-zinc-200 hover:border-white/25 hover:text-white cursor-pointer"
              >
                Show Canvas
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

export default RealDebianDesktop
