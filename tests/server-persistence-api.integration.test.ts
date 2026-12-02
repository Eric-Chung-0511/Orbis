import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PLACE_CATEGORIES } from "../src/domain/index.ts";
import { AtomicFileStore } from "../server/AtomicFileStore.ts";
import { PlacesApiMiddleware } from "../server/PlacesApiMiddleware.ts";
import { SeedDataFactory } from "../server/SeedDataFactory.ts";

interface MockHttpResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
  json: () => unknown;
}

async function invokeMiddleware(
  middleware: PlacesApiMiddleware,
  method: string,
  url: string,
  body?: string,
): Promise<{ handled: boolean; response: MockHttpResponse }> {
  const reqStream = new PassThrough();
  const req = reqStream as unknown as IncomingMessage;
  req.method = method;
  req.url = url;

  if (body !== undefined) {
    reqStream.end(Buffer.from(body, "utf8"));
  } else {
    reqStream.end();
  }

  const headers: Record<string, string> = {};
  const chunks: Buffer[] = [];
  let statusCode = 200;

  const res = {
    get statusCode() {
      return statusCode;
    },
    set statusCode(code: number) {
      statusCode = code;
    },
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = String(value);
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
    },
  } as unknown as ServerResponse;

  const handled = await middleware.handle(req, res);
  const rawBody = Buffer.concat(chunks).toString("utf8");

  return {
    handled,
    response: {
      statusCode,
      headers,
      body: rawBody,
      json: () => JSON.parse(rawBody) as unknown,
    },
  };
}

