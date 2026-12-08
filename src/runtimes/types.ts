export type RuntimeLanguage = 'python' | 'c' | 'cpp' | 'lua'

export interface RuntimeExecRequest {
  language: RuntimeLanguage
  code: string
  filename?: string
  args?: string[]
  timeoutMs?: number
}

export interface RuntimeExecResult {
  ok: boolean
  language: RuntimeLanguage
  exitCode: number
  stdout: string
  stderr: string
  durationMs: number
  timedOut: boolean
  engineLabel: string
  filesUpdated: string[]
}

export interface RuntimeWorkerOutbound {
  id: number
  type: 'result' | 'stdout' | 'stderr' | 'status'
  ok?: boolean
  exitCode?: number
  stdout?: string
  stderr?: string
  engineLabel?: string
  updatedFiles?: Record<string, string>
  error?: string
}

export function detectRuntimeLanguage(filePath: string): RuntimeLanguage | null {
  const lower = filePath.trim().toLowerCase()
  if (lower.endsWith('.py')) return 'python'
  if (lower.endsWith('.cpp') || lower.endsWith('.cc') || lower.endsWith('.cxx')) return 'cpp'
  if (lower.endsWith('.c')) return 'c'
  if (lower.endsWith('.lua')) return 'lua'
  return null
}
