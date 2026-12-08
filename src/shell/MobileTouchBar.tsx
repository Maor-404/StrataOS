/**
 * Collapsible Mobile Touch Key Bar (`src/shell/MobileTouchBar.tsx`)
 *
 * Designed for phones, tablets, and touchscreen Chromebooks (`<1024px` or coarse pointer):
 * - Sticky modifier toggles (`Ctrl`, `Alt`) + instant terminal/X11 keys (`Esc`, `Tab`, `↑`, `↓`, `←`, `→`).
 * - Soft-keyboard toggle backed by a hidden `<input inputMode="text">` that opens the mobile OS IME
 *   and forwards typed characters, `Backspace`, and `Enter` straight into the active terminal or Linux X11 VM!
 * - Every button meets or exceeds `44×44px` (`min-h-[44px] min-w-[44px]`).
 */

import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Keyboard,
} from 'lucide-react'
import React, { useCallback, useEffect, useRef, useState } from 'react'

export interface MobileKeyStroke {
  key: string
  code: string
  keyCode: number
  ansi: string
  ctrlKey: boolean
  altKey: boolean
}

function dispatchSyntheticLinuxKey(stroke: MobileKeyStroke): void {
  // 1. Broadcast custom event so StrataTerminal (xterm) or WaylandViewport can consume ANSI directly
  window.dispatchEvent(
    new CustomEvent<MobileKeyStroke>('strata:mobile-key', { detail: stroke })
  )

  // 2. Also dispatch native KeyboardEvent to focused canvas/textarea or active element
  const kmsTextarea = document.querySelector<HTMLTextAreaElement>(
    'textarea:not([data-strata-ime="true"])'
  )
  const target: EventTarget =
    kmsTextarea || document.activeElement || document.body

  for (const type of ['keydown', 'keyup'] as const) {
    const ev = new KeyboardEvent(type, {
      key: stroke.key,
      code: stroke.code,
      keyCode: stroke.keyCode,
      which: stroke.keyCode,
      ctrlKey: stroke.ctrlKey,
      altKey: stroke.altKey,
      bubbles: true,
      cancelable: true,
    })
    target.dispatchEvent(ev)
  }
}

