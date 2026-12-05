import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  GeocodingCoordinator,
  SEARCH_HISTORY_MAX_ITEMS,
  SEARCH_HISTORY_STORAGE_KEY,
  type SearchHistoryStorageLike,
} from "../src/coordinators/GeocodingCoordinator.ts";
import type { GeocodingResult } from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/WorldMapFacade.ts";

function createMemoryStorage(): SearchHistoryStorageLike & {
  readonly data: Map<string, string>;
} {
  const data = new Map<string, string>();
  return {
    data,
    getItem(key: string): string | null {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      data.set(key, value);
    },
    removeItem(key: string): void {
      data.delete(key);
    },
  };
}

function makeGeoResult(index: number, overrides: Partial<GeocodingResult> = {}): GeocodingResult {
  return {
    id: `geo-${index}`,
    title: `Place ${index}`,
    subtitle: `City ${index}, Country`,
    countryCode: "JP",
    city: `City ${index}`,
    lng: 139.7 + index * 0.01,
    lat: 35.65 + index * 0.01,
    provider: "photon",
    ...overrides,
  };
}

describe("Global Place Search History (10-item Local Persistence + Clear Controls)", () => {
  it("records newest-first history, deduplicates repeats, enforces 10-item cap, persists locally, and supports single remove + clear all", () => {
    const storage = createMemoryStorage();
    let nowMs = 1_700_000_000_000;
    const coordinator = new GeocodingCoordinator({
      historyStorage: storage,
      nowProvider: () => {
        nowMs += 1000;
        return nowMs;
      },
    });

    expect(SEARCH_HISTORY_MAX_ITEMS).toBe(10);
    expect(coordinator.getSearchHistory()).toHaveLength(0);

    // Insert 12 distinct searches -> oldest 2 evicted, newest 10 kept in reverse chronological order
    for (let i = 1; i <= 12; i += 1) {
      coordinator.recordSearchHistory(makeGeoResult(i), `query ${i}`);
    }

    const afterCap = coordinator.getSearchHistory();
    expect(afterCap).toHaveLength(10);
    expect(afterCap[0]!.result.title).toBe("Place 12");
    expect(afterCap[9]!.result.title).toBe("Place 3");

    // Re-selecting an existing item deduplicates and promotes it to top
    coordinator.recordSearchHistory(makeGeoResult(5), "query 5 again");
    const afterPromote = coordinator.getSearchHistory();
    expect(afterPromote).toHaveLength(10);
    expect(afterPromote[0]!.result.title).toBe("Place 5");
    expect(afterPromote[0]!.query).toBe("query 5 again");
    expect(afterPromote.filter((e) => e.result.id === "geo-5")).toHaveLength(1);

    // Near-duplicate (different id, same title & coords within ~20m) also deduplicates cleanly
    coordinator.recordSearchHistory(
      makeGeoResult(5, {
        id: "nominatim-5-dup",
        lng: 139.75005,
        lat: 35.70005,
      }),
    );
    expect(
      coordinator
        .getSearchHistory()
        .filter((e) => e.result.title === "Place 5"),
    ).toHaveLength(1);

    // Reloading a fresh coordinator instance restores persisted local history
    const reloaded = new GeocodingCoordinator({ historyStorage: storage });
    expect(reloaded.getSearchHistory()).toHaveLength(10);
    expect(reloaded.getSearchHistory()[0]!.result.title).toBe("Place 5");

    // Single-item removal works and persists
    const targetId = reloaded.getSearchHistory()[0]!.id;
    reloaded.removeSearchHistoryItem(targetId);
    expect(reloaded.getSearchHistory()).toHaveLength(9);
    expect(reloaded.getSearchHistory().some((e) => e.id === targetId)).toBe(
      false,
    );

    // Clear all empties history and removes local storage key
    reloaded.clearSearchHistory();
    expect(reloaded.getSearchHistory()).toHaveLength(0);
    expect(storage.data.has(SEARCH_HISTORY_STORAGE_KEY)).toBe(false);
  });

  it("recovers gracefully when persisted localStorage history is corrupted", () => {
    const storage = createMemoryStorage();
    storage.setItem(SEARCH_HISTORY_STORAGE_KEY, "{not-valid-json");
    const coordinator = new GeocodingCoordinator({ historyStorage: storage });
    expect(coordinator.getSearchHistory()).toEqual([]);
  });

  it("exposes reactive searchHistory via WorldMapFacade and supports remove/clear without polluting on non-search inspection", () => {
    const storage = createMemoryStorage();
    const geocodingCoordinator = new GeocodingCoordinator({
      historyStorage: storage,
    });
    const facade = new WorldMapFacade({
      appMode: "pwa",
      geocodingCoordinator,
    });

    const shibuya = makeGeoResult(1, {
      id: "jp-shibuya",
      title: "澀谷車站",
      subtitle: "東京都, 日本",
      countryCode: "JP",
      city: "東京",
      lng: 139.7016,
      lat: 35.658,
    });
    const tokyoTower = makeGeoResult(2, {
      id: "jp-tower",
      title: "東京鐵塔",
      subtitle: "港區, 東京都, 日本",
      countryCode: "JP",
      city: "東京",
      lng: 139.7454,
      lat: 35.6586,
    });

    facade.flyToGeocodingResult(shibuya, "澀谷");
    facade.flyToGeocodingResult(tokyoTower, "東京鐵塔");

    expect(facade.getSnapshot().searchHistory).toHaveLength(2);
    expect(facade.getSnapshot().searchHistory[0]!.result.title).toBe("東京鐵塔");
    expect(facade.getSnapshot().searchHistory[1]!.result.title).toBe("澀谷車站");

    // Direct inspectGeocodingResult (used by Nearby Radar taps) should NOT duplicate into search history
    facade.inspectGeocodingResult(
      makeGeoResult(99, { id: "nearby-only", title: "Nearby Only Ramen" }),
    );
    expect(facade.getSnapshot().searchHistory).toHaveLength(2);

    // Remove single entry via facade
    facade.removeSearchHistoryItem(facade.getSnapshot().searchHistory[0]!.id);
    expect(facade.getSnapshot().searchHistory).toHaveLength(1);
    expect(facade.getSnapshot().searchHistory[0]!.result.title).toBe("澀谷車站");

    // Clear all via facade
    facade.clearSearchHistory();
    expect(facade.getSnapshot().searchHistory).toHaveLength(0);

    facade.dispose();
  });

  it("renders recent search history list, single remove button, and clear-all button in GlobalSearchModal", () => {
    const modalSrc = readFileSync(
      path.join(
        path.resolve(process.cwd()),
        "src/features/global-search/GlobalSearchModal.tsx",
      ),
      "utf8",
    );

    expect(modalSrc).toContain('data-testid="search-history-list"');
    expect(modalSrc).toContain('data-testid="search-history-item"');
    expect(modalSrc).toContain('data-testid="search-clear-history-button"');
    expect(modalSrc).toContain('data-testid="search-history-remove-button"');
    expect(modalSrc).toContain("facade.clearSearchHistory()");
    expect(modalSrc).toContain("facade.removeSearchHistoryItem");
  });
});
