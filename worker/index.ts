import { handleNewsProxyRequest } from "../functions/api/news.ts";

export interface CloudflareWorkerAssetsBinding {
  fetch(request: Request): Promise<Response>;
}

export interface CloudflareWorkerEnv {
  readonly ASSETS: CloudflareWorkerAssetsBinding;
}

/**
 * Cloudflare Worker entry point paired with Static Assets (`./dist-pwa`).
 * Static app shell files are served directly from Cloudflare's free CDN
 * without invoking this Worker; only `/api/news` runs here via
 * `run_worker_first` in `wrangler.jsonc` with strict SSRF & same-origin guards.
 */
export default {
  async fetch(request: Request, env: CloudflareWorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/news") {
      return handleNewsProxyRequest(request);
    }
    return env.ASSETS.fetch(request);
  },
};
