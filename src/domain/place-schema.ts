import { z } from "zod";

/**
 * Curated ISO 3166-1 alpha-2 codes featured in the Regional Country Hub.
 */
export const HUB_COUNTRY_CODES = [
  "TW",
  "JP",
  "KR",
  "CN",
  "SG",
  "HK",
  "TH",
  "GB",
  "FR",
  "DE",
  "IT",
  "CH",
  "ES",
  "NL",
  "US",
  "CA",
  "AU",
  "NZ",
] as const;

export type HubCountryCode = (typeof HUB_COUNTRY_CODES)[number];

/**
 * Geographic regions grouping curated destinations in the Country Hub.
 */
export const HUB_REGIONS = ["asia", "europe", "americas", "oceania"] as const;

export type HubRegion = (typeof HUB_REGIONS)[number];

/**
 * ISO 3166-1 alpha-2 country code (2 uppercase ASCII letters).
 */
export const CountryCodeSchema = z
  .string()
  .trim()
  .regex(
    /^[A-Z]{2}$/,
    "Country code must be a 2-letter uppercase ISO 3166-1 alpha-2 code",
  );

export type CountryCode = z.infer<typeof CountryCodeSchema>;

/**
 * Visit lifecycle status for a place.
 */
export const PLACE_STATUSES = ["visited", "wishlist"] as const;
export const PlaceStatusSchema = z.enum(PLACE_STATUSES);
export type PlaceStatus = z.infer<typeof PlaceStatusSchema>;

/**
 * Supported semantic categories for places.
 */
export const PLACE_CATEGORIES = [
  "travel",
  "cafe",
  "tech_hub",
  "landmark",
  "personal",
] as const;
export const PlaceCategorySchema = z.enum(PLACE_CATEGORIES);
export type PlaceCategory = z.infer<typeof PlaceCategorySchema>;

/**
 * Validates that a YYYY-MM-DD string corresponds to a real Gregorian calendar date.
 */
function isValidCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Optional YYYY-MM-DD calendar date string for future timeline filtering.
 */
export const VisitedDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Visited date must match YYYY-MM-DD format")
  .refine(isValidCalendarDate, "Visited date must be a valid calendar date");

/**
 * ISO 8601 UTC/offset timestamp string.
 */
export const IsoDateTimeSchema = z.string().datetime({
  offset: true,
  message: "Timestamp must be a valid ISO 8601 datetime string",
});

/**
 * GeoJSON Point coordinates tuple: [longitude, latitude].
 */
export const CoordinatesSchema = z.tuple([
  z
    .number({ invalid_type_error: "Longitude must be a number" })
    .finite("Longitude must be a finite number")
    .min(-180, "Longitude must be between -180 and 180")
    .max(180, "Longitude must be between -180 and 180"),
  z
    .number({ invalid_type_error: "Latitude must be a number" })
    .finite("Latitude must be a finite number")
    .min(-90, "Latitude must be between -90 and 90")
    .max(90, "Latitude must be between -90 and 90"),
]);

export type Coordinates = z.infer<typeof CoordinatesSchema>;

/**
 * Normalized tag array (trimmed, non-empty, deduplicated, max 20 tags).
 */
export const TagsSchema = z
  .array(
    z
      .string()
      .trim()
      .min(1, "Tag cannot be empty")
      .max(40, "Tag must be 40 characters or fewer"),
  )
  .max(20, "A place can have at most 20 tags")
  .transform((tags) => Array.from(new Set(tags)));

/**
 * Normalized companion array (trimmed, non-empty, deduplicated, max 20 companions).
 */
export const CompanionsSchema = z
  .array(
    z
      .string()
      .trim()
      .min(1, "Companion name cannot be empty")
      .max(40, "Companion name must be 40 characters or fewer"),
  )
  .max(20, "A place or visit log can list at most 20 companions")
  .transform((names) => Array.from(new Set(names)));

/**
 * Reserved local image path array for future photo EXIF/AI workflows.
 */
export const ImagesSchema = z
  .array(
    z
      .string()
      .trim()
      .min(1, "Image path cannot be empty")
      .max(500, "Image path must be 500 characters or fewer"),
  )
  .max(50, "A place can reference at most 50 images");

/**
 * Optional 1-5 integer rating.
 */
export const RatingSchema = z
  .number({ invalid_type_error: "Rating must be a number" })
  .int("Rating must be an integer")
  .min(1, "Rating must be at least 1")
  .max(5, "Rating must be at most 5");

/**
 * Structured visit journal entry for tracking multiple visits to the same place
 * (date, companions, occasion, rating, and personal memory notes).
 */
export const VisitLogSchema = z
  .object({
    id: z.string().trim().min(1, "Visit log id is required").max(100),
    date: VisitedDateSchema,
    companions: CompanionsSchema.default([]),
    occasion: z
      .string()
      .trim()
      .min(1, "Occasion cannot be blank when provided")
      .max(40, "Occasion must be 40 characters or fewer")
      .optional(),
    rating: RatingSchema.optional(),
    note: z
      .string()
      .max(4000, "Visit note must be 4,000 characters or fewer")
      .default(""),
  })
  .strict();

export type VisitLogEntry = z.infer<typeof VisitLogSchema>;

export const VisitLogsSchema = z
  .array(VisitLogSchema)
  .max(200, "A place can have at most 200 visit log entries");

/**
 * Optional positive integer for Story Mode trip sequencing (Day / Stop Order).
 */
export const TripSequenceSchema = z
  .number({ invalid_type_error: "Trip sequence value must be a number" })
  .int("Trip sequence value must be an integer")
  .min(1, "Trip sequence value must be at least 1")
  .max(9999, "Trip sequence value must be 9999 or fewer");

