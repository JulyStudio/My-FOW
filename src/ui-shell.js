(function initUiShellModule(global) {
  "use strict";

  function createUiShellApi(options) {
    options = options || {};

    var state = options.state || {};
    var refs = options.refs || {};
    var deps = options.deps || {};

    var hasRouteResults = deps.hasRouteResults || function hasNoRouteResults() {
      return false;
    };
    var updateTopStatusChips = deps.updateTopStatusChips || function noop() {};
    var isCompactViewport = deps.isCompactViewport || function defaultViewport() {
      return false;
    };

    function syncWorkspaceUi() {
      refs.workspaceTabs.forEach(function eachTab(button) {
        var isActive =
          button.getAttribute("data-workspace") === state.currentWorkspace;
        button.classList.toggle("active", isActive);
        button.setAttribute("aria-selected", isActive ? "true" : "false");
      });
      refs.workspacePanels.forEach(function eachPanel(panel) {
        var isActive =
          panel.getAttribute("data-workspace-panel") === state.currentWorkspace;
        panel.classList.toggle("active", isActive);
        panel.hidden = !isActive;
      });
      updateTopStatusChips();
    }

    function syncShellPanels() {
      var compact = isCompactViewport();
      state.isCompactLayout = compact;
      var routeResultsVisible = hasRouteResults();

      if (refs.controlPanel) {
        refs.controlPanel.classList.toggle("is-open", !!state.controlPanelOpen);
      }
      if (refs.resultsPanel) {
        refs.resultsPanel.classList.toggle("is-open", !!state.resultsPanelOpen);
        refs.resultsPanel.classList.toggle("has-routes", routeResultsVisible);
        refs.resultsPanel.classList.toggle("is-empty", !routeResultsVisible);
      }
      if (refs.toggleControlPanelBtn) {
        refs.toggleControlPanelBtn.classList.toggle(
          "active",
          !!state.controlPanelOpen
        );
        refs.toggleControlPanelBtn.setAttribute(
          "aria-expanded",
          state.controlPanelOpen ? "true" : "false"
        );
      }
      if (refs.toggleResultsPanelBtn) {
        refs.toggleResultsPanelBtn.classList.toggle(
          "active",
          !!state.resultsPanelOpen
        );
        refs.toggleResultsPanelBtn.setAttribute(
          "aria-expanded",
          state.resultsPanelOpen ? "true" : "false"
        );
      }
    }

    function setWorkspace(workspace, options) {
      options = options || {};
      if (workspace !== "fog" && workspace !== "route" && workspace !== "edit") {
        return;
      }
      state.currentWorkspace = workspace;
      if (state.isCompactLayout && options.keepControlPanelOpenOnCompact !== false) {
        state.controlPanelOpen = true;
      }
      syncWorkspaceUi();
      syncShellPanels();
    }

    function setControlPanelOpen(open) {
      state.controlPanelOpen = Boolean(open);
      syncShellPanels();
    }

    function setResultsPanelOpen(open) {
      state.resultsPanelOpen = Boolean(open);
      syncShellPanels();
    }

    function syncResponsiveLayout(force) {
      var compact = isCompactViewport();
      if (!force && compact === state.isCompactLayout) {
        syncShellPanels();
        return;
      }
      state.isCompactLayout = compact;
      if (compact) {
        state.controlPanelOpen = true;
        state.resultsPanelOpen = hasRouteResults();
      } else {
        state.controlPanelOpen = true;
        state.resultsPanelOpen = false;
      }
      syncShellPanels();
    }

    function request(intent, payload) {
      payload = payload || {};

      if (intent === "show-workspace") {
        setWorkspace(payload.workspace, payload);
        if (typeof payload.controlPanelOpen === "boolean") {
          setControlPanelOpen(payload.controlPanelOpen);
        }
        if (typeof payload.resultsPanelOpen === "boolean") {
          setResultsPanelOpen(payload.resultsPanelOpen);
        }
        return;
      }

      if (intent === "fog-archive-loaded") {
        setWorkspace("fog");
        setControlPanelOpen(true);
        setResultsPanelOpen(false);
        return;
      }

      if (intent === "open-amap-config") {
        setWorkspace("fog");
        setControlPanelOpen(true);
        return;
      }

      if (intent === "route-results-ready") {
        setWorkspace("route");
        setResultsPanelOpen(true);
        if (state.isCompactLayout && payload.hideControlPanelOnCompact) {
          setControlPanelOpen(false);
        } else if (typeof payload.controlPanelOpen === "boolean") {
          setControlPanelOpen(payload.controlPanelOpen);
        }
        return;
      }

      if (intent === "route-results-cleared") {
        setResultsPanelOpen(false);
        return;
      }

      if (intent === "enter-edit") {
        setWorkspace("edit");
        setControlPanelOpen(true);
        return;
      }

      if (intent === "exit-edit") {
        if (typeof payload.controlPanelOpen === "boolean") {
          setControlPanelOpen(payload.controlPanelOpen);
        } else {
          setControlPanelOpen(true);
        }
      }
    }

    return {
      syncWorkspaceUi: syncWorkspaceUi,
      syncShellPanels: syncShellPanels,
      setWorkspace: setWorkspace,
      setControlPanelOpen: setControlPanelOpen,
      setResultsPanelOpen: setResultsPanelOpen,
      syncResponsiveLayout: syncResponsiveLayout,
      request: request,
    };
  }

  global.FOWUiShell = {
    create: createUiShellApi,
  };
})(window);
