import { readFileSync } from "node:fs";
import path from "node:path";
import type { PickingInfo } from "@deck.gl/core";
import { describe, expect, it, vi } from "vitest";
import {
  InMemoryFallbackBackend,
  LightweightAnalyticsEngine,
  SpatialQueryEngine,
  SpatialSqlGuard,
  type ISpatialQueryBackend,
} from "../src/analytics/index.ts";
import { DuckDbWasmBackend as ViewerReplacedBackend } from "../src/analytics/DuckDbWasmBackend.viewer.ts";
import {
  AnalyticsCoordinator,
  CountryHubRegistry,
  FilterSearchCoordinator,
  LocaleCoordinator,
  MapEngineCoordinator,
  PlaceRepositoryManager,
  WorkspaceDatasetManager,
} from "../src/coordinators/index.ts";
import {
  CsvGeoJsonParser,
  GeoJsonValidator,
  MetricsAggregator,
  type OverlayWorkspaceDataset,
  type PlaceFeature,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import { DeckGlLayerRenderer, MapSurface } from "../src/map/index.ts";
import { PlaceApiClient, WorkspaceApiClient } from "../src/services/index.ts";
import {
  PERSONAL_TRAVEL_WORKSPACE_ID,
  SeedDataFactory,
  US_DATACENTERS_WORKSPACE_ID,
} from "../server/SeedDataFactory.ts";

describe("DeckGlLayerRenderer (Layer 3 deck.gl 3D Lens Tool)", () => {
  const factory = new SeedDataFactory();
  const dcPlaces = factory.createUsDataCentersCollection().features;
  const travelPlaces = factory.createSeedCollection().features;

  it("constructs HexagonLayer, HeatmapLayer, ArcLayer, and overlay ScatterplotLayer dynamically", () => {
    const renderer = new DeckGlLayerRenderer(new MapSurface());
    renderer.updatePrimaryPlaces(dcPlaces);

    // Default lens "none" emits zero primary deck layers
    expect(renderer.buildLayers()).toHaveLength(0);

    // 1. 3D Hexagon lens with custom radius & metric weight
    renderer.setLensMode("hexagon3d");
    renderer.setLensConfig({
      radiusKm: 180,
      elevationScale: 420,
      weightMetricField: "powerMW",
    });
    const hexLayers = renderer.buildLayers();
    expect(hexLayers).toHaveLength(1);
    expect(hexLayers[0]?.id).toBe("my-world-map-deck-hexagon3d");
    expect((hexLayers[0]?.props as { radius?: number }).radius).toBe(180000);
    expect(
      (hexLayers[0]?.props as { elevationScale?: number }).elevationScale,
    ).toBe(420);

    // 2. Heatmap lens
    renderer.setLensMode("heatmap");
    const heatLayers = renderer.buildLayers();
    expect(heatLayers).toHaveLength(1);
    expect(heatLayers[0]?.id).toBe("my-world-map-deck-heatmap");

    // 3. Arc lens (chronological visitedDate ordering)
    renderer.updatePrimaryPlaces(travelPlaces);
    renderer.setLensMode("arc");
    const arcSegments = renderer.buildArcSegments(travelPlaces);
    expect(arcSegments.length).toBeGreaterThanOrEqual(5);
    const arcLayers = renderer.buildLayers();
    expect(arcLayers).toHaveLength(1);
    expect(arcLayers[0]?.id).toBe("my-world-map-deck-arc");

    // 4. Multi-workspace overlay scatterplot layers coexist with active lens
    const overlay: OverlayWorkspaceDataset = {
      workspaceId: US_DATACENTERS_WORKSPACE_ID,
      name: { "zh-TW": "美國資料中心", en: "US Data Centers" },
      color: "#a78bfa",
      places: dcPlaces,
    };
    renderer.updateOverlayDatasets([overlay]);
    const combinedLayers = renderer.buildLayers();
    expect(combinedLayers).toHaveLength(2);
    expect(combinedLayers[1]?.id).toBe(
      `my-world-map-deck-overlay-${US_DATACENTERS_WORKSPACE_ID}`,
    );
  });

  it("groups arc trajectories by explicit tripId / groupId attributes when present", () => {
    const renderer = new DeckGlLayerRenderer(new MapSurface());
    const now = "2026-01-01T00:00:00.000Z";
    const makeStop = (
      id: string,
      title: string,
      coords: [number, number],
      tripId: string,
      visitedDate: string,
    ): PlaceFeature => ({
      type: "Feature",
      id,
      geometry: { type: "Point", coordinates: coords },
      properties: {
        id,
        title,
        countryCode: "JP",
        city: title,
        status: "visited",
        category: "travel",
        tags: [],
        visitedDate,
        markdownNote: "",
        images: [],
        attributes: { tripId },
        metrics: {},
        createdAt: now,
        updatedAt: now,
      },
    });

    const stops = [
      makeStop("s1", "Tokyo", [139.7, 35.68], "japan-2025", "2025-11-01"),
      makeStop("s2", "Kyoto", [135.76, 35.01], "japan-2025", "2025-11-03"),
      makeStop("s3", "Osaka", [135.5, 34.69], "japan-2025", "2025-11-05"),
    ];

    const segments = renderer.buildArcSegments(stops);
    expect(segments).toHaveLength(2);
    expect(segments[0]?.sourceTitle).toBe("Tokyo");
    expect(segments[0]?.targetTitle).toBe("Kyoto");
    expect(segments[1]?.sourceTitle).toBe("Kyoto");
    expect(segments[1]?.targetTitle).toBe("Osaka");
  });

  it("extracts structured hover tooltip data (count, metric sum, sample titles) from hexagon PickingInfo", () => {
    const renderer = new DeckGlLayerRenderer(new MapSurface());
    renderer.setLensConfig({
      radiusKm: 120,
      elevationScale: 250,
      weightMetricField: "powerMW",
    });

    const sampleTwo = dcPlaces.slice(0, 2);
    const mockPickingInfo = {
      picked: true,
      x: 320,
      y: 210,
      object: {
        points: sampleTwo.map((feat) => ({ source: feat })),
      },
    } as unknown as PickingInfo;

    const tooltip = renderer.extractHoverTooltip(mockPickingInfo);
    expect(tooltip).not.toBeNull();
    expect(tooltip?.count).toBe(2);
    expect(tooltip?.metricField).toBe("powerMW");
    expect(tooltip?.metricSum).toBe(
      (sampleTwo[0]?.properties.metrics["powerMW"] ?? 0) +
        (sampleTwo[1]?.properties.metrics["powerMW"] ?? 0),
    );
    expect(tooltip?.sampleTitles).toEqual(
      sampleTwo.map((f) => f.properties.title),
    );
  });
});

describe("SpatialQueryEngine & ISpatialQueryBackend (Layer 3 SQL / Fallback Engine)", () => {
  const factory = new SeedDataFactory();
  const dcPlaces = factory.createUsDataCentersCollection().features;
  const travelPlaces = factory.createSeedCollection().features;

  it("SpatialSqlGuard blocks SQL injection identifiers and builds parameterized bbox clauses", () => {
    expect(() =>
      SpatialSqlGuard.assertSafeIdentifier("operator; DROP TABLE primary_places"),
    ).toThrow();
    expect(() => SpatialSqlGuard.assertSafeIdentifier("1invalid")).toThrow();
    expect(SpatialSqlGuard.assertSafeIdentifier("powerMW")).toBe("powerMW");

    const normalBbox = SpatialSqlGuard.buildBboxWhereClause({
      west: -125,
      south: 30,
      east: -70,
      north: 50,
    });
    expect(normalBbox.sql).toBe("lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?");
    expect(normalBbox.params).toEqual([30, 50, -125, -70]);

    const wrapBbox = SpatialSqlGuard.buildBboxWhereClause({
      west: 170,
      south: -45,
      east: -170,
      north: 45,
    });
    expect(wrapBbox.sql).toContain("OR lng <=");
    expect(wrapBbox.params).toEqual([-45, 45, 170, -170]);
  });

  it("executes bbox filtering, GROUP BY, Top-N, overlay cross-comparison, and proximity queries consistently", async () => {
    const engine = new SpatialQueryEngine({
      backend: new InMemoryFallbackBackend(),
    });
    await engine.syncPrimaryPlaces(dcPlaces);
    await engine.syncOverlayDatasets([
      {
        workspaceId: PERSONAL_TRAVEL_WORKSPACE_ID,
        name: { "zh-TW": "旅遊", en: "Travel" },
        color: "#a78bfa",
        places: travelPlaces,
      },
    ]);

    const fullSummary = await engine.queryMetricsSummary({
      bounds: null,
      metricFields: ["powerMW", "facilityCount"],
    });
    expect(fullSummary.telemetry.engineName).toBe("InMemoryFallback");
    expect(fullSummary.data.totalPlaces).toBe(24);
    expect(fullSummary.data.metricAggregates[0]?.field).toBe("powerMW");
    expect(fullSummary.data.metricAggregates[0]?.sum).toBeGreaterThan(5000);

    // Viewport bbox covering Northern California / Silicon Valley
    const caBbox = { west: -123, south: 36.5, east: -121, north: 38.5 };
    const caBreakdown = await engine.queryDimensionBreakdown({
      bounds: caBbox,
      dimensionField: "stateOrRegion",
      metricField: "powerMW",
      limit: 5,
    });
    expect(caBreakdown.data).toHaveLength(1);
    expect(caBreakdown.data[0]?.key).toBe("California");
    expect(caBreakdown.data[0]?.count).toBe(2);

    // Cross-dataset comparison in California (DCs vs. SF/Mountain View travel pins)
    const compare = await engine.queryOverlayCrossCompare({
      bounds: caBbox,
      dimensionField: "stateOrRegion",
      metricField: "powerMW",
      limit: 5,
    });
    expect(compare.data[0]).toEqual(
      expect.objectContaining({
        key: "California",
        primaryCount: 2,
        overlayCount: 2,
      }),
    );

    // Proximity matching (Computer History Museum in Mountain View is < 15km from Santa Clara DCs)
    const proximity = await engine.queryProximityPairs({
      bounds: caBbox,
      maxDistanceKm: 25,
      limit: 10,
    });
    expect(proximity.data.length).toBeGreaterThanOrEqual(2);
    expect(proximity.data[0]!.distanceKm).toBeLessThan(20);

    await engine.dispose();
  });

  it("gracefully falls back when a browser WASM backend cannot initialize", async () => {
    const failingBackend: ISpatialQueryBackend = {
      engineName: "DuckDB-WASM",
      initialize: async () => {
        throw new Error("Simulated WASM load error");
      },
      syncPrimaryPlaces: async () => {},
      syncOverlayDatasets: async () => {},
      queryMetricsSummary: async () => {
        throw new Error("Unreachable");
      },
      queryDimensionBreakdown: async () => [],
      queryOverlayCrossCompare: async () => [],
      queryProximityPairs: async () => [],
      queryWithinRadius: async () => {
        throw new Error("Unreachable");
      },
      dispose: async () => {},
    };

    const injectedEngine = new SpatialQueryEngine({ backend: failingBackend });
    await expect(injectedEngine.ensureReady()).rejects.toThrow(
      "Simulated WASM load error",
    );

    // Default engine in Node environment cleanly degrades to InMemoryFallbackBackend
    const autoEngine = new SpatialQueryEngine({ preferWasm: true });
    const activeBackend = await autoEngine.ensureReady();
    expect(activeBackend.engineName).toBe("InMemoryFallback");
    await autoEngine.dispose();
  });

  it("LightweightAnalyticsEngine matches reference DuckDB-contract outputs across KPI, Top-N, bbox sync, cross-filtering, overlays, and radius queries", async () => {
    const referenceBackend = new InMemoryFallbackBackend();
    const lightweightBackend = new LightweightAnalyticsEngine();
    const viewerAliasBackend = new ViewerReplacedBackend();

    expect(lightweightBackend.engineName).toBe("LightweightAnalytics");
    expect(viewerAliasBackend.engineName).toBe("LightweightAnalytics");

    // Ensure viewer replacement module contains zero DuckDB or external CDN references
    const viewerShimSrc = readFileSync(
      path.resolve(process.cwd(), "src/analytics/DuckDbWasmBackend.viewer.ts"),
      "utf8",
    );
    const lightweightSrc = readFileSync(
      path.resolve(process.cwd(), "src/analytics/LightweightAnalyticsEngine.ts"),
      "utf8",
    );
    expect(viewerShimSrc).not.toContain("@duckdb/duckdb-wasm");
    expect(viewerShimSrc).not.toContain("https://");
    expect(lightweightSrc).not.toContain("@duckdb/duckdb-wasm");
    expect(lightweightSrc).not.toContain("https://");

    const overlays: OverlayWorkspaceDataset[] = [
      {
        workspaceId: PERSONAL_TRAVEL_WORKSPACE_ID,
        name: { "zh-TW": "旅遊", en: "Travel" },
        color: "#a78bfa",
        places: travelPlaces,
      },
    ];

    await Promise.all([
      referenceBackend.initialize(),
      lightweightBackend.initialize(),
      viewerAliasBackend.initialize(),
    ]);
    await Promise.all([
      referenceBackend.syncPrimaryPlaces(dcPlaces),
      lightweightBackend.syncPrimaryPlaces(dcPlaces),
      viewerAliasBackend.syncPrimaryPlaces(dcPlaces),
      referenceBackend.syncOverlayDatasets(overlays),
      lightweightBackend.syncOverlayDatasets(overlays),
      viewerAliasBackend.syncOverlayDatasets(overlays),
    ]);

    // 1. Full summary KPIs (count, uniqueCountries, uniqueRegions, sum/avg/min/max)
    const refSummary = await referenceBackend.queryMetricsSummary({
      bounds: null,
      metricFields: ["powerMW", "facilityCount"],
    });
    const liteSummary = await lightweightBackend.queryMetricsSummary({
      bounds: null,
      metricFields: ["powerMW", "facilityCount"],
    });
    const aliasSummary = await viewerAliasBackend.queryMetricsSummary({
      bounds: null,
      metricFields: ["powerMW", "facilityCount"],
    });
    expect(liteSummary).toEqual(refSummary);
    expect(aliasSummary).toEqual(refSummary);

    // 2. Top-N region & operator breakdown
    const refRegions = await referenceBackend.queryDimensionBreakdown({
      bounds: null,
      dimensionField: "stateOrRegion",
      metricField: "powerMW",
      limit: 8,
    });
    const liteRegions = await lightweightBackend.queryDimensionBreakdown({
      bounds: null,
      dimensionField: "stateOrRegion",
      metricField: "powerMW",
      limit: 8,
    });
    expect(liteRegions).toEqual(refRegions);

    const refOperators = await referenceBackend.queryDimensionBreakdown({
      bounds: null,
      dimensionField: "operator",
      metricField: "powerMW",
      limit: 8,
    });
    const liteOperators = await lightweightBackend.queryDimensionBreakdown({
      bounds: null,
      dimensionField: "operator",
      metricField: "powerMW",
      limit: 8,
    });
    expect(liteOperators).toEqual(refOperators);

    // 3. Viewport bbox sync + overlay cross-compare + proximity + radius buffer
    const caBbox = { west: -123, south: 36.5, east: -121, north: 38.5 };
    expect(
      await lightweightBackend.queryMetricsSummary({
        bounds: caBbox,
        metricFields: ["powerMW"],
      }),
    ).toEqual(
      await referenceBackend.queryMetricsSummary({
        bounds: caBbox,
        metricFields: ["powerMW"],
      }),
    );
    expect(
      await lightweightBackend.queryOverlayCrossCompare({
        bounds: caBbox,
        dimensionField: "stateOrRegion",
        metricField: "powerMW",
        limit: 8,
      }),
    ).toEqual(
      await referenceBackend.queryOverlayCrossCompare({
        bounds: caBbox,
        dimensionField: "stateOrRegion",
        metricField: "powerMW",
        limit: 8,
      }),
    );
    expect(
      await lightweightBackend.queryProximityPairs({
        bounds: caBbox,
        maxDistanceKm: 25,
        limit: 10,
      }),
    ).toEqual(
      await referenceBackend.queryProximityPairs({
        bounds: caBbox,
        maxDistanceKm: 25,
        limit: 10,
      }),
    );
    expect(
      await lightweightBackend.queryWithinRadius({
        centerLng: -77.4874,
        centerLat: 39.0438,
        radiusKm: 150,
        metricFields: ["powerMW", "facilityCount"],
      }),
    ).toEqual(
      await referenceBackend.queryWithinRadius({
        centerLng: -77.4874,
        centerLat: 39.0438,
        radiusKm: 150,
        metricFields: ["powerMW", "facilityCount"],
      }),
    );

    // 4. End-to-end AnalyticsCoordinator + viewport sync + cross-filtering parity
    const dcMeta = factory
      .createDefaultWorkspaceManifest()
      .workspaces.find((ws) => ws.id === US_DATACENTERS_WORKSPACE_ID)!;

    const refCoord = new AnalyticsCoordinator(
      new MetricsAggregator(),
      new SpatialQueryEngine({ backend: new InMemoryFallbackBackend() }),
    );
    const liteCoord = new AnalyticsCoordinator(
      new MetricsAggregator(),
      new SpatialQueryEngine({ backend: new LightweightAnalyticsEngine() }),
    );
    refCoord.setViewportSync(true);
    refCoord.setViewportBounds(caBbox);
    liteCoord.setViewportSync(true);
    liteCoord.setViewportBounds(caBbox);

    const refRun = await refCoord.runEngineAnalytics(dcPlaces, dcMeta, overlays);
    const liteRun = await liteCoord.runEngineAnalytics(dcPlaces, dcMeta, overlays);
    expect(liteRun.summary).toEqual(refRun.summary);
    expect(liteRun.overlayComparisons).toEqual(refRun.overlayComparisons);
    expect(liteRun.telemetry.engineName).toBe("LightweightAnalytics");

    // Cross-filter click simulation (filter to Virginia only)
    const vaOnly = dcPlaces.filter(
      (p) => p.properties.stateOrRegion === "Virginia",
    );
    liteCoord.setViewportSync(false);
    const vaRun = await liteCoord.runEngineAnalytics(vaOnly, dcMeta);
    expect(vaRun.summary.totalPlaces).toBe(vaOnly.length);
    expect(vaRun.summary.topRegions).toHaveLength(1);
    expect(vaRun.summary.topRegions[0]?.key).toBe("Virginia");

    await Promise.all([
      referenceBackend.dispose(),
      lightweightBackend.dispose(),
      viewerAliasBackend.dispose(),
      refCoord.dispose(),
      liteCoord.dispose(),
    ]);
  });
});

describe("WorldMapFacade Stage 5 Orchestration (3D Lens Pitch, Pin Dimming & Overlays)", () => {
  it("coordinates 3D hexagon pitch tilt, pin dimming, overlay workspace loading, and query telemetry", async () => {
    const factory = new SeedDataFactory();
    const manifest = factory.createDefaultWorkspaceManifest();
    const travel = factory.createSeedCollection();
    const usDcs = factory.createUsDataCentersCollection();

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/workspaces")) {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      if (url.includes(`${US_DATACENTERS_WORKSPACE_ID}/places`)) {
        return new Response(JSON.stringify(usDcs), { status: 200 });
      }
      return new Response(JSON.stringify(travel), { status: 200 });
    };

    const mapCoordinator = new MapEngineCoordinator();
    const setPitchSpy = vi.spyOn(mapCoordinator, "setDeckLens");
    const syncOverlaySpy = vi.spyOn(mapCoordinator, "syncOverlayPlaces");

    const facade = new WorldMapFacade({
      mapCoordinator,
      placeRepository: new PlaceRepositoryManager(
        new PlaceApiClient({
          baseUrl: "http://localhost/api/places",
          workspacesBaseUrl: "http://localhost/api/workspaces",
          fetchImpl: mockFetch,
        }),
        new GeoJsonValidator(),
      ),
      workspaceManager: new WorkspaceDatasetManager(
        new WorkspaceApiClient({
          baseUrl: "http://localhost/api/workspaces",
          fetchImpl: mockFetch,
        }),
        new CsvGeoJsonParser(),
        new GeoJsonValidator(),
      ),
      analyticsCoordinator: new AnalyticsCoordinator(
        new MetricsAggregator(),
        new SpatialQueryEngine({ backend: new InMemoryFallbackBackend() }),
      ),
      filterCoordinator: new FilterSearchCoordinator(),
      countryHubRegistry: new CountryHubRegistry(),
      localeCoordinator: new LocaleCoordinator({ storage: null }),
    });

    await facade.initialize();
    expect(facade.getSnapshot().queryTelemetry.engineName).toBe(
      "InMemoryFallback",
    );
    expect(facade.getSnapshot().queryTelemetry.analyzedCount).toBe(16);

    // Switch to 3D Hexagon lens -> dims 2D pins to 0.22 and updates snapshot
    facade.setDeckLens("hexagon3d");
    expect(setPitchSpy).toHaveBeenCalledWith("hexagon3d");
    expect(facade.getSnapshot().deckLens).toBe("hexagon3d");
    expect(mapCoordinator.getPinOpacity()).toBe(0.22);

    // Adjusting 3D parameters propagates to snapshot
    facade.updateDeckLensConfig({ radiusKm: 200, elevationScale: 500 });
    expect(facade.getSnapshot().deckLensConfig.radiusKm).toBe(200);
    expect(facade.getSnapshot().deckLensConfig.elevationScale).toBe(500);

    // Restoring lens to "none" restores 2D pin opacity to 1
    facade.setDeckLens("none");
    expect(mapCoordinator.getPinOpacity()).toBe(1);

    // Overlay US Data Centers onto Personal Travel Atlas
    await facade.toggleOverlayWorkspace(US_DATACENTERS_WORKSPACE_ID);
    expect(facade.getSnapshot().overlayWorkspaceIds).toEqual([
      US_DATACENTERS_WORKSPACE_ID,
    ]);
    expect(facade.getSnapshot().overlayDatasets).toHaveLength(1);
    expect(syncOverlaySpy).toHaveBeenCalled();
    expect(facade.getSnapshot().overlayComparisons.length).toBeGreaterThan(0);

    // Clear overlays
    facade.clearOverlayWorkspaces();
    expect(facade.getSnapshot().overlayWorkspaceIds).toEqual([]);
    expect(facade.getSnapshot().overlayDatasets).toEqual([]);

    facade.dispose();
  });
});
