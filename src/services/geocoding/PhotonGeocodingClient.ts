import {
  GeodesicGeometryTool,
  analyzeGeocodingQuery,
  classifyGeocodingFeatureType,
  isEnglishSpeakingCountry,
  isTraditionalChineseCountry,
  localizeGeocodingTextForCountry,
  resolveCountryCodeFromLocation,
  validateGeocodingUrl,
  type AppMode,
  type Coordinates,
  type GeocodingResult,
  type LocaleCode,
  type ReverseGeocodingPrefill,
} from "../../domain/index.ts";
import { StorageAdapterFactory } from "../storage/StorageAdapterFactory.ts";

export interface PhotonGeocodingClientOptions {
  readonly appMode?: AppMode;
  readonly isTauriRuntime?: boolean;
  readonly proxyEndpoint?: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
  readonly tauriInvokeImpl?: <T>(
    cmd: string,
    args?: Record<string, unknown>,
  ) => Promise<T>;
}

export interface GeocodingSearchOptions {
  readonly biasCenter?: Coordinates;
}

interface PhotonFeatureRaw {
  readonly geometry?: {
    readonly type?: string;
    readonly coordinates?: readonly [number, number];
  };
  readonly properties?: {
    readonly osm_id?: number | string;
    readonly osm_key?: string;
    readonly osm_value?: string;
    readonly type?: string;
    readonly extent?: readonly [number, number, number, number];
    readonly name?: string;
    readonly housenumber?: string;
    readonly street?: string;
    readonly city?: string;
    readonly town?: string;
    readonly village?: string;
    readonly county?: string;
    readonly district?: string;
    readonly locality?: string;
    readonly state?: string;
    readonly country?: string;
    readonly countrycode?: string;
    readonly postcode?: string;
  };
}

interface PhotonResponseRaw {
  readonly features?: readonly PhotonFeatureRaw[];
}

interface NominatimItemRaw {
  readonly place_id?: number | string;
  readonly lat?: string;
  readonly lon?: string;
  readonly class?: string;
  readonly category?: string;
  readonly type?: string;
  readonly addresstype?: string;
  readonly boundingbox?: readonly [string, string, string, string];
  readonly name?: string;
  readonly display_name?: string;
  readonly address?: {
    readonly country_code?: string;
    readonly country?: string;
    readonly state?: string;
    readonly province?: string;
    readonly region?: string;
    readonly city?: string;
    readonly town?: string;
    readonly village?: string;
    readonly municipality?: string;
    readonly county?: string;
    readonly suburb?: string;
    readonly city_district?: string;
    readonly district?: string;
    readonly neighbourhood?: string;
    readonly road?: string;
    readonly pedestrian?: string;
    readonly house_number?: string;
    readonly building?: string;
    readonly amenity?: string;
    readonly shop?: string;
    readonly tourism?: string;
    readonly postcode?: string;
  };
}

function normalizeIso2(raw?: string): string {
  if (!raw) {
    return "";
  }
  const clean = raw.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(clean) ? clean : "";
}

function isValidBiasCenter(center?: Coordinates): center is Coordinates {
  if (!center || center.length < 2) {
    return false;
  }
  const [lng, lat] = center;
  return (
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    lng >= -180 &&
    lng <= 180 &&
    lat >= -90 &&
    lat <= 90
  );
}

function normalizePhotonExtent(
  extent?: readonly [number, number, number, number],
): readonly [number, number, number, number] | undefined {
  if (!extent || extent.length < 4) {
    return undefined;
  }
  // Photon GeoJSON `extent` is [minLon, maxLat, maxLon, minLat]
  const [minLon, maxLat, maxLon, minLat] = extent;
  if (
    !Number.isFinite(minLon) ||
    !Number.isFinite(maxLat) ||
    !Number.isFinite(maxLon) ||
    !Number.isFinite(minLat)
  ) {
    return undefined;
  }
  const west = Math.min(minLon, maxLon);
  const east = Math.max(minLon, maxLon);
  const south = Math.min(minLat, maxLat);
  const north = Math.max(minLat, maxLat);
  return [west, south, east, north];
}