/**
 * Dynamic attribute value supported on any spatial record.
 */
export const PlaceAttributeValueSchema = z.union([
  z.string().max(300),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);

export type PlaceAttributeValue = z.infer<typeof PlaceAttributeValueSchema>;

export const PlaceAttributesSchema = z.record(
  z.string().trim().min(1).max(60),
  PlaceAttributeValueSchema,
);

export type PlaceAttributes = z.infer<typeof PlaceAttributesSchema>;

/**
 * Dynamic numeric metric dictionary (e.g., powerMW, facilityCount) for live analytics.
 */
export const PlaceMetricsSchema = z.record(
  z.string().trim().min(1).max(60),
  z.number().finite("Metric values must be finite numbers"),
);

export type PlaceMetrics = z.infer<typeof PlaceMetricsSchema>;

/**
 * GeoJSON Point Geometry schema.
 */
export const PlaceGeometrySchema = z
  .object({
    type: z.literal("Point"),
    coordinates: CoordinatesSchema,
  })
  .strict();

export type PlaceGeometry = z.infer<typeof PlaceGeometrySchema>;

/**
 * Canonical Place feature properties schema (100% backward-compatible with legacy records).
 */
export const PlacePropertiesSchema = z
  .object({
    id: z.string().trim().min(1, "Place id is required").max(100),
    title: z
      .string()
      .trim()
      .min(1, "Title is required")
      .max(120, "Title must be 120 characters or fewer"),
    countryCode: CountryCodeSchema,
    city: z
      .string()
      .trim()
      .min(1, "City is required")
      .max(80, "City must be 80 characters or fewer"),
    stateOrRegion: z
      .string()
      .trim()
      .min(1, "State or region cannot be blank when provided")
      .max(80, "State or region must be 80 characters or fewer")
      .optional(),
    status: PlaceStatusSchema,
    category: PlaceCategorySchema,
    tags: TagsSchema,
    companions: CompanionsSchema.optional(),
    visitLogs: VisitLogsSchema.optional(),
    rating: RatingSchema.optional(),
    visitedDate: VisitedDateSchema.optional(),
    tripDay: TripSequenceSchema.optional(),
    tripOrder: TripSequenceSchema.optional(),
    markdownNote: z
      .string()
      .max(10000, "Markdown note must be 10,000 characters or fewer"),
    images: ImagesSchema,
    attributes: PlaceAttributesSchema.default({}),
    metrics: PlaceMetricsSchema.default({}),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .strict();

export type PlaceProperties = z.infer<typeof PlacePropertiesSchema>;

/**
 * Canonical GeoJSON Feature schema for a single place.
 */
export const PlaceFeatureSchema = z
  .object({
    type: z.literal("Feature"),
    id: z.string().trim().min(1, "Feature id is required").max(100),
    geometry: PlaceGeometrySchema,
    properties: PlacePropertiesSchema,
  })
  .strict()
  .refine((feature) => feature.id === feature.properties.id, {
    message: "Feature id must match properties.id",
    path: ["id"],
  });

export type PlaceFeature = z.infer<typeof PlaceFeatureSchema>;

/**
 * Canonical GeoJSON FeatureCollection schema persisted in workspace GeoJSON files.
 */
export const PlacesFeatureCollectionSchema = z
  .object({
    type: z.literal("FeatureCollection"),
    features: z.array(PlaceFeatureSchema),
  })
  .strict()
  .superRefine((collection, ctx) => {
    const seen = new Set<string>();
    collection.features.forEach((feature, index) => {
      if (seen.has(feature.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate place id detected: "${feature.id}"`,
          path: ["features", index, "id"],
        });
      }
      seen.add(feature.id);
    });
  });

export type PlacesFeatureCollection = z.infer<
  typeof PlacesFeatureCollectionSchema
>;

/**
 * Write DTO schema for creating a new place via POST /api/workspaces/:id/places.
 * Server assigns id, createdAt, and updatedAt.
 */
export const CreatePlaceInputSchema = z
  .object({
    coordinates: CoordinatesSchema,
    title: z
      .string()
      .trim()
      .min(1, "Title is required")
      .max(120, "Title must be 120 characters or fewer"),
    countryCode: CountryCodeSchema,
    city: z
      .string()
      .trim()
      .min(1, "City is required")
      .max(80, "City must be 80 characters or fewer"),
    stateOrRegion: z
      .string()
      .trim()
      .min(1, "State or region cannot be blank when provided")
      .max(80, "State or region must be 80 characters or fewer")
      .optional(),
    status: PlaceStatusSchema,
    category: PlaceCategorySchema,
    tags: TagsSchema.default([]),
    companions: CompanionsSchema.default([]),
    visitLogs: VisitLogsSchema.default([]),
    rating: RatingSchema.optional(),
    visitedDate: VisitedDateSchema.optional(),
    tripDay: TripSequenceSchema.optional(),
    tripOrder: TripSequenceSchema.optional(),
    markdownNote: z
      .string()
      .max(10000, "Markdown note must be 10,000 characters or fewer")
      .default(""),
    images: ImagesSchema.default([]),
    attributes: PlaceAttributesSchema.default({}),
    metrics: PlaceMetricsSchema.default({}),
  })
  .strict();

export type CreatePlaceInput = z.input<typeof CreatePlaceInputSchema>;

/**
 * Write DTO schema for updating an existing place via PUT /api/workspaces/:id/places/:placeId.
 */
export const UpdatePlaceInputSchema = CreatePlaceInputSchema;

export type UpdatePlaceInput = z.input<typeof UpdatePlaceInputSchema>;
