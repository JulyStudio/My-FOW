const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const zlib = require("zlib");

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

function lngLatForPixel(tileX, tileY, pixelX, pixelY) {
  const tilePixelSize = FOW.TILE_WIDTH * FOW.BITMAP_WIDTH;
  const globalX = tileX * tilePixelSize + pixelX;
  const globalY = tileY * tilePixelSize + pixelY;
  const [lng, lat] = FOW.globalPixelToLngLat(globalX, globalY);
  return { lng, lat };
}

async function run() {
  const seedArchive = new FOW.FogMapArchive(new Map(), {});
  seedArchive.setPixelBit(12, 34, 5, 6, 7, 8, 1);
  const originalEntry = seedArchive.exportModifiedTiles()[0];
  originalEntry.name = `Sync/${originalEntry.name}`;

  const archive = FOW.FogMapArchive.fromFiles([originalEntry]);
  archive.setPixelBit(12, 34, 5, 6, 8, 8, 1);
  archive.setPixelBit(1, 2, 0, 0, 1, 1, 1);

  const exported = archive.exportModifiedTiles();
  assert.strictEqual(exported.length, 2, "two modified tiles should be exported");
  exported.forEach((entry) => {
    assert.ok(
      FOW.looksLikeTileFilename(entry.name.split("/").pop()),
      "exported filename should be parseable"
    );
    assert.ok(entry.data instanceof ArrayBuffer, "exported tile data should be an ArrayBuffer");
  });
  assert.ok(
    exported.some((entry) => entry.name === originalEntry.name),
    "modified original tiles should keep their original relative path/name"
  );

  const flattened = archive.exportModifiedTiles({ flattenNames: true });
  assert.strictEqual(flattened.length, 2, "flattened export should keep the same tile count");
  assert.ok(
    flattened.every((entry) => !entry.name.includes("/") && !entry.name.includes("\\")),
    "flattened export should place tile fragments at the zip root level"
  );
  assert.ok(
    flattened.some((entry) => entry.name === path.basename(originalEntry.name)),
    "flattened export should preserve the original fragment filename"
  );

  const roundTripped = FOW.FogMapArchive.fromFiles(exported);

  const pointA = lngLatForPixel(12, 34, 5 * FOW.BITMAP_WIDTH + 7, 6 * FOW.BITMAP_WIDTH + 8);
  const pointB = lngLatForPixel(12, 34, 5 * FOW.BITMAP_WIDTH + 8, 6 * FOW.BITMAP_WIDTH + 8);
  const pointC = lngLatForPixel(1, 2, 1, 1);
  const emptyNeighbor = lngLatForPixel(1, 2, 2, 1);

  assert.strictEqual(roundTripped.isVisitedLngLat(pointA.lng, pointA.lat), true);
  assert.strictEqual(roundTripped.isVisitedLngLat(pointB.lng, pointB.lat), true);
  assert.strictEqual(roundTripped.isVisitedLngLat(pointC.lng, pointC.lat), true);
  assert.strictEqual(roundTripped.isVisitedLngLat(emptyNeighbor.lng, emptyNeighbor.lat), false);
}

run()
  .then(() => {
    console.log("fog-export.test.js: ok");
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
