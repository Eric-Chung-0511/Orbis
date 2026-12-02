import {
  resolveFullCountryName,
  WORLD_COUNTRY_CATALOG,
} from "../domain/country-catalog.ts";
import { HUB_REGIONS, type HubRegion } from "../domain/place-schema.ts";
import type {
  CameraTarget,
  CountryCatalogEntry,
  CountryHubDefinition,
  LocaleCode,
} from "../domain/types.ts";

const WORLD_CAMERA_TARGET: CameraTarget = {
  center: [15.0, 22.0],
  zoom: 1.6,
  pitch: 0,
  bearing: 0,
  durationMs: 1300,
};

const CURATED_REGIONAL_HUBS: readonly CountryHubDefinition[] = [
  // Asia
  {
    code: "TW",
    region: "asia",
    nameEn: "Taiwan",
    nameZhTw: "台灣",
    camera: { center: [120.9605, 23.6978], zoom: 6.8, pitch: 20, durationMs: 1200 },
  },
  {
    code: "JP",
    region: "asia",
    nameEn: "Japan",
    nameZhTw: "日本",
    camera: { center: [138.2529, 36.2048], zoom: 5.0, pitch: 20, durationMs: 1200 },
  },
  {
    code: "KR",
    region: "asia",
    nameEn: "South Korea",
    nameZhTw: "韓國",
    camera: { center: [127.7669, 35.9078], zoom: 6.2, pitch: 20, durationMs: 1200 },
  },
  {
    code: "CN",
    region: "asia",
    nameEn: "China",
    nameZhTw: "中國",
    camera: { center: [104.1954, 35.8617], zoom: 3.8, pitch: 15, durationMs: 1300 },
  },
  {
    code: "SG",
    region: "asia",
    nameEn: "Singapore",
    nameZhTw: "新加坡",
    camera: { center: [103.8198, 1.3521], zoom: 11.2, pitch: 25, durationMs: 1200 },
  },
  {
    code: "HK",
    region: "asia",
    nameEn: "Hong Kong",
    nameZhTw: "香港",
    camera: { center: [114.1694, 22.3193], zoom: 10.5, pitch: 25, durationMs: 1200 },
  },
  {
    code: "TH",
    region: "asia",
    nameEn: "Thailand",
    nameZhTw: "泰國",
    camera: { center: [100.9925, 15.87], zoom: 5.4, pitch: 18, durationMs: 1200 },
  },

  // Europe
  {
    code: "GB",
    region: "europe",
    nameEn: "United Kingdom",
    nameZhTw: "英國",
    camera: { center: [-2.5, 54.5], zoom: 5.2, pitch: 18, durationMs: 1250 },
  },
  {
    code: "FR",
    region: "europe",
    nameEn: "France",
    nameZhTw: "法國",
    camera: { center: [2.2137, 46.2276], zoom: 5.4, pitch: 18, durationMs: 1250 },
  },
  {
    code: "DE",
    region: "europe",
    nameEn: "Germany",
    nameZhTw: "德國",
    camera: { center: [10.4515, 51.1657], zoom: 5.5, pitch: 18, durationMs: 1250 },
  },
  {
    code: "IT",
    region: "europe",
    nameEn: "Italy",
    nameZhTw: "義大利",
    camera: { center: [12.5674, 41.8719], zoom: 5.4, pitch: 18, durationMs: 1250 },
  },
  {
    code: "CH",
    region: "europe",
    nameEn: "Switzerland",
    nameZhTw: "瑞士",
    camera: { center: [8.2275, 46.8182], zoom: 7.2, pitch: 22, durationMs: 1200 },
  },
  {
    code: "ES",
    region: "europe",
    nameEn: "Spain",
    nameZhTw: "西班牙",
    camera: { center: [-3.7492, 40.4637], zoom: 5.4, pitch: 18, durationMs: 1250 },
  },
  {
    code: "NL",
    region: "europe",
    nameEn: "Netherlands",
    nameZhTw: "荷蘭",
    camera: { center: [5.2913, 52.1326], zoom: 6.8, pitch: 20, durationMs: 1200 },
  },

  // Americas
  {
    code: "US",
    region: "americas",
    nameEn: "United States",
    nameZhTw: "美國",
    camera: { center: [-98.5795, 39.8283], zoom: 3.5, pitch: 15, durationMs: 1300 },
  },
  {
    code: "CA",
    region: "americas",
    nameEn: "Canada",
    nameZhTw: "加拿大",
    camera: { center: [-106.3468, 56.1304], zoom: 3.2, pitch: 15, durationMs: 1300 },
  },

  // Oceania
  {
    code: "AU",
    region: "oceania",
    nameEn: "Australia",
    nameZhTw: "澳洲",
    camera: { center: [133.7751, -25.2744], zoom: 3.8, pitch: 15, durationMs: 1300 },
  },
  {
    code: "NZ",
    region: "oceania",
    nameEn: "New Zealand",
    nameZhTw: "紐西蘭",
    camera: { center: [174.886, -40.9006], zoom: 5.0, pitch: 18, durationMs: 1250 },
  },
];

