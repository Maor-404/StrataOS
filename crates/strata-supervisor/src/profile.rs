use wasm_bindgen::prelude::*;

use crate::is_simd128_enabled;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RuntimeTier {
    SchoolSafe,
    MobileTouch,
    Desktop120Hz,
}

impl RuntimeTier {
    pub fn as_str(&self) -> &'static str {
        match self {
            RuntimeTier::SchoolSafe => "SchoolSafe",
            RuntimeTier::MobileTouch => "MobileTouch",
            RuntimeTier::Desktop120Hz => "Desktop120Hz",
        }
    }

    pub fn from_forced(s: &str) -> Option<Self> {
        match s.trim() {
            "SchoolSafe" => Some(RuntimeTier::SchoolSafe),
            "MobileTouch" => Some(RuntimeTier::MobileTouch),
            "Desktop120Hz" => Some(RuntimeTier::Desktop120Hz),
            _ => None,
        }
    }
}

pub fn is_software_gpu_adapter(has_webgpu: bool, adapter_info: &str, is_fallback_adapter: bool) -> bool {
    if !has_webgpu || is_fallback_adapter {
        return true;
    }
    let lower = adapter_info.to_ascii_lowercase();
    lower.contains("swiftshader")
        || lower.contains("llvmpipe")
        || lower.contains("software")
        || lower.contains("microsoft basic render")
        || lower.contains("lavapipe")
}

pub fn evaluate_profile_json(
    device_memory_gib: f64,
    hardware_concurrency: u32,
    has_webgpu: bool,
    adapter_info: &str,
    is_fallback_adapter: bool,
    has_touch: bool,
    viewport_width: u32,
    forced_tier: &str,
    ram_override_mib: u32,
    force_alpine: bool,
) -> String {
    let mem_gib = if device_memory_gib.is_finite() && device_memory_gib > 0.0 {
        device_memory_gib
    } else {
        4.0
    };
    let cores = hardware_concurrency.max(1);
    let software_gpu = is_software_gpu_adapter(has_webgpu, adapter_info, is_fallback_adapter);
    let hardware_gpu = has_webgpu && !software_gpu;

    let forced = RuntimeTier::from_forced(forced_tier);
    let tier = if let Some(ft) = forced {
        ft
    } else if viewport_width < 768 || (has_touch && viewport_width < 1024 && mem_gib > 2.0) {
        RuntimeTier::MobileTouch
    } else if mem_gib <= 4.0 || cores <= 2 || !hardware_gpu {
        RuntimeTier::SchoolSafe
    } else {
        RuntimeTier::Desktop120Hz
    };

    let (mut ram_cap_mib, opfs_chunk_cap_mib, wayland_shm_pool_mib, renderer_backend, mut rootfs_target, uncapped_fps, mobile_tabbed_ui, prefetch_allowed) =
        match tier {
            RuntimeTier::SchoolSafe => {
                let ram = if mem_gib <= 2.0 { 256 } else { 512 };
                let opfs = if mem_gib <= 2.0 { 48 } else { 96 };
                let shm = if mem_gib <= 2.0 { 8 } else { 16 };
                (
                    ram,
                    opfs,
                    shm,
                    "canvas2d",
                    "alpine-schoolsafe",
                    false,
                    viewport_width < 768,
                    false,
                )
            }
            RuntimeTier::MobileTouch => {
                let ram = if mem_gib <= 2.0 {
                    512
                } else if mem_gib <= 4.0 {
                    768
                } else {
                    1024
                };
                let opfs = if mem_gib <= 4.0 { 96 } else { 144 };
                let shm = if mem_gib <= 4.0 { 12 } else { 16 };
                let renderer = if hardware_gpu { "webgpu" } else { "canvas2d" };
                let rootfs = if mem_gib <= 2.0 {
                    "alpine-schoolsafe"
                } else {
                    "ubuntu-26.04-amd64"
                };
                (
                    ram,
                    opfs,
                    shm,
                    renderer,
                    rootfs,
                    hardware_gpu,
                    true,
                    mem_gib >= 4.0,
                )
            }
            RuntimeTier::Desktop120Hz => {
                let ram = if mem_gib >= 16.0 {
                    2048
                } else if mem_gib >= 8.0 {
                    1536
                } else {
                    1024
                };
                let opfs = if mem_gib >= 8.0 { 256 } else { 192 };
                let shm = if mem_gib >= 8.0 { 32 } else { 24 };
                let renderer = if hardware_gpu { "webgpu" } else { "canvas2d" };
                (
                    ram,
                    opfs,
                    shm,
                    renderer,
                    "ubuntu-26.04-amd64",
                    true,
                    false,
                    true,
                )
            }
        };

    if force_alpine {
        rootfs_target = "alpine-schoolsafe";
    }
    if ram_override_mib >= 256 {
        ram_cap_mib = ram_override_mib.min(4096);
    }

    let simd128_active = is_simd128_enabled();

    format!(
        "{{\"tier\":\"{}\",\"ramCapMiB\":{},\"opfsChunkCapMiB\":{},\"waylandShmPoolMiB\":{},\"rendererBackend\":\"{}\",\"rootfsTarget\":\"{}\",\"uncappedFps\":{},\"mobileTabbedUi\":{},\"prefetchAllowed\":{},\"simd128Active\":{},\"softwareGpuDetected\":{}}}",
        tier.as_str(),
        ram_cap_mib,
        opfs_chunk_cap_mib,
        wayland_shm_pool_mib,
        renderer_backend,
        rootfs_target,
        uncapped_fps,
        mobile_tabbed_ui,
        prefetch_allowed,
        simd128_active,
        software_gpu
    )
}

#[wasm_bindgen]
#[allow(clippy::too_many_arguments)]
pub fn evaluate_host_profile(
    device_memory_gib: f64,
    hardware_concurrency: u32,
    has_webgpu: bool,
    adapter_info: &str,
    is_fallback_adapter: bool,
    has_touch: bool,
    viewport_width: u32,
    forced_tier: &str,
    ram_override_mib: u32,
    force_alpine: bool,
) -> String {
    evaluate_profile_json(
        device_memory_gib,
        hardware_concurrency,
        has_webgpu,
        adapter_info,
        is_fallback_adapter,
        has_touch,
        viewport_width,
        forced_tier,
        ram_override_mib,
        force_alpine,
    )
}
