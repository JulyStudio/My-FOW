# AGENTS.md

This file provides guidance to Codex (Codex.ai/code) when working with code in this repository.

## Project Overview

FOW Map integrates 《世界迷雾》(Fog of World) exploration data with AMap (高德地图) for route planning and blind-spot analysis. Users import their Fog of World archive, then search for routes to find unexplored segments.

## Commands

**Start local server:**
```powershell
.\FOW Map.bat
```
Or directly:
```bash
node server.js
```
Then open `http://127.0.0.1:8787`

**Important:** Do NOT open `index.html` directly via `file://` — the AMap API and resource loading requires a proper HTTP origin.

## Architecture

### Core Modules

- **src/fow.js** — Parses Fog of World `.fowarchive` zip files. Exposes `FOW.FogMapArchive` with `isVisitedLngLat(lng, lat)` for visibility checks and `getVisitedPixels()` for full pixel dumps. Tile filenames use a custom encoding (MASK1/MASK2 character sets).

- **src/app.js** — Application bootstrap and module wiring. Core logic is now split across `src/` modules, including:
  - AMap map initialization and user-provided key loading
  - Fog canvas overlay rendering (DOM canvas, NOT AMap's CanvasLayer/CustomLayer — see Gotchas)
  - Route planning via AMap Web Services (driving/walking/transfer)
  - Route overlap analysis comparing candidates against fog data
  - Export to AMap mobile URI

- **server.js** — Minimal static file server on port 8787 with MIME types and path traversal protection.

- **index.html / styles.css** — Two-column layout: sidebar with fog + route controls, map stage with floating route results panel.

### Fog Rendering Strategy

Uses multi-level mask rendering based on zoom:
- Zoom 1-8: overview chunk mask (128px blocks)
- Zoom 8-12: tile mask
- Zoom 12+: dense block mask (64px blocks)

Fog is a pure DOM canvas on the map's lower container with `pointer-events: none`. Do NOT migrate to AMap's `CanvasLayer` or `CustomLayer` — they cause drag hit-testing issues and zoom lag.

### Route Analysis

Routes are sampled (not pixel-perfect) for overlap calculation. Driving routes use multi-strategy AMap requests with shape-based deduplication. Walking and transfer routes also include overlap analysis.

### Storage

- IndexedDB (`fow-map-storage`) caches the last imported fog archive for session restoration
- No backend — fully client-side

## Gotchas

- **Fog layer must stay DOM canvas** — AMap CanvasLayer/CustomLayer causes drag hit anomalies and zoom delay
- **Route z-index must be explicitly managed** — fog at z=90, polylines at z=260, markers at z=280
- **Coordinate modes** — `gcj02` applies AMap correction, `wgs84` draws raw
- **Cycling mode not reconnected** — driving/walking/transfer only
- **Transit route polyline splitting** — relies on AMap's `direction/transit/integrated`分段 structure

## File Inventory

| File | Purpose |
|------|---------|
| `index.html` | Page structure, two-column layout |
| `styles.css` | UI styling, floating panels, suggestions |
| `src/app.js` | Main application bootstrap and module wiring |
| `src/fow.js` | Fog archive parser |
| `src/fog-overlay.js` | Fog overlay rendering and caching |
| `src/route-planner.js` | Route planning and overlap analysis |
| `src/route-export.js` | Route export and AMap handoff |
| `src/fog-editor.js` | Fog editing interactions |
| `src/fog-storage.js` | Fog archive import, cache, and session restore |
| `src/amap-config.js` | AMap config and script loading |
| `src/render-planning.js` | Render phase and prewarm planning |
| `server.js` | Local static server |
| `FOW Map.bat` | Windows launch script |
