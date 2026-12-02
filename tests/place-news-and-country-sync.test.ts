import { describe, expect, it, vi } from "vitest";
import {
  CountryIntelCoordinator,
  GeocodingCoordinator,
} from "../src/coordinators/index.ts";
import {
  PlaceNewsQueryBuilder,
  resolveCountryCodeFromLocation,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  GoogleNewsRssClient,
  PhotonGeocodingClient,
} from "../src/services/index.ts";

function decodeProxyRssUrl(rawUrl: string): string {
  try {
    const outer = new URL(rawUrl, "http://localhost");
    const inner = outer.searchParams.get("url") ?? rawUrl;
    return decodeURIComponent(inner);
  } catch {
    return decodeURIComponent(rawUrl);
  }
}

function buildRssXml(items: ReadonlyArray<{ title: string; source: string; pubDate: string; link: string }>): string {
  const rendered = items
    .map(
      (item) => `
      <item>
        <title>${item.title} - ${item.source}</title>
        <link>${item.link}</link>
        <pubDate>${item.pubDate}</pubDate>
        <source url="https://example.com">${item.source}</source>
      </item>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>${rendered}</channel></rss>`;
}

describe("Place-First News Pipeline, Country Sync & Race-Condition Guards", () => {
  it("normalizes landmark queries via PlaceNewsQueryBuilder and skips pure street addresses or generic words", () => {
    const builder = new PlaceNewsQueryBuilder();

    expect(builder.build("中鼎集團大樓")).toEqual({
      originalName: "中鼎集團大樓",
      coreQuery: "中鼎集團",
      strippedSuffix: "大樓",
    });

    expect(builder.build("大葉高島屋")).toEqual({
      originalName: "大葉高島屋",
      coreQuery: "大葉高島屋",
      strippedSuffix: null,
    });

    expect(builder.build("台北 101")).toEqual({
      originalName: "台北 101",
      coreQuery: "台北 101",
      strippedSuffix: null,
    });

    expect(builder.build("Taipei 101 Tower")).toEqual({
      originalName: "Taipei 101 Tower",
      coreQuery: "Taipei 101",
      strippedSuffix: "tower",
    });

    // Pure street addresses & generic labels must skip landmark lookup
    expect(builder.build("中山北路六段 89 號")).toBeNull();
    expect(builder.build("忠誠路二段 55號")).toBeNull();
    expect(builder.build("123 Main St")).toBeNull();
    expect(builder.build("建築物")).toBeNull();
    expect(builder.build("未命名地點")).toBeNull();
    expect(builder.build("25.1119, 121.5313")).toBeNull();
  });

  it("resolves country codes reliably across ISO codes, Traditional/Simplified variants (臺灣/台灣/Taiwan -> TW), and coordinates", () => {
    expect(resolveCountryCodeFromLocation({ countryCode: "tw" })).toBe("TW");
    expect(
      resolveCountryCodeFromLocation({
        countryCode: "",
        address: "中山北路六段 89 號, 士林區, 臺北市, 臺灣",
      }),
    ).toBe("TW");
    expect(
      resolveCountryCodeFromLocation({
        countryCode: "",
        countryName: "台灣",
      }),
    ).toBe("TW");
    expect(
      resolveCountryCodeFromLocation({
        countryCode: "",
        address: "Taipei, Taiwan",
      }),
    ).toBe("TW");
    expect(
      resolveCountryCodeFromLocation({
        coordinates: [121.525, 25.107],
      }),
    ).toBe("TW");
  });

  it("syncs Country Intel from BR to TW immediately on searching 中鼎集團大樓, fetches place-first news, and supports manual country switch + 0-hit graceful fallback", async () => {
    const fixedNowMs = Date.parse("2026-12-01T14:00:00.000Z");
    const recentPubDate = "Tue, 01 Dec 2026 10:00:00 GMT";
    const requestedUrls: string[] = [];

    const mockFetch = vi.fn(async (rawUrl: string) => {
      requestedUrls.push(rawUrl);
      const decoded = decodeProxyRssUrl(rawUrl);

      if (decoded.includes("巴西") || decoded.includes("Brazil")) {
        return new Response(
          buildRssXml([
            {
              title: "巴西經濟最新動態",
              source: "Brazil News",
              pubDate: recentPubDate,
              link: "https://example.com/br-1",
            },
          ]),
          { status: 200 },
        );
      }

      if (decoded.includes("中鼎集團")) {
        return new Response(
          buildRssXml([
            {
              title: "中鼎集團拿下最新綠能工程大單",
              source: "經濟日報",
              pubDate: recentPubDate,
              link: "https://example.com/ctci-1",
            },
          ]),
          { status: 200 },
        );
      }

      if (decoded.includes("巷口無名麵攤")) {
        // 0 place headlines -> must trigger graceful fallback to Taiwan headlines
        return new Response(buildRssXml([]), { status: 200 });
      }

      // Default Taiwan regional headlines
      return new Response(
        buildRssXml([
          {
            title: "台灣半導體出口創同期新高",
            source: "中央社",
            pubDate: recentPubDate,
            link: "https://example.com/tw-1",
          },
        ]),
        { status: 200 },
      );
    });

    const rssClient = new GoogleNewsRssClient({
      appMode: "studio",
      isTauriRuntime: false,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    const intelCoordinator = new CountryIntelCoordinator({
      appMode: "studio",
      rssClient,
      nowProvider: () => fixedNowMs,
    });

    const facade = new WorldMapFacade({
      appMode: "studio",
      countryIntelCoordinator: intelCoordinator,
    });

    // Step 1: User previously viewed Brazil (BR) in Country Intel
    await facade.fetchCountryIntel("BR", "general", { openDrawer: true });
    expect(facade.getSnapshot().countryIntel.countryCode).toBe("BR");
    expect(facade.getSnapshot().countryIntel.headlines[0]?.title).toContain("巴西");

    // Step 2: User searches and selects "中鼎集團大樓" (even with empty countryCode & address containing "臺灣")
    facade.flyToGeocodingResult({
      id: "ctci-hq",
      title: "中鼎集團大樓",
      subtitle: "士林區, 臺北市, 臺灣",
      address: "中山北路六段 89 號, 士林區, 臺北市, 臺灣",
      countryCode: "",
      city: "臺北市",
      lng: 121.525,
      lat: 25.107,
      featureType: "poi",
      provider: "photon",
    });

    await vi.waitFor(() => {
      expect(facade.getSnapshot().countryIntel.isLoading).toBe(false);
      expect(facade.getSnapshot().countryIntel.countryCode).toBe("TW");
    });

    const twPlaceIntel = facade.getSnapshot().countryIntel;
    expect(twPlaceIntel.countryCode).toBe("TW");
    expect(twPlaceIntel.timeZone).toBe("Asia/Taipei");
    expect(twPlaceIntel.newsScope).toBe("place");
    expect(twPlaceIntel.activePlaceQuery).toBe("中鼎集團");
    expect(twPlaceIntel.fallbackFromPlaceName).toBeNull();
    expect(twPlaceIntel.headlines[0]?.title).toContain("中鼎集團");

    // Step 3: User clicks "台灣頭條" button to switch manually from landmark news to country headlines
    await facade.setCountryIntelScope("country");
    const manualCountryIntel = facade.getSnapshot().countryIntel;
    expect(manualCountryIntel.countryCode).toBe("TW");
    expect(manualCountryIntel.newsScope).toBe("country");
    expect(manualCountryIntel.fallbackFromPlaceName).toBeNull();
    expect(manualCountryIntel.headlines[0]?.title).toContain("台灣半導體");

    // Step 4: Searching a landmark with 0 recent news gracefully falls back to Taiwan headlines with notice
    facade.flyToGeocodingResult({
      id: "quiet-noodle",
      title: "巷口無名麵攤",
      subtitle: "士林區, 臺北市, 臺灣",
      address: "德行西路, 士林區, 臺北市, 臺灣",
      countryCode: "TW",
      city: "臺北市",
      lng: 121.522,
      lat: 25.103,
      featureType: "poi",
      provider: "photon",
    });

    await vi.waitFor(() => {
      expect(facade.getSnapshot().countryIntel.isLoading).toBe(false);
      expect(facade.getSnapshot().countryIntel.fallbackFromPlaceName).toBe(
        "巷口無名麵攤",
      );
    });
    const fallbackSnap = facade.getSnapshot().countryIntel;
    expect(fallbackSnap.countryCode).toBe("TW");
    expect(fallbackSnap.newsScope).toBe("country");
    expect(fallbackSnap.headlines[0]?.title).toContain("台灣半導體");
    expect(fallbackSnap.errorMessage).toBeNull();

    facade.dispose();
  });

  it("aborts stale slow country RSS requests when rapidly switching from BR to TW and syncs on map-tap inspection", async () => {
    const fixedNowMs = Date.parse("2026-12-01T14:00:00.000Z");
    const recentPubDate = "Tue, 01 Dec 2026 11:00:00 GMT";
    const signals: Array<{ readonly url: string; readonly signal?: AbortSignal }> = [];
    let resolveSlowBrazil!: (res: Response) => void;

    const raceFetch = vi.fn(
      async (rawUrl: string, init?: { signal?: AbortSignal }) => {
        const decoded = decodeProxyRssUrl(rawUrl);
        signals.push({ url: decoded, signal: init?.signal });
        if (decoded.includes("巴西") || decoded.includes("Brazil")) {
          return new Promise<Response>((resolve) => {
            resolveSlowBrazil = resolve;
          });
        }
        return new Response(
          buildRssXml([
            {
              title: "台北 101 跨年煙火亮點曝光",
              source: "聯合報",
              pubDate: recentPubDate,
              link: "https://example.com/tw-101",
            },
          ]),
          { status: 200 },
        );
      },
    );

    const rssClient = new GoogleNewsRssClient({
      appMode: "studio",
      isTauriRuntime: false,
      fetchImpl: raceFetch as unknown as typeof fetch,
    });
    const intelCoordinator = new CountryIntelCoordinator({
      appMode: "studio",
      rssClient,
      nowProvider: () => fixedNowMs,
    });
    const geocodingCoordinator = new GeocodingCoordinator({
      appMode: "studio",
      client: new PhotonGeocodingClient({
        appMode: "studio",
        isTauriRuntime: false,
        fetchImpl: (async () =>
          new Response(
            JSON.stringify({
              features: [
                {
                  geometry: { type: "Point", coordinates: [121.5645, 25.0339] },
                  properties: {
                    name: "台北 101",
                    city: "臺北市",
                    country: "臺灣",
                    countrycode: "tw",
                  },
                },
              ],
            }),
            { status: 200 },
          )) as unknown as typeof fetch,
      }),
    });

    const facade = new WorldMapFacade({
      appMode: "studio",
      countryIntelCoordinator: intelCoordinator,
      geocodingCoordinator,
    });

    // Kick off slow Brazil request
    const slowBrPromise = facade.fetchCountryIntel("BR");
    await vi.waitFor(() => {
      expect(signals).toHaveLength(1);
    });
    expect(signals[0]!.signal?.aborted).toBe(false);

    // User taps Taipei 101 on the map while Brazil RSS is still slow
    facade.inspectMapLocation([121.5645, 25.0339], [
      { layerId: "poi_label", nameZh: "台北 101", isPoi: true },
    ]);

    // Stale Brazil signal MUST be aborted immediately
    expect(signals[0]!.signal?.aborted).toBe(true);

    await vi.waitFor(() => {
      expect(facade.getSnapshot().countryIntel.isLoading).toBe(false);
      expect(facade.getSnapshot().countryIntel.countryCode).toBe("TW");
      expect(facade.getSnapshot().countryIntel.headlines[0]?.title).toContain(
        "台北 101",
      );
    });

    // Even if the slow Brazil promise resolves later, it MUST NOT overwrite Taiwan intel
    resolveSlowBrazil(
      new Response(
        buildRssXml([
          {
            title: "過期巴西新聞絕不可覆蓋台灣",
            source: "Old BR",
            pubDate: recentPubDate,
            link: "https://example.com/br-stale",
          },
        ]),
        { status: 200 },
      ),
    );
    await slowBrPromise;

    expect(facade.getSnapshot().countryIntel.countryCode).toBe("TW");
    expect(facade.getSnapshot().countryIntel.timeZone).toBe("Asia/Taipei");
    expect(facade.getSnapshot().countryIntel.headlines[0]?.title).toContain(
      "台北 101",
    );

    facade.dispose();
  });
});
