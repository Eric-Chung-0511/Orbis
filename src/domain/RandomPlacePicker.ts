import type { PlaceFeature } from "./place-schema.ts";

/**
 * Layer 3 Specialized Domain Tool:
 * Pure, zero-dependency, offline random place selector with anti-repeat deck memory.
 * Tracks recently drawn place IDs so consecutive picks never repeat the same place
 * until every eligible candidate in the active pool has been drawn once, then resets
 * cleanly while avoiding an immediate back-to-back repeat across round boundaries.
 *
 * Only FilterSearchCoordinator is permitted to own and invoke this tool.
 */
export class RandomPlacePicker {
  private readonly rng: () => number;
  private readonly drawnIds = new Set<string>();
  private lastPickedId: string | null = null;

  public constructor(rng: () => number = () => Math.random()) {
    this.rng = rng;
  }

  public pick<T extends { readonly id: string } = PlaceFeature>(
    candidates: readonly T[],
  ): T | null {
    if (candidates.length === 0) {
      return null;
    }

    if (candidates.length === 1) {
      const only = candidates[0]!;
      this.drawnIds.add(only.id);
      this.lastPickedId = only.id;
      return only;
    }

    let pool = candidates.filter((item) => !this.drawnIds.has(item.id));

    if (pool.length === 0) {
      // Every eligible candidate has been drawn once; reset the deck for a fresh round.
      this.drawnIds.clear();
      pool = candidates.filter((item) => item.id !== this.lastPickedId);
      if (pool.length === 0) {
        pool = [...candidates];
      }
    }

    const raw = this.rng();
    const clamped = Number.isFinite(raw) ? Math.min(0.999999999, Math.max(0, raw)) : 0;
    const index = Math.floor(clamped * pool.length);
    const chosen = pool[index] ?? pool[0]!;

    this.drawnIds.add(chosen.id);
    this.lastPickedId = chosen.id;
    return chosen;
  }

  public reset(): void {
    this.drawnIds.clear();
    this.lastPickedId = null;
  }

  public getDrawnCount(): number {
    return this.drawnIds.size;
  }

  public getLastPickedId(): string | null {
    return this.lastPickedId;
  }
}
