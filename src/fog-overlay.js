(function initFogOverlayModule(global) {
  "use strict";

  var RenderPlanning = global.FOWRenderPlanning || {};

  function createFogOverlayApi(options) {
    options = options || {};

    var state = options.state || {};
    var refs = options.refs || {};
    var modifiedTileEntries = options.modifiedTileEntries;
    var constants = options.constants || {};
    var deps = options.deps || {};

    var TILE_BLOCK_WIDTH = constants.tileBlockWidth;
    var BLOCK_PIXEL_WIDTH = constants.blockPixelWidth;
    var OVERVIEW_BLOCK_DIVISIONS = constants.overviewBlockDivisions;
    var TILE_RENDER_LEVELS = constants.tileRenderLevels || {};
    var TILE_MASK_SIZES = constants.tileMaskSizes || {};
    var OVERVIEW_CHUNK_TILE_SPAN = constants.overviewChunkTileSpan;
    var BLOCK_MASK_SIZE = constants.blockMaskSize;
    var MAX_TILE_MASK_CACHE = constants.maxTileMaskCache;
    var MAX_BLOCK_MASK_CACHE = constants.maxBlockMaskCache;
    var MAX_PIXEL_BLOCK_CACHE = constants.maxPixelBlockCache;
    var PREWARM_TILE_LIMIT = constants.prewarmTileLimit;
    var PREWARM_BLOCK_LIMIT = constants.prewarmBlockLimit;
    var PREWARM_SLICE_TASK_LIMIT = constants.prewarmSliceTaskLimit;
    var PREWARM_START_DELAY_MS = constants.prewarmStartDelayMs;
    var BLOCK_AGGREGATION_HYSTERESIS = constants.blockAggregationHysteresis;
    var ZOOM_BLEND_STOPS = constants.zoomBlendStops || {};
    var PRECISE_PIXEL_GRID_START_ZOOM = constants.precisePixelGridStartZoom;
    var FOG_OVERLAY_Z_INDEX = constants.fogOverlayZIndex;
    var ROUTE_HIGHLIGHT_Z_INDEX = constants.routeHighlightZIndex;
    var EDIT_PREVIEW_Z_INDEX = constants.editPreviewZIndex;
    var HIGH_ZOOM_MOVEEND_SUPPRESS_MS = constants.highZoomMoveendSuppressMs;
    var EXPLORED_OVERLAY_RED = constants.exploredOverlayRed;
    var EXPLORED_OVERLAY_GREEN = constants.exploredOverlayGreen;
    var EXPLORED_OVERLAY_BLUE = constants.exploredOverlayBlue;

    var wgs84ToGcj02 = deps.wgs84ToGcj02;
    var getCanvas2DContext = deps.getCanvas2DContext;
    var getRenderStabilityFocusRange = deps.getRenderStabilityFocusRange;
    var describePrewarmBudget = deps.describePrewarmBudget;
    var formatDebugPassLabel = deps.formatDebugPassLabel;
    var getRenderPhaseLabel = deps.getRenderPhaseLabel;
    var noteSpanCount = deps.noteSpanCount;
    var noteCacheStat = deps.noteCacheStat;
    var createRenderDebugStats = deps.createRenderDebugStats;
    var publishPrewarmDebugSnapshot = deps.publishPrewarmDebugSnapshot;
    var publishRenderDebugSnapshot = deps.publishRenderDebugSnapshot;
    var isHighZoomSettleHoldActive = deps.isHighZoomSettleHoldActive;
    var shouldUseInteractiveDenseBlockPreview = deps.shouldUseInteractiveDenseBlockPreview;
    var shouldFreezeFogDuringZoomInteraction = deps.shouldFreezeFogDuringZoomInteraction;
    var setFogSummary = deps.setFogSummary;
    var formatFogArchiveSummary = deps.formatFogArchiveSummary;
    var resetEditExportState = deps.resetEditExportState;
    var refreshEditExportState = deps.refreshEditExportState;
    var updateUndoRedoButtons = deps.updateUndoRedoButtons;
    var requestShellState = deps.requestShellState || function noop() {};
    var updateTopStatusChips = deps.updateTopStatusChips;
    var updateMapEditDock = deps.updateMapEditDock;
    var attachEditInteractionHandlers = deps.attachEditInteractionHandlers;
    var updateEditOverlayInteractivity = deps.updateEditOverlayInteractivity;
    var logStatus = deps.logStatus || function noop() {};
    var normalizeLngLat = deps.normalizeLngLat;

  function nextFrame() {
    return new Promise(function resolveOnFrame(resolve) {
      global.requestAnimationFrame(function onFrame() {
        resolve();
      });
    });
  }

  function scheduleIdleTask(callback) {
    if (typeof global.requestIdleCallback === "function") {
      return global.requestIdleCallback(callback, { timeout: 120 });
    }
    return global.setTimeout(function onTimeout() {
      callback({
        didTimeout: false,
        timeRemaining: function timeRemaining() {
          return 10;
        },
      });
    }, 24);
  }

  function cancelIdleTask(handle) {
    if (!handle) {
      return;
    }
    if (typeof global.cancelIdleCallback === "function") {
      global.cancelIdleCallback(handle);
      return;
    }
    global.clearTimeout(handle);
  }

  function transformBoundsToGcj02(bounds) {
    var corners = [
      wgs84ToGcj02(bounds.west, bounds.north),
      wgs84ToGcj02(bounds.east, bounds.north),
      wgs84ToGcj02(bounds.west, bounds.south),
      wgs84ToGcj02(bounds.east, bounds.south),
    ];
    var west = Infinity;
    var south = Infinity;
    var east = -Infinity;
    var north = -Infinity;

    corners.forEach(function eachCorner(corner) {
      west = Math.min(west, corner[0]);
      south = Math.min(south, corner[1]);
      east = Math.max(east, corner[0]);
      north = Math.max(north, corner[1]);
    });

    return {
      west: west,
      south: south,
      east: east,
      north: north,
    };
  }

  function iterateVisitedPixelsInBlock(block, callback) {
    for (var row = 0; row < BLOCK_PIXEL_WIDTH; row += 1) {
      var rowOffset = row * 8;
      for (var byteIndex = 0; byteIndex < 8; byteIndex += 1) {
        var value = block.bitmap[rowOffset + byteIndex];
        if (!value) {
          continue;
        }
        for (var bit = 0; bit < 8; bit += 1) {
          if ((value & (0x80 >> bit)) === 0) {
            continue;
          }
          callback(byteIndex * 8 + bit, row);
        }
      }
    }
  }

  function buildOverviewTileBuffer(tile) {
    var points = [];

    tile.blocks.forEach(function eachBlock(block) {
      for (var cellY = 0; cellY < OVERVIEW_BLOCK_DIVISIONS; cellY += 1) {
        var startY = cellY * (BLOCK_PIXEL_WIDTH / OVERVIEW_BLOCK_DIVISIONS);
        for (var cellX = 0; cellX < OVERVIEW_BLOCK_DIVISIONS; cellX += 1) {
          var occupied = false;
          var startX = cellX * (BLOCK_PIXEL_WIDTH / OVERVIEW_BLOCK_DIVISIONS);
          for (
            var subY = startY;
            subY < startY + BLOCK_PIXEL_WIDTH / OVERVIEW_BLOCK_DIVISIONS;
            subY += 1
          ) {
            for (
              var subX = startX;
              subX < startX + BLOCK_PIXEL_WIDTH / OVERVIEW_BLOCK_DIVISIONS;
              subX += 1
            ) {
              var bitOffset = 7 - (subX % 8);
              var byteIndex = Math.floor(subX / 8) + subY * 8;
              if ((block.bitmap[byteIndex] & (1 << bitOffset)) === 0) {
                continue;
              }
              occupied = true;
              break;
            }
            if (occupied) {
              break;
            }
          }
          if (!occupied) {
            continue;
          }
          points.push(
            block.x * OVERVIEW_BLOCK_DIVISIONS + cellX,
            block.y * OVERVIEW_BLOCK_DIVISIONS + cellY
          );
        }
      }
    });

    return Uint16Array.from(points);
  }

  function buildMediumTileBuffer(tile) {
    var points = [];

    tile.blocks.forEach(function eachBlock(block) {
      for (var cellY = 0; cellY < 8; cellY += 1) {
        var rowStart = cellY * 8;
        for (var cellX = 0; cellX < 8; cellX += 1) {
          var occupied = false;
          for (var subY = 0; subY < 8; subY += 1) {
            if (block.bitmap[(rowStart + subY) * 8 + cellX] !== 0) {
              occupied = true;
              break;
            }
          }
          if (!occupied) {
            continue;
          }
          points.push(block.x * 8 + cellX, block.y * 8 + cellY);
        }
      }
    });

    return Uint16Array.from(points);
  }

  function buildDenseTileBuffer(tile) {
    var points = [];

    tile.blocks.forEach(function eachBlock(block) {
      var offsetX = block.x * BLOCK_PIXEL_WIDTH;
      var offsetY = block.y * BLOCK_PIXEL_WIDTH;
      iterateVisitedPixelsInBlock(block, function onPixel(pixelX, pixelY) {
        points.push(offsetX + pixelX, offsetY + pixelY);
      });
    });

    return Uint16Array.from(points);
  }

  function forEachTileBlock(tile, callback) {
    if (!tile || !tile.blocks) {
      return;
    }
    if (Array.isArray(tile.blocks)) {
      tile.blocks.forEach(function eachArrayBlock(block) {
        if (block) {
          callback(block);
        }
      });
      return;
    }
    if (typeof tile.blocks.forEach === "function") {
      tile.blocks.forEach(function eachMapBlock(block) {
        if (block) {
          callback(block);
        }
      });
    }
  }

  function getTileBoundsByMode(tile) {
    if (tile && tile.boundsByMode && tile.boundsByMode.wgs84) {
      return {
        wgs84: tile.boundsByMode.wgs84,
        gcj02: tile.boundsByMode.gcj02 || transformBoundsToGcj02(tile.boundsByMode.wgs84),
      };
    }
    var bounds =
      tile && typeof tile.getBounds === "function"
        ? tile.getBounds()
        : getTileGridBounds(tile.x, tile.y, tile.x, tile.y).wgs84;
    return {
      wgs84: bounds,
      gcj02: transformBoundsToGcj02(bounds),
    };
  }

  function createRenderTileEntry(tile) {
    if (!tile) {
      return null;
    }
    var blocks = [];
    forEachTileBlock(tile, function eachBlock(block) {
      blocks.push({
        key: tile.x + ":" + tile.y + ":" + block.x + ":" + block.y,
        x: block.x,
        y: block.y,
        bitmap: block.bitmap,
      });
    });
    var tileEntry = {
      key: tile.key || tile.x + ":" + tile.y,
      x: tile.x,
      y: tile.y,
      blocks: blocks,
      boundsByMode: getTileBoundsByMode(tile),
      buffers: {
        1: Uint16Array.from([]),
        8: Uint16Array.from([]),
        64: Uint16Array.from([]),
      },
    };
    rebuildTileBuffers(tileEntry);
    return tileEntry;
  }

  function syncModifiedTileEntries(archive, tileKeys) {
    tileKeys.forEach(function eachTileKey(tileKey) {
      var existingEntry = modifiedTileEntries.get(tileKey);
      var hasModifiedTile =
        archive &&
        archive.modifiedTiles &&
        typeof archive.modifiedTiles.has === "function" &&
        archive.modifiedTiles.has(tileKey);
      if (!hasModifiedTile) {
        if (existingEntry && existingEntry.tileEntry) {
          clearTileMaskCachesForEntry(archive, existingEntry.tileEntry);
        }
        modifiedTileEntries.delete(tileKey);
        restoreBaseTileEntryInRenderCache(archive, tileKey);
        return;
      }
      var parts = tileKey.split(":");
      var tileX = parseInt(parts[0], 10);
      var tileY = parseInt(parts[1], 10);
      var effectiveTile = archive.getEffectiveTile(tileX, tileY);
      var tileEntry = createRenderTileEntry(effectiveTile);
      if (tileEntry) {
        registerModifiedTileEntry(archive, tileEntry);
      }
    });
  }

  function cloneBlock(b) {
    return { key: b.key, x: b.x, y: b.y, bitmap: b.bitmap ? b.bitmap.slice() : null };
  }

  function cloneTile(tileEntry) {
    return {
      key: tileEntry.key,
      x: tileEntry.x,
      y: tileEntry.y,
      blocks: tileEntry.blocks.map(cloneBlock),
      boundsByMode: tileEntry.boundsByMode,
      buffers: {
        1: tileEntry.buffers[1] ? tileEntry.buffers[1].slice() : null,
        8: tileEntry.buffers[8] ? tileEntry.buffers[8].slice() : null,
        64: tileEntry.buffers[64] ? tileEntry.buffers[64].slice() : null,
      },
    };
  }

  function rebuildTileBuffers(clonedTileEntry, archive, detailLevel) {
    var fakeTile = { x: clonedTileEntry.x, y: clonedTileEntry.y, blocks: new Map() };
    clonedTileEntry.blocks.forEach(function(b) {
      var blockKey = b.key.split(":").slice(2).join(":");
      fakeTile.blocks.set(blockKey, { x: b.x, y: b.y, bitmap: b.bitmap });
    });
    if (detailLevel === undefined || detailLevel === 1) {
      clonedTileEntry.buffers[1] = buildOverviewTileBuffer(fakeTile);
    }
    if (detailLevel === undefined || detailLevel === 8) {
      clonedTileEntry.buffers[8] = buildMediumTileBuffer(fakeTile);
    }
    if (detailLevel === undefined || detailLevel === 64) {
      clonedTileEntry.buffers[64] = buildDenseTileBuffer(fakeTile);
    }
  }

  function evictTileEntryFromRenderCache(archive, tileKey) {
    if (!archive._tileRenderCache) {
      return;
    }
    var entries = archive._tileRenderCache.tileEntries;
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].key === tileKey) {
        entries.splice(i, 1);
        return;
      }
    }
  }

  function replaceTileEntryInRenderCache(archive, tileEntry) {
    if (!archive || !archive._tileRenderCache || !tileEntry) {
      return;
    }
    var entries = archive._tileRenderCache.tileEntries;
    var replaced = false;
    for (var i = 0; i < entries.length; i += 1) {
      if (entries[i].key === tileEntry.key) {
        entries[i] = tileEntry;
        replaced = true;
        break;
      }
    }
    if (!replaced) {
      entries.push(tileEntry);
    }
    archive._tileRenderCache.overviewMask = buildArchiveOverviewMask(entries);
  }

  function restoreBaseTileEntryInRenderCache(archive, tileKey) {
    if (!archive || !archive._tileRenderCache || !tileKey) {
      return;
    }
    var parts = tileKey.split(":");
    var tileX = parseInt(parts[0], 10);
    var tileY = parseInt(parts[1], 10);
    if (!Number.isFinite(tileX) || !Number.isFinite(tileY)) {
      return;
    }
    var effectiveTile =
      typeof archive.getEffectiveTile === "function"
        ? archive.getEffectiveTile(tileX, tileY)
        : null;
    if (!effectiveTile) {
      evictTileEntryFromRenderCache(archive, tileKey);
      archive._tileRenderCache.overviewMask = buildArchiveOverviewMask(
        archive._tileRenderCache.tileEntries
      );
      return;
    }
    replaceTileEntryInRenderCache(archive, createRenderTileEntry(effectiveTile));
  }

  function clearTileMaskCachesForEntry(archive, tileEntry) {
    var tileMaskCache = getTileMaskCache(archive);
    var blockMaskCache = getBlockMaskCache(archive);
    var pixelBlockCache = getPixelBlockCache(archive);
    [1, 8, 64].forEach(function(dl) {
      tileMaskCache.delete(dl + ":" + tileEntry.key);
    });
    tileEntry.blocks.forEach(function eachBlock(blockEntry) {
      blockMaskCache.delete("block:" + blockEntry.key);
      Array.from(pixelBlockCache.keys()).forEach(function eachKey(key) {
        if (key.indexOf(blockEntry.key) !== -1) {
          pixelBlockCache.delete(key);
        }
      });
    });
  }

  function registerModifiedTileEntry(archive, tileEntry) {
    evictTileEntryFromRenderCache(archive, tileEntry.key);
    if (tileEntry.boundsByMode && tileEntry.boundsByMode.wgs84 && !tileEntry.boundsByMode.gcj02) {
      tileEntry.boundsByMode.gcj02 = transformBoundsToGcj02(tileEntry.boundsByMode.wgs84);
    }
    modifiedTileEntries.set(tileEntry.key, { tileEntry: tileEntry, archive: archive });
    clearTileMaskCachesForEntry(archive, tileEntry);
  }

  function buildTileRenderEntry(tile) {
    var blocks = [];
    tile.blocks.forEach(function eachBlock(block) {
      blocks.push({
        key: tile.x + ":" + tile.y + ":" + block.x + ":" + block.y,
        x: block.x,
        y: block.y,
        bitmap: block.bitmap,
      });
    });
    var bounds = tile.getBounds();
    return {
      key: tile.x + ":" + tile.y,
      x: tile.x,
      y: tile.y,
      blocks: blocks,
      boundsByMode: {
        wgs84: bounds,
        gcj02: transformBoundsToGcj02(bounds),
      },
      buffers: {
        1: buildOverviewTileBuffer(tile),
        8: buildMediumTileBuffer(tile),
        64: buildDenseTileBuffer(tile),
      },
    };
  }

  function getTileGridBounds(minTileX, minTileY, maxTileX, maxTileY) {
    var northWest = global.FOW.tileXYToLngLat(minTileX, minTileY);
    var southEast = global.FOW.tileXYToLngLat(maxTileX + 1, maxTileY + 1);
    var wgs84Bounds = {
      west: Math.min(northWest[0], southEast[0]),
      south: Math.min(northWest[1], southEast[1]),
      east: Math.max(northWest[0], southEast[0]),
      north: Math.max(northWest[1], southEast[1]),
    };
    return {
      wgs84: wgs84Bounds,
      gcj02: transformBoundsToGcj02(wgs84Bounds),
    };
  }

  async function prepareArchiveTileRenderCache(archive) {
    if (archive._tileRenderCache) {
      return archive._tileRenderCache;
    }
    if (archive._tileRenderCachePromise) {
      return archive._tileRenderCachePromise;
    }

    archive._tileRenderCachePromise = (async function buildTileCache() {
      var tileEntries = [];
      var processed = 0;
      var total = Math.max(1, archive.tileCount);

      for (var tile of archive.tiles.values()) {
        tileEntries.push(buildTileRenderEntry(tile));
        processed += 1;
        if (processed % 4 === 0) {
          setFogSummary(
            "正在准备迷雾瓦片 " + processed + " / " + total + "...",
            true
          );
          await nextFrame();
        }
      }

      archive._tileRenderCache = {
        tileEntries: tileEntries,
        overviewMask: buildArchiveOverviewMask(tileEntries),
      };
      archive._tileMaskCache = new Map();
      archive._blockMaskCache = new Map();
      archive._pixelBlockCache = new Map();
      archive._tileRenderCachePromise = null;
      return archive._tileRenderCache;
    })();

    return archive._tileRenderCachePromise;
  }

  function getArchiveRenderCache(archive, coordinateMode) {
    if (!archive._tileRenderCache) {
      return null;
    }

    return {
      tileEntries: archive._tileRenderCache.tileEntries,
      coordinateMode: coordinateMode,
    };
  }

  function getMapBoundsObject(bounds) {
    return {
      west: bounds.getSouthWest().lng,
      south: bounds.getSouthWest().lat,
      east: bounds.getNorthEast().lng,
      north: bounds.getNorthEast().lat,
    };
  }

  function boundsIntersect(a, b) {
    return !(
      a.west > b.east ||
      a.east < b.west ||
      a.south > b.north ||
      a.north < b.south
    );
  }

  function getVisibleTileEntries(renderCache, boundsObject) {
    if (!renderCache) {
      return [];
    }
    var mode = renderCache.coordinateMode;
    return renderCache.tileEntries.filter(function onlyVisible(tileEntry) {
      if (modifiedTileEntries.has(tileEntry.key)) return false;
      return boundsIntersect(tileEntry.boundsByMode[mode], boundsObject);
    });
  }

  function getDetailLevel(zoom) {
    if (zoom <= 7) {
      return 1;
    }
    if (zoom <= 10) {
      return 8;
    }
    return 64;
  }

  function smoothStep(edge0, edge1, value) {
    if (RenderPlanning.smoothStep) {
      return RenderPlanning.smoothStep(edge0, edge1, value);
    }
    if (value <= edge0) {
      return 0;
    }
    if (value >= edge1) {
      return 1;
    }
    var t = (value - edge0) / (edge1 - edge0);
    return t * t * (3 - 2 * t);
  }

  function getRenderPasses(zoom) {
    if (RenderPlanning.getRenderPasses) {
      return RenderPlanning.getRenderPasses(zoom);
    }
    if (zoom < ZOOM_BLEND_STOPS.overviewStart) {
      return [{ detailLevel: 1, alpha: 1 }];
    }
    if (zoom < ZOOM_BLEND_STOPS.overviewEnd) {
      var overviewMix = smoothStep(
        ZOOM_BLEND_STOPS.overviewStart,
        ZOOM_BLEND_STOPS.overviewEnd,
        zoom
      );
      return [
        { detailLevel: 1, alpha: 1 - overviewMix },
        { detailLevel: 8, alpha: overviewMix },
      ];
    }
    if (zoom < ZOOM_BLEND_STOPS.mediumStart) {
      return [{ detailLevel: 8, alpha: 1 }];
    }
    if (zoom < ZOOM_BLEND_STOPS.mediumEnd) {
      var mediumMix = smoothStep(
        ZOOM_BLEND_STOPS.mediumStart,
        ZOOM_BLEND_STOPS.mediumEnd,
        zoom
      );
      return [
        { detailLevel: 8, alpha: 1 - mediumMix },
        { detailLevel: 64, alpha: mediumMix },
      ];
    }
    if (zoom < ZOOM_BLEND_STOPS.blockStart) {
      return [{ detailLevel: 64, alpha: 1, renderKind: "tile" }];
    }
    if (zoom < ZOOM_BLEND_STOPS.blockEnd) {
      var blockMix = smoothStep(
        ZOOM_BLEND_STOPS.blockStart,
        ZOOM_BLEND_STOPS.blockEnd,
        zoom
      );
      return [
        { detailLevel: 64, alpha: 1 - blockMix, renderKind: "tile" },
        { detailLevel: 64, alpha: blockMix, renderKind: "block" },
      ];
    }
    return [{ detailLevel: 64, alpha: 1, renderKind: "block" }];
  }

  function getInteractiveRenderPasses(zoom) {
    if (RenderPlanning.getInteractiveRenderPasses) {
      return RenderPlanning.getInteractiveRenderPasses(zoom);
    }
    if (zoom <= 8.5) {
      return [{ detailLevel: 1, alpha: 1, renderKind: "tile" }];
    }
    if (zoom <= ZOOM_BLEND_STOPS.mediumEnd) {
      return [{ detailLevel: 8, alpha: 1, renderKind: "tile" }];
    }
    return [{ detailLevel: 64, alpha: 1, renderKind: "tile" }];
  }

  function hasBlockRenderPass(passes) {
    if (RenderPlanning.hasBlockRenderPass) {
      return RenderPlanning.hasBlockRenderPass(passes);
    }
    return passes.some(function hasDenseBlockPass(pass) {
      return pass.detailLevel === 64 && pass.renderKind === "block";
    });
  }

  function getPrewarmTileLimitForPasses(passes) {
    if (RenderPlanning.getPrewarmTileLimitForPasses) {
      return RenderPlanning.getPrewarmTileLimitForPasses(passes);
    }
    return hasBlockRenderPass(passes) ? 12 : PREWARM_TILE_LIMIT;
  }

  function getPrewarmBlockLimitForAggregation(aggregation) {
    if (RenderPlanning.getPrewarmBlockLimitForAggregation) {
      return RenderPlanning.getPrewarmBlockLimitForAggregation(aggregation);
    }
    if (!aggregation) {
      return PREWARM_BLOCK_LIMIT;
    }
    if (aggregation.usePrecisePixelGrid || aggregation.span === 1) {
      return 48;
    }
    if (aggregation.span === 2) {
      return 84;
    }
    if (aggregation.span === 4) {
      return 140;
    }
    return PREWARM_BLOCK_LIMIT;
  }

  function getPrewarmSliceLimitForAggregation(aggregation) {
    if (RenderPlanning.getPrewarmSliceLimitForAggregation) {
      return RenderPlanning.getPrewarmSliceLimitForAggregation(aggregation);
    }
    if (!aggregation) {
      return PREWARM_SLICE_TASK_LIMIT;
    }
    if (aggregation.usePrecisePixelGrid || aggregation.span === 1) {
      return 6;
    }
    if (aggregation.span === 2) {
      return 8;
    }
    if (aggregation.span === 4) {
      return 12;
    }
    return PREWARM_SLICE_TASK_LIMIT;
  }

  function getPrewarmStartDelayForPasses(passes) {
    if (RenderPlanning.getPrewarmStartDelayForPasses) {
      return RenderPlanning.getPrewarmStartDelayForPasses(passes);
    }
    return hasBlockRenderPass(passes) ? 120 : PREWARM_START_DELAY_MS;
  }

  function buildArchiveOverviewMask(tileEntries) {
    if (!tileEntries || tileEntries.length === 0) {
      return null;
    }

    var minTileX = Infinity;
    var minTileY = Infinity;
    var maxTileX = -Infinity;
    var maxTileY = -Infinity;

    tileEntries.forEach(function eachTile(tileEntry) {
      minTileX = Math.min(minTileX, tileEntry.x);
      minTileY = Math.min(minTileY, tileEntry.y);
      maxTileX = Math.max(maxTileX, tileEntry.x);
      maxTileY = Math.max(maxTileY, tileEntry.y);
    });

    var chunkMap = new Map();

    tileEntries.forEach(function eachTile(tileEntry) {
      var chunkX = Math.floor((tileEntry.x - minTileX) / OVERVIEW_CHUNK_TILE_SPAN);
      var chunkY = Math.floor((tileEntry.y - minTileY) / OVERVIEW_CHUNK_TILE_SPAN);
      var chunkKey = chunkX + ":" + chunkY;
      if (!chunkMap.has(chunkKey)) {
        chunkMap.set(chunkKey, {
          chunkX: chunkX,
          chunkY: chunkY,
          minTileX: minTileX + chunkX * OVERVIEW_CHUNK_TILE_SPAN,
          minTileY: minTileY + chunkY * OVERVIEW_CHUNK_TILE_SPAN,
          tiles: [],
        });
      }
      chunkMap.get(chunkKey).tiles.push(tileEntry);
    });

    var chunks = Array.from(chunkMap.values()).map(function buildChunk(chunk) {
      var chunkMaxTileX = chunk.minTileX;
      var chunkMaxTileY = chunk.minTileY;
      chunk.tiles.forEach(function eachTile(tileEntry) {
        chunkMaxTileX = Math.max(chunkMaxTileX, tileEntry.x);
        chunkMaxTileY = Math.max(chunkMaxTileY, tileEntry.y);
      });

      var canvas = document.createElement("canvas");
      canvas.width =
        (chunkMaxTileX - chunk.minTileX + 1) * TILE_MASK_SIZES[1];
      canvas.height =
        (chunkMaxTileY - chunk.minTileY + 1) * TILE_MASK_SIZES[1];
      var ctx = getCanvas2DContext(canvas);

      chunk.tiles.forEach(function eachTile(tileEntry) {
        var tileMask = buildTileMaskCanvas(tileEntry, 1);
        ctx.drawImage(
          tileMask,
          (tileEntry.x - chunk.minTileX) * TILE_MASK_SIZES[1],
          (tileEntry.y - chunk.minTileY) * TILE_MASK_SIZES[1]
        );
      });

      return {
        key: chunk.chunkX + ":" + chunk.chunkY,
        canvas: canvas,
        minTileX: chunk.minTileX,
        minTileY: chunk.minTileY,
        maxTileX: chunkMaxTileX,
        maxTileY: chunkMaxTileY,
        boundsByMode: getTileGridBounds(
          chunk.minTileX,
          chunk.minTileY,
          chunkMaxTileX,
          chunkMaxTileY
        ),
      };
    });

    return {
      chunks: chunks,
      minTileX: minTileX,
      minTileY: minTileY,
      maxTileX: maxTileX,
      maxTileY: maxTileY,
      boundsByMode: getTileGridBounds(minTileX, minTileY, maxTileX, maxTileY),
    };
  }

  function getTileMaskCache(archive) {
    archive._tileMaskCache = archive._tileMaskCache || new Map();
    return archive._tileMaskCache;
  }

  function getBlockMaskCache(archive) {
    archive._blockMaskCache = archive._blockMaskCache || new Map();
    return archive._blockMaskCache;
  }

  function getPixelBlockCache(archive) {
    archive._pixelBlockCache = archive._pixelBlockCache || new Map();
    return archive._pixelBlockCache;
  }

  function hasVisitedPixelsInBlockCell(blockEntry, startX, startY, span) {
    var endY = Math.min(BLOCK_PIXEL_WIDTH, startY + span);
    var endX = Math.min(BLOCK_PIXEL_WIDTH, startX + span);
    for (var pixelY = startY; pixelY < endY; pixelY += 1) {
      var rowOffset = pixelY * 8;
      for (var pixelX = startX; pixelX < endX; pixelX += 1) {
        var value = blockEntry.bitmap[rowOffset + Math.floor(pixelX / 8)];
        if ((value & (0x80 >> (pixelX % 8))) !== 0) {
          return true;
        }
      }
    }
    return false;
  }

  function getMipBlockFillInset(aggregationSpan, scale, useGridGap) {
    if (aggregationSpan === 1 && useGridGap) {
      return scale >= 4 ? 1 : 0;
    }
    return 0;
  }

  function buildMipBlockCanvas(blockEntry, aggregationSpan, useGridGap) {
    var span = Math.max(1, Math.min(BLOCK_PIXEL_WIDTH, aggregationSpan || 1));
    var cellsPerSide = Math.max(1, Math.ceil(BLOCK_PIXEL_WIDTH / span));
    var canvas = document.createElement("canvas");
    canvas.width = BLOCK_MASK_SIZE;
    canvas.height = BLOCK_MASK_SIZE;
    var ctx = getCanvas2DContext(canvas, { willReadFrequently: true });
    var image = ctx.createImageData(BLOCK_MASK_SIZE, BLOCK_MASK_SIZE);
    var data = image.data;
    var scale = BLOCK_MASK_SIZE / cellsPerSide;
    var inset = getMipBlockFillInset(span, scale, useGridGap);

    for (var cellY = 0; cellY < cellsPerSide; cellY += 1) {
      for (var cellX = 0; cellX < cellsPerSide; cellX += 1) {
        var startX = cellX * span;
        var startY = cellY * span;
        if (startX >= BLOCK_PIXEL_WIDTH || startY >= BLOCK_PIXEL_WIDTH) {
          continue;
        }
        if (
          !hasVisitedPixelsInBlockCell(
            blockEntry,
            startX,
            startY,
            span
          )
        ) {
          continue;
        }
        var drawLeft = Math.round(cellX * scale);
        var drawTop = Math.round(cellY * scale);
        var drawRight = Math.round((cellX + 1) * scale);
        var drawBottom = Math.round((cellY + 1) * scale);
        var fillRight = Math.max(drawLeft + 1, drawRight - inset);
        var fillBottom = Math.max(drawTop + 1, drawBottom - inset);
        for (var drawY = drawTop; drawY < fillBottom; drawY += 1) {
          for (var drawX = drawLeft; drawX < fillRight; drawX += 1) {
            var offset =
              (drawY * BLOCK_MASK_SIZE + drawX) * 4;
            data[offset] = EXPLORED_OVERLAY_RED;
            data[offset + 1] = EXPLORED_OVERLAY_GREEN;
            data[offset + 2] = EXPLORED_OVERLAY_BLUE;
            data[offset + 3] = 255;
          }
        }
      }
    }

    ctx.putImageData(image, 0, 0);
    return canvas;
  }

  function touchLruCache(cache, limit, key, value) {
    if (cache.has(key)) {
      cache.delete(key);
    }
    cache.set(key, value);
    while (cache.size > limit) {
      var oldestKey = cache.keys().next().value;
      cache.delete(oldestKey);
    }
  }

  function getMaskBrush(detailLevel) {
    if (detailLevel === 1) {
      return { radius: 1.45, blur: 0, strength: 255, hard: true };
    }
    if (detailLevel === 8) {
      return { radius: 1.6, blur: 0.3, strength: 255, hard: false };
    }
    return { radius: 1.05, blur: 0, strength: 255, hard: true };
  }

  function stampMaskAlpha(data, rasterSize, px, py, brush) {
    var radius = brush.radius;
    var ceilRadius = Math.ceil(radius + 0.5);

    for (var dy = -ceilRadius; dy <= ceilRadius; dy += 1) {
      var drawY = py + dy;
      if (drawY < 0 || drawY >= rasterSize) {
        continue;
      }
      for (var dx = -ceilRadius; dx <= ceilRadius; dx += 1) {
        var drawX = px + dx;
        if (drawX < 0 || drawX >= rasterSize) {
          continue;
        }
        var distance = Math.sqrt(dx * dx + dy * dy);
        if (distance > radius) {
          continue;
        }
        var alpha = brush.hard
          ? brush.strength
          : Math.round(
              brush.strength *
                Math.pow(Math.max(0, 1 - distance / (radius + 0.35)), 2)
            );
        var offset = (drawY * rasterSize + drawX) * 4;
        if (alpha > data[offset + 3]) {
          data[offset] = EXPLORED_OVERLAY_RED;
          data[offset + 1] = EXPLORED_OVERLAY_GREEN;
          data[offset + 2] = EXPLORED_OVERLAY_BLUE;
          data[offset + 3] = alpha;
        }
      }
    }
  }

  function buildTileMaskCanvas(tileEntry, detailLevel) {
    var logicalGridSize = TILE_RENDER_LEVELS[detailLevel];
    var rasterSize = TILE_MASK_SIZES[detailLevel];
    var sourceCanvas = document.createElement("canvas");
    sourceCanvas.width = rasterSize;
    sourceCanvas.height = rasterSize;

    var sourceCtx = getCanvas2DContext(sourceCanvas, { willReadFrequently: true });
    var image = sourceCtx.createImageData(rasterSize, rasterSize);
    var data = image.data;
    var points = tileEntry.buffers[detailLevel];
    var scale = rasterSize / logicalGridSize;
    var brush = getMaskBrush(detailLevel);

    for (var index = 0; index < points.length; index += 2) {
      var px = Math.max(
        0,
        Math.min(rasterSize - 1, Math.floor((points[index] + 0.5) * scale))
      );
      var py = Math.max(
        0,
        Math.min(rasterSize - 1, Math.floor((points[index + 1] + 0.5) * scale))
      );
      stampMaskAlpha(data, rasterSize, px, py, brush);
    }

    sourceCtx.putImageData(image, 0, 0);

    var canvas = document.createElement("canvas");
    canvas.width = rasterSize;
    canvas.height = rasterSize;
    var ctx = getCanvas2DContext(canvas);
    ctx.clearRect(0, 0, rasterSize, rasterSize);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(sourceCanvas, 0, 0);

    return canvas;
  }

  function buildBlockMaskCanvas(blockEntry) {
    var sourceCanvas = document.createElement("canvas");
    sourceCanvas.width = BLOCK_MASK_SIZE;
    sourceCanvas.height = BLOCK_MASK_SIZE;
    var sourceCtx = getCanvas2DContext(sourceCanvas, { willReadFrequently: true });
    var image = sourceCtx.createImageData(BLOCK_MASK_SIZE, BLOCK_MASK_SIZE);
    var data = image.data;
    var scale = BLOCK_MASK_SIZE / BLOCK_PIXEL_WIDTH;
    var brush = { radius: 3.1, blur: 0, strength: 255, hard: true };

    for (var row = 0; row < BLOCK_PIXEL_WIDTH; row += 1) {
      var rowOffset = row * 8;
      for (var byteIndex = 0; byteIndex < 8; byteIndex += 1) {
        var value = blockEntry.bitmap[rowOffset + byteIndex];
        if (!value) {
          continue;
        }
        for (var bit = 0; bit < 8; bit += 1) {
          if ((value & (0x80 >> bit)) === 0) {
            continue;
          }
          stampMaskAlpha(
            data,
            BLOCK_MASK_SIZE,
            Math.floor((byteIndex * 8 + bit + 0.5) * scale),
            Math.floor((row + 0.5) * scale),
            brush
          );
        }
      }
    }

    sourceCtx.putImageData(image, 0, 0);

    var canvas = document.createElement("canvas");
    canvas.width = BLOCK_MASK_SIZE;
    canvas.height = BLOCK_MASK_SIZE;
    var ctx = getCanvas2DContext(canvas);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(sourceCanvas, 0, 0);
    return canvas;
  }

  function buildPixelBlockCanvas(blockEntry) {
    return buildMipBlockCanvas(blockEntry, 1, true);
  }

  function getOrCreateTileMask(archive, tileEntry, detailLevel) {
    var stats = arguments.length > 3 ? arguments[3] : null;
    var cache = getTileMaskCache(archive);
    var key = detailLevel + ":" + tileEntry.key;
    var cached = cache.get(key);
    if (cached) {
      noteCacheStat(stats, "tileMask", true);
      touchLruCache(cache, MAX_TILE_MASK_CACHE, key, cached);
      return cached;
    }

    noteCacheStat(stats, "tileMask", false);
    var canvas = buildTileMaskCanvas(tileEntry, detailLevel);
    touchLruCache(cache, MAX_TILE_MASK_CACHE, key, canvas);
    return canvas;
  }

  function getOrCreateBlockMask(archive, blockEntry) {
    var cache = getBlockMaskCache(archive);
    var key = "block:" + blockEntry.key;
    var cached = cache.get(key);
    if (cached) {
      touchLruCache(cache, MAX_BLOCK_MASK_CACHE, key, cached);
      return cached;
    }

    var canvas = buildBlockMaskCanvas(blockEntry);
    touchLruCache(cache, MAX_BLOCK_MASK_CACHE, key, canvas);
    return canvas;
  }

  function getOrCreatePixelBlock(archive, blockEntry) {
    var stats = arguments.length > 2 ? arguments[2] : null;
    var cache = getPixelBlockCache(archive);
    var key = "pixel:" + blockEntry.key;
    var cached = cache.get(key);
    if (cached) {
      noteCacheStat(stats, "mipBlock", true);
      touchLruCache(cache, MAX_PIXEL_BLOCK_CACHE, key, cached);
      return cached;
    }

    noteCacheStat(stats, "mipBlock", false);
    var canvas = buildPixelBlockCanvas(blockEntry);
    touchLruCache(cache, MAX_PIXEL_BLOCK_CACHE, key, canvas);
    return canvas;
  }

  function getOrCreateMipBlock(archive, blockEntry, aggregationSpan, useGridGap) {
    var stats = arguments.length > 4 ? arguments[4] : null;
    if (aggregationSpan === 1 && useGridGap) {
      return getOrCreatePixelBlock(archive, blockEntry, stats);
    }
    var cache = getPixelBlockCache(archive);
    var key =
      "mip:" +
      aggregationSpan +
      ":" +
      (useGridGap ? "grid:" : "solid:") +
      blockEntry.key;
    var cached = cache.get(key);
    if (cached) {
      noteCacheStat(stats, "mipBlock", true);
      touchLruCache(cache, MAX_PIXEL_BLOCK_CACHE, key, cached);
      return cached;
    }

    noteCacheStat(stats, "mipBlock", false);
    var canvas = buildMipBlockCanvas(blockEntry, aggregationSpan, useGridGap);
    touchLruCache(cache, MAX_PIXEL_BLOCK_CACHE, key, canvas);
    return canvas;
  }

  function getBlockAggregationSpanForLogicalPixelSize(logicalPixelSize) {
    if (RenderPlanning.getBlockAggregationSpanForLogicalPixelSize) {
      return RenderPlanning.getBlockAggregationSpanForLogicalPixelSize(logicalPixelSize);
    }
    if (logicalPixelSize >= 6) {
      return 1;
    }
    if (logicalPixelSize >= 3) {
      return 2;
    }
    if (logicalPixelSize >= 1.5) {
      return 4;
    }
    return 8;
  }

  function getBlockAggregationSpan(blockScreenWidth, blockScreenHeight) {
    return getBlockAggregationSpanForLogicalPixelSize(
      Math.min(blockScreenWidth, blockScreenHeight) / BLOCK_PIXEL_WIDTH
    );
  }

  function shouldPromoteBlockSpan(currentSpan, logicalPixelSize) {
    if (RenderPlanning.shouldPromoteBlockSpan) {
      return RenderPlanning.shouldPromoteBlockSpan(currentSpan, logicalPixelSize);
    }
    if (currentSpan === 8) {
      return logicalPixelSize >= 1.5 + BLOCK_AGGREGATION_HYSTERESIS;
    }
    if (currentSpan === 4) {
      return logicalPixelSize >= 3 + BLOCK_AGGREGATION_HYSTERESIS;
    }
    if (currentSpan === 2) {
      return logicalPixelSize >= 6 + BLOCK_AGGREGATION_HYSTERESIS;
    }
    return false;
  }

  function shouldDemoteBlockSpan(currentSpan, logicalPixelSize) {
    if (RenderPlanning.shouldDemoteBlockSpan) {
      return RenderPlanning.shouldDemoteBlockSpan(currentSpan, logicalPixelSize);
    }
    if (currentSpan === 1) {
      return logicalPixelSize < 6 - BLOCK_AGGREGATION_HYSTERESIS;
    }
    if (currentSpan === 2) {
      return logicalPixelSize < 3 - BLOCK_AGGREGATION_HYSTERESIS;
    }
    if (currentSpan === 4) {
      return logicalPixelSize < 1.5 - BLOCK_AGGREGATION_HYSTERESIS;
    }
    return false;
  }

  function getFinerBlockSpan(span) {
    if (RenderPlanning.getFinerBlockSpan) {
      return RenderPlanning.getFinerBlockSpan(span);
    }
    if (span === 8) {
      return 4;
    }
    if (span === 4) {
      return 2;
    }
    if (span === 2) {
      return 1;
    }
    return 1;
  }

  function getCoarserBlockSpan(span) {
    if (RenderPlanning.getCoarserBlockSpan) {
      return RenderPlanning.getCoarserBlockSpan(span);
    }
    if (span === 1) {
      return 2;
    }
    if (span === 2) {
      return 4;
    }
    if (span === 4) {
      return 8;
    }
    return 8;
  }

  function getVisibleTileForBlockAggregation(visibleTiles) {
    if (!visibleTiles || visibleTiles.length === 0) {
      return null;
    }
    return visibleTiles[Math.floor(visibleTiles.length / 2)];
  }

  function resolveOverlayBlockAggregation(overlay, renderCache, visibleTiles, renderKind) {
    var sampleTile = getVisibleTileForBlockAggregation(visibleTiles);
    var fallbackSpan = overlay.lastBlockAggregationSpan || 8;
    var aggregation = {
      span: fallbackSpan,
      logicalPixelSize: 0,
      usePrecisePixelGrid: false,
    };

    if (!sampleTile) {
      aggregation.usePrecisePixelGrid =
        aggregation.span === 1 && shouldUsePrecisePixelGrid(overlay, renderKind);
      return aggregation;
    }

    var tileRect = getTileScreenRect(
      overlay.map,
      sampleTile.boundsByMode[renderCache.coordinateMode]
    );
    var logicalPixelSize =
      Math.min(tileRect.width / TILE_BLOCK_WIDTH, tileRect.height / TILE_BLOCK_WIDTH) /
      BLOCK_PIXEL_WIDTH;
    var span = RenderPlanning.resolveStableBlockSpan
      ? RenderPlanning.resolveStableBlockSpan(
          overlay.lastBlockAggregationSpan,
          logicalPixelSize
        )
      : overlay.lastBlockAggregationSpan ||
        getBlockAggregationSpanForLogicalPixelSize(logicalPixelSize);

    if (!RenderPlanning.resolveStableBlockSpan) {
      while (shouldPromoteBlockSpan(span, logicalPixelSize)) {
        span = getFinerBlockSpan(span);
      }
      while (shouldDemoteBlockSpan(span, logicalPixelSize)) {
        span = getCoarserBlockSpan(span);
      }
    }

    overlay.lastBlockAggregationSpan = span;
    overlay.lastBlockLogicalPixelSize = logicalPixelSize;
    aggregation.span = span;
    aggregation.logicalPixelSize = logicalPixelSize;
    aggregation.usePrecisePixelGrid =
      span === 1 && shouldUsePrecisePixelGrid(overlay, renderKind);
    return aggregation;
  }

  function shouldUsePrecisePixelGrid(overlay, renderKind) {
    return (
      !!overlay &&
      !!overlay.map &&
      renderKind === "block" &&
      overlay.map.getZoom() >= PRECISE_PIXEL_GRID_START_ZOOM
    );
  }

  function shouldUsePrecisePixelPreview() {
    return !!state.map && state.editMode && state.map.getZoom() >= ZOOM_BLEND_STOPS.blockEnd;
  }

  function getMapBoundsForArchive(archive, coordinateMode) {
    var west = archive.bounds.west;
    var south = archive.bounds.south;
    var east = archive.bounds.east;
    var north = archive.bounds.north;

    if (coordinateMode === "gcj02") {
      var southWest = wgs84ToGcj02(west, south);
      var northEast = wgs84ToGcj02(east, north);
      west = southWest[0];
      south = southWest[1];
      east = northEast[0];
      north = northEast[1];
    }

    return {
      west: west,
      south: south,
      east: east,
      north: north,
    };
  }

  function getPointSize(zoom, renderMode, detailLevel) {
    var size = renderMode === "fog" ? 1.45 : 1.15;

    if (detailLevel === 1) {
      size += zoom / 6;
    } else if (detailLevel === 8) {
      size += Math.max(0, zoom - 7) / 3;
    } else if (zoom > 14) {
      size *= Math.pow(2, Math.min(zoom - 14, 2));
    }

    if (renderMode === "fog") {
      size *= detailLevel === 1 ? 1.55 : detailLevel === 8 ? 1.15 : 1;
    } else {
      size *= detailLevel === 1 ? 1.2 : 1;
    }

    return Math.max(1, size);
  }

  function getRouteBaseColor(candidate) {
    if (candidate && candidate.mode === "walking") {
      return "#1b8a74";
    }
    if (candidate && candidate.mode === "transfer") {
      return "#7a56d8";
    }
    return "#1677ff";
  }

  function getRouteHighlightColor(candidate) {
    if (candidate && candidate.mode === "walking") {
      return "#5fe0bf";
    }
    if (candidate && candidate.mode === "transfer") {
      return "#b292ff";
    }
    return "#58a6ff";
  }

  function getPointSprite(devicePixelRatio, zoom, renderMode, opacity, detailLevel) {
    var baseRadius = getPointSize(zoom, renderMode, detailLevel);
    var radius = baseRadius * devicePixelRatio;
    var size = Math.max(4, Math.ceil(radius * 4));
    var canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    var ctx = getCanvas2DContext(canvas);
    var center = size / 2;

    ctx.beginPath();
    ctx.arc(center, center, radius, 0, Math.PI * 2);
    if (renderMode === "fog") {
      ctx.fillStyle = "rgba(0,0,0," + Math.max(0.18, opacity * 0.6) + ")";
    } else {
      ctx.fillStyle =
        "rgba(" +
        EXPLORED_OVERLAY_RED +
        "," +
        EXPLORED_OVERLAY_GREEN +
        "," +
        EXPLORED_OVERLAY_BLUE +
        "," +
        Math.max(0.84, opacity) +
        ")";
    }
    ctx.fill();

    return {
      canvas: canvas,
      radius: radius,
    };
  }

  function projectLngLatToScreen(map, lng, lat) {
    var screenPoint = map.lngLatToContainer(new global.AMap.LngLat(lng, lat));
    return {
      x: typeof screenPoint.x === "number" ? screenPoint.x : screenPoint.getX(),
      y: typeof screenPoint.y === "number" ? screenPoint.y : screenPoint.getY(),
    };
  }

  function getTileScreenRect(map, tileBounds) {
    var topLeft = projectLngLatToScreen(map, tileBounds.west, tileBounds.north);
    var bottomRight = projectLngLatToScreen(map, tileBounds.east, tileBounds.south);
    var x = Math.min(topLeft.x, bottomRight.x);
    var y = Math.min(topLeft.y, bottomRight.y);
    var width = Math.abs(bottomRight.x - topLeft.x);
    var height = Math.abs(bottomRight.y - topLeft.y);

    return {
      x: x,
      y: y,
      width: width,
      height: height,
    };
  }

  function renderOverviewMask(overlay, renderCache, width, height) {
    var overviewMask = overlay.archive._tileRenderCache.overviewMask;
    if (!overviewMask || !overviewMask.chunks || overviewMask.chunks.length === 0) {
      return;
    }

    var mapBounds = getMapBoundsObject(overlay.map.getBounds());
    overviewMask.chunks.forEach(function eachChunk(chunk) {
      if (!boundsIntersect(chunk.boundsByMode[renderCache.coordinateMode], mapBounds)) {
        return;
      }

      var rect = getTileScreenRect(
        overlay.map,
        chunk.boundsByMode[renderCache.coordinateMode]
      );

      if (
        rect.width <= 0 ||
        rect.height <= 0 ||
        rect.x > width + 4 ||
        rect.y > height + 4 ||
        rect.x + rect.width < -4 ||
        rect.y + rect.height < -4
      ) {
        return;
      }

      var destLeft = Math.max(0, rect.x);
      var destTop = Math.max(0, rect.y);
      var destRight = Math.min(width, rect.x + rect.width);
      var destBottom = Math.min(height, rect.y + rect.height);
      var destWidth = destRight - destLeft;
      var destHeight = destBottom - destTop;
      if (destWidth <= 0 || destHeight <= 0) {
        return;
      }

      var scaleX = chunk.canvas.width / rect.width;
      var scaleY = chunk.canvas.height / rect.height;
      var sourceX = Math.max(0, (destLeft - rect.x) * scaleX);
      var sourceY = Math.max(0, (destTop - rect.y) * scaleY);
      var sourceWidth = Math.min(chunk.canvas.width - sourceX, destWidth * scaleX);
      var sourceHeight = Math.min(chunk.canvas.height - sourceY, destHeight * scaleY);

      overlay.ctx.drawImage(
        chunk.canvas,
        sourceX,
        sourceY,
        sourceWidth,
        sourceHeight,
        destLeft,
        destTop,
        destWidth,
        destHeight
      );
    });
  }

  function renderDenseBlocks(
    overlay,
    renderCache,
    visibleTiles,
    width,
    height,
    renderKind,
    renderStats
  ) {
    var map = overlay.map;
    var aggregation = resolveOverlayBlockAggregation(
      overlay,
      renderCache,
      visibleTiles,
      renderKind
    );

    if (renderStats) {
      renderStats.blockAggregationSpan = aggregation.span;
      renderStats.blockLogicalPixelSize = aggregation.logicalPixelSize;
    }

    visibleTiles.forEach(function eachTile(tileEntry) {
      var tileRect = getTileScreenRect(
        map,
        tileEntry.boundsByMode[renderCache.coordinateMode]
      );
      if (tileRect.width <= 0 || tileRect.height <= 0) {
        return;
      }

      var blockWidth = tileRect.width / TILE_BLOCK_WIDTH;
      var blockHeight = tileRect.height / TILE_BLOCK_WIDTH;

      tileEntry.blocks.forEach(function eachBlock(blockEntry) {
        var blockX = tileRect.x + blockEntry.x * blockWidth;
        var blockY = tileRect.y + blockEntry.y * blockHeight;
        if (
          blockX > width + 4 ||
          blockY > height + 4 ||
          blockX + blockWidth < -4 ||
          blockY + blockHeight < -4
        ) {
          return;
        }

        var blockMask = getOrCreateMipBlock(
          overlay.archive,
          blockEntry,
          aggregation.span,
          aggregation.usePrecisePixelGrid,
          renderStats
        );
        if (renderStats) {
          renderStats.blockDrawCount += 1;
          noteSpanCount(renderStats, aggregation.span);
        }
        overlay.ctx.drawImage(
          blockMask,
          blockX,
          blockY,
          blockWidth,
          blockHeight
        );
      });
    });
  }

  function buildPrewarmPlanForOverlay(overlay) {
    if (!overlay.archive || !overlay.archive._tileRenderCache) {
      return null;
    }

    var renderCache = getArchiveRenderCache(
      overlay.archive,
      refs.fogCoordinateMode.value
    );
    if (!renderCache) {
      return null;
    }
    var zoom = overlay.map.getZoom();
    var passes = getRenderPasses(zoom);
    var visibleTiles = getVisibleTileEntries(
      renderCache,
      getMapBoundsObject(overlay.map.getBounds())
    ).slice(0, getPrewarmTileLimitForPasses(passes));
    var tasks = [];
    var seenTileTask = new Set();
    var tileTaskCount = 0;
    var mipBlockTaskCount = 0;
    var blockAggregation = null;

    passes.forEach(function eachPass(pass) {
      if (pass.detailLevel === 1) {
        return;
      }
      visibleTiles.forEach(function eachTile(tileEntry) {
        var taskKey = pass.detailLevel + ":" + tileEntry.key;
        if (seenTileTask.has(taskKey)) {
          return;
        }
        seenTileTask.add(taskKey);
        tasks.push({
          kind: "tile",
          detailLevel: pass.detailLevel,
          tileEntry: tileEntry,
        });
        tileTaskCount += 1;
      });
    });

    if (hasBlockRenderPass(passes)) {
      var blockTasks = 0;
      blockAggregation = resolveOverlayBlockAggregation(
        overlay,
        renderCache,
        visibleTiles,
        "block"
      );
      var blockTaskLimit = getPrewarmBlockLimitForAggregation(blockAggregation);
      visibleTiles.forEach(function eachTile(tileEntry) {
        tileEntry.blocks.forEach(function eachBlock(blockEntry) {
          if (blockTasks >= blockTaskLimit) {
            return;
          }
          tasks.push({
            kind: "mip-block",
            blockEntry: blockEntry,
            aggregationSpan: blockAggregation.span,
            useGridGap: blockAggregation.usePrecisePixelGrid,
          });
          blockTasks += 1;
          mipBlockTaskCount += 1;
        });
      });
    }

    var prewarmBudget = describePrewarmBudget(passes, blockAggregation);
    var focusRange = getRenderStabilityFocusRange(zoom, null);

    return {
      tasks: tasks,
      sliceLimit: prewarmBudget.sliceLimit,
      startDelayMs: prewarmBudget.startDelayMs,
      summary: {
        scheduledAt: Date.now(),
        phaseLabel: getRenderPhaseLabel(zoom, null),
        focusRangeKey: focusRange ? focusRange.key : null,
        zoom: zoom,
        passLabels: passes.map(formatDebugPassLabel),
        taskCount: tasks.length,
        tileTasks: tileTaskCount,
        mipBlockTasks: mipBlockTaskCount,
        completedTasks: 0,
        done: false,
        aborted: false,
        hasBlockPass: prewarmBudget.hasBlockPass,
        tileLimit: prewarmBudget.tileLimit,
        blockLimit: prewarmBudget.blockLimit,
        sliceLimit: prewarmBudget.sliceLimit,
        startDelayMs: prewarmBudget.startDelayMs,
        blockAggregationSpan: prewarmBudget.blockAggregationSpan,
        usePrecisePixelGrid: prewarmBudget.usePrecisePixelGrid,
      },
    };
  }

  function scheduleOverlayPrewarm(overlay) {
    if (!overlay || !overlay.archive || !overlay.archive._tileRenderCache) {
      return;
    }

    cancelOverlayPrewarm(overlay);
    if (overlay.interactionMode) {
      return;
    }

    var plan = buildPrewarmPlanForOverlay(overlay);
    if (!plan || !plan.tasks.length) {
      return;
    }

    var generation = overlay.prewarmGeneration;
    var tasks = plan.tasks;
    var index = 0;
    var summary = plan.summary;
    overlay.lastPrewarmSummary = summary;
    publishPrewarmDebugSnapshot(overlay);

    function process(deadline) {
      if (
        generation !== overlay.prewarmGeneration ||
        overlay.interactionMode
      ) {
        summary.aborted = true;
        overlay.prewarmHandle = 0;
        publishPrewarmDebugSnapshot(overlay);
        return;
      }

      var processedInSlice = 0;
      while (
        index < tasks.length &&
        processedInSlice < plan.sliceLimit &&
        (deadline.didTimeout || deadline.timeRemaining() > 3)
      ) {
        var task = tasks[index];
        index += 1;
        processedInSlice += 1;
        if (task.kind === "tile") {
          getOrCreateTileMask(overlay.archive, task.tileEntry, task.detailLevel);
        } else if (task.kind === "mip-block") {
          getOrCreateMipBlock(
            overlay.archive,
            task.blockEntry,
            task.aggregationSpan,
            task.useGridGap
          );
        }
      }
      summary.completedTasks = index;
      publishPrewarmDebugSnapshot(overlay);

      if (index < tasks.length) {
        overlay.prewarmHandle = scheduleIdleTask(process);
      } else {
        summary.done = true;
        overlay.prewarmHandle = 0;
        publishPrewarmDebugSnapshot(overlay);
      }
    }

    overlay.prewarmTimer = global.setTimeout(function startPrewarm() {
      overlay.prewarmTimer = 0;
      overlay.prewarmHandle = scheduleIdleTask(process);
    }, plan.startDelayMs);
  }

  function cancelOverlayPrewarm(overlay) {
    if (!overlay) {
      return;
    }
    overlay.prewarmGeneration = (overlay.prewarmGeneration || 0) + 1;
    if (
      overlay.lastPrewarmSummary &&
      !overlay.lastPrewarmSummary.done &&
      !overlay.lastPrewarmSummary.aborted
    ) {
      overlay.lastPrewarmSummary.aborted = true;
      publishPrewarmDebugSnapshot(overlay);
    }
    if (overlay.prewarmTimer) {
      global.clearTimeout(overlay.prewarmTimer);
      overlay.prewarmTimer = 0;
    }
    if (overlay.prewarmHandle) {
      cancelIdleTask(overlay.prewarmHandle);
      overlay.prewarmHandle = 0;
    }
  }

  function renderMaskPass(
    overlay,
    renderCache,
    detailLevel,
    visibleTiles,
    width,
    height,
    renderKind,
    renderStats
  ) {
    if (detailLevel === 1) {
      var hasModifiedVisibleTile = visibleTiles.some(function onlyModified(tileEntry) {
        return modifiedTileEntries.has(tileEntry.key);
      });
      if (!hasModifiedVisibleTile) {
        renderOverviewMask(overlay, renderCache, width, height);
        return;
      }
    }

    if (detailLevel === 64 && renderKind === "block") {
      renderDenseBlocks(
        overlay,
        renderCache,
        visibleTiles,
        width,
        height,
        renderKind,
        renderStats
      );
      return;
    }

    visibleTiles.forEach(function eachTile(tileEntry) {
      var tileRect = getTileScreenRect(
        overlay.map,
        tileEntry.boundsByMode[renderCache.coordinateMode]
      );
      if (
        tileRect.width <= 0 ||
        tileRect.height <= 0 ||
        tileRect.x > width + 4 ||
        tileRect.y > height + 4 ||
        tileRect.x + tileRect.width < -4 ||
        tileRect.y + tileRect.height < -4
      ) {
        return;
      }

      var points = tileEntry.buffers[detailLevel];
      if (!points || points.length === 0) {
        return;
      }

      var maskCanvas = getOrCreateTileMask(
        overlay.archive,
        tileEntry,
        detailLevel,
        renderStats
      );
      if (renderStats) {
        renderStats.tileDrawCount += 1;
      }
      overlay.ctx.drawImage(
        maskCanvas,
        0,
        0,
        maskCanvas.width,
        maskCanvas.height,
        tileRect.x,
        tileRect.y,
        tileRect.width,
        tileRect.height
      );
    });
  }

  function createTileFogOverlay(map, archive) {
    var overlay = {
      map: map,
      archive: archive,
      canvas: null,
      ctx: null,
      interactionMode: null,
      rafPending: false,
      renderTimer: 0,
      lastRenderAt: 0,
      prewarmTimer: 0,
      prewarmHandle: 0,
      prewarmGeneration: 0,
      blockSettleUntil: 0,
      blockSettleTimer: 0,
      lastZoomEndAt: 0,
      lastPrewarmSummary: null,
      lastRenderDebugStats: null,
      lastRenderDebugLogAt: 0,
      lastRenderReason: "",
      lastBlockAggregationSpan: 8,
      lastBlockLogicalPixelSize: 0,
      listeners: [],
    };

    overlay.mount = function mount() {
      if (overlay.canvas) {
        return;
      }
      var container = map.getContainer();
      var canvas = document.createElement("canvas");
      canvas.style.position = "absolute";
      canvas.style.left = "0";
      canvas.style.top = "0";
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      canvas.style.pointerEvents = "none";
      canvas.style.zIndex = String(FOG_OVERLAY_Z_INDEX);

      if (container.firstChild) {
        container.insertBefore(canvas, container.firstChild);
      } else {
        container.appendChild(canvas);
      }
      overlay.canvas = canvas;
      overlay.ctx = getCanvas2DContext(canvas);

      var routeCanvas = document.createElement("canvas");
      routeCanvas.style.position = "absolute";
      routeCanvas.style.left = "0";
      routeCanvas.style.top = "0";
      routeCanvas.style.width = "100%";
      routeCanvas.style.height = "100%";
      routeCanvas.style.pointerEvents = "none";
      routeCanvas.style.touchAction = "none";
      routeCanvas.style.zIndex = String(ROUTE_HIGHLIGHT_Z_INDEX);
      routeCanvas.style.display = "none";
      container.appendChild(routeCanvas);
      overlay.routeCanvas = routeCanvas;

      // Create preview canvas for edit tool feedback (z=95, pointer-events: none)
      var previewCanvas = document.createElement("canvas");
      previewCanvas.style.position = "absolute";
      previewCanvas.style.left = "0";
      previewCanvas.style.top = "0";
      previewCanvas.style.width = "100%";
      previewCanvas.style.height = "100%";
      previewCanvas.style.pointerEvents = "none";
      previewCanvas.style.touchAction = "none";
      previewCanvas.style.zIndex = String(EDIT_PREVIEW_Z_INDEX);
      container.appendChild(previewCanvas);
      overlay.previewCanvas = previewCanvas;
      attachEditInteractionHandlers(overlay);
      updateEditOverlayInteractivity();

      function scheduleRender(force, reason) {
        if (!state.fogVisible) {
          return;
        }

        var zoom = map.getZoom();
        if (
          !force &&
          (reason === "zoom" || reason === "move") &&
          shouldFreezeFogDuringZoomInteraction(overlay, zoom)
        ) {
          if (overlay.renderTimer) {
            global.clearTimeout(overlay.renderTimer);
            overlay.renderTimer = 0;
          }
          return;
        }
        var zoomInteractionRender =
          reason === "zoom" ||
          (reason === "move" && overlay.interactionMode === "zoom");
        var minInterval = 0;
        if (zoomInteractionRender) {
          if (zoom >= ZOOM_BLEND_STOPS.blockStart) {
            minInterval = 34;
          } else if (zoom >= ZOOM_BLEND_STOPS.mediumEnd) {
            minInterval = 26;
          } else {
            minInterval = 18;
          }
        } else if (!force) {
          if (zoom <= 8) {
            minInterval = 130;
          } else if (zoom <= 10) {
            minInterval = 80;
          } else if (zoom <= 12) {
            minInterval = 42;
          }
        }

        var now = global.performance ? global.performance.now() : Date.now();
        var elapsed = now - overlay.lastRenderAt;
        if (!force && minInterval > 0 && elapsed < minInterval) {
          if (overlay.renderTimer) {
            global.clearTimeout(overlay.renderTimer);
          }
          overlay.renderTimer = global.setTimeout(function onDelay() {
            overlay.renderTimer = 0;
            scheduleRender(true, reason);
          }, Math.max(0, Math.ceil(minInterval - elapsed)));
          return;
        }

        if (force && overlay.renderTimer) {
          global.clearTimeout(overlay.renderTimer);
          overlay.renderTimer = 0;
        }

        if (overlay.rafPending) {
          return;
        }
        overlay.rafPending = true;
        overlay.lastRenderReason = reason || "";
        global.requestAnimationFrame(function onFrame() {
          overlay.rafPending = false;
          overlay.render();
        });
      }

      overlay.listeners.push(["mapmove", function onMove() {
        if (overlay.interactionMode !== "zoom") {
          overlay.interactionMode = "move";
        }
        cancelOverlayPrewarm(overlay);
        scheduleRender(false, "move");
      }]);
      overlay.listeners.push(["zoomchange", function onZoom() {
        overlay.interactionMode = "zoom";
        overlay.blockSettleUntil = 0;
        if (overlay.blockSettleTimer) {
          global.clearTimeout(overlay.blockSettleTimer);
          overlay.blockSettleTimer = 0;
        }
        cancelOverlayPrewarm(overlay);
        scheduleRender(false, "zoom");
      }]);
      overlay.listeners.push(["moveend", function onMoveEnd() {
        overlay.interactionMode = null;
        if (
          overlay.lastZoomEndAt &&
          Date.now() - overlay.lastZoomEndAt <= HIGH_ZOOM_MOVEEND_SUPPRESS_MS
        ) {
          return;
        }
        scheduleRender(true, "moveend");
        scheduleOverlayPrewarm(overlay);
      }]);
      overlay.listeners.push(["zoomend", function onZoomEnd() {
        overlay.interactionMode = null;
        overlay.lastZoomEndAt = Date.now();
        overlay.blockSettleUntil = 0;
        if (overlay.blockSettleTimer) {
          global.clearTimeout(overlay.blockSettleTimer);
          overlay.blockSettleTimer = 0;
        }
        scheduleRender(true, "zoomend");
        scheduleOverlayPrewarm(overlay);
      }]);
      overlay.listeners.push(["resize", function onResize() {
        overlay.interactionMode = null;
        scheduleRender(true, "resize");
      }]);
      overlay.listeners.forEach(function eachListener(item) {
        map.on(item[0], item[1]);
      });
      overlay.render();
      scheduleOverlayPrewarm(overlay);
    };

    overlay.unmount = function unmount() {
      overlay.listeners.forEach(function eachListener(item) {
        map.off(item[0], item[1]);
      });
      overlay.listeners = [];
      if (overlay.renderTimer) {
        global.clearTimeout(overlay.renderTimer);
        overlay.renderTimer = 0;
      }
      if (overlay.blockSettleTimer) {
        global.clearTimeout(overlay.blockSettleTimer);
        overlay.blockSettleTimer = 0;
      }
      overlay.blockSettleUntil = 0;
      cancelOverlayPrewarm(overlay);
      if (overlay.canvas && overlay.canvas.parentNode) {
        overlay.canvas.parentNode.removeChild(overlay.canvas);
      }
      overlay.canvas = null;
      overlay.ctx = null;
      if (overlay.routeCanvas && overlay.routeCanvas.parentNode) {
        overlay.routeCanvas.parentNode.removeChild(overlay.routeCanvas);
      }
      if (overlay.previewCanvas && overlay.previewCanvas.parentNode) {
        overlay.previewCanvas.parentNode.removeChild(overlay.previewCanvas);
      }
      if (typeof overlay.detachEditInteraction === "function") {
        overlay.detachEditInteraction();
      }
      overlay.routeCanvas = null;
      overlay.previewCanvas = null;
    };

    overlay.show = function show() {
      state.fogVisible = true;
      if (overlay.canvas) {
        overlay.canvas.style.display = "block";
      }
      if (overlay.routeCanvas) {
        overlay.routeCanvas.style.display = "block";
      }
      if (overlay.previewCanvas) {
        overlay.previewCanvas.style.display = "block";
      }
      updateEditOverlayInteractivity();
      overlay.render();
    };

    overlay.hide = function hide() {
      state.fogVisible = false;
      if (overlay.canvas) {
        overlay.canvas.style.display = "none";
      }
      if (overlay.routeCanvas) {
        overlay.routeCanvas.style.display = "none";
      }
      if (overlay.previewCanvas) {
        overlay.previewCanvas.style.display = "none";
      }
      updateEditOverlayInteractivity();
    };

    overlay.render = function render() {
      if (!overlay.canvas || !overlay.ctx || !state.fogVisible) {
        return;
      }

      if (!overlay.archive._tileRenderCache) {
        return;
      }

      var container = map.getContainer();
      var width = container.clientWidth;
      var height = container.clientHeight;
      var dpr = global.devicePixelRatio || 1;
      overlay.canvas.width = Math.round(width * dpr);
      overlay.canvas.height = Math.round(height * dpr);
      overlay.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      overlay.ctx.clearRect(0, 0, width, height);
      overlay.ctx.imageSmoothingEnabled = false;
      overlay.lastRenderAt = global.performance ? global.performance.now() : Date.now();

      var renderCache = getArchiveRenderCache(
        overlay.archive,
        refs.fogCoordinateMode.value
      );
      if (!renderCache) {
        return;
      }
      var zoom = map.getZoom();
      var highZoomSettleHold = isHighZoomSettleHoldActive(overlay, zoom);
      var renderStats = createRenderDebugStats(
        overlay,
        zoom,
        overlay.interactionMode,
        overlay.lastRenderReason
      );
      var renderMode = refs.fogRenderMode.value;
      var visibleTiles = getVisibleTileEntries(
        renderCache,
        getMapBoundsObject(map.getBounds())
      );

      var mapBoundsObj = getMapBoundsObject(map.getBounds());
      var extraTiles = [];
      modifiedTileEntries.forEach(function(entry) {
        if (entry.archive !== overlay.archive) return;
        var te = entry.tileEntry;
        if (boundsIntersect(te.boundsByMode[renderCache.coordinateMode], mapBoundsObj)) {
          extraTiles.push(te);
        }
      });
      if (extraTiles.length > 0) {
        visibleTiles = visibleTiles.concat(extraTiles);
      }
      renderStats.visibleTileCount = visibleTiles.length;
      renderStats.modifiedTileCount = extraTiles.length;

      var interactiveDenseBlockPreview = shouldUseInteractiveDenseBlockPreview(
        overlay,
        zoom,
        visibleTiles.length
      );
      var renderPasses = interactiveDenseBlockPreview
        ? [{ detailLevel: 64, alpha: 1, renderKind: "block" }]
        : overlay.interactionMode === "zoom" || highZoomSettleHold
          ? getInteractiveRenderPasses(zoom)
          : getRenderPasses(zoom);
      renderStats.phaseLabel = interactiveDenseBlockPreview
        ? "interactive-dense-block-preview"
        : highZoomSettleHold
          ? "settle-dense-tile"
          : getRenderPhaseLabel(zoom, overlay.interactionMode);
      var focusRange = interactiveDenseBlockPreview
        ? {
            key: "interactive-dense-block-preview",
            minZoom: ZOOM_BLEND_STOPS.blockEnd,
            maxZoom: null,
            expectedBehavior: "single-tile block preview while zooming",
            risk: "keeps zoom frames visually aligned with dense-block settle state",
          }
        : highZoomSettleHold
          ? {
              key: "settle-dense-tile",
              minZoom: ZOOM_BLEND_STOPS.blockEnd,
              maxZoom: null,
              expectedBehavior: "hold tile-only briefly after zoomend",
              risk: "temporary detail hold to avoid tile/block flash",
            }
          : getRenderStabilityFocusRange(zoom, overlay.interactionMode);
      renderStats.focusRangeKey = focusRange ? focusRange.key : null;
      renderStats.focusRisk = focusRange ? focusRange.risk : null;
      renderStats.passLabels = renderPasses.map(formatDebugPassLabel);

      var dimOpacity =
        renderMode === "fog"
          ? Math.max(0.52, Math.min(0.9, Number(refs.fogOpacity.value) * 1.02))
          : 0;

      if (renderMode === "fog") {
        overlay.ctx.fillStyle = "rgba(2, 4, 8," + dimOpacity + ")";
        overlay.ctx.fillRect(0, 0, width, height);
        overlay.ctx.globalCompositeOperation = "destination-out";
        overlay.ctx.globalAlpha = Math.max(0.88, Number(refs.fogOpacity.value));
      } else {
        overlay.ctx.globalCompositeOperation = "source-over";
        overlay.ctx.globalAlpha = Math.max(0.72, Number(refs.fogOpacity.value));
      }

      var baseAlpha = overlay.ctx.globalAlpha;
      renderPasses.forEach(function eachPass(pass) {
        if (pass.alpha <= 0.001) {
          return;
        }
        var blendFactor = (pass.alpha > 0.15 && pass.alpha < 0.85) ? 0.88 : 1;
        overlay.ctx.globalAlpha = baseAlpha * pass.alpha * blendFactor;
        renderMaskPass(
          overlay,
          renderCache,
          pass.detailLevel,
          visibleTiles,
          width,
          height,
          pass.renderKind || "tile",
          renderStats
        );
      });

      overlay.ctx.globalAlpha = 1;
      overlay.ctx.globalCompositeOperation = "source-over";
      renderRouteHighlightOverlay(overlay);
      publishRenderDebugSnapshot(overlay, renderStats);
    };

    return overlay;
  }

  function refreshFogOverlay() {
    if (!state.map || !state.fogArchive) {
      return;
    }

    if (state.fogOverlay) {
      state.fogOverlay.unmount();
    }
    state.fogOverlay = createTileFogOverlay(state.map, state.fogArchive);
    state.fogOverlay.mount();
  }

  async function applyFogArchive(archive, options) {
    options = options || {};
    modifiedTileEntries.clear();
    resetEditExportState();
    state.fogArchive = archive;
    state.fogVisible = true;
    state.editToolActive = false;
    state.activeStroke = null;
    state.editLineStart = null;
    setFogSummary(formatFogArchiveSummary(archive), false);
    refs.toggleFogBtn.disabled = false;
    refs.fitFogBtn.disabled = false;
    if (refs.toggleEditBtn) {
      refs.toggleEditBtn.disabled = false;
    }
    refs.toolButtons.forEach(function enableToolButton(button) {
      button.disabled = false;
    });
    refs.sizeButtons.forEach(function enableSizeButton(button) {
      button.disabled = false;
    });
    refs.toggleFogBtn.textContent = "\u9690\u85cf\u8ff7\u96fe\u5c42";
    refreshEditExportState();
    updateUndoRedoButtons();
    logStatus("\u6b63\u5728\u9884\u751f\u6210\u8ff7\u96fe\u74e6\u7247\u7f13\u5b58...");
    await prepareArchiveTileRenderCache(archive);
    setFogSummary(formatFogArchiveSummary(archive), false);
    logStatus("\u6b63\u5728\u6302\u8f7d\u74e6\u7247\u5316\u8ff7\u96fe\u5c42...");
    refreshFogOverlay();
    fitMapToFog();
    if (options.restored) {
      logStatus("\u5df2\u6062\u590d\u4e0a\u6b21\u5bfc\u5165\u7684\u4e16\u754c\u8ff7\u96fe\u5b58\u6863\u3002");
      setFogSummary(formatFogArchiveSummary(archive), false);
    } else {
      logStatus("\u8ff7\u96fe\u74e6\u7247\u6e32\u67d3\u5df2\u5b8c\u6210\u3002");
    }
    requestShellState("fog-archive-loaded");
    updateTopStatusChips();
    updateMapEditDock();
  }

  function fitMapToFog() {
    if (!state.map || !state.fogArchive || !state.fogArchive.bounds) {
      return;
    }
    var bounds = getMapBoundsForArchive(
      state.fogArchive,
      refs.fogCoordinateMode.value
    );
    state.map.setBounds(new global.AMap.Bounds([bounds.west, bounds.south], [bounds.east, bounds.north]));
  }

  function resizeCanvasWithDpr(canvas, dpr) {
    if (!canvas) {
      return null;
    }
    var logicalWidth = Math.max(1, Math.round(canvas.clientWidth || canvas.offsetWidth || 1));
    var logicalHeight = Math.max(1, Math.round(canvas.clientHeight || canvas.offsetHeight || 1));
    var deviceWidth = Math.max(1, Math.round(logicalWidth * dpr));
    var deviceHeight = Math.max(1, Math.round(logicalHeight * dpr));
    if (canvas.width !== deviceWidth) {
      canvas.width = deviceWidth;
    }
    if (canvas.height !== deviceHeight) {
      canvas.height = deviceHeight;
    }
    var ctx = getCanvas2DContext(canvas) || canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return {
      ctx: ctx,
      width: logicalWidth,
      height: logicalHeight,
    };
  }

  function resizeOverlayCanvas(canvas) {
    return resizeCanvasWithDpr(canvas, global.devicePixelRatio || 1);
  }

  function getRouteHighlightCanvasDpr(interactionMode) {
    var dpr = global.devicePixelRatio || 1;
    if (interactionMode === "zoom") {
      return Math.min(dpr, 1.15);
    }
    if (interactionMode === "move") {
      return Math.min(dpr, 1.3);
    }
    return Math.min(dpr, 2);
  }

  function resizeRouteHighlightCanvas(canvas, interactionMode) {
    return resizeCanvasWithDpr(canvas, getRouteHighlightCanvasDpr(interactionMode));
  }

  function resizePreviewCanvas(canvas) {
    return resizeOverlayCanvas(canvas);
  }

  function getRouteHighlightCanvas() {
    return state.fogOverlay && state.fogOverlay.routeCanvas
      ? state.fogOverlay.routeCanvas
      : null;
  }

  function clearPreviewCanvas() {
    var canvas =
      state.fogOverlay && state.fogOverlay.previewCanvas
        ? state.fogOverlay.previewCanvas
        : null;
    if (!canvas) {
      return;
    }
    var previewSurface = resizePreviewCanvas(canvas);
    previewSurface.ctx.clearRect(0, 0, previewSurface.width, previewSurface.height);
  }

  function clearRouteHighlightCanvas() {
    var canvas = getRouteHighlightCanvas();
    if (!canvas) {
      return;
    }
    var routeSurface = resizeRouteHighlightCanvas(canvas, null);
    routeSurface.ctx.clearRect(0, 0, routeSurface.width, routeSurface.height);
  }

  function setRoutePolylineVisibility(polyline, visible) {
    if (!polyline || polyline.__fowVisible === visible) {
      return;
    }
    polyline.__fowVisible = visible;
    if (visible) {
      if (typeof polyline.show === "function") {
        polyline.show();
        return;
      }
      if (typeof polyline.setOptions === "function") {
        polyline.setOptions({
          strokeOpacity:
            polyline.__baseStrokeOpacity === undefined
              ? 1
              : polyline.__baseStrokeOpacity,
        });
      }
      return;
    }
    if (typeof polyline.hide === "function") {
      polyline.hide();
      return;
    }
    if (typeof polyline.setOptions === "function") {
      polyline.setOptions({ strokeOpacity: 0 });
    }
  }

  function syncRoutePolylineVisibility(showMapPolylines) {
    state.routePolylines.forEach(function eachPolyline(polyline) {
      setRoutePolylineVisibility(polyline, showMapPolylines);
    });
    state.unexploredPolylines.forEach(function eachPolyline(polyline) {
      setRoutePolylineVisibility(polyline, showMapPolylines);
    });
  }

  function shouldShowRouteHighlightOverlay() {
    return !!(
      state.map &&
      state.fogVisible &&
      refs.fogRenderMode &&
      refs.fogRenderMode.value === "fog" &&
      state.routeCandidates &&
      state.routeCandidates[state.selectedRouteIndex]
    );
  }

  function traceScreenPath(ctx, path) {
    var started = false;
    (path || []).forEach(function eachPoint(point) {
      var lngLat = normalizeLngLat(point);
      if (!lngLat) {
        return;
      }
      var screenPoint = projectLngLatToScreen(state.map, lngLat[0], lngLat[1]);
      if (!started) {
        ctx.moveTo(screenPoint.x, screenPoint.y);
        started = true;
        return;
      }
      ctx.lineTo(screenPoint.x, screenPoint.y);
    });
    return started;
  }

  function strokeRouteHighlightPaths(ctx, paths, options) {
    if (!Array.isArray(paths) || paths.length === 0) {
      return;
    }
    ctx.save();
    ctx.beginPath();
    var hasStroke = false;
    paths.forEach(function eachPath(path) {
      if (Array.isArray(path) && path.length >= 2 && traceScreenPath(ctx, path)) {
        hasStroke = true;
      }
    });
    if (!hasStroke) {
      ctx.restore();
      return;
    }
    ctx.lineJoin = options.lineJoin || "round";
    ctx.lineCap = options.lineCap || "round";
    ctx.lineWidth = options.width;
    ctx.strokeStyle = options.color;
    ctx.globalAlpha = options.opacity;
    ctx.shadowBlur = Number(options.shadowBlur) || 0;
    ctx.shadowColor = options.shadowColor || "transparent";
    ctx.setLineDash(options.dash || []);
    ctx.stroke();
    ctx.restore();
  }

  function getRouteHighlightZoomBucket(zoom) {
    if (zoom <= 8.5) {
      return 8;
    }
    if (zoom <= 10.5) {
      return 10;
    }
    if (zoom <= 12.5) {
      return 12;
    }
    if (zoom <= 14.5) {
      return 14;
    }
    if (zoom <= 16.5) {
      return 16;
    }
    return 18;
  }

  function getRouteHighlightQualityBucket(interactionMode) {
    if (interactionMode === "zoom") {
      return "zoom";
    }
    if (interactionMode === "move") {
      return "move";
    }
    return "settled";
  }

  function getRouteHighlightGeometryProfile(zoom, interactionMode, isUnexplored) {
    var quality = getRouteHighlightQualityBucket(interactionMode);
    var bucket = getRouteHighlightZoomBucket(zoom);
    var tolerance;
    var maxPoints;
    if (quality === "zoom") {
      tolerance = bucket <= 8 ? 320 : bucket <= 10 ? 180 : bucket <= 12 ? 96 : bucket <= 14 ? 52 : bucket <= 16 ? 24 : 10;
      maxPoints = bucket <= 8 ? 72 : bucket <= 10 ? 108 : bucket <= 12 ? 156 : bucket <= 14 ? 220 : bucket <= 16 ? 320 : 460;
    } else if (quality === "move") {
      tolerance = bucket <= 8 ? 220 : bucket <= 10 ? 132 : bucket <= 12 ? 72 : bucket <= 14 ? 36 : bucket <= 16 ? 18 : 7;
      maxPoints = bucket <= 8 ? 96 : bucket <= 10 ? 144 : bucket <= 12 ? 210 : bucket <= 14 ? 300 : bucket <= 16 ? 420 : 620;
    } else {
      tolerance = bucket <= 8 ? 120 : bucket <= 10 ? 64 : bucket <= 12 ? 28 : bucket <= 14 ? 16 : bucket <= 16 ? 8 : 3;
      maxPoints = bucket <= 8 ? 140 : bucket <= 10 ? 220 : bucket <= 12 ? 320 : bucket <= 14 ? 460 : bucket <= 16 ? 700 : 1100;
    }
    if (isUnexplored) {
      tolerance = Math.max(2, tolerance * 0.75);
      maxPoints = Math.round(maxPoints * 1.15);
    }
    return {
      key: quality + ":" + bucket + ":" + (isUnexplored ? "u" : "m"),
      toleranceMeters: tolerance,
      maxPoints: Math.max(24, maxPoints),
    };
  }

  function getApproxLngScaleMeters(lat) {
    return 111320 * Math.max(0.25, Math.cos((Number(lat) * Math.PI) / 180));
  }

  function getApproxPointToSegmentDistanceMeters(point, start, end) {
    if (!point || !start || !end) {
      return 0;
    }
    var refLat = (Number(point[1]) + Number(start[1]) + Number(end[1])) / 3 || 0;
    var lngScale = getApproxLngScaleMeters(refLat);
    var py = Number(point[1]) * 110540;
    var px = Number(point[0]) * lngScale;
    var ay = Number(start[1]) * 110540;
    var ax = Number(start[0]) * lngScale;
    var by = Number(end[1]) * 110540;
    var bx = Number(end[0]) * lngScale;
    var abx = bx - ax;
    var aby = by - ay;
    var lengthSq = abx * abx + aby * aby;
    if (!lengthSq) {
      var dx0 = px - ax;
      var dy0 = py - ay;
      return Math.sqrt(dx0 * dx0 + dy0 * dy0);
    }
    var t = ((px - ax) * abx + (py - ay) * aby) / lengthSq;
    var clamped = Math.max(0, Math.min(1, t));
    var dx = px - (ax + abx * clamped);
    var dy = py - (ay + aby * clamped);
    return Math.sqrt(dx * dx + dy * dy);
  }

  function simplifyRouteHighlightPath(path, toleranceMeters, maxPoints) {
    if (!Array.isArray(path) || path.length <= 2) {
      return Array.isArray(path) ? path.slice() : [];
    }
    var lastIndex = path.length - 1;
    var keep = new Uint8Array(path.length);
    keep[0] = 1;
    keep[lastIndex] = 1;
    var stack = [[0, lastIndex]];
    while (stack.length) {
      var segment = stack.pop();
      var startIndex = segment[0];
      var endIndex = segment[1];
      var maxDistance = 0;
      var splitIndex = -1;
      for (var i = startIndex + 1; i < endIndex; i += 1) {
        var distance = getApproxPointToSegmentDistanceMeters(
          path[i],
          path[startIndex],
          path[endIndex]
        );
        if (distance > maxDistance) {
          maxDistance = distance;
          splitIndex = i;
        }
      }
      if (splitIndex > startIndex && maxDistance > toleranceMeters) {
        keep[splitIndex] = 1;
        stack.push([startIndex, splitIndex], [splitIndex, endIndex]);
      }
    }
    var result = [];
    for (var index = 0; index < path.length; index += 1) {
      if (keep[index]) {
        result.push(path[index]);
      }
    }
    if (result.length <= maxPoints) {
      return result;
    }
    var limited = [result[0]];
    var stride = (result.length - 1) / Math.max(1, maxPoints - 1);
    for (var pointIndex = 1; pointIndex < maxPoints - 1; pointIndex += 1) {
      limited.push(result[Math.min(result.length - 2, Math.round(pointIndex * stride))]);
    }
    limited.push(result[result.length - 1]);
    return limited;
  }

  function getCandidateRouteHighlightPaths(candidate, zoom, interactionMode, isUnexplored) {
    if (!candidate) {
      return [];
    }
    var sourcePaths = isUnexplored ? candidate.unexploredPaths : candidate.pathArrays;
    if (!Array.isArray(sourcePaths) || sourcePaths.length === 0) {
      return [];
    }
    if (!candidate.__routeHighlightGeometryCache) {
      candidate.__routeHighlightGeometryCache = Object.create(null);
    }
    var profile = getRouteHighlightGeometryProfile(zoom, interactionMode, isUnexplored);
    if (!candidate.__routeHighlightGeometryCache[profile.key]) {
      candidate.__routeHighlightGeometryCache[profile.key] = sourcePaths
        .map(function eachPath(path) {
          return simplifyRouteHighlightPath(
            path,
            profile.toleranceMeters,
            profile.maxPoints
          );
        })
        .filter(function filterPath(path) {
          return Array.isArray(path) && path.length >= 2;
        });
    }
    return candidate.__routeHighlightGeometryCache[profile.key];
  }

  function renderRouteHighlightOverlay(overlay) {
    var canvas = overlay && overlay.routeCanvas ? overlay.routeCanvas : null;
    if (!canvas) {
      return;
    }

    if (!shouldShowRouteHighlightOverlay()) {
      syncRoutePolylineVisibility(true);
      canvas.style.display = "none";
      clearRouteHighlightCanvas();
      return;
    }

    syncRoutePolylineVisibility(false);
    var candidate = state.routeCandidates[state.selectedRouteIndex];
    var interactionMode = overlay.interactionMode || null;
    var routeSurface = resizeRouteHighlightCanvas(canvas, interactionMode);
    var zoom = state.map && typeof state.map.getZoom === "function"
      ? Number(state.map.getZoom())
      : 12;
    var interactive = interactionMode === "move" || interactionMode === "zoom";
    var mainOuterWidth =
      zoom <= 8.5 ? 5.5 : zoom <= 10.5 ? 6.5 : candidate.mode === "walking" ? 7.5 : 8.5;
    var mainInnerWidth =
      zoom <= 8.5 ? 2.8 : zoom <= 10.5 ? 3.6 : candidate.mode === "walking" ? 4.5 : 5.2;
    var unexploredOuterWidth = zoom <= 8.5 ? 6.2 : zoom <= 10.5 ? 7.2 : 9;
    var unexploredInnerWidth = zoom <= 8.5 ? 3.2 : zoom <= 10.5 ? 4.2 : 5.6;
    var unexploredDash = zoom <= 8.5 ? [6, 5] : zoom <= 10.5 ? [8, 6] : [10, 8];
    var unexploredLineCap = zoom <= 10.5 ? "butt" : "round";
    var shadowBlurOuter = interactive ? 0 : zoom <= 8.5 ? 0 : 10;
    var shadowBlurInner = interactive ? 0 : zoom <= 8.5 ? 0 : 6;
    var mainPaths = getCandidateRouteHighlightPaths(candidate, zoom, interactionMode, false);
    var unexploredPaths = getCandidateRouteHighlightPaths(candidate, zoom, interactionMode, true);
    canvas.style.display = "block";
    routeSurface.ctx.clearRect(0, 0, routeSurface.width, routeSurface.height);

    strokeRouteHighlightPaths(routeSurface.ctx, mainPaths, {
      width: mainOuterWidth,
      color: "rgba(245, 249, 255, 0.94)",
      opacity: 1,
      shadowBlur: shadowBlurOuter,
      shadowColor: "rgba(255, 255, 255, 0.28)",
    });
    strokeRouteHighlightPaths(routeSurface.ctx, mainPaths, {
      width: mainInnerWidth,
      color: getRouteHighlightColor(candidate),
      opacity: zoom <= 8.5 ? 0.98 : 0.96,
      shadowBlur: shadowBlurInner,
      shadowColor: getRouteHighlightColor(candidate),
    });

    strokeRouteHighlightPaths(routeSurface.ctx, unexploredPaths, {
      width: unexploredOuterWidth,
      color: "rgba(255, 248, 238, 0.94)",
      opacity: 1,
      dash: unexploredDash,
      lineCap: unexploredLineCap,
    });
    strokeRouteHighlightPaths(routeSurface.ctx, unexploredPaths, {
      width: unexploredInnerWidth,
      color: "#ffb36b",
      opacity: zoom <= 8.5 ? 0.98 : 0.96,
      dash: unexploredDash,
      lineCap: unexploredLineCap,
      shadowBlur: interactive ? 0 : zoom <= 8.5 ? 0 : 6,
      shadowColor: "rgba(255, 179, 107, 0.45)",
    });
  }

    return {
      nextFrame: nextFrame,
      scheduleIdleTask: scheduleIdleTask,
      cancelIdleTask: cancelIdleTask,
      transformBoundsToGcj02: transformBoundsToGcj02,
      iterateVisitedPixelsInBlock: iterateVisitedPixelsInBlock,
      buildOverviewTileBuffer: buildOverviewTileBuffer,
      buildMediumTileBuffer: buildMediumTileBuffer,
      buildDenseTileBuffer: buildDenseTileBuffer,
      forEachTileBlock: forEachTileBlock,
      getTileBoundsByMode: getTileBoundsByMode,
      createRenderTileEntry: createRenderTileEntry,
      syncModifiedTileEntries: syncModifiedTileEntries,
      cloneBlock: cloneBlock,
      cloneTile: cloneTile,
      rebuildTileBuffers: rebuildTileBuffers,
      evictTileEntryFromRenderCache: evictTileEntryFromRenderCache,
      replaceTileEntryInRenderCache: replaceTileEntryInRenderCache,
      restoreBaseTileEntryInRenderCache: restoreBaseTileEntryInRenderCache,
      clearTileMaskCachesForEntry: clearTileMaskCachesForEntry,
      registerModifiedTileEntry: registerModifiedTileEntry,
      buildTileRenderEntry: buildTileRenderEntry,
      getTileGridBounds: getTileGridBounds,
      prepareArchiveTileRenderCache: prepareArchiveTileRenderCache,
      getArchiveRenderCache: getArchiveRenderCache,
      getMapBoundsObject: getMapBoundsObject,
      boundsIntersect: boundsIntersect,
      getVisibleTileEntries: getVisibleTileEntries,
      getDetailLevel: getDetailLevel,
      smoothStep: smoothStep,
      getRenderPasses: getRenderPasses,
      getInteractiveRenderPasses: getInteractiveRenderPasses,
      hasBlockRenderPass: hasBlockRenderPass,
      getPrewarmTileLimitForPasses: getPrewarmTileLimitForPasses,
      getPrewarmBlockLimitForAggregation: getPrewarmBlockLimitForAggregation,
      getPrewarmSliceLimitForAggregation: getPrewarmSliceLimitForAggregation,
      getPrewarmStartDelayForPasses: getPrewarmStartDelayForPasses,
      buildArchiveOverviewMask: buildArchiveOverviewMask,
      getTileMaskCache: getTileMaskCache,
      getBlockMaskCache: getBlockMaskCache,
      getPixelBlockCache: getPixelBlockCache,
      hasVisitedPixelsInBlockCell: hasVisitedPixelsInBlockCell,
      getMipBlockFillInset: getMipBlockFillInset,
      buildMipBlockCanvas: buildMipBlockCanvas,
      touchLruCache: touchLruCache,
      getMaskBrush: getMaskBrush,
      stampMaskAlpha: stampMaskAlpha,
      buildTileMaskCanvas: buildTileMaskCanvas,
      buildBlockMaskCanvas: buildBlockMaskCanvas,
      getOrCreateTileMask: getOrCreateTileMask,
      getOrCreateBlockMask: getOrCreateBlockMask,
      getOrCreatePixelBlock: getOrCreatePixelBlock,
      getOrCreateMipBlock: getOrCreateMipBlock,
      getBlockAggregationSpanForLogicalPixelSize: getBlockAggregationSpanForLogicalPixelSize,
      getBlockAggregationSpan: getBlockAggregationSpan,
      shouldPromoteBlockSpan: shouldPromoteBlockSpan,
      shouldDemoteBlockSpan: shouldDemoteBlockSpan,
      getFinerBlockSpan: getFinerBlockSpan,
      getCoarserBlockSpan: getCoarserBlockSpan,
      getVisibleTileForBlockAggregation: getVisibleTileForBlockAggregation,
      resolveOverlayBlockAggregation: resolveOverlayBlockAggregation,
      shouldUsePrecisePixelGrid: shouldUsePrecisePixelGrid,
      shouldUsePrecisePixelPreview: shouldUsePrecisePixelPreview,
      getMapBoundsForArchive: getMapBoundsForArchive,
      getPointSize: getPointSize,
      getRouteBaseColor: getRouteBaseColor,
      getRouteHighlightColor: getRouteHighlightColor,
      getPointSprite: getPointSprite,
      projectLngLatToScreen: projectLngLatToScreen,
      getTileScreenRect: getTileScreenRect,
      renderOverviewMask: renderOverviewMask,
      renderDenseBlocks: renderDenseBlocks,
      buildPrewarmPlanForOverlay: buildPrewarmPlanForOverlay,
      scheduleOverlayPrewarm: scheduleOverlayPrewarm,
      cancelOverlayPrewarm: cancelOverlayPrewarm,
      renderMaskPass: renderMaskPass,
      createTileFogOverlay: createTileFogOverlay,
      refreshFogOverlay: refreshFogOverlay,
      applyFogArchive: applyFogArchive,
      fitMapToFog: fitMapToFog,
      resizeCanvasWithDpr: resizeCanvasWithDpr,
      resizeOverlayCanvas: resizeOverlayCanvas,
      getRouteHighlightCanvasDpr: getRouteHighlightCanvasDpr,
      resizeRouteHighlightCanvas: resizeRouteHighlightCanvas,
      resizePreviewCanvas: resizePreviewCanvas,
      getRouteHighlightCanvas: getRouteHighlightCanvas,
      clearPreviewCanvas: clearPreviewCanvas,
      clearRouteHighlightCanvas: clearRouteHighlightCanvas,
      setRoutePolylineVisibility: setRoutePolylineVisibility,
      syncRoutePolylineVisibility: syncRoutePolylineVisibility,
      shouldShowRouteHighlightOverlay: shouldShowRouteHighlightOverlay,
      traceScreenPath: traceScreenPath,
      strokeRouteHighlightPaths: strokeRouteHighlightPaths,
      getRouteHighlightZoomBucket: getRouteHighlightZoomBucket,
      getRouteHighlightQualityBucket: getRouteHighlightQualityBucket,
      getRouteHighlightGeometryProfile: getRouteHighlightGeometryProfile,
      getApproxLngScaleMeters: getApproxLngScaleMeters,
      getApproxPointToSegmentDistanceMeters: getApproxPointToSegmentDistanceMeters,
      simplifyRouteHighlightPath: simplifyRouteHighlightPath,
      getCandidateRouteHighlightPaths: getCandidateRouteHighlightPaths,
      renderRouteHighlightOverlay: renderRouteHighlightOverlay,
    };
  }

  global.FOWFogOverlay = {
    create: createFogOverlayApi,
  };
})(window);
