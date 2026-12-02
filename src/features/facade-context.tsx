import {
  createContext,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { WorldMapFacade, WorldMapSnapshot } from "../facade/index.ts";

const WorldMapFacadeContext = createContext<WorldMapFacade | null>(null);

interface WorldMapFacadeProviderProps {
  readonly facade: WorldMapFacade;
  readonly children: ReactNode;
}

export function WorldMapFacadeProvider({
  facade,
  children,
}: WorldMapFacadeProviderProps) {
  return (
    <WorldMapFacadeContext.Provider value={facade}>
      {children}
    </WorldMapFacadeContext.Provider>
  );
}

export function useWorldMapFacade(): WorldMapFacade {
  const facade = useContext(WorldMapFacadeContext);
  if (!facade) {
    throw new Error(
      "useWorldMapFacade must be called inside a WorldMapFacadeProvider.",
    );
  }
  return facade;
}

export function useWorldMapSnapshot(): WorldMapSnapshot {
  const facade = useWorldMapFacade();
  return useSyncExternalStore(facade.subscribe, facade.getSnapshot);
}