export const MobileTouchBar: React.FC = () => {
  const [isMobileOrTouch, setIsMobileOrTouch] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false
    return (
      window.innerWidth < 1024 ||
      window.matchMedia?.('(pointer: coarse)').matches === true
    )
  })
  const [expanded, setExpanded] = useState(false)
  const [ctrlHeld, setCtrlHeld] = useState(false)
  const [altHeld, setAltHeld] = useState(false)
  const [imeActive, setImeActive] = useState(false)
  const [keyboardInsetPx, setKeyboardInsetPx] = useState(0)
  const imeInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    const check = () => {
      setIsMobileOrTouch(
        window.innerWidth < 1024 ||
          window.matchMedia?.('(pointer: coarse)').matches === true
      )
    }
    const updateViewport = () => {
      const vv = window.visualViewport
      if (!vv) {
        setKeyboardInsetPx(0)
        return
      }
      const inset = Math.max(0, window.innerHeight - (vv.height + vv.offsetTop))
      setKeyboardInsetPx(inset > 24 ? Math.round(inset) : 0)
    }
    updateViewport()
    window.addEventListener('resize', check)
    window.visualViewport?.addEventListener('resize', updateViewport)
    window.visualViewport?.addEventListener('scroll', updateViewport)
    return () => {
      window.removeEventListener('resize', check)
      window.visualViewport?.removeEventListener('resize', updateViewport)
      window.visualViewport?.removeEventListener('scroll', updateViewport)
    }
  }, [])

  const sendSpecialKey = useCallback(
    (key: string, code: string, keyCode: number, baseAnsi: string) => {
      let ansi = baseAnsi
      if (ctrlHeld && key.length === 1) {
        const upper = key.toUpperCase().charCodeAt(0)
        if (upper >= 64 && upper <= 95) {
          ansi = String.fromCharCode(upper - 64)
        }
      } else if (altHeld) {
        ansi = `\x1b${baseAnsi}`
      }

      dispatchSyntheticLinuxKey({
        key,
        code,
        keyCode,
        ansi,
        ctrlKey: ctrlHeld,
        altKey: altHeld,
      })

      if (ctrlHeld) setCtrlHeld(false)
      if (altHeld) setAltHeld(false)
    },
    [ctrlHeld, altHeld]
  )

  const handleToggleSoftKeyboard = useCallback(() => {
    const input = imeInputRef.current
    if (!input) return
    if (imeActive) {
      input.blur()
      setImeActive(false)
    } else {
      setExpanded(true)
      input.focus()
      setImeActive(true)
    }
  }, [imeActive])

  const handleImeInput = (e: React.FormEvent<HTMLInputElement>) => {
    const el = e.currentTarget
    const val = el.value
    if (!val) return
    for (const ch of val) {
      const code = ch.charCodeAt(0)
      sendSpecialKey(ch, `Key${ch.toUpperCase()}`, code, ch)
    }
    el.value = ''
  }

  const handleImeKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      sendSpecialKey('Enter', 'Enter', 13, '\r')
    } else if (e.key === 'Backspace') {
      e.preventDefault()
      sendSpecialKey('Backspace', 'Backspace', 8, '\x7f')
    } else if (e.key === 'Tab') {
      e.preventDefault()
      sendSpecialKey('Tab', 'Tab', 9, '\t')
    } else if (e.key === 'Escape') {
      e.preventDefault()
      sendSpecialKey('Escape', 'Escape', 27, '\x1b')
    }
  }

  if (!isMobileOrTouch) return null

  return (
    <div
      id="neo-mobile-touch-bar"
      style={{ bottom: `${68 + keyboardInsetPx}px` }}
      className="fixed left-1/2 z-[8950] -translate-x-1/2 max-w-[calc(100vw-16px)] select-none"
    >
      {/* Hidden IME proxy input for native mobile soft keyboard */}
      <input
        ref={imeInputRef}
        data-strata-ime="true"
        type="text"
        inputMode="text"
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        aria-label="Mobile Linux Soft Keyboard Input"
        onInput={handleImeInput}
        onKeyDown={handleImeKeyDown}
        onBlur={() => setImeActive(false)}
        className="pointer-events-none fixed -top-20 left-0 h-1 w-1 opacity-0"
      />

      {!expanded ? (
        <div className="flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#27272A]/90 px-1.5 py-1 backdrop-blur-[16px] shadow-xl">
          <button
            id="btn-mobile-kbd-expand"
            type="button"
            onClick={() => setExpanded(true)}
            aria-label="Expand Mobile Touch Keys"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-full px-3 text-xs font-medium text-zinc-200 hover:bg-white/[0.08] cursor-pointer"
          >
            <ChevronUp className="h-3.5 w-3.5 text-[#38BDF8]" />
            <span>Keys</span>
          </button>
          <button
            id="btn-mobile-soft-kbd-collapsed"
            type="button"
            onClick={handleToggleSoftKeyboard}
            aria-label="Toggle Soft Keyboard"
            className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full px-3 text-xs font-medium transition cursor-pointer ${
              imeActive
                ? 'bg-[#38BDF8]/20 text-[#38BDF8] border border-[#38BDF8]/40'
                : 'text-zinc-200 hover:bg-white/[0.08]'
            }`}
          >
            <Keyboard className="h-4 w-4 text-[#38BDF8]" />
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-1 overflow-x-auto rounded-2xl border border-white/[0.08] bg-[#27272A]/92 p-1.5 font-mono text-xs text-zinc-100 backdrop-blur-[16px] shadow-2xl [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <button
            id="btn-mobile-key-esc"
            type="button"
            onClick={() => sendSpecialKey('Escape', 'Escape', 27, '\x1b')}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#1F1F1F]/85 px-2.5 font-semibold text-zinc-200 active:bg-[#38BDF8]/25 cursor-pointer"
          >
            Esc
          </button>

          <button
            id="btn-mobile-key-ctrl"
            type="button"
            aria-pressed={ctrlHeld}
            onClick={() => setCtrlHeld((v) => !v)}
            className={`inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border px-2.5 font-semibold transition cursor-pointer ${
              ctrlHeld
                ? 'border-[#38BDF8] bg-[#38BDF8]/25 text-[#38BDF8]'
                : 'border-white/[0.08] bg-[#1F1F1F]/85 text-zinc-200'
            }`}
          >
            Ctrl
          </button>

          <button
            id="btn-mobile-key-alt"
            type="button"
            aria-pressed={altHeld}
            onClick={() => setAltHeld((v) => !v)}
            className={`inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border px-2.5 font-semibold transition cursor-pointer ${
              altHeld
                ? 'border-[#38BDF8] bg-[#38BDF8]/25 text-[#38BDF8]'
                : 'border-white/[0.08] bg-[#1F1F1F]/85 text-zinc-200'
            }`}
          >
            Alt
          </button>

          <button
            id="btn-mobile-key-tab"
            type="button"
            onClick={() => sendSpecialKey('Tab', 'Tab', 9, '\t')}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#1F1F1F]/85 px-2.5 font-semibold text-zinc-200 active:bg-[#38BDF8]/25 cursor-pointer"
          >
            Tab
          </button>

          <button
            id="btn-mobile-key-super"
            type="button"
            onClick={() => sendSpecialKey('Meta', 'MetaLeft', 91, '')}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#1F1F1F]/85 px-2.5 font-semibold text-[#38BDF8] active:bg-[#38BDF8]/25 cursor-pointer"
          >
            Super
          </button>

          <button
            id="btn-mobile-key-left"
            type="button"
            aria-label="Left Arrow"
            onClick={() => sendSpecialKey('ArrowLeft', 'ArrowLeft', 37, '\x1b[D')}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#1F1F1F]/85 text-zinc-200 active:bg-[#38BDF8]/25 cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>

          <button
            id="btn-mobile-key-down"
            type="button"
            aria-label="Down Arrow"
            onClick={() => sendSpecialKey('ArrowDown', 'ArrowDown', 40, '\x1b[B')}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#1F1F1F]/85 text-zinc-200 active:bg-[#38BDF8]/25 cursor-pointer"
          >
            <ArrowDown className="h-4 w-4" />
          </button>

          <button
            id="btn-mobile-key-up"
            type="button"
            aria-label="Up Arrow"
            onClick={() => sendSpecialKey('ArrowUp', 'ArrowUp', 38, '\x1b[A')}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#1F1F1F]/85 text-zinc-200 active:bg-[#38BDF8]/25 cursor-pointer"
          >
            <ArrowUp className="h-4 w-4" />
          </button>

          <button
            id="btn-mobile-key-right"
            type="button"
            aria-label="Right Arrow"
            onClick={() => sendSpecialKey('ArrowRight', 'ArrowRight', 39, '\x1b[C')}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#1F1F1F]/85 text-zinc-200 active:bg-[#38BDF8]/25 cursor-pointer"
          >
            <ArrowRight className="h-4 w-4" />
          </button>

          <button
            id="btn-mobile-soft-kbd"
            type="button"
            aria-label="Toggle Soft Keyboard"
            aria-pressed={imeActive}
            onClick={handleToggleSoftKeyboard}
            className={`inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border px-2.5 transition cursor-pointer ${
              imeActive
                ? 'border-[#38BDF8] bg-[#38BDF8]/25 text-[#38BDF8]'
                : 'border-white/[0.08] bg-[#1F1F1F]/85 text-[#38BDF8]'
            }`}
          >
            <Keyboard className="h-4 w-4" />
          </button>

          <button
            id="btn-mobile-kbd-collapse"
            type="button"
            aria-label="Collapse Mobile Touch Bar"
            onClick={() => {
              imeInputRef.current?.blur()
              setImeActive(false)
              setExpanded(false)
            }}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#1F1F1F]/65 text-zinc-400 hover:text-zinc-100 cursor-pointer"
          >
            <ChevronDown className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  )
}
