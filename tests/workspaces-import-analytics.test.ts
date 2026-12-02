import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  DEFAULT_ANALYTICS_COLOR_SCHEME,
  DEFAULT_TRAVEL_COLOR_SCHEME,
  GeoJsonValidator,
  MetricsAggregator,
  type WorkspaceManifest,
} from "../src/domain/index.ts";
import { WorldMapFacade } from "../src/facade/index.ts";
import {
  CHOROPLETH_FILL_LAYER_ID,
  CHOROPLETH_OUTLINE_LAYER_ID,
  CountryChoroplethRenderer,
  type ChoroplethMapLike,
  type ChoroplethSurfaceLike,
} from "../src/map/index.ts";
import { PlaceApiClient, WorkspaceApiClient } from "../src/services/index.ts";
import { AtomicFileStore } from "../server/AtomicFileStore.ts";
import { PlacesApiMiddleware } from "../server/PlacesApiMiddleware.ts";
import {
  PERSONAL_TRAVEL_WORKSPACE_ID,
  SeedDataFactory,
  US_DATACENTERS_WORKSPACE_ID,
} from "../server/SeedDataFactory.ts";

async function invokeMiddleware(
  middleware: PlacesApiMiddleware,
  method: string,
  url: string,
  body?: string,
): Promise<{ statusCode: number; json: () => unknown }> {
  const reqStream = new PassThrough();
  const req = reqStream as unknown as IncomingMessage;
  req.method = method;
  req.url = url;
  if (body !== undefined) {
    reqStream.end(Buffer.from(body, "utf8"));
  } else {
    reqStream.end();
  }

  let statusCode = 200;
  const chunks: Buffer[] = [];
  const res = {
    get statusCode() {
      return statusCode;
    },
    set statusCode(code: number) {
      statusCode = code;
    },
    setHeader() {},
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
    },
  } as unknown as ServerResponse;

  await middleware.handle(req, res);
  const raw = Buffer.concat(chunks).toString("utf8");
  return {
    statusCode,
    json: () => JSON.parse(raw) as unknown,
  };
}

