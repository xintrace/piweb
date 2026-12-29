import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  RELEASE_PAGE_URL,
  getVersions,
  normalizeUpdateManifest,
  selectUpdateAsset,
} from "../server/versions.mjs";

test("normalizeUpdateManifest: 校验字段并过滤非法 asset", () => {
  assert.equal(normalizeUpdateManifest(null), null);
  assert.equal(normalizeUpdateManifest({ version: "" }), null);
  const manifest = normalizeUpdateManifest({
    version: "v0.3.0",
    notes: "  修复若干问题  ",
    assets: {
      "darwin-arm64": {
        url: "https://example.com/piweb-macos-arm64.zip",
        sha256: "A".repeat(64),
        size: 42.9,
      },
      "darwin-x64": { url: "https://example.com/x.zip", sha256: "not-a-sha" },
      "win32-x64": { url: "ftp://example.com/x.zip", sha256: "b".repeat(64) },
    },
  });
  assert.deepEqual(manifest, {
    version: "0.3.0",
    notes: "修复若干问题",
    assets: {
      "darwin-arm64": {
        url: "https://example.com/piweb-macos-arm64.zip",
        sha256: "a".repeat(64),
        size: 42,
      },
    },
  });
  const asset = selectUpdateAsset(manifest, "darwin", "arm64");
  assert.equal(asset?.key, "darwin-arm64");
  assert.equal(selectUpdateAsset(manifest, "win32", "x64"), null);
  assert.equal(selectUpdateAsset(null, "darwin", "arm64"), null);
});

test("getVersions: 桌面模式读取 latest.json 并返回对应平台更新包", async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "piweb-desktop-ver-"));
  t.after(async () => {
    const { rm } = await import("node:fs/promises");
    await rm(temp, { recursive: true, force: true });
  });
  const rootDir = join(temp, "app");
  const agentDir = join(temp, "agent");
  await mkdir(rootDir, { recursive: true });
  await mkdir(join(agentDir, "install"), { recursive: true });
  await writeFile(join(rootDir, "package.json"), JSON.stringify({ version: "0.2.0" }));
  await writeFile(join(agentDir, "install", "current-version"), "1.2.3\n");

  let manifest = {
    version: "0.3.0",
    notes: "修复输入法 Enter 误发送",
    assets: {
      "darwin-arm64": {
        url: "https://example.com/piweb-macos-arm64.zip",
        sha256: "a".repeat(64),
        size: 42000000,
      },
      "win32-x64": {
        url: "https://example.com/piweb-windows-x64.zip",
        sha256: "b".repeat(64),
        size: 41000000,
      },
    },
  };
  const http = createServer((req, res) => {
    if (req.url === "/latest.json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(manifest));
      return;
    }
    if (req.url?.startsWith("/@xintrace%2Fpiweb/") || req.url?.includes("pi-coding-agent")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ version: req.url?.includes("pi-coding-agent") ? "1.3.0" : "0.3.0" }));
      return;
    }
    res.writeHead(404);
    res.end("{}");
  });
  await new Promise((resolve) => http.listen(0, "127.0.0.1", resolve));
  const port = http.address().port;
  t.after(() => http.close());

  const options = {
    desktop: true,
    feedUrl: `http://127.0.0.1:${port}/latest.json`,
    registry: `http://127.0.0.1:${port}`,
    platform: "darwin",
    arch: "arm64",
    force: true,
  };
  const result = await getVersions(rootDir, agentDir, options);
  assert.deepEqual(result.station, {
    current: "0.2.0",
    latest: "0.3.0",
    updateAvailable: true,
    mode: "desktop",
    asset: {
      key: "darwin-arm64",
      url: "https://example.com/piweb-macos-arm64.zip",
      sha256: "a".repeat(64),
      size: 42000000,
    },
    notes: "修复输入法 Enter 误发送",
    releaseUrl: RELEASE_PAGE_URL,
  });
  assert.equal(result.pi.current, "1.2.3");
  assert.equal(result.pi.latest, "1.3.0");
  assert.equal(result.pi.updateAvailable, true);

  // 当前平台无对应安装包时仍提示有新版，但不给 asset
  const otherPlatform = await getVersions(rootDir, agentDir, { ...options, platform: "linux", arch: "x64" });
  assert.equal(otherPlatform.station.updateAvailable, true);
  assert.equal(otherPlatform.station.asset, undefined);
  assert.equal(otherPlatform.station.releaseUrl, RELEASE_PAGE_URL);

  // 已是最新：不附带 asset/notes/releaseUrl
  manifest = { version: "0.2.0", notes: "", assets: manifest.assets };
  const upToDate = await getVersions(rootDir, agentDir, options);
  assert.deepEqual(upToDate.station, {
    current: "0.2.0",
    latest: "0.2.0",
    updateAvailable: false,
    mode: "desktop",
  });
});