function normalizeNominatimBbox(
  bbox?: readonly [string, string, string, string],
): readonly [number, number, number, number] | undefined {
  if (!bbox || bbox.length < 4) {
    return undefined;
  }
  // Nominatim `boundingbox` is [south, north, west, east]
  const south = Number(bbox[0]);
  const north = Number(bbox[1]);
  const west = Number(bbox[2]);
  const east = Number(bbox[3]);
  if (
    !Number.isFinite(south) ||
    !Number.isFinite(north) ||
    !Number.isFinite(west) ||
    !Number.isFinite(east)
  ) {
    return undefined;
  }
  return [
    Math.min(west, east),
    Math.min(south, north),
    Math.max(west, east),
    Math.max(south, north),
  ];
}

function formatPhotonAddress(props: NonNullable<PhotonFeatureRaw["properties"]>): string {
  const streetLine = [props.street, props.housenumber]
    .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
    .join(" ");
  const district = (props.district ?? props.locality ?? "").trim();
  const city = (props.city ?? props.town ?? props.village ?? "").trim();
  const state = (props.state ?? props.county ?? "").trim();
  const country = (props.country ?? "").trim();

  const parts: string[] = [];
  for (const part of [streetLine, district, city, state, country]) {
    if (part && !parts.includes(part)) {
      parts.push(part);
    }
  }
  return parts.join(", ");
}

function formatNominatimAddress(item: NominatimItemRaw): string {
  const addr = item.address;
  if (addr) {
    const roadLine = [addr.road ?? addr.pedestrian, addr.house_number]
      .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
      .join(" ");
    const district = (
      addr.suburb ??
      addr.city_district ??
      addr.district ??
      addr.neighbourhood ??
      ""
    ).trim();
    const city = (
      addr.city ??
      addr.town ??
      addr.village ??
      addr.municipality ??
      addr.county ??
      ""
    ).trim();
    const state = (addr.state ?? addr.province ?? "").trim();
    const country = (addr.country ?? "").trim();

    const parts: string[] = [];
    for (const part of [roadLine, district, city, state, country]) {
      if (part && !parts.includes(part)) {
        parts.push(part);
      }
    }
    if (parts.length > 0) {
      return parts.join(", ");
    }
  }
  return (item.display_name ?? "").trim();
}

/**
 * Layer 3 Specialized Service Tool:
 * Free, zero-API-key geocoding & reverse-geocoding client powered by Photon API
 * (`photon.komoot.io`) with automatic fallback to OpenStreetMap Nominatim
 * (`nominatim.openstreetmap.org`). Supports viewport location bias (`lat`/`lon`
 * and Nominatim `viewbox`) and routes through Tauri Rust IPC or Vite
 * `/api/geocode` proxy with strict SSRF allowlist protection.
 */
export class PhotonGeocodingClient {
  private readonly appMode: AppMode;
  private readonly isTauriRuntimeOverride?: boolean;
  private readonly proxyEndpoint: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly hasCustomFetch: boolean;
  private readonly geodesicTool = new GeodesicGeometryTool();
  private readonly tauriInvokeImpl?: <T>(
    cmd: string,
    args?: Record<string, unknown>,
  ) => Promise<T>;

  public constructor(options: PhotonGeocodingClientOptions = {}) {
    this.appMode = options.appMode ?? StorageAdapterFactory.resolveAppMode();
    this.isTauriRuntimeOverride = options.isTauriRuntime;
    this.proxyEndpoint = options.proxyEndpoint ?? "/api/geocode";
    this.timeoutMs = options.timeoutMs ?? 8_000;
    this.hasCustomFetch = Boolean(options.fetchImpl);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.tauriInvokeImpl = options.tauriInvokeImpl;
  }

  public buildPhotonSearchUrl(
    query: string,
    locale: LocaleCode,
    limit = 6,
    biasCenter?: Coordinates,
  ): string {
    const params = new URLSearchParams({
      q: query.trim(),
      limit: String(Math.max(1, Math.min(10, limit))),
      lang: locale === "zh-TW" ? "default" : "en",
    });
    if (isValidBiasCenter(biasCenter)) {
      params.set("lat", biasCenter[1].toFixed(4));
      params.set("lon", biasCenter[0].toFixed(4));
    }
    return validateGeocodingUrl(
      `https://photon.komoot.io/api?${params.toString()}`,
    );
  }

