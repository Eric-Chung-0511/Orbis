import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { PlacesApiMiddleware } from "../server/PlacesApiMiddleware.ts";
import {
  COUNTRY_INTEL_CACHE_TTL_MS,
  CountryHubRegistry,
  CountryIntelCoordinator,
} from "../src/coordinators/index.ts";
import {
  areHeadlinesNearDuplicate,
  buildGoogleNewsWebSearchUrl,
  COUNTRY_INTEL_TIME_WINDOW_MS,
  normalizeHeadlineForDedup,
  resolveFullCountryName,
  RssXmlParser,
  sanitizeExternalHttpsUrl,
  validateGoogleNewsRssUrl,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  GoogleNewsRssClient,
  GoogleNewsUpstreamBlockedError,
} from "../src/services/index.ts";

const SAMPLE_RSS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Google News</title>
    <item>
      <title><![CDATA[Hyperscale AI Data Center Campus Expands in Virginia &amp; Texas - Reuters]]></title>
      <link>https://news.google.com/rss/articles/CBMi1</link>
      <pubDate>Sun, 29 Nov 2026 06:15:00 GMT</pubDate>
      <source url="https://www.reuters.com">Reuters</source>
    </item>
    <item>
      <title>Unsafe Javascript Link Attempt - EvilSource</title>
      <link>javascript:alert(1)</link>
      <pubDate>Sun, 29 Nov 2026 06:10:00 GMT</pubDate>
    </item>
    <item>
      <title>Unsafe Plain HTTP Link - LegacySite</title>
      <link>http://example.com/non-https</link>
      <pubDate>Sun, 29 Nov 2026 06:05:00 GMT</pubDate>
    </item>
    <item>
      <title>Japan Grid &quot;Clean Power&quot; Investment Rises &#39;26 - Nikkei Asia</title>
      <link>https://news.google.com/rss/articles/CBMi2</link>
      <pubDate>Sun, 29 Nov 2026 05:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`;

function createMockMiddlewareResponse() {
  const headers: Record<string, string> = {};
  let body = "";
  const res = {
    statusCode: 200,
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    end(chunk?: string) {
      if (chunk) {
        body += chunk;
      }
    },
  } as unknown as ServerResponse;

  return {
    res,
    getStatus: () => res.statusCode,
    getBody: () => body,
    getHeaders: () => headers,
  };
}

describe("Country Live Intel (RssXmlParser, SSRF Allowlist, 10m Cache & Facade)", () => {
  it("RssXmlParser decodes CDATA/entities, splits publisher source, and filters non-HTTPS links", () => {
    const parser = new RssXmlParser();
    const items = parser.parse(SAMPLE_RSS_XML, 8);

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      title: "Hyperscale AI Data Center Campus Expands in Virginia & Texas",
      source: "Reuters",
      link: "https://news.google.com/rss/articles/CBMi1",
      publishedAtIso: "2026-11-29T06:15:00.000Z",
    });
    expect(items[1]).toMatchObject({
      title: `Japan Grid "Clean Power" Investment Rises '26`,
      source: "Nikkei Asia",
      link: "https://news.google.com/rss/articles/CBMi2",
      publishedAtIso: "2026-11-29T05:00:00.000Z",
    });
  });

  it("validateGoogleNewsRssUrl and /api/news enforce strict SSRF allowlist", async () => {
    expect(
      validateGoogleNewsRssUrl(
        "https://news.google.com/rss/search?q=Japan&hl=en-US&gl=US&ceid=US:en",
      ),
    ).toContain("https://news.google.com/rss/search");

    expect(() =>
      validateGoogleNewsRssUrl("http://news.google.com/rss/search?q=JP"),
    ).toThrow(/allowlist|HTTPS/i);
    expect(() =>
      validateGoogleNewsRssUrl("https://169.254.169.254/latest/meta-data"),
    ).toThrow(/allowlist/i);
    expect(() =>
      validateGoogleNewsRssUrl("https://news.google.com/rss@evil.com/feed"),
    ).toThrow(/allowlist|credentials/i);
    expect(() =>
      validateGoogleNewsRssUrl("https://news.google.com/rss/../secret"),
    ).toThrow(/allowlist/i);

    expect(sanitizeExternalHttpsUrl("https://example.com/news")).toBe(
      "https://example.com/news",
    );
    expect(sanitizeExternalHttpsUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeExternalHttpsUrl("file:///etc/passwd")).toBeNull();

    // Verify Vite Dev Middleware `/api/news` rejects SSRF targets with 403
    const middleware = new PlacesApiMiddleware();
    const mockRes = createMockMiddlewareResponse();
    const handled = await middleware.handle(
      {
        method: "GET",
        url: "/api/news?url=https%3A%2F%2F169.254.169.254%2Flatest%2Fmeta-data",
      } as IncomingMessage,
      mockRes.res,
    );
    expect(handled).toBe(true);
    expect(mockRes.getStatus()).toBe(403);
    expect(mockRes.getBody()).toContain("FORBIDDEN_URL");
  });

  it("GoogleNewsRssClient builds bilingual locale & topic URLs and invokes Tauri IPC in desktop mode", async () => {
    const invokeMock = vi.fn(async () => SAMPLE_RSS_XML);
    const client = new GoogleNewsRssClient({
      appMode: "studio",
      isTauriRuntime: true,
      tauriInvokeImpl: invokeMock as unknown as <T>(
        cmd: string,
        args?: Record<string, unknown>,
      ) => Promise<T>,
    });

    const zhGeneralUrl = client.buildSearchRssUrl("日本", "zh-TW", "general");
    expect(zhGeneralUrl).toContain("hl=zh-TW");
    expect(zhGeneralUrl).toContain("gl=TW");
    expect(zhGeneralUrl).toContain("ceid=TW%3Azh-Hant");

    const enInfraUrl = client.buildSearchRssUrl(
      "United States",
      "en",
      "infrastructure",
    );
    expect(enInfraUrl).toContain("hl=en-US");
    expect(enInfraUrl).toContain("data+center");

    const xml = await client.fetchRssXml(enInfraUrl);
    expect(xml).toBe(SAMPLE_RSS_XML);
    expect(invokeMock).toHaveBeenCalledWith("fetch_country_news_rss", {
      url: enInfraUrl,
    });

    await client.openExternalUrl("https://example.com/story");
    expect(invokeMock).toHaveBeenCalledWith("open_external_url", {
      url: "https://example.com/story",
    });
  });

  it("CountryIntelCoordinator caches headlines for 10 minutes TTL and supports forceRefresh", async () => {
    let currentTimeMs = Date.parse("2026-11-29T07:00:00.000Z");
    const fetchMock = vi.fn(async () => new Response(SAMPLE_RSS_XML, { status: 200 }));
    const client = new GoogleNewsRssClient({
      appMode: "studio",
      isTauriRuntime: false,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const coordinator = new CountryIntelCoordinator({
      rssClient: client,
      nowProvider: () => currentTimeMs,
    });

    // 1st fetch: live network hit
    const first = await coordinator.fetchCountryIntel({
      countryCode: "JP",
      countryName: "日本",
      locale: "zh-TW",
      topic: "general",
    });
    expect(first.isFromCache).toBe(false);
    expect(first.headlines).toHaveLength(2);
    expect(first.timeZone).toBe("Asia/Tokyo");
    expect(first.localTimeText.length).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 2nd fetch 5 minutes later: served from 10-minute memory cache
    currentTimeMs += 5 * 60 * 1000;
    const second = await coordinator.fetchCountryIntel({
      countryCode: "JP",
      countryName: "日本",
      locale: "zh-TW",
      topic: "general",
    });
    expect(second.isFromCache).toBe(true);
    expect(second.headlines).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 3rd fetch with forceRefresh: bypasses cache
    const forced = await coordinator.fetchCountryIntel({
      countryCode: "JP",
      countryName: "日本",
      locale: "zh-TW",
      topic: "general",
      forceRefresh: true,
    });
    expect(forced.isFromCache).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // 4th fetch after 10m TTL expiry: re-fetches automatically
    currentTimeMs += COUNTRY_INTEL_CACHE_TTL_MS + 1000;
    const expired = await coordinator.fetchCountryIntel({
      countryCode: "JP",
      countryName: "日本",
      locale: "zh-TW",
      topic: "general",
    });
    expect(expired.isFromCache).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("degrades gracefully in viewer mode (local time active, zero network requests, zero errors)", async () => {
    const fetchMock = vi.fn();
    const client = new GoogleNewsRssClient({
      appMode: "viewer",
      isTauriRuntime: false,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const coordinator = new CountryIntelCoordinator({ rssClient: client });
    const facade = new WorldMapFacade({
      appMode: "viewer",
      countryIntelCoordinator: coordinator,
    });

    await facade.fetchCountryIntel("DE", "general", { openDrawer: true });
    const snapshot = facade.getSnapshot();

    expect(snapshot.isAnalyticsOpen).toBe(true);
    expect(snapshot.rightDrawerTab).toBe("intel");
    expect(snapshot.countryIntel.countryCode).toBe("DE");
    expect(snapshot.countryIntel.timeZone).toBe("Europe/Berlin");
    expect(snapshot.countryIntel.localTimeText.length).toBeGreaterThan(0);
    expect(snapshot.countryIntel.isAvailable).toBe(false);
    expect(snapshot.countryIntel.errorMessage).toBeNull();
    expect(snapshot.countryIntel.headlines).toEqual([]);
    expect(snapshot.countryIntel.externalNewsUrl).toContain(
      "https://news.google.com/search?",
    );
    expect(snapshot.countryIntel.externalNewsTargetLabel.length).toBeGreaterThan(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("handles Cloudflare Workers upstream HTTP 503 block cleanly with 1-click Google News portal URL and zero redundant fallback call", async () => {
    const zhPortal = buildGoogleNewsWebSearchUrl({
      query: "中鼎集團",
      locale: "zh-TW",
      countryCode: "TW",
    });
    expect(zhPortal).toBe(
      "https://news.google.com/search?q=%E4%B8%AD%E9%BC%8E%E9%9B%86%E5%9C%98&hl=zh-TW&gl=TW&ceid=TW%3Azh-Hant",
    );
    const enPortal = buildGoogleNewsWebSearchUrl({
      query: "Germany",
      locale: "en",
      countryCode: "DE",
    });
    expect(enPortal).toBe(
      "https://news.google.com/search?q=Germany&hl=en-US&gl=US&ceid=US%3Aen",
    );
    expect(
      buildGoogleNewsWebSearchUrl({ query: "   ", locale: "zh-TW" }),
    ).toBeNull();

    const cloudBlockedResponse = () =>
      new Response(
        JSON.stringify({
          code: "UPSTREAM_ERROR",
          message: "Google News RSS upstream responded with HTTP 503.",
        }),
        {
          status: 502,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        },
      );

    const fetchMock = vi.fn(async () => cloudBlockedResponse());
    const client = new GoogleNewsRssClient({
      appMode: "pwa",
      isTauriRuntime: false,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(
      client.fetchRssXml(
        "https://news.google.com/rss/search?q=Taiwan&hl=zh-TW&gl=TW&ceid=TW:zh-Hant",
      ),
    ).rejects.toBeInstanceOf(GoogleNewsUpstreamBlockedError);

    fetchMock.mockClear();

    const coordinator = new CountryIntelCoordinator({ rssClient: client });
    const facade = new WorldMapFacade({
      appMode: "pwa",
      countryIntelCoordinator: coordinator,
    });

    await facade.fetchCountryIntel("TW", "general", {
      placeName: "中鼎集團大樓",
      preferPlaceNews: true,
      openDrawer: true,
    });

    // Short-circuits immediately on cloud upstream block instead of issuing a second doomed fallback request
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const placeSnap = facade.getSnapshot().countryIntel;
    expect(placeSnap.isAvailable).toBe(true);
    expect(placeSnap.isUpstreamBlocked).toBe(true);
    expect(placeSnap.newsScope).toBe("place");
    expect(placeSnap.activePlaceQuery).toBe("中鼎集團");
    expect(placeSnap.externalNewsTargetLabel).toBe("中鼎集團");
    expect(placeSnap.externalNewsUrl).toBe(zhPortal);

    // Switching scope to country updates the 1-click Google News portal target to Taiwan
    await facade.setCountryIntelScope("country");
    const countrySnap = facade.getSnapshot().countryIntel;
    expect(countrySnap.isUpstreamBlocked).toBe(true);
    expect(countrySnap.newsScope).toBe("country");
    expect(countrySnap.externalNewsTargetLabel).toBe("台灣");
    expect(countrySnap.externalNewsUrl).toBe(
      "https://news.google.com/search?q=%E5%8F%B0%E7%81%A3&hl=zh-TW&gl=TW&ceid=TW%3Azh-Hant",
    );
  });

  it("enforces strict descending pubDate sort and filters out stale articles beyond the selected time window", () => {
    const nowMs = Date.parse("2026-11-30T12:00:00.000Z");
    const unsortedMixedAgeXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <item>
      <title>Stale Story From 245 Days Ago - OldWire</title>
      <link>https://news.google.com/rss/articles/stale-245d</link>
      <pubDate>Mon, 30 Mar 2026 08:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Stale Story From 159 Days Ago - OldPress</title>
      <link>https://news.google.com/rss/articles/stale-159d</link>
      <pubDate>Wed, 24 Jun 2026 08:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Stale Story From 34 Days Ago - ArchiveDaily</title>
      <link>https://news.google.com/rss/articles/stale-34d</link>
      <pubDate>Tue, 27 Oct 2026 08:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Older Within 7d Window (5 days ago) - GlobalPost</title>
      <link>https://news.google.com/rss/articles/fresh-5d</link>
      <pubDate>Wed, 25 Nov 2026 09:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Medium Fresh Story (18 hours ago) - MetroNews</title>
      <link>https://news.google.com/rss/articles/fresh-18h</link>
      <pubDate>Sun, 29 Nov 2026 18:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Breaking Newest Story (15 minutes ago) - FastWire</title>
      <link>https://news.google.com/rss/articles/fresh-15m</link>
      <pubDate>Mon, 30 Nov 2026 11:45:00 GMT</pubDate>
    </item>
    <item>
      <title>Recent Story (3 hours ago) - CityDesk</title>
      <link>https://news.google.com/rss/articles/fresh-3h</link>
      <pubDate>Mon, 30 Nov 2026 09:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`;

    const parser = new RssXmlParser();
    const sevenDayItems = parser.parse(unsortedMixedAgeXml, {
      maxItems: 8,
      maxAgeMs: COUNTRY_INTEL_TIME_WINDOW_MS["7d"],
      nowMs,
      deduplicate: true,
    });

    // Only the 4 stories within 7 days survive, strictly newest-first
    expect(sevenDayItems.map((item) => item.link)).toEqual([
      "https://news.google.com/rss/articles/fresh-15m",
      "https://news.google.com/rss/articles/fresh-3h",
      "https://news.google.com/rss/articles/fresh-18h",
      "https://news.google.com/rss/articles/fresh-5d",
    ]);

    for (let i = 1; i < sevenDayItems.length; i += 1) {
      const prevMs = Date.parse(sevenDayItems[i - 1]!.publishedAtIso!);
      const currMs = Date.parse(sevenDayItems[i]!.publishedAtIso!);
      expect(prevMs).toBeGreaterThanOrEqual(currMs);
    }

    // With 1d window, only stories within 24 hours remain
    const oneDayItems = parser.parse(unsortedMixedAgeXml, {
      maxItems: 8,
      maxAgeMs: COUNTRY_INTEL_TIME_WINDOW_MS["1d"],
      nowMs,
      deduplicate: true,
    });
    expect(oneDayItems.map((item) => item.link)).toEqual([
      "https://news.google.com/rss/articles/fresh-15m",
      "https://news.google.com/rss/articles/fresh-3h",
      "https://news.google.com/rss/articles/fresh-18h",
    ]);
  });

  it("deduplicates syndicated near-identical headlines across publishers while keeping the newest article", () => {
    const nowMs = Date.parse("2026-11-30T12:00:00.000Z");
    const syndicatedXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <item>
      <title>台積電宣布擴大先進封裝產能投資計畫帶動供應鏈成長 - 經濟日報</title>
      <link>https://news.google.com/rss/articles/dup-older</link>
      <pubDate>Mon, 30 Nov 2026 07:00:00 GMT</pubDate>
      <source>經濟日報</source>
    </item>
    <item>
      <title>【快訊】台積電宣布擴大先進封裝產能投資計畫 帶動供應鏈成長！ - 工商時報</title>
      <link>https://news.google.com/rss/articles/dup-newest</link>
      <pubDate>Mon, 30 Nov 2026 11:30:00 GMT</pubDate>
      <source>工商時報</source>
    </item>
    <item>
      <title>台積電宣布擴大先進封裝產能投資計畫、帶動供應鏈成長 - 聯合報</title>
      <link>https://news.google.com/rss/articles/dup-middle</link>
      <pubDate>Mon, 30 Nov 2026 09:00:00 GMT</pubDate>
      <source>聯合報</source>
    </item>
    <item>
      <title>台灣高鐵宣布春節加開班次並開放早鳥訂票 - 中央社</title>
      <link>https://news.google.com/rss/articles/distinct-story</link>
      <pubDate>Mon, 30 Nov 2026 10:00:00 GMT</pubDate>
      <source>中央社</source>
    </item>
  </channel>
</rss>`;

    expect(
      areHeadlinesNearDuplicate(
        normalizeHeadlineForDedup(
          "台積電宣布擴大先進封裝產能投資計畫帶動供應鏈成長 - 經濟日報",
        ),
        normalizeHeadlineForDedup(
          "【快訊】台積電宣布擴大先進封裝產能投資計畫 帶動供應鏈成長！ - 工商時報",
        ),
      ),
    ).toBe(true);

    const parser = new RssXmlParser();
    const items = parser.parse(syndicatedXml, {
      maxItems: 8,
      maxAgeMs: COUNTRY_INTEL_TIME_WINDOW_MS["7d"],
      nowMs,
      deduplicate: true,
    });

    expect(items).toHaveLength(2);
    // Keeps the newest copy (工商時報 11:30) and drops older duplicates
    expect(items[0]).toMatchObject({
      source: "工商時報",
      link: "https://news.google.com/rss/articles/dup-newest",
    });
    expect(items[1]).toMatchObject({
      source: "中央社",
      link: "https://news.google.com/rss/articles/distinct-story",
    });
  });

  it("never sends bare 2-letter ISO codes as search queries and appends when:<window> or uses regional top headlines", () => {
    const registry = new CountryHubRegistry();
    const client = new GoogleNewsRssClient({ appMode: "studio" });

    // Even countries outside WORLD_COUNTRY_CATALOG (like SD = Sudan) resolve to full localized names
    const sdZh = registry.getCountryDisplayName("SD", "zh-TW");
    const sdEn = registry.getCountryDisplayName("SD", "en");
    expect(sdZh).not.toBe("SD");
    expect(sdEn).toBe("Sudan");
    expect(resolveFullCountryName("SD", "en")).toBe("Sudan");

    // Passing bare "SD" to buildSearchRssUrl expands it and appends when:7d
    const sdSearchZh = client.buildSearchRssUrl("SD", "zh-TW", "general", "7d", "SD");
    const sdSearchZhParams = new URL(sdSearchZh).searchParams;
    expect(sdSearchZhParams.get("q")).toContain(sdZh);
    expect(sdSearchZhParams.get("q")).toContain("when:7d");
    expect(sdSearchZhParams.get("q")).not.toMatch(/\bSD\b/);

    const sdSearchEn = client.buildSearchRssUrl("SD", "en", "general", "30d", "SD");
    const sdSearchEnParams = new URL(sdSearchEn).searchParams;
    expect(sdSearchEnParams.get("q")).toBe("Sudan when:30d");

    // Passing bare "US" expands to "美國" (zh-TW) or "United States" (en)
    const usSearchZh = client.buildSearchRssUrl("US", "zh-TW", "general", "7d", "US");
    expect(new URL(usSearchZh).searchParams.get("q")).toBe("美國 when:7d");

    const mySearchZh = client.buildSearchRssUrl("MY", "zh-TW", "general", "1d", "MY");
    expect(new URL(mySearchZh).searchParams.get("q")).toBe("馬來西亞 when:1d");

    // Locale-matched regional headline editions use official /rss?hl=...&gl=...&ceid=...
    const twRegionalUrl = client.buildCountryRssUrl({
      countryCode: "TW",
      countryDisplayName: "台灣",
      locale: "zh-TW",
      topic: "general",
      timeWindow: "7d",
    });
    expect(twRegionalUrl).toBe(
      "https://news.google.com/rss?hl=zh-TW&gl=TW&ceid=TW%3Azh-Hant",
    );
    expect(validateGoogleNewsRssUrl(twRegionalUrl)).toBe(twRegionalUrl);

    const usRegionalEnUrl = client.buildCountryRssUrl({
      countryCode: "US",
      countryDisplayName: "United States",
      locale: "en",
      topic: "general",
      timeWindow: "7d",
    });
    expect(usRegionalEnUrl).toBe(
      "https://news.google.com/rss?hl=en-US&gl=US&ceid=US%3Aen",
    );
  });

  it("auto-relaxes 1d window to 7d when fewer than 3 fresh stories exist and exposes state via Facade", async () => {
    const nowMs = Date.parse("2026-11-30T12:00:00.000Z");
    const sparseOneDayXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <item>
      <title>Single Fresh Story Today - LocalDaily</title>
      <link>https://news.google.com/rss/articles/today-1</link>
      <pubDate>Mon, 30 Nov 2026 10:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`;

    const fullerSevenDayXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <item>
      <title>Single Fresh Story Today - LocalDaily</title>
      <link>https://news.google.com/rss/articles/today-1</link>
      <pubDate>Mon, 30 Nov 2026 10:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Infrastructure Upgrade Launches Across Kuala Lumpur - Straits</title>
      <link>https://news.google.com/rss/articles/day-2</link>
      <pubDate>Sat, 28 Nov 2026 08:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Malaysia Renewable Energy Corridor Milestone - Star</title>
      <link>https://news.google.com/rss/articles/day-4</link>
      <pubDate>Thu, 26 Nov 2026 08:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`;

    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const urlText = String(input);
      requestedUrls.push(urlText);
      const decodedTarget = decodeURIComponent(urlText.split("url=")[1] ?? "");
      if (decodedTarget.includes("when:1d")) {
        return new Response(sparseOneDayXml, { status: 200 });
      }
      return new Response(fullerSevenDayXml, { status: 200 });
    });

    const client = new GoogleNewsRssClient({
      appMode: "studio",
      isTauriRuntime: false,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const coordinator = new CountryIntelCoordinator({
      rssClient: client,
      nowProvider: () => nowMs,
    });
    const facade = new WorldMapFacade({
      appMode: "studio",
      countryIntelCoordinator: coordinator,
    });

    await facade.fetchCountryIntel("MY", "general", { timeWindow: "1d" });
    const snapshot = facade.getSnapshot();

    expect(snapshot.countryIntel.countryCode).toBe("MY");
    expect(snapshot.countryIntel.timeWindow).toBe("1d");
    expect(snapshot.countryIntel.effectiveTimeWindow).toBe("7d");
    expect(snapshot.countryIntel.relaxedFromTimeWindow).toBe("1d");
    expect(snapshot.countryIntel.headlines).toHaveLength(3);
    expect(requestedUrls).toHaveLength(2);

    // Switching explicitly to 7d hits the populated 7d cache cleanly without relaxation notice
    await facade.setCountryIntelTimeWindow("7d");
    const snap7d = facade.getSnapshot();
    expect(snap7d.countryIntel.timeWindow).toBe("7d");
    expect(snap7d.countryIntel.effectiveTimeWindow).toBe("7d");
    expect(snap7d.countryIntel.relaxedFromTimeWindow).toBeNull();
    expect(snap7d.countryIntel.isFromCache).toBe(true);
    expect(requestedUrls).toHaveLength(2);
  });
});