describe("Server Persistence (SeedDataFactory, AtomicFileStore) & REST API Middleware", () => {
  let tempDir: string;
  let dataFilePath: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "my-world-map-test-"));
    dataFilePath = path.join(tempDir, "places.geojson");
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it("SeedDataFactory produces 16 global seed places covering Asia, Europe (London/Paris/Zurich), Americas, and Oceania", () => {
    const factory = new SeedDataFactory();
    const collection = factory.createSeedCollection("2026-01-01T00:00:00.000Z");

    expect(collection.features).toHaveLength(16);

    const countryCodes = new Set(
      collection.features.map((feature) => feature.properties.countryCode),
    );
    for (const requiredCode of [
      "TW",
      "JP",
      "KR",
      "CN",
      "SG",
      "US",
      "AU",
      "GB",
      "FR",
      "CH",
    ]) {
      expect(countryCodes.has(requiredCode)).toBe(true);
    }

    const statuses = new Set(
      collection.features.map((feature) => feature.properties.status),
    );
    expect(statuses).toEqual(new Set(["visited", "wishlist"]));

    const categories = new Set(
      collection.features.map((feature) => feature.properties.category),
    );
    for (const category of PLACE_CATEGORIES) {
      expect(categories.has(category)).toBe(true);
    }
  });

  it("AtomicFileStore preserves an existing places.geojson without overwriting user data", async () => {
    const now = "2026-01-01T00:00:00.000Z";
    const existingData = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          id: "user-custom-1",
          geometry: { type: "Point", coordinates: [121.5645, 25.0339] },
          properties: {
            id: "user-custom-1",
            title: "My Custom Place",
            countryCode: "TW",
            city: "Taipei",
            status: "visited",
            category: "personal",
            tags: ["home"],
            markdownNote: "Must not be overwritten.",
            images: [],
            createdAt: now,
            updatedAt: now,
          },
        },
      ],
    };

    await writeFile(dataFilePath, JSON.stringify(existingData, null, 2), "utf8");
    const store = new AtomicFileStore(dataFilePath);
    const loaded = await store.ensureInitialized();

    expect(loaded.features).toHaveLength(1);
    expect(loaded.features[0]?.id).toBe("user-custom-1");
  });

  it("AtomicFileStore auto-seeds missing data/places.geojson and preserves all concurrent writes without leaving .tmp files", async () => {
    const store = new AtomicFileStore(dataFilePath);

    const initial = await store.readCollection();
    expect(initial.features).toHaveLength(16);

    // Fire 6 concurrent writes to verify serialized queue & atomic rename integrity
    await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        store.createPlace({
          coordinates: [121.5 + index * 0.01, 25.0 + index * 0.01],
          title: `Concurrent Place ${index + 1}`,
          countryCode: "DE",
          city: "Berlin",
          status: index % 2 === 0 ? "visited" : "wishlist",
          category: "personal",
          tags: [`batch-${index + 1}`],
          markdownNote: "Concurrency test note.",
          images: [],
        }),
      ),
    );

    const reloadedStore = new AtomicFileStore(dataFilePath);
    const reloaded = await reloadedStore.readCollection();
    expect(reloaded.features).toHaveLength(22);

    const filesInDir = await readdir(tempDir);
    expect(filesInDir).toEqual(["places.geojson"]);
  });

  it("PlacesApiMiddleware supports full GET/POST/PUT/DELETE CRUD lifecycle persisted to disk", async () => {
    const store = new AtomicFileStore(dataFilePath);
    const middleware = new PlacesApiMiddleware(store);

    // 1. GET auto-seeds and returns 16 places
    const getRes = await invokeMiddleware(middleware, "GET", "/api/places");
    expect(getRes.handled).toBe(true);
    expect(getRes.response.statusCode).toBe(200);
    const initialCollection = getRes.response.json() as {
      type: string;
      features: Array<{ id: string }>;
    };
    expect(initialCollection.type).toBe("FeatureCollection");
    expect(initialCollection.features).toHaveLength(16);

    // 2. POST creates a new European place (FR)
    const postRes = await invokeMiddleware(
      middleware,
      "POST",
      "/api/places",
      JSON.stringify({
        coordinates: [2.2945, 48.8584],
        title: "Eiffel Tower",
        countryCode: "FR",
        city: "Paris",
        status: "wishlist",
        category: "landmark",
        tags: ["paris", "skyline"],
        markdownNote: "Evening lights along the Seine.",
        images: [],
      }),
    );
    expect(postRes.response.statusCode).toBe(201);
    const created = postRes.response.json() as {
      id: string;
      properties: { title: string; createdAt: string; updatedAt: string };
    };
    expect(created.properties.title).toBe("Eiffel Tower");

    // 3. PUT updates place while preserving id & createdAt
    const putRes = await invokeMiddleware(
      middleware,
      "PUT",
      `/api/places/${created.id}`,
      JSON.stringify({
        coordinates: [2.2945, 48.8584],
        title: "Eiffel Tower (Visited)",
        countryCode: "FR",
        city: "Paris",
        status: "visited",
        category: "landmark",
        tags: ["paris"],
        rating: 5,
        visitedDate: "2026-04-02",
        markdownNote: "Sparkling lights on the hour.",
        images: [],
      }),
    );
    expect(putRes.response.statusCode).toBe(200);
    const updated = putRes.response.json() as {
      id: string;
      properties: {
        title: string;
        status: string;
        rating: number;
        createdAt: string;
        updatedAt: string;
      };
    };
    expect(updated.id).toBe(created.id);
    expect(updated.properties.createdAt).toBe(created.properties.createdAt);
    expect(updated.properties.status).toBe("visited");
    expect(updated.properties.rating).toBe(5);

    // 4. DELETE removes the place
    const deleteRes = await invokeMiddleware(
      middleware,
      "DELETE",
      `/api/places/${created.id}`,
    );
    expect(deleteRes.response.statusCode).toBe(200);
    expect(deleteRes.response.json()).toEqual({ deletedId: created.id });

    // 5. Deleting a missing ID returns 404
    const missingDeleteRes = await invokeMiddleware(
      middleware,
      "DELETE",
      `/api/places/${created.id}`,
    );
    expect(missingDeleteRes.response.statusCode).toBe(404);
  });

  it("PlacesApiMiddleware rejects invalid payloads with HTTP 400 and leaves data/places.geojson untouched", async () => {
    const store = new AtomicFileStore(dataFilePath);
    const middleware = new PlacesApiMiddleware(store);

    await invokeMiddleware(middleware, "GET", "/api/places");
    const beforeDiskContent = await readFile(dataFilePath, "utf8");

    const invalidPayloads = [
      JSON.stringify({
        coordinates: [200, 95],
        title: "Bad Coord",
        countryCode: "TW",
        city: "Taipei",
        status: "visited",
        category: "travel",
      }),
      JSON.stringify({
        coordinates: [121.5, 25.0],
        title: "Bad Country",
        countryCode: "Taiwan",
        city: "Taipei",
        status: "visited",
        category: "travel",
      }),
      JSON.stringify({
        coordinates: [121.5, 25.0],
        title: "Bad Rating",
        countryCode: "TW",
        city: "Taipei",
        status: "visited",
        category: "travel",
        rating: 6,
      }),
      JSON.stringify({
        coordinates: [121.5, 25.0],
        title: "Bad Date",
        countryCode: "TW",
        city: "Taipei",
        status: "visited",
        category: "travel",
        visitedDate: "2025-02-30",
      }),
      JSON.stringify({
        coordinates: [121.5, 25.0],
        title: "   ",
        countryCode: "TW",
        city: "Taipei",
        status: "visited",
        category: "travel",
      }),
      "{not-valid-json",
    ];

    for (const payload of invalidPayloads) {
      const res = await invokeMiddleware(middleware, "POST", "/api/places", payload);
      expect(res.response.statusCode).toBe(400);
      const body = res.response.json() as { error: { code: string; message: string } };
      expect(body.error.code).toBeTruthy();
      expect(body.error.message).toBeTruthy();
    }

    const afterDiskContent = await readFile(dataFilePath, "utf8");
    expect(afterDiskContent).toBe(beforeDiskContent);
  });

  it("ignores non-/api/places routes so Vite can serve frontend assets", async () => {
    const middleware = new PlacesApiMiddleware(new AtomicFileStore(dataFilePath));
    const result = await invokeMiddleware(middleware, "GET", "/index.html");
    expect(result.handled).toBe(false);
  });
});
