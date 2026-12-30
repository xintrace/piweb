import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  buildMacUpdateScript,
  buildWindowsUpdateScript,
  createUpdater,
  defaultUpdateDir,
  describeUpdateError,
} from "../server/updater.mjs";
import { assetKeyForFile, buildUpdateManifest } from "../packaging/update-manifest.mjs";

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

async function waitForPhase(updater, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = updater.status();
    if (status.phase === "ready" || status.phase === "error") return status;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("timeout waiting for update phase");
}

test("update manifest: 从安装包文件名生成 latest.json 结构", async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "piweb-manifest-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const mac = join(temp, "piweb-macos-arm64.zip");
  const win = join(temp, "piweb-windows-x64.zip");
  await writeFile(mac, "mac-zip-content");
  await writeFile(win, "win-zip-content");

  assert.equal(assetKeyForFile("piweb-macos-arm64.zip"), "darwin-arm64");
  assert.equal(assetKeyForFile("piweb-macos-x64.zip"), "darwin-x64");
  assert.equal(assetKeyForFile("piweb-windows-x64.zip"), "win32-x64");
  assert.equal(assetKeyForFile("other.zip"), null);

  const manifest = await buildUpdateManifest({
    version: "v0.3.0",
    baseUrl: "https://example.com/releases/download/v0.3.0",
    notes: " 修复输入法 Enter\n新增上下文面板 ",
    files: [mac, win],
  });
  assert.equal(manifest.version, "0.3.0");
  assert.equal(manifest.notes, "修复输入法 Enter\n新增上下文面板");
  assert.equal(manifest.assets["darwin-arm64"].url, "https://example.com/releases/download/v0.3.0/piweb-macos-arm64.zip");
  assert.equal(
    manifest.assets["darwin-arm64"].sha256,
    createHash("sha256").update("mac-zip-content").digest("hex"),
  );
  assert.equal(manifest.assets["darwin-arm64"].size, (await stat(mac)).size);
  assert.equal(manifest.assets["win32-x64"].url.endsWith("/piweb-windows-x64.zip"), true);
  await assert.rejects(
    () => buildUpdateManifest({ version: "0.3.0", baseUrl: "https://x/", files: [mac, mac] }),
    /重复/,
  );
  await assert.rejects(
    () => buildUpdateManifest({ version: "0.3.0", baseUrl: "https://x/", files: [] }),
    /至少需要/,
  );
});

test("update scripts: 路径正确转义并携带进程 pid", () => {
  const mac = buildMacUpdateScript({
    appPath: "/Applications/Pi's Web.app",
    newAppPath: "/tmp/updates/staging/Pi Web.app",
    logPath: "/tmp/updates/update.log",
    launcherPid: 111,
    serverPid: 222,
  });
  assert.match(mac, /app='\/Applications\/Pi'\\''s Web\.app'/);
  assert.match(mac, /new='\/tmp\/updates\/staging\/Pi Web\.app'/);
  assert.match(mac, /launcher_pid=111/);
  assert.match(mac, /server_pid=222/);
  assert.match(mac, /backup="\$\{app\}\.update-backup\.\$\$"/);
  assert.match(mac, /open "\$app"/);

  const win = buildWindowsUpdateScript({
    appPath: "C:\\Users\\me\\Apps\\Pi'Web",
    newAppPath: "C:\\Users\\me\\AppData\\Local\\PiWeb\\updates\\staging\\PiWeb-Windows-x64",
    logPath: "C:\\Users\\me\\AppData\\Local\\PiWeb\\updates\\update.log",
    launcherPid: 333,
    serverPid: 444,
  });
  assert.match(win, /\$app = 'C:\\Users\\me\\Apps\\Pi''Web'/);
  assert.match(win, /\$launcherPid = 333/);
  assert.match(win, /\$serverPid = 444/);
  assert.match(win, /Start-Process -FilePath \$exe\.FullName/);
  assert.match(win, /Move-Item -LiteralPath \$backup -Destination \$app/);
});

test("describeUpdateError: 把 fetch failed 展开为带底层原因的可读提示", () => {
  const timeout = Object.assign(new TypeError("fetch failed"), {
    cause: Object.assign(new Error("Connect Timeout Error"), { code: "UND_ERR_CONNECT_TIMEOUT" }),
  });
  assert.match(describeUpdateError(timeout), /UND_ERR_CONNECT_TIMEOUT/);
  assert.match(describeUpdateError(timeout), /检查网络或代理/);

  const refused = Object.assign(new TypeError("fetch failed"), {
    cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }),
  });
  assert.match(describeUpdateError(refused), /ECONNREFUSED/);

  assert.equal(describeUpdateError(new Error("更新包完整性校验失败")), "更新包完整性校验失败");
  const unknownCause = Object.assign(new TypeError("fetch failed"), { cause: new Error("boom") });
  assert.equal(describeUpdateError(unknownCause), "fetch failed（boom）");
});

