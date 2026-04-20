(function initAmapConfigModule(global) {
  "use strict";

  function createAmapConfigApi(options) {
    options = options || {};

    var refs = options.refs || {};
    var state = options.state || {};
    var storageKeys = options.storageKeys || {};
    var defaultKeys = options.defaultKeys || {};
    var logStatus = options.logStatus || function noop() {};
    var requestShellState = options.requestShellState || function noop() {};

    function resetSavedCredentials() {
      try {
        localStorage.removeItem("fow-map.amap-security-code");
      } catch (_error) {
        // ignore storage-denied cases
      }
      logStatus("已清空旧版缓存的 securityJsCode。当前版本默认不再注入它。");
    }

    function readLocalStorageValue(key) {
      try {
        return localStorage.getItem(key) || "";
      } catch (_error) {
        return "";
      }
    }

    function writeLocalStorageValue(key, value) {
      localStorage.setItem(key, value);
    }

    function removeLocalStorageValue(key) {
      localStorage.removeItem(key);
    }

    function getStoredAmapConfig() {
      return {
        jsKey: readLocalStorageValue(storageKeys.js).trim(),
        webServiceKey: readLocalStorageValue(storageKeys.web).trim(),
      };
    }

    function getEffectiveAmapJsKey() {
      var storedConfig = getStoredAmapConfig();
      return storedConfig.jsKey || defaultKeys.js || "";
    }

    function getEffectiveAmapWebServiceKey() {
      var storedConfig = getStoredAmapConfig();
      return storedConfig.webServiceKey || defaultKeys.web || "";
    }

    function hasConfiguredAmapJsKey() {
      return !!getEffectiveAmapJsKey();
    }

    function hasConfiguredAmapWebServiceKey() {
      return !!getEffectiveAmapWebServiceKey();
    }

    function hasConfiguredAmapKeys() {
      return hasConfiguredAmapJsKey() && hasConfiguredAmapWebServiceKey();
    }

    function maskCredential(value) {
      var text = String(value || "").trim();
      if (!text) {
        return "未填写";
      }
      if (text.length <= 8) {
        return text;
      }
      return text.slice(0, 4) + "..." + text.slice(-4);
    }

    function syncAmapConfigUi() {
      var config = getStoredAmapConfig();

      if (refs.amapJsKeyInput) {
        refs.amapJsKeyInput.value = config.jsKey;
      }
      if (refs.amapWebServiceKeyInput) {
        refs.amapWebServiceKeyInput.value = config.webServiceKey;
      }
      if (refs.clearAmapConfigBtn) {
        refs.clearAmapConfigBtn.disabled = !config.jsKey && !config.webServiceKey;
      }
      if (refs.amapConfigSummary) {
        refs.amapConfigSummary.hidden = true;
      }
    }

    function saveAmapConfig() {
      if (!refs.amapJsKeyInput || !refs.amapWebServiceKeyInput) {
        return;
      }
      var jsKey = refs.amapJsKeyInput.value.trim();
      var webServiceKey = refs.amapWebServiceKeyInput.value.trim();

      if ((!jsKey && webServiceKey) || (jsKey && !webServiceKey)) {
        logStatus("请同时填写 JS API Key 和 Web Service Key。", "error");
        return;
      }

      try {
        if (!jsKey && !webServiceKey) {
          removeLocalStorageValue(storageKeys.js);
          removeLocalStorageValue(storageKeys.web);
          syncAmapConfigUi();
          logStatus("已清空自定义高德 Key。当前仓库不再内置默认 Key，请重新填写后再刷新。");
          return;
        }

        writeLocalStorageValue(storageKeys.js, jsKey);
        writeLocalStorageValue(storageKeys.web, webServiceKey);
        syncAmapConfigUi();
        logStatus("已保存自定义高德 Key。刷新页面后，地图与路线请求会使用新配置。");
      } catch (error) {
        logStatus("保存高德 Key 失败：" + error.message, "error");
      }
    }

    function clearAmapConfig() {
      try {
        removeLocalStorageValue(storageKeys.js);
        removeLocalStorageValue(storageKeys.web);
        syncAmapConfigUi();
        logStatus("已清空自定义高德 Key。");
      } catch (error) {
        logStatus("清空高德 Key 失败：" + error.message, "error");
      }
    }

    function ensureAmapJsKeyConfigured() {
      var key = getEffectiveAmapJsKey();
      if (!key) {
        throw new Error("请先在“迷雾 > 高德 API”里填写 JS API Key，再刷新页面加载地图。");
      }
      return key;
    }

    function ensureAmapWebServiceKeyConfigured() {
      var key = getEffectiveAmapWebServiceKey();
      if (!key) {
        throw new Error("请先在“迷雾 > 高德 API”里填写 Web Service Key，再进行搜索或路线规划。");
      }
      return key;
    }

    function closeAmapConfigModal() {
      if (!state.amapConfigModal || !state.amapConfigModal.root) {
        return;
      }
      state.amapConfigModal.root.hidden = true;
      state.amapConfigModal.root.setAttribute("aria-hidden", "true");
      document.body.classList.remove("route-qr-modal-open");
    }

    function focusAmapConfigInputs() {
      requestShellState("open-amap-config");
      if (refs.amapJsKeyInput && typeof refs.amapJsKeyInput.focus === "function") {
        refs.amapJsKeyInput.focus();
        refs.amapJsKeyInput.select();
      }
    }

    function ensureAmapConfigModal() {
      if (state.amapConfigModal && state.amapConfigModal.root && state.amapConfigModal.root.isConnected) {
        return state.amapConfigModal;
      }

      var root = document.createElement("div");
      root.className = "route-qr-modal";
      root.hidden = true;
      root.setAttribute("aria-hidden", "true");

      var backdrop = document.createElement("div");
      backdrop.className = "route-qr-modal-backdrop";
      root.appendChild(backdrop);

      var dialog = document.createElement("section");
      dialog.className = "route-qr-dialog";
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      dialog.setAttribute("aria-label", "配置高德 API");

      var head = document.createElement("div");
      head.className = "route-qr-dialog-head";

      var titleGroup = document.createElement("div");
      titleGroup.className = "route-qr-dialog-title-group";

      var title = document.createElement("h3");
      title.className = "route-qr-dialog-title";
      title.textContent = "先配置高德 API";
      titleGroup.appendChild(title);

      var subtitle = document.createElement("p");
      subtitle.className = "route-qr-dialog-subtitle";
      subtitle.textContent =
        "公开仓库默认不内置高德 Key。请先填写你自己的 JS API Key 和 Web Service Key；Key 只保存在当前浏览器，然后刷新页面。";
      titleGroup.appendChild(subtitle);

      var closeButton = document.createElement("button");
      closeButton.type = "button";
      closeButton.className = "ghost route-qr-close";
      closeButton.textContent = "关闭";
      closeButton.addEventListener("click", closeAmapConfigModal);

      head.appendChild(titleGroup);
      head.appendChild(closeButton);
      dialog.appendChild(head);

      var meta = document.createElement("div");
      meta.className = "route-qr-meta";
      meta.textContent =
        "填写位置：控制台 > 迷雾 > 高德 API。保存后刷新，地图、搜索和路线规划才会可用；不要把自己的 Key 提交到仓库。";
      dialog.appendChild(meta);

      var hint = document.createElement("div");
      hint.className = "route-export-note route-qr-hint";
      hint.textContent =
        "如果你只是临时体验这个仓库，先去高德开放平台申请一组测试 Key 即可。";
      dialog.appendChild(hint);

      var actions = document.createElement("div");
      actions.className = "route-qr-actions";

      var openButton = document.createElement("button");
      openButton.type = "button";
      openButton.className = "secondary route-export-copy";
      openButton.textContent = "打开配置";
      openButton.addEventListener("click", function onOpenConfig() {
        closeAmapConfigModal();
        focusAmapConfigInputs();
      });
      actions.appendChild(openButton);

      dialog.appendChild(actions);
      root.appendChild(dialog);

      root.addEventListener("click", function onRootClick(event) {
        if (event.target === root || event.target === backdrop) {
          closeAmapConfigModal();
        }
      });

      document.body.appendChild(root);
      state.amapConfigModal = {
        root: root,
        dialog: dialog,
      };
      return state.amapConfigModal;
    }

    function showAmapConfigModal() {
      var modal = ensureAmapConfigModal();
      modal.root.hidden = false;
      modal.root.setAttribute("aria-hidden", "false");
      document.body.classList.add("route-qr-modal-open");
    }

    function loadAmapScript() {
      if (global.AMap) {
        return Promise.resolve(global.AMap);
      }

      return new Promise(function createAmapLoader(resolve, reject) {
        global._AMapSecurityConfig = undefined;
        var jsKey;
        try {
          jsKey = ensureAmapJsKeyConfigured();
        } catch (error) {
          reject(error);
          return;
        }

        var script = document.createElement("script");
        script.src =
          "https://webapi.amap.com/maps?v=2.0&key=" +
          encodeURIComponent(jsKey) +
          "&plugin=AMap.Scale,AMap.ToolBar";
        script.async = true;
        script.onload = function onLoaded() {
          resolve(global.AMap);
        };
        script.onerror = function onError() {
          reject(new Error("高德 JS API 加载失败，请检查网络或 Key 配置。"));
        };
        document.head.appendChild(script);
      });
    }

    return {
      resetSavedCredentials: resetSavedCredentials,
      getStoredAmapConfig: getStoredAmapConfig,
      hasConfiguredAmapJsKey: hasConfiguredAmapJsKey,
      hasConfiguredAmapWebServiceKey: hasConfiguredAmapWebServiceKey,
      hasConfiguredAmapKeys: hasConfiguredAmapKeys,
      getEffectiveAmapJsKey: getEffectiveAmapJsKey,
      getEffectiveAmapWebServiceKey: getEffectiveAmapWebServiceKey,
      syncAmapConfigUi: syncAmapConfigUi,
      saveAmapConfig: saveAmapConfig,
      clearAmapConfig: clearAmapConfig,
      ensureAmapJsKeyConfigured: ensureAmapJsKeyConfigured,
      ensureAmapWebServiceKeyConfigured: ensureAmapWebServiceKeyConfigured,
      closeAmapConfigModal: closeAmapConfigModal,
      focusAmapConfigInputs: focusAmapConfigInputs,
      ensureAmapConfigModal: ensureAmapConfigModal,
      showAmapConfigModal: showAmapConfigModal,
      loadAmapScript: loadAmapScript,
    };
  }

  global.FOWAmapConfig = {
    create: createAmapConfigApi,
  };
})(window);
