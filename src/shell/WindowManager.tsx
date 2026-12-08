import { Maximize2, Minimize2, Minus, Pin, X } from 'lucide-react'
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ByteScope } from '../apps/Extras/ByteScope'
import { StrataPaint93 } from '../apps/Extras/StrataPaint93'
import { TermArcade } from '../apps/Extras/TermArcade'
import { StrataCode } from '../apps/StrataCode/StrataCode'
import { StrataCopilot } from '../apps/StrataCopilot/StrataCopilot'
import { StrataFiles } from '../apps/StrataFiles/StrataFiles'
import { StrataGpuStudio } from '../apps/StrataGpuStudio/StrataGpuStudio'
import { StrataMonitor } from '../apps/StrataMonitor/StrataMonitor'
import { StrataSettings } from '../apps/StrataSettings/StrataSettings'
import { StrataStore } from '../apps/StrataStore/StrataStore'
import { StrataStudio } from '../apps/StrataStudio/StrataStudio'
import { StrataTerminal } from '../apps/StrataTerminal/StrataTerminal'
import { WasmAppHost } from '../apps/WasmAppHost/WasmAppHost'
import {
  getPanelHeight,
  getWorkArea,
  PANEL_MARGIN,
  TOP_BAR_HEIGHT,
  useOsStore,
  type SnapZone,
  type WindowInstance,
} from '../state/osStore'
import { AppIcon } from './AppIcon'

/**
 * 2026 Modern Web Platform Primitive: Element.prototype.moveBefore
 * Relocates a live DOM subtree (such as an active xterm WebGL canvas or AudioWorklet scope)
 * across containers without resetting iframe/canvas/focus state, with graceful fallback.
 */
export function moveElementPreservingState(
  parent: HTMLElement,
  node: HTMLElement,
  referenceNode: Node | null = null
): void {
  const modernParent = parent as HTMLElement & {
    moveBefore?: (movedNode: Node, refNode: Node | null) => void
  }
  if (typeof modernParent.moveBefore === 'function' && node.parentElement) {
    try {
      modernParent.moveBefore(node, referenceNode)
      return
    } catch {
      // Fallback if moveBefore is rejected across shadow roots
    }
  }
  parent.insertBefore(node, referenceNode)
}

type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

const RESIZE_HANDLES: Array<{ dir: ResizeDir; className: string }> = [
  { dir: 'n', className: 'top-0 left-2 right-2 h-1.5 cursor-ns-resize' },
  { dir: 's', className: 'bottom-0 left-2 right-2 h-1.5 cursor-ns-resize' },
  { dir: 'w', className: 'left-0 top-2 bottom-2 w-1.5 cursor-ew-resize' },
  { dir: 'e', className: 'right-0 top-2 bottom-2 w-1.5 cursor-ew-resize' },
  { dir: 'nw', className: 'top-0 left-0 h-3 w-3 cursor-nwse-resize z-20' },
  { dir: 'ne', className: 'top-0 right-0 h-3 w-3 cursor-nesw-resize z-20' },
  { dir: 'sw', className: 'bottom-0 left-0 h-3 w-3 cursor-nesw-resize z-20' },
  { dir: 'se', className: 'bottom-0 right-0 h-3 w-3 cursor-nwse-resize z-20' },
]

const WindowContent: React.FC<{ win: WindowInstance }> = memo(({ win }) => {
  if (win.appId === 'terminal') return <StrataTerminal />
  if (win.appId === 'studio') return <StrataStudio />
  if (win.appId === 'store') return <StrataStore />
  if (win.appId === 'files') return <StrataFiles initialPath={win.initialPayload?.filePath} />
  if (win.appId === 'copilot') return <StrataCopilot />
  if (win.appId === 'gpu-studio') return <StrataGpuStudio />
  if (win.appId === 'bytescope') return <ByteScope />
  if (win.appId === 'paint93') return <StrataPaint93 />
  if (win.appId === 'termarcade') return <TermArcade />
  if (win.appId === 'code') return <StrataCode initialFilePath={win.initialPayload?.filePath} />
  if (win.appId === 'monitor') return <StrataMonitor />
  if (win.appId === 'settings') return <StrataSettings />
  if (win.wasmPkgId) {
    return (
      <WasmAppHost
        pkgId={win.wasmPkgId}
        initialFilePath={win.initialPayload?.filePath}
        initialArgs={win.initialPayload?.args}
      />
    )
  }
  return null
})
WindowContent.displayName = 'WindowContent'

