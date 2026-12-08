use wasm_bindgen::prelude::*;

fn escape_json_str(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c => out.push(c),
        }
    }
    out
}

#[wasm_bindgen]
pub struct SupervisorWatchdog {
    vm_last_beat_ms: f64,
    renderer_last_beat_ms: f64,
    vm_active: bool,
    renderer_active: bool,
    ram_cap_mib: f64,
    stall_threshold_ms: f64,
    high_pressure_streak: u32,
}

#[wasm_bindgen]
impl SupervisorWatchdog {
    #[wasm_bindgen(constructor)]
    pub fn new(ram_cap_mib: u32, stall_threshold_ms: f64) -> SupervisorWatchdog {
        let cap = (ram_cap_mib.max(256)) as f64;
        let threshold = if stall_threshold_ms.is_finite() && stall_threshold_ms >= 2000.0 {
            stall_threshold_ms
        } else {
            8000.0
        };
        SupervisorWatchdog {
            vm_last_beat_ms: 0.0,
            renderer_last_beat_ms: 0.0,
            vm_active: false,
            renderer_active: false,
            ram_cap_mib: cap,
            stall_threshold_ms: threshold,
            high_pressure_streak: 0,
        }
    }

    pub fn record_vm_heartbeat(&mut self, now_ms: f64) {
        self.vm_last_beat_ms = now_ms;
        self.vm_active = true;
    }

    pub fn record_renderer_heartbeat(&mut self, now_ms: f64) {
        self.renderer_last_beat_ms = now_ms;
        self.renderer_active = true;
    }

    pub fn set_active(&mut self, vm_active: bool, renderer_active: bool) {
        self.vm_active = vm_active;
        self.renderer_active = renderer_active;
    }

    pub fn set_ram_cap(&mut self, ram_cap_mib: u32) {
        self.ram_cap_mib = (ram_cap_mib.max(256)) as f64;
    }

    pub fn evaluate(&mut self, now_ms: f64, used_heap_mib: f64, heap_limit_mib: f64) -> String {
        let effective_limit = if heap_limit_mib.is_finite() && heap_limit_mib > 0.0 {
            self.ram_cap_mib.min(heap_limit_mib)
        } else {
            self.ram_cap_mib
        };

        let pressure_ratio = if used_heap_mib.is_finite() && used_heap_mib > 0.0 && effective_limit > 0.0 {
            (used_heap_mib / effective_limit).min(2.0)
        } else {
            0.0
        };

        if pressure_ratio >= 0.90 {
            self.high_pressure_streak = self.high_pressure_streak.saturating_add(1);
        } else {
            self.high_pressure_streak = 0;
        }

        let vm_stalled = self.vm_active
            && self.vm_last_beat_ms > 0.0
            && (now_ms - self.vm_last_beat_ms) > self.stall_threshold_ms;
        let renderer_stalled = self.renderer_active
            && self.renderer_last_beat_ms > 0.0
            && (now_ms - self.renderer_last_beat_ms) > self.stall_threshold_ms;

        let (status, prefetch_allowed, reason): (&str, bool, String) = if self.high_pressure_streak >= 3
            || vm_stalled
        {
            if vm_stalled {
                (
                    "RestartVmBeforeOom",
                    false,
                    format!(
                        "VM worker heartbeat stalled for {:.0}ms",
                        now_ms - self.vm_last_beat_ms
                    ),
                )
            } else {
                (
                    "RestartVmBeforeOom",
                    false,
                    format!(
                        "Sustained heap pressure ({:.0}% of {:.0} MiB cap)",
                        pressure_ratio * 100.0,
                        effective_limit
                    ),
                )
            }
        } else if renderer_stalled {
            (
                "RestartRenderer",
                false,
                format!(
                    "Compositor renderer stalled for {:.0}ms",
                    now_ms - self.renderer_last_beat_ms
                ),
            )
        } else if pressure_ratio >= 0.72 {
            (
                "ThrottlePrefetch",
                false,
                format!(
                    "Heap pressure {:.0}% >= 72%; throttling OPFS prefetch",
                    pressure_ratio * 100.0
                ),
            )
        } else {
            ("Healthy", true, String::from("All workers nominal"))
        };

        format!(
            "{{\"status\":\"{}\",\"pressureRatio\":{:.3},\"prefetchAllowed\":{},\"reason\":\"{}\"}}",
            status,
            pressure_ratio,
            prefetch_allowed,
            escape_json_str(&reason)
        )
    }
}
