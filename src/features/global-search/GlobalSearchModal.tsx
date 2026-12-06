import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import {
  Clock,
  Crosshair,
  Globe2,
  Loader2,
  MapPin,
  Navigation,
  Plus,
  Search,
  Trash2,
  WifiOff,
  X,
} from "lucide-react";
import { UI_Z_INDEX } from "../../components/ui-layout.ts";
import type { GeocodingResult } from "../../facade/index.ts";
import {
  useWorldMapFacade,
  useWorldMapSnapshot,
} from "../facade-context.tsx";

interface GlobalSearchModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
}

export function GlobalSearchModal({ isOpen, onClose }: GlobalSearchModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const searchSeqRef = useRef(0);
  const facade = useWorldMapFacade();
  const { translations, isReadOnly, searchHistory, currentZoom } =
    useWorldMapSnapshot();
  const latestZoomRef = useRef(currentZoom);
  latestZoomRef.current = currentZoom;

  const [query, setQuery] = useState("");
  const [searchScope, setSearchScope] = useState<"viewport" | "global">(
    currentZoom >= 5.5 ? "viewport" : "global",
  );
  const [results, setResults] = useState<readonly GeocodingResult[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setActiveIndex(0);
    setSearchError(null);
    setSearchScope(latestZoomRef.current >= 5.5 ? "viewport" : "global");
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 20);
    return () => {
      window.clearTimeout(timer);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setIsSearching(false);
      setSearchError(null);
      return;
    }

    const seq = ++searchSeqRef.current;
    setIsSearching(true);
    setSearchError(null);

    void facade
      .searchGlobalPlaces(trimmed, {
        debounced: true,
        limit: 6,
        scope: searchScope,
      })
      .then((hits) => {
        if (seq !== searchSeqRef.current) {
          return;
        }
        setResults(hits);
        setActiveIndex(0);
        setIsSearching(false);
      })
      .catch(() => {
        if (seq !== searchSeqRef.current) {
          return;
        }
        setResults([]);
        setIsSearching(false);
        setSearchError(translations["search.offlineError"]);
      });
  }, [query, searchScope, isOpen, facade, translations]);

  if (!isOpen || typeof document === "undefined") {
    return null;
  }

  const isShowingHistory = query.trim().length < 2;
  const activeListLength = isShowingHistory
    ? searchHistory.length
    : results.length;

  const handleFlyTo = (result: GeocodingResult, rawQuery?: string) => {
    facade.flyToGeocodingResult(result, rawQuery ?? query.trim());
    onClose();
  };

  const handleAddAsPlace = (result: GeocodingResult, rawQuery?: string) => {
    if (isReadOnly) {
      return;
    }
    facade.openCreateDraftFromGeocodingResult(result, rawQuery ?? query.trim());
    onClose();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "ArrowDown" && activeListLength > 0) {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % activeListLength);
      return;
    }
    if (event.key === "ArrowUp" && activeListLength > 0) {
      event.preventDefault();
      setActiveIndex(
        (prev) => (prev - 1 + activeListLength) % activeListLength,
      );
      return;
    }
    if (event.key === "Enter") {
      if (isShowingHistory && searchHistory[activeIndex]) {
        event.preventDefault();
        const entry = searchHistory[activeIndex]!;
        handleFlyTo(entry.result, entry.query);
      } else if (!isShowingHistory && results[activeIndex]) {
        event.preventDefault();
        handleFlyTo(results[activeIndex]!, query.trim());
      }
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={translations["search.modalAria"]}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      className={`fixed inset-0 ${UI_Z_INDEX.MODALS} flex items-start justify-center bg-slate-950/75 px-4 pt-[12vh] backdrop-blur-sm`}
    >
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900/98 shadow-2xl ring-1 ring-white/10">
        {/* Search Input Row */}
        <div className="flex items-center gap-3 border-b border-slate-800 px-4 py-3.5">
          {isSearching ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sky-400" />
          ) : (
            <Search className="h-4 w-4 shrink-0 text-sky-400" />
          )}
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={translations["search.placeholder"]}
            className="flex-1 bg-transparent text-sm text-slate-100 placeholder-slate-500 outline-none"
          />
          {query.length > 0 && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
              aria-label={translations["editor.closeAria"]}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 hover:text-slate-200"
          >
            ESC
          </button>
        </div>

        {/* Search Scope Toggle Row (Near Current Map View vs Global) */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-950/50 px-4 py-2">
          <div className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/90 p-0.5">
            <button
              type="button"
              data-testid="search-scope-viewport-button"
              aria-pressed={searchScope === "viewport"}
              onClick={() => setSearchScope("viewport")}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                searchScope === "viewport"
                  ? "bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Crosshair className="h-3 w-3" />
              <span>{translations["search.scopeViewport"]}</span>
            </button>
            <button
              type="button"
              data-testid="search-scope-global-button"
              aria-pressed={searchScope === "global"}
              onClick={() => setSearchScope("global")}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                searchScope === "global"
                  ? "bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Globe2 className="h-3 w-3" />
              <span>{translations["search.scopeGlobal"]}</span>
            </button>
          </div>
          <span className="truncate text-[10px] text-slate-400">
            {searchScope === "viewport"
              ? translations["search.scopeViewportHint"]
              : translations["search.scopeGlobalHint"]}
          </span>
        </div>

        {/* Results Body */}
        <div className="max-h-[55vh] overflow-y-auto p-2">
          {searchError ? (
            <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
              <WifiOff className="h-4 w-4 shrink-0 text-amber-400" />
              <span>{searchError}</span>
            </div>
          ) : query.trim().length < 2 ? (
            searchHistory.length > 0 ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 px-2 pt-1 pb-0.5">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-400">
                    <Clock className="h-3.5 w-3.5 text-sky-400" />
                    <span>{translations["search.recentTitle"]}</span>
                  </span>
                  <button
                    type="button"
                    data-testid="search-clear-history-button"
                    onClick={() => {
                      facade.clearSearchHistory();
                      setActiveIndex(0);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-300"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>{translations["search.clearHistory"]}</span>
                  </button>
                </div>

                <ul data-testid="search-history-list" className="space-y-1">
                  {searchHistory.map((entry, idx) => {
                    const isActive = idx === activeIndex;
                    const item = entry.result;
                    return (
                      <li
                        key={entry.id}
                        data-testid="search-history-item"
                        onMouseEnter={() => setActiveIndex(idx)}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition ${
                          isActive
                            ? "border-sky-400/40 bg-sky-500/12"
                            : "border-transparent hover:bg-slate-800/70"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleFlyTo(item, entry.query)}
                          className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                        >
                          <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-semibold text-slate-100">
                                {item.title}
                              </span>
                              <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-bold text-sky-300">
                                {item.countryCode}
                              </span>
                            </span>
                            <span className="mt-0.5 block truncate text-[11px] text-slate-400">
                              {item.subtitle ||
                                `${item.lat.toFixed(3)}, ${item.lng.toFixed(3)}`}
                            </span>
                          </span>
                        </button>

                        <div className="flex shrink-0 items-center gap-1">
                          {!isReadOnly && (
                            <button
                              type="button"
                              onClick={() =>
                                handleAddAsPlace(item, entry.query)
                              }
                              title={translations["search.addAsPlace"]}
                              aria-label={translations["search.addAsPlace"]}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/35 bg-emerald-500/12 px-2 py-1 text-[11px] font-semibold text-emerald-200 transition hover:bg-emerald-500/25 hover:text-white"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            data-testid="search-history-remove-button"
                            onClick={() =>
                              facade.removeSearchHistoryItem(entry.id)
                            }
                            title={translations["search.removeHistoryItemAria"]}
                            aria-label={
                              translations["search.removeHistoryItemAria"]
                            }
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-rose-300"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : (
              <p className="px-3 py-8 text-center text-xs text-slate-400">
                {translations["search.emptyHint"]}
              </p>
            )
          ) : isSearching && results.length === 0 ? (
            <p className="px-3 py-8 text-center text-xs text-slate-400">
              {translations["search.searching"]}
            </p>
          ) : results.length === 0 ? (
            <p className="px-3 py-8 text-center text-xs text-slate-400">
              {facade.t("search.noResults", { query: query.trim() })}
            </p>
          ) : (
            <ul className="space-y-1">
              {results.map((item, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <li
                    key={item.id}
                    onMouseEnter={() => setActiveIndex(idx)}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition ${
                      isActive
                        ? "border-sky-400/40 bg-sky-500/12"
                        : "border-transparent hover:bg-slate-800/70"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleFlyTo(item)}
                      className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                    >
                      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-semibold text-slate-100">
                            {item.title}
                          </span>
                          <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-bold text-sky-300">
                            {item.countryCode}
                          </span>
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] text-slate-400">
                          {item.subtitle || `${item.lat.toFixed(3)}, ${item.lng.toFixed(3)}`}
                        </span>
                      </span>
                    </button>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleFlyTo(item)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/90 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-sky-400/50 hover:bg-sky-500/20 hover:text-white"
                      >
                        <Navigation className="h-3 w-3 text-sky-400" />
                        <span>{translations["search.flyHere"]}</span>
                      </button>

                      {!isReadOnly && (
                        <button
                          type="button"
                          onClick={() => handleAddAsPlace(item)}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 transition hover:bg-emerald-500/25 hover:text-white"
                        >
                          <Plus className="h-3 w-3" />
                          <span>{translations["search.addAsPlace"]}</span>
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Footer Hints */}
        <div className="flex items-center justify-between border-t border-slate-800 bg-slate-950/70 px-4 py-2 text-[10px] text-slate-500">
          <span>{translations["search.keyboardHint"]}</span>
          <span className="font-mono">Photon · OpenStreetMap</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
