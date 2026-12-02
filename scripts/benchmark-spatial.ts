import {
  InMemoryFallbackBackend,
  SpatialQueryEngine,
} from "../src/analytics/index.ts";
import type {
  OverlayWorkspaceDataset,
  PlaceFeature,
} from "../src/domain/index.ts";

const TOTAL_PRIMARY_POINTS = 10_000;
const TOTAL_OVERLAY_POINTS = 1_000;

interface RegionHubSeed {
  readonly countryCode: string;
  readonly stateOrRegion: string;
  readonly city: string;
  readonly baseLng: number;
  readonly baseLat: number;
}

const REGION_HUBS: readonly RegionHubSeed[] = [
  { countryCode: "US", stateOrRegion: "Virginia", city: "Ashburn", baseLng: -77.48, baseLat: 39.04 },
  { countryCode: "US", stateOrRegion: "Texas", city: "Dallas", baseLng: -96.81, baseLat: 32.8 },
  { countryCode: "US", stateOrRegion: "California", city: "Santa Clara", baseLng: -121.95, baseLat: 37.38 },
  { countryCode: "US", stateOrRegion: "Oregon", city: "Hillsboro", baseLng: -122.92, baseLat: 45.54 },
  { countryCode: "US", stateOrRegion: "Arizona", city: "Phoenix", baseLng: -112.18, baseLat: 33.43 },
  { countryCode: "US", stateOrRegion: "Illinois", city: "Chicago", baseLng: -87.97, baseLat: 42.0 },
  { countryCode: "TW", stateOrRegion: "Taipei", city: "Taipei", baseLng: 121.56, baseLat: 25.03 },
  { countryCode: "JP", stateOrRegion: "Tokyo", city: "Tokyo", baseLng: 139.7, baseLat: 35.68 },
  { countryCode: "SG", stateOrRegion: "Singapore", city: "Singapore", baseLng: 103.82, baseLat: 1.35 },
  { countryCode: "GB", stateOrRegion: "England", city: "London", baseLng: -0.12, baseLat: 51.5 },
  { countryCode: "DE", stateOrRegion: "Hesse", city: "Frankfurt", baseLng: 8.68, baseLat: 50.11 },
  { countryCode: "AU", stateOrRegion: "New South Wales", city: "Sydney", baseLng: 151.21, baseLat: -33.86 },
];

const OPERATORS = ["AWS", "Google", "Microsoft", "Meta", "Equinix", "Digital Realty"] as const;
const TIERS = ["Tier III", "Tier IV"] as const;

function generateSimulatedPlaces(count: number, prefix: string): PlaceFeature[] {
  const now = "2026-01-01T00:00:00.000Z";
  const features: PlaceFeature[] = new Array(count);

  for (let i = 0; i < count; i += 1) {
    const hub = REGION_HUBS[i % REGION_HUBS.length]!;
    const operator = OPERATORS[i % OPERATORS.length]!;
    const tier = TIERS[i % TIERS.length]!;
    // Deterministic pseudo-random jitter within ~1.5 degrees of hub
    const lngJitter = (((i * 73) % 300) - 150) / 100;
    const latJitter = (((i * 41) % 300) - 150) / 100;
    const powerMW = 25 + ((i * 19) % 450);

    const id = `${prefix}-${i + 1}`;
    features[i] = {
      type: "Feature",
      id,
      geometry: {
        type: "Point",
        coordinates: [
          Number((hub.baseLng + lngJitter).toFixed(4)),
          Number((hub.baseLat + latJitter).toFixed(4)),
        ],
      },
      properties: {
        id,
        title: `${operator} ${hub.city} Node #${i + 1}`,
        countryCode: hub.countryCode,
        city: hub.city,
        stateOrRegion: hub.stateOrRegion,
        status: i % 3 === 0 ? "wishlist" : "visited",
        category: "tech_hub",
        tags: [operator.toLowerCase(), hub.countryCode.toLowerCase()],
        markdownNote: "",
        images: [],
        attributes: {
          operator,
          tier,
          operationalStatus: i % 4 === 0 ? "Expanding" : "Operational",
        },
        metrics: {
          powerMW,
          facilityCount: 1 + (i % 5),
        },
        createdAt: now,
        updatedAt: now,
      },
    };
  }

  return features;
}

/**
 * Harness Performance Sensor:
 * Generates 10,000 global spatial records + 1,000 overlay records and verifies
 * SpatialQueryEngine ingestion, bbox filtering, multi-dimension GROUP BY, and
 * cross-dataset comparison complete accurately and well within target latency budgets.
 */
