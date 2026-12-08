import { css } from '@codemirror/lang-css'
import { html } from '@codemirror/lang-html'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
import { python } from '@codemirror/lang-python'
import { Compartment, EditorState } from '@codemirror/state'
import { oneDark } from '@codemirror/theme-one-dark'
import { EditorView, keymap } from '@codemirror/view'
import { basicSetup } from 'codemirror'
import {
  CheckCircle2,
  Code2,
  FileCode,
  FolderOpen,
  Play,
  Save,
  Square,
  X,
} from 'lucide-react'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { kernelClient } from '../../kernel/kernelClient'
import {
  readSharedHomeSnapshot,
  STARTER_POLYGLOT_FILES,
  syncFileToSharedHome,
} from '../../runtimes/opfsHomeBridge'
import { detectRuntimeLanguage } from '../../runtimes/types'
import { universalRunner } from '../../runtimes/universalRunner'
import { useOsStore } from '../../state/osStore'

export interface StrataCodeProps {
  initialFilePath?: string
}

const QUICK_FILES = [
  '/home/strata/hello.py',
  '/home/strata/hello.c',
  '/home/strata/applet.lua',
  '/root/sysbench.sh',
  '/root/README.md',
  '/home/strata/strata-config.json',
]

function getLanguageExtension(filePath: string) {
  const lower = filePath.toLowerCase()
  if (lower.endsWith('.json')) return json()
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return markdown()
  if (lower.endsWith('.py') || lower.endsWith('.sh') || lower.endsWith('.lua')) return python()
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return html()
  if (lower.endsWith('.css')) return css()
  return javascript({ typescript: lower.endsWith('.ts') || lower.endsWith('.tsx') })
}

