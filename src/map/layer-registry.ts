import type { Map as MapLibreMap } from "maplibre-gl";
import type { PlacesFeatureCollection } from "../domain/place-schema.ts";

/**
 * Extension point interface for future custom map layers (e.g., Fog of War exploration overlay).
 */
export interface MapLayerPlugin {
  readonly id: string;
  onStyleLoad(map: MapLibreMap, initialData: PlacesFeatureCollection): void;
  onDataUpdate(map: MapLibreMap, collection: PlacesFeatureCollection): void;
  onRemove?(map: MapLibreMap): void;
}
