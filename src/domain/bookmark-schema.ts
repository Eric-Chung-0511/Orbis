import { z } from "zod";
import { IsoDateTimeSchema } from "./place-schema.ts";
import { WorkspaceIdSchema } from "./workspace-schema.ts";

export const ProjectionModeSchema = z.enum(["mercator", "globe"]);
export const DeckLensModeSchema = z.enum(["none", "hexagon3d", "heatmap", "arc"]);

export const CameraBookmarkSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    name: z
      .string()
      .trim()
      .min(1, "Bookmark name is required")
      .max(120, "Bookmark name must be 120 characters or fewer"),
    lng: z.number().finite().min(-180).max(180),
    lat: z.number().finite().min(-90).max(90),
    zoom: z.number().finite().min(0).max(22),
    pitch: z.number().finite().min(0).max(85),
    bearing: z.number().finite().min(-360).max(360),
    projection: ProjectionModeSchema,
    activeLens: DeckLensModeSchema,
    workspaceId: WorkspaceIdSchema,
    createdAt: IsoDateTimeSchema,
  })
  .strict();

export type CameraBookmark = z.infer<typeof CameraBookmarkSchema>;

export const BookmarksFileSchema = z
  .object({
    version: z.literal(1),
    bookmarks: z.array(CameraBookmarkSchema).max(200),
  })
  .strict();

export type BookmarksFile = z.infer<typeof BookmarksFileSchema>;

export const CreateCameraBookmarkInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    lng: z.number().finite().min(-180).max(180),
    lat: z.number().finite().min(-90).max(90),
    zoom: z.number().finite().min(0).max(22),
    pitch: z.number().finite().min(0).max(85),
    bearing: z.number().finite().min(-360).max(360),
    projection: ProjectionModeSchema,
    activeLens: DeckLensModeSchema,
    workspaceId: WorkspaceIdSchema,
  })
  .strict();

export type CreateCameraBookmarkInput = z.infer<
  typeof CreateCameraBookmarkInputSchema
>;

export const RenameCameraBookmarkInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
  })
  .strict();

export type RenameCameraBookmarkInput = z.infer<
  typeof RenameCameraBookmarkInputSchema
>;
