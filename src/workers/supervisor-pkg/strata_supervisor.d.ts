/* tslint:disable */
/* eslint-disable */

export class SupervisorWatchdog {
    free(): void;
    [Symbol.dispose](): void;
    evaluate(now_ms: number, used_heap_mib: number, heap_limit_mib: number): string;
    constructor(ram_cap_mib: number, stall_threshold_ms: number);
    record_renderer_heartbeat(now_ms: number): void;
    record_vm_heartbeat(now_ms: number): void;
    set_active(vm_active: boolean, renderer_active: boolean): void;
    set_ram_cap(ram_cap_mib: number): void;
}

export function evaluate_host_profile(device_memory_gib: number, hardware_concurrency: number, has_webgpu: boolean, adapter_info: string, is_fallback_adapter: boolean, has_touch: boolean, viewport_width: number, forced_tier: string, ram_override_mib: number, force_alpine: boolean): string;

export function is_simd128_enabled(): boolean;

export function simd_hash_blocks(data: Uint8Array | number[]): number;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_supervisorwatchdog_free: (a: number, b: number) => void;
    readonly evaluate_host_profile: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number) => [number, number];
    readonly is_simd128_enabled: () => number;
    readonly simd_hash_blocks: (a: number, b: number) => number;
    readonly supervisorwatchdog_evaluate: (a: number, b: number, c: number, d: number) => [number, number];
    readonly supervisorwatchdog_new: (a: number, b: number) => number;
    readonly supervisorwatchdog_record_renderer_heartbeat: (a: number, b: number) => void;
    readonly supervisorwatchdog_record_vm_heartbeat: (a: number, b: number) => void;
    readonly supervisorwatchdog_set_active: (a: number, b: number, c: number) => void;
    readonly supervisorwatchdog_set_ram_cap: (a: number, b: number) => void;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
