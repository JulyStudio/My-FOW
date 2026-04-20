const http = require("http");
const fs = require("fs");
const path = require("path");

const APP_NAME = "FOW Map";
const HEALTH_PATH = "/__fow_map_health";
const HEALTH_PROTOCOL_VERSION = 1;
const HOST = process.env.HOST || "127.0.0.1";
const DEFAULT_PORT = Number.parseInt(process.env.PORT || "8787", 10);
const PORT_SPAN = Math.max(
  1,
  Number.parseInt(process.env.FOW_MAP_PORT_SPAN || "20", 10)
);
const ROOT = path.resolve(__dirname);
const STARTED_AT = new Date().toISOString();

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function normalizeRoot(rootDir) {
  return path.resolve(rootDir);
}

function safeResolveFromRoot(rootDir, urlPath) {
  try {
    const normalizedRoot = normalizeRoot(rootDir);
    const normalizedUrl = decodeURIComponent((urlPath || "/").split("?")[0] || "/");
    const relativePath = normalizedUrl === "/" ? "index.html" : normalizedUrl.replace(/^\/+/, "");
    const fullPath = path.resolve(normalizedRoot, relativePath);
    const relative = path.relative(normalizedRoot, fullPath);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      return null;
    }
    return fullPath;
  } catch (_error) {
    return null;
  }
}

function createHealthPayload(options) {
  const server = options && options.server;
  const rootDir = normalizeRoot((options && options.rootDir) || ROOT);
  const address = server && typeof server.address === "function" ? server.address() : null;
  const port =
    address && typeof address.port === "number"
      ? address.port
      : Number.parseInt((options && options.port) || DEFAULT_PORT, 10);

  return {
    app: APP_NAME,
    protocolVersion: HEALTH_PROTOCOL_VERSION,
    host: (options && options.host) || HOST,
    port,
    root: rootDir,
    pid: process.pid,
    startedAt: (options && options.startedAt) || STARTED_AT,
    ready: true,
  };
}

function createRequestHandler(rootDir, getHealthPayload) {
  const normalizedRoot = normalizeRoot(rootDir);
  return (req, res) => {
    const pathname = (req.url || "").split("?")[0] || "/";

    if (pathname === HEALTH_PATH) {
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(getHealthPayload()));
      return;
    }

    if (pathname === "/favicon.ico") {
      res.writeHead(204);
      res.end();
      return;
    }

    const filePath = safeResolveFromRoot(normalizedRoot, req.url || "/");
    if (!filePath) {
      res.writeHead(403, {
        "Content-Type": "text/plain; charset=utf-8",
      });
      res.end("Forbidden");
      return;
    }

    fs.readFile(filePath, (error, content) => {
      if (error) {
        res.writeHead(error.code === "ENOENT" ? 404 : 500, {
          "Content-Type": "text/plain; charset=utf-8",
        });
        res.end(error.code === "ENOENT" ? "Not Found" : "Server Error");
        return;
      }

      res.writeHead(200, {
        "Content-Type":
          MIME_TYPES[path.extname(filePath).toLowerCase()] ||
          "application/octet-stream",
        "Cache-Control": "no-store",
      });
      res.end(content);
    });
  };
}

function listenOnPort(server, host, port) {
  return new Promise((resolve, reject) => {
    function cleanup() {
      server.off("error", onError);
      server.off("listening", onListening);
    }

    function onError(error) {
      cleanup();
      reject(error);
    }

    function onListening() {
      cleanup();
      resolve();
    }

    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

async function startServer(options) {
  const rootDir = normalizeRoot((options && options.rootDir) || ROOT);
  const host = (options && options.host) || HOST;
  const defaultPort =
    Number.isFinite(options && options.defaultPort) ? options.defaultPort : DEFAULT_PORT;
  const portSpan =
    Number.isFinite(options && options.portSpan) && options.portSpan > 0
      ? options.portSpan
      : PORT_SPAN;
  const server = http.createServer();

  server.on("request", createRequestHandler(rootDir, () =>
    createHealthPayload({
      server,
      rootDir,
      host,
      startedAt: STARTED_AT,
    })
  ));

  for (let offset = 0; offset < portSpan; offset += 1) {
    const port = defaultPort + offset;
    try {
      await listenOnPort(server, host, port);
      const payload = createHealthPayload({
        server,
        rootDir,
        host,
        startedAt: STARTED_AT,
      });
      console.log(
        "[FOW Map] Ready " +
          JSON.stringify({
            host: payload.host,
            port: payload.port,
            pid: payload.pid,
            root: payload.root,
            startedAt: payload.startedAt,
          })
      );
      return {
        server,
        health: payload,
      };
    } catch (error) {
      if (error && error.code === "EADDRINUSE" && offset < portSpan - 1) {
        continue;
      }
      throw error;
    }
  }

  throw new Error("No available port found for FOW Map server.");
}

function installShutdownHandlers(server) {
  let shuttingDown = false;

  function shutdown(reason) {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log("[FOW Map] Shutting down local server (" + reason + ").");
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => {
      process.exit(1);
    }, 2000).unref();
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGHUP", () => shutdown("SIGHUP"));
}

async function main() {
  const started = await startServer();
  installShutdownHandlers(started.server);
  return started;
}

module.exports = {
  APP_NAME,
  DEFAULT_PORT,
  HEALTH_PATH,
  HEALTH_PROTOCOL_VERSION,
  HOST,
  MIME_TYPES,
  PORT_SPAN,
  ROOT,
  STARTED_AT,
  createHealthPayload,
  createRequestHandler,
  installShutdownHandlers,
  listenOnPort,
  main,
  normalizeRoot,
  safeResolveFromRoot,
  startServer,
};

if (require.main === module) {
  main().catch((error) => {
    console.error(
      "[FOW Map] Failed to start local server:",
      error && error.message ? error.message : error
    );
    process.exit(1);
  });
}
