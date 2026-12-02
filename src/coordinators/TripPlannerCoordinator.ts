import {
  computeDistanceMeters,
  computeMapScaleBar,
  computeTravelEstimate,
  computeTravelEstimateFromRoadKm,
  computeTripPlanMetrics,
  getMinutesForTravelMode,
  optimizeTripStopOrder,
  type AppMode,
  type Coordinates,
  type MapScaleBarSpec,
  type PlaceFeature,
  type PlaceStatusFilter,
  type SavedNearbyPlaceItem,
  type TravelEstimate,
  type TripOverlayRenderData,
  type TripPlanLeg,
  type TripPlannerState,
  type TripTravelMode,
} from "../domain/index.ts";
import { OsrmRoutingClient, type OsrmRouteResult } from "../services/index.ts";

export const MAX_TRIP_PLANNER_STOPS = 12;
const MAX_OSRM_STRAIGHT_LINE_KM = 1500;

export interface TripPlannerCoordinatorOptions {
  readonly appMode?: AppMode;
  readonly routingClient?: OsrmRoutingClient;
}

interface ResolvedTripRoadCache {
  readonly key: string;
  readonly route: OsrmRouteResult;
}

/**
 * Layer 2 Coordinator:
 * Orchestrates the Smart Day-Trip Optimizer (stop selection, Nearest-Neighbor +
 * 2-opt route ordering, real street-following OSRM road geometry & leg distances,
 * travel mode ETA totals, numbered map overlay data), Saved Pocket List Proximity
 * Radar sorting, and pure scale bar / road ETA calculations for WorldMapFacade.
 */
export class TripPlannerCoordinator {
  private readonly routingClient: OsrmRoutingClient;
  private isOpen = false;
  private stopIds: string[] = [];
  private travelMode: TripTravelMode = "walk";
  private isOptimized = false;
  private resolvedRoad: ResolvedTripRoadCache | null = null;
  private isLoadingRoad = false;
  private roadRequestSeq = 0;
  private roadAbortController: AbortController | null = null;

  public constructor(options: TripPlannerCoordinatorOptions = {}) {
    this.routingClient =
      options.routingClient ??
      new OsrmRoutingClient({ appMode: options.appMode });
  }

  public setOpen(open: boolean): void {
    this.isOpen = open;
  }

  public isPanelOpen(): boolean {
    return this.isOpen;
  }

  public setTravelMode(mode: TripTravelMode): void {
    this.travelMode = mode;
  }

  public toggleStop(placeId: string): boolean {
    if (this.stopIds.includes(placeId)) {
      this.stopIds = this.stopIds.filter((id) => id !== placeId);
      this.isOptimized = false;
      this.invalidateRoadCache();
      return false;
    }
    if (this.stopIds.length >= MAX_TRIP_PLANNER_STOPS) {
      return false;
    }
    this.stopIds = [...this.stopIds, placeId];
    this.isOptimized = false;
    this.invalidateRoadCache();
    return true;
  }

  public addStop(placeId: string): boolean {
    if (
      this.stopIds.includes(placeId) ||
      this.stopIds.length >= MAX_TRIP_PLANNER_STOPS
    ) {
      return false;
    }
    this.stopIds = [...this.stopIds, placeId];
    this.isOptimized = false;
    this.invalidateRoadCache();
    return true;
  }

  public removeStop(placeId: string): void {
    this.stopIds = this.stopIds.filter((id) => id !== placeId);
    this.isOptimized = false;
    this.invalidateRoadCache();
  }