  public buildNominatimSearchUrl(
    query: string,
    locale: LocaleCode,
    limit = 6,
    biasCenter?: Coordinates,
    countryCode?: string,
  ): string {
    const params = new URLSearchParams({
      q: query.trim(),
      format: "jsonv2",
      addressdetails: "1",
      limit: String(Math.max(1, Math.min(10, limit))),
      "accept-language": locale === "zh-TW" ? "zh-TW,zh-Hant,zh,en" : "en",
    });
    if (countryCode && /^[A-Za-z]{2}$/.test(countryCode.trim())) {
      params.set("countrycodes", countryCode.trim().toLowerCase());
    }
    if (isValidBiasCenter(biasCenter)) {
      const [lng, lat] = biasCenter;
      const west = Math.max(-180, lng - 1.5).toFixed(4);
      const east = Math.min(180, lng + 1.5).toFixed(4);
      const north = Math.min(85, lat + 1.5).toFixed(4);
      const south = Math.max(-85, lat - 1.5).toFixed(4);
      params.set("viewbox", `${west},${north},${east},${south}`);
    }
    return validateGeocodingUrl(
      `https://nominatim.openstreetmap.org/search?${params.toString()}`,
    );
  }

  public buildPhotonReverseUrl(lng: number, lat: number): string {
    const params = new URLSearchParams({
      lon: lng.toFixed(6),
      lat: lat.toFixed(6),
      limit: "1",
    });
    return validateGeocodingUrl(
      `https://photon.komoot.io/reverse?${params.toString()}`,
    );
  }

  public buildNominatimReverseUrl(
    lng: number,
    lat: number,
    locale: LocaleCode,
  ): string {
    const params = new URLSearchParams({
      lon: lng.toFixed(6),
      lat: lat.toFixed(6),
      zoom: "18",
      format: "jsonv2",
      addressdetails: "1",
      "accept-language": locale === "zh-TW" ? "zh-TW,zh-Hant,zh,en" : "en",
    });
    return validateGeocodingUrl(
      `https://nominatim.openstreetmap.org/reverse?${params.toString()}`,
    );
  }

  public async search(
    query: string,
    locale: LocaleCode,
    limit = 6,
    options: GeocodingSearchOptions = {},
  ): Promise<readonly GeocodingResult[]> {
    const trimmed = query.trim();
    if (trimmed.length === 0) {
      return [];
    }

    const plan = analyzeGeocodingQuery(trimmed);
    const candidates =
      plan.candidateQueries.length > 0 ? plan.candidateQueries : [trimmed];
    // Explicit destination queries (e.g. "韓國首爾", "東京Lumine") override any
    // stale viewport bias from a different country so Taipei never hijacks Seoul.
    const effectiveBiasCenter = plan.targetBiasCenter ?? options.biasCenter;
    const targetCountryCode = plan.targetCountryCode;
    const fetchLimit = Math.min(10, Math.max(limit, limit + 2));

    const collected: GeocodingResult[] = [];
    let lastError: unknown = null;

    // Try up to 2 normalized Photon candidates before falling back to Nominatim
    const photonCandidates = candidates.slice(0, 2);
    for (const candidateQuery of photonCandidates) {
      try {
        const photonUrl = this.buildPhotonSearchUrl(
          candidateQuery,
          locale,
          fetchLimit,
          effectiveBiasCenter,
        );
        const rawJson = await this.fetchJson(photonUrl);
        const parsed = this.parsePhotonResponse(rawJson as PhotonResponseRaw);
        if (parsed.length > 0) {
          collected.push(...parsed);
          if (
            this.hasSatisfactorySearchHits(
              collected,
              targetCountryCode,
              effectiveBiasCenter,
            )
          ) {
            return this.finalizeSearchResults(
              collected,
              locale,
              limit,
              targetCountryCode,
              effectiveBiasCenter,
            );
          }
        }
      } catch (photonError) {
        lastError = photonError;
        console.warn(
          "[PhotonGeocodingClient] Photon search failed, falling back to Nominatim:",
          photonError instanceof Error
            ? photonError.message
            : String(photonError),
        );
        break;
      }
    }

    // Fallback to Nominatim when Photon fails, returns empty, or misses target country / local area
    const nominatimQuery = candidates[0] ?? trimmed;
    try {
      const nominatimUrl = this.buildNominatimSearchUrl(
        nominatimQuery,
        locale,
        fetchLimit,
        effectiveBiasCenter,
        targetCountryCode,
      );
      const rawFallback = await this.fetchJson(nominatimUrl);
      const fallbackParsed = this.parseNominatimSearchResponse(rawFallback);
      if (fallbackParsed.length > 0) {
        collected.push(...fallbackParsed);
      }
    } catch (nominatimError) {
      if (collected.length === 0) {
        throw lastError ?? nominatimError;
      }
    }

    if (collected.length === 0 && lastError) {
      throw lastError;
    }

    return this.finalizeSearchResults(
      collected,
      locale,
      limit,
      targetCountryCode,
      effectiveBiasCenter,
    );
  }

