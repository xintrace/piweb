// 「在主机（本机）浏览器打开链接」：由远程 piweb 页面请求，在 piweb 服务器所在机器的浏览器打开 URL。
// 关键约束：必须绕过 server/open-url.mjs 注入的浏览器拦截 shim（绝对路径 + 清理 PATH / BROWSER 等变量），
// 否则「在本机打开」会被 shim 截获并推回远程设备，形成死循环。
import { spawn as nodeSpawn } from "node:child_process";
import { existsSync as nodeExistsSync } from "node:fs";
import { join } from "node:path";
import { isValidExternalUrl } from "./open-url.mjs";

/** 清理子进程环境：去掉浏览器拦截 shim 及其相关变量 */
export function buildLocalOpenerEnv(baseEnv, { shimDir, platform = process.platform } = {}) {
  const env = { ...baseEnv };
  if (platform !== "win32") {
    for (const key of ["BROWSER", "npm_config_browser", "PIWEB_OPEN_URL", "PIWEB_OPEN_TOKEN", "ZDOTDIR", "PIWEB_ORIG_ZDOTDIR"]) {
      delete env[key];
    }
    const pathKey =
      Object.prototype.hasOwnProperty.call(env, "PATH") || !Object.prototype.hasOwnProperty.call(env, "Path")
        ? "PATH"
        : "Path";
    const cleaned = String(env[pathKey] ?? "")
      .split(":")
      .filter((p) => p && p !== shimDir && !p.endsWith("/piweb/browser-shim"));
    env[pathKey] = cleaned.join(":");
  }
  return env;
}

/**
 * 解析本机系统打开器（纯函数，可通过 existsSync / platform / osRelease 注入做跨平台单测）。
 * 返回 { cmd, buildArgs, env } 或 { code, error }（无桌面 / 缺少打开器）。
 */
export function resolveLocalOpener({
  platform = process.platform,
  baseEnv = process.env,
  shimDir,
  osRelease = "",
  existsSync = nodeExistsSync,
  openBin = "/usr/bin/open",
  xdgBin = "/usr/bin/xdg-open",
} = {}) {
  const env = buildLocalOpenerEnv(baseEnv, { shimDir, platform });
  if (platform === "darwin") {
    if (!existsSync(openBin)) return { code: "LOCAL_BROWSER_UNAVAILABLE", error: "未找到系统浏览器打开器 /usr/bin/open" };
    return { cmd: openBin, buildArgs: (url) => [url], env };
  }
  if (platform === "win32") {
    const windir = env.SystemRoot || env.windir;
    const rundll = windir ? join(windir, "System32", "rundll32.exe") : "rundll32.exe";
    return { cmd: rundll, buildArgs: (url) => ["url.dll,FileProtocolHandler", url], env };
  }
  // Linux / BSD：无图形会话时提前报错，避免 xdg-open 空转或报晦涩错误
  const isWsl = /microsoft/i.test(String(osRelease));
  if (!env.DISPLAY && !env.WAYLAND_DISPLAY && !isWsl) {
    return { code: "LOCAL_BROWSER_NO_DISPLAY", error: "主机没有可用的图形桌面环境（未设置 DISPLAY / WAYLAND_DISPLAY）" };
  }
  const xdg = existsSync(xdgBin) ? xdgBin : "xdg-open";
  return { cmd: xdg, buildArgs: (url) => [url], env };
}

/**
 * 创建带频率限制的本机打开器：
 * - 两次受理间隔至少 minIntervalMs（防双击/连点瞬间弹出一堆窗口）；
 * - 滑动窗口 windowMs 内最多 maxPerWindow 次；
 * - 子进程立即非 0 退出或 spawn 报错视为失败并返回原因；存活超过 settleMs 视为已拉起。
 */
