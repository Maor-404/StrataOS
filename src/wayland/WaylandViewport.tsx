/**
 * Host Viewport & Direct Input Bridge (`src/wayland/WaylandViewport.tsx`)
 *
 * - Transfers a full-viewport `<canvas>` via `canvas.transferControlToOffscreen()` to
 *   `waylandCompositor.worker.ts`.
 * - Tracks DPI-aware container sizing via `ResizeObserver` (`devicePixelRatio`).
 * - Forwards native Pointer Events (`setPointerCapture`), Wheel, and Keyboard input
 *   directly to the compositor Worker for zero-latency compositor-side hit-testing,
 *   window dragging, focus management, and surface-local `wl_pointer`/`wl_keyboard` delivery.
 * - Includes the built-in Synthetic Wayland Stress Harness (`?wayland-demo=1` or toggle)
 *   and a live HUD overlay reporting uploaded KB/frame, GPU pass time (ms), and
 *   input-to-photon latency.
 */

import {
  Activity,
  ArrowLeft,
  Cpu,
  Eye,
  EyeOff,
  Gauge,
  Layers,
  Play,
  RotateCcw,
  ShieldCheck,
  Square,
  Wrench,
  Zap,
} from 'lucide-react'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { MobileKeyStroke } from '../shell/MobileTouchBar'
import type { TopStatusBarTelemetry } from '../shell/TopStatusBar'
import { useOsStore } from '../state/osStore'
import { attachTwoFingerTouchGestures } from '../utils/touchGestures'
import { supervisorClient } from '../workers/supervisorClient'
import {
  createWaylandTransport,
  type WaylandCompositorTelemetry,
  type WaylandSharedTransport,
} from './shmRing'
import {
  SyntheticWaylandClient,
  type WaylandStressMode,
} from './syntheticWaylandClient'

export interface WaylandViewportProps {
  /** Auto-start the built-in 3-surface synthetic Wayland stress harness on mount */
  autoStartDemo?: boolean
  /** Optional external shared transport when hosting a guest Wayland bridge */
  externalTransport?: WaylandSharedTransport
  /** Optional navigation handler to return to the primary Ubuntu 26.04 Wayland Desktop (`/`) */
  onExitLab?: () => void
  /** Optional navigation handler to open StrataUEFI */
  onOpenUefi?: () => void
  /** Optional callback forwarding live compositor telemetry to the Neo top status bar */
  onTelemetryChange?: (telemetry: TopStatusBarTelemetry) => void
}

function formatUploadSize(bytes: number): string {
  if (bytes <= 0) return '0.00 KB'
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  return `${(bytes / 1024).toFixed(2)} KB`
}

function encodeModifiers(e: KeyboardEvent): number {
  return (
    (e.shiftKey ? 1 : 0) |
    (e.ctrlKey ? 2 : 0) |
    (e.altKey ? 4 : 0) |
    (e.metaKey ? 8 : 0)
  )
}