  private hasSatisfactorySearchHits(
    results: readonly GeocodingResult[],
    targetCountryCode?: string,
    biasCenter?: Coordinates,
  ): boolean {
    if (results.length === 0) {
      return false;
    }
    if (targetCountryCode) {
      return results.some((item) => item.countryCode === targetCountryCode);
    }
    if (isValidBiasCenter(biasCenter)) {
      return results.some(
        (item) =>
          this.geodesicTool.haversineDistanceKm(biasCenter, [
            item.lng,
            item.lat,
          ]) <= 800,
      );
    }
    return true;
  }

  private finalizeSearchResults(
    rawResults: readonly GeocodingResult[],
    locale: LocaleCode,
    limit: number,
    targetCountryCode?: string,
    biasCenter?: Coordinates,
  ): readonly GeocodingResult[] {
    const localized = rawResults.map((item) =>
      this.localizeGeocodingResult(item, locale),
    );

    // Deduplicate identical titles at nearly identical coordinates
    const deduped: GeocodingResult[] = [];
    for (const item of localized) {
      const normTitle = item.title.trim().toLowerCase();
      const duplicate = deduped.some(
        (existing) =>
          existing.title.trim().toLowerCase() === normTitle &&
          Math.abs(existing.lng - item.lng) < 0.002 &&
          Math.abs(existing.lat - item.lat) < 0.002,
      );
      if (!duplicate) {
        deduped.push(item);
      }
    }

    // If user explicitly named a country and we found results in that country,
    // filter out unrelated wrong-country false positives (e.g. TW restaurant for "韓國首爾")
    const countryFiltered =
      targetCountryCode &&
      deduped.some((item) => item.countryCode === targetCountryCode)
        ? deduped.filter((item) => item.countryCode === targetCountryCode)
        : deduped;

    // Proximity tier ranking when searching inside an active viewport or target city
    if (isValidBiasCenter(biasCenter)) {
      const scored = countryFiltered.map((item, idx) => {
        const distKm = this.geodesicTool.haversineDistanceKm(biasCenter, [
          item.lng,
          item.lat,
        ]);
        const tier =
          distKm <= 25 ? 0 : distKm <= 150 ? 1 : distKm <= 800 ? 2 : 3;
        return { item, idx, tier, distKm };
      });
      scored.sort((a, b) => {
        if (a.tier !== b.tier) {
          return a.tier - b.tier;
        }
        // Within local viewport tiers (<= 150km), prefer closer POIs first
        if (a.tier <= 1 && Math.abs(a.distKm - b.distKm) > 0.3) {
          return a.distKm - b.distKm;
        }
        return a.idx - b.idx;
      });
      return scored.slice(0, limit).map((entry) => entry.item);
    }

    return countryFiltered.slice(0, limit);
  }

