import type { Plugin } from "vite";
import { AtomicFileStore } from "./AtomicFileStore.ts";
import { PlacesApiMiddleware } from "./PlacesApiMiddleware.ts";

export interface PlacesApiVitePluginOptions {
  readonly dataDir?: string;
}

/**
 * Vite plugin that attaches PlacesApiMiddleware to both dev and preview servers.
 */
export function createPlacesApiVitePlugin(
  options: PlacesApiVitePluginOptions = {},
): Plugin {
  const store = new AtomicFileStore(
    options.dataDir ? { dataDir: options.dataDir } : undefined,
  );
  const middleware = new PlacesApiMiddleware(store);

  const attach = (middlewares: {
    use: (
      handler: (
        req: import("node:http").IncomingMessage,
        res: import("node:http").ServerResponse,
        next: (err?: unknown) => void,
      ) => void,
    ) => void;
  }) => {
    middlewares.use((req, res, next) => {
      middleware
        .handle(req, res)
        .then((handled) => {
          if (!handled) {
            next();
          }
        })
        .catch((error) => {
          next(error);
        });
    });
  };

  return {
    name: "my-world-map-places-api",
    configureServer(server) {
      attach(server.middlewares);
    },
    configurePreviewServer(server) {
      attach(server.middlewares);
    },
  };
}