export function createLocalBrowserOpener(opts = {}) {
  const spawnFn = opts.spawnFn ?? nodeSpawn;
  const platform = opts.platform ?? process.platform;
  const baseEnv = opts.baseEnv ?? process.env;
  const shimDir = opts.shimDir;
  const osRelease = opts.osRelease ?? "";
  const existsSync = opts.existsSync ?? nodeExistsSync;
  const openBin = opts.openBin ?? "/usr/bin/open";
  const xdgBin = opts.xdgBin ?? "/usr/bin/xdg-open";
  const now = opts.now ?? (() => Date.now());
  const setTimeoutFn = opts.setTimeoutFn ?? setTimeout;
  const clearTimeoutFn = opts.clearTimeoutFn ?? clearTimeout;
  const minIntervalMs = Math.max(0, Number(opts.minIntervalMs ?? 1000));
  const windowMs = Math.max(1000, Number(opts.windowMs ?? 60_000));
  const maxPerWindow = Math.max(1, Number(opts.maxPerWindow ?? 20));
  const settleMs = Math.max(100, Number(opts.settleMs ?? 1500));

  let lastAcceptedAt = 0;
  const recentAccepted = [];

  function checkRateLimit() {
    const t = now();
    while (recentAccepted.length > 0 && t - recentAccepted[0] >= windowMs) recentAccepted.shift();
    if (recentAccepted.length >= maxPerWindow) {
      return { ok: false, status: 429, code: "LOCAL_OPEN_RATE_LIMITED", error: "打开请求太频繁，请稍后再试" };
    }
    if (lastAcceptedAt > 0 && t - lastAcceptedAt < minIntervalMs) {
      return { ok: false, status: 429, code: "LOCAL_OPEN_RATE_LIMITED", error: "打开请求太频繁，请稍后再试" };
    }
    lastAcceptedAt = t;
    recentAccepted.push(t);
    return null;
  }

  async function open(url) {
    const trimmed = typeof url === "string" ? url.trim() : "";
    if (!isValidExternalUrl(trimmed)) {
      return { ok: false, status: 400, code: "INVALID_URL", error: "只支持打开 http:// 或 https:// 链接" };
    }
    const limited = checkRateLimit();
    if (limited) return limited;

    const resolved = resolveLocalOpener({ platform, baseEnv, shimDir, osRelease, existsSync, openBin, xdgBin });
    if ("error" in resolved) {
      return { ok: false, status: 503, code: resolved.code, error: resolved.error };
    }

    return new Promise((resolvePromise) => {
      let settled = false;
      let child;
      let stderrTail = "";
      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeoutFn(timer);
        resolvePromise(result);
      };
      const timer = setTimeoutFn(() => {
        // 长时间存活的打开器（部分 xdg-open 会等待浏览器）视为已成功拉起，随后让其自然运行
        try { child?.unref?.(); } catch {}
        finish({ ok: true });
      }, settleMs);

      try {
        child = spawnFn(resolved.cmd, resolved.buildArgs(trimmed), {
          shell: false,
          stdio: ["ignore", "ignore", "pipe"],
          env: resolved.env,
        });
      } catch (e) {
        finish({ ok: false, status: 503, code: "LOCAL_BROWSER_UNAVAILABLE", error: `启动本机浏览器失败：${String(e?.message ?? e)}` });
        return;
      }
      child.on?.("error", (err) => {
        finish({ ok: false, status: 503, code: "LOCAL_BROWSER_UNAVAILABLE", error: `启动本机浏览器失败：${String(err?.message ?? err)}` });
      });
      if (child.stderr) {
        child.stderr.setEncoding?.("utf8");
        child.stderr.on("data", (d) => { stderrTail = (stderrTail + String(d)).slice(-200); });
      }
      child.on?.("close", (code) => {
        if (settled) return;
        if (code === 0) {
          finish({ ok: true });
        } else {
          const detail = stderrTail.trim() ? `：${stderrTail.trim().slice(0, 120)}` : "";
          finish({ ok: false, status: 503, code: "LOCAL_BROWSER_UNAVAILABLE", error: `本机浏览器打开失败（退出码 ${code}）${detail}` });
        }
      });
    });
  }

  return { open };
}
