pub mod profile;
pub mod watchdog;

pub use profile::evaluate_host_profile;
pub use watchdog::SupervisorWatchdog;

use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn is_simd128_enabled() -> bool {
    cfg!(all(target_arch = "wasm32", target_feature = "simd128"))
}

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
#[wasm_bindgen]
pub fn simd_hash_blocks(data: &[u8]) -> u32 {
    use core::arch::wasm32::{i32x4_add, i32x4_extract_lane, i32x4_splat, v128, v128_load};

    let mut acc: v128 = i32x4_splat(0);
    let chunks = data.chunks_exact(16);
    let remainder = chunks.remainder();
    for chunk in chunks {
        // Safety: chunks_exact(16) guarantees 16 valid readable bytes; v128_load handles unaligned loads in wasm32.
        let vec = unsafe { v128_load(chunk.as_ptr() as *const v128) };
        acc = i32x4_add(acc, vec);
    }

    let mut hash = (i32x4_extract_lane::<0>(acc) as u32)
        ^ (i32x4_extract_lane::<1>(acc) as u32).rotate_left(7)
        ^ (i32x4_extract_lane::<2>(acc) as u32).rotate_left(13)
        ^ (i32x4_extract_lane::<3>(acc) as u32).rotate_left(19);

    for &b in remainder {
        hash = hash.wrapping_mul(16777619) ^ (b as u32);
    }
    hash
}

#[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
#[wasm_bindgen]
pub fn simd_hash_blocks(data: &[u8]) -> u32 {
    let mut hash: u32 = 2166136261;
    for &b in data {
        hash = hash.wrapping_mul(16777619) ^ (b as u32);
    }
    hash
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_profile_tiers() {
        let school = profile::evaluate_profile_json(4.0, 4, false, "", false, false, 1366, "", 0, false);
        assert!(school.contains("\"tier\":\"SchoolSafe\""));
        assert!(school.contains("\"rendererBackend\":\"canvas2d\""));

        let swiftshader =
            profile::evaluate_profile_json(16.0, 8, true, "Google SwiftShader", true, false, 1440, "", 0, false);
        assert!(swiftshader.contains("\"tier\":\"SchoolSafe\""));
        assert!(swiftshader.contains("\"softwareGpuDetected\":true"));

        let mobile = profile::evaluate_profile_json(6.0, 8, true, "Adreno GPU", false, true, 390, "", 0, false);
        assert!(mobile.contains("\"tier\":\"MobileTouch\""));
        assert!(mobile.contains("\"mobileTabbedUi\":true"));

        let desktop = profile::evaluate_profile_json(16.0, 8, true, "Apple M3", false, false, 1440, "", 0, false);
        assert!(desktop.contains("\"tier\":\"Desktop120Hz\""));
        assert!(desktop.contains("\"rendererBackend\":\"webgpu\""));
    }

    #[test]
    fn test_watchdog_transitions() {
        let mut wd = watchdog::SupervisorWatchdog::new(512, 8000.0);
        wd.record_vm_heartbeat(1000.0);
        wd.record_renderer_heartbeat(1000.0);

        let healthy = wd.evaluate(2000.0, 200.0, 1024.0);
        assert!(healthy.contains("\"status\":\"Healthy\""));

        let throttle = wd.evaluate(2500.0, 400.0, 1024.0);
        assert!(throttle.contains("\"status\":\"ThrottlePrefetch\""));

        let stalled = wd.evaluate(12000.0, 200.0, 1024.0);
        assert!(stalled.contains("\"status\":\"RestartVmBeforeOom\""));
    }
}
