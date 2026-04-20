(function initRoutePlannerModule(global) {
  "use strict";

  function createRoutePlannerApi(options) {
    options = options || {};

    var state = options.state || {};
    var refs = options.refs || {};
    var constants = options.constants || {};
    var deps = options.deps || {};

    var MAX_DRIVING_CANDIDATES = constants.maxDrivingCandidates;
    var DRIVING_ROUTE_SAMPLE_COUNT = constants.drivingRouteSampleCount;
    var DRIVING_ROUTE_SIGNATURE_SAMPLE_COUNT = constants.drivingRouteSignatureSampleCount;
    var DRIVING_ROUTE_SIGNATURE_DISTANCE_BUCKET = constants.drivingRouteSignatureDistanceBucket;
    var DRIVING_ROUTE_SIGNATURE_COORD_PRECISION = constants.drivingRouteSignatureCoordPrecision;
    var DRIVING_ROUTE_MAX_AVG_DEVIATION = constants.drivingRouteMaxAvgDeviation;
    var DRIVING_ROUTE_MAX_POINT_DEVIATION = constants.drivingRouteMaxPointDeviation;
    var DRIVING_ROUTE_MAX_DISTANCE_DELTA_RATIO = constants.drivingRouteMaxDistanceDeltaRatio;
    var ROUTE_MARKER_Z_INDEX = constants.routeMarkerZIndex;
    var ROUTE_POLYLINE_Z_INDEX = constants.routePolylineZIndex;
    var UNEXPLORED_ROUTE_Z_INDEX = constants.unexploredRouteZIndex;

    var logStatus = deps.logStatus || function noop() {};
    var ensureAmapWebServiceKeyConfigured = deps.ensureAmapWebServiceKeyConfigured;
    var normalizeLngLat = deps.normalizeLngLat;
    var setRouteSummary = deps.setRouteSummary;
    var setRouteOverlapPlaceholder = deps.setRouteOverlapPlaceholder;
    var getCurrentRouteMode = deps.getCurrentRouteMode;
    var getRouteModeLabel = deps.getRouteModeLabel;
    var getRouteModeTone = deps.getRouteModeTone;
    var createRouteTag = deps.createRouteTag;
    var requestShellState = deps.requestShellState || function noop() {};
    var renderRouteHighlightOverlay = deps.renderRouteHighlightOverlay;
    var updateTopStatusChips = deps.updateTopStatusChips;
    var gcj02ToWgs84 = deps.gcj02ToWgs84;
    var renderRouteExportSection = deps.renderRouteExportSection;
    var setResultsPanelOpen = deps.setResultsPanelOpen || function noop() {};
    var getRouteBaseColor = deps.getRouteBaseColor;

  function clearPlannerResults() {
    state.routePolylines.forEach(function eachPolyline(polyline) {
      if (state.map) {
        state.map.remove(polyline);
      }
    });
    state.unexploredPolylines.forEach(function eachPolyline(polyline) {
      if (state.map) {
        state.map.remove(polyline);
      }
    });
    state.routePolylines = [];
    state.unexploredPolylines = [];
    state.routeCandidates = [];
    state.selectedRouteIndex = 0;
    refs.routePanel.textContent = "这里会显示高德返回的路线详情。";
    setRouteOverlapPlaceholder("这里会显示各条备选路线与当前迷雾存档的重合度。", true);
    setRouteSummary(getRouteModeLabel(getCurrentRouteMode()) + "路线已清空。", true);
    requestShellState("route-results-cleared");
    renderRouteHighlightOverlay(state.fogOverlay);
    updateTopStatusChips();
  }

  function collectPathArrays(input, result) {
    result = result || [];
    if (!input) {
      return result;
    }

    if (Array.isArray(input)) {
      if (input.length > 0 && normalizeLngLat(input[0])) {
        result.push(
          input
            .map(normalizeLngLat)
            .filter(function onlyValid(point) {
              return point && Number.isFinite(point[0]) && Number.isFinite(point[1]);
            })
        );
        return result;
      }
      input.forEach(function walkArray(item) {
        collectPathArrays(item, result);
      });
      return result;
    }

    if (typeof input === "object") {
      Object.keys(input).forEach(function walkObject(key) {
        if (
          key === "path" ||
          key === "steps" ||
          key === "routes" ||
          key === "segments" ||
          key === "rides" ||
          key === "transits"
        ) {
          collectPathArrays(input[key], result);
        }
      });
    }

    return result;
  }

  function haversineDistance(a, b) {
    var earthRadius = 6371000;
    var dLat = ((b[1] - a[1]) * Math.PI) / 180;
    var dLng = ((b[0] - a[0]) * Math.PI) / 180;
    var lat1 = (a[1] * Math.PI) / 180;
    var lat2 = (b[1] * Math.PI) / 180;
    var sinLat = Math.sin(dLat / 2);
    var sinLng = Math.sin(dLng / 2);
    var angle =
      sinLat * sinLat +
      Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
    return 2 * earthRadius * Math.asin(Math.sqrt(angle));
  }

  function interpolatePoint(a, b, ratio) {
    return [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio];
  }

  function estimateExploredRatio(pathArrays, coordinateMode) {
    if (!state.fogArchive || !pathArrays || pathArrays.length === 0) {
      return null;
    }

    var totalSamples = 0;
    var exploredSamples = 0;

    pathArrays.forEach(function eachPath(path) {
      for (var index = 1; index < path.length; index += 1) {
        var prev = path[index - 1];
        var next = path[index];
        var segmentDistance = haversineDistance(prev, next);
        var sampleCount = Math.max(1, Math.ceil(segmentDistance / 30));

        for (var sampleIndex = 0; sampleIndex <= sampleCount; sampleIndex += 1) {
          var ratio = sampleIndex / sampleCount;
          var gcjPoint = interpolatePoint(prev, next, ratio);
          var fogPoint =
            coordinateMode === "gcj02"
              ? gcj02ToWgs84(gcjPoint[0], gcjPoint[1])
              : gcjPoint;
          totalSamples += 1;
          if (state.fogArchive.isVisitedLngLat(fogPoint[0], fogPoint[1])) {
            exploredSamples += 1;
          }
        }
      }
    });

    return totalSamples === 0 ? null : exploredSamples / totalSamples;
  }

  function analyzeRouteCoverage(pathArrays, coordinateMode) {
    if (!state.fogArchive || !pathArrays || pathArrays.length === 0) {
      return {
        exploredRatio: null,
        unexploredDistance: 0,
        totalDistance: 0,
        unexploredPaths: [],
      };
    }

    var totalDistance = 0;
    var exploredDistance = 0;
    var unexploredPaths = [];

    pathArrays.forEach(function eachPath(path) {
      if (!Array.isArray(path) || path.length < 2) {
        return;
      }

      var currentUnexploredPath = null;

      function closeUnexploredPath() {
        if (currentUnexploredPath && currentUnexploredPath.length >= 2) {
          unexploredPaths.push(currentUnexploredPath);
        }
        currentUnexploredPath = null;
      }

      for (var index = 1; index < path.length; index += 1) {
        var prev = path[index - 1];
        var next = path[index];
        var segmentDistance = haversineDistance(prev, next);
        if (!Number.isFinite(segmentDistance) || segmentDistance <= 0) {
          continue;
        }
        totalDistance += segmentDistance;
        var sampleCount = Math.max(1, Math.ceil(segmentDistance / 25));
        var samplePoints = [];
        var sampleFlags = [];

        for (var sampleIndex = 0; sampleIndex <= sampleCount; sampleIndex += 1) {
          var ratio = sampleIndex / sampleCount;
          var gcjPoint = interpolatePoint(prev, next, ratio);
          var fogPoint =
            coordinateMode === "gcj02"
              ? gcj02ToWgs84(gcjPoint[0], gcjPoint[1])
              : gcjPoint;
          samplePoints.push(gcjPoint);
          sampleFlags.push(state.fogArchive.isVisitedLngLat(fogPoint[0], fogPoint[1]));
        }

        for (var pieceIndex = 1; pieceIndex < samplePoints.length; pieceIndex += 1) {
          var pieceStart = samplePoints[pieceIndex - 1];
          var pieceEnd = samplePoints[pieceIndex];
          var pieceDistance = haversineDistance(pieceStart, pieceEnd);
          var explored = sampleFlags[pieceIndex - 1] || sampleFlags[pieceIndex];

          if (explored) {
            exploredDistance += pieceDistance;
            closeUnexploredPath();
          } else {
            if (!currentUnexploredPath) {
              currentUnexploredPath = [pieceStart];
            }
            currentUnexploredPath.push(pieceEnd);
          }
        }

        closeUnexploredPath();
      }
    });

    return {
      exploredRatio: totalDistance > 0 ? exploredDistance / totalDistance : null,
      unexploredDistance: Math.max(0, totalDistance - exploredDistance),
      totalDistance: totalDistance,
      unexploredPaths: unexploredPaths,
    };
  }

  function formatMeters(distance) {
    if (!Number.isFinite(distance)) {
      return "";
    }
    if (distance >= 1000) {
      return (distance / 1000).toFixed(distance >= 10000 ? 0 : 1) + " km";
    }
    return Math.round(distance) + " m";
  }

  function formatDuration(seconds) {
    var h = Math.floor(seconds / 3600);
    var m = Math.floor((seconds % 3600) / 60);
    return h > 0 ? h + "小时" + m + "分钟" : m + "分钟";
  }

  function firstDefinedNumber(values) {
    for (var index = 0; index < values.length; index += 1) {
      var value = Number(values[index]);
      if (Number.isFinite(value) && value > 0) {
        return value;
      }
    }
    return null;
  }

  function enrichRouteCandidatesWithCoverage(candidates) {
    return (candidates || []).map(function enrichCandidate(candidate) {
      var coverage = analyzeRouteCoverage(
        candidate.pathArrays,
        refs.fogCoordinateMode.value
      );
      candidate.ratio = coverage.exploredRatio;
      candidate.unexploredDistance = coverage.unexploredDistance;
      candidate.unexploredRatio =
        coverage.totalDistance > 0
          ? coverage.unexploredDistance / coverage.totalDistance
          : null;
      candidate.unexploredPaths = coverage.unexploredPaths;
      return candidate;
    });
  }

  function extractRouteCandidates(mode, result) {
    var candidates = [];
    var source = [];

    if (mode === "driving") {
      source = result.routes || [];
    } else if (mode === "transfer") {
      source = result.plans || result.transits || [];
    } else if (mode === "riding") {
      source = result.routes || result.rides || [];
    } else if (mode === "walking") {
      source = result.routes || result.paths || [];
    }

    if (!Array.isArray(source) || source.length === 0) {
      source = [result];
    }

    source.forEach(function eachCandidate(candidate, index) {
      var pathArrays = collectPathArrays(candidate);
      if (!pathArrays || pathArrays.length === 0) {
        return;
      }

      var distance = firstDefinedNumber([
        candidate.distance,
        candidate.dist,
        candidate.walking_distance,
        candidate.ride_distance,
      ]);
      var duration = firstDefinedNumber([
        candidate.time,
        candidate.duration,
        candidate.cost && candidate.cost.duration,
      ]);
      var title =
        mode === "transfer"
          ? "公交方案 " + (index + 1)
          : "备选路线 " + (index + 1);

      candidates.push({
        id: index + 1,
        title: title,
        pathArrays: pathArrays,
        distance: distance,
        duration: duration,
        ratio: estimateExploredRatio(pathArrays, refs.fogCoordinateMode.value),
      });
    });

    return candidates;
  }

  function dedupeGenericRouteCandidates(candidates, limit) {
    var seen = Object.create(null);
    var result = [];

    (candidates || []).forEach(function eachCandidate(candidate) {
      var arrays = (candidate && candidate.pathArrays) || [];
      var signature = arrays
        .map(function eachPath(path) {
          return getPathSamplePoints(path, 12)
            .map(function eachPoint(point) {
              return (
                Math.round(point[0] * 10000) + "," + Math.round(point[1] * 10000)
              );
            })
            .join("|");
        })
        .join("||");

      if (!signature || seen[signature]) {
        return;
      }
      seen[signature] = true;
      result.push(candidate);
    });

    return result.slice(0, limit || MAX_DRIVING_CANDIDATES);
  }

  async function reverseGeocodePoint(point) {
    var location = normalizeLngLat(point);
    if (!location) {
      return null;
    }
    var webServiceKey = ensureAmapWebServiceKeyConfigured();

    var url =
      "https://restapi.amap.com/v3/geocode/regeo?key=" +
      encodeURIComponent(webServiceKey) +
      "&location=" +
      encodeURIComponent(location.join(",")) +
      "&extensions=base";
    var data = await fetchJson(url);
    if (!data || data.status !== "1" || !data.regeocode || !data.regeocode.addressComponent) {
      return null;
    }

    var addressComponent = data.regeocode.addressComponent;
    var cityValue = addressComponent.city;
    return {
      city:
        (Array.isArray(cityValue) ? cityValue[0] : cityValue) ||
        addressComponent.province ||
        "",
      adcode: addressComponent.adcode || "",
      district: addressComponent.district || "",
      province: addressComponent.province || "",
    };
  }

  function buildWalkingRouteCandidates(route) {
    var source = (route && route.paths) || [];
    return source
      .map(function eachPath(path, index) {
        var coords = [];
        (path.steps || []).forEach(function eachStep(step) {
          parsePolylineString(step.polyline, coords);
        });
        if (coords.length < 2) {
          return null;
        }
        return {
          id: index + 1,
          mode: "walking",
          title: "步行方案 " + (index + 1),
          pathArrays: [coords],
          distance: Number(path.distance) || null,
          duration: Number(path.duration) || null,
          tolls: 0,
          trafficLights: null,
          ratio: null,
          unexploredDistance: 0,
          unexploredRatio: null,
          unexploredPaths: [],
        };
      })
      .filter(Boolean)
      .slice(0, MAX_DRIVING_CANDIDATES);
  }

  function buildTransitRouteCandidates(route, strategyTitle) {
    var source = (route && (route.transits || route.plans)) || [];
    return source
      .map(function eachTransit(transit, index) {
        var pathArrays = [];
        var lineNames = [];

        (transit.segments || []).forEach(function eachSegment(segment) {
          if (segment.walking && Array.isArray(segment.walking.steps)) {
            segment.walking.steps.forEach(function eachStep(step) {
              var walkingCoords = [];
              parsePolylineString(step.polyline, walkingCoords);
              if (walkingCoords.length >= 2) {
                pathArrays.push(walkingCoords);
              }
            });
          }

          if (segment.bus && Array.isArray(segment.bus.buslines)) {
            segment.bus.buslines.forEach(function eachBusline(line) {
              var busCoords = [];
              parsePolylineString(line.polyline, busCoords);
              if (busCoords.length >= 2) {
                pathArrays.push(busCoords);
              }
              if (line.name) {
                lineNames.push(String(line.name).split("(")[0]);
              }
            });
          }

          if (segment.railway && Array.isArray(segment.railway.via_stops)) {
            var railwayCoords = [];
            if (segment.railway.departure_stop && segment.railway.departure_stop.location) {
              parsePolylineString(segment.railway.departure_stop.location, railwayCoords);
            }
            (segment.railway.via_stops || []).forEach(function eachStop(stop) {
              if (stop.location) {
                parsePolylineString(stop.location, railwayCoords);
              }
            });
            if (segment.railway.arrival_stop && segment.railway.arrival_stop.location) {
              parsePolylineString(segment.railway.arrival_stop.location, railwayCoords);
            }
            if (railwayCoords.length >= 2) {
              pathArrays.push(railwayCoords);
            }
          }
        });

        if (!pathArrays.length) {
          return null;
        }

        return {
          id: index + 1,
          mode: "transfer",
          title: lineNames.length
            ? lineNames.join(" → ")
            : strategyTitle + "方案 " + (index + 1),
          pathArrays: pathArrays,
          distance: Number(transit.distance) || null,
          duration: Number(transit.duration) || null,
          tolls: 0,
          trafficLights: null,
          strategyText: strategyTitle,
          ratio: null,
          unexploredDistance: 0,
          unexploredRatio: null,
          unexploredPaths: [],
        };
      })
      .filter(Boolean);
  }

  async function fetchWalkingRouteCandidates(start, end) {
    var webServiceKey = ensureAmapWebServiceKeyConfigured();
    var url =
      "https://restapi.amap.com/v3/direction/walking?key=" +
      encodeURIComponent(webServiceKey) +
      "&origin=" +
      encodeURIComponent(start.join(",")) +
      "&destination=" +
      encodeURIComponent(end.join(",")) +
      "&output=json";
    var data = await fetchJson(url);
    if (!data || data.status !== "1" || !data.route) {
      throw new Error((data && data.info) || "步行路线规划失败。");
    }
    return enrichRouteCandidatesWithCoverage(buildWalkingRouteCandidates(data.route));
  }

  async function fetchTransitRouteCandidates(start, end) {
    var webServiceKey = ensureAmapWebServiceKeyConfigured();
    var cityInfo = await reverseGeocodePoint(start);
    var city = (cityInfo && (cityInfo.city || cityInfo.province || cityInfo.adcode)) || "全国";
    var strategies = [
      { strategy: 0, title: "最快" },
      { strategy: 1, title: "最省钱" },
      { strategy: 2, title: "最少换乘" },
      { strategy: 3, title: "最少步行" },
      { strategy: 4, title: "不坐地铁" },
      { strategy: 5, title: "地铁优先" },
    ];

    var responses = await Promise.all(
      strategies.map(function eachStrategy(item) {
        var url =
          "https://restapi.amap.com/v3/direction/transit/integrated?key=" +
          encodeURIComponent(webServiceKey) +
          "&origin=" +
          encodeURIComponent(start.join(",")) +
          "&destination=" +
          encodeURIComponent(end.join(",")) +
          "&city=" +
          encodeURIComponent(city) +
          "&strategy=" +
          item.strategy +
          "&extensions=all&output=json";
        return fetchJson(url)
          .then(function onResult(data) {
            return { data: data, strategy: item };
          })
          .catch(function onError(error) {
            logStatus("公交 REST 请求失败：" + error.message, "error");
            return null;
          });
      })
    );

    var candidates = [];
    responses.forEach(function eachResponse(response) {
      if (!response || !response.data || response.data.status !== "1" || !response.data.route) {
        return;
      }
      candidates = candidates.concat(
        buildTransitRouteCandidates(response.data.route, response.strategy.title)
      );
    });

    return enrichRouteCandidatesWithCoverage(
      dedupeGenericRouteCandidates(candidates, MAX_DRIVING_CANDIDATES)
    );
  }

  function parsePolylineString(polyline, target) {
    if (!polyline) {
      return;
    }
    polyline.split(";").forEach(function eachPair(pair) {
      var parts = pair.split(",");
      var lng = Number(parts[0]);
      var lat = Number(parts[1]);
      if (Number.isFinite(lng) && Number.isFinite(lat)) {
        target.push([lng, lat]);
      }
    });
  }

  function getPathTotalDistance(path) {
    if (!Array.isArray(path) || path.length < 2) {
      return 0;
    }

    var totalDistance = 0;
    for (var index = 1; index < path.length; index += 1) {
      totalDistance += haversineDistance(path[index - 1], path[index]);
    }
    return totalDistance;
  }

  function getPathMidpoint(path) {
    if (!Array.isArray(path) || path.length === 0) {
      return null;
    }
    if (path.length === 1) {
      return path[0];
    }

    var totalDistance = getPathTotalDistance(path);
    if (totalDistance <= 0) {
      return path[Math.floor(path.length / 2)];
    }

    var targetDistance = totalDistance / 2;
    var coveredDistance = 0;
    for (var index = 1; index < path.length; index += 1) {
      var segmentDistance = haversineDistance(path[index - 1], path[index]);
      if (coveredDistance + segmentDistance >= targetDistance) {
        var ratio =
          segmentDistance <= 0 ? 0 : (targetDistance - coveredDistance) / segmentDistance;
        return interpolatePoint(path[index - 1], path[index], ratio);
      }
      coveredDistance += segmentDistance;
    }

    return path[path.length - 1];
  }

  function projectLngLatToMeters(point, referenceLatitude) {
    var lat = Number(point && point[1]);
    var lng = Number(point && point[0]);
    var baseLatitude = Number.isFinite(referenceLatitude) ? referenceLatitude : lat;
    var metersPerLat = 111320;
    var metersPerLng = metersPerLat * Math.cos((baseLatitude * Math.PI) / 180);
    return {
      x: lng * metersPerLng,
      y: lat * metersPerLat,
    };
  }

  function getPointToSegmentDistanceMeters(point, start, end) {
    if (!point || !start || !end) {
      return 0;
    }

    var referenceLatitude = (Number(start[1]) + Number(end[1])) / 2;
    var projectedPoint = projectLngLatToMeters(point, referenceLatitude);
    var projectedStart = projectLngLatToMeters(start, referenceLatitude);
    var projectedEnd = projectLngLatToMeters(end, referenceLatitude);
    var dx = projectedEnd.x - projectedStart.x;
    var dy = projectedEnd.y - projectedStart.y;
    var lengthSquared = dx * dx + dy * dy;

    if (lengthSquared <= 0) {
      var offsetX = projectedPoint.x - projectedStart.x;
      var offsetY = projectedPoint.y - projectedStart.y;
      return Math.sqrt(offsetX * offsetX + offsetY * offsetY);
    }

    var ratio =
      ((projectedPoint.x - projectedStart.x) * dx +
        (projectedPoint.y - projectedStart.y) * dy) /
      lengthSquared;
    var clampedRatio = Math.max(0, Math.min(1, ratio));
    var nearestX = projectedStart.x + dx * clampedRatio;
    var nearestY = projectedStart.y + dy * clampedRatio;
    var distanceX = projectedPoint.x - nearestX;
    var distanceY = projectedPoint.y - nearestY;
    return Math.sqrt(distanceX * distanceX + distanceY * distanceY);
  }

  function formatAmapUriCoordinate(point, name) {
    return (
      Number(point[0]).toFixed(6) +
      "," +
      Number(point[1]).toFixed(6) +
      "," +
      String(name || "").replace(/,/g, " ").trim()
    );
  }

  function getPathSamplePoints(path, sampleCount) {
    if (!Array.isArray(path) || path.length === 0) {
      return [];
    }
    if (path.length === 1) {
      return [path[0]];
    }

    var cumulative = [0];
    for (var index = 1; index < path.length; index += 1) {
      cumulative[index] =
        cumulative[index - 1] + haversineDistance(path[index - 1], path[index]);
    }

    var totalDistance = cumulative[cumulative.length - 1];
    if (totalDistance <= 0) {
      return path.slice(0, Math.min(path.length, sampleCount));
    }

    var samples = [];
    for (var sampleIndex = 0; sampleIndex < sampleCount; sampleIndex += 1) {
      var targetDistance =
        sampleCount === 1
          ? 0
          : (totalDistance * sampleIndex) / (sampleCount - 1);
      var segmentIndex = 1;
      while (
        segmentIndex < cumulative.length &&
        cumulative[segmentIndex] < targetDistance
      ) {
        segmentIndex += 1;
      }

      if (segmentIndex >= cumulative.length) {
        samples.push(path[path.length - 1]);
        continue;
      }

      var prevDistance = cumulative[segmentIndex - 1];
      var nextDistance = cumulative[segmentIndex];
      var ratio =
        nextDistance <= prevDistance
          ? 0
          : (targetDistance - prevDistance) / (nextDistance - prevDistance);
      samples.push(interpolatePoint(path[segmentIndex - 1], path[segmentIndex], ratio));
    }

    return samples;
  }

  function buildDrivingRouteShape(path, apiDistance) {
    var totalDistance =
      Number.isFinite(apiDistance) && apiDistance > 0
        ? apiDistance
        : getPathTotalDistance(path);
    var signaturePoints = getPathSamplePoints(
      path,
      DRIVING_ROUTE_SIGNATURE_SAMPLE_COUNT
    );
    return {
      totalDistance: totalDistance,
      samplePoints: getPathSamplePoints(path, DRIVING_ROUTE_SAMPLE_COUNT),
      exactSignature:
        Math.round(totalDistance / DRIVING_ROUTE_SIGNATURE_DISTANCE_BUCKET) +
        ":" +
        signaturePoints
          .map(function eachPoint(point) {
            return (
              Math.round(point[0] * DRIVING_ROUTE_SIGNATURE_COORD_PRECISION) +
              "," +
              Math.round(point[1] * DRIVING_ROUTE_SIGNATURE_COORD_PRECISION)
            );
          })
          .join("|"),
    };
  }

  function areDrivingRouteShapesSimilar(aShape, bShape) {
    if (
      !aShape ||
      !bShape ||
      !aShape.samplePoints ||
      !bShape.samplePoints ||
      aShape.samplePoints.length !== bShape.samplePoints.length ||
      aShape.samplePoints.length === 0
    ) {
      return false;
    }

    var maxDistance = Math.max(aShape.totalDistance || 0, bShape.totalDistance || 0, 1);
    var distanceDelta =
      Math.abs((aShape.totalDistance || 0) - (bShape.totalDistance || 0)) / maxDistance;
    if (distanceDelta > DRIVING_ROUTE_MAX_DISTANCE_DELTA_RATIO) {
      return false;
    }

    if (
      aShape.exactSignature &&
      bShape.exactSignature &&
      aShape.exactSignature === bShape.exactSignature
    ) {
      return true;
    }

    var totalDeviation = 0;
    var maxDeviation = 0;
    for (var index = 0; index < aShape.samplePoints.length; index += 1) {
      var deviation = haversineDistance(
        aShape.samplePoints[index],
        bShape.samplePoints[index]
      );
      totalDeviation += deviation;
      maxDeviation = Math.max(maxDeviation, deviation);
    }

    var averageDeviation = totalDeviation / aShape.samplePoints.length;
    return (
      averageDeviation <= DRIVING_ROUTE_MAX_AVG_DEVIATION &&
      maxDeviation <= DRIVING_ROUTE_MAX_POINT_DEVIATION
    );
  }

  function mergeDrivingCandidateMetadata(target, source) {
    if (!target || !source) {
      return;
    }

    target.strategyTitles = Array.isArray(target.strategyTitles)
      ? target.strategyTitles
      : [];
    target.strategyCodes = Array.isArray(target.strategyCodes)
      ? target.strategyCodes
      : [];

    (source.strategyTitles || []).forEach(function eachTitle(title) {
      if (title && target.strategyTitles.indexOf(title) < 0) {
        target.strategyTitles.push(title);
      }
    });

    (source.strategyCodes || []).forEach(function eachCode(code) {
      if (target.strategyCodes.indexOf(code) < 0) {
        target.strategyCodes.push(code);
      }
    });
  }

  function haveSharedDrivingStrategy(target, source) {
    if (
      !target ||
      !source ||
      !Array.isArray(target.strategyCodes) ||
      !Array.isArray(source.strategyCodes)
    ) {
      return false;
    }

    return target.strategyCodes.some(function hasSameCode(code) {
      return source.strategyCodes.indexOf(code) >= 0;
    });
  }

  function shouldMergeDrivingCandidate(target, source) {
    if (!target || !source || !target.shape || !source.shape) {
      return false;
    }

    if (
      target.shape.exactSignature &&
      source.shape.exactSignature &&
      target.shape.exactSignature === source.shape.exactSignature
    ) {
      return true;
    }

    if (!haveSharedDrivingStrategy(target, source)) {
      return false;
    }

    return areDrivingRouteShapesSimilar(target.shape, source.shape);
  }

  function getDrivingCandidateStrategyText(candidate) {
    if (!candidate || !Array.isArray(candidate.strategyTitles)) {
      return "";
    }
    return candidate.strategyTitles.join(" / ");
  }

  function pickDrivingCandidatesForDisplay(candidates, limit) {
    var source = Array.isArray(candidates) ? candidates.slice() : [];
    var maxCount = Math.max(1, Number(limit) || MAX_DRIVING_CANDIDATES);
    if (source.length <= maxCount) {
      return source;
    }

    var selected = [];

    function pushUnique(candidate) {
      if (!candidate || selected.indexOf(candidate) >= 0) {
        return;
      }
      selected.push(candidate);
    }

    var bestSupplement = source.reduce(function chooseBest(best, candidate) {
      var distance = Number(candidate && candidate.unexploredDistance) || 0;
      if (!best) {
        return distance > 0 ? candidate : null;
      }
      var bestDistance = Number(best.unexploredDistance) || 0;
      if (distance > bestDistance) {
        return candidate;
      }
      if (
        distance === bestDistance &&
        (Number(candidate.ratio) || 1) < (Number(best.ratio) || 1)
      ) {
        return candidate;
      }
      return best;
    }, null);

    var lowestOverlap = source.reduce(function chooseLowest(best, candidate) {
      if (!candidate || candidate.ratio === null || candidate.ratio === undefined) {
        return best;
      }
      if (!best || candidate.ratio < best.ratio) {
        return candidate;
      }
      return best;
    }, null);

    pushUnique(bestSupplement);
    pushUnique(lowestOverlap);

    source.forEach(function eachCandidate(candidate) {
      if (selected.length >= maxCount) {
        return;
      }
      pushUnique(candidate);
    });

    return selected.slice(0, maxCount);
  }

  async function fetchDrivingRouteCandidates(start, end) {
    var webServiceKey = ensureAmapWebServiceKeyConfigured();
    var origin = start.join(",");
    var destination = end.join(",");
    var strategies = [
      { strategy: 5, title: "综合对比", priority: 0 },
      { strategy: 0, title: "速度优先", priority: 1 },
      { strategy: 4, title: "躲避拥堵", priority: 2 },
      { strategy: 2, title: "距离优先", priority: 3 },
      { strategy: 1, title: "收费更少", priority: 4 },
      { strategy: 6, title: "不走高速", priority: 5 },
      { strategy: 7, title: "少收费且避拥堵", priority: 6 },
      { strategy: 9, title: "不走高速且避拥堵", priority: 7 },
    ];

    var responses = await Promise.all(
        strategies.map(function eachStrategy(item) {
        var url =
          "https://restapi.amap.com/v3/direction/driving?key=" +
          encodeURIComponent(webServiceKey) +
          "&origin=" +
          encodeURIComponent(origin) +
          "&destination=" +
          encodeURIComponent(destination) +
          "&extensions=all&strategy=" +
          item.strategy +
          "&output=json";
        return fetchJson(url)
          .then(function onJson(data) {
            return { data: data, strategy: item };
          })
          .catch(function onError(error) {
            logStatus("驾车 REST 请求失败：" + error.message, "error");
            return null;
          });
      })
    );

    var rawCandidates = [];

    responses.forEach(function eachResponse(response) {
      if (!response || !response.data || response.data.status !== "1") {
        return;
      }
      var route = response.data.route;
      if (!route || !Array.isArray(route.paths)) {
        return;
      }

      route.paths.forEach(function eachPath(path, pathIndex) {
        var coords = [];
        (path.steps || []).forEach(function eachStep(step) {
          parsePolylineString(step.polyline, coords);
        });
        if (coords.length < 2) {
          return;
        }

        rawCandidates.push({
          id: rawCandidates.length + 1,
          mode: "driving",
          title:
            route.paths.length > 1
              ? response.strategy.title + " " + (pathIndex + 1)
              : response.strategy.title,
          primaryStrategyTitle: response.strategy.title,
          pathArrays: [coords],
          distance: Number(path.distance) || null,
          duration: Number(path.duration) || null,
          tolls: Number(path.tolls) || 0,
          trafficLights: Number(path.traffic_lights) || 0,
          strategy: response.strategy.strategy,
          strategyPriority: response.strategy.priority,
          strategyTitles: [response.strategy.title],
          strategyCodes: [response.strategy.strategy],
          pathIndex: pathIndex,
          shape: buildDrivingRouteShape(coords, Number(path.distance) || 0),
          ratio: null,
          unexploredDistance: 0,
          unexploredRatio: null,
          unexploredPaths: [],
        });
      });
    });

    rawCandidates.sort(function sortDrivingCandidates(a, b) {
      if (a.strategyPriority !== b.strategyPriority) {
        return a.strategyPriority - b.strategyPriority;
      }
      if (a.pathIndex !== b.pathIndex) {
        return a.pathIndex - b.pathIndex;
      }
      return (a.duration || Infinity) - (b.duration || Infinity);
    });

    var candidates = [];
    rawCandidates.forEach(function eachCandidate(candidate) {
      var duplicated = candidates.some(function hasSimilar(existingCandidate) {
        var shouldMerge = shouldMergeDrivingCandidate(existingCandidate, candidate);
        if (shouldMerge) {
          mergeDrivingCandidateMetadata(existingCandidate, candidate);
        }
        return shouldMerge;
      });
      if (duplicated) {
        return;
      }
      candidates.push(candidate);
    });

    candidates.forEach(function enrichCandidate(candidate) {
      var coverage = analyzeRouteCoverage(
        candidate.pathArrays,
        refs.fogCoordinateMode.value
      );
      candidate.ratio = coverage.exploredRatio;
      candidate.unexploredDistance = coverage.unexploredDistance;
      candidate.unexploredRatio =
        coverage.totalDistance > 0
          ? coverage.unexploredDistance / coverage.totalDistance
          : null;
      candidate.unexploredPaths = coverage.unexploredPaths;
      candidate.strategyText = getDrivingCandidateStrategyText(candidate);
      delete candidate.shape;
      delete candidate.strategyPriority;
      delete candidate.pathIndex;
    });

    return pickDrivingCandidatesForDisplay(candidates, MAX_DRIVING_CANDIDATES);
  }

  function renderRoutePanelContent(candidate) {
    if (!candidate) {
      refs.routePanel.textContent = "这里会显示高德返回的路线详情。";
      return;
    }

    var container = document.createElement("div");
    container.className = "route-detail";

    var exportSection = renderRouteExportSection
      ? renderRouteExportSection(candidate)
      : null;
    if (exportSection) {
      container.appendChild(exportSection);
    }

    refs.routePanel.innerHTML = "";
    refs.routePanel.appendChild(container);
  }

  function selectRouteCandidate(index, fitView) {
    if (!state.map || !state.routeCandidates[index]) {
      return;
    }
    state.selectedRouteIndex = index;
    setResultsPanelOpen(true);

    state.routePolylines.forEach(function eachPolyline(polyline) {
      state.map.remove(polyline);
    });
    state.routePolylines = [];
    state.unexploredPolylines.forEach(function eachPolyline(polyline) {
      state.map.remove(polyline);
    });
    state.unexploredPolylines = [];

    var candidate = state.routeCandidates[index];
    var routeColor = getRouteBaseColor(candidate);
    (candidate.pathArrays || []).forEach(function eachPath(path) {
      if (!Array.isArray(path) || path.length < 2) {
        return;
      }
      var polyline = new global.AMap.Polyline({
        path: path,
        strokeColor: routeColor,
        strokeWeight: candidate.mode === "walking" ? 5 : 6,
        strokeOpacity: 0.92,
        lineJoin: "round",
        lineCap: "round",
        zIndex: ROUTE_POLYLINE_Z_INDEX,
      });
      polyline.__baseStrokeOpacity = 0.92;
      polyline.__fowVisible = true;
      state.map.add(polyline);
      state.routePolylines.push(polyline);
    });

    (candidate.unexploredPaths || []).forEach(function eachPath(path) {
      if (!Array.isArray(path) || path.length < 2) {
        return;
      }
      var polyline = new global.AMap.Polyline({
        path: path,
        strokeColor: "#ff884d",
        strokeWeight: 7,
        strokeOpacity: 0.98,
        strokeStyle: "dashed",
        strokeDasharray: [10, 8],
        lineJoin: "round",
        lineCap: "round",
        zIndex: UNEXPLORED_ROUTE_Z_INDEX,
      });
      polyline.__baseStrokeOpacity = 0.98;
      polyline.__fowVisible = true;
      state.map.add(polyline);
      state.unexploredPolylines.push(polyline);
    });

    if (fitView !== false) {
      state.map.setFitView(
        state.routePolylines.concat(state.unexploredPolylines),
        false,
        [60, 60, 60, 60]
      );
    }

    renderRouteHighlightOverlay(state.fogOverlay);
    renderRoutePanelContent(candidate);
    renderRouteCandidateAnalysis(
      candidate.mode || state.routeMode || "driving",
      state.routeCandidates
    );
    updateTopStatusChips();
  }

  function renderRouteCandidateAnalysis(mode, candidates) {
    if (!candidates || candidates.length === 0) {
      setRouteOverlapPlaceholder("这次路线结果里没有提取到可分析的备选路径。", true);
      return;
    }

    var bestRatio = candidates.reduce(function findBest(maxRatio, item) {
      return Math.max(maxRatio, item.ratio === null ? -1 : item.ratio);
    }, -1);
    var bestUnexploredDistance = candidates.reduce(function findBestUnexplored(maxDistance, item) {
      return Math.max(maxDistance, item.unexploredDistance || 0);
    }, 0);

    var wrapper = document.createElement("div");
    wrapper.className = "route-overlap-list";

    candidates.forEach(function eachCandidate(candidate) {
      var isActive = state.routeCandidates[state.selectedRouteIndex] === candidate;
      var isRecommended =
        bestUnexploredDistance > 0 &&
        (candidate.unexploredDistance || 0) === bestUnexploredDistance;
      var item = document.createElement("div");
      item.className =
        "route-overlap-item" +
        (!isActive ? " compact" : "") +
        (candidate.ratio !== null && candidate.ratio === bestRatio ? " best" : "") +
        (isRecommended ? " recommended" : "") +
        (isActive ? " active" : "");
      item.tabIndex = 0;

      var head = document.createElement("div");
      head.className = "route-overlap-head";

      var titleBlock = document.createElement("div");
      titleBlock.className = "route-overlap-title-block";

      var tagRow = document.createElement("div");
      tagRow.className = "route-overlap-tags";
      tagRow.appendChild(
        createRouteTag(getRouteModeLabel(candidate.mode), getRouteModeTone(candidate.mode))
      );
      if (isRecommended) {
        tagRow.appendChild(createRouteTag("推荐补盲", "warning"));
      }
      if (candidate.ratio !== null && candidate.ratio === bestRatio) {
        tagRow.appendChild(createRouteTag("最低重合", "success"));
      }

      var title = document.createElement("div");
      title.className = "route-overlap-title";
      title.textContent = candidate.title;

      var strategies = document.createElement("div");
      strategies.className = "route-overlap-strategies";
      strategies.textContent = candidate.strategyText
        ? "策略：" + candidate.strategyText
        : "";

      var ratio = document.createElement("div");
      ratio.className = "route-overlap-ratio";
      ratio.textContent =
        candidate.ratio === null
          ? "无法估算"
          : "重合 " + (candidate.ratio * 100).toFixed(1) + "%";

      var meta = document.createElement("div");
      meta.className = "route-overlap-meta";
      var metaParts = [];
      if (!isActive && candidate.strategyText) {
        metaParts.push(candidate.strategyText);
      }
      metaParts = metaParts.concat([
        formatMeters(candidate.distance),
        formatDuration(candidate.duration),
        candidate.unexploredDistance > 0
          ? "待探索 " + formatMeters(candidate.unexploredDistance)
          : "已全部探索",
      ]);
      meta.textContent = metaParts.filter(Boolean).join(" · ");

      var bar = document.createElement("div");
      bar.className = "route-overlap-bar";

      var fill = document.createElement("div");
      fill.className = "route-overlap-fill";
      fill.style.width =
        candidate.ratio === null ? "0%" : Math.max(2, candidate.ratio * 100) + "%";

      titleBlock.appendChild(tagRow);
      titleBlock.appendChild(title);
      head.appendChild(titleBlock);
      head.appendChild(ratio);
      item.appendChild(head);
      if (isActive && strategies.textContent) {
        item.appendChild(strategies);
      }
      if (meta.textContent) {
        item.appendChild(meta);
      }
      if (isActive) {
        bar.appendChild(fill);
        item.appendChild(bar);
      }
      item.addEventListener("click", function onClick() {
        var candidateIndex = candidates.indexOf(candidate);
        if (candidateIndex >= 0) {
          selectRouteCandidate(candidateIndex, true);
        }
      });
      wrapper.appendChild(item);
    });

    refs.routeOverlapPanel.innerHTML = "";
    refs.routeOverlapPanel.classList.remove("muted");
    refs.routeOverlapPanel.appendChild(wrapper);
  }

  function updateMarker(prefix, lngLat) {
    if (!state.map) {
      return;
    }

    var markerKey = prefix + "Marker";
    var label = prefix === "start" ? "起" : "终";
    if (!state[markerKey]) {
      state[markerKey] = new global.AMap.Marker({
        position: lngLat,
        anchor: "bottom-center",
        offset: new global.AMap.Pixel(0, -6),
        zIndex: ROUTE_MARKER_Z_INDEX,
        content:
          '<div class="route-pin route-pin-' +
          prefix +
          '">' +
          label +
          "</div>",
      });
      state.map.add(state[markerKey]);
    } else {
      state[markerKey].setPosition(lngLat);
    }
  }

  function setRoutePointState(prefix, lngLat) {
    var point = normalizeLngLat(lngLat);
    state.routePoints[prefix] = point;
    updateTopStatusChips();
    return point;
  }

  function getRoutePointState(prefix) {
    var point = state.routePoints[prefix];
    if (!point) {
      throw new Error(prefix === "start" ? "请先确定起点位置。" : "请先确定终点位置。");
    }
    return point;
  }

  function clearSuggestions(prefix) {
    var panel = refs[prefix + "Suggestions"];
    if (!panel) {
      return;
    }
    panel.innerHTML = "";
    panel.hidden = true;
  }

  function normalizePoiList(result) {
    if (!result || !result.poiList || !Array.isArray(result.poiList.pois)) {
      return [];
    }
    return result.poiList.pois
      .map(function mapPoi(poi) {
        var location = normalizeLngLat(poi.location);
        if (!location) {
          return null;
        }
        return {
          name: poi.name || "未命名地点",
          address:
            poi.address ||
            poi.district ||
            poi.cityname ||
            poi.pname ||
            "",
          lngLat: location,
        };
      })
      .filter(Boolean);
  }

  function renderSuggestions(prefix, items) {
    var panel = refs[prefix + "Suggestions"];
    if (!panel) {
      return;
    }
    panel.innerHTML = "";
    if (!items || items.length === 0) {
      panel.hidden = true;
      return;
    }

    items.forEach(function eachItem(item) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "suggestion-item";
      button.title = item.address ? item.name + " · " + item.address : item.name;

      var title = document.createElement("span");
      title.className = "suggestion-title";
      title.textContent = item.name;
      button.appendChild(title);

      if (item.address) {
        var address = document.createElement("span");
        address.className = "suggestion-address";
        address.textContent = item.address;
        button.appendChild(address);
      }

      button.addEventListener("click", function onClick() {
        applyPoiSelection(prefix, item);
      });
      panel.appendChild(button);
    });

    panel.hidden = false;
  }

  function applyPoiSelection(prefix, item) {
    refs[prefix + "Search"].value = item.name;
    setRoutePointState(prefix, item.lngLat);
    updateMarker(prefix, item.lngLat);
    clearSuggestions(prefix);
    if (state.map) {
      state.map.setCenter(item.lngLat);
    }
    logStatus((prefix === "start" ? "起点" : "终点") + "已搜索定位到 " + item.name + "。");
  }

  async function fetchJson(url) {
    var response = await fetch(url, { method: "GET" });
    if (!response.ok) {
      throw new Error("HTTP " + response.status);
    }
    return response.json();
  }

  async function fetchInputTips(keyword) {
    var webServiceKey = ensureAmapWebServiceKeyConfigured();
    var url =
      "https://restapi.amap.com/v3/assistant/inputtips?key=" +
      encodeURIComponent(webServiceKey) +
      "&keywords=" +
      encodeURIComponent(keyword) +
      "&datatype=poi";
    var data = await fetchJson(url);
    if (data.status !== "1" || !Array.isArray(data.tips)) {
      throw new Error(data.info || "inputtips error");
    }

    return data.tips
      .filter(function validTip(tip) {
        return tip.location && tip.location !== "[]";
      })
      .slice(0, 8)
      .map(function mapTip(tip) {
        var parts = String(tip.location).split(",");
        var lng = Number(parts[0]);
        var lat = Number(parts[1]);
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
          return null;
        }
        return {
          name: tip.name || keyword,
          address: tip.district || tip.address || "",
          lngLat: [lng, lat],
        };
      })
      .filter(Boolean);
  }

  async function geocodeKeyword(keyword) {
    var webServiceKey = ensureAmapWebServiceKeyConfigured();
    var url =
      "https://restapi.amap.com/v3/geocode/geo?key=" +
      encodeURIComponent(webServiceKey) +
      "&address=" +
      encodeURIComponent(keyword);
    var data = await fetchJson(url);
    if (data.status !== "1" || !Array.isArray(data.geocodes) || data.geocodes.length === 0) {
      return null;
    }

    var location = String(data.geocodes[0].location || "").split(",");
    var lng = Number(location[0]);
    var lat = Number(location[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      return null;
    }
    return {
      name: keyword,
      address:
        [
          data.geocodes[0].province,
          data.geocodes[0].city,
          data.geocodes[0].district,
        ]
          .filter(Boolean)
          .join(" "),
      lngLat: [lng, lat],
    };
  }

  async function searchPlaceKeyword(prefix, keyword, autoSelectFirst) {
    var trimmed = (keyword || "").trim();
    var token = (state.suggestionTokens[prefix] || 0) + 1;
    state.suggestionTokens[prefix] = token;
    logStatus((prefix === "start" ? "起点" : "终点") + "开始搜索：" + trimmed);

    if (!trimmed) {
      clearSuggestions(prefix);
      return [];
    }

    return fetchInputTips(trimmed)
      .catch(function onTipsError(error) {
        logStatus("POI 搜索异常：" + error.message + "，尝试地址解析。");
        return [];
      })
      .then(async function onPoiItems(items) {
        if (token !== state.suggestionTokens[prefix]) {
          return [];
        }
        renderSuggestions(prefix, items);
        if (autoSelectFirst && items.length > 0) {
          applyPoiSelection(prefix, items[0]);
        }
        if (items.length > 0) {
          logStatus("POI 搜索返回 " + items.length + " 个候选。");
        }
        return items;
      })
      .then(async function onPoiItems(items) {
      if (items.length > 0) {
        return items;
      }

        var geocode = await geocodeKeyword(trimmed);
        if (token !== state.suggestionTokens[prefix]) {
          return [];
        }
        if (!geocode) {
          clearSuggestions(prefix);
          throw new Error("地点搜索失败，请换个关键词试试。");
        }
        renderSuggestions(prefix, [geocode]);
        if (autoSelectFirst) {
          applyPoiSelection(prefix, geocode);
        }
        logStatus("地址解析返回 1 个候选。");
        return [geocode];
      });
  }

  function scheduleSuggestionSearch(prefix) {
    if (state.suggestionTimers[prefix]) {
      global.clearTimeout(state.suggestionTimers[prefix]);
    }
    state.suggestionTimers[prefix] = global.setTimeout(function onDelay() {
      state.suggestionTimers[prefix] = 0;
      searchPlaceKeyword(prefix, refs[prefix + "Search"].value, false).catch(function onError() {
        clearSuggestions(prefix);
      });
    }, 180);
  }

  async function resolveRoutePoint(prefix) {
    if (state.routePoints[prefix]) {
      return getRoutePointState(prefix);
    }

    var keyword = refs[prefix + "Search"].value.trim();
    if (!keyword) {
      throw new Error(prefix === "start" ? "请先输入起点关键词。" : "请先输入终点关键词。");
    }

    var items = await searchPlaceKeyword(prefix, keyword, true);
    if (!items || !items.length) {
      throw new Error(prefix === "start" ? "未找到可用的起点。" : "未找到可用的终点。");
    }

    return getRoutePointState(prefix);
  }

  async function searchRoute() {
    clearPlannerResults();
    state.routeMode = getCurrentRouteMode();
    var routeMode = state.routeMode;
    var routeModeLabel = getRouteModeLabel(routeMode);

    var start = await resolveRoutePoint("start");
    var end = await resolveRoutePoint("end");
    updateMarker("start", start);
    updateMarker("end", end);

    setRouteSummary("正在请求" + routeModeLabel + "路线结果...", true);
    var candidates = [];
    if (routeMode === "walking") {
      candidates = await fetchWalkingRouteCandidates(start, end);
    } else if (routeMode === "transfer") {
      candidates = await fetchTransitRouteCandidates(start, end);
    } else {
      candidates = await fetchDrivingRouteCandidates(start, end);
    }

    if (!candidates.length) {
      setRouteSummary(routeModeLabel + "路线规划失败: 未找到可用路线。", false);
      logStatus(routeModeLabel + "路线规划失败: 未找到可用路线。", "error");
      setRouteOverlapPlaceholder("路线规划失败，暂时无法计算重合度。", true);
      return;
    }

    state.routeCandidates = candidates;
    state.selectedRouteIndex = 0;
    requestShellState("route-results-ready", {
      hideControlPanelOnCompact: true,
    });

    var bestIndex = candidates.reduce(function chooseBest(best, item, index) {
      var unexploredDistance = item.unexploredDistance || 0;
      if (best.index < 0 || unexploredDistance > best.unexploredDistance) {
        return { index: index, unexploredDistance: unexploredDistance };
      }
      return best;
    }, { index: -1, unexploredDistance: -1 }).index;

    if (bestIndex >= 0) {
      state.selectedRouteIndex = bestIndex;
    }

    selectRouteCandidate(state.selectedRouteIndex, true);

    var bestCandidate = state.routeCandidates[state.selectedRouteIndex];
    var parts = ["已返回 " + candidates.length + " 条" + routeModeLabel + "备选路线。"];
    if (bestCandidate && bestCandidate.ratio !== null) {
      parts.push(
        "推荐补盲路线待探索约 " +
          formatMeters(bestCandidate.unexploredDistance) +
          "，重合度 " +
          (bestCandidate.ratio * 100).toFixed(1) +
          "%。"
      );
    }
    setRouteSummary(parts.join(" "), false);
    logStatus(parts.join(" "));
  }

    return {
      clearPlannerResults: clearPlannerResults,
      collectPathArrays: collectPathArrays,
      haversineDistance: haversineDistance,
      interpolatePoint: interpolatePoint,
      estimateExploredRatio: estimateExploredRatio,
      analyzeRouteCoverage: analyzeRouteCoverage,
      formatMeters: formatMeters,
      formatDuration: formatDuration,
      firstDefinedNumber: firstDefinedNumber,
      enrichRouteCandidatesWithCoverage: enrichRouteCandidatesWithCoverage,
      extractRouteCandidates: extractRouteCandidates,
      dedupeGenericRouteCandidates: dedupeGenericRouteCandidates,
      reverseGeocodePoint: reverseGeocodePoint,
      buildWalkingRouteCandidates: buildWalkingRouteCandidates,
      buildTransitRouteCandidates: buildTransitRouteCandidates,
      fetchWalkingRouteCandidates: fetchWalkingRouteCandidates,
      fetchTransitRouteCandidates: fetchTransitRouteCandidates,
      parsePolylineString: parsePolylineString,
      getPathTotalDistance: getPathTotalDistance,
      getPathMidpoint: getPathMidpoint,
      projectLngLatToMeters: projectLngLatToMeters,
      getPointToSegmentDistanceMeters: getPointToSegmentDistanceMeters,
      formatAmapUriCoordinate: formatAmapUriCoordinate,
      getPathSamplePoints: getPathSamplePoints,
      buildDrivingRouteShape: buildDrivingRouteShape,
      areDrivingRouteShapesSimilar: areDrivingRouteShapesSimilar,
      mergeDrivingCandidateMetadata: mergeDrivingCandidateMetadata,
      haveSharedDrivingStrategy: haveSharedDrivingStrategy,
      shouldMergeDrivingCandidate: shouldMergeDrivingCandidate,
      getDrivingCandidateStrategyText: getDrivingCandidateStrategyText,
      pickDrivingCandidatesForDisplay: pickDrivingCandidatesForDisplay,
      fetchDrivingRouteCandidates: fetchDrivingRouteCandidates,
      renderRoutePanelContent: renderRoutePanelContent,
      selectRouteCandidate: selectRouteCandidate,
      renderRouteCandidateAnalysis: renderRouteCandidateAnalysis,
      updateMarker: updateMarker,
      setRoutePointState: setRoutePointState,
      getRoutePointState: getRoutePointState,
      clearSuggestions: clearSuggestions,
      normalizePoiList: normalizePoiList,
      renderSuggestions: renderSuggestions,
      applyPoiSelection: applyPoiSelection,
      fetchJson: fetchJson,
      fetchInputTips: fetchInputTips,
      geocodeKeyword: geocodeKeyword,
      searchPlaceKeyword: searchPlaceKeyword,
      scheduleSuggestionSearch: scheduleSuggestionSearch,
      resolveRoutePoint: resolveRoutePoint,
      searchRoute: searchRoute,
    };
  }

  global.FOWRoutePlanner = {
    create: createRoutePlannerApi,
  };
})(window);
