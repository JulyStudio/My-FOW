const assert = require("assert");
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");
const serverModule = require("../server.js");

const root = path.resolve(__dirname, "..");
const serverPath = path.join(root, "server.js");

function requestJson(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => {
        try {
          resolve({
            statusCode: res.statusCode,
            body,
            json: body ? JSON.parse(body) : null,
          });
        } catch (error) {
          reject(error);
        }
      });
    });
    req.on("error", reject);
  });
}

function waitForHealthyPort(host, port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  const url = `http://${host}:${port}${serverModule.HEALTH_PATH}`;

  return new Promise((resolve, reject) => {
    function attempt() {
      requestJson(url)
        .then((result) => {
          if (result.statusCode === 200 && result.json && result.json.app === serverModule.APP_NAME) {
            resolve(result.json);
            return;
          }
          if (Date.now() >= deadline) {
            reject(new Error("Timed out waiting for health endpoint"));
            return;
          }
          setTimeout(attempt, 120);
        })
        .catch((error) => {
          if (Date.now() >= deadline) {
            reject(error);
            return;
          }
          setTimeout(attempt, 120);
        });
    }

    attempt();
  });
}

function spawnServer(env) {
  const child = spawn(process.execPath, [serverPath], {
    cwd: root,
    env: {
      ...process.env,
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });

  child._diagnostics = () => ({ stdout, stderr });
  return child;
}

function closeChild(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) {
      resolve();
      return;
    }
    child.once("exit", () => resolve());
    child.kill("SIGTERM");
    setTimeout(() => {
      if (child.exitCode === null) {
        child.kill("SIGKILL");
      }
    }, 2000).unref();
  });
}

function listenDummyServer(port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((_req, res) => {
      res.statusCode = 200;
      res.end("occupied");
    });
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () =>
      resolve({
        server,
        port: server.address().port,
      })
    );
  });
}

async function run() {
  const traversal = serverModule.safeResolveFromRoot(root, "/../outside.txt");
  assert.strictEqual(traversal, null, "path traversal should be rejected");

  const normalPath = serverModule.safeResolveFromRoot(root, "/index.html");
  assert.strictEqual(
    normalPath,
    path.join(root, "index.html"),
    "normal static paths should resolve under the project root"
  );

  const dummy = await listenDummyServer(0);
  const occupiedPort = dummy.port;
  const child = spawnServer({
    PORT: String(occupiedPort),
    FOW_MAP_PORT_SPAN: "3",
    HOST: "127.0.0.1",
  });

  try {
    const health = await waitForHealthyPort("127.0.0.1", occupiedPort + 1, 12000);
    assert.strictEqual(health.app, serverModule.APP_NAME, "health payload should identify the app");
    assert.strictEqual(health.root, root, "health payload should expose the normalized project root");
    assert.strictEqual(health.port, occupiedPort + 1, "server should fall through to the next available port");
    assert.strictEqual(health.host, "127.0.0.1", "health payload should echo the host");
    assert.strictEqual(health.protocolVersion, 1, "health payload should expose protocol version");
    assert.strictEqual(health.ready, true, "health payload should report ready status");
    assert.ok(Number.isInteger(health.pid) && health.pid > 0, "health payload should expose pid");
    assert.ok(typeof health.startedAt === "string" && health.startedAt.length > 0, "health payload should expose startup time");
  } catch (error) {
    const diagnostics = child._diagnostics();
    error.message += `\nstdout:\n${diagnostics.stdout}\nstderr:\n${diagnostics.stderr}`;
    throw error;
  } finally {
    await closeChild(child);
    await new Promise((resolve) => dummy.server.close(resolve));
  }
}

run()
  .then(() => {
    console.log("server-health.test.js: ok");
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