async function main(): Promise<void> {
  const genStart = performance.now();
  const primaryPlaces = generateSimulatedPlaces(TOTAL_PRIMARY_POINTS, "bench-p");
  const overlayPlaces = generateSimulatedPlaces(TOTAL_OVERLAY_POINTS, "bench-o");
  const genMs = Number((performance.now() - genStart).toFixed(2));

  const overlayDatasets: OverlayWorkspaceDataset[] = [
    {
      workspaceId: "bench_overlay",
      name: { "zh-TW": "壓測疊加層", en: "Benchmark Overlay" },
      color: "#a78bfa",
      places: overlayPlaces,
    },
  ];

  const engine = new SpatialQueryEngine({
    backend: new InMemoryFallbackBackend(),
  });

  const syncStart = performance.now();
  await engine.syncPrimaryPlaces(primaryPlaces);
  await engine.syncOverlayDatasets(overlayDatasets);
  const syncMs = Number((performance.now() - syncStart).toFixed(2));

  const globalSummary = await engine.queryMetricsSummary({
    bounds: null,
    metricFields: ["powerMW", "facilityCount"],
  });

  const usBbox = { west: -125, south: 24, east: -66, north: 50 };
  const usSummary = await engine.queryMetricsSummary({
    bounds: usBbox,
    metricFields: ["powerMW"],
  });

  const regionGroup = await engine.queryDimensionBreakdown({
    bounds: null,
    dimensionField: "stateOrRegion",
    metricField: "powerMW",
    limit: 10,
  });

  const operatorGroup = await engine.queryDimensionBreakdown({
    bounds: usBbox,
    dimensionField: "operator",
    metricField: "powerMW",
    limit: 10,
  });

  const overlayCompare = await engine.queryOverlayCrossCompare({
    bounds: null,
    dimensionField: "countryCode",
    metricField: "powerMW",
    limit: 10,
  });

  await engine.dispose();

  if (globalSummary.data.totalPlaces !== TOTAL_PRIMARY_POINTS) {
    throw new Error(
      `Expected ${TOTAL_PRIMARY_POINTS} points in global summary, got ${globalSummary.data.totalPlaces}.`,
    );
  }
  if (regionGroup.data.length !== 10 || operatorGroup.data.length !== 6) {
    throw new Error("Unexpected GROUP BY bucket counts during benchmark.");
  }

  const totalQueryMs = Number(
    (
      globalSummary.telemetry.durationMs +
      usSummary.telemetry.durationMs +
      regionGroup.telemetry.durationMs +
      operatorGroup.telemetry.durationMs +
      overlayCompare.telemetry.durationMs
    ).toFixed(2),
  );

  if (syncMs > 500 || totalQueryMs > 500) {
    throw new Error(
      `Benchmark exceeded 500ms budget (sync=${syncMs}ms, queries=${totalQueryMs}ms).`,
    );
  }

  console.log("[benchmark:spatial] PASS — 10,000-point SpatialQueryEngine benchmark");
  console.log(`  Engine:                ${globalSummary.telemetry.engineName}`);
  console.log(`  Data generation:       ${genMs} ms (${TOTAL_PRIMARY_POINTS.toLocaleString()} primary + ${TOTAL_OVERLAY_POINTS.toLocaleString()} overlay)`);
  console.log(`  Engine sync:           ${syncMs} ms`);
  console.log(`  Global summary query:  ${globalSummary.telemetry.durationMs} ms (total powerMW=${globalSummary.data.metricAggregates[0]?.sum.toLocaleString()})`);
  console.log(`  US bbox summary query: ${usSummary.telemetry.durationMs} ms (${usSummary.data.totalPlaces.toLocaleString()} pts inside US bbox)`);
  console.log(`  GROUP BY region Top10: ${regionGroup.telemetry.durationMs} ms (top=${regionGroup.data[0]?.key})`);
  console.log(`  GROUP BY operator:     ${operatorGroup.telemetry.durationMs} ms (${operatorGroup.data.length} operators)`);
  console.log(`  Overlay cross-compare: ${overlayCompare.telemetry.durationMs} ms (${overlayCompare.data.length} countries compared)`);
  console.log(`  Combined query time:   ${totalQueryMs} ms (budget < 500 ms)`);
}

main().catch((error: unknown) => {
  console.error(
    "[benchmark:spatial] FAIL:",
    error instanceof Error ? error.message : String(error),
  );
  process.exit(1);
});
