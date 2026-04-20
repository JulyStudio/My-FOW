(function startApplication(global) {
  "use strict";

  var RenderPlanning = global.FOWRenderPlanning || {};
  var EditExportSafety = global.FOWEditExportSafety || {};
  var DEFAULT_AMAP_KEY = "";
  var DEFAULT_AMAP_WEB_SERVICE_KEY = "";
  var AMAP_KEY_STORAGE_KEY = "fow-map.amap-js-key";
  var AMAP_WEB_SERVICE_KEY_STORAGE_KEY = "fow-map.amap-web-service-key";
  var POINT_INDEX_ZOOM = 14;
  var TILE_BLOCK_WIDTH = 128;
  var BLOCK_PIXEL_WIDTH = 64;
  var OVERVIEW_BLOCK_DIVISIONS = 2;
  var TILE_OVERVIEW_WIDTH = TILE_BLOCK_WIDTH * OVERVIEW_BLOCK_DIVISIONS;
  var TILE_MEDIUM_WIDTH = TILE_BLOCK_WIDTH * 8;
  var TILE_DENSE_WIDTH = TILE_BLOCK_WIDTH * BLOCK_PIXEL_WIDTH;
  var TILE_RENDER_LEVELS = {
    1: TILE_OVERVIEW_WIDTH,
    8: TILE_MEDIUM_WIDTH,
    64: TILE_DENSE_WIDTH,
  };
  var TILE_MASK_SIZES = {
    1: 128,
    8: 768,
    64: 2048,
  };
  var OVERVIEW_CHUNK_TILE_SPAN = 8;
  var BLOCK_MASK_SIZE = 256;
  var MAX_TILE_MASK_CACHE = 64;
  var MAX_BLOCK_MASK_CACHE = 256;
  var MAX_PIXEL_BLOCK_CACHE = 256;
  var MAX_RENDER_DEBUG_HISTORY = 48;
  var PREWARM_SLICE_TASK_LIMIT =
    RenderPlanning.DEFAULT_PREWARM_SLICE_TASK_LIMIT || 18;
  var PREWARM_START_DELAY_MS =
    RenderPlanning.DEFAULT_PREWARM_START_DELAY_MS || 80;
  var BLOCK_AGGREGATION_HYSTERESIS =
    RenderPlanning.BLOCK_AGGREGATION_HYSTERESIS || 0.35;
  var RENDER_DEBUG_STORAGE_KEY = "fow-map.debug-render";
  var RENDER_DEBUG_MIN_LOG_INTERVAL = 700;
  var HIGH_ZOOM_MOVEEND_SUPPRESS_MS = 160;
  var HIGH_ZOOM_INTERACTION_FREEZE_START = 18.6;
  var HIGH_ZOOM_SETTLE_HOLD_START = 18.6;
  var HIGH_ZOOM_INTERACTIVE_BLOCK_PREVIEW_START = 17.6;
  var ZOOM_BLEND_STOPS = RenderPlanning.ZOOM_BLEND_STOPS || {
    overviewStart: 8.3,
    overviewEnd: 9.1,
    mediumStart: 10.6,
    mediumEnd: 10.75,
    blockStart: 12.8,
    blockEnd: 12.95,
  };
  var PRECISE_PIXEL_GRID_START_ZOOM =
    RenderPlanning.PRECISE_PIXEL_GRID_START_ZOOM || 18;
  var PREWARM_TILE_LIMIT = 18;
  var PREWARM_BLOCK_LIMIT = 220;
  var MAX_DRIVING_CANDIDATES = 5;
  var DRIVING_ROUTE_SAMPLE_COUNT = 10;
  var DRIVING_ROUTE_SIGNATURE_SAMPLE_COUNT = 24;
  var DRIVING_ROUTE_SIGNATURE_DISTANCE_BUCKET = 20;
  var DRIVING_ROUTE_SIGNATURE_COORD_PRECISION = 10000;
  var DRIVING_ROUTE_MAX_AVG_DEVIATION = 180;
  var DRIVING_ROUTE_MAX_POINT_DEVIATION = 420;
  var DRIVING_ROUTE_MAX_DISTANCE_DELTA_RATIO = 0.22;
  var AMAP_URI_MAX_VIA_POINTS = 1;
  var ROUTE_EXPORT_MIDDLE_GUARD_RATIO = 0.2;
  var ROUTE_EXPORT_MIN_UNEXPLORED_VIA_DISTANCE = 400;
  var ROUTE_EXPORT_MIN_DETOUR_VIA_DISTANCE = 500;
  var ROUTE_EXPORT_LINE_DETOUR_RATIO = 0.06;
  var FOG_OVERLAY_Z_INDEX = 90;
  var ROUTE_HIGHLIGHT_Z_INDEX = 92;
  var ROUTE_POLYLINE_Z_INDEX = 260;
  var UNEXPLORED_ROUTE_Z_INDEX = 265;
  var ROUTE_MARKER_Z_INDEX = 280;
  var EXPLORED_OVERLAY_RED = 224;
  var EXPLORED_OVERLAY_GREEN = 62;
  var EXPLORED_OVERLAY_BLUE = 62;
  var FOG_ARCHIVE_DB_NAME = "fow-map-storage";
  var FOG_ARCHIVE_DB_VERSION = 1;
  var FOG_ARCHIVE_STORE_NAME = "app-state";
  var FOG_ARCHIVE_STORE_KEY = "latest-fog-archive";

  var modifiedTileEntries = new Map();

  var state = {
    map: null,
    fogArchive: null,
    fogOverlay: null,
    fogVisible: true,
    routeMode: "driving",
    startMarker: null,
    endMarker: null,
    routePoints: {
      start: null,
      end: null,
    },
    routePolylines: [],
    unexploredPolylines: [],
    routeCandidates: [],
    selectedRouteIndex: 0,
    suggestionTimers: {},
    suggestionTokens: {
      start: 0,
      end: 0,
    },
    // Edit tool state
    editMode: false,
    editTool: "brush",
    editBrushSize: 1,
    editToolActive: false,
    editLineStart: null,
    activeStroke: null,
    editExport: createInitialEditExportState(),
    currentWorkspace: "fog",
    controlPanelOpen: false,
    resultsPanelOpen: false,
    isCompactLayout: false,
  };

  // Edit tool constants
  var BFS_CHUNK_SIZE = 5000;
  var BFS_TOTAL_CAP = 500000;
  var MAX_UNDO_STACK = 20;
  var EDIT_PREVIEW_Z_INDEX = 95;
  var EDIT_CAPTURE_Z_INDEX = 300;

  var refs = {
    fogFileInput: document.getElementById("fog-file-input"),
    fogOpacity: document.getElementById("fog-opacity"),
    fogRenderMode: document.getElementById("fog-render-mode"),
    fogCoordinateMode: document.getElementById("fog-coordinate-mode"),
    amapJsKeyInput: document.getElementById("amap-js-key-input"),
    amapWebServiceKeyInput: document.getElementById("amap-web-service-key-input"),
    saveAmapConfigBtn: document.getElementById("save-amap-config-btn"),
    clearAmapConfigBtn: document.getElementById("clear-amap-config-btn"),
    amapConfigSummary: document.getElementById("amap-config-summary"),
    toggleFogBtn: document.getElementById("toggle-fog-btn"),
    fitFogBtn: document.getElementById("fit-fog-btn"),
    fogSummary: document.getElementById("fog-summary"),
    routeMode: document.getElementById("route-mode"),
    startSearch: document.getElementById("start-search"),
    endSearch: document.getElementById("end-search"),
    searchStartBtn: document.getElementById("search-start-btn"),
    searchEndBtn: document.getElementById("search-end-btn"),
    startSuggestions: document.getElementById("start-suggestions"),
    endSuggestions: document.getElementById("end-suggestions"),
    searchRouteBtn: document.getElementById("search-route-btn"),
    clearRouteBtn: document.getElementById("clear-route-btn"),
    routeSummary: document.getElementById("route-summary"),
    routeOverlapPanel: document.getElementById("route-overlap-panel"),
    routePanel: document.getElementById("route-panel"),
    editorPanel: document.getElementById("editor-panel"),
    undoBtn: document.getElementById("undo-btn"),
    redoBtn: document.getElementById("redo-btn"),
    exportEditBtn: document.getElementById("export-edit-btn"),
    toggleEditBtn: document.getElementById("toggle-edit-btn"),
    sessionStatusChip: document.getElementById("session-status-chip"),
    routeStatusChip: document.getElementById("route-status-chip"),
    editStatusChip: document.getElementById("edit-status-chip"),
    controlPanel: document.getElementById("control-panel"),
    resultsPanel: document.getElementById("results-panel"),
    toggleControlPanelBtn: document.getElementById("toggle-control-panel-btn"),
    toggleResultsPanelBtn: document.getElementById("toggle-results-panel-btn"),
    mapEditDock: document.getElementById("map-edit-dock"),
    mapToggleEditBtn: document.getElementById("map-toggle-edit-btn"),
    mapUndoBtn: document.getElementById("map-undo-btn"),
    mapRedoBtn: document.getElementById("map-redo-btn"),
    mapExportEditBtn: document.getElementById("map-export-edit-btn"),
    mapToolIndicator: document.getElementById("map-tool-indicator"),
    mapBrushIndicator: document.getElementById("map-brush-indicator"),
  };

  refs.toolButtons = Array.prototype.slice.call(
    document.querySelectorAll(".tool-btn[data-tool]")
  );
  refs.sizeButtons = Array.prototype.slice.call(
    document.querySelectorAll(".size-btn[data-size]")
  );
  refs.coordinateModeButtons = Array.prototype.slice.call(
    document.querySelectorAll(".coordinate-mode-btn[data-coordinate-mode]")
  );
  refs.workspaceTabs = Array.prototype.slice.call(
    document.querySelectorAll(".workspace-tab[data-workspace]")
  );
  refs.workspacePanels = Array.prototype.slice.call(
    document.querySelectorAll(".workspace-panel[data-workspace-panel]")
  );

  var shellApi =
    global.FOWUiShell && typeof global.FOWUiShell.create === "function"
      ? global.FOWUiShell.create({
          state: state,
          refs: refs,
          deps: {
            hasRouteResults: hasRouteResults,
            updateTopStatusChips: updateTopStatusChips,
            isCompactViewport: isCompactViewport,
          },
        })
      : null;

  var amapConfigApi =
    global.FOWAmapConfig && typeof global.FOWAmapConfig.create === "function"
      ? global.FOWAmapConfig.create({
          refs: refs,
          state: state,
          storageKeys: {
            js: AMAP_KEY_STORAGE_KEY,
            web: AMAP_WEB_SERVICE_KEY_STORAGE_KEY,
          },
          defaultKeys: {
            js: DEFAULT_AMAP_KEY,
            web: DEFAULT_AMAP_WEB_SERVICE_KEY,
          },
          logStatus: logStatus,
          requestShellState: requestShellState,
        })
      : null;
  var fogOverlayApi =
    global.FOWFogOverlay && typeof global.FOWFogOverlay.create === "function"
      ? global.FOWFogOverlay.create({
          state: state,
          refs: refs,
          modifiedTileEntries: modifiedTileEntries,
          constants: {
            tileBlockWidth: TILE_BLOCK_WIDTH,
            blockPixelWidth: BLOCK_PIXEL_WIDTH,
            overviewBlockDivisions: OVERVIEW_BLOCK_DIVISIONS,
            tileRenderLevels: TILE_RENDER_LEVELS,
            tileMaskSizes: TILE_MASK_SIZES,
            overviewChunkTileSpan: OVERVIEW_CHUNK_TILE_SPAN,
            blockMaskSize: BLOCK_MASK_SIZE,
            maxTileMaskCache: MAX_TILE_MASK_CACHE,
            maxBlockMaskCache: MAX_BLOCK_MASK_CACHE,
            maxPixelBlockCache: MAX_PIXEL_BLOCK_CACHE,
            prewarmTileLimit: PREWARM_TILE_LIMIT,
            prewarmBlockLimit: PREWARM_BLOCK_LIMIT,
            prewarmSliceTaskLimit: PREWARM_SLICE_TASK_LIMIT,
            prewarmStartDelayMs: PREWARM_START_DELAY_MS,
            blockAggregationHysteresis: BLOCK_AGGREGATION_HYSTERESIS,
            zoomBlendStops: ZOOM_BLEND_STOPS,
            precisePixelGridStartZoom: PRECISE_PIXEL_GRID_START_ZOOM,
            fogOverlayZIndex: FOG_OVERLAY_Z_INDEX,
            routeHighlightZIndex: ROUTE_HIGHLIGHT_Z_INDEX,
            editPreviewZIndex: EDIT_PREVIEW_Z_INDEX,
            highZoomMoveendSuppressMs: HIGH_ZOOM_MOVEEND_SUPPRESS_MS,
            exploredOverlayRed: EXPLORED_OVERLAY_RED,
            exploredOverlayGreen: EXPLORED_OVERLAY_GREEN,
            exploredOverlayBlue: EXPLORED_OVERLAY_BLUE,
          },
          deps: {
            wgs84ToGcj02: wgs84ToGcj02,
            getCanvas2DContext: getCanvas2DContext,
            getRenderStabilityFocusRange: getRenderStabilityFocusRange,
            describePrewarmBudget: describePrewarmBudget,
            formatDebugPassLabel: formatDebugPassLabel,
            getRenderPhaseLabel: getRenderPhaseLabel,
            noteSpanCount: noteSpanCount,
            noteCacheStat: noteCacheStat,
            createRenderDebugStats: createRenderDebugStats,
            publishPrewarmDebugSnapshot: publishPrewarmDebugSnapshot,
            publishRenderDebugSnapshot: publishRenderDebugSnapshot,
            isHighZoomSettleHoldActive: isHighZoomSettleHoldActive,
            shouldUseInteractiveDenseBlockPreview: shouldUseInteractiveDenseBlockPreview,
            shouldFreezeFogDuringZoomInteraction: shouldFreezeFogDuringZoomInteraction,
            setFogSummary: setFogSummary,
            formatFogArchiveSummary: formatFogArchiveSummary,
            resetEditExportState: resetEditExportState,
            refreshEditExportState: refreshEditExportState,
            updateUndoRedoButtons: updateUndoRedoButtons,
            requestShellState: requestShellState,
            updateTopStatusChips: updateTopStatusChips,
            updateMapEditDock: updateMapEditDock,
            attachEditInteractionHandlers: attachEditInteractionHandlers,
            updateEditOverlayInteractivity: updateEditOverlayInteractivity,
            logStatus: logStatus,
            normalizeLngLat: normalizeLngLat,
          },
        })
      : null;
  var routePlannerApi =
    global.FOWRoutePlanner && typeof global.FOWRoutePlanner.create === "function"
      ? global.FOWRoutePlanner.create({
          state: state,
          refs: refs,
          constants: {
            maxDrivingCandidates: MAX_DRIVING_CANDIDATES,
            drivingRouteSampleCount: DRIVING_ROUTE_SAMPLE_COUNT,
            drivingRouteSignatureSampleCount: DRIVING_ROUTE_SIGNATURE_SAMPLE_COUNT,
            drivingRouteSignatureDistanceBucket: DRIVING_ROUTE_SIGNATURE_DISTANCE_BUCKET,
            drivingRouteSignatureCoordPrecision: DRIVING_ROUTE_SIGNATURE_COORD_PRECISION,
            drivingRouteMaxAvgDeviation: DRIVING_ROUTE_MAX_AVG_DEVIATION,
            drivingRouteMaxPointDeviation: DRIVING_ROUTE_MAX_POINT_DEVIATION,
            drivingRouteMaxDistanceDeltaRatio: DRIVING_ROUTE_MAX_DISTANCE_DELTA_RATIO,
            routeMarkerZIndex: ROUTE_MARKER_Z_INDEX,
            routePolylineZIndex: ROUTE_POLYLINE_Z_INDEX,
            unexploredRouteZIndex: UNEXPLORED_ROUTE_Z_INDEX,
          },
          deps: {
            logStatus: logStatus,
            ensureAmapWebServiceKeyConfigured: ensureAmapWebServiceKeyConfigured,
            normalizeLngLat: normalizeLngLat,
            setRouteSummary: setRouteSummary,
            setRouteOverlapPlaceholder: setRouteOverlapPlaceholder,
            getCurrentRouteMode: getCurrentRouteMode,
            getRouteModeLabel: getRouteModeLabel,
            getRouteModeTone: getRouteModeTone,
            createRouteTag: createRouteTag,
            requestShellState: requestShellState,
            renderRouteExportSection: renderRouteExportSection,
            setResultsPanelOpen: setResultsPanelOpen,
            getRouteBaseColor: getRouteBaseColor,
            renderRouteHighlightOverlay: renderRouteHighlightOverlay,
            updateTopStatusChips: updateTopStatusChips,
            gcj02ToWgs84: gcj02ToWgs84,
          },
        })
      : null;
  var routeExportApi =
    global.FOWRouteExport && typeof global.FOWRouteExport.create === "function"
      ? global.FOWRouteExport.create({
          state: state,
          refs: refs,
          constants: {
            maxViaPoints: AMAP_URI_MAX_VIA_POINTS,
            middleGuardRatio: ROUTE_EXPORT_MIDDLE_GUARD_RATIO,
            minUnexploredViaDistance: ROUTE_EXPORT_MIN_UNEXPLORED_VIA_DISTANCE,
            minDetourViaDistance: ROUTE_EXPORT_MIN_DETOUR_VIA_DISTANCE,
            lineDetourRatio: ROUTE_EXPORT_LINE_DETOUR_RATIO,
          },
          deps: {
            logStatus: logStatus,
            getPathTotalDistance: getPathTotalDistance,
            getPathMidpoint: getPathMidpoint,
            haversineDistance: haversineDistance,
            getPathSamplePoints: getPathSamplePoints,
            getPointToSegmentDistanceMeters: getPointToSegmentDistanceMeters,
            formatAmapUriCoordinate: formatAmapUriCoordinate,
            writeRouteCandidateToFog: writeRouteCandidateToFog,
            gcj2wgs: gcj2wgs,
            kmlEsc: kmlEsc,
            formatDuration: formatDuration,
          },
        })
      : null;
  var fogEditorApi =
    global.FOWFogEditor && typeof global.FOWFogEditor.create === "function"
      ? global.FOWFogEditor.create({
          state: state,
          refs: refs,
          deps: {
            syncModifiedTileEntries: syncModifiedTileEntries,
            getTouchedTileKeys: getTouchedTileKeys,
            refreshEditExportState: refreshEditExportState,
            createEmptyEditExportSummary: createEmptyEditExportSummary,
            updateExportButtonState: updateExportButtonState,
            updateMapEditDock: updateMapEditDock,
            requestShellState: requestShellState,
            cancelPendingBFS: cancelPendingBFS,
            clearPreviewCanvas: clearPreviewCanvas,
            updateEditOverlayInteractivity: updateEditOverlayInteractivity,
            scheduleOverlayPrewarm: scheduleOverlayPrewarm,
            updateTopStatusChips: updateTopStatusChips,
            restoreLineStartPreview: restoreLineStartPreview,
            drawLinePreview: drawLinePreview,
            applyLineStroke: applyLineStroke,
            drawEditPreview: drawEditPreview,
            startStroke: startStroke,
            endStroke: endStroke,
            addStrokePixels: addStrokePixels,
            screenToLngLat: screenToLngLat,
            shouldUsePrecisePixelPreview: shouldUsePrecisePixelPreview,
            snapScreenPointToRenderedFogPixel: snapScreenPointToRenderedFogPixel,
            mapLngLatToFogWgs84: mapLngLatToFogWgs84,
            lngLatToGlobalPixel: lngLatToGlobalPixel,
            logStatus: logStatus,
            exportFogEdits: exportFogEdits,
            updateEditToolButtons: updateEditToolButtons,
            updateBrushSizeButtons: updateBrushSizeButtons,
          },
        })
      : null;
  var fogStorageApi =
    global.FOWFogStorage && typeof global.FOWFogStorage.create === "function"
      ? global.FOWFogStorage.create({
          refs: refs,
          constants: {
            dbName: FOG_ARCHIVE_DB_NAME,
            dbVersion: FOG_ARCHIVE_DB_VERSION,
            storeName: FOG_ARCHIVE_STORE_NAME,
            storeKey: FOG_ARCHIVE_STORE_KEY,
          },
          deps: {
            confirmDiscardPendingEdits: confirmDiscardPendingEdits,
            setFogSummary: setFogSummary,
            logStatus: logStatus,
            applyFogArchive: applyFogArchive,
          },
        })
      : null;

  if (refs.toggleEditBtn) {
    refs.toggleEditBtn.disabled = true;
  }
  if (refs.exportEditBtn) {
    refs.exportEditBtn.disabled = true;
  }
  if (refs.mapToggleEditBtn) {
    refs.mapToggleEditBtn.disabled = true;
  }
  if (refs.mapUndoBtn) {
    refs.mapUndoBtn.disabled = true;
  }
  if (refs.mapRedoBtn) {
    refs.mapRedoBtn.disabled = true;
  }
  if (refs.mapExportEditBtn) {
    refs.mapExportEditBtn.disabled = true;
  }
  refs.toolButtons.forEach(function eachToolButton(button) {
    button.disabled = true;
  });
  refs.sizeButtons.forEach(function eachSizeButton(button) {
    button.disabled = true;
  });

  function createEmptyEditExportSummary() {
    if (typeof EditExportSafety.createEmptySummary === "function") {
      return EditExportSafety.createEmptySummary();
    }
    return {
      hasChanges: false,
      modifiedTileCount: 0,
      newTileCount: 0,
      changedBlockCount: 0,
      changedPixelCount: 0,
      tileRange: null,
      fingerprint: "empty",
    };
  }

  function createInitialEditExportState() {
    var summary = createEmptyEditExportSummary();
    return {
      currentSummary: summary,
      currentFingerprint: summary.fingerprint,
      lastExportFingerprint: null,
      lastExportAt: null,
      hasPendingUnexportedChanges: false,
    };
  }

  function summarizeArchiveChanges(archive) {
    if (!archive) {
      return createEmptyEditExportSummary();
    }
    if (typeof EditExportSafety.summarizeArchiveChanges === "function") {
      return EditExportSafety.summarizeArchiveChanges(archive);
    }
    var fallback = createEmptyEditExportSummary();
    fallback.hasChanges =
      typeof archive.hasModifiedTiles === "function" && archive.hasModifiedTiles();
    fallback.modifiedTileCount =
      archive.modifiedTiles && typeof archive.modifiedTiles.size === "number"
        ? archive.modifiedTiles.size
        : 0;
    fallback.fingerprint = fallback.hasChanges
      ? "fallback-" + fallback.modifiedTileCount
      : "empty";
    return fallback;
  }

  function summarizeChangedPixels(pixelChanges) {
    if (typeof EditExportSafety.summarizeChangedPixels === "function") {
      return EditExportSafety.summarizeChangedPixels(pixelChanges);
    }
    var fallback = createEmptyEditExportSummary();
    if (Array.isArray(pixelChanges) && pixelChanges.length > 0) {
      fallback.hasChanges = true;
      fallback.changedPixelCount = pixelChanges.length;
      fallback.fingerprint = "fallback-pixels-" + pixelChanges.length;
    }
    return fallback;
  }

  function isCompactViewport() {
    if (global.matchMedia && typeof global.matchMedia === "function") {
      return global.matchMedia("(max-width: 1100px)").matches;
    }
    return global.innerWidth <= 1100;
  }

  function updateChip(element, text, tone) {
    if (!element) {
      return;
    }
    element.textContent = text;
    ["neutral", "active", "success", "warning", "danger"].forEach(function eachTone(name) {
      element.classList.toggle(name, name === tone);
    });
  }

  function updateTopStatusChips() {
    var sessionLabel = "未导入迷雾";
    var sessionTone = "neutral";
    if (state.fogArchive) {
      sessionLabel =
        "已载入 " +
        (Number(state.fogArchive.tileCount) || 0) +
        " 个 tile";
      sessionTone = "success";
    }
    updateChip(refs.sessionStatusChip, sessionLabel, sessionTone);

    var routeLabel = "待规划路线";
    var routeTone = "neutral";
    if (state.routeCandidates && state.routeCandidates.length > 0) {
      routeLabel =
        getRouteModeLabel(state.routeMode || getCurrentRouteMode()) +
        " " +
        state.routeCandidates.length +
        " 条候选";
      routeTone = "active";
    } else if (state.routePoints.start && state.routePoints.end) {
      routeLabel = "起终点已就绪";
      routeTone = "success";
    }
    updateChip(refs.routeStatusChip, routeLabel, routeTone);

    var editSummary =
      state.editExport && state.editExport.currentSummary
        ? state.editExport.currentSummary
        : createEmptyEditExportSummary();
    var editLabel = state.editMode ? "编辑模式已开启" : "无待导出修改";
    var editTone = state.editMode ? "active" : "neutral";
    if (state.editExport && state.editExport.hasPendingUnexportedChanges && editSummary.hasChanges) {
      editLabel = "待导出 " + editSummary.modifiedTileCount + " 个 tile";
      editTone = "warning";
    } else if (editSummary.hasChanges) {
      editLabel = "修改已导出";
      editTone = "success";
    }
    updateChip(refs.editStatusChip, editLabel, editTone);
  }

  function getEditToolLabel(tool) {
    if (tool === "eraser") {
      return "橡皮擦";
    }
    if (tool === "line") {
      return "连线";
    }
    return "笔刷";
  }

  function updateMapEditDock() {
    if (!refs.mapEditDock) {
      return;
    }
    var hasArchive = !!state.fogArchive;
    var hasPendingEdits =
      !!(
        state.editExport &&
        state.editExport.hasPendingUnexportedChanges &&
        state.editExport.currentSummary &&
        state.editExport.currentSummary.hasChanges
      );
    var shouldShowDock = false;
    refs.mapEditDock.classList.toggle("is-visible", shouldShowDock);
    refs.mapEditDock.classList.toggle("is-editing", state.editMode);
    refs.mapEditDock.classList.toggle("has-pending", hasPendingEdits && !state.editMode);

    if (refs.mapToolIndicator) {
      refs.mapToolIndicator.textContent =
        state.editTool === "line" && state.editLineStart
          ? "连线起点已定"
          : getEditToolLabel(state.editTool);
    }
    if (refs.mapBrushIndicator) {
      refs.mapBrushIndicator.textContent = String(state.editBrushSize) + "x" + String(state.editBrushSize);
    }
    if (refs.mapToggleEditBtn) {
      refs.mapToggleEditBtn.disabled = !hasArchive;
      refs.mapToggleEditBtn.textContent = state.editMode ? "关闭编辑(E)" : "启用编辑(E)";
      refs.mapToggleEditBtn.classList.toggle("edit-active", state.editMode);
    }
  }

  function hasRouteResults() {
    return !!(state.routeCandidates && state.routeCandidates.length > 0);
  }

  function syncWorkspaceUi() {
    if (shellApi) {
      shellApi.syncWorkspaceUi();
    }
  }

  function syncShellPanels() {
    if (shellApi) {
      shellApi.syncShellPanels();
    }
  }

  function requestShellState(intent, payload) {
    if (!shellApi) {
      return;
    }
    shellApi.request(intent, payload);
  }

  function setWorkspace(workspace) {
    if (shellApi) {
      shellApi.setWorkspace(workspace);
    }
  }

  function setControlPanelOpen(open) {
    if (shellApi) {
      shellApi.setControlPanelOpen(open);
    }
  }

  function setResultsPanelOpen(open) {
    if (shellApi) {
      shellApi.setResultsPanelOpen(open);
    }
  }

  function syncResponsiveLayout(force) {
    if (shellApi) {
      shellApi.syncResponsiveLayout(force);
    }
  }

  function getEditExportSummaryFingerprint(summary) {
    return summary && summary.fingerprint ? summary.fingerprint : "empty";
  }

  function resetEditExportState() {
    state.editExport = createInitialEditExportState();
  }

  function formatTileRangeLabel(tileRange) {
    if (!tileRange) {
      return "未定位到 tile 范围";
    }
    if (
      tileRange.minX === tileRange.maxX &&
      tileRange.minY === tileRange.maxY
    ) {
      return "tile " + tileRange.minX + ":" + tileRange.minY;
    }
    return (
      "tile X " +
      tileRange.minX +
      " - " +
      tileRange.maxX +
      " / Y " +
      tileRange.minY +
      " - " +
      tileRange.maxY
    );
  }

  function formatEditExportSummary(summary) {
    if (!summary || !summary.hasChanges) {
      return "当前没有可导出的修改。";
    }
    var parts = [
      "涉及 " + summary.modifiedTileCount + " 个 tile",
      "变更 " + summary.changedBlockCount + " 个 block",
      "像素变化 " + summary.changedPixelCount + " 个",
      "覆盖范围 " + formatTileRangeLabel(summary.tileRange),
    ];
    if (summary.newTileCount > 0) {
      parts.splice(1, 0, "新建 tile " + summary.newTileCount + " 个");
    }
    return parts.join("，");
  }

  function refreshEditExportState() {
    var summary = summarizeArchiveChanges(state.fogArchive);
    state.editExport.currentSummary = summary;
    state.editExport.currentFingerprint = getEditExportSummaryFingerprint(summary);
    state.editExport.hasPendingUnexportedChanges =
      summary.hasChanges &&
      state.editExport.currentFingerprint !== state.editExport.lastExportFingerprint;
    updateTopStatusChips();
    return summary;
  }

  function markCurrentEditExportStateAsExported() {
    var summary = refreshEditExportState();
    state.editExport.lastExportFingerprint = getEditExportSummaryFingerprint(summary);
    state.editExport.lastExportAt = Date.now();
    state.editExport.hasPendingUnexportedChanges = false;
    return summary;
  }

  function updateExportButtonState(summary) {
    if (!refs.exportEditBtn) {
      return;
    }
    var activeSummary = summary || createEmptyEditExportSummary();
    refs.exportEditBtn.textContent = activeSummary.hasChanges
      ? "导出修改 (" + activeSummary.modifiedTileCount + ")"
      : "导出修改";
    refs.exportEditBtn.title = activeSummary.hasChanges
      ? formatEditExportSummary(activeSummary) +
        (state.editExport.hasPendingUnexportedChanges
          ? "。当前存在未导出的会话修改。"
          : "。当前修改已导出。")
      : "当前没有可导出的修改。";
  }

  function confirmWithMessage(message) {
    if (typeof global.confirm !== "function") {
      return true;
    }
    return global.confirm(message);
  }

  function confirmDiscardPendingEdits(actionLabel) {
    if (
      !state.editExport ||
      !state.editExport.hasPendingUnexportedChanges ||
      !state.editExport.currentSummary ||
      !state.editExport.currentSummary.hasChanges
    ) {
      return true;
    }
    return confirmWithMessage(
      [
        "当前有未导出的迷雾修改。",
        formatEditExportSummary(state.editExport.currentSummary) + "。",
        "继续" + actionLabel + "会丢失这些会话内修改。",
      ].join("\n")
    );
  }

  function buildExportConfirmMessage(summary, entryCount) {
    return [
      "准备导出当前迷雾修改。",
      formatEditExportSummary(summary) + "。",
      "本次会生成 " + entryCount + " 个碎片文件并打成 zip。",
      "如果浏览器目录里已有同名下载，系统可能会自动追加 (1)、(2) 之类后缀。",
    ].join("\n");
  }

  function buildRouteWriteConfirmMessage(candidate, summary) {
    var title = candidate && candidate.title ? candidate.title : "当前候选路线";
    var brushSize = getCandidateRouteBrushSize();
    return [
      "准备把路线写入当前迷雾会话。",
      "路线：" + title,
      "当前画笔：" + brushSize + "x" + brushSize,
      formatEditExportSummary(summary) + "。",
      "写入存档只会修改当前页面内存中的迷雾数据，仍需点击“导出修改”才能拿到可覆盖的碎片。",
    ].join("\n");
  }

  function getUrlSearchFlag(name) {
    try {
      if (
        !global.URLSearchParams ||
        !global.location ||
        typeof global.location.search !== "string"
      ) {
        return null;
      }
      return new global.URLSearchParams(global.location.search).get(name);
    } catch (_error) {
      return null;
    }
  }

  function getStoredFlag(name) {
    try {
      return global.localStorage ? global.localStorage.getItem(name) : null;
    } catch (_error) {
      return null;
    }
  }

  function isRenderDebugEnabled() {
    var queryFlag = getUrlSearchFlag("fogDebug");
    if (queryFlag === "1" || queryFlag === "true") {
      return true;
    }
    if (queryFlag === "0" || queryFlag === "false") {
      return false;
    }
    return getStoredFlag(RENDER_DEBUG_STORAGE_KEY) === "1";
  }

  function updateGlobalRenderDebugExports() {
    if (!global) {
      return;
    }
    global.__fowMapSetRenderDebug = function setRenderDebug(enabled) {
      try {
        if (global.localStorage) {
          global.localStorage.setItem(
            RENDER_DEBUG_STORAGE_KEY,
            enabled ? "1" : "0"
          );
        }
      } catch (_error) {
        // ignore storage-denied cases
      }
      return enabled ? "1" : "0";
    };
    global.__fowMapExplainRenderState = function explainRenderState() {
      return buildCurrentRenderDiagnostic();
    };
    global.__fowMapRenderFocusRanges = RenderPlanning.getRenderStabilityFocusRanges
      ? RenderPlanning.getRenderStabilityFocusRanges()
      : [];
  }

  function formatDebugPassLabel(pass) {
    return (
      String(pass.detailLevel) +
      "/" +
      (pass.renderKind || "tile") +
      "@" +
      Number(pass.alpha || 0).toFixed(2)
    );
  }

  function createRenderDebugStats(overlay, zoom, interactionMode, reason) {
    return {
      reason: reason || "",
      zoom: Number(zoom || 0),
      interactionMode: interactionMode || null,
      phaseLabel: null,
      focusRangeKey: null,
      focusRisk: null,
      startedAt:
        global.performance && typeof global.performance.now === "function"
          ? global.performance.now()
          : Date.now(),
      visibleTileCount: 0,
      modifiedTileCount: 0,
      tileDrawCount: 0,
      blockDrawCount: 0,
      tileMaskHits: 0,
      tileMaskMisses: 0,
      mipBlockHits: 0,
      mipBlockMisses: 0,
      spanCounts: {},
      passLabels: [],
      blockAggregationSpan: null,
      blockLogicalPixelSize: null,
      prewarmSummary: overlay && overlay.lastPrewarmSummary ? overlay.lastPrewarmSummary : null,
    };
  }

  function getRenderStabilityFocusRange(zoom, interactionMode) {
    if (RenderPlanning.findRenderStabilityFocusRange) {
      return RenderPlanning.findRenderStabilityFocusRange(zoom, interactionMode);
    }
    return {
      key: getRenderPhaseLabel(zoom, interactionMode),
      minZoom: null,
      maxZoom: null,
      expectedBehavior: null,
      risk: null,
    };
  }

  function describePrewarmBudget(passes, aggregation) {
    if (RenderPlanning.describePrewarmPlan) {
      return RenderPlanning.describePrewarmPlan(passes, aggregation);
    }
    return {
      hasBlockPass: hasBlockRenderPass(passes || []),
      tileLimit: getPrewarmTileLimitForPasses(passes || []),
      blockLimit: getPrewarmBlockLimitForAggregation(aggregation || null),
      sliceLimit: getPrewarmSliceLimitForAggregation(aggregation || null),
      startDelayMs: getPrewarmStartDelayForPasses(passes || []),
      blockAggregationSpan:
        aggregation && typeof aggregation.span === "number"
          ? aggregation.span
          : null,
      usePrecisePixelGrid: !!(
        aggregation && aggregation.usePrecisePixelGrid
      ),
    };
  }

  function buildCurrentRenderDiagnostic() {
    if (!state.map) {
      return null;
    }
    var zoom = Number(state.map.getZoom());
    var interactionMode =
      state.fogOverlay && state.fogOverlay.interactionMode
        ? state.fogOverlay.interactionMode
        : null;
    var logicalPixelSize =
      state.fogOverlay &&
      Number.isFinite(state.fogOverlay.lastBlockLogicalPixelSize) &&
      state.fogOverlay.lastBlockLogicalPixelSize > 0
        ? state.fogOverlay.lastBlockLogicalPixelSize
        : null;

    var diagnostic = RenderPlanning.describeRenderState
      ? RenderPlanning.describeRenderState(zoom, interactionMode, logicalPixelSize)
      : {
          zoom: zoom,
          interactionMode: interactionMode,
          phaseLabel: getRenderPhaseLabel(zoom, interactionMode),
          focusRange: getRenderStabilityFocusRange(zoom, interactionMode),
          passes:
            interactionMode === "zoom"
              ? getInteractiveRenderPasses(zoom)
              : getRenderPasses(zoom),
          hasBlockPass: hasBlockRenderPass(
            interactionMode === "zoom"
              ? getInteractiveRenderPasses(zoom)
              : getRenderPasses(zoom)
          ),
          aggregation: logicalPixelSize === null
            ? null
            : {
                span: resolveStableBlockSpan(null, logicalPixelSize),
                logicalPixelSize: logicalPixelSize,
                usePrecisePixelGrid:
                  zoom >= PRECISE_PIXEL_GRID_START_ZOOM &&
                  interactionMode !== "zoom",
              },
          prewarm: null,
        };

    diagnostic.fogVisible = state.fogVisible;
    diagnostic.renderMode = refs.fogRenderMode ? refs.fogRenderMode.value : null;
    diagnostic.coordinateMode = refs.fogCoordinateMode ? refs.fogCoordinateMode.value : null;
    diagnostic.lastRenderStats =
      state.fogOverlay && state.fogOverlay.lastRenderDebugStats
        ? state.fogOverlay.lastRenderDebugStats
        : null;
    diagnostic.lastPrewarmSummary =
      state.fogOverlay && state.fogOverlay.lastPrewarmSummary
        ? state.fogOverlay.lastPrewarmSummary
        : null;
    diagnostic.highZoomSettleHoldActive = !!(
      state.fogOverlay &&
      state.fogOverlay.blockSettleUntil &&
      Date.now() < state.fogOverlay.blockSettleUntil
    );
    return diagnostic;
  }

  function isHighZoomSettleHoldActive(overlay, zoom) {
    return !!(
      overlay &&
      !overlay.interactionMode &&
      Number(zoom) >= HIGH_ZOOM_SETTLE_HOLD_START &&
      overlay.blockSettleUntil &&
      Date.now() < overlay.blockSettleUntil
    );
  }

  function shouldUseInteractiveDenseBlockPreview(overlay, zoom, visibleTileCount) {
    return !!(
      overlay &&
      overlay.interactionMode === "zoom" &&
      Number(zoom) >= HIGH_ZOOM_INTERACTIVE_BLOCK_PREVIEW_START &&
      visibleTileCount > 0 &&
      visibleTileCount <= 1
    );
  }

  function shouldFreezeFogDuringZoomInteraction(overlay, zoom) {
    return !!(
      overlay &&
      overlay.interactionMode === "zoom" &&
      Number(zoom) >= HIGH_ZOOM_INTERACTION_FREEZE_START
    );
  }

  function getRenderPhaseLabel(zoom, interactionMode) {
    if (RenderPlanning.getRenderPhaseLabel) {
      return RenderPlanning.getRenderPhaseLabel(zoom, interactionMode);
    }
    if (interactionMode === "zoom") {
      if (zoom <= 8.5) {
        return "interactive-overview-tile";
      }
      if (zoom <= ZOOM_BLEND_STOPS.mediumEnd) {
        return "interactive-medium-tile";
      }
      return "interactive-dense-tile";
    }

    if (zoom < ZOOM_BLEND_STOPS.overviewStart) {
      return "overview-only";
    }
    if (zoom < ZOOM_BLEND_STOPS.overviewEnd) {
      return "overview-medium-blend";
    }
    if (zoom < ZOOM_BLEND_STOPS.mediumStart) {
      return "medium-only";
    }
    if (zoom < ZOOM_BLEND_STOPS.mediumEnd) {
      return "medium-dense-blend";
    }
    if (zoom < ZOOM_BLEND_STOPS.blockStart) {
      return "dense-tile";
    }
    if (zoom < ZOOM_BLEND_STOPS.blockEnd) {
      return "tile-block-blend";
    }
    return "dense-block";
  }

  function pushRenderDebugHistory(stats) {
    global.__fowMapRenderHistory = global.__fowMapRenderHistory || [];
    global.__fowMapRenderHistory.push({
      timestamp: Date.now(),
      phaseLabel: stats.phaseLabel,
      reason: stats.reason,
      zoom: stats.zoom,
      interactionMode: stats.interactionMode,
      focusRangeKey: stats.focusRangeKey,
      durationMs: stats.durationMs,
      visibleTileCount: stats.visibleTileCount,
      tileDrawCount: stats.tileDrawCount,
      blockDrawCount: stats.blockDrawCount,
      tileMaskHits: stats.tileMaskHits,
      tileMaskMisses: stats.tileMaskMisses,
      mipBlockHits: stats.mipBlockHits,
      mipBlockMisses: stats.mipBlockMisses,
      blockAggregationSpan: stats.blockAggregationSpan,
      blockLogicalPixelSize: stats.blockLogicalPixelSize,
      passLabels: stats.passLabels.slice(),
      spanCounts: Object.assign({}, stats.spanCounts),
      prewarmSummary: stats.prewarmSummary,
    });
    while (global.__fowMapRenderHistory.length > MAX_RENDER_DEBUG_HISTORY) {
      global.__fowMapRenderHistory.shift();
    }
  }

  function noteSpanCount(stats, span) {
    if (!stats) {
      return;
    }
    var key = String(span);
    stats.spanCounts[key] = (stats.spanCounts[key] || 0) + 1;
  }

  function noteCacheStat(stats, bucket, wasHit) {
    if (!stats) {
      return;
    }
    var key = bucket + (wasHit ? "Hits" : "Misses");
    stats[key] = (stats[key] || 0) + 1;
  }

  function publishRenderDebugSnapshot(overlay, stats) {
    if (!stats) {
      return;
    }

    stats.durationMs =
      (
        (global.performance && typeof global.performance.now === "function"
          ? global.performance.now()
          : Date.now()) - stats.startedAt
      );
    overlay.lastRenderDebugStats = stats;
    pushRenderDebugHistory(stats);
    global.__fowMapRenderStats = {
      render: stats,
      prewarm: overlay.lastPrewarmSummary || null,
    };

    if (!isRenderDebugEnabled()) {
      return;
    }

    var now =
      global.performance && typeof global.performance.now === "function"
        ? global.performance.now()
        : Date.now();
    if (
      overlay.lastRenderDebugLogAt &&
      now - overlay.lastRenderDebugLogAt < RENDER_DEBUG_MIN_LOG_INTERVAL
    ) {
      return;
    }
    overlay.lastRenderDebugLogAt = now;

    if (global.console && typeof global.console.log === "function") {
      global.console.log(
        "[FOW render]",
        {
          reason: stats.reason,
          zoom: Number(stats.zoom.toFixed(2)),
          interactionMode: stats.interactionMode,
          phaseLabel: stats.phaseLabel,
          focusRangeKey: stats.focusRangeKey,
          focusRisk: stats.focusRisk,
          durationMs: Number(stats.durationMs.toFixed(1)),
          visibleTileCount: stats.visibleTileCount,
          modifiedTileCount: stats.modifiedTileCount,
          tileDrawCount: stats.tileDrawCount,
          blockDrawCount: stats.blockDrawCount,
          tileMaskHits: stats.tileMaskHits,
          tileMaskMisses: stats.tileMaskMisses,
          mipBlockHits: stats.mipBlockHits,
          mipBlockMisses: stats.mipBlockMisses,
          blockAggregationSpan: stats.blockAggregationSpan,
          blockLogicalPixelSize:
            stats.blockLogicalPixelSize === null
              ? null
              : Number(stats.blockLogicalPixelSize.toFixed(2)),
          passes: stats.passLabels,
          spanCounts: stats.spanCounts,
          prewarmSummary: stats.prewarmSummary,
        }
      );
    }
  }

  function publishPrewarmDebugSnapshot(overlay) {
    global.__fowMapRenderStats = global.__fowMapRenderStats || {};
    global.__fowMapRenderStats.render =
      overlay && overlay.lastRenderDebugStats ? overlay.lastRenderDebugStats : null;
    global.__fowMapRenderStats.prewarm =
      overlay && overlay.lastPrewarmSummary ? overlay.lastPrewarmSummary : null;
  }

  updateGlobalRenderDebugExports();

  function logStatus(message, type) {
    if (type === "error") {
      if (global.console && typeof global.console.error === "function") {
        global.console.error(message);
      }
      return;
    }
    if (global.console && typeof global.console.log === "function") {
      global.console.log(message);
    }
  }

  function setRouteSummary(message, muted) {
    refs.routeSummary.textContent = message;
    refs.routeSummary.classList.toggle("muted", Boolean(muted));
    updateTopStatusChips();
  }

  function setFogSummary(message, muted) {
    refs.fogSummary.textContent = message;
    refs.fogSummary.classList.toggle("muted", Boolean(muted));
    updateTopStatusChips();
  }

  function closeFileProtocolModal() {
    if (!state.fileProtocolModal || !state.fileProtocolModal.root) {
      return;
    }
    state.fileProtocolModal.root.hidden = true;
    state.fileProtocolModal.root.setAttribute("aria-hidden", "true");
    document.body.classList.remove("route-qr-modal-open");
  }

  function ensureFileProtocolModal() {
    if (state.fileProtocolModal && state.fileProtocolModal.root && state.fileProtocolModal.root.isConnected) {
      return state.fileProtocolModal;
    }

    var root = document.createElement("div");
    root.className = "route-qr-modal";
    root.hidden = true;
    root.setAttribute("aria-hidden", "true");

    var backdrop = document.createElement("div");
    backdrop.className = "route-qr-modal-backdrop";
    root.appendChild(backdrop);

    var dialog = document.createElement("section");
    dialog.className = "route-qr-dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-label", "请改用本地 HTTP 服务");

    var head = document.createElement("div");
    head.className = "route-qr-dialog-head";

    var titleGroup = document.createElement("div");
    titleGroup.className = "route-qr-dialog-title-group";

    var title = document.createElement("h3");
    title.className = "route-qr-dialog-title";
    title.textContent = "请不要直接打开 index.html";
    titleGroup.appendChild(title);

    var subtitle = document.createElement("p");
    subtitle.className = "route-qr-dialog-subtitle";
    subtitle.textContent =
      "当前是 file:// 模式，浏览器通常会拦截地图资源、地点搜索和路线请求。";
    titleGroup.appendChild(subtitle);

    var closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "ghost route-qr-close";
    closeButton.textContent = "关闭";
    closeButton.addEventListener("click", closeFileProtocolModal);

    head.appendChild(titleGroup);
    head.appendChild(closeButton);
    dialog.appendChild(head);

    var meta = document.createElement("div");
    meta.className = "route-qr-meta";
    meta.textContent = "请先启动本地 HTTP 服务，再访问 http://127.0.0.1:8787 。";
    dialog.appendChild(meta);

    var hint = document.createElement("div");
    hint.className = "route-export-note route-qr-hint";
    hint.textContent = "Windows 可双击 FOW Map.bat；Windows 和 macOS 都可在项目目录运行 node server.js。";
    dialog.appendChild(hint);

    var actions = document.createElement("div");
    actions.className = "route-qr-actions";

    var confirmButton = document.createElement("button");
    confirmButton.type = "button";
    confirmButton.className = "secondary route-export-copy";
    confirmButton.textContent = "知道了";
    confirmButton.addEventListener("click", closeFileProtocolModal);
    actions.appendChild(confirmButton);

    dialog.appendChild(actions);
    root.appendChild(dialog);

    root.addEventListener("click", function onRootClick(event) {
      if (event.target === root || event.target === backdrop) {
        closeFileProtocolModal();
      }
    });

    if (!state.fileProtocolModalKeybound) {
      document.addEventListener("keydown", function onFileProtocolModalKeydown(event) {
        if (event.key === "Escape" && state.fileProtocolModal && state.fileProtocolModal.root) {
          if (!state.fileProtocolModal.root.hidden) {
            closeFileProtocolModal();
          }
        }
      });
      state.fileProtocolModalKeybound = true;
    }

    document.body.appendChild(root);
    state.fileProtocolModal = {
      root: root,
      dialog: dialog,
    };
    return state.fileProtocolModal;
  }

  function showFileProtocolModal() {
    var modal = ensureFileProtocolModal();
    modal.root.hidden = false;
    modal.root.setAttribute("aria-hidden", "false");
    document.body.classList.add("route-qr-modal-open");
  }

  function hasFiniteFogBounds(bounds) {
    return !!(
      bounds &&
      Number.isFinite(bounds.west) &&
      Number.isFinite(bounds.south) &&
      Number.isFinite(bounds.east) &&
      Number.isFinite(bounds.north)
    );
  }

  function formatFogBounds(bounds) {
    if (!hasFiniteFogBounds(bounds)) {
      return "";
    }
    return (
      "[" +
      bounds.west.toFixed(4) +
      ", " +
      bounds.south.toFixed(4) +
      "] - [" +
      bounds.east.toFixed(4) +
      ", " +
      bounds.north.toFixed(4) +
      "]"
    );
  }

  function formatFogArchiveSummary(archive) {
    if (!archive || !hasFiniteFogBounds(archive.bounds)) {
      return "未识别到有效的世界迷雾存档。";
    }

    var stats = archive.stats || {};
    var totalFiles = Number.isFinite(stats.totalFiles) ? stats.totalFiles : 0;
    var loadedFiles = Number.isFinite(stats.loadedFiles) ? stats.loadedFiles : 0;
    var message =
      [
        "源文件 " + totalFiles + " 个",
        "成功载入 " + loadedFiles + " 个",
        "范围约为 " + formatFogBounds(archive.bounds),
      ].join("，") + "。";

    return message;
  }

  function setRouteOverlapPlaceholder(message, muted) {
    refs.routeOverlapPanel.textContent = message;
    refs.routeOverlapPanel.classList.toggle("muted", Boolean(muted));
  }

  function getRouteModeLabel(mode) {
    if (mode === "walking") {
      return "步行";
    }
    if (mode === "transfer") {
      return "公共交通";
    }
    return "驾车";
  }

  function getRouteModeTone(mode) {
    if (mode === "walking") {
      return "walking";
    }
    if (mode === "transfer") {
      return "transfer";
    }
    return "driving";
  }

  function createRouteTag(label, tone) {
    var tag = document.createElement("span");
    tag.className = "route-tag" + (tone ? " " + tone : "");
    tag.textContent = label;
    return tag;
  }

  function getCurrentRouteMode() {
    return refs.routeMode && refs.routeMode.value ? refs.routeMode.value : state.routeMode;
  }

  function getRouteDetailMetaParts(candidate) {
    var parts = [formatMeters(candidate.distance), formatDuration(candidate.duration)].filter(Boolean);

    if (candidate && candidate.mode === "driving") {
      parts.push(
        candidate.tolls ? "收费约 ¥" + candidate.tolls.toFixed(0) : "收费较少"
      );
      if (Number.isFinite(candidate.trafficLights)) {
        parts.push("红绿灯 " + candidate.trafficLights + " 个");
      }
    } else if (candidate && candidate.mode === "transfer" && candidate.strategyText) {
      parts.push(candidate.strategyText);
    }

    return parts;
  }

  function resetSavedCredentials() {
    return amapConfigApi.resetSavedCredentials();
  }

  function getStoredAmapConfig() {
    return amapConfigApi.getStoredAmapConfig();
  }

  function hasConfiguredAmapJsKey() {
    return amapConfigApi.hasConfiguredAmapJsKey();
  }

  function hasConfiguredAmapWebServiceKey() {
    return amapConfigApi.hasConfiguredAmapWebServiceKey();
  }

  function hasConfiguredAmapKeys() {
    return amapConfigApi.hasConfiguredAmapKeys();
  }

  function getEffectiveAmapJsKey() {
    return amapConfigApi.getEffectiveAmapJsKey();
  }

  function getEffectiveAmapWebServiceKey() {
    return amapConfigApi.getEffectiveAmapWebServiceKey();
  }

  function syncAmapConfigUi() {
    return amapConfigApi.syncAmapConfigUi();
  }

  function saveAmapConfig() {
    return amapConfigApi.saveAmapConfig();
  }

  function clearAmapConfig() {
    return amapConfigApi.clearAmapConfig();
  }

  function ensureAmapJsKeyConfigured() {
    return amapConfigApi.ensureAmapJsKeyConfigured();
  }

  function ensureAmapWebServiceKeyConfigured() {
    return amapConfigApi.ensureAmapWebServiceKeyConfigured();
  }

  function getCanvas2DContext(canvas, options) {
    return canvas.getContext("2d", options || undefined);
  }

  function loadAmapScript() {
    return amapConfigApi.loadAmapScript();
  }

  function outOfChina(lng, lat) {
    return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
  }

  function transformLat(x, y) {
    var ret =
      -100 +
      2 * x +
      3 * y +
      0.2 * y * y +
      0.1 * x * y +
      0.2 * Math.sqrt(Math.abs(x));
    ret +=
      ((20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2) /
      3;
    ret +=
      ((20 * Math.sin(y * Math.PI) + 40 * Math.sin((y / 3) * Math.PI)) * 2) /
      3;
    ret +=
      ((160 * Math.sin((y / 12) * Math.PI) +
        320 * Math.sin((y * Math.PI) / 30)) *
        2) /
      3;
    return ret;
  }

  function transformLng(x, y) {
    var ret =
      300 +
      x +
      2 * y +
      0.1 * x * x +
      0.1 * x * y +
      0.1 * Math.sqrt(Math.abs(x));
    ret +=
      ((20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2) /
      3;
    ret +=
      ((20 * Math.sin(x * Math.PI) + 40 * Math.sin((x / 3) * Math.PI)) * 2) /
      3;
    ret +=
      ((150 * Math.sin((x / 12) * Math.PI) +
        300 * Math.sin((x / 30) * Math.PI)) *
        2) /
      3;
    return ret;
  }

  function gcj02ToWgs84(lng, lat) {
    if (outOfChina(lng, lat)) {
      return [lng, lat];
    }

    var a = 6378245.0;
    var ee = 0.00669342162296594323;
    var dLat = transformLat(lng - 105.0, lat - 35.0);
    var dLng = transformLng(lng - 105.0, lat - 35.0);
    var radLat = (lat / 180.0) * Math.PI;
    var magic = Math.sin(radLat);
    magic = 1 - ee * magic * magic;
    var sqrtMagic = Math.sqrt(magic);
    dLat =
      (dLat * 180.0) /
      (((a * (1 - ee)) / (magic * sqrtMagic)) * Math.PI);
    dLng =
      (dLng * 180.0) /
      ((a / sqrtMagic) * Math.cos(radLat) * Math.PI);

    var mgLat = lat + dLat;
    var mgLng = lng + dLng;
    return [lng * 2 - mgLng, lat * 2 - mgLat];
  }

  function wgs84ToGcj02(lng, lat) {
    if (outOfChina(lng, lat)) {
      return [lng, lat];
    }

    var a = 6378245.0;
    var ee = 0.00669342162296594323;
    var dLat = transformLat(lng - 105.0, lat - 35.0);
    var dLng = transformLng(lng - 105.0, lat - 35.0);
    var radLat = (lat / 180.0) * Math.PI;
    var magic = Math.sin(radLat);
    magic = 1 - ee * magic * magic;
    var sqrtMagic = Math.sqrt(magic);
    dLat =
      (dLat * 180.0) /
      (((a * (1 - ee)) / (magic * sqrtMagic)) * Math.PI);
    dLng =
      (dLng * 180.0) /
      ((a / sqrtMagic) * Math.cos(radLat) * Math.PI);
    return [lng + dLng, lat + dLat];
  }

  function lngLatToTileKey(lng, lat, zoom) {
    var n = Math.pow(2, zoom);
    var limitedLat = Math.max(-85.0511287798066, Math.min(85.0511287798066, lat));
    var latRad = (limitedLat * Math.PI) / 180;
    var tileX = Math.floor(((lng + 180) / 360) * n);
    var tileY = Math.floor(
      ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
    );
    return tileX + ":" + tileY;
  }

  function projectLngLatToWorldPixel(lng, lat, zoom) {
    var limitedLat = Math.max(-85.0511287798066, Math.min(85.0511287798066, lat));
    var scale = 256 * Math.pow(2, zoom);
    var sinLat = Math.sin((limitedLat * Math.PI) / 180);
    return {
      x: ((lng + 180) / 360) * scale,
      y:
        (0.5 -
          Math.log((1 + sinLat) / Math.max(1e-12, 1 - sinLat)) / (4 * Math.PI)) *
        scale,
    };
  }

  function createViewportProjector(map, width, height) {
    var zoom = map.getZoom();
    var center = map.getCenter();
    var centerLng = typeof center.getLng === "function" ? center.getLng() : center.lng;
    var centerLat = typeof center.getLat === "function" ? center.getLat() : center.lat;
    var centerWorld = projectLngLatToWorldPixel(centerLng, centerLat, zoom);

    return function projectToScreen(lng, lat) {
      var world = projectLngLatToWorldPixel(lng, lat, zoom);
      return {
        x: world.x - centerWorld.x + width / 2,
        y: world.y - centerWorld.y + height / 2,
      };
    };
  }

  function nextFrame() {
    return fogOverlayApi.nextFrame.apply(null, arguments);
  }

  function scheduleIdleTask() {
    return fogOverlayApi.scheduleIdleTask.apply(null, arguments);
  }

  function cancelIdleTask() {
    return fogOverlayApi.cancelIdleTask.apply(null, arguments);
  }

  function transformBoundsToGcj02() {
    return fogOverlayApi.transformBoundsToGcj02.apply(null, arguments);
  }

  function iterateVisitedPixelsInBlock() {
    return fogOverlayApi.iterateVisitedPixelsInBlock.apply(null, arguments);
  }

  function buildOverviewTileBuffer() {
    return fogOverlayApi.buildOverviewTileBuffer.apply(null, arguments);
  }

  function buildMediumTileBuffer() {
    return fogOverlayApi.buildMediumTileBuffer.apply(null, arguments);
  }

  function buildDenseTileBuffer() {
    return fogOverlayApi.buildDenseTileBuffer.apply(null, arguments);
  }

  function forEachTileBlock() {
    return fogOverlayApi.forEachTileBlock.apply(null, arguments);
  }

  function getTileBoundsByMode() {
    return fogOverlayApi.getTileBoundsByMode.apply(null, arguments);
  }

  function createRenderTileEntry() {
    return fogOverlayApi.createRenderTileEntry.apply(null, arguments);
  }

  function syncModifiedTileEntries() {
    return fogOverlayApi.syncModifiedTileEntries.apply(null, arguments);
  }

  function cloneBlock() {
    return fogOverlayApi.cloneBlock.apply(null, arguments);
  }

  function cloneTile() {
    return fogOverlayApi.cloneTile.apply(null, arguments);
  }

  function rebuildTileBuffers() {
    return fogOverlayApi.rebuildTileBuffers.apply(null, arguments);
  }

  function evictTileEntryFromRenderCache() {
    return fogOverlayApi.evictTileEntryFromRenderCache.apply(null, arguments);
  }

  function replaceTileEntryInRenderCache() {
    return fogOverlayApi.replaceTileEntryInRenderCache.apply(null, arguments);
  }

  function restoreBaseTileEntryInRenderCache() {
    return fogOverlayApi.restoreBaseTileEntryInRenderCache.apply(null, arguments);
  }

  function clearTileMaskCachesForEntry() {
    return fogOverlayApi.clearTileMaskCachesForEntry.apply(null, arguments);
  }

  function registerModifiedTileEntry() {
    return fogOverlayApi.registerModifiedTileEntry.apply(null, arguments);
  }

  function buildTileRenderEntry() {
    return fogOverlayApi.buildTileRenderEntry.apply(null, arguments);
  }

  function getTileGridBounds() {
    return fogOverlayApi.getTileGridBounds.apply(null, arguments);
  }

  function prepareArchiveTileRenderCache() {
    return fogOverlayApi.prepareArchiveTileRenderCache.apply(null, arguments);
  }

  function getArchiveRenderCache() {
    return fogOverlayApi.getArchiveRenderCache.apply(null, arguments);
  }

  function getMapBoundsObject() {
    return fogOverlayApi.getMapBoundsObject.apply(null, arguments);
  }

  function boundsIntersect() {
    return fogOverlayApi.boundsIntersect.apply(null, arguments);
  }

  function getVisibleTileEntries() {
    return fogOverlayApi.getVisibleTileEntries.apply(null, arguments);
  }

  function getDetailLevel() {
    return fogOverlayApi.getDetailLevel.apply(null, arguments);
  }

  function smoothStep() {
    return fogOverlayApi.smoothStep.apply(null, arguments);
  }

  function getRenderPasses() {
    return fogOverlayApi.getRenderPasses.apply(null, arguments);
  }

  function getInteractiveRenderPasses() {
    return fogOverlayApi.getInteractiveRenderPasses.apply(null, arguments);
  }

  function hasBlockRenderPass() {
    return fogOverlayApi.hasBlockRenderPass.apply(null, arguments);
  }

  function getPrewarmTileLimitForPasses() {
    return fogOverlayApi.getPrewarmTileLimitForPasses.apply(null, arguments);
  }

  function getPrewarmBlockLimitForAggregation() {
    return fogOverlayApi.getPrewarmBlockLimitForAggregation.apply(null, arguments);
  }

  function getPrewarmSliceLimitForAggregation() {
    return fogOverlayApi.getPrewarmSliceLimitForAggregation.apply(null, arguments);
  }

  function getPrewarmStartDelayForPasses() {
    return fogOverlayApi.getPrewarmStartDelayForPasses.apply(null, arguments);
  }

  function buildArchiveOverviewMask() {
    return fogOverlayApi.buildArchiveOverviewMask.apply(null, arguments);
  }

  function getTileMaskCache() {
    return fogOverlayApi.getTileMaskCache.apply(null, arguments);
  }

  function getBlockMaskCache() {
    return fogOverlayApi.getBlockMaskCache.apply(null, arguments);
  }

  function getPixelBlockCache() {
    return fogOverlayApi.getPixelBlockCache.apply(null, arguments);
  }

  function hasVisitedPixelsInBlockCell() {
    return fogOverlayApi.hasVisitedPixelsInBlockCell.apply(null, arguments);
  }

  function getMipBlockFillInset() {
    return fogOverlayApi.getMipBlockFillInset.apply(null, arguments);
  }

  function buildMipBlockCanvas() {
    return fogOverlayApi.buildMipBlockCanvas.apply(null, arguments);
  }

  function touchLruCache() {
    return fogOverlayApi.touchLruCache.apply(null, arguments);
  }

  function getMaskBrush() {
    return fogOverlayApi.getMaskBrush.apply(null, arguments);
  }

  function stampMaskAlpha() {
    return fogOverlayApi.stampMaskAlpha.apply(null, arguments);
  }

  function buildTileMaskCanvas() {
    return fogOverlayApi.buildTileMaskCanvas.apply(null, arguments);
  }

  function buildBlockMaskCanvas() {
    return fogOverlayApi.buildBlockMaskCanvas.apply(null, arguments);
  }

  function buildPixelBlockCanvas(blockEntry) {
    return buildMipBlockCanvas(blockEntry, 1, true);
  }

  function getOrCreateTileMask() {
    return fogOverlayApi.getOrCreateTileMask.apply(null, arguments);
  }

  function getOrCreateBlockMask() {
    return fogOverlayApi.getOrCreateBlockMask.apply(null, arguments);
  }

  function getOrCreatePixelBlock() {
    return fogOverlayApi.getOrCreatePixelBlock.apply(null, arguments);
  }

  function getOrCreateMipBlock() {
    return fogOverlayApi.getOrCreateMipBlock.apply(null, arguments);
  }

  function getBlockAggregationSpanForLogicalPixelSize() {
    return fogOverlayApi.getBlockAggregationSpanForLogicalPixelSize.apply(null, arguments);
  }

  function getBlockAggregationSpan() {
    return fogOverlayApi.getBlockAggregationSpan.apply(null, arguments);
  }

  function shouldPromoteBlockSpan() {
    return fogOverlayApi.shouldPromoteBlockSpan.apply(null, arguments);
  }

  function shouldDemoteBlockSpan() {
    return fogOverlayApi.shouldDemoteBlockSpan.apply(null, arguments);
  }

  function getFinerBlockSpan() {
    return fogOverlayApi.getFinerBlockSpan.apply(null, arguments);
  }

  function getCoarserBlockSpan() {
    return fogOverlayApi.getCoarserBlockSpan.apply(null, arguments);
  }

  function getVisibleTileForBlockAggregation() {
    return fogOverlayApi.getVisibleTileForBlockAggregation.apply(null, arguments);
  }

  function resolveOverlayBlockAggregation() {
    return fogOverlayApi.resolveOverlayBlockAggregation.apply(null, arguments);
  }

  function shouldUsePrecisePixelGrid() {
    return fogOverlayApi.shouldUsePrecisePixelGrid.apply(null, arguments);
  }

  function shouldUsePrecisePixelPreview() {
    return fogOverlayApi.shouldUsePrecisePixelPreview.apply(null, arguments);
  }

  function getMapBoundsForArchive() {
    return fogOverlayApi.getMapBoundsForArchive.apply(null, arguments);
  }

  function getPointSize() {
    return fogOverlayApi.getPointSize.apply(null, arguments);
  }

  function getRouteBaseColor() {
    return fogOverlayApi.getRouteBaseColor.apply(null, arguments);
  }

  function getRouteHighlightColor() {
    return fogOverlayApi.getRouteHighlightColor.apply(null, arguments);
  }

  function getPointSprite() {
    return fogOverlayApi.getPointSprite.apply(null, arguments);
  }

  function projectLngLatToScreen() {
    return fogOverlayApi.projectLngLatToScreen.apply(null, arguments);
  }

  function getTileScreenRect() {
    return fogOverlayApi.getTileScreenRect.apply(null, arguments);
  }

  function renderOverviewMask() {
    return fogOverlayApi.renderOverviewMask.apply(null, arguments);
  }

  function renderDenseBlocks() {
    return fogOverlayApi.renderDenseBlocks.apply(null, arguments);
  }

  function buildPrewarmPlanForOverlay() {
    return fogOverlayApi.buildPrewarmPlanForOverlay.apply(null, arguments);
  }

  function scheduleOverlayPrewarm() {
    return fogOverlayApi.scheduleOverlayPrewarm.apply(null, arguments);
  }

  function cancelOverlayPrewarm() {
    return fogOverlayApi.cancelOverlayPrewarm.apply(null, arguments);
  }

  function renderMaskPass() {
    return fogOverlayApi.renderMaskPass.apply(null, arguments);
  }

  function createTileFogOverlay() {
    return fogOverlayApi.createTileFogOverlay.apply(null, arguments);
  }

  function refreshFogOverlay() {
    return fogOverlayApi.refreshFogOverlay.apply(null, arguments);
  }

  function applyFogArchive() {
    return fogOverlayApi.applyFogArchive.apply(null, arguments);
  }

  function fitMapToFog() {
    return fogOverlayApi.fitMapToFog.apply(null, arguments);
  }

  function clearPlannerResults() {
    return routePlannerApi.clearPlannerResults.apply(null, arguments);
  }

  function normalizeLngLat(point) {
    if (!point) {
      return null;
    }
    if (Array.isArray(point) && point.length >= 2) {
      return [Number(point[0]), Number(point[1])];
    }
    if (typeof point.getLng === "function" && typeof point.getLat === "function") {
      return [point.getLng(), point.getLat()];
    }
    if (typeof point.lng === "number" && typeof point.lat === "number") {
      return [point.lng, point.lat];
    }
    return null;
  }

  function collectPathArrays() {
    return routePlannerApi.collectPathArrays.apply(null, arguments);
  }

  function haversineDistance() {
    return routePlannerApi.haversineDistance.apply(null, arguments);
  }

  function interpolatePoint() {
    return routePlannerApi.interpolatePoint.apply(null, arguments);
  }

  function estimateExploredRatio() {
    return routePlannerApi.estimateExploredRatio.apply(null, arguments);
  }

  function analyzeRouteCoverage() {
    return routePlannerApi.analyzeRouteCoverage.apply(null, arguments);
  }

  function formatMeters() {
    return routePlannerApi.formatMeters.apply(null, arguments);
  }

  function formatDuration(seconds) {
    if (!Number.isFinite(seconds)) {
      return "";
    }
    var minutes = Math.round(seconds / 60);
    if (minutes < 60) {
      return minutes + " 分钟";
    }
    var hours = Math.floor(minutes / 60);
    var restMinutes = minutes % 60;
    return hours + " 小时" + (restMinutes ? " " + restMinutes + " 分钟" : "");
  }

  function firstDefinedNumber() {
    return routePlannerApi.firstDefinedNumber.apply(null, arguments);
  }

  function enrichRouteCandidatesWithCoverage() {
    return routePlannerApi.enrichRouteCandidatesWithCoverage.apply(null, arguments);
  }

  function extractRouteCandidates() {
    return routePlannerApi.extractRouteCandidates.apply(null, arguments);
  }

  function dedupeGenericRouteCandidates() {
    return routePlannerApi.dedupeGenericRouteCandidates.apply(null, arguments);
  }

  function reverseGeocodePoint() {
    return routePlannerApi.reverseGeocodePoint.apply(null, arguments);
  }

  function buildWalkingRouteCandidates() {
    return routePlannerApi.buildWalkingRouteCandidates.apply(null, arguments);
  }

  function buildTransitRouteCandidates() {
    return routePlannerApi.buildTransitRouteCandidates.apply(null, arguments);
  }

  function fetchWalkingRouteCandidates() {
    return routePlannerApi.fetchWalkingRouteCandidates.apply(null, arguments);
  }

  function fetchTransitRouteCandidates() {
    return routePlannerApi.fetchTransitRouteCandidates.apply(null, arguments);
  }

  function parsePolylineString() {
    return routePlannerApi.parsePolylineString.apply(null, arguments);
  }

  function getPathTotalDistance() {
    return routePlannerApi.getPathTotalDistance.apply(null, arguments);
  }

  function getPathMidpoint() {
    return routePlannerApi.getPathMidpoint.apply(null, arguments);
  }

  function projectLngLatToMeters() {
    return routePlannerApi.projectLngLatToMeters.apply(null, arguments);
  }

  function getPointToSegmentDistanceMeters() {
    return routePlannerApi.getPointToSegmentDistanceMeters.apply(null, arguments);
  }

  function formatAmapUriCoordinate() {
    return routePlannerApi.formatAmapUriCoordinate.apply(null, arguments);
  }

  function buildAmapRouteExport(candidate) {
    return routeExportApi.buildAmapRouteExport(candidate);
  }

  function showAmapConfigModal() {
    return amapConfigApi.showAmapConfigModal();
  }

  function renderRouteExportSection(candidate) {
    return routeExportApi.renderRouteExportSection(candidate);
  }

  function getPathSamplePoints() {
    return routePlannerApi.getPathSamplePoints.apply(null, arguments);
  }

  function buildDrivingRouteShape() {
    return routePlannerApi.buildDrivingRouteShape.apply(null, arguments);
  }

  function areDrivingRouteShapesSimilar() {
    return routePlannerApi.areDrivingRouteShapesSimilar.apply(null, arguments);
  }

  function mergeDrivingCandidateMetadata() {
    return routePlannerApi.mergeDrivingCandidateMetadata.apply(null, arguments);
  }

  function haveSharedDrivingStrategy() {
    return routePlannerApi.haveSharedDrivingStrategy.apply(null, arguments);
  }

  function shouldMergeDrivingCandidate() {
    return routePlannerApi.shouldMergeDrivingCandidate.apply(null, arguments);
  }

  function getDrivingCandidateStrategyText() {
    return routePlannerApi.getDrivingCandidateStrategyText.apply(null, arguments);
  }

  function pickDrivingCandidatesForDisplay() {
    return routePlannerApi.pickDrivingCandidatesForDisplay.apply(null, arguments);
  }

  function fetchDrivingRouteCandidates() {
    return routePlannerApi.fetchDrivingRouteCandidates.apply(null, arguments);
  }

  function renderRoutePanelContent(candidate) {
    return routePlannerApi.renderRoutePanelContent(candidate);
  }

  function selectRouteCandidate(index, fitView) {
    return routePlannerApi.selectRouteCandidate(index, fitView);
  }

  function renderRouteCandidateAnalysis(mode, candidates) {
    return routePlannerApi.renderRouteCandidateAnalysis(mode, candidates);
  }

  function updateMarker() {
    return routePlannerApi.updateMarker.apply(null, arguments);
  }

  function setRoutePointState() {
    return routePlannerApi.setRoutePointState.apply(null, arguments);
  }

  function getRoutePointState() {
    return routePlannerApi.getRoutePointState.apply(null, arguments);
  }

  function clearSuggestions() {
    return routePlannerApi.clearSuggestions.apply(null, arguments);
  }

  function normalizePoiList() {
    return routePlannerApi.normalizePoiList.apply(null, arguments);
  }

  function renderSuggestions() {
    return routePlannerApi.renderSuggestions.apply(null, arguments);
  }

  function applyPoiSelection() {
    return routePlannerApi.applyPoiSelection.apply(null, arguments);
  }

  function fetchJson() {
    return routePlannerApi.fetchJson.apply(null, arguments);
  }

  function fetchInputTips() {
    return routePlannerApi.fetchInputTips.apply(null, arguments);
  }

  function geocodeKeyword() {
    return routePlannerApi.geocodeKeyword.apply(null, arguments);
  }

  function searchPlaceKeyword() {
    return routePlannerApi.searchPlaceKeyword.apply(null, arguments);
  }

  function scheduleSuggestionSearch() {
    return routePlannerApi.scheduleSuggestionSearch.apply(null, arguments);
  }

  function resolveRoutePoint() {
    return routePlannerApi.resolveRoutePoint.apply(null, arguments);
  }

  function searchRoute() {
    return routePlannerApi.searchRoute.apply(null, arguments);
  }

  async function importFogArchive(files) {
    return fogStorageApi.importFogArchive(files);
  }
  async function restorePersistedFogArchive() {
    return fogStorageApi.restorePersistedFogArchive();
  }
  async function initializeMap() {
    var AMap = await loadAmapScript();
    if (!state.map) {
      state.map = new AMap.Map("map", {
        zoom: 12,
        center: [116.397428, 39.90923],
        viewMode: "2D",
      });
      state.map.addControl(new AMap.Scale());
      state.map.addControl(new AMap.ToolBar());
      state.map.on("click", function onMapSurfaceClick() {
        if (!state.isCompactLayout && state.resultsPanelOpen && !hasRouteResults()) {
          setResultsPanelOpen(false);
        }
      });
    }
    refs.searchRouteBtn.disabled = false;
    refs.clearRouteBtn.disabled = false;
    refs.searchStartBtn.disabled = false;
    refs.searchEndBtn.disabled = false;
    if (global.location && global.location.protocol === "file:") {
      setRouteSummary("\u5f53\u524d\u662f file:// \u6a21\u5f0f\u3002\u8bf7\u5148\u8fd0\u884c FOW Map.bat \u6216 node server.js\uff0c\u518d\u8bbf\u95ee http://127.0.0.1:8787 \u3002", false);
    } else {
      setRouteSummary("\u5730\u56fe\u5df2\u81ea\u52a8\u52a0\u8f7d\u5b8c\u6210\uff0c\u53ef\u4ee5\u5f00\u59cb\u9a7e\u8f66\u8def\u7ebf\u89c4\u5212\u3002", true);
    }
    logStatus("\u9ad8\u5fb7\u5730\u56fe\u5df2\u81ea\u52a8\u52a0\u8f7d\u5b8c\u6210\u3002");
    if (state.fogArchive) {
      refreshFogOverlay();
      fitMapToFog();
    }
    // Bind edit tool events after map is ready
    bindEditToolEvents();
  }

  // ─── Edit Tool Functions ──────────────────────────────────────────────────────

  function getEditBitForTool(tool) {
    return tool === "eraser" ? 0 : 1;
  }

  function getEditPreviewColor(tool) {
    return getEditBitForTool(tool) === 0
      ? "rgba(210, 70, 55, 0.22)"
      : "rgba(22, 140, 103, 0.22)";
  }

  function getEditPreviewStroke(tool) {
    return getEditBitForTool(tool) === 0
      ? "rgba(190, 53, 39, 0.85)"
      : "rgba(20, 111, 82, 0.9)";
  }

  function getEditPreviewRadius() {
    return Math.max(6, Math.round(Number(state.editBrushSize || 1) * 1.5));
  }

  function updateEditToolButtons() {
    refs.toolButtons.forEach(function eachToolButton(button) {
      button.classList.toggle("active", button.getAttribute("data-tool") === state.editTool);
    });
    updateMapEditDock();
  }

  function updateBrushSizeButtons() {
    refs.sizeButtons.forEach(function eachSizeButton(button) {
      button.classList.toggle(
        "active",
        Number(button.getAttribute("data-size")) === Number(state.editBrushSize)
      );
    });
    updateMapEditDock();
  }

  function updateCoordinateModeButtons() {
    var currentMode = refs.fogCoordinateMode ? refs.fogCoordinateMode.value : "gcj02";
    refs.coordinateModeButtons.forEach(function eachModeButton(button) {
      button.classList.toggle(
        "active",
        button.getAttribute("data-coordinate-mode") === currentMode
      );
    });
  }

  function getEditInteractionCanvas() {
    return state.fogOverlay && state.fogOverlay.previewCanvas
      ? state.fogOverlay.previewCanvas
      : null;
  }

  function updateEditOverlayInteractivity() {
    var canvas = getEditInteractionCanvas();
    if (!canvas) {
      return;
    }
    canvas.style.pointerEvents = state.editMode && state.fogVisible ? "auto" : "none";
    canvas.style.touchAction = state.editMode ? "none" : "auto";
    canvas.style.cursor = state.editMode ? "crosshair" : "default";
    canvas.style.zIndex = String(state.editMode ? EDIT_CAPTURE_Z_INDEX : EDIT_PREVIEW_Z_INDEX);
  }

  function getWorldPixelScale() {
    return 512 * global.FOW.TILE_WIDTH * global.FOW.BITMAP_WIDTH;
  }

  function normalizeGlobalPixel(globalX, globalY) {
    var worldPixelScale = getWorldPixelScale();
    return {
      x: ((globalX % worldPixelScale) + worldPixelScale) % worldPixelScale,
      y: Math.max(0, Math.min(worldPixelScale - 1, globalY)),
    };
  }

  function lngLatToGlobalPixel(lng, lat) {
    var tileXY = global.FOW.lngLatToTileXY(lng, lat);
    var TW = global.FOW.TILE_WIDTH;
    var BW = global.FOW.BITMAP_WIDTH;
    return normalizeGlobalPixel(
      Math.floor(tileXY[0] * TW * BW),
      Math.floor(tileXY[1] * TW * BW)
    );
  }

  function globalPixelToTileBlockPixel(globalX, globalY) {
    var normalized = normalizeGlobalPixel(globalX, globalY);
    var TW = global.FOW.TILE_WIDTH;
    var BW = global.FOW.BITMAP_WIDTH;
    var tilePixelSize = TW * BW;
    var tileX = Math.floor(normalized.x / tilePixelSize);
    var tileY = Math.floor(normalized.y / tilePixelSize);
    var localX = normalized.x - tileX * tilePixelSize;
    var localY = normalized.y - tileY * tilePixelSize;
    var blockX = Math.floor(localX / BW);
    var blockY = Math.floor(localY / BW);
    var pixelX = localX % BW;
    var pixelY = localY % BW;
    return { tileX: tileX, tileY: tileY, blockX: blockX, blockY: blockY, pixelX: pixelX, pixelY: pixelY };
  }

  function screenToLngLat(screenPoint) {
    if (!state.map || !global.AMap || typeof global.AMap.Pixel !== "function") {
      return null;
    }
    var lngLat = state.map.containerToLngLat(
      new global.AMap.Pixel(screenPoint.x, screenPoint.y)
    );
    if (!lngLat) {
      return null;
    }
    return {
      lng: typeof lngLat.getLng === "function" ? lngLat.getLng() : lngLat.lng,
      lat: typeof lngLat.getLat === "function" ? lngLat.getLat() : lngLat.lat,
    };
  }

  function mapLngLatToFogWgs84(lng, lat) {
    var coordinateMode = refs.fogCoordinateMode ? refs.fogCoordinateMode.value : "gcj02";
    return coordinateMode === "gcj02" ? gcj02ToWgs84(lng, lat) : [lng, lat];
  }

  function resizeCanvasWithDpr(canvas, dpr) {
    return fogOverlayApi.resizeCanvasWithDpr(canvas, dpr);
  }

  function resizeOverlayCanvas(canvas) {
    return fogOverlayApi.resizeOverlayCanvas(canvas);
  }

  function getRouteHighlightCanvasDpr(interactionMode) {
    return fogOverlayApi.getRouteHighlightCanvasDpr(interactionMode);
  }

  function resizeRouteHighlightCanvas(canvas, interactionMode) {
    return fogOverlayApi.resizeRouteHighlightCanvas(canvas, interactionMode);
  }

  function resizePreviewCanvas(canvas) {
    return fogOverlayApi.resizePreviewCanvas(canvas);
  }

  function getRouteHighlightCanvas() {
    return fogOverlayApi.getRouteHighlightCanvas.apply(null, arguments);
  }

  function clearRouteHighlightCanvas() {
    return fogOverlayApi.clearRouteHighlightCanvas.apply(null, arguments);
  }

  function setRoutePolylineVisibility() {
    return fogOverlayApi.setRoutePolylineVisibility.apply(null, arguments);
  }

  function syncRoutePolylineVisibility() {
    return fogOverlayApi.syncRoutePolylineVisibility.apply(null, arguments);
  }

  function shouldShowRouteHighlightOverlay() {
    return fogOverlayApi.shouldShowRouteHighlightOverlay.apply(null, arguments);
  }

  function traceScreenPath() {
    return fogOverlayApi.traceScreenPath.apply(null, arguments);
  }

  function strokeRouteHighlightPaths() {
    return fogOverlayApi.strokeRouteHighlightPaths.apply(null, arguments);
  }

  function getRouteHighlightZoomBucket() {
    return fogOverlayApi.getRouteHighlightZoomBucket.apply(null, arguments);
  }

  function getRouteHighlightQualityBucket() {
    return fogOverlayApi.getRouteHighlightQualityBucket.apply(null, arguments);
  }

  function getRouteHighlightGeometryProfile() {
    return fogOverlayApi.getRouteHighlightGeometryProfile.apply(null, arguments);
  }

  function getApproxLngScaleMeters() {
    return fogOverlayApi.getApproxLngScaleMeters.apply(null, arguments);
  }

  function getApproxPointToSegmentDistanceMeters() {
    return fogOverlayApi.getApproxPointToSegmentDistanceMeters.apply(null, arguments);
  }

  function simplifyRouteHighlightPath() {
    return fogOverlayApi.simplifyRouteHighlightPath.apply(null, arguments);
  }

  function getCandidateRouteHighlightPaths() {
    return fogOverlayApi.getCandidateRouteHighlightPaths.apply(null, arguments);
  }

  function renderRouteHighlightOverlay() {
    return fogOverlayApi.renderRouteHighlightOverlay.apply(null, arguments);
  }

  function clearPreviewCanvas() {
    return fogOverlayApi.clearPreviewCanvas();
  }

  function projectFogPointToScreen(fogLng, fogLat) {
    if (!state.map) {
      return null;
    }
    var previewLng = fogLng;
    var previewLat = fogLat;
    if (getPreviewCoordinateMode() === "gcj02") {
      var transformed = wgs84ToGcj02(fogLng, fogLat);
      previewLng = transformed[0];
      previewLat = transformed[1];
    }
    return projectLngLatToScreen(state.map, previewLng, previewLat);
  }

  function drawPreviewAnchor(ctx, screenX, screenY, radius, fillColor, strokeColor) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(screenX, screenY, radius, 0, Math.PI * 2);
    ctx.fillStyle = fillColor;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = strokeColor;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(screenX, screenY, Math.max(1.5, radius * 0.3), 0, Math.PI * 2);
    ctx.fillStyle = strokeColor;
    ctx.fill();
    ctx.restore();
  }

  function drawLinePreview(startPoint, endPoint) {
    var canvas = getEditInteractionCanvas();
    if (!canvas || !startPoint) {
      return;
    }
    var preview = resizePreviewCanvas(canvas);
    var ctx = preview.ctx;
    var startScreen = projectFogPointToScreen(startPoint.lng, startPoint.lat);
    var endScreen = endPoint
      ? { x: endPoint.screenX, y: endPoint.screenY }
      : startScreen;
    if (!startScreen || !endScreen) {
      ctx.clearRect(0, 0, preview.width, preview.height);
      return;
    }

    var accentStroke = "rgba(20, 111, 82, 0.92)";
    var accentFill = "rgba(22, 140, 103, 0.18)";
    var baseRadius = Math.max(7, getEditPreviewRadius());
    var lineWidth = Math.max(3, Math.round(baseRadius * 0.55));
    var hasSegment =
      Math.abs(startScreen.x - endScreen.x) > 0.5 ||
      Math.abs(startScreen.y - endScreen.y) > 0.5;

    ctx.clearRect(0, 0, preview.width, preview.height);

    if (hasSegment) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(startScreen.x, startScreen.y);
      ctx.lineTo(endScreen.x, endScreen.y);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.lineWidth = lineWidth + 4;
      ctx.strokeStyle = "rgba(245, 249, 255, 0.92)";
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(startScreen.x, startScreen.y);
      ctx.lineTo(endScreen.x, endScreen.y);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.lineWidth = lineWidth;
      ctx.strokeStyle = accentStroke;
      ctx.setLineDash([10, 8]);
      ctx.stroke();
      ctx.restore();
    }

    drawPreviewAnchor(
      ctx,
      startScreen.x,
      startScreen.y,
      Math.max(5, baseRadius * 0.7),
      "rgba(255, 255, 255, 0.94)",
      accentStroke
    );

    if (hasSegment) {
      drawPreviewAnchor(
        ctx,
        endScreen.x,
        endScreen.y,
        Math.max(4, baseRadius * 0.56),
        accentFill,
        accentStroke
      );
    }
  }

  function restoreLineStartPreview() {
    if (state.editTool === "line" && state.editLineStart) {
      drawLinePreview(state.editLineStart, null);
      return true;
    }
    return false;
  }

  function getPreviewCoordinateMode() {
    return refs.fogCoordinateMode ? refs.fogCoordinateMode.value : "gcj02";
  }

  function getFogPixelScreenRect(pixel) {
    if (!state.map) {
      return null;
    }
    var boundsByMode = getTileGridBounds(pixel.tileX, pixel.tileY, pixel.tileX, pixel.tileY);
    var tileRect = getTileScreenRect(state.map, boundsByMode[getPreviewCoordinateMode()]);
    if (tileRect.width <= 0 || tileRect.height <= 0) {
      return null;
    }
    var pixelWidth = tileRect.width / (TILE_BLOCK_WIDTH * BLOCK_PIXEL_WIDTH);
    var pixelHeight = tileRect.height / (TILE_BLOCK_WIDTH * BLOCK_PIXEL_WIDTH);
    var localPixelX = pixel.blockX * BLOCK_PIXEL_WIDTH + pixel.pixelX;
    var localPixelY = pixel.blockY * BLOCK_PIXEL_WIDTH + pixel.pixelY;
    return {
      x: tileRect.x + localPixelX * pixelWidth,
      y: tileRect.y + localPixelY * pixelHeight,
      width: pixelWidth,
      height: pixelHeight,
    };
  }

  function getPrecisePixelFillRatio() {
    var scale = BLOCK_MASK_SIZE / BLOCK_PIXEL_WIDTH;
    var fillSize = Math.max(1, scale - (scale >= 4 ? 1 : 0));
    return fillSize / scale;
  }

  function getRenderedFogPixelFillRect(pixel) {
    var rect = getFogPixelScreenRect(pixel);
    if (!rect) {
      return null;
    }
    var fillRatio = getPrecisePixelFillRatio();
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width * fillRatio,
      height: rect.height * fillRatio,
    };
  }

  function isScreenPointInsideRect(screenPoint, rect) {
    return (
      !!screenPoint &&
      !!rect &&
      screenPoint.x >= rect.x &&
      screenPoint.x <= rect.x + rect.width &&
      screenPoint.y >= rect.y &&
      screenPoint.y <= rect.y + rect.height
    );
  }

  function getScreenPointToRectCenterDistance(screenPoint, rect) {
    if (!screenPoint || !rect) {
      return Infinity;
    }
    var centerX = rect.x + rect.width / 2;
    var centerY = rect.y + rect.height / 2;
    var dx = screenPoint.x - centerX;
    var dy = screenPoint.y - centerY;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function buildFogPointFromGlobalPixel(screenPoint, globalX, globalY) {
    var normalized = normalizeGlobalPixel(globalX, globalY);
    var lngLat = global.FOW.globalPixelToLngLat(normalized.x, normalized.y);
    var pixel = globalPixelToTileBlockPixel(normalized.x, normalized.y);
    pixel.globalX = normalized.x;
    pixel.globalY = normalized.y;
    pixel.screenX = screenPoint ? screenPoint.x : 0;
    pixel.screenY = screenPoint ? screenPoint.y : 0;
    pixel.fogLng = lngLat[0];
    pixel.fogLat = lngLat[1];
    return pixel;
  }

  function snapScreenPointToRenderedFogPixel(screenPoint) {
    if (!screenPoint) {
      return null;
    }

    var mapPoint = screenToLngLat(screenPoint);
    if (!mapPoint) {
      return null;
    }

    var fogPoint = mapLngLatToFogWgs84(mapPoint.lng, mapPoint.lat);
    var approximateGlobalPixel = lngLatToGlobalPixel(fogPoint[0], fogPoint[1]);
    var searchRadius = shouldUsePrecisePixelPreview()
      ? Math.max(6, Number(state.editBrushSize) + 2)
      : 2;
    var bestMatch = null;
    var bestDistance = Infinity;

    for (var dy = -searchRadius; dy <= searchRadius; dy += 1) {
      for (var dx = -searchRadius; dx <= searchRadius; dx += 1) {
        var normalized = normalizeGlobalPixel(
          approximateGlobalPixel.x + dx,
          approximateGlobalPixel.y + dy
        );
        var candidate = globalPixelToTileBlockPixel(normalized.x, normalized.y);
        candidate.globalX = normalized.x;
        candidate.globalY = normalized.y;
        var rect = getFogPixelScreenRect(candidate);
        if (!rect) {
          continue;
        }
        if (isScreenPointInsideRect(screenPoint, rect)) {
          return buildFogPointFromGlobalPixel(
            screenPoint,
            candidate.globalX,
            candidate.globalY
          );
        }
        var distance = getScreenPointToRectCenterDistance(screenPoint, rect);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestMatch = {
            globalX: candidate.globalX,
            globalY: candidate.globalY,
          };
        }
      }
    }

    if (bestMatch) {
      return buildFogPointFromGlobalPixel(
        screenPoint,
        bestMatch.globalX,
        bestMatch.globalY
      );
    }

    return buildFogPointFromGlobalPixel(
      screenPoint,
      approximateGlobalPixel.x,
      approximateGlobalPixel.y
    );
  }

  function drawPrecisePixelPreview(centerGlobalX, centerGlobalY, fillColor) {
    var canvas = getEditInteractionCanvas();
    if (!canvas) {
      return;
    }
    var preview = resizePreviewCanvas(canvas);
    var brushPixels = getBrushPixels(
      centerGlobalX,
      centerGlobalY,
      state.editBrushSize
    );
    preview.ctx.clearRect(0, 0, preview.width, preview.height);
    preview.ctx.fillStyle = fillColor;
    preview.ctx.strokeStyle = getEditPreviewStroke(state.editTool);
    preview.ctx.lineWidth = 1;

    brushPixels.forEach(function eachPixel(pixel) {
      var rect = getRenderedFogPixelFillRect(pixel);
      if (!rect) {
        return;
      }
      preview.ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      preview.ctx.strokeRect(
        rect.x + 0.5,
        rect.y + 0.5,
        Math.max(0, rect.width - 1),
        Math.max(0, rect.height - 1)
      );
    });
  }

  function drawPreviewCircle(screenX, screenY, radius, color) {
    var canvas = getEditInteractionCanvas();
    if (!canvas) {
      return;
    }
    var preview = resizePreviewCanvas(canvas);
    preview.ctx.clearRect(0, 0, preview.width, preview.height);
    preview.ctx.beginPath();
    preview.ctx.arc(screenX, screenY, radius, 0, Math.PI * 2);
    preview.ctx.fillStyle = color;
    preview.ctx.fill();
    preview.ctx.lineWidth = 1.5;
    preview.ctx.strokeStyle = getEditPreviewStroke(state.editTool);
    preview.ctx.stroke();
  }

  function drawEditPreview(point) {
    if (state.editTool === "line") {
      if (!point) {
        restoreLineStartPreview();
        return;
      }
      if (state.editLineStart) {
        drawLinePreview(state.editLineStart, point);
        return;
      }
    }
    if (!point) {
      return;
    }
    var color = getEditPreviewColor(state.editTool);
    if (shouldUsePrecisePixelPreview()) {
      drawPrecisePixelPreview(point.globalX, point.globalY, color);
      return;
    }
    drawPreviewCircle(point.screenX, point.screenY, getEditPreviewRadius(), color);
  }

  function getBrushPixels(centerGlobalX, centerGlobalY, brushSize) {
    var size = Math.max(1, Number(brushSize) || 1);
    var startOffset = -Math.floor((size - 1) / 2);
    var endOffset = startOffset + size - 1;
    var pixels = [];
    for (var dy = startOffset; dy <= endOffset; dy += 1) {
      for (var dx = startOffset; dx <= endOffset; dx += 1) {
        var normalized = normalizeGlobalPixel(centerGlobalX + dx, centerGlobalY + dy);
        var result = globalPixelToTileBlockPixel(normalized.x, normalized.y);
        result.globalX = normalized.x;
        result.globalY = normalized.y;
        pixels.push(result);
      }
    }
    return pixels;
  }

  function applyBrushPixel(archive, tileX, tileY, blockX, blockY, pixelX, pixelY, bit) {
    return archive.setPixelBit(tileX, tileY, blockX, blockY, pixelX, pixelY, bit);
  }

  function getTileBlockAt(tile, blockX, blockY) {
    if (!tile || !tile.blocks) {
      return null;
    }
    if (typeof tile.blocks.get === "function") {
      return tile.blocks.get(blockX + ":" + blockY) || null;
    }
    for (var index = 0; index < tile.blocks.length; index += 1) {
      var block = tile.blocks[index];
      if (block && block.x === blockX && block.y === blockY) {
        return block;
      }
    }
    return null;
  }

  function isTilePixelVisited(tile, blockX, blockY, pixelX, pixelY) {
    var block = getTileBlockAt(tile, blockX, blockY);
    if (!block || !block.bitmap) {
      return false;
    }
    if (typeof block.isVisited === "function") {
      return block.isVisited(pixelX, pixelY);
    }
    var bitOffset = 7 - (pixelX % 8);
    var byteIndex = Math.floor(pixelX / 8) + pixelY * 8;
    return (block.bitmap[byteIndex] & (1 << bitOffset)) !== 0;
  }

  function getTouchedTileKeys(pixels) {
    var tileKeys = new Set();
    pixels.forEach(function eachPixel(pixel) {
      tileKeys.add(pixel.tileX + ":" + pixel.tileY);
    });
    return tileKeys;
  }

  function commitEditPixels(archive, pixels, bit) {
    if (!archive || !pixels || pixels.length === 0) {
      return false;
    }
    archive.undoStack = archive.undoStack || [];
    archive.redoStack = archive.redoStack || [];
    archive.undoStack.push({ pixels: pixels, bit: bit });
    if (archive.undoStack.length > MAX_UNDO_STACK) {
      archive.undoStack.shift();
    }
    archive.redoStack = [];
    syncModifiedTileEntries(archive, getTouchedTileKeys(pixels));
    if (state.fogOverlay) {
      state.fogOverlay.render();
      scheduleOverlayPrewarm(state.fogOverlay);
    }
    refreshEditExportState();
    updateUndoRedoButtons();
    return true;
  }

  function startStroke(lng, lat, centerGlobalPixel) {
    if (!state.fogArchive) return;
    state.activeStroke = {
      archive: state.fogArchive,
      tileKeyPixels: new Map(),
      allPixels: [],
      bit: getEditBitForTool(state.editTool),
      lastGlobalPixel: null,
    };
    addStrokePixels(lng, lat, centerGlobalPixel);
  }

  function addStrokePixels(lng, lat, centerGlobalPixel) {
    if (!state.activeStroke || !state.fogArchive) return;
    var archive = state.activeStroke.archive;
    var globalPixel = centerGlobalPixel || lngLatToGlobalPixel(lng, lat);
    var bit = state.activeStroke.bit;
    var centers = state.activeStroke.lastGlobalPixel
      ? bresenhamLine(
          state.activeStroke.lastGlobalPixel.x,
          state.activeStroke.lastGlobalPixel.y,
          globalPixel.x,
          globalPixel.y
        )
      : [globalPixel];

    centers.forEach(function(centerPixel) {
      getBrushPixels(centerPixel.x, centerPixel.y, state.editBrushSize).forEach(function(p) {
        var pixelKey = p.tileX + ":" + p.tileY + ":" + p.blockX + ":" + p.blockY + ":" + p.pixelX + ":" + p.pixelY;
        if (!state.activeStroke.tileKeyPixels.has(p.tileX + ":" + p.tileY)) {
          state.activeStroke.tileKeyPixels.set(p.tileX + ":" + p.tileY, new Set());
        }
        var tilePixelSet = state.activeStroke.tileKeyPixels.get(p.tileX + ":" + p.tileY);
        if (tilePixelSet.has(pixelKey)) return;
        tilePixelSet.add(pixelKey);

        var result = applyBrushPixel(archive, p.tileX, p.tileY, p.blockX, p.blockY, p.pixelX, p.pixelY, bit);
        if (!result || !result.changed) {
          return;
        }
        state.activeStroke.allPixels.push({
          tileX: p.tileX, tileY: p.tileY,
          blockX: p.blockX, blockY: p.blockY,
          pixelX: p.pixelX, pixelY: p.pixelY,
          oldBit: result.oldBit,
          newBit: bit,
        });
      });
    });
    state.activeStroke.lastGlobalPixel = globalPixel;
  }

  function endStroke() {
    if (!state.activeStroke || !state.fogArchive) return;
    var archive = state.activeStroke.archive;
    var allPixels = state.activeStroke.allPixels;
    commitEditPixels(archive, allPixels, state.activeStroke.bit);
    state.activeStroke = null;
    clearPreviewCanvas();
  }

  function bresenhamLine(x0, y0, x1, y1) {
    var points = [];
    var dx = Math.abs(x1 - x0);
    var dy = Math.abs(y1 - y0);
    var sx = x0 < x1 ? 1 : -1;
    var sy = y0 < y1 ? 1 : -1;
    var err = dx - dy;
    while (true) {
      points.push({ x: x0, y: y0 });
      if (x0 === x1 && y0 === y1) break;
      var e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x0 += sx; }
      if (e2 < dx) { err += dx; y0 += sy; }
    }
    return points;
  }

  function applyLineStroke(lng1, lat1, lng2, lat2, globalPixelStart, globalPixelEnd) {
    if (!state.fogArchive) return;
    var g1 = globalPixelStart || lngLatToGlobalPixel(lng1, lat1);
    var g2 = globalPixelEnd || lngLatToGlobalPixel(lng2, lat2);
    var linePixels = bresenhamLine(g1.x, g1.y, g2.x, g2.y);

    var allPixels = [];
    var seenPixels = new Set();
    var bit = 1;

    linePixels.forEach(function(pt) {
      getBrushPixels(pt.x, pt.y, state.editBrushSize).forEach(function(p) {
        var pixelKey = p.tileX + ":" + p.tileY + ":" + p.blockX + ":" + p.blockY + ":" + p.pixelX + ":" + p.pixelY;
        if (seenPixels.has(pixelKey)) {
          return;
        }
        seenPixels.add(pixelKey);
        var result = applyBrushPixel(state.fogArchive, p.tileX, p.tileY, p.blockX, p.blockY, p.pixelX, p.pixelY, bit);
        if (!result || !result.changed) {
          return;
        }
        allPixels.push({
          tileX: p.tileX, tileY: p.tileY,
          blockX: p.blockX, blockY: p.blockY,
          pixelX: p.pixelX, pixelY: p.pixelY,
          oldBit: result.oldBit,
          newBit: bit,
        });
      });
    });

    commitEditPixels(state.fogArchive, allPixels, bit);
  }

  // Smart Eraser BFS
  var pendingBFSIdleCallback = null;
  var cancelBFSSignal = false;

  function cancelPendingBFS() {
    cancelBFSSignal = true;
    state.editToolActive = false;
  }

  function startSmartErase(lng, lat, centerGlobalPixel) {
    if (!state.fogArchive) return;
    cancelBFSSignal = false;
    state.editToolActive = true;
    var archive = state.fogArchive;
    var globalPixel = centerGlobalPixel || lngLatToGlobalPixel(lng, lat);
    var startInfo = globalPixelToTileBlockPixel(globalPixel.x, globalPixel.y);

    var effectiveTile = archive.getEffectiveTile(startInfo.tileX, startInfo.tileY);
    if (
      !effectiveTile ||
      !isTilePixelVisited(
        effectiveTile,
        startInfo.blockX,
        startInfo.blockY,
        startInfo.pixelX,
        startInfo.pixelY
      )
    ) {
      state.editToolActive = false;
      return;
    }

    var visitedSet = new Set();
    var queue = [globalPixel];
    var queueIndex = 0;
    var allPixels = [];
    var totalProcessed = 0;

    function processChunk() {
      var processed = 0;
      while (queueIndex < queue.length && processed < BFS_CHUNK_SIZE && totalProcessed < BFS_TOTAL_CAP && !cancelBFSSignal) {
        var pixel = queue[queueIndex];
        queueIndex += 1;
        var key = pixel.x + ":" + pixel.y;
        if (visitedSet.has(key)) continue;
        visitedSet.add(key);
        processed++;
        totalProcessed++;

        var p = globalPixelToTileBlockPixel(pixel.x, pixel.y);
        var tileKey = p.tileX + ":" + p.tileY;

        var tile = archive.getEffectiveTile(p.tileX, p.tileY);
        if (!tile) continue;
        if (!isTilePixelVisited(tile, p.blockX, p.blockY, p.pixelX, p.pixelY)) continue;

        var result = archive.setPixelBit(p.tileX, p.tileY, p.blockX, p.blockY, p.pixelX, p.pixelY, 0);
        if (result && result.changed) {
          allPixels.push({
            tileX: p.tileX, tileY: p.tileY,
            blockX: p.blockX, blockY: p.blockY,
            pixelX: p.pixelX, pixelY: p.pixelY,
            oldBit: result.oldBit, newBit: 0,
          });
        }

        var neighbors = [
          { x: pixel.x - 1, y: pixel.y },
          { x: pixel.x + 1, y: pixel.y },
          { x: pixel.x, y: pixel.y - 1 },
          { x: pixel.x, y: pixel.y + 1 },
        ];
        neighbors.forEach(function(n) {
          var nkey = n.x + ":" + n.y;
          if (!visitedSet.has(nkey) && n.x >= 0 && n.y >= 0) {
            queue.push(n);
          }
        });
      }

      if (cancelBFSSignal) {
        pendingBFSIdleCallback = null;
        finalizeBFSStroke(allPixels, true);
        return;
      }

      if (totalProcessed >= BFS_TOTAL_CAP) {
        logStatus("\u667a\u80fd\u64e6\u9664\u5df2\u8fbe\u4e0a\u9650 " + BFS_TOTAL_CAP + " \u50cf\u7d20\uff0c\u5df2\u505c\u6b62\u3002", "error");
        pendingBFSIdleCallback = null;
        finalizeBFSStroke(allPixels, false);
        return;
      }

      if (queueIndex < queue.length) {
        pendingBFSIdleCallback = scheduleIdleTask(processChunk);
      } else {
        pendingBFSIdleCallback = null;
        finalizeBFSStroke(allPixels, false);
      }
    }

    pendingBFSIdleCallback = scheduleIdleTask(processChunk);
  }

  function finalizeBFSStroke(allPixels, wasCancelled) {
    pendingBFSIdleCallback = null;
    state.editToolActive = false;
    if (!allPixels.length) {
      clearPreviewCanvas();
      return;
    }
    commitEditPixels(state.fogArchive, allPixels, 0);
    clearPreviewCanvas();
    logStatus(
      "\u667a\u80fd\u64e6\u9664" +
        (wasCancelled ? "\u5df2\u505c\u6b62" : "\u5b8c\u6210") +
        "\uff0c\u5171\u5904\u7406 " +
        allPixels.length +
        " \u50cf\u7d20\u3002"
    );
  }

  function undoEdit() {
    return fogEditorApi.undoEdit();
  }

  function redoEdit() {
    return fogEditorApi.redoEdit();
  }

  function updateUndoRedoButtons() {
    return fogEditorApi.updateUndoRedoButtons();
  }

  function buildEditExportFilename() {
    var now = new Date();
    var parts = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0"),
      "-",
      String(now.getHours()).padStart(2, "0"),
      String(now.getMinutes()).padStart(2, "0"),
      String(now.getSeconds()).padStart(2, "0"),
    ];
    return "fow_modified_tiles_" + parts.join("") + ".zip";
  }

  async function exportFogEdits() {
    if (!state.fogArchive || typeof state.fogArchive.exportModifiedTiles !== "function") {
      throw new Error("当前迷雾存档暂不支持导出。");
    }
    var summary = refreshEditExportState();
    updateUndoRedoButtons();
    var entries = state.fogArchive.exportModifiedTiles({ flattenNames: true });
    if (!entries || entries.length === 0) {
      throw new Error("当前没有可导出的修改。");
    }
    if (!confirmWithMessage(buildExportConfirmMessage(summary, entries.length))) {
      logStatus("已取消导出，当前修改仍保留在会话中。");
      return false;
    }
    var zip = new global.JSZip();
    entries.forEach(function eachEntry(entry) {
      zip.file(entry.name, entry.data);
    });
    var blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = buildEditExportFilename();
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    global.setTimeout(function revokeUrl() {
      URL.revokeObjectURL(url);
    }, 0);
    markCurrentEditExportStateAsExported();
    updateUndoRedoButtons();
    logStatus(
      "已导出 " +
        entries.length +
        " 个修改碎片，" +
        formatEditExportSummary(summary) +
        "。"
    );
    return true;
  }

  function getCandidateRouteBrushSize() {
    return Math.max(1, Number(state.editBrushSize) || 1);
  }

  function collectGlobalPixelBrushChanges(archive, centerGlobalPixel, bit, seenPixels, changedPixels) {
    getBrushPixels(centerGlobalPixel.x, centerGlobalPixel.y, getCandidateRouteBrushSize()).forEach(function eachPixel(pixel) {
      var pixelKey =
        pixel.tileX +
        ":" +
        pixel.tileY +
        ":" +
        pixel.blockX +
        ":" +
        pixel.blockY +
        ":" +
        pixel.pixelX +
        ":" +
        pixel.pixelY;
      if (seenPixels.has(pixelKey)) {
        return;
      }
      seenPixels.add(pixelKey);
      var effectiveTile = archive.getEffectiveTile(pixel.tileX, pixel.tileY);
      var oldBit = isTilePixelVisited(
        effectiveTile,
        pixel.blockX,
        pixel.blockY,
        pixel.pixelX,
        pixel.pixelY
      )
        ? 1
        : 0;
      if (oldBit === bit) {
        return;
      }
      changedPixels.push({
        tileX: pixel.tileX,
        tileY: pixel.tileY,
        blockX: pixel.blockX,
        blockY: pixel.blockY,
        pixelX: pixel.pixelX,
        pixelY: pixel.pixelY,
        oldBit: oldBit,
        newBit: bit,
      });
    });
  }

  function applyRecordedPixelChanges(archive, changedPixels) {
    changedPixels.forEach(function eachPixel(pixel) {
      applyBrushPixel(
        archive,
        pixel.tileX,
        pixel.tileY,
        pixel.blockX,
        pixel.blockY,
        pixel.pixelX,
        pixel.pixelY,
        pixel.newBit
      );
    });
  }

  function writeRouteCandidateToFog(candidate) {
    if (!state.fogArchive) {
      throw new Error("请先导入迷雾存档，再写入路线。");
    }
    if (!candidate || !candidate.pathArrays || candidate.pathArrays.length === 0) {
      throw new Error("当前路线没有可写入的路径数据。");
    }

    var archive = state.fogArchive;
    var changedPixels = [];
    var seenPixels = new Set();
    var bit = 1;

    candidate.pathArrays.forEach(function eachPath(pathArray) {
      if (!Array.isArray(pathArray) || pathArray.length === 0) {
        return;
      }

      var previousPixel = null;
      pathArray.forEach(function eachPoint(point) {
        if (!Array.isArray(point) || point.length < 2) {
          return;
        }
        var fogPoint = gcj02ToWgs84(point[0], point[1]);
        var globalPixel = lngLatToGlobalPixel(fogPoint[0], fogPoint[1]);
        var centers = previousPixel
          ? bresenhamLine(previousPixel.x, previousPixel.y, globalPixel.x, globalPixel.y)
          : [globalPixel];
        centers.forEach(function eachCenter(centerPixel) {
          collectGlobalPixelBrushChanges(
            archive,
            centerPixel,
            bit,
            seenPixels,
            changedPixels
          );
        });
        previousPixel = globalPixel;
      });
    });

    if (!changedPixels.length) {
      logStatus("路线已完整覆盖在当前迷雾存档中，没有新增修改。");
      return false;
    }

    var changeSummary = summarizeChangedPixels(changedPixels);
    if (!confirmWithMessage(buildRouteWriteConfirmMessage(candidate, changeSummary))) {
      logStatus("已取消写入路线，当前迷雾会话未发生变化。");
      return false;
    }

    applyRecordedPixelChanges(archive, changedPixels);
    commitEditPixels(archive, changedPixels, bit);
    logStatus(
      "已将路线写入迷雾存档，新增 " +
        changeSummary.changedPixelCount +
        " 个像素修改，影响 " +
        changeSummary.modifiedTileCount +
        " 个 tile，画笔大小 " +
        getCandidateRouteBrushSize() +
        "x" +
        getCandidateRouteBrushSize() +
        "。"
    );
    return true;
  }

  function setEditMode(enabled) {
    return fogEditorApi.setEditMode(enabled);
  }

  function attachEditInteractionHandlers(overlay) {
    return fogEditorApi.attachEditInteractionHandlers(overlay);
  }

  function bindEditToolEvents() {
    return fogEditorApi.bindEditToolEvents();
  }

  function bindEvents() {
    global.addEventListener("beforeunload", function onBeforeUnload(event) {
      if (
        !state.editExport ||
        !state.editExport.hasPendingUnexportedChanges ||
        !state.editExport.currentSummary ||
        !state.editExport.currentSummary.hasChanges
      ) {
        return;
      }
      var message = "当前有未导出的迷雾修改，离开页面会丢失本次会话中的变更。";
      event.preventDefault();
      event.returnValue = message;
      return message;
    });

    if (refs.saveAmapConfigBtn) {
      refs.saveAmapConfigBtn.addEventListener("click", saveAmapConfig);
    }

    if (refs.clearAmapConfigBtn) {
      refs.clearAmapConfigBtn.addEventListener("click", clearAmapConfig);
    }

    refs.workspaceTabs.forEach(function eachWorkspaceTab(button) {
      button.addEventListener("click", function onSwitchWorkspace() {
        setWorkspace(button.getAttribute("data-workspace") || "fog");
      });
    });

    if (refs.toggleControlPanelBtn) {
      refs.toggleControlPanelBtn.addEventListener("click", function onToggleControlPanel() {
        setControlPanelOpen(!state.controlPanelOpen);
      });
    }

    if (refs.toggleResultsPanelBtn) {
      refs.toggleResultsPanelBtn.addEventListener("click", function onToggleResultsPanel() {
        setResultsPanelOpen(!state.resultsPanelOpen);
      });
    }

    if (refs.resultsPanel) {
      refs.resultsPanel.addEventListener("click", function onResultsPanelClick(event) {
        if (!state.isCompactLayout) {
          return;
        }
        if (event.target && event.target.classList.contains("sheet-handle")) {
          setResultsPanelOpen(!state.resultsPanelOpen);
        }
      });
    }

    global.addEventListener("resize", function onResize() {
      syncResponsiveLayout(false);
    });

    document.addEventListener("keydown", function onShellKeyDown(event) {
      if (event.key !== "Escape") {
        return;
      }
      if (state.controlPanelOpen) {
        setControlPanelOpen(false);
      }
      if (!state.isCompactLayout && state.resultsPanelOpen && !hasRouteResults()) {
        setResultsPanelOpen(false);
      }
    });

    refs.fogFileInput.addEventListener("change", function onFogFilesChange(event) {
      importFogArchive(event.target.files).catch(function onError(error) {
        setFogSummary(error.message, false);
        logStatus(error.message, "error");
      });
    });

    refs.fogOpacity.addEventListener("input", function onFogOpacity() {
      if (state.fogOverlay) {
        state.fogOverlay.render();
      }
    });

    refs.fogRenderMode.addEventListener("change", function onRenderModeChange() {
      if (state.fogOverlay) {
        state.fogOverlay.render();
      }
    });

    refs.fogCoordinateMode.addEventListener("change", function onCoordinateModeChange() {
      updateCoordinateModeButtons();
      if (state.fogArchive) {
        refreshFogOverlay();
        fitMapToFog();
      }
    });

    refs.coordinateModeButtons.forEach(function bindCoordinateModeButton(button) {
      button.addEventListener("click", function onSelectCoordinateMode() {
        var mode = button.getAttribute("data-coordinate-mode") || "gcj02";
        if (!refs.fogCoordinateMode || refs.fogCoordinateMode.value === mode) {
          updateCoordinateModeButtons();
          return;
        }
        refs.fogCoordinateMode.value = mode;
        refs.fogCoordinateMode.dispatchEvent(new Event("change", { bubbles: true }));
      });
    });

    refs.toggleFogBtn.addEventListener("click", function onToggleFog() {
      if (!state.fogOverlay) {
        return;
      }
      state.fogVisible = !state.fogVisible;
      if (state.fogVisible) {
        state.fogOverlay.show();
        refs.toggleFogBtn.textContent = "隐藏迷雾层";
      } else {
        state.fogOverlay.hide();
        refs.toggleFogBtn.textContent = "显示迷雾层";
      }
    });

    refs.fitFogBtn.addEventListener("click", fitMapToFog);

    ["start", "end"].forEach(function bindPlaceSearch(prefix) {
      refs[prefix + "Search"].addEventListener("input", function onInput() {
        state.routePoints[prefix] = null;
        if (state.map && state[prefix + "Marker"]) {
          state.map.remove(state[prefix + "Marker"]);
          state[prefix + "Marker"] = null;
        }
        updateTopStatusChips();
        scheduleSuggestionSearch(prefix);
      });
      refs[prefix + "Search"].addEventListener("focus", function onFocus() {
        setWorkspace("route");
        if (refs[prefix + "Search"].value.trim()) {
          scheduleSuggestionSearch(prefix);
        }
      });
      refs[prefix + "Search"].addEventListener("keydown", function onKeyDown(event) {
        if (event.key !== "Enter") {
          return;
        }
        event.preventDefault();
        setWorkspace("route");
        setRouteSummary("正在搜索" + (prefix === "start" ? "起点" : "终点") + "...", true);
        searchPlaceKeyword(prefix, refs[prefix + "Search"].value, true).catch(function onError(error) {
          setRouteSummary(error.message, false);
          logStatus(error.message, "error");
        });
      });
      refs["search" + prefix.charAt(0).toUpperCase() + prefix.slice(1) + "Btn"].addEventListener(
        "click",
        function onSearchPlace() {
          setWorkspace("route");
          setRouteSummary("正在搜索" + (prefix === "start" ? "起点" : "终点") + "...", true);
          searchPlaceKeyword(prefix, refs[prefix + "Search"].value, true).catch(function onError(error) {
            setRouteSummary(error.message, false);
            logStatus(error.message, "error");
          });
        }
      );
    });

    refs.searchRouteBtn.addEventListener("click", function onSearchRoute() {
      setWorkspace("route");
      setResultsPanelOpen(true);
      searchRoute().catch(function onError(error) {
        setRouteSummary(error.message, false);
        logStatus(error.message, "error");
      });
    });

    refs.routeMode.addEventListener("change", function onRouteModeChange() {
      state.routeMode = getCurrentRouteMode();
      clearPlannerResults();
      setRouteSummary("已切换到" + getRouteModeLabel(state.routeMode) + "模式。", true);
    });

    refs.clearRouteBtn.addEventListener("click", clearPlannerResults);

    document.addEventListener("click", function onDocumentClick(event) {
      if (!event.target.closest(".search-shell")) {
        clearSuggestions("start");
        clearSuggestions("end");
      }
    });
  }

  // ─── GCJ-02 → WGS-84 ───────────────────────────────────────
  function gcj2wgs(lng, lat) {
    var a = 6378245, ee = 0.00669342162296594323;
    if (lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271) return [lng, lat];
    var dL = function(x, y) {
      var r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
      r += (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3;
      r += (20 * Math.sin(y * Math.PI) + 40 * Math.sin(y / 3 * Math.PI)) * 2 / 3;
      r += (160 * Math.sin(y / 12 * Math.PI) + 320 * Math.sin(y * Math.PI / 30)) * 2 / 3;
      return r;
    };
    var dG = function(x, y) {
      var r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
      r += (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3;
      r += (20 * Math.sin(x * Math.PI) + 40 * Math.sin(x / 3 * Math.PI)) * 2 / 3;
      r += (150 * Math.sin(x / 12 * Math.PI) + 300 * Math.sin(x / 30 * Math.PI)) * 2 / 3;
      return r;
    };
    var dl = dL(lng - 105, lat - 35), dg = dG(lng - 105, lat - 35);
    var rad = lat / 180 * Math.PI;
    var mg = Math.sin(rad);
    mg = 1 - ee * mg * mg;
    var sq = Math.sqrt(mg);
    dl = dl * 180 / ((a * (1 - ee)) / (mg * sq) * Math.PI);
    dg = dg * 180 / (a / sq * Math.cos(rad) * Math.PI);
    return [lng - dg, lat - dl];
  }

  function kmlEsc(s) {
    return s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  function formatDuration() {
    return routePlannerApi.formatDuration.apply(null, arguments);
  }

  function exportRouteToKML(candidate) {
    return routeExportApi.exportRouteToKML(candidate);
  }

  bindEvents();
  syncAmapConfigUi();
  updateCoordinateModeButtons();
  syncWorkspaceUi();
  syncResponsiveLayout(true);
  updateTopStatusChips();
  updateMapEditDock();
  if (global.location && global.location.protocol === "file:") {
    logStatus("当前是通过 file:// 直接打开页面。地点搜索、路线资源和高德静态资源在这种模式下容易被浏览器拦截，建议改用本地 HTTP 服务访问。", "error");
    setRouteSummary("请不要直接双击 index.html。建议先启动本地 HTTP 服务，再访问 http://127.0.0.1:8787 。", false);
    showFileProtocolModal();
  } else if (!hasConfiguredAmapKeys()) {
    logStatus("请先在“迷雾 > 高德 API”中填写你自己的高德 Key，再刷新页面加载地图。", "error");
    setRouteSummary("请先在“迷雾 > 高德 API”中填写 JS API Key 和 Web Service Key，再刷新页面。", false);
    setWorkspace("fog");
    setControlPanelOpen(true);
    showAmapConfigModal();
  }
  logStatus("页面已准备好，地图会自动初始化。导入存档后会显示瓦片化迷雾层。");
  setRouteOverlapPlaceholder("这里会显示各条备选路线与当前迷雾存档的重合度。", true);
  restorePersistedFogArchive().catch(function onRestoreError(error) {
    logStatus(error.message, "error");
    setFogSummary(error.message, false);
  });
  if (hasConfiguredAmapKeys()) {
    initializeMap().catch(function onError(error) {
      logStatus(error.message, "error");
      setRouteSummary(error.message, false);
    });
  }
})(window);
