(function renderPlanningModule(global) {
  "use strict";

  var ZOOM_BLEND_STOPS = {
    overviewStart: 8.3,
    overviewEnd: 9.1,
    mediumStart: 10.6,
    mediumEnd: 10.75,
    blockStart: 12.8,
    blockEnd: 12.95,
  };
  var PRECISE_PIXEL_GRID_START_ZOOM = 18;

  var BLOCK_AGGREGATION_HYSTERESIS = 0.35;
  var BLOCK_AGGREGATION_TARGET_SCREEN_SIZE = 6;
  var ALLOWED_BLOCK_SPANS = [
    1, 2, 3, 4, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48, 56, 64,
  ];
  var DEFAULT_PREWARM_TILE_LIMIT = 18;
  var DEFAULT_PREWARM_BLOCK_LIMIT = 220;
  var DEFAULT_PREWARM_SLICE_TASK_LIMIT = 18;
  var DEFAULT_PREWARM_START_DELAY_MS = 80;
  var RENDER_STABILITY_FOCUS_RANGES = [
    {
      key: "overview-only",
      minZoom: null,
      maxZoom: ZOOM_BLEND_STOPS.overviewStart,
      expectedBehavior: "overview mask only",
      risk: "large viewport redraw cost",
    },
    {
      key: "overview-medium-blend",
      minZoom: ZOOM_BLEND_STOPS.overviewStart,
      maxZoom: ZOOM_BLEND_STOPS.overviewEnd,
      expectedBehavior: "blend overview and medium masks",
      risk: "blend flicker and alpha instability",
    },
    {
      key: "medium-only",
      minZoom: ZOOM_BLEND_STOPS.overviewEnd,
      maxZoom: ZOOM_BLEND_STOPS.mediumStart,
      expectedBehavior: "medium tile mask only",
      risk: "visible tile count growth",
    },
    {
      key: "medium-dense-blend",
      minZoom: ZOOM_BLEND_STOPS.mediumStart,
      maxZoom: ZOOM_BLEND_STOPS.mediumEnd,
      expectedBehavior: "blend medium and dense tile masks",
      risk: "transition jitter",
    },
    {
      key: "dense-tile",
      minZoom: ZOOM_BLEND_STOPS.mediumEnd,
      maxZoom: ZOOM_BLEND_STOPS.blockStart,
      expectedBehavior: "dense tile mask only",
      risk: "dense tile mask pressure",
    },
    {
      key: "tile-block-blend",
      minZoom: ZOOM_BLEND_STOPS.blockStart,
      maxZoom: ZOOM_BLEND_STOPS.blockEnd,
      expectedBehavior: "blend dense tile and dense block rendering",
      risk: "worst zone for stalls, flicker and duplicate work",
    },
    {
      key: "dense-block",
      minZoom: ZOOM_BLEND_STOPS.blockEnd,
      maxZoom: null,
      expectedBehavior: "block rendering with optional precise pixel grid",
      risk: "block draw count and mip canvas generation",
    },
  ];

  function smoothStep(edge0, edge1, value) {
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
      blockMix = smoothStep(0, 1, blockMix);
      return [
        { detailLevel: 64, alpha: 1 - blockMix, renderKind: "tile" },
        { detailLevel: 64, alpha: blockMix, renderKind: "block" },
      ];
    }
    return [{ detailLevel: 64, alpha: 1, renderKind: "block" }];
  }

  function getInteractiveRenderPasses(zoom) {
    if (zoom <= 8.5) {
      return [{ detailLevel: 1, alpha: 1, renderKind: "tile" }];
    }
    if (zoom <= ZOOM_BLEND_STOPS.mediumEnd) {
      return [{ detailLevel: 8, alpha: 1, renderKind: "tile" }];
    }
    return [{ detailLevel: 64, alpha: 1, renderKind: "tile" }];
  }

  function hasBlockRenderPass(passes) {
    return passes.some(function hasDenseBlockPass(pass) {
      return pass.detailLevel === 64 && pass.renderKind === "block";
    });
  }

  function getRenderPhaseLabel(zoom, interactionMode) {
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

  function findAllowedBlockSpanIndex(span) {
    var normalizedSpan = Number(span);
    var index = ALLOWED_BLOCK_SPANS.indexOf(normalizedSpan);
    return index >= 0 ? index : -1;
  }

  function normalizeBlockSpan(span) {
    if (!Number.isFinite(Number(span))) {
      return null;
    }
    var normalizedSpan = Number(span);
    var directIndex = findAllowedBlockSpanIndex(normalizedSpan);
    if (directIndex >= 0) {
      return ALLOWED_BLOCK_SPANS[directIndex];
    }

    for (var i = 0; i < ALLOWED_BLOCK_SPANS.length; i += 1) {
      if (ALLOWED_BLOCK_SPANS[i] >= normalizedSpan) {
        return ALLOWED_BLOCK_SPANS[i];
      }
    }
    return ALLOWED_BLOCK_SPANS[ALLOWED_BLOCK_SPANS.length - 1];
  }

  function getBlockAggregationSpanForLogicalPixelSize(logicalPixelSize) {
    if (
      logicalPixelSize === null ||
      logicalPixelSize === undefined ||
      !Number.isFinite(logicalPixelSize) ||
      logicalPixelSize <= 0
    ) {
      return ALLOWED_BLOCK_SPANS[ALLOWED_BLOCK_SPANS.length - 1];
    }

    for (var i = 0; i < ALLOWED_BLOCK_SPANS.length; i += 1) {
      if (
        logicalPixelSize * ALLOWED_BLOCK_SPANS[i] >=
        BLOCK_AGGREGATION_TARGET_SCREEN_SIZE
      ) {
        return ALLOWED_BLOCK_SPANS[i];
      }
    }

    return ALLOWED_BLOCK_SPANS[ALLOWED_BLOCK_SPANS.length - 1];
  }

  function shouldPromoteBlockSpan(currentSpan, logicalPixelSize) {
    var normalizedSpan = normalizeBlockSpan(currentSpan);
    var currentIndex = findAllowedBlockSpanIndex(normalizedSpan);
    if (
      currentIndex <= 0 ||
      logicalPixelSize === null ||
      logicalPixelSize === undefined ||
      !Number.isFinite(logicalPixelSize) ||
      logicalPixelSize <= 0
    ) {
      return false;
    }

    var finerSpan = ALLOWED_BLOCK_SPANS[currentIndex - 1];
    return (
      logicalPixelSize * finerSpan >=
      BLOCK_AGGREGATION_TARGET_SCREEN_SIZE + BLOCK_AGGREGATION_HYSTERESIS
    );
  }

  function shouldDemoteBlockSpan(currentSpan, logicalPixelSize) {
    var normalizedSpan = normalizeBlockSpan(currentSpan);
    if (
      logicalPixelSize === null ||
      logicalPixelSize === undefined ||
      !Number.isFinite(logicalPixelSize) ||
      logicalPixelSize <= 0
    ) {
      return false;
    }

    return (
      logicalPixelSize * normalizedSpan <
      BLOCK_AGGREGATION_TARGET_SCREEN_SIZE - BLOCK_AGGREGATION_HYSTERESIS
    );
  }

  function getFinerBlockSpan(span) {
    var normalizedSpan = normalizeBlockSpan(span);
    var currentIndex = findAllowedBlockSpanIndex(normalizedSpan);
    if (currentIndex <= 0) {
      return ALLOWED_BLOCK_SPANS[0];
    }
    return ALLOWED_BLOCK_SPANS[currentIndex - 1];
  }

  function getCoarserBlockSpan(span) {
    var normalizedSpan = normalizeBlockSpan(span);
    var currentIndex = findAllowedBlockSpanIndex(normalizedSpan);
    if (currentIndex < 0 || currentIndex >= ALLOWED_BLOCK_SPANS.length - 1) {
      return ALLOWED_BLOCK_SPANS[ALLOWED_BLOCK_SPANS.length - 1];
    }
    return ALLOWED_BLOCK_SPANS[currentIndex + 1];
  }

  function resolveStableBlockSpan(previousSpan, logicalPixelSize) {
    var span = normalizeBlockSpan(previousSpan);
    if (!span) {
      span = getBlockAggregationSpanForLogicalPixelSize(logicalPixelSize);
    }

    while (shouldPromoteBlockSpan(span, logicalPixelSize)) {
      span = getFinerBlockSpan(span);
    }
    while (shouldDemoteBlockSpan(span, logicalPixelSize)) {
      span = getCoarserBlockSpan(span);
    }
    return span;
  }

  function getPrewarmTileLimitForPasses(passes) {
    return hasBlockRenderPass(passes)
      ? 12
      : DEFAULT_PREWARM_TILE_LIMIT;
  }

  function getPrewarmBlockLimitForAggregation(aggregation) {
    if (!aggregation) {
      return DEFAULT_PREWARM_BLOCK_LIMIT;
    }
    if (aggregation.usePrecisePixelGrid || aggregation.span === 1) {
      return 48;
    }
    if (aggregation.span <= 2) {
      return 84;
    }
    if (aggregation.span <= 4) {
      return 124;
    }
    if (aggregation.span <= 8) {
      return 160;
    }
    if (aggregation.span <= 16) {
      return 192;
    }
    return DEFAULT_PREWARM_BLOCK_LIMIT;
  }

  function getPrewarmSliceLimitForAggregation(aggregation) {
    if (!aggregation) {
      return DEFAULT_PREWARM_SLICE_TASK_LIMIT;
    }
    if (aggregation.usePrecisePixelGrid || aggregation.span === 1) {
      return 6;
    }
    if (aggregation.span <= 2) {
      return 8;
    }
    if (aggregation.span <= 4) {
      return 10;
    }
    if (aggregation.span <= 8) {
      return 12;
    }
    if (aggregation.span <= 16) {
      return 15;
    }
    return DEFAULT_PREWARM_SLICE_TASK_LIMIT;
  }

  function getPrewarmStartDelayForPasses(passes) {
    return hasBlockRenderPass(passes)
      ? 120
      : DEFAULT_PREWARM_START_DELAY_MS;
  }

  function getRenderStabilityFocusRanges() {
    return RENDER_STABILITY_FOCUS_RANGES.map(function cloneRange(range) {
      return Object.assign({}, range);
    });
  }

  function findRenderStabilityFocusRange(zoom, interactionMode) {
    if (interactionMode === "zoom") {
      return {
        key: getRenderPhaseLabel(zoom, interactionMode),
        minZoom: null,
        maxZoom: null,
        expectedBehavior: "interactive tile-only fallback while zooming",
        risk: "settle frame may still be expensive after zoomend",
      };
    }

    return (
      getRenderStabilityFocusRanges().find(function matchesRange(range) {
        var minOk = range.minZoom === null || zoom >= range.minZoom;
        var maxOk = range.maxZoom === null || zoom < range.maxZoom;
        return minOk && maxOk;
      }) || null
    );
  }

  function describePrewarmPlan(passes, aggregation) {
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

  function describeRenderState(zoom, interactionMode, logicalPixelSize) {
    var passes =
      interactionMode === "zoom"
        ? getInteractiveRenderPasses(zoom)
        : getRenderPasses(zoom);
    var focusRange = findRenderStabilityFocusRange(zoom, interactionMode);
    var aggregation = null;

    if (
      logicalPixelSize !== null &&
      logicalPixelSize !== undefined &&
      Number.isFinite(logicalPixelSize)
    ) {
      aggregation = {
        span: resolveStableBlockSpan(null, logicalPixelSize),
        logicalPixelSize: logicalPixelSize,
        usePrecisePixelGrid:
          logicalPixelSize >= 6 &&
          zoom >= PRECISE_PIXEL_GRID_START_ZOOM &&
          interactionMode !== "zoom",
      };
    }

    return {
      zoom: zoom,
      interactionMode: interactionMode || null,
      phaseLabel: getRenderPhaseLabel(zoom, interactionMode),
      focusRange: focusRange,
      passes: passes.map(function clonePass(pass) {
        return Object.assign({}, pass);
      }),
      hasBlockPass: hasBlockRenderPass(passes),
      aggregation: aggregation,
      prewarm: describePrewarmPlan(passes, aggregation),
    };
  }

  var api = {
    ZOOM_BLEND_STOPS: ZOOM_BLEND_STOPS,
    PRECISE_PIXEL_GRID_START_ZOOM: PRECISE_PIXEL_GRID_START_ZOOM,
    BLOCK_AGGREGATION_HYSTERESIS: BLOCK_AGGREGATION_HYSTERESIS,
    BLOCK_AGGREGATION_TARGET_SCREEN_SIZE: BLOCK_AGGREGATION_TARGET_SCREEN_SIZE,
    ALLOWED_BLOCK_SPANS: ALLOWED_BLOCK_SPANS.slice(),
    DEFAULT_PREWARM_TILE_LIMIT: DEFAULT_PREWARM_TILE_LIMIT,
    DEFAULT_PREWARM_BLOCK_LIMIT: DEFAULT_PREWARM_BLOCK_LIMIT,
    DEFAULT_PREWARM_SLICE_TASK_LIMIT: DEFAULT_PREWARM_SLICE_TASK_LIMIT,
    DEFAULT_PREWARM_START_DELAY_MS: DEFAULT_PREWARM_START_DELAY_MS,
    smoothStep: smoothStep,
    getRenderPasses: getRenderPasses,
    getInteractiveRenderPasses: getInteractiveRenderPasses,
    hasBlockRenderPass: hasBlockRenderPass,
    getRenderPhaseLabel: getRenderPhaseLabel,
    normalizeBlockSpan: normalizeBlockSpan,
    getBlockAggregationSpanForLogicalPixelSize: getBlockAggregationSpanForLogicalPixelSize,
    shouldPromoteBlockSpan: shouldPromoteBlockSpan,
    shouldDemoteBlockSpan: shouldDemoteBlockSpan,
    getFinerBlockSpan: getFinerBlockSpan,
    getCoarserBlockSpan: getCoarserBlockSpan,
    resolveStableBlockSpan: resolveStableBlockSpan,
    getPrewarmTileLimitForPasses: getPrewarmTileLimitForPasses,
    getPrewarmBlockLimitForAggregation: getPrewarmBlockLimitForAggregation,
    getPrewarmSliceLimitForAggregation: getPrewarmSliceLimitForAggregation,
    getPrewarmStartDelayForPasses: getPrewarmStartDelayForPasses,
    getRenderStabilityFocusRanges: getRenderStabilityFocusRanges,
    findRenderStabilityFocusRange: findRenderStabilityFocusRange,
    describePrewarmPlan: describePrewarmPlan,
    describeRenderState: describeRenderState,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }

  global.FOWRenderPlanning = api;
})(typeof window !== "undefined" ? window : globalThis);
