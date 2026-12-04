<div align="center">

# 🌍 Orbis

**Local-First Personal Atlas ("Obsidian for Maps") × Zero-API-Key 3D Geospatial Studio**

*Private spatial memory journal, real street-network trip tools, Kepler-style 3D analytics, and one-click sanitized read-only story sharing — running 100% locally on Web, iOS/Android PWA, and macOS (Tauri v2).*

<h3>

**[🌐 Try Live App & Install Mobile PWA → `orbis.orbis-atlas.workers.dev`](https://orbis.orbis-atlas.workers.dev)**

</h3>

[![Live App](https://img.shields.io/badge/Live%20App-orbis.orbis--atlas.workers.dev-0ea5e9?logo=cloudflareworkers&logoColor=white)](https://orbis.orbis-atlas.workers.dev)
[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](./LICENSE)
[![Zero API Key](https://img.shields.io/badge/API%20Key-Zero%20Required-f59e0b)](#10-third-party-data-licensing--non-commercial-notice)
[![Local-First](https://img.shields.io/badge/Privacy-100%25%20Local--First-6366f1)](#7-tri-mode-architecture-studio-pwa-viewer)
[![Installable PWA](https://img.shields.io/badge/Mobile-Installable%20PWA%20(IndexedDB)-22c55e)](#1-try-now--install-as-mobile-pwa-zero-account)
[![Tauri v2](https://img.shields.io/badge/Desktop-Tauri%20v2%20(macOS)-38bdf8)](#4-quick-start-3-steps)
[![Stack](https://img.shields.io/badge/Engine-MapLibre%20%2B%20deck.gl%20%2B%20DuckDB--WASM-10b981)](#9-developer-commands--architecture)

<!-- DEMO PREVIEW: Once you upload a 15-20s MP4 screen recording via a GitHub Issue, paste the https://github.com/user-attachments/assets/... URL on its own line below -->

</div>

---

## Table of Contents

1. [Try Now & Install as Mobile PWA (Zero Account)](#1-try-now--install-as-mobile-pwa-zero-account)
2. [Why Orbis? (vs. Google Maps / Apple Maps)](#2-why-orbis-vs-google-maps--apple-maps)
3. [Core Capabilities](#3-core-capabilities)
4. [Quick Start (3 Steps)](#4-quick-start-3-steps)
5. [First-Time Walkthrough](#5-first-time-walkthrough)
6. [Controls & Keyboard Shortcuts](#6-controls--keyboard-shortcuts)
7. [Tri-Mode Architecture (`studio` / `pwa` / `viewer`)](#7-tri-mode-architecture-studio-pwa-viewer)
8. [Sharing & Self-Hosting](#8-sharing--self-hosting)
9. [Developer Commands & Architecture](#9-developer-commands--architecture)
10. [Third-Party Data Licensing & Non-Commercial Notice](#10-third-party-data-licensing--non-commercial-notice)

---

## 1. Try Now & Install as Mobile PWA (Zero Account)

You don't need to clone the repo, create an account, or configure any API key to try **Orbis**:

- **Instant Browser Preview**: Open **[https://orbis.orbis-atlas.workers.dev](https://orbis.orbis-atlas.workers.dev)** to explore the 3D Globe, switch workspaces to the 24-hub **US Data Centers Sample**, test **3D Hexagon / Heatmap** lenses, scrub **Esri Wayback** historical satellite imagery, or measure real road routes with the **Street-Network Distance Ruler**.
- **Install on iPhone (iOS Safari PWA)**:
  1. Open **[https://orbis.orbis-atlas.workers.dev](https://orbis.orbis-atlas.workers.dev)** in **Safari**.
  2. Tap the **Share** button (square with upward arrow) → **Add to Home Screen** → **Add**.
  3. Launch **Orbis** from your Home Screen for a full-screen 3D map & **Mobile Bottom Sheet** interface tuned for iPhone Dynamic Island & Home Indicator safe areas.
- **Install on Android (Chrome PWA)**:
  1. Open **[https://orbis.orbis-atlas.workers.dev](https://orbis.orbis-atlas.workers.dev)** in **Chrome**.
  2. Tap the **`⋮` Menu** → **Install app** (or **Add to Home screen**).
- **Install on Desktop (Chrome / Edge)**: Click the **Install** icon in the browser address bar to run Orbis as a standalone desktop window.

> **100% Device-Local Privacy**: Every pin, visit memory, companion tag, Markdown note, and compressed photo you save in the PWA lives strictly inside **your own browser's IndexedDB**—zero data is ever sent to or stored on any server. Use **More (`...`) → Export Full Backup (JSON)** anytime to back up or migrate your personal atlas across devices. The lightweight Service Worker caches only same-origin app shell files (~4 MiB, `0 .wasm`) and never hoards third-party map tiles.

---

## 2. Why Orbis? (vs. Google Maps / Apple Maps)

**Orbis** is **not** trying to replace Google Maps or Apple Maps for real-time turn-by-turn traffic navigation. Instead, it solves what commercial map apps are never designed to do: giving you a **100% private, local-first personal atlas and spatial memory vault** with zero cloud lock-in, zero subscriptions, and zero API keys.

| Dimension | Commercial Map Apps (Google / Apple) | Orbis (Local-First Personal Atlas) |
| --- | --- | --- |
| **Core Purpose** | Public business directory & live traffic navigation | **Personal spatial memory vault**, trip planner & 3D GIS studio |
| **Personal Memory Journal** | Single short note per saved pin | **Multi-visit chronological timeline**, structured companion tags (*"Where did I go with Alex?"*), Markdown notes & local photo thumbnails |
| **Data Ownership & Privacy** | Tied to cloud accounts; telemetry & history profiling | **100% Local-First** (`data/` on Mac, `IndexedDB` in PWA); zero accounts, zero analytics, Google Takeout import to escape cloud lock-in |
| **Cost & API Keys** | Billing accounts / Mapbox / Google Maps keys for builders | **Zero API keys, zero credit cards** — built entirely on open/free public sources |
| **Public Trip Sharing** | Basic flat pin list | **Sanitized read-only 3D Story Mode site** (`dist-viewer/`) with animated globe flights & private-note stripping |

> **Honest Global Data Scope**: Basemaps, street POIs, geocoding, transit stops, and street-network routing come from **OpenStreetMap** (`OpenFreeMap`, `Photon`, `Overpass`, `OSRM`) plus **Esri** imagery and **Open-Meteo** weather — giving strong worldwide coverage across North America, Europe, and Asia. Street-network distance/ETA uses **OSRM static OSM road geometry** (walking / cycling / driving) and intentionally does **not** include live traffic jams or real-time bus arrivals. UI and map POI labels automatically detect your browser language (`English` for non-Chinese browsers, `Traditional Chinese` for Chinese browsers) with a 1-click toggle.

---

## 3. Core Capabilities

- **Personal Memory Journal & Companion Lookup**:
  - Record **multiple dated visits (`visitLogs`)** on any saved place, tag **companions**, write private **Markdown field notes**, attach local compressed photos, and filter your entire map by companion (*"Show every place I've visited with Sam"*).
  - Tap any street POI on the map with automatic **duplicate-saved detection** (jumping straight to your existing memory instead of creating duplicate pins), plus a **3-second mobile Quick Check-In** sheet.
- **Practical Outing Companion Pack**:
  - **Locale-Synced Native Map POIs**: Toggle street shops, landmarks, and transit labels (`orbis-native-poi-labels`) synced automatically to `en` or `zh-TW`.
  - **Real Street-Network Distance Ruler**: Measure point-to-point routes along real OSRM street geometry with **walking / cycling / driving distance & ETA**, searchable **Origin A / Destination B** inputs, 1-tap GPS origin, and quick A↔B swap — paired with a **Dynamic Map Scale Bar**.
  - **Saved Pocket List Proximity Radar**: Scan your saved places within a configurable radius, pick a random spot (*"What should we eat nearby?"*), and fetch on-demand **nearest subway/MRT & bus stops**.
  - **Smart Day-Trip Optimizer**: Select 2+ places to auto-order an efficient multi-stop route rendered along real streets with leg-by-leg distance and duration.
- **Zero-Cost, Zero-API-Key 3D Visualization & Spatial Analytics**:
  - 2D Flat / 3D Globe projections, Dark Vector / Real Satellite / Hybrid basemaps, 3D City Buildings, **Esri Wayback** historical satellite time machine (2014–Latest), `deck.gl` 3D Hexagons / Heatmaps / Arcs, and client-side **DuckDB-WASM** analytics with radius buffer queries.
- **Multi-Format Local Import & Cinematic Story Mode**:
  - Ships with a clean blank *Personal Travel Atlas* and a 24-point *US Data Centers Sample* workspace, plus 100% local drag-and-drop import for **Google Takeout (JSON/CSV)**, **GPX / KML tracks**, **CSV**, **GeoJSON**, and **EXIF GPS photos**.
  - Turn any 2+ places into an auto-choreographed **3D Trip Story Mode** (`?story=1`) with great-circle light trails, Cinema View, and shareable links.
- **Live Global Intelligence & Legal Public City Webcams**:
  - **Open-Meteo** live weather (coordinates rounded to ~1.1 km for privacy), **World Clock Bookmarks Bar**, localized Country Live News RSS, Day/Night Solar Terminator, USGS Earthquakes, TeleGeography Submarine Cables, OpenSky Live Flights, and 14 curated **Public Live City Webcams** (strictly view-only, zero recording).

---

## 4. Quick Start (3 Steps)

### Prerequisites
- **Web Studio / PWA Build**: Node.js `20+` (with `npm`)
- **macOS Native Desktop App (Optional)**: [Rust (`cargo`)](https://rustup.rs/) + Xcode Command Line Tools

### Commands

```bash
# 1. Install dependencies
npm install

# 2. Launch the Web Studio (defaults to http://localhost:5173)
npm run dev

# (Optional) Launch the native macOS Desktop App
npm run tauri:dev
```

> Local data directories are initialized automatically on first launch:
> - **Web Dev Studio**: `<project-root>/data/`
> - **Installable PWA (`dist-pwa/`)**: Browser-local **IndexedDB** (with 1-click full JSON backup & restore)
> - **macOS Desktop App (`Orbis.app`)**: `~/Library/Application Support/com.eric.myworldmap/data/`
>   *(Note: The macOS bundle `identifier` intentionally remains `com.eric.myworldmap` for 100% backward compatibility so existing workspaces, places, bookmarks, world clocks, and GPX tracks are preserved seamlessly.)*

---

## 5. First-Time Walkthrough

The desktop layout uses unified top and bottom safe insets (`1280px–1512px` laptop friendly), while screens `< 768px` automatically switch to an iPhone-optimized **Mobile Bottom Sheet + Dynamic Island Safe-Area Top Bar**.

### 1. Capture Places, Visit Memories & Multi-Format Imports (`studio` / `pwa`)
- **Tap Map POIs or Right-Click Anywhere**: Tap a street POI or **right-click → `Add Place Here`** to inspect reverse-geocoded details, detect if you've already saved it, and log a visit with date, companions, and Markdown notes.
- **Drop Photos to Pin (EXIF GPS)**: Drag JPG / PNG / HEIC photos directly onto the map canvas to extract GPS coordinates & capture date and save compressed local thumbnails.
- **Global Search**: Press **`Cmd + K`** (or `Ctrl + K`) to jump to any city or landmark worldwide.
- **Batch Import (Google Takeout / GPX / KML / CSV / GeoJSON)**: Open **Workspace Switcher → `Import Dataset`** and drop:
  - **Google Takeout (`Saved Places.json` / `Want to go.csv` / `Favorites.csv`)** — 100% local parsing with 50 m deduplication and optional rate-limited Photon geocoding (`1.1s/item`).
  - **GPX / KML Tracks & Waypoints** — renders glowing routes with distance (km) and elevation gain (m), plus standalone `Clear Tracks` or full workspace reset.

### 2. Practical Outing Tools (Real Street Ruler, Proximity Radar & Day-Trip Optimizer)
- **Street-Network Distance Ruler**: Activate the ruler to click map points **or** type/search any **Origin A** & **Destination B** (with GPS shortcut and A↔B swap) to inspect curved OSRM street distance and walking / cycling / driving ETA.
- **Nearby Pocket Radar**: Tap the radar icon to scan saved places within your chosen radius, fetch nearby subway/MRT and bus stops on demand, or spin the 1-tap random picker.
- **Day-Trip Optimizer**: Pick multiple places in your workspace to compute an optimized visiting order with real road paths and total walking/driving time.

### 3. 3D Globe, Basemaps, Native POIs, Lenses & Historical Satellite Wayback
- **2D / 3D Globe & Basemaps**: Switch instantly between **`Dark Vector`**, **`Satellite`** (Esri World Imagery), and **`Hybrid`** without resetting your camera or pins, toggle **`3D Buildings`** (`zoom >= 13.5`) and **`Show Map POIs`**, or open **Esri Wayback** (2014–Latest) with opacity blending and `Hold to Peek Latest`.
- **Visual Lenses & Analytics**: Switch between `Pins`, `Countries`, `3D Hexagons`, `Heatmap`, and `Arcs`, paired with the client-side **DuckDB-WASM Analytics Drawer**.

### 4. Cinematic Trip Story Mode, Live Weather, World Clocks & OSINT
- **Story Mode**: Click **`Story Mode`** (with 2+ places) for auto-choreographed 3D flights (`pitch: 45°`), animated great-circle trails, Cinema View, and shareable `?workspace=<id>&story=1` links.
- **Weather & World Clocks**: Inspect live Open-Meteo weather on any pin or via **right-click → `Inspect Live Weather`**, and jump across pinned cities from the **World Clock Bookmarks Bar**.
- **Optional OSINT & Live City Cams** (all 5 layers OFF by default): Solar Terminator, USGS Earthquakes, Submarine Cables, OpenSky Live Flights, and 14 curated view-only Public Live City Webcams.

---

## 6. Controls & Keyboard Shortcuts

| Gesture / Shortcut | Action |
| --- | --- |
| **Left-click drag** | Pan the map |
| **Scroll / Pinch** | Zoom in / out |
| **Right-click drag** (`>= 5px`) | Free 360° orbit rotation and `0°–85°` pitch tilt |
| **`Ctrl + Left-drag` or `Option(Alt) + Left-drag`** | Single-finger trackpad 360° orbit and tilt |
| **Short right-click** (`< 5px`) | Open Sky-Eye Context Menu (Google Street View, Google Satellite, Apple Maps, FlightRadar24, Live Weather, Copy Coords, Add Place) |
| **Bottom-right 3D Camera Dock** | Reset North compass, quick `0° Top` / `45° Tilt` / `75° Low` pitch presets, Zoom, and `?` gesture guide |
| **`Cmd + K`** (`Ctrl + K` on Win/Linux) | Open Global Search |
| **`Space` / `←` / `→`** *(in Story Mode)* | Play / Pause journey and jump to Previous / Next stop |
| **`ESC`** | Dismiss active context menu, webcam card, track card, weather card, OSINT card, Story Mode, spatial tool, or pick mode |

---

## 7. Tri-Mode Architecture (`studio` / `pwa` / `viewer`)

| Capability | `studio` (Web Dev / macOS App) | `pwa` (Installable Mobile/Web App) | `viewer` (Public Static Demo) |
| --- | :---: | :---: | :---: |
| Storage Backend | Local filesystem (`data/`) | Browser-local **IndexedDB** + JSON backup | Static sanitized snapshot |
| Bundle Weight (DuckDB-WASM) | Full studio (with DuckDB-WASM) | Lightweight `~4 MiB` (`0 .wasm`) | Lightweight `~4 MiB` (`0 .wasm`) |
| 3D Globe, Basemaps, Wayback, Native POIs, Street Ruler, Radar | ✅ | ✅ | ✅ |
| Trip Story Mode (`?story=1`), Live Weather, OSINT, City Cams | ✅ | ✅ | ✅ |
| Create / Edit / Delete Places, Visit Logs, Workspaces, Bookmarks | ✅ | ✅ (Saved locally on device) | 🔒 Hard-blocked (`ReadOnlyModeError`) |
| Import Takeout / GPX / KML / CSV / GeoJSON & EXIF Photos | ✅ | ✅ | 🔒 Hidden & blocked at Facade + Adapter |
| Private Workspaces & Personal Notes | Local only | Local only | 🔒 Stripped/excluded on snapshot export |

---

## 8. Sharing & Self-Hosting

Deploy your own free read-only public demo, host a personal installable iOS/Android PWA (see [Section 1](#1-try-now--install-as-mobile-pwa-zero-account) for installation steps), or package a standalone macOS `.dmg` installer:

```bash
# Public read-only demo site (outputs dist-viewer/, ~4 MiB, 0 .wasm)
# Upload dist-viewer/ to Cloudflare Pages, GitHub Pages, or Netlify
npm run build:viewer

# Personal read-write installable PWA using IndexedDB (outputs dist-pwa/, ~4 MiB, 0 .wasm)
# Deployed automatically via Cloudflare Workers Static Assets (wrangler.jsonc + worker/index.ts)
npm run build:pwa

# Standalone macOS .app and .dmg installer (requires Rust + Xcode Command Line Tools)
npm run tauri:build
```

---

## 9. Developer Commands & Architecture

**Orbis** enforces a strict **Three-Layer Facade + OOP + Storage Adapter** architecture (`React 19 Ultra-Thin View → Layer 1 WorldMapFacade → Layer 2 Coordinators → Layer 3 Tools & Storage Adapters`) verified automatically on every build.

```bash
# Run full Harness verification gate (typecheck + validate:geojson + vitest + vite build)
npm run verify

# Build lightweight personal read-write PWA into dist-pwa/ (VITE_APP_MODE=pwa, 0 .wasm)
npm run build:pwa

# Build strictly read-only public static viewer into dist-viewer/ (VITE_APP_MODE=viewer, 0 .wasm)
npm run build:viewer

# Build standalone Apple Silicon macOS .app and .dmg installer
npm run tauri:build

# Run 10,000-point spatial analytics benchmark
npm run benchmark:spatial
```

Architecture Layers (enforced by automated boundary & compliance tests in `tests/`):
- **View (`src/features/`, `src/components/`)**: Thin React 19 UI subscribing only to immutable snapshots from `WorldMapFacade`.
- **Layer 1 — Facade (`src/facade/`)**: Single entry point (`WorldMapFacade`) with hard `ReadOnlyModeError` write guards in `viewer` mode.
- **Layer 2 — Coordinators (`src/coordinators/`)**: Domain orchestration for map, places, workspaces, filters, weather, OSINT, routing, analytics, and snapshot export.
- **Layer 3 — Tools & Storage (`src/map/`, `src/analytics/`, `src/services/`, `src/domain/`)**: Isolated MapLibre/deck.gl renderers, DuckDB-WASM engine, SSRF-allowlisted HTTP clients, and pluggable storage adapters (`Http`, `Tauri`, `IndexedDB`, `StaticSnapshot`).

---

## 10. Third-Party Data Licensing & Non-Commercial Notice

All online map tiles, geocoding, routing, weather, and live OSINT feeds in **Orbis** are strictly for **personal non-commercial exploration, learning, and research**. Bulk scraping, offline tile hoarding, and commercial redistribution are strictly prohibited.

| Source | Purpose | License & Attribution |
| --- | --- | --- |
| **OpenFreeMap / OpenStreetMap** | Dark vector basemap, 3D city buildings, native POIs & multilingual labels | `© OpenStreetMap contributors \| OpenFreeMap` (ODbL) |
| **OSRM Public Demo (`router.project-osrm.org`)** | Point-to-point & day-trip street-network distance/ETA (static OSM road geometry, no live traffic) | OpenStreetMap ODbL (rate-limited, cached, geodesic fallback) |
| **Overpass API (OSM)** | On-demand nearby POI & transit stop lookup (MRT/subway/bus) | OpenStreetMap ODbL (opt-in, debounced, cached) |
| **Esri World Imagery & Wayback** | Real satellite, hybrid basemap & 2014–Latest historical imagery | `Powered by Esri (Esri, Maxar, Earthstar Geographics)` / `Powered by Esri (World Imagery Wayback - YYYY-MM-DD)` |
| **Open-Meteo** | Global current weather & 3-day forecast | `Weather data by Open-Meteo.com (CC BY 4.0)` (2-decimal rounded coords + 10m cache) |
| **Photon / Nominatim (OSM)** | Global geocoding & reverse geocoding | OpenStreetMap ODbL |
| **Google News RSS** | Country & landmark live news headlines | Standard public RSS feed (10m local cache; desktop inline RSS + 1-click official Google News portal fallback on cloud-hosted PWA) |
| **USGS Earthquakes** | Real-time global seismic feed | U.S. Public Domain |
| **TeleGeography Submarine Cable Map** | Global submarine fiber cables & landing points | `© TeleGeography (CC BY-NC-SA 3.0)` (Non-Commercial, 7-day local cache) |
| **OpenSky Network** | Regional live ADS-B flight positions | `Data: OpenSky Network (Non-Commercial)` (opt-in, zoom/area capped, 429 backoff) |
| **Google Maps / Apple Maps / FlightRadar24** | Right-click external browser portal links | Standard `https://` links opened in system browser only (zero `<iframe>`) |
| **Public Live City Webcams** (`youtube-nocookie.com`, `youtube.com`, `earthcam.com`, `skylinewebcams.com`) | Optional Live City Cams overlay (OFF by default) | Official public tourism/landmark streams only; view-only (strictly zero recording, zero frame capture, zero face recognition) with mandatory operator attribution |

---

## License

The **Orbis** source code is licensed under the **[Apache License 2.0](./LICENSE)**. Third-party map tiles, routing, geocoding, weather, and live intelligence data feeds remain subject to their respective upstream terms and non-commercial attribution requirements listed above.
