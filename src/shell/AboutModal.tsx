import { CheckCircle2, Cpu, HardDrive, Layers, Package, ShieldCheck, X } from 'lucide-react'
import React from 'react'
import { useOsStore } from '../state/osStore'
import { STRATA_CONFIG } from '../strata.config'

export const AboutModal: React.FC = () => {
  const isOpen = useOsStore((s) => s.aboutModalOpen)
  const setOpen = useOsStore((s) => s.setAboutModalOpen)
  const installedCount = useOsStore((s) => s.installedPackages.length)
  const nvram = useOsStore((s) => s.nvram)

  if (!isOpen) return null

  return (
    <div
      onClick={() => setOpen(false)}
      className="fixed inset-0 z-[9600] flex items-center justify-center bg-black/65 p-4 select-none backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-[#27272A]/90 backdrop-blur-[16px] p-5 text-zinc-100 shadow-2xl"
      >
        <div className="flex items-start justify-between border-b border-white/[0.08] pb-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#38BDF8]/40 bg-[#38BDF8]/15 text-[#38BDF8]">
              <Layers className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-zinc-100">
                {STRATA_CONFIG.releaseTitle}
              </h2>
              <p className="font-mono text-xs text-[#38BDF8]">
                64-Bit Ubuntu 26.04 Wayland + LXQt 2.3 Graphite
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close About StrataOS"
            onClick={() => setOpen(false)}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-2 text-xs">
          <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#1F1F1F]/80 px-3 py-2">
            <span className="flex items-center gap-2 text-zinc-400">
              <Cpu className="h-3.5 w-3.5 text-[#38BDF8]" /> Kernel &amp; Supervisor
            </span>
            <span className="font-mono text-zinc-200">
              unkernel Linux 7.3 + Rust SIMD128
            </span>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#1F1F1F]/80 px-3 py-2">
            <span className="flex items-center gap-2 text-zinc-400">
              <HardDrive className="h-3.5 w-3.5 text-emerald-400" /> Rootfs &amp; Storage
            </span>
            <span className="font-mono text-zinc-200">
              OPFS SyncAccessHandle + SW Shield
            </span>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#1F1F1F]/80 px-3 py-2">
            <span className="flex items-center gap-2 text-zinc-400">
              <Package className="h-3.5 w-3.5 text-amber-400" /> Polyglot Runtimes
            </span>
            <span className="font-mono text-zinc-200">
              Python / C / C++ / Lua Wasm ({installedCount} apps)
            </span>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#1F1F1F]/80 px-3 py-2">
            <span className="flex items-center gap-2 text-zinc-400">
              <ShieldCheck className="h-3.5 w-3.5 text-[#38BDF8]" /> StrataUEFI Firmware
            </span>
            <span className="font-mono text-zinc-200">
              v{STRATA_CONFIG.version} • Secure Boot {nvram.secureBoot ? 'ON' : 'OFF'}
            </span>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#1F1F1F]/80 px-3 py-2">
            <span className="flex items-center gap-2 text-zinc-400">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" /> Cross-Origin Isolation
            </span>
            <span className="font-mono text-emerald-300">
              {globalThis.crossOriginIsolated ? 'COOP/COEP Enabled (SAB)' : 'Inactive'}
            </span>
          </div>
        </div>

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#38BDF8] px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-sky-300 cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  )
}