  public async reverse(
    lng: number,
    lat: number,
    locale: LocaleCode,
  ): Promise<ReverseGeocodingPrefill | null> {
    let photonCandidate: ReverseGeocodingPrefill | null = null;

    try {
      const photonUrl = this.buildPhotonReverseUrl(lng, lat);
      const rawJson = await this.fetchJson(photonUrl);
      const parsed = this.parsePhotonResponse(rawJson as PhotonResponseRaw);
      const rawFeature = (rawJson as PhotonResponseRaw)?.features?.[0];
      if (parsed[0]) {
        const hit = this.localizeGeocodingResult(parsed[0], locale);
        const rawDistrict = (
          rawFeature?.properties?.district ??
          rawFeature?.properties?.locality ??
          ""
        ).trim();
        const district = localizeGeocodingTextForCountry(
          rawDistrict,
          hit.countryCode,
          locale,
        );
        photonCandidate = {
          title: hit.title,
          ...(hit.address ? { address: hit.address } : {}),
          countryCode: hit.countryCode || undefined,
          city: hit.city || undefined,
          ...(district ? { district } : {}),
          stateOrRegion: hit.stateOrRegion,
          ...(hit.osmKey ? { osmKey: hit.osmKey } : {}),
          ...(hit.osmValue ? { osmValue: hit.osmValue } : {}),
          ...(hit.featureType ? { featureType: hit.featureType } : {}),
          lng,
          lat,
        };
        const hasSpecificBuildingInfo = Boolean(
          rawFeature?.properties?.name ||
            rawFeature?.properties?.housenumber ||
            rawFeature?.properties?.street,
        );
        const needsZhTwForeignUpgrade =
          locale === "zh-TW" &&
          Boolean(hit.countryCode) &&
          !isEnglishSpeakingCountry(hit.countryCode) &&
          !isTraditionalChineseCountry(hit.countryCode);

        if (hasSpecificBuildingInfo && !needsZhTwForeignUpgrade) {
          return photonCandidate;
        }
      }
    } catch (photonError) {
      console.warn(
        "[PhotonGeocodingClient] Photon reverse geocode failed, falling back to Nominatim:",
        photonError instanceof Error ? photonError.message : String(photonError),
      );
    }

    try {
      const nominatimUrl = this.buildNominatimReverseUrl(lng, lat, locale);
      const rawFallback = (await this.fetchJson(nominatimUrl)) as NominatimItemRaw;
      const parsedItem = this.parseNominatimItem(rawFallback, 0);
      if (!parsedItem) {
        return photonCandidate;
      }
      const normalized = this.localizeGeocodingResult(parsedItem, locale);
      const rawDistrict = (
        rawFallback.address?.suburb ??
        rawFallback.address?.city_district ??
        rawFallback.address?.district ??
        ""
      ).trim();
      const district = localizeGeocodingTextForCountry(
        rawDistrict,
        normalized.countryCode,
        locale,
      );
      return {
        title: normalized.title,
        ...(normalized.address ? { address: normalized.address } : {}),
        countryCode: normalized.countryCode || photonCandidate?.countryCode || undefined,
        city: normalized.city || photonCandidate?.city || undefined,
        ...(district ? { district } : {}),
        stateOrRegion: normalized.stateOrRegion ?? photonCandidate?.stateOrRegion,
        ...(normalized.osmKey ? { osmKey: normalized.osmKey } : {}),
        ...(normalized.osmValue ? { osmValue: normalized.osmValue } : {}),
        ...(normalized.featureType ? { featureType: normalized.featureType } : {}),
        lng,
        lat,
      };
    } catch {
      return photonCandidate;
    }
  }

  private localizeGeocodingResult(
    item: GeocodingResult,
    locale: LocaleCode,
  ): GeocodingResult {
    if (locale !== "zh-TW" || isEnglishSpeakingCountry(item.countryCode)) {
      return item;
    }
    const loc = (value: string): string =>
      localizeGeocodingTextForCountry(value, item.countryCode, locale);
    const locCommaList = (value: string): string =>
      value
        .split(",")
        .map((segment) => loc(segment))
        .filter((segment) => segment.length > 0)
        .join(", ");

    return {
      ...item,
      title: loc(item.title),
      subtitle: item.subtitle ? locCommaList(item.subtitle) : item.subtitle,
      ...(item.address ? { address: locCommaList(item.address) } : {}),
      city: loc(item.city),
      ...(item.stateOrRegion
        ? { stateOrRegion: loc(item.stateOrRegion) }
        : {}),
    };
  }

