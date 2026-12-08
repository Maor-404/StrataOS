/**
 * Neo Interface 32px Top Status Bar (`src/shell/TopStatusBar.tsx`)
 *
 * Crisp `32px` (`h-8`) system chrome bar locked to the top edge:
 * - Left: StrataOS System Menu + Workspace Switcher (desktop) / View Switcher
 * - Center: Live Renderer mode (`WebGPU` / `Canvas 2D`), FPS, RAM (`navigator.deviceMemory` cap), and Network status
 * - Right: Wayland Lab / Debian VM toggle, Fullscreen, StrataUEFI, and 24h Clock
 *
 * On touch/mobile viewports (`<768px`), every interactive button uses a negative-margin
 * invisible hit-slop (`min-h-[44px] min-w-[44px]`) so touch targets pass WCAG 44×44px
 * while keeping the visual bar crisp at `32px`.
 */

import {
  Activity,
  Cpu,
  HardDrive,
  Info,
  Layers,
  Maximize2,
  Minimize2,
  RotateCcw,
  Shield,
  Sliders,
  Terminal,
  Wifi,
  WifiOff,
  Wrench,
  Zap,
} from 'lucide-react'
import React, { useEffect, useRef, useState } from 'react'
import { useOsStore } from '../state/osStore'
import { STRATA_CONFIG } from '../strata.config'
import {
  getMemoryBudgetProfile,
  getNetworkTelemetry,
  probeRendererCapability,
  type MemoryBudgetProfile,
  type NetworkTelemetry,
} from '../utils/hardwareProfile'

export interface TopStatusBarTelemetry {
  rendererMode?: string
  waylandProtocol?: 'Wayland' | 'X11'
  fps?: number
  opfsHitPct?: number | null
  isFullscreen?: boolean
  onToggleFullscreen?: () => void
  onResetStorage?: () => void
}

export interface TopStatusBarProps {
  inWaylandLab?: boolean
  onOpenWaylandLab?: () => void
  onExitWaylandLab?: () => void
  telemetry?: TopStatusBarTelemetry
}

