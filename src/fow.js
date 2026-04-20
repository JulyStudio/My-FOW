(function attachFogParser(global) {
  "use strict";

  var MAP_WIDTH = 512;
  var TILE_WIDTH = 128;
  var BITMAP_WIDTH = 64;
  var TILE_HEADER_LEN = TILE_WIDTH * TILE_WIDTH;
  var TILE_HEADER_SIZE = TILE_HEADER_LEN * 2;
  var BLOCK_BITMAP_SIZE = 512;
  var BLOCK_EXTRA_SIZE = 3;
  var BLOCK_SIZE = BLOCK_BITMAP_SIZE + BLOCK_EXTRA_SIZE;
  var GLOBAL_PIXEL_SCALE = MAP_WIDTH * TILE_WIDTH * BITMAP_WIDTH;
  var MAX_LAT = 85.0511287798066;
  var FILENAME_MASK1 = "olhwjsktri";
  var FILENAME_MASK2 = "eizxdwknmo";
  var FILENAME_ENCODING = {};

  for (var i = 0; i < FILENAME_MASK1.length; i += 1) {
    FILENAME_ENCODING[FILENAME_MASK1.charAt(i)] = i;
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function modulo(value, mod) {
    return ((value % mod) + mod) % mod;
  }

  function looksLikeTileFilename(filename) {
    if (!filename || filename.length < 7) {
      return false;
    }
    var prefix = filename.slice(0, 4);
    var core = filename.slice(4, -2);
    var suffix = filename.slice(-2);
    if (!/^[0-9a-f]{4}$/i.test(prefix)) {
      return false;
    }
    if (!core) {
      return false;
    }
    for (var index = 0; index < core.length; index += 1) {
      if (FILENAME_ENCODING[core.charAt(index)] === undefined) {
        return false;
      }
    }
    for (var suffixIndex = 0; suffixIndex < suffix.length; suffixIndex += 1) {
      if (FILENAME_MASK2.indexOf(suffix.charAt(suffixIndex)) === -1) {
        return false;
      }
    }
    return true;
  }

  function xyKey(x, y) {
    return x + ":" + y;
  }

  function normalizeFilename(filename) {
    return filename.replace(/^.*[\\/]/, "");
  }

  function lngLatToTileXY(lng, lat) {
    var normalizedLat = clamp(lat, -MAX_LAT, MAX_LAT);
    var x = ((lng + 180) / 360) * MAP_WIDTH;
    var y =
      ((Math.PI - Math.asinh(Math.tan((normalizedLat * Math.PI) / 180))) * MAP_WIDTH) /
      (2 * Math.PI);
    return [x, y];
  }

  function tileXYToLngLat(x, y) {
    var lng = (x / MAP_WIDTH) * 360 - 180;
    var lat = (Math.atan(Math.sinh(Math.PI - (2 * Math.PI * y) / MAP_WIDTH)) * 180) / Math.PI;
    return [lng, lat];
  }

  function lngLatToGlobalPixel(lng, lat) {
    var tileXY = lngLatToTileXY(lng, lat);
    var x = Math.floor(tileXY[0] * TILE_WIDTH * BITMAP_WIDTH);
    var y = Math.floor(tileXY[1] * TILE_WIDTH * BITMAP_WIDTH);
    return [modulo(x, GLOBAL_PIXEL_SCALE), clamp(y, 0, GLOBAL_PIXEL_SCALE - 1)];
  }

  function globalPixelToLngLat(globalX, globalY) {
    return tileXYToLngLat(
      (globalX + 0.5) / (TILE_WIDTH * BITMAP_WIDTH),
      (globalY + 0.5) / (TILE_WIDTH * BITMAP_WIDTH)
    );
  }

  function decodeTileId(filename) {
    var encoded = filename.slice(4, -2);
    var digits = "";
    for (var i = 0; i < encoded.length; i += 1) {
      var decoded = FILENAME_ENCODING[encoded.charAt(i)];
      if (decoded === undefined) {
        throw new Error("Unsupported tile filename: " + filename);
      }
      digits += String(decoded);
    }
    return Number.parseInt(digits, 10);
  }

  function encodeTileId(id) {
    var digits = String(Math.max(0, Number(id) || 0));
    var encoded = "";
    for (var index = 0; index < digits.length; index += 1) {
      encoded += FILENAME_MASK1.charAt(Number(digits.charAt(index)) || 0);
    }
    return encoded;
  }

  function buildTileFilename(id) {
    var prefix = ("0000" + (id & 0xffff).toString(16)).slice(-4);
    return prefix + encodeTileId(id) + FILENAME_MASK2.slice(0, 2);
  }

  function Block(x, y, bitmap, extraData) {
    this.x = x;
    this.y = y;
    this.bitmap = bitmap;
    this.extraData = extraData;
  }

  Block.prototype.isVisited = function isVisited(pixelX, pixelY) {
    var bitOffset = 7 - (pixelX % 8);
    var i = Math.floor(pixelX / 8);
    var j = pixelY;
    return (this.bitmap[i + j * 8] & (1 << bitOffset)) !== 0;
  };

  function readBlockBit(block, pixelX, pixelY) {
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

  function Tile(filename, id, x, y, blocks) {
    this.filename = filename;
    this.sourceName = filename;
    this.id = id;
    this.x = x;
    this.y = y;
    this.blocks = blocks;
  }

  Tile.create = function createTile(filename, rawBuffer) {
    var id = decodeTileId(filename);
    var x = id % MAP_WIDTH;
    var y = Math.floor(id / MAP_WIDTH);
    var inflated = global.pako.inflate(new Uint8Array(rawBuffer));
    var headerView = new DataView(inflated.buffer, inflated.byteOffset, TILE_HEADER_SIZE);
    var blocks = new Map();

    for (var i = 0; i < TILE_HEADER_LEN; i += 1) {
      var blockIndex = headerView.getUint16(i * 2, true);
      if (blockIndex > 0) {
        var blockX = i % TILE_WIDTH;
        var blockY = Math.floor(i / TILE_WIDTH);
        var startOffset = TILE_HEADER_SIZE + (blockIndex - 1) * BLOCK_SIZE;
        var endOffset = startOffset + BLOCK_SIZE;
        var blockData = inflated.slice(startOffset, endOffset);
        blocks.set(
          xyKey(blockX, blockY),
          new Block(
            blockX,
            blockY,
            blockData.slice(0, BLOCK_BITMAP_SIZE),
            blockData.slice(BLOCK_BITMAP_SIZE, BLOCK_SIZE)
          )
        );
      }
    }

    return new Tile(filename, id, x, y, blocks);
  };

  Tile.prototype.getBounds = function getBounds() {
    var northWest = tileXYToLngLat(this.x, this.y);
    var southEast = tileXYToLngLat(this.x + 1, this.y + 1);
    return {
      west: Math.min(northWest[0], southEast[0]),
      south: Math.min(northWest[1], southEast[1]),
      east: Math.max(northWest[0], southEast[0]),
      north: Math.max(northWest[1], southEast[1]),
    };
  };

  function getTileBoundsFromXY(tileX, tileY) {
    var northWest = tileXYToLngLat(tileX, tileY);
    var southEast = tileXYToLngLat(tileX + 1, tileY + 1);
    return {
      west: Math.min(northWest[0], southEast[0]),
      south: Math.min(northWest[1], southEast[1]),
      east: Math.max(northWest[0], southEast[0]),
      north: Math.max(northWest[1], southEast[1]),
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

  function isArrayBufferViewEqual(left, right) {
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

  function isBlockEmpty(block) {
    if (!block || !block.bitmap) {
      return true;
    }
    for (var index = 0; index < block.bitmap.length; index += 1) {
      if (block.bitmap[index] !== 0) {
        return false;
      }
    }
    return true;
  }

  function areBlocksEquivalent(left, right) {
    if (!left && !right) {
      return true;
    }
    if (!left || !right) {
      return false;
    }
    return (
      isArrayBufferViewEqual(left.bitmap, right.bitmap) &&
      isArrayBufferViewEqual(left.extraData, right.extraData)
    );
  }

  function getTileBlockCount(tile) {
    if (!tile || !tile.blocks) {
      return 0;
    }
    if (typeof tile.blocks.size === "number") {
      return tile.blocks.size;
    }
    if (Array.isArray(tile.blocks)) {
      return tile.blocks.length;
    }
    return 0;
  }

  function doTilesMatchExactly(leftTile, rightTile) {
    if (!leftTile && !rightTile) {
      return true;
    }
    if (!leftTile || !rightTile) {
      return false;
    }
    if (getTileBlockCount(leftTile) !== getTileBlockCount(rightTile)) {
      return false;
    }
    var matches = true;
    rightTile.blocks.forEach(function eachOriginalBlock(originalBlock, blockKey) {
      if (!matches) {
        return;
      }
      var leftBlock = getTileBlock(leftTile, originalBlock.x, originalBlock.y);
      if (!areBlocksEquivalent(leftBlock, originalBlock)) {
        matches = false;
      }
    });
    if (!matches) {
      return false;
    }
    leftTile.blocks.forEach(function eachModifiedBlock(modifiedBlock, blockKey) {
      if (!matches) {
        return;
      }
      var rightBlock = getTileBlock(rightTile, modifiedBlock.x, modifiedBlock.y);
      if (!areBlocksEquivalent(modifiedBlock, rightBlock)) {
        matches = false;
      }
    });
    return matches;
  }

  function createEditableTile(tileX, tileY, sourceTile) {
    var bounds =
      sourceTile && typeof sourceTile.getBounds === "function"
        ? sourceTile.getBounds()
        : getTileBoundsFromXY(tileX, tileY);
    return {
      filename: sourceTile ? sourceTile.filename : null,
      sourceName: sourceTile ? sourceTile.sourceName || sourceTile.filename : null,
      id: sourceTile ? sourceTile.id : tileY * MAP_WIDTH + tileX,
      key: xyKey(tileX, tileY),
      x: tileX,
      y: tileY,
      blocks: new Map(),
      boundsByMode: {
        wgs84: bounds,
      },
      getBounds: function getBounds() {
        return bounds;
      },
    };
  }

  function expandArchiveBoundsForTile(archive, tileX, tileY) {
    var tileBounds = getTileBoundsFromXY(tileX, tileY);
    if (!archive.bounds) {
      archive.bounds = tileBounds;
      return;
    }
    archive.bounds = {
      west: Math.min(archive.bounds.west, tileBounds.west),
      south: Math.min(archive.bounds.south, tileBounds.south),
      east: Math.max(archive.bounds.east, tileBounds.east),
      north: Math.max(archive.bounds.north, tileBounds.north),
    };
  }

  function FogMapArchive(tiles, stats) {
    this.tiles = tiles;
    this.tileCount = tiles.size;
    this.blockCount = 0;
    this.bounds = null;
    this.stats = stats || {
      totalFiles: 0,
      candidateFiles: 0,
      loadedFiles: 0,
      skippedFiles: 0,
    };
    this.modifiedTiles = new Map();
    this.undoStack = [];
    this.redoStack = [];
    this.activeStroke = null;

    var bounds = {
      west: Infinity,
      south: Infinity,
      east: -Infinity,
      north: -Infinity,
    };

    tiles.forEach(function eachTile(tile) {
      this.blockCount += tile.blocks.size;
      var tileBounds = tile.getBounds();
      bounds.west = Math.min(bounds.west, tileBounds.west);
      bounds.south = Math.min(bounds.south, tileBounds.south);
      bounds.east = Math.max(bounds.east, tileBounds.east);
      bounds.north = Math.max(bounds.north, tileBounds.north);
    }, this);

    if (tiles.size > 0) {
      this.bounds = bounds;
    }
  }

  FogMapArchive.fromFiles = function fromFiles(fileEntries) {
    var tiles = new Map();
    var stats = {
      totalFiles: fileEntries.length,
      candidateFiles: 0,
      loadedFiles: 0,
      skippedFiles: 0,
    };
    fileEntries.forEach(function eachEntry(entry) {
      var filename = normalizeFilename(entry.name || entry.filename || "");
      if (!looksLikeTileFilename(filename)) {
        stats.skippedFiles += 1;
        return;
      }
      stats.candidateFiles += 1;
      try {
        var tile = Tile.create(filename, entry.data);
        tile.sourceName = entry.name || entry.filename || filename;
        if (tile.blocks.size > 0) {
          tiles.set(xyKey(tile.x, tile.y), tile);
          stats.loadedFiles += 1;
        }
      } catch (error) {
        stats.skippedFiles += 1;
        console.warn("Skipped invalid tile:", filename, error);
      }
    });

    return new FogMapArchive(tiles, stats);
  };

  FogMapArchive.fromZip = async function fromZip(arrayBuffer) {
    var zip = await global.JSZip.loadAsync(arrayBuffer);
    var pending = [];

    Object.keys(zip.files).forEach(function eachKey(key) {
      var zipEntry = zip.files[key];
      if (zipEntry.dir) {
        return;
      }
      pending.push(
        zipEntry.async("arraybuffer").then(function onLoaded(data) {
          return {
            name: zipEntry.name,
            data: data,
          };
        })
      );
    });

    return FogMapArchive.fromFiles(await Promise.all(pending));
  };

  FogMapArchive.fromInputFiles = async function fromInputFiles(files) {
    if (!files || files.length === 0) {
      throw new Error("No archive files selected.");
    }

    var asArray = Array.prototype.slice.call(files);
    if (asArray.length === 1 && /\.zip$/i.test(asArray[0].name)) {
      return FogMapArchive.fromZip(await asArray[0].arrayBuffer());
    }

    var entries = await Promise.all(
      asArray.map(function eachFile(file) {
        return file.arrayBuffer().then(function onLoaded(data) {
          return { name: file.name, data: data };
        });
      })
    );

    return FogMapArchive.fromFiles(entries);
  };

  FogMapArchive.prototype.isVisitedLngLat = function isVisitedLngLat(lng, lat) {
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      return false;
    }

    var globalPixel = lngLatToGlobalPixel(lng, lat);
    var tilePixelSize = TILE_WIDTH * BITMAP_WIDTH;
    var tileX = Math.floor(globalPixel[0] / tilePixelSize);
    var tileY = Math.floor(globalPixel[1] / tilePixelSize);
    var tile = this.getEffectiveTile(tileX, tileY);

    if (!tile) {
      return false;
    }

    var localX = globalPixel[0] - tileX * tilePixelSize;
    var localY = globalPixel[1] - tileY * tilePixelSize;
    var blockX = Math.floor(localX / BITMAP_WIDTH);
    var blockY = Math.floor(localY / BITMAP_WIDTH);
    var block = getTileBlock(tile, blockX, blockY);

    if (!block) {
      return false;
    }

    return readBlockBit(block, localX % BITMAP_WIDTH, localY % BITMAP_WIDTH);
  };

  FogMapArchive.prototype.getCenter = function getCenter() {
    if (!this.bounds) {
      return null;
    }
    return [
      (this.bounds.west + this.bounds.east) / 2,
      (this.bounds.south + this.bounds.north) / 2,
    ];
  };

  FogMapArchive.prototype.describe = function describe() {
    if (!this.bounds) {
      return "未识别到有效的世界迷雾瓦片文件。";
    }
    return [
      "源文件 " + this.stats.totalFiles + " 个",
      "候选瓦片 " + this.stats.candidateFiles + " 个",
      "成功载入 " + this.stats.loadedFiles + " 个",
      "已载入 " + this.tileCount + " 个 tile",
      this.blockCount + " 个 block",
      "范围约为 [" +
        this.bounds.west.toFixed(4) +
        ", " +
        this.bounds.south.toFixed(4) +
        "] - [" +
        this.bounds.east.toFixed(4) +
        ", " +
        this.bounds.north.toFixed(4) +
        "]",
    ].join("，");
  };

  FogMapArchive.prototype.getEffectiveTile = function getEffectiveTile(tileX, tileY) {
    var key = xyKey(tileX, tileY);
    if (this.modifiedTiles.has(key)) {
      return this.modifiedTiles.get(key);
    }
    return this.tiles.get(key);
  };

  FogMapArchive.prototype.setPixelBit = function setPixelBit(tileX, tileY, blockX, blockY, pixelX, pixelY, bit) {
    var tileKey = xyKey(tileX, tileY);
    var blockKey = xyKey(blockX, blockY);
    var originalTile = this.tiles.get(tileKey);
    var modifiedTile = this.modifiedTiles.get(tileKey);
    var effectiveTile = modifiedTile || originalTile;
    var effectiveBlock = getTileBlock(effectiveTile, blockX, blockY);
    var oldBit = readBlockBit(effectiveBlock, pixelX, pixelY) ? 1 : 0;

    if (oldBit === bit) {
      return { oldBit: oldBit, changed: false };
    }

    if (!modifiedTile) {
      modifiedTile = createEditableTile(tileX, tileY, originalTile);
      if (originalTile) {
        originalTile.blocks.forEach(function(block, key) {
          modifiedTile.blocks.set(key, {
            key: tileKey + ":" + block.x + ":" + block.y,
            x: block.x,
            y: block.y,
            bitmap: block.bitmap.slice(),
            extraData: block.extraData ? block.extraData.slice() : null,
          });
        });
      } else {
        expandArchiveBoundsForTile(this, tileX, tileY);
      }
      this.modifiedTiles.set(tileKey, modifiedTile);
    }

    var modifiedBlock = modifiedTile.blocks.get(blockKey);
    if (!modifiedBlock) {
      modifiedBlock = {
        key: tileKey + ":" + blockX + ":" + blockY,
        x: blockX,
        y: blockY,
        bitmap: new Uint8Array(BITMAP_WIDTH * BITMAP_WIDTH / 8),
        extraData: null,
      };
      modifiedTile.blocks.set(blockKey, modifiedBlock);
    }

    var bitOffset = 7 - (pixelX % 8);
    var byteIndex = Math.floor(pixelX / 8) + pixelY * 8;
    if (bit === 1) {
      modifiedBlock.bitmap[byteIndex] |= (1 << bitOffset);
    } else {
      modifiedBlock.bitmap[byteIndex] &= ~(1 << bitOffset);
    }

    if (originalTile) {
      var originalBlock = getTileBlock(originalTile, blockX, blockY);
      if (!originalBlock && isBlockEmpty(modifiedBlock)) {
        modifiedTile.blocks.delete(blockKey);
      }
      if (doTilesMatchExactly(modifiedTile, originalTile)) {
        this.modifiedTiles.delete(tileKey);
      }
    } else {
      if (isBlockEmpty(modifiedBlock)) {
        modifiedTile.blocks.delete(blockKey);
      }
      if (modifiedTile.blocks.size === 0) {
        this.modifiedTiles.delete(tileKey);
      }
    }

    this._visitedPixels = null;
    return { oldBit: oldBit, changed: true };
  };

  FogMapArchive.prototype.getVisitedPixels = function getVisitedPixels() {
    if (this._visitedPixels) {
      return this._visitedPixels;
    }

    var visitedPixels = [];
    this.tiles.forEach(function eachTile(tile) {
      tile.blocks.forEach(function eachBlock(block) {
        var blockBaseX = (tile.x * TILE_WIDTH + block.x) * BITMAP_WIDTH;
        var blockBaseY = (tile.y * TILE_WIDTH + block.y) * BITMAP_WIDTH;
        for (var pixelY = 0; pixelY < BITMAP_WIDTH; pixelY += 1) {
          for (var pixelX = 0; pixelX < BITMAP_WIDTH; pixelX += 1) {
            if (!block.isVisited(pixelX, pixelY)) {
              continue;
            }
            var globalX = blockBaseX + pixelX;
            var globalY = blockBaseY + pixelY;
            var lngLat = globalPixelToLngLat(globalX, globalY);
            visitedPixels.push({
              globalX: globalX,
              globalY: globalY,
              lng: lngLat[0],
              lat: lngLat[1],
            });
          }
        }
      });
    });

    this._visitedPixels = visitedPixels;
    return visitedPixels;
  };

  FogMapArchive.prototype.hasModifiedTiles = function hasModifiedTiles() {
    return !!this.modifiedTiles && this.modifiedTiles.size > 0;
  };

  FogMapArchive.prototype.exportModifiedTiles = function exportModifiedTiles(options) {
    options = options || {};
    var exported = [];
    if (!this.modifiedTiles || this.modifiedTiles.size === 0) {
      return exported;
    }

    this.modifiedTiles.forEach(function eachTile(tile, tileKey) {
      if (!tile) {
        return;
      }

      var blocks = [];
      var blockIndexByKey = new Map();
      var tileBlocks = tile.blocks;
      if (tileBlocks && typeof tileBlocks.forEach === "function") {
        tileBlocks.forEach(function eachBlock(block, blockKey) {
          if (!block || !block.bitmap) {
            return;
          }
          blockIndexByKey.set(blockKey, blocks.length + 1);
          blocks.push(block);
        });
      }

      var header = new Uint8Array(TILE_HEADER_SIZE);
      var headerView = new DataView(header.buffer);

      blockIndexByKey.forEach(function eachIndex(blockIndex, blockKey) {
        var parts = blockKey.split(":");
        var blockX = Number(parts[0]);
        var blockY = Number(parts[1]);
        if (!Number.isFinite(blockX) || !Number.isFinite(blockY)) {
          return;
        }
        var cellIndex = blockY * TILE_WIDTH + blockX;
        headerView.setUint16(cellIndex * 2, blockIndex, true);
      });

      var output = new Uint8Array(TILE_HEADER_SIZE + blocks.length * BLOCK_SIZE);
      output.set(header, 0);

      blocks.forEach(function eachBlock(block, index) {
        var blockOffset = TILE_HEADER_SIZE + index * BLOCK_SIZE;
        output.set(block.bitmap || new Uint8Array(BLOCK_BITMAP_SIZE), blockOffset);
        output.set(
          block.extraData || new Uint8Array(BLOCK_EXTRA_SIZE),
          blockOffset + BLOCK_BITMAP_SIZE
        );
      });

      var filename =
        tile.sourceName ||
        tile.filename ||
        buildTileFilename(tile.id !== undefined ? tile.id : Number(tileKey.split(":")[1]) * MAP_WIDTH + Number(tileKey.split(":")[0]));
      if (options.flattenNames) {
        filename = normalizeFilename(filename);
      }
      exported.push({
        name: filename,
        data: global.pako.deflate(output).buffer,
      });
    });

    return exported;
  };

  global.FOW = {
    FogMapArchive: FogMapArchive,
    MAX_LAT: MAX_LAT,
    lngLatToTileXY: lngLatToTileXY,
    tileXYToLngLat: tileXYToLngLat,
    globalPixelToLngLat: globalPixelToLngLat,
    looksLikeTileFilename: looksLikeTileFilename,
    lngLatToGlobalPixel: lngLatToGlobalPixel,
    TILE_WIDTH: TILE_WIDTH,
    BITMAP_WIDTH: BITMAP_WIDTH,
    buildTileFilename: buildTileFilename,
  };
})(window);