  public parsePhotonResponse(raw: PhotonResponseRaw): GeocodingResult[] {
    if (!raw || !Array.isArray(raw.features)) {
      return [];
    }

    const results: GeocodingResult[] = [];
    for (let index = 0; index < raw.features.length; index += 1) {
      const feature = raw.features[index];
      const coords = feature?.geometry?.coordinates;
      const props = feature?.properties;
      if (
        !coords ||
        coords.length < 2 ||
        !Number.isFinite(coords[0]) ||
        !Number.isFinite(coords[1]) ||
        !props
      ) {
        continue;
      }

      const lng = Number(coords[0].toFixed(5));
      const lat = Number(coords[1].toFixed(5));
      const address = formatPhotonAddress(props);
      const countryCode =
        resolveCountryCodeFromLocation({
          countryCode: normalizeIso2(props.countrycode),
          countryName: props.country,
          address,
          coordinates: [lng, lat],
        }) ?? "";
      const city = (
        props.city ??
        props.town ??
        props.village ??
        props.locality ??
        props.district ??
        props.county ??
        props.name ??
        ""
      ).trim();
      const stateOrRegion = (props.state ?? props.county ?? "").trim() || undefined;
      const streetWithNumber = [props.street, props.housenumber]
        .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
        .join(" ")
        .trim();
      const title = (
        props.name ??
        streetWithNumber ??
        city ??
        props.country ??
        ""
      ).trim();
      if (!title) {
        continue;
      }

      const bbox = normalizePhotonExtent(props.extent);
      const featureType = classifyGeocodingFeatureType({
        osmKey: props.osm_key,
        osmValue: props.osm_value,
        photonType: props.type,
        hasHouseNumber: Boolean(props.housenumber),
        hasStreet: Boolean(props.street),
        bbox,
      });

      const subtitleParts = [
        streetWithNumber && streetWithNumber !== title ? streetWithNumber : "",
        props.district && props.district !== city && props.district !== title
          ? props.district
          : "",
        city && city !== title ? city : "",
        stateOrRegion && stateOrRegion !== city && stateOrRegion !== title
          ? stateOrRegion
          : "",
        props.country ?? countryCode,
      ].filter((part) => part.length > 0);

      results.push({
        id: `photon-${props.osm_id ?? index}-${lng}-${lat}`,
        title,
        subtitle: subtitleParts.join(", "),
        ...(address ? { address } : {}),
        countryCode: countryCode || "US",
        city: city || title,
        ...(stateOrRegion ? { stateOrRegion } : {}),
        lng,
        lat,
        ...(props.osm_key ? { osmKey: props.osm_key } : {}),
        ...(props.osm_value ? { osmValue: props.osm_value } : {}),
        featureType,
        ...(bbox ? { bbox } : {}),
        provider: "photon",
      });
    }

    return results;
  }

  public parseNominatimSearchResponse(raw: unknown): GeocodingResult[] {
    if (!Array.isArray(raw)) {
      return [];
    }
    const results: GeocodingResult[] = [];
    for (let index = 0; index < raw.length; index += 1) {
      const parsed = this.parseNominatimItem(
        raw[index] as NominatimItemRaw,
        index,
      );
      if (parsed) {
        results.push(parsed);
      }
    }
    return results;
  }