  public moveStop(placeId: string, direction: "up" | "down"): void {
    const idx = this.stopIds.indexOf(placeId);
    if (idx === -1) {
      return;
    }
    const targetIdx = direction === "up" ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= this.stopIds.length) {
      return;
    }
    const next = [...this.stopIds];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved!);
    this.stopIds = next;
    this.isOptimized = false;
    this.invalidateRoadCache();
  }

  public optimizeOrder(allPlaces: readonly PlaceFeature[]): PlaceFeature[] {
    const resolved = this.resolveStops(allPlaces);
    if (resolved.length <= 2) {
      this.isOptimized = resolved.length === 2;
      return resolved;
    }
    const optimized = optimizeTripStopOrder(resolved);
    this.stopIds = optimized.map((stop) => stop.id);
    this.isOptimized = true;
    this.invalidateRoadCache();
    return optimized;
  }

  public clear(): void {
    this.stopIds = [];
    this.isOptimized = false;
    this.invalidateRoadCache();
  }

  public pruneMissingStops(allPlaces: readonly PlaceFeature[]): void {
    const validIds = new Set(allPlaces.map((p) => p.id));
    const filtered = this.stopIds.filter((id) => validIds.has(id));
    if (filtered.length !== this.stopIds.length) {
      this.stopIds = filtered;
      this.isOptimized = false;
      this.invalidateRoadCache();
    }
  }

  /**
   * Fetches real street-following OSRM route geometry and per-leg road distances
   * for the current stop list. Protected by AbortController + monotonic sequence.
   */
  public async refreshRoadRoute(
    allPlaces: readonly PlaceFeature[],
    onStateChange?: () => void,
  ): Promise<OsrmRouteResult | null> {
    const stops = this.resolveStops(allPlaces);
    if (stops.length < 2) {
      this.invalidateRoadCache();
      return null;
    }

    const key = this.buildRoadKey(stops, this.travelMode);
    if (this.resolvedRoad?.key === key) {
      return this.resolvedRoad.route;
    }

    // Skip intercontinental spans where no road network connects the stops
    for (let i = 0; i < stops.length - 1; i += 1) {
      const distKm =
        computeDistanceMeters(
          stops[i]!.geometry.coordinates,
          stops[i + 1]!.geometry.coordinates,
        ) / 1000;
      if (distKm > MAX_OSRM_STRAIGHT_LINE_KM) {
        this.invalidateRoadCache();
        return null;
      }
    }

    const seq = ++this.roadRequestSeq;
    this.abortInFlightRoad();
    const controller =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    this.roadAbortController = controller;
    this.isLoadingRoad = true;
    onStateChange?.();

    const route = await this.routingClient.fetchRoute({
      waypoints: stops.map((s) => s.geometry.coordinates),
      travelMode: this.travelMode,
      ...(controller ? { signal: controller.signal } : {}),
    });

    if (seq !== this.roadRequestSeq) {
      return null;
    }

    if (this.roadAbortController === controller) {
      this.roadAbortController = null;
    }
    this.isLoadingRoad = false;

    if (route) {
      this.resolvedRoad = { key, route };
    } else {
      this.resolvedRoad = null;
    }
    onStateChange?.();
    return route;
  }

  /**
   * Fetches a real street-following 2-point OSRM route (used by Distance Ruler
   * and on-demand "Calculate Real Road Distance" in TransitAdvisorWidget).
   */
  public async fetchTwoPointRoadRoute(
    from: Coordinates,
    to: Coordinates,
    travelMode: TripTravelMode = "walk",
    signal?: AbortSignal,
  ): Promise<{
    readonly route: OsrmRouteResult;
    readonly estimate: TravelEstimate;
  } | null> {
    const straightKm = computeDistanceMeters(from, to) / 1000;
    if (!Number.isFinite(straightKm) || straightKm > MAX_OSRM_STRAIGHT_LINE_KM) {
      return null;
    }
    const route = await this.routingClient.fetchRoute({
      waypoints: [from, to],
      travelMode,
      ...(signal ? { signal } : {}),
    });
    if (!route) {
      return null;
    }
    const estimate = computeTravelEstimateFromRoadKm(
      route.totalDistanceKm,
      straightKm,
    );
    return { route, estimate };
  }

  public buildState(allPlaces: readonly PlaceFeature[]): TripPlannerState {
    const stops = this.resolveStops(allPlaces);
    const key = this.buildRoadKey(stops, this.travelMode);
    const activeRoad =
      stops.length >= 2 && this.resolvedRoad?.key === key
        ? this.resolvedRoad.route
        : null;

    if (activeRoad && activeRoad.legs.length === stops.length - 1) {
      const legs: TripPlanLeg[] = [];
      let totalDurationMinutes = 0;

      for (let i = 0; i < stops.length - 1; i += 1) {
        const from = stops[i]!;
        const to = stops[i + 1]!;
        const legKm = activeRoad.legs[i]!.distanceKm;
        const straightKm =
          computeDistanceMeters(
            from.geometry.coordinates,
            to.geometry.coordinates,
          ) / 1000;
        const estimate = computeTravelEstimateFromRoadKm(legKm, straightKm);
        const durationMinutes = getMinutesForTravelMode(
          estimate,
          this.travelMode,
        );
        legs.push({
          fromPlaceId: from.id,
          toPlaceId: to.id,
          distanceKm: legKm,
          estimate,
          durationMinutes,
        });
        totalDurationMinutes += durationMinutes;
      }

      return {
        isOpen: this.isOpen,
        stopIds: stops.map((s) => s.id),
        stops,
        travelMode: this.travelMode,
        legs,
        totalDistanceKm: activeRoad.totalDistanceKm,
        totalDurationMinutes,
        isOptimized: this.isOptimized,
        isExactRoad: true,
        isLoadingRoad: this.isLoadingRoad,
      };
    }

    // Fallback: display estimated urban walking/road distance (1.25x street detour)
    const fallback = computeTripPlanMetrics(stops, this.travelMode);
    const roadLegs: TripPlanLeg[] = fallback.legs.map((leg) => ({
      ...leg,
      distanceKm: leg.estimate.roadEstimateKm,
    }));
    const totalRoadKm = Number(
      roadLegs.reduce((sum, l) => sum + l.distanceKm, 0).toFixed(2),
    );

    return {
      isOpen: this.isOpen,
      stopIds: stops.map((s) => s.id),
      stops,
      travelMode: this.travelMode,
      legs: roadLegs,
      totalDistanceKm: totalRoadKm,
      totalDurationMinutes: fallback.totalDurationMinutes,
      isOptimized: this.isOptimized,
      isExactRoad: false,
      isLoadingRoad: this.isLoadingRoad,
    };
  }

  public buildOverlayRenderData(
    allPlaces: readonly PlaceFeature[],
  ): TripOverlayRenderData {
    const stops = this.resolveStops(allPlaces);
    if (stops.length === 0) {
      return { stops: [] };
    }
    const key = this.buildRoadKey(stops, this.travelMode);
    const activeRoad =
      stops.length >= 2 && this.resolvedRoad?.key === key
        ? this.resolvedRoad.route
        : null;

    return {
      stops: stops.map((place, index) => ({
        id: place.id,
        order: index + 1,
        title: place.properties.title,
        coordinates: place.geometry.coordinates,
      })),
      ...(activeRoad
        ? { routeCoordinates: activeRoad.geometry, isExactRoad: true }
        : { isExactRoad: false }),
    };
  }

  /**
   * Computes Saved Pocket List places sorted strictly ascending by distance
   * from `anchor`, annotated with practical walking/road distance & ETA.
   */
  public computeSavedNearbyPlaces(
    places: readonly PlaceFeature[],
    anchor: Coordinates,
    radiusMeters: number,
    statusFilter: PlaceStatusFilter = "all",
  ): SavedNearbyPlaceItem[] {
    return places
      .filter((place) =>
        statusFilter === "all" ? true : place.properties.status === statusFilter,
      )
      .map((place) => {
        const distanceMeters = Math.round(
          computeDistanceMeters(anchor, place.geometry.coordinates),
        );
        const estimate = computeTravelEstimate(distanceMeters / 1000);
        return {
          place,
          distanceMeters,
          walkDistanceMeters: estimate.roadEstimateMeters,
          estimate,
          withinRadius: distanceMeters <= radiusMeters,
        };
      })
      .sort((a, b) => a.distanceMeters - b.distanceMeters);
  }

  public estimateTravelBetween(
    from: Coordinates,
    to: Coordinates,
  ): TravelEstimate {
    const km = computeDistanceMeters(from, to) / 1000;
    return computeTravelEstimate(km);
  }

  public estimateTravelForKm(straightLineKm: number): TravelEstimate {
    return computeTravelEstimate(straightLineKm);
  }

  public estimateTravelFromRoadKm(roadKm: number): TravelEstimate {
    return computeTravelEstimateFromRoadKm(roadKm);
  }

  public computeScaleBar(
    zoom: number,
    centerLat: number,
    maxWidthPx = 112,
  ): MapScaleBarSpec {
    return computeMapScaleBar(zoom, centerLat, maxWidthPx);
  }

  private buildRoadKey(
    stops: readonly PlaceFeature[],
    mode: TripTravelMode,
  ): string {
    return `${mode}:${stops.map((s) => `${s.id}@${s.geometry.coordinates[0].toFixed(4)},${s.geometry.coordinates[1].toFixed(4)}`).join("|")}`;
  }

  private invalidateRoadCache(): void {
    this.roadRequestSeq += 1;
    this.abortInFlightRoad();
    this.resolvedRoad = null;
    this.isLoadingRoad = false;
  }

  private abortInFlightRoad(): void {
    if (this.roadAbortController) {
      try {
        this.roadAbortController.abort();
      } catch {
        // Ignore abort errors
      }
      this.roadAbortController = null;
    }
  }

  private resolveStops(allPlaces: readonly PlaceFeature[]): PlaceFeature[] {
    const byId = new Map<string, PlaceFeature>();
    for (const place of allPlaces) {
      byId.set(place.id, place);
    }
    const resolved: PlaceFeature[] = [];
    for (const id of this.stopIds) {
      const found = byId.get(id);
      if (found) {
        resolved.push(found);
      }
    }
    return resolved;
  }
}
