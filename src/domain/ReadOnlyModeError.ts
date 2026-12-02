/**
 * Runtime execution mode of the application:
 * - "studio": Full local desktop / web authoring mode with disk persistence.
 * - "viewer": Strictly read-only public snapshot exploration mode.
 * - "pwa": Installable personal read-write PWA mode backed by browser IndexedDB.
 */
export const APP_MODES = ["studio", "viewer", "pwa"] as const;
export type AppMode = (typeof APP_MODES)[number];

/**
 * Raised whenever any write, import, delete, or export operation is invoked
 * while running in read-only "viewer" mode.
 */
export class ReadOnlyModeError extends Error {
  public readonly operation: string;

  public constructor(operation: string) {
    super(
      `Operation "${operation}" is disabled in read-only viewer mode.`,
    );
    this.name = "ReadOnlyModeError";
    this.operation = operation;
  }
}