const DesktopWindowFrame: React.FC<{ windowId: string }> = memo(({ windowId }) => {
  const win = useOsStore((s) => s.windows[windowId])
  const activeWorkspace = useOsStore((s) => s.activeWorkspace)
  const isFocused = useOsStore((s) => s.focusedWindowId === windowId)
  const panelPosition = useOsStore((s) => s.settings.panelPosition)
  const panelStyle = useOsStore((s) => s.settings.panelStyle)
  const wobblyWindows = useOsStore((s) => s.settings.wobblyWindows)
  const peekDesktop = useOsStore((s) => s.peekDesktop)

  const focusWindow = useOsStore((s) => s.focusWindow)
  const closeWindow = useOsStore((s) => s.closeWindow)
  const toggleMinimizeWindow = useOsStore((s) => s.toggleMinimizeWindow)
  const toggleMaximizeWindow = useOsStore((s) => s.toggleMaximizeWindow)
  const toggleKeepAbove = useOsStore((s) => s.toggleKeepAbove)
  const commitWindowBounds = useOsStore((s) => s.commitWindowBounds)
  const setActiveSnapPreview = useOsStore((s) => s.setActiveSnapPreview)

  const frameRef = useRef<HTMLDivElement | null>(null)
  const rafRef = useRef<number | null>(null)
  const panelH = getPanelHeight(panelStyle)

  const handleDragStart = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!win || e.button !== 0) return
      if ((e.target as HTMLElement).closest('button')) return

      e.preventDefault()
      focusWindow(windowId)

      const el = frameRef.current
      if (!el) return

      const vw = window.innerWidth
      const vh = window.innerHeight
      const topLimit = TOP_BAR_HEIGHT
      const bottomLimit = vh - panelH - 36

      let startX = win.x
      let startY = win.y
      let currentWidth = win.width
      let currentHeight = win.height

      if (win.isMaximized || win.snapState) {
        currentWidth = win.prevBounds?.width ?? 820
        currentHeight = win.prevBounds?.height ?? 520
        startX = Math.max(12, Math.min(vw - currentWidth - 12, e.clientX - currentWidth / 2))
        startY = Math.max(topLimit, e.clientY - 17)
        el.style.width = `${currentWidth}px`
        el.style.height = `${currentHeight}px`
      }

      const pointerStartX = e.clientX
      const pointerStartY = e.clientY
      let prevClientX = e.clientX
      let prevClientY = e.clientY
      let latestX = startX
      let latestY = startY
      let detectedSnap: SnapZone = null

      el.classList.remove('kwin-wobbly-settle')
      el.style.willChange = 'transform'

      const onPointerMove = (moveEv: PointerEvent) => {
        const dx = moveEv.clientX - pointerStartX
        const dy = moveEv.clientY - pointerStartY
        const vx = moveEv.clientX - prevClientX
        const vy = moveEv.clientY - prevClientY
        prevClientX = moveEv.clientX
        prevClientY = moveEv.clientY

        latestX = startX + dx
        latestY = Math.max(topLimit, Math.min(bottomLimit, startY + dy))

        let nextSnap: SnapZone = null
        if (moveEv.clientX <= 16) {
          nextSnap = 'left'
        } else if (moveEv.clientX >= vw - 16) {
          nextSnap = 'right'
        } else if (moveEv.clientY <= topLimit + 10) {
          nextSnap = 'maximize'
        }

        if (nextSnap !== detectedSnap) {
          detectedSnap = nextSnap
          setActiveSnapPreview(nextSnap)
        }

        const skewX = wobblyWindows ? Math.max(-5, Math.min(5, -vx * 0.22)) : 0
        const skewY = wobblyWindows ? Math.max(-3, Math.min(3, vy * 0.14)) : 0

        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
        rafRef.current = requestAnimationFrame(() => {
          el.style.transform = wobblyWindows
            ? `translate3d(${Math.round(latestX)}px, ${Math.round(latestY)}px, 0) skew(${skewX.toFixed(2)}deg, ${skewY.toFixed(2)}deg)`
            : `translate3d(${Math.round(latestX)}px, ${Math.round(latestY)}px, 0)`
        })
      }

      const onPointerUp = () => {
        window.removeEventListener('pointermove', onPointerMove)
        window.removeEventListener('pointerup', onPointerUp)
        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current)
          rafRef.current = null
        }

        el.style.willChange = 'auto'
        if (wobblyWindows) {
          el.classList.add('kwin-wobbly-settle')
          el.style.transform = `translate3d(${Math.round(latestX)}px, ${Math.round(latestY)}px, 0)`
          window.setTimeout(() => el.classList.remove('kwin-wobbly-settle'), 240)
        }
        setActiveSnapPreview(null)

        commitWindowBounds(
          windowId,
          {
            x: latestX,
            y: latestY,
            width: currentWidth,
            height: currentHeight,
          },
          detectedSnap
        )
      }

      window.addEventListener('pointermove', onPointerMove)
      window.addEventListener('pointerup', onPointerUp)
    },
    [win, windowId, panelH, wobblyWindows, focusWindow, commitWindowBounds, setActiveSnapPreview]
  )

  const handleResizeStart = useCallback(
    (dir: ResizeDir, e: React.PointerEvent<HTMLDivElement>) => {
      if (!win || win.isMaximized || e.button !== 0) return
      e.preventDefault()
      e.stopPropagation()
      focusWindow(windowId)

      const el = frameRef.current
      if (!el) return

      const topLimit = TOP_BAR_HEIGHT
      const startX = win.x
      const startY = win.y
      const startW = win.width
      const startH = win.height
      const minW = win.minWidth
      const minH = win.minHeight
      const pointerStartX = e.clientX
      const pointerStartY = e.clientY

      let latestX = startX
      let latestY = startY
      let latestW = startW
      let latestH = startH

      el.style.willChange = 'transform, width, height'

      const onPointerMove = (moveEv: PointerEvent) => {
        const dx = moveEv.clientX - pointerStartX
        const dy = moveEv.clientY - pointerStartY

        if (dir.includes('e')) {
          latestW = Math.max(minW, startW + dx)
        }
        if (dir.includes('s')) {
          latestH = Math.max(minH, startH + dy)
        }
        if (dir.includes('w')) {
          const candidateW = startW - dx
          if (candidateW >= minW) {
            latestW = candidateW
            latestX = startX + dx
          }
        }
        if (dir.includes('n')) {
          const candidateH = startH - dy
          const candidateY = startY + dy
          if (candidateH >= minH && candidateY >= topLimit) {
            latestH = candidateH
            latestY = candidateY
          }
        }

        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
        rafRef.current = requestAnimationFrame(() => {
          el.style.transform = `translate3d(${Math.round(latestX)}px, ${Math.round(latestY)}px, 0)`
          el.style.width = `${Math.round(latestW)}px`
          el.style.height = `${Math.round(latestH)}px`
        })
      }

      const onPointerUp = () => {
        window.removeEventListener('pointermove', onPointerMove)
        window.removeEventListener('pointerup', onPointerUp)
        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current)
          rafRef.current = null
        }

        el.style.willChange = 'auto'
        commitWindowBounds(windowId, {
          x: latestX,
          y: latestY,
          width: latestW,
          height: latestH,
        })
      }

      window.addEventListener('pointermove', onPointerMove)
      window.addEventListener('pointerup', onPointerUp)
    },
    [win, windowId, focusWindow, commitWindowBounds]
  )

  if (!win) return null

  const isOnActiveWorkspace = win.workspace === activeWorkspace
  const isVisible = isOnActiveWorkspace && !win.isMinimized

  const maxArea = getWorkArea(panelPosition, true, panelStyle)
  const renderX = win.isMaximized ? maxArea.x : win.x
  const renderY = win.isMaximized ? maxArea.y : Math.max(TOP_BAR_HEIGHT, win.y)
  const renderW = win.isMaximized ? maxArea.width : win.width
  const renderH = win.isMaximized ? maxArea.height : win.height

  const effectiveZ = win.zIndex + (win.keepAbove ? 2000 : 0)

  return (
    <div
      ref={frameRef}
      data-window-id={win.id}
      data-app-id={win.appId}
      data-maximized={win.isMaximized ? 'true' : 'false'}
      onMouseDown={() => focusWindow(windowId)}
      style={{
        transform: `translate3d(${renderX}px, ${renderY}px, 0)`,
        width: `${renderW}px`,
        height: `${renderH}px`,
        zIndex: effectiveZ,
        display: isVisible ? 'flex' : 'none',
        opacity: peekDesktop ? 0.08 : 1,
        pointerEvents: peekDesktop ? 'none' : 'auto',
        borderRadius: win.isMaximized ? '0px' : '12px',
      }}
      className={`fixed top-0 left-0 flex-col overflow-hidden strata-window-surface transition-opacity duration-120 ${
        isFocused ? 'kwin-shadow-active' : 'kwin-shadow'
      }`}
    >
      {/* 8-Directional Resize Handles */}
      {!win.isMaximized &&
        RESIZE_HANDLES.map((h) => (
          <div
            key={h.dir}
            onPointerDown={(e) => handleResizeStart(h.dir, e)}
            className={`absolute ${h.className}`}
          />
        ))}

      {/* Neo Frosted Glass 36px Title Bar */}
      <div
        onPointerDown={handleDragStart}
        onDoubleClick={() => toggleMaximizeWindow(windowId)}
        className={`grid h-9 shrink-0 grid-cols-[1fr_auto_1fr] items-center border-b border-white/[0.08] px-3 select-none cursor-default ${
          isFocused
            ? 'bg-[#27272A]/92 text-zinc-100'
            : 'bg-[#1F1F1F]/88 text-zinc-400'
        }`}
      >
        {/* Left: App Icon + optional WASM chip */}
        <div className="flex items-center gap-2 min-w-0">
          <AppIcon
            name={win.icon}
            appId={win.appId}
            className={`h-3.5 w-3.5 shrink-0 ${
              isFocused ? 'text-[#38BDF8]' : 'opacity-70'
            }`}
          />
          {win.wasmPkgId && (
            <span className="rounded bg-emerald-500/15 border border-emerald-500/30 px-1 py-0.2 font-mono text-[9px] text-emerald-400">
              WASM
            </span>
          )}
        </div>

        {/* Center: Window Title */}
        <div className="max-w-[320px] truncate px-2 text-center text-xs font-medium tracking-tight">
          {win.title}
        </div>

        {/* Right: Keep Above (Pin), Minimize, Maximize, Close */}
        <div className="flex items-center justify-end gap-1">
          <button
            type="button"
            onClick={() => toggleKeepAbove(windowId)}
            title={win.keepAbove ? 'Unpin (Normal Layer)' : 'Keep Above Others'}
            aria-label={win.keepAbove ? 'Unpin window' : 'Keep window above others'}
            aria-pressed={Boolean(win.keepAbove)}
            className={`flex h-7 w-7 items-center justify-center rounded-lg transition cursor-pointer ${
              win.keepAbove
                ? 'bg-[#38BDF8]/25 text-[#38BDF8] border border-[#38BDF8]/40'
                : 'text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100'
            }`}
          >
            <Pin className="h-3 w-3" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => toggleMinimizeWindow(windowId)}
            title="Minimize"
            aria-label="Minimize window"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100 transition cursor-pointer"
          >
            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => toggleMaximizeWindow(windowId)}
            title={win.isMaximized ? 'Restore' : 'Maximize'}
            aria-label={win.isMaximized ? 'Restore window' : 'Maximize window'}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100 transition cursor-pointer"
          >
            {win.isMaximized ? (
              <Minimize2 className="h-3 w-3" aria-hidden="true" />
            ) : (
              <Maximize2 className="h-3 w-3" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={() => closeWindow(windowId)}
            title="Close Window"
            aria-label="Close window"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-rose-500/80 hover:text-white transition cursor-pointer"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Window Client Body with CSS Container Query context */}
      <div className="relative flex-1 overflow-hidden strata-window-container">
        <WindowContent win={win} />
      </div>
    </div>
  )
})
DesktopWindowFrame.displayName = 'DesktopWindowFrame'

