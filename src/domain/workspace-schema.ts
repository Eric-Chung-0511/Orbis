import { z } from "zod";
import { CreatePlaceInputSchema, IsoDateTimeSchema } from "./place-schema.ts";

export const WORKSPACE_THEME_TYPES = ["travel", "analytics", "custom"] as const;
export const WorkspaceThemeTypeSchema = z.enum(WORKSPACE_THEME_TYPES);
export type WorkspaceThemeType = z.infer<typeof WorkspaceThemeTypeSchema>;

export const VISUAL_MODES = ["pins", "choropleth", "both"] as const;
export const VisualModeSchema = z.enum(VISUAL_MODES);
export type VisualMode = z.infer<typeof VisualModeSchema>;

export const WorkspaceIdSchema = z
  .string()
  .trim()
  .regex(
    /^[a-z0-9][a-z0-9_-]{1,63}$/,
    "Workspace id must be 2-64 lowercase alphanumeric, underscore, or hyphen characters",
  );

export type WorkspaceId = z.infer<typeof WorkspaceIdSchema>;

export const BilingualTextSchema = z
  .object({
    "zh-TW": z.string().trim().min(1, "Traditional Chinese text is required").max(240),
    en: z.string().trim().min(1, "English text is required").max(240),
  })
  .strict();

export type BilingualText = z.infer<typeof BilingualTextSchema>;

export const WorkspaceColorSchemeSchema = z
  .object({
    primary: z.string().trim().min(4).max(32),
    secondary: z.string().trim().min(4).max(32),
    choroplethLow: z.string().trim().min(4).max(32),
    choroplethHigh: z.string().trim().min(4).max(32),
  })
  .strict();

export type WorkspaceColorScheme = z.infer<typeof WorkspaceColorSchemeSchema>;

export const DEFAULT_TRAVEL_COLOR_SCHEME: WorkspaceColorScheme = {
  primary: "#34d399",
  secondary: "#fbbf24",
  choroplethLow: "#065f46",
  choroplethHigh: "#34d399",
};

export const DEFAULT_ANALYTICS_COLOR_SCHEME: WorkspaceColorScheme = {
  primary: "#38bdf8",
  secondary: "#22d3ee",
  choroplethLow: "#0c4a6e",
  choroplethHigh: "#22d3ee",
};

export const WorkspaceMetadataSchema = z
  .object({
    id: WorkspaceIdSchema,
    name: BilingualTextSchema,
    description: BilingualTextSchema,
    themeType: WorkspaceThemeTypeSchema,
    defaultVisualMode: VisualModeSchema,
    colorScheme: WorkspaceColorSchemeSchema,
    filePath: z
      .string()
      .trim()
      .regex(
        /^data\/workspaces\/[a-z0-9][a-z0-9_-]{1,63}\.geojson$/,
        "Workspace filePath must point inside data/workspaces/<id>.geojson",
      ),
    metricFields: z.array(z.string().trim().min(1).max(60)).max(20),
    dimensionFields: z.array(z.string().trim().min(1).max(60)).max(20),
    isShareable: z.boolean(),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .strict();

export type WorkspaceMetadata = z.infer<typeof WorkspaceMetadataSchema>;

export const WorkspaceManifestSchema = z
  .object({
    version: z.literal(1),
    defaultWorkspaceId: WorkspaceIdSchema,
    workspaces: z
      .array(WorkspaceMetadataSchema)
      .min(1, "Workspace manifest must contain at least one workspace"),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    const seen = new Set<string>();
    manifest.workspaces.forEach((workspace, index) => {
      if (seen.has(workspace.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate workspace id detected: "${workspace.id}"`,
          path: ["workspaces", index, "id"],
        });
      }
      seen.add(workspace.id);
    });

    if (!seen.has(manifest.defaultWorkspaceId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `defaultWorkspaceId "${manifest.defaultWorkspaceId}" does not exist in workspaces`,
        path: ["defaultWorkspaceId"],
      });
    }
  });

export type WorkspaceManifest = z.infer<typeof WorkspaceManifestSchema>;

export const CreateWorkspaceInputSchema = z
  .object({
    id: WorkspaceIdSchema.optional(),
    name: BilingualTextSchema,
    description: BilingualTextSchema.default({
      "zh-TW": "自訂空間資料集",
      en: "Custom spatial dataset",
    }),
    themeType: WorkspaceThemeTypeSchema.default("custom"),
    defaultVisualMode: VisualModeSchema.default("both"),
    colorScheme: WorkspaceColorSchemeSchema.optional(),
    metricFields: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
    dimensionFields: z
      .array(z.string().trim().min(1).max(60))
      .max(20)
      .default(["countryCode", "stateOrRegion", "category", "status"]),
    isShareable: z.boolean().default(false),
    initialPlaces: z.array(CreatePlaceInputSchema).max(5000).optional(),
  })
  .strict();

export type CreateWorkspaceInput = z.input<typeof CreateWorkspaceInputSchema>;

export const IMPORT_MERGE_MODES = ["append", "replace"] as const;
export const ImportMergeModeSchema = z.enum(IMPORT_MERGE_MODES);
export type ImportMergeMode = z.infer<typeof ImportMergeModeSchema>;

export const ImportPlacesPayloadSchema = z
  .object({
    mode: ImportMergeModeSchema.default("append"),
    places: z.array(CreatePlaceInputSchema).min(1, "At least one valid place is required").max(5000),
  })
  .strict();

export type ImportPlacesPayload = z.infer<typeof ImportPlacesPayloadSchema>;
