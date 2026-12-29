import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const execFileAsync = promisify(execFile);

async function makeZip(temp, appDirName, packageVersion, zipName) {
  const fixture = join(temp, `fixture-${zipName}`);
  await mkdir(fixture, { recursive: true });
  if (process.platform === "darwin") {
    const app = join(fixture, appDirName);
    await mkdir(join(app, "Contents", "Resources", "payload"), { recursive: true });
    await writeFile(
      join(app, "Contents", "Resources", "payload", "package.json"),
      JSON.stringify({ name: "@xintrace/piweb", version: packageVersion }),
    );
  } else {
    const app = join(fixture, appDirName);
    await mkdir(join(app, "payload"), { recursive: true });
    await writeFile(join(app, "PiWeb.exe"), "fake exe");
    await writeFile(
      join(app, "payload", "package.json"),
      JSON.stringify({ name: "@xintrace/piweb", version: packageVersion }),
    );
  }
  const zipPath = join(temp, zipName);
  await execFileAsync("zip", ["-q", "-r", zipPath, appDirName], { cwd: fixture });
  return zipPath;
}

test("桌面模式在线更新 E2E：/api/versions → /api/update/install → status ready，且拒绝代理来源", async (t) => {
  if (process.platform !== "darwin" && process.platform !== "linux") {
    t.skip("依赖 zip/unzip 命令行工具");
    return;
  }
  const temp = await mkdtemp(join(tmpdir(), "piweb-server-update-"));
  const agentDir = join(temp, "agent");
  await mkdir(join(agentDir, "install"), { recursive: true });
  await writeFile(join(agentDir, "install", "current-version"), "1.2.3\n");

  let zipPath;
  try {
    zipPath = await makeZip(temp, process.platform === "darwin" ? "Pi Web.app" : "PiWeb-Windows-x64", "0.3.0", "app.zip");
  } catch {
    await rm(temp, { recursive: true, force: true });
    t.skip("当前环境缺少 zip 命令");
    return;
  }
  const zipBytes = await readFile(zipPath);
  const sha256 = createHash("sha256").update(zipBytes).digest("hex");

  const port = 39172;
  const feed = createServer((req, res) => {
    if (req.url === "/latest.json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          version: "0.3.0",
          notes: "测试更新",
          assets: {
            [`${process.platform}-${process.arch}`]: {
              url: `http://127.0.0.1:${feed.address().port}/app.zip`,
              sha256,
              size: zipBytes.length,
            },
          },
        }),
      );
      return;
    }
    if (req.url === "/app.zip") {
      res.writeHead(200, { "content-type": "application/zip", "content-length": String(zipBytes.length) });
      res.end(zipBytes);
      return;
    }
    if (req.url?.startsWith("/@xintrace%2Fpiweb/") || req.url?.includes("pi-coding-agent")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ version: "1.2.3" }));
      return;
    }
    res.writeHead(404);
    res.end("{}");
  });
  await new Promise((resolve) => feed.listen(0, "127.0.0.1", resolve));
  const feedPort = feed.address().port;
  t.after(() => feed.close());

  const child = spawn(process.execPath, ["server.mjs"], {
    cwd: ROOT,
    env: {
      ...process.env,
      PIWEB_PORT: String(port),
      PIWEB_SESSIONS: join(temp, "sessions"),
      PI_CODING_AGENT_DIR: agentDir,
      PIWEB_NPM_REGISTRY: `http://127.0.0.1:${feedPort}`,
      PIWEB_DESKTOP: "1",
      PIWEB_APP_PATH: "/tmp/fake-piweb-app",
      PIWEB_LAUNCHER_PID: "999999",
      PIWEB_UPDATE_FEED: `http://127.0.0.1:${feedPort}/latest.json`,
      PIWEB_UPDATE_DIR: join(temp, "updates"),
    },
    stdio: "ignore",
  });
  t.after(async () => {
    child.kill();
    await rm(temp, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  let healthy = false;
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) {
        healthy = true;
        break;
      }
    } catch {
      // 等待启动
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(healthy, "服务应在 5 秒内启动");

  const versions = await fetch(`${base}/api/versions?force=1`).then((r) => r.json());
  assert.equal(versions.station.mode, "desktop");
  assert.equal(versions.station.updateAvailable, true);
  assert.equal(versions.station.latest, "0.3.0");
  assert.equal(versions.station.asset?.sha256, sha256);

  // 经由代理/转发的来源不能触发在线更新
  const proxied = await fetch(`${base}/api/update/install`, {
    method: "POST",
    headers: { "x-forwarded-for": "203.0.113.9" },
  });
  assert.equal(proxied.status, 403);

  const install = await fetch(`${base}/api/update/install`, { method: "POST" });
  assert.equal(install.status, 202);
  const installBody = await install.json();
  assert.ok(["downloading", "verifying", "extracting", "ready"].includes(installBody.phase));

  let status = null;
  for (let i = 0; i < 100; i++) {
    status = await fetch(`${base}/api/update/status`).then((r) => r.json());
    if (status.phase === "ready" || status.phase === "error") break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(status?.phase, "ready", status?.error ?? "");
  assert.equal(status?.version, "0.3.0");
});