/**
 * Mobile Auto-Maximized Tabbed Window View (`<768px`)
 *
 * Replaces overlapping free-floating windows on phones with a clean, full-bleed
 * tabbed shell anchored between the `32px` Top Status Bar and the Mobile Touch Bar / Dock.
 * Every tab & window control button is strictly `>= 44×44px` while preserving live DOM state
 * (`display: none` on background tabs).
 */
const MobileTabbedWindowView: React.FC = () => {
  const windowOrder = useOsStore((s) => s.windowOrder)
  const windows = useOsStore((s) => s.windows)
  const activeWorkspace = useOsStore((s) => s.activeWorkspace)
  const focusedWindowId = useOsStore((s) => s.focusedWindowId)
  const focusWindow = useOsStore((s) => s.focusWindow)
  const toggleMinimizeWindow = useOsStore((s) => s.toggleMinimizeWindow)
  const closeWindow = useOsStore((s) => s.closeWindow)

  const visibleWins = useMemo(
    () =>
      windowOrder
        .map((id) => windows[id])
        .filter(
          (w): w is WindowInstance =>
            Boolean(w) && w.workspace === activeWorkspace && !w.isMinimized
        ),
    [windowOrder, windows, activeWorkspace]
  )

  if (visibleWins.length === 0) return null

  const activeWin =
    visibleWins.find((w) => w.id === focusedWindowId) ??
    visibleWins[visibleWins.length - 1]

  return (
    <section
      id="neo-mobile-tabbed-windows"
      aria-label="Active Applications"
      className="fixed top-8 bottom-[128px] left-0 right-0 z-[8200] flex flex-col overflow-hidden border-b border-white/[0.08] bg-[#27272A]/90 backdrop-blur-[16px]"
    >
      {/* 48px Mobile Tab Strip (every control >= 44x44px) */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-1.5 border-b border-white/[0.08] bg-[#1F1F1F]/90 px-1.5">
        <div
          role="tablist"
          className="flex flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {visibleWins.map((win) => {
            const isActive = win.id === activeWin.id
            return (
              <button
                key={win.id}
                id={`mobile-win-tab-${win.appId}`}
                role="tab"
                type="button"
                aria-selected={isActive}
                onClick={() => focusWindow(win.id)}
                className={`inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition cursor-pointer ${
                  isActive
                    ? 'border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#38BDF8]'
                    : 'border-white/[0.08] bg-[#27272A]/75 text-zinc-300'
                }`}
              >
                <AppIcon
                  name={win.icon}
                  appId={win.appId}
                  className="h-3.5 w-3.5 shrink-0"
                />
                <span className="max-w-[120px] truncate">{win.title}</span>
              </button>
            )
          })}
        </div>

        {/* Minimize to Ubuntu 26.04 Wayland Desktop + Close Active Tab */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            id="btn-mobile-win-minimize"
            type="button"
            aria-label="Minimize window to Ubuntu 26.04 Wayland Desktop"
            title="Show Ubuntu 26.04 Wayland Desktop"
            onClick={() => toggleMinimizeWindow(activeWin.id)}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] bg-[#27272A]/85 text-zinc-300 active:bg-white/15 cursor-pointer"
          >
            <Minus className="h-4 w-4" />
          </button>
          <button
            id="btn-mobile-win-close"
            type="button"
            aria-label="Close active window"
            title="Close Window"
            onClick={() => closeWindow(activeWin.id)}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] bg-[#27272A]/85 text-rose-300 active:bg-rose-500/30 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Preserve live DOM/WebGL/PTY state across all open windows */}
      <div className="relative flex-1 overflow-hidden strata-window-container">
        {windowOrder.map((winId) => {
          const win = windows[winId]
          if (!win) return null
          const isCurrent =
            win.workspace === activeWorkspace &&
            !win.isMinimized &&
            win.id === activeWin.id
          return (
            <div
              key={win.id}
              data-mobile-window-id={win.id}
              style={{ display: isCurrent ? 'block' : 'none' }}
              className="h-full w-full overflow-hidden"
            >
              <WindowContent win={win} />
            </div>
          )
        })}
      </div>
    </section>
  )
}