export const WaylandViewport: React.FC<WaylandViewportProps> = ({
  autoStartDemo = true,
  externalTransport,
  onExitLab,
  onOpenUefi,
  onTelemetryChange,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const workerRef = useRef<Worker | null>(null)
  const transportRef = useRef<WaylandSharedTransport | null>(null)
  const clientRef = useRef<SyntheticWaylandClient | null>(null)
  const activePointerIdRef = useRef<number | null>(null)

  const uncappedFps = useOsStore((s) => s.uncappedFps)

  const [demoRunning, setDemoRunning] = useState(autoStartDemo)
  const [stressMode, setStressMode] = useState<WaylandStressMode>('stream')
  const [showDamageOverlay, setShowDamageOverlay] = useState(true)
  const [hudExpanded, setHudExpanded] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  )

  const [telemetry, setTelemetry] = useState<WaylandCompositorTelemetry>({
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

  useEffect(() => {
    onTelemetryChange?.({
      rendererMode:
        telemetry.backend === 'webgpu'
          ? 'WebGPU'
          : telemetry.backend === '2d-dirtyrect'
            ? 'Canvas 2D'
            : 'Initializing...',
      waylandProtocol: 'Wayland',
      fps: telemetry.fps,
    })
  }, [telemetry.backend, telemetry.fps, onTelemetryChange])

  useEffect(() => {
    workerRef.current?.postMessage({ type: 'setFramePacing', uncapped: uncappedFps })
  }, [uncappedFps])

  // Boot OffscreenCanvas WebGPU compositor worker + ResizeObserver + Direct Input Bridge
  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    host.innerHTML = ''
    const canvas = document.createElement('canvas')
    canvas.id = 'wayland-compositor-canvas'
    canvas.tabIndex = 0
    canvas.className = 'block h-full w-full cursor-default touch-none outline-none'
    host.appendChild(canvas)

    const rect = host.getBoundingClientRect()
    const initW = Math.max(320, Math.floor(rect.width || window.innerWidth))
    const initH = Math.max(240, Math.floor(rect.height || window.innerHeight))
    const initDpr = window.devicePixelRatio || 1

    const supShmMiB = useOsStore.getState().supervisor.waylandShmPoolMiB || 20
    const transport =
      externalTransport ??
      createWaylandTransport(Math.max(8, Math.min(32, supShmMiB)) * 1024 * 1024)
    transportRef.current = transport

    const offscreen = canvas.transferControlToOffscreen()
    const worker = new Worker(
      new URL('./waylandCompositor.worker.ts', import.meta.url),
      { type: 'module' }
    )
    workerRef.current = worker

    worker.onmessage = (event: MessageEvent) => {
      const msg = event.data as {
        type?: string
        snapshot?: WaylandCompositorTelemetry
      }
      if (msg.type === 'telemetry' && msg.snapshot) {
        setTelemetry(msg.snapshot)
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
        showDamageOverlay: true,
      },
      [offscreen]
    )
    worker.postMessage({
      type: 'setFramePacing',
      uncapped: useOsStore.getState().uncappedFps,
    })

    // Start built-in Synthetic Wayland Stress Harness when requested
    if (autoStartDemo) {
      const client = new SyntheticWaylandClient(transport, initW, initH, 'stream')
      clientRef.current = client
      client.start()
    }

    // DPI-aware ResizeObserver
    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (!entry) return
      const nextW = Math.max(320, Math.floor(entry.contentRect.width))
      const nextH = Math.max(240, Math.floor(entry.contentRect.height))
      const nextDpr = window.devicePixelRatio || 1
      worker.postMessage({
        type: 'resize',
        width: nextW,
        height: nextH,
        dpr: nextDpr,
      })
      clientRef.current?.resizeViewport(nextW, nextH)
    })
    resizeObserver.observe(host)

    // Direct Pointer + Wheel + Keyboard bridge to Compositor Worker (surface-local hit testing)
    const getCanvasPos = (clientX: number, clientY: number) => {
      const r = canvas.getBoundingClientRect()
      return {
        x: clientX - r.left,
        y: clientY - r.top,
      }
    }

    const nowEpochMs = () => performance.timeOrigin + performance.now()

    const onPointerDown = (e: PointerEvent) => {
      e.preventDefault()
      canvas.focus({ preventScroll: true })
      try {
        canvas.setPointerCapture(e.pointerId)
        activePointerIdRef.current = e.pointerId
      } catch {
        // ignore synthetic/unsupported capture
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
        document.activeElement instanceof HTMLInputElement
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

    const onContextMenu = (e: MouseEvent) => e.preventDefault()

    const cleanupGestures = attachTwoFingerTouchGestures(canvas, {
      onRightClick: (clientX, clientY) => {
        const { x, y } = getCanvasPos(clientX, clientY)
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
      onScroll: (clientX, clientY, deltaX, deltaY) => {
        const { x, y } = getCanvasPos(clientX, clientY)
        worker.postMessage({
          type: 'wheel',
          x,
          y,
          deltaX,
          deltaY,
          timestampMs: nowEpochMs(),
        })
      },
    })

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

    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerup', onPointerUp)
    canvas.addEventListener('pointercancel', onPointerUp)
    canvas.addEventListener('pointerleave', onPointerLeave)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    canvas.addEventListener('contextmenu', onContextMenu)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('strata:mobile-key', onMobileKey)

    return () => {
      cleanupGestures()
      resizeObserver.disconnect()
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointercancel', onPointerUp)
      canvas.removeEventListener('pointerleave', onPointerLeave)
      canvas.removeEventListener('wheel', onWheel)
      canvas.removeEventListener('contextmenu', onContextMenu)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('strata:mobile-key', onMobileKey)

      clientRef.current?.stop()
      clientRef.current = null
      worker.postMessage({ type: 'dispose' })
      worker.terminate()
      workerRef.current = null
      transportRef.current = null
      host.innerHTML = ''
    }
  }, [autoStartDemo, externalTransport])

  const handleToggleDemo = useCallback(() => {
    const transport = transportRef.current
    const host = hostRef.current
    if (!transport || !host) return

    if (clientRef.current) {
      clientRef.current.stop()
      clientRef.current = null
      setDemoRunning(false)
      workerRef.current?.postMessage({ type: 'nudge' })
    } else {
      const rect = host.getBoundingClientRect()
      const client = new SyntheticWaylandClient(
        transport,
        Math.floor(rect.width || window.innerWidth),
        Math.floor(rect.height || window.innerHeight),
        stressMode
      )
      clientRef.current = client
      client.start()
      setDemoRunning(true)
    }
  }, [stressMode])

  const handleChangeMode = useCallback((next: WaylandStressMode) => {
    setStressMode(next)
    clientRef.current?.setMode(next)
  }, [])

  const handleToggleDamageOverlay = useCallback(() => {
    setShowDamageOverlay((prev) => {
      const next = !prev
      workerRef.current?.postMessage({ type: 'setDamageOverlay', enabled: next })
      return next
    })
  }, [])

  const handleResetWindows = useCallback(() => {
    clientRef.current?.resetWindowLayout()
  }, [])

  return (
    <div
      id="wayland-lab-viewport"
      className="relative h-full w-full overflow-hidden bg-[#1F1F1F] text-zinc-100 select-none"
    >
      {/* Full-Viewport OffscreenCanvas WebGPU Compositor Surface */}
      <div ref={hostRef} className="h-full w-full" />

      {/* Top Navigation & Controls Bar (positioned cleanly below 32px Neo TopStatusBar) */}
      <div className="fixed top-10 left-2.5 right-2.5 z-[60] flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        <div className="pointer-events-auto flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#27272A]/88 px-3 py-1.5 text-xs font-mono backdrop-blur-[16px] shadow-xl max-w-full">
          <span className="inline-flex h-2 w-2 shrink-0 rounded-full bg-[#38BDF8] shadow-[0_0_8px_#38BDF8]" />
          <span className="font-bold tracking-tight text-zinc-100 truncate">
            Ubuntu 26.04 Wayland Lab
          </span>
          <span className="hidden sm:inline text-zinc-500">•</span>
          <span className="hidden sm:inline text-[11px] text-[#38BDF8]">
            {telemetry.backend === 'webgpu'
              ? 'WebGPU Compositor'
              : telemetry.backend === '2d-dirtyrect'
                ? 'OffscreenCanvas 2D Dirty-Rect'
                : 'Initializing...'}
          </span>
          <span
            className={`hidden md:inline-block rounded px-1.5 py-0.5 text-[10px] ${
              telemetry.sharedMemoryActive
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
            }`}
          >
            {telemetry.sharedMemoryActive ? 'SAB + Atomics' : 'ArrayBuffer'}
          </span>
        </div>

        {/* Stress Harness & Route Controls */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-xl border border-white/[0.08] bg-[#27272A]/88 p-1 text-[11px] font-mono backdrop-blur-[16px] shadow-xl max-w-full">
          <button
            id="btn-wayland-toggle-demo"
            type="button"
            onClick={handleToggleDemo}
            className={`inline-flex min-h-[44px] min-w-[44px] md:min-h-[32px] md:min-w-[32px] items-center justify-center gap-1 rounded-lg px-2.5 font-medium cursor-pointer transition-colors ${
              demoRunning
                ? 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                : 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
            }`}
          >
            {demoRunning ? (
              <>
                <Square className="h-3 w-3" /> <span className="hidden sm:inline">Stop</span>
              </>
            ) : (
              <>
                <Play className="h-3 w-3" /> <span className="hidden sm:inline">Start</span>
              </>
            )}
          </button>

          {demoRunning && (
            <div className="flex items-center rounded-lg border border-white/[0.08] bg-[#1F1F1F]/80 p-0.5 gap-0.5">
              {(
                [
                  { id: 'idle', label: 'Idle' },
                  { id: 'stream', label: 'Stream' },
                  { id: 'burst', label: 'Burst' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  id={`btn-wayland-mode-${m.id}`}
                  type="button"
                  onClick={() => handleChangeMode(m.id)}
                  className={`inline-flex min-h-[44px] min-w-[44px] md:min-h-[28px] md:min-w-[48px] items-center justify-center rounded-md px-2 cursor-pointer transition-colors ${
                    stressMode === m.id
                      ? 'bg-[#38BDF8]/25 text-[#38BDF8]'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          )}

          <button
            id="btn-wayland-damage-overlay"
            type="button"
            aria-label="Toggle Damage Rects"
            onClick={handleToggleDamageOverlay}
            title="Highlight exact wl_surface.damage_buffer rectangles uploaded each frame"
            className={`inline-flex min-h-[44px] min-w-[44px] md:min-h-[32px] md:min-w-[32px] items-center justify-center gap-1 rounded-lg px-2 cursor-pointer transition-colors ${
              showDamageOverlay
                ? 'bg-[#38BDF8]/20 text-[#38BDF8] border border-[#38BDF8]/30'
                : 'text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
            }`}
          >
            {showDamageOverlay ? (
              <Eye className="h-3.5 w-3.5" />
            ) : (
              <EyeOff className="h-3.5 w-3.5" />
            )}
            <span className="hidden md:inline">Damage</span>
          </button>

          {demoRunning && (
            <button
              id="btn-wayland-reset"
              type="button"
              aria-label="Reset Windows"
              onClick={handleResetWindows}
              title="Reset surface window positions"
              className="inline-flex min-h-[44px] min-w-[44px] md:min-h-[32px] md:min-w-[32px] items-center justify-center gap-1 rounded-lg px-2 text-zinc-300 hover:bg-white/10 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}

          {onOpenUefi && (
            <button
              id="btn-wayland-uefi"
              type="button"
              aria-label="Open StrataUEFI"
              onClick={onOpenUefi}
              className="hidden sm:inline-flex min-h-[44px] min-w-[44px] md:min-h-[32px] items-center justify-center gap-1 rounded-lg px-2 text-zinc-300 hover:bg-white/10 hover:text-[#38BDF8] cursor-pointer"
            >
              <Wrench className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">UEFI</span>
            </button>
          )}

          {onExitLab && (
            <button
              id="btn-wayland-back-vm"
              type="button"
              onClick={onExitLab}
              className="inline-flex min-h-[44px] min-w-[44px] md:min-h-[32px] items-center justify-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.06] px-2.5 text-zinc-100 hover:border-[#38BDF8]/50 hover:text-[#38BDF8] cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Desktop</span>
            </button>
          )}
        </div>
      </div>

      {/* Live Low-Latency Wayland Compositor Telemetry HUD */}
      <div
        id="wayland-telemetry-hud"
        className="fixed bottom-28 md:bottom-16 right-2.5 z-[60] w-[calc(100vw-20px)] max-w-80 rounded-xl border border-white/[0.08] bg-[#27272A]/88 font-mono text-[11px] text-zinc-200 backdrop-blur-[16px] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] px-3 py-1.5">
          <div className="flex items-center gap-1.5 font-semibold text-[#38BDF8]">
            <Activity className="h-3.5 w-3.5" />
            <span>Compositor Telemetry</span>
          </div>
          <button
            id="btn-wayland-hud-toggle"
            type="button"
            onClick={() => setHudExpanded((v) => !v)}
            className="inline-flex min-h-[44px] min-w-[44px] md:min-h-[26px] md:min-w-[40px] items-center justify-center rounded px-2 text-[10px] text-zinc-300 hover:bg-white/10 hover:text-zinc-100 cursor-pointer"
          >
            {hudExpanded ? 'Hide' : 'Show'}
          </button>
        </div>

        {hudExpanded && (
          <div className="space-y-2.5 p-3">
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg border border-white/[0.08] bg-[#1F1F1F]/80 p-2">
                <div className="flex items-center gap-1 text-[10px] text-zinc-400">
                  <Zap className="h-3 w-3 text-[#38BDF8]" />
                  <span>Uploaded / Frame</span>
                </div>
                <div
                  id="hud-uploaded-kb"
                  className="mt-0.5 text-sm font-bold text-emerald-300 tabular-nums"
                >
                  {formatUploadSize(telemetry.uploadedBytesFrame)}
                </div>
                <div className="text-[10px] text-zinc-400 tabular-nums">
                  avg {formatUploadSize(telemetry.uploadedBytesAvg)} •{' '}
                  {telemetry.bandwidthSavedPct.toFixed(1)}% saved
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.08] bg-[#1F1F1F]/80 p-2">
                <div className="flex items-center gap-1 text-[10px] text-zinc-400">
                  <Gauge className="h-3 w-3 text-amber-400" />
                  <span>GPU Pass Time</span>
                </div>
                <div
                  id="hud-gpu-pass-ms"
                  className="mt-0.5 text-sm font-bold text-amber-300 tabular-nums"
                >
                  {telemetry.gpuPassTimeMs.toFixed(2)} ms
                </div>
                <div className="text-[10px] text-zinc-400 tabular-nums">
                  {telemetry.fps} fps • {telemetry.damageRectsFrame} dirty rect
                  {telemetry.damageRectsFrame === 1 ? '' : 's'}
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.08] bg-[#1F1F1F]/80 p-2">
                <div className="flex items-center gap-1 text-[10px] text-zinc-400">
                  <Cpu className="h-3 w-3 text-rose-400" />
                  <span>Input-to-Photon</span>
                </div>
                <div
                  id="hud-input-latency"
                  className="mt-0.5 text-sm font-bold text-rose-300 tabular-nums"
                >
                  {telemetry.inputToPhotonMs > 0
                    ? `${telemetry.inputToPhotonMs.toFixed(2)} ms`
                    : 'Ready'}
                </div>
                <div className="text-[10px] text-zinc-400">
                  worker hit-test + native drag
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.08] bg-[#1F1F1F]/80 p-2">
                <div className="flex items-center gap-1 text-[10px] text-zinc-400">
                  <Layers className="h-3 w-3 text-sky-400" />
                  <span>Wayland Surfaces</span>
                </div>
                <div className="mt-0.5 text-sm font-bold text-sky-300 tabular-nums">
                  {telemetry.surfaceCount} active
                </div>
                <div className="text-[10px] text-zinc-400 tabular-nums">
                  {telemetry.frameCallbacksSent} wl_callback.done
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-white/[0.08] bg-[#1F1F1F]/70 px-2.5 py-1.5 text-[10px] text-zinc-300">
              <span className="inline-flex items-center gap-1 truncate">
                <ShieldCheck className="h-3 w-3 shrink-0 text-emerald-400" />
                <span className="truncate">
                  {telemetry.adapterName || 'Initializing GPU'}
                </span>
              </span>
              <span className="shrink-0 pl-2 text-zinc-400 tabular-nums">
                {telemetry.viewportWidth}×{telemetry.viewportHeight} @
                {telemetry.dpr.toFixed(1)}x
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