  private parseNominatimItem(
    item: NominatimItemRaw | null | undefined,
    index: number,
  ): GeocodingResult | null {
    if (!item) {
      return null;
    }
    const lng = Number(item.lon);
    const lat = Number(item.lat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      return null;
    }

    const addr = item.address ?? {};
    const address = formatNominatimAddress(item);
    const countryCode =
      resolveCountryCodeFromLocation({
        countryCode: normalizeIso2(addr.country_code),
        countryName: addr.country,
        address: address || item.display_name,
        coordinates: [lng, lat],
      }) ?? "";
    const city = (
      addr.city ??
      addr.town ??
      addr.village ??
      addr.municipality ??
      addr.county ??
      addr.suburb ??
      ""
    ).trim();
    const stateOrRegion =
      (addr.state ?? addr.province ?? addr.region ?? "").trim() || undefined;

    const roadWithNumber = [addr.road ?? addr.pedestrian, addr.house_number]
      .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
      .join(" ")
      .trim();
    const firstDisplaySegment =
      item.display_name?.split(",")[0]?.trim() ?? "";
    const title = (
      item.name ||
      addr.shop ||
      addr.amenity ||
      addr.tourism ||
      addr.building ||
      roadWithNumber ||
      firstDisplaySegment ||
      city
    ).trim();
    if (!title) {
      return null;
    }

    const bbox = normalizeNominatimBbox(item.boundingbox);
    const osmKey = (item.class ?? item.category ?? "").trim() || undefined;
    const osmValue = (item.type ?? item.addresstype ?? "").trim() || undefined;
    const featureType = classifyGeocodingFeatureType({
      osmKey,
      osmValue,
      hasHouseNumber: Boolean(addr.house_number),
      hasStreet: Boolean(addr.road || addr.pedestrian),
      bbox,
    });

    const subtitleParts = [
      roadWithNumber && roadWithNumber !== title ? roadWithNumber : "",
      city && city !== title ? city : "",
      stateOrRegion && stateOrRegion !== city && stateOrRegion !== title
        ? stateOrRegion
        : "",
      addr.country ?? countryCode,
    ].filter((part) => part.length > 0);

    return {
      id: `nominatim-${item.place_id ?? index}-${lng.toFixed(5)}-${lat.toFixed(5)}`,
      title,
      subtitle: subtitleParts.join(", "),
      ...(address ? { address } : {}),
      countryCode: countryCode || "US",
      city: city || title,
      ...(stateOrRegion ? { stateOrRegion } : {}),
      lng: Number(lng.toFixed(5)),
      lat: Number(lat.toFixed(5)),
      ...(osmKey ? { osmKey } : {}),
      ...(osmValue ? { osmValue } : {}),
      featureType,
      ...(bbox ? { bbox } : {}),
      provider: "nominatim",
    };
  }

  private isTauriEnvironment(): boolean {
    return (
      this.isTauriRuntimeOverride ?? StorageAdapterFactory.isTauriEnvironment()
    );
  }

  private async resolveTauriInvoke(): Promise<
    <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>
  > {
    if (this.tauriInvokeImpl) {
      return this.tauriInvokeImpl;
    }
    const core = await import("@tauri-apps/api/core");
    return core.invoke;
  }

  private async fetchJson(rawUrl: string): Promise<unknown> {
    const validatedUrl = validateGeocodingUrl(rawUrl);

    if (this.isTauriEnvironment()) {
      const invoke = await this.resolveTauriInvoke();
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        setTimeout(() => {
          reject(new Error("Geocoding request timed out in desktop client."));
        }, this.timeoutMs);
      });
      const text = await Promise.race([
        invoke<string>("fetch_geocoding_json", { url: validatedUrl }),
        timeoutPromise,
      ]);
      return JSON.parse(text) as unknown;
    }

    // In static viewer/pwa modes (no local dev server), query Photon/Nominatim directly over HTTPS.
    const requestUrl =
      this.appMode === "viewer" || this.appMode === "pwa"
        ? validatedUrl
        : `${this.proxyEndpoint}?url=${encodeURIComponent(validatedUrl)}`;

    if (
      !this.hasCustomFetch &&
      requestUrl.startsWith("/") &&
      typeof window === "undefined"
    ) {
      throw new Error(
        "Relative /api/geocode proxy is unavailable in headless Node runtime.",
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(requestUrl, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`Geocoding proxy returned HTTP ${response.status}.`);
      }
      return (await response.json()) as unknown;
    } finally {
      clearTimeout(timer);
    }
  }
}
