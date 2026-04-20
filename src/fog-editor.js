(function initFogEditorModule(global) {
  "use strict";

  function createFogEditorApi(options) {
    options = options || {};

    var state = options.state || {};
    var refs = options.refs || {};
    var deps = options.deps || {};

    var syncModifiedTileEntries = deps.syncModifiedTileEntries;
    var getTouchedTileKeys = deps.getTouchedTileKeys;
    var refreshEditExportState = deps.refreshEditExportState;
    var createEmptyEditExportSummary = deps.createEmptyEditExportSummary;
    var updateExportButtonState = deps.updateExportButtonState;
    var updateMapEditDock = deps.updateMapEditDock;
    var requestShellState = deps.requestShellState || function noop() {};
    var cancelPendingBFS = deps.cancelPendingBFS;
    var clearPreviewCanvas = deps.clearPreviewCanvas;
    var updateEditOverlayInteractivity = deps.updateEditOverlayInteractivity;
    var scheduleOverlayPrewarm = deps.scheduleOverlayPrewarm;
    var updateTopStatusChips = deps.updateTopStatusChips;
    var restoreLineStartPreview = deps.restoreLineStartPreview;
    var drawLinePreview = deps.drawLinePreview;
    var applyLineStroke = deps.applyLineStroke;
    var drawEditPreview = deps.drawEditPreview;
    var startStroke = deps.startStroke;
    var endStroke = deps.endStroke;
    var addStrokePixels = deps.addStrokePixels;
    var screenToLngLat = deps.screenToLngLat;
    var shouldUsePrecisePixelPreview = deps.shouldUsePrecisePixelPreview;
    var snapScreenPointToRenderedFogPixel = deps.snapScreenPointToRenderedFogPixel;
    var mapLngLatToFogWgs84 = deps.mapLngLatToFogWgs84;
    var lngLatToGlobalPixel = deps.lngLatToGlobalPixel;
    var logStatus = deps.logStatus || function noop() {};
    var exportFogEdits = deps.exportFogEdits;
    var updateEditToolButtons = deps.updateEditToolButtons;
    var updateBrushSizeButtons = deps.updateBrushSizeButtons;

    function undoEdit() {
      if (!state.fogArchive || !state.fogArchive.undoStack || state.fogArchive.undoStack.length === 0) {
        return;
      }
      var record = state.fogArchive.undoStack.pop();
      state.fogArchive.redoStack = state.fogArchive.redoStack || [];
      state.fogArchive.redoStack.push(record);

      record.pixels.forEach(function eachPixel(p) {
        state.fogArchive.setPixelBit(
          p.tileX,
          p.tileY,
          p.blockX,
          p.blockY,
          p.pixelX,
          p.pixelY,
          p.oldBit
        );
      });

      syncModifiedTileEntries(state.fogArchive, getTouchedTileKeys(record.pixels));

      if (state.fogOverlay) {
        state.fogOverlay.render();
      }
      refreshEditExportState();
      updateUndoRedoButtons();
    }

    function redoEdit() {
      if (!state.fogArchive || !state.fogArchive.redoStack || state.fogArchive.redoStack.length === 0) {
        return;
      }
      var record = state.fogArchive.redoStack.pop();
      state.fogArchive.undoStack = state.fogArchive.undoStack || [];
      state.fogArchive.undoStack.push(record);

      record.pixels.forEach(function eachPixel(p) {
        state.fogArchive.setPixelBit(
          p.tileX,
          p.tileY,
          p.blockX,
          p.blockY,
          p.pixelX,
          p.pixelY,
          p.newBit
        );
      });

      syncModifiedTileEntries(state.fogArchive, getTouchedTileKeys(record.pixels));

      if (state.fogOverlay) {
        state.fogOverlay.render();
      }
      refreshEditExportState();
      updateUndoRedoButtons();
    }

    function updateUndoRedoButtons() {
      var canUndo = !!state.fogArchive && state.fogArchive.undoStack && state.fogArchive.undoStack.length > 0;
      var canRedo = !!state.fogArchive && state.fogArchive.redoStack && state.fogArchive.redoStack.length > 0;
      var summary =
        state.editExport && state.editExport.currentSummary
          ? state.editExport.currentSummary
          : createEmptyEditExportSummary();
      var canExportEdits = !!state.fogArchive && !!summary.hasChanges;
      if (refs.undoBtn) {
        refs.undoBtn.disabled = !canUndo;
      }
      if (refs.redoBtn) {
        refs.redoBtn.disabled = !canRedo;
      }
      if (refs.exportEditBtn) {
        refs.exportEditBtn.disabled = !canExportEdits;
      }
      if (refs.mapUndoBtn) {
        refs.mapUndoBtn.disabled = !canUndo;
      }
      if (refs.mapRedoBtn) {
        refs.mapRedoBtn.disabled = !canRedo;
      }
      if (refs.mapExportEditBtn) {
        refs.mapExportEditBtn.disabled = !canExportEdits;
        refs.mapExportEditBtn.textContent = summary.hasChanges
          ? "导出修改 (" + summary.modifiedTileCount + ")"
          : "导出修改";
      }
      updateExportButtonState(summary);
      updateMapEditDock();
    }

    function getEditToggleLabel() {
      return state.editMode ? "关闭编辑模式(E)" : "启用编辑模式(E)";
    }

    function setEditMode(enabled) {
      state.editMode = Boolean(enabled && state.fogArchive);
      if (state.editMode) {
        requestShellState("enter-edit");
      } else {
        requestShellState("exit-edit", { controlPanelOpen: true });
      }
      var mapContainer = state.map ? state.map.getContainer() : null;
      if (refs.toggleEditBtn) {
        refs.toggleEditBtn.textContent = getEditToggleLabel();
        refs.toggleEditBtn.classList.toggle("edit-active", state.editMode);
      }
      if (mapContainer) {
        mapContainer.classList.toggle("edit-cursor-overlay", state.editMode);
      }
      if (state.map) {
        state.map.setStatus({ dragEnable: !state.editMode, keyboardEnable: !state.editMode });
      }
      if (!state.editMode) {
        cancelPendingBFS();
        state.editToolActive = false;
        state.activeStroke = null;
        state.editLineStart = null;
        clearPreviewCanvas();
      }
      updateEditOverlayInteractivity();
      if (state.fogOverlay) {
        state.fogOverlay.render();
        scheduleOverlayPrewarm(state.fogOverlay);
      }
      updateTopStatusChips();
      updateMapEditDock();
    }

    function attachEditInteractionHandlers(overlay) {
      if (!overlay || !overlay.previewCanvas || typeof overlay.detachEditInteraction === "function") {
        return;
      }

      var canvas = overlay.previewCanvas;

      function getFogPointFromEvent(event) {
        var rect = canvas.getBoundingClientRect();
        var screenPoint = {
          x: event.clientX - rect.left,
          y: event.clientY - rect.top,
        };
        if (
          screenPoint.x < 0 ||
          screenPoint.y < 0 ||
          screenPoint.x > rect.width ||
          screenPoint.y > rect.height
        ) {
          return null;
        }
        var mapPoint = screenToLngLat(screenPoint);
        if (!mapPoint) {
          return null;
        }
        if (shouldUsePrecisePixelPreview()) {
          return snapScreenPointToRenderedFogPixel(screenPoint);
        }
        var fogPoint = mapLngLatToFogWgs84(mapPoint.lng, mapPoint.lat);
        var globalPixel = lngLatToGlobalPixel(fogPoint[0], fogPoint[1]);
        return {
          screenX: screenPoint.x,
          screenY: screenPoint.y,
          globalX: globalPixel.x,
          globalY: globalPixel.y,
          fogLng: fogPoint[0],
          fogLat: fogPoint[1],
        };
      }

      function finishBrushStroke(event) {
        if (canvas.releasePointerCapture && event && event.pointerId !== undefined) {
          try {
            canvas.releasePointerCapture(event.pointerId);
          } catch (_error) {
            // ignore capture mismatches
          }
        }
        if (!state.editMode || !state.editToolActive) {
          return;
        }
        if (state.editTool !== "brush" && state.editTool !== "eraser") {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        state.editToolActive = false;
        endStroke();
      }

      function onPointerDown(event) {
        if (state.fogOverlay !== overlay || !state.editMode || !state.fogArchive || event.button !== 0) {
          return;
        }
        var point = getFogPointFromEvent(event);
        if (!point) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (canvas.setPointerCapture && event.pointerId !== undefined) {
          try {
            canvas.setPointerCapture(event.pointerId);
          } catch (_error) {
            // ignore capture mismatches
          }
        }

        if (state.editTool === "line") {
          if (!state.editLineStart) {
            state.editLineStart = {
              lng: point.fogLng,
              lat: point.fogLat,
              globalX: point.globalX,
              globalY: point.globalY,
            };
            updateMapEditDock();
            drawLinePreview(state.editLineStart, null);
            logStatus("连线工具：已选择起点，移动鼠标预览，再次点击确认终点。");
          } else {
            applyLineStroke(
              state.editLineStart.lng,
              state.editLineStart.lat,
              point.fogLng,
              point.fogLat,
              { x: state.editLineStart.globalX, y: state.editLineStart.globalY },
              { x: point.globalX, y: point.globalY }
            );
            state.editLineStart = null;
            updateMapEditDock();
            clearPreviewCanvas();
            logStatus("连线工具：已绘制完成。");
          }
          return;
        }

        drawEditPreview(point);
        state.editToolActive = true;
        startStroke(point.fogLng, point.fogLat, {
          x: point.globalX,
          y: point.globalY,
        });
      }

      function onPointerMove(event) {
        if (state.fogOverlay !== overlay || !state.editMode || !state.fogArchive) {
          return;
        }
        var point = getFogPointFromEvent(event);
        if (!point) {
          if (!state.editToolActive) {
            if (!restoreLineStartPreview()) {
              clearPreviewCanvas();
            }
          }
          return;
        }
        drawEditPreview(point);
        if (state.editTool === "line") {
          return;
        }
        if (!state.editToolActive || (state.editTool !== "brush" && state.editTool !== "eraser")) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        addStrokePixels(point.fogLng, point.fogLat, {
          x: point.globalX,
          y: point.globalY,
        });
      }

      function onPointerLeave() {
        if (!state.editToolActive) {
          if (!restoreLineStartPreview()) {
            clearPreviewCanvas();
          }
        }
      }

      function onPointerCancel(event) {
        finishBrushStroke(event);
        if (!restoreLineStartPreview()) {
          clearPreviewCanvas();
        }
      }

      canvas.addEventListener("pointerdown", onPointerDown);
      canvas.addEventListener("pointermove", onPointerMove);
      canvas.addEventListener("pointerup", finishBrushStroke);
      canvas.addEventListener("pointercancel", onPointerCancel);
      canvas.addEventListener("pointerleave", onPointerLeave);

      overlay.detachEditInteraction = function detachEditInteraction() {
        canvas.removeEventListener("pointerdown", onPointerDown);
        canvas.removeEventListener("pointermove", onPointerMove);
        canvas.removeEventListener("pointerup", finishBrushStroke);
        canvas.removeEventListener("pointercancel", onPointerCancel);
        canvas.removeEventListener("pointerleave", onPointerLeave);
        overlay.detachEditInteraction = null;
      };
    }

    function bindEditToolEvents() {
      if (!state.map) {
        return;
      }

      if (!bindEditToolEvents._uiBound) {
        bindEditToolEvents._uiBound = true;

        function isTypingTarget(target) {
          if (!target || typeof target !== "object") {
            return false;
          }
          var tagName = target.tagName ? String(target.tagName).toUpperCase() : "";
          return (
            tagName === "INPUT" ||
            tagName === "TEXTAREA" ||
            tagName === "SELECT" ||
            !!target.isContentEditable
          );
        }

        if (refs.toggleEditBtn) {
          refs.toggleEditBtn.textContent = getEditToggleLabel();
          refs.toggleEditBtn.addEventListener("click", function onToggleEdit() {
            setEditMode(!state.editMode);
          });
        }
        if (refs.mapToggleEditBtn) {
          refs.mapToggleEditBtn.addEventListener("click", function onToggleEdit() {
            setEditMode(!state.editMode);
          });
        }

        refs.toolButtons.forEach(function eachButton(button) {
          button.addEventListener("click", function onToolSelect() {
            state.editTool = button.getAttribute("data-tool") || "brush";
            if (state.editTool !== "line") {
              state.editLineStart = null;
            }
            cancelPendingBFS();
            updateEditToolButtons();
            updateEditOverlayInteractivity();
            if (!restoreLineStartPreview()) {
              clearPreviewCanvas();
            }
          });
        });

        refs.sizeButtons.forEach(function eachButton(button) {
          button.addEventListener("click", function onSizeSelect() {
            state.editBrushSize = Math.max(1, Number(button.getAttribute("data-size")) || 1);
            updateBrushSizeButtons();
            if (!restoreLineStartPreview()) {
              clearPreviewCanvas();
            }
          });
        });

        document.addEventListener("keydown", function onEditKeyDown(e) {
          if (
            !e.ctrlKey &&
            !e.metaKey &&
            !e.altKey &&
            e.key &&
            e.key.toLowerCase() === "e" &&
            state.fogArchive &&
            !isTypingTarget(e.target)
          ) {
            e.preventDefault();
            setEditMode(!state.editMode);
            return;
          }
          if (e.key === "Escape") {
            if (state.editLineStart) {
              state.editLineStart = null;
              updateMapEditDock();
              clearPreviewCanvas();
            }
            cancelPendingBFS();
          }
          if (e.ctrlKey && e.key.toLowerCase() === "z") {
            e.preventDefault();
            undoEdit();
          }
          if (e.ctrlKey && e.key.toLowerCase() === "y") {
            e.preventDefault();
            redoEdit();
          }
        });

        if (refs.undoBtn) {
          refs.undoBtn.addEventListener("click", undoEdit);
        }
        if (refs.mapUndoBtn) {
          refs.mapUndoBtn.addEventListener("click", undoEdit);
        }
        if (refs.redoBtn) {
          refs.redoBtn.addEventListener("click", redoEdit);
        }
        if (refs.mapRedoBtn) {
          refs.mapRedoBtn.addEventListener("click", redoEdit);
        }
        if (refs.exportEditBtn) {
          refs.exportEditBtn.addEventListener("click", function onExportEdit() {
            exportFogEdits().catch(function onError(error) {
              logStatus(error.message, "error");
            });
          });
        }
        if (refs.mapExportEditBtn) {
          refs.mapExportEditBtn.addEventListener("click", function onExportEditFromDock() {
            exportFogEdits().catch(function onError(error) {
              logStatus(error.message, "error");
            });
          });
        }
      }

      attachEditInteractionHandlers(state.fogOverlay);
      updateEditToolButtons();
      updateBrushSizeButtons();
      updateUndoRedoButtons();
      updateEditOverlayInteractivity();
    }

    return {
      undoEdit: undoEdit,
      redoEdit: redoEdit,
      updateUndoRedoButtons: updateUndoRedoButtons,
      setEditMode: setEditMode,
      attachEditInteractionHandlers: attachEditInteractionHandlers,
      bindEditToolEvents: bindEditToolEvents,
    };
  }

  global.FOWFogEditor = {
    create: createFogEditorApi,
  };
})(window);