export const TopStatusBar: React.FC<TopStatusBarProps> = ({
  inWaylandLab = false,
  onOpenWaylandLab,
  onExitWaylandLab,
  telemetry,
}) => {
  const activeWorkspace = useOsStore((s) => s.activeWorkspace)
  const setWorkspace = useOsStore((s) => s.setActiveWorkspace)
  const openApp = useOsStore((s) => s.openApp)
  const setAboutModalOpen = useOsStore((s) => s.setAboutModalOpen)
  const setBootPhase = useOsStore((s) => s.setBootPhase)
  const performanceMode = useOsStore((s) => s.settings.performanceMode)
  const uncappedFps = useOsStore((s) => s.uncappedFps)
  const toggleUncappedFps = useOsStore((s) => s.toggleUncappedFps)
  const supervisor = useOsStore((s) => s.supervisor)
  const windows = useOsStore((s) => s.windows)

  const [menuOpen, setMenuOpen] = useState(false)
  const [clockText, setClockText] = useState('')
  const [memProfile, setMemProfile] = useState<MemoryBudgetProfile>(() =>
    getMemoryBudgetProfile()
  )
  const [netInfo, setNetInfo] = useState<NetworkTelemetry>(() =>
    getNetworkTelemetry()
  )
  const [probedRenderer, setProbedRenderer] = useState<string>('Canvas 2D')
  const [measuredFps, setMeasuredFps] = useState<number>(60)

  const menuRef = useRef<HTMLDivElement | null>(null)

  // Probe hardware WebGPU vs SwiftShader/Canvas 2D once on mount
  useEffect(() => {
    let cancelled = false
    void probeRendererCapability().then((res) => {
      if (!cancelled) setProbedRenderer(res.mode)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Clock + periodic RAM / Network refresh
  useEffect(() => {
    const refresh = () => {
      const now = new Date()
      setClockText(
        now.toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })
      )
      setMemProfile(getMemoryBudgetProfile())
      setNetInfo(getNetworkTelemetry())
    }
    refresh()
    const timer = setInterval(refresh, 2000)
    window.addEventListener('online', refresh)
    window.addEventListener('offline', refresh)
    return () => {
      clearInterval(timer)
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', refresh)
    }
  }, [])

  // Lightweight compositor vsync FPS meter when worker FPS is idle (0)
  useEffect(() => {
    let frames = 0
    let last = performance.now()
    let raf = 0
    const loop = (now: number) => {
      frames++
      if (now - last >= 1000) {
        setMeasuredFps(Math.min(144, Math.max(1, Math.round((frames * 1000) / (now - last)))))
        frames = 0
        last = now
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    window.addEventListener('mousedown', handleClickOutside)
    return () => window.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const wsCounts = { 1: 0, 2: 0, 3: 0 }
  for (const w of Object.values(windows)) {
    wsCounts[w.workspace] = (wsCounts[w.workspace] || 0) + 1
  }

  const rendererLabel = telemetry?.rendererMode || probedRenderer
  const fpsValue =
    telemetry?.fps && telemetry.fps > 0 ? telemetry.fps : measuredFps
  const ramDisplay =
    memProfile.usedJsHeapMiB !== null
      ? `${memProfile.usedJsHeapMiB}/${memProfile.ramCapMiB} MB`
      : `${memProfile.ramCapMiB} MB cap`

  return (
    <header
      id="neo-top-status-bar"
      className={`fixed top-0 left-0 right-0 z-[9000] flex h-8 items-center justify-between border-b border-white/[0.08] px-2 sm:px-3 text-[11px] text-zinc-200 select-none ${
        performanceMode
          ? 'bg-[#27272A]'
          : 'bg-[#27272A]/85 backdrop-blur-[16px]'
      }`}
    >
      {/* Left: StrataOS Menu + Desktop Workspace Pills */}
      <div className="flex items-center gap-1.5 min-w-0">
        <div ref={menuRef} className="relative">
          <button
            id="strata-system-menu-btn"
            type="button"
            aria-label="StrataOS System Menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
            className="relative inline-flex min-h-[44px] min-w-[44px] -my-1.5 items-center justify-center gap-1.5 rounded-lg px-2 font-semibold text-zinc-100 hover:bg-white/[0.08] transition cursor-pointer"
          >
            <Layers className="h-3.5 w-3.5 text-[#38BDF8] shrink-0" />
            <span className="truncate">{STRATA_CONFIG.osName}</span>
          </button>

          {menuOpen && (
            <div
              id="strata-system-popover"
              className="absolute left-0 top-9 w-64 rounded-xl border border-white/[0.08] bg-[#27272A]/95 backdrop-blur-[16px] p-1.5 shadow-2xl z-[9500]"
            >
              <div className="px-2.5 py-2 border-b border-white/[0.08] mb-1">
                <div className="text-xs font-semibold text-zinc-100">
                  StrataOS v{STRATA_CONFIG.version} — Neo Interface
                </div>
                <div className="mt-0.5 text-[10px] font-mono text-zinc-400">
                  RAM Cap: {memProfile.ramCapMiB} MiB ({memProfile.deviceMemoryGiB} GiB host)
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false)
                  setAboutModalOpen(true)
                }}
                className="flex min-h-[44px] md:min-h-[34px] w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-200 hover:bg-white/[0.08] cursor-pointer"
              >
                <Info className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>About StrataOS</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false)
                  if (inWaylandLab && onExitWaylandLab) onExitWaylandLab()
                  openApp('settings')
                }}
                className="flex min-h-[44px] md:min-h-[34px] w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-200 hover:bg-white/[0.08] cursor-pointer"
              >
                <Sliders className="h-3.5 w-3.5 text-zinc-400" />
                <span>System Settings</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false)
                  if (inWaylandLab) {
                    onExitWaylandLab?.()
                  } else {
                    onOpenWaylandLab?.()
                  }
                }}
                className="flex min-h-[44px] md:min-h-[34px] w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-[#38BDF8] hover:bg-[#38BDF8]/15 cursor-pointer"
              >
                <Zap className="h-3.5 w-3.5" />
                <span>
                  {inWaylandLab
                    ? 'Switch to Ubuntu 26.04 Wayland Desktop'
                    : 'Open Wayland WebGPU Compositor Lab'}
                </span>
              </button>

              <div className="my-1 border-t border-white/[0.08]" />

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false)
                  if (inWaylandLab && onExitWaylandLab) onExitWaylandLab()
                  setBootPhase('uefi-setup')
                }}
                className="flex min-h-[44px] md:min-h-[34px] w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-200 hover:bg-white/[0.08] cursor-pointer"
              >
                <Shield className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>StrataUEFI Firmware (F2)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false)
                  if (inWaylandLab && onExitWaylandLab) onExitWaylandLab()
                  setBootPhase('tty-recovery')
                }}
                className="flex min-h-[44px] md:min-h-[34px] w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-200 hover:bg-white/[0.08] cursor-pointer"
              >
                <Terminal className="h-3.5 w-3.5 text-emerald-400" />
                <span>unkernel Linux 7.3 CLI Recovery</span>
              </button>

              {telemetry?.onResetStorage && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false)
                    telemetry.onResetStorage?.()
                  }}
                  className="flex min-h-[44px] md:min-h-[34px] w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset OPFS + Overlay Disk</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Desktop Workspace Pills (hidden < 768px to keep mobile bar clean) */}
        {!inWaylandLab && (
          <div className="hidden md:flex items-center gap-0.5 rounded-md border border-white/[0.08] bg-[#1F1F1F]/80 px-1 py-0.5">
            {([1, 2, 3] as const).map((ws) => {
              const active = activeWorkspace === ws
              const hasWins = wsCounts[ws] > 0
              return (
                <button
                  key={ws}
                  id={`workspace-switch-${ws}`}
                  type="button"
                  onClick={() => setWorkspace(ws)}
                  className={`relative rounded px-1.5 py-0.5 font-mono text-[10px] transition cursor-pointer ${
                    active
                      ? 'bg-[#38BDF8]/20 text-[#38BDF8] font-semibold'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {ws}
                  {hasWins && !active && (
                    <span className="ml-0.5 inline-block h-1 w-1 rounded-full bg-[#38BDF8]" />
                  )}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Center: Live Telemetry Pill (Renderer • Wayland • tabular FPS • Tier • RAM • Network) */}
      <div
        id="neo-status-telemetry"
        className="flex items-center gap-1.5 sm:gap-2.5 rounded-full border border-white/[0.08] bg-[#1F1F1F]/75 px-2 sm:px-2.5 py-0.5 font-mono text-[10px] text-zinc-300 min-w-0"
      >
        <span
          className="inline-flex items-center gap-1 text-[#38BDF8] font-medium shrink-0"
          title="Active Hardware/Fallback Renderer"
        >
          <Zap className="h-3 w-3 shrink-0" />
          <span className="truncate max-w-[68px] sm:max-w-none">{rendererLabel}</span>
        </span>

        <span className="hidden md:inline text-white/15">•</span>
        <span
          className="hidden md:inline-flex items-center gap-1 text-sky-300 font-medium"
          title="Active Display Protocol"
        >
          <span>{telemetry?.waylandProtocol ?? 'Wayland'}</span>
        </span>

        <span className="text-white/15">•</span>

        <span
          className="inline-flex items-center gap-1 text-emerald-300 tabular-nums shrink-0"
          title="Display Refresh / Compositor Rate"
        >
          <Activity className="h-3 w-3 shrink-0 hidden sm:inline" />
          <span className="tabular-nums">{fpsValue} FPS</span>
        </span>

        <span className="hidden lg:inline text-white/15">•</span>
        <span
          id="neo-topbar-tier-badge"
          className="hidden lg:inline-flex items-center gap-1 rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-zinc-200"
          title={`Rust WASM Supervisor Tier (${supervisor.simd128Active ? 'SIMD128' : 'Scalar'} • Watchdog: ${supervisor.watchdogStatus})`}
        >
          <span>{supervisor.runtimeTier}</span>
        </span>

        <span className="hidden sm:inline text-white/15">•</span>

        <span
          className="hidden sm:inline-flex items-center gap-1 text-zinc-300 tabular-nums"
          title={`Supervisor RAM Cap (${supervisor.ramCapMiB} MiB • ${memProfile.deviceMemoryGiB} GiB host)`}
        >
          <Cpu className="h-3 w-3 text-[#38BDF8] shrink-0" />
          <span>{ramDisplay}</span>
        </span>

        {typeof telemetry?.opfsHitPct === 'number' && (
          <>
            <span className="hidden xl:inline text-white/15">•</span>
            <span
              className="hidden xl:inline-flex items-center gap-1 text-zinc-300 tabular-nums"
              title="Origin Private File System Block Hit Ratio"
            >
              <HardDrive className="h-3 w-3 text-emerald-400 shrink-0" />
              <span>OPFS {telemetry.opfsHitPct}%</span>
            </span>
          </>
        )}

        <span className="hidden lg:inline text-white/15">•</span>

        <span
          className={`hidden lg:inline-flex items-center gap-1 ${
            netInfo.online ? 'text-zinc-300' : 'text-amber-300'
          }`}
          title={
            netInfo.downlinkMbps
              ? `Network ${netInfo.effectiveType} (${netInfo.downlinkMbps} Mbps)`
              : `Network ${netInfo.online ? 'Online' : 'Offline'}`
          }
        >
          {netInfo.online ? (
            <Wifi className="h-3 w-3 text-emerald-400 shrink-0" />
          ) : (
            <WifiOff className="h-3 w-3 text-amber-400 shrink-0" />
          )}
          <span>{netInfo.online ? netInfo.effectiveType : 'OFFLINE'}</span>
        </span>
      </div>

      {/* Right: VSync/Uncapped Toggle + Quick Mode Switch + Fullscreen + Clock */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          id="neo-topbar-vsync-toggle"
          type="button"
          onClick={toggleUncappedFps}
          aria-pressed={uncappedFps}
          title={
            uncappedFps
              ? 'Uncapped 120Hz+ MessageChannel pacing active (click for VSync)'
              : 'VSync pacing active (click for Uncapped 120Hz+ mode)'
          }
          className={`inline-flex min-h-[44px] min-w-[44px] -my-1.5 items-center justify-center gap-1 rounded-lg px-2 text-[10px] font-mono transition cursor-pointer ${
            uncappedFps
              ? 'bg-[#38BDF8]/20 text-[#38BDF8]'
              : 'text-zinc-300 hover:bg-white/[0.08] hover:text-white'
          }`}
        >
          <Zap className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden md:inline">
            {uncappedFps ? 'Uncapped' : 'VSync'}
          </span>
        </button>

        <button
          id="neo-topbar-mode-switch"
          type="button"
          onClick={() => {
            if (inWaylandLab) {
              onExitWaylandLab?.()
            } else {
              onOpenWaylandLab?.()
            }
          }}
          title={
            inWaylandLab
              ? 'Return to Ubuntu 26.04 Wayland Desktop'
              : 'Open Wayland WebGPU Lab'
          }
          className="inline-flex min-h-[44px] min-w-[44px] -my-1.5 items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-medium text-[#38BDF8] hover:bg-[#38BDF8]/15 transition cursor-pointer"
        >
          <Layers className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden md:inline">
            {inWaylandLab ? 'Desktop' : 'Wayland Lab'}
          </span>
        </button>

        <button
          id="neo-topbar-uefi"
          type="button"
          onClick={() => {
            if (inWaylandLab && onExitWaylandLab) onExitWaylandLab()
            setBootPhase('uefi-setup')
          }}
          title="Open StrataUEFI Setup (F2)"
          className="hidden sm:inline-flex min-h-[44px] min-w-[44px] -my-1.5 items-center justify-center gap-1 rounded-lg px-2 text-zinc-300 hover:bg-white/[0.08] hover:text-white transition cursor-pointer"
        >
          <Wrench className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden xl:inline">UEFI</span>
        </button>

        {telemetry?.onToggleFullscreen && (
          <button
            id="neo-topbar-fullscreen"
            type="button"
            aria-label={telemetry.isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            onClick={telemetry.onToggleFullscreen}
            title="Fullscreen + Keyboard Lock"
            className="hidden sm:inline-flex min-h-[44px] min-w-[44px] -my-1.5 items-center justify-center rounded-lg px-2 text-zinc-300 hover:bg-white/[0.08] hover:text-white transition cursor-pointer"
          >
            {telemetry.isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        )}

        <span className="hidden sm:inline pl-1.5 font-mono text-[11px] text-zinc-300 tabular-nums">
          {clockText}
        </span>
      </div>
    </header>
  )
}