test("defaultUpdateDir: 跟随平台规范路径并支持 PIWEB_UPDATE_DIR 覆盖", () => {
  assert.equal(defaultUpdateDir("darwin", {}, "/Users/me"), "/Users/me/Library/Application Support/PiWeb/updates");
  assert.equal(
    defaultUpdateDir("win32", { LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local" }, "C:\\Users\\me"),
    join("C:\\Users\\me\\AppData\\Local", "PiWeb", "updates"),
  );
  assert.equal(defaultUpdateDir("darwin", { PIWEB_UPDATE_DIR: "/custom/updates" }, "/Users/me"), "/custom/updates");
});

test("updater: 下载、校验、解压并校验版本，成功后进入 ready", async (t) => {
  if (process.platform !== "darwin" && process.platform !== "linux") {
    t.skip("依赖 zip/unzip 命令行工具");
    return;
  }
  const temp = await mkdtemp(join(tmpdir(), "piweb-updater-"));
  t.after(() => rm(temp, { recursive: true, force: true }));

  let zipPath;
  try {
    zipPath = await makeZip(temp, process.platform === "darwin" ? "Pi Web.app" : "PiWeb-Windows-x64", "0.3.0", "app.zip");
  } catch {
    t.skip("当前环境缺少 zip 命令");
    return;
  }
  const zipBytes = await readFile(zipPath);
  const sha256 = createHash("sha256").update(zipBytes).digest("hex");

  const payloads = new Map([["/app.zip", zipBytes]]);
  const http = createServer((req, res) => {
    const body = payloads.get(req.url);
    if (!body) {
      res.writeHead(404);
      res.end("missing");
      return;
    }
    res.writeHead(200, { "content-type": "application/zip", "content-length": String(body.length) });
    res.end(body);
  });
  await new Promise((resolve) => http.listen(0, "127.0.0.1", resolve));
  const port = http.address().port;
  t.after(() => http.close());

  const updater = createUpdater({
    platform: process.platform,
    appPath: "/tmp/fake-app",
    workDir: join(temp, "work"),
    launcherPid: 999999,
    terminateApp: () => {},
  });

  const asset = { url: `http://127.0.0.1:${port}/app.zip`, sha256, size: zipBytes.length };
  const initial = updater.install(asset, "0.3.0");
  assert.ok(["downloading", "verifying", "extracting", "ready"].includes(initial.phase));

  const ready = await waitForPhase(updater);
  assert.equal(ready.phase, "ready", ready.error ?? "");
  assert.equal(ready.version, "0.3.0");
  assert.equal(ready.received, zipBytes.length);
  assert.equal(ready.total, zipBytes.length);
  assert.equal(ready.error, null);

  // sha 校验失败
  const badShaUpdater = createUpdater({
    platform: process.platform,
    appPath: "/tmp/fake-app",
    workDir: join(temp, "work2"),
    launcherPid: 999999,
    terminateApp: () => {},
  });
  badShaUpdater.install({ ...asset, sha256: "0".repeat(64) }, "0.3.0");
  const badSha = await waitForPhase(badShaUpdater);
  assert.equal(badSha.phase, "error");
  assert.match(badSha.error ?? "", /校验失败/);

  // 更新包内版本号与目标版本不一致
  const wrongVersionUpdater = createUpdater({
    platform: process.platform,
    appPath: "/tmp/fake-app",
    workDir: join(temp, "work3"),
    launcherPid: 999999,
    terminateApp: () => {},
  });
  wrongVersionUpdater.install(asset, "0.4.0");
  const wrongVersion = await waitForPhase(wrongVersionUpdater);
  assert.equal(wrongVersion.phase, "error");
  assert.match(wrongVersion.error ?? "", /版本不匹配/);

  // 下载 404
  const notFoundUpdater = createUpdater({
    platform: process.platform,
    appPath: "/tmp/fake-app",
    workDir: join(temp, "work4"),
    launcherPid: 999999,
    terminateApp: () => {},
  });
  notFoundUpdater.install({ ...asset, url: `http://127.0.0.1:${port}/missing.zip` }, "0.3.0");
  const notFound = await waitForPhase(notFoundUpdater);
  assert.equal(notFound.phase, "error");
  assert.match(notFound.error ?? "", /404/);

  // 未就绪时不能触发重启
  assert.throws(() => notFoundUpdater.applyAndRestart(), /尚未下载完成/);
});
