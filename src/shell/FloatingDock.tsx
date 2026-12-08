/**
 * Neo Interface Centered Floating Bottom Dock (`src/shell/FloatingDock.tsx`)
 *
 * - `#27272A/85` frosted glass (`backdrop-filter: blur(16px)`), `1px solid rgba(255,255,255,0.08)` hairline,
 *   and `#38BDF8` active indicators.
 * - Every dock button is at least `44×44px` (`h-11 w-11 shrink-0`) so mobile touch targets always pass.
 * - Horizontally scrollable inside `max-w-[calc(100vw-16px)]` on narrow phones without overflowing the viewport.
 */

import { Monitor } from 'lucide-react'
import React, { useMemo } from 'react'
import { kernelClient } from '../kernel/kernelClient'
import {
  NATIVE_APPS,
  useOsStore,
  type AppId,
  type NativeAppId,
} from '../state/osStore'
import { AppIcon } from './AppIcon'

interface DockItem {
  appId: AppId
  name: string
  icon: string
  isCommunityWasm: boolean
  isCli?: boolean
  pkgId?: string
}

export interface FloatingDockProps {
  /** Optional callback to minimize all floating windows and focus the underlying Debian X11 VM canvas */
  onFocusDebianVm?: () => void
}

export const FloatingDock: React.FC<FloatingDockProps> = ({
  onFocusDebianVm,
}) => {
  const pinnedApps = useOsStore((s) => s.pinnedApps)
  const installedPackages = useOsStore((s) => s.installedPackages)
  const windows = useOsStore((s) => s.windows)
  const focusedWindowId = useOsStore((s) => s.focusedWindowId)
  const activeWorkspace = useOsStore((s) => s.activeWorkspace)
  const performanceMode = useOsStore((s) => s.settings.performanceMode)

  const openApp = useOsStore((s) => s.openApp)
  const focusWindow = useOsStore((s) => s.focusWindow)
  const toggleMinimizeWindow = useOsStore((s) => s.toggleMinimizeWindow)

  const { nativeItems, communityItems } = useMemo(() => {
    const nativeList: DockItem[] = []
    for (const id of pinnedApps) {
      if (!id.startsWith('wasm:')) {
        const meta = NATIVE_APPS[id as NativeAppId]
        if (meta) {
          nativeList.push({
            appId: meta.id,
            name: meta.name,
            icon: meta.icon,
            isCommunityWasm: false,
          })
        }
      }
    }

    const communityList: DockItem[] = installedPackages.map((pkg) => ({
      appId: `wasm:${pkg.id}`,
      name: `${pkg.name} (${pkg.version})`,
      icon: pkg.icon,
      isCommunityWasm: true,
      isCli: pkg.type === 'wasm-cli',
      pkgId: pkg.id,
    }))

    return { nativeItems: nativeList, communityItems: communityList }
  }, [pinnedApps, installedPackages])

  const hasVisibleWindow = useMemo(
    () =>
      Object.values(windows).some(
        (w) => w.workspace === activeWorkspace && !w.isMinimized
      ),
    [windows, activeWorkspace]
  )

  const handleFocusVm = () => {
    for (const w of Object.values(windows)) {
      if (w.workspace === activeWorkspace && !w.isMinimized) {
        toggleMinimizeWindow(w.id)
      }
    }
    onFocusDebianVm?.()
  }

  const handleDockClick = (item: DockItem) => {
    if (item.isCli && item.pkgId) {
      openApp('terminal')
      setTimeout(() => {
        kernelClient.sendCommandToTerminal(`${item.pkgId} "2^16 + sqrt(144)"`)
      }, 120)
      return
    }

    const winId = `win-${item.appId}`
    const existing = windows[winId]
    if (existing) {
      if (
        focusedWindowId === winId &&
        !existing.isMinimized &&
        existing.workspace === activeWorkspace
      ) {
        toggleMinimizeWindow(winId)
      } else {
        openApp(item.appId)
        focusWindow(winId)
      }
    } else {
      openApp(item.appId)
    }
  }

  return (
    <div
      id="neo-floating-dock"
      className="fixed bottom-2.5 left-1/2 z-[8900] -translate-x-1/2 max-w-[calc(100vw-16px)] select-none"
    >
      <nav
        aria-label="StrataOS Dock"
        className={`flex items-center gap-1.5 overflow-x-auto rounded-2xl border border-white/[0.08] px-2.5 py-1.5 shadow-[0_18px_48px_rgba(0,0,0,0.65)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
          performanceMode
            ? 'bg-[#27272A]'
            : 'bg-[#27272A]/85 backdrop-blur-[16px]'
        }`}
      >
        {/* Primary Ubuntu 26.04 Wayland VM Surface Anchor */}
        <button
          id="dock-item-debian-vm"
          type="button"
          onClick={handleFocusVm}
          aria-label="Ubuntu 26.04 Wayland Desktop"
          title="Ubuntu 26.04 Wayland Desktop (LXQt 2.3)"
          className={`group relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition-all duration-150 cursor-pointer ${
            !hasVisibleWindow
              ? 'border-[#38BDF8]/45 bg-[#38BDF8]/15 text-[#38BDF8]'
              : 'border-white/[0.08] bg-[#1F1F1F]/75 text-zinc-300 hover:border-[#38BDF8]/35 hover:text-zinc-100'
          }`}
        >
          <Monitor className="h-4 w-4" />
          <span className="pointer-events-none hidden md:block absolute -top-9 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg border border-white/[0.08] bg-[#27272A]/95 px-2 py-0.5 text-[11px] font-medium text-zinc-100 opacity-0 shadow-lg transition-opacity group-hover:opacity-100">
            Ubuntu Wayland
          </span>
          <span
            className={`absolute bottom-1 h-1 rounded-full transition-all ${
              !hasVisibleWindow ? 'w-3.5 bg-[#38BDF8]' : 'w-1.5 bg-emerald-400'
            }`}
          />
        </button>

        <div className="mx-0.5 h-6 w-px shrink-0 bg-white/[0.08]" />

        {nativeItems.map((item) => {
          const winId = `win-${item.appId}`
          const win = windows[winId]
          const isRunning = Boolean(win)
          const isFocused = focusedWindowId === winId && !win?.isMinimized

          return (
            <button
              key={item.appId}
              id={`dock-item-${item.appId}`}
              type="button"
              aria-label={item.name}
              onClick={() => handleDockClick(item)}
              className={`group relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition-all duration-150 cursor-pointer ${
                isFocused
                  ? 'border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#38BDF8]'
                  : isRunning
                    ? 'border-white/[0.08] bg-[#1F1F1F]/90 text-zinc-100 hover:border-white/15'
                    : 'border-transparent bg-[#1F1F1F]/55 text-zinc-400 hover:border-white/[0.08] hover:bg-[#1F1F1F]/85 hover:text-zinc-100'
              }`}
              title={item.name}
            >
              <AppIcon
                name={item.icon}
                appId={item.appId}
                className="h-4 w-4"
              />
              <span className="pointer-events-none hidden md:block absolute -top-9 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg border border-white/[0.08] bg-[#27272A]/95 px-2 py-0.5 text-[11px] font-medium text-zinc-100 opacity-0 shadow-lg transition-opacity group-hover:opacity-100">
                {item.name}
              </span>
              {isRunning && (
                <span
                  className={`absolute bottom-1 h-1 rounded-full transition-all ${
                    isFocused ? 'w-3.5 bg-[#38BDF8]' : 'w-1.5 bg-zinc-400'
                  }`}
                />
              )}
            </button>
          )
        })}

        {communityItems.length > 0 && (
          <>
            <div className="mx-0.5 h-6 w-px shrink-0 bg-white/[0.08]" />
            {communityItems.map((item) => {
              const winId = `win-${item.appId}`
              const win = windows[winId]
              const isRunning = Boolean(win)
              const isFocused = focusedWindowId === winId && !win?.isMinimized

              return (
                <button
                  key={item.appId}
                  id={`dock-item-${item.appId}`}
                  type="button"
                  aria-label={item.name}
                  onClick={() => handleDockClick(item)}
                  className={`group relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition-all duration-150 cursor-pointer ${
                    isFocused
                      ? 'border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#38BDF8]'
                      : isRunning
                        ? 'border-emerald-500/30 bg-[#1F1F1F]/90 text-emerald-300'
                        : 'border-white/[0.08] bg-[#1F1F1F]/65 text-[#38BDF8]'
                  }`}
                  title={item.name}
                >
                  <AppIcon name={item.icon} className="h-4 w-4" />
                  <span
                    className={`absolute bottom-1 h-1 rounded-full transition-all ${
                      isFocused ? 'w-3.5 bg-[#38BDF8]' : 'w-1.5 bg-emerald-400'
                    }`}
                  />
                </button>
              )
            })}
          </>
        )}
      </nav>
    </div>
  )
}