export const StrataCode: React.FC<StrataCodeProps> = ({ initialFilePath }) => {
  const openApp = useOsStore((s) => s.openApp)
  const kernelStatus = useOsStore((s) => s.kernelStatus)

  const [filePath, setFilePath] = useState(initialFilePath ?? '/home/strata/applet.lua')
  const [isDirty, setIsDirty] = useState(false)
  const [statusMsg, setStatusMsg] = useState('CodeMirror 6 • Polyglot Wasm Ready')
  const [cursorInfo, setCursorInfo] = useState({ line: 1, col: 1, length: 0 })

  const [runnerOpen, setRunnerOpen] = useState(false)
  const [runnerActive, setRunnerActive] = useState(false)
  const [runnerEngine, setRunnerEngine] = useState('Wasm Runtime')
  const [runnerOutput, setRunnerOutput] = useState('')
  const [runnerExitInfo, setRunnerExitInfo] = useState<string | null>(null)

  const editorHostRef = useRef<HTMLDivElement | null>(null)
  const editorViewRef = useRef<EditorView | null>(null)
  const langCompartmentRef = useRef(new Compartment())
  const loadPromiseRef = useRef<Promise<void> | null>(null)
  const filePathRef = useRef(filePath)
  filePathRef.current = filePath

  const saveCurrentFile = useCallback(async () => {
    const view = editorViewRef.current
    if (!view) return
    const text = view.state.doc.toString()
    const target = filePathRef.current
    try {
      await syncFileToSharedHome(target, text)
      if (kernelStatus === 'online') {
        await kernelClient.writeFileText(target, text).catch(() => {})
      }
      setIsDirty(false)
      setStatusMsg(`Saved ${target} (${text.length} bytes) to shared OPFS /home`)
    } catch (err) {
      setStatusMsg(`Save error: ${err instanceof Error ? err.message : String(err)}`)
    }
  }, [kernelStatus])

  const loadFileIntoEditor = useCallback(async (targetPath: string) => {
    let content: string | null = null
    const relName = targetPath.replace(/^\/+home\/strata\/+/, '')
    if (targetPath.startsWith('/home/strata/') && !relName.includes('/')) {
      const snap = await readSharedHomeSnapshot().catch(
        (): Record<string, string> => ({})
      )
      if (
        typeof snap[relName] === 'string' &&
        (snap[relName].length > 0 || !(relName in STARTER_POLYGLOT_FILES))
      ) {
        content = snap[relName]
      } else if (typeof STARTER_POLYGLOT_FILES[relName] === 'string') {
        content = STARTER_POLYGLOT_FILES[relName]
      }
    }

    if (content === null) {
      content = await kernelClient.readFileText(targetPath).catch(() => null)
    }

    if (content === null) {
      setStatusMsg(`Cannot open ${targetPath} (new file ready on Save)`)
      content = ''
    } else {
      setStatusMsg(`Opened ${targetPath}`)
    }

    setFilePath(targetPath)
    filePathRef.current = targetPath
    setIsDirty(false)

    const view = editorViewRef.current
    if (view) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: content },
        effects: langCompartmentRef.current.reconfigure(getLanguageExtension(targetPath)),
      })
    }
  }, [])

  // Initialize CodeMirror 6 instance
  useEffect(() => {
    const host = editorHostRef.current
    if (!host) return

    const saveKeymap = keymap.of([
      {
        key: 'Mod-s',
        preventDefault: true,
        run: () => {
          void saveCurrentFile()
          return true
        },
      },
    ])

    const updateListener = EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        setIsDirty(true)
      }
      if (update.selectionSet || update.docChanged) {
        const pos = update.state.selection.main.head
        const lineObj = update.state.doc.lineAt(pos)
        setCursorInfo({
          line: lineObj.number,
          col: pos - lineObj.from + 1,
          length: update.state.doc.length,
        })
      }
    })

    const customTheme = EditorView.theme({
      '&': {
        height: '100%',
        fontSize: '12.5px',
        backgroundColor: '#1F1F1F',
      },
      '.cm-scroller': {
        fontFamily: '"JetBrains Mono", "Fira Code", ui-monospace, monospace',
        lineHeight: '1.55',
      },
      '.cm-gutters': {
        backgroundColor: '#1F1F1F',
        borderRight: '1px solid rgba(255,255,255,0.08)',
        color: '#71717a',
      },
    })

    const bootTarget = initialFilePath ?? '/home/strata/applet.lua'
    const bootRel = bootTarget.replace(/^\/+home\/strata\/+/, '')
    const initialDoc = STARTER_POLYGLOT_FILES[bootRel] ?? ''

    const state = EditorState.create({
      doc: initialDoc,
      extensions: [
        basicSetup,
        oneDark,
        customTheme,
        saveKeymap,
        updateListener,
        langCompartmentRef.current.of(getLanguageExtension(filePathRef.current)),
      ],
    })

    const view = new EditorView({
      state,
      parent: host,
    })
    editorViewRef.current = view

    const p = loadFileIntoEditor(bootTarget)
    loadPromiseRef.current = p

    return () => {
      view.destroy()
      editorViewRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (initialFilePath && editorViewRef.current) {
      const p = loadFileIntoEditor(initialFilePath)
      loadPromiseRef.current = p
    }
  }, [initialFilePath, loadFileIntoEditor])

  const handleRunFile = async () => {
    if (loadPromiseRef.current) {
      await loadPromiseRef.current.catch(() => {})
    }
    await saveCurrentFile()
    const target = filePathRef.current
    const code = editorViewRef.current?.state.doc.toString() ?? ''
    const polyglotLang = detectRuntimeLanguage(target)

    if (polyglotLang) {
      setRunnerOpen(true)
      setRunnerActive(true)
      setRunnerOutput('')
      setRunnerExitInfo(null)
      setRunnerEngine(`Starting ${polyglotLang.toUpperCase()} worker...`)

      let streamedChars = 0
      const res = await universalRunner.execute(
        {
          language: polyglotLang,
          code,
          filename: target,
          timeoutMs: 10_000,
        },
        (stream, text) => {
          if (stream === 'status') {
            setRunnerEngine(text)
          } else {
            streamedChars += text.length
            setRunnerOutput((prev) => `${prev}${text}`)
          }
        }
      )

      setRunnerActive(false)
      setRunnerEngine(res.engineLabel)
      if (streamedChars === 0 && (res.stdout || res.stderr)) {
        setRunnerOutput(`${res.stdout}${res.stderr}`)
      }
      setRunnerExitInfo(
        res.timedOut
          ? `Killed by 10s Watchdog (${res.durationMs}ms)`
          : `Exit ${res.exitCode} • ${res.durationMs}ms`
      )
      return
    }

    openApp('terminal')
    setTimeout(() => {
      if (target.endsWith('.sh') || target.startsWith('/usr/local/bin/')) {
        kernelClient.sendCommandToTerminal(`sh "${target}"`)
      } else if (target.endsWith('.json')) {
        kernelClient.sendCommandToTerminal(`cat "${target}"`)
      } else {
        kernelClient.sendCommandToTerminal(`head -n 30 "${target}"`)
      }
    }, 140)
  }

  const activeLang = detectRuntimeLanguage(filePath)

  return (
    <div className="flex h-full flex-col bg-[#1F1F1F] text-zinc-100 select-none">
      {/* Top Editor Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#27272A]/90 px-3 py-2 text-xs">
        <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
          <Code2 className="h-4 w-4 text-[#38BDF8] shrink-0" />
          <input
            type="text"
            aria-label="Editor File Path"
            value={filePath}
            onChange={(e) => setFilePath(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void loadFileIntoEditor(filePath)}
            className="min-h-[44px] md:min-h-[30px] flex-1 rounded-lg border border-white/[0.08] bg-[#1F1F1F] px-2.5 py-1 font-mono text-xs text-zinc-100 focus:border-[#38BDF8] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void loadFileIntoEditor(filePath)}
            className="inline-flex min-h-[44px] md:min-h-[30px] items-center gap-1 rounded-lg bg-[#1F1F1F] border border-white/[0.08] px-3 py-1 text-xs text-zinc-200 hover:bg-white/[0.08] cursor-pointer"
          >
            <FolderOpen className="h-3.5 w-3.5 text-[#38BDF8]" /> Open
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            id="btn-code-save"
            type="button"
            onClick={() => void saveCurrentFile()}
            className={`inline-flex min-h-[44px] md:min-h-[30px] items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-medium transition cursor-pointer ${
              isDirty
                ? 'border-[#38BDF8]/50 bg-[#38BDF8]/20 text-[#38BDF8] hover:bg-[#38BDF8]/30'
                : 'border-white/[0.08] bg-[#1F1F1F] text-zinc-300 hover:bg-white/[0.08]'
            }`}
            title="Ctrl+S to Save"
          >
            <Save className="h-3.5 w-3.5" />
            Save {isDirty ? '*' : ''}
          </button>

          {runnerActive ? (
            <button
              id="btn-code-stop"
              type="button"
              onClick={() => universalRunner.killActiveRun()}
              className="inline-flex min-h-[44px] md:min-h-[30px] items-center gap-1.5 rounded-lg bg-rose-500/20 border border-rose-500/40 px-3 py-1 text-xs font-semibold text-rose-300 hover:bg-rose-500/30 cursor-pointer"
            >
              <Square className="h-3.5 w-3.5" /> Stop (10s Watchdog)
            </button>
          ) : (
            <button
              id="btn-code-run"
              type="button"
              onClick={() => void handleRunFile()}
              className="inline-flex min-h-[44px] md:min-h-[30px] items-center gap-1.5 rounded-lg bg-[#38BDF8] px-3 py-1 text-xs font-semibold text-[#090D16] hover:bg-sky-300 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              {activeLang ? `Run ${activeLang.toUpperCase()} (Wasm)` : 'Run in Terminal'}
            </button>
          )}
        </div>
      </div>

      {/* Quick Polyglot & System Files Strip */}
      <div className="flex items-center gap-1.5 border-b border-white/[0.08] bg-[#27272A]/60 px-3 py-1 overflow-x-auto text-[11px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 mr-1 shrink-0">
          Shared /home:
        </span>
        {QUICK_FILES.map((qf) => {
          const active = filePath === qf
          return (
            <button
              key={qf}
              type="button"
              onClick={() => void loadFileIntoEditor(qf)}
              className={`inline-flex min-h-[44px] md:min-h-[26px] shrink-0 items-center gap-1 rounded-lg px-2.5 py-0.5 font-mono transition cursor-pointer ${
                active
                  ? 'bg-[#38BDF8]/15 text-[#38BDF8] border border-[#38BDF8]/40'
                  : 'text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200'
              }`}
            >
              <FileCode className="h-3 w-3" />
              {qf.split('/').pop()}
            </button>
          )
        })}
      </div>

      {/* CodeMirror 6 Host Container */}
      <div ref={editorHostRef} className="flex-1 overflow-hidden bg-[#1F1F1F] select-text" />

      {/* Lazy-Loaded Multi-Language Wasm Output Drawer */}
      {runnerOpen && (
        <div
          id="strata-polyglot-output"
          className="flex h-44 shrink-0 flex-col border-t border-white/[0.08] bg-[#18181B]"
        >
          <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#27272A]/85 px-3 py-1 font-mono text-[11px]">
            <div className="flex items-center gap-2">
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  runnerActive ? 'bg-[#38BDF8] animate-pulse' : 'bg-emerald-400'
                }`}
              />
              <span className="text-[#38BDF8] font-medium">{runnerEngine}</span>
              {runnerExitInfo && <span className="text-zinc-400">• {runnerExitInfo}</span>}
            </div>
            <button
              type="button"
              aria-label="Close Output Drawer"
              onClick={() => setRunnerOpen(false)}
              className="inline-flex min-h-[44px] min-w-[44px] md:min-h-[22px] md:min-w-[22px] items-center justify-center rounded text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <pre className="flex-1 overflow-auto p-3 font-mono text-xs leading-relaxed text-zinc-200 whitespace-pre-wrap select-text">
            {runnerOutput || (runnerActive ? 'Executing inside isolated Web Worker...' : '(no output)')}
          </pre>
        </div>
      )}

      {/* Bottom Status Bar */}
      <div className="flex items-center justify-between border-t border-white/[0.08] bg-[#27272A]/85 px-3 py-1 font-mono text-[11px] text-zinc-400">
        <div className="flex items-center gap-2 truncate">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
          <span className="truncate">{statusMsg}</span>
        </div>
        <div className="flex items-center gap-4 shrink-0 tabular-nums">
          <span>
            Ln {cursorInfo.line}, Col {cursorInfo.col}
          </span>
          <span className="hidden sm:inline">{cursorInfo.length} chars</span>
          <span className="text-[#38BDF8]">UTF-8 • OPFS</span>
        </div>
      </div>
    </div>
  )
}
