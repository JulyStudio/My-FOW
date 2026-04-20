const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const zlib = require("zlib");

const root = path.resolve(__dirname, "..");
const fowSource = fs.readFileSync(path.join(root, "src", "fow.js"), "utf8");
const indexSource = fs.readFileSync(path.join(root, "index.html"), "utf8");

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
  pako: {
    inflate(input) {
      return new Uint8Array(zlib.inflateSync(Buffer.from(input)));
    },
    deflate(input) {
      return new Uint8Array(zlib.deflateSync(Buffer.from(input)));
    },
  },
};
context.window = context;

vm.createContext(context);
vm.runInContext(fowSource, context, { filename: "fow.js" });

const FOW = context.FOW;

function setBitmapBit(bitmap, pixelX, pixelY, bit) {
  const bitOffset = 7 - (pixelX % 8);
  const byteIndex = Math.floor(pixelX / 8) + pixelY * 8;
  if (bit) {
    bitmap[byteIndex] |= 1 << bitOffset;
  } else {
    bitmap[byteIndex] &= ~(1 << bitOffset);
  }
}

function createBlock(x, y, visitedPixels) {
  const bitmap = new Uint8Array(512);
  visitedPixels.forEach(([pixelX, pixelY]) => {
    setBitmapBit(bitmap, pixelX, pixelY, 1);
  });
  return {
    x,
    y,
    bitmap,
    extraData: new Uint8Array(3),
    isVisited(pixelX, pixelY) {
      const bitOffset = 7 - (pixelX % 8);
      const byteIndex = Math.floor(pixelX / 8) + pixelY * 8;
      return (this.bitmap[byteIndex] & (1 << bitOffset)) !== 0;
    },
  };
}

function createTile(tileX, tileY, blocks) {
  return {
    filename: `tile-${tileX}-${tileY}`,
    id: tileY * 512 + tileX,
    x: tileX,
    y: tileY,
    blocks: new Map(
      blocks.map((block) => [`${block.x}:${block.y}`, block])
    ),
    getBounds() {
      const northWest = FOW.tileXYToLngLat(tileX, tileY);
      const southEast = FOW.tileXYToLngLat(tileX + 1, tileY + 1);
      return {
        west: Math.min(northWest[0], southEast[0]),
        south: Math.min(northWest[1], southEast[1]),
        east: Math.max(northWest[0], southEast[0]),
        north: Math.max(northWest[1], southEast[1]),
      };
    },
  };
}

function lngLatForPixel(tileX, tileY, pixelX, pixelY) {
  const tilePixelSize = FOW.TILE_WIDTH * FOW.BITMAP_WIDTH;
  const globalX = tileX * tilePixelSize + pixelX;
  const globalY = tileY * tilePixelSize + pixelY;
  const [lng, lat] = FOW.globalPixelToLngLat(globalX, globalY);
  return { lng, lat };
}

function run() {
  const archive = new FOW.FogMapArchive(
    new Map([
      [
        "0:0",
        createTile(0, 0, [createBlock(0, 0, [[3, 4]])]),
      ],
    ]),
    {}
  );

  const existingPoint = lngLatForPixel(0, 0, 3, 4);
  assert.strictEqual(
    archive.isVisitedLngLat(existingPoint.lng, existingPoint.lat),
    true,
    "existing visited pixel should be readable"
  );

  const eraseResult = archive.setPixelBit(0, 0, 0, 0, 3, 4, 0);
  assert.strictEqual(eraseResult.changed, true, "erasing an explored pixel should report a change");
  assert.strictEqual(
    archive.hasModifiedTiles(),
    true,
    "changing an existing explored pixel should mark the archive as modified"
  );
  assert.strictEqual(
    archive.isVisitedLngLat(existingPoint.lng, existingPoint.lat),
    false,
    "modified tiles should override original tile reads"
  );

  const restoreResult = archive.setPixelBit(0, 0, 0, 0, 3, 4, 1);
  assert.strictEqual(restoreResult.changed, true, "restoring the original pixel should report a change");
  assert.strictEqual(
    archive.hasModifiedTiles(),
    false,
    "restoring the original tile state should clear modified tile tracking"
  );
  assert.strictEqual(
    archive.getEffectiveTile(0, 0),
    archive.tiles.get("0:0"),
    "reverted tiles should fall back to the original tile again"
  );

  const addResult = archive.setPixelBit(1, 1, 0, 0, 10, 10, 1);
  assert.strictEqual(addResult.changed, true, "painting into a blank tile should create a modified tile");
  const newPoint = lngLatForPixel(1, 1, 10, 10);
  assert.strictEqual(
    archive.isVisitedLngLat(newPoint.lng, newPoint.lat),
    true,
    "newly painted pixels in blank tiles should become readable"
  );

  const noopErase = archive.setPixelBit(2, 2, 0, 0, 5, 5, 0);
  assert.strictEqual(noopErase.changed, false, "erasing an empty pixel should be a no-op");
  assert.strictEqual(archive.getEffectiveTile(2, 2), undefined, "no-op erases should not create tiles");

  const noopEraseInExistingTile = archive.setPixelBit(0, 0, 0, 0, 12, 12, 0);
  assert.strictEqual(
    noopEraseInExistingTile.changed,
    false,
    "erasing an already empty pixel inside an existing tile should stay a no-op"
  );
  assert.strictEqual(
    archive.hasModifiedTiles(),
    true,
    "the no-op erase inside an existing tile should not create extra modified tiles"
  );

  const removeNewPixel = archive.setPixelBit(1, 1, 0, 0, 10, 10, 0);
  assert.strictEqual(removeNewPixel.changed, true, "erasing the new pixel should report a change");
  assert.strictEqual(
    archive.hasModifiedTiles(),
    false,
    "erasing the last pixel in a new tile should prune the temporary modified tile"
  );
  assert.strictEqual(
    archive.exportModifiedTiles().length,
    0,
    "fully reverted edits should not export any modified tile fragments"
  );

  assert.ok(
    !indexSource.includes("window.state"),
    "index.html should not rely on the stale inline window.state bridge"
  );
}

run();
console.log("fog-edit.test.js: ok");
