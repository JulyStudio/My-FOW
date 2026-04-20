(function initFogStorageModule(global) {
  "use strict";

  function createFogStorageApi(options) {
    options = options || {};

    var refs = options.refs || {};
    var constants = options.constants || {};
    var deps = options.deps || {};

    var FOG_ARCHIVE_DB_NAME = constants.dbName;
    var FOG_ARCHIVE_DB_VERSION = constants.dbVersion;
    var FOG_ARCHIVE_STORE_NAME = constants.storeName;
    var FOG_ARCHIVE_STORE_KEY = constants.storeKey;

    var confirmDiscardPendingEdits =
      deps.confirmDiscardPendingEdits || function allowByDefault() { return true; };
    var setFogSummary = deps.setFogSummary || function noop() {};
    var logStatus = deps.logStatus || function noop() {};
    var applyFogArchive = deps.applyFogArchive;

    function openFogArchiveDatabase() {
      if (!global.indexedDB) {
        return Promise.resolve(null);
      }

      return new Promise(function openDatabase(resolve, reject) {
        var request = global.indexedDB.open(
          FOG_ARCHIVE_DB_NAME,
          FOG_ARCHIVE_DB_VERSION
        );

        request.onupgradeneeded = function onUpgrade(event) {
          var db = event.target.result;
          if (!db.objectStoreNames.contains(FOG_ARCHIVE_STORE_NAME)) {
            db.createObjectStore(FOG_ARCHIVE_STORE_NAME);
          }
        };

        request.onsuccess = function onSuccess() {
          resolve(request.result);
        };

        request.onerror = function onError() {
          reject(request.error || new Error("Failed to open IndexedDB."));
        };
      });
    }

    function readFogArchiveCache() {
      return openFogArchiveDatabase().then(function onDatabase(db) {
        if (!db) {
          return null;
        }

        return new Promise(function readValue(resolve, reject) {
          var transaction = db.transaction(FOG_ARCHIVE_STORE_NAME, "readonly");
          var store = transaction.objectStore(FOG_ARCHIVE_STORE_NAME);
          var request = store.get(FOG_ARCHIVE_STORE_KEY);

          request.onsuccess = function onSuccess() {
            resolve(request.result || null);
          };
          request.onerror = function onError() {
            reject(request.error || new Error("Failed to read fog archive cache."));
          };
          transaction.oncomplete = function onComplete() {
            db.close();
          };
        });
      });
    }

    function writeFogArchiveCache(value) {
      return openFogArchiveDatabase().then(function onDatabase(db) {
        if (!db) {
          return;
        }

        return new Promise(function writeValue(resolve, reject) {
          var transaction = db.transaction(FOG_ARCHIVE_STORE_NAME, "readwrite");
          var store = transaction.objectStore(FOG_ARCHIVE_STORE_NAME);
          var request = store.put(value, FOG_ARCHIVE_STORE_KEY);

          request.onsuccess = function onSuccess() {
            resolve();
          };
          request.onerror = function onError() {
            reject(request.error || new Error("Failed to write fog archive cache."));
          };
          transaction.oncomplete = function onComplete() {
            db.close();
          };
        });
      });
    }

    function clearFogArchiveCache() {
      return openFogArchiveDatabase().then(function onDatabase(db) {
        if (!db) {
          return;
        }

        return new Promise(function clearValue(resolve, reject) {
          var transaction = db.transaction(FOG_ARCHIVE_STORE_NAME, "readwrite");
          var store = transaction.objectStore(FOG_ARCHIVE_STORE_NAME);
          var request = store.delete(FOG_ARCHIVE_STORE_KEY);

          request.onsuccess = function onSuccess() {
            resolve();
          };
          request.onerror = function onError() {
            reject(request.error || new Error("Failed to clear fog archive cache."));
          };
          transaction.oncomplete = function onComplete() {
            db.close();
          };
        });
      });
    }

    function serializeInputFiles(files) {
      if (!files || files.length === 0) {
        return Promise.resolve([]);
      }

      var asArray = Array.prototype.slice.call(files);
      return Promise.all(
        asArray.map(function eachFile(file) {
          return file.arrayBuffer().then(function onLoaded(data) {
            return {
              name: file.name,
              type: file.type || "",
              lastModified: Number(file.lastModified) || 0,
              data: data,
            };
          });
        })
      );
    }

    function buildFogArchiveFromEntries(entries) {
      if (!entries || entries.length === 0) {
        throw new Error("No archive files selected.");
      }

      if (entries.length === 1 && /\.zip$/i.test(entries[0].name || "")) {
        return global.FOW.FogMapArchive.fromZip(entries[0].data);
      }

      return global.FOW.FogMapArchive.fromFiles(entries);
    }

    function persistFogArchiveEntries(entries) {
      if (!entries || entries.length === 0) {
        return Promise.resolve();
      }

      return writeFogArchiveCache({
        savedAt: Date.now(),
        entries: entries.map(function mapEntry(entry) {
          return {
            name: entry.name,
            type: entry.type || "",
            lastModified: Number(entry.lastModified) || 0,
            data: entry.data,
          };
        }),
      });
    }

    function restoreFogArchiveEntries() {
      return readFogArchiveCache().then(function onCache(payload) {
        if (!payload) {
          return {
            status: "empty",
            savedAt: 0,
            entries: [],
          };
        }
        if (!Array.isArray(payload.entries) || payload.entries.length === 0) {
          return {
            status: "invalid",
            savedAt: Number(payload.savedAt) || 0,
            entries: [],
          };
        }
        return {
          status: "ready",
          savedAt: Number(payload.savedAt) || 0,
          entries: payload.entries,
        };
      });
    }

    async function importFogArchive(files) {
      if (!files || files.length === 0) {
        return;
      }
      if (!confirmDiscardPendingEdits("导入新的迷雾存档")) {
        if (refs.fogFileInput) {
          refs.fogFileInput.value = "";
        }
        logStatus("已取消导入，当前会话中的未导出修改已保留。");
        return;
      }
      if (!global.JSZip || !global.pako || !global.FOW) {
        throw new Error("解析依赖尚未准备好，请刷新页面后重试。");
      }

      setFogSummary("正在解析《世界迷雾》存档...", true);
      logStatus("开始解析世界迷雾存档。");
      var entries = await serializeInputFiles(files);
      var archive = await buildFogArchiveFromEntries(entries);
      if (!archive || archive.tileCount === 0) {
        throw new Error("没有识别到有效的 Sync 瓦片文件。");
      }

      await applyFogArchive(archive);
      persistFogArchiveEntries(entries).catch(function onPersistError(error) {
        logStatus("存档已导入，但本地缓存失败: " + error.message, "error");
      });
    }

    async function restorePersistedFogArchive() {
      if (!global.JSZip || !global.pako || !global.FOW) {
        return;
      }

      var cacheState = await restoreFogArchiveEntries();
      if (!cacheState || cacheState.status === "empty") {
        return;
      }
      if (cacheState.status !== "ready") {
        await clearFogArchiveCache().catch(function ignoreClearCacheError() {
          return null;
        });
        throw new Error("检测到损坏的本地迷雾缓存，已清除，请重新导入。");
      }

      var entries = cacheState.entries;
      setFogSummary("正在恢复上次导入的世界迷雾存档...", true);
      logStatus("检测到本地缓存，正在恢复上次导入的世界迷雾存档。");
      try {
        var archive = await buildFogArchiveFromEntries(entries);
        if (!archive || archive.tileCount === 0) {
          throw new Error("本地缓存的迷雾存档无效");
        }
        await applyFogArchive(archive, { restored: true });
      } catch (_error) {
        await clearFogArchiveCache().catch(function ignoreClearCacheError() {
          return null;
        });
        throw new Error("本地迷雾缓存恢复失败，已清除，请重新导入。");
      }
    }

    return {
      openFogArchiveDatabase: openFogArchiveDatabase,
      readFogArchiveCache: readFogArchiveCache,
      writeFogArchiveCache: writeFogArchiveCache,
      clearFogArchiveCache: clearFogArchiveCache,
      serializeInputFiles: serializeInputFiles,
      buildFogArchiveFromEntries: buildFogArchiveFromEntries,
      persistFogArchiveEntries: persistFogArchiveEntries,
      restoreFogArchiveEntries: restoreFogArchiveEntries,
      importFogArchive: importFogArchive,
      restorePersistedFogArchive: restorePersistedFogArchive,
    };
  }

  global.FOWFogStorage = {
    create: createFogStorageApi,
  };
})(window);
