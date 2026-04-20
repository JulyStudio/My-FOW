const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "..");
const routeExportSource = fs.readFileSync(
  path.join(root, "src", "route-export.js"),
  "utf8"
);

function createContext() {
  const context = {
    console,
    Math,
    Number,
    String,
    Array,
    Promise,
    URL,
    setTimeout,
    clearTimeout,
    navigator: {
      clipboard: {
        writeText: async () => {},
      },
    },
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(routeExportSource, context, { filename: "route-export.js" });
  return context;
}

function createApi(overrides = {}) {
  const context = createContext();
  const logs = [];
  let copiedText = null;

  context.navigator.clipboard.writeText = async (text) => {
    copiedText = text;
  };

  const state = {
    routePoints: {
      start: [120.123456, 30.123456],
      end: [121.234567, 31.234567],
    },
    routeCandidates: overrides.routeCandidates || [],
  };
  const refs = {
    startSearch: { value: "起点A" },
    endSearch: { value: "终点B" },
  };
  const constants = Object.assign(
    {
      maxViaPoints: 1,
      middleGuardRatio: 0.2,
      minUnexploredViaDistance: 400,
      minDetourViaDistance: 200,
      lineDetourRatio: 0.05,
    },
    overrides.constants || {}
  );

  const api = context.FOWRouteExport.create({
    state,
    refs,
    constants,
    deps: {
      logStatus(message, tone) {
        logs.push({ message, tone: tone || "info" });
      },
      getPathTotalDistance(pathPoints) {
        return (pathPoints || []).length >= 2 ? 1000 : 0;
      },
      getPathMidpoint(pathPoints) {
        if (!pathPoints || pathPoints.length < 2) {
          return null;
        }
        return [120.654321, 30.654321];
      },
      haversineDistance() {
        return 300;
      },
      getPathSamplePoints(pathPoints) {
        return pathPoints || [];
      },
      getPointToSegmentDistanceMeters() {
        return 500;
      },
      formatAmapUriCoordinate(point, name) {
        return (
          Number(point[0]).toFixed(6) +
          "," +
          Number(point[1]).toFixed(6) +
          "," +
          String(name || "")
        );
      },
      writeRouteCandidateToFog() {},
      gcj2wgs(lng, lat) {
        return [lng, lat];
      },
      kmlEsc(text) {
        return String(text || "");
      },
      formatDuration(seconds) {
        return String(seconds || 0);
      },
    },
  });

  return {
    api,
    context,
    logs,
    getCopiedText() {
      return copiedText;
    },
  };
}

function makeCandidate(strategyCodes, extra = {}) {
  return Object.assign(
    {
      mode: "driving",
      strategyCodes,
      pathArrays: [[[120.1, 30.1], [120.6, 30.6], [121.2, 31.2]]],
      unexploredPaths: [[[120.2, 30.2], [120.7, 30.7]]],
      distance: 18000,
      duration: 1800,
    },
    extra
  );
}

async function run() {
  {
    const { api } = createApi();
    const exportInfo = api.buildAmapRouteExport(makeCandidate([1]));
    const navigationUrl = new URL(exportInfo.navigationUrl);

    assert.strictEqual(navigationUrl.origin, "https://uri.amap.com");
    assert.strictEqual(navigationUrl.searchParams.get("policy"), "2");
    assert.strictEqual(exportInfo.navigationPolicy.label, "避免收费");
    assert.ok(navigationUrl.searchParams.get("via"), "avoid-toll candidate should carry a via point");
  }

  {
    const { api } = createApi();
    const exportInfo = api.buildAmapRouteExport(makeCandidate([6]));
    const navigationUrl = new URL(exportInfo.navigationUrl);

    assert.strictEqual(navigationUrl.searchParams.get("policy"), "3");
    assert.strictEqual(exportInfo.navigationPolicy.label, "不走高速");
    assert.ok(navigationUrl.searchParams.get("via"), "no-highway candidate should carry a via point");
  }

  {
    const { api } = createApi();
    const exportInfo = api.buildAmapRouteExport(makeCandidate([5]));
    const navigationUrl = new URL(exportInfo.navigationUrl);

    assert.strictEqual(navigationUrl.searchParams.get("policy"), "0");
    assert.strictEqual(exportInfo.navigationPolicy.label, "推荐方案");
  }

  {
    const comprehensiveCandidate = makeCandidate([5], {
      pathArrays: [[[120.1, 30.1], [120.65, 30.12], [121.2, 31.2]]],
      unexploredPaths: [],
    });
    const distanceFirstCandidate = makeCandidate([2], {
      pathArrays: [[[120.1, 30.1], [120.4, 30.7], [121.2, 31.2]]],
      unexploredPaths: [],
    });
    const { api } = createApi({
      routeCandidates: [comprehensiveCandidate, distanceFirstCandidate],
    });
    const exportInfo = api.buildAmapRouteExport(distanceFirstCandidate);
    const navigationUrl = new URL(exportInfo.navigationUrl);

    assert.strictEqual(navigationUrl.searchParams.get("policy"), "0");
    assert.strictEqual(exportInfo.navigationPolicy.label, "推荐方案");
    assert.ok(
      exportInfo.navigationPolicy.note.indexOf("路线锚点") >= 0,
      "distance-first candidate should disclose the anchor-point fallback"
    );
    assert.ok(navigationUrl.searchParams.get("via"), "distance-first candidate should carry a via point");
    assert.ok(
      decodeURIComponent(navigationUrl.searchParams.get("via")).indexOf("距离优先分流点") >= 0,
      "distance-first candidate should use the divergence anchor when a reference route exists"
    );
  }

  {
    const { api } = createApi();
    const exportInfo = api.buildAmapRouteExport(makeCandidate([7]));
    const navigationUrl = new URL(exportInfo.navigationUrl);

    assert.strictEqual(navigationUrl.searchParams.get("policy"), "7");
    assert.strictEqual(exportInfo.navigationPolicy.label, "收费更少且避拥堵");
  }

  {
    const { api } = createApi();
    const exportInfo = api.buildAmapRouteExport(makeCandidate([9]));
    const navigationUrl = new URL(exportInfo.navigationUrl);

    assert.strictEqual(navigationUrl.searchParams.get("policy"), "6");
    assert.strictEqual(exportInfo.navigationPolicy.label, "不走高速且避拥堵");
  }

}

run()
  .then(() => {
    console.log("route-export.test.js: ok");
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