describe("Stage 4 Layer 3 Tools: CsvGeoJsonParser, MetricsAggregator, CountryChoroplethRenderer", () => {
  it("CsvGeoJsonParser auto-detects lat/lng, metrics, attributes, and reports row-level errors without crashing", () => {
    const parser = new CsvGeoJsonParser();
    const csv = [
      "name,city,state,country,latitude,longitude,operator,powerMW",
      '"Ashburn Core, East",Ashburn,Virginia,US,39.0438,-77.4875,AWS,480',
      "Dallas Hub,Dallas,Texas,US,32.8012,-96.8197,Equinix,145",
      "Broken Coord Row,Phoenix,Arizona,US,not-a-lat,-112.1856,Meta,240",
      "Bad Country Row,Zurich,Zurich,Switzerland,47.3729,8.5407,Google,120",
    ].join("\n");

    const preview = parser.parseAndValidate("datacenters.csv", csv);

    expect(preview.format).toBe("csv");
    expect(preview.totalRows).toBe(4);
    expect(preview.previewRows).toHaveLength(4);
    expect(preview.validPlaces).toHaveLength(2);
    expect(preview.rowErrors).toHaveLength(2);
    expect(preview.rowErrors[0]?.rowNumber).toBe(4);
    expect(preview.rowErrors[1]?.rowNumber).toBe(5);
    expect(preview.detectedMetricFields).toContain("powerMW");
    expect(preview.detectedDimensionFields).toContain("operator");
    expect(preview.validPlaces[0]?.title).toBe("Ashburn Core, East");
    expect(preview.validPlaces[0]?.metrics).toEqual({ powerMW: 480 });
    expect(preview.validPlaces[0]?.attributes).toEqual({ operator: "AWS" });
  });

  it("CsvGeoJsonParser parses GeoJSON FeatureCollections cleanly", () => {
    const parser = new CsvGeoJsonParser();
    const geojson = JSON.stringify({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [121.5645, 25.0339] },
          properties: {
            title: "Taipei 101",
            countryCode: "TW",
            city: "Taipei",
            status: "visited",
            category: "landmark",
            heightMeters: 508,
            district: "Xinyi",
          },
        },
        {
          type: "Feature",
          geometry: { type: "Polygon", coordinates: [] },
          properties: { title: "Unsupported Geometry" },
        },
      ],
    });

    const preview = parser.parseAndValidate("sites.geojson", geojson);
    expect(preview.format).toBe("geojson");
    expect(preview.validPlaces).toHaveLength(1);
    expect(preview.rowErrors).toHaveLength(1);
    expect(preview.validPlaces[0]?.metrics).toEqual({ heightMeters: 508 });
    expect(preview.validPlaces[0]?.attributes).toEqual({ district: "Xinyi" });
  });

  it("MetricsAggregator & AnalyticsCoordinator compute metric sums/avgs, Top-N rankings, and viewport bbox clipping", () => {
    const factory = new SeedDataFactory();
    const manifest = factory.createDefaultWorkspaceManifest();
    const usDcWorkspace = manifest.workspaces.find(
      (w) => w.id === US_DATACENTERS_WORKSPACE_ID,
    )!;
    const dcCollection = factory.createUsDataCentersCollection();

    expect(dcCollection.features.length).toBeGreaterThanOrEqual(24);

    const aggregator = new MetricsAggregator();
    const powerAgg = aggregator.aggregateMetric(dcCollection.features, "powerMW");
    expect(powerAgg.count).toBe(24);
    expect(powerAgg.sum).toBeGreaterThan(5000);
    expect(powerAgg.avg).toBeGreaterThan(200);

    const coordinator = new AnalyticsCoordinator(aggregator);
    const fullSummary = coordinator.computeSummary(
      dcCollection.features,
      usDcWorkspace,
    );
    expect(fullSummary.totalPlaces).toBe(24);
    expect(fullSummary.uniqueRegions).toBeGreaterThanOrEqual(7);
    expect(fullSummary.topRegions[0]?.key).toBe("Virginia");
    expect(fullSummary.primaryDimensionField).toBe("operator");
    expect(fullSummary.choroplethByCountry["US"]?.metricSum).toBe(powerAgg.sum);

    // Enable viewport sync focusing only on Pacific Northwest (Oregon)
    coordinator.setViewportSync(true);
    coordinator.setViewportBounds({
      west: -124.5,
      south: 42.0,
      east: -117.0,
      north: 46.5,
    });
    const oregonSummary = coordinator.computeSummary(
      dcCollection.features,
      usDcWorkspace,
    );
    expect(oregonSummary.isViewportClipped).toBe(true);
    expect(oregonSummary.totalPlaces).toBe(4);
    expect(oregonSummary.topRegions.map((b) => b.key)).toEqual(["Oregon"]);
  });

  it("CountryChoroplethRenderer inserts fill/outline below the first symbol layer and builds theme expressions", () => {
    const addedLayers: Array<{ id: string; beforeId?: string }> = [];
    const paintCalls: Array<{ layerId: string; name: string; value: unknown }> = [];
    const layoutCalls: Array<{ layerId: string; name: string; value: unknown }> = [];
    const existingLayers = new Set<string>();
    const existingSources = new Set<string>();

    const fakeMap: ChoroplethMapLike = {
      getStyle: () => ({
        layers: [
          { id: "background", type: "background" },
          { id: "water", type: "fill" },
          { id: "label_country", type: "symbol" },
          { id: "label_city", type: "symbol" },
        ],
      }),
      getSource: (id) => (existingSources.has(id) ? {} : undefined),
      addSource: (id) => {
        existingSources.add(id);
      },
      getLayer: (id) => (existingLayers.has(id) ? {} : undefined),
      addLayer: (layer, beforeId) => {
        const id = String(layer["id"]);
        existingLayers.add(id);
        addedLayers.push({ id, beforeId });
      },
      setPaintProperty: (layerId, name, value) => {
        paintCalls.push({ layerId, name, value });
      },
      setLayoutProperty: (layerId, name, value) => {
        layoutCalls.push({ layerId, name, value });
      },
    };

    const fakeSurface: ChoroplethSurfaceLike = {
      getMap: () => fakeMap,
      isStyleReady: () => true,
    };

    const renderer = new CountryChoroplethRenderer(fakeSurface);
    renderer.initializeLayers();

    // Must insert BEFORE "label_country" so Traditional Chinese labels stay above country polygons
    expect(addedLayers).toEqual([
      { id: CHOROPLETH_FILL_LAYER_ID, beforeId: "label_country" },
      { id: CHOROPLETH_OUTLINE_LAYER_ID, beforeId: "label_country" },
    ]);

    const travelExpr = renderer.buildFillColorExpression(
      {
        TW: {
          countryCode: "TW",
          totalCount: 2,
          visitedCount: 1,
          wishlistCount: 1,
          metricSum: 0,
          intensity: 1,
        },
        FR: {
          countryCode: "FR",
          totalCount: 1,
          visitedCount: 0,
          wishlistCount: 1,
          metricSum: 0,
          intensity: 0.4,
        },
      },
      "travel",
      DEFAULT_TRAVEL_COLOR_SCHEME,
    );
    expect(travelExpr).toEqual([
      "match",
      ["get", "ISO_A2"],
      "TW",
      DEFAULT_TRAVEL_COLOR_SCHEME.choroplethHigh,
      "FR",
      DEFAULT_TRAVEL_COLOR_SCHEME.secondary,
      "rgba(0, 0, 0, 0)",
    ]);

    renderer.updateCountryData(
      {
        US: {
          countryCode: "US",
          totalCount: 24,
          visitedCount: 16,
          wishlistCount: 8,
          metricSum: 5400,
          intensity: 1,
        },
      },
      "analytics",
      DEFAULT_ANALYTICS_COLOR_SCHEME,
    );
    expect(
      paintCalls.some(
        (call) =>
          call.layerId === CHOROPLETH_FILL_LAYER_ID &&
          call.name === "fill-color",
      ),
    ).toBe(true);

    renderer.setVisible(false);
    expect(layoutCalls).toContainEqual({
      layerId: CHOROPLETH_FILL_LAYER_ID,
      name: "visibility",
      value: "none",
    });
  });
});

