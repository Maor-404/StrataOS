export interface StrataDistroConfig {
  osName: string
  version: string
  codename: string
  releaseTitle: string
  kernelRelease: string
  defaultTheme: {
    desktopBase: string
    windowSurface: string
    elevatedPanel: string
    borderHairline: string
    accentColor: 'cyan' | 'emerald' | 'amber' | 'sky' | 'rose'
    wallpaper:
      | 'debian-swirl'
      | 'obsidian-grid'
      | 'carbon-slate'
      | 'midnight-aurora'
      | 'deep-abyss'
      | 'lxqt-frost'
      | 'webgpu-compute'
  }
  registryUrl: string
  pinnedDockApps: string[]
  startupApps: string[]
  enableUEFI: boolean
  uefiPostDelayMs: number
  enableWebGPUExclusive: boolean
  repoUrl: string
  liveDemoUrl: string
}

/**
 * One-File Distro Configuration for StrataOS v1.0.0 ("Bedrock").
 * Forkers and remixers can customize the entire Web OS branding, boot flow,
 * package registry URL, and default pinned apps in this single file.
 */
export const STRATA_CONFIG: StrataDistroConfig = {
  osName: 'StrataOS',
  version: '1.0.0',
  codename: 'Resolute',
  releaseTitle: 'StrataOS v1.0.0 — Ubuntu 26.04 (LXQt 2.3 Wayland)',
  kernelRelease: 'Ubuntu 26.04 LTS • 64-Bit Wayland + unkernel 7.3',
  defaultTheme: {
    desktopBase: '#1F1F1F',
    windowSurface: 'rgba(39, 39, 42, 0.85)',
    elevatedPanel: '#27272A',
    borderHairline: 'rgba(255, 255, 255, 0.08)',
    accentColor: 'sky',
    wallpaper: 'obsidian-grid',
  },
  registryUrl: '/registry/index.json',
  pinnedDockApps: [
    'terminal',
    'code',
    'studio',
    'store',
    'files',
    'copilot',
    'gpu-studio',
    'bytescope',
    'monitor',
    'settings',
  ],
  startupApps: ['terminal'],
  enableUEFI: true,
  uefiPostDelayMs: 1500,
  enableWebGPUExclusive: true,
  repoUrl: 'https://github.com/Maor-404/StrataOS',
  liveDemoUrl: 'https://strata-os.pages.dev',
}
