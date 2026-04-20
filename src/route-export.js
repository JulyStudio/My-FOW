(function initRouteExportModule(global) {
  "use strict";

  function createRouteExportApi(options) {
    options = options || {};

    var state = options.state || {};
    var refs = options.refs || {};
    var constants = options.constants || {};
    var deps = options.deps || {};

    var logStatus = deps.logStatus || function noop() {};
    var getPathTotalDistance = deps.getPathTotalDistance;
    var getPathMidpoint = deps.getPathMidpoint;
    var haversineDistance = deps.haversineDistance;
    var getPathSamplePoints = deps.getPathSamplePoints;
    var getPointToSegmentDistanceMeters = deps.getPointToSegmentDistanceMeters;
    var formatAmapUriCoordinate = deps.formatAmapUriCoordinate;
    var writeRouteCandidateToFog = deps.writeRouteCandidateToFog;
    var gcj2wgs = deps.gcj2wgs;
    var kmlEsc = deps.kmlEsc;
    var formatDuration = deps.formatDuration;

    function pickAmapNavigationPolicy(candidate) {
      var codes = (candidate && candidate.strategyCodes) || [];
      if (codes.indexOf(9) >= 0) {
        return {
          code: 6,
          label: "不走高速且避拥堵",
          note: "",
        };
      }
      if (codes.indexOf(7) >= 0) {
        return {
          code: 7,
          label: "收费更少且避拥堵",
          note: "",
        };
      }
      if (codes.indexOf(6) >= 0 || codes.indexOf(9) >= 0) {
        return {
          code: 3,
          label: "不走高速",
          note: "",
        };
      }
      if (codes.indexOf(1) >= 0 || codes.indexOf(7) >= 0) {
        return {
          code: 2,
          label: "避免收费",
          note: "",
        };
      }
      if (codes.indexOf(4) >= 0 || codes.indexOf(7) >= 0 || codes.indexOf(9) >= 0) {
        return { code: 1, label: "避免拥堵", note: "" };
      }
      if (codes.indexOf(2) >= 0) {
        return {
          code: 0,
          label: "推荐方案",
          note: "手机高德对“距离优先”会回落为推荐策略，已额外携带路线锚点尽量逼近当前候选路径。",
        };
      }
      return { code: 0, label: "推荐方案", note: "" };
    }

    function pickDrivingExportViaPoint(candidate) {
      if (
        !candidate ||
        !candidate.pathArrays ||
        !candidate.pathArrays[0] ||
        candidate.pathArrays[0].length < 3 ||
        !state.routePoints.start ||
        !state.routePoints.end
      ) {
        return null;
      }

      var path = candidate.pathArrays[0];
      var totalDistance = getPathTotalDistance(path);
      if (totalDistance <= 0) {
        return null;
      }

      var start = state.routePoints.start;
      var end = state.routePoints.end;
      var minEdgeDistance = totalDistance * constants.middleGuardRatio;
      var strategyCodes = candidate.strategyCodes || [];

      if (strategyCodes.indexOf(2) >= 0) {
        var referenceCandidate = Array.isArray(state.routeCandidates)
          ? state.routeCandidates.find(function findReference(item) {
              if (!item || item === candidate || !Array.isArray(item.strategyCodes)) {
                return false;
              }
              return item.strategyCodes.indexOf(5) >= 0 || item.strategyCodes.indexOf(0) >= 0;
            })
          : null;
        var referencePath =
          referenceCandidate &&
          Array.isArray(referenceCandidate.pathArrays) &&
          Array.isArray(referenceCandidate.pathArrays[0]) &&
          referenceCandidate.pathArrays[0].length >= 2
            ? referenceCandidate.pathArrays[0]
            : null;

        if (referencePath) {
          var anchorSamples = getPathSamplePoints(path, 24);
          var bestAnchor = null;
          anchorSamples.forEach(function eachAnchorSample(point, index) {
            if (index === 0 || index === anchorSamples.length - 1) {
              return;
            }
            var progress = index / (anchorSamples.length - 1);
            if (
              progress < constants.middleGuardRatio ||
              progress > 1 - constants.middleGuardRatio
            ) {
              return;
            }

            var edgeDistance = Math.min(
              haversineDistance(point, start),
              haversineDistance(point, end)
            );
            if (edgeDistance < minEdgeDistance) {
              return;
            }

            var deviation = Infinity;
            for (var refIndex = 1; refIndex < referencePath.length; refIndex += 1) {
              var segmentDistance = getPointToSegmentDistanceMeters(
                point,
                referencePath[refIndex - 1],
                referencePath[refIndex]
              );
              if (segmentDistance < deviation) {
                deviation = segmentDistance;
              }
            }

            if (!isFinite(deviation)) {
              return;
            }

            if (!bestAnchor || deviation > bestAnchor.deviation) {
              bestAnchor = {
                lngLat: point,
                deviation: deviation,
              };
            }
          });

          if (
            bestAnchor &&
            bestAnchor.deviation >=
              Math.max(constants.minDetourViaDistance, totalDistance * constants.lineDetourRatio)
          ) {
            return {
              lngLat: bestAnchor.lngLat,
              name: "距离优先分流点",
              reason: "已锁定与综合对比路线差异最大的分流点，尽量避免手机端回落到综合对比路线",
            };
          }
        }

        var routeMidpoint = getPathMidpoint(path);
        if (
          routeMidpoint &&
          haversineDistance(routeMidpoint, start) >= minEdgeDistance &&
          haversineDistance(routeMidpoint, end) >= minEdgeDistance
        ) {
          return {
            lngLat: routeMidpoint,
            name: "距离优先锚点",
            reason: "已锁定当前距离优先路线的中段锚点，尽量避免回落到综合对比路线",
          };
        }
      }

      if (Array.isArray(candidate.unexploredPaths) && candidate.unexploredPaths.length > 0) {
        var longestUnexplored = candidate.unexploredPaths.reduce(function pickLongest(best, item) {
          var distance = getPathTotalDistance(item);
          if (!best || distance > best.distance) {
            return { path: item, distance: distance };
          }
          return best;
        }, null);

        if (
          longestUnexplored &&
          longestUnexplored.distance >= constants.minUnexploredViaDistance
        ) {
          var midpoint = getPathMidpoint(longestUnexplored.path);
          if (
            midpoint &&
            haversineDistance(midpoint, start) >= minEdgeDistance &&
            haversineDistance(midpoint, end) >= minEdgeDistance
          ) {
            return {
              lngLat: midpoint,
              name: "补盲控制点",
              reason: "已自动锁定待探索路段的关键中点",
            };
          }
        }
      }

      var sampledPoints = getPathSamplePoints(path, 15);
      var bestCandidate = null;
      sampledPoints.forEach(function eachPoint(point, index) {
        if (index === 0 || index === sampledPoints.length - 1) {
          return;
        }
        var progress = index / (sampledPoints.length - 1);
        if (
          progress < constants.middleGuardRatio ||
          progress > 1 - constants.middleGuardRatio
        ) {
          return;
        }

        var detourDistance = getPointToSegmentDistanceMeters(point, start, end);
        if (!bestCandidate || detourDistance > bestCandidate.detourDistance) {
          bestCandidate = {
            lngLat: point,
            detourDistance: detourDistance,
          };
        }
      });

      if (!bestCandidate) {
        return null;
      }

      var detourThreshold = Math.max(
        constants.minDetourViaDistance,
        totalDistance * constants.lineDetourRatio
      );
      if (bestCandidate.detourDistance < detourThreshold) {
        return null;
      }

      return {
        lngLat: bestCandidate.lngLat,
        name: "路线控制点",
        reason: "已自动锁定路线偏离主连线最明显的位置",
      };
    }

    function buildAmapNavigationUrl(startPoint, startName, endPoint, endName, viaPoint, policy) {
      var navigationParams = [
        "from=" + encodeURIComponent(formatAmapUriCoordinate(startPoint, startName)),
        "to=" + encodeURIComponent(formatAmapUriCoordinate(endPoint, endName)),
        "mode=car",
        "policy=" + encodeURIComponent(String(policy.code)),
        "coordinate=gaode",
        "src=" + encodeURIComponent("fow-map"),
        "callnative=1",
      ];

      if (viaPoint && viaPoint.lngLat) {
        navigationParams.push(
          "via=" + encodeURIComponent(formatAmapUriCoordinate(viaPoint.lngLat, viaPoint.name))
        );
      }

      return "https://uri.amap.com/navigation?" + navigationParams.join("&");
    }

    function buildAmapRouteExport(candidate) {
      if (!candidate || !state.routePoints.start || !state.routePoints.end) {
        return null;
      }

      var startName = refs.startSearch.value.trim() || "起点";
      var endName = refs.endSearch.value.trim() || "终点";
      var viaPoint = pickDrivingExportViaPoint(candidate);
      var navigationPolicy = pickAmapNavigationPolicy(candidate);
      if (!(viaPoint && viaPoint.lngLat && constants.maxViaPoints > 0)) {
        viaPoint = null;
      }

      return {
        navigationUrl: buildAmapNavigationUrl(
          state.routePoints.start,
          startName,
          state.routePoints.end,
          endName,
          viaPoint,
          navigationPolicy
        ),
        viaPoint: viaPoint,
        navigationPolicy: navigationPolicy,
        maxViaPoints: constants.maxViaPoints,
      };
    }

    function ensureQrCodeSupport() {
      if (
        (global.QRCode && typeof global.QRCode.toCanvas === "function") ||
        typeof global.qrcode === "function"
      ) {
        return Promise.resolve(true);
      }

      if (state.qrCodeLoaderPromise) {
        return state.qrCodeLoaderPromise;
      }

      state.qrCodeLoaderPromise = new Promise(function loadQrCodeScript(resolve, reject) {
        var script = document.createElement("script");
        script.src = "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js";
        script.async = true;
        script.onload = function onLoaded() {
          state.qrCodeLoaderPromise = null;
          if (typeof global.qrcode === "function") {
            resolve(true);
            return;
          }
          reject(new Error("二维码库已加载，但未找到可用的全局接口。"));
        };
        script.onerror = function onError() {
          state.qrCodeLoaderPromise = null;
          reject(new Error("二维码库加载失败，请检查网络连接。"));
        };
        document.head.appendChild(script);
      });

      return state.qrCodeLoaderPromise;
    }

    function renderQrCodeToCanvas(canvas, text, options) {
      if (!canvas || !text) {
        return Promise.reject(new Error("二维码参数不完整。"));
      }

      options = options || {};
      if (global.QRCode && typeof global.QRCode.toCanvas === "function") {
        return new Promise(function renderWithNodeQr(resolve, reject) {
          global.QRCode.toCanvas(canvas, text, options, function onDone(error) {
            if (error) {
              reject(error);
              return;
            }
            resolve(true);
          });
        });
      }

      if (typeof global.qrcode === "function") {
        return new Promise(function renderWithGenerator(resolve, reject) {
          try {
            var qr = global.qrcode(0, "M");
            qr.addData(text);
            qr.make();

            var width = Math.max(96, Number(options.width) || 236);
            var margin = Math.max(0, Number(options.margin) || 0);
            var dark = options.color && options.color.dark ? options.color.dark : "#1e232d";
            var light = options.color && options.color.light ? options.color.light : "#fffdf8";
            var moduleCount = qr.getModuleCount();
            var totalCount = moduleCount + margin * 2;
            var scale = Math.max(1, Math.floor(width / totalCount));
            var size = totalCount * scale;
            var ctx = canvas.getContext("2d");
            if (!ctx) {
              throw new Error("无法获取二维码画布上下文。");
            }

            canvas.width = size;
            canvas.height = size;
            ctx.clearRect(0, 0, size, size);
            ctx.fillStyle = light;
            ctx.fillRect(0, 0, size, size);

            for (var row = 0; row < moduleCount; row += 1) {
              for (var col = 0; col < moduleCount; col += 1) {
                ctx.fillStyle = qr.isDark(row, col) ? dark : light;
                ctx.fillRect(
                  (col + margin) * scale,
                  (row + margin) * scale,
                  scale,
                  scale
                );
              }
            }

            resolve(true);
          } catch (error) {
            reject(error);
          }
        });
      }

      return Promise.reject(new Error("当前环境缺少可用的二维码库。"));
    }

    function formatLngLatSummary(point) {
      if (!Array.isArray(point) || point.length < 2) {
        return "--";
      }
      var lng = Number(point[0]);
      var lat = Number(point[1]);
      if (!isFinite(lng) || !isFinite(lat)) {
        return "--";
      }
      return lng.toFixed(5) + ", " + lat.toFixed(5);
    }

    function closeRouteQrModal() {
      if (!state.routeQrModal || !state.routeQrModal.root) {
        return;
      }
      state.routeQrModal.root.hidden = true;
      state.routeQrModal.root.setAttribute("aria-hidden", "true");
      document.body.classList.remove("route-qr-modal-open");
    }

    function ensureRouteQrModal() {
      if (state.routeQrModal && state.routeQrModal.root && state.routeQrModal.root.isConnected) {
        return state.routeQrModal;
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
      dialog.setAttribute("aria-label", "手机扫码导航");

      var head = document.createElement("div");
      head.className = "route-qr-dialog-head";

      var titleGroup = document.createElement("div");
      titleGroup.className = "route-qr-dialog-title-group";

      var title = document.createElement("h3");
      title.className = "route-qr-dialog-title";
      title.textContent = "手机扫码导航";
      titleGroup.appendChild(title);

      var subtitle = document.createElement("p");
      subtitle.className = "route-qr-dialog-subtitle";
      subtitle.textContent = "用手机高德扫一扫，拉起对应的起终点和路线策略。";
      titleGroup.appendChild(subtitle);

      var closeButton = document.createElement("button");
      closeButton.type = "button";
      closeButton.className = "ghost route-qr-close";
      closeButton.textContent = "关闭";
      closeButton.addEventListener("click", closeRouteQrModal);

      head.appendChild(titleGroup);
      head.appendChild(closeButton);
      dialog.appendChild(head);

      var qrShell = document.createElement("div");
      qrShell.className = "route-qr-canvas-shell";

      var qrCanvas = document.createElement("canvas");
      qrCanvas.className = "route-qr-canvas";
      qrShell.appendChild(qrCanvas);
      dialog.appendChild(qrShell);

      var meta = document.createElement("div");
      meta.className = "route-qr-meta";
      dialog.appendChild(meta);

      var hint = document.createElement("div");
      hint.className = "route-export-note route-qr-hint";
      dialog.appendChild(hint);

      root.appendChild(dialog);

      root.addEventListener("click", function onRootClick(event) {
        if (event.target === root || event.target === backdrop) {
          closeRouteQrModal();
        }
      });

      if (!state.routeQrModalKeybound) {
        document.addEventListener("keydown", function onRouteQrModalKeydown(event) {
          if (event.key === "Escape" && state.routeQrModal && state.routeQrModal.root) {
            if (!state.routeQrModal.root.hidden) {
              closeRouteQrModal();
            }
          }
        });
        state.routeQrModalKeybound = true;
      }

      document.body.appendChild(root);
      state.routeQrModal = {
        root: root,
        dialog: dialog,
        title: title,
        subtitle: subtitle,
        canvas: qrCanvas,
        meta: meta,
        hint: hint,
      };
      return state.routeQrModal;
    }

    function showRouteQrModal(candidate, exportInfo) {
      if (!candidate || !exportInfo) {
        logStatus("当前路线缺少导航导出信息。", "error");
        return;
      }

      ensureQrCodeSupport()
        .then(function onReady() {
          var modal = ensureRouteQrModal();
          modal.title.textContent = (candidate.title || "当前候选路线") + " · 手机扫码导航";
          modal.subtitle.textContent = exportInfo.viaPoint
            ? "二维码会携带起点、终点、路线策略和 1 个控制点，手机高德会据此重新规划。"
            : "二维码会携带起点、终点和路线策略，手机高德会据此重新规划。";
          modal.meta.textContent = [
            "起点 " + formatLngLatSummary(state.routePoints.start),
            "终点 " + formatLngLatSummary(state.routePoints.end),
            "手机策略 " + exportInfo.navigationPolicy.label,
            exportInfo.viaPoint ? "控制点 " + exportInfo.viaPoint.name : "未使用控制点",
          ].join(" · ");
          modal.hint.textContent =
            "建议直接用手机高德 App 扫码；若使用系统相机扫码，通常会先打开浏览器，再尝试跳转高德。公开 URI 仍不保证完全复现 PC 端选中的那条精确路线。";

          return renderQrCodeToCanvas(modal.canvas, exportInfo.navigationUrl, {
            width: 236,
            margin: 1,
            color: {
              dark: "#1e232d",
              light: "#fffdf8",
            },
          }).then(function onRendered() {
            modal.root.hidden = false;
            modal.root.setAttribute("aria-hidden", "false");
            document.body.classList.add("route-qr-modal-open");
          });
        })
        .catch(function onError(error) {
          logStatus("生成导航二维码失败：" + error.message, "error");
          closeRouteQrModal();
        });
    }

    function renderRouteExportSection(candidate) {
      if (!candidate) {
        return null;
      }
      var isDriving = candidate.mode === "driving";
      var exportInfo = isDriving ? buildAmapRouteExport(candidate) : null;

      var wrapper = document.createElement("section");
      wrapper.className = "route-export-stack";

      if (isDriving && exportInfo) {
        var qrRow = document.createElement("div");
        qrRow.className = "route-export-standalone";

        var qrButton = document.createElement("button");
        qrButton.type = "button";
        qrButton.className = "route-export-link";
        qrButton.textContent = "手机扫码导航";
        qrButton.addEventListener("click", function onShowQr() {
          showRouteQrModal(candidate, exportInfo);
        });
        qrRow.appendChild(qrButton);
        wrapper.appendChild(qrRow);
      }

      var actions = document.createElement("div");
      actions.className = "route-export-actions";
      wrapper.appendChild(actions);

      var kmlButton = document.createElement("button");
      kmlButton.type = "button";
      kmlButton.className = "ghost route-export-copy";
      kmlButton.textContent = "下载 KML";
      kmlButton.addEventListener("click", function onKmlExport() {
        exportRouteToKML(candidate);
      });
      actions.appendChild(kmlButton);

      var writeButton = document.createElement("button");
      writeButton.type = "button";
      writeButton.className = "secondary route-export-copy";
      writeButton.textContent = "写入存档";
      writeButton.addEventListener("click", function onWriteRoute() {
        try {
          writeRouteCandidateToFog(candidate);
        } catch (error) {
          logStatus(error.message, "error");
        }
      });
      actions.appendChild(writeButton);

      return wrapper;
    }

    function exportRouteToKML(candidate) {
      if (!candidate || !state.routePoints.start || !state.routePoints.end) {
        logStatus("请先规划一条路线，再导出 KML。", "error");
        return;
      }
      var startName = (refs.startSearch && refs.startSearch.value.trim()) || "起点";
      var endName = (refs.endSearch && refs.endSearch.value.trim()) || "终点";
      var modeText = candidate.mode === "driving" ? "驾车"
        : candidate.mode === "walking" ? "步行"
        : candidate.mode === "transfer" ? "公交" : candidate.mode;
      var allPaths = candidate.pathArrays;
      if (!allPaths || allPaths.length === 0) {
        logStatus("当前路线没有坐标数据，无法导出 KML。", "error");
        return;
      }
      var path = Array.prototype.concat.apply([], allPaths);
      if (path.length < 2) {
        logStatus("当前路线没有足够的坐标点，无法导出 KML。", "error");
        return;
      }

      var wgsCoords = path.map(function eachLngLat(ll) {
        return gcj2wgs(ll[0], ll[1]);
      });
      var coordStr = wgsCoords.map(function eachCoord(c) {
        return c[0].toFixed(7) + "," + c[1].toFixed(7) + ",0";
      }).join("\n          ");

      var oWGS = gcj2wgs(state.routePoints.start[0], state.routePoints.start[1]);
      var dWGS = gcj2wgs(state.routePoints.end[0], state.routePoints.end[1]);

      var descLines = [
        "出行方式：" + modeText,
        "距离：" + (candidate.distance >= 1000 ? (candidate.distance / 1000).toFixed(1) + " km" : candidate.distance + " m"),
        candidate.duration ? "预计：" + formatDuration(candidate.duration) : "",
        candidate.tolls ? "收费：¥" + candidate.tolls : "",
        "坐标点数（全路线）：" + wgsCoords.length,
        "坐标系：WGS-84（已从 GCJ-02 转换）",
      ].filter(Boolean).join(" · ");

      var unexploredPlacemarks = "";
      if (candidate.unexploredPaths && candidate.unexploredPaths.length > 0) {
        var unPath = candidate.unexploredPaths[0];
        var unWGS = unPath.map(function eachUnexplored(ll) {
          return gcj2wgs(ll[0], ll[1]);
        });
        var unCoordStr = unWGS.map(function eachUnCoord(c) {
          return c[0].toFixed(7) + "," + c[1].toFixed(7) + ",0";
        }).join("\n          ");
        unexploredPlacemarks = [
          "",
          "    <Placemark>",
          "      <name>待探索路段</name>",
          "      <description>当前迷雾存档尚未覆盖的路段，仅供参考。</description>",
          "      <Style>",
          "        <LineStyle>",
          "          <color>ff884dff</color>",
          "          <width>4</width>",
          "        </LineStyle>",
          "      </Style>",
          "      <LineString>",
          "        <tessellate>1</tessellate>",
          "        <coordinates>",
          "          " + unCoordStr,
          "        </coordinates>",
          "      </LineString>",
          "    </Placemark>",
        ].join("\n");
      }

      var viaPoint = pickDrivingExportViaPoint(candidate);
      var viaPlacemarks = "";
      if (viaPoint && viaPoint.lngLat) {
        var vpWGS = gcj2wgs(viaPoint.lngLat[0], viaPoint.lngLat[1]);
        viaPlacemarks = [
          "",
          "    <Placemark>",
          "      <name>途经点：" + kmlEsc(viaPoint.name || "控制点") + "</name>",
          "      <Point><coordinates>" + vpWGS[0].toFixed(7) + "," + vpWGS[1].toFixed(7) + ",0</coordinates></Point>",
          "    </Placemark>",
        ].join("\n");
      }

      var kml = [
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
        "<kml xmlns=\"http://www.opengis.net/kml/2.2\">",
        "  <Document>",
        "    <name>" + kmlEsc(startName + " → " + endName) + "</name>",
        "    <description>" + kmlEsc(descLines) + "</description>",
        "    <Style id=\"route\">",
        "      <LineStyle><color>ff6600ff</color><width>4</width></LineStyle>",
        "      <PolyStyle><fill>0</fill></PolyStyle>",
        "    </Style>",
        "    <Placemark>",
        "      <name>" + kmlEsc(candidate.title || (modeText + "路线")) + "</name>",
        "      <description>" + kmlEsc(descLines) + "</description>",
        "      <styleUrl>#route</styleUrl>",
        "      <LineString>",
        "        <tessellate>1</tessellate>",
        "        <coordinates>",
        "          " + coordStr,
        "        </coordinates>",
        "      </LineString>",
        "    </Placemark>",
        unexploredPlacemarks,
        viaPlacemarks,
        "    <Placemark>",
        "      <name>起点：" + kmlEsc(startName) + "</name>",
        "      <Point><coordinates>" + oWGS[0].toFixed(7) + "," + oWGS[1].toFixed(7) + ",0</coordinates></Point>",
        "    </Placemark>",
        "    <Placemark>",
        "      <name>终点：" + kmlEsc(endName) + "</name>",
        "      <Point><coordinates>" + dWGS[0].toFixed(7) + "," + dWGS[1].toFixed(7) + ",0</coordinates></Point>",
        "    </Placemark>",
        "  </Document>",
        "</kml>",
      ].join("\n");

      var blob = new Blob([kml], { type: "application/vnd.google-earth.kml+xml" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = ("route_" + startName + "_" + endName + ".kml").replace(/[^\u4e00-\u9fa5\w.-]/g, "_");
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      logStatus("KML 已导出，" + wgsCoords.length + " 个主路线坐标点（WGS-84）。");
    }

    return {
      buildAmapRouteExport: buildAmapRouteExport,
      buildAmapNavigationUrl: buildAmapNavigationUrl,
      pickAmapNavigationPolicy: pickAmapNavigationPolicy,
      renderRouteExportSection: renderRouteExportSection,
      exportRouteToKML: exportRouteToKML,
    };
  }

  global.FOWRouteExport = {
    create: createRouteExportApi,
  };
})(window);
