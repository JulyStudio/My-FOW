(function editExportSafetyModule(global) {
  "use strict";

  function createEmptySummary() {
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

  function xyKey(x, y) {
    return x + ":" + y;
  }

  function parseTileKey(tileKey) {
    var parts = String(tileKey || "").split(":");
    return {
      x: Number(parts[0]),
      y: Number(parts[1]),
    };
  }

  function getTileBlock(tile, blockX, blockY) {
    if (!tile || !tile.blocks) {
      return null;
    }
    if (typeof tile.blocks.get === "function") {
      return tile.blocks.get(xyKey(blockX, blockY)) || null;
    }
    if (Array.isArray(tile.blocks)) {
      for (var index = 0; index < tile.blocks.length; index += 1) {
        var block = tile.blocks[index];
        if (block && block.x === blockX && block.y === blockY) {
          return block;
        }
      }
    }
    return null;
  }

  function forEachTileBlock(tile, callback) {
    if (!tile || !tile.blocks || typeof callback !== "function") {
      return;
    }
    if (Array.isArray(tile.blocks)) {
      tile.blocks.forEach(function eachBlock(block) {
        if (block) {
          callback(block, xyKey(block.x, block.y));
        }
      });
      return;
    }
    if (typeof tile.blocks.forEach === "function") {
      tile.blocks.forEach(function eachBlock(block, blockKey) {
        if (block) {
          callback(block, blockKey || xyKey(block.x, block.y));
        }
      });
    }
  }

  function createFnvHash() {
    return {
      value: 0x811c9dc5,
    };
  }

  function hashByte(state, byteValue) {
    state.value ^= byteValue & 0xff;
    state.value = Math.imul(state.value, 0x01000193) >>> 0;
  }

  function hashString(state, text) {
    var value = String(text || "");
    for (var index = 0; index < value.length; index += 1) {
      hashByte(state, value.charCodeAt(index));
    }
  }

  function hashBytes(state, bytes) {
    if (!bytes || typeof bytes.length !== "number") {
      hashString(state, "null");
      return;
    }
    for (var index = 0; index < bytes.length; index += 1) {
      hashByte(state, bytes[index]);
    }
  }

  function finalizeHash(state) {
    return ("00000000" + state.value.toString(16)).slice(-8);
  }

  function countSetBits(byteValue) {
    var value = byteValue & 0xff;
    var count = 0;
    while (value) {
      value &= value - 1;
      count += 1;
    }
    return count;
  }

  function countBitmapBits(bitmap) {
    if (!bitmap || typeof bitmap.length !== "number") {
      return 0;
    }
    var total = 0;
    for (var index = 0; index < bitmap.length; index += 1) {
      total += countSetBits(bitmap[index]);
    }
    return total;
  }

  function countBitmapBitDelta(leftBitmap, rightBitmap) {
    var length = Math.max(
      leftBitmap && typeof leftBitmap.length === "number" ? leftBitmap.length : 0,
      rightBitmap && typeof rightBitmap.length === "number" ? rightBitmap.length : 0
    );
    var total = 0;
    for (var index = 0; index < length; index += 1) {
      var leftValue = leftBitmap && index < leftBitmap.length ? leftBitmap[index] : 0;
      var rightValue = rightBitmap && index < rightBitmap.length ? rightBitmap[index] : 0;
      total += countSetBits(leftValue ^ rightValue);
    }
    return total;
  }

  function areByteViewsEqual(left, right) {
    if (left === right) {
      return true;
    }
    if (!left && !right) {
      return true;
    }
    if (!left || !right || left.length !== right.length) {
      return false;
    }
    for (var index = 0; index < left.length; index += 1) {
      if (left[index] !== right[index]) {
        return false;
      }
    }
    return true;
  }

  function updateTileRange(summary, tileX, tileY) {
    if (!summary.tileRange) {
      summary.tileRange = {
        minX: tileX,
        maxX: tileX,
        minY: tileY,
        maxY: tileY,
      };
      return;
    }
    summary.tileRange.minX = Math.min(summary.tileRange.minX, tileX);
    summary.tileRange.maxX = Math.max(summary.tileRange.maxX, tileX);
    summary.tileRange.minY = Math.min(summary.tileRange.minY, tileY);
    summary.tileRange.maxY = Math.max(summary.tileRange.maxY, tileY);
  }

  function sortTileKeys(tileKeys) {
    return tileKeys.slice().sort(function compare(left, right) {
      var leftParsed = parseTileKey(left);
      var rightParsed = parseTileKey(right);
      if (leftParsed.y !== rightParsed.y) {
        return leftParsed.y - rightParsed.y;
      }
      return leftParsed.x - rightParsed.x;
    });
  }

  function summarizeArchiveChanges(archive) {
    var summary = createEmptySummary();
    if (!archive || !archive.modifiedTiles || archive.modifiedTiles.size === 0) {
      return summary;
    }

    var hashState = createFnvHash();
    var tileKeys = sortTileKeys(Array.from(archive.modifiedTiles.keys()));

    tileKeys.forEach(function eachTileKey(tileKey) {
      var modifiedTile = archive.modifiedTiles.get(tileKey);
      if (!modifiedTile) {
        return;
      }

      var originalTile =
        archive.tiles && typeof archive.tiles.get === "function"
          ? archive.tiles.get(tileKey)
          : null;
      var tileCoords = parseTileKey(tileKey);
      var tileChangedBlocks = 0;
      var tileChangedPixels = 0;
      var blockKeys = [];

      hashString(hashState, "tile:" + tileKey + ";");
      forEachTileBlock(modifiedTile, function eachBlock(_block, blockKey) {
        blockKeys.push(blockKey);
      });
      blockKeys.sort().forEach(function eachBlockKey(blockKey) {
        var parts = blockKey.split(":");
        var blockX = Number(parts[0]);
        var blockY = Number(parts[1]);
        var modifiedBlock = getTileBlock(modifiedTile, blockX, blockY);
        var originalBlock = getTileBlock(originalTile, blockX, blockY);
        var pixelDelta = originalTile
          ? countBitmapBitDelta(
              modifiedBlock ? modifiedBlock.bitmap : null,
              originalBlock ? originalBlock.bitmap : null
            )
          : countBitmapBits(modifiedBlock ? modifiedBlock.bitmap : null);
        var extraChanged = !areByteViewsEqual(
          modifiedBlock ? modifiedBlock.extraData : null,
          originalBlock ? originalBlock.extraData : null
        );

        if (pixelDelta === 0 && !extraChanged) {
          return;
        }

        tileChangedBlocks += 1;
        tileChangedPixels += pixelDelta;

        hashString(hashState, "block:" + blockKey + ";");
        hashBytes(hashState, modifiedBlock ? modifiedBlock.bitmap : null);
        hashString(hashState, "|");
        hashBytes(hashState, modifiedBlock ? modifiedBlock.extraData : null);
        hashString(hashState, ";");
      });

      if (tileChangedBlocks === 0) {
        return;
      }

      summary.hasChanges = true;
      summary.modifiedTileCount += 1;
      summary.changedBlockCount += tileChangedBlocks;
      summary.changedPixelCount += tileChangedPixels;
      if (!originalTile) {
        summary.newTileCount += 1;
      }
      updateTileRange(summary, tileCoords.x, tileCoords.y);
    });

    summary.fingerprint = summary.hasChanges ? finalizeHash(hashState) : "empty";
    return summary;
  }

  function summarizeChangedPixels(pixelChanges) {
    var summary = createEmptySummary();
    if (!Array.isArray(pixelChanges) || pixelChanges.length === 0) {
      return summary;
    }

    var hashState = createFnvHash();
    var uniquePixels = new Set();
    var uniqueTiles = new Set();
    var uniqueBlocks = new Set();

    pixelChanges.forEach(function eachPixel(change) {
      if (!change) {
        return;
      }
      var pixelKey = [
        change.tileX,
        change.tileY,
        change.blockX,
        change.blockY,
        change.pixelX,
        change.pixelY,
        change.newBit,
      ].join(":");
      if (uniquePixels.has(pixelKey)) {
        return;
      }
      uniquePixels.add(pixelKey);
      uniqueTiles.add(xyKey(change.tileX, change.tileY));
      uniqueBlocks.add(
        change.tileX + ":" + change.tileY + ":" + change.blockX + ":" + change.blockY
      );
      updateTileRange(summary, change.tileX, change.tileY);
      hashString(hashState, pixelKey + ";");
    });

    if (uniquePixels.size === 0) {
      return summary;
    }

    summary.hasChanges = true;
    summary.modifiedTileCount = uniqueTiles.size;
    summary.changedBlockCount = uniqueBlocks.size;
    summary.changedPixelCount = uniquePixels.size;
    summary.fingerprint = finalizeHash(hashState);
    return summary;
  }

  var api = {
    createEmptySummary: createEmptySummary,
    summarizeArchiveChanges: summarizeArchiveChanges,
    summarizeChangedPixels: summarizeChangedPixels,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }

  global.FOWEditExportSafety = api;
})(typeof window !== "undefined" ? window : globalThis);