/**
 * Layer 2 Coordinator:
 * Registry managing region-grouped curated Country Hub destinations (Asia, Europe,
 * Americas, Oceania), global world reset view, and the full searchable ISO 3166-1
 * alpha-2 bilingual country directory.
 */
export class CountryHubRegistry {
  private readonly definitions: readonly CountryHubDefinition[];
  private readonly byCode: ReadonlyMap<string, CountryHubDefinition>;
  private readonly worldCatalog: readonly CountryCatalogEntry[];
  private readonly catalogByCode: ReadonlyMap<string, CountryCatalogEntry>;
  private readonly worldCamera: CameraTarget;

  public constructor(
    definitions: readonly CountryHubDefinition[] = CURATED_REGIONAL_HUBS,
    worldCatalog: readonly CountryCatalogEntry[] = WORLD_COUNTRY_CATALOG,
    worldCamera: CameraTarget = WORLD_CAMERA_TARGET,
  ) {
    this.definitions = definitions;
    this.byCode = new Map(definitions.map((item) => [item.code, item]));
    this.worldCatalog = worldCatalog;
    this.catalogByCode = new Map(worldCatalog.map((entry) => [entry.code, entry]));
    this.worldCamera = worldCamera;
  }

  public getRegions(): readonly HubRegion[] {
    return HUB_REGIONS;
  }

  public getHubCountries(): readonly CountryHubDefinition[] {
    return this.definitions;
  }

  public getHubCountriesByRegion(region: HubRegion): readonly CountryHubDefinition[] {
    return this.definitions.filter((item) => item.region === region);
  }

  public getWorldView(): CameraTarget {
    return this.worldCamera;
  }

  public getCountryByCode(code: string): CountryHubDefinition | undefined {
    return this.byCode.get(code.trim().toUpperCase());
  }

  public getCameraTarget(code: string | "WORLD"): CameraTarget {
    if (code === "WORLD") {
      return this.worldCamera;
    }
    const found = this.getCountryByCode(code);
    return found ? found.camera : this.worldCamera;
  }

  public isHubCountry(code: string): boolean {
    return this.byCode.has(code.trim().toUpperCase());
  }

  public getAllWorldCountries(): readonly CountryCatalogEntry[] {
    return this.worldCatalog;
  }

  public getCountryDisplayName(code: string, locale: LocaleCode): string {
    const normalized = code.trim().toUpperCase();
    const hub = this.byCode.get(normalized);
    if (hub) {
      return locale === "zh-TW" ? hub.nameZhTw : hub.nameEn;
    }
    const catalogEntry = this.catalogByCode.get(normalized);
    if (catalogEntry) {
      return locale === "zh-TW" ? catalogEntry.nameZhTw : catalogEntry.nameEn;
    }
    const resolved = resolveFullCountryName(normalized, locale);
    return resolved ?? normalized;
  }

  public searchWorldCountries(query: string): readonly CountryCatalogEntry[] {
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
      return this.worldCatalog;
    }

    return this.worldCatalog.filter(
      (entry) =>
        entry.code.toLowerCase().includes(normalized) ||
        entry.nameEn.toLowerCase().includes(normalized) ||
        entry.nameZhTw.toLowerCase().includes(normalized),
    );
  }
}
