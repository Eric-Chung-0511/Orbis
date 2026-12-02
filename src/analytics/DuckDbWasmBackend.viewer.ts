import { LightweightAnalyticsEngine } from "./LightweightAnalyticsEngine.ts";

/**
 * Viewer-mode build replacement for `DuckDbWasmBackend`.
 *
 * Swapped in exclusively when `VITE_APP_MODE=viewer` via Vite conditional alias
 * so static public deployments (e.g., Cloudflare Pages) bundle zero
 * WASM or Worker binaries while keeping the exact same `ISpatialQueryBackend`
 * contract and Studio build untouched.
 */
export class DuckDbWasmBackend extends LightweightAnalyticsEngine {}
