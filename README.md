# StrataOS — 64-Bit Ubuntu 26.04 Wayland + LXQt 2.3 Graphite Browser OS

<p align="center">
  <strong>Boot a pure 64-bit (<code>amd64</code>) Ubuntu 26.04 LTS ("Resolute Raccoon") Wayland desktop with LXQt 2.3 Graphite + <code>labwc</code> + Neo Interface directly inside one browser tab — accelerated by a Rust SIMD128 WebAssembly Supervisor, OPFS <code>createSyncAccessHandle()</code> disk caching, a 120Hz+ <code>OffscreenCanvas</code> + WebGPU dirty-rect compositor, lazy Python/C/C++/Lua Wasm workers, and installable offline PWA support. $0 backend cost on static Cloudflare Pages.</strong>
</p>

<p align="center">
  <a href="https://strata-os.pages.dev"><img src="https://img.shields.io/badge/Live_Ubuntu_26.04_Wayland-Cloudflare_Pages-38bdf8?style=for-the-badge&logo=ubuntu&logoColor=ffffff" alt="Live Ubuntu 26.04 Wayland" /></a>
  <a href="https://strata-os.pages.dev/?boot=uefi"><img src="https://img.shields.io/badge/Try_StrataUEFI-BIOS_Setup-10b981?style=for-the-badge" alt="Try StrataUEFI" /></a>
  <a href="https://strata-os.pages.dev/?boot=tty"><img src="https://img.shields.io/badge/CLI_Recovery-unkernel_Linux_7.3-38bdf8?style=for-the-badge" alt="CLI Recovery" /></a>
  <a href="https://github.com/Maor-404/StrataOS/actions/workflows/build-ubuntu-rootfs.yml"><img src="https://img.shields.io/badge/Rootfs_Builder-GitHub_Actions-24292e?style=for-the-badge&logo=githubactions&logoColor=ffffff" alt="Rootfs Builder" /></a>
</p>

---

## Architecture

```mermaid
flowchart TD
    subgraph Supervisor["Rust WASM Performance Supervisor (crates/strata-supervisor)"]
        Tier["Host Tier Profiler (+simd128)<br/>Desktop120Hz • MobileTouch • SchoolSafe"]
        Watchdog["Heartbeat & Heap Pressure Watchdog<br/>Throttles prefetch / cleanly recovers workers"]
    end

    subgraph Display["120Hz+ Wayland -> WebGPU Compositor"]
        SHM["SharedArrayBuffer wl_shm + SPSC Atomics Ring"]
        WebGPU["OffscreenCanvas + WebGPU WGSL Dirty-Rect Blitter<br/>(VSync / Uncapped MessageChannel Pacing)"]
    end

    subgraph Runtimes["Zero-Backend Polyglot Wasm Workers & Kernel"]
        Kernel["unkernel Linux 7.3.4 (4ms PTY Batching)"]
        Langs["Pyodide Python 3 • YoWASP Clang C/C++ • Wasmoon Lua 5.4"]
    end

    subgraph Edge["Cloudflare Pages + GitHub Releases"]
        SW["Offline PWA & COOP/COEP Range Cache Shield (public/sw.js)"]
        CF["Pages Functions (/rootfs/* HTTP 206 Proxy & GitHub OAuth Admin Gate)"]
        GH["GitHub Release rootfs-latest<br/>ubuntu_26_04_lxqt_wayland_amd64.ext2 + alpine_schoolsafe_amd64.ext2"]
    end

    Tier --> Display
    Tier --> OPFS["OPFS SyncAccessHandle Block Cache"]
    Watchdog --> Display
    Kernel <-->|"Shared OPFS /home/strata"| Langs
    OPFS <--> SW --> CF <--> GH
```

---

## Core Components

- **Pure 64-Bit Ubuntu 26.04 + LXQt 2.3 Wayland ([`dockerfiles/ubuntu_resolute_lxqt/Dockerfile`](./dockerfiles/ubuntu_resolute_lxqt/Dockerfile)) & SchoolSafe Alpine ([`dockerfiles/alpine_schoolsafe/Dockerfile`](./dockerfiles/alpine_schoolsafe/Dockerfile)):**
  - `ubuntu:26.04` (`linux/amd64`) with LXQt 2.3 Graphite + `Papirus-Dark` + `labwc` Wayland compositor + `fancymenu` dock + `qterminal`, `pcmanfm-qt`, `featherpad`, `lximage-qt`, `btop`, `fastfetch`, `neovim`, `python3`, `git`, `mpv`, `falkon`, strictly verified against bloat via [`scripts/optimize_rootfs.py`](./scripts/optimize_rootfs.py).
- **Automated Cloud `.ext2` Builder ([`.github/workflows/build-ubuntu-rootfs.yml`](./.github/workflows/build-ubuntu-rootfs.yml)):**
  - Builds 64-bit Ubuntu 26.04 and Alpine SchoolSafe rootfs images with `docker buildx build --platform=linux/amd64`, enforces Zero-Bloat rules, packs ext2 + gzip artifacts under Cloudflare limits, and publishes to GitHub Release `rootfs-latest`.
- **Rust WASM Supervisor & PWA Range Shield ([`crates/strata-supervisor/`](./crates/strata-supervisor/), [`public/sw.js`](./public/sw.js)):**
  - Assigns runtime resource tiers (`Desktop120Hz`, `MobileTouch`, `SchoolSafe`), monitors worker heartbeats and heap pressure, and caches `/rootfs/*` HTTP `Range` chunks with strict `COOP`/`COEP` headers preserved.
- **Zero-Backend Multi-Language Wasm Workers ([`src/runtimes/`](./src/runtimes/)):**
  - Lazy-loads Python 3 (Pyodide), C/C++ (YoWASP Clang + WASI preview1), and Lua 5.4 (Wasmoon) inside Web Workers backed by shared OPFS `/home/strata` files and a 10-second infinite-loop kill switch.
- **Enterprise GitHub OAuth Owner Admin Gate ([`functions/api/admin/`](./functions/api/admin/)):**
  - Fail-closed `HttpOnly; Secure; SameSite=Strict` HMAC session verified against `OWNER_GITHUB_ID`, keeping admin controls off client UI (`strata --unlock` CLI trigger only).

---

## Local Development

```bash
npm install
npm run build:supervisor
npm run dev
```

Build and preview the production bundle locally:

```bash
npm run build
npm run preview
```

---

## License

Released under the [MIT License](./LICENSE). Third-party notices are documented in [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
