const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "..");
const fowSource = fs.readFileSync(path.join(root, "src", "fow.js"), "utf8");

const context = {
  console,
  Uint8Array,
  ArrayBuffer,
  DataView,
  Map,
  Math,
  Number,
  Array,
  Promise,
  window: {},
};
context.window = context;

vm.createContext(context);
vm.runInContext(fowSource, context, { filename: "fow.js" });

const FOW = context.FOW;

function lngLatForPixel(tileX, tileY, pixelX, pixelY) {
  const tilePixelSize = FOW.TILE_WIDTH * FOW.BITMAP_WIDTH;
  const globalX = tileX * tilePixelSize + pixelX;
  const globalY = tileY * tilePixelSize + pixelY;
  const [lng, lat] = FOW.globalPixelToLngLat(globalX, globalY);
  return { lng, lat };
}

function run() {
  assert.strictEqual(FOW.TILE_WIDTH, 128, "each tile should contain 128x128 fog blocks");
  assert.strictEqual(FOW.BITMAP_WIDTH, 64, "each fog block should be 64x64 logical pixels");

  const archive = new FOW.FogMapArchive(new Map(), {});
  const result = archive.setPixelBit(10, 20, 3, 4, 7, 9, 1);
  assert.strictEqual(result.changed, true, "painting a single pixel should create a modified block");

  const modifiedTile = archive.getEffectiveTile(10, 20);
  const modifiedBlock = modifiedTile.blocks.get("3:4");
  assert.ok(modifiedBlock, "modified block should exist");
  assert.strictEqual(
    modifiedBlock.bitmap.length,
    (FOW.BITMAP_WIDTH * FOW.BITMAP_WIDTH) / 8,
    "64x64 bits should be packed into 512 bytes"
  );

  const paintedPoint = lngLatForPixel(
    10,
    20,
    3 * FOW.BITMAP_WIDTH + 7,
    4 * FOW.BITMAP_WIDTH + 9
  );
  assert.strictEqual(
    archive.isVisitedLngLat(paintedPoint.lng, paintedPoint.lat),
    true,
    "painted pixel should be readable"
  );

  const horizontalNeighbor = lngLatForPixel(
    10,
    20,
    3 * FOW.BITMAP_WIDTH + 8,
    4 * FOW.BITMAP_WIDTH + 9
  );
  assert.strictEqual(
    archive.isVisitedLngLat(horizontalNeighbor.lng, horizontalNeighbor.lat),
    false,
    "painting one pixel must not bleed into the next pixel horizontally"
  );

  const verticalNeighbor = lngLatForPixel(
    10,
    20,
    3 * FOW.BITMAP_WIDTH + 7,
    4 * FOW.BITMAP_WIDTH + 10
  );
  assert.strictEqual(
    archive.isVisitedLngLat(verticalNeighbor.lng, verticalNeighbor.lat),
    false,
    "painting one pixel must not bleed into the next pixel vertically"
  );
}

run();
console.log("fog-storage-granularity.test.js: ok");