export const WindowManager: React.FC = () => {
  const windowOrder = useOsStore((s) => s.windowOrder)
  const activeSnapPreview = useOsStore((s) => s.activeSnapPreview)
  const panelPosition = useOsStore((s) => s.settings.panelPosition)
  const panelStyle = useOsStore((s) => s.settings.panelStyle)

  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  )

  useEffect(() => {
    const onResize = () => {
      setIsMobileViewport(window.innerWidth < 768)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  if (isMobileViewport) {
    return <MobileTabbedWindowView />
  }

  const snapArea = getWorkArea(
    panelPosition,
    activeSnapPreview === 'maximize',
    panelStyle
  )

  return (
    <>
      {/* Edge-Snapping Visual Preview Overlay */}
      {activeSnapPreview && (
        <div
          style={{
            top: `${snapArea.y + (activeSnapPreview === 'maximize' ? 0 : PANEL_MARGIN)}px`,
            height: `${snapArea.height - (activeSnapPreview === 'maximize' ? 0 : PANEL_MARGIN * 2)}px`,
            left:
              activeSnapPreview === 'right'
                ? `${Math.floor(snapArea.width / 2) + 4}px`
                : activeSnapPreview === 'maximize'
                  ? '0px'
                  : '6px',
            width:
              activeSnapPreview === 'maximize'
                ? `${snapArea.width}px`
                : `${Math.floor(snapArea.width / 2) - 10}px`,
            borderColor: '#38BDF8',
            backgroundColor: 'rgba(56, 189, 248, 0.16)',
          }}
          className="pointer-events-none fixed z-[8100] rounded-xl border-2 transition-all duration-100"
        />
      )}

      {windowOrder.map((winId) => (
        <DesktopWindowFrame key={winId} windowId={winId} />
      ))}
    </>
  )
}
