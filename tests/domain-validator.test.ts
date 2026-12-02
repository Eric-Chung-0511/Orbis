import { describe, expect, it } from "vitest";
import {
  DomainValidationError,
  GeoJsonValidator,
} from "../src/domain/index.ts";

describe("GeoJsonValidator (Layer 3 Domain Tool)", () => {
  const validator = new GeoJsonValidator();

  const validCreateInput = {
    coordinates: [121.5645, 25.0339] as [number, number],
    title: "Taipei 101",
    countryCode: "TW",
    city: "Taipei",
    status: "visited" as const,
    category: "landmark" as const,
    tags: [" skyline ", "observatory", "skyline"],
    rating: 5,
    visitedDate: "2025-10-12",
    markdownNote: "Great skyline view.",
    images: [],
  };

  it("accepts a valid CreatePlaceInput and normalizes duplicate/padded tags", () => {
    const parsed = validator.validateCreateInput(validCreateInput);
    expect(parsed.tags).toEqual(["skyline", "observatory"]);
    expect(parsed.countryCode).toBe("TW");
  });

  it("accepts any valid global ISO 3166-1 alpha-2 country code (Asia, Europe, Americas, Oceania, Africa)", () => {
    const globalCodes = [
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
      "IS",
      "BR",
      "ZA",
    ];

    for (const code of globalCodes) {
      const parsed = validator.validateCreateInput({
        ...validCreateInput,
        countryCode: code,
      });
      expect(parsed.countryCode).toBe(code);
    }
  });

  it("rejects out-of-range coordinates", () => {
    expect(() =>
      validator.validateCreateInput({
        ...validCreateInput,
        coordinates: [200, 95],
      }),
    ).toThrow(DomainValidationError);
  });

  it("rejects non-ISO-2 or lowercase country codes", () => {
    expect(() =>
      validator.validateCreateInput({
        ...validCreateInput,
        countryCode: "Taiwan",
      }),
    ).toThrow(DomainValidationError);

    expect(() =>
      validator.validateCreateInput({
        ...validCreateInput,
        countryCode: "tw",
      }),
    ).toThrow(DomainValidationError);
  });

  it("rejects out-of-bounds or fractional ratings", () => {
    for (const invalidRating of [0, 6, 4.5, -1]) {
      expect(() =>
        validator.validateCreateInput({
          ...validCreateInput,
          rating: invalidRating,
        }),
      ).toThrow(DomainValidationError);
    }
  });

  it("rejects invalid calendar dates and malformed visitedDate formats", () => {
    for (const invalidDate of ["2025-02-30", "2025-13-01", "2025/10/01"]) {
      expect(() =>
        validator.validateCreateInput({
          ...validCreateInput,
          visitedDate: invalidDate,
        }),
      ).toThrow(DomainValidationError);
    }
  });

  it("rejects unknown fields on write DTOs (strict schema)", () => {
    expect(() =>
      validator.validateCreateInput({
        ...validCreateInput,
        id: "client-spoofed-id",
      }),
    ).toThrow(DomainValidationError);
  });

  it("rejects Feature where feature.id does not match properties.id", () => {
    const now = new Date().toISOString();
    expect(() =>
      validator.validateFeature({
        type: "Feature",
        id: "feature-a",
        geometry: { type: "Point", coordinates: [121.5, 25.0] },
        properties: {
          id: "feature-b",
          title: "Mismatch",
          countryCode: "TW",
          city: "Taipei",
          status: "visited",
          category: "travel",
          tags: [],
          markdownNote: "",
          images: [],
          createdAt: now,
          updatedAt: now,
        },
      }),
    ).toThrow(DomainValidationError);
  });

  it("rejects FeatureCollection containing duplicate feature IDs", () => {
    const now = new Date().toISOString();
    const feature = {
      type: "Feature" as const,
      id: "dup-id",
      geometry: { type: "Point" as const, coordinates: [121.5, 25.0] as [number, number] },
      properties: {
        id: "dup-id",
        title: "Duplicate Place",
        countryCode: "TW",
        city: "Taipei",
        status: "visited" as const,
        category: "travel" as const,
        tags: [],
        markdownNote: "",
        images: [],
        createdAt: now,
        updatedAt: now,
      },
    };

    expect(() =>
      validator.validateCollection({
        type: "FeatureCollection",
        features: [feature, feature],
      }),
    ).toThrow(DomainValidationError);
  });
});
