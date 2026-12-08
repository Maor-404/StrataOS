import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Toaster } from 'sonner'
import { kernelClient } from './kernel/kernelClient'
import { AboutModal } from './shell/AboutModal'
import { FloatingDock } from './shell/FloatingDock'
import { MobileTouchBar } from './shell/MobileTouchBar'
import { StrataUEFI } from './shell/StrataUEFI'
import { TopStatusBar, type TopStatusBarTelemetry } from './shell/TopStatusBar'
import { WindowManager } from './shell/WindowManager'
import { useOsStore } from './state/osStore'
import { RealDebianDesktop } from './vm/RealDebianDesktop'
import { WaylandViewport } from './wayland/WaylandViewport'
import { supervisorClient } from './workers/supervisorClient'

function isWaylandLabLocation(): boolean {
  if (typeof window === 'undefined') return false
  const path = window.location.pathname.replace(/\/+$/, '')
  if (path === '/wayland-lab') return true
  const params = new URLSearchParams(window.location.search)
  return params.get('wayland-demo') === '1'
}

export const App: React.FC = () => {
  const bootPhase = useOsStore((s) => s.bootPhase)
  const setBootPhase = useOsStore((s) => s.setBootPhase)
  const hydratePreferences = useOsStore((s) => s.hydratePreferences)
  const setKernelStatus = useOsStore((s) => s.setKernelStatus)
  const setInstalledPackages = useOsStore((s) => s.setInstalledPackages)
  const openApp = useOsStore((s) => s.openApp)
  const closeAppByPkgId = useOsStore((s) => s.closeAppByPkgId)
  const windowOrder = useOsStore((s) => s.windowOrder)
  const windows = useOsStore((s) => s.windows)
  const toggleMinimizeWindow = useOsStore((s) => s.toggleMinimizeWindow)

  const [inWaylandLab, setInWaylandLab] = useState<boolean>(() =>
    isWaylandLabLocation()
  )
  const [desktopTelemetry, setDesktopTelemetry] =
    useState<TopStatusBarTelemetry>()
  const kernelBootStartedRef = useRef(false)

  useEffect(() => {
    void hydratePreferences()
    supervisorClient.start()
    document.documentElement.setAttribute('data-theme', 'dark')
    ;(window as unknown as Record<string, unknown>).__strata = {
      useOsStore,
      supervisorClient,
    }

    const unsubStatus = kernelClient.subscribeStatus((status, stage) => {
      setKernelStatus(status, stage)
    })
    const unsubPkgs = kernelClient.subscribePackages((pkgs) => {
      setInstalledPackages(pkgs)
    })
    const unsubActions = kernelClient.subscribeAppActions((action) => {
      if (action.type === 'admin-unlock') {
        window.location.assign('/api/admin/login')
      } else if (action.type === 'launch') {
        openApp(`wasm:${action.pkgId}`, { args: action.args })
      } else if (action.type === 'close') {
        closeAppByPkgId(action.pkgId)
      }
    })

    const onPopState = () => {
      setInWaylandLab(isWaylandLabLocation())
    }
    window.addEventListener('popstate', onPopState)
    return () => {
      window.removeEventListener('popstate', onPopState)
      unsubStatus()
      unsubPkgs()
      unsubActions()
    }
  }, [
    hydratePreferences,
    setKernelStatus,
    setInstalledPackages,
    openApp,
    closeAppByPkgId,
  ])

  // Lazily boot unkernel WASM kernel as soon as any dock/workspace app opens
  useEffect(() => {
    if (windowOrder.length > 0 && !kernelBootStartedRef.current) {
      kernelBootStartedRef.current = true
      void kernelClient.boot().catch(() => {})
    }
  }, [windowOrder.length])

  const handleOpenWaylandLab = useCallback(() => {
    window.history.pushState({}, '', '/wayland-lab')
    setInWaylandLab(true)
  }, [])

  const handleExitWaylandLab = useCallback(() => {
    window.history.pushState({}, '', '/')
    setInWaylandLab(false)
    setBootPhase('desktop')
  }, [setBootPhase])

  const handleOpenUefiFromWayland = useCallback(() => {
    window.history.pushState({}, '', '/?boot=uefi')
    setInWaylandLab(false)
    setBootPhase('uefi-setup')
  }, [setBootPhase])

  const handleFocusDesktopVm = useCallback(() => {
    for (const id of Object.keys(windows)) {
      const w = windows[id]
      if (w && !w.isMinimized) {
        toggleMinimizeWindow(id)
      }
    }
  }, [windows, toggleMinimizeWindow])

  const showNeoChrome = inWaylandLab || bootPhase === 'desktop'

  return (
    <main
      id="strata-os-root"
      className="neo-retro-canvas relative h-[100dvh] w-screen overflow-hidden bg-[#1F1F1F] text-zinc-100 select-none"
    >
      <h1 className="sr-only">
        StrataOS — 64-Bit Ubuntu 26.04 Wayland Desktop (LXQt 2.3 Graphite), Rust
        SIMD128 Supervisor, OPFS Block Cache &amp; OffscreenCanvas WebGPU
        Compositor
      </h1>

      <Toaster
        theme="dark"
        position="bottom-right"
        richColors
        toastOptions={{
          style: {
            background: '#27272A',
            border: '1px solid rgba(255,255,255,0.08)',
            color: '#f4f4f5',
          },
        }}
      />

      {showNeoChrome && (
        <TopStatusBar
          inWaylandLab={inWaylandLab}
          onOpenWaylandLab={handleOpenWaylandLab}
          onExitWaylandLab={handleExitWaylandLab}
          telemetry={desktopTelemetry}
        />
      )}

      {inWaylandLab ? (
        <div className="h-full w-full pt-8">
          <WaylandViewport
            autoStartDemo
            onExitLab={handleExitWaylandLab}
            onOpenUefi={handleOpenUefiFromWayland}
            onTelemetryChange={setDesktopTelemetry}
          />
        </div>
      ) : (
        <>
          <StrataUEFI />

          {bootPhase === 'desktop' && (
            <>
              <RealDebianDesktop
                onOpenWaylandLab={handleOpenWaylandLab}
                onTelemetryChange={setDesktopTelemetry}
              />
              <WindowManager />
              <MobileTouchBar />
              <FloatingDock onFocusDebianVm={handleFocusDesktopVm} />
              <AboutModal />
            </>
          )}
        </>
      )}
    </main>
  )
}

export default App
