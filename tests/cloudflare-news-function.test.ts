import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  handleNewsProxyRequest,
  isSameOriginNewsRequest,
  validateGoogleNewsRssTargetUrl,
} from "../functions/api/news.ts";
import { GoogleNewsRssClient } from "../src/services/news/GoogleNewsRssClient.ts";
import cloudflareWorker from "../worker/index.ts";

describe("Cloudflare Pages Function: /api/news SSRF & Anti-Abuse Guard", () => {
  it("allows canonical Google News RSS URLs and rejects all non-allowlisted or malformed URLs", () => {
    const valid =
      "https://news.google.com/rss/search?q=CTCI&hl=zh-TW&gl=TW&ceid=TW:zh-Hant";
    expect(validateGoogleNewsRssTargetUrl(valid)).toBe(valid);
    expect(validateGoogleNewsRssTargetUrl("https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en")).toContain(
      "https://news.google.com/rss",
    );

    const forbidden = [
      "",
      "http://news.google.com/rss",
      "https://news.google.com/articles/abc",
      "https://evil.example.com/rss",
      "http://169.254.169.254/latest/meta-data/",
      "https://user:pass@news.google.com/rss",
      "https://news.google.com:8443/rss",
    ];
    for (const candidate of forbidden) {
      expect(() => validateGoogleNewsRssTargetUrl(candidate)).toThrow();
    }
  });

  it("blocks cross-site hotlinking while permitting same-origin PWA requests", () => {
    const sameOriginReq = new Request(
      "https://orbis-app.pages.dev/api/news?url=https%3A%2F%2Fnews.google.com%2Frss",
      {
        headers: {
          "sec-fetch-site": "same-origin",
          referer: "https://orbis-app.pages.dev/",
        },
      },
    );
    expect(isSameOriginNewsRequest(sameOriginReq)).toBe(true);

    const crossSiteReq = new Request(
      "https://orbis-app.pages.dev/api/news?url=https%3A%2F%2Fnews.google.com%2Frss",
      {
        headers: {
          "sec-fetch-site": "cross-site",
          origin: "https://attacker.example.com",
        },
      },
    );
    expect(isSameOriginNewsRequest(crossSiteReq)).toBe(false);

    const foreignRefererReq = new Request(
      "https://orbis-app.pages.dev/api/news?url=https%3A%2F%2Fnews.google.com%2Frss",
      {
        headers: {
          referer: "https://scraper.example.org/page",
        },
      },
    );
    expect(isSameOriginNewsRequest(foreignRefererReq)).toBe(false);
  });

  it("proxies valid Google News RSS XML with 15-minute edge cache and rejects non-GET / oversized responses", async () => {
    const sampleXml = `<?xml version="1.0" encoding="UTF-8"?><rss><channel><item><title>CTCI Corp News</title></item></channel></rss>`;
    const fakeFetch = vi.fn(async () => new Response(sampleXml, { status: 200 }));

    const target = encodeURIComponent(
      "https://news.google.com/rss/search?q=%E4%B8%AD%E9%BC%8E%E9%9B%86%E5%9C%98&hl=zh-TW&gl=TW&ceid=TW:zh-Hant",
    );
    const okResponse = await handleNewsProxyRequest(
      new Request(`https://orbis-app.pages.dev/api/news?url=${target}`, {
        headers: { "sec-fetch-site": "same-origin" },
      }),
      fakeFetch as unknown as typeof fetch,
    );

    expect(okResponse.status).toBe(200);
    expect(okResponse.headers.get("content-type")).toContain("application/xml");
    expect(okResponse.headers.get("cache-control")).toBe(
      "public, max-age=900, s-maxage=900",
    );
    expect(await okResponse.text()).toContain("CTCI Corp News");

    // Non-GET rejected with 405
    const postResponse = await handleNewsProxyRequest(
      new Request(`https://orbis-app.pages.dev/api/news?url=${target}`, {
        method: "POST",
      }),
      fakeFetch as unknown as typeof fetch,
    );
    expect(postResponse.status).toBe(405);

    // Cross-site request rejected with 403
    const crossResponse = await handleNewsProxyRequest(
      new Request(`https://orbis-app.pages.dev/api/news?url=${target}`, {
        headers: { "sec-fetch-site": "cross-site" },
      }),
      fakeFetch as unknown as typeof fetch,
    );
    expect(crossResponse.status).toBe(403);

    // Oversized XML rejected with 502
    const hugeFetch = vi.fn(
      async () => new Response("x".repeat(600 * 1024), { status: 200 }),
    );
    const hugeResponse = await handleNewsProxyRequest(
      new Request(`https://orbis-app.pages.dev/api/news?url=${target}`, {
        headers: { "sec-fetch-site": "same-origin" },
      }),
      hugeFetch as unknown as typeof fetch,
    );
    expect(hugeResponse.status).toBe(502);
  });

  it("configures wrangler.jsonc for ./dist-pwa static assets and routes only /api/news through worker/index.ts", async () => {
    const wranglerRaw = readFileSync(
      path.resolve(process.cwd(), "wrangler.jsonc"),
      "utf8",
    );
    expect(wranglerRaw).toContain('"directory": "./dist-pwa"');
    expect(wranglerRaw).toContain('"main": "worker/index.ts"');
    expect(wranglerRaw).toContain('"workers_dev": true');
    expect(wranglerRaw).toContain('"run_worker_first": ["/api/news"]');

    const assetsFetch = vi.fn(
      async () => new Response("<html>Orbis PWA</html>", { status: 200 }),
    );
    const staticResp = await cloudflareWorker.fetch(
      new Request("https://orbis.workers.dev/"),
      { ASSETS: { fetch: assetsFetch } },
    );
    expect(staticResp.status).toBe(200);
    expect(assetsFetch).toHaveBeenCalledTimes(1);

    const blockedNewsResp = await cloudflareWorker.fetch(
      new Request("https://orbis.workers.dev/api/news?url=https://evil.test/rss", {
        headers: { "sec-fetch-site": "same-origin" },
      }),
      { ASSETS: { fetch: assetsFetch } },
    );
    expect(blockedNewsResp.status).toBe(403);
    expect(assetsFetch).toHaveBeenCalledTimes(1);
  });

  it("enables live RSS fetching in PWA mode via /api/news while gracefully degrading if proxy is absent", async () => {
    const sampleXml = `<?xml version="1.0"?><rss><channel><item><title>CTCI Corp</title></item></channel></rss>`;
    const okClient = new GoogleNewsRssClient({
      appMode: "pwa",
      isTauriRuntime: false,
      fetchImpl: vi.fn(async () => new Response(sampleXml, { status: 200 })) as unknown as typeof fetch,
    });
    expect(okClient.isLiveFeedAvailable()).toBe(true);
    const xml = await okClient.fetchRssXml(
      "https://news.google.com/rss/search?q=CTCI&hl=zh-TW&gl=TW&ceid=TW:zh-Hant",
    );
    expect(xml).toContain("CTCI Corp");

    // Viewer mode stays gracefully disabled
    const viewerClient = new GoogleNewsRssClient({
      appMode: "viewer",
      isTauriRuntime: false,
    });
    expect(viewerClient.isLiveFeedAvailable()).toBe(false);

    // PWA hosted without /api/news (404 or SPA index.html) returns null gracefully
    const missingProxyClient = new GoogleNewsRssClient({
      appMode: "pwa",
      isTauriRuntime: false,
      fetchImpl: vi.fn(async () => new Response("<!doctype html><html></html>", { status: 200 })) as unknown as typeof fetch,
    });
    const fallbackRes = await missingProxyClient.fetchRssXml(
      "https://news.google.com/rss/search?q=CTCI&hl=zh-TW&gl=TW&ceid=TW:zh-Hant",
    );
    expect(fallbackRes).toBeNull();
  });
});
