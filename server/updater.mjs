// 桌面 app 在线更新：下载安装包、校验 sha256、解压并验证内容，最后生成
// 独立更新脚本在 app 退出后替换旧版本并重新打开。
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { chmod, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

const MAX_UPDATE_BYTES = 512 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;

function shQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

function psQuote(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

/** 更新工作目录：暂存安装包与解压后的新版本 */
export function defaultUpdateDir(platform, env = process.env, home = homedir()) {
  if (env.PIWEB_UPDATE_DIR) return env.PIWEB_UPDATE_DIR;
  if (platform === "darwin") return join(home, "Library", "Application Support", "PiWeb", "updates");
  if (platform === "win32") {
    return join(env.LOCALAPPDATA || join(home, "AppData", "Local"), "PiWeb", "updates");
  }
  return join(home, ".cache", "piweb", "updates");
}

function runCommand(cmd, args, timeoutMs = 180_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // 忽略
      }
      reject(new Error(`${cmd} 超时`));
    }, timeoutMs);
    child.stderr.on("data", (d) => {
      if (stderr.length < 4096) stderr += String(d);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${cmd} 退出码 ${code}${stderr.trim() ? `：${stderr.trim()}` : ""}`));
    });
  });
}

async function readJsonSafe(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** 把 undici 的 "fetch failed" 展开为带底层原因的提示，便于判断是网络还是代理问题 */
export function describeUpdateError(err) {
  const message = String(err?.message ?? err);
  const cause = err?.cause;
  if (!cause) return message;
  const code = typeof cause.code === "string" ? cause.code : "";
  const networkCodes = new Set([
    "UND_ERR_CONNECT_TIMEOUT",
    "UND_ERR_HEADERS_TIMEOUT",
    "UND_ERR_BODY_TIMEOUT",
    "UND_ERR_SOCKET",
    "ETIMEDOUT",
    "ECONNREFUSED",
    "ECONNRESET",
    "ENOTFOUND",
    "EAI_AGAIN",
  ]);
  if (networkCodes.has(code)) {
    return `${message}（${code}：无法连接更新服务器，请检查网络或代理设置）`;
  }
  const detail = typeof cause.message === "string" && cause.message && cause.message !== message ? cause.message : code;
  return detail ? `${message}（${detail}）` : message;
}

/** 在解压目录里找到可替换的新应用，并校验其版本号 */
async function findExtractedApp(stagingDir, platform, expectedVersion) {
  const entries = await readdir(stagingDir, { withFileTypes: true });
  const candidates = [];
  if (platform === "darwin") {
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.endsWith(".app")) continue;
      const root = join(stagingDir, entry.name);
      const pkg = await readJsonSafe(join(root, "Contents", "Resources", "payload", "package.json"));
      if (pkg) candidates.push({ root, pkg });
    }
  } else {
    const roots = [stagingDir, ...entries.filter((e) => e.isDirectory()).map((e) => join(stagingDir, e.name))];
    for (const root of roots) {
      const pkg = await readJsonSafe(join(root, "payload", "package.json"));
      if (!pkg) continue;
      if (!(await exists(join(root, "PiWeb.exe")))) continue;
      candidates.push({ root, pkg });
    }
  }
  if (candidates.length === 0) throw new Error("更新包内容不完整：未找到应用");
  // macOS 允许 zip 里带 __MACOSX 等无关目录，按版本号挑出真正的应用
  const match = candidates.find((c) => String(c.pkg.version ?? "") === String(expectedVersion));
  if (!match) {
    const actual = candidates[0].pkg.version ?? "未知";
    throw new Error(`更新包版本不匹配：期望 ${expectedVersion}，实际 ${actual}`);
  }
  return match.root;
}

/** macOS 更新脚本：等旧进程退出 → 备份旧 app → 移入新 app → 重新打开，失败回滚 */
export function buildMacUpdateScript({ appPath, newAppPath, logPath, launcherPid, serverPid }) {
  return `#!/bin/bash
exec >>${shQuote(logPath)} 2>&1
set -u
log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"; }

launcher_pid=${Number(launcherPid) || 0}
server_pid=${Number(serverPid) || 0}
i=0
while [ "$i" -lt 600 ]; do
  alive=0
  if [ "$launcher_pid" -gt 0 ] && kill -0 "$launcher_pid" 2>/dev/null; then alive=1; fi
  if [ "$server_pid" -gt 0 ] && kill -0 "$server_pid" 2>/dev/null; then alive=1; fi
  if [ "$alive" -eq 0 ]; then break; fi
  i=$((i + 1))
  sleep 0.1
done
alive=0
if [ "$launcher_pid" -gt 0 ] && kill -0 "$launcher_pid" 2>/dev/null; then alive=1; fi
if [ "$server_pid" -gt 0 ] && kill -0 "$server_pid" 2>/dev/null; then alive=1; fi
if [ "$alive" -ne 0 ]; then
  log "old processes did not exit; aborting update"
  exit 1
fi

app=${shQuote(appPath)}
new=${shQuote(newAppPath)}
backup="\${app}.update-backup.$$"
if mv "$app" "$backup"; then
  if mv "$new" "$app"; then
    rm -rf "$backup"
    xattr -dr com.apple.quarantine "$app" 2>/dev/null || true
    open "$app"
    log "update complete -> $app"
  else
    mv "$backup" "$app"
    open "$app"
    log "failed to replace app; restored previous version"
    exit 1
  fi
else
  log "failed to move old app aside (permission denied?)"
  open "$app"
  exit 1
fi
`;
}

/** Windows 更新脚本：等旧进程退出 → 重命名旧目录 → 移入新目录 → 启动新 exe，失败回滚 */
export function buildWindowsUpdateScript({ appPath, newAppPath, logPath, launcherPid, serverPid }) {
  return `$ErrorActionPreference = 'Stop'
$log = ${psQuote(logPath)}
function Log($m) { Add-Content -LiteralPath $log -Value ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m) }

$launcherPid = ${Number(launcherPid) || 0}
$serverPid = ${Number(serverPid) || 0}
$alive = $true
for ($i = 0; $i -lt 600; $i++) {
  $alive = $false
  foreach ($p in @($launcherPid, $serverPid)) {
    if ($p -gt 0 -and (Get-Process -Id $p -ErrorAction SilentlyContinue)) { $alive = $true }
  }
  if (-not $alive) { break }
  Start-Sleep -Milliseconds 100
}
if ($alive) { Log 'old processes did not exit; aborting update'; exit 1 }

$app = ${psQuote(appPath)}
$new = ${psQuote(newAppPath)}
$backup = "$app.update-backup.$PID"
try {
  Move-Item -LiteralPath $app -Destination $backup -Force
  try {
    Move-Item -LiteralPath $new -Destination $app -Force
  } catch {
    Move-Item -LiteralPath $backup -Destination $app -Force
    throw
  }
  Remove-Item -LiteralPath $backup -Recurse -Force -ErrorAction SilentlyContinue
  $exe = Get-ChildItem -LiteralPath $app -Filter 'PiWeb.exe' -File | Select-Object -First 1
  if (-not $exe) { throw 'PiWeb.exe not found after update' }
  Start-Process -FilePath $exe.FullName
  Log "update complete -> $app"
} catch {
  Log ("update failed: " + $_.Exception.Message)
  if (Test-Path -LiteralPath $backup) {
    try { Move-Item -LiteralPath $backup -Destination $app -Force } catch {}
    $exe = Get-ChildItem -LiteralPath $app -Filter 'PiWeb.exe' -File -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($exe) { Start-Process -FilePath $exe.FullName }
  }
  exit 1
}
`;
}

/**
 * @param {object} options
 * @param {string} options.appPath       当前 app 路径（mac: Pi Web.app，win: 安装目录）
 * @param {string} [options.workDir]     下载与暂存目录
 * @param {string} [options.platform]    默认 process.platform
 * @param {number} [options.launcherPid] 桌面外壳进程 pid
 * @param {() => void} [options.terminateApp] 触发旧应用退出（由 server 提供）
 */
export function createUpdater(options = {}) {
  const platform = options.platform || process.platform;
  const workDir = options.workDir || defaultUpdateDir(platform);
  const appPath = options.appPath || "";
  const launcherPid = Number(options.launcherPid || 0);
  const terminateApp = options.terminateApp || (() => {});
  const zipPath = join(workDir, "update.zip");
  const stagingDir = join(workDir, "staging");
  const logPath = join(workDir, "update.log");

  const state = {
    phase: "idle",
    version: null,
    received: 0,
    total: null,
    error: null,
  };
  let pending = null;
  let running = false;
  let restarting = false;

  function setState(patch) {
    Object.assign(state, patch);
  }

  function publicStatus() {
    return {
      phase: state.phase,
      version: state.version,
      received: state.received,
      total: state.total,
      error: state.error,
    };
  }

  async function download(asset, version) {
    const res = await fetch(asset.url, {
      redirect: "follow",
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      headers: { accept: "application/octet-stream", "accept-encoding": "identity" },
    });
    if (!res.ok) throw new Error(`下载失败（HTTP ${res.status}）`);
    if (!res.body) throw new Error("下载响应为空");
    const headerSize = Number(res.headers.get("content-length"));
    const total = Number(asset.size) > 0 ? Number(asset.size) : Number.isFinite(headerSize) && headerSize > 0 ? headerSize : null;
    setState({ total });

    const hash = createHash("sha256");
    const file = createWriteStream(zipPath);
    let received = 0;
    try {
      for await (const chunk of Readable.fromWeb(res.body)) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        received += buf.length;
        if (received > MAX_UPDATE_BYTES) throw new Error("更新包超过大小限制");
        hash.update(buf);
        if (!file.write(buf)) await once(file, "drain");
        setState({ received });
      }
      await new Promise((resolve, reject) => file.end((err) => (err ? reject(err) : resolve())));
    } catch (err) {
      file.destroy();
      throw err;
    }

    setState({ phase: "verifying" });
    const digest = hash.digest("hex");
    if (asset.sha256 && digest !== String(asset.sha256).toLowerCase()) {
      throw new Error("更新包完整性校验失败（sha256 不匹配）");
    }
    if (Number(asset.size) > 0 && received !== Number(asset.size)) {
      throw new Error(`更新包大小不匹配：期望 ${asset.size}，实际 ${received}`);
    }
    return version;
  }

  async function extract(version) {
    setState({ phase: "extracting" });
    await rm(stagingDir, { recursive: true, force: true });
    await mkdir(stagingDir, { recursive: true });
    if (platform === "darwin") {
      await runCommand("/usr/bin/ditto", ["-x", "-k", zipPath, stagingDir]);
    } else if (platform === "win32") {
      const script = `Expand-Archive -LiteralPath ${psQuote(zipPath)} -DestinationPath ${psQuote(stagingDir)} -Force`;
      await runCommand("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script]);
    } else {
      await runCommand("unzip", ["-q", "-o", zipPath, "-d", stagingDir]);
    }
    return findExtractedApp(stagingDir, platform, version);
  }

  async function runInstall(asset, version) {
    setState({
      phase: "downloading",
      version,
      received: 0,
      total: Number(asset.size) > 0 ? Number(asset.size) : null,
      error: null,
    });
    try {
      await mkdir(workDir, { recursive: true });
      await rm(zipPath, { force: true });
      pending = null;
      await download(asset, version);
      const packageRoot = await extract(version);
      pending = { asset, version, packageRoot };
      setState({ phase: "ready", error: null });
    } catch (err) {
      const message = describeUpdateError(err);
      console.warn(`[piweb update] ${message}`);
      setState({ phase: "error", error: message });
      await rm(zipPath, { force: true }).catch(() => {});
      await rm(stagingDir, { recursive: true, force: true }).catch(() => {});
    } finally {
      running = false;
    }
  }

  return {
    status() {
      return publicStatus();
    },

    /** 开始下载并准备指定版本；返回当前状态快照，不等待完成 */
    install(asset, version) {
      if (!appPath) throw new Error("当前不是桌面 app 模式，无法在线更新");
      if (!asset?.url || !asset?.sha256) throw new Error("当前平台没有可用的更新包");
      if (running || state.phase === "restarting") return publicStatus();
      if (state.phase === "ready" && pending?.version === version) return publicStatus();
      running = true;
      pending = null;
      void runInstall(asset, version);
      return publicStatus();
    },

    /** 触发更新脚本，等旧应用退出后替换并重新启动 */
    applyAndRestart() {
      if (state.phase !== "ready" || !pending) throw new Error("新版本尚未下载完成");
      if (!appPath) throw new Error("当前不是桌面 app 模式，无法在线更新");
      if (launcherPid <= 0) throw new Error("缺少桌面外壳进程信息，无法自动重启");
      if (restarting) return publicStatus();
      if (!["darwin", "win32"].includes(platform)) throw new Error("当前平台不支持自动更新");
      restarting = true;
      setState({ phase: "restarting", error: null });

      const params = {
        appPath,
        newAppPath: pending.packageRoot,
        logPath,
        launcherPid,
        serverPid: process.pid,
      };
      const scriptPath = join(workDir, platform === "darwin" ? "apply-update.sh" : "apply-update.ps1");
      const content = platform === "darwin" ? buildMacUpdateScript(params) : buildWindowsUpdateScript(params);
      void (async () => {
        try {
          await mkdir(workDir, { recursive: true });
          await writeFile(scriptPath, content, "utf8");
          if (platform === "darwin") {
            await chmod(scriptPath, 0o755);
            const child = spawn("/bin/bash", [scriptPath], { detached: true, stdio: "ignore" });
            child.unref();
          } else {
            const child = spawn(
              "powershell.exe",
              ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath],
              { detached: true, stdio: "ignore", windowsHide: true },
            );
            child.unref();
          }
          // 稍等片刻让响应写回前端，再结束旧应用
          setTimeout(() => {
            try {
              terminateApp();
            } catch {
              // 忽略退出失败
            }
          }, 200);
        } catch (err) {
          restarting = false;
          setState({ phase: "error", error: `启动更新脚本失败：${String(err?.message ?? err)}` });
        }
      })();
      return publicStatus();
    },
  };
}