describe("Stage 4 Multi-Workspace Migration, REST APIs, and WorldMapFacade Integration", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "my-world-map-s4-"));
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it("migrates legacy data/places.geojson losslessly into personal_travel and seeds 24 US data centers", async () => {
    const legacyPath = path.join(tempDir, "places.geojson");
    const now = "2026-01-01T00:00:00.000Z";
    const legacyGeoJson = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          id: "legacy-tw-1",
          geometry: { type: "Point", coordinates: [121.5645, 25.0339] },
          properties: {
            id: "legacy-tw-1",
            title: "Legacy Taipei Pin",
            countryCode: "TW",
            city: "Taipei",
            status: "visited",
            category: "landmark",
            tags: ["legacy"],
            markdownNote: "Must survive migration.",
            images: [],
            createdAt: now,
            updatedAt: now,
          },
        },
      ],
    };

    await writeFile(legacyPath, JSON.stringify(legacyGeoJson, null, 2), "utf8");

    const store = new AtomicFileStore({
      dataDir: tempDir,
      legacyPlacesPath: legacyPath,
    });
    const manifest = await store.ensureWorkspacesInitialized();

    expect(manifest.workspaces.map((w) => w.id)).toEqual([
      PERSONAL_TRAVEL_WORKSPACE_ID,
      US_DATACENTERS_WORKSPACE_ID,
    ]);

    const migratedTravel = await store.readWorkspacePlaces(
      PERSONAL_TRAVEL_WORKSPACE_ID,
    );
    expect(migratedTravel.features).toHaveLength(1);
    expect(migratedTravel.features[0]?.id).toBe("legacy-tw-1");
    expect(migratedTravel.features[0]?.properties.attributes).toEqual({});
    expect(migratedTravel.features[0]?.properties.metrics).toEqual({});

    const usDcs = await store.readWorkspacePlaces(US_DATACENTERS_WORKSPACE_ID);
    expect(usDcs.features).toHaveLength(24);

    // Ensure no stray .tmp files exist in dataDir or workspacesDir
    const topFiles = await readdir(tempDir);
    expect(topFiles.some((f) => f.endsWith(".tmp"))).toBe(false);
    const wsFiles = await readdir(path.join(tempDir, "workspaces"));
    expect(wsFiles.sort()).toEqual([
      "personal_travel.geojson",
      "us_datacenters_sample.geojson",
    ]);
  });

  it("supports full /api/workspaces CRUD, batch import, and WorldMapFacade switching & cross-filtering", async () => {
    const store = new AtomicFileStore({ dataDir: tempDir });
    const middleware = new PlacesApiMiddleware(store);

    const fetchOverMiddleware: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const parsed = new URL(url, "http://localhost");
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? String(init.body) : undefined;
      const result = await invokeMiddleware(
        middleware,
        method,
        parsed.pathname,
        body,
      );
      return new Response(JSON.stringify(result.json()), {
        status: result.statusCode,
        headers: { "Content-Type": "application/json" },
      });
    };

    const mapCoordinator = new MapEngineCoordinator();
    const setVisualModeSpy = vi.spyOn(mapCoordinator, "setVisualMode");
    const syncChoroplethSpy = vi.spyOn(mapCoordinator, "syncChoropleth");

    const facade = new WorldMapFacade({
      mapCoordinator,
      placeRepository: new PlaceRepositoryManager(
        new PlaceApiClient({
          baseUrl: "http://localhost/api/places",
          workspacesBaseUrl: "http://localhost/api/workspaces",
          fetchImpl: fetchOverMiddleware,
        }),
        new GeoJsonValidator(),
      ),
      workspaceManager: new WorkspaceDatasetManager(
        new WorkspaceApiClient({
          baseUrl: "http://localhost/api/workspaces",
          fetchImpl: fetchOverMiddleware,
        }),
        new CsvGeoJsonParser(),
        new GeoJsonValidator(),
      ),
      analyticsCoordinator: new AnalyticsCoordinator(new MetricsAggregator()),
      filterCoordinator: new FilterSearchCoordinator(),
      countryHubRegistry: new CountryHubRegistry(),
      localeCoordinator: new LocaleCoordinator({ storage: null }),
    });

    await facade.initialize();
    expect(facade.getSnapshot().workspaces).toHaveLength(2);
    expect(facade.getSnapshot().activeWorkspaceId).toBe(
      PERSONAL_TRAVEL_WORKSPACE_ID,
    );
    expect(syncChoroplethSpy).toHaveBeenCalled();

    // Switch to US Data Centers analytics workspace
    await facade.switchWorkspace(US_DATACENTERS_WORKSPACE_ID);
    expect(facade.getSnapshot().activeWorkspaceId).toBe(
      US_DATACENTERS_WORKSPACE_ID,
    );
    expect(facade.getSnapshot().places).toHaveLength(24);
    expect(facade.getSnapshot().isAnalyticsOpen).toBe(true);
    expect(facade.getSnapshot().analytics.metricAggregates[0]?.field).toBe(
      "powerMW",
    );

    // Cross-filter by operator = AWS
    facade.setDimensionFilter("operator", "AWS");
    expect(facade.getSnapshot().filteredPlaces).toHaveLength(3);
    expect(facade.getSnapshot().analytics.totalPlaces).toBe(3);

    // Toggle same filter clears cross-filter
    facade.setDimensionFilter("operator", "AWS");
    expect(facade.getSnapshot().filteredPlaces).toHaveLength(24);

    // Visual mode 3-way switch
    facade.setVisualMode("choropleth");
    expect(setVisualModeSpy).toHaveBeenCalledWith("choropleth");
    expect(facade.getSnapshot().visualMode).toBe("choropleth");

    // Import new workspace from CSV via Facade
    const csvContent = [
      "title,city,state,countryCode,lat,lng,operator,powerMW",
      "Tokyo Edge 1,Tokyo,Tokyo,JP,35.6762,139.6503,Equinix,85",
      "Osaka Core 1,Osaka,Osaka,JP,34.6937,135.5023,AWS,110",
    ].join("\n");

    const importResult = await facade.importDataset({
      fileName: "jp_dc.csv",
      content: csvContent,
      target: "new_workspace",
      newWorkspaceName: { "zh-TW": "日本資料中心", en: "Japan Data Centers" },
      newWorkspaceTheme: "analytics",
    });

    expect(importResult.importedCount).toBe(2);
    expect(facade.getSnapshot().workspaces).toHaveLength(3);
    expect(facade.getSnapshot().places).toHaveLength(2);
    expect(facade.getSnapshot().analytics.metricAggregates[0]?.sum).toBe(195);

    // Delete newly created workspace
    await facade.deleteWorkspace(importResult.workspaceId);
    expect(facade.getSnapshot().workspaces).toHaveLength(2);

    // Verify manifest persisted cleanly
    const manifestRes = await invokeMiddleware(
      middleware,
      "GET",
      "/api/workspaces",
    );
    const manifest = manifestRes.json() as WorkspaceManifest;
    expect(manifest.workspaces).toHaveLength(2);
  });
});
