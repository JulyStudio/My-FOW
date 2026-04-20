const assert = require("assert");
const planning = require("../src/render-planning.js");

function findBlockPass(passes) {
  return passes.find((pass) => pass.renderKind === "block");
}

function run() {
  assert.strictEqual(
    planning.getRenderPhaseLabel(7.5, null),
    "overview-only",
    "low zoom should stay in overview-only"
  );
  assert.strictEqual(
    planning.getRenderPhaseLabel(8.6, null),
    "overview-medium-blend",
    "overview/medium boundary should expose the blend phase"
  );
  assert.strictEqual(
    planning.getRenderPhaseLabel(10.7, null),
    "medium-dense-blend",
    "medium/dense boundary should expose the blend phase"
  );
  assert.strictEqual(
    planning.getRenderPhaseLabel(12.86, null),
    "tile-block-blend",
    "tile/block boundary should expose the blend phase"
  );
  assert.strictEqual(
    planning.getRenderPhaseLabel(17, "zoom"),
    "interactive-dense-tile",
    "interactive zooming should stay on the dense tile path while the camera is moving"
  );
  assert.strictEqual(
    planning.PRECISE_PIXEL_GRID_START_ZOOM,
    18,
    "precise pixel grid should start above the first dense-block threshold"
  );
  assert.ok(
    Array.isArray(planning.ALLOWED_BLOCK_SPANS) &&
      planning.ALLOWED_BLOCK_SPANS.includes(10) &&
      planning.ALLOWED_BLOCK_SPANS.includes(12) &&
      planning.ALLOWED_BLOCK_SPANS.includes(64),
    "block aggregation should expose a multi-step ladder up to span 64"
  );

  const blendPasses = planning.getRenderPasses(12.86);
  assert.strictEqual(blendPasses.length, 2, "tile/block blend should produce two passes");
  assert.ok(
    blendPasses.some((pass) => pass.renderKind === "tile"),
    "blend phase should keep the tile pass"
  );
  assert.ok(
    findBlockPass(blendPasses),
    "blend phase should include the block pass"
  );
  assert.ok(
    planning.hasBlockRenderPass(blendPasses),
    "block pass detection should succeed in tile/block blend"
  );

  const interactivePasses = planning.getInteractiveRenderPasses(16.2);
  assert.deepStrictEqual(
    interactivePasses,
    [{ detailLevel: 64, alpha: 1, renderKind: "tile" }],
    "interactive high zoom should stay on the tile path"
  );

  const focusRanges = planning.getRenderStabilityFocusRanges();
  assert.ok(
    focusRanges.some((item) => item.key === "tile-block-blend"),
    "focus ranges should include the tile/block blend risk zone"
  );
  assert.strictEqual(
    planning.findRenderStabilityFocusRange(12.86, null).key,
    "tile-block-blend",
    "12.86 should land in the tile/block blend focus range"
  );
  assert.strictEqual(
    planning.findRenderStabilityFocusRange(16.2, "zoom").key,
    "interactive-dense-tile",
    "interactive zooming should report the interactive dense-tile focus range"
  );

  assert.strictEqual(
    planning.getBlockAggregationSpanForLogicalPixelSize(2.1),
    3,
    "mid-high zoom should now resolve to an intermediate span instead of jumping from 2 to 4"
  );
  assert.strictEqual(
    planning.getBlockAggregationSpanForLogicalPixelSize(1.55),
    4,
    "zoom-out progression should keep marching through finer-grained intermediate spans"
  );
  assert.strictEqual(
    planning.getBlockAggregationSpanForLogicalPixelSize(1.0),
    6,
    "logical pixel size near 1 should resolve to span 6 instead of freezing at span 8"
  );
  assert.strictEqual(
    planning.getBlockAggregationSpanForLogicalPixelSize(0.74),
    10,
    "lower zoom should continue into double-digit spans"
  );
  assert.strictEqual(
    planning.getBlockAggregationSpanForLogicalPixelSize(0.5),
    12,
    "lower zoom should expose the 12x12 aggregation stage"
  );

  assert.strictEqual(
    planning.resolveStableBlockSpan(10, 0.75),
    10,
    "span hysteresis should not immediately promote 10 -> 8 near the new boundary"
  );
  assert.strictEqual(
    planning.resolveStableBlockSpan(10, 0.8),
    8,
    "span should promote once the finer span clears the hysteresis margin"
  );
  assert.strictEqual(
    planning.resolveStableBlockSpan(8, 0.72),
    8,
    "span hysteresis should not immediately demote 8 -> 10 near the new boundary"
  );
  assert.strictEqual(
    planning.resolveStableBlockSpan(8, 0.7),
    10,
    "span should demote once the coarser span becomes necessary"
  );
  assert.strictEqual(
    planning.resolveStableBlockSpan(2, 6.5),
    1,
    "high logical pixel size should eventually promote to span 1"
  );

  assert.strictEqual(
    planning.getPrewarmTileLimitForPasses(planning.getRenderPasses(12)),
    planning.DEFAULT_PREWARM_TILE_LIMIT,
    "dense tile phase should keep the larger tile prewarm budget"
  );
  assert.strictEqual(
    planning.getPrewarmTileLimitForPasses(blendPasses),
    12,
    "tile/block blend should reduce the tile prewarm budget"
  );
  assert.strictEqual(
    planning.getPrewarmBlockLimitForAggregation({ span: 1, usePrecisePixelGrid: true }),
    48,
    "precise block rendering should use the smallest block prewarm budget"
  );
  assert.strictEqual(
    planning.getPrewarmBlockLimitForAggregation({ span: 4, usePrecisePixelGrid: false }),
    124,
    "mid-span block rendering should use the updated intermediate block prewarm budget"
  );
  assert.strictEqual(
    planning.getPrewarmBlockLimitForAggregation({ span: 12, usePrecisePixelGrid: false }),
    192,
    "double-digit spans should receive a larger block prewarm budget"
  );
  assert.strictEqual(
    planning.getPrewarmSliceLimitForAggregation({ span: 2, usePrecisePixelGrid: false }),
    8,
    "span 2 block rendering should use the medium slice budget"
  );
  assert.strictEqual(
    planning.getPrewarmSliceLimitForAggregation({ span: 4, usePrecisePixelGrid: false }),
    10,
    "span 4 block rendering should use the new intermediate slice budget"
  );
  assert.strictEqual(
    planning.getPrewarmStartDelayForPasses(blendPasses),
    120,
    "tile/block blend should delay prewarm so the settle frame lands first"
  );

  const prewarmDescription = planning.describePrewarmPlan(blendPasses, {
    span: 2,
    usePrecisePixelGrid: false,
  });
  assert.deepStrictEqual(
    prewarmDescription,
    {
      hasBlockPass: true,
      tileLimit: 12,
      blockLimit: 84,
      sliceLimit: 8,
      startDelayMs: 120,
      blockAggregationSpan: 2,
      usePrecisePixelGrid: false,
    },
    "prewarm description should expose the effective budgets for the current passes"
  );

  const renderState = planning.describeRenderState(17.1, null, 6.4);
  assert.strictEqual(
    renderState.phaseLabel,
    "dense-block",
    "describeRenderState should expose the current phase label"
  );
  assert.strictEqual(
    renderState.aggregation.span,
    1,
    "high logical pixel size should resolve to the finest block span"
  );
  assert.strictEqual(
    renderState.aggregation.usePrecisePixelGrid,
    false,
    "dense-block should keep solid block rendering until the higher precise-grid zoom"
  );
  const preciseRenderState = planning.describeRenderState(18.1, null, 6.4);
  assert.strictEqual(
    preciseRenderState.aggregation.usePrecisePixelGrid,
    true,
    "precise pixel grid should enable only after the dedicated start zoom"
  );
  assert.strictEqual(
    preciseRenderState.prewarm.blockLimit,
    48,
    "precise pixel grid should use the tightest block prewarm budget"
  );
}

try {
  run();
  console.log("render-planning.test.js: ok");
} catch (error) {
  console.error(error);
  process.exit(1);
}
