import { z } from "zod";

/**
 * Validated [lng, lat] or [lng, lat, elevationM] track vertex coordinate.
 */
export const TrackCoordinateSchema = z
  .array(z.number().finite())
  .min(2)
  .max(3)
  .refine(
    (coord) =>
      coord[0]! >= -180 &&
      coord[0]! <= 180 &&
      coord[1]! >= -90 &&
      coord[1]! <= 90,
    {
      message: "Track coordinate must have valid longitude [-180,180] and latitude [-90,90].",
    },
  );

export const TrackLineStringGeometrySchema = z.object({
  type: z.literal("LineString"),
  coordinates: z.array(TrackCoordinateSchema).min(2),
});

export const TrackMultiLineStringGeometrySchema = z.object({
  type: z.literal("MultiLineString"),
  coordinates: z.array(z.array(TrackCoordinateSchema).min(2)).min(1),
});

export const WorkspaceTrackGeometrySchema = z.discriminatedUnion("type", [
  TrackLineStringGeometrySchema,
  TrackMultiLineStringGeometrySchema,
]);

export const WorkspaceTrackPropertiesSchema = z.object({
  id: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(200),
  sourceFormat: z.enum(["gpx", "kml"]),
  distanceKm: z.number().finite().min(0),
  elevationGainM: z.number().finite().min(0).optional(),
  pointCount: z.number().int().min(2),
  startedAt: z.string().trim().max(64).optional(),
  color: z.string().trim().max(32).optional(),
  description: z.string().max(4000).default(""),
  createdAt: z.string().trim().min(1),
});

export const WorkspaceTrackFeatureSchema = z.object({
  type: z.literal("Feature"),
  id: z.string().trim().min(1).max(120),
  geometry: WorkspaceTrackGeometrySchema,
  properties: WorkspaceTrackPropertiesSchema,
});

export const WorkspaceTrackCollectionSchema = z.object({
  type: z.literal("FeatureCollection"),
  features: z.array(WorkspaceTrackFeatureSchema),
});

export type TrackCoordinate = z.infer<typeof TrackCoordinateSchema>;
export type WorkspaceTrackGeometry = z.infer<typeof WorkspaceTrackGeometrySchema>;
export type WorkspaceTrackProperties = z.infer<typeof WorkspaceTrackPropertiesSchema>;
export type WorkspaceTrackFeature = z.infer<typeof WorkspaceTrackFeatureSchema>;
export type WorkspaceTrackCollection = z.infer<typeof WorkspaceTrackCollectionSchema>;

export const EMPTY_TRACK_COLLECTION: WorkspaceTrackCollection = {
  type: "FeatureCollection",
  features: [],
};
