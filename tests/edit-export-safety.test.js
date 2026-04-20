const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const zlib = require("zlib");

const safety = require("../src/edit-export-safety.js");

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
    blocks: new Map(blocks.map((block) => [`${block.x}:${block.y}`, block])),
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

function run() {
  const archive = new FOW.FogMapArchive(
    new Map([["0:0", createTile(0, 0, [createBlock(0, 0, [[3, 4]])])]]),
    {}
  );

  archive.setPixelBit(0, 0, 0, 0, 3, 4, 0);
  archive.setPixelBit(2, 3, 1, 1, 9, 10, 1);

  const summary = safety.summarizeArchiveChanges(archive);
  assert.strictEqual(summary.hasChanges, true, "summary should detect pending edits");
  assert.strictEqual(summary.modifiedTileCount, 2, "two tiles should be counted as modified");
  assert.strictEqual(summary.newTileCount, 1, "one of the modified tiles should be new");
  assert.strictEqual(summary.changedBlockCount, 2, "each touched block should be counted once");
  assert.strictEqual(summary.changedPixelCount, 2, "two changed pixels should be counted");
  assert.deepStrictEqual(
    summary.tileRange,
    { minX: 0, maxX: 2, minY: 0, maxY: 3 },
    "tile range should cover all touched tiles"
  );
  assert.notStrictEqual(summary.fingerprint, "empty", "dirty archives should get a stable fingerprint");

  const fingerprintA = summary.fingerprint;
  const fingerprintB = safety.summarizeArchiveChanges(archive).fingerprint;
  assert.strictEqual(fingerprintA, fingerprintB, "fingerprint should be stable for the same edit set");

  archive.setPixelBit(0, 0, 0, 0, 3, 4, 1);
  archive.setPixelBit(2, 3, 1, 1, 9, 10, 0);
  const reverted = safety.summarizeArchiveChanges(archive);
  assert.deepStrictEqual(
    reverted,
    {
      hasChanges: false,
      modifiedTileCount: 0,
      newTileCount: 0,
      changedBlockCount: 0,
      changedPixelCount: 0,
      tileRange: null,
      fingerprint: "empty",
    },
    "fully reverted edits should collapse back to the empty summary"
  );

  const pixelSummary = safety.summarizeChangedPixels([
    { tileX: 1, tileY: 2, blockX: 3, blockY: 4, pixelX: 5, pixelY: 6, newBit: 1 },
    { tileX: 1, tileY: 2, blockX: 3, blockY: 4, pixelX: 5, pixelY: 6, newBit: 1 },
    { tileX: 1, tileY: 2, blockX: 3, blockY: 4, pixelX: 6, pixelY: 6, newBit: 1 },
    { tileX: 5, tileY: 7, blockX: 0, blockY: 1, pixelX: 2, pixelY: 3, newBit: 1 },
  ]);
  assert.strictEqual(pixelSummary.modifiedTileCount, 2, "pixel summary should track touched tiles");
  assert.strictEqual(pixelSummary.changedBlockCount, 2, "pixel summary should track touched blocks");
  assert.strictEqual(pixelSummary.changedPixelCount, 3, "pixel summary should de-duplicate repeated pixels");
  assert.deepStrictEqual(
    pixelSummary.tileRange,
    { minX: 1, maxX: 5, minY: 2, maxY: 7 },
    "pixel summary should expose the touched tile range"
  );
}

try {
  run();
  console.log("edit-export-safety.test.js: ok");
} catch (error) {
  console.error(error);
  process.exit(1);
}
